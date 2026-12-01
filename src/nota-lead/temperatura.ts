import { lerPresenca } from '../funis/confirmacao-presenca.js';
import type { Conversa, Mensagem } from '../domain.js';
import { curto, type ConfigNota, type Quando } from './tipos.js';

/**
 * origem-temperatura (dono 01/12): "bota a temperatura automática… identificar se o cliente responde rápido, se demora
 * para responder". Temperatura por REGRA, sem IA (sempre existe, mesmo sem chave), pelo que a conversa mostra:
 * - quanto tempo a cliente leva, em média, para responder a loja (rápida esquenta, lenta esfria);
 * - se ela pergunta preço, horário ou disponibilidade, ou quer agendar (esquenta);
 * - se diz que vai pensar (morna) ou que não quer (fria);
 * - se sumiu: dias sem ela escrever esfriam (morno, depois frio);
 * - etapa Agendado = quente; Perdido = frio.
 * Com a nota da IA, a IA refina (ver `combinar`); os fatos fortes (agendou, não quer, sumiu) valem por cima.
 */

export interface PedidoRegra {
  conversa: Pick<Conversa, 'etapa'>;
  mensagens: Pick<Mensagem, 'autor' | 'texto' | 'em'>[];
  agora: Date;
  cfg: Pick<ConfigNota, 'quente' | 'morno' | 'respostaRapidaMin' | 'respostaLentaMin' | 'mornoHoras' | 'frioDias'>;
}

export interface ResultadoRegra {
  nota: number;
  motivo: string;
  passo: string;
  quando: Quando;
  /** Nota mínima (agendou) e máxima (não quer, perdido, sumiu): valem também por cima da IA. */
  piso?: number;
  teto?: number;
  /** Tempo médio que a cliente leva para responder a loja (minutos), quando dá para medir. */
  respostaMin?: number;
}

const HORA = 3600_000;
const MINUTO = 60_000;
const semAcento = (t: string) => t.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

const AGENDAR = /\b(quero (agendar|marcar|fazer|reservar)|pode (marcar|agendar|reservar)|gostaria de (agendar|marcar|fazer)|queria (agendar|marcar|fazer)|vou querer|fechado|pode ser|bora|quero sim)\b/;
const PRECO = /\b(quanto (custa|fica|e|sai|ta|esta)|qual (o |e o )?(valor|preco)|valor(es)?|precos?|orcamento|parcela|parcelado|parcelar|pix|cartao|desconto|promocao)\b/;
const HORARIO = /\b(tem horario|qual (o )?horario|horarios? (livres?|disponive(l|is))|que horas|qual dia|tem vaga|vagas?|disponivel|disponibilidade|agenda (livre|aberta)|tem (pra |para )?(hoje|amanha|sabado|domingo|segunda|terca|quarta|quinta|sexta)|encaixe|encaixar|funciona(m)? (que|ate|aos)|abre(m)? (que|aos|sabado|domingo)|endereco|onde fica|como chego)\b/;
const PENSAR = /\b(vou pensar|vou ver|vou analisar|depois (te |eu )?(falo|aviso|chamo|vejo)|te aviso|mais pra frente|mais para frente|outro dia|meu marido|minha mae|sem dinheiro|ta caro|muito caro|achei caro|caro demais)\b/;
const NAO_QUER = /\b(nao (quero|tenho interesse|preciso mais|vou querer|vou fazer|vou poder|posso agora|e pra mim|me interessa)|desisti|sem interesse|para de (mandar|me mandar)|pare de|sair da lista|nao me (mande|mandem|chame)|deixa pra la|fica pra proxima|ja resolvi|ja fiz em outro|ja agendei em outro)\b/;

/** Tempo médio (minutos) que a cliente leva para responder a loja: as últimas 5 vezes, cada uma até 3 dias. */
export function tempoMedioResposta(mensagens: PedidoRegra['mensagens']): number | undefined {
  const msgs = mensagens.filter((m) => m.autor !== 'sistema').slice().sort((a, b) => new Date(a.em).getTime() - new Date(b.em).getTime());
  const esperas: number[] = [];
  for (let i = 1; i < msgs.length; i++) {
    const m = msgs[i]!;
    const antes = msgs[i - 1]!;
    if (m.autor !== 'cliente' || antes.autor === 'cliente') continue;
    esperas.push(Math.min(3 * 24 * 60, Math.max(0, (new Date(m.em).getTime() - new Date(antes.em).getTime()) / MINUTO)));
  }
  const ultimas = esperas.slice(-5);
  return ultimas.length ? Math.round(ultimas.reduce((a, b) => a + b, 0) / ultimas.length) : undefined;
}

const plural = (n: number, um: string, varios: string) => `${n} ${n === 1 ? um : varios}`;
/** "5 min", "2 h", "3 dias". */
export function tempoCurto(min: number): string {
  if (min < 60) return `${Math.max(1, Math.round(min))} min`;
  if (min < 48 * 60) return `${Math.round(min / 60)} h`;
  return plural(Math.round(min / 1440), 'dia', 'dias');
}

/** Temperatura por regra. undefined = a cliente ainda não escreveu (nada a medir). */
export function temperaturaPorRegra(p: PedidoRegra): ResultadoRegra | undefined {
  const msgs = p.mensagens.filter((m) => m.autor !== 'sistema').slice().sort((a, b) => new Date(a.em).getTime() - new Date(b.em).getTime());
  const daCliente = msgs.filter((m) => m.autor === 'cliente');
  if (!daCliente.length) return undefined;
  const { cfg } = p;
  const ultimaCliente = daCliente.at(-1)!;
  const desdeCliente = Math.max(0, p.agora.getTime() - new Date(ultimaCliente.em).getTime());
  const esperando = msgs.at(-1)?.autor === 'cliente';
  // O que ela disse nos últimos 3 dias (as 3 últimas mensagens dela).
  const recentes = daCliente.filter((m) => p.agora.getTime() - new Date(m.em).getTime() <= 3 * 24 * HORA).slice(-3);
  const texto = semAcento(recentes.map((m) => m.texto ?? '').join(' \n '));
  const ultimoTexto = semAcento(ultimaCliente.texto ?? '');

  let nota = 50;
  let motivo = 'em conversa';
  // 1) velocidade de resposta
  const respostaMin = tempoMedioResposta(msgs);
  if (respostaMin !== undefined) {
    if (respostaMin <= cfg.respostaRapidaMin) { nota += 20; motivo = 'responde rápido'; }
    else if (respostaMin <= cfg.respostaLentaMin) nota += 5;
    else { nota -= 10; motivo = 'demora a responder'; }
  }
  // 2) interesse
  if (AGENDAR.test(texto)) { nota += 25; motivo = 'quer agendar'; }
  else if (PRECO.test(texto)) { nota += 25; motivo = 'perguntou preço'; }
  else if (HORARIO.test(texto)) { nota += 25; motivo = 'perguntou horário'; }
  else if (PENSAR.test(texto)) { nota -= 10; motivo = 'vai pensar'; }
  if (esperando && desdeCliente < 24 * HORA) nota += 5;

  // 3) fatos fortes
  let piso: number | undefined;
  let teto: number | undefined;
  const frio = Math.max(0, cfg.morno - 1);
  const morno = Math.max(0, cfg.quente - 1);
  const etapa = p.conversa.etapa;
  if (etapa === 'perdida') { teto = Math.min(frio, 10); motivo = 'perdido'; }
  else if (NAO_QUER.test(ultimoTexto)) { teto = Math.min(frio, 15); motivo = 'não quer'; }
  else if (etapa === 'agendada' || etapa === 'confirmacao') { piso = Math.max(cfg.quente, 85); motivo = 'agendou'; }
  else if (desdeCliente > cfg.frioDias * 24 * HORA) {
    teto = Math.max(0, frio - 5);
    motivo = esperando ? `esperando há ${tempoCurto(desdeCliente / MINUTO)}` : `sumiu há ${tempoCurto(desdeCliente / MINUTO)}`;
  } else if (desdeCliente > cfg.mornoHoras * HORA) {
    teto = Math.max(0, morno - 5);
    if (!esperando) motivo = 'esfriou';
  }
  if (piso !== undefined) nota = Math.max(nota, piso);
  if (teto !== undefined) nota = Math.min(nota, teto);
  nota = Math.max(0, Math.min(100, Math.round(nota)));

  // confirmacao-presenca: em Confirmação, "sim/confirmo" não pede resposta: é só esperar o horário.
  const confirmou = etapa === 'confirmacao' && esperando && lerPresenca(ultimaCliente.texto ?? '') === 'confirmado';
  const passo = etapa === 'perdida' || motivo === 'não quer' ? 'Tentar de novo mais tarde'
    : confirmou ? 'Esperar o horário'
    : esperando ? (motivo === 'quer agendar' || motivo === 'perguntou horário' ? 'Mandar horários livres' : motivo === 'perguntou preço' ? 'Mandar o valor' : 'Responder a cliente')
    : etapa === 'agendada' ? 'Confirmar o horário'
    : etapa === 'confirmacao' ? 'Esperar a confirmação'
    : desdeCliente > 24 * HORA ? 'Cobrar resposta' : 'Esperar a resposta';
  const quando: Quando = etapa === 'perdida' || motivo === 'não quer' ? 'sem_pressa' : esperando ? 'agora' : desdeCliente > 3 * 24 * HORA ? 'esta_semana' : desdeCliente > 24 * HORA ? 'hoje' : 'amanha';
  return { nota, motivo: curto(motivo, 40), passo, quando, ...(piso !== undefined ? { piso } : {}), ...(teto !== undefined ? { teto } : {}), ...(respostaMin !== undefined ? { respostaMin } : {}) };
}

/** Parte da IA guardada (nota, motivo e quando avaliou). */
export interface ParteIa {
  nota: number;
  motivo: string;
  em: Date;
}

/**
 * Combina a regra com a nota da IA. A IA refina: avaliada depois da última mensagem, vale a nota dela; com mensagem
 * nova depois (a IA ainda não releu), meio a meio. Os fatos fortes da regra (agendou, não quer, sumiu) limitam sempre.
 * Sem IA: vale a regra.
 */
export function combinar(regra: ResultadoRegra | undefined, ia: ParteIa | undefined, ultimaMensagem: Date | undefined): { nota: number; motivo: string; deIa: boolean } | undefined {
  if (!regra && !ia) return undefined;
  if (!regra) return { nota: ia!.nota, motivo: ia!.motivo, deIa: true };
  if (!ia) return { nota: regra.nota, motivo: regra.motivo, deIa: false };
  const fresca = !ultimaMensagem || ia.em.getTime() >= ultimaMensagem.getTime();
  let nota = fresca ? ia.nota : Math.round((ia.nota + regra.nota) / 2);
  let forte = false;
  if (regra.piso !== undefined && nota < regra.piso) { nota = regra.piso; forte = true; }
  if (regra.teto !== undefined && nota > regra.teto) { nota = regra.teto; forte = true; }
  return { nota: Math.max(0, Math.min(100, nota)), motivo: forte || !fresca ? regra.motivo : ia.motivo || regra.motivo, deIa: !forte };
}
