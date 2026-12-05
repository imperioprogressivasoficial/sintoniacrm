import { describe, expect, it } from 'vitest';
import { iaAtendendo } from '../src/conversa/lista-filtrada.js';

/* dono 02/12: com a Serena pausada, "IA atendendo" mostra só as conversas com "Serena só aqui" (ligada nesta pausa). */
describe('Filtro "IA atendendo"', () => {
  const pausa = new Date('2026-12-02T12:00:00Z');
  const lib = (iso: string) => ({ porId: null, porNome: 'Bruno', em: new Date(iso) });
  it('Serena ligada: toda conversa no modo IA', () => {
    expect(iaAtendendo({ modo: 'ia' }, {})).toBe(true);
    expect(iaAtendendo({ modo: 'humano' } as never, {})).toBe(false);
  });
  it('Serena pausada: só a "Serena só aqui" ligada durante esta pausa', () => {
    const ctx = { soAqui: { desde: pausa } };
    expect(iaAtendendo({ modo: 'ia' }, ctx)).toBe(false);
    expect(iaAtendendo({ modo: 'ia', iaLiberada: lib('2026-12-02T12:30:00Z') }, ctx)).toBe(true);
    expect(iaAtendendo({ modo: 'ia', iaLiberada: lib('2026-12-01T12:30:00Z') }, ctx)).toBe(false); // de uma pausa antiga
    expect(iaAtendendo({ modo: 'ia', iaLiberada: lib('2026-12-01T12:30:00Z') }, { soAqui: { desde: null } })).toBe(true);
  });
});
