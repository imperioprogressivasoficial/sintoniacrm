import { describe, expect, it } from 'vitest';
import { semSeparador, separarMensagens, temSeparador } from '../src/ai/guarda.js';

/* pergunta-bonita: o "---" que a IA usa para separar mensagens nunca sai literal para a cliente. */
describe('separador "---" da IA', () => {
  it('parte só no separador, sem mexer no resto', () => {
    const t = 'Oi! Passando só para saber se ficou alguma dúvida.\n\n---\n\nSe preferir, já posso ver um horário. Qual dia fica melhor?';
    expect(temSeparador(t)).toBe(true);
    expect(separarMensagens(t)).toEqual(['Oi! Passando só para saber se ficou alguma dúvida.', 'Se preferir, já posso ver um horário. Qual dia fica melhor?']);
    expect(separarMensagens('---\nUma\n ---  \nDuas\n---')).toEqual(['Uma', 'Duas']);
    expect(separarMensagens('Texto **sem** separador\n\ncom parágrafos')).toEqual(['Texto **sem** separador\n\ncom parágrafos']);
    expect(separarMensagens('   ')).toEqual([]);
  });

  it('não confunde traços no meio da frase', () => {
    expect(temSeparador('De 10h---12h tem horário')).toBe(false);
    expect(temSeparador('Uma linha\n--- e mais texto')).toBe(false);
  });

  it('passou do máximo: o que sobra vai junto na última (nada se perde)', () => {
    expect(separarMensagens('a\n---\nb\n---\nc\n---\nd', 3)).toEqual(['a', 'b', 'c\n\nd']);
    expect(separarMensagens('a\n---\nb', 1)).toEqual(['a\n\nb']);
  });

  it('onde só cabe uma mensagem, o separador vira linha em branco', () => {
    expect(semSeparador('Oi!\n---\nTudo bem?')).toBe('Oi!\n\nTudo bem?');
    expect(semSeparador('Sem separador')).toBe('Sem separador');
  });
});
