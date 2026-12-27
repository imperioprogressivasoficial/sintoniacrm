import { ErroMeta } from '../channels/meta.js';
import { GRAPH_FACEBOOK, GRAPH_INSTAGRAM, type ContaSocial } from '../channels/meta-social.js';

/**
 * comentarios: comentários e menções do Instagram e da Página do Facebook, pela Graph API.
 *
 * Webhooks (mesmas URLs do Direct/Messenger: /webhook/instagram e /webhook/messenger, assinatura X-Hub-Signature-256):
 *   Instagram  object "instagram", entry[].changes[] field "comments" (value: id, text, from{id,username}, media{id,media_product_type,ad_id,ad_title}, parent_id)
 *              e field "mentions" (value: media_id, comment_id): a conta foi marcada (@) num comentário ou legenda.
 *   Facebook   object "page", entry[].changes[] field "feed" com value.item = "comment"
 *              (value: comment_id, post_id, parent_id, message, from{id,name}, created_time, verb add|edited|remove|hide|unhide, post{...}).
 * Ações: responder em público, responder no privado (Private Replies), ocultar/mostrar, curtir (só Facebook).
 * Docs: https://developers.facebook.com/docs/instagram-platform/webhooks e /docs/graph-api/webhooks/reference/page/#feed
 */

export type RedeComentario = 'instagram' | 'facebook';
export type TipoComentario = 'comentario' | 'mencao';
export type AcaoComentario = 'novo' | 'editado' | 'removido' | 'oculto' | 'mostrado';

export interface PostLido {
  postId: string;
  link?: string;
  legenda?: string;
  miniatura?: string;
  anuncio: boolean;
  adId?: string;
  adTitulo?: string;
  em?: Date;
}

export interface ComentarioLido {
  rede: RedeComentario;
  contaId: string;
  comentarioId: string;
  postId: string;
  paiId?: string;
  tipo: TipoComentario;
  autorId?: string;
  autorNome?: string;
  autorUsuario?: string;
  daLoja: boolean;
  texto: string;
  em: Date;
  anuncio: boolean;
  oculto?: boolean;
  acao: AcaoComentario;
  post?: PostLido;
}

/** Menção que ainda precisa ser lida na Graph API (o webhook só traz os ids). */
export interface MencaoPendente {
  contaId: string;
  mediaId: string;
  comentarioId?: string;
}

type Obj = Record<string, unknown>;
const obj = (v: unknown): Obj | undefined => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Obj) : undefined);
const str = (v: unknown): string | undefined => (typeof v === 'string' && v.trim() ? v : typeof v === 'number' ? String(v) : undefined);
const lista = (v: unknown): Obj[] => (Array.isArray(v) ? v.map(obj).filter((x): x is Obj => Boolean(x)) : []);
const dados = (v: unknown): Obj[] => lista(obj(v)?.data);

/** Data da Meta: segundos, milissegundos ou "2026-11-20T14:03:11+0000". */
export function dataMeta(v: unknown, padrao = new Date()): Date {
  if (typeof v === 'number' && Number.isFinite(v) && v > 0) return new Date(v < 1e12 ? v * 1000 : v);
  const t = str(v);
  if (!t) return padrao;
  if (/^\d+$/.test(t)) return dataMeta(Number(t), padrao);
  const d = new Date(t.replace(/([+-]\d{2})(\d{2})$/, '$1:$2'));
  return Number.isNaN(d.getTime()) ? padrao : d;
}

export const legendaCurta = (t?: string) => (t ? t.replace(/\s+/g, ' ').trim().slice(0, 300) || undefined : undefined);

/** Post do Facebook é anúncio? Publicação "escura" (só existe como anúncio) ou impulsionamento ativo. */
const fbAnuncio = (p: Obj | undefined) => Boolean(p && (p.is_published === false || /^(active|extendable)$/i.test(str(p.promotion_status) ?? '')));

/**
 * Lê os comentários do corpo do webhook. `rede` = de qual URL veio (o object precisa bater).
 * Eventos que não são de comentário (mensagens, reações, posts novos) são ignorados aqui.
 */
export function lerWebhookComentarios(corpo: unknown, rede: RedeComentario, agora = new Date()): { comentarios: ComentarioLido[]; mencoes: MencaoPendente[] } {
  const c = obj(corpo);
  const comentarios: ComentarioLido[] = [];
  const mencoes: MencaoPendente[] = [];
  const esperado = rede === 'facebook' ? 'page' : 'instagram';
  if (!c || c.object !== esperado || !Array.isArray(c.entry)) return { comentarios, mencoes };
  for (const e of lista(c.entry)) {
    const conta = str(e.id);
    if (!conta) continue;
    for (const mud of lista(e.changes)) {
      const campo = str(mud.field);
      const v = obj(mud.value);
      if (!v) continue;
      if (rede === 'instagram' && campo === 'comments') {
        const id = str(v.id);
        const media = obj(v.media);
        const postId = str(media?.id) ?? str(v.media_id);
        const texto = str(v.text);
        if (!id || !postId || texto === undefined) continue;
        const de = obj(v.from);
        const adId = str(media?.ad_id);
        const anuncio = Boolean(adId) || str(media?.media_product_type)?.toUpperCase() === 'AD';
        const autorId = str(de?.id);
        comentarios.push({
          rede, contaId: conta, comentarioId: id, postId, tipo: 'comentario',
          ...(str(v.parent_id) ? { paiId: str(v.parent_id) } : {}),
          ...(autorId ? { autorId } : {}),
          ...(str(de?.username) ? { autorUsuario: str(de?.username) } : {}),
          daLoja: Boolean(autorId && autorId === conta),
          texto, em: dataMeta(v.timestamp ?? e.time, agora), anuncio, acao: 'novo',
          post: { postId, anuncio, ...(adId ? { adId } : {}), ...(str(media?.ad_title) ? { adTitulo: str(media?.ad_title) } : {}) },
        });
      } else if (rede === 'instagram' && campo === 'mentions') {
        const mediaId = str(v.media_id);
        if (mediaId) mencoes.push({ contaId: conta, mediaId, ...(str(v.comment_id) ? { comentarioId: str(v.comment_id) } : {}) });
      } else if (rede === 'facebook' && campo === 'feed' && str(v.item) === 'comment') {
        const id = str(v.comment_id);
        const postId = str(v.post_id) ?? str(obj(v.post)?.id);
        if (!id || !postId) continue;
        const verbo = str(v.verb) ?? 'add';
        const acao: AcaoComentario = verbo === 'remove' ? 'removido' : verbo === 'hide' ? 'oculto' : verbo === 'unhide' ? 'mostrado' : verbo === 'edited' ? 'editado' : 'novo';
        const de = obj(v.from);
        const post = obj(v.post);
        const anuncio = fbAnuncio(post);
        const paiId = str(v.parent_id);
        const autorId = str(de?.id);
        comentarios.push({
          rede, contaId: conta, comentarioId: id, postId, tipo: 'comentario',
          // No Facebook, comentário direto no post traz parent_id = o próprio post: não é resposta a outro comentário.
          ...(paiId && paiId !== postId ? { paiId } : {}),
          ...(autorId ? { autorId } : {}),
          ...(str(de?.name) ? { autorNome: str(de?.name) } : {}),
          daLoja: Boolean(autorId && autorId === conta),
          texto: str(v.message) ?? (str(v.photo) ? '[foto]' : str(v.video) ? '[vídeo]' : ''),
          em: dataMeta(v.created_time ?? e.time, agora), anuncio, acao,
          post: { postId, anuncio, ...(str(post?.permalink_url) ? { link: str(post?.permalink_url) } : {}) },
        });
      }
    }
  }
  return { comentarios, mencoes };
}

// ---------------------------------------------------------------- Graph API

const EXPLICACOES: Record<number, string> = {
  190: 'o token de acesso venceu ou é inválido (troque em Conexões)',
  10: 'falta a permissão (instagram_manage_comments / pages_manage_engagement) ou o prazo da Meta passou',
  200: 'permissão negada: confira as permissões do app (instagram_manage_comments, pages_manage_engagement, pages_read_engagement)',
  100: 'a Meta não aceitou o pedido (o comentário pode ter sido apagado)',
  368: 'a Meta bloqueou a ação por um tempo (muitas ações seguidas)',
};

async function erroGraph(resp: Response, acao: string): Promise<ErroMeta> {
  const bruto = await resp.text().catch(() => '');
  let codigo: number | undefined;
  let sub: number | undefined;
  let msg = bruto.slice(0, 300);
  try {
    const j = JSON.parse(bruto) as { error?: { message?: string; code?: number; error_subcode?: number } };
    codigo = j.error?.code;
    sub = j.error?.error_subcode;
    msg = j.error?.message ?? msg;
  } catch {
    /* não era JSON */
  }
  // Private Replies: passou de 7 dias ou o comentário já recebeu uma resposta no privado.
  if (sub === 2018108 || sub === 2534023 || /already.*repl/i.test(msg)) return new ErroMeta('A Meta não deixou responder no privado: este comentário já recebeu uma resposta no privado ou passou do prazo (7 dias).', resp.status, codigo);
  const exp = codigo !== undefined ? EXPLICACOES[codigo] : undefined;
  return new ErroMeta(`A Meta recusou ${acao}${exp ? `: ${exp}` : ''}. (${resp.status}${codigo ? `, código ${codigo}` : ''}) ${msg}`.slice(0, 500), resp.status, codigo);
}

export interface ContaComentarios extends ContaSocial {
  rede: RedeComentario;
}

/** Prazo da Meta para a resposta no privado (Private Replies): 7 dias depois do comentário. */
export const PRAZO_PRIVADO_MS = 7 * 24 * 3600_000;

export class GraphComentarios {
  constructor(
    private readonly conta: ContaComentarios,
    private readonly fetchFn: typeof fetch = fetch,
  ) {}

  /** Instagram com login do Instagram (token "IG...") usa graph.instagram.com; o resto, graph.facebook.com. */
  private get base() {
    return this.conta.rede === 'instagram' && this.conta.token.startsWith('IG') ? GRAPH_INSTAGRAM : GRAPH_FACEBOOK;
  }

  private async pedir<T>(caminho: string, init: { method: string; corpo?: Record<string, unknown> }, acao: string): Promise<T> {
    const resp = await this.fetchFn(`${this.base}/${caminho}`, {
      method: init.method,
      headers: { authorization: `Bearer ${this.conta.token}`, ...(init.corpo ? { 'content-type': 'application/json' } : {}) },
      ...(init.corpo ? { body: JSON.stringify(init.corpo) } : {}),
      signal: AbortSignal.timeout(30_000),
    });
    if (!resp.ok) throw await erroGraph(resp, acao);
    const t = await resp.text();
    return (t ? JSON.parse(t) : {}) as T;
  }

  /** Resposta pública. Instagram: /{comment}/replies (menção: /{conta}/mentions). Facebook: /{comment}/comments. */
  async responder(c: { comentarioId: string; tipo: TipoComentario; postId: string }, texto: string): Promise<{ id: string }> {
    const id = encodeURIComponent(c.comentarioId);
    if (this.conta.rede === 'instagram' && c.tipo === 'mencao') {
      const r = await this.pedir<{ id?: string }>(`${encodeURIComponent(this.conta.contaId)}/mentions`, { method: 'POST', corpo: { media_id: c.postId, ...(c.comentarioId.startsWith('legenda-') ? {} : { comment_id: c.comentarioId }), message: texto } }, 'a resposta à menção');
      return { id: r.id ?? '' };
    }
    const caminho = this.conta.rede === 'instagram' ? `${id}/replies` : `${id}/comments`;
    const r = await this.pedir<{ id?: string }>(caminho, { method: 'POST', corpo: { message: texto } }, 'a resposta ao comentário');
    return { id: r.id ?? '' };
  }

  /**
   * Resposta no privado (Private Replies): abre a conversa no Direct/Messenger com quem comentou.
   * Sai pelo mesmo caminho das mensagens: Facebook = /{PAGE}/messages; Instagram = /{IG_ID}/messages (login do Instagram)
   * ou /{PAGE ligada}/messages (login do Facebook). A Meta devolve o id da pessoa no Messenger/Direct (PSID/IGSID).
   */
  async responderPrivado(comentarioId: string, texto: string): Promise<{ recipientId: string; messageId: string }> {
    const quem = this.conta.rede === 'facebook' || this.base === GRAPH_INSTAGRAM ? this.conta.contaId : (this.conta.pageId ?? 'me');
    const r = await this.pedir<{ recipient_id?: string; message_id?: string }>(`${encodeURIComponent(quem)}/messages`, { method: 'POST', corpo: { recipient: { comment_id: comentarioId }, message: { text: texto } } }, 'a resposta no privado');
    if (!r.recipient_id) throw new ErroMeta('A Meta enviou a resposta no privado, mas não disse quem é a pessoa. Veja a conversa no app da rede.', 502);
    return { recipientId: r.recipient_id, messageId: r.message_id ?? '' };
  }

  /** Ocultar ou mostrar. Instagram: hide=true|false. Facebook: is_hidden=true|false. */
  async ocultar(comentarioId: string, ocultar: boolean): Promise<void> {
    const campo = this.conta.rede === 'instagram' ? 'hide' : 'is_hidden';
    await this.pedir(`${encodeURIComponent(comentarioId)}`, { method: 'POST', corpo: { [campo]: ocultar } }, ocultar ? 'ocultar o comentário' : 'mostrar o comentário');
  }

  /** Curtir como a Página (só Facebook: o Instagram não deixa curtir comentário pela API). */
  async curtir(comentarioId: string, curtir: boolean): Promise<void> {
    if (this.conta.rede !== 'facebook') throw new ErroMeta('O Instagram não deixa curtir comentários por aplicativos: curta pelo app do Instagram.', 400);
    await this.pedir(`${encodeURIComponent(comentarioId)}/likes`, { method: curtir ? 'POST' : 'DELETE' }, 'a curtida');
  }

  /** Comentários das últimas publicações (para trazer o que já existe ao ligar). */
  async recentes(posts = 10, agora = new Date()): Promise<{ posts: PostLido[]; comentarios: ComentarioLido[] }> {
    const n = Math.min(25, Math.max(1, posts));
    return this.conta.rede === 'instagram' ? this.recentesInstagram(n, agora) : this.recentesFacebook(n, agora);
  }

  private async recentesInstagram(n: number, agora: Date) {
    const conta = this.conta.contaId;
    const campos = 'id,caption,permalink,media_type,media_url,thumbnail_url,timestamp,media_product_type,comments.limit(50){id,text,timestamp,username,from,hidden,replies{id,text,timestamp,username,from}}';
    const j = await this.pedir<Obj>(`${encodeURIComponent(conta)}/media?fields=${encodeURIComponent(campos)}&limit=${n}`, { method: 'GET' }, 'a leitura das publicações');
    const posts: PostLido[] = [];
    const comentarios: ComentarioLido[] = [];
    for (const m of dados(j)) {
      const postId = str(m.id);
      if (!postId) continue;
      const anuncio = str(m.media_product_type)?.toUpperCase() === 'AD';
      const post: PostLido = {
        postId, anuncio,
        ...(str(m.permalink) ? { link: str(m.permalink) } : {}),
        ...(legendaCurta(str(m.caption)) ? { legenda: legendaCurta(str(m.caption)) } : {}),
        ...((str(m.thumbnail_url) ?? str(m.media_url)) ? { miniatura: str(m.thumbnail_url) ?? str(m.media_url) } : {}),
        em: dataMeta(m.timestamp, agora),
      };
      posts.push(post);
      const um = (x: Obj, paiId?: string) => {
        const id = str(x.id);
        if (!id) return;
        const de = obj(x.from);
        const autorId = str(de?.id);
        const usuario = str(x.username) ?? str(de?.username);
        comentarios.push({
          rede: 'instagram', contaId: conta, comentarioId: id, postId, tipo: 'comentario',
          ...(paiId ? { paiId } : {}), ...(autorId ? { autorId } : {}), ...(usuario ? { autorUsuario: usuario } : {}),
          daLoja: Boolean(autorId && autorId === conta), texto: str(x.text) ?? '', em: dataMeta(x.timestamp, agora), anuncio,
          oculto: x.hidden === true, acao: 'novo',
        });
      };
      for (const cm of dados(m.comments)) {
        um(cm);
        for (const r of dados(cm.replies)) um(r, str(cm.id));
      }
    }
    return { posts, comentarios };
  }

  private async recentesFacebook(n: number, agora: Date) {
    const conta = this.conta.contaId;
    const campos = 'id,message,permalink_url,full_picture,created_time,is_published,promotion_status,comments.limit(50){id,message,from,created_time,is_hidden,comments.limit(25){id,message,from,created_time,is_hidden}}';
    const j = await this.pedir<Obj>(`${encodeURIComponent(conta)}/feed?fields=${encodeURIComponent(campos)}&limit=${n}`, { method: 'GET' }, 'a leitura das publicações');
    const posts: PostLido[] = [];
    const comentarios: ComentarioLido[] = [];
    for (const p of dados(j)) {
      const postId = str(p.id);
      if (!postId) continue;
      const anuncio = fbAnuncio(p);
      posts.push({
        postId, anuncio,
        ...(str(p.permalink_url) ? { link: str(p.permalink_url) } : {}),
        ...(legendaCurta(str(p.message)) ? { legenda: legendaCurta(str(p.message)) } : {}),
        ...(str(p.full_picture) ? { miniatura: str(p.full_picture) } : {}),
        em: dataMeta(p.created_time, agora),
      });
      const um = (x: Obj, paiId?: string) => {
        const id = str(x.id);
        if (!id) return;
        const de = obj(x.from);
        const autorId = str(de?.id);
        comentarios.push({
          rede: 'facebook', contaId: conta, comentarioId: id, postId, tipo: 'comentario',
          ...(paiId ? { paiId } : {}), ...(autorId ? { autorId } : {}), ...(str(de?.name) ? { autorNome: str(de?.name) } : {}),
          daLoja: Boolean(autorId && autorId === conta), texto: str(x.message) ?? '', em: dataMeta(x.created_time, agora), anuncio,
          oculto: x.is_hidden === true, acao: 'novo',
        });
      };
      for (const cm of dados(p.comments)) {
        um(cm);
        for (const r of dados(cm.comments)) um(r, str(cm.id));
      }
    }
    return { posts, comentarios };
  }

  /** Menção (@conta) num comentário ou legenda de outra pessoa: o webhook só traz os ids, o resto vem daqui. */
  async mencao(m: MencaoPendente, agora = new Date()): Promise<ComentarioLido | undefined> {
    const conta = encodeURIComponent(this.conta.contaId);
    const mediaCampos = 'id,caption,permalink,media_url,thumbnail_url,timestamp,username';
    if (m.comentarioId) {
      const campo = `mentioned_comment.comment_id(${m.comentarioId}){id,text,timestamp,username,media{${mediaCampos}}}`;
      const j = await this.pedir<Obj>(`${conta}?fields=${encodeURIComponent(campo)}`, { method: 'GET' }, 'a leitura da menção');
      const c = obj(j.mentioned_comment);
      if (!c) return undefined;
      const media = obj(c.media);
      return {
        rede: 'instagram', contaId: m.contaId, comentarioId: str(c.id) ?? m.comentarioId, postId: str(media?.id) ?? m.mediaId, tipo: 'mencao',
        ...(str(c.username) ? { autorUsuario: str(c.username) } : {}),
        daLoja: false, texto: str(c.text) ?? '[menção]', em: dataMeta(c.timestamp, agora), anuncio: false, acao: 'novo',
        post: { postId: str(media?.id) ?? m.mediaId, anuncio: false, ...(str(media?.permalink) ? { link: str(media?.permalink) } : {}), ...(legendaCurta(str(media?.caption)) ? { legenda: legendaCurta(str(media?.caption)) } : {}), ...((str(media?.thumbnail_url) ?? str(media?.media_url)) ? { miniatura: str(media?.thumbnail_url) ?? str(media?.media_url) } : {}) },
      };
    }
    const campo = `mentioned_media.media_id(${m.mediaId}){${mediaCampos}}`;
    const j = await this.pedir<Obj>(`${conta}?fields=${encodeURIComponent(campo)}`, { method: 'GET' }, 'a leitura da menção');
    const media = obj(j.mentioned_media);
    if (!media) return undefined;
    return {
      rede: 'instagram', contaId: m.contaId, comentarioId: `legenda-${m.mediaId}`, postId: m.mediaId, tipo: 'mencao',
      ...(str(media.username) ? { autorUsuario: str(media.username) } : {}),
      daLoja: false, texto: str(media.caption) ?? '[marcou a loja numa publicação]', em: dataMeta(media.timestamp, agora), anuncio: false, acao: 'novo',
      post: { postId: m.mediaId, anuncio: false, ...(str(media.permalink) ? { link: str(media.permalink) } : {}), ...(legendaCurta(str(media.caption)) ? { legenda: legendaCurta(str(media.caption)) } : {}), ...((str(media.thumbnail_url) ?? str(media.media_url)) ? { miniatura: str(media.thumbnail_url) ?? str(media.media_url) } : {}) },
    };
  }

  /** Legenda, link e miniatura de uma publicação (o webhook não traz). */
  async post(postId: string, agora = new Date()): Promise<PostLido | undefined> {
    const id = encodeURIComponent(postId);
    if (this.conta.rede === 'instagram') {
      const m = await this.pedir<Obj>(`${id}?fields=id,caption,permalink,media_url,thumbnail_url,timestamp,media_product_type`, { method: 'GET' }, 'a leitura da publicação');
      return {
        postId, anuncio: str(m.media_product_type)?.toUpperCase() === 'AD',
        ...(str(m.permalink) ? { link: str(m.permalink) } : {}), ...(legendaCurta(str(m.caption)) ? { legenda: legendaCurta(str(m.caption)) } : {}),
        ...((str(m.thumbnail_url) ?? str(m.media_url)) ? { miniatura: str(m.thumbnail_url) ?? str(m.media_url) } : {}), em: dataMeta(m.timestamp, agora),
      };
    }
    const p = await this.pedir<Obj>(`${id}?fields=id,message,permalink_url,full_picture,created_time,is_published,promotion_status`, { method: 'GET' }, 'a leitura da publicação');
    return {
      postId, anuncio: fbAnuncio(p),
      ...(str(p.permalink_url) ? { link: str(p.permalink_url) } : {}), ...(legendaCurta(str(p.message)) ? { legenda: legendaCurta(str(p.message)) } : {}),
      ...(str(p.full_picture) ? { miniatura: str(p.full_picture) } : {}), em: dataMeta(p.created_time, agora),
    };
  }
}
