import { describe, expect, it } from 'vitest';
import { ErroContatoEquipe, Sintonia } from '../src/app/sintonia.js';
import { LeiturasMemoria, LeiturasPostgres } from '../src/app/leituras.js';
import { ContasMemoria, ContasPostgres, type Contas } from '../src/auth/contas.js';
import { gerarHash } from '../src/auth/senha.js';
import { CanalTeste } from '../src/channels/teste.js';
import type { EnvioResultado } from '../src/channels/tipos.js';
import { criarServidor } from '../src/server.js';
import { RepositorioPostgres } from '../src/store/postgres.js';
import { RepositorioMemoria, type Repositorio } from '../src/store/repositorio.js';
import type { Leituras } from '../src/app/leituras.js';
import { poolDeTeste, temPostgres } from './repos.js';

// contato-equipe: "Mover para Equipe" — a conversa de alguém da equipe sai de Conversas e vai para a aba Equipe;
// continua lendo e respondendo, mas a IA e nada automático falam com ela.
const SENHA = 'Imperio2026xyz';

/** Canal de teste que conta o que saiu. */
class CanalContado extends CanalTeste {
  enviados: string[] = [];
  override async enviarTexto(_canal?: string, _para?: string, texto?: string): Promise<EnvioResultado> {
    this.enviados.push(String(texto));
    return super.enviarTexto();
  }
}

interface Pecas { repo: Repositorio; contas: Contas; leituras: Leituras }
const ambientes: Array<{ nome: string; criar(): Promise<Pecas> }> = [
  { nome: 'memória', criar: async () => ({ repo: new RepositorioMemoria(), contas: new ContasMemoria(), leituras: new LeiturasMemoria() }) },
  ...(temPostgres
    ? [{
        nome: 'postgres',
        criar: async () => {
          const pool = await poolDeTeste();
          await pool.query('truncate sintonia.leituras cascade').catch(() => undefined);
          return { repo: new RepositorioPostgres(pool), contas: new ContasPostgres(pool), leituras: new LeiturasPostgres(pool) };
        },
      }]
    : []),
];

async function montar(p: Pecas) {
  const { repo, contas, leituras } = p;
  const senhaHash = await gerarHash(SENHA);
  const pessoa = (empresaId: string, nome: string, email: string, papel: 'admin' | 'atendente', unidades: string[]) =>
    contas.criarUsuario({ empresaId, nome, email, papel, unidades, senhaHash });
  const gente = {
    bruno: await pessoa('imperio', 'Bruno', 'bruno@imperio.com', 'admin', []),
    carla: await pessoa('imperio', 'Carla', 'carla@imperio.com', 'atendente', ['norte']),
    olga: await pessoa('outra', 'Olga', 'olga@outra.com', 'admin', []),
  };
  let t = new Date('2026-12-01T12:00:00Z');
  const agora = () => t;
  const passar = (ms: number) => { t = new Date(t.getTime() + ms); };
  const canal = new CanalContado();
  let pensou = 0;
  const sintonia = new Sintonia({
    empresaId: 'imperio',
    repo,
    agora,
    numeros: [{ canalId: 'teste-norte', unidade: 'norte', canal }],
    agente: { executar: async () => { pensou++; return { texto: 'Oi! Como posso ajudar?', acoes: [], recusou: false }; } },
  });
  const criar = async (empresaId: string, telefone: string, nome: string) => {
    const c = (await repo.buscarOuCriarConversa({ empresaId, unidade: 'norte', canalId: 'teste-norte', telefone, nome, agora: t })).conversa;
    await repo.salvarConversa({ ...c, modo: 'ia' });
    return c;
  };
  const julia = await criar('imperio', '5571988887777', 'Juliana'); // é da equipe
  const bia = await criar('imperio', '5571977776666', 'Bia'); // cliente
  const deFora = await criar('outra', '5571966665555', 'Cliente de outra empresa');
  const app = criarServidor({
    sintonia, repo, auth: { contas }, leituras, agora,
    contatoEquipe: { pessoas: async () => [{ id: gente.carla.id, nome: 'Carla Souza', telefone: '(71) 98888-7777' }] },
  });
  const cookies = new Map<string, string>();
  const entrar = async (email: string) => {
    if (!cookies.has(email)) cookies.set(email, String((await app.inject({ method: 'POST', url: '/api/auth/entrar', payload: { email, senha: SENHA } })).headers['set-cookie']).split(';')[0]!);
    return cookies.get(email)!;
  };
  const como = async (u: { email: string }, method: 'GET' | 'POST', url: string, payload?: unknown) =>
    app.inject({ method, url, headers: { cookie: await entrar(u.email) }, ...(payload !== undefined ? { payload: payload as object } : {}) });
  const lista = async (u: { email: string }) => ((await como(u, 'GET', '/api/conversas')).json() as Array<{ id: string }>).map((c) => c.id);
  const equipe = async (u: { email: string }) => (await como(u, 'GET', '/api/equipe/contatos')).json() as { contatos: Array<{ id: string; naoLidas: number; ultima: { texto: string } | null; usuario: { id: string; nome: string } | null }>; naoLidas: number; podeMover: boolean };
  const receber = (telefone: string, texto: string, id: string, deMim = false) => sintonia.receber({ canalId: 'teste-norte', telefone, texto, deMim, idExterno: id, em: t });
  return { app, repo, sintonia, canal, gente, julia, bia, deFora, como, lista, equipe, receber, passar, pensou: () => pensou };
}

describe.each(ambientes)('contato-equipe ($nome)', (amb) => {
  it('gestão move para a Equipe e volta para Conversas; sai da lista e entra na aba Equipe', async () => {
    const m = await montar(await amb.criar());
    expect(await m.lista(m.gente.bruno)).toContain(m.julia.id);
    const r = await m.como(m.gente.bruno, 'POST', `/api/conversas/${m.julia.id}/equipe`, { equipe: true });
    expect(r.statusCode).toBe(200);
    expect(r.json()).toMatchObject({ ok: true, equipe: true, mudou: true });
    const c = await m.repo.buscarConversa(m.julia.id);
    expect(c?.equipeEm).toBeInstanceOf(Date);
    expect(c?.equipePor).toBe(m.gente.bruno.id);
    expect(c?.equipePorNome).toBe('Bruno');
    // Sai de Conversas (e das listas da empresa), entra na aba Equipe.
    expect(await m.lista(m.gente.bruno)).not.toContain(m.julia.id);
    expect(await m.lista(m.gente.bruno)).toContain(m.bia.id);
    expect((await m.repo.listarConversas({ empresaId: 'imperio' })).map((x) => x.id)).not.toContain(m.julia.id);
    expect((await m.repo.listarConversas({ equipe: true })).map((x) => x.id)).toEqual([m.julia.id]);
    const eq = await m.equipe(m.gente.bruno);
    expect(eq.podeMover).toBe(true);
    expect(eq.contatos.map((x) => x.id)).toEqual([m.julia.id]);
    // Mesmo telefone de uma pessoa da Sintonia: mostra quem é.
    expect(eq.contatos[0]!.usuario).toEqual({ id: m.gente.carla.id, nome: 'Carla Souza' });
    // A conversa continua abrindo normalmente (mesma tela), sem sugestão da IA.
    const aberta = await m.como(m.gente.bruno, 'GET', `/api/conversas/${m.julia.id}`);
    expect(aberta.statusCode).toBe(200);
    expect(aberta.json().conversa.equipeEm).toBeTruthy();
    expect(aberta.json().sugestao).toBeNull();
    // Não aparece nas "Arquivadas do número antigo".
    const arq = (await m.como(m.gente.bruno, 'GET', '/api/conversas/arquivadas-numero')).json() as { conversas: Array<{ id: string }> };
    expect(arq.conversas.map((x) => x.id)).not.toContain(m.julia.id);
    // Voltar para Conversas.
    const v = await m.como(m.gente.bruno, 'POST', `/api/conversas/${m.julia.id}/equipe`, { equipe: false });
    expect(v.json()).toMatchObject({ ok: true, equipe: false, mudou: true });
    expect((await m.repo.buscarConversa(m.julia.id))?.equipeEm).toBeUndefined();
    expect((await m.repo.buscarConversa(m.julia.id))?.arquivadaEm).toBeUndefined();
    expect(await m.lista(m.gente.bruno)).toContain(m.julia.id);
    expect((await m.equipe(m.gente.bruno)).contatos).toEqual([]);
  });

  it('só a gestão move; outra empresa não alcança; dados validados', async () => {
    const m = await montar(await amb.criar());
    const carla = await m.como(m.gente.carla, 'POST', `/api/conversas/${m.julia.id}/equipe`, { equipe: true });
    expect(carla.statusCode).toBe(403);
    expect((await m.repo.buscarConversa(m.julia.id))?.equipeEm).toBeUndefined();
    expect((await m.equipe(m.gente.carla)).podeMover).toBe(false);
    const olga = await m.como(m.gente.olga, 'POST', `/api/conversas/${m.julia.id}/equipe`, { equipe: true });
    expect(olga.statusCode).toBe(404);
    expect((await m.como(m.gente.bruno, 'POST', `/api/conversas/${m.deFora.id}/equipe`, { equipe: true })).statusCode).toBe(404);
    expect((await m.como(m.gente.bruno, 'POST', `/api/conversas/${m.julia.id}/equipe`, { equipe: 'sim' })).statusCode).toBe(400);
    expect((await m.como(m.gente.bruno, 'POST', '/api/conversas/nao-e-id/equipe', { equipe: true })).statusCode).toBe(400);
    expect((await m.app.inject({ method: 'POST', url: `/api/conversas/${m.julia.id}/equipe`, payload: { equipe: true } })).statusCode).toBe(401);
    expect((await m.app.inject({ method: 'GET', url: '/api/equipe/contatos' })).statusCode).toBe(401);
    // A outra empresa não vê os contatos da equipe da Império.
    await m.como(m.gente.bruno, 'POST', `/api/conversas/${m.julia.id}/equipe`, { equipe: true });
    expect((await m.equipe(m.gente.olga)).contatos).toEqual([]);
    // A atendente da unidade vê (e lê) a conversa na Equipe, mas não move de volta.
    expect((await m.equipe(m.gente.carla)).contatos.map((x) => x.id)).toEqual([m.julia.id]);
    expect((await m.como(m.gente.carla, 'POST', `/api/conversas/${m.julia.id}/equipe`, { equipe: false })).statusCode).toBe(403);
  });

  it('mensagem nova dela continua na Equipe: a IA não responde, nada automático sai, não conta em Conversas', async () => {
    const m = await montar(await amb.criar());
    // Controle: cliente comum com a IA ligada recebe resposta.
    await m.receber(m.bia.telefone, 'Oi, quero marcar', 'bia-1');
    expect(m.pensou()).toBe(1);
    const enviadosAntes = m.canal.enviados.length;
    expect(enviadosAntes).toBeGreaterThan(0);

    await m.como(m.gente.bruno, 'POST', `/api/conversas/${m.julia.id}/equipe`, { equipe: true });
    m.passar(60_000);
    await m.receber(m.julia.telefone, 'Bruno, chego 10h amanhã', 'julia-1');
    m.passar(60_000);
    await m.receber(m.julia.telefone, 'Pode ser?', 'julia-2');
    expect(m.pensou()).toBe(1); // a IA não foi chamada
    expect(m.canal.enviados.length).toBe(enviadosAntes); // nada saiu para ela
    const c = await m.repo.buscarConversa(m.julia.id);
    expect(c?.equipeEm).toBeTruthy(); // mensagem nova não tira da Equipe
    expect(c?.arquivadaMotivo).toBe('equipe');
    expect(await m.lista(m.gente.bruno)).not.toContain(m.julia.id);
    expect(await m.repo.tarefasPendentes(m.julia.id)).toEqual([]); // nenhum follow-up nem reavaliação na fila
    // Nenhum evento de atendimento (relatórios, métricas) da conversa dela.
    const eventos = (await m.repo.eventosEntre(new Date('2026-12-01T00:00:00Z'), new Date('2026-12-02T00:00:00Z'))).filter((e) => e.conversaId === m.julia.id);
    expect(eventos).toEqual([]);
    // Contadores de Conversas sem ela; na Equipe, 2 não lidas.
    const r = await m.como(m.gente.bruno, 'GET', '/api/conversas?f=todas&contagens=1');
    const cont = JSON.parse(decodeURIComponent(String(r.headers['x-sintonia-contagens'])));
    expect(cont.naoLidas).toBe(0); // a Bia já foi respondida pela IA; as mensagens da Juliana não contam em Conversas
    const eq = await m.equipe(m.gente.bruno);
    expect(eq.contatos[0]).toMatchObject({ id: m.julia.id, naoLidas: 2, ultima: { texto: 'Pode ser?' } });
    expect(eq.naoLidas).toBe(2);
    // Abriu: lida.
    await m.como(m.gente.bruno, 'GET', `/api/conversas/${m.julia.id}`);
    expect((await m.equipe(m.gente.bruno)).naoLidas).toBe(0);
    // Responder pelo mesmo número funciona e não vira atendimento (sem dona nem follow-up).
    const env = await m.como(m.gente.bruno, 'POST', `/api/conversas/${m.julia.id}/enviar`, { texto: 'Pode sim!' });
    expect(env.statusCode).toBe(200);
    expect(m.canal.enviados.at(-1)).toBe('Pode sim!');
    const depois = await m.repo.buscarConversa(m.julia.id);
    expect(depois?.responsavelId).toBeUndefined();
    expect(depois?.equipeEm).toBeTruthy();
    expect(await m.repo.tarefasPendentes(m.julia.id)).toEqual([]);
    // A IA pedida à força (relógio/fila) também não responde.
    await m.sintonia.pensar(m.julia.id);
    expect(m.pensou()).toBe(1);
  });

  it('envio automático (automação, follow-up, transmissão, bot) é recusado para quem é da equipe', async () => {
    const m = await montar(await amb.criar());
    await m.como(m.gente.bruno, 'POST', `/api/conversas/${m.julia.id}/equipe`, { equipe: true });
    const c = (await m.repo.buscarConversa(m.julia.id))!;
    await expect(m.sintonia.enviarAutomatico(c, 'Promoção!', 'Automação')).rejects.toBeInstanceOf(ErroContatoEquipe);
    await expect(m.sintonia.enviarTransmissao(c, 'Promoção!', async () => ({ idExterno: 'x' }), 'Transmissão', false)).rejects.toBeInstanceOf(ErroContatoEquipe);
    await expect(m.sintonia.enviarMidiaAutomatico(c, { tipo: 'imagem', conteudo: Buffer.from('x'), mimetype: 'image/png' }, 'Bot')).rejects.toBeInstanceOf(ErroContatoEquipe);
    expect(m.canal.enviados).toEqual([]);
    // Lembrete/follow-up antigo que já estava na fila também não sai.
    await m.repo.programar({ conversaId: m.julia.id, tipo: 'followup_1h', quando: new Date('2026-12-01T11:00:00Z') });
    await m.sintonia.tick();
    expect(m.canal.enviados).toEqual([]);
  });

  it('conversa nova do mesmo telefone em outra unidade também vai para a Equipe', async () => {
    const p = await amb.criar();
    const m = await montar(p);
    await m.como(m.gente.bruno, 'POST', `/api/conversas/${m.julia.id}/equipe`, { equipe: true });
    const outra = await p.repo.buscarOuCriarConversa({ empresaId: 'imperio', unidade: 'sumare', canalId: 'teste-norte', telefone: m.julia.telefone, agora: new Date('2026-12-01T12:00:00Z') });
    expect(outra.nova).toBe(true);
    // A mensagem cai na conversa da unidade do número (norte): a mesma da Equipe.
    await m.receber(m.julia.telefone, 'Oi', 'julia-x');
    expect((await m.repo.buscarConversa(m.julia.id))?.equipeEm).toBeTruthy();
    // Movendo de novo não muda nada; e a outra conversa da mesma pessoa vai junto quando ela é movida.
    await m.como(m.gente.bruno, 'POST', `/api/conversas/${m.julia.id}/equipe`, { equipe: false });
    await m.como(m.gente.bruno, 'POST', `/api/conversas/${m.julia.id}/equipe`, { equipe: true });
    expect((await m.repo.buscarConversa(outra.conversa.id))?.equipeEm).toBeTruthy();
  });
});
