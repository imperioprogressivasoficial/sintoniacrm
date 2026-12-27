import { createHash } from 'node:crypto';
import type { Conversa } from '../domain.js';
import type { Evento } from '../store/repositorio.js';
import { dataISO } from '../util/tempo.js';
import type { AgendamentoRastreio, ArmazemRastreio, EventoCapi, Origem } from './armazem.js';

/**
 * API de Conversões da Meta (CAPI). Os eventos vão para uma fila (tabela capi_eventos), com event_id fixo
 * (a fila não duplica; para anúncio de clique para WhatsApp a Meta NÃO tira repetidos, então isso é essencial).
 * O envio acontece fora do atendimento, com novas tentativas; nada se perde num reinício e nada segura a conversa.
 *
 * - Lead: uma vez por conversa (chegou por anúncio ou link rastreado).
 * - Agendado (rastreio-agendado): uma vez por AGENDAMENTO (aoAgendar). Vale para a IA, a equipe, mover para
 *   "Agendado", horário marcado direto na agenda e a mensagem "Agendamento confirmado". Remarcação não conta.
 * - Finalizado (compareceu): Purchase uma vez por dia de atendimento, só com valor (cartão, agendamento, ficha ou padrão).
 *
 * Caminhos (documentação atual da Meta, 12/2026):
 * - Anúncio de clique para WhatsApp com ctwa_clid e WABA: action_source "business_messaging", messaging_channel
 *   "whatsapp", user_data { whatsapp_business_account_id, ctwa_clid }. Só aceita os nomes de EVENTOS_MENSAGEM
 *   (não existe "Schedule" aqui: o agendado vai com o nome escolhido, padrão OrderCreated).
 * - O resto: o evento padrão ("Schedule", "Lead", "Purchase") com action_source "chat" (conversão feita numa
 *   conversa de mensagens) ou "physical_store" (venda na loja), e os dados da cliente em SHA-256, normalizados como
 *   a Meta pede: telefone, e-mail, nome, sobrenome, cidade, estado, CEP, país, nascimento, external_id; fbc do fbclid.
 *   É assim que a Meta acha a pessoa que viu/clicou o anúncio e a campanha aprende quem agenda.
 */
export interface RegraEvento {
  ligado: boolean;
  /** Nome para links / sistema (website, system_generated). Ex.: Lead, Schedule, Purchase. */
  site: string;
  /** Nome para anúncio de clique para WhatsApp (só os aceitos pela Meta). Vazio = manda pelo caminho do telefone. */
  mensagem: string;
}
export interface MapaEventos {
  lead: RegraEvento;
  qualificado: RegraEvento;
  agendada: RegraEvento;
  compareceu: RegraEvento;
  /** Eventos personalizados: quando o cartão entra nesta etapa de um funil. */
  etapas: Array<{ etapaId: string; nome: string; ligado: boolean }>;
}

export const EVENTOS_MENSAGEM = ['Purchase', 'LeadSubmitted', 'InitiateCheckout', 'AddToCart', 'ViewContent', 'OrderCreated', 'OrderShipped', 'OrderDelivered', 'OrderCanceled', 'OrderReturned', 'CartAbandoned', 'QualifiedLead', 'RatingProvided', 'ReviewProvided'] as const;

export const MAPA_PADRAO: MapaEventos = {
  lead: { ligado: true, site: 'Lead', mensagem: 'LeadSubmitted' },
  qualificado: { ligado: true, site: 'QualifiedLead', mensagem: 'QualifiedLead' },
  agendada: { ligado: true, site: 'Schedule', mensagem: 'OrderCreated' },
  compareceu: { ligado: true, site: 'Purchase', mensagem: 'Purchase' },
  etapas: [],
};

export interface ConfigCapi {
  ligado: boolean;
  datasetId?: string;
  token?: string;
  testeCodigo?: string;
  versao: string;
  wabaId?: string;
  pageId?: string;
  valorPadrao?: number;
  eventos: MapaEventos;
  /**
   * rastreio-agendado: Agendado e Finalizado de TODAS as conversas (não só de quem chegou por anúncio ou link).
   * A Meta acha pelo telefone quem viu o anúncio e chamou depois. Padrão: ligado.
   */
  todos: boolean;
  /** Onde a venda (Finalizado) acontece: na loja (physical_store) ou pela conversa (chat). Padrão: loja. */
  vendaOnde: 'loja' | 'conversa';
}

export const VERSAO_PADRAO = 'v27.0';

export function lerMapa(json: string | undefined): MapaEventos {
  try {
    const j = JSON.parse(json || '{}') as Partial<MapaEventos>;
    const regra = (k: 'lead' | 'qualificado' | 'agendada' | 'compareceu'): RegraEvento => ({ ...MAPA_PADRAO[k], ...(j[k] ?? {}) });
    return {
      lead: regra('lead'),
      qualificado: regra('qualificado'),
      agendada: regra('agendada'),
      compareceu: regra('compareceu'),
      etapas: Array.isArray(j.etapas) ? j.etapas.filter((e) => e && typeof e.etapaId === 'string' && typeof e.nome === 'string') : [],
    };
  } catch {
    return structuredClone(MAPA_PADRAO);
  }
}

// ---------- normalização e hash (padrão da Meta: Customer Information Parameters) ----------
export const sha256 = (s: string) => createHash('sha256').update(s, 'utf8').digest('hex');
/** Telefone: só dígitos, com DDI (55), sem zeros à esquerda. */
export function normalizarTelefone(t: string): string {
  let d = t.replace(/\D/g, '').replace(/^0+/, '');
  if (d.length === 10 || d.length === 11) d = `55${d}`;
  return d;
}
export const normalizarEmail = (e: string) => e.trim().toLowerCase();
const semAcento = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '');

/**
 * Nome e sobrenome: minúsculas, só letras, sem pontuação nem emoji. O acento fica (em UTF-8), como no exemplo
 * da Meta ("Valéry" → "valéry"). fn = primeiro nome; ln = último (só quando há dois ou mais).
 */
export function partesDoNome(nome?: string | null): { fn?: string; ln?: string } {
  if (!nome) return {};
  const t = nome.normalize('NFC').toLowerCase().replace(/[^\p{L}\s]/gu, ' ').replace(/\s+/g, ' ').trim();
  const p = t ? t.split(' ') : [];
  if (!p.length) return {};
  return { fn: p[0], ...(p.length > 1 ? { ln: p[p.length - 1] } : {}) };
}
/** Cidade: minúsculas, sem acento, sem espaço nem pontuação ("Feira de Santana" → "feiradesantana"). */
export function normalizarCidade(s?: string | null): string | undefined {
  const t = s ? semAcento(s).toLowerCase().replace(/[^a-z]/g, '') : '';
  return t || undefined;
}
const UFS: Record<string, string> = {
  acre: 'ac', alagoas: 'al', amapa: 'ap', amazonas: 'am', bahia: 'ba', ceara: 'ce', 'distrito federal': 'df', 'espirito santo': 'es', goias: 'go',
  maranhao: 'ma', 'mato grosso': 'mt', 'mato grosso do sul': 'ms', 'minas gerais': 'mg', para: 'pa', paraiba: 'pb', parana: 'pr', pernambuco: 'pe',
  piaui: 'pi', 'rio de janeiro': 'rj', 'rio grande do norte': 'rn', 'rio grande do sul': 'rs', rondonia: 'ro', roraima: 'rr', 'santa catarina': 'sc',
  'sao paulo': 'sp', sergipe: 'se', tocantins: 'to',
};
/** Estado: a sigla em minúsculas ("Bahia" ou "BA" → "ba"). */
export function normalizarEstado(s?: string | null): string | undefined {
  const t = s ? semAcento(s).toLowerCase().replace(/[^a-z ]/g, '').replace(/\s+/g, ' ').trim() : '';
  if (!t) return undefined;
  if (/^[a-z]{2}$/.test(t)) return t;
  return UFS[t] ?? t.replace(/ /g, '');
}
/** CEP: só os números. */
export const normalizarCep = (s?: string | null) => (s ? s.replace(/\D/g, '') || undefined : undefined);
/** Nascimento: AAAAMMDD (aceita AAAA-MM-DD e DD/MM/AAAA). */
export function normalizarNascimento(s?: string | null): string | undefined {
  if (!s) return undefined;
  const iso = /^(\d{4})-(\d{2})-(\d{2})/.exec(s.trim());
  if (iso) return `${iso[1]}${iso[2]}${iso[3]}`;
  const br = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(s.trim());
  return br ? `${br[3]}${br[2]}${br[1]}` : undefined;
}

/** O que a ficha do contato tem (tudo opcional). */
export interface FichaCapi {
  email?: string;
  /** Valor do serviço (campo numérico "valor" da ficha). */
  valor?: number;
  nome?: string;
  cidade?: string;
  estado?: string;
  cep?: string;
  nascimento?: string;
}

/** Telefone que dá para mandar: WhatsApp (não Instagram/Messenger/TikTok), 10 a 15 dígitos. */
function telefoneDaConversa(c: Pick<Conversa, 'telefone' | 'canalId'>): string | undefined {
  if (/^(fb|ig|tt)-/.test(c.canalId ?? '') || /[a-z@]/i.test(c.telefone ?? '')) return undefined;
  const d = normalizarTelefone(c.telefone ?? '');
  return d.length >= 10 && d.length <= 15 ? d : undefined;
}

/**
 * user_data do caminho padrão (sem ctwa_clid): tudo em SHA-256 depois de normalizar, menos o fbc.
 * external_id = id da conversa (a conversa é o contato na Sintonia; o mesmo em todos os eventos da pessoa).
 */
export function dadosDaCliente(c: Pick<Conversa, 'id' | 'telefone' | 'nome' | 'canalId'>, ficha: FichaCapi, o?: Origem): Record<string, unknown> {
  const ud: Record<string, unknown> = {};
  const h = (v: string | undefined) => (v ? [sha256(v)] : undefined);
  const tel = telefoneDaConversa(c);
  const { fn, ln } = partesDoNome(ficha.nome || c.nome);
  const pares: Array<[string, string[] | undefined]> = [
    ['ph', h(tel)],
    ['em', h(ficha.email && /.+@.+\..+/.test(ficha.email.trim()) ? normalizarEmail(ficha.email) : undefined)],
    ['fn', h(fn)],
    ['ln', h(ln)],
    ['ct', h(normalizarCidade(ficha.cidade))],
    ['st', h(normalizarEstado(ficha.estado))],
    ['zp', h(normalizarCep(ficha.cep))],
    ['db', h(normalizarNascimento(ficha.nascimento))],
    ['country', h(tel?.startsWith('55') ? 'br' : undefined)],
    ['external_id', h(c.id)],
  ];
  for (const [k, v] of pares) if (v) ud[k] = v;
  if (o?.fbclid) ud.fbc = `fb.1.${o.em.getTime()}.${o.fbclid}`;
  return ud;
}

// ---------- a fila ----------

/** Um agendamento novo (rastreio-agendado). */
export interface DadosAgendamento {
  /** Início do horário (Date ou ISO). Sem ele, vale o dia em que agendou. */
  inicio?: Date | string | null;
  valor?: number | null;
  servico?: string | null;
  /** Quem/o que agendou: ia, equipe, etapa, regra, agenda, mensagem, outro. Só para o registro. */
  por?: string;
}
export interface ResultadoAgendado {
  /** true = agendamento novo (registrado agora). */
  novo: boolean;
  eventId?: string;
  /** Foi para a fila da API de Conversões. */
  naFila: boolean;
  motivo?: 'sem_conversa' | 'mesmo_agendamento' | 'ja_registrado';
}

export interface DependenciasCapi {
  armazem: ArmazemRastreio;
  config: () => ConfigCapi;
  buscarConversa: (id: string) => Promise<Conversa | undefined>;
  /** Dados da ficha do contato (e-mail, valor, cidade...), quando houver. */
  ficha?: (c: Conversa) => Promise<FichaCapi>;
  /** WABA da unidade (API oficial), quando a CAPI não tem uma própria. */
  wabaDaUnidade?: (unidade: string) => string | undefined;
  /** Valor do negócio no cartão (R$), quando alguém preencheu. */
  valorCartao?: (conversaId: string) => Promise<number | null | undefined>;
  /** Preço do serviço na tabela de preços (Comercial). */
  precoServico?: (servico: string) => Promise<number | undefined>;
  /** Webhook "lead.agendou" (n8n e afins). Recebe a conversa e os dados do agendamento; nunca segura nada. */
  webhookAgendou?: (c: Conversa, dados: Record<string, unknown>) => Promise<unknown>;
  agora?: () => Date;
  fetchFn?: typeof fetch;
  log?: (msg: string, extra?: unknown) => void;
}

const ESPERAS_MIN = [1, 5, 30, 120, 360];
const MAX_TENTATIVAS = 6;
const HORA = 3600_000;

export type ChaveCapi = 'lead' | 'qualificado' | 'agendada' | 'compareceu';
/** Eventos que são agendamento (o "inicio" vem nos dados). Remarcação (dados.remarcadoDe) não conta. */
const TIPOS_AGENDOU: Record<string, string> = { agendamento_ia: 'ia', agendamento_equipe: 'equipe', agendamento_sistema: 'agenda', agendamento_mensagem: 'mensagem' };
/** etapa_mudou para "agendada" com estes motivos vem junto de um agendamento_ia/equipe (que traz o horário). */
const MOTIVOS_DA_AGENDA = new Set(['agendamento_criado', 'agendamento_remarcado', 'remarcou']);

const texto = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, 200) : undefined);
const positivo = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? Math.round(v * 100) / 100 : undefined);
function dataValida(v: unknown): Date | undefined {
  const d = v instanceof Date ? v : typeof v === 'string' && v.trim() ? new Date(v) : undefined;
  return d && Number.isFinite(d.getTime()) ? d : undefined;
}

export class Capi {
  private readonly agora: () => Date;
  private readonly log: (msg: string, extra?: unknown) => void;
  private enviando: Promise<void> | null = null;
  /** Uma coisa por vez em cada conversa (IA e etapa chegam juntas: o segundo vê o registro do primeiro). */
  private readonly travas = new Map<string, Promise<unknown>>();
  private readonly tarefas = new Set<Promise<unknown>>();

  constructor(private readonly d: DependenciasCapi) {
    this.agora = d.agora ?? (() => new Date());
    this.log = d.log ?? (() => {});
  }

  private pronto(): ConfigCapi | undefined {
    const c = this.d.config();
    return c.ligado && c.datasetId && c.token ? c : undefined;
  }

  private acompanhar(p: Promise<unknown>, falha: string): void {
    const t = p.catch((x) => this.log(falha, String(x)));
    this.tarefas.add(t);
    void t.finally(() => this.tarefas.delete(t));
  }

  private emOrdem<T>(conversaId: string, fn: () => Promise<T>): Promise<T> {
    const antes = this.travas.get(conversaId) ?? Promise.resolve();
    const p = antes.then(fn, fn);
    const fim = p.catch(() => undefined);
    this.travas.set(conversaId, fim);
    void fim.then(() => {
      if (this.travas.get(conversaId) === fim) this.travas.delete(conversaId);
    });
    return p;
  }

  /**
   * Observa os eventos do sistema (repo.registrarEvento). Nunca lança nem segura quem registrou.
   * A reorganização em silêncio grava "etapa_reorganizada", que daqui não sai nada (nada de evento retroativo).
   */
  aoEvento(e: Evento): void {
    if (!e.conversaId) return;
    const d = e.dados ?? {};
    if (d.teste === true) return; // automação em modo de teste
    if (d.externo === true) return; // ponte-rainha: agendamento lançado de fora (Espaço Rainha) não vai para a Meta
    const tipo = e.tipo as string; // agendamento_mensagem: a mensagem padrão "Agendamento confirmado" (src/funis/agendamento-mensagem.ts)
    const id = e.conversaId;
    if (TIPOS_AGENDOU[tipo]) {
      if (d.remarcadoDe) return;
      this.acompanhar(this.aoAgendar(id, { inicio: texto(d.inicio), servico: texto(d.servico), valor: positivo(typeof d.valor === 'string' ? Number(d.valor) : d.valor), por: TIPOS_AGENDOU[tipo] }), 'Falha ao registrar o agendamento');
      return;
    }
    if (tipo === 'etapa_mudou') {
      const para = String(d.para ?? '');
      if (para === 'agendada' && !MOTIVOS_DA_AGENDA.has(String(d.motivo ?? ''))) this.acompanhar(this.aoAgendar(id, { por: d.motivo === 'manual' ? 'etapa' : 'regra' }), 'Falha ao registrar o agendamento');
      else if (para === 'compareceu' && this.pronto()) this.acompanhar(this.aoFinalizar(id), 'Falha ao gerar o Finalizado da CAPI');
      else if (para === 'interessada' && this.pronto()) this.acompanhar(this.gerar(id, 'qualificado'), 'Falha ao gerar evento da CAPI');
      return;
    }
    const cfg = this.pronto();
    if (tipo === 'etapa_movida' && typeof d.para === 'string' && cfg) {
      const regra = cfg.eventos.etapas.find((x) => x.ligado && x.etapaId === d.para);
      if (!regra) return;
      // Etapa de um funil da empresa ligada ao evento de agendado: conta como agendamento (uma vez, como os outros).
      if (regra.nome === 'Schedule' || regra.nome === cfg.eventos.agendada.site) {
        this.acompanhar(this.aoAgendar(id, { por: 'etapa' }), 'Falha ao registrar o agendamento');
        return;
      }
      const ehMensagem = (EVENTOS_MENSAGEM as readonly string[]).includes(regra.nome);
      this.acompanhar(this.gerar(id, `etapa:${regra.etapaId}`, { regra: { site: regra.nome, mensagem: ehMensagem ? regra.nome : '', ligado: true } }), 'Falha ao gerar evento da CAPI');
    }
  }

  /**
   * rastreio-agendado: GANCHO ÚNICO de "agendou de verdade". Registra o agendamento uma vez (event_id fixo),
   * põe o "Schedule" na fila da CAPI (se ligada) e avisa o webhook "lead.agendou". Nunca lança para quem chama
   * se usar `.catch`; nunca manda mensagem; é seguro chamar mais de uma vez para o mesmo horário.
   *
   * Já é chamado sozinho pelos eventos agendamento_ia / agendamento_equipe / agendamento_sistema /
   * agendamento_mensagem e por etapa_mudou → agendada. Quem move em SILÊNCIO para Agendado (ex.: a regra
   * "Agendamento confirmado") e não grava um desses eventos deve chamar
   * `rastreio.aoAgendar(conversa, { inicio, valor, servico, por: 'mensagem' })`.
   *
   * Uma vez por agendamento: event_id = sintonia-agendada-<conversa>-<AAAAMMDD do horário> (sem horário:
   * -m<AAAAMMDD de hoje>). Sem horário e com um agendamento ainda aberto (horário pela frente ou registrado nas
   * últimas 24 h), é o mesmo agendamento e nada sai de novo.
   */
  aoAgendar(conversa: Conversa | string, dados: DadosAgendamento = {}): Promise<ResultadoAgendado> {
    const id = typeof conversa === 'string' ? conversa : conversa.id;
    return this.emOrdem(id, async () => {
      const c = typeof conversa === 'string' ? await this.d.buscarConversa(conversa) : conversa;
      if (!c) return { novo: false, naFila: false, motivo: 'sem_conversa' };
      const agora = this.agora();
      const inicio = dataValida(dados.inicio);
      const recentes = await this.d.armazem.agendamentosDe(c.id, 10);
      if (inicio) {
        // Moveram para Agendado e depois marcaram o horário: é o mesmo agendamento.
        const semHora = recentes.find((a) => !a.inicio && agora.getTime() - a.em.getTime() < 24 * HORA);
        if (semHora) return { novo: false, eventId: semHora.eventId, naFila: false, motivo: 'mesmo_agendamento' };
      } else {
        const aberto = recentes.find((a) => (a.inicio ? a.inicio.getTime() > agora.getTime() - 12 * HORA : agora.getTime() - a.em.getTime() < 24 * HORA));
        if (aberto) return { novo: false, eventId: aberto.eventId, naFila: false, motivo: 'mesmo_agendamento' };
      }
      const eventId = `sintonia-agendada-${c.id}-${inicio ? '' : 'm'}${dataISO(inicio ?? agora).replace(/-/g, '')}`;
      const servico = texto(dados.servico);
      const valor = positivo(dados.valor) ?? (servico ? positivo(await this.d.precoServico?.(servico).catch(() => undefined)) : undefined);
      const reg: AgendamentoRastreio = { eventId, conversaId: c.id, em: agora, ...(inicio ? { inicio } : {}), ...(valor !== undefined ? { valor } : {}), ...(servico ? { servico } : {}), por: texto(dados.por) ?? 'outro', capi: 'fora' };
      if (!(await this.d.armazem.registrarAgendamento(reg))) return { novo: false, eventId, naFila: false, motivo: 'ja_registrado' };
      const naFila = Boolean(
        await this.gerar(c.id, 'agendada', { eventId, valor, servico, conversa: c }).catch((x) => {
          this.log('Falha ao gerar o Agendado da CAPI', String(x));
          return undefined;
        }),
      );
      if (naFila) await this.d.armazem.marcarAgendamentoNaFila(eventId);
      if (this.d.webhookAgendou) this.acompanhar(this.avisarWebhook(c, reg, naFila), 'Falha no webhook lead.agendou');
      // Só contagens e situação (nada da cliente).
      this.log('Agendamento registrado para o rastreio', { por: reg.por, capi: naFila ? 'fila' : 'fora' });
      return { novo: true, eventId, naFila };
    });
  }

  private async avisarWebhook(c: Conversa, a: AgendamentoRastreio, naFila: boolean): Promise<void> {
    const { primeiro, ultimo } = await this.d.armazem.origem(c.id);
    const o = ultimo?.canal === 'anuncio_meta' ? ultimo : primeiro;
    const ficha = (await this.d.ficha?.(c).catch(() => undefined)) ?? {};
    await this.d.webhookAgendou!(c, {
      agendamento: { eventId: a.eventId, em: a.em.toISOString(), inicio: a.inicio?.toISOString() ?? null, valor: a.valor ?? null, servico: a.servico ?? null, por: a.por },
      email: ficha.email?.trim() || null,
      origem: o
        ? {
            canal: o.canal, fonte: o.fonte ?? null, adId: o.adId ?? null, adNome: o.adNome ?? null, conjunto: o.adsetNome ?? null,
            campanhaId: o.campaignId ?? null, campanha: o.campaignNome ?? o.utmCampaign ?? null, ctwaClid: o.ctwaClid ?? null, fbclid: o.fbclid ?? null,
            utmSource: o.utmSource ?? null, utmMedium: o.utmMedium ?? null, utmContent: o.utmContent ?? null,
          }
        : null,
      capi: { naFila },
    });
  }

  /** Finalizado (compareceu): Purchase uma vez por dia de atendimento, só com valor. */
  async aoFinalizar(conversaId: string): Promise<Record<string, unknown> | undefined> {
    const cfg = this.pronto();
    if (!cfg?.eventos.compareceu.ligado) return undefined;
    const eventId = `sintonia-compareceu-${conversaId}-${dataISO(this.agora()).replace(/-/g, '')}`;
    const cartao = positivo(await this.d.valorCartao?.(conversaId).catch(() => undefined));
    const ultimo = cartao === undefined ? (await this.d.armazem.agendamentosDe(conversaId, 1))[0] : undefined;
    return this.gerar(conversaId, 'compareceu', { eventId, valor: cartao ?? positivo(ultimo?.valor) });
  }

  /**
   * Gera (e põe na fila) o evento. Lead e Qualificado: só quem chegou por anúncio ou link rastreado.
   * Agendado e Finalizado: também as outras conversas, com "todos" ligado.
   * Devolve o evento enfileirado, ou undefined (desligado, conversa fora, regra desligada, sem valor ou já enviado).
   */
  async gerar(
    conversaId: string,
    chave: ChaveCapi | `etapa:${string}`,
    x: { regra?: RegraEvento; eventId?: string; valor?: number; servico?: string; conversa?: Conversa } = {},
  ): Promise<EventoCapi['payload'] | undefined> {
    const cfg = this.pronto();
    if (!cfg) return undefined;
    const regra = x.regra ?? cfg.eventos[chave as ChaveCapi];
    if (!regra?.ligado) return undefined;
    const { primeiro, ultimo } = await this.d.armazem.origem(conversaId);
    const rastreada = primeiro && (primeiro.canal === 'anuncio_meta' || primeiro.canal === 'link') ? primeiro : undefined;
    const conversao = chave === 'agendada' || chave === 'compareceu';
    if (!rastreada && !(conversao && cfg.todos)) return undefined;
    const c = x.conversa ?? (await this.d.buscarConversa(conversaId));
    if (!c) return undefined;
    const ficha = (await this.d.ficha?.(c).catch(() => undefined)) ?? {};
    const payload = this.montar(cfg, regra, chave, c, rastreada, ultimo, ficha, x);
    if (!payload) {
      if (chave === 'compareceu') this.log('Finalizado sem valor: a compra não foi para a Meta');
      return undefined;
    }
    const novo = await this.d.armazem.enfileirarCapi({
      eventId: String(payload.event_id),
      conversaId,
      nome: String(payload.event_name),
      chave,
      payload,
      proximaEm: this.agora(),
      teste: false,
    });
    if (!novo) return undefined;
    this.avisar();
    return payload;
  }

  /** Monta o evento no formato da Meta. `o` = origem rastreada (primeiro toque), quando houver. */
  montar(
    cfg: ConfigCapi,
    regra: RegraEvento,
    chave: string,
    c: Conversa,
    o: Origem | undefined,
    ultimo: Origem | undefined,
    ficha: FichaCapi,
    x: { eventId?: string; valor?: number; servico?: string } = {},
  ): Record<string, unknown> | undefined {
    const ctwa = (ultimo?.canal === 'anuncio_meta' && ultimo.ctwaClid) || o?.ctwaClid;
    const waba = cfg.wabaId || this.d.wabaDaUnidade?.(c.unidade);
    const evento: Record<string, unknown> = {
      event_time: Math.floor(this.agora().getTime() / 1000),
      event_id: x.eventId ?? `sintonia-${chave}-${c.id}`,
    };
    if (ctwa && waba && regra.mensagem) {
      evento.event_name = regra.mensagem;
      evento.action_source = 'business_messaging';
      evento.messaging_channel = 'whatsapp';
      evento.user_data = { whatsapp_business_account_id: waba, ctwa_clid: ctwa, ...(cfg.pageId ? { page_id: cfg.pageId } : {}) };
    } else {
      if (!regra.site) return undefined;
      evento.event_name = regra.site;
      evento.action_source = chave === 'compareceu' && cfg.vendaOnde !== 'conversa' ? 'physical_store' : 'chat';
      const ud = dadosDaCliente(c, ficha, o ?? (ultimo?.fbclid ? ultimo : undefined));
      // Sem telefone, e-mail, nome nem clique: a Meta não tem como achar a pessoa.
      if (!ud.ph && !ud.em && !ud.fbc && !ud.fn) return undefined;
      evento.user_data = ud;
    }
    if (chave === 'compareceu') {
      const valor = x.valor ?? positivo(ficha.valor) ?? positivo(cfg.valorPadrao);
      if (valor === undefined) return undefined; // Purchase sem valor a Meta recusa
      evento.custom_data = { currency: 'BRL', value: valor };
      return evento;
    }
    const cd: Record<string, unknown> = {};
    const camp = o?.campaignNome ?? o?.utmCampaign ?? (ultimo?.canal === 'anuncio_meta' ? (ultimo.campaignNome ?? ultimo.utmCampaign) : undefined);
    if (chave === 'agendada' && x.valor !== undefined) Object.assign(cd, { currency: 'BRL', value: x.valor });
    if (chave === 'agendada' && x.servico) cd.content_name = x.servico;
    else if (camp) cd.content_name = camp;
    if (Object.keys(cd).length) evento.custom_data = cd;
    return evento;
  }

  private avisar() {
    if (this.enviando) return;
    this.enviando = this.tick()
      .then(() => undefined)
      .catch((e) => this.log('Falha ao enviar eventos da CAPI', String(e)))
      .finally(() => {
        this.enviando = null;
      });
  }

  /** Espera o que estiver em andamento (testes). */
  async ocioso(): Promise<void> {
    while (this.tarefas.size || this.travas.size || this.enviando) {
      await Promise.all([...this.tarefas, ...this.travas.values()]);
      if (this.enviando) await this.enviando;
    }
  }

  /** Envia o que venceu. Chamado pelo relógio e logo depois de enfileirar. */
  async tick(): Promise<number> {
    const cfg = this.pronto();
    if (!cfg) return 0;
    let n = 0;
    const conta: Record<string, number> = {};
    for (const e of await this.d.armazem.reivindicarCapi(this.agora(), 20, 120_000)) {
      const s = await this.enviar(cfg, e);
      conta[s] = (conta[s] ?? 0) + 1;
      n++;
    }
    if (n) this.log('API de Conversões: envios', conta); // só contagens
    return n;
  }

  private async enviar(cfg: ConfigCapi, e: EventoCapi): Promise<EventoCapi['situacao']> {
    const url = `https://graph.facebook.com/${encodeURIComponent(cfg.versao)}/${encodeURIComponent(cfg.datasetId!)}/events?access_token=${encodeURIComponent(cfg.token!)}`;
    const corpo: Record<string, unknown> = { data: [e.payload] };
    if (cfg.testeCodigo) corpo.test_event_code = cfg.testeCodigo;
    let status = 0;
    let txt = '';
    try {
      const r = await (this.d.fetchFn ?? fetch)(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(corpo), signal: AbortSignal.timeout(20_000) });
      status = r.status;
      txt = (await r.text().catch(() => '')).slice(0, 1500);
    } catch (x) {
      txt = `sem resposta: ${String((x as Error).message ?? x)}`.slice(0, 500);
    }
    const agora = this.agora();
    if (status >= 200 && status < 300) {
      await this.d.armazem.concluirCapi(e.id, { situacao: 'enviado', resposta: txt || String(status), enviadoEm: agora });
      return 'enviado';
    }
    const resposta = status ? `${status}: ${txt}` : txt;
    // Recusa da Meta (dados errados, token sem permissão): não adianta repetir. Rede, 429 ou 5xx: tenta de novo.
    const repetir = !status || status === 429 || status >= 500;
    if (!repetir) {
      await this.d.armazem.concluirCapi(e.id, { situacao: 'erro', resposta });
      return 'erro';
    }
    if (e.tentativas >= MAX_TENTATIVAS) {
      await this.d.armazem.concluirCapi(e.id, { situacao: 'desistiu', resposta });
      return 'desistiu';
    }
    const espera = ESPERAS_MIN[Math.min(e.tentativas - 1, ESPERAS_MIN.length - 1)]!;
    await this.d.armazem.concluirCapi(e.id, { situacao: 'pendente', resposta, proximaEm: new Date(agora.getTime() + espera * 60_000) });
    return 'pendente';
  }

  /**
   * Botão "Enviar evento de teste": um evento fictício (padrão: o Agendado) com o código de teste do
   * Gerenciador de Eventos, para conferir dataset, token e o nome do evento sem misturar com os dados reais.
   */
  async enviarTeste(chave: 'lead' | 'agendada' | 'compareceu' = 'agendada'): Promise<EventoCapi> {
    const cfg = this.d.config();
    if (!cfg.datasetId || !cfg.token) throw Object.assign(new Error('Preencha o Dataset (Pixel) ID e o token de acesso.'), { statusCode: 400 });
    if (!cfg.testeCodigo) throw Object.assign(new Error('Preencha o código de evento de teste (Gerenciador de Eventos › Eventos de teste) para não misturar com os dados reais.'), { statusCode: 400 });
    const agora = this.agora();
    const nome = cfg.eventos[chave].site || MAPA_PADRAO[chave].site;
    const payload = {
      event_name: nome,
      event_time: Math.floor(agora.getTime() / 1000),
      event_id: `sintonia-teste-${chave}-${agora.getTime()}`,
      action_source: chave === 'compareceu' && cfg.vendaOnde !== 'conversa' ? 'physical_store' : 'chat',
      user_data: { ph: [sha256('5571900000000')], fn: [sha256('teste')], ln: [sha256('sintonia')], country: [sha256('br')], external_id: [sha256('sintonia-teste')] },
      custom_data: chave === 'lead' ? { content_name: 'Teste da Sintonia' } : { content_name: 'Teste da Sintonia', currency: 'BRL', value: 100 },
    };
    await this.d.armazem.enfileirarCapi({ eventId: payload.event_id, nome: payload.event_name, chave: 'teste', payload, proximaEm: new Date(0), teste: true });
    const [e] = (await this.d.armazem.eventosCapi(20)).filter((y) => y.eventId === payload.event_id);
    // Envia agora mesmo, mesmo com a CAPI desligada (o teste vale para conferir a configuração).
    const reivindicados = await this.d.armazem.reivindicarCapi(agora, 50, 120_000);
    const alvo = reivindicados.find((y) => y.eventId === payload.event_id) ?? e!;
    await this.enviar({ ...cfg, testeCodigo: cfg.testeCodigo }, alvo);
    // Os outros que vieram junto voltam para a fila normal.
    for (const y of reivindicados) if (y.id !== alvo.id) await this.d.armazem.concluirCapi(y.id, { situacao: 'pendente', resposta: y.resposta ?? '', proximaEm: agora });
    return (await this.d.armazem.eventosCapi(50)).find((y) => y.id === alvo.id)!;
  }
}
