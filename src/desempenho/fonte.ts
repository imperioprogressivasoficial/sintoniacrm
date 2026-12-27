import type pg from 'pg';
import { noEscopo, type EscopoVisao } from '../auth/acesso.js';
import type { Conversa } from '../domain.js';
import { sqlEscopo } from '../painel/escopo-sql.js';
import type { Repositorio } from '../store/repositorio.js';
import { DIA } from '../util/tempo.js';
import { NOVA_SESSAO_MS, PAUSA_MS, type AgD, type Autor, type AutorMsgs, type ConvD, type DadosDesempenho, type EvD, type PessoaD, type ResumoMensagens, type TurnoD } from './calculo.js';
import { dataISO } from '../util/tempo.js';

/**
 * De onde saem os dados do Desempenho. O Postgres filtra tudo no banco (período, unidade, escopo) e
 * (relatorios-banco) já resume as mensagens lá: contagens, mapa de calor, trechos de atividade de cada atendente e as
 * "vezes" da cliente com quem respondeu (janelas do SQL), em vez de mandar cada mensagem para a memória do servidor.
 * Os eventos vêm enxutos (só os que mudam números; os nomes da equipe vêm em pares id → nome) e as conversas, só as
 * citadas. A "1ª mensagem da cliente" de cada agendamento e o comparecimento saem de subconsultas indexadas.
 * A memória serve os testes e o uso local (as mesmas contas, em calculo.ts › resumirMensagens).
 */
export interface FonteDesempenho {
  /** `limiteMin`: com ele, o banco deixa de fora as "vezes" que não mudam nenhum número (respostas rápidas no meio da conversa). */
  carregar(inicio: Date, fim: Date, agora: Date, escopo: EscopoVisao, o?: { limiteMin?: number }): Promise<DadosDesempenho>;
  /** Conversas do escopo em que a última mensagem é da cliente (fila de agora). */
  esperando(escopo: EscopoVisao): Promise<ConvD[]>;
}

/** Eventos que o desempenho lê (agendamentos vêm à parte). */
export const TIPOS_EVENTO = ['ia_assumiu', 'etapa_mudou', 'lembrete_ligacao', 'ligacao', 'transferencia', 'equipe_respondeu'];
const TIPOS_AG = ['agendamento_ia', 'agendamento_equipe', 'agendamento_mensagem']; // dono 01/12: o "Agendamento confirmado" conta
const JANELA_PRIMEIRA = 30 * DIA;
const str = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : null);
const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : typeof v === 'string' && v.trim() && Number.isFinite(Number(v)) ? Number(v) : null);

function agDe(tipo: string, conversaId: string, em: Date, unidade: string, dados: Record<string, unknown> | null | undefined, compareceu: boolean, primeira: Date | null): AgD {
  const porIa = tipo === 'agendamento_ia';
  return {
    conversaId,
    em,
    porIa,
    atendenteId: porIa ? null : str(dados?.atendenteId),
    atendenteNome: porIa ? null : str(dados?.atendente),
    servico: str(dados?.servico),
    profissional: str(dados?.profissional),
    unidade,
    valor: num(dados?.valor),
    compareceu,
    primeiraClienteEm: primeira,
  };
}

const convD = (c: Conversa): ConvD => ({
  id: c.id,
  nome: c.nome ?? null,
  telefone: c.telefone,
  unidade: c.unidade,
  etapa: c.etapa,
  responsavelId: c.responsavelId ?? null,
  responsavelNome: c.responsavelNome ?? null,
  ultimaMensagemCliente: c.ultimaMensagemCliente ?? null,
  ultimaMensagemEquipe: c.ultimaMensagemEquipe ?? null,
  ultimaMensagemIa: c.ultimaMensagemIa ?? null,
});

export class FonteDesempenhoMemoria implements FonteDesempenho {
  constructor(private readonly repo: Repositorio) {}

  async carregar(inicio: Date, fim: Date, agora: Date, escopo: EscopoVisao): Promise<DadosDesempenho> {
    const conversas = new Map((await this.repo.listarConversas()).filter((c) => noEscopo(escopo, c)).map((c) => [c.id, convD(c)]));
    const desde = inicio.getTime() - NOVA_SESSAO_MS;
    const mensagens = [];
    const clientes = new Map<string, Date[]>();
    for (const id of conversas.keys()) {
      for (const m of await this.repo.mensagens(id, 1_000_000)) {
        if (m.autor === 'cliente') clientes.set(id, [...(clientes.get(id) ?? []), m.em]);
        if (m.em.getTime() >= desde && m.em.getTime() < fim.getTime()) mensagens.push({ conversaId: id, autor: m.autor as Autor, autorNome: m.autorNome ?? null, em: m.em });
      }
    }
    const todos = (await this.repo.eventosEntre(inicio, new Date(agora.getTime() + 1))).filter((e) => e.conversaId && conversas.has(e.conversaId));
    const eventos: EvD[] = todos.filter((e) => TIPOS_EVENTO.includes(e.tipo)).map((e) => ({ tipo: e.tipo, conversaId: e.conversaId!, em: e.em, dados: e.dados ?? null }));
    const agendamentos = todos
      .filter((e) => TIPOS_AG.includes(e.tipo) && e.em.getTime() < fim.getTime())
      .map((e) => {
        const c = conversas.get(e.conversaId!)!;
        const comp = c.etapa === 'compareceu' || todos.some((x) => x.conversaId === c.id && x.tipo === 'etapa_mudou' && x.dados?.para === 'compareceu' && x.em >= e.em);
        const primeira = (clientes.get(c.id) ?? []).filter((t) => t.getTime() <= e.em.getTime() && t.getTime() >= e.em.getTime() - JANELA_PRIMEIRA).sort((a, b) => a.getTime() - b.getTime())[0] ?? null;
        return agDe(e.tipo, c.id, e.em, e.unidade ?? c.unidade, e.dados, comp, primeira);
      });
    return { mensagens, eventos, agendamentos, conversas };
  }

  async esperando(escopo: EscopoVisao): Promise<ConvD[]> {
    return (await this.repo.listarConversas()).filter((c) => noEscopo(escopo, c)).map(convD);
  }
}

interface LinhaConv {
  id: string;
  nome: string | null;
  telefone: string;
  unidade: string;
  etapa: string;
  responsavel_id: string | null;
  responsavel_nome: string | null;
  ultima_mensagem_cliente: Date | null;
  ultima_mensagem_equipe: Date | null;
  ultima_mensagem_ia: Date | null;
}
const daLinha = (r: LinhaConv): ConvD => ({
  id: r.id,
  nome: r.nome,
  telefone: r.telefone,
  unidade: r.unidade,
  etapa: r.etapa,
  responsavelId: r.responsavel_id,
  responsavelNome: r.responsavel_nome,
  ultimaMensagemCliente: r.ultima_mensagem_cliente,
  ultimaMensagemEquipe: r.ultima_mensagem_equipe,
  ultimaMensagemIa: r.ultima_mensagem_ia,
});
const COLUNAS_CONV = `c.id::text as id, c.nome, c.telefone, c.unidade, c.etapa, c.responsavel_id::text as responsavel_id, c.responsavel_nome,
  c.ultima_mensagem_cliente, c.ultima_mensagem_equipe, c.ultima_mensagem_ia`;

export class FonteDesempenhoPostgres implements FonteDesempenho {
  constructor(private readonly pool: pg.Pool) {}

  async carregar(inicio: Date, fim: Date, agora: Date, escopo: EscopoVisao, o: { limiteMin?: number } = {}): Promise<DadosDesempenho> {
    const desde = new Date(inicio.getTime() - NOVA_SESSAO_MS);
    const ultimoDia = dataISO(new Date(Math.min(fim.getTime(), agora.getTime()) - 1));
    // Mensagens do período (com 12 h antes, só para saber se a cliente abriu um atendimento novo), no escopo.
    const msgs = (p: unknown[]) => {
      const onde = sqlEscopo(escopo, 'c', p);
      return `m as materialized (
        select m.id, m.conversa_id, m.autor, nullif(m.autor_nome, '') as autor_nome, m.em
          from sintonia.mensagens m join sintonia.conversas c on c.id = m.conversa_id
         where m.em >= $1 and m.em < $2 and m.autor <> 'sistema' and ${onde})`;
    };
    // Bahia = UTC−3 fixo (util/tempo.ts).
    const BAHIA = `((m.em at time zone 'UTC') - interval '3 hours')`;

    const pTot: unknown[] = [desde, fim, inicio];
    const qTot = this.pool.query<{ d: number | null; h: number | null; autor: string | null; n: number; conversas: number; com_ia: number; com_equipe: number }>(
      `with ${msgs(pTot)}, p as (select * from m where m.em >= $3)
       select extract(dow from ${BAHIA})::int as d, extract(hour from ${BAHIA})::int as h, m.autor, count(*)::int as n, null::int as conversas, null::int as com_ia, null::int as com_equipe
         from p m group by 1, 2, 3
       union all
       select null, null, null, 0, count(distinct conversa_id)::int, count(distinct conversa_id) filter (where autor = 'ia')::int,
              count(distinct conversa_id) filter (where autor = 'equipe')::int from p`,
      pTot,
    );

    const pAut: unknown[] = [desde, fim, inicio, PAUSA_MS / 1000, ultimoDia];
    const qAut = this.pool.query<{ nome: string; mensagens: number; conversas: string[]; segmentos: Array<{ ini: string; fim: string; n: number }>; horas: number[] | null }>(
      `with ${msgs(pAut)},
       e as (select m.conversa_id, m.autor_nome, m.em, to_char(${BAHIA}, 'YYYY-MM-DD') as dia from m
              where m.em >= $3 and m.autor = 'equipe' and m.autor_nome is not null),
       g as (select e.*, case when lag(e.em) over w is null or lag(e.dia) over w <> e.dia or e.em - lag(e.em) over w > make_interval(secs => $4) then 1 else 0 end as novo
               from e window w as (partition by e.autor_nome order by e.em)),
       s as (select g.*, sum(g.novo) over (partition by g.autor_nome order by g.em rows between unbounded preceding and current row) as seg from g),
       segs as (select autor_nome, seg, min(em) as ini, max(em) as fim, count(*)::int as n from s group by 1, 2),
       hs as (select autor_nome, extract(hour from (em at time zone 'UTC') - interval '3 hours')::int as h, count(*)::int as n from e where dia = $5 group by 1, 2)
       select x.autor_nome as nome, x.mensagens, x.conversas,
              (select jsonb_agg(jsonb_build_object('ini', segs.ini, 'fim', segs.fim, 'n', segs.n)) from segs where segs.autor_nome = x.autor_nome) as segmentos,
              (select array_agg(coalesce((select n from hs where hs.autor_nome = x.autor_nome and hs.h = hora), 0) order by hora)
                 from generate_series(0, 23) hora where exists (select 1 from hs where hs.autor_nome = x.autor_nome)) as horas
         from (select autor_nome, count(*)::int as mensagens, array_agg(distinct conversa_id::text) as conversas from e group by 1) x`,
      pAut,
    );

    // As "vezes" da cliente: a 1ª mensagem dela depois de uma resposta (ou a primeira de todas) e a resposta seguinte.
    // k = quantas respostas (equipe ou IA) vieram até a linha: a resposta k+1 encerra a vez das mensagens com k.
    const pTur: unknown[] = [desde, fim, inicio, NOVA_SESSAO_MS / 1000];
    const filtroTurno = o.limiteMin === undefined ? '' : (pTur.push(o.limiteMin * 60), `where v.abertura or r.em is null or (r.autor = 'equipe' and r.autor_nome is not null) or r.em - v.vez > make_interval(secs => $${pTur.length})`);
    const qTur = this.pool.query<{ conversa_id: string; vez: Date; abertura: boolean; resp: Date | null; autor: 'ia' | 'equipe' | null; autor_nome: string | null }>(
      `with ${msgs(pTur)},
       w as (select m.conversa_id, m.autor, m.autor_nome, m.em, lag(m.em) over p as ant_em, lag(m.autor) over p as ant_autor,
                    (count(*) filter (where m.autor <> 'cliente') over (p rows between unbounded preceding and current row))::int as k
               from m window p as (partition by m.conversa_id order by m.em, m.id)),
       v as (select conversa_id, k, em as vez, (ant_em is null or em - ant_em > make_interval(secs => $4)) as abertura from w
              where autor = 'cliente' and (ant_autor is null or ant_autor <> 'cliente') and em >= $3),
       r as (select conversa_id, k - 1 as k, em, case when autor = 'ia' then 'ia' else 'equipe' end as autor, autor_nome from w
              where autor <> 'cliente' and ant_autor = 'cliente')
       select v.conversa_id::text as conversa_id, v.vez, v.abertura, r.em as resp, r.autor, r.autor_nome
         from v left join r on r.conversa_id = v.conversa_id and r.k = v.k
         ${filtroTurno}
        order by v.conversa_id, v.vez`,
      pTur,
    );

    // Eventos: só os que mudam números (ligações, IA assumiu, lembretes, perdas); os nomes da equipe vêm em pares.
    const pe: unknown[] = [inicio, agora];
    const oe = sqlEscopo(escopo, 'c', pe);
    const qEv = this.pool.query<{ tipo: string; conversa_id: string; em: Date; dados: Record<string, unknown> | null }>(
      `select e.tipo, e.conversa_id::text as conversa_id, e.em, e.dados
         from sintonia.eventos e join sintonia.conversas c on c.id = e.conversa_id
        where e.em >= $1 and e.em <= $2 and ${oe}
          and (e.tipo in ('ligacao', 'ia_assumiu', 'lembrete_ligacao') or (e.tipo = 'etapa_mudou' and e.dados->>'para' = 'perdida'))
        order by e.em, e.id`,
      pe,
    );
    const pi: unknown[] = [inicio, agora, TIPOS_EVENTO];
    const oi = sqlEscopo(escopo, 'c', pi);
    const qIds = this.pool.query<{ id: string; nome: string }>(
      `select distinct x.id, x.nome from (
         select coalesce(nullif(btrim(e.dados->>'atendenteId'), ''), nullif(btrim(e.dados->>'porId'), '')) as id,
                coalesce(nullif(btrim(e.dados->>'atendente'), ''), nullif(btrim(e.dados->>'porNome'), '')) as nome
           from sintonia.eventos e join sintonia.conversas c on c.id = e.conversa_id
          where e.em >= $1 and e.em <= $2 and e.tipo = any($3::text[]) and ${oi}) x
        where x.id is not null and x.nome is not null`,
      pi,
    );
    // Donas das conversas do período (com mensagem, evento ou agendamento): também dão nome às atendentes.
    const pDon: unknown[] = [desde, fim, inicio, agora, TIPOS_EVENTO, TIPOS_AG];
    const qDonas = this.pool.query<{ id: string; nome: string }>(
      `with ${msgs(pDon)},
       ids as (select conversa_id from m
               union select e.conversa_id from sintonia.eventos e where e.em >= $3 and e.em <= $4 and e.tipo = any($5::text[]) and e.conversa_id is not null
               union select e.conversa_id from sintonia.eventos e where e.em >= $3 and e.em < $2 and e.tipo = any($6::text[]) and e.conversa_id is not null)
       select distinct c.responsavel_id::text as id, c.responsavel_nome as nome from sintonia.conversas c join ids on ids.conversa_id = c.id
        where c.responsavel_id is not null and nullif(c.responsavel_nome, '') is not null and ${sqlEscopo(escopo, 'c', pDon)}`,
      pDon,
    );
    const pa: unknown[] = [inicio, fim, TIPOS_AG, `${JANELA_PRIMEIRA / 1000} seconds`];
    const oa = sqlEscopo(escopo, 'c', pa);
    const qAg = this.pool.query<{ tipo: string; conversa_id: string; em: Date; unidade: string; dados: Record<string, unknown> | null; compareceu: boolean; primeira: Date | null }>(
      `select e.tipo, e.conversa_id::text as conversa_id, e.em, coalesce(e.unidade, c.unidade) as unidade, e.dados,
              (c.etapa = 'compareceu' or exists (select 1 from sintonia.eventos x where x.conversa_id = e.conversa_id and x.tipo = 'etapa_mudou'
                                                  and x.dados->>'para' = 'compareceu' and x.em >= e.em)) as compareceu,
              (select min(p.em) from sintonia.mensagens p where p.conversa_id = e.conversa_id and p.autor = 'cliente'
                  and p.em <= e.em and p.em >= e.em - $4::interval) as primeira
         from sintonia.eventos e join sintonia.conversas c on c.id = e.conversa_id
        where e.em >= $1 and e.em < $2 and e.tipo = any($3::text[]) and ${oa}
        order by e.em, e.id`,
      pa,
    );
    const [tot, aut, tur, e, ids, donas, a] = await Promise.all([qTot, qAut, qTur, qEv, qIds, qDonas, qAg]);

    const resumo: ResumoMensagens = { conversas: 0, conversasIa: 0, conversasEquipe: 0, cli: 0, eq: 0, ia: 0, calor: Array.from({ length: 7 }, () => Array(24).fill(0) as number[]), autores: [], turnos: [] };
    for (const x of tot.rows) {
      if (x.d === null || x.h === null) {
        resumo.conversas = x.conversas;
        resumo.conversasIa = x.com_ia;
        resumo.conversasEquipe = x.com_equipe;
        continue;
      }
      if (x.autor === 'cliente') resumo.cli += x.n;
      else if (x.autor === 'ia') resumo.ia += x.n;
      else resumo.eq += x.n;
      resumo.calor[x.d]![x.h]! += x.n;
    }
    resumo.autores = aut.rows.map((x): AutorMsgs => ({
      nome: x.nome,
      mensagens: x.mensagens,
      conversas: x.conversas,
      segmentos: (x.segmentos ?? []).map((g) => ({ ini: new Date(g.ini).getTime(), fim: new Date(g.fim).getTime(), n: g.n })),
      horas: x.horas,
    }));
    resumo.turnos = tur.rows.map((x): TurnoD => ({ conversaId: x.conversa_id, vez: x.vez, abertura: x.abertura, resp: x.resp, autor: x.resp ? x.autor : null, autorNome: x.resp ? x.autor_nome : null }));

    // Só as conversas citadas: eventos, agendamentos e as vezes que podem virar espera.
    const citadas = new Set<string>([...e.rows.map((r) => r.conversa_id), ...a.rows.map((r) => r.conversa_id)]);
    const limiteMs = (o.limiteMin ?? 0) * 60_000;
    for (const t of resumo.turnos) if ((t.resp ? t.resp.getTime() : agora.getTime()) - t.vez.getTime() > limiteMs) citadas.add(t.conversaId);
    const conversas = new Map<string, ConvD>();
    if (citadas.size) {
      const c = await this.pool.query<LinhaConv>(`select ${COLUNAS_CONV} from sintonia.conversas c where c.id = any($1::uuid[])`, [[...citadas]]);
      for (const r of c.rows) conversas.set(r.id, daLinha(r));
    }
    const identidades: PessoaD[] = [...donas.rows, ...ids.rows];
    return {
      mensagens: [],
      resumo,
      identidades,
      eventos: e.rows.map((r) => ({ tipo: r.tipo, conversaId: r.conversa_id, em: r.em, dados: r.dados })),
      agendamentos: a.rows.map((r) => agDe(r.tipo, r.conversa_id, r.em, r.unidade, r.dados, r.compareceu, r.primeira)),
      conversas,
    };
  }

  async esperando(escopo: EscopoVisao): Promise<ConvD[]> {
    const p: unknown[] = [];
    const onde = sqlEscopo(escopo, 'c', p);
    const r = await this.pool.query<LinhaConv>(
      `select ${COLUNAS_CONV} from sintonia.conversas c
        where c.ultima_mensagem_cliente is not null
          and c.ultima_mensagem_cliente > greatest(coalesce(c.ultima_mensagem_equipe, '-infinity'), coalesce(c.ultima_mensagem_ia, '-infinity'))
          and ${onde}
        order by c.ultima_mensagem_cliente limit 300`,
      p,
    );
    return r.rows.map(daLinha);
  }
}
