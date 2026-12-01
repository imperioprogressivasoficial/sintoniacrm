import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { escopoDe, type EscopoVisao } from '../auth/acesso.js';
import { pode } from '../auth/permissoes.js';
import type { ArmazemComercial } from '../comercial/armazem.js';
import { normalizar } from '../comercial/calculo.js';
import { unidadesLeads } from '../leads/leads.js';
import { unidadeDe, zUnidade } from '../unidades.js';
import { dataISO, DIA } from '../util/tempo.js';
import { calcularRfv, diasMMDD, proximoAniversario, SEGMENTOS, type ClienteRfv, type LinhaRfv, type ResultadoRfv, type SegmentoId } from './rfv.js';
import type { FonteRfv, LinhaBrutaRfv } from './rfv-fonte.js';

/**
 * clientes-menu: Clientes › Matriz RFV, Sem voltar e Aniversariantes.
 * - GET /api/clientes/rfv              resumo: segmentos (quantas clientes, valor), cortes das notas, avisos.
 * - GET /api/clientes/rfv/lista        clientes de um segmento ou "sem voltar há X dias", 50 por página, com busca.
 * - GET /api/clientes/aniversariantes  quem faz aniversário hoje, na semana, no mês ou nos próximos 30 dias.
 * Ver: "Ver o CRM" (crm_ver), só as clientes que a pessoa vê (empresa, unidades e, para quem vê só as suas, as dela).
 * O cálculo de uma combinação (empresa + escopo + período + unidade) fica guardado 1 minuto: abrir um segmento
 * depois do resumo não refaz a conta.
 */
export interface OpcoesRfv {
  fonte: FonteRfv;
  armazemComercial: Pick<ArmazemComercial, 'ler'>;
  /** Empresa quando não há login (uso local / testes). */
  empresaId: string;
  agora: () => Date;
}

export const MESES_RFV = [3, 6, 12, 24] as const;
const Meses = z.coerce.number().int().refine((m) => (MESES_RFV as readonly number[]).includes(m), 'Período inválido.').default(12);
const Base = z.object({ meses: Meses, unidade: zUnidade().optional() });
const Lista = Base.extend({
  segmento: z.enum(SEGMENTOS.map((s) => s.id) as [SegmentoId, ...SegmentoId[]]).optional(),
  semVoltar: z.coerce.number().int().min(7).max(730).optional(),
  busca: z.string().trim().max(80).optional(),
  pagina: z.coerce.number().int().min(0).max(5_000).default(0),
});
const QUANDO = { hoje: 1, semana: 7, '30dias': 30 } as const;
const Aniv = z.object({ quando: z.enum(['hoje', 'semana', 'mes', '30dias']).default('semana'), unidade: zUnidade().optional() });
export const POR_PAGINA_RFV = 50;
const GUARDA_MS = 60_000;

const erro = (status: number, msg: string) => Object.assign(new Error(msg), { statusCode: status });

/** Valor de cada cliente: gravado + preço da tabela pelos serviços; sem nada, o valor do cartão. */
export function valorDaLinha(l: LinhaBrutaRfv, precos: Array<{ servico: string; valor: number }>): number {
  const tabela = new Map(precos.map((p) => [normalizar(p.servico), p.valor]));
  let v = l.valorGravado;
  for (const [servico, n] of Object.entries(l.servicos)) v += (tabela.get(normalizar(servico)) ?? 0) * n;
  return v > 0 ? v : l.valorCartao > 0 ? l.valorCartao : 0;
}

export function registrarRfv(app: FastifyInstance, o: OpcoesRfv): void {
  const guardados = new Map<string, { em: number; r: ResultadoRfv; hoje: string; desde: string }>();

  const exige = (req: FastifyRequest) => {
    if (req.usuario && !pode(req, 'crm_ver')) throw erro(403, 'Você não vê os clientes.');
  };
  const escopoDaReq = (req: FastifyRequest, unidade?: string): EscopoVisao => {
    const e: EscopoVisao = { ...escopoDe(req.usuario), empresaId: req.usuario?.empresaId ?? o.empresaId };
    if (unidade) {
      if (e.unidades && !e.unidades.includes(unidade)) throw erro(403, 'Você não vê essa unidade.');
      e.unidades = [unidade];
    }
    return e;
  };
  const unidadesDe = (e: EscopoVisao) => unidadesLeads(e.empresaId).filter((u) => !e.unidades || e.unidades.includes(u)).map((u) => ({ id: u, nome: unidadeDe(u, e.empresaId).nome }));

  async function calcular(escopo: EscopoVisao, meses: number) {
    const agora = o.agora();
    const hoje = dataISO(agora);
    const chave = JSON.stringify([escopo, meses, hoje]);
    const g = guardados.get(chave);
    if (g && agora.getTime() - g.em < GUARDA_MS) return g;
    const desde = dataISO(new Date(agora.getTime() - Math.round(meses * 30.4375) * DIA));
    const [brutas, reg] = await Promise.all([o.fonte.linhas(escopo, desde, hoje), o.armazemComercial.ler(escopo.empresaId!)]);
    const linhas: LinhaRfv[] = brutas.map((l) => ({
      chave: l.chave, nome: l.nome, telefone: l.telefone, conversaId: l.conversaId, unidade: l.unidade, ultima: l.ultima, visitas: l.visitas,
      valor: valorDaLinha(l, reg.cfg.precos),
    }));
    const novo = { em: agora.getTime(), r: calcularRfv(linhas, hoje), hoje, desde };
    if (guardados.size > 40) guardados.delete(guardados.keys().next().value!);
    guardados.set(chave, novo);
    return novo;
  }

  const clienteVisto = (c: ClienteRfv, esc: EscopoVisao) => ({
    conversaId: c.conversaId,
    nome: c.nome,
    telefone: c.telefone,
    unidade: c.unidade,
    unidadeNome: c.unidade ? unidadeDe(c.unidade, esc.empresaId).nome : null,
    ultima: c.ultima,
    diasSem: c.diasSem,
    visitas: c.visitas,
    valor: c.valor,
    r: c.r, f: c.f, v: c.v,
    segmento: c.segmento,
  });

  app.get('/api/clientes/rfv', async (req) => {
    exige(req);
    const q = Base.parse(req.query);
    const escopo = escopoDaReq(req, q.unidade);
    const { r, hoje, desde } = await calcular(escopo, q.meses);
    const avisos: string[] = [];
    if (r.total && r.semValor) avisos.push('Nenhuma cliente tem valor registrado no período. A matriz usa só a última visita e quantas vezes veio. Para usar o valor, preencha os preços em Empresa › Tabelas de preço ou o valor no cartão do Pipeline.');
    else if (r.total && r.comValor < r.total / 2) avisos.push(`Só ${r.comValor} de ${r.total} clientes têm valor registrado. Quem está sem valor conta como quem gastou menos.`);
    return {
      meses: q.meses, desde, hoje, unidade: q.unidade ?? null,
      unidades: unidadesDe(escopoDaReq(req)),
      total: r.total, semValor: r.semValor, comValor: r.comValor, valorTotal: r.valorTotal, visitasTotal: r.visitasTotal, voltaram: r.voltaram,
      cortes: r.cortes,
      iguais: r.iguais,
      segmentos: r.segmentos,
      avisos,
    };
  });

  app.get('/api/clientes/rfv/lista', async (req) => {
    exige(req);
    const q = Lista.parse(req.query);
    const escopo = escopoDaReq(req, q.unidade);
    const { r } = await calcular(escopo, q.meses);
    let xs = r.clientes;
    if (q.segmento) xs = xs.filter((c) => c.segmento === q.segmento);
    if (q.semVoltar) xs = xs.filter((c) => c.diasSem >= q.semVoltar!);
    const busca = normalizar(q.busca);
    const digitos = (q.busca ?? '').replace(/\D/g, '');
    if (busca) xs = xs.filter((c) => normalizar(c.nome).includes(busca) || (digitos.length >= 3 && (c.telefone ?? '').includes(digitos)));
    const valor = xs.reduce((s, c) => s + c.valor, 0);
    return {
      total: xs.length,
      valor: Math.round(valor * 100) / 100,
      semValor: r.semValor,
      porPagina: POR_PAGINA_RFV,
      pagina: q.pagina,
      itens: xs.slice(q.pagina * POR_PAGINA_RFV, (q.pagina + 1) * POR_PAGINA_RFV).map((c) => clienteVisto(c, escopo)),
    };
  });

  app.get('/api/clientes/aniversariantes', async (req) => {
    exige(req);
    const q = Aniv.parse(req.query);
    const escopo = escopoDaReq(req, q.unidade);
    const hoje = dataISO(o.agora());
    let n: number;
    if (q.quando === 'mes') {
      const [a, m] = hoje.split('-').map(Number) as [number, number];
      n = new Date(Date.UTC(a, m, 0)).getUTCDate() - Number(hoje.slice(8, 10)) + 1; // de hoje até o fim do mês
    } else n = QUANDO[q.quando];
    const { itens, comData } = await o.fonte.aniversariantes(escopo, diasMMDD(hoje, n));
    const lista = itens
      .map((i) => ({ ...i, ...proximoAniversario(i.nascimento, hoje), unidadeNome: i.unidade ? unidadeDe(i.unidade, escopo.empresaId).nome : null }))
      .filter((i) => i.emDias < n)
      .sort((a, b) => a.emDias - b.emDias || (a.nome ?? '').localeCompare(b.nome ?? '', 'pt-BR'))
      .map(({ nascimento: _n, ...i }) => i);
    return { quando: q.quando, hoje, comData, total: lista.length, itens: lista, unidades: unidadesDe(escopoDaReq(req)) };
  });
}
