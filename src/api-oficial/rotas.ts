import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import type { ApiOficial } from './api-oficial.js';
import { FONTES, NOME_FONTE } from './tipos.js';

/**
 * api-oficial: rotas /api/api-oficial/... (tela Conexões › Modelos do WhatsApp oficial). Registradas depois de
 * criarServidor (valem o login e o tratamento de erros de lá). Só a administração e a direção, como as Conexões.
 */
const PAPEIS = new Set(['admin', 'direcao']);
const erro = (msg: string, statusCode: number) => Object.assign(new Error(msg), { statusCode });

const Alvo = z.object({ unidade: z.string().trim().min(1).max(40), nome: z.string().trim().min(1).max(512), idioma: z.string().trim().min(2).max(10) });

export function registrarApiOficial(app: FastifyInstance, o: { api: ApiOficial }): void {
  const a = o.api;
  const quem = (req: FastifyRequest): string => {
    const u = req.usuario;
    if (u && !PAPEIS.has(u.papel)) throw erro('Só a administração e a direção mexem nos modelos do WhatsApp oficial.', 403);
    return u?.nome ?? 'teste';
  };

  /** Tudo da tela de uma vez: unidades, modelos, mensagens automáticas, ligações e custo. */
  app.get('/api/api-oficial', async (req) => {
    quem(req);
    const [modelos, finalidades, ligacoes, custo] = await Promise.all([a.listar(), a.finalidades(), a.ligacoes(), a.custo()]);
    return {
      unidades: a.unidades(),
      modelos,
      finalidades: finalidades.map((f) => ({ id: f.id, grupo: f.grupo, nome: f.nome, texto: f.texto ?? null, fontes: f.fontes })),
      ligacoes,
      fontes: FONTES.map((id) => ({ id, nome: NOME_FONTE[id] })),
      custo,
    };
  });

  app.post('/api/api-oficial/atualizar', async (req) => {
    quem(req);
    const b = z.object({ unidade: z.string().trim().max(40).optional() }).parse(req.body ?? {});
    const r = await a.sincronizar(b.unidade);
    return { ...r, modelos: await a.listar() };
  });

  app.post('/api/api-oficial/modelos', async (req, reply) => {
    const por = quem(req);
    return reply.code(201).send(await a.criar(req.body, por));
  });

  app.put('/api/api-oficial/modelos', async (req) => {
    quem(req);
    const b = req.body as Record<string, unknown> | null;
    const alvo = Alvo.parse(b ?? {});
    return { modelo: await a.editar(alvo.unidade, alvo.nome, alvo.idioma, b) };
  });

  app.delete('/api/api-oficial/modelos', async (req) => {
    quem(req);
    const alvo = Alvo.parse(req.query ?? {});
    await a.apagar(alvo.unidade, alvo.nome, alvo.idioma);
    return { ok: true };
  });

  /** O que o kit sugerido vai criar (para mostrar antes). */
  app.get('/api/api-oficial/kit', async (req) => {
    quem(req);
    return { itens: (await a.kit()).map((i) => ({ ...i.modelo, variaveis: i.variaveis, automacao: undefined })) };
  });

  app.post('/api/api-oficial/kit', async (req) => {
    const por = quem(req);
    return a.criarKit(por);
  });

  app.put('/api/api-oficial/ligacoes', async (req) => {
    const por = quem(req);
    return { ligacao: await a.ligar(req.body, por) };
  });

  app.delete('/api/api-oficial/ligacoes', async (req) => {
    quem(req);
    const q = z.object({ finalidade: z.string().trim().min(1).max(200) }).parse(req.query ?? {});
    await a.desligar(q.finalidade);
    return { ok: true };
  });

  app.put('/api/api-oficial/tarifas', async (req) => {
    const por = quem(req);
    await a.salvarTarifas(req.body, por);
    return { custo: await a.custo() };
  });
}
