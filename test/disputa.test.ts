import Fastify from 'fastify';
import { describe, expect, it } from 'vitest';
import type { PedidoAgente, RespostaAgente } from '../src/ai/agente.js';
import { Sintonia } from '../src/app/sintonia.js';
import { ContasMemoria, type Usuario } from '../src/auth/contas.js';
import type { CanalWhatsApp } from '../src/channels/tipos.js';
import { ArmazemDisputaMemoria, ArmazemDisputaPostgres, calcularPlacar, Disputa, IA, normalizarDisputa, type Lance } from '../src/disputa/disputa.js';
import { registrarDisputa } from '../src/disputa/rotas.js';
import { observarEventos } from '../src/notificacoes/notificador.js';
import { ArmazemRodizioMemoria, Rodizio } from '../src/rodizio/rodizio.js';
import { PresencasMemoria } from '../src/presenca/presenca.js';
import type { Repositorio } from '../src/store/repositorio.js';
import { bahia } from '../src/util/tempo.js';
import { fabricas, poolDeTeste } from './repos.js';

/**
 * disputa: puxar o lead (IA × equipe), trava da IA até agendar, "Entrar mesmo assim" com motivo, a IA entrando por
 * sinal, crédito do agendamento para quem puxou e o placar. Memória sempre; Postgres com SINTONIA_TESTE_PG.
 */

const quinta = (h: number, m = 0, s = 0) => new Date(bahia(2026, 11, 5, h, m).getTime() + s * 1000);

class CanalFalso implements CanalWhatsApp {
  readonly tipo = 'evolution' as const;
  enviados: string[] = [];
  lerWebhook() {
    return [];
  }
  async enviarTexto(_c: string, _t: string, texto: string) {
    this.enviados.push(texto);
    return { idExterno: `out-${this.enviados.length}-${Math.random()}` };
  }
}

const AGENDOU = { tipo: 'agendou' as const, clienteTrinksId: 7, agendamento: { trinksId: 99, unidade: 'norte', servico: 'Progressiva', inicio: bahia(2026, 11, 9, 15), duracaoMin: 120 } };

async function montar(f: (typeof fabricas)[number], o: { modoPadrao?: 'ia' | 'copiloto' | 'humano'; ligada?: boolean; disponivel?: boolean; sinais?: { indisponivel?: boolean; devolveu?: boolean }; assumirAposMin?: number } = {}) {
  const repo: Repositorio = await f.criar();
  const pool = f.nome === 'postgres' ? await poolDeTeste() : undefined;
  if (pool) await pool.query('truncate sintonia.disputa_config, sintonia.disputa_lances, sintonia.disputa_eventos cascade');
  const armazem = pool ? new ArmazemDisputaPostgres(pool) : new ArmazemDisputaMemoria();
  const contas = new ContasMemoria();
  const novo = (nome: string, papel: Usuario['papel'] = 'atendente') => contas.criarUsuario({ empresaId: 'imperio', nome, email: `${nome.split(' ')[0]!.toLowerCase()}@x.com`, papel, unidades: ['norte'], senhaHash: 'x' });
  const ana = await novo('Ana Lima');
  const bia = await novo('Bia Rocha');
  const gerente = await novo('Gil Gerente', 'gerente');
  const canal = new CanalFalso();
  const relogio = { t: quinta(14) };
  const pedidos: PedidoAgente[] = [];
  const respostas: Array<Partial<RespostaAgente>> = [];
  const timers: Array<{ quando: Date; fn: () => void }> = [];
  const avisos: string[] = [];
  let s!: Sintonia;
  const disputa = new Disputa({
    empresaId: 'imperio',
    armazem,
    repo,
    sintonia: () => s,
    alguemDisponivel: async () => o.disponivel ?? true,
    avisar: async (_c, _l, seg) => void avisos.push(`Lead novo — ${seg} s para puxar`),
    agendar: (quando, fn) => void timers.push({ quando, fn }),
    nomeIa: () => 'Serena',
    agora: () => relogio.t,
  });
  observarEventos(repo, (e) => disputa.aoEvento(e));
  s = new Sintonia({
    empresaId: 'imperio',
    repo,
    numeros: [{ canalId: 'imperio-norte', unidade: 'norte', canal }],
    agente: { executar: async (p) => (pedidos.push(p), { texto: 'Oi! Sou a Serena.', acoes: [], recusou: false, ...(respostas.shift() ?? {}) }) },
    agora: () => relogio.t,
    configIa: async () => ({ modoPadrao: o.modoPadrao ?? 'ia', assumirAposMin: o.assumirAposMin ?? 5 }),
    disputa,
  });
  await disputa.salvarConfig({ ligada: o.ligada ?? true, segundosPuxar: 60, horasTrava: 12, sinais: { indisponivel: o.sinais?.indisponivel ?? true, devolveu: o.sinais?.devolveu ?? true } }, 'teste');
  let n = 0;
  const cliente = async (texto = 'Oi, quero agendar', tel = '5571999990001') => {
    await s.receber({ canalId: 'imperio-norte', telefone: tel, nome: 'Maria', texto, deMim: false, idExterno: `in-${++n}`, em: relogio.t });
    await disputa.ocioso();
    return (await repo.listarConversas({ empresaId: 'imperio' })).find((c) => c.telefone === tel)!;
  };
  const conversa = async (id: string) => (await repo.buscarConversa(id))!;
  const andar = async (seg: number) => {
    relogio.t = new Date(relogio.t.getTime() + seg * 1000);
  };
  /** O relógio da Sintonia e o timer do prazo. */
  const prazo = async () => {
    for (const t of timers.splice(0)) if (t.quando.getTime() <= relogio.t.getTime()) t.fn();
    await s.tick();
    await new Promise((r) => setTimeout(r, 20));
    await disputa.ocioso();
  };
  const ativo = (id: string) => armazem.ativo(id);
  return { repo, armazem, disputa, s, canal, relogio, pedidos, respostas, timers, avisos, cliente, conversa, andar, prazo, ativo, ana, bia, gerente, contas };
}

describe.each(fabricas)('Disputa IA × equipe ($nome)', (f) => {
  it('lead novo abre a disputa: a IA espera o prazo e a equipe é avisada', async () => {
    const m = await montar(f);
    const c = await m.cliente();
    expect(m.pedidos).toHaveLength(0);
    expect(m.canal.enviados).toHaveLength(0);
    expect(m.avisos).toEqual(['Lead novo — 60 s para puxar']);
    const l = await m.ativo(c.id);
    expect(l?.puxadoPor).toBeNull();
    expect(l!.prazoAte.getTime() - l!.abertoEm.getTime()).toBe(60_000);
    expect(m.timers).toHaveLength(1);
    expect(await m.disputa.estadoDe(c)).toMatchObject({ estado: 'puxar', segundos: 60 });
  });

  it('puxar dentro do tempo: a atendente fica dona e a IA não responde no prazo', async () => {
    const m = await montar(f);
    const c = await m.cliente();
    await m.andar(20);
    const puxada = await m.disputa.puxar(c.id, m.ana);
    expect(puxada?.responsavelId).toBe(m.ana.id);
    const depois = await m.conversa(c.id);
    expect(depois.modo).toBe('copiloto');
    expect(depois.responsavelId).toBe(m.ana.id);
    // Bia chegou depois: perdeu.
    await expect(m.disputa.puxar(c.id, m.bia)).resolves.toBeUndefined();
    await m.andar(45);
    await m.prazo();
    await m.s.reavaliar(c.id);
    expect(m.canal.enviados).toHaveLength(0);
    const l = await m.ativo(c.id);
    expect(l).toMatchObject({ puxadoPor: m.ana.id, puxadoNome: 'Ana Lima' });
    expect(l!.puxadoEm!.getTime() - l!.abertoEm.getTime()).toBe(20_000);
    // A primeira resposta da Ana conta no placar dela.
    await m.andar(10);
    await m.s.equipeEnviou(c.id, 'Oi Maria! Sou a Ana.', 'Ana Lima', m.ana);
    await m.disputa.ocioso();
    expect((await m.ativo(c.id))!.primeiraRespostaEm).not.toBeNull();
  });

  it('IA puxa depois do tempo e responde; a atendente fica travada (recusa sem motivo)', async () => {
    const m = await montar(f, { modoPadrao: 'copiloto' });
    const c = await m.cliente();
    await m.andar(61);
    await m.prazo();
    expect(m.canal.enviados).toEqual(['Oi! Sou a Serena.']);
    const depois = await m.conversa(c.id);
    expect(depois.modo).toBe('ia');
    expect((await m.ativo(c.id))!.puxadoPor).toBe(IA);
    expect(await m.disputa.estadoDe(depois)).toMatchObject({ estado: 'ia_trava' });
    // Trava: assumir, enviar e mudar o modo são recusados com o código para "Entrar mesmo assim".
    await expect(m.disputa.puxar(c.id, m.ana)).rejects.toMatchObject({ statusCode: 409, codigo: 'ia_atendendo' });
    await expect(m.s.equipeEnviou(c.id, 'Oi, sou a Ana', 'Ana Lima', m.ana)).rejects.toMatchObject({ statusCode: 409, codigo: 'ia_atendendo' });
    await expect(m.disputa.antesDeMudarModo(depois, 'humano', m.ana)).rejects.toMatchObject({ codigo: 'ia_atendendo' });
    // Digitar não pausa a IA.
    await m.s.equipeDigitando(c.id, m.ana);
    expect((await m.conversa(c.id)).pausaIaAte).toBeUndefined();
    // Cliente responde: a IA segue (não abre outro lance).
    await m.andar(30);
    await m.cliente('Pode ser sábado?');
    expect(m.canal.enviados).toHaveLength(2);
    expect(m.avisos).toHaveLength(1);
  });

  it('"Entrar mesmo assim" com motivo: registra a interrupção e a pessoa vira dona; o agendamento continua da IA', async () => {
    const m = await montar(f);
    const c = await m.cliente();
    await m.andar(61);
    await m.prazo();
    await m.andar(30);
    const r = await m.disputa.entrar(c.id, m.bia, 'reclamacao', 'Cliente irritada com o preço');
    expect(r.entrou).toBe(true);
    const depois = await m.conversa(c.id);
    expect(depois).toMatchObject({ modo: 'humano', responsavelId: m.bia.id });
    const notas = (await m.repo.mensagens(c.id)).filter((x) => x.autor === 'sistema').map((x) => x.texto);
    expect(notas.some((t) => t.includes('Bia Rocha entrou na conversa de Serena') && t.includes('Reclamação'))).toBe(true);
    await m.s.equipeEnviou(c.id, 'Oi, aqui é a Bia', 'Bia Rocha', m.bia);
    // Bia agenda: o crédito é da IA (puxou); Bia ganha "ajudou".
    await m.s.equipeAgendou(c.id, AGENDOU, 'Bia Rocha', m.bia);
    await m.disputa.ocioso();
    const p = await m.disputa.placar(quinta(0), quinta(23));
    const ia = p.ranking.find((x) => x.ia)!;
    const bia = p.ranking.find((x) => x.id === m.bia.id)!;
    expect(ia).toMatchObject({ puxados: 1, agendamentos: 1, conversaoPct: 100, interrupcoesSofridas: 1, ajudas: 0 });
    expect(bia).toMatchObject({ puxados: 0, agendamentos: 0, interrupcoesFeitas: 1, ajudas: 1 });
    expect(ia.tempoPuxarSeg).toBe(61);
    // Sem trava (a IA não é mais dona): entrar de novo não faz nada.
    expect((await m.disputa.entrar(c.id, m.ana, 'urgencia')).entrou).toBe(false);
  });

  it('IA entra por sinal: a atendente dona não respondeu em N min → "IA ajudou"; agendamento conta para quem puxou', async () => {
    const m = await montar(f, { modoPadrao: 'copiloto', assumirAposMin: 5 });
    const c = await m.cliente();
    await m.andar(10);
    await m.disputa.puxar(c.id, m.ana);
    await m.andar(30);
    await m.s.equipeEnviou(c.id, 'Oi Maria! Já vejo um horário.', 'Ana Lima', m.ana);
    // A cliente responde e a Ana some por 6 min (assumirSemResposta = 5 min).
    await m.andar(20 * 60);
    await m.cliente('E aí? Tem horário?');
    expect(m.canal.enviados).toHaveLength(1);
    await m.andar(6 * 60);
    m.respostas.push({ texto: 'Tenho sábado às 15h, já marquei pra você!', acoes: [AGENDOU] });
    await m.s.reavaliar(c.id);
    await m.disputa.ocioso();
    expect(m.canal.enviados.at(-1)).toContain('sábado');
    const p = await m.disputa.placar(quinta(0), quinta(23, 59));
    const ana = p.ranking.find((x) => x.id === m.ana.id)!;
    const ia = p.ranking.find((x) => x.ia)!;
    expect(ana).toMatchObject({ puxados: 1, agendamentos: 1, conversaoPct: 100, tempoPuxarSeg: 10 });
    expect(ana.primeiraRespostaSeg).toBe(40);
    expect(ia).toMatchObject({ puxados: 0, agendamentos: 0, ajudas: 1 });
    expect(p.equipe).toMatchObject({ puxados: 1, agendamentos: 1 });
    // A rodada fechou com o agendamento.
    expect(await m.ativo(c.id)).toBeUndefined();
  });

  it('ninguém disponível: a IA puxa na hora (não faz a cliente esperar à toa)', async () => {
    const m = await montar(f, { disponivel: false });
    const c = await m.cliente();
    expect(m.canal.enviados).toHaveLength(1);
    expect((await m.ativo(c.id))!.puxadoPor).toBe(IA);
  });

  it('disputa desligada: tudo como antes (a IA responde na hora, sem lance)', async () => {
    const m = await montar(f, { ligada: false });
    const c = await m.cliente();
    expect(m.canal.enviados).toHaveLength(1);
    expect(await m.ativo(c.id)).toBeUndefined();
    await m.s.equipeEnviou(c.id, 'oi', 'Ana Lima', m.ana);
  });

  it('modo humano (manual) fica de fora da disputa', async () => {
    const m = await montar(f, { modoPadrao: 'humano' });
    const c = await m.cliente();
    expect(await m.ativo(c.id)).toBeUndefined();
    expect(m.canal.enviados).toHaveLength(0);
    expect(m.avisos).toHaveLength(0);
  });

  it('devolver para a IA: sinal ligado vira "IA ajudou"; desligado é recusado', async () => {
    const m = await montar(f, { modoPadrao: 'copiloto', sinais: { devolveu: false } });
    const c = await m.cliente();
    await m.disputa.puxar(c.id, m.ana);
    const ca = await m.conversa(c.id);
    await expect(m.disputa.antesDeMudarModo(ca, 'ia', m.ana)).rejects.toMatchObject({ codigo: 'devolver_desligado' });
    await m.disputa.salvarConfig({ sinais: { devolveu: true } }, 'teste');
    await m.disputa.antesDeMudarModo(ca, 'ia', m.ana);
    const p = await m.disputa.placar(quinta(0), quinta(23));
    expect(p.ranking.find((x) => x.ia)!.ajudas).toBe(1);
  });

  it('cliente voltando numa conversa que esfriou abre lance novo; continuar a conversa não abre', async () => {
    const m = await montar(f);
    const c = await m.cliente();
    await m.andar(61);
    await m.prazo();
    const primeiro = (await m.ativo(c.id))!.id;
    await m.andar(13 * 3600);
    // Esfriou: a trava acabou sozinha.
    expect(await m.disputa.travada(await m.conversa(c.id))).toBe(false);
    await m.cliente('Oi de novo!');
    const novo = await m.ativo(c.id);
    expect(novo!.id).not.toBe(primeiro);
    expect(novo!.puxadoPor).toBeNull();
    expect(m.avisos).toHaveLength(2);
  });

  it('a equipe respondendo pelo celular com a IA travada conta como interrupção', async () => {
    const m = await montar(f);
    const c = await m.cliente();
    await m.andar(61);
    await m.prazo();
    await m.andar(30);
    await m.s.receber({ canalId: 'imperio-norte', telefone: c.telefone, texto: 'Oi, aqui é da loja', deMim: true, idExterno: 'cel-1', em: m.relogio.t });
    const p = await m.disputa.placar(quinta(0), quinta(23));
    expect(p.ranking.find((x) => x.ia)!.interrupcoesSofridas).toBe(1);
    expect((await m.ativo(c.id))!.liberadoMotivo).toBe('celular');
  });

  it('o rodízio não distribui lead novo com a disputa ligada', async () => {
    const m = await montar(f, { modoPadrao: 'copiloto' });
    const presencas = new PresencasMemoria();
    const rod = new Rodizio({ armazem: new ArmazemRodizioMemoria(m.repo), contas: m.contas, presencas, repo: m.repo, empresaId: 'imperio', sintonia: () => m.s, novosNoRodizio: () => m.disputa.rodizioDeNovos() });
    await rod.salvarConfig('norte', { ligado: true }, 'teste');
    const c = await m.cliente();
    expect(await rod.distribuir(c.id, 'nova')).toEqual({ feito: false, motivo: 'disputa' });
  });
});

describe('Disputa: regras puras e rotas', () => {
  it('configuração: padrão para a Império e valores estranhos viram o padrão', () => {
    expect(normalizarDisputa(undefined)).toEqual({ ligada: false, segundosPuxar: 60, horasTrava: 12, sinais: { indisponivel: true, devolveu: true } });
    expect(normalizarDisputa({ segundosPuxar: 30 }).segundosPuxar).toBe(30);
    expect(normalizarDisputa({ segundosPuxar: 'x' }).segundosPuxar).toBe(60);
  });

  it('placar: mesmas métricas para a IA e para cada pessoa; ajuda conta uma vez por lead', () => {
    const base = (x: Partial<Lance>): Lance => ({ id: Math.random().toString(), empresaId: 'e', conversaId: 'c', unidade: 'norte', abertoEm: quinta(10), prazoAte: quinta(10, 1), puxadoPor: null, puxadoNome: null, puxadoEm: null, primeiraRespostaEm: null, agendouEm: null, liberadoEm: null, liberadoMotivo: null, encerradoEm: null, encerradoMotivo: null, ...x });
    const l1 = base({ puxadoPor: 'a', puxadoNome: 'Ana', puxadoEm: quinta(10, 0, 30), primeiraRespostaEm: quinta(10, 1), agendouEm: quinta(11) });
    const l2 = base({ puxadoPor: 'a', puxadoNome: 'Ana', puxadoEm: quinta(10, 0, 10) });
    const l3 = base({ puxadoPor: IA, puxadoEm: quinta(10, 1), primeiraRespostaEm: quinta(10, 1, 5), agendouEm: quinta(12) });
    const ev = (lanceId: string, por: string) => ({ id: Math.random().toString(), empresaId: 'e', lanceId, conversaId: 'c', tipo: 'ajudou' as const, porId: por, porNome: por, alvoId: 'a', alvoNome: 'Ana', motivo: 'sem_resposta', texto: null, em: quinta(12) });
    const r = calcularPlacar([l1, l2, l3], [ev(l2.id, IA), ev(l2.id, IA)], [{ id: 'b', nome: 'Bia' }]);
    expect(r.map((x) => x.id)).toEqual(['a', IA, 'b']); // mais agendamentos, depois mais leads puxados
    const ana = r.find((x) => x.id === 'a')!;
    expect(ana).toMatchObject({ puxados: 2, agendamentos: 1, conversaoPct: 50, tempoPuxarSeg: 20, primeiraRespostaSeg: 60 });
    expect(r.find((x) => x.ia)).toMatchObject({ puxados: 1, agendamentos: 1, conversaoPct: 100, ajudas: 1, primeiraRespostaSeg: 65 });
    expect(r.find((x) => x.id === 'b')).toMatchObject({ puxados: 0, conversaoPct: null });
  });

  it('rotas: só a gestão muda; entrar pede o motivo; placar responde', async () => {
    const m = await montar(fabricas[0]!);
    const app = Fastify();
    let eu: Usuario = m.ana;
    app.addHook('onRequest', async (req) => {
      (req as unknown as { usuario: Usuario }).usuario = eu;
    });
    let sr = { ligado: true, minutos: 15 };
    registrarDisputa(app, { disputa: m.disputa, repo: m.repo, semResposta: { ler: async () => sr, salvar: async (v) => (sr = { ...sr, ...v }) }, agora: () => m.relogio.t });
    expect((await app.inject({ method: 'PUT', url: '/api/disputa', payload: { segundosPuxar: 30 } })).statusCode).toBe(403);
    eu = m.gerente;
    const put = await app.inject({ method: 'PUT', url: '/api/disputa', payload: { segundosPuxar: 30, semResposta: { minutos: 5 } } });
    expect(put.json()).toMatchObject({ ok: true, config: { segundosPuxar: 30 }, semResposta: { minutos: 5 } });
    expect((await app.inject({ method: 'PUT', url: '/api/disputa', payload: { segundosPuxar: 5 } })).statusCode).toBe(400);
    const c = await m.cliente();
    expect((await app.inject({ method: 'GET', url: '/api/disputa/ativas' })).json().conversas).toEqual([expect.objectContaining({ conversaId: c.id, estado: 'puxar' })]);
    await m.andar(31);
    await m.prazo();
    eu = m.ana;
    expect((await app.inject({ method: 'POST', url: `/api/conversas/${c.id}/entrar`, payload: {} })).statusCode).toBe(400);
    expect((await app.inject({ method: 'POST', url: `/api/conversas/${c.id}/entrar`, payload: { motivo: 'outro' } })).statusCode).toBe(400);
    const ok = await app.inject({ method: 'POST', url: `/api/conversas/${c.id}/entrar`, payload: { motivo: 'cliente_pediu_pessoa' } });
    expect(ok.json()).toEqual({ ok: true, entrou: true });
    const pl = (await app.inject({ method: 'GET', url: '/api/disputa/placar?periodo=semana' })).json();
    expect(pl.periodo).toBe('7d');
    expect(pl.ranking.find((x: { ia: boolean }) => x.ia)).toMatchObject({ puxados: 1, interrupcoesSofridas: 1 });
    await app.close();
  });
});
