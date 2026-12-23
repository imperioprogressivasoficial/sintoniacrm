import { readFileSync, existsSync } from 'node:fs';
import path from 'node:path';
import type { Pool } from 'pg';
import { z } from 'zod';
import { CATEGORIAS_DOCUMENTO, type ArmazemCadastro } from './cadastro.js';

/**
 * Documentos que o sistema coloca sozinho em Empresa › Documentos (ex.: a imagem da tabela de preços que a IA manda).
 * Ficam no repositório em knowledge/documentos/<empresa>/documentos.json + os arquivos. Cada arquivo entra uma vez
 * por empresa (tabela sementes_documentos); se a equipe apagar ou trocar, não volta. Sem banco: entra se não houver
 * documento com o mesmo nome.
 */

const Manifesto = z.object({
  documentos: z
    .array(
      z.object({
        arquivo: z.string().regex(/^[a-z0-9][a-z0-9._-]{0,80}$/),
        nome: z.string().trim().min(1).max(120),
        categoria: z.enum(CATEGORIAS_DOCUMENTO),
        descricao: z.string().trim().max(500).default(''),
        mimetype: z.string().regex(/^(image\/(jpeg|png|webp)|application\/pdf)$/),
      }),
    )
    .max(30),
});

const chaveNome = (n: string) =>
  n
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\.(jpe?g|png|webp|pdf)$/, '')
    .replace(/\btabela\b|\bde precos?\b/g, ' ')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();

export async function semearDocumentos(o: {
  empresaId: string;
  cadastro: Pick<ArmazemCadastro, 'documentos' | 'criarDocumento'>;
  pool?: Pool | null;
  pasta?: string;
  log?: (m: string, d?: unknown) => void;
}): Promise<string[]> {
  if (!/^[a-z0-9_-]{1,60}$/.test(o.empresaId)) return [];
  const pasta = o.pasta ?? path.join(process.cwd(), 'knowledge', 'documentos', o.empresaId);
  const arq = path.join(pasta, 'documentos.json');
  if (!existsSync(arq)) return [];
  const m = Manifesto.parse(JSON.parse(readFileSync(arq, 'utf8')));
  const criados: string[] = [];
  for (const d of m.documentos) {
    if (o.pool) {
      const r = await o.pool.query('select 1 from sintonia.sementes_documentos where empresa_id = $1 and arquivo = $2', [o.empresaId, d.arquivo]);
      if (r.rowCount) continue; // já entrou antes (mesmo que a equipe tenha apagado depois)
    }
    const marcar = () => o.pool?.query('insert into sintonia.sementes_documentos (empresa_id, arquivo) values ($1, $2) on conflict do nothing', [o.empresaId, d.arquivo]);
    // Já existe um parecido (a equipe subiu "Liso Infinito.jpg" na mão)? Não duplica.
    const chave = chaveNome(d.nome);
    if ((await o.cadastro.documentos(o.empresaId)).some((x) => x.categoria === d.categoria && chaveNome(x.nome).includes(chave))) {
      await marcar();
      continue;
    }
    const conteudo = readFileSync(path.join(pasta, d.arquivo));
    await o.cadastro.criarDocumento(o.empresaId, { nome: d.nome, categoria: d.categoria, descricao: d.descricao, visivel: 'equipe', mimetype: d.mimetype, enviadoPor: null, conteudo });
    await marcar();
    criados.push(d.nome);
  }
  if (criados.length) o.log?.('Documentos colocados em Empresa › Documentos', criados);
  return criados;
}
