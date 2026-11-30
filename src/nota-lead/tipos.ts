import { z } from 'zod';

/**
 * nota-lead (dono 30/11, modelo 4 "Chama e gelo"): tipos e configuração.
 * - Nota de 0 a 100 e calor: quente (chama cheia), morno (chama vazada), frio (floco de gelo).
 * - Próximo passo curto ("Mandar horários de sábado") com quando ("hoje", "amanhã"…) e um motivo curto.
 * O calor sai da nota pelos limites da configuração (a empresa ajusta o que é quente e morno).
 */

export const CALORES = ['quente', 'morno', 'frio'] as const;
export type Calor = (typeof CALORES)[number];

export const QUANDOS = ['agora', 'hoje', 'amanha', 'esta_semana', 'sem_pressa'] as const;
export type Quando = (typeof QUANDOS)[number];
export const NOME_QUANDO: Record<Quando, string> = { agora: 'agora', hoje: 'hoje', amanha: 'amanhã', esta_semana: 'esta semana', sem_pressa: 'sem pressa' };

export const MODELOS_NOTA = ['claude-haiku-5-5', 'claude-sonnet-5-5', 'claude-opus-5-5'] as const;

const Base = z.object({
  /** Liga ou desliga a nota inteira (desligada: nada aparece e a IA não é chamada). */
  ligado: z.boolean().default(true),
  /** Onde aparece. */
  lista: z.boolean().default(true),
  pipeline: z.boolean().default(true),
  conversa: z.boolean().default(true),
  /** Nota a partir da qual é quente / morno (abaixo do morno é frio). */
  quente: z.number().int().min(1).max(100).default(70),
  morno: z.number().int().min(0).max(99).default(40),
  /** Avaliações da IA por conversa por dia. */
  porDia: z.number().int().min(1).max(50).default(6),
  /** Espera sem mensagem nova antes de avaliar (minutos). */
  esperaMin: z.number().int().min(0).max(60).default(2),
  modelo: z.enum(MODELOS_NOTA).default('claude-haiku-5-5'),
  /** Com a IA desligada (sem chave ou Serena pausada): calor básico por regra (tempo, etapa e palavras). */
  reservaSemIa: z.boolean().default(false),
});
export const ConfigNota = Base.refine((c) => c.morno < c.quente, { message: 'O limite de morno precisa ser menor que o de quente.', path: ['morno'] });
export type ConfigNota = z.infer<typeof Base>;
export const CONFIG_NOTA_PADRAO: ConfigNota = Base.parse({});
/** Alteração vinda da tela (só os campos que mudaram). */
export const AlteracaoNota = Base.partial().strict();

/** Lê o que está no banco sem quebrar: campo estranho ou fora do limite volta ao padrão. */
export function normalizarConfig(bruto: unknown): ConfigNota {
  const o = bruto && typeof bruto === 'object' ? (bruto as Record<string, unknown>) : {};
  const saida: Record<string, unknown> = { ...CONFIG_NOTA_PADRAO };
  for (const [k, campo] of Object.entries(Base.shape)) {
    const r = (campo as z.ZodTypeAny).safeParse(o[k]);
    if (r.success && o[k] !== undefined) saida[k] = r.data;
  }
  const c = saida as ConfigNota;
  if (c.morno >= c.quente) return { ...c, quente: CONFIG_NOTA_PADRAO.quente, morno: CONFIG_NOTA_PADRAO.morno };
  return c;
}

export const calorDaNota = (nota: number, c: Pick<ConfigNota, 'quente' | 'morno'>): Calor => (nota >= c.quente ? 'quente' : nota >= c.morno ? 'morno' : 'frio');

/** O que fica guardado de cada conversa. */
export interface NotaLead {
  conversaId: string;
  empresaId: string;
  nota: number;
  calor: Calor;
  motivo: string;
  passo: string;
  passoQuando: Quando | null;
  passoFeitoEm: Date | null;
  passoFeitoPor: string | null;
  origem: 'ia' | 'regra';
  avaliadaEm: Date;
}

/** O que vai para a tela (lista, Pipeline e conversa). Passo feito = sem passo. */
export interface NotaVisivel {
  nota: number;
  calor: Calor;
  motivo: string;
  passo: string | null;
  quando: string | null;
  origem: 'ia' | 'regra';
  em: string;
}

export function visivel(n: NotaLead): NotaVisivel {
  return {
    nota: n.nota,
    calor: n.calor,
    motivo: n.motivo,
    passo: n.passo && !n.passoFeitoEm ? n.passo : null,
    quando: n.passo && !n.passoFeitoEm && n.passoQuando ? NOME_QUANDO[n.passoQuando] : null,
    origem: n.origem,
    em: n.avaliadaEm.toISOString(),
  };
}

/** Resposta do avaliador (IA ou regra). O calor é calculado depois, pelos limites da empresa. */
export interface Avaliacao {
  nota: number;
  motivo: string;
  passo: string;
  quando: Quando;
}

export const curto = (t: string, max: number) => {
  const s = String(t ?? '').replace(/\s+/g, ' ').trim();
  return s.length > max ? s.slice(0, max - 1).trimEnd() + '…' : s;
};
