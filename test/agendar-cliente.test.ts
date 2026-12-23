import { randomUUID } from 'node:crypto';
import { afterEach, describe, expect, it } from 'vitest';
import {
  BaseClientesAgendaMemoria,
  BaseClientesAgendaPostgres,
  buscarClienteAgenda,
  compararNome,
  definirBaseClientesAgenda,
  esquecerNaoAchou,
  lerTermo,
  mascararTelefone,
  variantesTelefone,
} from '../src/agenda/cliente-agenda.js';
import { ErroLimiteAgenda } from '../src/agenda/fila-http.js';
import type { ClienteAgenda } from '../src/agenda/sistema.js';
import { ErroTrinks } from '../src/agenda/trinks.js';
import { conhecerCliente, esquecerCliente } from '../src/ai/cliente-conhecida.js';
import type { Agenda } from '../src/ai/ferramentas.js';
import { Sintonia } from '../src/app/sintonia.js';
import type { CanalWhatsApp } from '../src/channels/tipos.js';
import { criarServidor } from '../src/server.js';
import { RepositorioMemoria } from '../src/store/repositorio.js';
import { bahia } from '../src/util/tempo.js';
import { poolDeTeste, temPostgres } from './repos.js';

/**
 * agendar-cliente (dono 01/12): no "Para quem é?" do Agendar, a Sintonia procura sozinha a cliente pelo telefone e pelo
 * nome — base local primeiro (a cota do Trinks é de 5.000/mês), o Trinks só se precisar — e mostra se é ela.
 * Nenhum teste chama o Trinks de verdade: o sistema de agenda é um falso que conta as consultas.
 */

const quinta = (h: number, m = 0) => bahia(2026, 11, 5, h, m);
const TEL = '5571988124471';

afterEach(() => {
  definirBaseClientesAgenda(null);
  esquecerNaoAchou();
  esquecerCliente();
});

/** Sistema de agenda falso: clientes cadastradas, conta consultas e cadastros; pode estar "no limite". */
class AgendaFalsa {
  clientes: ClienteAgenda[] = [];
  idsInvalidos = new Set<number>();
  consultas = { telefone: 0, nome: 0 };
  criadas: Array<{ nome: string; telefone: string }> = [];
  agendados: Array<Record<string, unknown>> = [];
  limite = false;
  erroLimite = false;
  proximoId = 500;
  limitado() {
    return this.limite;
  }
  readonly api: Agenda & { limitado(): boolean } = {
    limitado: () => this.limite,
    listarServicos: async () => [{ id: 1, nome: 'Progressiva Império', duracaoEmMinutos: 180, preco: 320, valorPromocional: 290, visivelParaCliente: true }],
    listarProfissionais: async () => [{ id: 7, nome: 'Jéssica Santos', apelido: 'Jéssica', possuiAgenda: true }],
    horariosVagos: async () => [{ id: 7, nome: 'Jéssica', horariosVagos: ['09:00', '14:00', '16:30'] }],
    buscarClientePorTelefone: async (_l, tel) => {
      this.consultas.telefone++;
      if (this.erroLimite) throw new ErroLimiteAgenda('A cota acabou', null, 'mes');
      const alvo = variantesTelefone(tel)[0];
      return this.clientes.find((c) => (c.telefones ?? []).some((t) => variantesTelefone(`${t.ddi ?? ''}${t.ddd ?? ''}${t.telefone ?? ''}`)[0] === alvo)) ?? null;
    },
    buscarClientesPorNome: async (_l, nome) => {
      this.consultas.nome++;
      if (this.erroLimite) throw new ErroTrinks(429, 'Limit Exceeded');
      const n = nome.toLowerCase();
      return this.clientes.filter((c) => (c.nome ?? '').toLowerCase().includes(n.split(' ')[0]!));
    },
    criarCliente: async (_l, nome, telefone) => {
      this.criadas.push({ nome, telefone });
      const id = this.proximoId++;
      this.clientes.push({ id, nome, telefones: [{ ddi: '55', ddd: telefone.slice(2, 4), telefone: telefone.slice(4) }] });
      return id;
    },
    criarAgendamento: async (_l, dados) => {
      if (this.idsInvalidos.has(dados.clienteId)) throw new ErroTrinks(400, '{"Errors":[{"PropertyName":"ClienteEstabelecimentoId","ErrorMessage":"Não encontrado."}]}');
      this.agendados.push(dados);
      return 999;
    },
    listarAgendamentosDoCliente: async () => [],
  };
}

const conversaFalsa = (o: Partial<{ id: string; telefone: string; nome: string; trinksClienteId: number }> = {}) => ({
  id: o.id ?? 'c1',
  empresaId: 'imperio',
  unidade: 'norte',
  telefone: o.telefone ?? TEL,
  nome: o.nome ?? 'Esther Souza',
  ...(o.trinksClienteId ? { trinksClienteId: o.trinksClienteId } : {}),
});

describe('agendar-cliente: regras', () => {
  it('telefone: com ou sem 55, com ou sem o 9º dígito, com máscara, sem DDD (usa o da conversa)', () => {
    const esperado = ['5571988124471', '557188124471'];
    expect(variantesTelefone('71988124471')).toEqual(esperado);
    expect(variantesTelefone('5571988124471')).toEqual(esperado);
    expect(variantesTelefone('+55 (71) 8812-4471')).toEqual(esperado); // sem o 9
    expect(variantesTelefone('557188124471')).toEqual(esperado);
    expect(variantesTelefone('98812-4471', '71')).toEqual(esperado);
    expect(variantesTelefone('98812-4471')).toEqual([]); // sem DDD e sem padrão
    expect(variantesTelefone('(71) 3333-4444')).toEqual(['557133334444']); // fixo
    expect(variantesTelefone('abc')).toEqual([]);
  });
  it('lê o que foi digitado: telefone ou nome', () => {
    expect(lerTermo('(71) 98812-4471')).toEqual({ telefone: '5571988124471' });
    expect(lerTermo('8812-4471', '71')).toEqual({ telefone: '5571988124471' });
    expect(lerTermo('Esther  Souza')).toEqual({ nome: 'Esther Souza' });
    expect(lerTermo('Es')).toBeNull();
  });
  it('nome igual, parecido ou nada; telefone mascarado', () => {
    expect(compararNome('Esther Souza Lima', 'esther souza')).toBe('igual');
    expect(compararNome('Ésther Souza', 'Esther Souza')).toBe('igual');
    expect(compararNome('Esther Lima', 'Esther')).toBe('parecido');
    expect(compararNome('Esther Lima', 'Esther Souza')).toBe('parecido');
    expect(compararNome('Marina Lima', 'Esther Souza')).toBeNull();
    expect(mascararTelefone('5571988124471')).toBe('(71) 9••••-4471');
    expect(mascararTelefone('557133334444')).toBe('(71) ••••-4444');
    expect(mascararTelefone(null)).toBeNull();
  });
});

describe('agendar-cliente: busca', () => {
  const montar = () => {
    const ag = new AgendaFalsa();
    const base = new BaseClientesAgendaMemoria();
    const buscar = (o: Partial<Parameters<typeof buscarClienteAgenda>[1]> = {}) =>
      buscarClienteAgenda({ fonte: ag.api, base }, { empresaId: 'imperio', unidade: 'norte', conversa: conversaFalsa(), ...o });
    return { ag, base, buscar };
  };

  it('base local primeiro: achou pelo telefone, não gasta consulta no Trinks e já escolhe', async () => {
    const { ag, base, buscar } = montar();
    base.semear('imperio', 'norte', 'trinks', { id: 10, nome: 'Esther Souza', telefone: TEL, visitas: 4, ultimaVisita: '2026-10-20' });
    const r = await buscar();
    expect(ag.consultas).toEqual({ telefone: 0, nome: 0 });
    expect(r).toMatchObject({ situacao: 'encontrada', escolhidaId: 10, conferido: true, aviso: null, sistemaNome: 'Trinks' });
    expect(r.candidatas[0]).toMatchObject({ id: 10, nome: 'Esther Souza', telefone: '(71) 9••••-4471', motivos: ['mesmo_telefone', 'nome_igual'], forte: true, visitas: 4, ultimaVisita: '2026-10-20', de: 'base' });
  });

  it('telefone exato no Trinks escolhe sozinho e fica guardado (a 2ª busca não consulta de novo)', async () => {
    const { ag, buscar } = montar();
    ag.clientes.push({ id: 33, nome: 'Esther S.', telefones: [{ ddi: '55', ddd: '71', telefone: '8812-4471' }] });
    const r = await buscar();
    expect(r).toMatchObject({ situacao: 'encontrada', escolhidaId: 33, conferido: true });
    expect(r.candidatas[0]).toMatchObject({ id: 33, de: 'sistema', motivos: ['mesmo_telefone'] });
    expect(ag.consultas.telefone).toBe(1);
    const de2 = await buscar();
    expect(de2).toMatchObject({ situacao: 'encontrada', escolhidaId: 33 });
    expect(de2.candidatas[0]!.de).toBe('base');
    expect(ag.consultas.telefone).toBe(1);
  });

  it('dono 01/12 (assertivo): sozinha, a busca é só pelo telefone; nome igual com outro telefone só aparece se a pessoa buscar o nome', async () => {
    const { ag, base, buscar } = montar();
    base.semear('imperio', 'norte', 'trinks', { id: 20, nome: 'Esther Souza', telefone: '5571999990000' });
    const r = await buscar();
    expect(r).toMatchObject({ situacao: 'nova', escolhidaId: null, candidatas: [] });
    expect(ag.consultas).toEqual({ telefone: 1, nome: 0 }); // conferiu só o telefone no Trinks (não achou)
    const manual = await buscar({ termo: 'Esther Souza' });
    expect(manual.escolhidaId).toBeNull();
    expect(manual.candidatas[0]).toMatchObject({ id: 20, motivos: ['nome_igual'], forte: false });
  });

  it('mesmo telefone com nomes diferentes (mãe e filha): lista para escolher; só pré-escolhe a que bate o nome', async () => {
    const { base, buscar } = montar();
    base.semear('imperio', 'norte', 'trinks', { id: 1, nome: 'Maria Souza', telefone: TEL });
    base.semear('imperio', 'norte', 'trinks', { id: 2, nome: 'Julia Souza', telefone: TEL });
    const semNome = await buscar({ conversa: conversaFalsa({ nome: 'Ju' }) });
    expect(semNome).toMatchObject({ situacao: 'varias', escolhidaId: null });
    expect(semNome.candidatas.map((c) => c.id).sort()).toEqual([1, 2]);
    const comNome = await buscar({ conversa: conversaFalsa({ nome: 'Julia Souza' }) });
    expect(comNome).toMatchObject({ situacao: 'varias', escolhidaId: 2 });
    expect(comNome.candidatas[0]!.id).toBe(2);
  });

  it('nada encontrado: "cliente nova" (conferido no Trinks), sem criar cadastro na busca', async () => {
    const { ag, buscar } = montar();
    const r = await buscar();
    expect(r).toMatchObject({ situacao: 'nova', escolhidaId: null, candidatas: [], conferido: true, aviso: null });
    expect(ag.consultas).toEqual({ telefone: 1, nome: 0 }); // dono 01/12: sozinha, só pelo telefone
    expect(ag.criadas).toEqual([]);
  });

  it('sem cota no Trinks: avisa claramente e não diz que é nova', async () => {
    const { ag, buscar } = montar();
    ag.limite = true; // disjuntor ligado: nem chama
    const r = await buscar();
    expect(r).toMatchObject({ situacao: 'nao_conferida', conferido: false, aviso: 'Não deu para conferir no Trinks agora (limite de consultas). Confira antes de criar cadastro novo.' });
    expect(ag.consultas).toEqual({ telefone: 0, nome: 0 });
    ag.limite = false;
    ag.erroLimite = true; // o Trinks respondeu "limite excedido"
    const r2 = await buscar();
    expect(r2.aviso).toBe('Não deu para conferir no Trinks agora (limite de consultas). Confira antes de criar cadastro novo.');
    expect(r2.situacao).toBe('nao_conferida');
  });

  it('com a base achando, nem o limite atrapalha; enquanto digita (api=0) só olha a base', async () => {
    const { ag, base, buscar } = montar();
    ag.limite = true;
    base.semear('imperio', 'norte', 'trinks', { id: 10, nome: 'Esther Souza', telefone: TEL });
    expect(await buscar()).toMatchObject({ situacao: 'encontrada', escolhidaId: 10, aviso: null });
    ag.limite = false;
    const digitando = await buscar({ outra: true, termo: 'Fernanda', api: false });
    expect(digitando).toMatchObject({ situacao: 'nao_conferida', aviso: null, conferido: false });
    expect(ag.consultas).toEqual({ telefone: 0, nome: 0 });
  });

  it('busca manual por telefone (sem 55, sem o 9) e por nome, para outra pessoa', async () => {
    const { ag, base, buscar } = montar();
    base.semear('imperio', 'norte', 'trinks', { id: 40, nome: 'Fernanda Lima', telefone: '5571999112233' });
    const porTel = await buscar({ outra: true, termo: '(71) 9911-2233' });
    expect(porTel).toMatchObject({ situacao: 'encontrada', escolhidaId: 40, busca: { telefone: '5571999112233', nome: null } });
    const porNome = await buscar({ outra: true, termo: 'fernanda' });
    expect(porNome).toMatchObject({ situacao: 'varias', escolhidaId: null });
    expect(porNome.candidatas[0]).toMatchObject({ id: 40, motivos: ['nome_parecido'] });
    expect(ag.consultas).toEqual({ telefone: 0, nome: 0 });
    // Outra pessoa nunca usa o telefone da conversa.
    base.semear('imperio', 'norte', 'trinks', { id: 10, nome: 'Esther Souza', telefone: TEL });
    expect((await buscar({ outra: true })).situacao).toBe('vazia');
  });

  it('Avec sem busca de clientes ligada: avisa para conferir', async () => {
    const { base } = montar();
    const { AgendaAvec } = await import('../src/agenda/avec.js');
    const avec = new AgendaAvec({ token: 'x' } as never);
    const fonte = { paraUnidade: () => ({ sistema: avec, tipo: 'avec' as const, local: '1' }) };
    const r = await buscarClienteAgenda({ fonte, base }, { empresaId: 'imperio', unidade: 'norte', conversa: conversaFalsa() });
    expect(r.situacao).toBe('nao_conferida');
    expect(r.aviso).toContain('na Avec');
  });
});

describe('agendar-cliente: agendar pela ficha', () => {
  function montar() {
    const enviados: string[] = [];
    const canal: CanalWhatsApp = {
      tipo: 'evolution',
      lerWebhook: () => [],
      enviarTexto: async (_c, _t, texto) => {
        enviados.push(texto);
        return { idExterno: `out-${enviados.length}` };
      },
    };
    const ag = new AgendaFalsa();
    const base = new BaseClientesAgendaMemoria();
    definirBaseClientesAgenda(base);
    const repo = new RepositorioMemoria();
    const sintonia = new Sintonia({
      empresaId: 'imperio',
      repo,
      numeros: [{ canalId: 'imperio-norte', unidade: 'norte', canal }],
      agente: { executar: async () => ({ texto: 'Oi!', acoes: [], recusou: false }) },
      agora: () => quinta(10),
    });
    const app = criarServidor({ sintonia, repo, agenda: ag.api, clientesAgenda: base, agora: () => quinta(10) });
    const conversa = async (nome = 'Esther Souza') => {
      await sintonia.receber({ canalId: 'imperio-norte', telefone: TEL, nome, texto: 'Quero marcar', deMim: false, idExterno: `in-${randomUUID()}`, em: quinta(10) });
      return (await repo.listarConversas())[0]!;
    };
    const pedido = (extra: Record<string, unknown>) => ({ unidade: 'norte', servicoId: 1, profissionalId: 7, data: '2026-11-07', hora: '14:00', nomeCliente: 'Esther Souza', atendente: 'Carla', enviarConfirmacao: false, ...extra });
    return { app, ag, base, repo, conversa, pedido };
  }

  it('a rota busca sozinha pelo telefone da conversa e valida os dados', async () => {
    const { app, base, conversa } = montar();
    const c = await conversa();
    base.semear('imperio', 'norte', 'trinks', { id: 10, nome: 'Esther Souza', telefone: TEL });
    const r = await app.inject({ url: `/api/conversas/${c.id}/agenda-cliente?unidade=norte` });
    expect(r.statusCode).toBe(200);
    expect(r.json()).toMatchObject({ situacao: 'encontrada', escolhidaId: 10 });
    expect((await app.inject({ url: `/api/conversas/${c.id}/agenda-cliente?unidade=norte&api=talvez` })).statusCode).toBe(400);
    expect((await app.inject({ url: `/api/conversas/${c.id}/agenda-cliente` })).statusCode).toBe(400);
    expect((await app.inject({ url: '/api/conversas/nao-existe/agenda-cliente?unidade=norte' })).statusCode).toBe(404);
  });

  it('"É ela": agenda no cadastro escolhido, nunca cria outro, e guarda o vínculo (a próxima vez e a IA usam o mesmo)', async () => {
    const { app, ag, base, repo, conversa, pedido } = montar();
    const c = await conversa();
    base.semear('imperio', 'norte', 'trinks', { id: 20, nome: 'Esther Souza', telefone: '5571999990000' }); // mesmo nome, outro telefone
    const r = await app.inject({ method: 'POST', url: `/api/conversas/${c.id}/agendar`, payload: pedido({ cliente: { tipo: 'existente', id: 20 } }) });
    expect(r.statusCode).toBe(200);
    expect(ag.agendados[0]).toMatchObject({ clienteId: 20 });
    expect(ag.criadas).toEqual([]);
    expect(await base.vinculo('imperio', c.id, 'norte', 'trinks')).toEqual({ clienteId: 20, nome: 'Esther Souza' });
    // Próxima abertura: já vem escolhida pelo vínculo, sem consultar o Trinks.
    const antes = ag.consultas.telefone;
    const busca = (await app.inject({ url: `/api/conversas/${c.id}/agenda-cliente?unidade=norte` })).json();
    expect(busca).toMatchObject({ situacao: 'encontrada', escolhidaId: 20 });
    expect(busca.candidatas[0].motivos).toContain('vinculo');
    expect(ag.consultas.telefone).toBe(antes);
    // A IA reconhece o mesmo cadastro.
    const k = await conhecerCliente(ag.api, (await repo.buscarConversa(c.id))!, quinta(10), { forcar: true });
    expect(k).toMatchObject({ conhecida: true, clienteId: 20, por: 'vinculo' });
  });

  it('dono 01/12: a IA reconhece a cliente da casa pela base guardada (em qualquer unidade), sem consultar o Trinks', async () => {
    const { ag, base, repo, conversa } = montar();
    const c = await conversa();
    base.semear('imperio', 'sumare', 'trinks', { id: 33, nome: 'Esther Souza', telefone: TEL }); // cadastro na OUTRA unidade
    const antes = ag.consultas.telefone;
    const k = await conhecerCliente(ag.api, (await repo.buscarConversa(c.id))!, quinta(10), { forcar: true });
    expect(k).toMatchObject({ conhecida: true, clienteId: 33, unidade: 'sumare', por: 'telefone' });
    expect(ag.consultas.telefone).toBe(antes);
  });

  it('dono 01/12: o Trinks diz que o cadastro não existe nesta unidade → procura de novo pelo telefone (ou cria) e agenda', async () => {
    const { app, ag, base, conversa, pedido } = montar();
    const c = await conversa();
    base.semear('imperio', 'norte', 'trinks', { id: 77, nome: 'Esther Souza', telefone: TEL }); // id de outra unidade
    ag.idsInvalidos.add(77);
    const r = await app.inject({ method: 'POST', url: `/api/conversas/${c.id}/agendar`, payload: pedido({ cliente: { tipo: 'existente', id: 77 } }) });
    expect(r.statusCode).toBe(200);
    expect(ag.agendados).toHaveLength(1);
    expect(ag.agendados[0]!.clienteId).not.toBe(77);
    expect(await base.vinculo('imperio', c.id, 'norte', 'trinks')).toMatchObject({ clienteId: ag.agendados[0]!.clienteId });
  });

  it('id que a Sintonia não conhece é recusado', async () => {
    const { app, ag, conversa, pedido } = montar();
    const c = await conversa();
    const r = await app.inject({ method: 'POST', url: `/api/conversas/${c.id}/agendar`, payload: pedido({ cliente: { tipo: 'existente', id: 12345 } }) });
    expect(r.statusCode).toBe(400);
    expect(r.json().codigo).toBe('cliente_desconhecida');
    expect(ag.agendados).toEqual([]);
  });

  it('cliente nova: o cadastro só nasce na confirmação, e não duplica depois', async () => {
    const { app, ag, conversa, pedido } = montar();
    const c = await conversa();
    const busca = (await app.inject({ url: `/api/conversas/${c.id}/agenda-cliente?unidade=norte` })).json();
    expect(busca.situacao).toBe('nova');
    expect(ag.criadas).toEqual([]); // buscar não cria
    const r = await app.inject({ method: 'POST', url: `/api/conversas/${c.id}/agendar`, payload: pedido({ cliente: { tipo: 'nova', conferido: true } }) });
    expect(r.statusCode).toBe(200);
    expect(ag.criadas).toEqual([{ nome: 'Esther Souza', telefone: TEL }]);
    expect(ag.agendados[0]).toMatchObject({ clienteId: 500 });
    // Agora a base conhece: a próxima busca acha pelo telefone (sem consultar) e "nova" de novo é recusada.
    esquecerNaoAchou();
    const antes = { ...ag.consultas };
    const de2 = (await app.inject({ url: `/api/conversas/${c.id}/agenda-cliente?unidade=norte` })).json();
    expect(de2).toMatchObject({ situacao: 'encontrada', escolhidaId: 500 });
    expect(ag.consultas).toEqual(antes);
    const dup = await app.inject({ method: 'POST', url: `/api/conversas/${c.id}/agendar`, payload: pedido({ cliente: { tipo: 'nova', conferido: true }, hora: '16:30' }) });
    expect(dup.statusCode).toBe(409);
    expect(dup.json().codigo).toBe('cliente_existe');
    expect(ag.criadas).toHaveLength(1);
  });

  it('cliente nova sem a busca ter conferido: confere o telefone no Trinks antes de criar (não duplica)', async () => {
    const { app, ag, conversa, pedido } = montar();
    const c = await conversa();
    ag.clientes.push({ id: 77, nome: 'Esther S.', telefones: [{ ddi: '55', ddd: '71', telefone: '98812-4471' }] });
    const r = await app.inject({ method: 'POST', url: `/api/conversas/${c.id}/agendar`, payload: pedido({ cliente: { tipo: 'nova' } }) });
    expect(r.statusCode).toBe(409);
    expect(r.json()).toMatchObject({ codigo: 'cliente_existe' });
    expect(r.json().erro).toContain('Esther S.');
    expect(ag.criadas).toEqual([]);
  });

  it('mãe e filha: a equipe viu o cadastro com o mesmo telefone e disse que é outra pessoa → cria a nova', async () => {
    const { app, ag, base, conversa, pedido } = montar();
    const c = await conversa();
    base.semear('imperio', 'norte', 'trinks', { id: 1, nome: 'Maria Souza', telefone: TEL });
    const semVer = await app.inject({ method: 'POST', url: `/api/conversas/${c.id}/agendar`, payload: pedido({ cliente: { tipo: 'nova' } }) });
    expect(semVer.statusCode).toBe(409);
    const r = await app.inject({ method: 'POST', url: `/api/conversas/${c.id}/agendar`, payload: pedido({ cliente: { tipo: 'nova', mesmoTelefoneVisto: true } }) });
    expect(r.statusCode).toBe(200);
    expect(ag.criadas).toEqual([{ nome: 'Esther Souza', telefone: TEL }]);
  });

  it('outra pessoa escolhida na busca: marca no cadastro dela e não troca o vínculo da conversa', async () => {
    const { app, ag, base, conversa, pedido } = montar();
    const c = await conversa();
    base.semear('imperio', 'norte', 'trinks', { id: 40, nome: 'Fernanda Lima', telefone: '5571999112233' });
    const r = await app.inject({ method: 'POST', url: `/api/conversas/${c.id}/agendar`, payload: pedido({ nomeCliente: 'Fernanda Lima', paraOutra: {}, cliente: { tipo: 'existente', id: 40 } }) });
    expect(r.statusCode).toBe(200);
    expect(ag.agendados[0]).toMatchObject({ clienteId: 40 });
    expect(ag.consultas).toEqual({ telefone: 0, nome: 0 });
    expect(await base.vinculo('imperio', c.id, 'norte', 'trinks')).toBeNull();
  });
});

describe.runIf(temPostgres)('agendar-cliente: base no Postgres', () => {
  it('acha importadas pelo telefone (com/sem o 9) e pelo nome sem acento; guarda vistas e vínculo', async () => {
    const pool = await poolDeTeste();
    const base = new BaseClientesAgendaPostgres(pool);
    const e = `emp-${randomUUID()}`;
    await pool.query(
      `insert into sintonia.trinks_clientes (empresa_id, unidade, cliente_id, telefone, nome) values ($1, 'norte', 10, $2, 'Ésther Souza'), ($1, 'norte', 11, null, 'Esther Sem Fone'), ($1, 'sumare', 12, $2, 'Esther Outra Unidade')`,
      [e, TEL],
    );
    await pool.query(`insert into sintonia.trinks_visitas (empresa_id, unidade, agendamento_id, cliente_id, dia) values ($1, 'norte', 1, 10, current_date - 10), ($1, 'norte', 2, 10, current_date - 40)`, [e]);
    const tel = await base.porTelefone(e, 'norte', 'trinks', variantesTelefone('557188124471'));
    expect(tel).toHaveLength(1);
    expect(tel[0]).toMatchObject({ id: 10, nome: 'Ésther Souza', telefone: TEL, visitas: 2 });
    const nome = await base.porNome(e, 'norte', 'trinks', 'esther', 10);
    expect(nome.map((c) => c.id).sort()).toEqual([10, 11]);
    expect(await base.porTelefone(e, 'norte', 'avec', [TEL])).toEqual([]); // outro sistema não vê o Trinks importado
    await base.lembrar(e, 'norte', 'trinks', { id: 99, nome: 'Nova Cliente', telefone: '5571999990000' });
    await base.lembrar(e, 'norte', 'trinks', { id: 99, nome: null, telefone: null }); // não apaga o que sabia
    expect(await base.porId(e, 'norte', 'trinks', 99)).toMatchObject({ id: 99, nome: 'Nova Cliente', telefone: '5571999990000' });
    await base.vincular(e, 'conv-1', 'norte', 'trinks', { clienteId: 10, nome: 'Ésther Souza', por: 'Carla' });
    await base.vincular(e, 'conv-1', 'norte', 'trinks', { clienteId: 99, nome: null, por: 'IA' });
    expect(await base.vinculo(e, 'conv-1', 'norte', 'trinks')).toEqual({ clienteId: 99, nome: 'Ésther Souza' });
    expect(await base.vinculo(e, 'conv-1', 'sumare', 'trinks')).toBeNull();
  });
});
