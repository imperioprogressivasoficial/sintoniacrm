/**
 * clientes-menu: Matriz RFV (Clientes › Matriz RFV).
 * R = Recência (dias desde a última visita/compra), F = Frequência (quantas visitas/compras no período),
 * V = Valor (quanto gastou no período). Cada eixo ganha nota de 1 a 5 por quintis (os 20% melhores = 5).
 * Empates ficam com a mesma nota: os cortes são os valores dos percentis 20, 40, 60 e 80 (do jeito "nearest-rank")
 * e a nota conta quantos cortes o valor passa. Ex.: se 70% vieram 1 vez, todas essas ficam com F = 1.
 * F e V viram um eixo só (FV = média arredondada para baixo: só sobe quando os dois sobem); sem nenhum valor registrado, FV = F (a matriz usa só R e F).
 * O segmento sai da grade R × FV (cada segmento é um retângulo da grade, para o desenho da matriz).
 * Este arquivo é só cálculo (sem banco): a soma por cliente vem do SQL em rfv-fonte.ts.
 */

export type SegmentoId =
  | 'campeoes'
  | 'fieis'
  | 'promissores'
  | 'novos'
  | 'atencao'
  | 'quase_dormindo'
  | 'em_risco'
  | 'nao_pode_perder'
  | 'hibernando'
  | 'perdidos';

export interface DefSegmento {
  id: SegmentoId;
  nome: string;
  /** Cor de destaque do segmento (combina com a marca; funciona no claro e no escuro). */
  cor: string;
  /** Quem está aqui, em uma frase. */
  explicacao: string;
  /** O que fazer com elas. */
  acao: string;
  /** Faixa da grade: notas de R (de..até) e de FV (de..até). */
  r: [number, number];
  fv: [number, number];
}

/**
 * Ordem = prioridade de ação (quem pede atenção primeiro).
 * Grade (FV de cima para baixo, R da esquerda para a direita):
 *   FV5  não perder  não perder  fiéis     fiéis       campeões
 *   FV4  em risco    em risco    fiéis     fiéis       campeões
 *   FV3  em risco    em risco    atenção   promissores promissores
 *   FV2  perdidos    hibernando  q.dormindo promissores promissores
 *   FV1  perdidos    hibernando  q.dormindo novos       novos
 */
export const SEGMENTOS: readonly DefSegmento[] = [
  { id: 'nao_pode_perder', nome: 'Não pode perder', cor: '#db2777', r: [1, 2], fv: [5, 5], explicacao: 'Estavam entre as melhores clientes e não voltam há muito tempo.', acao: 'Ligue ou mande uma mensagem pessoal hoje. Descubra o que aconteceu.' },
  { id: 'em_risco', nome: 'Em risco', cor: '#ef4444', r: [1, 2], fv: [3, 4], explicacao: 'Vinham bastante e gastavam bem, mas sumiram.', acao: 'Mande uma mensagem de saudade e ofereça algo especial para voltar.' },
  { id: 'campeoes', nome: 'Campeões', cor: '#0bb589', r: [5, 5], fv: [4, 5], explicacao: 'Vieram há pouco, vêm sempre e gastam bem.', acao: 'Agradeça, trate como VIP e peça indicação de amigas e amigos.' },
  { id: 'fieis', nome: 'Fiéis', cor: '#106ebe', r: [3, 4], fv: [4, 5], explicacao: 'Voltam com frequência e gastam bem.', acao: 'Ofereça um pacote, plano ou programa de fidelidade.' },
  { id: 'atencao', nome: 'Precisam de atenção', cor: '#d99a00', r: [3, 3], fv: [3, 3], explicacao: 'Na média em tudo, mas já faz um tempo que não aparecem.', acao: 'Mande uma oferta por tempo limitado para marcar logo.' },
  { id: 'quase_dormindo', nome: 'Quase dormindo', cor: '#f97316', r: [3, 3], fv: [1, 2], explicacao: 'Vinham pouco e estão sumindo.', acao: 'Mande uma novidade ou dica útil com um convite para voltar.' },
  { id: 'promissores', nome: 'Promissores', cor: '#3aa0ff', r: [4, 5], fv: [2, 3], explicacao: 'Vieram há pouco e já voltaram ou gastaram um pouco.', acao: 'Convide para a próxima visita antes de esfriar.' },
  { id: 'novos', nome: 'Novos', cor: '#14b8c4', r: [4, 5], fv: [1, 1], explicacao: 'Primeira visita há pouco tempo.', acao: 'Mande um obrigado, pergunte como foi e facilite a segunda vez.' },
  { id: 'hibernando', nome: 'Hibernando', cor: '#7c8aa5', r: [2, 2], fv: [1, 2], explicacao: 'Vieram poucas vezes e faz tempo.', acao: 'Inclua numa transmissão com uma oferta para voltar.' },
  { id: 'perdidos', nome: 'Perdidos', cor: '#64748b', r: [1, 1], fv: [1, 2], explicacao: 'Vieram pouco e há muito tempo.', acao: 'Tente uma última campanha. Se não voltarem, foque nas outras.' },
];

const POR_ID = new Map(SEGMENTOS.map((s) => [s.id, s]));
export const segmentoPorId = (id: string): DefSegmento | undefined => POR_ID.get(id as SegmentoId);

/** Segmento da cliente pela nota de Recência (1–5) e de Frequência+Valor (1–5). */
export function segmentoDe(r: number, fv: number): SegmentoId {
  for (const s of SEGMENTOS) if (r >= s.r[0] && r <= s.r[1] && fv >= s.fv[0] && fv <= s.fv[1]) return s.id;
  return 'perdidos'; // nunca acontece com notas de 1 a 5 (a grade cobre as 25 casas)
}

export type Cortes = [number, number, number, number];

/** Valores dos percentis 20, 40, 60 e 80 ("nearest-rank": sempre um valor que existe na lista). */
export function cortesQuintis(valores: readonly number[]): Cortes {
  if (!valores.length) return [0, 0, 0, 0];
  const s = [...valores].sort((a, b) => a - b);
  const p = (q: number) => s[Math.min(s.length - 1, Math.max(0, Math.ceil(q * s.length) - 1))]!;
  return [p(0.2), p(0.4), p(0.6), p(0.8)];
}

/** Nota 1–5 quando mais é melhor (frequência, valor): 1 + quantos cortes o valor passa. */
export const notaMaior = (x: number, c: Cortes): number => 1 + c.filter((l) => x > l).length;
/** Nota 1–5 quando menos é melhor (dias sem vir): 5 − quantos cortes o valor passa. */
export const notaMenor = (x: number, c: Cortes): number => 5 - c.filter((l) => x > l).length;

export interface LinhaRfv {
  /** Quem é (telefone normalizado; 'c:<id>' quando a conversa não tem telefone). */
  chave: string;
  nome: string | null;
  telefone: string | null;
  /** A conversa mais recente da cliente (null = só existe na base importada, ainda sem conversa). */
  conversaId: string | null;
  unidade: string | null;
  /** Dia da última visita/compra (AAAA-MM-DD, horário da Bahia). */
  ultima: string;
  /** Quantas visitas/compras no período. */
  visitas: number;
  /** Quanto gastou no período (R$; 0 = sem valor registrado). */
  valor: number;
}

export interface ClienteRfv extends LinhaRfv {
  diasSem: number;
  r: number;
  f: number;
  /** null quando a matriz está sem valor (só R e F). */
  v: number | null;
  fv: number;
  segmento: SegmentoId;
}

export interface ResumoSegmento {
  id: SegmentoId;
  nome: string;
  cor: string;
  explicacao: string;
  acao: string;
  r: [number, number];
  fv: [number, number];
  qtd: number;
  /** % das clientes analisadas (inteiro). */
  pct: number;
  valor: number;
  visitas: number;
}

export interface ResultadoRfv {
  total: number;
  /** Nenhuma cliente tem valor registrado: a matriz usa só Recência e Frequência. */
  semValor: boolean;
  comValor: number;
  valorTotal: number;
  visitasTotal: number;
  /** Clientes com mais de uma visita no período. */
  voltaram: number;
  cortes: { r: Cortes; f: Cortes; v: Cortes | null };
  /** Eixos em que todas as clientes são iguais (nota 3 para todas). */
  iguais: { r: boolean; f: boolean; v: boolean };
  segmentos: ResumoSegmento[];
  clientes: ClienteRfv[];
}

const DIA_MS = 86_400_000;
const diaUTC = (iso: string) => Date.UTC(Number(iso.slice(0, 4)), Number(iso.slice(5, 7)) - 1, Number(iso.slice(8, 10)));
/** Dias inteiros entre dois dias (AAAA-MM-DD). */
export const diasEntre = (de: string, ate: string): number => Math.max(0, Math.round((diaUTC(ate) - diaUTC(de)) / DIA_MS));
const centavos = (x: number) => Math.round(x * 100) / 100;

/** Notas, segmentos e o resumo de cada segmento. `hoje` em AAAA-MM-DD (horário da Bahia). */
export function calcularRfv(linhas: readonly LinhaRfv[], hoje: string): ResultadoRfv {
  const base = linhas.filter((l) => l.visitas > 0);
  const dias = base.map((l) => diasEntre(l.ultima, hoje));
  const comValor = base.filter((l) => l.valor > 0).length;
  const semValor = comValor === 0;
  const cortes = {
    r: cortesQuintis(dias),
    f: cortesQuintis(base.map((l) => l.visitas)),
    v: semValor ? null : cortesQuintis(base.map((l) => l.valor)),
  };
  // Eixo em que todas são iguais (ex.: todas vieram 1 vez) não separa ninguém: nota 3 (o meio) para todas.
  const igual = (xs: number[]) => xs.length > 0 && xs.every((x) => x === xs[0]);
  const plano = { r: igual(dias), f: igual(base.map((l) => l.visitas)), v: igual(base.map((l) => l.valor)) };
  const clientes: ClienteRfv[] = base.map((l, i) => {
    const r = plano.r ? 3 : notaMenor(dias[i]!, cortes.r);
    const f = plano.f ? 3 : notaMaior(l.visitas, cortes.f);
    const v = cortes.v ? (plano.v ? 3 : notaMaior(l.valor, cortes.v)) : null;
    const fv = v === null ? f : Math.floor((f + v) / 2);
    return { ...l, valor: centavos(l.valor), diasSem: dias[i]!, r, f, v, fv, segmento: segmentoDe(r, fv) };
  });
  clientes.sort((a, b) => b.valor - a.valor || b.visitas - a.visitas || a.diasSem - b.diasSem || (a.nome ?? '').localeCompare(b.nome ?? '', 'pt-BR') || a.chave.localeCompare(b.chave));
  const segmentos = SEGMENTOS.map((s) => {
    const daqui = clientes.filter((c) => c.segmento === s.id);
    return {
      id: s.id, nome: s.nome, cor: s.cor, explicacao: s.explicacao, acao: s.acao, r: s.r, fv: s.fv,
      qtd: daqui.length,
      pct: clientes.length ? Math.round((daqui.length * 100) / clientes.length) : 0,
      valor: centavos(daqui.reduce((x, c) => x + c.valor, 0)),
      visitas: daqui.reduce((x, c) => x + c.visitas, 0),
    };
  });
  return {
    total: clientes.length,
    semValor,
    comValor,
    valorTotal: centavos(clientes.reduce((x, c) => x + c.valor, 0)),
    visitasTotal: clientes.reduce((x, c) => x + c.visitas, 0),
    voltaram: clientes.filter((c) => c.visitas > 1).length,
    cortes,
    iguais: plano,
    segmentos,
    clientes,
  };
}

/** Os dias (MM-DD) dos próximos `n` dias a partir de `hoje` (AAAA-MM-DD). 29/02 entra junto com 28/02 em ano comum. */
export function diasMMDD(hoje: string, n: number): string[] {
  const out: string[] = [];
  const t0 = diaUTC(hoje);
  for (let i = 0; i < n; i++) {
    const d = new Date(t0 + i * DIA_MS);
    const mmdd = `${String(d.getUTCMonth() + 1).padStart(2, '0')}-${String(d.getUTCDate()).padStart(2, '0')}`;
    out.push(mmdd);
    const ano = d.getUTCFullYear();
    const bissexto = (ano % 4 === 0 && ano % 100 !== 0) || ano % 400 === 0;
    if (mmdd === '02-28' && !bissexto) out.push('02-29');
  }
  return out;
}

/** Em quantos dias é o próximo aniversário (0 = hoje) e quantos anos a pessoa faz. */
export function proximoAniversario(nascimento: string, hoje: string): { emDias: number; dia: string; idade: number | null } {
  const ano = Number(hoje.slice(0, 4));
  const mmdd = nascimento.slice(5, 10);
  const valido = (a: number) => {
    const bissexto = (a % 4 === 0 && a % 100 !== 0) || a % 400 === 0;
    return mmdd === '02-29' && !bissexto ? `${a}-02-28` : `${a}-${mmdd}`;
  };
  let dia = valido(ano);
  if (dia < hoje) dia = valido(ano + 1);
  const nasc = Number(nascimento.slice(0, 4));
  const idade = nasc >= 1900 ? Number(dia.slice(0, 4)) - nasc : null;
  return { emDias: diasEntre(hoje, dia), dia, idade: idade !== null && idade > 0 && idade < 130 ? idade : null };
}
