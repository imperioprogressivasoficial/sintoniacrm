import { describe, expect, it } from 'vitest';
import type { PedidoAgente } from '../src/ai/agente.js';
import { Sintonia } from '../src/app/sintonia.js';
import { ContasMemoria } from '../src/auth/contas.js';
import { gerarHash } from '../src/auth/senha.js';
import type { CanalWhatsApp } from '../src/channels/tipos.js';
import { ArmazemFollowupMemoria } from '../src/followup/armazem.js';
import { Followup } from '../src/followup/followup.js';
import { montarHistorico } from '../src/historico-conversa/historico.js';
import { ArmazemNpsMemoria } from '../src/nps/armazem.js';
import { Nps } from '../src/nps/nps.js';
import { ArmazemCoberturaMemoria, CoberturaIa } from '../src/presenca/cobertura.js';
import { PresencasMemoria } from '../src/presenca/presenca.js';
import { AuditoriaMemoria } from '../src/seguranca/auditoria.js';
import { ArmazemPausaMemoria, ArmazemPausaPostgres, ChaveSerena, conversasParaRetomar, liberadaNesta, portaoIa } from '../src/serena/pausa.js';
import { criarServidor } from '../src/server.js';
import { RepositorioMemoria, type Repositorio } from '../src/store/repositorio.js';
import { bahia, HORA } from '../src/util/tempo.js';
import { fabricas, poolDeTeste } from './repos.js';

/**
 * ia-so-aqui (dono 01/12): com a Serena pausada para todos, "IA atende" + "Ligar só aqui" numa conversa liga a Serena
 * SÓ nela: responde a mensagem que estava sem resposta e as próximas. As outras conversas, os follow-ups e a cobertura
 * continuam pausados. Acaba em "Eu atendo"/Copiloto, finalizar, assumir/transferir, a IA passando para a equipe ou
 * quando a pausa acaba.
 */

const quinta = (h: number, m = 0) => bahia(2026, 11, 5, h, m);

class CanalFalso implements CanalWhatsApp {
  readonly tipo = 'evolution' as const;
  enviados: Array<{ telefone: string; texto: string }> = [];
  lerWebhook() {
    return [];
  }
  async enviarTexto(_c: string, telefone: string, texto: string) {
    this.enviados.push({ telefone, texto });
    return { idExterno: `out-${this.enviados.length}-${Math.random()}` };
  }
}

const bruno = { id: 'u-bruno', nome: 'Bruno Batista' };
const CARLA = '0b6c1d1e-0000-4000-8000-000000000001';

async function montar(f: (typeof fabricas)[number]) {
  const repo: Repositorio = await f.criar();
  const relogio = { t: quinta(13) };
  const agora = () => relogio.t;
  const armazem = f.nome === 'postgres' ? new ArmazemPausaPostgres(await poolDeTeste()) : new ArmazemPausaMemoria();
  const chave = new ChaveSerena({ empresaId: 'imperio', armazem, auditoria: new AuditoriaMemoria(), agora });
  await chave.carregar();
  const portao = portaoIa({ chave, temChaveGeral: () => true });
  const canal = new CanalFalso();
  const pedidos: PedidoAgente[] = [];
  let resposta: { texto: string; acoes: Array<{ tipo: 'passar_para_humano'; motivo: string }> } = { texto: 'Oi! Sou a Serena.', acoes: [] };
  const s = new Sintonia({
    empresaId: 'imperio',
    repo,
    numeros: [{ canalId: 'imperio-norte', unidade: 'norte', canal }],
    agente: { executar: async (p) => (pedidos.push(p), { ...resposta, recusou: false }) },
    agora,
    configIa: async () => ({ modoPadrao: 'ia' }),
    // Como no index.
    modoInicial: portao.modoInicial(async () => 'ia' as const),
    iaDisponivel: (c) => portao.iaParaResposta(c),
    respostaVencida: (c, a) => !chave.liberadaNesta(c) && chave.respostaVencida(c, a),
  });
  let n = 0;
  const escreve = async (texto: string, telefone = `55719900002${String(++n).padStart(2, '0')}`) => {
    await s.receber({ canalId: 'imperio-norte', telefone, nome: `Cliente ${n}`, texto, deMim: false, idExterno: `in-${Math.random()}`, em: relogio.t });
    return (await repo.listarConversas()).find((c) => c.telefone === telefone)!;
  };
  const enviadosPara = (tel: string) => canal.enviados.filter((e) => e.telefone === tel).length;
  const mudarResposta = (r: typeof resposta) => (resposta = r);
  return { repo, relogio, chave, portao, canal, pedidos, s, escreve, enviadosPara, mudarResposta };
}

describe.each(fabricas)('Serena só nesta conversa ($nome)', (f) => {
  it('pausada para todos + "Ligar só aqui": só esta conversa recebe resposta, inclusive a mensagem de 1 hora atrás', async () => {
    const m = await montar(f);
    // Duas conversas no modo IA, respondidas antes da pausa.
    const a = await m.escreve('oi');
    const b = await m.escreve('oi');
    expect([a.modo, b.modo]).toEqual(['ia', 'ia']);
    expect(m.canal.enviados).toHaveLength(2);

    await m.chave.pausar({ ate: null, duracao: 'indefinido' }, { nome: 'Fulana' });
    m.relogio.t = quinta(14);
    await m.escreve('Gostaria de agendar um horário', a.telefone);
    await m.escreve('Quanto custa?', b.telefone);
    expect(m.canal.enviados).toHaveLength(2); // pausada: ninguém responde

    // 1 hora depois, Bruno liga a Serena só na conversa A.
    m.relogio.t = quinta(15);
    await m.s.mudarModo(a.id, 'ia', { liberarSerena: bruno, por: bruno });
    const depois = (await m.repo.buscarConversa(a.id))!;
    expect(depois.iaLiberada).toMatchObject({ porId: 'u-bruno', porNome: 'Bruno Batista' });
    expect(m.chave.liberadaNesta(depois)).toBe(true);
    expect(m.canal.enviados.slice(2).map((e) => e.telefone)).toEqual([a.telefone]); // a pendente foi respondida
    expect(m.enviadosPara(b.telefone)).toBe(1); // B continua sem resposta

    // A próxima mensagem de A é respondida; a de B, não.
    m.relogio.t = quinta(15, 5);
    await m.escreve('pode ser sexta?', a.telefone);
    await m.escreve('alguém?', b.telefone);
    expect(m.enviadosPara(a.telefone)).toBe(3);
    expect(m.enviadosPara(b.telefone)).toBe(1);
    // Conversa nova continua nascendo com a equipe, sem resposta.
    const nova = await m.escreve('primeira vez aqui');
    expect(nova.modo).toBe('humano');
    expect(m.enviadosPara(nova.telefone)).toBe(0);
    // A pausa geral continua valendo para tudo o mais.
    expect(m.chave.pausada()).toBe(true);
    expect(m.portao.iaAtiva()).toBe(false);
    expect(await m.portao.iaPara(depois)).toBe(false); // cobertura, agentes etc. olham este portão

    // Linha no histórico da conversa.
    const eventos = (await m.repo.eventosEntre(quinta(0), quinta(23))).filter((e) => e.conversaId === a.id && e.tipo === 'serena_liberada');
    expect(eventos.map((e) => e.dados?.acao)).toEqual(['ligou']);
  });

  it('voltar para "Eu atendo" encerra: a Serena volta a ficar pausada nesta conversa', async () => {
    const m = await montar(f);
    const a = await m.escreve('oi');
    await m.chave.pausar({ ate: null }, { nome: 'Fulana' });
    await m.s.mudarModo(a.id, 'ia', { liberarSerena: bruno, por: bruno });
    await m.s.mudarModo(a.id, 'humano', { por: bruno });
    expect((await m.repo.buscarConversa(a.id))!.iaLiberada).toBeUndefined();
    // Mesmo se voltar para "IA atende" sem confirmar de novo, fica pausada.
    await m.s.mudarModo(a.id, 'ia', { por: bruno });
    m.relogio.t = quinta(13, 10);
    await m.escreve('oi?', a.telefone);
    expect(m.enviadosPara(a.telefone)).toBe(1);
    const fim = (await m.repo.eventosEntre(quinta(0), quinta(23))).filter((e) => e.tipo === 'serena_liberada').map((e) => [e.dados?.acao, e.dados?.motivo ?? null]);
    expect(fim).toEqual([['ligou', null], ['encerrou', 'eu_atendo']]);
  });

  it('Copiloto, assumir e a IA passando para a equipe também encerram', async () => {
    const m = await montar(f);
    const a = await m.escreve('oi');
    const b = await m.escreve('oi');
    const c = await m.escreve('oi');
    await m.chave.pausar({ ate: null }, { nome: 'Fulana' });
    for (const x of [a, b, c]) await m.s.mudarModo(x.id, 'ia', { liberarSerena: bruno, por: bruno });

    await m.s.mudarModo(a.id, 'copiloto', { por: bruno });
    expect((await m.repo.buscarConversa(a.id))!.iaLiberada).toBeUndefined();

    await m.s.definirResponsavel(b.id, { id: CARLA, nome: 'Carla' }, { id: CARLA, nome: 'Carla' }, 'assumiu');
    const b2 = (await m.repo.buscarConversa(b.id))!;
    expect(b2.iaLiberada).toBeUndefined();
    expect(m.chave.liberadaNesta(b2)).toBe(false);

    m.mudarResposta({ texto: 'Vou chamar a equipe.', acoes: [{ tipo: 'passar_para_humano', motivo: 'pediu uma pessoa' }] });
    m.relogio.t = quinta(13, 5);
    await m.escreve('quero falar com alguém', c.telefone);
    const c2 = (await m.repo.buscarConversa(c.id))!;
    expect(c2.modo).toBe('humano');
    expect(c2.iaLiberada).toBeUndefined();
    const motivos = (await m.repo.eventosEntre(quinta(0), quinta(23))).filter((e) => e.tipo === 'serena_liberada' && e.dados?.acao === 'encerrou').map((e) => e.dados?.motivo);
    expect(motivos.sort()).toEqual(['assumiu', 'copiloto', 'equipe']);
  });

  it('desligar a pausa geral volta ao normal; uma liberação de antes não vale numa pausa nova', async () => {
    const m = await montar(f);
    const a = await m.escreve('oi');
    const b = await m.escreve('oi');
    await m.chave.pausar({ ate: null }, { nome: 'Fulana' });
    await m.s.mudarModo(a.id, 'ia', { liberarSerena: bruno, por: bruno });
    m.relogio.t = quinta(13, 10);
    await m.chave.ligar({ nome: 'Fulana' });
    // Ligada: todo mundo no modo IA volta a ser atendido normalmente.
    m.relogio.t = quinta(13, 15);
    await m.escreve('oi de novo', b.telefone);
    expect(m.enviadosPara(b.telefone)).toBe(2);
    // Pausa nova: a liberação esquecida de A (se ninguém a apagou) não reabre a conversa.
    m.relogio.t = quinta(13, 20);
    await m.chave.pausar({ ate: null }, { nome: 'Fulana' });
    const a2 = (await m.repo.buscarConversa(a.id))!;
    expect(m.chave.liberadaNesta(a2)).toBe(false);
    m.relogio.t = quinta(13, 25);
    const antes = m.enviadosPara(a.telefone);
    await m.escreve('oi?', a.telefone);
    expect(m.enviadosPara(a.telefone)).toBe(antes);
  });
});

describe('Serena só nesta conversa: nada dispara em massa', () => {
  it('follow-ups e cobertura do "Disponível" continuam pausados, também na conversa liberada', async () => {
    const repo = new RepositorioMemoria();
    const relogio = { t: quinta(14) };
    const chave = new ChaveSerena({ empresaId: 'imperio', armazem: new ArmazemPausaMemoria(), agora: () => relogio.t });
    const portao = portaoIa({ chave, temChaveGeral: () => true });
    const canal = new CanalFalso();
    const s = new Sintonia({ empresaId: 'imperio', repo, numeros: [{ canalId: 'imperio-norte', unidade: 'norte', canal }], agente: { executar: async () => ({ texto: 'oi', acoes: [], recusou: false }) }, agora: () => relogio.t, iaDisponivel: (c) => portao.iaParaResposta(c) });
    const armazem = new ArmazemFollowupMemoria();
    const fu = new Followup({ empresaId: 'imperio', armazem, repo, sintonia: () => s, agora: () => relogio.t, pausada: () => chave.pausada() });
    const contas = new ContasMemoria();
    const carla = await contas.criarUsuario({ empresaId: 'imperio', nome: 'Carla Souza', email: 'carla@x.com', papel: 'atendente', unidades: ['norte'], senhaHash: 'x' });
    const cob = new CoberturaIa({ empresaId: 'imperio', armazem: new ArmazemCoberturaMemoria(), repo, contas, presencas: new PresencasMemoria(), comConversa: (id, fn) => s.comConversa(id, fn), temIa: (c) => portao.iaPara(c), reavaliar: (id) => s.reavaliar(id), agora: () => relogio.t });

    const { conversa: a } = await repo.buscarOuCriarConversa({ empresaId: 'imperio', unidade: 'norte', canalId: 'imperio-norte', telefone: '5571990000301', nome: 'Ana', agora: quinta(13) });
    Object.assign(a, { modo: 'ia', etapa: 'em_conversa', ultimaMensagemCliente: quinta(13), ultimaMensagemIa: quinta(13, 1) });
    await repo.salvarConversa(a);
    const { conversa: h } = await repo.buscarOuCriarConversa({ empresaId: 'imperio', unidade: 'norte', canalId: 'imperio-norte', telefone: '5571990000302', nome: 'Helena', agora: quinta(13) });
    Object.assign(h, { modo: 'humano', etapa: 'em_conversa', ultimaMensagemCliente: quinta(13), ultimaMensagemEquipe: quinta(13, 1), responsavelId: carla.id, responsavelNome: carla.nome });
    await repo.salvarConversa(h);
    for (const c of [a, h]) await armazem.programar('imperio', { conversaId: c.id, tipo: 'cadencia', situacao: 'sem_resposta', passo: 0, total: 1, chave: `fu:${c.id}:0`, quando: quinta(13, 59), dados: {} }, quinta(13));

    await chave.pausar({ ate: null }, { nome: 'Fulana' });
    await s.mudarModo(a.id, 'ia', { liberarSerena: bruno, por: bruno });
    await fu.tick();
    for (const c of [a, h]) expect((await armazem.envios(c.id))[0]!.estado).toBe('pendente');
    expect(canal.enviados).toHaveLength(0);
    // Carla sai: a conversa dela não passa para a IA.
    expect(await cob.aoMudar(carla, 'offline')).toEqual({ cobertas: 0, devolvidas: 0 });
    expect((await repo.buscarConversa(h.id))!.modo).toBe('humano');
    // Nada a retomar em massa (a lista da volta da pausa só vale ao ligar de novo, e a liberada é só ela).
    expect(await portao.iaPara((await repo.buscarConversa(a.id))!)).toBe(false);
    expect(conversasParaRetomar(await repo.listarConversas(), relogio.t).length).toBeLessThanOrEqual(1);
  });

  it('finalizar o atendimento encerra a Serena só nesta conversa', async () => {
    const repo = new RepositorioMemoria();
    const relogio = { t: quinta(14) };
    const chave = new ChaveSerena({ empresaId: 'imperio', armazem: new ArmazemPausaMemoria(), agora: () => relogio.t });
    const s = new Sintonia({ empresaId: 'imperio', repo, numeros: [{ canalId: 'imperio-norte', unidade: 'norte', canal: new CanalFalso() }], agente: { executar: async () => ({ texto: 'oi', acoes: [], recusou: false }) }, agora: () => relogio.t });
    const nps = new Nps({ empresaId: 'imperio', armazem: new ArmazemNpsMemoria(), repo, sintonia: () => s, agora: () => relogio.t });
    const { conversa: a } = await repo.buscarOuCriarConversa({ empresaId: 'imperio', unidade: 'norte', canalId: 'imperio-norte', telefone: '5571990000401', nome: 'Ana', agora: quinta(13) });
    await chave.pausar({ ate: null }, { nome: 'Fulana' });
    await s.mudarModo(a.id, 'ia', { liberarSerena: bruno, por: bruno });
    expect(chave.liberadaNesta((await repo.buscarConversa(a.id))!)).toBe(true);
    await nps.finalizar(a.id, { motivo: 'resolvido' }, bruno);
    expect((await repo.buscarConversa(a.id))!.iaLiberada).toBeUndefined();
  });
});

describe('Serena só nesta conversa: regra, rota e histórico', () => {
  it('liberadaNesta: só com a pausa, no modo IA e feita durante esta pausa', () => {
    const pausa = { pausada: true, em: quinta(14) };
    const lib = { porId: 'u', porNome: 'Bruno', em: quinta(15) };
    expect(liberadaNesta({ modo: 'ia', iaLiberada: lib }, pausa)).toBe(true);
    expect(liberadaNesta({ modo: 'copiloto', iaLiberada: lib }, pausa)).toBe(false);
    expect(liberadaNesta({ modo: 'ia' }, pausa)).toBe(false);
    expect(liberadaNesta({ modo: 'ia', iaLiberada: lib }, { pausada: false, em: null })).toBe(false);
    expect(liberadaNesta({ modo: 'ia', iaLiberada: { ...lib, em: quinta(13) } }, pausa)).toBe(false);
  });

  it('histórico: "Bruno ligou a Serena só nesta conversa"', () => {
    const itens = montarHistorico({
      eventos: [
        { tipo: 'serena_liberada', conversaId: 'c1', em: quinta(15), dados: { acao: 'ligou', porNome: 'Bruno Batista' } },
        { tipo: 'serena_liberada', conversaId: 'c1', em: quinta(16), dados: { acao: 'encerrou', motivo: 'finalizou' } },
      ],
      chamadas: [],
      perdas: [],
      etapas: [],
      funis: [],
    });
    expect(itens.map((i) => [i.tipo, i.texto])).toEqual([
      ['serena', 'Bruno ligou a Serena só nesta conversa'],
      ['serena', 'Atendimento finalizado: a Serena voltou a ficar pausada nesta conversa'],
    ]);
  });

  it('rota: login, zod, só com a pausa ligada, auditoria e empresa da conversa', async () => {
    const contas = new ContasMemoria();
    const senhaHash = await gerarHash('Imperio2026xyz');
    await contas.criarUsuario({ empresaId: 'imperio', nome: 'Bruno Batista', email: 'bruno@imperio.com', papel: 'admin', unidades: ['norte'], senhaHash });
    const repo = new RepositorioMemoria();
    const relogio = { t: quinta(14) };
    const chave = new ChaveSerena({ empresaId: 'imperio', armazem: new ArmazemPausaMemoria(), agora: () => relogio.t });
    const portao = portaoIa({ chave, temChaveGeral: () => true });
    const canal = new CanalFalso();
    const sintonia = new Sintonia({ empresaId: 'imperio', repo, numeros: [{ canalId: 'imperio-norte', unidade: 'norte', canal }], agente: { executar: async () => ({ texto: 'Oi! Sou a Serena.', acoes: [], recusou: false }) }, agora: () => relogio.t, iaDisponivel: (c) => portao.iaParaResposta(c) });
    const auditoria = new AuditoriaMemoria();
    const app = criarServidor({ sintonia, repo, auth: { contas }, serenaPausada: () => chave.pausada(), protecao: { auditoria }, agora: () => relogio.t });
    const cookie = String((await app.inject({ method: 'POST', url: '/api/auth/entrar', payload: { email: 'bruno@imperio.com', senha: 'Imperio2026xyz' } })).headers['set-cookie']).split(';')[0]!;
    const { conversa: a } = await repo.buscarOuCriarConversa({ empresaId: 'imperio', unidade: 'norte', canalId: 'imperio-norte', telefone: '5571990000501', nome: 'Ana', agora: quinta(13) });
    Object.assign(a, { modo: 'humano', etapa: 'em_conversa', ultimaMensagemCliente: quinta(13) });
    await repo.salvarConversa(a);
    const modo = (payload: object, c = cookie) => app.inject({ method: 'POST', url: `/api/conversas/${a.id}/modo`, headers: c ? { cookie: c } : {}, payload });

    expect((await modo({ modo: 'ia', soAqui: 'sim' })).statusCode).toBe(400);
    expect((await modo({ modo: 'ia', soAqui: true }, '')).statusCode).toBe(401);

    await chave.pausar({ ate: new Date(relogio.t.getTime() + HORA) }, { nome: 'Fulana' });
    const r = await modo({ modo: 'ia', soAqui: true });
    expect(r.statusCode, r.body).toBe(200);
    expect(r.json()).toEqual({ ok: true, soAqui: true });
    expect((await repo.buscarConversa(a.id))!.iaLiberada).toMatchObject({ porNome: 'Bruno Batista' });
    expect(canal.enviados.map((e) => e.telefone)).toEqual([a.telefone]); // respondeu a pendente
    expect(auditoria.linhas.filter((l) => l.acao.startsWith('serena')).map((l) => [l.acao, l.autorNome, l.alvo])).toEqual([['serena_so_nesta_conversa', 'Bruno Batista', `conversa:${a.id}`]]);
    // A conversa aberta mostra a liberação (para o compositor "Serena atendendo só esta conversa").
    const det = await app.inject({ method: 'GET', url: `/api/conversas/${a.id}`, headers: { cookie } });
    expect(det.json().conversa.iaLiberada).toMatchObject({ porNome: 'Bruno Batista' });

    // "Eu atendo" encerra; sem pausa, soAqui não liga nada de especial.
    await modo({ modo: 'humano' });
    expect((await repo.buscarConversa(a.id))!.iaLiberada).toBeUndefined();
    await chave.ligar({ nome: 'Fulana' });
    expect((await modo({ modo: 'ia', soAqui: true })).json()).toEqual({ ok: true, soAqui: false });
    expect((await repo.buscarConversa(a.id))!.iaLiberada).toBeUndefined();
  });
});
