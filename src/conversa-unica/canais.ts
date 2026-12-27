import type { CanalDaConversa, Conversa } from '../domain.js';
import { normalizarTelefoneBR } from '../leads/telefone-br.js';

/**
 * conversa-unica (dono 29/11): a mesma cliente numa conversa só, venha por qualquer chip, Instagram ou Messenger.
 * Funções puras sobre os canais de uma conversa (quem grava é a Sintonia e o serviço de junção).
 */

/** Configuração da empresa (Mais › Conversa única). */
export interface ConfigConversaUnica {
  /**
   * true = "por empresa": a cliente que escreve para o número de outra unidade continua na conversa que já existe
   * (a mais recente). false = "por unidade": cada unidade tem a sua conversa com ela (como antes).
   */
  entreUnidades: boolean;
  /** A cliente informou no Instagram/Messenger um telefone que bate com outra conversa: perguntar se junta. */
  sugerirJuntar: boolean;
  /** Linha no meio da conversa quando a cliente troca de número/canal. */
  avisarTroca: boolean;
}

export const CONFIG_PADRAO: ConfigConversaUnica = { entreUnidades: true, sugerirJuntar: true, avisarTroca: true };

/** Mais canais que isso numa conversa só é exagero: ficam os mais recentes. */
export const MAX_CANAIS = 12;

/** "ig:123", "fb:456" ou "tt:789": a cliente numa rede social (não é telefone). */
export const ehEnderecoSocial = (endereco: string) => /^(fb|ig|tt):/.test(endereco);

/**
 * Canais da conversa, sempre com o canal atual (conversas antigas não têm a lista: vale o canal e o telefone dela).
 */
export function canaisDe(c: Pick<Conversa, 'canais' | 'canalId' | 'telefone' | 'ultimaMensagemCliente'>): CanalDaConversa[] {
  const lista = [...(c.canais ?? [])];
  if (!lista.some((k) => k.canalId === c.canalId)) {
    lista.unshift({ canalId: c.canalId, endereco: c.telefone, ...(c.ultimaMensagemCliente ? { ultimaCliente: c.ultimaMensagemCliente } : {}) });
  }
  return lista;
}

/** Endereço da cliente num canal da loja: o que ela usou ali; sem registro, o telefone da conversa. */
export function enderecoNoCanal(c: Pick<Conversa, 'canais' | 'canalId' | 'telefone' | 'ultimaMensagemCliente'>, canalId: string): string {
  return canaisDe(c).find((k) => k.canalId === canalId)?.endereco ?? c.telefone;
}

/**
 * Última mensagem da cliente por um canal (janela de 24 h). Sem registro do canal: o canal atual vale a última
 * mensagem da conversa (comportamento antigo); outro canal, nunca falou por ali.
 */
export function ultimaClienteNoCanal(c: Pick<Conversa, 'canais' | 'canalId' | 'telefone' | 'ultimaMensagemCliente'>, canalId: string): Date | undefined {
  const k = (c.canais ?? []).find((x) => x.canalId === canalId)?.ultimaCliente;
  // O canal atual é sempre o último em que ela escreveu: vale também a última mensagem da conversa.
  const daConversa = canalId === c.canalId ? c.ultimaMensagemCliente : undefined;
  if (k && daConversa) return k > daConversa ? k : daConversa;
  return k ?? daConversa;
}

/** Registra que a cliente escreveu por `canalId`/`endereco` em `em` (só avança a data). Devolve a lista nova. */
export function registrarCanal(c: Pick<Conversa, 'canais' | 'canalId' | 'telefone' | 'ultimaMensagemCliente'>, canalId: string, endereco: string, em: Date, origem?: string): CanalDaConversa[] {
  const lista = canaisDe(c).map((k) => ({ ...k }));
  const k = lista.find((x) => x.canalId === canalId);
  if (k) {
    k.endereco = endereco;
    if (!k.ultimaCliente || k.ultimaCliente.getTime() < em.getTime()) k.ultimaCliente = em;
  } else lista.push({ canalId, endereco, ultimaCliente: em, ...(origem ? { origem } : {}) });
  return lista
    .sort((a, b) => (b.ultimaCliente?.getTime() ?? 0) - (a.ultimaCliente?.getTime() ?? 0))
    .slice(0, MAX_CANAIS);
}

/** Junta as listas de canais de duas conversas (os da outra levam a origem, para "Separar"). */
export function juntarCanais(principal: Conversa, outra: Conversa): CanalDaConversa[] {
  const lista = canaisDe(principal).map((k) => ({ ...k }));
  for (const k of canaisDe(outra)) {
    const ja = lista.find((x) => x.canalId === k.canalId && x.endereco === k.endereco);
    if (ja) {
      if (k.ultimaCliente && (!ja.ultimaCliente || ja.ultimaCliente < k.ultimaCliente)) ja.ultimaCliente = k.ultimaCliente;
      continue;
    }
    const mesmoCanal = lista.find((x) => x.canalId === k.canalId);
    // Mesmo número da loja, outro endereço da cliente (raro): fica o mais recente.
    if (mesmoCanal) {
      if ((k.ultimaCliente?.getTime() ?? 0) > (mesmoCanal.ultimaCliente?.getTime() ?? 0)) Object.assign(mesmoCanal, { ...k, origem: k.origem ?? outra.id });
      continue;
    }
    lista.push({ ...k, origem: k.origem ?? outra.id });
  }
  return lista.sort((a, b) => (b.ultimaCliente?.getTime() ?? 0) - (a.ultimaCliente?.getTime() ?? 0)).slice(0, MAX_CANAIS);
}

/**
 * Telefones que a cliente escreveu na mensagem ("meu zap é (71) 98812-4471", "71988124471", "+55 71 9 8812 4471").
 * Só celulares e fixos brasileiros que normalizam com certeza. Nunca o próprio texto inteiro de números longos (CPF etc.).
 */
export function telefonesNoTexto(texto: string): string[] {
  const saida = new Set<string>();
  const re = /(?:\+?\s?55[\s.-]?)?\(?\b\d{2}\)?[\s.-]?9?[\s.-]?\d{4}[\s.-]?\d{4}\b/g;
  for (const m of String(texto ?? '').matchAll(re)) {
    const bruto = m[0];
    const digitos = bruto.replace(/\D/g, '');
    if (digitos.length < 10 || digitos.length > 13) continue;
    const n = normalizarTelefoneBR(bruto);
    if (n.ok) saida.add(n.telefone);
  }
  return [...saida];
}
