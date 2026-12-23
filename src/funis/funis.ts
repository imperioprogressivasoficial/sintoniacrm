import { randomUUID } from 'node:crypto';
import type pg from 'pg';
import { COR_ENTRADA, ETAPA_ENTRADA, ETAPAS_ANTIGAS, ETAPAS_DO_FUNIL, NOME_ENTRADA, NOME_ETAPA, etapaDoFunil, type Conversa, type Etapa, type ModoAtendimento, type UnidadeId } from '../domain.js';
import { noEscopo, type EscopoVisao } from '../auth/acesso.js';
import { sqlEscopo } from '../painel/escopo-sql.js';
import type { Repositorio } from '../store/repositorio.js';
import { passaFiltroLeads, sqlFiltroLeads, type FiltroLeads, type FiltroResolvido } from './filtro-leads.js';
import { CORES_TAGS, ErroTag, validarCor, validarNome, type ArmazemTags, type DelegadoEtapas, type Tag, type TagResumo, type Tags } from '../tags/tags.js';

/**
 * Funis por tags. Um funil é um grupo de tags exclusivas: cada tag do funil é uma etapa (coluna do quadro)
 * e, dentro de um funil, a conversa tem no máximo uma etapa. Mover o cartão = trocar a tag; trocar a tag
 * (POST /api/conversas/:id/tags) = mover o cartão.
 *
 * O funil do sistema "Atendimento" espelha a etapa fixa da conversa (conversa.etapa, que a IA e o motor movem):
 * - o motor/IA mudou conversa.etapa → a tag acompanha (gancho etapaMudou da Sintonia);
 * - alguém moveu o cartão para uma etapa do sistema → conversa.etapa acompanha (aqui, em moverSobTrava).
 * Cada lado só escreve no outro, nunca chama o outro de volta: não há laço.
 */

export interface Funil {
  id: string;
  empresaId: string;
  nome: string;
  ordem: number;
  /** O funil do sistema ("Atendimento"): não pode ser apagado; suas etapas não podem ser apagadas. */
  sistema: boolean;
  criadaPor: string | null;
  criadaEm: Date;
  /** Botão do meio do cartão no celular (null = padrão da tela). */
  acaoPrincipal?: AcaoPrincipal | null;
}

/** Ações que o botão principal do cartão pode fazer. */
export const ACOES_PRINCIPAIS = ['agendar', 'ganho', 'venda', 'proposta'] as const;
export type AcaoPrincipal = (typeof ACOES_PRINCIPAIS)[number];

/** Etapa = tag com funilId. */
export type EtapaFunil = Tag & { funilId: string };

/** Quem move: pessoa da equipe, IA, o motor ("Sintonia") ou uma automação. */
export interface QuemMove {
  nome: string;
  id?: string | null;
}

/** Um cartão mudou de etapa (ou entrou/saiu do funil). */
export interface MovimentoEtapa {
  conversa: Conversa;
  funil: Funil;
  /** Etapa (tag) anterior; null = estava fora do funil. */
  de: string | null;
  /** Etapa (tag) nova; null = saiu do funil. */
  para: string | null;
  por: QuemMove;
  automatico: boolean;
  /**
   * reorganizar-funil: movimento em silêncio (Pipeline › Reorganizar com a IA). Só avisa quem se inscreveu com
   * `tambemEmSilencio` (registro de perda, cancelar o que esperava a saída da etapa); nada dispara.
   */
  silencioso?: boolean;
  /** reorganizar-funil: motivo da perda já escolhido (vai para o registro de perdas). */
  perda?: { motivo: string; nome: string; detalhe: string | null };
}

/**
 * reorganizar-funil: mover em silêncio. Nenhum gatilho (automações, bots, transmissões, webhooks, CAPI) é acionado:
 * o histórico fica num evento próprio ("etapa_reorganizada"), que nenhum gatilho lê.
 */
export interface MoverEmSilencio {
  perda?: MovimentoEtapa['perda'];
  /** Vai junto no evento do histórico (ex.: porque, confianca). */
  dados?: Record<string, unknown>;
  /** A marcação nova (etapa e hora), para as automações de "parada na etapa" não contarem este movimento. */
  aoMarcar?: (tagId: string, em: Date) => Promise<void>;
}

/** Cartão do quadro. */
export interface Cartao {
  conversaId: string;
  nome: string | null;
  telefone: string;
  unidade: UnidadeId;
  modo: ModoAtendimento;
  /** Etapa fixa (funil do sistema). */
  etapa: Etapa;
  dona: { id: string; nome: string | null } | null;
  /** Tags soltas da conversa. */
  tags: TagResumo[];
  ultima: { autor: string; autorNome: string | null; texto: string; em: Date } | null;
  /** Desde quando está nesta etapa. */
  desde: Date;
  atualizadaEm: Date;
  /** Valor do negócio (R$), quando alguém preencheu. */
  valor: number | null;
  /** Quando a conversa (o lead) foi criada. */
  criadaEm?: Date;
  /** dono 01/12: próximo horário marcado (cartões de Agendado e Confirmação). */
  horario?: { inicio: Date; unidade: string | null };
}

/** Resultado da busca do quadro (lista que aparece debaixo do campo). */
export interface AchadoQuadro {
  conversaId: string;
  nome: string | null;
  telefone: string;
  unidade: UnidadeId;
  modo: ModoAtendimento;
  dona: { id: string; nome: string | null } | null;
  etapa: { id: string; nome: string; cor: string };
}

export interface FiltroQuadro {
  escopo: EscopoVisao;
  unidade?: UnidadeId;
  busca?: string;
  /** Só esta coluna (para "carregar mais"). */
  etapaId?: string;
  /** Só desta atendente ('sem' = sem atendente). */
  dona?: string;
  /** Cursor do "carregar mais" (o último cartão já carregado): mais rápido que offset em colunas enormes. */
  apos?: { em: Date; id: string };
  /** Conta como "parada" quem está na etapa desde antes disto (padrão: 3 dias antes de agora). */
  paradaAntes?: Date;
  /** Filtro completo (painel "Filtrar"), já resolvido pelo serviço. Sem ele, os excluídos ficam de fora. */
  avancado?: FiltroResolvido;
  /**
   * varios-negocios: "vários negócios por cliente" ligado. A cliente aparece em cada coluna em que tem um negócio (o
   * principal é a marcação da conversa; os outros vêm de sintonia.negocios) e a soma da coluna conta o valor de cada
   * negócio na sua etapa, sem contar duas vezes. Desligado (ou ausente) = o quadro de sempre, uma linha por conversa.
   */
  negocios?: boolean;
  /**
   * relatorios-banco: filtros que antes só o aparelho aplicava (sobre os cartões já carregados): etiqueta solta,
   * última mensagem desde (a do cartão; sem mensagem, a última atualização) e origem (ids que entram ou saem).
   */
  tagId?: string;
  ultimaDesde?: Date;
  origem?: { incluir?: string[]; excluir?: string[] };
  offset: number;
  limite: number;
}

/** Linha do quadro antes de juntar as tags (o armazém devolve; a classe completa). */
export type LinhaQuadro = Omit<Cartao, 'tags'> & { tagId: string };

export class ErroFunil extends ErroTag {}

/** perdas-saude: etapa de perda (funil do sistema: "Perdida"; nos outros, etapas com "perd" no nome, como "Perdido"). */
export const ehEtapaDePerda = (funil: Pick<Funil, 'sistema'>, e: Pick<Tag, 'nome' | 'chaveSistema'>) =>
  funil.sistema ? e.chaveSistema === 'perdida' : /perd/i.test(e.nome);

export interface ArmazemFunis {
  listar(empresaId: string): Promise<Funil[]>;
  buscar(id: string): Promise<Funil | undefined>;
  /** Recusa (409) nome repetido na empresa ou um segundo funil do sistema. */
  criar(f: Funil): Promise<void>;
  atualizar(id: string, campos: Partial<Pick<Funil, 'nome' | 'ordem' | 'acaoPrincipal'>>): Promise<void>;
  apagar(id: string): Promise<void>;
  /** Conversas visíveis em cada etapa do funil. */
  contar(funilId: string, escopo: EscopoVisao): Promise<Map<string, number>>;
  /** Totais por coluna (com os filtros) e a página de cartões de cada coluna. */
  /**
   * `valores`: soma do valor do negócio por coluna (relatorios-banco: todos os cartões que passam no filtro, não só os
   * carregados). varios-negocios: com `negocios`, a soma de cada negócio na sua etapa (sem contar duas vezes).
   */
  quadro(funilId: string, f: FiltroQuadro): Promise<{ totais: Map<string, number>; paradas: Map<string, number>; valores: Map<string, number>; linhas: LinhaQuadro[] }>;
  /** Ids das conversas do quadro que passam no filtro (todas as colunas; no máximo `max`), mais recentes primeiro. */
  ids(funilId: string, f: Omit<FiltroQuadro, 'offset' | 'limite' | 'apos'>, max: number): Promise<string[]>;
  /** Lixeira do pipeline: esconde os leads (sem apagar nada). Devolve quantos entraram agora. */
  excluir(empresaId: string, funilId: string, conversaIds: string[], por: string, em: Date): Promise<number>;
  /** Tira da lixeira. Devolve quantos voltaram. */
  recuperar(funilId: string, conversaIds: string[]): Promise<number>;
  /** Busca no quadro por nome ou dígitos do telefone (no máximo `limite`). */
  buscarCartoes(funilId: string, termo: string, escopo: EscopoVisao, limite: number): Promise<AchadoQuadro[]>;
  /** Valor do negócio (R$) de uma conversa; null apaga. */
  definirValor(conversaId: string, valor: number | null, por: string): Promise<void>;
  valor(conversaId: string): Promise<number | null>;
  /**
   * Funil do sistema ⇄ conversa.etapa: a etapa da conversa manda. Põe no funil quem está fora e corrige
   * quem está na etapa errada. Devolve quantas marcações mudaram.
   */
  sincronizarSistema(empresaId: string, funilId: string, em: Date): Promise<number>;
}

const nomeRepetido = (e: unknown) => (e as { code?: string }).code === '23505';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const resumir = (texto: string) => (texto.length > 120 ? `${texto.slice(0, 119)}…` : texto);
const soDigitos = (s: string) => s.replace(/\D/g, '');
const DIA_MS = 24 * 3600_000;
/** Busca por telefone só quando o texto parece telefone (sem letras e com pelo menos 3 dígitos). */
const digitosDaBusca = (busca: string) => (/\p{L}/u.test(busca) ? '' : soDigitos(busca).length >= 3 ? soDigitos(busca) : '');

// ---------------------------------------------------------------- memória

/** varios-negocios: negócio que não é o principal (linha extra no quadro). */
export interface NegocioExtraQuadro {
  conversaId: string;
  funilId: string;
  etapaId: string;
  movidoEm: Date;
  valor: number | null;
}

export class ArmazemFunisMemoria implements ArmazemFunis {
  private readonly funis = new Map<string, Funil>();
  /** varios-negocios: de onde vêm os negócios extras (o armazém de negócios em memória liga aqui). */
  private extras?: (funilId: string) => Promise<NegocioExtraQuadro[]>;
  ligarNegocios(fn: (funilId: string) => Promise<NegocioExtraQuadro[]>): void {
    this.extras = fn;
  }

  constructor(
    private readonly repo: Repositorio,
    private readonly tags: ArmazemTags,
  ) {}

  async listar(empresaId: string) {
    return [...this.funis.values()].filter((f) => f.empresaId === empresaId).map((f) => ({ ...f }));
  }
  async buscar(id: string) {
    const f = this.funis.get(id);
    return f ? { ...f } : undefined;
  }
  private repetido(empresaId: string, nome: string, exceto?: string) {
    return [...this.funis.values()].some((f) => f.empresaId === empresaId && f.id !== exceto && f.nome.toLowerCase() === nome.toLowerCase());
  }
  async criar(f: Funil) {
    if (this.repetido(f.empresaId, f.nome)) throw new ErroFunil(`Já existe o funil "${f.nome}".`, 409);
    if (f.sistema && [...this.funis.values()].some((x) => x.empresaId === f.empresaId && x.sistema)) throw new ErroFunil('O funil do sistema já existe.', 409);
    this.funis.set(f.id, { ...f });
  }
  async atualizar(id: string, campos: Partial<Pick<Funil, 'nome' | 'ordem' | 'acaoPrincipal'>>) {
    const f = this.funis.get(id);
    if (!f) return;
    if (campos.acaoPrincipal !== undefined) f.acaoPrincipal = campos.acaoPrincipal;
    if (campos.nome !== undefined && this.repetido(f.empresaId, campos.nome, id)) throw new ErroFunil(`Já existe o funil "${campos.nome}".`, 409);
    if (campos.nome !== undefined) f.nome = campos.nome;
    if (campos.ordem !== undefined) f.ordem = campos.ordem;
  }
  async apagar(id: string) {
    const f = this.funis.get(id);
    if (!f) return;
    // As etapas (tags) do funil vão junto, e com elas as marcações.
    for (const t of await this.tags.listar(f.empresaId)) if (t.funilId === id) await this.tags.apagar(t.id);
    this.funis.delete(id);
  }
  private async conversasPorId() {
    return new Map((await this.repo.listarConversas()).map((c) => [c.id, c]));
  }
  /** Lixeira: chave funil|conversa. */
  private readonly excluidos = new Set<string>();
  async excluir(_empresaId: string, funilId: string, conversaIds: string[]) {
    let n = 0;
    for (const id of conversaIds) if (!this.excluidos.has(`${funilId}|${id}`)) { this.excluidos.add(`${funilId}|${id}`); n++; }
    return n;
  }
  async recuperar(funilId: string, conversaIds: string[]) {
    let n = 0;
    for (const id of conversaIds) if (this.excluidos.delete(`${funilId}|${id}`)) n++;
    return n;
  }
  private excluido(funilId: string, conversaId: string) {
    return this.excluidos.has(`${funilId}|${conversaId}`);
  }
  async ids(funilId: string, f: Omit<FiltroQuadro, 'offset' | 'limite' | 'apos'>, max: number) {
    const { linhas } = await this.quadro(funilId, { ...f, offset: 0, limite: 1_000_000 });
    const ids = linhas.sort((a, b) => b.atualizadaEm.getTime() - a.atualizadaEm.getTime()).map((l) => l.conversaId);
    return [...new Set(ids)].slice(0, max); // varios-negocios: a cliente com negócios em duas colunas conta uma vez
  }
  async contar(funilId: string, escopo: EscopoVisao) {
    const conversas = await this.conversasPorId();
    const r = new Map<string, number>();
    for (const m of await this.tags.etapasDoFunil(funilId)) {
      const c = conversas.get(m.conversaId);
      if (c && noEscopo(escopo, c) && !this.excluido(funilId, c.id)) r.set(m.tagId, (r.get(m.tagId) ?? 0) + 1);
    }
    return r;
  }
  private readonly valores = new Map<string, number>();
  async definirValor(conversaId: string, valor: number | null) {
    if (valor === null) this.valores.delete(conversaId);
    else this.valores.set(conversaId, valor);
  }
  async valor(conversaId: string) {
    return this.valores.get(conversaId) ?? null;
  }
  async quadro(funilId: string, f: FiltroQuadro) {
    const [conversas, ultimas] = await Promise.all([this.conversasPorId(), this.repo.ultimasMensagens()]);
    const busca = f.busca?.trim().toLowerCase();
    const digitos = busca ? digitosDaBusca(busca) : '';
    const porColuna = new Map<string, LinhaQuadro[]>();
    const paradas = new Map<string, number>();
    const limiteParada = (f.paradaAntes ?? new Date(Date.now() - 3 * DIA_MS)).getTime();
    const av = f.avancado;
    const marcas = av ? await this.tags.marcacoes(this.empresaDoFunil(funilId) ?? '') : new Map<string, string[]>();
    const soltas = f.tagId ? await this.tags.marcacoes(this.empresaDoFunil(funilId) ?? '') : new Map<string, string[]>();
    const incluir = f.origem?.incluir ? new Set(f.origem.incluir) : null;
    const excluir = f.origem?.excluir ? new Set(f.origem.excluir) : null;
    const valores = new Map<string, number>();
    for (const m of await this.linhasDoFunil(funilId, Boolean(f.negocios))) {
      const c = conversas.get(m.conversaId);
      if (!c || !noEscopo(f.escopo, c)) continue;
      const excluido = this.excluido(funilId, c.id);
      if (!av && excluido) continue;
      if (av && !passaFiltroLeads(av, { conversa: c, tagId: m.tagId, excluido, tags: marcas.get(c.id) ?? [], valor: this.valores.get(c.id) ?? null, temMensagem: ultimas.has(c.id) }, new Date())) continue;
      if (f.unidade && c.unidade !== f.unidade) continue;
      if (f.etapaId && m.tagId !== f.etapaId) continue;
      if (f.dona && (f.dona === 'sem' ? c.responsavelId : c.responsavelId !== f.dona)) continue;
      if (busca && !(c.nome ?? '').toLowerCase().includes(busca) && !(digitos && c.telefone.includes(digitos))) continue;
      const u = ultimas.get(c.id);
      if (f.tagId && !(soltas.get(c.id) ?? []).includes(f.tagId)) continue;
      if (f.ultimaDesde && (u?.em ?? c.atualizadaEm).getTime() < f.ultimaDesde.getTime()) continue;
      if (incluir && !incluir.has(c.id)) continue;
      if (excluir?.has(c.id)) continue;
      if (m.desde.getTime() < limiteParada) paradas.set(m.tagId, (paradas.get(m.tagId) ?? 0) + 1);
      valores.set(m.tagId, (valores.get(m.tagId) ?? 0) + (m.valor ?? 0)); // varios-negocios: com negócios, os da linha; sem, o valor do cartão
      const l: LinhaQuadro = {
        ...cartaoBase(c, m.desde),
        tagId: m.tagId,
        ultima: u ? { autor: u.autor, autorNome: u.autorNome ?? null, texto: resumir(u.texto), em: u.em } : null,
        valor: this.valores.get(c.id) ?? null,
      };
      porColuna.set(m.tagId, [...(porColuna.get(m.tagId) ?? []), l]);
    }
    const totais = new Map<string, number>();
    const linhas: LinhaQuadro[] = [];
    for (const [tagId, lista] of porColuna) {
      totais.set(tagId, lista.length);
      lista.sort((a, b) => b.atualizadaEm.getTime() - a.atualizadaEm.getTime() || a.conversaId.localeCompare(b.conversaId));
      const depois = f.apos ? lista.filter((l) => l.atualizadaEm.getTime() < f.apos!.em.getTime() || (l.atualizadaEm.getTime() === f.apos!.em.getTime() && l.conversaId > f.apos!.id)) : lista.slice(f.offset);
      linhas.push(...depois.slice(0, f.limite));
    }
    return { totais, paradas, valores, linhas };
  }
  /**
   * Marcações do funil; varios-negocios: com `negocios`, mais uma linha por etapa em que a cliente tem negócio extra
   * (fora a etapa da marcação) e o valor dos negócios de cada linha (principal = valor do cartão).
   */
  private async linhasDoFunil(funilId: string, negocios: boolean): Promise<Array<{ conversaId: string; tagId: string; funilId: string; desde: Date; valor: number | null }>> {
    const marcas = await this.tags.etapasDoFunil(funilId);
    if (!negocios || !this.extras) return marcas.map((m) => ({ ...m, valor: this.valores.get(m.conversaId) ?? null }));
    const extras = await this.extras(funilId);
    const soma = (l: NegocioExtraQuadro[]) => (l.some((x) => x.valor != null) ? l.reduce((a, x) => a + (x.valor ?? 0), 0) : null);
    const juntar = (a: number | null, b: number | null) => (a == null && b == null ? null : (a ?? 0) + (b ?? 0));
    const r = marcas.map((m) => ({ ...m, valor: juntar(this.valores.get(m.conversaId) ?? null, soma(extras.filter((x) => x.conversaId === m.conversaId && x.etapaId === m.tagId))) }));
    const grupos = new Map<string, NegocioExtraQuadro[]>();
    for (const x of extras) {
      if (marcas.some((m) => m.conversaId === x.conversaId && m.tagId === x.etapaId)) continue;
      const k = `${x.conversaId}|${x.etapaId}`;
      grupos.set(k, [...(grupos.get(k) ?? []), x]);
    }
    for (const l of grupos.values()) {
      r.push({ conversaId: l[0]!.conversaId, tagId: l[0]!.etapaId, funilId, desde: new Date(Math.max(...l.map((x) => x.movidoEm.getTime()))), valor: soma(l) });
    }
    return r;
  }
  async buscarCartoes(funilId: string, termo: string, escopo: EscopoVisao, limite: number) {
    const conversas = await this.conversasPorId();
    const etapas = new Map((await this.tags.listar(this.empresaDoFunil(funilId) ?? '')).map((t) => [t.id, t]));
    const busca = termo.trim().toLowerCase();
    const digitos = digitosDaBusca(busca);
    const achados: Array<AchadoQuadro & { atualizadaEm: Date; prefixo: boolean }> = [];
    for (const m of await this.tags.etapasDoFunil(funilId)) {
      const c = conversas.get(m.conversaId);
      const t = etapas.get(m.tagId);
      if (!c || !t || !noEscopo(escopo, c) || this.excluido(funilId, c.id)) continue;
      const nome = (c.nome ?? '').toLowerCase();
      if (!nome.includes(busca) && !(digitos && c.telefone.includes(digitos))) continue;
      achados.push({ conversaId: c.id, nome: c.nome ?? null, telefone: c.telefone, unidade: c.unidade, modo: c.modo, dona: c.responsavelId ? { id: c.responsavelId, nome: c.responsavelNome ?? null } : null,
        etapa: { id: t.id, nome: t.nome, cor: t.cor }, atualizadaEm: c.atualizadaEm, prefixo: nome.startsWith(busca) });
    }
    achados.sort((a, b) => Number(b.prefixo) - Number(a.prefixo) || b.atualizadaEm.getTime() - a.atualizadaEm.getTime());
    return achados.slice(0, limite).map(({ atualizadaEm: _a, prefixo: _p, ...x }) => x);
  }
  private empresaDoFunil(funilId: string) {
    return this.funis.get(funilId)?.empresaId;
  }
  async sincronizarSistema(empresaId: string, funilId: string, em: Date) {
    const doSistema = (await this.tags.listar(empresaId)).filter((t) => t.funilId === funilId && t.chaveSistema);
    let n = 0;
    for (const c of await this.repo.listarConversas()) {
      if (c.empresaId !== empresaId) continue;
      // funil-atendimento: etapa antiga vale como a equivalente; já estar numa etapa da mesma chave (ex.: outro "Agendado") basta.
      const chave = etapaDoFunil(c.etapa);
      const atual = (await this.tags.etapasDaConversa(c.id)).find((m) => m.funilId === funilId);
      if (atual && doSistema.find((t) => t.id === atual.tagId)?.chaveSistema === chave) continue;
      const tag = escolherTagDoSistema(doSistema, chave, c.unidade);
      if (tag && (await this.tags.marcarEtapa(c.id, tag.id, funilId, 'sincronia', em)).mudou) n++;
    }
    return n;
  }
}

function cartaoBase(c: Conversa, desde: Date): Omit<Cartao, 'tags' | 'ultima' | 'valor'> {
  return {
    conversaId: c.id,
    nome: c.nome ?? null,
    telefone: c.telefone,
    unidade: c.unidade,
    modo: c.modo,
    etapa: c.etapa,
    dona: c.responsavelId ? { id: c.responsavelId, nome: c.responsavelNome ?? null } : null,
    desde,
    atualizadaEm: c.atualizadaEm,
    criadaEm: c.criadaEm,
  };
}

// ---------------------------------------------------------------- Postgres

interface LinhaFunil {
  id: string;
  empresa_id: string;
  nome: string;
  ordem: number;
  sistema: boolean;
  criada_por: string | null;
  criada_em: Date;
  acao_principal: AcaoPrincipal | null;
}
const paraFunil = (l: LinhaFunil): Funil => ({
  id: l.id,
  empresaId: l.empresa_id,
  nome: l.nome,
  ordem: l.ordem,
  sistema: l.sistema,
  criadaPor: l.criada_por,
  criadaEm: l.criada_em,
  acaoPrincipal: l.acao_principal ?? null,
});
const COLUNAS_FUNIL = 'id::text, empresa_id, nome, ordem, sistema, criada_por, criada_em, acao_principal';

export class ArmazemFunisPostgres implements ArmazemFunis {
  constructor(private readonly pool: pg.Pool) {}

  /**
   * De onde vêm as linhas do quadro (alias ct). Sem `negocios`: as marcações, como sempre. varios-negocios: com
   * `negocios`, as marcações (o negócio principal, valor = cartão + extras na mesma etapa) mais uma linha por etapa em
   * que a cliente tem negócio extra fora da etapa da marcação; `ct.valor_neg` = soma dos negócios da linha.
   */
  private fonte(f: { negocios?: boolean }): string {
    if (!f.negocios) return 'sintonia.conversa_tags';
    return `(select ct0.conversa_id, ct0.tag_id, ct0.funil_id, ct0.marcada_em,
                    case when cv0.valor is null and ex.s is null then null else coalesce(cv0.valor, 0) + coalesce(ex.s, 0) end as valor_neg
               from sintonia.conversa_tags ct0
               left join sintonia.cartao_valores cv0 on cv0.conversa_id = ct0.conversa_id
               left join (select n1.conversa_id, n1.funil_id, n1.etapa_id, sum(n1.valor) as s from sintonia.negocios n1
                           where not n1.principal and n1.etapa_id is not null group by n1.conversa_id, n1.funil_id, n1.etapa_id) ex
                 on ex.conversa_id = ct0.conversa_id and ex.funil_id = ct0.funil_id and ex.etapa_id = ct0.tag_id
              where ct0.funil_id is not null
             union all
             select n.conversa_id, n.etapa_id, n.funil_id, max(n.movido_em), sum(n.valor)
               from sintonia.negocios n
              where not n.principal and n.etapa_id is not null
                and not exists (select 1 from sintonia.conversa_tags y where y.conversa_id = n.conversa_id and y.funil_id = n.funil_id and y.tag_id = n.etapa_id)
              group by n.conversa_id, n.etapa_id, n.funil_id)`;
  }

  async listar(empresaId: string) {
    const { rows } = await this.pool.query<LinhaFunil>(`select ${COLUNAS_FUNIL} from sintonia.funis where empresa_id = $1`, [empresaId]);
    return rows.map(paraFunil);
  }
  async buscar(id: string) {
    if (!UUID.test(id)) return undefined;
    const { rows } = await this.pool.query<LinhaFunil>(`select ${COLUNAS_FUNIL} from sintonia.funis where id = $1`, [id]);
    return rows[0] ? paraFunil(rows[0]) : undefined;
  }
  async criar(f: Funil) {
    try {
      await this.pool.query(
        'insert into sintonia.funis (id, empresa_id, nome, ordem, sistema, criada_por, criada_em) values ($1, $2, $3, $4, $5, $6, $7)',
        [f.id, f.empresaId, f.nome, f.ordem, f.sistema, f.criadaPor, f.criadaEm],
      );
    } catch (e) {
      if (nomeRepetido(e)) throw new ErroFunil(f.sistema ? 'O funil do sistema já existe.' : `Já existe o funil "${f.nome}".`, 409);
      throw e;
    }
  }
  async atualizar(id: string, campos: Partial<Pick<Funil, 'nome' | 'ordem' | 'acaoPrincipal'>>) {
    try {
      await this.pool.query(
        `update sintonia.funis set nome = coalesce($2, nome), ordem = coalesce($3, ordem),
                acao_principal = case when $4 then $5 else acao_principal end
          where id = $1`,
        [id, campos.nome ?? null, campos.ordem ?? null, campos.acaoPrincipal !== undefined, campos.acaoPrincipal ?? null],
      );
    } catch (e) {
      if (nomeRepetido(e)) throw new ErroFunil(`Já existe o funil "${campos.nome}".`, 409);
      throw e;
    }
  }
  async apagar(id: string) {
    // Etapas, marcações e automações do funil vão junto (on delete cascade).
    await this.pool.query('delete from sintonia.funis where id = $1', [id]);
  }
  async contar(funilId: string, escopo: EscopoVisao) {
    const params: unknown[] = [funilId];
    const onde = sqlEscopo(escopo, 'c', params);
    const { rows } = await this.pool.query<{ tag_id: string; n: number }>(
      `select ct.tag_id::text as tag_id, count(*)::int as n
         from sintonia.conversa_tags ct join sintonia.conversas c on c.id = ct.conversa_id
        where ct.funil_id = $1 and ${onde}
          and not exists (select 1 from sintonia.leads_excluidos lx where lx.funil_id = ct.funil_id and lx.conversa_id = c.id)
        group by ct.tag_id`,
      params,
    );
    return new Map(rows.map((r) => [r.tag_id, r.n]));
  }
  /** Filtros do quadro em SQL (conversa_tags ct + conversas c). */
  private filtrosQuadro(funilId: string, f: Pick<FiltroQuadro, 'escopo' | 'unidade' | 'busca' | 'dona' | 'avancado' | 'tagId' | 'ultimaDesde' | 'origem'>, params: unknown[]): string {
    params.push(funilId);
    const partes = [`ct.funil_id = $${params.length}`, sqlEscopo(f.escopo, 'c', params)];
    if (f.avancado) partes.push(sqlFiltroLeads(f.avancado, params, new Date()));
    else partes.push('not exists (select 1 from sintonia.leads_excluidos lx where lx.funil_id = ct.funil_id and lx.conversa_id = c.id)');
    if (f.unidade) {
      params.push(f.unidade);
      partes.push(`c.unidade = $${params.length}`);
    }
    if (f.dona === 'sem') partes.push('c.responsavel_id is null');
    else if (f.dona) {
      if (!UUID.test(f.dona)) partes.push('false');
      else {
        params.push(f.dona);
        partes.push(`c.responsavel_id = $${params.length}::uuid`);
      }
    }
    const busca = f.busca?.trim();
    if (busca) {
      params.push(`%${busca.replace(/[\\%_]/g, (x) => `\\${x}`)}%`);
      const iNome = params.length;
      const digitos = digitosDaBusca(busca);
      if (digitos) {
        params.push(`%${digitos}%`);
        partes.push(`(c.nome ilike $${iNome} or c.telefone like $${params.length})`);
      } else partes.push(`c.nome ilike $${iNome}`);
    }
    if (f.tagId) {
      if (!UUID.test(f.tagId)) partes.push('false');
      else {
        params.push(f.tagId);
        partes.push(`exists (select 1 from sintonia.conversa_tags et where et.conversa_id = c.id and et.tag_id = $${params.length}::uuid)`);
      }
    }
    if (f.ultimaDesde) {
      // A "última mensagem" do cartão (a mais nova de todas) ou, sem mensagem, a última atualização da conversa.
      params.push(f.ultimaDesde);
      partes.push(`coalesce((select max(um.em) from sintonia.mensagens um where um.conversa_id = c.id), c.atualizada_em) >= $${params.length}`);
    }
    if (f.origem?.incluir) {
      params.push(f.origem.incluir.filter((x) => UUID.test(x)));
      partes.push(`c.id = any($${params.length}::uuid[])`);
    }
    if (f.origem?.excluir?.length) {
      params.push(f.origem.excluir.filter((x) => UUID.test(x)));
      partes.push(`not (c.id = any($${params.length}::uuid[]))`);
    }
    return partes.join(' and ');
  }
  /**
   * Quadro em escala: totais e paradas por coluna num só agregado; os cartões vêm por coluna
   * (lateral + limit), nunca o funil inteiro. "Carregar mais" usa cursor (atualizada_em, id) quando vem.
   */
  async quadro(funilId: string, f: FiltroQuadro) {
    if (f.etapaId && !UUID.test(f.etapaId)) return { totais: new Map(), paradas: new Map(), valores: new Map(), linhas: [] };
    const pAgg: unknown[] = [];
    let ondeAgg = this.filtrosQuadro(funilId, f, pAgg);
    if (f.etapaId) {
      pAgg.push(f.etapaId);
      ondeAgg += ` and ct.tag_id = $${pAgg.length}::uuid`;
    }
    pAgg.push(f.paradaAntes ?? new Date(Date.now() - 3 * DIA_MS));
    const iParada = pAgg.length;
    // varios-negocios: no modo negócios a soma é a dos negócios de cada linha (ct.valor_neg), sem o cartao_valores (contaria duas vezes).
    const agg = await this.pool.query<{ tag_id: string; n: number; paradas: number; valor: string }>(
      `select ct.tag_id::text as tag_id, count(*)::int as n, (count(*) filter (where ct.marcada_em < $${iParada}))::int as paradas,
              coalesce(sum(${f.negocios ? 'ct.valor_neg' : 'cv.valor'}), 0)::text as valor
         from ${this.fonte(f)} ct join sintonia.conversas c on c.id = ct.conversa_id
         ${f.negocios ? '' : 'left join sintonia.cartao_valores cv on cv.conversa_id = c.id'}
        where ${ondeAgg} group by ct.tag_id`,
      pAgg,
    );
    const totais = new Map(agg.rows.map((r) => [r.tag_id, r.n]));
    const paradas = new Map(agg.rows.map((r) => [r.tag_id, r.paradas]));
    const valores = new Map(agg.rows.map((r) => [r.tag_id, Number(r.valor)]));
    const etapas = agg.rows.filter((r) => r.n > 0).map((r) => r.tag_id);
    if (!etapas.length) return { totais, paradas, valores, linhas: [] };

    const params: unknown[] = [];
    const onde = this.filtrosQuadro(funilId, f, params);
    params.push(etapas);
    const iEtapas = params.length;
    let cursor = '';
    if (f.apos && UUID.test(f.apos.id)) {
      params.push(f.apos.em, f.apos.id);
      cursor = ` and (c.atualizada_em < $${params.length - 1} or (c.atualizada_em = $${params.length - 1} and c.id > $${params.length}::uuid))`;
    }
    params.push(f.limite, f.apos ? 0 : f.offset);
    const iLim = params.length - 1;
    const { rows } = await this.pool.query<{
      tag_id: string;
      marcada_em: Date;
      id: string;
      nome: string | null;
      telefone: string;
      unidade: UnidadeId;
      modo: ModoAtendimento;
      etapa: Etapa;
      responsavel_id: string | null;
      responsavel_nome: string | null;
      atualizada_em: Date;
      criada_em: Date;
      valor: string | null;
      um_autor: string | null;
      um_autor_nome: string | null;
      um_texto: string | null;
      um_em: Date | null;
    }>(
      `select e.tag_id::text as tag_id, x.*, v.valor::text as valor,
              um.autor as um_autor, um.autor_nome as um_autor_nome, left(um.texto, 200) as um_texto, um.em as um_em
         from unnest($${iEtapas}::uuid[]) as e(tag_id)
         cross join lateral (
           select ct.marcada_em, c.id::text as id, c.nome, c.telefone, c.unidade, c.modo, c.etapa,
                  c.responsavel_id::text as responsavel_id, c.responsavel_nome, c.atualizada_em, c.criada_em
             from ${this.fonte(f)} ct join sintonia.conversas c on c.id = ct.conversa_id
            where ${onde} and ct.tag_id = e.tag_id${cursor}
            order by c.atualizada_em desc, c.id
            limit $${iLim} offset $${iLim + 1}
         ) x
         left join sintonia.cartao_valores v on v.conversa_id = x.id::uuid
         left join lateral (
           select m.autor, m.autor_nome, m.texto, m.em from sintonia.mensagens m
            where m.conversa_id = x.id::uuid order by m.em desc, m.id desc limit 1
         ) um on true
        order by e.tag_id, x.atualizada_em desc, x.id`,
      params,
    );
    return {
      totais,
      paradas,
      valores,
      linhas: rows.map(
        (r): LinhaQuadro => ({
          tagId: r.tag_id,
          conversaId: r.id,
          nome: r.nome,
          telefone: r.telefone,
          unidade: r.unidade,
          modo: r.modo,
          etapa: r.etapa,
          dona: r.responsavel_id ? { id: r.responsavel_id, nome: r.responsavel_nome } : null,
          ultima: r.um_em ? { autor: r.um_autor!, autorNome: r.um_autor_nome, texto: resumir(r.um_texto ?? ''), em: r.um_em } : null,
          desde: r.marcada_em,
          atualizadaEm: r.atualizada_em,
          criadaEm: r.criada_em,
          valor: r.valor === null ? null : Number(r.valor),
        }),
      ),
    };
  }
  async ids(funilId: string, f: Omit<FiltroQuadro, 'offset' | 'limite' | 'apos'>, max: number) {
    if (f.etapaId && !UUID.test(f.etapaId)) return [];
    const params: unknown[] = [];
    let onde = this.filtrosQuadro(funilId, f, params);
    if (f.etapaId) {
      params.push(f.etapaId);
      onde += ` and ct.tag_id = $${params.length}::uuid`;
    }
    params.push(max);
    // varios-negocios: com negócios, a cliente pode estar em duas colunas: conta uma vez.
    const { rows } = await this.pool.query<{ id: string }>(
      `select c.id::text as id from ${this.fonte(f)} ct join sintonia.conversas c on c.id = ct.conversa_id
        where ${onde} group by c.id, c.atualizada_em order by c.atualizada_em desc, c.id limit $${params.length}`,
      params,
    );
    return rows.map((r) => r.id);
  }
  async excluir(empresaId: string, funilId: string, conversaIds: string[], por: string, em: Date) {
    const ids = conversaIds.filter((x) => UUID.test(x));
    if (!ids.length) return 0;
    const r = await this.pool.query(
      `insert into sintonia.leads_excluidos (funil_id, conversa_id, empresa_id, excluido_em, excluido_por)
       select $1, x, $2, $4, $5 from unnest($3::uuid[]) as x
        where exists (select 1 from sintonia.conversas c where c.id = x and c.empresa_id = $2)
       on conflict (funil_id, conversa_id) do nothing`,
      [funilId, empresaId, ids, em, por],
    );
    return r.rowCount ?? 0;
  }
  async recuperar(funilId: string, conversaIds: string[]) {
    const ids = conversaIds.filter((x) => UUID.test(x));
    if (!ids.length) return 0;
    const r = await this.pool.query('DELETE FROM sintonia.leads_excluidos WHERE funil_id = $1 AND conversa_id = any($2::uuid[])', [funilId, ids]);
    return r.rowCount ?? 0;
  }
  async buscarCartoes(funilId: string, termo: string, escopo: EscopoVisao, limite: number) {
    const params: unknown[] = [];
    const onde = this.filtrosQuadro(funilId, { escopo, busca: termo }, params);
    params.push(termo.trim().replace(/[\\%_]/g, (x) => `\\${x}`) + '%', limite);
    const { rows } = await this.pool.query<{ id: string; nome: string | null; telefone: string; unidade: UnidadeId; modo: ModoAtendimento; responsavel_id: string | null; responsavel_nome: string | null; tag_id: string; tag_nome: string; tag_cor: string }>(
      `select c.id::text as id, c.nome, c.telefone, c.unidade, c.modo, c.responsavel_id::text as responsavel_id, c.responsavel_nome,
              t.id::text as tag_id, t.nome as tag_nome, t.cor as tag_cor
         from sintonia.conversa_tags ct
         join sintonia.conversas c on c.id = ct.conversa_id
         join sintonia.tags t on t.id = ct.tag_id
        where ${onde}
        order by (c.nome ilike $${params.length - 1}) desc, c.atualizada_em desc, c.id
        limit $${params.length}`,
      params,
    );
    return rows.map((r): AchadoQuadro => ({ conversaId: r.id, nome: r.nome, telefone: r.telefone, unidade: r.unidade, modo: r.modo, dona: r.responsavel_id ? { id: r.responsavel_id, nome: r.responsavel_nome } : null, etapa: { id: r.tag_id, nome: r.tag_nome, cor: r.tag_cor } }));
  }
  async definirValor(conversaId: string, valor: number | null, por: string) {
    if (valor === null) await this.pool.query('delete from sintonia.cartao_valores where conversa_id = $1', [conversaId]);
    else {
      await this.pool.query(
        `insert into sintonia.cartao_valores (conversa_id, valor, atualizado_em, atualizado_por) values ($1, $2, now(), $3)
         on conflict (conversa_id) do update set valor = excluded.valor, atualizado_em = excluded.atualizado_em, atualizado_por = excluded.atualizado_por`,
        [conversaId, valor, por],
      );
    }
  }
  async valor(conversaId: string) {
    const { rows } = await this.pool.query<{ valor: string }>('select valor::text as valor from sintonia.cartao_valores where conversa_id = $1', [conversaId]);
    return rows[0] ? Number(rows[0].valor) : null;
  }
  async sincronizarSistema(empresaId: string, funilId: string, em: Date) {
    // funil-atendimento: etapa antiga vale como a equivalente; quem já está numa etapa da mesma chave (ex.: outro
    // "Agendado <unidade>") fica onde está; para escolher entre as de mesma chave, a da unidade da conversa primeiro.
    const r = await this.pool.query(
      `with alvo as (
         select c.id as conversa_id, c.unidade,
                case c.etapa when 'novo_lead' then 'entrada' when 'interessada' then 'em_conversa' when 'manutencao' then 'compareceu' else c.etapa end as chave
           from sintonia.conversas c where c.empresa_id = $1
       )
       insert into sintonia.conversa_tags (conversa_id, tag_id, funil_id, marcada_por, marcada_em)
       select a.conversa_id, t.id, $2, 'sincronia', $3
         from alvo a
         join lateral (select x.id from sintonia.tags x where x.funil_id = $2 and x.chave_sistema = a.chave
                        order by (x.unidade is not distinct from a.unidade) desc, (x.unidade is null) desc, x.ordem, x.id limit 1) t on true
        where not exists (select 1 from sintonia.conversa_tags ct join sintonia.tags y on y.id = ct.tag_id
                           where ct.conversa_id = a.conversa_id and ct.funil_id = $2 and y.chave_sistema = a.chave)
       on conflict (conversa_id, funil_id) where funil_id is not null
         do update set tag_id = excluded.tag_id, marcada_por = excluded.marcada_por, marcada_em = excluded.marcada_em
         where sintonia.conversa_tags.tag_id <> excluded.tag_id`,
      [empresaId, funilId, em],
    );
    return r.rowCount ?? 0;
  }
}

// ---------------------------------------------------------------- regras

/** Cor de cada etapa do sistema (paleta das tags). */
const COR_SISTEMA: Record<Etapa, string> = {
  entrada: COR_ENTRADA,
  reagendar: '#E5484D',
  sem_resposta: '#F76B15',
  novo_lead: '#0090FF',
  em_conversa: '#12A594',
  interessada: '#D4A017',
  agendada: '#3E63DD',
  confirmacao: '#05A2C2', // confirmacao-presenca: entre o azul do Agendado e o verde do Finalizado
  compareceu: '#30A46C',
  manutencao: '#8E4EC6',
  perdida: '#8B8D98',
};
/** funil-atendimento: ordem de cada etapa do sistema ao ser criada (as da empresa podem ficar entre elas). */
const ORDEM_SISTEMA: Partial<Record<Etapa, number>> = { entrada: -1, em_conversa: 1, reagendar: 2, sem_resposta: 3, agendada: 4, confirmacao: 15, compareceu: 20, perdida: 21 };
/** funil-atendimento: nomes e ordem das etapas "Agendado" da Império (pedido do dono); as outras empresas usam "Agendado <unidade>". */
const AGENDADOS_IMPERIO: Readonly<Record<string, string>> = { sumare: 'Agendado Sumaré', norte: 'Agendado Norte' };

/** funil-atendimento: etapas antigas do funil do sistema ficam no banco (histórico), fora da tela. */
export const etapaEscondida = (t: Pick<Tag, 'chaveSistema'>) => Boolean(t.chaveSistema && (ETAPAS_ANTIGAS as readonly string[]).includes(t.chaveSistema));

/**
 * funil-atendimento: a etapa (tag) do funil do sistema para uma chave. Para "agendada" há uma por unidade:
 * a da unidade pedida, senão a sem unidade, senão a primeira.
 */
export function escolherTagDoSistema<T extends Pick<Tag, 'id' | 'chaveSistema' | 'ordem'> & { unidade?: string | null }>(tags: T[], chave: string, unidade?: string | null): T | undefined {
  const l = tags.filter((t) => t.chaveSistema === chave).sort((a, b) => a.ordem - b.ordem || a.id.localeCompare(b.id));
  return (unidade ? l.find((t) => t.unidade === unidade) : undefined) ?? l.find((t) => !t.unidade) ?? l[0];
}

const FOLLOWUPS = ['followup_1h', 'followup_1d', 'followup_3d'] as const;
export const LIMITE_FUNIS = 30;
export const LIMITE_ETAPAS = 30;

export interface OpcoesFunis {
  armazem: ArmazemFunis;
  armazemTags: ArmazemTags;
  tags: Tags;
  repo: Repositorio;
  empresaId: string;
  agora?: () => Date;
  /** Trava da conversa (Sintonia.comConversa): mover manualmente acontece sob ela. */
  comConversa: <T>(conversaId: string, fn: (c: Conversa) => Promise<T>) => Promise<T | undefined>;
  log?: (msg: string, extra?: unknown) => void;
  /**
   * Filtro por produto (Empresa › Produtos e serviços): conversas ligadas a algum dos produtos.
   * Sem isto ligado, o filtro por produto é ignorado e o quadro avisa (`avisos: ['produtos']`).
   */
  conversasComProdutos?: (f: { produtos: string[]; categorias: string[] }) => Promise<string[]>;
  /** produtos-lead: telefones dos contatos ligados às empresas (chaves de Clientes › Empresas). Sem isto: aviso 'empresas'. */
  telefonesDasEmpresas?: (chaves: string[]) => Promise<string[]>;
  /**
   * funil-atendimento: unidades que agendam (na ordem do cadastro), para as etapas "Agendado <unidade>".
   * Com duas ou mais, o funil do sistema tem uma etapa de agendado por unidade; com uma ou nenhuma, só "Agendado".
   */
  unidadesQueAgendam?: () => Array<{ id: string; nome: string }>;
  /** dono 01/12: próximo horário marcado de cada conversa (para mostrar a data no cartão). */
  horarios?: (conversaIds: string[]) => Promise<Map<string, { inicio: Date; unidade: string | null }>>;
}

function validarNomeFunil(bruto: string): string {
  const nome = bruto.replace(/\s+/g, ' ').trim();
  if (!nome) throw new ErroFunil('Dê um nome para o funil.', 400);
  if (nome.length > 40) throw new ErroFunil('O nome do funil pode ter até 40 letras.', 400);
  return nome;
}

/** etapa-entrada: a "Entrada de leads" (chave 'entrada') vem sempre primeiro, em qualquer funil. */
export const ehEntrada = (e: Pick<Tag, 'chaveSistema'>) => e.chaveSistema === ETAPA_ENTRADA;
const ordenarEtapas = <T extends Tag>(l: T[]) =>
  l.sort((a, b) => Number(ehEntrada(b)) - Number(ehEntrada(a)) || a.ordem - b.ordem || a.nome.localeCompare(b.nome, 'pt-BR'));

export class Funis implements DelegadoEtapas {
  readonly empresaId: string;
  private readonly agora: () => Date;
  private readonly log: (msg: string, extra?: unknown) => void;
  private readonly observadores: Array<{ fn: (m: MovimentoEtapa) => Promise<void>; tambemEmSilencio: boolean }> = [];
  private readonly aoApagarFunil: Array<(funilId: string) => Promise<void>> = [];
  /** Funil do sistema e suas etapas (as chaves nunca mudam; os nomes são lidos de novo). */
  private sistemaCache?: { funil: Funil; tags: Tag[] };
  /** etapa-entrada: funis que já têm a "Entrada de leads" conferida. */
  private readonly comEntrada = new Set<string>();

  constructor(private readonly o: OpcoesFunis) {
    this.empresaId = o.empresaId;
    this.agora = o.agora ?? (() => new Date());
    this.log = o.log ?? (() => {});
  }

  /** produtos-lead: liga os filtros que dependem de outros módulos (produtos vinculados e empresa do contato). */
  ligarFiltros(f: Pick<OpcoesFunis, 'conversasComProdutos' | 'telefonesDasEmpresas' | 'horarios'>): void {
    if (f.horarios) this.o.horarios = f.horarios;
    if (f.conversasComProdutos) this.o.conversasComProdutos = f.conversasComProdutos;
    if (f.telefonesDasEmpresas) this.o.telefonesDasEmpresas = f.telefonesDasEmpresas;
  }

  /**
   * Avisado a cada movimento de cartão (as automações escutam aqui). reorganizar-funil: movimentos em silêncio só
   * chegam a quem pede `tambemEmSilencio` (e esse confere `m.silencioso` para não disparar nada).
   */
  aoMover(fn: (m: MovimentoEtapa) => Promise<void>, o: { tambemEmSilencio?: boolean } = {}): void {
    this.observadores.push({ fn, tambemEmSilencio: Boolean(o.tambemEmSilencio) });
  }
  aoApagar(fn: (funilId: string) => Promise<void>): void {
    this.aoApagarFunil.push(fn);
  }

  // ---------- funil do sistema ----------

  /** Cria (se faltar) o funil "Atendimento" e as etapas ligadas às etapas fixas. Idempotente; uma vez por vez. */
  async garantirSistema(): Promise<Funil> {
    if (this.sistemaCache) return this.sistemaCache.funil;
    this.garantindo ??= this.garantirSistemaAgora().finally(() => {
      this.garantindo = undefined;
    });
    return this.garantindo;
  }
  private garantindo?: Promise<Funil>;
  /** funil-atendimento: conferências de "Agendado <unidade>" em fila (duas ao mesmo tempo criariam em dobro). */
  private filaAgendados: Promise<unknown> = Promise.resolve();

  private async garantirSistemaAgora(): Promise<Funil> {
    let funil = (await this.o.armazem.listar(this.empresaId)).find((f) => f.sistema);
    if (!funil) {
      const novo: Funil = { id: randomUUID(), empresaId: this.empresaId, nome: 'Atendimento', ordem: 0, sistema: true, criadaPor: 'sistema', criadaEm: this.agora(), acaoPrincipal: null };
      try {
        await this.o.armazem.criar(novo);
      } catch (e) {
        if (!(e instanceof ErroTag && e.statusCode === 409)) throw e;
      }
      funil = (await this.o.armazem.listar(this.empresaId)).find((f) => f.sistema)!;
    }
    const existentes = (await this.o.armazemTags.listar(this.empresaId)).filter((t) => t.funilId === funil.id);
    for (const [i, chave] of ETAPAS_DO_FUNIL.entries()) {
      if (existentes.some((t) => t.chaveSistema === chave)) continue;
      try {
        await this.o.armazemTags.criar({
          id: randomUUID(),
          empresaId: this.empresaId,
          nome: NOME_ETAPA[chave],
          cor: COR_SISTEMA[chave],
          ordem: ORDEM_SISTEMA[chave] ?? i,
          criadaPor: 'sistema',
          criadaEm: this.agora(),
          funilId: funil.id,
          chaveSistema: chave,
        });
      } catch (e) {
        if (!(e instanceof ErroTag && e.statusCode === 409)) throw e;
      }
    }
    this.sistemaCache = { funil, tags: await this.tagsDoSistema(funil.id) };
    await this.conferirAgendados().catch((e) => this.log('Falha ao conferir as etapas de agendado por unidade', String(e)));
    return funil;
  }

  private async tagsDoSistema(funilId: string): Promise<Tag[]> {
    return (await this.o.armazemTags.listar(this.empresaId)).filter((t) => t.funilId === funilId && t.chaveSistema && !etapaEscondida(t));
  }

  /** funil-atendimento: a etapa do funil do sistema para a etapa fixa (e a unidade, no caso de "Agendado"). */
  async tagDoSistema(etapa: Etapa, unidade?: string | null): Promise<{ funil: Funil; tag: Tag } | undefined> {
    const funil = await this.garantirSistema();
    const tag = escolherTagDoSistema(this.sistemaCache!.tags, etapaDoFunil(etapa), unidade);
    return tag ? { funil, tag } : undefined;
  }

  /**
   * funil-atendimento: com duas ou mais unidades que agendam, uma etapa "Agendado <unidade>" para cada uma
   * (na Império: "Agendado Sumaré" e "Agendado Norte"). A etapa "Agendado" sem unidade vira a da primeira; os leads
   * que estavam nela vão para a etapa da unidade da conversa. Unidade que deixa de agendar: a etapa fica (os leads
   * não somem). Idempotente; rode de novo quando as unidades ou a agenda mudarem.
   */
  conferirAgendados(): Promise<number> {
    const p = this.filaAgendados.then(() => this.conferirAgendadosAgora());
    this.filaAgendados = p.catch(() => undefined);
    return p;
  }
  private async conferirAgendadosAgora(): Promise<number> {
    const lista = this.o.unidadesQueAgendam?.() ?? [];
    if (lista.length < 2 || !this.sistemaCache) return 0;
    const funil = this.sistemaCache.funil;
    const imperio = this.empresaId === 'imperio';
    const unidades = imperio
      ? [...lista].sort((a, b) => (AGENDADOS_IMPERIO[a.id] ? Object.keys(AGENDADOS_IMPERIO).indexOf(a.id) : 99) - (AGENDADOS_IMPERIO[b.id] ? Object.keys(AGENDADOS_IMPERIO).indexOf(b.id) : 99))
      : lista;
    const todas = await this.o.armazemTags.listar(this.empresaId);
    const agendados = todas.filter((t) => t.funilId === funil.id && t.chaveSistema === 'agendada');
    const nomeDe = (u: { id: string; nome: string }) => (imperio && AGENDADOS_IMPERIO[u.id]) || `Agendado ${u.nome}`.slice(0, 40);
    const base = agendados.reduce((m, t) => Math.min(m, t.ordem), ORDEM_SISTEMA.agendada!);
    let mudou = 0;
    let generica: Tag | undefined;
    for (const [i, u] of unidades.entries()) {
      if (agendados.some((t) => t.unidade === u.id)) continue;
      const livre = agendados.find((t) => !t.unidade);
      const nome = nomeDe(u);
      const nomeLivre = !todas.some((t) => t.funilId === funil.id && t.nome.toLowerCase() === nome.toLowerCase() && t.id !== livre?.id);
      if (livre) {
        const padrao = /^agendad[oa]$/i.test(livre.nome.trim());
        await this.o.armazemTags.atualizar(livre.id, { unidade: u.id, ...(padrao && nomeLivre ? { nome } : {}), ordem: base + i });
        livre.unidade = u.id;
        generica = livre;
      } else {
        const t: Tag = { id: randomUUID(), empresaId: this.empresaId, nome: nomeLivre ? nome : `${nome} (${u.id})`.slice(0, 40), cor: COR_SISTEMA.agendada, ordem: base + i, criadaPor: 'sistema', criadaEm: this.agora(), funilId: funil.id, chaveSistema: 'agendada', unidade: u.id };
        try {
          await this.o.armazemTags.criar(t);
          agendados.push(t);
          todas.push(t);
        } catch (e) {
          if (!(e instanceof ErroTag && e.statusCode === 409)) throw e;
          continue;
        }
      }
      mudou++;
    }
    if (generica) {
      // Os leads que estavam no "Agendado" sem unidade vão para o da unidade da conversa (sem disparar automações).
      const porUnidade = new Map(agendados.filter((t) => t.unidade).map((t) => [t.unidade!, t.id]));
      for (const m of (await this.o.armazemTags.etapasDoFunil(funil.id)).filter((x) => x.tagId === generica!.id)) {
        const c = await this.o.repo.buscarConversa(m.conversaId);
        const alvo = c ? porUnidade.get(c.unidade) : undefined;
        if (alvo && alvo !== generica.id) await this.o.armazemTags.marcarEtapa(m.conversaId, alvo, funil.id, 'sincronia', m.desde);
      }
    }
    if (mudou) this.sistemaCache = { funil, tags: await this.tagsDoSistema(funil.id) };
    return mudou;
  }

  /**
   * etapa-entrada: todo funil tem a etapa fixa "Entrada de leads" (bolinha cinza, sempre a primeira). O do sistema
   * ganha a dele em garantirSistema (é uma das ETAPAS); os outros, aqui. Idempotente (a migração 720 já cria nos que existiam).
   */
  private async garantirEntradas(funis: Funil[]): Promise<void> {
    const faltam = funis.filter((f) => !f.sistema && !this.comEntrada.has(f.id));
    if (!faltam.length) return;
    const tags = await this.o.armazemTags.listar(this.empresaId);
    for (const f of faltam) {
      if (!tags.some((t) => t.funilId === f.id && ehEntrada(t))) {
        try {
          await this.o.armazemTags.criar({ id: randomUUID(), empresaId: this.empresaId, nome: NOME_ENTRADA, cor: COR_ENTRADA, ordem: -1, criadaPor: 'sistema', criadaEm: this.agora(), funilId: f.id, chaveSistema: ETAPA_ENTRADA });
        } catch (e) {
          // Outra etapa já tem esse nome, ou outro processo criou ao mesmo tempo: fica como está.
          if (!(e instanceof ErroTag && e.statusCode === 409)) throw e;
        }
      }
      this.comEntrada.add(f.id);
    }
  }

  /**
   * etapa-entrada: a loja (equipe ou IA) respondeu. Nos funis criados pela empresa, quem está na "Entrada de leads"
   * vai para a etapa seguinte. (No funil do sistema quem cuida é o motor: conversa.etapa sai de 'entrada'.)
   * Chamado sob a trava da conversa.
   */
  async lojaRespondeu(c: Conversa, por: string): Promise<number> {
    if (c.empresaId !== this.empresaId) return 0;
    const marcas = await this.o.armazemTags.etapasDaConversa(c.id);
    if (!marcas.length) return 0;
    const todas = await this.o.armazemTags.listar(this.empresaId);
    let n = 0;
    for (const m of marcas) {
      const atual = todas.find((t) => t.id === m.tagId);
      if (!atual || !ehEntrada(atual)) continue;
      const funil = await this.o.armazem.buscar(m.funilId);
      if (!funil || funil.sistema) continue;
      const proxima = ordenarEtapas(todas.filter((t) => t.funilId === funil.id)).find((t) => !ehEntrada(t));
      if (!proxima) continue;
      if ((await this.moverSobTrava(c, funil.id, proxima.id, { nome: por, id: null }, true)).mudou) n++;
    }
    return n;
  }

  /** Põe toda conversa no funil do sistema, na etapa em que ela está (conversa.etapa manda). Rode ao subir. */
  async sincronizarSistema(): Promise<number> {
    const f = await this.garantirSistema();
    return this.o.armazem.sincronizarSistema(this.empresaId, f.id, this.agora());
  }

  /**
   * Gancho: o motor/IA mudou conversa.etapa. A tag do funil do sistema acompanha (sem mexer em conversa.etapa).
   * funil-atendimento: `extra.unidade` = unidade do agendamento ("Agendado <unidade>"); com de = para, só troca de
   * "Agendado" (remarcou em outra unidade).
   */
  async etapaDoSistemaMudou(c: Conversa, de: Etapa, para: Etapa, por: 'IA' | 'Sintonia', extra?: { unidade?: string }): Promise<void> {
    if (c.empresaId !== this.empresaId) return;
    const alvo = await this.tagDoSistema(para, extra?.unidade ?? c.unidade);
    if (!alvo) return;
    const { funil, tag } = alvo;
    const r = await this.o.armazemTags.marcarEtapa(c.id, tag.id, funil.id, por, this.agora());
    if (!r.mudou) return;
    await this.registrarMovimento({ conversa: c, funil, de: r.de ?? (await this.tagDoSistema(de, c.unidade))?.tag.id ?? null, para: tag.id, por: { nome: por, id: null }, automatico: true });
  }

  /** Garante que a conversa está no funil do sistema (conversa criada por fora do motor). Sem evento. */
  async garantirNoSistema(c: Conversa): Promise<void> {
    if (c.empresaId !== this.empresaId) return;
    const alvo = await this.tagDoSistema(c.etapa, c.unidade);
    if (!alvo) return;
    const { funil } = alvo;
    const tagId = alvo.tag.id;
    const atual = (await this.o.armazemTags.etapasDaConversa(c.id)).find((m) => m.funilId === funil.id);
    // funil-atendimento: já numa etapa da mesma chave (ex.: o "Agendado" de outra unidade) está certo.
    if (atual && (atual.tagId === tagId || this.sistemaCache!.tags.find((t) => t.id === atual.tagId)?.chaveSistema === alvo.tag.chaveSistema)) return;
    const r = await this.o.armazemTags.marcarEtapa(c.id, tagId, funil.id, 'sincronia', this.agora());
    // etapa-entrada: lead novo chegando na "Entrada de leads" dispara as automações dela ("entrou na etapa").
    if (r.mudou && !atual && etapaDoFunil(c.etapa) === ETAPA_ENTRADA) {
      await this.registrarMovimento({ conversa: c, funil, de: null, para: tagId, por: { nome: 'Sintonia', id: null }, automatico: true });
    }
  }

  // ---------- funis e etapas ----------

  async listar(): Promise<Funil[]> {
    await this.garantirSistema();
    const funis = await this.o.armazem.listar(this.empresaId);
    await this.garantirEntradas(funis);
    return funis.sort(
      (a, b) => Number(b.sistema) - Number(a.sistema) || a.ordem - b.ordem || a.nome.localeCompare(b.nome, 'pt-BR'),
    );
  }

  async exigir(id: string): Promise<Funil> {
    const f = await this.o.armazem.buscar(id);
    if (!f || f.empresaId !== this.empresaId) throw new ErroFunil('Funil não encontrado.', 404);
    return f;
  }

  async etapas(funilId: string): Promise<EtapaFunil[]> {
    return ordenarEtapas((await this.o.armazemTags.listar(this.empresaId)).filter((t): t is EtapaFunil => t.funilId === funilId && !etapaEscondida(t)));
  }

  async exigirEtapa(funilId: string, etapaId: string): Promise<EtapaFunil> {
    const t = await this.o.armazemTags.buscar(etapaId);
    if (!t || t.empresaId !== this.empresaId || t.funilId !== funilId) throw new ErroFunil('Etapa não encontrada neste funil.', 404);
    return t as EtapaFunil;
  }

  /** pos-venda: em que etapa (tag) do funil a conversa está, ou null se está fora dele. */
  async etapaNoFunil(conversaId: string, funilId: string): Promise<string | null> {
    return (await this.o.armazemTags.etapasDaConversa(conversaId)).find((m) => m.funilId === funilId)?.tagId ?? null;
  }

  /** Funis com as etapas e quantas conversas visíveis há em cada uma. */
  async listarComEtapas(escopo: EscopoVisao) {
    const [funis, todas] = await Promise.all([this.listar(), this.o.armazemTags.listar(this.empresaId)]);
    return Promise.all(
      funis.map(async (f) => {
        const n = await this.o.armazem.contar(f.id, escopo);
        const etapas = ordenarEtapas(todas.filter((t) => t.funilId === f.id && !etapaEscondida(t))).map((t) => ({ ...t, conversas: n.get(t.id) ?? 0 }));
        return { ...f, etapas, conversas: etapas.reduce((s, e) => s + e.conversas, 0) };
      }),
    );
  }

  async criar(dados: { nome: string; etapas?: Array<{ nome: string; cor?: string }> }, por: string): Promise<Funil> {
    const nome = validarNomeFunil(dados.nome);
    const lista = await this.listar();
    if (lista.length >= LIMITE_FUNIS) throw new ErroFunil(`Limite de ${LIMITE_FUNIS} funis.`, 400);
    if ((dados.etapas?.length ?? 0) > LIMITE_ETAPAS) throw new ErroFunil(`Um funil pode ter até ${LIMITE_ETAPAS} etapas.`, 400);
    // Valida tudo antes de gravar qualquer coisa. etapa-entrada: a "Entrada de leads" já vem sozinha (não repete).
    const etapas = (dados.etapas ?? [])
      .map((e) => ({ nome: validarNome(e.nome), cor: e.cor ? validarCor(e.cor) : undefined }))
      .filter((e) => e.nome.toLowerCase() !== NOME_ENTRADA.toLowerCase());
    const nomes = new Set<string>();
    for (const e of etapas) {
      if (nomes.has(e.nome.toLowerCase())) throw new ErroFunil(`Etapa "${e.nome}" repetida.`, 400);
      nomes.add(e.nome.toLowerCase());
    }
    const f: Funil = {
      id: randomUUID(),
      empresaId: this.empresaId,
      nome,
      ordem: lista.reduce((m, x) => Math.max(m, x.ordem), 0) + 1,
      sistema: false,
      criadaPor: por,
      criadaEm: this.agora(),
      acaoPrincipal: null,
    };
    await this.o.armazem.criar(f);
    await this.garantirEntradas([f]);
    for (const e of etapas) await this.criarEtapa(f.id, e, por);
    return f;
  }

  async alterar(id: string, campos: { nome?: string; ordem?: number; acaoPrincipal?: AcaoPrincipal | null }): Promise<Funil> {
    await this.exigir(id);
    if (campos.acaoPrincipal != null && !ACOES_PRINCIPAIS.includes(campos.acaoPrincipal)) throw new ErroFunil('Ação do botão inválida.', 400);
    await this.o.armazem.atualizar(id, {
      nome: campos.nome !== undefined ? validarNomeFunil(campos.nome) : undefined,
      ordem: campos.ordem,
      acaoPrincipal: campos.acaoPrincipal,
    });
    if (this.sistemaCache?.funil.id === id) this.sistemaCache = undefined;
    return this.exigir(id);
  }

  /** Apaga o funil, as etapas, as marcações e as automações dele. O do sistema não. */
  async apagar(id: string): Promise<void> {
    const f = await this.exigir(id);
    if (f.sistema) throw new ErroFunil('O funil do sistema não pode ser apagado.', 409);
    await this.o.armazem.apagar(id);
    for (const fn of this.aoApagarFunil) await fn(id);
  }

  async criarEtapa(funilId: string, dados: { nome: string; cor?: string }, por: string): Promise<EtapaFunil> {
    await this.exigir(funilId);
    const etapas = (await this.etapas(funilId)).filter((e) => !ehEntrada(e));
    if (etapas.length >= LIMITE_ETAPAS) throw new ErroFunil(`Um funil pode ter até ${LIMITE_ETAPAS} etapas.`, 400);
    const t: EtapaFunil = {
      id: randomUUID(),
      empresaId: this.empresaId,
      nome: validarNome(dados.nome),
      cor: dados.cor ? validarCor(dados.cor) : CORES_TAGS[etapas.length % CORES_TAGS.length]!,
      ordem: etapas.reduce((m, x) => Math.max(m, x.ordem), -1) + 1,
      criadaPor: por,
      criadaEm: this.agora(),
      funilId,
      chaveSistema: null,
    };
    await this.o.armazemTags.criar(t);
    return t;
  }

  /** Renomear e recolorir (vale também para as etapas do sistema; a "Entrada de leads" é fixa). */
  async alterarEtapa(funilId: string, etapaId: string, campos: { nome?: string; cor?: string }): Promise<EtapaFunil> {
    const atual = await this.exigirEtapa(funilId, etapaId);
    if (ehEntrada(atual)) {
      const mudaNome = campos.nome !== undefined && campos.nome.replace(/\s+/g, ' ').trim() !== atual.nome;
      const mudaCor = campos.cor !== undefined && campos.cor.toLowerCase() !== atual.cor.toLowerCase();
      if (mudaNome || mudaCor) throw new ErroFunil('A "Entrada de leads" é uma etapa fixa: o nome e a cor não mudam.', 409);
      return atual;
    }
    await this.o.armazemTags.atualizar(etapaId, {
      nome: campos.nome !== undefined ? validarNome(campos.nome) : undefined,
      cor: campos.cor !== undefined ? validarCor(campos.cor) : undefined,
    });
    return this.exigirEtapa(funilId, etapaId);
  }

  async reordenarEtapas(funilId: string, ids: string[]): Promise<EtapaFunil[]> {
    await this.exigir(funilId);
    const lista = await this.etapas(funilId);
    const conhecidas = new Set(lista.map((t) => t.id));
    if (ids.some((x) => !conhecidas.has(x))) throw new ErroFunil('Etapa não encontrada neste funil.', 404);
    // etapa-entrada: a "Entrada de leads" fica sempre em primeiro, digam o que disserem.
    const entrada = lista.filter(ehEntrada).map((t) => t.id);
    const final = [...entrada, ...[...new Set(ids), ...lista.map((t) => t.id).filter((x) => !ids.includes(x))].filter((x) => !entrada.includes(x))];
    for (const [i, id] of final.entries()) {
      if (lista.find((t) => t.id === id)!.ordem !== i) await this.o.armazemTags.atualizar(id, { ordem: i });
    }
    return this.etapas(funilId);
  }

  /**
   * Apaga a etapa. Com conversas nela, é preciso dizer para qual etapa do mesmo funil elas vão (`moverPara`).
   * Etapas do sistema não podem ser apagadas. Devolve quantas conversas foram movidas.
   */
  async apagarEtapa(funilId: string, etapaId: string, moverPara: string | undefined, por: string): Promise<number> {
    const etapa = await this.exigirEtapa(funilId, etapaId);
    if (ehEntrada(etapa)) throw new ErroFunil('A "Entrada de leads" é uma etapa fixa: não pode ser apagada.', 409);
    if (etapa.chaveSistema) throw new ErroFunil('As etapas do funil do sistema podem ser renomeadas, mas não apagadas.', 409);
    const nelas = (await this.o.armazemTags.etapasDoFunil(funilId)).filter((m) => m.tagId === etapaId).length;
    let movidas = 0;
    if (nelas > 0) {
      if (!moverPara) {
        throw Object.assign(new ErroFunil(`Há ${nelas} conversa(s) nesta etapa. Escolha para qual etapa movê-las.`, 409), { codigo: 'etapa_com_conversas', conversas: nelas });
      }
      if (moverPara === etapaId) throw new ErroFunil('Escolha outra etapa para mover as conversas.', 400);
      await this.exigirEtapa(funilId, moverPara);
      movidas = await this.o.armazemTags.moverTodas(etapaId, moverPara, por, this.agora());
    }
    await this.o.armazemTags.apagar(etapaId);
    return movidas;
  }

  // ---------- cartões ----------

  /** Em que etapa de cada funil a conversa está. */
  async daConversa(c: Conversa) {
    const [funis, tags, marcas] = await Promise.all([this.listar(), this.o.armazemTags.listar(this.empresaId), this.o.armazemTags.etapasDaConversa(c.id)]);
    return funis.map((f) => {
      const m = marcas.find((x) => x.funilId === f.id);
      const t = m ? tags.find((x) => x.id === m.tagId) : undefined;
      return {
        funilId: f.id,
        funilNome: f.nome,
        sistema: f.sistema,
        etapa: t ? { id: t.id, nome: t.nome, cor: t.cor, chaveSistema: t.chaveSistema } : null,
        desde: m?.desde ?? null,
      };
    });
  }

  /**
   * Resolve o filtro completo do painel para o funil: "Meus leads" vira o responsável, "Ganhos" e "Perdidos"
   * viram etapas (Compareceu/Perdida no funil do sistema; a última etapa e as etapas "Perdid…" nos outros).
   */
  async resolverFiltro(funilId: string, f: FiltroLeads, usuarioId?: string): Promise<{ filtro: FiltroResolvido; avisos: string[] }> {
    const funil = await this.exigir(funilId);
    const etapas = await this.etapas(funilId);
    const avisos: string[] = [];
    let etapasOk: string[] | null = f.etapas.length ? f.etapas.filter((id) => etapas.some((e) => e.id === id)) : null;
    if (f.situacao) {
      const perdida = (e: EtapaFunil) => ehEtapaDePerda(funil, e);
      const naoPerdidas = etapas.filter((e) => !perdida(e) && !ehEntrada(e));
      const ganho = funil.sistema ? etapas.filter((e) => e.chaveSistema === 'compareceu') : naoPerdidas.length > 1 ? [naoPerdidas.at(-1)!] : [];
      const daSituacao = (f.situacao === 'ganhos' ? ganho : etapas.filter(perdida)).map((e) => e.id);
      etapasOk = etapasOk ? etapasOk.filter((id) => daSituacao.includes(id)) : daSituacao;
    }
    const donas = [...f.donas];
    if (f.meus) {
      if (usuarioId) donas.splice(0, donas.length, ...(donas.length ? donas.filter((d) => d === usuarioId) : [usuarioId]));
      if (!donas.length) donas.push('00000000-0000-0000-0000-000000000000'); // "meus" + outra pessoa: ninguém
    }
    let comProdutos: string[] | null = null;
    if (f.produtos.length || f.categorias.length) {
      if (this.o.conversasComProdutos) comProdutos = await this.o.conversasComProdutos({ produtos: f.produtos, categorias: f.categorias });
      else avisos.push('produtos');
    }
    let comTelefones: string[] | null = null;
    if (f.empresas.length) {
      if (this.o.telefonesDasEmpresas) comTelefones = await this.o.telefonesDasEmpresas(f.empresas);
      else avisos.push('empresas');
    }
    return { filtro: { ...f, donas, etapasOk, usuarioId, comProdutos, comTelefones }, avisos };
  }

  /** Ids dos leads do quadro que passam no filtro (para a transmissão e as ações em massa). */
  async idsDoQuadro(funilId: string, filtro: Omit<FiltroQuadro, 'offset' | 'limite' | 'apos'>, max = 5000): Promise<string[]> {
    await this.exigir(funilId);
    return this.o.armazem.ids(funilId, filtro, max);
  }

  /** Lixeira do pipeline: esconde (recuperável). Só conversas da empresa entram. */
  async excluir(funilId: string, conversaIds: string[], por: string): Promise<number> {
    await this.exigir(funilId);
    return this.o.armazem.excluir(this.empresaId, funilId, conversaIds, por, this.agora());
  }
  async recuperar(funilId: string, conversaIds: string[]): Promise<number> {
    await this.exigir(funilId);
    return this.o.armazem.recuperar(funilId, conversaIds);
  }

  /** Quadro do funil: colunas (etapas) com uma página de cartões cada. */
  async quadro(funilId: string, filtro: FiltroQuadro) {
    const funil = await this.exigir(funilId);
    const etapas = (await this.etapas(funilId)).filter((e) => !filtro.etapaId || e.id === filtro.etapaId);
    const { totais, paradas, valores, linhas } = await this.o.armazem.quadro(funilId, filtro);
    const tags = await this.o.tags.dasConversas(linhas.map((l) => l.conversaId));
    const comHorario = linhas.filter((l) => l.etapa === 'agendada' || l.etapa === 'confirmacao').map((l) => l.conversaId);
    const horarios = comHorario.length && this.o.horarios ? await this.o.horarios(comHorario).catch(() => new Map()) : new Map<string, { inicio: Date; unidade: string | null }>();
    return {
      funil,
      colunas: etapas.map((e) => {
        const cartoes = linhas
          .filter((l) => l.tagId === e.id)
          .map(({ tagId: _t, ...l }): Cartao => {
            const h = horarios.get(l.conversaId);
            return { ...l, tags: (tags.get(l.conversaId) ?? []).filter((t) => !t.funilId), ...(h ? { horario: h } : {}) };
          });
        const total = totais.get(e.id) ?? 0;
        const ultimo = cartoes.at(-1);
        return {
          etapa: { id: e.id, nome: e.nome, cor: e.cor, ordem: e.ordem, chaveSistema: e.chaveSistema },
          total,
          /** Na etapa há mais de 3 dias (contado no servidor, com os filtros). */
          paradas: paradas.get(e.id) ?? 0,
          /** relatorios-banco: soma do valor do negócio de todos os cartões da coluna que passam no filtro (R$). */
          valor: Math.round((valores.get(e.id) ?? 0) * 100) / 100,
          cartoes,
          offset: filtro.offset,
          mais: filtro.apos ? cartoes.length === filtro.limite : filtro.offset + cartoes.length < total,
          /** Cursor para o "carregar mais" desta coluna. */
          proximo: ultimo ? `${new Date(ultimo.atualizadaEm).toISOString()}|${ultimo.conversaId}` : null,
        };
      }),
    };
  }

  /** Busca no quadro do funil (nome ou telefone), para a lista que aparece debaixo do campo. */
  async buscar(funilId: string, termo: string, escopo: EscopoVisao, limite = 20): Promise<AchadoQuadro[]> {
    await this.exigir(funilId);
    if (termo.trim().length < 2) return [];
    return this.o.armazem.buscarCartoes(funilId, termo, escopo, limite);
  }
  async definirValor(c: Conversa, valor: number | null, por: string): Promise<number | null> {
    if (valor !== null && (!Number.isFinite(valor) || valor < 0 || valor > 10_000_000)) throw new ErroFunil('Valor inválido.', 400);
    await this.o.armazem.definirValor(c.id, valor === null ? null : Math.round(valor * 100) / 100, por);
    return this.o.armazem.valor(c.id);
  }
  valor(c: Conversa): Promise<number | null> {
    return this.o.armazem.valor(c.id);
  }

  /**
   * Move a conversa para a etapa (ou tira do funil, com etapaId null), já sob a trava da conversa.
   * No funil do sistema, conversa.etapa acompanha (quem chama grava a conversa). Devolve se mudou.
   */
  async moverSobTrava(c: Conversa, funilId: string, etapaId: string | null, por: QuemMove, automatico: boolean, motivo?: string, silencio?: MoverEmSilencio): Promise<{ mudou: boolean; de: string | null }> {
    const funil = await this.exigir(funilId);
    const agora = this.agora();
    if (etapaId === null) {
      if (funil.sistema) throw new ErroFunil('Toda conversa fica no funil do sistema: escolha uma etapa.', 400);
      const de = await this.o.armazemTags.tirarDoFunil(c.id, funilId);
      if (!de) return { mudou: false, de: null };
      await this.registrarMovimento({ conversa: c, funil, de, para: null, por, automatico });
      return { mudou: true, de };
    }
    const etapa = await this.exigirEtapa(funilId, etapaId);
    const r = await this.o.armazemTags.marcarEtapa(c.id, etapa.id, funilId, por.nome, agora);
    if (funil.sistema && etapa.chaveSistema && c.etapa !== etapa.chaveSistema) {
      // Escolha manual (pessoa ou automação): a etapa fixa acompanha, e o motor segue as regras de sempre.
      const de = c.etapa;
      c.etapa = etapa.chaveSistema as Etapa;
      await this.o.repo.registrarEvento({
        // reorganizar-funil: em silêncio, um evento que nenhum gatilho lê ("X dias depois de comparecer", CAPI, relatórios do dia).
        tipo: silencio ? 'etapa_reorganizada' : 'etapa_mudou',
        conversaId: c.id,
        unidade: c.unidade,
        em: agora,
        dados: { de, para: c.etapa, motivo: motivo ?? (automatico ? 'automacao' : 'manual'), por: por.nome, porId: por.id ?? null, ...(silencio ? { ...silencio.dados, unidade: etapa.unidade ?? null } : {}) },
      });
      if (c.etapa === 'agendada' || c.etapa === 'confirmacao' || c.etapa === 'compareceu' || c.etapa === 'perdida') await this.o.repo.cancelarTarefas(c.id, [...FOLLOWUPS]);
    }
    if (!r.mudou) return { mudou: false, de: r.de };
    if (silencio) {
      await silencio.aoMarcar?.(etapa.id, agora);
      await this.registrarMovimento({ conversa: c, funil, de: r.de, para: etapa.id, por, automatico, silencioso: true, ...(silencio.perda ? { perda: silencio.perda } : {}) });
      return { mudou: true, de: r.de };
    }
    await this.registrarMovimento({ conversa: c, funil, de: r.de, para: etapa.id, por, automatico });
    return { mudou: true, de: r.de };
  }

  /**
   * funil-atendimento: regra automática (src/funis/regras-funil.ts) põe a conversa numa etapa do funil do sistema,
   * já sob a trava. conversa.etapa acompanha; quem chama grava a conversa. Devolve se mudou.
   */
  async moverNoSistema(c: Conversa, etapa: Etapa, o: { motivo: string; por?: string; unidade?: string; silencio?: MoverEmSilencio }): Promise<boolean> {
    const alvo = await this.tagDoSistema(etapa, o.unidade ?? c.unidade);
    if (!alvo) return false;
    const antes = c.etapa;
    const r = await this.moverSobTrava(c, alvo.funil.id, alvo.tag.id, { nome: o.por ?? 'Sintonia', id: null }, true, o.motivo, o.silencio);
    return r.mudou || c.etapa !== antes;
  }

  /**
   * varios-negocios: o negócio principal da conversa mudou (a equipe escolheu outro, ou o principal fechou e outro
   * aberto assumiu). O cartão da conversa vai para a etapa do novo principal SEM avisar ninguém: nada dispara e nada
   * que esperava a saída da etapa para (o negócio que estava ali continua ali). No funil do sistema conversa.etapa
   * acompanha; o histórico fica num evento "negocio" (nenhum gatilho lê). Já sob a trava; quem chama grava a conversa.
   */
  async marcarSemAviso(c: Conversa, funilId: string, etapaId: string, por: QuemMove, dados: Record<string, unknown> = {}): Promise<boolean> {
    const funil = await this.exigir(funilId);
    const etapa = await this.exigirEtapa(funilId, etapaId);
    const agora = this.agora();
    const r = await this.o.armazemTags.marcarEtapa(c.id, etapa.id, funilId, por.nome, agora);
    const de = c.etapa;
    if (funil.sistema && etapa.chaveSistema && c.etapa !== etapa.chaveSistema) c.etapa = etapa.chaveSistema as Etapa;
    if (r.mudou || de !== c.etapa) {
      await this.o.repo.registrarEvento({
        tipo: 'negocio',
        conversaId: c.id,
        unidade: c.unidade,
        em: agora,
        dados: { acao: 'principal', funilId, de: r.de, para: etapa.id, etapaDe: de, etapaPara: c.etapa, por: por.nome, porId: por.id ?? null, ...dados },
      });
    }
    return r.mudou || de !== c.etapa;
  }

  /** Move pela tela (pega a trava da conversa). */
  async mover(conversaId: string, funilId: string, etapaId: string | null, por: QuemMove): Promise<{ mudou: boolean }> {
    const r = await this.o.comConversa(conversaId, async (c) => {
      const etapaAntes = c.etapa;
      const m = await this.moverSobTrava(c, funilId, etapaId, por, false);
      if (m.mudou || c.etapa !== etapaAntes) {
        c.atualizadaEm = this.agora();
        await this.o.repo.salvarConversa(c);
      }
      return m;
    });
    if (!r) throw new ErroFunil('Conversa não encontrada.', 404);
    return { mudou: r.mudou };
  }

  // DelegadoEtapas: POST/DELETE /api/conversas/:id/tags com uma tag que é etapa.
  async marcarEtapa(c: Conversa, tag: Tag, por: string): Promise<boolean> {
    return (await this.mover(c.id, tag.funilId!, tag.id, { nome: por })).mudou;
  }
  async desmarcarEtapa(c: Conversa, tag: Tag, por: string): Promise<boolean> {
    const atual = (await this.o.armazemTags.etapasDaConversa(c.id)).find((m) => m.funilId === tag.funilId);
    if (atual?.tagId !== tag.id) return false;
    return (await this.mover(c.id, tag.funilId!, null, { nome: por })).mudou;
  }

  private async registrarMovimento(m: MovimentoEtapa): Promise<void> {
    if (m.silencioso) {
      // reorganizar-funil: sem "etapa_movida" (webhooks, CAPI e transmissões leem esse evento) e só os inscritos em silêncio.
      for (const o of this.observadores) {
        if (o.tambemEmSilencio) await o.fn(m).catch((e) => this.log('Falha ao avisar movimento de etapa', String(e)));
      }
      return;
    }
    await this.o.repo.registrarEvento({
      tipo: 'etapa_movida',
      conversaId: m.conversa.id,
      unidade: m.conversa.unidade,
      em: this.agora(),
      dados: { funilId: m.funil.id, de: m.de, para: m.para, por: m.por.nome, porId: m.por.id ?? null, automatico: m.automatico },
    });
    for (const { fn } of this.observadores) {
      try {
        await fn(m);
      } catch (e) {
        this.log('Falha ao avisar movimento de etapa', String(e));
      }
    }
  }
}
