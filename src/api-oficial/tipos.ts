import { z } from 'zod';

/**
 * api-oficial: modelos do WhatsApp oficial (Cloud API da Meta, sem BSP).
 *
 * - Catálogo dos modelos de cada número (a WABA da unidade): nome, categoria, idioma, situação e motivo da recusa.
 * - Ligações "finalidade → modelo": quando o follow-up, a confirmação de agenda, as automações (pós-venda) ou a IA
 *   precisam escrever para quem está fora da janela de 24 h, sai o modelo aprovado ligado àquela mensagem.
 * - Estimativa de custo do mês: mensagens por categoria × tarifa editável.
 */

/** De onde vem o valor de cada {{1}}, {{2}}... na hora do envio automático. */
export const FONTES = ['primeiro_nome', 'nome', 'data', 'hora', 'unidade', 'servico', 'profissional', 'atendente', 'empresa'] as const;
export type Fonte = (typeof FONTES)[number];
export const NOME_FONTE: Record<Fonte, string> = {
  primeiro_nome: 'Primeiro nome da cliente',
  nome: 'Nome completo da cliente',
  data: 'Data do horário',
  hora: 'Hora do horário',
  unidade: 'Unidade',
  servico: 'Serviço',
  profissional: 'Profissional',
  atendente: 'Quem atende',
  empresa: 'Nome da empresa',
};

/** Situação do modelo na Meta, em português (o mesmo das Transmissões). */
export type Situacao = 'aprovado' | 'pendente' | 'rejeitado' | 'pausado' | 'desativado';
export function situacaoDaMeta(s: string): Situacao {
  const x = s.toUpperCase();
  if (x === 'APPROVED') return 'aprovado';
  if (x === 'REJECTED') return 'rejeitado';
  if (x === 'PAUSED') return 'pausado';
  if (x === 'DISABLED' || x === 'DELETED' || x === 'ARCHIVED') return 'desativado';
  return 'pendente';
}
export const NOME_SITUACAO: Record<Situacao, string> = { aprovado: 'Aprovado', pendente: 'Em análise', rejeitado: 'Recusado', pausado: 'Pausado', desativado: 'Desativado' };

/** Motivos de recusa da Meta (rejected_reason), em português simples. */
const MOTIVOS: Record<string, string> = {
  ABUSIVE_CONTENT: 'conteúdo considerado abusivo',
  INVALID_FORMAT: 'formato inválido (confira as variáveis e os exemplos)',
  PROMOTIONAL: 'tom de venda num modelo de utilidade: mude para Marketing ou tire a oferta',
  TAG_CONTENT_MISMATCH: 'o texto não combina com a categoria escolhida',
  INCORRECT_CATEGORY: 'categoria errada para este texto',
  SCAM: 'parece golpe (evite links encurtados e pedidos de dados)',
  NONE: '',
};
export function motivoEmPortugues(m: string | null | undefined): string | null {
  if (!m) return null;
  const t = MOTIVOS[m.toUpperCase()];
  if (t === '') return null;
  return t ?? m;
}

/** Nome do modelo pela regra da Meta: minúsculas, números e "_". */
export const nomeDeModelo = (s: string): string =>
  s
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9_]+/g, '_')
    .replace(/_+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 512);

/** Números das variáveis do corpo ({{1}}, {{2}}...), sem repetir, em ordem. */
export const variaveisDoCorpo = (corpo: string): number[] => [...new Set([...corpo.matchAll(/\{\{\s*(\d+)\s*\}\}/g)].map((x) => Number(x[1])))].sort((a, b) => a - b);

const Botao = z.object({ texto: z.string().trim().min(1, 'Escreva o texto do botão.').max(25, 'Botão com até 25 letras.') });

/** O que a tela manda para criar (ou editar) um modelo. */
export const ModeloForm = z.object({
  nome: z.string().trim().min(1, 'Dê um nome ao modelo.').max(512).transform(nomeDeModelo),
  categoria: z.enum(['MARKETING', 'UTILITY']),
  idioma: z.string().trim().regex(/^[a-z]{2}(_[A-Z]{2})?$/, 'Idioma inválido.').default('pt_BR'),
  cabecalho: z.string().trim().max(60, 'Título com até 60 letras.').optional(),
  corpo: z.string().trim().min(1, 'Escreva o texto da mensagem.').max(1024, 'Texto com até 1.024 letras.'),
  /** Exemplo de cada variável (a Meta exige). */
  exemplos: z.array(z.string().trim().max(200)).max(20).default([]),
  rodape: z.string().trim().max(60, 'Rodapé com até 60 letras.').optional(),
  /** Botões de resposta rápida (até 3 por aqui). */
  botoes: z.array(Botao).max(3, 'Até 3 botões.').default([]),
  /** Unidade (número) onde criar; sem ela, em todas as que têm a API oficial. */
  unidade: z.string().trim().max(40).optional(),
});
export type ModeloForm = z.infer<typeof ModeloForm>;

/** Confere as regras da Meta que dá para conferir antes de mandar. */
export function conferirModelo(m: ModeloForm): string | null {
  if (!m.nome) return 'Dê um nome ao modelo (letras minúsculas, números e _).';
  const vars = variaveisDoCorpo(m.corpo);
  for (const [i, n] of vars.entries()) if (n !== i + 1) return 'As variáveis precisam ser {{1}}, {{2}}, {{3}}... em sequência.';
  if (m.exemplos.slice(0, vars.length).filter((x) => x.trim()).length < vars.length) return `Dê um exemplo para cada variável (são ${vars.length}).`;
  const t = m.corpo.trim();
  if (/^\{\{\s*\d+\s*\}\}/.test(t) || /\{\{\s*\d+\s*\}\}[\s.!?]*$/.test(t)) return 'A Meta não aceita variável no começo nem no fim do texto: escreva algo antes e depois.';
  if (/\{\{\s*\d+\s*\}\}\s*\{\{\s*\d+\s*\}\}/.test(t)) return 'Duas variáveis juntas não passam: escreva algo entre elas.';
  if (new Set(m.botoes.map((b) => b.texto.toLowerCase())).size < m.botoes.length) return 'Os botões precisam ter textos diferentes.';
  return null;
}

/** Componentes no formato da Graph API. */
export function componentesDe(m: ModeloForm): unknown[] {
  const vars = variaveisDoCorpo(m.corpo);
  const c: unknown[] = [];
  if (m.cabecalho) c.push({ type: 'HEADER', format: 'TEXT', text: m.cabecalho });
  c.push({ type: 'BODY', text: m.corpo, ...(vars.length ? { example: { body_text: [m.exemplos.slice(0, vars.length)] } } : {}) });
  if (m.rodape) c.push({ type: 'FOOTER', text: m.rodape });
  if (m.botoes.length) c.push({ type: 'BUTTONS', buttons: m.botoes.map((b) => ({ type: 'QUICK_REPLY', text: b.texto })) });
  return c;
}

type Comp = { type?: string; format?: string; text?: string; buttons?: Array<{ type?: string; text?: string }>; example?: { body_text?: string[][] } };
/** O contrário: lê os componentes da Meta para a tela. */
export function lerComponentes(componentes: unknown): { cabecalho: string | null; corpo: string; rodape: string | null; botoes: string[]; exemplos: string[] } {
  const lista = (Array.isArray(componentes) ? componentes : []) as Comp[];
  const tipo = (t: string) => lista.find((x) => String(x.type ?? '').toUpperCase() === t);
  const cab = tipo('HEADER');
  const corpo = tipo('BODY');
  return {
    cabecalho: cab && (cab.format ?? 'TEXT').toUpperCase() === 'TEXT' ? (cab.text ?? null) : null,
    corpo: corpo?.text ?? '',
    rodape: tipo('FOOTER')?.text ?? null,
    botoes: (tipo('BUTTONS')?.buttons ?? []).map((b) => b.text ?? '').filter(Boolean),
    exemplos: corpo?.example?.body_text?.[0] ?? [],
  };
}

/** Modelo guardado no catálogo da Sintonia (cópia do que está na Meta). */
export interface ModeloGuardado {
  unidade: string;
  nome: string;
  idioma: string;
  categoria: string;
  situacao: Situacao;
  motivo: string | null;
  componentes: unknown[];
  metaId: string | null;
  criadoPor: string | null;
  atualizadoEm: Date;
}

/** Ligação "mensagem automática → modelo aprovado". */
export const Ligacao = z.object({
  finalidade: z.string().trim().min(1).max(200),
  modelo: z.string().trim().min(1).max(512).transform(nomeDeModelo),
  idioma: z.string().trim().default('pt_BR'),
  /** Fonte de cada variável, na ordem ({{1}} = variaveis[0]). */
  variaveis: z.array(z.enum(FONTES)).max(20).default([]),
});
export type Ligacao = z.infer<typeof Ligacao>;

/** Mensagem automática que pode usar um modelo fora da janela de 24 h (a tela lista). */
export interface Finalidade {
  id: string;
  grupo: string;
  nome: string;
  /** O texto que sai hoje dentro da janela (para comparar). */
  texto?: string;
  /** Variáveis que fazem sentido aqui (a tela sugere). */
  fontes: Fonte[];
}

/** As finalidades fixas da Sintonia (as de cadências e automações vêm de fora). */
export const FINALIDADES_FIXAS: Finalidade[] = [
  { id: 'confirmacao', grupo: 'Confirmação de agenda', nome: 'Confirmação de presença (antes do horário)', fontes: ['data', 'hora', 'unidade', 'primeiro_nome', 'servico'] },
  { id: 'lembrete', grupo: 'Confirmação de agenda', nome: 'Lembrete do dia', fontes: ['primeiro_nome', 'hora', 'unidade', 'servico'] },
  { id: 'lembrete_confirmado', grupo: 'Confirmação de agenda', nome: 'Lembrete do dia (ela já confirmou)', fontes: ['primeiro_nome', 'hora', 'unidade', 'servico'] },
  { id: 'ia:followup_1d', grupo: 'IA (follow-up antigo)', nome: 'IA: retomar a conversa (1 dia)', fontes: ['primeiro_nome', 'unidade'] },
  { id: 'ia:followup_3d', grupo: 'IA (follow-up antigo)', nome: 'IA: último follow-up (3 dias)', fontes: ['primeiro_nome', 'unidade'] },
  { id: 'ia:lembrete_vespera', grupo: 'IA (follow-up antigo)', nome: 'IA: lembrete na véspera do horário', fontes: ['primeiro_nome', 'data', 'hora', 'unidade'] },
  { id: 'ia:lembrete_2h', grupo: 'IA (follow-up antigo)', nome: 'IA: lembrete 2 horas antes', fontes: ['primeiro_nome', 'hora', 'unidade'] },
];

/** Valores das variáveis para preencher o modelo (o que cada envio automático conhece). */
export type ValoresVariaveis = Partial<Record<Fonte, string | null | undefined>>;

/** Preenche as variáveis na ordem da ligação. Valor vazio: a Meta recusa, então devolve o que faltou. */
export function parametrosDe(fontes: Fonte[], v: ValoresVariaveis): { ok: true; parametros: string[] } | { ok: false; falta: Fonte } {
  const nome = String(v.nome ?? '').trim();
  const valores: ValoresVariaveis = { ...v, primeiro_nome: (v.primeiro_nome ?? nome.split(/\s+/)[0]) || 'tudo bem', nome: nome || 'cliente' };
  const parametros: string[] = [];
  for (const f of fontes) {
    // A Meta não aceita quebra de linha, tabulação nem mais de 4 espaços seguidos num parâmetro.
    const t = String(valores[f] ?? '').replace(/[\r\n\t]+/g, ' ').replace(/ {4,}/g, '   ').trim();
    if (!t) return { ok: false, falta: f };
    parametros.push(t.slice(0, 1000));
  }
  return { ok: true, parametros };
}

// ---------------------------------------------------------------- custo

export type CategoriaCusto = 'marketing' | 'utilidade' | 'servico' | 'autenticacao';
export const CATEGORIA_DA_META: Record<string, CategoriaCusto> = { MARKETING: 'marketing', UTILITY: 'utilidade', AUTHENTICATION: 'autenticacao', SERVICE: 'servico' };

/** Tarifas do Brasil (R$ por mensagem). Editáveis na tela: a Meta muda de tempos em tempos. */
export const Tarifas = z.object({
  marketing: z.number().min(0).max(10).default(0.3217),
  utilidade: z.number().min(0).max(10).default(0.035),
  servico: z.number().min(0).max(10).default(0.035),
  autenticacao: z.number().min(0).max(10).default(0.035),
  /** Mensagens de serviço grátis por número, por mês. */
  servicoGratis: z.number().int().min(0).max(1_000_000).default(1000),
  /** Utilidade dentro da janela de 24 h não é cobrada pela Meta. */
  utilidadeNaJanelaGratis: z.boolean().default(true),
});
export type Tarifas = z.infer<typeof Tarifas>;
export const tarifasPadrao = (): Tarifas => Tarifas.parse({});

export interface ContagemEnvios {
  canalId: string;
  unidade: string;
  categoria: CategoriaCusto;
  dentroJanela: boolean;
  quantidade: number;
}

export interface LinhaCusto {
  categoria: CategoriaCusto;
  enviadas: number;
  cobradas: number;
  tarifa: number;
  valor: number;
}

/** Estimativa: cobradas × tarifa, por categoria. Serviço tem a franquia por número; utilidade na janela pode ser grátis. */
export function calcularCusto(contagens: ContagemEnvios[], t: Tarifas): { linhas: LinhaCusto[]; total: number } {
  const linhas: LinhaCusto[] = (['marketing', 'utilidade', 'servico', 'autenticacao'] as const).map((categoria) => ({ categoria, enviadas: 0, cobradas: 0, tarifa: t[categoria], valor: 0 }));
  const linha = (c: CategoriaCusto) => linhas.find((l) => l.categoria === c)!;
  const servicoPorNumero = new Map<string, number>();
  for (const x of contagens) {
    const l = linha(x.categoria);
    l.enviadas += x.quantidade;
    if (x.categoria === 'servico') servicoPorNumero.set(x.canalId, (servicoPorNumero.get(x.canalId) ?? 0) + x.quantidade);
    else if (x.categoria === 'utilidade' && x.dentroJanela && t.utilidadeNaJanelaGratis) continue;
    else l.cobradas += x.quantidade;
  }
  for (const n of servicoPorNumero.values()) linha('servico').cobradas += Math.max(0, n - t.servicoGratis);
  for (const l of linhas) l.valor = Math.round(l.cobradas * l.tarifa * 100) / 100;
  return { linhas: linhas.filter((l) => l.enviadas > 0 || l.categoria !== 'autenticacao'), total: Math.round(linhas.reduce((s, l) => s + l.valor, 0) * 100) / 100 };
}
