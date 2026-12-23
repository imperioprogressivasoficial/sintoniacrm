import { afterEach, describe, expect, it } from 'vitest';
import { agendar, horariosLivres } from '../src/agenda/agendar.js';
import { ClienteTrinks } from '../src/agenda/trinks.js';
import { AgendasDasUnidades, TEXTO_FALTA_SISTEMA } from '../src/agenda/unidades-agenda.js';
import { ArmazemMemoria, ArmazemPostgres, campoCanonico, Conexoes, type ArmazemConexoes } from '../src/conexoes/conexoes.js';
import { Cofre } from '../src/conexoes/cofre.js';
import type { Conversa } from '../src/domain.js';
import { criarServidor } from '../src/server.js';
import { definirAgendaDasUnidades, reiniciarUnidades, unidadeDe, unidadesComAgenda } from '../src/unidades.js';
import { bahia } from '../src/util/tempo.js';
import { poolDeTeste, temPostgres } from './repos.js';

/**
 * conexoes-unidade: Conexões › Agenda e API oficial por unidade do cadastro (mapa por unidade, chave = id).
 * Unidade nova (Feira de Santana) liga o próprio Trinks; Norte e Sumaré seguem lendo os campos antigos.
 */

const cofre = new Cofre('s');
const semEspera = { agora: () => 1_000_000, dormir: async () => {} };
const quinta = (h: number) => bahia(2026, 11, 5, h, 0);

function trinksFalso() {
  const chamadas: Array<{ url: URL; init: RequestInit }> = [];
  const rotas: Record<string, unknown> = {
    'GET /v1/servicos': { page: 1, totalPages: 1, data: [{ id: 1, nome: 'Progressiva', duracaoEmMinutos: 180, preco: 320, valorPromocional: 290 }] },
    'GET /v1/profissionais': { page: 1, totalPages: 1, data: [{ id: 7, nome: 'Jéssica Santos', apelido: 'Jéssica' }] },
    'GET /v1/agendamentos/profissionais/': { page: 1, totalPages: 1, data: [{ id: 7, nome: 'Jéssica', horariosVagos: ['14:00', '16:30'] }] },
    'POST /v1/agendamentos': { id: 999 },
  };
  const fn = (async (entrada: URL | string, init: RequestInit = {}) => {
    const url = new URL(String(entrada));
    chamadas.push({ url, init });
    const rota = Object.entries(rotas).find(([k]) => `${init.method ?? 'GET'} ${url.pathname}`.startsWith(k));
    return rota ? new Response(JSON.stringify(rota[1]), { status: 200 }) : new Response('não encontrado', { status: 404 });
  }) as typeof fetch;
  return { fn, chamadas };
}

async function conexoesCom(valores: Record<string, string>, armazem: ArmazemConexoes = new ArmazemMemoria()) {
  const c = new Conexoes(armazem, cofre);
  await c.carregar();
  if (Object.keys(valores).length) await c.salvar(valores, 'teste');
  return c;
}

/** Liga a agenda das unidades às Conexões, como o index faz ao subir. */
function ligar(r: AgendasDasUnidades) {
  definirAgendaDasUnidades((id) => {
    const a = r.config(id);
    return { trinksEstabelecimentoId: a.escolha === 'trinks' ? a.local : null, agendaAberta: a.escolha !== 'nenhum' };
  });
}

afterEach(() => reiniciarUnidades());

describe('unidade nova com agenda (Feira de Santana)', () => {
  it('com o Trinks escolhido e o estabelecimento preenchido, aparece pronta e agenda no estabelecimento dela', async () => {
    const f = trinksFalso();
    const c = await conexoesCom({ trinksApiKey: 'k', agendaSistema__feira: 'trinks', trinksEstabelecimento__feira: '555' });
    const r = new AgendasDasUnidades({ ler: (k) => c.get(k as never), trinks: new ClienteTrinks({ apiKey: 'k', fetchFn: f.fn, ...semEspera }) });
    ligar(r);

    expect(r.configs().map((x) => x.unidade)).toEqual(['norte', 'sumare', 'feira']);
    expect(r.config('feira')).toMatchObject({ escolha: 'trinks', escolhida: true, local: '555', falta: [], conectada: true, pronta: true });
    expect(c.daUnidade('feira')).toEqual({ agendaSistema: 'trinks', trinksEstabelecimento: '555', metaVerifyToken: expect.stringMatching(/^sintonia-/) });
    // O resto do sistema (IA, espelho, etapas "Agendado") vê a unidade como agenda aberta.
    expect(unidadeDe('feira')).toMatchObject({ agendaAberta: true, trinksEstabelecimentoId: '555' });
    expect(unidadesComAgenda()).toContain('feira');

    const conversa = { id: 'c1', telefone: '5575988124471', unidade: 'feira', trinksClienteId: 55 } as unknown as Conversa;
    const pedido = { unidade: 'feira', servicoId: 1, profissionalId: 7, data: '2026-11-05', hora: '14:00', nomeCliente: 'Marina Souza', origem: 'teste' };
    expect(await horariosLivres(r, 'feira', '2026-11-05', 1, undefined, quinta(10))).toEqual([{ profissionalId: 7, profissional: 'Jéssica', horarios: ['14:00', '16:30'] }]);
    const ok = await agendar(r, conversa, pedido, quinta(10));
    expect(ok).toMatchObject({ agendamento: { trinksId: 999, profissional: 'Jéssica' } });
    const post = f.chamadas.find((x) => x.init.method === 'POST')!;
    expect((post.init.headers as Record<string, string>).estabelecimentoId).toBe('555');
  });

  it('sem sistema escolhido mostra "Agenda pronta — falta escolher o sistema"; escolhendo "Nenhum", fica "Sem agenda"', async () => {
    const c = await conexoesCom({ trinksApiKey: 'k' });
    const agendas = new AgendasDasUnidades({ ler: (k) => c.get(k as never), trinks: new ClienteTrinks({ apiKey: 'k' }) });
    const app = criarServidor({ sintonia: {} as never, repo: {} as never, conexoes: { conexoes: c, agendas, testarIA: async () => {}, testarTrinks: async () => ({ resumo: '' }) } });

    const feira = async () => (await app.inject({ url: '/api/conexoes/agenda' })).json().unidades.find((u: { unidade: string }) => u.unidade === 'feira');
    expect(await feira()).toMatchObject({ sistema: 'nenhum', escolhida: false, situacao: TEXTO_FALTA_SISTEMA, campos: { sistema: 'agendaSistema__feira', trinksEstabelecimento: 'trinksEstabelecimento__feira' } });
    expect(TEXTO_FALTA_SISTEMA).toBe('Agenda pronta — falta escolher o sistema');
    expect((await app.inject({ method: 'POST', url: '/api/conexoes/agenda/feira/testar' })).json()).toEqual({ ok: false, erro: 'Feira de Santana está sem sistema de agenda.' });
    expect(() => agendas.paraUnidade('feira')).toThrow(/não usa sistema de agenda/);

    expect((await app.inject({ method: 'PUT', url: '/api/conexoes', payload: { agendaSistema__feira: 'nenhum' } })).statusCode).toBe(200);
    expect(await feira()).toMatchObject({ sistema: 'nenhum', escolhida: true, situacao: 'Sem agenda' });

    // Pela tela: escolhe o Trinks e preenche o estabelecimento da Feira.
    const salvo = await app.inject({ method: 'PUT', url: '/api/conexoes', payload: { agendaSistema__feira: 'trinks', trinksEstabelecimento__feira: '777' } });
    expect(salvo.json().campos.trinksEstabelecimento__feira).toEqual({ definido: true, valor: '777' });
    expect(salvo.json().camposUnidade.feira.agendaSistema).toBe('agendaSistema__feira');
    expect(await feira()).toMatchObject({ sistema: 'trinks', pronta: true, situacao: 'Trinks conectado', local: '777' });
    expect((await app.inject({ method: 'PUT', url: '/api/conexoes', payload: { trinksEstabelecimento__feira: 'abc' } })).statusCode).toBe(400);
  });

  it('a API oficial (Meta) de uma unidade nova vale para ela', async () => {
    const c = await conexoesCom({ metaPhoneNumberId__feira: '5566', metaToken__feira: 'TF', metaWabaId__feira: '8899', canal__feira: 'meta' });
    expect(c.canalDaUnidade('feira')).toBe('meta');
    expect(c.contaMeta('feira')).toMatchObject({ unidade: 'feira', phoneNumberId: '5566', token: 'TF', wabaId: '8899' });
    expect(c.contaMeta('norte')).toBeUndefined();
    expect(c.porUnidade().feira).toMatchObject({ canal: 'meta', metaPhoneNumberId: '5566', metaToken: 'TF' });
  });
});

describe('Norte e Sumaré: os valores antigos continuam valendo', () => {
  /** O que já está no banco hoje, com os nomes antigos (cifrados, como a tela grava). */
  function bancoAntigo() {
    const a = new ArmazemMemoria();
    const antigos: Record<string, string> = {
      trinksApiKey: 'chave-trinks',
      agendaSistemaNorte: 'trinks',
      trinksEstabelecimentoNorte: '111',
      agendaSistemaSumare: 'avec',
      avecTokenSumare: 'tok-sumare',
      avecUnidadeSumare: '77',
      avecUrl: 'https://api.exemplo-avec.test',
      metaPhoneNumberIdNorte: '1122',
      metaTokenNorte: 'TN',
      canalNorte: 'meta',
    };
    for (const [k, v] of Object.entries(antigos)) a.dados.set(k, cofre.cifrar(v));
    return a;
  }

  it('lê os campos antigos no mapa por unidade, sem ninguém refazer nada', async () => {
    const c = await conexoesCom({}, bancoAntigo());
    const r = new AgendasDasUnidades({ ler: (k) => c.get(k as never), trinks: new ClienteTrinks({ apiKey: 'k' }) });
    expect(r.config('norte')).toMatchObject({ escolha: 'trinks', local: '111', pronta: true, escolhida: true });
    expect(r.config('sumare')).toMatchObject({ escolha: 'avec', local: '77', conectada: true });
    expect(c.daUnidade('norte')).toMatchObject({ agendaSistema: 'trinks', trinksEstabelecimento: '111', canal: 'meta', metaPhoneNumberId: '1122', metaToken: 'TN' });
    expect(c.daUnidade('sumare')).toMatchObject({ agendaSistema: 'avec', avecToken: 'tok-sumare', avecUnidade: '77' });
    expect(Object.keys(c.porUnidade())).toEqual(['norte', 'sumare', 'feira']);
    expect(c.contaMeta('norte')).toMatchObject({ phoneNumberId: '1122', token: 'TN' });
    // A tela continua recebendo o nome antigo (e o segredo só com o final).
    const resumo = c.resumo();
    expect(resumo.camposUnidade.norte!.agendaSistema).toBe('agendaSistemaNorte');
    expect(resumo.campos.avecTokenSumare).toEqual({ definido: true, final: 'mare' });
  });

  it('sem nada salvo, Norte e Sumaré seguem no Trinks com o estabelecimento de antes', async () => {
    const c = await conexoesCom({ trinksApiKey: 'k' });
    const r = new AgendasDasUnidades({ ler: (k) => c.get(k as never), trinks: new ClienteTrinks({ apiKey: 'k' }) });
    expect(r.config('norte')).toMatchObject({ escolha: 'trinks', local: '240643', pronta: true, escolhida: false });
    expect(r.config('sumare')).toMatchObject({ escolha: 'trinks', local: '222074', pronta: true, escolhida: false });
  });

  it('"agendaSistema__norte" é o mesmo campo que "agendaSistemaNorte": grava no nome antigo e apaga a outra grafia', async () => {
    expect(campoCanonico('agendaSistema__norte')).toBe('agendaSistemaNorte');
    expect(campoCanonico('agendaSistema__feira')).toBe('agendaSistema__feira');
    expect(campoCanonico('trinksApiKey')).toBe('trinksApiKey');
    const a = bancoAntigo();
    a.dados.set('trinksEstabelecimento__norte', cofre.cifrar('999')); // grafia nova esquecida no banco: o nome antigo vale
    const c = await conexoesCom({}, a);
    expect(c.daUnidade('norte').trinksEstabelecimento).toBe('111');
    await c.salvar({ agendaSistema__norte: 'appbarber', trinksEstabelecimento__norte: '222' }, 'teste');
    expect(c.get('agendaSistemaNorte')).toBe('appbarber');
    expect(cofre.decifrar(a.dados.get('agendaSistemaNorte')!)).toBe('appbarber');
    expect(a.dados.has('agendaSistema__norte')).toBe(false);
    expect(a.dados.has('trinksEstabelecimento__norte')).toBe(false);
    expect(c.daUnidade('norte').trinksEstabelecimento).toBe('222');
  });

  it('só a grafia nova no banco também é lida (fallback)', async () => {
    const a = new ArmazemMemoria();
    a.dados.set('agendaSistema__sumare', cofre.cifrar('nenhum'));
    const c = await conexoesCom({}, a);
    expect(c.get('agendaSistemaSumare')).toBe('nenhum');
    expect(c.daUnidade('sumare').agendaSistema).toBe('nenhum');
  });
});

describe.skipIf(!temPostgres)('Postgres: campos antigos no banco', () => {
  it('Norte e Sumaré gravados com o nome antigo (com e sem cifra) e a Feira com o nome novo', async () => {
    const pool = await poolDeTeste();
    await pool.query(`insert into sintonia.conexoes (chave, valor) values ($1, $2), ($3, $4), ($5, $6), ($7, $8)`, [
      'agendaSistemaNorte', cofre.cifrar('trinks'),
      'trinksEstabelecimentoSumare', '222074', // formato antigo, sem cifra
      'agendaSistema__feira', cofre.cifrar('trinks'),
      'trinksEstabelecimento__feira', cofre.cifrar('555'),
    ]);
    const c = await conexoesCom({ trinksApiKey: 'k' }, new ArmazemPostgres(pool));
    const r = new AgendasDasUnidades({ ler: (k) => c.get(k as never), trinks: new ClienteTrinks({ apiKey: 'k' }) });
    expect(r.configs().map((x) => [x.unidade, x.escolha, x.local, x.pronta])).toEqual([
      ['norte', 'trinks', '240643', true],
      ['sumare', 'trinks', '222074', true],
      ['feira', 'trinks', '555', true],
    ]);
    // o valor sem cifra foi regravado cifrado, no mesmo nome
    const { rows } = await pool.query<{ valor: string }>(`select valor from sintonia.conexoes where chave = 'trinksEstabelecimentoSumare'`);
    expect(rows[0]!.valor.startsWith('v1.')).toBe(true);
  });
});
