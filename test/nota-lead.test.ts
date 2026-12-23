import Fastify from 'fastify';
import { describe, expect, it } from 'vitest';
import { ListaConversasMemoria, ListaConversasPostgres, type ContextoLista } from '../src/conversa/lista-filtrada.js';
import { ArmazemNotaMemoria, ArmazemNotaPostgres, type ArmazemNota } from '../src/nota-lead/armazem.js';
import { avaliarSemIa, type Avaliador } from '../src/nota-lead/avaliador.js';
import { NotaLead } from '../src/nota-lead/nota-lead.js';
import { registrarNotaLead } from '../src/nota-lead/rotas.js';
import { calorDaNota, CONFIG_NOTA_PADRAO, normalizarConfig, type Avaliacao } from '../src/nota-lead/tipos.js';
import { RepositorioPostgres } from '../src/store/postgres.js';
import { RepositorioMemoria, type Repositorio } from '../src/store/repositorio.js';
import { poolDeTeste, temPostgres } from './repos.js';

/*
 * nota-lead (modelo 4 "Chama e gelo"): a IA (falsa, aqui) dá nota, calor e próximo passo depois que chega mensagem,
 * respeitando a espera, o limite por dia, o "Feito", a falta de chave e o filtro por calor da lista (memória e Postgres).
 */

const EMPRESA = 'imperio';
const MIN = 60_000;

interface Ambiente {
  nome: string;
  repo: Repositorio;
  armazem: ArmazemNota;
  lista: (calores: (ids: string[]) => Promise<Map<string, string>>) => ListaConversasMemoria | ListaConversasPostgres;
}

const ambientes: Array<{ nome: string; criar(): Promise<Ambiente> }> = [
  { nome: 'memória', criar: async () => { const repo = new RepositorioMemoria(); return { nome: 'memória', repo, armazem: new ArmazemNotaMemoria(), lista: (calores) => new ListaConversasMemoria({ repo, calores }) }; } },
  ...(temPostgres
    ? [{
        nome: 'postgres',
        criar: async (): Promise<Ambiente> => {
          const pool = await poolDeTeste();
          await pool.query('truncate sintonia.notas_lead_config');
          return { nome: 'postgres', repo: new RepositorioPostgres(pool), armazem: new ArmazemNotaPostgres(pool), lista: () => new ListaConversasPostgres(pool) };
        },
      }]
    : []),
];

/** IA falsa: devolve o que a fila mandar e conta as chamadas. */
function iaFalsa(respostas: Avaliacao[] = []) {
  const chamadas: Array<{ conversaId: string; modelo: string }> = [];
  const avaliador: Avaliador = async (p, op) => {
    chamadas.push({ conversaId: p.conversa.id, modelo: op.modelo });
    return respostas.shift() ?? { nota: 86, motivo: 'quer agendar', passo: 'Mandar horários de sábado', quando: 'hoje' };
  };
  return { avaliador, chamadas };
}

async function conversa(repo: Repositorio, telefone: string, texto: string, em: Date, nome = 'Mary') {
  const { conversa: c } = await repo.buscarOuCriarConversa({ empresaId: EMPRESA, unidade: 'norte', canalId: 'teste-norte', telefone, nome, agora: em });
  await repo.adicionarMensagem({ conversaId: c.id, autor: 'cliente', texto, em });
  await repo.salvarConversa({ ...c, ultimaMensagemCliente: em, atualizadaEm: em });
  return c.id;
}

describe.each(ambientes)('nota do lead ($nome)', (amb) => {
  /* Aqui o foco é a IA (espera, limite, Feito, filtro): a régua da data (regra) fica desligada, salvo `regra: true`
     (ela tem os testes dela em test/origem-temperatura.test.ts). */
  const montar = async (o: { ia?: boolean; respostas?: Avaliacao[]; regra?: boolean } = {}) => {
    const a = await amb.criar();
    let agora = new Date('2026-11-30T15:00:00Z');
    const ia = iaFalsa(o.respostas);
    let comChave = o.ia ?? true;
    const nota = new NotaLead({ empresaId: EMPRESA, armazem: a.armazem, repo: a.repo, avaliador: ia.avaliador, iaDisponivel: () => comChave, agora: () => agora });
    if (!o.regra) await nota.alterarConfig({ regra: false }, 'teste');
    return {
      ...a, nota, ia,
      agora: () => agora,
      passar: (ms: number) => { agora = new Date(agora.getTime() + ms); },
      chave: (v: boolean) => { comChave = v; },
      mensagem: async (id: string) => nota.aoEvento({ tipo: 'mensagem_cliente', conversaId: id, em: agora }),
    };
  };

  it('avalia depois que chega mensagem, só quando a espera de 2 min passou, com o modelo mais barato', async () => {
    const t = await montar();
    const id = await conversa(t.repo, '5571999000001', 'Tem horário sábado de manhã? Queria fazer a Liso Infinito', t.agora());
    await t.mensagem(id);
    t.passar(1 * MIN);
    expect(await t.nota.tick()).toBe(0);
    expect(t.ia.chamadas).toHaveLength(0);
    t.passar(1.1 * MIN);
    expect(await t.nota.tick()).toBe(1);
    expect(t.ia.chamadas).toEqual([{ conversaId: id, modelo: 'claude-haiku-5-5' }]);
    const n = (await t.nota.dasConversas([id])).get(id)!;
    expect(n).toMatchObject({ nota: 86, calor: 'quente', motivo: 'quer agendar', passo: 'Mandar horários de sábado', quando: 'hoje', origem: 'ia' });
    // Já avaliada: sem mensagem nova, o relógio não chama de novo.
    t.passar(10 * MIN);
    expect(await t.nota.tick()).toBe(0);
    expect(t.ia.chamadas).toHaveLength(1);
  });

  it('a espera recomeça a cada mensagem nova', async () => {
    const t = await montar();
    const id = await conversa(t.repo, '5571999000002', 'Oi', t.agora());
    await t.mensagem(id);
    t.passar(1.5 * MIN);
    await t.mensagem(id); // outra mensagem antes de vencer
    t.passar(1 * MIN);
    expect(await t.nota.tick()).toBe(0);
    t.passar(1.1 * MIN);
    expect(await t.nota.tick()).toBe(1);
    expect(t.ia.chamadas).toHaveLength(1);
  });

  it('respeita o limite de avaliações por conversa por dia', async () => {
    const t = await montar();
    await t.nota.alterarConfig({ porDia: 2 }, 'Bruno');
    const id = await conversa(t.repo, '5571999000003', 'Quanto custa?', t.agora());
    for (let i = 0; i < 3; i++) {
      await t.mensagem(id);
      t.passar(3 * MIN);
      await t.nota.tick();
    }
    expect(t.ia.chamadas).toHaveLength(2);
    // No dia seguinte volta a avaliar.
    t.passar(24 * 60 * MIN);
    await t.mensagem(id);
    t.passar(3 * MIN);
    await t.nota.tick();
    expect(t.ia.chamadas).toHaveLength(3);
  });

  it('"Feito" tira o passo da tela; o mesmo passo não volta, um passo novo aparece', async () => {
    const t = await montar({ respostas: [
      { nota: 80, motivo: 'quer agendar', passo: 'Mandar horários de sábado', quando: 'hoje' },
      { nota: 82, motivo: 'quer agendar', passo: 'Mandar horários de sábado', quando: 'hoje' },
      { nota: 90, motivo: 'escolheu o dia', passo: 'Confirmar sábado 9h', quando: 'agora' },
    ] });
    const id = await conversa(t.repo, '5571999000004', 'Tem sábado?', t.agora());
    await t.mensagem(id); t.passar(3 * MIN); await t.nota.tick();
    expect((await t.nota.dasConversas([id])).get(id)!.passo).toBe('Mandar horários de sábado');
    const feito = await t.nota.feito(id, 'Carla');
    expect(feito).toMatchObject({ passo: null, calor: 'quente' });
    expect((await t.nota.dasConversas([id])).get(id)!.passo).toBeNull();
    await t.mensagem(id); t.passar(3 * MIN); await t.nota.tick();
    expect((await t.nota.dasConversas([id])).get(id)!.passo).toBeNull();
    await t.mensagem(id); t.passar(3 * MIN); await t.nota.tick();
    expect((await t.nota.dasConversas([id])).get(id)).toMatchObject({ passo: 'Confirmar sábado 9h', quando: 'agora' });
  });

  it('sem chave (ou Serena pausada) não chama a IA, mas a temperatura por regra aparece na hora; com a regra desligada, nada', async () => {
    const t = await montar({ ia: false, regra: true });
    const id = await conversa(t.repo, '5571999000005', 'Quero agendar amanhã, quanto custa?', t.agora());
    await t.mensagem(id);
    // origem-temperatura: a regra calcula assim que a mensagem chega (sem esperar, sem IA).
    expect((await t.nota.dasConversas([id])).get(id)).toMatchObject({ calor: 'quente', origem: 'regra', motivo: 'quer para amanhã', passo: 'Mandar horários livres' });
    t.passar(3 * MIN);
    await t.nota.tick();
    expect(t.ia.chamadas).toHaveLength(0);
    // Regra desligada (e a reserva antiga também): sem IA, nada novo é calculado.
    await t.nota.alterarConfig({ regra: false }, 'Bruno');
    const outra = await conversa(t.repo, '5571999000015', 'Quero agendar hoje', t.agora());
    await t.mensagem(outra); t.passar(3 * MIN);
    expect(await t.nota.tick()).toBe(0);
    expect((await t.nota.dasConversas([outra])).size).toBe(0);
    // A reserva antiga ("calor básico sem IA") ainda liga a regra quando a IA está desligada.
    await t.nota.alterarConfig({ reservaSemIa: true }, 'Bruno');
    await t.mensagem(outra); t.passar(3 * MIN);
    expect(await t.nota.tick()).toBe(1);
    expect((await t.nota.dasConversas([outra])).get(outra)).toMatchObject({ calor: 'quente', origem: 'regra' });
  });

  it('nota desligada: não marca, não avalia e não mostra; grupo nunca é avaliado', async () => {
    const t = await montar();
    const id = await conversa(t.repo, '5571999000006', 'Oi', t.agora());
    const grupo = await conversa(t.repo, '120363012345678901-1600000000', 'oi grupo', t.agora(), 'Grupo');
    await t.mensagem(grupo); t.passar(3 * MIN); await t.nota.tick();
    expect(t.ia.chamadas).toHaveLength(0);
    await t.nota.alterarConfig({ ligado: false }, 'Bruno');
    await t.mensagem(id); t.passar(3 * MIN);
    expect(await t.nota.tick()).toBe(0);
    expect(t.ia.chamadas).toHaveLength(0);
    await t.nota.alterarConfig({ ligado: true }, 'Bruno');
    expect(await t.nota.tick()).toBe(0); // a mensagem de quando estava desligada não ficou na fila
  });

  it('limites de quente/morno da empresa definem o calor e o filtro "Calor" roda no servidor (página e contagens)', async () => {
    const t = await montar({ respostas: [
      { nota: 75, motivo: 'quer agendar', passo: 'Mandar horários', quando: 'hoje' },
      { nota: 55, motivo: 'vai pensar', passo: 'Cobrar resposta amanhã 10h', quando: 'amanha' },
      { nota: 10, motivo: 'sumiu', passo: 'Tentar mais tarde', quando: 'sem_pressa' },
    ] });
    await t.nota.alterarConfig({ quente: 80, morno: 50 }, 'Bruno');
    const ids = [
      await conversa(t.repo, '5571999000011', 'tem horário?', t.agora(), 'Mary'),
      await conversa(t.repo, '5571999000012', 'vou ver com meu marido', t.agora(), 'Geisy'),
      await conversa(t.repo, '5571999000013', 'ok obrigada', t.agora(), 'Andreia'),
      await conversa(t.repo, '5571999000014', 'oi', t.agora(), 'Sem nota'),
    ];
    for (const id of ids.slice(0, 3)) { await t.mensagem(id); t.passar(1000); } // fila na ordem de chegada
    t.passar(3 * MIN); await t.nota.tick();
    const notas = await t.nota.dasConversas(ids);
    expect(ids.map((id) => notas.get(id)?.calor ?? null)).toEqual(['morno', 'morno', 'frio', null]);

    const lista = t.lista((xs) => t.nota.calores(xs));
    const ctx: ContextoLista = { escopo: { empresaId: EMPRESA } };
    const so = async (calores: string[]) => (await lista.pagina({ chip: 'todas', calores }, ctx, 50)).conversas.map((c) => c.id).sort();
    expect(await so(['morno'])).toEqual([ids[0], ids[1]].sort());
    expect(await so(['frio'])).toEqual([ids[2]]);
    expect(await so(['quente'])).toEqual([]);
    expect(await so(['quente', 'frio'])).toEqual([ids[2]]);
    expect((await lista.pagina({ chip: 'todas', calores: ['morno'] }, ctx, 50)).total).toBe(2);
    const cont = await lista.contagens({}, ctx);
    expect(cont.calores).toEqual({ morno: 2, frio: 1 });
  });
});

describe('nota do lead: peças', () => {
  it('calor pela nota e configuração do banco que não quebra', () => {
    expect(calorDaNota(70, CONFIG_NOTA_PADRAO)).toBe('quente');
    expect(calorDaNota(69, CONFIG_NOTA_PADRAO)).toBe('morno');
    expect(calorDaNota(39, CONFIG_NOTA_PADRAO)).toBe('frio');
    expect(normalizarConfig({ quente: 30, morno: 60, porDia: 999, modelo: 'gpt' })).toMatchObject({ quente: 70, morno: 40, porDia: 6, modelo: 'claude-haiku-5-5' });
  });

  it('regra sem IA: palavras, etapa e tempo sem resposta', () => {
    const agora = new Date('2026-11-30T15:00:00Z');
    const conversa = { id: 'x', etapa: 'em_conversa' } as never;
    const msg = (texto: string, horas = 0, autor: 'cliente' | 'equipe' = 'cliente') => ({ id: String(Math.random()), conversaId: 'x', autor, texto, em: new Date(agora.getTime() - horas * 3600_000) });
    expect(avaliarSemIa({ conversa, mensagens: [msg('Quero agendar sábado')], agora })).toMatchObject({ nota: 80, motivo: 'quer agendar', passo: 'Mandar horários livres', quando: 'agora' });
    expect(avaliarSemIa({ conversa, mensagens: [msg('vou ver com meu marido', 2), msg('Fico no aguardo', 1, 'equipe')], agora }).nota).toBe(50);
    expect(avaliarSemIa({ conversa, mensagens: [msg('quanto custa?', 24 * 8)], agora })).toMatchObject({ motivo: 'sumiu' });
  });

  it('rotas: config validada (só gestão muda) e "Feito" pela conversa', async () => {
    const repo = new RepositorioMemoria();
    const nota = new NotaLead({ empresaId: EMPRESA, armazem: new ArmazemNotaMemoria(), repo, avaliador: iaFalsa().avaliador, iaDisponivel: () => true });
    const app = Fastify();
    app.setErrorHandler((e: Error & { statusCode?: number }, _req, reply) => reply.code(e.name === 'ZodError' ? 400 : e.statusCode ?? 500).send({ erro: e.message }));
    registrarNotaLead(app, { nota, repo });
    const g = await app.inject({ method: 'GET', url: '/api/nota-lead/config' });
    expect(g.json()).toMatchObject({ config: { ligado: true, lista: true, pipeline: true, conversa: true, porDia: 6 }, iaLigada: true });
    expect((await app.inject({ method: 'PATCH', url: '/api/nota-lead/config', payload: { quente: 40, morno: 60 } })).statusCode).toBe(400);
    expect((await app.inject({ method: 'PATCH', url: '/api/nota-lead/config', payload: { outro: 1 } })).statusCode).toBe(400);
    expect((await app.inject({ method: 'PATCH', url: '/api/nota-lead/config', payload: { quente: 80, regra: false } })).json().config).toMatchObject({ quente: 80, regra: false });
    // Mudar um campo não volta os outros ao padrão.
    expect((await app.inject({ method: 'PATCH', url: '/api/nota-lead/config', payload: { lista: false } })).json().config).toMatchObject({ lista: false, quente: 80, regra: false });
    const id = await conversa(repo, '5571999000020', 'tem horário?', new Date());
    await nota.avaliar(id);
    const r = await app.inject({ method: 'POST', url: `/api/conversas/${id}/proximo-passo/feito` });
    expect(r.json().nota.passo).toBeNull();
    expect((await app.inject({ method: 'POST', url: '/api/conversas/00000000-0000-4000-8000-000000000000/proximo-passo/feito' })).statusCode).toBe(404);
  });
});
