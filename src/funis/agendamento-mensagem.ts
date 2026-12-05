import { temHorario, type Conversa } from '../domain.js';
import type { Repositorio, Tarefa } from '../store/repositorio.js';
import { bahia, DIA, MIN, partesBahia } from '../util/tempo.js';
import type { Funis } from './funis.js';

/**
 * agendamento-padrao (dono 01/12): "Existe uma mensagem de agendamento padrão que sempre a gente manda quando a pessoa
 * agenda, chamada agendamento confirmado. Não tem como a IA identificar essas mensagens padrões e já mover o cliente?"
 *
 * Quando a EQUIPE manda para a cliente a mensagem padrão (pelo celular, que chega como "deMim" pela Evolution, ou pela
 * própria Sintonia), a Sintonia reconhece por REGRA (sem IA) e põe a conversa em "Agendado <unidade>" no funil
 * Atendimento:
 *   - a mensagem tem o texto-gatilho (padrão "Agendamento confirmado") no começo de uma linha ou de uma frase, sem
 *     diferenciar maiúsculas, acentos, emojis e *negrito*;
 *   - tira a data (30/11, 30/11/2026, "dia 30/11", "30 de novembro"), a hora (14:00, 14h, 14h30), a unidade (pelo nome
 *     das unidades da empresa; senão a da conversa), o serviço e a profissional. Não inventa: sem data, move sem horário;
 *   - data no passado ou a mais de 120 dias: não move (o log só conta).
 *
 * Tudo EM SILÊNCIO por padrão (como a reorganização: Funis.moverNoSistema com `silencio`): nenhuma automação, bot,
 * transmissão, webhook, CAPI nem mensagem. Nenhum evento agendamento_ia/agendamento_equipe é emitido (o follow-up
 * programaria a confirmação e o pós-atendimento, que mandam mensagem): o horário fica num evento próprio
 * ("agendamento_mensagem", que nenhum gatilho lê) e, pelo `agendou`, na tabela de confirmações sem nenhum envio
 * programado (o topo da conversa mostra "Agenda ter., 15/12, 14:00"). Os follow-ups de venda dela param.
 * Opção "Disparar as automações de Agendado" (desligada): move como um movimento normal (as automações de etapa rodam),
 * ainda sem confirmação nem lembrete automáticos.
 * Opção "Finalizar o atendimento ao confirmar" (ligada, dono 01/12): o atendimento fica finalizado (motivo "Agendou") e
 * lido para a equipe, em silêncio (sem pesquisa de satisfação, sem gatilho "atendimento finalizado"). A etapa fica
 * Agendado (não é a etapa "Finalizado" do funil).
 * Histórico importado não passa por aqui (Sintonia.importarHistorico não chama ganchos) e mensagem atrasada (mais de
 * 30 min) também não.
 */

export const GATILHO_PADRAO = 'Agendamento confirmado';
export const MOTIVO_AGENDAMENTO_MENSAGEM = 'agendamento_mensagem';
const POR = 'Sintonia';
const LONGE_DIAS = 120;
const ATRASADA_MIN = 30;
const DURACAO_PADRAO_MIN = 60;
const FOLLOWUPS: Tarefa['tipo'][] = ['followup_1h', 'followup_1d', 'followup_3d'];

export interface ConfigAgendamentoMensagem {
  ligado: boolean;
  gatilho: string;
  dispararAutomacoes: boolean;
  /** dono 01/12: "marcar que ele foi finalizado automático também" (o atendimento; a etapa fica Agendado). */
  finalizar: boolean;
}

export interface UnidadeParaReconhecer {
  id: string;
  /** Nome no app, nome para clientes e outros nomes conhecidos. */
  nomes: string[];
}

export interface AgendamentoReconhecido {
  /** Data (dia do horário da Bahia). */
  data?: { ano: number; mes: number; dia: number };
  hora?: { h: number; m: number };
  /** Data e hora juntas (só com as duas). */
  inicio?: Date;
  /** Unidade achada no texto (id). */
  unidade?: string;
  servico?: string;
  profissional?: string;
}

// ---------------------------------------------------------------- reconhecer (puro)

const EMOJI = /[\p{Extended_Pictographic}\u{1F1E6}-\u{1F1FF}\u{1F3FB}-\u{1F3FF}\uFE0E\uFE0F\u200B-\u200D\u2060\u20E3]/gu;
/** Formatação do WhatsApp e emojis fora; o resto como está (acentos e maiúsculas ficam: serve para tirar o serviço). */
const suave = (s: string) =>
  s
    .replace(EMOJI, ' ')
    .replace(/[*_~`]/g, '')
    .replace(/[^\S\n]+/g, ' ');
/** Para comparar: sem acentos, minúsculas. */
const limpar = (s: string) => suave(s).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
const escapar = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * A mensagem tem o texto-gatilho no começo de uma linha ou de uma frase ("Ana, agendamento confirmado!").
 * confirmacao-presenca: `onde: 'contem'` = em qualquer lugar (inteiro, sem cortar palavra).
 */
export function temGatilho(texto: string, gatilho: string, onde: 'inicio' | 'contem' = 'inicio'): boolean {
  const g = limpar(gatilho).replace(/[?!.,;:]+$/g, '').trim();
  if (g.length < 3) return false;
  const padrao = escapar(g).replace(/\s+/g, '\\s+');
  const antes = onde === 'contem' ? '(?<![a-z0-9])' : '(?:^|[\\n.!?:,;])[^a-z0-9\\n]*';
  return new RegExp(`${antes}${padrao}(?![a-z0-9])`).test(limpar(texto));
}

const MESES = ['janeiro', 'fevereiro', 'marco', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];
const RE_MES = MESES.join('|');

function dataValida(ano: number, mes: number, dia: number): boolean {
  if (mes < 1 || mes > 12 || dia < 1 || dia > 31) return false;
  const p = partesBahia(bahia(ano, mes, dia, 12));
  return p.mes === mes && p.dia === dia;
}

/** Ano da data sem ano: o deste ano; se ficou mais de 60 dias para trás, o do ano que vem (dezembro → "05/01"). */
function comAno(mes: number, dia: number, ano: number | undefined, agora: Date): { ano: number; mes: number; dia: number } | undefined {
  if (ano !== undefined) {
    const a = ano < 100 ? 2000 + ano : ano;
    return dataValida(a, mes, dia) ? { ano: a, mes, dia } : undefined;
  }
  const hoje = partesBahia(agora);
  let a = hoje.ano;
  if (dataValida(a, mes, dia) && bahia(a, mes, dia, 12).getTime() < agora.getTime() - 60 * DIA) a += 1;
  return dataValida(a, mes, dia) ? { ano: a, mes, dia } : undefined;
}

function acharData(t: string, agora: Date): AgendamentoReconhecido['data'] {
  const num = (m: RegExpExecArray) => comAno(Number(m[2]), Number(m[1]), m[3] ? Number(m[3]) : undefined, agora);
  const nome = (m: RegExpExecArray) => comAno(MESES.indexOf(m[2]!) + 1, Number(m[1]), m[3] ? Number(m[3]) : undefined, agora);
  // Com rótulo ("Data: 30/11", "dia 30/11", "📅 30/11") primeiro; depois a primeira data com barra; depois "30 de novembro".
  const rotulo = /\b(?:data|dia)\b[^0-9\n]{0,15}(\d{1,2})\s*[/.-]\s*(\d{1,2})(?:\s*[/.-]\s*(\d{4}|\d{2}))?(?![\d])/.exec(t);
  if (rotulo) {
    const d = num(rotulo);
    if (d) return d;
  }
  for (const m of t.matchAll(/(?<![\d/])(\d{1,2})\/(\d{1,2})(?:\/(\d{4}|\d{2}))?(?![\d/])/g)) {
    const d = num(m as RegExpExecArray);
    if (d) return d;
  }
  const porNome = new RegExp(`(?<![\\d])(\\d{1,2})\\s*(?:de\\s+)?(${RE_MES})(?:\\s+de\\s+(\\d{4}))?\\b`).exec(t);
  if (porNome) {
    const d = nome(porNome);
    if (d) return d;
  }
  return relativa(t, agora);
}

const DIAS_SEMANA = ['domingo', 'segunda', 'terca', 'quarta', 'quinta', 'sexta', 'sabado'];
/** confirmacao-presenca: sem data escrita: "hoje", "amanhã", "depois de amanhã" ou o dia da semana (o próximo). */
function relativa(t: string, agora: Date): AgendamentoReconhecido['data'] {
  const hoje = partesBahia(agora);
  const mais = (n: number) => {
    const p = partesBahia(new Date(bahia(hoje.ano, hoje.mes, hoje.dia, 12).getTime() + n * DIA));
    return { ano: p.ano, mes: p.mes, dia: p.dia };
  };
  if (/\bdepois\s+de\s+amanha\b/.test(t)) return mais(2);
  if (/\bamanha\b/.test(t)) return mais(1);
  if (/\bhoje\b/.test(t)) return mais(0);
  const ds = new RegExp(`\\b(${DIAS_SEMANA.join('|')})(?:\\s*-?\\s*feira)?\\b`).exec(t);
  if (ds) return mais((DIAS_SEMANA.indexOf(ds[1]!) - hoje.diaSemana + 7) % 7 || 7);
  return undefined;
}

function acharHora(t: string): AgendamentoReconhecido['hora'] {
  const ok = (h: number, m: number) => (h >= 0 && h <= 23 && m >= 0 && m <= 59 ? { h, m } : undefined);
  // "Horário: 14:00", "Hora 14h", "horário: 14"
  const rotulo = /\b(?:horario|hora)\b[^0-9\n]{0,15}(\d{1,2})(?:\s*(?::|h)\s*([0-5]\d))?(?!\s*[/\d])/.exec(t);
  if (rotulo) {
    const r = ok(Number(rotulo[1]), Number(rotulo[2] ?? 0));
    if (r) return r;
  }
  // "14:00", "14h", "14h30", "14hs", "às 9h"
  for (const m of t.matchAll(/(?<![\d/:.,])(\d{1,2})(?::([0-5]\d)|h([0-5]\d)?(?:rs|s)?)(?![\da-z])/g)) {
    const r = ok(Number(m[1]), Number(m[2] ?? m[3] ?? 0));
    if (r) return r;
  }
  const horas = /(?<![\d/:.,])(\d{1,2})\s*horas\b/.exec(t);
  return horas ? ok(Number(horas[1]), 0) : undefined;
}

const COMUNS = new Set(['shopping', 'unidade', 'loja', 'filial', 'centro', 'salao', 'studio', 'estudio', 'espaco']);
function acharUnidade(t: string, unidades: UnidadeParaReconhecer[]): string | undefined {
  const nomes = unidades.map((u) => ({ id: u.id, nomes: [...new Set([...u.nomes, u.id].map((n) => limpar(n).trim()).filter((n) => n.length >= 3))] }));
  const temNome = (trecho: string, n: string) => new RegExp(`(?<![a-z0-9])${escapar(n).replace(/\s+/g, '\\s+')}(?![a-z0-9])`).test(trecho);
  // Palavras marcantes de cada unidade (4+ letras, que nenhuma outra unidade usa).
  const palavras = nomes.map((u) => ({ id: u.id, p: [...new Set(u.nomes.flatMap((n) => n.split(/[^a-z0-9]+/)))].filter((p) => p.length >= 4 && !COMUNS.has(p)) }));
  const marcantes = palavras.map((u) => ({ id: u.id, p: u.p.filter((p) => !palavras.some((o) => o.id !== u.id && o.p.includes(p))) }));
  const noTrecho = (trecho: string) =>
    // O nome mais comprido primeiro ("Salvador Norte" antes de "Norte").
    nomes.flatMap((u) => u.nomes.map((n) => ({ id: u.id, n }))).sort((a, b) => b.n.length - a.n.length).find((x) => temNome(trecho, x.n))?.id ??
    marcantes.find((u) => u.p.some((p) => temNome(trecho, p)))?.id;
  const rotulo = /\b(?:unidade|local|loja|endereco|onde)\b[^\n]{0,80}/.exec(t);
  return (rotulo ? noTrecho(rotulo[0]) : undefined) ?? noTrecho(t);
}

/** "Serviço: Progressiva" / "Profissional: Carla" (até o fim da linha ou o próximo rótulo). */
function acharCampo(textoSuave: string, rotulos: string): string | undefined {
  const fim = '(?=\\n|\\b(?:data|dia|hor[aá]rio|hora|unidade|local|endere[cç]o|servi[cç]o|procedimento|profissional|valor|sinal|obs)\\b|$)';
  const m = new RegExp(`\\b(?:${rotulos})\\b\\s*[:\\-–]?\\s*([^\\n]{2,80}?)\\s*${fim}`, 'i').exec(textoSuave);
  const v = m?.[1]?.replace(/^[\s:\-–]+|[\s.,;:\-–]+$/g, '').trim();
  return v && v.length >= 2 ? v.slice(0, 80) : undefined;
}

/**
 * Reconhece a mensagem padrão de agendamento confirmado. null = não é a mensagem (sem o gatilho).
 * Só tira o que está escrito (nada é inventado).
 */
export function reconhecerAgendamento(texto: string, o: { gatilho: string; unidades: UnidadeParaReconhecer[]; agora: Date }): AgendamentoReconhecido | null {
  // dono 01/12 (Fátima): a confirmação mandada como legenda da foto da tabela chega como "[foto] Agendamento confirmado…".
  texto = String(texto || '').replace(/^\s*\[[^\]\n]{1,40}\]\s*/, '');
  if (!texto || !temGatilho(texto, o.gatilho)) return null;
  return lerHorario(texto, o);
}

/** Data, hora, unidade, serviço e profissional escritos na mensagem (nada é inventado). */
export function lerHorario(texto: string, o: { unidades: UnidadeParaReconhecer[]; agora: Date }): AgendamentoReconhecido {
  const t = limpar(texto);
  const r: AgendamentoReconhecido = {};
  const data = acharData(t, o.agora);
  if (data) r.data = data;
  const hora = acharHora(t);
  if (hora) r.hora = hora;
  if (data && hora) r.inicio = bahia(data.ano, data.mes, data.dia, hora.h, hora.m);
  const unidade = acharUnidade(t, o.unidades);
  if (unidade) r.unidade = unidade;
  const s = suave(texto);
  const servico = acharCampo(s, 'servi[cç]os?|procedimentos?');
  if (servico) r.servico = servico;
  const profissional = acharCampo(s, 'profissional');
  if (profissional) r.profissional = profissional;
  return r;
}

/** A data está no passado ou longe demais (mais de 120 dias)? Sem data: não. */
export function foraDoPrazo(r: AgendamentoReconhecido, agora: Date): 'passado' | 'longe' | null {
  if (!r.data) return null;
  if (r.inicio) {
    // Mandada um pouco depois da hora (ela já chegou): ainda vale por 1 h.
    if (r.inicio.getTime() < agora.getTime() - 60 * MIN) return 'passado';
  } else if (bahia(r.data.ano, r.data.mes, r.data.dia, 23, 59).getTime() < agora.getTime()) return 'passado';
  if (bahia(r.data.ano, r.data.mes, r.data.dia).getTime() > agora.getTime() + LONGE_DIAS * DIA) return 'longe';
  return null;
}

// ---------------------------------------------------------------- serviço

export interface OpcoesAgendamentoMensagem {
  empresaId: string;
  config: () => Promise<ConfigAgendamentoMensagem>;
  funis: Pick<Funis, 'moverNoSistema'>;
  repo: Pick<Repositorio, 'registrarEvento' | 'salvarConversa' | 'cancelarTarefas'> & Partial<Pick<Repositorio, 'eventosEntre'>>;
  /** Unidades da empresa (nomes para achar no texto). */
  unidades: () => UnidadeParaReconhecer[];
  /**
   * Guarda o horário sem programar nenhuma mensagem e para o follow-up de venda (Followup.agendouPelaMensagem).
   * Ausente: só a etapa e o evento.
   */
  agendou?: (c: Conversa, a: { inicio?: Date; unidade: string; servico: string | null; profissional: string | null }) => void | Promise<void>;
  /**
   * Finaliza o atendimento em silêncio (Nps.finalizarEmSilencio: sem pesquisa, sem evento, sem automação). Devolve se
   * finalizou. Ausente: não finaliza.
   */
  finalizar?: (c: Conversa) => Promise<boolean>;
  /** Marca a conversa como lida para toda a equipe (sem bolinha de não lida, nem a marcada à mão). */
  marcarLida?: (c: Conversa, em: Date) => Promise<void>;
  /** A marcação feita em silêncio (a "parada na etapa" das automações não conta). */
  marcarSilenciosa?: (conversaId: string, tagId: string, em: Date) => Promise<void>;
  agora?: () => Date;
  log?: (msg: string, extra?: unknown) => void;
}

export type ResultadoAgendamentoMensagem = 'desligado' | 'nao_e' | 'grupo' | 'atrasada' | 'passado' | 'longe' | 'movida' | 'igual';

export class AgendamentoMensagem {
  private readonly agora: () => Date;
  private readonly log: (msg: string, extra?: unknown) => void;
  /** Contagens (o log não leva nome, telefone nem texto). */
  readonly contagem: Record<ResultadoAgendamentoMensagem, number> = { desligado: 0, nao_e: 0, grupo: 0, atrasada: 0, passado: 0, longe: 0, movida: 0, igual: 0 };

  constructor(private readonly o: OpcoesAgendamentoMensagem) {
    this.agora = o.agora ?? (() => new Date());
    this.log = o.log ?? (() => {});
  }

  /**
   * Gancho mensagemEquipe da Sintonia: a equipe mandou uma mensagem nova (já gravada). Já SOB a trava da conversa
   * (não pede a trava de novo). Nunca lança.
   */
  async aoMensagemEquipe(c: Conversa, m: { texto: string; em: Date; atendente?: string; atendenteId?: string }): Promise<ResultadoAgendamentoMensagem> {
    try {
      const r = await this.tratar(c, m);
      this.contagem[r]++;
      if (r === 'passado' || r === 'longe') this.log(`Agendamento confirmado: data ${r === 'passado' ? 'no passado' : 'a mais de 120 dias'}, não moveu`, { passado: this.contagem.passado, longe: this.contagem.longe });
      return r;
    } catch (e) {
      this.log('Falha ao reconhecer a mensagem de agendamento confirmado', String(e));
      return 'nao_e';
    }
  }

  /**
   * dono 01/12 ("agendou, precisa mover o lead"): agendou pelo botão Agendar da Sintonia: o lead já foi para Agendado
   * (equipeAgendou); aqui o atendimento fica finalizado e lido, como na mensagem "Agendamento confirmado", com ou sem
   * a confirmação no WhatsApp. Segue a mesma opção "Finalizar o atendimento ao confirmar".
   */
  async finalizarAgendado(c: Conversa): Promise<boolean> {
    if (c.empresaId !== this.o.empresaId || !this.o.finalizar) return false;
    const cfg = await this.o.config();
    if (!cfg.ligado || !cfg.finalizar) return false;
    const finalizou = await this.o.finalizar(c).catch((e) => (this.log('Agendar: falha ao finalizar o atendimento', String(e)), false));
    await this.o.marcarLida?.(c, this.agora()).catch((e) => this.log('Agendar: falha ao marcar como lida', String(e)));
    return finalizou;
  }

  /** confirmacao-presenca: esta mensagem da equipe vai mover a conversa (para o "loja respondeu" não mover antes)? Só consulta. */
  async vaiMover(c: Conversa, m: { texto: string; em: Date }): Promise<boolean> {
    if (c.empresaId !== this.o.empresaId || !m.texto || c.etapa === 'confirmacao') return false;
    const cfg = await this.o.config();
    if (!cfg.ligado) return false;
    const agora = this.agora();
    const r = reconhecerAgendamento(m.texto, { gatilho: cfg.gatilho || GATILHO_PADRAO, unidades: this.o.unidades(), agora });
    if (!r || /@g\.us$|-/.test(c.telefone) || c.telefone.replace(/\D/g, '').length > 15) return false;
    return m.em.getTime() >= agora.getTime() - ATRASADA_MIN * MIN && !foraDoPrazo(r, agora);
  }

  /**
   * dono 01/12 (Fátima: "Agendamento confirmado" às 17:36 e às 18:36 foi para Follow up): antes do "não respondeu",
   * a última mensagem da loja é conferida de novo; se for a confirmação, a conversa vai para Agendado (vale mesmo
   * que a mensagem não seja mais "nova"). Já sob a trava da conversa.
   */
  async recuperar(c: Conversa, m: { texto: string; em: Date; atendente?: string }): Promise<ResultadoAgendamentoMensagem> {
    try {
      const r = await this.tratar(c, m, true);
      if (r === 'movida') this.log('Agendamento confirmado: movida para Agendado na conferência antes do "não respondeu"');
      return r;
    } catch (e) {
      this.log('Falha ao conferir a confirmação antes do "não respondeu"', String(e));
      return 'nao_e';
    }
  }

  private async tratar(c: Conversa, m: { texto: string; em: Date; atendente?: string; atendenteId?: string }, semAtraso = false): Promise<ResultadoAgendamentoMensagem> {
    if (c.empresaId !== this.o.empresaId || !m.texto) return 'nao_e';
    const cfg = await this.o.config();
    if (!cfg.ligado) return 'desligado';
    const agora = this.agora();
    const r = reconhecerAgendamento(m.texto, { gatilho: cfg.gatilho || GATILHO_PADRAO, unidades: this.o.unidades(), agora });
    if (!r) return 'nao_e';
    if (/@g\.us$|-/.test(c.telefone) || c.telefone.replace(/\D/g, '').length > 15) return 'grupo';
    // Só mensagem nova: a que chega atrasada (aparelho que ficou sem internet, sincronização) não move.
    if (!semAtraso && m.em.getTime() < agora.getTime() - ATRASADA_MIN * MIN) return 'atrasada';
    const fora = foraDoPrazo(r, agora);
    if (fora) return fora;

    const unidade = r.unidade ?? c.unidade;
    const silencio = !cfg.dispararAutomacoes;
    const etapaAntes = c.etapa;
    // confirmacao-presenca: em "Confirmação" (já agendada, esperando a cliente confirmar) a confirmação repetida não volta para Agendado.
    const mudou = c.etapa !== 'confirmacao' && await this.o.funis.moverNoSistema(c, 'agendada', {
      motivo: MOTIVO_AGENDAMENTO_MENSAGEM,
      por: POR,
      unidade,
      ...(silencio
        ? {
            silencio: {
              dados: { pela: 'regra', regra: MOTIVO_AGENDAMENTO_MENSAGEM },
              ...(this.o.marcarSilenciosa ? { aoMarcar: (tagId: string, em: Date) => this.o.marcarSilenciosa!(c.id, tagId, em) } : {}),
            },
          }
        : {}),
    });
    // Os follow-ups fixos de venda ("você sumiu?") não saem mais (o funil também cancela quando a etapa muda).
    await this.o.repo.cancelarTarefas(c.id, FOLLOWUPS);
    const dados: Record<string, unknown> = {
      data: r.data ? `${r.data.ano}-${String(r.data.mes).padStart(2, '0')}-${String(r.data.dia).padStart(2, '0')}` : null,
      hora: r.hora ? `${String(r.hora.h).padStart(2, '0')}:${String(r.hora.m).padStart(2, '0')}` : null,
      ...(r.inicio ? { inicio: r.inicio.toISOString(), duracaoMin: DURACAO_PADRAO_MIN } : {}),
      unidade,
      unidadeDoTexto: Boolean(r.unidade),
      servico: r.servico ?? null,
      profissional: r.profissional ?? null,
      silencio,
      movida: mudou,
      de: etapaAntes,
    };
    // Sem mexer em atualizadaEm (a mensagem da equipe já mexeu).
    if (mudou) await this.o.repo.salvarConversa(c);
    try {
      await this.o.agendou?.(c, { ...(r.inicio ? { inicio: r.inicio } : {}), unidade, servico: r.servico ?? null, profissional: r.profissional ?? null });
    } catch (e) {
      this.log('Agendamento confirmado: falha ao guardar o horário', String(e));
    }
    // dono 01/12: finaliza o atendimento (em silêncio) e deixa lida: não fica "não lida"/"esperando" na lista.
    // A cliente escreveu de novo depois: a conversa reabre como sempre (a finalização vale até a próxima mensagem dela).
    let finalizou = false;
    if (cfg.finalizar && this.o.finalizar) {
      finalizou = await this.o.finalizar(c).catch((e) => (this.log('Agendamento confirmado: falha ao finalizar o atendimento', String(e)), false));
      await this.o.marcarLida?.(c, agora).catch((e) => this.log('Agendamento confirmado: falha ao marcar como lida', String(e)));
    }
    if (finalizou) dados.finalizou = true;
    // dono 01/12: quem mandou a confirmação conta o agendamento nos relatórios (Dashboard, Desempenho, Relatórios).
    if (m.atendente) dados.atendente = m.atendente.slice(0, 80);
    if (m.atendenteId) dados.atendenteId = m.atendenteId;
    // dono 01/12: já estava em Agendado (o agendamento já foi contado, ex.: pelo Agendar da Sintonia ou outra confirmação):
    // registra como repetido, para não contar duas vezes nos relatórios nem mandar outro evento para a Meta.
    // dono 01/12 ("cada mensagem de agendamento confirmado conta"): só não conta se ESTA conversa já teve um agendamento
    // registrado nas últimas 24 h (Agendar da Sintonia, IA ou outra confirmação): aí é a mesma marcação repetida.
    const recentes = temHorario(etapaAntes) ? ((await this.o.repo.eventosEntre?.(new Date(agora.getTime() - 24 * 3600_000), agora).catch(() => [])) ?? []) : [];
    const jaContado = recentes.some((e) => e.conversaId === c.id && (e.tipo === 'agendamento_ia' || e.tipo === 'agendamento_equipe' || e.tipo === 'agendamento_mensagem'));
    await this.o.repo.registrarEvento({ tipo: jaContado ? 'agendamento_mensagem_repetido' : 'agendamento_mensagem', conversaId: c.id, unidade: c.unidade, em: agora, dados });
    return mudou ? 'movida' : 'igual';
  }
}
