import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { escopoDe } from '../auth/acesso.js';
import { pode } from '../auth/permissoes.js';
import { ErroImportacao, type EstadoImportacao, type ImportadorTrinks, type UnidadeTrinks } from './importar-trinks.js';

/**
 * importar-trinks: Clientes › "Do Trinks".
 * - GET   /api/clientes/trinks         andamento, resumo da última (só contagens) e a configuração. Todo mundo que vê o CRM.
 * - POST  /api/clientes/trinks/importar começa (ou continua) a importação em segundo plano. Só a gestão (importar_leads).
 * - PATCH /api/clientes/trinks/config   "Manter sincronizado" (uma vez por dia de madrugada). Só a gestão.
 * - GET   /api/clientes/trinks/base     os contatos que vieram do Trinks (nome, telefone, unidades, visitas), só os que a pessoa vê.
 * - GET   /api/clientes/trinks/historico?telefone=  historico-trinks: os atendimentos concluídos da cliente (data, unidade,
 *         serviço, profissional, valor), só das unidades que a pessoa vê.
 */

const NEGAR = 'Só a gestão importa clientes do Trinks.';
const Config = z.object({ manterSincronizado: z.boolean() });
const Historico = z.object({ telefone: z.string().trim().regex(/^\d{10,15}$/) });
const Base = z.object({
  busca: z.string().trim().max(80).optional(),
  pagina: z.coerce.number().int().min(0).max(10_000).default(0),
});

export function registrarImportarTrinks(
  app: FastifyInstance,
  o: { importador: ImportadorTrinks; unidades: () => UnidadeTrinks[]; empresaId: string },
): void {
  const podeImportar = (req: FastifyRequest) => !req.usuario || pode(req, 'importar_leads');
  const vista = (req: FastifyRequest, st: EstadoImportacao) => {
    const p = st.progresso;
    const passo = p?.passos[p.atual];
    const nomeUnidade = (id?: string) => o.unidades().find((u) => u.unidade === id)?.nome ?? id ?? '';
    return {
      disponivel: o.unidades().length > 0,
      unidades: o.unidades().map((u) => ({ id: u.unidade, nome: u.nome })),
      podeImportar: podeImportar(req),
      manterSincronizado: st.manterSincronizado,
      situacao: o.importador.emAndamento ? 'rodando' : st.situacao === 'rodando' ? 'erro' : st.situacao,
      progresso: p
        ? {
            tipo: p.tipo,
            passo: p.atual + 1,
            passos: p.passos.length,
            o: passo ? (passo.tipo === 'clientes' ? `Clientes de ${nomeUnidade(passo.unidade)}` : `Visitas de ${nomeUnidade(passo.unidade)}`) : '',
            pagina: p.pagina,
            totalPaginas: p.totalPaginas,
          }
        : null,
      ultima: st.resumo,
      ultimaCompletaEm: st.ultimaCompletaEm,
      ultimaSincEm: st.ultimaSincEm,
    };
  };

  app.get('/api/clientes/trinks', async (req, reply) => {
    if (req.usuario && !pode(req, 'crm_ver')) return reply.code(403).send({ erro: 'Você não vê os clientes.' });
    return vista(req, await o.importador.estado());
  });

  app.post('/api/clientes/trinks/importar', async (req, reply) => {
    if (!podeImportar(req)) return reply.code(403).send({ erro: NEGAR });
    try {
      const st = await o.importador.importar(req.usuario?.nome ?? 'teste');
      return reply.code(202).send(vista(req, st));
    } catch (e) {
      if (e instanceof ErroImportacao) return reply.code(e.statusCode).send({ erro: e.message });
      throw e;
    }
  });

  app.patch('/api/clientes/trinks/config', async (req, reply) => {
    if (!podeImportar(req)) return reply.code(403).send({ erro: NEGAR });
    const c = Config.parse(req.body);
    return vista(req, await o.importador.configurar(c));
  });

  app.get('/api/clientes/trinks/base', async (req, reply) => {
    if (req.usuario && !pode(req, 'crm_ver')) return reply.code(403).send({ erro: 'Você não vê os clientes.' });
    const q = Base.parse(req.query);
    const esc = { empresaId: o.empresaId, ...escopoDe(req.usuario) };
    if (esc.empresaId !== o.empresaId) return { total: 0, itens: [] };
    const r = await o.importador.listarBase({ busca: q.busca, unidades: esc.unidades, pagina: q.pagina, porPagina: 50 });
    return { total: r.total, porPagina: 50, itens: r.itens.map((i) => ({ telefone: i.telefone, nome: i.nome, unidades: i.unidades, visitasAno: i.visitasAno, ultimaVisita: i.ultimaVisita })) };
  });

  app.get('/api/clientes/trinks/historico', async (req, reply) => {
    if (req.usuario && !pode(req, 'crm_ver')) return reply.code(403).send({ erro: 'Você não vê os clientes.' });
    const q = Historico.safeParse(req.query);
    if (!q.success) return reply.code(400).send({ erro: 'Telefone inválido.' });
    const esc = { empresaId: o.empresaId, ...escopoDe(req.usuario) };
    if (esc.empresaId !== o.empresaId) return { itens: [], visitas: 0, valorTotal: 0 };
    const itens = await o.importador.historico(q.data.telefone, esc.unidades);
    const valorTotal = Math.round(itens.reduce((t, i) => t + (i.valor ?? 0), 0) * 100) / 100;
    return { itens, visitas: itens.length, valorTotal, primeiraVisita: itens.at(-1)?.dia ?? null };
  });
}
