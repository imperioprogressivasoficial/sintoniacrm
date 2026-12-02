import { describe, expect, it } from 'vitest';
import { tabelaSePerguntouPreco } from '../src/ai/agente.js';
import type { Mensagem } from '../src/domain.js';

/** dono 01/12: perguntou valor → a imagem da tabela vai junto, mesmo que a IA esqueça. */
const msg = (autor: Mensagem['autor'], texto: string, extra: Partial<Mensagem> = {}) => ({ id: texto, conversaId: 'c', autor, texto, em: new Date(), ...extra }) as Mensagem;
const crm = { documentos: async () => [{ id: 'd1', nome: 'Tabela Liso Infinito', categoria: 'tabela', mimetype: 'image/jpeg' }, { id: 'd2', nome: 'Contrato', categoria: 'outro', mimetype: 'application/pdf' }] };

describe('tabela quando perguntam preço', () => {
  it('perguntou valor: junta a imagem da tabela', async () => {
    const acoes: Array<{ tipo: string; id?: string }> = [];
    await tabelaSePerguntouPreco([msg('ia', 'Oi!'), msg('cliente', 'E o valor'), msg('cliente', 'Sabe informar')], crm, acoes);
    expect(acoes).toEqual([{ tipo: 'enviar_arquivo', origem: 'documento', id: 'd1', nome: 'Tabela Liso Infinito', legenda: null }]);
  });
  it('dono 02/12: ela cita o valor do anúncio, ou a resposta fala de preço: a tabela vai junto (sem trocar a resposta)', async () => {
    const a1: Array<{ tipo: string; id?: string }> = [];
    expect(await tabelaSePerguntouPreco([msg('cliente', 'Vim pelo anúncio e quero agendar minha transformação por R$599,99!')], crm, a1)).toBe('preco');
    expect(a1).toHaveLength(1);
    const a2: Array<{ tipo: string; id?: string }> = [];
    expect(await tabelaSePerguntouPreco([msg('cliente', 'Quero agendar')], crm, a2, undefined, 'A Transformação está em R$ 599,90.')).toBe('preco');
    expect(a2).toHaveLength(1);
    expect(await tabelaSePerguntouPreco([msg('cliente', 'Quanto custa?')], crm, [])).toBe('pergunta');
  });
  it('não perguntou preço, já mandou arquivo, ou a tabela acabou de ir: nada', async () => {
    const a1: Array<{ tipo: string }> = [];
    await tabelaSePerguntouPreco([msg('cliente', 'Tem horário amanhã?')], crm, a1);
    expect(a1).toEqual([]);
    const a2: Array<{ tipo: string }> = [{ tipo: 'enviar_arquivo' }];
    await tabelaSePerguntouPreco([msg('cliente', 'Quanto custa?')], crm, a2);
    expect(a2).toHaveLength(1);
    const a3: Array<{ tipo: string }> = [];
    await tabelaSePerguntouPreco([msg('ia', '', { anexo: { tipo: 'imagem', nomeArquivo: 'Tabela Liso Infinito' } as never }), msg('cliente', 'qual o preço?')], crm, a3);
    expect(a3).toEqual([]);
  });
});

import { preencherConfirmacao } from '../src/agenda/agendar.js';
describe('confirmação da unidade (Jeito de atender) no Agendar', () => {
  it('troca os colchetes pelos dados do agendamento', () => {
    const r = { valor: 0, clienteTrinksId: 1, agendamento: { trinksId: 9, unidade: 'norte', servico: 'Progressiva', profissional: 'Ana', inicio: new Date('2026-12-14T22:00:00Z'), duracaoMin: 180 } };
    const t = preencherConfirmacao('Agendamento confirmado 👑\nData: [DATA] ([dia da semana])\nHorário: [HORÁRIO]\nUnidade: [UNIDADE]\nOi [Primeiro Nome], chegue 10 min antes. [OUTRO]', 'Cleide Maria', r as never);
    expect(t).toContain('Data: 14/12 (segunda-feira)');
    expect(t).toContain('Horário: 19:00');
    expect(t).toContain('Unidade: Salvador Norte Shopping');
    expect(t).toContain('Oi Cleide,');
    expect(t).toContain('[OUTRO]');
  });
});

describe('dono 01/12: preço é tabela fixa, não depende do comprimento', () => {
  it('"depende do comprimento" vira a frase da tabela fixa; o resto fica igual', async () => {
    const { semPrecoPorComprimento, FRASE_TABELA_FIXA } = await import('../src/ai/agente.js');
    expect(semPrecoPorComprimento('Ana Maria, o valor depende do comprimento do seu cabelo. Ele bate no ombro, no meio das costas ou na cintura?')).toBe(FRASE_TABELA_FIXA);
    expect(semPrecoPorComprimento('Segue nossa tabela 😊')).toBe('Segue nossa tabela 😊');
  });
});
