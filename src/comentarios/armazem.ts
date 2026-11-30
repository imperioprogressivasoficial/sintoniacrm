import { randomUUID } from 'node:crypto';
import type pg from 'pg';
import { normalizarRegras, REGRAS_IA_PADRAO, type RegrasIa } from './ia-comentarios.js';
import type { RedeComentario, TipoComentario } from './meta-comentarios.js';

/**
 * comentarios: onde ficam os comentários das redes, as publicações e a configuração da aba
 * (db/migrations/792_comentarios.sql). Memória para testes e Postgres em produção.
 */

export interface Comentario {
  id: string;
  empresaId: string;
  rede: RedeComentario;
  contaId: string;
  unidade: string;
  comentarioId: string;
  postId: string;
  paiId: string | null;
  tipo: TipoComentario;
  autorId: string | null;
  autorNome: string | null;
  autorUsuario: string | null;
  daLoja: boolean;
  /** Quem respondeu pela Sintonia (respostas da loja). */
  autorEquipe: string | null;
  texto: string;
  em: Date;
  anuncio: boolean;
  oculto: boolean;
  apagado: boolean;
  curtido: boolean;
  lidoEm: Date | null;
  respondidoEm: Date | null;
  respondidoPor: string | null;
  privadoEm: Date | null;
  privadoConversaId: string | null;
  /** comentarios-ia: o que a IA fez (agendada | respondendo | respondida | equipe | cancelada). */
  iaEstado: EstadoIa | null;
  iaMotivo: string | null;
  iaSugestao: string | null;
  iaAgendadaPara: Date | null;
  iaRespondidoEm: Date | null;
}

export type EstadoIa = 'agendada' | 'respondendo' | 'respondida' | 'equipe' | 'cancelada';
const CAMPOS_IA = ['iaEstado', 'iaMotivo', 'iaSugestao', 'iaAgendadaPara', 'iaRespondidoEm'] as const;

export type NovoComentario = Omit<Comentario, 'id' | 'oculto' | 'apagado' | 'curtido' | 'lidoEm' | 'respondidoEm' | 'respondidoPor' | 'privadoEm' | 'privadoConversaId' | (typeof CAMPOS_IA)[number]> &
  Partial<Pick<Comentario, 'oculto' | 'lidoEm' | 'respondidoEm' | 'respondidoPor'>>;

export type MudancaComentario = Partial<Pick<Comentario, 'texto' | 'oculto' | 'apagado' | 'curtido' | 'lidoEm' | 'respondidoEm' | 'respondidoPor' | 'privadoEm' | 'privadoConversaId' | 'anuncio' | (typeof CAMPOS_IA)[number]>>;

export interface PostComentado {
  empresaId: string;
  rede: RedeComentario;
  postId: string;
  contaId: string;
  link: string | null;
  legenda: string | null;
  miniatura: string | null;
  anuncio: boolean;
  adId: string | null;
  publicadoEm: Date | null;
}

export interface ConfigComentarios {
  ligado: boolean;
  instagram: boolean;
  facebook: boolean;
  avisar: boolean;
  /** comentarios-ia: false = a Serena só sugere (a equipe envia); true = a IA responde sozinha, com as regras abaixo. */
  iaResponde: boolean;
  /** Regras da IA quando responde sozinha. */
  ia: RegrasIa;
  atualizadoEm?: Date | null;
  atualizadoPor?: string | null;
}

export const CONFIG_PADRAO: ConfigComentarios = { ligado: false, instagram: true, facebook: true, avisar: true, iaResponde: false, ia: REGRAS_IA_PADRAO };

/** Filtro para os limites da IA: respostas dela no post (ou da pessoa) desde um instante. */
export interface FiltroRespostasIa {
  rede: RedeComentario;
  postId?: string;
  autorId?: string;
  desde: Date;
}

/** Comentário "respondendo" há mais que isso (o servidor caiu no meio): sai da fila e vai para a equipe. */
export const IA_PRESA_MS = 15 * 60_000;
export const MOTIVO_PRESA = 'A IA parou no meio da resposta (o servidor reiniciou). Confira na rede antes de responder.';

export interface ArmazemComentarios {
  config(empresaId: string): Promise<ConfigComentarios>;
  salvarConfig(empresaId: string, c: ConfigComentarios, por: string): Promise<void>;
  /** Grava ou completa a publicação (o que já se sabia não é apagado; "anúncio" só liga). */
  guardarPost(p: Partial<PostComentado> & Pick<PostComentado, 'empresaId' | 'rede' | 'postId' | 'contaId'>): Promise<void>;
  posts(empresaId: string, chaves: Array<{ rede: RedeComentario; postId: string }>): Promise<PostComentado[]>;
  /** Grava o comentário; se já existia (mesmo id na Meta), devolve o que estava e `novo: false`. */
  guardar(c: NovoComentario): Promise<{ comentario: Comentario; novo: boolean }>;
  buscar(id: string): Promise<Comentario | undefined>;
  porIdExterno(empresaId: string, rede: RedeComentario, comentarioId: string): Promise<Comentario | undefined>;
  /** Os mais recentes primeiro. */
  listar(empresaId: string, limite: number): Promise<Comentario[]>;
  atualizar(id: string, m: MudancaComentario): Promise<Comentario | undefined>;
  marcarLidos(empresaId: string, ids: string[], em: Date): Promise<number>;
  /**
   * comentarios-ia: pega (e marca como "respondendo", de uma vez só, para não responder duas vezes) os comentários com a
   * resposta da IA vencida. Os que ficaram presos em "respondendo" vão para a equipe.
   */
  pegarIaVencidos(empresaId: string, agora: Date, limite: number): Promise<Comentario[]>;
  /** Quantos comentários a IA respondeu (no post, ou da pessoa) desde `desde`. */
  contarRespostasIa(empresaId: string, f: FiltroRespostasIa): Promise<number>;
}

const copia = (c: Comentario): Comentario => ({ ...c });

export class ArmazemComentariosMemoria implements ArmazemComentarios {
  private readonly configs = new Map<string, ConfigComentarios>();
  private readonly lista: Comentario[] = [];
  private readonly postsMap = new Map<string, PostComentado>();

  async config(empresaId: string) {
    return { ...CONFIG_PADRAO, ...this.configs.get(empresaId) };
  }
  async salvarConfig(empresaId: string, c: ConfigComentarios, por: string) {
    this.configs.set(empresaId, { ...c, atualizadoEm: new Date(), atualizadoPor: por });
  }
  async guardarPost(p: Partial<PostComentado> & Pick<PostComentado, 'empresaId' | 'rede' | 'postId' | 'contaId'>) {
    const k = `${p.empresaId}|${p.rede}|${p.postId}`;
    const a = this.postsMap.get(k);
    this.postsMap.set(k, {
      empresaId: p.empresaId, rede: p.rede, postId: p.postId, contaId: p.contaId,
      link: p.link ?? a?.link ?? null, legenda: p.legenda ?? a?.legenda ?? null, miniatura: p.miniatura ?? a?.miniatura ?? null,
      anuncio: Boolean(p.anuncio || a?.anuncio), adId: p.adId ?? a?.adId ?? null, publicadoEm: p.publicadoEm ?? a?.publicadoEm ?? null,
    });
  }
  async posts(empresaId: string, chaves: Array<{ rede: RedeComentario; postId: string }>) {
    return chaves.map((c) => this.postsMap.get(`${empresaId}|${c.rede}|${c.postId}`)).filter((p): p is PostComentado => Boolean(p)).map((p) => ({ ...p }));
  }
  async guardar(c: NovoComentario) {
    const ja = this.lista.find((x) => x.empresaId === c.empresaId && x.rede === c.rede && x.comentarioId === c.comentarioId);
    if (ja) return { comentario: copia(ja), novo: false };
    const novo: Comentario = { oculto: false, apagado: false, curtido: false, lidoEm: null, respondidoEm: null, respondidoPor: null, privadoEm: null, privadoConversaId: null,
      iaEstado: null, iaMotivo: null, iaSugestao: null, iaAgendadaPara: null, iaRespondidoEm: null, ...c, id: randomUUID() };
    this.lista.push(novo);
    return { comentario: copia(novo), novo: true };
  }
  async buscar(id: string) {
    const c = this.lista.find((x) => x.id === id);
    return c ? copia(c) : undefined;
  }
  async porIdExterno(empresaId: string, rede: RedeComentario, comentarioId: string) {
    const c = this.lista.find((x) => x.empresaId === empresaId && x.rede === rede && x.comentarioId === comentarioId);
    return c ? copia(c) : undefined;
  }
  async listar(empresaId: string, limite: number) {
    return this.lista.filter((c) => c.empresaId === empresaId).sort((a, b) => b.em.getTime() - a.em.getTime()).slice(0, limite).map(copia);
  }
  async atualizar(id: string, m: MudancaComentario) {
    const c = this.lista.find((x) => x.id === id);
    if (!c) return undefined;
    Object.assign(c, Object.fromEntries(Object.entries(m).filter(([, v]) => v !== undefined)));
    return copia(c);
  }
  async marcarLidos(empresaId: string, ids: string[], em: Date) {
    let n = 0;
    for (const c of this.lista) if (c.empresaId === empresaId && ids.includes(c.id) && !c.lidoEm) { c.lidoEm = em; n++; }
    return n;
  }
  async pegarIaVencidos(empresaId: string, agora: Date, limite: number) {
    for (const c of this.lista) {
      if (c.empresaId === empresaId && c.iaEstado === 'respondendo' && c.iaAgendadaPara && c.iaAgendadaPara.getTime() < agora.getTime() - IA_PRESA_MS) {
        c.iaEstado = 'equipe';
        c.iaMotivo = MOTIVO_PRESA;
      }
    }
    const vencidos = this.lista
      .filter((c) => c.empresaId === empresaId && c.iaEstado === 'agendada' && c.iaAgendadaPara && c.iaAgendadaPara.getTime() <= agora.getTime())
      .sort((a, b) => a.iaAgendadaPara!.getTime() - b.iaAgendadaPara!.getTime())
      .slice(0, limite);
    for (const c of vencidos) c.iaEstado = 'respondendo';
    return vencidos.map(copia);
  }
  async contarRespostasIa(empresaId: string, f: FiltroRespostasIa) {
    return this.lista.filter((c) => c.empresaId === empresaId && c.rede === f.rede && c.iaRespondidoEm && c.iaRespondidoEm.getTime() >= f.desde.getTime() &&
      (f.postId === undefined || c.postId === f.postId) && (f.autorId === undefined || c.autorId === f.autorId)).length;
  }
}

// ---------------------------------------------------------------- Postgres

const T = 'sintonia.comentarios';
const COLUNAS = 'id, empresa_id, rede, conta_id, unidade, comentario_id, post_id, pai_id, tipo, autor_id, autor_nome, autor_usuario, da_loja, autor_equipe, texto, em, anuncio, oculto, apagado, curtido, lido_em, respondido_em, respondido_por, privado_em, privado_conversa_id, ia_estado, ia_motivo, ia_sugestao, ia_agendada_para, ia_respondido_em';

interface Linha {
  id: string; empresa_id: string; rede: RedeComentario; conta_id: string; unidade: string; comentario_id: string; post_id: string; pai_id: string | null; tipo: TipoComentario;
  autor_id: string | null; autor_nome: string | null; autor_usuario: string | null; da_loja: boolean; autor_equipe: string | null; texto: string; em: Date; anuncio: boolean;
  oculto: boolean; apagado: boolean; curtido: boolean; lido_em: Date | null; respondido_em: Date | null; respondido_por: string | null; privado_em: Date | null; privado_conversa_id: string | null;
  ia_estado: EstadoIa | null; ia_motivo: string | null; ia_sugestao: string | null; ia_agendada_para: Date | null; ia_respondido_em: Date | null;
}
const daLinha = (r: Linha): Comentario => ({
  id: r.id, empresaId: r.empresa_id, rede: r.rede, contaId: r.conta_id, unidade: r.unidade, comentarioId: r.comentario_id, postId: r.post_id, paiId: r.pai_id, tipo: r.tipo,
  autorId: r.autor_id, autorNome: r.autor_nome, autorUsuario: r.autor_usuario, daLoja: r.da_loja, autorEquipe: r.autor_equipe, texto: r.texto, em: r.em, anuncio: r.anuncio,
  oculto: r.oculto, apagado: r.apagado, curtido: r.curtido, lidoEm: r.lido_em, respondidoEm: r.respondido_em, respondidoPor: r.respondido_por, privadoEm: r.privado_em, privadoConversaId: r.privado_conversa_id,
  iaEstado: r.ia_estado, iaMotivo: r.ia_motivo, iaSugestao: r.ia_sugestao, iaAgendadaPara: r.ia_agendada_para, iaRespondidoEm: r.ia_respondido_em,
});
const MUDAVEIS: Record<keyof MudancaComentario, string> = {
  texto: 'texto', oculto: 'oculto', apagado: 'apagado', curtido: 'curtido', lidoEm: 'lido_em', respondidoEm: 'respondido_em', respondidoPor: 'respondido_por', privadoEm: 'privado_em', privadoConversaId: 'privado_conversa_id', anuncio: 'anuncio',
  iaEstado: 'ia_estado', iaMotivo: 'ia_motivo', iaSugestao: 'ia_sugestao', iaAgendadaPara: 'ia_agendada_para', iaRespondidoEm: 'ia_respondido_em',
};

export class ArmazemComentariosPostgres implements ArmazemComentarios {
  constructor(private readonly pool: pg.Pool) {}

  async config(empresaId: string): Promise<ConfigComentarios> {
    const { rows } = await this.pool.query<{ ligado: boolean; instagram: boolean; facebook: boolean; avisar: boolean; ia_responde: boolean; ia_regras: unknown; atualizado_em: Date; atualizado_por: string | null }>(
      'select * from sintonia.comentarios_config where empresa_id = $1', [empresaId]);
    const r = rows[0];
    return r
      ? { ligado: r.ligado, instagram: r.instagram, facebook: r.facebook, avisar: r.avisar, iaResponde: r.ia_responde, ia: normalizarRegras(r.ia_regras), atualizadoEm: r.atualizado_em, atualizadoPor: r.atualizado_por }
      : { ...CONFIG_PADRAO, ia: structuredClone(REGRAS_IA_PADRAO) };
  }
  async salvarConfig(empresaId: string, c: ConfigComentarios, por: string) {
    await this.pool.query(
      `insert into sintonia.comentarios_config (empresa_id, ligado, instagram, facebook, avisar, ia_responde, ia_regras, atualizado_em, atualizado_por)
       values ($1, $2, $3, $4, $5, $6, $7, now(), $8)
       on conflict (empresa_id) do update set ligado = excluded.ligado, instagram = excluded.instagram, facebook = excluded.facebook,
         avisar = excluded.avisar, ia_responde = excluded.ia_responde, ia_regras = excluded.ia_regras, atualizado_em = now(), atualizado_por = excluded.atualizado_por`,
      [empresaId, c.ligado, c.instagram, c.facebook, c.avisar, c.iaResponde, JSON.stringify(c.ia ?? REGRAS_IA_PADRAO), por]);
  }
  async guardarPost(p: Partial<PostComentado> & Pick<PostComentado, 'empresaId' | 'rede' | 'postId' | 'contaId'>) {
    await this.pool.query(
      `insert into sintonia.comentarios_posts (empresa_id, rede, post_id, conta_id, link, legenda, miniatura, anuncio, ad_id, publicado_em)
       values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
       on conflict (empresa_id, rede, post_id) do update set
         link = coalesce(excluded.link, comentarios_posts.link), legenda = coalesce(excluded.legenda, comentarios_posts.legenda),
         miniatura = coalesce(excluded.miniatura, comentarios_posts.miniatura), anuncio = comentarios_posts.anuncio or excluded.anuncio,
         ad_id = coalesce(excluded.ad_id, comentarios_posts.ad_id), publicado_em = coalesce(excluded.publicado_em, comentarios_posts.publicado_em), atualizado_em = now()`,
      [p.empresaId, p.rede, p.postId, p.contaId, p.link ?? null, p.legenda ?? null, p.miniatura ?? null, Boolean(p.anuncio), p.adId ?? null, p.publicadoEm ?? null]);
  }
  async posts(empresaId: string, chaves: Array<{ rede: RedeComentario; postId: string }>): Promise<PostComentado[]> {
    if (!chaves.length) return [];
    const { rows } = await this.pool.query<{ empresa_id: string; rede: RedeComentario; post_id: string; conta_id: string; link: string | null; legenda: string | null; miniatura: string | null; anuncio: boolean; ad_id: string | null; publicado_em: Date | null }>(
      `select p.* from sintonia.comentarios_posts p join unnest($2::text[], $3::text[]) as k(rede, post_id) on k.rede = p.rede and k.post_id = p.post_id where p.empresa_id = $1`,
      [empresaId, chaves.map((c) => c.rede), chaves.map((c) => c.postId)]);
    return rows.map((r) => ({ empresaId: r.empresa_id, rede: r.rede, postId: r.post_id, contaId: r.conta_id, link: r.link, legenda: r.legenda, miniatura: r.miniatura, anuncio: r.anuncio, adId: r.ad_id, publicadoEm: r.publicado_em }));
  }
  async guardar(c: NovoComentario) {
    const { rows } = await this.pool.query<Linha>(
      `insert into ${T} (id, empresa_id, rede, conta_id, unidade, comentario_id, post_id, pai_id, tipo, autor_id, autor_nome, autor_usuario, da_loja, autor_equipe, texto, em, anuncio, oculto, lido_em, respondido_em, respondido_por)
       values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19, $20, $21)
       on conflict (empresa_id, rede, comentario_id) do nothing returning ${COLUNAS}`,
      [randomUUID(), c.empresaId, c.rede, c.contaId, c.unidade, c.comentarioId, c.postId, c.paiId, c.tipo, c.autorId, c.autorNome, c.autorUsuario, c.daLoja, c.autorEquipe, c.texto, c.em, c.anuncio,
        Boolean(c.oculto), c.lidoEm ?? null, c.respondidoEm ?? null, c.respondidoPor ?? null]);
    if (rows[0]) return { comentario: daLinha(rows[0]), novo: true };
    const ja = await this.porIdExterno(c.empresaId, c.rede, c.comentarioId);
    return { comentario: ja!, novo: false };
  }
  async buscar(id: string) {
    if (!/^[0-9a-f-]{36}$/i.test(id)) return undefined;
    const { rows } = await this.pool.query<Linha>(`select ${COLUNAS} from ${T} where id = $1`, [id]);
    return rows[0] ? daLinha(rows[0]) : undefined;
  }
  async porIdExterno(empresaId: string, rede: RedeComentario, comentarioId: string) {
    const { rows } = await this.pool.query<Linha>(`select ${COLUNAS} from ${T} where empresa_id = $1 and rede = $2 and comentario_id = $3`, [empresaId, rede, comentarioId]);
    return rows[0] ? daLinha(rows[0]) : undefined;
  }
  async listar(empresaId: string, limite: number) {
    const { rows } = await this.pool.query<Linha>(`select ${COLUNAS} from ${T} where empresa_id = $1 order by em desc limit $2`, [empresaId, limite]);
    return rows.map(daLinha);
  }
  async atualizar(id: string, m: MudancaComentario) {
    const campos = (Object.keys(m) as Array<keyof MudancaComentario>).filter((k) => m[k] !== undefined && MUDAVEIS[k]);
    if (!campos.length) return this.buscar(id);
    const { rows } = await this.pool.query<Linha>(
      `update ${T} set ${campos.map((k, i) => `${MUDAVEIS[k]} = $${i + 2}`).join(', ')} where id = $1 returning ${COLUNAS}`,
      [id, ...campos.map((k) => m[k])]);
    return rows[0] ? daLinha(rows[0]) : undefined;
  }
  async marcarLidos(empresaId: string, ids: string[], em: Date) {
    if (!ids.length) return 0;
    const r = await this.pool.query(`update ${T} set lido_em = $3 where empresa_id = $1 and id = any($2::uuid[]) and lido_em is null`, [empresaId, ids, em]);
    return r.rowCount ?? 0;
  }
  async pegarIaVencidos(empresaId: string, agora: Date, limite: number) {
    await this.pool.query(
      `update ${T} set ia_estado = 'equipe', ia_motivo = $3 where empresa_id = $1 and ia_estado = 'respondendo' and ia_agendada_para < $2`,
      [empresaId, new Date(agora.getTime() - IA_PRESA_MS), MOTIVO_PRESA]);
    // "for update skip locked": dois servidores (ou duas voltas do relógio) nunca pegam o mesmo comentário.
    const { rows } = await this.pool.query<Linha>(
      `with pegos as (
         update ${T} set ia_estado = 'respondendo' where id in (
           select id from ${T} where empresa_id = $1 and ia_estado = 'agendada' and ia_agendada_para <= $2
           order by ia_agendada_para, criado_em limit $3 for update skip locked)
         returning ${COLUNAS}, criado_em)
       select ${COLUNAS} from pegos order by ia_agendada_para, criado_em`,
      [empresaId, agora, limite]);
    return rows.map(daLinha);
  }
  async contarRespostasIa(empresaId: string, f: FiltroRespostasIa) {
    const { rows } = await this.pool.query<{ n: string }>(
      `select count(*) as n from ${T} where empresa_id = $1 and rede = $2 and ia_respondido_em >= $3 and ($4::text is null or post_id = $4) and ($5::text is null or autor_id = $5)`,
      [empresaId, f.rede, f.desde, f.postId ?? null, f.autorId ?? null]);
    return Number(rows[0]?.n ?? 0);
  }
}
