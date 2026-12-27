import type pg from 'pg';
import type { Evento, Repositorio } from '../store/repositorio.js';
import type { RepositorioMemoria } from '../store/repositorio.js';
import { SEM_UNIDADE } from '../unidades.js';

/**
 * unidade-cliente (dono 29/11): reclassificação das conversas que já existiam, uma vez só em produção.
 *
 * Antes, o chip era "do Salvador Norte" e quase toda conversa nascia lá (a Andreza, do Sumaré, não via os leads).
 * Agora a unidade segue a cliente: cada conversa passa para a unidade do agendamento mais recente dela (eventos
 * agendamento_ia/agendamento_equipe com unidade, confirmações da agenda ou a etapa "Agendado <unidade>"); a que não
 * tem agendamento fica "Sem unidade" (todas as unidades veem). Grupo não é conversa (tabela própria): não entra.
 * Instagram/Messenger (contas amarradas a uma unidade), WhatsApp de teste e conversas juntadas também ficam como estão.
 *
 * Seguro: nunca cria duas conversas da mesma cliente na mesma unidade (a chave do banco); quando o lugar já está
 * ocupado, a conversa fica onde está e entra na contagem de "conflitos". O log mostra só contagens (nada de cliente).
 */

export const ROTINA_RECLASSIFICAR = 'unidade-cliente-reclassificar';

export interface ConversaParaReclassificar {
  id: string;
  empresaId: string;
  telefone: string;
  canalId: string;
  unidade: string;
  atualizadaEm: Date;
  juntada: boolean;
}

/** Um sinal de agendamento: a conversa marcou horário nesta unidade em `em`. */
export interface FonteAgendamento {
  conversaId: string;
  unidade: string;
  em: Date;
}

export interface ResultadoReclassificacao {
  analisadas: number;
  /** Já estavam na unidade certa. */
  iguais: number;
  /** Mudaram para a unidade do agendamento, por unidade. */
  paraUnidade: Record<string, number>;
  /** Passaram para "Sem unidade" (sem agendamento). */
  semUnidade: number;
  /** Não mudaram porque a cliente já tem outra conversa no destino. */
  conflitos: number;
}

export interface Mudanca {
  id: string;
  de: string;
  para: string;
}

/** Entra na reclassificação? (WhatsApp de cliente: não Instagram/Messenger, não teste, não juntada) */
const entra = (c: ConversaParaReclassificar) => !c.juntada && /^\d+$/.test(c.telefone) && !c.canalId.startsWith('teste-') && !c.canalId.startsWith('ig-') && !c.canalId.startsWith('fb-');

/**
 * A decisão (pura, a mesma para o banco e a memória). `conversas` = todas da empresa (as que não entram também
 * ocupam lugar). `unidades` = ids do cadastro (agendamento numa unidade que não existe mais é ignorado).
 */
export function decidirReclassificacao(conversas: ConversaParaReclassificar[], fontes: FonteAgendamento[], unidades: ReadonlySet<string>): { mudancas: Mudanca[]; resultado: ResultadoReclassificacao } {
  const ultima = new Map<string, FonteAgendamento>();
  for (const f of fontes) {
    if (!f.unidade || !unidades.has(f.unidade)) continue;
    const ja = ultima.get(f.conversaId);
    if (!ja || f.em.getTime() > ja.em.getTime()) ultima.set(f.conversaId, f);
  }
  const chave = (empresa: string, unidade: string, telefone: string) => `${empresa}|${unidade}|${telefone}`;
  const ocupado = new Map<string, string>();
  for (const c of conversas) ocupado.set(chave(c.empresaId, c.unidade, c.telefone), c.id);
  const resultado: ResultadoReclassificacao = { analisadas: 0, iguais: 0, paraUnidade: {}, semUnidade: 0, conflitos: 0 };
  const mudancas: Mudanca[] = [];
  // A mais recente primeiro: se duas conversas da mesma cliente querem o mesmo lugar, fica a mais nova.
  const ordem = conversas.filter(entra).sort((a, b) => b.atualizadaEm.getTime() - a.atualizadaEm.getTime() || (a.id < b.id ? -1 : 1));
  for (const c of ordem) {
    resultado.analisadas++;
    const para = ultima.get(c.id)?.unidade ?? SEM_UNIDADE;
    if (para === c.unidade) {
      resultado.iguais++;
      continue;
    }
    const k = chave(c.empresaId, para, c.telefone);
    if (ocupado.has(k)) {
      resultado.conflitos++;
      continue;
    }
    // O lugar de origem continua ocupado nesta passada (troca de lugar entre duas conversas não acontece).
    ocupado.set(k, c.id);
    mudancas.push({ id: c.id, de: c.unidade, para });
    if (para) resultado.paraUnidade[para] = (resultado.paraUnidade[para] ?? 0) + 1;
    else resultado.semUnidade++;
  }
  return { mudancas, resultado };
}

/** Texto do log (só contagens). */
export function textoResultado(r: ResultadoReclassificacao): string {
  const por = Object.entries(r.paraUnidade).map(([u, n]) => `${u}: ${n}`).join(', ') || 'nenhuma';
  return `Unidade das conversas reclassificada: ${r.analisadas} analisadas, ${r.iguais} já certas, para a unidade do agendamento (${por}), ${r.semUnidade} sem unidade, ${r.conflitos} conflito(s).`;
}

const eventoDa = (m: Mudanca, em: Date): Evento => ({ tipo: 'unidade_mudou', conversaId: m.id, unidade: m.para, em, dados: { de: m.de, para: m.para, motivo: 'reclassificacao', porNome: 'Sintonia', porId: null } });

// ---------------------------------------------------------------- Postgres

/**
 * Roda uma vez (marca em sintonia.rotinas_unicas). Se cair no meio, roda de novo no próximo início: o que já mudou
 * fica como está (a decisão é refeita sobre o banco atual). Devolve undefined se já tinha rodado.
 */
export async function reclassificarUnidadesPostgres(pool: pg.Pool, empresaId: string, o: { agora?: () => Date; log?: (msg: string) => void } = {}): Promise<ResultadoReclassificacao | undefined> {
  const agora = o.agora ?? (() => new Date());
  const ja = await pool.query('select 1 from sintonia.rotinas_unicas where nome = $1', [ROTINA_RECLASSIFICAR]);
  if (ja.rowCount) return undefined;
  const trava = await pool.connect();
  try {
    // Dois processos subindo juntos: só um reclassifica.
    const { rows: t } = await trava.query<{ ok: boolean }>('select pg_try_advisory_lock(727793) as ok');
    if (!t[0]?.ok) return undefined;
    try {
      const de_novo = await trava.query('select 1 from sintonia.rotinas_unicas where nome = $1', [ROTINA_RECLASSIFICAR]);
      if (de_novo.rowCount) return undefined;
      const { rows: cs } = await trava.query<{ id: string; telefone: string; canal_id: string; unidade: string; atualizada_em: Date; juntada: boolean }>(
        `select id::text, telefone, canal_id, unidade, atualizada_em, (juntada_em is not null) as juntada from sintonia.conversas where empresa_id = $1`,
        [empresaId],
      );
      const { rows: fs } = await trava.query<{ conversa_id: string; unidade: string; em: Date }>(
        `select e.conversa_id::text as conversa_id, coalesce(nullif(e.dados->>'unidade', ''), e.unidade) as unidade, e.em
           from sintonia.eventos e join sintonia.conversas c on c.id = e.conversa_id and c.empresa_id = $1
          where e.tipo in ('agendamento_ia', 'agendamento_equipe')
         union all
         select a.conversa_id::text, a.unidade, a.criado_em from sintonia.agenda_confirmacoes a where a.empresa_id = $1
         union all
         select ct.conversa_id::text, t.unidade, ct.marcada_em
           from sintonia.conversa_tags ct join sintonia.tags t on t.id = ct.tag_id
          where t.empresa_id = $1 and t.chave_sistema = 'agendada' and t.unidade is not null`,
        [empresaId],
      );
      const { rows: us } = await trava.query<{ id: string }>('select id from sintonia.unidades where empresa_id = $1', [empresaId]);
      const { mudancas, resultado } = decidirReclassificacao(
        cs.map((r) => ({ id: r.id, empresaId, telefone: r.telefone, canalId: r.canal_id, unidade: r.unidade, atualizadaEm: r.atualizada_em, juntada: r.juntada })),
        fs.filter((r) => r.unidade).map((r) => ({ conversaId: r.conversa_id, unidade: r.unidade, em: r.em })),
        new Set(us.map((r) => r.id)),
      );
      const em = agora();
      for (const m of mudancas) {
        try {
          // Só muda se ninguém mexeu nela no meio (a equipe ou a IA podem ter trocado a unidade).
          const r = await trava.query('update sintonia.conversas set unidade = $2 where id = $1 and unidade = $3', [m.id, m.para, m.de]);
          if (!r.rowCount) continue;
          const e = eventoDa(m, em);
          await trava.query('insert into sintonia.eventos (conversa_id, unidade, tipo, dados, em) values ($1, $2, $3, $4, $5)', [e.conversaId, e.unidade, e.tipo, JSON.stringify(e.dados), e.em]);
        } catch (x) {
          if ((x as { code?: string }).code !== '23505') throw x;
          resultado.conflitos++;
          if (m.para) resultado.paraUnidade[m.para] = Math.max(0, (resultado.paraUnidade[m.para] ?? 1) - 1);
          else resultado.semUnidade = Math.max(0, resultado.semUnidade - 1);
        }
      }
      await trava.query('insert into sintonia.rotinas_unicas (nome, feita_em, resultado) values ($1, $2, $3) on conflict (nome) do nothing', [ROTINA_RECLASSIFICAR, em, JSON.stringify(resultado)]);
      o.log?.(textoResultado(resultado));
      return resultado;
    } finally {
      await trava.query('select pg_advisory_unlock(727793)').catch(() => undefined);
    }
  } finally {
    trava.release();
  }
}

// ---------------------------------------------------------------- memória (testes e uso local)

/** A mesma rotina sobre o RepositorioMemoria. `extras` = confirmações e etapas "Agendado" (a memória não as guarda no repositório). */
export async function reclassificarUnidadesMemoria(
  repo: RepositorioMemoria & Pick<Repositorio, 'registrarEvento'>,
  empresaId: string,
  unidades: Iterable<string>,
  o: { extras?: FonteAgendamento[]; agora?: () => Date; log?: (msg: string) => void } = {},
): Promise<ResultadoReclassificacao> {
  const agora = o.agora ?? (() => new Date());
  const conversas = (await repo.listarConversas({ empresaId, incluirArquivadas: true })).filter((c) => c.empresaId === empresaId);
  const eventos = await repo.eventosEntre(new Date(0), new Date(8.64e15));
  const fontes: FonteAgendamento[] = [
    ...eventos
      .filter((e) => (e.tipo === 'agendamento_ia' || e.tipo === 'agendamento_equipe') && e.conversaId)
      .map((e) => ({ conversaId: e.conversaId!, unidade: (typeof e.dados?.unidade === 'string' && e.dados.unidade) || e.unidade || '', em: e.em })),
    ...(o.extras ?? []),
  ];
  const { mudancas, resultado } = decidirReclassificacao(
    conversas.map((c) => ({ id: c.id, empresaId: c.empresaId, telefone: c.telefone, canalId: c.canalId, unidade: c.unidade, atualizadaEm: c.atualizadaEm, juntada: Boolean(c.juntadaEm) })),
    fontes,
    new Set(unidades),
  );
  const em = agora();
  for (const m of mudancas) {
    if ((await repo.mudarUnidadeConversa(m.id, m.para)) !== 'ok') {
      resultado.conflitos++;
      continue;
    }
    await repo.registrarEvento(eventoDa(m, em));
  }
  o.log?.(textoResultado(resultado));
  return resultado;
}
