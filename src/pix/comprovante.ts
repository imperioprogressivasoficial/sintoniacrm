import { betaZodOutputFormat } from '@anthropic-ai/sdk/helpers/beta/zod';
import { z } from 'zod';
import type { ClienteClaudeParse } from '../ai/copiloto.js';
import type { LeitorComprovante } from './pix.js';

/**
 * pix-sinal: a IA lê o comprovante de Pix que a cliente mandou (foto ou PDF) e devolve valor e quem recebeu,
 * em saída estruturada. Quem confere com a cobrança é src/pix/pix.ts (conferirComprovante): aqui só se lê.
 */

const Leitura = z.object({
  eh_comprovante: z.boolean().describe('true só se for um comprovante (recibo) de Pix ou transferência já feita'),
  valor: z.number().nullable().describe('Valor pago em reais (ex.: 100.5); null se não der para ler'),
  recebedor_nome: z.string().nullable().describe('Nome de quem RECEBEU (destino/favorecido), como está escrito; null se não aparece'),
  recebedor_chave: z.string().nullable().describe('Chave Pix ou documento (CPF/CNPJ) de quem RECEBEU, como está escrito (pode ter asteriscos); null se não aparece'),
});

const INSTRUCOES = `Você lê comprovantes de Pix enviados por clientes de uma loja.
Responda só com o que está escrito na imagem ou no PDF. Não invente.
- eh_comprovante: é um comprovante de pagamento Pix/transferência concluído? (foto de produto, print de conversa ou boleto não são).
- valor: o valor transferido.
- recebedor_nome e recebedor_chave: os dados do DESTINO (quem recebeu), nunca os de quem pagou.`;

export function leitorClaude(claude: ClienteClaudeParse, opcoes: { modelo: string }): LeitorComprovante {
  return async ({ conteudo, mimetype }) => {
    const base64 = conteudo.toString('base64');
    const arquivo =
      mimetype === 'application/pdf'
        ? ({ type: 'document', source: { type: 'base64', media_type: 'application/pdf', data: base64 } } as const)
        : ({ type: 'image', source: { type: 'base64', media_type: mimetype as 'image/jpeg' | 'image/png' | 'image/webp' | 'image/gif', data: base64 } } as const);
    const resp = await claude.beta.messages.parse({
      model: opcoes.modelo,
      max_tokens: 1000,
      system: [{ type: 'text', text: INSTRUCOES }],
      messages: [{ role: 'user', content: [arquivo, { type: 'text', text: 'Leia este comprovante.' }] }],
      output_config: { effort: 'low', format: betaZodOutputFormat(Leitura) },
    });
    const p = resp.stop_reason === 'refusal' ? null : resp.parsed_output;
    if (!p) return { ehComprovante: false, valor: null, recebedorNome: null, recebedorChave: null };
    return { ehComprovante: p.eh_comprovante, valor: p.valor, recebedorNome: p.recebedor_nome?.trim() || null, recebedorChave: p.recebedor_chave?.trim() || null };
  };
}
