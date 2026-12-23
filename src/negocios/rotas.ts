import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { podeVer } from '../auth/acesso.js';
import { pode } from '../auth/permissoes.js';
import type { Conversa } from '../domain.js';
import { ErroPerda } from '../perdas/perdas.js';
import type { Repositorio } from '../store/repositorio.js';
import { ErroNegocio, type Negocios } from './negocios.js';

/**
 * varios-negocios: rotas dos negócios da conversa (faixa da conversa) e da regra do dono.
 * Quem vê a conversa vê os negócios dela; quem pode mexer no CRM ("crm_mover") abre, move e muda valor;
 * a regra (ligar/desligar, máximo de abertos, manutenção do pós-venda) é da gestão ("funis_editar").
 * Registradas depois de criarServidor: valem o login e o tratamento de erros de lá.
 */
export interface OpcoesRotasNegocios {
  negocios: Negocios;
  repo: Repositorio;
}

const proibido = (msg: string) => Object.assign(new Error(msg), { statusCode: 403 });
const Id = z.string().uuid();
const Nome = z.string().max(200);
const Valor = z.number().min(0).max(10_000_000).nullable();
const Novo = z.object({ nome: Nome, valor: Valor.optional(), funilId: Id.nullable().optional(), etapaId: Id.nullable().optional() });
const Alteracao = z.object({ nome: Nome.nullable().optional(), valor: Valor.optional() }).refine((v) => v.nome !== undefined || v.valor !== undefined, 'Informe o nome ou o valor.');
const Mover = z
  .object({ etapaId: Id.optional(), para: z.enum(['proxima', 'ganho', 'perdido']).optional(), perda: z.unknown().optional() })
  .refine((v) => Boolean(v.etapaId) !== Boolean(v.para), 'Informe a etapa ou para onde (próxima, ganho, perdido).');
const Config = z.object({
  ligado: z.boolean().optional(),
  maxAbertos: z.number().int().min(1).max(20).optional(),
  posVenda: z
    .object({
      ligado: z.boolean().optional(),
      nome: z.string().max(80).optional(),
      valor: Valor.optional(),
      funilId: Id.nullable().optional(),
      etapaId: Id.nullable().optional(),
    })
    .optional(),
});

export function registrarNegocios(app: FastifyInstance, o: OpcoesRotasNegocios): void {
  const { negocios } = o;
  const quem = (req: FastifyRequest) => ({ nome: req.usuario?.nome ?? 'teste', id: req.usuario?.id ?? null });
  const param = (req: FastifyRequest, nome: string) => (req.params as Record<string, string>)[nome]!;
  async function conversaVisivel(req: FastifyRequest): Promise<Conversa> {
    const id = param(req, 'id');
    const c = Id.safeParse(id).success ? await o.repo.buscarConversa(id).catch(() => undefined) : undefined;
    if (!c || c.empresaId !== negocios.empresaId || (req.usuario && !podeVer(req.usuario, c))) throw Object.assign(new Error('Conversa não encontrada'), { statusCode: 404 });
    return c;
  }
  const exigeCrm = (req: FastifyRequest) => {
    if (!pode(req, 'crm_mover')) throw proibido('Você não pode mudar o CRM. Fale com a gestão.');
  };
  /** Erros de regra viram resposta com a mensagem; o motivo de perda volta com a lista (a tela pergunta e manda de novo). */
  const responder = async (reply: FastifyReply, fn: () => Promise<unknown>) => {
    try {
      return await fn();
    } catch (e) {
      if (e instanceof ErroPerda) return reply.code(e.statusCode).send({ erro: e.message, ...e.extra });
      if (e instanceof ErroNegocio) return reply.code(e.statusCode).send({ erro: e.message });
      throw e;
    }
  };

  app.get('/api/negocios/config', async (req) => {
    if (!pode(req, 'funis_editar')) {
      const c = await negocios.config();
      return { ligado: c.ligado, maxAbertos: c.maxAbertos }; // a regra de fundo (pós-venda) é da gestão
    }
    return negocios.config();
  });
  app.put('/api/negocios/config', async (req, reply) => {
    if (!pode(req, 'funis_editar')) throw proibido('Só a gerência, a direção e a administração mudam esta regra.');
    const b = Config.parse(req.body);
    return responder(reply, () => negocios.salvarConfig(b, quem(req).nome));
  });

  app.get('/api/conversas/:id/negocios', async (req) => negocios.daConversa(await conversaVisivel(req)));

  app.post('/api/conversas/:id/negocios', async (req, reply) => {
    exigeCrm(req);
    const b = Novo.parse(req.body);
    const c = await conversaVisivel(req);
    return responder(reply, async () => reply.code(201).send(await negocios.criar(c, b, quem(req))));
  });

  app.patch('/api/conversas/:id/negocios/:negocioId', async (req, reply) => {
    exigeCrm(req);
    const b = Alteracao.parse(req.body);
    const c = await conversaVisivel(req);
    return responder(reply, () => negocios.alterar(c, Id.parse(param(req, 'negocioId')), b, quem(req)));
  });

  app.post('/api/conversas/:id/negocios/:negocioId/mover', async (req, reply) => {
    exigeCrm(req);
    const b = Mover.parse(req.body);
    const c = await conversaVisivel(req);
    return responder(reply, () => negocios.mover(c, Id.parse(param(req, 'negocioId')), { etapaId: b.etapaId ?? null, para: b.para ?? null }, quem(req), b.perda));
  });

  app.post('/api/conversas/:id/negocios/:negocioId/principal', async (req, reply) => {
    exigeCrm(req);
    const c = await conversaVisivel(req);
    return responder(reply, () => negocios.tornarPrincipal(c, Id.parse(param(req, 'negocioId')), quem(req)));
  });
}
