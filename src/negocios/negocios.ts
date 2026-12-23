import { randomUUID } from 'node:crypto';
import type pg from 'pg';
import { z } from 'zod';
import type { Conversa } from '../domain.js';
import { ehEntrada, ehEtapaDePerda, escolherTagDoSistema, type EtapaFunil, type Funil, type Funis, type MovimentoEtapa, type NegocioExtraQuadro, type QuemMove } from '../funis/funis.js';
import type { Perdas, Pendente } from '../perdas/perdas.js';
import type { Repositorio } from '../store/repositorio.js';
import type { ArmazemTags } from '../tags/tags.js';

/**
 * varios-negocios (dono 30/11, modelos 2 "Pilha por cliente" + 3 "Faixa na conversa"): vários negócios por cliente.
 *
 * Como fica compatível com tudo que já existe:
 * - Em cada funil, o negócio PRINCIPAL é o cartão de sempre: a etapa dele é a marcação da conversa no funil
 *   (conversa_tags; no funil do sistema, conversa.etapa) e o valor é o do cartão (cartao_valores, que os produtos do
 *   lead preenchem). Regras do funil, pós-venda, presença da agenda, automações, relatórios, filtros, IA e CAPI leem
 *   isso e não mudam: mover o principal é mover o cartão (com todos os gatilhos de sempre).
 * - Os outros negócios (extras) guardam etapa e valor em sintonia.negocios. Mover um extra não mexe no cartão da
 *   conversa: só ele muda (evento "negocio", que nenhum gatilho lê); perder um extra pede o motivo e entra no
 *   registro de perdas; ganhar um extra pode abrir o de manutenção (pós-venda).
 * - Quem é o principal: o que a equipe escolher ("Tornar principal"), ou, quando o principal está numa etapa de fim
 *   (ganho/perdido) e o sistema (IA, agenda, regras, automação) move a conversa para uma etapa aberta, o negócio aberto
 *   mais recente vira o principal e é ELE que vai para a etapa nova; o que tinha terminado fica onde estava.
 *   A troca de principal nunca dispara nada: a marcação da conversa vai para a etapa do novo principal em silêncio.
 * - Desligado (padrão) = comportamento de hoje: 1 cartão por cliente; os extras ficam guardados e não aparecem.
 */

export interface Negocio {
  id: string;
  empresaId: string;
  conversaId: string;
  funilId: string;
  /** Etapa (tag do funil). No principal é só uma cópia da marcação. */
  etapaId: string | null;
  nome: string | null;
  /** Valor (R$). No principal fica vazio (quem manda é o valor do cartão). */
  valor: number | null;
  principal: boolean;
  produtoId: string | null;
  criadoPor: string | null;
  criadoEm: Date;
  movidoEm: Date;
  atualizadoEm: Date;
}

export const ConfigNegocios = z.object({
  ligado: z.boolean(),
  maxAbertos: z.number().int().min(1).max(20),
  posVenda: z.object({
    ligado: z.boolean(),
    nome: z.string().trim().min(1).max(80),
    valor: z.number().min(0).max(10_000_000).nullable(),
    funilId: z.string().uuid().nullable(),
    etapaId: z.string().uuid().nullable(),
  }),
});
export type ConfigNegocios = z.infer<typeof ConfigNegocios>;
export const CONFIG_PADRAO: ConfigNegocios = { ligado: false, maxAbertos: 3, posVenda: { ligado: false, nome: 'Manutenção', valor: null, funilId: null, etapaId: null } };

/** Junta o que veio do banco com o padrão (campos que faltam ou estão errados voltam ao padrão). */
export function normalizarConfig(bruto: unknown): ConfigNegocios {
  const b = (bruto && typeof bruto === 'object' ? bruto : {}) as Partial<ConfigNegocios>;
  const pv = { ...CONFIG_PADRAO.posVenda, ...((b.posVenda && typeof b.posVenda === 'object' ? b.posVenda : {}) as object) };
  const r = ConfigNegocios.safeParse({ ...CONFIG_PADRAO, ...b, posVenda: pv });
  if (r.success) return r.data;
  const pvOk = ConfigNegocios.shape.posVenda.safeParse(pv);
  return {
    ligado: typeof b.ligado === 'boolean' ? b.ligado : CONFIG_PADRAO.ligado,
    maxAbertos: ConfigNegocios.shape.maxAbertos.safeParse(b.maxAbertos).success ? b.maxAbertos! : CONFIG_PADRAO.maxAbertos,
    posVenda: pvOk.success ? pvOk.data : CONFIG_PADRAO.posVenda,
  };
}

export class ErroNegocio extends Error {
  constructor(
    message: string,
    readonly statusCode: 400 | 403 | 404 | 409,
  ) {
    super(message);
  }
}

export type Situacao = 'aberto' | 'ganho' | 'perdido';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// ---------------------------------------------------------------- armazém

export interface ArmazemNegocios {
  config(empresaId: string): Promise<ConfigNegocios>;
  salvarConfig(empresaId: string, cfg: ConfigNegocios, por: string): Promise<void>;
  daConversa(conversaId: string): Promise<Negocio[]>;
  /** Negócios das conversas num funil (para o quadro). */
  dasConversas(conversaIds: string[], funilId: string): Promise<Negocio[]>;
  /** Marcação (etapa do principal) das conversas no funil. */
  marcas(conversaIds: string[], funilId: string): Promise<Map<string, { tagId: string; desde: Date }>>;
  buscar(id: string): Promise<Negocio | undefined>;
  criar(n: Negocio): Promise<void>;
  atualizar(id: string, campos: Partial<Pick<Negocio, 'etapaId' | 'nome' | 'valor' | 'principal' | 'movidoEm'>>): Promise<void>;
  /** Extras de um funil (quadro em memória). */
  extrasDoFunil(funilId: string): Promise<NegocioExtraQuadro[]>;
  /** Conversas da empresa com negócio extra numa etapa do sistema destas chaves (lista de Conversas, filtro de etapa). */
  conversasComExtras(empresaId: string, chaves: string[]): Promise<string[]>;
}

export class ArmazemNegociosMemoria implements ArmazemNegocios {
  private readonly negocios = new Map<string, Negocio>();
  private readonly configs = new Map<string, ConfigNegocios>();
  constructor(private readonly tags?: ArmazemTags) {}

  async config(empresaId: string) {
    return structuredClone(this.configs.get(empresaId) ?? CONFIG_PADRAO);
  }
  async salvarConfig(empresaId: string, cfg: ConfigNegocios) {
    this.configs.set(empresaId, structuredClone(cfg));
  }
  async daConversa(conversaId: string) {
    return [...this.negocios.values()].filter((n) => n.conversaId === conversaId).map((n) => ({ ...n }));
  }
  async dasConversas(conversaIds: string[], funilId: string) {
    const ids = new Set(conversaIds);
    return [...this.negocios.values()].filter((n) => ids.has(n.conversaId) && n.funilId === funilId).map((n) => ({ ...n }));
  }
  async marcas(conversaIds: string[], funilId: string) {
    const r = new Map<string, { tagId: string; desde: Date }>();
    if (!this.tags) return r;
    for (const id of conversaIds) {
      const m = (await this.tags.etapasDaConversa(id)).find((x) => x.funilId === funilId);
      if (m) r.set(id, { tagId: m.tagId, desde: m.desde });
    }
    return r;
  }
  async buscar(id: string) {
    const n = this.negocios.get(id);
    return n ? { ...n } : undefined;
  }
  async criar(n: Negocio) {
    if (n.principal && [...this.negocios.values()].some((x) => x.principal && x.conversaId === n.conversaId && x.funilId === n.funilId)) {
      throw new ErroNegocio('Esta conversa já tem o negócio principal neste funil.', 409);
    }
    this.negocios.set(n.id, { ...n });
  }
  async atualizar(id: string, campos: Partial<Pick<Negocio, 'etapaId' | 'nome' | 'valor' | 'principal' | 'movidoEm'>>) {
    const n = this.negocios.get(id);
    if (!n) return;
    Object.assign(n, Object.fromEntries(Object.entries(campos).filter(([, v]) => v !== undefined)), { atualizadoEm: new Date() });
  }
  async extrasDoFunil(funilId: string) {
    return [...this.negocios.values()]
      .filter((n) => n.funilId === funilId && !n.principal && n.etapaId)
      .map((n) => ({ conversaId: n.conversaId, funilId: n.funilId, etapaId: n.etapaId!, movidoEm: n.movidoEm, valor: n.valor }));
  }
  /** Lista de Conversas em memória: etapas (chaves do sistema) dos extras de cada conversa, com vários negócios ligado. */
  async etapasExtras(empresaId: string): Promise<Map<string, string[]>> {
    const r = new Map<string, string[]>();
    if (!(await this.config(empresaId)).ligado || !this.tags) return r;
    const etapas = new Map((await this.tags.listar(empresaId)).map((t) => [t.id, t]));
    for (const n of this.negocios.values()) {
      const t = n.etapaId ? etapas.get(n.etapaId) : undefined;
      if (n.empresaId === empresaId && !n.principal && t?.chaveSistema) r.set(n.conversaId, [...(r.get(n.conversaId) ?? []), t.chaveSistema]);
    }
    return r;
  }
  async conversasComExtras(empresaId: string, chaves: string[]) {
    if (!(await this.config(empresaId)).ligado || !this.tags) return [];
    const etapas = new Map((await this.tags.listar(empresaId)).map((t) => [t.id, t]));
    const r = new Set<string>();
    for (const n of this.negocios.values()) {
      const t = n.etapaId ? etapas.get(n.etapaId) : undefined;
      if (n.empresaId === empresaId && !n.principal && t?.chaveSistema && chaves.includes(t.chaveSistema)) r.add(n.conversaId);
    }
    return [...r];
  }
}

interface LinhaNegocio {
  id: string;
  empresa_id: string;
  conversa_id: string;
  funil_id: string;
  etapa_id: string | null;
  nome: string | null;
  valor: string | null;
  principal: boolean;
  produto_id: string | null;
  criado_por: string | null;
  criado_em: Date;
  movido_em: Date;
  atualizado_em: Date;
}
const COLUNAS = 'id::text, empresa_id, conversa_id::text, funil_id::text, etapa_id::text, nome, valor::text, principal, produto_id, criado_por, criado_em, movido_em, atualizado_em';
const paraNegocio = (l: LinhaNegocio): Negocio => ({
  id: l.id,
  empresaId: l.empresa_id,
  conversaId: l.conversa_id,
  funilId: l.funil_id,
  etapaId: l.etapa_id,
  nome: l.nome,
  valor: l.valor === null ? null : Number(l.valor),
  principal: l.principal,
  produtoId: l.produto_id,
  criadoPor: l.criado_por,
  criadoEm: l.criado_em,
  movidoEm: l.movido_em,
  atualizadoEm: l.atualizado_em,
});

export class ArmazemNegociosPostgres implements ArmazemNegocios {
  constructor(private readonly pool: pg.Pool) {}

  async config(empresaId: string) {
    const { rows } = await this.pool.query<{ ligado: boolean; max_abertos: number; pos_venda: unknown }>(
      'select ligado, max_abertos, pos_venda from sintonia.negocios_config where empresa_id = $1',
      [empresaId],
    );
    const r = rows[0];
    return r ? normalizarConfig({ ligado: r.ligado, maxAbertos: r.max_abertos, posVenda: r.pos_venda }) : structuredClone(CONFIG_PADRAO);
  }
  async salvarConfig(empresaId: string, cfg: ConfigNegocios, por: string) {
    await this.pool.query(
      `insert into sintonia.negocios_config (empresa_id, ligado, max_abertos, pos_venda, atualizado_em, atualizado_por) values ($1, $2, $3, $4, now(), $5)
       on conflict (empresa_id) do update set ligado = excluded.ligado, max_abertos = excluded.max_abertos, pos_venda = excluded.pos_venda,
         atualizado_em = excluded.atualizado_em, atualizado_por = excluded.atualizado_por`,
      [empresaId, cfg.ligado, cfg.maxAbertos, JSON.stringify(cfg.posVenda), por],
    );
  }
  async daConversa(conversaId: string) {
    if (!UUID.test(conversaId)) return [];
    const { rows } = await this.pool.query<LinhaNegocio>(`select ${COLUNAS} from sintonia.negocios where conversa_id = $1 order by criado_em, id`, [conversaId]);
    return rows.map(paraNegocio);
  }
  async dasConversas(conversaIds: string[], funilId: string) {
    const ids = conversaIds.filter((x) => UUID.test(x));
    if (!ids.length || !UUID.test(funilId)) return [];
    const { rows } = await this.pool.query<LinhaNegocio>(
      `select ${COLUNAS} from sintonia.negocios where conversa_id = any($1::uuid[]) and funil_id = $2 order by criado_em, id`,
      [ids, funilId],
    );
    return rows.map(paraNegocio);
  }
  async marcas(conversaIds: string[], funilId: string) {
    const ids = conversaIds.filter((x) => UUID.test(x));
    if (!ids.length || !UUID.test(funilId)) return new Map<string, { tagId: string; desde: Date }>();
    const { rows } = await this.pool.query<{ conversa_id: string; tag_id: string; marcada_em: Date }>(
      'select conversa_id::text, tag_id::text, marcada_em from sintonia.conversa_tags where conversa_id = any($1::uuid[]) and funil_id = $2',
      [ids, funilId],
    );
    return new Map(rows.map((r) => [r.conversa_id, { tagId: r.tag_id, desde: r.marcada_em }]));
  }
  async buscar(id: string) {
    if (!UUID.test(id)) return undefined;
    const { rows } = await this.pool.query<LinhaNegocio>(`select ${COLUNAS} from sintonia.negocios where id = $1`, [id]);
    return rows[0] ? paraNegocio(rows[0]) : undefined;
  }
  async criar(n: Negocio) {
    try {
      await this.pool.query(
        `insert into sintonia.negocios (id, empresa_id, conversa_id, funil_id, etapa_id, nome, valor, principal, produto_id, criado_por, criado_em, movido_em, atualizado_em)
         values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)`,
        [n.id, n.empresaId, n.conversaId, n.funilId, n.etapaId, n.nome, n.valor, n.principal, n.produtoId, n.criadoPor, n.criadoEm, n.movidoEm, n.atualizadoEm],
      );
    } catch (e) {
      if ((e as { code?: string }).code === '23505') throw new ErroNegocio('Esta conversa já tem o negócio principal neste funil.', 409);
      throw e;
    }
  }
  async atualizar(id: string, campos: Partial<Pick<Negocio, 'etapaId' | 'nome' | 'valor' | 'principal' | 'movidoEm'>>) {
    const sets: string[] = [];
    const params: unknown[] = [id];
    const col: Record<string, string> = { etapaId: 'etapa_id', nome: 'nome', valor: 'valor', principal: 'principal', movidoEm: 'movido_em' };
    for (const [k, v] of Object.entries(campos)) {
      if (v === undefined || !col[k]) continue;
      params.push(v);
      sets.push(`${col[k]} = $${params.length}`);
    }
    if (!sets.length) return;
    await this.pool.query(`update sintonia.negocios set ${sets.join(', ')}, atualizado_em = now() where id = $1`, params);
  }
  async extrasDoFunil(funilId: string) {
    if (!UUID.test(funilId)) return [];
    const { rows } = await this.pool.query<{ conversa_id: string; etapa_id: string; movido_em: Date; valor: string | null }>(
      'select conversa_id::text, etapa_id::text, movido_em, valor::text from sintonia.negocios where funil_id = $1 and not principal and etapa_id is not null',
      [funilId],
    );
    return rows.map((r) => ({ conversaId: r.conversa_id, funilId, etapaId: r.etapa_id, movidoEm: r.movido_em, valor: r.valor === null ? null : Number(r.valor) }));
  }
  async conversasComExtras(empresaId: string, chaves: string[]) {
    const { rows } = await this.pool.query<{ id: string }>(
      `select distinct n.conversa_id::text as id from sintonia.negocios n join sintonia.tags t on t.id = n.etapa_id
        where n.empresa_id = $1 and not n.principal and t.chave_sistema = any($2::text[])
          and exists (select 1 from sintonia.negocios_config nc where nc.empresa_id = $1 and nc.ligado)`,
      [empresaId, chaves],
    );
    return rows.map((r) => r.id);
  }
}

/**
 * Condição SQL (conversas c) da lista de Conversas: tem negócio extra numa etapa do sistema destas chaves, com
 * vários negócios ligado na empresa. `p` = o parâmetro (text[]) com as chaves.
 */
export const SQL_TEM_EXTRA_NA_ETAPA = (p: string) =>
  `exists (select 1 from sintonia.negocios n join sintonia.tags t on t.id = n.etapa_id
            where n.conversa_id = c.id and not n.principal and t.chave_sistema = any(${p})
              and exists (select 1 from sintonia.negocios_config nc where nc.empresa_id = n.empresa_id and nc.ligado))`;

// ---------------------------------------------------------------- regras das etapas

/** Etapas abertas (fora perda) na ordem do funil. */
const abertas = (funil: Pick<Funil, 'sistema'>, etapas: EtapaFunil[]) => etapas.filter((e) => !ehEtapaDePerda(funil, e));

/** Etapa de ganho: Finalizado no funil do sistema; nos outros, a última etapa que não é de perda (igual ao filtro "Ganhos"). */
export function etapaDeGanho(funil: Pick<Funil, 'sistema'>, etapas: EtapaFunil[], unidade?: string | null): EtapaFunil | undefined {
  if (funil.sistema) return escolherTagDoSistema(etapas, 'compareceu', unidade);
  const l = abertas(funil, etapas).filter((e) => !ehEntrada(e));
  return l.length > 1 ? l.at(-1) : undefined;
}
export function etapaDePerda(funil: Pick<Funil, 'sistema'>, etapas: EtapaFunil[]): EtapaFunil | undefined {
  return funil.sistema ? etapas.find((e) => e.chaveSistema === 'perdida') : etapas.find((e) => ehEtapaDePerda(funil, e));
}
export function situacaoDa(funil: Pick<Funil, 'sistema'>, etapas: EtapaFunil[], etapaId: string | null): Situacao {
  const e = etapaId ? etapas.find((x) => x.id === etapaId) : undefined;
  if (!e) return 'aberto';
  if (ehEtapaDePerda(funil, e)) return 'perdido';
  if (funil.sistema ? e.chaveSistema === 'compareceu' : etapaDeGanho(funil, etapas)?.id === e.id) return 'ganho';
  return 'aberto';
}
/** Caminho do funil do sistema para o "Mover para…": as etapas laterais (Reagendar, Sem resposta) voltam ao caminho. */
const PROXIMA_SISTEMA: Record<string, string> = { entrada: 'em_conversa', em_conversa: 'agendada', sem_resposta: 'em_conversa', reagendar: 'agendada', agendada: 'compareceu', confirmacao: 'compareceu' };
export function proximaEtapa(funil: Pick<Funil, 'sistema'>, etapas: EtapaFunil[], etapaId: string | null, unidade?: string | null): EtapaFunil | undefined {
  if (situacaoDa(funil, etapas, etapaId) !== 'aberto') return undefined;
  const atual = etapaId ? etapas.find((e) => e.id === etapaId) : undefined;
  if (funil.sistema) {
    const chave = atual?.chaveSistema ? PROXIMA_SISTEMA[atual.chaveSistema] : 'em_conversa';
    return chave ? escolherTagDoSistema(etapas, chave, unidade) : undefined;
  }
  const l = abertas(funil, etapas);
  const i = atual ? l.findIndex((e) => e.id === atual.id) : -1;
  return l[i + 1];
}
/** Onde um negócio novo começa: "Em atendimento" no funil do sistema; nos outros, a primeira etapa depois da Entrada. */
export function primeiraEtapa(funil: Pick<Funil, 'sistema'>, etapas: EtapaFunil[], unidade?: string | null): EtapaFunil | undefined {
  if (funil.sistema) return escolherTagDoSistema(etapas, 'em_conversa', unidade) ?? etapas[0];
  return abertas(funil, etapas).find((e) => !ehEntrada(e)) ?? etapas[0];
}

// ---------------------------------------------------------------- serviço

export interface OpcoesNegocios {
  armazem: ArmazemNegocios;
  funis: Funis;
  repo: Repositorio;
  empresaId: string;
  /** Trava da conversa (Sintonia.comConversa): trocar o principal mexe no cartão. */
  comConversa: <T>(conversaId: string, fn: (c: Conversa) => Promise<T>) => Promise<T | undefined>;
  /** Motivo de perda (obrigatório) e registro de perdas. */
  perdas?: Perdas;
  /** Nome do principal sem nome próprio: os produtos ligados ao lead ("Progressiva Liso Infinito"). */
  nomesProdutos?: (conversaIds: string[]) => Promise<Map<string, string>>;
  agora?: () => Date;
  log?: (msg: string, extra?: unknown) => void;
}

export interface NegocioVisao {
  /** null = principal que ainda não tem linha (só no quadro). */
  id: string | null;
  nome: string;
  /** O nome que alguém deu (null = vem dos produtos ou do funil). */
  nomeProprio: string | null;
  valor: number | null;
  principal: boolean;
  funil: { id: string; nome: string; sistema: boolean };
  etapa: { id: string; nome: string; cor: string; chaveSistema: string | null } | null;
  situacao: Situacao;
  proxima: { id: string; nome: string } | null;
  ganho: { id: string; nome: string } | null;
  perda: { id: string; nome: string } | null;
  desde: Date;
  criadoEm: Date;
}

export interface NegociosDaConversa {
  ligado: boolean;
  maxAbertos: number;
  abertos: number;
  /** Soma dos negócios que não foram perdidos. */
  total: number | null;
  podeAbrir: boolean;
  negocios: NegocioVisao[];
}

/** Negócio no cartão do Pipeline. */
export interface NegocioCartao {
  id: string | null;
  nome: string;
  valor: number | null;
  principal: boolean;
  /** Está nesta coluna. */
  aqui: boolean;
  situacao: Situacao;
  etapa: { id: string; nome: string; cor: string } | null;
}

const TEXTO_NOME = z.string().trim().min(1, 'Dê um nome para o negócio.').max(80, 'O nome do negócio pode ter até 80 letras.');
const VALOR = z.number().min(0, 'Valor inválido.').max(10_000_000, 'Valor inválido.').nullable();
const redondo = (v: number | null) => (v === null ? null : Math.round(v * 100) / 100);
const somar = (l: Array<number | null>) => (l.some((v) => v !== null) ? l.reduce<number>((a, v) => a + (v ?? 0), 0) : null);

interface FunilCtx {
  funil: Funil;
  etapas: EtapaFunil[];
}

export class Negocios {
  readonly empresaId: string;
  private readonly agora: () => Date;
  private readonly log: (msg: string, extra?: unknown) => void;
  private cache: { ate: number; cfg: ConfigNegocios } | null = null;

  constructor(private readonly o: OpcoesNegocios) {
    this.empresaId = o.empresaId;
    this.agora = o.agora ?? (() => new Date());
    this.log = o.log ?? (() => {});
    // Acompanha o cartão (etapa do principal), troca o principal quando o fim reabre, e abre a manutenção ao ganhar.
    o.funis.aoMover((m) => this.aoMover(m), { tambemEmSilencio: true });
  }

  // ---------- regra do dono ----------

  async config(): Promise<ConfigNegocios> {
    const t = Date.now();
    if (this.cache && this.cache.ate > t) return structuredClone(this.cache.cfg);
    const cfg = await this.o.armazem.config(this.empresaId);
    this.cache = { ate: t + 10_000, cfg };
    return structuredClone(cfg);
  }
  async ligado(): Promise<boolean> {
    return (await this.config()).ligado;
  }
  async salvarConfig(bruto: unknown, por: string): Promise<ConfigNegocios> {
    const atual = await this.config();
    const b = (bruto && typeof bruto === 'object' ? bruto : {}) as Record<string, unknown>;
    const pv = b.posVenda && typeof b.posVenda === 'object' ? { ...atual.posVenda, ...(b.posVenda as object) } : atual.posVenda;
    const r = ConfigNegocios.safeParse({ ...atual, ...b, posVenda: pv });
    if (!r.success) throw new ErroNegocio(r.error.issues[0]?.message ?? 'Configuração inválida.', 400);
    const cfg = r.data;
    if (cfg.posVenda.funilId) await this.o.funis.exigir(cfg.posVenda.funilId).catch(() => { throw new ErroNegocio('Funil do pós-venda não encontrado.', 400); });
    if (cfg.posVenda.etapaId) {
      const fId = cfg.posVenda.funilId ?? (await this.o.funis.garantirSistema()).id;
      await this.o.funis.exigirEtapa(fId, cfg.posVenda.etapaId).catch(() => { throw new ErroNegocio('Etapa do pós-venda não encontrada nesse funil.', 400); });
    }
    await this.o.armazem.salvarConfig(this.empresaId, cfg, por);
    this.cache = null;
    return cfg;
  }

  // ---------- leitura ----------

  private async ctx(funilId: string, cache?: Map<string, FunilCtx>): Promise<FunilCtx> {
    const ja = cache?.get(funilId);
    if (ja) return ja;
    const funil = await this.o.funis.exigir(funilId);
    const r = { funil, etapas: await this.o.funis.etapas(funilId) };
    cache?.set(funilId, r);
    return r;
  }

  /** Cria a linha do principal do funil do sistema para quem ainda não tem (conversas que chegaram depois da migração). */
  private async garantirPrincipal(c: Conversa, funilId: string, etapaId: string, desde: Date, por = 'sistema'): Promise<Negocio> {
    const ja = (await this.o.armazem.daConversa(c.id)).find((n) => n.principal && n.funilId === funilId);
    if (ja) return ja;
    const n: Negocio = { id: randomUUID(), empresaId: this.empresaId, conversaId: c.id, funilId, etapaId, nome: null, valor: null, principal: true, produtoId: null, criadoPor: por, criadoEm: c.criadaEm ?? desde, movidoEm: desde, atualizadoEm: this.agora() };
    try {
      await this.o.armazem.criar(n);
      return n;
    } catch (e) {
      if (!(e instanceof ErroNegocio)) throw e;
      return (await this.o.armazem.daConversa(c.id)).find((x) => x.principal && x.funilId === funilId)!;
    }
  }

  private visao(n: Negocio, x: FunilCtx, c: Conversa, etapaId: string | null, valor: number | null, desde: Date, produtos?: string): NegocioVisao {
    const e = etapaId ? x.etapas.find((t) => t.id === etapaId) : undefined;
    const prox = proximaEtapa(x.funil, x.etapas, e?.id ?? null, c.unidade);
    const situacao = situacaoDa(x.funil, x.etapas, e?.id ?? null);
    const ganho = situacao === 'aberto' ? etapaDeGanho(x.funil, x.etapas, c.unidade) : undefined;
    const perda = situacao === 'aberto' ? etapaDePerda(x.funil, x.etapas) : undefined;
    return {
      id: n.id,
      nome: n.nome || (n.principal ? produtos : '') || x.funil.nome,
      nomeProprio: n.nome,
      valor,
      principal: n.principal,
      funil: { id: x.funil.id, nome: x.funil.nome, sistema: x.funil.sistema },
      etapa: e ? { id: e.id, nome: e.nome, cor: e.cor, chaveSistema: e.chaveSistema } : null,
      situacao,
      proxima: prox && prox.id !== e?.id ? { id: prox.id, nome: prox.nome } : null,
      ganho: ganho ? { id: ganho.id, nome: ganho.nome } : null,
      perda: perda ? { id: perda.id, nome: perda.nome } : null,
      desde,
      criadoEm: n.criadoEm,
    };
  }

  /**
   * Negócios da conversa: o principal do funil do sistema (sempre), os principais dos funis em que ela tem extras e
   * todos os extras. Desligado: só o principal do sistema.
   */
  async daConversa(c: Conversa): Promise<NegociosDaConversa> {
    const cfg = await this.config();
    const [linhas, onde] = await Promise.all([this.o.armazem.daConversa(c.id), this.o.funis.daConversa(c)]);
    const cache = new Map<string, FunilCtx>();
    const r: NegocioVisao[] = [];
    const sistema = onde.find((f) => f.sistema);
    const funisMostrar = new Set<string>(sistema ? [sistema.funilId] : []);
    if (cfg.ligado) for (const n of linhas) funisMostrar.add(n.funilId);
    const produtos = (await this.o.nomesProdutos?.([c.id]).catch(() => undefined))?.get(c.id) || undefined;
    const valorCartao = await this.o.funis.valor(c);
    for (const funilId of funisMostrar) {
      const x = await this.ctx(funilId, cache).catch(() => undefined);
      if (!x) continue;
      const marca = onde.find((f) => f.funilId === funilId);
      if (marca?.etapa) {
        const p = linhas.find((n) => n.principal && n.funilId === funilId) ?? (await this.garantirPrincipal(c, funilId, marca.etapa.id, marca.desde ?? this.agora()));
        r.push(this.visao(p, x, c, marca.etapa.id, valorCartao, marca.desde ?? p.movidoEm, produtos));
      }
      if (!cfg.ligado) continue;
      for (const n of linhas.filter((l) => !l.principal && l.funilId === funilId)) r.push(this.visao(n, x, c, n.etapaId, n.valor, n.movidoEm));
    }
    // O principal do sistema primeiro; depois, os outros principais e os extras, do mais antigo para o mais novo.
    r.sort((a, b) => Number(b.principal && b.funil.sistema) - Number(a.principal && a.funil.sistema) || Number(b.principal) - Number(a.principal) || a.criadoEm.getTime() - b.criadoEm.getTime());
    const abertos = r.filter((n) => n.situacao === 'aberto').length;
    return {
      ligado: cfg.ligado,
      maxAbertos: cfg.maxAbertos,
      abertos,
      total: somar(r.filter((n) => n.situacao !== 'perdido').map((n) => n.valor)),
      podeAbrir: cfg.ligado && abertos < cfg.maxAbertos,
      negocios: r,
    };
  }

  /**
   * Quadro do Pipeline com vários negócios: em cada cartão, os negócios da cliente neste funil (os desta coluna em
   * destaque), o valor do cartão = soma dos negócios desta coluna (a soma da coluna não conta nada duas vezes) e o
   * total da cliente. Desligado: o quadro como veio.
   */
  async decorarQuadro<Q extends { funil: Funil; colunas: Array<{ etapa: { id: string }; cartoes: Array<{ conversaId: string; valor: number | null }> }> }>(q: Q): Promise<Q> {
    if (!(await this.ligado())) return q;
    const ids = [...new Set(q.colunas.flatMap((c) => c.cartoes.map((x) => x.conversaId)))];
    if (!ids.length) return q;
    const funilId = q.funil.id;
    const [linhas, marcas, x, produtos] = await Promise.all([
      this.o.armazem.dasConversas(ids, funilId),
      this.o.armazem.marcas(ids, funilId),
      this.ctx(funilId),
      this.o.nomesProdutos?.(ids).catch(() => new Map<string, string>()) ?? Promise.resolve(new Map<string, string>()),
    ]);
    const valorCartao = new Map<string, number | null>();
    for (const col of q.colunas) for (const k of col.cartoes) if (marcas.get(k.conversaId)?.tagId === col.etapa.id || !valorCartao.has(k.conversaId)) valorCartao.set(k.conversaId, k.valor);
    const etapaDe = (id: string | null) => {
      const e = id ? x.etapas.find((t) => t.id === id) : undefined;
      return e ? { id: e.id, nome: e.nome, cor: e.cor } : null;
    };
    const daCliente = (conversaId: string): Array<Omit<NegocioCartao, 'aqui'>> => {
      const l: Array<Omit<NegocioCartao, 'aqui'>> = [];
      const m = marcas.get(conversaId);
      if (m) {
        const p = linhas.find((n) => n.principal && n.conversaId === conversaId);
        l.push({ id: p?.id ?? null, nome: p?.nome || produtos.get(conversaId) || x.funil.nome, valor: valorCartao.get(conversaId) ?? null, principal: true, situacao: situacaoDa(x.funil, x.etapas, m.tagId), etapa: etapaDe(m.tagId) });
      }
      for (const n of linhas.filter((y) => !y.principal && y.conversaId === conversaId && y.etapaId)) {
        l.push({ id: n.id, nome: n.nome || x.funil.nome, valor: n.valor, principal: false, situacao: situacaoDa(x.funil, x.etapas, n.etapaId), etapa: etapaDe(n.etapaId) });
      }
      return l;
    };
    const porCliente = new Map(ids.map((id) => [id, daCliente(id)]));
    return {
      ...q,
      colunas: q.colunas.map((col) => ({
        ...col,
        cartoes: col.cartoes.map((k) => {
          const todos = porCliente.get(k.conversaId) ?? [];
          if (todos.length < 2) return k; // um negócio só: o cartão de sempre
          const negocios: NegocioCartao[] = todos.map((n) => ({ ...n, aqui: n.etapa?.id === col.etapa.id })).sort((a, b) => Number(b.aqui) - Number(a.aqui));
          const aqui = negocios.filter((n) => n.aqui);
          return {
            ...k,
            valor: somar(aqui.map((n) => n.valor)),
            negocios,
            principalAqui: aqui.some((n) => n.principal),
            totalCliente: somar(negocios.filter((n) => n.situacao !== 'perdido').map((n) => n.valor)),
          };
        }),
      })),
    };
  }

  // ---------- mudanças ----------

  private async exigirLigado(): Promise<ConfigNegocios> {
    const cfg = await this.config();
    if (!cfg.ligado) throw new ErroNegocio('Vários negócios por cliente está desligado. A gestão liga em Pipeline › ⋯ › Vários negócios por cliente.', 409);
    return cfg;
  }
  private async exigirNegocio(c: Conversa, id: string): Promise<Negocio> {
    const n = await this.o.armazem.buscar(id);
    if (!n || n.conversaId !== c.id || n.empresaId !== this.empresaId) throw new ErroNegocio('Negócio não encontrado.', 404);
    return n;
  }
  private async evento(c: Conversa, dados: Record<string, unknown>): Promise<void> {
    await this.o.repo.registrarEvento({ tipo: 'negocio', conversaId: c.id, unidade: c.unidade, em: this.agora(), dados }).catch((e) => this.log('Falha ao registrar evento do negócio', String(e)));
  }

  /**
   * Abre um negócio (o "+" da faixa, ou a IA quando a cliente pede outro serviço). Sem a cliente no funil, ela entra
   * nele com este negócio como principal (com os gatilhos da etapa, como pôr a cliente no funil pela tela).
   */
  async criar(c: Conversa, dados: { nome: unknown; valor?: unknown; funilId?: string | null; etapaId?: string | null; produtoId?: string | null }, por: QuemMove): Promise<NegociosDaConversa> {
    const cfg = await this.exigirLigado();
    const nome = TEXTO_NOME.safeParse(dados.nome);
    if (!nome.success) throw new ErroNegocio(nome.error.issues[0]!.message, 400);
    const valor = VALOR.safeParse(dados.valor ?? null);
    if (!valor.success) throw new ErroNegocio('Valor inválido.', 400);
    const funil = dados.funilId ? await this.o.funis.exigir(dados.funilId) : await this.o.funis.garantirSistema();
    const x = await this.ctx(funil.id);
    const etapa = dados.etapaId ? x.etapas.find((e) => e.id === dados.etapaId) : primeiraEtapa(funil, x.etapas, c.unidade);
    if (!etapa) throw new ErroNegocio('Etapa não encontrada neste funil.', 404);
    if (situacaoDa(funil, x.etapas, etapa.id) !== 'aberto') throw new ErroNegocio('Um negócio novo começa numa etapa aberta (não em ganho ou perdido).', 400);
    const antes = await this.daConversa(c);
    if (antes.abertos >= cfg.maxAbertos) throw new ErroNegocio(`Esta cliente já tem ${antes.abertos} negócio${antes.abertos === 1 ? '' : 's'} aberto${antes.abertos === 1 ? '' : 's'} (o máximo é ${cfg.maxAbertos}). Feche um antes de abrir outro.`, 409);
    const agora = this.agora();
    const marca = (await this.o.funis.daConversa(c)).find((f) => f.funilId === funil.id);
    const n: Negocio = { id: randomUUID(), empresaId: this.empresaId, conversaId: c.id, funilId: funil.id, etapaId: etapa.id, nome: nome.data, valor: redondo(valor.data), principal: false, produtoId: dados.produtoId ?? null, criadoPor: por.nome, criadoEm: agora, movidoEm: agora, atualizadoEm: agora };
    if (!marca?.etapa) {
      // Fora do funil: entra nele com este negócio como principal (o valor vai para o cartão).
      await this.o.funis.mover(c.id, funil.id, etapa.id, por);
      // A linha do principal de quando ela esteve neste funil (e saiu) vira este negócio.
      const velho = (await this.o.armazem.daConversa(c.id)).find((y) => y.principal && y.funilId === funil.id);
      if (velho) {
        n.id = velho.id;
        await this.o.armazem.atualizar(velho.id, { nome: n.nome, etapaId: etapa.id, movidoEm: agora });
      } else await this.o.armazem.criar({ ...n, principal: true, valor: null });
      if (n.valor !== null) await this.o.funis.definirValor(c, n.valor, por.nome);
    } else {
      await this.o.armazem.criar(n);
    }
    await this.evento(c, { acao: 'criado', negocioId: n.id, nome: n.nome, valor: n.valor, funilId: funil.id, etapaId: etapa.id, por: por.nome, porId: por.id ?? null, principal: !marca?.etapa });
    return this.daConversa(c);
  }

  /** Muda o nome e/ou o valor. No principal, o valor é o do cartão (o mesmo do ⋯ › Valor do negócio). */
  async alterar(c: Conversa, id: string, campos: { nome?: unknown; valor?: unknown }, por: QuemMove): Promise<NegociosDaConversa> {
    const n = await this.exigirNegocio(c, id);
    if (!n.principal) await this.exigirLigado();
    const mudar: Partial<Pick<Negocio, 'nome' | 'valor'>> = {};
    if (campos.nome !== undefined) {
      if (campos.nome === null || campos.nome === '') mudar.nome = null;
      else {
        const r = TEXTO_NOME.safeParse(campos.nome);
        if (!r.success) throw new ErroNegocio(r.error.issues[0]!.message, 400);
        mudar.nome = r.data;
      }
    }
    if (campos.valor !== undefined) {
      const r = VALOR.safeParse(campos.valor);
      if (!r.success) throw new ErroNegocio('Valor inválido.', 400);
      if (n.principal) await this.o.funis.definirValor(c, r.data, por.nome);
      else mudar.valor = redondo(r.data);
    }
    if (Object.keys(mudar).length) await this.o.armazem.atualizar(n.id, mudar);
    await this.evento(c, { acao: 'valor', negocioId: n.id, ...mudar, ...(campos.valor !== undefined && n.principal ? { valor: campos.valor } : {}), por: por.nome, porId: por.id ?? null });
    return this.daConversa(c);
  }

  /**
   * Move um negócio: para uma etapa, para a próxima, para o ganho ou para a perda (com o motivo da perda, obrigatório).
   * O principal move o cartão (gatilhos de sempre); os outros só mudam a si mesmos.
   */
  async mover(c: Conversa, id: string, alvo: { etapaId?: string | null; para?: 'proxima' | 'ganho' | 'perdido' | null }, por: QuemMove, perda?: unknown): Promise<NegociosDaConversa> {
    const n = await this.exigirNegocio(c, id);
    const x = await this.ctx(n.funilId);
    const marca = (await this.o.funis.daConversa(c)).find((f) => f.funilId === n.funilId);
    const principal = n.principal && Boolean(marca?.etapa);
    if (!principal) await this.exigirLigado();
    const atual = principal ? marca!.etapa!.id : n.etapaId;
    const destino = alvo.etapaId
      ? x.etapas.find((e) => e.id === alvo.etapaId)
      : alvo.para === 'proxima'
        ? proximaEtapa(x.funil, x.etapas, atual, c.unidade)
        : alvo.para === 'ganho'
          ? etapaDeGanho(x.funil, x.etapas, c.unidade)
          : alvo.para === 'perdido'
            ? etapaDePerda(x.funil, x.etapas)
            : undefined;
    if (!destino) throw new ErroNegocio(alvo.etapaId ? 'Etapa não encontrada neste funil.' : 'Não há essa etapa neste funil.', alvo.etapaId ? 404 : 400);
    if (destino.id === atual) return this.daConversa(c);
    if (principal) {
      const limpar = this.o.perdas ? await this.o.perdas.antesDeMover(c, n.funilId, destino.id, perda) : () => {};
      try {
        await this.o.funis.mover(c.id, n.funilId, destino.id, por);
      } finally {
        limpar();
      }
      return this.daConversa((await this.o.repo.buscarConversa(c.id)) ?? c);
    }
    const situacao = situacaoDa(x.funil, x.etapas, destino.id);
    const motivo: Pendente | null = situacao === 'perdido' && this.o.perdas ? await this.o.perdas.validarMotivo(c, destino.nome, perda) : null;
    const antes = situacaoDa(x.funil, x.etapas, atual);
    await this.o.armazem.atualizar(n.id, { etapaId: destino.id, movidoEm: this.agora() });
    const nomeNeg = n.nome || x.funil.nome;
    await this.evento(c, { acao: situacao === 'aberto' ? 'movido' : situacao, negocioId: n.id, nome: nomeNeg, funilId: n.funilId, de: atual, para: destino.id, por: por.nome, porId: por.id ?? null, ...(motivo ? { motivo: motivo.motivo, motivoNome: motivo.nome, detalhe: motivo.detalhe } : {}) });
    if (motivo && this.o.perdas) {
      const de = atual ? x.etapas.find((e) => e.id === atual) : undefined;
      await this.o.perdas.registrarNegocio({ conversa: c, funilId: n.funilId, etapaId: destino.id, deEtapaId: atual, deEtapaNome: de?.nome ?? null, motivo, negocio: nomeNeg, por });
    }
    if (situacao === 'ganho' && antes !== 'ganho') await this.abrirManutencao(c, x.funil.id, nomeNeg).catch((e) => this.log('Falha ao abrir o negócio de manutenção', String(e)));
    return this.daConversa(c);
  }

  /**
   * A equipe escolhe o principal: a conversa passa a seguir este negócio (a etapa da conversa vira a dele, em silêncio:
   * nada dispara e nada para). O antigo principal vira um negócio comum, na etapa e com o valor que tinha.
   */
  async tornarPrincipal(c: Conversa, id: string, por: QuemMove): Promise<NegociosDaConversa> {
    await this.exigirLigado();
    const n = await this.exigirNegocio(c, id);
    if (n.principal) return this.daConversa(c);
    const r = await this.o.comConversa(c.id, async (cv) => {
      await this.trocarPrincipal(cv, n.funilId, n, null, por, 'equipe');
      cv.atualizadaEm = this.agora();
      await this.o.repo.salvarConversa(cv);
      return cv;
    });
    if (!r) throw new ErroNegocio('Conversa não encontrada.', 404);
    return this.daConversa(r);
  }

  /**
   * Troca o principal (já sob a trava). `etapaNova` = a etapa em que o novo principal fica (null = a dele; quando a
   * marcação já mudou, a etapa da marcação). O antigo vira extra na etapa `etapaVelha` (ou a da marcação atual).
   */
  private async trocarPrincipal(c: Conversa, funilId: string, novo: Negocio, etapaVelha: string | null, por: QuemMove, motivo: string, etapaNova?: string): Promise<void> {
    const x = await this.ctx(funilId);
    const marca = (await this.o.funis.daConversa(c)).find((f) => f.funilId === funilId);
    const etapaDoVelho = etapaVelha ?? marca?.etapa?.id ?? null;
    const valorVelho = await this.o.funis.valor(c);
    const velho = (await this.o.armazem.daConversa(c.id)).find((y) => y.principal && y.funilId === funilId);
    if (velho) await this.o.armazem.atualizar(velho.id, { principal: false, etapaId: etapaDoVelho ?? velho.etapaId, valor: valorVelho });
    else if (etapaDoVelho) {
      await this.o.armazem.criar({ id: randomUUID(), empresaId: this.empresaId, conversaId: c.id, funilId, etapaId: etapaDoVelho, nome: null, valor: valorVelho, principal: false, produtoId: null, criadoPor: 'sistema', criadoEm: c.criadaEm ?? this.agora(), movidoEm: marca?.desde ?? this.agora(), atualizadoEm: this.agora() });
    }
    const destino = etapaNova ?? novo.etapaId ?? primeiraEtapa(x.funil, x.etapas, c.unidade)?.id;
    await this.o.armazem.atualizar(novo.id, { principal: true, valor: null, etapaId: destino ?? null, ...(etapaNova ? { movidoEm: this.agora() } : {}) });
    if (destino && !etapaNova) await this.o.funis.marcarSemAviso(c, funilId, destino, por, { negocioId: novo.id, motivo });
    await this.o.funis.definirValor(c, novo.valor, por.nome);
    if (etapaNova) await this.evento(c, { acao: 'principal', negocioId: novo.id, funilId, para: etapaNova, motivo, por: por.nome });
  }

  // ---------- o cartão mudou (qualquer caminho: tela, IA, agenda, regras, automações) ----------

  private async aoMover(m: MovimentoEtapa): Promise<void> {
    const c = m.conversa;
    if (c.empresaId !== this.empresaId || !m.para) return;
    const linhas = (await this.o.armazem.daConversa(c.id)).filter((n) => n.funilId === m.funil.id);
    const cfg = await this.config();
    const x = await this.ctx(m.funil.id);
    const de = m.de ? situacaoDa(x.funil, x.etapas, m.de) : 'aberto';
    const para = situacaoDa(x.funil, x.etapas, m.para);
    const extrasAbertos = linhas.filter((n) => !n.principal && situacaoDa(x.funil, x.etapas, n.etapaId) === 'aberto');
    if (cfg.ligado && m.automatico && !m.silencioso && m.de && de !== 'aberto' && para === 'aberto' && extrasAbertos.length) {
      // O principal tinha terminado e o sistema reabriu a conversa: quem segue é o negócio aberto mais recente.
      const novo = [...extrasAbertos].sort((a, b) => b.atualizadoEm.getTime() - a.atualizadoEm.getTime() || b.criadoEm.getTime() - a.criadoEm.getTime())[0]!;
      await this.trocarPrincipal(c, m.funil.id, novo, m.de, m.por, 'saiu_do_fim', m.para);
      return;
    }
    const p = linhas.find((n) => n.principal);
    if (p) await this.o.armazem.atualizar(p.id, { etapaId: m.para, movidoEm: this.agora() });
    if (cfg.ligado && !m.silencioso && para === 'ganho' && de !== 'ganho') {
      await this.abrirManutencao(c, m.funil.id, p?.nome || x.funil.nome).catch((e) => this.log('Falha ao abrir o negócio de manutenção', String(e)));
    }
  }

  /**
   * Pós-venda (configurável): ganhou um negócio → abre sozinho o de manutenção (nome, valor, funil e etapa da regra).
   * Não abre se a cliente já está no máximo de negócios abertos ou já tem um aberto com o mesmo nome.
   */
  private async abrirManutencao(c: Conversa, funilGanho: string, deQue: string): Promise<boolean> {
    const cfg = await this.config();
    if (!cfg.ligado || !cfg.posVenda.ligado) return false;
    const funilId = cfg.posVenda.funilId && (await this.o.funis.exigir(cfg.posVenda.funilId).then(() => true, () => false)) ? cfg.posVenda.funilId : funilGanho;
    const x = await this.ctx(funilId);
    const etapa = (cfg.posVenda.etapaId ? x.etapas.find((e) => e.id === cfg.posVenda.etapaId) : undefined) ?? primeiraEtapa(x.funil, x.etapas, c.unidade);
    if (!etapa) return false;
    const atual = await this.daConversa(c);
    if (atual.abertos >= cfg.maxAbertos) return false;
    const nome = cfg.posVenda.nome.trim();
    if (atual.negocios.some((n) => n.situacao === 'aberto' && n.nome.toLowerCase() === nome.toLowerCase())) return false;
    const agora = this.agora();
    const n: Negocio = { id: randomUUID(), empresaId: this.empresaId, conversaId: c.id, funilId, etapaId: etapa.id, nome, valor: cfg.posVenda.valor, principal: false, produtoId: null, criadoPor: 'Pós-venda', criadoEm: agora, movidoEm: agora, atualizadoEm: agora };
    await this.o.armazem.criar(n);
    await this.evento(c, { acao: 'criado', negocioId: n.id, nome, valor: n.valor, funilId, etapaId: etapa.id, por: 'Pós-venda', depoisDe: deQue });
    return true;
  }
}
