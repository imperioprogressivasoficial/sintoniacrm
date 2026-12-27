import { describe, expect, it } from 'vitest';
import { FRASE_TABELA_FIXA, semPrecoPorComprimento } from '../src/ai/agente.js';

/* dono 02/12: "não precisa enviar texto explicando valores, apenas segue a tabela fixa". */
describe('Preço: só a frase "a partir de" junto da tabela', () => {
  it('a mensagem com a lista de valores vira a frase; apresentação e pergunta ficam', () => {
    const t = [
      'Boa noite! Bem-vinda à Império Progressivas!',
      'A progressiva é a partir de R$ 199,90 (Essencial). A Ultra Liss, a mais indicada, é R$ 269,90, e a Transformação Completa é R$ 599,90.',
      'Para qual unidade deseja agendar?',
    ].join('\n---\n');
    const r = semPrecoPorComprimento(t).split('\n---\n');
    expect(r).toEqual(['Boa noite! Bem-vinda à Império Progressivas!', FRASE_TABELA_FIXA, 'Para qual unidade deseja agendar?']);
  });
  it('a frase certa fica como está; texto sem preço não muda', () => {
    expect(semPrecoPorComprimento('A progressiva é a partir de R$ 199,90. Segue nossa tabela do Liso Infinito')).toBe('A progressiva é a partir de R$ 199,90. Segue nossa tabela do Liso Infinito');
    expect(semPrecoPorComprimento('Para qual unidade?')).toBe('Para qual unidade?');
  });
});
