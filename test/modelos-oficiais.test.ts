import { describe, expect, it } from 'vitest';
import type { PedidoAgente, RespostaAgente } from '../src/ai/agente.js';
import { ApiOficial, type FinalidadeExtra } from '../src/api-oficial/api-oficial.js';
import { ArmazemApiOficialMemoria, ArmazemApiOficialPostgres, type ArmazemApiOficial } from '../src/api-oficial/armazem.js';
import { kitSugerido } from '../src/api-oficial/kit.js';
import { calcularCusto, conferirModelo, ModeloForm, parametrosDe, tarifasPadrao } from '../src/api-oficial/tipos.js';
import { Sintonia } from '../src/app/sintonia.js';
import { finalidadeDaMensagem } from '../src/automacoes/automacoes.js';
import { CanalMeta, lerAvisosModelosMeta, lerWebhookMeta } from '../src/channels/meta.js';
import { ArmazemFollowupMemoria, ArmazemFollowupPostgres, type ArmazemFollowup } from '../src/followup/armazem.js';
import { Followup } from '../src/followup/followup.js';
import { configPadrao, MODELOS_CADENCIA } from '../src/followup/tipos.js';
import { observarEventos } from '../src/notificacoes/notificador.js';
import { RepositorioPostgres } from '../src/store/postgres.js';
import { RepositorioMemoria, type Repositorio } from '../src/store/repositorio.js';
import { bahia, DIA, MIN } from '../src/util/tempo.js';
import { poolDeTeste, temPostgres } from './repos.js';

/** Quinta-feira, 5/11/2026, 14h (Bahia): loja aberta. */
const QUINTA = bahia(2026, 11, 5, 14, 0);

/** Graph API falsa: guarda os modelos da WABA e registra cada pedido. */
class GraphFalsa {
  pedidos: Array<{ metodo: string; caminho: string; corpo: Record<string, unknown> | null }> = [];
  modelos: Array<{ id: string; name: string; language: string; category: string; status: string; rejected_reason?: string; components: unknown[] }> = [];
  private seq = 0;
  fetch: typeof fetch = async (url, init) => {
    const u = new URL(String(url));
    const caminho = u.pathname.replace(/^\/v[\d.]+\//, '');
    const metodo = init?.method ?? 'GET';
    const corpo = typeof init?.body === 'string' ? (JSON.parse(init.body) as Record<string, unknown>) : null;
    this.pedidos.push({ metodo, caminho: caminho + u.search, corpo });
    const json = (j: unknown, status = 200) => new Response(JSON.stringify(j), { status, headers: { 'content-type': 'application/json' } });
    if (metodo === 'GET' && caminho.endsWith('/message_templates')) return json({ data: this.modelos });
    if (metodo === 'POST' && caminho.endsWith('/message_templates')) {
      if (this.modelos.some((m) => m.name === corpo!.name && m.language === corpo!.language)) return json({ error: { message: 'já existe', code: 100 } }, 400);
      const id = `tpl-${++this.seq}`;
      this.modelos.push({ id, name: String(corpo!.name), language: String(corpo!.language), category: String(corpo!.category), status: 'PENDING', components: corpo!.components as unknown[] });
      return json({ id, status: 'PENDING', category: corpo!.category });
    }
    if (metodo === 'DELETE' && caminho.endsWith('/message_templates')) {
      this.modelos = this.modelos.filter((m) => m.name !== u.searchParams.get('name'));
      return json({ success: true });
    }
    if (metodo === 'POST' && caminho.endsWith('/messages')) return json({ messages: [{ id: `wamid.${++this.seq}` }] });
    if (metodo === 'POST' && caminho.startsWith('tpl-')) {
      const m = this.modelos.find((x) => x.id === caminho);
      if (m) Object.assign(m, { components: corpo!.components, status: 'PENDING' });
      return json({ success: true });
    }
    return json({ error: { message: `rota falsa sem resposta: ${metodo} ${caminho}` } }, 404);
  };
  aprovar(nome: string) {
    for (const m of this.modelos) if (m.name === nome) m.status = 'APPROVED';
  }
  enviosDeModelo() {
    return this.pedidos.filter((p) => p.metodo === 'POST' && p.caminho.endsWith('/messages') && p.corpo?.type === 'template');
  }
  enviosDeTexto() {
    return this.pedidos.filter((p) => p.metodo === 'POST' && p.caminho.endsWith('/messages') && p.corpo?.type === 'text');
  }
}

class AgenteFalso {
  async executar(p: PedidoAgente): Promise<RespostaAgente> {
    return { texto: p.objetivo ? 'Texto da IA' : 'Oi! Posso ajudar?', acoes: [], recusou: false };
  }
}

interface Ambiente {
  nome: string;
  criar(): Promise<{ repo: Repositorio; armazem: ArmazemFollowup; oficial: ArmazemApiOficial }>;
}
const ambientes: Ambiente[] = [
  { nome: 'memória', criar: async () => ({ repo: new RepositorioMemoria(), armazem: new ArmazemFollowupMemoria(), oficial: new ArmazemApiOficialMemoria() }) },
  ...(temPostgres
    ? [
        {
          nome: 'postgres',
          criar: async () => {
            const pool = await poolDeTeste();
            await pool.query(
              'truncate sintonia.followup_envios, sintonia.followup_config, sintonia.agenda_confirmacoes, sintonia.followup_pausas, sintonia.transmissao_modelos, sintonia.whatsapp_modelo_ligacoes, sintonia.whatsapp_envios_oficiais, sintonia.whatsapp_oficial_config restart identity cascade',
            );
            return { repo: new RepositorioPostgres(pool), armazem: new ArmazemFollowupPostgres(pool), oficial: new ArmazemApiOficialPostgres(pool) };
          },
        },
      ]
    : []),
];

const esperarFila = () => new Promise((ok) => setTimeout(ok, 20));

async function montar(a: Ambiente, ajustar?: (cfg: ReturnType<typeof configPadrao>) => void) {
  const base = await a.criar();
  const relogio = { t: QUINTA };
  const agora = () => relogio.t;
  const graph = new GraphFalsa();
  const canal = new CanalMeta({ token: 'tk', wabaId: 'waba-1' }, graph.fetch);
  let sintonia!: Sintonia;
  const f = new Followup({ empresaId: 'imperio', armazem: base.armazem, repo: base.repo, sintonia: () => sintonia, agente: new AgenteFalso(), iaDisponivel: () => false, agora });
  const extras: FinalidadeExtra[] = MODELOS_CADENCIA.sem_resposta.passos.map((p, i) => ({
    id: `cadencia:sem_resposta:${i}`,
    grupo: 'Follow-up',
    nome: `Não respondeu — mensagem ${i + 1}`,
    fontes: ['primeiro_nome'],
    cadencia: { situacao: 'sem_resposta', passo: i, horas: MODELOS_CADENCIA.sem_resposta.passos.slice(0, i + 1).reduce((s, x) => s + x.esperaHoras, 0) },
  }));
  const api = new ApiOficial({
    empresaId: 'imperio',
    armazem: base.oficial,
    contas: () => [{ unidade: 'norte', nome: 'Norte Shopping', phoneNumberId: 'pn-norte', token: 'tk', wabaId: 'waba-1', emUso: true }],
    fetchFn: graph.fetch,
    empresaNome: () => 'Império Progressivas',
    estiloKit: () => 'salao',
    finalidadesExtras: async () => extras,
    agora,
  });
  observarEventos(base.repo, (e) => f.aoEvento(e));
  sintonia = new Sintonia({
    empresaId: 'imperio',
    repo: base.repo,
    numeros: [{ canalId: 'pn-norte', unidade: 'norte', canal }],
    agente: new AgenteFalso(),
    agora,
    motor: (c) => f.motor(c),
    configIa: async () => ({ modoPadrao: 'ia' }),
    ganchos: { mensagemCliente: (c, m) => f.mensagemCliente(c, m) },
    modelosOficiais: { resolver: (p) => api.resolver(p), registrarEnvio: (p) => api.registrarEnvio(p) },
  });
  const cfg = configPadrao();
  for (const c of cfg.cadencias) c.passos = structuredClone(MODELOS_CADENCIA[c.id].passos);
  ajustar?.(cfg);
  await f.salvarConfig(cfg, 'teste');
  let seq = 0;
  const receberCorpo = async (corpo: unknown) => {
    for (const m of lerWebhookMeta(corpo)) await sintonia.receber(m);
    await f.ocioso();
  };
  const cliente = async (texto: string) =>
    receberCorpo({
      object: 'whatsapp_business_account',
      entry: [{ id: 'waba-1', changes: [{ field: 'messages', value: { metadata: { phone_number_id: 'pn-norte' }, contacts: [{ wa_id: '5571988124471', profile: { name: 'Marina Souza' } }], messages: [{ from: '5571988124471', id: `in-${++seq}`, timestamp: String(Math.floor(relogio.t.getTime() / 1000)), type: 'text', text: { body: texto } }] } }] }],
    });
  /** Toque num botão de resposta rápida do modelo (chega como type "button"). */
  const botao = async (texto: string) =>
    receberCorpo({
      object: 'whatsapp_business_account',
      entry: [{ id: 'waba-1', changes: [{ field: 'messages', value: { metadata: { phone_number_id: 'pn-norte' }, messages: [{ from: '5571988124471', id: `in-${++seq}`, timestamp: String(Math.floor(relogio.t.getTime() / 1000)), type: 'button', button: { text: texto, payload: texto } }] } }] }],
    });
  const ir = async (t: Date) => {
    relogio.t = t;
    await f.ocioso();
    const r = await f.tick();
    await f.ocioso();
    await esperarFila();
    return r.enviados;
  };
  const conversa = async () => (await base.repo.listarConversas())[0]!;
  const agendar = async (inicio: Date) => {
    const c = await conversa();
    await sintonia.equipeAgendou(c.id, { tipo: 'agendou', clienteTrinksId: 9, agendamento: { trinksId: 77, unidade: 'norte', servico: 'Progressiva', profissional: 'Ana', inicio, duracaoMin: 120 } }, 'Carla');
    await f.ocioso();
  };
  return { ...base, relogio, graph, api, f, sintonia, cliente, botao, ir, conversa, agendar };
}

describe('api-oficial: regras e contas', () => {
  it('confere as regras da Meta antes de mandar', () => {
    const base = { nome: 'Teste Um', categoria: 'UTILITY', corpo: 'Oi, {{1}}! Seu horário é às {{2}} hoje.', exemplos: ['Marina', '14:00'] };
    expect(ModeloForm.parse(base).nome).toBe('teste_um');
    expect(conferirModelo(ModeloForm.parse(base))).toBeNull();
    expect(conferirModelo(ModeloForm.parse({ ...base, exemplos: ['Marina'] }))).toMatch(/exemplo para cada variável/);
    expect(conferirModelo(ModeloForm.parse({ ...base, corpo: 'Seu horário é às {{1}}' , exemplos: ['14:00'] }))).toMatch(/começo nem no fim/);
    expect(conferirModelo(ModeloForm.parse({ ...base, corpo: 'Oi, {{2}}! tudo certo.', exemplos: ['a', 'b'] }))).toMatch(/em sequência/);
  });

  it('kit: nomes da Meta, utilidade sem tom de venda, sem emoji de rosto, variável nunca na ponta e agendamento por unidade', () => {
    const kit = kitSugerido({ empresa: 'Império Progressivas', estilo: 'salao', confirmacoes: [{ unidade: 'sumare', nomeUnidade: 'Sumaré', texto: 'Agendamento confirmado👑\nData: [DATA]\nHorário: [HORÁRIO]\n\n❤️ Até breve!' }] });
    const nomes = kit.map((k) => k.modelo.nome);
    expect(nomes).toEqual(expect.arrayContaining(['confirmacao_presenca_vespera', 'lembrete_do_dia', 'cancelado_sem_confirmacao', 'retomar_conversa', 'followup_3_dias', 'posvenda_agradecimento', 'posvenda_retorno_30_dias', 'posvenda_manutencao_60_dias', 'posvenda_retorno_90_dias', 'sentimos_sua_falta', 'agendamento_confirmado_sumare']));
    for (const k of kit) {
      const m = ModeloForm.parse(k.modelo);
      expect(m.nome).toMatch(/^[a-z0-9_]+$/);
      expect(conferirModelo(m), m.nome).toBeNull();
      expect(m.corpo, m.nome).not.toMatch(/[\u{1F600}-\u{1F64F}]/u);
      if (m.categoria === 'UTILITY') expect(m.corpo, m.nome).not.toMatch(/promo|desconto|oferta|imperd/i);
      expect(k.variaveis.length).toBe((m.corpo.match(/\{\{\d+\}\}/g) ?? []).length);
    }
    const conf = kit.find((k) => k.modelo.nome === 'confirmacao_presenca_vespera')!;
    expect(conf.modelo.corpo).toContain('Olá, maravilhosa! Chegou seu momento especial aqui na Império Progressivas!');
    expect(conf.modelo.botoes.map((b) => b.texto)).toEqual(['Confirmar', 'Preciso remarcar']);
    expect(kit.find((k) => k.modelo.nome === 'agendamento_confirmado_sumare')!.modelo.corpo).toContain('Data: {{1}}\nHorário: {{2}}');
  });

  it('parâmetros: primeiro nome, sem quebra de linha, e o que falta', () => {
    expect(parametrosDe(['primeiro_nome', 'hora'], { nome: 'Marina Souza', hora: '14:00' })).toEqual({ ok: true, parametros: ['Marina', '14:00'] });
    expect(parametrosDe(['unidade'], { unidade: 'Norte\nShopping' })).toEqual({ ok: true, parametros: ['Norte Shopping'] });
    expect(parametrosDe(['data'], {})).toEqual({ ok: false, falta: 'data' });
  });

  it('estimativa de custo: categoria × tarifa, 1.000 de serviço grátis por número e utilidade na janela grátis', () => {
    const t = tarifasPadrao();
    const r = calcularCusto(
      [
        { canalId: 'a', unidade: 'norte', categoria: 'marketing', dentroJanela: false, quantidade: 100 },
        { canalId: 'a', unidade: 'norte', categoria: 'utilidade', dentroJanela: false, quantidade: 200 },
        { canalId: 'a', unidade: 'norte', categoria: 'utilidade', dentroJanela: true, quantidade: 50 },
        { canalId: 'a', unidade: 'norte', categoria: 'servico', dentroJanela: true, quantidade: 1500 },
        { canalId: 'b', unidade: 'sumare', categoria: 'servico', dentroJanela: true, quantidade: 900 },
      ],
      t,
    );
    const l = Object.fromEntries(r.linhas.map((x) => [x.categoria, x]));
    expect(l.marketing).toMatchObject({ enviadas: 100, cobradas: 100, valor: 32.17 });
    expect(l.utilidade).toMatchObject({ enviadas: 250, cobradas: 200, valor: 7 });
    expect(l.servico).toMatchObject({ enviadas: 2400, cobradas: 500, valor: 17.5 });
    expect(r.total).toBe(56.67);
  });

  it('lê os avisos de modelo do webhook (situação e categoria)', () => {
    const avisos = lerAvisosModelosMeta({
      object: 'whatsapp_business_account',
      entry: [{ id: 'waba-1', changes: [
        { field: 'message_template_status_update', value: { event: 'REJECTED', message_template_id: 123, message_template_name: 'oferta', message_template_language: 'pt_BR', reason: 'PROMOTIONAL' } },
        { field: 'template_category_update', value: { message_template_id: 124, message_template_name: 'retomar_conversa', message_template_language: 'pt_BR', previous_category: 'UTILITY', new_category: 'MARKETING' } },
      ] }],
    });
    expect(avisos).toEqual([
      { wabaId: 'waba-1', nome: 'oferta', idioma: 'pt_BR', metaId: '123', evento: 'REJECTED', motivo: 'PROMOTIONAL' },
      { wabaId: 'waba-1', nome: 'retomar_conversa', idioma: 'pt_BR', metaId: '124', categoria: 'MARKETING' },
    ]);
  });

  it('identifica cada mensagem da automação pela ordem (também dentro das condições)', () => {
    const a = { id: 'aut-1', passos: [
      { tipo: 'enviar_mensagem' as const, texto: 'Primeira', so_no_horario: true },
      { tipo: 'condicao' as const, se: 'cliente_respondeu' as const, entao: [], senao: [{ tipo: 'enviar_mensagem' as const, texto: 'Segunda', so_no_horario: true }] },
    ] } as unknown as Parameters<typeof finalidadeDaMensagem>[0];
    expect(finalidadeDaMensagem(a, { tipo: 'enviar_mensagem', texto: 'Segunda', so_no_horario: true } as never)).toBe('automacao:aut-1:1');
  });
});

for (const a of ambientes) {
  describe(`api-oficial (${a.nome})`, () => {
    it('cria o modelo na Meta (corpo, exemplos e botões), lista a situação e o motivo da recusa, e o aviso do webhook atualiza', async () => {
      const m = await montar(a);
      await expect(m.api.criar({ nome: 'x', categoria: 'UTILITY', corpo: 'Oi {{1}}', exemplos: ['a'] }, 'Bruno')).rejects.toThrow(/começo nem no fim/);
      const r = await m.api.criar({ nome: 'Confirmação Teste', categoria: 'UTILITY', corpo: 'Oi, {{1}}! Confirma amanhã às {{2}}, na unidade?', exemplos: ['Marina', '14:00'], botoes: [{ texto: 'Confirmar' }, { texto: 'Preciso remarcar' }] }, 'Bruno');
      expect(r.criados).toEqual(['norte']);
      const post = m.graph.pedidos.find((p) => p.metodo === 'POST' && p.caminho === 'waba-1/message_templates')!;
      expect(post.corpo).toMatchObject({
        name: 'confirmacao_teste',
        language: 'pt_BR',
        category: 'UTILITY',
        components: [
          { type: 'BODY', text: 'Oi, {{1}}! Confirma amanhã às {{2}}, na unidade?', example: { body_text: [['Marina', '14:00']] } },
          { type: 'BUTTONS', buttons: [{ type: 'QUICK_REPLY', text: 'Confirmar' }, { type: 'QUICK_REPLY', text: 'Preciso remarcar' }] },
        ],
      });
      expect((await m.api.listar())[0]).toMatchObject({ nome: 'confirmacao_teste', situacao: 'pendente', situacaoNome: 'Em análise', variaveis: 2, botoes: ['Confirmar', 'Preciso remarcar'] });
      await expect(m.api.criar({ nome: 'confirmacao_teste', categoria: 'UTILITY', corpo: 'Oi, {{1}}! tudo.', exemplos: ['a'] }, 'Bruno')).rejects.toThrow(/Já existe/);

      // A Meta recusou um que foi criado lá e aprovou o nosso: a consulta traz os dois.
      m.graph.modelos.push({ id: 'tpl-x', name: 'oferta_relampago', language: 'pt_BR', category: 'UTILITY', status: 'REJECTED', rejected_reason: 'PROMOTIONAL', components: [{ type: 'BODY', text: 'Desconto hoje!' }] });
      m.graph.aprovar('confirmacao_teste');
      await m.api.sincronizar();
      const lista = await m.api.listar();
      expect(lista.find((x) => x.nome === 'confirmacao_teste')).toMatchObject({ situacao: 'aprovado' });
      expect(lista.find((x) => x.nome === 'oferta_relampago')).toMatchObject({ situacao: 'rejeitado', situacaoNome: 'Recusado', motivo: expect.stringMatching(/tom de venda/) });

      // Aviso pelo webhook: pausado.
      expect(await m.api.aoAvisoModelos([{ wabaId: 'waba-1', nome: 'confirmacao_teste', idioma: 'pt_BR', evento: 'PAUSED' }])).toBe(1);
      expect((await m.api.listar()).find((x) => x.nome === 'confirmacao_teste')).toMatchObject({ situacao: 'pausado' });
      // WABA de outra empresa: ignora.
      expect(await m.api.aoAvisoModelos([{ wabaId: 'waba-de-outro', nome: 'confirmacao_teste', evento: 'APPROVED' }])).toBe(0);

      // Editar volta para análise; apagar some daqui e da Meta.
      await m.api.editar('norte', 'confirmacao_teste', 'pt_BR', { categoria: 'UTILITY', corpo: 'Oi, {{1}}! Podemos confirmar amanhã às {{2}}, na unidade?', exemplos: ['Marina', '14:00'] });
      expect(m.graph.pedidos.some((p) => p.metodo === 'POST' && p.caminho.startsWith('tpl-'))).toBe(true);
      expect((await m.api.listar()).find((x) => x.nome === 'confirmacao_teste')).toMatchObject({ situacao: 'pendente', corpo: 'Oi, {{1}}! Podemos confirmar amanhã às {{2}}, na unidade?' });
      await m.api.apagar('norte', 'oferta_relampago', 'pt_BR');
      expect(m.graph.pedidos.some((p) => p.metodo === 'DELETE' && p.caminho.includes('name=oferta_relampago') && p.caminho.includes('hsm_id=tpl-x'))).toBe(true);
      expect((await m.api.listar()).map((x) => x.nome)).toEqual(['confirmacao_teste']);
    });

    it('kit: só cria os que não existem e já liga às mensagens automáticas', async () => {
      const m = await montar(a);
      m.graph.modelos.push({ id: 'tpl-ja', name: 'lembrete_do_dia', language: 'pt_BR', category: 'UTILITY', status: 'APPROVED', components: [{ type: 'BODY', text: 'Oi, {{1}}! Hoje às {{2}} na {{3}}, combinado?' }] });
      const r = await m.api.criarKit('Bruno');
      expect(r.jaExistiam).toEqual(['lembrete_do_dia']);
      expect(r.criados).toContain('confirmacao_presenca_vespera');
      expect(r.criados).not.toContain('lembrete_do_dia');
      expect(r.falhas).toEqual([]);
      const lig = new Map((await m.api.ligacoes()).map((l) => [l.finalidade, l]));
      expect(lig.get('confirmacao')).toMatchObject({ modelo: 'confirmacao_presenca_vespera', variaveis: ['data', 'hora', 'unidade'] });
      expect(lig.get('lembrete')).toMatchObject({ modelo: 'lembrete_do_dia' });
      // Cadência "Não respondeu" do modelo (1, 3 e 7 dias): a de 1 dia usa retomar_conversa; a de 3 dias, followup_3_dias.
      expect(lig.get('cadencia:sem_resposta:0')).toMatchObject({ modelo: 'retomar_conversa' });
      expect(lig.get('cadencia:sem_resposta:1')).toMatchObject({ modelo: 'followup_3_dias' });
      const r2 = await m.api.criarKit('Bruno');
      expect(r2.criados).toEqual([]);
      expect(r2.ligadas).toEqual([]);
    });

    it('fora da janela: a confirmação sai pelo modelo aprovado com data, hora e unidade; o botão "Confirmar" confirma', async () => {
      const m = await montar(a);
      await m.cliente('Oi, quero agendar');
      expect(m.graph.enviosDeTexto()).toHaveLength(1); // a IA respondeu dentro da janela, em texto normal
      await m.agendar(bahia(2026, 11, 7, 14, 0)); // sábado 14h: a confirmação sai sexta 14h (a janela fechou)
      await m.api.criarKit('Bruno');
      m.graph.aprovar('confirmacao_presenca_vespera');
      await m.api.sincronizar();

      expect(await m.ir(new Date(QUINTA.getTime() + DIA + MIN))).toBe(1);
      const env = m.graph.enviosDeModelo();
      expect(env).toHaveLength(1);
      expect(env[0]!.corpo).toMatchObject({
        to: '5571988124471',
        type: 'template',
        template: { name: 'confirmacao_presenca_vespera', language: { code: 'pt_BR' }, components: [{ type: 'body', parameters: [{ type: 'text', text: 'sábado, 07/11' }, { type: 'text', text: '14:00' }, { type: 'text', text: expect.any(String) }] }] },
      });
      const c = await m.conversa();
      const ultima = (await m.repo.mensagens(c.id)).at(-1)!;
      expect(ultima.texto).toContain('Podemos confirmar sua presença? Seu horário é sábado, 07/11, às 14:00');
      expect(ultima.autor).toBe('ia');

      // A cliente toca no botão do modelo: chega como mensagem e a confirmação de agenda lê.
      m.relogio.t = new Date(QUINTA.getTime() + DIA + 10 * MIN);
      await m.botao('Confirmar');
      const conf = await m.f.confirmacao('t77');
      expect(conf?.status).toBe('confirmado');
      // Agora a janela abriu: a resposta "confirmado" sai em texto normal.
      expect(m.graph.enviosDeTexto().at(-1)!.corpo).toMatchObject({ type: 'text', text: { body: expect.stringContaining('está confirmado') } });

      // Custo: 1 modelo de utilidade fora da janela (cobrado) e as respostas em texto (serviço, dentro da franquia).
      await new Promise((ok) => setTimeout(ok, 30));
      const custo = await m.api.custo();
      const l = Object.fromEntries(custo.linhas.map((x) => [x.categoria, x]));
      expect(l.utilidade).toMatchObject({ enviadas: 1, cobradas: 1, valor: 0.04 });
      expect(l.servico).toMatchObject({ enviadas: 2, cobradas: 0 });
      expect(custo.total).toBe(0.04);
    });

    it('"Preciso remarcar" no botão do lembrete marca "quer remarcar"', async () => {
      const m = await montar(a);
      await m.cliente('Oi');
      await m.agendar(bahia(2026, 11, 7, 14, 0));
      await m.api.criarKit('Bruno');
      m.graph.aprovar('confirmacao_presenca_vespera');
      await m.api.sincronizar();
      await m.ir(new Date(QUINTA.getTime() + DIA + MIN));
      m.relogio.t = new Date(QUINTA.getTime() + DIA + 20 * MIN);
      await m.botao('Preciso remarcar');
      expect((await m.f.confirmacao('t77'))?.status).toBe('remarcar');
    });

    it('sem modelo ligado ou aprovado: não envia e registra o motivo; dentro da janela, texto normal', async () => {
      const m = await montar(a, (cfg) => {
        cfg.cadencias.find((c) => c.id === 'sem_resposta')!.ligada = true;
      });
      await m.cliente('Oi, quanto custa?');
      const textos = m.graph.enviosDeTexto().length;
      // Dia 1 (mais de 24 h): sem modelo, nada sai e o motivo fica registrado.
      await m.ir(new Date(QUINTA.getTime() + DIA + MIN));
      expect(m.graph.enviosDeModelo()).toHaveLength(0);
      expect(m.graph.enviosDeTexto()).toHaveLength(textos);
      const c = await m.conversa();
      const h = (await m.f.seloDaConversa(c.id)).historico;
      expect(h.find((x) => x.estado === 'falhou')?.detalhe).toMatch(/requer modelo aprovado \(nenhum modelo aprovado está ligado a “Não respondeu — mensagem 1”/);

      // Ligado, mas ainda em análise: também não sai.
      await m.api.criarKit('Bruno');
      const r = await m.api.resolver({ finalidade: 'cadencia:sem_resposta:0', unidade: 'norte', valores: { nome: 'Marina' } });
      expect(r).toEqual({ ok: false, motivo: 'o modelo “retomar_conversa” ainda está em análise na Meta' });
      // Aprovado: sai com o primeiro nome.
      m.graph.aprovar('retomar_conversa');
      await m.api.sincronizar();
      expect(await m.api.resolver({ finalidade: 'cadencia:sem_resposta:0', unidade: 'norte', valores: { nome: 'Marina Souza' } })).toMatchObject({ ok: true, modelo: { nome: 'retomar_conversa', parametros: ['Marina'] } });
    });

    it('cadência fora da janela com modelo aprovado: sai o modelo, sem a IA escrever', async () => {
      const m = await montar(a, (cfg) => {
        cfg.cadencias.find((c) => c.id === 'sem_resposta')!.ligada = true;
      });
      await m.api.criarKit('Bruno');
      m.graph.aprovar('retomar_conversa');
      await m.api.sincronizar();
      await m.cliente('Oi, quanto custa?');
      expect(await m.ir(new Date(QUINTA.getTime() + DIA + MIN))).toBe(1);
      const env = m.graph.enviosDeModelo();
      expect(env).toHaveLength(1);
      expect(env[0]!.corpo).toMatchObject({ template: { name: 'retomar_conversa', components: [{ type: 'body', parameters: [{ type: 'text', text: 'Marina' }] }] } });
      const c = await m.conversa();
      expect((await m.repo.mensagens(c.id)).at(-1)!.texto).toBe('Oi, Marina! Passando para saber se ainda quer agendar o horário que você pediu na Império Progressivas.\n\nSe quiser, é só responder esta mensagem que eu vejo os horários para você.');
    });

    it('envio pela equipe dentro da janela conta como serviço; tarifas editáveis mudam a conta', async () => {
      const m = await montar(a);
      await m.cliente('Oi');
      await esperarFila();
      await m.api.salvarTarifas({ ...tarifasPadrao(), servicoGratis: 0, servico: 0.05 }, 'Bruno');
      const custo = await m.api.custo();
      expect(custo.linhas.find((x) => x.categoria === 'servico')).toMatchObject({ enviadas: 1, cobradas: 1, valor: 0.05 });
      expect(custo.aviso).toMatch(/estimativa/);
    });
  });
}

it('nada de Graph sem a unidade ter a WABA', async () => {
  const api = new ApiOficial({ empresaId: 'imperio', armazem: new ArmazemApiOficialMemoria(), contas: () => [{ unidade: 'norte', nome: 'Norte', phoneNumberId: 'p', token: 't', emUso: true }], empresaNome: () => 'X' });
  expect(api.unidades()).toEqual([{ unidade: 'norte', nome: 'Norte', pronta: false, emUso: true, falta: 'WhatsApp Business Account ID' }]);
  await expect(api.criarKit('Bruno')).rejects.toThrow(/WhatsApp Business Account ID/);
  void MIN;
});

describe('api-oficial: webhook message_template_status_update', () => {
  it('só aceita o aviso assinado pelo App Secret da unidade dona da WABA', async () => {
    const { createHmac } = await import('node:crypto');
    const { criarServidor } = await import('../src/server.js');
    const repo = new RepositorioMemoria();
    const sintonia = new Sintonia({ empresaId: 'imperio', repo, numeros: [], agente: new AgenteFalso() });
    const recebidos: unknown[] = [];
    const app = criarServidor({
      sintonia,
      repo,
      meta: {
        canal: new CanalMeta({ token: 'T' }),
        verifyTokens: [],
        segredos: [{ appSecret: 'segredo-norte', numeros: ['pn-norte'], wabas: ['waba-1'] }, { appSecret: 'segredo-sumare', numeros: ['pn-sumare'], wabas: ['waba-2'] }],
        modelos: async (l) => recebidos.push(...l),
      },
    });
    const corpo = JSON.stringify({ object: 'whatsapp_business_account', entry: [{ id: 'waba-1', changes: [{ field: 'message_template_status_update', value: { event: 'APPROVED', message_template_id: 9, message_template_name: 'lembrete_do_dia', message_template_language: 'pt_BR', reason: 'NONE' } }] }] });
    const assinar = (s: string) => `sha256=${createHmac('sha256', s).update(corpo).digest('hex')}`;
    const enviar = (s: string) => app.inject({ method: 'POST', url: '/webhook/meta', headers: { 'content-type': 'application/json', 'x-hub-signature-256': assinar(s) }, payload: corpo });
    expect((await enviar('qualquer')).statusCode).toBe(401);
    await enviar('segredo-sumare'); // a outra unidade não assina pela WABA da Norte
    expect(recebidos).toEqual([]);
    expect((await enviar('segredo-norte')).statusCode).toBe(200);
    expect(recebidos).toEqual([{ wabaId: 'waba-1', nome: 'lembrete_do_dia', idioma: 'pt_BR', metaId: '9', evento: 'APPROVED' }]);
    await app.close();
  });
});
