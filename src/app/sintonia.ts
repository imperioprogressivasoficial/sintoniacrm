import { FORA_DA_JANELA_SOCIAL, TIPOS_COM_JANELA_24H } from '../channels/meta-social.js';
import { randomUUID } from 'node:crypto';
import { ehContatoEquipe, type Anexo, type Conversa, type Etapa, type ModoAtendimento, type UnidadeId } from '../domain.js';
import type { AlvoMensagem, AnexoRecebido, CanalWhatsApp, EnvioResultado, MensagemRecebida, MidiaEnvio, ModeloAprovado, ModeloEnvio, StatusRecebido } from '../channels/tipos.js';
import { FORA_DA_JANELA, textoDoModelo } from '../channels/meta.js';
import { ehSobDemanda, HISTORICO_MIDIA, LIMITE_MIDIA, textoDoAnexo } from '../midia.js';
import { VALIDADE_DIGITANDO_MS, type Evento, type Repositorio, type Tarefa } from '../store/repositorio.js';
import { bloqueioPorDigitacao, viraDonaAoResponder, type Quem } from '../auth/acesso.js';
import type { PedidoAgente, RespostaAgente } from '../ai/agente.js';
import type { AcaoAgente } from '../ai/ferramentas.js';
import { decidirQuemResponde, equipeAtuou, REGRAS_PADRAO, type RegrasAtendimento } from '../engine/atendimento.js';
import { proximaEtapa, REGRAS_MOTOR_PADRAO, type EventoFunil, type RegrasMotor } from '../engine/etapas.js';
import { followupsSemAgendamento, lembretesDoAgendamento } from '../engine/followups.js';
import { existeUnidade, idsUnidades, NOME_SEM_UNIDADE, nomeUnidade, SEM_UNIDADE, temUnidade, unidadeDe } from '../unidades.js';
import { bahia, DIA, partesBahia } from '../util/tempo.js';
import { resumir, textoRelatorio } from './relatorio.js';
import { TravaMemoria, type Trava } from '../fila/trava.js';
/* ia-completa */
import { textoPassagem } from '../ai/agente.js';
import type { AplicadorCrmIa, ServicosCrmIa } from '../ai/crm-ia.js';
import { tabelaDoAgendamento, type TabelasAgendamento } from '../ai/ferramentas-crm.js';
import { LIMITE_MENSAGEM, partirParaWhatsApp, semSeparador, separarMensagens, type GuardaCusto } from '../ai/guarda.js';
import { JEITO_PADRAO, pausaDigitandoDo, pedeReset, sanitizadorDeEmojis, sanitizadorDoJeito, type JeitoAtender } from '../ai/jeito-atender.js';
import { PREFIXO_NOTA_IA, type Percepcao } from '../ai/prompt.js';
import { dataISO, horaHHmm } from '../util/tempo.js';
import { nomeDoWhatsapp, nomeOuTelefone, nomeParaTrocar } from '../contatos/nome.js';
import type { ModeloResolvido } from '../api-oficial/api-oficial.js'; /* api-oficial */
import type { ValoresVariaveis } from '../api-oficial/tipos.js'; /* api-oficial */
/* conversa-unica: a mesma cliente numa conversa só, por qualquer chip, Instagram ou Messenger */
import { PREFIXO_INSTANCIA } from '../channels/evolution-admin.js';
import { CONFIG_PADRAO, ehEnderecoSocial, enderecoNoCanal, registrarCanal, telefonesNoTexto, ultimaClienteNoCanal, type ConfigConversaUnica } from '../conversa-unica/canais.js';

/** conversa-unica: começo da linha do sistema "A cliente passou a falar pelo…" (a tela desenha com o ícone do canal). */
export const PREFIXO_TROCA_CANAL = 'A cliente passou a falar p';

/**
 * api-oficial: o envio automático diz qual mensagem é (finalidade) e os valores conhecidos. Fora da janela de 24 h,
 * num número oficial, sai o modelo aprovado ligado a ela; sem modelo, nada sai (erro "requer_modelo" com o motivo).
 */
export interface OpcoesEnvioAutomatico {
  finalidade?: string;
  valores?: ValoresVariaveis;
  /** pergunta-bonita: texto escrito pela IA: o separador "---" vira mensagens separadas (como na resposta normal). */
  daIa?: boolean;
  /** pix-sinal: id da mensagem gravada (envio de uma parte só), para ligar o cartão do Pix à mensagem. */
  mensagemId?: string;
  /** parar-envios: resposta a algo que a cliente acabou de fazer (Pix da IA, "1"/"2", agendamento online): sai mesmo com os envios automáticos parados. */
  resposta?: boolean;
}

/** api-oficial: modelos para os envios automáticos e o registro dos envios pelos números oficiais (custo). */
export interface ModelosOficiaisSintonia {
  resolver(p: { finalidade: string; unidade: string; valores: ValoresVariaveis }): Promise<ModeloResolvido>;
  registrarEnvio(p: { canalId: string; unidade: string; modelo?: { nome: string; idioma?: string; categoria?: string }; dentroJanela: boolean; em?: Date }): Promise<void>;
}

/** api-oficial: erro de "fora da janela e sem modelo aprovado". */
export const erroRequerModelo = (motivo: string) =>
  Object.assign(new Error(`Fora da janela de 24 h no WhatsApp oficial: requer modelo aprovado (${motivo}).`), { statusCode: 422, codigo: 'requer_modelo' });

/** Número de WhatsApp conectado: por qual canal e de qual unidade. */
export interface NumeroConectado {
  canalId: string;
  /** Unidade do número. unidade-cliente: só decide a unidade da conversa quando o número está amarrado. */
  unidade: UnidadeId;
  canal: CanalWhatsApp;
  /**
   * unidade-cliente (dono 29/11): o chip não é de uma unidade. false = conversa nova nasce SEM unidade e segue a
   * cliente (ela escolhe, agenda ou a equipe troca). true/ausente = amarrado: nasce na unidade do número, como antes
   * (número de teste, redes sociais e a configuração antiga do ambiente continuam assim).
   */
  amarrado?: boolean;
  /**
   * nao-trazer-grupos (dono 23/11): true = as mensagens dos grupos do WhatsApp deste número são ignoradas (nenhuma
   * conversa de grupo é criada nem atualizada). Ausente/false = os grupos chegam, como antes.
   */
  semGrupos?: boolean;
}

/** unidade-cliente: por que a conversa mudou de unidade. */
export type MotivoUnidade = 'cliente_escolheu' | 'agendamento' | 'equipe';
/** unidade-cliente: o que aconteceu ao pôr a conversa numa unidade. */
export type ResultadoUnidade = 'mudou' | 'igual' | 'amarrado' | 'conflito' | 'invalida';

/** unidade-cliente: a conversa nova deste número nasce em qual unidade ('' = sem unidade). */
export function unidadeDeEntrada(n: Pick<NumeroConectado, 'unidade' | 'amarrado'>, empresaId?: string): UnidadeId {
  if (n.amarrado !== false) return n.unidade;
  // Empresa com uma unidade só: não há o que escolher (a conversa já nasce nela).
  const ativas = idsUnidades(empresaId);
  return ativas.length === 1 ? ativas[0]! : SEM_UNIDADE;
}

export interface DependenciasSintonia {
  empresaId: string;
  repo: Repositorio;
  numeros: NumeroConectado[];
  agente: { executar(p: PedidoAgente): Promise<RespostaAgente> };
  agora?: () => Date;
  regras?: RegrasAtendimento;
  /** Trava por conversa. Com vários processos, use a do Postgres. */
  trava?: Trava;
  /**
   * Configuração da IA da empresa (gravada no banco), lida a cada decisão: mudou na tela, vale na hora.
   * Sobrepõe `regras`; `modoPadrao` é o modo em que a conversa nova nasce.
   */
  configIa?: () => Promise<Partial<RegrasAtendimento> & { modoPadrao?: ModoAtendimento }>;
  /** Assinatura das respostas da IA para a cliente (Agente de IA › Assinatura). Sem: sem assinatura. */
  assinaturaIa?: () => Promise<{ ligada: boolean; texto: string; posicao: 'inicio' | 'fim' }>;
  /** A IA marcando tags existentes (vazio/ausente = não marca). */
  tagsIa?: {
    nomes(): Promise<string[]>;
    aplicar(c: Conversa, nome: string): Promise<{ id: string; nome: string } | undefined>;
  };
  /** Avisa a equipe (ex.: WhatsApp da gerente) quando a IA passa uma conversa adiante. */
  avisarEquipe?: (texto: string, conversa: Conversa) => Promise<void>;
  /** dono 02/12: a Serena agendou → aviso no grupo "Avaliação e agenda" para a equipe conferir. */
  aoAgendarPelaIa?: (conversa: Conversa, agendamento: import('../domain.js').Agendamento, paraOutraPessoa: boolean) => Promise<void>;
  /** Baixador de mídias: avisado quando chega foto/áudio/vídeo/documento para baixar (sem esperar o relógio). */
  midias?: { avisar(): void };
  /**
   * midia-sob-demanda (dono 01/12: "para não sobrecarregar o servidor, tira o download automático de imagens e vídeos"):
   * true = foto e vídeo recebidos da cliente não baixam sozinhos; ficam com a miniatura e o botão "Baixar" na conversa.
   * Lido a cada mensagem (Conexões › Fotos e vídeos). Ausente = baixa tudo sozinho, como antes (testes).
   */
  midiaSobDemanda?: () => boolean;
  log?: (msg: string, extra?: unknown) => void;
  /** api-oficial: modelos aprovados fora da janela de 24 h e custo dos números oficiais (src/api-oficial). */
  modelosOficiais?: ModelosOficiaisSintonia;
  /** parar-envios: botão "Parar todos os envios automáticos" (Transmissões). true = nada automático começa conversa com cliente. */
  enviosParados?: () => boolean;
  /** A cliente pediu para sair: modelo de MARKETING não vai para ela (utilidade, como confirmação de horário, continua). */
  descadastrado?: (telefone: string) => Promise<boolean>;
  /** chips gerais: chip por QR Code que saiu do aparelho (só outro QR Code resolve): as conversas dele vão para o oficial. */
  chipForaDoAr?: (canalId: string) => boolean;
  /**
   * conversa-unica: configuração (Mais › Conversa única) e como descrever o canal na linha "A cliente passou a falar
   * pelo número (71) 9…" / "pelo Instagram @fulana". Ausente = cada unidade com a sua conversa (como antes), sem linha.
   */
  conversaUnica?: {
    config(): Promise<ConfigConversaUnica>;
    descreverCanal?(p: { canalId: string; tipo: CanalWhatsApp['tipo']; endereco: string; unidade: string }): Promise<string | undefined>;
  };
  /**
   * Rastreamento de leads (src/rastreio): tira o "(ref: ...)" do texto guardado e grava a origem
   * (anúncio de clique para WhatsApp, link rastreado). Ausente = nada muda. Falha nunca derruba o atendimento.
   */
  rastreio?: {
    textoParaGuardar(msg: MensagemRecebida): string;
    aoMensagem(c: Conversa, msg: MensagemRecebida): Promise<unknown>;
  };
  /** Funis e automações (src/funis, src/automacoes). Ausente = nada muda no atendimento. */
  ganchos?: GanchosSintonia;
  /**
   * "IA atende primeiro" (src/agentes-ia): modo em que a conversa nova nasce, por unidade e horário.
   * undefined = vale o modo padrão da empresa (comportamento de sempre).
   */
  modoInicial?: (c: Conversa, agora: Date) => Promise<ModoAtendimento | undefined>;
  /**
   * Follow-up configurável (src/followup): quando a cadência "Não respondeu" ou a confirmação de agenda estão ligadas,
   * os follow-ups fixos (1h/1d/3d) e os lembretes fixos (véspera/2h) do motor saem. Ausente = tudo como sempre.
   */
  motor?: (c: Conversa) => Promise<{ followups: boolean; lembretes: boolean }>;
  /** funil-atendimento: regras automáticas do funil ligadas (Pipeline › Regras automáticas). Sem isto: todas ligadas. */
  regrasFunil?: () => Promise<RegrasMotor>;
  /**
   * robustez: há IA para esta conversa agora (chave geral em Conexões ou chave própria do agente dela)?
   * Sem IA: a conversa nova nasce em "Minha resposta" (equipe), a IA não é chamada e nada fica reagendado para sempre.
   * Ausente = sempre há (comportamento antigo, testes).
   */
  iaDisponivel?: (c: Conversa) => Promise<boolean>;
  /**
   * serena-chave: a mensagem da cliente chegou durante a última pausa da Serena e já tem mais de 30 min: a IA não
   * responde mais (fica com a equipe, sem responder alguém horas depois). Ausente = nunca.
   */
  respostaVencida?: (c: Conversa, agora: Date) => boolean;
  /**
   * robustez: fila própria da IA. Com ela, `receber` só grava e mostra a mensagem (rápido) e pede para a IA pensar
   * por trás (src/app/fila-ia.ts). Ausente = pensa na hora, dentro de `receber` (comportamento antigo, testes).
   */
  filaIa?: { pedir(conversaId: string): void; executar?(conversaId: string): Promise<void> };
  /**
   * ia-completa: a cliente costuma mandar várias mensagens seguidas ("oi" / "tudo bem?" / "quanto é a progressiva?").
   * A IA espera este silêncio (ms) depois da última antes de responder, e responde tudo de uma vez (no máximo
   * JUNTAR_MAX_MS de espera). Ausente/0 = responde na hora (comportamento antigo, testes).
   */
  juntarMs?: number;
  /** dono 28/11: voz grátis (Kokoro): quando a cliente manda áudio, a IA responde em áudio (src/ai/voz.ts). */
  voz?: import('../ai/voz.js').Voz;
  /** dono 28/11: ids das mensagens apagadas para todos (a IA não lê o que a equipe apagou). */
  apagadasParaTodos?: (conversaId: string) => Promise<Set<string>>;
  /** Como esperar (testes trocam por um relógio falso). */
  esperar?: (ms: number) => Promise<void>;
  /**
   * serena-regras (item 8): pausa com "digitando…" antes de cada mensagem depois da primeira, proporcional ao tamanho
   * (ms). Ausente = as partes saem uma atrás da outra, sem pausa (comportamento antigo, testes).
   */
  pausaEntrePartes?: (texto: string) => number;
  /** dono 01/12: nome da IA para o "Serena está digitando…" (assinatura da empresa). */
  nomeIa?: () => Promise<string>;
  /**
   * dono 01/12 (risco de banimento no QR Code): na conexão pelo QR Code (Evolution), a resposta da IA parece de gente:
   * uma pausa de "leitura" antes de começar a digitar e o tempo de "digitando…" com uma variação (nunca o mesmo número).
   * Ausente = como antes (testes). Valores em ms / fator.
   */
  humanizarQr?: { leituraMs: () => number; variacao: () => number };
  /** ia-completa: transcreve os áudios e pega as fotos da cliente antes de a IA pensar. */
  percepcao?: { preparar(c: Conversa, mensagens: import('../domain.js').Mensagem[], agora: Date): Promise<{ percepcao: Percepcao; esperar: boolean }> };
  /** ia-completa: o que a IA mexe no CRM (pipeline, produto do lead, tarefa da equipe, arquivo para a cliente). */
  crmIa?: AplicadorCrmIa & Partial<Pick<ServicosCrmIa, 'documentos'>>;
  /** tabela-fim: nomes das tabelas que vão depois da confirmação do agendamento (config da IA da empresa). */
  tabelasAgendamento?: () => Promise<TabelasAgendamento>;
  /**
   * pix-sinal: a IA cobrando o sinal por Pix (src/pix). `disponivel` = a empresa deixou e a unidade tem chave;
   * `cobrar` manda o texto e o código (já sob a trava da conversa) pelos envios automáticos abaixo.
   */
  pixIa?: {
    disponivel(c: Conversa): Promise<{ valores: number[] } | null>;
    cobrar(c: Conversa, a: { valor: number; descricao: string }, envio: { texto(texto: string, mensagemId: string): Promise<void>; imagem(png: Buffer, legenda: string): Promise<string> }): Promise<void>;
  };
  /** ia-completa: limite de uso da IA por conversa por dia. */
  guardaCusto?: GuardaCusto;
  /** ia-completa: quem da equipe está disponível agora (vai para a IA em cada resposta). */
  equipeAgora?: (c: Conversa) => Promise<{ texto: string; disponiveis: number; responsavelDisponivel: boolean | null } | undefined>;
  /**
   * serena-config: Jeito de atender da empresa (emojis permitidos e quantas mensagens no máximo). Lido a cada resposta.
   * Ausente = o padrão (✅ e 💜, até 3 mensagens).
   */
  jeitoAtender?: () => Promise<JeitoAtender>;
  /** disputa: puxar o lead (IA × equipe), trava da IA até agendar e placar (src/disputa/disputa.ts). */
  disputa?: DisputaSintonia;
}

/** disputa: o que a Sintonia pergunta à disputa (src/disputa/disputa.ts implementa). */
export interface DisputaSintonia {
  aoMensagemCliente(c: Conversa, info: { nova: boolean; antes: number }, agora: Date): Promise<void>;
  vezDaIa(c: Conversa, decisao: import('../engine/atendimento.js').Decisao, agora: Date): Promise<'seguir' | 'parar' | 'ia_puxa' | { esperarAte: Date }>;
  iaPuxar(c: Conversa, agora: Date): Promise<boolean>;
  travada(c: Conversa, agora?: Date): Promise<boolean>;
  semPausa(c: Conversa, agora?: Date): Promise<boolean>;
  interrompeuPeloCelular(c: Conversa, porNome: string): Promise<void>;
  erroTrava(): Error;
}

/** ia-completa: espera máxima para juntar mensagens seguidas ou esperar uma mídia baixar. */
export const JUNTAR_MAX_MS = 25_000;
/** ia-completa: lembretes do agendamento (cancelados quando a IA remarca ou cancela). */
const LEMBRETES: Tarefa['tipo'][] = ['lembrete_vespera', 'lembrete_2h'];
/** ia-completa: ações que já aconteceram fora da Sintonia (na agenda) e precisam entrar no CRM de qualquer jeito. */
const FATOS: AcaoAgente['tipo'][] = ['agendou', 'remarcou', 'cancelou'];
const diaHora = (d: Date) => `${dataISO(d).split('-').reverse().slice(0, 2).join('/')} às ${horaHHmm(d)}`;

/** robustez: pausa da IA depois de a chave ser recusada (401). Trocar a chave em Conexões vale depois da pausa. */
export const PAUSA_IA_RECUSADA_MS = 15 * 60_000;
/** robustez: falhas seguidas da IA numa conversa antes de desistir (a conversa fica para a equipe). */
export const MAX_FALHAS_IA = 5;
/** Espera antes de a IA tentar de novo: 2, 4, 8, 16 e 30 min (teto). */
export const esperaFalhaIa = (falhas: number) => Math.min(2 * 60_000 * 2 ** Math.max(0, falhas - 1), 30 * 60_000);

/**
 * Ganchos para os funis por tags e as automações. São chamados SOB a trava da conversa (a conversa
 * pode ainda não estar gravada): quem implementa não pode esperar pela trava dela, só registrar e
 * agendar o trabalho para depois. Uma falha aqui é registrada e nunca derruba o atendimento.
 */
export interface GanchosSintonia {
  /** O motor ou a IA mudou `conversa.etapa` (a tag do funil do sistema acompanha). */
  etapaMudou?(c: Conversa, de: Etapa, para: Etapa, por: 'IA' | 'Sintonia', extra?: { unidade?: string }): Promise<void>;
  /** Mensagem nova da cliente (já gravada). `primeira` = a primeira mensagem dela nesta conversa. */
  mensagemCliente?(c: Conversa, m: { texto: string; idExterno: string; primeira: boolean }): Promise<void>;
  /** Alguém da equipe respondeu (pelo CRM ou pelo celular da loja). */
  equipeRespondeu?(c: Conversa): Promise<void>;
  /**
   * agendamento-padrao: mensagem NOVA da equipe para a cliente (pelo CRM ou pelo celular da loja), já gravada e SOB a
   * trava da conversa (não pede a trava de novo). O histórico importado não passa aqui. Chamado depois do evento
   * "equipe_respondeu" e do gancho equipeRespondeu (o que eles param já parou; o que nasce aqui fica).
   */
  /**
   * confirmacao-presenca: a mensagem da equipe é uma das padrões que movem o funil sozinhas (o gancho mensagemEquipe vai
   * mover)? Então o "loja respondeu" não move antes. Só consulta (nada muda). SOB a trava.
   */
  mensagemPadraoEquipe?(c: Conversa, m: { texto: string; em: Date }): Promise<boolean>;
  mensagemEquipe?(c: Conversa, m: { texto: string; em: Date; atendente?: string; atendenteId?: string }): Promise<void>;
  /** etapa-entrada: a loja respondeu (equipe ou a própria IA; mensagens de automação não contam). Tira da "Entrada de leads". */
  lojaRespondeu?(c: Conversa, por: 'equipe' | 'ia'): Promise<void>;
  /** Objetivo do "fluxo de IA" em vigor para a conversa: vai como instrução extra para a IA. */
  objetivoIa?(c: Conversa): Promise<string | undefined>;
  /** Um bot (src/bot) está conduzindo a conversa: a IA não responde nem sugere (o bot responde primeiro). */
  botNoControle?(c: Conversa): Promise<boolean>;
}

const FOLLOWUPS: Tarefa['tipo'][] = ['followup_1h', 'followup_1d', 'followup_3d'];

/** aud-ia: quem mandou uma mensagem cujo envio ficou sem confirmação (é como o eco dela é gravado). */
interface EcoEsperado {
  autor: 'ia' | 'equipe';
  autorNome?: string;
  /** Hora com que a mensagem entra na conversa (mantém a ordem das partes). */
  em?: Date;
}
interface EnvioIncerto extends EcoEsperado {
  conversaId: string;
  texto: string;
  /** Quando o envio começou e até quando o eco é esperado (relógio da Sintonia, ms). */
  desde: number;
  ate: number;
}
/** aud-ia: o eco do WhatsApp traz a hora em segundos (cortados) e os relógios podem diferir um pouco. */
const FOLGA_ECO_MS = 5_000;
/** aud-ia: quanto tempo o eco de um envio sem confirmação é esperado antes do aviso na conversa. */
export const ESPERA_ECO_INCERTO_MS = 5 * 60_000;
export const AVISO_ENVIO_INCERTO = 'Não sabemos se esta mensagem chegou: confira no WhatsApp.';
/** aud-ia: texto comparável entre o que enviamos e o eco (espaços, quebras e caracteres invisíveis não contam). */
export const textoDoEco = (t: string) => t.normalize('NFC').replace(/[\u200B-\u200D\u2060\uFEFF]/g, '').replace(/\s+/g, ' ').trim();

/**
 * Quando a Sintonia "viu" a mensagem da cliente: o mais tarde entre a hora do WhatsApp e agora.
 * Se a cliente manda duas mensagens seguidas, a resposta à primeira pode sair depois da hora
 * da segunda; contando pela hora em que a segunda foi vista, ela não fica sem resposta.
 */
const vistaEm = (enviadaEm: Date, agora: Date, c: Conversa) =>
  // Uma mensagem nova é sempre posterior a tudo o que a loja já disse: a resposta anterior não a viu.
  new Date(
    Math.max(
      enviadaEm.getTime(),
      agora.getTime(),
      (c.ultimaMensagemIa?.getTime() ?? 0) + 1,
      (c.ultimaMensagemEquipe?.getTime() ?? 0) + 1,
      // ia-completa: duas mensagens da cliente no mesmo milissegundo ainda contam como "chegou mensagem nova".
      (c.ultimaMensagemCliente?.getTime() ?? 0) + 1,
    ),
  );

/**
 * Orquestra tudo: recebe mensagens, decide quem responde, chama a IA, envia,
 * move o funil e programa lembretes e follow-ups.
 */
/** contato-equipe: nada automático sai para quem é da equipe (IA, follow-up, bot, automação, transmissão, pesquisa, lembrete). */
export class ErroContatoEquipe extends Error {
  readonly codigo = 'contato_equipe';
  readonly statusCode = 409;
  constructor() {
    super('Esta conversa é de alguém da equipe: mensagens automáticas não vão para ela.');
  }
}
function semAutomaticoNaEquipe(c: Conversa): void {
  if (ehContatoEquipe(c)) throw new ErroContatoEquipe();
}

/** parar-envios: a gestão parou todos os envios automáticos. */
export class ErroEnviosParados extends Error {
  readonly codigo = 'envios_parados';
  readonly statusCode = 409;
  constructor() {
    super('Os envios automáticos estão parados (Transmissões › Parar todos os envios automáticos).');
  }
}

export class Sintonia {
  private readonly trava: Trava;
  /** Envios em andamento: a Evolution pode avisar do nosso próprio envio antes de ele retornar o id. */
  private readonly enviando = new Map<string, number>();
  /**
   * aud-ia: eco que chegou com o envio ainda em andamento. Se o envio terminar em "tempo esgotado", o eco já provou
   * que a mensagem saiu: vale como enviada (com o id do eco), sem aviso e sem duplicar.
   */
  private readonly ecoEmVoo = new Map<string, { idExterno: string; vistoEm: number }>();
  /**
   * Envios sem confirmação (tempo esgotado). aud-ia: se o eco chegar, ele é gravado como mensagem de quem mandou
   * (a IA continua ligada: não é "a equipe respondeu pelo celular"); se não chegar, fica um aviso na conversa.
   * Nunca são reenviados sozinhos (podem ter saído).
   */
  private readonly incertos = new Map<string, EnvioIncerto>();
  private readonly agora: () => Date;
  private readonly regras: RegrasAtendimento;
  private readonly log: (msg: string, extra?: unknown) => void;
  /** robustez: falhas seguidas da IA por conversa (zera quando dá certo). */
  private readonly falhasIa = new Map<string, number>();
  /** robustez: até quando a IA fica pausada depois de recusar a chave (401 / sem chave). */
  private iaRecusadaAte = 0;
  /** robustez: dentro deste processo, a mesma conversa é pensada pela IA uma vez por vez (fora da trava do banco). */
  private readonly vezDaIa = new TravaMemoria();
  /**
   * ia-completa: resposta pronta que não saiu (WhatsApp desconectado na hora de enviar). As ações já foram aplicadas;
   * na próxima tentativa só o texto é reenviado (a IA não pensa de novo nem agenda duas vezes).
   */
  private readonly naoEnviadas = new Map<string, { partes: string[]; marco: number | undefined; criadaEm: number }>();
  private readonly esperar: (ms: number) => Promise<void>;

  constructor(private readonly d: DependenciasSintonia) {
    this.esperar = d.esperar ?? ((ms) => new Promise((r) => setTimeout(r, ms)));
    this.agora = d.agora ?? (() => new Date());
    this.regras = d.regras ?? REGRAS_PADRAO;
    this.log = d.log ?? (() => {});
    this.trava = d.trava ?? new TravaMemoria();
  }

  /**
   * Quem mandou pelo WhatsApp do celular (fora da Sintonia: o WhatsApp não diz quem digitou). Dono 21/11: nunca
   * "celular da loja", sempre o nome de uma pessoa: a dona da conversa; senão, quem da equipe respondeu por último
   * pela Sintonia nas últimas 12 h; senão "Equipe".
   */
  private async quemPeloCelular(_c: Conversa, dispositivo?: string): Promise<string> {
    // dono 29/11: o WhatsApp não diz quem digitou no celular: "Usuário desconhecido", com o aparelho quando a Evolution informa.
    return nomePeloCelular(dispositivo);
  }

  // ---------- entrada pelo WhatsApp ----------

  async receber(msg: MensagemRecebida): Promise<void> {
    const numero = this.d.numeros.find((n) => n.canalId === msg.canalId);
    if (!numero) {
      this.log('Mensagem de número não cadastrado', msg.canalId);
      return;
    }
    // A própria Sintonia enviou: a Evolution devolve como fromMe. Ignorar.
    let nomeDoEco: string | undefined;
    if (msg.deMim) {
      if (await this.d.repo.foiEnviadoPorNos(msg.idExterno)) return;
      const chave = this.chaveEnvio(msg.canalId, msg.telefone, msg.texto);
      const incerto = this.incertoDoEco(chave, msg);
      if (incerto) {
        // aud-ia: envio que deu "tempo esgotado" mas saiu: entra na conversa como de quem mandou (uma vez só).
        this.incertos.delete(chave);
        this.enviando.delete(chave);
        if (incerto.autor === 'ia') return void (await this.gravarEcoDaIa(incerto, msg));
        nomeDoEco = incerto.autorNome; // a atendente mandou pela Sintonia: segue como resposta dela
      } else if (this.enviando.has(chave)) {
        // Eco antes de o envio retornar: é o nosso. Fica anotado caso o envio termine em "tempo esgotado".
        this.enviando.delete(chave);
        this.ecoEmVoo.set(chave, { idExterno: msg.idExterno, vistoEm: Date.now() });
        return;
      }
    }

    const config = await this.configAgora();
    const unica = await this.configUnica();
    const criada = await this.conversaDaMensagem(numero, msg, unica, {
      // contato-nome: nome do perfil do WhatsApp limpo (sem invisíveis, até 60 letras); número, pontos ou emojis sozinhos não contam.
      nome: msg.deMim ? undefined : nomeDoWhatsapp(msg.nome),
    });
    // conversa-unica: a cliente escreveu por outro número/canal: a linha "A cliente passou a falar pelo…" (texto pronto
    // antes da trava, porque descrever o canal pode consultar a Meta).
    // contato-equipe: a pessoa da equipe escreveu por outro número/unidade e nasceu outra conversa: ela também vai para a Equipe.
    if (criada.nova) await this.seguirNaEquipe(criada.conversa).catch((e) => this.log('Falha ao conferir contato da equipe', String(e)));
    const textoTroca = !msg.deMim && !criada.nova && unica?.avisarTroca && criada.conversa.canalId !== numero.canalId
      ? await this.textoTrocaCanal(numero, msg.telefone, criada.conversa)
      : undefined;

    // Toda alteração na conversa acontece sob a trava dela, lendo a versão mais nova:
    // dois processos nunca gravam um por cima do outro.
    let baixar = false;
    const pensar = await this.mutar(criada.conversa.id, async (conversa) => {
      const agora = this.agora();
      // Conversa nova nasce no modo padrão da empresa (configuração da IA).
      if (criada.nova) {
        const inicial = this.d.modoInicial ? await this.d.modoInicial(conversa, agora).catch(() => undefined) : undefined;
        if (inicial) conversa.modo = inicial;
        else if (config.modoPadrao) conversa.modo = config.modoPadrao;
        // robustez: sem chave da IA, nasce com a equipe ("Minha resposta"), não em Sugestões/IA esperando uma IA que não existe.
        if (conversa.modo !== 'humano' && !(await this.temIa(conversa))) conversa.modo = 'humano';
      }
      // A mensagem (com os dados da mídia) é gravada primeiro; o arquivo é baixado depois, fora daqui.
      const mensagemId = randomUUID();
      // midia-sob-demanda: foto/vídeo da cliente espera o "Baixar"; o que a loja mandou do celular continua aparecendo sozinho.
      const anexo = msg.anexo ? anexoInicial(msg.anexo, numero.canal, !msg.deMim && this.sobDemanda()) : undefined;
      const gravou = await this.d.repo.adicionarMensagem({
        id: mensagemId,
        conversaId: conversa.id,
        autor: msg.deMim ? 'equipe' : 'cliente',
        autorNome: msg.deMim ? nomeDoEco || (await this.quemPeloCelular(conversa, msg.dispositivo ?? msg.rede)) : undefined,
        texto: this.d.rastreio ? this.d.rastreio.textoParaGuardar(msg) : msg.texto,
        em: msg.em,
        idExterno: msg.idExterno,
        canalId: numero.canalId, /* conversa-unica: selinho do canal */
        ...(criada.ponte ? { origemConversa: criada.ponte } : {}),
        ...(anexo ? { anexo } : {}),
        ...(msg.anexo?.ref ? { refMidia: msg.anexo.ref } : {}),
      });
      if (gravou && msg.anexo && anexo) baixar = await this.guardarAnexoRecebido(mensagemId, msg.anexo, anexo);

      // contato-equipe: conversa de alguém da equipe (aba Equipe): só guarda a mensagem e as datas. Nada de IA, funil,
      // follow-up, disputa, rastreio, avisos, eventos (relatórios) ou automações; e ela continua na Equipe.
      if (ehContatoEquipe(conversa)) {
        if (!gravou) return false;
        if (msg.deMim) conversa.ultimaMensagemEquipe = msg.em;
        else if (!conversa.ultimaMensagemCliente || msg.em.getTime() >= conversa.ultimaMensagemCliente.getTime()) {
          conversa.ultimaMensagemCliente = vistaEm(msg.em, agora, conversa);
          conversa.canais = registrarCanal(conversa, numero.canalId, msg.telefone, msg.em, criada.ponte);
          conversa.responderPor = undefined;
          conversa.canalId = numero.canalId; // responde pelo número que ela usou por último
        }
        conversa.atualizadaEm = agora;
        await this.d.repo.salvarConversa(conversa);
        return false;
      }

      if (msg.deMim) {
        if (!gravou) return false;
        // disputa: com a IA travada, responder pelo celular conta como "interrompeu a IA".
        if (this.d.disputa && (await this.d.disputa.travada(conversa, agora).catch(() => false))) {
          const nome = nomeDoEco || (await this.quemPeloCelular(conversa, msg.dispositivo ?? msg.rede));
          await this.gancho('disputa', () => this.d.disputa?.interrompeuPeloCelular(conversa, nome));
        }
        // A atendente respondeu pelo celular: a IA sai da frente e os follow-ups recomeçam a contar.
        Object.assign(conversa, equipeAtuou(conversa, agora, config.regras), { ultimaMensagemEquipe: msg.em, atualizadaEm: agora });
        await this.d.repo.salvarConversa(conversa);
        await this.d.repo.cancelarTarefas(conversa.id, ['reavaliar', ...FOLLOWUPS]);
        await this.programarFollowups(conversa, agora);
        await this.primeiraResposta(conversa, 'equipe', { texto: msg.texto, em: msg.em });
        await this.d.repo.salvarConversa(conversa);
        await this.evento('equipe_respondeu', conversa);
        await this.gancho('equipeRespondeu', () => this.d.ganchos?.equipeRespondeu?.(conversa));
        if (msg.texto) { const quemMandou = nomeDoEco || (await this.quemPeloCelular(conversa, msg.dispositivo ?? msg.rede)); await this.gancho('mensagemEquipe', () => this.d.ganchos?.mensagemEquipe?.(conversa, { texto: msg.texto!, em: msg.em, ...(quemMandou ? { atendente: quemMandou } : {}) })); } /* agendamento-padrao (+ quem mandou, para os relatórios) */
        return false;
      }

      if (!gravou) {
        // Já estava gravada: webhook repetido, ou a mensagem foi retomada depois de uma queda
        // no meio do processamento. Garante que a conversa a registra e confere se foi respondida.
        if (!conversa.ultimaMensagemCliente || conversa.ultimaMensagemCliente.getTime() < msg.em.getTime()) {
          conversa.ultimaMensagemCliente = vistaEm(msg.em, agora, conversa);
          conversa.atualizadaEm = agora;
          await this.d.repo.salvarConversa(conversa);
        }
        return true;
      }

      // dono 28/11: "/reset" (teste da IA): recomeça o atendimento do zero. A IA esquece o que veio antes (marca na
      // conversa) e se apresenta de novo na próxima mensagem; o "/reset" não é respondido. Configurável no Jeito de atender.
      if (msg.texto && pedeReset(await this.jeito(), msg.texto, conversa.telefone)) {
        await this.d.repo.adicionarMensagem({ conversaId: conversa.id, autor: 'sistema', texto: MARCA_RESET, em: new Date(msg.em.getTime() + 1) });
        await this.d.repo.cancelarTarefas(conversa.id, ['reavaliar', ...FOLLOWUPS]);
        conversa.ultimaMensagemCliente = vistaEm(msg.em, agora, conversa);
        if (conversa.modo === 'humano' && (await this.temIa(conversa))) conversa.modo = 'ia';
        conversa.pausaIaAte = undefined;
        conversa.atualizadaEm = agora;
        await this.d.repo.salvarConversa(conversa);
        this.log('Conversa reiniciada com /reset', conversa.id);
        return false;
      }

      // aud-numeros: dois WhatsApps na mesma unidade dividem a conversa (uma por unidade + telefone). Se a cliente
      // escreveu por outro número, as respostas (IA e equipe) passam a sair pelo número que ela usou por último.
      // Só mensagem nova da cliente troca (o histórico importado e as mensagens atrasadas não mexem).
      const maisNova = !conversa.ultimaMensagemCliente || msg.em.getTime() >= conversa.ultimaMensagemCliente.getTime();
      // conversa-unica: cada canal guarda a última mensagem dela (janela de 24 h por canal) e o endereço dela ali.
      conversa.canais = registrarCanal(conversa, numero.canalId, msg.telefone, msg.em, criada.ponte);
      if (maisNova) conversa.responderPor = undefined; // "Responder por" volta ao canal que ela acabou de usar
      if (conversa.canalId !== numero.canalId && maisNova) {
        this.log('Cliente escreveu por outro número/canal: respostas passam a sair por ele', { conversa: conversa.id, de: conversa.canalId, para: numero.canalId });
        conversa.canalId = numero.canalId;
        // conversa-unica: linha no meio da conversa, logo antes da mensagem dela.
        if (textoTroca) await this.d.repo.adicionarMensagem({ conversaId: conversa.id, autor: 'sistema', texto: textoTroca, em: new Date(msg.em.getTime() - 1), canalId: numero.canalId });
      }
      // conversa-unica: no Instagram/Messenger a cliente informou um telefone que já tem conversa: "Juntar com a conversa de Fulana?"
      if (unica?.sugerirJuntar && ehEnderecoSocial(conversa.telefone) && msg.texto) await this.sugerirJuntar(conversa, msg.texto, agora);
      // etapa-entrada: lead novo (a cliente escreveu primeiro) nasce na "Entrada de leads".
      if (criada.nova && conversa.etapa === 'novo_lead') conversa.etapa = 'entrada';
      // automacao-vendas: origem "cliente" = a cliente escreveu primeiro (o rodízio de leads só distribui estas).
      if (criada.nova) await this.evento('conversa_nova', conversa, { origem: 'cliente' });
      await this.gancho('rastreio', () => this.d.rastreio?.aoMensagem(conversa, msg));
      const primeira = !conversa.ultimaMensagemCliente;
      // disputa: lead novo (ou cliente voltando numa conversa sem dona que esfriou): a equipe tem X s para puxar.
      if (this.d.disputa) {
        const antes = Math.max(conversa.ultimaMensagemCliente?.getTime() ?? 0, conversa.ultimaMensagemEquipe?.getTime() ?? 0, conversa.ultimaMensagemIa?.getTime() ?? 0);
        await this.gancho('disputa', () => this.d.disputa?.aoMensagemCliente(conversa, { nova: criada.nova, antes }, agora));
      }
      conversa.ultimaMensagemCliente = vistaEm(msg.em, agora, conversa);
      conversa.atualizadaEm = agora;
      await this.moverFunil(conversa, { tipo: 'mensagem_cliente' });
      await this.d.repo.salvarConversa(conversa);
      await this.d.repo.cancelarTarefas(conversa.id, FOLLOWUPS);
      // robustez: rede de segurança da fila da IA (que fica em memória): se o processo cair antes de a IA pensar,
      // o relógio reavalia daqui a 3 min. Quando a IA responde ou sugere, esta tarefa é trocada ou cancelada.
      if (this.d.filaIa && conversa.modo !== 'humano') await this.reavaliarEm(conversa.id, new Date(agora.getTime() + 3 * 60_000));
      await this.evento('mensagem_cliente', conversa);
      await this.gancho('mensagemCliente', () => this.d.ganchos?.mensagemCliente?.(conversa, { texto: msg.texto, idExterno: msg.idExterno, primeira }));
      return true;
    });
    if (baixar) this.d.midias?.avisar();
    if (!pensar) return;
    // robustez: com a fila da IA, a mensagem já está na tela; a IA pensa por trás, sem segurar a fila de entrada.
    if (this.d.filaIa) this.d.filaIa.pedir(criada.conversa.id);
    else await this.processar(criada.conversa.id);
  }

  /**
   * contato-equipe: conversa nova de um telefone que já está na Equipe (outra unidade/número): vai para a Equipe também,
   * antes de qualquer coisa automática.
   */
  private async seguirNaEquipe(c: Conversa): Promise<void> {
    if (!this.d.repo.conversasDoTelefone || ehEnderecoSocial(c.telefone)) return;
    const eq = (await this.d.repo.conversasDoTelefone(this.d.empresaId, c.telefone)).find((x) => x.id !== c.id && ehContatoEquipe(x));
    if (!eq) return;
    await this.d.repo.marcarEquipe(this.d.empresaId, c.id, { em: this.agora(), ...(eq.equipePor ? { por: eq.equipePor } : {}), ...(eq.equipePorNome ? { porNome: eq.equipePorNome } : {}) });
  }

  /** robustez: há IA para esta conversa? Falha ao conferir = considera que há (não cala a IA por um erro de leitura). */
  private async temIa(c: Conversa): Promise<boolean> {
    // robustez: a IA recusou a chave (401) há pouco: não chama de novo a cada mensagem (pausa de 15 min).
    if (this.iaRecusadaAte > this.agora().getTime()) return false;
    if (!this.d.iaDisponivel) return true;
    try {
      return await this.d.iaDisponivel(c);
    } catch (e) {
      this.log('Falha ao conferir se há IA', String(e));
      return true;
    }
  }

  /**
   * Conversas antigas puxadas do WhatsApp logo depois de conectar: grava as mensagens e as datas,
   * sem acionar a IA, follow-ups, avisos ou funil (é histórico, não mensagem nova).
   */
  async importarHistorico(mensagens: MensagemRecebida[]): Promise<{ conversas: number; mensagens: number; midias: number }> {
    const ids = new Set<string>();
    let n = 0;
    // atendimento-extra: fotos, áudios, vídeos, documentos e figurinhas também entram. A mensagem é gravada na hora
    // (com o anexo "pendente") e o arquivo é baixado depois, por trás, pelo mesmo baixador do webhook — sem travar
    // a importação. Limites: só os últimos dias de HISTORICO_MIDIA e até um tamanho; o resto fica "não baixado",
    // com o botão para baixar na conversa. Mensagem que já estava só como texto ganha o anexo agora.
    const agora = this.agora();
    // Depois das mídias que acabaram de chegar pelo webhook (essas são "-infinito" na fila).
    const proximaMidia = agora;
    let midias = 0;
    let naFila = 0;
    let baixar = false;
    const unicaHistorico = await this.configUnica();
    const sobDemanda = this.sobDemanda(); // midia-sob-demanda: no histórico, foto e vídeo (de quem for) ficam para o "Baixar"
    const anexoDoHistorico = (msg: MensagemRecebida, canal: CanalWhatsApp): Anexo | undefined => {
      if (!msg.anexo) return undefined;
      const a = anexoInicial(msg.anexo, canal, sobDemanda);
      if (a.situacao !== 'pendente' || msg.anexo.base64) return a;
      const antiga = agora.getTime() - msg.em.getTime() > HISTORICO_MIDIA.dias * DIA;
      const pesada = (msg.anexo.tamanho ?? 0) > HISTORICO_MIDIA.maxBytes;
      if (antiga || pesada || naFila >= HISTORICO_MIDIA.maxPorVez) return { ...a, situacao: 'falhou' };
      naFila++;
      return a;
    };
    for (const msg of [...mensagens].sort((a, b) => a.em.getTime() - b.em.getTime())) {
      const numero = this.d.numeros.find((x) => x.canalId === msg.canalId);
      if (!numero) continue;
      // conversa-unica: o histórico de outro chip também cai na conversa que já existe (sem criar outra).
      const criada = await this.conversaDaMensagem(numero, msg, unicaHistorico, { nome: msg.deMim ? undefined : nomeDoWhatsapp(msg.nome) });
      await this.mutar(criada.conversa.id, async (conversa) => {
        const mensagemId = randomUUID();
        const anexo = anexoDoHistorico(msg, numero.canal);
        const gravou = await this.d.repo.adicionarMensagem({
          id: mensagemId,
          conversaId: conversa.id, autor: msg.deMim ? 'equipe' : 'cliente', autorNome: msg.deMim ? await this.quemPeloCelular(conversa, msg.dispositivo ?? msg.rede) : undefined,
          texto: msg.texto, em: msg.em, idExterno: msg.idExterno, canalId: numero.canalId,
          ...(criada.ponte ? { origemConversa: criada.ponte } : {}),
          ...(anexo ? { anexo, proximaMidia } : {}),
          ...(msg.anexo?.ref ? { refMidia: msg.anexo.ref } : {}),
        });
        if (!gravou) {
          // Já estava gravada: se entrou só como texto, sem a mídia, completa agora (resgate).
          if (anexo && msg.anexo) {
            const completada = await this.d.repo.completarMidia(conversa.id, msg.idExterno, anexo, { ref: msg.anexo.ref, proxima: proximaMidia });
            if (completada) {
              if (anexo.situacao === 'pendente') midias++;
              if (await this.guardarAnexoRecebido(completada, msg.anexo, anexo)) baixar = true;
            } else if (anexo.situacao === 'pendente' && !msg.anexo.base64) naFila--; // já tinha mídia: não ocupa a cota
          }
          return false;
        }
        if (anexo && msg.anexo) {
          if (anexo.situacao === 'pendente') midias++;
          if (await this.guardarAnexoRecebido(mensagemId, msg.anexo, anexo)) baixar = true;
        }
        n++;
        ids.add(conversa.id);
        if (!msg.deMim) conversa.canais = registrarCanal(conversa, numero.canalId, msg.telefone, msg.em, criada.ponte); /* conversa-unica */
        const campo = msg.deMim ? 'ultimaMensagemEquipe' : 'ultimaMensagemCliente';
        const atual = conversa[campo];
        if (!atual || atual.getTime() < msg.em.getTime()) conversa[campo] = msg.em;
        if (!conversa.atualizadaEm || conversa.atualizadaEm.getTime() < msg.em.getTime()) conversa.atualizadaEm = msg.em;
        await this.d.repo.salvarConversa(conversa);
        return false;
      });
    }
    if (baixar) this.d.midias?.avisar();
    return { conversas: ids.size, mensagens: n, midias };
  }

  /** midia-sob-demanda: foto e vídeo recebidos esperam o "Baixar"? (configuração lida na hora; erro = não baixa sozinho). */
  private sobDemanda(): boolean {
    try {
      return this.d.midiaSobDemanda?.() ?? false;
    } catch {
      return true;
    }
  }

  /** Arquivo que já veio no webhook é guardado na hora. Retorna true se ainda falta baixar. */
  private async guardarAnexoRecebido(mensagemId: string, recebido: AnexoRecebido, anexo: Anexo): Promise<boolean> {
    if (anexo.situacao !== 'pendente') return false;
    if (!recebido.base64) return true;
    try {
      const conteudo = Buffer.from(recebido.base64, 'base64');
      if (conteudo.length > LIMITE_MIDIA) await this.d.repo.midiaGrande(mensagemId, conteudo.length);
      else await this.d.repo.guardarMidia(mensagemId, { conteudo });
      return false;
    } catch (e) {
      // Não conseguiu guardar agora: fica pendente e o baixador tenta pelo canal.
      this.log('Falha ao guardar mídia do webhook', String(e));
      return true;
    }
  }

  // ---------- ações vindas da tela do CRM ----------

  /** Atendente começou a digitar ou abriu a conversa para responder. Com `quem`, fica registrado quem é. */
  async equipeDigitando(conversaId: string, quem?: Pick<Quem, 'id' | 'nome'>): Promise<void> {
    const { regras } = await this.configAgora();
    await this.mutar(conversaId, async (c) => {
      // disputa: digitar não pausa a IA com o lead esperando alguém puxar ou com a IA travada (puxar é o botão).
      const semPausa = this.d.disputa ? await this.d.disputa.semPausa(c, this.agora()).catch(() => false) : false;
      if (!semPausa) {
        Object.assign(c, equipeAtuou(c, this.agora(), regras));
        await this.d.repo.salvarConversa(c);
      }
      if (quem) await this.d.repo.registrarDigitando(c.id, { usuarioId: quem.id, nome: quem.nome }, this.agora());
    });
  }

  /** Quem está respondendo agora (sinal de digitação recente), de quem começou primeiro para quem começou depois. */
  async quemEstaRespondendo(conversaId: string) {
    return this.d.repo.digitando(conversaId, new Date(this.agora().getTime() - VALIDADE_DIGITANDO_MS));
  }
  /** dono 01/12: o mesmo, para a TELA: inclui a Serena enquanto ela prepara e manda a resposta ("Serena está digitando…"). */
  async quemEstaRespondendoNaTela(conversaId: string): Promise<Array<{ usuarioId: string; nome: string }>> {
    const gente: Array<{ usuarioId: string; nome: string }> = await this.quemEstaRespondendo(conversaId);
    const ate = this.iaDigitando.get(conversaId);
    if (ate && ate > Date.now()) return [...gente, { usuarioId: 'ia', nome: (await this.d.nomeIa?.().catch(() => '')) || 'Serena' }];
    if (ate) this.iaDigitando.delete(conversaId);
    return gente;
  }
  /** dono 01/12: conversas em que a Serena está preparando/mandando a resposta agora (até quando, ms). */
  private readonly iaDigitando = new Map<string, number>();

  /**
   * Anti-duplicidade: recusa (409) se outra pessoa já está respondendo e `quem` não é a dona nem gestor.
   * Use antes de ações demoradas (ex.: agendar no Trinks); o envio confere de novo sob a trava.
   */
  async conferirVez(conversaId: string, quem: Quem): Promise<void> {
    const c = await this.d.repo.buscarConversa(conversaId);
    if (c) await this.conferirVezEm(c, quem);
  }

  private async conferirVezEm(c: Conversa, quem: Quem): Promise<void> {
    // disputa: com a IA dona até agendar, a equipe só entra com "Entrar mesmo assim" (409 ia_atendendo).
    if (this.d.disputa && (await this.d.disputa.travada(c, this.agora()))) throw this.d.disputa.erroTrava();
    const recusa = bloqueioPorDigitacao(quem, c, await this.quemEstaRespondendo(c.id));
    if (recusa) throw Object.assign(new Error(recusa), { statusCode: 409, codigo: 'outra_pessoa_respondendo' });
  }

  /** Atendente enviou pelo CRM. Com `quem` (usuária logada), vale a anti-duplicidade e ela pode virar a dona. */
  /**
   * menu-mensagem: `opcoes.citada` responde citando outra mensagem (no WhatsApp ela aparece em cima, onde o canal permite);
   * `opcoes.id` é o id que a mensagem gravada recebe (para guardar a citação junto).
   */
  async equipeEnviou(conversaId: string, texto: string, atendente: string, quem?: Quem, opcoes: { citada?: AlvoMensagem & { texto: string }; id?: string } = {}): Promise<void> {
    const { regras } = await this.configAgora();
    const feito = await this.mutar(conversaId, (c) => this.equipeEnviouAgora(c, texto, atendente, regras, quem, opcoes));
    if (feito === undefined) throw new Error('Conversa não encontrada');
  }

  /** menu-mensagem: o número (canal) por onde a conversa fala, para reagir, editar e apagar. */
  canalDaConversa(c: Conversa): NumeroConectado | undefined {
    return this.d.numeros.find((x) => x.canalId === c.canalId);
  }

  /** conversa-unica: endereço da cliente no canal atual da conversa (telefone, ou ig:/fb: no Instagram/Messenger). */
  destino(c: Conversa): string {
    return enderecoNoCanal(c, c.canalId);
  }

  /**
   * conversa-unica: por onde sai a resposta. A equipe (`daEquipe`) usa o "Responder por" escolhido, se o canal
   * ainda está conectado; a IA e as automações, o último canal em que a cliente escreveu.
   */
  rota(c: Conversa, daEquipe = false, porCanal?: string): { n: NumeroConectado; para: string } {
    if (porCanal) {
      const fixo = this.d.numeros.find((x) => x.canalId === porCanal);
      if (!fixo) throw new Error(`Número ${porCanal} não está conectado`);
      return { n: fixo, para: enderecoNoCanal(c, porCanal) };
    }
    const escolha = daEquipe && c.responderPor && this.d.numeros.some((x) => x.canalId === c.responderPor!.canalId) ? c.responderPor : undefined;
    const canalId = escolha?.canalId ?? c.canalId;
    const n = this.numeroEmVigor(c, canalId);
    if (!n) throw new Error(`Número ${canalId} não está conectado`);
    return { n, para: escolha?.endereco ?? enderecoNoCanal(c, n.canalId) };
  }

  /**
   * chip → oficial: quando a loja troca o QR Code pela API oficial, as conversas antigas continuam com o id do chip,
   * que saiu da lista. Elas passam a sair pelo número oficial da MESMA loja (a janela de 24 h dele está fechada até a
   * cliente escrever por ali: só modelo aprovado passa). Sem oficial da loja, vale o oficial geral (sem amarra: atende todas,
   * dono 23/12). Oficial amarrado a outra loja ou rede social: não troca.
   */
  private numeroEmVigor(c: Conversa, canalId: string = c.canalId): NumeroConectado | undefined {
    const n = this.d.numeros.find((x) => x.canalId === canalId);
    if (!canalId.startsWith(PREFIXO_INSTANCIA) || ehEnderecoSocial(c.telefone) || (n && !this.d.chipForaDoAr?.(canalId))) return n;
    const oficiais = this.d.numeros.filter((x) => x.canal.tipo === 'meta');
    return oficiais.find((x) => x.unidade === c.unidade) ?? oficiais.find((x) => x.amarrado === false) ?? n;
  }

  /** conversa-unica: os números/contas conectados (para a lista "Responder por"). */
  numerosConectados(): readonly NumeroConectado[] {
    return this.d.numeros;
  }

  /** conversa-unica: configuração em vigor (sem o serviço: desligada, como antes). Falha ao ler = padrão. */
  private async configUnica(): Promise<ConfigConversaUnica | undefined> {
    if (!this.d.conversaUnica) return undefined;
    try {
      return { ...CONFIG_PADRAO, ...(await this.d.conversaUnica.config()) };
    } catch (e) {
      this.log('Falha ao ler a configuração da conversa única', String(e));
      return CONFIG_PADRAO;
    }
  }

  /** conversa-unica: a principal de uma conversa juntada (segue até 4 junções). */
  private async principalDe(c: Conversa): Promise<Conversa | undefined> {
    let atual: Conversa | undefined = c;
    for (let i = 0; i < 4 && atual?.juntadaEm; i++) atual = await this.d.repo.buscarConversa(atual.juntadaEm);
    return atual && !atual.juntadaEm ? atual : undefined;
  }

  /**
   * conversa-unica: a conversa em que a mensagem entra.
   * - Endereço de uma conversa juntada (Instagram ligado à cliente): cai na principal (`ponte` = a juntada).
   * - "Por empresa" (padrão): o mesmo telefone (em qualquer formato) já tem conversa, em qualquer unidade: continua
   *   na mais recente, sem criar outra.
   * - Senão, a de sempre: uma por unidade + telefone.
   */
  private async conversaDaMensagem(numero: NumeroConectado, msg: MensagemRecebida, unica: ConfigConversaUnica | undefined, o: { nome?: string }): Promise<{ conversa: Conversa; nova: boolean; ponte?: string }> {
    // unidade-cliente: chip sem amarra = a conversa nova nasce sem unidade; amarrado = na unidade do número (como antes).
    const base = { empresaId: this.d.empresaId, unidade: unidadeDeEntrada(numero, this.d.empresaId), canalId: numero.canalId, telefone: msg.telefone, ...(o.nome ? { nome: o.nome } : {}), agora: this.agora() };
    // unidade-cliente: o chip sem amarra não tem unidade: a cliente continua na conversa dela (a mais recente, em
    // qualquer unidade), mesmo com "cada unidade com a sua conversa" — senão, depois de ela escolher a unidade, cada
    // mensagem nova abriria outra conversa "sem unidade".
    if ((unica?.entreUnidades || numero.amarrado === false) && this.d.repo.conversasDoTelefone && !ehEnderecoSocial(msg.telefone)) {
      const todas = await this.d.repo.conversasDoTelefone(this.d.empresaId, msg.telefone).catch(() => [] as Conversa[]);
      let melhor: { c: Conversa; ponte?: string } | undefined;
      for (const c of todas) {
        const p = c.juntadaEm ? await this.principalDe(c) : c;
        if (!p) continue;
        if (!melhor || p.atualizadaEm.getTime() > melhor.c.atualizadaEm.getTime()) melhor = { c: p, ...(c.juntadaEm ? { ponte: c.id } : {}) };
      }
      if (melhor) {
        // Pela linha dela: tira do arquivo da troca de número e completa o nome, como sempre.
        const r = await this.d.repo.buscarOuCriarConversa({ ...base, unidade: melhor.c.unidade, telefone: melhor.c.telefone });
        if (r.conversa.id === melhor.c.id) return { conversa: r.conversa, nova: false, ...(melhor.ponte ? { ponte: melhor.ponte } : {}) };
        return { conversa: melhor.c, nova: false, ...(melhor.ponte ? { ponte: melhor.ponte } : {}) };
      }
    }
    const r = await this.d.repo.buscarOuCriarConversa(base);
    if (r.conversa.juntadaEm) {
      const p = await this.principalDe(r.conversa);
      if (p) return { conversa: p, nova: false, ponte: r.conversa.id };
    }
    return r;
  }

  /** conversa-unica: "A cliente passou a falar pelo número (71) 9…-… (API oficial)" / "pelo Instagram @fulana". */
  private async textoTrocaCanal(numero: NumeroConectado, endereco: string, c: Conversa): Promise<string> {
    const tipo = numero.canal.tipo;
    let desc: string | undefined;
    try {
      const pedido = this.d.conversaUnica?.descreverCanal?.({ canalId: numero.canalId, tipo, endereco, unidade: numero.unidade });
      desc = pedido ? (await Promise.race([pedido, new Promise<undefined>((ok) => setTimeout(() => ok(undefined), 2500).unref?.())]))?.trim() || undefined : undefined;
    } catch {
      desc = undefined;
    }
    if (tipo === 'instagram') return `${PREFIXO_TROCA_CANAL}elo Instagram${desc ? ` ${desc}` : ''}`;
    if (tipo === 'messenger') return `${PREFIXO_TROCA_CANAL}elo Messenger${desc ? ` (${desc})` : ''}`;
    if (tipo === 'tiktok') return `${PREFIXO_TROCA_CANAL}elo TikTok${desc ? ` ${desc}` : ''}`;
    const jeito = tipo === 'meta' ? 'API oficial' : tipo === 'evolution' ? 'QR Code' : 'WhatsApp de teste'; // dono 01/12: número oficial também entra pelo QR Code
    const unidade = numero.unidade !== c.unidade ? `, ${unidadeDe(numero.unidade).nome}` : '';
    return desc ? `${PREFIXO_TROCA_CANAL}elo número ${desc} (${jeito}${unidade})` : `${PREFIXO_TROCA_CANAL}or outro número da loja (${jeito}${unidade})`;
  }

  /**
   * conversa-unica: a cliente do Instagram/Messenger escreveu um telefone que bate com outra conversa: guarda a
   * pergunta "Juntar com a conversa de Fulana?" (nunca junta sozinho). Recusada antes ("Não é ela"): não pergunta de novo.
   */
  private async sugerirJuntar(c: Conversa, texto: string, agora: Date): Promise<void> {
    if (!this.d.repo.conversasDoTelefone) return;
    for (const tel of telefonesNoTexto(texto)) {
      const achadas = (await this.d.repo.conversasDoTelefone(this.d.empresaId, tel).catch(() => [] as Conversa[])).filter((x) => x.id !== c.id && !x.juntadaEm);
      const alvo = achadas[0];
      if (!alvo) continue;
      const s = c.sugestaoJuntar;
      if (s?.conversaId === alvo.id) return; // já perguntou (ou a equipe disse que não é ela)
      c.sugestaoJuntar = { conversaId: alvo.id, ...(alvo.nome ? { nome: alvo.nome } : {}), telefone: alvo.telefone, em: agora };
      return;
    }
  }

  private async equipeEnviouAgora(c: Conversa, texto: string, atendente: string, regras: RegrasAtendimento, quem?: Quem, opcoes: { citada?: AlvoMensagem & { texto: string }; id?: string } = {}): Promise<true> {
    if (quem) await this.conferirVezEm(c, quem);
    const agora = this.agora();
    const espera = this.tempoDeResposta(c, agora);
    const citada = opcoes.citada;
    const via = this.rota(c, true); /* conversa-unica: "Responder por" */
    const id = citada
      ? await this.enviarCom(c, texto, (n, para) => (n.canal.enviarCitando ? n.canal.enviarCitando(n.canalId, para, texto, citada) : n.canal.enviarTexto(n.canalId, para, texto)), { eco: { autor: 'equipe', autorNome: atendente }, equipe: true })
      : await this.enviarCom(c, texto, (n, para) => n.canal.enviarTexto(n.canalId, para, texto), { eco: { autor: 'equipe', autorNome: atendente }, equipe: true });
    await this.d.repo.adicionarMensagem({ ...(opcoes.id ? { id: opcoes.id } : {}), conversaId: c.id, autor: 'equipe', autorNome: atendente, texto, em: agora, idExterno: id, canalId: via.n.canalId });
    await this.depoisDoEnvioDaEquipe(c, agora, atendente, espera, regras, quem, texto);
    return true;
  }

  /**
   * Atendente enviou foto, vídeo, documento ou nota de voz pelo CRM.
   * O arquivo fica guardado com a mensagem; o texto leva o marcador para a IA ("[foto] legenda").
   */
  async equipeEnviouMidia(
    conversaId: string,
    midia: MidiaEnvio & { duracaoSeg?: number },
    atendente: string,
    quem?: Quem,
  ): Promise<{ mensagemId: string }> {
    const { regras } = await this.configAgora();
    const feito = await this.mutar(conversaId, async (c) => {
      if (quem) await this.conferirVezEm(c, quem);
      const n = this.rota(c, true).n; /* conversa-unica: "Responder por" */
      if (!n.canal.enviarMidia) {
        throw Object.assign(new Error('Este número ainda não envia arquivos pela Sintonia.'), { statusCode: 501 });
      }
      const agora = this.agora();
      const espera = this.tempoDeResposta(c, agora);
      const legenda = midia.tipo === 'audio' ? undefined : midia.legenda?.trim() || undefined;
      const texto = textoDoAnexo(midia.tipo, legenda, midia.tipo === 'documento' ? midia.nomeArquivo : undefined);
      const id = await this.enviarCom(c, texto, (x, para) => x.canal.enviarMidia!(x.canalId, para, { ...midia, legenda }), { equipe: true });
      const mensagemId = randomUUID();
      const anexo: Anexo = { tipo: midia.tipo, mimetype: midia.mimetype, tamanho: midia.conteudo.length, situacao: 'pendente' };
      if (midia.nomeArquivo) anexo.nomeArquivo = midia.nomeArquivo;
      if (legenda) anexo.legenda = legenda;
      if (midia.duracaoSeg !== undefined) anexo.duracaoSeg = midia.duracaoSeg;
      if (midia.tipo === 'audio') anexo.voz = true;
      await this.d.repo.adicionarMensagem({ id: mensagemId, conversaId: c.id, autor: 'equipe', autorNome: atendente, texto, em: agora, idExterno: id, anexo, canalId: n.canalId });
      await this.d.repo.guardarMidia(mensagemId, { conteudo: midia.conteudo });
      await this.depoisDoEnvioDaEquipe(c, agora, atendente, espera, regras, quem, legenda);
      return { mensagemId };
    });
    if (!feito) throw Object.assign(new Error('Conversa não encontrada'), { statusCode: 404 });
    return feito;
  }

  /**
   * Atendente enviou um modelo aprovado (API oficial): a única forma de escrever para quem não fala com a loja há mais de 24 h.
   * O texto da conversa é o corpo do modelo com as variáveis preenchidas.
   */
  async equipeEnviouModelo(conversaId: string, modelo: ModeloEnvio, atendente: string, quem?: Quem): Promise<{ texto: string }> {
    const { regras } = await this.configAgora();
    const feito = await this.mutar(conversaId, async (c) => {
      if (quem) await this.conferirVezEm(c, quem);
      const n = this.rota(c, true).n; /* conversa-unica: "Responder por" */
      if (!n.canal.enviarModelo) {
        throw Object.assign(new Error('Modelos aprovados só existem na API oficial do WhatsApp.'), { statusCode: 400 });
      }
      const achado = n.canal.listarModelos
        ? await n.canal.listarModelos(n.canalId).then((l) => l.find((m) => m.nome === modelo.nome && m.idioma === modelo.idioma)).catch(() => undefined)
        : undefined;
      const corpo = achado?.corpo;
      const texto = textoDoModelo(corpo, modelo);
      const agora = this.agora();
      const espera = this.tempoDeResposta(c, agora);
      const id = await this.enviarCom(c, texto, (x, para) => x.canal.enviarModelo!(x.canalId, para, modelo), {
        modelo: true,
        oficial: { nome: modelo.nome, idioma: modelo.idioma, ...(achado?.categoria ? { categoria: achado.categoria } : {}) },
        equipe: true,
      });
      await this.d.repo.adicionarMensagem({ conversaId: c.id, autor: 'equipe', autorNome: atendente, texto, em: agora, idExterno: id, canalId: n.canalId });
      await this.depoisDoEnvioDaEquipe(c, agora, atendente, espera, regras, quem, texto);
      return { texto };
    });
    if (!feito) throw Object.assign(new Error('Conversa não encontrada'), { statusCode: 404 });
    return feito;
  }

  /** Modelos aprovados do número da conversa (API oficial). */
  async modelosDa(conversaId: string): Promise<ModeloAprovado[]> {
    const c = await this.d.repo.buscarConversa(conversaId);
    if (!c) throw Object.assign(new Error('Conversa não encontrada'), { statusCode: 404 });
    const n = this.rota(c, true).n; /* conversa-unica: o número escolhido no "Responder por" */
    if (!n.canal.listarModelos) throw Object.assign(new Error('Modelos aprovados só existem na API oficial do WhatsApp.'), { statusCode: 400 });
    return n.canal.listarModelos(n.canalId);
  }

  /**
   * Janela de 24 h da API oficial: a loja escreve livremente até 24 h depois da última mensagem da cliente.
   * Fora dela, só modelo aprovado. Nos outros canais, sempre aberta.
   */
  janelaDa(c: Conversa, canalId: string = c.canalId): { canal: CanalWhatsApp['tipo'] | null; aberta: boolean; fechaEm: Date | null } {
    const n = this.numeroEmVigor(c, canalId);
    if (!n || !TIPOS_COM_JANELA_24H.includes(n.canal.tipo)) return { canal: n?.canal.tipo ?? null, aberta: true, fechaEm: null };
    // conversa-unica: a janela é de cada canal (a última mensagem dela por aquele número/conta).
    const ult = ultimaClienteNoCanal(c, n.canalId)?.getTime();
    const fechaEm = ult ? new Date(ult + DIA) : null;
    return { canal: n.canal.tipo, aberta: Boolean(fechaEm && fechaEm.getTime() > this.agora().getTime()), fechaEm };
  }

  /** conversa-unica: a janela do canal por onde a equipe responde agora ("Responder por" ou o último da cliente). */
  janelaDaResposta(c: Conversa): ReturnType<Sintonia['janelaDa']> {
    let canalId = c.canalId;
    try {
      canalId = this.rota(c, true).n.canalId;
    } catch { /* número desconectado: vale a do canal da conversa */ }
    return this.janelaDa(c, canalId);
  }

  /** Marca a última mensagem da cliente como lida no WhatsApp (só onde o canal permite, ex.: API oficial). */
  async marcarLida(conversaId: string): Promise<boolean> {
    const c = await this.d.repo.buscarConversa(conversaId);
    const n = c && this.d.numeros.find((x) => x.canalId === c.canalId);
    if (!c || !n?.canal.marcarLida) return false;
    const ultima = (await this.d.repo.mensagens(c.id, 30)).filter((m) => m.autor === 'cliente' && m.idExterno).at(-1);
    if (!ultima?.idExterno) return false;
    await n.canal.marcarLida(n.canalId, ultima.idExterno);
    return true;
  }

  /** Avisos de entrega e leitura (API oficial): ficam na mensagem; falha vai para o log. */
  async statusRecebidos(lista: StatusRecebido[]): Promise<number> {
    let n = 0;
    for (const s of lista) {
      if (await this.d.repo.registrarEntrega(s.idExterno, s.status, s.em)) n++;
      if (s.status === 'falhou') this.log('WhatsApp avisou falha na entrega', { canal: s.canalId, mensagem: s.idExterno, erro: s.erro });
    }
    return n;
  }

  private async depoisDoEnvioDaEquipe(c: Conversa, agora: Date, atendente: string, espera: number | undefined, regras: RegrasAtendimento, quem?: Quem, texto?: string): Promise<void> {
    // contato-equipe: responder alguém da equipe não conta como atendimento (sem dona, follow-up, evento ou automação).
    if (ehContatoEquipe(c)) {
      Object.assign(c, { ultimaMensagemEquipe: agora, atualizadaEm: agora });
      await this.d.repo.salvarConversa(c);
      if (quem) await this.d.repo.pararDigitando(c.id, quem.id);
      await this.d.repo.cancelarTarefas(c.id);
      return;
    }
    Object.assign(c, equipeAtuou(c, agora, regras), { ultimaMensagemEquipe: agora, atualizadaEm: agora });
    if (quem) await this.donaPelaPrimeiraResposta(c, quem);
    await this.primeiraResposta(c, 'equipe', texto ? { texto, em: agora } : undefined);
    await this.d.repo.salvarConversa(c);
    if (quem) await this.d.repo.pararDigitando(c.id, quem.id);
    await this.d.repo.cancelarTarefas(c.id, ['reavaliar', ...FOLLOWUPS]);
    await this.programarFollowups(c, agora);
    await this.evento('equipe_respondeu', c, { atendente, atendenteId: quem?.id, tempoRespostaMs: espera });
    await this.gancho('equipeRespondeu', () => this.d.ganchos?.equipeRespondeu?.(c));
    if (texto) await this.gancho('mensagemEquipe', () => this.d.ganchos?.mensagemEquipe?.(c, { texto, em: agora, atendente, ...(quem?.id ? { atendenteId: quem.id } : {}) })); /* agendamento-padrao (+ quem mandou, para os relatórios) */
  }

  /** Nome da cliente editado na ficha: vale para a lista, a busca e o que a IA vê. */
  async renomearCliente(conversaId: string, nome: string | null): Promise<void> {
    await this.mutar(conversaId, async (c) => {
      c.nome = nome ?? undefined;
      await this.d.repo.salvarConversa(c);
    });
  }

  /**
   * contato-nome: nome do perfil do WhatsApp para uma conversa que ainda está sem nome de verdade (rotina que preenche os
   * antigos). Nome de verdade (pode ter sido digitado pela equipe) nunca é trocado. Retorna true se trocou.
   */
  async nomeDoWhatsapp(conversaId: string, nome: string): Promise<boolean> {
    const trocou = await this.mutar(conversaId, async (c) => {
      const novo = nomeParaTrocar(c.nome, nome);
      if (!novo) return false;
      c.nome = novo;
      await this.d.repo.salvarConversa(c);
      return true;
    });
    return Boolean(trocou);
  }

  /**
   * Muda quem atende a conversa. ia-so-aqui: `liberarSerena` (só com modo 'ia', a rota confere a pausa e a pessoa) liga a
   * Serena só nesta conversa; sair do modo IA encerra a liberação. Com o modo IA, a IA responde logo o que estiver sem
   * resposta (a mensagem da cliente de 1 hora atrás também).
   */
  async mudarModo(conversaId: string, modo: ModoAtendimento, o: { liberarSerena?: { id?: string | null; nome: string }; por?: { id?: string | null; nome: string } } = {}): Promise<void> {
    const existe = await this.mutar(conversaId, async (c) => {
      c.modo = modo;
      c.pausaIaAte = undefined;
      if (modo === 'ia' && o.liberarSerena) {
        c.iaLiberada = { porId: o.liberarSerena.id ?? null, porNome: o.liberarSerena.nome.slice(0, 120), em: this.agora() };
        await this.evento('serena_liberada', c, { acao: 'ligou', porId: c.iaLiberada.porId, porNome: c.iaLiberada.porNome });
      } else if (modo !== 'ia' && c.iaLiberada) {
        await this.encerrarSerenaSoAqui(c, modo === 'copiloto' ? 'copiloto' : 'eu_atendo', o.por);
      }
      await this.d.repo.salvarConversa(c);
      return true;
    });
    if (existe && modo === 'ia' && o.por) this.pedidoDePessoa.add(conversaId); // dono 01/12: uma pessoa pediu "IA atende": responde a pendente mesmo antiga
    if (existe && modo !== 'humano') await this.processar(conversaId);
    this.pedidoDePessoa.delete(conversaId);
  }
  /** dono 01/12: conversas em que uma pessoa acabou de escolher "IA atende" (vale só para esta passada). */
  private readonly pedidoDePessoa = new Set<string>();

  /**
   * ia-so-aqui: a Serena deixa de atender só esta conversa (sob a trava; quem chama grava a conversa). A linha do
   * histórico diz por quê. Sem liberação, não faz nada.
   */
  async encerrarSerenaSoAqui(c: Conversa, motivo: import('../serena/pausa.js').FimLiberacao, por?: { id?: string | null; nome: string }): Promise<boolean> {
    if (!c.iaLiberada) return false;
    c.iaLiberada = undefined;
    await this.evento('serena_liberada', c, { acao: 'encerrou', motivo, porId: por?.id ?? null, porNome: por?.nome ?? null }).catch((e) => this.log('Falha ao registrar o fim da Serena só nesta conversa', String(e)));
    return true;
  }

  /**
   * serena-faz: a Serena remarcou ou cancelou na agenda a pedido de alguém da equipe (depois do "Confirmar").
   * Mesmos efeitos da IA (lembretes, funil, nota e aviso), com o nome de quem pediu.
   */
  async equipeMudouAgenda(conversaId: string, acoes: Array<Extract<AcaoAgente, { tipo: 'remarcou' | 'cancelou' }>>, atendente: string, quem?: Quem): Promise<void> {
    await this.mutar(conversaId, async (c) => {
      await this.aplicarAcoes(c, acoes, 'equipe', atendente, quem?.id);
      await this.d.repo.salvarConversa(c);
    });
  }

  /** Agendamento feito pela atendente no botão "Agendar" do CRM (já gravado no Trinks). */
  async equipeAgendou(conversaId: string, acao: Extract<AcaoAgente, { tipo: 'agendou' }>, atendente: string, quem?: Quem): Promise<void> {
    await this.mutar(conversaId, async (c) => {
      await this.aplicarAcoes(c, [acao], 'equipe', atendente, quem?.id);
      if (quem) await this.donaPelaPrimeiraResposta(c, quem);
      await this.d.repo.salvarConversa(c);
    });
  }

  /**
   * Muda a dona da conversa (assumir, transferir ou liberar com `para` = null) e registra o evento.
   * As permissões são conferidas antes, no servidor (ver auth/acesso.ts).
   */
  async definirResponsavel(
    conversaId: string,
    para: { id: string; nome: string } | null,
    por: { id?: string; nome: string },
    motivo: 'assumiu' | 'transferiu' | 'liberou',
  ): Promise<Conversa | undefined> {
    return this.mutar(conversaId, async (c) => {
      if ((c.responsavelId ?? null) === (para?.id ?? null)) return c;
      await this.trocarDona(c, para, por, motivo);
      await this.d.repo.salvarConversa(c);
      return c;
    });
  }

  /**
   * unidade-cliente: a equipe troca a unidade da conversa (ficha ou topo). '' = "Sem unidade" (todas as unidades veem).
   * Vale também para conversa de número amarrado. undefined = a conversa não existe.
   */
  async definirUnidade(conversaId: string, unidade: UnidadeId, por: { id?: string; nome: string }): Promise<{ resultado: ResultadoUnidade; conversa: Conversa } | undefined> {
    return this.mutar(conversaId, async (c) => {
      const resultado = await this.mudarUnidade(c, unidade, por, 'equipe', false);
      if (resultado === 'mudou') await this.d.repo.salvarConversa(c);
      return { resultado, conversa: c };
    });
  }

  /** unidade-cliente: o número por onde a conversa anda está amarrado a uma unidade? (número que sumiu = não) */
  private numeroAmarrado(c: Conversa): boolean {
    const n = this.d.numeros.find((x) => x.canalId === c.canalId);
    return Boolean(n) && n!.amarrado !== false;
  }

  /**
   * unidade-cliente: põe a conversa na unidade (sob a trava; quem chama grava a conversa). Registra o evento
   * `unidade_mudou` e a linha discreta "Unidade: Sumaré". `auto` = a IA ou um agendamento decidiu: conversa de número
   * amarrado que já tem unidade não muda sozinha (funciona como antes). Unidade que não está no cadastro: nada muda.
   */
  private async mudarUnidade(c: Conversa, unidade: UnidadeId, por: { id?: string; nome: string }, motivo: MotivoUnidade, auto: boolean): Promise<ResultadoUnidade> {
    if (c.unidade === unidade) return 'igual';
    if (temUnidade(unidade) && !existeUnidade(unidade, c.empresaId)) return 'invalida';
    if (auto && temUnidade(c.unidade) && this.numeroAmarrado(c)) return 'amarrado';
    const r = this.d.repo.mudarUnidadeConversa ? await this.d.repo.mudarUnidadeConversa(c.id, unidade) : 'ok';
    if (r !== 'ok') {
      this.log('Unidade da conversa não mudou', { conversa: c.id, para: unidade, motivo: r });
      return r === 'conflito' ? 'conflito' : 'invalida';
    }
    const de = c.unidade;
    c.unidade = unidade;
    await this.evento('unidade_mudou', c, { de, para: unidade, motivo, porNome: por.nome, porId: por.id ?? null });
    // Linha discreta logo antes da última mensagem (a lista continua mostrando a mensagem da cliente ou da loja).
    const ultima = (await this.d.repo.mensagens(c.id, 1).catch(() => [] as Array<{ em: Date }>)).at(-1)?.em;
    const em = ultima ? new Date(Math.min(this.agora().getTime(), ultima.getTime() - 1)) : this.agora();
    await this.d.repo
      .adicionarMensagem({ conversaId: c.id, autor: 'sistema', texto: `Unidade: ${temUnidade(unidade) ? unidadeDe(unidade, c.empresaId).nomeApp : NOME_SEM_UNIDADE}`, em })
      .catch((e) => this.log('Falha ao anotar a unidade na conversa', String(e)));
    return 'mudou';
  }

  /** Atendente/recepcionista que responde uma conversa sem dona vira a dona dela. */
  private async donaPelaPrimeiraResposta(c: Conversa, quem: Quem): Promise<void> {
    if (c.responsavelId || !viraDonaAoResponder(quem)) return;
    await this.trocarDona(c, { id: quem.id, nome: quem.nome }, { id: quem.id, nome: quem.nome }, 'primeira_resposta');
  }

  private async trocarDona(
    c: Conversa,
    para: { id: string; nome: string } | null,
    por: { id?: string; nome: string },
    motivo: string,
  ): Promise<void> {
    const de = c.responsavelId ? { id: c.responsavelId, nome: c.responsavelNome } : null;
    // ia-so-aqui: uma pessoa assumiu ou recebeu a conversa: a Serena "só nesta conversa" sai (volta a valer a pausa).
    if (para && c.iaLiberada) await this.encerrarSerenaSoAqui(c, motivo === 'transferiu' ? 'transferiu' : 'assumiu', por);
    c.responsavelId = para?.id;
    c.responsavelNome = para?.nome;
    await this.evento('transferencia', c, {
      deId: de?.id ?? null,
      deNome: de?.nome ?? null,
      paraId: para?.id ?? null,
      paraNome: para?.nome ?? null,
      porId: por.id ?? null,
      porNome: por.nome,
      motivo,
    });
  }

  // ---------- para os funis e as automações ----------

  /** Roda `fn` com a conversa mais nova, sob a trava dela (undefined se não existe). Não chame de dentro de outra trava da mesma conversa. */
  comConversa<T>(conversaId: string, fn: (c: Conversa) => Promise<T>): Promise<T | undefined> {
    return this.mutar(conversaId, fn);
  }

  /** "Quem responde?" de novo para a conversa (ex.: uma automação ligou a IA). Fora da trava. */
  async reavaliar(conversaId: string): Promise<void> {
    await this.processar(conversaId);
  }

  /** Tipo do canal da conversa (a API oficial da Meta não aceita mensagem ativa fora da janela de 24 h). */
  canalDa(c: Conversa): CanalWhatsApp['tipo'] {
    return this.numeroDa(c).canal.tipo;
  }

  /**
   * Mensagem automática (automação), já sob a trava da conversa: envia, grava como da IA (com `autorNome`)
   * e marca a conversa como respondida. Quem chama grava a conversa.
   */
  async enviarAutomatico(c: Conversa, texto: string, autorNome: string, op: OpcoesEnvioAutomatico = {}): Promise<string> {
    semAutomaticoNaEquipe(c);
    if (!op.resposta && this.d.enviosParados?.()) throw new ErroEnviosParados();
    // Nunca antes da última mensagem da cliente: a resposta automática conta como resposta a ela.
    const agora = new Date(Math.max(this.agora().getTime(), c.ultimaMensagemCliente?.getTime() ?? 0));
    // api-oficial: fora da janela de 24 h num número oficial, sai o modelo aprovado ligado a esta mensagem.
    if (this.precisaModelo(c)) return this.enviarModeloAutomatico(c, autorNome, op, agora);
    // pergunta-bonita: a IA separa as mensagens com "---"; cada parte sai como uma mensagem (nunca o "---" literal).
    const partes = op.daIa ? separarMensagens(texto, (await this.jeito()).mensagens.maxMensagens) : [texto];
    let id = '';
    for (const [n, parte] of (partes.length ? partes : [texto]).entries()) {
      if (n > 0) {
        // Entre uma parte e outra, "digitando…" pelo tempo de escrever (como a resposta normal da IA).
        const pausa = this.d.pausaEntrePartes ? Math.max(0, Math.min(8000, this.d.pausaEntrePartes(parte))) : 0;
        if (pausa > 0) {
          const num = this.numeroDa(c);
          void Promise.resolve(num.canal.enviarPresenca?.(num.canalId, this.destino(c), 'digitando', pausa)).catch(() => undefined);
          await this.esperar(pausa);
        }
      }
      // Cada parte 1 ms depois da anterior: a ordem na tela é a ordem em que saíram.
      const em = new Date(agora.getTime() + n);
      id = await this.enviar(c, parte, { autor: 'ia', autorNome, em });
      await this.d.repo.adicionarMensagem({ ...(op.mensagemId && n === 0 ? { id: op.mensagemId } : {}) /* pix-sinal */, conversaId: c.id, autor: 'ia', autorNome, texto: parte, em, idExterno: id });
      c.ultimaMensagemIa = em;
      c.atualizadaEm = em;
    }
    return id;
  }

  /**
   * api-oficial: número oficial (Cloud API) com a janela de 24 h fechada: texto livre não passa, só modelo aprovado.
   * (Messenger e Instagram também têm janela, mas lá não existe modelo: continua o erro de sempre.)
   */
  precisaModelo(c: Conversa): boolean {
    return this.numeroEmVigor(c)?.canal.tipo === 'meta' && !this.janelaDa(c).aberta;
  }

  /** parar-envios: a gestão parou os envios automáticos? */
  enviosParados(): boolean {
    return this.d.enviosParados?.() ?? false;
  }

  /** api-oficial: manda o modelo ligado à finalidade (já sob a trava). Sem modelo aprovado: erro com o motivo. */
  private async enviarModeloAutomatico(c: Conversa, autorNome: string, op: OpcoesEnvioAutomatico, agora: Date): Promise<string> {
    semAutomaticoNaEquipe(c);
    const n = this.numeroDa(c);
    if (!op.finalidade || !this.d.modelosOficiais || !n.canal.enviarModelo) throw erroRequerModelo('esta mensagem ainda não pode usar modelo');
    const r = await this.d.modelosOficiais.resolver({ finalidade: op.finalidade, unidade: n.unidade, valores: { nome: c.nome, unidade: nomeUnidade(c.unidade) /* unidade-cliente */, ...op.valores } });
    if (!r.ok) throw erroRequerModelo(r.motivo);
    const m = r.modelo;
    if (String(m.categoria ?? '').toUpperCase() === 'MARKETING' && (await this.d.descadastrado?.(c.telefone).catch(() => false))) {
      throw Object.assign(new Error('A cliente pediu para não receber mais mensagens.'), { statusCode: 409, codigo: 'descadastrada' });
    }
    const envio: ModeloEnvio = { nome: m.nome, idioma: m.idioma, parametros: m.parametros };
    const texto = textoDoModelo(m.corpo, envio);
    const id = await this.enviarCom(c, texto, (x, para) => x.canal.enviarModelo!(x.canalId, para, envio), {
      modelo: true,
      oficial: { nome: m.nome, idioma: m.idioma, categoria: m.categoria },
      eco: { autor: 'ia', autorNome, em: agora },
    });
    await this.d.repo.adicionarMensagem({ conversaId: c.id, autor: 'ia', autorNome, texto, em: agora, idExterno: id });
    c.ultimaMensagemIa = agora;
    c.atualizadaEm = agora;
    return id;
  }

  /** api-oficial: o que o follow-up antigo da IA sabe para preencher o modelo (lembrete de 2 h: a hora do horário). */
  private valoresDaTarefa(t: Tarefa): ValoresVariaveis {
    if (t.tipo === 'lembrete_2h') return { hora: horaHHmm(new Date(t.quando.getTime() + 2 * 60 * 60_000)) };
    if (t.tipo === 'lembrete_vespera') {
      const p = partesBahia(new Date(t.quando.getTime() + DIA));
      return { data: `${String(p.dia).padStart(2, '0')}/${String(p.mes).padStart(2, '0')}` };
    }
    return {};
  }

  /**
   * Transmissão (src/transmissoes), já sob a trava da conversa: envia pelo canal da conversa (marcando o id como nosso,
   * para o eco não parecer a atendente), grava como mensagem automática e marca a conversa como respondida.
   * `modelo` = modelo aprovado da API oficial (passa fora da janela de 24 h). Quem chama grava a conversa.
   */
  async enviarTransmissao(c: Conversa, texto: string, envio: (n: NumeroConectado) => Promise<EnvioResultado>, autorNome: string, modelo: boolean, oficial?: { nome: string; idioma?: string }, porCanal?: string): Promise<string> {
    semAutomaticoNaEquipe(c);
    if (this.d.enviosParados?.()) throw new ErroEnviosParados();
    const agora = new Date(Math.max(this.agora().getTime(), c.ultimaMensagemCliente?.getTime() ?? 0));
    const id = await this.enviarCom(c, texto, envio, { modelo, eco: { autor: 'ia', autorNome, em: agora }, ...(oficial ? { oficial } : {}), ...(porCanal ? { porCanal } : {}) });
    await this.d.repo.adicionarMensagem({ conversaId: c.id, autor: 'ia', autorNome, texto, em: agora, idExterno: id });
    c.ultimaMensagemIa = agora;
    c.atualizadaEm = agora;
    return id;
  }

  /** Fluxos de mensagens: mostra "digitando…"/"gravando áudio…" para a cliente. Canal sem esse recurso: não faz nada. */
  async mostrarPresenca(conversaId: string, tipo: 'digitando' | 'gravando', segundos: number): Promise<void> {
    const c = await this.d.repo.buscarConversa(conversaId);
    if (!c || ehContatoEquipe(c)) return;
    const n = this.numeroDa(c);
    await n.canal.enviarPresenca?.(n.canalId, this.destino(c), tipo, segundos * 1000);
  }

  /** Foto/arquivo automático (bot), já sob a trava: envia, guarda o arquivo e grava como da IA (com `autorNome`). Quem chama grava a conversa. */
  async enviarMidiaAutomatico(c: Conversa, midia: MidiaEnvio, autorNome: string, op: { gravandoMs?: number; aoGravar?: (mensagemId: string) => void /* pix-sinal */ } = {}): Promise<string> {
    semAutomaticoNaEquipe(c);
    const n = this.numeroDa(c);
    if (!n.canal.enviarMidia) throw new Error('Este número ainda não envia arquivos pela Sintonia.');
    const agora = new Date(Math.max(this.agora().getTime(), c.ultimaMensagemCliente?.getTime() ?? 0));
    const legenda = midia.tipo === 'audio' ? undefined : midia.legenda?.trim() || undefined;
    const texto = textoDoAnexo(midia.tipo, legenda, midia.tipo === 'documento' ? midia.nomeArquivo : undefined);
    // dono 28/11: áudio da IA mostra "gravando áudio…" antes, pelo tempo de falar aquilo (como uma pessoa).
    if (midia.tipo === 'audio' && n.canal.enviarPresenca) {
      const ms = Math.max(2000, Math.min(20000, op.gravandoMs ?? 4000));
      void Promise.resolve(n.canal.enviarPresenca(n.canalId, this.destino(c), 'gravando', ms)).catch(() => undefined);
      await this.esperar(ms);
    }
    const id = await this.enviarCom(c, texto, (x, para) => x.canal.enviarMidia!(x.canalId, para, { ...midia, legenda }), { eco: { autor: 'ia', autorNome, em: agora } });
    const mensagemId = randomUUID();
    op.aoGravar?.(mensagemId); /* pix-sinal */
    const anexo: Anexo = { tipo: midia.tipo, mimetype: midia.mimetype, tamanho: midia.conteudo.length, situacao: 'pendente' };
    if (midia.nomeArquivo) anexo.nomeArquivo = midia.nomeArquivo;
    if (legenda) anexo.legenda = legenda;
    await this.d.repo.adicionarMensagem({ id: mensagemId, conversaId: c.id, autor: 'ia', autorNome, texto, em: agora, idExterno: id, anexo });
    await this.d.repo.guardarMidia(mensagemId, { conteudo: midia.conteudo });
    c.ultimaMensagemIa = agora;
    c.atualizadaEm = agora;
    return id;
  }

  /** dono 28/11: a última mensagem da cliente foi um áudio. */
  private async clienteMandouAudio(c: Conversa): Promise<boolean> {
    const ms = await this.d.repo.mensagens(c.id, 8).catch(() => []);
    const ultima = [...ms].reverse().find((m) => m.autor === 'cliente');
    return ultima?.anexo?.tipo === 'audio';
  }

  /** Troca a dona já sob a trava (automação). Quem chama grava a conversa. */
  async trocarDonaSobTrava(c: Conversa, para: { id: string; nome: string } | null, por: { id?: string; nome: string }, motivo: string): Promise<void> {
    if ((c.responsavelId ?? null) === (para?.id ?? null)) return;
    await this.trocarDona(c, para, por, motivo);
  }

  private async gancho(nome: string, fn: () => Promise<unknown> | undefined): Promise<void> {
    try {
      await fn();
    } catch (e) {
      this.log(`Falha no gancho ${nome}`, String(e));
    }
  }

  private async botConduz(c: Conversa): Promise<boolean> {
    if (!this.d.ganchos?.botNoControle) return false;
    try {
      return await this.d.ganchos.botNoControle(c);
    } catch (e) {
      this.log('Falha ao conferir o bot da conversa', String(e));
      return false;
    }
  }

  private async objetivoDe(c: Conversa): Promise<string | undefined> {
    if (!this.d.ganchos?.objetivoIa) return undefined;
    try {
      return await this.d.ganchos.objetivoIa(c);
    } catch (e) {
      this.log('Falha ao ler o objetivo da IA', String(e));
      return undefined;
    }
  }

  // ---------- relógio: reavaliações, lembretes e follow-ups ----------

  async tick(): Promise<void> {
    await this.conferirIncertos().catch((e) => this.log('Falha ao conferir envios sem confirmação', String(e)));
    const agora = this.agora();
    const tarefas = await this.d.repo.reivindicarTarefas(agora);
    // robustez: com a fila da IA, as reavaliações vão para ela (várias em paralelo, no limite da fila) e o relógio
    // não fica preso esperando uma IA de cada vez. Sem a fila, uma por vez, como sempre.
    const reavaliar = this.d.filaIa && 'executar' in this.d.filaIa ? (this.d.filaIa as { executar(id: string): Promise<void> }) : undefined;
    const paralelas: Promise<void>[] = [];
    for (const t of tarefas) {
      try {
        if (t.tipo === 'reavaliar' && reavaliar) paralelas.push(reavaliar.executar(t.conversaId));
        else if (t.tipo === 'reavaliar') await this.processar(t.conversaId);
        else await this.mutar(t.conversaId, (c) => this.enviarAtivo(t, c));
      } catch (e) {
        this.log('Falha ao executar tarefa', { tarefa: t, erro: String(e) });
        await this.d.repo.registrarEvento({ tipo: 'falha', conversaId: t.conversaId, em: agora, dados: { tarefa: t.tipo, erro: String(e) } });
      }
    }
    await Promise.all(paralelas);
  }

  /**
   * Eventos do dia. Com `visivel`, só os das conversas que a pessoa pode ver
   * (eventos sem conversa, como falhas gerais, ficam de fora).
   */
  private async eventosDoDia(dia: Date, visivel?: (c: Conversa) => boolean, ocultar?: Set<string>): Promise<{ eventos: Evento[]; conversas: Conversa[] }> {
    const p = partesBahia(dia);
    const inicio = bahia(p.ano, p.mes, p.dia);
    // robustez: só as conversas dos eventos do dia (antes: as 500 mais recentes; as outras sumiam do relatório).
    const brutos = await this.d.repo.eventosEntre(inicio, new Date(inicio.getTime() + DIA));
    const todas = await this.d.repo.listarConversas({ ids: [...new Set(brutos.flatMap((e) => (e.conversaId ? [e.conversaId] : [])))] });
    // `ocultar`: conversas que não entram (as de demonstração, no relatório que sai pelo WhatsApp às 20h).
    const todos = ocultar?.size ? brutos.filter((e) => !e.conversaId || !ocultar.has(e.conversaId)) : brutos;
    const conversas = ocultar?.size ? todas.filter((c) => !ocultar.has(c.id)) : todas;
    if (!visivel) return { eventos: todos, conversas };
    const vistas = conversas.filter(visivel);
    const ids = new Set(vistas.map((c) => c.id));
    return { eventos: todos.filter((e) => e.conversaId && ids.has(e.conversaId)), conversas: vistas };
  }

  /** Números do dia (painel do gestor). */
  async resumoDoDia(dia: Date, visivel?: (c: Conversa) => boolean) {
    return resumir((await this.eventosDoDia(dia, visivel)).eventos);
  }

  /** Texto do relatório do dia (o envio às 20h fica no index). */
  async relatorioDoDia(dia: Date, visivel?: (c: Conversa) => boolean, ocultar?: Set<string>): Promise<string> {
    const { eventos, conversas } = await this.eventosDoDia(dia, visivel, ocultar);
    const hoje = new Set(eventos.filter((e) => e.tipo === 'mensagem_cliente').map((e) => e.conversaId));
    const semAgendar = conversas.filter((c) => hoje.has(c.id) && c.etapa !== 'agendada' && c.etapa !== 'confirmacao' && c.etapa !== 'compareceu').length;
    return textoRelatorio(resumir(eventos), dia, semAgendar);
  }

  // ---------- núcleo ----------

  /**
   * Roda `fn` com a conversa mais nova, sob a trava dela. Retorna undefined se a conversa não existe.
   * Nunca chamar `processar` de dentro (a trava não é reentrante).
   */
  private mutar<T>(conversaId: string, fn: (c: Conversa) => Promise<T>): Promise<T | undefined> {
    return this.trava.comTrava(conversaId, async () => {
      const c = await this.d.repo.buscarConversa(conversaId);
      return c ? fn(c) : undefined;
    });
  }

  /** Uma conversa por vez: mensagens em sequência não geram respostas cruzadas. */
  /** Pensa a resposta (IA) para a conversa agora. Usado pela fila da IA (src/app/fila-ia.ts). */
  async pensar(conversaId: string): Promise<void> {
    await this.processar(conversaId);
  }

  private async processar(conversaId: string): Promise<void> {
    try {
      try {
        await this.vezDaIa.comTrava(conversaId, () => this.processarAgora(conversaId));
      } finally {
        this.iaDigitando.delete(conversaId); // dono 01/12: terminou (respondeu, desistiu ou falhou): some o "digitando…"
      }
      this.falhasIa.delete(conversaId);
    } catch (e) {
      // robustez: chave da IA ausente ou recusada (401): não adianta tentar de novo nem chamar a IA na próxima
      // mensagem. Pausa a IA por 15 min (todas as conversas ficam para a equipe), com UM aviso no log e um evento,
      // em vez de "Falha ao processar AuthenticationError 401" a cada mensagem recebida.
      if ((e as { codigo?: string }).codigo === 'sem_chave' || (e as { status?: number }).status === 401) {
        this.falhasIa.delete(conversaId);
        const jaPausada = this.iaRecusadaAte > this.agora().getTime();
        this.iaRecusadaAte = this.agora().getTime() + PAUSA_IA_RECUSADA_MS;
        if (!jaPausada) {
          this.log('A IA recusou a chave (confira em Conexões); a IA fica pausada por 15 min e as conversas ficam com a equipe', String((e as Error)?.message ?? e).slice(0, 200));
          await this.d.repo.registrarEvento({ tipo: 'falha', conversaId, em: this.agora(), dados: { etapa: 'processar', erro: 'chave da IA recusada (401)', pausaMin: PAUSA_IA_RECUSADA_MS / 60_000 } }).catch(() => undefined);
          // ia-completa: a equipe fica sabendo (uma vez por pausa) que as conversas estão com ela.
          const c = await this.d.repo.buscarConversa(conversaId).catch(() => undefined);
          if (c) await this.d.avisarEquipe?.('A IA está pausada: a chave da IA foi recusada. Confira a chave em Mais › Conexões. Enquanto isso, as conversas ficam com a equipe.', c)?.catch(() => undefined);
        }
        return;
      }
      // A mensagem já está salva; a falha foi ao pensar ou enviar (IA fora, WhatsApp fora).
      this.log('Falha ao processar', String(e));
      await this.d.repo.registrarEvento({ tipo: 'falha', conversaId, em: this.agora(), dados: { etapa: 'processar', erro: String(e) } }).catch(() => undefined);
      // robustez: novas tentativas com espera crescente (2, 4, 8, 16, 30 min) e teto; depois desiste e a conversa
      // fica para a equipe (a próxima mensagem da cliente recomeça a contagem).
      const falhas = (this.falhasIa.get(conversaId) ?? 0) + 1;
      if (falhas > MAX_FALHAS_IA) {
        this.falhasIa.delete(conversaId);
        this.log(`A IA falhou ${MAX_FALHAS_IA} vezes seguidas nesta conversa; ela fica para a equipe`, conversaId);
        await this.d.repo.registrarEvento({ tipo: 'falha', conversaId, em: this.agora(), dados: { etapa: 'processar', erro: 'IA desistiu depois de várias falhas', desistiu: true } }).catch(() => undefined);
        // ia-completa: a conversa não fica esquecida: etiqueta "precisa da equipe" e aviso (o modo não muda: a próxima
        // mensagem da cliente ainda tenta a IA de novo).
        this.naoEnviadas.delete(conversaId);
        await this.mutar(conversaId, async (c) => {
          if (!c.etiquetas.includes('precisa da equipe')) c.etiquetas.push('precisa da equipe');
          await this.d.repo.salvarConversa(c);
          await this.d.avisarEquipe?.(`A IA não conseguiu responder ${nomeOuTelefone(c.nome, c.telefone)} (${unidadeDe(c.unidade).nome}) depois de várias tentativas. Alguém da equipe pode responder?`, c)?.catch(() => undefined);
        }).catch(() => undefined);
        return;
      }
      if (this.falhasIa.size > 5000) this.falhasIa.clear();
      this.falhasIa.set(conversaId, falhas);
      await this.reavaliarEm(conversaId, new Date(this.agora().getTime() + esperaFalhaIa(falhas)));
    }
  }

  /** perdas-saude: até quando a IA está pausada por chave recusada (painel de saúde); null = não está. */
  iaPausadaAte(): Date | null {
    return this.iaRecusadaAte > this.agora().getTime() ? new Date(this.iaRecusadaAte) : null;
  }

  /** robustez: a chave da IA mudou em Conexões: tira a pausa (a próxima mensagem já tenta com a chave nova). */
  liberarIa(): void {
    this.iaRecusadaAte = 0;
  }

  /** robustez: quantas falhas seguidas da IA esta conversa tem (testes e painel). */
  falhasDaIa(conversaId: string): number {
    return this.falhasIa.get(conversaId) ?? 0;
  }

  /**
   * robustez: a IA pensa FORA da trava da conversa (antes segurava a trava os ~8 s da IA, e a mensagem seguinte da
   * mesma cliente, a resposta da atendente e as automações ficavam esperando). Só a parte de enviar e gravar é feita
   * sob a trava, relendo a conversa: se chegou mensagem nova enquanto a IA pensava, pensa de novo com tudo; se a
   * equipe assumiu, não atropela. Dentro do mesmo processo, a mesma conversa é pensada uma vez por vez (`vezDaIa`).
   */
  private async processarAgora(conversaId: string): Promise<void> {
    const { regras } = await this.configAgora();
    for (let rodada = 0; rodada < 4; rodada++) {
      // Lê e decide sob a trava (rápido): o que já estava esperando a conversa (bot, automação, resposta da equipe)
      // termina antes, e a IA nem é chamada se a mensagem já foi respondida.
      let c = await this.trava.comTrava(conversaId, () => this.d.repo.buscarConversa(conversaId));
      if (!c) return;
      if (ehContatoEquipe(c)) return; // contato-equipe: a IA não responde quem é da equipe
      // ia-completa: resposta que já estava pronta e não saiu (WhatsApp fora): só reenvia, sem pensar de novo.
      if (await this.reenviarPendente(c)) return;
      const agora = this.agora();
      let decisao = decidirQuemResponde(c, unidadeDe(c.unidade), agora, regras);

      if (decisao.acao === 'nada') return;
      if (await this.botConduz(c)) return;
      // disputa: lead esperando alguém puxar (a IA espera o prazo) ou prazo vencido (a IA puxa e responde).
      if (this.d.disputa && decisao.acao !== 'aguardar' && (await this.temIa(c))) {
        const vez = await this.d.disputa.vezDaIa(c, decisao, agora).catch((e) => (this.log('Disputa: falha ao decidir a vez da IA', String(e)), 'seguir' as const));
        if (vez === 'parar') return;
        if (typeof vez === 'object') {
          await this.reavaliarEm(c.id, vez.esperarAte);
          return;
        }
        if (vez === 'ia_puxa') {
          const puxou = await this.mutar(c.id, (x) => this.d.disputa!.iaPuxar(x, this.agora()));
          const nova = await this.trava.comTrava(conversaId, () => this.d.repo.buscarConversa(conversaId));
          if (!nova) return;
          c = nova;
          decisao = decidirQuemResponde(c, unidadeDe(c.unidade), this.agora(), regras);
          if (decisao.acao === 'nada') return;
          if (!puxou) this.log('Disputa: alguém puxou o lead antes da IA', conversaId);
        }
      }
      if (decisao.acao === 'aguardar') {
        await this.reavaliarEm(c.id, decisao.reavaliarEm);
        return;
      }
      // robustez: sem chave da IA (ou IA desligada), não chama nem reagenda: a conversa fica para a equipe.
      if (!(await this.temIa(c))) return;
      // serena-chave: chegou durante a pausa e já passou de 30 min: fica com a equipe.
      if (!this.pedidoDePessoa.has(c.id) && this.d.respostaVencida?.(c, agora)) return; // dono 01/12: pedido de uma pessoa vale

      // ia-completa: várias mensagens seguidas viram uma resposta só (espera a cliente parar de digitar).
      if (this.d.juntarMs) {
        const juntada = await this.esperarSilencio(c);
        if (!juntada) return;
        c = juntada;
        decisao = decidirQuemResponde(c, unidadeDe(c.unidade), this.agora(), regras);
        if (decisao.acao !== 'ia_responde' && decisao.acao !== 'sugerir') continue;
      }

      const modo = decisao.acao === 'sugerir' ? 'sugerir' : 'responder';
      if (modo === 'responder') this.iaDigitando.set(c.id, Date.now() + 120_000); // dono 01/12: "Serena está digitando…" na tela
      // ia-completa: limite de uso da IA por conversa por dia.
      if (await this.limiteDeCusto(c, modo)) return;

      const marco = c.ultimaMensagemCliente?.getTime();
      const apagadas = (await this.d.apagadasParaTodos?.(c.id).catch(() => undefined)) ?? new Set<string>();
      const semApagadas = (l: import('../domain.js').Mensagem[]) => desdeOReset(apagadas.size ? l.filter((m) => !apagadas.has(m.id)) : l); // dono 28/11: /reset
      let mensagens = semApagadas(await this.d.repo.mensagens(c.id));
      // ia-completa: áudio transcrito e foto como imagem; mídia que acabou de chegar e ainda baixa: espera um pouco.
      let percepcao: Percepcao | undefined;
      if (this.d.percepcao) {
        const limite = this.agora().getTime() + JUNTAR_MAX_MS;
        for (;;) {
          const r = await this.d.percepcao.preparar(c, mensagens, this.agora()).catch(() => undefined);
          percepcao = r?.percepcao;
          if (!r?.esperar || this.agora().getTime() >= limite) break;
          await this.esperar(5_000);
          mensagens = semApagadas(await this.d.repo.mensagens(c.id));
        }
      }
      const atual = c;
      const continuar = async (): Promise<boolean> => {
        const d = await this.d.repo.buscarConversa(atual.id).catch(() => undefined);
        if (!d) return false;
        if (d.ultimaMensagemCliente?.getTime() !== marco) return false;
        return modo !== 'responder' || decidirQuemResponde(d, unidadeDe(d.unidade), this.agora(), regras).acao === 'ia_responde';
      };
      // dono 28/11: a cliente vê "digitando…" enquanto a IA pensa (não espera o aviso).
      if (modo === 'responder') {
        const num = this.numeroDa(c);
        void Promise.resolve(num.canal.enviarPresenca?.(num.canalId, this.destino(c), 'digitando', 12_000)).catch(() => undefined);
      }
      const reiniciada = (await this.d.repo.mensagens(c.id)).some((m) => m.autor === 'sistema' && m.texto === MARCA_RESET); // dono 01/12: /restart
      const r = await this.d.agente.executar({
        conversa: c,
        mensagens,
        reiniciada,
        agora,
        modo,
        tagsDisponiveis: await this.tagsParaIa(),
        ...(modo === 'responder' ? await this.pixParaIa(c) : {}), /* pix-sinal */
        objetivo: await this.objetivoDe(c),
        ...(percepcao?.size ? { percepcao } : {}),
        ...(await this.equipeDe(c)),
        continuar,
      });

      const resultado = await this.trava.comTrava(conversaId, async (): Promise<'fim' | 'de_novo'> => {
        // Chegou mensagem nova enquanto a IA pensava: descarta e pensa de novo com tudo.
        const depois = await this.d.repo.buscarConversa(c!.id);
        if (!depois) return 'fim';
        if (depois.ultimaMensagemCliente?.getTime() !== marco) {
          // ia-completa: o que a IA já fez na agenda vale (e fica anotado para a próxima resposta saber).
          await this.aplicarFatos(depois, r.acoes, 'chegou mensagem nova antes de a IA responder');
          return 'de_novo';
        }
        // A equipe assumiu enquanto a IA pensava: não atropela.
        if (modo === 'responder' && decidirQuemResponde(depois, unidadeDe(depois.unidade), this.agora(), regras).acao !== 'ia_responde') {
          await this.aplicarFatos(depois, r.acoes, 'a equipe assumiu a conversa antes de a IA responder');
          return 'fim';
        }
        if (r.interrompida) {
          await this.aplicarFatos(depois, r.acoes, 'a resposta foi interrompida');
          return 'de_novo';
        }

        if (decisao.acao === 'sugerir') {
          await this.d.repo.guardarSugestao(depois.id, sanitizadorDoJeito(await this.jeito())(semSeparador(r.texto))); // pergunta-bonita: a sugestão vira uma mensagem só
          await this.aplicarAcoes(depois, r.acoes, 'ia');
          await this.d.repo.salvarConversa(depois);
          await this.evento('sugestao_gerada', depois);
          await this.reavaliarEm(depois.id, decisao.reavaliarEm);
          return 'fim';
        }

        if (!r.texto.trim()) {
          // Agente que só organiza o CRM (sem "responder"): aplica as ações e não envia nada.
          await this.aplicarAcoes(depois, r.acoes, 'ia');
          await this.d.repo.salvarConversa(depois);
          return 'fim';
        }
        const enviadoEm = this.agora();
        const espera = this.tempoDeResposta(depois, enviadoEm);
        // ia-completa: sem markdown e em até 3 mensagens curtas.
        const partes = partirParaWhatsApp(r.texto, LIMITE_MENSAGEM, (await this.jeito()).mensagens.maxMensagens); // serena-config
        const enviadas = await this.enviarPartes(depois, partes, enviadoEm);
        const usadas = Sintonia.usadas(enviadas);
        // aud-ia: só a parte sem confirmação ("tempo esgotado") e era a última: conta como respondida, sem reenvio.
        if (enviadas.erro && usadas < partes.length) {
          // ia-completa: o WhatsApp não aceitou (desconectado). O que a IA fez vale; a resposta espera para ser reenviada.
          // aud-ia: a parte sem confirmação fica de fora (pode ter saído); só as que nem foram tentadas esperam.
          this.naoEnviadas.set(depois.id, { partes: partes.slice(usadas), marco, criadaEm: enviadoEm.getTime() });
          if (usadas > 0) {
            depois.ultimaMensagemIa = enviadoEm;
            depois.atualizadaEm = enviadoEm;
            await this.primeiraResposta(depois, 'ia');
          }
          if (decisao.assumiu) depois.modo = 'ia';
          await this.aplicarAcoes(depois, r.acoes, 'ia');
          await this.d.repo.salvarConversa(depois);
          throw enviadas.erro;
        }
        depois.ultimaMensagemIa = enviadoEm;
        depois.atualizadaEm = enviadoEm;
        await this.primeiraResposta(depois, 'ia');
        if (decisao.assumiu) {
          depois.modo = 'ia';
          await this.evento('ia_assumiu', depois, { motivo: decisao.motivo });
        }
        // tabela-fim: a confirmação saiu; a imagem da tabela vai logo depois (garantido pelo sistema).
        await this.aplicarAcoes(depois, await this.comTabelaDoAgendamento(depois, r.acoes), 'ia');
        await this.d.repo.salvarConversa(depois);
        await this.evento('ia_respondeu', depois, espera === undefined ? undefined : { tempoRespostaMs: espera });
        await this.d.repo.cancelarTarefas(depois.id, ['reavaliar']);
        await this.programarFollowups(depois, enviadoEm);
        return 'fim';
      });
      if (resultado === 'fim') return;
    }
    // ia-completa: a cliente não parou de escrever em 4 rodadas: tenta de novo em 30 s (nunca fica sem resposta).
    await this.reavaliarEm(conversaId, new Date(this.agora().getTime() + 30_000));
  }

  /** ia-completa: espera a cliente parar de mandar mensagens (juntarMs de silêncio, no máximo JUNTAR_MAX_MS). */
  private async esperarSilencio(c: Conversa): Promise<Conversa | undefined> {
    const juntar = this.d.juntarMs ?? 0;
    const limite = this.agora().getTime() + JUNTAR_MAX_MS;
    let atual = c;
    for (;;) {
      const falta = Math.min((atual.ultimaMensagemCliente?.getTime() ?? 0) + juntar, limite) - this.agora().getTime();
      if (falta <= 0) return atual;
      await this.esperar(falta);
      const d = await this.d.repo.buscarConversa(c.id);
      if (!d) return undefined;
      atual = d;
    }
  }

  /** serena-config: o Jeito de atender agora (sem ou com falha: o padrão). */
  private async jeito(): Promise<JeitoAtender> {
    if (!this.d.jeitoAtender) return JEITO_PADRAO;
    try {
      return await this.d.jeitoAtender();
    } catch {
      return JEITO_PADRAO;
    }
  }

  /** Assinatura da IA (dono 21/11): "*Serena:*" antes da 1ª parte ou "_Serena_" depois da última. Desligada: igual. */
  private async assinarPartes(partes: string[]): Promise<string[]> {
    if (!partes.length || !this.d.assinaturaIa) return partes;
    let a: { ligada: boolean; texto: string; posicao: 'inicio' | 'fim' };
    try { a = await this.d.assinaturaIa(); } catch { return partes; }
    const quem = (a?.texto || '').replace(/[*_~]/g, '').trim();
    if (!a?.ligada || !quem) return partes;
    const saida = [...partes];
    if (a.posicao === 'fim') saida[saida.length - 1] = `${saida[saida.length - 1]}\n\n_${quem}_`;
    else if (!saida[0]!.startsWith(`*${quem}:*`)) saida[0] = `*${quem}:*\n${saida[0]}`;
    return saida;
  }

  /**
   * ia-completa: envia as partes da resposta em ordem. Para na primeira que falhar e devolve quantas saíram e o erro
   * (as que saíram ficam gravadas na conversa).
   */
  private async enviarPartes(c: Conversa, partes: string[], em: Date): Promise<{ n: number; erro?: unknown; incerta?: boolean }> {
    const semEmoji = sanitizadorDoJeito(await this.jeito()); // serena-config: os emojis permitidos no Jeito de atender
    partes = (await this.assinarPartes(partes)).map(semEmoji).filter((t) => t.trim()); // dono 28/11: nada de emoji de rosto
    // dono 28/11: a cliente mandou áudio → a IA responde em áudio (voz grátis do servidor), se for uma resposta curta
    // e sem link nem a confirmação do agendamento (essa fica em texto). Qualquer falha: segue em texto.
    if (this.d.voz && partes.length) {
      const junto = partes.join(' ');
      if (junto.length <= 450 && !/https?:\/\//.test(junto) && !/Agendamento confirmado/i.test(junto) && (await this.clienteMandouAudio(c))) {
        try {
          const a = await this.d.voz.falar(junto);
          await this.enviarMidiaAutomatico(c, { tipo: 'audio', conteudo: a.conteudo, mimetype: a.mimetype, nomeArquivo: a.mimetype.includes('ogg') ? 'audio.ogg' : a.mimetype.includes('wav') ? 'audio.wav' : 'audio.mp3' }, 'IA da Sintonia', { gravandoMs: pausaGravando(junto) });
          return { n: partes.length };
        } catch (e) {
          this.log('Áudio da IA não saiu; a resposta vai em texto', String(e).slice(0, 200));
        }
      }
    }
    let n = 0;
    // dono 01/12: no QR Code, alguns segundos "lendo" a mensagem dela antes de começar a digitar.
    const qr = this.d.humanizarQr && this.d.pausaEntrePartes && this.numeroDa(c).canal.tipo === 'evolution' ? this.d.humanizarQr : undefined;
    if (qr && partes.length) await this.esperar(Math.max(0, Math.min(5000, qr.leituraMs())));
    for (const texto of partes) {
      // dono 28/11: antes de cada mensagem (a primeira também), "digitando…" pelo tempo de escrever aquela mensagem (como uma pessoa).
      const base = this.d.pausaEntrePartes ? this.d.pausaEntrePartes(texto) : 0;
      const pausa = Math.round(Math.max(0, Math.min(qr ? 9000 : 8000, qr ? base * qr.variacao() : base)));
      if (pausa > 0) {
        const num = this.numeroDa(c);
        void Promise.resolve(num.canal.enviarPresenca?.(num.canalId, this.destino(c), 'digitando', pausa)).catch(() => undefined); // dono 28/11: não espera em dobro
        await this.esperar(pausa);
      }
      // Cada parte 1 ms depois da anterior: a ordem na tela é a ordem em que saíram.
      const emParte = new Date(em.getTime() + n);
      try {
        const id = await this.enviar(c, texto, { autor: 'ia', em: emParte });
        await this.d.repo.adicionarMensagem({ conversaId: c.id, autor: 'ia', texto, em: emParte, idExterno: id });
        n++;
      } catch (erro) {
        // aud-ia: "tempo esgotado" = pode ter saído. Essa parte nunca é reenviada (o eco grava; sem eco, fica aviso).
        return { n, erro, incerta: (erro as { codigo?: string }).codigo === 'incerto' };
      }
    }
    return { n };
  }

  /** aud-ia: partes já resolvidas (saíram, ou ficaram sem confirmação e não podem ser reenviadas). */
  private static usadas(e: { n: number; incerta?: boolean }): number {
    return e.n + (e.incerta ? 1 : 0);
  }

  /**
   * ia-completa: reenvia a resposta que não saiu, se a conversa ainda está como estava (a cliente não escreveu de
   * novo e a equipe não respondeu). Devolve true se tratou a conversa (enviou ou falhou de novo).
   */
  private async reenviarPendente(c: Conversa): Promise<boolean> {
    const p = this.naoEnviadas.get(c.id);
    if (!p) return false;
    // aud-ia: com folga (o eco do celular vem em segundos cortados): mensagem da equipe no mesmo instante também barra.
    const valeAinda = c.ultimaMensagemCliente?.getTime() === p.marco && (c.ultimaMensagemEquipe?.getTime() ?? 0) < p.criadaEm - FOLGA_ECO_MS;
    if (!valeAinda) {
      this.naoEnviadas.delete(c.id);
      return false;
    }
    const r = await this.trava.comTrava(c.id, async () => {
      const d = await this.d.repo.buscarConversa(c.id);
      if (!d) return { n: 0 };
      const em = this.agora();
      const e = await this.enviarPartes(d, p.partes, em);
      const usadas = Sintonia.usadas(e);
      if (usadas > 0) {
        d.ultimaMensagemIa = em;
        d.atualizadaEm = em;
        await this.primeiraResposta(d, 'ia');
        await this.d.repo.salvarConversa(d);
      }
      if (e.erro && usadas < p.partes.length) {
        p.partes = p.partes.slice(usadas);
        return e;
      }
      this.naoEnviadas.delete(c.id);
      await this.evento('ia_respondeu', d, { reenvio: true });
      await this.d.repo.cancelarTarefas(d.id, ['reavaliar']);
      await this.programarFollowups(d, em);
      return { n: usadas };
    });
    if (r.erro) throw r.erro;
    return true;
  }

  /**
   * ia-completa: a IA pensou mas a resposta não vai sair (mensagem nova ou a equipe assumiu). O que ela já fez na
   * agenda (agendou, remarcou, cancelou) aconteceu de verdade: entra no CRM e fica anotado na conversa.
   */
  private async aplicarFatos(c: Conversa, acoes: AcaoAgente[], porque: string): Promise<void> {
    const fatos = acoes.filter((a) => FATOS.includes(a.tipo));
    if (!fatos.length) return;
    await this.aplicarAcoes(c, fatos, 'ia');
    for (const a of fatos) {
      if (a.tipo === 'agendou') await this.nota(c, `IA marcou ${a.agendamento.servico} em ${diaHora(a.agendamento.inicio)} (${porque}; a cliente ainda não recebeu a confirmação).`);
    }
    await this.d.repo.salvarConversa(c);
  }

  /** ia-completa: limite de uso por conversa. Devolve true se a IA não deve ser chamada agora. */
  private async limiteDeCusto(c: Conversa, modo: 'responder' | 'sugerir'): Promise<boolean> {
    const g = this.d.guardaCusto;
    if (!g) return false;
    const sit = g.situacao(c.id);
    if (sit === 'perto' && g.primeiroAviso(c.id, 'perto')) {
      await this.d.repo.registrarEvento({ tipo: 'falha', conversaId: c.id, unidade: c.unidade, em: this.agora(), dados: { etapa: 'custo', aviso: 'A IA já usou 80% do limite desta conversa hoje.' } }).catch(() => undefined);
    }
    if (sit !== 'estourou') return false;
    if (!g.primeiroAviso(c.id, 'estourou')) return true;
    // Primeira vez que estoura no dia: a conversa vai para a equipe, com aviso; a cliente recebe a mensagem de passagem.
    await this.mutar(c.id, async (d) => {
      if (modo === 'responder' && d.modo !== 'humano') {
        const em = this.agora();
        const e = await this.enviarPartes(d, [textoPassagem((await this.equipeDe(d)).equipe)], em);
        if (Sintonia.usadas(e)) d.ultimaMensagemIa = em;
      }
      await this.aplicarAcoes(d, [{ tipo: 'passar_para_humano', motivo: 'A IA chegou ao limite de uso desta conversa hoje (proteção de custo).' }], 'ia');
      await this.d.repo.salvarConversa(d);
    });
    return true;
  }

  /** ia-completa: o que a IA sabe da equipe agora (falha = segue sem). */
  private async equipeDe(c: Conversa): Promise<{ equipe?: { texto: string; disponiveis: number; responsavelDisponivel: boolean | null } }> {
    if (!this.d.equipeAgora) return {};
    const e = await this.d.equipeAgora(c).catch(() => undefined);
    return e ? { equipe: e } : {};
  }

  /** ia-completa: nota interna na conversa (a equipe vê; a IA lê nas próximas respostas). */
  private async nota(c: Conversa, texto: string): Promise<void> {
    await this.d.repo
      .adicionarMensagem({ conversaId: c.id, autor: 'sistema', texto: `${PREFIXO_NOTA_IA}${texto}`, em: this.agora() })
      .catch((e) => this.log('Falha ao anotar na conversa', String(e)));
  }

  private async enviarAtivo(t: Tarefa, c: Conversa): Promise<void> {
    if (c.modo === 'humano' || t.tipo === 'reavaliar') return;
    if (ehContatoEquipe(c)) return; // contato-equipe: nada de follow-up ou lembrete da IA
    if (this.d.enviosParados?.()) return; // parar-envios
    // followup-minutos: com "Não respondeu" ligado no Follow-up, os follow-ups fixos antigos que já estavam na fila não saem (nada em dobro).
    if (FOLLOWUPS.includes(t.tipo) && !(await this.motorDe(c)).followups) return;
    if (await this.botConduz(c)) return;
    // robustez: follow-up e lembrete da IA sem chave: não chama a IA (nada sai).
    if (!(await this.temIa(c))) return;
    // ia-completa: conversa que já estourou o limite de uso da IA hoje não recebe mensagem automática da IA.
    if (this.d.guardaCusto?.situacao(c.id) === 'estourou') return;
    const numero = this.numeroDa(c);
    // Na API oficial, mensagem ativa fora da janela de 24h exige modelo aprovado (Fase 3).
    if (TIPOS_COM_JANELA_24H.includes(numero.canal.tipo)) {
      if (!this.janelaDa(c).aberta) {
        // api-oficial: no número oficial, sai o modelo aprovado ligado a este envio (sem a IA escrever).
        if (numero.canal.tipo === 'meta' && this.d.modelosOficiais) {
          try {
            await this.enviarModeloAutomatico(c, 'Follow-up', { finalidade: `ia:${t.tipo}`, valores: this.valoresDaTarefa(t) }, this.agora());
            if (t.tipo === 'followup_3d') await this.moverFunil(c, { tipo: 'followups_esgotados' });
            await this.d.repo.salvarConversa(c);
            await this.evento('envio_ativo', c, { tipo: t.tipo, modelo: true });
          } catch (e) {
            await this.d.repo.registrarEvento({ tipo: 'falha', conversaId: c.id, em: this.agora(), dados: { tarefa: t.tipo, erro: (e as Error).message } });
          }
          return;
        }
        await this.d.repo.registrarEvento({ tipo: 'falha', conversaId: c.id, em: this.agora(), dados: { tarefa: t.tipo, erro: 'requer modelo aprovado pela Meta' } });
        return;
      }
    }
    const todas = await this.d.repo.mensagens(c.id);
    const mensagens = desdeOReset(todas); // dono 28/11: /reset
    const r = await this.d.agente.executar({
      conversa: c,
      mensagens,
      reiniciada: mensagens.length !== todas.length,
      agora: this.agora(),
      modo: 'responder',
      tipoAtivo: t.tipo,
      tagsDisponiveis: await this.tagsParaIa(),
      objetivo: await this.objetivoDe(c),
      ...(await this.equipeDe(c)),
    });
    if (!r.texto.trim()) {
      await this.aplicarAcoes(c, r.acoes, 'ia');
      await this.d.repo.salvarConversa(c);
      return;
    }
    const enviadoEm = this.agora();
    // ia-completa: sem markdown e em até 3 mensagens; nada saiu = erro (o relógio registra a falha).
    const e = await this.enviarPartes(c, partirParaWhatsApp(r.texto, LIMITE_MENSAGEM, (await this.jeito()).mensagens.maxMensagens), enviadoEm);
    if (!e.n && e.erro) throw e.erro;
    c.ultimaMensagemIa = enviadoEm;
    await this.primeiraResposta(c, 'ia');
    await this.aplicarAcoes(c, r.acoes, 'ia');
    if (t.tipo === 'followup_3d') await this.moverFunil(c, { tipo: 'followups_esgotados' });
    await this.d.repo.salvarConversa(c);
    await this.evento('envio_ativo', c, { tipo: t.tipo });
  }

  /**
   * tabela-fim (dono 28/11): a IA agendou (para a própria cliente) e a confirmação já saiu: junta o envio da imagem da
   * tabela (cliente nova ou quem já era cliente, config da IA da empresa). Uma vez por resposta; se a IA já mandou
   * uma tabela nesta resposta, não repete. Sem imagem cadastrada: só fica no log (a IA já mandou o resumo).
   */
  private async comTabelaDoAgendamento(c: Conversa, acoes: AcaoAgente[]): Promise<AcaoAgente[]> {
    const ag = acoes.find((a): a is Extract<AcaoAgente, { tipo: 'agendou' }> => a.tipo === 'agendou' && !a.paraOutraPessoa);
    const crm = this.d.crmIa;
    if (!ag || !crm?.documentos || !this.d.tabelasAgendamento) return acoes;
    try {
      const [nomes, docs] = await Promise.all([this.d.tabelasAgendamento(), crm.documentos()]);
      const tabelas = new Set(docs.filter((d) => d.categoria === 'tabela').map((d) => d.id));
      const d = tabelaDoAgendamento(docs, nomes, Boolean(ag.clienteNova));
      if (acoes.some((a) => a.tipo === 'enviar_arquivo' && a.origem === 'documento' && (tabelas.has(a.id) || a.id === d?.id))) return acoes;
      if (!d) {
        const nome = (ag.clienteNova ? nomes.clienteNova : nomes.jaCliente) || '(sem nome configurado)';
        this.log('Agendamento sem imagem da tabela para mandar', { conversa: c.id, tabela: nome, clienteNova: Boolean(ag.clienteNova) });
        return acoes;
      }
      return [...acoes, { tipo: 'enviar_arquivo', origem: 'documento', id: d.id, nome: d.nome, legenda: null }];
    } catch (e) {
      this.log('Falha ao achar a tabela do agendamento', String(e));
      return acoes;
    }
  }

  private async aplicarAcoes(c: Conversa, acoes: AcaoAgente[], autor: 'ia' | 'equipe', atendente?: string, atendenteId?: string): Promise<void> {
    for (const a of acoes) {
      if (a.tipo === 'marcar_tag' && autor === 'ia') {
        // Só tags que existem e só com a opção ligada (conferido de novo aqui, não só na ferramenta).
        const tag = await this.d.tagsIa?.aplicar(c, a.nome).catch((e) => {
          this.log('Falha ao marcar tag da IA', String(e));
          return undefined;
        });
        if (tag) await this.evento('tag_marcada', c, { tagId: tag.id, nome: tag.nome, por: 'IA' });
      }
      if (a.tipo === 'etapa') await this.moverFunil(c, { tipo: 'ia_classificou', etapa: a.etapa }, a.motivo);
      /* pix-sinal: a IA cobrou o sinal: o texto e o código saem agora, depois da resposta dela */
      if (a.tipo === 'cobrar_pix' && autor === 'ia' && this.d.pixIa) {
        await this.d.pixIa
          .cobrar(c, a, {
            texto: async (t, id) => void (await this.enviarAutomatico(c, t, 'IA', { mensagemId: id, resposta: true })),
            imagem: async (png, legenda) => {
              let id = '';
              await this.enviarMidiaAutomatico(c, { tipo: 'imagem', conteudo: png, mimetype: 'image/png', nomeArquivo: 'pix-qrcode.png', legenda }, 'IA', { aoGravar: (m) => (id = m) });
              return id;
            },
          })
          .catch(async (e) => {
            this.log('Falha ao mandar o Pix do sinal (IA)', String(e));
            await this.nota(c, `IA tentou mandar o Pix do sinal e não conseguiu (${String((e as Error)?.message ?? e).slice(0, 120)}).`);
          });
      }
      if (a.tipo === 'nome' && autor === 'ia') c.nome = a.nome; // dono 28/11: a cliente disse/corrigiu o nome
      // unidade-cliente: a cliente escolheu a unidade (a IA perguntou "Para qual unidade…"): a conversa passa para ela.
      if (a.tipo === 'unidade') await this.mudarUnidade(c, a.unidade, { nome: 'IA' }, 'cliente_escolheu', true);
      if (a.tipo === 'agendou') {
        if (!a.paraOutraPessoa) c.trinksClienteId = a.clienteTrinksId; // serena-regras: horário de outra pessoa não troca o cadastro dela
        // unidade-cliente: agendou = a conversa vai para a unidade do horário (horário de outra pessoa só define se ainda não tinha).
        if (!a.paraOutraPessoa || !temUnidade(c.unidade)) await this.mudarUnidade(c, a.agendamento.unidade, { nome: autor === 'ia' ? 'IA' : (atendente ?? 'Equipe'), ...(atendenteId ? { id: atendenteId } : {}) }, 'agendamento', true);
        await this.moverFunil(c, { tipo: 'agendamento_criado' }, undefined, a.agendamento.unidade);
        await this.d.repo.cancelarTarefas(c.id, FOLLOWUPS);
        if ((await this.motorDe(c)).lembretes) {
          for (const l of lembretesDoAgendamento(a.agendamento.inicio, this.agora())) {
            await this.d.repo.programar({ conversaId: c.id, tipo: l.tipo, quando: l.quando });
          }
        }
        await this.evento(autor === 'ia' ? 'agendamento_ia' : 'agendamento_equipe', c, {
          trinksId: a.agendamento.trinksId,
          atendente: autor === 'equipe' ? atendente : undefined,
          atendenteId: autor === 'equipe' ? atendenteId : undefined,
          servico: a.agendamento.servico,
          inicio: a.agendamento.inicio.toISOString(),
          // Para a Agenda (src/agenda/agenda-dia.ts).
          profissional: a.agendamento.profissional,
          duracaoMin: a.agendamento.duracaoMin,
          unidade: a.agendamento.unidade, // reorganizar-funil: unidade do horário (pode não ser a da conversa)
        });
        if (autor === 'ia') void this.d.aoAgendarPelaIa?.(c, a.agendamento, Boolean(a.paraOutraPessoa)).catch((e) => this.log('Aviso no grupo da agenda: falhou', String((e as Error)?.message ?? e).slice(0, 200)));
      }
      if (a.tipo === 'remarcou' || a.tipo === 'cancelou') await this.aplicarMudancaDeAgenda(c, a, autor === 'equipe' && atendente ? atendente : 'IA');
      if (a.tipo === 'mover_funil' || a.tipo === 'vincular_produto' || a.tipo === 'tarefa_equipe' || a.tipo === 'retorno' || a.tipo === 'enviar_arquivo' || a.tipo === 'abrir_negocio' /* varios-negocios */) {
        await this.aplicarCrm(c, a).catch(async (e) => {
          this.log(`Falha ao aplicar ação da IA (${a.tipo})`, String(e));
          await this.d.repo.registrarEvento({ tipo: 'falha', conversaId: c.id, unidade: c.unidade, em: this.agora(), dados: { etapa: 'ia_acao', acao: a.tipo, erro: String(e).slice(0, 300) } }).catch(() => undefined);
          await this.nota(c, `IA tentou ${a.tipo === 'enviar_arquivo' ? `mandar "${a.nome}"` : a.tipo.replace(/_/g, ' ')} e não conseguiu (${String((e as Error)?.message ?? e).slice(0, 120)}).`);
        });
      }
      if (a.tipo === 'passar_para_humano') {
        c.modo = 'humano';
        await this.encerrarSerenaSoAqui(c, 'equipe'); /* ia-so-aqui: a IA passou para a equipe */
        if (!c.etiquetas.includes('precisa da equipe')) c.etiquetas.push('precisa da equipe');
        await this.d.repo.cancelarTarefas(c.id, ['reavaliar', ...FOLLOWUPS]);
        await this.evento('passou_para_humano', c, { motivo: a.motivo });
        this.log('A IA passou a conversa para a equipe', { conversa: c.id, motivo: a.motivo.slice(0, 200) }); // dono 01/12: diagnóstico
        await this.d.avisarEquipe?.(`A IA passou a conversa com ${nomeOuTelefone(c.nome, c.telefone)} (${unidadeDe(c.unidade).nome}) para a equipe. Motivo: ${a.motivo}`, c);
      }
    }
  }

  /** ia-completa: a IA remarcou ou cancelou na agenda: lembretes, funil, nota na conversa e aviso para a equipe. */
  private async aplicarMudancaDeAgenda(c: Conversa, a: Extract<AcaoAgente, { tipo: 'remarcou' | 'cancelou' }>, por = 'IA'): Promise<void> {
    await this.d.repo.cancelarTarefas(c.id, LEMBRETES);
    const quem = `${nomeOuTelefone(c.nome, c.telefone)} (${unidadeDe(c.unidade).nome})`;
    const antigo = `${a.antigo.servico ?? 'horário'} de ${a.antigo.inicio.replace('T', ' ').slice(0, 16)}`;
    if (a.tipo === 'remarcou') {
      c.trinksClienteId = a.clienteTrinksId;
      await this.mudarUnidade(c, a.agendamento.unidade, { nome: por }, 'agendamento', true); /* unidade-cliente */
      // funil-atendimento: remarcou → "Agendado <unidade do horário novo>" (saindo de "Reagendar", se estava lá).
      await this.moverFunil(c, { tipo: 'agendamento_remarcado' }, 'remarcou', a.agendamento.unidade);
      if ((await this.motorDe(c)).lembretes) {
        for (const l of lembretesDoAgendamento(a.agendamento.inicio, this.agora())) await this.d.repo.programar({ conversaId: c.id, tipo: l.tipo, quando: l.quando });
      }
      await this.evento('agendamento_ia', c, {
        trinksId: a.agendamento.trinksId,
        servico: a.agendamento.servico,
        inicio: a.agendamento.inicio.toISOString(),
        profissional: a.agendamento.profissional,
        duracaoMin: a.agendamento.duracaoMin,
        remarcadoDe: a.antigo.id,
        unidade: a.agendamento.unidade, // reorganizar-funil
      });
      await this.nota(c, `${por} remarcou ${antigo} para ${diaHora(a.agendamento.inicio)}${a.cancelouAntigo ? '' : ' (o horário antigo NÃO foi cancelado na agenda: cancele à mão)'}.`);
      await this.d.avisarEquipe?.(`${por === 'IA' ? 'A IA' : por} remarcou ${quem}: ${antigo} → ${diaHora(a.agendamento.inicio)}.${a.cancelouAntigo ? '' : ` O horário antigo não foi cancelado na agenda (${a.erroCancelar ?? 'erro'}); cancele à mão.`}`, c)?.catch(() => undefined);
    } else {
      if (a.restam === 0) await this.moverFunil(c, { tipo: 'agendamento_cancelado' });
      await this.nota(c, `${por} cancelou ${antigo}. Motivo: ${a.motivo || 'não informado'}.`);
      await this.d.avisarEquipe?.(`${por === 'IA' ? 'A IA' : por} cancelou o horário de ${quem}: ${antigo}. Motivo: ${a.motivo || 'não informado'}.`, c)?.catch(() => undefined);
    }
    await this.evento('ia_acao', c, { acao: a.tipo, agendamentoId: a.antigo.id, inicio: a.antigo.inicio, servico: a.antigo.servico, ...(a.tipo === 'cancelou' ? { motivo: a.motivo } : { para: a.agendamento.inicio.toISOString(), cancelouAntigo: a.cancelouAntigo }) });
  }

  /** ia-completa: ações de CRM da IA (já sob a trava da conversa; quem chama grava a conversa). */
  private async aplicarCrm(c: Conversa, a: Extract<AcaoAgente, { tipo: 'mover_funil' | 'vincular_produto' | 'tarefa_equipe' | 'retorno' | 'enviar_arquivo' | 'abrir_negocio' }>): Promise<void> {
    const crm = this.d.crmIa;
    switch (a.tipo) {
      case 'abrir_negocio': {
        /* varios-negocios: a cliente pediu outro serviço: negócio novo (o atual continua) */
        if (!crm?.abrirNegocio) return;
        await crm.abrirNegocio(c, a);
        await this.evento('ia_acao', c, { acao: a.tipo, nome: a.nome, valor: a.valor, produtoId: a.produtoId, motivo: a.motivo });
        await this.nota(c, `IA abriu o negócio "${a.nome}"${a.valor != null ? ` (R$ ${a.valor.toLocaleString('pt-BR')})` : ''}: ${a.motivo}`);
        return;
      }
      case 'mover_funil': {
        if (!crm) return;
        const mudou = await crm.moverFunil(c, a);
        if (mudou) await this.evento('ia_acao', c, { acao: a.tipo, funilId: a.funilId, etapaId: a.etapaId, etapa: a.etapa, motivo: a.motivo, perda: a.perda });
        if (mudou && a.perda) await this.nota(c, `IA moveu para "${a.etapa}" (${a.funil}). Motivo: ${a.motivo}${a.perda.detalhe ? ` — ${a.perda.detalhe}` : ''}.`);
        return;
      }
      case 'vincular_produto':
        if (!crm) return;
        await crm.vincularProduto(c, a.produtoId, a.quantidade);
        await this.evento('ia_acao', c, { acao: a.tipo, produtoId: a.produtoId, nome: a.nome, quantidade: a.quantidade });
        return;
      case 'tarefa_equipe': {
        if (!crm) return;
        const r = await crm.criarTarefa(c, a);
        await this.evento('ia_acao', c, { acao: a.tipo, titulo: a.titulo, responsavel: r.responsavel, venceEm: a.venceEm?.toISOString() ?? null });
        await this.nota(c, `IA criou a tarefa "${a.titulo}" para ${r.responsavel}${a.venceEm ? ` (prazo ${diaHora(a.venceEm)})` : ''}.`);
        return;
      }
      case 'retorno':
        await this.d.repo.cancelarTarefas(c.id, ['retorno_ia']);
        await this.d.repo.programar({ conversaId: c.id, tipo: 'retorno_ia', quando: a.quando });
        await this.evento('ia_acao', c, { acao: a.tipo, quando: a.quando.toISOString(), motivo: a.motivo });
        await this.nota(c, `Retorno combinado para ${diaHora(a.quando)}: ${a.motivo}`);
        return;
      case 'enviar_arquivo': {
        if (!crm) return;
        const arq = await crm.arquivo(c, a.origem, a.id);
        if (!arq) throw new Error('arquivo não encontrado');
        await this.enviarMidiaAutomatico(
          c,
          { tipo: arq.tipo, conteudo: arq.conteudo, mimetype: arq.mimetype, ...(arq.nomeArquivo ? { nomeArquivo: arq.nomeArquivo } : {}), ...(a.legenda ? { legenda: a.legenda } : {}) },
          'IA',
        );
        await this.evento('ia_acao', c, { acao: a.tipo, origem: a.origem, id: a.id, nome: a.nome });
        return;
      }
    }
  }

  /** Regras em vigor: as do código por baixo, a configuração da empresa por cima. Se a leitura falhar, fica no padrão. */
  private async configAgora(): Promise<{ regras: RegrasAtendimento; modoPadrao?: ModoAtendimento }> {
    if (!this.d.configIa) return { regras: this.regras };
    try {
      const { modoPadrao, ...resto } = await this.d.configIa();
      const regras = { ...this.regras };
      for (const [k, v] of Object.entries(resto)) if (v !== undefined) (regras as Record<string, unknown>)[k] = v;
      return { regras, modoPadrao };
    } catch (e) {
      this.log('Falha ao ler a configuração da IA; usando o padrão', String(e));
      return { regras: this.regras };
    }
  }

  /** pix-sinal: a IA pode cobrar o sinal por Pix nesta conversa? */
  private async pixParaIa(c: Conversa): Promise<{ pix?: { valores: number[] } }> {
    const p = this.d.pixIa ? await this.d.pixIa.disponivel(c).catch(() => null) : null;
    return p ? { pix: p } : {};
  }

  private async tagsParaIa(): Promise<string[] | undefined> {
    if (!this.d.tagsIa) return undefined;
    const nomes = await this.d.tagsIa.nomes().catch(() => []);
    return nomes.length ? nomes : undefined;
  }

  /**
   * etapa-entrada: a loja respondeu (equipe ou a IA). Quem está na "Entrada de leads" vai para "Novo lead" (ou "Em conversa",
   * se a cliente já tinha escrito: a regra de sempre). Nos funis da empresa, a Entrada passa para a etapa seguinte (gancho).
   * Mensagens de automação, bot e pesquisa (enviarAutomatico) não contam. Quem chama grava a conversa.
   */
  private async primeiraResposta(c: Conversa, por: 'equipe' | 'ia', m?: { texto: string; em: Date }): Promise<void> {
    // confirmacao-presenca: mensagem padrão da equipe ("Agendamento confirmado", "Podemos confirmar sua presença?") que a
    // regra própria vai mover: o "loja respondeu → Em atendimento" não passa na frente (ela vai direto para a etapa certa).
    const padrao = m?.texto && this.d.ganchos?.mensagemPadraoEquipe ? await this.d.ganchos.mensagemPadraoEquipe(c, m).catch(() => false) : false;
    if (!padrao && (c.etapa === 'entrada' || c.etapa === 'novo_lead')) await this.moverFunil(c, { tipo: 'primeira_resposta', clienteEscreveu: Boolean(c.ultimaMensagemCliente) }, por === 'ia' ? 'primeira_resposta_ia' : 'primeira_resposta_equipe');
    await this.gancho('lojaRespondeu', () => this.d.ganchos?.lojaRespondeu?.(c, por));
  }

  /** funil-atendimento: `unidade` = unidade do agendamento (etapa "Agendado <unidade>"). */
  private async moverFunil(c: Conversa, ev: EventoFunil, motivo?: string, unidade?: string): Promise<void> {
    const regras = this.d.regrasFunil ? await this.d.regrasFunil().catch(() => REGRAS_MOTOR_PADRAO) : REGRAS_MOTOR_PADRAO;
    const nova = proximaEtapa(c.etapa, ev, regras);
    const por = ev.tipo === 'ia_classificou' ? 'IA' : 'Sintonia';
    if (nova === c.etapa) {
      // Continua agendada, mas o horário (novo ou remarcado) é de outra unidade: troca o "Agendado <unidade>".
      if (nova === 'agendada' && unidade && (ev.tipo === 'agendamento_criado' || ev.tipo === 'agendamento_remarcado')) {
        await this.gancho('etapaMudou', () => this.d.ganchos?.etapaMudou?.(c, nova, nova, por, { unidade }));
      }
      return;
    }
    const de = c.etapa;
    c.etapa = nova;
    await this.evento('etapa_mudou', c, { de, para: nova, motivo: motivo ?? ev.tipo, ...(unidade ? { unidade } : {}) });
    await this.gancho('etapaMudou', () => this.d.ganchos?.etapaMudou?.(c, de, nova, por, unidade ? { unidade } : undefined));
  }

  /** funil-atendimento: a cliente pediu para remarcar (confirmação, tag): vai para "Reagendar" se a regra estiver ligada. */
  async pediuRemarcar(conversaId: string, motivo: string): Promise<boolean> {
    return Boolean(
      await this.mutar(conversaId, async (c) => {
        const antes = c.etapa;
        await this.moverFunil(c, { tipo: 'pediu_remarcar' }, motivo);
        if (c.etapa === antes) return false;
        c.atualizadaEm = this.agora();
        await this.d.repo.salvarConversa(c);
        return true;
      }),
    );
  }

  private async programarFollowups(c: Conversa, desde: Date): Promise<void> {
    if (c.modo === 'humano' || c.etapa === 'agendada' || c.etapa === 'confirmacao' || c.etapa === 'compareceu' || c.etapa === 'perdida') return;
    await this.d.repo.cancelarTarefas(c.id, FOLLOWUPS);
    if (!(await this.motorDe(c)).followups) return;
    for (const f of followupsSemAgendamento(desde)) await this.d.repo.programar({ conversaId: c.id, tipo: f.tipo, quando: f.quando });
  }

  /** O que o motor fixo ainda faz (o follow-up configurável pode assumir). Se a leitura falhar, faz tudo. */
  private async motorDe(c: Conversa): Promise<{ followups: boolean; lembretes: boolean }> {
    if (!this.d.motor) return { followups: true, lembretes: true };
    return this.d.motor(c).catch(() => ({ followups: true, lembretes: true }));
  }

  private async reavaliarEm(conversaId: string, quando: Date): Promise<void> {
    await this.d.repo.cancelarTarefas(conversaId, ['reavaliar']);
    await this.d.repo.programar({ conversaId, tipo: 'reavaliar', quando });
  }

  /** Quanto a cliente esperou pela resposta da equipe (para o painel por atendente). */
  private tempoDeResposta(c: Conversa, agora: Date): number | undefined {
    const cli = c.ultimaMensagemCliente?.getTime();
    const ultLoja = Math.max(c.ultimaMensagemIa?.getTime() ?? 0, c.ultimaMensagemEquipe?.getTime() ?? 0);
    if (!cli || ultLoja > cli) return undefined;
    return agora.getTime() - cli;
  }

  private numeroDa(c: Conversa): NumeroConectado {
    const n = this.numeroEmVigor(c);
    if (!n) throw new Error(`Número ${c.canalId} não está conectado`);
    return n;
  }

  private enviar(c: Conversa, texto: string, eco?: EcoEsperado): Promise<string> {
    return this.enviarCom(c, texto, (n, para) => n.canal.enviarTexto(n.canalId, para, texto), { ...(eco ? { eco } : {}) });
  }

  /**
   * Envia pelo canal da conversa e marca o id como nosso. `texto` é o que volta no eco do webhook.
   * API oficial: fora da janela de 24 h só passa modelo aprovado (`modelo: true`).
   */
  private async enviarCom(
    c: Conversa,
    texto: string,
    envio: (n: NumeroConectado, para: string) => Promise<EnvioResultado>,
    opcoes: { modelo?: boolean; eco?: EcoEsperado; oficial?: { nome: string; idioma?: string; categoria?: string }; equipe?: boolean; porCanal?: string } = {},
  ): Promise<string> {
    // conversa-unica: o canal (e o endereço da cliente nele) por onde sai: "Responder por" da equipe ou o último dela.
    const { n, para } = this.rota(c, opcoes.equipe, opcoes.porCanal);
    const dentroJanela = this.janelaDa(c, n.canalId).aberta;
    if (TIPOS_COM_JANELA_24H.includes(n.canal.tipo) && !opcoes.modelo && !dentroJanela) {
      throw Object.assign(new Error(n.canal.tipo === 'meta' ? FORA_DA_JANELA : FORA_DA_JANELA_SOCIAL), { statusCode: 422, codigo: 'fora_da_janela' });
    }
    const chave = this.chaveEnvio(n.canalId, para, texto);
    const desde = this.agora().getTime();
    this.enviando.set(chave, Date.now());
    this.ecoEmVoo.delete(chave);
    try {
      const r = await envio(n, para);
      this.ecoEmVoo.delete(chave);
      await this.d.repo.registrarEnviadoPorNos(r.idExterno);
      // api-oficial: conta o envio pelo número oficial (estimativa de custo do mês). Falha aqui não muda o envio.
      if (n.canal.tipo === 'meta' && this.d.modelosOficiais) {
        void this.d.modelosOficiais
          .registrarEnvio({ canalId: n.canalId, unidade: n.unidade, ...(opcoes.modelo ? { modelo: opcoes.oficial ?? { nome: '' } } : {}), dentroJanela, em: this.agora() })
          .catch((e) => this.log('Falha ao contar o envio oficial', String(e)));
      }
      // Respondeu: a cliente vê os dois tiques azuis na mensagem dela (onde o canal permite).
      if (n.canal.marcarLida && !opcoes.modelo) this.marcarLida(c.id).catch((e) => this.log('Falha ao marcar como lida', String(e)));
      // Dá um tempo para o eco do webhook chegar e depois esquece.
      setTimeout(() => this.enviando.delete(chave), 60_000).unref?.();
      return r.idExterno;
    } catch (e) {
      this.enviando.delete(chave); // não saiu: uma mensagem igual mandada pelo celular não pode sumir
      const visto = this.ecoEmVoo.get(chave);
      this.ecoEmVoo.delete(chave);
      if ((e as { codigo?: string }).codigo === 'incerto') {
        // aud-ia: o eco já chegou durante o envio: a mensagem saiu. Vale como enviada (quem chama grava uma vez).
        if (visto) {
          await this.d.repo.registrarEnviadoPorNos(visto.idExterno);
          return visto.idExterno;
        }
        // Pode ter saído: se o eco chegar nos próximos minutos, ele entra na conversa; senão, fica um aviso.
        const eco = opcoes.eco ?? { autor: 'equipe' as const };
        this.incertos.set(chave, { ...eco, conversaId: c.id, texto, desde, ate: desde + ESPERA_ECO_INCERTO_MS });
        if (this.incertos.size > 5000) this.incertos.delete(this.incertos.keys().next().value!);
      }
      throw e;
    }
  }

  /** aud-ia: o envio sem confirmação que este eco confirma (mesmo número, mesmo texto, dentro da janela), se houver. */
  private incertoDoEco(chave: string, msg: MensagemRecebida): EnvioIncerto | undefined {
    const i = this.incertos.get(chave);
    if (!i) return undefined;
    // Hora do eco em segundos (o WhatsApp corta os milissegundos), com folga para relógios um pouco diferentes.
    if (Math.floor(msg.em.getTime() / 1000) < Math.floor((i.desde - FOLGA_ECO_MS) / 1000)) return undefined;
    return i;
  }

  /** aud-ia: o eco de uma mensagem da IA que deu "tempo esgotado": grava como da IA (sem desligar a IA da conversa). */
  private async gravarEcoDaIa(i: EnvioIncerto, msg: MensagemRecebida): Promise<void> {
    await this.mutar(i.conversaId, async (c) => {
      const em = i.em ?? msg.em;
      const gravou = await this.d.repo.adicionarMensagem({ conversaId: c.id, autor: 'ia', ...(i.autorNome ? { autorNome: i.autorNome } : {}), texto: i.texto, em, idExterno: msg.idExterno });
      await this.d.repo.registrarEnviadoPorNos(msg.idExterno);
      if (gravou && (c.ultimaMensagemIa?.getTime() ?? 0) < em.getTime()) {
        c.ultimaMensagemIa = em;
        c.atualizadaEm = this.agora();
        await this.d.repo.salvarConversa(c);
      }
    });
  }

  /**
   * aud-ia: envios sem confirmação cujo eco não chegou a tempo: nada é reenviado (pode ter saído); fica um aviso na
   * conversa para a equipe conferir no WhatsApp. Roda no relógio (tick).
   */
  private async conferirIncertos(): Promise<void> {
    const agora = this.agora().getTime();
    for (const [chave, v] of this.ecoEmVoo) if (Date.now() - v.vistoEm > 10 * 60_000) this.ecoEmVoo.delete(chave);
    for (const [chave, i] of [...this.incertos]) {
      if (i.ate > agora) continue;
      this.incertos.delete(chave);
      this.log('Envio sem confirmação e sem eco: fica o aviso na conversa', { conversa: i.conversaId });
      await this.d.repo
        .adicionarMensagem({ conversaId: i.conversaId, autor: 'sistema', texto: `${AVISO_ENVIO_INCERTO}\n“${i.texto}”`, em: this.agora() })
        .catch((e) => this.log('Falha ao anotar o envio sem confirmação', String(e)));
    }
  }

  /**
   * Envio fora de conversa (aviso para a equipe, relatório do dia): o id fica marcado como nosso, para o eco
   * do WhatsApp (fromMe) não voltar como "a equipe respondeu pelo celular".
   */
  async enviarAvulso(n: NumeroConectado, telefone: string, texto: string): Promise<string> {
    const chave = this.chaveEnvio(n.canalId, telefone, texto);
    this.enviando.set(chave, Date.now());
    try {
      const r = await n.canal.enviarTexto(n.canalId, telefone, texto);
      this.ecoEmVoo.delete(chave);
      await this.d.repo.registrarEnviadoPorNos(r.idExterno);
      setTimeout(() => this.enviando.delete(chave), 60_000).unref?.();
      return r.idExterno;
    } catch (e) {
      if ((e as { codigo?: string }).codigo === 'incerto') {
        // aud-ia: o eco já chegou durante o envio: saiu.
        const visto = this.ecoEmVoo.get(chave);
        this.ecoEmVoo.delete(chave);
        if (visto) {
          this.enviando.delete(chave);
          await this.d.repo.registrarEnviadoPorNos(visto.idExterno);
          return visto.idExterno;
        }
        setTimeout(() => this.enviando.delete(chave), 5 * 60_000).unref?.();
      } else this.enviando.delete(chave);
      throw e;
    }
  }

  private chaveEnvio(canalId: string, telefone: string, texto: string): string {
    return `${canalId}|${telefone}|${textoDoEco(texto)}`;
  }

  private evento(tipo: Parameters<Repositorio['registrarEvento']>[0]['tipo'], c: Conversa, dados?: Record<string, unknown>) {
    return this.d.repo.registrarEvento({ tipo, conversaId: c.id, unidade: c.unidade, em: this.agora(), dados });
  }
}

/**
 * Situação inicial da mídia recebida: grande demais, sem como baixar, pendente (baixa em seguida) ou, com `sobDemanda`,
 * foto/vídeo esperando o clique em "Baixar" (midia-sob-demanda: o arquivo que veio junto no webhook também não é guardado).
 */
function anexoInicial(r: AnexoRecebido, canal: CanalWhatsApp, sobDemanda = false): Anexo {
  const a: Anexo = { tipo: r.tipo, situacao: 'pendente' };
  if (r.mimetype) a.mimetype = r.mimetype;
  if (r.nomeArquivo) a.nomeArquivo = r.nomeArquivo;
  if (r.duracaoSeg !== undefined) a.duracaoSeg = r.duracaoSeg;
  if (r.legenda) a.legenda = r.legenda;
  if (r.tamanho !== undefined) a.tamanho = r.tamanho;
  if (r.voz) a.voz = true;
  if (r.largura && r.altura) { a.largura = r.largura; a.altura = r.altura; } /* velocidade */
  if (r.miniatura) a.miniatura = r.miniatura; /* velocidade: miniatura do WhatsApp (guardada junto da mídia) */
  if (r.tamanho !== undefined && r.tamanho > LIMITE_MIDIA) a.situacao = 'grande';
  else if (sobDemanda && ehSobDemanda(r.tipo) && canal.baixarMidia && (r.ref || !r.base64)) a.situacao = 'sob_demanda';
  else if (!r.base64 && !canal.baixarMidia) a.situacao = 'falhou';
  return a;
}

/**
 * dono 28/11: nenhum emoji de rosto, de agenda ou "infantil": só ✅ e 💜 passam (o resto sai antes de enviar).
 * serena-config: é o padrão; a empresa escolhe os seus em Inteligência › Jeito de atender (sanitizadorDoJeito).
 */
export const semEmojiDeRosto = sanitizadorDeEmojis(['✅', '💜']);

/**
 * dono 28/11: o tempo de uma pessoa digitar a mensagem no celular (~1 s + 45 ms por letra), entre 1,8 s e 7 s.
 * serena-config: é o padrão; a empresa ajusta em Jeito de atender › Avançado (pausaDigitandoDo).
 */
/** dono 28/11: marca do "/reset" na conversa (aviso de sistema). A IA só lê o que veio depois dela. */
export const MARCA_RESET = '🔄 Atendimento reiniciado com /reset: a IA começa do zero a partir daqui.'; // vale também para /restart
export function desdeOReset<T extends { autor: string; texto: string }>(l: T[]): T[] {
  for (let i = l.length - 1; i >= 0; i--) if (l[i]!.autor === 'sistema' && l[i]!.texto === MARCA_RESET) return l.slice(i + 1);
  return l;
}

/** dono 29/11: quem mandou pelo WhatsApp fora da Sintonia: "Usuário desconhecido (iPhone)". */
const APARELHO: Record<string, string> = { android: 'Android', ios: 'iPhone', web: 'WhatsApp Web', desktop: 'computador', instagram: 'Instagram', facebook: 'Facebook', tiktok: 'TikTok' };
export const nomePeloCelular = (dispositivo?: string): string => {
  const a = APARELHO[String(dispositivo || '').toLowerCase()];
  return a ? `Usuário desconhecido (${a})` : 'Usuário desconhecido';
};

export const pausaDigitando = pausaDigitandoDo(JEITO_PADRAO);
/** dono 28/11: o tempo de gravar o áudio (~1 s + 60 ms por letra falada), entre 3 s e 15 s. */
export const pausaGravando = (texto: string): number => Math.round(Math.min(15000, Math.max(3000, 1000 + texto.length * 60)));
