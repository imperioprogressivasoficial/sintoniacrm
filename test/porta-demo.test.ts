import Fastify from 'fastify';
import { describe, expect, it } from 'vitest';
import { ContasMemoria } from '../src/auth/contas.js';
import { gerarHash } from '../src/auth/senha.js';
import { Sintonia } from '../src/app/sintonia.js';
import { COOKIE_DEMO, lerPortaDemo, ROTA_DEMO } from '../src/demo/porta-demo.js';
import { ambienteDemo, BANCO_DEMO, criarBancoDemo } from '../src/demo/ambiente.js';
import { registrarDenunciaIa } from '../src/ai/denuncia.js';
import { AuditoriaMemoria } from '../src/seguranca/auditoria.js';
import { criarServidor, type DependenciasServidor } from '../src/server.js';
import { RepositorioMemoria } from '../src/store/repositorio.js';

/** Uma Sintonia inteira em memória. */
async function sintonia(empresaId: string, email: string, extra: Partial<DependenciasServidor> = {}) {
  const contas = new ContasMemoria();
  const repo = new RepositorioMemoria();
  await contas.criarUsuario({ empresaId, nome: `Pessoa ${empresaId}`, email, papel: 'direcao', unidades: [], senhaHash: await gerarHash('Imperio2026xyz') });
  const s = new Sintonia({ empresaId, repo, numeros: [], agente: { executar: async () => ({ texto: '', acoes: [], recusou: false }) } });
  return criarServidor({ sintonia: s, repo, auth: { contas }, ...extra });
}

describe('aplicativos: porta da empresa de demonstração', () => {
  it('a conta de teste vê só a demonstração; a equipe continua na Sintonia de verdade', async () => {
    const demo = await sintonia('demonstracao', 'revisao@exemplo.com');
    const url = await demo.listen({ port: 0, host: '127.0.0.1' });
    const real = await sintonia('imperio', 'carla@imperio.com', { portaDemo: { url, emails: ['revisao@exemplo.com'] } });
    try {
      const entrar = (email: string, senha = 'Imperio2026xyz', cookie = '') =>
        real.inject({ method: 'POST', url: '/api/auth/entrar', payload: { email, senha }, headers: cookie ? { cookie } : {} });
      const cookies = (r: { headers: Record<string, unknown> }) => ([] as string[]).concat((r.headers['set-cookie'] as string[] | string) ?? []);

      const errada = await entrar('revisao@exemplo.com', 'errada123456');
      expect(errada.statusCode).toBe(401);
      expect(cookies(errada).join()).not.toContain(COOKIE_DEMO);

      const ok = await entrar('Revisao@Exemplo.com');
      expect(ok.statusCode).toBe(200);
      const sessao = cookies(ok).map((c) => c.split(';')[0]).join('; ');
      expect(sessao).toContain(`${COOKIE_DEMO}=1`);
      expect((await real.inject({ url: '/api/auth/eu', headers: { cookie: sessao } })).json()).toMatchObject({ nome: 'Pessoa demonstracao' });
      // a sessão da demonstração não vale nada na Sintonia de verdade
      const soSessao = sessao.split('; ').filter((c) => !c.startsWith(COOKIE_DEMO)).join('; ');
      expect((await real.inject({ url: '/api/conversas', headers: { cookie: soSessao } })).statusCode).toBe(401);

      const carla = await entrar('carla@imperio.com', undefined, sessao);
      expect(carla.json()).toMatchObject({ nome: 'Pessoa imperio' });
      expect(cookies(carla).some((c) => c.startsWith(`${COOKIE_DEMO}=;`))).toBe(true);

      expect((await real.inject({ url: ROTA_DEMO })).headers.location).toBe('/primeiro-acesso');
      await demo.close();
      expect((await real.inject({ url: '/api/auth/eu', headers: { cookie: sessao } })).statusCode).toBe(503);
    } finally {
      await Promise.all([real.close(), demo.close()]);
    }
  });

  it('sem endereço ou sem e-mail, a porta não existe', () => {
    expect(lerPortaDemo({})).toBeUndefined();
    expect(lerPortaDemo({ SINTONIA_DEMO_URL: 'http://demo:3333' })).toBeUndefined();
    expect(lerPortaDemo({ SINTONIA_DEMO_URL: 'http://demo:3333/', SINTONIA_DEMO_EMAILS: ' A@b.co ' })).toEqual({ url: 'http://demo:3333', emails: ['a@b.co'] });
  });
});

describe('aplicativos: denunciar resposta da IA', () => {
  it('fica no registro com quem, motivo e trecho', async () => {
    const auditoria = new AuditoriaMemoria();
    const app = Fastify();
    app.addHook('onRequest', async (req) => { req.usuario = { id: 'u1', nome: 'Carla', papel: 'atendente', empresaId: 'imperio' } as never; });
    registrarDenunciaIa(app, { empresaId: 'imperio', auditoria });
    expect((await app.inject({ method: 'POST', url: '/api/ia/denuncia', payload: { motivo: 'x', texto: 'a' } })).statusCode).toBe(400);
    expect((await app.inject({ method: 'POST', url: '/api/ia/denuncia', payload: { motivo: 'errada', texto: 'resposta' } })).json()).toEqual({ ok: true });
    expect(auditoria.linhas[0]).toMatchObject({ acao: 'denunciou uma resposta da IA', autorNome: 'Carla', detalhe: { motivo: 'errada', trecho: 'resposta' } });
  });
});

describe('ambiente do serviço "demo"', () => {
  it('sem DEMO_BANCO nada muda; com ele, usa sempre outro banco e outra empresa', () => {
    expect(ambienteDemo({ DATABASE_URL: 'postgres://x@db/sintonia' })).toBeUndefined();
    const e = ambienteDemo({ DEMO_BANCO: 'postgres://sintonia:abc@db:5432/sintonia', DEMO_EMAILS: ' A@b.co , c@d.co' })!;
    expect(e.DATABASE_URL).toBe(`postgres://sintonia:abc@db:5432/${BANCO_DEMO}`);
    expect(e).toMatchObject({ SINTONIA_EMPRESA_ID: 'demonstracao', SINTONIA_DEMONSTRACAO: '1', DEMO_SEGMENTO: 'estetica' });
    expect(e.SINTONIA_SEGREDO).not.toContain('abc');
    expect(JSON.parse(e.SINTONIA_EQUIPE_INICIAL!)).toEqual([
      { nome: 'App Review', email: 'a@b.co', papel: 'direcao', unidades: [] },
      { nome: 'App Review Atendente', email: 'c@d.co', papel: 'atendente', unidades: ['norte'] },
    ]);
    expect(() => ambienteDemo({ DEMO_BANCO: `postgres://x@db/${BANCO_DEMO}` })).toThrow();
  });
  it('cria o banco só uma vez', async () => {
    const feitos: string[] = [];
    const cliente = (existe: boolean) => ({ query: async (q: string) => { feitos.push(q); return { rows: existe && q.startsWith('select') ? [{}] : [] }; } }) as never;
    expect(await criarBancoDemo(cliente(true))).toBe(false);
    expect(await criarBancoDemo(cliente(false))).toBe(true);
    expect(feitos.filter((q) => q.startsWith('create'))).toEqual([`create database ${BANCO_DEMO}`]);
  });
});
