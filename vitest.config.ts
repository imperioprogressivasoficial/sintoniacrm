import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    // Com Postgres de teste, os arquivos dividem o mesmo banco: um de cada vez.
    fileParallelism: !process.env.SINTONIA_TESTE_PG,
    // E uma suíte por vez no mesmo banco (outra suíte no mesmo banco espera): test/banco-exclusivo.ts.
    globalSetup: ['./test/banco-exclusivo.ts'],
    // Máquina carregada (várias suítes e apps ao mesmo tempo) estourava os 5 s padrão em testes com Postgres.
    testTimeout: 20_000,
    hookTimeout: 30_000,
  },
});
