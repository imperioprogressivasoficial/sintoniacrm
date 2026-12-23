import { randomUUID } from 'node:crypto';
import Fastify from 'fastify';
import { describe, expect, it } from 'vitest';
import type { AgendamentoDaAgenda } from '../src/agenda/sistema.js';
import type { FiltroClientesTrinks, PaginaTrinks, TrinksClienteDetalhado } from '../src/agenda/trinks.js';
import type { Usuario } from '../src/auth/contas.js';
import '../src/auth/rotas.js';
import { ContatosMemoria, ContatosPostgres, type ArmazemContatos, type Contato, contatoVazio } from '../src/contatos/contatos.js';
import {
  ArmazemImportacaoTrinksMemoria,
  ArmazemImportacaoTrinksPostgres,
  dadosDoCliente,
  ImportadorTrinks,
  janelasMensais,
  telefoneDoCliente,
  visitaConcluida,
  type ArmazemImportacaoTrinks,
  type FonteTrinks,
} from '../src/contatos/importar-trinks.js';
import { registrarImportarTrinks } from '../src/contatos/importar-trinks-rotas.js';
import { poolDeTeste, temPostgres } from './repos.js';

/**
 * importar-trinks (dono 28/11): "alimentar o CRM com a base toda de clientes do Trinks".
 * Trinks falso com paginação; junta pelo telefone nas duas unidades; não mexe no que a equipe editou; cliente sem
 * telefone fica à parte; continua de onde parou; a automática roda uma vez só; só a gestão importa.
 * historico-trinks (02/12): cada visita guarda serviço, profissional e valor; a ficha lê o histórico pela rota.
 */

const UNIDADES = [
  { unidade: 'sumare', nome: 'Sumaré', estabelecimento: '222074' },
  { unidade: 'norte', nome: 'Salvador Norte', estabelecimento: '240643' },
];
const MEIO_DIA = new Date('2026-11-28T15:00:00Z'); // 12h na Bahia
const MADRUGADA = new Date('2026-11-29T07:00:00Z'); // 4h na Bahia

type ClienteFalso = TrinksClienteDetalhado & { dataCadastro?: string };

class TrinksFalso implements FonteTrinks {
  chamadas: string[] = [];
  /** Depois de N chamadas, tudo falha (o Trinks caiu). */
  caiDepoisDe = Infinity;
  constructor(
    readonly clientes: Record<string, ClienteFalso[]>,
    readonly agenda: Record<string, AgendamentoDaAgenda[]> = {},
    readonly porPagina = 2,
  ) {}
  private pagina<T>(lista: T[], p: number): PaginaTrinks<T> {
    const totalPaginas = Math.max(1, Math.ceil(lista.length / this.porPagina));
    return { pagina: p, totalPaginas, total: lista.length, itens: lista.slice((p - 1) * this.porPagina, p * this.porPagina) };
  }
  private conta(k: string) {
    this.chamadas.push(k);
    if (this.chamadas.length > this.caiDepoisDe) throw Object.assign(new Error('Trinks fora do ar'), { status: 503 });
  }
  async listarClientesPagina(est: string, p: number, f: FiltroClientesTrinks = {}) {
    this.conta(`clientes:${est}:${p}:${f.cadastroDesde ?? ''}:${f.alteracaoDesde ?? ''}`);
    let l = this.clientes[est] ?? [];
    if (f.cadastroDesde) l = l.filter((c) => (c.dataCadastro ?? '') >= f.cadastroDesde!);
    if (f.alteracaoDesde) l = l.filter((c) => ((c.clienteDetalhes as { dataUltimaAlteracao?: string })?.dataUltimaAlteracao ?? '') >= f.alteracaoDesde!);
    return this.pagina(l, p);
  }
  async listarAgendamentosPagina(est: string, de: string, ate: string, p: number) {
    this.conta(`agenda:${est}:${de}:${p}`);
    return this.pagina((this.agenda[est] ?? []).filter((a) => a.dataHoraInicio.slice(0, 10) >= de && a.dataHoraInicio.slice(0, 10) <= ate), p);
  }
}

const cli = (id: number, nome: string | null, tel: Array<{ ddi?: string; ddd?: string; telefone?: string }> | null, extra: Partial<ClienteFalso> = {}): ClienteFalso => ({
  id,
  nome,
  telefones: tel,
  ...extra,
});
const ag = (id: number, clienteId: number, dia: string, status: string): AgendamentoDaAgenda => ({
  id,
  cliente: { id: clienteId, nome: null },
  status: { id: status === 'Cancelado' ? 9 : 1, nome: status },
  dataHoraInicio: `${dia}T10:00:00`,
  duracaoEmMinutos: 60,
  valor: 100,
});

interface Ambiente {
  nome: string;
  criar(): Promise<{ armazem: ArmazemImportacaoTrinks; fichas: ArmazemContatos; novoArmazem: () => ArmazemImportacaoTrinks }>;
}
const ambientes: Ambiente[] = [
  {
    nome: 'memória',
    criar: async () => {
      const fichas = new ContatosMemoria();
      const armazem = new ArmazemImportacaoTrinksMemoria(fichas);
      return { armazem, fichas, novoArmazem: () => armazem };
    },
  },
  ...(temPostgres
    ? [
        {
          nome: 'postgres',
          criar: async () => {
            const pool = await poolDeTeste();
            return { armazem: new ArmazemImportacaoTrinksPostgres(pool), fichas: new ContatosPostgres(pool), novoArmazem: () => new ArmazemImportacaoTrinksPostgres(pool) };
          },
        },
      ]
    : []),
];

describe('importar-trinks: regras', () => {
  it('telefone: celular primeiro, 55+DDD, com o 9; sem telefone válido = null', () => {
    expect(telefoneDoCliente(cli(1, 'A', [{ ddd: '71', telefone: '3333-4444' }, { ddi: '55', ddd: '71', telefone: '8812-4471' }]))).toBe('5571988124471');
    expect(telefoneDoCliente(cli(1, 'A', [{ ddd: '71', telefone: '3333-4444' }]))).toBe('557133334444');
    expect(telefoneDoCliente(cli(1, 'A', [{ telefone: '123' }]))).toBeNull();
    expect(telefoneDoCliente(cli(1, 'A', null, { clienteDetalhes: { telefone: ['71988124471'] } }))).toBe('5571988124471');
    expect(telefoneDoCliente(cli(1, 'A', null))).toBeNull();
  });
  it('dados: nome de verdade, e-mail válido, nascimento possível', () => {
    expect(dadosDoCliente(cli(1, '  Ana   Souza ', null, { email: 'ANA@Ex.com', clienteDetalhes: { dataNascimento: '1990-05-02T00:00:00' } }), '2026-11-28')).toEqual({
      nome: 'Ana Souza',
      email: 'ana@ex.com',
      nascimento: '1990-05-02',
    });
    expect(dadosDoCliente(cli(1, '...', null, { email: 'nao-e-email', clienteDetalhes: { dataNascimento: '0001-01-01' } }), '2026-11-28')).toEqual({});
  });
  it('visita concluída: finalizado conta; cancelado e faltou não', () => {
    expect(visitaConcluida(ag(1, 1, '2026-01-01', 'Finalizado'), MEIO_DIA)).toBe(true);
    expect(visitaConcluida(ag(1, 1, '2026-01-01', 'Cancelado'), MEIO_DIA)).toBe(false);
    expect(visitaConcluida(ag(1, 1, '2026-01-01', 'Cliente faltou'), MEIO_DIA)).toBe(false);
    expect(visitaConcluida(ag(1, 1, '2026-01-01', 'Confirmado'), MEIO_DIA)).toBe(false);
    expect(visitaConcluida({ ...ag(1, 1, '2026-01-01', ''), status: undefined }, MEIO_DIA)).toBe(true);
  });
  it('janelas de um mês', () => {
    expect(janelasMensais('2026-10-01', '2026-11-28')).toEqual([
      { de: '2026-10-01', ate: '2026-10-31' },
      { de: '2026-11-01', ate: '2026-11-28' },
    ]);
  });
});

describe.each(ambientes)('importar-trinks ($nome)', (amb) => {
  const montar = async (trinks: TrinksFalso, o: { agora?: Date; automatica?: boolean } = {}) => {
    const { armazem, fichas, novoArmazem } = await amb.criar();
    const empresaId = `emp-${randomUUID()}`;
    const relogio = { t: o.agora ?? MEIO_DIA };
    const logs: string[] = [];
    const novo = (fonte: FonteTrinks = trinks, arm: ArmazemImportacaoTrinks = armazem) =>
      new ImportadorTrinks({
        empresaId,
        armazem: arm,
        trinks: fonte,
        unidades: () => UNIDADES,
        automatica: o.automatica,
        agora: () => relogio.t,
        dormir: async () => undefined,
        log: (m, x) => logs.push(`${m} ${x ?? ''}`),
      });
    return { imp: novo(), novo, armazem, fichas, empresaId, relogio, logs, novoArmazem };
  };

  it('lê todas as páginas das duas unidades, junta pelo telefone e conta as visitas', async () => {
    const trinks = new TrinksFalso(
      {
        '222074': [
          cli(1, 'Ana Souza', [{ ddd: '71', telefone: '98812-4471' }], { email: 'ana@ex.com' }),
          cli(2, 'Bia Lima', [{ ddd: '71', telefone: '99999-0001' }]),
          cli(3, 'Carla Dias', [{ ddd: '71', telefone: '99999-0002' }]),
          cli(4, 'Sem Fone', null),
          cli(5, 'Inativa', [{ ddd: '71', telefone: '99999-0003' }], { clienteDetalhes: { ativo: false } }),
        ],
        // A mesma Ana no Norte, com o número em outro formato (sem o 9) e com nascimento.
        '240643': [cli(77, 'Ana S.', [{ ddi: '55', ddd: '71', telefone: '8812-4471' }], { clienteDetalhes: { dataNascimento: '1990-05-02' } })],
      },
      {
        '222074': [ag(100, 1, '2026-11-10', 'Finalizado'), ag(101, 1, '2026-06-10', 'Finalizado'), ag(102, 1, '2026-11-20', 'Cancelado'), ag(103, 2, '2025-03-01', 'Finalizado')],
        '240643': [ag(200, 77, '2026-11-25', 'Finalizado'), ag(201, 77, '2026-12-05', 'Confirmado')],
      },
    );
    const { imp, fichas, empresaId, logs } = await montar(trinks);
    await imp.importar('Bruno');
    await imp.ocioso();
    const st = await imp.estado();
    expect(st.situacao).toBe('pronta');
    expect(st.progresso).toBeNull();
    expect(st.ultimaCompletaEm).toEqual(MEIO_DIA);
    // 5 clientes em 2 por página = 3 páginas em Sumaré, 1 no Norte.
    expect(trinks.chamadas.filter((c) => c.startsWith('clientes:222074')).length).toBe(3);
    expect(trinks.chamadas.filter((c) => c.startsWith('clientes:240643')).length).toBe(1);
    expect(st.resumo).toMatchObject({ lidos: 6, novos: 3, atualizados: 1, iguais: 0, semTelefone: 1, inativos: 1, juntados: 1, visitas: 4, erros: 0 });
    const ana = (await fichas.obter(empresaId, '5571988124471'))!;
    expect(ana).toMatchObject({ nome: 'Ana Souza', email: 'ana@ex.com', nascimento: '1990-05-02' });
    expect(await fichas.obter(empresaId, '5571999990003')).toBeUndefined();
    const resumo = await imp.resumoContatos();
    expect(resumo.length).toBe(3);
    expect(resumo.find((r) => r.telefone === '5571988124471')).toEqual({
      telefone: '5571988124471',
      unidades: ['norte', 'sumare'],
      idsTrinks: { sumare: 1, norte: 77 },
      visitasAno: 3,
      ultimaVisita: '2026-11-25',
    });
    // A visita de 2025-03 conta para a última visita, mas não para as do ano.
    expect(resumo.find((r) => r.telefone === '5571999990001')).toMatchObject({ visitasAno: 0, ultimaVisita: '2025-03-01' });
    const base = await imp.listarBase({ pagina: 0, porPagina: 50 });
    expect(base.total).toBe(3);
    expect(base.itens[0]).toMatchObject({ nome: 'Ana Souza', ultimaVisita: '2026-11-25' });
    expect((await imp.listarBase({ pagina: 0, porPagina: 50, busca: 'bia' })).itens.map((i) => i.nome)).toEqual(['Bia Lima']);
    expect((await imp.listarBase({ pagina: 0, porPagina: 50, busca: '0002' })).itens.map((i) => i.nome)).toEqual(['Carla Dias']);
    expect((await imp.listarBase({ pagina: 0, porPagina: 50, unidades: ['norte'] })).total).toBe(1);
    // Logs só com contagens: nada de nome nem telefone.
    expect(logs.join('\n')).not.toMatch(/Ana|Bia|9881|ana@/);
    // De novo: nada muda (tudo igual) e as visitas não duplicam.
    await imp.importar('Bruno');
    await imp.ocioso();
    expect((await imp.estado()).resumo).toMatchObject({ lidos: 6, novos: 0, atualizados: 0, iguais: 4, visitas: 0, juntados: 0 });
    expect((await imp.resumoContatos(['5571988124471']))[0]!.visitasAno).toBe(3);
  });

  it('historico-trinks: grava serviço, profissional e valor; visita antiga ganha o detalhe sem duplicar; rota respeita a unidade', async () => {
    const det = (a: AgendamentoDaAgenda, servico: string, profissional: string, valor: number): AgendamentoDaAgenda => ({
      ...a,
      servico: { id: 1, nome: servico },
      profissional: { id: 2, nome: profissional },
      valor,
    });
    const trinks = new TrinksFalso(
      {
        '222074': [cli(1, 'Ana Souza', [{ ddd: '71', telefone: '98812-4471' }])],
        '240643': [cli(77, 'Ana S.', [{ ddd: '71', telefone: '98812-4471' }])],
      },
      {
        '222074': [{ ...ag(100, 1, '2026-11-10', 'Finalizado'), valor: Number.NaN }, ag(102, 1, '2026-11-20', 'Cancelado')],
        '240643': [det(ag(200, 77, '2026-11-25', 'Finalizado'), 'Progressiva  Ultra Liss', 'Natália', 269.9)],
      },
    );
    const { imp, empresaId } = await montar(trinks);
    await imp.importar('Bruno');
    await imp.ocioso();
    expect(await imp.historico('5571988124471')).toEqual([
      { unidade: 'norte', dia: '2026-11-25', servico: 'Progressiva Ultra Liss', profissional: 'Natália', valor: 269.9 },
      { unidade: 'sumare', dia: '2026-11-10', servico: null, profissional: null, valor: null },
    ]);
    // A mesma visita volta com o detalhe: completa, não conta como nova, não duplica.
    trinks.agenda['222074'] = [det(ag(100, 1, '2026-11-10', 'Finalizado'), 'Progressiva Essencial', 'Jéssica', 199)];
    await imp.importar('Bruno');
    await imp.ocioso();
    expect((await imp.estado()).resumo).toMatchObject({ visitas: 0 });
    const h = await imp.historico('5571988124471');
    expect(h).toHaveLength(2);
    expect(h[1]).toEqual({ unidade: 'sumare', dia: '2026-11-10', servico: 'Progressiva Essencial', profissional: 'Jéssica', valor: 199 });
    // Rota: a atendente do Sumaré só vê o Sumaré; telefone inválido = 400.
    const app = Fastify();
    let usuario: Usuario | undefined;
    app.addHook('onRequest', async (req) => {
      req.usuario = usuario;
    });
    registrarImportarTrinks(app, { importador: imp, unidades: () => UNIDADES, empresaId });
    usuario = { id: randomUUID(), empresaId, nome: 'X', email: 'x@x.com', papel: 'atendente', unidades: ['sumare'], ativo: true };
    const r = (await app.inject({ method: 'GET', url: '/api/clientes/trinks/historico?telefone=5571988124471' })).json();
    expect(r).toMatchObject({ visitas: 1, valorTotal: 199, primeiraVisita: '2026-11-10' });
    expect(r.itens.map((i: { unidade: string }) => i.unidade)).toEqual(['sumare']);
    expect((await app.inject({ method: 'GET', url: '/api/clientes/trinks/historico?telefone=abc' })).statusCode).toBe(400);
    await app.close();
  });

  it('não sobrescreve o que a equipe editou: só preenche o vazio; nome só se o atual não é nome de verdade', async () => {
    const trinks = new TrinksFalso({
      '222074': [
        cli(1, 'Maria Trinks', [{ ddd: '71', telefone: '98812-4471' }], { email: 'trinks@ex.com', clienteDetalhes: { dataNascimento: '1985-01-01' } }),
        cli(2, 'Joana Real', [{ ddd: '71', telefone: '99999-0001' }]),
      ],
    });
    const { imp, fichas, empresaId } = await montar(trinks);
    const equipe: Contato = { ...contatoVazio('5571988124471', 'Maria da Equipe'), email: 'equipe@ex.com', observacoes: 'Prefere manhã' };
    await fichas.salvar(empresaId, equipe, 'Recepção');
    await fichas.salvar(empresaId, contatoVazio('5571999990001', '+55 71 99999-0001'), 'WhatsApp');
    await imp.importar('Bruno');
    await imp.ocioso();
    expect(await fichas.obter(empresaId, '5571988124471')).toMatchObject({ nome: 'Maria da Equipe', email: 'equipe@ex.com', observacoes: 'Prefere manhã', nascimento: '1985-01-01' });
    expect((await fichas.obter(empresaId, '5571999990001'))!.nome).toBe('Joana Real');
    expect((await imp.estado()).resumo).toMatchObject({ novos: 0, atualizados: 2 });
  });

  it('o Trinks cai no meio: para com aviso e continua de onde parou (também depois de reiniciar o app)', async () => {
    const lista = Array.from({ length: 7 }, (_, i) => cli(i + 1, `Cliente ${i + 1}`, [{ ddd: '71', telefone: `99999-00${String(i + 10)}` }]));
    const trinks = new TrinksFalso({ '222074': lista, '240643': [] });
    const { imp, novo, fichas, empresaId, armazem, novoArmazem } = await montar(trinks);
    trinks.caiDepoisDe = 2; // páginas 1 e 2 de Sumaré passam; a 3 falha (e as novas tentativas também)
    await imp.importar('Bruno');
    await imp.ocioso();
    let st = await imp.estado();
    expect(st.situacao).toBe('erro');
    expect(st.resumo?.aviso).toMatch(/continua de onde parou/);
    expect(st.progresso).toMatchObject({ atual: 0, pagina: 3 });
    expect(st.resumo?.novos).toBe(4);
    // Volta o Trinks; "Continuar" pela tela: só lê da página 3 em diante.
    trinks.caiDepoisDe = Infinity;
    trinks.chamadas.length = 0;
    await imp.importar('Bruno');
    await imp.ocioso();
    st = await imp.estado();
    expect(st.situacao).toBe('pronta');
    expect(trinks.chamadas.filter((c) => c.startsWith('clientes:222074'))).toEqual(['clientes:222074:3::', 'clientes:222074:4::']);
    expect(st.resumo).toMatchObject({ lidos: 7, novos: 7 });
    expect(await fichas.obter(empresaId, '5571999990016')).toBeDefined();

    // App caiu no meio de outra rodada (ficou "rodando" no banco): ao subir, continua sozinho.
    await armazem.gravar(empresaId, { situacao: 'rodando', progresso: { ...imp.planoCompleto(UNIDADES), atual: 0, pagina: 4 }, resumo: st.resumo });
    trinks.chamadas.length = 0;
    const depois = novo(trinks, novoArmazem());
    await depois.verificar();
    await depois.ocioso();
    expect(trinks.chamadas[0]).toBe('clientes:222074:4::');
    expect((await depois.estado()).situacao).toBe('pronta');
  });

  it('a primeira automática roda uma vez só (marcada no banco); a diária só de madrugada e com "Manter sincronizado"', async () => {
    const trinks = new TrinksFalso({ '222074': [cli(1, 'Ana', [{ ddd: '71', telefone: '98812-4471' }], { dataCadastro: '2026-01-01' })], '240643': [] });
    const { imp, novo, relogio, armazem, novoArmazem, empresaId } = await montar(trinks, { automatica: true });
    await imp.verificar();
    await imp.ocioso();
    expect((await imp.estado()).resumo).toMatchObject({ tipo: 'completa', por: 'Sistema', novos: 1 });
    const n = trinks.chamadas.length;
    // Outro processo / reinício: não roda de novo.
    const outro = novo(trinks, novoArmazem());
    await outro.verificar();
    await outro.ocioso();
    await imp.verificar();
    expect(trinks.chamadas.length).toBe(n);
    // De madrugada do dia seguinte: a diária puxa só cadastrados/alterados desde ontem.
    relogio.t = MADRUGADA;
    await imp.configurar({ manterSincronizado: false });
    await imp.verificar();
    expect(trinks.chamadas.length).toBe(n);
    await imp.configurar({ manterSincronizado: true });
    await imp.verificar();
    await imp.ocioso();
    const st = await imp.estado();
    expect(st.resumo).toMatchObject({ tipo: 'diaria', lidos: 0 });
    expect(st.ultimaSincEm).toEqual(MADRUGADA);
    expect(trinks.chamadas.slice(n)).toContain('clientes:222074:1:2026-11-27:');
    expect(trinks.chamadas.slice(n)).toContain('clientes:222074:1::2026-11-27');
    // Na mesma madrugada não roda outra vez.
    const m = trinks.chamadas.length;
    await imp.verificar();
    expect(trinks.chamadas.length).toBe(m);
    expect((await armazem.estado(empresaId)).inicialEm).toEqual(MEIO_DIA);
  });

  it('rotas: só a gestão importa e configura; a lista respeita a unidade de quem vê', async () => {
    const trinks = new TrinksFalso({
      '222074': [cli(1, 'Ana', [{ ddd: '71', telefone: '98812-4471' }])],
      '240643': [cli(2, 'Bia', [{ ddd: '71', telefone: '99999-0001' }])],
    });
    const { imp, empresaId } = await montar(trinks);
    const app = Fastify();
    let usuario: Usuario | undefined;
    app.addHook('onRequest', async (req) => {
      req.usuario = usuario;
    });
    registrarImportarTrinks(app, { importador: imp, unidades: () => UNIDADES, empresaId });
    const pessoa = (papel: Usuario['papel'], unidades = ['sumare', 'norte']): Usuario => ({ id: randomUUID(), empresaId, nome: 'X', email: 'x@x.com', papel, unidades, ativo: true });
    usuario = pessoa('atendente', ['sumare']);
    expect((await app.inject({ method: 'POST', url: '/api/clientes/trinks/importar' })).statusCode).toBe(403);
    expect((await app.inject({ method: 'PATCH', url: '/api/clientes/trinks/config', payload: { manterSincronizado: false } })).statusCode).toBe(403);
    const ver = await app.inject({ method: 'GET', url: '/api/clientes/trinks' });
    expect(ver.json()).toMatchObject({ disponivel: true, podeImportar: false, manterSincronizado: true });
    usuario = pessoa('gerente');
    const r = await app.inject({ method: 'POST', url: '/api/clientes/trinks/importar' });
    expect(r.statusCode).toBe(202);
    expect(r.json()).toMatchObject({ podeImportar: true, situacao: 'rodando' });
    await imp.ocioso();
    expect((await app.inject({ method: 'PATCH', url: '/api/clientes/trinks/config', payload: { manterSincronizado: false } })).json()).toMatchObject({ manterSincronizado: false });
    expect((await app.inject({ method: 'GET', url: '/api/clientes/trinks' })).json()).toMatchObject({ situacao: 'pronta', ultima: { novos: 2 } });
    expect((await app.inject({ method: 'GET', url: '/api/clientes/trinks/base' })).json().total).toBe(2);
    usuario = pessoa('atendente', ['sumare']);
    const base = (await app.inject({ method: 'GET', url: '/api/clientes/trinks/base' })).json();
    expect(base.itens.map((i: { nome: string }) => i.nome)).toEqual(['Ana']);
    await app.close();
  });
});
