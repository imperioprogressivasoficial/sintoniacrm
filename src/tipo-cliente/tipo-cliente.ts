import type pg from 'pg';
import { conhecerCliente, type ClienteConhecida } from '../ai/cliente-conhecida.js';
import type { FonteAgenda } from '../agenda/sistema.js';
import type { Conversa } from '../domain.js';
import { CHAVE_FINALIZADO, DIAS_SUMIDA_PADRAO, JANELA_DIAS, META_PADRAO } from '../pos-venda/pos-venda.js';
import type { Evento, Repositorio } from '../store/repositorio.js';
import { dataISO, DIA, MIN } from '../util/tempo.js';

/**
 * tipo-cliente (dono 28/11): um ícone antes do nome da cliente em Conversas (lista, topo da conversa e ficha).
 *   ✦ nova    nunca veio (sem visita conhecida)
 *   ⌂ casa    já foi atendida antes
 *   ♛ fiel    visitas nos últimos 12 meses ≥ meta do pós-venda (padrão 4, editável)
 *   ◷ sumida  já foi cliente, última visita há mais de N dias (padrão 120, editável junto da meta)
 *
 * O perfil fica por telefone (tabela perfil_cliente): {tipo, visitasAno, ultimaVisita, temCadastro, atualizadoEm}.
 * Fontes, juntas pela regra "o maior vale" (a mesma visita aparece na agenda e na Sintonia):
 *   1) a agenda pelo telefone (conhecerCliente): cadastro, último atendimento e visitas no ano. Sempre que a IA já
 *      consulta, o perfil é gravado de carona (sem chamada a mais);
 *   2) o histórico da Sintonia: dias em que a conversa chegou em Finalizado (compareceu), como o pós-venda conta;
 *   3) a base importada do Trinks (importar-trinks, migração 786: trinks_clientes + trinks_visitas, a mesma conta da
 *      view trinks_clientes_resumo) — a fonte principal de cadastro e visitas, lida junto na mesma consulta da lista;
 *   4) atualizarPerfilPorVisitas (outra importação qualquer, por telefone).
 * Em segundo plano (relógio de 1 min), poucas conversas por vez: as sem perfil ou com perfil de mais de 7 dias, as com
 * mensagem mais recente primeiro. Agenda sem resposta = tenta de novo depois de 1 hora. Nada disso trava o atendimento.
 * A lista de Conversas lê os perfis numa consulta só (por telefone) e recalcula o tipo com a regra de agora.
 */

export const TIPOS_CLIENTE = ['nova', 'casa', 'fiel', 'sumida'] as const;
export type TipoCliente = (typeof TIPOS_CLIENTE)[number];

export interface DadosVisitas {
  /** Tem cadastro na agenda (ou já foi atendida pela Sintonia). */
  temCadastro: boolean;
  /** Dias com atendimento nos últimos 12 meses. */
  visitasAno: number;
  /** Último dia com atendimento (AAAA-MM-DD, horário da Bahia). */
  ultimaVisita: string | null;
}

export interface PerfilCliente extends DadosVisitas {
  tipo: TipoCliente;
  fonte: string | null;
  atualizadoEm: Date | null;
  tentadoEm: Date | null;
}

/** O que a lista e o topo da conversa recebem. */
export interface ResumoTipoCliente {
  tipo: TipoCliente;
  visitasAno: number;
  ultimaVisita: string | null;
}

export interface RegraTipo {
  metaVisitas: number;
  diasSumida: number;
}
export const REGRA_PADRAO: RegraTipo = { metaVisitas: META_PADRAO, diasSumida: DIAS_SUMIDA_PADRAO };

const diaUTC = (iso: string) => Date.parse(`${iso}T12:00:00Z`);

/**
 * A regra dos 4 tipos. Sem visita conhecida → nova (com ou sem cadastro: quem só se cadastrou ainda não foi atendida);
 * visitas no ano ≥ meta → fiel; última visita há mais de N dias → sumida; senão → da casa.
 */
export function tipoDoCliente(d: DadosVisitas, regra: RegraTipo, agora: Date): TipoCliente {
  if (!d.ultimaVisita && d.visitasAno <= 0) return 'nova';
  if (d.visitasAno >= regra.metaVisitas) return 'fiel';
  if (d.ultimaVisita && (diaUTC(dataISO(agora)) - diaUTC(d.ultimaVisita)) / DIA > regra.diasSumida) return 'sumida';
  return 'casa';
}

/** Junta duas fontes da mesma cliente: o maior vale. */
export function juntar(a: DadosVisitas, b: DadosVisitas): DadosVisitas {
  const ultima = [a.ultimaVisita, b.ultimaVisita].filter((x): x is string => Boolean(x)).sort().at(-1) ?? null;
  return { temCadastro: a.temCadastro || b.temCadastro || Boolean(ultima), visitasAno: Math.max(a.visitasAno, b.visitasAno), ultimaVisita: ultima };
}

/** O que a consulta da agenda diz (null = não serve: a agenda não respondeu). */
export function dadosDaConhecida(k: ClienteConhecida, agora: Date): DadosVisitas | null {
  if (k.semResposta) return null;
  const ultima = k.ultimoAtendimento?.data ?? null;
  const noAno = ultima && diaUTC(dataISO(agora)) - diaUTC(ultima) <= JANELA_DIAS * DIA ? 1 : 0;
  return { temCadastro: k.conhecida, visitasAno: k.visitasAno ?? noAno, ultimaVisita: ultima };
}

/** Telefone de pessoa (grupos e ids estranhos ficam de fora). */
export const telefoneDePessoa = (t: string) => /^\d{8,15}$/.test(t);

// ---------------------------------------------------------------- armazém

/** Perfil guardado e o que a base importada do Trinks diz (por telefone). */
export interface PerfilLido {
  perfil: PerfilCliente | null;
  trinks: DadosVisitas | null;
}

/** Resumo por telefone da base importada do Trinks (o mesmo de importadorTrinks.resumoContatos). */
export type FonteTrinksResumo = (empresaId: string, telefones: string[]) => Promise<Array<{ telefone: string; visitasAno: number; ultimaVisita: string | null }>>;

export interface ArmazemTipoCliente {
  doTelefones(empresaId: string, telefones: string[]): Promise<Map<string, PerfilCliente>>;
  /** Perfil + base do Trinks de uma vez (a lista de Conversas: uma consulta só). Só telefones com algum dos dois. */
  paraLista(empresaId: string, telefones: string[]): Promise<Map<string, PerfilLido>>;
  gravar(empresaId: string, telefone: string, p: DadosVisitas & { tipo: TipoCliente; fonte: string }, atualizadoEm: Date | null): Promise<void>;
  marcarTentativa(empresaId: string, telefone: string, em: Date): Promise<void>;
  /** Histórico da Sintonia: dias com atendimento desde `desde` e o último dia com atendimento (qualquer data). */
  historicoSintonia(empresaId: string, telefone: string, desde: Date): Promise<{ dias: number; ultima: string | null }>;
  /** Conversas (uma por telefone) sem perfil ou com perfil velho, mensagem mais recente primeiro. */
  pendentes(empresaId: string, limite: number, velhoAntes: Date, tentarDepoisDe: Date): Promise<string[]>;
}

export class ArmazemTipoClienteMemoria implements ArmazemTipoCliente {
  readonly perfis = new Map<string, PerfilCliente>();
  constructor(
    private readonly repo: Repositorio,
    /** Base importada do Trinks (memória: importadorTrinks.resumoContatos). */
    private readonly trinks?: FonteTrinksResumo,
  ) {}
  async paraLista(empresaId: string, telefones: string[]) {
    const lista = [...new Set(telefones)];
    const [perfis, base] = await Promise.all([this.doTelefones(empresaId, lista), this.trinks && lista.length ? this.trinks(empresaId, lista) : Promise.resolve([])]);
    const r = new Map<string, PerfilLido>();
    for (const [t, p] of perfis) r.set(t, { perfil: p, trinks: null });
    for (const b of base) r.set(b.telefone, { perfil: r.get(b.telefone)?.perfil ?? null, trinks: { temCadastro: true, visitasAno: b.visitasAno, ultimaVisita: b.ultimaVisita } });
    return r;
  }
  private chave = (e: string, t: string) => `${e}|${t}`;
  async doTelefones(empresaId: string, telefones: string[]) {
    const r = new Map<string, PerfilCliente>();
    for (const t of telefones) {
      const p = this.perfis.get(this.chave(empresaId, t));
      if (p) r.set(t, { ...p });
    }
    return r;
  }
  async gravar(empresaId: string, telefone: string, p: DadosVisitas & { tipo: TipoCliente; fonte: string }, atualizadoEm: Date | null) {
    const antes = this.perfis.get(this.chave(empresaId, telefone));
    this.perfis.set(this.chave(empresaId, telefone), { ...p, atualizadoEm, tentadoEm: antes?.tentadoEm ?? null });
  }
  async marcarTentativa(empresaId: string, telefone: string, em: Date) {
    const k = this.chave(empresaId, telefone);
    const p = this.perfis.get(k);
    if (p) p.tentadoEm = em;
    else this.perfis.set(k, { tipo: 'nova', temCadastro: false, visitasAno: 0, ultimaVisita: null, fonte: null, atualizadoEm: null, tentadoEm: em });
  }
  async historicoSintonia(empresaId: string, telefone: string, desde: Date) {
    const ids = new Set((await this.repo.listarConversas({ empresaId, telefone })).map((c) => c.id));
    const dias = new Set<string>();
    let ultima: string | null = null;
    for (const e of await this.repo.eventosEntre(new Date(0), new Date(8.64e15))) {
      if (e.tipo !== 'etapa_mudou' || e.dados?.para !== CHAVE_FINALIZADO || !e.conversaId || !ids.has(e.conversaId)) continue;
      const d = dataISO(e.em);
      if (!ultima || d > ultima) ultima = d;
      if (e.em.getTime() >= desde.getTime()) dias.add(d);
    }
    return { dias: dias.size, ultima };
  }
  async pendentes(empresaId: string, limite: number, velhoAntes: Date, tentarDepoisDe: Date) {
    const ultimaDe = (c: Conversa) => Math.max(c.ultimaMensagemCliente?.getTime() ?? 0, c.atualizadaEm.getTime());
    const porTel = new Map<string, Conversa>();
    for (const c of await this.repo.listarConversas({ empresaId })) {
      if (!telefoneDePessoa(c.telefone)) continue;
      const ja = porTel.get(c.telefone);
      if (!ja || ultimaDe(c) > ultimaDe(ja)) porTel.set(c.telefone, c);
    }
    return [...porTel.values()]
      .filter((c) => {
        const p = this.perfis.get(this.chave(empresaId, c.telefone));
        if (p?.tentadoEm && p.tentadoEm.getTime() > tentarDepoisDe.getTime()) return false;
        return !p || !p.atualizadoEm || p.atualizadoEm.getTime() < velhoAntes.getTime();
      })
      .sort((a, b) => ultimaDe(b) - ultimaDe(a))
      .slice(0, limite)
      .map((c) => c.id);
  }
}

export class ArmazemTipoClientePostgres implements ArmazemTipoCliente {
  constructor(private readonly pool: pg.Pool) {}
  /**
   * Uma consulta: perfil guardado + base do Trinks (a conta da view trinks_clientes_resumo, mas só dos telefones da
   * página: filtra trinks_clientes pelo telefone antes de juntar as visitas, para não somar a base toda a cada 4 s).
   */
  async paraLista(empresaId: string, telefones: string[]) {
    const r = new Map<string, PerfilLido>();
    const lista = [...new Set(telefones)];
    if (!lista.length) return r;
    const { rows } = await this.pool.query<{ telefone: string; tipo: TipoCliente | null; visitas_ano: number | null; ultima_visita: string | null; tem_cadastro: boolean | null; fonte: string | null; atualizado_em: Date | null; tentado_em: Date | null; tem_perfil: boolean; t_cad: boolean; t_visitas: number | null; t_ultima: string | null }>(
      `with t as (select unnest($2::text[]) as telefone),
       tc as (select telefone, unidade, cliente_id from sintonia.trinks_clientes where empresa_id = $1 and telefone = any($2::text[])),
       tv as (select tc.telefone, count(*) filter (where v.dia >= (current_date - interval '12 months')::date)::int as ano, max(v.dia) as ultima
                from tc join sintonia.trinks_visitas v on v.empresa_id = $1 and v.unidade = tc.unidade and v.cliente_id = tc.cliente_id
               group by tc.telefone),
       rs as (select distinct tc.telefone, coalesce(tv.ano, 0) as ano, tv.ultima from tc left join tv on tv.telefone = tc.telefone)
       select t.telefone, p.tipo, p.visitas_ano, to_char(p.ultima_visita, 'YYYY-MM-DD') as ultima_visita, p.tem_cadastro, p.fonte, p.atualizado_em, p.tentado_em,
              p.telefone is not null as tem_perfil, rs.telefone is not null as t_cad, rs.ano as t_visitas, to_char(rs.ultima, 'YYYY-MM-DD') as t_ultima
         from t
         left join sintonia.perfil_cliente p on p.empresa_id = $1 and p.telefone = t.telefone
         left join rs on rs.telefone = t.telefone
        where p.telefone is not null or rs.telefone is not null`,
      [empresaId, lista],
    );
    for (const l of rows)
      r.set(l.telefone, {
        perfil: l.tem_perfil ? { tipo: l.tipo!, visitasAno: l.visitas_ano ?? 0, ultimaVisita: l.ultima_visita, temCadastro: Boolean(l.tem_cadastro), fonte: l.fonte, atualizadoEm: l.atualizado_em, tentadoEm: l.tentado_em } : null,
        trinks: l.t_cad ? { temCadastro: true, visitasAno: l.t_visitas ?? 0, ultimaVisita: l.t_ultima } : null,
      });
    return r;
  }
  async doTelefones(empresaId: string, telefones: string[]) {
    const r = new Map<string, PerfilCliente>();
    const lista = [...new Set(telefones)];
    if (!lista.length) return r;
    const { rows } = await this.pool.query<{ telefone: string; tipo: TipoCliente; visitas_ano: number; ultima_visita: string | null; tem_cadastro: boolean; fonte: string | null; atualizado_em: Date | null; tentado_em: Date | null }>(
      `select telefone, tipo, visitas_ano, to_char(ultima_visita, 'YYYY-MM-DD') as ultima_visita, tem_cadastro, fonte, atualizado_em, tentado_em
         from sintonia.perfil_cliente where empresa_id = $1 and telefone = any($2::text[])`,
      [empresaId, lista],
    );
    for (const l of rows) r.set(l.telefone, { tipo: l.tipo, visitasAno: l.visitas_ano, ultimaVisita: l.ultima_visita, temCadastro: l.tem_cadastro, fonte: l.fonte, atualizadoEm: l.atualizado_em, tentadoEm: l.tentado_em });
    return r;
  }
  async gravar(empresaId: string, telefone: string, p: DadosVisitas & { tipo: TipoCliente; fonte: string }, atualizadoEm: Date | null) {
    await this.pool.query(
      `insert into sintonia.perfil_cliente (empresa_id, telefone, tipo, visitas_ano, ultima_visita, tem_cadastro, fonte, atualizado_em)
       values ($1, $2, $3, $4, $5::date, $6, $7, $8)
       on conflict (empresa_id, telefone) do update set tipo = excluded.tipo, visitas_ano = excluded.visitas_ano, ultima_visita = excluded.ultima_visita,
         tem_cadastro = excluded.tem_cadastro, fonte = excluded.fonte, atualizado_em = excluded.atualizado_em`,
      [empresaId, telefone, p.tipo, Math.max(0, Math.round(p.visitasAno)), p.ultimaVisita, p.temCadastro, p.fonte, atualizadoEm],
    );
  }
  async marcarTentativa(empresaId: string, telefone: string, em: Date) {
    await this.pool.query(
      `insert into sintonia.perfil_cliente (empresa_id, telefone, tipo, tentado_em) values ($1, $2, 'nova', $3)
       on conflict (empresa_id, telefone) do update set tentado_em = excluded.tentado_em`,
      [empresaId, telefone, em],
    );
  }
  async historicoSintonia(empresaId: string, telefone: string, desde: Date) {
    const { rows } = await this.pool.query<{ dias: number; ultima: string | null }>(
      `select count(distinct to_char(e.em at time zone 'America/Bahia', 'YYYY-MM-DD')) filter (where e.em >= $4)::int as dias,
              max(to_char(e.em at time zone 'America/Bahia', 'YYYY-MM-DD')) as ultima
         from sintonia.conversas c
         join sintonia.eventos e on e.conversa_id = c.id and e.tipo = 'etapa_mudou' and e.dados->>'para' = $3
        where c.empresa_id = $1 and c.telefone = $2`,
      [empresaId, telefone, CHAVE_FINALIZADO, desde],
    );
    return { dias: rows[0]?.dias ?? 0, ultima: rows[0]?.ultima ?? null };
  }
  async pendentes(empresaId: string, limite: number, velhoAntes: Date, tentarDepoisDe: Date) {
    const { rows } = await this.pool.query<{ id: string }>(
      `select id from (
         select distinct on (c.telefone) c.id::text as id, greatest(c.ultima_mensagem_cliente, c.atualizada_em) as ult
           from sintonia.conversas c
           left join sintonia.perfil_cliente p on p.empresa_id = c.empresa_id and p.telefone = c.telefone
          where c.empresa_id = $1 and c.arquivada_em is null and c.telefone ~ '^[0-9]{8,15}$'
            and (p.telefone is null or p.atualizado_em is null or p.atualizado_em < $3)
            and (p.tentado_em is null or p.tentado_em <= $4)
          order by c.telefone, greatest(c.ultima_mensagem_cliente, c.atualizada_em) desc nulls last
       ) x order by ult desc nulls last limit $2`,
      [empresaId, limite, velhoAntes, tentarDepoisDe],
    );
    return rows.map((l) => l.id);
  }
}

// ---------------------------------------------------------------- serviço

export interface OpcoesPerfis {
  armazem: ArmazemTipoCliente;
  repo: Repositorio;
  empresaId: string;
  /** Agenda das unidades (Trinks e outras). Sem ela, o perfil sai só do histórico da Sintonia. */
  agenda?: FonteAgenda | null;
  /** Alguma unidade tem a agenda ligada? Sem nenhuma, o perfil sai só do histórico da Sintonia (padrão: sim). */
  agendaPronta?: () => boolean;
  /** Meta de visitas e dias para "sumida" (a do pós-venda). */
  regra?: () => Promise<RegraTipo>;
  agora?: () => Date;
  /** Conversas por rodada do relógio (padrão 10). */
  porRodada?: number;
  /** Perfil mais velho que isto é conferido de novo (padrão 7 dias). */
  validadeMs?: number;
  /** Agenda sem resposta: tenta de novo depois disto (padrão 1 hora). */
  esperaFalhaMs?: number;
  /** Quanto espera a agenda por cliente no segundo plano (padrão 20 s). */
  prazoAgendaMs?: number;
  log?: (msg: string, extra?: unknown) => void;
}

export class PerfisCliente {
  readonly empresaId: string;
  private readonly agora: () => Date;
  private regraGuardada: { em: number; regra: Promise<RegraTipo> } | null = null;

  constructor(private readonly o: OpcoesPerfis) {
    this.empresaId = o.empresaId;
    this.agora = o.agora ?? (() => new Date());
  }

  /** Meta e dias para "sumida" (guardados 15 s: a lista é pedida a cada 4 s). */
  regra(): Promise<RegraTipo> {
    const t = Date.now();
    if (!this.regraGuardada || t - this.regraGuardada.em > 15_000) {
      const regra = (this.o.regra ? this.o.regra() : Promise.resolve(REGRA_PADRAO)).catch(() => REGRA_PADRAO);
      this.regraGuardada = { em: t, regra };
    }
    return this.regraGuardada.regra;
  }
  /** A gestão mudou a meta ou os dias: vale na hora. */
  esquecerRegra(): void {
    this.regraGuardada = null;
  }

  private desde(): Date {
    return new Date(this.agora().getTime() - JANELA_DIAS * DIA);
  }

  /**
   * Grava o perfil de um telefone a partir do que uma fonte diz, junto com o histórico da Sintonia.
   * `refazer`: grava, mas deixa para o segundo plano conferir na agenda logo (ex.: acabou de ser atendida).
   */
  async registrar(empresaId: string, telefone: string, d: DadosVisitas, fonte: string, op: { refazer?: boolean } = {}): Promise<PerfilCliente | null> {
    if (!telefoneDePessoa(telefone)) return null;
    const [h, lido] = await Promise.all([this.o.armazem.historicoSintonia(empresaId, telefone, this.desde()), this.o.armazem.paraLista(empresaId, [telefone])]);
    let junto = juntar(d, { temCadastro: Boolean(h.ultima), visitasAno: h.dias, ultimaVisita: h.ultima });
    const base = lido.get(telefone)?.trinks;
    if (base) junto = juntar(junto, base); // base importada do Trinks
    const tipo = tipoDoCliente(junto, await this.regra(), this.agora());
    const em = op.refazer ? null : this.agora();
    await this.o.armazem.gravar(empresaId, telefone, { ...junto, tipo, fonte }, em);
    return { ...junto, tipo, fonte, atualizadoEm: em, tentadoEm: null };
  }

  /**
   * Importação da base da agenda (outro módulo): o que a agenda diz da cliente pelo telefone.
   * Junta com o histórico da Sintonia e grava. Devolve o perfil gravado (null = telefone que não é de pessoa).
   */
  async atualizarPerfilPorVisitas(empresaId: string, telefone: string, d: DadosVisitas): Promise<PerfilCliente | null> {
    return this.registrar(empresaId, telefone, { temCadastro: d.temCadastro, visitasAno: Math.max(0, d.visitasAno || 0), ultimaVisita: d.ultimaVisita || null }, 'importacao');
  }

  /** Consulta da agenda que a IA (ou o segundo plano) acabou de fazer. Agenda sem resposta não grava nada. */
  async daConhecida(c: Conversa, k: ClienteConhecida): Promise<PerfilCliente | null> {
    const d = dadosDaConhecida(k, this.agora());
    if (!d) return null;
    if (k.semHistorico) {
      // Achou o cadastro, mas a lista de horários não veio: mantém as visitas que já sabia.
      const antes = (await this.o.armazem.doTelefones(c.empresaId, [c.telefone])).get(c.telefone);
      if (antes) return this.registrar(c.empresaId, c.telefone, juntar(d, antes), 'agenda');
    }
    return this.registrar(c.empresaId, c.telefone, d, 'agenda');
  }

  /** Eventos da Sintonia: chegou em Finalizado (compareceu) = uma visita; a agenda confere logo depois. */
  async aoEvento(e: Evento): Promise<void> {
    if (e.tipo !== 'etapa_mudou' || e.dados?.para !== CHAVE_FINALIZADO || !e.conversaId) return;
    const c = await this.o.repo.buscarConversa(e.conversaId);
    if (!c || c.empresaId !== this.empresaId) return;
    const antes = (await this.o.armazem.doTelefones(c.empresaId, [c.telefone])).get(c.telefone);
    await this.registrar(c.empresaId, c.telefone, antes ?? { temCadastro: true, visitasAno: 0, ultimaVisita: null }, 'sintonia', { refazer: true });
  }

  /** Tipo de cada conversa (uma consulta só, pelos telefones). Sem perfil ainda: fica de fora. */
  async tiposDe(conversas: Array<Pick<Conversa, 'id' | 'telefone'> & { empresaId?: string }>): Promise<Map<string, ResumoTipoCliente>> {
    const r = new Map<string, ResumoTipoCliente>();
    const minhas = conversas.filter((c) => !c.empresaId || c.empresaId === this.empresaId);
    if (!minhas.length) return r;
    const [lidos, regra] = await Promise.all([this.o.armazem.paraLista(this.empresaId, minhas.map((c) => c.telefone)), this.regra()]);
    const agora = this.agora();
    for (const c of minhas) {
      const l = lidos.get(c.telefone);
      const p = l?.perfil && (l.perfil.atualizadoEm || l.perfil.fonte) ? l.perfil : null; // só tentativa: sem dado nenhum
      // base do Trinks é a fonte principal; o perfil (agenda pela IA, Finalizado na Sintonia) completa
      const d = p && l?.trinks ? juntar(p, l.trinks) : (l?.trinks ?? p);
      if (!d) continue;
      r.set(c.id, { tipo: tipoDoCliente(d, regra, agora), visitasAno: d.visitasAno, ultimaVisita: d.ultimaVisita });
    }
    return r;
  }

  /**
   * Uma rodada do segundo plano: poucas conversas, uma de cada vez (a fila da agenda já respeita o limite da API).
   * Devolve quantas conferiu.
   */
  async rodada(): Promise<number> {
    const agora = this.agora();
    const ids = await this.o.armazem.pendentes(this.empresaId, this.o.porRodada ?? 10, new Date(agora.getTime() - (this.o.validadeMs ?? 7 * DIA)), new Date(agora.getTime() - (this.o.esperaFalhaMs ?? 60 * MIN)));
    if (!ids.length) return 0;
    const conversas = await this.o.repo.listarConversas({ ids });
    let feitas = 0;
    for (const c of conversas) {
      try {
        // Já está na base importada do Trinks: não gasta chamada da agenda (registrar junta a base com a Sintonia).
        const naBase = (await this.o.armazem.paraLista(c.empresaId, [c.telefone])).get(c.telefone)?.trinks;
        if (naBase || !this.o.agenda || (this.o.agendaPronta && !this.o.agendaPronta())) {
          await this.registrar(c.empresaId, c.telefone, { temCadastro: false, visitasAno: 0, ultimaVisita: null }, naBase ? 'trinks' : 'sintonia');
          feitas++;
          continue;
        }
        const k = await conhecerCliente(this.o.agenda, c, agora, { prazoMs: this.o.prazoAgendaMs ?? 20_000, avisar: false });
        if (await this.daConhecida(c, k)) feitas++;
        else await this.o.armazem.marcarTentativa(c.empresaId, c.telefone, this.agora());
      } catch (e) {
        this.o.log?.('Tipo de cliente: não deu para conferir agora (tenta depois)', String(e));
        await this.o.armazem.marcarTentativa(c.empresaId, c.telefone, this.agora()).catch(() => {});
      }
    }
    return feitas;
  }
}
