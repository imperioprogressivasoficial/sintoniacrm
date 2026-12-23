import { describe, expect, it } from 'vitest';
import type { Conversa, Etapa } from '../src/domain.js';
import {
  ArmazemReorganizarMemoria,
  ArmazemReorganizarPostgres,
  decidirSemIa,
  FonteReorganizarMemoria,
  FonteReorganizarPostgres,
  falhaDaChave,
  Reorganizar,
  type ClassificadorReorganizar,
  type PedidoIa,
  type RespostaIaReorganizar,
} from '../src/funis/reorganizar.js';
import { registrarReorganizar } from '../src/funis/reorganizar-rotas.js';
import { ambientes, montarFunis, quinta } from './funis-ambiente.js';

/**
 * reorganizar-funil (dono 28/11): "peça para a IA ler e já coloque todo mundo no pipeline correto".
 * Regras certas primeiro (agenda, remarcar, loja não respondeu), depois a IA; em silêncio; respeita a equipe; uma vez só.
 */

const DIA = 24 * 3600_000;
const UNIDADES = () => [
  { id: 'norte', nome: 'Salvador Norte' },
  { id: 'sumare', nome: 'Sumaré' },
];
const ag = (unidade: string, inicio: Date) => ({ trinksId: 500 + Math.floor(Math.random() * 1000), unidade, servico: 'Progressiva', inicio, duracaoMin: 60 });

/** IA falsa: decide pelo texto da conversa (já sem nomes nem telefones). */
class IaFalsa implements ClassificadorReorganizar {
  pedidos: PedidoIa[] = [];
  constructor(private readonly erro?: unknown) {}
  async classificar(p: PedidoIa): Promise<RespostaIaReorganizar> {
    this.pedidos.push(p);
    if (this.erro) throw this.erro;
    const t = p.linhas.join('\n');
    const marcado = /^\[(\d\d\/\d\d \d\d:\d\d)\] Loja: Fechado para (\d\d\/\d\d \d\d:\d\d)/m.exec(t);
    if (marcado) return { etapa: 'agendada', motivo_perda: null, unidade: 'sumare', horario: marcado[2]!, combinado_em: marcado[1]!, confianca: 'alta', porque: 'Horário combinado.' };
    if (/achei caro/i.test(t)) return { etapa: 'perdida', motivo_perda: 'preco', unidade: null, horario: null, combinado_em: null, confianca: 'alta', porque: 'Achou caro e desistiu.' };
    if (/talvez/i.test(t)) return { etapa: 'perdida', motivo_perda: null, unidade: null, horario: null, combinado_em: null, confianca: 'baixa', porque: 'Não dá para saber.' };
    if (/amei o resultado/i.test(t)) return { etapa: 'compareceu', motivo_perda: null, unidade: null, horario: null, combinado_em: null, confianca: 'alta', porque: 'Já foi atendida.' };
    if (p.linhas.at(-1)?.includes('Loja:')) return { etapa: 'sem_resposta', motivo_perda: null, unidade: null, horario: null, combinado_em: null, confianca: 'media', porque: 'A cliente sumiu.' };
    return { etapa: 'em_conversa', motivo_perda: null, unidade: null, horario: null, combinado_em: null, confianca: 'alta', porque: 'Conversa andando.' };
  }
}

describe('reorganizar: regras certas (sem IA)', () => {
  const c = (x: Partial<Conversa> = {}): Conversa =>
    ({ id: 'c1', empresaId: 'imperio', unidade: 'norte', canalId: 'x', telefone: '5571999990000', modo: 'ia', etapa: 'em_conversa', etiquetas: [], criadaEm: quinta(10), atualizadaEm: quinta(10), ...x }) as Conversa;
  const agora = quinta(14);
  it('horário pela frente → Agendado da unidade do horário; cancelado ou remarcado não vale', () => {
    const e = { tipo: 'agendamento_equipe' as const, conversaId: 'c1', unidade: 'norte', em: quinta(9), dados: { inicio: quinta(16).toISOString(), unidade: 'sumare', trinksId: 7 } };
    expect(decidirSemIa(c({ ultimaMensagemCliente: quinta(9) }), { eventos: [e], confirmacoes: [] }, agora)).toMatchObject({ tipo: 'mover', etapa: 'agendada', unidade: 'sumare' });
    const cancelou = { tipo: 'ia_acao' as const, conversaId: 'c1', em: quinta(10), dados: { acao: 'cancelou', inicio: '2026-11-05T16:00' } };
    const inicio16 = new Date(`${'2026-11-05'}T16:00:00-03:00`);
    const e2 = { ...e, dados: { ...e.dados, inicio: inicio16.toISOString() } };
    const d = decidirSemIa(c({ ultimaMensagemCliente: quinta(9), ultimaMensagemIa: quinta(10) }), { eventos: [e2, cancelou], confirmacoes: [] }, new Date('2026-11-05T12:00:00-03:00'));
    expect(d).toMatchObject({ tipo: 'mover', etapa: 'reagendar' });
    // Confirmação de agenda (tabela) com horário pela frente.
    expect(decidirSemIa(c({ ultimaMensagemCliente: quinta(9) }), { eventos: [], confirmacoes: [{ agendamento: 't9', unidade: 'norte', inicio: quinta(18), status: 'confirmado' }] }, agora)).toMatchObject({ etapa: 'agendada', unidade: 'norte' });
  });
  it('loja nunca respondeu → Novo lead; movida à mão há menos de 12 h → fica; sem mensagem há 60+ dias → só regras', () => {
    expect(decidirSemIa(c({ ultimaMensagemCliente: quinta(13) }), { eventos: [], confirmacoes: [] }, agora)).toMatchObject({ etapa: 'entrada', regra: 'loja_nao_respondeu' });
    const manual = { tipo: 'etapa_mudou' as const, conversaId: 'c1', em: quinta(8), dados: { motivo: 'manual' } };
    expect(decidirSemIa(c({ ultimaMensagemCliente: quinta(13) }), { eventos: [manual], confirmacoes: [] }, agora).tipo).toBe('manual');
    expect(decidirSemIa(c({ ultimaMensagemCliente: quinta(13) }), { eventos: [manual], confirmacoes: [] }, new Date(agora.getTime() + DIA)).tipo).toBe('mover');
    const velha = new Date(agora.getTime() - 61 * DIA);
    expect(decidirSemIa(c({ ultimaMensagemCliente: velha, ultimaMensagemEquipe: velha }), { eventos: [], confirmacoes: [] }, agora).tipo).toBe('antiga');
    expect(decidirSemIa(c({ ultimaMensagemCliente: quinta(12), ultimaMensagemEquipe: quinta(13) }), { eventos: [], confirmacoes: [] }, agora).tipo).toBe('ia');
  });
  it('auditoria: horário cancelado ou com falta no Trinks não segura a cliente em Agendado', () => {
    const e = (status?: string) => ({ tipo: 'agendamento_equipe' as const, conversaId: 'c1', em: quinta(9), dados: { inicio: quinta(18).toISOString(), unidade: 'norte', trinksId: 7, ...(status ? { status } : {}) } });
    const falou = c({ ultimaMensagemCliente: quinta(9), ultimaMensagemEquipe: quinta(10) });
    expect(decidirSemIa(falou, { eventos: [e('confirmado')], confirmacoes: [] }, agora)).toMatchObject({ etapa: 'agendada' });
    for (const st of ['cancelado', 'faltou']) {
      expect(decidirSemIa(falou, { eventos: [e(st)], confirmacoes: [] }, agora).tipo, st).toBe('ia');
      // A confirmação do mesmo agendamento também não vale mais.
      expect(decidirSemIa(falou, { eventos: [e(st)], confirmacoes: [{ agendamento: 't7', unidade: 'norte', inicio: quinta(18), status: 'confirmado' }] }, agora).tipo, st).toBe('ia');
    }
  });
  it('auditoria: movida à mão fica onde a equipe pôs até ter novidade depois (mensagem da cliente ou horário novo)', () => {
    const manual = { tipo: 'etapa_mudou' as const, conversaId: 'c1', em: quinta(12), dados: { de: 'em_conversa', para: 'perdida', motivo: 'manual' } };
    const depois = new Date(agora.getTime() + 5 * DIA);
    const perdida = c({ etapa: 'perdida', ultimaMensagemCliente: quinta(11), ultimaMensagemEquipe: quinta(11) });
    expect(decidirSemIa(perdida, { eventos: [manual], confirmacoes: [] }, depois).tipo).toBe('manual');
    // A cliente escreveu depois, ou marcou horário depois: a leitura volta a valer.
    expect(decidirSemIa(c({ ...perdida, ultimaMensagemCliente: quinta(13), ultimaMensagemEquipe: quinta(13) }), { eventos: [manual], confirmacoes: [] }, depois).tipo).toBe('ia');
    const marcou = { tipo: 'agendamento_equipe' as const, conversaId: 'c1', em: quinta(13), dados: { inicio: new Date(depois.getTime() + DIA).toISOString(), unidade: 'norte' } };
    expect(decidirSemIa(perdida, { eventos: [manual, marcou], confirmacoes: [] }, depois)).toMatchObject({ etapa: 'agendada' });
    // Uma regra moveu depois da equipe: o último movimento não é mais o da equipe.
    const regra = { tipo: 'etapa_mudou' as const, conversaId: 'c1', em: quinta(13), dados: { de: 'perdida', para: 'em_conversa', motivo: 'sem_resposta' } };
    expect(decidirSemIa(perdida, { eventos: [manual, regra], confirmacoes: [] }, depois).tipo).toBe('ia');
    // Em Agendado vale só o prazo curto: o horário passa e ela precisa andar.
    expect(decidirSemIa(c({ ...perdida, etapa: 'agendada' }), { eventos: [{ ...manual, dados: { ...manual.dados, para: 'agendada' } }], confirmacoes: [] }, depois).tipo).toBe('ia');
  });
  it('chave da IA que falhou para tudo; erro comum não', () => {
    expect(falhaDaChave(Object.assign(new Error('x'), { status: 401 }))).toBe(true);
    expect(falhaDaChave(Object.assign(new Error('Your credit balance is too low'), { status: 400 }))).toBe(true);
    expect(falhaDaChave(Object.assign(new Error('IA bloqueada'), { name: 'IaBloqueada' }))).toBe(true);
    expect(falhaDaChave(Object.assign(new Error('x'), { status: 529 }))).toBe(false);
  });
});

describe('dono 01/12: lerDiaHora', () => {
  it('"dd/mm hh:mm" na Bahia, ano pelo lado pedido', async () => {
    const { lerDiaHora } = await import('../src/funis/reorganizar.js');
    const agora = new Date('2026-12-01T20:00:00Z');
    expect(lerDiaHora('14/12 19:00', agora, 'futuro')!.toISOString()).toBe('2026-12-14T22:00:00.000Z');
    expect(lerDiaHora('05/01 9h', agora, 'futuro')!.toISOString()).toBe('2027-01-05T12:00:00.000Z');
    expect(lerDiaHora('30/11 10:30', agora, 'passado')!.toISOString()).toBe('2026-11-30T13:30:00.000Z');
    expect(lerDiaHora(null, agora, 'futuro')).toBeUndefined();
    expect(lerDiaHora('amanhã', agora, 'futuro')).toBeUndefined();
  });
});

describe.each(ambientes)('reorganizar o pipeline com a IA ($nome)', (amb) => {
  async function montar(ia: ClassificadorReorganizar) {
    const memoria = new ArmazemReorganizarMemoria();
    const m = await montarFunis(amb, { unidadesQueAgendam: UNIDADES, perdas: true, marcaSilenciosa: memoria.ehSilenciosa });
    if (m.pool) await m.pool.query('truncate sintonia.reorganizacoes, sintonia.reorganizacao_marcas');
    const armazem = m.pool ? new ArmazemReorganizarPostgres(m.pool) : memoria;
    const r = new Reorganizar({
      empresaId: 'imperio',
      repo: m.repo,
      funis: m.funis,
      fonte: m.pool ? new FonteReorganizarPostgres(m.pool, m.repo) : new FonteReorganizarMemoria(m.repo),
      armazem,
      ia,
      iaLigada: () => true,
      comConversa: (id, fn) => m.sintonia.comConversa(id, fn),
      unidades: UNIDADES,
      motivosPerda: async () => (await m.perdas!.motivos()).map((x) => ({ id: x.id, nome: x.nome })),
      agora: () => m.relogio.t,
    });
    registrarReorganizar(m.app, { reorganizar: r });
    /** Põe a conversa numa etapa (como se o sistema tivesse errado). */
    const forcar = (c: Conversa, etapa: Etapa) =>
      m.sintonia.comConversa(c.id, async (x) => {
        await m.funis.moverNoSistema(x, etapa, { motivo: 'teste' });
        await m.repo.salvarConversa(x);
      });
    const fala = async (c: Conversa, texto: string, deMim = false) => {
      m.avancar(1);
      await m.escreve(c, texto, deMim);
    };
    const etapaTag = async (id: string) => (await m.funis.daConversa((await m.repo.buscarConversa(id))!))[0]!.etapa!;
    return { m, r, forcar, etapaTag, fala };
  }

  it('regras certas + IA, em silêncio: nada dispara, histórico fica, perda com motivo, a equipe vence, antigas ficam', async () => {
    const ia = new IaFalsa();
    const { m, r, forcar, etapaTag, fala } = await montar(ia);
    const etapas = await m.funis.etapas(m.sistema.id);
    const agSumare = etapas.find((e) => e.chaveSistema === 'agendada' && e.unidade === 'sumare')!.id;
    // Velha: conversa de 90 dias atrás (só regras certas; a IA não lê).
    const hoje = m.relogio.t;
    m.relogio.t = new Date(hoje.getTime() - 90 * DIA);
    const velha = await m.conversa('norte', 'Velha', 'Oi');
    await fala(velha, 'Oi! Tudo bem?', true);
    m.relogio.t = hoje;
    // Ana: horário marcado no Sumaré pela frente, mas o sistema errou (Sem resposta).
    const ana = await m.conversa('norte', 'Ana');
    await fala(ana, 'Oi Ana!', true);
    await m.sintonia.equipeAgendou(ana.id, { tipo: 'agendou', agendamento: ag('sumare', quinta(20)), clienteTrinksId: 1 }, 'Carla Lima');
    await forcar(ana, 'sem_resposta');
    // Lu: pediu para remarcar na confirmação (sem horário novo).
    const lu = await m.conversa('norte', 'Lu');
    await fala(lu, 'Oi Lu!', true);
    await m.sintonia.equipeAgendou(lu.id, { tipo: 'agendou', agendamento: ag('norte', quinta(21)), clienteTrinksId: 2 }, 'Carla Lima');
    await m.repo.registrarEvento({ tipo: 'confirmacao', conversaId: lu.id, unidade: 'norte', em: m.relogio.t, dados: { status: 'remarcar' } });
    await m.regras.ocioso();
    await forcar(lu, 'em_conversa');
    // Nova: só a cliente escreveu (a loja nunca respondeu).
    const nova = await m.conversa('sumare', 'Nova');
    await forcar(nova, 'em_conversa');
    // Bia: achou caro → Perdido (IA), com motivo.
    const bia = await m.conversa('norte', 'Bia');
    await fala(bia, 'Fica R$ 300.', true);
    await fala(bia, 'Achei caro, vou em outro lugar.');
    // Duda: a IA não tem certeza → fica.
    const duda = await m.conversa('norte', 'Duda');
    await fala(duda, 'Quer marcar?', true);
    await fala(duda, 'Talvez semana que vem.');
    // Gil: a loja perguntou e ela sumiu → Sem resposta (IA).
    const gil = await m.conversa('norte', 'Gil');
    await fala(gil, 'Temos horário amanhã às 10h, quer?', true);
    // Carla moveu a Rosa à mão há pouco (a IA diria Perdido): fica.
    const rosa = await m.conversa('norte', 'Rosa');
    await fala(rosa, 'Fica R$ 300.', true);
    await fala(rosa, 'Achei caro.');
    await m.como(m.gente.carla, 'POST', `/api/conversas/${rosa.id}/funis/${m.sistema.id}`, { etapaId: m.etapasSistema.get('reagendar') });
    m.avancar(120);
    await m.automacoes.ocioso();
    // Depois de montar: automações que mandariam mensagem ao entrar nas etapas (não podem disparar na reorganização).
    for (const chave of ['perdida', 'sem_resposta', 'agendada', 'reagendar', 'entrada', 'em_conversa', 'compareceu'] as const) {
      for (const e of etapas.filter((x) => x.chaveSistema === chave)) {
        const res = await m.como(m.gente.admin, 'POST', '/api/automacoes', { ligada: true, nome: `Ao entrar ${e.nome}`, funilId: m.sistema.id, gatilho: { tipo: 'entrou_na_etapa', etapaId: e.id }, passos: [{ tipo: 'enviar_mensagem', texto: 'Oi! Mensagem automática.' }] });
        expect(res.statusCode).toBe(201);
      }
    }
    const enviadosAntes = m.enviados.length;
    const execAntes = m.pool ? Number((await m.pool.query('select count(*) from sintonia.automacao_execucoes')).rows[0].count) : 0;
    const movidaAntes = (await m.repo.eventosEntre(new Date(0), new Date(8.64e15))).filter((e) => e.tipo === 'etapa_movida').length;

    const resumo = (await r.rodarUmaVez())!;
    await m.automacoes.ocioso();
    await m.tick();

    expect(resumo.situacao).toBe('pronta');
    expect((await m.buscar(ana.id)).etapa).toBe('agendada');
    expect((await etapaTag(ana.id)).id).toBe(agSumare);
    expect((await m.buscar(lu.id)).etapa).toBe('reagendar');
    expect((await m.buscar(nova.id)).etapa).toBe('entrada');
    expect((await m.buscar(bia.id)).etapa).toBe('perdida');
    expect((await m.buscar(gil.id)).etapa).toBe('sem_resposta');
    expect((await m.buscar(duda.id)).etapa).toBe('em_conversa');
    expect((await m.buscar(rosa.id)).etapa).toBe('reagendar');
    expect((await m.buscar(velha.id)).etapa).toBe('em_conversa');
    // A IA leu só quem precisava (Bia, Duda, Gil), sem nomes nem telefones.
    expect(ia.pedidos).toHaveLength(3);
    expect(ia.pedidos.flatMap((p) => p.linhas).join('\n')).not.toMatch(/Bia|Duda|Gil|5571/);
    expect(resumo).toMatchObject({ total: 8, movidas: 5, pelaRegra: 3, pelaIa: 2, porEtapa: { agendada: 1, reagendar: 1, entrada: 1, perdida: 1, sem_resposta: 1 } });
    expect(resumo.ficaram).toMatchObject({ semCerteza: 1, movidasAMao: 1, antigas: 1 });

    // Silêncio: nenhuma mensagem, nenhuma automação, nenhum "etapa_movida" (webhooks, CAPI, transmissões).
    expect(m.enviados.length).toBe(enviadosAntes);
    if (m.pool) expect(Number((await m.pool.query('select count(*) from sintonia.automacao_execucoes')).rows[0].count)).toBe(execAntes);
    const evs = await m.repo.eventosEntre(new Date(0), new Date(8.64e15));
    expect(evs.filter((e) => e.tipo === 'etapa_movida').length).toBe(movidaAntes);
    // Histórico: evento próprio com o motivo da reorganização.
    const h = evs.filter((e) => e.tipo === 'etapa_reorganizada' && e.conversaId === bia.id);
    expect(h).toHaveLength(1);
    expect(h[0]!.dados).toMatchObject({ de: 'em_conversa', para: 'perdida', motivo: 'reorganizacao_ia', pela: 'ia', confianca: 'alta' });
    expect(evs.some((e) => e.tipo === 'etapa_mudou' && e.dados?.motivo === 'reorganizacao_ia')).toBe(false);
    // Perda registrada com o motivo da IA.
    expect((await m.perdas!.dosCartoes(m.sistema.id, [bia.id]))[bia.id]).toMatchObject({ motivo: 'preco' });
    // "Parada na etapa" não conta o que a reorganização marcou.
    const semResp = etapas.find((e) => e.chaveSistema === 'sem_resposta')!;
    const par = await m.como(m.gente.admin, 'POST', '/api/automacoes', { ligada: true, nome: 'Parada', funilId: m.sistema.id, gatilho: { tipo: 'parada_na_etapa', etapaId: semResp.id, horas: 1 }, passos: [{ tipo: 'enviar_mensagem', texto: 'Ainda quer?' }] });
    expect(par.statusCode).toBe(201);
    m.avancar(180);
    await m.tick();
    expect(m.enviados.length).toBe(enviadosAntes);

    // Uma vez só: a rodada automática não roda de novo (nem depois de "reiniciar").
    expect(await r.rodarUmaVez()).toBeUndefined();
    expect(ia.pedidos).toHaveLength(3);
    // A tela: gestão vê o resumo; atendente não.
    const g = await m.como(m.gente.admin, 'GET', '/api/funis/reorganizar');
    expect(g.json()).toMatchObject({ rodando: false, ultima: { chave: 'inicial', resumo: { movidas: 5 } } });
    expect(JSON.stringify(g.json())).not.toMatch(/Bia|Ana|5571/);
    expect((await m.como(m.gente.carla, 'GET', '/api/funis/reorganizar')).statusCode).toBe(403);
    expect((await m.como(m.gente.carla, 'POST', '/api/funis/reorganizar')).statusCode).toBe(403);
    // Rodar de novo pela tela: já está tudo certo.
    const p = await m.como(m.gente.admin, 'POST', '/api/funis/reorganizar');
    expect(p.statusCode).toBe(202);
    await r.ocioso();
    const g2 = (await m.como(m.gente.admin, 'GET', '/api/funis/reorganizar')).json() as { ultima: { chave: string; resumo: { movidas: number; situacao: string; por: string } } };
    expect(g2.ultima.chave).toMatch(/^manual:/);
    expect(g2.ultima.resumo).toMatchObject({ situacao: 'pronta', por: 'Bruno Batista' });
    expect(m.enviados.length).toBe(enviadosAntes);
    // dono 01/12: uma chave nova roda uma vez a mais (e só uma), sem disparar nada.
    const extra = (await r.rodarUmaVez('dono:teste', 'Bruno'))!;
    expect(extra.situacao).toBe('pronta');
    expect(await r.rodarUmaVez('dono:teste', 'Bruno')).toBeUndefined();
    expect(m.enviados.length).toBe(enviadosAntes);
  });

  it('a chave da IA falha: para na hora, o resto fica onde estava, e as regras certas valem', async () => {
    const ia = new IaFalsa(Object.assign(new Error('invalid x-api-key'), { status: 401 }));
    const { m, r, fala } = await montar(ia);
    const nova = await m.conversa('norte', 'Nova');
    await m.sintonia.comConversa(nova.id, async (x) => {
      await m.funis.moverNoSistema(x, 'em_conversa', { motivo: 'teste' });
      await m.repo.salvarConversa(x);
    });
    for (const nome of ['A1', 'A2', 'A3', 'A4', 'A5', 'A6']) {
      const c = await m.conversa('norte', nome);
      await fala(c, 'Oi! Quer marcar?', true);
      await fala(c, 'Achei caro.');
    }
    const resumo = (await r.rodarUmaVez())!;
    expect(resumo.situacao).toBe('pronta');
    expect(resumo.iaParou).toMatch(/chave ou créditos/);
    expect(ia.pedidos.length).toBeLessThanOrEqual(3);
    expect(resumo.ficaram.semIa).toBe(6);
    expect(resumo.pelaRegra).toBe(1);
    expect((await m.buscar(nova.id)).etapa).toBe('entrada');
  });

  it.skipIf(amb.nome !== 'postgres')('confirmação de agenda (tabela) com horário pela frente → Agendado da unidade do horário', async () => {
    const { m, r, etapaTag, fala } = await montar(new IaFalsa());
    const c = await m.conversa('norte', 'Tati');
    await fala(c, 'Oi!', true);
    await m.pool!.query(`insert into sintonia.agenda_confirmacoes (empresa_id, agendamento, conversa_id, unidade, inicio, status) values ('imperio', 't77', $1, 'sumare', $2, 'confirmado')`, [c.id, quinta(17)]);
    m.avancar(120);
    await r.rodarUmaVez();
    expect((await m.buscar(c.id)).etapa).toBe('agendada');
    const agSumare = (await m.funis.etapas(m.sistema.id)).find((e) => e.chaveSistema === 'agendada' && e.unidade === 'sumare')!.id;
    expect((await etapaTag(c.id)).id).toBe(agSumare);
  });

  it('dono 01/12: horário combinado na conversa vira agendamento com data (no cartão), conta no dia em que foi combinado e não duplica', async () => {
    const { m, r, fala } = await montar(new IaFalsa());
    const c = await m.conversa('norte', 'Eva');
    await fala(c, 'Quero marcar sábado às 15h');
    const p2 = (n: number) => String(n).padStart(2, '0');
    const alvo = new Date(m.relogio.t.getTime() + 3 * DIA);
    const bahia = new Date(alvo.getTime() - 3 * 3600_000);
    const dm = `${p2(bahia.getUTCDate())}/${p2(bahia.getUTCMonth() + 1)} 15:00`;
    await fala(c, `Fechado para ${dm}! Agendamento confirmado.`, true);
    m.avancar(120);
    const enviados = m.enviados.length;
    const resumo = (await r.rodarUmaVez('d1'))!;
    expect((await m.buscar(c.id)).etapa).toBe('agendada');
    expect(resumo.comData).toBe(1);
    expect(resumo.contadosNoDia).toBe(1);
    const evs = (await m.repo.eventosEntre(new Date(0), new Date(8.64e15))).filter((e) => e.conversaId === c.id && e.tipo.startsWith('agendamento_mensagem'));
    expect(evs).toHaveLength(1);
    expect(evs[0]!.tipo).toBe('agendamento_mensagem');
    expect(new Date(String(evs[0]!.dados!.inicio)).getUTCHours()).toBe(18); // 15:00 na Bahia
    expect(m.enviados.length).toBe(enviados); // em silêncio
    // Cartão do Agendado mostra a data.
    const { horariosDasConversas } = await import('../src/funis/reorganizar.js');
    const fonte = m.pool ? new FonteReorganizarPostgres(m.pool, m.repo) : new FonteReorganizarMemoria(m.repo);
    m.funis.ligarFiltros({ horarios: (ids) => horariosDasConversas(fonte, 'imperio', ids, m.relogio.t) });
    const q = (await m.como(m.gente.admin, 'GET', `/api/funis/${m.sistema.id}/quadro?limite=50`)).json() as { colunas: Array<{ cartoes: Array<{ conversaId: string; horario?: { inicio: string } }> }> };
    const cartao = q.colunas.flatMap((x) => x.cartoes).find((x) => x.conversaId === c.id);
    expect(new Date(cartao!.horario!.inicio).getTime()).toBe(new Date(String(evs[0]!.dados!.inicio)).getTime());
    // De novo: já tem o horário (regra certa), não grava outro.
    await r.rodarUmaVez('d2');
    expect((await m.repo.eventosEntre(new Date(0), new Date(8.64e15))).filter((e) => e.conversaId === c.id && e.tipo.startsWith('agendamento_mensagem'))).toHaveLength(1);
  });

  it('dono 01/12: quem está em Finalizado/Agendado/Perdido não volta para Em atendimento pela leitura da IA', async () => {
    const { m, r, forcar, fala } = await montar(new IaFalsa());
    const c = await m.conversa('norte', 'Flavia');
    await fala(c, 'Estou perto já');
    await fala(c, 'Bom dia, estamos te aguardando!', true);
    await forcar(c, 'compareceu');
    m.avancar(120);
    const resumo = (await r.rodarUmaVez('flavia'))!;
    expect((await m.buscar(c.id)).etapa).toBe('compareceu');
    expect(resumo.ficaram.semCerteza).toBeGreaterThanOrEqual(1);
  });
});
