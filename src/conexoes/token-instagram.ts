import { createHash } from 'node:crypto';
import type { Conexoes } from './conexoes.js';

/**
 * Renova sozinha o token do Instagram (login do Instagram, token "IG…").
 *
 * A Meta dá 60 dias de validade a esse token. Um token com pelo menos 24 h e ainda válido pode ser trocado por outro
 * de mais 60 dias; vencido, só gerando outro no painel. Por isso a renovação roda toda semana, bem antes do prazo,
 * e vale também com o Instagram "Desligado" (senão ele venceria esperando ser ligado).
 * O token do login do Facebook (EAA…) não passa por aqui.
 *
 * Docs: https://developers.facebook.com/docs/instagram-platform/reference/refresh_access_token
 */
const URL_RENOVAR = 'https://graph.instagram.com/refresh_access_token';
const HORA = 3_600_000;
const DIA = 24 * HORA;
/** Token recém-colado: a Meta só renova depois de 24 h de vida. */
const ESPERA_TOKEN_NOVO = 25 * HORA;
const ENTRE_RENOVACOES = 7 * DIA;
const ENTRE_TENTATIVAS = 6 * HORA;
/** Falhando e faltando menos que isto (ou sem saber a validade), a gestão é avisada. */
const AVISAR_FALTANDO = 14 * DIA;
/** "Token inválido ou vencido" na Graph API: tentar de novo não resolve. */
const CODIGO_TOKEN_INVALIDO = 190;

interface Situacao {
  /** De qual token isto fala (resumo do token, nunca o token). Token trocado na tela = começa de novo. */
  marca: string;
  desde: string;
  renovadoEm?: string;
  venceEm?: string;
}

const marcaDe = (token: string) => createHash('sha256').update(token).digest('hex').slice(0, 16);

function lerSituacao(c: Conexoes, token: string): Situacao | undefined {
  try {
    const s = JSON.parse(c.get('instagramTokenSituacao') ?? '') as Situacao;
    return s.marca === marcaDe(token) && !Number.isNaN(Date.parse(s.desde)) ? s : undefined;
  } catch {
    return undefined;
  }
}

/** Token que vence e é renovado por aqui? */
export const tokenInstagramRenovavel = (token: string | undefined): token is string => Boolean(token?.startsWith('IG'));

/** Para a tela: até quando o token vale (só depois da primeira renovação, quando a Meta informa). */
export function validadeTokenInstagram(c: Conexoes): { renovaSozinho: boolean; venceEm: string | null } {
  const token = c.get('instagramToken');
  if (!tokenInstagramRenovavel(token)) return { renovaSozinho: false, venceEm: null };
  return { renovaSozinho: true, venceEm: lerSituacao(c, token)?.venceEm ?? null };
}

export interface OpcoesRenovador {
  conexoes: Conexoes;
  avisar?: (a: { titulo: string; texto: string; chave: string }) => Promise<unknown>;
  fetchFn?: typeof fetch;
  agora?: () => Date;
  log?: (msg: string, extra?: unknown) => void;
}

export type ResultadoRenovacao = 'nada' | 'anotado' | 'renovado' | 'falhou' | 'trocado';

export class RenovadorTokenInstagram {
  private ultimaFalha?: { marca: string; em: number };
  private rodando = false;

  constructor(private readonly o: OpcoesRenovador) {}

  async tick(): Promise<ResultadoRenovacao> {
    if (this.rodando) return 'nada';
    this.rodando = true;
    try {
      return await this.rodar();
    } finally {
      this.rodando = false;
    }
  }

  private async rodar(): Promise<ResultadoRenovacao> {
    const { conexoes } = this.o;
    const token = conexoes.get('instagramToken');
    if (!tokenInstagramRenovavel(token)) return 'nada';
    const agora = (this.o.agora?.() ?? new Date()).getTime();
    const marca = marcaDe(token);
    const s = lerSituacao(conexoes, token);
    if (!s) {
      await conexoes.salvar({ instagramTokenSituacao: JSON.stringify({ marca, desde: new Date(agora).toISOString() } satisfies Situacao) }, 'sistema');
      return 'anotado';
    }
    const proxima = s.renovadoEm ? Date.parse(s.renovadoEm) + ENTRE_RENOVACOES : Date.parse(s.desde) + ESPERA_TOKEN_NOVO;
    if (agora < proxima) return 'nada';
    if (this.ultimaFalha?.marca === marca && agora - this.ultimaFalha.em < ENTRE_TENTATIVAS) return 'nada';

    let novo: { token: string; segundos: number };
    try {
      novo = await this.pedir(token);
    } catch (e) {
      this.ultimaFalha = { marca, em: agora };
      const { codigo } = e as FalhaRenovacao;
      // Só o código: a mensagem de erro não pode levar o token para o log.
      this.o.log?.('Instagram: não deu para renovar o token', { codigo: codigo ?? 'sem resposta' });
      const invalido = codigo === CODIGO_TOKEN_INVALIDO;
      const falta = s.venceEm ? Date.parse(s.venceEm) - agora : undefined;
      if (invalido || (falta === undefined ? agora - Date.parse(s.desde) > 3 * DIA : falta < AVISAR_FALTANDO)) {
        await this.o.avisar?.({
          titulo: invalido ? 'O Instagram desconectou' : 'O acesso do Instagram vai vencer',
          texto: `${invalido ? 'O token não vale mais.' : 'A renovação automática não está funcionando.'} Gere um token novo no painel da Meta e cole em Mais › Conexões › Instagram Direct.`,
          chave: `instagram-token-${marca}-${invalido ? 'invalido' : 'vencendo'}`,
        });
      }
      return 'falhou';
    }
    // Alguém colou outro token enquanto a Meta respondia: vale o da pessoa.
    if (conexoes.get('instagramToken') !== token) return 'trocado';
    this.ultimaFalha = undefined;
    const em = new Date(agora).toISOString();
    const situacao: Situacao = { marca: marcaDe(novo.token), desde: em, renovadoEm: em, venceEm: new Date(agora + novo.segundos * 1000).toISOString() };
    await conexoes.salvar({ instagramToken: novo.token, instagramTokenSituacao: JSON.stringify(situacao) }, 'sistema');
    this.o.log?.('Instagram: token renovado', { venceEm: situacao.venceEm });
    return 'renovado';
  }

  private async pedir(token: string): Promise<{ token: string; segundos: number }> {
    const q = new URLSearchParams({ grant_type: 'ig_refresh_token', access_token: token });
    let resp: Response;
    try {
      resp = await (this.o.fetchFn ?? fetch)(`${URL_RENOVAR}?${q}`, { signal: AbortSignal.timeout(30_000) });
    } catch {
      throw new FalhaRenovacao();
    }
    const j = (await resp.json().catch(() => ({}))) as { access_token?: unknown; expires_in?: unknown; error?: { code?: number } };
    const segundos = Number(j.expires_in);
    if (!resp.ok || typeof j.access_token !== 'string' || !j.access_token || !(segundos > 0)) throw new FalhaRenovacao(j.error?.code ?? resp.status);
    return { token: j.access_token, segundos };
  }
}

class FalhaRenovacao extends Error {
  constructor(readonly codigo?: number) {
    super('A Meta não renovou o token do Instagram');
  }
}
