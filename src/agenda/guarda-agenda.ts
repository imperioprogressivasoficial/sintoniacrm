import type pg from 'pg';

/**
 * trinks-limite: o que a fila dos sistemas de agenda (fila-http.ts) guarda no banco para sobreviver a uma publicação:
 * - a lista de serviços e de profissionais de cada estabelecimento (usada quando o sistema está no limite ou fora);
 * - o descanso da fila depois de um 429 (até quando não chamamos o sistema);
 * - quantas chamadas fizemos por dia, de gente e de segundo plano (para dividir a cota do mês).
 * Tudo com empresaId (cada empresa tem a sua chave e os seus estabelecimentos).
 */

export type TipoLista = 'servicos' | 'profissionais';
export type CampoUso = 'gente' | 'fundo' | 'limitadas';

export interface EstadoLimite {
  limiteAte: Date | null;
  passo: number;
  motivo: string | null;
}

export interface UsoDia {
  dia: string;
  gente: number;
  fundo: number;
  limitadas: number;
}

export interface GuardaAgenda {
  lerLista(sistema: string, local: string, tipo: TipoLista): Promise<{ itens: unknown[]; atualizadoEm: Date } | null>;
  gravarLista(sistema: string, local: string, tipo: TipoLista, itens: unknown[], em: Date): Promise<void>;
  lerLimite(sistema: string): Promise<EstadoLimite | null>;
  gravarLimite(sistema: string, e: EstadoLimite): Promise<void>;
  /** Uso por dia a partir de `desde` (AAAA-MM-DD, incluso). */
  uso(sistema: string, desde: string): Promise<UsoDia[]>;
  somarUso(sistema: string, dia: string, campo: CampoUso): Promise<void>;
}

export class GuardaAgendaMemoria implements GuardaAgenda {
  readonly listas = new Map<string, { itens: unknown[]; atualizadoEm: Date }>();
  readonly limites = new Map<string, EstadoLimite>();
  readonly usos = new Map<string, UsoDia>();
  constructor(private readonly empresaId = 'teste') {}

  async lerLista(sistema: string, local: string, tipo: TipoLista) {
    const l = this.listas.get(`${this.empresaId}|${sistema}|${local}|${tipo}`);
    return l ? structuredClone(l) : null;
  }
  async gravarLista(sistema: string, local: string, tipo: TipoLista, itens: unknown[], em: Date) {
    this.listas.set(`${this.empresaId}|${sistema}|${local}|${tipo}`, structuredClone({ itens, atualizadoEm: em }));
  }
  async lerLimite(sistema: string) {
    const l = this.limites.get(`${this.empresaId}|${sistema}`);
    return l ? structuredClone(l) : null;
  }
  async gravarLimite(sistema: string, e: EstadoLimite) {
    this.limites.set(`${this.empresaId}|${sistema}`, structuredClone(e));
  }
  async uso(sistema: string, desde: string) {
    return [...this.usos.entries()]
      .filter(([k, u]) => k.startsWith(`${this.empresaId}|${sistema}|`) && u.dia >= desde)
      .map(([, u]) => ({ ...u }))
      .sort((a, b) => a.dia.localeCompare(b.dia));
  }
  async somarUso(sistema: string, dia: string, campo: CampoUso) {
    const k = `${this.empresaId}|${sistema}|${dia}`;
    const u = this.usos.get(k) ?? { dia, gente: 0, fundo: 0, limitadas: 0 };
    u[campo]++;
    this.usos.set(k, u);
  }
}

export class GuardaAgendaPostgres implements GuardaAgenda {
  constructor(
    private readonly pool: pg.Pool,
    private readonly empresaId: string,
  ) {}

  async lerLista(sistema: string, local: string, tipo: TipoLista) {
    const { rows } = await this.pool.query<{ itens: unknown; atualizado_em: Date }>(
      'select itens, atualizado_em from sintonia.agenda_cache where empresa_id = $1 and sistema = $2 and local = $3 and tipo = $4',
      [this.empresaId, sistema, local, tipo],
    );
    const r = rows[0];
    return r && Array.isArray(r.itens) ? { itens: r.itens, atualizadoEm: r.atualizado_em } : null;
  }
  async gravarLista(sistema: string, local: string, tipo: TipoLista, itens: unknown[], em: Date) {
    await this.pool.query(
      `insert into sintonia.agenda_cache (empresa_id, sistema, local, tipo, itens, atualizado_em) values ($1, $2, $3, $4, $5, $6)
       on conflict (empresa_id, sistema, local, tipo) do update set itens = excluded.itens, atualizado_em = excluded.atualizado_em`,
      [this.empresaId, sistema, local, tipo, JSON.stringify(itens), em],
    );
  }
  async lerLimite(sistema: string) {
    const { rows } = await this.pool.query<{ limite_ate: Date | null; passo: number; motivo: string | null }>(
      'select limite_ate, passo, motivo from sintonia.agenda_api_limite where empresa_id = $1 and sistema = $2',
      [this.empresaId, sistema],
    );
    const r = rows[0];
    return r ? { limiteAte: r.limite_ate, passo: Number(r.passo) || 0, motivo: r.motivo } : null;
  }
  async gravarLimite(sistema: string, e: EstadoLimite) {
    await this.pool.query(
      `insert into sintonia.agenda_api_limite (empresa_id, sistema, limite_ate, passo, motivo, atualizado_em) values ($1, $2, $3, $4, $5, now())
       on conflict (empresa_id, sistema) do update set limite_ate = excluded.limite_ate, passo = excluded.passo, motivo = excluded.motivo, atualizado_em = now()`,
      [this.empresaId, sistema, e.limiteAte, e.passo, e.motivo],
    );
  }
  async uso(sistema: string, desde: string) {
    const { rows } = await this.pool.query<{ dia: string; gente: number; fundo: number; limitadas: number }>(
      `select to_char(dia, 'YYYY-MM-DD') as dia, gente, fundo, limitadas from sintonia.agenda_api_uso
       where empresa_id = $1 and sistema = $2 and dia >= $3 order by dia`,
      [this.empresaId, sistema, desde],
    );
    return rows.map((r) => ({ dia: r.dia, gente: Number(r.gente), fundo: Number(r.fundo), limitadas: Number(r.limitadas) }));
  }
  async somarUso(sistema: string, dia: string, campo: CampoUso) {
    // campo vem de um tipo fechado (gente | fundo | limitadas), nunca do usuário.
    const col = campo === 'gente' ? 'gente' : campo === 'fundo' ? 'fundo' : 'limitadas';
    await this.pool.query(
      `insert into sintonia.agenda_api_uso (empresa_id, sistema, dia, ${col}) values ($1, $2, $3, 1)
       on conflict (empresa_id, sistema, dia) do update set ${col} = sintonia.agenda_api_uso.${col} + 1`,
      [this.empresaId, sistema, dia],
    );
  }
}
