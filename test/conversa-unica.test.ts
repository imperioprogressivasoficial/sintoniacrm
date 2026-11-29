import { describe, expect, it } from 'vitest';
import { PREFIXO_TROCA_CANAL, Sintonia } from '../src/app/sintonia.js';
import type { CanalWhatsApp, MensagemRecebida, ModeloAprovado, ModeloEnvio } from '../src/channels/tipos.js';
import { canaisDe, registrarCanal, telefonesNoTexto, ultimaClienteNoCanal } from '../src/conversa-unica/canais.js';
import { ArmazemConversaUnicaMemoria, ArmazemConversaUnicaPostgres, ConversaUnica } from '../src/conversa-unica/conversa-unica.js';
import { registrarConversaUnica } from '../src/conversa-unica/rotas.js';
import type { Conversa } from '../src/domain.js';
import { RepositorioPostgres } from '../src/store/postgres.js';
import type { RepositorioMemoria, Repositorio } from '../src/store/repositorio.js';
import { ArmazemTagsMemoria, ArmazemTagsPostgres, type ArmazemTags } from '../src/tags/tags.js';
import Fastify from 'fastify';
import { fabricas } from './repos.js';

// ---------------------------------------------------------------- canais falsos
class CanalFalso implements CanalWhatsApp {
  enviados: Array<{ canal: string; telefone: string; texto: string; modelo?: string }> = [];
  constructor(readonly tipo: CanalWhatsApp['tipo']) {}
  lerWebhook() { return []; }
  async enviarTexto(canal: string, telefone: string, texto: string) {
    this.enviados.push({ canal, telefone, texto });
    return { idExterno: `out-${this.tipo}-${this.enviados.length}-${Math.random()}` };
  }
}
class CanalOficial extends CanalFalso {
  constructor() { super('meta'); }
  async enviarModelo(canal: string, telefone: string, m: ModeloEnvio) {
    this.enviados.push({ canal, telefone, texto: '', modelo: m.nome });
    return { idExterno: `mod-${this.enviados.length}` };
  }
  async listarModelos(): Promise<ModeloAprovado[]> {
    return [{ nome: 'retorno', idioma: 'pt_BR', categoria: 'UTILITY', status: 'APPROVED', corpo: 'Oi {{1}}, podemos continuar?', variaveis: 1 }];
  }
}
class CanalInstagram extends CanalFalso {
  constructor() { super('instagram'); }
  async perfil() { return { usuario: 'marina.cabelos', nome: 'Marina' }; }
}

const TEL = '5571988124471';
const IG = 'ig:1784000111';

describe.each(fabricas)('conversa-unica ($nome)', (f) => {
  async function montar(o: { entreUnidades?: boolean; sugerirJuntar?: boolean; semNaoOficial?: boolean } = {}) {
    const repo: Repositorio = await f.criar();
    const pg = repo instanceof RepositorioPostgres ? repo.pool : undefined;
    const evo = new CanalFalso('evolution');
    const oficial = new CanalOficial();
    const ig = new CanalInstagram();
    const relogio = { t: new Date('2026-11-29T13:00:00Z') };
    const armazem = pg ? new ArmazemConversaUnicaPostgres(pg) : new ArmazemConversaUnicaMemoria(repo as RepositorioMemoria);
    const tags: ArmazemTags = pg ? new ArmazemTagsPostgres(pg) : new ArmazemTagsMemoria(() => repo.listarConversas());
    const cu = new ConversaUnica({
      empresaId: 'imperio', repo, armazem, tags, agora: () => relogio.t,
      descreverCanal: async (p) => (p.canalId === 'pn-oficial' ? '(71) 3333-0001' : p.canalId === 'whats-sumare' ? '(19) 99999-0002' : p.tipo === 'instagram' ? '@marina.cabelos' : '(71) 99999-0001'),
      nomeUnidade: (id) => (id === 'sumare' ? 'Sumaré' : 'Salvador Norte'),
    });
    await cu.salvarConfig({ entreUnidades: o.entreUnidades ?? true, sugerirJuntar: o.sugerirJuntar ?? true, avisarTroca: true }, 'teste');
    const s = new Sintonia({
      empresaId: 'imperio', repo,
      numeros: [
        ...(o.semNaoOficial ? [] : [{ canalId: 'whats-norte', unidade: 'norte', canal: evo }]),
        { canalId: 'pn-oficial', unidade: 'norte', canal: oficial },
        ...(o.semNaoOficial ? [] : [{ canalId: 'whats-sumare', unidade: 'sumare', canal: evo }]),
        { canalId: 'ig-999', unidade: 'norte', canal: ig },
      ],
      agente: { executar: async () => ({ texto: 'Oi! Sou a Serena.', acoes: [], recusou: false }) },
      agora: () => relogio.t,
      configIa: async () => ({ modoPadrao: 'humano' }),
      conversaUnica: { config: () => cu.config(), descreverCanal: (p) => cu.descrever(p) },
    });
    cu.ligar(s);
    let seq = 0;
    const receber = async (canalId: string, texto: string, extra: Partial<MensagemRecebida> = {}) => {
      await s.receber({ canalId, telefone: TEL, nome: 'Marina', texto, deMim: false, idExterno: `cu-${++seq}-${Math.random()}`, em: relogio.t, ...extra });
    };
    const passar = (min: number) => { relogio.t = new Date(relogio.t.getTime() + min * 60_000); };
    const todas = async () => repo.listarConversas({ empresaId: 'imperio' });
    return { repo, s, cu, evo, oficial, ig, relogio, receber, passar, todas, tags, armazem };
  }

  it('outro chip na mesma unidade: continua na mesma conversa, com a linha "passou a falar pelo número"', async () => {
    const { repo, receber, passar, todas, s, oficial } = await montar();
    await receber('whats-norte', 'oi');
    passar(5);
    await receber('pn-oficial', 'mudei de número da loja?');
    const lista = await todas();
    expect(lista).toHaveLength(1);
    const c = lista[0]!;
    expect(c.canalId).toBe('pn-oficial');
    const msgs = await repo.mensagens(c.id, 50);
    const linha = msgs.find((m) => m.autor === 'sistema');
    expect(linha?.texto).toBe(`${PREFIXO_TROCA_CANAL}elo número (71) 3333-0001 (API oficial)`);
    // A linha fica logo antes da mensagem dela; cada mensagem guarda o canal (selinho).
    expect(msgs.map((m) => m.autor)).toEqual(['cliente', 'sistema', 'cliente']);
    expect(msgs.filter((m) => m.autor === 'cliente').map((m) => m.canalId)).toEqual(['whats-norte', 'pn-oficial']);
    await s.equipeEnviou(c.id, 'Pode vir às 15h', 'Ana');
    expect(oficial.enviados.at(-1)).toMatchObject({ canal: 'pn-oficial', telefone: TEL, texto: 'Pode vir às 15h' });
    expect((await repo.mensagens(c.id, 50)).at(-1)!.canalId).toBe('pn-oficial');
  });

  it('chip de OUTRA unidade: por empresa (padrão) continua na conversa existente; por unidade, cada uma tem a sua', async () => {
    const a = await montar();
    await a.receber('whats-norte', 'oi');
    a.passar(10);
    await a.receber('whats-sumare', 'oi de novo', { telefone: '557188124471' /* sem o 9, outro formato */ });
    const lista = await a.todas();
    expect(lista).toHaveLength(1);
    expect(lista[0]!.unidade).toBe('norte');
    expect(lista[0]!.canalId).toBe('whats-sumare');
    const linha = (await a.repo.mensagens(lista[0]!.id, 50)).find((m) => m.autor === 'sistema');
    expect(linha?.texto).toMatch(new RegExp(`^${PREFIXO_TROCA_CANAL}elo número \\(19\\) 99999-0002 \\(Não oficial, .*Sumaré\\)$`));
    await a.s.equipeEnviou(lista[0]!.id, 'Oi Marina', 'Ana');
    expect(a.evo.enviados.at(-1)).toMatchObject({ canal: 'whats-sumare', telefone: '557188124471' }); // o endereço que ela usou ali

    const b = await montar({ entreUnidades: false });
    await b.receber('whats-norte', 'oi');
    b.passar(10);
    await b.receber('whats-sumare', 'oi de novo');
    expect((await b.todas()).map((c) => c.unidade).sort()).toEqual(['norte', 'sumare']);
  });

  it('histórico importado de outro chip também cai na conversa que já existe', async () => {
    const { s, receber, todas, relogio } = await montar();
    await receber('whats-norte', 'oi');
    await s.importarHistorico([{ canalId: 'whats-sumare', telefone: TEL, texto: 'antiga', deMim: false, idExterno: 'hist-1', em: new Date(relogio.t.getTime() - 86_400_000) }]);
    const lista = await todas();
    expect(lista).toHaveLength(1);
    expect(lista[0]!.canalId).toBe('whats-norte'); // histórico não troca o canal
  });

  it('Instagram + telefone na conversa: sugere "Juntar com a conversa de Fulana?" e junta com 1 toque; nada se perde', async () => {
    const { repo, s, cu, receber, passar, todas, tags, ig, evo } = await montar();
    await receber('whats-norte', 'oi, quero agendar');
    const [wa] = await todas();
    // Dona, etapa e tag na conversa do WhatsApp.
    await s.definirResponsavel(wa!.id, { id: '00000000-0000-4000-8000-00000000a0a0', nome: 'Ana' }, { nome: 'Ana' }, 'assumiu');
    const tagVip = { id: '00000000-0000-4000-8000-0000000000a1', empresaId: 'imperio', nome: 'VIP', cor: '#106ebe', ordem: 0, criadaPor: null, criadaEm: new Date(), funilId: null, chaveSistema: null };
    const tagIg = { ...tagVip, id: '00000000-0000-4000-8000-0000000000a2', nome: 'Veio do Instagram' };
    await tags.criar(tagVip);
    await tags.criar(tagIg);
    await tags.marcar(wa!.id, tagVip.id, 'Ana', new Date());
    passar(30);
    // A mesma cliente escreve no Instagram: nasce outra conversa (ainda não dá para saber que é ela).
    await receber('ig-999', 'oi! vi o post', { telefone: IG, nome: 'marina.cabelos' });
    expect(await todas()).toHaveLength(2);
    const doIg = (await todas()).find((c) => c.telefone === IG)!;
    await tags.marcar(doIg.id, tagIg.id, 'Ana', new Date());
    const salva = await repo.buscarConversa(doIg.id);
    await repo.salvarConversa({ ...salva!, etapa: 'agendada' });
    await repo.registrarEvento({ tipo: 'etapa_mudou', conversaId: doIg.id, unidade: 'norte', em: new Date(), dados: { para: 'agendada' } });
    // Nome parecido nunca junta sozinho; telefone escrito pela cliente: só sugere.
    passar(1);
    await receber('ig-999', 'meu zap é (71) 98812-4471', { telefone: IG });
    await repo.programar({ conversaId: doIg.id, tipo: 'followup_1d', quando: new Date('2026-11-30T13:00:00Z') });
    const sug = (await repo.buscarConversa(doIg.id))!.sugestaoJuntar;
    expect(sug).toMatchObject({ conversaId: wa!.id, telefone: TEL, nome: 'Marina' });
    expect(await todas()).toHaveLength(2);

    // 1 toque: junta. A principal é a do telefone (WhatsApp).
    const r = await cu.juntar(doIg.id, wa!.id, { nome: 'Bia', id: '00000000-0000-4000-8000-00000000b1b1' });
    expect(r.principalId).toBe(wa!.id);
    const lista = await todas();
    expect(lista).toHaveLength(1); // a do Instagram some da lista (fica de ponte)
    const p = (await repo.buscarConversa(wa!.id))!;
    expect(p.etapa).toBe('agendada'); // a etapa mais avançada
    expect(p.responsavelId).toBe('00000000-0000-4000-8000-00000000a0a0');
    expect(p.canalId).toBe('ig-999'); // ela escreveu por último no Instagram
    const marc = (await tags.marcacoes('imperio', [wa!.id])).get(wa!.id) ?? [];
    expect(marc.sort()).toEqual([tagVip.id, tagIg.id].sort());
    const msgs = await repo.mensagens(wa!.id, 50);
    expect(msgs.filter((m) => m.autor === 'cliente').map((m) => m.canalId)).toEqual(['whats-norte', 'ig-999', 'ig-999']); // em ordem
    expect((await repo.tarefasPendentes(wa!.id)).map((t) => t.tipo)).toContain('followup_1d');
    const eventos = await repo.eventosEntre(new Date(0), new Date('2100-01-01'));
    expect(eventos.filter((e) => e.tipo === 'etapa_mudou' && e.conversaId === wa!.id).length).toBeGreaterThan(0);

    // Mensagem nova pelo Instagram cai na principal, sem duplicar.
    passar(2);
    await receber('ig-999', 'pode ser amanhã?', { telefone: IG });
    expect(await todas()).toHaveLength(1);
    expect((await repo.mensagens(wa!.id, 50)).at(-1)!.texto).toBe('pode ser amanhã?');
    // A resposta da equipe sai pelo canal que ela usou por último (Instagram, para o IGSID dela).
    await s.equipeEnviou(wa!.id, 'Pode sim!', 'Ana');
    expect(ig.enviados.at(-1)).toMatchObject({ canal: 'ig-999', telefone: IG, texto: 'Pode sim!' });
    // "Responder por: WhatsApp": a equipe escolhe outro canal.
    await cu.escolherResposta(wa!.id, { canalId: 'whats-norte' });
    await s.equipeEnviou(wa!.id, 'Te mandei no zap também', 'Ana');
    expect(evo.enviados.at(-1)).toMatchObject({ canal: 'whats-norte', telefone: TEL });
    // Quando ela escreve de novo, o padrão volta ao canal dela.
    passar(1);
    await receber('ig-999', 'obrigada', { telefone: IG });
    expect((await repo.buscarConversa(wa!.id))!.responderPor).toBeUndefined();
  });

  it('Separar: cada conversa volta com o que era dela; a principal volta à etapa de antes', async () => {
    const { repo, cu, receber, passar, todas } = await montar();
    await receber('whats-norte', 'oi');
    const [wa] = await todas();
    passar(5);
    await receber('ig-999', 'oi pelo insta', { telefone: IG });
    const doIg = (await todas()).find((c) => c.telefone === IG)!;
    await repo.salvarConversa({ ...(await repo.buscarConversa(doIg.id))!, etapa: 'agendada' });
    await cu.juntar(wa!.id, doIg.id, { nome: 'Bia' });
    expect((await repo.buscarConversa(wa!.id))!.etapa).toBe('agendada');
    passar(1);
    await receber('ig-999', 'chegou na principal', { telefone: IG });
    const r = await cu.separar(wa!.id, doIg.id, { nome: 'Bia' });
    expect(r.mensagens).toBe(2); // a de antes e a que chegou depois de juntar
    const lista = await todas();
    expect(lista).toHaveLength(2);
    const p = (await repo.buscarConversa(wa!.id))!;
    expect(p.etapa).not.toBe('agendada');
    expect(p.canalId).toBe('whats-norte');
    expect((await repo.mensagens(wa!.id, 50)).filter((m) => m.autor === 'cliente').map((m) => m.texto)).toEqual(['oi']);
    expect((await repo.mensagens(doIg.id, 50)).filter((m) => m.autor === 'cliente').map((m) => m.texto)).toEqual(['oi pelo insta', 'chegou na principal']);
    // Depois de separar, o Instagram volta a ter a conversa dele.
    passar(1);
    await receber('ig-999', 'de novo', { telefone: IG });
    expect((await repo.mensagens(doIg.id, 50)).at(-1)!.texto).toBe('de novo');
  });

  it('janela de 24 h por canal: sugere outro canal aberto ou o modelo aprovado do WhatsApp oficial', async () => {
    const { repo, cu, s, receber, passar, todas, oficial } = await montar({ semNaoOficial: true });
    await receber('pn-oficial', 'oi pelo oficial');
    const [wa] = await todas();
    passar(60);
    await receber('ig-999', 'oi pelo insta', { telefone: IG });
    const doIg = (await todas()).find((c) => c.telefone === IG)!;
    await cu.juntar(wa!.id, doIg.id, { nome: 'Bia' });
    // 23 h depois: o Instagram (último) ainda aberto; o oficial fechou (24 h desde a msg dela por ali).
    passar(23 * 60 + 30);
    let o = await cu.opcoesResposta((await repo.buscarConversa(wa!.id))!);
    expect(o.sugerido).toMatchObject({ canalId: 'ig-999', endereco: IG });
    expect(o.opcoes.find((x) => x.canalId === 'pn-oficial')).toMatchObject({ aberta: false, soModelo: true });
    // 2 h depois: tudo fechado: sugere o modelo aprovado do oficial.
    passar(120);
    o = await cu.opcoesResposta((await repo.buscarConversa(wa!.id))!);
    expect(o.sugerido).toMatchObject({ canalId: 'pn-oficial' });
    expect(o.aviso).toMatch(/modelo aprovado/);
    // Texto livre pelo Instagram fechado é recusado; o modelo pelo oficial sai.
    await expect(s.equipeEnviou(wa!.id, 'oi?', 'Ana')).rejects.toMatchObject({ codigo: 'fora_da_janela' });
    await cu.escolherResposta(wa!.id, { canalId: 'pn-oficial' });
    await s.equipeEnviouModelo(wa!.id, { nome: 'retorno', idioma: 'pt_BR', parametros: ['Marina'] }, 'Ana');
    expect(oficial.enviados.at(-1)).toMatchObject({ canal: 'pn-oficial', telefone: TEL, modelo: 'retorno' });
  });

  it('janela fechada no Instagram: sugere o WhatsApp não oficial (sem janela)', async () => {
    const { repo, cu, receber, passar, todas } = await montar();
    await receber('whats-norte', 'oi');
    const [wa] = await todas();
    passar(5);
    await receber('ig-999', 'oi pelo insta', { telefone: IG });
    await cu.juntar(wa!.id, (await todas()).find((c) => c.telefone === IG)!.id, { nome: 'Bia' });
    passar(25 * 60);
    const o = await cu.opcoesResposta((await repo.buscarConversa(wa!.id))!);
    expect(o.opcoes[0]).toMatchObject({ canalId: 'ig-999', daCliente: true, aberta: false });
    expect(o.sugerido).toMatchObject({ canalId: 'whats-norte', endereco: TEL });
    expect(o.aviso).toMatch(/Instagram fechou/);
  });

  it('a IA responde pelo canal em que a cliente escreveu por último', async () => {
    const { repo, s, receber, passar, todas, ig, cu } = await montar();
    await receber('whats-norte', 'oi');
    const [wa] = await todas();
    passar(5);
    await receber('ig-999', 'oi', { telefone: IG });
    const doIg = (await todas()).find((c) => c.telefone === IG)!;
    await cu.juntar(wa!.id, doIg.id, { nome: 'Bia' });
    await cu.escolherResposta(wa!.id, { canalId: 'whats-norte' }); // escolha da equipe não vale para a IA
    await s.mudarModo(wa!.id, 'ia');
    passar(1);
    await receber('ig-999', 'quanto custa?', { telefone: IG });
    expect(ig.enviados.at(-1)).toMatchObject({ canal: 'ig-999', telefone: IG, texto: 'Oi! Sou a Serena.' });
    expect((await repo.mensagens(wa!.id, 50)).filter((m) => m.autor === 'ia').at(-1)).toMatchObject({ texto: 'Oi! Sou a Serena.', canalId: 'ig-999' });
  });

  it('"Não é ela" e sugestão desligada: não pergunta', async () => {
    const a = await montar();
    await a.receber('whats-norte', 'oi');
    a.passar(5);
    await a.receber('ig-999', 'meu numero 71988124471', { telefone: IG });
    const doIg = (await a.todas()).find((c) => c.telefone === IG)!;
    expect((await a.repo.buscarConversa(doIg.id))!.sugestaoJuntar).toBeDefined();
    await a.cu.recusarSugestao(doIg.id);
    await a.receber('ig-999', 'é 71988124471 mesmo', { telefone: IG });
    expect((await a.repo.buscarConversa(doIg.id))!.sugestaoJuntar?.recusadaEm).toBeDefined();
    const b = await montar({ sugerirJuntar: false });
    await b.receber('whats-norte', 'oi');
    await b.receber('ig-999', 'meu numero 71988124471', { telefone: IG });
    expect((await b.todas()).find((c) => c.telefone === IG)!.sugestaoJuntar).toBeUndefined();
  });

  it('rotas: procurar, juntar, canais, responder por e separar', async () => {
    const { repo, cu, receber, passar, todas } = await montar();
    await receber('whats-norte', 'oi');
    const [wa] = await todas();
    passar(5);
    await receber('ig-999', 'oi', { telefone: IG, nome: 'Marina IG' });
    const doIg = (await todas()).find((c) => c.telefone === IG)!;
    const app = Fastify();
    registrarConversaUnica(app, { conversaUnica: cu, repo });
    const achou = await app.inject({ method: 'GET', url: `/api/conversas/${wa!.id}/juntar/procurar?q=Marina` });
    expect(achou.json().conversas.map((c: { id: string }) => c.id)).toEqual([doIg.id]);
    const j = await app.inject({ method: 'POST', url: `/api/conversas/${wa!.id}/juntar`, payload: { outraId: doIg.id } });
    expect(j.json()).toMatchObject({ ok: true, principalId: wa!.id, juntadaId: doIg.id });
    const k = (await app.inject({ method: 'GET', url: `/api/conversas/${wa!.id}/canais` })).json();
    expect(k.opcoes.map((x: { rotulo: string }) => x.rotulo)).toEqual(expect.arrayContaining(['Instagram @marina.cabelos', 'WhatsApp (71) 99999-0001']));
    expect(k.juntadas).toHaveLength(1);
    const ruim = await app.inject({ method: 'POST', url: `/api/conversas/${wa!.id}/responder-por`, payload: { canalId: 'nao-existe' } });
    expect(ruim.statusCode).toBe(400);
    const ok = await app.inject({ method: 'POST', url: `/api/conversas/${wa!.id}/responder-por`, payload: { canalId: 'whats-norte' } });
    expect(ok.json().responderPor).toMatchObject({ canalId: 'whats-norte', endereco: TEL });
    const sep = await app.inject({ method: 'POST', url: `/api/conversas/${wa!.id}/separar`, payload: { juntadaId: doIg.id } });
    expect(sep.json()).toMatchObject({ ok: true });
    expect(await todas()).toHaveLength(2);
    const cfg = await app.inject({ method: 'PUT', url: '/api/conversa-unica', payload: { entreUnidades: false } });
    expect(cfg.json().config).toMatchObject({ entreUnidades: false, sugerirJuntar: true });
    await app.close();
  });
});

describe('conversa-unica: funções', () => {
  it('acha o telefone que a cliente escreveu', () => {
    expect(telefonesNoTexto('meu zap é (71) 98812-4471')).toEqual([TEL]);
    expect(telefonesNoTexto('+55 71 9 8812 4471 ou 71988124471')).toEqual([TEL]);
    expect(telefonesNoTexto('cpf 123.456.789-00')).toEqual([]);
    expect(telefonesNoTexto('quero às 15h dia 12')).toEqual([]);
  });
  it('janela por canal e conversa antiga sem a lista de canais', () => {
    const c = { canalId: 'a', telefone: TEL, ultimaMensagemCliente: new Date('2026-11-29T10:00:00Z') } as Pick<Conversa, 'canais' | 'canalId' | 'telefone' | 'ultimaMensagemCliente'>;
    expect(canaisDe(c)).toEqual([{ canalId: 'a', endereco: TEL, ultimaCliente: c.ultimaMensagemCliente }]);
    expect(ultimaClienteNoCanal(c, 'b')).toBeUndefined();
    const canais = registrarCanal(c, 'b', IG, new Date('2026-11-29T11:00:00Z'));
    expect(canais.map((k) => k.canalId)).toEqual(['b', 'a']);
    expect(ultimaClienteNoCanal({ ...c, canais }, 'a')).toEqual(c.ultimaMensagemCliente);
  });
});
