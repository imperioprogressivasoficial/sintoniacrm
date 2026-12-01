import { randomUUID } from 'node:crypto';
import Fastify from 'fastify';
import { z } from 'zod';
import { describe, expect, it } from 'vitest';
import type { Usuario } from '../src/auth/contas.js';
import { calcularRfv, cortesQuintis, diasEntre, diasMMDD, notaMaior, notaMenor, proximoAniversario, segmentoDe, SEGMENTOS, type LinhaRfv } from '../src/contatos/rfv.js';
import { FonteRfvPostgres, type FonteRfv, type LinhaBrutaRfv } from '../src/contatos/rfv-fonte.js';
import { perfilPadrao } from '../src/auth/permissoes.js';
import { registrarRfv, valorDaLinha } from '../src/contatos/rfv-rotas.js';
import { poolDeTeste, temPostgres } from './repos.js';

/* clientes-menu: Matriz RFV (Clientes › Matriz RFV), Sem voltar e Aniversariantes. */

const HOJE = '2026-12-01';
const linha = (chave: string, diasSem: number, visitas: number, valor = 0): LinhaRfv => ({
  chave, nome: `Cliente ${chave}`, telefone: null, conversaId: null, unidade: null,
  ultima: new Date(Date.UTC(2026, 11, 1) - diasSem * 86_400_000).toISOString().slice(0, 10), visitas, valor,
});

describe('RFV: quintis e notas', () => {
  it('cortes nos percentis 20/40/60/80 (valores que existem na lista)', () => {
    expect(cortesQuintis([1, 2, 3, 4, 5, 6, 7, 8, 9, 10])).toEqual([2, 4, 6, 8]);
    expect(cortesQuintis([10, 1, 5, 3, 7])).toEqual([1, 3, 5, 7]);
    expect(cortesQuintis([])).toEqual([0, 0, 0, 0]);
    expect(cortesQuintis([4])).toEqual([4, 4, 4, 4]);
  });

  it('nota 1–5: mais é melhor (F, V) e menos é melhor (dias sem vir)', () => {
    const c = cortesQuintis([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
    expect([1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map((x) => notaMaior(x, c))).toEqual([1, 1, 2, 2, 3, 3, 4, 4, 5, 5]);
    expect([1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map((x) => notaMenor(x, c))).toEqual([5, 5, 4, 4, 3, 3, 2, 2, 1, 1]);
  });

  it('empates ficam com a mesma nota (70% vieram uma vez = todas com F 1)', () => {
    const f = [...Array(7).fill(1), 2, 3, 6];
    const c = cortesQuintis(f);
    expect(new Set(f.filter((x) => x === 1).map((x) => notaMaior(x, c)))).toEqual(new Set([1]));
    expect(notaMaior(2, c)).toBe(4);
    expect(notaMaior(6, c)).toBe(5);
  });

  it('a grade R × FV cobre as 25 casas e cada segmento é um retângulo', () => {
    const vistos = new Set<string>();
    for (let r = 1; r <= 5; r++) for (let fv = 1; fv <= 5; fv++) {
      const donos = SEGMENTOS.filter((s) => r >= s.r[0] && r <= s.r[1] && fv >= s.fv[0] && fv <= s.fv[1]);
      expect(donos).toHaveLength(1);
      vistos.add(donos[0]!.id);
    }
    expect(vistos.size).toBe(10);
    expect(segmentoDe(5, 5)).toBe('campeoes');
    expect(segmentoDe(5, 1)).toBe('novos');
    expect(segmentoDe(4, 4)).toBe('fieis');
    expect(segmentoDe(3, 3)).toBe('atencao');
    expect(segmentoDe(3, 1)).toBe('quase_dormindo');
    expect(segmentoDe(1, 5)).toBe('nao_pode_perder');
    expect(segmentoDe(2, 4)).toBe('em_risco');
    expect(segmentoDe(2, 1)).toBe('hibernando');
    expect(segmentoDe(1, 2)).toBe('perdidos');
    expect(segmentoDe(4, 2)).toBe('promissores');
  });
});

describe('RFV: segmentos', () => {
  // 10 clientes com recência, frequência e valor bem espalhados (cada um vira um quintil diferente)
  const base = [
    linha('a', 2, 10, 1000), // recente, vem sempre, gasta muito → Campeões
    linha('b', 3, 9, 900),
    linha('c', 40, 8, 800), // R 3, FV 5 → Fiéis
    linha('d', 50, 7, 700),
    linha('e', 300, 6, 600), // muito tempo sem vir, era boa → Não pode perder / Em risco
    linha('f', 310, 5, 500),
    linha('g', 12, 1, 10), // recente, 1 vez, pouco → Novos
    linha('h', 15, 1, 20),
    linha('i', 340, 1, 5), // sumida, 1 vez, pouco → Perdidos
    linha('j', 350, 1, 1),
  ];

  it('classifica nos segmentos clássicos e soma contagem e valor por segmento', () => {
    const r = calcularRfv(base, HOJE);
    expect(r.total).toBe(10);
    expect(r.semValor).toBe(false);
    const seg = Object.fromEntries(r.clientes.map((c) => [c.chave, c.segmento]));
    expect(seg.a).toBe('campeoes');
    expect(seg.b).toBe('campeoes');
    expect(seg.c).toBe('fieis');
    expect(seg.e).toBe('em_risco'); // F 3 e V 3 (não estava no topo)
    expect(seg.g).toBe('novos');
    expect(seg.j).toBe('perdidos');
    const resumo = Object.fromEntries(r.segmentos.map((s) => [s.id, s]));
    expect(resumo.campeoes!.qtd).toBe(2);
    expect(resumo.campeoes!.valor).toBe(1900);
    expect(r.segmentos.reduce((s, x) => s + x.qtd, 0)).toBe(10);
    expect(r.valorTotal).toBe(4536);
    expect(r.voltaram).toBe(6);
    // a lista sai do maior valor para o menor
    expect(r.clientes[0]!.chave).toBe('a');
  });

  it('sem nenhum valor: usa só R e F (V = null, FV = F) e avisa', () => {
    const r = calcularRfv(base.map((l) => ({ ...l, valor: 0 })), HOJE);
    expect(r.semValor).toBe(true);
    expect(r.cortes.v).toBeNull();
    for (const c of r.clientes) {
      expect(c.v).toBeNull();
      expect(c.fv).toBe(c.f);
    }
    expect(r.clientes.find((c) => c.chave === 'a')!.segmento).toBe('campeoes');
  });

  it('eixo em que todas são iguais não separa ninguém: nota 3 para todas', () => {
    const r = calcularRfv([linha('a', 5, 1, 50), linha('b', 100, 1, 80), linha('c', 300, 1, 10)], HOJE);
    expect(r.clientes.map((c) => c.f)).toEqual([3, 3, 3]);
    expect(new Set(r.clientes.map((c) => c.r)).size).toBeGreaterThan(1);
  });

  it('quem não visitou fica de fora; dias sem vir contam a partir de hoje', () => {
    const r = calcularRfv([linha('x', 5, 0), linha('y', 5, 1)], HOJE);
    expect(r.total).toBe(1);
    expect(r.clientes[0]!.diasSem).toBe(5);
    expect(diasEntre('2026-11-01', HOJE)).toBe(30);
  });

  it('valor: gravado + preço da tabela por serviço; sem nada, o cartão', () => {
    const b: LinhaBrutaRfv = { chave: 'k', nome: null, telefone: null, conversaId: null, unidade: null, ultima: HOJE, visitas: 2, valorGravado: 50, servicos: { 'Escova ': 2, Hidratação: 1 }, valorCartao: 999 };
    const precos = [{ servico: 'escova', valor: 40 }, { servico: 'hidratacao', valor: 70 }];
    expect(valorDaLinha(b, precos)).toBe(50 + 80 + 70);
    expect(valorDaLinha({ ...b, valorGravado: 0, servicos: {} }, precos)).toBe(999);
    expect(valorDaLinha({ ...b, valorGravado: 0, servicos: { Corte: 1 }, valorCartao: 0 }, precos)).toBe(0);
  });
});

describe('Aniversariantes: dias e idade', () => {
  it('próximos dias em MM-DD, com 29/02 junto de 28/02 em ano comum', () => {
    expect(diasMMDD('2026-12-30', 4)).toEqual(['12-30', '12-31', '01-01', '01-02']);
    expect(diasMMDD('2027-02-27', 3)).toEqual(['02-27', '02-28', '02-29', '03-01']);
  });
  it('próximo aniversário e idade', () => {
    expect(proximoAniversario('1990-12-01', HOJE)).toEqual({ emDias: 0, dia: '2026-12-01', idade: 36 });
    expect(proximoAniversario('1990-12-05', HOJE)).toMatchObject({ emDias: 4, idade: 36 });
    expect(proximoAniversario('2000-01-10', HOJE)).toMatchObject({ dia: '2027-01-10', idade: 27 });
    expect(proximoAniversario('1996-02-29', '2027-02-01')).toMatchObject({ dia: '2027-02-28' });
  });
});

// ---------------------------------------------------------------- rota

function appCom(fonte: FonteRfv, precos: Array<{ servico: string; valor: number }> = []) {
  const app = Fastify();
  let usuario: Usuario | undefined;
  let semCrm = false;
  app.addHook('onRequest', async (req) => {
    req.usuario = usuario;
    if (usuario && semCrm) req.permissoes = { ...perfilPadrao(usuario.papel), crm_ver: false };
  });
  app.setErrorHandler((e: Error & { statusCode?: number }, _req, reply) => {
    if (e instanceof z.ZodError) return reply.code(400).send({ erro: 'Dados inválidos' });
    return reply.code(e.statusCode ?? 500).send({ erro: e.message });
  });
  registrarRfv(app, { fonte, armazemComercial: { ler: async () => ({ cfg: { precos } }) as never }, empresaId: 'imperio', agora: () => new Date('2026-12-01T15:00:00Z') });
  return { app, como: (u: Usuario | undefined, tirarCrm = false) => ((semCrm = tirarCrm), (usuario = u)) };
}
const pessoa = (papel: Usuario['papel'], unidades = ['sumare', 'norte']): Usuario => ({ id: randomUUID(), empresaId: 'imperio', nome: 'X', email: 'x@x.com', papel, unidades, ativo: true });

describe('rota /api/clientes/rfv', () => {
  const brutas: LinhaBrutaRfv[] = Array.from({ length: 10 }, (_, i) => ({
    chave: `5571999990${i}`, nome: `Ana ${i}`, telefone: `5571999990${i}`, conversaId: randomUUID(), unidade: 'sumare',
    ultima: new Date(Date.UTC(2026, 11, 1) - i * 30 * 86_400_000).toISOString().slice(0, 10), visitas: 10 - i, valorGravado: 0, servicos: { Escova: 10 - i }, valorCartao: 0,
  }));
  const pedidos: unknown[] = [];
  const fonte: FonteRfv = {
    linhas: async (escopo, desde, hoje) => (pedidos.push({ escopo, desde, hoje }), brutas),
    aniversariantes: async (_e, dias) => ({
      itens: [
        { telefone: '1', nome: 'Bia', nascimento: '1990-12-01', conversaId: 'c1', unidade: null },
        { telefone: '2', nome: 'Cris', nascimento: '1985-12-03', conversaId: null, unidade: null },
        { telefone: '3', nome: 'Duda', nascimento: '1985-12-20', conversaId: null, unidade: null },
      ].filter((i) => dias.includes(i.nascimento.slice(5))),
      comData: 3,
    }),
  };

  it('resumo, lista por segmento, sem voltar e aniversariantes', async () => {
    const { app, como } = appCom(fonte, [{ servico: 'escova', valor: 50 }]);
    como(pessoa('gerente'));
    const r = await app.inject({ method: 'GET', url: '/api/clientes/rfv?meses=6' });
    expect(r.statusCode).toBe(200);
    const j = r.json();
    expect(j).toMatchObject({ meses: 6, total: 10, semValor: false, valorTotal: 50 * 55, avisos: [] });
    expect(j.segmentos).toHaveLength(10);
    expect(j.segmentos.find((s: { id: string }) => s.id === 'campeoes').qtd).toBeGreaterThan(0);
    expect(pedidos.at(-1)).toMatchObject({ escopo: { empresaId: 'imperio' }, hoje: '2026-12-01', desde: '2026-06-01' });

    const l = (await app.inject({ method: 'GET', url: '/api/clientes/rfv/lista?meses=6&segmento=campeoes' })).json();
    expect(l.total).toBeGreaterThan(0);
    expect(l.itens.every((c: { segmento: string }) => c.segmento === 'campeoes')).toBe(true);
    expect(l.itens[0]).toMatchObject({ nome: 'Ana 0', visitas: 10, valor: 500, diasSem: 0 });

    const sv = (await app.inject({ method: 'GET', url: '/api/clientes/rfv/lista?meses=6&semVoltar=120' })).json();
    expect(sv.itens.map((c: { nome: string }) => c.nome)).toEqual(['Ana 4', 'Ana 5', 'Ana 6', 'Ana 7', 'Ana 8', 'Ana 9']);
    const busca = (await app.inject({ method: 'GET', url: '/api/clientes/rfv/lista?meses=6&busca=ana%203' })).json();
    expect(busca.total).toBe(1);

    const a = (await app.inject({ method: 'GET', url: '/api/clientes/aniversariantes?quando=semana' })).json();
    expect(a.itens.map((i: { nome: string; emDias: number; idade: number }) => [i.nome, i.emDias, i.idade])).toEqual([['Bia', 0, 36], ['Cris', 2, 41]]);
    expect(a.itens[0].nascimento).toBeUndefined();
    const mes = (await app.inject({ method: 'GET', url: '/api/clientes/aniversariantes?quando=mes' })).json();
    expect(mes.total).toBe(3);
    await app.close();
  });

  it('o cálculo fica guardado 1 minuto (abrir um segmento não refaz a conta)', async () => {
    const { app, como } = appCom(fonte);
    como(pessoa('gerente'));
    const antes = pedidos.length;
    await app.inject({ method: 'GET', url: '/api/clientes/rfv?meses=12' });
    await app.inject({ method: 'GET', url: '/api/clientes/rfv/lista?meses=12&segmento=perdidos' });
    expect(pedidos.length - antes).toBe(1);
    await app.close();
  });

  it('valida a entrada (zod), respeita permissão e escopo', async () => {
    const { app, como } = appCom(fonte);
    como(pessoa('gerente'));
    expect((await app.inject({ method: 'GET', url: '/api/clientes/rfv?meses=5' })).statusCode).toBe(400);
    expect((await app.inject({ method: 'GET', url: '/api/clientes/rfv/lista?segmento=vip' })).statusCode).toBe(400);
    expect((await app.inject({ method: 'GET', url: '/api/clientes/rfv/lista?pagina=-1' })).statusCode).toBe(400);
    expect((await app.inject({ method: 'GET', url: '/api/clientes/aniversariantes?quando=ano' })).statusCode).toBe(400);
    // sem "Ver o CRM": 403
    como(pessoa('atendente', ['sumare']), true);
    expect((await app.inject({ method: 'GET', url: '/api/clientes/rfv' })).statusCode).toBe(403);
    // atendente que vê só a unidade dela: a fonte recebe o escopo dela; outra unidade = 403
    como(pessoa('atendente', ['sumare']));
    await app.inject({ method: 'GET', url: '/api/clientes/rfv?meses=3' });
    expect((pedidos.at(-1) as { escopo: { unidades?: string[]; empresaId: string } }).escopo).toMatchObject({ empresaId: 'imperio' });
    expect((pedidos.at(-1) as { escopo: { unidades?: string[] } }).escopo.unidades).toContain('sumare');
    expect((pedidos.at(-1) as { escopo: { unidades?: string[] } }).escopo.unidades).not.toContain('norte');
    expect((await app.inject({ method: 'GET', url: '/api/clientes/rfv?unidade=norte' })).statusCode).toBe(403);
    await app.close();
  });
});

// ---------------------------------------------------------------- SQL de verdade

describe.skipIf(!temPostgres)('FonteRfvPostgres (banco)', () => {
  it('soma visitas de agendamentos, compareceu, agenda e Trinks; junta a mesma pessoa; respeita empresa, faltas e escopo', async () => {
    const pool = await poolDeTeste();
    await pool.query('truncate sintonia.trinks_visitas, sintonia.trinks_clientes, sintonia.agenda_presenca');
    const conv = async (empresa: string, unidade: string, telefone: string, nome: string, etapa = 'compareceu', resp: string | null = null) => {
      const id = randomUUID();
      await pool.query(
        `insert into sintonia.conversas (id, empresa_id, unidade, canal_id, telefone, nome, modo, etapa, criada_em, atualizada_em, responsavel_id)
         values ($1, $2, $3, 'teste', $4, $5, 'copiloto', $6, now() - interval '400 days', now(), $7)`,
        [id, empresa, unidade, telefone, nome, etapa, resp],
      );
      return id;
    };
    const ev = (conversa: string, tipo: string, em: string, dados: Record<string, unknown>) =>
      pool.query('insert into sintonia.eventos (conversa_id, unidade, tipo, dados, em) values ($1, $2, $3, $4, $5)', [conversa, 'sumare', tipo, dados, em]);

    // Ana: 2 conversas (sumare e norte) com o mesmo telefone = 1 cliente
    const ana1 = await conv('imperio', 'sumare', '5571988880001', 'Ana');
    const ana2 = await conv('imperio', 'norte', '5571988880001', 'Ana');
    await ev(ana1, 'agendamento_ia', '2026-09-01T12:00:00Z', { servico: 'Escova', inicio: '2026-09-05T13:00:00Z', trinksId: 11, unidade: 'sumare' });
    await ev(ana1, 'etapa_mudou', '2026-09-06T12:00:00Z', { para: 'compareceu' }); // dia seguinte ao horário = mesma visita
    await ev(ana2, 'agendamento_equipe', '2026-11-10T12:00:00Z', { servico: 'Corte', valor: 120, inicio: '2026-11-20T13:00:00Z', trinksId: 12, unidade: 'norte' });
    // horário no futuro não conta
    await ev(ana2, 'agendamento_ia', '2026-11-30T12:00:00Z', { servico: 'Corte', inicio: '2026-12-10T13:00:00Z', trinksId: 13, unidade: 'norte' });
    // Bia: agendou, mas faltou (agenda marcou) → não conta; tem cartão de 300 em Compareceu e uma visita no Trinks
    const bia = await conv('imperio', 'sumare', '5571988880002', 'Bia');
    await ev(bia, 'agendamento_ia', '2026-10-01T12:00:00Z', { servico: 'Escova', inicio: '2026-10-02T13:00:00Z', trinksId: 21, unidade: 'sumare' });
    await pool.query(`insert into sintonia.agenda_presenca (empresa_id, unidade, agendamento_id, situacao, conversa_id, inicio) values ('imperio', 'sumare', 21, 'faltou', $1, '2026-10-02T13:00:00Z')`, [bia]);
    await pool.query(`insert into sintonia.cartao_valores (conversa_id, valor, atualizado_em) values ($1, 300, '2026-10-01T12:00:00Z')`, [bia]);
    await pool.query(`insert into sintonia.trinks_clientes (empresa_id, unidade, cliente_id, telefone) values ('imperio', 'sumare', 501, '5571988880002'), ('imperio', 'sumare', 502, '5571988880003')`);
    await pool.query(`insert into sintonia.trinks_visitas (empresa_id, unidade, agendamento_id, cliente_id, dia) values ('imperio', 'sumare', 9001, 501, '2026-07-15'), ('imperio', 'sumare', 9002, 502, '2026-03-01'), ('imperio', 'sumare', 9003, 502, '2026-04-01'), ('imperio', 'sumare', 9004, 502, '2024-01-01')`);
    // Cris só existe no Trinks (sem conversa): nome vem da ficha
    await pool.query(`insert into sintonia.contatos (empresa_id, telefone, nome, nascimento) values ('imperio', '5571988880003', 'Cris', '1990-12-03')`);
    // outra empresa não entra
    const outra = await conv('outra', 'sumare', '5571988880009', 'Zé');
    await ev(outra, 'agendamento_ia', '2026-11-01T12:00:00Z', { servico: 'Escova', inicio: '2026-11-02T13:00:00Z' });

    const f = new FonteRfvPostgres(pool);
    const linhas = await f.linhas({ empresaId: 'imperio' }, '2025-12-01', '2026-12-01');
    const por = Object.fromEntries(linhas.map((l) => [l.nome, l]));
    expect(Object.keys(por).sort()).toEqual(['Ana', 'Bia', 'Cris']);
    expect(por.Ana).toMatchObject({ chave: '5571988880001', visitas: 2, ultima: '2026-11-20', valorGravado: 120, servicos: { Escova: 1 }, conversaId: ana2 });
    expect(por.Bia).toMatchObject({ visitas: 1, ultima: '2026-07-15', valorGravado: 0, servicos: {}, valorCartao: 300 });
    expect(por.Cris).toMatchObject({ visitas: 2, ultima: '2026-04-01', conversaId: null, telefone: '5571988880003' });

    // escopo de unidade: só norte → Ana (pela conversa de norte); a base do Trinks de sumare fica de fora
    const norte = await f.linhas({ empresaId: 'imperio', unidades: ['norte', ''] }, '2025-12-01', '2026-12-01');
    expect(norte.map((l) => [l.nome, l.visitas])).toEqual([['Ana', 1]]);
    // quem vê só as próprias conversas não vê a base importada
    const dona = await f.linhas({ empresaId: 'imperio', unidades: ['sumare', ''], donaOuSemDona: randomUUID() }, '2025-12-01', '2026-12-01');
    // (Bia só tem a visita do Trinks e um agendamento em que faltou: some)
    expect(dona.map((l) => [l.nome, l.visitas])).toEqual([['Ana', 1]]);

    // aniversariantes: Cris (sem conversa) aparece para quem vê a empresa toda e para quem vê sumare (base do Trinks)
    expect((await f.aniversariantes({ empresaId: 'imperio' }, ['12-03'])).itens.map((i) => i.nome)).toEqual(['Cris']);
    expect((await f.aniversariantes({ empresaId: 'imperio', unidades: ['sumare', ''] }, ['12-03'])).itens.map((i) => i.nome)).toEqual(['Cris']);
    expect((await f.aniversariantes({ empresaId: 'imperio', unidades: ['norte', ''] }, ['12-03'])).itens).toEqual([]);
    expect((await f.aniversariantes({ empresaId: 'imperio' }, ['12-04'])).comData).toBe(1);
  });
});
