import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { ContasMemoria } from '../src/auth/contas.js';
import { gerarHash } from '../src/auth/senha.js';
import { Sintonia } from '../src/app/sintonia.js';
import { ArmazemPerfisMemoria, Preferencias, registrarConta } from '../src/conta/conta.js';
import { criarServidor } from '../src/server.js';
import { RepositorioMemoria } from '../src/store/repositorio.js';
import { poolDeTeste, temPostgres } from './repos.js';

/* Pedidos do dono em 23/12: tour só uma vez, menu Atendimento/Agenda organizado, Pipeline embaixo do Dashboard. */
const html = readFileSync(new URL('../public/app.html', import.meta.url), 'utf8');
const menu = html.slice(html.indexOf('id="lt-grupos"'), html.indexOf('</nav>', html.indexOf('id="lt-grupos"')));
const grupo = (id: string) => {
  const i = menu.indexOf(`data-grupo="${id}"`);
  const j = menu.indexOf('class="lt-grupo"', i);
  return menu.slice(i, j < 0 ? undefined : j);
};
const vistas = (t: string) => [...t.matchAll(/data-vista="([a-z-]+)"/g)].map((m) => m[1]);

describe('menu lateral', () => {
  it('Pipelines vem logo depois do Dashboard, antes de Conversas', () => {
    const p = (t: string) => menu.indexOf(t);
    expect(p('data-vista="painel"')).toBeLessThan(p('data-grupo="crm"'));
    expect(p('data-grupo="crm"')).toBeLessThan(p('data-grupo="conversas"'));
  });
  it('Atendimento: Ligações, Respostas rápidas, Rodízio de leads, Prazo de resposta, Envios agendados', () => {
    expect(vistas(grupo('atendimento'))).toEqual(['ligacoes', 'respostas', 'distribuicao', 'prazos', 'agendadas']);
    for (const t of ['Rodízio de leads', 'Prazo de resposta', 'Envios agendados']) expect(grupo('atendimento')).toContain(`>${t}<`);
    expect(html).not.toContain('Distribuição e prazos');
  });
  it('Agenda: Agenda, Rotina, Tarefas, Agendamento online', () => {
    expect(vistas(grupo('agenda'))).toEqual(['agenda', 'rotina', 'tarefas', 'reunioes']);
  });
  it('toda tela do menu tem o lugar dela na página', () => {
    for (const v of vistas(menu)) expect(html, v).toContain(`id="v-${v}"`);
  });
  it('atalhos já guardados com o nome antigo continuam funcionando', () => {
    expect(Preferencias.parse({ atalhos: ['atendimento:distribuicao-e-prazos', 'atendimento:mensagens-agendadas'] }).atalhos)
      .toEqual(['atendimento:rodizio-de-leads', 'atendimento:envios-agendados']);
  });
});

describe('tour guiado: uma vez por pessoa, em qualquer aparelho', () => {
  it('fica guardado na conta e outra mudança de preferência não apaga', async () => {
    const contas = new ContasMemoria();
    const repo = new RepositorioMemoria();
    const sintonia = new Sintonia({ empresaId: 'imperio', repo, numeros: [], agente: { executar: async () => ({ texto: '', acoes: [], recusou: false }) } });
    await contas.criarUsuario({ empresaId: 'imperio', nome: 'Carla Lima', email: 'carla@teste.com', papel: 'atendente', unidades: ['norte'], senhaHash: await gerarHash('Imperio2026xyz') });
    const app = criarServidor({ sintonia, repo, auth: { contas } });
    registrarConta(app, { contas, perfis: new ArmazemPerfisMemoria() });
    const r = await app.inject({ method: 'POST', url: '/api/auth/entrar', payload: { email: 'carla@teste.com', senha: 'Imperio2026xyz' } });
    const headers = { cookie: String(r.headers['set-cookie']).split(';')[0]! };
    const ler = async () => (await app.inject({ url: '/api/conta', headers })).json().preferencias.tourVisto;
    const mudar = (preferencias: object) => app.inject({ method: 'PATCH', url: '/api/conta', headers, payload: { preferencias } });
    expect(await ler()).toBe(false);
    expect((await mudar({ tourVisto: true })).statusCode).toBe(200);
    await mudar({ tema: 'escuro' });
    expect(await ler()).toBe(true);
    // a barrinha da foto também: fechou, não volta
    await mudar({ avisoFotoFechado: true });
    expect((await app.inject({ url: '/api/conta', headers })).json().preferencias).toMatchObject({ avisoFotoFechado: true, tourVisto: true, tema: 'escuro' });
  });

  it.skipIf(!temPostgres)('quem já usava a Sintonia não recebe mais o convite (migração 830)', async () => {
    const pool = await poolDeTeste();
    const sql = readFileSync(new URL('../db/migrations/830_tour_uma_vez.sql', import.meta.url), 'utf8');
    const c = await pool.connect();
    try {
      await c.query('begin');
      await c.query(`insert into sintonia.empresas (id, nome) values ('imperio', 'Império') on conflict do nothing`);
      const nova = async (email: string) => (await c.query(
        `insert into sintonia.usuarios (id, empresa_id, nome, email, papel, senha_hash) values (gen_random_uuid(), 'imperio', 'T', $1, 'atendente', 'x') returning id`, [email])).rows[0].id as string;
      const semPerfil = await nova('tour1@teste.invalid');
      const comPerfil = await nova('tour2@teste.invalid');
      await c.query(`insert into sintonia.perfis_usuario (usuario_id, telefone, preferencias) values ($1, '71999990000', '{"tema":"escuro"}')`, [comPerfil]);
      await c.query(sql);
      const { rows } = await c.query('select usuario_id, telefone, preferencias from sintonia.perfis_usuario where usuario_id = any($1::uuid[])', [[semPerfil, comPerfil]]);
      const de = (id: string) => rows.find((x) => x.usuario_id === id);
      expect(de(semPerfil).preferencias).toEqual({ tourVisto: true });
      expect(de(comPerfil)).toMatchObject({ telefone: '71999990000', preferencias: { tema: 'escuro', tourVisto: true } });
    } finally { await c.query('rollback'); c.release(); }
  });
});
