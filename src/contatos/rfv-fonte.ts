import type pg from 'pg';
import { noEscopo, type EscopoVisao } from '../auth/acesso.js';
import { sqlEscopo } from '../painel/escopo-sql.js';
import type { Repositorio } from '../store/repositorio.js';
import { dataISO } from '../util/tempo.js';

/**
 * clientes-menu: de onde saem as visitas/compras e os valores da Matriz RFV (e os aniversariantes).
 * Visita/compra de uma cliente = qualquer um destes, no período:
 *  - agendamento feito pela IA ou pela equipe (eventos agendamento_ia/agendamento_equipe), no dia do horário marcado
 *    (dados.inicio), menos os que a agenda marcou como "faltou" ou "cancelado" (agenda_presenca) e os de dias futuros;
 *  - "compareceu" marcado na agenda (agenda_presenca) ou a conversa indo para a etapa Compareceu (etapa_mudou);
 *  - atendimento concluído na base importada do Trinks (trinks_visitas, pelo telefone).
 * Dias com até 2 dias de diferença contam como UMA visita (o agendamento e o "compareceu" do dia seguinte são a mesma).
 * Cliente = telefone normalizado (telefone_chave): a mesma pessoa em duas unidades conta uma vez só.
 * Valor = valor gravado no agendamento; sem ele, o preço do serviço (Empresa › Tabelas de preço, somado na rota);
 * sem nenhum dos dois, o valor do cartão do Pipeline (cartao_valores) das conversas em Compareceu.
 * Tudo somado no banco: volta uma linha por cliente (milhares de clientes = milhares de linhas pequenas).
 */
export interface LinhaBrutaRfv {
  chave: string;
  nome: string | null;
  telefone: string | null;
  conversaId: string | null;
  unidade: string | null;
  ultima: string;
  visitas: number;
  /** Soma dos valores gravados nos agendamentos. */
  valorGravado: number;
  /** Agendamentos sem valor gravado, por serviço (o preço vem da tabela, na rota). */
  servicos: Record<string, number>;
  /** Valor do cartão do Pipeline (conversas em Compareceu): usado só se nada acima der valor. */
  valorCartao: number;
}

export interface Aniversariante {
  telefone: string;
  nome: string | null;
  nascimento: string;
  conversaId: string | null;
  unidade: string | null;
}

export interface FonteRfv {
  /** Uma linha por cliente com visita entre `desde` e `hoje` (AAAA-MM-DD). `escopo.empresaId` é obrigatório. */
  linhas(escopo: EscopoVisao, desde: string, hoje: string): Promise<LinhaBrutaRfv[]>;
  /** Contatos com aniversário num destes dias (MM-DD) e quantas fichas da empresa têm data de nascimento. */
  aniversariantes(escopo: EscopoVisao, dias: string[]): Promise<{ itens: Aniversariante[]; comData: number }>;
}

const TIPOS_AG = ['agendamento_ia', 'agendamento_equipe'];
const FUSO = 'America/Bahia';

export class FonteRfvPostgres implements FonteRfv {
  constructor(private readonly pool: pg.Pool) {}

  async linhas(escopo: EscopoVisao, desde: string, hoje: string): Promise<LinhaBrutaRfv[]> {
    const p: unknown[] = [desde, hoje, TIPOS_AG, escopo.empresaId, escopo.unidades ?? null];
    const w = sqlEscopo(escopo, 'c', p);
    // Quem só vê as próprias conversas não vê a base importada (que não tem dona), só quem já conversou.
    const soConversas = escopo.donaOuSemDona ? 'and false' : '';
    const { rows } = await this.pool.query<{
      chave: string; ultima: string; visitas: number; conversa_id: string | null; nome: string | null; telefone: string | null;
      unidade: string | null; gravado: number; servicos: Record<string, number> | null; cartao: number;
    }>(
      `with conv as (
         select c.id, c.empresa_id, c.nome, c.telefone, c.unidade, c.etapa, c.atualizada_em,
                coalesce(c.telefone_chave, 'c:' || c.id::text) as chave
           from sintonia.conversas c
          where ${w}
       ),
       ev as (
         select distinct on (cv.chave, x.dia, coalesce(x.servico, '')) cv.chave, x.dia, x.valor, x.servico
           from sintonia.eventos e
           join conv cv on cv.id = e.conversa_id
           cross join lateral (select
               ((case when e.dados->>'inicio' ~ '^\\d{4}-\\d{2}-\\d{2}T' then (e.dados->>'inicio')::timestamptz else e.em end) at time zone '${FUSO}')::date as dia,
               case when jsonb_typeof(e.dados->'valor') = 'number' and (e.dados->>'valor')::numeric >= 0 then (e.dados->>'valor')::numeric
                    when jsonb_typeof(e.dados->'valor') = 'string' and e.dados->>'valor' ~ '^\\d{1,9}(\\.\\d{1,2})?$' then (e.dados->>'valor')::numeric end as valor,
               nullif(btrim(e.dados->>'servico'), '') as servico) x
          where e.tipo = any($3::text[]) and e.em >= $1::date - 180 and e.em < $2::date + 1
            and x.dia >= $1::date and x.dia <= $2::date
            and not exists (select 1 from sintonia.agenda_presenca ap
                             where ap.empresa_id = cv.empresa_id and ap.unidade = coalesce(nullif(e.dados->>'unidade', ''), e.unidade, cv.unidade)
                               and ap.agendamento_id = case when e.dados->>'trinksId' ~ '^\\d{1,18}$' then (e.dados->>'trinksId')::bigint end
                               and ap.situacao in ('faltou', 'cancelado'))
          order by cv.chave, x.dia, coalesce(x.servico, ''), x.valor desc nulls last
       ),
       outros as (
         select cv.chave, (ap.inicio at time zone '${FUSO}')::date as dia
           from sintonia.agenda_presenca ap join conv cv on cv.id = ap.conversa_id
          where ap.situacao = 'compareceu' and ap.inicio >= $1::date - 1 and ap.inicio < $2::date + 2
         union all
         select cv.chave, (e.em at time zone '${FUSO}')::date
           from sintonia.eventos e join conv cv on cv.id = e.conversa_id
          where e.tipo = 'etapa_mudou' and e.dados->>'para' = 'compareceu' and e.em >= $1::date - 1 and e.em < $2::date + 2
         union all
         select sintonia.telefone_chave(tc.telefone), v.dia
           from sintonia.trinks_visitas v
           join sintonia.trinks_clientes tc on tc.empresa_id = v.empresa_id and tc.unidade = v.unidade and tc.cliente_id = v.cliente_id
          where v.empresa_id = $4 and tc.telefone is not null and v.dia >= $1::date and v.dia <= $2::date
            and ($5::text[] is null or v.unidade = any($5::text[])) ${soConversas}
       ),
       dias as (
         select distinct chave, dia from (select chave, dia from ev union all select chave, dia from outros) t
          where chave is not null and dia >= $1::date and dia <= $2::date
       ),
       marcados as (
         select chave, dia, case when lag(dia) over (partition by chave order by dia) >= dia - 2 then 0 else 1 end as nova from dias
       ),
       por as (select chave, max(dia) as ultima, sum(nova)::int as visitas from marcados group by chave),
       gravado as (select chave, sum(valor)::float8 as gravado from ev where valor is not null group by chave),
       sv as (
         select chave, jsonb_object_agg(servico, n) as servicos
           from (select chave, servico, count(*)::int as n from ev where valor is null and servico is not null group by 1, 2) s
          group by chave
       ),
       cartao as (
         select cv.chave, sum(cvv.valor)::float8 as cartao
           from conv cv join sintonia.cartao_valores cvv on cvv.conversa_id = cv.id
          where cv.etapa in ('compareceu', 'manutencao') and cvv.atualizado_em >= $1::date
          group by cv.chave
       ),
       ult as (select distinct on (chave) chave, id, nome, telefone, unidade from conv order by chave, atualizada_em desc, id)
       select p.chave, to_char(p.ultima, 'YYYY-MM-DD') as ultima, p.visitas,
              u.id::text as conversa_id, coalesce(nullif(ct.nome, ''), u.nome) as nome,
              coalesce(u.telefone, ct.telefone, case when p.chave !~ '^c:' then p.chave end) as telefone, u.unidade,
              coalesce(g.gravado, 0)::float8 as gravado, sv.servicos, coalesce(ca.cartao, 0)::float8 as cartao
         from por p
         left join ult u on u.chave = p.chave
         left join lateral (select k.nome, k.telefone from sintonia.contatos k
                             where k.empresa_id = $4 and k.telefone_chave = p.chave
                             order by (nullif(k.nome, '') is not null) desc, k.atualizado_em desc limit 1) ct on true
         left join gravado g on g.chave = p.chave
         left join sv on sv.chave = p.chave
         left join cartao ca on ca.chave = p.chave
        /* contato-equipe: quem é da equipe não é cliente (nem pela base do Trinks) */
        where not exists (select 1 from sintonia.conversas ce where ce.empresa_id = $4 and ce.equipe_em is not null and ce.telefone_chave = p.chave)`,
      p,
    );
    return rows.map((r) => ({
      chave: r.chave,
      nome: r.nome,
      telefone: r.telefone,
      conversaId: r.conversa_id,
      unidade: r.unidade,
      ultima: r.ultima,
      visitas: r.visitas,
      valorGravado: Number(r.gravado) || 0,
      servicos: r.servicos ?? {},
      valorCartao: Number(r.cartao) || 0,
    }));
  }

  async aniversariantes(escopo: EscopoVisao, dias: string[]): Promise<{ itens: Aniversariante[]; comData: number }> {
    const p: unknown[] = [escopo.empresaId, dias];
    const w = sqlEscopo(escopo, 'c', p);
    if (escopo.unidades && !escopo.donaOuSemDona) p.push(escopo.unidades);
    const pu = p.length;
    // Vê a empresa toda: todas as fichas. Vê unidades: quem conversa nelas ou está na base do Trinks delas.
    // Vê só as próprias conversas: só quem conversa com ela.
    const semConversa = !escopo.unidades && !escopo.donaOuSemDona
      ? 'true'
      : escopo.donaOuSemDona
        ? 'false'
        : `exists (select 1 from sintonia.trinks_clientes tc where tc.empresa_id = $1 and tc.telefone is not null
                    and sintonia.telefone_chave(tc.telefone) = k.telefone_chave and tc.unidade = any($${pu}::text[]))`;
    const [lista, total] = await Promise.all([
      this.pool.query<{ telefone: string; nome: string | null; nascimento: string; conversa_id: string | null; unidade: string | null }>(
        `select k.telefone, coalesce(nullif(k.nome, ''), u.nome) as nome, to_char(k.nascimento, 'YYYY-MM-DD') as nascimento,
                u.id::text as conversa_id, u.unidade
           from sintonia.contatos k
           left join lateral (select c.id, c.nome, c.unidade from sintonia.conversas c
                               where c.telefone_chave = k.telefone_chave and k.telefone_chave is not null and ${w}
                               order by c.atualizada_em desc, c.id limit 1) u on true
          where k.empresa_id = $1 and k.nascimento is not null and to_char(k.nascimento, 'MM-DD') = any($2::text[])
            and (u.id is not null or ${semConversa})
            and not exists (select 1 from sintonia.conversas ce where ce.empresa_id = $1 and ce.equipe_em is not null and ce.telefone_chave = k.telefone_chave) /* contato-equipe */
          order by to_char(k.nascimento, 'MM-DD'), coalesce(nullif(k.nome, ''), u.nome) nulls last
          limit 3000`,
        p,
      ),
      this.pool.query<{ n: number }>('select count(*)::int as n from sintonia.contatos where empresa_id = $1 and nascimento is not null', [escopo.empresaId]),
    ]);
    return {
      itens: lista.rows.map((r) => ({ telefone: r.telefone, nome: r.nome, nascimento: r.nascimento, conversaId: r.conversa_id, unidade: r.unidade })),
      comData: total.rows[0]?.n ?? 0,
    };
  }
}

/** Sem banco (uso local e testes): só agendamentos e "compareceu" das conversas; sem base do Trinks nem fichas. */
export class FonteRfvMemoria implements FonteRfv {
  constructor(private readonly repo: Repositorio) {}

  async linhas(escopo: EscopoVisao, desde: string, hoje: string): Promise<LinhaBrutaRfv[]> {
    const conversas = (await this.repo.listarConversas()).filter((c) => noEscopo(escopo, c));
    const porId = new Map(conversas.map((c) => [c.id, c]));
    const eventos = await this.repo.eventosEntre(new Date(Date.parse(desde) - 180 * 86_400_000), new Date(Date.parse(hoje) + 2 * 86_400_000));
    const dias = new Map<string, Set<string>>();
    const linha = new Map<string, LinhaBrutaRfv>();
    for (const e of eventos) {
      const c = e.conversaId ? porId.get(e.conversaId) : undefined;
      if (!c) continue;
      const ag = TIPOS_AG.includes(e.tipo);
      if (!ag && !(e.tipo === 'etapa_mudou' && e.dados?.para === 'compareceu')) continue;
      const inicio = ag && typeof e.dados?.inicio === 'string' ? new Date(e.dados.inicio) : e.em;
      const dia = dataISO(Number.isNaN(inicio.getTime()) ? e.em : inicio);
      if (dia < desde || dia > hoje) continue;
      const chave = c.telefone || `c:${c.id}`;
      if (!dias.has(chave)) dias.set(chave, new Set());
      dias.get(chave)!.add(dia);
      const l = linha.get(chave) ?? { chave, nome: c.nome ?? null, telefone: c.telefone, conversaId: c.id, unidade: c.unidade, ultima: dia, visitas: 0, valorGravado: 0, servicos: {}, valorCartao: 0 };
      linha.set(chave, l);
      if (ag) {
        const valor = typeof e.dados?.valor === 'number' && e.dados.valor >= 0 ? e.dados.valor : null;
        const servico = typeof e.dados?.servico === 'string' && e.dados.servico.trim() ? e.dados.servico.trim() : null;
        if (valor !== null) l.valorGravado += valor;
        else if (servico) l.servicos[servico] = (l.servicos[servico] ?? 0) + 1;
      }
    }
    for (const [chave, l] of linha) {
      const ds = [...dias.get(chave)!].sort();
      let visitas = 0;
      let antes = -Infinity;
      for (const d of ds) {
        const t = Date.parse(d);
        if (t - antes > 2 * 86_400_000) visitas++;
        antes = t;
      }
      l.visitas = visitas;
      l.ultima = ds.at(-1)!;
    }
    return [...linha.values()];
  }

  async aniversariantes(): Promise<{ itens: Aniversariante[]; comData: number }> {
    return { itens: [], comData: 0 };
  }
}
