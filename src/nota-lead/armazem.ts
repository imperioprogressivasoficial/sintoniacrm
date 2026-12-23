import type pg from 'pg';
import { CALORES, normalizarConfig, QUANDOS, type Calor, type ConfigNota, type NotaLead, type Quando } from './tipos.js';

/**
 * nota-lead: onde ficam as notas, a fila de espera (avaliar depois de 2 min sem mensagem nova) e a configuração.
 * Duas versões com o mesmo contrato: Postgres (tabelas da migração 801) e memória (testes e uso local).
 */
export interface ArmazemNota {
  config(empresaId: string): Promise<ConfigNota>;
  gravarConfig(empresaId: string, c: ConfigNota, por: string, em: Date): Promise<void>;
  /** Marca a conversa para avaliar (a espera recomeça a cada mensagem nova). */
  marcarPendente(empresaId: string, conversaId: string, em: Date): Promise<void>;
  /** Pega (e tira da fila) as que estão esperando desde antes de `ate`. */
  pegarPendentes(empresaId: string, ate: Date, limite: number): Promise<string[]>;
  obter(conversaId: string): Promise<NotaLead | undefined>;
  dasConversas(ids: string[]): Promise<Map<string, NotaLead>>;
  salvar(n: NotaLead, contarIa: { dia: string } | null): Promise<void>;
  /** Avaliações da IA feitas hoje nesta conversa. */
  avaliacoesNoDia(conversaId: string, dia: string): Promise<number>;
  marcarFeito(conversaId: string, em: Date, por: string): Promise<NotaLead | undefined>;
  /** Calor de cada conversa (filtro em memória). */
  calores(ids: string[]): Promise<Map<string, Calor>>;
  /** origem-temperatura: conversas com estes calores (filtro do Pipeline). */
  idsComCalor(empresaId: string, calores: Calor[]): Promise<string[]>;
  /** origem-temperatura: notas cuja regra foi calculada antes de `antes` (passada periódica: esfriar com o tempo). */
  paraRecalcular(empresaId: string, antes: Date, limite: number): Promise<string[]>;
  /** Marca que a regra foi conferida agora (conversa fechada: não volta toda hora para a passada). */
  tocarRegra(conversaId: string, em: Date): Promise<void>;
  /** Conversas que já têm a parte da regra (rodada inicial pula). */
  comRegra(ids: string[]): Promise<Set<string>>;
  /** Tira a temperatura (ex.: já agendou). Mantém a conta de avaliações do dia. */
  apagar(conversaId: string): Promise<void>;
}

interface Linha {
  nota?: NotaLead;
  empresaId: string;
  pendenteDesde?: Date;
  dia?: string;
  avaliacoes: number;
}

export class ArmazemNotaMemoria implements ArmazemNota {
  private readonly linhas = new Map<string, Linha>();
  private readonly configs = new Map<string, unknown>();

  async config(empresaId: string) {
    return normalizarConfig(this.configs.get(empresaId));
  }
  async gravarConfig(empresaId: string, c: ConfigNota) {
    this.configs.set(empresaId, { ...c });
  }
  private linha(empresaId: string, conversaId: string): Linha {
    let l = this.linhas.get(conversaId);
    if (!l) this.linhas.set(conversaId, (l = { empresaId, avaliacoes: 0 }));
    return l;
  }
  async marcarPendente(empresaId: string, conversaId: string, em: Date) {
    const l = this.linha(empresaId, conversaId);
    if (!l.pendenteDesde || l.pendenteDesde.getTime() < em.getTime()) l.pendenteDesde = em;
  }
  async pegarPendentes(empresaId: string, ate: Date, limite: number) {
    const ids = [...this.linhas.entries()]
      .filter(([, l]) => l.empresaId === empresaId && l.pendenteDesde && l.pendenteDesde.getTime() <= ate.getTime())
      .sort((a, b) => a[1].pendenteDesde!.getTime() - b[1].pendenteDesde!.getTime())
      .slice(0, limite)
      .map(([id]) => id);
    for (const id of ids) this.linhas.get(id)!.pendenteDesde = undefined;
    return ids;
  }
  async obter(conversaId: string) {
    const n = this.linhas.get(conversaId)?.nota;
    return n ? { ...n } : undefined;
  }
  async dasConversas(ids: string[]) {
    const m = new Map<string, NotaLead>();
    for (const id of ids) {
      const n = this.linhas.get(id)?.nota;
      if (n) m.set(id, { ...n });
    }
    return m;
  }
  async salvar(n: NotaLead, contarIa: { dia: string } | null) {
    const l = this.linha(n.empresaId, n.conversaId);
    l.nota = { ...n };
    if (contarIa) {
      l.avaliacoes = l.dia === contarIa.dia ? l.avaliacoes + 1 : 1;
      l.dia = contarIa.dia;
    }
  }
  async avaliacoesNoDia(conversaId: string, dia: string) {
    const l = this.linhas.get(conversaId);
    return l && l.dia === dia ? l.avaliacoes : 0;
  }
  async marcarFeito(conversaId: string, em: Date, por: string) {
    const n = this.linhas.get(conversaId)?.nota;
    if (!n) return undefined;
    n.passoFeitoEm = em;
    n.passoFeitoPor = por;
    return { ...n };
  }
  async calores(ids: string[]) {
    const m = new Map<string, Calor>();
    for (const id of ids) {
      const n = this.linhas.get(id)?.nota;
      if (n) m.set(id, n.calor);
    }
    return m;
  }
  async idsComCalor(empresaId: string, calores: Calor[]) {
    return [...this.linhas.entries()].filter(([, l]) => l.empresaId === empresaId && l.nota && calores.includes(l.nota.calor)).map(([id]) => id);
  }
  async paraRecalcular(empresaId: string, antes: Date, limite: number) {
    return [...this.linhas.entries()]
      .filter(([, l]) => l.empresaId === empresaId && l.nota && (!l.nota.regraEm || l.nota.regraEm.getTime() < antes.getTime()))
      .sort((a, b) => (a[1].nota!.regraEm?.getTime() ?? 0) - (b[1].nota!.regraEm?.getTime() ?? 0))
      .slice(0, limite)
      .map(([id]) => id);
  }
  async tocarRegra(conversaId: string, em: Date) {
    const n = this.linhas.get(conversaId)?.nota;
    if (n) n.regraEm = em;
  }
  async comRegra(ids: string[]) {
    return new Set(ids.filter((id) => this.linhas.get(id)?.nota?.regraEm));
  }
  async apagar(conversaId: string) {
    const l = this.linhas.get(conversaId);
    if (l) l.nota = undefined;
  }
}

interface LinhaPg {
  conversa_id: string;
  empresa_id: string;
  nota: number;
  calor: string;
  motivo: string | null;
  passo: string | null;
  passo_quando: string | null;
  passo_feito_em: Date | null;
  passo_feito_por: string | null;
  origem: string;
  avaliada_em: Date;
  regra_nota: number | null;
  regra_motivo: string | null;
  regra_em: Date | null;
  resposta_min: number | null;
  ia_nota: number | null;
  ia_motivo: string | null;
  ia_em: Date | null;
}
const COLUNAS = 'conversa_id, empresa_id, nota, calor, motivo, passo, passo_quando, passo_feito_em, passo_feito_por, origem, avaliada_em, regra_nota, regra_motivo, regra_em, resposta_min, ia_nota, ia_motivo, ia_em';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function daLinha(r: LinhaPg): NotaLead {
  return {
    conversaId: r.conversa_id,
    empresaId: r.empresa_id,
    nota: r.nota,
    calor: (CALORES as readonly string[]).includes(r.calor) ? (r.calor as Calor) : 'frio',
    motivo: r.motivo ?? '',
    passo: r.passo ?? '',
    passoQuando: (QUANDOS as readonly string[]).includes(r.passo_quando ?? '') ? (r.passo_quando as Quando) : null,
    passoFeitoEm: r.passo_feito_em,
    passoFeitoPor: r.passo_feito_por,
    origem: r.origem === 'regra' ? 'regra' : 'ia',
    avaliadaEm: r.avaliada_em,
    regraNota: r.regra_nota,
    regraMotivo: r.regra_motivo,
    regraEm: r.regra_em,
    respostaMin: r.resposta_min,
    iaNota: r.ia_nota,
    iaMotivo: r.ia_motivo,
    iaEm: r.ia_em,
  };
}

export class ArmazemNotaPostgres implements ArmazemNota {
  constructor(private readonly pool: pg.Pool) {}

  async config(empresaId: string) {
    const { rows } = await this.pool.query<{ config: unknown }>('select config from sintonia.notas_lead_config where empresa_id = $1', [empresaId]);
    return normalizarConfig(rows[0]?.config);
  }
  async gravarConfig(empresaId: string, c: ConfigNota, por: string, em: Date) {
    await this.pool.query(
      `insert into sintonia.notas_lead_config (empresa_id, config, atualizada_em, atualizada_por) values ($1, $2, $3, $4)
       on conflict (empresa_id) do update set config = excluded.config, atualizada_em = excluded.atualizada_em, atualizada_por = excluded.atualizada_por`,
      [empresaId, JSON.stringify(c), em, por],
    );
  }
  async marcarPendente(empresaId: string, conversaId: string, em: Date) {
    if (!UUID.test(conversaId)) return;
    await this.pool.query(
      `insert into sintonia.notas_lead (conversa_id, empresa_id, pendente_desde) values ($1, $2, $3)
       on conflict (conversa_id) do update set pendente_desde = greatest(coalesce(sintonia.notas_lead.pendente_desde, excluded.pendente_desde), excluded.pendente_desde)`,
      [conversaId, empresaId, em],
    );
  }
  async pegarPendentes(empresaId: string, ate: Date, limite: number) {
    // Pega e limpa na mesma consulta: com dois processos, cada conversa sai para um só.
    // (o "returning" não garante ordem: a de chegada vem da marca antiga, ordenada aqui)
    const { rows } = await this.pool.query<{ conversa_id: string; desde: Date }>(
      `with sel as (select conversa_id, pendente_desde from sintonia.notas_lead
                     where empresa_id = $1 and pendente_desde is not null and pendente_desde <= $2
                     order by pendente_desde limit $3 for update skip locked)
       update sintonia.notas_lead n set pendente_desde = null from sel where n.conversa_id = sel.conversa_id
       returning n.conversa_id, sel.pendente_desde as desde`,
      [empresaId, ate, limite],
    );
    return rows.sort((a, b) => a.desde.getTime() - b.desde.getTime()).map((r) => r.conversa_id);
  }
  async obter(conversaId: string) {
    if (!UUID.test(conversaId)) return undefined;
    const { rows } = await this.pool.query<LinhaPg>(`select ${COLUNAS} from sintonia.notas_lead where conversa_id = $1 and nota is not null`, [conversaId]);
    return rows[0] ? daLinha(rows[0]) : undefined;
  }
  async dasConversas(ids: string[]) {
    const validos = ids.filter((id) => UUID.test(id));
    if (!validos.length) return new Map<string, NotaLead>();
    const { rows } = await this.pool.query<LinhaPg>(`select ${COLUNAS} from sintonia.notas_lead where conversa_id = any($1::uuid[]) and nota is not null`, [validos]);
    return new Map(rows.map((r) => [r.conversa_id, daLinha(r)]));
  }
  async salvar(n: NotaLead, contarIa: { dia: string } | null) {
    await this.pool.query(
      `insert into sintonia.notas_lead (conversa_id, empresa_id, nota, calor, motivo, passo, passo_quando, passo_feito_em, passo_feito_por, origem, avaliada_em, dia, avaliacoes_dia, atualizada_em,
         regra_nota, regra_motivo, regra_em, resposta_min, ia_nota, ia_motivo, ia_em)
       values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12::date, $13, now(), $15, $16, $17, $18, $19, $20, $21)
       on conflict (conversa_id) do update set nota = excluded.nota, calor = excluded.calor, motivo = excluded.motivo, passo = excluded.passo,
         passo_quando = excluded.passo_quando, passo_feito_em = excluded.passo_feito_em, passo_feito_por = excluded.passo_feito_por,
         origem = excluded.origem, avaliada_em = excluded.avaliada_em, atualizada_em = now(),
         regra_nota = excluded.regra_nota, regra_motivo = excluded.regra_motivo, regra_em = excluded.regra_em, resposta_min = excluded.resposta_min,
         ia_nota = excluded.ia_nota, ia_motivo = excluded.ia_motivo, ia_em = excluded.ia_em,
         dia = case when $14 then excluded.dia else sintonia.notas_lead.dia end,
         avaliacoes_dia = case when not $14 then sintonia.notas_lead.avaliacoes_dia
                               when sintonia.notas_lead.dia = excluded.dia then sintonia.notas_lead.avaliacoes_dia + 1 else 1 end`,
      [n.conversaId, n.empresaId, n.nota, n.calor, n.motivo, n.passo, n.passoQuando, n.passoFeitoEm, n.passoFeitoPor, n.origem, n.avaliadaEm, contarIa?.dia ?? null, contarIa ? 1 : 0, Boolean(contarIa),
        n.regraNota ?? null, n.regraMotivo ?? null, n.regraEm ?? null, n.respostaMin ?? null, n.iaNota ?? null, n.iaMotivo ?? null, n.iaEm ?? null],
    );
  }
  async avaliacoesNoDia(conversaId: string, dia: string) {
    if (!UUID.test(conversaId)) return 0;
    const { rows } = await this.pool.query<{ n: number }>('select avaliacoes_dia as n from sintonia.notas_lead where conversa_id = $1 and dia = $2::date', [conversaId, dia]);
    return rows[0]?.n ?? 0;
  }
  async marcarFeito(conversaId: string, em: Date, por: string) {
    if (!UUID.test(conversaId)) return undefined;
    const { rows } = await this.pool.query<LinhaPg>(
      `update sintonia.notas_lead set passo_feito_em = $2, passo_feito_por = $3, atualizada_em = now() where conversa_id = $1 and nota is not null returning ${COLUNAS}`,
      [conversaId, em, por],
    );
    return rows[0] ? daLinha(rows[0]) : undefined;
  }
  async calores(ids: string[]) {
    const m = await this.dasConversas(ids);
    return new Map([...m].map(([id, n]) => [id, n.calor]));
  }
  async idsComCalor(empresaId: string, calores: Calor[]) {
    const { rows } = await this.pool.query<{ id: string }>('select conversa_id::text as id from sintonia.notas_lead where empresa_id = $1 and calor = any($2::text[]) and nota is not null', [empresaId, calores]);
    return rows.map((r) => r.id);
  }
  async paraRecalcular(empresaId: string, antes: Date, limite: number) {
    const { rows } = await this.pool.query<{ id: string }>(
      `select conversa_id::text as id from sintonia.notas_lead where empresa_id = $1 and nota is not null and (regra_em is null or regra_em < $2)
        order by regra_em nulls first limit $3`,
      [empresaId, antes, limite],
    );
    return rows.map((r) => r.id);
  }
  async tocarRegra(conversaId: string, em: Date) {
    if (!UUID.test(conversaId)) return;
    await this.pool.query('update sintonia.notas_lead set regra_em = $2 where conversa_id = $1', [conversaId, em]);
  }
  async comRegra(ids: string[]) {
    const validos = ids.filter((id) => UUID.test(id));
    if (!validos.length) return new Set<string>();
    const { rows } = await this.pool.query<{ id: string }>('select conversa_id::text as id from sintonia.notas_lead where conversa_id = any($1::uuid[]) and regra_em is not null', [validos]);
    return new Set(rows.map((r) => r.id));
  }
  async apagar(conversaId: string) {
    if (!UUID.test(conversaId)) return;
    await this.pool.query(
      `update sintonia.notas_lead set nota = null, calor = null, motivo = null, passo = null, passo_quando = null, regra_nota = null, regra_motivo = null,
         regra_em = now(), ia_nota = null, ia_motivo = null, ia_em = null, atualizada_em = now() where conversa_id = $1 and nota is not null`,
      [conversaId],
    );
  }
}
