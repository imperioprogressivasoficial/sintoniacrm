import { randomInt, randomUUID } from 'node:crypto';
import type { MensagemRecebida } from '../channels/tipos.js';
import type { Conversa } from '../domain.js';
import type { ArmazemRastreio, Clique, LinkRastreado, NomesAnuncio, Origem } from './armazem.js';
import type { Capi, DadosAgendamento, ResultadoAgendado } from './capi.js';
import { origemPadrao, redeDaConversa, type ConfigOrigem } from './origem-padrao.js';
import { origemPeloTexto } from './pelo-texto.js';
import { ALFABETO_REF, codigoNaMensagem, parametrosDaUrl, tirarCodigo } from './referencia.js';

export interface DependenciasRastreio {
  armazem: ArmazemRastreio;
  empresaId: string;
  capi?: Capi;
  /** Token que lê os nomes dos anúncios na Graph API (ads_read) e a versão da Graph API. */
  graph?: () => { token?: string; versao: string };
  /** Tipo do número de WhatsApp (oficial ou não) pelo canalId da conversa; sem ele, adivinha pelo formato do id. */
  tipoDoCanal?: (canalId: string) => TipoCanalWhatsApp | undefined;
  /** origem-temperatura: origem padrão da empresa (sem sinal nenhum: "Estabelecimento"). Sem isso, fica sem origem. */
  configOrigem?: () => Promise<ConfigOrigem>;
  agora?: () => Date;
  fetchFn?: typeof fetch;
  log?: (msg: string, extra?: unknown) => void;
}

/**
 * Ícone da origem, ao lado do nome do lead (dono 29/11: canais separados dos anúncios).
 * - meta_ads: veio de ANÚNCIO da Meta (no Instagram ou no Facebook: clique para WhatsApp/referral, "vim pelo anúncio", campanha).
 * - instagram / facebook: CANAIS (Direct, bio, perfil; Messenger, página).
 * - whatsapp (API não oficial, Evolution/QR) e whatsapp_oficial (Cloud API da Meta): pelo tipo do número da conversa.
 */
export const ICONES = ['meta_ads', 'instagram', 'facebook', 'whatsapp', 'whatsapp_oficial', 'google_ads', 'tiktok', 'youtube', 'site', 'indicacao', 'estabelecimento', 'organico', 'outro', 'desconhecido'] as const;
export type IconeOrigem = (typeof ICONES)[number];

/** Tipo do número de WhatsApp da conversa. */
export type TipoCanalWhatsApp = 'evolution' | 'meta';

/** Sem a lista de números: o Phone Number ID da Meta é só número; instância da Evolution tem nome. */
export const tipoPeloCanalId = (canalId?: string): TipoCanalWhatsApp | undefined => (!canalId ? undefined : /^\d{6,}$/.test(canalId) ? 'meta' : /^(fb|ig|tt)-|^teste/.test(canalId) ? undefined : 'evolution');

const PAGO = /\b(paid|cpc|ppc|ads?|anuncio|anúncio|patrocinado|pago|trafego|tráfego)\b/;

/**
 * Ícone pela origem detectada. Prioridade: anúncio/UTM > link rastreado > IA pela conversa > desconhecido.
 * `tipoCanal`: tipo do número de WhatsApp da conversa (separa a API oficial da não oficial).
 */
export function iconeDe(o: Origem | undefined, tipoCanal?: TipoCanalWhatsApp): IconeOrigem {
  if (!o) return 'desconhecido';
  const pistas = [o.fonte, o.utmSource, o.anuncioUrl].filter(Boolean).join(' ').toLowerCase();
  const google = Boolean(o.gclid) || /\b(google|adwords|gads)\b/.test(pistas);
  const zap = (): IconeOrigem => ((tipoCanal ?? tipoPeloCanalId(o.canalConversa)) === 'meta' ? 'whatsapp_oficial' : 'whatsapp');
  if (o.canal === 'anuncio_meta') return 'meta_ads';
  if (o.canal === 'link') {
    if (google) return 'google_ads';
    const social = /instagram|\big\b|facebook|\bfb\b|\bmeta\b/.test(pistas);
    // Link de anúncio da Meta: utm_source=meta, ou rede social com tipo pago (utm_medium=paid/cpc/ads).
    if (social && (/\bmeta\b/.test(pistas) || PAGO.test((o.utmMedium ?? '').toLowerCase()))) return 'meta_ads';
    if (/instagram|\big\b/.test(pistas)) return 'instagram';
    if (/facebook|\bfb\b/.test(pistas)) return 'facebook';
    if (/whatsapp/.test(pistas)) return zap();
    if (/tik ?tok/.test(pistas)) return 'tiktok';
    if (/youtube|youtu\.be/.test(pistas)) return 'youtube';
    if (/\b(site|landing|lp)\b/.test(pistas)) return 'site';
    return 'outro';
  }
  if (o.canal === 'indicacao') return 'indicacao';
  if (/\b(loja|fachada|estabelecimento|passou)\b/.test(pistas)) return 'estabelecimento';
  if (/instagram/.test(pistas)) return 'instagram';
  if (/facebook|messenger/.test(pistas)) return 'facebook';
  if (/tik ?tok/.test(pistas)) return 'tiktok'; // dono 29/11
  if (/youtube|youtu\.be/.test(pistas)) return 'youtube';
  if (/\bsite\b/.test(pistas)) return 'site';
  if (google && o.gclid) return 'google_ads';
  if (o.canal === 'organico') return !o.fonte || o.fonte.toLowerCase() === 'whatsapp' ? zap() : 'outro'; // dono 29/11: sem "Orgânico"
  return 'outro';
}

/** Selo curto para o cartão e a lista. */
export interface Selo {
  icone: IconeOrigem;
  canal: Origem['canal'];
  rotulo: string;
  campanha?: string;
  fonte?: string;
  /** Número/conta por onde a conversa chegou (filtro "uma linha por número"). */
  canalId?: string;
}

const primeiraMaiuscula = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
const FONTES: Record<string, string> = { instagram: 'Instagram', facebook: 'Facebook', messenger: 'Facebook', google: 'Google', tiktok: 'TikTok', loja: 'Estabelecimento', site: 'Site', whatsapp: 'WhatsApp', meta: 'Meta' };
export const nomeFonte = (f?: string) => (f ? (FONTES[f.toLowerCase()] ?? primeiraMaiuscula(f)) : undefined);

export function seloDe(o: Origem, tipoCanal?: TipoCanalWhatsApp): Selo {
  const campanha = o.campaignNome ?? o.utmCampaign;
  let rotulo: string;
  if (o.canal === 'anuncio_meta') rotulo = `Anúncio${campanha ? ` · ${campanha}` : o.anuncioTitulo ? ` · ${o.anuncioTitulo}` : ''}`;
  else if (o.canal === 'link') rotulo = `Link${o.detalhe ? ` · ${o.detalhe}` : ''}`;
  else if (o.canal === 'indicacao') rotulo = 'Indicação';
  else if (o.canal === 'organico') rotulo = nomeFonte(o.fonte) ?? 'Outro';
  else rotulo = (o.detalhe === 'Passou na loja' ? 'Estabelecimento' : o.detalhe) ?? nomeFonte(o.fonte) ?? 'Outro';
  return { icone: iconeDe(o, tipoCanal), canal: o.canal, rotulo: rotulo.slice(0, 60), ...(campanha ? { campanha } : {}), ...(o.fonte ? { fonte: o.fonte } : {}), ...(o.canalConversa ? { canalId: o.canalConversa } : {}) };
}

/** Rede de onde veio o anúncio, pelo app informado ou pelo endereço. */
function redeDoAnuncio(app?: string, url?: string): string | undefined {
  if (app) return app.toLowerCase();
  if (url && /instagram/i.test(url)) return 'instagram';
  if (url && /(facebook|fb\.me|fb\.com)/i.test(url)) return 'facebook';
  return undefined;
}

/**
 * Origem dos leads: lê o anúncio (referral/externalAdReply) e o código do link rastreado de cada mensagem
 * da cliente, grava o primeiro toque (fixo) e o último, liga o clique à conversa, busca os nomes do anúncio
 * na Graph API em segundo plano e avisa a CAPI (Lead).
 */
export class Rastreio {
  private readonly agora: () => Date;
  private readonly log: (msg: string, extra?: unknown) => void;
  private readonly buscandoNomes = new Map<string, Promise<void>>();

  constructor(readonly d: DependenciasRastreio) {
    this.agora = d.agora ?? (() => new Date());
    this.log = d.log ?? (() => {});
  }

  get armazem() {
    return this.d.armazem;
  }

  /** Texto que fica na conversa: sem o "(ref: XXXXX)" do link rastreado. */
  textoParaGuardar(msg: MensagemRecebida): string {
    return msg.deMim ? msg.texto : tirarCodigo(msg.texto);
  }

  /** Mensagem nova da cliente (já gravada). Nunca deve atrasar o atendimento: só grava no banco. */
  async aoMensagem(c: Conversa, msg: MensagemRecebida): Promise<Origem | undefined> {
    if (msg.deMim) return undefined;
    const codigo = codigoNaMensagem(msg.texto);
    const clique = codigo ? await this.d.armazem.cliquePorRef(codigo) : undefined;
    const link = clique ? await this.d.armazem.link(this.d.empresaId, clique.linkId) : undefined;
    const ref = msg.referencia;
    if (!ref && !clique) {
      // origem-auto: a cliente disse de onde veio ("vi no Instagram", "a Ana me indicou"): palpite, só se não houver nada.
      const palpite = origemPeloTexto(msg.texto);
      if (palpite && !msg.rede) {
        const o: Origem = { ...palpite, origemPor: 'ia', em: msg.em, primeiraMensagem: tirarCodigo(msg.texto).slice(0, 500), canalConversa: c.canalId };
        const gravou = await this.d.armazem.gravarOrigem(c.id, 'primeiro', o, 'se_vazio');
        if (gravou) await this.d.armazem.gravarOrigem(c.id, 'ultimo', o, 'se_vazio');
        return gravou ? o : undefined;
      }
      // origem-temperatura: sem anúncio, link, rede ou palpite: a origem padrão da empresa ("Estabelecimento").
      // Só se a conversa ainda não tem origem; um sinal que chegar depois passa por cima (origem_por 'padrao').
      if (!msg.rede) return this.gravarPadrao(c, msg.em, tirarCodigo(msg.texto));
      // Messenger / Instagram Direct / TikTok sem anúncio: a própria rede é a origem (orgânico), só no primeiro toque.
      const org: Origem = { canal: 'organico', fonte: msg.rede, origemPor: 'automatico', em: msg.em, primeiraMensagem: tirarCodigo(msg.texto).slice(0, 500), canalConversa: c.canalId };
      await this.d.armazem.gravarOrigem(c.id, 'primeiro', org, 'sobre_ia');
      return org;
    }

    const o: Origem = { canal: ref ? 'anuncio_meta' : 'link', origemPor: 'automatico', em: msg.em, primeiraMensagem: tirarCodigo(msg.texto).slice(0, 500), canalConversa: c.canalId };
    if (clique && link) {
      Object.assign(o, {
        linkId: link.id,
        cliqueId: clique.id,
        codigo: clique.ref,
        detalhe: link.nome,
        fonte: clique.utmSource ?? link.utmSource,
        utmSource: clique.utmSource,
        utmMedium: clique.utmMedium,
        utmCampaign: clique.utmCampaign,
        utmContent: clique.utmContent,
        utmTerm: clique.utmTerm,
        fbclid: clique.fbclid,
        gclid: clique.gclid,
      });
    }
    if (ref) {
      const daUrl = parametrosDaUrl(ref.url);
      Object.assign(o, {
        fonte: msg.rede ?? redeDoAnuncio(ref.app, ref.url) ?? o.fonte ?? 'meta',
        adId: ref.adId,
        anuncioTipo: ref.tipo,
        anuncioUrl: ref.url,
        anuncioTitulo: ref.titulo,
        anuncioTexto: ref.texto,
        anuncioMidiaTipo: ref.midiaTipo,
        anuncioMidiaUrl: ref.midiaUrl,
        anuncioMiniatura: ref.miniaturaUrl,
        ctwaClid: ref.ctwaClid,
        utmSource: o.utmSource ?? daUrl.utm_source,
        utmMedium: o.utmMedium ?? daUrl.utm_medium,
        utmCampaign: o.utmCampaign ?? daUrl.utm_campaign,
        utmContent: o.utmContent ?? daUrl.utm_content,
        utmTerm: o.utmTerm ?? daUrl.utm_term,
        fbclid: o.fbclid ?? daUrl.fbclid,
      });
      if (ref.adId) {
        const nomes = await this.d.armazem.anuncio(ref.adId);
        if (nomes && !nomes.erro) Object.assign(o, { adNome: nomes.adNome, adsetId: nomes.adsetId, adsetNome: nomes.adsetNome, campaignId: nomes.campaignId, campaignNome: nomes.campaignNome });
      }
    }
    for (const k of Object.keys(o) as Array<keyof Origem>) if (o[k] === undefined) delete o[k];

    // Primeiro toque: fixo (só troca um palpite da IA). Último toque: sempre o mais recente.
    const primeiro = await this.d.armazem.gravarOrigem(c.id, 'primeiro', o, 'sobre_ia');
    await this.d.armazem.gravarOrigem(c.id, 'ultimo', o, 'substituir');
    if (clique) await this.d.armazem.ligarClique(clique.id, c.id);
    if (o.adId && !o.adNome) void this.buscarNomes(o.adId);
    if (primeiro) await this.d.capi?.gerar(c.id, 'lead').catch((e) => this.log('Falha ao gerar o Lead da CAPI', String(e)));
    return o;
  }

  /**
   * rastreio-agendado: a conversa agendou de verdade. Gancho para quem agenda SEM gravar agendamento_ia /
   * agendamento_equipe / agendamento_sistema / agendamento_mensagem nem etapa_mudou → agendada (ex.: um movimento
   * em silêncio para "Agendado"). Uma vez por agendamento; manda o "Schedule" para a Meta (se ligada), conta na
   * Central de criativos e avisa o webhook "lead.agendou". Não manda mensagem nenhuma.
   *   await rastreio.aoAgendar(conversa, { inicio, valor, servico, por: 'mensagem' }).catch(() => undefined);
   */
  async aoAgendar(conversa: Conversa | string, dados: DadosAgendamento = {}): Promise<ResultadoAgendado> {
    if (!this.d.capi) return { novo: false, naFila: false };
    return this.d.capi.aoAgendar(conversa, dados);
  }

  // ---------- origem-auto: conversas que já existiam (e o histórico importado) ----------

  private conferidas = new Set<string>();

  /**
   * Conversas sem origem: lê as primeiras mensagens da cliente e grava o palpite (mesmas regras de origemPeloTexto).
   * Em segundo plano, devagar; cada conversa é conferida uma vez por vez que o app sobe. Volta quantas ganharam origem.
   */
  async detectarSemOrigem(repo: { listarConversas(f?: { empresaId?: string }): Promise<Conversa[]>; mensagens(id: string, limite?: number): Promise<Array<{ texto: string; autor: string; em: Date }>>; primeirasDaCliente?(id: string, limite: number): Promise<Array<{ texto: string; autor: string; em: Date }>> }, o: { pausaMs?: number; limite?: number } = {}): Promise<number> {
    const todas = await repo.listarConversas({ empresaId: this.d.empresaId });
    const faltam = todas.filter((c) => !this.conferidas.has(c.id));
    if (!faltam.length) return 0;
    let achadas = 0;
    let redes = 0;
    let padroes = 0;
    for (let i = 0; i < faltam.length && i < (o.limite ?? 20_000); i += 200) {
      const bloco = faltam.slice(i, i + 200);
      const com = await this.d.armazem.primeiros(bloco.map((c) => c.id));
      for (const c of bloco) {
        this.conferidas.add(c.id);
        if (com.has(c.id)) continue;
        const msgs = await (repo.primeirasDaCliente ? repo.primeirasDaCliente(c.id, 15) : repo.mensagens(c.id, 60)).catch(() => []);
        const daCliente = msgs.filter((m) => m.autor === 'cliente').sort((a, b) => new Date(a.em).getTime() - new Date(b.em).getTime()).slice(0, 15);
        let achou = false;
        for (const m of daCliente) {
          const p = origemPeloTexto(m.texto);
          if (!p) continue;
          const org: Origem = { ...p, origemPor: 'ia', em: new Date(m.em), primeiraMensagem: tirarCodigo(m.texto).slice(0, 500), ...(c.canalId ? { canalConversa: c.canalId } : {}) };
          if (await this.d.armazem.gravarOrigem(c.id, 'primeiro', org, 'se_vazio')) {
            await this.d.armazem.gravarOrigem(c.id, 'ultimo', org, 'se_vazio');
            achadas++;
          }
          achou = true;
          break;
        }
        if (achou || ehGrupoOuSistema(c)) continue;
        // origem-temperatura: conversa do Instagram/Messenger/TikTok: a própria rede; sem sinal nenhum: a origem padrão.
        const primeira = daCliente[0];
        const rede = redeDaConversa(c);
        if (rede) {
          const org: Origem = { canal: 'organico', fonte: rede, origemPor: 'automatico', em: primeira ? new Date(primeira.em) : c.criadaEm, ...(primeira ? { primeiraMensagem: tirarCodigo(primeira.texto).slice(0, 500) } : {}), ...(c.canalId ? { canalConversa: c.canalId } : {}) };
          if (await this.d.armazem.gravarOrigem(c.id, 'primeiro', org, 'se_vazio')) { await this.d.armazem.gravarOrigem(c.id, 'ultimo', org, 'se_vazio'); redes++; }
        } else if (await this.gravarPadrao(c, primeira ? new Date(primeira.em) : c.criadaEm, primeira ? tirarCodigo(primeira.texto) : undefined)) padroes++;
      }
      if (o.pausaMs) await new Promise((r) => setTimeout(r, o.pausaMs));
    }
    if (achadas) this.log('Origem descoberta pelas mensagens das clientes', { conversas: achadas });
    if (redes || padroes) this.log('Origem preenchida sozinha (rede social ou origem padrão)', { rede: redes, padrao: padroes });
    return achadas + redes + padroes;
  }

  /** origem-temperatura: grava a origem padrão se a conversa ainda não tem origem. Volta a origem gravada (ou undefined). */
  async gravarPadrao(c: Pick<Conversa, 'id' | 'canalId'>, em: Date, primeiraMensagem?: string): Promise<Origem | undefined> {
    if (!this.d.configOrigem) return undefined;
    const cfg = await this.d.configOrigem().catch(() => undefined);
    const o = cfg ? origemPadrao(cfg, c, em, primeiraMensagem) : undefined;
    if (!o) return undefined;
    // 'se_vazio' troca outra origem padrão (mesmo nome) e nunca uma de verdade.
    const gravou = await this.d.armazem.gravarOrigem(c.id, 'primeiro', o, 'se_vazio');
    if (gravou) await this.d.armazem.gravarOrigem(c.id, 'ultimo', o, 'se_vazio');
    return gravou ? o : undefined;
  }

  // ---------- nomes do anúncio (Graph API) ----------

  /** Busca nome do anúncio, do conjunto e da campanha (com cache). Em segundo plano; nunca lança. */
  buscarNomes(adId: string): Promise<void> {
    const ja = this.buscandoNomes.get(adId);
    if (ja) return ja;
    const p = this.buscarNomesAgora(adId)
      .catch((e) => this.log('Falha ao buscar nomes do anúncio', String(e)))
      .finally(() => this.buscandoNomes.delete(adId));
    this.buscandoNomes.set(adId, p);
    return p;
  }

  private async buscarNomesAgora(adId: string): Promise<void> {
    if (!/^\d{5,25}$/.test(adId)) return;
    const cache = await this.d.armazem.anuncio(adId);
    const agora = this.agora();
    if (cache && !cache.erro) {
      await this.d.armazem.aplicarNomes(adId, cache);
      return;
    }
    if (cache?.erro && agora.getTime() - cache.atualizadoEm.getTime() < 3600_000) return;
    const g = this.d.graph?.();
    if (!g?.token) return;
    const url = `https://graph.facebook.com/${encodeURIComponent(g.versao)}/${adId}?fields=${encodeURIComponent('name,adset{id,name},campaign{id,name}')}&access_token=${encodeURIComponent(g.token)}`;
    const r = await (this.d.fetchFn ?? fetch)(url, { signal: AbortSignal.timeout(15_000) });
    const j = (await r.json().catch(() => ({}))) as { name?: string; adset?: { id?: string; name?: string }; campaign?: { id?: string; name?: string }; error?: { message?: string } };
    if (!r.ok || j.error) {
      await this.d.armazem.gravarAnuncio(adId, { erro: (j.error?.message ?? `status ${r.status}`).slice(0, 300), atualizadoEm: agora });
      return;
    }
    const n: NomesAnuncio = { adNome: j.name, adsetId: j.adset?.id, adsetNome: j.adset?.name, campaignId: j.campaign?.id, campaignNome: j.campaign?.name, atualizadoEm: agora };
    await this.d.armazem.gravarAnuncio(adId, n);
    await this.d.armazem.aplicarNomes(adId, n);
  }

  /** Relógio: tenta de novo os nomes que faltam. */
  async tick(): Promise<void> {
    for (const id of await this.d.armazem.anunciosSemNome(5)) await this.buscarNomes(id);
  }

  // ---------- links rastreados ----------

  /** Clique em /l/:codigo: grava e devolve o endereço do wa.me com o código curto. undefined = link não existe/desligado. */
  async clicar(codigo: string, q: Record<string, string | undefined>, extra: { userAgent?: string; referencia?: string; gravar: boolean }): Promise<string | undefined> {
    const link = await this.d.armazem.linkPorCodigo(codigo);
    if (!link || !link.ativo) return undefined;
    const curto = (v: string | undefined, max = 300) => (v && v.trim() ? v.trim().slice(0, max) : undefined);
    if (!extra.gravar) return urlWhatsApp(link);
    for (let i = 0; i < 6; i++) {
      const ref = Array.from({ length: 5 }, () => ALFABETO_REF[randomInt(ALFABETO_REF.length)]).join('');
      const clique: Clique = {
        id: randomUUID(),
        linkId: link.id,
        ref,
        // UTMs do próprio endereço (/l/x?utm_campaign=...) valem por cima das do link.
        utmSource: curto(q.utm_source) ?? link.utmSource,
        utmMedium: curto(q.utm_medium) ?? link.utmMedium,
        utmCampaign: curto(q.utm_campaign) ?? link.utmCampaign,
        utmContent: curto(q.utm_content) ?? link.utmContent,
        utmTerm: curto(q.utm_term) ?? link.utmTerm,
        fbclid: curto(q.fbclid, 500),
        gclid: curto(q.gclid, 500),
        userAgent: curto(extra.userAgent, 400),
        referencia: curto(extra.referencia, 500),
        em: this.agora(),
      };
      for (const k of Object.keys(clique) as Array<keyof Clique>) if (clique[k] === undefined) delete clique[k];
      if (await this.d.armazem.gravarClique(clique)) return urlWhatsApp(link, ref);
    }
    return urlWhatsApp(link);
  }

  async selos(ids?: string[]): Promise<Record<string, Selo>> {
    const m = await this.d.armazem.primeiros(ids);
    return Object.fromEntries([...m].map(([id, o]) => [id, this.selo(o)]));
  }

  /** Selo de uma origem, com o tipo do número de WhatsApp da conversa (oficial ou não). */
  selo(o: Origem): Selo {
    const tipo = o.canalConversa ? (this.d.tipoDoCanal?.(o.canalConversa) ?? tipoPeloCanalId(o.canalConversa)) : undefined;
    return seloDe(o, tipo);
  }
}

/** Grupo (ou id estranho do sistema): não ganha origem. */
function ehGrupoOuSistema(c: Pick<Conversa, 'telefone'>): boolean {
  const t = String(c.telefone ?? '');
  if (/^(ig|fb|tt):/.test(t)) return false;
  return /@g\.us$|-/.test(t) || t.replace(/\D/g, '').length > 15;
}

export function urlWhatsApp(link: Pick<LinkRastreado, 'numero' | 'mensagem'>, ref?: string): string {
  const texto = ref ? `${link.mensagem} (ref: ${ref})` : link.mensagem;
  return `https://wa.me/${link.numero.replace(/\D/g, '')}?text=${encodeURIComponent(texto)}`;
}
