import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { escopoDe } from '../auth/acesso.js';
import { pode } from '../auth/permissoes.js';
import type { Conversa } from '../domain.js';
import { zUnidade } from '../unidades.js';
import { buscarClienteAgenda, type BaseClientesAgenda } from './cliente-agenda.js';
import type { FonteAgenda } from './sistema.js';

/**
 * agendar-cliente: busca da cliente no passo "Para quem é?" do Agendar.
 * GET /api/conversas/:id/agenda-cliente?unidade=norte[&q=telefone ou nome][&outra=1][&api=0]
 * - sem q: procura pelo telefone e nome da conversa (e o vínculo já guardado);
 * - q: busca manual (telefone com ou sem 55/9/DDD, ou nome); outra=1: para outra pessoa (não usa os dados da conversa);
 * - api=0: só a base local (enquanto a atendente digita). A API do sistema só vai quando a base não achou.
 * Só quem vê a conversa (404 para quem não vê) e só nas unidades que a pessoa vê.
 */
const Busca = z.object({
  q: z.string().trim().max(80).optional(),
  outra: z.enum(['0', '1']).optional(),
  api: z.enum(['0', '1']).optional(),
});

export interface OpcoesRotasClienteAgenda {
  base: BaseClientesAgenda;
  fonte: () => FonteAgenda;
  conversaVisivel: (req: FastifyRequest) => Promise<Conversa>;
  empresaId: string;
  agora?: () => number;
}

export function registrarClienteAgenda(app: FastifyInstance, o: OpcoesRotasClienteAgenda): void {
  const Unidade = z.object({ unidade: zUnidade() });
  app.get('/api/conversas/:id/agenda-cliente', async (req, reply) => {
    if (req.usuario && !pode(req, 'crm_ver')) return reply.code(403).send({ erro: 'Você não vê os clientes.' });
    const conversa = await o.conversaVisivel(req);
    const { unidade } = Unidade.parse(req.query);
    const q = Busca.parse(req.query);
    const esc = escopoDe(req.usuario);
    if (esc.unidades && !esc.unidades.includes(unidade)) return reply.code(403).send({ erro: 'Você não agenda nesta unidade.' });
    const empresaId = conversa.empresaId || o.empresaId;
    if (esc.empresaId && esc.empresaId !== empresaId) return reply.code(404).send({ erro: 'Conversa não encontrada' });
    return buscarClienteAgenda(
      { fonte: o.fonte(), base: o.base, ...(o.agora ? { agora: o.agora } : {}) },
      { empresaId, unidade, conversa, ...(q.q ? { termo: q.q } : {}), outra: q.outra === '1', api: q.api !== '0' },
    );
  });
}
