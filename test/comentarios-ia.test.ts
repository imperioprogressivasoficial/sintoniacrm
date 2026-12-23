import { createHmac } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { Sintonia } from '../src/app/sintonia.js';
import { acessosPara } from '../src/auth/acessos.js';
import { ContasMemoria, ContasPostgres, type Contas, type Usuario } from '../src/auth/contas.js';
import { gerarHash } from '../src/auth/senha.js';
import { JEITO_PADRAO, JeitoAtender } from '../src/ai/jeito-atender.js';
import { CanalInstagram, CanalMessenger } from '../src/channels/meta-social.js';
import { ArmazemComentariosMemoria, ArmazemComentariosPostgres, type ArmazemComentarios } from '../src/comentarios/armazem.js';
import { Comentarios, type IaResponde } from '../src/comentarios/comentarios.js';
import { decidirComClaude, dentroDoHorario, instrucoesDecisao, normalizarRegras, palavraProibida, RegrasIa, type DecisaoIa, type PedidoDecisao } from '../src/comentarios/ia-comentarios.js';
import { registrarComentarios } from '../src/comentarios/rotas.js';
import { Cofre } from '../src/conexoes/cofre.js';
import { ArmazemMemoria, Conexoes } from '../src/conexoes/conexoes.js';
import { contaDaRede, numerosSociais } from '../src/conexoes/sociais.js';
import { IaBloqueada } from '../src/planos/medidor.js';
import { ArmazemRastreioMemoria, ArmazemRastreioPostgres, type ArmazemRastreio } from '../src/rastreio/armazem.js';
import { criarServidor } from '../src/server.js';
import { RepositorioPostgres } from '../src/store/postgres.js';
import { RepositorioMemoria, type Repositorio } from '../src/store/repositorio.js';
import { bahia, HORA, MIN } from '../src/util/tempo.js';
import { poolDeTeste, temPostgres } from './repos.js';

/**
 * comentarios-ia (dono 30/11, Fase 3): "IA responde comentários". Meta falsa (guarda o corpo exato de cada chamada)
 * e IA falsa (devolve a decisão que o teste manda). Nada vai à rede.
 */

const FB = 'https://graph.facebook.com/v21.0';
const IG = 'https://graph.instagram.com/v21.0';
const PAGE = '1040';
const IGID = '1784';
const PSID = '7001';
const IGSID = '9001';
const hashPadrao = gerarHash('Imperio2026xyz');

interface Pedido { metodo: string; url: string; corpo?: Record<string, unknown> }

function metaFalsa() {
  const pedidos: Pedido[] = [];
  let seq = 0;
  const falhar = new Set<string>();
  const f = (async (url: string, init?: RequestInit) => {
    const metodo = init?.method ?? 'GET';
    const corpo = typeof init?.body === 'string' ? JSON.parse(init.body) : undefined;
    pedidos.push({ metodo, url, corpo });
    const json = (j: unknown, status = 200) => new Response(JSON.stringify(j), { status, headers: { 'content-type': 'application/json' } });
    const u = new URL(url);
    const p = u.pathname.replace(/^\/v21\.0\//, '');
    if (metodo === 'POST' && p.endsWith('/messages')) {
      if (falhar.has('privado')) return json({ error: { message: 'Já respondido', code: 10, error_subcode: 2018108 } }, 400);
      return json({ recipient_id: u.hostname === 'graph.instagram.com' ? IGSID : PSID, message_id: `m_PRIV${++seq}` });
    }
    if (metodo === 'POST' && (p.endsWith('/replies') || p.endsWith('/comments'))) {
      if (falhar.has('publico')) return json({ error: { message: 'bloqueado', code: 368 } }, 400);
      return json({ id: `resp_${++seq}` });
    }
    if (metodo === 'POST') return json({ success: true });
    if (p === `${IGID}/media` || p === `${PAGE}/feed`) return json({ data: [] });
    if (p.startsWith('mid_')) return json({ id: p, caption: 'Corte novo da semana', permalink: 'https://instagram.com/p/1', media_url: 'https://cdn.falsa/1.jpg', media_product_type: 'FEED' });
    if (p.startsWith(`${PAGE}_`)) return json({ id: p, message: 'Escova progressiva', permalink_url: 'https://facebook.com/p/1', is_published: true });
    return json({ error: { message: 'não achei', code: 100 } }, 404);
  }) as typeof fetch;
  /** Só as chamadas que escrevem na Meta (respostas). */
  const envios = () => pedidos.filter((x) => x.metodo === 'POST');
  return { f, pedidos, envios, falhar };
}

/** IA falsa: guarda os pedidos e responde com a decisão da vez (ou lança). */
function iaFalsa() {
  const pedidos: Array<{ p: PedidoDecisao; chave: string }> = [];
  const st = {
    ativa: true,
    custo: 'ok' as 'ok' | 'perto' | 'estourou',
    conhecimento: 'Escova progressiva: R$ 150. Corte feminino: R$ 80. Abrimos de terça a sábado, das 9h às 19h.',
    proxima: ((p: PedidoDecisao): DecisaoIa | Error => ({
      sentimento: 'pergunta', responder: true, motivo: '',
      publico: p.publico ? (p.privado ? 'Oi! Te mandei uma mensagem no Direct 😊' : 'Oi! Abrimos de terça a sábado, das 9h às 19h.') : '',
      privado: p.privado ? 'Oi! Obrigada pelo comentário. Abrimos de terça a sábado, das 9h às 19h. Quer agendar?' : '',
    })) as (p: PedidoDecisao) => DecisaoIa | Error,
  };
  const ia: IaResponde = {
    ativa: () => st.ativa,
    conhecimento: async () => st.conhecimento,
    decidir: async (p, chave) => {
      pedidos.push({ p, chave });
      const r = st.proxima(p);
      if (r instanceof Error) throw r;
      return r;
    },
    limpar: (t) => t.replace(/😊/g, ''),
    custo: () => st.custo,
  };
  return { ia, st, pedidos };
}

const assinar = (corpo: string, segredo: string) => 'sha256=' + createHmac('sha256', segredo).update(corpo).digest('hex');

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

/** Terça 02/12/2026 às 10h (Bahia): dentro do horário padrão. */
const INICIO = bahia(2026, 12, 1, 10, 0).getTime();

async function montar(a: Ambiente, o: { semIa?: boolean } = {}) {
  const { repo, contas, armazem, rastreio } = await a.criar();
  const conexoes = new Conexoes(new ArmazemMemoria(), new Cofre('s'));
  await conexoes.carregar();
  await conexoes.salvar({
    messengerLigado: '1', messengerUnidade: 'sumare', messengerPageId: PAGE, messengerToken: 'EAAPAGE', messengerAppSecret: 'seg-fb',
    instagramLigado: '1', instagramUnidade: 'norte', instagramAccountId: IGID, instagramToken: 'IGAATOKEN', instagramAppSecret: 'seg-ig',
  }, 'teste');
  const g = metaFalsa();
  const numeros = numerosSociais(conexoes, new Map(), (conta) => (conta.rede === 'messenger' ? new CanalMessenger(conta, g.f) : new CanalInstagram(conta, g.f)));
  const sintonia = new Sintonia({ empresaId: 'imperio', repo, numeros, agente: { executar: async () => ({ texto: '', acoes: [], recusou: false }) } });
  const relogio = { t: INICIO };
  const fia = iaFalsa();
  const conversas = {
    temCanal: (id: string) => numeros.some((n) => n.canalId === id),
    importar: (m: Parameters<Sintonia['importarHistorico']>[0]) => sintonia.importarHistorico(m),
    repo,
    comConversa: (id: string, fn: Parameters<Sintonia['comConversa']>[1]) => sintonia.comConversa(id, fn),
    gravarOrigem: (id: string, t: 'primeiro' | 'ultimo', or: Parameters<ArmazemRastreio['gravarOrigem']>[2], m: 'sobre_ia' | 'substituir') => rastreio.gravarOrigem(id, t, or, m),
  };
  const deps = {
    empresaId: 'imperio',
    armazem,
    fetchFn: g.f,
    agora: () => new Date(relogio.t),
    sorteio: () => 0.5,
    conta: (rede: 'instagram' | 'facebook') => {
      const c = contaDaRede(conexoes, rede === 'facebook' ? 'messenger' : 'instagram');
      return c ? { ...c, rede } : undefined;
    },
    sugerir: async () => 'sugestão',
    ...(o.semIa ? {} : { ia: fia.ia }),
    conversas,
  };
  const comentarios = new Comentarios(deps);
  const acessos = acessosPara(contas)!;
  const app = criarServidor({ sintonia, repo, auth: { contas, acessos }, sociais: { conexoes, comentarios: (c, r) => comentarios.aoWebhook(c, r) } });
  registrarComentarios(app, { comentarios, empresaId: 'imperio' });
  const h = await hashPadrao;
  const admin = await contas.criarUsuario({ empresaId: 'imperio', nome: 'Bruno Batista', email: 'bruno@imperio.com', papel: 'admin', unidades: [], senhaHash: h });
  const carla = await contas.criarUsuario({ empresaId: 'imperio', nome: 'Carla Lima', email: 'carla@imperio.com', papel: 'atendente', unidades: ['norte'], senhaHash: h });
  const cookies = new Map<string, string>();
  const como = async (u: Usuario, method: 'GET' | 'POST' | 'PUT', url: string, payload?: unknown) => {
    let c = cookies.get(u.id);
    if (!c) cookies.set(u.id, (c = `sintonia_sessao=${await contas.criarSessao(u.id, new Date(Date.now() + 30 * 24 * HORA))}`));
    return app.inject({ method, url, headers: { cookie: c }, ...(payload !== undefined ? { payload: payload as object } : {}) });
  };
  const postar = (url: string, corpo: unknown, segredo: string) => {
    const bruto = JSON.stringify(corpo);
    return app.inject({ method: 'POST', url, headers: { 'content-type': 'application/json', 'x-hub-signature-256': assinar(bruto, segredo) }, payload: bruto });
  };
  const seg = () => Math.floor(relogio.t / 1000);
  const ig = (id: string, texto: string, extra: { autor?: string; media?: string; ad?: boolean } = {}) =>
    postar('/webhook/instagram', {
      object: 'instagram',
      entry: [{ id: IGID, time: seg(), changes: [{ field: 'comments', value: { id, text: texto, timestamp: seg(), from: { id: extra.autor ?? '77', username: `user${extra.autor ?? '77'}` }, media: { id: extra.media ?? 'mid_1', media_product_type: 'FEED', ...(extra.ad ? { ad_id: '321' } : {}) } } }] }],
    }, 'seg-ig');
  const fb = (id: string, texto: string) =>
    postar('/webhook/messenger', {
      object: 'page',
      entry: [{ id: PAGE, time: seg(), changes: [{ field: 'feed', value: { item: 'comment', verb: 'add', comment_id: id, post_id: `${PAGE}_500`, parent_id: `${PAGE}_500`, message: texto, from: { id: '88', name: 'Marina Souza' }, created_time: seg(), post: { id: `${PAGE}_500`, is_published: true } } }] }],
    }, 'seg-fb');
  const config = (ia: Record<string, unknown> | null, iaResponde = true) =>
    como(admin, 'PUT', '/api/comentarios/config', { ligado: true, instagram: true, facebook: true, avisar: false, iaResponde, ...(ia ? { ia } : {}) });
  const lista = async () => (await como(admin, 'GET', '/api/comentarios')).json().comentarios as Array<Record<string, any>>;
  const um = async (texto: string) => (await lista()).find((c) => c.texto === texto)!;
  /** Passa o tempo e roda a volta da IA (como o relógio do index.ts). */
  const passar = async (ms: number) => {
    relogio.t += ms;
    return comentarios.processarIa();
  };
  const ligado = async (ia: Record<string, unknown> | null = {}) => {
    const r = await config(ia);
    expect(r.statusCode).toBe(200);
    await comentarios.ocioso();
  };
  return { repo, armazem, comentarios, app, admin, carla, como, ig, fb, config, lista, um, passar, ligado, relogio, g, fia, deps, rastreio };
}

describe('regras da IA nos comentários (contas puras)', () => {
  it('horário (inclusive passando da meia-noite), palavras sem acento e regras estranhas do banco', () => {
    const r = RegrasIa.parse({ horario: { ligado: true, inicio: '08:00', fim: '18:00', dias: [2, 3, 4, 5, 6] } });
    expect(dentroDoHorario(r, bahia(2026, 12, 1, 10, 0))).toBe(true); // terça 10h
    expect(dentroDoHorario(r, bahia(2026, 12, 1, 18, 0))).toBe(false); // terça 18h (fim)
    expect(dentroDoHorario(r, bahia(2026, 11, 30, 10, 0))).toBe(false); // segunda
    const noite = RegrasIa.parse({ horario: { ligado: true, inicio: '22:00', fim: '02:00', dias: [5] } }); // sexta à noite
    expect(dentroDoHorario(noite, bahia(2026, 12, 4, 23, 0))).toBe(true); // sexta 23h
    expect(dentroDoHorario(noite, bahia(2026, 12, 5, 1, 30))).toBe(true); // sábado 1h30 (ainda é a noite de sexta)
    expect(dentroDoHorario(noite, bahia(2026, 12, 6, 1, 30))).toBe(false); // domingo 1h30 (noite de sábado)
    expect(dentroDoHorario(RegrasIa.parse({}), bahia(2026, 11, 30, 3, 0))).toBe(true); // desligado: qualquer hora

    const p = RegrasIa.parse({ palavras: ['reembolso', 'Procon', 'não gostei'] });
    expect(palavraProibida(p, 'Quero meu REEMBOLSÓ agora')).toBe('reembolso');
    expect(palavraProibida(p, 'vou no procon!')).toBe('Procon');
    expect(palavraProibida(p, 'Nao gostei do atendimento')).toBe('não gostei');
    expect(palavraProibida(p, 'Procontrole')).toBeUndefined();

    expect(RegrasIa.safeParse({ atrasoMinSeg: 300, atrasoMaxSeg: 60 }).success).toBe(false);
    expect(normalizarRegras({ publico: 'sim', privado: true, limitePorPostHora: 3 })).toMatchObject({ publico: true, privado: true, limitePorPostHora: 3 });
    expect(normalizarRegras(null)).toMatchObject({ publico: true, privado: false, negativosParaEquipe: true, atrasoMinSeg: 60, atrasoMaxSeg: 180 });
  });

  it('pedido ao Claude: jeito de atender e base no system (texto da empresa inerte); recusa vira "deixa para a equipe"', async () => {
    const jeito = JeitoAtender.parse({ tom: { tomEstilo: 'Carinhosa <b>e</b> direta', fazer: ['Chame pelo nome'], evitar: ['Gírias'], emojis: '💜' } });
    const pedido: PedidoDecisao = { rede: 'instagram', autor: '@ana', texto: 'Quanto é a escova?', anuncio: true, publico: true, privado: true, conhecimento: 'Escova: R$ 150', jeito, nome: 'Lara' };
    const sys = instrucoesDecisao(pedido);
    expect(sys).toContain('Você é Lara');
    expect(sys).toContain('Tom e estilo: Carinhosa ‹b›e‹/b› direta');
    expect(sys).toContain('- Chame pelo nome');
    expect(sys).toContain('Emojis: só estes, com moderação: 💜');
    expect(sys).toContain('<base_de_conhecimento>\nEscova: R$ 150\n</base_de_conhecimento>');
    expect(sys).toContain('Nunca invente preço');
    expect(sys).toMatch(/"privado": mensagem no Direct/);
    expect(instrucoesDecisao({ ...pedido, privado: false, jeito: JEITO_PADRAO })).toContain('"privado": deixe vazio');

    const chamadas: Array<Record<string, any>> = [];
    const decisao: DecisaoIa = { sentimento: 'pergunta', responder: true, motivo: '', publico: 'Oi!', privado: 'Oi no Direct!' };
    const claude = { beta: { messages: { parse: async (b: Record<string, any>) => (chamadas.push(b), { stop_reason: 'end_turn', parsed_output: decisao }) } } } as never;
    expect(await decidirComClaude(claude, 'modelo-x', pedido)).toEqual(decisao);
    expect(chamadas[0]).toMatchObject({ model: 'modelo-x', system: sys, messages: [{ role: 'user', content: 'Comentário de @ana: Quanto é a escova?' }] });
    expect(chamadas[0]!.output_config.format).toBeTruthy();
    const recusa = { beta: { messages: { parse: async () => ({ stop_reason: 'refusal', parsed_output: null }) } } } as never;
    expect(await decidirComClaude(recusa, 'm', pedido)).toMatchObject({ responder: false });
  });
});

for (const a of ambientes) {
  describe(`IA responde comentários (${a.nome})`, () => {
    it('configuração: padrão "só sugerir"; gestão liga o modo e as regras; validação com mensagem simples', async () => {
      const t = await montar(a);
      const c0 = (await t.como(t.admin, 'GET', '/api/comentarios/config')).json();
      expect(c0).toMatchObject({ iaResponde: false, iaDisponivel: true, ia: { publico: true, privado: false, anuncios: true, negativosParaEquipe: true, limitePorPostHora: 10, limitePorPessoaDia: 2, palavras: [], atrasoMinSeg: 60, atrasoMaxSeg: 180, horario: { ligado: false } } });
      expect((await t.como(t.carla, 'PUT', '/api/comentarios/config', { ligado: true, instagram: true, facebook: true, avisar: true, iaResponde: true })).statusCode).toBe(403);
      const sem = await t.config({ publico: false, privado: false });
      expect(sem.statusCode).toBe(400);
      expect(sem.json().erro).toMatch(/Responder em público/);
      const atraso = await t.config({ atrasoMinSeg: 200, atrasoMaxSeg: 60 });
      expect(atraso.statusCode).toBe(400);
      expect(atraso.json().erro).toBe('A espera mínima não pode passar da máxima.');
      expect((await t.config({ privado: true, palavras: ['procon'], horario: { ligado: true, inicio: '09:00', fim: '19:00', dias: [2, 3] } })).statusCode).toBe(200);
      const c1 = (await t.como(t.admin, 'GET', '/api/comentarios/config')).json();
      expect(c1).toMatchObject({ iaResponde: true, ia: { publico: true, privado: true, palavras: ['procon'], horario: { ligado: true, inicio: '09:00', fim: '19:00', dias: [2, 3] } } });
      // Salvar sem mandar "ia" mantém as regras (a tela antiga não apaga nada).
      await t.como(t.admin, 'PUT', '/api/comentarios/config', { ligado: true, instagram: true, facebook: true, avisar: true });
      expect((await t.como(t.admin, 'GET', '/api/comentarios/config')).json()).toMatchObject({ iaResponde: true, ia: { privado: true, palavras: ['procon'] } });
    });

    it('só sugerir: comentário novo não é respondido pela IA', async () => {
      const t = await montar(a);
      expect((await t.config(null, false)).statusCode).toBe(200);
      await t.comentarios.ocioso();
      await t.ig('igc_1', 'Que horas abrem?');
      await t.passar(10 * MIN);
      expect(t.fia.pedidos).toHaveLength(0);
      expect(t.g.envios()).toHaveLength(0);
      expect((await t.um('Que horas abrem?')).ia).toBeNull();
    });

    it('responde sozinha no Instagram: espera o atraso, manda no Direct e em público (corpo exato) e registra "IA da Sintonia"', async () => {
      const t = await montar(a);
      await t.ligado({ privado: true });
      expect((await t.ig('igc_1', 'Que horas vocês abrem?')).json()).toEqual({ recebidas: 0, comentarios: 1 });
      // Atraso humano: sorteio 0,5 entre 60 e 180 s = 120 s.
      const agendado = await t.um('Que horas vocês abrem?');
      expect(agendado.ia).toMatchObject({ estado: 'agendada' });
      expect(new Date(agendado.ia.quando).getTime()).toBe(INICIO + 120_000);
      expect(await t.passar(119_000)).toBe(0);
      expect(t.g.envios()).toHaveLength(0);
      expect(await t.passar(1_000)).toBe(1);
      expect(t.fia.pedidos).toHaveLength(1);
      expect(t.fia.pedidos[0]).toMatchObject({ chave: 'comentario:instagram:77', p: { rede: 'instagram', autor: '@user77', texto: 'Que horas vocês abrem?', legenda: 'Corte novo da semana', publico: true, privado: true, anuncio: false } });
      expect(t.fia.pedidos[0]!.p.conhecimento).toContain('R$ 150');
      expect(t.g.envios()).toEqual([
        { metodo: 'POST', url: `${IG}/${IGID}/messages`, corpo: { recipient: { comment_id: 'igc_1' }, message: { text: 'Oi! Obrigada pelo comentário. Abrimos de terça a sábado, das 9h às 19h. Quer agendar?' } } },
        { metodo: 'POST', url: `${IG}/igc_1/replies`, corpo: { message: 'Oi! Te mandei uma mensagem no Direct' } },
      ]);
      const c = await t.um('Que horas vocês abrem?');
      expect(c).toMatchObject({ respondido: true, respondidoPor: 'IA da Sintonia', privado: true, lido: true, respostas: [{ texto: 'Oi! Te mandei uma mensagem no Direct', quem: 'IA da Sintonia' }], ia: { estado: 'respondida', motivo: 'Respondeu em público e no privado.', sugestao: null } });
      // A conversa do Direct entrou em Conversas, com a mensagem como da IA.
      const conversa = (await t.repo.listarConversas({ empresaId: 'imperio', telefone: `ig:${IGSID}` }))[0]!;
      expect(c.privadoConversaId).toBe(conversa.id);
      const msgs = await t.repo.mensagens(conversa.id);
      expect(msgs.map((m) => m.autor)).toEqual(['cliente', 'ia']);
      expect(conversa.ultimaMensagemEquipe).toBeFalsy();
      // A volta seguinte não responde de novo.
      expect(await t.passar(10 * MIN)).toBe(0);
      expect(t.g.envios()).toHaveLength(2);
    });

    it('Facebook só em público (padrão): POST /{comentário}/comments, sem mensagem no Messenger', async () => {
      const t = await montar(a);
      await t.ligado({ atrasoMinSeg: 0, atrasoMaxSeg: 0 });
      await t.fb('fbc_1', 'Vocês abrem sábado?');
      await t.passar(0);
      expect(t.fia.pedidos[0]!.p).toMatchObject({ rede: 'facebook', autor: 'Marina Souza', publico: true, privado: false });
      expect(t.g.envios()).toEqual([{ metodo: 'POST', url: `${FB}/fbc_1/comments`, corpo: { message: 'Oi! Abrimos de terça a sábado, das 9h às 19h.' } }]);
      expect(await t.um('Vocês abrem sábado?')).toMatchObject({ respondidoPor: 'IA da Sintonia', ia: { estado: 'respondida', motivo: 'Respondeu em público.' } });
    });

    it('não responde sozinha: negativo, dúvida e preço fora da base vão para a equipe com a sugestão; preço da base sai', async () => {
      const t = await montar(a);
      await t.ligado({ atrasoMinSeg: 0, atrasoMaxSeg: 0 });
      const decisoes: Record<string, DecisaoIa> = {
        'Péssimo atendimento': { sentimento: 'reclamacao', responder: true, motivo: '', publico: 'Sentimos muito! Vamos te chamar.', privado: '' },
        'Vocês fazem mega hair?': { sentimento: 'pergunta', responder: false, motivo: 'Não está na base', publico: 'Vamos confirmar e te respondemos!', privado: '' },
        'Quanto custa a hidratação?': { sentimento: 'pergunta', responder: true, motivo: '', publico: 'A hidratação sai R$ 90!', privado: '' },
        'Quanto é a escova?': { sentimento: 'pergunta', responder: true, motivo: '', publico: 'A escova progressiva sai R$ 150,00.', privado: '' },
      };
      t.fia.st.proxima = (p) => decisoes[p.texto]!;
      let n = 0;
      for (const texto of Object.keys(decisoes)) await t.ig(`igc_${++n}`, texto, { autor: String(100 + n) });
      expect(await t.passar(0)).toBe(4);
      expect(t.g.envios()).toEqual([{ metodo: 'POST', url: `${IG}/igc_4/replies`, corpo: { message: 'A escova progressiva sai R$ 150,00.' } }]);
      expect((await t.um('Péssimo atendimento')).ia).toEqual({ estado: 'equipe', motivo: 'Comentário de reclamação.', sugestao: 'Sentimos muito! Vamos te chamar.', quando: null });
      expect((await t.um('Vocês fazem mega hair?')).ia).toMatchObject({ estado: 'equipe', motivo: 'Ficou em dúvida (Não está na base).', sugestao: 'Vamos confirmar e te respondemos!' });
      expect((await t.um('Quanto custa a hidratação?')).ia).toMatchObject({ estado: 'equipe', motivo: 'A IA citou R$ 90,00, que não está na base de conhecimento.' });
      expect(await t.um('Péssimo atendimento')).toMatchObject({ respondido: false, lido: false });
      // Com "negativos para a equipe" desligado, a reclamação pode ser respondida.
      await t.ligado({ atrasoMinSeg: 0, atrasoMaxSeg: 0, negativosParaEquipe: false });
      await t.ig('igc_9', 'Péssimo atendimento', { autor: '200' });
      await t.passar(0);
      expect(t.g.envios().at(-1)).toEqual({ metodo: 'POST', url: `${IG}/igc_9/replies`, corpo: { message: 'Sentimos muito! Vamos te chamar.' } });
    });

    it('regras antes da IA: palavra proibida, fora do horário, anúncio desligado (a IA nem é chamada)', async () => {
      const t = await montar(a);
      await t.ligado({ palavras: ['procon'], anuncios: false, horario: { ligado: true, inicio: '09:00', fim: '19:00', dias: [1, 2, 3, 4, 5] } });
      await t.ig('igc_1', 'Vou no Procon', { autor: '1' });
      await t.ig('igc_2', 'Promo boa?', { autor: '2', media: 'mid_ad', ad: true });
      t.relogio.t = bahia(2026, 12, 1, 20, 0).getTime(); // terça 20h
      await t.ig('igc_3', 'Abrem amanhã?', { autor: '3' });
      await t.passar(10 * MIN);
      expect(t.fia.pedidos).toHaveLength(0);
      expect(t.g.envios()).toHaveLength(0);
      expect((await t.um('Vou no Procon')).ia).toMatchObject({ estado: 'equipe', motivo: 'Tem a palavra "procon", que a IA nunca responde.' });
      expect((await t.um('Promo boa?')).ia).toMatchObject({ estado: 'equipe', motivo: expect.stringMatching(/não responder anúncios/) });
      expect((await t.um('Abrem amanhã?')).ia).toMatchObject({ estado: 'equipe', motivo: 'Chegou fora do horário em que a IA responde.' });
    });

    it('limites: por post por hora e por pessoa por dia', async () => {
      const t = await montar(a);
      await t.ligado({ atrasoMinSeg: 0, atrasoMaxSeg: 0, limitePorPostHora: 2, limitePorPessoaDia: 1 });
      await t.ig('igc_1', 'Lindo!', { autor: '1' });
      await t.ig('igc_2', 'Amei!', { autor: '2' });
      await t.ig('igc_3', 'Perfeito!', { autor: '3' });
      await t.passar(0);
      expect(t.g.envios().map((x) => x.url)).toEqual([`${IG}/igc_1/replies`, `${IG}/igc_2/replies`]);
      expect((await t.um('Perfeito!')).ia).toMatchObject({ estado: 'equipe', motivo: 'Limite da IA: 2 respostas por post a cada hora.' });
      // Outro post, mesma pessoa no mesmo dia: limite por pessoa.
      await t.ig('igc_4', 'E esse aqui?', { autor: '1', media: 'mid_2' });
      await t.passar(0);
      expect((await t.um('E esse aqui?')).ia).toMatchObject({ estado: 'equipe', motivo: 'Limite da IA: 1 resposta por pessoa por dia.' });
      // Passada uma hora o post libera.
      await t.passar(HORA + MIN);
      await t.ig('igc_5', 'Show!', { autor: '5' });
      await t.passar(0);
      expect(t.g.envios().at(-1)!.url).toBe(`${IG}/igc_5/replies`);
    });

    it('guarda de custo, Serena pausada, plano bloqueado e erro da Meta: vai para a equipe sem quebrar', async () => {
      const t = await montar(a);
      await t.ligado({ atrasoMinSeg: 0, atrasoMaxSeg: 0 });
      t.fia.st.custo = 'estourou';
      await t.ig('igc_1', 'Oi 1', { autor: '1' });
      await t.passar(0);
      expect(t.fia.pedidos).toHaveLength(0);
      expect((await t.um('Oi 1')).ia).toMatchObject({ estado: 'equipe', motivo: 'Limite de uso da IA para esta pessoa hoje (guarda de custo).' });
      t.fia.st.custo = 'ok';
      t.fia.st.ativa = false;
      await t.ig('igc_2', 'Oi 2', { autor: '2' });
      await t.passar(0);
      expect((await t.um('Oi 2')).ia).toMatchObject({ estado: 'equipe', motivo: 'A Serena está desligada ou pausada: a IA não respondeu.' });
      t.fia.st.ativa = true;
      t.fia.st.proxima = () => new IaBloqueada('limite', 'O limite de uso da IA do plano acabou.');
      await t.ig('igc_3', 'Oi 3', { autor: '3' });
      await t.passar(0);
      expect((await t.um('Oi 3')).ia).toMatchObject({ estado: 'equipe', motivo: 'A IA não respondeu: O limite de uso da IA do plano acabou.' });
      t.fia.st.proxima = () => ({ sentimento: 'positivo', responder: true, motivo: '', publico: 'Obrigada!', privado: '' });
      t.g.falhar.add('publico');
      await t.ig('igc_4', 'Oi 4', { autor: '4' });
      await t.passar(0);
      const c4 = await t.um('Oi 4');
      expect(c4).toMatchObject({ respondido: false, ia: { estado: 'equipe', sugestao: 'Obrigada!' } });
      expect(c4.ia.motivo).toMatch(/^Não deu para a IA responder: A Meta recusou/);
    });

    it('privado falhou: a resposta pública que fala do Direct não sai; a equipe recebe a sugestão', async () => {
      const t = await montar(a);
      await t.ligado({ atrasoMinSeg: 0, atrasoMaxSeg: 0, privado: true });
      t.g.falhar.add('privado');
      await t.ig('igc_1', 'Quero agendar');
      await t.passar(0);
      expect(t.g.envios().map((x) => x.url)).toEqual([`${IG}/${IGID}/messages`]);
      expect((await t.um('Quero agendar')).ia).toMatchObject({ estado: 'equipe', sugestao: 'Oi! Te mandei uma mensagem no Direct' });
    });

    it('a equipe respondeu antes, comentário apagado ou IA desligada: a resposta agendada não sai', async () => {
      const t = await montar(a);
      await t.ligado();
      await t.ig('igc_1', 'Pergunta 1', { autor: '1' });
      await t.ig('igc_2', 'Pergunta 2', { autor: '2' });
      await t.ig('igc_3', 'Pergunta 3', { autor: '3' });
      const c1 = await t.um('Pergunta 1');
      expect((await t.como(t.carla, 'POST', `/api/comentarios/${c1.id}/responder`, { texto: 'Oi, respondi eu!' })).statusCode).toBe(200);
      expect((await t.um('Pergunta 1')).ia).toMatchObject({ estado: 'cancelada', motivo: 'Carla Lima respondeu antes da IA.' });
      await t.passar(5 * MIN);
      // Só as perguntas 2 e 3 foram para a IA (a 1 já tinha resposta da Carla).
      expect(t.fia.pedidos.map((x) => x.p.texto)).toEqual(['Pergunta 2', 'Pergunta 3']);
      await t.ig('igc_4', 'Pergunta 4', { autor: '4' });
      expect((await t.um('Pergunta 4')).ia).toMatchObject({ estado: 'agendada' });
      await t.config({}, false);
      expect((await t.um('Pergunta 4')).ia).toMatchObject({ estado: 'cancelada', motivo: 'A IA foi desligada antes de responder.' });
      await t.passar(5 * MIN);
      expect(t.fia.pedidos).toHaveLength(2);
    });

    it('sem IA no servidor: nada é agendado', async () => {
      const t = await montar(a, { semIa: true });
      await t.ligado();
      await t.ig('igc_1', 'Oi!');
      expect((await t.um('Oi!')).ia).toBeNull();
      expect((await t.como(t.admin, 'GET', '/api/comentarios/config')).json()).toMatchObject({ iaDisponivel: false });
    });

    it('comentário preso em "respondendo" (servidor caiu no meio) volta para a equipe', async () => {
      const t = await montar(a);
      await t.ligado({ atrasoMinSeg: 0, atrasoMaxSeg: 0 });
      await t.ig('igc_1', 'Oi!');
      const [pego] = await t.armazem.pegarIaVencidos('imperio', new Date(t.relogio.t), 10);
      expect(pego).toMatchObject({ comentarioId: 'igc_1', iaEstado: 'respondendo' });
      // Na mesma volta ninguém pega de novo.
      expect(await t.armazem.pegarIaVencidos('imperio', new Date(t.relogio.t), 10)).toEqual([]);
      await t.passar(16 * MIN);
      expect((await t.um('Oi!')).ia).toMatchObject({ estado: 'equipe', motivo: expect.stringMatching(/parou no meio/) });
      expect(t.g.envios()).toHaveLength(0);
    });
  });
}

if (temPostgres) {
  describe('IA responde comentários: dois servidores ao mesmo tempo (postgres)', () => {
    it('o mesmo comentário é respondido uma vez só', async () => {
      const a = ambientes.find((x) => x.nome === 'postgres')!;
      const t = await montar(a);
      await t.ligado({ atrasoMinSeg: 0, atrasoMaxSeg: 0 });
      for (let i = 1; i <= 5; i++) await t.ig(`igc_${i}`, `Oi ${i}`, { autor: String(i) });
      const outro = new Comentarios({ ...t.deps, agora: () => new Date(t.relogio.t) });
      const [x, y] = await Promise.all([t.comentarios.processarIa(), outro.processarIa()]);
      expect(x + y).toBe(5);
      expect(t.g.envios().map((p) => p.url).sort()).toEqual([1, 2, 3, 4, 5].map((i) => `${IG}/igc_${i}/replies`).sort());
    });
  });
}
