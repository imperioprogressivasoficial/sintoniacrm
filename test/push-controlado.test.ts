import { describe, expect, it } from 'vitest';
import { Sintonia } from '../src/app/sintonia.js';
import { ContasMemoria, type Papel, type Usuario } from '../src/auth/contas.js';
import { gerarHash } from '../src/auth/senha.js';
import type { CanalWhatsApp } from '../src/channels/tipos.js';
import { Cofre } from '../src/conexoes/cofre.js';
import { ArmazemNotificacoesMemoria } from '../src/notificacoes/armazem.js';
import { Notificador, observarEventos, textoResumoEspera } from '../src/notificacoes/notificador.js';
import { ChavesPush, type EnviadorPush } from '../src/notificacoes/push.js';
import { PREFERENCIAS_PADRAO } from '../src/notificacoes/tipos.js';
import { criarServidor } from '../src/server.js';
import { RepositorioMemoria } from '../src/store/repositorio.js';
import { bahia } from '../src/util/tempo.js';

/**
 * push-controlado: "cliente esperando" no celular vira um push de resumo, com intervalo mínimo e teto por pessoa.
 * Relógio falso: cada `avancar(min)` anda o relógio e roda uma volta do relógio do notificador por minuto.
 */
const SENHA = 'Imperio2026xyz';
const hashPadrao = gerarHash(SENHA);
const MIN = 60_000;

async function montar(inicio = bahia(2026, 11, 5, 14) /* quinta 14h, loja aberta */, automacaoAtiva?: (id: string) => Promise<boolean>) {
  const repo = new RepositorioMemoria();
  const contas = new ContasMemoria();
  const armazem = new ArmazemNotificacoesMemoria();
  const relogio = { t: inicio };
  const canal: CanalWhatsApp = { tipo: 'evolution', lerWebhook: () => [], enviarTexto: async () => ({ idExterno: `out-${Math.random()}` }) };
  const pushes: Array<{ endpoint: string; carga: Record<string, unknown>; em: number }> = [];
  const enviador: EnviadorPush = {
    async enviar(i, carga) {
      pushes.push({ endpoint: i.endpoint, carga: JSON.parse(carga), em: relogio.t.getTime() });
    },
  };
  const chaves = new ChavesPush(armazem, new Cofre('teste'));
  const notificador = new Notificador({ armazem, contas, repo, empresaId: 'imperio', agora: () => relogio.t, push: { chaves, enviador, assunto: 'mailto:teste@example.com' }, ...(automacaoAtiva ? { automacaoAtiva } : {}) });
  observarEventos(repo, (e) => notificador.aoEvento(e));
  const sintonia = new Sintonia({
    empresaId: 'imperio',
    repo,
    numeros: [{ canalId: 'imperio-norte', unidade: 'norte', canal }],
    agente: { executar: async () => ({ texto: 'Sugestão', acoes: [], recusou: false }) },
    agora: () => relogio.t,
  });
  const app = criarServidor({ sintonia, repo, agora: () => relogio.t, auth: { contas, agora: () => relogio.t }, notificacoes: { notificador, armazem, chaves, agora: () => relogio.t } });
  const h = await hashPadrao;
  const pessoa = (nome: string, papel: Papel, unidades: string[]) =>
    contas.criarUsuario({ empresaId: 'imperio', nome, email: `${nome.split(' ')[0]!.toLowerCase()}@imperio.com`, papel, unidades, senhaHash: h });
  const gente = {
    admin: await pessoa('Bruno Batista', 'admin', []),
    gerente: await pessoa('Gil Norte', 'gerente', ['norte']),
    carla: await pessoa('Carla Lima', 'atendente', ['norte']),
    bia: await pessoa('Bia Souza', 'atendente', ['norte']),
  };
  for (const u of Object.values(gente)) await armazem.inscrever({ endpoint: `https://push.exemplo.test/${u.id}`, usuarioId: u.id, p256dh: 'B'.repeat(87), auth: 'a'.repeat(22) });
  const cookies = new Map<string, string>();
  const como = async (u: Usuario, method: 'GET' | 'POST' | 'PUT', url: string, payload?: unknown) => {
    let c = cookies.get(u.id);
    if (!c) cookies.set(u.id, (c = `sintonia_sessao=${await contas.criarSessao(u.id, new Date(relogio.t.getTime() + 48 * 3600_000))}`));
    return app.inject({ method, url, headers: { cookie: c }, ...(payload !== undefined ? { payload: payload as object } : {}) });
  };
  let seq = 0;
  const escreve = async (telefone: string, nome: string) => {
    relogio.t = new Date(relogio.t.getTime() + 1000);
    await sintonia.receber({ canalId: 'imperio-norte', telefone, nome, texto: 'Oi, tem horário?', deMim: false, idExterno: `in-${++seq}`, em: relogio.t });
    await notificador.ocioso();
    return (await repo.listarConversas()).find((c) => c.telefone === telefone)!;
  };
  /** Cliente nova no modo "Só eu" (a equipe responde), sem dona: a unidade (Carla e Bia) é quem responde. */
  const esperando = async (telefone: string, nome: string, dona?: Usuario) => {
    const c = await escreve(telefone, nome);
    await sintonia.mudarModo(c.id, 'humano');
    if (dona) await sintonia.definirResponsavel(c.id, { id: dona.id, nome: dona.nome }, { id: gente.gerente.id, nome: 'Gil' }, 'transferiu');
    await notificador.ocioso();
    return c;
  };
  const avancar = async (min: number) => {
    for (let i = 0; i < min; i++) {
      relogio.t = new Date(relogio.t.getTime() + MIN);
      await notificador.tick();
      await notificador.ocioso();
    }
  };
  /** Pushes de espera (resumo ou por cliente) que chegaram no celular desta pessoa. */
  const espDe = (u: Usuario) => pushes.filter((p) => p.endpoint.endsWith(u.id) && String(p.carga.etiqueta).startsWith('espera-'));
  const sino = async (u: Usuario) => (await armazem.listar(u.id, relogio.t, 500)).filter((n) => n.tipo === 'espera');
  const regras = (corpo: object) => como(gente.gerente, 'PUT', '/api/espera/regras/norte', corpo);
  const prefs = (u: Usuario, espera: object) => como(u, 'PUT', '/api/notificacoes/preferencias', { espera });
  return { repo, armazem, notificador, sintonia, relogio, gente, como, escreve, esperando, avancar, pushes, espDe, sino, regras, prefs };
}

describe('Texto do resumo', () => {
  it('notificacoes-simples: curto e calmo, título "Sintonia", sem "Urgente" e sem lista de nomes', () => {
    expect(textoResumoEspera([{ nome: 'Ana' }])).toEqual({ titulo: 'Sintonia', texto: 'Nova mensagem de Ana' });
    expect(textoResumoEspera([{ nome: 'Ana' }], { responsavel: false })).toEqual({ titulo: 'Sintonia', texto: 'Ana aguardando resposta' });
    expect(textoResumoEspera([{ nome: 'Reis' }, { nome: 'Mary' }])).toEqual({ titulo: 'Sintonia', texto: '2 clientes aguardando resposta' });
    const dez = Array.from({ length: 10 }, (_, i) => ({ nome: `C${i}` }));
    expect(textoResumoEspera(dez)).toEqual({ titulo: 'Sintonia', texto: '10 clientes aguardando resposta' });
  });
  it('padrão novo das preferências: resumo, 20 min, 3 por hora, 15 por dia, sem insistente', () => {
    expect(PREFERENCIAS_PADRAO.espera).toMatchObject({ modo: 'resumo', intervaloMin: 20, maxHora: 3, maxDia: 15, insistente: false });
  });
});

describe('Push de espera controlado (modo resumo)', () => {
  it('10 clientes esperando = 1 push de resumo (mesma etiqueta); no sino continua um item por cliente', async () => {
    const { gente, esperando, avancar, espDe, sino, como } = await montar();
    for (let i = 0; i < 10; i++) await esperando(`55719881000${String(i).padStart(2, '0')}`, `Cliente ${i}`);
    await avancar(6);
    const carla = espDe(gente.carla);
    expect(carla).toHaveLength(1);
    // notificacoes-simples: frase curta, sem nomes; tocar abre a lista "Esperando".
    expect(carla[0]!.carga).toMatchObject({ etiqueta: 'espera-resumo', titulo: 'Sintonia', texto: '10 clientes aguardando resposta', vista: 'esperando', vibrar: true });
    expect(carla[0]!.carga.conversaId).toBeUndefined();
    expect(carla[0]!.carga.insistente).toBeUndefined();
    expect(espDe(gente.bia)).toHaveLength(1); // a outra da unidade também recebe UM
    expect(espDe(gente.gerente)).toHaveLength(0); // gestão só no alerta forte
    expect(await sino(gente.carla)).toHaveLength(10);
    expect((await como(gente.carla, 'GET', '/api/notificacoes')).json().esperando).toHaveLength(10);
    // Sem novidade: os minutos seguintes não mandam nada.
    await avancar(5);
    expect(espDe(gente.carla)).toHaveLength(1);
  });

  it('mensagem nova da mesma cliente não gera push; depois de uma resposta, é espera nova', async () => {
    const { gente, esperando, escreve, avancar, espDe, regras, sintonia } = await montar();
    expect((await regras({ avisoMin: 5, forteMin: 90 })).statusCode).toBe(200);
    const c = await esperando('5571988200001', 'Mary', gente.carla);
    await avancar(6);
    expect(espDe(gente.carla)).toHaveLength(1);
    await escreve('5571988200001', 'Mary'); // "Oi??" — mensagem nova da mesma cliente
    await avancar(40); // passou do intervalo e voltou a passar do prazo: mesma espera, nada novo
    expect(espDe(gente.carla)).toHaveLength(1);
    expect(espDe(gente.bia)).toHaveLength(0); // tem dona
    // A Carla respondeu; a Mary escreveu de novo e ficou sem resposta: isso é novo.
    await sintonia.equipeEnviou(c.id, 'Oi Mary!', 'Carla Lima', gente.carla);
    await escreve('5571988200001', 'Mary');
    await avancar(6);
    expect(espDe(gente.carla)).toHaveLength(2);
  });

  it('intervalo mínimo e teto por hora e por dia (configuráveis) com clientes chegando sem parar', async () => {
    const { gente, esperando, avancar, espDe, regras, prefs } = await montar();
    await regras({ avisoMin: 5, forteMin: 400 });
    // Padrão: 20 min entre pushes e no máximo 3 por hora.
    for (let i = 0; i < 60; i++) {
      await esperando(`55719883${String(i).padStart(5, '0')}`, `Lead ${i}`, gente.carla);
      await avancar(2);
    }
    const tempos = espDe(gente.carla).map((p) => p.em);
    expect(tempos.length).toBeGreaterThanOrEqual(5);
    expect(tempos.length).toBeLessThanOrEqual(7); // 2 h de clientes chegando: ~6, antes era 1 por cliente (60)
    for (let i = 1; i < tempos.length; i++) expect(tempos[i]! - tempos[i - 1]!).toBeGreaterThanOrEqual(20 * MIN);
    for (const t of tempos) expect(tempos.filter((x) => x > t - 60 * MIN && x <= t).length).toBeLessThanOrEqual(3);

    // Valida no servidor e respeita o que a pessoa escolheu: 5 min de intervalo, 2 por hora, 3 por dia.
    expect((await prefs(gente.bia, { intervaloMin: 2 })).statusCode).toBe(400);
    expect((await prefs(gente.bia, { modo: 'qualquer' })).statusCode).toBe(400);
    expect((await prefs(gente.carla, { intervaloMin: 5, maxHora: 2, maxDia: 3 })).json().espera).toMatchObject({ intervaloMin: 5, maxHora: 2, maxDia: 3, modo: 'resumo' });
    const antes = espDe(gente.carla).length;
    for (let i = 0; i < 90; i++) {
      await esperando(`55719884${String(i).padStart(5, '0')}`, `Novo ${i}`, gente.carla);
      await avancar(2);
    }
    const novos = espDe(gente.carla).slice(antes).map((p) => p.em);
    // O dia já tinha pushes de espera: o teto de 3 por dia segura tudo.
    expect(antes).toBeGreaterThanOrEqual(3);
    expect(novos).toHaveLength(0);
  });

  it('teto por hora com intervalo curto', async () => {
    const { gente, esperando, avancar, espDe, regras, prefs } = await montar();
    await regras({ avisoMin: 1, forteMin: 400 });
    await prefs(gente.carla, { intervaloMin: 5, maxHora: 2 });
    for (let i = 0; i < 40; i++) {
      await esperando(`55719885${String(i).padStart(5, '0')}`, `Lead ${i}`, gente.carla);
      await avancar(3);
    }
    const tempos = espDe(gente.carla).map((p) => p.em);
    for (let i = 1; i < tempos.length; i++) expect(tempos[i]! - tempos[i - 1]!).toBeGreaterThanOrEqual(5 * MIN);
    for (const t of tempos) expect(tempos.filter((x) => x > t - 60 * MIN && x <= t).length).toBeLessThanOrEqual(2);
    expect(tempos.length).toBeGreaterThanOrEqual(3); // 2 h: 2 por hora
    expect(tempos.length).toBeLessThanOrEqual(4);
  });

  it('a gestão só recebe o alerta forte, também em resumo; lead parado entra no resumo sem push separado', async () => {
    const bot = new Set<string>();
    const { gente, esperando, avancar, espDe, pushes, repo, relogio, armazem, notificador } = await montar(undefined, async (id) => bot.has(id));
    const c = await esperando('5571988600001', 'Rosa');
    await avancar(6);
    expect(espDe(gente.carla)).toHaveLength(1);
    expect(espDe(gente.gerente)).toHaveLength(0);
    await avancar(10); // 16 min: forte
    expect(espDe(gente.gerente)).toHaveLength(1);
    expect(espDe(gente.gerente)[0]!.carga).toMatchObject({ etiqueta: 'espera-resumo', conversaId: c.id });
    expect(espDe(gente.gerente)[0]!.carga).toMatchObject({ titulo: 'Sintonia', texto: 'Rosa aguardando resposta' });
    expect(espDe(gente.carla)[0]!.carga).toMatchObject({ titulo: 'Sintonia', texto: 'Nova mensagem de Rosa' });
    expect(espDe(gente.admin)).toHaveLength(1);
    // notificacoes-simples: a mesma cliente passar para o alerta forte não toca de novo para quem já foi avisada.
    await avancar(10);
    expect(espDe(gente.carla)).toHaveLength(1);

    // Lead parado em Novo lead (um bot conduz, então não está em "esperando"): vai para o sino e entra no resumo.
    const lead = await esperando('5571988600002', 'Vera');
    bot.add(lead.id);
    const antes = pushes.length;
    await repo.registrarEvento({ tipo: 'lead_parado', conversaId: lead.id, unidade: 'norte', em: relogio.t, dados: { desde: relogio.t.toISOString(), minutos: 12, limite: 10 } });
    await notificador.ocioso();
    expect(pushes.slice(antes).filter((p) => p.carga.tipo === 'lead_parado')).toHaveLength(0); // sem push separado
    expect((await armazem.listar(gente.gerente.id, relogio.t, 50)).some((n) => n.tipo === 'lead_parado')).toBe(true); // no sino da gerência
    await avancar(20);
    expect(espDe(gente.carla)).toHaveLength(2);
    const ultimo = espDe(gente.carla).at(-1)!;
    expect(ultimo.carga).toMatchObject({ titulo: 'Sintonia', texto: '2 clientes aguardando resposta', vista: 'esperando' });
    expect(espDe(gente.gerente)).toHaveLength(1); // gerência: só o forte (a Vera não entra)
  });

  it('fora do horário da loja nada; "não perturbe" e silêncio da pessoa: nada para ela', async () => {
    const noite = await montar(bahia(2026, 11, 5, 22, 30));
    await noite.esperando('5571988700001', 'Lua');
    await noite.avancar(40);
    for (const u of Object.values(noite.gente)) expect(noite.espDe(u)).toHaveLength(0);

    const { gente, esperando, avancar, espDe, como } = await montar(bahia(2026, 11, 5, 14));
    await como(gente.carla, 'PUT', '/api/notificacoes/preferencias', { naoPerturbe: { ligado: true, inicio: '13:00', fim: '18:00' } });
    await como(gente.bia, 'POST', '/api/espera/silenciar', { minutos: 30 });
    await esperando('5571988700002', 'Sol');
    await avancar(10);
    expect(espDe(gente.carla)).toHaveLength(0);
    expect(espDe(gente.bia)).toHaveLength(0);
  });

  it('modo "cada cliente" continua como antes: um push por cliente e por nível (insistente só se ligar)', async () => {
    const { gente, esperando, avancar, espDe, prefs } = await montar();
    expect((await prefs(gente.carla, { modo: 'cada' })).json().espera.modo).toBe('cada');
    const a = await esperando('5571988800001', 'Ana');
    const b = await esperando('5571988800002', 'Bela');
    const c = await esperando('5571988800003', 'Cris');
    await avancar(6);
    const carla = espDe(gente.carla);
    expect(carla.map((p) => p.carga.etiqueta).sort()).toEqual([`espera-${a.id}`, `espera-${b.id}`, `espera-${c.id}`].sort());
    expect(carla.every((p) => p.carga.insistente === undefined)).toBe(true);
    expect(espDe(gente.bia)).toHaveLength(1); // a Bia ficou no resumo
    await prefs(gente.carla, { insistente: true });
    await avancar(10); // forte: um por cliente de novo, agora insistente
    const fortes = espDe(gente.carla).slice(3);
    expect(fortes).toHaveLength(3);
    expect(fortes.every((p) => p.carga.insistente === true && p.carga.titulo === 'Sintonia' && / aguardando resposta$/.test(String(p.carga.texto)))).toBe(true);
  });
});
