import { describe, expect, it } from 'vitest';
import { ArmazemCadastroMemoria } from '../src/empresa/cadastro.js';
import { semearDocumentos } from '../src/empresa/semente-documentos.js';

describe('Documentos iniciais da empresa (knowledge/documentos/<empresa>)', () => {
  it('a Império recebe a imagem da tabela Liso Infinito uma vez, como tabela, sem duplicar', async () => {
    const cad = new ArmazemCadastroMemoria(async () => 'Império');
    // dono 02/12: + a imagem da Transformação Completa (para quem chega pelo anúncio dela)
    expect(await semearDocumentos({ empresaId: 'imperio', cadastro: cad })).toEqual(['Tabela Liso Infinito', 'Transformação Completa (anúncio)']);
    const docs = await cad.documentos('imperio');
    expect(docs).toHaveLength(2);
    const tabela = docs.find((d) => d.nome === 'Tabela Liso Infinito')!;
    expect(tabela).toMatchObject({ categoria: 'tabela', mimetype: 'image/jpeg', visivel: 'equipe' });
    expect(tabela.tamanho).toBeGreaterThan(100_000);
    expect(docs.find((d) => d.nome === 'Transformação Completa (anúncio)')).toMatchObject({ categoria: 'apresentacao', mimetype: 'image/jpeg' });
    expect(await semearDocumentos({ empresaId: 'imperio', cadastro: cad })).toEqual([]);
    expect(await cad.documentos('imperio')).toHaveLength(2);
  });

  it('não duplica quando a equipe já subiu uma parecida, e empresa sem pasta não recebe nada', async () => {
    const cad = new ArmazemCadastroMemoria(async () => 'Império');
    await cad.criarDocumento('imperio', { nome: 'Liso Infinito.jpg', categoria: 'tabela', descricao: '', visivel: 'equipe', mimetype: 'image/jpeg', enviadoPor: 'Bruno', conteudo: Buffer.from('x') });
    expect(await semearDocumentos({ empresaId: 'imperio', cadastro: cad })).toEqual(['Transformação Completa (anúncio)']); // a tabela já existia
    expect(await semearDocumentos({ empresaId: 'outra', cadastro: cad })).toEqual([]);
    expect(await cad.documentos('outra')).toHaveLength(0);
  });
});
