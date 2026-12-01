import { GraphMeta } from '../channels/meta.js';
import { GRAPH_FACEBOOK, GRAPH_INSTAGRAM } from '../channels/meta-social.js';
import type { Conexoes } from '../conexoes/conexoes.js';
import { contaDaRede } from '../conexoes/sociais.js';
import type { IconeOrigem } from './rastreio.js';

/**
 * origens-canais (dono 29/11): a linha de descrição embaixo de cada canal no filtro de origem.
 * WhatsApp → o número da loja (uma linha por número, separando API oficial e não oficial); Instagram → o @ da conta;
 * Facebook → o nome/@ da página; Anúncio (Meta) → o nome da conta de anúncios. Só o que a equipe pode ler (sem token).
 */
export interface CanalDescrito {
  icone: IconeOrigem;
  /** Número/conta da conversa (canal_id). Com ele, o filtro separa um número do outro. */
  canalId?: string;
  descricao?: string;
}

export interface FonteCanais {
  conexoes: Conexoes;
  /** Números em vigor (o mesmo da lista de números do app): canalId e o tipo do canal. */
  numeros: () => Array<{ canalId: string; tipo: string; nome?: string; unidade?: string }>;
  /** Número guardado do canal da Evolution (sintonia.whatsapp_numeros). */
  numeroGuardado?: (canalId: string) => Promise<string | null | undefined>;
  fetchFn?: typeof fetch;
  agora?: () => number;
}

/** "5571999998888" → "(71) 99999-8888". */
export function telefoneBonito(n?: string | null): string | undefined {
  const d = String(n ?? '').replace(/\D/g, '');
  if (!d) return undefined;
  const local = d.length >= 12 && d.startsWith('55') ? d.slice(2) : d;
  if (local.length === 11) return `(${local.slice(0, 2)}) ${local.slice(2, 7)}-${local.slice(7)}`;
  if (local.length === 10) return `(${local.slice(0, 2)}) ${local.slice(2, 6)}-${local.slice(6)}`;
  return `+${d}`;
}

const HORAS6 = 6 * 3600_000;

export class CanaisOrigem {
  private cache = new Map<string, { em: number; valor?: string }>();
  constructor(private readonly f: FonteCanais) {}

  private agora() {
    return this.f.agora?.() ?? Date.now();
  }

  /** Lê da Meta uma vez a cada 6 horas (falha: tenta de novo em 10 minutos). Nunca lança. */
  private async lembrar(chave: string, ler: () => Promise<string | undefined>): Promise<string | undefined> {
    const c = this.cache.get(chave);
    if (c && this.agora() - c.em < (c.valor ? HORAS6 : 600_000)) return c.valor;
    let valor: string | undefined;
    try {
      valor = (await ler())?.trim() || undefined;
    } catch {
      valor = c?.valor;
    }
    this.cache.set(chave, { em: this.agora(), valor });
    return valor;
  }

  private async json<T>(url: string, token: string): Promise<T> {
    const r = await (this.f.fetchFn ?? fetch)(url, { headers: { authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(8_000) });
    if (!r.ok) throw new Error(`status ${r.status}`);
    return (await r.json()) as T;
  }

  async listar(): Promise<CanalDescrito[]> {
    const c = this.f.conexoes;
    const saida: CanalDescrito[] = [];
    // WhatsApp: cada número, com o tipo (oficial = Cloud API da Meta; não oficial = Evolution/QR Code).
    for (const n of this.f.numeros()) {
      if (n.tipo !== 'evolution' && n.tipo !== 'meta') continue;
      let fone: string | undefined;
      if (n.tipo === 'evolution') fone = (await this.f.numeroGuardado?.(n.canalId).catch(() => undefined)) ?? undefined;
      else {
        const conta = n.unidade ? c.contaMeta(n.unidade) : undefined;
        if (conta && conta.phoneNumberId === n.canalId) fone = await this.lembrar(`wa:${n.canalId}`, async () => (await new GraphMeta(conta.token, this.f.fetchFn).infoNumero(n.canalId)).numero);
      }
      const descricao = telefoneBonito(fone) ?? n.nome?.trim() ?? undefined;
      saida.push({ icone: n.tipo === 'meta' ? 'whatsapp_oficial' : 'whatsapp', canalId: n.canalId, ...(descricao ? { descricao } : {}) });
    }
    // Instagram: o @ da conta conectada.
    const ig = contaDaRede(c, 'instagram');
    if (ig) {
      const base = ig.token.startsWith('IG') ? GRAPH_INSTAGRAM : GRAPH_FACEBOOK;
      const nome = await this.lembrar(`ig:${ig.contaId}`, async () => {
        const j = await this.json<{ username?: string; name?: string }>(`${base}/${encodeURIComponent(ig.token.startsWith('IG') ? 'me' : ig.contaId)}?fields=username,name`, ig.token);
        return j.username ? `@${j.username}` : j.name;
      });
      saida.push({ icone: 'instagram', canalId: ig.canalId, ...(nome ? { descricao: nome } : {}) });
    }
    // Facebook: a página (nome e @, quando tem).
    const fb = contaDaRede(c, 'messenger');
    if (fb) {
      const nome = await this.lembrar(`fb:${fb.contaId}`, async () => {
        const j = await this.json<{ username?: string; name?: string }>(`${GRAPH_FACEBOOK}/${encodeURIComponent(fb.contaId)}?fields=name,username`, fb.token);
        return [j.name, j.username ? `@${j.username}` : ''].filter(Boolean).join(' · ');
      });
      saida.push({ icone: 'facebook', canalId: fb.canalId, ...(nome ? { descricao: nome } : {}) });
    }
    // Anúncio (Meta): o nome da conta de anúncios (Conexões › Meta Ads).
    const act = c.get('metaAdsConta')?.split(',')[0]?.replace(/\D/g, ''); // rastreio-agendado: várias contas: a primeira
    const tokenAds = c.get('metaAdsToken') ?? c.get('capiToken');
    if (act) {
      const nome = tokenAds ? await this.lembrar(`act:${act}`, async () => (await this.json<{ name?: string }>(`${GRAPH_FACEBOOK}/act_${act}?fields=name`, tokenAds)).name) : undefined;
      saida.push({ icone: 'meta_ads', descricao: nome ?? `Conta ${act}` });
    }
    return saida;
  }
}
