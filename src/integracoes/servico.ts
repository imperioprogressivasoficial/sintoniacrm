import { randomUUID } from 'node:crypto';
import type pg from 'pg';
import { z } from 'zod';
import type { Sintonia } from '../app/sintonia.js';
import type { Contas } from '../auth/contas.js';
import { aplicarEdicao, contatoVazio, EdicaoContato, type ArmazemContatos, type Contato } from '../contatos/contatos.js';
import { ETAPAS, naEtapa, type Conversa, type ModoAtendimento, type UnidadeId } from '../domain.js';
import type { Funis } from '../funis/funis.js';
import { agendamentosEntre } from '../agenda/agenda-dia.js';
import { horariosLivres, instante, type LinkReuniao } from '../reunioes/reunioes.js';
import type { ArmazemRastreio } from '../rastreio/armazem.js';
import type { Repositorio } from '../store/repositorio.js';
import type { Tags } from '../tags/tags.js';
import { normalizarCelular } from '../util/telefone.js';
import { resumoConversa, resumoMensagem } from './webhooks.js';
import { idsUnidades, zUnidade } from '../unidades.js';
import { nomeOuTelefone } from '../contatos/nome.js';

/**
 * O que a API pública (/api/v1) e o MCP (/mcp) fazem, num lugar só. Sempre na empresa da chave:
 * nada daqui recebe empresaId de fora. Os envios e mudanças passam pelos mesmos caminhos da tela
 * (Sintonia.equipeEnviou, Funis.mover, Tags.marcar...), então eventos, automações e webhooks valem igual.
 */

export class ErroApi extends Error {
  constructor(
    readonly statusCode: number,
    readonly codigo: string,
    msg: string,
    readonly extra: Record<string, unknown> = {},
  ) {
    super(msg);
  }
}

export const naoEncontrado = (o = 'Registro') => new ErroApi(404, 'nao_encontrado', `${o} não encontrado.`);
const indisponivel = (o: string) => new ErroApi(501, 'indisponivel', `${o} não está disponível nesta instalação.`);

/** Quem está chamando: a chave (e a empresa dela). */
export interface Contexto {
  empresaId: string;
  chaveId: string;
  nomeChave: string;
  /** Quem criou a chave (responsável padrão das tarefas criadas por ela). */
  criadaPor: string | null;
}

export interface OpcoesServicoApi {
  repo: Repositorio;
  sintonia: Pick<Sintonia, 'equipeEnviou' | 'mudarModo' | 'renomearCliente'> & Partial<Pick<Sintonia, 'comConversa'>>;
  /** Por qual número a unidade fala (o mesmo da tela "Nova conversa"). */
  canalDa?: (unidade: UnidadeId) => { canalId: string } | { erro: string };
  modoInicial?: () => Promise<ModoAtendimento>;
  contatos?: ArmazemContatos;
  /** Selo de origem do lead (Rastreio), para o formulário do site. */
  origens?: Pick<ArmazemRastreio, 'gravarOrigem'>;
  /** Tags e funis da empresa (as instâncias são de uma empresa só). */
  tags?: (empresaId: string) => Tags | undefined;
  funis?: (empresaId: string) => Funis | undefined;
  /** Banco: agendamentos por link (reuniões) e tarefas (rotina). */
  pool?: pg.Pool;
  contas?: Pick<Contas, 'listarUsuarios'>;
  /** Avisado quando a API marca ou cancela uma reunião (webhook "agendamento.*"). */
  aoReuniao?: (tipo: 'criado' | 'cancelado', empresaId: string, reuniao: Record<string, unknown>) => void;
  /**
   * robustez: quem criou a chave ainda pode "Responder" clientes? Mandar mensagem pela API vale como responder pela
   * tela: se a pessoa perdeu a permissão (ou foi desativada), a chave dela não manda mensagem. Ausente = não confere.
   */
  podeResponder?: (usuarioId: string) => Promise<boolean>;
  /** ponte-rainha: unidade da Sintonia pelo id do estabelecimento no Trinks (ex.: "240643" → "sumare"). */
  unidadeDoEstabelecimento?: (id: string) => UnidadeId | undefined;
  agora?: () => Date;
}

// ------------------------------------------------------------------ paginação por cursor

export interface Pagina<T> {
  dados: T[];
  proximoCursor: string | null;
}

export const codificarCursor = (em: Date | string, id: string) => Buffer.from(JSON.stringify({ e: new Date(em).toISOString(), i: id })).toString('base64url');
export function lerCursor(c: string | undefined): { em: Date; id: string } | undefined {
  if (!c) return undefined;
  try {
    const j = JSON.parse(Buffer.from(c, 'base64url').toString('utf8')) as { e?: unknown; i?: unknown };
    if (typeof j.e !== 'string' || typeof j.i !== 'string' || Number.isNaN(Date.parse(j.e)) || j.i.length > 100) throw new Error();
    return { em: new Date(j.e), id: j.i };
  } catch {
    throw new ErroApi(400, 'cursor_invalido', 'Cursor inválido. Use o proximoCursor que veio na página anterior.');
  }
}

/** Ordem do mais novo para o mais velho, com o id como desempate; corta depois do cursor. */
function paginar<T>(lista: T[], em: (x: T) => Date, id: (x: T) => string, limite: number, cursor?: string): Pagina<T> {
  const c = lerCursor(cursor);
  const ordenada = [...lista].sort((a, b) => em(b).getTime() - em(a).getTime() || (id(a) < id(b) ? 1 : id(a) > id(b) ? -1 : 0));
  const depois = c ? ordenada.filter((x) => em(x).getTime() < c.em.getTime() || (em(x).getTime() === c.em.getTime() && id(x) < c.id)) : ordenada;
  const dados = depois.slice(0, limite);
  const ultimo = dados.at(-1);
  return { dados, proximoCursor: depois.length > limite && ultimo ? codificarCursor(em(ultimo), id(ultimo)) : null };
}

// ------------------------------------------------------------------ esquemas de entrada

const UNIDADE = zUnidade({ ativa: true });
export const Limite = z.coerce.number().int().min(1).max(100).default(25);
const Telefone = z.string().trim().min(8).max(40);
const Texto = z.string().trim().min(1, 'Escreva a mensagem.').max(4096);

export const FiltroContatos = z.object({ busca: z.string().trim().max(80).optional(), limite: Limite, cursor: z.string().max(400).optional() });
/** `origem: "site"` = formulário do site: ganha o selo Site e, se a pessoa já é contato, a ficha dela não é trocada. */
export const NovoContato = EdicaoContato.extend({ telefone: Telefone, unidade: UNIDADE.optional(), origem: z.enum(['site']).optional() });
export const FiltroConversas = z.object({
  limite: Limite,
  cursor: z.string().max(400).optional(),
  unidade: UNIDADE.optional(),
  etapa: z.enum(ETAPAS).optional(),
  telefone: z.string().max(40).optional(),
  atualizadaDesde: z.string().datetime({ offset: true }).optional(),
});
export const FiltroMensagens = z.object({ limite: Limite, cursor: z.string().max(400).optional() });
export const EnvioNumero = z.object({ telefone: Telefone, texto: Texto, nome: z.string().trim().max(80).optional(), unidade: UNIDADE.optional() });
export const MoverLead = z.object({ funilId: z.string().min(1).max(64).optional(), etapaId: z.string().min(1).max(64).optional(), etapa: z.string().trim().min(1).max(60).optional() })
  .refine((d) => d.etapaId || d.etapa, 'Informe etapaId ou o nome da etapa (etapa).');
export const ValorLead = z.object({ valor: z.number().min(0).max(10_000_000).nullable() });
export const AplicarTag = z.object({ tagId: z.string().min(1).max(64).optional(), nome: z.string().trim().min(1).max(40).optional() }).refine((d) => d.tagId || d.nome, 'Informe tagId ou nome.');
export const FiltroAgendamentos = z.object({ de: z.string().datetime({ offset: true }).optional(), ate: z.string().datetime({ offset: true }).optional() });
export const NovoAgendamento = z.object({
  linkId: z.string().uuid(),
  data: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use a data no formato AAAA-MM-DD.'),
  hora: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Use a hora no formato 09:00.'),
  nome: z.string().trim().min(2).max(120),
  telefone: z.string().trim().max(30).optional(),
  email: z.string().trim().email().max(160).optional(),
  observacao: z.string().trim().max(800).optional(),
});
/** ponte-rainha (dono 02/12): agendamento marcado fora da Sintonia (recepção na Trinks, visto pelo Espaço Rainha). */
export const AgendamentoExterno = z.object({
  idExterno: z.string().trim().min(1).max(120),
  origem: z.string().trim().min(1).max(40).default('espaco-rainha'),
  /** dono 04/12: pode faltar (ou vir inválido) quando vier idCliente: aí a cliente é achada pelo id dela no Trinks. */
  telefone: z.string().trim().max(30).nullish(),
  /** Id da cliente no Trinks. Sem telefone válido, é por ele que a cliente é contada (uma vez por dia). */
  idCliente: z.union([z.string(), z.number()]).transform((v) => String(v).trim()).pipe(z.string().min(1).max(40)).nullish(),
  nome: z.string().trim().max(120).nullish(),
  unidade: z.string().trim().min(1).max(40),
  inicio: z.string().datetime({ offset: true }),
  servico: z.string().trim().max(160).nullish(),
  profissional: z.string().trim().max(120).nullish(),
  marcadoPor: z.string().trim().max(120).nullish(),
  marcadoEm: z.string().datetime({ offset: true }).nullish(),
  /** dono 02/12: situação na agenda (agendado, confirmado, finalizado/atendido, faltou, cancelado). Pode vir de novo, atualizada. */
  status: z.string().trim().max(40).nullish(),
  /** Teste: responde o que aconteceria, sem gravar nada (nem conversa, nem evento). */
  simular: z.boolean().optional(),
}).refine((d) => !!(d.telefone || d.idCliente), { message: 'Mande o telefone ou o idCliente.', path: ['telefone'] });
/** dono 02/12: situação do agendamento, em palavras fixas (a meta e o pipeline leem daqui). */
export type StatusAgendamento = 'agendado' | 'confirmado' | 'finalizado' | 'faltou' | 'cancelado';
export function statusDoAgendamento(bruto: string | null | undefined): StatusAgendamento | null {
  const t = String(bruto ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();
  if (!t) return null;
  if (/cancel|desmarc/.test(t)) return 'cancelado';
  if (/falt|no.?show|nao compareceu|ausen/.test(t)) return 'faltou';
  if (/final|atendid|conclu|fechad|realizad|pago/.test(t)) return 'finalizado';
  if (/confirm/.test(t)) return 'confirmado';
  return 'agendado';
}

/** Eventos que guardam um horário marcado (dados.inicio). */
const TIPOS_COM_HORARIO = ['agendamento_ia', 'agendamento_equipe', 'agendamento_mensagem', 'agendamento_sistema', 'agendamento_importado'];
/** Sem quem marcou: vazio ou "Usuário desconhecido (iPhone)" (mandada do celular, sem saber quem). */
const semAtendente = (a: unknown) => !a || /^usu[aá]rio desconhecido/i.test(String(a));
/** ponte-rainha (dono 02/12): comanda fechada no sistema da loja, com o valor pago de verdade (Central de criativos). */
export const FechamentoExterno = z.object({
  idExterno: z.string().trim().min(1).max(120),
  origem: z.string().trim().min(1).max(40).default('espaco-rainha'),
  telefone: z.string().trim().min(8).max(30),
  unidade: z.string().trim().min(1).max(40).nullish(),
  total: z.number().min(0).max(1_000_000),
  itens: z.array(z.object({ nome: z.string().trim().max(160), tipo: z.string().trim().max(40).nullish(), quantidade: z.number().min(0).max(1000).nullish(), valor: z.number().min(0).max(1_000_000).nullish() })).max(100).default([]),
  fechadoEm: z.string().datetime({ offset: true }),
  simular: z.boolean().optional(),
});
export type ResultadoFechamento = { resultado: 'registrado' | 'ja_existia' | 'sem_conversa'; conversaId: string | null; simulado?: true };

export type ResultadoExterno = { resultado: 'criado' | 'repetido' | 'atualizado' | 'ja_existia'; conversaId: string | null; atendenteId: string | null; simulado?: true; unidade?: string; atendente?: string | null };

export const FiltroTarefas = z.object({
  situacao: z.enum(['abertas', 'feitas', 'todas']).default('abertas'),
  responsavelId: z.string().max(64).optional(),
  conversaId: z.string().uuid().optional(),
  limite: Limite,
  cursor: z.string().max(400).optional(),
});
export const NovaTarefa = z.object({
  titulo: z.string().trim().min(2).max(140),
  descricao: z.string().trim().max(2000).default(''),
  venceEm: z.string().datetime({ offset: true }).nullable().default(null),
  responsavelId: z.string().trim().min(1).max(64).optional(),
  conversaId: z.string().uuid().nullable().optional(),
  prioridade: z.enum(['baixa', 'normal', 'alta']).default('normal'),
});

// ------------------------------------------------------------------ serviço

export class ServicoApi {
  private readonly agora: () => Date;
  constructor(private readonly o: OpcoesServicoApi) {
    this.agora = o.agora ?? (() => new Date());
  }

  private autor(ctx: Contexto) {
    return `${ctx.nomeChave} (integração)`;
  }

  private async conversasDa(ctx: Contexto): Promise<Conversa[]> {
    return (await this.o.repo.listarConversas()).filter((c) => c.empresaId === ctx.empresaId);
  }

  /** Conversa da empresa da chave (a de outra empresa dá 404: nem revela que existe). */
  async conversa(ctx: Contexto, id: string): Promise<Conversa> {
    if (!/^[0-9a-f-]{36}$/i.test(id)) throw naoEncontrado('Conversa');
    const c = await this.o.repo.buscarConversa(id).catch(() => undefined);
    if (!c || c.empresaId !== ctx.empresaId) throw naoEncontrado('Conversa');
    return c;
  }

  private tags(ctx: Contexto): Tags {
    const t = this.o.tags?.(ctx.empresaId);
    if (!t) throw indisponivel('Tags');
    return t;
  }
  private funis(ctx: Contexto): Funis {
    const f = this.o.funis?.(ctx.empresaId);
    if (!f) throw indisponivel('Funis');
    return f;
  }
  private pool(o: string): pg.Pool {
    if (!this.o.pool) throw indisponivel(o);
    return this.o.pool;
  }

  // ---------------------------------------------------------------- contatos

  private async campos(ctx: Contexto) {
    return this.o.contatos ? this.o.contatos.campos(ctx.empresaId) : [];
  }

  private async montarContato(ctx: Contexto, telefone: string, conversas: Conversa[]) {
    const ficha: Contato = (this.o.contatos ? await this.o.contatos.obter(ctx.empresaId, telefone) : undefined) ?? contatoVazio(telefone, conversas[0]?.nome);
    const defs = await this.campos(ctx);
    const t = this.o.tags?.(ctx.empresaId);
    const mapa = t ? await t.dasConversas(conversas.map((c) => c.id)) : new Map();
    const tags = new Map<string, { id: string; nome: string; cor: string }>();
    for (const c of conversas) for (const x of mapa.get(c.id) ?? []) if (!x.funilId) tags.set(x.id, { id: x.id, nome: x.nome, cor: x.cor });
    const datas = conversas.map((c) => c.criadaEm.getTime());
    const atualizadas = conversas.map((c) => c.atualizadaEm.getTime());
    return {
      telefone,
      nome: ficha.nome ?? conversas.find((c) => c.nome)?.nome ?? null,
      email: ficha.email,
      nascimento: ficha.nascimento,
      observacoes: ficha.observacoes,
      pessoa: ficha.pessoa,
      empresa: ficha.empresa,
      campos: defs.map((d) => ({ id: d.id, nome: d.nome, tipo: d.tipo, valor: ficha.campos[d.id] ?? null })),
      tags: [...tags.values()],
      conversas: conversas.map(resumoConversa),
      criadoEm: datas.length ? new Date(Math.min(...datas)).toISOString() : null,
      atualizadoEm: new Date(Math.max(...atualizadas, ficha.atualizadoEm?.getTime() ?? 0)).toISOString(),
    };
  }

  private agrupar(conversas: Conversa[]) {
    const porTel = new Map<string, Conversa[]>();
    for (const c of conversas) porTel.set(c.telefone, [...(porTel.get(c.telefone) ?? []), c]);
    return [...porTel.entries()].map(([telefone, lista]) => ({
      telefone,
      lista: lista.sort((a, b) => b.atualizadaEm.getTime() - a.atualizadaEm.getTime()),
      em: new Date(Math.max(...lista.map((c) => c.atualizadaEm.getTime()))),
    }));
  }

  async listarContatos(ctx: Contexto, q: z.infer<typeof FiltroContatos>) {
    let grupos = this.agrupar(await this.conversasDa(ctx));
    if (q.busca) {
      const b = q.busca.toLowerCase();
      const dig = /\p{L}/u.test(q.busca) ? '' : q.busca.replace(/\D/g, '');
      grupos = grupos.filter((g) => (dig.length >= 3 && g.telefone.includes(dig)) || g.lista.some((c) => (c.nome ?? '').toLowerCase().includes(b)));
    }
    const p = paginar(grupos, (g) => g.em, (g) => g.telefone, q.limite, q.cursor);
    return { dados: await Promise.all(p.dados.map((g) => this.montarContato(ctx, g.telefone, g.lista))), proximoCursor: p.proximoCursor };
  }

  private telefoneValido(bruto: string): string {
    const t = normalizarCelular(bruto);
    if (!t) throw new ErroApi(400, 'telefone_invalido', 'Telefone inválido. Use DDI + DDD + número, por exemplo 5571988124471.');
    return t;
  }

  async contato(ctx: Contexto, telefoneBruto: string) {
    const telefone = this.telefoneValido(telefoneBruto);
    const lista = (await this.conversasDa(ctx)).filter((c) => c.telefone === telefone).sort((a, b) => b.atualizadaEm.getTime() - a.atualizadaEm.getTime());
    const ficha = this.o.contatos ? await this.o.contatos.obter(ctx.empresaId, telefone) : undefined;
    if (!lista.length && !ficha) throw naoEncontrado('Contato');
    return this.montarContato(ctx, telefone, lista);
  }

  /** Unidade por onde falar: a pedida, senão a primeira com WhatsApp conectado. */
  private unidadePara(pedida?: UnidadeId): { unidade: UnidadeId; canalId: string } {
    if (!this.o.canalDa) throw indisponivel('O envio por número');
    const candidatas = pedida ? [pedida] : idsUnidades();
    for (const u of candidatas) {
      const c = this.o.canalDa(u);
      if ('canalId' in c) return { unidade: u, canalId: c.canalId };
    }
    const motivo = this.o.canalDa(candidatas[0]!);
    throw new ErroApi(409, 'sem_whatsapp', 'erro' in motivo ? motivo.erro : 'Nenhum WhatsApp conectado.');
  }

  /** Conversa do número (a mais recente da empresa) ou uma nova, como em "Novo contato" da tela. */
  private async conversaDoNumero(ctx: Contexto, telefone: string, nome?: string, unidade?: UnidadeId, origem = 'api'): Promise<{ conversa: Conversa; nova: boolean }> {
    const existentes = (await this.conversasDa(ctx)).filter((c) => c.telefone === telefone && (!unidade || c.unidade === unidade)).sort((a, b) => b.atualizadaEm.getTime() - a.atualizadaEm.getTime());
    if (existentes[0]) return { conversa: existentes[0], nova: false };
    const destino = this.unidadePara(unidade);
    const agora = this.agora();
    const r = await this.o.repo.buscarOuCriarConversa({ empresaId: ctx.empresaId, unidade: destino.unidade, canalId: destino.canalId, telefone, nome: nome || undefined, agora });
    if (r.nova) {
      await this.o.repo.registrarEvento({ tipo: 'conversa_nova', conversaId: r.conversa.id, unidade: r.conversa.unidade, em: agora, dados: { por: this.autor(ctx), origem } });
      if (this.o.modoInicial) await this.o.sintonia.mudarModo(r.conversa.id, await this.o.modoInicial());
    }
    return { conversa: (await this.o.repo.buscarConversa(r.conversa.id)) ?? r.conversa, nova: r.nova };
  }

  private async salvarFicha(ctx: Contexto, telefone: string, nomeConversa: string | undefined, edicao: z.infer<typeof EdicaoContato>) {
    if (!this.o.contatos) return;
    const defs = await this.campos(ctx);
    // Campos podem vir pelo id ou pelo nome.
    const campos = edicao.campos
      ? Object.fromEntries(Object.entries(edicao.campos).map(([k, v]) => [defs.find((d) => d.id === k || d.nome.toLowerCase() === k.toLowerCase())?.id ?? k, v]))
      : undefined;
    const atual = (await this.o.contatos.obter(ctx.empresaId, telefone)) ?? contatoVazio(telefone, nomeConversa);
    let nova: Contato;
    try {
      nova = aplicarEdicao(atual, { ...edicao, ...(campos ? { campos } : {}) }, defs);
    } catch (e) {
      throw new ErroApi(400, 'dados_invalidos', (e as Error).message);
    }
    await this.o.contatos.salvar(ctx.empresaId, nova, this.autor(ctx));
  }

  /** `origem`: de onde veio o lead (evento conversa_nova). 'api' por padrão; lead-tiktok usa 'tiktok'. */
  async criarContato(ctx: Contexto, d: z.infer<typeof NovoContato>, o: { origem?: string } = {}) {
    const telefone = this.telefoneValido(d.telefone);
    const { telefone: _t, unidade, origem, ...edicao } = d;
    // Já fala com alguma loja: não abre outra conversa por causa do formulário do site.
    const ja = origem === 'site' && (await this.conversasDa(ctx)).some((c) => c.telefone === telefone);
    const r = await this.conversaDoNumero(ctx, telefone, d.nome ?? undefined, ja ? undefined : unidade, o.origem ?? origem);
    if (r.nova) {
      // etapa-entrada: lead criado pela API nasce na "Entrada de leads" (e já aparece no funil do sistema).
      const c = (await this.o.repo.buscarConversa(r.conversa.id)) ?? r.conversa;
      if (c.etapa === 'novo_lead') {
        c.etapa = 'entrada';
        await this.o.repo.salvarConversa(c);
      }
      await this.o.funis?.(ctx.empresaId)?.garantirNoSistema(c).catch(() => undefined);
    }
    if (origem === 'site' && this.o.origens) {
      const selo = { canal: 'organico', fonte: 'site', detalhe: 'Formulário do site', origemPor: 'automatico', em: this.agora() } as const;
      await this.o.origens.gravarOrigem(r.conversa.id, 'primeiro', selo, 'sobre_ia');
      await this.o.origens.gravarOrigem(r.conversa.id, 'ultimo', selo, 'substituir');
    }
    if (!ja && Object.values(edicao).some((v) => v !== undefined)) await this.salvarFicha(ctx, telefone, r.conversa.nome, edicao);
    return { criado: r.nova, contato: await this.contato(ctx, telefone) };
  }

  async atualizarContato(ctx: Contexto, telefoneBruto: string, edicao: z.infer<typeof EdicaoContato>) {
    const telefone = this.telefoneValido(telefoneBruto);
    const conversas = (await this.conversasDa(ctx)).filter((c) => c.telefone === telefone);
    const ficha = this.o.contatos ? await this.o.contatos.obter(ctx.empresaId, telefone) : undefined;
    if (!conversas.length && !ficha) throw naoEncontrado('Contato');
    await this.salvarFicha(ctx, telefone, conversas[0]?.nome, edicao);
    if (edicao.nome !== undefined) for (const c of conversas) if ((c.nome ?? null) !== (edicao.nome ?? null)) await this.o.sintonia.renomearCliente(c.id, edicao.nome ?? null);
    return this.contato(ctx, telefone);
  }

  // ---------------------------------------------------------------- ponte-rainha: agendamento de fora

  private readonly externosMemoria = new Map<string, { conversaId: string; dados: Record<string, unknown> }>();
  /** Sem banco (testes): o agendamento que conta, de cada "repetido" (no banco, é dados.repeteDe). */
  private readonly repeteMemoria = new Map<string, Record<string, unknown>>();

  /**
   * Lança no Dashboard/TV um agendamento marcado fora da Sintonia, com quem marcou. Não manda mensagem, não dispara
   * automação, follow-up nem Meta (dados.externo). Sem duplicar: pelo idExterno (e o id do Trinks, que a IA e o
   * Agendar já gravam como trinksId) e, na mesma conversa, pelo mesmo horário nas 48 h (vira "repetido", não conta).
   */
  async registrarAgendamentoExterno(ctx: Contexto, d: z.infer<typeof AgendamentoExterno>): Promise<ResultadoExterno> {
    const agora = this.agora();
    const inicio = new Date(d.inicio);
    // dono 02/12: sem data de marcação real, NÃO usa a hora de chegada: vira "importado" (conta só no mês pela data
    // do atendimento, não como "marcado hoje" nem no ranking do dia).
    const marcadoEm = d.marcadoEm ? new Date(d.marcadoEm) : null;
    const unidade = this.unidadeExterna(d.unidade);
    // dono 04/12: sem telefone (ou inválido), com idCliente, entra sem conversa e é achada pelo id da cliente no Trinks.
    const idCliente = d.idCliente ?? null;
    const telefone = d.telefone ? (normalizarCelular(d.telefone) ?? (idCliente ? null : this.telefoneValido(d.telefone))) : null;
    const trinksId = /^\d+$/.test(d.idExterno) ? d.idExterno : null;
    const quem = d.marcadoPor ? await this.pessoaPeloNome(ctx, d.marcadoPor) : null;
    const atendente = d.marcadoPor ? (quem?.nome ?? d.marcadoPor).slice(0, 80) : null;

    // 1) Já veio antes (mesmo idExterno) ou a Sintonia já registrou esse agendamento do Trinks.
    const ja = await this.acharExterno(ctx, d.idExterno, trinksId);
    if (ja) {
      // dono 04/12: tudo o que mudou entra de uma vez (quem marcou, situação e horário remarcado no Trinks).
      const extra: Record<string, unknown> = {};
      if (atendente && (semAtendente(ja.dados.atendente) || (quem && !ja.dados.atendenteId && /^usu[aá]rio desconhecido/i.test(String(ja.dados.atendente))))) {
        Object.assign(extra, { atendente, ...(quem ? { atendenteId: quem.id } : {}), marcadoPor: d.marcadoPor });
      }
      const st = statusDoAgendamento(d.status);
      if (st && st !== ja.dados.status) extra.status = st;
      const antes = typeof ja.dados.inicio === 'string' ? new Date(ja.dados.inicio).getTime() : NaN;
      if (Number.isFinite(antes) && antes !== inicio.getTime()) extra.inicio = inicio.toISOString();
      const atendenteId = (extra.atendenteId as string | undefined) ?? (ja.dados.atendenteId as string | undefined) ?? null;
      if (!Object.keys(extra).length) return { resultado: 'ja_existia', conversaId: ja.conversaId, atendenteId };
      if (d.simular) return { resultado: 'atualizado', conversaId: ja.conversaId, atendenteId, simulado: true, unidade, atendente };
      await this.completarExterno(ja, extra);
      // Importado (sem data de marcação) fica na data do atendimento: remarcado, a data acompanha.
      if (extra.inicio && ja.tipo === 'agendamento_importado' && this.o.pool && ja.id) await this.o.pool.query('update sintonia.eventos set em = $2 where id = $1::bigint', [ja.id, inicio]);
      // "Repetido" de um horário que a Sintonia já tinha: a situação vale também para o agendamento que conta.
      if (extra.status) {
        if (typeof ja.dados.repeteDe === 'string') await this.completarExterno({ id: ja.dados.repeteDe, dados: {} }, { status: extra.status });
        else if (!this.o.pool && this.repeteMemoria.has(d.idExterno)) Object.assign(this.repeteMemoria.get(d.idExterno)!, { status: extra.status });
      }
      if (ja.conversaId && (extra.status || extra.inicio)) {
        const stAgora = (extra.status as StatusAgendamento | undefined) ?? statusDoAgendamento(String(ja.dados.status ?? '')) ?? 'agendado';
        await this.etapaPeloStatus(ctx, ja.conversaId, stAgora, unidade, inicio).catch(() => undefined);
      }
      return { resultado: 'atualizado', conversaId: ja.conversaId, atendenteId };
    }

    // 2) A conversa da cliente, se já existe. dono 02/12: a importação NÃO cria conversa; a cliente fica na lista de
    //    clientes (ficha) e o agendamento no histórico dela (evento sem conversa, com empresa e telefone).
    const conversa = !telefone ? undefined : (await this.conversasDa(ctx)).filter((c) => c.telefone === telefone).sort((a, b) => Number(b.unidade === unidade) - Number(a.unidade === unidade) || b.atualizadaEm.getTime() - a.atualizadaEm.getTime())[0];

    // 3) Mesmo horário já registrado para essa cliente (Agendar, IA, "Agendamento confirmado", outra importação): repetido.
    const chave = (x: Date) => x.toISOString().slice(0, 16);
    const base = marcadoEm ?? inicio;
    const desde = new Date(Math.min(base.getTime(), inicio.getTime()) - 120 * 86400_000);
    const ate = new Date(Math.max(agora.getTime(), inicio.getTime()) + 48 * 3600_000);
    type Ev = { id?: string; tipo: string; conversaId?: string; dados?: Record<string, unknown> };
    let dela: Ev[];
    if (this.o.pool) {
      const { rows } = await this.o.pool.query<{ id: string; tipo: string; dados: Record<string, unknown> | null; conversa_id: string | null }>(
        `select id::text, tipo, dados, conversa_id::text from sintonia.eventos
          where em between $2 and $3 and dados ? 'inicio' and left(dados->>'inicio', 16) = $4
            and (conversa_id = $1::uuid or (conversa_id is null and dados->>'empresaId' = $5 and (dados->>'telefone' = $6 or dados->>'idCliente' = $7)))`,
        [conversa?.id ?? null, desde, ate, chave(inicio), ctx.empresaId, telefone, idCliente],
      );
      dela = rows.map((r) => ({ id: r.id, tipo: r.tipo, ...(r.conversa_id ? { conversaId: r.conversa_id } : {}), ...(r.dados ? { dados: r.dados } : {}) }));
    } else {
      dela = (await this.o.repo.eventosEntre(desde, ate)).filter((e) => (conversa ? e.conversaId === conversa.id : !e.conversaId && e.dados?.empresaId === ctx.empresaId && ((telefone && e.dados?.telefone === telefone) || (idCliente && e.dados?.idCliente === idCliente))));
    }
    const recentes = dela.filter((e) => TIPOS_COM_HORARIO.includes(e.tipo) && typeof e.dados?.inicio === 'string' && chave(new Date(String(e.dados.inicio))) === chave(inicio));
    const tipo = recentes.length ? 'agendamento_mensagem_repetido' : marcadoEm ? 'agendamento_equipe' : 'agendamento_importado';
    const resultado = recentes.length ? 'repetido' : 'criado';
    if (d.simular) return { resultado, conversaId: conversa?.id ?? null, atendenteId: quem?.id ?? null, simulado: true, unidade, atendente };

    const dados: Record<string, unknown> = {
      externo: true,
      retroativo: true,
      origem: d.origem,
      idExterno: d.idExterno,
      ...(trinksId ? { trinksId } : {}),
      ...(idCliente ? { idCliente } : {}),
      ...(recentes[0]?.id ? { repeteDe: recentes[0].id } : {}),
      inicio: inicio.toISOString(),
      unidade,
      servico: d.servico ?? null,
      profissional: d.profissional ?? null,
      ...(atendente ? { atendente, marcadoPor: d.marcadoPor } : {}),
      ...(quem ? { atendenteId: quem.id } : {}),
      ...(marcadoEm ? {} : { marcadoEmDesconhecido: true }),
      ...(statusDoAgendamento(d.status) ? { status: statusDoAgendamento(d.status) } : {}),
      // Sem conversa: empresa e telefone ficam no próprio evento (histórico da cliente; Dashboard e TV contam por aqui).
      ...(conversa ? {} : { semConversa: true, empresaId: ctx.empresaId, ...(telefone ? { telefone } : {}), ...(d.nome ? { nome: d.nome.slice(0, 120) } : {}) }),
    };
    // Mesmo horário já contado sem quem marcou (ou "Usuário desconhecido"): o nome de quem marcou entra nele.
    // A situação que o Trinks mandou vale também para o agendamento que já contava (a IA ou o Agendar não sabem dela).
    const stRep = statusDoAgendamento(d.status);
    if (recentes.length && stRep) {
      for (const e of recentes) if (e.dados && e.dados.status !== stRep) await this.completarExterno({ ...(e.id ? { id: e.id } : {}), dados: e.dados }, { status: stRep });
    }
    if (recentes.length && quem) {
      for (const e of recentes) {
        if (!e.dados || !(semAtendente(e.dados.atendente) || (!e.dados.atendenteId && /^usu[aá]rio desconhecido/i.test(String(e.dados.atendente))))) continue;
        await this.completarExterno({ ...(e.id ? { id: e.id } : {}), dados: e.dados }, { atendente: quem.nome.slice(0, 80), atendenteId: quem.id, marcadoPor: d.marcadoPor });
        break;
      }
    }
    if (!conversa && telefone) await this.garantirFicha(ctx, telefone, d.nome ?? undefined).catch(() => undefined);
    await this.o.repo.registrarEvento({ tipo, ...(conversa ? { conversaId: conversa.id } : {}), unidade, em: marcadoEm ?? inicio, dados });
    if (!this.o.pool) this.externosMemoria.set(d.idExterno, { conversaId: conversa?.id ?? '', dados });
    if (!this.o.pool && recentes[0]?.dados) this.repeteMemoria.set(d.idExterno, recentes[0].dados);
    // dono 02/12 ("cliente que volta = novo ciclo no mesmo lead"): agendamento novo com horário pela frente leva o
    // lead que já existe para Agendado da unidade, em silêncio (sem mensagem nem automação).
    const stNovo = statusDoAgendamento(d.status);
    if (conversa && !recentes.length && stNovo && stNovo !== 'agendado' && stNovo !== 'confirmado') await this.etapaPeloStatus(ctx, conversa.id, stNovo, unidade, inicio).catch(() => undefined);
    else if (conversa && !recentes.length && inicio.getTime() > agora.getTime()) await this.novoCiclo(ctx, conversa.id, unidade).catch(() => undefined);
    return { resultado, conversaId: conversa?.id ?? null, atendenteId: quem?.id ?? null };
  }

  /** dono 02/12: cliente da importação sem conversa: fica na lista de clientes (ficha), sem conversa nenhuma. */
  private async garantirFicha(ctx: Contexto, telefone: string, nome?: string): Promise<void> {
    if (!this.o.contatos) return;
    if (await this.o.contatos.obter(ctx.empresaId, telefone)) return;
    await this.salvarFicha(ctx, telefone, nome, (nome ? { nome } : {}) as z.infer<typeof EdicaoContato>);
  }

  /**
   * Comanda fechada (valor pago real) na conversa da cliente, achada pelo telefone. Não cria conversa (sem conversa,
   * não há criativo a quem dar a venda). Não manda nada e não dispara nada. Mesmo idExterno não conta duas vezes.
   */
  async registrarFechamentoExterno(ctx: Contexto, d: z.infer<typeof FechamentoExterno>): Promise<ResultadoFechamento> {
    const telefone = this.telefoneValido(d.telefone);
    const unidade = d.unidade ? this.unidadeExterna(d.unidade) : undefined;
    const idExterno = `comanda:${d.idExterno}`;
    if (this.o.pool) {
      const { rows } = await this.o.pool.query<{ conversa_id: string }>(
        `select e.conversa_id::text from sintonia.eventos e left join sintonia.conversas c on c.id = e.conversa_id
          where (c.empresa_id = $1 or (e.conversa_id is null and e.dados->>'empresaId' = $1)) and e.tipo = 'venda_externa' and e.dados->>'idExterno' = $2 limit 1`,
        [ctx.empresaId, idExterno],
      );
      if (rows[0]) return { resultado: 'ja_existia', conversaId: rows[0].conversa_id, ...(d.simular ? { simulado: true as const } : {}) };
    } else if (this.externosMemoria.has(idExterno)) {
      return { resultado: 'ja_existia', conversaId: this.externosMemoria.get(idExterno)!.conversaId, ...(d.simular ? { simulado: true as const } : {}) };
    }
    const conversa = (await this.conversasDa(ctx)).filter((c) => c.telefone === telefone).sort((a, b) => Number(b.unidade === unidade) - Number(a.unidade === unidade) || b.atualizadaEm.getTime() - a.atualizadaEm.getTime())[0];
    // dono 02/12: toda comanda conta no vendido da loja. Sem conversa, fica no histórico da cliente (empresa + telefone),
    // como os agendamentos importados; não cria conversa e não dispara nada.
    if (d.simular) return { resultado: 'registrado', conversaId: conversa?.id ?? null, simulado: true };
    const dados = {
      externo: true, origem: d.origem, idExterno, total: Math.round(d.total * 100) / 100, itens: d.itens.slice(0, 100), ...(unidade ? { unidade } : {}),
      ...(conversa ? {} : { semConversa: true, empresaId: ctx.empresaId, telefone }),
    };
    await this.o.repo.registrarEvento({ tipo: 'venda_externa', ...(conversa ? { conversaId: conversa.id } : {}), unidade: unidade ?? conversa?.unidade ?? ('' as UnidadeId), em: new Date(d.fechadoEm), dados });
    if (!this.o.pool) this.externosMemoria.set(idExterno, { conversaId: conversa?.id ?? '', dados });
    return { resultado: 'registrado', conversaId: conversa?.id ?? null };
  }

  /**
   * dono 02/12: a situação do agendamento põe o lead na etapa certa, em silêncio: finalizado → Finalizado; faltou ou
   * cancelado → Reagendar (só se não houver outro horário pela frente); agendado/confirmado pela frente → Agendado.
   */
  private async etapaPeloStatus(ctx: Contexto, conversaId: string, st: StatusAgendamento, unidade: UnidadeId, inicio: Date): Promise<void> {
    if (st === 'agendado' || st === 'confirmado') {
      if (inicio.getTime() > this.agora().getTime()) await this.novoCiclo(ctx, conversaId, unidade);
      return;
    }
    // Situação de um horário de mais de 2 dias atrás (ex.: importação do histórico) só fica registrada.
    if (inicio.getTime() < this.agora().getTime() - 48 * 3600_000) return;
    const funis = this.o.funis?.(ctx.empresaId);
    const trava = this.o.sintonia.comConversa?.bind(this.o.sintonia);
    if (!funis || !trava) return;
    const etapa = st === 'finalizado' ? 'compareceu' : 'reagendar';
    await trava(conversaId, async (c) => {
      if (c.empresaId !== ctx.empresaId || c.etapa === etapa) return;
      // auditoria 22/12: só o agendamento atual mexe na etapa. Com outro horário depois dele (ou, no Reagendar, qualquer
      // outro pela frente, ex.: remarcou), fica onde está.
      const agora = this.agora().getTime();
      const outros = (await this.horariosValidos(conversaId)).filter((d) => d !== inicio.getTime());
      if (outros.some((d) => d > inicio.getTime() || (etapa === 'reagendar' && d > agora))) return;
      const mudou = await funis.moverNoSistema(c, etapa, { motivo: 'agendamento_externo', por: 'Espaço Rainha', ...(etapa === 'compareceu' ? { unidade } : {}), silencio: { dados: { pela: 'regra', regra: `status_${st}` } } });
      if (mudou) await this.o.repo.salvarConversa(c);
    });
  }

  /** Horários da conversa que não foram cancelados nem tiveram falta (em ms). */
  private async horariosValidos(conversaId: string): Promise<number[]> {
    const dados = this.o.pool
      ? (await this.o.pool.query<{ dados: Record<string, unknown> }>(`select dados from sintonia.eventos where conversa_id = $1 and tipo like 'agendamento%' and tipo <> 'agendamento_mensagem_repetido' and dados ? 'inicio'`, [conversaId])).rows.map((r) => r.dados)
      : (await this.o.repo.eventosEntre(new Date(0), new Date(8.64e15)))
          .filter((e) => e.conversaId === conversaId && e.tipo.startsWith('agendamento') && e.tipo !== 'agendamento_mensagem_repetido')
          .map((e) => e.dados ?? {});
    return dados
      .filter((d) => d.status !== 'cancelado' && d.status !== 'faltou')
      .map((d) => new Date(String(d.inicio ?? '')).getTime())
      .filter((t) => Number.isFinite(t));
  }

  private async novoCiclo(ctx: Contexto, conversaId: string, unidade: UnidadeId): Promise<void> {
    const funis = this.o.funis?.(ctx.empresaId);
    const trava = this.o.sintonia.comConversa?.bind(this.o.sintonia);
    if (!funis || !trava) return;
    await trava(conversaId, async (c) => {
      if (c.empresaId !== ctx.empresaId || c.etapa === 'agendada' || c.etapa === 'confirmacao') return;
      const mudou = await funis.moverNoSistema(c, 'agendada', { motivo: 'agendamento_externo', por: 'Espaço Rainha', unidade, silencio: { dados: { pela: 'regra', regra: 'agendamento_externo' } } });
      if (mudou) await this.o.repo.salvarConversa(c);
    });
  }

  private unidadeExterna(u: string): UnidadeId {
    const t = u.trim();
    const porTrinks = /^\d+$/.test(t) ? this.o.unidadeDoEstabelecimento?.(t) : undefined;
    if (porTrinks) return porTrinks;
    const sem = t.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
    const id = idsUnidades().find((x) => x === sem || sem.includes(x));
    if (id) return id;
    throw new ErroApi(400, 'dados_invalidos', `Unidade desconhecida: ${t}. Use o id da Sintonia (${idsUnidades().join(', ')}) ou o id do estabelecimento no Trinks.`);
  }

  /** Pessoa da equipe pelo nome (sem acento; primeiro nome ou nome completo, só se for uma só). */
  private async pessoaPeloNome(ctx: Contexto, nome: string): Promise<{ id: string; nome: string } | null> {
    if (!this.o.contas) return null;
    const sem = (t: string) => t.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();
    const alvo = sem(nome);
    const gente = (await this.o.contas.listarUsuarios(ctx.empresaId)).filter((u) => u.ativo);
    const inteiro = gente.filter((u) => sem(u.nome) === alvo);
    if (inteiro.length === 1) return { id: inteiro[0]!.id, nome: inteiro[0]!.nome };
    const primeiro = alvo.split(' ')[0]!;
    const pelos = gente.filter((u) => sem(u.nome).split(' ')[0] === primeiro);
    return pelos.length === 1 ? { id: pelos[0]!.id, nome: pelos[0]!.nome } : null;
  }

  private async acharExterno(ctx: Contexto, idExterno: string, trinksId: string | null): Promise<{ conversaId: string | null; dados: Record<string, unknown>; id?: string; tipo?: string } | null> {
    if (this.o.pool) {
      const { rows } = await this.o.pool.query<{ id: string; conversa_id: string | null; dados: Record<string, unknown>; tipo: string }>(
        `select e.id::text, e.conversa_id::text, e.dados, e.tipo from sintonia.eventos e left join sintonia.conversas c on c.id = e.conversa_id
          where (c.empresa_id = $1 or (e.conversa_id is null and e.dados->>'empresaId' = $1))
            and e.tipo in ('agendamento_ia', 'agendamento_equipe', 'agendamento_mensagem_repetido', 'agendamento_sistema', 'agendamento_importado')
            and (e.dados->>'idExterno' = $2 or ($3::text is not null and e.dados->>'trinksId' = $3))
          order by (e.dados->>'idExterno' = $2) desc, e.em limit 1`,
        [ctx.empresaId, idExterno, trinksId],
      );
      const r = rows[0];
      return r ? { id: r.id, conversaId: r.conversa_id ?? null, dados: r.dados ?? {}, tipo: r.tipo } : null;
    }
    const m = this.externosMemoria.get(idExterno);
    return m ? { conversaId: m.conversaId || null, dados: m.dados } : null;
  }

  private async completarExterno(ja: { id?: string; dados: Record<string, unknown> }, extra: Record<string, unknown>): Promise<void> {
    if (this.o.pool && ja.id) {
      await this.o.pool.query('update sintonia.eventos set dados = coalesce(dados, \'{}\'::jsonb) || $2::jsonb where id = $1::bigint', [ja.id, JSON.stringify(extra)]);
      return;
    }
    Object.assign(ja.dados, extra);
  }

  // ---------------------------------------------------------------- conversas e mensagens

  private async comTags(ctx: Contexto, lista: Conversa[]) {
    const t = this.o.tags?.(ctx.empresaId);
    const mapa = t ? await t.dasConversas(lista.map((c) => c.id)) : new Map();
    return lista.map((c) => ({
      ...resumoConversa(c),
      criadaEm: c.criadaEm.toISOString(),
      atualizadaEm: c.atualizadaEm.toISOString(),
      ultimaMensagemCliente: c.ultimaMensagemCliente?.toISOString() ?? null,
      ultimaMensagemEquipe: c.ultimaMensagemEquipe?.toISOString() ?? null,
      tags: (mapa.get(c.id) ?? []).filter((x: { funilId?: string }) => !x.funilId).map((x: { id: string; nome: string; cor: string }) => ({ id: x.id, nome: x.nome, cor: x.cor })),
    }));
  }

  async listarConversas(ctx: Contexto, q: z.infer<typeof FiltroConversas>) {
    const tel = q.telefone ? q.telefone.replace(/\D/g, '') : '';
    const desde = q.atualizadaDesde ? new Date(q.atualizadaDesde) : undefined;
    const lista = (await this.conversasDa(ctx)).filter(
      (c) => (!q.unidade || c.unidade === q.unidade) && (!q.etapa || naEtapa(c.etapa, q.etapa)) && (!tel || c.telefone.includes(tel)) && (!desde || c.atualizadaEm >= desde),
    );
    const p = paginar(lista, (c) => c.atualizadaEm, (c) => c.id, q.limite, q.cursor);
    return { dados: await this.comTags(ctx, p.dados), proximoCursor: p.proximoCursor };
  }

  async verConversa(ctx: Contexto, id: string) {
    const c = await this.conversa(ctx, id);
    const [base] = await this.comTags(ctx, [c]);
    const f = this.o.funis?.(ctx.empresaId);
    const funis = f ? (await f.daConversa(c)).map((x) => ({ funilId: x.funilId, funilNome: x.funilNome, etapa: x.etapa ? { id: x.etapa.id, nome: x.etapa.nome } : null, desde: x.desde })) : [];
    return { ...base!, resumo: c.resumo ?? null, funis, valor: f ? await f.valor(c) : null };
  }

  async listarMensagens(ctx: Contexto, id: string, q: z.infer<typeof FiltroMensagens>) {
    const c = await this.conversa(ctx, id);
    // Vem em ordem cronológica: a posição desempata mensagens do mesmo instante.
    const lista = await this.o.repo.mensagens(c.id, 2000);
    const cur = lerCursor(q.cursor);
    let fim = lista.length;
    if (cur) {
      const i = lista.findIndex((m) => m.id === cur.id);
      fim = i >= 0 ? i : lista.filter((m) => m.em.getTime() < cur.em.getTime()).length;
    }
    const inicio = Math.max(0, fim - q.limite);
    const dados = lista.slice(inicio, fim).reverse();
    const ultimo = dados.at(-1);
    return { dados: dados.map(resumoMensagem), proximoCursor: inicio > 0 && ultimo ? codificarCursor(ultimo.em, ultimo.id) : null };
  }

  /** Envia pelo mesmo caminho da tela (WhatsApp oficial ou Evolution, janela de 24 h, follow-ups, eventos). */
  async enviarNaConversa(ctx: Contexto, id: string, textoBruto: string) {
    const texto = Texto.parse(textoBruto);
    if (ctx.criadaPor && this.o.podeResponder && !(await this.o.podeResponder(ctx.criadaPor))) {
      throw new ErroApi(403, 'sem_permissao', 'Quem criou esta chave não tem a permissão "Responder" (ou não está mais ativo). Peça para a gestão liberar ou criar outra chave.');
    }
    const c = await this.conversa(ctx, id);
    await this.o.sintonia.equipeEnviou(c.id, texto, this.autor(ctx));
    const m = [...(await this.o.repo.mensagens(c.id, 5))].reverse().find((x) => x.autor === 'equipe' && x.texto === texto);
    return { conversaId: c.id, mensagem: m ? resumoMensagem(m) : null };
  }

  async enviarParaNumero(ctx: Contexto, d: z.infer<typeof EnvioNumero>) {
    const telefone = this.telefoneValido(d.telefone);
    const r = await this.conversaDoNumero(ctx, telefone, d.nome, d.unidade);
    try {
      return { ...(await this.enviarNaConversa(ctx, r.conversa.id, d.texto)), conversaNova: r.nova };
    } catch (e) {
      const status = (e as { statusCode?: number }).statusCode;
      if (e instanceof ErroApi) throw e;
      throw new ErroApi(status && status < 500 ? status : 502, (e as { codigo?: string }).codigo ?? 'envio_falhou', `A conversa está aberta, mas a mensagem não saiu: ${(e as Error).message}`, { conversaId: r.conversa.id });
    }
  }

  // ---------------------------------------------------------------- funis e leads

  async listarFunis(ctx: Contexto) {
    const f = this.funis(ctx);
    const lista = await f.listarComEtapas({ empresaId: ctx.empresaId });
    return {
      dados: lista.map((x) => ({
        id: x.id, nome: x.nome, sistema: x.sistema, leads: x.conversas,
        etapas: x.etapas.map((e) => ({ id: e.id, nome: e.nome, cor: e.cor, ordem: e.ordem, leads: e.conversas, ...(e.chaveSistema ? { chaveSistema: e.chaveSistema } : {}) })),
      })),
    };
  }

  async leadsDaEtapa(ctx: Contexto, funilId: string, etapaId: string, q: { limite: number; cursor?: string }) {
    const f = this.funis(ctx);
    await f.exigir(funilId).catch(() => { throw naoEncontrado('Funil'); });
    await f.exigirEtapa(funilId, etapaId).catch(() => { throw naoEncontrado('Etapa'); });
    const c = lerCursor(q.cursor);
    const r = await f.quadro(funilId, { escopo: { empresaId: ctx.empresaId }, etapaId, offset: 0, limite: q.limite, ...(c ? { apos: c } : {}) });
    const col = r.colunas[0];
    const cartoes = col?.cartoes ?? [];
    const ultimo = cartoes.at(-1);
    return {
      dados: cartoes.map((x) => ({
        conversaId: x.conversaId, nome: x.nome, telefone: x.telefone, unidade: x.unidade, etapa: x.etapa,
        valor: x.valor, desde: new Date(x.desde).toISOString(), atualizadaEm: new Date(x.atualizadaEm).toISOString(),
        responsavel: x.dona, tags: x.tags.map((t) => ({ id: t.id, nome: t.nome, cor: t.cor })),
      })),
      total: col?.total ?? 0,
      proximoCursor: cartoes.length === q.limite && ultimo ? codificarCursor(ultimo.atualizadaEm, ultimo.conversaId) : null,
    };
  }

  async moverLead(ctx: Contexto, conversaId: string, d: z.infer<typeof MoverLead>) {
    const f = this.funis(ctx);
    const c = await this.conversa(ctx, conversaId);
    const lista = await f.listar();
    let funilId = d.funilId;
    let etapaId = d.etapaId;
    if (funilId && !lista.some((x) => x.id === funilId)) throw naoEncontrado('Funil');
    if (!etapaId) {
      // Pelo nome da etapa: no funil pedido ou, sem funil, no do sistema e depois nos outros.
      const alvos = funilId ? lista.filter((x) => x.id === funilId) : lista;
      for (const x of alvos) {
        const e = (await f.etapas(x.id)).find((y) => y.nome.toLowerCase() === d.etapa!.toLowerCase());
        if (e) { funilId = x.id; etapaId = e.id; break; }
      }
      if (!etapaId) throw naoEncontrado('Etapa');
    }
    if (!funilId) {
      for (const x of lista) if ((await f.etapas(x.id)).some((y) => y.id === etapaId)) { funilId = x.id; break; }
      if (!funilId) throw naoEncontrado('Etapa');
    }
    await f.exigirEtapa(funilId, etapaId).catch(() => { throw naoEncontrado('Etapa'); });
    const r = await f.mover(c.id, funilId, etapaId, { nome: this.autor(ctx), id: null });
    return { mudou: r.mudou, conversa: await this.verConversa(ctx, c.id) };
  }

  async definirValor(ctx: Contexto, conversaId: string, valor: number | null) {
    const f = this.funis(ctx);
    const c = await this.conversa(ctx, conversaId);
    return { conversaId: c.id, valor: await f.definirValor(c, valor, this.autor(ctx)) };
  }

  // ---------------------------------------------------------------- tags

  async listarTags(ctx: Contexto) {
    const t = this.tags(ctx);
    return { dados: (await t.soltas()).map((x) => ({ id: x.id, nome: x.nome, cor: x.cor, grupo: x.grupo ?? null })) };
  }

  private async tagPedida(ctx: Contexto, d: { tagId?: string; nome?: string }) {
    const t = this.tags(ctx);
    if (d.tagId) {
      const tag = await t.exigir(d.tagId).catch(() => undefined);
      if (!tag) throw naoEncontrado('Tag');
      return tag;
    }
    const tag = await t.porNome(d.nome!);
    if (!tag) throw new ErroApi(404, 'nao_encontrado', `A tag "${d.nome}" não existe. Crie na tela Vendas › Tags ou use uma existente.`);
    return tag;
  }

  async aplicarTag(ctx: Contexto, conversaId: string, d: z.infer<typeof AplicarTag>) {
    const t = this.tags(ctx);
    const c = await this.conversa(ctx, conversaId);
    const tag = await this.tagPedida(ctx, d);
    const r = await t.marcar(c, tag.id, this.autor(ctx));
    if (r.mudou && !tag.funilId) await this.o.repo.registrarEvento({ tipo: 'tag_marcada', conversaId: c.id, unidade: c.unidade, em: this.agora(), dados: { tagId: tag.id, nome: tag.nome, por: this.autor(ctx), porId: null } });
    return { mudou: r.mudou, tags: (await t.daConversa(c.id)).filter((x) => !x.funilId).map((x) => ({ id: x.id, nome: x.nome, cor: x.cor })) };
  }

  async removerTag(ctx: Contexto, conversaId: string, tagId: string) {
    const t = this.tags(ctx);
    const c = await this.conversa(ctx, conversaId);
    const tag = await this.tagPedida(ctx, { tagId });
    const r = await t.desmarcar(c, tag.id, this.autor(ctx));
    if (r.mudou && !tag.funilId) await this.o.repo.registrarEvento({ tipo: 'tag_desmarcada', conversaId: c.id, unidade: c.unidade, em: this.agora(), dados: { tagId: tag.id, nome: tag.nome, por: this.autor(ctx), porId: null } });
    return { mudou: r.mudou, tags: (await t.daConversa(c.id)).filter((x) => !x.funilId).map((x) => ({ id: x.id, nome: x.nome, cor: x.cor })) };
  }

  // ---------------------------------------------------------------- agendamentos

  async listarAgendamentos(ctx: Contexto, q: z.infer<typeof FiltroAgendamentos>) {
    const agora = this.agora();
    const de = q.de ? new Date(q.de) : new Date(agora.getTime() - 86400_000);
    const ate = q.ate ? new Date(q.ate) : new Date(de.getTime() + 30 * 86400_000);
    if (ate.getTime() - de.getTime() > 93 * 86400_000) throw new ErroApi(400, 'periodo_longo', 'Peça no máximo 93 dias por vez.');
    if (ate <= de) throw new ErroApi(400, 'periodo_invalido', '"ate" precisa ser depois de "de".');
    const agenda = (await agendamentosEntre(this.o.repo, de, ate, { empresaId: ctx.empresaId })).map((a) => ({
      id: a.id, origem: 'agenda', status: 'marcado', inicio: a.inicio.toISOString(), fim: new Date(a.inicio.getTime() + a.duracaoMin * 60_000).toISOString(),
      duracaoMin: a.duracaoMin, titulo: a.servico, profissional: a.profissional, unidade: a.unidade,
      cliente: { nome: a.cliente, telefone: a.telefone, email: null }, conversaId: a.conversaId, por: a.por,
    }));
    const reunioes = this.o.pool
      ? (await this.o.pool.query(
          `select r.id, r.nome, r.telefone, r.email, r.observacao, r.inicio, r.fim, r.status, r.link_id, l.titulo, l.local
             from sintonia.reunioes r join sintonia.links_reuniao l on l.id = r.link_id
            where r.empresa_id = $1 and r.inicio < $3 and r.fim > $2 order by r.inicio limit 500`,
          [ctx.empresaId, de, ate],
        )).rows.map((r) => this.reuniaoParaApi(r))
      : [];
    return { dados: [...agenda, ...reunioes].sort((a, b) => a.inicio.localeCompare(b.inicio)), de: de.toISOString(), ate: ate.toISOString() };
  }

  private reuniaoParaApi(r: Record<string, unknown>) {
    const inicio = new Date(r.inicio as string);
    const fim = new Date(r.fim as string);
    return {
      id: String(r.id), origem: 'link', status: r.status === 'cancelada' ? 'cancelado' : 'marcado', inicio: inicio.toISOString(), fim: fim.toISOString(),
      duracaoMin: Math.round((fim.getTime() - inicio.getTime()) / 60_000), titulo: (r.titulo as string) ?? null, local: (r.local as string) || null,
      linkId: String(r.link_id), cliente: { nome: (r.nome as string) ?? null, telefone: (r.telefone as string) ?? null, email: (r.email as string) ?? null },
      observacao: (r.observacao as string) || null,
    };
  }

  async linksDeAgendamento(ctx: Contexto) {
    const pool = this.pool('O agendamento por link');
    const { rows } = await pool.query('select id, slug, titulo, duracao_min, ativo from sintonia.links_reuniao where empresa_id = $1 order by criado_em', [ctx.empresaId]);
    return { dados: rows.map((r) => ({ id: String(r.id), titulo: String(r.titulo), duracaoMin: Number(r.duracao_min), ativo: Boolean(r.ativo), slug: String(r.slug) })) };
  }

  async criarAgendamento(ctx: Contexto, d: z.infer<typeof NovoAgendamento>) {
    const pool = this.pool('O agendamento por link');
    if (!d.telefone && !d.email) throw new ErroApi(400, 'dados_invalidos', 'Informe o telefone ou o e-mail de quem vai participar.');
    const { rows } = await pool.query('select * from sintonia.links_reuniao where id = $1 and empresa_id = $2', [d.linkId, ctx.empresaId]);
    const link = rows[0] as (LinkReuniao & Record<string, unknown>) | undefined;
    if (!link || !link.ativo) throw naoEncontrado('Link de agendamento');
    const marcadas = (await pool.query(`select inicio, fim from sintonia.reunioes where link_id = $1 and status = 'marcada' and fim > now()`, [d.linkId])).rows;
    const livres = horariosLivres({ ...link, duracao_min: Number(link.duracao_min), antecedencia_h: Number(link.antecedencia_h), janela_dias: Number(link.janela_dias) }, marcadas, this.agora());
    if (!livres.some((x) => x.data === d.data && x.horarios.includes(d.hora))) throw new ErroApi(409, 'horario_ocupado', 'Esse horário não está livre. Veja os horários em /reservar/<slug> do link.');
    const inicio = instante(d.data, d.hora);
    const fim = new Date(inicio.getTime() + Number(link.duracao_min) * 60_000);
    const id = randomUUID();
    try {
      await pool.query(
        `insert into sintonia.reunioes (id, link_id, empresa_id, nome, telefone, email, observacao, inicio, fim) values ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
        [id, d.linkId, ctx.empresaId, d.nome, d.telefone ?? null, d.email ?? null, d.observacao ?? '', inicio, fim],
      );
    } catch (e) {
      if ((e as { code?: string }).code === '23505') throw new ErroApi(409, 'horario_ocupado', 'Esse horário acabou de ser ocupado.');
      throw e;
    }
    const r = this.reuniaoParaApi({ id, nome: d.nome, telefone: d.telefone, email: d.email, observacao: d.observacao, inicio, fim, status: 'marcada', link_id: d.linkId, titulo: link.titulo, local: link.local });
    this.o.aoReuniao?.('criado', ctx.empresaId, r);
    return r;
  }

  async cancelarAgendamento(ctx: Contexto, id: string) {
    const pool = this.pool('O agendamento por link');
    if (!/^[0-9a-f-]{36}$/i.test(id)) throw new ErroApi(400, 'so_link', 'Pela API dá para cancelar só os agendamentos feitos pelos links (origem "link").');
    const { rows } = await pool.query(
      `update sintonia.reunioes r set status = 'cancelada' from sintonia.links_reuniao l
        where r.id = $1 and r.empresa_id = $2 and l.id = r.link_id and r.status = 'marcada'
        returning r.*, l.titulo, l.local`,
      [id, ctx.empresaId],
    );
    if (!rows[0]) {
      const existe = await pool.query('select status from sintonia.reunioes where id = $1 and empresa_id = $2', [id, ctx.empresaId]);
      if (!existe.rows[0]) throw naoEncontrado('Agendamento');
      return { ...this.reuniaoParaApi({ ...existe.rows[0], id }), status: 'cancelado', mudou: false };
    }
    const r = this.reuniaoParaApi(rows[0]);
    this.o.aoReuniao?.('cancelado', ctx.empresaId, r);
    return { ...r, mudou: true };
  }

  // ---------------------------------------------------------------- tarefas (rotina)

  async listarTarefas(ctx: Contexto, q: z.infer<typeof FiltroTarefas>) {
    const pool = this.pool('As tarefas');
    const c = lerCursor(q.cursor);
    const { rows } = await pool.query(
      `select * from sintonia.rotina_tarefas
        where empresa_id = $1
          and ($2 = 'todas' or ($2 = 'feitas') = feita)
          and ($3::text is null or responsavel_id = $3)
          and ($4::uuid is null or conversa_id = $4)
          and ($5::timestamptz is null or (criada_em, id) < ($5, $6::uuid))
        order by criada_em desc, id desc limit $7`,
      [ctx.empresaId, q.situacao, q.responsavelId ?? null, q.conversaId ?? null, c?.em ?? null, c?.id ?? '00000000-0000-0000-0000-000000000000', q.limite + 1],
    );
    const pagina = rows.slice(0, q.limite);
    const ultimo = pagina.at(-1);
    return { dados: pagina.map((r) => this.tarefaParaApi(r)), proximoCursor: rows.length > q.limite && ultimo ? codificarCursor(ultimo.criada_em, String(ultimo.id)) : null };
  }

  private tarefaParaApi(r: Record<string, unknown>) {
    return {
      id: String(r.id), titulo: String(r.titulo), descricao: String(r.descricao ?? ''), venceEm: r.vence_em ? new Date(r.vence_em as string).toISOString() : null,
      responsavelId: String(r.responsavel_id), conversaId: r.conversa_id ? String(r.conversa_id) : null, prioridade: String(r.prioridade),
      feita: Boolean(r.feita), feitaEm: r.feita_em ? new Date(r.feita_em as string).toISOString() : null, criadaEm: new Date(r.criada_em as string).toISOString(),
    };
  }

  async criarTarefa(ctx: Contexto, d: z.infer<typeof NovaTarefa>) {
    const pool = this.pool('As tarefas');
    const equipe = this.o.contas ? (await this.o.contas.listarUsuarios(ctx.empresaId)).filter((u) => u.ativo) : [];
    const responsavelId = d.responsavelId ?? ctx.criadaPor;
    if (!responsavelId) throw new ErroApi(400, 'dados_invalidos', 'Informe responsavelId (a pessoa da equipe que vai fazer a tarefa).');
    if (this.o.contas && !equipe.some((u) => u.id === responsavelId)) throw new ErroApi(400, 'responsavel_invalido', 'Essa pessoa não está ativa na equipe.');
    const c = d.conversaId ? await this.conversa(ctx, d.conversaId) : undefined;
    const id = randomUUID();
    const { rows } = await pool.query(
      `insert into sintonia.rotina_tarefas (id, empresa_id, titulo, descricao, vence_em, responsavel_id, criado_por, conversa_id, cliente_nome, prioridade)
       values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) returning *`,
      [id, ctx.empresaId, d.titulo, d.descricao, d.venceEm, responsavelId, `api:${ctx.chaveId}`, c?.id ?? null, c ? nomeOuTelefone(c.nome, c.telefone) : null, d.prioridade],
    );
    return this.tarefaParaApi(rows[0]);
  }

  async equipe(ctx: Contexto) {
    const lista = this.o.contas ? await this.o.contas.listarUsuarios(ctx.empresaId) : [];
    return { dados: lista.filter((u) => u.ativo).map((u) => ({ id: u.id, nome: u.nome, papel: u.papel, unidades: u.unidades })) };
  }
}
