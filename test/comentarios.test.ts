import { createHmac } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { Sintonia } from '../src/app/sintonia.js';
import { acessosPara } from '../src/auth/acessos.js';
import { ContasMemoria, ContasPostgres, type Contas, type Usuario } from '../src/auth/contas.js';
import { gerarHash } from '../src/auth/senha.js';
import { CanalInstagram, CanalMessenger } from '../src/channels/meta-social.js';
import { ArmazemComentariosMemoria, ArmazemComentariosPostgres, type ArmazemComentarios } from '../src/comentarios/armazem.js';
import { Comentarios } from '../src/comentarios/comentarios.js';
import { lerWebhookComentarios } from '../src/comentarios/meta-comentarios.js';
import { registrarComentarios } from '../src/comentarios/rotas.js';
import { Cofre } from '../src/conexoes/cofre.js';
import { ArmazemMemoria, Conexoes } from '../src/conexoes/conexoes.js';
import { contaDaRede, numerosSociais } from '../src/conexoes/sociais.js';
import { ArmazemRastreioMemoria, ArmazemRastreioPostgres, type ArmazemRastreio } from '../src/rastreio/armazem.js';
import { criarServidor } from '../src/server.js';
import { RepositorioPostgres } from '../src/store/postgres.js';
import { RepositorioMemoria, type Repositorio } from '../src/store/repositorio.js';
import { HORA } from '../src/util/tempo.js';
import { poolDeTeste, temPostgres } from './repos.js';

const FB = 'https://graph.facebook.com/v21.0';
const IG = 'https://graph.instagram.com/v21.0';
const PAGE = '1040';
const IGID = '1784';
const PSID = '7001';
const IGSID = '9001';
const hashPadrao = gerarHash('Imperio2026xyz');

interface Pedido { metodo: string; url: string; corpo?: Record<string, unknown> }

/** Graph API falsa (comentários): guarda os pedidos e responde por rota. Nunca vai à rede. */
function graphFalsa() {
  const pedidos: Pedido[] = [];
  let seq = 0;
  const f = (async (url: string, init?: RequestInit) => {
    const metodo = init?.method ?? 'GET';
    const corpo = typeof init?.body === 'string' ? JSON.parse(init.body) : undefined;
    pedidos.push({ metodo, url, corpo });
    const json = (j: unknown, status = 200) => new Response(JSON.stringify(j), { status, headers: { 'content-type': 'application/json' } });
    const u = new URL(url);
    const p = u.pathname.replace(/^\/v21\.0\//, '');
    if (metodo === 'POST' && p.endsWith('/messages')) {
      const ig = u.hostname === 'graph.instagram.com';
      return json({ recipient_id: ig ? IGSID : PSID, message_id: `m_PRIV${++seq}` });
    }
    if (metodo === 'POST' && (p.endsWith('/replies') || p.endsWith('/comments'))) return json({ id: `resp_${++seq}` });
    if (p.endsWith('/likes')) return json({ success: true });
    if (metodo === 'POST') return json({ success: true });
    if (p === `${IGID}/media`) {
      return json({ data: [{ id: 'mid_velho', caption: 'Promo de verão no salão', permalink: 'https://instagram.com/p/x', media_url: 'https://cdn.falsa/m.jpg', timestamp: '2026-11-01T10:00:00+0000', media_product_type: 'FEED',
        comments: { data: [
          { id: 'igc_velho', text: 'Que lindo!', timestamp: '2026-11-01T11:00:00+0000', username: 'bia', from: { id: '55', username: 'bia' }, replies: { data: [{ id: 'igc_loja', text: 'Obrigada!', timestamp: '2026-11-01T12:00:00+0000', from: { id: IGID, username: 'imperio' } }] } },
          { id: 'igc_novo', text: 'Tem horário sábado?', timestamp: new Date(Date.now() - HORA).toISOString(), username: 'cris', from: { id: '56', username: 'cris' } },
        ] } }] });
    }
    if (p === `${PAGE}/feed`) return json({ data: [] });
    if (p.startsWith('mid_')) return json({ id: 'mid_1', caption: 'Corte novo da semana', permalink: 'https://instagram.com/p/1', media_url: 'https://cdn.falsa/1.jpg', media_product_type: 'FEED' });
    if (p.startsWith(`${PAGE}_`)) return json({ id: p, message: 'Anúncio: escova progressiva', permalink_url: 'https://facebook.com/p/1', full_picture: 'https://cdn.falsa/fb.jpg', is_published: false });
    return json({ error: { message: 'não achei', code: 100 } }, 404);
  }) as typeof fetch;
  return { f, pedidos };
}

const assinar = (corpo: string, segredo: string) => 'sha256=' + createHmac('sha256', segredo).update(corpo).digest('hex');
const agoraSeg = () => Math.floor(Date.now() / 1000);

const comentarioIg = (id: string, texto: string, extra: Record<string, unknown> = {}) => ({
  object: 'instagram',
  entry: [{ id: IGID, time: agoraSeg(), changes: [{ field: 'comments', value: { id, text: texto, from: { id: '77', username: 'analima' }, media: { id: 'mid_1', media_product_type: 'FEED' }, ...extra } }] }],
});
const comentarioFb = (id: string, texto: string, extra: Record<string, unknown> = {}) => ({
  object: 'page',
  entry: [{ id: PAGE, time: agoraSeg(), changes: [{ field: 'feed', value: { item: 'comment', verb: 'add', comment_id: id, post_id: `${PAGE}_500`, parent_id: `${PAGE}_500`, message: texto, from: { id: '88', name: 'Marina Souza' }, created_time: agoraSeg(), post: { id: `${PAGE}_500`, is_published: false, promotion_status: 'active' }, ...extra } }] }],
});

describe('leitura dos webhooks de comentário', () => {
  it('Instagram: comments (anúncio pelo ad_id) e mentions; Facebook: feed/comment, resposta da Página, apagado', () => {
    const ig = lerWebhookComentarios(comentarioIg('c1', 'Oi!', { media: { id: 'm9', ad_id: '321', ad_title: 'Promo' } }), 'instagram');
    expect(ig.comentarios[0]).toMatchObject({ rede: 'instagram', contaId: IGID, comentarioId: 'c1', postId: 'm9', autorUsuario: 'analima', anuncio: true, daLoja: false, acao: 'novo', post: { adId: '321', adTitulo: 'Promo' } });
    const men = lerWebhookComentarios({ object: 'instagram', entry: [{ id: IGID, changes: [{ field: 'mentions', value: { media_id: 'm2', comment_id: 'c2' } }] }] }, 'instagram');
    expect(men.mencoes).toEqual([{ contaId: IGID, mediaId: 'm2', comentarioId: 'c2' }]);
    const fb = lerWebhookComentarios(comentarioFb('f1', 'Quanto custa?'), 'facebook').comentarios[0]!;
    expect(fb).toMatchObject({ rede: 'facebook', comentarioId: 'f1', postId: `${PAGE}_500`, autorNome: 'Marina Souza', anuncio: true, acao: 'novo' });
    expect(fb.paiId).toBeUndefined();
    const loja = lerWebhookComentarios(comentarioFb('f2', 'Olá!', { from: { id: PAGE, name: 'Loja' }, parent_id: 'f1' }), 'facebook').comentarios[0]!;
    expect(loja).toMatchObject({ daLoja: true, paiId: 'f1' });
    expect(lerWebhookComentarios(comentarioFb('f1', '', { verb: 'remove' }), 'facebook').comentarios[0]!.acao).toBe('removido');
    // object errado (Instagram na URL do Messenger) e eventos que não são comentário: nada.
    expect(lerWebhookComentarios(comentarioIg('c1', 'x'), 'facebook').comentarios).toEqual([]);
    expect(lerWebhookComentarios({ object: 'page', entry: [{ id: PAGE, changes: [{ field: 'feed', value: { item: 'reaction', verb: 'add' } }] }] }, 'facebook').comentarios).toEqual([]);
  });
});

interface Ambiente {
  nome: string;
  criar(): Promise<{ repo: Repositorio; contas: Contas; armazem: ArmazemComentarios; rastreio: ArmazemRastreio }>;
}
const ambientes: Ambiente[] = [
  { nome: 'memória', criar: async () => ({ repo: new RepositorioMemoria(), contas: new ContasMemoria(), armazem: new ArmazemComentariosMemoria(), rastreio: new ArmazemRastreioMemoria() }) },
  ...(temPostgres
    ? [{
        nome: 'postgres',
        criar: async () => {
          const pool = await poolDeTeste();
          await pool.query('truncate sintonia.comentarios, sintonia.comentarios_posts, sintonia.comentarios_config');
          return { repo: new RepositorioPostgres(pool), contas: new ContasPostgres(pool), armazem: new ArmazemComentariosPostgres(pool), rastreio: new ArmazemRastreioPostgres(pool) };
        },
      }]
    : []),
];

async function montar(a: Ambiente) {
  const { repo, contas, armazem, rastreio } = await a.criar();
  const conexoes = new Conexoes(new ArmazemMemoria(), new Cofre('s'));
  await conexoes.carregar();
  await conexoes.salvar({
    messengerLigado: '1', messengerUnidade: 'sumare', messengerPageId: PAGE, messengerToken: 'EAAPAGE', messengerAppSecret: 'seg-fb',
    instagramLigado: '1', instagramUnidade: 'norte', instagramAccountId: IGID, instagramToken: 'IGAATOKEN', instagramAppSecret: 'seg-ig',
  }, 'teste');
  const g = graphFalsa();
  const numeros = numerosSociais(conexoes, new Map(), (conta) => (conta.rede === 'messenger' ? new CanalMessenger(conta, g.f) : new CanalInstagram(conta, g.f)));
  const sintonia = new Sintonia({ empresaId: 'imperio', repo, numeros, agente: { executar: async () => ({ texto: '', acoes: [], recusou: false }) } });
  const avisos: Array<{ titulo: string; texto: string; unidade: string }> = [];
  const comentarios = new Comentarios({
    empresaId: 'imperio',
    armazem,
    fetchFn: g.f,
    conta: (rede) => {
      const c = contaDaRede(conexoes, rede === 'facebook' ? 'messenger' : 'instagram');
      return c ? { ...c, rede } : undefined;
    },
    avisar: async (x) => void avisos.push(x),
    sugerir: async (p) => `Oi ${p.autor}, obrigada pelo comentário!`,
    conversas: {
      temCanal: (id) => numeros.some((n) => n.canalId === id),
      importar: (m) => sintonia.importarHistorico(m),
      repo,
      comConversa: (id, fn) => sintonia.comConversa(id, fn),
      gravarOrigem: (id, t, o, m) => rastreio.gravarOrigem(id, t, o, m),
    },
  });
  const acessos = acessosPara(contas)!;
  const app = criarServidor({ sintonia, repo, auth: { contas, acessos }, sociais: { conexoes, comentarios: (c, r) => comentarios.aoWebhook(c, r) } });
  registrarComentarios(app, { comentarios, empresaId: 'imperio' });
  const h = await hashPadrao;
  const pessoa = (nome: string, papel: 'admin' | 'atendente', unidades: string[]) =>
    contas.criarUsuario({ empresaId: 'imperio', nome, email: `${nome.split(' ')[0]!.toLowerCase()}@imperio.com`, papel, unidades, senhaHash: h });
  const gente = { admin: await pessoa('Bruno Batista', 'admin', []), carla: await pessoa('Carla Lima', 'atendente', ['norte']), sofia: await pessoa('Sofia Reis', 'atendente', ['sumare']), lia: await pessoa('Lia Melo', 'atendente', ['norte']) };
  await acessos.salvarExtras(gente.lia.id, { ajustes: { responder: false } });
  const cookies = new Map<string, string>();
  const como = async (u: Usuario, method: 'GET' | 'POST' | 'PUT', url: string, payload?: unknown) => {
    let c = cookies.get(u.id);
    if (!c) cookies.set(u.id, (c = `sintonia_sessao=${await contas.criarSessao(u.id, new Date(Date.now() + 30 * 24 * HORA))}`));
    return app.inject({ method, url, headers: { cookie: c }, ...(payload !== undefined ? { payload: payload as object } : {}) });
  };
  const postar = (url: string, corpo: unknown, segredo?: string) => {
    const bruto = JSON.stringify(corpo);
    return app.inject({ method: 'POST', url, headers: { 'content-type': 'application/json', ...(segredo ? { 'x-hub-signature-256': assinar(bruto, segredo) } : {}) }, payload: bruto });
  };
  const ligar = () => como(gente.admin, 'PUT', '/api/comentarios/config', { ligado: true, instagram: true, facebook: true, avisar: true });
  return { repo, armazem, rastreio, comentarios, app, gente, como, postar, ligar, g, avisos };
}

for (const a of ambientes) {
  describe(`aba Comentários (${a.nome})`, () => {
    it('webhook do Instagram e do Facebook: assinatura conferida, desligado ignora, ligado guarda e avisa', async () => {
      const t = await montar(a);
      const corpo = comentarioIg('igc_1', 'Amei o corte! Quanto custa?');
      expect((await t.postar('/webhook/instagram', corpo)).statusCode).toBe(401);
      expect((await t.postar('/webhook/instagram', corpo, 'seg-fb')).statusCode).toBe(401);
      // Desligada: o webhook responde, mas nada entra.
      expect((await t.postar('/webhook/instagram', corpo, 'seg-ig')).json()).toEqual({ recebidas: 0 });
      expect((await t.como(t.gente.admin, 'GET', '/api/comentarios/resumo')).json()).toMatchObject({ ligado: false, naoLidos: 0 });
      // Só a gestão liga.
      expect((await t.como(t.gente.carla, 'PUT', '/api/comentarios/config', { ligado: true, instagram: true, facebook: true, avisar: true })).statusCode).toBe(403);
      expect((await t.ligar()).json()).toMatchObject({ ok: true, buscando: true });
      await t.comentarios.ocioso();
      expect((await t.postar('/webhook/instagram', corpo, 'seg-ig')).json()).toEqual({ recebidas: 0, comentarios: 1 });
      // Repetido (a Meta reenvia): não duplica.
      expect((await t.postar('/webhook/instagram', corpo, 'seg-ig')).json()).toEqual({ recebidas: 0 });
      expect((await t.postar('/webhook/messenger', comentarioFb('fbc_1', 'Tem para cabelo curto?'), 'seg-fb')).json()).toEqual({ recebidas: 0, comentarios: 1 });
      expect(t.avisos.map((x) => [x.titulo, x.unidade])).toEqual([['Comentário novo no Instagram', 'norte'], ['Comentário novo no Facebook', 'sumare']]);
      const r = (await t.como(t.gente.admin, 'GET', '/api/comentarios')).json();
      const ig = r.comentarios.find((c: { rede: string }) => c.rede === 'instagram');
      const fb = r.comentarios.find((c: { rede: string }) => c.rede === 'facebook');
      expect(ig).toMatchObject({ autor: '@analima', texto: 'Amei o corte! Quanto custa?', lido: false, respondido: false, podePrivado: true, podeCurtir: false, anuncio: false });
      expect(fb).toMatchObject({ autor: 'Marina Souza', anuncio: true, podeCurtir: true });
      // A publicação ganhou legenda e miniatura pela Graph API (o webhook não traz).
      const postIg = r.posts.find((p: { postId: string }) => p.postId === 'mid_1');
      expect(postIg).toMatchObject({ legenda: 'Corte novo da semana', miniatura: 'https://cdn.falsa/1.jpg', comentarios: 1, naoLidos: 1 });
      expect(r.posts.find((p: { rede: string }) => p.rede === 'facebook')).toMatchObject({ anuncio: true, legenda: 'Anúncio: escova progressiva' });
    });

    it('lista e contagem: cada pessoa vê a unidade da conta; filtros por rede, sem resposta, busca; marcar lido', async () => {
      const t = await montar(a);
      await t.ligar();
      await t.comentarios.ocioso();
      await t.postar('/webhook/instagram', comentarioIg('igc_1', 'Amei o corte!'), 'seg-ig');
      await t.postar('/webhook/instagram', comentarioIg('igc_2', 'Vocês abrem domingo?'), 'seg-ig');
      await t.postar('/webhook/messenger', comentarioFb('fbc_1', 'Quanto custa?'), 'seg-fb');
      // admin: 2 do Instagram novos + 1 do Facebook + 1 novo da busca ao ligar (igc_novo); o antigo entrou lido.
      expect((await t.como(t.gente.admin, 'GET', '/api/comentarios/resumo')).json()).toMatchObject({ ligado: true, naoLidos: 4, podeConfigurar: true });
      expect((await t.como(t.gente.carla, 'GET', '/api/comentarios/resumo')).json()).toMatchObject({ naoLidos: 3, podeConfigurar: false });
      expect((await t.como(t.gente.sofia, 'GET', '/api/comentarios/resumo')).json()).toMatchObject({ naoLidos: 1 });
      const soFb = (await t.como(t.gente.admin, 'GET', '/api/comentarios?rede=facebook')).json();
      expect(soFb.comentarios.map((c: { texto: string }) => c.texto)).toEqual(['Quanto custa?']);
      const busca = (await t.como(t.gente.carla, 'GET', '/api/comentarios?busca=domingo')).json();
      expect(busca.comentarios.map((c: { texto: string }) => c.texto)).toEqual(['Vocês abrem domingo?']);
      // O antigo (que a loja já tinha respondido pelo app) não aparece em "sem resposta".
      const sem = (await t.como(t.gente.admin, 'GET', '/api/comentarios?semResposta=1')).json();
      expect(sem.comentarios.map((c: { texto: string }) => c.texto).sort()).toEqual(['Amei o corte!', 'Quanto custa?', 'Tem horário sábado?', 'Vocês abrem domingo?']);
      const todos = (await t.como(t.gente.admin, 'GET', '/api/comentarios')).json();
      const velho = todos.comentarios.find((c: { texto: string }) => c.texto === 'Que lindo!');
      expect(velho).toMatchObject({ lido: true, respondido: true, respostas: [{ texto: 'Obrigada!', quem: 'Pelo app da rede' }] });
      const ids = todos.comentarios.filter((c: { rede: string }) => c.rede === 'instagram').map((c: { id: string }) => c.id);
      // Sofia (outra unidade) não marca os do Instagram.
      expect((await t.como(t.gente.sofia, 'POST', '/api/comentarios/lidos', { ids })).json()).toMatchObject({ marcados: 0 });
      expect((await t.como(t.gente.carla, 'POST', '/api/comentarios/lidos', { ids })).json()).toMatchObject({ marcados: 3 });
      expect((await t.como(t.gente.admin, 'GET', '/api/comentarios/resumo')).json()).toMatchObject({ naoLidos: 1 });
    });

    it('responder em público, ocultar e curtir chamam a Graph API certa; permissão "Responder" e unidade valem', async () => {
      const t = await montar(a);
      await t.ligar();
      await t.comentarios.ocioso();
      await t.postar('/webhook/instagram', comentarioIg('igc_1', 'Amei!'), 'seg-ig');
      await t.postar('/webhook/messenger', comentarioFb('fbc_1', 'Quanto custa?'), 'seg-fb');
      const lista = (await t.como(t.gente.admin, 'GET', '/api/comentarios')).json().comentarios;
      const ig = lista.find((c: { texto: string }) => c.texto === 'Amei!');
      const fb = lista.find((c: { texto: string }) => c.texto === 'Quanto custa?');
      // Lia não tem "Responder clientes"; Sofia é de outra unidade.
      expect((await t.como(t.gente.lia, 'POST', `/api/comentarios/${ig.id}/responder`, { texto: 'Oi' })).statusCode).toBe(403);
      expect((await t.como(t.gente.sofia, 'POST', `/api/comentarios/${ig.id}/responder`, { texto: 'Oi' })).statusCode).toBe(404);
      expect((await t.como(t.gente.carla, 'POST', `/api/comentarios/${ig.id}/responder`, { texto: '  ' })).statusCode).toBe(400);
      const r = await t.como(t.gente.carla, 'POST', `/api/comentarios/${ig.id}/responder`, { texto: 'Obrigada, Ana!' });
      expect(r.statusCode).toBe(200);
      expect(r.json().comentario).toMatchObject({ respondido: true, respondidoPor: 'Carla Lima', lido: true, respostas: [{ texto: 'Obrigada, Ana!', quem: 'Carla Lima' }] });
      expect(t.g.pedidos.at(-1)).toMatchObject({ metodo: 'POST', url: `${IG}/igc_1/replies`, corpo: { message: 'Obrigada, Ana!' } });
      const rf = await t.como(t.gente.admin, 'POST', `/api/comentarios/${fb.id}/responder`, { texto: 'Te chamo no privado!' });
      expect(rf.statusCode).toBe(200);
      expect(t.g.pedidos.at(-1)).toMatchObject({ url: `${FB}/fbc_1/comments`, corpo: { message: 'Te chamo no privado!' } });
      // O eco da resposta (a Página comentou) não duplica a resposta.
      const idResp = 'resp_2'; // id que a Graph falsa deu à resposta do Facebook
      await t.postar('/webhook/messenger', comentarioFb(idResp, 'Te chamo no privado!', { from: { id: PAGE, name: 'Loja' }, parent_id: 'fbc_1' }), 'seg-fb');
      const fbDepois = (await t.como(t.gente.admin, 'GET', '/api/comentarios?rede=facebook')).json().comentarios[0];
      expect(fbDepois.respostas).toHaveLength(1);

      expect((await t.como(t.gente.lia, 'POST', `/api/comentarios/${ig.id}/ocultar`, { valor: true })).statusCode).toBe(403);
      const oc = await t.como(t.gente.carla, 'POST', `/api/comentarios/${ig.id}/ocultar`, { valor: true });
      expect(oc.json().comentario).toMatchObject({ oculto: true });
      expect(t.g.pedidos.at(-1)).toMatchObject({ metodo: 'POST', url: `${IG}/igc_1`, corpo: { hide: true } });
      // Curtir: o Instagram não deixa; o Facebook sim.
      expect((await t.como(t.gente.carla, 'POST', `/api/comentarios/${ig.id}/curtir`, { valor: true })).statusCode).toBe(400);
      const cu = await t.como(t.gente.admin, 'POST', `/api/comentarios/${fb.id}/curtir`, { valor: true });
      expect(cu.json().comentario).toMatchObject({ curtido: true });
      expect(t.g.pedidos.at(-1)).toMatchObject({ metodo: 'POST', url: `${FB}/fbc_1/likes` });
      // Sugestão da Serena (não envia nada).
      const antes = t.g.pedidos.length;
      expect((await t.como(t.gente.carla, 'POST', `/api/comentarios/${ig.id}/sugerir`, {})).json()).toEqual({ texto: 'Oi @analima, obrigada pelo comentário!' });
      expect(t.g.pedidos.length).toBe(antes);
      // Apagado na rede: some da lista.
      await t.postar('/webhook/messenger', comentarioFb('fbc_1', '', { verb: 'remove' }), 'seg-fb');
      expect((await t.como(t.gente.admin, 'GET', '/api/comentarios?rede=facebook')).json().comentarios).toEqual([]);
    });

    it('resposta no privado vira conversa em Conversas com a origem certa (Anúncio no Facebook, Instagram no post)', async () => {
      const t = await montar(a);
      await t.ligar();
      await t.comentarios.ocioso();
      await t.postar('/webhook/messenger', comentarioFb('fbc_1', 'Quanto custa a escova?'), 'seg-fb');
      await t.postar('/webhook/instagram', comentarioIg('igc_1', 'Quero agendar'), 'seg-ig');
      const lista = (await t.como(t.gente.admin, 'GET', '/api/comentarios')).json().comentarios;
      const fb = lista.find((c: { rede: string }) => c.rede === 'facebook');
      const ig = lista.find((c: { texto: string }) => c.texto === 'Quero agendar');
      expect((await t.como(t.gente.lia, 'POST', `/api/comentarios/${ig.id}/privado`, { texto: 'Oi' })).statusCode).toBe(403);

      const r = await t.como(t.gente.sofia, 'POST', `/api/comentarios/${fb.id}/privado`, { texto: 'Oi Marina! A escova sai R$ 150. Quer agendar?' });
      expect(r.statusCode).toBe(200);
      expect(t.g.pedidos.at(-1)).toMatchObject({ metodo: 'POST', url: `${FB}/${PAGE}/messages`, corpo: { recipient: { comment_id: 'fbc_1' }, message: { text: 'Oi Marina! A escova sai R$ 150. Quer agendar?' } } });
      const conversaId = r.json().conversaId as string;
      expect(r.json().comentario).toMatchObject({ privado: true, respondido: true, podePrivado: false, privadoConversaId: conversaId });
      const conversa = (await t.repo.listarConversas({ empresaId: 'imperio', telefone: `fb:${PSID}` }))[0]!;
      expect(conversa).toMatchObject({ id: conversaId, canalId: `fb-${PAGE}`, unidade: 'sumare', nome: 'Marina Souza' });
      const msgs = await t.repo.mensagens(conversaId);
      expect(msgs.map((m) => [m.autor, m.autorNome ?? null])).toEqual([['cliente', null], ['equipe', 'Sofia Reis']]);
      expect(msgs[0]!.texto).toMatch(/^\[Comentário no anúncio do Facebook “Anúncio: escova progressiva”\] Quanto custa a escova\?$/);
      expect((await t.rastreio.origem(conversaId)).primeiro).toMatchObject({ canal: 'anuncio_meta', fonte: 'facebook', detalhe: 'Comentário no anúncio' });
      // Uma resposta privada por comentário.
      expect((await t.como(t.gente.sofia, 'POST', `/api/comentarios/${fb.id}/privado`, { texto: 'De novo' })).statusCode).toBe(409);

      const ri = await t.como(t.gente.carla, 'POST', `/api/comentarios/${ig.id}/privado`, { texto: 'Oi Ana! Que dia fica bom?' });
      expect(ri.statusCode).toBe(200);
      expect(t.g.pedidos.at(-1)).toMatchObject({ url: `${IG}/${IGID}/messages`, corpo: { recipient: { comment_id: 'igc_1' } } });
      const ci = (await t.repo.listarConversas({ empresaId: 'imperio', telefone: `ig:${IGSID}` }))[0]!;
      expect(ci).toMatchObject({ canalId: `ig-${IGID}`, unidade: 'norte' });
      expect((await t.rastreio.origem(ci.id)).primeiro).toMatchObject({ canal: 'organico', fonte: 'instagram', detalhe: 'Comentário no post' });
      expect(ci.ultimaMensagemEquipe).toBeTruthy();
    });

    it('comentário com mais de 7 dias não aceita resposta privada; desligar esconde a aba', async () => {
      const t = await montar(a);
      await t.ligar();
      await t.comentarios.ocioso();
      // O "Tem horário sábado?" veio da busca (1 h atrás); o "Que lindo!" é de 01/11 (passou do prazo).
      const lista = (await t.como(t.gente.admin, 'GET', '/api/comentarios')).json().comentarios;
      const velho = lista.find((c: { texto: string }) => c.texto === 'Que lindo!');
      expect(velho.podePrivado).toBe(false);
      expect((await t.como(t.gente.admin, 'POST', `/api/comentarios/${velho.id}/privado`, { texto: 'Oi' })).statusCode).toBe(422);
      await t.como(t.gente.admin, 'PUT', '/api/comentarios/config', { ligado: false, instagram: true, facebook: true, avisar: true });
      expect((await t.como(t.gente.carla, 'GET', '/api/comentarios')).json()).toMatchObject({ ligado: false, comentarios: [] });
      expect((await t.como(t.gente.carla, 'POST', `/api/comentarios/${velho.id}/responder`, { texto: 'Oi' })).statusCode).toBe(409);
    });
  });
}
