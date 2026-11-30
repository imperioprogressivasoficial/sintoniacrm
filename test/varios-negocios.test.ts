import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { ambientes, montarFunis, quinta } from './funis-ambiente.js';
import { ListaConversasMemoria, ListaConversasPostgres, type ListaConversas } from '../src/conversa/lista-filtrada.js';
import { ArmazemNegociosMemoria, normalizarConfig, proximaEtapa, situacaoDa } from '../src/negocios/negocios.js';
import { FERRAMENTA_NEGOCIO, FERRAMENTAS_CRM, rodarFerramentaCrm } from '../src/ai/ferramentas-crm.js';
import { FERRAMENTAS_ESCRITA, FERRAMENTAS_LEITURA, FERRAMENTAS_AGENDA_MUDAR } from '../src/ai/ferramentas.js';
import { RecusaFerramenta } from '../src/ai/ferramenta-base.js';
import type { Conversa } from '../src/domain.js';

/**
 * varios-negocios: vários negócios por cliente (modelos 2 + 3). O principal é o cartão de sempre (etapa = marcação,
 * valor = cartão); os outros vivem em sintonia.negocios. Mexer num negócio não mexe no outro; as somas por etapa
 * contam cada negócio na sua etapa; filtros por etapa consideram os negócios; desligado = como antes.
 */

type Visao = { ligado: boolean; abertos: number; total: number | null; podeAbrir: boolean; negocios: Array<{ id: string; nome: string; valor: number | null; principal: boolean; situacao: string; etapa: { id: string; chaveSistema: string | null } | null; proxima: { id: string } | null }> };
type Cartao = { conversaId: string; valor: number | null; negocios?: Array<{ nome: string; aqui: boolean; principal: boolean; valor: number | null }>; totalCliente?: number | null; principalAqui?: boolean };
type Quadro = { colunas: Array<{ etapa: { id: string; chaveSistema: string | null }; total: number; valor?: number; cartoes: Cartao[] }> };

async function montar(amb: (typeof ambientes)[number]) {
  const m = await montarFunis(amb, { perdas: true, negocios: true });
  const ligar = async (extra: Record<string, unknown> = {}) => {
    const r = await m.como(m.gente.gerenteNorte, 'PUT', '/api/negocios/config', { ligado: true, maxAbertos: 3, ...extra });
    expect(r.statusCode, r.body).toBe(200);
  };
  const negociosDe = async (id: string) => (await m.como(m.gente.carla, 'GET', `/api/conversas/${id}/negocios`)).json() as Visao;
  const quadro = async () => (await m.como(m.gente.carla, 'GET', `/api/funis/${m.sistema.id}/quadro`)).json() as Quadro;
  const coluna = (q: Quadro, chave: string) => q.colunas.find((c) => c.etapa.chaveSistema === chave)!;
  /** Mary: progressiva agendada (R$ 389), o principal. */
  const mary = async () => {
    const c = await m.conversa('norte', 'Mary');
    expect((await m.como(m.gente.carla, 'POST', `/api/conversas/${c.id}/funis/${m.sistema.id}`, { etapaId: m.etapasSistema.get('agendada') })).statusCode).toBe(200);
    expect((await m.como(m.gente.carla, 'PUT', `/api/conversas/${c.id}/valor`, { valor: 389 })).statusCode).toBe(200);
    return c;
  };
  return { ...m, ligar, negociosDe, quadro, coluna, mary };
}

describe.each(ambientes)('Vários negócios por cliente ($nome)', (amb) => {
  it('desligado (padrão): 1 negócio por cliente, o quadro de sempre; a regra é da gestão', async () => {
    const t = await montar(amb);
    const c = await t.mary();
    const v = await t.negociosDe(c.id);
    expect(v.ligado).toBe(false);
    // Cada conversa = 1 negócio, com a etapa e o valor atuais.
    expect(v.negocios).toHaveLength(1);
    expect(v.negocios[0]).toMatchObject({ principal: true, valor: 389, situacao: 'aberto', etapa: { chaveSistema: 'agendada' } });
    expect((await t.como(t.gente.carla, 'POST', `/api/conversas/${c.id}/negocios`, { nome: 'Manutenção', valor: 159 })).statusCode).toBe(409);
    const card = t.coluna(await t.quadro(), 'agendada').cartoes[0]!;
    expect(card.negocios).toBeUndefined();
    expect(card.valor).toBe(389);
    expect(t.coluna(await t.quadro(), 'agendada').valor).toBe(389); // relatorios-banco: a soma da coluna vem sempre
    // Atendente não muda a regra; gestão sim (zod: máximo inválido = 400).
    expect((await t.como(t.gente.carla, 'PUT', '/api/negocios/config', { ligado: true })).statusCode).toBe(403);
    expect((await t.como(t.gente.gerenteNorte, 'PUT', '/api/negocios/config', { maxAbertos: 0 })).statusCode).toBe(400);
    expect((await t.como(t.gente.carla, 'GET', '/api/negocios/config')).json()).toEqual({ ligado: false, maxAbertos: 3 });
  });

  it('pilha no Pipeline: cada negócio na sua coluna, somas sem contar duas vezes, total da cliente', async () => {
    const t = await montar(amb);
    const c = await t.mary();
    await t.ligar();
    const r = await t.como(t.gente.carla, 'POST', `/api/conversas/${c.id}/negocios`, { nome: 'Manutenção', valor: 159 });
    expect(r.statusCode, r.body).toBe(201);
    const v = r.json() as Visao;
    expect(v.abertos).toBe(2);
    expect(v.total).toBe(548);
    const manut = v.negocios.find((n) => n.nome === 'Manutenção')!;
    expect(manut).toMatchObject({ principal: false, valor: 159, etapa: { chaveSistema: 'em_conversa' } });
    // A conversa continua onde estava.
    expect((await t.buscar(c.id)).etapa).toBe('agendada');

    const q = await t.quadro();
    const ag = t.coluna(q, 'agendada');
    const ec = t.coluna(q, 'em_conversa');
    expect(ag.total).toBe(1);
    expect(ec.total).toBe(1);
    expect(ag.valor).toBe(389);
    expect(ec.valor).toBe(159);
    expect(q.colunas.reduce((s, col) => s + (col.valor ?? 0), 0)).toBe(548);
    const cAg = ag.cartoes.find((x) => x.conversaId === c.id)!;
    const cEc = ec.cartoes.find((x) => x.conversaId === c.id)!;
    expect(cAg).toMatchObject({ valor: 389, totalCliente: 548, principalAqui: true });
    expect(cAg.negocios!.map((n) => [n.nome, n.aqui])).toEqual([[expect.any(String), true], ['Manutenção', false]]);
    expect(cEc).toMatchObject({ valor: 159, totalCliente: 548, principalAqui: false });
    expect(cEc.negocios![0]).toMatchObject({ nome: 'Manutenção', aqui: true });
    // Filtrar uma coluna e os ids (transmissão) contam a cliente uma vez.
    const ids = (await t.como(t.gente.carla, 'GET', `/api/funis/${t.sistema.id}/ids`)).json() as { ids: string[] };
    expect(ids.ids.filter((x) => x === c.id)).toHaveLength(1);
    const so = (await t.como(t.gente.carla, 'GET', `/api/funis/${t.sistema.id}/quadro?etapaId=${t.etapasSistema.get('em_conversa')}`)).json() as Quadro;
    expect(so.colunas[0]!.cartoes.map((x) => x.conversaId)).toContain(c.id);
  });

  it('mover, ganhar e perder um negócio não mexe no outro; perder pede o motivo', async () => {
    const t = await montar(amb);
    const c = await t.mary();
    await t.ligar();
    const v = (await t.como(t.gente.carla, 'POST', `/api/conversas/${c.id}/negocios`, { nome: 'Manutenção', valor: 159 })).json() as Visao;
    const manut = v.negocios.find((n) => !n.principal)!;
    const principal = v.negocios.find((n) => n.principal)!;
    const movidasAntes = (await t.repo.eventosEntre(quinta(0), quinta(23))).filter((e) => e.tipo === 'etapa_movida').length;

    // Próxima etapa do extra: Em atendimento → Agendado. A conversa não se move (nenhum etapa_movida).
    let r = await t.como(t.gente.carla, 'POST', `/api/conversas/${c.id}/negocios/${manut.id}/mover`, { para: 'proxima' });
    expect(r.statusCode, r.body).toBe(200);
    expect((r.json() as Visao).negocios.find((n) => n.id === manut.id)!.etapa!.chaveSistema).toBe('agendada');
    expect((await t.buscar(c.id)).etapa).toBe('agendada');
    // Os dois em Agendado: um cartão só na coluna, com a soma dos dois.
    const ag = t.coluna(await t.quadro(), 'agendada');
    expect(ag.total).toBe(1);
    expect(ag.valor).toBe(548);
    expect(ag.cartoes[0]).toMatchObject({ valor: 548 });

    // Ganhar o extra: ele vai para Finalizado; a conversa e o principal ficam em Agendado.
    r = await t.como(t.gente.carla, 'POST', `/api/conversas/${c.id}/negocios/${manut.id}/mover`, { para: 'ganho' });
    expect((r.json() as Visao).negocios.find((n) => n.id === manut.id)).toMatchObject({ situacao: 'ganho' });
    expect((await t.buscar(c.id)).etapa).toBe('agendada');
    expect((r.json() as Visao).negocios.find((n) => n.principal)).toMatchObject({ situacao: 'aberto', valor: 389 });

    // Perder outro extra: sem motivo, 409 com a lista; com motivo, vai para Perdido e entra no registro de perdas.
    const tinta = ((await t.como(t.gente.carla, 'POST', `/api/conversas/${c.id}/negocios`, { nome: 'Tintura', valor: 120 })).json() as Visao).negocios.find((n) => n.nome === 'Tintura')!;
    r = await t.como(t.gente.carla, 'POST', `/api/conversas/${c.id}/negocios/${tinta.id}/mover`, { para: 'perdido' });
    expect(r.statusCode).toBe(409);
    expect(r.json()).toMatchObject({ codigo: 'motivo_perda', motivos: expect.any(Array) });
    r = await t.como(t.gente.carla, 'POST', `/api/conversas/${c.id}/negocios/${tinta.id}/mover`, { para: 'perdido', perda: { motivo: 'preco' } });
    expect(r.statusCode, r.body).toBe(200);
    expect((r.json() as Visao).negocios.find((n) => n.id === tinta.id)).toMatchObject({ situacao: 'perdido' });
    expect((await t.buscar(c.id)).etapa).toBe('agendada');
    const perdas = await t.perdas!.doPeriodo(quinta(0), quinta(23), { empresaId: 'imperio' });
    expect(perdas.some((p) => p.conversaId === c.id && p.motivo === 'preco' && /Tintura/.test(p.detalhe ?? ''))).toBe(true);
    // Total da cliente: sem o perdido.
    expect((r.json() as Visao).total).toBe(548);
    // Nenhum desses movimentos moveu o cartão da conversa.
    expect((await t.repo.eventosEntre(quinta(0), quinta(23))).filter((e) => e.tipo === 'etapa_movida').length).toBe(movidasAntes);

    // Ganhar o principal move o cartão (gatilhos de sempre); os outros ficam onde estão.
    r = await t.como(t.gente.carla, 'POST', `/api/conversas/${c.id}/negocios/${principal.id}/mover`, { para: 'ganho' });
    expect(r.statusCode, r.body).toBe(200);
    expect((await t.buscar(c.id)).etapa).toBe('compareceu');
    const depois = (r.json() as Visao).negocios;
    expect(depois.find((n) => n.id === manut.id)).toMatchObject({ situacao: 'ganho' });
    expect(depois.find((n) => n.id === tinta.id)).toMatchObject({ situacao: 'perdido' });
    // Mudar valor de um não mexe no outro.
    r = await t.como(t.gente.carla, 'PATCH', `/api/conversas/${c.id}/negocios/${manut.id}`, { valor: 170 });
    expect((r.json() as Visao).negocios.find((n) => n.id === manut.id)!.valor).toBe(170);
    expect((r.json() as Visao).negocios.find((n) => n.principal)!.valor).toBe(389);
    // Quem não vê a conversa não vê os negócios.
    expect((await t.como(t.gente.rita, 'GET', `/api/conversas/${c.id}/negocios`)).statusCode).toBe(404);
  });

  it('máximo de negócios abertos por cliente', async () => {
    const t = await montar(amb);
    const c = await t.mary();
    await t.ligar({ maxAbertos: 2 });
    expect((await t.como(t.gente.carla, 'POST', `/api/conversas/${c.id}/negocios`, { nome: 'Manutenção' })).statusCode).toBe(201);
    const r = await t.como(t.gente.carla, 'POST', `/api/conversas/${c.id}/negocios`, { nome: 'Tintura' });
    expect(r.statusCode).toBe(409);
    expect(r.json().erro).toMatch(/máximo é 2/);
    expect((await t.negociosDe(c.id)).podeAbrir).toBe(false);
    // Nome vazio é recusado (zod).
    expect((await t.como(t.gente.carla, 'POST', `/api/conversas/${c.id}/negocios`, { nome: '   ' })).statusCode).toBe(400);
  });

  it('pós-venda: ao ganhar, abre sozinho o negócio de manutenção (configurável, sem repetir)', async () => {
    const t = await montar(amb);
    const c = await t.mary();
    await t.ligar({ posVenda: { ligado: true, nome: 'Manutenção', valor: 159 } });
    // A equipe move para Finalizado pelo Pipeline (o caminho de sempre).
    expect((await t.como(t.gente.carla, 'POST', `/api/conversas/${c.id}/funis/${t.sistema.id}`, { etapaId: t.etapasSistema.get('compareceu') })).statusCode).toBe(200);
    let v = await t.negociosDe(c.id);
    expect(v.negocios.map((n) => [n.principal, n.situacao, n.valor])).toEqual([
      [true, 'ganho', 389],
      [false, 'aberto', 159],
    ]);
    expect(v.negocios[1]).toMatchObject({ nome: 'Manutenção', etapa: { chaveSistema: 'em_conversa' } });
    // Ganhar de novo (voltou e finalizou) não abre outra manutenção enquanto a primeira está aberta.
    expect((await t.como(t.gente.carla, 'POST', `/api/conversas/${c.id}/funis/${t.sistema.id}`, { etapaId: t.etapasSistema.get('agendada') })).statusCode).toBe(200);
    expect((await t.como(t.gente.carla, 'POST', `/api/conversas/${c.id}/funis/${t.sistema.id}`, { etapaId: t.etapasSistema.get('compareceu') })).statusCode).toBe(200);
    v = await t.negociosDe(c.id);
    expect(v.negocios.filter((n) => n.nome === 'Manutenção')).toHaveLength(1);
  });

  it('principal: o sistema reabre a conversa → segue o negócio aberto; a equipe pode escolher o principal (sem disparar nada)', async () => {
    const t = await montar(amb);
    const c = await t.mary();
    await t.ligar();
    await t.como(t.gente.carla, 'POST', `/api/conversas/${c.id}/funis/${t.sistema.id}`, { etapaId: t.etapasSistema.get('compareceu') });
    const manut = ((await t.como(t.gente.carla, 'POST', `/api/conversas/${c.id}/negocios`, { nome: 'Manutenção', valor: 159 })).json() as Visao).negocios.find((n) => !n.principal)!;
    // A IA/agenda move a conversa (marcou a manutenção): quem vai para Agendado é a manutenção; a progressiva fica ganha.
    await t.sintonia.comConversa(c.id, async (cv) => {
      await t.funis.moverNoSistema(cv, 'agendada', { motivo: 'teste', por: 'IA' });
      await t.repo.salvarConversa(cv);
    });
    let v = await t.negociosDe(c.id);
    expect((await t.buscar(c.id)).etapa).toBe('agendada');
    expect(v.negocios.find((n) => n.id === manut.id)).toMatchObject({ principal: true, valor: 159, etapa: { chaveSistema: 'agendada' } });
    expect(v.negocios.find((n) => n.id !== manut.id)).toMatchObject({ principal: false, situacao: 'ganho', valor: 389 });
    // O valor do cartão acompanha o principal; a soma do quadro conta cada um na sua etapa.
    const q = await t.quadro();
    expect(t.coluna(q, 'agendada').valor).toBe(159);
    expect(t.coluna(q, 'compareceu').valor).toBe(389);

    // A equipe escolhe a progressiva como principal de novo: a conversa vai para Finalizado em silêncio.
    const antigo = v.negocios.find((n) => n.id !== manut.id)!;
    const movidas = (await t.repo.eventosEntre(quinta(0), quinta(23))).filter((e) => e.tipo === 'etapa_movida' || e.tipo === 'etapa_mudou').length;
    const r = await t.como(t.gente.carla, 'POST', `/api/conversas/${c.id}/negocios/${antigo.id}/principal`, {});
    expect(r.statusCode, r.body).toBe(200);
    v = r.json() as Visao;
    expect((await t.buscar(c.id)).etapa).toBe('compareceu');
    expect(v.negocios.find((n) => n.id === antigo.id)).toMatchObject({ principal: true, valor: 389 });
    expect(v.negocios.find((n) => n.id === manut.id)).toMatchObject({ principal: false, valor: 159, etapa: { chaveSistema: 'agendada' } });
    const eventos = await t.repo.eventosEntre(quinta(0), quinta(23));
    expect(eventos.filter((e) => e.tipo === 'etapa_movida' || e.tipo === 'etapa_mudou').length).toBe(movidas);
    expect(eventos.some((e) => e.tipo === 'negocio' && e.dados?.acao === 'principal')).toBe(true);
  });

  it('filtros por etapa da lista de Conversas consideram os negócios', async () => {
    const t = await montar(amb);
    const c = await t.mary();
    const outra = await t.conversa('norte', 'Danielly');
    const lista: ListaConversas = t.pool
      ? new ListaConversasPostgres(t.pool)
      : new ListaConversasMemoria({ repo: t.repo, etapasExtras: () => (t.armazemNegocios as ArmazemNegociosMemoria).etapasExtras('imperio') });
    const ctx = { escopo: { empresaId: 'imperio' } };
    const ids = async (etapas: string[]) => (await lista.pagina({ etapas }, ctx, 50)).conversas.map((x) => x.id);
    await t.como(t.gente.carla, 'POST', `/api/conversas/${outra.id}/funis/${t.sistema.id}`, { etapaId: t.etapasSistema.get('em_conversa') });
    await t.ligar();
    await t.como(t.gente.carla, 'POST', `/api/conversas/${c.id}/negocios`, { nome: 'Manutenção', valor: 159, etapaId: t.etapasSistema.get('reagendar') });
    expect(await ids(['reagendar'])).toEqual([c.id]);
    expect((await ids(['agendada'])).includes(c.id)).toBe(true);
    const cont = await lista.contagens({}, ctx);
    expect(cont.etapas.reagendar).toBe(1);
    expect(cont.etapas.agendada).toBe(1);
    // Desligado: o extra some do filtro e da contagem.
    await t.como(t.gente.gerenteNorte, 'PUT', '/api/negocios/config', { ligado: false });
    expect(await ids(['reagendar'])).toEqual([]);
    expect((await lista.contagens({}, ctx)).etapas.reagendar ?? 0).toBe(0);
  });

  it('a conversa que já existia vira 1 negócio com a etapa e o valor de hoje (migração 803)', async () => {
    const t = await montar(amb);
    const c = await t.mary();
    if (t.pool) {
      // Como se a migração rodasse agora num banco que já tinha a conversa.
      await t.pool.query('delete from sintonia.negocios');
      const sql = readFileSync(new URL('../db/migrations/803_varios_negocios.sql', import.meta.url), 'utf8');
      const cli = await t.pool.connect();
      try {
        await cli.query('begin');
        await cli.query(sql);
        await cli.query(sql); // idempotente
        await cli.query('commit');
      } finally {
        cli.release();
      }
      const { rows } = await t.pool.query('select etapa_id::text, valor::text, principal, criado_por from sintonia.negocios where conversa_id = $1', [c.id]);
      expect(rows).toEqual([{ etapa_id: t.etapasSistema.get('agendada'), valor: '389.00', principal: true, criado_por: 'migracao' }]);
    }
    const v = await t.negociosDe(c.id);
    expect(v.negocios).toHaveLength(1);
    expect(v.negocios[0]).toMatchObject({ principal: true, valor: 389, etapa: { id: t.etapasSistema.get('agendada') } });
    // As regras do funil leem a etapa da conversa (a do principal): continua Agendado.
    expect((await t.buscar(c.id)).etapa).toBe('agendada');
  });
});

describe('regras das etapas e IA', () => {
  const sistema = { sistema: true };
  const e = (id: string, chave: string | null, ordem: number, nome = id) => ({ id, nome, cor: '#000', ordem, chaveSistema: chave, empresaId: 'x', criadaPor: null, criadaEm: new Date(), funilId: 'f' });
  const etapas = [e('en', 'entrada', -1), e('ec', 'em_conversa', 1), e('re', 'reagendar', 2), e('ag', 'agendada', 4), e('fi', 'compareceu', 20), e('pe', 'perdida', 21)];

  it('próxima etapa, ganho e perdido', () => {
    expect(proximaEtapa(sistema, etapas, 'ec')?.id).toBe('ag');
    expect(proximaEtapa(sistema, etapas, 're')?.id).toBe('ag');
    expect(proximaEtapa(sistema, etapas, 'ag')?.id).toBe('fi');
    expect(proximaEtapa(sistema, etapas, 'fi')).toBeUndefined();
    expect(situacaoDa(sistema, etapas, 'fi')).toBe('ganho');
    expect(situacaoDa(sistema, etapas, 'pe')).toBe('perdido');
    const outro = { sistema: false };
    const vendas = [e('en', 'entrada', -1), e('a', null, 0, 'Contato'), e('b', null, 1, 'Proposta'), e('c', null, 2, 'Fechado'), e('d', null, 3, 'Perdido')];
    expect(proximaEtapa(outro, vendas, 'a')?.id).toBe('b');
    expect(situacaoDa(outro, vendas, 'c')).toBe('ganho');
    expect(situacaoDa(outro, vendas, 'd')).toBe('perdido');
  });

  it('configuração estragada volta ao padrão sem derrubar', () => {
    expect(normalizarConfig({ ligado: true, maxAbertos: 99, posVenda: { nome: '' } })).toMatchObject({ ligado: true, maxAbertos: 3, posVenda: { ligado: false, nome: 'Manutenção' } });
  });

  it('ferramenta abrir_negocio: sem tipo duplo depois do def(); desligado recusa; ligado pede a ação', async () => {
    // A API recusa ferramentas com campos de tipo duplo: nenhuma propriedade pode sobrar com type em lista (union count = 0).
    for (const f of [...FERRAMENTAS_CRM, ...FERRAMENTAS_LEITURA, ...FERRAMENTAS_ESCRITA, ...FERRAMENTAS_AGENDA_MUDAR]) {
      const props = (f.input_schema as { properties: Record<string, { type?: unknown; anyOf?: unknown }> }).properties;
      for (const [k, p] of Object.entries(props)) expect(Array.isArray(p.type) || p.anyOf ? `${f.name}.${k}` : '').toBe('');
    }
    expect((FERRAMENTA_NEGOCIO.input_schema as { required: string[] }).required).toEqual(['nome', 'motivo']);
    const conversa = { id: 'c1', empresaId: 'imperio', unidade: 'norte', etapa: 'agendada' } as unknown as Conversa;
    const crm = (ligado: boolean, podeAbrir = true) => ({
      funis: async () => [],
      ondeEsta: async () => [],
      motivosPerda: async () => [],
      produtos: async () => [{ id: 'p1', nome: 'Manutenção', tipo: 'servico' as const, categoria: null, preco: 159, duracaoMin: 60, descricao: '', temFoto: false }],
      documentos: async () => [],
      negocios: async () => ({ ligado, podeAbrir, maxAbertos: 3, negocios: [{ nome: 'Liso Infinito', etapa: 'Agendado', valor: 389, situacao: 'aberto', principal: true }] }),
    });
    const acoes: unknown[] = [];
    const rodar = (l: boolean, entrada: unknown, pode = true) => rodarFerramentaCrm('abrir_negocio', entrada, { conversa, agora: new Date(), acoes, podeEscrever: true, crm: crm(l, pode) });
    await expect(rodar(false, { nome: 'Manutenção', motivo: 'pediu', valor: null, produto_id: null })).rejects.toBeInstanceOf(RecusaFerramenta);
    await expect(rodar(true, { nome: 'Manutenção', motivo: 'pediu' }, false)).rejects.toThrow(/máximo/);
    expect(await rodar(true, { nome: 'Liso infinito', motivo: 'pediu' })).toMatch(/já tem/);
    expect(await rodar(true, { nome: 'Manutenção', motivo: 'pediu a da irmã', valor: null, produto_id: 'p1' })).toMatch(/^ok/);
    expect(acoes).toEqual([{ tipo: 'abrir_negocio', nome: 'Manutenção', valor: 159, produtoId: 'p1', motivo: 'pediu a da irmã' }]);
  });
});
