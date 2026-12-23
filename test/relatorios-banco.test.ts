import { randomUUID } from 'node:crypto';
import type pg from 'pg';
import { beforeAll, describe, expect, it } from 'vitest';
import type { EscopoVisao } from '../src/auth/acesso.js';
import { ContasPostgres, type Usuario } from '../src/auth/contas.js';
import { calcularDesempenho, type Desempenho } from '../src/desempenho/calculo.js';
import { FonteDesempenhoPostgres } from '../src/desempenho/fonte.js';
import { janela } from '../src/painel/painel.js';
import { RepositorioPostgres } from '../src/store/postgres.js';
import { DIA, HORA, MIN } from '../src/util/tempo.js';
import { calcularDesempenho as calcularDesempenhoAntigo, type Desempenho as DesempenhoAntigo } from './gabarito/desempenho-calculo.js';
import { FonteDesempenhoPostgres as FonteDesempenhoAntiga } from './gabarito/desempenho-fonte.js';
import { poolDeTeste, temPostgres } from './repos.js';
import { analisarFunil, montarFunil } from '../src/analises/calculo.js';
import { FonteAnalisesPostgres, HISTORICO_FUNIL_MS } from '../src/analises/fonte.js';
import { quemLigar } from '../src/app/ligacoes.js';
import { quemLigar as quemLigarAntigo } from './gabarito/ligacoes.js';
import { podeVer } from '../src/auth/acesso.js';
import { FonteComercialPostgres } from '../src/comercial/fonte.js';
import { esperandoResposta, idsDaOrigem, type SeloLeve } from '../src/conversa/lista-filtrada.js';
import { ArmazemFunisPostgres } from '../src/funis/funis.js';
import { contarAgora } from '../src/painel/agora-conversas.js';
import { Relatorios } from '../src/relatorios/relatorios.js';
import { Relatorios as RelatoriosAntigo } from './gabarito/relatorios.js';
import { ArmazemTagsPostgres, Tags } from '../src/tags/tags.js';

/*
 * relatorios-banco (Fase 3): relatórios grandes calculados no Postgres (agregados e janelas do SQL) em vez de trazer
 * todas as mensagens, eventos e conversas para a memória do servidor. O "gabarito" é a versão antiga de cada
 * relatório (copiada em test/gabarito/ ou ainda no código, como a versão em memória): com RELATORIOS_N conversas
 * (padrão 20.000) no Postgres, os números novos têm de ser iguais aos antigos, para vários períodos e escopos.
 * Também mede o tempo antes e depois (aparece no console: "[relatorios-banco] ...").
 */

const N = Number(process.env.RELATORIOS_N ?? 20_000);
const AGORA = new Date(Date.UTC(2026, 10, 30, 15, 0, 0)); // 12h na Bahia
const ETAPAS = ['entrada', 'novo_lead', 'em_conversa', 'sem_resposta', 'interessada', 'agendada', 'compareceu', 'perdida', 'reagendar'] as const;
const UNIDADES = ['norte', 'sumare', ''] as const;
const NOMES_EQUIPE = ['Carla', 'Gina', 'Dani', 'carla', 'Fulana', ''] as const;
const SERVICOS = ['Escova', 'Progressiva', 'Corte', 'Hidratação', null] as const;

/** Números pseudoaleatórios repetíveis (mulberry32: sem os ciclos curtos que repetiam horários e criavam empates). */
function sorteio(semente: number) {
  let a = semente >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export interface Gente {
  bruno: Usuario;
  carla: Usuario;
  gina: Usuario;
  dani: Usuario;
}

interface Linhas {
  conversas: Array<{ id: string; empresa: string; unidade: string; telefone: string; nome: string | null; modo: string; etapa: string; resp: Usuario | null; criada: Date; arquivada: Date | null }>;
  mensagens: Array<{ conversa: string; autor: string; nome: string | null; em: Date }>;
  eventos: Array<{ conversa: string; unidade: string; tipo: string; dados: Record<string, unknown>; em: Date }>;
}

/** Base com N conversas, mensagens e eventos de 90 dias (repetível). Devolve quanto de cada coisa entrou. */
export async function povoarVolume(pool: pg.Pool, n: number, gente: Gente) {
  const r = sorteio(2026);
  const pega = <T>(xs: readonly T[]) => xs[Math.floor(r() * xs.length)]!;
  const L: Linhas = { conversas: [], mensagens: [], eventos: [] };
  const equipe: Record<string, Usuario | undefined> = { Carla: gente.carla, carla: gente.carla, Gina: gente.gina, Dani: gente.dani };
  for (let i = 0; i < n; i++) {
    const id = randomUUID();
    const unidade = pega(UNIDADES);
    const criada = new Date(AGORA.getTime() - Math.floor(r() * 90 * DIA) - 1000);
    const etapa = pega(ETAPAS);
    const rr = r();
    const resp = rr < 0.25 ? gente.carla : rr < 0.4 ? gente.gina : rr < 0.55 ? gente.dani : null;
    L.conversas.push({ id, empresa: i % 101 === 7 ? 'outra' : 'imperio', unidade, telefone: `5571${String(800000000 + i)}`, nome: r() < 0.9 ? `Cliente ${i}` : null, modo: pega(['ia', 'copiloto', 'humano'] as const), etapa, resp, criada, arquivada: r() < 0.01 ? new Date(criada.getTime() + HORA) : null });
    L.eventos.push({ conversa: id, unidade, tipo: r() < 0.9 ? 'conversa_nova' : 'lead_importado', dados: {}, em: criada });
    // Mensagens: começa a cliente; depois cliente, equipe, IA ou sistema, com intervalos de minutos a dias.
    let t = criada.getTime();
    const k = Math.floor(r() * 9);
    let ultimaResp: number | null = null;
    for (let j = 0; j < k && t < AGORA.getTime(); j++) {
      const x = r();
      const autor = j === 0 ? 'cliente' : x < 0.45 ? 'cliente' : x < 0.78 ? 'equipe' : x < 0.95 ? 'ia' : 'sistema';
      const nome = autor === 'equipe' ? pega(NOMES_EQUIPE) : null;
      L.mensagens.push({ conversa: id, autor, nome: nome === '' && r() < 0.5 ? null : nome, em: new Date(t) });
      if (autor === 'equipe' || autor === 'ia') {
        const u = nome ? equipe[nome] : undefined;
        L.eventos.push({ conversa: id, unidade, tipo: autor === 'ia' ? 'ia_respondeu' : 'equipe_respondeu', dados: { tempoRespostaMs: ultimaResp === null ? 0 : t - ultimaResp, ...(autor === 'equipe' ? { atendente: nome || undefined, atendenteId: u && r() < 0.7 ? u.id : undefined } : {}) }, em: new Date(t) });
      }
      ultimaResp = t;
      const g = r();
      t += 1 + Math.floor(g < 0.5 ? r() * 20 * MIN : g < 0.85 ? 20 * MIN + r() * 6 * HORA : 6 * HORA + r() * 2 * DIA);
    }
    // Funil: de 0 a 3 mudanças; a última costuma levar à etapa atual.
    let de: string | null = 'entrada';
    let te = criada.getTime();
    const mud = Math.floor(r() * 4);
    for (let j = 0; j < mud; j++) {
      te += 1 + Math.floor(r() * 5 * DIA);
      if (te >= AGORA.getTime()) break;
      const para = j === mud - 1 && r() < 0.7 ? etapa : pega(ETAPAS);
      const dados: Record<string, unknown> = { para, motivo: para === 'perdida' ? pega(['manual', 'automacao', 'followups_esgotados', 'preço alto']) : pega(['ia_classificou', 'manual']) };
      if (r() < 0.85) dados.de = de;
      L.eventos.push({ conversa: id, unidade, tipo: 'etapa_mudou', dados, em: new Date(te) });
      de = para;
    }
    if (etapa === 'agendada' || etapa === 'compareceu' || r() < 0.05) {
      const porIa = r() < 0.4;
      const nome = pega(['Carla', 'Gina', 'Dani', 'Fulana']);
      const u = equipe[nome];
      const em = new Date(Math.min(AGORA.getTime() - 1000, criada.getTime() + Math.floor(r() * 3 * DIA)));
      L.eventos.push({ conversa: id, unidade, tipo: porIa ? 'agendamento_ia' : 'agendamento_equipe', dados: { servico: pega(SERVICOS), valor: r() < 0.6 ? Math.round(r() * 30000) / 100 : undefined, profissional: pega(['Ana', 'Bia', null]), ...(porIa ? {} : { atendente: nome, atendenteId: u?.id }) }, em });
    }
    if (r() < 0.06) L.eventos.push({ conversa: id, unidade, tipo: 'ligacao', dados: { resultado: 'atendeu', atendente: 'Carla', atendenteId: r() < 0.7 ? gente.carla.id : undefined }, em: new Date(AGORA.getTime() - Math.floor(r() * 10 * DIA)) });
    if (r() < 0.04) L.eventos.push({ conversa: id, unidade, tipo: 'lembrete_ligacao', dados: { quando: new Date(AGORA.getTime() + Math.floor((r() - 0.7) * 2 * DIA)).toISOString(), texto: 'Ligar para a cliente', porId: gente.gina.id, porNome: 'Gina' }, em: new Date(AGORA.getTime() - Math.floor(r() * 6 * DIA)) });
    if (r() < 0.03) L.eventos.push({ conversa: id, unidade, tipo: 'envio_ativo', dados: { tipo: 'recuperar_falta' }, em: new Date(AGORA.getTime() - Math.floor(r() * 6 * DIA)) });
    if (r() < 0.05) L.eventos.push({ conversa: id, unidade, tipo: 'ia_assumiu', dados: { motivo: r() < 0.3 ? 'fora do horário' : 'sem resposta' }, em: new Date(AGORA.getTime() - Math.floor(r() * 20 * DIA)) });
  }
  const c = L.conversas;
  await pool.query(
    `insert into sintonia.conversas (id, empresa_id, unidade, canal_id, telefone, nome, modo, etapa, responsavel_id, responsavel_nome, criada_em, atualizada_em, arquivada_em)
     select id, empresa_id, unidade, 'wa-' || unidade, telefone, nome, modo, etapa, resp, resp_nome, criada, criada, arq
       from unnest($1::uuid[], $2::text[], $3::text[], $4::text[], $5::text[], $6::text[], $7::text[], $8::uuid[], $9::text[], $10::timestamptz[], $11::timestamptz[])
         as x(id, empresa_id, unidade, telefone, nome, modo, etapa, resp, resp_nome, criada, arq)`,
    [c.map((x) => x.id), c.map((x) => x.empresa), c.map((x) => x.unidade), c.map((x) => x.telefone), c.map((x) => x.nome), c.map((x) => x.modo), c.map((x) => x.etapa), c.map((x) => x.resp?.id ?? null), c.map((x) => x.resp?.nome ?? null), c.map((x) => x.criada), c.map((x) => x.arquivada)],
  );
  for (let i = 0; i < L.mensagens.length; i += 50_000) {
    const m = L.mensagens.slice(i, i + 50_000);
    await pool.query(
      `insert into sintonia.mensagens (id, conversa_id, autor, autor_nome, texto, em)
       select gen_random_uuid(), conversa, autor, nome, 'oi', em from unnest($1::uuid[], $2::text[], $3::text[], $4::timestamptz[]) as x(conversa, autor, nome, em)`,
      [m.map((x) => x.conversa), m.map((x) => x.autor), m.map((x) => x.nome), m.map((x) => x.em)],
    );
  }
  for (let i = 0; i < L.eventos.length; i += 50_000) {
    const e = L.eventos.slice(i, i + 50_000);
    await pool.query(
      `insert into sintonia.eventos (conversa_id, unidade, tipo, dados, em)
       select conversa, unidade, tipo, dados, em from unnest($1::uuid[], $2::text[], $3::text[], $4::jsonb[], $5::timestamptz[]) as x(conversa, unidade, tipo, dados, em)`,
      [e.map((x) => x.conversa), e.map((x) => x.unidade), e.map((x) => x.tipo), e.map((x) => JSON.stringify(x.dados)), e.map((x) => x.em)],
    );
  }
  // Últimas mensagens de cada lado e "atualizada em" (como o app grava).
  await pool.query(
    `update sintonia.conversas c set ultima_mensagem_cliente = x.cl, ultima_mensagem_equipe = x.eq, ultima_mensagem_ia = x.ia, atualizada_em = greatest(c.criada_em, x.ult)
       from (select conversa_id, max(em) filter (where autor = 'cliente') cl, max(em) filter (where autor = 'equipe') eq, max(em) filter (where autor = 'ia') ia, max(em) ult
               from sintonia.mensagens group by 1) x
      where x.conversa_id = c.id`,
  );
  // Etiquetas soltas (algumas conversas), um funil com 4 etapas (todas as conversas da empresa) e valores de negócio.
  const tags = [randomUUID(), randomUUID(), randomUUID()];
  for (const [i, t] of tags.entries()) await pool.query(`insert into sintonia.tags (id, empresa_id, nome, cor) values ($1, 'imperio', $2, '#106ebe')`, [t, `Etiqueta ${i}`]);
  const funilId = randomUUID();
  await pool.query(`insert into sintonia.funis (id, empresa_id, nome) values ($1, 'imperio', 'Vendas volume')`, [funilId]);
  const etapas = [randomUUID(), randomUUID(), randomUUID(), randomUUID()];
  for (const [i, t] of etapas.entries()) await pool.query(`insert into sintonia.tags (id, empresa_id, nome, cor, funil_id, ordem) values ($1, 'imperio', $2, '#106ebe', $3, $4)`, [t, `Etapa ${i}`, funilId, i]);
  const marcas: Array<[string, string, string | null, Date]> = [];
  const valores: Array<[string, number]> = [];
  for (const x of c) {
    if (r() < 0.3) marcas.push([x.id, pega(tags), null, x.criada]);
    if (x.empresa !== 'imperio') continue;
    marcas.push([x.id, pega(etapas), funilId, new Date(x.criada.getTime() + Math.floor(r() * 10 * DIA))]);
    if (r() < 0.5) valores.push([x.id, Math.round(r() * 100000) / 100]);
  }
  await pool.query(
    `insert into sintonia.conversa_tags (conversa_id, tag_id, funil_id, marcada_em) select * from unnest($1::uuid[], $2::uuid[], $3::uuid[], $4::timestamptz[])`,
    [marcas.map((m) => m[0]), marcas.map((m) => m[1]), marcas.map((m) => m[2]), marcas.map((m) => m[3])],
  );
  await pool.query(`insert into sintonia.cartao_valores (conversa_id, valor) select * from unnest($1::uuid[], $2::numeric[])`, [valores.map((v) => v[0]), valores.map((v) => v[1])]);
  await pool.query('analyze sintonia.conversas; analyze sintonia.mensagens; analyze sintonia.eventos; analyze sintonia.conversa_tags');
  return { conversas: c.length, mensagens: L.mensagens.length, eventos: L.eventos.length, funilId, etapas, tags };
}

/** Mede o tempo de uma função (ms). */
async function tempo<T>(f: () => Promise<T>): Promise<{ v: T; ms: number }> {
  const t = performance.now();
  const v = await f();
  return { v, ms: Math.round(performance.now() - t) };
}

export const tempos: Array<{ relatorio: string; antes: number; depois: number }> = [];
function anotar(relatorio: string, antes: number, depois: number) {
  tempos.push({ relatorio, antes, depois });
  console.log(`[relatorios-banco] ${relatorio}: antes ${antes} ms · depois ${depois} ms`);
}

/** Esperas empatadas no mesmo minuto podem vir em outra ordem (a consulta antiga não tinha ordem): compara os minutos. */
function normalizarDesempenho(d: Desempenho | DesempenhoAntigo) {
  return {
    ...d,
    atendentes: d.atendentes.map((a) => ({ ...a, deixouPassar: { ...a.deixouPassar, esperas: a.deixouPassar.esperas.map((x) => x.esperaMin) } })),
  };
}

const PERIODOS: Array<{ nome: string; inicio: Date; fim: Date }> = [
  { nome: 'hoje', inicio: janela('hoje', AGORA).inicio, fim: AGORA },
  { nome: '7d', inicio: janela('7d', AGORA).inicio, fim: AGORA },
  { nome: '30d', inicio: janela('30d', AGORA).inicio, fim: AGORA },
  { nome: 'ontem', inicio: janela('ontem', AGORA).inicio, fim: janela('ontem', AGORA).fim },
];

describe.skipIf(!temPostgres)(`relatórios no banco com ${N} conversas (gabarito = versão antiga)`, () => {
  let pool: pg.Pool;
  let gente: Gente;
  let escopos: Array<{ nome: string; e: EscopoVisao }>;
  let pessoas: Array<{ id: string; nome: string }>;
  let base: Awaited<ReturnType<typeof povoarVolume>>;

  beforeAll(async () => {
    pool = await poolDeTeste();
    const contas = new ContasPostgres(pool);
    const senhaHash = 'x';
    gente = {
      bruno: await contas.criarUsuario({ empresaId: 'imperio', nome: 'Bruno', email: 'bruno@vol.com', papel: 'admin', unidades: [], senhaHash }),
      carla: await contas.criarUsuario({ empresaId: 'imperio', nome: 'Carla', email: 'carla@vol.com', papel: 'atendente', unidades: ['norte'], senhaHash }),
      gina: await contas.criarUsuario({ empresaId: 'imperio', nome: 'Gina', email: 'gina@vol.com', papel: 'gerente', unidades: ['sumare'], senhaHash }),
      dani: await contas.criarUsuario({ empresaId: 'imperio', nome: 'Dani', email: 'dani@vol.com', papel: 'atendente', unidades: ['sumare'], senhaHash }),
    };
    const t = await tempo(() => povoarVolume(pool, N, gente));
    base = t.v;
    console.log(`[relatorios-banco] base: ${t.v.conversas} conversas, ${t.v.mensagens} mensagens, ${t.v.eventos} eventos (${t.ms} ms)`);
    escopos = [
      { nome: 'empresa', e: { empresaId: 'imperio' } },
      { nome: 'unidade norte', e: { empresaId: 'imperio', unidades: ['norte', ''] } },
      { nome: 'atendente (dona ou sem dona)', e: { empresaId: 'imperio', unidades: ['sumare', ''], donaOuSemDona: gente.dani.id } },
    ];
    pessoas = [gente.carla, gente.gina, gente.dani].map((p) => ({ id: p.id, nome: p.nome }));
  }, 600_000);

  it('Desempenho: mesmos números da versão antiga (mensagens resumidas no banco)', async () => {
    const antiga = new FonteDesempenhoAntiga(pool);
    const nova = new FonteDesempenhoPostgres(pool);
    for (const p of PERIODOS) {
      for (const { nome, e } of escopos.slice(0, 2)) {
        for (const limiteMin of [15, 60]) {
          const entrada = { inicio: p.inicio, fim: p.fim, agora: AGORA, pessoas, precos: [], limiteMin };
          const a = await tempo(async () => calcularDesempenhoAntigo({ ...entrada, dados: await antiga.carregar(p.inicio, p.fim, AGORA, e) }));
          const b = await tempo(async () => calcularDesempenho({ ...entrada, dados: await nova.carregar(p.inicio, p.fim, AGORA, e, { limiteMin }) }));
          expect(normalizarDesempenho(b.v), `${p.nome} · ${nome} · ${limiteMin} min`).toEqual(normalizarDesempenho(a.v));
          if (limiteMin === 15 && nome === 'empresa') anotar(`Desempenho ${p.nome}`, a.ms, b.ms);
        }
      }
    }
    // As contas em memória (calculo.ts › resumirMensagens) dão exatamente o mesmo que o cálculo antigo, na mesma ordem.
    const dados = await antiga.carregar(PERIODOS[2]!.inicio, AGORA, AGORA, escopos[0]!.e);
    const entrada = { inicio: PERIODOS[2]!.inicio, fim: AGORA, agora: AGORA, pessoas, precos: [], limiteMin: 15, dados };
    expect(calcularDesempenho(entrada as never)).toEqual(calcularDesempenhoAntigo(entrada));
    // Uma atendente só.
    const so = { inicio: PERIODOS[2]!.inicio, fim: AGORA, agora: AGORA, pessoas, precos: [], limiteMin: 15, atendente: gente.carla.id };
    expect(normalizarDesempenho(calcularDesempenho({ ...so, dados: await nova.carregar(so.inicio, AGORA, AGORA, escopos[0]!.e, { limiteMin: 15 }) }))).toEqual(
      normalizarDesempenho(calcularDesempenhoAntigo({ ...so, dados: await antiga.carregar(so.inicio, AGORA, AGORA, escopos[0]!.e) })),
    );
  }, 600_000);

  it('Análises › Funil: mesmos números somando no banco', async () => {
    const fonte = new FonteAnalisesPostgres(pool);
    for (const p of PERIODOS) {
      for (const { nome, e } of escopos) {
        for (const at of [undefined, gente.carla.id]) {
          const desde = new Date(p.inicio.getTime() - HISTORICO_FUNIL_MS);
          const a = await tempo(async () => analisarFunil({ ...(await fonte.funil(desde, AGORA, e, at)), inicio: p.inicio, fim: p.fim, agora: AGORA }));
          const b = await tempo(async () => montarFunil(await fonte.funilResumo(desde, p.inicio, p.fim, AGORA, e, at)));
          expect(b.v, `${p.nome} · ${nome} · ${at ? 'Carla' : 'todas'}`).toEqual(a.v);
          if (nome === 'empresa' && !at) anotar(`Análises › Funil ${p.nome}`, a.ms, b.ms);
        }
      }
    }
  }, 600_000);

  it('Ligações › quem ligar: mesma lista escolhendo as candidatas no banco', async () => {
    const repo = new RepositorioPostgres(pool);
    for (const u of [gente.bruno, gente.carla, gente.gina]) {
      const ve = (c: Parameters<typeof podeVer>[1]) => podeVer(u, c);
      for (const agora of [AGORA, new Date(AGORA.getTime() - 3 * DIA)]) {
        const a = await tempo(() => quemLigarAntigo(repo, agora, ve));
        const b = await tempo(() => quemLigar(repo, agora, ve, { empresaId: u.empresaId }));
        expect(b.v, u.nome).toEqual(a.v);
        expect(a.v.length).toBeGreaterThan(0);
        if (u === gente.bruno && agora === AGORA) anotar('Ligações › quem ligar', a.ms, b.ms);
      }
    }
  }, 600_000);

  it('Relatório geral: mesmos números sem trazer a lista inteira de conversas', async () => {
    const repo = new RepositorioPostgres(pool);
    const tags = new Tags(new ArmazemTagsPostgres(pool), 'imperio');
    const antigo = new RelatoriosAntigo({ repo, empresaId: 'imperio', tags });
    const novo = new Relatorios({ repo, empresaId: 'imperio', tags });
    for (const periodo of ['hoje', '7d', '30d'] as const) {
      for (const { nome, e } of escopos) {
        for (const atendente of [undefined, gente.dani.id]) {
          const o = { agora: AGORA, escopo: e };
          const a = await tempo(() => antigo.gerar({ periodo, atendente }, o));
          const b = await tempo(() => novo.gerar({ periodo, atendente }, o));
          expect(b.v, `${periodo} · ${nome}`).toEqual(a.v);
          if (nome === 'empresa' && !atendente) anotar(`Relatório geral ${periodo}`, a.ms, b.ms);
        }
      }
    }
  }, 600_000);

  it('Comercial: as janelas do resumo numa leitura só dão o mesmo que uma por uma', async () => {
    const fonte = new FonteComercialPostgres(pool);
    const janelas = [
      { inicio: PERIODOS[2]!.inicio, fim: AGORA },
      { inicio: new Date(PERIODOS[2]!.inicio.getTime() - 30 * DIA), fim: PERIODOS[2]!.inicio },
      { inicio: PERIODOS[1]!.inicio, fim: AGORA },
      { inicio: new Date(AGORA.getTime() - 60 * DIA), fim: AGORA },
    ];
    for (const { nome, e } of escopos) {
      const a = await tempo(() => Promise.all(janelas.map((j) => fonte.carregar(j.inicio, j.fim, e))));
      const b = await tempo(() => fonte.carregarVarios(janelas, e));
      expect(b.v, nome).toEqual(a.v);
      if (nome === 'empresa') anotar('Comercial (resumo do Dashboard: 4 janelas)', a.ms, b.ms);
    }
  }, 600_000);

  it('Dashboard: "esperando resposta agora" e modos contados no banco = contados na lista inteira', async () => {
    const repo = new RepositorioPostgres(pool);
    for (const { nome, e } of escopos) {
      const a = await tempo(async () => {
        const l = (await repo.listarConversas({ escopo: e })).filter((c) => !c.juntadaEm && !c.arquivadaEm);
        return { esperando: l.filter(esperandoResposta).length, modos: { ia: l.filter((c) => c.modo === 'ia').length, copiloto: l.filter((c) => c.modo === 'copiloto').length, humano: l.filter((c) => c.modo === 'humano').length } };
      });
      const b = await tempo(() => contarAgora(repo, e));
      expect(b.v, nome).toEqual(a.v);
      expect(b.v.esperando).toBeGreaterThan(0);
      if (nome === 'empresa') anotar('Dashboard › esperando resposta agora', a.ms, b.ms);
    }
  }, 600_000);

  it('Pipeline: contagem e valor por etapa de todos os cartões, com os filtros no servidor', async () => {
    const armazem = new ArmazemFunisPostgres(pool);
    const funilId = base.funilId;
    const tudo = await armazem.quadro(funilId, { escopo: { empresaId: 'imperio' }, offset: 0, limite: 1_000_000 });
    const { rows: tags } = await pool.query<{ conversa_id: string; tag_id: string }>('select conversa_id::text, tag_id::text from sintonia.conversa_tags where funil_id is null');
    const tagsDe = new Map<string, Set<string>>();
    for (const t of tags) (tagsDe.get(t.conversa_id) ?? tagsDe.set(t.conversa_id, new Set()).get(t.conversa_id)!).add(t.tag_id);
    // Origem: selos inventados (anúncio, link e sem origem), como os do rastreio.
    const r = sorteio(9);
    const selos: Record<string, SeloLeve> = {};
    for (const l of tudo.linhas) { const x = r(); if (x < 0.3) selos[l.conversaId] = { icone: 'anuncio_meta', canal: 'meta', campanha: 'Black' }; else if (x < 0.5) selos[l.conversaId] = { icone: 'link', canal: 'link' }; }
    const desde = new Date(AGORA.getTime() - 7 * DIA);
    const casos: Array<{ nome: string; f: { tagId?: string; ultimaDesde?: Date; origem?: string; escopo?: EscopoVisao; dona?: string }; passa: (l: (typeof tudo.linhas)[number]) => boolean }> = [
      { nome: 'sem filtro', f: {}, passa: () => true },
      { nome: 'etiqueta', f: { tagId: base.tags[1] }, passa: (l) => Boolean(tagsDe.get(l.conversaId)?.has(base.tags[1]!)) },
      { nome: 'última mensagem 7 dias', f: { ultimaDesde: desde }, passa: (l) => (l.ultima?.em ?? l.atualizadaEm).getTime() >= desde.getTime() },
      { nome: 'origem anúncio', f: { origem: 'icone:anuncio_meta' }, passa: (l) => selos[l.conversaId]?.icone === 'anuncio_meta' },
      { nome: 'sem origem', f: { origem: 'sem' }, passa: (l) => !selos[l.conversaId] },
      { nome: 'atendente Dani + etiqueta', f: { dona: gente.dani.id, tagId: base.tags[0] }, passa: (l) => l.dona?.id === gente.dani.id && Boolean(tagsDe.get(l.conversaId)?.has(base.tags[0]!)) },
      { nome: 'escopo da Carla', f: { escopo: { empresaId: 'imperio', unidades: ['norte', ''], donaOuSemDona: gente.carla.id } }, passa: (l) => (l.unidade === 'norte' || l.unidade === '') && (!l.dona || l.dona.id === gente.carla.id) },
    ];
    for (const caso of casos) {
      const { origem, escopo, ...resto } = caso.f;
      const t0 = performance.now();
      const q = await armazem.quadro(funilId, { escopo: escopo ?? { empresaId: 'imperio' }, ...resto, origem: origem ? idsDaOrigem(origem, selos) : undefined, offset: 0, limite: 50 });
      const ms = Math.round(performance.now() - t0);
      for (const etapa of base.etapas) {
        const todos = tudo.linhas.filter((l) => l.tagId === etapa && caso.passa(l));
        expect(q.totais.get(etapa) ?? 0, `${caso.nome}: total`).toBe(todos.length);
        expect(q.valores.get(etapa) ?? 0, `${caso.nome}: valor`).toBeCloseTo(todos.reduce((s, l) => s + (l.valor ?? 0), 0), 2);
        // Os cartões da 1ª página são os 50 mais recentes que passam no filtro.
        expect(q.linhas.filter((l) => l.tagId === etapa).map((l) => l.conversaId)).toEqual(todos.slice(0, 50).map((l) => l.conversaId));
      }
      if (caso.nome === 'sem filtro') {
        // Antes: o aparelho somava o valor só dos cartões carregados (50 por coluna); agora o servidor soma a coluna inteira.
        const carregado = q.linhas.reduce((s, l) => s + (l.valor ?? 0), 0);
        const inteiro = [...q.valores.values()].reduce((s, v) => s + v, 0);
        console.log(`[relatorios-banco] Pipeline: valor dos carregados ${carregado.toFixed(2)} × valor de todas ${inteiro.toFixed(2)} (${ms} ms)`);
        expect(inteiro).toBeGreaterThan(carregado);
      }
    }
  }, 600_000);

  it('a base tem o volume pedido', async () => {
    const { rows } = await pool.query<{ n: number }>('select count(*)::int as n from sintonia.conversas');
    expect(rows[0]!.n).toBe(N);
    console.log('[relatorios-banco] tempos (ms):\n' + tempos.map((t) => `  ${t.relatorio.padEnd(48)} antes ${String(t.antes).padStart(6)} · depois ${String(t.depois).padStart(6)}`).join('\n'));
  });
});
