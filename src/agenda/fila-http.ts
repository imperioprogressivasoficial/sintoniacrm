import { AsyncLocalStorage } from 'node:async_hooks';
import { dataISO, horaHHmm, MIN, partesBahia } from '../util/tempo.js';
import type { GuardaAgenda, TipoLista } from './guarda-agenda.js';
import { ErroAgenda } from './sistema.js';

/**
 * Base comum dos clientes de agenda (Trinks, Avec, AppBarber): o mesmo cuidado com a cota em todos.
 * - fila única: nunca duas chamadas ao mesmo tempo, sempre com pausa mínima entre elas;
 * - prioridade (trinks-limite): chamadas de gente (Agendar do CRM, IA respondendo cliente, marcar/remarcar) passam na
 *   frente das de segundo plano (espelho da agenda, importação de clientes). Quem roda em segundo plano chama dentro de
 *   `emSegundoPlano(...)`; o resto é de gente;
 * - disjuntor (trinks-limite): 429 que persiste → a fila "descansa" (1, 2, 5, 10, 15, 30 min, crescendo) e, enquanto
 *   isso, responde na hora com ErroLimiteAgenda (status 429, mensagem clara) sem chamar o sistema e sem gastar cota.
 *   Volta ao normal na primeira chamada que der certo. O estado fica no banco (sobrevive a reinício);
 * - cota do mês (trinks-limite): conta as chamadas por dia; o segundo plano só usa a parte dele da cota
 *   (`fundoPct` de `cotaMes`, dividida pelos dias do mês) e para quando acaba, deixando o resto para gente;
 * - cache em memória com prazo (horários vagos por minutos) e cache que sobrevive a publicação (serviços e
 *   profissionais no banco, usados mesmo velhos quando o sistema está no limite ou fora).
 */

export type MetodoHttp = 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE';
export type Prioridade = 'gente' | 'fundo';

// ---------------------------------------------------------------- prioridade

const contexto = new AsyncLocalStorage<Prioridade>();

/** Tudo que `fn` chamar nos sistemas de agenda vai com prioridade de segundo plano (atrás das chamadas de gente). */
export function emSegundoPlano<T>(fn: () => T): T {
  return contexto.run('fundo', fn);
}

/** Prioridade de quem está chamando agora (padrão: gente). */
export const prioridadeAtual = (): Prioridade => contexto.getStore() ?? 'gente';

// ---------------------------------------------------------------- dado velho

const velhos = new WeakMap<object, Date>();

/** Marca uma lista que veio do cache guardado porque o sistema não respondeu (pode estar desatualizada). */
export function marcarDesatualizado<T extends object>(lista: T, desde: Date): T {
  velhos.set(lista, desde);
  return lista;
}

/** Quando foi lida a lista, se ela veio do cache guardado porque o sistema não respondeu; null = está em dia. */
export const desatualizadoDesde = (lista: unknown): Date | null => (lista && typeof lista === 'object' ? (velhos.get(lista) ?? null) : null);

// ---------------------------------------------------------------- erro de limite

export type MotivoLimite = 'minuto' | 'mes' | 'fundo';

/** O sistema de agenda está no limite (ou a parte do segundo plano acabou). statusCode 429 chega igual à tela. */
export class ErroLimiteAgenda extends ErroAgenda {
  readonly statusCode = 429;
  readonly codigo = 'agenda_no_limite';
  constructor(
    mensagem: string,
    readonly ate: Date | null,
    readonly motivo: MotivoLimite,
  ) {
    super(429, mensagem);
  }
}

/** "14:35" se for hoje; "01/12 às 14:35" se for outro dia. */
export function quandoTexto(ate: Date, agora: Date): string {
  const hora = horaHHmm(ate);
  if (dataISO(ate) === dataISO(agora)) return hora;
  const [, m, d] = dataISO(ate).split('-');
  return `${d}/${m} às ${hora}`;
}

// ---------------------------------------------------------------- configuração

export interface ConfigLimite {
  /** Descanso (minutos) depois de cada 429 seguido; o último se repete. */
  descansosMin: number[];
  /** Novas tentativas de uma chamada de gente quando o sistema diz "muitas por minuto" (a cota do mês não tenta de novo). */
  tentativas429: number;
  /** Chamadas por mês que a chave aguenta (0 = não conta). */
  cotaMes: number;
  /** Parte da cota do mês (%) que o segundo plano pode usar. */
  fundoPct: number;
}

export const LIMITE_PADRAO: ConfigLimite = { descansosMin: [1, 2, 5, 10, 15, 30], tentativas429: 3, cotaMes: 0, fundoPct: 40 };

export interface OpcoesFila {
  baseUrl: string;
  /** Pausa mínima entre chamadas (ms). */
  intervaloMs?: number;
  /** Tempo máximo de cada chamada (ms). Sem isso, uma API travada seguraria a fila inteira. */
  timeoutMs?: number;
  /** Disjuntor e cota (lido a cada uso: pode mudar sem reiniciar). */
  limites?: Partial<ConfigLimite> | (() => Partial<ConfigLimite>);
  fetchFn?: typeof fetch;
  agora?: () => number;
  dormir?: (ms: number) => Promise<void>;
}

export interface PedidoHttp {
  query?: Record<string, string>;
  corpo?: unknown;
  cabecalhos?: Record<string, string>;
}

export interface UsoFila {
  hoje: { dia: string; gente: number; fundo: number; limitadas: number };
  mes: { gente: number; fundo: number; limitadas: number };
  cotaMes: number;
  /** Quantas chamadas de segundo plano cabem por dia (0 = sem conta). */
  fundoPorDia: number;
}

export interface EstadoFila {
  /** O disjuntor está ligado: nenhuma chamada sai até `ate`. */
  noLimite: boolean;
  ate: Date | null;
  motivo: MotivoLimite | null;
  /** O segundo plano parou (disjuntor ligado ou a parte dele da cota já foi usada por enquanto). */
  fundoPausado: boolean;
  /** Mensagem pronta para a tela ("O Trinks está no limite até 14:35…"); null = tudo normal. */
  mensagem: string | null;
  uso: UsoFila;
}

interface Item {
  metodo: MetodoHttp;
  caminho: string;
  op: PedidoHttp;
  prioridade: Prioridade;
  resolve: (v: unknown) => void;
  reject: (e: unknown) => void;
}

/** Retry-After em segundos ou data HTTP → ms (null = não veio). */
function retryAfterMs(valor: string | null, agora: number): number | null {
  if (!valor) return null;
  const s = Number(valor);
  if (Number.isFinite(s) && s >= 0) return s * 1000;
  const t = Date.parse(valor);
  return Number.isNaN(t) ? null : Math.max(0, t - agora);
}

export abstract class ClienteHttpFila {
  protected baseUrl: string;
  protected readonly intervaloMs: number;
  protected readonly timeoutMs: number;
  protected readonly fetchFn: typeof fetch;
  protected readonly agora: () => number;
  protected readonly dormir: (ms: number) => Promise<void>;
  private readonly limites: () => Partial<ConfigLimite>;
  private readonly pendentes: Record<Prioridade, Item[]> = { gente: [], fundo: [] };
  private trabalhando = false;
  private ultimaChamada = 0;
  private readonly cache = new Map<string, { expira: number; valor: unknown; em: number }>();
  private guarda: GuardaAgenda | null = null;
  /** Disjuntor: até quando não chamamos o sistema (ms), quantos 429 seguidos e por quê. */
  private limiteAte: number | null = null;
  private passo = 0;
  private motivo: 'minuto' | 'mes' | null = null;
  private usoHoje = { dia: '', gente: 0, fundo: 0, limitadas: 0 };
  /** Uso do mês até ontem. */
  private usoMesAntes = { mes: '', gente: 0, fundo: 0, limitadas: 0 };
  /** Quantas chamadas reais foram feitas (para o painel de consumo). */
  chamadas = 0;

  constructor(o: OpcoesFila) {
    this.baseUrl = o.baseUrl.replace(/\/$/, '');
    this.intervaloMs = o.intervaloMs ?? 1200;
    this.timeoutMs = o.timeoutMs ?? 20_000;
    this.fetchFn = o.fetchFn ?? fetch;
    this.agora = o.agora ?? Date.now;
    this.dormir = o.dormir ?? ((ms) => new Promise((r) => setTimeout(r, ms)));
    const l = o.limites;
    this.limites = typeof l === 'function' ? l : () => l ?? {};
  }

  /** Erro devolvido quando a API responde fora de 2xx. Cada sistema tem a sua classe. */
  protected abstract erroHttp(status: number, mensagem: string): Error;
  /** Nome curto que aparece nas mensagens de erro ("Trinks", "Avec"…). */
  protected abstract readonly rotulo: string;

  private get sistemaGuarda(): string {
    return this.rotulo.toLowerCase();
  }

  private config(): ConfigLimite {
    const c = { ...LIMITE_PADRAO, ...this.limites() };
    const descansos = (c.descansosMin ?? []).filter((n) => Number.isFinite(n) && n > 0);
    return { ...c, descansosMin: descansos.length ? descansos : LIMITE_PADRAO.descansosMin };
  }

  /**
   * Liga o banco: o descanso, o uso do mês e o cache de serviços/profissionais passam a sobreviver a reinício.
   * Lê o que já estava guardado (um descanso ainda valendo continua valendo depois de publicar).
   */
  async usarGuarda(g: GuardaAgenda): Promise<void> {
    this.guarda = g;
    const l = await g.lerLimite(this.sistemaGuarda).catch(() => null);
    if (l) {
      this.limiteAte = l.limiteAte ? l.limiteAte.getTime() : null;
      this.passo = l.passo;
      this.motivo = l.motivo === 'mes' || l.motivo === 'minuto' ? l.motivo : null;
    }
    const hoje = dataISO(new Date(this.agora()));
    const usos = await g.uso(this.sistemaGuarda, `${hoje.slice(0, 7)}-01`).catch(() => []);
    this.usoMesAntes = { mes: hoje.slice(0, 7), gente: 0, fundo: 0, limitadas: 0 };
    this.usoHoje = { dia: hoje, gente: 0, fundo: 0, limitadas: 0 };
    for (const u of usos) {
      const alvo = u.dia === hoje ? this.usoHoje : this.usoMesAntes;
      alvo.gente += u.gente;
      alvo.fundo += u.fundo;
      alvo.limitadas += u.limitadas;
    }
  }

  // ---------------------------------------------------------------- estado (tela e IA)

  /** O disjuntor está ligado agora? */
  limitado(): boolean {
    return this.limiteAte !== null && this.agora() < this.limiteAte;
  }

  /** O segundo plano pode chamar agora? (sem disjuntor e com a parte dele da cota de hoje sobrando) */
  fundoLiberado(): boolean {
    return !this.limitado() && this.cabeFundo();
  }

  /** Até quando a fila descansa (null = não está no limite). */
  get limiteAteData(): Date | null {
    return this.limitado() ? new Date(this.limiteAte!) : null;
  }

  estadoLimite(): EstadoFila {
    const noLimite = this.limitado();
    const ate = noLimite ? new Date(this.limiteAte!) : null;
    const fundoAcabou = !this.cabeFundo();
    return {
      noLimite,
      ate,
      motivo: noLimite ? this.motivo : fundoAcabou ? 'fundo' : null,
      fundoPausado: noLimite || fundoAcabou,
      mensagem: noLimite ? this.mensagemLimite() : fundoAcabou ? this.mensagemFundo() : null,
      uso: this.uso(),
    };
  }

  uso(): UsoFila {
    this.virarDia();
    const c = this.config();
    return {
      hoje: { ...this.usoHoje },
      mes: {
        gente: this.usoMesAntes.gente + this.usoHoje.gente,
        fundo: this.usoMesAntes.fundo + this.usoHoje.fundo,
        limitadas: this.usoMesAntes.limitadas + this.usoHoje.limitadas,
      },
      cotaMes: c.cotaMes,
      fundoPorDia: this.fundoPorDia(c),
    };
  }

  private fundoPorDia(c: ConfigLimite): number {
    if (!c.cotaMes || c.cotaMes <= 0) return 0;
    const [a, m] = dataISO(new Date(this.agora())).split('-').map(Number) as [number, number];
    const diasNoMes = new Date(Date.UTC(a, m, 0)).getUTCDate();
    return Math.max(1, Math.floor((c.cotaMes * Math.min(100, Math.max(0, c.fundoPct))) / 100 / diasNoMes));
  }

  /**
   * A parte do segundo plano é espalhada pelo dia (com folga de 1 hora): ele não gasta tudo de manhã e fica sem
   * nada à tarde.
   */
  private cabeFundo(): boolean {
    const porDia = this.fundoPorDia(this.config());
    if (!porDia) return true;
    this.virarDia();
    const p = partesBahia(new Date(this.agora()));
    const fracao = Math.min(1, (p.hora * 60 + p.minuto + 60) / 1440);
    return this.usoHoje.fundo < Math.ceil(porDia * fracao);
  }

  private mensagemLimite(): string {
    const ate = new Date(this.limiteAte!);
    const quando = quandoTexto(ate, new Date(this.agora()));
    return this.motivo === 'mes'
      ? `A cota de consultas da chave do ${this.rotulo} acabou (o ${this.rotulo} respondeu "limite excedido"). A Sintonia tenta de novo às ${quando}. Para não parar, peça ao ${this.rotulo} mais consultas por mês ou uma chave só para a Sintonia.`
      : `O ${this.rotulo} está no limite de consultas agora. A Sintonia tenta de novo às ${quando}.`;
  }

  private mensagemFundo(): string {
    return `As leituras automáticas do ${this.rotulo} estão em pausa para guardar a cota do mês para os atendimentos. Voltam aos poucos ao longo do dia.`;
  }

  private erroLimite(): ErroLimiteAgenda {
    return new ErroLimiteAgenda(this.mensagemLimite(), new Date(this.limiteAte!), this.motivo ?? 'minuto');
  }

  // ---------------------------------------------------------------- uso

  private virarDia(): void {
    const hoje = dataISO(new Date(this.agora()));
    if (this.usoHoje.dia === hoje) return;
    const mes = hoje.slice(0, 7);
    if (this.usoMesAntes.mes !== mes) this.usoMesAntes = { mes, gente: 0, fundo: 0, limitadas: 0 };
    if (this.usoHoje.dia.slice(0, 7) === mes) {
      this.usoMesAntes.gente += this.usoHoje.gente;
      this.usoMesAntes.fundo += this.usoHoje.fundo;
      this.usoMesAntes.limitadas += this.usoHoje.limitadas;
    }
    this.usoHoje = { dia: hoje, gente: 0, fundo: 0, limitadas: 0 };
  }

  private contar(campo: 'gente' | 'fundo' | 'limitadas'): void {
    this.virarDia();
    this.usoHoje[campo]++;
    void this.guarda?.somarUso(this.sistemaGuarda, this.usoHoje.dia, campo).catch(() => undefined);
  }

  // ---------------------------------------------------------------- disjuntor

  private abrir(motivo: 'minuto' | 'mes', retryMs: number | null): void {
    const c = this.config();
    this.passo++;
    const min = c.descansosMin[Math.min(this.passo - 1, c.descansosMin.length - 1)]!;
    this.limiteAte = this.agora() + Math.max(min * MIN, retryMs ?? 0);
    this.motivo = motivo;
    void this.guarda?.gravarLimite(this.sistemaGuarda, { limiteAte: new Date(this.limiteAte), passo: this.passo, motivo }).catch(() => undefined);
  }

  private fechar(): void {
    if (!this.passo && this.limiteAte === null) return;
    this.passo = 0;
    this.limiteAte = null;
    this.motivo = null;
    void this.guarda?.gravarLimite(this.sistemaGuarda, { limiteAte: null, passo: 0, motivo: null }).catch(() => undefined);
  }

  // ---------------------------------------------------------------- cache

  protected limparCache(): void {
    this.cache.clear();
  }

  protected invalidar(prefixo: string): void {
    for (const k of this.cache.keys()) if (k.startsWith(prefixo)) this.cache.delete(k);
  }

  protected async emCache<T>(chave: string, ttlMs: number, carregar: () => Promise<T>): Promise<T> {
    const c = this.cache.get(chave);
    if (c && c.expira > this.agora()) return c.valor as T;
    const valor = await carregar();
    this.cache.set(chave, { expira: this.agora() + ttlMs, valor, em: this.agora() });
    return valor;
  }

  /**
   * Cache que sobrevive a publicação (serviços e profissionais): memória → banco (se ainda no prazo) → sistema.
   * Se o sistema não responde (limite, fora do ar), devolve a última lista guardada, mesmo velha, marcada com
   * `desatualizadoDesde`. Sem nada guardado, o erro segue.
   */
  protected async emCacheDuravel<T>(tipo: TipoLista, local: string, ttlMs: number, carregar: () => Promise<T[]>): Promise<T[]> {
    const chave = `${tipo}:${local}`;
    const agora = this.agora();
    const c = this.cache.get(chave);
    if (c && c.expira > agora) return c.valor as T[];
    const salvo = this.guarda ? await this.guarda.lerLista(this.sistemaGuarda, local, tipo).catch(() => null) : null;
    if (salvo && agora - salvo.atualizadoEm.getTime() < ttlMs) {
      this.cache.set(chave, { expira: salvo.atualizadoEm.getTime() + ttlMs, valor: salvo.itens, em: salvo.atualizadoEm.getTime() });
      return salvo.itens as T[];
    }
    try {
      const valor = await carregar();
      this.cache.set(chave, { expira: this.agora() + ttlMs, valor, em: this.agora() });
      void this.guarda?.gravarLista(this.sistemaGuarda, local, tipo, valor, new Date(this.agora())).catch(() => undefined);
      return valor;
    } catch (e) {
      const velho = salvo
        ? { itens: salvo.itens as T[], em: salvo.atualizadoEm.getTime() }
        : c && !desatualizadoDesde(c.valor)
          ? { itens: c.valor as T[], em: c.em }
          : c
            ? { itens: c.valor as T[], em: desatualizadoDesde(c.valor)!.getTime() }
            : null;
      if (!velho) throw e;
      const lista = marcarDesatualizado([...velho.itens], new Date(velho.em));
      // Por 2 minutos não tenta de novo (o sistema fora do ar seguraria cada pedido pelo tempo máximo).
      this.cache.set(chave, { expira: this.agora() + Math.min(ttlMs, 2 * MIN), valor: lista, em: velho.em });
      return lista;
    }
  }

  // ---------------------------------------------------------------- fila

  /** Toda chamada passa por uma fila única: nunca duas ao mesmo tempo, sempre com pausa; as de gente na frente. */
  protected enfileirar<T>(metodo: MetodoHttp, caminho: string, op: PedidoHttp = {}): Promise<T> {
    const prioridade = prioridadeAtual();
    return new Promise<T>((resolve, reject) => {
      this.pendentes[prioridade].push({ metodo, caminho, op, prioridade, resolve: resolve as (v: unknown) => void, reject });
      void this.bombear();
    });
  }

  /** Quantas chamadas esperam na fila (painel e testes). */
  get naFila(): { gente: number; fundo: number } {
    return { gente: this.pendentes.gente.length, fundo: this.pendentes.fundo.length };
  }

  private async bombear(): Promise<void> {
    if (this.trabalhando) return;
    this.trabalhando = true;
    try {
      for (;;) {
        const item = this.pendentes.gente.shift() ?? this.pendentes.fundo.shift();
        if (!item) break;
        try {
          item.resolve(await this.executar(item));
        } catch (e) {
          item.reject(e);
        }
      }
    } finally {
      this.trabalhando = false;
    }
  }

  private async executar(item: Item): Promise<unknown> {
    const { metodo, caminho, op, prioridade } = item;
    // Disjuntor ligado: responde na hora, sem chamar (nem gastar cota).
    if (this.limitado()) throw this.erroLimite();
    if (prioridade === 'fundo' && !this.cabeFundo()) throw new ErroLimiteAgenda(this.mensagemFundo(), null, 'fundo');

    const url = new URL(this.baseUrl + caminho);
    for (const [k, v] of Object.entries(op.query ?? {})) url.searchParams.set(k, v);

    for (let tentativa = 0; ; tentativa++) {
      const espera = this.ultimaChamada + this.intervaloMs - this.agora();
      if (espera > 0) await this.dormir(espera);
      // Ligou enquanto esta esperava (outra chamada levou 429): não insiste.
      if (this.limitado()) throw this.erroLimite();
      this.ultimaChamada = this.agora();
      this.chamadas++;
      this.contar(prioridade);

      const resp = await this.fetchFn(url, {
        method: metodo,
        headers: {
          ...(op.cabecalhos ?? {}),
          accept: 'application/json',
          ...(op.corpo ? { 'content-type': 'application/json' } : {}),
        },
        body: op.corpo ? JSON.stringify(op.corpo) : undefined,
        signal: AbortSignal.timeout(this.timeoutMs),
      });

      if (resp.status === 429) {
        const texto = await resp.text().catch(() => '');
        this.contar('limitadas');
        // "Limit Exceeded" = a cota do mês acabou (Trinks): tentar de novo só gasta. "Too Many Requests" = do minuto.
        const cotaDoMes = /limit exceeded|quota/i.test(texto);
        const retry = retryAfterMs(resp.headers.get('retry-after'), this.agora());
        const c = this.config();
        if (!cotaDoMes && prioridade === 'gente' && tentativa < c.tentativas429) {
          await this.dormir(Math.min(retry ?? 2000 * 2 ** tentativa, 20_000));
          continue;
        }
        this.abrir(cotaDoMes ? 'mes' : 'minuto', retry);
        throw this.erroLimite();
      }
      // O sistema respondeu (mesmo com outro erro): a chave não está no limite.
      this.fechar();
      const texto = await resp.text();
      if (!resp.ok) throw this.erroHttp(resp.status, `${this.rotulo} ${metodo} ${caminho} → ${resp.status}: ${texto.slice(0, 300)}`);
      return texto ? JSON.parse(texto) : {};
    }
  }
}
