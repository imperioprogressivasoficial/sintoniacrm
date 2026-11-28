import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { conhecerCliente, esquecerCliente, observarClienteConhecida, type ClienteConhecida } from '../src/ai/cliente-conhecida.js';
import type { FonteAgenda } from '../src/agenda/sistema.js';
import { Sintonia } from '../src/app/sintonia.js';
import type { Conversa } from '../src/domain.js';
import { criarServidor } from '../src/server.js';
import type { Repositorio } from '../src/store/repositorio.js';
import { ArmazemTipoClienteMemoria, ArmazemTipoClientePostgres, PerfisCliente, REGRA_PADRAO, tipoDoCliente, type RegraTipo } from '../src/tipo-cliente/tipo-cliente.js';
import { reiniciarUnidades } from '../src/unidades.js';
import { bahia, dataISO, DIA } from '../src/util/tempo.js';
import { ambientes } from './gestao-ambiente.js';

/**
 * tipo-cliente: ícone do tipo de cliente em Conversas (nova, da casa, fiel, sumida).
 * Regra, gravação a partir da consulta da agenda (conhecerCliente), segundo plano limitado e a lista trazendo o tipo.
 */

/** Empresa só deste teste: outros arquivos rodam junto no mesmo banco de teste. */
const EMP = 'tipo-cliente-teste';
const HOJE = bahia(2026, 11, 28, 10);
const dia = (iso: string) => iso;

describe('tipo-cliente: regra dos 4 tipos', () => {
  const r = REGRA_PADRAO; // meta 4, 120 dias
  it('nova, fiel, sumida e da casa', () => {
    expect(tipoDoCliente({ temCadastro: false, visitasAno: 0, ultimaVisita: null }, r, HOJE)).toBe('nova');
    expect(tipoDoCliente({ temCadastro: true, visitasAno: 0, ultimaVisita: null }, r, HOJE)).toBe('nova'); // só cadastro, nunca atendida
    expect(tipoDoCliente({ temCadastro: true, visitasAno: 4, ultimaVisita: dia('2026-11-12') }, r, HOJE)).toBe('fiel');
    expect(tipoDoCliente({ temCadastro: true, visitasAno: 5, ultimaVisita: dia('2026-11-12') }, r, HOJE)).toBe('fiel');
    expect(tipoDoCliente({ temCadastro: true, visitasAno: 3, ultimaVisita: dia('2026-11-12') }, r, HOJE)).toBe('casa');
    expect(tipoDoCliente({ temCadastro: true, visitasAno: 1, ultimaVisita: dia('2026-07-31') }, r, HOJE)).toBe('casa'); // 120 dias certinho
    expect(tipoDoCliente({ temCadastro: true, visitasAno: 1, ultimaVisita: dia('2026-07-30') }, r, HOJE)).toBe('sumida'); // 121 dias
    expect(tipoDoCliente({ temCadastro: true, visitasAno: 0, ultimaVisita: dia('2024-03-01') }, r, HOJE)).toBe('sumida');
  });
  it('meta e dias configuráveis', () => {
    const regra: RegraTipo = { metaVisitas: 2, diasSumida: 60 };
    expect(tipoDoCliente({ temCadastro: true, visitasAno: 2, ultimaVisita: dia('2026-11-01') }, regra, HOJE)).toBe('fiel');
    expect(tipoDoCliente({ temCadastro: true, visitasAno: 1, ultimaVisita: dia('2026-09-01') }, regra, HOJE)).toBe('sumida');
    expect(tipoDoCliente({ temCadastro: true, visitasAno: 1, ultimaVisita: dia('2026-09-01') }, REGRA_PADRAO, HOJE)).toBe('casa');
  });
});

/** Agenda falsa (formato do Trinks): clientes por telefone e os horários de cada uma. */
class AgendaFalsa {
  readonly sistema = 'trinks' as const;
  clientes = new Map<string, number>();
  horarios = new Map<number, string[]>(); // AAAA-MM-DD
  chamadas = 0;
  falhar = false;
  async buscarClientePorTelefone(_l: string, tel: string) {
    this.chamadas++;
    if (this.falhar) throw new Error('agenda fora');
    const id = this.clientes.get(tel);
    return id ? { id, nome: 'Cliente' } : null;
  }
  async listarAgendamentosDoCliente(_l: string, id: number) {
    this.chamadas++;
    return (this.horarios.get(id) ?? []).map((d, i) => ({ id: i + 1, servico: { id: 1, nome: 'Progressiva' }, profissional: { id: 7, nome: 'Jéssica' }, dataHoraInicio: `${d}T10:00:00`, duracaoEmMinutos: 60, valor: 100 }));
  }
}
const fonte = (a: AgendaFalsa) => a as unknown as FonteAgenda;

beforeEach(() => {
  esquecerCliente();
  reiniciarUnidades();
});
afterEach(() => esquecerCliente());

describe.each(ambientes)('tipo-cliente ($nome)', (amb) => {
  async function montar(o: { regra?: RegraTipo; agenda?: AgendaFalsa | null; agora?: () => Date } = {}) {
    const { repo, pool } = await amb.criar();
    if (pool) await pool.query("truncate sintonia.perfil_cliente; delete from sintonia.trinks_clientes where empresa_id = 'tipo-cliente-teste'; delete from sintonia.trinks_visitas where empresa_id = 'tipo-cliente-teste'");
    /* base importada do Trinks (importar-trinks): memória = lista aqui; Postgres = as tabelas da migração 786 */
    const base: Array<{ telefone: string; dias: string[] }> = [];
    const umAno = dataISO(new Date(Date.now() - 365 * DIA));
    const fonteBase = async (_e: string, tels: string[]) =>
      base.filter((b) => tels.includes(b.telefone)).map((b) => ({ telefone: b.telefone, visitasAno: b.dias.filter((d) => d >= umAno).length, ultimaVisita: [...b.dias].sort().at(-1) ?? null }));
    let idCli = 0;
    const naBase = async (telefone: string, dias: string[]) => {
      if (!pool) return void base.push({ telefone, dias });
      const id = ++idCli;
      await pool.query('insert into sintonia.trinks_clientes (empresa_id, unidade, cliente_id, telefone) values ($1, $2, $3, $4)', [EMP, 'norte', id, telefone]);
      for (const [i, d] of dias.entries()) await pool.query('insert into sintonia.trinks_visitas (empresa_id, unidade, agendamento_id, cliente_id, dia) values ($1, $2, $3, $4, $5)', [EMP, 'norte', id * 1000 + i, id, d]);
    };
    const relogio = { t: HOJE };
    const agora = o.agora ?? (() => relogio.t);
    const armazem = pool ? new ArmazemTipoClientePostgres(pool) : new ArmazemTipoClienteMemoria(repo, fonteBase);
    const agenda = o.agenda === undefined ? new AgendaFalsa() : o.agenda;
    const perfis = new PerfisCliente({ armazem, repo, empresaId: EMP, agenda: agenda ? fonte(agenda) : null, regra: async () => o.regra ?? REGRA_PADRAO, agora, prazoAgendaMs: 2000 });
    let n = 0;
    const conversa = async (telefone: string, extra: { nome?: string; ultima?: Date } = {}): Promise<Conversa> => {
      const { conversa: c } = await repo.buscarOuCriarConversa({ empresaId: EMP, unidade: 'norte', canalId: 'imperio-norte', telefone, nome: extra.nome ?? `Cliente ${++n}`, agora: extra.ultima ?? HOJE });
      if (extra.ultima) {
        c.ultimaMensagemCliente = extra.ultima;
        c.atualizadaEm = extra.ultima;
        await repo.salvarConversa(c);
      }
      return c;
    };
    return { repo, pool, perfis, agenda, relogio, conversa, naBase };
  }

  it('grava o perfil a partir da consulta da agenda que a IA já faz (com as visitas do ano)', async () => {
    const m = await montar();
    const ag = m.agenda!;
    const c = await m.conversa('5571988001111');
    ag.clientes.set(c.telefone, 55);
    ag.horarios.set(55, ['2026-02-10', '2026-05-10', '2026-08-10', '2026-11-12', '2026-12-20' /* futuro: não conta */, '2025-06-01' /* mais de 1 ano */]);
    const avisos: ClienteConhecida[] = [];
    const gravados: Promise<unknown>[] = [];
    const parar = observarClienteConhecida((conv, k) => {
      avisos.push(k);
      gravados.push(m.perfis.daConhecida(conv, k));
    });
    try {
      const k = await conhecerCliente(fonte(ag), c, HOJE);
      await Promise.all(gravados);
      expect(k.visitasAno).toBe(4);
      expect(avisos).toHaveLength(1);
      // a consulta guardada (10 min) não avisa de novo
      await conhecerCliente(fonte(ag), c, HOJE);
      expect(avisos).toHaveLength(1);
    } finally {
      parar();
    }
    const tipos = await m.perfis.tiposDe([c]);
    expect(tipos.get(c.id)).toEqual({ tipo: 'fiel', visitasAno: 4, ultimaVisita: '2026-11-12' });
    // agenda sem resposta não grava nada
    const outra = await m.conversa('5571988002222');
    expect(await m.perfis.daConhecida(outra, { conhecida: false, nome: null, por: null, confirmar: false, unidade: null, clienteId: null, ultimoAtendimento: null, proximoHorario: null, semResposta: true })).toBeNull();
    expect((await m.perfis.tiposDe([outra])).size).toBe(0);
  });

  it('junta com o histórico da Sintonia (Finalizado) e com a importação da base da agenda', async () => {
    const m = await montar({ agenda: null });
    const c = await m.conversa('5571988003333');
    // nunca veio: nova
    await m.perfis.rodada();
    expect((await m.perfis.tiposDe([c])).get(c.id)?.tipo).toBe('nova');
    // chegou em Finalizado na Sintonia: vira da casa na hora (e fica para a agenda conferir)
    await m.repo.registrarEvento({ tipo: 'etapa_mudou', conversaId: c.id, em: new Date(HOJE.getTime() - 2 * DIA), dados: { de: 'agendada', para: 'compareceu' } });
    await m.perfis.aoEvento({ tipo: 'etapa_mudou', conversaId: c.id, em: new Date(HOJE.getTime() - 2 * DIA), dados: { de: 'agendada', para: 'compareceu' } });
    expect((await m.perfis.tiposDe([c])).get(c.id)).toEqual({ tipo: 'casa', visitasAno: 1, ultimaVisita: '2026-11-26' });
    // importação da base (outro módulo): 5 visitas no ano → fiel
    const p = await m.perfis.atualizarPerfilPorVisitas(EMP, c.telefone, { temCadastro: true, visitasAno: 5, ultimaVisita: '2026-10-01' });
    expect(p).toMatchObject({ tipo: 'fiel', visitasAno: 5, ultimaVisita: '2026-11-26', fonte: 'importacao' });
    // cliente antiga que sumiu
    const d = await m.conversa('5571988004444');
    await m.perfis.atualizarPerfilPorVisitas(EMP, d.telefone, { temCadastro: true, visitasAno: 1, ultimaVisita: '2026-07-12' });
    expect((await m.perfis.tiposDe([d])).get(d.id)).toEqual({ tipo: 'sumida', visitasAno: 1, ultimaVisita: '2026-07-12' });
    // agenda desligada em todas as unidades: o segundo plano usa só a Sintonia (não fica tentando a agenda)
    const ag = new AgendaFalsa();
    ag.falhar = true;
    const so = new PerfisCliente({ armazem: m.pool ? new ArmazemTipoClientePostgres(m.pool) : (m.perfis as unknown as { o: { armazem: ArmazemTipoClienteMemoria } }).o.armazem, repo: m.repo, empresaId: EMP, agenda: fonte(ag), agendaPronta: () => false, agora: () => HOJE });
    const e = await m.conversa('5571988005555');
    await so.rodada();
    expect(ag.chamadas).toBe(0);
    expect((await so.tiposDe([e])).get(e.id)?.tipo).toBe('nova');
    // grupos não ganham perfil
    expect(await m.perfis.atualizarPerfilPorVisitas(EMP, '120363025871234567@g.us', { temCadastro: true, visitasAno: 1, ultimaVisita: null })).toBeNull();
  });

  it('segundo plano: poucas por vez, as mais recentes primeiro; agenda fora = tenta depois; perfil velho é refeito', async () => {
    const m = await montar();
    const ag = m.agenda!;
    const conversas: Conversa[] = [];
    for (let i = 0; i < 13; i++) conversas.push(await m.conversa(`55719880100${String(i).padStart(2, '0')}`, { ultima: new Date(HOJE.getTime() - (i + 1) * 3_600_000) }));
    ag.clientes.set(conversas[0]!.telefone, 70);
    ag.horarios.set(70, ['2026-11-01']);
    expect(await m.perfis.rodada()).toBe(10);
    const t1 = await m.perfis.tiposDe(conversas);
    expect(t1.size).toBe(10);
    expect(t1.get(conversas[0]!.id)?.tipo).toBe('casa');
    expect(t1.get(conversas[1]!.id)?.tipo).toBe('nova');
    expect(t1.has(conversas[12]!.id)).toBe(false); // a mais antiga fica para a próxima rodada
    // agenda fora do ar: não grava, marca a tentativa e não insiste na mesma hora
    esquecerCliente();
    ag.falhar = true;
    expect(await m.perfis.rodada()).toBe(0);
    expect((await m.perfis.tiposDe(conversas)).size).toBe(10);
    const chamadas = ag.chamadas;
    expect(await m.perfis.rodada()).toBe(0);
    expect(ag.chamadas).toBe(chamadas); // nada para conferir agora
    // uma hora depois, a agenda voltou
    ag.falhar = false;
    m.relogio.t = new Date(HOJE.getTime() + 61 * 60_000);
    expect(await m.perfis.rodada()).toBe(3);
    expect(await m.perfis.rodada()).toBe(0);
    // 8 dias depois: refaz (10 por vez)
    esquecerCliente();
    m.relogio.t = new Date(HOJE.getTime() + 8 * DIA);
    expect(await m.perfis.rodada()).toBe(10);
  });

  it('base importada do Trinks é a fonte principal (sem chamar a agenda); Finalizado e a agenda completam', async () => {
    const m = await montar();
    const ag = m.agenda!;
    // datas relativas a hoje de verdade: a base conta "12 meses" pelo relógio do banco
    const atras = (dias: number) => dataISO(new Date(Date.now() - dias * DIA));
    const fiel = await m.conversa('5571988030001');
    const sumida = await m.conversa('5571988030002');
    const fora = await m.conversa('5571988030003');
    await m.naBase(fiel.telefone, [atras(20), atras(100), atras(190), atras(280), atras(500)]);
    await m.naBase(sumida.telefone, [atras(200)]);
    // a lista já mostra o tipo pela base, sem perfil gravado e sem consultar a agenda
    const t = await m.perfis.tiposDe([fiel, sumida, fora]);
    expect(t.get(fiel.id)).toEqual({ tipo: 'fiel', visitasAno: 4, ultimaVisita: atras(20) });
    expect(t.get(sumida.id)).toMatchObject({ tipo: 'sumida', visitasAno: 1 });
    expect(t.has(fora.id)).toBe(false);
    // segundo plano: quem está na base não gasta chamada da agenda; quem não está, consulta
    m.relogio.t = new Date();
    expect(await m.perfis.rodada()).toBe(3);
    expect(ag.chamadas).toBeGreaterThan(0);
    const chamadasAntes = ag.chamadas;
    esquecerCliente();
    // complemento: Finalizado na Sintonia hoje soma com a base (a mesma visita não conta duas vezes: o maior vale)
    await m.repo.registrarEvento({ tipo: 'etapa_mudou', conversaId: sumida.id, em: new Date(), dados: { de: 'agendada', para: 'compareceu' } });
    await m.perfis.aoEvento({ tipo: 'etapa_mudou', conversaId: sumida.id, em: new Date(), dados: { de: 'agendada', para: 'compareceu' } });
    expect((await m.perfis.tiposDe([sumida])).get(sumida.id)).toMatchObject({ tipo: 'casa', ultimaVisita: dataISO(new Date()) });
    expect(ag.chamadas).toBe(chamadasAntes);
  });

  it('a lista de Conversas e o detalhe trazem o tipo de cada conversa', async () => {
    const m = await montar({ regra: { metaVisitas: 2, diasSumida: 120 } });
    const sintonia = new Sintonia({ empresaId: EMP, repo: m.repo as Repositorio, numeros: [], agente: { executar: async () => ({ texto: '', acoes: [], recusou: false }) }, agora: () => HOJE });
    const app = criarServidor({ sintonia, repo: m.repo as Repositorio, agora: () => HOJE, tiposCliente: (l) => m.perfis.tiposDe(l) });
    const fiel = await m.conversa('5571988020001');
    const nova = await m.conversa('5571988020002');
    const semPerfil = await m.conversa('5571988020003');
    await m.perfis.atualizarPerfilPorVisitas(EMP, fiel.telefone, { temCadastro: true, visitasAno: 2, ultimaVisita: '2026-11-12' });
    await m.perfis.atualizarPerfilPorVisitas(EMP, nova.telefone, { temCadastro: false, visitasAno: 0, ultimaVisita: null });
    const r = await app.inject({ method: 'GET', url: '/api/conversas' });
    expect(r.statusCode).toBe(200);
    const lista = r.json() as Array<{ id: string; tipoCliente: unknown }>;
    const de = (id: string) => lista.find((x) => x.id === id)?.tipoCliente;
    expect(de(fiel.id)).toEqual({ tipo: 'fiel', visitasAno: 2, ultimaVisita: '2026-11-12' });
    expect(de(nova.id)).toEqual({ tipo: 'nova', visitasAno: 0, ultimaVisita: null });
    expect(de(semPerfil.id)).toBeNull();
    const det = await app.inject({ method: 'GET', url: `/api/conversas/${fiel.id}` });
    expect((det.json() as { conversa: { tipoCliente: unknown } }).conversa.tipoCliente).toEqual({ tipo: 'fiel', visitasAno: 2, ultimaVisita: '2026-11-12' });
    await app.close();
  });
});
