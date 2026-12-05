import type { Conversa } from '../domain.js';
import { lerResposta } from '../followup/tipos.js';
import type { Repositorio, Tarefa } from '../store/repositorio.js';
import { MIN } from '../util/tempo.js';
import { foraDoPrazo, lerHorario, temGatilho, type UnidadeParaReconhecer } from './agendamento-mensagem.js';
import type { Funis, MoverEmSilencio } from './funis.js';

/**
 * confirmacao-presenca (dono 01/12): "Essa mensagem é padrão para clientes, para confirmação do atendimento. Ou seja:
 * nova etapa antes de Finalizado." A equipe manda, um dia antes, a mensagem padrão
 *   "Olá, maravilhosa! … Podemos confirmar sua presença? Amanhã 02/12 às 12:30 ? … Unidade - Sumaré"
 * e a cliente ia parar em "Em atendimento" e depois em "Follow up". Agora:
 *   - mensagem da EQUIPE com o texto-gatilho (padrão "Podemos confirmar sua presença", em qualquer lugar, sem diferenciar
 *     maiúsculas, acentos e emojis) → etapa "Confirmação", EM SILÊNCIO, lendo data/hora ("Amanhã 02/12 às 12:30",
 *     "hoje às 15h", "quinta 04/12 14h") e unidade ("Unidade - Sumaré"). O horário fica guardado como "Aguardando"
 *     (agenda_confirmacoes, sem nenhum envio programado) e num evento "presenca_pedida" (nenhum gatilho lê);
 *   - a cliente respondeu na Confirmação: "sim / confirmo / pode confirmar / ok / 👍 / estarei lá" → a confirmação fica
 *     "Confirmada" (a etapa continua Confirmação) e, com a opção ligada, o atendimento é finalizado em silêncio e lido;
 *     "não vou conseguir / remarcar / cancelar" → Reagendar (se a regra "Pediu para remarcar" estiver ligada);
 *   - sem resposta: fica em Confirmação (o motor nunca a leva para Follow up nem para Em atendimento: src/engine/etapas.ts
 *     e a regra "Cliente não responde" só olham Em atendimento);
 *   - passou o horário → Finalizado (regras-funil, em silêncio quando o horário veio daqui).
 * Nada é enviado para a cliente. Histórico importado e mensagem atrasada não passam aqui (como no agendamento-padrao).
 */

export const GATILHO_PRESENCA_PADRAO = 'Podemos confirmar sua presença';
export const MOTIVO_PRESENCA = 'confirmacao_presenca';
const POR = 'Sintonia';
const ATRASADA_MIN = 30;
const DURACAO_PADRAO_MIN = 60;
const FOLLOWUPS: Tarefa['tipo'][] = ['followup_1h', 'followup_1d', 'followup_3d'];
/** Só emojis de "sim" (👍, ✅, 👌, 🙏, ❤️, 🥰, 😍, 😘, 🙌, 👏). */
const SO_EMOJI_SIM = /^[\s\u{1F44D}\u{1F3FB}-\u{1F3FF}✅\u{1F44C}\u{1F64F}❤️\u{1F970}\u{1F60D}\u{1F618}\u{1F64C}\u{1F44F}\u{1F496}\u{1F497}\u{1F499}\u{1F49C}\u{1F49A}\u{1F9E1}\u{1F49B}]+$/u;

export interface ConfigConfirmacaoPresenca {
  ligado: boolean;
  gatilho: string;
  dispararAutomacoes: boolean;
  finalizarAoConfirmar: boolean;
}

/** A resposta da cliente: confirmou, não vai conseguir, ou outra coisa (null). */
export function lerPresenca(texto: string): 'confirmado' | 'remarcar' | null {
  const t = (texto ?? '').trim();
  if (!t) return null;
  if (SO_EMOJI_SIM.test(t)) return 'confirmado';
  const semAcento = t.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
  if (/\b(nao (vou|vai|consigo|posso|da)|nao vou conseguir|imprevisto|outro (dia|horario)|adiar|desmarc\w*|remarc\w*|reagend\w*|cancel\w*)\b/.test(semAcento)) return 'remarcar';
  if (/\b(estarei|estaremos|vou sim|pode confirmar|confirmadissimo|com certeza|claro|vou estar|to indo|estou indo|combinado|fechado|perfeito)\b/.test(semAcento)) return 'confirmado';
  return lerResposta(t);
}

export interface OpcoesConfirmacaoPresenca {
  empresaId: string;
  config: () => Promise<{ presenca: ConfigConfirmacaoPresenca; remarcar: boolean }>;
  funis: Pick<Funis, 'moverNoSistema'>;
  repo: Pick<Repositorio, 'registrarEvento' | 'salvarConversa' | 'cancelarTarefas'>;
  unidades: () => UnidadeParaReconhecer[];
  /** Guarda o horário como "Aguardando" sem programar nada (Followup.pediuPresencaPelaMensagem); devolve a chave. */
  pedir?: (c: Conversa, a: { inicio?: Date; unidade: string }) => Promise<string | null>;
  /** Marca a confirmação do horário (Followup.presencaRespondida). */
  responder?: (c: Conversa, status: 'confirmado' | 'remarcar', resposta: string) => Promise<{ agendamento: string; inicio: Date; unidade: string } | null>;
  /** Finaliza o atendimento em silêncio (Nps.finalizarEmSilencio). */
  finalizar?: (c: Conversa) => Promise<boolean>;
  /** Lida para toda a equipe. */
  marcarLida?: (c: Conversa, em: Date) => Promise<void>;
  marcarSilenciosa?: (conversaId: string, tagId: string, em: Date) => Promise<void>;
  agora?: () => Date;
  log?: (msg: string, extra?: unknown) => void;
}

export type ResultadoPresenca = 'desligado' | 'nao_e' | 'grupo' | 'atrasada' | 'passado' | 'longe' | 'movida' | 'igual';
export type ResultadoRespostaPresenca = 'fora' | 'desligado' | 'nao_entendi' | 'confirmada' | 'remarcar';

const ehGrupo = (c: Conversa) => /@g\.us$|-/.test(c.telefone) || c.telefone.replace(/\D/g, '').length > 15;
const p2 = (n: number) => String(n).padStart(2, '0');

export class ConfirmacaoPresenca {
  private readonly agora: () => Date;
  private readonly log: (msg: string, extra?: unknown) => void;
  readonly contagem: Record<ResultadoPresenca | ResultadoRespostaPresenca, number> = {
    desligado: 0, nao_e: 0, grupo: 0, atrasada: 0, passado: 0, longe: 0, movida: 0, igual: 0, fora: 0, nao_entendi: 0, confirmada: 0, remarcar: 0,
  };

  constructor(private readonly o: OpcoesConfirmacaoPresenca) {
    this.agora = o.agora ?? (() => new Date());
    this.log = o.log ?? (() => {});
  }

  private silencio(c: Conversa, dados: Record<string, unknown>): MoverEmSilencio {
    return { dados, ...(this.o.marcarSilenciosa ? { aoMarcar: (tagId: string, em: Date) => this.o.marcarSilenciosa!(c.id, tagId, em) } : {}) };
  }

  /** Gancho mensagemEquipe (SOB a trava da conversa). Nunca lança. */
  async aoMensagemEquipe(c: Conversa, m: { texto: string; em: Date; atendente?: string; atendenteId?: string }): Promise<ResultadoPresenca> {
    try {
      const r = await this.pedido(c, m);
      this.contagem[r]++;
      if (r === 'passado' || r === 'longe') this.log(`Confirmação de presença: data ${r === 'passado' ? 'no passado' : 'a mais de 120 dias'}, não moveu`, { passado: this.contagem.passado, longe: this.contagem.longe });
      return r;
    } catch (e) {
      this.log('Falha ao reconhecer a mensagem de confirmação de presença', String(e));
      return 'nao_e';
    }
  }

  /** Esta mensagem da equipe vai mover a conversa para Confirmação (para o "loja respondeu" não mover antes)? Só consulta. */
  async vaiMover(c: Conversa, m: { texto: string; em: Date }): Promise<boolean> {
    if (c.empresaId !== this.o.empresaId || !m.texto || ehGrupo(c)) return false;
    const { presenca: cfg } = await this.o.config();
    if (!cfg.ligado || !temGatilho(m.texto, cfg.gatilho || GATILHO_PRESENCA_PADRAO, 'contem')) return false;
    const agora = this.agora();
    return m.em.getTime() >= agora.getTime() - ATRASADA_MIN * MIN && !foraDoPrazo(lerHorario(m.texto, { unidades: this.o.unidades(), agora }), agora);
  }

  private async pedido(c: Conversa, m: { texto: string; em: Date; atendente?: string; atendenteId?: string }): Promise<ResultadoPresenca> {
    if (c.empresaId !== this.o.empresaId || !m.texto) return 'nao_e';
    const { presenca: cfg } = await this.o.config();
    if (!cfg.ligado) return 'desligado';
    if (!temGatilho(m.texto, cfg.gatilho || GATILHO_PRESENCA_PADRAO, 'contem')) return 'nao_e';
    if (ehGrupo(c)) return 'grupo';
    const agora = this.agora();
    if (m.em.getTime() < agora.getTime() - ATRASADA_MIN * MIN) return 'atrasada';
    const r = lerHorario(m.texto, { unidades: this.o.unidades(), agora });
    const fora = foraDoPrazo(r, agora);
    if (fora) return fora;
    const unidade = r.unidade ?? c.unidade;
    const silencio = !cfg.dispararAutomacoes;
    const etapaAntes = c.etapa;
    const mudou = await this.o.funis.moverNoSistema(c, 'confirmacao', {
      motivo: MOTIVO_PRESENCA,
      por: POR,
      unidade,
      ...(silencio ? { silencio: this.silencio(c, { pela: 'regra', regra: MOTIVO_PRESENCA }) } : {}),
    });
    await this.o.repo.cancelarTarefas(c.id, FOLLOWUPS);
    if (mudou) await this.o.repo.salvarConversa(c);
    let agendamento: string | null = null;
    try {
      agendamento = (await this.o.pedir?.(c, { ...(r.inicio ? { inicio: r.inicio } : {}), unidade })) ?? null;
    } catch (e) {
      this.log('Confirmação de presença: falha ao guardar o horário', String(e));
    }
    await this.o.repo.registrarEvento({
      tipo: 'presenca_pedida',
      conversaId: c.id,
      unidade: c.unidade,
      em: agora,
      dados: {
        data: r.data ? `${r.data.ano}-${p2(r.data.mes)}-${p2(r.data.dia)}` : null,
        hora: r.hora ? `${p2(r.hora.h)}:${p2(r.hora.m)}` : null,
        ...(r.inicio ? { inicio: r.inicio.toISOString(), duracaoMin: DURACAO_PADRAO_MIN } : {}),
        unidade,
        unidadeDoTexto: Boolean(r.unidade),
        agendamento,
        silencio,
        movida: mudou,
        de: etapaAntes,
        ...(m.atendente ? { atendente: m.atendente.slice(0, 80) } : {}),
        ...(m.atendenteId ? { atendenteId: m.atendenteId } : {}),
      },
    });
    return mudou ? 'movida' : 'igual';
  }

  /**
   * Gancho mensagemCliente (SOB a trava da conversa): a cliente respondeu enquanto está em "Confirmação". Nunca lança.
   * Nada é enviado; quem responde a cliente continua sendo a equipe (ou a IA, se a conversa está com ela).
   */
  async aoMensagemCliente(c: Conversa, m: { texto: string }): Promise<ResultadoRespostaPresenca> {
    try {
      const r = await this.resposta(c, m);
      this.contagem[r]++;
      return r;
    } catch (e) {
      this.log('Falha ao ler a resposta da confirmação de presença', String(e));
      return 'nao_entendi';
    }
  }

  private async resposta(c: Conversa, m: { texto: string }): Promise<ResultadoRespostaPresenca> {
    if (c.empresaId !== this.o.empresaId || c.etapa !== 'confirmacao' || ehGrupo(c)) return 'fora';
    const { presenca: cfg, remarcar } = await this.o.config();
    if (!cfg.ligado) return 'desligado';
    const lida = lerPresenca(m.texto);
    if (!lida) return 'nao_entendi';
    const agora = this.agora();
    const silencio = !cfg.dispararAutomacoes;
    const conf = await this.o.responder?.(c, lida, m.texto).catch((e) => (this.log('Confirmação de presença: falha ao marcar a resposta', String(e)), null));
    const dados = {
      status: lida,
      origem: 'mensagem_presenca',
      silencio,
      ...(conf ? { agendamento: conf.agendamento, inicio: conf.inicio.toISOString() } : {}),
    };
    if (lida === 'remarcar') {
      if (remarcar) {
        const mudou = await this.o.funis.moverNoSistema(c, 'reagendar', {
          motivo: 'pediu_remarcar',
          por: POR,
          ...(silencio ? { silencio: this.silencio(c, { pela: 'regra', regra: MOTIVO_PRESENCA }) } : {}),
        });
        if (mudou) await this.o.repo.salvarConversa(c);
      }
      // A equipe fica sabendo (aviso no sino; é só para a equipe). O motor não move de novo (já está em Reagendar).
      await this.o.repo.registrarEvento({ tipo: 'confirmacao', conversaId: c.id, unidade: c.unidade, em: agora, dados });
      return 'remarcar';
    }
    await this.o.repo.registrarEvento({ tipo: 'confirmacao', conversaId: c.id, unidade: c.unidade, em: agora, dados });
    if (cfg.finalizarAoConfirmar && this.o.finalizar) {
      await this.o.finalizar(c).catch((e) => (this.log('Confirmação de presença: falha ao finalizar o atendimento', String(e)), false));
      await this.o.marcarLida?.(c, agora).catch((e) => this.log('Confirmação de presença: falha ao marcar como lida', String(e)));
    }
    return 'confirmada';
  }
}
