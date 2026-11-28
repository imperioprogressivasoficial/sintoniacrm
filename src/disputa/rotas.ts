import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { ehGestor, podeVer, veTudo } from '../auth/acesso.js';
import type { Usuario } from '../auth/contas.js';
import type { Conversa } from '../domain.js';
import { janela, PERIODOS } from '../painel/painel.js';
import type { Repositorio } from '../store/repositorio.js';
import { AlteracaoDisputa, MOTIVOS_ENTRAR, type Disputa } from './disputa.js';

/**
 * disputa: rotas.
 * GET  /api/disputa                 → { config, semResposta, podeEditar }
 * PUT  /api/disputa                 { ligada?, segundosPuxar?, horasTrava?, sinais?, semResposta? } (só a gestão)
 * GET  /api/disputa/ativas          → { ligada, segundosPuxar, conversas: [{ conversaId, estado, prazoAte }] }
 * GET  /api/disputa/placar?periodo= → placar IA × equipe (hoje, semana = 7d, mês = 30d; também ontem)
 * POST /api/conversas/:id/entrar    { motivo, texto? } → "Entrar mesmo assim" com a IA travada
 */

const exigeLogin = (req: FastifyRequest): Usuario => {
  if (!req.usuario) throw Object.assign(new Error('Faça login para continuar.'), { statusCode: 401 });
  return req.usuario;
};

const SemResposta = z.object({ ligado: z.boolean().optional(), minutos: z.number().int().min(1).max(240).optional() });
const Corpo = AlteracaoDisputa.extend({ semResposta: SemResposta.optional() });
const Entrar = z.object({ motivo: z.enum(MOTIVOS_ENTRAR), texto: z.string().trim().max(300).optional() }).refine((b) => b.motivo !== 'outro' || Boolean(b.texto), { message: 'Conte o motivo em poucas palavras.' });
const PERIODO_ALIAS: Record<string, (typeof PERIODOS)[number]> = { semana: '7d', mes: '30d' };

export interface OpcoesRotasDisputa {
  disputa: Disputa;
  repo: Pick<Repositorio, 'buscarConversa'>;
  /** "A IA entra quando a atendente não responde" é o assumirSemResposta da config da IA. */
  semResposta: { ler(): Promise<{ ligado: boolean; minutos: number }>; salvar(v: { ligado?: boolean; minutos?: number }, por: string): Promise<{ ligado: boolean; minutos: number }> };
  /** Pessoas da equipe que aparecem no placar mesmo zeradas. */
  equipe?: (u: Usuario) => Promise<Array<{ id: string; nome: string }>>;
  agora?: () => Date;
}

export function registrarDisputa(app: FastifyInstance, o: OpcoesRotasDisputa): void {
  const agora = o.agora ?? (() => new Date());

  app.get('/api/disputa', async (req, reply) => {
    const u = exigeLogin(req);
    reply.header('cache-control', 'no-store');
    return { config: await o.disputa.config(), semResposta: await o.semResposta.ler(), podeEditar: ehGestor(u) };
  });

  app.put('/api/disputa', { bodyLimit: 10_000 }, async (req, reply) => {
    const u = exigeLogin(req);
    if (!ehGestor(u)) return reply.code(403).send({ erro: 'Só a gestão muda a disputa.' });
    const r = Corpo.safeParse(req.body ?? {});
    if (!r.success) return reply.code(400).send({ erro: r.error.issues[0]?.message ?? 'Configuração inválida' });
    const { semResposta, ...resto } = r.data;
    const config = await o.disputa.salvarConfig(resto, u.nome);
    const sr = semResposta && Object.keys(semResposta).length ? await o.semResposta.salvar(semResposta, u.nome) : await o.semResposta.ler();
    return { ok: true, config, semResposta: sr };
  });

  app.get('/api/disputa/ativas', async (req, reply) => {
    const u = exigeLogin(req);
    reply.header('cache-control', 'no-store');
    return o.disputa.ativas((c: Conversa) => podeVer(u, c));
  });

  app.get('/api/disputa/placar', async (req, reply) => {
    const u = exigeLogin(req);
    const bruto = String((req.query as { periodo?: string }).periodo ?? 'hoje');
    const periodo = PERIODO_ALIAS[bruto] ?? ((PERIODOS as readonly string[]).includes(bruto) ? (bruto as (typeof PERIODOS)[number]) : 'hoje');
    const j = janela(periodo, agora());
    const unidades = veTudo(u) ? undefined : u.unidades;
    const nomes = o.equipe ? await o.equipe(u).catch(() => []) : [];
    reply.header('cache-control', 'no-store');
    return { periodo, inicio: j.inicio, fim: j.fim, ...(await o.disputa.placar(j.inicio, j.fim, { ...(unidades ? { unidades } : {}), nomes })) };
  });

  app.post('/api/conversas/:id/entrar', async (req, reply) => {
    const u = exigeLogin(req);
    const r = Entrar.safeParse(req.body ?? {});
    if (!r.success) return reply.code(400).send({ erro: r.error.issues[0]?.message ?? 'Escolha o motivo.' });
    const c = await o.repo.buscarConversa((req.params as { id: string }).id).catch(() => undefined);
    if (!c || !podeVer(u, c)) return reply.code(404).send({ erro: 'Conversa não encontrada' });
    return { ok: true, ...(await o.disputa.entrar(c.id, u, r.data.motivo, r.data.texto)) };
  });
}
