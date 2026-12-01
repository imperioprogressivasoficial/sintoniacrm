import { describe, expect, it } from 'vitest';
import { ListaConversasMemoria, ListaConversasPostgres, type ContextoLista } from '../src/conversa/lista-filtrada.js';
import type { Conversa } from '../src/domain.js';
import { ArmazemNotaMemoria, ArmazemNotaPostgres, type ArmazemNota } from '../src/nota-lead/armazem.js';
import { NotaLead } from '../src/nota-lead/nota-lead.js';
import { combinar, tempoMedioResposta, temperaturaPorRegra } from '../src/nota-lead/temperatura.js';
import { CONFIG_NOTA_PADRAO, normalizarConfig } from '../src/nota-lead/tipos.js';
import { ArmazemRastreioMemoria, ArmazemRastreioPostgres, type ArmazemRastreio } from '../src/rastreio/armazem.js';
import { ArmazemConfigOrigemMemoria, ArmazemConfigOrigemPostgres, ServicoOrigemPadrao } from '../src/rastreio/origem-padrao.js';
import { Rastreio } from '../src/rastreio/rastreio.js';
import { RepositorioPostgres } from '../src/store/postgres.js';
import { RepositorioMemoria, type Repositorio } from '../src/store/repositorio.js';
import { RotinasUnicasMemoria, RotinasUnicasPostgres, type RotinasUnicas } from '../src/util/rotina-unica.js';
import { ambientes as ambientesFunis, montarFunis } from './funis-ambiente.js';
import { poolDeTeste, temPostgres } from './repos.js';

/*
 * origem-temperatura (dono 01/12): origem automática (sem sinal = "Estabelecimento", editável; a mão vence) e
 * temperatura automática por regra (responde rápido esquenta, sumiu esfria, agendou é quente, "não quero" é frio),
 * com a IA refinando quando existe; filtro Quente/Morno/Frio na lista e no Pipeline; rodada inicial em silêncio.
 */

const EMPRESA = 'imperio';
const MIN = 60_000;
const HORA = 60 * MIN;
const DIA = 24 * HORA;
const AGORA = new Date('2026-12-01T15:00:00Z');

type Autor = 'cliente' | 'equipe' | 'ia';
/** Mensagens a partir de [autor, texto, minutos antes de AGORA]. */
const msgs = (...l: Array<[Autor, string, number]>) => l.map(([autor, texto, antes]) => ({ autor, texto, em: new Date(AGORA.getTime() - antes * MIN) }));
const regra = (l: ReturnType<typeof msgs>, etapa: Conversa['etapa'] = 'em_conversa') => temperaturaPorRegra({ conversa: { etapa }, mensagens: l, agora: AGORA, cfg: CONFIG_NOTA_PADRAO })!;
const calor = (nota: number) => (nota >= CONFIG_NOTA_PADRAO.quente ? 'quente' : nota >= CONFIG_NOTA_PADRAO.morno ? 'morno' : 'frio');

describe('temperatura por regra (sem IA)', () => {
  it('mede o tempo médio que a cliente leva para responder a loja', () => {
    expect(tempoMedioResposta(msgs(['cliente', 'oi', 100], ['equipe', 'olá!', 90], ['cliente', 'tudo bem', 86], ['equipe', 'sim', 60], ['cliente', 'ok', 54]))).toBe(5);
    expect(tempoMedioResposta(msgs(['cliente', 'oi', 10]))).toBeUndefined();
  });

  it('responde rápido esquenta; demora para responder esfria', () => {
    const rapida = regra(msgs(['cliente', 'oi', 40], ['equipe', 'Olá! Como posso ajudar?', 38], ['cliente', 'queria saber da progressiva', 35], ['equipe', 'Claro! É cabelo longo?', 30], ['cliente', 'é sim, até a cintura', 27]));
    expect(rapida).toMatchObject({ motivo: 'responde rápido', respostaMin: 3 });
    expect(calor(rapida.nota)).toBe('quente');
    const lenta = regra(msgs(['cliente', 'oi', 20 * 60], ['equipe', 'Olá! Como posso ajudar?', 19 * 60], ['cliente', 'queria saber da progressiva', 11 * 60], ['equipe', 'Claro! É para quando?', 10 * 60], ['cliente', 'ainda não sei', 2 * 60]));
    expect(lenta).toMatchObject({ motivo: 'demora a responder', respostaMin: 480 });
    expect(calor(lenta.nota)).toBe('morno');
    expect(lenta.nota).toBeLessThan(rapida.nota);
  });

  it('perguntar preço, horário ou disponibilidade esquenta', () => {
    expect(regra(msgs(['cliente', 'Oi, quanto custa a progressiva?', 3]))).toMatchObject({ motivo: 'perguntou preço', passo: 'Mandar o valor', quando: 'agora' });
    expect(calor(regra(msgs(['cliente', 'Oi, quanto custa a progressiva?', 3])).nota)).toBe('quente');
    expect(regra(msgs(['cliente', 'tem horário amanhã de manhã?', 3])).motivo).toBe('perguntou horário');
    expect(regra(msgs(['cliente', 'quero agendar', 3])).motivo).toBe('quer agendar');
    expect(calor(regra(msgs(['cliente', 'oi', 3])).nota)).toBe('morno');
  });

  it('sumiu esfria com o tempo: morno depois de 1 dia, frio depois de 3', () => {
    const base = (min: number) => regra(msgs(['cliente', 'quanto custa?', min + 5], ['equipe', 'R$ 200', min]));
    expect(calor(base(60).nota)).toBe('quente');
    expect(calor(base(30 * 60).nota)).toBe('morno');
    expect(base(30 * 60).motivo).toBe('esfriou');
    const sumiu = base(4 * 24 * 60);
    expect(calor(sumiu.nota)).toBe('frio');
    expect(sumiu.motivo).toBe('sumiu há 4 dias');
    expect(sumiu.teto).toBeDefined();
  });

  it('agendou = quente (mesmo dias depois); disse que não quer ou Perdido = frio', () => {
    const agendou = regra(msgs(['cliente', 'ok, até sábado', 5 * 24 * 60], ['equipe', 'Combinado!', 5 * 24 * 60 - 2]), 'agendada');
    expect(calor(agendou.nota)).toBe('quente');
    expect(agendou).toMatchObject({ motivo: 'agendou', passo: 'Confirmar o horário' });
    const naoQuer = regra(msgs(['cliente', 'quanto custa?', 30], ['equipe', 'R$ 200', 25], ['cliente', 'não tenho interesse, obrigada', 2]));
    expect(calor(naoQuer.nota)).toBe('frio');
    expect(naoQuer.motivo).toBe('não quer');
    expect(calor(regra(msgs(['cliente', 'quanto custa?', 3]), 'perdida').nota)).toBe('frio');
    // "obrigada" sozinho é educação, não é "não quero".
    expect(regra(msgs(['cliente', 'quanto custa?', 10], ['equipe', 'R$ 200', 8], ['cliente', 'ah sim, obrigada!', 5])).motivo).not.toBe('não quer');
    expect(temperaturaPorRegra({ conversa: { etapa: 'entrada' }, mensagens: msgs(['equipe', 'Oi!', 3]), agora: AGORA, cfg: CONFIG_NOTA_PADRAO })).toBeUndefined();
  });

  it('a IA refina: avaliada depois da última mensagem vale a nota dela; os fatos fortes valem por cima', () => {
    const r = regra(msgs(['cliente', 'oi', 3]));
    const ultima = new Date(AGORA.getTime() - 3 * MIN);
    expect(combinar(r, { nota: 88, motivo: 'quer agendar', em: AGORA }, ultima)).toEqual({ nota: 88, motivo: 'quer agendar', deIa: true });
    // Mensagem nova depois da IA: meio a meio, com o motivo da regra.
    expect(combinar(r, { nota: 88, motivo: 'quer agendar', em: new Date(ultima.getTime() - MIN) }, ultima)).toMatchObject({ nota: Math.round((88 + r.nota) / 2), deIa: true });
    // Sumiu há 5 dias: a IA (antiga) dizia 90, a regra limita a frio.
    const sumiu = regra(msgs(['cliente', 'quanto custa?', 5 * 24 * 60], ['equipe', 'R$ 200', 5 * 24 * 60 - 3]));
    const c = combinar(sumiu, { nota: 90, motivo: 'quer agendar', em: new Date(AGORA.getTime() - 5 * DIA) }, new Date(AGORA.getTime() - 5 * DIA))!;
    expect(calor(c.nota)).toBe('frio');
    expect(c).toMatchObject({ motivo: 'sumiu há 5 dias', deIa: false });
    expect(combinar(undefined, undefined, undefined)).toBeUndefined();
  });

  it('configuração: limites inválidos voltam ao padrão', () => {
    expect(normalizarConfig({})).toMatchObject({ regra: true, respostaRapidaMin: 15, respostaLentaMin: 180, mornoHoras: 24, frioDias: 3 });
    expect(normalizarConfig({ respostaRapidaMin: 300, respostaLentaMin: 60 })).toMatchObject({ respostaRapidaMin: 15, respostaLentaMin: 180 });
    expect(normalizarConfig({ mornoHoras: 100, frioDias: 2 })).toMatchObject({ mornoHoras: 24, frioDias: 3 });
  });
});

// ------------------------------------------------------------------ com armazém (memória e Postgres)

interface AmbNota {
  repo: Repositorio;
  armazem: ArmazemNota;
  rotinas: RotinasUnicas;
  lista: (n: NotaLead) => ListaConversasMemoria | ListaConversasPostgres;
}
const ambNota: Array<{ nome: string; criar(): Promise<AmbNota> }> = [
  { nome: 'memória', criar: async () => { const repo = new RepositorioMemoria(); return { repo, armazem: new ArmazemNotaMemoria(), rotinas: new RotinasUnicasMemoria(), lista: (n) => new ListaConversasMemoria({ repo, calores: (ids) => n.calores(ids) }) }; } },
  ...(temPostgres
    ? [{
        nome: 'postgres',
        criar: async (): Promise<AmbNota> => {
          const pool = await poolDeTeste();
          await pool.query('truncate sintonia.notas_lead_config, sintonia.rotinas_unicas');
          return { repo: new RepositorioPostgres(pool), armazem: new ArmazemNotaPostgres(pool), rotinas: new RotinasUnicasPostgres(pool), lista: () => new ListaConversasPostgres(pool) };
        },
      }]
    : []),
];

describe.each(ambNota)('temperatura automática ($nome)', (amb) => {
  const montar = async (o: { ia?: boolean } = {}) => {
    const a = await amb.criar();
    let agora = new Date(AGORA);
    const chamadas: string[] = [];
    const nota = new NotaLead({
      empresaId: EMPRESA, armazem: a.armazem, repo: a.repo, rotinas: a.rotinas, agora: () => agora,
      avaliador: async (p) => { chamadas.push(p.conversa.id); return { nota: 20, motivo: 'só curiosa', passo: 'Esperar', quando: 'sem_pressa' }; },
      iaDisponivel: () => o.ia ?? false,
    });
    let tel = 0;
    /** Conversa com mensagens [autor, texto, minutos antes de agora]. */
    const conversa = async (nome: string, l: Array<[Autor, string, number]>, etapa: Conversa['etapa'] = 'em_conversa') => {
      const { conversa: c } = await a.repo.buscarOuCriarConversa({ empresaId: EMPRESA, unidade: 'norte', canalId: 'teste-norte', telefone: `55719990001${String(++tel).padStart(2, '0')}`, nome, agora });
      let ultimaCliente: Date | undefined;
      for (const [autor, texto, antes] of l) {
        const em = new Date(agora.getTime() - antes * MIN);
        await a.repo.adicionarMensagem({ conversaId: c.id, autor, texto, em });
        if (autor === 'cliente' && (!ultimaCliente || em > ultimaCliente)) ultimaCliente = em;
      }
      await a.repo.salvarConversa({ ...c, etapa, ...(ultimaCliente ? { ultimaMensagemCliente: ultimaCliente } : {}), atualizadaEm: agora });
      return c.id;
    };
    return { ...a, nota, chamadas, conversa, agora: () => agora, passar: (ms: number) => { agora = new Date(agora.getTime() + ms); } };
  };

  it('rodada inicial (uma vez só, sem IA): todas as conversas abertas ganham temperatura; o filtro "Quente" traz as certas', async () => {
    const t = await montar({ ia: true });
    const rapida = await t.conversa('Rápida', [['cliente', 'oi', 30], ['equipe', 'Olá!', 28], ['cliente', 'tudo bem?', 25], ['equipe', 'Tudo! E você?', 20], ['cliente', 'tudo ótimo', 18]]);
    const preco = await t.conversa('Preço', [['cliente', 'quanto custa a escova?', 10]]);
    const agendou = await t.conversa('Agendou', [['cliente', 'fechado, sábado 9h', 6 * 24 * 60]], 'agendada');
    const sumiu = await t.conversa('Sumiu', [['cliente', 'quanto custa?', 6 * 24 * 60], ['equipe', 'R$ 150', 6 * 24 * 60 - 5]]);
    const naoQuer = await t.conversa('Não quer', [['cliente', 'quanto custa?', 60], ['equipe', 'R$ 150', 55], ['cliente', 'não quero mais, obrigada', 50]]);
    const lenta = await t.conversa('Lenta', [['cliente', 'oi', 20 * 60], ['equipe', 'Olá!', 19 * 60], ['cliente', 'tudo bem?', 11 * 60], ['equipe', 'Tudo!', 10 * 60], ['cliente', 'ok', 2 * 60]]);
    const soLoja = await t.conversa('Só a loja', [['equipe', 'Oi! Temos promoção', 10]]);
    const grupo = (await t.repo.buscarOuCriarConversa({ empresaId: EMPRESA, unidade: 'norte', canalId: 'teste-norte', telefone: '120363012345678901-1600000000', nome: 'Grupo', agora: t.agora() })).conversa.id;
    await t.repo.adicionarMensagem({ conversaId: grupo, autor: 'cliente', texto: 'quanto custa?', em: t.agora() });

    const r = await t.nota.rodadaInicial();
    expect(r).toMatchObject({ conversas: 6, calculadas: 6, quente: 3, morno: 1, frio: 2 });
    expect(t.chamadas).toHaveLength(0); // sem custo de IA
    expect(await t.nota.rodadaInicial()).toBeUndefined(); // uma vez só
    const notas = await t.nota.dasConversas([rapida, preco, agendou, sumiu, naoQuer, lenta, soLoja, grupo]);
    expect(Object.fromEntries([...notas].map(([id, n]) => [id, n.calor]))).toEqual({ [rapida]: 'quente', [preco]: 'quente', [agendou]: 'quente', [sumiu]: 'frio', [naoQuer]: 'frio', [lenta]: 'morno' });
    expect(notas.get(rapida)).toMatchObject({ origem: 'regra', motivo: 'responde rápido', respostaMin: 3 });
    expect(notas.get(sumiu)!.motivo).toBe('sumiu há 6 dias');

    // Filtro "Quente" da lista (servidor): exatamente as quentes.
    const lista = t.lista(t.nota);
    const ctx: ContextoLista = { escopo: { empresaId: EMPRESA } };
    const so = async (calores: string[]) => (await lista.pagina({ chip: 'todas', calores }, ctx, 50)).conversas.map((c) => c.id).sort();
    expect(await so(['quente'])).toEqual([rapida, preco, agendou].sort());
    expect(await so(['frio'])).toEqual([sumiu, naoQuer].sort());
    expect((await lista.contagens({}, ctx)).calores).toEqual({ quente: 3, morno: 1, frio: 2 });
    // Pipeline: as ids de cada temperatura.
    expect((await t.nota.idsComCalor(['quente']))!.sort()).toEqual([rapida, preco, agendou].sort());
    expect(await t.nota.idsComCalor(['nada'])).toBeUndefined();
  });

  it('recalcula quando chega mensagem (sem IA) e esfria com o tempo na passada periódica', async () => {
    const t = await montar();
    const id = await t.conversa('Mary', [['cliente', 'oi', 1]]);
    await t.nota.aoEvento({ tipo: 'mensagem_cliente', conversaId: id, em: t.agora() });
    expect((await t.nota.dasConversas([id])).get(id)).toMatchObject({ calor: 'morno', origem: 'regra' });
    await t.repo.adicionarMensagem({ conversaId: id, autor: 'cliente', texto: 'quanto custa a progressiva?', em: t.agora() });
    await t.nota.aoEvento({ tipo: 'mensagem_cliente', conversaId: id, em: t.agora() });
    expect((await t.nota.dasConversas([id])).get(id)).toMatchObject({ calor: 'quente', motivo: 'perguntou preço', passo: 'Mandar o valor' });
    t.passar(MIN);
    await t.repo.adicionarMensagem({ conversaId: id, autor: 'equipe', texto: 'R$ 200, quer agendar?', em: t.agora() });
    await t.nota.aoEvento({ tipo: 'equipe_respondeu', conversaId: id, em: t.agora() });
    // 2 dias sem ela responder: morno; 4 dias: frio (a passada roda sozinha no relógio, a cada 5 min).
    t.passar(2 * DIA);
    await t.nota.tick();
    expect((await t.nota.dasConversas([id])).get(id)).toMatchObject({ calor: 'morno', motivo: 'esfriou' });
    t.passar(2 * DIA);
    await t.nota.tick();
    expect((await t.nota.dasConversas([id])).get(id)).toMatchObject({ calor: 'frio', motivo: 'sumiu há 4 dias' });
    // Ela volta perguntando horário: esquenta na hora.
    await t.repo.adicionarMensagem({ conversaId: id, autor: 'cliente', texto: 'tem horário sábado?', em: t.agora() });
    await t.nota.aoEvento({ tipo: 'mensagem_cliente', conversaId: id, em: t.agora() });
    expect((await t.nota.dasConversas([id])).get(id)!.calor).toBe('quente');
  });

  it('com a IA: ela refina a nota (e não é chamada a cada mensagem, só depois da espera)', async () => {
    const t = await montar({ ia: true });
    const id = await t.conversa('Mary', [['cliente', 'quanto custa?', 0]]);
    await t.nota.aoEvento({ tipo: 'mensagem_cliente', conversaId: id, em: t.agora() });
    expect(t.chamadas).toHaveLength(0);
    expect((await t.nota.dasConversas([id])).get(id)).toMatchObject({ calor: 'quente', origem: 'regra' });
    t.passar(3 * MIN);
    await t.nota.tick();
    expect(t.chamadas).toHaveLength(1);
    // A IA leu e achou só curiosidade (20): vale a IA, que releu a conversa depois da última mensagem.
    expect((await t.nota.dasConversas([id])).get(id)).toMatchObject({ calor: 'frio', nota: 20, origem: 'ia', motivo: 'só curiosa' });
  });

  it('temperatura desligada: nada aparece e o filtro não filtra', async () => {
    const t = await montar();
    const id = await t.conversa('Mary', [['cliente', 'quanto custa?', 1]]);
    await t.nota.alterarConfig({ ligado: false }, 'Bruno');
    await t.nota.aoEvento({ tipo: 'mensagem_cliente', conversaId: id, em: t.agora() });
    expect(await t.nota.rodadaInicial()).toBeUndefined();
    expect((await t.nota.dasConversas([id])).size).toBe(0);
    expect(await t.nota.idsComCalor(['quente'])).toBeUndefined();
  });
});

// ------------------------------------------------------------------ Pipeline: filtro Quente/Morno/Frio

describe.each(ambientesFunis)('Pipeline: filtro de temperatura ($nome)', (amb) => {
  it('"Só quente" traz só as quentes (e a pílula some quando desliga)', async () => {
    let nota!: NotaLead;
    const m = await montarFunis(amb, {
      notaLead: (repo, pool) => {
        nota = new NotaLead({ empresaId: EMPRESA, armazem: pool ? new ArmazemNotaPostgres(pool) : new ArmazemNotaMemoria(), repo, iaDisponivel: () => false, agora: () => m.relogio.t });
        return nota;
      },
    });
    if (m.pool) await m.pool.query('truncate sintonia.notas_lead_config');
    const ana = await m.conversa('norte', 'Ana', 'Oi, quanto custa a progressiva?');
    const bia = await m.conversa('norte', 'Bianca', 'oi');
    const cris = await m.conversa('norte', 'Cristina', 'não tenho interesse');
    for (const c of [ana, bia, cris]) await nota.recalcularRegra(c.id);
    const quadro = async (filtro: unknown) => {
      const r = await m.como(m.gente.admin, 'GET', `/api/funis/${m.sistema.id}/quadro?limite=50&filtro=${encodeURIComponent(JSON.stringify(filtro))}`);
      expect(r.statusCode, r.body).toBe(200);
      const q = r.json() as { colunas: Array<{ cartoes: Array<{ nome: string; nota?: { calor: string } }> }> };
      return q.colunas.flatMap((c) => c.cartoes).sort((a, b) => a.nome.localeCompare(b.nome));
    };
    expect((await quadro({ calores: ['quente'] })).map((c) => c.nome)).toEqual(['Ana']);
    expect((await quadro({ calores: ['frio'] })).map((c) => c.nome)).toEqual(['Cristina']);
    expect((await quadro({ calores: ['quente', 'morno'] })).map((c) => c.nome)).toEqual(['Ana', 'Bianca']);
    // O cartão traz a temperatura (Chama e gelo).
    expect((await quadro({})).map((c) => [c.nome, c.nota?.calor])).toEqual([['Ana', 'quente'], ['Bianca', 'morno'], ['Cristina', 'frio']]);
    expect((await m.como(m.gente.admin, 'GET', `/api/funis/${m.sistema.id}/quadro?filtro=${encodeURIComponent('{"calores":["fervendo"]}')}`)).statusCode).toBe(400);
  });
});

// ------------------------------------------------------------------ origem automática

interface AmbOrigem {
  repo: Repositorio;
  armazem: ArmazemRastreio;
  servico: ServicoOrigemPadrao;
}
const ambOrigem: Array<{ nome: string; criar(): Promise<AmbOrigem> }> = [
  { nome: 'memória', criar: async () => { const armazem = new ArmazemRastreioMemoria(); return { repo: new RepositorioMemoria(), armazem, servico: new ServicoOrigemPadrao({ empresaId: EMPRESA, armazem: new ArmazemConfigOrigemMemoria(), renomear: (e, n) => armazem.renomearPadrao(e, n) }) }; } },
  ...(temPostgres
    ? [{
        nome: 'postgres',
        criar: async (): Promise<AmbOrigem> => {
          const pool = await poolDeTeste();
          await pool.query('truncate sintonia.origem_config');
          const armazem = new ArmazemRastreioPostgres(pool);
          return { repo: new RepositorioPostgres(pool), armazem, servico: new ServicoOrigemPadrao({ empresaId: EMPRESA, armazem: new ArmazemConfigOrigemPostgres(pool), renomear: (e, n) => armazem.renomearPadrao(e, n) }) };
        },
      }]
    : []),
];

describe.each(ambOrigem)('origem automática ($nome)', (amb) => {
  const montar = async () => {
    const a = await amb.criar();
    const rastreio = new Rastreio({ armazem: a.armazem, empresaId: EMPRESA, configOrigem: () => a.servico.config() });
    let n = 0;
    const nova = async (telefone = `5571988000${String(++n).padStart(3, '0')}`, canalId = 'imperio-norte') =>
      (await a.repo.buscarOuCriarConversa({ empresaId: EMPRESA, unidade: 'norte', canalId, telefone, nome: 'Cliente', agora: AGORA })).conversa;
    const chega = (c: Conversa, texto: string, extra: Record<string, unknown> = {}) =>
      rastreio.aoMensagem(c, { canalId: c.canalId, telefone: c.telefone, texto, deMim: false, idExterno: `x${Math.random()}`, em: AGORA, ...extra });
    const selo = async (c: Conversa) => (await rastreio.selos([c.id]))[c.id];
    return { ...a, rastreio, nova, chega, selo };
  };

  it('pelos sinais: anúncio, rede social e o que a cliente escreve; sem sinal nenhum = Estabelecimento', async () => {
    const t = await montar();
    const anuncio = await t.nova();
    await t.chega(anuncio, 'Olá! Quero saber mais', { referencia: { adId: '12345678', titulo: 'Progressiva', url: 'https://www.instagram.com/p/x' } });
    expect(await t.selo(anuncio)).toMatchObject({ icone: 'meta_ads', canal: 'anuncio_meta' });
    const insta = await t.nova('ig:178000001', 'ig-17841');
    await t.chega(insta, 'oi', { rede: 'instagram' });
    expect(await t.selo(insta)).toMatchObject({ icone: 'instagram', rotulo: 'Instagram' });
    const disse = await t.nova();
    await t.chega(disse, 'Oi, vi vocês no TikTok');
    expect(await t.selo(disse)).toMatchObject({ icone: 'tiktok' });
    const nada = await t.nova();
    await t.chega(nada, 'Oi, quanto custa a progressiva?');
    expect(await t.selo(nada)).toMatchObject({ icone: 'estabelecimento', rotulo: 'Estabelecimento' });
    expect((await t.armazem.origem(nada.id)).primeiro).toMatchObject({ origemPor: 'padrao', fonte: 'loja' });
  });

  it('a padrão cede para um sinal que chega depois; a troca à mão vence tudo', async () => {
    const t = await montar();
    const c = await t.nova();
    await t.chega(c, 'Oi');
    expect((await t.selo(c))!.rotulo).toBe('Estabelecimento');
    // Na 2ª mensagem ela conta de onde veio: o palpite passa por cima da padrão.
    await t.chega(c, 'a Ana me indicou vocês');
    expect(await t.selo(c)).toMatchObject({ icone: 'indicacao' });
    // A equipe marca à mão "Instagram": um anúncio depois não troca o primeiro toque.
    await t.armazem.gravarOrigem(c.id, 'primeiro', { canal: 'organico', fonte: 'instagram', origemPor: 'equipe', em: AGORA }, 'substituir');
    await t.chega(c, 'Oi de novo', { referencia: { adId: '999999', titulo: 'Outro anúncio' } });
    expect(await t.selo(c)).toMatchObject({ icone: 'instagram' });
    // Outra conversa: padrão e depois anúncio de verdade: o anúncio fica.
    const d = await t.nova();
    await t.chega(d, 'Oi');
    await t.chega(d, 'Quero saber mais', { referencia: { adId: '777777', titulo: 'Escova' } });
    expect(await t.selo(d)).toMatchObject({ icone: 'meta_ads' });
  });

  it('nome editável (troca também nas conversas que já estão com a padrão) e liga/desliga', async () => {
    const t = await montar();
    const c = await t.nova();
    await t.chega(c, 'Oi');
    expect(await t.servico.alterar({ nome: 'Loja física' }, 'Bruno')).toMatchObject({ config: { nome: 'Loja física', ligado: true }, renomeadas: 1 });
    expect((await t.selo(c))!.rotulo).toBe('Loja física');
    await expect(t.servico.alterar({ nome: 'x' }, 'Bruno')).rejects.toThrow();
    await expect(t.servico.alterar({ outra: 1 }, 'Bruno')).rejects.toThrow();
    await t.servico.alterar({ ligado: false }, 'Bruno');
    const d = await t.nova();
    await t.chega(d, 'Oi');
    expect(await t.selo(d)).toBeUndefined();
  });

  it('conversas antigas sem origem: palpite, rede social ou a padrão; grupo fica de fora; a que tinha não muda', async () => {
    const t = await montar();
    const msgsDe: Record<string, Array<{ texto: string; autor: string; em: Date }>> = {};
    const antiga = async (texto: string | null, telefone?: string, canalId?: string) => {
      const c = await t.nova(telefone, canalId);
      msgsDe[c.id] = texto ? [{ texto, autor: 'cliente', em: AGORA }] : [];
      return c;
    };
    const palpite = await antiga('vim pelo Google');
    const insta = await antiga('oi', 'ig:178000009', 'ig-17841');
    const semNada = await antiga('quanto custa?');
    const soLoja = await antiga(null);
    const grupo = await antiga('oi grupo', '120363012345678901-1600000000');
    const comOrigem = await antiga('oi');
    await t.armazem.gravarOrigem(comOrigem.id, 'primeiro', { canal: 'link', origemPor: 'automatico', em: AGORA }, 'substituir');
    const repo = { listarConversas: () => t.repo.listarConversas({ empresaId: EMPRESA }), mensagens: async (id: string) => msgsDe[id] ?? [] };
    expect(await t.rastreio.detectarSemOrigem(repo)).toBe(4);
    const selos = await t.rastreio.selos([palpite.id, insta.id, semNada.id, soLoja.id, grupo.id, comOrigem.id]);
    expect(selos[palpite.id]).toMatchObject({ canal: 'organico', rotulo: 'Google' });
    expect(selos[insta.id]).toMatchObject({ icone: 'instagram' });
    expect(selos[semNada.id]).toMatchObject({ icone: 'estabelecimento', rotulo: 'Estabelecimento' });
    expect(selos[soLoja.id]).toMatchObject({ rotulo: 'Estabelecimento' });
    expect(selos[grupo.id]).toBeUndefined();
    expect(selos[comOrigem.id]).toMatchObject({ canal: 'link' });
  });
});
