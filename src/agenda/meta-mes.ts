import type pg from 'pg';
import type { UnidadeId } from '../domain.js';
import { nomeUnidade, unidadesComAgenda } from '../unidades.js';
import { dataISO, HORA, horaHHmm } from '../util/tempo.js';
import { horaDoSistema } from './agenda-externa.js';
import { agendaDaUnidade } from './agendar.js';
import { emSegundoPlano, ErroLimiteAgenda } from './fila-http.js';
import type { AgendamentoDaAgenda, FonteAgenda } from './sistema.js';

/**
 * meta-trinks (dono 01/12): a "Meta do mês · Agendamentos" do Dashboard conta os agendamentos CRIADOS no mês no
 * sistema de agenda (Trinks) de todas as unidades, inclusive os que a recepção marca direto no Trinks. Os da Sintonia
 * também estão no Trinks: cada agendamento é contado uma vez só, pelo id dele no Trinks.
 *
 * O problema: a API do Trinks (GET /v1/agendamentos) só filtra pela data do ATENDIMENTO e não devolve a data de
 * cadastro. A aproximação usada aqui:
 * - "corte" do mês: o maior id entre os agendamentos dos últimos dias do mês anterior. O id do Trinks é um número que
 *   só cresce (quem foi cadastrado depois tem id maior), então id acima do corte = cadastrado neste mês;
 * - aviso do Trinks (webhook, POST /webhooks/trinks/:token): agendamento cadastrado agora entra na hora e conta mesmo
 *   sem corte; alterado/cancelado/fechamento atualiza o que já está guardado (id como chave: aviso repetido não soma);
 * - o que o espelho da agenda e a importação já leem (próximos 14 dias) entra de graça, sem chamada a mais;
 * - leitura de reserva pela API, bem espaçada e só quando o aviso do Trinks não está chegando (nada nas últimas 24 h):
 *   os próximos 14 dias quando o espelho não leu nas últimas horas, os dias 14 a 60 a cada 6 h e, uma vez por dia,
 *   o dia que passou (pega o que foi marcado e atendido no mesmo dia e os cancelamentos).
 * Cancelados (status 9) e os que sumiram da agenda não contam. Tudo fica no banco: a tela só lê o número guardado.
 *
 * Limites (escritos também no relatório): um agendamento cadastrado no fim do mês anterior, depois do último
 * horário daquele mês, pode cair neste mês; um cadastrado para daqui a mais de 60 dias só entra quando chegar perto
 * (ou pelo aviso); cada serviço marcado no Trinks é um agendamento (a cliente que marca 2 serviços conta 2).
 */

export interface ItemMes {
  /** Dia do atendimento (AAAA-MM-DD; '' quando o aviso não disse). */
  d: string;
  /** 1 = cancelado ou sumiu da agenda (não conta). */
  x?: 1;
  /** 1 = o Trinks avisou que foi cadastrado agora (conta mesmo sem o corte). */
  n?: 1;
}

export interface EstadoMes {
  unidade: UnidadeId;
  /** AAAA-MM */
  mes: string;
  /** Ids acima deste foram cadastrados no mês. null = ainda não lido. */
  corte: number | null;
  itens: Record<string, ItemMes>;
  /** Último dia que já passou e foi lido inteiro. */
  passadoAte: string | null;
  /** Última vez que os próximos 14 dias foram lidos (espelho ou leitura própria). */
  pertoEm: Date | null;
  /** Última leitura dos dias 14 a 60. */
  longeEm: Date | null;
  /** Último aviso (webhook) do Trinks para a unidade. */
  avisoEm: Date | null;
  atualizadoEm: Date;
}

export interface ArmazemMetaMes {
  ler(empresaId: string, mes: string): Promise<EstadoMes[]>;
  gravar(empresaId: string, e: EstadoMes): Promise<void>;
  /** Apaga os meses antes deste. */
  limparAntes(empresaId: string, mes: string): Promise<void>;
}

export class ArmazemMetaMesMemoria implements ArmazemMetaMes {
  private readonly m = new Map<string, EstadoMes>();
  async ler(empresaId: string, mes: string) {
    return [...this.m.entries()].filter(([k, v]) => k.startsWith(`${empresaId}|`) && v.mes === mes).map(([, v]) => structuredClone(v));
  }
  async gravar(empresaId: string, e: EstadoMes) {
    this.m.set(`${empresaId}|${e.unidade}|${e.mes}`, structuredClone(e));
  }
  async limparAntes(empresaId: string, mes: string) {
    for (const [k, v] of this.m) if (k.startsWith(`${empresaId}|`) && v.mes < mes) this.m.delete(k);
  }
}

type LinhaMeta = {
  unidade: string;
  mes: string;
  corte: string | null;
  itens: Record<string, ItemMes> | null;
  passado_ate: string | null;
  perto_em: Date | null;
  longe_em: Date | null;
  aviso_em: Date | null;
  atualizado_em: Date;
};

export class ArmazemMetaMesPostgres implements ArmazemMetaMes {
  constructor(private readonly pool: pg.Pool) {}
  async ler(empresaId: string, mes: string) {
    const { rows } = await this.pool.query<LinhaMeta>(
      `select unidade, mes, corte, itens, to_char(passado_ate, 'YYYY-MM-DD') as passado_ate, perto_em, longe_em, aviso_em, atualizado_em
         from sintonia.meta_agenda_mes where empresa_id = $1 and mes = $2`,
      [empresaId, mes],
    );
    return rows.map((r) => ({
      unidade: r.unidade,
      mes: r.mes,
      corte: r.corte == null ? null : Number(r.corte),
      itens: r.itens && typeof r.itens === 'object' ? r.itens : {},
      passadoAte: r.passado_ate,
      pertoEm: r.perto_em,
      longeEm: r.longe_em,
      avisoEm: r.aviso_em,
      atualizadoEm: r.atualizado_em,
    }));
  }
  async gravar(empresaId: string, e: EstadoMes) {
    await this.pool.query(
      `insert into sintonia.meta_agenda_mes (empresa_id, unidade, mes, corte, itens, passado_ate, perto_em, longe_em, aviso_em, atualizado_em)
       values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
       on conflict (empresa_id, unidade, mes) do update set corte = excluded.corte, itens = excluded.itens, passado_ate = excluded.passado_ate,
         perto_em = excluded.perto_em, longe_em = excluded.longe_em, aviso_em = excluded.aviso_em, atualizado_em = excluded.atualizado_em`,
      [empresaId, e.unidade, e.mes, e.corte, JSON.stringify(e.itens), e.passadoAte, e.pertoEm, e.longeEm, e.avisoEm, e.atualizadoEm],
    );
  }
  async limparAntes(empresaId: string, mes: string) {
    await this.pool.query('delete from sintonia.meta_agenda_mes where empresa_id = $1 and mes < $2', [empresaId, mes]);
  }
}

// ---------------------------------------------------------------- datas

/** "AAAA-MM-DD" + n dias. */
export function somarDias(data: string, n: number): string {
  const [a, m, d] = data.split('-').map(Number) as [number, number, number];
  return new Date(Date.UTC(a, m - 1, d + n)).toISOString().slice(0, 10);
}

/** Dia do atendimento (horário do salão). */
function diaDe(texto: string | null | undefined): string {
  const d = horaDoSistema(texto ?? null);
  return d ? dataISO(d) : '';
}

const ehCancelado = (a: Pick<AgendamentoDaAgenda, 'cancelado' | 'status'>) => Boolean(a.cancelado || a.status?.id === 9);

/** A lista do sistema chega cortada em 20 páginas de 50: com 1.000 ou mais, não dá para dizer que alguém sumiu. */
const LISTA_CHEIA = 1000;

type ComLimite = Partial<{ fundoLiberado(): boolean }>;
const fundoLiberado = (s: object) => (s as ComLimite).fundoLiberado?.() ?? true;

// ---------------------------------------------------------------- aviso (webhook) do Trinks

export type TipoAviso = 'criado' | 'alterado' | 'cancelado' | 'excluido' | 'fechamento' | 'outro';

export interface AgendamentoDoAviso {
  id: number;
  dataHoraInicio: string | null;
  cancelado: boolean;
}

export interface AvisoTrinks {
  tipo: TipoAviso;
  /** Nome do evento como veio (só para o log). */
  evento: string | null;
  estabelecimento: string | null;
  agendamentos: AgendamentoDoAviso[];
}

const texto = (v: unknown): string | null => (typeof v === 'string' && v.trim() ? v.trim() : typeof v === 'number' && Number.isFinite(v) ? String(v) : null);
const numero = (v: unknown): number | null => {
  const n = typeof v === 'number' ? v : typeof v === 'string' && /^\d+$/.test(v.trim()) ? Number(v.trim()) : NaN;
  return Number.isInteger(n) && n > 0 ? n : null;
};
/** Primeiro valor de uma lista de nomes de campo, sem ligar para maiúsculas. */
function campo(o: Record<string, unknown>, nomes: string[]): unknown {
  const alvo = new Set(nomes.map((n) => n.toLowerCase()));
  for (const [k, v] of Object.entries(o)) if (alvo.has(k.toLowerCase()) && v != null && v !== '') return v;
  return undefined;
}
const obj = (v: unknown): v is Record<string, unknown> => Boolean(v) && typeof v === 'object' && !Array.isArray(v);

function tipoDoEvento(evento: string | null): TipoAviso {
  const e = (evento ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
  if (!e) return 'outro';
  if (/cancel/.test(e)) return 'cancelado';
  if (/exclu|delet|remov|apag/.test(e)) return 'excluido';
  if (/fecha|comanda|conta|checkout/.test(e)) return 'fechamento';
  if (/cadastr|cria|novo|nova|insert|created|add|inclu/.test(e)) return 'criado';
  if (/alter|atualiz|edit|update|chang|status|confirm|finaliz|remarc/.test(e)) return 'alterado';
  return 'outro';
}

/**
 * Lê o aviso do Trinks sem depender de um formato só (a documentação não traz o corpo): procura o nome do evento, o
 * estabelecimento e todo objeto que pareça um agendamento (campo agendamentoId, ou id dentro de algo chamado
 * "agendamento"). Nada aqui guarda dado da cliente.
 */
export function lerAvisoTrinks(corpo: unknown, cabecalhos: Record<string, unknown> = {}): AvisoTrinks {
  const raiz = obj(corpo) ? corpo : Array.isArray(corpo) ? { itens: corpo } : {};
  const evento = texto(campo(raiz, ['evento', 'event', 'eventType', 'tipoEvento', 'tipo', 'type', 'acao', 'action', 'topic', 'nomeEvento', 'webhook']))
    ?? (obj(raiz.data) ? texto(campo(raiz.data, ['evento', 'event', 'eventType', 'tipo', 'type', 'acao'])) : null);
  const tipo = tipoDoEvento(evento);
  let estabelecimento: string | null = null;
  const vistos = new Map<number, AgendamentoDoAviso>();

  const olhar = (v: unknown, chave: string, prof: number, dentroDeAgendamento: boolean): void => {
    if (prof > 5 || v == null) return;
    if (Array.isArray(v)) {
      for (const x of v.slice(0, 500)) olhar(x, chave, prof + 1, dentroDeAgendamento);
      return;
    }
    if (!obj(v)) return;
    estabelecimento ??= texto(campo(v, ['estabelecimentoId', 'idEstabelecimento', 'estabelecimento_id']));
    const est = campo(v, ['estabelecimento']);
    if (!estabelecimento && obj(est)) estabelecimento = texto(campo(est, ['id']));
    const ehAgendamento = dentroDeAgendamento || /agendamento/i.test(chave);
    const id = numero(campo(v, ['agendamentoId', 'idAgendamento', 'agendamento_id'])) ?? (ehAgendamento ? numero(campo(v, ['id'])) : null);
    if (id) {
      const status = campo(v, ['status', 'situacao']);
      const statusId = obj(status) ? numero(campo(status, ['id'])) : numero(status);
      const statusNome = obj(status) ? texto(campo(status, ['nome', 'descricao'])) : texto(status);
      const cancelado = statusId === 9 || /cancel/i.test(statusNome ?? '') || Boolean(campo(v, ['cancelado'])) || Boolean(campo(v, ['cancelamento']));
      const inicio = texto(campo(v, ['dataHoraInicio', 'dataHora', 'inicio', 'dataInicio', 'horario', 'dataAgendamento']));
      const antes = vistos.get(id);
      vistos.set(id, { id, dataHoraInicio: inicio ?? antes?.dataHoraInicio ?? null, cancelado: cancelado || Boolean(antes?.cancelado) });
    }
    for (const [k, x] of Object.entries(v)) if (x && typeof x === 'object') olhar(x, k, prof + 1, /agendamento/i.test(k));
  };
  olhar(raiz, /agendamento/i.test(evento ?? '') ? 'agendamento' : '', 0, false);
  if (!estabelecimento) estabelecimento = texto(campo(cabecalhos as Record<string, unknown>, ['estabelecimentoId', 'x-estabelecimento-id']));
  return { tipo, evento, estabelecimento, agendamentos: [...vistos.values()] };
}

// ---------------------------------------------------------------- contagem

export interface ResumoMetaAgenda {
  mes: string;
  /** Agendamentos cadastrados no mês, somando as unidades. */
  total: number;
  porUnidade: Array<{ unidade: UnidadeId; nome: string; total: number; atualizadoEm: string | null }>;
  /** Hora da leitura mais velha entre as unidades contadas (ISO). */
  atualizadoEm: string | null;
  /** "HH:mm" (horário do salão) de atualizadoEm. */
  atualizadoAs: string | null;
  /** O aviso (webhook) do Trinks chegou nas últimas 24 h em alguma unidade. */
  avisoLigado: boolean;
}

export interface OpcoesMetaMes {
  empresaId: string;
  fonte: FonteAgenda;
  armazem: ArmazemMetaMes;
  /** Unidades contadas (padrão: as que agendam). Só as com Trinks entram. */
  unidades?: () => UnidadeId[];
  agora?: () => Date;
  /** Leitura própria dos próximos 14 dias quando ninguém (espelho) leu há mais que isso (padrão 3 h). */
  pertoMaxMs?: number;
  /** Dias 14 a `diasLonge` (padrão a cada 6 h). */
  longeCadaMs?: number;
  /** Até quantos dias à frente a leitura de reserva olha (padrão 60). */
  diasLonge?: number;
  /** Aviso do Trinks mais novo que isso desliga a leitura de reserva da unidade (padrão 24 h). */
  avisoValeMs?: number;
  log?: (msg: string, detalhe?: string) => void;
}

const DIAS_PERTO = 14;

export class MetaMesAgenda {
  private readonly estados = new Map<UnidadeId, EstadoMes>();
  private readonly agora: () => Date;
  private readonly gravando = new Map<UnidadeId, Promise<void>>();
  private rodando: Promise<void> | null = null;
  private timer: ReturnType<typeof setInterval> | undefined;
  private avisouPausa = false;
  /** Chamadas feitas ao sistema (testes e log). */
  leituras = 0;
  /** Avisos do Trinks recebidos desde que subiu. */
  avisos = 0;

  constructor(private readonly o: OpcoesMetaMes) {
    this.agora = o.agora ?? (() => new Date());
  }

  private mesAtual(): string {
    return dataISO(this.agora()).slice(0, 7);
  }

  /** Lê o que já estava no banco (ao subir). */
  async carregar(): Promise<void> {
    for (const e of await this.o.armazem.ler(this.o.empresaId, this.mesAtual())) this.estados.set(e.unidade, e);
  }

  /** Liga a leitura em segundo plano (padrão: confere a cada 10 min; só lê quando está na hora). */
  iniciar(intervaloMs = 10 * 60_000): void {
    this.parar();
    this.timer = setInterval(() => void this.rodada().catch(() => undefined), intervaloMs);
    (this.timer as { unref?: () => void }).unref?.();
    void this.rodada().catch(() => undefined);
  }

  parar(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = undefined;
  }

  private unidades(): UnidadeId[] {
    return (this.o.unidades ?? unidadesComAgenda)();
  }

  /** A unidade conta pelo Trinks? (sistema da unidade em Conexões › Agenda) */
  private agendaTrinks(u: UnidadeId) {
    try {
      const a = agendaDaUnidade(this.o.fonte, u);
      return a.tipo === 'trinks' && a.sistema.listarAgendamentosDoPeriodo ? a : null;
    } catch {
      return null;
    }
  }

  /** Estado do mês corrente da unidade (mês virou: começa do zero). */
  private estado(u: UnidadeId): EstadoMes {
    const mes = this.mesAtual();
    let e = this.estados.get(u);
    if (!e || e.mes !== mes) {
      e = { unidade: u, mes, corte: null, itens: {}, passadoAte: null, pertoEm: null, longeEm: null, avisoEm: e?.avisoEm ?? null, atualizadoEm: this.agora() };
      this.estados.set(u, e);
    }
    return e;
  }

  private gravar(e: EstadoMes): Promise<void> {
    e.atualizadoEm = this.agora();
    const copia = structuredClone(e);
    const antes = this.gravando.get(e.unidade) ?? Promise.resolve();
    const p = antes.then(() => this.o.armazem.gravar(this.o.empresaId, copia)).catch((x) => this.o.log?.('Meta do mês: falha ao gravar', String(x)));
    this.gravando.set(e.unidade, p);
    return p;
  }

  /** Espera as gravações pendentes (testes). */
  async ocioso(): Promise<void> {
    await this.rodando;
    await Promise.all(this.gravando.values());
  }

  private contaItem(e: EstadoMes, id: string, it: ItemMes): boolean {
    if (it.x) return false;
    if (it.n) return true;
    return e.corte != null && Number(id) > e.corte;
  }

  /** Depois de saber o corte, os ids antigos saem (só ficam os do mês). */
  private podar(e: EstadoMes): void {
    if (e.corte == null) return;
    for (const [id, it] of Object.entries(e.itens)) if (!it.n && Number(id) <= e.corte) delete e.itens[id];
  }

  private juntar(e: EstadoMes, agendamentos: Array<Pick<AgendamentoDaAgenda, 'id' | 'dataHoraInicio' | 'cancelado' | 'status'>>, janela?: { inicio: string; fim: string }): void {
    const vistos = new Set<string>();
    for (const a of agendamentos) {
      if (!a || typeof a.id !== 'number') continue;
      const id = String(a.id);
      vistos.add(id);
      const antes = e.itens[id];
      if (e.corte != null && a.id <= e.corte && !antes?.n) continue;
      e.itens[id] = { d: diaDe(a.dataHoraInicio) || antes?.d || '', ...(ehCancelado(a) ? { x: 1 as const } : {}), ...(antes?.n ? { n: 1 as const } : {}) };
    }
    // Leitura inteira de um período: o que estava guardado nele e não veio mais sumiu da agenda (apagado ou remarcado
    // para fora; se aparecer em outra leitura, volta a contar).
    if (janela && agendamentos.length < LISTA_CHEIA) {
      for (const [id, it] of Object.entries(e.itens)) if (!vistos.has(id) && it.d && it.d >= janela.inicio && it.d <= janela.fim) it.x = 1;
    }
  }

  /**
   * O espelho da agenda (ou a importação) acabou de ler a agenda da unidade: entra na contagem sem chamada a mais.
   * `janela` = o período lido inteiro (sem ela, só acrescenta).
   */
  observar(unidade: UnidadeId, agendamentos: AgendamentoDaAgenda[], janela?: { inicio: string; fim: string }): void {
    if (!this.agendaTrinks(unidade)) return;
    const e = this.estado(unidade);
    this.juntar(e, agendamentos, janela);
    const hoje = dataISO(this.agora());
    if (janela && agendamentos.length < LISTA_CHEIA && janela.inicio <= hoje && janela.fim >= somarDias(hoje, DIAS_PERTO - 1)) e.pertoEm = this.agora();
    void this.gravar(e);
  }

  /** Unidade do estabelecimento do Trinks (o aviso diz o estabelecimento; com uma unidade só, é ela). */
  private unidadeDoEstabelecimento(est: string | null): UnidadeId | null {
    const trinks = this.unidades().map((u) => ({ u, a: this.agendaTrinks(u) })).filter((x) => x.a);
    if (est) return trinks.find((x) => String(x.a!.local) === est)?.u ?? null;
    return trinks.length === 1 ? trinks[0]!.u : null;
  }

  /**
   * Aviso (webhook) do Trinks. Devolve quantos agendamentos do aviso contam agora no mês. O mesmo aviso de novo não
   * soma nada (o id do Trinks é a chave).
   */
  async receberAviso(aviso: AvisoTrinks): Promise<{ unidade: UnidadeId | null; agendamentos: number; contam: number }> {
    this.avisos++;
    const u = this.unidadeDoEstabelecimento(aviso.estabelecimento);
    if (!u) return { unidade: null, agendamentos: aviso.agendamentos.length, contam: 0 };
    const e = this.estado(u);
    e.avisoEm = this.agora();
    let contam = 0;
    for (const a of aviso.agendamentos) {
      const id = String(a.id);
      const antes = e.itens[id];
      const fora = aviso.tipo === 'cancelado' || aviso.tipo === 'excluido' || a.cancelado;
      const novo = aviso.tipo === 'criado' || Boolean(antes?.n);
      if (!novo && !antes && e.corte != null && a.id <= e.corte) continue; // de antes do mês
      e.itens[id] = { d: diaDe(a.dataHoraInicio) || antes?.d || '', ...(fora ? { x: 1 as const } : {}), ...(novo ? { n: 1 as const } : {}) };
      if (this.contaItem(e, id, e.itens[id]!)) contam++;
    }
    await this.gravar(e);
    return { unidade: u, agendamentos: aviso.agendamentos.length, contam };
  }

  /** O aviso do Trinks chegou nas últimas 24 h (a leitura de reserva da unidade fica desligada). */
  private avisoChegando(e: EstadoMes): boolean {
    return Boolean(e.avisoEm && this.agora().getTime() - e.avisoEm.getTime() < (this.o.avisoValeMs ?? 24 * HORA));
  }

  /** Último aviso do Trinks (qualquer unidade). */
  ultimoAviso(): Date | null {
    let ultimo: Date | null = null;
    for (const e of this.estados.values()) if (e.avisoEm && (!ultimo || e.avisoEm > ultimo)) ultimo = e.avisoEm;
    return ultimo;
  }

  /** O número guardado (a tela só lê isto). null = nenhuma unidade com Trinks contada ainda. */
  resumo(unidadesVisiveis?: string[]): ResumoMetaAgenda | null {
    const mes = this.mesAtual();
    const porUnidade: ResumoMetaAgenda['porUnidade'] = [];
    let maisVelha: Date | null = null;
    let aviso = false;
    for (const u of this.unidades()) {
      if (unidadesVisiveis && !unidadesVisiveis.includes(u)) continue;
      const e = this.estados.get(u);
      if (!e || e.mes !== mes || !this.agendaTrinks(u)) continue;
      const temAviso = this.avisoChegando(e);
      if (e.corte == null && !temAviso) continue; // sem o corte, ainda não dá para separar os do mês
      aviso ||= temAviso;
      let total = 0;
      for (const [id, it] of Object.entries(e.itens)) if (this.contaItem(e, id, it)) total++;
      // "atualizado às": o aviso conta como leitura em dia; senão, a última leitura dos próximos dias.
      const em = [e.pertoEm, temAviso ? e.avisoEm : null].filter((x): x is Date => Boolean(x)).sort((a, b) => b.getTime() - a.getTime())[0] ?? e.atualizadoEm;
      if (!maisVelha || em < maisVelha) maisVelha = em;
      porUnidade.push({ unidade: u, nome: nomeUnidade(u), total, atualizadoEm: em.toISOString() });
    }
    if (!porUnidade.length) return null;
    return {
      mes,
      total: porUnidade.reduce((s, x) => s + x.total, 0),
      porUnidade,
      atualizadoEm: maisVelha ? maisVelha.toISOString() : null,
      atualizadoAs: maisVelha ? horaHHmm(maisVelha) : null,
      avisoLigado: aviso,
    };
  }

  /** Uma rodada: no máximo uma leitura por unidade, só o que está na hora. */
  rodada(): Promise<void> {
    if (this.rodando) return this.rodando;
    this.rodando = emSegundoPlano(() => this.umaRodada()).finally(() => {
      this.rodando = null;
    });
    return this.rodando;
  }

  private async umaRodada(): Promise<void> {
    const agora = this.agora();
    const mes = this.mesAtual();
    const inicioMes = `${mes}-01`;
    const hoje = dataISO(agora);
    const ontem = somarDias(hoje, -1);
    let pausada = false;
    for (const u of this.unidades()) {
      const a = this.agendaTrinks(u);
      if (!a) continue;
      if (!fundoLiberado(a.sistema)) {
        pausada = true;
        continue;
      }
      const e = this.estado(u);
      const ler = async (inicio: string, fim: string) => {
        this.leituras++;
        return a.sistema.listarAgendamentosDoPeriodo!(a.local, inicio, fim);
      };
      try {
        if (e.corte == null) {
          // Corte: o maior id dos últimos dias do mês passado (sem nada, olha o mês passado inteiro; nada de novo = 0).
          let lista = await ler(somarDias(inicioMes, -3), somarDias(inicioMes, -1));
          if (!lista.length) lista = await ler(somarDias(inicioMes, -31), somarDias(inicioMes, -4));
          e.corte = lista.reduce((m, x) => (typeof x.id === 'number' && x.id > m ? x.id : m), 0);
          this.podar(e);
          this.o.log?.(`Meta do mês: ${u} pronta para contar`, `${Object.values(e.itens).length} já vistos`);
        } else if (this.avisoChegando(e)) {
          continue; // o aviso do Trinks está chegando: nada de leitura de reserva
        } else if (hoje > inicioMes && (e.passadoAte ?? somarDias(inicioMes, -1)) < ontem) {
          // Dias que já passaram, até 7 por vez (no começo do mês é 1 por dia).
          const de = e.passadoAte ? somarDias(e.passadoAte, 1) : inicioMes;
          const ate = [somarDias(de, 6), ontem].sort()[0]!;
          const lista = await ler(de, ate);
          this.juntar(e, lista, { inicio: de, fim: ate });
          e.passadoAte = ate;
        } else if (!e.pertoEm || agora.getTime() - e.pertoEm.getTime() > (this.o.pertoMaxMs ?? 3 * HORA)) {
          const fim = somarDias(hoje, DIAS_PERTO - 1);
          const lista = await ler(hoje, fim);
          this.juntar(e, lista, { inicio: hoje, fim });
          if (lista.length < LISTA_CHEIA) e.pertoEm = agora;
        } else if (!e.longeEm || agora.getTime() - e.longeEm.getTime() > (this.o.longeCadaMs ?? 6 * HORA)) {
          const de = somarDias(hoje, DIAS_PERTO);
          const fim = somarDias(hoje, (this.o.diasLonge ?? 60) - 1);
          const lista = await ler(de, fim);
          this.juntar(e, lista, { inicio: de, fim });
          e.longeEm = agora;
        } else continue;
        this.avisouPausa = false;
        await this.gravar(e);
      } catch (x) {
        if (x instanceof ErroLimiteAgenda) {
          pausada = true;
          continue;
        }
        this.o.log?.(`Meta do mês: falha ao ler a agenda de ${u}`, String((x as Error)?.message ?? x).slice(0, 200));
      }
    }
    if (pausada && !this.avisouPausa) {
      this.avisouPausa = true;
      this.o.log?.('Meta do mês: em pausa (sistema no limite); a tela mostra o último número');
    }
    await this.o.armazem.limparAntes(this.o.empresaId, mes).catch(() => undefined);
  }
}

// ---------------------------------------------------------------- em uso no servidor

let ativa: MetaMesAgenda | null = null;
export function definirMetaMes(m: MetaMesAgenda | null): void {
  ativa = m;
}
export const metaMesAtiva = (): MetaMesAgenda | null => ativa;
