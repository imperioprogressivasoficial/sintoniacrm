import { beforeEach, describe, expect, it } from 'vitest';
import { blocoCatalogo, esquecerCatalogo } from '../src/ai/catalogo-servicos.js';
import { reiniciarUnidades } from '../src/unidades.js';

/** dono 01/12: a Serena já sabe os serviços e valores da agenda (Trinks), como o Espaço Rainha. */
describe('catálogo de serviços da agenda', () => {
  beforeEach(() => { esquecerCatalogo(); reiniciarUnidades(); });
  it('lista nome, preço e duração por unidade; guarda e não busca de novo', async () => {
    let chamadas = 0;
    const fonte = { sistema: 'trinks', async listarServicos() { chamadas++; return [
      { id: 1, nome: 'Corte feminino', categoria: 'Corte', duracaoEmMinutos: 60, preco: 100 },
      { id: 2, nome: 'Escondido', duracaoEmMinutos: 30, preco: 50, visivelParaCliente: false },
    ]; } } as never;
    const t = await blocoCatalogo(fonte);
    expect(t).toContain('<servicos_da_agenda>');
    expect(t).toContain('Corte feminino [Corte]: R$ 100,00, 60 min');
    expect(t).not.toContain('Escondido');
    const n = chamadas;
    await blocoCatalogo(fonte);
    expect(chamadas).toBe(n);
  });
  it('dono 02/12: progressiva (Ultra Liss) nunca leva o preço do cadastro, só a tabela', async () => {
    const fonte = { sistema: 'trinks', async listarServicos() { return [
      { id: 3, nome: 'Progressiva Ultra Liss', duracaoEmMinutos: 180, preco: 199.9 },
      { id: 4, nome: 'Corte feminino', duracaoEmMinutos: 60, preco: 100 },
    ]; } } as never;
    const t = await blocoCatalogo(fonte);
    expect(t).not.toContain('199,90');
    expect(t).toContain('Progressiva Ultra Liss: preço pela tabela de valores (imagem), 180 min');
    expect(t).toContain('Corte feminino: R$ 100,00');
  });
  it('agenda fora do ar: bloco vazio, sem travar', async () => {
    const fonte = { sistema: 'trinks', async listarServicos() { throw new Error('fora'); } } as never;
    expect(await blocoCatalogo(fonte)).toBe('');
    expect(await blocoCatalogo(undefined)).toBe('');
  });
});
