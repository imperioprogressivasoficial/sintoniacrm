import type pg from 'pg';

/**
 * Rotinas de dados que rodam uma vez só por chave (tabela sintonia.rotinas_unicas, migração 793): rodadas iniciais
 * em silêncio (ex.: a temperatura de todas as conversas abertas). Marca no fim: se o servidor cair no meio, roda de
 * novo no próximo início (as rotinas são feitas para poder repetir sem estragar nada).
 */
export interface RotinasUnicas {
  feita(nome: string): Promise<boolean>;
  marcar(nome: string, resultado: unknown): Promise<void>;
}

export class RotinasUnicasMemoria implements RotinasUnicas {
  readonly feitas = new Map<string, unknown>();
  async feita(nome: string) {
    return this.feitas.has(nome);
  }
  async marcar(nome: string, resultado: unknown) {
    if (!this.feitas.has(nome)) this.feitas.set(nome, resultado);
  }
}

export class RotinasUnicasPostgres implements RotinasUnicas {
  constructor(private readonly pool: pg.Pool) {}
  async feita(nome: string) {
    return Boolean((await this.pool.query('select 1 from sintonia.rotinas_unicas where nome = $1', [nome])).rowCount);
  }
  async marcar(nome: string, resultado: unknown) {
    await this.pool.query('insert into sintonia.rotinas_unicas (nome, feita_em, resultado) values ($1, now(), $2) on conflict (nome) do nothing', [nome, JSON.stringify(resultado ?? null)]);
  }
}
