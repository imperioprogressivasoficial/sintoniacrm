import { describe, expect, it } from 'vitest';
import type { AgendamentoDaAgenda, AgendaBasica } from '../src/agenda/sistema.js';
import { ArmazemEspelhoMemoria, EspelhoAgenda } from '../src/agenda/espelho.js';
import { ArmazemImportacaoTrinksMemoria, ImportadorTrinks } from '../src/contatos/importar-trinks.js';
import { ContatosMemoria } from '../src/contatos/contatos.js';
import type { Conversa } from '../src/domain.js';
import { ArmazemPresencaMemoria, ArmazemPresencaPostgres, PresencaAgenda, presencaDoAgendamento } from '../src/funis/presenca-agenda.js';
import { normalizarRegrasFunil, REGRAS_FUNIL_PADRAO } from '../src/funis/regras-funil.js';
import { ArmazemPosVendaMemoria, ArmazemPosVendaPostgres, PosVenda } from '../src/pos-venda/pos-venda.js';
import { dataISO, partesBahia } from '../src/util/tempo.js';
import { observarEventos } from '../src/notificacoes/notificador.js';
import { ambientes, montarFunis, quinta } from './funis-ambiente.js';

/**
 * trinks-presenca (Fase 2 do plano do dono): compareceu / faltou / cancelou no Trinks movem o funil; o "voltou" do
 * pós-venda enxerga horário marcado direto no Trinks; sem status, vale o "Passou o horário" de sempre.
 * Nada aqui chama o Trinks: os agendamentos chegam como o espelho e a importação já os leem.
 */

const MIN = 60_000;
const DIA = 24 * 60 * MIN;
const STATUS = { agendado: { id: 1, nome: 'Agendado' }, finalizado: { id: 5, nome: 'Finalizado' }, faltou: { id: 7, nome: 'Cliente faltou' }, cancelado: { id: 9, nome: 'Cancelado' } };

/** "AAAA-MM-DDTHH:mm:ss" no horário do salão (Bahia), como o Trinks devolve. */
const textoTrinks = (d: Date) => {
  const p = partesBahia(d);
  const z = (n: number) => String(n).padStart(2, '0');
  return `${p.ano}-${z(p.mes)}-${z(p.dia)}T${z(p.hora)}:${z(p.minuto)}:00`;
};
const telefoneTrinks = (tel: string) => [{ ddi: tel.slice(0, 2), ddd: tel.slice(2, 4), telefone: tel.slice(4) }];

function ag(id: number, inicio: Date, status?: { id: number; nome: string } | null, cliente?: { id: number; telefone?: string }): AgendamentoDaAgenda {
  return {
    id,
    ...(status ? { status } : {}),
    cancelado: status?.id === 9,
    dataHoraInicio: textoTrinks(inicio),
    duracaoEmMinutos: 60,
    valor: 150,
    servico: { id: 1, nome: 'Progressiva' },
    profissional: { id: 2, nome: 'Jô' },
    cliente: cliente ? { id: cliente.id, nome: 'Cliente', ...(cliente.telefone ? { telefones: telefoneTrinks(cliente.telefone) } : {}) } : null,
  };
}

async function preparar(amb: (typeof ambientes)[number]) {
  const m = await montarFunis(amb);
  if (m.pool) await m.pool.query('truncate sintonia.agenda_presenca, sintonia.trinks_clientes, sintonia.trinks_visitas, sintonia.pos_venda_config');
  const armazem = m.pool ? new ArmazemPresencaPostgres(m.pool) : new ArmazemPresencaMemoria(m.repo);
  const pvArmazem = m.pool ? new ArmazemPosVendaPostgres(m.pool) : new ArmazemPosVendaMemoria(m.repo, m.armazemTags, (e, d) => armazem.diasCompareceu(e, d));
  const posVenda = new PosVenda({ armazem: pvArmazem, funis: m.funis, automacoes: m.automacoes, empresaId: 'imperio', agora: () => m.relogio.t, estiloPadrao: 'salao', contarAgenda: async () => (await m.regras.config()).voltouAgenda.ligado });
  const presenca = new PresencaAgenda({
    empresaId: 'imperio',
    armazem,
    regras: () => m.regras.config(),
    funis: m.funis,
    repo: m.repo,
    comConversa: (id, fn) => m.sintonia.comConversa(id, fn),
    tags: m.tags,
    funilPosVenda: async () => (await posVenda.config()).funilId,
    agora: () => m.relogio.t,
  });
  // O gatilho "agendou" das automações ouve os eventos (como no index).
  observarEventos(m.repo, (e) => void m.automacoes.aoEvento(e));
  // A regra "Passou o horário" consulta a presença (como no index).
  const oRegras = (m.regras as unknown as { o: { usaStatusAgenda?: (u: string) => Promise<boolean>; agendaLidaDepois?: (u: string, fim: Date) => boolean } }).o;
  oRegras.usaStatusAgenda = (u) => presenca.usaStatus(u);
  oRegras.agendaLidaDepois = (u, fim) => presenca.lidaDepois(u, fim);
  /** O espelho (ou a importação) leu a agenda da unidade. */
  const leu = async (itens: AgendamentoDaAgenda[], unidade = 'norte') => {
    presenca.aoLerAgenda(unidade, itens, 'trinks', { inicio: dataISO(m.relogio.t), fim: dataISO(new Date(m.relogio.t.getTime() + 13 * DIA)) });
    await presenca.ocioso();
    await m.automacoes.ocioso();
  };
  let trinksId = 5000;
  /** A equipe agenda pela Sintonia (horário de 1 h, na unidade Norte). Devolve o id no Trinks. */
  const agendada = async (c: Conversa, inicio: Date) => {
    const id = ++trinksId;
    await m.sintonia.equipeAgendou(c.id, { tipo: 'agendou', agendamento: { trinksId: id, unidade: 'norte', servico: 'Progressiva', inicio, duracaoMin: 60 }, clienteTrinksId: 77 }, 'Carla Lima');
    return id;
  };
  const etapa = async (c: Conversa) => (await m.buscar(c.id)).etapa;
  const ultimaMudanca = async (c: Conversa) => (await m.repo.eventosEntre(new Date(0), new Date(8.64e15))).filter((e) => e.tipo === 'etapa_mudou' && e.conversaId === c.id).at(-1);
  const regras = (corpo: object) => m.como(m.gente.admin, 'PUT', '/api/funis/regras', corpo);
  return { ...m, presenca, posVenda, armazemPresenca: armazem, leu, agendada, etapa, ultimaMudanca, regrasPut: regras };
}

describe('presença na agenda: status do Trinks', () => {
  it('lê o status pelo nome (e o id 9 = cancelado); status em aberto ou sem status = null', () => {
    expect(presencaDoAgendamento({ status: { id: 5, nome: 'Finalizado' } })).toBe('compareceu');
    expect(presencaDoAgendamento({ status: { id: 3, nome: 'Concluído' } })).toBe('compareceu');
    expect(presencaDoAgendamento({ status: { id: 7, nome: 'Cliente faltou' } })).toBe('faltou');
    expect(presencaDoAgendamento({ status: { id: 7, nome: 'Não compareceu' } })).toBe('faltou');
    expect(presencaDoAgendamento({ status: { id: 9 } })).toBe('cancelado');
    expect(presencaDoAgendamento({ cancelado: true })).toBe('cancelado');
    expect(presencaDoAgendamento({ status: { id: 4, nome: 'Desmarcado' } })).toBe('cancelado');
    for (const nome of ['Agendado', 'Confirmado', 'Em atendimento', 'Aguardando', '']) expect(presencaDoAgendamento({ status: { id: 1, nome } }), nome).toBeNull();
    expect(presencaDoAgendamento({})).toBeNull();
    // Em outro sistema, o id 9 não quer dizer nada.
    expect(presencaDoAgendamento({ status: { id: 9 } }, 'avec')).toBeNull();
  });

  it('configuração: nasce ligada (faltou → Reagendar com a tag "Faltou"); gravado inválido volta ao padrão', () => {
    expect(REGRAS_FUNIL_PADRAO).toMatchObject({
      compareceuAgenda: { ligado: true, esperarMin: 120 },
      faltouAgenda: { ligado: true, etapa: 'reagendar', tag: 'Faltou' },
      canceladoAgenda: { ligado: true },
      voltouAgenda: { ligado: true },
    });
    const r = normalizarRegrasFunil({ faltouAgenda: { etapa: 'perdida' }, compareceuAgenda: { esperarMin: 30 } });
    expect(r.faltouAgenda).toEqual(REGRAS_FUNIL_PADRAO.faltouAgenda); // Perdido não: perda só com motivo
    expect(r.compareceuAgenda).toEqual({ ligado: true, esperarMin: 30 });
  });
});

describe.each(ambientes)('presença na agenda ($nome)', (amb) => {
  it('finalizado no Trinks → Finalizado, uma vez só: a equipe move à mão depois e a próxima leitura não desfaz', async () => {
    const m = await preparar(amb);
    const c = await m.conversa('norte', 'Ana');
    const id = await m.agendada(c, quinta(15));
    m.relogio.t = quinta(15, 50);
    await m.leu([ag(id, quinta(15), STATUS.agendado)]);
    expect(await m.etapa(c)).toBe('agendada');
    await m.leu([ag(id, quinta(15), STATUS.finalizado)]);
    expect(await m.etapa(c)).toBe('compareceu');
    expect((await m.ultimaMudanca(c))?.dados).toMatchObject({ de: 'agendada', para: 'compareceu', motivo: 'agenda_compareceu' });
    expect((await m.funis.daConversa(await m.buscar(c.id)))[0]!.etapa!.id).toBe(m.etapasSistema.get('compareceu'));
    // A equipe põe de volta em Agendado; o mesmo status lido de novo não mexe.
    await m.como(m.gente.carla, 'POST', `/api/conversas/${c.id}/funis/${m.sistema.id}`, { etapaId: m.etapasSistema.get('agendada') });
    await m.leu([ag(id, quinta(15), STATUS.finalizado)]);
    expect(await m.etapa(c)).toBe('agendada');
  });

  it('faltou → Reagendar com o motivo "cliente_faltou" e a tag "Faltou" (o follow-up de falta só manda se a empresa ligou)', async () => {
    const m = await preparar(amb);
    const c = await m.conversa('norte', 'Bia');
    const id = await m.agendada(c, quinta(15));
    m.relogio.t = quinta(16, 10);
    const antes = m.enviados.filter((e) => e.telefone === c.telefone).length;
    await m.leu([ag(id, quinta(15), STATUS.faltou)]);
    expect(await m.etapa(c)).toBe('reagendar');
    expect((await m.ultimaMudanca(c))?.dados).toMatchObject({ de: 'agendada', para: 'reagendar', motivo: 'cliente_faltou', por: 'Agenda' });
    const tag = await m.tags.porNome('Faltou');
    expect(tag).toBeTruthy();
    expect(await m.tags.temTag(c.id, tag!.id)).toBe(true);
    const ev = (await m.repo.eventosEntre(quinta(0), quinta(23))).filter((e) => e.tipo === 'tag_marcada' && e.conversaId === c.id);
    expect(ev.map((e) => e.dados?.nome)).toEqual(['Faltou']);
    // Nenhuma mensagem foi para ela (a cadência "Faltou" nasce desligada).
    m.avancar(5 * 60);
    await m.tick();
    expect(m.enviados.filter((e) => e.telefone === c.telefone)).toHaveLength(antes);
  });

  it('faltou: etapa e tag configuráveis (Em atendimento, sem tag); desligada não move', async () => {
    const m = await preparar(amb);
    expect((await m.regrasPut({ faltouAgenda: { etapa: 'perdida' } })).statusCode).toBe(400);
    expect((await m.regrasPut({ faltouAgenda: { etapa: 'em_conversa', tag: '' } })).statusCode).toBe(200);
    const c = await m.conversa('norte', 'Cris');
    const id = await m.agendada(c, quinta(15));
    m.relogio.t = quinta(16, 10);
    await m.leu([ag(id, quinta(15), STATUS.faltou)]);
    expect(await m.etapa(c)).toBe('em_conversa');
    expect((await m.ultimaMudanca(c))?.dados?.motivo).toBe('cliente_faltou');
    expect(await m.tags.porNome('Faltou')).toBeUndefined();

    await m.regrasPut({ faltouAgenda: { ligado: false } });
    const d = await m.conversa('norte', 'Duda');
    const id2 = await m.agendada(d, quinta(15));
    await m.leu([ag(id2, quinta(15), STATUS.faltou)]);
    expect(await m.etapa(d)).toBe('agendada');
    // Ligada de novo: o mesmo status (ainda dentro das 48 h) passa a valer.
    await m.regrasPut({ faltouAgenda: { ligado: true } });
    await m.leu([ag(id2, quinta(15), STATUS.faltou)]);
    expect(await m.etapa(d)).toBe('em_conversa');
  });

  it('faltou depois do "Passou o horário": sai de Finalizado e volta para Reagendar', async () => {
    const m = await preparar(amb);
    const c = await m.conversa('norte', 'Gabi');
    const id = await m.agendada(c, quinta(15));
    m.relogio.t = quinta(16, 31);
    await m.tickRegras();
    expect(await m.etapa(c)).toBe('compareceu');
    m.relogio.t = quinta(17, 30);
    await m.leu([ag(id, quinta(15), STATUS.faltou)]);
    expect(await m.etapa(c)).toBe('reagendar');
    // Finalizado à mão pela equipe não é desfeito por uma falta marcada depois.
    const d = await m.conversa('norte', 'Helô');
    const id2 = await m.agendada(d, quinta(15));
    await m.como(m.gente.carla, 'POST', `/api/conversas/${d.id}/funis/${m.sistema.id}`, { etapaId: m.etapasSistema.get('compareceu') });
    await m.leu([ag(id2, quinta(15), STATUS.faltou)]);
    expect(await m.etapa(d)).toBe('compareceu');
  });

  it('cancelado no Trinks → Reagendar só se era o horário dela; remarcado (horário novo) não mexe', async () => {
    const m = await preparar(amb);
    const c = await m.conversa('norte', 'Iara');
    const id = await m.agendada(c, quinta(18));
    await m.leu([ag(id, quinta(18), STATUS.cancelado)]);
    expect(await m.etapa(c)).toBe('reagendar');
    expect((await m.ultimaMudanca(c))?.dados?.motivo).toBe('agenda_cancelado');

    const d = await m.conversa('norte', 'Jade');
    const velho = await m.agendada(d, quinta(18));
    await m.agendada(d, quinta(19)); // remarcou: o horário dela agora é o das 19h
    await m.leu([ag(velho, quinta(18), STATUS.cancelado)]);
    expect(await m.etapa(d)).toBe('agendada');

    await m.regrasPut({ canceladoAgenda: { ligado: false } });
    const e = await m.conversa('norte', 'Kel');
    const id3 = await m.agendada(e, quinta(18));
    await m.leu([ag(id3, quinta(18), STATUS.cancelado)]);
    expect(await m.etapa(e)).toBe('agendada');
  });

  it('marcado direto no Trinks (achada pelo celular): finalizado → Finalizado; horário antigo (mais de 48 h) não mexe', async () => {
    const m = await preparar(amb);
    const c = await m.conversa('norte', 'Lia');
    await m.escreve(c, 'Oi Lia!', true);
    expect(await m.etapa(c)).toBe('em_conversa');
    await m.leu([ag(9001, quinta(10), STATUS.finalizado, { id: 300, telefone: c.telefone })]);
    expect(await m.etapa(c)).toBe('compareceu');

    const d = await m.conversa('norte', 'Mia');
    await m.escreve(d, 'Oi Mia!', true);
    await m.leu([ag(9002, new Date(quinta(10).getTime() - 3 * DIA), STATUS.finalizado, { id: 301, telefone: d.telefone })]);
    expect(await m.etapa(d)).toBe('em_conversa');
  });

  it('sem status no Trinks: vale o "Passou o horário"; a unidade que marca presença ganha uma espera pelo status', async () => {
    const m = await preparar(amb);
    // Unidade que nunca marcou presença: move 30 min depois do fim, como sempre.
    const c = await m.conversa('norte', 'Nina');
    const id = await m.agendada(c, quinta(15));
    m.relogio.t = quinta(16, 31);
    await m.leu([ag(id, quinta(15), STATUS.agendado)]);
    await m.tickRegras();
    expect(await m.etapa(c)).toBe('compareceu');
    expect((await m.ultimaMudanca(c))?.dados?.motivo).toBe('horario_passou');

    // A unidade passou a marcar presença (alguém foi finalizado no Trinks): a próxima espera o status até 120 min.
    const outra = await m.conversa('norte', 'Olga');
    const idOutra = await m.agendada(outra, quinta(16));
    m.relogio.t = quinta(17, 10);
    await m.leu([ag(idOutra, quinta(16), STATUS.finalizado)]);
    const d = await m.conversa('norte', 'Paula');
    await m.agendada(d, quinta(17));
    m.relogio.t = quinta(18, 31);
    await m.tickRegras();
    expect(await m.etapa(d)).toBe('agendada');
    m.relogio.t = quinta(20, 1);
    await m.tickRegras();
    // auditoria: a agenda não foi lida depois do horário (cota do Trinks acabou): não dá para saber se ela veio. Espera.
    expect(await m.etapa(d)).toBe('agendada');
    await m.leu([]); // leu a agenda (mesmo vazia) e o status não veio: passou o horário
    await m.tickRegras();
    expect(await m.etapa(d)).toBe('compareceu');

    // Desligando "Ela veio", a espera some (e o status do Trinks não move).
    await m.regrasPut({ compareceuAgenda: { ligado: false } });
    const e = await m.conversa('norte', 'Quel');
    const idE = await m.agendada(e, quinta(19));
    m.relogio.t = quinta(20, 31);
    await m.tickRegras();
    expect(await m.etapa(e)).toBe('compareceu');
    const f = await m.conversa('norte', 'Rafa');
    const idF = await m.agendada(f, quinta(20, 30));
    await m.leu([ag(idF, quinta(20, 30), STATUS.finalizado), ag(idE, quinta(19), STATUS.finalizado)]);
    expect(await m.etapa(f)).toBe('agendada');
  });

  it('pós-venda: horário marcado direto no Trinks leva para "Voltou"; as visitas do Trinks contam no ano', async () => {
    const m = await preparar(amb);
    await m.posVenda.semear('salao');
    const cfg = await m.posVenda.config();
    const etapaPv = async (c: Conversa) => {
      const id = await m.funis.etapaNoFunil(c.id, cfg.funilId!);
      return id ? (await m.funis.etapas(cfg.funilId!)).find((e) => e.id === id)?.nome ?? null : null;
    };
    const c = await m.conversa('norte', 'Sara');
    const id = await m.agendada(c, quinta(15));
    m.relogio.t = quinta(16, 20);
    await m.leu([ag(id, quinta(15), STATUS.finalizado)]);
    await m.automacoes.ocioso();
    expect(await etapaPv(c)).toBe('Conscientização');
    expect((await m.posVenda.daConversa(await m.buscar(c.id))).visitasAno).toBe(1);

    // Marcou o retorno direto no Trinks (achada pelo celular): Voltou, uma vez só.
    const futuro = new Date(quinta(10).getTime() + 30 * DIA);
    m.relogio.t = quinta(17);
    await m.leu([ag(9100, futuro, STATUS.agendado, { id: 400, telefone: c.telefone })]);
    expect(await etapaPv(c)).toBe('Voltou');
    const evs = (await m.repo.eventosEntre(quinta(0), quinta(23))).filter((e) => e.tipo === 'agendamento_sistema');
    expect(evs).toHaveLength(1);
    expect(evs[0]).toMatchObject({ conversaId: c.id, dados: { trinksId: 9100, unidade: 'norte' } });
    await m.leu([ag(9100, futuro, STATUS.agendado, { id: 400, telefone: c.telefone })]);
    expect((await m.repo.eventosEntre(quinta(0), quinta(23))).filter((e) => e.tipo === 'agendamento_sistema')).toHaveLength(1);

    // Quem não está no pós-venda não ganha evento; o horário marcado pela Sintonia também não (o "agendou" já disparou).
    const nova = await m.conversa('norte', 'Tina');
    await m.leu([ag(9101, futuro, STATUS.agendado, { id: 401, telefone: nova.telefone })]);
    expect((await m.repo.eventosEntre(quinta(0), quinta(23))).filter((e) => e.tipo === 'agendamento_sistema')).toHaveLength(1);

    // A visita de outro dia finalizada direto no Trinks (ela já estava em Finalizado) conta no ano.
    m.relogio.t = new Date(quinta(17).getTime() + 30 * DIA);
    await m.leu([ag(9100, futuro, STATUS.finalizado, { id: 400, telefone: c.telefone })]);
    expect((await m.posVenda.daConversa(await m.buscar(c.id))).visitasAno).toBe(2);
    // Desligado: as visitas do Trinks saem da conta e o "voltou" não dispara.
    await m.regrasPut({ voltouAgenda: { ligado: false } });
    await m.regras.config();
    expect((await m.posVenda.daConversa(await m.buscar(c.id))).visitasAno).toBe(1);
  });

  it.skipIf(amb.nome !== 'postgres')('pós-venda (postgres): visitas da importação do Trinks contam pelo cliente ligado ao telefone', async () => {
    const m = await preparar(amb);
    await m.posVenda.semear('salao');
    const c = await m.conversa('norte', 'Uma');
    await m.pool!.query(`insert into sintonia.trinks_clientes (empresa_id, unidade, cliente_id, telefone) values ('imperio', 'norte', 500, $1)`, [c.telefone]);
    await m.pool!.query(`insert into sintonia.trinks_visitas (empresa_id, unidade, agendamento_id, cliente_id, dia) values ('imperio', 'norte', 1, 500, '2026-10-01'), ('imperio', 'norte', 2, 500, '2026-08-01')`);
    expect((await m.posVenda.daConversa(await m.buscar(c.id))).visitasAno).toBe(2);
    // E a cliente achada pelo id do Trinks (sem telefone no agendamento) também é achada para a presença.
    const id = await m.agendada(c, quinta(15));
    void id;
    m.relogio.t = quinta(16, 10);
    await m.leu([ag(77777, quinta(15), STATUS.faltou, { id: 500 })]);
    expect(await m.etapa(c)).toBe('reagendar');
  });
});

describe('presença na agenda: quem lê chama (sem chamada nova ao Trinks)', () => {
  it('o espelho avisa a cada lista de marcados lida; a importação, a cada página da agenda', async () => {
    const lidos: Array<{ unidade: string; n: number; tipo?: string }> = [];
    const lista = [ag(1, quinta(15), STATUS.finalizado), ag(2, quinta(16), STATUS.agendado)];
    const sistema: AgendaBasica = {
      sistema: 'trinks',
      listarServicos: async () => [{ id: 1, nome: 'Progressiva Essencial', duracaoEmMinutos: 60, preco: 100 }],
      listarProfissionais: async () => [],
      horariosVagos: async () => [],
      buscarClientePorTelefone: async () => null,
      criarCliente: async () => 1,
      criarAgendamento: async () => 1,
      listarAgendamentosDoCliente: async () => [],
      listarAgendamentosDoPeriodo: async () => lista,
    };
    const espelho = new EspelhoAgenda({
      empresaId: 'imperio',
      fonte: { paraUnidade: (u) => ({ sistema, tipo: 'trinks', local: `est-${u}` }) },
      armazem: new ArmazemEspelhoMemoria(),
      unidades: () => ['norte'],
      agora: () => quinta(16),
      dias: 2,
      porRodada: 10,
      aoLerMarcados: (unidade, itens, tipo) => lidos.push({ unidade, n: itens.length, tipo }),
    });
    await espelho.rodada();
    expect(lidos).toEqual([{ unidade: 'norte', n: 2, tipo: 'trinks' }]);

    const imp = new ImportadorTrinks({
      empresaId: 'imperio',
      armazem: new ArmazemImportacaoTrinksMemoria(new ContatosMemoria()),
      trinks: {
        listarClientesPagina: async () => ({ pagina: 1, totalPaginas: 1, itens: [] }),
        listarAgendamentosPagina: async () => ({ pagina: 1, totalPaginas: 1, itens: lista }),
      },
      unidades: () => [{ unidade: 'sumare', nome: 'Sumaré', estabelecimento: '1' }],
      agora: () => quinta(16),
      dormir: async () => undefined,
      aoLerAgenda: (unidade, itens) => lidos.push({ unidade, n: itens.length }),
    });
    await imp.importar('teste');
    await imp.ocioso();
    expect(lidos.filter((l) => l.unidade === 'sumare').length).toBeGreaterThan(0);
  });
});
