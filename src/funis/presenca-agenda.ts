import type pg from 'pg';
import { horaDoSistema, telefoneDaCliente } from '../agenda/agenda-externa.js';
import type { AgendamentoDaAgenda, TipoSistemaAgenda } from '../agenda/sistema.js';
import { temHorario, type Conversa, type Etapa } from '../domain.js';
import type { Evento, Repositorio } from '../store/repositorio.js';
import type { Tags } from '../tags/tags.js';
import { dataISO, DIA, HORA, MIN } from '../util/tempo.js';
import type { Funis } from './funis.js';
import type { RegrasFunilCfg } from './regras-funil.js';

/**
 * trinks-presenca (Fase 2 do plano do dono): o funil e o pós-venda sabem de verdade se a cliente COMPARECEU, FALTOU
 * ou CANCELOU no sistema de agenda (Trinks), e o "voltou" do pós-venda enxerga o horário marcado direto lá.
 *
 * NENHUMA chamada nova ao Trinks (a cota da chave é 5.000 por mês): usamos só os agendamentos que já são lidos
 *   - pelo espelho da agenda (src/agenda/espelho.ts: hoje + 13 dias, em segundo plano, com a cota do segundo plano) e
 *   - pela importação/sincronização diária (src/contatos/importar-trinks.ts: de madrugada, ontem e hoje).
 * Quem lê chama `aoLerAgenda(unidade, agendamentos)`. Não há webhook do Trinks ligado na Sintonia (a referência do
 * Trinks lista eventos de agendamento, mas o formato não está documentado aqui); quando houver, a rota só precisa
 * chamar `aoLerAgenda` com o agendamento que chegou.
 *
 * O que faz (cada item liga/desliga em Pipeline › Regras automáticas, grupo "Presença na agenda"):
 *   - Finalizado/compareceu no sistema → Finalizado (o pós-venda começa como sempre: chave 'compareceu');
 *   - Cliente faltou → a etapa escolhida (padrão Reagendar), com o motivo "cliente_faltou", e marca a tag escolhida
 *     (padrão "Faltou": a cadência de follow-up "Faltou" e as automações dessa tag só mandam algo se a empresa ligou);
 *   - Cancelado no sistema (o horário que ela tinha) → Reagendar;
 *   - Horário marcado direto no sistema para quem está no pós-venda → evento 'agendamento_sistema' (gatilho "agendou",
 *     que move para "Voltou"); e as visitas do sistema contam nas "visitas no ano" (src/pos-venda).
 * Sem status no sistema (ou status ainda em aberto): nada muda aqui; vale o "Passou o horário" de sempre.
 *
 * Cada agendamento age uma vez por mudança de status (fica gravado em sintonia.agenda_presenca): se a equipe mover
 * à mão depois, a próxima leitura não desfaz. Só horários das últimas 48 h (os antigos não mexem no funil).
 */

export type Presenca = 'compareceu' | 'faltou' | 'cancelado';
/** O que fica gravado de cada agendamento ('agendado' = já contou como "voltou" do pós-venda). */
export type SituacaoAgenda = Presenca | 'agendado';

const semAcento = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

/**
 * Presença pelo status do agendamento. O Trinks devolve `status { id, nome }` (id 9 = cancelado, já usado na Sintonia);
 * os outros ids não estão documentados aqui, por isso vale o nome ("Finalizado", "Cliente faltou", "Cancelado"...).
 * null = sem status, ou status em aberto (agendado, confirmado, aguardando, em atendimento).
 */
export function presencaDoAgendamento(a: Pick<AgendamentoDaAgenda, 'status' | 'cancelado'>, tipo: TipoSistemaAgenda = 'trinks'): Presenca | null {
  const nome = semAcento(String(a.status?.nome ?? '')).trim();
  if (a.cancelado || (tipo === 'trinks' && a.status?.id === 9) || /cancel|desmarc/.test(nome)) return 'cancelado';
  if (/falt|nao compareceu|nao veio|no.?show|ausen/.test(nome)) return 'faltou';
  if (/finaliz|conclu|atendid|fechad|pago|compareceu|realizad/.test(nome)) return 'compareceu';
  return null;
}

// ---------------------------------------------------------------- armazém

export interface RegistroPresenca {
  unidade: string;
  agendamentoId: number;
  situacao: SituacaoAgenda;
  conversaId: string | null;
  inicio: Date | null;
  /** O que foi feito (moveu, tag, voltou, nada...). Só para conferência. */
  acao: string;
  em: Date;
}

/** Como achar a cliente do agendamento. */
export interface BuscaCliente {
  agendamentoId: number;
  clienteId: number | null;
  telefone: string | null;
}

/** Conversa candidata a ser a da cliente do agendamento. */
export interface Candidata {
  conversaId: string;
  etapa: Etapa;
  /** A Sintonia marcou este agendamento nesta conversa (evento com o mesmo id no sistema). */
  porAgendamento: boolean;
  /** O último horário marcado pela Sintonia nesta conversa. */
  ultimo: { trinksId: number | null; inicio: Date | null; unidade: string | null } | null;
  atualizadaEm: Date;
  unidade: string;
}

export interface ArmazemPresenca {
  /** O que já foi visto de cada agendamento (id → situação). */
  vistas(empresaId: string, unidade: string, ids: number[]): Promise<Map<number, SituacaoAgenda>>;
  gravar(empresaId: string, r: RegistroPresenca): Promise<void>;
  /** Conversas de cada agendamento: pelo id do agendamento (marcado pela Sintonia), pelo cliente do sistema e pelo celular. */
  conversas(empresaId: string, unidade: string, itens: BuscaCliente[]): Promise<Map<number, Candidata[]>>;
  /** A última ida da conversa para Finalizado (etapa_mudou → compareceu). */
  ultimaFinalizacao(conversaId: string): Promise<{ em: Date; motivo: string } | null>;
  /** Houve presença marcada no sistema (compareceu ou faltou) na unidade desde `desde`? */
  usaStatus(empresaId: string, unidade: string, desde: Date): Promise<boolean>;
  /** Pós-venda: dias (AAAA-MM-DD) com "compareceu" do sistema por telefone desde `desde`. */
  diasCompareceu(empresaId: string, desde: Date): Promise<Map<string, string[]>>;
}

const AGENDAMENTOS = new Set(['agendamento_ia', 'agendamento_equipe']);
const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : typeof v === 'string' && /^\d+$/.test(v) ? Number(v) : null);

/** Memória (testes e servidor sem banco). `clienteTrinks` liga (unidade, cliente) ao telefone (a importação do Trinks). */
export class ArmazemPresencaMemoria implements ArmazemPresenca {
  readonly linhas = new Map<string, RegistroPresenca & { empresaId: string }>();
  constructor(
    private readonly repo: Repositorio,
    private readonly clienteTrinks?: (empresaId: string, unidade: string, clienteId: number) => Promise<string | null>,
  ) {}
  private k = (e: string, u: string, id: number) => `${e}|${u}|${id}`;
  async vistas(empresaId: string, unidade: string, ids: number[]) {
    const r = new Map<number, SituacaoAgenda>();
    for (const id of ids) {
      const l = this.linhas.get(this.k(empresaId, unidade, id));
      if (l) r.set(id, l.situacao);
    }
    return r;
  }
  async gravar(empresaId: string, r: RegistroPresenca) {
    this.linhas.set(this.k(empresaId, r.unidade, r.agendamentoId), { ...r, empresaId });
  }
  private async eventos(): Promise<Evento[]> {
    return this.repo.eventosEntre(new Date(0), new Date(8.64e15));
  }
  async conversas(empresaId: string, unidade: string, itens: BuscaCliente[]) {
    const todas = (await this.repo.listarConversas({ empresaId })).filter((c) => !c.arquivadaEm);
    const evs = (await this.eventos()).filter((e) => AGENDAMENTOS.has(e.tipo) && e.conversaId);
    const ultimo = (c: Conversa): Candidata['ultimo'] => {
      const e = evs.filter((x) => x.conversaId === c.id).reduce<Evento | undefined>((m, x) => (!m || x.em.getTime() >= m.em.getTime() ? x : m), undefined);
      if (!e) return null;
      return { trinksId: num(e.dados?.trinksId), inicio: typeof e.dados?.inicio === 'string' ? new Date(e.dados.inicio) : null, unidade: typeof e.dados?.unidade === 'string' ? e.dados.unidade : null };
    };
    const r = new Map<number, Candidata[]>();
    for (const it of itens) {
      const porAg = new Set(
        evs.filter((e) => num(e.dados?.trinksId) === it.agendamentoId && (typeof e.dados?.unidade !== 'string' || e.dados.unidade === unidade)).map((e) => e.conversaId!),
      );
      const tels = new Set<string>();
      if (it.telefone) tels.add(it.telefone);
      if (it.clienteId != null && this.clienteTrinks) {
        const t = await this.clienteTrinks(empresaId, unidade, it.clienteId).catch(() => null);
        if (t) tels.add(t);
      }
      const lista = todas
        .filter((c) => porAg.has(c.id) || tels.has(c.telefone) || (it.clienteId != null && c.trinksClienteId === it.clienteId))
        .map((c) => ({ conversaId: c.id, etapa: c.etapa, porAgendamento: porAg.has(c.id), ultimo: ultimo(c), atualizadaEm: c.atualizadaEm, unidade: c.unidade }));
      if (lista.length) r.set(it.agendamentoId, lista);
    }
    return r;
  }
  async ultimaFinalizacao(conversaId: string) {
    const e = (await this.eventos())
      .filter((x) => x.conversaId === conversaId && x.tipo === 'etapa_mudou' && x.dados?.para === 'compareceu')
      .reduce<Evento | undefined>((m, x) => (!m || x.em.getTime() >= m.em.getTime() ? x : m), undefined);
    return e ? { em: e.em, motivo: String(e.dados?.motivo ?? '') } : null;
  }
  async usaStatus(empresaId: string, unidade: string, desde: Date) {
    return [...this.linhas.values()].some((l) => l.empresaId === empresaId && l.unidade === unidade && (l.situacao === 'compareceu' || l.situacao === 'faltou') && l.em >= desde);
  }
  async diasCompareceu(empresaId: string, desde: Date) {
    const r = new Map<string, Set<string>>();
    for (const l of this.linhas.values()) {
      if (l.empresaId !== empresaId || l.situacao !== 'compareceu' || !l.conversaId || !l.inicio || l.inicio < desde) continue;
      const c = await this.repo.buscarConversa(l.conversaId);
      if (!c) continue;
      const s = r.get(c.telefone) ?? new Set<string>();
      s.add(dataISO(l.inicio));
      r.set(c.telefone, s);
    }
    return new Map([...r].map(([t, s]) => [t, [...s].sort()]));
  }
}

export class ArmazemPresencaPostgres implements ArmazemPresenca {
  constructor(private readonly pool: pg.Pool) {}
  async vistas(empresaId: string, unidade: string, ids: number[]) {
    const r = new Map<number, SituacaoAgenda>();
    if (!ids.length) return r;
    const { rows } = await this.pool.query<{ agendamento_id: string; situacao: SituacaoAgenda }>(
      'select agendamento_id, situacao from sintonia.agenda_presenca where empresa_id = $1 and unidade = $2 and agendamento_id = any($3::bigint[])',
      [empresaId, unidade, ids],
    );
    for (const l of rows) r.set(Number(l.agendamento_id), l.situacao);
    return r;
  }
  async gravar(empresaId: string, r: RegistroPresenca) {
    await this.pool.query(
      `insert into sintonia.agenda_presenca (empresa_id, unidade, agendamento_id, situacao, conversa_id, inicio, acao, em) values ($1, $2, $3, $4, $5, $6, $7, $8)
       on conflict (empresa_id, unidade, agendamento_id) do update set situacao = excluded.situacao, conversa_id = excluded.conversa_id,
         inicio = excluded.inicio, acao = excluded.acao, em = excluded.em`,
      [empresaId, r.unidade, r.agendamentoId, r.situacao, r.conversaId, r.inicio, r.acao.slice(0, 60), r.em],
    );
  }
  async conversas(empresaId: string, unidade: string, itens: BuscaCliente[]) {
    const r = new Map<number, Candidata[]>();
    if (!itens.length) return r;
    // Agendamentos da Sintonia: só os dos últimos 400 dias (o índice eventos (tipo, em) limita a busca).
    const { rows } = await this.pool.query<{
      ag: string;
      id: string;
      etapa: Etapa;
      por_ag: boolean;
      atualizada_em: Date;
      unidade: string;
      u_trinks: string | null;
      u_inicio: string | null;
      u_unidade: string | null;
    }>(
      `with itens as (select * from unnest($3::bigint[], $4::bigint[], $5::text[]) as x(ag, cli, tel)),
       por_ag as (
         select i.ag, e.conversa_id as id from itens i
           join sintonia.eventos e on e.tipo in ('agendamento_ia', 'agendamento_equipe') and e.em >= now() - interval '400 days'
                                  and e.dados->>'trinksId' = i.ag::text and coalesce(e.dados->>'unidade', $2) = $2
       ),
       tels as (
         select i.ag, t.telefone from itens i join sintonia.trinks_clientes t on t.empresa_id = $1 and t.unidade = $2 and t.cliente_id = i.cli
          where t.telefone is not null
         union select i.ag, i.tel from itens i where i.tel is not null
       ),
       todas as (
         select ag, id, true as por_ag from por_ag
         union all select tl.ag, c.id, false from tels tl join sintonia.conversas c on c.empresa_id = $1 and c.telefone = tl.telefone
         union all select i.ag, c.id, false from itens i join sintonia.conversas c on c.empresa_id = $1 and c.trinks_cliente_id = i.cli where i.cli is not null
       )
       select t.ag::text as ag, c.id::text as id, c.etapa, bool_or(t.por_ag) as por_ag, c.atualizada_em, c.unidade,
              u.trinks as u_trinks, u.inicio as u_inicio, u.unidade as u_unidade
         from todas t
         join sintonia.conversas c on c.id = t.id and c.empresa_id = $1 and c.arquivada_em is null
         left join lateral (select e.dados->>'trinksId' as trinks, e.dados->>'inicio' as inicio, e.dados->>'unidade' as unidade
                              from sintonia.eventos e where e.conversa_id = c.id and e.tipo in ('agendamento_ia', 'agendamento_equipe')
                             order by e.em desc, e.id desc limit 1) u on true
        group by t.ag, c.id, c.etapa, c.atualizada_em, c.unidade, u.trinks, u.inicio, u.unidade`,
      [empresaId, unidade, itens.map((i) => i.agendamentoId), itens.map((i) => i.clienteId), itens.map((i) => i.telefone)],
    );
    for (const l of rows) {
      const ag = Number(l.ag);
      const lista = r.get(ag) ?? [];
      const inicio = l.u_inicio ? new Date(l.u_inicio) : null;
      lista.push({
        conversaId: l.id,
        etapa: l.etapa,
        porAgendamento: l.por_ag,
        ultimo: l.u_trinks !== null || l.u_inicio !== null ? { trinksId: num(l.u_trinks), inicio: inicio && !Number.isNaN(inicio.getTime()) ? inicio : null, unidade: l.u_unidade } : null,
        atualizadaEm: l.atualizada_em,
        unidade: l.unidade,
      });
      r.set(ag, lista);
    }
    return r;
  }
  async ultimaFinalizacao(conversaId: string) {
    const { rows } = await this.pool.query<{ em: Date; motivo: string | null }>(
      `select em, dados->>'motivo' as motivo from sintonia.eventos where conversa_id = $1 and tipo = 'etapa_mudou' and dados->>'para' = 'compareceu' order by em desc, id desc limit 1`,
      [conversaId],
    );
    return rows[0] ? { em: rows[0].em, motivo: rows[0].motivo ?? '' } : null;
  }
  async usaStatus(empresaId: string, unidade: string, desde: Date) {
    const { rows } = await this.pool.query(
      `select 1 from sintonia.agenda_presenca where empresa_id = $1 and unidade = $2 and situacao in ('compareceu', 'faltou') and em >= $3 limit 1`,
      [empresaId, unidade, desde],
    );
    return rows.length > 0;
  }
  async diasCompareceu(empresaId: string, desde: Date) {
    const { rows } = await this.pool.query<{ telefone: string; dias: string[] }>(
      `select c.telefone, array_agg(distinct to_char(p.inicio at time zone 'America/Bahia', 'YYYY-MM-DD')) as dias
         from sintonia.agenda_presenca p join sintonia.conversas c on c.id = p.conversa_id
        where p.empresa_id = $1 and p.situacao = 'compareceu' and p.inicio >= $2
        group by c.telefone`,
      [empresaId, desde],
    );
    return new Map(rows.map((l) => [l.telefone, [...l.dias].sort()]));
  }
}

// ---------------------------------------------------------------- serviço

export interface OpcoesPresenca {
  empresaId: string;
  armazem: ArmazemPresenca;
  /** Regras em vigor (Pipeline › Regras automáticas). */
  regras: () => Promise<RegrasFunilCfg>;
  funis: Pick<Funis, 'moverNoSistema' | 'etapaNoFunil'>;
  repo: Pick<Repositorio, 'registrarEvento' | 'salvarConversa'>;
  /** Trava da conversa (Sintonia.comConversa). */
  comConversa: <T>(conversaId: string, fn: (c: Conversa) => Promise<T>) => Promise<T | undefined>;
  /** Tags (marcar a tag de quem faltou; cria se não existir). Sem: não marca. */
  tags?: Pick<Tags, 'porNome' | 'criar' | 'marcar'>;
  /** Funil pós-venda (null = não existe): o "voltou" só vale para quem está nele. */
  funilPosVenda?: () => Promise<string | null>;
  agora?: () => Date;
  log?: (msg: string, extra?: unknown) => void;
}

/** Só horários das últimas 48 h mexem no funil (o antigo a equipe move à mão). */
const JANELA = 48 * HORA;
/** Quem não está no pós-venda é conferido de novo depois de tanto tempo (sem gravar: pode entrar depois). */
const RECONFERIR_VOLTOU = 30 * MIN;
/** "Usa status" olha os últimos 30 dias e fica guardado 10 min. */
const USA_DIAS = 30;

interface Item {
  a: AgendamentoDaAgenda;
  inicio: Date;
  presenca: Presenca | null;
}

export class PresencaAgenda {
  private fila: Promise<void> = Promise.resolve();
  private readonly agora: () => Date;
  private readonly log: (msg: string, extra?: unknown) => void;
  private readonly conferidoVoltou = new Map<string, number>();
  private readonly cacheUsa = new Map<string, { em: number; v: Promise<boolean> }>();

  constructor(private readonly o: OpcoesPresenca) {
    this.agora = o.agora ?? (() => new Date());
    this.log = o.log ?? (() => {});
  }

  /** Quem leu agendamentos do sistema (espelho, importação ou um webhook) chama aqui. Não espera: vai para a fila. */
  aoLerAgenda(unidade: string, agendamentos: AgendamentoDaAgenda[], tipo: TipoSistemaAgenda = 'trinks', janela?: { inicio: string; fim: string }): void {
    this.anotarLeitura(unidade, agendamentos, janela);
    if (!agendamentos.length) return;
    const lista = agendamentos.slice();
    this.fila = this.fila
      .then(() => this.processar(unidade, lista, tipo))
      .catch((e) => this.log('Presença na agenda: falha ao conferir', String(e)));
  }

  /** Unidade → dia (AAAA-MM-DD) → quando foi lido por último. Só ontem e hoje interessam (horários que já passaram). */
  private readonly leituras = new Map<string, Map<string, Date>>();
  private anotarLeitura(unidade: string, itens: AgendamentoDaAgenda[], janela?: { inicio: string; fim: string }): void {
    const agora = this.agora();
    // Sem o período (página solta da importação): valem só os dias que vieram nela.
    const vieram = janela ? undefined : new Set(itens.map((a) => horaDoSistema(a.dataHoraInicio)).filter((d): d is Date => Boolean(d)).map((d) => dataISO(d)));
    const dias = [dataISO(new Date(agora.getTime() - DIA)), dataISO(agora)];
    const antes = this.leituras.get(unidade);
    const novo = new Map<string, Date>();
    for (const d of dias) {
      const leu = janela ? d >= janela.inicio && d <= janela.fim : vieram!.has(d);
      const em = leu ? agora : antes?.get(d);
      if (em) novo.set(d, em);
    }
    this.leituras.set(unidade, novo);
  }

  /** A agenda do dia de `fim` foi lida depois de `fim`? */
  lidaDepois(unidade: string, fim: Date): boolean {
    const em = this.leituras.get(unidade)?.get(dataISO(fim));
    return Boolean(em && em.getTime() > fim.getTime());
  }

  /** Termina quando a fila esvaziou (testes). */
  ocioso(): Promise<void> {
    return this.fila;
  }

  /** A unidade costuma marcar presença no sistema (compareceu ou faltou nos últimos 30 dias)? */
  usaStatus(unidade: string): Promise<boolean> {
    const t = this.agora().getTime();
    const c = this.cacheUsa.get(unidade);
    if (c && t - c.em < 10 * MIN) return c.v;
    const v = this.o.armazem.usaStatus(this.o.empresaId, unidade, new Date(t - USA_DIAS * DIA)).catch(() => false);
    this.cacheUsa.set(unidade, { em: t, v });
    return v;
  }

  async processar(unidade: string, agendamentos: AgendamentoDaAgenda[], tipo: TipoSistemaAgenda = 'trinks'): Promise<void> {
    const agora = this.agora();
    const t = agora.getTime();
    const hoje = dataISO(agora);

    // 1) Só o que interessa, antes de qualquer consulta: presença das últimas 48 h e horários futuros (pós-venda).
    // (A importação passa 24 meses de agenda por aqui: quase tudo sai já neste filtro, sem ler nada do banco.)
    const comPresenca: Item[] = [];
    const semStatus: Item[] = [];
    for (const a of agendamentos) {
      if (!a || typeof a.id !== 'number') continue;
      const inicio = horaDoSistema(a.dataHoraInicio);
      if (!inicio) continue;
      const presenca = presencaDoAgendamento(a, tipo);
      if (presenca && inicio.getTime() >= t - JANELA && (presenca === 'cancelado' || inicio.getTime() <= t + 24 * HORA)) comPresenca.push({ a, inicio, presenca });
      else if (!presenca && dataISO(inicio) > hoje) {
        const ultima = this.conferidoVoltou.get(`${unidade}|${a.id}`);
        if (!ultima || t - ultima >= RECONFERIR_VOLTOU) semStatus.push({ a, inicio, presenca: null });
      }
    }
    if (!comPresenca.length && !semStatus.length) return;

    const cfg = await this.o.regras();
    const ligada: Record<Presenca, boolean> = { compareceu: cfg.compareceuAgenda.ligado, faltou: cfg.faltouAgenda.ligado, cancelado: cfg.canceladoAgenda.ligado };
    const presencas = comPresenca.filter((x) => ligada[x.presenca!]);
    const funilPv = semStatus.length && cfg.voltouAgenda.ligado && this.o.funilPosVenda ? await this.o.funilPosVenda().catch(() => null) : null;
    const futuros = funilPv ? semStatus : [];
    if (!presencas.length && !futuros.length) return;

    // 2) O que já foi visto (uma vez por mudança de status).
    const vistas = await this.o.armazem.vistas(this.o.empresaId, unidade, [...presencas, ...futuros].map((x) => x.a.id));
    const novasP = presencas.filter((x) => vistas.get(x.a.id) !== x.presenca);
    const novosF = futuros.filter((x) => !vistas.has(x.a.id));
    if (!novasP.length && !novosF.length) return;

    // 3) As conversas das clientes, numa consulta só.
    const busca = [...novasP, ...novosF].map((x) => ({ agendamentoId: x.a.id, clienteId: typeof x.a.cliente?.id === 'number' ? x.a.cliente.id : null, telefone: telefoneDaCliente(x.a.cliente) }));
    const candidatas = await this.o.armazem.conversas(this.o.empresaId, unidade, busca);

    for (const x of novasP) {
      try {
        await this.presenca(cfg, unidade, x, candidatas.get(x.a.id) ?? []);
      } catch (e) {
        this.log('Presença na agenda: falha num agendamento', String(e));
      }
    }
    for (const x of novosF) {
      try {
        await this.voltou(unidade, x, candidatas.get(x.a.id) ?? [], funilPv!);
      } catch (e) {
        this.log('Presença na agenda: falha no "voltou"', String(e));
      }
    }
  }

  /** A conversa da cliente: a que a Sintonia agendou; senão, pelo cliente/celular (a que está agendada, depois a mais recente). */
  private escolher(unidade: string, cs: Candidata[]): Candidata | undefined {
    const porAg = cs.filter((c) => c.porAgendamento);
    const lista = porAg.length ? porAg : cs;
    return [...lista].sort(
      (a, b) =>
        Number(temHorario(b.etapa)) - Number(temHorario(a.etapa)) || // confirmacao-presenca: Confirmação também
        Number(b.unidade === unidade) - Number(a.unidade === unidade) ||
        b.atualizadaEm.getTime() - a.atualizadaEm.getTime(),
    )[0];
  }

  /** É o horário atual dela (o último que a Sintonia marcou)? Para quem foi achada pelo cliente: mesmo início. */
  private ehAtual(x: Item, c: Candidata): boolean {
    if (!c.ultimo) return !c.porAgendamento;
    if (c.ultimo.trinksId != null && c.ultimo.trinksId === x.a.id) return true;
    return Boolean(c.ultimo.inicio && Math.abs(c.ultimo.inicio.getTime() - x.inicio.getTime()) < MIN);
  }

  private async presenca(cfg: RegrasFunilCfg, unidade: string, x: Item, cs: Candidata[]): Promise<void> {
    const p = x.presenca!;
    const alvo = this.escolher(unidade, cs);
    let acao = 'sem_conversa';
    if (alvo) {
      const r = await this.o.comConversa(alvo.conversaId, async (c) => {
        if (c.empresaId !== this.o.empresaId) return 'outra_empresa';
        // Agendada, mas para outro horário (não este): este não é o atendimento que conta para o funil.
        const outroHorario = temHorario(c.etapa) && !this.ehAtual(x, alvo);
        let para: Etapa | null = null;
        let motivo = '';
        if (p === 'compareceu') {
          if (c.etapa !== 'compareceu' && !outroHorario) (para = 'compareceu'), (motivo = 'agenda_compareceu');
        } else if (p === 'faltou') {
          let pode = temHorario(c.etapa) && !outroHorario;
          if (c.etapa === 'compareceu') {
            // Já foi para Finalizado sozinha (passou o horário, ou o sistema disse "finalizado" e depois corrigiu): volta.
            const f = await this.o.armazem.ultimaFinalizacao(c.id);
            pode = Boolean(f && (f.motivo === 'horario_passou' || f.motivo === 'agenda_compareceu') && f.em.getTime() >= x.inicio.getTime() - HORA);
          }
          if (pode) (para = cfg.faltouAgenda.etapa), (motivo = 'cliente_faltou');
        } else if (temHorario(c.etapa) && alvo.porAgendamento && this.ehAtual(x, alvo)) {
          (para = 'reagendar'), (motivo = 'agenda_cancelado');
        }
        if (!para) return 'nada';
        const mudou = await this.o.funis.moverNoSistema(c, para, { motivo, por: 'Agenda' });
        if (mudou) {
          c.atualizadaEm = this.agora();
          await this.o.repo.salvarConversa(c);
        }
        if (p === 'faltou' && mudou) await this.marcarTag(c, cfg.faltouAgenda.tag);
        return mudou ? `moveu:${para}` : 'nada';
      });
      acao = r ?? 'sem_conversa';
    }
    await this.o.armazem.gravar(this.o.empresaId, { unidade, agendamentoId: x.a.id, situacao: p, conversaId: alvo?.conversaId ?? null, inicio: x.inicio, acao, em: this.agora() });
    if (p !== 'cancelado') this.cacheUsa.delete(unidade);
  }

  private async marcarTag(c: Conversa, nome: string): Promise<void> {
    const tags = this.o.tags;
    if (!tags || !nome.trim()) return;
    try {
      const tag = (await tags.porNome(nome)) ?? (await tags.criar({ nome }, 'Sintonia'));
      const { mudou } = await tags.marcar(c, tag.id, 'Agenda');
      // O evento é o que a cadência "Faltou" do follow-up lê (ela só manda se a empresa ligou).
      if (mudou) await this.o.repo.registrarEvento({ tipo: 'tag_marcada', conversaId: c.id, unidade: c.unidade, em: this.agora(), dados: { tagId: tag.id, nome: tag.nome, por: 'Agenda', porId: null } });
    } catch (e) {
      this.log('Presença na agenda: não deu para marcar a tag de falta', String(e));
    }
  }

  /** Horário marcado direto no sistema para quem está no pós-venda: conta como "agendou" (Voltou). */
  private async voltou(unidade: string, x: Item, cs: Candidata[], funilPv: string): Promise<void> {
    const k = `${unidade}|${x.a.id}`;
    // Marcado pela Sintonia: o "agendou" já disparou na hora. Grava para não conferir de novo.
    if (cs.some((c) => c.porAgendamento)) {
      await this.o.armazem.gravar(this.o.empresaId, { unidade, agendamentoId: x.a.id, situacao: 'agendado', conversaId: null, inicio: x.inicio, acao: 'pela_sintonia', em: this.agora() });
      return;
    }
    let alvo: Candidata | undefined;
    for (const c of [...cs].sort((a, b) => b.atualizadaEm.getTime() - a.atualizadaEm.getTime())) {
      if (await this.o.funis.etapaNoFunil(c.conversaId, funilPv)) {
        alvo = c;
        break;
      }
    }
    if (!alvo) {
      // Ainda não está no pós-venda (pode entrar depois: ex. marcou o retorno na saída): confere de novo mais tarde.
      this.conferidoVoltou.set(k, this.agora().getTime());
      return;
    }
    const a = x.a;
    await this.o.repo.registrarEvento({
      tipo: 'agendamento_sistema',
      conversaId: alvo.conversaId,
      unidade: alvo.unidade,
      em: this.agora(),
      dados: {
        trinksId: a.id,
        unidade,
        inicio: x.inicio.toISOString(),
        servico: a.servico?.nome ?? null,
        profissional: a.profissional?.nome ?? null,
        duracaoMin: typeof a.duracaoEmMinutos === 'number' && a.duracaoEmMinutos > 0 ? a.duracaoEmMinutos : 60,
      },
    });
    await this.o.armazem.gravar(this.o.empresaId, { unidade, agendamentoId: a.id, situacao: 'agendado', conversaId: alvo.conversaId, inicio: x.inicio, acao: 'voltou', em: this.agora() });
    this.conferidoVoltou.delete(k);
  }
}
