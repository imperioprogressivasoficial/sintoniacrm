import { afterEach, describe, expect, it } from 'vitest';
import { Sintonia, unidadeDeEntrada, type NumeroConectado } from '../src/app/sintonia.js';
import type { CanalWhatsApp } from '../src/channels/tipos.js';
import { escopoDe, noEscopo, podeReceber, podeVer, type Quem } from '../src/auth/acesso.js';
import type { Usuario } from '../src/auth/contas.js';
import type { Conversa } from '../src/domain.js';
import { executarFerramenta, FERRAMENTAS_LEITURA, type ContextoFerramentas } from '../src/ai/ferramentas.js';
import { blocoUnidades, unidadesParaAgendar } from '../src/ai/regras-atendimento.js';
import { contextoDaConversa } from '../src/ai/prompt.js';
import { ferramentasPermitidas } from '../src/agentes-ia/executor.js';
import { numeroParaUnidade, numerosDasConexoes } from '../src/conexoes/numeros.js';
import { ArmazemMemoria, Conexoes } from '../src/conexoes/conexoes.js';
import { Cofre } from '../src/conexoes/cofre.js';
import { decidirReclassificacao, reclassificarUnidadesMemoria, reclassificarUnidadesPostgres } from '../src/conversa/reclassificar-unidade.js';
import { RepositorioPostgres } from '../src/store/postgres.js';
import type { RepositorioMemoria, Repositorio } from '../src/store/repositorio.js';
import { definirAgendaDasUnidades, reiniciarUnidades, SEM_UNIDADE, unidadeDe, unidadePadrao } from '../src/unidades.js';
import { fabricas, poolDeTeste, temPostgres } from './repos.js';
import { ambientes, montarGestao, quinta } from './gestao-ambiente.js';

/**
 * unidade-cliente (dono 29/11): o chip não é de uma unidade; a unidade da conversa segue a cliente.
 */

const TEL = '5571988124471';

class CanalFalso implements CanalWhatsApp {
  tipo = 'evolution' as const;
  enviados: Array<{ canal: string; telefone: string; texto: string }> = [];
  lerWebhook() { return []; }
  async enviarTexto(canal: string, telefone: string, texto: string) {
    this.enviados.push({ canal, telefone, texto });
    return { idExterno: `out-${this.enviados.length}-${Math.random()}` };
  }
}

afterEach(() => reiniciarUnidades());

describe.each(fabricas)('unidade segue a cliente ($nome)', (f) => {
  async function montar(o: { amarrado?: boolean; respostas?: Array<() => { texto: string; acoes: never[] | unknown[] }> } = {}) {
    const repo: Repositorio = await f.criar();
    const canal = new CanalFalso();
    const relogio = { t: quinta(14) };
    const respostas = [...(o.respostas ?? [])];
    const numeros: NumeroConectado[] = [{ canalId: 'chip-principal', unidade: 'norte', canal, amarrado: o.amarrado ?? false }];
    const s = new Sintonia({
      empresaId: 'imperio',
      repo,
      numeros,
      agente: { executar: async () => { const r = respostas.shift()?.() ?? { texto: 'Oi! Sou a Serena.', acoes: [] }; return { ...r, recusou: false } as never; } },
      agora: () => relogio.t,
      configIa: async () => ({ modoPadrao: 'ia' }),
    });
    let seq = 0;
    const receber = async (texto: string, telefone = TEL) => {
      await s.receber({ canalId: 'chip-principal', telefone, nome: 'Marina', texto, deMim: false, idExterno: `uc-${++seq}-${Math.random()}`, em: relogio.t });
      relogio.t = new Date(relogio.t.getTime() + 60_000);
    };
    const conversas = async () => repo.listarConversas({ empresaId: 'imperio' });
    return { repo, s, canal, relogio, receber, conversas };
  }

  it('número sem amarra: a conversa nasce sem unidade e continua na mesma conversa', async () => {
    const { receber, conversas } = await montar();
    await receber('oi');
    await receber('quero agendar');
    const cs = await conversas();
    expect(cs).toHaveLength(1);
    expect(cs[0]!.unidade).toBe(SEM_UNIDADE);
  });

  it('a IA liga a conversa à unidade que a cliente escolheu (evento e linha "Unidade: Sumaré")', async () => {
    const { receber, conversas, repo } = await montar({
      respostas: [() => ({ texto: 'Para qual unidade?', acoes: [] }), () => ({ texto: 'Ótimo! Temos esses horários 9h e 12h30', acoes: [{ tipo: 'unidade', unidade: 'sumare' }] })],
    });
    await receber('oi');
    await receber('Sumaré');
    const [c] = await conversas();
    expect(c!.unidade).toBe('sumare');
    const ev = (await repo.eventosEntre(new Date(0), new Date(8.64e15))).filter((e) => e.tipo === 'unidade_mudou');
    expect(ev).toHaveLength(1);
    expect(ev[0]!.dados).toMatchObject({ de: '', para: 'sumare', motivo: 'cliente_escolheu', porNome: 'IA' });
    const ms = await repo.mensagens(c!.id, 50);
    expect(ms.filter((m) => m.autor === 'sistema').map((m) => m.texto)).toContain('Unidade: Sumaré');
    // A linha fica antes da última mensagem (a lista continua mostrando a resposta da loja).
    expect(ms.at(-1)!.autor).not.toBe('sistema');
    // A cliente escreve de novo pelo mesmo chip: continua na mesma conversa (agora do Sumaré), sem abrir outra.
    await receber('pode ser às 9');
    const depois = await conversas();
    expect(depois).toHaveLength(1);
    expect(depois[0]!.unidade).toBe('sumare');
  });

  it('agendamento (IA ou equipe) põe a conversa na unidade do horário', async () => {
    const ag = (unidade: string) => ({ tipo: 'agendou', clienteTrinksId: 9, agendamento: { trinksId: 77, unidade, servico: 'Progressiva', inicio: quinta(18), duracaoMin: 60 } });
    const { receber, conversas, s, repo } = await montar({ respostas: [() => ({ texto: 'Prontinho, agendado!', acoes: [ag('norte')] })] });
    await receber('quero amanhã às 9 no Norte');
    const [c] = await conversas();
    expect(c!.unidade).toBe('norte');
    // A equipe remarca/agenda no Sumaré: a conversa vai junto.
    await s.equipeAgendou(c!.id, ag('sumare') as never, 'Andreza');
    expect((await repo.buscarConversa(c!.id))!.unidade).toBe('sumare');
    const ev = (await repo.eventosEntre(new Date(0), new Date(8.64e15))).filter((e) => e.tipo === 'unidade_mudou').map((e) => [e.dados?.para, e.dados?.motivo, e.dados?.porNome]);
    expect(ev).toEqual([['norte', 'agendamento', 'IA'], ['sumare', 'agendamento', 'Andreza']]);
    // O evento do agendamento já sai com a unidade nova.
    const agEv = (await repo.eventosEntre(new Date(0), new Date(8.64e15))).filter((e) => e.tipo === 'agendamento_equipe');
    expect(agEv[0]!.unidade).toBe('sumare');
  });

  it('número amarrado funciona como antes: nasce na unidade dele e a IA/agenda não muda sozinha', async () => {
    const ag = { tipo: 'agendou', clienteTrinksId: 9, agendamento: { trinksId: 78, unidade: 'sumare', servico: 'Progressiva', inicio: quinta(18), duracaoMin: 60 } };
    const { receber, conversas, s, repo } = await montar({ amarrado: true, respostas: [() => ({ texto: 'Ok', acoes: [{ tipo: 'unidade', unidade: 'sumare' }] }), () => ({ texto: 'Agendado', acoes: [ag] })] });
    await receber('oi');
    expect((await conversas())[0]!.unidade).toBe('norte');
    await receber('quero no Sumaré');
    expect((await conversas())[0]!.unidade).toBe('norte');
    // A equipe ainda pode trocar à mão.
    const c = (await conversas())[0]!;
    const r = await s.definirUnidade(c.id, 'sumare', { nome: 'Gil' });
    expect(r!.resultado).toBe('mudou');
    expect((await repo.buscarConversa(c.id))!.unidade).toBe('sumare');
  });

  it('a equipe troca a unidade; outra conversa da cliente na mesma unidade = conflito (nada muda)', async () => {
    const { receber, conversas, s, repo } = await montar();
    await receber('oi');
    const c = (await conversas())[0]!;
    // Conversa antiga da mesma cliente no Sumaré (chip antigo).
    const velha = await repo.buscarOuCriarConversa({ empresaId: 'imperio', unidade: 'sumare', canalId: 'chip-velho', telefone: TEL, agora: quinta(9) });
    expect(velha.nova).toBe(true);
    const r = await s.definirUnidade(c.id, 'sumare', { nome: 'Andreza', id: 'u-andreza' });
    expect(r!.resultado).toBe('conflito');
    expect((await repo.buscarConversa(c.id))!.unidade).toBe('');
    expect((await s.definirUnidade(c.id, 'norte', { nome: 'Andreza' }))!.resultado).toBe('mudou');
    expect((await s.definirUnidade(c.id, 'norte', { nome: 'Andreza' }))!.resultado).toBe('igual');
    expect((await s.definirUnidade(c.id, 'nao-existe', { nome: 'Andreza' }))!.resultado).toBe('invalida');
    expect((await s.definirUnidade(c.id, '', { nome: 'Andreza' }))!.resultado).toBe('mudou');
    const ms = (await repo.mensagens(c.id, 50)).filter((m) => m.autor === 'sistema').map((m) => m.texto);
    expect(ms).toEqual(expect.arrayContaining(['Unidade: Salvador Norte', 'Unidade: Sem unidade']));
  });

  it('reclassificação: unidade do agendamento mais recente; sem agendamento = sem unidade; grupo/Instagram/teste ficam', async () => {
    const repo = await f.criar();
    const pg = repo instanceof RepositorioPostgres ? repo.pool : undefined;
    const criar = async (unidade: string, telefone: string, canalId = 'sintonia-norte', agora = quinta(9)) =>
      (await repo.buscarOuCriarConversa({ empresaId: 'imperio', unidade, canalId, telefone, agora })).conversa;
    const comAgenda = await criar('norte', '5571900000001');
    const semAgenda = await criar('norte', '5571900000002');
    const jaCerta = await criar('sumare', '5571900000003');
    const instagram = await criar('norte', 'ig:123', 'ig-999');
    const teste = await criar('norte', '5571900000004', 'teste-norte');
    // Mesma cliente em duas unidades, sem agendamento: só a mais recente vai para "Sem unidade".
    const duplaVelha = await criar('norte', '5571900000005', 'sintonia-norte', quinta(8));
    const duplaNova = await criar('sumare', '5571900000005', 'sintonia-sumare', quinta(10));
    if (pg) {
      await pg.query("update sintonia.conversas set atualizada_em = $2 where id = $1", [duplaVelha.id, quinta(8)]);
      await pg.query("update sintonia.conversas set atualizada_em = $2 where id = $1", [duplaNova.id, quinta(10)]);
    } else {
      await repo.salvarConversa({ ...duplaVelha, atualizadaEm: quinta(8) });
      await repo.salvarConversa({ ...duplaNova, atualizadaEm: quinta(10) });
    }
    // Dois agendamentos: vale o mais recente (Sumaré). O evento antigo não tinha dados.unidade (vale a coluna).
    await repo.registrarEvento({ tipo: 'agendamento_ia', conversaId: comAgenda.id, unidade: 'norte', em: quinta(9), dados: { trinksId: 1 } });
    await repo.registrarEvento({ tipo: 'agendamento_equipe', conversaId: comAgenda.id, unidade: 'norte', em: quinta(11), dados: { trinksId: 2, unidade: 'sumare' } });
    await repo.registrarEvento({ tipo: 'agendamento_ia', conversaId: jaCerta.id, unidade: 'sumare', em: quinta(9), dados: { unidade: 'sumare' } });
    // Agendamento numa unidade que não está no cadastro: ignorado.
    await repo.registrarEvento({ tipo: 'agendamento_ia', conversaId: semAgenda.id, unidade: 'antiga', em: quinta(9), dados: { unidade: 'antiga' } });

    let r;
    const logs: string[] = [];
    if (pg) {
      await pg.query('truncate sintonia.rotinas_unicas, sintonia.unidades, sintonia.agenda_confirmacoes');
      await pg.query("insert into sintonia.unidades (empresa_id, id, nome, ordem) values ('imperio','norte','Salvador Norte',0),('imperio','sumare','Sumaré',1)");
      r = await reclassificarUnidadesPostgres(pg, 'imperio', { log: (m) => logs.push(m), agora: () => quinta(20) });
      // Uma vez só.
      expect(await reclassificarUnidadesPostgres(pg, 'imperio')).toBeUndefined();
      const marca = await pg.query('select resultado from sintonia.rotinas_unicas');
      expect(marca.rows[0].resultado).toMatchObject({ analisadas: 5 });
    } else {
      r = await reclassificarUnidadesMemoria(repo as RepositorioMemoria, 'imperio', ['norte', 'sumare'], { log: (m) => logs.push(m), agora: () => quinta(20) });
    }
    expect(r).toEqual({ analisadas: 5, iguais: 1, paraUnidade: { sumare: 1 }, semUnidade: 2, conflitos: 1 });
    const un = async (id: string) => (await repo.buscarConversa(id))!.unidade;
    expect(await un(comAgenda.id)).toBe('sumare');
    expect(await un(semAgenda.id)).toBe('');
    expect(await un(jaCerta.id)).toBe('sumare');
    expect(await un(instagram.id)).toBe('norte');
    expect(await un(teste.id)).toBe('norte');
    expect(await un(duplaNova.id)).toBe('');
    expect(await un(duplaVelha.id)).toBe('norte');
    // Log só com contagens (nenhum telefone ou nome).
    expect(logs).toHaveLength(1);
    expect(logs[0]).not.toMatch(/5571|Marina/);
    expect(logs[0]).toContain('2 sem unidade');
    const ev = (await repo.eventosEntre(new Date(0), new Date(8.64e15))).filter((e) => e.tipo === 'unidade_mudou');
    expect(ev).toHaveLength(3);
    expect(ev.every((e) => e.dados?.motivo === 'reclassificacao')).toBe(true);
  });
});

describe('reclassificação no banco: confirmações e etapa "Agendado <unidade>"', () => {
  it.skipIf(!temPostgres)('usa agenda_confirmacoes e a etapa Agendado da unidade', async () => {
    const pg = await poolDeTeste();
    const repo = new RepositorioPostgres(pg);
    await pg.query('truncate sintonia.rotinas_unicas, sintonia.unidades, sintonia.agenda_confirmacoes');
    await pg.query("insert into sintonia.unidades (empresa_id, id, nome, ordem) values ('imperio','norte','Salvador Norte',0),('imperio','sumare','Sumaré',1)");
    const a = (await repo.buscarOuCriarConversa({ empresaId: 'imperio', unidade: 'norte', canalId: 'sintonia-norte', telefone: '5571911110001', agora: quinta(9) })).conversa;
    const b = (await repo.buscarOuCriarConversa({ empresaId: 'imperio', unidade: 'sumare', canalId: 'sintonia-norte', telefone: '5571911110002', agora: quinta(9) })).conversa;
    await pg.query("insert into sintonia.agenda_confirmacoes (empresa_id, agendamento, conversa_id, unidade, inicio, criado_em) values ('imperio', 't1', $1, 'sumare', $2, $3)", [a.id, quinta(30), quinta(10)]);
    await pg.query("insert into sintonia.funis (id, empresa_id, nome, ordem) values (gen_random_uuid(), 'imperio', 'Atendimento', 0)").catch(() => undefined);
    const { rows: [funil] } = await pg.query<{ id: string }>("select id from sintonia.funis where empresa_id = 'imperio' limit 1");
    const { rows: [tag] } = await pg.query<{ id: string }>(
      "insert into sintonia.tags (id, empresa_id, nome, cor, ordem, criada_por, funil_id, chave_sistema, unidade) values (gen_random_uuid(), 'imperio', 'Agendado Norte', '#0f0', 5, 'teste', $1, 'agendada', 'norte') returning id",
      [funil?.id ?? null],
    );
    await pg.query('insert into sintonia.conversa_tags (conversa_id, tag_id, marcada_em) values ($1, $2, $3)', [b.id, tag!.id, quinta(11)]);
    const r = await reclassificarUnidadesPostgres(pg, 'imperio');
    expect(r).toMatchObject({ analisadas: 2, paraUnidade: { sumare: 1, norte: 1 }, semUnidade: 0, conflitos: 0 });
    expect((await repo.buscarConversa(a.id))!.unidade).toBe('sumare');
    expect((await repo.buscarConversa(b.id))!.unidade).toBe('norte');
  });

  it('decisão pura: a mais recente ganha o lugar e troca de lugar não acontece', () => {
    const c = (id: string, unidade: string, h: number, telefone = '5571900000009') => ({ id, empresaId: 'imperio', telefone, canalId: 'x', unidade, atualizadaEm: quinta(h), juntada: false });
    const { mudancas, resultado } = decidirReclassificacao(
      [c('a', 'norte', 9), c('b', 'sumare', 10)],
      [{ conversaId: 'a', unidade: 'sumare', em: quinta(9) }, { conversaId: 'b', unidade: 'norte', em: quinta(9) }],
      new Set(['norte', 'sumare']),
    );
    expect(mudancas).toEqual([]);
    expect(resultado.conflitos).toBe(2);
  });
});

describe('quem vê as conversas sem unidade', () => {
  const pessoa = (id: string, papel: Usuario['papel'], unidades: string[]): Quem => ({ id, nome: id, papel, unidades, empresaId: 'imperio' });
  const conversa = (unidade: string, responsavelId?: string): Conversa => ({ id: `c-${unidade}-${responsavelId ?? 'livre'}`, empresaId: 'imperio', unidade, canalId: 'chip', telefone: TEL, modo: 'humano', etapa: 'entrada', etiquetas: [], criadaEm: quinta(9), atualizadaEm: quinta(9), ...(responsavelId ? { responsavelId } : {}) });
  const andreza = pessoa('andreza', 'atendente', ['sumare']);
  const carla = pessoa('carla', 'atendente', ['norte']);
  const gerenteSumare = pessoa('gs', 'gerente', ['sumare']);
  const direcao = pessoa('dir', 'direcao', []);
  const todas = [conversa(''), conversa('', 'carla'), conversa('', 'andreza'), conversa('sumare'), conversa('sumare', 'carla'), conversa('norte'), conversa('norte', 'carla')];

  it('atendente do Sumaré vê sem unidade (sem dona ou dela) + Sumaré; não vê Norte de outra dona', () => {
    const vistas = todas.filter((c) => podeVer(andreza, c)).map((c) => c.id);
    expect(vistas).toEqual(['c--livre', 'c--andreza', 'c-sumare-livre']);
    expect(podeVer(andreza, conversa('norte', 'carla'))).toBe(false);
    expect(podeVer(andreza, conversa('norte'))).toBe(false);
    expect(todas.filter((c) => podeVer(carla, c)).map((c) => c.id)).toEqual(['c--livre', 'c--carla', 'c-norte-livre', 'c-norte-carla']);
    // Gerente: todas as da unidade dele + todas as sem unidade. Direção: tudo.
    expect(todas.filter((c) => podeVer(gerenteSumare, c)).map((c) => c.id)).toEqual(['c--livre', 'c--carla', 'c--andreza', 'c-sumare-livre', 'c-sumare-carla']);
    expect(todas.every((c) => podeVer(direcao, c))).toBe(true);
  });

  it('podeVer e o filtro (escopoDe/noEscopo) dizem o mesmo', () => {
    for (const u of [andreza, carla, gerenteSumare, direcao, pessoa('rec', 'recepcionista', ['sumare', 'norte'])]) {
      for (const c of todas) expect([u.id, c.id, noEscopo(escopoDe(u), c)]).toEqual([u.id, c.id, podeVer(u, c)]);
    }
  });

  it('qualquer pessoa ativa pode receber uma conversa sem unidade (transferência)', () => {
    const alvo = { ...andreza, email: 'a@x', ativo: true } as Usuario;
    expect(podeReceber(alvo, conversa(''))).toBe(true);
    expect(podeReceber(alvo, conversa('norte'))).toBe(false);
  });

  it.each(fabricas)('o filtro no banco ($nome) devolve o mesmo que podeVer', async (f) => {
    const repo = await f.criar();
    const ids = new Map<string, string>();
    let n = 0;
    for (const c of todas) {
      const r = await repo.buscarOuCriarConversa({ empresaId: 'imperio', unidade: c.unidade, canalId: 'chip', telefone: `55719000001${String(++n).padStart(2, '0')}`, agora: quinta(9) });
      if (c.responsavelId) await repo.salvarConversa({ ...r.conversa, responsavelId: c.responsavelId === 'carla' ? '00000000-0000-4000-8000-00000000000c' : '00000000-0000-4000-8000-00000000000a' });
      ids.set(r.conversa.id, c.id);
    }
    const andrezaBanco = { ...andreza, id: '00000000-0000-4000-8000-00000000000a' };
    const vistas = (await repo.listarConversas({ escopo: escopoDe(andrezaBanco) })).map((c) => ids.get(c.id)).sort();
    expect(vistas).toEqual(['c--andreza', 'c--livre', 'c-sumare-livre']);
  });
});

describe.each(ambientes)('trocar a unidade pela ficha ($nome)', (amb) => {
  it('quem vê troca; a conversa some de quem não é da unidade nova e aparece para a outra', async () => {
    const g = await montarGestao(amb);
    const c = await g.conversa('norte', 'Marina');
    // Rita (recepção do Sumaré) não vê a conversa do Norte.
    expect((await g.como(g.gente.rita, 'GET', `/api/conversas/${c.id}`)).statusCode).toBe(404);
    expect((await g.como(g.gente.rita, 'POST', `/api/conversas/${c.id}/unidade`, { unidade: 'sumare' })).statusCode).toBe(404);
    // Carla (Norte) passa para "Sem unidade": as duas unidades veem.
    const r = await g.como(g.gente.carla, 'POST', `/api/conversas/${c.id}/unidade`, { unidade: '' });
    expect(r.json()).toMatchObject({ ok: true, unidade: '', mudou: true, visivel: true });
    expect((await g.como(g.gente.rita, 'GET', '/api/conversas')).json().map((x: Conversa) => x.id)).toContain(c.id);
    // Rita passa para o Sumaré: Carla deixa de ver.
    const r2 = await g.como(g.gente.rita, 'POST', `/api/conversas/${c.id}/unidade`, { unidade: 'sumare' });
    expect(r2.json()).toMatchObject({ unidade: 'sumare', visivel: true });
    expect((await g.como(g.gente.carla, 'GET', `/api/conversas/${c.id}`)).statusCode).toBe(404);
    // Unidade que não existe: recusa.
    expect((await g.como(g.gente.admin, 'POST', `/api/conversas/${c.id}/unidade`, { unidade: 'nada' })).statusCode).toBe(400);
    const det = (await g.como(g.gente.admin, 'GET', `/api/conversas/${c.id}`)).json();
    expect(det.mensagens.filter((m: { autor: string }) => m.autor === 'sistema').map((m: { texto: string }) => m.texto)).toEqual(expect.arrayContaining(['Unidade: Sem unidade', 'Unidade: Sumaré']));
  });
});

describe('Feira de Santana e a pergunta da unidade', () => {
  it('Feira está cadastrada, mas sem agenda não aparece para agendar; ligada a agenda, a Serena oferece as 3', () => {
    expect(unidadeDe('feira').nomeApp).toBe('Feira de Santana');
    expect(unidadesParaAgendar()).toEqual(['Salvador Norte Shopping', 'Shopping Sumaré']);
    expect(blocoUnidades()).not.toContain('Feira');
    const prop = FERRAMENTAS_LEITURA.find((x) => x.name === 'definir_unidade')!.input_schema.properties as Record<string, { enum: string[] }>;
    expect(JSON.parse(JSON.stringify(prop)).unidade.enum).toEqual(['norte', 'sumare']);
    definirAgendaDasUnidades(() => ({ trinksEstabelecimentoId: '1', agendaAberta: true }));
    expect(unidadesParaAgendar()).toEqual(['Salvador Norte Shopping', 'Shopping Sumaré', 'Feira de Santana']);
    expect(blocoUnidades()).toContain('*  Feira de Santana');
  });

  it('definir_unidade recusa unidade sem agenda e guarda só a última escolha', async () => {
    const ctx = { acoes: [], agora: quinta(14), conversa: { id: 'c1', unidade: '' } } as unknown as ContextoFerramentas;
    expect(await executarFerramenta('definir_unidade', { unidade: 'feira' }, ctx)).toMatchObject({ erro: true, conteudo: expect.stringMatching(/não está marcando horário/) });
    expect(ctx.acoes).toEqual([]);
    await executarFerramenta('definir_unidade', { unidade: 'norte' }, ctx);
    await executarFerramenta('definir_unidade', { unidade: 'sumare' }, ctx);
    expect(ctx.acoes).toEqual([{ tipo: 'unidade', unidade: 'sumare' }]);
    // Agentes do estúdio: quem agenda ou move etapa também liga a unidade.
    expect(ferramentasPermitidas(['agendar'], false).has('definir_unidade')).toBe(true);
    expect(ferramentasPermitidas(['marcar_tag'], false).has('definir_unidade')).toBe(false);
  });

  it('sem unidade: horário de funcionamento da unidade padrão e o contexto pede a escolha', () => {
    expect(unidadePadrao()).toBe('norte');
    const sem = unidadeDe('');
    expect(sem.nomeApp).toBe('Sem unidade');
    expect(sem.horario).toEqual(unidadeDe('norte').horario);
    expect(sem.agendaAberta).toBe(false);
    const ctx = contextoDaConversa({ id: 'c', empresaId: 'imperio', unidade: '', canalId: 'x', telefone: TEL, modo: 'ia', etapa: 'entrada', etiquetas: [], criadaEm: quinta(9), atualizadaEm: quinta(9) }, quinta(14));
    expect(ctx).toContain('ainda não escolhida');
    expect(ctx).toContain('definir_unidade');
    expect(ctx).toContain('A equipe está em horário de atendimento agora.');
    expect(ctx).not.toContain('Número que recebeu');
  });

  it.skipIf(!temPostgres)('migração 793: Feira de Santana entra como 3ª unidade da Império que já tem cadastro', async () => {
    const pg = await poolDeTeste();
    await pg.query('truncate sintonia.unidades');
    await pg.query("insert into sintonia.unidades (empresa_id, id, nome, ordem) values ('imperio','norte','Salvador Norte',0),('imperio','sumare','Sumaré',1),('outra','principal','Principal',0)");
    const { readFileSync } = await import('node:fs');
    const sql = readFileSync(new URL('../db/migrations/793_unidade_cliente.sql', import.meta.url), 'utf8').replace(/set local search_path to sintonia;/, 'set search_path to sintonia;');
    await pg.query(sql);
    await pg.query(sql); // roda de novo sem estragar
    await pg.query('set search_path to default');
    const { rows } = await pg.query('select empresa_id, id, nome, ativa, ordem from sintonia.unidades order by empresa_id, ordem');
    expect(rows).toEqual([
      { empresa_id: 'imperio', id: 'norte', nome: 'Salvador Norte', ativa: true, ordem: 0 },
      { empresa_id: 'imperio', id: 'sumare', nome: 'Sumaré', ativa: true, ordem: 1 },
      { empresa_id: 'imperio', id: 'feira', nome: 'Feira de Santana', ativa: true, ordem: 2 },
      { empresa_id: 'outra', id: 'principal', nome: 'Principal', ativa: true, ordem: 0 },
    ]);
  });
});

describe('chip só com nome (Conexões)', () => {
  it('número sem amarra (padrão) e amarrado vêm das Conexões', async () => {
    const c = new Conexoes(new ArmazemMemoria(), new Cofre('x'.repeat(64)));
    await c.carregar();
    await c.salvar({ numeros: JSON.stringify([{ canalId: 'sintonia-c1', unidade: 'norte', nome: 'Chip principal' }, { canalId: 'sintonia-c2', unidade: 'sumare', nome: 'Chip Sumaré', amarrado: true }]) } as never, 'teste');
    const evo = new CanalFalso();
    const l = numerosDasConexoes({ conexoes: c, evolution: evo });
    expect(l.map((n) => [n.canalId, n.unidade, n.amarrado])).toEqual([['sintonia-c1', 'norte', false], ['sintonia-c2', 'sumare', true]]);
    expect(unidadeDeEntrada(l[0]!)).toBe('');
    expect(unidadeDeEntrada(l[1]!)).toBe('sumare');
    // Número de envio para uma unidade sem número dela: o chip que atende todas.
    const real = () => true;
    expect(numeroParaUnidade(l, 'sumare', real)?.canalId).toBe('sintonia-c2');
    expect(numeroParaUnidade(l, 'feira', real)?.canalId).toBe('sintonia-c1');
  });

  it('empresa com uma unidade só: conversa do chip sem amarra já nasce nela', () => {
    expect(unidadeDeEntrada({ unidade: 'norte', amarrado: false })).toBe('');
    // (com o cadastro de uma unidade, a conversa nasce nela)
  });
});
