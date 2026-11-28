import { randomUUID } from 'node:crypto';
import type pg from 'pg';
import { z } from 'zod';
import type { Conversa, UnidadeId } from '../domain.js';
import type { Decisao } from '../engine/atendimento.js';
import type { Evento, Repositorio } from '../store/repositorio.js';
import { HORA } from '../util/tempo.js';

/**
 * disputa (dono 28/11): "senso de competição" justo entre a IA e as atendentes.
 *
 * 1. PUXAR O LEAD: chegou lead novo (conversa nova, ou cliente voltando a escrever numa conversa sem dona que esfriou),
 *    a equipe tem X segundos para "puxar" (assumir). Quem puxa primeiro fica dono do atendimento. Ninguém puxou no
 *    tempo: a IA puxa e responde. Ninguém da unidade disponível: a IA puxa na hora (não faz a cliente esperar à toa).
 * 2. TRAVA ATÉ AGENDAR: com a IA dona, a equipe não entra até a IA terminar (agendou, passou para a equipe, ou a
 *    conversa esfriou por N horas). Exceção: "Entrar mesmo assim", com o motivo, que conta como "interrompeu a IA".
 * 3. A IA entra na conversa de uma atendente por sinais (cada um ligável): sem resposta há N min (é o
 *    "assumirSemResposta" da config da IA), atendente indisponível/fora do expediente, ou a atendente devolveu para a
 *    IA. Fica registrado "IA ajudou".
 * 4. PLACAR: o agendamento conta para QUEM PUXOU o lead; quem entrou depois ganha só "ajudou".
 *
 * Cada rodada de um lead é um "lance" (tabela disputa_lances); interrupções e ajudas ficam em disputa_eventos
 * (db/migrations/788_disputa.sql). Tudo isto só vale com a disputa ligada (Automações › Disputa IA × equipe).
 * Conversa em "Minha resposta" (modo humano) fica de fora: a IA não puxa e não trava nada.
 */

export const IA = 'ia';

export const MOTIVOS_ENTRAR = ['cliente_pediu_pessoa', 'reclamacao', 'urgencia', 'outro'] as const;
export type MotivoEntrar = (typeof MOTIVOS_ENTRAR)[number];
export const NOME_MOTIVO_ENTRAR: Record<MotivoEntrar | 'celular', string> = {
  cliente_pediu_pessoa: 'A cliente pediu para falar com uma pessoa',
  reclamacao: 'Reclamação',
  urgencia: 'Urgência',
  outro: 'Outro motivo',
  celular: 'Respondeu pelo celular da loja',
};

export const SINAIS = ['sem_resposta', 'indisponivel', 'devolveu', 'agendou'] as const;
export type Sinal = (typeof SINAIS)[number];

export const EsquemaConfigDisputa = z.object({
  ligada: z.boolean(),
  /** Quanto tempo a equipe tem para puxar o lead antes de a IA puxar. */
  segundosPuxar: z.number().int().min(10).max(600),
  /** A trava da IA (e a conversa "ativa") acaba depois de tantas horas sem mensagem. */
  horasTrava: z.number().int().min(1).max(72),
  sinais: z.object({
    /** A IA entra quando a atendente dona fica indisponível ou a loja fecha (fora do expediente). */
    indisponivel: z.boolean(),
    /** A atendente pode devolver a conversa para a IA (e a IA entra na hora). */
    devolveu: z.boolean(),
  }),
});
export type ConfigDisputa = z.infer<typeof EsquemaConfigDisputa>;
export const CONFIG_DISPUTA_PADRAO: ConfigDisputa = { ligada: false, segundosPuxar: 60, horasTrava: 12, sinais: { indisponivel: true, devolveu: true } };

/** O que a tela manda (tudo opcional). */
export const AlteracaoDisputa = z.object({
  ligada: z.boolean().optional(),
  segundosPuxar: z.number().int().min(10).max(600).optional(),
  horasTrava: z.number().int().min(1).max(72).optional(),
  sinais: z.object({ indisponivel: z.boolean().optional(), devolveu: z.boolean().optional() }).optional(),
});

export function normalizarDisputa(bruto: unknown): ConfigDisputa {
  const r = AlteracaoDisputa.safeParse(bruto ?? {});
  const v = r.success ? r.data : {};
  return {
    ligada: v.ligada ?? CONFIG_DISPUTA_PADRAO.ligada,
    segundosPuxar: v.segundosPuxar ?? CONFIG_DISPUTA_PADRAO.segundosPuxar,
    horasTrava: v.horasTrava ?? CONFIG_DISPUTA_PADRAO.horasTrava,
    sinais: {
      indisponivel: v.sinais?.indisponivel ?? CONFIG_DISPUTA_PADRAO.sinais.indisponivel,
      devolveu: v.sinais?.devolveu ?? CONFIG_DISPUTA_PADRAO.sinais.devolveu,
    },
  };
}

/** Uma rodada de um lead. */
export interface Lance {
  id: string;
  empresaId: string;
  conversaId: string;
  unidade: UnidadeId;
  /** Quando o lead chegou (a mensagem da cliente). */
  abertoEm: Date;
  /** Até quando a equipe pode puxar. */
  prazoAte: Date;
  /** 'ia' ou o id da pessoa. null = ninguém puxou ainda. */
  puxadoPor: string | null;
  puxadoNome: string | null;
  puxadoEm: Date | null;
  /** Primeira resposta da loja (IA ou equipe) depois que o lead chegou. */
  primeiraRespostaEm: Date | null;
  agendouEm: Date | null;
  /** A IA deixou a trava (passou para a equipe, alguém entrou mesmo assim, transferiram). */
  liberadoEm: Date | null;
  liberadoMotivo: string | null;
  /** Rodada fechada: agendou, ou a conversa esfriou. */
  encerradoEm: Date | null;
  encerradoMotivo: 'agendou' | 'esfriou' | null;
}

export interface EventoDisputa {
  id: string;
  empresaId: string;
  lanceId: string;
  conversaId: string;
  tipo: 'interrompeu' | 'ajudou';
  /** 'ia', o id da pessoa, ou null (celular da loja: não dá para saber quem). */
  porId: string | null;
  porNome: string;
  /** De quem era o lead ('ia' ou id da pessoa). */
  alvoId: string | null;
  alvoNome: string | null;
  motivo: string;
  texto: string | null;
  em: Date;
}

export interface ArmazemDisputa {
  config(empresaId: string): Promise<unknown>;
  salvarConfig(empresaId: string, c: ConfigDisputa, por: string, em: Date): Promise<void>;
  /** O lance não encerrado da conversa (no máximo um). */
  ativo(conversaId: string): Promise<Lance | undefined>;
  abrir(l: Lance): Promise<void>;
  /** Grava os campos do lance (menos quem puxou: isso é `puxar`). */
  atualizar(l: Lance): Promise<void>;
  /** Puxa o lance se ninguém puxou ainda (atômico: só o primeiro ganha). */
  puxar(lanceId: string, porId: string, porNome: string, em: Date): Promise<boolean>;
  /** Lances não encerrados abertos desde `desde` (para a tela). */
  ativos(empresaId: string, desde: Date): Promise<Lance[]>;
  /** Lances abertos no período. */
  lances(empresaId: string, inicio: Date, fim: Date): Promise<Lance[]>;
  registrarEvento(e: EventoDisputa): Promise<void>;
  eventos(empresaId: string, inicio: Date, fim: Date): Promise<EventoDisputa[]>;
  eventosDoLance(lanceId: string): Promise<EventoDisputa[]>;
}

// ---------------------------------------------------------------- memória

export class ArmazemDisputaMemoria implements ArmazemDisputa {
  private readonly cfg = new Map<string, unknown>();
  private readonly ls = new Map<string, Lance>();
  private readonly evs: EventoDisputa[] = [];
  async config(empresaId: string) {
    return structuredClone(this.cfg.get(empresaId));
  }
  async salvarConfig(empresaId: string, c: ConfigDisputa) {
    this.cfg.set(empresaId, structuredClone(c));
  }
  async ativo(conversaId: string) {
    const l = [...this.ls.values()].filter((x) => x.conversaId === conversaId && !x.encerradoEm).sort((a, b) => b.abertoEm.getTime() - a.abertoEm.getTime())[0];
    return l ? structuredClone(l) : undefined;
  }
  async abrir(l: Lance) {
    if ([...this.ls.values()].some((x) => x.conversaId === l.conversaId && !x.encerradoEm)) throw new Error('A conversa já tem um lance ativo');
    this.ls.set(l.id, structuredClone(l));
  }
  async atualizar(l: Lance) {
    const atual = this.ls.get(l.id);
    if (!atual) return;
    this.ls.set(l.id, { ...structuredClone(l), puxadoPor: atual.puxadoPor, puxadoNome: atual.puxadoNome, puxadoEm: atual.puxadoEm });
  }
  async puxar(lanceId: string, porId: string, porNome: string, em: Date) {
    const l = this.ls.get(lanceId);
    if (!l || l.puxadoPor || l.encerradoEm) return false;
    Object.assign(l, { puxadoPor: porId, puxadoNome: porNome, puxadoEm: em });
    return true;
  }
  async ativos(empresaId: string, desde: Date) {
    return [...this.ls.values()].filter((l) => l.empresaId === empresaId && !l.encerradoEm && l.abertoEm >= desde).map((l) => structuredClone(l));
  }
  async lances(empresaId: string, inicio: Date, fim: Date) {
    return [...this.ls.values()].filter((l) => l.empresaId === empresaId && l.abertoEm >= inicio && l.abertoEm < fim).map((l) => structuredClone(l));
  }
  async registrarEvento(e: EventoDisputa) {
    this.evs.push(structuredClone(e));
  }
  async eventos(empresaId: string, inicio: Date, fim: Date) {
    return this.evs.filter((e) => e.empresaId === empresaId && e.em >= inicio && e.em < fim).map((e) => structuredClone(e));
  }
  async eventosDoLance(lanceId: string) {
    return this.evs.filter((e) => e.lanceId === lanceId).map((e) => structuredClone(e));
  }
}

// ---------------------------------------------------------------- Postgres (db/migrations/788_disputa.sql)

const dataOuNull = (v: unknown) => (v ? new Date(v as string) : null);
const linhaLance = (r: Record<string, unknown>): Lance => ({
  id: String(r.id),
  empresaId: String(r.empresa_id),
  conversaId: String(r.conversa_id),
  unidade: String(r.unidade),
  abertoEm: new Date(r.aberto_em as string),
  prazoAte: new Date(r.prazo_ate as string),
  puxadoPor: r.puxado_por ? String(r.puxado_por) : null,
  puxadoNome: r.puxado_nome ? String(r.puxado_nome) : null,
  puxadoEm: dataOuNull(r.puxado_em),
  primeiraRespostaEm: dataOuNull(r.primeira_resposta_em),
  agendouEm: dataOuNull(r.agendou_em),
  liberadoEm: dataOuNull(r.liberado_em),
  liberadoMotivo: r.liberado_motivo ? String(r.liberado_motivo) : null,
  encerradoEm: dataOuNull(r.encerrado_em),
  encerradoMotivo: r.encerrado_motivo === 'agendou' || r.encerrado_motivo === 'esfriou' ? r.encerrado_motivo : null,
});
const linhaEvento = (r: Record<string, unknown>): EventoDisputa => ({
  id: String(r.id),
  empresaId: String(r.empresa_id),
  lanceId: String(r.lance_id),
  conversaId: String(r.conversa_id),
  tipo: r.tipo === 'interrompeu' ? 'interrompeu' : 'ajudou',
  porId: r.por_id ? String(r.por_id) : null,
  porNome: String(r.por_nome ?? ''),
  alvoId: r.alvo_id ? String(r.alvo_id) : null,
  alvoNome: r.alvo_nome ? String(r.alvo_nome) : null,
  motivo: String(r.motivo ?? ''),
  texto: r.texto ? String(r.texto) : null,
  em: new Date(r.em as string),
});

export class ArmazemDisputaPostgres implements ArmazemDisputa {
  constructor(private readonly pool: pg.Pool) {}
  async config(empresaId: string) {
    const { rows } = await this.pool.query('select config from sintonia.disputa_config where empresa_id = $1', [empresaId]);
    return rows[0]?.config;
  }
  async salvarConfig(empresaId: string, c: ConfigDisputa, por: string, em: Date) {
    await this.pool.query(
      `insert into sintonia.disputa_config (empresa_id, config, atualizada_em, atualizada_por) values ($1,$2,$3,$4)
       on conflict (empresa_id) do update set config = excluded.config, atualizada_em = excluded.atualizada_em, atualizada_por = excluded.atualizada_por`,
      [empresaId, JSON.stringify(c), em, por],
    );
  }
  async ativo(conversaId: string) {
    const { rows } = await this.pool.query('select * from sintonia.disputa_lances where conversa_id = $1 and encerrado_em is null order by aberto_em desc limit 1', [conversaId]);
    return rows[0] ? linhaLance(rows[0]) : undefined;
  }
  async abrir(l: Lance) {
    await this.pool.query(
      `insert into sintonia.disputa_lances (id, empresa_id, conversa_id, unidade, aberto_em, prazo_ate, puxado_por, puxado_nome, puxado_em, primeira_resposta_em, agendou_em, liberado_em, liberado_motivo, encerrado_em, encerrado_motivo)
       values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15)`,
      [l.id, l.empresaId, l.conversaId, l.unidade, l.abertoEm, l.prazoAte, l.puxadoPor, l.puxadoNome, l.puxadoEm, l.primeiraRespostaEm, l.agendouEm, l.liberadoEm, l.liberadoMotivo, l.encerradoEm, l.encerradoMotivo],
    );
  }
  async atualizar(l: Lance) {
    await this.pool.query(
      `update sintonia.disputa_lances set primeira_resposta_em = $2, agendou_em = $3, liberado_em = $4, liberado_motivo = $5, encerrado_em = $6, encerrado_motivo = $7 where id = $1`,
      [l.id, l.primeiraRespostaEm, l.agendouEm, l.liberadoEm, l.liberadoMotivo, l.encerradoEm, l.encerradoMotivo],
    );
  }
  async puxar(lanceId: string, porId: string, porNome: string, em: Date) {
    const r = await this.pool.query(
      'update sintonia.disputa_lances set puxado_por = $2, puxado_nome = $3, puxado_em = $4 where id = $1 and puxado_por is null and encerrado_em is null',
      [lanceId, porId, porNome, em],
    );
    return (r.rowCount ?? 0) > 0;
  }
  async ativos(empresaId: string, desde: Date) {
    const { rows } = await this.pool.query('select * from sintonia.disputa_lances where empresa_id = $1 and encerrado_em is null and aberto_em >= $2 order by aberto_em desc limit 500', [empresaId, desde]);
    return rows.map(linhaLance);
  }
  async lances(empresaId: string, inicio: Date, fim: Date) {
    const { rows } = await this.pool.query('select * from sintonia.disputa_lances where empresa_id = $1 and aberto_em >= $2 and aberto_em < $3', [empresaId, inicio, fim]);
    return rows.map(linhaLance);
  }
  async registrarEvento(e: EventoDisputa) {
    await this.pool.query(
      `insert into sintonia.disputa_eventos (id, empresa_id, lance_id, conversa_id, tipo, por_id, por_nome, alvo_id, alvo_nome, motivo, texto, em)
       values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)`,
      [e.id, e.empresaId, e.lanceId, e.conversaId, e.tipo, e.porId, e.porNome, e.alvoId, e.alvoNome, e.motivo, e.texto, e.em],
    );
  }
  async eventos(empresaId: string, inicio: Date, fim: Date) {
    const { rows } = await this.pool.query('select * from sintonia.disputa_eventos where empresa_id = $1 and em >= $2 and em < $3', [empresaId, inicio, fim]);
    return rows.map(linhaEvento);
  }
  async eventosDoLance(lanceId: string) {
    const { rows } = await this.pool.query('select * from sintonia.disputa_eventos where lance_id = $1 order by em', [lanceId]);
    return rows.map(linhaEvento);
  }
}

// ---------------------------------------------------------------- regras puras

/** Última atividade da conversa (cliente, IA ou equipe), em ms. */
export const ultimaAtividade = (c: Pick<Conversa, 'ultimaMensagemCliente' | 'ultimaMensagemEquipe' | 'ultimaMensagemIa'>) =>
  Math.max(c.ultimaMensagemCliente?.getTime() ?? 0, c.ultimaMensagemEquipe?.getTime() ?? 0, c.ultimaMensagemIa?.getTime() ?? 0);

/** A conversa esfriou (sem mensagem de ninguém há `horas`)? */
export const esfriou = (c: Pick<Conversa, 'ultimaMensagemCliente' | 'ultimaMensagemEquipe' | 'ultimaMensagemIa'>, agora: Date, horas: number) =>
  agora.getTime() - ultimaAtividade(c) >= horas * HORA;

/** Com a IA dona do lance, a equipe só entra com "Entrar mesmo assim". */
export function travaDaIa(cfg: ConfigDisputa, l: Lance | undefined, c: Conversa, agora: Date): boolean {
  if (!cfg.ligada || !l || l.encerradoEm || l.liberadoEm || l.puxadoPor !== IA) return false;
  if (c.modo !== 'ia' || c.responsavelId) return false;
  return !esfriou(c, agora, cfg.horasTrava);
}

/** O lance está esperando alguém puxar (dentro do prazo ou com o prazo vencido e a IA ainda por puxar). */
export const esperandoPuxar = (cfg: ConfigDisputa, l: Lance | undefined, c: Conversa) =>
  Boolean(cfg.ligada && l && !l.encerradoEm && !l.puxadoPor && !c.responsavelId && c.modo !== 'humano');

/** O que a tela mostra na conversa. */
export type EstadoDisputa =
  | { estado: 'puxar'; prazoAte: Date; segundos: number }
  | { estado: 'ia_trava'; desde: Date | null; horasTrava: number; nomeIa: string }
  | { estado: 'com_pessoa'; puxadoNome: string | null }
  | null;

// ---------------------------------------------------------------- placar

export interface LinhaPlacar {
  id: string;
  nome: string;
  ia: boolean;
  puxados: number;
  /** Tempo médio para puxar (segundos), das pessoas; a IA puxa no fim do prazo (ou na hora sem ninguém disponível). */
  tempoPuxarSeg: number | null;
  /** Tempo médio da 1ª resposta (segundos, desde que o lead chegou) dos leads que puxou. */
  primeiraRespostaSeg: number | null;
  agendamentos: number;
  conversaoPct: number | null;
  interrupcoesFeitas: number;
  interrupcoesSofridas: number;
  ajudas: number;
}

const media = (l: number[]) => (l.length ? Math.round(l.reduce((a, b) => a + b, 0) / l.length) : null);

/** Mesmas métricas para a IA e para cada pessoa. `nomes`: pessoas da equipe que aparecem mesmo zeradas. */
export function calcularPlacar(lances: Lance[], eventos: EventoDisputa[], nomes: Array<{ id: string; nome: string }> = [], nomeIa = 'IA da Sintonia'): LinhaPlacar[] {
  const linhas = new Map<string, LinhaPlacar & { _puxar: number[]; _resp: number[] }>();
  const linha = (id: string, nome: string) => {
    let l = linhas.get(id);
    if (!l) {
      l = { id, nome, ia: id === IA, puxados: 0, tempoPuxarSeg: null, primeiraRespostaSeg: null, agendamentos: 0, conversaoPct: null, interrupcoesFeitas: 0, interrupcoesSofridas: 0, ajudas: 0, _puxar: [], _resp: [] };
      linhas.set(id, l);
    }
    return l;
  };
  linha(IA, nomeIa);
  for (const p of nomes) linha(p.id, p.nome);
  for (const x of lances) {
    if (!x.puxadoPor) continue;
    const l = linha(x.puxadoPor, x.puxadoPor === IA ? nomeIa : x.puxadoNome ?? 'Equipe');
    l.puxados++;
    if (x.puxadoEm) l._puxar.push(Math.max(0, (x.puxadoEm.getTime() - x.abertoEm.getTime()) / 1000));
    if (x.primeiraRespostaEm) l._resp.push(Math.max(0, (x.primeiraRespostaEm.getTime() - x.abertoEm.getTime()) / 1000));
    if (x.agendouEm) l.agendamentos++;
  }
  // Ajuda conta uma vez por lead (a IA que entrou e depois agendou ajudou uma vez).
  const ajudou = new Set<string>();
  for (const e of eventos) {
    if (e.tipo === 'interrompeu') {
      if (e.porId) linha(e.porId, e.porNome).interrupcoesFeitas++;
      if (e.alvoId) linha(e.alvoId, e.alvoId === IA ? nomeIa : e.alvoNome ?? 'Equipe').interrupcoesSofridas++;
    } else if (e.porId && !ajudou.has(`${e.lanceId}|${e.porId}`)) {
      ajudou.add(`${e.lanceId}|${e.porId}`);
      linha(e.porId, e.porId === IA ? nomeIa : e.porNome).ajudas++;
    }
  }
  return [...linhas.values()]
    .map(({ _puxar, _resp, ...l }) => ({ ...l, tempoPuxarSeg: media(_puxar), primeiraRespostaSeg: media(_resp), conversaoPct: l.puxados ? Math.round((l.agendamentos / l.puxados) * 100) : null }))
    .sort((a, b) => b.agendamentos - a.agendamentos || b.puxados - a.puxados || (a.ia ? -1 : b.ia ? 1 : a.nome.localeCompare(b.nome, 'pt-BR')));
}

// ---------------------------------------------------------------- serviço

/** O pedaço da Sintonia que a disputa usa (sem importar a classe: evita ciclo). */
export interface SintoniaParaDisputa {
  comConversa<T>(id: string, fn: (c: Conversa) => Promise<T>): Promise<T | undefined>;
  trocarDonaSobTrava(c: Conversa, para: { id: string; nome: string } | null, por: { id?: string; nome: string }, motivo: string): Promise<void>;
  reavaliar(conversaId: string): Promise<void>;
}

export interface OpcoesDisputa {
  empresaId: string;
  armazem: ArmazemDisputa;
  repo: Pick<Repositorio, 'buscarConversa' | 'salvarConversa' | 'adicionarMensagem' | 'mensagens'>;
  sintonia: () => SintoniaParaDisputa;
  /** Há alguém da unidade da conversa disponível para puxar? (sem ninguém, a IA puxa na hora). Falha = considera que há. */
  alguemDisponivel?: (c: Conversa) => Promise<boolean>;
  /** Avisa a equipe: "Lead novo — 60 s para puxar". */
  avisar?: (c: Conversa, l: Lance, segundos: number) => Promise<void>;
  /** Chama a IA de novo na hora do prazo (no app: setTimeout; nos testes: guarda para rodar à mão). */
  agendar?: (quando: Date, fn: () => void) => void;
  nomeIa?: () => string;
  agora?: () => Date;
  log?: (msg: string, extra?: unknown) => void;
}

export const criarErroTrava = (nomeIa: string) =>
  Object.assign(new Error(`${nomeIa} está atendendo esta cliente até agendar. Para entrar agora, use "Entrar mesmo assim" e diga o motivo.`), { statusCode: 409, codigo: 'ia_atendendo' });

const primeiro = (nome: string | null | undefined) => (nome ?? '').trim().split(/\s+/)[0] || 'Alguém';

export class Disputa {
  private readonly agora: () => Date;
  private readonly log: (msg: string, extra?: unknown) => void;
  private cache: { em: number; cfg: ConfigDisputa } | undefined;
  private fila: Promise<unknown> = Promise.resolve();

  constructor(private readonly o: OpcoesDisputa) {
    this.agora = o.agora ?? (() => new Date());
    this.log = o.log ?? (() => {});
  }

  private nomeIa() {
    return this.o.nomeIa?.() || 'A IA';
  }

  async config(): Promise<ConfigDisputa> {
    const t = Date.now();
    if (this.cache && t - this.cache.em < 5_000) return this.cache.cfg;
    const cfg = normalizarDisputa(await this.o.armazem.config(this.o.empresaId));
    this.cache = { em: t, cfg };
    return cfg;
  }

  async salvarConfig(bruto: unknown, por: string): Promise<ConfigDisputa> {
    const mudanca = AlteracaoDisputa.parse(bruto ?? {});
    const atual = await this.config();
    const nova = EsquemaConfigDisputa.parse({ ...atual, ...mudanca, sinais: { ...atual.sinais, ...(mudanca.sinais ?? {}) } });
    await this.o.armazem.salvarConfig(this.o.empresaId, nova, por, this.agora());
    this.cache = { em: Date.now(), cfg: nova };
    return nova;
  }

  erroTrava(): Error {
    return criarErroTrava(this.nomeIa());
  }

  async ligada(): Promise<boolean> {
    return (await this.config()).ligada;
  }

  private async nota(c: Conversa, texto: string) {
    // Entra logo antes da última mensagem: a lista continua mostrando a mensagem da cliente (como o rodízio).
    const ultima = (await this.o.repo.mensagens(c.id, 1).catch(() => [])).at(-1)?.em ?? this.agora();
    await this.o.repo.adicionarMensagem({ conversaId: c.id, autor: 'sistema', texto, em: new Date(ultima.getTime() - 1) }).catch(() => undefined);
  }

  private evento(l: Lance, e: Omit<EventoDisputa, 'id' | 'empresaId' | 'lanceId' | 'conversaId' | 'em'> & { em?: Date }) {
    return this.o.armazem.registrarEvento({ id: randomUUID(), empresaId: this.o.empresaId, lanceId: l.id, conversaId: l.conversaId, em: e.em ?? this.agora(), ...e });
  }

  /**
   * Mensagem nova da cliente (Sintonia.receber, sob a trava da conversa, antes de gravar a conversa).
   * Abre um lance se é lead: conversa nova, ou sem dona e parada há `horasTrava` (a cliente voltou).
   * `antes` = última atividade da conversa antes desta mensagem (ms).
   */
  async aoMensagemCliente(c: Conversa, info: { nova: boolean; antes: number }, agora: Date): Promise<void> {
    const cfg = await this.config();
    if (!cfg.ligada || c.modo === 'humano' || c.responsavelId) return;
    const voltou = !info.nova && agora.getTime() - info.antes >= cfg.horasTrava * HORA;
    const ativo = await this.o.armazem.ativo(c.id);
    if (ativo) {
      if (!voltou) return;
      ativo.encerradoEm = agora;
      ativo.encerradoMotivo = 'esfriou';
      await this.o.armazem.atualizar(ativo);
    } else if (!info.nova && !voltou) {
      return;
    }
    const l: Lance = {
      id: randomUUID(),
      empresaId: c.empresaId,
      conversaId: c.id,
      unidade: c.unidade,
      abertoEm: agora,
      prazoAte: new Date(agora.getTime() + cfg.segundosPuxar * 1000),
      puxadoPor: null,
      puxadoNome: null,
      puxadoEm: null,
      primeiraRespostaEm: null,
      agendouEm: null,
      liberadoEm: null,
      liberadoMotivo: null,
      encerradoEm: null,
      encerradoMotivo: null,
    };
    try {
      await this.o.armazem.abrir(l);
    } catch (e) {
      // Outro processo abriu ao mesmo tempo (índice único): vale o dele.
      this.log('Disputa: lance já aberto', String(e));
      return;
    }
    // A IA olha de novo na hora do prazo (sem esperar o relógio de 30 s).
    this.o.agendar?.(l.prazoAte, () => void this.o.sintonia().reavaliar(c.id).catch((x) => this.log('Disputa: falha ao chamar a IA no prazo', String(x))));
    if (this.o.avisar) void this.o.avisar(c, l, cfg.segundosPuxar).catch((x) => this.log('Disputa: falha ao avisar a equipe', String(x)));
  }

  /**
   * A vez da IA (Sintonia.processarAgora, antes de chamar a IA). Fora da trava da conversa.
   * - 'esperar': lead esperando alguém puxar, dentro do prazo (a IA volta no prazo);
   * - 'ia_puxa': prazo vencido (ou ninguém disponível): a IA puxa (Sintonia chama iaPuxar sob a trava);
   * - 'parar': a IA ia entrar na conversa de uma atendente por um sinal que está desligado;
   * - 'seguir': o de sempre.
   */
  async vezDaIa(c: Conversa, decisao: Decisao, agora: Date): Promise<'seguir' | 'parar' | 'ia_puxa' | { esperarAte: Date }> {
    const cfg = await this.config();
    if (!cfg.ligada || c.modo === 'humano') return 'seguir';
    const l = await this.o.armazem.ativo(c.id);
    if (!l) return 'seguir';
    if (!l.puxadoPor && c.responsavelId) {
      // Alguém virou dona (assumiu, respondeu, transferiram) e o evento ainda não chegou: o lance é dela.
      await this.o.armazem.puxar(l.id, c.responsavelId, c.responsavelNome ?? 'Equipe', agora);
      return 'seguir';
    }
    if (!l.puxadoPor) {
      if (agora.getTime() < l.prazoAte.getTime() && (await this.alguemDisponivel(c))) return { esperarAte: l.prazoAte };
      return 'ia_puxa';
    }
    // Lead de uma pessoa: a IA só entra pelos sinais ligados. "Sem resposta" é o assumirSemResposta da config da IA
    // (já decidido pelo motor); fora do expediente é o sinal "indisponível".
    if (l.puxadoPor !== IA && decisao.acao === 'ia_responde' && decisao.assumiu && /^Fora do horário/.test(decisao.motivo) && !cfg.sinais.indisponivel) return 'parar';
    return 'seguir';
  }

  private async alguemDisponivel(c: Conversa): Promise<boolean> {
    if (!this.o.alguemDisponivel) return true;
    try {
      return await this.o.alguemDisponivel(c);
    } catch {
      return true;
    }
  }

  /** A IA puxa o lead (sob a trava da conversa; quem chama NÃO grava). Devolve se puxou. */
  async iaPuxar(c: Conversa, agora: Date): Promise<boolean> {
    const l = await this.o.armazem.ativo(c.id);
    if (!l || l.puxadoPor) return false;
    if (c.responsavelId) {
      await this.o.armazem.puxar(l.id, c.responsavelId, c.responsavelNome ?? 'Equipe', agora);
      return false;
    }
    if (c.modo === 'humano') return false;
    if (!(await this.o.armazem.puxar(l.id, IA, this.nomeIa(), agora))) return false;
    c.modo = 'ia';
    c.pausaIaAte = undefined;
    await this.o.repo.salvarConversa(c);
    const cfg = await this.config();
    const disp = agora.getTime() < l.prazoAte.getTime();
    await this.nota(c, disp ? `${this.nomeIa()} puxou o lead: ninguém da equipe estava disponível.` : `${this.nomeIa()} puxou o lead: ninguém puxou em ${cfg.segundosPuxar} s. Atende até agendar.`);
    return true;
  }

  /** A IA é dona e a equipe não entra (sem "Entrar mesmo assim")? */
  async travada(c: Conversa, agora = this.agora()): Promise<boolean> {
    const cfg = await this.config();
    if (!cfg.ligada || c.modo !== 'ia' || c.responsavelId) return false;
    return travaDaIa(cfg, await this.o.armazem.ativo(c.id), c, agora);
  }

  /** Digitar não pausa a IA enquanto o lead está esperando alguém puxar ou com a IA travada (não dá vantagem). */
  async semPausa(c: Conversa, agora = this.agora()): Promise<boolean> {
    const cfg = await this.config();
    if (!cfg.ligada || c.modo === 'humano') return false;
    const l = await this.o.armazem.ativo(c.id);
    return esperandoPuxar(cfg, l, c) || travaDaIa(cfg, l, c, agora);
  }

  /** Para a tela da conversa. */
  async estadoDe(c: Conversa, agora = this.agora()): Promise<EstadoDisputa> {
    const cfg = await this.config();
    if (!cfg.ligada) return null;
    const l = await this.o.armazem.ativo(c.id);
    if (!l) return null;
    if (esperandoPuxar(cfg, l, c)) return { estado: 'puxar', prazoAte: l.prazoAte, segundos: cfg.segundosPuxar };
    if (travaDaIa(cfg, l, c, agora)) return { estado: 'ia_trava', desde: l.puxadoEm, horasTrava: cfg.horasTrava, nomeIa: this.o.nomeIa?.() || 'IA' };
    if (l.puxadoPor && l.puxadoPor !== IA && !esfriou(c, agora, cfg.horasTrava)) return { estado: 'com_pessoa', puxadoNome: l.puxadoNome };
    return null;
  }

  /** Conversas com lead esperando puxar ou com a IA travada (para a lista). */
  async ativas(visivel: (c: Conversa) => boolean, agora = this.agora()) {
    const cfg = await this.config();
    const nomeIa = this.o.nomeIa?.() || 'IA';
    if (!cfg.ligada) return { ligada: false, nomeIa, segundosPuxar: cfg.segundosPuxar, conversas: [] };
    const lances = await this.o.armazem.ativos(this.o.empresaId, new Date(agora.getTime() - cfg.horasTrava * HORA));
    const conversas: Array<{ conversaId: string; estado: 'puxar' | 'ia_trava'; prazoAte: Date }> = [];
    for (const l of lances) {
      if (l.puxadoPor && l.puxadoPor !== IA) continue;
      const c = await this.o.repo.buscarConversa(l.conversaId).catch(() => undefined);
      if (!c || !visivel(c)) continue;
      if (esperandoPuxar(cfg, l, c)) conversas.push({ conversaId: c.id, estado: 'puxar', prazoAte: l.prazoAte });
      else if (travaDaIa(cfg, l, c, agora)) conversas.push({ conversaId: c.id, estado: 'ia_trava', prazoAte: l.prazoAte });
    }
    return { ligada: true, nomeIa, segundosPuxar: cfg.segundosPuxar, conversas };
  }

  /**
   * POST /api/conversas/:id/assumir com a disputa ligada. Trava da IA: recusa (409 ia_atendendo). Lead esperando:
   * quem chegou primeiro puxa (fica dona; se a conversa estava com a IA, a IA vira copiloto). Devolve a conversa se
   * resolveu aqui, ou undefined para o assumir de sempre seguir.
   */
  async puxar(conversaId: string, u: { id: string; nome: string }): Promise<Conversa | undefined> {
    if (!(await this.ligada())) return undefined;
    return this.o.sintonia().comConversa(conversaId, async (c) => {
      const agora = this.agora();
      const cfg = await this.config();
      const l = await this.o.armazem.ativo(c.id);
      if (travaDaIa(cfg, l, c, agora)) throw criarErroTrava(this.nomeIa());
      if (!l || !esperandoPuxar(cfg, l, c)) return undefined;
      if (!(await this.o.armazem.puxar(l.id, u.id, u.nome, agora))) {
        const de = await this.o.armazem.ativo(c.id);
        throw Object.assign(new Error(`${de?.puxadoPor === IA ? this.nomeIa() : primeiro(de?.puxadoNome)} puxou primeiro.`), { statusCode: 409, codigo: 'ja_puxado' });
      }
      if (c.modo === 'ia') c.modo = 'copiloto';
      c.pausaIaAte = undefined;
      await this.o.sintonia().trocarDonaSobTrava(c, { id: u.id, nome: u.nome }, { id: u.id, nome: u.nome }, 'puxou');
      await this.o.repo.salvarConversa(c);
      return c;
    }) as Promise<Conversa | undefined>;
  }

  /**
   * "Entrar mesmo assim": com a IA travada, a pessoa entra dizendo o motivo. Fica registrado ("interrompeu a IA"),
   * a pessoa vira dona e a conversa passa para "Minha resposta". O agendamento continua contando para a IA.
   */
  async entrar(conversaId: string, u: { id: string; nome: string }, motivo: MotivoEntrar, texto?: string): Promise<{ entrou: boolean }> {
    const r = await this.o.sintonia().comConversa(conversaId, async (c) => {
      const agora = this.agora();
      const cfg = await this.config();
      const l = await this.o.armazem.ativo(c.id);
      if (!l || !travaDaIa(cfg, l, c, agora)) return { entrou: false };
      l.liberadoEm = agora;
      l.liberadoMotivo = 'interrompida';
      await this.o.armazem.atualizar(l);
      const t = texto?.trim() || null;
      await this.evento(l, { tipo: 'interrompeu', porId: u.id, porNome: u.nome, alvoId: IA, alvoNome: this.nomeIa(), motivo, texto: t, em: agora });
      c.modo = 'humano';
      c.pausaIaAte = undefined;
      await this.o.sintonia().trocarDonaSobTrava(c, { id: u.id, nome: u.nome }, { id: u.id, nome: u.nome }, 'entrou_ia');
      await this.o.repo.salvarConversa(c);
      await this.nota(c, `${u.nome} entrou na conversa de ${this.nomeIa()} (${NOME_MOTIVO_ENTRAR[motivo]}${t ? `: ${t}` : ''}).`);
      return { entrou: true };
    });
    return r ?? { entrou: false };
  }

  /**
   * POST /api/conversas/:id/modo com a disputa ligada (antes de mudar). Trava da IA: só "Entrar mesmo assim".
   * Devolver para a IA uma conversa que uma pessoa puxou: vale se o sinal "devolveu" está ligado (fica "IA ajudou").
   */
  async antesDeMudarModo(c: Conversa, modo: 'ia' | 'copiloto' | 'humano', u?: { id: string; nome: string }): Promise<void> {
    const cfg = await this.config();
    if (!cfg.ligada) return;
    const l = await this.o.armazem.ativo(c.id);
    const agora = this.agora();
    if (modo !== 'ia' && travaDaIa(cfg, l, c, agora)) throw criarErroTrava(this.nomeIa());
    if (modo === 'ia' && c.modo !== 'ia' && l && l.puxadoPor && l.puxadoPor !== IA && !esfriou(c, agora, cfg.horasTrava)) {
      if (!cfg.sinais.devolveu) throw Object.assign(new Error('Devolver a conversa para a IA está desligado em Automações › Disputa IA × equipe.'), { statusCode: 409, codigo: 'devolver_desligado' });
      await this.evento(l, { tipo: 'ajudou', porId: IA, porNome: this.nomeIa(), alvoId: l.puxadoPor, alvoNome: l.puxadoNome, motivo: 'devolveu', texto: u ? `${u.nome} devolveu para a IA` : null });
    }
  }

  /** Cobertura de quem ficou indisponível (src/presenca/cobertura.ts): só com o sinal "indisponível" ligado. */
  async coberturaPermitida(): Promise<boolean> {
    const cfg = await this.config();
    return !cfg.ligada || cfg.sinais.indisponivel;
  }

  /** O rodízio de leads novos fica de fora com a disputa ligada (a corrida decide quem fica com o lead). */
  async rodizioDeNovos(): Promise<boolean> {
    return !(await this.ligada());
  }

  /** A equipe respondeu pelo celular com a IA travada (Sintonia.receber): conta como interrupção. */
  async interrompeuPeloCelular(c: Conversa, porNome: string): Promise<void> {
    const l = await this.o.armazem.ativo(c.id);
    if (!l || l.puxadoPor !== IA || l.liberadoEm) return;
    l.liberadoEm = this.agora();
    l.liberadoMotivo = 'celular';
    await this.o.armazem.atualizar(l);
    await this.evento(l, { tipo: 'interrompeu', porId: null, porNome, alvoId: IA, alvoNome: this.nomeIa(), motivo: 'celular', texto: null });
  }

  // ---------------------------------------------------------------- eventos (observarEventos)

  /** Ouve os eventos da Sintonia. Quem registra está com a trava da conversa: só enfileira. */
  aoEvento(e: Evento): void {
    if (!e.conversaId) return;
    if (!['ia_respondeu', 'equipe_respondeu', 'agendamento_ia', 'agendamento_equipe', 'passou_para_humano', 'ia_assumiu', 'transferencia'].includes(e.tipo)) return;
    this.fila = this.fila.then(() => this.tratar(e)).catch((x) => this.log('Disputa: falha ao tratar evento', String(x)));
  }

  /** Testes: espera o que já foi pedido. */
  ocioso(): Promise<unknown> {
    return this.fila;
  }

  private async tratar(e: Evento): Promise<void> {
    if (!(await this.ligada())) return;
    const l = await this.o.armazem.ativo(e.conversaId!);
    if (!l) return;
    const d = e.dados ?? {};
    let mudou = false;
    if ((e.tipo === 'ia_respondeu' || e.tipo === 'equipe_respondeu') && !l.primeiraRespostaEm && e.em >= l.abertoEm) {
      l.primeiraRespostaEm = e.em;
      mudou = true;
    }
    if ((e.tipo === 'agendamento_ia' || e.tipo === 'agendamento_equipe') && !d.remarcadoDe) {
      const porId = e.tipo === 'agendamento_ia' ? IA : typeof d.atendenteId === 'string' ? d.atendenteId : null;
      const porNome = e.tipo === 'agendamento_ia' ? this.nomeIa() : String(d.atendente ?? 'Equipe');
      // Quem agendou e não puxou o lead ganha só "ajudou"; o agendamento conta para quem puxou.
      if (l.puxadoPor && porId && porId !== l.puxadoPor) await this.evento(l, { tipo: 'ajudou', porId, porNome, alvoId: l.puxadoPor, alvoNome: l.puxadoNome, motivo: 'agendou', texto: null, em: e.em });
      l.agendouEm = e.em;
      l.encerradoEm = e.em;
      l.encerradoMotivo = 'agendou';
      mudou = true;
    }
    if (e.tipo === 'passou_para_humano' && l.puxadoPor === IA && !l.liberadoEm) {
      l.liberadoEm = e.em;
      l.liberadoMotivo = 'passou_equipe';
      mudou = true;
    }
    if (e.tipo === 'ia_assumiu' && l.puxadoPor && l.puxadoPor !== IA) {
      const sinal: Sinal = d.cobertura || /^Fora do horário/.test(String(d.motivo ?? '')) ? 'indisponivel' : 'sem_resposta';
      await this.evento(l, { tipo: 'ajudou', porId: IA, porNome: this.nomeIa(), alvoId: l.puxadoPor, alvoNome: l.puxadoNome, motivo: sinal, texto: typeof d.motivo === 'string' ? d.motivo.slice(0, 200) : null, em: e.em });
    }
    if (e.tipo === 'transferencia' && typeof d.paraId === 'string' && d.paraId) {
      if (!l.puxadoPor) await this.o.armazem.puxar(l.id, d.paraId, String(d.paraNome ?? 'Equipe'), e.em);
      else if (l.puxadoPor === IA && !l.liberadoEm) {
        l.liberadoEm = e.em;
        l.liberadoMotivo = d.motivo === 'entrou_ia' ? 'interrompida' : 'transferida';
        mudou = true;
      }
    }
    if (mudou) await this.o.armazem.atualizar(l);
  }

  // ---------------------------------------------------------------- placar

  async placar(inicio: Date, fim: Date, o: { unidades?: string[]; nomes?: Array<{ id: string; nome: string }> } = {}) {
    const ate = new Date(fim.getTime() + 1); // o fim conta (o período "até agora")
    let lances = await this.o.armazem.lances(this.o.empresaId, inicio, ate);
    let eventos = await this.o.armazem.eventos(this.o.empresaId, inicio, ate);
    if (o.unidades) {
      const ok = new Set(o.unidades);
      lances = lances.filter((l) => ok.has(l.unidade));
      const ids = new Set(lances.map((l) => l.id));
      // Eventos de lances do alcance (o lance pode ter sido aberto antes do período: confere a unidade pela conversa).
      const fora = eventos.filter((e) => !ids.has(e.lanceId));
      const unidadeDe = new Map<string, string>();
      for (const e of fora) {
        if (unidadeDe.has(e.conversaId)) continue;
        const c = await this.o.repo.buscarConversa(e.conversaId).catch(() => undefined);
        unidadeDe.set(e.conversaId, c?.unidade ?? '');
      }
      eventos = eventos.filter((e) => ids.has(e.lanceId) || ok.has(unidadeDe.get(e.conversaId) ?? ''));
    }
    const linhas = calcularPlacar(lances, eventos, o.nomes ?? [], this.o.nomeIa?.() || 'IA da Sintonia');
    const ia = linhas.find((l) => l.ia)!;
    const equipe = linhas.filter((l) => !l.ia);
    const soma = (k: 'puxados' | 'agendamentos' | 'ajudas' | 'interrupcoesFeitas') => equipe.reduce((a, l) => a + l[k], 0);
    const tot = { puxados: soma('puxados'), agendamentos: soma('agendamentos'), ajudas: soma('ajudas'), interrupcoesFeitas: soma('interrupcoesFeitas') };
    const tempos = lances.filter((l) => l.puxadoPor && l.puxadoPor !== IA && l.puxadoEm).map((l) => (l.puxadoEm!.getTime() - l.abertoEm.getTime()) / 1000);
    const resp = lances.filter((l) => l.puxadoPor && l.puxadoPor !== IA && l.primeiraRespostaEm).map((l) => (l.primeiraRespostaEm!.getTime() - l.abertoEm.getTime()) / 1000);
    return {
      leads: lances.length,
      semDono: lances.filter((l) => !l.puxadoPor).length,
      ia,
      equipe: { ...tot, tempoPuxarSeg: media(tempos), primeiraRespostaSeg: media(resp), conversaoPct: tot.puxados ? Math.round((tot.agendamentos / tot.puxados) * 100) : null },
      ranking: linhas,
    };
  }
}
