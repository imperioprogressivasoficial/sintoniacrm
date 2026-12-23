import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { ehGestor, podeVer } from '../auth/acesso.js';
import type { Conversa } from '../domain.js';
import type { Repositorio } from '../store/repositorio.js';
import type { HistoricoConversa } from './historico.js';

/**
 * historico-conversa: rotas.
 * GET /api/historico-conversa          → { config, podeEditar }
 * PUT /api/historico-conversa          { ligado?, etapas?, ligacoes?, responsavel? } (só a gestão)
 * GET /api/conversas/:id/historico     → { ligado, itens: [{ id, tipo, em, texto }] } (quem vê a conversa)
 */
export interface OpcoesRotasHistorico {
  historico: HistoricoConversa;
  repo: Pick<Repositorio, 'buscarConversa'>;
  empresaId: string;
}

const ID = z.string().uuid();
const Config = z.object({ ligado: z.boolean().optional(), etapas: z.boolean().optional(), ligacoes: z.boolean().optional(), responsavel: z.boolean().optional() }).strict();

export function registrarHistoricoConversa(app: FastifyInstance, o: OpcoesRotasHistorico): void {
  const ve = (req: FastifyRequest, c: Conversa) => c.empresaId === o.empresaId && (!req.usuario || podeVer(req.usuario, c));

  app.get('/api/historico-conversa', async (req, reply) => {
    reply.header('cache-control', 'no-store');
    return { config: await o.historico.config(), podeEditar: !req.usuario || ehGestor(req.usuario) };
  });

  app.put('/api/historico-conversa', { bodyLimit: 2_000 }, async (req, reply) => {
    if (req.usuario && !ehGestor(req.usuario)) return reply.code(403).send({ erro: 'Só a gestão muda o histórico na conversa.' });
    const r = Config.safeParse(req.body ?? {});
    if (!r.success) return reply.code(400).send({ erro: 'Configuração inválida' });
    return { ok: true, config: await o.historico.salvarConfig(r.data, req.usuario?.nome ?? 'Equipe') };
  });

  app.get('/api/conversas/:id/historico', async (req, reply) => {
    reply.header('cache-control', 'no-store');
    const id = ID.safeParse((req.params as { id: string }).id);
    const c = id.success ? await o.repo.buscarConversa(id.data).catch(() => undefined) : undefined;
    // A de outra pessoa dá 404 (não revela que existe), como a própria conversa.
    if (!c || !ve(req, c)) return reply.code(404).send({ erro: 'Conversa não encontrada' });
    const r = await o.historico.daConversa(c);
    return { ligado: r.ligado, itens: r.itens.map((x) => ({ id: x.id, tipo: x.tipo, em: x.em.toISOString(), texto: x.texto })) };
  });
}
