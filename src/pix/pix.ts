import { randomBytes, randomUUID } from 'node:crypto';
import type pg from 'pg';
import { z } from 'zod';
import type { Conversa, Mensagem } from '../domain.js';
import { chaveParaLer, ErroPix, gerarBrCode, NOME_TIPO_CHAVE, normalizarChave, textoPix, TIPOS_CHAVE, type TipoChave } from './brcode.js';
import { qrPng } from './qrcode.js';

/**
 * pix-sinal (modelo 1 "Pelo clipe", escolhido pelo dono 30/11): cobrar o sinal por Pix dentro da conversa.
 *
 * - A equipe (ou a IA, se a empresa deixar) escolhe o valor e a descrição; a cliente recebe (1) o texto com valor,
 *   descrição, quem recebe e a chave e (2) logo depois uma mensagem SÓ com o código Pix Copia e Cola (fácil de copiar).
 *   Opcional: (3) a imagem do QR Code. Instagram/Messenger: só texto.
 * - O código é o BR Code do Banco Central, gerado aqui (src/pix/brcode.ts), com a chave da unidade da conversa.
 * - Na Sintonia vira um cartão "Pix do sinal" com a situação: Aguardando → Pago às HH:MM (ou Cancelado / Vencido).
 * - "Pago": (a) a equipe toca "Marcar como pago"; (b) a cliente manda o comprovante (foto/PDF) e a IA lê e confere
 *   valor e quem recebe: se bate, aparece "Comprovante confere: Confirmar pago" (só marca sozinho com "confirmar
 *   sozinho" ligado); (c) um provedor de pagamento futuro avisa pelo webhook (interface ProvedorPagamento, sem
 *   nenhum provedor ligado por enquanto).
 * - Ao pagar, opcionalmente o negócio vai para a etapa escolhida (ex.: "Agendado").
 * Tudo configurável em Empresa › Pix do sinal (por unidade: chave, nome e cidade de quem recebe).
 */

export const SITUACOES_PIX = ['aguardando', 'pago', 'cancelado', 'vencido'] as const;
export type SituacaoPix = (typeof SITUACOES_PIX)[number];

/** Quem recebe numa unidade (ou o padrão da empresa, chave "_padrao"). */
export interface RecebedorPix {
  tipoChave: TipoChave;
  chave: string;
  nome: string;
  cidade: string;
}

export const PADRAO = '_padrao';

export interface ConfigPix {
  ligado: boolean;
  /** Por unidade; `_padrao` vale para unidade sem chave própria e conversa sem unidade. */
  recebedores: Record<string, RecebedorPix>;
  /** Valores prontos na folha "Cobrar sinal" (o valor do negócio entra junto, quando houver). */
  valoresSugeridos: number[];
  /** Valor que já vem escolhido (null = o primeiro sugerido). */
  sinalPadrao: number | null;
  /** Texto da 1ª mensagem, com variáveis: {nome} {valor} {descricao} {recebedor} {chave} {tipo_chave} {unidade}. */
  mensagem: string;
  /** Manda também a imagem do QR Code (só WhatsApp). */
  mandarQr: boolean;
  /** Em quantas horas o Pix vence sem pagamento (0 = não vence). */
  prazoHoras: number;
  /**
   * Ao pagar, o negócio vai para: `agendado_unidade` = o "Agendado" da unidade da conversa (no funil do sistema há
   * um por unidade que agenda: "Agendado Norte", "Agendado Sumaré"; com uma unidade só, o "Agendado"); `fixa` = a
   * etapa escolhida; null = não mexe.
   */
  etapaAoPagar: AlvoEtapaPix | null;
  /** A IA lê o comprovante que a cliente manda e confere valor e quem recebe. */
  conferirComprovante: boolean;
  /** Comprovante que confere já marca "Pago" sem a equipe confirmar (padrão: não). */
  confirmarSozinho: boolean;
  /** A IA de atendimento pode mandar a cobrança (ferramenta cobrar_sinal_pix). Padrão: não. */
  iaPodeCobrar: boolean;
}

export type AlvoEtapaPix = { tipo: 'agendado_unidade' } | { tipo: 'fixa'; funilId: string; etapaId: string };

export const MENSAGEM_PADRAO = 'Oi {nome}! {descricao}: *{valor}* pelo Pix 💙\nÉ só copiar o código da próxima mensagem e colar no app do banco, em *Pix Copia e Cola*.\nOu use a chave {tipo_chave} *{chave}* · {recebedor}';

export const CONFIG_PADRAO: ConfigPix = {
  ligado: false,
  recebedores: {},
  valoresSugeridos: [50, 100],
  sinalPadrao: 100,
  mensagem: MENSAGEM_PADRAO,
  mandarQr: false,
  prazoHoras: 24,
  etapaAoPagar: { tipo: 'agendado_unidade' },
  conferirComprovante: true,
  confirmarSozinho: false,
  iaPodeCobrar: false,
};

export const VARIAVEIS_MENSAGEM = ['nome', 'valor', 'descricao', 'recebedor', 'chave', 'tipo_chave', 'unidade'] as const;

// ------------------------------------------------------------------ validação (zod)

export const Valor = z.number().finite().min(0.01, 'O valor precisa ser maior que zero.').max(100_000, 'Valor alto demais para um sinal.').transform((v) => Math.round(v * 100) / 100);
const UnidadeChave = z.string().trim().min(1).max(60).regex(/^[\w-]+$/);

export const EntradaRecebedor = z
  .object({
    tipoChave: z.enum(TIPOS_CHAVE),
    chave: z.string().trim().min(1, 'Informe a chave Pix.').max(120),
    nome: z.string().trim().min(2, 'Informe o nome de quem recebe.').max(60),
    cidade: z.string().trim().min(2, 'Informe a cidade de quem recebe.').max(60),
  })
  .strict();

export const EntradaConfig = z
  .object({
    ligado: z.boolean(),
    /** Unidade sem item = sem chave própria; null apaga a chave dela. */
    recebedores: z.record(UnidadeChave, EntradaRecebedor.nullable()),
    valoresSugeridos: z.array(Valor).max(6),
    sinalPadrao: Valor.nullable(),
    mensagem: z.string().trim().min(5, 'Escreva a mensagem.').max(1000),
    mandarQr: z.boolean(),
    prazoHoras: z.number().int().min(0).max(24 * 30),
    etapaAoPagar: z
      .discriminatedUnion('tipo', [
        z.object({ tipo: z.literal('agendado_unidade') }).strict(),
        z.object({ tipo: z.literal('fixa'), funilId: z.string().min(1).max(80), etapaId: z.string().min(1).max(80) }).strict(),
      ])
      .nullable(),
    conferirComprovante: z.boolean(),
    confirmarSozinho: z.boolean(),
    iaPodeCobrar: z.boolean(),
  })
  .partial()
  .strict();
export type EntradaConfig = z.infer<typeof EntradaConfig>;

export const EntradaCobranca = z
  .object({
    valor: Valor,
    descricao: z.string().trim().max(120).default(''),
  })
  .strict();

// ------------------------------------------------------------------ dados

export interface ComprovantePix {
  mensagemId: string;
  /** Valor e quem recebe batem com o Pix. */
  confere: boolean;
  valor: number | null;
  recebedor: string | null;
  chave: string | null;
  /** Frase curta para a equipe ("Valor R$ 50,00, esperado R$ 100,00"). */
  motivo: string;
  lidoEm: Date;
}

export interface CobrancaPix {
  id: string;
  empresaId: string;
  conversaId: string;
  unidade: string;
  valor: number;
  descricao: string;
  tipoChave: TipoChave;
  chave: string;
  recebedor: string;
  cidade: string;
  txid: string;
  codigo: string;
  situacao: SituacaoPix;
  /** Mensagens enviadas (texto, código e, se houver, QR), na ordem. A 1ª vira o cartão na conversa. */
  mensagemIds: string[];
  criadaEm: Date;
  criadaPor: string;
  criadaPorId: string | null;
  venceEm: Date | null;
  pagoEm: Date | null;
  pagoPor: string | null;
  /** equipe = "Marcar como pago"; comprovante = confirmado pelo comprovante; provedor = aviso do banco/sistema. */
  pagoComo: 'equipe' | 'comprovante' | 'provedor' | null;
  canceladoEm: Date | null;
  canceladoPor: string | null;
  comprovante: ComprovantePix | null;
  /** Mensagens da cliente já lidas como possível comprovante (não lê duas vezes). */
  lidas: string[];
  /** Nome da etapa para onde o negócio foi ao pagar ("Agendado"). */
  etapaAoPagar: string | null;
}

export type NovaCobranca = Omit<CobrancaPix, 'situacao' | 'pagoEm' | 'pagoPor' | 'pagoComo' | 'canceladoEm' | 'canceladoPor' | 'comprovante' | 'lidas' | 'etapaAoPagar'>;
export type MudancaPix = Partial<Pick<CobrancaPix, 'situacao' | 'pagoEm' | 'pagoPor' | 'pagoComo' | 'canceladoEm' | 'canceladoPor' | 'comprovante' | 'lidas' | 'etapaAoPagar'>>;

export interface ArmazemPix {
  config(empresaId: string): Promise<ConfigPix>;
  salvarConfig(empresaId: string, c: ConfigPix, por: string): Promise<void>;
  criar(c: NovaCobranca): Promise<CobrancaPix>;
  obter(empresaId: string, id: string): Promise<CobrancaPix | undefined>;
  daConversa(empresaId: string, conversaId: string): Promise<CobrancaPix[]>;
  porTxid(empresaId: string, txid: string): Promise<CobrancaPix | undefined>;
  /** As que estão "aguardando" (para o relógio: vencer e ler comprovantes). */
  aguardando(limite: number): Promise<CobrancaPix[]>;
  /** Muda só se a situação atual for uma de `de` (evita marcar pago duas vezes). undefined = não mudou. */
  mudar(empresaId: string, id: string, de: readonly SituacaoPix[], m: MudancaPix): Promise<CobrancaPix | undefined>;
}

const copia = <T>(x: T): T => structuredClone(x);
const juntarConfig = (c: Partial<ConfigPix> | undefined): ConfigPix => {
  const r: ConfigPix = { ...CONFIG_PADRAO, ...(c ?? {}), recebedores: { ...(c?.recebedores ?? {}) } };
  const e = r.etapaAoPagar as { tipo?: string; funilId?: string; etapaId?: string } | null;
  if (e && !e.tipo && e.funilId && e.etapaId) r.etapaAoPagar = { tipo: 'fixa', funilId: e.funilId, etapaId: e.etapaId };
  return r;
};

/** O que moverEtapaPix precisa do Funis (src/funis/funis.ts). */
export interface FunisParaPix {
  tagDoSistema(etapa: 'agendada', unidade?: string | null): Promise<{ funil: { id: string }; tag: { id: string; nome: string } } | undefined>;
  mover(conversaId: string, funilId: string, etapaId: string | null, por: { nome: string; id?: string | null }): Promise<{ mudou: boolean }>;
  etapas(funilId: string): Promise<Array<{ id: string; nome: string }>>;
}

/**
 * Ao pagar: põe o negócio na etapa e devolve o nome REAL dela (o aviso "negócio foi para …").
 * "Agendado da unidade da conversa": acha pela unidade ("Agendado Norte" para a Norte, "Agendado Sumaré" para a
 * Sumaré; sem etapa da unidade, o "Agendado" geral).
 */
export async function moverEtapaPix(funis: FunisParaPix, c: Conversa, alvo: AlvoEtapaPix, por: string): Promise<string | null> {
  if (alvo.tipo === 'agendado_unidade') {
    const t = await funis.tagDoSistema('agendada', c.unidade || null);
    if (!t) return null;
    await funis.mover(c.id, t.funil.id, t.tag.id, { nome: por });
    return t.tag.nome;
  }
  const etapa = (await funis.etapas(alvo.funilId)).find((e) => e.id === alvo.etapaId);
  if (!etapa) return null;
  await funis.mover(c.id, alvo.funilId, alvo.etapaId, { nome: por });
  return etapa.nome;
}

export class ArmazemPixMemoria implements ArmazemPix {
  private readonly configs = new Map<string, ConfigPix>();
  private readonly linhas = new Map<string, CobrancaPix>();
  async config(empresaId: string) {
    return juntarConfig(copia(this.configs.get(empresaId)));
  }
  async salvarConfig(empresaId: string, c: ConfigPix) {
    this.configs.set(empresaId, copia(c));
  }
  async criar(n: NovaCobranca) {
    const c: CobrancaPix = { ...copia(n), situacao: 'aguardando', pagoEm: null, pagoPor: null, pagoComo: null, canceladoEm: null, canceladoPor: null, comprovante: null, lidas: [], etapaAoPagar: null };
    this.linhas.set(c.id, c);
    return copia(c);
  }
  async obter(empresaId: string, id: string) {
    const c = this.linhas.get(id);
    return c && c.empresaId === empresaId ? copia(c) : undefined;
  }
  async daConversa(empresaId: string, conversaId: string) {
    return [...this.linhas.values()].filter((c) => c.empresaId === empresaId && c.conversaId === conversaId).sort((a, b) => a.criadaEm.getTime() - b.criadaEm.getTime()).map(copia);
  }
  async porTxid(empresaId: string, txid: string) {
    const c = [...this.linhas.values()].find((x) => x.empresaId === empresaId && x.txid === txid);
    return c ? copia(c) : undefined;
  }
  async aguardando(limite: number) {
    return [...this.linhas.values()].filter((c) => c.situacao === 'aguardando').slice(0, limite).map(copia);
  }
  async mudar(empresaId: string, id: string, de: readonly SituacaoPix[], m: MudancaPix) {
    const c = this.linhas.get(id);
    if (!c || c.empresaId !== empresaId || !de.includes(c.situacao)) return undefined;
    Object.assign(c, copia(m));
    return copia(c);
  }
}

interface Linha {
  id: string;
  empresa_id: string;
  conversa_id: string;
  unidade: string;
  valor: string;
  descricao: string;
  tipo_chave: TipoChave;
  chave: string;
  recebedor: string;
  cidade: string;
  txid: string;
  codigo: string;
  situacao: SituacaoPix;
  mensagem_ids: string[];
  criada_em: Date;
  criada_por: string;
  criada_por_id: string | null;
  vence_em: Date | null;
  pago_em: Date | null;
  pago_por: string | null;
  pago_como: CobrancaPix['pagoComo'];
  cancelado_em: Date | null;
  cancelado_por: string | null;
  comprovante: (Omit<ComprovantePix, 'lidoEm'> & { lidoEm: string }) | null;
  lidas: string[];
  etapa_ao_pagar: string | null;
}
const daLinha = (l: Linha): CobrancaPix => ({
  id: l.id,
  empresaId: l.empresa_id,
  conversaId: l.conversa_id,
  unidade: l.unidade,
  valor: Number(l.valor),
  descricao: l.descricao,
  tipoChave: l.tipo_chave,
  chave: l.chave,
  recebedor: l.recebedor,
  cidade: l.cidade,
  txid: l.txid,
  codigo: l.codigo,
  situacao: l.situacao,
  mensagemIds: l.mensagem_ids ?? [],
  criadaEm: l.criada_em,
  criadaPor: l.criada_por,
  criadaPorId: l.criada_por_id,
  venceEm: l.vence_em,
  pagoEm: l.pago_em,
  pagoPor: l.pago_por,
  pagoComo: l.pago_como,
  canceladoEm: l.cancelado_em,
  canceladoPor: l.cancelado_por,
  comprovante: l.comprovante ? { ...l.comprovante, lidoEm: new Date(l.comprovante.lidoEm) } : null,
  lidas: l.lidas ?? [],
  etapaAoPagar: l.etapa_ao_pagar,
});
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const COLUNAS_MUDAVEIS: Record<keyof MudancaPix, string> = {
  situacao: 'situacao',
  pagoEm: 'pago_em',
  pagoPor: 'pago_por',
  pagoComo: 'pago_como',
  canceladoEm: 'cancelado_em',
  canceladoPor: 'cancelado_por',
  comprovante: 'comprovante',
  lidas: 'lidas',
  etapaAoPagar: 'etapa_ao_pagar',
};

export class ArmazemPixPostgres implements ArmazemPix {
  constructor(private readonly pool: pg.Pool) {}
  async config(empresaId: string) {
    const { rows } = await this.pool.query<{ config: Partial<ConfigPix> }>('select config from sintonia.pix_config where empresa_id = $1', [empresaId]);
    return juntarConfig(rows[0]?.config);
  }
  async salvarConfig(empresaId: string, c: ConfigPix, por: string) {
    await this.pool.query(
      `insert into sintonia.pix_config (empresa_id, config, atualizada_em, atualizada_por) values ($1, $2, now(), $3)
       on conflict (empresa_id) do update set config = excluded.config, atualizada_em = now(), atualizada_por = excluded.atualizada_por`,
      [empresaId, JSON.stringify(c), por],
    );
  }
  async criar(n: NovaCobranca) {
    const { rows } = await this.pool.query<Linha>(
      `insert into sintonia.pix_cobrancas (id, empresa_id, conversa_id, unidade, valor, descricao, tipo_chave, chave, recebedor, cidade, txid, codigo,
         situacao, mensagem_ids, criada_em, criada_por, criada_por_id, vence_em)
       values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,'aguardando',$13,$14,$15,$16,$17) returning *`,
      [n.id, n.empresaId, n.conversaId, n.unidade, n.valor, n.descricao, n.tipoChave, n.chave, n.recebedor, n.cidade, n.txid, n.codigo, n.mensagemIds, n.criadaEm, n.criadaPor, n.criadaPorId, n.venceEm],
    );
    return daLinha(rows[0]!);
  }
  async obter(empresaId: string, id: string) {
    if (!UUID.test(id)) return undefined;
    const { rows } = await this.pool.query<Linha>('select * from sintonia.pix_cobrancas where empresa_id = $1 and id = $2', [empresaId, id]);
    return rows[0] ? daLinha(rows[0]) : undefined;
  }
  async daConversa(empresaId: string, conversaId: string) {
    if (!UUID.test(conversaId)) return [];
    const { rows } = await this.pool.query<Linha>('select * from sintonia.pix_cobrancas where empresa_id = $1 and conversa_id = $2 order by criada_em', [empresaId, conversaId]);
    return rows.map(daLinha);
  }
  async porTxid(empresaId: string, txid: string) {
    const { rows } = await this.pool.query<Linha>('select * from sintonia.pix_cobrancas where empresa_id = $1 and txid = $2', [empresaId, txid]);
    return rows[0] ? daLinha(rows[0]) : undefined;
  }
  async aguardando(limite: number) {
    const { rows } = await this.pool.query<Linha>("select * from sintonia.pix_cobrancas where situacao = 'aguardando' order by criada_em limit $1", [limite]);
    return rows.map(daLinha);
  }
  async mudar(empresaId: string, id: string, de: readonly SituacaoPix[], m: MudancaPix) {
    if (!UUID.test(id)) return undefined;
    const sets: string[] = [];
    const vals: unknown[] = [empresaId, id, [...de]];
    for (const [k, v] of Object.entries(m) as Array<[keyof MudancaPix, unknown]>) {
      vals.push(k === 'comprovante' && v ? JSON.stringify(v) : v);
      sets.push(`${COLUNAS_MUDAVEIS[k]} = $${vals.length}`);
    }
    if (!sets.length) return this.obter(empresaId, id);
    const { rows } = await this.pool.query<Linha>(
      `update sintonia.pix_cobrancas set ${sets.join(', ')} where empresa_id = $1 and id = $2 and situacao = any($3) returning *`,
      vals,
    );
    return rows[0] ? daLinha(rows[0]) : undefined;
  }
}

// ------------------------------------------------------------------ leitura do comprovante e provedor futuro

/** O que a IA leu no comprovante (src/pix/comprovante.ts). */
export interface LeituraComprovante {
  ehComprovante: boolean;
  valor: number | null;
  recebedorNome: string | null;
  recebedorChave: string | null;
}
export type LeitorComprovante = (arquivo: { conteudo: Buffer; mimetype: string }) => Promise<LeituraComprovante>;

/**
 * Provedor de pagamento futuro (banco ou sistema que avisa quando o Pix cai). Nenhum está ligado ainda: quando a
 * empresa escolher um, basta implementar isto e registrar em `provedores`; o webhook /webhook/pix/:nome (fora do login, como os da Meta e da Evolution) chama
 * `lerWebhook` e cada pagamento achado pelo txid vira "Pago" (pagoComo = 'provedor').
 */
export interface ProvedorPagamento {
  readonly nome: string;
  /** Confere a assinatura e lê os pagamentos do aviso. Assinatura errada: lança erro (vira 401). */
  lerWebhook(corpo: unknown, cabecalhos: Record<string, string | string[] | undefined>): Promise<Array<{ txid: string; valor: number; pagoEm: Date }>>;
}

// ------------------------------------------------------------------ o serviço

export interface EnviadorPix {
  /** Texto com o id da mensagem que fica na conversa. */
  texto(conversaId: string, texto: string, mensagemId: string): Promise<void>;
  /** Imagem (QR Code); devolve o id da mensagem. */
  imagem(conversaId: string, png: Buffer, legenda: string): Promise<string>;
}

export interface QuemPix {
  nome: string;
  id?: string | null;
}

export interface OpcoesPix {
  armazem: ArmazemPix;
  empresaId: string;
  repo: { buscarConversa(id: string): Promise<Conversa | undefined>; mensagens(conversaId: string, limite?: number): Promise<Mensagem[]>; midia(mensagemId: string): Promise<{ conteudo?: Buffer | null; anexo: { mimetype?: string } } | undefined> };
  /** Envio da equipe (pela conversa, com o nome de quem cobrou). */
  enviadorEquipe: (quem: QuemPix) => EnviadorPix;
  /** Tipo do canal da conversa: Instagram/Messenger/TikTok não recebem a imagem do QR. */
  tipoCanal?: (c: Conversa) => string | undefined;
  /** Nome da unidade para a mensagem. */
  nomeUnidade?: (unidade: string) => string;
  /** Valor do negócio (lead), para sugerir. */
  valorNegocio?: (c: Conversa) => Promise<number | null>;
  /** Move o negócio para a etapa (moverEtapaPix com o Funis). Devolve o nome da etapa em que o negócio ficou. */
  moverEtapa?: (c: Conversa, alvo: AlvoEtapaPix, por: string) => Promise<string | null>;
  leitor?: LeitorComprovante;
  /** midia-sob-demanda: foto do comprovante que não baixou sozinha (espera o "Baixar"): baixa na hora para ler. */
  baixarMidia?: (mensagemId: string) => Promise<{ conteudo?: Buffer | null; anexo: { mimetype?: string } } | undefined>;
  /** A IA está ligada (sem IA não lê comprovante). */
  iaLigada?: () => boolean;
  /** Aviso para a equipe (sino): comprovante chegou. */
  avisar?: (c: CobrancaPix, conversa: Conversa | undefined, titulo: string, texto: string) => Promise<void>;
  provedores?: ProvedorPagamento[];
  agora?: () => Date;
  log?: (msg: string, extra?: unknown) => void;
}

const TIPOS_COMPROVANTE = /^(image\/(jpeg|png|webp|gif)|application\/pdf)$/;
const LIMITE_COMPROVANTE = 8_000_000;

export const reais = (v: number): string => new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(v).replace(/ /g, ' ');

/** Preenche a mensagem com as variáveis e limpa os buracos ("Oi !" sem nome vira "Oi!"). */
export function montarMensagem(modelo: string, v: Record<(typeof VARIAVEIS_MENSAGEM)[number], string>): string {
  return modelo
    .replace(/\{(\w+)\}/g, (m, k: string) => (k in v ? v[k as keyof typeof v] : m))
    .replace(/[ \t]+([!?.,:])/g, '$1')
    .replace(/^[ \t]*:[ \t]*/gm, '')
    .replace(/[ \t]{2,}/g, ' ')
    .trim();
}

const semAcento = (s: string) => textoPix(s, 200).toUpperCase();
/** Nome do comprovante bate com quem recebe: todas as palavras (de 3+ letras) de um estão no outro. */
export function nomeBate(a: string, b: string): boolean {
  const pa = semAcento(a).split(' ').filter((p) => p.length >= 3);
  const pb = semAcento(b).split(' ').filter((p) => p.length >= 3);
  if (!pa.length || !pb.length) return false;
  const [menor, maior] = pa.length <= pb.length ? [pa, pb] : [pb, pa];
  return menor.every((p) => maior.includes(p));
}
/** Chave do comprovante bate (comprovantes costumam esconder parte: "***.456.789-**"). */
export function chaveBate(tipo: TipoChave, nossa: string, lida: string): boolean {
  if (tipo === 'email' || tipo === 'aleatoria') return lida.trim().toLowerCase() === nossa.toLowerCase();
  const d = lida.replace(/\D/g, '');
  const n = nossa.replace(/\D/g, '').replace(/^55(?=\d{10,11}$)/, tipo === 'telefone' ? '' : '55');
  return d.length >= 6 && (n.includes(d) || d.includes(n));
}

export function conferirComprovante(c: Pick<CobrancaPix, 'valor' | 'recebedor' | 'chave' | 'tipoChave'>, l: LeituraComprovante): { confere: boolean; motivo: string } {
  if (!l.ehComprovante) return { confere: false, motivo: 'Não parece um comprovante de Pix.' };
  const valorOk = l.valor != null && Math.abs(l.valor - c.valor) < 0.01;
  const destinoOk = (l.recebedorChave ? chaveBate(c.tipoChave, c.chave, l.recebedorChave) : false) || (l.recebedorNome ? nomeBate(c.recebedor, l.recebedorNome) : false);
  if (valorOk && destinoOk) return { confere: true, motivo: `${reais(c.valor)} para ${l.recebedorNome || c.recebedor}` };
  const p: string[] = [];
  if (!valorOk) p.push(l.valor == null ? 'não deu para ler o valor' : `valor ${reais(l.valor)}, esperado ${reais(c.valor)}`);
  if (!destinoOk) p.push(l.recebedorNome || l.recebedorChave ? `foi para ${l.recebedorNome || l.recebedorChave}` : 'não mostra quem recebeu');
  return { confere: false, motivo: p.join('; ').replace(/^./, (x) => x.toUpperCase()) + '.' };
}

export class ServicoPix {
  private readonly agora: () => Date;
  private rodando = false;
  constructor(private readonly o: OpcoesPix) {
    this.agora = o.agora ?? (() => new Date());
  }

  config(): Promise<ConfigPix> {
    return this.o.armazem.config(this.o.empresaId);
  }

  /** Salva o que mudou (chaves validadas e normalizadas). */
  async salvarConfig(e: EntradaConfig, por: string): Promise<ConfigPix> {
    const atual = await this.config();
    const nova: ConfigPix = { ...atual, ...e, recebedores: { ...atual.recebedores } } as ConfigPix;
    if (e.recebedores) {
      for (const [u, r] of Object.entries(e.recebedores)) {
        if (r === null) delete nova.recebedores[u];
        else nova.recebedores[u] = { tipoChave: r.tipoChave, chave: normalizarChave(r.tipoChave, r.chave), nome: r.nome.trim(), cidade: r.cidade.trim() };
      }
    }
    if (e.valoresSugeridos) nova.valoresSugeridos = [...new Set(e.valoresSugeridos)].sort((a, b) => a - b);
    if (nova.confirmarSozinho && !nova.conferirComprovante) nova.confirmarSozinho = false;
    if (nova.ligado && !Object.keys(nova.recebedores).length) throw new ErroPix('Cadastre a chave Pix de pelo menos uma unidade (ou a da empresa) antes de ligar.');
    await this.o.armazem.salvarConfig(this.o.empresaId, nova, por);
    return nova;
  }

  /** Quem recebe pela unidade da conversa (a da unidade, senão a da empresa). */
  recebedorDa(cfg: ConfigPix, unidade: string): RecebedorPix | null {
    return cfg.recebedores[unidade] ?? cfg.recebedores[PADRAO] ?? null;
  }

  /** Para a folha "Cobrar sinal": se dá para cobrar, valores prontos e o que já foi cobrado. */
  async daConversa(c: Conversa) {
    const [cfg, cobrancas, negocio] = await Promise.all([this.config(), this.o.armazem.daConversa(this.o.empresaId, c.id), this.o.valorNegocio?.(c).catch(() => null) ?? Promise.resolve(null)]);
    const r = this.recebedorDa(cfg, c.unidade);
    const valores = [...cfg.valoresSugeridos.map((v) => ({ valor: v, rotulo: reais(v) }))];
    if (negocio && negocio > 0 && !valores.some((x) => Math.abs(x.valor - negocio) < 0.01)) valores.push({ valor: negocio, rotulo: `${reais(negocio)} (valor do negócio)` });
    return {
      ligado: cfg.ligado,
      pronto: cfg.ligado && !!r,
      falta: !cfg.ligado ? 'O Pix do sinal está desligado (Empresa › Pix do sinal).' : !r ? 'Esta unidade ainda não tem chave Pix (Empresa › Pix do sinal).' : null,
      recebedor: r ? { nome: r.nome, tipoChave: NOME_TIPO_CHAVE[r.tipoChave], chave: chaveParaLer(r.tipoChave, r.chave) } : null,
      valores,
      sinalPadrao: cfg.sinalPadrao ?? valores[0]?.valor ?? null,
      mandarQr: cfg.mandarQr,
      cobrancas: cobrancas.map(paraTela),
    };
  }

  /** O que vai para a cliente (texto e código), sem enviar: prévia da tela de configuração e conferência dos testes. */
  montar(cfg: ConfigPix, c: Pick<Conversa, 'nome' | 'unidade'>, valor: number, descricao: string, txid: string) {
    const r = this.recebedorDa(cfg, c.unidade);
    if (!r) throw new ErroPix('Esta unidade ainda não tem chave Pix. Cadastre em Empresa › Pix do sinal.');
    const codigo = gerarBrCode({ chave: r.chave, nome: r.nome, cidade: r.cidade, valor, txid, descricao });
    const primeiroNome = (c.nome ?? '').trim().split(/\s+/)[0] ?? '';
    const texto = montarMensagem(cfg.mensagem, {
      nome: /\d{6,}/.test(primeiroNome) ? '' : primeiroNome,
      valor: reais(valor),
      descricao: descricao.trim() || 'Sinal',
      recebedor: r.nome,
      chave: chaveParaLer(r.tipoChave, r.chave),
      tipo_chave: NOME_TIPO_CHAVE[r.tipoChave],
      unidade: this.o.nomeUnidade?.(c.unidade) ?? c.unidade,
    });
    return { texto, codigo, recebedor: r };
  }

  /**
   * Cobra: manda (1) o texto, (2) só o código e, se ligado e for WhatsApp, (3) o QR Code; guarda a cobrança.
   * `enviador` diferente = a IA (já sob a trava da conversa).
   */
  async cobrar(c: Conversa, entrada: { valor: number; descricao: string }, quem: QuemPix, enviador?: EnviadorPix): Promise<CobrancaPix> {
    const { valor, descricao } = EntradaCobranca.parse(entrada);
    const cfg = await this.config();
    if (!cfg.ligado) throw new ErroPix('O Pix do sinal está desligado. Ligue em Empresa › Pix do sinal.');
    const txid = `SINAL${randomBytes(6).toString('hex').toUpperCase()}`.slice(0, 25);
    const { texto, codigo, recebedor } = this.montar(cfg, c, valor, descricao, txid);
    const env = enviador ?? this.o.enviadorEquipe(quem);
    const ids: string[] = [randomUUID(), randomUUID()];
    await env.texto(c.id, texto, ids[0]!);
    try {
      await env.texto(c.id, codigo, ids[1]!);
    } catch (e) {
      this.o.log?.('Pix: o código não saiu (o texto já foi)', String(e));
      ids.pop();
    }
    const tipo = this.o.tipoCanal?.(c);
    if (cfg.mandarQr && ids.length === 2 && (!tipo || tipo === 'evolution' || tipo === 'meta' || tipo === 'teste')) {
      try {
        ids.push(await env.imagem(c.id, qrPng(codigo, 8), `QR Code do Pix · ${reais(valor)}`));
      } catch (e) {
        this.o.log?.('Pix: a imagem do QR Code não saiu', String(e));
      }
    }
    const agora = this.agora();
    return this.o.armazem.criar({
      id: randomUUID(),
      empresaId: this.o.empresaId,
      conversaId: c.id,
      unidade: c.unidade,
      valor,
      descricao,
      tipoChave: recebedor.tipoChave,
      chave: recebedor.chave,
      recebedor: recebedor.nome,
      cidade: recebedor.cidade,
      txid,
      codigo,
      mensagemIds: ids,
      criadaEm: agora,
      criadaPor: quem.nome,
      criadaPorId: quem.id ?? null,
      venceEm: cfg.prazoHoras > 0 ? new Date(agora.getTime() + cfg.prazoHoras * 3600_000) : null,
    });
  }

  obter(id: string) {
    return this.o.armazem.obter(this.o.empresaId, id);
  }

  /** IA: pode cobrar nesta conversa? (empresa ligou "A IA pode cobrar" e a unidade tem chave). Padrão: não. */
  async disponivelIa(c: Conversa): Promise<{ valores: number[] } | null> {
    const cfg = await this.config();
    if (!cfg.ligado || !cfg.iaPodeCobrar || !this.recebedorDa(cfg, c.unidade)) return null;
    const valores = [...cfg.valoresSugeridos];
    if (cfg.sinalPadrao && !valores.includes(cfg.sinalPadrao)) valores.unshift(cfg.sinalPadrao);
    return { valores };
  }

  /** IA: manda a cobrança pelos envios automáticos (já sob a trava da conversa). Conferido de novo aqui. */
  async cobrarIa(c: Conversa, a: { valor: number; descricao: string }, envio: { texto(texto: string, mensagemId: string): Promise<void>; imagem(png: Buffer, legenda: string): Promise<string> }): Promise<void> {
    if (!(await this.disponivelIa(c))) throw new ErroPix('a empresa não deixou a IA cobrar por Pix');
    const aberta = (await this.o.armazem.daConversa(this.o.empresaId, c.id)).find((x) => x.situacao === 'aguardando' && Math.abs(x.valor - a.valor) < 0.01);
    if (aberta) throw new ErroPix('já existe um Pix desse valor aguardando pagamento nesta conversa');
    await this.cobrar(c, { valor: a.valor, descricao: a.descricao }, { nome: 'IA' }, { texto: (_id, t, mid) => envio.texto(t, mid), imagem: (_id, png, legenda) => envio.imagem(png, legenda) });
  }

  /** Marca "Pago" (aguardando ou vencido) e, se configurado, leva o negócio para a etapa escolhida. */
  async marcarPago(id: string, quem: QuemPix, como: NonNullable<CobrancaPix['pagoComo']>): Promise<CobrancaPix> {
    const pago = await this.o.armazem.mudar(this.o.empresaId, id, ['aguardando', 'vencido'], { situacao: 'pago', pagoEm: this.agora(), pagoPor: quem.nome, pagoComo: como });
    if (!pago) {
      const atual = await this.obter(id);
      if (!atual) throw new ErroPix('Pix não encontrado.', 404);
      if (atual.situacao === 'pago') return atual;
      throw new ErroPix('Este Pix foi cancelado.', 409);
    }
    const cfg = await this.config();
    if (cfg.etapaAoPagar && this.o.moverEtapa) {
      try {
        const conversa = await this.o.repo.buscarConversa(pago.conversaId);
        const nome = conversa ? await this.o.moverEtapa(conversa, cfg.etapaAoPagar, quem.nome) : null;
        if (nome) return (await this.o.armazem.mudar(this.o.empresaId, id, ['pago'], { etapaAoPagar: nome })) ?? pago;
      } catch (e) {
        this.o.log?.('Pix pago, mas não deu para mudar a etapa', String(e));
      }
    }
    return pago;
  }

  async cancelar(id: string, quem: QuemPix): Promise<CobrancaPix> {
    const c = await this.o.armazem.mudar(this.o.empresaId, id, ['aguardando', 'vencido'], { situacao: 'cancelado', canceladoEm: this.agora(), canceladoPor: quem.nome });
    if (!c) {
      const atual = await this.obter(id);
      if (!atual) throw new ErroPix('Pix não encontrado.', 404);
      if (atual.situacao === 'cancelado') return atual;
      throw new ErroPix('Este Pix já foi pago.', 409);
    }
    return c;
  }

  /** Aviso do provedor de pagamento (futuro): cada txid conhecido vira "Pago". */
  async aoWebhook(provedor: string, corpo: unknown, cabecalhos: Record<string, string | string[] | undefined>): Promise<number> {
    const p = this.o.provedores?.find((x) => x.nome === provedor);
    if (!p) throw new ErroPix('Nenhum provedor de pagamento com esse nome está ligado.', 404);
    let n = 0;
    for (const pg of await p.lerWebhook(corpo, cabecalhos)) {
      const c = await this.o.armazem.porTxid(this.o.empresaId, pg.txid);
      if (!c || Math.abs(c.valor - pg.valor) >= 0.01) continue;
      await this.marcarPago(c.id, { nome: provedor }, 'provedor');
      n++;
    }
    return n;
  }

  /** Relógio: vence o que passou do prazo e lê os comprovantes que chegaram. */
  async tick(): Promise<{ vencidos: number; lidos: number }> {
    if (this.rodando) return { vencidos: 0, lidos: 0 };
    this.rodando = true;
    let vencidos = 0, lidos = 0;
    try {
      const agora = this.agora();
      const lista = await this.o.armazem.aguardando(200);
      let cfg: ConfigPix | undefined;
      for (const c of lista) {
        if (c.venceEm && c.venceEm.getTime() <= agora.getTime()) {
          if (await this.o.armazem.mudar(c.empresaId, c.id, ['aguardando'], { situacao: 'vencido' })) vencidos++;
          continue;
        }
        if (c.empresaId !== this.o.empresaId) continue;
        cfg ??= await this.config();
        if (!cfg.conferirComprovante || !this.o.leitor || (this.o.iaLigada && !this.o.iaLigada())) continue;
        lidos += await this.lerComprovantes(c, cfg);
      }
    } finally {
      this.rodando = false;
    }
    return { vencidos, lidos };
  }

  private async lerComprovantes(cob: CobrancaPix, cfg: ConfigPix): Promise<number> {
    const msgs = await this.o.repo.mensagens(cob.conversaId, 40);
    const candidatas = msgs.filter(
      (m) => m.autor === 'cliente' && m.em.getTime() >= cob.criadaEm.getTime() && !cob.lidas.includes(m.id) && m.anexo && (m.anexo.tipo === 'imagem' || m.anexo.tipo === 'documento') && m.anexo.situacao !== 'pendente',
    );
    let n = 0;
    for (const m of candidatas) {
      const lidas = [...cob.lidas, m.id];
      cob.lidas = lidas;
      const sit = m.anexo!.situacao;
      const md = sit === 'pronta' ? await this.o.repo.midia(m.id).catch(() => undefined)
        : sit === 'sob_demanda' && this.o.baixarMidia ? await this.o.baixarMidia(m.id).catch(() => undefined) : undefined; /* midia-sob-demanda */
      const tipo = (md?.anexo.mimetype ?? m.anexo!.mimetype ?? '').split(';')[0]!.trim().toLowerCase();
      if (!md?.conteudo || !TIPOS_COMPROVANTE.test(tipo) || md.conteudo.length > LIMITE_COMPROVANTE) {
        await this.o.armazem.mudar(cob.empresaId, cob.id, ['aguardando'], { lidas });
        continue;
      }
      let leitura: LeituraComprovante;
      try {
        leitura = await this.o.leitor!({ conteudo: md.conteudo, mimetype: tipo });
      } catch (e) {
        this.o.log?.('Pix: não deu para ler o comprovante', String(e));
        await this.o.armazem.mudar(cob.empresaId, cob.id, ['aguardando'], { lidas });
        continue;
      }
      n++;
      if (!leitura.ehComprovante) {
        await this.o.armazem.mudar(cob.empresaId, cob.id, ['aguardando'], { lidas });
        continue;
      }
      const r = conferirComprovante(cob, leitura);
      const comprovante: ComprovantePix = { mensagemId: m.id, confere: r.confere, valor: leitura.valor, recebedor: leitura.recebedorNome, chave: leitura.recebedorChave, motivo: r.motivo, lidoEm: this.agora() };
      // Um comprovante que confere não é trocado por outro que não confere.
      const manter = cob.comprovante?.confere && !r.confere;
      const atual = await this.o.armazem.mudar(cob.empresaId, cob.id, ['aguardando'], { lidas, ...(manter ? {} : { comprovante }) });
      if (!atual) break;
      Object.assign(cob, atual);
      const conversa = await this.o.repo.buscarConversa(cob.conversaId).catch(() => undefined);
      const quem = conversa?.nome || 'A cliente';
      if (r.confere && cfg.confirmarSozinho) {
        await this.marcarPago(cob.id, { nome: 'IA (comprovante)' }, 'comprovante');
        await this.o.avisar?.(cob, conversa, `Sinal pago: ${quem}`, `A IA conferiu o comprovante (${r.motivo}) e marcou o Pix como pago.`).catch(() => undefined);
        break;
      }
      await this.o.avisar?.(cob, conversa, r.confere ? `Comprovante confere: ${quem}` : `Comprovante não confere: ${quem}`, r.confere ? `${r.motivo}. Toque em "Confirmar pago" no cartão do Pix.` : r.motivo).catch(() => undefined);
    }
    return n;
  }
}

/** O que a tela recebe. */
export function paraTela(c: CobrancaPix) {
  return {
    id: c.id,
    valor: c.valor,
    valorTexto: reais(c.valor),
    descricao: c.descricao,
    recebedor: c.recebedor,
    chave: chaveParaLer(c.tipoChave, c.chave),
    tipoChave: NOME_TIPO_CHAVE[c.tipoChave],
    codigo: c.codigo,
    situacao: c.situacao,
    mensagemIds: c.mensagemIds,
    criadaEm: c.criadaEm,
    criadaPor: c.criadaPor,
    venceEm: c.venceEm,
    pagoEm: c.pagoEm,
    pagoPor: c.pagoPor,
    pagoComo: c.pagoComo,
    canceladoEm: c.canceladoEm,
    canceladoPor: c.canceladoPor,
    comprovante: c.comprovante ? { mensagemId: c.comprovante.mensagemId, confere: c.comprovante.confere, motivo: c.comprovante.motivo, valor: c.comprovante.valor, recebedor: c.comprovante.recebedor } : null,
    etapaAoPagar: c.etapaAoPagar,
  };
}
