import Fastify from 'fastify';
import { describe, expect, it } from 'vitest';
import type { AgendaBasica, AgendamentoDaAgenda, RoteadorAgenda } from '../src/agenda/sistema.js';
import { ArmazemMetaMesMemoria, ArmazemMetaMesPostgres, lerAvisoTrinks, MetaMesAgenda, somarDias, type ArmazemMetaMes } from '../src/agenda/meta-mes.js';
import { registrarAvisoTrinks } from '../src/agenda/aviso-trinks.js';
import { ErroLimiteAgenda } from '../src/agenda/fila-http.js';
import { bahia } from '../src/util/tempo.js';
import { ambientes, montarGestao } from './gestao-ambiente.js';

/**
 * meta-trinks (dono 01/12): a Meta do mês conta os agendamentos CADASTRADOS no mês no Trinks de todas as unidades.
 * Agenda falsa: nada aqui chama o Trinks de verdade.
 */

const HORA = 3_600_000;
const ag = (id: number, dia: string, cancelado = false): AgendamentoDaAgenda => ({
  id,
  status: cancelado ? { id: 9, nome: 'Cancelado' } : { id: 1, nome: 'Agendado' },
  cancelado,
  dataHoraInicio: `${dia}T10:00:00`,
  duracaoEmMinutos: 60,
  valor: 100,
});

class AgendaFalsa {
  chamadas: string[] = [];
  limite = false;
  constructor(public agenda: Record<string, AgendamentoDaAgenda[]>) {}
  async listarAgendamentosDoPeriodo(local: string, inicio: string, fim: string) {
    if (this.limite) throw new ErroLimiteAgenda('no limite', null, 'fundo');
    this.chamadas.push(`${local} ${inicio}..${fim}`);
    return (this.agenda[local] ?? []).filter((a) => a.dataHoraInicio.slice(0, 10) >= inicio && a.dataHoraInicio.slice(0, 10) <= fim).map((a) => structuredClone(a));
  }
}

const LOCAL: Record<string, string> = { norte: '111', sumare: '222' };

function montar(armazem: ArmazemMetaMes, relogio: { t: Date }) {
  const falsa = new AgendaFalsa({
    // Norte: 1005 é o último cadastrado em novembro (corte). 900 e 950 foram marcados em novembro para dezembro.
    '111': [ag(1000, '2026-11-29'), ag(1005, '2026-11-30'), ag(900, '2026-12-05'), ag(1010, '2026-12-03'), ag(1011, '2026-12-04', true), ag(1020, '2026-12-12'), ag(950, '2026-12-15'), ag(1030, '2026-12-30')],
    '222': [ag(2000, '2026-11-30'), ag(2001, '2026-12-01')],
  });
  const fonte: RoteadorAgenda = { paraUnidade: (u) => ({ sistema: falsa as unknown as AgendaBasica, tipo: 'trinks', local: LOCAL[u]! }) };
  const meta = new MetaMesAgenda({ empresaId: 'imperio', fonte, armazem, unidades: () => ['norte', 'sumare'], agora: () => relogio.t });
  return { falsa, meta };
}

async function armazemDe(amb: (typeof ambientes)[number]): Promise<ArmazemMetaMes> {
  const { pool } = await amb.criar();
  if (!pool) return new ArmazemMetaMesMemoria();
  await pool.query('truncate sintonia.meta_agenda_mes');
  return new ArmazemMetaMesPostgres(pool);
}

describe.each(ambientes)('Meta do mês pela agenda do Trinks ($nome)', (amb) => {
  it('conta os cadastrados no mês (id acima do corte), sem cancelados, com poucas leituras e nenhuma a mais depois', async () => {
    const relogio = { t: bahia(2026, 12, 10, 10) };
    const armazem = await armazemDe(amb);
    const { falsa, meta } = montar(armazem, relogio);
    expect(meta.resumo()).toBeNull(); // ainda sem o corte

    for (let i = 0; i < 8; i++) await meta.rodada();
    await meta.ocioso();
    // Norte: corte, dias passados (1 a 7 e 8 a 9), próximos 14 dias, dias 14 a 60. Sumaré igual.
    expect(falsa.chamadas.filter((c) => c.startsWith('111'))).toEqual([
      '111 2026-11-28..2026-11-30',
      '111 2026-12-01..2026-12-07',
      '111 2026-12-08..2026-12-09',
      '111 2026-12-10..2026-12-23',
      '111 2026-12-24..2027-02-07',
    ]);
    const r = meta.resumo()!;
    expect(r.porUnidade).toEqual([
      expect.objectContaining({ unidade: 'norte', total: 3 }), // 1010, 1020, 1030 (900/950 são de novembro; 1011 cancelado)
      expect.objectContaining({ unidade: 'sumare', total: 1 }),
    ]);
    expect(r).toMatchObject({ mes: '2026-12', total: 4, atualizadoAs: '10:00', avisoLigado: false });
    expect(meta.resumo(['sumare'])?.total).toBe(1);

    // 1 hora depois: nada está na hora, nenhuma chamada.
    const antes = falsa.chamadas.length;
    relogio.t = new Date(relogio.t.getTime() + HORA);
    await meta.rodada();
    expect(falsa.chamadas.length).toBe(antes);

    // O espelho leu os próximos 14 dias (de graça): 1040 é novo; 1020 foi apagado no Trinks; 1030 cancelado depois.
    meta.observar('norte', [ag(1040, '2026-12-11'), ag(950, '2026-12-15')], { inicio: '2026-12-10', fim: '2026-12-23' });
    expect(meta.resumo()?.porUnidade[0]).toMatchObject({ total: 3, atualizadoEm: relogio.t.toISOString() }); // 1010, 1030, 1040
    meta.observar('norte', [ag(1030, '2026-12-30', true)]);
    expect(meta.resumo()?.porUnidade[0]?.total).toBe(2);
    await meta.ocioso();

    // Sobe de novo: lê o número guardado no banco.
    const outra = montar(armazem, relogio).meta;
    await outra.carregar();
    expect(outra.resumo()).toMatchObject({ total: 3, porUnidade: [expect.objectContaining({ total: 2 }), expect.objectContaining({ total: 1 })] });

    // Sistema no limite: não lê, avisa uma vez e a tela continua com o último número.
    falsa.limite = true;
    relogio.t = new Date(relogio.t.getTime() + 7 * HORA);
    await meta.rodada();
    expect(meta.resumo()?.total).toBe(3);
  });

  it('com o aviso (webhook) chegando, a leitura de reserva da unidade para; o aviso repetido não conta duas vezes', async () => {
    const relogio = { t: bahia(2026, 12, 1, 9) };
    const armazem = await armazemDe(amb);
    const { falsa, meta } = montar(armazem, relogio);
    await meta.rodada(); // corte das duas unidades
    const criado = lerAvisoTrinks({ evento: 'AgendamentoCadastrado', estabelecimentoId: 111, agendamento: { id: 1100, dataHoraInicio: '2026-12-02T14:00:00' } });
    expect(await meta.receberAviso(criado)).toMatchObject({ unidade: 'norte', contam: 1 });
    expect(await meta.receberAviso(criado)).toMatchObject({ unidade: 'norte', contam: 1 });
    expect(meta.resumo()?.porUnidade.find((u) => u.unidade === 'norte')?.total).toBe(1);
    expect(meta.resumo()?.avisoLigado).toBe(true);

    falsa.chamadas = [];
    for (let i = 0; i < 4; i++) {
      relogio.t = new Date(relogio.t.getTime() + 4 * HORA);
      await meta.rodada();
    }
    // Só o Sumaré (sem aviso) leu; o Norte ficou parado.
    expect(falsa.chamadas.some((c) => c.startsWith('111'))).toBe(false);
    expect(falsa.chamadas.some((c) => c.startsWith('222'))).toBe(true);

    // Cancelado pelo aviso: sai da conta.
    await meta.receberAviso(lerAvisoTrinks({ evento: 'agendamento.cancelado', data: { agendamentoId: 1100, estabelecimentoId: '111' } }));
    expect(meta.resumo()?.porUnidade.find((u) => u.unidade === 'norte')?.total).toBe(0);

    // Sem aviso por mais de 24 h: a reserva volta.
    falsa.chamadas = [];
    relogio.t = new Date(relogio.t.getTime() + 25 * HORA);
    await meta.rodada();
    expect(falsa.chamadas.some((c) => c.startsWith('111'))).toBe(true);
  });

  it('o cartão da meta mostra o total do Trinks das unidades que a pessoa vê e quanto foi pela Sintonia', async () => {
    const relogio = { t: bahia(2026, 11, 26, 14) };
    const armazem = await armazemDe(amb);
    const { meta } = montar(armazem, relogio);
    const g = await montarGestao(amb, { relogio, metaAgenda: (u) => meta.resumo(u) });
    if (g.pool) await g.pool.query('truncate sintonia.meta_agenda_mes');
    // Sem contagem ainda: vale o número da Sintonia, como antes.
    expect((await g.como(g.gente.admin, 'GET', '/api/painel/meta')).json()).toMatchObject({ fonte: 'sintonia', agenda: null });
    meta.observar('norte', [ag(1, '2026-11-01')]);
    for (let i = 0; i < 2; i++) await meta.rodada();
    const r = (await g.como(g.gente.admin, 'GET', '/api/painel/meta')).json();
    expect(r).toMatchObject({ fonte: 'agenda', agendamentos: meta.resumo()!.total, sintonia: 0 });
    expect(r.agenda.porUnidade.map((u: { unidade: string }) => u.unidade)).toEqual(['norte', 'sumare']);
    const gerente = (await g.como(g.gente.gerenteNorte, 'GET', '/api/painel/meta')).json();
    expect(gerente.agenda.porUnidade.map((u: { unidade: string }) => u.unidade)).toEqual(['norte']);
  });
});

describe('Aviso (webhook) do Trinks', () => {
  it('lê formatos variados', () => {
    expect(lerAvisoTrinks({ tipo: 'Cadastro de agendamento', estabelecimento: { id: 5 }, dados: { agendamentoId: '77', DataHoraInicio: '2026-12-03T09:00:00' } })).toMatchObject({
      tipo: 'criado',
      estabelecimento: '5',
      agendamentos: [{ id: 77, dataHoraInicio: '2026-12-03T09:00:00', cancelado: false }],
    });
    expect(lerAvisoTrinks({ event: 'appointment.updated', agendamentos: [{ id: 1, status: { id: 9, nome: 'Cancelado' } }, { id: 2 }] })).toMatchObject({
      tipo: 'alterado',
      agendamentos: [{ id: 1, cancelado: true }, { id: 2, cancelado: false }],
    });
    // Fechamento de conta: os agendamentos dos itens.
    expect(lerAvisoTrinks({ evento: 'FechamentoDeConta', itens: [{ agendamentoId: 9 }, { produtoId: 3 }] }, { estabelecimentoid: '222' })).toMatchObject({ tipo: 'fechamento', agendamentos: [{ id: 9 }] });
    expect(lerAvisoTrinks('lixo')).toMatchObject({ tipo: 'outro', agendamentos: [] });
    expect(somarDias('2026-12-31', 1)).toBe('2027-01-01');
  });

  it('token errado = 401; o mesmo aviso duas vezes conta uma vez; o log não leva valores', async () => {
    const relogio = { t: bahia(2026, 12, 2, 10) };
    const { meta } = montar(new ArmazemMetaMesMemoria(), relogio);
    const logs: string[] = [];
    const app = Fastify();
    registrarAvisoTrinks(app, { token: () => 'segredo-certo', meta: () => meta, log: (m, d) => logs.push(`${m} ${d ?? ''}`) });
    const corpo = { evento: 'agendamento.criado', estabelecimentoId: 111, agendamento: { id: 5000, dataHoraInicio: '2026-12-04T10:00:00', cliente: { nome: 'Maria Teste', telefone: '71999990000' } } };
    expect((await app.inject({ method: 'POST', url: '/webhooks/trinks/errado', payload: corpo })).statusCode).toBe(401);
    expect(meta.avisos).toBe(0);
    const a = await app.inject({ method: 'POST', url: '/webhooks/trinks/segredo-certo', payload: corpo });
    expect(a.statusCode).toBe(200);
    expect(a.json()).toMatchObject({ ok: true, agendamentos: 1, contam: 1 });
    await app.inject({ method: 'POST', url: '/webhooks/trinks/segredo-certo', payload: corpo });
    expect(meta.resumo()).toMatchObject({ total: 1, avisoLigado: true });
    expect(logs.join('\n')).not.toMatch(/Maria|71999990000/);
    expect(logs.join('\n')).toContain('agendamento{');
    expect((await app.inject({ method: 'GET', url: '/webhooks/trinks/segredo-certo' })).statusCode).toBe(200);
    await app.close();
  });
});
