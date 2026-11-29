import { randomUUID } from 'node:crypto';
import { identificadorSocial } from '../channels/meta-social.js';
import type { MensagemRecebida } from '../channels/tipos.js';
import type { Conversa } from '../domain.js';
import type { Origem } from '../rastreio/armazem.js';
import type { Repositorio } from '../store/repositorio.js';
import type { ArmazemComentarios, Comentario, ConfigComentarios, PostComentado } from './armazem.js';
import { GraphComentarios, legendaCurta, lerWebhookComentarios, PRAZO_PRIVADO_MS, type ComentarioLido, type ContaComentarios, type RedeComentario } from './meta-comentarios.js';

/**
 * comentarios (dono 29/11, teste): a aba "Comentários" (ao lado de Conversas, Grupos e Equipe).
 * Recebe os comentários do Instagram e da Página do Facebook (webhook e "Buscar comentários recentes"), e faz
 * as ações da equipe: responder em público, responder no privado (vira conversa em Conversas), ocultar, curtir, lido.
 * A Serena só SUGERE a resposta nesta fase ("IA responde comentários" fica guardado, desligado).
 * "Lido" é da loja (vale para todos), como uma caixa de entrada compartilhada.
 */

export interface ContaParaComentarios extends ContaComentarios {
  unidade: string;
  /** canalId da conta (ig-<id> / fb-<id>): a conversa do privado cai nele. */
  canalId: string;
}

export interface QuemAge {
  id?: string;
  nome: string;
}

export interface DependenciasComentarios {
  empresaId: string;
  armazem: ArmazemComentarios;
  /** Conta da rede ligada em Conexões (Instagram Direct / Facebook Messenger), com token e unidade. */
  conta: (rede: RedeComentario) => ContaParaComentarios | undefined;
  fetchFn?: typeof fetch;
  agora?: () => Date;
  log?: (msg: string, extra?: unknown) => void;
  /** Aviso no sino de quem vê a unidade (agrupado: um item só que se atualiza). */
  avisar?: (a: { titulo: string; texto: string; unidade: string }) => Promise<unknown>;
  /** A Serena sugere uma resposta curta para o comentário. Ausente = IA desligada. */
  sugerir?: (p: { rede: RedeComentario; autor: string; texto: string; legenda?: string; anuncio: boolean; respostaPrivada: boolean }) => Promise<string>;
  /** Resposta no privado vira conversa (Direct/Messenger) em Conversas. */
  conversas?: {
    /** A conta da rede está entre os números da Sintonia (as mensagens dela entram em Conversas)? */
    temCanal(canalId: string): boolean;
    /** Grava mensagens sem chamar a IA (como o histórico): Sintonia.importarHistorico. */
    importar(m: MensagemRecebida[]): Promise<unknown>;
    repo: Pick<Repositorio, 'listarConversas' | 'adicionarMensagem' | 'registrarEnviadoPorNos' | 'registrarEvento' | 'salvarConversa'>;
    comConversa(id: string, fn: (c: Conversa) => Promise<void>): Promise<unknown>;
    /** Origem do lead (src/rastreio): Instagram / Facebook, ou Anúncio (Meta) quando o post é anúncio. */
    gravarOrigem?: (conversaId: string, toque: 'primeiro' | 'ultimo', o: Origem, modo: 'sobre_ia' | 'substituir') => Promise<boolean>;
  };
}

export class ErroComentario extends Error {
  constructor(mensagem: string, readonly statusCode = 400) {
    super(mensagem);
  }
}

const NOME_REDE: Record<RedeComentario, string> = { instagram: 'Instagram', facebook: 'Facebook' };
/** Ao trazer os comentários antigos: só os das últimas 48 h entram como não lidos (o resto entra lido). */
const NOVO_NA_BUSCA_MS = 48 * 3600_000;
const LIMITE_LISTA = 1000;

/** Como o comentário aparece na tela. */
export interface ComentarioTela {
  id: string;
  rede: RedeComentario;
  tipo: Comentario['tipo'];
  postId: string;
  paiId: string | null;
  autor: string;
  autorUsuario: string | null;
  texto: string;
  em: Date;
  anuncio: boolean;
  oculto: boolean;
  curtido: boolean;
  lido: boolean;
  respondido: boolean;
  respondidoPor: string | null;
  privado: boolean;
  privadoConversaId: string | null;
  /** Ainda dá para responder no privado (comentário, dentro dos 7 dias, sem resposta privada). */
  podePrivado: boolean;
  podeOcultar: boolean;
  podeCurtir: boolean;
  respostas: Array<{ id: string; texto: string; em: Date; quem: string }>;
  emRespostaA: string | null;
}

export interface FiltroLista {
  rede?: RedeComentario;
  semResposta?: boolean;
  naoLidos?: boolean;
  busca?: string;
  postId?: string;
}

const nomeDoAutor = (c: Pick<Comentario, 'autorNome' | 'autorUsuario'>) => c.autorNome ?? (c.autorUsuario ? `@${c.autorUsuario}` : 'Pessoa');

export class Comentarios {
  private readonly agora: () => Date;
  private readonly log: (msg: string, extra?: unknown) => void;
  private buscando: Promise<unknown> | undefined;

  constructor(readonly d: DependenciasComentarios) {
    this.agora = d.agora ?? (() => new Date());
    this.log = d.log ?? (() => {});
  }

  config(): Promise<ConfigComentarios> {
    return this.d.armazem.config(this.d.empresaId);
  }

  /** Grava a configuração. Ao ligar, traz os comentários recentes por trás. */
  async salvarConfig(c: ConfigComentarios, por: string): Promise<{ buscando: boolean }> {
    const antes = await this.config();
    await this.d.armazem.salvarConfig(this.d.empresaId, { ...c, iaResponde: false /* ainda não: só sugere */ }, por);
    if (c.ligado && !antes.ligado) {
      this.buscarPorTras();
      return { buscando: true };
    }
    return { buscando: false };
  }

  get emBusca(): boolean {
    return Boolean(this.buscando);
  }

  buscarPorTras(): void {
    if (this.buscando) return;
    this.buscando = this.buscarRecentes()
      .catch((e) => this.log('Comentários: falha ao buscar os recentes', String(e)))
      .finally(() => (this.buscando = undefined));
  }

  /** Espera a busca por trás terminar (testes). */
  async ocioso(): Promise<void> {
    await this.buscando;
  }

  private redesLigadas(c: ConfigComentarios): RedeComentario[] {
    return (['instagram', 'facebook'] as const).filter((r) => c[r]);
  }

  /** Link e miniatura só https (vão para a tela como endereço de imagem/link). */
  private guardarPost(p: Parameters<ArmazemComentarios['guardarPost']>[0]) {
    const https = (u?: string | null) => (u && /^https:\/\/[^\s"'<>]+$/.test(u) ? u.slice(0, 1500) : undefined);
    return this.d.armazem.guardarPost({ ...p, link: https(p.link), miniatura: https(p.miniatura) });
  }

  private graph(conta: ContaParaComentarios) {
    return new GraphComentarios(conta, this.d.fetchFn);
  }

  // ---------------------------------------------------------------- entrada

  /**
   * Corpo do webhook do Instagram (object "instagram") ou do Messenger/Página (object "page"), já com a assinatura conferida.
   * Desligado (ou a rede desmarcada) = ignora. Volta quantos comentários novos entraram.
   */
  async aoWebhook(corpo: unknown, rede: RedeComentario): Promise<number> {
    const cfg = await this.config();
    if (!cfg.ligado || !cfg[rede]) return 0;
    const conta = this.d.conta(rede);
    if (!conta) return 0;
    const agora = this.agora();
    const { comentarios, mencoes } = lerWebhookComentarios(corpo, rede, agora);
    for (const m of mencoes) {
      if (m.contaId !== conta.contaId) continue;
      const lido = await this.graph(conta).mencao(m, agora).catch((e) => {
        this.log('Comentários: menção sem detalhes na Graph API', String(e));
        return undefined;
      });
      if (lido) comentarios.push(lido);
    }
    let n = 0;
    for (const c of comentarios) {
      if (c.contaId !== conta.contaId) continue;
      if (await this.processar(c, conta, 'webhook', cfg)) n++;
    }
    return n;
  }

  /** "Buscar comentários recentes": as últimas publicações de cada conta ligada. */
  async buscarRecentes(posts = 10): Promise<{ redes: Array<{ rede: RedeComentario; novos: number; erro?: string }> }> {
    const cfg = await this.config();
    const redes: Array<{ rede: RedeComentario; novos: number; erro?: string }> = [];
    for (const rede of this.redesLigadas(cfg)) {
      const conta = this.d.conta(rede);
      if (!conta) {
        redes.push({ rede, novos: 0, erro: `${rede === 'instagram' ? 'Instagram Direct' : 'Facebook Messenger'} não está ligado em Conexões.` });
        continue;
      }
      try {
        const r = await this.graph(conta).recentes(posts, this.agora());
        for (const p of r.posts) await this.guardarPost({ empresaId: this.d.empresaId, rede, contaId: conta.contaId, ...p, publicadoEm: p.em ?? null });
        // Os comentários antes das respostas (a resposta da loja marca o comentário como respondido).
        const ordem = [...r.comentarios].sort((a, b) => Number(Boolean(a.paiId)) - Number(Boolean(b.paiId)) || a.em.getTime() - b.em.getTime());
        let novos = 0;
        for (const c of ordem) if (await this.processar(c, conta, 'busca', cfg)) novos++;
        redes.push({ rede, novos });
      } catch (e) {
        redes.push({ rede, novos: 0, erro: String((e as Error).message ?? e).slice(0, 300) });
      }
    }
    return { redes };
  }

  /** Grava um comentário lido da Meta. Volta true se é novo. */
  private async processar(l: ComentarioLido, conta: ContaParaComentarios, modo: 'webhook' | 'busca', cfg: ConfigComentarios): Promise<boolean> {
    const e = this.d.empresaId;
    const agora = this.agora();
    if (l.post) {
      await this.guardarPost({ empresaId: e, rede: l.rede, contaId: conta.contaId, postId: l.post.postId, anuncio: l.post.anuncio, link: l.post.link, legenda: l.post.legenda, miniatura: l.post.miniatura, adId: l.post.adId, ...(l.post.adTitulo && !l.post.legenda ? { legenda: legendaCurta(l.post.adTitulo) } : {}) });
      if (modo === 'webhook') await this.completarPost(l, conta);
    }
    const ja = await this.d.armazem.porIdExterno(e, l.rede, l.comentarioId);
    if (l.acao === 'removido') {
      if (ja && !ja.apagado) await this.d.armazem.atualizar(ja.id, { apagado: true });
      return false;
    }
    if (l.acao === 'oculto' || l.acao === 'mostrado') {
      if (ja) await this.d.armazem.atualizar(ja.id, { oculto: l.acao === 'oculto' });
      return false;
    }
    if (ja) {
      const m: Parameters<ArmazemComentarios['atualizar']>[1] = {};
      if (l.acao === 'editado' && l.texto && l.texto !== ja.texto) m.texto = l.texto;
      if (l.oculto !== undefined && l.oculto !== ja.oculto) m.oculto = l.oculto;
      if (l.anuncio && !ja.anuncio) m.anuncio = true;
      if (Object.keys(m).length) await this.d.armazem.atualizar(ja.id, m);
      return false;
    }
    const lido = l.daLoja || (modo === 'busca' && agora.getTime() - l.em.getTime() > NOVO_NA_BUSCA_MS);
    const { comentario, novo } = await this.d.armazem.guardar({
      empresaId: e, rede: l.rede, contaId: conta.contaId, unidade: conta.unidade, comentarioId: l.comentarioId, postId: l.postId, paiId: l.paiId ?? null, tipo: l.tipo,
      autorId: l.autorId ?? null, autorNome: l.autorNome ?? null, autorUsuario: l.autorUsuario ?? null, daLoja: l.daLoja, autorEquipe: null, texto: l.texto, em: l.em,
      anuncio: l.anuncio, oculto: Boolean(l.oculto), lidoEm: lido ? agora : null,
    });
    if (!novo) return false;
    // A loja respondeu pelo app da rede (ou pela Meta Business Suite): o comentário respondido sai de "sem resposta".
    if (l.daLoja && l.paiId) {
      const pai = await this.d.armazem.porIdExterno(e, l.rede, l.paiId);
      if (pai && !pai.respondidoEm) await this.d.armazem.atualizar(pai.id, { respondidoEm: l.em, respondidoPor: 'Pelo app da rede', lidoEm: pai.lidoEm ?? agora });
    }
    if (!l.daLoja && modo === 'webhook' && cfg.avisar && this.d.avisar) {
      const quem = nomeDoAutor(comentario);
      await this.d.avisar({
        titulo: `Comentário novo no ${NOME_REDE[l.rede]}${l.tipo === 'mencao' ? ' (menção)' : ''}`,
        texto: `${quem}: ${l.texto.slice(0, 140)}`,
        unidade: conta.unidade,
      }).catch((x) => this.log('Comentários: aviso no sino não saiu', String(x)));
    }
    return true;
  }

  /** O webhook não traz legenda nem miniatura: lê uma vez na Graph API (rápido; falha não segura o comentário). */
  private async completarPost(l: ComentarioLido, conta: ContaParaComentarios): Promise<void> {
    if (l.tipo === 'mencao') return;
    const [p] = await this.d.armazem.posts(this.d.empresaId, [{ rede: l.rede, postId: l.postId }]);
    if (p?.legenda || p?.miniatura) return;
    const lido = await Promise.race([
      this.graph(conta).post(l.postId, this.agora()),
      new Promise<undefined>((r) => setTimeout(() => r(undefined), 3000)),
    ]).catch((e) => {
      this.log('Comentários: publicação sem detalhes na Graph API', String(e));
      return undefined;
    });
    if (lido) await this.guardarPost({ empresaId: this.d.empresaId, rede: l.rede, contaId: conta.contaId, ...lido, publicadoEm: lido.em ?? null });
  }

  // ---------------------------------------------------------------- tela

  /** Lista para a tela: comentários das pessoas (com as respostas da loja embaixo), as publicações e o contador. */
  async lista(ve: (c: Comentario) => boolean, f: FiltroLista = {}): Promise<{ comentarios: ComentarioTela[]; posts: Array<PostComentado & { comentarios: number; naoLidos: number; ultimoEm: Date }>; naoLidos: number; total: number }> {
    const cfg = await this.config();
    const todos = (await this.d.armazem.listar(this.d.empresaId, LIMITE_LISTA)).filter((c) => !c.apagado && cfg[c.rede] && ve(c));
    const agora = this.agora().getTime();
    const daLoja = new Map<string, Comentario[]>();
    const porId = new Map<string, Comentario>();
    for (const c of todos) {
      porId.set(`${c.rede}|${c.comentarioId}`, c);
      if (c.daLoja && c.paiId) {
        const k = `${c.rede}|${c.paiId}`;
        daLoja.set(k, [...(daLoja.get(k) ?? []), c]);
      }
    }
    const dePessoas = todos.filter((c) => !c.daLoja);
    const naoLidos = dePessoas.filter((c) => !c.lidoEm).length;
    const busca = f.busca?.trim().toLowerCase();
    const telas: ComentarioTela[] = [];
    for (const c of dePessoas) {
      if (f.rede && c.rede !== f.rede) continue;
      if (f.postId && c.postId !== f.postId) continue;
      if (f.naoLidos && c.lidoEm) continue;
      const respostas = (daLoja.get(`${c.rede}|${c.comentarioId}`) ?? []).sort((a, b) => a.em.getTime() - b.em.getTime());
      const respondido = Boolean(c.respondidoEm || c.privadoEm || respostas.length);
      if (f.semResposta && respondido) continue;
      if (busca && !`${c.texto} ${c.autorNome ?? ''} ${c.autorUsuario ?? ''}`.toLowerCase().includes(busca)) continue;
      const pai = c.paiId ? porId.get(`${c.rede}|${c.paiId}`) : undefined;
      telas.push({
        id: c.id, rede: c.rede, tipo: c.tipo, postId: c.postId, paiId: c.paiId, autor: nomeDoAutor(c), autorUsuario: c.autorUsuario, texto: c.texto, em: c.em,
        anuncio: c.anuncio, oculto: c.oculto, curtido: c.curtido, lido: Boolean(c.lidoEm), respondido, respondidoPor: c.respondidoPor ?? respostas.at(-1)?.autorEquipe ?? (respostas.length ? 'Pelo app da rede' : null),
        privado: Boolean(c.privadoEm), privadoConversaId: c.privadoConversaId,
        podePrivado: c.tipo === 'comentario' && !c.privadoEm && agora - c.em.getTime() < PRAZO_PRIVADO_MS,
        podeOcultar: c.tipo === 'comentario', podeCurtir: c.rede === 'facebook',
        respostas: respostas.map((r) => ({ id: r.id, texto: r.texto, em: r.em, quem: r.autorEquipe ?? 'Pelo app da rede' })),
        emRespostaA: pai ? nomeDoAutor(pai) : null,
      });
    }
    // Publicações: as que têm comentário visível, da mais recente para a mais antiga.
    const chaves = new Map<string, { rede: RedeComentario; postId: string; comentarios: number; naoLidos: number; ultimoEm: Date }>();
    for (const c of dePessoas) {
      if (f.rede && c.rede !== f.rede) continue;
      const k = `${c.rede}|${c.postId}`;
      const x = chaves.get(k) ?? { rede: c.rede, postId: c.postId, comentarios: 0, naoLidos: 0, ultimoEm: c.em };
      x.comentarios++;
      if (!c.lidoEm) x.naoLidos++;
      if (c.em > x.ultimoEm) x.ultimoEm = c.em;
      chaves.set(k, x);
    }
    const infos = new Map((await this.d.armazem.posts(this.d.empresaId, [...chaves.values()])).map((p) => [`${p.rede}|${p.postId}`, p]));
    const posts = [...chaves.entries()]
      .map(([k, x]) => ({ empresaId: this.d.empresaId, contaId: '', link: null, legenda: null, miniatura: null, anuncio: false, adId: null, publicadoEm: null, ...infos.get(k), ...x }))
      .sort((a, b) => b.ultimoEm.getTime() - a.ultimoEm.getTime());
    return { comentarios: telas, posts, naoLidos, total: dePessoas.length };
  }

  /** Quantos comentários de pessoas ainda não foram lidos (o número da aba). */
  async naoLidos(ve: (c: Comentario) => boolean): Promise<number> {
    const cfg = await this.config();
    if (!cfg.ligado) return 0;
    return (await this.d.armazem.listar(this.d.empresaId, LIMITE_LISTA)).filter((c) => !c.daLoja && !c.apagado && !c.lidoEm && cfg[c.rede] && ve(c)).length;
  }

  // ---------------------------------------------------------------- ações

  private async alvo(id: string, ve: (c: Comentario) => boolean): Promise<{ c: Comentario; conta: ContaParaComentarios }> {
    const c = await this.d.armazem.buscar(id);
    if (!c || c.empresaId !== this.d.empresaId || !ve(c)) throw new ErroComentario('Comentário não encontrado.', 404);
    if (c.apagado) throw new ErroComentario('Este comentário foi apagado na rede.', 410);
    const conta = this.d.conta(c.rede);
    if (!conta || conta.contaId !== c.contaId) throw new ErroComentario(`A conta do ${NOME_REDE[c.rede]} deste comentário não está ligada em Conexões.`, 409);
    return { c, conta };
  }

  /** Resposta pública, embaixo do comentário. */
  async responder(id: string, texto: string, quem: QuemAge, ve: (c: Comentario) => boolean): Promise<ComentarioTela | undefined> {
    const { c, conta } = await this.alvo(id, ve);
    if (c.daLoja) throw new ErroComentario('Este comentário é da própria loja.');
    const r = await this.graph(conta).responder({ comentarioId: c.comentarioId, tipo: c.tipo, postId: c.postId }, texto);
    const agora = this.agora();
    await this.d.armazem.guardar({
      empresaId: c.empresaId, rede: c.rede, contaId: c.contaId, unidade: c.unidade, comentarioId: r.id || `sintonia-${randomUUID()}`, postId: c.postId, paiId: c.comentarioId, tipo: 'comentario',
      autorId: c.contaId, autorNome: null, autorUsuario: null, daLoja: true, autorEquipe: quem.nome, texto, em: agora, anuncio: c.anuncio, lidoEm: agora,
    });
    await this.d.armazem.atualizar(c.id, { respondidoEm: agora, respondidoPor: quem.nome, lidoEm: c.lidoEm ?? agora });
    return this.umaTela(c.id, ve);
  }

  /**
   * Resposta no privado (Private Replies): a mensagem vai para o Direct/Messenger de quem comentou e a conversa
   * cai em Conversas, com o comentário como primeira mensagem e a origem certa (Instagram, Facebook ou Anúncio).
   * A Meta deixa uma resposta privada por comentário, até 7 dias depois dele.
   */
  async responderPrivado(id: string, texto: string, quem: QuemAge, ve: (c: Comentario) => boolean): Promise<{ conversaId: string | null; comentario?: ComentarioTela }> {
    const { c, conta } = await this.alvo(id, ve);
    if (c.daLoja) throw new ErroComentario('Este comentário é da própria loja.');
    if (c.tipo !== 'comentario') throw new ErroComentario('Menção não aceita resposta no privado: responda em público ou mande mensagem pelo app da rede.');
    if (c.privadoEm) throw new ErroComentario('Este comentário já recebeu uma resposta no privado. Continue pela conversa.', 409);
    if (this.agora().getTime() - c.em.getTime() >= PRAZO_PRIVADO_MS) throw new ErroComentario('A Meta só deixa responder no privado até 7 dias depois do comentário. Responda em público.', 422);
    const cv = this.d.conversas;
    if (!cv || !cv.temCanal(conta.canalId)) throw new ErroComentario(`Para responder no privado, ligue o ${c.rede === 'instagram' ? 'Instagram Direct' : 'Facebook Messenger'} em Conexões (as conversas dele entram em Conversas).`, 409);

    const r = await this.graph(conta).responderPrivado(c.comentarioId, texto);
    const agora = this.agora();
    await this.d.armazem.atualizar(c.id, { privadoEm: agora, respondidoEm: c.respondidoEm ?? agora, respondidoPor: c.respondidoPor ?? quem.nome, lidoEm: c.lidoEm ?? agora });
    let conversaId: string | null = null;
    try {
      conversaId = await this.abrirConversa(c, conta, r, texto, quem, agora);
      if (conversaId) await this.d.armazem.atualizar(c.id, { privadoConversaId: conversaId });
    } catch (e) {
      // A mensagem já saiu pela Meta: o eco do Direct/Messenger traz a conversa depois. Só registra.
      this.log('Comentários: resposta privada saiu, mas a conversa não foi criada agora', String(e));
    }
    return { conversaId, comentario: await this.umaTela(c.id, ve) };
  }

  private async abrirConversa(c: Comentario, conta: ContaParaComentarios, r: { recipientId: string; messageId: string }, texto: string, quem: QuemAge, agora: Date): Promise<string | null> {
    const cv = this.d.conversas!;
    const telefone = identificadorSocial(c.rede, r.recipientId);
    const doCanal = (lista: Conversa[]) => lista.find((x) => x.canalId === conta.canalId) ?? lista[0];
    const antes = doCanal(await cv.repo.listarConversas({ empresaId: this.d.empresaId, telefone }));
    const [post] = await this.d.armazem.posts(this.d.empresaId, [{ rede: c.rede, postId: c.postId }]);
    const onde = `${c.anuncio ? 'anúncio' : c.tipo === 'mencao' ? 'menção' : 'post'} do ${NOME_REDE[c.rede]}`;
    const legenda = post?.legenda ? ` “${post.legenda.slice(0, 60)}${post.legenda.length > 60 ? '…' : ''}”` : '';
    const nome = c.autorNome ?? (c.autorUsuario ? `@${c.autorUsuario}` : undefined);
    await cv.importar([{
      canalId: conta.canalId, telefone, texto: `[Comentário no ${onde}${legenda}] ${c.texto}`, deMim: false, idExterno: `comentario:${c.comentarioId}`, em: c.em, rede: c.rede,
      ...(nome ? { nome } : {}),
    }]);
    const conversa = doCanal(await cv.repo.listarConversas({ empresaId: this.d.empresaId, telefone }));
    if (!conversa) return null;
    // A resposta privada, como mensagem de quem respondeu (o eco do Direct/Messenger não entra de novo).
    await cv.repo.adicionarMensagem({ conversaId: conversa.id, autor: 'equipe', autorNome: quem.nome, texto, em: agora, ...(r.messageId ? { idExterno: r.messageId } : {}) });
    if (r.messageId) await cv.repo.registrarEnviadoPorNos(r.messageId);
    await cv.comConversa(conversa.id, async (x) => {
      if (!x.ultimaMensagemEquipe || x.ultimaMensagemEquipe.getTime() < agora.getTime()) x.ultimaMensagemEquipe = agora;
      x.atualizadaEm = agora;
      await cv.repo.salvarConversa(x);
    });
    if (!antes) await cv.repo.registrarEvento({ tipo: 'conversa_nova', conversaId: conversa.id, unidade: conversa.unidade, em: agora, dados: { origem: 'comentario', rede: c.rede } });
    if (cv.gravarOrigem) {
      const o: Origem = c.anuncio
        ? { canal: 'anuncio_meta', fonte: c.rede, origemPor: 'automatico', em: c.em, detalhe: 'Comentário no anúncio', primeiraMensagem: c.texto.slice(0, 500), canalConversa: conta.canalId,
            ...(post?.adId ? { adId: post.adId } : {}), ...(post?.legenda ? { anuncioTitulo: post.legenda.slice(0, 120) } : {}), ...(post?.link ? { anuncioUrl: post.link } : {}), ...(post?.miniatura ? { anuncioMiniatura: post.miniatura } : {}) }
        : { canal: 'organico', fonte: c.rede, origemPor: 'automatico', em: c.em, detalhe: 'Comentário no post', primeiraMensagem: c.texto.slice(0, 500), canalConversa: conta.canalId };
      await cv.gravarOrigem(conversa.id, 'primeiro', o, 'sobre_ia').catch((e) => this.log('Comentários: origem não gravada', String(e)));
      await cv.gravarOrigem(conversa.id, 'ultimo', o, 'substituir').catch(() => false);
    }
    return conversa.id;
  }

  async ocultar(id: string, ocultar: boolean, ve: (c: Comentario) => boolean): Promise<ComentarioTela | undefined> {
    const { c, conta } = await this.alvo(id, ve);
    if (c.tipo !== 'comentario') throw new ErroComentario('Menção em publicação de outra pessoa não pode ser ocultada por aqui.');
    await this.graph(conta).ocultar(c.comentarioId, ocultar);
    await this.d.armazem.atualizar(c.id, { oculto: ocultar, lidoEm: c.lidoEm ?? this.agora() });
    return this.umaTela(c.id, ve);
  }

  async curtir(id: string, curtir: boolean, ve: (c: Comentario) => boolean): Promise<ComentarioTela | undefined> {
    const { c, conta } = await this.alvo(id, ve);
    if (c.rede !== 'facebook') throw new ErroComentario('O Instagram não deixa curtir comentários por aplicativos: curta pelo app do Instagram.');
    await this.graph(conta).curtir(c.comentarioId, curtir);
    await this.d.armazem.atualizar(c.id, { curtido: curtir });
    return this.umaTela(c.id, ve);
  }

  /** Marca como lidos (só os que a pessoa vê). `lido: false` volta a "não lido". */
  async marcarLidos(ids: string[], ve: (c: Comentario) => boolean, lido = true): Promise<number> {
    const vistos: string[] = [];
    for (const id of ids) {
      const c = await this.d.armazem.buscar(id);
      if (c && c.empresaId === this.d.empresaId && ve(c)) vistos.push(c.id);
    }
    if (lido) return this.d.armazem.marcarLidos(this.d.empresaId, vistos, this.agora());
    for (const id of vistos) await this.d.armazem.atualizar(id, { lidoEm: null });
    return vistos.length;
  }

  /** A Serena sugere a resposta (não envia nada). */
  async sugerir(id: string, ve: (c: Comentario) => boolean, privado = false): Promise<string> {
    const c = await this.d.armazem.buscar(id);
    if (!c || c.empresaId !== this.d.empresaId || !ve(c)) throw new ErroComentario('Comentário não encontrado.', 404);
    if (!this.d.sugerir) throw new ErroComentario('A Serena está desligada: ligue a IA em Conexões para ter sugestões.', 409);
    const [post] = await this.d.armazem.posts(this.d.empresaId, [{ rede: c.rede, postId: c.postId }]);
    const t = (await this.d.sugerir({ rede: c.rede, autor: nomeDoAutor(c), texto: c.texto, ...(post?.legenda ? { legenda: post.legenda } : {}), anuncio: c.anuncio, respostaPrivada: privado })).trim();
    if (!t) throw new ErroComentario('A Serena não conseguiu sugerir agora. Tente de novo.', 422);
    return t.slice(0, 2000);
  }

  private async umaTela(id: string, ve: (c: Comentario) => boolean): Promise<ComentarioTela | undefined> {
    return (await this.lista(ve)).comentarios.find((x) => x.id === id);
  }
}
