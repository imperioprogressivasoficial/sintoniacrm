import { describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { ArmazemChamadasMemoria, ArmazemChamadasPostgres, type ArmazemChamadas } from '../src/ligacoes/chamadas.js';
import { CONFIG_PADRAO, FonteHistoricoMemoria, FonteHistoricoPostgres, HistoricoConversa, montarHistorico, quemMoveu, type DadosHistorico, type EtapaInfo } from '../src/historico-conversa/historico.js';
import { registrarHistoricoConversa } from '../src/historico-conversa/rotas.js';
import type { ArmazemPerdas } from '../src/perdas/armazem.js';
import type { Evento } from '../src/store/repositorio.js';
import { ambientes, montarFunis } from './funis-ambiente.js';

/**
 * historico-conversa (dono 01/12): no meio das mensagens, "Movida para Agendado Norte por Vinícius", "Ligação de
 * Vinícius", "Passou para Tássia". Montado na hora a partir dos eventos, chamadas e perdas (nada vira mensagem).
 */

const T0 = new Date('2026-12-01T13:00:00Z');
const em = (min: number, seg = 0) => new Date(T0.getTime() + min * 60_000 + seg * 1000);
const ev = (tipo: Evento['tipo'], quando: Date, dados: Record<string, unknown>): Evento => ({ tipo, conversaId: 'c1', em: quando, dados });

const SIS = 'f-sis';
const VENDAS = 'f-vendas';
const etapas: EtapaInfo[] = [
  { id: 't-entrada', nome: 'Entrada de leads', funilId: SIS, chaveSistema: 'entrada', ordem: 0 },
  { id: 't-conversa', nome: 'Em atendimento', funilId: SIS, chaveSistema: 'em_conversa', ordem: 1 },
  { id: 't-ag-norte', nome: 'Agendado Norte', funilId: SIS, chaveSistema: 'agendada', unidade: 'norte', ordem: 4 },
  { id: 't-ag-sumare', nome: 'Agendado Sumaré', funilId: SIS, chaveSistema: 'agendada', unidade: 'sumare', ordem: 5 },
  { id: 't-final', nome: 'Finalizado', funilId: SIS, chaveSistema: 'compareceu', ordem: 6 },
  { id: 't-perdido', nome: 'Perdido', funilId: SIS, chaveSistema: 'perdida', ordem: 7 },
  { id: 't-proposta', nome: 'Proposta enviada', funilId: VENDAS, chaveSistema: null, ordem: 1 },
  { id: 't-perdeu', nome: 'Perdeu', funilId: VENDAS, chaveSistema: null, ordem: 2 },
];
const funis = [
  { id: SIS, nome: 'Atendimento', sistema: true },
  { id: VENDAS, nome: 'Vendas', sistema: false },
];
const base = (o: Partial<DadosHistorico>): DadosHistorico => ({ eventos: [], chamadas: [], perdas: [], etapas, funis, ...o });
const textos = (d: DadosHistorico) => montarHistorico(d).map((x) => x.texto);

describe('historico-conversa: montagem dos textos', () => {
  it('um movimento que gera etapa_mudou + etapa_movida vira UMA linha, com o nome atual da etapa e quem moveu', () => {
    const r = montarHistorico(base({
      eventos: [
        ev('etapa_mudou', em(0), { de: 'em_conversa', para: 'agendada', motivo: 'manual', por: 'Vinícius Rocha', porId: 'u1' }),
        ev('etapa_movida', em(0, 0.05), { funilId: SIS, de: 't-conversa', para: 't-ag-norte', por: 'Vinícius Rocha', porId: 'u1', automatico: false }),
      ],
    }));
    expect(r).toHaveLength(1);
    expect(r[0]).toMatchObject({ tipo: 'etapa', texto: 'Movida para Agendado Norte por Vinícius' });
    expect(r[0]!.em).toEqual(em(0, 0.05));
  });

  it('IA, automação, bot, regra do funil, agenda e reorganização em palavras simples', () => {
    const t = textos(base({
      eventos: [
        ev('etapa_mudou', em(1), { de: 'entrada', para: 'em_conversa', motivo: 'quer saber o preço' }),
        ev('etapa_movida', em(1), { funilId: SIS, de: 't-entrada', para: 't-conversa', por: 'IA', automatico: true }),
        ev('etapa_movida', em(2), { funilId: VENDAS, de: null, para: 't-proposta', por: 'Automação: Boas-vindas', automatico: true }),
        ev('etapa_movida', em(3), { funilId: VENDAS, de: 't-proposta', para: 't-perdeu', por: 'Bot: Triagem', automatico: true }),
        ev('etapa_mudou', em(4), { de: 'agendada', para: 'compareceu', motivo: 'horario_passou', por: 'Sintonia', porId: null }),
        ev('etapa_movida', em(4), { funilId: SIS, de: 't-ag-norte', para: 't-final', por: 'Sintonia', automatico: true }),
        ev('etapa_reorganizada', em(5), { de: 'compareceu', para: 'em_conversa', motivo: 'reorganizacao_ia', por: 'IA da Sintonia', pela: 'ia' }),
        // Só a chave (sem etapa_movida): usa o nome da etapa da unidade.
        ev('etapa_mudou', em(6), { de: 'em_conversa', para: 'agendada', motivo: 'agendamento_criado', unidade: 'sumare' }),
      ],
    }));
    expect(t).toEqual([
      'Movida para Em atendimento pela IA',
      'Entrou em Proposta enviada no funil Vendas pela automação Boas-vindas',
      'Movida para Perdeu no funil Vendas pelo bot Triagem',
      'Movida para Finalizado (automático: o horário passou)',
      'Movida para Em atendimento pela reorganização da IA',
      'Movida para Agendado Sumaré (automático: agendou)',
    ]);
  });

  it('perda com o motivo; a entrada automática de toda conversa nova não vira linha; saiu do funil', () => {
    const r = montarHistorico(base({
      eventos: [
        ev('etapa_movida', em(0), { funilId: SIS, de: null, para: 't-entrada', por: 'Sintonia', automatico: true }),
        ev('etapa_mudou', em(10), { de: 'em_conversa', para: 'perdida', motivo: 'manual', por: 'Tássia' }),
        ev('etapa_movida', em(10), { funilId: SIS, de: 't-conversa', para: 't-perdido', por: 'Tássia', automatico: false }),
        ev('etapa_movida', em(11), { funilId: VENDAS, de: 't-proposta', para: null, por: 'Tássia', automatico: false }),
      ],
      perdas: [{ funilId: SIS, etapaId: 't-perdido', motivoNome: 'Preço', detalhe: 'Achou caro', em: em(10) }],
    }));
    expect(r.map((x) => [x.tipo, x.texto])).toEqual([
      ['perda', 'Movida para Perdido por Tássia · Motivo: Preço (Achou caro)'],
      ['etapa', 'Saiu do funil Vendas por Tássia'],
    ]);
  });

  it('negócios: troca do principal sem outro aviso e negócio extra movido/perdido; o principal com etapa_movida não repete', () => {
    const t = textos(base({
      eventos: [
        ev('negocio', em(1), { acao: 'principal', funilId: VENDAS, de: 't-perdeu', para: 't-proposta', etapaDe: 'em_conversa', etapaPara: 'em_conversa', por: 'Carla Lima' }),
        ev('negocio', em(2), { acao: 'principal', negocioId: 'n1', funilId: VENDAS, para: 't-proposta', motivo: 'ganho', por: 'Carla' }),
        ev('negocio', em(3), { acao: 'movido', negocioId: 'n2', nome: 'Manutenção', funilId: VENDAS, de: 't-proposta', para: 't-proposta', por: 'Carla' }),
        ev('negocio', em(4), { acao: 'perdido', negocioId: 'n2', nome: 'Manutenção', funilId: VENDAS, para: 't-perdeu', por: 'Carla', motivoNome: 'Sem horário' }),
        ev('negocio', em(5), { acao: 'criado', negocioId: 'n3', nome: 'Corte', funilId: VENDAS, por: 'Carla' }),
      ],
    }));
    expect(t).toEqual([
      'Movida para Proposta enviada no funil Vendas por Carla (troca do negócio principal)',
      'Negócio "Manutenção" movido para Proposta enviada por Carla',
      'Negócio "Manutenção" perdido por Carla · Motivo: Sem horário',
    ]);
  });

  it('troca de responsável; rodízio e "entrou na conversa da IA" já têm a mensagem deles', () => {
    const t = textos(base({
      eventos: [
        ev('transferencia', em(1), { motivo: 'transferiu', paraId: 'u2', paraNome: 'Tássia Melo', porId: 'u1', porNome: 'Vinícius Rocha' }),
        ev('transferencia', em(2), { motivo: 'assumiu', paraId: 'u1', paraNome: 'Vinícius Rocha', porNome: 'Vinícius Rocha' }),
        ev('transferencia', em(3), { motivo: 'liberou', paraId: null, paraNome: null, porNome: 'Vinícius Rocha' }),
        ev('transferencia', em(4), { motivo: 'automacao', paraId: 'u2', paraNome: 'Tássia', porNome: 'Automação: Distribuir' }),
        ev('transferencia', em(5), { motivo: 'rodizio', paraId: 'u2', paraNome: 'Tássia', porNome: 'Rodízio automático' }),
        ev('transferencia', em(6), { motivo: 'entrou_ia', paraId: 'u2', paraNome: 'Tássia', porNome: 'Tássia' }),
        ev('transferencia', em(7), { motivo: 'primeira_resposta', paraId: 'u2', paraNome: 'Tássia', porNome: 'Tássia' }),
      ],
    }));
    expect(t).toEqual([
      'Passou para Tássia (por Vinícius)',
      'Vinícius assumiu a conversa',
      'Conversa sem responsável (liberada por Vinícius)',
      'Passou para Tássia pela automação Distribuir',
      'Passou para Tássia (respondeu primeiro)',
    ]);
  });

  it('ligações: quem ligou, recebida e perdida pelo WhatsApp; a que já tem resultado registrado não repete', () => {
    const r = montarHistorico(base({
      chamadas: [
        { id: 'l1', direcao: 'efetuada', resultado: null, atendenteNome: 'Vinícius Rocha', em: em(1), modo: 'telefone' },
        { id: 'l2', direcao: 'efetuada', resultado: 'atendeu', atendenteNome: 'Vinícius Rocha', em: em(2), modo: 'telefone' },
        { id: 'l3', direcao: 'perdida', resultado: 'timeout', atendenteNome: null, em: em(3), modo: 'whatsapp' },
        { id: 'l4', direcao: 'recebida', resultado: 'accept', atendenteNome: null, em: em(4), modo: 'whatsapp' },
        { id: 'l5', direcao: 'efetuada', resultado: null, atendenteNome: 'Tássia', em: em(5), modo: 'whatsapp' },
      ],
    }));
    expect(r.map((x) => [x.tipo, x.texto])).toEqual([
      ['ligacao', 'Ligação de Vinícius para a cliente'],
      ['ligacao_perdida', 'Ligação não atendida: a cliente ligou pelo WhatsApp'],
      ['ligacao', 'A cliente ligou pelo WhatsApp e foi atendida'],
      ['ligacao', 'Ligação de Tássia pelo WhatsApp para a cliente'],
    ]);
  });

  it('configuração: desligado = nada; cada tipo liga e desliga sozinho; ids estáveis', () => {
    const d = base({
      eventos: [
        ev('etapa_movida', em(1), { funilId: VENDAS, de: 't-proposta', para: 't-perdeu', por: 'Carla', automatico: false }),
        ev('transferencia', em(2), { motivo: 'transferiu', paraId: 'u2', paraNome: 'Tássia', porNome: 'Carla' }),
      ],
      chamadas: [{ id: 'l1', direcao: 'efetuada', resultado: null, atendenteNome: 'Carla', em: em(3), modo: null }],
    });
    expect(montarHistorico({ ...d, config: { ...CONFIG_PADRAO, ligado: false } })).toEqual([]);
    expect(montarHistorico({ ...d, config: { ...CONFIG_PADRAO, etapas: false } }).map((x) => x.tipo)).toEqual(['responsavel', 'ligacao']);
    expect(montarHistorico({ ...d, config: { ...CONFIG_PADRAO, ligacoes: false, responsavel: false } }).map((x) => x.tipo)).toEqual(['perda']);
    expect(montarHistorico(d).map((x) => x.id)).toEqual(montarHistorico(d).map((x) => x.id));
  });

  it('quemMoveu', () => {
    expect(quemMoveu('Bruno Batista', false)).toBe('por Bruno');
    expect(quemMoveu('Equipe', false)).toBe('pela equipe');
    expect(quemMoveu('Equipe', true, '')).toBe('(automático)');
    expect(quemMoveu('Agenda', true, 'cliente_faltou')).toBe('(automático: a cliente faltou)');
    expect(quemMoveu('Agenda', true, 'outra_coisa')).toBe('(automático: pela agenda)');
    expect(quemMoveu('Sintonia', true, 'followups_esgotados')).toBe('(automático: não respondeu aos follow-ups)');
  });
});

describe.each(ambientes)('historico-conversa: rota ($nome)', (amb) => {
  async function montar() {
    const m = await montarFunis(amb, { perdas: true });
    const chamadas: ArmazemChamadas = m.pool ? new ArmazemChamadasPostgres(m.pool) : new ArmazemChamadasMemoria();
    if (m.pool) await m.pool.query('truncate sintonia.historico_conversa_config');
    const armazemPerdas = (m.perdas as unknown as { o: { armazem: ArmazemPerdas } }).o.armazem;
    const historico = new HistoricoConversa({
      fonte: m.pool ? new FonteHistoricoPostgres(m.pool) : new FonteHistoricoMemoria({ repo: m.repo, chamadas, perdas: armazemPerdas }),
      empresaId: 'imperio',
      etapas: () => m.armazemTags.listar('imperio'),
      funis: () => m.funis.listar(),
      cacheMs: 0,
    });
    registrarHistoricoConversa(m.app, { historico, repo: m.repo, empresaId: 'imperio' });
    return { ...m, chamadas };
  }
  type Resp = { ligado: boolean; itens: Array<{ id: string; tipo: string; em: string; texto: string }> };

  it('mover no CRM, ligação e perda aparecem uma vez, com o nome atual da etapa; nada vira mensagem', async () => {
    const t = await montar();
    const c = await t.conversa('norte', 'Mary');
    const mover = (etapa: string, extra: Record<string, unknown> = {}) => t.como(t.gente.carla, 'POST', `/api/conversas/${c.id}/funis/${t.sistema.id}`, { etapaId: t.etapasSistema.get(etapa), ...extra });
    expect((await mover('agendada')).statusCode).toBe(200);
    t.avancar(1);
    await t.chamadas.registrar({ empresaId: 'imperio', conversaId: c.id, telefone: c.telefone, direcao: 'efetuada', atendenteId: t.gente.carla.id, atendenteNome: 'Carla Lima', unidade: 'norte', em: t.relogio.t, origem: 'app', modo: 'whatsapp' });
    t.avancar(1);
    expect((await mover('perdida', { perda: { motivo: 'preco', detalhe: 'Achou caro' } })).statusCode).toBe(200);
    const mensagensAntes = (await t.repo.mensagens(c.id, 100)).length;

    const r = await t.como(t.gente.carla, 'GET', `/api/conversas/${c.id}/historico`);
    expect(r.statusCode, r.body).toBe(200);
    expect(r.headers['cache-control']).toBe('no-store');
    const h = r.json() as Resp;
    expect(h.ligado).toBe(true);
    const agendado = (await t.funis.etapas(t.sistema.id)).find((e) => e.id === t.etapasSistema.get('agendada'))!.nome;
    expect(h.itens.map((x) => x.texto)).toEqual([
      `Movida para ${agendado} por Carla`,
      'Ligação de Carla pelo WhatsApp para a cliente',
      'Movida para Perdido por Carla · Motivo: Preço (Achou caro)',
    ]);
    expect(h.itens.map((x) => x.tipo)).toEqual(['etapa', 'ligacao', 'perda']);
    expect(new Date(h.itens[0]!.em).getTime()).toBeLessThan(new Date(h.itens[2]!.em).getTime());

    // Renomear a etapa: a linha usa o nome atual.
    const ren = await t.como(t.gente.admin, 'PATCH', `/api/funis/${t.sistema.id}/etapas/${t.etapasSistema.get('perdida')}`, { nome: 'Não fechou' });
    expect(ren.statusCode, ren.body).toBe(200);
    const h2 = (await t.como(t.gente.carla, 'GET', `/api/conversas/${c.id}/historico`)).json() as Resp;
    expect(h2.itens.at(-1)!.texto).toBe('Movida para Não fechou por Carla · Motivo: Preço (Achou caro)');
    // Nada foi gravado como mensagem.
    expect((await t.repo.mensagens(c.id, 100)).length).toBe(mensagensAntes);
  });

  it('quem não vê a conversa leva 404; a gestão liga e desliga (atendente não)', async () => {
    const t = await montar();
    const c = await t.conversa('norte', 'Joana');
    expect((await t.como(t.gente.rita, 'GET', `/api/conversas/${c.id}/historico`)).statusCode).toBe(404);
    expect((await t.como(t.gente.carla, 'GET', `/api/conversas/${randomUUID()}/historico`)).statusCode).toBe(404);
    expect((await t.como(t.gente.carla, 'GET', '/api/conversas/abc/historico')).statusCode).toBe(404);

    const cfg = (await t.como(t.gente.carla, 'GET', '/api/historico-conversa')).json();
    expect(cfg).toEqual({ config: { ligado: true, etapas: true, ligacoes: true, responsavel: true }, podeEditar: false });
    expect((await t.como(t.gente.carla, 'PUT', '/api/historico-conversa', { ligado: false })).statusCode).toBe(403);
    expect((await t.como(t.gente.gerenteNorte, 'PUT', '/api/historico-conversa', { ligado: 'nao' })).statusCode).toBe(400);
    expect((await t.como(t.gente.gerenteNorte, 'PUT', '/api/historico-conversa', { outra: true })).statusCode).toBe(400);
    const off = await t.como(t.gente.gerenteNorte, 'PUT', '/api/historico-conversa', { ligado: false });
    expect(off.json()).toEqual({ ok: true, config: { ligado: false, etapas: true, ligacoes: true, responsavel: true } });
    expect((await t.como(t.gente.carla, 'POST', `/api/conversas/${c.id}/funis/${t.sistema.id}`, { etapaId: t.etapasSistema.get('agendada') })).statusCode).toBe(200);
    expect((await t.como(t.gente.carla, 'GET', `/api/conversas/${c.id}/historico`)).json()).toEqual({ ligado: false, itens: [] });
    await t.como(t.gente.admin, 'PUT', '/api/historico-conversa', { ligado: true, etapas: false });
    expect((await t.como(t.gente.carla, 'GET', `/api/conversas/${c.id}/historico`)).json()).toEqual({ ligado: true, itens: [] });
    await t.como(t.gente.admin, 'PUT', '/api/historico-conversa', { etapas: true });
    expect(((await t.como(t.gente.carla, 'GET', `/api/conversas/${c.id}/historico`)).json() as Resp).itens).toHaveLength(1);
  });
});
