import { timingSafeEqual } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { lerAvisoTrinks, type MetaMesAgenda } from './meta-mes.js';

/**
 * meta-trinks (dono 01/12): entrada do aviso (webhook) do Trinks: POST /webhooks/trinks/<token>.
 * O endereço (com o token, gerado pela Sintonia e guardado no banco) aparece em Mais › Conexões › Agenda para colar no
 * Trinks. Aceita agendamento cadastrado, alterado, cancelado e fechamento de conta, em qualquer formato parecido
 * (lerAvisoTrinks), e soma na meta do mês. O mesmo aviso repetido não conta duas vezes (o id do Trinks é a chave).
 * O log só leva o nome do evento, contagens e os nomes dos campos do corpo (nunca valores: nada de dado da cliente).
 */
export interface OpcoesAvisoTrinks {
  /** Token em vigor (Conexões). Vazio = recusa tudo. */
  token: () => string | undefined;
  meta: () => MetaMesAgenda | null;
  log?: (msg: string, detalhe?: string) => void;
}

function mesmoToken(a: string, b: string): boolean {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

/** Os nomes dos campos do corpo (até 2 níveis), sem os valores: ajuda a conferir o formato que o Trinks manda. */
function formato(corpo: unknown): string {
  if (Array.isArray(corpo)) return `lista de ${corpo.length}${corpo[0] ? `: ${formato(corpo[0])}` : ''}`;
  if (!corpo || typeof corpo !== 'object') return typeof corpo;
  return Object.entries(corpo as Record<string, unknown>)
    .slice(0, 25)
    .map(([k, v]) => (v && typeof v === 'object' && !Array.isArray(v) ? `${k}{${Object.keys(v).slice(0, 15).join(',')}}` : Array.isArray(v) ? `${k}[${v.length}]` : k))
    .join(', ');
}

export function registrarAvisoTrinks(app: FastifyInstance, o: OpcoesAvisoTrinks): void {
  const confere = (token: string) => {
    const esperado = o.token();
    return Boolean(esperado && token && mesmoToken(token, esperado));
  };
  // Alguns sistemas testam o endereço com GET antes de mandar.
  app.get('/webhooks/trinks/:token', async (req, reply) => {
    if (!confere((req.params as { token: string }).token)) return reply.code(401).send({ erro: 'Endereço inválido' });
    return { ok: true };
  });
  app.post('/webhooks/trinks/:token', async (req, reply) => {
    if (!confere((req.params as { token: string }).token)) return reply.code(401).send({ erro: 'Endereço inválido' });
    const aviso = lerAvisoTrinks(req.body, req.headers as Record<string, unknown>);
    const meta = o.meta();
    let r: { unidade: string | null; agendamentos: number; contam: number } = { unidade: null, agendamentos: aviso.agendamentos.length, contam: 0 };
    try {
      if (meta) r = await meta.receberAviso(aviso);
    } catch (e) {
      o.log?.('Aviso do Trinks: falha ao guardar', String((e as Error)?.message ?? e).slice(0, 200));
    }
    o.log?.(
      `Aviso do Trinks: ${aviso.tipo}${aviso.evento ? ` (${aviso.evento.slice(0, 60)})` : ''}`,
      `${r.agendamentos} agendamento(s), ${r.contam} contam no mês, unidade ${r.unidade ?? 'não reconhecida'}; campos: ${formato(req.body)}`,
    );
    return { ok: true, agendamentos: r.agendamentos, contam: r.contam };
  });
}
