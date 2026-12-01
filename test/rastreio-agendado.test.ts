import Fastify from 'fastify';
import { describe, expect, it } from 'vitest';
import type pg from 'pg';
import { ArmazemMemoria, Conexoes } from '../src/conexoes/conexoes.js';
import { Cofre } from '../src/conexoes/cofre.js';
import type { Conversa } from '../src/domain.js';
import { ArmazemFunisMemoria, Funis } from '../src/funis/funis.js';
import { observarEventos } from '../src/notificacoes/notificador.js';
import { ArmazemRastreioMemoria, ArmazemRastreioPostgres, type ArmazemRastreio, type Origem } from '../src/rastreio/armazem.js';
import { Capi, dadosDaCliente, normalizarCep, normalizarCidade, normalizarEstado, normalizarNascimento, normalizarTelefone, partesDoNome, sha256 } from '../src/rastreio/capi.js';
import { agendamentosDaLead, FonteCriativosMemoria, FonteCriativosPostgres, resumirCriativos, type FonteCriativos, type LeadCriativo } from '../src/rastreio/criativos.js';
import { contasDeAnuncios } from '../src/rastreio/meta-ads.js';
import { Rastreio } from '../src/rastreio/rastreio.js';
import { AgendamentoMensagem } from '../src/funis/agendamento-mensagem.js';
import { ambientes as ambientesFunis, montarFunis } from './funis-ambiente.js';
import { configCapiDe, registrarRastreio } from '../src/rastreio/rotas.js';
import { RepositorioPostgres } from '../src/store/postgres.js';
import { RepositorioMemoria, type Repositorio } from '../src/store/repositorio.js';
import { ArmazemTagsMemoria, Tags } from '../src/tags/tags.js';
import { bahia } from '../src/util/tempo.js';
import { poolDeTeste, temPostgres } from './repos.js';

/**
 * rastreio-agendado: evento de Agendado para a Meta (uma vez por agendamento), dados da cliente em hash,
 * fila com nova tentativa, reorganização em silêncio sem evento, webhook lead.agendou e a Central de criativos.
 * Nada chama a Meta de verdade: o fetch é falso.
 */

const CTWA = 'ARAkLkA8rmlFeiCktEJQ-ctwa-de-teste';

describe('Normalização e hash (padrão da Meta)', () => {
  it('telefone, e-mail, nome, cidade, estado, CEP, nascimento', () => {
    expect(normalizarTelefone('(71) 98812-4471')).toBe('5571988124471');
    expect(normalizarTelefone('+55 71 98812-4471')).toBe('5571988124471');
    expect(partesDoNome('  Maria Valéry dos Santos 💙 ')).toEqual({ fn: 'maria', ln: 'santos' });
    expect(partesDoNome('Ana')).toEqual({ fn: 'ana' });
    expect(partesDoNome('D\'Ávila-Souza, Júlia'.split(',').reverse().join(' '))).toEqual({ fn: 'júlia', ln: 'souza' });
    expect(partesDoNome('🙂 ...')).toEqual({});
    expect(normalizarCidade('Feira de Santana')).toBe('feiradesantana');
    expect(normalizarCidade('São Paulo')).toBe('saopaulo');
    expect(normalizarEstado('Bahia')).toBe('ba');
    expect(normalizarEstado('SP')).toBe('sp');
    expect(normalizarEstado('São Paulo')).toBe('sp');
    expect(normalizarCep('40.000-123')).toBe('40000123');
    expect(normalizarNascimento('1990-03-07')).toBe('19900307');
    expect(normalizarNascimento('07/03/1990')).toBe('19900307');
    expect(normalizarNascimento('março')).toBeUndefined();
  });

  it('user_data: tudo em SHA-256 (menos fbc), país pelo DDI, sem telefone para Instagram', () => {
    const o: Origem = { canal: 'link', origemPor: 'automatico', em: new Date(1_762_000_000_000), fbclid: 'IwAR1' };
    const ud = dadosDaCliente({ id: 'c1', telefone: '5571988124471', nome: 'Marina Souza', canalId: 'imperio-norte' }, { email: ' Marina@Exemplo.com ', cidade: 'Salvador', estado: 'Bahia', cep: '40000-000', nascimento: '1990-03-07' }, o);
    expect(ud).toEqual({
      ph: [sha256('5571988124471')], em: [sha256('marina@exemplo.com')], fn: [sha256('marina')], ln: [sha256('souza')],
      ct: [sha256('salvador')], st: [sha256('ba')], zp: [sha256('40000000')], db: [sha256('19900307')], country: [sha256('br')],
      external_id: [sha256('c1')], fbc: 'fb.1.1762000000000.IwAR1',
    });
    expect(Object.values(ud).flat().every((v) => typeof v === 'string' && (/^[0-9a-f]{64}$/.test(v) || v.startsWith('fb.1.')))).toBe(true);
    // Conversa do Instagram: o "telefone" é o id da rede, não vai como ph (nem país).
    const ig = dadosDaCliente({ id: 'c2', telefone: '17841400000000000', nome: 'Paula', canalId: 'ig-123' }, {});
    expect(ig.ph).toBeUndefined();
    expect(ig.country).toBeUndefined();
    expect(ig.fn).toEqual([sha256('paula')]);
  });
});

// ---------------------------------------------------------------- ambiente

interface Amb {
  nome: string;
  criar(): Promise<{ repo: Repositorio; armazem: ArmazemRastreio; pool?: pg.Pool }>;
}
const ambientes: Amb[] = [
  { nome: 'memória', criar: async () => ({ repo: new RepositorioMemoria(), armazem: new ArmazemRastreioMemoria() }) },
  ...(temPostgres ? [{ nome: 'postgres', criar: async () => { const pool = await poolDeTeste(); return { repo: new RepositorioPostgres(pool), armazem: new ArmazemRastreioPostgres(pool), pool }; } }] : []),
];

async function montar(amb: Amb, o: { respostas?: Array<{ status: number; corpo: unknown } | Error>; capi?: Record<string, string>; cartao?: Map<string, number> } = {}) {
  const { repo, armazem, pool } = await amb.criar();
  const relogio = { t: bahia(2026, 12, 1, 10) };
  const agora = () => relogio.t;
  const conexoes = new Conexoes(new ArmazemMemoria(), new Cofre('s'));
  await conexoes.carregar();
  await conexoes.salvar({ capiLigado: '1', capiDatasetId: '987654321', capiToken: 'TOKEN-CAPI', capiWabaId: '102290129340398', capiVersao: 'v27.0', ...(o.capi ?? {}) }, 'teste');
  const envios: Array<{ url: string; corpo: { data: Array<Record<string, unknown>>; test_event_code?: string } }> = [];
  const respostas = o.respostas ?? [];
  const fetchFalso = (async (url: string, init?: RequestInit) => {
    envios.push({ url, corpo: JSON.parse(String(init?.body ?? '{}')) });
    const r = respostas.shift() ?? { status: 200, corpo: { events_received: 1 } };
    if (r instanceof Error) throw r;
    return new Response(JSON.stringify(r.corpo), { status: r.status });
  }) as typeof fetch;
  const webhooks: Array<{ conversaId: string; dados: Record<string, unknown> }> = [];
  const logs: Array<{ msg: string; extra?: unknown }> = [];
  const cartao = o.cartao ?? new Map<string, number>();
  const capi = new Capi({
    armazem,
    config: () => configCapiDe(conexoes),
    buscarConversa: (id) => repo.buscarConversa(id),
    ficha: async () => ({ email: 'marina@exemplo.com', cidade: 'Salvador', estado: 'BA' }),
    valorCartao: async (id) => cartao.get(id) ?? null,
    precoServico: async (s) => (s.toLowerCase() === 'progressiva' ? 250 : undefined),
    webhookAgendou: async (c, dados) => void webhooks.push({ conversaId: c.id, dados }),
    agora,
    fetchFn: fetchFalso,
    log: (msg, extra) => void logs.push({ msg, extra }),
  });
  observarEventos(repo, (e) => capi.aoEvento(e));
  const rastreio = new Rastreio({ armazem, empresaId: 'imperio', capi, agora });
  const nova = async (tel = '5571988124471', origem?: Partial<Origem> | null) => {
    const c = (await repo.buscarOuCriarConversa({ empresaId: 'imperio', unidade: 'norte', canalId: 'imperio-norte', telefone: tel, nome: 'Marina Souza', agora: relogio.t })).conversa;
    if (origem !== null) await armazem.gravarOrigem(c.id, 'primeiro', { canal: 'anuncio_meta', origemPor: 'automatico', em: relogio.t, adId: '111', ctwaClid: CTWA, campaignNome: 'Progressiva Dez', ...(origem ?? {}) }, 'se_vazio');
    return c;
  };
  const ev = (tipo: string, c: Conversa, dados: Record<string, unknown>) => repo.registrarEvento({ tipo: tipo as never, conversaId: c.id, unidade: 'norte', em: relogio.t, dados });
  const enviados = () => envios.filter((e) => e.url.includes('/events?')).map((e) => e.corpo.data[0]!);
  const pronto = async () => {
    await new Promise((r) => setTimeout(r, 20));
    await capi.ocioso();
  };
  return { repo, armazem, pool, conexoes, capi, rastreio, relogio, nova, ev, enviados, envios, webhooks, logs, pronto, fetchFalso, cartao };
}

describe.each(ambientes)('Agendado para a Meta ($nome)', (amb) => {
  it('uma vez por agendamento: IA + etapa juntas, equipe repetindo, mensagem de confirmação e remarcação não duplicam', async () => {
    const x = await montar(amb);
    const c = await x.nova();
    const inicio = bahia(2026, 12, 5, 14).toISOString();
    // O motor: primeiro a etapa (motivo agendamento_criado), depois o agendamento da IA com o horário.
    await x.ev('etapa_mudou', c, { de: 'em_conversa', para: 'agendada', motivo: 'agendamento_criado' });
    await x.ev('agendamento_ia', c, { inicio, servico: 'Progressiva' });
    await x.pronto();
    // Mesmo horário de novo (equipe, a mensagem "Agendamento confirmado" da outra regra): nada sai.
    await x.ev('agendamento_equipe', c, { inicio, servico: 'Progressiva' });
    await x.ev('agendamento_mensagem', c, { inicio, servico: 'Progressiva', silencio: true });
    // Moveram para Agendado à mão com o horário ainda pela frente: é o mesmo agendamento.
    await x.ev('etapa_mudou', c, { de: 'reagendar', para: 'agendada', motivo: 'manual' });
    // Remarcou: não é agendamento novo.
    await x.ev('agendamento_ia', c, { inicio: bahia(2026, 12, 6, 14).toISOString(), remarcadoDe: 'ag-1' });
    await x.pronto();
    await x.capi.tick();
    const ags = x.enviados().filter((e) => e.event_id !== undefined && String(e.event_id).startsWith('sintonia-agendada'));
    expect(ags).toHaveLength(1);
    expect(ags[0]!.event_id).toBe(`sintonia-agendada-${c.id}-20261205`);
    expect(await x.armazem.agendamentosDe(c.id, 10)).toHaveLength(1);
    expect(x.webhooks).toHaveLength(1);

    // Dias depois, depois do horário: um agendamento novo é outro evento.
    x.relogio.t = bahia(2026, 12, 10, 9);
    await x.ev('agendamento_equipe', c, { inicio: bahia(2026, 12, 12, 10).toISOString(), servico: 'Botox', valor: 180 });
    await x.pronto();
    const ids = x.enviados().map((e) => String(e.event_id)).filter((i) => i.startsWith('sintonia-agendada'));
    expect(ids).toEqual([`sintonia-agendada-${c.id}-20261205`, `sintonia-agendada-${c.id}-20261212`]);
    // O gancho direto (outra regra) para o mesmo horário também não duplica.
    expect(await x.rastreio.aoAgendar(c, { inicio: bahia(2026, 12, 12, 10), por: 'mensagem' })).toMatchObject({ novo: false, motivo: 'ja_registrado' });
    // Logs só com contagens/situação: nada de telefone, nome ou e-mail.
    const tudo = JSON.stringify(x.logs);
    expect(tudo).not.toMatch(/5571988124471|marina|Marina/);
  });

  it('payload com ctwa_clid (business_messaging) e sem ctwa_clid (Schedule, chat, dados em hash, valor da tabela)', async () => {
    const x = await montar(amb);
    const anuncio = await x.nova('5571988124471');
    await x.rastreio.aoAgendar(anuncio, { inicio: bahia(2026, 12, 5, 14), servico: 'Progressiva', por: 'ia' });
    const link = await x.nova('5571977776666', { canal: 'link', ctwaClid: undefined, adId: undefined, fbclid: 'IwAR9', utmCampaign: 'Bio' });
    await x.rastreio.aoAgendar(link, { inicio: bahia(2026, 12, 6, 9), servico: 'Progressiva', por: 'equipe' });
    await x.pronto();
    const [bm, padrao] = x.enviados();
    expect(bm).toMatchObject({
      event_name: 'OrderCreated', action_source: 'business_messaging', messaging_channel: 'whatsapp', event_id: `sintonia-agendada-${anuncio.id}-20261205`,
      user_data: { whatsapp_business_account_id: '102290129340398', ctwa_clid: CTWA }, custom_data: { currency: 'BRL', value: 250, content_name: 'Progressiva' },
    });
    expect((bm!.user_data as Record<string, unknown>).ph).toBeUndefined();
    expect(padrao).toMatchObject({ event_name: 'Schedule', action_source: 'chat', custom_data: { currency: 'BRL', value: 250, content_name: 'Progressiva' } });
    const ud = padrao!.user_data as Record<string, unknown>;
    expect(ud).toMatchObject({ ph: [sha256('5571977776666')], em: [sha256('marina@exemplo.com')], fn: [sha256('marina')], ln: [sha256('souza')], ct: [sha256('salvador')], st: [sha256('ba')], country: [sha256('br')], external_id: [sha256(link.id)] });
    expect(ud.fbc).toMatch(/^fb\.1\.\d{13}\.IwAR9$/);
    // Sem nome de evento para mensagem: o anúncio de WhatsApp vai pelo caminho padrão (Schedule).
    const eventos = configCapiDe(x.conexoes).eventos;
    await x.conexoes.salvar({ capiEventos: JSON.stringify({ ...eventos, agendada: { ...eventos.agendada, mensagem: '' } }) }, 'teste');
    const outra = await x.nova('5571966665555');
    await x.rastreio.aoAgendar(outra, { inicio: bahia(2026, 12, 7, 9) });
    await x.pronto();
    expect(x.enviados()[2]).toMatchObject({ event_name: 'Schedule', action_source: 'chat' });
    // Webhook lead.agendou: o anúncio que trouxe (ctwa_clid), o e-mail e o agendamento.
    expect(x.webhooks[0]!.dados).toMatchObject({ email: 'marina@exemplo.com', origem: { canal: 'anuncio_meta', adId: '111', ctwaClid: CTWA, campanha: 'Progressiva Dez' }, agendamento: { servico: 'Progressiva', valor: 250, por: 'ia' }, capi: { naFila: true } });
  });

  it('todas as conversas (padrão) x só anúncio; desligada: registra para a Central, não manda para a Meta', async () => {
    const x = await montar(amb);
    const org = await x.nova('5571955554444', null);
    await x.ev('etapa_mudou', org, { de: 'em_conversa', para: 'agendada', motivo: 'manual' });
    await x.pronto();
    expect(x.enviados()).toHaveLength(1);
    expect(x.enviados()[0]).toMatchObject({ event_name: 'Schedule', action_source: 'chat', event_id: `sintonia-agendada-${org.id}-m20261201` });

    const y = await montar(amb, { capi: { capiTodos: '0' } });
    const org2 = await y.nova('5571944443333', null);
    expect(await y.rastreio.aoAgendar(org2, { por: 'equipe' })).toMatchObject({ novo: true, naFila: false });
    const z = await montar(amb, { capi: { capiLigado: '0' } });
    const ad = await z.nova();
    expect(await z.rastreio.aoAgendar(ad, { inicio: bahia(2026, 12, 3, 9) })).toMatchObject({ novo: true, naFila: false });
    await z.pronto();
    expect(z.enviados()).toHaveLength(0);
    expect(await z.armazem.eventosCapi(10)).toHaveLength(0);
    expect((await z.armazem.agendamentosDe(ad.id, 5))[0]).toMatchObject({ capi: 'fora' });
  });

  it('fila: a Meta fora do ar → nova tentativa com espera; nunca segura quem agendou', async () => {
    const x = await montar(amb, { respostas: [new Error('ECONNRESET'), { status: 503, corpo: {} }, { status: 200, corpo: { events_received: 1 } }] });
    const c = await x.nova();
    const r = await x.rastreio.aoAgendar(c, { inicio: bahia(2026, 12, 5, 14) });
    expect(r).toMatchObject({ novo: true, naFila: true });
    await x.pronto();
    let [e] = await x.armazem.eventosCapi(1);
    expect(e).toMatchObject({ nome: 'OrderCreated', situacao: 'pendente', tentativas: 1 });
    x.relogio.t = new Date(x.relogio.t.getTime() + 61_000);
    await x.capi.tick();
    [e] = await x.armazem.eventosCapi(1);
    expect(e).toMatchObject({ situacao: 'pendente', tentativas: 2 });
    x.relogio.t = new Date(x.relogio.t.getTime() + 6 * 60_000);
    await x.capi.tick();
    [e] = await x.armazem.eventosCapi(1);
    expect(e).toMatchObject({ situacao: 'enviado', tentativas: 3 });
    expect(x.logs.some((l) => l.msg === 'API de Conversões: envios')).toBe(true);
  });

  it('Finalizado: Purchase só com valor (cartão > agendamento > padrão), na loja (physical_store)', async () => {
    const cartao = new Map<string, number>();
    const x = await montar(amb, { cartao, capi: { capiEventos: JSON.stringify({ compareceu: { ligado: true, site: 'Purchase', mensagem: '' } }) } });
    const semValor = await x.nova('5571911110000', null);
    // A ficha deste ambiente não tem valor e não há valor padrão: não manda.
    await x.ev('etapa_mudou', semValor, { de: 'agendada', para: 'compareceu' });
    await x.pronto();
    expect(x.enviados().filter((e) => e.event_name === 'Purchase')).toHaveLength(0);
    expect(x.logs.some((l) => /sem valor/.test(l.msg))).toBe(true);

    const comCartao = await x.nova('5571922220000', null);
    cartao.set(comCartao.id, 480);
    await x.ev('etapa_mudou', comCartao, { de: 'agendada', para: 'compareceu' });
    const doAgendamento = await x.nova('5571933330000', null);
    await x.rastreio.aoAgendar(doAgendamento, { inicio: bahia(2026, 12, 1, 15), servico: 'Progressiva' });
    await x.ev('etapa_mudou', doAgendamento, { de: 'agendada', para: 'compareceu' });
    await x.pronto();
    const compras = x.enviados().filter((e) => e.event_name === 'Purchase');
    expect(compras.map((e) => (e.custom_data as { value: number }).value).sort()).toEqual([250, 480]);
    expect(compras.every((e) => e.action_source === 'physical_store')).toBe(true);
    expect(compras.find((e) => (e.custom_data as { value: number }).value === 480)!.event_id).toBe(`sintonia-compareceu-${comCartao.id}-20261201`);
  });

  it('reorganização em silêncio NÃO manda evento (nem retroativo); mover à mão manda', async () => {
    const x = await montar(amb);
    const armazemTags = new ArmazemTagsMemoria(() => x.repo.listarConversas());
    const tags = new Tags(armazemTags, 'imperio', () => x.relogio.t);
    const comConversa = async <T,>(id: string, fn: (c: Conversa) => Promise<T>) => {
      const c = await x.repo.buscarConversa(id);
      if (!c) return undefined;
      const r = await fn(c);
      await x.repo.salvarConversa(c);
      return r;
    };
    const funis = new Funis({ armazem: new ArmazemFunisMemoria(x.repo, armazemTags), armazemTags, tags, repo: x.repo, empresaId: 'imperio', agora: () => x.relogio.t, comConversa });
    const silenciosa = await x.nova('5571900001111');
    const manual = await x.nova('5571900002222');
    await funis.sincronizarSistema();
    await comConversa(silenciosa.id, (c) => funis.moverNoSistema(c, 'agendada', { motivo: 'reorganizacao_ia', por: 'IA da Sintonia', silencio: { dados: { porque: 'tem horário' } } }));
    await x.pronto();
    expect((await x.repo.buscarConversa(silenciosa.id))!.etapa).toBe('agendada');
    expect(await x.armazem.agendamentosDe(silenciosa.id, 5)).toHaveLength(0);
    expect(x.enviados()).toHaveLength(0);
    // Mover à mão (pela tela) para Agendado: aí sim.
    const funil = (await funis.listar()).find((f) => f.sistema)!;
    const agendado = (await funis.etapas(funil.id)).find((e) => e.chaveSistema === 'agendada')!;
    await funis.mover(manual.id, funil.id, agendado.id, { nome: 'Bruno' });
    await x.pronto();
    expect(x.enviados()).toHaveLength(1);
    expect((await x.armazem.agendamentosDe(manual.id, 5))[0]).toMatchObject({ por: 'etapa', capi: 'fila' });
  });

  it('evento de teste: Agendado (Schedule) com o test_event_code, mesmo com o envio desligado', async () => {
    const x = await montar(amb, { capi: { capiLigado: '0', capiTesteCodigo: 'TEST777' } });
    const e = await x.capi.enviarTeste();
    expect(e.situacao).toBe('enviado');
    expect(x.envios[0]!.corpo).toMatchObject({ test_event_code: 'TEST777', data: [{ event_name: 'Schedule', action_source: 'chat' }] });
    expect(x.envios[0]!.url).toBe('https://graph.facebook.com/v27.0/987654321/events?access_token=TOKEN-CAPI');
  });
});

// ---------------------------------------------------------------- Central de criativos

describe('Central de criativos: agendamentos e custo por agendamento', () => {
  const o = (adId: string): Origem => ({ canal: 'anuncio_meta', origemPor: 'automatico', em: bahia(2026, 11, 20), adId, anuncioTitulo: `Anúncio ${adId}`, campaignId: 'c1', campaignNome: 'Dez' });
  const lead = (id: string, adId: string, x: Partial<LeadCriativo> = {}): LeadCriativo => ({ conversaId: id, unidade: 'norte', origem: o(adId), agendamentos: [], etapaAgendou: false, compareceu: false, ganho: false, valorCartao: null, ...x });

  it('leads, agendamentos (horários), finalizados, valor e custo por agendamento', () => {
    const leads = [
      lead('a', '111', { agendamentosRastreio: 2, etapaAgendou: true }), // agendou duas vezes
      lead('b', '111', { compareceu: true, valorCartao: 400, agendamentosRastreio: 1 }),
      lead('c', '111'),
      lead('d', '222', { etapaAgendou: true }), // passou por Agendado (registro antigo): conta 1
    ];
    expect(agendamentosDaLead(leads[0]!)).toBe(2);
    expect(agendamentosDaLead(leads[3]!)).toBe(1);
    const r = resumirCriativos(leads, { insights: [{ adId: '111', gasto: 300, impressoes: 10_000, cliques: 100 }, { adId: '222', gasto: 50, impressoes: 1000, cliques: 10 }], ordem: 'agendamentos' });
    expect(r.criativos.map((c) => c.adId)).toEqual(['111', '222']);
    expect(r.criativos[0]).toMatchObject({ leads: 3, agendaram: 2, agendamentos: 3, vendas: 1, valor: 400, gasto: 300, custoLead: 100, custoAgendamento: 100, custoVenda: 300 });
    expect(r.criativos[1]).toMatchObject({ leads: 1, agendamentos: 1, custoAgendamento: 50 });
    expect(r.totais).toMatchObject({ leads: 4, agendaram: 3, agendamentos: 4, vendas: 1, gasto: 350, custoAgendamento: 87.5 });
    // Sem conta de anúncios: sem custo.
    expect(resumirCriativos(leads).criativos[0]).toMatchObject({ agendamentos: 3, custoAgendamento: null });
  });

  it.each(ambientes)('fonte conta os agendamentos registrados depois da chegada ($nome) e a rota mostra o que falta conectar', async (amb) => {
    const { repo, armazem, pool } = await amb.criar();
    const fonte: FonteCriativos = pool ? new FonteCriativosPostgres(pool) : new FonteCriativosMemoria(repo, armazem);
    const DIA = bahia(2026, 11, 20, 10);
    const c = (await repo.buscarOuCriarConversa({ empresaId: 'imperio', unidade: 'norte', canalId: 'imperio-norte', telefone: '5571900000001', agora: DIA })).conversa;
    await armazem.gravarOrigem(c.id, 'primeiro', { ...o('111'), em: DIA }, 'se_vazio');
    const reg = (id: string, em: Date) => armazem.registrarAgendamento({ eventId: id, conversaId: c.id, em, por: 'ia', capi: 'fora' });
    await reg('antes', new Date(DIA.getTime() - 86_400_000)); // antes de chegar pelo anúncio: não conta
    await reg('ag-1', new Date(DIA.getTime() + 3600_000));
    await reg('ag-2', new Date(DIA.getTime() + 5 * 86_400_000));
    expect(await reg('ag-2', new Date())).toBe(false); // event_id fixo: não duplica
    const leads = await fonte.carregar(bahia(2026, 11, 1), bahia(2026, 12, 1), { empresaId: 'imperio' });
    expect(leads[0]).toMatchObject({ conversaId: c.id, agendamentosRastreio: 2 });

    // Rota: nada conectado → "Não conectado: falta ..." sem segredo nenhum.
    const conexoes = new Conexoes(new ArmazemMemoria(), new Cofre('s'));
    await conexoes.carregar();
    const app = Fastify();
    const capi = new Capi({ armazem, config: () => configCapiDe(conexoes), buscarConversa: (id) => repo.buscarConversa(id) });
    registrarRastreio(app, { repo, rastreio: new Rastreio({ armazem, empresaId: 'imperio', capi }), capi, conexoes, empresaId: 'imperio', agora: () => bahia(2026, 11, 30, 12), criativos: fonte, precos: async () => [] });
    const r = (await app.inject({ method: 'GET', url: '/api/rastreio/criativos?periodo=mes' })).json();
    expect(r.criativos[0]).toMatchObject({ adId: '111', leads: 1, agendamentos: 2, agendaram: 1 });
    expect(r.rastreio).toMatchObject({ conversoes: { estado: 'faltando', texto: 'Falta o Dataset (Pixel) ID e o token de acesso.' }, anuncios: { estado: 'faltando' }, ligado: false, todos: true });
    // Liga com o token: a resposta não devolve o token.
    await app.inject({ method: 'PUT', url: '/api/rastreio/capi', payload: { datasetId: '987654321', token: 'TOKEN-SECRETO-1234', ligado: true, todos: false, vendaOnde: 'conversa' } });
    const depois = await app.inject({ method: 'GET', url: '/api/rastreio/criativos?periodo=mes' });
    expect(depois.json().rastreio).toMatchObject({ conversoes: { estado: 'ok' }, ligado: true, todos: false });
    expect(depois.body).not.toContain('TOKEN-SECRETO');
    expect(configCapiDe(conexoes)).toMatchObject({ todos: false, vendaOnde: 'conversa' });
  });

  it('várias contas de anúncios (uma por unidade): soma o gasto em real; conta em dólar fica fora do custo', async () => {
    expect(contasDeAnuncios('act_3114749852088802, 1572348777700646\nhttps://adsmanager.facebook.com/adsmanager/manage/campaigns?act=1062146496422480&x=1, 1572348777700646')).toEqual(['3114749852088802', '1572348777700646', '1062146496422480']);
    const repo = new RepositorioMemoria();
    const armazem = new ArmazemRastreioMemoria();
    const c = (await repo.buscarOuCriarConversa({ empresaId: 'imperio', unidade: 'norte', canalId: 'imperio-norte', telefone: '5571900000001', agora: bahia(2026, 11, 20, 10) })).conversa;
    await armazem.gravarOrigem(c.id, 'primeiro', o('111'), 'se_vazio');
    await armazem.registrarAgendamento({ eventId: 'a1', conversaId: c.id, em: bahia(2026, 11, 20, 12), por: 'ia', capi: 'fora' });
    const conexoes = new Conexoes(new ArmazemMemoria(), new Cofre('s'));
    await conexoes.carregar();
    const lidas: string[] = [];
    const fetchFalso = (async (url: string) => {
      lidas.push(url);
      if (url.includes('act_111111/insights')) return Response.json({ data: [{ ad_id: '111', spend: '120', impressions: '1000', inline_link_clicks: '10', account_currency: 'BRL' }] });
      if (url.includes('act_222222/insights')) return Response.json({ data: [{ ad_id: '999', spend: '50', impressions: '500', inline_link_clicks: '5', account_currency: 'USD' }] });
      return Response.json({});
    }) as typeof fetch;
    const app = Fastify();
    const capi = new Capi({ armazem, config: () => configCapiDe(conexoes), buscarConversa: (id) => repo.buscarConversa(id) });
    registrarRastreio(app, { repo, rastreio: new Rastreio({ armazem, empresaId: 'imperio', capi }), capi, conexoes, empresaId: 'imperio', agora: () => bahia(2026, 11, 30, 12), criativos: new FonteCriativosMemoria(repo, armazem), precos: async () => [], fetchFn: fetchFalso });
    const put = await app.inject({ method: 'PUT', url: '/api/rastreio/capi', payload: { adsToken: 'TOKEN-ADS', adsConta: 'act_111111, 222222' } });
    expect(put.json().adsConta).toBe('111111,222222');
    expect((await app.inject({ method: 'PUT', url: '/api/rastreio/capi', payload: { adsConta: 'abc' } })).statusCode).toBe(400);
    const r = (await app.inject({ method: 'GET', url: '/api/rastreio/criativos?periodo=mes' })).json();
    expect(lidas.filter((u) => u.includes('/insights?'))).toHaveLength(2);
    expect(r.meta).toMatchObject({ conectada: true, foraDoReal: 1 });
    expect(r.criativos).toHaveLength(1);
    expect(r.criativos[0]).toMatchObject({ adId: '111', gasto: 120, agendamentos: 1, custoAgendamento: 120 });
  });
});

describe.each(ambientesFunis)('"Agendamento confirmado" (em silêncio) também vai para a Meta ($nome)', (amb) => {
  it('a mensagem padrão da equipe move em silêncio e o Schedule sai uma vez, com o horário da mensagem', async () => {
    let servico: AgendamentoMensagem | undefined;
    const m = await montarFunis(amb, {
      unidadesQueAgendam: () => [{ id: 'norte', nome: 'Salvador Norte' }, { id: 'sumare', nome: 'Sumaré' }],
      mensagemEquipe: async (c, x) => void (await servico!.aoMensagemEquipe(c, x)),
    });
    const armazem = new ArmazemRastreioMemoria();
    const conexoes = new Conexoes(new ArmazemMemoria(), new Cofre('s'));
    await conexoes.carregar();
    await conexoes.salvar({ capiLigado: '1', capiDatasetId: '987654321', capiToken: 'TOKEN-CAPI' }, 'teste');
    const envios: Array<Record<string, unknown>> = [];
    const capi = new Capi({
      armazem, config: () => configCapiDe(conexoes), buscarConversa: (id) => m.repo.buscarConversa(id), agora: () => m.relogio.t,
      fetchFn: (async (_u: string, init?: RequestInit) => { envios.push(JSON.parse(String(init?.body)).data[0]); return Response.json({ events_received: 1 }); }) as typeof fetch,
    });
    observarEventos(m.repo, (e) => capi.aoEvento(e));
    servico = new AgendamentoMensagem({
      empresaId: 'imperio', config: async () => (await m.regras.config()).agendamentoMensagem, funis: m.funis, repo: m.repo,
      unidades: () => [{ id: 'norte', nomes: ['Salvador Norte'] }, { id: 'sumare', nomes: ['Sumaré'] }], agora: () => m.relogio.t,
    });
    const c = await m.conversa('norte', 'Ana Paula', 'Oi, quero agendar uma progressiva');
    m.avancar(1);
    await m.escreve(c, 'Agendamento confirmado 👑\n📅 Data: 30/11\n⏰ Horário: 14h\n📍 Unidade: Sumaré\n💆‍♀️ Serviço: Progressiva', true);
    await new Promise((r) => setTimeout(r, 30));
    await capi.ocioso();
    expect((await m.buscar(c.id)).etapa).toBe('agendada');
    // A mesma mensagem de novo (reenviada) não duplica.
    m.avancar(1);
    await m.escreve(c, 'Agendamento confirmado 👑\n📅 Data: 30/11\n⏰ Horário: 14h\n📍 Unidade: Sumaré', true);
    await new Promise((r) => setTimeout(r, 30));
    await capi.ocioso();
    expect(envios).toHaveLength(1);
    expect(envios[0]).toMatchObject({ event_name: 'Schedule', action_source: 'chat', event_id: `sintonia-agendada-${c.id}-20261130`, custom_data: { content_name: 'Progressiva' } });
    expect((await armazem.agendamentosDe(c.id, 5))[0]).toMatchObject({ por: 'mensagem', capi: 'fila', servico: 'Progressiva' });
  });
});
