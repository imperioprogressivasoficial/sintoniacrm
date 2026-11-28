import type { FastifyInstance } from 'fastify';
import { pode } from '../auth/permissoes.js';
import { ErroReorganizar, type Reorganizar } from './reorganizar.js';

/**
 * reorganizar-funil: Pipeline › ⋯ › Reorganizar com a IA (só a gestão que mexe nos funis: "funis_editar").
 * - GET  /api/funis/reorganizar: o último resumo (só contagens) e se está rodando agora.
 * - POST /api/funis/reorganizar: roda de novo, em segundo plano (em silêncio: nada dispara para as clientes).
 */
export function registrarReorganizar(app: FastifyInstance, o: { reorganizar: Reorganizar }): void {
  const negar = 'Só a gestão reorganiza o pipeline.';
  app.get('/api/funis/reorganizar', async (req, reply) => {
    if (req.usuario && !pode(req, 'funis_editar')) return reply.code(403).send({ erro: negar });
    const u = await o.reorganizar.ultima();
    return { ultima: u ? { chave: u.chave, rodadaEm: u.rodadaEm, resumo: u.resumo } : null, rodando: Boolean(u?.rodandoAgora) };
  });
  app.post('/api/funis/reorganizar', async (req, reply) => {
    if (req.usuario && !pode(req, 'funis_editar')) return reply.code(403).send({ erro: negar });
    try {
      const resumo = await o.reorganizar.rodarDeNovo(req.usuario?.nome ?? 'teste');
      return reply.code(202).send({ ok: true, resumo });
    } catch (e) {
      if (e instanceof ErroReorganizar) return reply.code(e.statusCode).send({ erro: e.message });
      throw e;
    }
  });
}
