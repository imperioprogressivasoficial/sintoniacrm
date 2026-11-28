import { describe, expect, it } from 'vitest';
import { ArmazemCadastroMemoria } from '../src/empresa/cadastro.js';
import { semearDocumentos } from '../src/empresa/semente-documentos.js';

describe('Documentos iniciais da empresa (knowledge/documentos/<empresa>)', () => {
  it('a Império recebe a imagem da tabela Liso Infinito uma vez, como tabela, sem duplicar', async () => {
    const cad = new ArmazemCadastroMemoria(async () => 'Império');
    expect(await semearDocumentos({ empresaId: 'imperio', cadastro: cad })).toEqual(['Tabela Liso Infinito']);
    const docs = await cad.documentos('imperio');
    expect(docs).toHaveLength(1);
    expect(docs[0]).toMatchObject({ nome: 'Tabela Liso Infinito', categoria: 'tabela', mimetype: 'image/jpeg', visivel: 'equipe' });
    expect(docs[0]!.tamanho).toBeGreaterThan(100_000);
    expect(await semearDocumentos({ empresaId: 'imperio', cadastro: cad })).toEqual([]);
    expect(await cad.documentos('imperio')).toHaveLength(1);
  });

  it('não duplica quando a equipe já subiu uma parecida, e empresa sem pasta não recebe nada', async () => {
    const cad = new ArmazemCadastroMemoria(async () => 'Império');
    await cad.criarDocumento('imperio', { nome: 'Liso Infinito.jpg', categoria: 'tabela', descricao: '', visivel: 'equipe', mimetype: 'image/jpeg', enviadoPor: 'Bruno', conteudo: Buffer.from('x') });
    expect(await semearDocumentos({ empresaId: 'imperio', cadastro: cad })).toEqual([]);
    expect(await semearDocumentos({ empresaId: 'outra', cadastro: cad })).toEqual([]);
    expect(await cad.documentos('outra')).toHaveLength(0);
  });
});
