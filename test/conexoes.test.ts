import { describe, expect, it } from 'vitest';
import { ContasMemoria } from '../src/auth/contas.js';
import { gerarHash } from '../src/auth/senha.js';
import { Sintonia } from '../src/app/sintonia.js';
import { EvolutionAdmin } from '../src/channels/evolution-admin.js';
import { Cofre } from '../src/conexoes/cofre.js';
import { ArmazemMemoria, ArmazemPostgres, Conexoes } from '../src/conexoes/conexoes.js';
import { criarServidor } from '../src/server.js';
import { RepositorioMemoria } from '../src/store/repositorio.js';
import { poolDeTeste, temPostgres } from './repos.js';

describe('Cofre', () => {
  it('cifra e decifra; outro segredo não abre', () => {
    const a = new Cofre('segredo-1');
    const c = a.cifrar('sk-ant-123');
    expect(c).not.toContain('sk-ant');
    expect(a.decifrar(c)).toBe('sk-ant-123');
    expect(() => new Cofre('outro').decifrar(c)).toThrow();
  });
});

describe('Conexões', () => {
  it('o salvo vale por cima do ambiente; vazio volta ao ambiente; avisa a cada mudança', async () => {
    const armazem = new ArmazemMemoria();
    const c = new Conexoes(armazem, new Cofre('s'), { trinksApiKey: 'do-ambiente' });
    const vistos: Array<string | undefined> = [];
    c.aoMudar((v) => vistos.push(v.trinksApiKey));
    await c.carregar();
    expect(c.get('webhookToken')).toMatch(/^[a-f0-9]{48}$/); // gerado na primeira vez
    await c.salvar({ trinksApiKey: 'da-tela' }, 'bruno');
    expect(c.get('trinksApiKey')).toBe('da-tela');
    expect([...armazem.dados.values()].join()).not.toContain('da-tela'); // guardado cifrado
    await c.salvar({ trinksApiKey: '' }, 'bruno');
    expect(c.get('trinksApiKey')).toBe('do-ambiente');
    expect(vistos.at(-1)).toBe('do-ambiente');
  });

  it('o resumo nunca devolve a chave, só o final', async () => {
    const c = new Conexoes(new ArmazemMemoria(), new Cofre('s'));
    await c.carregar();
    await c.salvar({ anthropicApiKey: 'sk-ant-segredo-9876', evolutionUrl: 'https://evo.exemplo' }, 'x');
    const r = JSON.stringify(c.resumo());
    expect(r).not.toContain('segredo');
    expect(r).toContain('9876');
    expect(r).toContain('https://evo.exemplo');
  });

  it('telefones do relatório: só dígitos e com DDD', async () => {
    const c = new Conexoes(new ArmazemMemoria(), new Cofre('s'));
    await c.carregar();
    await c.salvar({ relatorioDestinos: '(71) 99999-1111, 123, 5571988887777' }, 'x');
    expect(c.destinosRelatorio()).toEqual(['71999991111', '5571988887777']);
  });
});

describe.runIf(temPostgres)('Conexões no Postgres', () => {
  it('guarda cifrado e relê depois de reiniciar', async () => {
    const pool = await poolDeTeste();
    const c1 = new Conexoes(new ArmazemPostgres(pool), new Cofre('s'));
    await c1.carregar();
    await c1.salvar({ anthropicApiKey: 'sk-ant-abc' }, 'bruno@imperio.com');
    const { rows } = await pool.query('select valor, atualizado_por from sintonia.conexoes where chave = $1', ['anthropicApiKey']);
    expect(rows[0].valor).not.toContain('sk-ant');
    expect(rows[0].atualizado_por).toBe('bruno@imperio.com');
    const c2 = new Conexoes(new ArmazemPostgres(pool), new Cofre('s'));
    await c2.carregar();
    expect(c2.get('anthropicApiKey')).toBe('sk-ant-abc');
    expect(c2.get('webhookToken')).toBe(c1.get('webhookToken'));
  });
});

/** Evolution falsa: guarda os pedidos e responde como a v2. */
function evolutionFalsa() {
  const pedidos: Array<{ metodo: string; url: string; corpo?: unknown }> = [];
  const instancias = new Map<string, string>();
  // Como a v2.3.7: o código só existe se a instância foi criada com o número, e chega depois da criação.
  const comNumero = new Set<string>();
  const f = (async (url: string, init?: RequestInit) => {
    const metodo = init?.method ?? 'GET';
    const corpo = init?.body ? JSON.parse(String(init.body)) : undefined;
    pedidos.push({ metodo, url, corpo });
    const u = new URL(url);
    if (u.pathname === '/instance/fetchInstances') {
      const nome = u.searchParams.get('instanceName');
      const lista = [...instancias].map(([name, connectionStatus]) => ({ name, connectionStatus, ownerJid: connectionStatus === 'open' ? '5571988887777@s.whatsapp.net' : null, profileName: 'Império Norte' }));
      return new Response(JSON.stringify(nome ? lista.filter((i) => i.name === nome) : lista));
    }
    if (u.pathname === '/instance/create') {
      instancias.set(corpo.instanceName, 'connecting');
      if (corpo.number) comNumero.add(corpo.instanceName);
      return new Response(JSON.stringify({ instance: { instanceName: corpo.instanceName }, qrcode: corpo.number ? { pairingCode: null } : { base64: 'data:image/png;base64,QR' } }), { status: 201 });
    }
    if (u.pathname.startsWith('/webhook/set/')) return new Response('{}');
    if (u.pathname.startsWith('/chat/findChats/')) return new Response(JSON.stringify([{ remoteJid: '120363@g.us', updatedAt: '2026-11-20T10:00:00Z' }, { remoteJid: '5571988887777@s.whatsapp.net', updatedAt: '2026-11-20T12:00:00Z' }]));
    if (u.pathname.startsWith('/chat/findMessages/')) return new Response(JSON.stringify({ messages: { records: [{ key: { remoteJid: corpo.where.key.remoteJid, fromMe: false, id: 'H1' }, pushName: 'Ana', message: { conversation: 'Oi, tem horário?' }, messageTimestamp: 1795180000 }] } }));
    if (u.pathname.startsWith('/instance/connect/')) {
      const nome = decodeURIComponent(u.pathname.split('/').pop()!);
      return new Response(JSON.stringify(comNumero.has(nome) ? { base64: 'data:image/png;base64,QR2', pairingCode: 'WZYEH1YY' } : { base64: 'data:image/png;base64,QR2', pairingCode: null }));
    }
    if (u.pathname.startsWith('/instance/delete/')) {
      instancias.delete(decodeURIComponent(u.pathname.split('/').pop()!));
      comNumero.delete(decodeURIComponent(u.pathname.split('/').pop()!));
      return new Response('{}');
    }
    if (u.pathname.startsWith('/instance/logout/')) {
      instancias.set(decodeURIComponent(u.pathname.split('/').pop()!), 'close');
      return new Response('{}');
    }
    return new Response('nao achei', { status: 404 });
  }) as typeof fetch;
  return { f, pedidos, instancias };
}

describe('EvolutionAdmin', () => {
  it('histórico: conversas recentes sem grupos, no formato do webhook', async () => {
    const { f, pedidos } = evolutionFalsa();
    const adm = new EvolutionAdmin('https://evo', 'k', f);
    const r = await adm.historico('sintonia-norte');
    expect(r).toHaveLength(1);
    expect(pedidos.filter((p) => p.url.includes('/chat/findMessages/')).map((p) => (p.corpo as { where: { key: { remoteJid: string } } }).where.key.remoteJid)).toEqual(['5571988887777@s.whatsapp.net']);
  });
  it('não mexe em instâncias que não são da Sintonia (ex.: Assia)', async () => {
    const { f, pedidos } = evolutionFalsa();
    const adm = new EvolutionAdmin('https://evo', 'k', f);
    await expect(adm.conectar('assia', { url: 'x', token: 't' })).rejects.toThrow('Só instâncias da Sintonia');
    await expect(adm.desconectar('assia')).rejects.toThrow();
    expect(pedidos).toHaveLength(0);
  });
});

async function montar() {
  const contas = new ContasMemoria();
  const senhaHash = await gerarHash('Imperio2026xyz');
  await contas.criarUsuario({ empresaId: 'imperio', nome: 'Bruno', email: 'bruno@imperio.com', papel: 'admin', unidades: [], senhaHash });
  await contas.criarUsuario({ empresaId: 'imperio', nome: 'Carla', email: 'carla@imperio.com', papel: 'atendente', unidades: ['norte'], senhaHash });
  const conexoes = new Conexoes(new ArmazemMemoria(), new Cofre('s'));
  await conexoes.carregar();
  const evo = evolutionFalsa();
  const repo = new RepositorioMemoria();
  const sintonia = new Sintonia({ empresaId: 'imperio', repo, numeros: [], agente: { executar: async () => ({ texto: '', acoes: [], recusou: false }) } });
  const testes: string[] = [];
  const app = criarServidor({
    sintonia,
    repo,
    auth: { contas },
    conexoes: {
      conexoes,
      fetchFn: evo.f,
      testarIA: async (k) => { testes.push('ia:' + k); if (k === 'ruim') throw new Error('chave inválida'); },
      testarTrinks: async () => ({ resumo: '7 profissionais' }),
    },
  });
  const entrar = async (email: string) => {
    const r = await app.inject({ method: 'POST', url: '/api/auth/entrar', payload: { email, senha: 'Imperio2026xyz' } });
    return String(r.headers['set-cookie']).split(';')[0]!;
  };
  return { app, conexoes, evo, entrar, testes };
}

describe('Rotas de Conexões', () => {
  it('atendente não vê nem mexe; a página manda ela de volta ao app', async () => {
    const { app, entrar } = await montar();
    const cookie = await entrar('carla@imperio.com');
    expect((await app.inject({ url: '/api/conexoes', headers: { cookie } })).statusCode).toBe(403);
    expect((await app.inject({ method: 'PUT', url: '/api/conexoes', headers: { cookie }, payload: { trinksApiKey: 'x' } })).statusCode).toBe(403);
    const pagina = await app.inject({ url: '/conexoes', headers: { cookie } });
    expect(pagina.statusCode).toBe(302);
    expect(pagina.headers.location).toBe('/app');
    expect((await app.inject({ url: '/conexoes' })).headers.location).toBe('/entrar');
  });

  it('admin salva, testa e não recebe a chave de volta', async () => {
    const { app, entrar, conexoes, testes } = await montar();
    const cookie = await entrar('bruno@imperio.com');
    const r = await app.inject({ method: 'PUT', url: '/api/conexoes', headers: { cookie }, payload: { anthropicApiKey: 'sk-ant-xyz-1234' } });
    expect(r.statusCode).toBe(200);
    expect(r.body).not.toContain('sk-ant-xyz');
    expect(conexoes.get('anthropicApiKey')).toBe('sk-ant-xyz-1234');
    const t = await app.inject({ method: 'POST', url: '/api/conexoes/testar', headers: { cookie }, payload: { alvo: 'ia' } });
    expect(t.json()).toEqual({ ok: true, mensagem: 'IA respondendo' });
    expect(testes).toEqual(['ia:sk-ant-xyz-1234']);
    await app.inject({ method: 'PUT', url: '/api/conexoes', headers: { cookie }, payload: { anthropicApiKey: 'ruim' } });
    const t2 = await app.inject({ method: 'POST', url: '/api/conexoes/testar', headers: { cookie }, payload: { alvo: 'ia' } });
    expect(t2.json()).toMatchObject({ ok: false, erro: 'chave inválida' });
    expect((await app.inject({ method: 'PUT', url: '/api/conexoes', headers: { cookie }, payload: { evolutionUrl: 'nao-e-url' } })).statusCode).toBe(400);
  });

  it('conectar WhatsApp: cria a instância da Sintonia com webhook e token, devolve o QR e registra o número', async () => {
    const { app, entrar, conexoes, evo } = await montar();
    const cookie = await entrar('bruno@imperio.com');
    expect((await app.inject({ method: 'POST', url: '/api/conexoes/whatsapp/norte/conectar', headers: { cookie }, payload: {} })).statusCode).toBe(400); // sem Evolution
    await app.inject({ method: 'PUT', url: '/api/conexoes', headers: { cookie }, payload: { evolutionUrl: 'https://evo.exemplo', evolutionApiKey: 'chave-global' } });
    const r = await app.inject({ method: 'POST', url: '/api/conexoes/whatsapp/norte/conectar', headers: { cookie, host: 'sintonia.n8nimperio.tech' }, payload: {} });
    expect(r.statusCode).toBe(200);
    expect(r.json()).toEqual({ qr: 'data:image/png;base64,QR', estado: 'conectando' });
    const criar = evo.pedidos.find((p) => p.url.endsWith('/instance/create'))!;
    expect(criar.corpo).toMatchObject({
      instanceName: 'sintonia-norte',
      webhook: { url: 'https://sintonia.n8nimperio.tech/webhooks/evolution', headers: { 'x-sintonia-token': conexoes.get('webhookToken') }, events: ['MESSAGES_UPSERT', 'MESSAGES_SET', 'CALL', 'CONNECTION_UPDATE', 'MESSAGES_UPDATE'] },
    });
    expect(conexoes.numeros()).toEqual([{ canalId: 'sintonia-norte', unidade: 'norte' }]);

    evo.instancias.set('sintonia-norte', 'open');
    const estado = (await app.inject({ url: '/api/conexoes/whatsapp', headers: { cookie } })).json();
    expect(estado.unidades[0]).toMatchObject({ unidade: 'norte', estado: 'conectada', numero: '5571988887777' });
    expect(estado.unidades[1]).toMatchObject({ unidade: 'sumare', estado: 'inexistente' });

    await app.inject({ method: 'POST', url: '/api/conexoes/whatsapp/norte/desconectar', headers: { cookie }, payload: {} });
    expect(conexoes.numeros()).toEqual([]);
    expect(evo.pedidos.some((p) => p.metodo === 'DELETE' && p.url.endsWith('/instance/logout/sintonia-norte'))).toBe(true);
  });
  it('conectar WhatsApp por código: manda o número para a Evolution e devolve o código de 8 letras', async () => {
    const { app, entrar, evo } = await montar();
    const cookie = await entrar('bruno@imperio.com');
    await app.inject({ method: 'PUT', url: '/api/conexoes', headers: { cookie }, payload: { evolutionUrl: 'https://evo.exemplo', evolutionApiKey: 'chave-global' } });
    const r = await app.inject({ method: 'POST', url: '/api/conexoes/whatsapp/sumare/conectar', headers: { cookie, host: 'sintonia.n8nimperio.tech' }, payload: { numero: '(71) 98888-7777' } });
    expect(r.statusCode).toBe(200);
    expect(r.json()).toMatchObject({ codigo: 'WZYEH1YY', estado: 'conectando' });
    expect(evo.pedidos.some((p) => p.url.endsWith('/instance/create') && (p.corpo as { number?: string }).number === '5571988887777')).toBe(true);
    const ruim = await app.inject({ method: 'POST', url: '/api/conexoes/whatsapp/sumare/conectar', headers: { cookie }, payload: { numero: '123' } });
    expect(ruim.statusCode).toBe(400);
  });
  it('canais de WhatsApp: cria com nome livre, conecta por QR ou código, renomeia, desconecta e apaga', async () => {
    const { app, entrar, evo } = await montar();
    const cookie = await entrar('bruno@imperio.com');
    await app.inject({ method: 'PUT', url: '/api/conexoes', headers: { cookie }, payload: { evolutionUrl: 'https://evo.exemplo', evolutionApiKey: 'chave-global' } });
    // instância antiga (de antes dos canais) aparece sozinha na lista
    evo.instancias.set('sintonia-norte', 'open');
    let l = (await app.inject({ url: '/api/conexoes/whatsapp/canais', headers: { cookie } })).json();
    expect(l).toMatchObject({ configurada: true, canais: [{ id: 'sintonia-norte', nome: 'WhatsApp 1', estado: 'conectada', numero: '5571988887777' }] });

    const novo = (await app.inject({ method: 'POST', url: '/api/conexoes/whatsapp/canais', headers: { cookie }, payload: { nome: 'Atendimento' } })).json();
    expect(novo.id).toMatch(/^sintonia-c[a-z0-9]{2,}$/);
    expect(novo.nome).toBe('Atendimento');
    const sem = (await app.inject({ method: 'POST', url: '/api/conexoes/whatsapp/canais', headers: { cookie }, payload: {} })).json();
    expect(sem.nome).toBe('WhatsApp 3');

    const qr = await app.inject({ method: 'POST', url: `/api/conexoes/whatsapp/canais/${novo.id}/conectar`, headers: { cookie, host: 'sintonia.n8nimperio.tech' }, payload: {} });
    expect(qr.json()).toMatchObject({ qr: 'data:image/png;base64,QR', estado: 'conectando' });
    const cod = await app.inject({ method: 'POST', url: `/api/conexoes/whatsapp/canais/${novo.id}/conectar`, headers: { cookie }, payload: { numero: '71 98888-7777' } });
    // o canal já estava gerando QR: a instância é recriada com o número para o código sair
    expect(cod.json()).toMatchObject({ codigo: 'WZYEH1YY' });
    expect(evo.pedidos.some((p) => p.metodo === 'DELETE' && p.url.endsWith(`/instance/delete/${novo.id}`))).toBe(true);
    const atual = await app.inject({ url: `/api/conexoes/whatsapp/canais/${novo.id}/codigo`, headers: { cookie } });
    expect(atual.json()).toMatchObject({ codigo: 'WZYEH1YY' });

    expect((await app.inject({ method: 'PATCH', url: `/api/conexoes/whatsapp/canais/${novo.id}`, headers: { cookie }, payload: { nome: 'Vendas' } })).statusCode).toBe(200);
    expect((await app.inject({ method: 'PATCH', url: `/api/conexoes/whatsapp/canais/${novo.id}`, headers: { cookie }, payload: { nome: '' } })).statusCode).toBe(400);
    l = (await app.inject({ url: '/api/conexoes/whatsapp/canais', headers: { cookie } })).json();
    expect(l.canais.map((x: { nome: string }) => x.nome)).toEqual(['WhatsApp 1', 'Vendas', 'WhatsApp 3']);

    await app.inject({ method: 'POST', url: `/api/conexoes/whatsapp/canais/${novo.id}/desconectar`, headers: { cookie }, payload: {} });
    expect(evo.instancias.get(novo.id)).toBe('close');
    await app.inject({ method: 'DELETE', url: `/api/conexoes/whatsapp/canais/${novo.id}`, headers: { cookie } });
    expect(evo.instancias.has(novo.id)).toBe(false);
    l = (await app.inject({ url: '/api/conexoes/whatsapp/canais', headers: { cookie } })).json();
    expect(l.canais.some((x: { id: string }) => x.id === novo.id)).toBe(false);
  });
  it('nao-trazer-grupos: "Não trazer grupos" por número; nasce desligado, liga, desliga e não mexe no resto', async () => {
    const { app, entrar, conexoes, evo } = await montar();
    const cookie = await entrar('bruno@imperio.com');
    await app.inject({ method: 'PUT', url: '/api/conexoes', headers: { cookie }, payload: { evolutionUrl: 'https://evo.exemplo', evolutionApiKey: 'chave-global' } });
    const novo = (await app.inject({ method: 'POST', url: '/api/conexoes/whatsapp/canais', headers: { cookie }, payload: { nome: 'Atendimento', amarrado: true } })).json();
    evo.instancias.set(novo.id, 'open');
    const canal = async () => (await app.inject({ url: '/api/conexoes/whatsapp/canais', headers: { cookie } })).json().canais.find((x: { id: string }) => x.id === novo.id);
    // Padrão: continua como hoje (traz os grupos).
    expect(await canal()).toMatchObject({ nome: 'Atendimento', amarrado: true, semGrupos: false });
    let r = await app.inject({ method: 'PATCH', url: `/api/conexoes/whatsapp/canais/${novo.id}`, headers: { cookie }, payload: { semGrupos: true } });
    expect(r.statusCode, r.body).toBe(200);
    expect(r.json()).toMatchObject({ nome: 'Atendimento', amarrado: true, semGrupos: true });
    expect(conexoes.numeros().find((n) => n.canalId === novo.id)).toMatchObject({ semGrupos: true, amarrado: true });
    expect(await canal()).toMatchObject({ semGrupos: true, amarrado: true });
    // Mudar outra coisa não desliga a opção; valor que não é sim/não é recusado.
    r = await app.inject({ method: 'PATCH', url: `/api/conexoes/whatsapp/canais/${novo.id}`, headers: { cookie }, payload: { nome: 'Vendas' } });
    expect(r.json()).toMatchObject({ nome: 'Vendas', semGrupos: true });
    expect((await app.inject({ method: 'PATCH', url: `/api/conexoes/whatsapp/canais/${novo.id}`, headers: { cookie }, payload: { semGrupos: 'talvez' } })).statusCode).toBe(400);
    r = await app.inject({ method: 'PATCH', url: `/api/conexoes/whatsapp/canais/${novo.id}`, headers: { cookie }, payload: { semGrupos: false } });
    expect(r.json()).toMatchObject({ semGrupos: false, amarrado: true });
    expect(conexoes.numeros().find((n) => n.canalId === novo.id)).not.toHaveProperty('semGrupos');
    // dono 01/12: etiqueta do chip (4 números); vazio volta para a automática; outra coisa é recusada; mudar o nome não apaga.
    r = await app.inject({ method: 'PATCH', url: `/api/conexoes/whatsapp/canais/${novo.id}`, headers: { cookie }, payload: { etiqueta: '4595' } });
    expect(r.json()).toMatchObject({ etiqueta: '4595' });
    expect(conexoes.numeros().find((n) => n.canalId === novo.id)).toMatchObject({ etiqueta: '4595' });
    r = await app.inject({ method: 'PATCH', url: `/api/conexoes/whatsapp/canais/${novo.id}`, headers: { cookie }, payload: { nome: 'Primeira experiência' } });
    expect(r.json()).toMatchObject({ etiqueta: '4595' });
    expect((await app.inject({ method: 'PATCH', url: `/api/conexoes/whatsapp/canais/${novo.id}`, headers: { cookie }, payload: { etiqueta: '45a' } })).statusCode).toBe(400);
    r = await app.inject({ method: 'PATCH', url: `/api/conexoes/whatsapp/canais/${novo.id}`, headers: { cookie }, payload: { etiqueta: '' } });
    expect(conexoes.numeros().find((n) => n.canalId === novo.id)).not.toHaveProperty('etiqueta');
    // Atendente não mexe.
    const carla = await entrar('carla@imperio.com');
    expect((await app.inject({ method: 'PATCH', url: `/api/conexoes/whatsapp/canais/${novo.id}`, headers: { cookie: carla }, payload: { semGrupos: true } })).statusCode).toBe(403);
  });
});
