import { createHash } from 'node:crypto';
import type pg from 'pg';

/**
 * Serviço "demo" da receita (empresa de demonstração das lojas de aplicativos).
 *
 * A Hostinger aceita receitas de até 8192 letras, então a receita manda só duas variáveis e o resto sai daqui:
 *  - DEMO_BANCO: endereço do banco da Sintonia. A demonstração usa OUTRO banco no mesmo servidor (sintonia_demo),
 *    criado aqui na primeira subida; nunca lê nem grava no da empresa.
 *  - DEMO_EMAILS: contas de teste, separadas por vírgula. A 1ª entra como direção, a 2ª (opcional) como atendente.
 * Sem DEMO_BANCO nada muda. O que já veio no ambiente vale por cima.
 */
export const BANCO_DEMO = 'sintonia_demo';

export function ambienteDemo(env: NodeJS.ProcessEnv): Record<string, string> | undefined {
  const banco = (env.DEMO_BANCO ?? '').trim();
  if (!banco) return undefined;
  const [direcao, atendente] = (env.DEMO_EMAILS ?? '').split(',').map((e) => e.trim().toLowerCase()).filter(Boolean);
  const url = new URL(banco);
  if (url.pathname === `/${BANCO_DEMO}`) throw new Error('DEMO_BANCO: use o endereço do banco da Sintonia, não o da demonstração.');
  url.pathname = `/${BANCO_DEMO}`;
  return {
    DATABASE_URL: url.toString(),
    SINTONIA_SEGREDO: `demo-${createHash('sha256').update(`demo:${banco}`).digest('hex')}`,
    SINTONIA_EMPRESA_ID: 'demonstracao',
    SINTONIA_DEMONSTRACAO: '1',
    DEMO_SEGMENTO: 'estetica',
    SINTONIA_RESERVA_DIR: '/home/node/reserva-demo',
    SINTONIA_PROXY_CONFIAVEL: 'loopback,uniquelocal',
    COOKIE_SEGURO: '1',
    PORT: '3333',
    TZ: 'America/Bahia',
    SINTONIA_EQUIPE_INICIAL: JSON.stringify([
      ...(direcao ? [{ nome: 'App Review', email: direcao, papel: 'direcao', unidades: [] }] : []),
      ...(atendente ? [{ nome: 'App Review Atendente', email: atendente, papel: 'atendente', unidades: ['norte'] }] : []),
    ]),
  };
}

/** Cria o banco da demonstração se ainda não existe (ligado no banco da Sintonia, sem ler nenhuma tabela dela). */
export async function criarBancoDemo(cliente: Pick<pg.Client, 'query'>): Promise<boolean> {
  const { rows } = await cliente.query('select 1 from pg_database where datname = $1', [BANCO_DEMO]);
  if (rows.length) return false;
  await cliente.query(`create database ${BANCO_DEMO}`);
  return true;
}
