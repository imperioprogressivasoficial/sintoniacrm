import type pg from 'pg';
import type { EscopoVisao } from '../auth/acesso.js';
import { noEscopo } from '../auth/acesso.js';
import type { Conversa } from '../domain.js';
import { COLUNAS_CONVERSA, paraConversa, type LinhaConversa } from '../store/postgres.js';
import { digitosBusca, type Repositorio } from '../store/repositorio.js';
import type { Leituras } from '../app/leituras.js';
import { estaArquivada, type ConversasPessoais } from './pessoal.js';
import { SQL_TEM_EXTRA_NA_ETAPA } from '../negocios/negocios.js';

/**
 * filtros-servidor (dono 30/11, Fase 2): os filtros da lista de Conversas rodam no servidor.
 *
 * Antes, o aparelho filtrava só as conversas já carregadas (até ~3.000): com mais clientes, "Não lidas", "Esperando",
 * unidade, etapa, etiqueta etc. não mostravam as conversas que ainda não tinham descido, e o celular ficava pesado.
 * Agora a rota GET /api/conversas recebe os filtros (?f=, quem, unidade, etapa, tag, origem, arquivo, q) e devolve a
 * página já filtrada (com cursor para a rolagem infinita) e o total; com ?contagens=1 devolve os números dos chips e do
 * painel de filtros (ex.: "Não lidas 6"), contados no banco.
 *
 * As regras são as mesmas que a tela usava (public/app.html):
 * - esperando  = a cliente escreveu depois da última resposta da equipe e da IA;
 * - não lida   = marcada à mão como não lida, ou esperando e a cliente escreveu depois que ESTA pessoa leu;
 * - arquivada  = arquivada por esta pessoa e a cliente não escreveu depois (conversa-extra); fora do "arquivo" some,
 *                no arquivo só elas, e pesquisando aparece tudo (como no WhatsApp);
 * - unidade    = '' é "Sem unidade" (chave 'sem_unidade' na tela);
 * - origem     = o selo do primeiro toque (src/rastreio), na mesma forma do filtro da tela ('icone:x', 'icone:x@canal',
 *                'canal:x', 'campanha:x', 'sem').
 * Quem vê o quê: sempre o escopo de quem pede (escopoDe = podeVer) e a empresa dela.
 * Duas versões com o mesmo contrato: Postgres (SQL, índices da migração 799) e memória (testes e uso local).
 */

export const CHIPS = ['todas', 'esperando', 'aguardando', 'ia', 'radar'] as const;
export type ChipLista = (typeof CHIPS)[number];

export interface FiltroLista {
  /** Chip do topo: Todas, Não lidas ('esperando'), Esperando ('aguardando'), IA atendendo ('ia'), Radar. */
  chip?: ChipLista;
  /** Quem atende: só as minhas ou só as sem atendente. */
  quem?: 'minhas' | 'sem' | 'ia'; // dono 02/12: "IA atendendo"
  /** Chave da unidade ('sem_unidade' = conversas sem unidade). */
  unidade?: string;
  etapas?: string[];
  tagId?: string;
  origem?: string;
  /** Arquivadas por esta pessoa (a pasta "Arquivadas"). */
  arquivo?: boolean;
  /** Texto da pesquisa. Com 1 letra só muda a regra do arquivo (a tela filtra); com 2+ filtra por nome, telefone ou mensagem. */
  busca?: string;
  /** nota-lead: calor dado pela IA (quente, morno, frio); várias = qualquer uma delas. */
  calores?: string[];
}

/** O que o servidor sabe da origem de cada conversa (o selo de src/rastreio). */
export interface SeloLeve {
  icone?: string;
  canal?: string;
  campanha?: string;
  canalId?: string;
}

export interface ContextoLista {
  escopo: EscopoVisao;
  /** Quem pede (lidas, marcadas e arquivadas são por pessoa). Sem login: ninguém. */
  usuarioId?: string;
  /** Conversas no radar da empresa. */
  radarIds?: string[];
  /** Selo de origem por conversa (para o filtro e as contagens de Origem). */
  selos?: Record<string, SeloLeve>;
  /**
   * dono 02/12: com a Serena pausada, "IA atendendo" são só as conversas com a Serena ligada só para elas
   * (ligada durante esta pausa). `desde` = início da pausa (null = sem data). Ausente = Serena ligada.
   */
  soAqui?: { desde: Date | null };
}

/** dono 02/12: a IA está atendendo esta conversa agora? (com pausa, só "Serena só aqui"). */
export function iaAtendendo(c: Pick<Conversa, 'modo' | 'iaLiberada'>, ctx: Pick<ContextoLista, 'soAqui'>): boolean {
  if (c.modo !== 'ia') return false;
  if (!ctx.soAqui) return true;
  if (!c.iaLiberada) return false;
  const em = c.iaLiberada.em instanceof Date ? c.iaLiberada.em.getTime() : NaN;
  return !Number.isNaN(em) && (!ctx.soAqui.desde || em >= ctx.soAqui.desde.getTime());
}

export interface PaginaFiltrada {
  conversas: Conversa[];
  proximo: { em: Date; id: string } | null;
  /** Quantas conversas passam no filtro (todas as páginas). */
  total: number;
}

export interface ContagensLista {
  /** Não lidas fora do arquivo (o número do chip "Não lidas", do menu e da aba). */
  naoLidas: number;
  /** A linha "Arquivadas (N)" do topo da lista. */
  arquivadas: { total: number; naoLidas: number };
  /** Painel de filtros: a base é a lista sem filtro (fora do arquivo, ou só o arquivo; pesquisando, tudo). */
  base: number;
  minhas: number;
  /** dono 02/12: conversas com a IA atendendo. */
  ia: number;
  semAtendente: number;
  etapas: Record<string, number>;
  /** Por chave de unidade (inclui as unidades que só existem no arquivo, com 0). */
  unidades: Record<string, number>;
  tags: Record<string, number>;
  /** nota-lead: por calor (quente, morno, frio). */
  calores: Record<string, number>;
  /**
   * Pelo valor do filtro de origem da tela ('icone:x', 'icone:x@canal', 'canal:x', 'campanha:x', 'sem'). Só quando pedido
   * (painel de filtros aberto): contar origem custa mais (o selo de cada conversa vai junto para o banco).
   */
  origens?: Record<string, number>;
  /** Conversas no radar que a pessoa vê → chave da unidade (o número vermelho do chip respeita a unidade escolhida). */
  radar: Record<string, string>;
  /** Para qual modo da tela estas contagens valem. */
  arquivo: boolean;
  busca: boolean;
}

export interface ListaConversas {
  pagina(f: FiltroLista, ctx: ContextoLista, limite: number, antes?: { em: Date; id: string }): Promise<PaginaFiltrada>;
  contagens(f: PedidoContagens, ctx: ContextoLista): Promise<ContagensLista>;
}

export type PedidoContagens = Pick<FiltroLista, 'arquivo' | 'busca'> & { /** Contar também por origem (painel aberto). */ origens?: boolean };

// ------------------------------------------------------------------ regras comuns

export const SEM_UNIDADE_CHAVE = 'sem_unidade';
export const chaveUnidade = (unidade: string | null | undefined) => unidade || SEM_UNIDADE_CHAVE;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ms = (d: Date | string | null | undefined) => (d ? new Date(d).getTime() : 0);

/** A cliente espera resposta (escreveu depois da última resposta da equipe e da IA). */
export const esperandoResposta = (c: Pick<Conversa, 'ultimaMensagemCliente' | 'ultimaMensagemEquipe' | 'ultimaMensagemIa'>): boolean => {
  const cl = ms(c.ultimaMensagemCliente);
  return Boolean(cl) && cl > Math.max(ms(c.ultimaMensagemEquipe), ms(c.ultimaMensagemIa));
};
/** Não lida para esta pessoa. */
export const naoLidaPara = (c: Pick<Conversa, 'ultimaMensagemCliente' | 'ultimaMensagemEquipe' | 'ultimaMensagemIa'>, lidaAte: Date | undefined, marcada: boolean): boolean =>
  marcada || (esperandoResposta(c) && (!lidaAte || ms(c.ultimaMensagemCliente) > lidaAte.getTime()));

/** Chaves do filtro de origem em que esta conversa conta (o mesmo `passa` de public/telas/rastreio.js). */
export function chavesOrigem(s: SeloLeve | undefined): string[] {
  const ic = s?.icone || 'desconhecido';
  if (!s || ic === 'desconhecido') return ['sem', `icone:${ic}`];
  const ks = [`icone:${ic}`];
  if (s.canalId) ks.push(`icone:${ic}@${s.canalId}`);
  if (s.canal) ks.push(`canal:${s.canal}`);
  if (s.campanha) ks.push(`campanha:${s.campanha}`);
  return ks;
}

/** Filtro de origem → conversas que entram (incluir) ou que ficam de fora (excluir). */
export function idsDaOrigem(origem: string, selos: Record<string, SeloLeve> = {}): { incluir?: string[]; excluir?: string[] } {
  const conhecidas = () => Object.entries(selos).filter(([, s]) => (s.icone || 'desconhecido') !== 'desconhecido').map(([id]) => id);
  if (origem === 'sem' || origem === 'icone:desconhecido') return { excluir: conhecidas() };
  const [tipo, ...resto] = origem.split(':');
  const v = resto.join(':');
  const passa = (s: SeloLeve): boolean => {
    if (tipo === 'icone') {
      const [ic, canal] = v.split('@');
      return (s.icone || 'desconhecido') === ic && (!canal || s.canalId === canal);
    }
    if (tipo === 'canal') return s.canal === v;
    if (tipo === 'campanha') return s.campanha === v;
    return false;
  };
  return { incluir: Object.entries(selos).filter(([, s]) => passa(s)).map(([id]) => id) };
}

const temBusca = (f: Pick<FiltroLista, 'busca'>) => Boolean(f.busca && f.busca.trim());
const buscaTexto = (f: Pick<FiltroLista, 'busca'>) => {
  const b = f.busca?.trim() ?? '';
  return b.length >= 2 ? b : '';
};

// ------------------------------------------------------------------ memória

interface TagsDasConversas {
  dasConversas(ids?: string[]): Promise<Map<string, Array<{ id: string }>>>;
}
/** nota-lead: calor de cada conversa (src/nota-lead). */
type CaloresDasConversas = (ids: string[]) => Promise<Map<string, string>>;

/** Versão em memória (testes e uso local): as mesmas regras, em JavaScript, sobre o repositório. */
export class ListaConversasMemoria implements ListaConversas {
  constructor(
    private readonly o: {
      repo: Repositorio;
      leituras?: Leituras;
      pessoais?: ConversasPessoais;
      tags?: TagsDasConversas;
      calores?: CaloresDasConversas;
      /** varios-negocios: etapas (chaves do sistema) dos negócios extras de cada conversa, com vários negócios ligado. */
      etapasExtras?: () => Promise<Map<string, string[]>>;
    },
  ) {}

  private async linhas(ctx: ContextoLista) {
    const conversas = (await this.o.repo.listarConversas({ escopo: ctx.escopo })).filter((c) => !c.juntadaEm && !c.arquivadaEm && noEscopo(ctx.escopo, c));
    const u = ctx.usuarioId;
    const lidas = u && this.o.leituras ? await this.o.leituras.doUsuario(u) : new Map<string, Date>();
    const marcadas = u && this.o.leituras ? await this.o.leituras.marcadasNaoLidas(u) : new Set<string>();
    const pessoais = u && this.o.pessoais ? await this.o.pessoais.doUsuario(u) : new Map();
    return conversas.map((c) => ({
      c,
      naoLida: naoLidaPara(c, lidas.get(c.id), marcadas.has(c.id)),
      arquivada: estaArquivada(pessoais.get(c.id), c.ultimaMensagemCliente),
    }));
  }

  async pagina(f: FiltroLista, ctx: ContextoLista, limite: number, antes?: { em: Date; id: string }): Promise<PaginaFiltrada> {
    const linhas = await this.linhas(ctx);
    const texto = buscaTexto(f);
    const achadas = texto ? new Set((await this.o.repo.paginaConversas({ escopo: ctx.escopo, busca: texto, limite: 1_000_000 })).conversas.map((c) => c.id)) : null;
    const comTag = f.tagId && this.o.tags ? await this.o.tags.dasConversas(linhas.map((l) => l.c.id)) : null;
    const radar = new Set(ctx.radarIds ?? []);
    const origem = f.origem ? idsDaOrigem(f.origem, ctx.selos) : {};
    const incluir = origem.incluir ? new Set(origem.incluir) : null;
    const excluir = origem.excluir ? new Set(origem.excluir) : null;
    const etapas = f.etapas?.length ? new Set(f.etapas) : null;
    const extras = etapas && this.o.etapasExtras ? await this.o.etapasExtras() : new Map<string, string[]>();
    const calores = f.calores?.length ? new Set(f.calores) : null;
    const calorDe = calores ? await (this.o.calores?.(linhas.map((l) => l.c.id)) ?? Promise.resolve(new Map<string, string>())) : null;
    const passa = ({ c, naoLida, arquivada }: (typeof linhas)[number]) => {
      if (!temBusca(f) && arquivada !== Boolean(f.arquivo)) return false;
      if (f.chip === 'esperando' && !naoLida) return false;
      if (f.chip === 'aguardando' && !esperandoResposta(c)) return false;
      if (f.chip === 'ia' && !iaAtendendo(c, ctx)) return false;
      if (f.chip === 'radar' && !radar.has(c.id)) return false;
      if (f.quem === 'minhas' && (!ctx.usuarioId || c.responsavelId !== ctx.usuarioId)) return false;
      if (f.quem === 'sem' && c.responsavelId) return false;
      if (f.quem === 'ia' && !iaAtendendo(c, ctx)) return false;
      if (f.unidade && chaveUnidade(c.unidade) !== f.unidade) return false;
      if (etapas && !etapas.has(c.etapa) && !(extras.get(c.id) ?? []).some((k) => etapas.has(k))) return false; // varios-negocios
      if (calores && !calores.has(calorDe?.get(c.id) ?? '')) return false;
      if (f.tagId && !(comTag?.get(c.id) ?? []).some((t) => t.id === f.tagId)) return false;
      if (incluir && !incluir.has(c.id)) return false;
      if (excluir && excluir.has(c.id)) return false;
      if (achadas && !achadas.has(c.id)) return false;
      return true;
    };
    const todas = linhas.filter(passa).map((l) => l.c);
    const depois = antes ? todas.filter((c) => c.atualizadaEm.getTime() < antes.em.getTime() || (c.atualizadaEm.getTime() === antes.em.getTime() && c.id < antes.id)) : todas;
    const pagina = depois.slice(0, limite);
    const ultima = pagina.at(-1);
    return { conversas: pagina, proximo: depois.length > limite && ultima ? { em: ultima.atualizadaEm, id: ultima.id } : null, total: todas.length };
  }

  async contagens(f: PedidoContagens, ctx: ContextoLista): Promise<ContagensLista> {
    const linhas = await this.linhas(ctx);
    const tags = this.o.tags ? await this.o.tags.dasConversas(linhas.map((l) => l.c.id)) : new Map<string, Array<{ id: string }>>();
    const radar = new Set(ctx.radarIds ?? []);
    const extras = this.o.etapasExtras ? await this.o.etapasExtras() : new Map<string, string[]>();
    const origens: Record<string, number> | undefined = f.origens ? {} : undefined;
    const calorDe = this.o.calores ? await this.o.calores(linhas.map((l) => l.c.id)) : new Map<string, string>();
    const r: ContagensLista = { naoLidas: 0, arquivadas: { total: 0, naoLidas: 0 }, base: 0, minhas: 0, semAtendente: 0, ia: 0, etapas: {}, unidades: {}, tags: {}, calores: {}, ...(origens ? { origens } : {}), radar: {}, arquivo: Boolean(f.arquivo), busca: temBusca(f) };
    const mais = (m: Record<string, number>, k: string) => void (m[k] = (m[k] ?? 0) + 1);
    for (const { c, naoLida, arquivada } of linhas) {
      if (naoLida && !arquivada) r.naoLidas++;
      if (arquivada) {
        r.arquivadas.total++;
        if (naoLida) r.arquivadas.naoLidas++;
      }
      const un = chaveUnidade(c.unidade);
      r.unidades[un] ??= 0;
      if (radar.has(c.id)) r.radar[c.id] = un;
      if (!r.busca && arquivada !== r.arquivo) continue;
      r.base++;
      if (ctx.usuarioId && c.responsavelId === ctx.usuarioId) r.minhas++;
      if (!c.responsavelId) r.semAtendente++;
      if (iaAtendendo(c, ctx)) r.ia++;
      mais(r.etapas, c.etapa);
      for (const k of new Set(extras.get(c.id) ?? [])) if (k !== c.etapa) mais(r.etapas, k); // varios-negocios: conta em cada etapa com negócio
      mais(r.unidades, un);
      for (const t of tags.get(c.id) ?? []) mais(r.tags, t.id);
      const calor = calorDe.get(c.id);
      if (calor) mais(r.calores, calor);
      if (origens) for (const k of chavesOrigem(ctx.selos?.[c.id])) mais(origens, k);
    }
    return r;
  }
}

// ------------------------------------------------------------------ Postgres

/** SQL das regras (mesmas de cima). */
const ESPERANDO = `coalesce(c.ultima_mensagem_cliente > greatest(coalesce(c.ultima_mensagem_equipe, '-infinity'::timestamptz), coalesce(c.ultima_mensagem_ia, '-infinity'::timestamptz)), false)`;
/**
 * O que é por pessoa (lida, marcada, arquivada) entra como busca pela chave (usuario_id, conversa_id) de cada linha, e
 * não como junção: o custo fica previsível (uma consulta ao índice por conversa olhada) mesmo quando as estatísticas do
 * banco estão velhas (uma junção mal estimada chegou a 130 ms no teste; assim fica em poucos ms).
 */
const porPessoa = (u: string) => ({
  NAO_LIDA: `(exists (select 1 from sintonia.marcadas_nao_lidas mn where mn.usuario_id = ${u} and mn.conversa_id = c.id)
      or (${ESPERANDO} and coalesce(c.ultima_mensagem_cliente > (select l.lida_ate from sintonia.leituras l where l.usuario_id = ${u} and l.conversa_id = c.id), true)))`,
  ARQUIVADA: `exists (select 1 from sintonia.conversas_pessoais p where p.usuario_id = ${u} and p.conversa_id = c.id
      and p.arquivada_em is not null and not coalesce(c.ultima_mensagem_cliente > p.arquivada_em, false))`,
});

class Params {
  readonly v: unknown[] = [];
  p(x: unknown, tipo = ''): string {
    this.v.push(x);
    return `$${this.v.length}${tipo}`;
  }
}

/** Conversas de quem pede (escopo e empresa), sem as juntadas e as arquivadas pela empresa; regras por pessoa. */
function deOnde(ctx: ContextoLista, ps: Params) {
  // Quem pede vira parâmetro só se alguma regra usar (parâmetro sem uso não tem tipo para o Postgres).
  let ref = '';
  const u = () => (ref ||= ps.p(ctx.usuarioId && UUID.test(ctx.usuarioId) ? ctx.usuarioId : null, '::uuid'));
  const onde = ['c.arquivada_em is null', 'c.juntada_em is null'];
  const e = ctx.escopo;
  if (e.empresaId) onde.push(`c.empresa_id = ${ps.p(e.empresaId)}`);
  // Uma unidade só: "=" deixa o Postgres usar o índice conversas_unidade_recentes (631).
  if (e.unidades) onde.push(e.unidades.length === 1 ? `c.unidade = ${ps.p(e.unidades[0])}` : `c.unidade = any(${ps.p(e.unidades, '::text[]')})`);
  if (e.donaOuSemDona) onde.push(`(c.responsavel_id is null or c.responsavel_id = ${ps.p(e.donaOuSemDona, '::uuid')})`);
  return { de: 'sintonia.conversas c', onde, u, naoLida: () => porPessoa(u()).NAO_LIDA, arquivada: () => porPessoa(u()).ARQUIVADA };
}

/** dono 02/12: "IA atendendo" em SQL (com pausa, só a Serena ligada só para a conversa durante esta pausa). */
function sqlIaAtendendo(t: string, ctx: Pick<ContextoLista, 'soAqui'>, ps: Params): string {
  if (!ctx.soAqui) return `${t}.modo = 'ia'`;
  const desde = ctx.soAqui.desde ? ` and (${t}.ia_liberada->>'em')::timestamptz >= ${ps.p(ctx.soAqui.desde.toISOString(), '::timestamptz')}` : '';
  return `(${t}.modo = 'ia' and ${t}.ia_liberada is not null and ${t}.ia_liberada ? 'em'${desde})`;
}

function condicoes(f: FiltroLista, ctx: ContextoLista, ps: Params, { naoLida, arquivada, u }: ReturnType<typeof deOnde>): string[] {
  const w: string[] = [];
  if (!temBusca(f)) w.push(f.arquivo ? arquivada() : `not ${arquivada()}`);
  if (f.chip === 'esperando') w.push(naoLida());
  if (f.chip === 'aguardando') w.push(ESPERANDO);
  if (f.chip === 'ia') w.push(sqlIaAtendendo('c', ctx, ps));
  if (f.chip === 'radar') w.push(`c.id = any(${ps.p((ctx.radarIds ?? []).filter((id) => UUID.test(id)), '::uuid[]')})`);
  if (f.quem === 'minhas') w.push(`c.responsavel_id = ${u()}`);
  if (f.quem === 'sem') w.push('c.responsavel_id is null');
  if (f.quem === 'ia') w.push(sqlIaAtendendo('c', ctx, ps));
  if (f.unidade) w.push(f.unidade === SEM_UNIDADE_CHAVE ? `coalesce(c.unidade, '') = ''` : `c.unidade = ${ps.p(f.unidade)}`);
  if (f.etapas?.length) {
    // varios-negocios: também quem tem um negócio extra numa dessas etapas (com vários negócios ligado).
    const p = ps.p(f.etapas, '::text[]');
    w.push(`(c.etapa = any(${p}) or ${SQL_TEM_EXTRA_NA_ETAPA(p)})`);
  }
  /* nota-lead: calor da nota (tabela notas_lead, migração 801) */
  if (f.calores?.length) w.push(`exists (select 1 from sintonia.notas_lead nl where nl.conversa_id = c.id and nl.calor = any(${ps.p(f.calores, '::text[]')}))`);
  if (f.tagId) w.push(UUID.test(f.tagId) ? `exists (select 1 from sintonia.conversa_tags ct where ct.conversa_id = c.id and ct.tag_id = ${ps.p(f.tagId, '::uuid')})` : 'false');
  if (f.origem) {
    const o = idsDaOrigem(f.origem, ctx.selos);
    if (o.incluir) w.push(`c.id = any(${ps.p(o.incluir.filter((id) => UUID.test(id)), '::uuid[]')})`);
    if (o.excluir?.length) w.push(`not (c.id = any(${ps.p(o.excluir.filter((id) => UUID.test(id)), '::uuid[]')}))`);
  }
  const texto = buscaTexto(f);
  if (texto) {
    // A mesma busca da lista (trigramas em nome, telefone e mensagens.texto, migração 550); "%" e "_" são letras.
    const padrao = ps.p(`%${texto.replace(/[\\%_]/g, (x) => `\\${x}`)}%`);
    const digitos = digitosBusca(texto);
    w.push(`(c.nome ilike ${padrao}${digitos ? ` or c.telefone like ${ps.p(`%${digitos}%`)}` : ''} or c.id in (select m.conversa_id from sintonia.mensagens m where m.texto ilike ${padrao}))`);
  }
  return w;
}

/** Versão do banco: tudo em SQL, com o escopo de quem pede. */
export class ListaConversasPostgres implements ListaConversas {
  constructor(private readonly pool: pg.Pool) {}

  /**
   * Contar olha todas as conversas da pessoa: a estimativa de custo passa do limite em que o Postgres "compila" a consulta
   * (JIT), o que custa ~40 ms a cada pedido e não ganha nada com alguns milhares de linhas. Aqui roda sem JIT (só nesta
   * transação de leitura).
   */
  private async semJit<T extends pg.QueryResultRow>(sql: string, v: unknown[]): Promise<pg.QueryResult<T>> {
    const c = await this.pool.connect();
    try {
      await c.query('begin read only');
      await c.query('set local jit = off');
      const r = await c.query<T>(sql, v);
      await c.query('commit');
      return r;
    } catch (e) {
      await c.query('rollback').catch(() => {});
      throw e;
    } finally {
      c.release();
    }
  }

  async pagina(f: FiltroLista, ctx: ContextoLista, limite: number, antes?: { em: Date; id: string }): Promise<PaginaFiltrada> {
    const ps = new Params();
    const sq = deOnde(ctx, ps);
    const { de, onde } = sq;
    const w = [...onde, ...condicoes(f, ctx, ps, sq)];
    const contar = this.semJit<{ n: number }>(`select count(*)::int as n from ${de} where ${w.join(' and ')}`, ps.v.slice());
    const pp = new Params();
    pp.v.push(...ps.v);
    const wp = [...w];
    if (antes && UUID.test(antes.id)) wp.push(`(c.atualizada_em, c.id) < (${pp.p(antes.em, '::timestamptz')}, ${pp.p(antes.id, '::uuid')})`);
    // As ids da página (rápido, pelo índice da lista) e depois as linhas completas, na mesma ordem.
    const linhas = this.semJit<LinhaConversa>(
      `with sel as (select c.id from ${de} where ${wp.join(' and ')} order by c.atualizada_em desc, c.id desc limit ${pp.p(limite + 1, '::int')})
       select ${COLUNAS_CONVERSA.split(',').map((x) => `x.${x.trim()}`).join(', ')} from sintonia.conversas x join sel on sel.id = x.id
        order by x.atualizada_em desc, x.id desc`,
      pp.v,
    );
    const [t, r] = await Promise.all([contar, linhas]);
    const pagina = r.rows.slice(0, limite).map(paraConversa);
    const ultima = pagina.at(-1);
    return { conversas: pagina, proximo: r.rows.length > limite && ultima ? { em: ultima.atualizadaEm, id: ultima.id } : null, total: t.rows[0]?.n ?? 0 };
  }

  async contagens(f: PedidoContagens, ctx: ContextoLista): Promise<ContagensLista> {
    const ps = new Params();
    const sq = deOnde(ctx, ps);
    const { de, onde } = sq;
    const NAO_LIDA = sq.naoLida();
    const ARQUIVADA = sq.arquivada();
    const pU = sq.u();
    const busca = temBusca(f);
    const arquivo = Boolean(f.arquivo);
    const radar = (ctx.radarIds ?? []).filter((id) => UUID.test(id));
    // Selo de origem por conversa, em pares (id, chave do filtro), para contar no banco junto com a lista.
    const sIds: string[] = [];
    const sChaves: string[] = [];
    const conhecidas: string[] = [];
    for (const [id, s] of Object.entries(f.origens ? (ctx.selos ?? {}) : {})) {
      if (!UUID.test(id)) continue;
      const ks = chavesOrigem(s);
      if (!ks.includes('sem')) conhecidas.push(id);
      for (const k of ks) if (k !== 'sem') { sIds.push(id); sChaves.push(k); }
    }
    const BASE = busca ? 'true' : arquivo ? 'v.arq' : 'not v.arq';
    const { rows } = await this.semJit<{
      nao_lidas: number; arq_total: number; arq_nao_lidas: number; base: number; minhas: number; sem: number; ia: number; sem_origem: number;
      etapas: Record<string, number> | null; unidades: Record<string, number> | null; tags: Record<string, number> | null; calores: Record<string, number> | null; origens: Record<string, number> | null; radar: Record<string, string> | null;
    }>(
      `with v as materialized (
         select c.id, c.etapa, coalesce(nullif(c.unidade, ''), '${SEM_UNIDADE_CHAVE}') as un, c.responsavel_id, c.modo, ${sqlIaAtendendo('c', ctx, ps)} as ia_at, ${NAO_LIDA} as nl, ${ARQUIVADA} as arq
           from ${de} where ${onde.join(' and ')}
       )
       select
         count(*) filter (where nl and not arq)::int as nao_lidas,
         count(*) filter (where arq)::int as arq_total,
         count(*) filter (where arq and nl)::int as arq_nao_lidas,
         count(*) filter (where ${BASE})::int as base,
         count(*) filter (where ${BASE} and responsavel_id = ${pU})::int as minhas,
         count(*) filter (where ${BASE} and responsavel_id is null)::int as sem,
         count(*) filter (where ${BASE} and ia_at)::int as ia,
         ${f.origens ? `count(*) filter (where ${BASE} and not (v.id = any(${ps.p(conhecidas, '::uuid[]')})))::int` : 'null::int'} as sem_origem,
         (select jsonb_object_agg(etapa, n) from (select e.etapa, count(distinct v.id)::int n from v
            cross join lateral (select v.etapa union
              select t.chave_sistema from sintonia.negocios ng join sintonia.tags t on t.id = ng.etapa_id
               where ng.conversa_id = v.id and not ng.principal and t.chave_sistema is not null
                 and exists (select 1 from sintonia.negocios_config nc where nc.empresa_id = ng.empresa_id and nc.ligado)) e(etapa)
            where ${BASE} group by e.etapa) x) as etapas, -- varios-negocios: cada etapa em que a cliente tem negócio
         (select jsonb_object_agg(un, n) from (select un, (count(*) filter (where ${BASE}))::int n from v group by un) x) as unidades,
         (select jsonb_object_agg(tag_id, n) from (select ct.tag_id, count(*)::int n from v join sintonia.conversa_tags ct on ct.conversa_id = v.id where ${BASE} group by ct.tag_id) x) as tags,
         (select jsonb_object_agg(calor, n) from (select nl.calor, count(*)::int n from v join sintonia.notas_lead nl on nl.conversa_id = v.id where ${BASE} and nl.calor is not null group by nl.calor) x) as calores,
         ${f.origens ? `(select jsonb_object_agg(k, n) from (select s.k, count(*)::int n from v join unnest(${ps.p(sIds, '::uuid[]')}, ${ps.p(sChaves, '::text[]')}) as s(id, k) on s.id = v.id where ${BASE} group by s.k) x)` : 'null::jsonb'} as origens,
         (select jsonb_object_agg(id, un) from v where v.id = any(${ps.p(radar, '::uuid[]')})) as radar
       from v`,
      ps.v,
    );
    const x = rows[0]!;
    const origens = f.origens ? { ...(x.origens ?? {}) } : undefined;
    if (origens && x.sem_origem) origens.sem = x.sem_origem;
    if (origens && x.sem_origem) origens['icone:desconhecido'] = x.sem_origem;
    return {
      naoLidas: x.nao_lidas,
      arquivadas: { total: x.arq_total, naoLidas: x.arq_nao_lidas },
      base: x.base,
      minhas: ctx.usuarioId ? x.minhas : 0,
      semAtendente: x.sem,
      ia: x.ia,
      etapas: x.etapas ?? {},
      unidades: x.unidades ?? {},
      tags: x.tags ?? {},
      calores: x.calores ?? {},
      ...(origens ? { origens } : {}),
      radar: x.radar ?? {},
      arquivo,
      busca,
    };
  }
}
