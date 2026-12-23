import type pg from 'pg';
import { noEscopo, type EscopoVisao } from '../auth/acesso.js';
import { esperandoResposta } from '../conversa/lista-filtrada.js';
import type { Repositorio } from '../store/repositorio.js';
import { sqlEscopo } from './escopo-sql.js';

/**
 * relatorios-banco: números "de agora" das conversas que a pessoa vê, contados no banco (todas, não só as que o
 * aparelho carregou): quantas esperam resposta (a cliente escreveu depois da última resposta da equipe e da IA)
 * e quantas estão em cada modo (Agente de IA, Sugestões, Minha resposta). Sem as juntadas e as arquivadas pela empresa.
 */
export interface AgoraConversas {
  esperando: number;
  modos: { ia: number; copiloto: number; humano: number };
}

export async function contarAgora(repo: Repositorio, escopo: EscopoVisao): Promise<AgoraConversas> {
  const pool = (repo as { pool?: pg.Pool }).pool;
  if (pool) {
    const p: unknown[] = [];
    const onde = sqlEscopo(escopo, 'c', p);
    const { rows } = await pool.query<{ esperando: number; ia: number; copiloto: number; humano: number }>(
      `select count(*) filter (where c.ultima_mensagem_cliente > greatest(coalesce(c.ultima_mensagem_equipe, '-infinity'), coalesce(c.ultima_mensagem_ia, '-infinity')))::int as esperando,
              count(*) filter (where c.modo = 'ia')::int as ia, count(*) filter (where c.modo = 'copiloto')::int as copiloto,
              count(*) filter (where c.modo = 'humano')::int as humano
         from sintonia.conversas c where c.juntada_em is null and ${onde}`,
      p,
    );
    const r = rows[0]!;
    return { esperando: r.esperando, modos: { ia: r.ia, copiloto: r.copiloto, humano: r.humano } };
  }
  const lista = (await repo.listarConversas({ escopo })).filter((c) => !c.juntadaEm && !c.arquivadaEm && noEscopo(escopo, c));
  return {
    esperando: lista.filter(esperandoResposta).length,
    modos: { ia: lista.filter((c) => c.modo === 'ia').length, copiloto: lista.filter((c) => c.modo === 'copiloto').length, humano: lista.filter((c) => c.modo === 'humano').length },
  };
}
