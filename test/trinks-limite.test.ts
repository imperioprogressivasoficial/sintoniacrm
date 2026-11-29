import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ArmazemEspelhoMemoria, EspelhoAgenda } from '../src/agenda/espelho.js';
import { desatualizadoDesde, emSegundoPlano, ErroLimiteAgenda } from '../src/agenda/fila-http.js';
import { GuardaAgendaMemoria, GuardaAgendaPostgres } from '../src/agenda/guarda-agenda.js';
import type { RoteadorAgenda } from '../src/agenda/sistema.js';
import { ClienteTrinks } from '../src/agenda/trinks.js';
import { Sintonia } from '../src/app/sintonia.js';
import type { CanalWhatsApp } from '../src/channels/tipos.js';
import { ArmazemImportacaoTrinksMemoria, ImportadorTrinks } from '../src/contatos/importar-trinks.js';
import { ContatosMemoria } from '../src/contatos/contatos.js';
import { criarServidor } from '../src/server.js';
import { RepositorioMemoria } from '../src/store/repositorio.js';
import { definirUnidades, reiniciarUnidades, UNIDADES_IMPERIO } from '../src/unidades.js';
import { bahia, HORA, MIN } from '../src/util/tempo.js';
import { poolDeTeste, temPostgres } from './repos.js';

/**
 * trinks-limite: o Trinks devolveu 429 {"message":"Limit Exceeded"} (cota da chave) e a agenda do CRM ficou sem
 * serviços. Disjuntor, prioridade de gente sobre o segundo plano, cota do mês dividida e cache que sobrevive a publicação.
 */

type Resposta = { status?: number; corpo: unknown; cabecalhos?: Record<string, string> };

function fetchFalso(rotas: Record<string, (url: URL) => Resposta | Promise<Resposta>>) {
  const chamadas: Array<{ url: URL; init: RequestInit }> = [];
  const fn = (async (input: string | URL, init: RequestInit = {}) => {
    const url = new URL(String(input));
    chamadas.push({ url, init });
    const chave = `${init.method ?? 'GET'} ${url.pathname}`;
    const rota = Object.entries(rotas).find(([k]) => chave.startsWith(k));
    if (!rota) return new Response('não encontrado', { status: 404 });
    const r = await rota[1](url);
    return new Response(JSON.stringify(r.corpo), { status: r.status ?? 200, headers: r.cabecalhos });
  }) as typeof fetch;
  return { fn, chamadas };
}

/** Relógio de mentira (quinta 11h na Bahia): dormir só avança o tempo. */
function relogio(inicio = bahia(2026, 11, 26, 11, 0).getTime()) {
  const r = {
    t: inicio,
    esperas: [] as number[],
    agora: () => r.t,
    dormir: async (ms: number) => {
      r.esperas.push(ms);
      r.t += ms;
    },
  };
  return r;
}

const COTA = { status: 429, corpo: { message: 'Limit Exceeded' } };
const MINUTO = { status: 429, corpo: { message: 'Too Many Requests' } };
const pagina = (data: unknown[]) => ({ corpo: { page: 1, totalPages: 1, data } });
const SERVICOS = [{ id: 5, nome: 'Progressiva Essencial', duracaoEmMinutos: 180, preco: 320 }];
const vezes = () => new Promise((r) => setImmediate(r));

describe('disjuntor da fila (429)', () => {
  it('"Limit Exceeded" (cota do mês): não tenta de novo, descansa e responde na hora sem chamar o Trinks', async () => {
    const r = relogio();
    let resposta: Resposta = COTA;
    const f = fetchFalso({ 'GET /v1/servicos': () => resposta, 'GET /v1/profissionais': () => resposta });
    const t = new ClienteTrinks({ apiKey: 'k', fetchFn: f.fn, agora: r.agora, dormir: r.dormir, intervaloMs: 0 });

    const e1 = await t.listarServicos('1').catch((e) => e);
    expect(e1).toBeInstanceOf(ErroLimiteAgenda);
    expect(e1).toMatchObject({ status: 429, statusCode: 429, codigo: 'agenda_no_limite', motivo: 'mes' });
    expect(e1.message).toMatch(/cota de consultas da chave do Trinks acabou.*tenta de novo às 11:01/);
    expect(f.chamadas).toHaveLength(1); // sem novas tentativas: só gastaria
    expect(t.limitado()).toBe(true);
    expect(t.estadoLimite()).toMatchObject({ noLimite: true, motivo: 'mes', fundoPausado: true });
    expect(t.estadoLimite().ate?.getTime()).toBe(r.t + 1 * MIN);

    // Descansando: erro na hora, sem chamada.
    await expect(t.listarProfissionais('1')).rejects.toBeInstanceOf(ErroLimiteAgenda);
    expect(f.chamadas).toHaveLength(1);

    // Passou 1 min: tenta uma vez; 429 de novo → descanso maior (2 min).
    r.t += 1 * MIN + 1;
    await expect(t.listarServicos('1')).rejects.toBeInstanceOf(ErroLimiteAgenda);
    expect(f.chamadas).toHaveLength(2);
    expect(t.estadoLimite().ate!.getTime() - r.t).toBe(2 * MIN);
    r.t += 2 * MIN + 1;
    await expect(t.listarServicos('1')).rejects.toBeInstanceOf(ErroLimiteAgenda);
    expect(t.estadoLimite().ate!.getTime() - r.t).toBe(5 * MIN);

    // Deu certo: volta ao normal, e o próximo 429 recomeça do descanso menor.
    r.t += 5 * MIN + 1;
    resposta = pagina(SERVICOS);
    await expect(t.listarServicos('1')).resolves.toHaveLength(1);
    expect(t.limitado()).toBe(false);
    expect(t.estadoLimite().mensagem).toBeNull();
    resposta = COTA;
    await t.listarProfissionais('1').catch(() => undefined);
    expect(t.estadoLimite().ate!.getTime() - r.t).toBe(1 * MIN);
  });

  it('"muitas por minuto": a chamada de gente tenta de novo (como antes) e, se persistir, liga o disjuntor respeitando o Retry-After', async () => {
    const r = relogio();
    const f = fetchFalso({ 'GET /v1/servicos': () => ({ ...MINUTO, cabecalhos: { 'retry-after': '90' } }) });
    const t = new ClienteTrinks({ apiKey: 'k', fetchFn: f.fn, agora: r.agora, dormir: r.dormir, intervaloMs: 0 });
    const e = await t.listarServicos('1').catch((x) => x);
    expect(e).toBeInstanceOf(ErroLimiteAgenda);
    expect(e.motivo).toBe('minuto');
    expect(e.message).toMatch(/O Trinks está no limite de consultas agora/);
    expect(f.chamadas).toHaveLength(4); // 1 + 3 novas tentativas
    expect(t.estadoLimite().ate!.getTime() - r.t).toBe(90_000); // Retry-After (90 s) > 1 min
  });

  it('segundo plano não tenta de novo: no primeiro 429 já liga o disjuntor', async () => {
    const r = relogio();
    const f = fetchFalso({ 'GET /v1/servicos': () => MINUTO });
    const t = new ClienteTrinks({ apiKey: 'k', fetchFn: f.fn, agora: r.agora, dormir: r.dormir, intervaloMs: 0 });
    await expect(emSegundoPlano(() => t.listarServicos('1'))).rejects.toBeInstanceOf(ErroLimiteAgenda);
    expect(f.chamadas).toHaveLength(1);
    expect(t.limitado()).toBe(true);
  });

  it('descansos configuráveis (o último se repete)', async () => {
    const r = relogio();
    const f = fetchFalso({ 'GET /v1/servicos': () => COTA });
    const t = new ClienteTrinks({ apiKey: 'k', fetchFn: f.fn, agora: r.agora, dormir: r.dormir, intervaloMs: 0, limites: { descansosMin: [3, 7] } });
    const descansos: number[] = [];
    for (let i = 0; i < 3; i++) {
      await t.listarServicos('1').catch(() => undefined);
      descansos.push((t.estadoLimite().ate!.getTime() - r.t) / MIN);
      r.t = t.estadoLimite().ate!.getTime() + 1;
    }
    expect(descansos).toEqual([3, 7, 7]);
  });

  it('o descanso fica guardado: depois de reiniciar, continua sem chamar o Trinks', async () => {
    const r = relogio();
    const guarda = new GuardaAgendaMemoria('imperio');
    const f = fetchFalso({ 'GET /v1/servicos': () => COTA });
    const t1 = new ClienteTrinks({ apiKey: 'k', fetchFn: f.fn, agora: r.agora, dormir: r.dormir, intervaloMs: 0 });
    await t1.usarGuarda(guarda);
    await t1.listarServicos('1').catch(() => undefined);
    await vezes();
    const t2 = new ClienteTrinks({ apiKey: 'k', fetchFn: f.fn, agora: r.agora, dormir: r.dormir, intervaloMs: 0 });
    await t2.usarGuarda(guarda);
    expect(t2.limitado()).toBe(true);
    await expect(t2.listarProfissionais('1')).rejects.toBeInstanceOf(ErroLimiteAgenda);
    expect(f.chamadas).toHaveLength(1);
    // O uso do dia também ficou guardado (1 chamada de gente, 1 resposta 429).
    expect(t2.uso().hoje).toMatchObject({ gente: 1, fundo: 0, limitadas: 1 });
  });
});

describe('prioridade: gente na frente do segundo plano', () => {
  it('a chamada de gente passa na frente das de segundo plano que estavam esperando', async () => {
    const r = relogio();
    let soltar!: () => void;
    const portao = new Promise<void>((res) => (soltar = res));
    let primeira = true;
    const f = fetchFalso({
      'GET /v1/': async () => {
        if (primeira) {
          primeira = false;
          await portao;
        }
        return pagina([]);
      },
    });
    const t = new ClienteTrinks({ apiKey: 'k', fetchFn: f.fn, agora: r.agora, dormir: r.dormir, intervaloMs: 0 });
    const fundo = emSegundoPlano(() => [
      t.listarClientesPagina('1', 1),
      t.listarClientesPagina('1', 2),
      t.listarClientesPagina('1', 3),
    ]);
    await vezes();
    expect(t.naFila).toEqual({ gente: 0, fundo: 2 }); // a 1ª já saiu e está esperando o Trinks
    const gente = t.buscarClientesPorNome('1', 'Marina Souza');
    expect(t.naFila).toEqual({ gente: 1, fundo: 2 });
    soltar();
    await Promise.all([...fundo, gente]);
    const ordem = f.chamadas.map((c) => c.url.searchParams.get('Nome') ?? `pagina ${c.url.searchParams.get('Page')}`);
    expect(ordem).toEqual(['pagina 1', 'Marina Souza', 'pagina 2', 'pagina 3']);
    expect(t.uso().hoje).toMatchObject({ gente: 1, fundo: 3 });
  });

  it('o segundo plano só usa a parte dele da cota do mês, espalhada pelo dia; gente continua', async () => {
    // 3.000 por mês, 10% para o segundo plano = 300 no mês = 10 por dia (novembro). Às 11h: até 5.
    const r = relogio(bahia(2026, 11, 26, 11, 0).getTime());
    const f = fetchFalso({ 'GET /v1/clientes': () => pagina([]) });
    const t = new ClienteTrinks({ apiKey: 'k', fetchFn: f.fn, agora: r.agora, dormir: r.dormir, intervaloMs: 0, limites: { cotaMes: 3000, fundoPct: 10 } });
    expect(t.uso().fundoPorDia).toBe(10);
    for (let i = 1; i <= 5; i++) await emSegundoPlano(() => t.listarClientesPagina('1', i));
    expect(t.fundoLiberado()).toBe(false);
    const e = await emSegundoPlano(() => t.listarClientesPagina('1', 6)).catch((x) => x);
    expect(e).toBeInstanceOf(ErroLimiteAgenda);
    expect(e.motivo).toBe('fundo');
    expect(f.chamadas).toHaveLength(5); // a 6ª nem saiu
    expect(t.estadoLimite()).toMatchObject({ noLimite: false, fundoPausado: true, motivo: 'fundo' });
    await expect(t.buscarClientesPorNome('1', 'Marina Souza')).resolves.toEqual([]); // gente passa
    // Mais tarde no dia, sobra de novo.
    r.t = bahia(2026, 11, 26, 18, 0).getTime();
    expect(t.fundoLiberado()).toBe(true);
  });

  it('a chave padrão do Trinks conta 5.000 por mês (40% para o segundo plano)', () => {
    const t = new ClienteTrinks({ apiKey: 'k', fetchFn: fetchFalso({}).fn, agora: relogio().agora });
    expect(t.uso()).toMatchObject({ cotaMes: 5000, fundoPorDia: 66 });
  });
});

describe('cache de serviços e profissionais que sobrevive à publicação', () => {
  it('depois de reiniciar, usa o que estava no banco (sem chamar o Trinks); no limite, entrega a lista velha marcada', async () => {
    const r = relogio();
    const guarda = new GuardaAgendaMemoria('imperio');
    let resposta: Resposta = pagina(SERVICOS);
    const f = fetchFalso({ 'GET /v1/servicos': () => resposta, 'GET /v1/profissionais': () => resposta });
    const t1 = new ClienteTrinks({ apiKey: 'k', fetchFn: f.fn, agora: r.agora, dormir: r.dormir, intervaloMs: 0 });
    await t1.usarGuarda(guarda);
    expect(await t1.listarServicos('240643')).toHaveLength(1);
    await vezes();
    expect(f.chamadas).toHaveLength(1);

    // Publicação (processo novo, memória vazia): dentro das 6 h, nenhuma chamada.
    const t2 = new ClienteTrinks({ apiKey: 'k', fetchFn: f.fn, agora: r.agora, dormir: r.dormir, intervaloMs: 0 });
    await t2.usarGuarda(guarda);
    expect(await t2.listarServicos('240643')).toEqual(SERVICOS);
    expect(f.chamadas).toHaveLength(1);

    // 7 h depois, com o Trinks no limite: a lista guardada, marcada como possivelmente desatualizada.
    r.t += 7 * HORA;
    resposta = COTA;
    const t3 = new ClienteTrinks({ apiKey: 'k', fetchFn: f.fn, agora: r.agora, dormir: r.dormir, intervaloMs: 0 });
    await t3.usarGuarda(guarda);
    const velha = await t3.listarServicos('240643');
    expect(velha).toEqual(SERVICOS);
    expect(desatualizadoDesde(velha)?.getTime()).toBe(r.t - 7 * HORA);
    expect(f.chamadas).toHaveLength(2);

    // Sem nada guardado (profissionais nunca lidos): o erro de limite segue.
    await expect(t3.listarProfissionais('240643')).rejects.toBeInstanceOf(ErroLimiteAgenda);

    // O Trinks voltou: renova e grava de novo.
    r.t = t3.estadoLimite().ate!.getTime() + 3 * MIN; // passou o descanso e o "não tentar por 2 min"
    resposta = pagina([...SERVICOS, { id: 6, nome: 'Botox', duracaoEmMinutos: 120, preco: 200 }]);
    const nova = await t3.listarServicos('240643');
    expect(nova).toHaveLength(2);
    expect(desatualizadoDesde(nova)).toBeNull();
    await vezes();
    expect((await guarda.lerLista('trinks', '240643', 'servicos'))?.itens).toHaveLength(2);
  });

  it('sem banco: se o prazo venceu e o Trinks não responde, usa a lista que estava na memória', async () => {
    const r = relogio();
    let resposta: Resposta = pagina(SERVICOS);
    const f = fetchFalso({ 'GET /v1/servicos': () => resposta });
    const t = new ClienteTrinks({ apiKey: 'k', fetchFn: f.fn, agora: r.agora, dormir: r.dormir, intervaloMs: 0 });
    await t.listarServicos('1');
    r.t += 7 * HORA;
    resposta = { status: 503, corpo: {} };
    const l = await t.listarServicos('1');
    expect(l).toEqual(SERVICOS);
    expect(desatualizadoDesde(l)).not.toBeNull();
  });
});

describe('segundo plano para com o Trinks no limite', () => {
  beforeEach(() => {
    definirUnidades('imperio', UNIDADES_IMPERIO.map((u) => ({ ...u, servicoPadraoId: 5 })));
  });
  afterEach(() => reiniciarUnidades());

  const roteadorDe = (t: ClienteTrinks): RoteadorAgenda => ({ paraUnidade: () => ({ sistema: t, tipo: 'trinks', local: '240643' }) }) as unknown as RoteadorAgenda;

  it('espelho: lê com prioridade de segundo plano e, com o disjuntor ligado, não chama nada nem enche o log', async () => {
    const r = relogio();
    let limite = false;
    const f = fetchFalso({
      'GET /v1/servicos': () => pagina(SERVICOS),
      'GET /v1/agendamentos': () => (limite ? COTA : pagina([])),
      'GET /v1/profissionais': () => pagina([]),
    });
    const t = new ClienteTrinks({ apiKey: 'k', fetchFn: f.fn, agora: r.agora, dormir: r.dormir, intervaloMs: 0 });
    const logs: string[] = [];
    const e = new EspelhoAgenda({ empresaId: 'imperio', fonte: roteadorDe(t), armazem: new ArmazemEspelhoMemoria(), unidades: () => ['sumare'], agora: () => new Date(r.t), porRodada: 3, log: (m) => logs.push(m) });
    await e.rodada();
    expect(e.leituras).toBe(3);
    expect(t.uso().hoje.fundo).toBeGreaterThanOrEqual(3); // tudo como segundo plano
    expect(t.uso().hoje.gente).toBe(0);

    limite = true;
    await e.rodada();
    expect(t.limitado()).toBe(true);
    const n = f.chamadas.length;
    await e.rodada();
    await e.rodada();
    expect(f.chamadas.length).toBe(n); // disjuntor ligado: o espelho nem tenta
    expect(e.pausas).toBeGreaterThanOrEqual(2);
    expect(logs.filter((l) => /em pausa/.test(l))).toHaveLength(1);
  });

  it('espelho: com o Trinks no limite, a aba Agenda ainda vê a lista de marcados guardada (mesmo velha)', async () => {
    const r = relogio();
    let limite = false;
    const f = fetchFalso({
      'GET /v1/servicos': () => pagina(SERVICOS),
      'GET /v1/agendamentos': () => (limite ? COTA : pagina([{ id: 31, dataHoraInicio: '2026-11-26T15:00:00', duracaoEmMinutos: 60 }])),
      'GET /v1/profissionais': () => pagina([]),
    });
    const t = new ClienteTrinks({ apiKey: 'k', fetchFn: f.fn, agora: r.agora, dormir: r.dormir, intervaloMs: 0 });
    const e = new EspelhoAgenda({ empresaId: 'imperio', fonte: roteadorDe(t), armazem: new ArmazemEspelhoMemoria(), unidades: () => ['sumare'], agora: () => new Date(r.t), porRodada: 20 });
    await e.rodada();
    r.t += 30 * MIN;
    expect(e.marcadosDe('sumare', '2026-11-26', '2026-11-26')).toBeNull(); // velha e o Trinks responde: vai ao Trinks
    limite = true;
    await t.listarAgendamentosDoPeriodo('240643', '2026-11-26', '2026-11-26').catch(() => undefined);
    expect(e.marcadosDe('sumare', '2026-11-26', '2026-11-26')?.agendamentos).toHaveLength(1);
  });

  it('importação: no limite não tenta de novo, espera sem gastar e continua de onde parou', async () => {
    const r = relogio();
    let limite = false;
    const f = fetchFalso({
      'GET /v1/clientes': (url) =>
        limite ? COTA : { corpo: { page: Number(url.searchParams.get('Page')), totalPages: 3, data: [{ id: Number(url.searchParams.get('Page')), nome: 'Cliente Teste', telefones: [{ ddi: '55', ddd: '71', telefone: '988124471' }] }] } },
      'GET /v1/agendamentos': () => pagina([]),
    });
    const t = new ClienteTrinks({ apiKey: 'k', fetchFn: f.fn, agora: r.agora, dormir: r.dormir, intervaloMs: 0 });
    const armazem = new ArmazemImportacaoTrinksMemoria(new ContatosMemoria());
    let paginas = 0;
    const imp = new ImportadorTrinks({
      empresaId: 'imperio',
      armazem,
      trinks: {
        listarClientesPagina: async (est, p, filtro) => {
          if (++paginas === 2) limite = true; // a 2ª página bate no limite
          return t.listarClientesPagina(est, p, filtro);
        },
        listarAgendamentosPagina: (est, de, ate, p) => t.listarAgendamentosPagina(est, de, ate, p),
      },
      unidades: () => [{ unidade: 'sumare', nome: 'Sumaré', estabelecimento: '240643' }],
      agora: () => new Date(r.t),
      dormir: r.dormir,
    });
    await imp.importar('Bruno');
    await imp.ocioso();
    let st = await imp.estado();
    expect(st.situacao).toBe('rodando'); // não é erro: espera e continua sozinha
    expect(st.resumo?.aviso).toMatch(/Esperando o Trinks liberar/);
    expect(st.progresso?.pagina).toBe(2);
    expect(f.chamadas.filter((c) => c.url.pathname === '/v1/clientes')).toHaveLength(2); // sem novas tentativas
    expect(t.uso().hoje.fundo).toBe(2);

    // Verificar (a cada 15 min) com o disjuntor ainda ligado: nenhuma chamada.
    await imp.verificar();
    await imp.ocioso();
    expect(f.chamadas.filter((c) => c.url.pathname === '/v1/clientes')).toHaveLength(2);

    // Liberou: continua da página 2.
    limite = false;
    r.t = t.estadoLimite().ate!.getTime() + 1;
    await imp.verificar();
    await imp.ocioso();
    st = await imp.estado();
    expect(st.situacao).toBe('pronta');
    expect(st.resumo?.aviso).toBeNull();
    expect(st.resumo?.lidos).toBe(3);
  });
});

describe('API: Trinks no limite chega à tela com 429 e mensagem clara', () => {
  function montar(t: ClienteTrinks) {
    const canal: CanalWhatsApp = { tipo: 'evolution', lerWebhook: () => [], enviarTexto: async () => ({ idExterno: 'x' }) };
    const repo = new RepositorioMemoria();
    const sintonia = new Sintonia({ empresaId: 'imperio', repo, numeros: [{ canalId: 'imperio-norte', unidade: 'norte', canal }], agente: { executar: async () => ({ texto: 'Oi!', acoes: [], recusou: false }) } });
    return criarServidor({ sintonia, repo, agenda: t });
  }

  it('GET /api/agenda/servicos: 429 com a mensagem, até quando e Retry-After; /api/agenda/limite mostra o estado', async () => {
    const f = fetchFalso({ 'GET /v1/servicos': () => COTA });
    const t = new ClienteTrinks({ apiKey: 'k', fetchFn: f.fn, intervaloMs: 0 });
    const app = montar(t);
    const r = await app.inject({ method: 'GET', url: '/api/agenda/servicos?unidade=norte' });
    expect(r.statusCode).toBe(429);
    expect(r.json()).toMatchObject({ codigo: 'agenda_no_limite', motivo: 'mes' });
    expect(r.json().erro).toMatch(/cota de consultas da chave do Trinks acabou/);
    expect(r.json().ate).toBeTruthy();
    expect(Number(r.headers['retry-after'])).toBeGreaterThan(0);
    const l = await app.inject({ method: 'GET', url: '/api/agenda/limite?unidade=norte' });
    expect(l.statusCode).toBe(200);
    expect(l.json().unidades[0]).toMatchObject({ unidade: 'norte', sistema: 'trinks', noLimite: true, motivo: 'mes' });
    expect(l.json().unidades[0].uso).toMatchObject({ cotaMes: 5000 });
    await app.close();
  });

  it('lista guardada (Trinks no limite) vem com o cabeçalho x-agenda-desatualizada', async () => {
    const r0 = relogio(Date.now());
    let resposta: Resposta = pagina(SERVICOS);
    const f = fetchFalso({ 'GET /v1/servicos': () => resposta });
    const t = new ClienteTrinks({ apiKey: 'k', fetchFn: f.fn, intervaloMs: 0, agora: r0.agora });
    const guarda = new GuardaAgendaMemoria('imperio');
    await t.usarGuarda(guarda);
    const app = montar(t);
    expect((await app.inject({ method: 'GET', url: '/api/agenda/servicos?unidade=norte' })).headers['x-agenda-desatualizada']).toBeUndefined();
    r0.t += 7 * HORA;
    resposta = COTA;
    const r = await app.inject({ method: 'GET', url: '/api/agenda/servicos?unidade=norte' });
    expect(r.statusCode).toBe(200);
    expect(r.json()).toHaveLength(1);
    expect(r.headers['x-agenda-desatualizada']).toBeTruthy();
    await app.close();
  });
});

describe.runIf(temPostgres)('guarda da agenda no Postgres', () => {
  it('lista, descanso e uso por dia, por empresa', async () => {
    const pool = await poolDeTeste();
    await pool.query('delete from sintonia.agenda_cache; delete from sintonia.agenda_api_limite; delete from sintonia.agenda_api_uso');
    const g = new GuardaAgendaPostgres(pool, 'imperio');
    const outra = new GuardaAgendaPostgres(pool, 'outra');
    const em = new Date('2026-11-26T14:00:00Z');
    await g.gravarLista('trinks', '240643', 'servicos', SERVICOS, em);
    await g.gravarLista('trinks', '240643', 'servicos', [...SERVICOS, { id: 6 }], em);
    expect((await g.lerLista('trinks', '240643', 'servicos'))).toMatchObject({ itens: [{ id: 5 }, { id: 6 }], atualizadoEm: em });
    expect(await outra.lerLista('trinks', '240643', 'servicos')).toBeNull();
    expect(await g.lerLista('trinks', '240643', 'profissionais')).toBeNull();

    await g.gravarLimite('trinks', { limiteAte: em, passo: 2, motivo: 'mes' });
    expect(await g.lerLimite('trinks')).toEqual({ limiteAte: em, passo: 2, motivo: 'mes' });
    await g.gravarLimite('trinks', { limiteAte: null, passo: 0, motivo: null });
    expect(await g.lerLimite('trinks')).toEqual({ limiteAte: null, passo: 0, motivo: null });

    await g.somarUso('trinks', '2026-11-26', 'gente');
    await g.somarUso('trinks', '2026-11-26', 'gente');
    await g.somarUso('trinks', '2026-11-26', 'fundo');
    await g.somarUso('trinks', '2026-11-27', 'limitadas');
    expect(await g.uso('trinks', '2026-11-01')).toEqual([
      { dia: '2026-11-26', gente: 2, fundo: 1, limitadas: 0 },
      { dia: '2026-11-27', gente: 0, fundo: 0, limitadas: 1 },
    ]);
    expect(await outra.uso('trinks', '2026-11-01')).toEqual([]);

    // O cliente do Trinks lê o uso do mês ao ligar o banco.
    const t = new ClienteTrinks({ apiKey: 'k', fetchFn: fetchFalso({}).fn, agora: () => bahia(2026, 11, 27, 10, 0).getTime() });
    await t.usarGuarda(g);
    expect(t.uso()).toMatchObject({ hoje: { gente: 0, fundo: 0, limitadas: 1 }, mes: { gente: 2, fundo: 1, limitadas: 1 } });
  });
});
