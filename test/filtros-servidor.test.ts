import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { Sintonia } from '../src/app/sintonia.js';
import { LeiturasMemoria, LeiturasPostgres, type Leituras } from '../src/app/leituras.js';
import { podeVer } from '../src/auth/acesso.js';
import { ContasMemoria, ContasPostgres, type Contas, type Usuario } from '../src/auth/contas.js';
import { gerarHash } from '../src/auth/senha.js';
import { CanalTeste } from '../src/channels/teste.js';
import type { Conversa } from '../src/domain.js';
import { chavesOrigem, idsDaOrigem, ListaConversasPostgres, type SeloLeve } from '../src/conversa/lista-filtrada.js';
import { ConversasPessoaisMemoria, ConversasPessoaisPostgres, estaArquivada, type ConversasPessoais, type EstadoPessoal } from '../src/conversa/pessoal.js';
import { criarServidor } from '../src/server.js';
import { RepositorioPostgres } from '../src/store/postgres.js';
import { RepositorioMemoria, type Repositorio } from '../src/store/repositorio.js';
import { poolDeTeste, temPostgres } from './repos.js';

/*
 * filtros-servidor: os filtros da lista de Conversas (Todas, Não lidas, Esperando, IA, Radar, quem atende, unidade,
 * etapa, etiqueta, origem, arquivadas, pesquisa) e os números dos chips e do painel saem do servidor.
 * O "gabarito" é a regra que a tela usava (public/app.html: naoLida, esperando, filtradas, desenharPainelFiltros),
 * aplicada em TODAS as conversas; a rota tem de devolver exatamente isso, página por página, com 5.000 conversas.
 */

const SENHA = 'Imperio2026xyz';
const N = Number(process.env.FILTROS_N ?? 5000);
const ETAPAS = ['entrada', 'em_conversa', 'reagendar', 'sem_resposta', 'agendada', 'compareceu', 'perdida'] as const;
const UNIDADES = ['norte', 'sumare', ''] as const;
const MODOS = ['ia', 'copiloto', 'humano'] as const;

/** Números pseudoaleatórios repetíveis (o mesmo conjunto nos dois bancos). */
function sorteio(semente: number) {
  let x = semente;
  return () => ((x = (x * 1103515245 + 12345) % 2147483648) / 2147483648);
}

interface Espec {
  id: string;
  empresaId: string;
  unidade: string;
  telefone: string;
  nome: string;
  modo: (typeof MODOS)[number];
  etapa: (typeof ETAPAS)[number];
  resp: 'bruno' | 'carla' | 'gina' | null;
  cliente?: Date;
  equipe?: Date;
  ia?: Date;
  em: Date;
  texto: string;
}

function gerar(n: number): Espec[] {
  const r = sorteio(42);
  const base = Date.UTC(2026, 9, 1);
  const pega = <T>(xs: readonly T[]) => xs[Math.floor(r() * xs.length)]!;
  const out: Espec[] = [];
  for (let i = 0; i < n; i++) {
    const em = new Date(base + i * 61_000);
    const cliente = r() < 0.85 ? new Date(em.getTime() - Math.floor(r() * 3) * 1000) : undefined;
    const quemResp = r();
    const equipe = quemResp < 0.35 ? new Date(em.getTime() - 1500) : quemResp < 0.5 ? new Date(em.getTime() + 500) : undefined;
    const ia = r() < 0.2 ? new Date(em.getTime() + (r() < 0.5 ? -2500 : 400)) : undefined;
    const rr = r();
    out.push({
      id: randomUUID(),
      empresaId: i % 97 === 5 ? 'outra' : 'imperio',
      unidade: pega(UNIDADES),
      telefone: `5571${String(900000000 + i)}`,
      nome: `Cliente ${i}`,
      modo: pega(MODOS),
      etapa: pega(ETAPAS),
      resp: rr < 0.15 ? 'bruno' : rr < 0.35 ? 'carla' : rr < 0.45 ? 'gina' : null,
      cliente,
      equipe,
      ia,
      em,
      texto: i % 53 === 7 ? `quero saber da escova marroquina ${i}` : `oi ${i}`,
    });
  }
  return out;
}

interface Pecas {
  nome: string;
  repo: Repositorio;
  contas: Contas;
  leituras: Leituras;
  pessoais: ConversasPessoais;
  tags: TagsTeste;
  postgres: boolean;
  pool?: import('pg').Pool;
}

/** Tags das conversas (o mesmo papel do d.gestao.tags): em memória ou na tabela conversa_tags. */
interface TagsTeste {
  marcar(conversaIds: string[], tagId: string): Promise<void>;
  dasConversas(ids?: string[]): Promise<Map<string, Array<{ id: string; nome: string; cor: string }>>>;
}

const ambientes: Array<{ nome: string; criar(): Promise<Pecas> }> = [
  {
    nome: 'memória',
    criar: async () => {
      const m = new Map<string, Set<string>>();
      const tags: TagsTeste = {
        marcar: async (ids, t) => { for (const id of ids) (m.get(id) ?? m.set(id, new Set()).get(id)!).add(t); },
        dasConversas: async (ids) => new Map((ids ?? [...m.keys()]).filter((id) => m.has(id)).map((id) => [id, [...m.get(id)!].map((t) => ({ id: t, nome: t.slice(0, 4), cor: '#106ebe' }))])),
      };
      return { nome: 'memória', repo: new RepositorioMemoria(), contas: new ContasMemoria(), leituras: new LeiturasMemoria(), pessoais: new ConversasPessoaisMemoria(), tags, postgres: false };
    },
  },
  ...(temPostgres
    ? [
        {
          nome: 'postgres',
          criar: async (): Promise<Pecas> => {
            const pool = await poolDeTeste();
            await pool.query('truncate sintonia.conversas_pessoais, sintonia.leituras, sintonia.marcadas_nao_lidas cascade');
            const tags: TagsTeste = {
              marcar: async (ids, t) => {
                await pool.query(`insert into sintonia.tags (id, empresa_id, nome, cor) values ($1, 'imperio', $2, '#106ebe') on conflict do nothing`, [t, `tag ${t.slice(0, 6)}`]);
                await pool.query('insert into sintonia.conversa_tags (conversa_id, tag_id) select unnest($1::uuid[]), $2 on conflict do nothing', [ids, t]);
              },
              dasConversas: async (ids) => {
                const { rows } = await pool.query<{ conversa_id: string; tag_id: string }>('select conversa_id, tag_id from sintonia.conversa_tags where ($1::uuid[] is null or conversa_id = any($1))', [ids ?? null]);
                const r = new Map<string, Array<{ id: string; nome: string; cor: string }>>();
                for (const x of rows) (r.get(x.conversa_id) ?? r.set(x.conversa_id, []).get(x.conversa_id)!).push({ id: x.tag_id, nome: x.tag_id.slice(0, 4), cor: '#106ebe' });
                return r;
              },
            };
            return { nome: 'postgres', repo: new RepositorioPostgres(pool), contas: new ContasPostgres(pool), leituras: new LeiturasPostgres(pool), pessoais: new ConversasPessoaisPostgres(pool), tags, postgres: true, pool };
          },
        },
      ]
    : []),
];

async function povoar(p: Pecas, specs: Espec[]): Promise<Map<string, Conversa>> {
  if (p.pool) {
    const pool = p.pool;
    const col = <K extends keyof Espec>(k: K) => specs.map((s) => s[k] ?? null);
    await pool.query(
      `insert into sintonia.conversas (id, empresa_id, unidade, canal_id, telefone, nome, modo, etapa, ultima_mensagem_cliente, ultima_mensagem_equipe, ultima_mensagem_ia, responsavel_id, responsavel_nome, criada_em, atualizada_em)
       select id, empresa_id, unidade, 'teste-' || unidade, telefone, nome, modo, etapa, cl, eq, ia, null, null, em, em
         from unnest($1::uuid[], $2::text[], $3::text[], $4::text[], $5::text[], $6::text[], $7::text[], $8::timestamptz[], $9::timestamptz[], $10::timestamptz[], $11::timestamptz[])
           as x(id, empresa_id, unidade, telefone, nome, modo, etapa, cl, eq, ia, em)`,
      [col('id'), col('empresaId'), col('unidade'), col('telefone'), col('nome'), col('modo'), col('etapa'), col('cliente'), col('equipe'), col('ia'), col('em')],
    );
    await pool.query(
      `insert into sintonia.mensagens (id, conversa_id, autor, texto, em) select gen_random_uuid(), id, 'cliente', texto, em from unnest($1::uuid[], $2::text[], $3::timestamptz[]) as x(id, texto, em)`,
      [col('id'), col('texto'), col('em')],
    );
  } else {
    for (const s of specs) {
      const { conversa } = await p.repo.buscarOuCriarConversa({ empresaId: s.empresaId, unidade: s.unidade, canalId: `teste-${s.unidade}`, telefone: s.telefone, nome: s.nome, agora: s.em });
      s.id = conversa.id;
      await p.repo.salvarConversa({ ...conversa, modo: s.modo, etapa: s.etapa, ultimaMensagemCliente: s.cliente, ultimaMensagemEquipe: s.equipe, ultimaMensagemIa: s.ia, atualizadaEm: s.em });
      await p.repo.adicionarMensagem({ conversaId: s.id, autor: 'cliente', texto: s.texto, em: s.em });
    }
  }
  return new Map((await p.repo.listarConversas({ incluirArquivadas: true })).map((c) => [c.id, c]));
}

/** Cenário completo: 3 pessoas, leituras, marcadas, arquivadas, tags, radar e origens. */
async function montar(p: Pecas, n = N) {
  const senhaHash = await gerarHash(SENHA);
  const gente = {
    bruno: await p.contas.criarUsuario({ empresaId: 'imperio', nome: 'Bruno', email: 'bruno@imperio.com', papel: 'admin', unidades: [], senhaHash }),
    carla: await p.contas.criarUsuario({ empresaId: 'imperio', nome: 'Carla', email: 'carla@imperio.com', papel: 'atendente', unidades: ['norte'], senhaHash }),
    gina: await p.contas.criarUsuario({ empresaId: 'imperio', nome: 'Gina', email: 'gina@imperio.com', papel: 'gerente', unidades: ['sumare'], senhaHash }),
  };
  const specs = gerar(n);
  const conversas = await povoar(p, specs);
  // Responsáveis (ids só existem depois de criar as pessoas).
  const porDono = new Map<string, string[]>();
  for (const s of specs) if (s.resp) (porDono.get(s.resp) ?? porDono.set(s.resp, []).get(s.resp)!).push(s.id);
  for (const [dono, ids] of porDono) {
    const u = gente[dono as keyof typeof gente];
    for (const id of ids) {
      const c = conversas.get(id)!;
      c.responsavelId = u.id;
      c.responsavelNome = u.nome;
      await p.repo.salvarConversa(c);
    }
  }
  const r = sorteio(7);
  const ids = specs.map((s) => s.id);
  // Leituras de cada pessoa: lida antes, lida depois, marcada como não lida; arquivadas (algumas a cliente escreveu depois).
  const lidas = new Map<string, Map<string, Date>>();
  const marcadas = new Map<string, Set<string>>();
  const arquivadas = new Map<string, Map<string, EstadoPessoal>>();
  for (const u of Object.values(gente)) {
    const l = new Map<string, Date>();
    const grupos = new Map<number, string[]>();
    for (const s of specs) {
      const x = r();
      if (x < 0.4 && s.cliente) (grupos.get(s.cliente.getTime() + (x < 0.2 ? 1 : -1)) ?? grupos.set(s.cliente.getTime() + (x < 0.2 ? 1 : -1), []).get(s.cliente.getTime() + (x < 0.2 ? 1 : -1))!).push(s.id);
    }
    for (const [t, gs] of grupos) { await p.leituras.marcar(u.id, gs, new Date(t)); for (const id of gs) l.set(id, new Date(t)); }
    const mk = ids.filter(() => r() < 0.03);
    await p.leituras.desmarcar(u.id, mk);
    for (const id of mk) l.delete(id);
    lidas.set(u.id, l);
    marcadas.set(u.id, new Set(mk));
    const arq = ids.filter(() => r() < 0.06);
    const quando = new Date(Date.UTC(2026, 9, 1) + Math.floor(n / 2) * 61_000);
    await p.pessoais.arquivar(u.id, 'imperio', arq, true, quando);
    arquivadas.set(u.id, new Map(arq.map((id) => [id, { arquivadaEm: quando, silenciadaAte: null, silenciadaSempre: false }])));
  }
  const tagA = randomUUID();
  const tagB = randomUUID();
  await p.tags.marcar(ids.filter((_, i) => i % 7 === 0), tagA);
  await p.tags.marcar(ids.filter((_, i) => i % 11 === 3), tagB);
  const radarIds = ids.filter((_, i) => i % 41 === 2);
  const selos: Record<string, SeloLeve> = {};
  ids.forEach((id, i) => {
    if (i % 5 === 0) selos[id] = { icone: 'meta_ads', canal: 'anuncio_meta', campanha: i % 10 === 0 ? 'Verão' : 'Escova' };
    else if (i % 5 === 1) selos[id] = { icone: 'whatsapp', canal: 'organico', canalId: i % 2 ? 'teste-norte' : 'teste-sumare' };
    else if (i % 5 === 2) selos[id] = { icone: 'desconhecido', canal: 'outro' };
  });
  // Como no banco de produção: estatísticas em dia (o Postgres faz sozinho; aqui, logo depois de povoar).
  if (p.pool) await p.pool.query('analyze sintonia.conversas, sintonia.mensagens, sintonia.leituras, sintonia.marcadas_nao_lidas, sintonia.conversas_pessoais, sintonia.conversa_tags');
  const sintonia = new Sintonia({ empresaId: 'imperio', repo: p.repo, numeros: [{ canalId: 'teste-norte', unidade: 'norte', canal: new CanalTeste() }], agente: { executar: async () => ({ texto: '', acoes: [], recusou: false }) } });
  const app = criarServidor({
    sintonia,
    repo: p.repo,
    auth: { contas: p.contas },
    leituras: p.leituras,
    pessoais: p.pessoais,
    gestao: { tags: p.tags as never },
    radarIds: async () => radarIds,
    selosTodos: async () => selos,
    ...(p.pool ? { listaConversas: new ListaConversasPostgres(p.pool) } : {}),
  });
  const cookies = new Map<string, string>();
  const entrar = async (u: Usuario) => {
    if (!cookies.has(u.email)) cookies.set(u.email, String((await app.inject({ method: 'POST', url: '/api/auth/entrar', payload: { email: u.email, senha: SENHA } })).headers['set-cookie']).split(';')[0]!);
    return cookies.get(u.email)!;
  };
  const get = async (u: Usuario, url: string) => app.inject({ method: 'GET', url, headers: { cookie: await entrar(u) } });
  return { app, gente, specs, conversas, lidas, marcadas, arquivadas, tagA, tagB, radarIds, selos, get, entrar };
}

type Cenario = Awaited<ReturnType<typeof montar>>;

// ------------------------------------------------------------------ gabarito (a regra da tela, sobre todas as conversas)
const t = (d?: Date | null) => (d ? d.getTime() : 0);
const esperando = (c: Conversa) => { const cl = t(c.ultimaMensagemCliente); return Boolean(cl) && cl > Math.max(t(c.ultimaMensagemEquipe), t(c.ultimaMensagemIa)); };
interface Q { f?: string; quem?: string; unidade?: string; etapa?: string; tag?: string; origem?: string; arquivo?: string; q?: string }

function gabarito(cen: Cenario, u: Usuario, q: Q) {
  const lida = cen.lidas.get(u.id)!;
  const marc = cen.marcadas.get(u.id)!;
  const arqs = cen.arquivadas.get(u.id)!;
  const naoLida = (c: Conversa) => marc.has(c.id) || (esperando(c) && (!lida.get(c.id) || t(c.ultimaMensagemCliente) > t(lida.get(c.id))));
  const arquivada = (c: Conversa) => estaArquivada(arqs.get(c.id), c.ultimaMensagemCliente);
  const todas = [...cen.conversas.values()].filter((c) => podeVer(u, c) && !c.arquivadaEm && !c.juntadaEm)
    .sort((a, b) => b.atualizadaEm.getTime() - a.atualizadaEm.getTime() || (a.id < b.id ? 1 : -1));
  const busca = (q.q ?? '').trim();
  const texto = busca.length >= 2 ? busca.toLowerCase() : '';
  const spec = new Map(cen.specs.map((s) => [s.id, s]));
  const origem = q.origem ? idsDaOrigem(q.origem, cen.selos) : {};
  const etapas = q.etapa ? new Set(q.etapa.split(',')) : null;
  const tags = new Map<string, string[]>();
  cen.specs.forEach((s, i) => tags.set(s.id, [...(i % 7 === 0 ? [cen.tagA] : []), ...(i % 11 === 3 ? [cen.tagB] : [])]));
  const lista = todas.filter((c) => {
    if (!busca && arquivada(c) !== (q.arquivo === '1')) return false;
    if (q.f === 'esperando' && !naoLida(c)) return false;
    if (q.f === 'aguardando' && !esperando(c)) return false;
    if (q.f === 'ia' && c.modo !== 'ia') return false;
    if (q.f === 'radar' && !cen.radarIds.includes(c.id)) return false;
    if (q.quem === 'minhas' && c.responsavelId !== u.id) return false;
    if (q.quem === 'sem' && c.responsavelId) return false;
    if (q.unidade && (c.unidade || 'sem_unidade') !== q.unidade) return false;
    if (etapas && !etapas.has(c.etapa)) return false;
    if (q.tag && !tags.get(c.id)!.includes(q.tag)) return false;
    if (origem.incluir && !origem.incluir.includes(c.id)) return false;
    if (origem.excluir && origem.excluir.includes(c.id)) return false;
    if (texto && !((c.nome ?? '').toLowerCase().includes(texto) || spec.get(c.id)!.texto.toLowerCase().includes(texto))) return false;
    return true;
  });
  // Contagens do painel e dos chips (desenharPainelFiltros, atualizar, conversa-extra.topoLista, contarRadar).
  const base = todas.filter((c) => Boolean(busca) || arquivada(c) === (q.arquivo === '1'));
  const contar = (xs: Conversa[], k: (c: Conversa) => string[]) => { const m: Record<string, number> = {}; for (const c of xs) for (const x of k(c)) m[x] = (m[x] ?? 0) + 1; return m; };
  const unidades: Record<string, number> = {};
  for (const c of todas) unidades[c.unidade || 'sem_unidade'] ??= 0;
  Object.assign(unidades, contar(base, (c) => [c.unidade || 'sem_unidade']));
  return {
    ids: lista.map((c) => c.id),
    contagens: {
      naoLidas: todas.filter((c) => naoLida(c) && !arquivada(c)).length,
      arquivadas: { total: todas.filter(arquivada).length, naoLidas: todas.filter((c) => arquivada(c) && naoLida(c)).length },
      base: base.length,
      minhas: base.filter((c) => c.responsavelId === u.id).length,
      semAtendente: base.filter((c) => !c.responsavelId).length,
      ia: base.filter((c) => c.modo === 'ia').length,
      etapas: contar(base, (c) => [c.etapa]),
      unidades,
      tags: contar(base, (c) => tags.get(c.id)!),
      calores: {}, // nota-lead: nenhuma conversa com nota neste cenário
      origens: contar(base, (c) => chavesOrigem(cen.selos[c.id])),
      radar: Object.fromEntries(todas.filter((c) => cen.radarIds.includes(c.id)).map((c) => [c.id, c.unidade || 'sem_unidade'])),
      arquivo: q.arquivo === '1',
      busca: Boolean(busca),
    },
  };
}

const qs = (q: Q) => Object.entries(q).filter(([, v]) => v !== undefined).map(([k, v]) => `${k}=${encodeURIComponent(v!)}`).join('&');

/** Todas as páginas da rota, seguindo o cursor do cabeçalho. */
async function todasAsPaginas(cen: Cenario, u: Usuario, q: Q, limite = 500) {
  const ids: string[] = [];
  let antes = '';
  let total = -1;
  let paginas = 0;
  for (;;) {
    const r = await cen.get(u, `/api/conversas?${qs({ f: 'todas', ...q })}&limite=${limite}${antes ? `&antes=${antes}` : ''}`);
    expect(r.statusCode, r.body).toBe(200);
    ids.push(...(r.json() as Array<{ id: string }>).map((c) => c.id));
    total = Number(r.headers['x-sintonia-total']);
    paginas++;
    antes = String(r.headers['x-sintonia-proximo'] ?? '');
    if (!antes) break;
  }
  return { ids, total, paginas };
}

const FILTROS: Q[] = [
  {},
  { f: 'esperando' },
  { f: 'aguardando' },
  { f: 'ia' },
  { f: 'radar' },
  { quem: 'minhas' },
  { quem: 'sem' },
  { unidade: 'norte' },
  { unidade: 'sem_unidade' },
  { etapa: 'entrada,agendada' },
  { origem: 'icone:whatsapp' },
  { origem: 'icone:whatsapp@teste-norte' },
  { origem: 'canal:anuncio_meta' },
  { origem: 'campanha:Verão' },
  { origem: 'sem' },
  { arquivo: '1' },
  { q: 'marroquina' },
  { q: 'Cliente 12' },
  { q: 'x' },
  { f: 'esperando', unidade: 'sumare', etapa: 'em_conversa,reagendar,perdida' },
  { f: 'aguardando', quem: 'sem', origem: 'canal:anuncio_meta' },
  { f: 'ia', arquivo: '1' },
  { f: 'esperando', q: 'marroquina' },
];

describe.each(ambientes)('Filtros da lista de Conversas no servidor ($nome)', (amb) => {
  it(`${N} conversas: cada filtro devolve exatamente o que a tela mostraria (todas as páginas), para cada pessoa`, async () => {
    const p = await amb.criar();
    const cen = await montar(p);
    const pessoas = Object.values(cen.gente);
    for (const u of pessoas) {
      for (const q of [...FILTROS, { tag: cen.tagA }, { tag: cen.tagB, f: 'esperando' }]) {
        const esperado = gabarito(cen, u, q);
        const r = await todasAsPaginas(cen, u, q);
        expect({ u: u.nome, q, n: r.ids.length }).toEqual({ u: u.nome, q, n: esperado.ids.length });
        expect(r.ids).toEqual(esperado.ids);
        expect(r.total).toBe(esperado.ids.length);
      }
    }
    // Ninguém vê conversa de outra empresa nem de fora do seu escopo (Carla: só norte e sem unidade, dela ou sem dona).
    const carla = (await todasAsPaginas(cen, cen.gente.carla, {})).ids.map((id) => cen.conversas.get(id)!);
    expect(carla.length).toBeGreaterThan(0);
    expect(carla.every((c) => c.empresaId === 'imperio' && ['norte', ''].includes(c.unidade) && (!c.responsavelId || c.responsavelId === cen.gente.carla.id))).toBe(true);
  }, 300_000);

  it('contagens (Não lidas, Arquivadas, painel, Radar) iguais às da tela, calculadas sobre todas as conversas', async () => {
    const p = await amb.criar();
    const cen = await montar(p, Math.min(N, 1500));
    for (const u of Object.values(cen.gente)) {
      for (const q of [{}, { arquivo: '1' }, { q: 'marroquina' }, { q: 'x' }] as Q[]) {
        const esperado = gabarito(cen, u, q).contagens;
        const r = await cen.get(u, `/api/conversas?contagens=2&${qs(q)}`);
        expect(JSON.parse(decodeURIComponent(String(r.headers['x-sintonia-contagens'])))).toEqual(esperado);
        // Sem o painel aberto (contagens=1): os mesmos números, menos os de origem (mais leve a cada 4 s).
        const { origens: _o, ...semOrigem } = esperado;
        const r1 = await cen.get(u, `/api/conversas?contagens=1&${qs(q)}`);
        expect(JSON.parse(decodeURIComponent(String(r1.headers['x-sintonia-contagens'])))).toEqual(semOrigem);
      }
    }
    // Sem pedir, não vem (o app pede uma vez por atualização).
    expect((await cen.get(cen.gente.bruno, '/api/conversas?f=ia')).headers['x-sintonia-contagens']).toBeUndefined();
  }, 120_000);

  it('tempo real: mensagem nova chegando aparece no topo do filtro "Não lidas" e muda o número (ETag muda)', async () => {
    const p = await amb.criar();
    const cen = await montar(p, 600);
    const u = cen.gente.bruno;
    const url = '/api/conversas?f=esperando&unidade=norte&contagens=1&limite=50';
    const r1 = await cen.get(u, url);
    const antes = JSON.parse(decodeURIComponent(String(r1.headers['x-sintonia-contagens'])));
    // Sem novidade: 304.
    expect((await cen.app.inject({ url, headers: { cookie: await cen.entrar(u), 'if-none-match': String(r1.headers.etag) } })).statusCode).toBe(304);
    // Uma conversa antiga, lida e respondida, de uma cliente da unidade norte, recebe mensagem nova.
    const alvo = [...cen.conversas.values()].filter((c) => c.empresaId === 'imperio' && c.unidade === 'norte' && !gabarito(cen, u, { f: 'esperando' }).ids.includes(c.id) && !cen.arquivadas.get(u.id)!.has(c.id)).at(-1)!;
    const agora = new Date(Date.UTC(2026, 11, 1));
    const c = (await p.repo.buscarConversa(alvo.id))!;
    await p.repo.salvarConversa({ ...c, ultimaMensagemCliente: agora, atualizadaEm: agora });
    await p.repo.adicionarMensagem({ conversaId: c.id, autor: 'cliente', texto: 'oi, ainda tem horário?', em: agora });
    const r2 = await cen.app.inject({ url, headers: { cookie: await cen.entrar(u), 'if-none-match': String(r1.headers.etag) } });
    expect(r2.statusCode).toBe(200);
    expect(r2.json()[0].id).toBe(alvo.id);
    expect(r2.json()[0].ultima.texto).toBe('oi, ainda tem horário?');
    const depois = JSON.parse(decodeURIComponent(String(r2.headers['x-sintonia-contagens'])));
    expect(depois.naoLidas).toBe(antes.naoLidas + 1);
    // Abriu a conversa (lida): sai do filtro.
    await p.leituras.marcar(u.id, [alvo.id], new Date(agora.getTime() + 1000));
    const r3 = await cen.get(u, url);
    expect(r3.json().some((x: { id: string }) => x.id === alvo.id)).toBe(false);
  }, 120_000);

  it(`tempo da rota com ${N} conversas, com e sem filtro`, async () => {
    const p = await amb.criar();
    const cen = await montar(p);
    const u = cen.gente.bruno;
    const medir = async (url: string, vezes = 15) => {
      await cen.get(u, url);
      const ts: number[] = [];
      for (let i = 0; i < vezes; i++) { const t0 = performance.now(); const r = await cen.get(u, url); ts.push(performance.now() - t0); expect(r.statusCode).toBe(200); }
      ts.sort((a, b) => a - b);
      return Math.round(ts[Math.floor(ts.length / 2)]!);
    };
    const tempos = {
      'sem filtro (como antes)': await medir('/api/conversas'),
      'sem filtro + contagens (o pedido do app a cada 4 s)': await medir('/api/conversas?contagens=1'),
      'sem filtro + contagens com origem (painel aberto)': await medir('/api/conversas?contagens=2'),
      'Não lidas': await medir('/api/conversas?f=esperando'),
      'Esperando + unidade + etapa': await medir('/api/conversas?f=aguardando&unidade=norte&etapa=entrada,em_conversa'),
      'IA atendendo': await medir('/api/conversas?f=ia'),
      'Origem (campanha)': await medir(`/api/conversas?f=todas&origem=${encodeURIComponent('campanha:Verão')}`),
      'Pesquisa no texto': await medir('/api/conversas?f=todas&q=marroquina'),
      'Arquivadas + contagens': await medir('/api/conversas?f=todas&arquivo=1&contagens=1'),
    };
    console.log(`[filtros-servidor] ${amb.nome}, ${N} conversas, mediana em ms:`, tempos);
    for (const ms of Object.values(tempos)) expect(ms).toBeLessThan(3000);
  }, 300_000);
});
