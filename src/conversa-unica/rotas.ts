import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { ehGestor, podeVer } from '../auth/acesso.js';
import type { Conversa } from '../domain.js';
import type { Repositorio } from '../store/repositorio.js';
import { ErroConversaUnica, type ConversaUnica } from './conversa-unica.js';

/**
 * conversa-unica: rotas.
 * GET  /api/conversa-unica                         → { config, podeEditar }
 * PUT  /api/conversa-unica                         { entreUnidades?, sugerirJuntar?, avisarTroca? } (só a gestão)
 * GET  /api/conversas/:id/canais                   → { opcoes, sugerido, aviso?, juntadas }
 * POST /api/conversas/:id/responder-por            { canalId, endereco? } | { padrao: true }
 * GET  /api/conversas/:id/juntar/procurar?q=       → { conversas }
 * POST /api/conversas/:id/juntar                   { outraId } → { principalId, juntadaId, registroId }
 * POST /api/conversas/:id/separar                  { juntadaId }
 * POST /api/conversas/:id/sugestao-juntar/recusar  "Não é ela"
 */

export interface OpcoesRotasConversaUnica {
  conversaUnica: ConversaUnica;
  repo: Pick<Repositorio, 'buscarConversa'>;
}

const ID = z.string().uuid();
const Config = z.object({ entreUnidades: z.boolean().optional(), sugerirJuntar: z.boolean().optional(), avisarTroca: z.boolean().optional() }).strict();
const ResponderPor = z.union([
  z.object({ padrao: z.literal(true) }),
  z.object({ canalId: z.string().min(1).max(120), endereco: z.string().min(1).max(120).optional() }),
]);

export function registrarConversaUnica(app: FastifyInstance, o: OpcoesRotasConversaUnica): void {
  const cu = o.conversaUnica;
  const ve = (req: FastifyRequest) => (c: Conversa) => !req.usuario || podeVer(req.usuario, c);
  const quem = (req: FastifyRequest) => ({ nome: req.usuario?.nome ?? 'Equipe', ...(req.usuario?.id ? { id: req.usuario.id } : {}) });
  /** Conversa que a pessoa vê (a juntada também abre: as rotas devolvem a principal). */
  async function conversa(req: FastifyRequest): Promise<Conversa> {
    const id = ID.safeParse((req.params as { id: string }).id);
    const c = id.success ? await o.repo.buscarConversa(id.data).catch(() => undefined) : undefined;
    if (!c || !ve(req)(c)) throw new ErroConversaUnica('Conversa não encontrada', 404);
    return c;
  }
  const erro = (reply: FastifyReply, e: unknown) => {
    if (e instanceof ErroConversaUnica) return reply.code(e.statusCode).send({ erro: e.message });
    throw e;
  };

  app.get('/api/conversa-unica', async (req, reply) => {
    reply.header('cache-control', 'no-store');
    return { config: await cu.config(), podeEditar: !req.usuario || ehGestor(req.usuario) };
  });

  app.put('/api/conversa-unica', { bodyLimit: 4_000 }, async (req, reply) => {
    if (req.usuario && !ehGestor(req.usuario)) return reply.code(403).send({ erro: 'Só a gestão muda a conversa única.' });
    const r = Config.safeParse(req.body ?? {});
    if (!r.success) return reply.code(400).send({ erro: 'Configuração inválida' });
    return { ok: true, config: await cu.salvarConfig(r.data, quem(req).nome) };
  });

  app.get('/api/conversas/:id/canais', async (req, reply) => {
    try {
      const c = await conversa(req);
      reply.header('cache-control', 'no-store');
      const [resp, juntadas] = await Promise.all([cu.opcoesResposta(c), cu.juntadas(c.id)]);
      return { ...resp, juntadas, escolhido: c.responderPor ?? null };
    } catch (e) {
      return erro(reply, e);
    }
  });

  app.post('/api/conversas/:id/responder-por', async (req, reply) => {
    try {
      const b = ResponderPor.parse(req.body ?? {});
      const c = await conversa(req);
      const r = await cu.escolherResposta(c.id, 'padrao' in b ? null : { canalId: b.canalId, ...(b.endereco ? { endereco: b.endereco } : {}) });
      return { ok: true, responderPor: r?.responderPor ?? null };
    } catch (e) {
      return erro(reply, e);
    }
  });

  app.get('/api/conversas/:id/juntar/procurar', async (req, reply) => {
    try {
      const q = z.object({ q: z.string().max(80).default('') }).parse(req.query ?? {});
      const c = await conversa(req);
      reply.header('cache-control', 'no-store');
      return { conversas: await cu.procurar(c.id, q.q, ve(req)) };
    } catch (e) {
      return erro(reply, e);
    }
  });

  app.post('/api/conversas/:id/juntar', async (req, reply) => {
    try {
      const b = z.object({ outraId: ID }).parse(req.body ?? {});
      const c = await conversa(req);
      const outra = await o.repo.buscarConversa(b.outraId).catch(() => undefined);
      if (!outra || !ve(req)(outra)) throw new ErroConversaUnica('Conversa não encontrada', 404);
      return { ok: true, ...(await cu.juntar(c.id, outra.id, quem(req))) };
    } catch (e) {
      return erro(reply, e);
    }
  });

  app.post('/api/conversas/:id/separar', async (req, reply) => {
    try {
      const b = z.object({ juntadaId: ID }).parse(req.body ?? {});
      const c = await conversa(req);
      return { ok: true, ...(await cu.separar(c.id, b.juntadaId, quem(req))) };
    } catch (e) {
      return erro(reply, e);
    }
  });

  app.post('/api/conversas/:id/sugestao-juntar/recusar', async (req, reply) => {
    try {
      const c = await conversa(req);
      await cu.recusarSugestao(c.id);
      return { ok: true };
    } catch (e) {
      return erro(reply, e);
    }
  });
}
