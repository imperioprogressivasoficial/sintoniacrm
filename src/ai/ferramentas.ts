import { ehPrecoDaTabela } from './catalogo-servicos.js';
import { z } from 'zod';
import { vinculoDaConversa } from '../agenda/cliente-agenda.js'; // agendar-cliente
import { temHorario, type Agendamento, type Conversa, type Etapa } from '../domain.js';
import { agendar, agendaDaUnidade, ErroAgendamento, horariosLivres } from '../agenda/agendar.js';
import { ErroAgenda, ErroIntegracaoPendente, type AgendamentoDoSistema, type FonteAgenda, type ServicoAgenda } from '../agenda/sistema.js';
import { dataISO, deDataEHora, DIA, horaHHmm } from '../util/tempo.js';
import { desatualizadoDesde, ErroLimiteAgenda } from '../agenda/fila-http.js'; // trinks-limite
import { idsUnidades, primeiraUnidade, unidadeDe, unidadesComAgenda, zUnidade } from '../unidades.js';
import { horaDoSistema } from '../agenda/agenda-externa.js';
import { espelhoAtivo, servicoParaAgendar } from '../agenda/espelho.js';
import { normalizarCelular } from '../util/telefone.js';
import { conhecerCliente, esquecerCliente, idsConhecidos, mesmoNome } from './cliente-conhecida.js';
import { anotarPrecosDe, dataValida, diaSemAtendimento, feriadoNacional } from './guarda.js';
import { anotarAgenda } from './saude-agenda.js';
import type { AcaoCrm, ServicosCrmIa } from './crm-ia.js';
import { rodarFerramentaCrm, FERRAMENTAS_CRM_NOMES } from './ferramentas-crm.js';

/**
 * O que o agente precisa da agenda (src/agenda/sistema.ts): o roteador que escolhe o sistema de cada unidade
 * (Trinks, Avec ou AppBarber) ou um sistema só (nos testes, um falso no formato do Trinks).
 */
export type Agenda = FonteAgenda;

/** Agendamento já existente que a IA mudou (remarcar/cancelar). */
export interface AgendamentoAntigo {
  id: number;
  unidade: string;
  inicio: string;
  servico: string | null;
}

/** Efeitos que o agente pede e o app aplica depois (funil, lembretes, alerta para a equipe). */
export type AcaoAgente =
  /** serena-regras: `paraOutraPessoa` = o horário é de outra pessoa (o cadastro da dona da conversa não muda). */
  | { tipo: 'agendou'; agendamento: Agendamento; clienteTrinksId: number; paraOutraPessoa?: boolean; /** tabela-fim */ clienteNova?: boolean }
  | { tipo: 'passar_para_humano'; motivo: string }
  | { tipo: 'etapa'; etapa: Etapa; motivo: string }
  /** dono 28/11: a cliente disse ou corrigiu o próprio nome: vira o nome do contato. */
  | { tipo: 'nome'; nome: string }
  /** unidade-cliente: a cliente escolheu a unidade: a conversa passa para ela. */
  | { tipo: 'unidade'; unidade: string }
  /** Marcar uma tag que JÁ EXISTE na empresa (a IA nunca cria tag). */
  | { tipo: 'marcar_tag'; nome: string }
  /** ia-completa: remarcou (o novo já está gravado na agenda; o antigo foi cancelado ou ficou para a equipe cancelar). */
  | { tipo: 'remarcou'; antigo: AgendamentoAntigo; agendamento: Agendamento; clienteTrinksId: number; cancelouAntigo: boolean; erroCancelar?: string }
  /** ia-completa: cancelou na agenda. `restam` = outros horários futuros da cliente. */
  | { tipo: 'cancelou'; antigo: AgendamentoAntigo; motivo: string; restam: number }
  /** pix-sinal: a IA pediu o Pix do sinal (o texto e o código vão logo depois da resposta dela). */
  | { tipo: 'cobrar_pix'; valor: number; descricao: string }
  | AcaoCrm;

/** Unidades que a IA pode consultar e agendar: as que têm agenda; sem nenhuma, as ativas (a ferramenta explica o que falta). */
const unidadesParaIa = (): string[] => {
  const l = unidadesComAgenda();
  return l.length ? l : idsUnidades().length ? idsUnidades() : [primeiraUnidade()];
};

import { def, RecusaFerramenta, type Ferramenta } from './ferramenta-base.js';
export { def, RecusaFerramenta };

// As unidades vêm do cadastro (Empresa › Unidades): lidas na hora em que a ferramenta vai para a IA
// (os getters entram no JSON enviado), então unidade nova vale sem reiniciar.
export const unidadeProp = {
  type: 'string',
  get enum() {
    return unidadesParaIa();
  },
  get description() {
    return unidadesParaIa()
      .map((u) => `${u} = ${unidadeDe(u).nome}`)
      .join(', ');
  },
};

export const FERRAMENTAS_LEITURA: Ferramenta[] = [
  def('ver_servicos', 'Lista os serviços da unidade no sistema de agenda do salão, com id, preço de tabela, preço promocional de hoje e duração.', {
    unidade: unidadeProp,
  }),
  def(
    'consultar_horarios',
    'Horários livres de um dia na unidade (já filtrados pelos horários que a unidade oferece). Use antes de falar qualquer horário: nunca dê exemplo nem invente. O resultado não traz nome de profissional (não cite ninguém para a cliente).',
    {
      unidade: unidadeProp,
      data: { type: 'string', description: 'Dia no formato AAAA-MM-DD' },
      servico_id: { type: ['integer', 'null'], description: 'null = o serviço padrão de agendamento da unidade (normal). Só passe um id de ver_servicos se a unidade não tiver serviço padrão.' },
      profissional_id: { type: ['integer', 'null'], description: 'null (normal). Só quando a cliente pediu uma profissional e você já sabe o id.' },
      profissional_nome: { type: ['string', 'null'], description: 'Só quando a CLIENTE pediu uma profissional pelo nome; senão null.' },
      outros_horarios: { type: ['boolean', 'null'], description: 'true só quando a cliente pediu outro horário fora dos oferecidos ("não tem outro?", "pode às 17?"); senão null.' },
    },
  ),
  def(
    'buscar_cliente',
    'Procura o cadastro da cliente na agenda do salão pelo telefone e/ou nome. O bloco <cliente_conhecida> já traz a busca pelo número do WhatsApp: use esta ferramenta quando o horário for para OUTRA pessoa (com o telefone ou nome dela), quando o bloco disser que a agenda não respondeu, ou antes de pedir os dados de cliente nova (telefone null, na unidade que ela escolheu).',
    {
      unidade: unidadeProp,
      telefone: { type: ['string', 'null'], description: 'Telefone com DDD (null = o número desta conversa)' },
      nome: { type: ['string', 'null'], description: 'Nome completo para procurar (null = não procura por nome)' },
    },
  ),
  def('ver_agendamentos_da_cliente', 'Próximos horários marcados desta cliente (próximos 60 dias), com o id de cada um (para remarcar ou cancelar).', {
    unidade: unidadeProp,
  }),
  def('corrigir_nome', 'Guarda o nome da cliente quando ELA disser como se chama ou corrigir o nome (ex.: "meu nome não é esse, é Ana Paula"). Não use para o nome do perfil do WhatsApp.', {
    nome: { type: 'string', description: 'Nome como ela disse (nome e sobrenome, se ela disse)' },
  }),
  def('definir_unidade', 'Liga a conversa à unidade que a cliente escolheu (ex.: respondeu "Sumaré" à pergunta "Para qual unidade…", ou disse a unidade em que quer ser atendida). Use logo que ela escolher, mesmo antes de ver os horários; a equipe dessa unidade passa a ver a conversa. Não precisa avisar a cliente.', {
    unidade: unidadeProp,
  }),
  def('registrar_etapa', 'Atualiza a etapa da cliente no funil quando o momento dela ficar claro. em_conversa = "Em atendimento" (tirando dúvidas, quer saber preço ou horário); reagendar = "Reagendar" (quer remarcar ou disse que não vai conseguir ir e ainda não escolheu outro horário); perdida = "Perdido" (disse que não quer ou desistiu). "Agendado" e "Finalizado" mudam sozinhos pela agenda.', {
    etapa: { type: 'string', enum: ['em_conversa', 'reagendar', 'perdida'] },
    motivo: { type: 'string', description: 'Uma frase curta explicando' },
  }),
];

/**
 * Ferramenta de tags: só entra quando a empresa ligou "IA marca tags" e existe alguma tag.
 * A lista de nomes vai no enum (o modelo não consegue inventar um nome) e é conferida de novo ao aplicar.
 */
export function ferramentaMarcarTag(nomes: string[]): Ferramenta {
  return def(
    'marcar_tag',
    `Marca na conversa uma das tags da loja, quando a conversa deixar isso claro (ex.: a cliente diz que veio pelo Instagram → "Instagram"). Use só se tiver certeza; não precisa avisar a cliente. Tags existentes: ${nomes.map((n) => `"${n}"`).join(', ')}.`,
    { nome: { type: 'string', enum: nomes, description: 'Nome exato de uma tag existente' } },
  );
}

/**
 * pix-sinal: cobrar o sinal por Pix. Só entra quando a empresa ligou "A IA pode cobrar" (Empresa › Pix do sinal)
 * e a unidade da conversa tem chave. Sem uniões: valor e descrição são campos simples (strict).
 */
export function ferramentaCobrarPix(valores: number[]): Ferramenta {
  const sug = valores.length ? ` Valores combinados pela loja: ${valores.map((v) => `R$ ${v.toFixed(2).replace('.', ',')}`).join(', ')}.` : '';
  return def(
    'cobrar_sinal_pix',
    `Manda para a cliente o Pix do sinal: uma mensagem com o valor e a chave e outra só com o código Pix Copia e Cola (vão logo depois da sua resposta). Use só quando a cliente já aceitou pagar o sinal (ex.: confirmou o horário e a regra da loja pede sinal). Não escreva o código nem a chave na sua mensagem.${sug}`,
    {
      valor: { type: 'number', description: 'Valor do sinal em reais (ex.: 100)' },
      descricao: { type: 'string', description: 'Curta, ex.: "Sinal do agendamento de sábado 6/12"' },
    },
  );
}

export const FERRAMENTAS_ESCRITA: Ferramenta[] = [
  def(
    'agendar',
    'Marca o horário no sistema de agenda do salão (no serviço padrão da unidade; a profissional é escolhida sozinha). Só use depois de perguntar "Posso confirmar seu agendamento para [DIA], às [HORA], na unidade [UNIDADE]?" e ela dizer que sim. O horário é conferido de novo na agenda antes de gravar.',
    {
      unidade: unidadeProp,
      servico_id: { type: ['integer', 'null'], description: 'null = serviço padrão da unidade (normal)' },
      profissional_id: { type: ['integer', 'null'], description: 'null (normal). Só se a CLIENTE pediu essa profissional e ela está livre (fica anotado PD no agendamento).' },
      data: { type: 'string', description: 'AAAA-MM-DD' },
      hora: { type: 'string', description: 'HH:mm, um dos horários de consultar_horarios' },
      nome_cliente: { type: ['string', 'null'], description: 'Nome completo, só para cliente nova (sem cadastro) ou para outra pessoa; null se já tem cadastro' },
      data_nascimento: { type: ['string', 'null'], description: 'AAAA-MM-DD, só cliente nova (null se não informou)' },
      email: { type: ['string', 'null'], description: 'Só cliente nova (null se não informou)' },
      cliente_id: { type: ['integer', 'null'], description: 'id do cadastro achado por buscar_cliente ou <cliente_conhecida> (null = o desta conversa)' },
      para_outra_pessoa: { type: ['boolean', 'null'], description: 'true se o horário é para outra pessoa (aí nome_cliente é o dela)' },
      telefone_outra_pessoa: { type: ['string', 'null'], description: 'Telefone da outra pessoa, se ela informou' },
      ja_conferiu_agendamentos: {
        type: 'boolean',
        description: 'true se você já viu os horários que ela tem marcados e ela quer MAIS um horário (não remarcar). Na dúvida, false.',
      },
    },
  ),
  def('passar_para_humano', 'Chama alguém da equipe para continuar esta conversa. A IA para de responder aqui.', {
    motivo: { type: 'string' },
  }),
];

/** ia-completa: remarcar e cancelar (escrita na agenda). */
export const FERRAMENTAS_AGENDA_MUDAR: Ferramenta[] = [
  def(
    'remarcar_agendamento',
    'Troca um horário que a cliente já tem por outro. Primeiro use ver_agendamentos_da_cliente (pega o id) e consultar_horarios (horário novo livre); confirme com a cliente o horário antigo e o novo e só chame depois que ela disser que sim. O novo é marcado antes de cancelar o antigo.',
    {
      unidade: unidadeProp,
      agendamento_id: { type: 'integer', description: 'id do horário atual (ver_agendamentos_da_cliente)' },
      servico_id: { type: ['integer', 'null'], description: 'null = o mesmo serviço (ou o padrão da unidade)' },
      profissional_id: { type: ['integer', 'null'], description: 'null (normal): a agenda escolhe quem está livre' },
      data: { type: 'string', description: 'Novo dia, AAAA-MM-DD' },
      hora: { type: 'string', description: 'Nova hora, HH:mm (de consultar_horarios)' },
      cliente_confirmou: { type: 'boolean', description: 'true só se a cliente disse que sim para a troca' },
    },
  ),
  def(
    'cancelar_agendamento',
    'Cancela um horário da cliente na agenda. Antes, ofereça remarcar; confirme com a cliente qual horário cancelar e só chame depois que ela disser que sim.',
    {
      unidade: unidadeProp,
      agendamento_id: { type: 'integer', description: 'id do horário (ver_agendamentos_da_cliente)' },
      motivo: { type: 'string', description: 'Por que ela cancelou, curto' },
      cliente_confirmou: { type: 'boolean', description: 'true só se a cliente confirmou o cancelamento' },
    },
  ),
];

const Unidade = zUnidade();
const Data = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'use AAAA-MM-DD').refine(dataValida, 'essa data não existe no calendário');
const Hora = z.string().regex(/^\d{1,2}:\d{2}$/);

const ENTRADAS = {
  ver_servicos: z.object({ unidade: Unidade }),
  consultar_horarios: z.object({
    unidade: Unidade,
    data: Data,
    servico_id: z.number().int().nullable().optional(),
    profissional_id: z.number().int().nullable().optional(),
    profissional_nome: z.string().trim().max(80).nullable().optional(),
    outros_horarios: z.boolean().nullable().optional(),
  }),
  buscar_cliente: z.object({ unidade: Unidade, telefone: z.string().trim().max(30).nullable().optional(), nome: z.string().trim().max(120).nullable().optional() }),
  ver_agendamentos_da_cliente: z.object({ unidade: Unidade }),
  corrigir_nome: z.object({ nome: z.string().trim().min(2).max(80).regex(/\p{L}/u) }),
  definir_unidade: z.object({ unidade: Unidade }),
  /* funil-atendimento: 'interessada' (antiga) ainda é aceita e vale como Em atendimento. */
  registrar_etapa: z.object({ etapa: z.enum(['em_conversa', 'reagendar', 'perdida', 'interessada']).transform((e) => (e === 'interessada' ? 'em_conversa' : e)), motivo: z.string() }),
  agendar: z.object({
    unidade: Unidade,
    servico_id: z.number().int().nullable().optional(),
    profissional_id: z.number().int().nullable().optional(),
    data: Data,
    hora: Hora,
    nome_cliente: z.string().trim().max(120).nullable().optional(),
    data_nascimento: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'use AAAA-MM-DD').refine(dataValida, 'essa data não existe no calendário').nullable().optional().catch(null),
    email: z.string().trim().toLowerCase().email().max(200).nullable().optional().catch(null),
    cliente_id: z.number().int().positive().nullable().optional(),
    para_outra_pessoa: z.boolean().nullable().optional(),
    telefone_outra_pessoa: z.string().trim().max(30).nullable().optional(),
    ja_conferiu_agendamentos: z.boolean().optional().default(false),
  }),
  remarcar_agendamento: z.object({
    unidade: Unidade,
    agendamento_id: z.number().int(),
    servico_id: z.number().int().nullable().optional(),
    profissional_id: z.number().int().nullable().optional(),
    data: Data,
    hora: Hora,
    cliente_confirmou: z.boolean(),
  }),
  cancelar_agendamento: z.object({ unidade: Unidade, agendamento_id: z.number().int(), motivo: z.string().max(300), cliente_confirmou: z.boolean() }),
  passar_para_humano: z.object({ motivo: z.string() }),
} as const;

/** ia-completa: memória de uma resposta da IA (as idas e vindas com ferramentas de UMA resposta). */
export interface SessaoFerramentas {
  /** Valores em centavos que vieram do sistema nesta resposta (agenda, produtos). */
  precos: Set<number>;
  /** Agendamentos já feitos nesta resposta (a mesma chamada repetida não marca duas vezes). */
  feitos: Map<string, unknown>;
  /** Quantas vezes cada chamada idêntica foi feita (laço de ferramenta). */
  chamadas: Map<string, number>;
  /** Serviços por unidade (evita chamar a agenda de novo na mesma resposta). */
  servicos: Map<string, ServicoAgenda[]>;
  /** serena-regras: cadastros que buscar_cliente mostrou ("unidade:id"): só esses podem ir em agendar.cliente_id. */
  clientesVistos: Set<string>;
  /** dono 02/12 ("pq ela não agendou?"): o que as ferramentas recusaram nesta resposta (vai junto da passagem para a equipe). */
  falhas?: string[];
}
export const novaSessao = (): SessaoFerramentas => ({ precos: new Set(), feitos: new Map(), chamadas: new Map(), servicos: new Map(), clientesVistos: new Set(), falhas: [] });

export interface ContextoFerramentas {
  agenda: Agenda;
  conversa: Conversa;
  agora: Date;
  acoes: AcaoAgente[];
  /** Em modo sugestão, nada é gravado na agenda. */
  podeEscrever: boolean;
  /** Tags que a IA pode marcar (vazio = não marca). */
  tagsDisponiveis?: string[];
  /** ia-completa: pipelines, produtos, motivos de perda e arquivos da empresa (ausente = essas ferramentas não existem). */
  crm?: ServicosCrmIa;
  /** ia-completa: a IA ainda está com a conversa? (a equipe pode ter assumido enquanto ela pensava). */
  aindaComIa?: () => Promise<boolean>;
  /** ia-completa: estado desta resposta (idempotência, preços vistos, laço). */
  sessao?: SessaoFerramentas;
  /** ia-completa: quanto esperar a agenda antes de desistir (padrão 25 s). */
  prazoAgendaMs?: number;
  /** serena-faz: quem agendou, gravado na observação do agendamento (padrão: "IA via WhatsApp"). */
  origemAgendamento?: string;
  /** pix-sinal: a IA pode cobrar o sinal por Pix (valores combinados pela loja). Ausente = não pode. */
  pix?: { valores: number[] };
}

/** Chamadas idênticas permitidas numa resposta antes de a ferramenta recusar (laço). */
export const MAX_REPETICOES = 2;

/** Ferramentas que falam com a agenda do salão (falha aqui = agenda fora, não erro da IA). */
const DA_AGENDA = new Set(['ver_servicos', 'consultar_horarios', 'buscar_cliente', 'ver_agendamentos_da_cliente', 'agendar', 'remarcar_agendamento', 'cancelar_agendamento']);

/** Erro da agenda com a mensagem que a IA deve seguir (não é culpa dela, e ela não pode inventar). */
export class AgendaFora extends Error {}

const AVISO_AGENDA_FORA =
  'A agenda do salão não respondeu agora. NÃO invente horários nem confirme nada: diga à cliente, com gentileza, que vai confirmar com a equipe e use passar_para_humano.';

function comPrazo<T>(p: Promise<T>, ms: number): Promise<T> {
  return new Promise<T>((ok, falha) => {
    const t = setTimeout(() => falha(new AgendaFora('A agenda demorou demais para responder (tempo esgotado).')), ms);
    (t as { unref?: () => void }).unref?.();
    p.then(
      (v) => {
        clearTimeout(t);
        ok(v);
      },
      (e) => {
        clearTimeout(t);
        falha(e);
      },
    );
  });
}

/** Executa uma ferramenta e devolve o texto do tool_result. Erros viram mensagem para a IA. */
export async function executarFerramenta(
  nome: string,
  entrada: unknown,
  ctx: ContextoFerramentas,
): Promise<{ conteudo: string; erro: boolean }> {
  const sessao = ctx.sessao;
  if (sessao) {
    const chave = `${nome}|${JSON.stringify(entrada)}`;
    const n = (sessao.chamadas.get(chave) ?? 0) + 1;
    sessao.chamadas.set(chave, n);
    if (n > MAX_REPETICOES) {
      return { conteudo: `Você já chamou ${nome} com estes mesmos dados ${MAX_REPETICOES} vezes nesta resposta. Use o resultado que já tem e responda à cliente (ou use passar_para_humano).`, erro: true };
    }
  }
  const unidade = typeof (entrada as { unidade?: unknown })?.unidade === 'string' ? (entrada as { unidade: string }).unidade : undefined;
  try {
    const trabalho = rodar(nome, entrada, ctx);
    const r = DA_AGENDA.has(nome) ? await comPrazo(trabalho, ctx.prazoAgendaMs ?? 25_000) : await trabalho;
    if (sessao) anotarPrecosDe(r, sessao.precos);
    if (DA_AGENDA.has(nome) && unidade) anotarAgenda(unidade, true, null, ctx.agora);
    return { conteudo: JSON.stringify(r), erro: false };
  } catch (e) {
    // dono 01/12 ("por que você não agendou?"): o motivo de a ferramenta não ter feito fica no registro (sem dado pessoal).
    console.log(`${new Date().toISOString()} Ferramenta da IA não fez`, { ferramenta: nome, tipo: (e as Error)?.constructor?.name ?? 'erro', motivo: String((e as Error)?.message ?? e).replace(/\d{8,}/g, '…').slice(0, 200) });
    ctx.sessao?.falhas?.push(`${nome}: ${String((e as Error)?.message ?? e).replace(/[\w.+-]+@[\w-]+\.[\w.]+/g, '[email]').replace(/\d{8,}/g, '…').slice(0, 240)}`);
    if (e instanceof z.ZodError) {
      return { conteudo: `Parâmetros inválidos: ${e.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ')}`, erro: true };
    }
    if (e instanceof ErroAgendamento) {
      if (e.codigo === 'sem_agenda') {
        const outras = unidadesComAgenda().filter((u) => u !== unidade);
        return {
          conteudo: `${e.message} Não ofereça horário por esta unidade${outras.length ? `: ofereça uma unidade que agenda (${outras.map((u) => unidadeDe(u).nome).join(', ')})` : ''} ou use passar_para_humano para a equipe marcar.`,
          erro: true,
        };
      }
      return { conteudo: e.message, erro: true };
    }
    if (e instanceof RecusaFerramenta) return { conteudo: e.message, erro: true };
    // Integração que ainda depende do fornecedor (Avec/AppBarber): não é "fora do ar", é "ainda não faz".
    if (e instanceof ErroIntegracaoPendente) return { conteudo: e.message, erro: true };
    // trinks-limite: o sistema de agenda está no limite de consultas (429): nada sai até a hora dita.
    if (e instanceof ErroLimiteAgenda) {
      if (unidade) anotarAgenda(unidade, false, e.message, ctx.agora);
      return { conteudo: `${AVISO_AGENDA_FORA} (o sistema de agenda está no limite de consultas${e.ate ? ` até ${horaHHmm(e.ate)}` : ''}; não chame de novo as ferramentas da agenda nesta resposta)`, erro: true };
    }
    const msg = e instanceof Error ? e.message : String(e);
    if (DA_AGENDA.has(nome)) {
      if (unidade) anotarAgenda(unidade, false, msg, ctx.agora);
      return { conteudo: `${AVISO_AGENDA_FORA} (detalhe: ${msg.slice(0, 160)})`, erro: true };
    }
    return { conteudo: msg, erro: true };
  }
}

async function servicosDa(ctx: ContextoFerramentas, unidade: string): Promise<ServicoAgenda[]> {
  const ja = ctx.sessao?.servicos.get(unidade);
  if (ja) return ja;
  const { sistema, local } = agendaDaUnidade(ctx.agenda, unidade);
  const l = await sistema.listarServicos(local);
  ctx.sessao?.servicos.set(unidade, l);
  return l;
}

const cancelado = (tipo: string, a: AgendamentoDoSistema) => a.cancelado || (tipo === 'trinks' && a.status?.id === 9);

/** Horários futuros da cliente nesta unidade (vazio se ela não tem cadastro). */
export async function agendamentosDa(ctx: ContextoFerramentas, unidade: string, dias = 120): Promise<{ clienteId: number | null; lista: AgendamentoDoSistema[] }> {
  const { sistema, tipo, local } = agendaDaUnidade(ctx.agenda, unidade);
  const clienteId =
    (await vinculoDaConversa(ctx.conversa, unidade, tipo))?.clienteId /* agendar-cliente */ ??
    (tipo === 'trinks' ? ctx.conversa.trinksClienteId : undefined) ??
    (await sistema.buscarClientePorTelefone(local, ctx.conversa.telefone))?.id ??
    null;
  if (!clienteId) return { clienteId: null, lista: [] };
  const lista = await sistema.listarAgendamentosDoCliente(local, clienteId, dataISO(ctx.agora), dataISO(new Date(ctx.agora.getTime() + dias * DIA)));
  return { clienteId, lista: lista.filter((a) => !cancelado(tipo, a)) };
}

/**
 * dono 03/12 (Tássia: "tá bagunçando tudo no agendamento, a cliente já marcada"): os horários da cliente em TODAS as
 * unidades com agenda (antes só a unidade em que ia marcar: quem tinha horário na outra loja era marcada de novo).
 */
async function agendamentosEmTodas(ctx: ContextoFerramentas, dias: number, fora?: string): Promise<Array<{ unidade: string; a: AgendamentoDoSistema }>> {
  const r: Array<{ unidade: string; a: AgendamentoDoSistema }> = [];
  for (const u of unidadesComAgenda()) {
    if (u === fora) continue;
    try {
      for (const a of (await agendamentosDa(ctx, u, dias)).lista) r.push({ unidade: u, a });
    } catch {
      /* sem a lista desta unidade: segue com as outras */
    }
  }
  return r;
}
const descreverHorario = (unidade: string, a: AgendamentoDoSistema) =>
  `${a.servico?.nome ?? 'horário'} em ${String(a.dataHoraInicio).replace('T', ' ').slice(0, 16)} na ${unidadeDe(unidade).nome} (id ${a.id})`;
/** A Sintonia já registra a cliente como agendada (Agendado/Confirmação), mesmo que a agenda não mostre (outro cadastro). */
const MSG_ETAPA_AGENDADA =
  'Na Sintonia esta cliente já está como AGENDADA: ela pode já ter horário (a recepção pode ter marcado em outro cadastro ou outro telefone). Não ofereça nem marque horário novo agora: pergunte se ela já tem horário marcado. Só marque se ela disser que NÃO tem ou que quer MAIS um (aí chame agendar com ja_conferiu_agendamentos=true). Se ela quer trocar o horário, passe para a equipe.';

/** "2026-11-07T14:00:00" → mesmo dia e hora? */
const mesmoHorario = (a: AgendamentoDoSistema, data: string, hora: string) => {
  const d = horaDoSistema(String(a.dataHoraInicio));
  return Boolean(d) && dataISO(d!) === data && horaHHmm(d!) === hora.padStart(5, '0');
};

/** Horários livres do mesmo dia (para oferecer quando o escolhido foi ocupado), sem nome de profissional. */
async function alternativas(ctx: ContextoFerramentas, unidade: string, data: string, servicoId: number): Promise<string> {
  try {
    const livres = await horariosLivres(ctx.agenda, unidade, data, servicoId, undefined, ctx.agora);
    const l = filtrarPelaUnidade(unidade, juntarHorarios(livres), false).slice(0, 6);
    return l.length ? ` Ainda livres nesse dia: ${l.join(', ')}.` : ' Não sobrou horário livre nesse dia: ofereça outro dia.';
  } catch {
    return ' Consulte consultar_horarios de novo antes de oferecer outro horário.';
  }
}

// ---------------------------------------------------------------- serena-regras: horários padrão, serviço e profissional

/** Todos os horários livres do dia (de qualquer profissional), sem repetir, em ordem. */
export const juntarHorarios = (livres: Array<{ horarios: string[] }>): string[] => [...new Set(livres.flatMap((p) => p.horarios))].sort();

/**
 * Horários que a IA pode falar/marcar na unidade (Empresa › Unidades):
 * - sem horários padrão: todos os livres;
 * - normal: só os padrão que estão livres;
 * - a cliente pediu outro horário (`outros`): os padrão e, se a unidade tem "último horário especial", os livres até ele.
 */
export function filtrarPelaUnidade(unidade: string, livres: string[], outros: boolean): string[] {
  const u = unidadeDe(unidade);
  if (!u.horariosPadrao.length) return livres;
  const padrao = new Set(u.horariosPadrao);
  return livres.filter((h) => padrao.has(h) || (outros && u.ultimoHorarioEspecial !== null && h <= u.ultimoHorarioEspecial));
}

/** A unidade deixa marcar esse horário? (padrão, ou até o último horário especial) */
export function horaPermitida(unidade: string, hora: string): boolean {
  return filtrarPelaUnidade(unidade, [hora.padStart(5, '0')], true).length > 0;
}

/** O serviço em que a IA marca: o que veio, o padrão da unidade, o "Essencial" ou um único "avaliação". Sem nenhum: recusa explicando. */
export async function servicoEscolhido(ctx: ContextoFerramentas, unidade: string, servicoId: number | null | undefined): Promise<ServicoAgenda> {
  const servicos = await servicosDa(ctx, unidade);
  if (servicoId) {
    const s = servicos.find((x) => x.id === servicoId);
    if (!s) throw new RecusaFerramenta(`O serviço ${servicoId} não existe na agenda de ${unidadeDe(unidade).nome}. Use servico_id null (serviço padrão) ou ver_servicos.`);
    return s;
  }
  const s = servicoParaAgendar(unidade, servicos);
  if (!s) throw new RecusaFerramenta(`A unidade ${unidadeDe(unidade).nome} não tem serviço padrão para agendar (Empresa › Unidades). Use ver_servicos e passe o servico_id do procedimento principal, sem perguntar o procedimento à cliente.`);
  return s;
}

const semAcentoMin = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();

/** Profissional pedida pela cliente pelo nome (ou apelido). */
async function profissionalPeloNome(ctx: ContextoFerramentas, unidade: string, nome: string): Promise<{ id: number; nome: string } | null> {
  const { sistema, local } = agendaDaUnidade(ctx.agenda, unidade);
  const alvo = semAcentoMin(nome);
  if (!alvo) return null;
  const lista = await sistema.listarProfissionais(local);
  const achou =
    lista.find((p) => semAcentoMin(p.apelido ?? '') === alvo || semAcentoMin(p.nome) === alvo) ??
    lista.find((p) => semAcentoMin(`${p.apelido ?? ''} ${p.nome}`).split(/\s+/).includes(alvo.split(/\s+/)[0]!));
  return achou ? { id: achou.id, nome: achou.apelido || achou.nome } : null;
}

/** Na agenda de verdade (sem espelho): quem está livre nesse horário. */
async function profissionalLivreNaHora(ctx: ContextoFerramentas, unidade: string, data: string, hora: string, servicoId: number): Promise<number | null> {
  const { sistema, local } = agendaDaUnidade(ctx.agenda, unidade);
  const lista = await sistema.horariosVagos(local, data, { servicoId });
  return lista.find((p) => (p.horariosVagos ?? []).includes(hora.padStart(5, '0')))?.id ?? null;
}

/**
 * Confere o horário na agenda logo antes de gravar (a cliente pode ter demorado a responder e outra pessoa
 * ter ocupado). Se a agenda não responder à conferência, segue: o próprio sistema recusa horário ocupado.
 */
async function conferirLivre(ctx: ContextoFerramentas, unidade: string, data: string, hora: string, servicoId: number, profissionalId: number): Promise<boolean> {
  try {
    const { sistema, local } = agendaDaUnidade(ctx.agenda, unidade);
    const lista = await sistema.horariosVagos(local, data, { servicoId, profissionalId });
    const p = lista.find((x) => Number(x.id) === Number(profissionalId));
    return Boolean(p && (p.horariosVagos ?? []).includes(hora.padStart(5, '0')));
  } catch {
    return true;
  }
}

async function exigirEscritaComIa(ctx: ContextoFerramentas, oQue: string): Promise<void> {
  if (!ctx.podeEscrever) throw new RecusaFerramenta(`Modo sugestão: não ${oQue}. Escreva a mensagem propondo para a atendente revisar.`);
  if (ctx.aindaComIa && !(await ctx.aindaComIa().catch(() => true))) {
    throw new RecusaFerramenta(`A equipe assumiu esta conversa agora: não ${oQue}. Não responda mais nada.`);
  }
}

function antigoDe(unidade: string, a: AgendamentoDoSistema): AgendamentoAntigo {
  return { id: a.id, unidade, inicio: String(a.dataHoraInicio), servico: a.servico?.nome ?? null };
}

async function rodar(nome: string, entrada: unknown, ctx: ContextoFerramentas): Promise<unknown> {
  const { agenda, conversa, agora } = ctx;
  switch (nome) {
    case 'ver_servicos': {
      const i = ENTRADAS.ver_servicos.parse(entrada);
      const servicos = await servicosDa(ctx, i.unidade);
      const l = servicos
        .filter((s) => s.visivelParaCliente !== false)
        .map((s) => ({
          id: s.id,
          nome: s.nome,
          categoria: s.categoria ?? null,
          duracao_min: s.duracaoEmMinutos,
          // dono 02/12: progressiva/alisamento: preço só pela tabela de valores fixos (imagem), nunca o do cadastro.
          ...(ehPrecoDaTabela(s) ? { preco: null, preco_promocional_hoje: null, preco_pela_tabela: true } : { preco: s.preco, preco_promocional_hoje: s.valorPromocional ?? null }),
        }));
      if (!l.length) return 'Nenhum serviço cadastrado na agenda desta unidade. Não invente serviço nem preço: use passar_para_humano.';
      // trinks-limite: lista guardada (o sistema está no limite ou fora): serve, mas pode estar desatualizada.
      const velha = desatualizadoDesde(servicos);
      return velha
        ? { aviso: `Lista guardada em ${dataISO(velha)} (a agenda não respondeu agora): pode estar desatualizada. Confirme o preço com a equipe antes de prometer.`, servicos: l }
        : l;
    }
    case 'consultar_horarios': {
      const i = ENTRADAS.consultar_horarios.parse(entrada);
      if (i.data < dataISO(agora)) throw new RecusaFerramenta(`Essa data já passou (hoje é ${dataISO(agora)}). Ofereça um dia de hoje em diante.`);
      if (i.data > dataISO(new Date(agora.getTime() + 120 * DIA))) throw new RecusaFerramenta('A agenda só abre até 120 dias à frente. Ofereça uma data mais próxima.');
      const semAtendimento = diaSemAtendimento(i.data); // dono 03/12
      if (semAtendimento) throw new RecusaFerramenta(`Dia ${i.data.slice(8, 10)}/${i.data.slice(5, 7)} não teremos atendimento (${semAtendimento}). Não marque nem ofereça horário nesse dia: avise a cliente com gentileza e ofereça outro dia.`);
      // serena-regras: sem perguntar procedimento: o serviço padrão de agendamento da unidade.
      const servico = await servicoEscolhido(ctx, i.unidade, i.servico_id);
      // Profissional só quando a CLIENTE pediu (pelo nome ou já com o id).
      let pedida: { id: number; nome: string } | null = null;
      if (i.profissional_nome?.trim()) {
        pedida = await profissionalPeloNome(ctx, i.unidade, i.profissional_nome);
        if (!pedida) {
          const livres = filtrarPelaUnidade(i.unidade, juntarHorarios(await horariosLivres(agenda, i.unidade, i.data, servico.id, undefined, agora, { espelho: true })), Boolean(i.outros_horarios));
          return {
            profissional_pedida: i.profissional_nome,
            encontrada: false,
            horarios: livres,
            instrucao: `Não há profissional com esse nome nesta unidade. Não cite nome de ninguém: ${livres.length ? 'ofereça estes horários.' : 'ofereça outro dia.'}`,
          };
        }
      } else if (i.profissional_id) {
        const { sistema, local } = agendaDaUnidade(agenda, i.unidade);
        const p = (await sistema.listarProfissionais(local)).find((x) => x.id === i.profissional_id);
        if (p) pedida = { id: p.id, nome: p.apelido || p.nome };
      }
      const todas = await horariosLivres(agenda, i.unidade, i.data, servico.id, undefined, agora, { espelho: true });
      const livres = filtrarPelaUnidade(i.unidade, juntarHorarios(todas), Boolean(i.outros_horarios));
      const feriado = feriadoNacional(i.data);
      const dia = new Date(`${i.data}T12:00:00-03:00`).getUTCDay();
      const u = unidadeDe(i.unidade);
      const fechadoNoCadastro = !u.horario[dia as 0];
      const avisos: string[] = [];
      if (temHorario(conversa.etapa)) avisos.push(MSG_ETAPA_AGENDADA); // dono 03/12
      if (feriado) avisos.push(`Esse dia é feriado (${feriado}). Avise a cliente e confirme que ela quer mesmo esse dia.`);
      if (pedida) {
        const daPedida = filtrarPelaUnidade(i.unidade, todas.find((p) => p.profissionalId === pedida!.id)?.horarios ?? [], Boolean(i.outros_horarios));
        if (daPedida.length) {
          return {
            data: i.data,
            profissional_pedida: pedida.nome,
            profissional_id: pedida.id,
            livre: true,
            horarios: daPedida,
            instrucao: `A cliente pediu ${pedida.nome}: estes são os horários livres dela. Se ela escolher, agende com profissional_id ${pedida.id} (fica anotado PD).`,
            ...(avisos.length ? { aviso: avisos.join(' ') } : {}),
          };
        }
        return {
          data: i.data,
          profissional_pedida: pedida.nome,
          livre: false,
          horarios: livres,
          instrucao: `${pedida.nome} não está livre nesse dia. Diga isso com gentileza e ${livres.length ? 'ofereça estes horários sem citar nome de nenhuma profissional' : 'ofereça outro dia'}.`,
          ...(avisos.length ? { aviso: avisos.join(' ') } : {}),
        };
      }
      if (!livres.length) {
        const foraDoPadrao = u.horariosPadrao.length && juntarHorarios(todas).length > 0;
        return `Nenhum horário livre nesse dia${foraDoPadrao && !i.outros_horarios ? ' nos horários que a unidade oferece' : ''}${fechadoNoCadastro ? ' (pelo cadastro, a unidade não abre nesse dia da semana)' : ''}${feriado ? ` (é feriado: ${feriado})` : ''}. Ofereça outro dia (consulte antes de dizer qualquer horário).`;
      }
      return {
        data: i.data,
        unidade: u.nome,
        horarios: livres,
        instrucao: i.outros_horarios
          ? 'A cliente pediu outro horário: estes são todos os que dá para marcar nesse dia. Diga só os que respondem ao pedido dela, na mesma linha, um ao lado do outro. Não cite profissional.'
          : 'Responda "Temos esses horários" (sem dois-pontos) com exatamente estes na MESMA linha, um ao lado do outro (ex.: "Temos esses horários 9h, 12h30 e 15h30"), nunca em lista. Pode escrever a hora do jeito falado (9h, 12h30). Não ofereça outros nem cite profissional.',
        ...(avisos.length ? { aviso: avisos.join(' ') } : {}),
      };
    }
    case 'buscar_cliente': {
      const i = ENTRADAS.buscar_cliente.parse(entrada);
      const { sistema, local } = agendaDaUnidade(agenda, i.unidade);
      const telefone = i.telefone?.trim() ? normalizarCelular(i.telefone) : conversa.telefone;
      if (i.telefone?.trim() && !telefone) throw new RecusaFerramenta('Esse telefone não parece um celular válido (com DDD). Peça o número de novo.');
      const achados: Array<{ cliente_id: number; nome: string | null; achada_por: string }> = [];
      const porTel = telefone ? await sistema.buscarClientePorTelefone(local, telefone) : null;
      if (porTel) achados.push({ cliente_id: porTel.id, nome: porTel.nome, achada_por: 'telefone' });
      if (!porTel && i.nome?.trim() && sistema.buscarClientesPorNome) {
        for (const c of (await sistema.buscarClientesPorNome(local, i.nome)).filter((x) => mesmoNome(x.nome, i.nome!)).slice(0, 3)) achados.push({ cliente_id: c.id, nome: c.nome, achada_por: 'nome' });
      }
      for (const a of achados) ctx.sessao?.clientesVistos.add(`${i.unidade}:${a.cliente_id}`);
      if (!achados.length) return 'Nenhum cadastro encontrado: é cliente nova. Na hora de agendar, peça nome completo, data de nascimento e e-mail.';
      return {
        clientes: achados,
        instrucao:
          achados.length > 1
            ? 'Mais de um cadastro com esse nome: confirme com a cliente qual é (pelo telefone) antes de agendar.'
            : achados[0]!.achada_por === 'nome'
              ? `Achado pelo nome: confirme com a cliente ("É para você, ${(achados[0]!.nome ?? '').split(' ')[0]}?") e use cliente_id ${achados[0]!.cliente_id} no agendar.`
              : 'Cadastro encontrado: não peça os dados de novo.',
      };
    }
    case 'ver_agendamentos_da_cliente': {
      const i = ENTRADAS.ver_agendamentos_da_cliente.parse(entrada);
      const { clienteId, lista } = await agendamentosDa(ctx, i.unidade, 60);
      const outras = await agendamentosEmTodas(ctx, 60, i.unidade); // dono 03/12: as outras lojas também
      const todos = [...lista.map((a) => ({ unidade: i.unidade, a })), ...outras];
      if (!clienteId && !outras.length) {
        return temHorario(conversa.etapa) ? `Não achei cadastro com este telefone na agenda. ${MSG_ETAPA_AGENDADA}` : 'Cliente ainda não tem cadastro na agenda do salão.';
      }
      return todos.length
        ? todos.map(({ unidade, a }) => ({
            id: a.id,
            unidade: unidadeDe(unidade).nome,
            servico: a.servico?.nome,
            inicio: a.dataHoraInicio,
            status: a.status?.nome,
          }))
        : temHorario(conversa.etapa) ? `Nenhum horário achado com este telefone. ${MSG_ETAPA_AGENDADA}` : 'Nenhum horário marcado.';
    }
    case 'corrigir_nome': {
      const i = ENTRADAS.corrigir_nome.parse(entrada);
      ctx.acoes.push({ tipo: 'nome', nome: i.nome });
      return 'ok: nome guardado. Chame a cliente por ele daqui para frente.';
    }
    case 'definir_unidade': {
      // unidade-cliente: só as unidades que agendam (as mesmas da pergunta "Para qual unidade…").
      const i = ENTRADAS.definir_unidade.parse(entrada);
      if (!unidadesParaIa().includes(i.unidade)) throw new RecusaFerramenta(`Essa unidade não está marcando horário agora. Ofereça: ${unidadesParaIa().map((u) => unidadeDe(u).nome).join(', ')}.`);
      const antes = ctx.acoes.findIndex((a) => a.tipo === 'unidade');
      if (antes >= 0) ctx.acoes.splice(antes, 1); // vale a última escolha
      ctx.acoes.push({ tipo: 'unidade', unidade: i.unidade });
      return `ok: conversa ligada à unidade ${unidadeDe(i.unidade).nome}.`;
    }
    case 'registrar_etapa': {
      const i = ENTRADAS.registrar_etapa.parse(entrada);
      ctx.acoes.push({ tipo: 'etapa', etapa: i.etapa, motivo: i.motivo });
      return 'ok';
    }
    case 'agendar': {
      const i = ENTRADAS.agendar.parse(entrada);
      await exigirEscritaComIa(ctx, 'agende');
      const hora = i.hora.padStart(5, '0');
      if (deDataEHora(i.data, hora).getTime() <= agora.getTime()) throw new RecusaFerramenta('Esse horário já passou. Ofereça um horário de agora em diante.');
      const semAtendimento = diaSemAtendimento(i.data); // dono 03/12
      if (semAtendimento) throw new RecusaFerramenta(`Dia ${i.data.slice(8, 10)}/${i.data.slice(5, 7)} não teremos atendimento (${semAtendimento}). Não marque nem ofereça horário nesse dia: avise a cliente com gentileza e ofereça outro dia.`);
      // serena-regras: só os horários que a unidade oferece (ou até o último horário especial, quando a cliente pediu outro).
      // Valem para a IA do WhatsApp; a equipe (pela Serena da tela, `origemAgendamento`) marca no horário que quiser.
      const daIa = !ctx.origemAgendamento;
      if (daIa && !horaPermitida(i.unidade, hora)) {
        const u = unidadeDe(i.unidade);
        throw new RecusaFerramenta(
          `A unidade ${u.nome} só marca nos horários ${u.horariosPadrao.join(', ')}${u.ultimoHorarioEspecial ? ` ou, se a cliente pedir outro, até ${u.ultimoHorarioEspecial}` : ''}. Use consultar_horarios e ofereça um desses.`,
        );
      }
      const servico = await servicoEscolhido(ctx, i.unidade, i.servico_id);
      const outra = Boolean(i.para_outra_pessoa);
      const telOutra = outra && i.telefone_outra_pessoa?.trim() ? normalizarCelular(i.telefone_outra_pessoa) : null;
      if (outra && i.telefone_outra_pessoa?.trim() && !telOutra) throw new RecusaFerramenta('O telefone da outra pessoa não parece um celular válido (com DDD). Peça de novo ou mande null.');
      // Cadastro escolhido pela IA (achado pelo nome): só um que ela viu de verdade nesta conversa.
      if (i.cliente_id) {
        const vistos = new Set([...(ctx.sessao?.clientesVistos ?? []), ...(await idsConhecidos(conversa.telefone))]);
        if (!vistos.has(`${i.unidade}:${i.cliente_id}`)) throw new RecusaFerramenta('Esse cliente_id não veio de buscar_cliente nesta unidade. Use buscar_cliente (ou cliente_id null).');
      }
      const chave = `${i.unidade}|${i.data}|${hora}|${servico.id}|${i.profissional_id ?? '-'}|${outra ? `outra:${i.nome_cliente ?? ''}` : 'ela'}`;
      // Mesma chamada de novo nesta resposta: devolve o que já foi feito (nunca marca duas vezes).
      const ja = ctx.sessao?.feitos.get(chave);
      if (ja) return ja;
      // Horários que ela já tem: o mesmo horário (tentativa repetida depois de uma falha) = já está marcado.
      let existentes: { clienteId: number | null; lista: AgendamentoDoSistema[] } = { clienteId: null, lista: [] };
      if (!outra) {
        try {
          existentes = await agendamentosDa(ctx, i.unidade);
        } catch {
          /* sem a lista, segue: o sistema ainda recusa conflito */
        }
        const igual = existentes.lista.find((a) => mesmoHorario(a, i.data, hora) && (a.servico?.id === undefined || a.servico.id === servico.id));
        if (igual && existentes.clienteId) {
          const r = await resultadoDeExistente(ctx, i, igual, existentes.clienteId);
          ctx.sessao?.feitos.set(chave, r);
          return r;
        }
        if (existentes.lista.length && !i.ja_conferiu_agendamentos) {
          const l = existentes.lista.slice(0, 5).map((a) => `${a.servico?.nome ?? 'horário'} em ${String(a.dataHoraInicio).replace('T', ' ').slice(0, 16)} (id ${a.id})`);
          throw new RecusaFerramenta(
            `Ela já tem horário marcado: ${l.join('; ')}. Pergunte se quer MAIS um horário (aí chame agendar de novo com ja_conferiu_agendamentos=true) ou se quer trocar o que já tem (use remarcar_agendamento).`,
          );
        }
        // dono 03/12: horário em OUTRA unidade, ou a Sintonia já registra a cliente como agendada.
        if (!i.ja_conferiu_agendamentos) {
          const outras = await agendamentosEmTodas(ctx, 120, i.unidade);
          if (outras.length) {
            throw new RecusaFerramenta(
              `Ela já tem horário marcado em outra unidade: ${outras.slice(0, 5).map((x) => descreverHorario(x.unidade, x.a)).join('; ')}. Não marque outro: confirme com ela esse horário. Só marque se ela pedir claramente MAIS um (aí ja_conferiu_agendamentos=true); para trocar, passe para a equipe.`,
            );
          }
          if (!existentes.lista.length && temHorario(conversa.etapa)) throw new RecusaFerramenta(MSG_ETAPA_AGENDADA);
        }
      }
      // serena-regras: cadastro novo só com nome completo (cliente nova ou outra pessoa); quem já tem cadastro não informa nada.
      const temCadastro = Boolean(i.cliente_id || (!outra && existentes.clienteId));
      // Sem cadastro nesta unidade mas com cadastro em outra: usa o nome de lá (não pergunta de novo).
      const conhecida = !outra && !temCadastro && !i.nome_cliente?.trim() ? await conhecerCliente(agenda, conversa, agora, { prazoMs: 3000 }).catch(() => null) : null;
      const nome = i.nome_cliente?.trim() || conhecida?.nome || '';
      // tabela-fim: cliente nova = sem cadastro na agenda (nem nesta unidade nem em outra): define a tabela do fim.
      const clienteNova = !outra && !temCadastro && !conhecida?.conhecida;
      if (daIa && !temCadastro && nome.length < 3) {
        throw new RecusaFerramenta(
          outra
            ? 'Para agendar para outra pessoa, peça o nome completo dela (e, se ela souber, data de nascimento, e-mail e telefone) e chame agendar de novo.'
            : 'Cliente nova (sem cadastro na agenda): peça nome completo, data de nascimento e e-mail e chame agendar de novo com esses dados.',
        );
      }
      // Profissional: só a que a cliente pediu; senão quem estiver livre nessa hora (conferido na agenda de verdade).
      let profissionalId = i.profissional_id ?? null;
      if (profissionalId) {
        if (!(await conferirLivre(ctx, i.unidade, i.data, hora, servico.id, profissionalId))) {
          throw new RecusaFerramenta(`O horário ${hora} de ${i.data} não está mais livre com a profissional escolhida.${await alternativas(ctx, i.unidade, i.data, servico.id)} Peça desculpas e ofereça outro, sem citar nome de ninguém.`);
        }
      } else {
        profissionalId = await profissionalLivreNaHora(ctx, i.unidade, i.data, hora, servico.id).catch(() => null);
        if (!profissionalId) throw new RecusaFerramenta(`O horário ${hora} de ${i.data} não está mais livre.${await alternativas(ctx, i.unidade, i.data, servico.id)} Peça desculpas e ofereça outro.`);
      }
      const r = await agendarComConferencia(
        ctx,
        {
          unidade: i.unidade,
          servico_id: servico.id,
          profissional_id: profissionalId,
          data: i.data,
          nome_cliente: nome || conversa.nome || 'Cliente',
          ...(i.cliente_id ? { cliente_id: i.cliente_id } : !outra && existentes.clienteId ? { cliente_id: existentes.clienteId } : {}),
          ...(outra ? { para_outra: { telefone: telOutra ?? undefined } } : {}),
          extras: { ...(i.data_nascimento ? { dataNascimento: i.data_nascimento } : {}), ...(i.email ? { email: i.email } : {}) },
          marcas: daIa && i.profissional_id ? ['PD'] : [],
          ...(clienteNova ? { clienteNova: true } : {}),
        },
        hora,
      );
      if (!outra) esquecerCliente(conversa.telefone);
      ctx.sessao?.feitos.set(chave, r);
      return r;
    }
    case 'remarcar_agendamento': {
      const i = ENTRADAS.remarcar_agendamento.parse(entrada);
      await exigirEscritaComIa(ctx, 'remarque');
      if (!i.cliente_confirmou) throw new RecusaFerramenta('Antes de remarcar, confirme com a cliente o horário antigo e o novo. Chame de novo só depois que ela disser que sim.');
      const { sistema } = agendaDaUnidade(agenda, i.unidade);
      if (!sistema.cancelarAgendamento) throw new RecusaFerramenta('Esta agenda ainda não deixa a IA cancelar horário. Use passar_para_humano para a equipe remarcar.');
      const hora = i.hora.padStart(5, '0');
      if (deDataEHora(i.data, hora).getTime() <= agora.getTime()) throw new RecusaFerramenta('O horário novo já passou. Ofereça um horário de agora em diante.');
      if (!ctx.origemAgendamento && !horaPermitida(i.unidade, hora)) throw new RecusaFerramenta(`Esse horário não está entre os que a unidade oferece. Use consultar_horarios e ofereça um deles.`);
      const { clienteId, lista } = await agendamentosDa(ctx, i.unidade);
      const atual = lista.find((a) => a.id === i.agendamento_id);
      if (!atual || !clienteId) throw new RecusaFerramenta('Esse horário não está entre os horários futuros desta cliente. Use ver_agendamentos_da_cliente para pegar o id certo.');
      if (mesmoHorario(atual, i.data, hora)) throw new RecusaFerramenta('O horário novo é igual ao atual: nada a remarcar.');
      const chave = `remarcar|${i.agendamento_id}|${i.data}|${hora}`;
      const ja = ctx.sessao?.feitos.get(chave);
      if (ja) return ja;
      // O mesmo serviço do horário atual (se existe na agenda), senão o padrão da unidade.
      const servico = await servicoEscolhido(ctx, i.unidade, i.servico_id ?? ((await servicosDa(ctx, i.unidade)).some((x) => x.id === atual.servico?.id) ? atual.servico!.id : null));
      let profissionalId = i.profissional_id ?? null;
      if (profissionalId && !(await conferirLivre(ctx, i.unidade, i.data, hora, servico.id, profissionalId))) profissionalId = null;
      if (!profissionalId) profissionalId = await profissionalLivreNaHora(ctx, i.unidade, i.data, hora, servico.id).catch(() => null);
      if (!profissionalId) {
        throw new RecusaFerramenta(`O horário ${hora} de ${i.data} não está livre.${await alternativas(ctx, i.unidade, i.data, servico.id)} O horário antigo continua marcado.`);
      }
      // Marca o novo ANTES de cancelar o antigo: se algo falhar no meio, a cliente nunca fica sem horário.
      const novo = await agendarComConferencia(ctx, { unidade: i.unidade, servico_id: servico.id, profissional_id: profissionalId, data: i.data, nome_cliente: conversa.nome ?? 'Cliente', cliente_id: clienteId, marcas: !ctx.origemAgendamento && i.profissional_id ? ['PD'] : [] }, hora);
      const acaoNova = ctx.acoes.pop() as Extract<AcaoAgente, { tipo: 'agendou' }>;
      let cancelou = true;
      let erroCancelar: string | undefined;
      try {
        await sistema.cancelarAgendamento(agendaDaUnidade(agenda, i.unidade).local, i.agendamento_id);
        const d = horaDoSistema(String(atual.dataHoraInicio));
        espelhoAtivo()?.sujar(i.unidade, d ? dataISO(d) : undefined);
      } catch (e) {
        cancelou = false;
        erroCancelar = e instanceof Error ? e.message : String(e);
      }
      esquecerCliente(conversa.telefone);
      ctx.acoes.push({ tipo: 'remarcou', antigo: antigoDe(i.unidade, atual), agendamento: acaoNova.agendamento, clienteTrinksId: acaoNova.clienteTrinksId, cancelouAntigo: cancelou, ...(erroCancelar ? { erroCancelar } : {}) });
      const r = {
        ...(novo as object),
        remarcado: true,
        antigo_cancelado: cancelou,
        ...(cancelou ? {} : { aviso: 'O horário novo está marcado, mas o antigo não foi cancelado: a equipe foi avisada para cancelar. Diga à cliente que o novo está confirmado.' }),
      };
      ctx.sessao?.feitos.set(chave, r);
      return r;
    }
    case 'cancelar_agendamento': {
      const i = ENTRADAS.cancelar_agendamento.parse(entrada);
      await exigirEscritaComIa(ctx, 'cancele');
      if (!i.cliente_confirmou) throw new RecusaFerramenta('Antes de cancelar, ofereça remarcar e confirme com a cliente qual horário ela quer cancelar. Chame de novo só depois do sim.');
      const { sistema, local } = agendaDaUnidade(agenda, i.unidade);
      if (!sistema.cancelarAgendamento) throw new RecusaFerramenta('Esta agenda ainda não deixa a IA cancelar horário. Use passar_para_humano para a equipe cancelar.');
      const chave = `cancelar|${i.agendamento_id}`;
      const ja = ctx.sessao?.feitos.get(chave);
      if (ja) return ja;
      const { lista } = await agendamentosDa(ctx, i.unidade);
      const atual = lista.find((a) => a.id === i.agendamento_id);
      if (!atual) throw new RecusaFerramenta('Esse horário não está entre os horários futuros desta cliente (talvez já tenha sido cancelado). Use ver_agendamentos_da_cliente.');
      await sistema.cancelarAgendamento(local, i.agendamento_id);
      const d = horaDoSistema(String(atual.dataHoraInicio));
      espelhoAtivo()?.sujar(i.unidade, d ? dataISO(d) : undefined); // serena-regras: o espelho relê o dia
      esquecerCliente(conversa.telefone);
      const restam = lista.filter((a) => a.id !== i.agendamento_id).length;
      ctx.acoes.push({ tipo: 'cancelou', antigo: antigoDe(i.unidade, atual), motivo: i.motivo, restam });
      const r = { ok: true, cancelado: atual.dataHoraInicio, servico: atual.servico?.nome ?? null, outros_horarios_marcados: restam };
      ctx.sessao?.feitos.set(chave, r);
      return r;
    }
    case 'passar_para_humano': {
      const i = ENTRADAS.passar_para_humano.parse(entrada);
      if (!ctx.podeEscrever) throw new RecusaFerramenta('Modo sugestão: apenas sugira que alguém da equipe continue.');
      const falhas = ctx.sessao?.falhas?.length ? ` [o sistema recusou: ${ctx.sessao.falhas.slice(-3).join(' | ')}]` : '';
      ctx.acoes.push({ tipo: 'passar_para_humano', motivo: `${i.motivo}${falhas}`.slice(0, 1500) });
      return 'ok: a equipe foi avisada. Diga à cliente que alguém da equipe vai continuar o atendimento.';
    }
    case 'marcar_tag': {
      const i = z.object({ nome: z.string() }).parse(entrada);
      const alvo = i.nome.trim().toLowerCase();
      const existente = (ctx.tagsDisponiveis ?? []).find((n) => n.toLowerCase() === alvo);
      if (!existente) throw new RecusaFerramenta('Essa tag não existe. Use só as tags da lista; a IA não cria tags.');
      if (!ctx.acoes.some((a) => a.tipo === 'marcar_tag' && a.nome === existente)) ctx.acoes.push({ tipo: 'marcar_tag', nome: existente });
      return 'ok';
    }
    case 'cobrar_sinal_pix': {
      /* pix-sinal */
      if (!ctx.pix) throw new RecusaFerramenta('A loja não deixou a IA cobrar por Pix. Diga que alguém da equipe vai mandar o Pix.');
      if (!ctx.podeEscrever) throw new RecusaFerramenta('Modo sugestão: não cobre. Sugira na mensagem para a atendente mandar o Pix.');
      const i = z.object({ valor: z.number().finite().min(1).max(100_000), descricao: z.string().trim().max(120) }).parse(entrada);
      if (ctx.acoes.some((a) => a.tipo === 'cobrar_pix')) return 'ok: o Pix já vai nesta resposta.';
      ctx.acoes.push({ tipo: 'cobrar_pix', valor: Math.round(i.valor * 100) / 100, descricao: i.descricao || 'Sinal' });
      return 'ok: a mensagem do Pix e o código vão logo depois da sua resposta. Não escreva o código nem a chave; só avise que o Pix vem a seguir.';
    }
    default:
      if (FERRAMENTAS_CRM_NOMES.has(nome)) {
        if (!ctx.crm) throw new RecusaFerramenta('Esta ferramenta não está disponível agora.');
        return rodarFerramentaCrm(nome, entrada, { ...ctx, crm: ctx.crm });
      }
      throw new RecusaFerramenta(`Ferramenta desconhecida: ${nome}`);
  }
}

type PedidoIa = {
  unidade: string;
  servico_id: number;
  profissional_id: number;
  data: string;
  nome_cliente: string;
  /** serena-regras */
  cliente_id?: number;
  para_outra?: { telefone?: string };
  extras?: { dataNascimento?: string; email?: string };
  marcas?: string[];
  /** tabela-fim: a cliente não tinha cadastro na agenda. */
  clienteNova?: boolean;
};

/**
 * Grava na agenda. Se a agenda falhar sem dizer "ocupado" (tempo esgotado, erro do servidor), confere se o horário
 * entrou mesmo assim antes de dizer que não deu: a cliente nunca recebe "não consegui" com o horário marcado.
 * Sempre registra a ação "agendou" (o remarcar troca pela dele).
 */
async function agendarComConferencia(ctx: ContextoFerramentas, i: PedidoIa, hora: string): Promise<unknown> {
  try {
    const r = await agendar(
      ctx.agenda,
      ctx.conversa,
      {
        unidade: i.unidade,
        servicoId: i.servico_id,
        profissionalId: i.profissional_id,
        data: i.data,
        hora,
        nomeCliente: i.nome_cliente,
        origem: ctx.origemAgendamento ?? 'IA via WhatsApp',
        ...(i.cliente_id ? { clienteId: i.cliente_id } : {}),
        ...(i.para_outra ? { paraOutraPessoa: i.para_outra } : {}),
        ...(i.extras && Object.keys(i.extras).length ? { extrasCliente: i.extras } : {}),
        ...(i.marcas?.length ? { marcas: i.marcas } : {}),
      },
      ctx.agora,
    );
    ctx.acoes.push({ tipo: 'agendou', clienteTrinksId: r.clienteTrinksId, agendamento: r.agendamento, ...(i.para_outra ? { paraOutraPessoa: true } : {}), ...(i.clienteNova ? { clienteNova: true } : {}) });
    // serena-regras: sem nome de profissional no que a IA lê (ela nunca cita ninguém para a cliente).
    const u = unidadeDe(i.unidade);
    return {
      ok: true,
      agendamento_id: r.agendamento.trinksId,
      servico: r.agendamento.servico,
      data: i.data,
      hora,
      unidade: u.nome,
      ...(u.endereco ? { endereco_no_cadastro: u.endereco } : {}),
      ...(i.marcas?.includes('PD') ? { profissional_pedida: true } : {}),
      ...(ehPrecoDaTabela({ nome: String(r.agendamento.servico ?? '') }) ? { valor: null, preco_pela_tabela: true } : { valor: r.valor }),
      // tabela-fim: a imagem da tabela vai sozinha depois da confirmação (o sistema manda; a IA não precisa chamar).
      proximo_passo: i.para_outra
        ? 'Mande a confirmação no modelo da base (data, horário, unidade e endereço).'
        : 'Mande a confirmação no modelo da base (data, horário, unidade e endereço). A imagem da tabela de preços o sistema manda sozinho logo depois: não chame enviar_tabela_precos e não escreva preços.',
    };
  } catch (e) {
    if (e instanceof ErroAgendamento) {
      if (e.codigo === 'horario_ocupado') throw new RecusaFerramenta(`${e.message}${await alternativas(ctx, i.unidade, i.data, i.servico_id)}`);
      throw e;
    }
    if (e instanceof ErroAgenda && e.status === 409) throw new RecusaFerramenta(`Horário ocupado.${await alternativas(ctx, i.unidade, i.data, i.servico_id)}`);
    // Falha "no escuro": confere se entrou.
    if (!i.para_outra) {
      try {
        const { clienteId, lista } = await agendamentosDa(ctx, i.unidade);
        const entrou = clienteId ? lista.find((a) => mesmoHorario(a, i.data, hora)) : undefined;
        if (entrou && clienteId) return resultadoDeExistente(ctx, i, entrou, clienteId);
      } catch {
        /* a agenda segue fora: cai no erro abaixo */
      }
    }
    throw e;
  }
}

/** Horário que já estava (ou entrou) na agenda: devolve como agendado, sem gravar de novo. */
async function resultadoDeExistente(ctx: ContextoFerramentas, i: Pick<PedidoIa, 'unidade'>, a: AgendamentoDoSistema, clienteId: number): Promise<unknown> {
  const inicio = horaDoSistema(a.dataHoraInicio) ?? new Date(`${String(a.dataHoraInicio).replace(' ', 'T').slice(0, 16)}:00-03:00`);
  const agendamento: Agendamento = {
    trinksId: a.id,
    unidade: i.unidade,
    servico: a.servico?.nome ?? 'Serviço',
    profissional: a.profissional?.nome ?? undefined,
    inicio,
    duracaoMin: a.duracaoEmMinutos,
  };
  ctx.acoes.push({ tipo: 'agendou', clienteTrinksId: clienteId, agendamento });
  return { ok: true, ja_estava_marcado: true, agendamento_id: a.id, servico: agendamento.servico, data: dataISO(inicio), hora: horaHHmm(inicio), unidade: unidadeDe(i.unidade).nome, valor: a.valor };
}
