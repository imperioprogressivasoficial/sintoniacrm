import { betaZodOutputFormat } from '@anthropic-ai/sdk/helpers/beta/zod';
import type pg from 'pg';
import { z } from 'zod';
import type { ClienteClaudeParse } from '../ai/copiloto.js';
import { anonimizar } from '../aprender/anonimizar.js';
import { ehGrupo } from '../automacoes/limites.js';
import { etapaDoFunil, type Conversa, type Etapa, type Mensagem } from '../domain.js';
import type { Evento, Repositorio } from '../store/repositorio.js';
import { dataISO, horaHHmm, MIN } from '../util/tempo.js';
import type { Funis } from './funis.js';

/**
 * reorganizar-funil (dono 28/11): "Todas as conversas que tem hoje, peça para a IA ler e já coloque todo mundo no
 * pipeline correto, no fluxo correto."
 *
 * Passa por todas as conversas (não arquivadas, sem grupos) e põe cada uma na etapa certa do funil "Atendimento":
 * 1) regras certas, sem IA: horário marcado pela frente → "Agendado <unidade do horário>"; pediu para remarcar (ou
 *    cancelou) e não tem horário novo → Reagendar; a loja nunca respondeu → Novo lead;
 * 2) o resto, com mensagem nos últimos 60 dias: a IA lê as últimas ~30 mensagens (sem nomes, telefones, e-mails) e
 *    responde em JSON a etapa, com a confiança. Confiança baixa → fica onde está. Mais antigas: só as regras certas.
 * Tudo EM SILÊNCIO: nenhuma automação, bot, transmissão, webhook nem mensagem (Funis.moverNoSistema com `silencio`).
 * Quem a equipe moveu à mão nas últimas 12 horas fica onde está. Os logs e o resumo só têm contagens.
 */

export const ETAPAS_IA = ['em_conversa', 'reagendar', 'sem_resposta', 'agendada', 'compareceu', 'perdida'] as const;
export type EtapaIa = (typeof ETAPAS_IA)[number];
export const MOTIVO_REORGANIZACAO = 'reorganizacao_ia';
/** Chave da rodada automática (uma vez só por empresa). */
export const CHAVE_INICIAL = 'inicial';
const POR = 'IA da Sintonia';
const DIA = 24 * 60 * MIN;
const JANELA_IA_DIAS = 60;
const MANUAL_HORAS = 12;
const PARALELO = 3;
const MENSAGENS_IA = 60; // dono 01/12: "veja mensagem por mensagem": a IA lê mais da conversa

// ---------------------------------------------------------------- sinais e regras certas

export interface ConfirmacaoAgenda {
  agendamento: string;
  unidade: string;
  inicio: Date;
  status: string;
}

export interface Sinais {
  /** Eventos de agenda (agendamento_ia/equipe, confirmacao, ia_acao/serena_acao cancelou/remarcou) e movimentos recentes. */
  eventos: Evento[];
  confirmacoes: ConfirmacaoAgenda[];
}

export type Decisao =
  | { tipo: 'mover'; etapa: Etapa; unidade?: string; regra: 'horario_futuro' | 'pediu_remarcar' | 'loja_nao_respondeu' }
  | { tipo: 'manual' }
  | { tipo: 'ia' }
  | { tipo: 'antiga' }
  | { tipo: 'sem_mensagem' };

const str = (x: unknown) => (typeof x === 'string' ? x : '');
const dataDe = (x: unknown): Date | undefined => {
  const s = str(x);
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(s)) return undefined;
  // Sem fuso ("2026-11-05T16:00", horário local da agenda): vale o horário da Bahia (UTC-3).
  const d = new Date(/(Z|[+-]\d{2}:?\d{2})$/.test(s) ? s : `${s.slice(0, 16)}:00-03:00`);
  return Number.isNaN(d.getTime()) ? undefined : d;
};
/** Mesmo horário (até o minuto, no relógio da Bahia). */
const chaveHora = (d: Date) => `${dataISO(d)}T${horaHHmm(d)}`;
const ultimaLoja = (c: Conversa) => Math.max(c.ultimaMensagemIa?.getTime() ?? 0, c.ultimaMensagemEquipe?.getTime() ?? 0);
const ultimaAtividade = (c: Conversa) => Math.max(ultimaLoja(c), c.ultimaMensagemCliente?.getTime() ?? 0);

/** A equipe moveu à mão (funil do sistema) desde `desde`? */
function movidaAMao(s: Sinais, desde: Date, funilSistemaId?: string): boolean {
  return s.eventos.some(
    (e) =>
      e.em.getTime() >= desde.getTime() &&
      ((e.tipo === 'etapa_mudou' && e.dados?.motivo === 'manual') || (e.tipo === 'etapa_movida' && e.dados?.automatico === false && (!funilSistemaId || e.dados?.funilId === funilSistemaId))),
  );
}

/**
 * auditoria 22/12: o último movimento foi da equipe e não houve novidade depois (mensagem da cliente ou horário marcado):
 * fica onde a equipe pôs, mesmo depois das 12 h. Em Agendado/Confirmação não: o horário passa e ela precisa andar.
 */
function maoAindaVale(c: Conversa, s: Sinais, funilSistemaId?: string): boolean {
  if (c.etapa === 'agendada' || c.etapa === 'confirmacao') return false;
  let mao = 0;
  let outro = 0;
  for (const e of s.eventos) {
    const doSistema = e.tipo === 'etapa_mudou' || (e.tipo === 'etapa_movida' && (!funilSistemaId || e.dados?.funilId === funilSistemaId));
    if (!doSistema) continue;
    const manual = e.tipo === 'etapa_mudou' ? e.dados?.motivo === 'manual' : e.dados?.automatico === false;
    if (manual) mao = Math.max(mao, e.em.getTime());
    else outro = Math.max(outro, e.em.getTime());
  }
  if (!mao || outro > mao) return false;
  return (c.ultimaMensagemCliente?.getTime() ?? 0) <= mao && !s.eventos.some((e) => TIPOS_HORARIO.has(e.tipo) && e.em.getTime() > mao);
}

/** O agendamento foi cancelado ou a cliente faltou (situação que veio da agenda). */
const naoValeMais = (e: Evento) => e.dados?.status === 'cancelado' || e.dados?.status === 'faltou';

/** Eventos que trazem um horário marcado (dados.inicio). O "repetido" não conta no Dashboard, mas guarda a data. */
const TIPOS_HORARIO = new Set<string>(['agendamento_ia', 'agendamento_equipe', 'agendamento_mensagem', 'agendamento_mensagem_repetido', 'agendamento_importado', 'presenca_pedida']);

/** Horário marcado pela frente (o mais próximo), que não foi cancelado, remarcado nem pedido para remarcar. */
export function horarioFuturo(s: Sinais, agora: Date, unidadePadrao: string): { inicio: Date; unidade: string } | undefined {
  const t = agora.getTime();
  // Horários que deixaram de valer: cancelados/remarcados (ia_acao, serena_acao) e confirmações "remarcar".
  const desfeitos = new Map<string, number>();
  for (const e of s.eventos) {
    if ((e.tipo === 'ia_acao' || e.tipo === 'serena_acao') && (e.dados?.acao === 'cancelou' || e.dados?.acao === 'remarcou')) {
      const d = dataDe(e.dados?.inicio);
      if (d) desfeitos.set(chaveHora(d), Math.max(desfeitos.get(chaveHora(d)) ?? 0, e.em.getTime()));
    }
  }
  const confPorAg = new Map(s.confirmacoes.map((x) => [x.agendamento, x]));
  const remarcar = new Set(s.confirmacoes.filter((x) => x.status === 'remarcar').map((x) => chaveHora(x.inicio)));
  // auditoria 22/12: cancelado ou com falta na agenda: nem o evento nem a confirmação do mesmo agendamento valem.
  const cancelados = new Set(s.eventos.filter((e) => TIPOS_HORARIO.has(e.tipo) && naoValeMais(e) && e.dados?.trinksId != null).map((e) => `t${String(e.dados!.trinksId)}`));
  const candidatos: Array<{ inicio: Date; unidade: string }> = [];
  for (const e of s.eventos) {
    if (!TIPOS_HORARIO.has(e.tipo) || naoValeMais(e)) continue; /* agendamento-padrao, confirmacao-presenca; dono 01/12: horário lido pela reorganização */
    const inicio = dataDe(e.dados?.inicio);
    if (!inicio || inicio.getTime() <= t) continue;
    const k = chaveHora(inicio);
    if ((desfeitos.get(k) ?? -1) >= e.em.getTime() || remarcar.has(k)) continue;
    // Respondeu "preciso remarcar" na confirmação depois de marcar (do mesmo horário ou sem dizer qual).
    const pediu = s.eventos.some((x) => x.tipo === 'confirmacao' && x.dados?.status === 'remarcar' && x.em.getTime() >= e.em.getTime() && (!dataDe(x.dados?.inicio) || chaveHora(dataDe(x.dados?.inicio)!) === k));
    if (pediu) continue;
    const conf = e.dados?.trinksId != null ? confPorAg.get(`t${String(e.dados.trinksId)}`) : undefined;
    candidatos.push({ inicio, unidade: str(e.dados?.unidade) || conf?.unidade || e.unidade || unidadePadrao });
  }
  for (const x of s.confirmacoes) {
    if (x.inicio.getTime() <= t || x.status === 'remarcar' || cancelados.has(x.agendamento) || desfeitos.has(chaveHora(x.inicio))) continue;
    candidatos.push({ inicio: x.inicio, unidade: x.unidade || unidadePadrao });
  }
  return candidatos.sort((a, b) => a.inicio.getTime() - b.inicio.getTime())[0];
}

/** Pediu para remarcar (confirmação) ou cancelou, depois do último horário marcado. */
export function pediuRemarcar(s: Sinais): boolean {
  const ultimoAg = Math.max(0, ...s.eventos.filter((e) => TIPOS_HORARIO.has(e.tipo)).map((e) => e.em.getTime()));
  const sinal = s.eventos.some(
    (e) => e.em.getTime() >= ultimoAg && ((e.tipo === 'confirmacao' && e.dados?.status === 'remarcar') || ((e.tipo === 'ia_acao' || e.tipo === 'serena_acao') && e.dados?.acao === 'cancelou')),
  );
  if (sinal) return true;
  // Confirmação de agenda com "remarcar" para o último horário (o evento pode não ter vindo).
  const ultimaConf = [...s.confirmacoes].sort((a, b) => b.inicio.getTime() - a.inicio.getTime())[0];
  return ultimaConf?.status === 'remarcar';
}

/** As regras certas (sem IA), na ordem. */
export function decidirSemIa(c: Conversa, s: Sinais, agora: Date, o: { funilSistemaId?: string } = {}): Decisao {
  if (movidaAMao(s, new Date(agora.getTime() - MANUAL_HORAS * 60 * MIN), o.funilSistemaId) || maoAindaVale(c, s, o.funilSistemaId)) return { tipo: 'manual' };
  const futuro = horarioFuturo(s, agora, c.unidade);
  if (futuro) return { tipo: 'mover', etapa: 'agendada', unidade: futuro.unidade, regra: 'horario_futuro' };
  if (pediuRemarcar(s)) return { tipo: 'mover', etapa: 'reagendar', regra: 'pediu_remarcar' };
  if (c.ultimaMensagemCliente && !ultimaLoja(c)) return { tipo: 'mover', etapa: 'entrada', regra: 'loja_nao_respondeu' };
  if (!ultimaAtividade(c)) return { tipo: 'sem_mensagem' };
  if (ultimaAtividade(c) < agora.getTime() - JANELA_IA_DIAS * DIA) return { tipo: 'antiga' };
  return { tipo: 'ia' };
}

// ---------------------------------------------------------------- IA

export interface PedidoIa {
  /** Linhas curtas e sem dados pessoais: "[dd/mm hh:mm] Cliente: ...". */
  linhas: string[];
  agora: Date;
  etapaAtual: string;
  /** Horários que já passaram (dd/mm hh:mm), para "Finalizado". */
  horariosPassados: string[];
  unidades: Array<{ id: string; nome: string }>;
  motivos: Array<{ id: string; nome: string }>;
}

export const RespostaIaReorganizar = z.object({
  etapa: z.enum(ETAPAS_IA).describe('Etapa em que a cliente está agora'),
  motivo_perda: z.string().nullable().describe('Só em perdida: o id do motivo da lista; senão null'),
  unidade: z.string().nullable().describe('Só em agendada: o id da unidade do horário; senão null'),
  horario: z.string().nullable().describe('Em agendada (ou compareceu): dia e hora do horário combinado, "dd/mm hh:mm"; senão null'),
  combinado_em: z.string().nullable().describe('Em agendada: "dd/mm hh:mm" da mensagem em que o horário ficou combinado/confirmado; senão null'),
  confianca: z.enum(['alta', 'media', 'baixa']).describe('alta = está claro; media = provável; baixa = não dá para saber'),
  porque: z.string().describe('Uma frase curta, sem nomes nem telefones'),
});
export type RespostaIaReorganizar = z.infer<typeof RespostaIaReorganizar>;

export interface ClassificadorReorganizar {
  classificar(p: PedidoIa): Promise<RespostaIaReorganizar>;
}

const INSTRUCOES = `Você organiza o funil de atendimento de uma empresa que atende clientes pelo WhatsApp.
Leia a conversa e diga em que etapa a cliente está AGORA (veja a data e hora de agora e de cada mensagem).
Etapas:
- em_conversa: a conversa está andando (a cliente respondeu há pouco, ou escreveu por último e espera a loja).
- sem_resposta: a loja respondeu ou perguntou por último e a cliente não responde há mais de 60 minutos, sem ter dito que não quer.
- reagendar: a cliente pediu para remarcar, disse que não vai conseguir ir, cancelou ou faltou, e ainda não tem horário novo.
- agendada: tem horário combinado que ainda vai acontecer. Diga a unidade (id da lista) quando der para saber, o dia e a hora do horário em "horario" ("dd/mm hh:mm") e em "combinado_em" a data e hora da mensagem em que ficou combinado (ex.: a mensagem "Agendamento confirmado" da loja, ou o "ok, fechado" da cliente).
- compareceu: já foi atendida: o horário passou e há sinal de que veio (agradeceu, elogiou, pagou, mandou foto do resultado, a loja falou do atendimento feito).
- perdida: disse que não quer, foi para outro lugar, achou caro e encerrou, ou não tem interesse. Escolha o motivo (id da lista).
Na dúvida, confianca = baixa (nada muda). Escreva "porque" em português simples, numa frase, sem nomes nem telefones.`;

/** A IA (Claude) que lê uma conversa e escolhe a etapa. Modelo mais barato, esforço baixo, resposta JSON validada. */
export class IaReorganizar implements ClassificadorReorganizar {
  constructor(
    private readonly claude: ClienteClaudeParse,
    private readonly modelo: () => string = () => 'claude-sonnet-5-5',
  ) {}

  async classificar(p: PedidoIa): Promise<RespostaIaReorganizar> {
    const quando = (d: Date) => `${dataISO(d).split('-').reverse().slice(0, 2).join('/')} ${horaHHmm(d)}`;
    const texto = [
      `<agora>${quando(p.agora)}</agora>`,
      `<etapa_atual>${p.etapaAtual}</etapa_atual>`,
      p.horariosPassados.length ? `<horarios_que_ja_passaram>${p.horariosPassados.join(', ')}</horarios_que_ja_passaram>` : '',
      p.unidades.length ? `<unidades>\n${p.unidades.map((u) => `${u.id}: ${u.nome}`).join('\n')}\n</unidades>` : '',
      p.motivos.length ? `<motivos_de_perda>\n${p.motivos.map((m) => `${m.id}: ${m.nome}`).join('\n')}\n</motivos_de_perda>` : '',
      `<conversa>\n${p.linhas.join('\n')}\n</conversa>`,
    ]
      .filter(Boolean)
      .join('\n');
    const resp = await this.claude.beta.messages.parse({
      model: this.modelo(),
      max_tokens: 1500,
      system: [{ type: 'text', text: INSTRUCOES }],
      messages: [{ role: 'user', content: [{ type: 'text', text: texto }] }],
      output_config: { effort: 'low', format: betaZodOutputFormat(RespostaIaReorganizar as never) },
    } as never);
    const r = resp as unknown as { parsed_output?: RespostaIaReorganizar | null; stop_reason?: string };
    const ok = RespostaIaReorganizar.safeParse(r.parsed_output);
    if (!ok.success) throw new Error(r.stop_reason === 'refusal' ? 'A IA não quis ler esta conversa.' : 'A IA não devolveu o formato esperado.');
    return ok.data;
  }
}

/** A chave/créditos da IA falharam (não adianta tentar as próximas). */
export function falhaDaChave(e: unknown): boolean {
  const x = e as { name?: string; status?: number; statusCode?: number; message?: string };
  if (x?.name === 'IaBloqueada') return true;
  const st = x?.status ?? x?.statusCode;
  if (st === 401 || st === 402 || st === 403 || st === 404) return true;
  return st === 400 && /credit|billing|saldo/i.test(String(x?.message ?? ''));
}

/** Últimas mensagens em linhas curtas, sem nomes, telefones e e-mails, sem as notas do sistema. */
export function linhasParaIa(c: Conversa, msgs: Mensagem[]): string[] {
  const quando = (d: Date) => `${dataISO(d).split('-').reverse().slice(0, 2).join('/')} ${horaHHmm(d)}`;
  return msgs
    .filter((m) => m.autor === 'cliente' || m.autor === 'equipe' || m.autor === 'ia')
    .slice(-MENSAGENS_IA)
    .map((m) => {
      const t = anonimizar(String(m.texto ?? ''), { clientes: c.nome ? [c.nome] : [], equipe: m.autorNome ? [m.autorNome] : [] }).replace(/\s+/g, ' ').trim().slice(0, 280);
      return `[${quando(m.em)}] ${m.autor === 'cliente' ? 'Cliente' : 'Loja'}: ${t || '(sem texto)'}`;
    });
}

// ---------------------------------------------------------------- armazenamento

export interface ResumoReorganizacao {
  situacao: 'rodando' | 'pronta' | 'falhou';
  chave: string;
  por: string;
  inicio: string;
  fim: string | null;
  /** Conversas olhadas (sem arquivadas e grupos). */
  total: number;
  /** Quantas foram para cada etapa (chave do sistema). */
  porEtapa: Record<string, number>;
  movidas: number;
  pelaRegra: number;
  pelaIa: number;
  /** Já estavam na etapa certa. */
  jaCertas: number;
  ficaram: { semCerteza: number; antigas: number; movidasAMao: number; semIa: number; mudaramDurante: number; erros: number };
  /** A IA parou (chave/créditos): o que aconteceu, em palavras simples. */
  iaParou: string | null;
  /** dono 01/12: horários combinados que a IA leu na conversa e foram anotados (data no cartão). */
  comData?: number;
  /** Desses, quantos viraram agendamento contado (no dia em que foi combinado). */
  contadosNoDia?: number;
}

export interface Rodada {
  chave: string;
  rodadaEm: Date;
  resumo: ResumoReorganizacao;
}

export interface ArmazemReorganizar {
  /** Reserva a rodada (só uma vez por chave). false = já existe. */
  reservar(empresaId: string, chave: string, em: Date, resumo: ResumoReorganizacao): Promise<boolean>;
  gravar(empresaId: string, chave: string, resumo: ResumoReorganizacao): Promise<void>;
  ultima(empresaId: string): Promise<Rodada | undefined>;
  /** Marcação de etapa feita em silêncio (a "parada na etapa" das automações não conta). */
  marcarSilenciosa(conversaId: string, tagId: string, em: Date): Promise<void>;
}

export class ArmazemReorganizarMemoria implements ArmazemReorganizar {
  private readonly rodadas = new Map<string, Rodada & { empresaId: string }>();
  private readonly marcas = new Map<string, number>();
  async reservar(empresaId: string, chave: string, em: Date, resumo: ResumoReorganizacao) {
    const k = `${empresaId}|${chave}`;
    if (this.rodadas.has(k)) return false;
    this.rodadas.set(k, { empresaId, chave, rodadaEm: em, resumo: structuredClone(resumo) });
    return true;
  }
  async gravar(empresaId: string, chave: string, resumo: ResumoReorganizacao) {
    const r = this.rodadas.get(`${empresaId}|${chave}`);
    if (r) r.resumo = structuredClone(resumo);
  }
  async ultima(empresaId: string) {
    const l = [...this.rodadas.values()].filter((r) => r.empresaId === empresaId).sort((a, b) => b.rodadaEm.getTime() - a.rodadaEm.getTime());
    const r = l[0];
    return r ? { chave: r.chave, rodadaEm: r.rodadaEm, resumo: structuredClone(r.resumo) } : undefined;
  }
  async marcarSilenciosa(conversaId: string, tagId: string, em: Date) {
    this.marcas.set(`${conversaId}|${tagId}`, em.getTime());
  }
  /** Para ArmazemAutomacoesMemoria (parada na etapa). */
  ehSilenciosa = (conversaId: string, tagId: string, desde: Date) => this.marcas.get(`${conversaId}|${tagId}`) === desde.getTime();
}

export class ArmazemReorganizarPostgres implements ArmazemReorganizar {
  constructor(private readonly pool: pg.Pool) {}
  async reservar(empresaId: string, chave: string, em: Date, resumo: ResumoReorganizacao) {
    const r = await this.pool.query('insert into sintonia.reorganizacoes (empresa_id, chave, rodada_em, resumo) values ($1, $2, $3, $4) on conflict do nothing', [empresaId, chave, em, resumo]);
    return (r.rowCount ?? 0) > 0;
  }
  async gravar(empresaId: string, chave: string, resumo: ResumoReorganizacao) {
    await this.pool.query('update sintonia.reorganizacoes set resumo = $3 where empresa_id = $1 and chave = $2', [empresaId, chave, resumo]);
  }
  async ultima(empresaId: string) {
    const { rows } = await this.pool.query<{ chave: string; rodada_em: Date; resumo: ResumoReorganizacao }>(
      'select chave, rodada_em, resumo from sintonia.reorganizacoes where empresa_id = $1 order by rodada_em desc limit 1',
      [empresaId],
    );
    const r = rows[0];
    return r ? { chave: r.chave, rodadaEm: r.rodada_em, resumo: r.resumo } : undefined;
  }
  async marcarSilenciosa(conversaId: string, tagId: string, em: Date) {
    await this.pool.query(
      `insert into sintonia.reorganizacao_marcas (conversa_id, tag_id, marcada_em) values ($1, $2, $3)
       on conflict (conversa_id, tag_id) do update set marcada_em = excluded.marcada_em`,
      [conversaId, tagId, em],
    );
  }
}

// ---------------------------------------------------------------- de onde vêm as conversas e os sinais

export interface FonteReorganizar {
  /** Conversas da empresa, sem as arquivadas e as de demonstração. */
  conversas(empresaId: string): Promise<Conversa[]>;
  /** Sinais de agenda e os movimentos desde `movidasDesde`, por conversa. */
  sinais(empresaId: string, conversaIds: string[], movidasDesde: Date): Promise<Map<string, Sinais>>;
}

/** dono 01/12: etapas de onde a leitura da IA nunca devolve para Em atendimento / Follow up. */
const SEM_VOLTA = new Set<Etapa>(['agendada', 'confirmacao', 'compareceu', 'perdida']);

/** confirmacao-presenca: para onde a reorganização pode tirar quem está em Confirmação. */
const SAI_DA_CONFIRMACAO = new Set<Etapa>(['reagendar', 'compareceu', 'perdida']);
const TIPOS_AGENDA = new Set(['agendamento_ia', 'agendamento_equipe', 'agendamento_mensagem', 'agendamento_mensagem_repetido', 'agendamento_importado', 'presenca_pedida', 'confirmacao']);
const ehSinal = (e: Evento, desde: Date) =>
  TIPOS_AGENDA.has(e.tipo) ||
  ((e.tipo === 'ia_acao' || e.tipo === 'serena_acao') && (e.dados?.acao === 'cancelou' || e.dados?.acao === 'remarcou')) ||
  ((e.tipo === 'etapa_mudou' || e.tipo === 'etapa_movida') && e.em.getTime() >= desde.getTime());

export class FonteReorganizarMemoria implements FonteReorganizar {
  constructor(
    private readonly repo: Repositorio,
    private readonly confirmacoes: (conversaId: string) => Promise<ConfirmacaoAgenda[]> = async () => [],
    private readonly ignorar: (conversaId: string) => boolean = () => false,
  ) {}
  async conversas(empresaId: string) {
    return (await this.repo.listarConversas({ empresaId })).filter((c) => !this.ignorar(c.id));
  }
  async sinais(_empresaId: string, ids: string[], desde: Date) {
    const quero = new Set(ids);
    const r = new Map<string, Sinais>(ids.map((id) => [id, { eventos: [], confirmacoes: [] }]));
    for (const e of await this.repo.eventosEntre(new Date(0), new Date(8.64e15))) {
      if (e.conversaId && quero.has(e.conversaId) && ehSinal(e, desde)) r.get(e.conversaId)!.eventos.push(e);
    }
    for (const id of ids) r.get(id)!.confirmacoes = await this.confirmacoes(id);
    return r;
  }
}

export class FonteReorganizarPostgres implements FonteReorganizar {
  constructor(
    private readonly pool: pg.Pool,
    private readonly repo: Repositorio,
  ) {}
  async conversas(empresaId: string) {
    const demo = new Set((await this.pool.query<{ chave: string }>(`select chave from sintonia.demo_registros where tipo = 'conversa'`)).rows.map((x) => x.chave));
    return (await this.repo.listarConversas({ empresaId })).filter((c) => !demo.has(c.id));
  }
  async sinais(empresaId: string, ids: string[], desde: Date) {
    const r = new Map<string, Sinais>(ids.map((id) => [id, { eventos: [], confirmacoes: [] }]));
    if (!ids.length) return r;
    const ev = await this.pool.query<{ conversa_id: string; tipo: Evento['tipo']; unidade: string | null; em: Date; dados: Record<string, unknown> | null }>(
      `select conversa_id::text, tipo, unidade, em, dados from sintonia.eventos
        where conversa_id = any($1::uuid[])
          and (tipo in ('agendamento_ia', 'agendamento_equipe', 'agendamento_mensagem', 'agendamento_mensagem_repetido', 'agendamento_importado', 'presenca_pedida', 'confirmacao')
               or (tipo in ('ia_acao', 'serena_acao') and dados->>'acao' in ('cancelou', 'remarcou'))
               or (tipo in ('etapa_mudou', 'etapa_movida') and em >= $2))
        order by em`,
      [ids, desde],
    );
    for (const e of ev.rows) r.get(e.conversa_id)?.eventos.push({ tipo: e.tipo, conversaId: e.conversa_id, ...(e.unidade ? { unidade: e.unidade } : {}), em: e.em, ...(e.dados ? { dados: e.dados } : {}) });
    const cf = await this.pool.query<{ conversa_id: string; agendamento: string; unidade: string; inicio: Date; status: string }>(
      'select conversa_id::text, agendamento, unidade, inicio, status from sintonia.agenda_confirmacoes where empresa_id = $1 and conversa_id = any($2::uuid[])',
      [empresaId, ids],
    );
    for (const x of cf.rows) r.get(x.conversa_id)?.confirmacoes.push({ agendamento: x.agendamento, unidade: x.unidade, inicio: x.inicio, status: x.status });
    return r;
  }
}

// ---------------------------------------------------------------- a reorganização

export interface OpcoesReorganizar {
  empresaId: string;
  repo: Repositorio;
  funis: Funis;
  fonte: FonteReorganizar;
  armazem: ArmazemReorganizar;
  /** A IA que lê as conversas (sem: só as regras certas). */
  ia?: ClassificadorReorganizar;
  /** A chave da IA está configurada? */
  iaLigada: () => boolean;
  comConversa: <T>(conversaId: string, fn: (c: Conversa) => Promise<T>) => Promise<T | undefined>;
  /** Unidades (id e nome) para a IA dizer a unidade do horário. */
  unidades?: () => Array<{ id: string; nome: string }>;
  /** Motivos de perda da empresa (Perdas). */
  motivosPerda?: () => Promise<Array<{ id: string; nome: string }>>;
  /** Depois de mover em silêncio para Perdido (ex.: cancelar o follow-up da cliente). */
  aoPerder?: (c: Conversa) => Promise<void>;
  agora?: () => Date;
  log?: (msg: string, extra?: unknown) => void;
  paralelo?: number;
}

const resumoVazio = (chave: string, por: string, agora: Date): ResumoReorganizacao => ({
  situacao: 'rodando',
  chave,
  por,
  inicio: agora.toISOString(),
  fim: null,
  total: 0,
  porEtapa: {},
  movidas: 0,
  pelaRegra: 0,
  pelaIa: 0,
  jaCertas: 0,
  ficaram: { semCerteza: 0, antigas: 0, movidasAMao: 0, semIa: 0, mudaramDurante: 0, erros: 0 },
  iaParou: null,
});

export class ErroReorganizar extends Error {
  constructor(
    message: string,
    readonly statusCode: number,
  ) {
    super(message);
  }
}

export class Reorganizar {
  private readonly agora: () => Date;
  private readonly log: (msg: string, extra?: unknown) => void;
  private rodando?: Promise<ResumoReorganizacao>;

  constructor(private readonly o: OpcoesReorganizar) {
    this.agora = o.agora ?? (() => new Date());
    this.log = o.log ?? (() => {});
  }

  get empresaId() {
    return this.o.empresaId;
  }

  /** Último resumo (a tela mostra). Rodada que ficou "rodando" de um servidor que reiniciou aparece como interrompida. */
  async ultima(): Promise<(Rodada & { rodandoAgora: boolean }) | undefined> {
    const r = await this.o.armazem.ultima(this.o.empresaId);
    if (!r) return undefined;
    return { ...r, rodandoAgora: Boolean(this.rodando) && r.resumo.situacao === 'rodando' };
  }

  /** Ao subir o servidor: a rodada automática, uma vez só por empresa e por chave (mesmo com vários servidores). */
  async rodarUmaVez(chave: string = CHAVE_INICIAL, por = 'Sistema'): Promise<ResumoReorganizacao | undefined> {
    if (this.rodando) return undefined;
    const resumo = resumoVazio(chave, por, this.agora());
    if (!(await this.o.armazem.reservar(this.o.empresaId, chave, this.agora(), resumo))) return undefined;
    return this.executar(resumo);
  }

  /** Pela tela (gestão): começa em segundo plano e devolve o resumo "rodando". */
  async rodarDeNovo(por: string): Promise<ResumoReorganizacao> {
    if (this.rodando) throw new ErroReorganizar('A reorganização já está rodando. Espere terminar.', 409);
    const agora = this.agora();
    const chave = `manual:${agora.toISOString()}`;
    const resumo = resumoVazio(chave, por.slice(0, 80), agora);
    await this.o.armazem.reservar(this.o.empresaId, chave, agora, resumo);
    void this.executar(resumo).catch(() => undefined);
    return resumo;
  }

  /** Espera a rodada em andamento (testes e desligar). */
  async ocioso(): Promise<void> {
    await this.rodando?.catch(() => undefined);
  }

  private executar(resumo: ResumoReorganizacao): Promise<ResumoReorganizacao> {
    const p = this.passar(resumo)
      .then(async (r) => {
        r.situacao = 'pronta';
        return r;
      })
      .catch((e) => {
        this.log('Reorganização do funil: falhou', String((e as Error)?.message ?? e).slice(0, 200));
        resumo.situacao = 'falhou';
        return resumo;
      })
      .then(async (r) => {
        r.fim = this.agora().toISOString();
        await this.o.armazem.gravar(this.o.empresaId, r.chave, r).catch((e) => this.log('Reorganização do funil: falha ao gravar o resumo', String(e)));
        // Só contagens no log (nunca nomes, telefones ou textos).
        this.log('Reorganização do funil: pronta', {
          total: r.total, movidas: r.movidas, pelaRegra: r.pelaRegra, pelaIa: r.pelaIa, jaCertas: r.jaCertas, porEtapa: r.porEtapa, ficaram: r.ficaram, iaParou: Boolean(r.iaParou),
        });
        return r;
      })
      .finally(() => {
        this.rodando = undefined;
      });
    this.rodando = p;
    return p;
  }

  private async passar(r: ResumoReorganizacao): Promise<ResumoReorganizacao> {
    const agora = this.agora();
    const funil = await this.o.funis.garantirSistema();
    const conversas = (await this.o.fonte.conversas(this.o.empresaId)).filter((c) => c.empresaId === this.o.empresaId && !c.arquivadaEm && !ehGrupo(c.telefone));
    r.total = conversas.length;
    const desdeManual = new Date(agora.getTime() - JANELA_IA_DIAS * DIA); // o último movimento da equipe pode ser de dias atrás
    const paraIa: Array<{ c: Conversa; s: Sinais; soAnotar?: boolean }> = [];
    for (let i = 0; i < conversas.length; i += 200) {
      const lote = conversas.slice(i, i + 200);
      const sinais = await this.o.fonte.sinais(this.o.empresaId, lote.map((c) => c.id), desdeManual);
      for (const c of lote) {
        const s = sinais.get(c.id) ?? { eventos: [], confirmacoes: [] };
        const d = decidirSemIa(c, s, agora, { funilSistemaId: funil.id });
        if (d.tipo === 'manual') {
          r.ficaram.movidasAMao++;
          // dono 01/12: a equipe pôs em Agendado à mão e não há horário registrado: a IA só lê a data (não move).
          if ((c.etapa === 'agendada' || c.etapa === 'confirmacao') && !horarioFuturo(s, agora, c.unidade) && ultimaAtividade(c) >= agora.getTime() - JANELA_IA_DIAS * DIA) paraIa.push({ c, s, soAnotar: true });
        }
        else if (d.tipo === 'antiga' || d.tipo === 'sem_mensagem') r.ficaram.antigas++;
        else if (d.tipo === 'ia') paraIa.push({ c, s });
        else await this.aplicar(r, c, d.etapa, { pela: 'regra', regra: d.regra, ...(d.unidade ? { unidade: d.unidade } : {}) });
      }
    }
    await this.passarIa(r, paraIa, agora);
    return r;
  }

  private async passarIa(r: ResumoReorganizacao, fila: Array<{ c: Conversa; s: Sinais; soAnotar?: boolean }>, agora: Date): Promise<void> {
    if (!fila.length) return;
    if (!this.o.ia || !this.o.iaLigada()) {
      r.ficaram.semIa += fila.length;
      r.iaParou = 'A chave da IA não está configurada (Mais › Conexões): só as regras certas rodaram.';
      return;
    }
    const unidades = this.o.unidades?.() ?? [];
    const motivos = (await this.o.motivosPerda?.().catch(() => [])) ?? [];
    let parou = false;
    let errosSeguidos = 0;
    let i = 0;
    const trabalhar = async () => {
      while (i < fila.length) {
        const { c, s, soAnotar } = fila[i++]!;
        if (parou) {
          r.ficaram.semIa++;
          continue;
        }
        try {
          const msgs = await this.o.repo.mensagens(c.id, MENSAGENS_IA + 10);
          const linhas = linhasParaIa(c, msgs);
          if (!linhas.length) {
            r.ficaram.antigas++;
            continue;
          }
          const horariosPassados = s.eventos
            .filter((e) => e.tipo === 'agendamento_ia' || e.tipo === 'agendamento_equipe')
            .map((e) => dataDe(e.dados?.inicio))
            .filter((d): d is Date => Boolean(d && d.getTime() <= agora.getTime()))
            .slice(-3)
            .map((d) => `${dataISO(d).split('-').reverse().slice(0, 2).join('/')} ${horaHHmm(d)}`);
          const resp = await this.o.ia!.classificar({ linhas, agora, etapaAtual: etapaDoFunil(c.etapa), horariosPassados, unidades, motivos });
          errosSeguidos = 0;
          if (resp.confianca === 'baixa') {
            if (!soAnotar) r.ficaram.semCerteza++;
            continue;
          }
          if (soAnotar) {
            if (resp.etapa === 'agendada') await this.anotarHorario(r, c, s, resp, resp.unidade && unidades.some((u) => u.id === resp.unidade) ? resp.unidade : undefined, msgs, agora).catch(() => undefined);
            continue;
          }
          // dono 01/12 (Flavia: estava em Finalizado e foi para Em atendimento, aí o "não respondeu" mandou follow-up):
          // quem já está em Agendado, Confirmação, Finalizado ou Perdido não volta para Em atendimento/Follow up pela leitura.
          if ((resp.etapa === 'em_conversa' || resp.etapa === 'sem_resposta') && SEM_VOLTA.has(c.etapa)) {
            r.ficaram.semCerteza++;
            continue;
          }
          const unidade = resp.etapa === 'agendada' && resp.unidade && unidades.some((u) => u.id === resp.unidade) ? resp.unidade : undefined;
          const perda = resp.etapa === 'perdida' ? escolherMotivo(motivos, resp.motivo_perda, resp.porque) : undefined;
          await this.aplicar(r, c, resp.etapa, { pela: 'ia', confianca: resp.confianca, porque: resp.porque.slice(0, 200), ...(unidade ? { unidade } : {}), ...(perda ? { perda } : {}) });
          if (resp.etapa === 'agendada') await this.anotarHorario(r, c, s, resp, unidade, msgs, agora).catch(() => undefined);
        } catch (e) {
          if (falhaDaChave(e)) {
            if (!parou) r.iaParou = 'A IA parou no meio (chave ou créditos da IA). O que faltou ficou onde estava.';
            parou = true;
            r.ficaram.semIa++;
            continue;
          }
          r.ficaram.erros++;
          if (++errosSeguidos >= 5) {
            parou = true;
            r.iaParou = 'A IA falhou várias vezes seguidas. O que faltou ficou onde estava.';
          }
        }
      }
    };
    await Promise.all(Array.from({ length: Math.max(1, Math.min(this.o.paralelo ?? PARALELO, PARALELO)) }, trabalhar));
  }

  /**
   * dono 01/12 ("coloque as datas dos que foram agendados"): a IA leu o dia e a hora combinados na conversa e não há
   * registro desse horário: grava o agendamento (data no cartão, Agendado → Finalizado quando passar, Dashboard no dia
   * em que foi combinado). Se a conversa já teve agendamento contado nas 24 h antes, grava como repetido (não conta 2x).
   */
  private async anotarHorario(r: ResumoReorganizacao, c: Conversa, s: Sinais, resp: RespostaIaReorganizar, unidade: string | undefined, msgs: Mensagem[], agora: Date): Promise<void> {
    const inicio = lerDiaHora(resp.horario, agora, 'futuro');
    if (!inicio || inicio.getTime() <= agora.getTime()) return;
    if (s.eventos.some((e) => TIPOS_HORARIO.has(e.tipo) && dataDe(e.dados?.inicio) && chaveHora(dataDe(e.dados?.inicio)!) === chaveHora(inicio))) return;
    const ultimaDaLoja = [...msgs].reverse().find((m) => m.autor === 'equipe' || m.autor === 'ia')?.em;
    const combinado = lerDiaHora(resp.combinado_em, agora, 'passado') ?? ultimaDaLoja ?? agora;
    const desde = combinado.getTime() - DIA;
    const jaContado = s.eventos.some((e) => (e.tipo === 'agendamento_ia' || e.tipo === 'agendamento_equipe' || e.tipo === 'agendamento_mensagem') && e.em.getTime() >= desde);
    const un = unidade ?? c.unidade;
    await this.o.repo.registrarEvento({
      tipo: jaContado ? 'agendamento_mensagem_repetido' : 'agendamento_mensagem',
      conversaId: c.id,
      unidade: un,
      em: combinado,
      dados: { inicio: inicio.toISOString(), unidade: un, retroativo: true, origem: MOTIVO_REORGANIZACAO, silencio: true, atendente: POR },
    });
    r.comData = (r.comData ?? 0) + 1;
    if (!jaContado) r.contadosNoDia = (r.contadosNoDia ?? 0) + 1;
  }

  /** Move em silêncio, sob a trava; confere de novo se a conversa não mudou enquanto a IA lia. */
  private async aplicar(
    r: ResumoReorganizacao,
    antes: Conversa,
    etapa: Etapa,
    x: { pela: 'regra' | 'ia'; regra?: string; unidade?: string; confianca?: string; porque?: string; perda?: { motivo: string; nome: string; detalhe: string | null } },
  ): Promise<void> {
    const mesmo = (c: Conversa) =>
      (c.ultimaMensagemCliente?.getTime() ?? 0) === (antes.ultimaMensagemCliente?.getTime() ?? 0) && ultimaLoja(c) === ultimaLoja(antes) && c.etapa === antes.etapa;
    const res = await this.o
      .comConversa(antes.id, async (c) => {
        if (c.empresaId !== this.o.empresaId || c.arquivadaEm) return 'mudou' as const;
        if (!mesmo(c)) return 'mudou' as const;
        // confirmacao-presenca: "Confirmação" é Agendado esperando a cliente confirmar: só sai para Reagendar, Finalizado ou Perdido.
        if (c.etapa === 'confirmacao' && !SAI_DA_CONFIRMACAO.has(etapa)) return 'igual' as const;
        const mudou = await this.o.funis.moverNoSistema(c, etapa, {
          motivo: MOTIVO_REORGANIZACAO,
          por: POR,
          ...(x.unidade ? { unidade: x.unidade } : {}),
          silencio: {
            ...(x.perda ? { perda: x.perda } : {}),
            dados: { pela: x.pela, ...(x.regra ? { regra: x.regra } : {}), ...(x.confianca ? { confianca: x.confianca } : {}), ...(x.porque ? { porque: x.porque } : {}) },
            aoMarcar: (tagId, em) => this.o.armazem.marcarSilenciosa(c.id, tagId, em),
          },
        });
        // Sem mexer em atualizadaEm: a conversa não sobe na lista por ter mudado de etapa.
        if (mudou) await this.o.repo.salvarConversa(c);
        if (mudou && etapa === 'perdida') await this.o.aoPerder?.(c).catch(() => undefined);
        return mudou ? ('movida' as const) : ('igual' as const);
      })
      .catch(() => 'erro' as const);
    if (res === 'movida') {
      r.movidas++;
      r.porEtapa[etapa] = (r.porEtapa[etapa] ?? 0) + 1;
      if (x.pela === 'ia') r.pelaIa++;
      else r.pelaRegra++;
    } else if (res === 'igual') r.jaCertas++;
    else if (res === 'erro') r.ficaram.erros++;
    else r.ficaram.mudaramDurante++;
  }
}

/** dono 01/12: próximo horário marcado de cada conversa (data no cartão do Agendado/Confirmação), pelos mesmos sinais. */
export async function horariosDasConversas(fonte: FonteReorganizar, empresaId: string, ids: string[], agora: Date): Promise<Map<string, { inicio: Date; unidade: string | null }>> {
  const r = new Map<string, { inicio: Date; unidade: string | null }>();
  if (!ids.length) return r;
  const sinais = await fonte.sinais(empresaId, ids, agora);
  for (const id of ids) {
    const h = horarioFuturo(sinais.get(id) ?? { eventos: [], confirmacoes: [] }, agora, '');
    if (h) r.set(id, { inicio: h.inicio, unidade: h.unidade || null });
  }
  return r;
}

/** "dd/mm hh:mm" (ou "dd/mm/aaaa hh:mm") no relógio da Bahia. Sem ano: o mais perto de agora para o lado pedido. */
export function lerDiaHora(t: string | null | undefined, agora: Date, lado: 'futuro' | 'passado'): Date | undefined {
  const m = /(\d{1,2})\/(\d{1,2})(?:\/(\d{2,4}))?\D+(\d{1,2})[:h](\d{2})?/.exec(String(t ?? ''));
  if (!m) return undefined;
  const [dia, mes, hora, min] = [Number(m[1]), Number(m[2]), Number(m[4]), Number(m[5] ?? 0)];
  if (dia < 1 || dia > 31 || mes < 1 || mes > 12 || hora > 23 || min > 59) return undefined;
  const p2 = (n: number) => String(n).padStart(2, '0');
  const em = (ano: number) => new Date(`${ano}-${p2(mes)}-${p2(dia)}T${p2(hora)}:${p2(min)}:00-03:00`);
  const anoAgora = Number(dataISO(agora).slice(0, 4));
  if (m[3]) return em(m[3].length === 2 ? 2000 + Number(m[3]) : Number(m[3]));
  let d = em(anoAgora);
  const t0 = agora.getTime();
  if (lado === 'futuro' && d.getTime() < t0 - 60 * DIA) d = em(anoAgora + 1);
  if (lado === 'passado' && d.getTime() > t0 + DIA) d = em(anoAgora - 1);
  return Number.isNaN(d.getTime()) ? undefined : d;
}

/** Motivo da perda da lista da empresa (o que a IA disse; senão "Outro" com a frase; senão o 1º). */
function escolherMotivo(motivos: Array<{ id: string; nome: string }>, id: string | null, porque: string) {
  const m = motivos.find((x) => x.id === id) ?? motivos.find((x) => x.id === 'outro') ?? motivos.find((x) => x.id === 'desistiu') ?? motivos[0];
  if (!m) return { motivo: 'ia', nome: 'Pela IA', detalhe: porque.slice(0, 300) || null };
  return { motivo: m.id, nome: m.nome, detalhe: porque.slice(0, 300) || null };
}
