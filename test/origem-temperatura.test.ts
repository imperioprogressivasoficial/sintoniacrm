import { describe, expect, it } from 'vitest';
import { ListaConversasMemoria, ListaConversasPostgres, type ContextoLista } from '../src/conversa/lista-filtrada.js';
import type { Conversa } from '../src/domain.js';
import { ArmazemNotaMemoria, ArmazemNotaPostgres, type ArmazemNota } from '../src/nota-lead/armazem.js';
import { NotaLead } from '../src/nota-lead/nota-lead.js';
import { combinar, quandoQuerNoTexto, tempoMedioResposta, temperaturaPorRegra } from '../src/nota-lead/temperatura.js';
import { CONFIG_NOTA_PADRAO, normalizarConfig } from '../src/nota-lead/tipos.js';
import { ArmazemRastreioMemoria, ArmazemRastreioPostgres, type ArmazemRastreio } from '../src/rastreio/armazem.js';
import { ArmazemConfigOrigemMemoria, ArmazemConfigOrigemPostgres, ServicoOrigemPadrao } from '../src/rastreio/origem-padrao.js';
import { Rastreio } from '../src/rastreio/rastreio.js';
import { RepositorioPostgres } from '../src/store/postgres.js';
import { RepositorioMemoria, type Repositorio } from '../src/store/repositorio.js';
import { RotinasUnicasMemoria, RotinasUnicasPostgres, type RotinasUnicas } from '../src/util/rotina-unica.js';
import { ambientes as ambientesFunis, montarFunis } from './funis-ambiente.js';
import { poolDeTeste, temPostgres } from './repos.js';

/*
 * origem-temperatura (dono 01/12): origem automática (sem sinal = "Estabelecimento", editável; a mão vence) e
 * temperatura automática pela régua da DATA (quer em até 2 dias/urgente = quente; sem data ou nesta semana = morno;
 * mais longe, não quer ou parou de responder = frio),
 * com a IA refinando quando existe; filtro Quente/Morno/Frio na lista e no Pipeline; rodada inicial em silêncio.
 */

const EMPRESA = 'imperio';
const MIN = 60_000;
const HORA = 60 * MIN;
const DIA = 24 * HORA;
/** Terça-feira 01/12/2026, 12h na Bahia. */
const AGORA = new Date('2026-12-01T15:00:00Z');
/** Segunda-feira 30/11/2026, 12h na Bahia. */
const SEGUNDA = new Date(AGORA.getTime() - DIA);

type Autor = 'cliente' | 'equipe' | 'ia';
/** Mensagens a partir de [autor, texto, minutos antes de `ref`]. */
const msgsEm = (ref: Date, ...l: Array<[Autor, string, number]>) => l.map(([autor, texto, antes]) => ({ autor, texto, em: new Date(ref.getTime() - antes * MIN) }));
const msgs = (...l: Array<[Autor, string, number]>) => msgsEm(AGORA, ...l);
const regraEm = (agora: Date, l: ReturnType<typeof msgs>, etapa: Conversa['etapa'] = 'em_conversa') => temperaturaPorRegra({ conversa: { etapa }, mensagens: l, agora, cfg: CONFIG_NOTA_PADRAO });
const regra = (l: ReturnType<typeof msgs>, etapa: Conversa['etapa'] = 'em_conversa') => regraEm(AGORA, l, etapa)!;
const calor = (nota: number) => (nota >= CONFIG_NOTA_PADRAO.quente ? 'quente' : nota >= CONFIG_NOTA_PADRAO.morno ? 'morno' : 'frio');
/** Só a cliente escreveu agora (na terça), esperando resposta. */
const disse = (texto: string) => regra(msgs(['cliente', texto, 1]));

describe('régua da data (sem IA): quente = quer em até 2 dias ou urgente', () => {
  it('hoje, amanhã, depois de amanhã, quinta dita na terça e urgência = quente', () => {
    expect(disse('tem horário pra hoje?')).toMatchObject({ calor: 'quente', motivo: 'quer com urgência' });
    expect(disse('consigo hoje à tarde?')).toMatchObject({ calor: 'quente', motivo: 'quer para hoje', diasAte: 0 });
    expect(disse('quero fazer amanhã de manhã')).toMatchObject({ calor: 'quente', motivo: 'quer para amanhã', diasAte: 1 });
    expect(disse('pode ser depois de amanhã?')).toMatchObject({ calor: 'quente', diasAte: 2 });
    expect(disse('tem vaga na quinta?')).toMatchObject({ calor: 'quente', motivo: 'quer quinta', diasAte: 2 });
    expect(disse('é urgente, preciso o quanto antes')).toMatchObject({ calor: 'quente', motivo: 'quer com urgência' });
    expect(disse('dia 03/12 dá?')).toMatchObject({ calor: 'quente', motivo: 'quer dia 03/12' });
    expect(disse('quero no dia 3')).toMatchObject({ calor: 'quente', diasAte: 2 });
    // Quanto mais perto, maior a nota dentro do quente.
    expect(disse('consigo hoje à tarde?').nota).toBeGreaterThan(disse('tem vaga na quinta?').nota);
  });

  it('sexta dita na segunda, data ainda nesta semana ou sem data = morno', () => {
    expect(regraEm(SEGUNDA, msgsEm(SEGUNDA, ['cliente', 'quero na sexta', 1]))).toMatchObject({ calor: 'morno', motivo: 'quer sexta', diasAte: 4 });
    expect(disse('dá no sábado?')).toMatchObject({ calor: 'morno', motivo: 'quer sábado', diasAte: 4 });
    expect(disse('dia 05/12')).toMatchObject({ calor: 'morno', diasAte: 4 });
    expect(disse('Oi, quanto custa a progressiva?')).toMatchObject({ calor: 'morno', motivo: 'sem data ainda', passo: 'Perguntar o melhor dia' });
    expect(disse('oi')).toMatchObject({ calor: 'morno', motivo: 'sem data ainda' });
    // "amanhã te falo" é sobre responder, não sobre a data; "segunda vez" não é dia da semana.
    expect(disse('amanhã te falo')).toMatchObject({ calor: 'morno', motivo: 'sem data ainda' });
    expect(disse('é a segunda vez que faço')).toMatchObject({ motivo: 'sem data ainda' });
  });

  it('semana que vem em diante = frio (quanto mais longe, mais frio)', () => {
    const semana = disse('só semana que vem');
    expect(semana).toMatchObject({ calor: 'frio', motivo: 'quer semana que vem' });
    const mes = disse('pensei em fazer mês que vem');
    expect(mes).toMatchObject({ calor: 'frio', motivo: 'quer mês que vem' });
    expect(mes.nota).toBeLessThan(semana.nota);
    expect(disse('sábado da semana que vem')).toMatchObject({ calor: 'frio', diasAte: 11 });
    expect(disse('daqui a 10 dias')).toMatchObject({ calor: 'frio', diasAte: 10 });
    expect(disse('só em fevereiro')).toMatchObject({ calor: 'frio', motivo: 'quer em fevereiro' });
  });

  it('não está respondendo esfria até frio, mesmo com data perto', () => {
    const base = (minSemResposta: number) => regra(msgs(['cliente', 'quero amanhã', minSemResposta + 5], ['equipe', 'Temos 9h ou 14h, qual prefere?', minSemResposta]));
    expect(base(60)).toMatchObject({ calor: 'quente' });
    expect(base(30 * 60)).toMatchObject({ calor: 'morno', motivo: 'sem responder há 30 h' });
    expect(base(4 * 24 * 60)).toMatchObject({ calor: 'frio', motivo: 'sem responder há 4 dias' });
    // Ela escreveu por último (a loja que não respondeu): não é ela que sumiu; "amanhã" (de ontem) é hoje = quente.
    expect(regra(msgs(['cliente', 'quero amanhã', 30 * 60]))).toMatchObject({ calor: 'quente', diasAte: 0, passo: 'Mandar horários livres' });
  });

  it('se aproxima com o tempo: "sábado" dito na segunda é morno; na quinta vira quente; passou sem agendar volta a morno', () => {
    const conversa = msgsEm(SEGUNDA, ['cliente', 'quero fazer no sábado', 1]);
    const em = (dias: number) => regraEm(new Date(SEGUNDA.getTime() + dias * DIA), conversa)!;
    expect(em(0)).toMatchObject({ calor: 'morno', diasAte: 5 });
    expect(em(2)).toMatchObject({ calor: 'morno', diasAte: 3 });
    expect(em(3)).toMatchObject({ calor: 'quente', diasAte: 2, motivo: 'quer sábado' });
    expect(em(5)).toMatchObject({ calor: 'quente', diasAte: 0 });
    expect(em(6)).toMatchObject({ calor: 'morno', motivo: 'a data passou (sábado)' });
  });

  it('Agendado/Finalizado ficam sem temperatura (já agendou); "não quero" e Perdido = frio', () => {
    expect(regraEm(AGORA, msgs(['cliente', 'quero amanhã', 5]), 'agendada')).toBeUndefined();
    expect(regraEm(AGORA, msgs(['cliente', 'quero amanhã', 5]), 'compareceu')).toBeUndefined();
    expect(regra(msgs(['cliente', 'quero amanhã', 30], ['equipe', 'Temos 9h', 25], ['cliente', 'não tenho interesse, obrigada', 2]))).toMatchObject({ calor: 'frio', motivo: 'não quer', quando: 'sem_pressa' });
    expect(regra(msgs(['cliente', 'quero amanhã', 3]), 'perdida')).toMatchObject({ calor: 'frio', motivo: 'perdido' });
    expect(regraEm(AGORA, msgs(['equipe', 'Oi!', 3]))).toBeUndefined();
  });

  it('lê a data nas mensagens dela (a mais nova manda), no fuso da Bahia', () => {
    const terca = Math.floor((AGORA.getTime() - 3 * HORA) / DIA);
    expect(quandoQuerNoTexto('quinta-feira de manhã', terca)).toMatchObject({ dia: terca + 2, rotulo: 'quinta' });
    expect(quandoQuerNoTexto('na segunda que vem', terca)).toMatchObject({ dia: terca + 6 });
    expect(quandoQuerNoTexto('fim de semana', terca)).toMatchObject({ dia: terca + 4 });
    expect(quandoQuerNoTexto('fim do mês', terca)).toMatchObject({ dia: terca + 30 });
    expect(quandoQuerNoTexto('dia 2', terca)).toMatchObject({ dia: terca + 1 });
    expect(quandoQuerNoTexto('quanto custa?', terca)).toBeUndefined();
    // 23h de segunda na Bahia (02h de terça em UTC) ainda é segunda: "amanhã" = terça.
    const segunda23 = new Date('2026-12-01T02:00:00Z');
    expect(regraEm(AGORA, [{ autor: 'cliente', texto: 'amanhã pode?', em: segunda23 }])).toMatchObject({ diasAte: 0, calor: 'quente' });
    expect(regra(msgs(['cliente', 'quero sábado', 60], ['equipe', 'Sábado está cheio', 50], ['cliente', 'então amanhã', 40]))).toMatchObject({ motivo: 'quer para amanhã' });
  });

  it('a IA segue a mesma régua: só refina a nota dentro da faixa do calor da regra', () => {
    const morno = disse('oi');
    expect(combinar(morno, { nota: 95, motivo: 'quer agendar', em: AGORA })).toEqual({ nota: morno.max, motivo: 'sem data ainda', deIa: true });
    expect(calor(combinar(morno, { nota: 5, motivo: 'sumiu', em: AGORA })!.nota)).toBe('morno');
    const quente = disse('quero amanhã');
    expect(combinar(quente, { nota: 99, motivo: 'x', em: AGORA })).toMatchObject({ nota: 99, motivo: 'quer para amanhã' });
    expect(combinar(undefined, { nota: 20, motivo: 'x', em: AGORA })).toEqual({ nota: 20, motivo: 'x', deIa: true });
    expect(combinar(undefined, undefined)).toBeUndefined();
  });

  it('tempo médio de resposta (só informação) e configuração que não quebra', () => {
    expect(tempoMedioResposta(msgs(['cliente', 'oi', 100], ['equipe', 'olá!', 90], ['cliente', 'tudo bem', 86], ['equipe', 'sim', 60], ['cliente', 'ok', 54]))).toBe(5);
    expect(normalizarConfig({})).toMatchObject({ regra: true, quenteDias: 2, mornoHoras: 24, frioDias: 3 });
    expect(normalizarConfig({ quenteDias: 99 })).toMatchObject({ quenteDias: 2 });
    expect(normalizarConfig({ mornoHoras: 100, frioDias: 2 })).toMatchObject({ mornoHoras: 24, frioDias: 3 });
    expect(temperaturaPorRegra({ conversa: { etapa: 'em_conversa' }, mensagens: msgs(['cliente', 'quero daqui a 3 dias', 1]), agora: AGORA, cfg: { ...CONFIG_NOTA_PADRAO, quenteDias: 3 } })).toMatchObject({ calor: 'quente' });
  });
});

// ------------------------------------------------------------------ com armazém (memória e Postgres)

interface AmbNota {
  repo: Repositorio;
  armazem: ArmazemNota;
  rotinas: RotinasUnicas;
  lista: (n: NotaLead) => ListaConversasMemoria | ListaConversasPostgres;
}
const ambNota: Array<{ nome: string; criar(): Promise<AmbNota> }> = [
  { nome: 'memória', criar: async () => { const repo = new RepositorioMemoria(); return { repo, armazem: new ArmazemNotaMemoria(), rotinas: new RotinasUnicasMemoria(), lista: (n) => new ListaConversasMemoria({ repo, calores: (ids) => n.calores(ids) }) }; } },
  ...(temPostgres
    ? [{
        nome: 'postgres',
        criar: async (): Promise<AmbNota> => {
          const pool = await poolDeTeste();
          await pool.query('truncate sintonia.notas_lead_config, sintonia.rotinas_unicas');
          return { repo: new RepositorioPostgres(pool), armazem: new ArmazemNotaPostgres(pool), rotinas: new RotinasUnicasPostgres(pool), lista: () => new ListaConversasPostgres(pool) };
        },
      }]
    : []),
];

describe.each(ambNota)('temperatura automática ($nome)', (amb) => {
  const montar = async (o: { ia?: boolean; inicio?: Date } = {}) => {
    const a = await amb.criar();
    let agora = new Date(o.inicio ?? AGORA);
    const chamadas: string[] = [];
    const nota = new NotaLead({
      empresaId: EMPRESA, armazem: a.armazem, repo: a.repo, rotinas: a.rotinas, agora: () => agora,
      avaliador: async (p) => { chamadas.push(p.conversa.id); return { nota: 100, motivo: 'animada', passo: 'Mandar horários', quando: 'agora' }; },
      iaDisponivel: () => o.ia ?? false,
    });
    let tel = 0;
    /** Conversa com mensagens [autor, texto, minutos antes de agora]. */
    const conversa = async (nome: string, l: Array<[Autor, string, number]>, etapa: Conversa['etapa'] = 'em_conversa') => {
      const { conversa: c } = await a.repo.buscarOuCriarConversa({ empresaId: EMPRESA, unidade: 'norte', canalId: 'teste-norte', telefone: `55719990001${String(++tel).padStart(2, '0')}`, nome, agora });
      let ultimaCliente: Date | undefined;
      for (const [autor, texto, antes] of l) {
        const em = new Date(agora.getTime() - antes * MIN);
        await a.repo.adicionarMensagem({ conversaId: c.id, autor, texto, em });
        if (autor === 'cliente' && (!ultimaCliente || em > ultimaCliente)) ultimaCliente = em;
      }
      await a.repo.salvarConversa({ ...c, etapa, ...(ultimaCliente ? { ultimaMensagemCliente: ultimaCliente } : {}), atualizadaEm: agora });
      return c.id;
    };
    const ver = async (id: string) => (await nota.dasConversas([id])).get(id);
    return { ...a, nota, chamadas, conversa, ver, agora: () => agora, passar: (ms: number) => { agora = new Date(agora.getTime() + ms); } };
  };

  it('rodada inicial (uma vez só, sem IA): todas as conversas abertas ganham temperatura; o filtro "Quente" traz as certas', async () => {
    const t = await montar({ ia: true });
    const amanha = await t.conversa('Amanhã', [['cliente', 'oi, tem horário amanhã?', 10]]);
    const urgente = await t.conversa('Urgente', [['cliente', 'preciso urgente, tem pra hoje?', 5]]);
    const semData = await t.conversa('Sem data', [['cliente', 'quanto custa a escova?', 10]]);
    const sabado = await t.conversa('Sábado', [['cliente', 'quero no sábado', 10]]);
    const longe = await t.conversa('Longe', [['cliente', 'só mês que vem', 10]]);
    const sumiu = await t.conversa('Sumiu', [['cliente', 'quero amanhã', 6 * 24 * 60], ['equipe', 'Temos 9h', 6 * 24 * 60 - 5]]);
    const naoQuer = await t.conversa('Não quer', [['cliente', 'quanto custa?', 60], ['equipe', 'R$ 150', 55], ['cliente', 'não quero mais, obrigada', 50]]);
    const agendou = await t.conversa('Agendou', [['cliente', 'fechado, sábado 9h', 60]], 'agendada');
    const soLoja = await t.conversa('Só a loja', [['equipe', 'Oi! Temos promoção', 10]]);
    const grupo = (await t.repo.buscarOuCriarConversa({ empresaId: EMPRESA, unidade: 'norte', canalId: 'teste-norte', telefone: '120363012345678901-1600000000', nome: 'Grupo', agora: t.agora() })).conversa.id;
    await t.repo.adicionarMensagem({ conversaId: grupo, autor: 'cliente', texto: 'tem pra hoje?', em: t.agora() });

    const r = await t.nota.rodadaInicial();
    expect(r).toMatchObject({ conversas: 8, calculadas: 7, quente: 2, morno: 2, frio: 3 });
    expect(t.chamadas).toHaveLength(0); // sem custo de IA
    expect(await t.nota.rodadaInicial()).toBeUndefined(); // uma vez só
    const notas = await t.nota.dasConversas([amanha, urgente, semData, sabado, longe, sumiu, naoQuer, agendou, soLoja, grupo]);
    expect(Object.fromEntries([...notas].map(([id, n]) => [id, n.calor]))).toEqual({ [amanha]: 'quente', [urgente]: 'quente', [semData]: 'morno', [sabado]: 'morno', [longe]: 'frio', [sumiu]: 'frio', [naoQuer]: 'frio' });
    expect(notas.get(amanha)).toMatchObject({ origem: 'regra', motivo: 'quer para amanhã', passo: 'Mandar horários livres' });
    expect(notas.get(sumiu)!.motivo).toBe('sem responder há 6 dias');

    // Filtro "Quente" da lista (servidor): exatamente as quentes.
    const lista = t.lista(t.nota);
    const ctx: ContextoLista = { escopo: { empresaId: EMPRESA } };
    const so = async (calores: string[]) => (await lista.pagina({ chip: 'todas', calores }, ctx, 50)).conversas.map((c) => c.id).sort();
    expect(await so(['quente'])).toEqual([amanha, urgente].sort());
    expect(await so(['frio'])).toEqual([longe, sumiu, naoQuer].sort());
    expect((await lista.contagens({}, ctx)).calores).toEqual({ quente: 2, morno: 2, frio: 3 });
    expect((await t.nota.idsComCalor(['quente']))!.sort()).toEqual([amanha, urgente].sort());
    expect(await t.nota.idsComCalor(['nada'])).toBeUndefined();
  });

  it('auto-atualiza: a cada mensagem e na passada periódica (a data se aproxima; quem não responde esfria)', async () => {
    const t = await montar({ inicio: SEGUNDA });
    const id = await t.conversa('Mary', [['cliente', 'oi', 1]]);
    await t.nota.aoEvento({ tipo: 'mensagem_cliente', conversaId: id, em: t.agora() });
    expect(await t.ver(id)).toMatchObject({ calor: 'morno', motivo: 'sem data ainda', origem: 'regra' });
    // Segunda: "sábado" = morno.
    await t.repo.adicionarMensagem({ conversaId: id, autor: 'cliente', texto: 'queria fazer no sábado', em: t.agora() });
    await t.nota.aoEvento({ tipo: 'mensagem_cliente', conversaId: id, em: t.agora() });
    expect(await t.ver(id)).toMatchObject({ calor: 'morno', motivo: 'quer sábado' });
    t.passar(MIN);
    await t.repo.adicionarMensagem({ conversaId: id, autor: 'equipe', texto: 'Sábado temos 9h!', em: t.agora() });
    await t.repo.adicionarMensagem({ conversaId: id, autor: 'cliente', texto: 'ótimo, vou ver o horário', em: new Date(t.agora().getTime() + MIN) });
    t.passar(2 * MIN);
    await t.nota.aoEvento({ tipo: 'mensagem_cliente', conversaId: id, em: t.agora() });
    // Quinta: o sábado chegou perto (2 dias) = quente, sem mensagem nova (passada periódica).
    t.passar(3 * DIA);
    await t.nota.tick();
    expect(await t.ver(id)).toMatchObject({ calor: 'quente', motivo: 'quer sábado' });
    // A loja manda os horários e ela some: 2 dias depois, frio... o sábado passou.
    await t.repo.adicionarMensagem({ conversaId: id, autor: 'equipe', texto: 'Confirmo sábado 9h?', em: t.agora() });
    await t.nota.aoEvento({ tipo: 'equipe_respondeu', conversaId: id, em: t.agora() });
    t.passar(30 * HORA);
    await t.nota.tick();
    expect(await t.ver(id)).toMatchObject({ calor: 'morno', motivo: 'sem responder há 30 h' });
    t.passar(3 * DIA);
    await t.nota.tick();
    expect(await t.ver(id)).toMatchObject({ calor: 'frio' });
    // Ela volta pedindo urgência: quente na hora.
    await t.repo.adicionarMensagem({ conversaId: id, autor: 'cliente', texto: 'desculpa a demora! tem pra hoje?', em: t.agora() });
    await t.nota.aoEvento({ tipo: 'mensagem_cliente', conversaId: id, em: t.agora() });
    expect(await t.ver(id)).toMatchObject({ calor: 'quente', motivo: 'quer com urgência' });
  });

  it('agendou: o ícone some; com a IA, ela só refina dentro da faixa da régua', async () => {
    const t = await montar({ ia: true });
    const id = await t.conversa('Mary', [['cliente', 'quanto custa?', 0]]);
    await t.nota.aoEvento({ tipo: 'mensagem_cliente', conversaId: id, em: t.agora() });
    expect(t.chamadas).toHaveLength(0);
    expect(await t.ver(id)).toMatchObject({ calor: 'morno', origem: 'regra' });
    t.passar(3 * MIN);
    await t.nota.tick();
    expect(t.chamadas).toHaveLength(1);
    // A IA deu 100, mas sem data a régua diz morno: a nota fica no topo do morno.
    expect(await t.ver(id)).toMatchObject({ calor: 'morno', nota: CONFIG_NOTA_PADRAO.quente - 1, origem: 'ia', motivo: 'sem data ainda', passo: 'Mandar horários' });
    // Agendou: sem temperatura (e sem chamar a IA de novo).
    const c = (await t.repo.buscarConversa(id))!;
    await t.repo.salvarConversa({ ...c, etapa: 'agendada' });
    await t.nota.aoEvento({ tipo: 'equipe_respondeu', conversaId: id, em: t.agora() });
    t.passar(3 * MIN);
    await t.nota.tick();
    expect(await t.ver(id)).toBeUndefined();
    expect(t.chamadas).toHaveLength(1);
    expect(await t.nota.idsComCalor(['morno'])).toEqual([]);
  });

  it('temperatura desligada: nada aparece e o filtro não filtra', async () => {
    const t = await montar();
    const id = await t.conversa('Mary', [['cliente', 'quero amanhã', 1]]);
    await t.nota.alterarConfig({ ligado: false }, 'Bruno');
    await t.nota.aoEvento({ tipo: 'mensagem_cliente', conversaId: id, em: t.agora() });
    expect(await t.nota.rodadaInicial()).toBeUndefined();
    expect((await t.nota.dasConversas([id])).size).toBe(0);
    expect(await t.nota.idsComCalor(['quente'])).toBeUndefined();
  });
});

// ------------------------------------------------------------------ Pipeline: filtro Quente/Morno/Frio

describe.each(ambientesFunis)('Pipeline: filtro de temperatura ($nome)', (amb) => {
  it('"Só quente" traz só quem quer em até 2 dias', async () => {
    let nota!: NotaLead;
    const m = await montarFunis(amb, {
      notaLead: (repo, pool) => {
        nota = new NotaLead({ empresaId: EMPRESA, armazem: pool ? new ArmazemNotaPostgres(pool) : new ArmazemNotaMemoria(), repo, iaDisponivel: () => false, agora: () => m.relogio.t });
        return nota;
      },
    });
    if (m.pool) await m.pool.query('truncate sintonia.notas_lead_config');
    const ana = await m.conversa('norte', 'Ana', 'Oi, tem horário amanhã?');
    const bia = await m.conversa('norte', 'Bianca', 'oi, quanto custa?');
    const cris = await m.conversa('norte', 'Cristina', 'só mês que vem');
    for (const c of [ana, bia, cris]) await nota.recalcularRegra(c.id);
    const quadro = async (filtro: unknown) => {
      const r = await m.como(m.gente.admin, 'GET', `/api/funis/${m.sistema.id}/quadro?limite=50&filtro=${encodeURIComponent(JSON.stringify(filtro))}`);
      expect(r.statusCode, r.body).toBe(200);
      const q = r.json() as { colunas: Array<{ cartoes: Array<{ nome: string; nota?: { calor: string } }> }> };
      return q.colunas.flatMap((c) => c.cartoes).sort((a, b) => a.nome.localeCompare(b.nome));
    };
    expect((await quadro({ calores: ['quente'] })).map((c) => c.nome)).toEqual(['Ana']);
    expect((await quadro({ calores: ['frio'] })).map((c) => c.nome)).toEqual(['Cristina']);
    expect((await quadro({ calores: ['quente', 'morno'] })).map((c) => c.nome)).toEqual(['Ana', 'Bianca']);
    // O cartão traz a temperatura (fogo, termômetro, gelo).
    expect((await quadro({})).map((c) => [c.nome, c.nota?.calor])).toEqual([['Ana', 'quente'], ['Bianca', 'morno'], ['Cristina', 'frio']]);
    expect((await m.como(m.gente.admin, 'GET', `/api/funis/${m.sistema.id}/quadro?filtro=${encodeURIComponent('{"calores":["fervendo"]}')}`)).statusCode).toBe(400);
  });
});

// ------------------------------------------------------------------ origem automática

interface AmbOrigem {
  repo: Repositorio;
  armazem: ArmazemRastreio;
  servico: ServicoOrigemPadrao;
}
const ambOrigem: Array<{ nome: string; criar(): Promise<AmbOrigem> }> = [
  { nome: 'memória', criar: async () => { const armazem = new ArmazemRastreioMemoria(); return { repo: new RepositorioMemoria(), armazem, servico: new ServicoOrigemPadrao({ empresaId: EMPRESA, armazem: new ArmazemConfigOrigemMemoria(), renomear: (e, n) => armazem.renomearPadrao(e, n) }) }; } },
  ...(temPostgres
    ? [{
        nome: 'postgres',
        criar: async (): Promise<AmbOrigem> => {
          const pool = await poolDeTeste();
          await pool.query('truncate sintonia.origem_config');
          const armazem = new ArmazemRastreioPostgres(pool);
          return { repo: new RepositorioPostgres(pool), armazem, servico: new ServicoOrigemPadrao({ empresaId: EMPRESA, armazem: new ArmazemConfigOrigemPostgres(pool), renomear: (e, n) => armazem.renomearPadrao(e, n) }) };
        },
      }]
    : []),
];

describe.each(ambOrigem)('origem automática ($nome)', (amb) => {
  const montar = async () => {
    const a = await amb.criar();
    const rastreio = new Rastreio({ armazem: a.armazem, empresaId: EMPRESA, configOrigem: () => a.servico.config() });
    let n = 0;
    const nova = async (telefone = `5571988000${String(++n).padStart(3, '0')}`, canalId = 'imperio-norte') =>
      (await a.repo.buscarOuCriarConversa({ empresaId: EMPRESA, unidade: 'norte', canalId, telefone, nome: 'Cliente', agora: AGORA })).conversa;
    const chega = (c: Conversa, texto: string, extra: Record<string, unknown> = {}) =>
      rastreio.aoMensagem(c, { canalId: c.canalId, telefone: c.telefone, texto, deMim: false, idExterno: `x${Math.random()}`, em: AGORA, ...extra });
    const selo = async (c: Conversa) => (await rastreio.selos([c.id]))[c.id];
    return { ...a, rastreio, nova, chega, selo };
  };

  it('pelos sinais: anúncio, rede social e o que a cliente escreve; sem sinal nenhum = Estabelecimento', async () => {
    const t = await montar();
    const anuncio = await t.nova();
    await t.chega(anuncio, 'Olá! Quero saber mais', { referencia: { adId: '12345678', titulo: 'Progressiva', url: 'https://www.instagram.com/p/x' } });
    expect(await t.selo(anuncio)).toMatchObject({ icone: 'meta_ads', canal: 'anuncio_meta' });
    const insta = await t.nova('ig:178000001', 'ig-17841');
    await t.chega(insta, 'oi', { rede: 'instagram' });
    expect(await t.selo(insta)).toMatchObject({ icone: 'instagram', rotulo: 'Instagram' });
    const disse = await t.nova();
    await t.chega(disse, 'Oi, vi vocês no TikTok');
    expect(await t.selo(disse)).toMatchObject({ icone: 'tiktok' });
    const nada = await t.nova();
    await t.chega(nada, 'Oi, quanto custa a progressiva?');
    expect(await t.selo(nada)).toMatchObject({ icone: 'estabelecimento', rotulo: 'Estabelecimento' });
    expect((await t.armazem.origem(nada.id)).primeiro).toMatchObject({ origemPor: 'padrao', fonte: 'loja' });
  });

  it('a padrão cede para um sinal que chega depois; a troca à mão vence tudo', async () => {
    const t = await montar();
    const c = await t.nova();
    await t.chega(c, 'Oi');
    expect((await t.selo(c))!.rotulo).toBe('Estabelecimento');
    // Na 2ª mensagem ela conta de onde veio: o palpite passa por cima da padrão.
    await t.chega(c, 'a Ana me indicou vocês');
    expect(await t.selo(c)).toMatchObject({ icone: 'indicacao' });
    // A equipe marca à mão "Instagram": um anúncio depois não troca o primeiro toque.
    await t.armazem.gravarOrigem(c.id, 'primeiro', { canal: 'organico', fonte: 'instagram', origemPor: 'equipe', em: AGORA }, 'substituir');
    await t.chega(c, 'Oi de novo', { referencia: { adId: '999999', titulo: 'Outro anúncio' } });
    expect(await t.selo(c)).toMatchObject({ icone: 'instagram' });
    // Outra conversa: padrão e depois anúncio de verdade: o anúncio fica.
    const d = await t.nova();
    await t.chega(d, 'Oi');
    await t.chega(d, 'Quero saber mais', { referencia: { adId: '777777', titulo: 'Escova' } });
    expect(await t.selo(d)).toMatchObject({ icone: 'meta_ads' });
  });

  it('nome editável (troca também nas conversas que já estão com a padrão) e liga/desliga', async () => {
    const t = await montar();
    const c = await t.nova();
    await t.chega(c, 'Oi');
    expect(await t.servico.alterar({ nome: 'Loja física' }, 'Bruno')).toMatchObject({ config: { nome: 'Loja física', ligado: true }, renomeadas: 1 });
    expect((await t.selo(c))!.rotulo).toBe('Loja física');
    await expect(t.servico.alterar({ nome: 'x' }, 'Bruno')).rejects.toThrow();
    await expect(t.servico.alterar({ outra: 1 }, 'Bruno')).rejects.toThrow();
    await t.servico.alterar({ ligado: false }, 'Bruno');
    const d = await t.nova();
    await t.chega(d, 'Oi');
    expect(await t.selo(d)).toBeUndefined();
    // Mudar só o nome não religa (antes o zod voltava os outros campos ao padrão).
    expect((await t.servico.alterar({ nome: 'Loja' }, 'Bruno')).config).toEqual({ nome: 'Loja', ligado: false });
  });

  it('conversas antigas sem origem: palpite, rede social ou a padrão; grupo fica de fora; a que tinha não muda', async () => {
    const t = await montar();
    const msgsDe: Record<string, Array<{ texto: string; autor: string; em: Date }>> = {};
    const antiga = async (texto: string | null, telefone?: string, canalId?: string) => {
      const c = await t.nova(telefone, canalId);
      msgsDe[c.id] = texto ? [{ texto, autor: 'cliente', em: AGORA }] : [];
      return c;
    };
    const palpite = await antiga('vim pelo Google');
    const insta = await antiga('oi', 'ig:178000009', 'ig-17841');
    const semNada = await antiga('quanto custa?');
    const soLoja = await antiga(null);
    const grupo = await antiga('oi grupo', '120363012345678901-1600000000');
    const comOrigem = await antiga('oi');
    await t.armazem.gravarOrigem(comOrigem.id, 'primeiro', { canal: 'link', origemPor: 'automatico', em: AGORA }, 'substituir');
    const repo = { listarConversas: () => t.repo.listarConversas({ empresaId: EMPRESA }), mensagens: async (id: string) => msgsDe[id] ?? [] };
    expect(await t.rastreio.detectarSemOrigem(repo)).toBe(4);
    const selos = await t.rastreio.selos([palpite.id, insta.id, semNada.id, soLoja.id, grupo.id, comOrigem.id]);
    expect(selos[palpite.id]).toMatchObject({ canal: 'organico', rotulo: 'Google' });
    expect(selos[insta.id]).toMatchObject({ icone: 'instagram' });
    expect(selos[semNada.id]).toMatchObject({ icone: 'estabelecimento', rotulo: 'Estabelecimento' });
    expect(selos[soLoja.id]).toMatchObject({ rotulo: 'Estabelecimento' });
    expect(selos[grupo.id]).toBeUndefined();
    expect(selos[comOrigem.id]).toMatchObject({ canal: 'link' });
  });
});
