import pg from 'pg';

/**
 * Banco de teste só de uma suíte por vez (auditoria 30/11). Com SINTONIA_TESTE_PG, cada arquivo de teste apaga
 * (truncate) as tabelas do banco antes de usar. Se duas suítes rodam ao mesmo tempo no MESMO banco (dois agentes,
 * dois terminais), uma apaga os dados da outra no meio do teste e aparecem falhas que "somem" rodando sozinho
 * ("Tag não encontrada", contagens a mais). Aqui a suíte pega uma trava do Postgres (advisory lock, que vale por
 * banco) antes do primeiro arquivo e só solta no fim: a segunda suíte no mesmo banco espera a primeira terminar.
 * Bancos diferentes não se travam.
 */
const CHAVE = 0x5174_7e57; // "sintonia testes"

export default async function preparar(): Promise<(() => Promise<void>) | void> {
  const url = process.env.SINTONIA_TESTE_PG;
  if (!url) return;
  const cliente = new pg.Client({ connectionString: url });
  await cliente.connect();
  const { rows } = await cliente.query<{ ok: boolean }>('select pg_try_advisory_lock($1) as ok', [CHAVE]);
  if (!rows[0]?.ok) {
    const banco = new URL(url).pathname.slice(1);
    console.warn(`[testes] Outra suíte está usando o banco "${banco}". Esperando ela terminar (use um banco próprio para rodar ao mesmo tempo).`);
    await cliente.query('select pg_advisory_lock($1)', [CHAVE]);
  }
  return async () => {
    await cliente.query('select pg_advisory_unlock($1)', [CHAVE]).catch(() => undefined);
    await cliente.end().catch(() => undefined);
  };
}
