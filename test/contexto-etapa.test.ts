import { describe, expect, it } from 'vitest';
import { contextoDaConversa } from '../src/ai/prompt.js';
import type { Conversa } from '../src/domain.js';

/* dono 02/12 ("que insistência é essa"): já agendada pela recepção, a Serena não recomeça o agendamento. */
describe('Contexto da conversa: etapa', () => {
  const base = { id: 'c1', empresaId: 'imperio', telefone: '5571988550001', nome: 'Adri', unidade: 'sumare', modo: 'ia' } as unknown as Conversa;
  const agora = new Date('2026-12-02T21:00:00Z');
  it('Agendado: avisa que já tem horário e para de perguntar unidade e nome', () => {
    const t = contextoDaConversa({ ...base, etapa: 'agendada' } as Conversa, agora);
    expect(t).toContain('Etapa da conversa: Agendado');
    expect(t).toContain('JÁ TEM horário marcado');
    expect(t).toContain('não pergunte unidade nem nome');
  });
  it('Em atendimento: nada a mais', () => {
    expect(contextoDaConversa({ ...base, etapa: 'em_conversa' } as Conversa, agora)).not.toContain('Etapa da conversa');
  });
});
