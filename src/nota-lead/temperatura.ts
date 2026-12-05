import type { Conversa, Mensagem } from '../domain.js';
import { curto, type Calor, type ConfigNota, type Quando } from './tipos.js';

/**
 * origem-temperatura, régua da DATA (dono 01/12, 2ª versão): "o foguinho aparece se a cliente quer agendar com
 * urgência, em até no máximo 2 dias. Não falou a data / não deu para entender: morno. Falou o dia e ainda é essa
 * semana: morno. Quanto mais distante, ou quanto mais ela não responde, frio. E tem que se auto-atualizar."
 *
 * Temperatura por REGRA, sem IA (sempre existe, mesmo sem chave):
 * - lê nas mensagens DA CLIENTE quando ela quer ser atendida ("hoje", "amanhã", "quinta", "dia 5", "05/12",
 *   "semana que vem", "mês que vem", "urgente"…), contando a partir do dia em que ela escreveu (horário da Bahia);
 * - até `quenteDias` (2) dias, ou urgência = QUENTE; mais longe mas ainda nesta semana (até domingo) = MORNO;
 *   sem data = MORNO; semana que vem em diante = FRIO (quanto mais longe, mais frio);
 * - a loja falou por último e ela não responde: esfria (morno depois de `mornoHoras`, frio depois de `frioDias`);
 * - "não quero" ou Perdido = FRIO; Agendado/Finalizado = sem temperatura (já agendou: o ícone some);
 * - a data "se aproxima" sozinha (disse "sábado" na segunda = morno; na quinta vira quente) e a que passou sem
 *   agendar volta a morno. Recalcula a cada mensagem e na passada periódica.
 * A IA, quando existe, segue a MESMA régua: ela só refina a nota DENTRO da faixa que a regra deu (ver `combinar`).
 */

export interface PedidoRegra {
  conversa: Pick<Conversa, 'etapa'>;
  mensagens: Pick<Mensagem, 'autor' | 'texto' | 'em'>[];
  agora: Date;
  cfg: Pick<ConfigNota, 'quente' | 'morno' | 'quenteDias' | 'mornoHoras' | 'frioDias'>;
}

export interface ResultadoRegra {
  nota: number;
  calor: Calor;
  motivo: string;
  passo: string;
  quando: Quando;
  /** Faixa de nota do calor (a IA refina só aqui dentro). */
  min: number;
  max: number;
  /** Dias até a data que ela quer (0 = hoje), quando deu para entender. */
  diasAte?: number;
  /** Tempo médio que a cliente leva para responder a loja (minutos), quando dá para medir. */
  respostaMin?: number;
}

const HORA = 3600_000;
const DIA = 24 * HORA;
const MINUTO = 60_000;
const BAHIA = 3 * HORA; // UTC−3, sem horário de verão
const semAcento = (t: string) => t.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

/** Número do dia na Bahia (dias desde 1970) e dia da semana (0 = domingo). */
const diaNum = (d: Date) => Math.floor((d.getTime() - BAHIA) / DIA);
const diaSemana = (n: number) => new Date(n * DIA).getUTCDay();
const partes = (n: number) => { const d = new Date(n * DIA); return { a: d.getUTCFullYear(), m: d.getUTCMonth(), d: d.getUTCDate() }; };
const numDe = (a: number, m: number, d: number) => Math.floor(Date.UTC(a, m, d) / DIA);

// ------------------------------------------------------------------ quando ela quer

export interface Desejo {
  /** Dia (número do dia na Bahia) em que ela quer ser atendida. */
  dia: number;
  urgente: boolean;
  /** "amanhã", "sábado", "dia 05/12", "semana que vem"… */
  rotulo: string;
}

const DIAS = ['domingo', 'segunda', 'terca', 'quarta', 'quinta', 'sexta', 'sabado'];
const NOME_DIA = ['domingo', 'segunda', 'terça', 'quarta', 'quinta', 'sexta', 'sábado'];
const MESES = ['janeiro', 'fevereiro', 'marco', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];
const NUMEROS: Record<string, number> = { um: 1, uma: 1, dois: 2, duas: 2, tres: 3, quatro: 4, cinco: 5, seis: 6, sete: 7, oito: 8, nove: 9, dez: 10, quinze: 15 };
const dois = (n: number) => String(n).padStart(2, '0');

const URGENTE = /\b(urgente|urgencia|emergencia|o quanto antes|quanto antes|o mais rapido|mais rapido possivel|o mais breve|assim que (der|puder|possivel)|pra ja|para ja|agora mesmo|hoje ainda|ainda hoje|tem (vaga |horario )?(pra|para) hoje|encaixe|me encaixa|consegue me encaixar)\b/;

const RESPONDER_DEPOIS = /\b(te (falo|aviso|respondo|retorno|chamo|confirmo|digo)|eu (vejo|confirmo) e|vou ver e|vou pensar|falo com (meu|minha))\b/;

/** Quando ela quer ser atendida, num texto dela escrito no dia `ref` (número do dia na Bahia). */
export function quandoQuerNoTexto(texto: string, ref: number): Desejo | undefined {
  const t = ` ${semAcento(texto ?? '').replace(/\s+/g, ' ')} `;
  // "amanhã te falo", "hoje eu vejo e te aviso": é sobre responder, não sobre o atendimento.
  if (RESPONDER_DEPOIS.test(t)) return undefined;
  if (URGENTE.test(t)) return { dia: ref, urgente: true, rotulo: 'urgente' };
  if (/\bdepois de amanha\b/.test(t)) return { dia: ref + 2, urgente: false, rotulo: 'depois de amanhã' };
  if (/\bamanha\b/.test(t)) return { dia: ref + 1, urgente: false, rotulo: 'amanhã' };
  if (/\bhoje\b/.test(t)) return { dia: ref, urgente: false, rotulo: 'hoje' };
  // "daqui a 3 dias", "daqui a uma semana", "daqui a 2 semanas", "daqui a um mês"
  const daqui = /\bdaqui (?:a )?(\d{1,2}|um|uma|dois|duas|tres|quatro|cinco|seis|sete|oito|nove|dez|quinze) (dias?|semanas?|mes(?:es)?)\b/.exec(t);
  if (daqui) {
    const n = /^\d+$/.test(daqui[1]!) ? Number(daqui[1]) : (NUMEROS[daqui[1]!] ?? 1);
    const dias = daqui[2]!.startsWith('dia') ? n : daqui[2]!.startsWith('semana') ? 7 * n : 30 * n;
    return { dia: ref + dias, urgente: false, rotulo: dias <= 1 ? 'amanhã' : `daqui a ${daqui[1]} ${daqui[2]}` };
  }
  // 05/12, 5/12/2026
  const data = /\b(\d{1,2})\/(\d{1,2})(?:\/(\d{2,4}))?\b/.exec(t);
  if (data) {
    const d = Number(data[1]); const m = Number(data[2]) - 1;
    if (d >= 1 && d <= 31 && m >= 0 && m <= 11) {
      const hoje = partes(ref);
      let a = data[3] ? (data[3].length === 2 ? 2000 + Number(data[3]) : Number(data[3])) : hoje.a;
      if (!data[3] && numDe(a, m, d) < ref - 1) a++;
      return { dia: numDe(a, m, d), urgente: false, rotulo: `dia ${dois(d)}/${dois(m + 1)}` };
    }
  }
  // "dia 5", "no dia 20"
  const diaN = /\bdia (\d{1,2})\b/.exec(t);
  if (diaN) {
    const d = Number(diaN[1]);
    if (d >= 1 && d <= 31) {
      const hoje = partes(ref);
      let alvo = numDe(hoje.a, hoje.m, d);
      if (d < hoje.d) alvo = numDe(hoje.a, hoje.m + 1, d);
      const p = partes(alvo);
      return { dia: alvo, urgente: false, rotulo: `dia ${dois(p.d)}/${dois(p.m + 1)}` };
    }
  }
  // dia da semana: "quinta", "sábado", "sexta-feira", "na segunda que vem", "sábado da semana que vem"
  const ds = new RegExp(`\\b(${DIAS.join('|')})(?:[ -]feira)?\\b(?! (vez|opcao|via|mao|parte|sessao|aplicacao))`).exec(t);
  if (ds) {
    const alvoDow = DIAS.indexOf(ds[1]!);
    let delta = (alvoDow - diaSemana(ref) + 7) % 7;
    const depois = t.slice(ds.index, ds.index + 40);
    if (/^\S+(?:[ -]feira)? (?:da |na )?(?:semana que vem|proxima semana)/.test(depois.trim())) delta += 7;
    else if (delta === 0 && /^\S+(?:[ -]feira)? que vem/.test(depois.trim())) delta = 7;
    return { dia: ref + delta, urgente: false, rotulo: delta >= 7 ? `${NOME_DIA[alvoDow]} da outra semana` : NOME_DIA[alvoDow]! };
  }
  if (/\b(fim|final) de semana\b/.test(t)) {
    const dow = diaSemana(ref);
    return { dia: dow === 0 || dow === 6 ? ref : ref + (6 - dow), urgente: false, rotulo: 'fim de semana' };
  }
  if (/\b(essa|esta|nessa|nesta) semana\b/.test(t)) {
    const dow = diaSemana(ref);
    const domingo = ref + ((7 - dow) % 7);
    return { dia: Math.min(ref + 3, domingo), urgente: false, rotulo: 'essa semana' };
  }
  if (/\b(semana que vem|proxima semana|outra semana)\b/.test(t)) {
    const dow = diaSemana(ref);
    return { dia: ref + ((8 - dow) % 7 || 7), urgente: false, rotulo: 'semana que vem' };
  }
  if (/\b(fim|final) do mes\b/.test(t)) {
    const p = partes(ref);
    return { dia: numDe(p.a, p.m + 1, 0), urgente: false, rotulo: 'fim do mês' };
  }
  if (/\b(mes que vem|proximo mes|outro mes)\b/.test(t)) {
    const p = partes(ref);
    return { dia: numDe(p.a, p.m + 1, 1), urgente: false, rotulo: 'mês que vem' };
  }
  const mes = new RegExp(`\\b(?:em|no inicio de|pra|para|ate|so em) (${MESES.join('|')})\\b`).exec(t);
  if (mes) {
    const p = partes(ref);
    const m = MESES.indexOf(mes[1]!);
    if (m !== p.m) return { dia: numDe(m < p.m ? p.a + 1 : p.a, m, 1), urgente: false, rotulo: `em ${mes[1] === 'marco' ? 'março' : mes[1]}` };
  }
  return undefined;
}

/** O que ela disse por último sobre quando quer (procura da mensagem mais nova para a mais antiga, até 15). */
export function quandoQuer(mensagens: PedidoRegra['mensagens']): (Desejo & { ditoEm: Date }) | undefined {
  const daCliente = mensagens.filter((m) => m.autor === 'cliente').slice().sort((a, b) => new Date(b.em).getTime() - new Date(a.em).getTime()).slice(0, 15);
  for (const m of daCliente) {
    const d = quandoQuerNoTexto(m.texto ?? '', diaNum(new Date(m.em)));
    if (d) return { ...d, ditoEm: new Date(m.em) };
  }
  return undefined;
}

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

const NAO_QUER = /\b(nao (quero|tenho interesse|preciso mais|vou querer|vou fazer|vou poder|posso agora|e pra mim|me interessa)|desisti|sem interesse|para de (mandar|me mandar)|pare de|sair da lista|nao me (mande|mandem|chame)|deixa pra la|fica pra proxima|ja resolvi|ja fiz em outro|ja agendei em outro)\b/;

/** Faixa de nota de cada calor, pelos limites da empresa (o calor sai da nota: quente ≥ quente, morno ≥ morno). */
export function faixa(calor: Calor, cfg: Pick<ConfigNota, 'quente' | 'morno'>): { min: number; max: number } {
  if (calor === 'quente') return { min: cfg.quente, max: 100 };
  if (calor === 'morno') return { min: cfg.morno, max: Math.max(cfg.morno, cfg.quente - 1) };
  return { min: 0, max: Math.max(0, cfg.morno - 1) };
}
/** Nota dentro da faixa: `forca` 1 = topo da faixa, 0 = base. */
const naFaixa = (f: { min: number; max: number }, forca: number) => Math.round(f.min + (f.max - f.min) * Math.max(0, Math.min(1, forca)));

/** Temperatura por regra. undefined = sem temperatura (a cliente ainda não escreveu, ou já agendou/finalizou). */
export function temperaturaPorRegra(p: PedidoRegra): ResultadoRegra | undefined {
  const msgs = p.mensagens.filter((m) => m.autor !== 'sistema').slice().sort((a, b) => new Date(a.em).getTime() - new Date(b.em).getTime());
  const daCliente = msgs.filter((m) => m.autor === 'cliente');
  if (!daCliente.length) return undefined;
  const etapa = p.conversa.etapa;
  // Já agendou (ou já foi atendida): a urgência acabou; a coluna Agendado já diz tudo. Sem ícone.
  if (etapa === 'agendada' || etapa === 'confirmacao' || etapa === 'compareceu' || etapa === 'manutencao') return undefined; // confirmacao-presenca: Confirmação é agendada (sem ícone)
  const { cfg } = p;
  const hoje = diaNum(p.agora);
  const ultimaCliente = daCliente.at(-1)!;
  const desdeCliente = Math.max(0, p.agora.getTime() - new Date(ultimaCliente.em).getTime());
  const ultima = msgs.at(-1)!;
  const esperando = ultima.autor === 'cliente';
  // "Não está respondendo": a loja falou por último e ela não voltou.
  const semResponder = esperando ? 0 : Math.max(0, p.agora.getTime() - new Date(ultima.em).getTime());
  const respostaMin = tempoMedioResposta(msgs);

  let calor: Calor;
  let forca = 0.5;
  let motivo: string;
  let diasAte: number | undefined;
  const ultimoTexto = semAcento(ultimaCliente.texto ?? '');
  if (etapa === 'perdida') { calor = 'frio'; forca = 0; motivo = 'perdido'; }
  else if (NAO_QUER.test(ultimoTexto)) { calor = 'frio'; forca = 0.1; motivo = 'não quer'; }
  else {
    const q = quandoQuer(daCliente);
    if (!q) { calor = 'morno'; forca = 0.3; motivo = 'sem data ainda'; }
    else {
      const alvo = q.urgente ? Math.max(q.dia, diaNum(q.ditoEm)) : q.dia;
      diasAte = alvo - hoje;
      const domingo = hoje + ((7 - diaSemana(hoje)) % 7);
      if (q.urgente && diasAte >= 0) { calor = 'quente'; forca = 1; motivo = 'quer com urgência'; }
      else if (diasAte < 0) { calor = 'morno'; forca = 0.2; motivo = `a data passou (${q.rotulo})`; }
      else if (diasAte <= cfg.quenteDias) { calor = 'quente'; forca = 1 - diasAte / (cfg.quenteDias + 1); motivo = diasAte === 0 ? 'quer para hoje' : diasAte === 1 ? 'quer para amanhã' : `quer ${q.rotulo === 'depois de amanhã' ? 'depois de amanhã' : q.rotulo}`; }
      else if (alvo <= domingo) { calor = 'morno'; forca = 0.8; motivo = `quer ${q.rotulo}`; }
      else { calor = 'frio'; forca = Math.max(0, 1 - (diasAte - 7) / 30); motivo = `quer ${q.rotulo}`; }
    }
    // Não está respondendo: esfria, mesmo com data perto.
    if (semResponder > cfg.frioDias * DIA) { calor = 'frio'; forca = Math.min(forca, 0.5); motivo = `sem responder há ${tempoCurto(semResponder / MINUTO)}`; }
    else if (semResponder > cfg.mornoHoras * HORA && calor === 'quente') { calor = 'morno'; forca = 0.5; motivo = `sem responder há ${tempoCurto(semResponder / MINUTO)}`; }
  }
  const f = faixa(calor, cfg);
  const nota = naFaixa(f, forca);

  const passo = etapa === 'perdida' || motivo === 'não quer' ? 'Tentar de novo mais tarde'
    : esperando ? (calor === 'quente' ? 'Mandar horários livres' : diasAte === undefined ? 'Perguntar o melhor dia' : 'Responder a cliente')
    : desdeCliente > 24 * HORA ? 'Cobrar resposta' : 'Esperar a resposta';
  const quando: Quando = etapa === 'perdida' || motivo === 'não quer' ? 'sem_pressa' : esperando ? 'agora' : calor === 'quente' ? 'hoje' : desdeCliente > 3 * DIA ? 'esta_semana' : desdeCliente > DIA ? 'hoje' : 'amanha';
  return { nota, calor, motivo: curto(motivo, 40), passo, quando, min: f.min, max: f.max, ...(diasAte !== undefined ? { diasAte } : {}), ...(respostaMin !== undefined ? { respostaMin } : {}) };
}

/** Parte da IA guardada (nota, motivo e quando avaliou). */
export interface ParteIa {
  nota: number;
  motivo: string;
  em: Date;
}

/**
 * Combina a regra com a nota da IA. A IA segue a MESMA régua: o calor é o da regra (pela data que a cliente quer e
 * por estar ou não respondendo); a nota da IA só refina dentro da faixa desse calor. O motivo é o da régua
 * ("quer para amanhã", "sem data ainda"). Sem regra (desligada pela empresa), vale a IA sozinha.
 */
export function combinar(regra: ResultadoRegra | undefined, ia: ParteIa | undefined, _ultimaMensagem?: Date): { nota: number; motivo: string; deIa: boolean } | undefined {
  if (!regra && !ia) return undefined;
  if (!regra) return { nota: ia!.nota, motivo: ia!.motivo, deIa: true };
  if (!ia) return { nota: regra.nota, motivo: regra.motivo, deIa: false };
  return { nota: Math.max(regra.min, Math.min(regra.max, Math.round(ia.nota))), motivo: regra.motivo, deIa: true };
}
