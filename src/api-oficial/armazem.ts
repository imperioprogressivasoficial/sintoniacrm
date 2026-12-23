import { randomUUID } from 'node:crypto';
import type pg from 'pg';
import { Tarifas, tarifasPadrao, type CategoriaCusto, type ContagemEnvios, type Ligacao, type ModeloGuardado, type Situacao } from './tipos.js';

/** api-oficial: onde ficam o catálogo de modelos, as ligações, os envios (custo) e as tarifas. */
export interface ArmazemApiOficial {
  modelos(empresaId: string, unidade?: string): Promise<ModeloGuardado[]>;
  /** Grava (ou atualiza) o modelo. Devolve se a situação mudou. */
  gravarModelo(empresaId: string, m: ModeloGuardado): Promise<boolean>;
  apagarModelo(empresaId: string, unidade: string, nome: string, idioma?: string): Promise<number>;
  /** Aviso da Meta (webhook): muda a situação nas unidades dadas. Devolve quantos mudaram. */
  mudarSituacao(empresaId: string, p: { unidades: string[]; nome: string; idioma?: string; situacao: Situacao; motivo: string | null; em: Date }): Promise<number>;

  ligacoes(empresaId: string): Promise<Array<Ligacao & { atualizadaEm: Date; atualizadaPor: string | null }>>;
  gravarLigacao(empresaId: string, l: Ligacao, por: string, em: Date): Promise<void>;
  apagarLigacao(empresaId: string, finalidade: string): Promise<void>;

  registrarEnvio(empresaId: string, e: { canalId: string; unidade: string; categoria: CategoriaCusto; modelo: string | null; dentroJanela: boolean; em: Date }): Promise<void>;
  contagens(empresaId: string, desde: Date, ate: Date): Promise<ContagemEnvios[]>;

  tarifas(empresaId: string): Promise<Tarifas>;
  gravarTarifas(empresaId: string, t: Tarifas, por: string): Promise<void>;
}

const mesmo = (a: string, b: string) => a === b;

export class ArmazemApiOficialMemoria implements ArmazemApiOficial {
  private lista: Array<ModeloGuardado & { empresaId: string }> = [];
  private lig = new Map<string, Ligacao & { empresaId: string; atualizadaEm: Date; atualizadaPor: string | null }>();
  private envios: Array<{ empresaId: string; canalId: string; unidade: string; categoria: CategoriaCusto; modelo: string | null; dentroJanela: boolean; em: Date }> = [];
  private tar = new Map<string, Tarifas>();

  async modelos(empresaId: string, unidade?: string) {
    return this.lista
      .filter((m) => m.empresaId === empresaId && (!unidade || m.unidade === unidade))
      .sort((a, b) => b.atualizadoEm.getTime() - a.atualizadoEm.getTime())
      .map(({ empresaId: _e, ...m }) => structuredClone(m));
  }
  async gravarModelo(empresaId: string, m: ModeloGuardado) {
    const i = this.lista.findIndex((x) => x.empresaId === empresaId && x.unidade === m.unidade && mesmo(x.nome, m.nome) && x.idioma === m.idioma);
    const antes = i >= 0 ? this.lista[i]! : undefined;
    const mudou = !antes || antes.situacao !== m.situacao;
    const novo = { ...structuredClone(m), empresaId, metaId: m.metaId ?? antes?.metaId ?? null, criadoPor: antes?.criadoPor ?? m.criadoPor, atualizadoEm: mudou || !antes ? m.atualizadoEm : antes.atualizadoEm };
    if (i >= 0) this.lista[i] = novo;
    else this.lista.push(novo);
    return mudou;
  }
  async apagarModelo(empresaId: string, unidade: string, nome: string, idioma?: string) {
    const antes = this.lista.length;
    this.lista = this.lista.filter((x) => !(x.empresaId === empresaId && x.unidade === unidade && x.nome === nome && (!idioma || x.idioma === idioma)));
    return antes - this.lista.length;
  }
  async mudarSituacao(empresaId: string, p: Parameters<ArmazemApiOficial['mudarSituacao']>[1]) {
    let n = 0;
    for (const x of this.lista) {
      if (x.empresaId !== empresaId || !p.unidades.includes(x.unidade) || x.nome !== p.nome || (p.idioma && x.idioma !== p.idioma)) continue;
      x.situacao = p.situacao;
      x.motivo = p.motivo;
      x.atualizadoEm = p.em;
      n++;
    }
    return n;
  }
  async ligacoes(empresaId: string) {
    return [...this.lig.values()].filter((l) => l.empresaId === empresaId).map(({ empresaId: _e, ...l }) => structuredClone(l));
  }
  async gravarLigacao(empresaId: string, l: Ligacao, por: string, em: Date) {
    this.lig.set(`${empresaId}|${l.finalidade}`, { ...structuredClone(l), empresaId, atualizadaEm: em, atualizadaPor: por });
  }
  async apagarLigacao(empresaId: string, finalidade: string) {
    this.lig.delete(`${empresaId}|${finalidade}`);
  }
  async registrarEnvio(empresaId: string, e: Parameters<ArmazemApiOficial['registrarEnvio']>[1]) {
    this.envios.push({ ...e, empresaId });
  }
  async contagens(empresaId: string, desde: Date, ate: Date) {
    const m = new Map<string, ContagemEnvios>();
    for (const e of this.envios) {
      if (e.empresaId !== empresaId || e.em < desde || e.em >= ate) continue;
      const k = `${e.canalId}|${e.categoria}|${e.dentroJanela}`;
      const x = m.get(k) ?? { canalId: e.canalId, unidade: e.unidade, categoria: e.categoria, dentroJanela: e.dentroJanela, quantidade: 0 };
      x.quantidade++;
      m.set(k, x);
    }
    return [...m.values()];
  }
  async tarifas(empresaId: string) {
    return structuredClone(this.tar.get(empresaId) ?? tarifasPadrao());
  }
  async gravarTarifas(empresaId: string, t: Tarifas) {
    this.tar.set(empresaId, structuredClone(t));
  }
}

interface LinhaModelo {
  unidade: string;
  nome: string;
  idioma: string;
  categoria: string;
  status: string;
  motivo: string | null;
  componentes: unknown[] | null;
  meta_id: string | null;
  criado_por: string | null;
  atualizado_em: Date;
}

/**
 * Postgres. O catálogo de modelos é a mesma tabela das Transmissões (sintonia.transmissao_modelos): um modelo criado
 * aqui aparece lá, e o contrário também.
 */
export class ArmazemApiOficialPostgres implements ArmazemApiOficial {
  constructor(private readonly pool: pg.Pool) {}

  async modelos(empresaId: string, unidade?: string) {
    const { rows } = await this.pool.query<LinhaModelo>(
      `select unidade, nome, idioma, categoria, status, motivo, componentes, meta_id, criado_por, atualizado_em
         from sintonia.transmissao_modelos where empresa_id = $1 and ($2::text is null or unidade = $2) order by atualizado_em desc, nome`,
      [empresaId, unidade ?? null],
    );
    return rows.map((r) => ({
      unidade: r.unidade,
      nome: r.nome,
      idioma: r.idioma,
      categoria: r.categoria,
      situacao: r.status as Situacao,
      motivo: r.motivo,
      componentes: r.componentes ?? [],
      metaId: r.meta_id,
      criadoPor: r.criado_por,
      atualizadoEm: r.atualizado_em,
    }));
  }

  async gravarModelo(empresaId: string, m: ModeloGuardado) {
    const { rows } = await this.pool.query<{ mudou: boolean }>(
      `with antes as (select status from sintonia.transmissao_modelos where empresa_id = $1 and unidade = $2 and nome = $3 and idioma = $4)
       insert into sintonia.transmissao_modelos (id, empresa_id, unidade, nome, idioma, categoria, componentes, status, motivo, meta_id, criado_por, criado_em, atualizado_em)
       values ($11, $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $12, $12)
       on conflict (empresa_id, unidade, nome, idioma) do update
         set status = excluded.status, motivo = excluded.motivo, categoria = excluded.categoria, componentes = excluded.componentes,
             meta_id = coalesce(excluded.meta_id, sintonia.transmissao_modelos.meta_id),
             atualizado_em = case when sintonia.transmissao_modelos.status is distinct from excluded.status then excluded.atualizado_em else sintonia.transmissao_modelos.atualizado_em end
       returning (select status from antes) is distinct from $7 as mudou`,
      [empresaId, m.unidade, m.nome, m.idioma, m.categoria, JSON.stringify(m.componentes), m.situacao, m.motivo, m.metaId, m.criadoPor, randomUUID(), m.atualizadoEm],
    );
    return Boolean(rows[0]?.mudou);
  }

  async apagarModelo(empresaId: string, unidade: string, nome: string, idioma?: string) {
    const r = await this.pool.query('delete from sintonia.transmissao_modelos where empresa_id = $1 and unidade = $2 and nome = $3 and ($4::text is null or idioma = $4)', [empresaId, unidade, nome, idioma ?? null]);
    return r.rowCount ?? 0;
  }

  async mudarSituacao(empresaId: string, p: Parameters<ArmazemApiOficial['mudarSituacao']>[1]) {
    const r = await this.pool.query(
      `update sintonia.transmissao_modelos set status = $4, motivo = $5, atualizado_em = $6
        where empresa_id = $1 and unidade = any($2::text[]) and nome = $3 and ($7::text is null or idioma = $7)`,
      [empresaId, p.unidades, p.nome, p.situacao, p.motivo, p.em, p.idioma ?? null],
    );
    return r.rowCount ?? 0;
  }

  async ligacoes(empresaId: string) {
    const { rows } = await this.pool.query<{ finalidade: string; modelo: string; idioma: string; variaveis: Ligacao['variaveis']; atualizada_em: Date; atualizada_por: string | null }>(
      'select finalidade, modelo, idioma, variaveis, atualizada_em, atualizada_por from sintonia.whatsapp_modelo_ligacoes where empresa_id = $1 order by finalidade',
      [empresaId],
    );
    return rows.map((r) => ({ finalidade: r.finalidade, modelo: r.modelo, idioma: r.idioma, variaveis: r.variaveis ?? [], atualizadaEm: r.atualizada_em, atualizadaPor: r.atualizada_por }));
  }

  async gravarLigacao(empresaId: string, l: Ligacao, por: string, em: Date) {
    await this.pool.query(
      `insert into sintonia.whatsapp_modelo_ligacoes (empresa_id, finalidade, modelo, idioma, variaveis, atualizada_em, atualizada_por)
       values ($1, $2, $3, $4, $5, $6, $7)
       on conflict (empresa_id, finalidade) do update set modelo = excluded.modelo, idioma = excluded.idioma, variaveis = excluded.variaveis,
         atualizada_em = excluded.atualizada_em, atualizada_por = excluded.atualizada_por`,
      [empresaId, l.finalidade, l.modelo, l.idioma, JSON.stringify(l.variaveis), em, por],
    );
  }

  async apagarLigacao(empresaId: string, finalidade: string) {
    await this.pool.query('delete from sintonia.whatsapp_modelo_ligacoes where empresa_id = $1 and finalidade = $2', [empresaId, finalidade]);
  }

  async registrarEnvio(empresaId: string, e: Parameters<ArmazemApiOficial['registrarEnvio']>[1]) {
    await this.pool.query(
      'insert into sintonia.whatsapp_envios_oficiais (empresa_id, canal_id, unidade, categoria, modelo, dentro_janela, em) values ($1, $2, $3, $4, $5, $6, $7)',
      [empresaId, e.canalId, e.unidade, e.categoria, e.modelo, e.dentroJanela, e.em],
    );
  }

  async contagens(empresaId: string, desde: Date, ate: Date) {
    const { rows } = await this.pool.query<{ canal_id: string; unidade: string; categoria: CategoriaCusto; dentro_janela: boolean; n: number }>(
      `select canal_id, min(unidade) as unidade, categoria, dentro_janela, count(*)::int as n
         from sintonia.whatsapp_envios_oficiais where empresa_id = $1 and em >= $2 and em < $3
        group by canal_id, categoria, dentro_janela`,
      [empresaId, desde, ate],
    );
    return rows.map((r) => ({ canalId: r.canal_id, unidade: r.unidade, categoria: r.categoria, dentroJanela: r.dentro_janela, quantidade: r.n }));
  }

  async tarifas(empresaId: string) {
    const { rows } = await this.pool.query<{ tarifas: unknown }>('select tarifas from sintonia.whatsapp_oficial_config where empresa_id = $1', [empresaId]);
    const r = Tarifas.safeParse(rows[0]?.tarifas ?? {});
    return r.success ? r.data : tarifasPadrao();
  }

  async gravarTarifas(empresaId: string, t: Tarifas, por: string) {
    await this.pool.query(
      `insert into sintonia.whatsapp_oficial_config (empresa_id, tarifas, atualizada_em, atualizada_por) values ($1, $2, now(), $3)
       on conflict (empresa_id) do update set tarifas = excluded.tarifas, atualizada_em = now(), atualizada_por = excluded.atualizada_por`,
      [empresaId, JSON.stringify(t), por],
    );
  }
}
