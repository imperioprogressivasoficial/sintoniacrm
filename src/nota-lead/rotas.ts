import type { FastifyInstance, FastifyRequest } from 'fastify';
import { ehGestor, podeVer } from '../auth/acesso.js';
import type { Repositorio } from '../store/repositorio.js';
import type { NotaLead } from './nota-lead.js';
import { CONFIG_NOTA_PADRAO, MODELOS_NOTA } from './tipos.js';

/**
 * nota-lead: rotas (registradas depois de criarServidor: valem o login e o tratamento de erros de lá).
 * - GET /api/nota-lead/config: o que liga/desliga (qualquer pessoa logada lê: a tela precisa saber onde mostrar).
 * - PATCH /api/nota-lead/config: só a gestão (gerência, direção, administração), validado com zod.
 * - POST /api/conversas/:id/proximo-passo/feito: quem vê a conversa marca o passo como feito (some da tela).
 */
export interface OpcoesRotasNota {
  nota: NotaLead;
  repo: Pick<Repositorio, 'buscarConversa'>;
}

const erro = (msg: string, statusCode: number) => Object.assign(new Error(msg), { statusCode });

export function registrarNotaLead(app: FastifyInstance, o: OpcoesRotasNota): void {
  const { nota } = o;
  const gestor = (req: FastifyRequest) => !req.usuario || ehGestor(req.usuario);
  const paraTela = async (req: FastifyRequest) => ({
    config: await nota.config(),
    padrao: CONFIG_NOTA_PADRAO,
    modelos: MODELOS_NOTA,
    iaLigada: nota.iaLigada(),
    podeEditar: gestor(req),
  });

  app.get('/api/nota-lead/config', async (req) => paraTela(req));

  app.patch('/api/nota-lead/config', async (req) => {
    if (!gestor(req)) throw erro('Só a gerência, a direção e a administração mudam a nota do lead.', 403);
    await nota.alterarConfig(req.body ?? {}, req.usuario?.nome ?? 'teste');
    return paraTela(req);
  });

  app.post('/api/conversas/:id/proximo-passo/feito', async (req) => {
    const id = (req.params as { id: string }).id;
    const c = await o.repo.buscarConversa(id).catch(() => undefined);
    if (!c || c.empresaId !== nota.empresaId || (req.usuario && !podeVer(req.usuario, c))) throw erro('Conversa não encontrada', 404);
    const n = await nota.feito(c.id, req.usuario?.nome ?? 'equipe');
    if (!n) throw erro('Esta conversa ainda não tem próximo passo.', 404);
    return { nota: n };
  });
}
