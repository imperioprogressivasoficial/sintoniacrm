import { afterEach, describe, expect, it } from 'vitest';
import { ContasMemoria } from '../src/auth/contas.js';
import { gerarHash } from '../src/auth/senha.js';
import { Sintonia } from '../src/app/sintonia.js';
import { CanalTeste } from '../src/channels/teste.js';
import { criarServidor } from '../src/server.js';
import { RepositorioMemoria } from '../src/store/repositorio.js';
import { LeiturasMemoria } from '../src/app/leituras.js';
import { acharData, acharHora, acharServico, acharUnidade, esquecerServicos, lembrarServicos, sugerirAgendamento, type MensagemParaSugestao } from '../src/agenda/sugestao-agendamento.js';
import { bahia } from '../src/util/tempo.js';

// agendar-ficha: "A IA entendeu da conversa" — regras de texto (sem IA) no horário da Bahia.
const DOMINGO = bahia(2026, 11, 29, 15, 5); // domingo, 29/11/2026, 15:05
const UNIDADES = [
  { id: 'norte', nomes: ['Salvador Norte', 'Salvador Norte Shopping'] },
  { id: 'sumare', nomes: ['Sumaré', 'Shopping Sumaré'] },
  { id: 'feira', nomes: ['Feira de Santana', 'Feira de Santana'] },
];
const SERVICOS = [
  { id: 1, nome: 'Progressiva Essencial' },
  { id: 2, nome: 'Progressiva Premium' },
  { id: 3, nome: 'Liso Infinito' },
  { id: 4, nome: 'Avaliação' },
];

describe('acharData', () => {
  it('dd/mm, "dia 30", "30 de novembro"', () => {
    expect(acharData('pro dia 30/11 no salvador norte shopping', DOMINGO)).toBe('2026-11-30');
    expect(acharData('tem dia 30?', DOMINGO)).toBe('2026-11-30');
    expect(acharData('pode ser dia 5', DOMINGO)).toBe('2026-12-05'); // dia 5 já passou em novembro → dezembro
    expect(acharData('30 de novembro', DOMINGO)).toBe('2026-11-30');
    expect(acharData('15/01', DOMINGO)).toBe('2027-01-15'); // janeiro já passou este ano → o que vem
    expect(acharData('nasci em 12/03/1990', DOMINGO)).toBeNull();
    // dono 01/12 (Lilian): dados da cliente nova numa mensagem só; o nascimento não vira horário em 2097.
    expect(acharData('Lilian de Jesus\nJesuslili 8794@iCloud.com\n06/09/97', DOMINGO)).toBeNull();
    expect(acharData('04/12/2026', DOMINGO)).toBe('2026-12-04');
  });
  it('dono 01/12: a sugestão fica com o "Dia 04/12" e ignora o nascimento mandado depois', () => {
    const r = sugerirAgendamento({
      agora: DOMINGO,
      unidades: UNIDADES,
      mensagens: [
        { autor: 'cliente', texto: 'Dia 04/12', em: new Date(DOMINGO.getTime() - 60_000) },
        { autor: 'cliente', texto: 'Lilian de Jesus\nJesuslili 8794@iCloud.com\n06/09/97', em: DOMINGO },
      ] as MensagemParaSugestao[],
    });
    expect(r?.data).toBe('2026-12-04');
  });
  it('hoje, amanhã, depois de amanhã (a partir do dia em que ela escreveu)', () => {
    expect(acharData('consigo hoje', DOMINGO)).toBe('2026-11-29');
    expect(acharData('Amanhã de manhã', DOMINGO)).toBe('2026-11-30');
    expect(acharData('depois de amanhã', DOMINGO)).toBe('2026-12-01');
    expect(acharData('amanhã', bahia(2026, 11, 28, 22, 0))).toBe('2026-11-29');
  });
  it('dias da semana', () => {
    expect(acharData('pode ser sábado?', DOMINGO)).toBe('2026-12-05');
    expect(acharData('segunda que vem', DOMINGO)).toBe('2026-11-30');
    expect(acharData('na sexta-feira', DOMINGO)).toBe('2026-12-04');
    expect(acharData('domingo', DOMINGO)).toBe('2026-12-06'); // dito no domingo = o próximo
    expect(acharData('quarta da semana que vem', bahia(2026, 11, 25, 10))).toBe('2026-12-02'); // dita numa quarta
  });
  it('sem data', () => {
    expect(acharData('quanto custa a progressiva?', DOMINGO)).toBeNull();
    expect(acharData('Confirmei aqui o valor de 159,90', DOMINGO)).toBeNull();
  });
});

describe('acharHora', () => {
  it('a hora pedida, não a de contexto', () => {
    expect(acharHora('Vcs tem as 19:00 ? Pq eu trabalho no shopping da Bahia aí saio de lá as 18:00')).toBe('19:00');
    expect(acharHora('saio às 18h, consigo às 19h')).toBe('19:00');
    expect(acharHora('19h30 dá?')).toBe('19:30');
    expect(acharHora('pode ser 14h')).toBe('14:00');
    expect(acharHora('às 7 da noite')).toBe('19:00');
    expect(acharHora('3 da tarde')).toBe('15:00');
    expect(acharHora('às 9 da manhã')).toBe('09:00');
    expect(acharHora('às 3')).toBe('15:00');
    expect(acharHora('meio-dia')).toBe('12:00');
  });
  it('sem hora', () => {
    expect(acharHora('pro dia 30/11')).toBeNull();
    expect(acharHora('o valor é 159,90')).toBeNull();
    expect(acharHora('trabalho até as 18h')).toBeNull();
  });
});

describe('acharUnidade e acharServico', () => {
  it('unidade pelo nome ou por palavra marcante', () => {
    expect(acharUnidade('pro dia 30/11 no salvador norte shopping', UNIDADES)).toBe('norte');
    expect(acharUnidade('vou no sumaré', UNIDADES)).toBe('sumare');
    expect(acharUnidade('trabalho no shopping da Bahia', UNIDADES)).toBeNull();
    expect(acharUnidade('na sexta-feira', UNIDADES)).toBeNull(); // não é Feira de Santana
    expect(acharUnidade('moro em feira', UNIDADES)).toBe('feira');
  });
  it('serviço por semelhança; empate não chuta', () => {
    expect(acharServico('a senhora pode fazer a essencial', SERVICOS)?.id).toBe(1);
    expect(acharServico('quero o liso infinito', SERVICOS)?.id).toBe(3);
    expect(acharServico('quero fazer progressiva', SERVICOS)).toBeNull(); // Essencial ou Premium?
    expect(acharServico('tem avaliação?', SERVICOS)?.id).toBe(4);
  });
});

describe('sugerirAgendamento', () => {
  const msg = (autor: MensagemParaSugestao['autor'], texto: string, em: Date): MensagemParaSugestao => ({ autor, texto, em });
  it('a conversa do print: dia, hora e unidade da cliente; serviço que a equipe sugeriu', () => {
    const mensagens = [
      msg('cliente', 'pro dia 30/11 no salvador norte shopping\n\nVcs tem as 19:00 ? Pq eu trabalho no shopping da Bahia aí saio de lá as 18:00', bahia(2026, 11, 28, 22, 12)),
      msg('equipe', 'Boa tarde, tudo bem?', bahia(2026, 11, 29, 13, 23)),
      msg('cliente', 'Eu não uso alongamento n', bahia(2026, 11, 29, 13, 41)),
      msg('cliente', 'Confirmei aqui o valor de 159,90', bahia(2026, 11, 29, 13, 52)),
      msg('equipe', 'Maravilhosa,se você já faz alisamento sim aí a senhora poder fazer a essencial', bahia(2026, 11, 29, 14, 19)),
    ];
    const r = sugerirAgendamento({ mensagens, agora: DOMINGO, unidades: UNIDADES, servicos: () => SERVICOS });
    expect(r).toMatchObject({ data: '2026-11-30', hora: '19:00', unidade: { id: 'norte', nome: 'Salvador Norte' }, servico: { id: 1, nome: 'Progressiva Essencial' } });
    expect(r!.trecho).toMatch(/^pro dia 30\/11 no salvador norte shopping Vcs tem as 19:00/);
  });
  it('nada sobre dia ou hora = sem sugestão; data passada não conta; para na confirmação', () => {
    expect(sugerirAgendamento({ mensagens: [msg('cliente', 'quanto custa no sumaré?', DOMINGO)], agora: DOMINGO, unidades: UNIDADES })).toBeNull();
    expect(sugerirAgendamento({ mensagens: [msg('cliente', 'fiz dia 20/11', DOMINGO)], agora: DOMINGO, unidades: UNIDADES })).toBeNull();
    const ja = [
      msg('cliente', 'quero sábado às 15h', bahia(2026, 11, 27, 10)),
      msg('ia', 'Prontinho, Ana! Seu horário está confirmado: Avaliação, dia 05/12 às 15:00', bahia(2026, 11, 27, 10, 5)),
    ];
    expect(sugerirAgendamento({ mensagens: ja, agora: DOMINGO, unidades: UNIDADES })).toBeNull();
  });
  it('mensagem velha (mais de 14 dias) não conta', () => {
    expect(sugerirAgendamento({ mensagens: [msg('cliente', 'dia 30/11 às 19h', bahia(2026, 11, 1, 10))], agora: DOMINGO, unidades: UNIDADES })).toBeNull();
  });
});

describe('GET /api/conversas/:id/sugestao-agendamento', () => {
  afterEach(() => esquecerServicos());
  async function montar() {
    const contas = new ContasMemoria();
    const senhaHash = await gerarHash('Imperio2026xyz');
    await contas.criarUsuario({ empresaId: 'imperio', nome: 'Bruno', email: 'bruno@imperio.com', papel: 'admin', unidades: [], senhaHash });
    await contas.criarUsuario({ empresaId: 'imperio', nome: 'Carla', email: 'carla@imperio.com', papel: 'atendente', unidades: ['sumare'], senhaHash });
    const repo = new RepositorioMemoria();
    const numeros = [{ canalId: 'teste-norte', unidade: 'norte' as const, canal: new CanalTeste() }];
    const sintonia = new Sintonia({ empresaId: 'imperio', repo, numeros, agente: { executar: async () => ({ texto: '', acoes: [], recusou: false }) } });
    const { conversa } = await repo.buscarOuCriarConversa({ empresaId: 'imperio', unidade: 'norte', canalId: 'teste-norte', telefone: '5571988887777', nome: 'Mary', agora: bahia(2026, 11, 28, 22) });
    await repo.adicionarMensagem({ conversaId: conversa.id, autor: 'cliente', texto: 'pro dia 30/11 no salvador norte shopping Vcs tem as 19:00 ?', em: bahia(2026, 11, 28, 22, 12) });
    await repo.adicionarMensagem({ conversaId: conversa.id, autor: 'equipe', autorNome: 'Vinícius', texto: 'a senhora pode fazer a essencial', em: bahia(2026, 11, 29, 14, 19) });
    const app = criarServidor({ sintonia, repo, auth: { contas }, leituras: new LeiturasMemoria(), agora: () => DOMINGO });
    const entrar = async (email: string) =>
      String((await app.inject({ method: 'POST', url: '/api/auth/entrar', payload: { email, senha: 'Imperio2026xyz' } })).headers['set-cookie']).split(';')[0]!;
    return { app, conversa, admin: await entrar('bruno@imperio.com'), carla: await entrar('carla@imperio.com') };
  }

  it('devolve o que a cliente pediu; o serviço sai da lista que a tela já carregou', async () => {
    const { app, conversa, admin } = await montar();
    let r = await app.inject({ method: 'GET', url: `/api/conversas/${conversa.id}/sugestao-agendamento`, headers: { cookie: admin } });
    expect(r.statusCode).toBe(200);
    expect(r.json()).toMatchObject({ sugestao: { data: '2026-11-30', hora: '19:00', unidade: { id: 'norte' } }, listaServicos: false });
    expect(r.json().sugestao.servico).toBeUndefined();
    lembrarServicos('imperio', 'norte', SERVICOS);
    r = await app.inject({ method: 'GET', url: `/api/conversas/${conversa.id}/sugestao-agendamento`, headers: { cookie: admin } });
    expect(r.json()).toMatchObject({ sugestao: { servico: { id: 1, nome: 'Progressiva Essencial' } }, listaServicos: true });
  });

  it('quem não vê a conversa recebe 404; sem login, 401', async () => {
    const { app, conversa, carla } = await montar();
    expect((await app.inject({ method: 'GET', url: `/api/conversas/${conversa.id}/sugestao-agendamento`, headers: { cookie: carla } })).statusCode).toBe(404);
    expect((await app.inject({ method: 'GET', url: `/api/conversas/${conversa.id}/sugestao-agendamento` })).statusCode).toBe(401);
  });
});
