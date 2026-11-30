import { describe, expect, it } from 'vitest';
import { ContasMemoria } from '../src/auth/contas.js';
import { gerarHash } from '../src/auth/senha.js';
import { Sintonia } from '../src/app/sintonia.js';
import { CanalMeta } from '../src/channels/meta.js';
import { CanalInstagram, CanalMessenger } from '../src/channels/meta-social.js';
import type { CanalWhatsApp } from '../src/channels/tipos.js';
import { AcoesMensagemMemoria, acoesPossiveis, criarAcoesMensagem } from '../src/conversa/acoes-mensagem.js';
import { criarServidor } from '../src/server.js';
import { RepositorioMemoria } from '../src/store/repositorio.js';

/*
 * reacoes-meta: o que o menu de segurar a mensagem manda de verdade para a Meta.
 * Confere o corpo EXATO de cada pedido (fetch falso: nunca vai à rede).
 * - WhatsApp Cloud API: reação = type "reaction" { message_id, emoji } (emoji vazio tira); citando = "context": { message_id }.
 * - Messenger / Instagram: sender_action "react" { message_id, reaction } / "unreact" { message_id }; citando = reply_to { mid }.
 * - Editar e apagar para todos: nenhuma das três APIs tem; fica só na Sintonia, com aviso.
 */

const FB = 'https://graph.facebook.com/v21.0';
const IG = 'https://graph.instagram.com/v21.0';
const PAGE = '1040';
const IGID = '1784';
const PSID = '7001';
const IGSID = '9001';

interface Pedido {
  url: string;
  metodo: string;
  auth?: string;
  corpo: unknown;
}
function metaFalsa(resposta: (url: string) => unknown = () => ({ messages: [{ id: 'wamid.NOVO' }], message_id: 'm_NOVO', recipient_id: 'r' })) {
  const pedidos: Pedido[] = [];
  const f = (async (url: string, init?: RequestInit) => {
    const headers = (init?.headers ?? {}) as Record<string, string>;
    pedidos.push({ url, metodo: init?.method ?? 'GET', auth: headers.authorization, corpo: typeof init?.body === 'string' ? JSON.parse(init.body) : undefined });
    return new Response(JSON.stringify(resposta(url)), { status: 200, headers: { 'content-type': 'application/json' } });
  }) as typeof fetch;
  return { f, pedidos };
}

describe('Corpo enviado à Meta: WhatsApp Cloud API', () => {
  const alvo = { idExterno: 'wamid.A', telefone: '5571988887777', deMim: false };

  it('reação, tirar a reação e resposta citando (corpos exatos)', async () => {
    const g = metaFalsa();
    const meta = new CanalMeta('tok', g.f);
    await meta.enviarReacao('123', alvo, '❤️');
    await meta.enviarReacao('123', alvo, '');
    const r = await meta.enviarCitando('123', '5571988887777', 'Pode sim, às 15h', { ...alvo, texto: 'Tem horário amanhã?' });
    expect(r.idExterno).toBe('wamid.NOVO');
    expect(g.pedidos).toEqual([
      { url: `${FB}/123/messages`, metodo: 'POST', auth: 'Bearer tok', corpo: { messaging_product: 'whatsapp', recipient_type: 'individual', to: '5571988887777', type: 'reaction', reaction: { message_id: 'wamid.A', emoji: '❤️' } } },
      { url: `${FB}/123/messages`, metodo: 'POST', auth: 'Bearer tok', corpo: { messaging_product: 'whatsapp', recipient_type: 'individual', to: '5571988887777', type: 'reaction', reaction: { message_id: 'wamid.A', emoji: '' } } },
      { url: `${FB}/123/messages`, metodo: 'POST', auth: 'Bearer tok', corpo: { messaging_product: 'whatsapp', recipient_type: 'individual', to: '5571988887777', context: { message_id: 'wamid.A' }, type: 'text', text: { body: 'Pode sim, às 15h', preview_url: false } } },
    ]);
  });

  it('não tem editar nem apagar para todos', () => {
    const meta: CanalWhatsApp = new CanalMeta('tok', metaFalsa().f);
    expect(meta.editarTexto).toBeUndefined();
    expect(meta.apagarParaTodos).toBeUndefined();
  });
});

describe('Corpo enviado à Meta: Messenger e Instagram', () => {
  it('Messenger: react, unreact e reply_to (corpos exatos, na Página)', async () => {
    const g = metaFalsa();
    const fb = new CanalMessenger({ token: 'EAAPAGE', contaId: PAGE }, g.f);
    await fb.enviarReacao(`fb-${PAGE}`, { idExterno: 'm_CLI', telefone: `fb:${PSID}`, deMim: false }, '😂');
    await fb.enviarReacao(`fb-${PAGE}`, { idExterno: 'm_CLI', telefone: `fb:${PSID}`, deMim: false }, '');
    const r = await fb.enviarCitando(`fb-${PAGE}`, `fb:${PSID}`, 'Temos sim!', { idExterno: 'm_CLI', telefone: `fb:${PSID}`, deMim: false, texto: 'Tem horário?' });
    expect(r.idExterno).toBe('m_NOVO');
    expect(g.pedidos).toEqual([
      { url: `${FB}/${PAGE}/messages`, metodo: 'POST', auth: 'Bearer EAAPAGE', corpo: { recipient: { id: PSID }, sender_action: 'react', payload: { message_id: 'm_CLI', reaction: '😂' } } },
      { url: `${FB}/${PAGE}/messages`, metodo: 'POST', auth: 'Bearer EAAPAGE', corpo: { recipient: { id: PSID }, sender_action: 'unreact', payload: { message_id: 'm_CLI' } } },
      { url: `${FB}/${PAGE}/messages`, metodo: 'POST', auth: 'Bearer EAAPAGE', corpo: { recipient: { id: PSID }, messaging_type: 'RESPONSE', message: { text: 'Temos sim!' }, reply_to: { mid: 'm_CLI' } } },
    ]);
  });

  it('Instagram (login do Instagram e Página ligada): react e reply_to no endpoint certo', async () => {
    const g = metaFalsa();
    const alvo = { idExterno: 'aWdfZAG1', telefone: `ig:${IGSID}`, deMim: true };
    await new CanalInstagram({ token: 'IGAAX', contaId: IGID }, g.f).enviarReacao(`ig-${IGID}`, alvo, '❤️');
    await new CanalInstagram({ token: 'EAAPAGE', contaId: IGID, pageId: PAGE }, g.f).enviarReacao(`ig-${IGID}`, alvo, '🙏');
    await new CanalInstagram({ token: 'IGAAX', contaId: IGID }, g.f).enviarCitando(`ig-${IGID}`, `ig:${IGSID}`, 'Oi!', { ...alvo, texto: 'x' });
    expect(g.pedidos).toEqual([
      { url: `${IG}/${IGID}/messages`, metodo: 'POST', auth: 'Bearer IGAAX', corpo: { recipient: { id: IGSID }, sender_action: 'react', payload: { message_id: 'aWdfZAG1', reaction: '❤️' } } },
      { url: `${FB}/${PAGE}/messages`, metodo: 'POST', auth: 'Bearer EAAPAGE', corpo: { recipient: { id: IGSID }, sender_action: 'react', payload: { message_id: 'aWdfZAG1', reaction: '🙏' } } },
      { url: `${IG}/${IGID}/messages`, metodo: 'POST', auth: 'Bearer IGAAX', corpo: { recipient: { id: IGSID }, messaging_type: 'RESPONSE', message: { text: 'Oi!' }, reply_to: { mid: 'aWdfZAG1' } } },
    ]);
  });

  it('resposta longa: a citação vai só na primeira parte', async () => {
    const g = metaFalsa();
    await new CanalMessenger({ token: 'T', contaId: PAGE }, g.f).enviarCitando('', `fb:${PSID}`, 'palavra '.repeat(400), { idExterno: 'm_CLI', telefone: `fb:${PSID}`, deMim: false, texto: 'x' });
    expect(g.pedidos).toHaveLength(2);
    expect((g.pedidos[0]!.corpo as Record<string, unknown>).reply_to).toEqual({ mid: 'm_CLI' });
    expect((g.pedidos[1]!.corpo as Record<string, unknown>).reply_to).toBeUndefined();
  });

  it('não têm editar nem apagar para todos; conversa sem PSID é recusada', async () => {
    const fb: CanalWhatsApp = new CanalMessenger({ token: 'T', contaId: PAGE }, metaFalsa().f);
    const ig: CanalWhatsApp = new CanalInstagram({ token: 'IGAA', contaId: IGID }, metaFalsa().f);
    for (const c of [fb, ig]) {
      expect(c.editarTexto).toBeUndefined();
      expect(c.apagarParaTodos).toBeUndefined();
    }
    await expect(fb.enviarReacao!('', { idExterno: 'm', telefone: '5571988887777', deMim: false }, '👍')).rejects.toThrow('PSID');
  });
});

/** Conversa de verdade (servidor + rotas do menu) ligada a um canal da Meta com fetch falso. */
async function montar(canal: CanalWhatsApp, canalId: string, telefone: string) {
  const repo = new RepositorioMemoria();
  const contas = new ContasMemoria();
  const senhaHash = await gerarHash('Imperio2026xyz');
  await contas.criarUsuario({ empresaId: 'imperio', nome: 'Bruno', email: 'bruno@imperio.com', papel: 'admin', unidades: [], senhaHash });
  const sintonia = new Sintonia({ empresaId: 'imperio', repo, numeros: [{ canalId, unidade: 'norte' as const, canal }], agente: { executar: async () => ({ texto: '', acoes: [], recusou: false }) } });
  const agora = new Date();
  const { conversa: c } = await repo.buscarOuCriarConversa({ empresaId: 'imperio', unidade: 'norte', canalId, telefone, nome: 'Juliana', agora });
  const ids: Record<string, string> = {};
  const add = async (chave: string, autor: 'cliente' | 'equipe', texto: string, idExterno: string, minutosAtras: number) => {
    ids[chave] = crypto.randomUUID();
    await repo.adicionarMensagem({ id: ids[chave], conversaId: c.id, autor, autorNome: autor === 'equipe' ? 'Bruno' : undefined, texto, idExterno, em: new Date(agora.getTime() - minutosAtras * 60_000) });
  };
  await add('antiga', 'cliente', 'Mensagem de dois meses atrás', 'mid.ANTIGA', 60 * 24 * 60);
  await add('cliente', 'cliente', 'Tem horário amanhã?', 'mid.CLI', 10);
  await add('loja', 'equipe', 'Temos às 15h', 'mid.LOJA', 2);
  // a cliente escreveu há 10 min: janela de 24 h aberta (Messenger, Instagram e API oficial)
  await repo.salvarConversa({ ...(await repo.buscarConversa(c.id))!, ultimaMensagemCliente: new Date(agora.getTime() - 10 * 60_000) });
  const acoes = criarAcoesMensagem({ repo, empresaId: 'imperio', armazem: new AcoesMensagemMemoria(), sintonia });
  const app = criarServidor({ sintonia, repo, auth: { contas }, acoesMensagem: acoes, evolution: { canal } });
  acoes.registrar(app);
  const cookie = String((await app.inject({ method: 'POST', url: '/api/auth/entrar', payload: { email: 'bruno@imperio.com', senha: 'Imperio2026xyz' } })).headers['set-cookie']).split(';')[0]!;
  const url = (msg: string, acao: string) => `/api/conversas/${c.id}/mensagens/${ids[msg]}/${acao}`;
  const post = (u: string, payload: unknown) => app.inject({ method: 'POST', url: u, payload: payload as Record<string, unknown>, headers: { cookie } });
  const get = (u: string) => app.inject({ method: 'GET', url: u, headers: { cookie } });
  return { app, c, ids, url, post, get };
}

describe('Menu da mensagem nos canais da Meta (rotas)', () => {
  it('Messenger: reagir e responder citando chegam; editar e apagar ficam só na Sintonia com aviso do Messenger', async () => {
    const g = metaFalsa();
    const t = await montar(new CanalMessenger({ token: 'T', contaId: PAGE }, g.f), `fb-${PAGE}`, `fb:${PSID}`);
    expect((await t.post(t.url('cliente', 'reacao'), { emoji: '👍' })).json()).toEqual({ ok: true, noWhatsApp: true });
    expect(g.pedidos.at(-1)!.corpo).toEqual({ recipient: { id: PSID }, sender_action: 'react', payload: { message_id: 'mid.CLI', reaction: '👍' } });
    expect((await t.post(t.url('cliente', 'reacao'), { emoji: null })).json()).toEqual({ ok: true, noWhatsApp: true });
    expect(g.pedidos.at(-1)!.corpo).toEqual({ recipient: { id: PSID }, sender_action: 'unreact', payload: { message_id: 'mid.CLI' } });

    const resp = (await t.post(`/api/conversas/${t.c.id}/responder`, { texto: 'Pode vir!', citadaId: t.ids.cliente })).json();
    expect(resp).toMatchObject({ ok: true, citadoNoWhatsApp: true });
    expect(g.pedidos.at(-1)!.corpo).toEqual({ recipient: { id: PSID }, messaging_type: 'RESPONSE', message: { text: 'Pode vir!' }, reply_to: { mid: 'mid.CLI' } });

    const antes = g.pedidos.length;
    const ed = (await t.post(t.url('loja', 'editar'), { texto: 'Temos às 16h' })).json();
    expect(ed).toMatchObject({ ok: true, noWhatsApp: false });
    expect(ed.aviso).toBe('O Messenger não deixa a empresa editar mensagem já enviada: mudou só na Sintonia. A cliente continua vendo o texto antigo.');
    const ap = await t.post(t.url('loja', 'apagar'), { modo: 'todos' });
    expect(ap.statusCode).toBe(409);
    expect(ap.json().erro).toBe('O Messenger não deixa a empresa apagar para todos. Use "Apagar só daqui".');
    expect(g.pedidos.length).toBe(antes); // nada foi pedido à Meta

    const pode = (await t.get(t.url('loja', 'acoes'))).json();
    expect(pode).toMatchObject({ reagirNoWhatsApp: true, editarNoWhatsApp: false, apagarParaTodos: false, apagarAqui: true });
    const canal = (await t.get(`/api/conversas/${t.c.id}`)).json().acoes.canal;
    expect(canal).toEqual({ tipo: 'messenger', nome: 'Messenger', reagirDias: null, reagir: true, citar: true, editar: false, apagar: false });
    expect((await t.get(t.url('loja', 'dados'))).json()).toMatchObject({ noWhatsApp: true, canal: 'Messenger' });
  });

  it('Instagram: aviso fala do Instagram', async () => {
    const g = metaFalsa();
    const t = await montar(new CanalInstagram({ token: 'IGAA', contaId: IGID }, g.f), `ig-${IGID}`, `ig:${IGSID}`);
    expect((await t.post(t.url('cliente', 'reacao'), { emoji: '❤️' })).json()).toEqual({ ok: true, noWhatsApp: true });
    expect(g.pedidos.at(-1)).toMatchObject({ url: `${IG}/${IGID}/messages`, corpo: { recipient: { id: IGSID }, sender_action: 'react', payload: { message_id: 'mid.CLI', reaction: '❤️' } } });
    expect((await t.post(t.url('loja', 'editar'), { texto: 'novo' })).json().aviso).toMatch(/^O Instagram não deixa a empresa editar/);
  });

  it('API oficial: reação a mensagem com mais de 30 dias fica só na Sintonia (a Meta não entregaria)', async () => {
    const g = metaFalsa();
    const t = await montar(new CanalMeta('tok', g.f), '123', '5571988887777');
    const velha = (await t.post(t.url('antiga', 'reacao'), { emoji: '👍' })).json();
    expect(velha).toEqual({ ok: true, noWhatsApp: false, aviso: 'A API oficial do WhatsApp só leva reação a mensagens de até 30 dias: ficou só na Sintonia.' });
    expect(g.pedidos).toHaveLength(0);
    expect((await t.get(t.url('antiga', 'acoes'))).json()).toMatchObject({ reagir: true, reagirNoWhatsApp: false });
    expect((await t.post(t.url('cliente', 'reacao'), { emoji: '👍' })).json()).toEqual({ ok: true, noWhatsApp: true });
    expect(g.pedidos[0]!.corpo).toEqual({ messaging_product: 'whatsapp', recipient_type: 'individual', to: '5571988887777', type: 'reaction', reaction: { message_id: 'mid.CLI', emoji: '👍' } });
    expect((await t.get(`/api/conversas/${t.c.id}`)).json().acoes.canal).toMatchObject({ tipo: 'meta', nome: 'WhatsApp', reagirDias: 30, reagir: true, citar: true, editar: false, apagar: false });
    expect((await t.post(t.url('loja', 'editar'), { texto: 'Temos às 16h' })).json().aviso).toMatch(/^A API oficial do WhatsApp não deixa editar/);
  });

  it('a Meta recusou a reação: fica na Sintonia e o aviso diz o canal', async () => {
    const f = (async () => new Response(JSON.stringify({ error: { message: 'x', code: 100 } }), { status: 400 })) as unknown as typeof fetch;
    const t = await montar(new CanalInstagram({ token: 'IGAA', contaId: IGID }, f), `ig-${IGID}`, `ig:${IGSID}`);
    const r = (await t.post(t.url('cliente', 'reacao'), { emoji: '👍' })).json();
    expect(r).toMatchObject({ ok: true, noWhatsApp: false });
    expect(r.aviso).toMatch(/^A reação ficou na Sintonia, mas não chegou ao Instagram:/);
  });

  it('acoesPossiveis: prazo de 30 dias só vale para a API oficial', () => {
    const agora = new Date('2026-11-30T12:00:00Z');
    const m = { id: 'x', conversaId: 'c', autor: 'cliente' as const, texto: 'oi', idExterno: 'mid', em: new Date('2026-10-01T12:00:00Z') };
    const base = { agora, apagada: null, transcrita: false };
    expect(acoesPossiveis(m, { ...base, canal: new CanalMeta('t', metaFalsa().f) }).reagirNoWhatsApp).toBe(false);
    expect(acoesPossiveis(m, { ...base, canal: new CanalMessenger({ token: 'T', contaId: PAGE }, metaFalsa().f) }).reagirNoWhatsApp).toBe(true);
  });
});
