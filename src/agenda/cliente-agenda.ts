import type pg from 'pg';
import type { Conversa, UnidadeId } from '../domain.js';
import { normalizarTelefoneBR } from '../leads/telefone-br.js';
import { MIN } from '../util/tempo.js';
import { agendaDaUnidade } from './agendar.js';
import { ErroLimiteAgenda } from './fila-http.js';
import { ErroAgenda, ErroIntegracaoPendente, NOMES_SISTEMA, type AgendaBasica, type ClienteAgenda, type FonteAgenda, type TipoSistemaAgenda } from './sistema.js';

/**
 * agendar-cliente (dono 01/12): "Quando clico para agendar, no 'Para quem é?' aparece o nome, mas não consigo buscar a
 * cliente pelo número e ele não busca sozinho. Tem que ter um fluxo que, quando a gente vai agendar, busque se é essa
 * cliente ou não — pelo número e pelo nome — e já mostre se é ela, para não agendar duplicado ou no cadastro de outra
 * pessoa. Se for cliente nova, já fala 'Cliente nova, não encontrei cadastro', e aí sim inicia o cadastro dela."
 *
 * Contrato genérico (qualquer sistema de agenda da unidade: Trinks, Avec, AppBarber):
 * 1. Base local PRIMEIRO (sem gastar cota): o vínculo desta conversa, os clientes do Trinks importados
 *    (trinks_clientes + nome + visitas), os clientes que a Sintonia já viu/cadastrou (agenda_clientes_vistos) e o
 *    cadastro que esta conversa já usou (conversas.trinks_cliente_id).
 * 2. Só se a base não achou pelo telefone (ou pelo nome, quando é busca por nome): consulta o sistema, se o disjuntor
 *    deixar. O que o sistema devolve fica guardado na base (a próxima busca não gasta cota). "Não achou" fica
 *    guardado 10 minutos em memória.
 * 3. Sem poder consultar (limite de consultas, sistema fora, integração pendente): diz claramente
 *    "Não deu para conferir no Trinks agora (...). Confira antes de criar cadastro novo."
 * 4. Escolha automática só com telefone exato (um cadastro só, ou o único que também bate o nome). Nome igual com
 *    telefone diferente nunca é escolhido sozinho: só sugerido.
 */

// ---------------------------------------------------------------- tipos

export type MotivoCandidata = 'vinculo' | 'ja_agendou' | 'mesmo_telefone' | 'nome_igual' | 'nome_parecido';

/** Cliente como a base local guarda. */
export interface ClienteLocal {
  id: number;
  nome: string | null;
  /** 55 + DDD + número, só dígitos. */
  telefone: string | null;
  visitas?: number;
  ultimaVisita?: string | null;
}

export interface Vinculo {
  clienteId: number;
  nome: string | null;
}

/** Base local de clientes do sistema de agenda (Postgres em produção; memória nos testes). */
export interface BaseClientesAgenda {
  porTelefone(empresaId: string, unidade: string, sistema: TipoSistemaAgenda, variantes: string[]): Promise<ClienteLocal[]>;
  /** Por trecho do nome (sem acento, minúsculas): `palavra` é a palavra mais longa da busca. */
  porNome(empresaId: string, unidade: string, sistema: TipoSistemaAgenda, palavra: string, limite: number): Promise<ClienteLocal[]>;
  porId(empresaId: string, unidade: string, sistema: TipoSistemaAgenda, id: number): Promise<ClienteLocal | null>;
  /** Guarda (ou atualiza) uma cliente que o sistema devolveu ou que acabou de ser cadastrada. */
  lembrar(empresaId: string, unidade: string, sistema: TipoSistemaAgenda, c: { id: number; nome?: string | null; telefone?: string | null }): Promise<void>;
  vinculo(empresaId: string, conversaId: string, unidade: string, sistema: TipoSistemaAgenda): Promise<Vinculo | null>;
  vincular(empresaId: string, conversaId: string, unidade: string, sistema: TipoSistemaAgenda, v: Vinculo & { por?: string }): Promise<void>;
}

export interface Candidata {
  id: number;
  nome: string | null;
  /** Telefone com o meio escondido: "(71) 9••••-4471". */
  telefone: string | null;
  motivos: MotivoCandidata[];
  /** Telefone exato, vínculo ou cadastro já usado nesta conversa. */
  forte: boolean;
  visitas: number | null;
  ultimaVisita: string | null;
  /** De onde veio: a base local ou uma consulta ao sistema agora. */
  de: 'base' | 'sistema';
}

export type SituacaoBusca = 'encontrada' | 'varias' | 'nova' | 'nao_conferida' | 'vazia';

export interface ResultadoBusca {
  sistema: TipoSistemaAgenda;
  sistemaNome: string;
  situacao: SituacaoBusca;
  /** O cadastro que já vem escolhido ("É ela"). Só com telefone exato ou vínculo. */
  escolhidaId: number | null;
  candidatas: Candidata[];
  /** O sistema foi consultado (ou nem precisou: a base achou pelo telefone). */
  conferido: boolean;
  /** Frase pronta quando não deu para conferir no sistema. */
  aviso: string | null;
  /** O que foi procurado (telefone normalizado e nome). */
  busca: { telefone: string | null; nome: string | null };
}

export interface PedidoBusca {
  empresaId: string;
  unidade: UnidadeId;
  conversa: Pick<Conversa, 'id' | 'telefone' | 'nome' | 'unidade' | 'trinksClienteId'>;
  /** Busca manual (telefone ou nome). Sem: busca pelo telefone e nome da conversa. */
  termo?: string;
  /** Para outra pessoa: não usa o telefone, o nome nem o vínculo da conversa. */
  outra?: boolean;
  /** Pode consultar o sistema de agenda (padrão: sim). false = só a base local (enquanto digita). */
  api?: boolean;
}

// ---------------------------------------------------------------- regras puras

const semAcento = (s: string | null | undefined) =>
  String(s ?? '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
const palavras = (s: string | null | undefined) => semAcento(s).split(' ').filter((p) => p.length >= 2);

/**
 * O mesmo telefone em todos os formatos guardados: 55 + DDD + número, com e sem o 9º dígito.
 * Aceita com ou sem 55, com ou sem o 9, com máscara; sem DDD, usa o DDD da conversa.
 * Vazio = não é telefone.
 */
export function variantesTelefone(bruto: string | null | undefined, dddPadrao?: string): string[] {
  const n = normalizarTelefoneBR(bruto, dddPadrao ? { dddPadrao } : {});
  if (!n.ok) return [];
  const t = n.telefone;
  if (n.tipo === 'celular' && t.length === 13) return [t, t.slice(0, 4) + t.slice(5)];
  return [t];
}

/** DDD de um telefone 55+DDD+número (para completar o que a atendente digita sem DDD). */
export const dddDe = (telefone: string | null | undefined): string | undefined => {
  const d = String(telefone ?? '').replace(/\D/g, '');
  return d.startsWith('55') && d.length >= 12 ? d.slice(2, 4) : undefined;
};

/** O que foi digitado: telefone (8+ dígitos e quase só números) ou nome (3+ letras). null = curto demais. */
export function lerTermo(termo: string, dddPadrao?: string): { telefone: string } | { nome: string } | null {
  const t = termo.trim();
  const digitos = t.replace(/\D/g, '');
  if (digitos.length >= 8 && digitos.length >= t.replace(/[\s().+-]/g, '').length - 1) {
    const v = variantesTelefone(t, dddPadrao);
    return v[0] ? { telefone: v[0] } : null;
  }
  if (semAcento(t).replace(/\s/g, '').length >= 3) return { nome: t.replace(/\s+/g, ' ').slice(0, 120) };
  return null;
}

/**
 * Nome do cadastro × nome procurado:
 * - 'igual': todas as palavras procuradas (pelo menos 2) estão no cadastro;
 * - 'parecido': cada palavra procurada começa alguma palavra do cadastro (ou o primeiro nome bate);
 * - null: não tem nada a ver.
 */
export function compararNome(cadastro: string | null | undefined, procurado: string | null | undefined): 'igual' | 'parecido' | null {
  const c = palavras(cadastro);
  const p = palavras(procurado);
  if (!c.length || !p.length) return null;
  const cs = new Set(c);
  if (p.length >= 2 && p.every((x) => cs.has(x))) return 'igual';
  if (p.every((x) => c.some((w) => w.startsWith(x)))) return 'parecido';
  if (p.length >= 2 && c[0] === p[0] && p[0]!.length >= 3) return 'parecido';
  return null;
}

/** "(71) 9••••-4471": DDD e o fim, o meio escondido. */
export function mascararTelefone(t: string | null | undefined): string | null {
  const d = String(t ?? '').replace(/\D/g, '');
  const n = d.startsWith('55') && d.length >= 12 ? d.slice(2) : d;
  if (n.length !== 10 && n.length !== 11) return null;
  const ddd = n.slice(0, 2);
  const local = n.slice(2);
  return `(${ddd}) ${local.length === 9 ? local[0] : ''}••••-${local.slice(-4)}`;
}

/** Telefone do sistema de agenda (lista de telefones do Trinks) normalizado. */
export function telefoneDaClienteAgenda(c: ClienteAgenda): string | null {
  for (const t of c.telefones ?? []) {
    const v = variantesTelefone(`${t.ddi ?? ''}${t.ddd ?? ''}${t.telefone ?? ''}`);
    if (v[0]) return v[0];
  }
  return null;
}

// ---------------------------------------------------------------- avisos

const artigo = (nome: string) => (nome === 'Avec' ? 'na' : 'no');

export function avisoSemConferir(sistemaNome: string, e: unknown): string {
  const no = `${artigo(sistemaNome)} ${sistemaNome}`;
  if (e instanceof ErroIntegracaoPendente) return `A busca de clientes ${no} ainda não está ligada. Confira ${no} antes de criar cadastro novo.`;
  if (e instanceof ErroLimiteAgenda || (e instanceof ErroAgenda && e.status === 429) || e === 'limite')
    return `Não deu para conferir ${no} agora (limite de consultas). Confira antes de criar cadastro novo.`;
  return `Não deu para conferir ${no} agora (não respondeu). Confira antes de criar cadastro novo.`;
}

/** O sistema está com o disjuntor ligado (limite de consultas)? Sem o disjuntor (testes, adaptadores simples): não. */
const noLimite = (s: AgendaBasica): boolean => Boolean((s as Partial<{ limitado(): boolean }>).limitado?.());

// ---------------------------------------------------------------- busca

const naoAchou = new Map<string, number>();
const TTL_NAO_ACHOU = 10 * MIN;
/** Esquece as consultas "não achou" guardadas (testes, ou depois de cadastrar). */
export function esquecerNaoAchou(): void {
  naoAchou.clear();
}
function jaSemResultado(k: string, agora: number): boolean {
  const t = naoAchou.get(k);
  if (t && t > agora) return true;
  if (t) naoAchou.delete(k);
  return false;
}

export interface DepsBusca {
  fonte: FonteAgenda;
  base: BaseClientesAgenda;
  agora?: () => number;
}

/**
 * Procura a cliente do agendamento (base local primeiro; o sistema de agenda só se precisar e se puder).
 */
export async function buscarClienteAgenda(deps: DepsBusca, p: PedidoBusca): Promise<ResultadoBusca> {
  const { sistema, tipo, local } = agendaDaUnidade(deps.fonte, p.unidade);
  const sistemaNome = NOMES_SISTEMA[tipo];
  const agora = deps.agora?.() ?? Date.now();
  const ddd = dddDe(p.conversa.telefone);
  const usarApi = p.api !== false;

  // O que procurar.
  let telefone: string | null = null;
  let nome: string | null = null;
  if (p.termo?.trim()) {
    const t = lerTermo(p.termo, ddd);
    if (t && 'telefone' in t) telefone = t.telefone;
    else if (t) nome = t.nome;
  } else if (!p.outra) {
    telefone = variantesTelefone(p.conversa.telefone)[0] ?? null;
    nome = p.conversa.nome?.trim() || null; // só para conferir entre os achados pelo telefone (dono 01/12: nada de "nome parecido" sozinho)
  }
  const vazio: ResultadoBusca = { sistema: tipo, sistemaNome, situacao: 'vazia', escolhidaId: null, candidatas: [], conferido: false, aviso: null, busca: { telefone, nome } };
  const conversaPropria = !p.outra && !p.termo?.trim();
  if (!telefone && !nome && !conversaPropria) return vazio;

  const mapa = new Map<number, Candidata>();
  const juntar = (c: ClienteLocal, motivo: MotivoCandidata, de: 'base' | 'sistema') => {
    const ja = mapa.get(c.id);
    if (ja) {
      if (!ja.motivos.includes(motivo)) ja.motivos.push(motivo);
      ja.nome ??= c.nome;
      ja.telefone ??= mascararTelefone(c.telefone);
      ja.visitas ??= c.visitas ?? null;
      ja.ultimaVisita ??= c.ultimaVisita ?? null;
      return;
    }
    mapa.set(c.id, { id: c.id, nome: c.nome, telefone: mascararTelefone(c.telefone), motivos: [motivo], forte: false, visitas: c.visitas ?? null, ultimaVisita: c.ultimaVisita ?? null, de });
  };
  const e = p.empresaId;

  // 1) Vínculo desta conversa e cadastro que ela já usou (só para a própria cliente da conversa).
  if (conversaPropria) {
    const v = await deps.base.vinculo(e, p.conversa.id, p.unidade, tipo).catch(() => null);
    if (v) juntar({ ...((await deps.base.porId(e, p.unidade, tipo, v.clienteId).catch(() => null)) ?? { id: v.clienteId, nome: null, telefone: null }), ...(v.nome ? { nome: v.nome } : {}) }, 'vinculo', 'base');
    if (tipo === 'trinks' && p.conversa.trinksClienteId && p.conversa.unidade === p.unidade) {
      const id = p.conversa.trinksClienteId;
      juntar((await deps.base.porId(e, p.unidade, tipo, id).catch(() => null)) ?? { id, nome: null, telefone: null }, 'ja_agendou', 'base');
    }
  }

  // 2) Base local pelo telefone e pelo nome.
  const variantes = telefone ? variantesTelefone(telefone) : [];
  if (variantes.length) for (const c of await deps.base.porTelefone(e, p.unidade, tipo, variantes)) juntar(c, 'mesmo_telefone', 'base');
  const comNome = (lista: ClienteLocal[], de: 'base' | 'sistema') => {
    for (const c of lista) {
      const cmp = compararNome(c.nome, nome);
      if (cmp) juntar(c, cmp === 'igual' ? 'nome_igual' : 'nome_parecido', de);
    }
  };
  const palavraChave = nome ? palavras(nome).sort((a, b) => b.length - a.length)[0] : undefined;
  // dono 01/12 ("precisa ser assertivo"): sozinha, a busca é só pelo telefone; por nome só quando a pessoa digita um nome.
  if (!conversaPropria && nome && palavraChave && palavraChave.length >= 3) comNome(await deps.base.porNome(e, p.unidade, tipo, palavraChave, 60), 'base');
  // Quem já está na lista pelo telefone e também bate o nome.
  for (const c of mapa.values()) {
    const cmp = nome ? compararNome(c.nome, nome) : null;
    if (cmp === 'igual' && !c.motivos.includes('nome_igual')) c.motivos.push('nome_igual');
  }

  // 3) O sistema de agenda, só se a base não achou.
  let conferido = false;
  let aviso: string | null = null;
  const temTelefoneNaBase = [...mapa.values()].some((c) => c.motivos.includes('mesmo_telefone'));
  const temNomeNaBase = [...mapa.values()].some((c) => c.motivos.includes('nome_igual') || (!telefone && c.motivos.includes('nome_parecido')));
  const precisaTel = Boolean(telefone) && !temTelefoneNaBase;
  // Nome no sistema: só quando a busca é por nome (manual), ou o nome da conversa tem nome e sobrenome e nada achou pelo telefone.
  const precisaNome = !conversaPropria && Boolean(nome) && !temNomeNaBase && Boolean(p.termo?.trim()) && !telefone;
  if (!precisaTel && !precisaNome) conferido = true;
  else if (!usarApi) conferido = false;
  else if (noLimite(sistema)) aviso = avisoSemConferir(sistemaNome, 'limite');
  else {
    try {
      let achouTel = false;
      if (precisaTel && telefone) {
        const k = `${e}|${p.unidade}|${tipo}|t:${telefone}`;
        if (!jaSemResultado(k, agora)) {
          const c = await sistema.buscarClientePorTelefone(local, telefone);
          if (c) {
            const tel = telefoneDaClienteAgenda(c) ?? telefone;
            await deps.base.lembrar(e, p.unidade, tipo, { id: c.id, nome: c.nome, telefone: tel }).catch(() => undefined);
            juntar({ id: c.id, nome: c.nome?.trim() || null, telefone: tel }, 'mesmo_telefone', 'sistema');
            const cmp = compararNome(c.nome, nome);
            if (cmp === 'igual') mapa.get(c.id)!.motivos.push('nome_igual');
            achouTel = true;
          } else naoAchou.set(k, agora + TTL_NAO_ACHOU);
        }
      }
      if (precisaNome && nome && !achouTel && sistema.buscarClientesPorNome) {
        const k = `${e}|${p.unidade}|${tipo}|n:${semAcento(nome)}`;
        if (!jaSemResultado(k, agora)) {
          const lista = (await sistema.buscarClientesPorNome(local, nome)).slice(0, 20);
          const uteis = lista.filter((c) => compararNome(c.nome, nome));
          for (const c of uteis) await deps.base.lembrar(e, p.unidade, tipo, { id: c.id, nome: c.nome, telefone: telefoneDaClienteAgenda(c) }).catch(() => undefined);
          comNome(uteis.map((c) => ({ id: c.id, nome: c.nome?.trim() || null, telefone: telefoneDaClienteAgenda(c) })), 'sistema');
          if (!uteis.length) naoAchou.set(k, agora + TTL_NAO_ACHOU);
        }
      }
      conferido = true;
    } catch (erro) {
      aviso = avisoSemConferir(sistemaNome, erro);
    }
  }

  // 4) Ordem e escolha.
  const candidatas = [...mapa.values()];
  for (const c of candidatas) c.forte = c.motivos.some((m) => m === 'vinculo' || m === 'ja_agendou' || m === 'mesmo_telefone');
  const peso = (c: Candidata) =>
    (c.motivos.includes('vinculo') ? 100 : 0) + (c.motivos.includes('ja_agendou') ? 60 : 0) + (c.motivos.includes('mesmo_telefone') ? 40 : 0) + (c.motivos.includes('nome_igual') ? 20 : 0) + (c.motivos.includes('nome_parecido') ? 5 : 0);
  candidatas.sort((a, b) => peso(b) - peso(a) || (b.visitas ?? 0) - (a.visitas ?? 0) || (a.nome ?? '').localeCompare(b.nome ?? '', 'pt-BR'));
  const lista = candidatas.slice(0, 8);

  let escolhidaId: number | null = null;
  const vinc = lista.find((c) => c.motivos.includes('vinculo')) ?? lista.find((c) => c.motivos.includes('ja_agendou'));
  const mesmoTel = lista.filter((c) => c.motivos.includes('mesmo_telefone'));
  if (vinc) escolhidaId = vinc.id;
  else if (mesmoTel.length === 1) escolhidaId = mesmoTel[0]!.id;
  else if (mesmoTel.length > 1) {
    // Mãe e filha com o mesmo número: só escolhe se exatamente uma também bate o nome.
    const comNomeIgual = mesmoTel.filter((c) => c.motivos.includes('nome_igual'));
    if (comNomeIgual.length === 1) escolhidaId = comNomeIgual[0]!.id;
  }

  let situacao: SituacaoBusca;
  if (!lista.length) situacao = conferido ? 'nova' : 'nao_conferida';
  else if (escolhidaId && lista.filter((c) => c.forte).length <= 1 && (vinc || mesmoTel.length === 1)) situacao = 'encontrada';
  else situacao = 'varias';
  return { sistema: tipo, sistemaNome, situacao, escolhidaId, candidatas: lista, conferido, aviso, busca: { telefone, nome } };
}

// ---------------------------------------------------------------- registro (agendar e IA usam o mesmo vínculo)

let ativa: { base: BaseClientesAgenda } | null = null;
/** Liga a base de clientes para o agendar (grava vínculo) e a IA (usa o vínculo). null desliga (testes). */
export function definirBaseClientesAgenda(base: BaseClientesAgenda | null): void {
  ativa = base ? { base } : null;
}
export const baseClientesAtiva = (): BaseClientesAgenda | null => ativa?.base ?? null;

/** O cadastro que esta conversa usa nesta unidade/sistema (vínculo). null = nenhum ou sem base. */
export async function vinculoDaConversa(c: Pick<Conversa, 'id' | 'empresaId'>, unidade: string, sistema: TipoSistemaAgenda): Promise<Vinculo | null> {
  if (!ativa) return null;
  return ativa.base.vinculo(c.empresaId, c.id, unidade, sistema).catch(() => null);
}

/** Depois de agendar: guarda a cliente na base e, se é a própria cliente da conversa, o vínculo. Nunca atrapalha. */
export async function aposAgendar(
  c: Pick<Conversa, 'id' | 'empresaId'>,
  unidade: string,
  sistema: TipoSistemaAgenda,
  cli: { id: number; nome?: string | null; telefone?: string | null },
  o: { paraOutra: boolean; por: string },
): Promise<void> {
  if (!ativa) return;
  const b = ativa.base;
  await b.lembrar(c.empresaId, unidade, sistema, cli).catch(() => undefined);
  if (o.paraOutra) return;
  const nome = cli.nome ?? (await b.porId(c.empresaId, unidade, sistema, cli.id).catch(() => null))?.nome ?? null;
  await b.vincular(c.empresaId, c.id, unidade, sistema, { clienteId: cli.id, nome, por: o.por }).catch(() => undefined);
}

// ---------------------------------------------------------------- memória (testes e sem banco)

export class BaseClientesAgendaMemoria implements BaseClientesAgenda {
  /** empresa|unidade|sistema|id → cliente */
  readonly clientes = new Map<string, ClienteLocal>();
  readonly vinculos = new Map<string, Vinculo & { por?: string }>();
  /** Consultas feitas (para os testes conferirem que a base vem antes). */
  readonly consultas: string[] = [];

  private k(e: string, u: string, s: string) {
    return `${e}|${u}|${s}|`;
  }
  /** Para os testes: põe uma cliente na base (como a importação do Trinks faria). */
  semear(e: string, u: string, s: TipoSistemaAgenda, c: ClienteLocal): void {
    this.clientes.set(`${this.k(e, u, s)}${c.id}`, { ...c });
  }
  private daUnidade(e: string, u: string, s: string) {
    const pre = this.k(e, u, s);
    return [...this.clientes.entries()].filter(([k]) => k.startsWith(pre)).map(([, c]) => c);
  }
  async porTelefone(e: string, u: string, s: TipoSistemaAgenda, v: string[]) {
    this.consultas.push('telefone');
    return this.daUnidade(e, u, s).filter((c) => c.telefone && v.includes(c.telefone));
  }
  async porNome(e: string, u: string, s: TipoSistemaAgenda, palavra: string, limite: number) {
    this.consultas.push('nome');
    return this.daUnidade(e, u, s)
      .filter((c) => semAcento(c.nome).includes(palavra))
      .slice(0, limite);
  }
  async porId(e: string, u: string, s: TipoSistemaAgenda, id: number) {
    return this.clientes.get(`${this.k(e, u, s)}${id}`) ?? null;
  }
  async lembrar(e: string, u: string, s: TipoSistemaAgenda, c: { id: number; nome?: string | null; telefone?: string | null }) {
    const k = `${this.k(e, u, s)}${c.id}`;
    const ja = this.clientes.get(k);
    this.clientes.set(k, { ...(ja ?? { id: c.id, nome: null, telefone: null }), ...(c.nome?.trim() ? { nome: c.nome.trim() } : {}), ...(c.telefone ? { telefone: c.telefone } : {}) });
  }
  async vinculo(e: string, conversaId: string, u: string, s: TipoSistemaAgenda) {
    const v = this.vinculos.get(`${e}|${conversaId}|${u}|${s}`);
    return v ? { clienteId: v.clienteId, nome: v.nome } : null;
  }
  async vincular(e: string, conversaId: string, u: string, s: TipoSistemaAgenda, v: Vinculo & { por?: string }) {
    this.vinculos.set(`${e}|${conversaId}|${u}|${s}`, { ...v });
  }
}

// ---------------------------------------------------------------- Postgres

/** translate() para tirar acento no SQL (sem depender da extensão unaccent). */
const SEM_ACENTO_SQL = (col: string) => `translate(lower(${col}), 'áàâãäéèêëíìîïóòôõöúùûüçñ', 'aaaaaeeeeiiiiooooouuuucn')`;

export class BaseClientesAgendaPostgres implements BaseClientesAgenda {
  constructor(private readonly pool: pg.Pool) {}

  /** Une as fontes locais da unidade: Trinks importado (com nome e visitas) e os clientes já vistos. */
  private sql(filtro: string) {
    return `
      with t as (
        select c.cliente_id as id, coalesce(c.nome, ct.nome) as nome, c.telefone,
               (select count(*) from sintonia.trinks_visitas v
                 where v.empresa_id = c.empresa_id and v.unidade = c.unidade and v.cliente_id = c.cliente_id
                   and v.dia >= (current_date - interval '12 months')::date)::int as visitas,
               (select to_char(max(v.dia), 'YYYY-MM-DD') from sintonia.trinks_visitas v
                 where v.empresa_id = c.empresa_id and v.unidade = c.unidade and v.cliente_id = c.cliente_id) as ultima
          from sintonia.trinks_clientes c
          left join sintonia.contatos ct on ct.empresa_id = c.empresa_id and ct.telefone = c.telefone
         where c.empresa_id = $1 and c.unidade = $2 and $3 = 'trinks'
      ), x as (
        select cliente_id as id, nome, telefone, null::int as visitas, null::text as ultima
          from sintonia.agenda_clientes_vistos
         where empresa_id = $1 and unidade = $2 and sistema = $3
      ), tudo as (
        select * from t
        union all
        select * from x where not exists (select 1 from t where t.id = x.id)
      )
      select id, nome, telefone, visitas, ultima from tudo where ${filtro}`;
  }

  private linhas(rows: Array<{ id: string | number; nome: string | null; telefone: string | null; visitas: number | null; ultima: string | null }>): ClienteLocal[] {
    return rows.map((r) => ({ id: Number(r.id), nome: r.nome?.trim() || null, telefone: r.telefone, visitas: r.visitas ?? undefined, ultimaVisita: r.ultima }));
  }

  async porTelefone(e: string, u: string, s: TipoSistemaAgenda, v: string[]) {
    if (!v.length) return [];
    const { rows } = await this.pool.query(`${this.sql('telefone = any($4::text[])')} limit 20`, [e, u, s, v]);
    return this.linhas(rows);
  }

  async porNome(e: string, u: string, s: TipoSistemaAgenda, palavra: string, limite: number) {
    const p = palavra.replace(/[%_\\]/g, '');
    if (!p) return [];
    const { rows } = await this.pool.query(`${this.sql(`${SEM_ACENTO_SQL('nome')} like '%' || $4 || '%'`)} limit $5`, [e, u, s, p, limite]);
    return this.linhas(rows);
  }

  async porId(e: string, u: string, s: TipoSistemaAgenda, id: number) {
    const { rows } = await this.pool.query(`${this.sql('id = $4')} limit 1`, [e, u, s, id]);
    return this.linhas(rows)[0] ?? null;
  }

  async lembrar(e: string, u: string, s: TipoSistemaAgenda, c: { id: number; nome?: string | null; telefone?: string | null }) {
    await this.pool.query(
      `insert into sintonia.agenda_clientes_vistos (empresa_id, unidade, sistema, cliente_id, nome, telefone) values ($1, $2, $3, $4, $5, $6)
       on conflict (empresa_id, unidade, sistema, cliente_id) do update set
         nome = coalesce(excluded.nome, agenda_clientes_vistos.nome),
         telefone = coalesce(excluded.telefone, agenda_clientes_vistos.telefone),
         visto_em = now()`,
      [e, u, s, c.id, c.nome?.trim() || null, c.telefone || null],
    );
  }

  async vinculo(e: string, conversaId: string, u: string, s: TipoSistemaAgenda) {
    const { rows } = await this.pool.query<{ cliente_id: string; nome: string | null }>(
      'select cliente_id, nome from sintonia.agenda_vinculos where empresa_id = $1 and conversa_id = $2 and unidade = $3 and sistema = $4',
      [e, conversaId, u, s],
    );
    return rows[0] ? { clienteId: Number(rows[0].cliente_id), nome: rows[0].nome } : null;
  }

  async vincular(e: string, conversaId: string, u: string, s: TipoSistemaAgenda, v: Vinculo & { por?: string }) {
    await this.pool.query(
      `insert into sintonia.agenda_vinculos (empresa_id, conversa_id, unidade, sistema, cliente_id, nome, por) values ($1, $2, $3, $4, $5, $6, $7)
       on conflict (empresa_id, conversa_id, unidade, sistema) do update set
         cliente_id = excluded.cliente_id, nome = coalesce(excluded.nome, agenda_vinculos.nome), por = excluded.por, atualizado_em = now()`,
      [e, conversaId, u, s, v.clienteId, v.nome ?? null, v.por ?? null],
    );
  }
}
