import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { ehGestor, podeVer } from '../auth/acesso.js';
import { exigir } from '../auth/permissoes.js';
import type { Conversa } from '../domain.js';
import type { Comentario } from './armazem.js';
import { ErroComentario, type Comentarios } from './comentarios.js';
import { RegrasIa } from './ia-comentarios.js';

/**
 * comentarios: rotas /api/comentarios/... da aba Comentários. Registradas depois de criarServidor (valem o login e o
 * tratamento de erros de lá). Quem vê: a mesma regra de Grupos (a unidade da conta da rede). Quem responde, oculta ou
 * curte: quem tem a permissão "Responder clientes". Ligar a aba e trazer os recentes: a gestão.
 */
export interface OpcoesRotasComentarios {
  comentarios: Comentarios;
  empresaId: string;
}

const Texto = z.object({ texto: z.string().trim().min(1, 'Escreva a resposta').max(2000, 'Resposta grande demais (até 2.000 letras)') });
const Sim = z.object({ valor: z.boolean() });
const Lidos = z.object({ ids: z.array(z.string().min(1).max(60)).min(1).max(500), lido: z.boolean().default(true) });
const Sugerir = z.object({ privado: z.boolean().default(false) }).default({ privado: false });
const Filtro = z.object({
  rede: z.enum(['instagram', 'facebook']).optional(),
  semResposta: z.enum(['0', '1']).optional(),
  naoLidos: z.enum(['0', '1']).optional(),
  busca: z.string().trim().max(100).optional(),
  post: z.string().trim().max(120).optional(),
});
const Config = z.object({
  ligado: z.boolean(),
  instagram: z.boolean(),
  facebook: z.boolean(),
  avisar: z.boolean(),
  /** comentarios-ia: false = só sugere; true = responde sozinha. Ausente = mantém. */
  iaResponde: z.boolean().optional(),
  /** Regras da IA (o que vier substitui; campo ausente = padrão). Ausente = mantém. */
  ia: RegrasIa.optional(),
});

export function registrarComentarios(app: FastifyInstance, o: OpcoesRotasComentarios): void {
  const s = o.comentarios;
  const ve = (req: FastifyRequest) => (c: Comentario) =>
    c.empresaId === o.empresaId &&
    (!req.usuario || podeVer(req.usuario, { empresaId: c.empresaId, unidade: c.unidade, responsavelId: undefined } as unknown as Conversa));
  const gestao = (req: FastifyRequest) => !req.usuario || ehGestor(req.usuario);
  const quem = (req: FastifyRequest) => ({ id: req.usuario?.id, nome: req.usuario?.nome ?? 'Equipe' });
  const id = (req: FastifyRequest) => z.string().min(1).max(60).parse((req.params as { id: string }).id);
  const exigirLigada = async () => {
    if (!(await s.config()).ligado) throw new ErroComentario('A aba Comentários está desligada. A gestão liga em Mais › Atendimento › Comentários das redes.', 409);
  };
  const exigirGestao = (req: FastifyRequest) => {
    if (!gestao(req)) throw new ErroComentario('Só a gestão muda a configuração dos comentários.', 403);
  };

  /** O que o menu precisa: a aba está ligada? quantos não lidos? */
  app.get('/api/comentarios/resumo', async (req) => {
    const cfg = await s.config();
    return { ligado: cfg.ligado, naoLidos: cfg.ligado ? await s.naoLidos(ve(req)) : 0, podeConfigurar: gestao(req) };
  });

  app.get('/api/comentarios', async (req) => {
    const cfg = await s.config();
    if (!cfg.ligado) return { ligado: false, comentarios: [], posts: [], naoLidos: 0, total: 0, podeConfigurar: gestao(req) };
    const f = Filtro.parse(req.query);
    const r = await s.lista(ve(req), { rede: f.rede, semResposta: f.semResposta === '1', naoLidos: f.naoLidos === '1', busca: f.busca, postId: f.post });
    return { ligado: true, redes: { instagram: cfg.instagram, facebook: cfg.facebook }, ...r, buscando: s.emBusca, podeConfigurar: gestao(req) };
  });

  app.get('/api/comentarios/config', async (req) => {
    exigirGestao(req);
    const c = await s.config();
    return { ligado: c.ligado, instagram: c.instagram, facebook: c.facebook, avisar: c.avisar, iaResponde: c.iaResponde, ia: c.ia, iaDisponivel: s.iaDisponivel, atualizadoEm: c.atualizadoEm ?? null, atualizadoPor: c.atualizadoPor ?? null };
  });
  app.put('/api/comentarios/config', async (req) => {
    exigirGestao(req);
    const lido = Config.safeParse(req.body);
    if (!lido.success) throw new ErroComentario(lido.error.issues[0]?.message && !/^(Invalid|Expected)/.test(lido.error.issues[0].message) ? lido.error.issues[0].message : 'Confira os campos da configuração.');
    const b = lido.data;
    const atual = await s.config();
    const ia = b.ia ?? atual.ia;
    const iaResponde = b.iaResponde ?? atual.iaResponde;
    if (iaResponde && !ia.publico && !ia.privado) throw new ErroComentario('Para a IA responder sozinha, ligue "Responder em público" ou "Chamar no Direct/Messenger".');
    const r = await s.salvarConfig({ ligado: b.ligado, instagram: b.instagram, facebook: b.facebook, avisar: b.avisar, iaResponde, ia }, req.usuario?.nome ?? 'Equipe');
    return { ok: true, ...r };
  });

  /** "Buscar comentários recentes": as últimas publicações de cada conta (gestão). */
  app.post('/api/comentarios/buscar', async (req) => {
    exigirGestao(req);
    await exigirLigada();
    return s.buscarRecentes();
  });

  app.post('/api/comentarios/:id/responder', async (req) => {
    exigir(req, 'responder');
    await exigirLigada();
    const b = Texto.parse(req.body);
    return { ok: true, comentario: await s.responder(id(req), b.texto, quem(req), ve(req)) };
  });
  app.post('/api/comentarios/:id/privado', async (req) => {
    exigir(req, 'responder');
    await exigirLigada();
    const b = Texto.parse(req.body);
    return { ok: true, ...(await s.responderPrivado(id(req), b.texto, quem(req), ve(req))) };
  });
  app.post('/api/comentarios/:id/ocultar', async (req) => {
    exigir(req, 'responder');
    await exigirLigada();
    const b = Sim.parse(req.body);
    return { ok: true, comentario: await s.ocultar(id(req), b.valor, ve(req)) };
  });
  app.post('/api/comentarios/:id/curtir', async (req) => {
    exigir(req, 'responder');
    await exigirLigada();
    const b = Sim.parse(req.body);
    return { ok: true, comentario: await s.curtir(id(req), b.valor, ve(req)) };
  });
  app.post('/api/comentarios/:id/sugerir', async (req) => {
    exigir(req, 'responder');
    await exigirLigada();
    const b = Sugerir.parse(req.body ?? {});
    return { texto: await s.sugerir(id(req), ve(req), b.privado) };
  });
  app.post('/api/comentarios/lidos', async (req) => {
    await exigirLigada();
    const b = Lidos.parse(req.body);
    return { ok: true, marcados: await s.marcarLidos(b.ids, ve(req), b.lido) };
  });
}
