import type { NumeroConectado } from '../app/sintonia.js';
import { CanalMeta, lerStatusMeta, lerWebhookMeta } from '../channels/meta.js';
import type { CanalWhatsApp, StatusRecebido } from '../channels/tipos.js';
import type { UnidadeId } from '../domain.js';
import type { OpcoesWebhookMeta } from '../server.js';
import { unidadesWhatsApp, type Conexoes } from './conexoes.js';
import { PREFIXO_INSTANCIA } from '../channels/evolution-admin.js';

/**
 * Números de WhatsApp em vigor, a partir das Conexões. Cada unidade usa a API escolhida na tela:
 * oficial (Meta, pelo Phone Number ID) ou não oficial (Evolution, pela instância do QR Code). Chip solto (sem amarra,
 * o padrão) é geral: atende todas as lojas e convive com os números oficiais.
 */
export interface FonteNumeros {
  conexoes: Conexoes;
  /** Canal da Evolution em vigor (undefined = sem endereço ou chave). */
  evolution?: CanalWhatsApp;
  /** Números da variável de ambiente SINTONIA_NUMEROS (configuração antiga). */
  doAmbiente?: Array<{ canalId: string; unidade: UnidadeId; canal: 'evolution' | 'meta' }>;
  /** Canal da Meta do ambiente (META_TOKEN), para os números antigos com canal "meta". */
  metaDoAmbiente?: CanalWhatsApp;
  /** Cache dos canais da Meta por unidade: só refaz quando o token ou a WABA mudam. */
  cacheMeta?: Map<string, { chave: string; canal: CanalWhatsApp }>;
  /** Para os testes: como criar o canal da Meta. */
  criarMeta?: (conta: { token: string; wabaId?: string }) => CanalWhatsApp;
  log?: (msg: string) => void;
}

export function numerosDasConexoes(f: FonteNumeros): NumeroConectado[] {
  const { conexoes } = f;
  const log = f.log ?? (() => {});
  const cache = f.cacheMeta ?? new Map();
  const criarMeta = f.criarMeta ?? ((c) => new CanalMeta(c));
  const lista: NumeroConectado[] = [];

  for (const n of f.doAmbiente ?? []) {
    const canal = n.canal === 'evolution' ? f.evolution : f.metaDoAmbiente;
    if (canal) lista.push({ canalId: n.canalId, unidade: n.unidade, canal });
    else log(`Número ${n.canalId} ignorado: canal ${n.canal} sem credenciais`);
  }

  for (const unidade of unidadesWhatsApp()) {
    if (conexoes.canalDaUnidade(unidade) !== 'meta') continue;
    const conta = conexoes.contaMeta(unidade);
    if (!conta) {
      log(`${unidade}: API oficial escolhida, mas faltam o Phone Number ID ou o token`);
      continue;
    }
    const chave = `${conta.token}|${conta.wabaId ?? ''}`;
    let c = cache.get(unidade);
    if (!c || c.chave !== chave) cache.set(unidade, (c = { chave, canal: criarMeta({ token: conta.token, wabaId: conta.wabaId }) }));
    // unidade-cliente: o número oficial só decide a unidade da conversa com "Amarrar este número a uma unidade" ligado.
    if (!lista.some((x) => x.canalId === conta.phoneNumberId)) lista.push({ canalId: conta.phoneNumberId, unidade, canal: c.canal, amarrado: conta.amarrado === true });
  }

  if (f.evolution) {
    for (const n of conexoes.numeros()) {
      // dono 23/12: os chips são gerais. Só o chip amarrado à loja sai quando ela passa para a API oficial; o solto continua.
      if (n.amarrado === true && conexoes.canalDaUnidade(n.unidade) === 'meta') continue;
      // unidade-cliente: chip sem amarra (o padrão) = conversa nova sem unidade; amarrado = nasce na unidade dele.
      if (!lista.some((x) => x.canalId === n.canalId)) lista.push({ ...n, canal: f.evolution, amarrado: n.amarrado === true });
    }
  }
  return lista;
}

/**
 * unidade-cliente: número de envio para uma unidade (Nova conversa, transmissão, API): o real amarrado a ela, o real
 * que ficou com ela (configuração antiga), um real sem amarra (o chip que atende todas) e, sem número real nenhum,
 * o de teste da unidade.
 */
export function numeroParaUnidade<N extends Pick<NumeroConectado, 'canalId' | 'unidade' | 'amarrado'>>(lista: readonly N[], unidade: string, ehReal: (n: N) => boolean): N | undefined {
  const reais = lista.filter(ehReal);
  return (
    reais.find((n) => n.unidade === unidade && n.amarrado !== false) ??
    reais.find((n) => n.unidade === unidade) ??
    reais.find((n) => n.amarrado === false) ??
    (reais.length ? undefined : lista.find((n) => n.unidade === unidade))
  );
}

/** Canais da API não oficial salvos em Conexões, com o nome da tela (ou "WhatsApp N", como na lista). */
export function canaisEvolution(numeros: Array<{ canalId: string; nome?: string }>): Array<{ canalId: string; nome: string }> {
  return numeros
    .filter((n) => n.canalId.startsWith(PREFIXO_INSTANCIA))
    .map((n, i) => ({ canalId: n.canalId, nome: n.nome?.trim() || `WhatsApp ${i + 1}` }));
}

/** Só lê o webhook da Meta (os envios saem pelo canal de cada unidade). */
const LEITOR_META: CanalWhatsApp = {
  tipo: 'meta',
  lerWebhook: lerWebhookMeta,
  lerStatus: lerStatusMeta,
  enviarTexto: () => Promise.reject(new Error('Leitor do webhook não envia')),
};

/**
 * O que o webhook da Meta aceita agora: os Verify Tokens de todas as unidades e o App Secret de cada uma,
 * valendo só para o número dela. A configuração antiga (META_APP_SECRET) vale para qualquer número.
 */
export function opcoesWebhookMeta(
  conexoes: Conexoes,
  ambiente: { verifyToken?: string; appSecret?: string; temNumerosMeta?: boolean },
  status?: (lista: StatusRecebido[]) => Promise<unknown>,
  modelos?: OpcoesWebhookMeta['modelos'] /* api-oficial */,
): OpcoesWebhookMeta {
  const segredos: OpcoesWebhookMeta['segredos'] = [];
  for (const u of unidadesWhatsApp()) {
    const conta = conexoes.contaMeta(u);
    // api-oficial: o App Secret da unidade também assina os avisos de modelo da WABA dela.
    if (conta?.appSecret) segredos.push({ appSecret: conta.appSecret, numeros: [conta.phoneNumberId], ...(conta.wabaId ? { wabas: [conta.wabaId] } : {}) });
  }
  if (ambiente.temNumerosMeta && ambiente.appSecret) segredos.push({ appSecret: ambiente.appSecret });
  return {
    canal: LEITOR_META,
    verifyTokens: [...conexoes.verifyTokensMeta(), ...(ambiente.verifyToken ? [ambiente.verifyToken] : [])],
    segredos,
    // auditoria 26/11: sem App Secret, nada entra (antes, número Meta no ambiente sem App Secret aceitava qualquer POST).
    semAssinatura: false,
    ...(status ? { status } : {}),
    ...(modelos ? { modelos } : {}),
  };
}
