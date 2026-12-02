import type Anthropic from '@anthropic-ai/sdk';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import type { ClienteClaude, PedidoAgente, RespostaAgente } from '../ai/agente.js';
import { blocoCatalogo } from '../ai/catalogo-servicos.js';
import { blocoClienteConhecida, conferirPrecos, fotoDoAnuncio, semPrecoPorComprimento, tabelaSePerguntouPreco, TEXTO_PASSAGEM, textoPassagem, ultimasDaCliente } from '../ai/agente.js';
import {
  type AcaoAgente,
  type Agenda,
  executarFerramenta,
  ferramentaMarcarTag,
  FERRAMENTAS_AGENDA_MUDAR,
  FERRAMENTAS_ESCRITA,
  FERRAMENTAS_LEITURA,
  novaSessao,
} from '../ai/ferramentas.js';
import { CRM_ESCRITA_NOMES, FERRAMENTAS_CRM } from '../ai/ferramentas-crm.js';
import { completarNulos } from '../ai/ferramenta-base.js';
import type { ServicosCrmIa } from '../ai/crm-ia.js';
import { contextoDaConversa, INSTRUCAO_ATIVA, instrucaoObjetivo, montarTurnos } from '../ai/prompt.js';
import { descreverAcao } from '../ai/simulacao.js';
import type { Conversa, Mensagem, UnidadeId } from '../domain.js';
import type { Repositorio } from '../store/repositorio.js';
import { horaHHmm, dataISO, MIN } from '../util/tempo.js';
import type { ArmazemAgentesIa } from './armazem.js';
import { conferirPassagem } from './passagem.js';
import { systemDoAgente, textoMemoria } from './prompt.js';
import { SemChave } from './provedores.js';
import { CHAVES_MEMORIA, type AgenteIa, type FerramentaAgente, type Provedor } from './tipos.js';
import { avaliarResposta } from './nota.js';
import { primeiraUnidade } from '../unidades.js';

type Ferramenta = Anthropic.Beta.Messages.BetaTool;

const def = (name: string, description: string, properties: Record<string, unknown>): Ferramenta => ({
  name,
  description,
  strict: true,
  input_schema: { type: 'object', properties, required: Object.keys(properties), additionalProperties: false },
});

export const FERRAMENTA_LEMBRAR = def(
  'lembrar_cliente',
  'Guarda na memória da cliente fatos úteis que ela contou, para as próximas conversas (não precisa avisar a cliente).',
  {
    fatos: {
      type: 'array',
      items: {
        type: 'object',
        properties: { chave: { type: 'string', enum: [...CHAVES_MEMORIA] }, valor: { type: 'string', description: 'O fato, curto (ex.: "cacheado, até o meio das costas")' } },
        required: ['chave', 'valor'],
        additionalProperties: false,
      },
    },
  },
);
export const FERRAMENTA_LEMBRETE = def('criar_lembrete_ligacao', 'Cria um lembrete para a equipe ligar para esta cliente (aparece em "Ligar hoje").', {
  em_minutos: { type: 'integer', description: 'Daqui a quantos minutos ligar (0 = agora)' },
  texto: { type: 'string', description: 'Motivo da ligação, curto' },
});

const porNome = new Map([...FERRAMENTAS_LEITURA, ...FERRAMENTAS_ESCRITA, ...FERRAMENTAS_AGENDA_MUDAR, ...FERRAMENTAS_CRM].map((f) => [f.name, f]));
const ESCRITA = new Set(['agendar', 'passar_para_humano', 'remarcar_agendamento', 'cancelar_agendamento', ...CRM_ESCRITA_NOMES]);
/** ia-completa: ferramentas que dependem do CRM (pipelines, produtos, arquivos). */
const DO_CRM = new Set(FERRAMENTAS_CRM.map((f) => f.name));

/** Ferramentas da API (nomes) que cada opção da tela libera. */
export function ferramentasPermitidas(permitidas: FerramentaAgente[], memoria: boolean): Set<string> {
  const s = new Set<string>();
  const tem = (f: FerramentaAgente) => permitidas.includes(f);
  if (tem('consultar_agenda') || tem('agendar')) ['ver_servicos', 'consultar_horarios', 'buscar_cliente', 'ver_agendamentos_da_cliente', 'ver_produtos'].forEach((n) => s.add(n));
  // unidade-cliente: quem pergunta "Para qual unidade…" liga a conversa à unidade que a cliente escolheu.
  if (tem('consultar_agenda') || tem('agendar') || tem('mover_etapa')) s.add('definir_unidade');
  if (tem('agendar')) ['agendar', 'remarcar_agendamento', 'cancelar_agendamento'].forEach((n) => s.add(n));
  if (tem('mover_etapa')) ['registrar_etapa', 'ver_funis', 'mover_no_funil', 'abrir_negocio' /* varios-negocios */].forEach((n) => s.add(n));
  if (tem('produtos')) ['ver_produtos', 'vincular_produto'].forEach((n) => s.add(n));
  if (tem('tarefas')) s.add('criar_tarefa_equipe');
  if (tem('retorno')) s.add('agendar_retorno');
  if (tem('enviar_arquivos')) ['ver_produtos', 'enviar_arquivo', 'enviar_tabela_precos'].forEach((n) => s.add(n));
  if (tem('marcar_tag')) s.add('marcar_tag');
  if (tem('transferir')) s.add('passar_para_humano');
  if (tem('lembrete_ligacao')) s.add('criar_lembrete_ligacao');
  if (memoria) s.add('lembrar_cliente');
  return s;
}

export interface UsoFerramenta {
  nome: string;
  entrada: unknown;
  ok: boolean;
  resultado: string;
}

export interface ResultadoAgente extends RespostaAgente {
  agenteId: string;
  ferramentas: UsoFerramenta[];
  memorias: Array<{ chave: string; valor: string }>;
  lembretes: Array<{ quando: Date; texto: string }>;
  /** Passagem decidida pelas condições do agente, sem chamar a IA. */
  passagemDireta?: string;
  /** false quando o agente não pode responder (só organiza o CRM): nada deve ser enviado. */
  responde: boolean;
}

export interface DependenciasExecutor {
  empresaId: string;
  armazem: ArmazemAgentesIa;
  cofre: { decifrar(s: string): string };
  agenda: Agenda;
  baseGeral: () => Promise<string>;
  /** serena-config: Jeito de atender da empresa (ausente = como sempre). */
  jeito?: () => Promise<import('../ai/jeito-atender.js').JeitoVigente>;
  /** Cliente do provedor. `chave` = chave própria do agente (já decifrada); ausente = a chave geral. Lança SemChave. */
  cliente: (provedor: Provedor, chave?: string) => ClienteClaude;
  repo: Pick<Repositorio, 'mensagens' | 'registrarEvento'>;
  agora?: () => Date;
  log?: (msg: string, extra?: unknown) => void;
  maxPassos?: number;
  /** ia-completa: pipelines, produtos e arquivos (ausente = essas ferramentas não aparecem). */
  crm?: () => ServicosCrmIa | undefined;
}

export class ExecutorAgentes {
  private readonly agora: () => Date;
  constructor(private readonly d: DependenciasExecutor) {
    this.agora = d.agora ?? (() => new Date());
  }

  /** Cliente do agente: chave própria quando existe, senão a geral. */
  clienteDe(a: AgenteIa): ClienteClaude {
    let chave: string | undefined;
    if (a.chaveCifrada) {
      try {
        chave = this.d.cofre.decifrar(a.chaveCifrada);
      } catch {
        throw new SemChave(a.provedor);
      }
    }
    return this.d.cliente(a.provedor, chave);
  }

  /** System prompt do agente (também mostrado na tela "Ver o que a IA lê"). */
  async systemDe(a: AgenteIa, ferramentas: string[]): Promise<string> {
    const [conhecimento, aprendizados, baseGeral, jeito] = await Promise.all([
      this.d.armazem.conhecimentos(a.id),
      this.d.armazem.aprendizados(a.id, 'aprovado'),
      a.config.usarBaseGeral ? this.d.baseGeral().catch(() => '') : Promise.resolve(''),
      this.d.jeito ? this.d.jeito().catch(() => undefined) : Promise.resolve(undefined),
    ]);
    return systemDoAgente({ agente: a, baseGeral, conhecimento, aprendizados, ferramentas, jeito });
  }

  /**
   * Roda o agente numa conversa. `simulacao` = teste da tela: nada é gravado nem enviado,
   * e as ferramentas de escrita só dizem o que fariam.
   */
  async executar(a: AgenteIa, p: PedidoAgente): Promise<ResultadoAgente> {
    const simulacao = Boolean(p.simulacao);
    const escreve = p.modo === 'responder' || simulacao;
    const cfg = a.config;
    const permitidas = ferramentasPermitidas(cfg.ferramentas, cfg.memoriaCliente);
    const responde = cfg.ferramentas.includes('responder');
    const res: ResultadoAgente = { agenteId: a.id, texto: '', acoes: [], recusou: false, ferramentas: [], memorias: [], lembretes: [], responde };

    // Condições de passagem: decididas aqui, sem gastar IA.
    const ultima = p.mensagens.filter((m) => m.autor === 'cliente').at(-1);
    if (escreve && !p.tipoAtivo && permitidas.has('passar_para_humano') && ultima && this.esperandoResposta(p.mensagens)) {
      const pass = conferirPassagem(ultimasDaCliente(p.mensagens) || ultima.texto, cfg.passagem);
      if (pass.passar) {
        res.texto = textoPassagem(p.equipe);
        res.acoes.push({ tipo: 'passar_para_humano', motivo: pass.motivo! });
        res.passagemDireta = pass.motivo;
        res.ferramentas.push({ nome: 'passar_para_humano', entrada: { motivo: pass.motivo }, ok: true, resultado: 'Condição de passagem do agente.' });
        return res;
      }
    }

    const crm = this.d.crm?.();
    const nomes = [...permitidas]
      .filter((n) => (ESCRITA.has(n) ? escreve : true))
      .filter((n) => n !== 'marcar_tag' || p.tagsDisponiveis?.length)
      .filter((n) => !DO_CRM.has(n) || crm);
    const ferramentas: Ferramenta[] = nomes
      .map((n) =>
        n === 'marcar_tag' ? ferramentaMarcarTag(p.tagsDisponiveis!) : n === 'lembrar_cliente' ? FERRAMENTA_LEMBRAR : n === 'criar_lembrete_ligacao' ? FERRAMENTA_LEMBRETE : porNome.get(n),
      )
      .filter((f): f is Ferramenta => Boolean(f));

    const cliente = this.clienteDe(a);
    const system = await this.systemDe(a, nomes);
    const memoria = cfg.memoriaCliente && !simulacao && !p.reiniciada ? await this.d.armazem.memoria(this.d.empresaId, p.conversa.telefone).catch(() => []) : [];
    const dadosNova = this.d.jeito ? (await this.d.jeito().catch(() => undefined))?.jeito.agendamento.dadosClienteNova : undefined;
    const [quemE0, catalogo] = await Promise.all([
      blocoClienteConhecida(this.d.agenda, p, 6000, dadosNova), // serena-regras (serena-config: dados da cliente nova)
      simulacao ? Promise.resolve('') : blocoCatalogo(this.d.agenda).catch(() => ''), // dono 01/12: serviços e valores da agenda
    ]);
    const quemE = [quemE0, catalogo].filter(Boolean).join('\n');
    const messages = this.montarMensagens(a, p, textoMemoria(memoria), simulacao, quemE);
    const anthropic = a.provedor === 'anthropic';
    const comReserva = anthropic && /^claude-(opus|sonnet)-5-5/.test(a.modelo);
    const sessao = novaSessao();
    const maxPassos = this.d.maxPassos ?? 12;
    let correcoes = 0;

    for (let passo = 0; passo < maxPassos; passo++) {
      if (passo > 0 && p.continuar && !(await p.continuar().catch(() => true))) return { ...res, texto: '', interrompida: true } as ResultadoAgente;
      const pedido: Record<string, unknown> = {
        model: a.modelo,
        max_tokens: 16000,
        system: [{ type: 'text', text: system, cache_control: { type: 'ephemeral' } }],
        tools: ferramentas,
        messages,
      };
      if (anthropic) pedido.output_config = { effort: 'low' };
      else pedido.temperature = Math.round((0.2 + (a.criatividade / 100) * 0.8) * 100) / 100;
      if (comReserva) Object.assign(pedido, { betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default' });
      const resp = (await cliente.beta.messages.create(pedido as never)) as Anthropic.Beta.Messages.BetaMessage;

      if (resp.stop_reason === 'refusal') {
        return { ...res, texto: TEXTO_PASSAGEM, acoes: [...res.acoes, { tipo: 'passar_para_humano', motivo: 'A IA recusou responder.' }], recusou: true };
      }
      if (resp.stop_reason === 'tool_use') {
        messages.push({ role: 'assistant', content: resp.content });
        const resultados: Anthropic.Beta.Messages.BetaToolResultBlockParam[] = [];
        for (const bloco of resp.content) {
          if (bloco.type !== 'tool_use') continue;
          const r = await this.rodarFerramenta(a, bloco.name, completarNulos(bloco.name, bloco.input), p, res, permitidas, nomes, simulacao, sessao, crm);
          res.ferramentas.push({ nome: bloco.name, entrada: bloco.input, ok: !r.erro, resultado: r.conteudo.slice(0, 500) });
          resultados.push({ type: 'tool_result', tool_use_id: bloco.id, content: r.conteudo, is_error: r.erro });
        }
        messages.push({ role: 'user', content: resultados });
        continue;
      }
      if (resp.stop_reason === 'pause_turn') {
        messages.push({ role: 'assistant', content: resp.content });
        continue;
      }
      const texto = resp.content
        .filter((b): b is Anthropic.Beta.Messages.BetaTextBlock => b.type === 'text')
        .map((b) => b.text)
        .join('\n')
        .trim();
      // ia-completa: preço que não veio do sistema volta para a IA corrigir (uma vez); se insistir, a equipe assume.
      const correcao = responde && texto ? conferirPrecos(texto, sessao, [system, catalogo], p.mensagens) : null;
      if (correcao) {
        if (correcoes++ === 0 && passo + 1 < maxPassos) {
          messages.push({ role: 'assistant', content: resp.content });
          messages.push({ role: 'user', content: [{ type: 'text', text: `[verificação automática da Sintonia, não é a cliente] ${correcao}` }] });
          continue;
        }
        res.texto = escreve ? TEXTO_PASSAGEM : '';
        if (escreve && permitidas.has('passar_para_humano')) res.acoes.push({ tipo: 'passar_para_humano', motivo: 'A IA citou um valor que não está no sistema; a equipe confirma o preço.' });
        return res;
      }
      // dono 01/12: perguntou valor → a tabela (imagem) vai junto, e "depende do comprimento" vira a frase da tabela fixa.
      if (responde && escreve && crm && !simulacao) await fotoDoAnuncio(p.conversa.id, p.mensagens, crm, res.acoes as never).catch(() => false); // dono 02/12
      const comTabela =
        responde && escreve && crm && !simulacao
          ? await tabelaSePerguntouPreco(p.mensagens, crm, res.acoes as never, (await this.d.jeito?.().catch(() => undefined))?.tabelas, texto).catch(() => false as const)
          : false;
      res.texto = responde ? (comTabela === 'pergunta' ? semPrecoPorComprimento(texto) : texto) || TEXTO_PASSAGEM : '';
      return res;
    }
    res.texto = responde ? TEXTO_PASSAGEM : '';
    if (permitidas.has('passar_para_humano')) res.acoes.push({ tipo: 'passar_para_humano', motivo: 'A IA não concluiu a resposta no limite de passos.' });
    return res;
  }

  private esperandoResposta(ms: Mensagem[]): boolean {
    const ult = ms.filter((m) => m.autor !== 'sistema').at(-1);
    return ult?.autor === 'cliente';
  }

  private async rodarFerramenta(
    a: AgenteIa,
    nome: string,
    entrada: unknown,
    p: PedidoAgente,
    res: ResultadoAgente,
    permitidas: Set<string>,
    oferecidas: string[],
    simulacao: boolean,
    sessao: ReturnType<typeof novaSessao>,
    crm: ServicosCrmIa | undefined,
  ): Promise<{ conteudo: string; erro: boolean }> {
    // Conferido de novo aqui: o modelo nunca usa o que não foi liberado para este agente.
    if (!permitidas.has(nome) || !oferecidas.includes(nome)) return { conteudo: 'Ferramenta não permitida para este agente.', erro: true };
    const agora = this.agora();
    try {
      if (nome === 'lembrar_cliente') {
        const i = z.object({ fatos: z.array(z.object({ chave: z.enum(CHAVES_MEMORIA), valor: z.string().trim().min(1).max(300) })).max(10) }).parse(entrada);
        for (const f of i.fatos) {
          res.memorias.push(f);
          if (!simulacao) {
            await this.d.armazem.gravarMemoria(this.d.empresaId, { telefone: p.conversa.telefone, chave: f.chave, valor: f.valor, agenteId: a.id, conversaId: p.conversa.id, fonte: 'ia', atualizadoEm: agora });
          }
        }
        return { conteudo: 'ok: guardado na memória da cliente.', erro: false };
      }
      if (nome === 'criar_lembrete_ligacao') {
        const i = z.object({ em_minutos: z.number().int().min(0).max(7 * 24 * 60), texto: z.string().trim().min(1).max(200) }).parse(entrada);
        const quando = new Date(agora.getTime() + i.em_minutos * MIN);
        res.lembretes.push({ quando, texto: i.texto });
        if (!simulacao) {
          await this.d.repo.registrarEvento({
            tipo: 'lembrete_ligacao',
            conversaId: p.conversa.id,
            unidade: p.conversa.unidade,
            em: agora,
            dados: { quando: quando.toISOString(), texto: i.texto, por: 'IA', agenteId: a.id, agenteNome: a.nome },
          });
        }
        return { conteudo: `ok: lembrete para ${dataISO(quando)} ${horaHHmm(quando)}.`, erro: false };
      }
      if (simulacao && nome === 'agendar') {
        const i = entrada as Record<string, unknown>;
        return { conteudo: JSON.stringify({ ok: true, simulacao: true, aviso: `Teste: agendaria ${String(i.data)} às ${String(i.hora)}; nada foi marcado no Trinks.` }), erro: false };
      }
      if (simulacao && (nome === 'remarcar_agendamento' || nome === 'cancelar_agendamento' || CRM_ESCRITA_NOMES.has(nome))) {
        return { conteudo: JSON.stringify({ ok: true, simulacao: true, aviso: `Teste: usaria ${nome}; nada foi gravado.` }), erro: false };
      }
      if (simulacao && nome === 'passar_para_humano') {
        const i = z.object({ motivo: z.string() }).parse(entrada);
        res.acoes.push({ tipo: 'passar_para_humano', motivo: i.motivo });
        return { conteudo: 'ok (teste): a equipe seria avisada. Diga à cliente que alguém da equipe vai continuar.', erro: false };
      }
    } catch (e) {
      const msg = e instanceof z.ZodError ? `Parâmetros inválidos: ${e.issues.map((x) => `${x.path.join('.')}: ${x.message}`).join('; ')}` : String((e as Error).message ?? e);
      return { conteudo: msg, erro: true };
    }
    return executarFerramenta(nome, entrada, {
      agenda: this.d.agenda,
      conversa: p.conversa,
      agora,
      acoes: res.acoes,
      podeEscrever: p.modo === 'responder' && !simulacao,
      tagsDisponiveis: p.tagsDisponiveis,
      crm,
      aindaComIa: p.continuar,
      sessao,
    });
  }

  private montarMensagens(a: AgenteIa, p: PedidoAgente, memoria: string, simulacao: boolean, cliente: string): Anthropic.Beta.Messages.BetaMessageParam[] {
    const extra: string[] = [contextoDaConversa(p.conversa, p.agora, { nomeIa: a.nome })];
    if (cliente) extra.push(cliente);
    if (p.equipe) extra.push(`<equipe>\n${p.equipe.texto}\n</equipe>`);
    if (memoria) extra.push(memoria);
    if (p.tipoAtivo) {
      extra.push(`<instrucao_da_loja>${INSTRUCAO_ATIVA[p.tipoAtivo]}</instrucao_da_loja>\nEsta instrução é da loja, não da cliente. Escreva a mensagem que será enviada à cliente.`);
    }
    if (p.objetivo?.trim()) extra.push(instrucaoObjetivo(p.objetivo));
    if (p.modo === 'sugerir' && !simulacao) extra.push('Você está em modo copiloto: escreva a resposta que a atendente vai revisar e enviar.');
    return montarTurnos(p.mensagens, extra, p.percepcao);
  }

  /** Teste na tela: uma cliente fictícia conversa com o agente. Nada é enviado nem gravado. */
  async testar(
    a: AgenteIa,
    t: { mensagem: string; historico?: Array<{ autor: 'cliente' | 'ia'; texto: string }>; unidade?: UnidadeId; nome?: string; tagsDisponiveis?: string[] },
  ) {
    const agora = this.agora();
    const conversa: Conversa = {
      id: 'simulacao',
      empresaId: this.d.empresaId,
      unidade: t.unidade ?? ((a.unidades[0] as UnidadeId | undefined) ?? primeiraUnidade(a.empresaId)),
      canalId: 'simulacao',
      telefone: '5599000000000',
      nome: t.nome ?? 'Cliente de teste',
      modo: 'ia',
      etapa: 'em_conversa',
      etiquetas: [],
      criadaEm: agora,
      atualizadaEm: agora,
    };
    const anteriores = t.historico ?? [];
    const mensagens: Mensagem[] = [...anteriores, { autor: 'cliente' as const, texto: t.mensagem }].map((m, i) => ({
      id: `sim-${i}`,
      conversaId: conversa.id,
      autor: m.autor,
      texto: m.texto,
      em: new Date(agora.getTime() - (anteriores.length - i) * 1000),
    }));
    const r = await this.executar(a, { conversa, mensagens, agora, modo: 'responder', simulacao: true, tagsDisponiveis: t.tagsDisponiveis });
    return {
      resposta: r.texto,
      responde: r.responde,
      recusou: r.recusou,
      passagemDireta: r.passagemDireta ?? null,
      acoes: r.acoes.map(descreverAcao),
      ferramentas: r.ferramentas,
      memorias: r.memorias,
      lembretes: r.lembretes.map((l) => ({ quando: l.quando, texto: l.texto })),
      avisos: r.texto ? avaliarResposta(a, r.texto) : [],
    };
  }
}

export const novoId = () => randomUUID();
export type { AcaoAgente };
