import Anthropic from '@anthropic-ai/sdk';
import type { Conversa, Mensagem } from '../domain.js';
import { contextoDaConversa, INSTRUCAO_ATIVA, instrucaoObjetivo, montarTurnos, PREFIXO_NOTA_IA, systemPrompt, type Percepcao } from './prompt.js';
import { apresentacao, identidade } from '../empresa/identidade.js';
import {
  type AcaoAgente,
  type Agenda,
  executarFerramenta,
  ferramentaMarcarTag,
  ferramentaCobrarPix /* pix-sinal */,
  FERRAMENTAS_AGENDA_MUDAR,
  FERRAMENTAS_ESCRITA,
  FERRAMENTAS_LEITURA,
  novaSessao,
  type SessaoFerramentas,
} from './ferramentas.js';
import { completarNulos } from './ferramenta-base.js';
import { acharTabela, FERRAMENTAS_CRM_ESCRITA, FERRAMENTAS_CRM_LEITURA } from './ferramentas-crm.js';
import type { ServicosCrmIa } from './crm-ia.js';
import { precosConhecidosDe, precosDoTexto, precosInventados, reais } from './guarda.js';
import { conferirPassagem } from '../agentes-ia/passagem.js';
import { conhecerCliente, primeiraResposta, textoClienteConhecida } from './cliente-conhecida.js';
import { blocoCatalogo } from './catalogo-servicos.js';
import type { JeitoVigente } from './jeito-atender.js';

/**
 * serena-regras: bloco <cliente_conhecida> (cadastro na agenda pelo telefone/nome do perfil e se é a primeira resposta).
 * No teste da tela (simulação) a cliente é fictícia: não consulta a agenda.
 */
export async function blocoClienteConhecida(agenda: Agenda, p: PedidoAgente, prazoMs: number, dadosNova: string[] = []): Promise<string> {
  const primeira = primeiraResposta(p.mensagens);
  if (p.simulacao) return textoClienteConhecida({ conhecida: false, nome: null, por: null, confirmar: false, unidade: null, clienteId: null, ultimoAtendimento: null, proximoHorario: null }, primeira, dadosNova);
  const k = await conhecerCliente(agenda, p.conversa, p.agora, { prazoMs }).catch(() => null);
  if (!k) return '';
  // dono 01/12 (/restart para testes): depois de reiniciar, a IA começa o agendamento do zero (sem "você já está agendada").
  if (!p.reiniciada) return textoClienteConhecida(k, primeira, dadosNova);
  const t = textoClienteConhecida({ ...k, proximoHorario: null, canceladoRecente: null }, primeira, dadosNova);
  return t.replace('</cliente_conhecida>', 'Atendimento reiniciado (/restart, teste): comece o agendamento do zero; não fale de horário que ela já tenha marcado.\n</cliente_conhecida>');
}

type Esforco = 'low' | 'medium' | 'high';

export interface OpcoesAgente {
  modelo: string;
  esforco: Esforco;
  /** Limite de idas e vindas com ferramentas por resposta. */
  maxPassos?: number;
  /** produtos-lead: produtos e serviços vinculados ao lead (texto curto ou null). Vai no contexto da conversa. */
  produtosDoLead?: (c: Conversa) => Promise<string | null>;
  /** ia-completa: pipelines, produtos e arquivos da empresa (ausente = só agenda, como antes). */
  crm?: () => ServicosCrmIa | undefined;
  /** ia-completa: passa para a equipe sem chamar a IA quando a cliente pede pessoa, reclama ou está brava (padrão: sim). */
  passagemAutomatica?: boolean;
  /** ia-completa: quanto esperar a agenda antes de desistir (padrão 25 s). */
  prazoAgendaMs?: number;
  /** serena-regras: nome com que a IA se apresenta (Agente de IA › Assinatura; padrão "Serena"). */
  nomeIa?: () => Promise<string>;
  /**
   * serena-config: Jeito de atender da empresa (lido a cada resposta). Muda o prompt, e o modelo e o esforço quando a
   * tela escolhe (vazio = `modelo`/`esforco` acima). Ausente = como sempre.
   */
  jeito?: () => Promise<JeitoVigente>;
}

export interface PedidoAgente {
  conversa: Conversa;
  mensagens: Mensagem[];
  agora: Date;
  /** responder = envia para a cliente; sugerir = só gera sugestão para a atendente (nada é gravado no Trinks). */
  modo: 'responder' | 'sugerir';
  /** Para mensagens ativas (follow-up, lembrete, manutenção). */
  tipoAtivo?: keyof typeof INSTRUCAO_ATIVA;
  /** Tags existentes que a IA pode marcar (só quando a empresa ligou "IA marca tags"). */
  tagsDisponiveis?: string[];
  /** pix-sinal: a IA pode cobrar o sinal por Pix (empresa ligou e a unidade tem chave). Ausente = não pode. */
  pix?: { valores: number[] };
  /** "Testar a IA": responde como responderia, sem instrução de copiloto e sem gravar nada no Trinks. */
  simulacao?: boolean;
  /** Objetivo do "fluxo de IA" (automação) em vigor nesta conversa: instrução extra da loja. */
  objetivo?: string;
  /** ia-completa: áudios transcritos e fotos da cliente (por id da mensagem). */
  percepcao?: Percepcao;
  /**
   * ia-completa: a IA ainda deve continuar? Conferido antes de cada nova ida à IA e antes de gravar na agenda:
   * se a equipe assumiu (ou chegou mensagem nova), a IA para na hora, sem gastar nem agendar.
   */
  continuar?: () => Promise<boolean>;
  /** ia-completa: quem da equipe está disponível agora (src/presenca/cobertura.ts). */
  equipe?: { texto: string; disponiveis: number; responsavelDisponivel: boolean | null };
  /** dono 01/12: a conversa foi reiniciada com /reset ou /restart (teste): a IA não lembra horário marcado antes. */
  reiniciada?: boolean;
}

export interface RespostaAgente {
  texto: string;
  acoes: AcaoAgente[];
  /** true quando a IA se recusou e a resposta é a mensagem padrão de passagem para a equipe. */
  recusou: boolean;
  /** ia-completa: parou no meio porque `continuar` disse não (nada deve ser enviado). */
  interrompida?: boolean;
}

export const TEXTO_PASSAGEM =
  'Vou pedir para alguém da nossa equipe continuar seu atendimento por aqui, tá bom? Já já te respondem.';
/** ia-completa: passagem quando ninguém da equipe está disponível agora (almoço, fim do expediente). */
export const TEXTO_PASSAGEM_DEPOIS =
  'Vou deixar seu atendimento separado para a nossa equipe. Assim que alguém voltar, te responde por aqui, tá bom?';
/** A mensagem de passagem certa para o momento da equipe. */
export const textoPassagem = (equipe?: { disponiveis: number }) => (equipe && equipe.disponiveis === 0 ? TEXTO_PASSAGEM_DEPOIS : TEXTO_PASSAGEM);

/** Cliente mínimo da API que o agente usa (facilita testes). */
export type ClienteClaude = { beta: { messages: Pick<Anthropic['beta']['messages'], 'create'> } };

/** Passagem automática do agente padrão: as mesmas condições ligadas por padrão no estúdio. */
const PASSAGEM_PADRAO = { reclamacao: true, pedidoPessoa: true, irritada: true, naoSabe: true, valorAcimaDe: null, palavras: [] as string[] };

/** A última mensagem que importa é da cliente (está esperando resposta)? */
export function esperandoResposta(ms: Mensagem[]): Mensagem | undefined {
  const ult = ms.filter((m) => m.autor !== 'sistema').at(-1);
  return ult?.autor === 'cliente' ? ult : undefined;
}

/** Texto das mensagens da cliente que ainda não foram respondidas (várias seguidas contam juntas). */
export function ultimasDaCliente(ms: Mensagem[]): string {
  const l = ms.filter((m) => m.autor !== 'sistema');
  const r: string[] = [];
  for (let i = l.length - 1; i >= 0 && l[i]!.autor === 'cliente'; i--) r.unshift(l[i]!.texto);
  return r.join('\n');
}

/**
 * ia-completa: preço inventado. Valores conhecidos = os que vieram das ferramentas nesta resposta, da base de
 * conhecimento, dos produtos do lead e os que a loja (IA ou equipe) já disse nesta conversa.
 * Devolve a correção para mandar de volta à IA, ou null se está tudo certo.
 */
/** dono 01/12: preços que as regras fixas permitem citar (corte a partir de R$ 100). */
const PRECOS_DAS_REGRAS = 'Corte a partir de R$ 100; progressiva a partir de R$ 199,90';

export function conferirPrecos(texto: string, sessao: SessaoFerramentas, referencias: Array<string | null | undefined>, mensagens: Mensagem[]): string | null {
  if (!precosDoTexto(texto).length) return null;
  const conhecidos = precosConhecidosDe([...referencias, ...mensagens.filter((m) => m.autor === 'ia' || m.autor === 'equipe').map((m) => m.texto)]);
  for (const c of sessao.precos) conhecidos.add(c);
  const inventados = precosInventados(texto, conhecidos);
  if (!inventados.length) return null;
  return `Sua resposta cita ${inventados.map(reais).join(', ')}, que não veio do sistema. Preço só pode vir de ver_servicos, ver_produtos ou da base de conhecimento. Consulte e reescreva a resposta (ou, se não achar, diga que vai confirmar o valor com a equipe, sem citar número).`;
}

export class Agente {
  private system?: { base: string; texto: string };

  /**
   * `baseConhecimento`: o texto fixo, ou uma função que devolve a versão mais nova
   * (base no banco: a edição vale na próxima resposta, sem reiniciar).
   */
  constructor(
    private readonly claude: ClienteClaude,
    private readonly agenda: Agenda,
    private readonly baseConhecimento: string | (() => Promise<string>),
    private readonly opcoes: OpcoesAgente,
  ) {}

  private async baseAtual(): Promise<string> {
    return typeof this.baseConhecimento === 'string' ? this.baseConhecimento : this.baseConhecimento();
  }

  /** System prompt da base atual (refeito só quando a base muda, para aproveitar o cache de prompt). */
  private async systemAtual(base: string, jeito?: JeitoVigente): Promise<string> {
    // A empresa entra no system prompt: refeito também quando o nome/segmento muda em Empresa › Dados.
    // serena-config: e quando o Jeito de atender muda (o texto do jeito entra na chave).
    const doJeito = jeito ? JSON.stringify([jeito.jeito, jeito.tabelas ?? null, jeito.jeito.mensagens.confirmacao.map((c) => jeito.nomeUnidade?.(c.unidade) ?? c.unidade)]) : '';
    const chave = `${base}\u0000${apresentacao()}\u0000${identidade().sobre}\u0000${doJeito}`;
    if (this.system?.base !== chave) this.system = { base: chave, texto: systemPrompt(base, identidade(), jeito) };
    return this.system.texto;
  }

  /** serena-config: o Jeito de atender agora (falhou a leitura: segue sem, como sempre). */
  private async jeitoAtual(): Promise<JeitoVigente | undefined> {
    return this.opcoes.jeito ? this.opcoes.jeito().catch(() => undefined) : undefined;
  }

  async executar(p: PedidoAgente): Promise<RespostaAgente> {
    const acoes: AcaoAgente[] = [];
    const escreve = p.modo === 'responder' && !p.simulacao;
    const crm = this.opcoes.crm?.();

    // Passagem sem gastar IA: a cliente pediu pessoa, reclamou ou está brava.
    const ultima = esperandoResposta(p.mensagens);
    if (escreve && !p.tipoAtivo && ultima && this.opcoes.passagemAutomatica !== false) {
      const pass = conferirPassagem(ultimasDaCliente(p.mensagens), PASSAGEM_PADRAO);
      if (pass.passar) return { texto: textoPassagem(p.equipe), acoes: [{ tipo: 'passar_para_humano', motivo: pass.motivo! }], recusou: false };
    }

    const ferramentas = [
      ...FERRAMENTAS_LEITURA,
      ...(crm ? FERRAMENTAS_CRM_LEITURA : []),
      ...(escreve ? [...FERRAMENTAS_ESCRITA, ...FERRAMENTAS_AGENDA_MUDAR, ...(crm ? FERRAMENTAS_CRM_ESCRITA : [])] : []),
      ...(p.tagsDisponiveis?.length ? [ferramentaMarcarTag(p.tagsDisponiveis)] : []),
      ...(escreve && p.pix ? [ferramentaCobrarPix(p.pix.valores)] : []), /* pix-sinal */
    ];
    const base = await this.baseAtual();
    const jeito = await this.jeitoAtual();
    const system = await this.systemAtual(base, jeito);
    const modelo = jeito?.jeito.avancado.modelo || this.opcoes.modelo;
    const esforco = jeito?.jeito.avancado.esforco || this.opcoes.esforco;
    const produtos = this.opcoes.produtosDoLead ? await this.opcoes.produtosDoLead(p.conversa).catch(() => null) : null;
    // serena-regras: quem é a cliente (cadastro na agenda) e o nome da IA, prontos no contexto.
    const [quemE, nomeIa, catalogo] = await Promise.all([
      blocoClienteConhecida(this.agenda, p, Math.min(this.opcoes.prazoAgendaMs ?? 6000, 6000), jeito?.jeito.agendamento.dadosClienteNova),
      this.opcoes.nomeIa ? this.opcoes.nomeIa().catch(() => undefined) : Promise.resolve(undefined),
      p.simulacao ? Promise.resolve('') : blocoCatalogo(this.agenda).catch(() => ''), // dono 01/12: serviços e valores da agenda
    ]);
    const cliente = [quemE, catalogo].filter(Boolean).join('\n');
    const messages = this.montarMensagens(p, produtos, cliente, nomeIa);
    const maxPassos = this.opcoes.maxPassos ?? 12;
    const sessao = novaSessao();
    let correcoes = 0;

    for (let passo = 0; passo < maxPassos; passo++) {
      if (passo > 0 && p.continuar && !(await p.continuar().catch(() => true))) return { texto: '', acoes, recusou: false, interrompida: true };
      const resp = await this.claude.beta.messages.create({
        model: modelo,
        max_tokens: 16000,
        system: [{ type: 'text', text: system, cache_control: { type: 'ephemeral' } }],
        tools: ferramentas,
        messages,
        output_config: { effort: esforco },
        // Se o modelo principal recusar, a API tenta o modelo de reserva recomendado.
        betas: ['server-side-fallback-2026-07-01'],
        fallbacks: 'default',
      });

      if (resp.stop_reason === 'refusal') {
        return { texto: textoPassagem(p.equipe), acoes: [{ tipo: 'passar_para_humano', motivo: 'A IA recusou responder.' }], recusou: true };
      }

      if (resp.stop_reason === 'tool_use') {
        messages.push({ role: 'assistant', content: resp.content });
        const resultados: Anthropic.Beta.Messages.BetaToolResultBlockParam[] = [];
        for (const bloco of resp.content) {
          if (bloco.type !== 'tool_use') continue;
          const r = await executarFerramenta(bloco.name, completarNulos(bloco.name, bloco.input), {
            agenda: this.agenda,
            conversa: p.conversa,
            agora: p.agora,
            acoes,
            podeEscrever: escreve,
            tagsDisponiveis: p.tagsDisponiveis,
            ...(p.pix ? { pix: p.pix } : {}), /* pix-sinal */
            crm,
            aindaComIa: p.continuar,
            sessao,
            prazoAgendaMs: this.opcoes.prazoAgendaMs,
          });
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
      // Preço que não veio do sistema: devolve para a IA corrigir (uma vez); se insistir, a equipe assume.
      const correcao = texto ? conferirPrecos(texto, sessao, [base, produtos, PRECOS_DAS_REGRAS, catalogo], p.mensagens) : null;
      if (correcao) {
        if (correcoes++ === 0 && passo + 1 < maxPassos) {
          messages.push({ role: 'assistant', content: resp.content });
          messages.push({ role: 'user', content: [{ type: 'text', text: `[verificação automática da Sintonia, não é a cliente] ${correcao}` }] });
          continue;
        }
        return {
          texto: escreve ? textoPassagem(p.equipe) : '',
          acoes: [...acoes, ...(escreve ? [{ tipo: 'passar_para_humano' as const, motivo: 'A IA citou um valor que não está no sistema; a equipe confirma o preço.' }] : [])],
          recusou: false,
        };
      }
      if (escreve && crm) await fotoDoAnuncio(p.conversa.id, p.mensagens, crm, acoes as AcaoArquivo[]).catch(() => false); // dono 02/12: imagem da Transformação
      const comTabela = escreve && crm ? await tabelaSePerguntouPreco(p.mensagens, crm, acoes as AcaoArquivo[], jeito?.tabelas, texto).catch(() => false as const) : false; // dono 01/12
      return { texto: (comTabela === 'pergunta' ? semPrecoPorComprimento(texto) : texto) || textoPassagem(p.equipe), acoes, recusou: false };
    }

    return {
      texto: textoPassagem(p.equipe),
      acoes: [...acoes, { tipo: 'passar_para_humano', motivo: 'A IA não concluiu a resposta no limite de passos.' }],
      recusou: false,
    };
  }

  private montarMensagens(p: PedidoAgente, produtos: string | null, cliente?: string, nomeIa?: string): Anthropic.Beta.Messages.BetaMessageParam[] {
    const extra: string[] = [contextoDaConversa(p.conversa, p.agora, { nomeIa })];
    if (cliente) extra.push(cliente);
    if (p.equipe) extra.push(`<equipe>\n${p.equipe.texto}\n</equipe>`);
    if (produtos) extra.push(`<produtos_do_lead>${produtos}</produtos_do_lead>`);
    if (p.tipoAtivo) {
      extra.push(
        `<instrucao_da_loja>${INSTRUCAO_ATIVA[p.tipoAtivo]}</instrucao_da_loja>\nEsta instrução é da loja, não da cliente. Escreva a mensagem que será enviada à cliente.`,
      );
    }
    if (p.objetivo?.trim()) extra.push(instrucaoObjetivo(p.objetivo));
    if (p.modo === 'sugerir' && !p.simulacao) {
      extra.push('Você está em modo copiloto: escreva a resposta que a atendente vai revisar e enviar.');
    }
    return montarTurnos(p.mensagens, extra, p.percepcao);
  }
}

export { PREFIXO_NOTA_IA };

/* dono 01/12 ("perguntou valor, manda imediatamente isso"): a cliente perguntou preço e a resposta não levou a tabela:
   o sistema junta a imagem da tabela (categoria tabela, em imagem; a de "quem já é cliente" da configuração, se houver).
   Não repete se a mesma tabela já foi mandada nas últimas mensagens. */
type AcaoArquivo = { tipo: string; origem?: string; id?: string; nome?: string; legenda?: string | null };
const PERGUNTA_PRECO = /\b(valor(es)?|pre[cç]os?|quanto (custa|fica|é|e|sai|seria|ta|tá|está|esta)|qual (o|a) (valor|pre[cç]o|tabela)|tabela|or[cç]amento|investimento)\b/i;
export async function tabelaSePerguntouPreco(
  mensagens: Mensagem[],
  crm: { documentos(): Promise<Array<{ id: string; nome: string; categoria: string; mimetype?: string }>> },
  acoes: AcaoArquivo[],
  tabelas?: { clienteNova: string; jaCliente: string },
  resposta?: string,
): Promise<false | 'pergunta' | 'preco'> {
  let i = mensagens.length - 1;
  const dela: string[] = [];
  while (i >= 0 && mensagens[i]!.autor === 'cliente') dela.push(String(mensagens[i--]!.texto ?? ''));
  if (!dela.length) return false;
  /* dono 02/12 ("por que não mandou foto da tabela?"): também quando ela já chega citando um valor (anúncio) ou quando
     a resposta fala de preço; aí a resposta pode confirmar o valor que ela citou, e a tabela vai junto. */
  const pergunta = PERGUNTA_PRECO.test(dela.join(' '));
  const falaPreco = /R\$\s*\d/.test(dela.join(' ')) || (resposta ? /R\$\s*\d/.test(resposta) : false);
  if (!pergunta && !falaPreco) return false;
  const tipo = pergunta ? 'pergunta' : 'preco';
  if (acoes.some((a) => a.tipo === 'enviar_arquivo')) return tipo;
  const docs = (await crm.documentos()).filter((d) => /^image\//.test(d.mimetype ?? ''));
  const d = (tabelas?.jaCliente && acharTabela(docs, tabelas.jaCliente)) || docs.find((x) => x.categoria === 'tabela');
  if (!d) return false;
  // dono 02/12 ("não mandou a tabela por quê?"): se ela PEDE a tabela, vai de novo, mesmo que já tenha ido antes.
  const pediuTabela = /\btabela\b/i.test(dela.join(' '));
  const recentes = mensagens.slice(-30).filter((m) => m.autor !== 'cliente' && m.anexo);
  if (!pediuTabela && recentes.some((m) => (m.anexo?.nomeArquivo ?? '').includes(d.nome) || (m.texto ?? '').includes(d.nome))) return tipo;
  acoes.push({ tipo: 'enviar_arquivo', origem: 'documento', id: d.id, nome: d.nome, legenda: null });
  return tipo;
}

/**
 * dono 02/12 ("foto para enviar para leads de transformação quando chegar do anúncio"): quem chegou pelo anúncio da
 * Transformação recebe a imagem "Transformação Completa (anúncio)" (Empresa › Documentos), uma vez por conversa.
 */
export async function fotoDoAnuncio(
  conversaId: string,
  mensagens: Mensagem[],
  crm: { documentos(): Promise<Array<{ id: string; nome: string; categoria: string; mimetype?: string }>>; anuncio?(id: string): Promise<{ titulo: string | null; texto: string | null } | null> },
  acoes: AcaoArquivo[],
): Promise<boolean> {
  if (!crm.anuncio || acoes.some((a) => a.tipo === 'enviar_arquivo')) return false;
  const an = await crm.anuncio(conversaId).catch(() => null);
  const deTransformacao = /transforma[cç][aã]o/i.test(`${an?.titulo ?? ''} ${an?.texto ?? ''}`);
  if (!deTransformacao) return false;
  const docs = (await crm.documentos()).filter((d) => /^image\//.test(d.mimetype ?? ''));
  const d = docs.find((x) => /transforma[cç][aã]o/i.test(x.nome) && x.categoria !== 'tabela');
  if (!d) return false;
  if (mensagens.some((m) => m.autor !== 'cliente' && m.anexo && ((m.anexo.nomeArquivo ?? '').includes(d.nome) || (m.texto ?? '').includes(d.nome)))) return false;
  acoes.push({ tipo: 'enviar_arquivo', origem: 'documento', id: d.id, nome: d.nome, legenda: null });
  return true;
}

/** dono 01/12 ("o valor não depende disso; a gente trabalha com valores fixos"): se a IA ainda respondeu preço com
 *  "depende do comprimento" / "bate no ombro?", a resposta vira a frase da tabela fixa (a imagem vai junto). */
const PRECO_POR_COMPRIMENTO = /depende d[oa] (comprimento|tamanho|volume|tipo)|comprimento do (seu )?cabelo|bate no ombro|meio das costas|na cintura\?/i;
export const FRASE_TABELA_FIXA = 'A progressiva é a partir de R$ 199,90. Segue nossa tabela do Liso Infinito 😊'; // dono 02/12: "a partir de", como no corte
/** dono 02/12 ("não precisa enviar texto explicando valores, apenas segue a tabela fixa"): quando a tabela vai junto,
 *  a mensagem que lista valores (dois ou mais preços, ou preço de Essencial/Ultra Liss/Transformação) vira só a frase
 *  "a partir de"; as outras mensagens da resposta (apresentação, pergunta da unidade) ficam. */
const PROCEDIMENTO_DA_TABELA = /essencial|ultra ?liss|transforma[cç][aã]o|espelhad|liso infinito/i;
export function semPrecoPorComprimento(texto: string): string {
  if (PRECO_POR_COMPRIMENTO.test(texto)) return FRASE_TABELA_FIXA;
  const partes = texto.split(/\n\s*---\s*\n/);
  let trocou = false;
  const novas = partes.map((m) => {
    const precos = new Set(precosDoTexto(m));
    const lista = precos.size >= 2 || (precos.size >= 1 && PROCEDIMENTO_DA_TABELA.test(m) && !m.includes(FRASE_TABELA_FIXA.slice(0, 40)));
    if (!lista) return m;
    if (trocou) return '';
    trocou = true;
    return FRASE_TABELA_FIXA;
  }).filter((m) => m.trim());
  return trocou ? novas.join('\n---\n') : texto;
}
