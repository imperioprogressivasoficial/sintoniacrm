import type pg from 'pg';
import type { AlvoNumero, LimpezaNumero, Resumo } from '../conexoes/troca-numero.js';

/**
 * limpeza-chips (dono 27/12: "tem muita mensagem no nosso sistema, quero que você limpasse… Apague"): apaga de vez as
 * conversas dos chips antigos (WhatsApp pelo QR Code), para começar janeiro limpo na API oficial.
 *
 * Fica: agendamentos e vendas (nos relatórios, sem a conversa), fichas de quem é cliente no Trinks, conversas da
 * equipe, grupos, quem pediu para não receber disparo, configurações, etiquetas e automações.
 * Os Pix já pagos ganham uma cópia (sintonia.backup_limpeza_chips) antes de sair com a conversa.
 * Nada é enviado para ninguém. Se cair no meio, roda de novo e continua de onde parou.
 */
export interface ResultadoLimpeza extends Resumo {
  pixGuardados: number;
  /** Conversas que ficaram, por motivo (só contagens). */
  ficaram: { equipe: number; outrosCanais: number; comMensagemNova: number };
}

export async function limparConversasDosChips(o: {
  pool: pg.Pool;
  limpeza: LimpezaNumero;
  empresaId: string;
  canais: string[];
  corte: Date;
  lote?: number;
  pausaMs?: number;
}): Promise<ResultadoLimpeza> {
  const r: ResultadoLimpeza = { conversas: 0, mensagens: 0, midias: 0, contatos: 0, pixGuardados: 0, ficaram: { equipe: 0, outrosCanais: 0, comMensagemNova: 0 } };
  await o.pool.query('create table if not exists sintonia.backup_limpeza_chips (id bigserial primary key, tabela text not null, linha jsonb not null, criado_em timestamptz not null default now())');
  const pix = await o.pool.query(
    `insert into sintonia.backup_limpeza_chips (tabela, linha)
     select 'pix_cobrancas', to_jsonb(p) from sintonia.pix_cobrancas p join sintonia.conversas c on c.id = p.conversa_id
      where c.empresa_id = $1 and c.canal_id = any($2::text[]) and c.equipe_em is null and p.pago_em is not null
        and not exists (select 1 from sintonia.backup_limpeza_chips b where b.tabela = 'pix_cobrancas' and b.linha->>'id' = p.id::text)`,
    [o.empresaId, o.canais],
  );
  r.pixGuardados = pix.rowCount ?? 0;

  for (const canalId of o.canais) {
    const alvo: AlvoNumero = { empresaId: o.empresaId, canalId, unidade: '', corte: o.corte, arquivadas: true, todasUnidades: true };
    const total = (await o.limpeza.resumo(alvo)).conversas;
    // Sem laço infinito: no máximo uma volta por conversa (+ folga).
    for (let i = 0; i <= total + 5; i++) {
      const x = await o.limpeza.apagarLote(alvo, o.lote ?? 25);
      if (!x.conversas) break;
      r.conversas += x.conversas;
      r.mensagens += x.mensagens;
      r.midias += x.midias;
      r.contatos += x.contatos;
      await new Promise<void>((ok) => setTimeout(ok, o.pausaMs ?? 50));
    }
  }

  // Conversa que estava "juntada" em uma que saiu: volta a valer sozinha (senão a mensagem nova dela ficaria escondida).
  await o.pool.query(
    `update sintonia.conversas c set juntada_em = null, arquivada_em = null, arquivada_motivo = null
      where c.empresa_id = $1 and c.juntada_em is not null and not exists (select 1 from sintonia.conversas p where p.id = c.juntada_em)`,
    [o.empresaId],
  );
  const { rows } = await o.pool.query<{ equipe: number; outros: number; novas: number }>(
    `select count(*) filter (where equipe_em is not null)::int as equipe,
            count(*) filter (where equipe_em is null and not (canal_id = any($2::text[])))::int as outros,
            count(*) filter (where equipe_em is null and canal_id = any($2::text[]))::int as novas
       from sintonia.conversas where empresa_id = $1`,
    [o.empresaId, o.canais],
  );
  r.ficaram = { equipe: rows[0]?.equipe ?? 0, outrosCanais: rows[0]?.outros ?? 0, comMensagemNova: rows[0]?.novas ?? 0 };
  return r;
}
