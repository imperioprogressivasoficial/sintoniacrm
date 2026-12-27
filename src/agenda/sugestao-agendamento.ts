import type { FastifyInstance, FastifyRequest } from 'fastify';
import type pg from 'pg';
import { z } from 'zod';
import type { Conversa, Mensagem } from '../domain.js';
import type { Repositorio } from '../store/repositorio.js';
import { unidadesDa } from '../unidades.js';
import { DIA, partesBahia } from '../util/tempo.js';
import { maisUsadosDaUnidade } from './mais-usados.js';

/**
 * agendar-ficha (dono 29/11): "A IA entendeu da conversa". Lê as últimas mensagens da cliente e tira dali o que ela
 * pediu para marcar: dia, horário, unidade e (se der) o serviço. SEM custo de IA: só regras de texto em português.
 *
 * - Datas: "30/11", "dia 30", "30 de novembro", "hoje", "amanhã", "depois de amanhã", "sábado", "segunda que vem",
 *   "sexta da semana que vem". "Amanhã" vale a partir do dia em que ela escreveu (não do dia de hoje).
 *   Data que já passou não vira sugestão.
 * - Horas: "19:00", "19h", "19h30", "às 19", "às 7 da noite", "3 da tarde", "meio-dia". Horas de contexto
 *   ("saio de lá às 18:00", "até as 20h") ficam de fora.
 * - Unidade: pelo nome das unidades cadastradas da empresa (o curto do app e o das clientes) ou por uma palavra
 *   marcante do nome ("sumaré" → Sumaré); "sexta-feira" não é a unidade "Feira de Santana".
 * - Serviço: por semelhança com os nomes que o servidor já conhece SEM chamar o sistema de agenda: os que a tela do
 *   Agendar acabou de listar (guardados aqui por algumas horas) e os mais marcados na unidade (banco).
 * Tudo no horário da Bahia (src/util/tempo.ts).
 */

export interface MensagemParaSugestao {
  autor: Mensagem['autor'];
  texto: string;
  em: Date;
}
export interface UnidadeParaSugestao {
  id: string;
  /** Nome curto (app) e nome para as clientes. */
  nomes: string[];
}
export interface ServicoConhecido {
  id?: number;
  nome: string;
}
export interface SugestaoAgendamento {
  unidade?: { id: string; nome: string };
  /** AAAA-MM-DD (Bahia) */
  data?: string;
  /** HH:mm */
  hora?: string;
  servico?: { id?: number; nome: string };
  /** A frase da cliente de onde saiu a sugestão (curta). */
  trecho: string;
  /** Quando ela escreveu a frase. */
  em: string;
}

const norm = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
const p2 = (n: number) => String(n).padStart(2, '0');
const MESES = ['janeiro', 'fevereiro', 'marco', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];
const SEMANA = ['domingo', 'segunda', 'terca', 'quarta', 'quinta', 'sexta', 'sabado'];

/** Data válida (31/02 não existe) → "AAAA-MM-DD"; senão null. */
function dataValida(ano: number, mes: number, dia: number): string | null {
  if (mes < 1 || mes > 12 || dia < 1 || dia > 31) return null;
  const d = new Date(Date.UTC(ano, mes - 1, dia));
  if (d.getUTCMonth() !== mes - 1) return null;
  return `${ano}-${p2(mes)}-${p2(dia)}`;
}
/** Dia da Bahia de `base` + n dias → "AAAA-MM-DD". */
function maisDias(base: Date, n: number): string {
  const p = partesBahia(base);
  const d = new Date(Date.UTC(p.ano, p.mes - 1, p.dia + n));
  return `${d.getUTCFullYear()}-${p2(d.getUTCMonth() + 1)}-${p2(d.getUTCDate())}`;
}
const hojeDe = (base: Date) => maisDias(base, 0);

/** Trecho logo antes de `i`, até o começo da frase (no máximo 30 letras). */
function antes(t: string, i: number): string {
  const ini = Math.max(0, i - 30);
  const pedaco = t.slice(ini, i);
  const corte = Math.max(pedaco.lastIndexOf('.'), pedaco.lastIndexOf('?'), pedaco.lastIndexOf('!'), pedaco.lastIndexOf('\n'), pedaco.lastIndexOf(','));
  return corte >= 0 ? pedaco.slice(corte + 1) : pedaco;
}

/**
 * Primeira data citada no texto, resolvida a partir de `base` (o momento em que a cliente escreveu).
 * Não confere se já passou: quem chama decide.
 */
export function acharData(texto: string, base: Date): string | null {
  const t = norm(texto);
  const p = partesBahia(base);
  const hoje = hojeDe(base);
  const achados: Array<{ i: number; data: string | null }> = [];
  const ignorar = (i: number) => /nasc|anivers/.test(antes(t, i));
  // Data sem ano que já passou há pouco ("fiz dia 20/11") continua neste ano (e fica de fora por ser passada).
  const doisMesesAtras = maisDias(base, -60);

  // 30/11, 30/11/2026, 30-11
  for (const m of t.matchAll(/(?<![\d/,.])(\d{1,2})[/-](\d{1,2})(?:[/-](\d{2,4}))?(?![\d/])/g)) {
    if (ignorar(m.index)) continue;
    const dia = Number(m[1]), mes = Number(m[2]);
    let ano = m[3] ? Number(m[3].length === 2 ? `20${m[3]}` : m[3]) : p.ano;
    // dono 01/12 (Lilian: "06/09/97" virou setembro de 2097): data com ano que não é este nem o próximo é nascimento ou
    // coisa passada, não horário a marcar.
    if (m[3] && (ano < p.ano || ano > p.ano + 1)) continue;
    let d = dataValida(ano, mes, dia);
    if (d && !m[3] && d < doisMesesAtras) { ano += 1; d = dataValida(ano, mes, dia); } // "15/01" dito em novembro = janeiro que vem
    if (d) achados.push({ i: m.index, data: d });
  }
  // 30 de novembro
  for (const m of t.matchAll(new RegExp(`\\b(\\d{1,2})\\s+de\\s+(${MESES.join('|')})\\b`, 'g'))) {
    if (ignorar(m.index)) continue;
    const dia = Number(m[1]), mes = MESES.indexOf(m[2]!) + 1;
    let d = dataValida(p.ano, mes, dia);
    if (d && d < doisMesesAtras) d = dataValida(p.ano + 1, mes, dia);
    if (d) achados.push({ i: m.index, data: d });
  }
  // dia 30 (sem mês: este mês; se já passou, o que vem)
  for (const m of t.matchAll(/\bdia\s+(\d{1,2})\b(?![/-]\d)(?!\s+de\s+[a-z])/g)) {
    const dia = Number(m[1]);
    let d = dataValida(p.ano, p.mes, dia);
    if (!d || d < hoje) { const ano = p.mes === 12 ? p.ano + 1 : p.ano; const mes = p.mes === 12 ? 1 : p.mes + 1; d = dataValida(ano, mes, dia); }
    if (d) achados.push({ i: m.index, data: d });
  }
  // depois de amanhã / amanhã / hoje
  for (const m of t.matchAll(/\b(depois de amanha|amanha|hoje)\b/g)) {
    // "amanhã" dentro de "depois de amanhã" já foi contado
    if (m[1] === 'amanha' && /depois de $/.test(t.slice(Math.max(0, m.index - 11), m.index))) continue;
    achados.push({ i: m.index, data: maisDias(base, m[1] === 'hoje' ? 0 : m[1] === 'amanha' ? 1 : 2) });
  }
  // sábado, segunda que vem, sexta da semana que vem
  for (const m of t.matchAll(/\b(?:(proxim[ao])\s+)?(domingo|segunda|terca|quarta|quinta|sexta|sabado)(?:[- ]feira)?\b(\s+(?:da|na)\s+(?:semana que vem|proxima semana|outra semana))?/g)) {
    const alvo = SEMANA.indexOf(m[2]!);
    let n = (alvo - p.diaSemana + 7) % 7;
    if (n === 0) n = 7; // "sábado" dito no sábado = o próximo
    if (m[3]) {
      // semana que vem = de segunda a domingo da próxima semana
      const hojeSeg = (p.diaSemana + 6) % 7; // 0 = segunda
      const alvoSeg = (alvo + 6) % 7;
      n = 7 - hojeSeg + alvoSeg;
    }
    achados.push({ i: m.index, data: maisDias(base, n) });
  }
  achados.sort((a, b) => a.i - b.i);
  return achados.find((a) => a.data)?.data ?? null;
}

/** Primeira hora pedida no texto ("HH:mm"); null se não houver. */
export function acharHora(texto: string): string | null {
  const t = norm(texto);
  const achados: Array<{ i: number; h: number; m: number }> = [];
  const contexto = (i: number) => /\b(sai|saio|sair|saindo|saiu|chego|chegar|chegando|largo|largar|fecha|fecham|abre|abrem|ate|desde|depois d[ao]s?|trabalho|almoco)\b/.test(antes(t, i));
  const periodo = (h: number, p?: string) => (p && (p === 'tarde' || p === 'noite') && h < 12 ? h + 12 : p === 'manha' && h === 12 ? 0 : h);
  // 19:00, 19h30, 19h, 19 h
  for (const m of t.matchAll(/(?<![\d/,.])(\d{1,2})\s*(?::|h)\s*(\d{2})?(?:\s*(?:hs|hrs?|horas?)\b)?(?![\d/])(?:\s*(?:h\s*)?da\s+(manha|tarde|noite))?/g)) {
    // "19 h" e "19:00" só; "2 horas" (sem "às") fica de fora logo abaixo
    const sep = m[0].replace(/^\d{1,2}\s*/, '')[0];
    if (!sep) continue;
    if (sep === ':' && !m[2]) continue;
    achados.push({ i: m.index, h: periodo(Number(m[1]), m[3]), m: Number(m[2] ?? 0) });
  }
  // às 19, às 7 da noite, pras 3, umas 15 horas
  for (const m of t.matchAll(/\b(?:as|a partir das|pras|para as|umas)\s+(\d{1,2})(?![\d:/h])(?:\s*horas?)?(?:\s+da\s+(manha|tarde|noite))?/g)) {
    let h = Number(m[1]);
    if (m[2]) h = periodo(h, m[2]);
    else if (h >= 1 && h <= 7) h += 12; // "às 3" num salão = 15h
    achados.push({ i: m.index + m[0].indexOf(m[1]!), h, m: 0 });
  }
  // 7 da noite (sem "às")
  for (const m of t.matchAll(/\b(\d{1,2})\s+da\s+(manha|tarde|noite)\b/g)) achados.push({ i: m.index, h: periodo(Number(m[1]), m[2]), m: 0 });
  for (const m of t.matchAll(/\bmeio[- ]dia\b/g)) achados.push({ i: m.index, h: 12, m: 0 });
  achados.sort((a, b) => a.i - b.i);
  const bom = achados.find((a) => a.h >= 0 && a.h <= 23 && a.m >= 0 && a.m <= 59 && !contexto(a.i));
  return bom ? `${p2(bom.h)}:${p2(bom.m)}` : null;
}

const PALAVRAS_COMUNS = new Set(['shopping', 'unidade', 'loja', 'filial', 'centro', 'salao', 'studio', 'espaco', 'clinica']);

/** Unidade citada no texto (pelo nome inteiro primeiro; depois por uma palavra que só ela tem). */
export function acharUnidade(texto: string, unidades: UnidadeParaSugestao[]): string | null {
  // "segunda-feira" não é a unidade "Feira de Santana"
  const t = norm(texto).replace(/\b(segunda|terca|quarta|quinta|sexta)[- ]feira\b/g, '$1');
  const inteiro = unidades
    .flatMap((u) => u.nomes.map((n) => ({ id: u.id, n: norm(n).trim() })))
    .filter((x) => x.n.length >= 4)
    .map((x) => ({ ...x, i: t.search(new RegExp(`\\b${x.n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`)) }))
    .filter((x) => x.i >= 0)
    .sort((a, b) => b.n.length - a.n.length || a.i - b.i);
  if (inteiro[0]) return inteiro[0].id;
  const palavras = new Map<string, Set<string>>();
  for (const u of unidades) {
    for (const p of new Set(u.nomes.flatMap((n) => norm(n).split(/[^a-z0-9]+/)).concat(norm(u.id)))) {
      if (p.length < 4 || PALAVRAS_COMUNS.has(p)) continue;
      if (!palavras.has(p)) palavras.set(p, new Set());
      palavras.get(p)!.add(u.id);
    }
  }
  const achados: Array<{ id: string; i: number }> = [];
  for (const [p, donos] of palavras) {
    if (donos.size !== 1) continue; // palavra de mais de uma unidade (ex.: "salvador") não decide
    const i = t.search(new RegExp(`\\b${p}\\b`));
    if (i >= 0) achados.push({ id: [...donos][0]!, i });
  }
  const ids = new Set(achados.map((a) => a.id));
  if (ids.size !== 1) return null; // nenhuma ou mais de uma: não chuta
  return achados[0]!.id;
}

const PALAVRAS_SERVICO_COMUNS = new Set(['cabelo', 'cabelos', 'servico', 'sessao', 'sessoes', 'completo', 'completa', 'com', 'para', 'sem', 'mais', 'tratamento', 'procedimento', 'feminino', 'masculino']);

/** Serviço da lista que mais se parece com o texto; empate = nenhum (não chuta). */
export function acharServico(texto: string, servicos: ServicoConhecido[]): ServicoConhecido | null {
  const t = norm(texto);
  const palavrasDe = (s: ServicoConhecido) => [...new Set(norm(s.nome).split(/[^a-z0-9]+/).filter((p) => p.length >= 4 && !PALAVRAS_SERVICO_COMUNS.has(p)))];
  const quantos = new Map<string, number>();
  for (const s of servicos) for (const p of palavrasDe(s)) quantos.set(p, (quantos.get(p) ?? 0) + 1);
  const notas = servicos
    .map((s) => ({ s, nota: palavrasDe(s).reduce((soma, p) => soma + (new RegExp(`\\b${p}\\b`).test(t) ? 1 / (quantos.get(p) ?? 1) : 0), 0) }))
    .filter((x) => x.nota > 0)
    .sort((a, b) => b.nota - a.nota);
  if (!notas[0] || (notas[1] && notas[1].nota === notas[0].nota)) return null;
  return notas[0].s;
}

const curto = (s: string, max = 160) => { const x = s.replace(/\s+/g, ' ').trim(); return x.length > max ? `${x.slice(0, max - 1).trimEnd()}…` : x; };

/**
 * O que a cliente pediu nas mensagens recentes. Cada campo vem da mensagem mais nova que o tem.
 * Para quando passa por uma confirmação de horário ("Seu horário está confirmado"): o pedido de antes já foi atendido.
 * Só devolve algo quando ela falou de dia ou de horário.
 */
export function sugerirAgendamento(o: { mensagens: MensagemParaSugestao[]; agora: Date; unidades: UnidadeParaSugestao[]; servicos?: (unidade: string | null) => ServicoConhecido[] }): (SugestaoAgendamento & { unidadeId?: string }) | null {
  const hoje = hojeDe(o.agora);
  const limite = o.agora.getTime() - 14 * DIA;
  const recentes: MensagemParaSugestao[] = [];
  for (const m of [...o.mensagens].sort((a, b) => b.em.getTime() - a.em.getTime())) {
    if (m.em.getTime() < limite) break;
    if (/hor[aá]rio est[aá] confirmado/i.test(m.texto)) break;
    recentes.push(m);
  }
  let data: string | null = null, hora: string | null = null, unidade: string | null = null;
  const fonte = new Map<MensagemParaSugestao, number>();
  const conta = (m: MensagemParaSugestao) => fonte.set(m, (fonte.get(m) ?? 0) + 1);
  for (const m of recentes) {
    if (m.autor !== 'cliente' || !m.texto?.trim()) continue;
    if (!data) { const d = acharData(m.texto, m.em); if (d && d >= hoje && d <= maisDias(o.agora, 366)) { data = d; conta(m); } }
    if (!hora) { const h = acharHora(m.texto); if (h) { hora = h; conta(m); } }
    if (!unidade) { const u = acharUnidade(m.texto, o.unidades); if (u) { unidade = u; conta(m); } }
    if (data && hora && unidade) break;
  }
  if (!data && !hora) return null;
  const melhor = [...fonte.entries()].sort((a, b) => b[1] - a[1] || b[0].em.getTime() - a[0].em.getTime())[0]![0];
  const r: SugestaoAgendamento & { unidadeId?: string } = { trecho: curto(melhor.texto), em: melhor.em.toISOString() };
  if (data) r.data = data;
  if (hora) r.hora = hora;
  if (unidade) {
    const u = o.unidades.find((x) => x.id === unidade)!;
    r.unidade = { id: unidade, nome: u.nomes[0] ?? unidade };
  }
  // Serviço: primeiro o que a cliente escreveu; depois o que a equipe ou a IA sugeriram ("pode fazer a essencial").
  const lista = o.servicos?.(unidade) ?? [];
  if (lista.length) {
    const ordem = [...recentes.filter((m) => m.autor === 'cliente'), ...recentes.filter((m) => m.autor === 'equipe' || m.autor === 'ia')];
    for (const m of ordem) {
      const s = acharServico(m.texto || '', lista);
      if (s) { r.servico = { ...(s.id != null ? { id: s.id } : {}), nome: s.nome }; break; }
    }
  }
  return r;
}

// ---------------------------------------------------------------- serviços que o servidor já viu (sem chamar a agenda)

const PRAZO_SERVICOS = 6 * 60 * 60 * 1000;
const servicosVistos = new Map<string, { em: number; lista: ServicoConhecido[] }>();
/** A rota /api/agenda/servicos guarda aqui o que acabou de listar (por empresa e unidade). */
export function lembrarServicos(empresaId: string, unidade: string, lista: ServicoConhecido[], agora = Date.now()): void {
  servicosVistos.set(`${empresaId}|${unidade}`, { em: agora, lista: lista.map((s) => ({ id: s.id, nome: s.nome })) });
}
function servicosLembrados(empresaId: string, unidade: string, agora = Date.now()): ServicoConhecido[] | null {
  const g = servicosVistos.get(`${empresaId}|${unidade}`);
  return g && agora - g.em < PRAZO_SERVICOS ? g.lista : null;
}
/** Testes. */
export function esquecerServicos(): void {
  servicosVistos.clear();
}

// ---------------------------------------------------------------- rota

export function registrarSugestaoAgendamento(app: FastifyInstance, o: { repo: Repositorio; conversaVisivel: (req: FastifyRequest) => Promise<Conversa>; agora: () => Date }): void {
  const Params = z.object({ id: z.string().trim().min(1).max(100) });
  /* GET /api/conversas/:id/sugestao-agendamento → { sugestao: null } ou { sugestao: { unidade?, data?, hora?, servico?, trecho, em }, listaServicos } */
  app.get('/api/conversas/:id/sugestao-agendamento', async (req) => {
    Params.parse(req.params);
    const conversa = await o.conversaVisivel(req); // empresa e "quem vê o quê" (404 para quem não vê)
    const agora = o.agora();
    const mensagens = await o.repo.mensagens(conversa.id, 40);
    const unidades = unidadesDa(conversa.empresaId).map((u) => ({ id: u.id, nomes: [u.nomeApp, u.nome] }));
    // Serviços conhecidos: os que a tela listou há pouco + os mais marcados na unidade (banco). Nunca chama a agenda.
    const temPool = Boolean((o.repo as { pool?: pg.Pool }).pool);
    const usados = new Map<string, ServicoConhecido[]>();
    const unidadeProvavel = sugerirAgendamento({ mensagens, agora, unidades })?.unidade?.id ?? conversa.unidade ?? '';
    let semLista = false;
    if (unidadeProvavel) {
      const daTela = servicosLembrados(conversa.empresaId, unidadeProvavel, agora.getTime());
      semLista = !daTela;
      const doBanco = temPool ? (await maisUsadosDaUnidade(o.repo, conversa.empresaId, unidadeProvavel, new Date(agora.getTime() - 120 * DIA)).catch(() => ({ servicos: [] }))).servicos.map((s) => ({ nome: s.nome })) : [];
      const juntos = [...(daTela ?? [])];
      for (const s of doBanco) if (!juntos.some((x) => norm(x.nome) === norm(s.nome))) juntos.push(s);
      usados.set(unidadeProvavel, juntos);
    }
    const s = sugerirAgendamento({ mensagens, agora, unidades, servicos: () => usados.get(unidadeProvavel) ?? [] });
    if (!s) return { sugestao: null };
    const { unidadeId: _ignorar, ...sugestao } = s;
    return { sugestao, listaServicos: !semLista };
  });
}

