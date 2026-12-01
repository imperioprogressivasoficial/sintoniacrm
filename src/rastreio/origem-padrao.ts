import type pg from 'pg';
import { z } from 'zod';
import type { Conversa } from '../domain.js';
import type { Origem } from './armazem.js';

/**
 * origem-temperatura (dono 01/12): "deixa automático a parte de identificar o canal que o lead veio. Se não tiver canal,
 * coloca como Estabelecimento."
 *
 * A Sintonia já lê sozinha o anúncio (clique para WhatsApp), o link rastreado, a rede social (Instagram, Messenger,
 * TikTok) e o que a cliente escreve ("vi no Instagram"). Quando nada disso existe, a conversa ganha a ORIGEM PADRÃO da
 * empresa: "Estabelecimento" (nome editável em Rastreamento e links). Fica marcada como padrão (origem_por 'padrao'):
 * qualquer sinal de verdade que chegar depois passa por cima, e a troca à mão da equipe vale mais que tudo.
 */
export const ConfigOrigem = z.object({
  /** Preenche a origem padrão sozinho (desligado: a conversa fica "Sem origem"). */
  ligado: z.boolean().default(true),
  /** Nome da origem padrão. */
  nome: z.string().trim().min(2, 'Escreva o nome da origem padrão.').max(40, 'Nome muito grande (até 40 letras).').default('Estabelecimento'),
});
export type ConfigOrigem = z.infer<typeof ConfigOrigem>;
export const CONFIG_ORIGEM_PADRAO: ConfigOrigem = ConfigOrigem.parse({});
export const AlteracaoOrigem = ConfigOrigem.partial().strict();

export function normalizarConfigOrigem(bruto: unknown): ConfigOrigem {
  const o = bruto && typeof bruto === 'object' ? (bruto as Record<string, unknown>) : {};
  const saida: Record<string, unknown> = { ...CONFIG_ORIGEM_PADRAO };
  for (const [k, campo] of Object.entries(ConfigOrigem.shape)) {
    const r = (campo as z.ZodTypeAny).safeParse(o[k]);
    if (r.success && o[k] !== undefined) saida[k] = r.data;
  }
  return saida as ConfigOrigem;
}

export interface ArmazemConfigOrigem {
  ler(empresaId: string): Promise<ConfigOrigem>;
  gravar(empresaId: string, c: ConfigOrigem, por: string): Promise<void>;
}

export class ArmazemConfigOrigemMemoria implements ArmazemConfigOrigem {
  private readonly m = new Map<string, ConfigOrigem>();
  async ler(empresaId: string) {
    return normalizarConfigOrigem(this.m.get(empresaId));
  }
  async gravar(empresaId: string, c: ConfigOrigem) {
    this.m.set(empresaId, { ...c });
  }
}

export class ArmazemConfigOrigemPostgres implements ArmazemConfigOrigem {
  constructor(private readonly pool: pg.Pool) {}
  async ler(empresaId: string) {
    const { rows } = await this.pool.query<{ config: unknown }>('select config from sintonia.origem_config where empresa_id = $1', [empresaId]);
    return normalizarConfigOrigem(rows[0]?.config);
  }
  async gravar(empresaId: string, c: ConfigOrigem, por: string) {
    await this.pool.query(
      `insert into sintonia.origem_config (empresa_id, config, atualizada_em, atualizada_por) values ($1, $2, now(), $3)
       on conflict (empresa_id) do update set config = excluded.config, atualizada_em = now(), atualizada_por = excluded.atualizada_por`,
      [empresaId, JSON.stringify(c), por],
    );
  }
}

/** Rede social da conversa pelo endereço da cliente ou pela conta da loja (ig:/fb:/tt: e ig-/fb-/tt-). */
export function redeDaConversa(c: Pick<Conversa, 'telefone' | 'canalId'>): 'instagram' | 'facebook' | 'tiktok' | undefined {
  const t = `${c.telefone ?? ''} ${c.canalId ?? ''}`;
  if (/(^|\s)ig[:-]/.test(t)) return 'instagram';
  if (/(^|\s)fb[:-]/.test(t)) return 'facebook';
  if (/(^|\s)tt[:-]/.test(t)) return 'tiktok';
  return undefined;
}

/** A origem padrão de uma conversa (ou undefined se a empresa desligou). */
export function origemPadrao(cfg: ConfigOrigem, c: Pick<Conversa, 'canalId'>, em: Date, primeiraMensagem?: string): Origem | undefined {
  if (!cfg.ligado) return undefined;
  return {
    canal: 'outro',
    fonte: 'loja',
    detalhe: cfg.nome,
    origemPor: 'padrao',
    em,
    ...(primeiraMensagem ? { primeiraMensagem: primeiraMensagem.slice(0, 500) } : {}),
    ...(c.canalId ? { canalConversa: c.canalId } : {}),
  };
}

/** Configuração da origem padrão com cache curto (lida a cada mensagem que chega). */
export class ServicoOrigemPadrao {
  private cache: { em: number; v: Promise<ConfigOrigem> } | undefined;
  constructor(
    private readonly o: {
      empresaId: string;
      armazem: ArmazemConfigOrigem;
      /** Troca o nome nas conversas que já estão com a origem padrão. */
      renomear?: (empresaId: string, nome: string) => Promise<number>;
    },
  ) {}

  config(): Promise<ConfigOrigem> {
    if (!this.cache || Date.now() - this.cache.em > 10_000) {
      const v = this.o.armazem.ler(this.o.empresaId).catch(() => CONFIG_ORIGEM_PADRAO);
      this.cache = { em: Date.now(), v };
    }
    return this.cache.v;
  }

  async alterar(bruto: unknown, por: string): Promise<{ config: ConfigOrigem; renomeadas: number }> {
    // Só os campos que vieram (o `.partial()` do zod devolve os outros com o padrão).
    const parse = AlteracaoOrigem.parse(bruto) as Record<string, unknown>;
    const alt = Object.fromEntries(Object.entries(parse).filter(([k]) => bruto !== null && typeof bruto === 'object' && Object.prototype.hasOwnProperty.call(bruto, k)));
    const antes = await this.o.armazem.ler(this.o.empresaId);
    const nova = ConfigOrigem.parse({ ...antes, ...alt });
    await this.o.armazem.gravar(this.o.empresaId, nova, por);
    this.cache = undefined;
    const renomeadas = nova.nome !== antes.nome && this.o.renomear ? await this.o.renomear(this.o.empresaId, nova.nome) : 0;
    return { config: nova, renomeadas };
  }
}
