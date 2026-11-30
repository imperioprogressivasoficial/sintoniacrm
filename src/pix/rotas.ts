import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { ehGestor, podeVer } from '../auth/acesso.js';
import type { Conversa } from '../domain.js';
import { ErroPix, NOME_TIPO_CHAVE, TIPOS_CHAVE } from './brcode.js';
import { EntradaCobranca, EntradaConfig, MENSAGEM_PADRAO, PADRAO, paraTela, reais, VARIAVEIS_MENSAGEM, Valor, type ServicoPix } from './pix.js';

/**
 * pix-sinal: rotas.
 * GET  /api/conversas/:id/pix                       → { ligado, pronto, falta, recebedor, valores, sinalPadrao, cobrancas }
 * POST /api/conversas/:id/pix                       { valor, descricao } → manda o Pix para a cliente (201)
 * POST /api/conversas/:id/pix/:pixId/pago           "Marcar como pago" / "Confirmar pago" (comprovante)
 * POST /api/conversas/:id/pix/:pixId/cancelar
 * GET  /api/pix/config                              → { config, unidades, podeEditar, tipos, variaveis }
 * PUT  /api/pix/config                              (só a gestão)
 * POST /api/pix/previa                              { unidade?, valor?, descricao?, mensagem? } → { texto, codigo }
 * POST /webhook/pix/:provedor                       aviso de pagamento de um provedor (nenhum ligado ainda → 404)
 * Só quem vê a conversa cobra, marca pago ou cancela.
 */
export interface OpcoesRotasPix {
  pix: ServicoPix;
  empresaId: string;
  repo: { buscarConversa(id: string): Promise<Conversa | undefined> };
  /** Unidades da empresa (para a tela de configuração). */
  unidades: () => Array<{ id: string; nome: string }>;
  /** Anti-duplicidade da conversa (outra pessoa respondendo agora → 409). */
  conferirVez?: (conversaId: string, quem: NonNullable<FastifyRequest['usuario']>) => Promise<void>;
}

const ID = z.string().uuid();
const Previa = z.object({ unidade: z.string().max(60).optional(), valor: Valor.optional(), descricao: z.string().max(120).optional(), mensagem: z.string().max(1000).optional() }).strict();

export function registrarPix(app: FastifyInstance, o: OpcoesRotasPix): void {
  const quem = (req: FastifyRequest) => ({ nome: req.usuario?.nome ?? 'Equipe', id: req.usuario?.id ?? null });
  const erro = (reply: FastifyReply, e: unknown) => {
    if (e instanceof ErroPix) return reply.code(e.statusCode).send({ erro: e.message });
    if (e instanceof z.ZodError) return reply.code(400).send({ erro: e.issues[0]?.message || 'Dados inválidos.' });
    throw e;
  };
  async function conversa(req: FastifyRequest): Promise<Conversa> {
    const id = ID.safeParse((req.params as { id: string }).id);
    const c = id.success ? await o.repo.buscarConversa(id.data).catch(() => undefined) : undefined;
    if (!c || c.empresaId !== o.empresaId || (req.usuario && !podeVer(req.usuario, c))) throw new ErroPix('Conversa não encontrada', 404);
    return c;
  }
  async function cobrancaDa(req: FastifyRequest, c: Conversa) {
    const p = (req.params as { pixId: string }).pixId;
    const cob = ID.safeParse(p).success ? await o.pix.obter(p) : undefined;
    if (!cob || cob.conversaId !== c.id) throw new ErroPix('Pix não encontrado.', 404);
    return cob;
  }

  app.get('/api/conversas/:id/pix', async (req, reply) => {
    try {
      const c = await conversa(req);
      reply.header('cache-control', 'no-store');
      return await o.pix.daConversa(c);
    } catch (e) {
      return erro(reply, e);
    }
  });

  app.post('/api/conversas/:id/pix', { bodyLimit: 4_000 }, async (req, reply) => {
    try {
      const b = EntradaCobranca.parse(req.body ?? {});
      const c = await conversa(req);
      if (req.usuario && o.conferirVez) await o.conferirVez(c.id, req.usuario);
      const cob = await o.pix.cobrar(c, b, quem(req));
      return reply.code(201).send(paraTela(cob));
    } catch (e) {
      return erro(reply, e);
    }
  });

  app.post('/api/conversas/:id/pix/:pixId/pago', async (req, reply) => {
    try {
      const c = await conversa(req);
      const cob = await cobrancaDa(req, c);
      const como = cob.comprovante?.confere ? 'comprovante' : 'equipe';
      return paraTela(await o.pix.marcarPago(cob.id, quem(req), como));
    } catch (e) {
      return erro(reply, e);
    }
  });

  app.post('/api/conversas/:id/pix/:pixId/cancelar', async (req, reply) => {
    try {
      const c = await conversa(req);
      const cob = await cobrancaDa(req, c);
      return paraTela(await o.pix.cancelar(cob.id, quem(req)));
    } catch (e) {
      return erro(reply, e);
    }
  });

  app.get('/api/pix/config', async (req, reply) => {
    reply.header('cache-control', 'no-store');
    return {
      config: await o.pix.config(),
      podeEditar: !req.usuario || ehGestor(req.usuario),
      unidades: [{ id: PADRAO, nome: 'Toda a empresa (padrão)' }, ...o.unidades()],
      tipos: TIPOS_CHAVE.map((t) => ({ id: t, nome: NOME_TIPO_CHAVE[t] })),
      variaveis: VARIAVEIS_MENSAGEM,
      mensagemPadrao: MENSAGEM_PADRAO,
    };
  });

  app.put('/api/pix/config', { bodyLimit: 20_000 }, async (req, reply) => {
    if (req.usuario && !ehGestor(req.usuario)) return reply.code(403).send({ erro: 'Só a gestão muda o Pix do sinal.' });
    try {
      const b = EntradaConfig.parse(req.body ?? {});
      return { ok: true, config: await o.pix.salvarConfig(b, quem(req).nome) };
    } catch (e) {
      return erro(reply, e);
    }
  });

  app.post('/api/pix/previa', { bodyLimit: 4_000 }, async (req, reply) => {
    try {
      const b = Previa.parse(req.body ?? {});
      const cfg = await o.pix.config();
      if (b.mensagem) cfg.mensagem = b.mensagem;
      const unidade = b.unidade && cfg.recebedores[b.unidade] ? b.unidade : PADRAO;
      const valor = b.valor ?? cfg.sinalPadrao ?? 100;
      const m = o.pix.montar(cfg, { nome: 'Mary', unidade }, valor, b.descricao ?? 'Sinal do agendamento de sábado 6/12', 'SINALEXEMPLO');
      return { texto: m.texto, codigo: m.codigo, valor: reais(valor) };
    } catch (e) {
      return erro(reply, e);
    }
  });

  app.post('/webhook/pix/:provedor', { bodyLimit: 200_000 }, async (req, reply) => {
    try {
      const n = await o.pix.aoWebhook((req.params as { provedor: string }).provedor, req.body, req.headers);
      return { ok: true, pagos: n };
    } catch (e) {
      if (e instanceof ErroPix) return reply.code(e.statusCode).send({ erro: e.message });
      return reply.code(401).send({ erro: 'Aviso recusado.' });
    }
  });
}
