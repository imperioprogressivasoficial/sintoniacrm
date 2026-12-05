import { describe, expect, it } from 'vitest';
import type { Conversa } from '../src/domain.js';
import { AgendamentoMensagem, foraDoPrazo, reconhecerAgendamento, temGatilho } from '../src/funis/agendamento-mensagem.js';
import { REGRAS_FUNIL_PADRAO } from '../src/funis/regras-funil.js';
import { LeiturasMemoria } from '../src/app/leituras.js';
import { esperandoResposta, naoLidaPara } from '../src/conversa/lista-filtrada.js';
import { ArmazemFollowupMemoria } from '../src/followup/armazem.js';
import { Followup } from '../src/followup/followup.js';
import { observarEventos } from '../src/notificacoes/notificador.js';
import { bahia } from '../src/util/tempo.js';
import { ambientes, montarFunis, quinta } from './funis-ambiente.js';

/**
 * agendamento-padrao (dono 01/12): "Existe uma mensagem de agendamento padrão que sempre a gente manda quando a pessoa
 * agenda, chamada agendamento confirmado. Não tem como a IA identificar essas mensagens padrões e já mover o cliente?"
 * Por regra (sem IA), em silêncio: nada é enviado, nenhuma confirmação/lembrete é programado.
 */

const UNIDADES = [
  { id: 'norte', nomes: ['Salvador Norte', 'Salvador Norte Shopping'] },
  { id: 'sumare', nomes: ['Sumaré', 'Sumaré Salvador'] },
];
const G = 'Agendamento confirmado';
const agora = quinta(14); // qui., 05/11/2026 14:00 (Bahia)
const rec = (t: string, a = agora, gatilho = G) => reconhecerAgendamento(t, { gatilho, unidades: UNIDADES, agora: a });

describe('mensagem de agendamento confirmado: reconhecer (regra, sem IA)', () => {
  it('o modelo de sempre: emojis, *negrito*, quebras de linha, 14h, unidade pelo nome, serviço e profissional', () => {
    const r = rec('Agendamento confirmado 👑\n\n📅 *Data:* 30/11\n⏰ *Horário:* 14h\n📍 *Unidade:* Sumaré\n💆‍♀️ *Serviço:* Progressiva\n👩 *Profissional:* Carla\n\nQualquer dúvida é só chamar 💙');
    expect(r).toMatchObject({ data: { ano: 2026, mes: 11, dia: 30 }, hora: { h: 14, m: 0 }, unidade: 'sumare', servico: 'Progressiva', profissional: 'Carla' });
    expect(r!.inicio!.toISOString()).toBe(bahia(2026, 11, 30, 14).toISOString());
  });

  it('variações: tudo numa linha, maiúsculas, 14h30, "às", "dia", data com ano, "30 de novembro", nome comprido da unidade', () => {
    expect(rec('*AGENDAMENTO CONFIRMADO* ✅ Data 30/11 às 14h30 Unidade Salvador Norte Shopping')).toMatchObject({ data: { dia: 30, mes: 11 }, hora: { h: 14, m: 30 }, unidade: 'norte' });
    expect(rec('Olá, Ana! Agendamento confirmado: dia 10/12/2026, 9:00.')).toMatchObject({ data: { ano: 2026, mes: 12, dia: 10 }, hora: { h: 9, m: 0 } });
    expect(rec('agendamento   confirmado!!\nHorário: 15:45\nData: 30 de novembro')).toMatchObject({ data: { mes: 11, dia: 30 }, hora: { h: 15, m: 45 } });
    expect(rec('Agendamento confirmado 👑 Data 30/11 Hora 16hs Sumaré')).toMatchObject({ hora: { h: 16, m: 0 }, unidade: 'sumare' });
    // Valor, telefone e "2 hidratações" não viram hora nem data.
    const r = rec('Agendamento confirmado\nData 12/11\nServiço: 2 hidratações\nValor: R$ 150,00\nContato (71) 99975-4595');
    expect(r).toMatchObject({ data: { dia: 12, mes: 11 }, servico: '2 hidratações' });
    expect(r!.hora).toBeUndefined();
    expect(r!.inicio).toBeUndefined();
    // Sem unidade no texto: nenhuma (o serviço usa a da conversa).
    expect(rec('Agendamento confirmado 👑 Data 30/11 14:00')!.unidade).toBeUndefined();
    // Em dezembro, "05/01" é do ano que vem.
    expect(rec('Agendamento confirmado. Data 05/01 às 10h', bahia(2026, 12, 20, 10))).toMatchObject({ data: { ano: 2027, mes: 1, dia: 5 } });
  });

  it('não é a mensagem padrão: o gatilho no meio da frase, ou sem o gatilho', () => {
    expect(rec('Assim que pagar o sinal te mando o agendamento confirmado 30/11 14h')).toBeNull();
    expect(rec('Oi! Temos horário dia 30/11 às 14h, pode ser?')).toBeNull();
    expect(rec('')).toBeNull();
    expect(temGatilho('✅ *Agendamento confirmado*', G)).toBe(true);
    expect(temGatilho('Agendamentos confirmados hoje', G)).toBe(false);
    // Gatilho configurável.
    expect(rec('Horário reservado! Data 30/11 às 14h', agora, 'Horário reservado')).toMatchObject({ hora: { h: 14 } });
    expect(rec('Horário reservado! Data 30/11 às 14h')).toBeNull();
  });

  it('data no passado ou a mais de 120 dias: fora do prazo', () => {
    expect(foraDoPrazo(rec('Agendamento confirmado Data 01/11 14h')!, agora)).toBe('passado');
    expect(foraDoPrazo(rec('Agendamento confirmado Data 05/11 às 10h')!, agora)).toBe('passado');
    expect(foraDoPrazo(rec('Agendamento confirmado Data 05/11 às 13h30')!, agora)).toBeNull(); // mandada logo depois: vale
    expect(foraDoPrazo(rec('Agendamento confirmado Data 05/11')!, agora)).toBeNull(); // hoje, sem hora
    expect(foraDoPrazo(rec('Agendamento confirmado Data 30/04/2027 10h')!, agora)).toBe('longe');
    expect(foraDoPrazo(rec('Agendamento confirmado')!, agora)).toBeNull();
  });

  it('a configuração nasce ligada, com o gatilho e sem disparar automações', () => {
    expect(REGRAS_FUNIL_PADRAO.agendamentoMensagem).toEqual({ ligado: true, gatilho: 'Agendamento confirmado', dispararAutomacoes: false, finalizar: true });
  });
});

describe.each(ambientes)('mensagem de agendamento confirmado move para Agendado ($nome)', (amb) => {
  async function montar() {
    let servico: AgendamentoMensagem | undefined;
    const m = await montarFunis(amb, {
      unidadesQueAgendam: () => [{ id: 'norte', nome: 'Salvador Norte' }, { id: 'sumare', nome: 'Sumaré' }],
      mensagemEquipe: async (c, x) => void (await servico!.aoMensagemEquipe(c, x)),
      nps: true,
    });
    const leituras = new LeiturasMemoria();
    // Follow-up de verdade ouvindo os eventos: com a confirmação de agenda LIGADA (padrão), um agendamento comum programa mensagens.
    const armazemFu = new ArmazemFollowupMemoria();
    const followup = new Followup({ empresaId: 'imperio', armazem: armazemFu, repo: m.repo, sintonia: () => m.sintonia, agora: () => m.relogio.t });
    observarEventos(m.repo, (e) => followup.aoEvento(e));
    servico = new AgendamentoMensagem({
      empresaId: 'imperio',
      config: async () => (await m.regras.config()).agendamentoMensagem,
      funis: m.funis,
      repo: m.repo,
      unidades: () => UNIDADES,
      agendou: (c, a) => followup.agendouPelaMensagem(c.id, a),
      finalizar: (c) => m.nps!.finalizarEmSilencio(c, { motivo: 'agendado', porNome: 'Sintonia (agendamento confirmado)' }),
      marcarLida: async (c, em) => {
        for (const u of Object.values(m.gente)) await leituras.marcar(u.id, [c.id], em);
      },
      agora: () => m.relogio.t,
    });
    const etapas = await m.funis.etapas(m.sistema.id);
    const agendado = (u: string) => etapas.find((e) => e.chaveSistema === 'agendada' && e.unidade === u)!.id;
    const etapaTag = async (id: string) => (await m.funis.daConversa((await m.repo.buscarConversa(id))!))[0]!.etapa!.id;
    const eventos = async () => m.repo.eventosEntre(new Date(0), new Date(8.64e15));
    /** A equipe manda pelo celular (chega como deMim pela Evolution). */
    const peloCelular = async (c: Conversa, texto: string) => {
      m.avancar(1);
      await m.escreve(c, texto, true);
      await followup.ocioso();
    };
    /** Automações que mandariam mensagem ao entrar em qualquer etapa. */
    const automacoesQueMandam = async () => {
      for (const e of etapas) {
        const r = await m.como(m.gente.admin, 'POST', '/api/automacoes', { ligada: true, nome: `Ao entrar ${e.nome}`, funilId: m.sistema.id, gatilho: { tipo: 'entrou_na_etapa', etapaId: e.id }, passos: [{ tipo: 'enviar_mensagem', texto: 'Oi! Mensagem automática.' }] });
        expect(r.statusCode).toBe(201);
      }
    };
    /** Pesquisa de satisfação ligada (manda a pergunta ao finalizar) e automação de "atendimento finalizado" que manda mensagem. */
    const finalizarQueManda = async () => {
      expect((await m.como(m.gente.admin, 'PUT', '/api/nps/config', { ligada: true, pergunta: 'De 0 a 10, quanto nos recomendaria?', pedirComentario: false })).statusCode).toBe(200);
      const r = await m.como(m.gente.admin, 'POST', '/api/automacoes', { ligada: true, nome: 'Ao finalizar', gatilho: { tipo: 'atendimento_finalizado', motivos: [] }, passos: [{ tipo: 'enviar_mensagem', texto: 'Obrigada pelo atendimento!' }] });
      expect(r.statusCode).toBe(201);
    };
    const finalizacoes = async (id: string) => (await m.nps!.daConversa(id)).finalizacoes;
    return { m, servico: servico!, followup, armazemFu, leituras, agendado, etapaTag, eventos, peloCelular, automacoesQueMandam, finalizarQueManda, finalizacoes };
  }

  it('pelo celular: vai para "Agendado Sumaré" em silêncio, nada é enviado nem programado, o follow-up de venda para', async () => {
    const { m, servico, armazemFu, leituras, agendado, etapaTag, eventos, peloCelular, automacoesQueMandam, finalizarQueManda, finalizacoes } = await montar();
    const c = await m.conversa('norte', 'Ana', 'Oi, quero agendar uma progressiva');
    await peloCelular(c, 'Oi Ana! Tenho dia 30/11 às 14h, pode ser?');
    expect((await m.buscar(c.id)).etapa).toBe('em_conversa');
    // Um "você sumiu?" já programado (cadência) e os fixos do motor.
    await armazemFu.programar('imperio', { conversaId: c.id, tipo: 'cadencia', situacao: 'sem_resposta', passo: 0, total: 2, chave: `cad:${c.id}:x`, quando: new Date(m.relogio.t.getTime() + 3600_000), dados: {} }, m.relogio.t);
    await automacoesQueMandam();
    await finalizarQueManda();
    // A Bia marcou a conversa como não lida à mão.
    await leituras.desmarcar(m.gente.bia.id, [c.id]);
    const enviadosAntes = m.enviados.length;
    const movidaAntes = (await eventos()).filter((e) => e.tipo === 'etapa_movida').length;
    const execAntes = m.pool ? Number((await m.pool.query('select count(*) from sintonia.automacao_execucoes')).rows[0].count) : 0;

    await peloCelular(c, 'Agendamento confirmado 👑\n📅 *Data:* 30/11\n⏰ *Horário:* 14h\n📍 *Unidade:* Sumaré\n💆 *Serviço:* Progressiva');
    await m.automacoes.ocioso();
    await m.tick();

    expect((await m.buscar(c.id)).etapa).toBe('agendada');
    expect(await etapaTag(c.id)).toBe(agendado('sumare'));
    expect(servico.contagem.movida).toBe(1);
    // Silêncio: nada enviado, nenhuma automação, nenhum "etapa_movida" (webhooks, CAPI, transmissões).
    expect(m.enviados.length).toBe(enviadosAntes);
    if (m.pool) expect(Number((await m.pool.query('select count(*) from sintonia.automacao_execucoes')).rows[0].count)).toBe(execAntes);
    const evs = (await eventos()).filter((e) => e.conversaId === c.id);
    expect(evs.filter((e) => e.tipo === 'etapa_movida').length + (await eventos()).filter((e) => e.tipo === 'etapa_movida' && e.conversaId !== c.id).length).toBe(movidaAntes);
    expect(evs.some((e) => e.tipo === 'agendamento_ia' || e.tipo === 'agendamento_equipe')).toBe(false);
    expect(evs.find((e) => e.tipo === 'etapa_reorganizada')!.dados).toMatchObject({ de: 'em_conversa', para: 'agendada', motivo: 'agendamento_mensagem', unidade: 'sumare' });
    expect(evs.find((e) => e.tipo === 'agendamento_mensagem')!.dados).toMatchObject({ data: '2026-11-30', hora: '14:00', unidade: 'sumare', servico: 'Progressiva', silencio: true, movida: true });
    // Nenhuma confirmação, lembrete ou pós-atendimento programado; o "você sumiu?" foi cancelado.
    const envios = await armazemFu.envios(c.id);
    expect(envios.filter((x) => x.estado === 'pendente')).toEqual([]);
    expect(envios.find((x) => x.situacao === 'sem_resposta')!.estado).toBe('cancelado');
    expect((await m.repo.tarefasPendentes(c.id)).filter((t) => t.tipo.startsWith('followup'))).toEqual([]);
    // O horário ficou guardado (topo da conversa: "Agenda ...") sem pergunta feita.
    const fu = new Followup({ empresaId: 'imperio', armazem: armazemFu, repo: m.repo, sintonia: () => m.sintonia, agora: () => m.relogio.t });
    const selo = await fu.seloDaConversa(c.id);
    expect(selo.confirmacao).toMatchObject({ status: 'aguardando', servico: 'Progressiva' });
    expect(new Date(selo.confirmacao!.inicio).toISOString()).toBe(bahia(2026, 11, 30, 14).toISOString());
    expect(selo.cadencia).toBeNull();
    // dono 01/12: o atendimento ficou finalizado (motivo "Agendou"), em silêncio, e lido para toda a equipe.
    expect(await finalizacoes(c.id)).toMatchObject([{ motivo: 'agendado', porNome: 'Sintonia (agendamento confirmado)' }]);
    expect((await m.nps!.daConversa(c.id)).pesquisas).toEqual([]);
    expect(evs.some((e) => e.tipo === 'atendimento_finalizado')).toBe(false);
    expect(evs.find((e) => e.tipo === 'agendamento_mensagem')!.dados).toMatchObject({ finalizou: true });
    // dono 01/12: quem mandou fica no evento (relatórios por atendente) e uma 2ª confirmação não conta de novo.
    expect(typeof evs.find((e) => e.tipo === 'agendamento_mensagem')!.dados?.atendente).toBe('string');
    await peloCelular(c, 'Agendamento confirmado 👑\nData: 30/11 às 14h');
    const evs2 = (await eventos()).filter((e) => e.conversaId === c.id);
    expect(evs2.filter((e) => e.tipo === 'agendamento_mensagem')).toHaveLength(1);
    expect(evs2.filter((e) => e.tipo === 'agendamento_mensagem_repetido')).toHaveLength(1);
    expect(m.enviados.length).toBe(enviadosAntes);
    const agoraC = await m.buscar(c.id);
    expect(esperandoResposta(agoraC)).toBe(false);
    for (const u of Object.values(m.gente)) {
      expect(naoLidaPara(agoraC, (await leituras.doUsuario(u.id)).get(c.id), (await leituras.marcadasNaoLidas(u.id)).has(c.id))).toBe(false);
    }

    // A cliente responde "obrigada": segue Agendado (nada de "1/2" da confirmação, que nunca foi perguntada, nem nota
    // de pesquisa) e a conversa reabre como sempre (esperando, não lida).
    m.avancar(5);
    await m.escreve(c, 'Obrigada! 10');
    await m.automacoes.ocioso();
    const depois = await m.buscar(c.id);
    expect(depois.etapa).toBe('agendada');
    expect(m.enviados.length).toBe(enviadosAntes);
    expect(esperandoResposta(depois)).toBe(true);
    expect(naoLidaPara(depois, (await leituras.doUsuario(m.gente.carla.id)).get(c.id), false)).toBe(true);
    expect((await finalizacoes(c.id))[0]!.em.getTime()).toBeLessThan(depois.ultimaMensagemCliente!.getTime());

    // O horário passou: Finalizado, também em silêncio (o pós-venda/automação de Finalizado não dispara).
    m.relogio.t = bahia(2026, 11, 30, 15, 31);
    await m.tickRegras();
    await m.tick();
    expect((await m.buscar(c.id)).etapa).toBe('compareceu');
    expect(m.enviados.length).toBe(enviadosAntes);
    const fim = (await eventos()).filter((e) => e.conversaId === c.id && e.tipo === 'etapa_reorganizada').at(-1)!;
    expect(fim.dados).toMatchObject({ para: 'compareceu', motivo: 'horario_passou' });
    if (m.pool) expect(Number((await m.pool.query('select count(*) from sintonia.automacao_execucoes')).rows[0].count)).toBe(execAntes);
  });

  it('dono 01/12 (Fátima): a confirmação antiga, conferida antes do "não respondeu", move para Agendado', async () => {
    const { m, servico } = await montar();
    const c = await m.conversa('norte', 'Fatima');
    const em = m.relogio.t;
    m.avancar(90); // passou da janela de "mensagem nova"
    const r = await m.sintonia.comConversa(c.id, (x) => servico.recuperar(x, { texto: '[foto] Agendamento confirmado👑\nData: 30/11 Amanhã\nHorário: 09:00', em }));
    expect(r).toBe('movida');
    expect((await m.buscar(c.id)).etapa).toBe('agendada');
  });

  it('dono 01/12: agendou pelo botão Agendar (sem mensagem): o atendimento fica finalizado e lido; desligado não', async () => {
    const { m, servico, leituras, finalizacoes } = await montar();
    const c = await m.conversa('norte', 'Gal');
    m.avancar(1);
    expect(await servico.finalizarAgendado((await m.buscar(c.id))!)).toBe(true);
    expect(await finalizacoes(c.id)).toHaveLength(1);
    expect(await servico.finalizarAgendado((await m.buscar(c.id))!)).toBe(false); // já finalizado
    void leituras;
    await m.como(m.gente.admin, 'PUT', '/api/funis/regras', { agendamentoMensagem: { finalizar: false } });
    const d = await m.conversa('norte', 'Ivo');
    expect(await servico.finalizarAgendado((await m.buscar(d.id))!)).toBe(false);
    expect(await finalizacoes(d.id)).toEqual([]);
  });

  it('pela Sintonia também; sem data: Agendado da unidade da conversa, sem horário guardado', async () => {
    const { m, armazemFu, agendado, etapaTag, finalizarQueManda, finalizacoes } = await montar();
    await finalizarQueManda();
    const c = await m.conversa('norte', 'Bia');
    m.avancar(1);
    const antes = m.enviados.length;
    await m.sintonia.equipeEnviou(c.id, '*Agendamento confirmado* ✅\nTe esperamos!', 'Carla Lima');
    await m.automacoes.ocioso();
    expect((await m.buscar(c.id)).etapa).toBe('agendada');
    expect(await etapaTag(c.id)).toBe(agendado('norte'));
    expect(m.enviados.length).toBe(antes + 1); // só a própria mensagem da atendente (nem pesquisa, nem automação)
    expect(await finalizacoes(c.id)).toHaveLength(1);
    expect(await armazemFu.confirmacoesDa(c.id)).toEqual([]);
    // "Finalizar ao confirmar" desligado: move, mas não finaliza.
    await m.como(m.gente.admin, 'PUT', '/api/funis/regras', { agendamentoMensagem: { finalizar: false } });
    const d = await m.conversa('norte', 'Cora');
    m.avancar(1);
    await m.sintonia.equipeEnviou(d.id, 'Agendamento confirmado ✅ Data 30/11 10h', 'Carla Lima');
    await m.automacoes.ocioso();
    expect((await m.buscar(d.id)).etapa).toBe('agendada');
    expect(await finalizacoes(d.id)).toEqual([]);
    expect((await armazemFu.envios(c.id)).filter((x) => x.estado === 'pendente')).toEqual([]);
  });

  it('não move: histórico importado, data passada, mensagem atrasada, regra desligada, mensagem da cliente', async () => {
    const { m, servico, peloCelular } = await montar();
    // Histórico puxado do WhatsApp ao conectar.
    const h = await m.conversa('norte', 'Hist');
    m.avancar(1);
    await m.sintonia.importarHistorico([{ canalId: h.canalId, telefone: h.telefone, texto: 'Agendamento confirmado 👑 Data 30/11 14h', deMim: true, idExterno: 'hist-1', em: m.relogio.t }]);
    expect((await m.buscar(h.id)).etapa).toBe('entrada');
    // Data no passado.
    const p = await m.conversa('norte', 'Passado');
    await peloCelular(p, 'Agendamento confirmado 👑 Data 01/11 às 14h');
    expect((await m.buscar(p.id)).etapa).not.toBe('agendada');
    expect(servico.contagem.passado).toBe(1);
    // Mensagem do celular que chegou atrasada (sincronização).
    const a = await m.conversa('norte', 'Atrasada');
    m.avancar(1);
    await m.sintonia.receber({ canalId: a.canalId, telefone: a.telefone, texto: 'Agendamento confirmado Data 30/11 14h', deMim: true, idExterno: 'atr-1', em: new Date(m.relogio.t.getTime() - 3 * 3600_000) });
    expect((await m.buscar(a.id)).etapa).not.toBe('agendada');
    // A cliente escrevendo o texto não conta.
    const cli = await m.conversa('norte', 'Cliente');
    await m.escreve(cli, 'Agendamento confirmado? Data 30/11 14h');
    expect((await m.buscar(cli.id)).etapa).not.toBe('agendada');
    // Desligada pela tela (só a gestão).
    expect((await m.como(m.gente.carla, 'PUT', '/api/funis/regras', { agendamentoMensagem: { ligado: false } })).statusCode).toBe(403);
    const r = await m.como(m.gente.admin, 'PUT', '/api/funis/regras', { agendamentoMensagem: { ligado: false } });
    expect(r.statusCode).toBe(200);
    expect(r.json().regras.agendamentoMensagem).toEqual({ ligado: false, gatilho: 'Agendamento confirmado', dispararAutomacoes: false, finalizar: true });
    const d = await m.conversa('norte', 'Desligada');
    await peloCelular(d, 'Agendamento confirmado 👑 Data 30/11 14h');
    expect((await m.buscar(d.id)).etapa).not.toBe('agendada');
    expect(servico.contagem.desligado).toBe(1);
    expect((await m.como(m.gente.admin, 'PUT', '/api/funis/regras', { agendamentoMensagem: { gatilho: 'x' } })).json().erro).toMatch(/começo da mensagem/);
  });

  it('a equipe vence: moveu à mão depois, a regra não devolve; gatilho editado vale', async () => {
    const { m, peloCelular } = await montar();
    const c = await m.conversa('norte', 'Rosa');
    await peloCelular(c, 'Agendamento confirmado! Data 30/11 às 10h');
    expect((await m.buscar(c.id)).etapa).toBe('agendada');
    expect((await m.como(m.gente.carla, 'POST', `/api/conversas/${c.id}/funis/${m.sistema.id}`, { etapaId: m.etapasSistema.get('reagendar') })).statusCode).toBe(200);
    await peloCelular(c, 'Certo, te chamo para remarcar.');
    m.avancar(60);
    await m.tickRegras();
    expect((await m.buscar(c.id)).etapa).toBe('reagendar');
    // Gatilho próprio da empresa.
    await m.como(m.gente.admin, 'PUT', '/api/funis/regras', { agendamentoMensagem: { gatilho: 'Horário reservado' } });
    const d = await m.conversa('sumare', 'Duda');
    await peloCelular(d, 'Agendamento confirmado Data 30/11 10h');
    expect((await m.buscar(d.id)).etapa).not.toBe('agendada');
    await peloCelular(d, '💜 Horário reservado 💜\nData 30/11\n10:00');
    expect((await m.buscar(d.id)).etapa).toBe('agendada');
  });

  it('"Disparar as automações de Agendado" ligada: a automação de entrar em Agendado roda (ainda sem confirmação automática)', async () => {
    const { m, armazemFu, eventos, peloCelular, automacoesQueMandam } = await montar();
    await m.como(m.gente.admin, 'PUT', '/api/funis/regras', { agendamentoMensagem: { dispararAutomacoes: true } });
    const c = await m.conversa('norte', 'Gabi');
    await peloCelular(c, 'Oi Gabi!');
    await automacoesQueMandam();
    const antes = m.enviados.length;
    await peloCelular(c, 'Agendamento confirmado 👑 Data 30/11 14h Salvador Norte');
    await m.automacoes.ocioso();
    await m.tick();
    expect((await m.buscar(c.id)).etapa).toBe('agendada');
    expect(m.enviados.length).toBe(antes + 1);
    expect((await eventos()).some((e) => e.conversaId === c.id && e.tipo === 'etapa_mudou' && e.dados?.motivo === 'agendamento_mensagem')).toBe(true);
    expect((await armazemFu.envios(c.id)).filter((x) => x.estado === 'pendente')).toEqual([]);
  });

  it('controle: um agendamento comum (equipe pelo Agendar) programa a confirmação; a mensagem padrão não', async () => {
    const { m, armazemFu, followup } = await montar();
    const c = await m.conversa('norte', 'Lia');
    await m.sintonia.equipeAgendou(c.id, { tipo: 'agendou', agendamento: { trinksId: 4242, unidade: 'norte', servico: 'Progressiva', inicio: bahia(2026, 11, 30, 14), duracaoMin: 60 }, clienteTrinksId: 9 }, 'Carla Lima');
    await followup.ocioso();
    expect((await armazemFu.envios(c.id)).filter((x) => x.tipo === 'confirmacao' && x.estado === 'pendente').length).toBeGreaterThan(0);
  });
});
