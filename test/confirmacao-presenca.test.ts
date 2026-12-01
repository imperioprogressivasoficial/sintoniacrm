import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { Conversa } from '../src/domain.js';
import { lerHorario, temGatilho } from '../src/funis/agendamento-mensagem.js';
import { ConfirmacaoPresenca, lerPresenca } from '../src/funis/confirmacao-presenca.js';
import { ArmazemReorganizarMemoria, FonteReorganizarMemoria, FonteReorganizarPostgres, Reorganizar } from '../src/funis/reorganizar.js';
import { REGRAS_FUNIL_PADRAO } from '../src/funis/regras-funil.js';
import { proximaEtapa } from '../src/engine/etapas.js';
import { LeiturasMemoria } from '../src/app/leituras.js';
import { naoLidaPara } from '../src/conversa/lista-filtrada.js';
import { ArmazemFollowupMemoria } from '../src/followup/armazem.js';
import { Followup } from '../src/followup/followup.js';
import { observarEventos } from '../src/notificacoes/notificador.js';
import { bahia } from '../src/util/tempo.js';
import { ambientes, montarFunis, quinta } from './funis-ambiente.js';
import { poolDeTeste, temPostgres } from './repos.js';

/**
 * confirmacao-presenca (dono 01/12): "Essa mensagem é padrão para clientes, para confirmação do atendimento. Ou seja:
 * nova etapa antes de Finalizado." Mensagem da equipe "Podemos confirmar sua presença?" → etapa Confirmação, em silêncio;
 * "sim" → Confirmada (e finaliza em silêncio); "não vou conseguir" → Reagendar; sem resposta → fica; horário passou → Finalizado.
 */

const UNIDADES = [
  { id: 'norte', nomes: ['Salvador Norte', 'Salvador Norte Shopping'] },
  { id: 'sumare', nomes: ['Sumaré', 'Sumaré Salvador'] },
];
const G = 'Podemos confirmar sua presença';
/** A mensagem do print do dono (com a data que se quiser). */
const doDono = (quando: string) =>
  `Olá, maravilhosa!\nChegou seu momento especial aqui na Império Progressivas!\n\nPodemos confirmar sua presença?\n${quando} ?\n\nTemos uma especialista exclusiva te esperando com todo carinho só pra você!\nVai ser incrível❤️\n\nUnidade - Sumaré`;

describe('confirmação de presença: reconhecer (regra, sem IA)', () => {
  const agora = bahia(2026, 12, 1, 10); // ter., 01/12/2026
  it('a mensagem do print: "Amanhã 02/12 às 12:30", "Unidade - Sumaré"', () => {
    const t = doDono('Amanhã 02/12 às 12:30');
    expect(temGatilho(t, G, 'contem')).toBe(true);
    const r = lerHorario(t, { unidades: UNIDADES, agora });
    expect(r).toMatchObject({ data: { ano: 2026, mes: 12, dia: 2 }, hora: { h: 12, m: 30 }, unidade: 'sumare' });
    expect(r.inicio!.toISOString()).toBe(bahia(2026, 12, 2, 12, 30).toISOString());
  });

  it('variações: "hoje às 15h", "quinta 04/12 14h", "amanhã às 9h" sem data, maiúsculas/emojis; sem o texto não é', () => {
    expect(lerHorario('Podemos confirmar sua presença hoje às 15h?', { unidades: UNIDADES, agora })).toMatchObject({ data: { mes: 12, dia: 1 }, hora: { h: 15, m: 0 } });
    expect(lerHorario('Podemos confirmar sua presença? Quinta 04/12 14h, Salvador Norte', { unidades: UNIDADES, agora })).toMatchObject({ data: { mes: 12, dia: 4 }, hora: { h: 14 }, unidade: 'norte' });
    expect(lerHorario('Podemos confirmar sua presença amanhã às 9h?', { unidades: UNIDADES, agora })).toMatchObject({ data: { mes: 12, dia: 2 }, hora: { h: 9, m: 0 } });
    expect(lerHorario('Podemos confirmar sua presença na quinta às 10h?', { unidades: UNIDADES, agora })).toMatchObject({ data: { mes: 12, dia: 3 }, hora: { h: 10 } });
    expect(temGatilho('🙏 *PODEMOS CONFIRMAR SUA PRESENÇA??*', G, 'contem')).toBe(true);
    expect(temGatilho('Oi! Amanhã 02/12 às 12:30, tudo certo?', G, 'contem')).toBe(false);
  });

  it('a resposta da cliente', () => {
    for (const s of ['Sim pode confirmar', 'sim', 'Confirmo sim ❤️', 'Estarei lá!', 'ok', '👍', '✅🙏', 'Pode confirmar, obrigada']) expect([s, lerPresenca(s)]).toEqual([s, 'confirmado']);
    for (const s of ['Não vou conseguir ir', 'Preciso remarcar', 'nao posso amanha', 'Vou ter que cancelar', 'Tive um imprevisto']) expect([s, lerPresenca(s)]).toEqual([s, 'remarcar']);
    for (const s of ['Que horas mesmo?', 'Onde fica?', '']) expect(lerPresenca(s)).toBeNull();
  });

  it('o motor nunca tira de Confirmação por mensagem (nem para Follow up)', () => {
    expect(proximaEtapa('confirmacao', { tipo: 'mensagem_cliente' })).toBe('confirmacao');
    expect(proximaEtapa('confirmacao', { tipo: 'primeira_resposta', clienteEscreveu: true })).toBe('confirmacao');
    expect(proximaEtapa('confirmacao', { tipo: 'followups_esgotados' })).toBe('confirmacao');
    expect(proximaEtapa('confirmacao', { tipo: 'ia_classificou', etapa: 'em_conversa' })).toBe('confirmacao');
    expect(proximaEtapa('confirmacao', { tipo: 'ia_classificou', etapa: 'reagendar' })).toBe('reagendar');
    expect(proximaEtapa('confirmacao', { tipo: 'agendamento_cancelado' })).toBe('reagendar');
    expect(REGRAS_FUNIL_PADRAO.confirmacaoPresenca).toEqual({ ligado: true, gatilho: 'Podemos confirmar sua presença', dispararAutomacoes: false, finalizarAoConfirmar: true });
  });
});

describe.each(ambientes)('confirmação de presença no funil ($nome)', (amb) => {
  async function montar() {
    let servico: ConfirmacaoPresenca | undefined;
    const m = await montarFunis(amb, {
      unidadesQueAgendam: () => [{ id: 'norte', nome: 'Salvador Norte' }, { id: 'sumare', nome: 'Sumaré' }],
      mensagemEquipe: async (c, x) => void (await servico!.aoMensagemEquipe(c, x)),
      mensagemCliente: async (c, x) => void (await servico!.aoMensagemCliente(c, x)),
      mensagemPadraoEquipe: async (c, x) => servico!.vaiMover(c, x),
      nps: true,
    });
    const leituras = new LeiturasMemoria();
    const armazemFu = new ArmazemFollowupMemoria();
    const followup = new Followup({ empresaId: 'imperio', armazem: armazemFu, repo: m.repo, sintonia: () => m.sintonia, agora: () => m.relogio.t });
    observarEventos(m.repo, (e) => followup.aoEvento(e));
    servico = new ConfirmacaoPresenca({
      empresaId: 'imperio',
      config: async () => {
        const r = await m.regras.config();
        return { presenca: r.confirmacaoPresenca, remarcar: r.remarcar.ligado };
      },
      funis: m.funis,
      repo: m.repo,
      unidades: () => UNIDADES,
      pedir: (c, a) => followup.pediuPresencaPelaMensagem(c.id, a),
      responder: (c, s, t) => followup.presencaRespondida(c.id, s, t),
      finalizar: (c) => m.nps!.finalizarEmSilencio(c, { motivo: 'agendado', porNome: 'Sintonia (presença confirmada)' }),
      marcarLida: async (c, em) => {
        for (const u of Object.values(m.gente)) await leituras.marcar(u.id, [c.id], em);
      },
      agora: () => m.relogio.t,
    });
    const etapas = await m.funis.etapas(m.sistema.id);
    const confirmacao = etapas.find((e) => e.chaveSistema === 'confirmacao')!;
    const etapaTag = async (id: string) => (await m.funis.daConversa((await m.repo.buscarConversa(id))!))[0]!.etapa!.id;
    const eventos = async () => m.repo.eventosEntre(new Date(0), new Date(8.64e15));
    const execucoes = async () => (m.pool ? Number((await m.pool.query('select count(*) from sintonia.automacao_execucoes')).rows[0].count) : 0);
    const selo = () => new Followup({ empresaId: 'imperio', armazem: armazemFu, repo: m.repo, sintonia: () => m.sintonia, agora: () => m.relogio.t });
    const peloCelular = async (c: Conversa, texto: string) => {
      m.avancar(1);
      await m.escreve(c, texto, true);
      await followup.ocioso();
      await m.regras.ocioso();
    };
    const cliente = async (c: Conversa, texto: string) => {
      m.avancar(1);
      await m.escreve(c, texto);
      await followup.ocioso();
      await m.regras.ocioso();
      await m.automacoes.ocioso();
    };
    /** Tudo que mandaria mensagem: automações ao entrar em cada etapa, "Cliente confirmou o horário", finalizar + pesquisa. */
    const tudoQueManda = async () => {
      for (const e of etapas) {
        const r = await m.como(m.gente.admin, 'POST', '/api/automacoes', { ligada: true, nome: `Ao entrar ${e.nome}`, funilId: m.sistema.id, gatilho: { tipo: 'entrou_na_etapa', etapaId: e.id }, passos: [{ tipo: 'enviar_mensagem', texto: 'Oi! Mensagem automática.' }] });
        expect(r.statusCode).toBe(201);
      }
      expect((await m.como(m.gente.admin, 'POST', '/api/automacoes', { ligada: true, nome: 'Confirmou', gatilho: { tipo: 'agendou', quando: 'confirmou' }, passos: [{ tipo: 'enviar_mensagem', texto: 'Que bom que confirmou!' }] })).statusCode).toBe(201);
      expect((await m.como(m.gente.admin, 'POST', '/api/automacoes', { ligada: true, nome: 'Ao finalizar', gatilho: { tipo: 'atendimento_finalizado', motivos: [] }, passos: [{ tipo: 'enviar_mensagem', texto: 'Obrigada!' }] })).statusCode).toBe(201);
      expect((await m.como(m.gente.admin, 'PUT', '/api/nps/config', { ligada: true, pergunta: 'De 0 a 10?', pedirComentario: false })).statusCode).toBe(200);
    };
    return { m, servico: servico!, armazemFu, leituras, confirmacao, etapaTag, eventos, execucoes, selo, peloCelular, cliente, tudoQueManda };
  }

  it('o funil tem a etapa "Confirmação" entre os Agendados e o Finalizado', async () => {
    const { m } = await montar();
    const nomes = (await m.funis.etapas(m.sistema.id)).map((e) => e.nome);
    expect(nomes).toEqual(['Novo lead', 'Em atendimento', 'Reagendar', 'Follow up', 'Agendado Sumaré', 'Agendado Norte', 'Confirmação', 'Finalizado', 'Perdido']);
  });

  it('a mensagem do print move para Confirmação em silêncio; sem resposta fica; "sim" → Confirmada e finalizada em silêncio; horário passou → Finalizado', async () => {
    const { m, armazemFu, leituras, confirmacao, etapaTag, eventos, execucoes, selo, peloCelular, cliente, tudoQueManda } = await montar();
    // Cliente que só aparece agora na Sintonia (marcou por fora): antes ia para "Em atendimento" e depois "Follow up".
    const c = await m.conversa('norte', 'Ana', 'Oi');
    await tudoQueManda();
    const enviados = m.enviados.length;
    const exec = await execucoes();
    const movidas = (await eventos()).filter((e) => e.tipo === 'etapa_movida').length;

    await peloCelular(c, doDono('Amanhã 06/11 às 12:30')); // quinta 05/11 → amanhã, sexta
    await m.automacoes.ocioso();
    await m.tick();
    expect((await m.buscar(c.id)).etapa).toBe('confirmacao');
    expect(await etapaTag(c.id)).toBe(confirmacao.id);
    expect(m.enviados.length).toBe(enviados);
    expect(await execucoes()).toBe(exec);
    expect((await eventos()).filter((e) => e.tipo === 'etapa_movida').length).toBe(movidas);
    const ev = (await eventos()).find((e) => e.tipo === 'presenca_pedida' && e.conversaId === c.id)!;
    expect(ev.dados).toMatchObject({ data: '2026-11-06', hora: '12:30', unidade: 'sumare', silencio: true, movida: true });
    // Topo da conversa: "Agenda sex., 06/11, 12:30 · Aguardando"; nada programado (nem confirmação, nem lembrete).
    const s1 = await selo().seloDaConversa(c.id);
    expect(s1.confirmacao).toMatchObject({ status: 'aguardando' });
    expect(new Date(s1.confirmacao!.inicio).toISOString()).toBe(bahia(2026, 11, 6, 12, 30).toISOString());
    expect((await armazemFu.envios(c.id)).filter((x) => x.estado === 'pendente')).toEqual([]);

    // Sem resposta por horas: fica em Confirmação (nunca Follow up).
    m.avancar(5 * 60);
    await m.tickRegras();
    expect((await m.buscar(c.id)).etapa).toBe('confirmacao');

    // Ela responde "Sim pode confirmar": Confirmada, finalizada e lida, em silêncio (nem automação, nem pesquisa).
    await cliente(c, 'Sim pode confirmar 🙏');
    await m.tick();
    const depois = await m.buscar(c.id);
    expect(depois.etapa).toBe('confirmacao');
    expect((await selo().seloDaConversa(c.id)).confirmacao).toMatchObject({ status: 'confirmado' });
    expect((await m.nps!.daConversa(c.id)).finalizacoes).toMatchObject([{ motivo: 'agendado', porNome: 'Sintonia (presença confirmada)' }]);
    expect((await m.nps!.daConversa(c.id)).pesquisas).toEqual([]);
    expect(naoLidaPara(depois, (await leituras.doUsuario(m.gente.carla.id)).get(c.id), false)).toBe(false);
    expect((await eventos()).find((e) => e.tipo === 'confirmacao' && e.conversaId === c.id)!.dados).toMatchObject({ status: 'confirmado', silencio: true });
    expect(m.enviados.length).toBe(enviados);
    expect(await execucoes()).toBe(exec);

    // Passou o horário (+30 min): Finalizado, em silêncio.
    m.relogio.t = bahia(2026, 11, 6, 14, 1);
    await m.tickRegras();
    await m.tick();
    expect((await m.buscar(c.id)).etapa).toBe('compareceu');
    expect(m.enviados.length).toBe(enviados);
    expect(await execucoes()).toBe(exec);
  });

  it('"não vou conseguir" → Reagendar (a equipe é avisada, nada vai para a cliente); a confirmação vira "remarcar"', async () => {
    const { m, eventos, selo, peloCelular, cliente, tudoQueManda } = await montar();
    const c = await m.conversa('sumare', 'Bia', 'Oi');
    await peloCelular(c, 'Oi Bia! Podemos confirmar sua presença amanhã às 15h? Unidade Sumaré');
    expect((await m.buscar(c.id)).etapa).toBe('confirmacao');
    await tudoQueManda();
    const enviados = m.enviados.length;
    await cliente(c, 'Oi! Não vou conseguir ir amanhã 😔');
    expect((await m.buscar(c.id)).etapa).toBe('reagendar');
    expect((await selo().seloDaConversa(c.id)).confirmacao).toMatchObject({ status: 'remarcar' });
    expect((await eventos()).find((e) => e.tipo === 'confirmacao' && e.conversaId === c.id)!.dados).toMatchObject({ status: 'remarcar' });
    await m.tick();
    expect(m.enviados.length).toBe(enviados);
  });

  it('a reorganização não tira de Confirmação (nem volta para Agendado com o horário pela frente)', async () => {
    const { m, peloCelular } = await montar();
    const c = await m.conversa('norte', 'Rena', 'Oi');
    await peloCelular(c, 'Podemos confirmar sua presença amanhã às 10h? Unidade Sumaré');
    expect((await m.buscar(c.id)).etapa).toBe('confirmacao');
    m.avancar(13 * 60);
    const r = new Reorganizar({
      empresaId: 'imperio',
      repo: m.repo,
      funis: m.funis,
      fonte: m.pool ? new FonteReorganizarPostgres(m.pool, m.repo) : new FonteReorganizarMemoria(m.repo),
      armazem: new ArmazemReorganizarMemoria(),
      iaLigada: () => false,
      comConversa: (id, fn) => m.sintonia.comConversa(id, fn),
      agora: () => m.relogio.t,
    });
    await r.rodarUmaVez('teste-presenca', 'Teste');
    expect((await m.buscar(c.id)).etapa).toBe('confirmacao');
  });

  it('fora da regra: histórico importado, desligada, mensagem da cliente com o texto; outra resposta não mexe', async () => {
    const { m, peloCelular, cliente } = await montar();
    const h = await m.conversa('norte', 'Hist');
    m.avancar(1);
    await m.sintonia.importarHistorico([{ canalId: h.canalId, telefone: h.telefone, texto: doDono('Amanhã 06/11 às 12:30'), deMim: true, idExterno: 'hist-p1', em: m.relogio.t }]);
    expect((await m.buscar(h.id)).etapa).toBe('entrada');
    const x = await m.conversa('norte', 'Cli');
    await cliente(x, 'Podemos confirmar sua presença amanhã?');
    expect((await m.buscar(x.id)).etapa).not.toBe('confirmacao');
    const d = await m.conversa('norte', 'Duda');
    await peloCelular(d, 'Podemos confirmar sua presença amanhã às 10h?');
    await cliente(d, 'Que horas mesmo?');
    expect((await m.buscar(d.id)).etapa).toBe('confirmacao');
    expect((await m.como(m.gente.admin, 'PUT', '/api/funis/regras', { confirmacaoPresenca: { ligado: false } })).statusCode).toBe(200);
    const e = await m.conversa('norte', 'Eva');
    await peloCelular(e, 'Podemos confirmar sua presença amanhã às 10h?');
    expect((await m.buscar(e.id)).etapa).not.toBe('confirmacao');
    // "Agendamento confirmado" repetido para quem está em Confirmação não volta para Agendado (regra irmã) — e a
    // reorganização não tira de Confirmação (testado em reorganizar-funil).
  });
});

describe.skipIf(!temPostgres)('migração 814 (postgres)', () => {
  it('cria a etapa "Confirmação" no funil do sistema e conversas.etapa aceita a chave nova; roda de novo sem estragar', async () => {
    const m = await montarFunis(ambientes.find((a) => a.nome === 'postgres')!);
    const pool = m.pool ?? (await poolDeTeste());
    await pool.query(`delete from sintonia.tags where funil_id = $1 and chave_sistema = 'confirmacao'`, [m.sistema.id]);
    const sql = readFileSync(new URL('../db/migrations/814_etapa_confirmacao.sql', import.meta.url), 'utf8');
    for (let i = 0; i < 2; i++) {
      const cli = await pool.connect();
      try {
        await cli.query('begin');
        await cli.query(sql);
        await cli.query('commit');
      } finally {
        cli.release();
      }
    }
    const { rows } = await pool.query(`select nome, cor, ordem from sintonia.tags where funil_id = $1 and chave_sistema = 'confirmacao'`, [m.sistema.id]);
    expect(rows).toEqual([{ nome: 'Confirmação', cor: '#05A2C2', ordem: 15 }]);
    const c = await m.conversa('norte', 'Mig');
    await pool.query(`update sintonia.conversas set etapa = 'confirmacao' where id = $1`, [c.id]);
    expect((await m.buscar(c.id)).etapa).toBe('confirmacao');
    await expect(pool.query(`update sintonia.conversas set etapa = 'inventada' where id = $1`, [c.id])).rejects.toThrow();
  });
});

void quinta;
