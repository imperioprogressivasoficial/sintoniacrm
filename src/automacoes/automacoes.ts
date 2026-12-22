import { AsyncLocalStorage } from 'node:async_hooks';
import { randomUUID } from 'node:crypto';
import type pg from 'pg';
import type { Conversa } from '../domain.js';
import type { Evento, Repositorio } from '../store/repositorio.js';
import type { Contas } from '../auth/contas.js';
import { podeReceber } from '../auth/acesso.js';
import type { ArmazemTags, Tag, Tags } from '../tags/tags.js';
import type { Funis, MovimentoEtapa } from '../funis/funis.js';
import type { GanchosSintonia } from '../app/sintonia.js';
import type { CanalWhatsApp } from '../channels/tipos.js';
import { estaAberta, proximaAbertura } from '../engine/horario.js';
import { unidadeDe } from '../unidades.js';
import { bahia, DIA, horaHHmm, MIN, partesBahia, dataISO } from '../util/tempo.js';
import {
  AutomacaoAlteracao,
  AutomacaoNova,
  casaPalavra,
  LIMITE_PASSOS,
  MODOS,
  percorrer,
  preencher,
  PROFUNDIDADE_CONDICAO,
  type Gatilho,
  type Opcoes,
  type Passo,
  type QuandoAgendou,
} from './esquema.js';
import { ehGrupo, pediuParaNaoReceber } from './limites.js';

/**
 * Automações: quando acontece o gatilho numa conversa, roda a lista de passos.
 *
 * Cada disparo vira uma EXECUÇÃO gravada (auditoria e retomada): a fila de passos que faltam, o status e o
 * registro do que aconteceu. Os passos rodam sob a trava da conversa. "Esperar" e "fora do horário" deixam a
 * execução pendente com hora marcada; o relógio (tick) retoma, mesmo depois de reiniciar o servidor.
 *
 * Proteções contra bagunça:
 * - no máximo 1 execução ativa da mesma automação por conversa (índice único no banco);
 * - o mesmo evento nunca dispara duas vezes (chave do evento, índice único);
 * - limite de mensagens automáticas por conversa por dia (configurável, padrão 3);
 * - se a equipe responder, execuções com envio pendente param (opção parar_se_equipe_responder);
 * - encadeamento limitado: uma automação que dispara outra soma 1 na profundidade; passou do limite, não dispara.
 * pos-venda (opções por automação):
 * - parar_se_sair_da_etapa: a conversa saiu da etapa do gatilho → as esperas e envios que faltam param;
 * - respeitar_limites (mensagem de relacionamento): nunca roda para grupos; a mensagem é pulada (o resto segue) se
 *   passar do limite do dia ou da semana (o da semana é o do Follow-up, somando follow-up e automações); se a cliente
 *   pedir para não receber mais mensagens, para tudo dela (e entra na lista de quem saiu, a mesma das transmissões).
 */

export interface Automacao {
  id: string;
  empresaId: string;
  funilId: string | null;
  nome: string;
  ligada: boolean;
  gatilho: Gatilho;
  passos: Passo[];
  opcoes: Opcoes;
  criadaPor: string | null;
  criadaEm: Date;
  atualizadaEm: Date;
  /** Quando foi ligada pela última vez: os gatilhos por tempo só valem para quem completa o prazo depois disso. */
  ligadaEm?: Date | null;
}

export type StatusExecucao = 'pendente' | 'rodando' | 'concluida' | 'cancelada' | 'erro';

/** Uma linha do registro da execução (o que a tela mostra em "o que aconteceu"). */
export interface RegistroPasso {
  /** ISO. */
  em: string;
  passo: Passo['tipo'] | 'inicio' | 'fim';
  ok: boolean;
  detalhe: string;
}

export interface Execucao {
  id: string;
  automacaoId: string;
  conversaId: string;
  /** O evento que disparou (ex.: "msg:<id do WhatsApp>", "nova_conversa", "parada:<etapa>:<desde>"). */
  chave: string;
  status: StatusExecucao;
  /** Passos que ainda faltam (cópia feita no disparo). */
  fila: Passo[];
  feitos: number;
  profundidade: number;
  teste: boolean;
  proximaEm: Date;
  reservadaAte: Date | null;
  log: RegistroPasso[];
  erro: string | null;
  criadaEm: Date;
  atualizadaEm: Date;
}

export interface ConfigAutomacoes {
  /** Mensagens automáticas por conversa por dia (dia da Bahia). */
  limiteDiario: number;
}
export const CONFIG_PADRAO: ConfigAutomacoes = { limiteDiario: 3 };

export class ErroAutomacao extends Error {
  constructor(
    message: string,
    readonly statusCode: 400 | 404 | 409,
  ) {
    super(message);
  }
}

export interface ArmazemAutomacoes {
  listar(empresaId: string): Promise<Automacao[]>;
  buscar(id: string): Promise<Automacao | undefined>;
  salvar(a: Automacao): Promise<void>;
  apagar(id: string): Promise<void>;
  /** As do funil (o Postgres já apaga em cascata; a memória precisa). */
  apagarDoFunil(funilId: string): Promise<void>;

  /** false se o evento já disparou esta automação nesta conversa, ou se já há uma execução ativa dela (fora testes). */
  criarExecucao(e: Execucao): Promise<boolean>;
  salvarExecucao(e: Execucao): Promise<void>;
  execucao(id: string): Promise<Execucao | undefined>;
  /** Últimas execuções da automação (mais novas primeiro). */
  execucoes(automacaoId: string, limite: number): Promise<Execucao[]>;
  /** Pendentes e rodando da conversa. */
  ativasDaConversa(conversaId: string): Promise<Execucao[]>;
  /**
   * Reserva para rodar (status "rodando" até `reservaAte`) as execuções prontas: pendentes vencidas e
   * rodando com a reserva vencida (o processo caiu no meio). Com `conversaId`, só as dela.
   */
  reivindicar(agora: Date, reservaAte: Date, o: { conversaId?: string; limite: number }): Promise<Execucao[]>;
  /** Conversas na etapa desde antes de `ate` que esta automação ainda não pegou nesta estadia. */
  /** `depoisDe`: só quem entrou na etapa depois dessa hora (quem já tinha estourado o prazo ao ligar a automação fica de fora). */
  paradas(automacaoId: string, funilId: string, tagId: string, ate: Date, limite: number, depoisDe?: Date): Promise<Array<{ conversaId: string; desde: Date }>>;

  /**
   * automacao-vendas: conversas em silêncio para o gatilho "sem resposta" (que esta automação ainda não pegou nesta espera).
   * Opcional: sem ele (memória), o motor procura nas conversas do repositório.
   */
  semResposta?(q: ConsultaSemResposta): Promise<Array<{ conversaId: string; chave: string }>>;

  registrarEnvio(conversaId: string, em: Date): Promise<void>;
  contarEnvios(conversaId: string, desde: Date): Promise<number>;

  objetivo(conversaId: string): Promise<{ objetivo: string; ate: Date; automacaoId: string | null } | undefined>;
  definirObjetivo(conversaId: string, o: { objetivo: string; desde: Date; ate: Date; automacaoId: string } | null): Promise<void>;

  config(empresaId: string): Promise<ConfigAutomacoes>;
  salvarConfig(empresaId: string, c: ConfigAutomacoes, por: string): Promise<void>;
}

/** automacao-vendas: pedido do gatilho "sem resposta". */
export interface ConsultaSemResposta {
  automacaoId: string;
  empresaId: string;
  quem: 'equipe' | 'cliente';
  /** A espera começou antes disto (agora − minutos). */
  ate: Date;
  /** …e depois disto (a automação foi criada): nunca pega conversas largadas de antes. */
  desde: Date;
  limite: number;
}

/**
 * automacao-vendas: a conversa está em silêncio para o gatilho "sem resposta"? Devolve a chave da espera
 * (uma por silêncio da cliente: a próxima mensagem dela recomeça) ou undefined.
 */
export function chaveSemResposta(c: Pick<Conversa, 'ultimaMensagemCliente' | 'ultimaMensagemEquipe' | 'ultimaMensagemIa'>, quem: 'equipe' | 'cliente', ate: Date, desde: Date): string | undefined {
  const cl = c.ultimaMensagemCliente?.getTime() ?? 0;
  const loja = Math.max(c.ultimaMensagemEquipe?.getTime() ?? 0, c.ultimaMensagemIa?.getTime() ?? 0);
  const marco = quem === 'equipe' ? (cl && loja < cl ? cl : 0) : loja && cl < loja ? loja : 0;
  if (!marco || marco > ate.getTime() || marco < desde.getTime()) return undefined;
  return `semresp:${quem}:${cl ? new Date(cl).toISOString() : 'nunca'}`;
}

const ATIVOS: StatusExecucao[] = ['pendente', 'rodando'];
const copia = <T>(x: T): T => structuredClone(x);
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const chaveParada = (tagId: string, desde: Date) => `parada:${tagId}:${desde.toISOString()}`;

// ---------------------------------------------------------------- memória

export class ArmazemAutomacoesMemoria implements ArmazemAutomacoes {
  private readonly automacoes = new Map<string, Automacao>();
  private readonly execs = new Map<string, Execucao>();
  private readonly envios: Array<{ conversaId: string; em: Date }> = [];
  private readonly objetivos = new Map<string, { objetivo: string; ate: Date; automacaoId: string | null }>();
  private readonly configs = new Map<string, ConfigAutomacoes>();

  /**
   * Precisa das marcações de etapa para achar quem está parado.
   * `ignorar`: conversas que "parada na etapa" nunca pega (as de demonstração, src/demo).
   */
  constructor(
    private readonly tags: ArmazemTags,
    private readonly ignorar: (conversaId: string) => boolean = () => false,
    /** reorganizar-funil: marcação feita em silêncio pela reorganização (não conta como "parada na etapa"). */
    private readonly marcaSilenciosa: (conversaId: string, tagId: string, desde: Date) => boolean = () => false,
  ) {}

  async listar(empresaId: string) {
    return [...this.automacoes.values()].filter((a) => a.empresaId === empresaId).map(copia);
  }
  async buscar(id: string) {
    const a = this.automacoes.get(id);
    return a ? copia(a) : undefined;
  }
  async salvar(a: Automacao) {
    this.automacoes.set(a.id, copia(a));
  }
  async apagar(id: string) {
    this.automacoes.delete(id);
    for (const [k, e] of this.execs) if (e.automacaoId === id) this.execs.delete(k);
  }
  async apagarDoFunil(funilId: string) {
    for (const a of [...this.automacoes.values()]) if (a.funilId === funilId) await this.apagar(a.id);
  }
  async criarExecucao(e: Execucao) {
    for (const x of this.execs.values()) {
      if (x.automacaoId !== e.automacaoId || x.conversaId !== e.conversaId) continue;
      if (x.chave === e.chave) return false;
      if (!e.teste && !x.teste && ATIVOS.includes(x.status)) return false;
    }
    this.execs.set(e.id, copia(e));
    return true;
  }
  async salvarExecucao(e: Execucao) {
    if (this.execs.has(e.id)) this.execs.set(e.id, copia(e));
  }
  async execucao(id: string) {
    const e = this.execs.get(id);
    return e ? copia(e) : undefined;
  }
  async execucoes(automacaoId: string, limite: number) {
    return [...this.execs.values()]
      .filter((e) => e.automacaoId === automacaoId)
      .sort((a, b) => b.criadaEm.getTime() - a.criadaEm.getTime())
      .slice(0, limite)
      .map(copia);
  }
  async ativasDaConversa(conversaId: string) {
    return [...this.execs.values()].filter((e) => e.conversaId === conversaId && ATIVOS.includes(e.status)).map(copia);
  }
  async reivindicar(agora: Date, reservaAte: Date, o: { conversaId?: string; limite: number }) {
    const t = agora.getTime();
    const prontas = [...this.execs.values()]
      .filter((e) => !o.conversaId || e.conversaId === o.conversaId)
      .filter((e) => (e.status === 'pendente' && e.proximaEm.getTime() <= t) || (e.status === 'rodando' && (e.reservadaAte?.getTime() ?? 0) < t))
      .sort((a, b) => a.proximaEm.getTime() - b.proximaEm.getTime() || a.criadaEm.getTime() - b.criadaEm.getTime())
      .slice(0, o.limite);
    for (const e of prontas) Object.assign(e, { status: 'rodando', reservadaAte: reservaAte, atualizadaEm: agora });
    return prontas.map(copia);
  }
  async paradas(automacaoId: string, funilId: string, tagId: string, ate: Date, limite: number, depoisDe?: Date) {
    const r: Array<{ conversaId: string; desde: Date }> = [];
    for (const m of await this.tags.etapasDoFunil(funilId)) {
      if (m.tagId !== tagId || m.desde.getTime() > ate.getTime() || (depoisDe && m.desde.getTime() <= depoisDe.getTime()) || this.ignorar(m.conversaId) || this.marcaSilenciosa(m.conversaId, m.tagId, m.desde)) continue;
      const chave = chaveParada(tagId, m.desde);
      const ja = [...this.execs.values()].some(
        (e) => e.automacaoId === automacaoId && e.conversaId === m.conversaId && (e.chave === chave || (!e.teste && ATIVOS.includes(e.status))),
      );
      if (!ja) r.push({ conversaId: m.conversaId, desde: m.desde });
    }
    return r.sort((a, b) => a.desde.getTime() - b.desde.getTime()).slice(0, limite);
  }
  async registrarEnvio(conversaId: string, em: Date) {
    this.envios.push({ conversaId, em });
  }
  async contarEnvios(conversaId: string, desde: Date) {
    return this.envios.filter((x) => x.conversaId === conversaId && x.em.getTime() >= desde.getTime()).length;
  }
  async objetivo(conversaId: string) {
    const o = this.objetivos.get(conversaId);
    return o ? { ...o } : undefined;
  }
  async definirObjetivo(conversaId: string, o: { objetivo: string; desde: Date; ate: Date; automacaoId: string } | null) {
    if (!o) this.objetivos.delete(conversaId);
    else this.objetivos.set(conversaId, { objetivo: o.objetivo, ate: o.ate, automacaoId: o.automacaoId });
  }
  async config(empresaId: string) {
    return { ...(this.configs.get(empresaId) ?? CONFIG_PADRAO) };
  }
  async salvarConfig(empresaId: string, c: ConfigAutomacoes) {
    this.configs.set(empresaId, { ...c });
  }
}

// ---------------------------------------------------------------- Postgres

interface LinhaAutomacao {
  id: string;
  empresa_id: string;
  funil_id: string | null;
  nome: string;
  ligada: boolean;
  gatilho: Gatilho;
  passos: Passo[];
  opcoes: Opcoes;
  criada_por: string | null;
  criada_em: Date;
  atualizada_em: Date;
  ligada_em: Date | null;
}
const paraAutomacao = (l: LinhaAutomacao): Automacao => ({
  id: l.id,
  empresaId: l.empresa_id,
  funilId: l.funil_id,
  nome: l.nome,
  ligada: l.ligada,
  gatilho: l.gatilho,
  passos: l.passos,
  opcoes: {
    parar_se_equipe_responder: l.opcoes?.parar_se_equipe_responder ?? true,
    parar_se_sair_da_etapa: l.opcoes?.parar_se_sair_da_etapa ?? false,
    respeitar_limites: l.opcoes?.respeitar_limites ?? false,
  },
  criadaPor: l.criada_por,
  criadaEm: l.criada_em,
  atualizadaEm: l.atualizada_em,
  ligadaEm: l.ligada_em,
});
const COLUNAS_AUTOMACAO = 'id::text, empresa_id, funil_id::text, nome, ligada, gatilho, passos, opcoes, criada_por, criada_em, atualizada_em, ligada_em';

interface LinhaExecucao {
  id: string;
  automacao_id: string;
  conversa_id: string;
  chave: string;
  status: StatusExecucao;
  fila: Passo[];
  feitos: number;
  profundidade: number;
  teste: boolean;
  proxima_em: Date;
  reservada_ate: Date | null;
  log: RegistroPasso[];
  erro: string | null;
  criada_em: Date;
  atualizada_em: Date;
}
const paraExecucao = (l: LinhaExecucao): Execucao => ({
  id: l.id,
  automacaoId: l.automacao_id,
  conversaId: l.conversa_id,
  chave: l.chave,
  status: l.status,
  fila: l.fila,
  feitos: l.feitos,
  profundidade: l.profundidade,
  teste: l.teste,
  proximaEm: l.proxima_em,
  reservadaAte: l.reservada_ate,
  log: l.log,
  erro: l.erro,
  criadaEm: l.criada_em,
  atualizadaEm: l.atualizada_em,
});
const COLUNAS_EXECUCAO =
  'id::text, automacao_id::text, conversa_id::text, chave, status, fila, feitos, profundidade, teste, proxima_em, reservada_ate, log, erro, criada_em, atualizada_em';

export class ArmazemAutomacoesPostgres implements ArmazemAutomacoes {
  constructor(private readonly pool: pg.Pool) {}

  async listar(empresaId: string) {
    const { rows } = await this.pool.query<LinhaAutomacao>(`select ${COLUNAS_AUTOMACAO} from sintonia.automacoes where empresa_id = $1`, [empresaId]);
    return rows.map(paraAutomacao);
  }
  async buscar(id: string) {
    if (!UUID.test(id)) return undefined;
    const { rows } = await this.pool.query<LinhaAutomacao>(`select ${COLUNAS_AUTOMACAO} from sintonia.automacoes where id = $1`, [id]);
    return rows[0] ? paraAutomacao(rows[0]) : undefined;
  }
  async salvar(a: Automacao) {
    await this.pool.query(
      `insert into sintonia.automacoes (id, empresa_id, funil_id, nome, ligada, gatilho, passos, opcoes, criada_por, criada_em, atualizada_em, ligada_em)
       values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)
       on conflict (id) do update set funil_id = excluded.funil_id, nome = excluded.nome, ligada = excluded.ligada,
         gatilho = excluded.gatilho, passos = excluded.passos, opcoes = excluded.opcoes, atualizada_em = excluded.atualizada_em, ligada_em = excluded.ligada_em`,
      [a.id, a.empresaId, a.funilId, a.nome, a.ligada, JSON.stringify(a.gatilho), JSON.stringify(a.passos), JSON.stringify(a.opcoes), a.criadaPor, a.criadaEm, a.atualizadaEm, a.ligadaEm ?? null],
    );
  }
  async apagar(id: string) {
    await this.pool.query('delete from sintonia.automacoes where id = $1', [id]);
  }
  async apagarDoFunil(funilId: string) {
    await this.pool.query('delete from sintonia.automacoes where funil_id = $1', [funilId]);
  }
  async criarExecucao(e: Execucao) {
    const r = await this.pool.query(
      `insert into sintonia.automacao_execucoes (id, automacao_id, conversa_id, chave, status, fila, feitos, profundidade, teste, proxima_em, reservada_ate, log, erro, criada_em, atualizada_em)
       values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15)
       on conflict do nothing`,
      [e.id, e.automacaoId, e.conversaId, e.chave, e.status, JSON.stringify(e.fila), e.feitos, e.profundidade, e.teste, e.proximaEm, e.reservadaAte, JSON.stringify(e.log), e.erro, e.criadaEm, e.atualizadaEm],
    );
    return (r.rowCount ?? 0) > 0;
  }
  async salvarExecucao(e: Execucao) {
    await this.pool.query(
      `update sintonia.automacao_execucoes set status = $2, fila = $3, feitos = $4, proxima_em = $5, reservada_ate = $6, log = $7, erro = $8, atualizada_em = $9
        where id = $1`,
      [e.id, e.status, JSON.stringify(e.fila), e.feitos, e.proximaEm, e.reservadaAte, JSON.stringify(e.log), e.erro, e.atualizadaEm],
    );
  }
  async execucao(id: string) {
    if (!UUID.test(id)) return undefined;
    const { rows } = await this.pool.query<LinhaExecucao>(`select ${COLUNAS_EXECUCAO} from sintonia.automacao_execucoes where id = $1`, [id]);
    return rows[0] ? paraExecucao(rows[0]) : undefined;
  }
  async execucoes(automacaoId: string, limite: number) {
    const { rows } = await this.pool.query<LinhaExecucao>(
      `select ${COLUNAS_EXECUCAO} from sintonia.automacao_execucoes where automacao_id = $1 order by criada_em desc, id limit $2`,
      [automacaoId, limite],
    );
    return rows.map(paraExecucao);
  }
  async ativasDaConversa(conversaId: string) {
    const { rows } = await this.pool.query<LinhaExecucao>(
      `select ${COLUNAS_EXECUCAO} from sintonia.automacao_execucoes where conversa_id = $1 and status in ('pendente', 'rodando') order by criada_em`,
      [conversaId],
    );
    return rows.map(paraExecucao);
  }
  async reivindicar(agora: Date, reservaAte: Date, o: { conversaId?: string; limite: number }) {
    // "skip locked": dois processos nunca pegam a mesma execução.
    const { rows } = await this.pool.query<LinhaExecucao>(
      `update sintonia.automacao_execucoes set status = 'rodando', reservada_ate = $2, atualizada_em = $1
        where id in (
          select id from sintonia.automacao_execucoes
           where ((status = 'pendente' and proxima_em <= $1) or (status = 'rodando' and reservada_ate < $1))
             and ($3::uuid is null or conversa_id = $3::uuid)
           order by proxima_em, criada_em
           limit $4
           for update skip locked)
       returning ${COLUNAS_EXECUCAO}`,
      [agora, reservaAte, o.conversaId ?? null, o.limite],
    );
    return rows.map(paraExecucao).sort((a, b) => a.proximaEm.getTime() - b.proximaEm.getTime() || a.criadaEm.getTime() - b.criadaEm.getTime());
  }
  async paradas(automacaoId: string, funilId: string, tagId: string, ate: Date, limite: number, depoisDe?: Date) {
    const { rows } = await this.pool.query<{ conversa_id: string; marcada_em: Date }>(
      `select ct.conversa_id::text, ct.marcada_em
         from sintonia.conversa_tags ct
        where ct.funil_id = $2 and ct.tag_id = $3 and ct.marcada_em <= $4 and ($6::timestamptz is null or ct.marcada_em > $6)
          -- Conversas de demonstração (src/demo) nunca são "paradas": o motor não age sobre elas sozinho.
          and not exists (select 1 from sintonia.demo_registros d where d.tipo = 'conversa' and d.chave = ct.conversa_id::text)
          -- reorganizar-funil: a reorganização com a IA pôs aqui em silêncio (enquanto a marcação for a mesma, nada dispara).
          and not exists (select 1 from sintonia.reorganizacao_marcas rm where rm.conversa_id = ct.conversa_id and rm.tag_id = ct.tag_id and rm.marcada_em = ct.marcada_em)
          and not exists (
            select 1 from sintonia.automacao_execucoes e
             where e.automacao_id = $1 and e.conversa_id = ct.conversa_id
               and (e.chave = 'parada:' || ct.tag_id::text || ':' || to_char(ct.marcada_em at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
                    or (e.status in ('pendente', 'rodando') and not e.teste)))
        order by ct.marcada_em
        limit $5`,
      [automacaoId, funilId, tagId, ate, limite, depoisDe ?? null],
    );
    return rows.map((r) => ({ conversaId: r.conversa_id, desde: r.marcada_em }));
  }
  async semResposta(q: ConsultaSemResposta) {
    // marco = início da espera: a mensagem da cliente sem resposta (equipe) ou a última da loja sem retorno (cliente).
    const { rows } = await this.pool.query<{ id: string; chave: string }>(
      `with x as (
         select c.id, c.ultima_mensagem_cliente as cl, greatest(c.ultima_mensagem_equipe, c.ultima_mensagem_ia) as loja
           from sintonia.conversas c
          where c.empresa_id = $2 and c.arquivada_em is null /* trocar-numero */
            and (case when $3 = 'equipe' then c.ultima_mensagem_cliente between $5 and $4
                      else greatest(c.ultima_mensagem_equipe, c.ultima_mensagem_ia) between $5 and $4 end)
       ), y as (
         select id, 'semresp:' || $3 || ':' || coalesce(to_char(cl at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'), 'nunca') as chave
           from x
          where case when $3 = 'equipe' then loja is null or loja < cl else cl is null or cl < loja end
       )
       select y.id::text, y.chave from y
        where not exists (select 1 from sintonia.demo_registros d where d.tipo = 'conversa' and d.chave = y.id::text)
          and not exists (select 1 from sintonia.automacao_execucoes e
                           where e.automacao_id = $1 and e.conversa_id = y.id and (e.chave = y.chave or (e.status in ('pendente', 'rodando') and not e.teste)))
        limit $6`,
      [q.automacaoId, q.empresaId, q.quem, q.ate, q.desde, q.limite],
    );
    return rows.map((r) => ({ conversaId: r.id, chave: r.chave }));
  }
  async registrarEnvio(conversaId: string, em: Date) {
    await this.pool.query('insert into sintonia.automacao_envios (conversa_id, em) values ($1, $2)', [conversaId, em]);
  }
  async contarEnvios(conversaId: string, desde: Date) {
    const { rows } = await this.pool.query<{ n: number }>('select count(*)::int as n from sintonia.automacao_envios where conversa_id = $1 and em >= $2', [
      conversaId,
      desde,
    ]);
    return rows[0]?.n ?? 0;
  }
  async objetivo(conversaId: string) {
    const { rows } = await this.pool.query<{ objetivo: string; ate: Date; automacao_id: string | null }>(
      'select objetivo, ate, automacao_id::text from sintonia.conversa_objetivos where conversa_id = $1',
      [conversaId],
    );
    return rows[0] ? { objetivo: rows[0].objetivo, ate: rows[0].ate, automacaoId: rows[0].automacao_id } : undefined;
  }
  async definirObjetivo(conversaId: string, o: { objetivo: string; desde: Date; ate: Date; automacaoId: string } | null) {
    if (!o) {
      await this.pool.query('delete from sintonia.conversa_objetivos where conversa_id = $1', [conversaId]);
      return;
    }
    await this.pool.query(
      `insert into sintonia.conversa_objetivos (conversa_id, objetivo, automacao_id, desde, ate) values ($1, $2, $3, $4, $5)
       on conflict (conversa_id) do update set objetivo = excluded.objetivo, automacao_id = excluded.automacao_id, desde = excluded.desde, ate = excluded.ate`,
      [conversaId, o.objetivo, o.automacaoId, o.desde, o.ate],
    );
  }
  async config(empresaId: string) {
    const { rows } = await this.pool.query<{ limite_diario: number }>('select limite_diario from sintonia.automacoes_config where empresa_id = $1', [empresaId]);
    return rows[0] ? { limiteDiario: rows[0].limite_diario } : { ...CONFIG_PADRAO };
  }
  async salvarConfig(empresaId: string, c: ConfigAutomacoes, por: string) {
    await this.pool.query(
      `insert into sintonia.automacoes_config (empresa_id, limite_diario, atualizada_em, atualizada_por) values ($1, $2, now(), $3)
       on conflict (empresa_id) do update set limite_diario = excluded.limite_diario, atualizada_em = now(), atualizada_por = excluded.atualizada_por`,
      [empresaId, c.limiteDiario, por],
    );
  }
}

// ---------------------------------------------------------------- motor

/**
 * api-oficial: identificação de uma mensagem da automação para ligar a um modelo: "automacao:<id>:<n>", n = a ordem
 * dela entre as mensagens da automação (contando as de dentro das condições). Achada pelo texto do passo.
 */
export function finalidadeDaMensagem(a: Pick<Automacao, 'id' | 'passos'>, p: Extract<Passo, { tipo: 'enviar_mensagem' }>): string {
  const msgs = [...percorrer(a.passos)].map((x) => x.passo).filter((x): x is Extract<Passo, { tipo: 'enviar_mensagem' }> => x.tipo === 'enviar_mensagem');
  const n = msgs.findIndex((x) => x === p || (x.texto === p.texto && (x.ia_objetivo ?? '') === (p.ia_objetivo ?? '')));
  return `automacao:${a.id}:${Math.max(0, n)}`;
}

/** api-oficial: as mensagens de uma automação (para a tela ligar cada uma a um modelo). */
export function mensagensDaAutomacao(a: Pick<Automacao, 'id' | 'passos'>): Array<{ finalidade: string; n: number; texto: string }> {
  return [...percorrer(a.passos)]
    .map((x) => x.passo)
    .filter((x): x is Extract<Passo, { tipo: 'enviar_mensagem' }> => x.tipo === 'enviar_mensagem')
    .map((x, n) => ({ finalidade: `automacao:${a.id}:${n}`, n, texto: x.texto }));
}

/** O que a Sintonia oferece às automações (tudo já sob a trava da conversa, menos reavaliar). */
export interface SintoniaParaAutomacoes {
  comConversa<T>(conversaId: string, fn: (c: Conversa) => Promise<T>): Promise<T | undefined>;
  reavaliar(conversaId: string): Promise<void>;
  /** api-oficial: `op.finalidade` = modelo aprovado ligado a esta mensagem (sai fora da janela de 24 h no número oficial). */
  enviarAutomatico(c: Conversa, texto: string, autorNome: string, op?: { finalidade?: string; valores?: Record<string, string | null | undefined>; daIa?: boolean }): Promise<string>;
  canalDa(c: Conversa): CanalWhatsApp['tipo'];
  /** api-oficial: número oficial com a janela de 24 h fechada. Sem isto, vale a conta antiga (24 h da última mensagem). */
  precisaModelo?(c: Conversa): boolean;
  trocarDonaSobTrava(c: Conversa, para: { id: string; nome: string } | null, por: { id?: string; nome: string }, motivo: string): Promise<void>;
}

export interface OpcoesAutomacoes {
  armazem: ArmazemAutomacoes;
  repo: Repositorio;
  empresaId: string;
  /** Pode ser preenchida depois (a Sintonia é criada com os ganchos destas automações). */
  sintonia: () => SintoniaParaAutomacoes;
  funis: Funis;
  tags: Tags;
  contas?: Contas;
  agora?: () => Date;
  log?: (msg: string, extra?: unknown) => void;
  /** Transmissões (disparo em massa): passo "enviar_transmissao". Pode ser preenchida depois. */
  transmissoes?: () => { adicionarConversa(transmissaoId: string, c: Conversa, origem: string): Promise<{ entrou: boolean; motivo?: string }> } | undefined;
  /** Quantas automações podem disparar em cadeia (uma disparando a outra). Padrão 3. */
  maxEncadeamento?: number;
  /** E-mail marketing (passo "enviar e-mail"). Sem ele, o passo para com erro explicado. */
  email?: EmailParaAutomacoes;
  /** Gatilhos de calendário (aniversário, X dias após comparecer): quem casa hoje. */
  calendario?: CalendarioAutomacoes;
  /** Variáveis da empresa para as mensagens (ex.: {link_avaliacao} da pesquisa de satisfação). */
  variaveis?: () => Promise<Record<string, string>>;
  /** etapa-entrada: passo "criar_tarefa" (Agenda › Rotina, o mesmo caminho da IA). Pode ser preenchida depois. */
  tarefas?: () => TarefasParaAutomacoes | undefined;
  /** etapa-entrada: passo "distribuir_rodizio" (src/rodizio). Pode ser preenchida depois. */
  rodizio?: () => { pedir(conversaId: string): void } | undefined;
  /** etapa-entrada: passo "pesquisa_nps" (src/nps). Pode ser preenchida depois. */
  nps?: () => { enviarDeAutomacao(c: Conversa): Promise<{ ok: true; detalhe: string } | { ok: false; motivo: string }> } | undefined;
  /**
   * pos-venda: "a IA escreve com este objetivo" no passo enviar_mensagem. Devolve o texto, ou undefined quando a IA
   * está desligada/pausada (aí vai o texto de reserva do passo).
   */
  escreverComIa?: (c: Conversa, objetivo: string) => Promise<string | undefined>;
  /** pos-venda: limite de mensagens por cliente em 7 dias (o do Follow-up). Sem ele, só vale o limite do dia. */
  limiteSemana?: () => Promise<number>;
  /** pos-venda: mensagens de follow-up que a conversa recebeu desde `desde` (somam no limite da semana). */
  enviadosFollowup?: (conversaId: string, desde: Date) => Promise<number>;
  /** pos-venda: a cliente pediu para não receber mensagens (lista das transmissões). */
  descadastrado?: (telefone: string) => Promise<boolean>;
  /** pos-venda: põe a cliente na lista de quem não quer receber mensagens. */
  descadastrar?: (telefone: string, motivo: string) => Promise<void>;
}

/** etapa-entrada: tarefa para a equipe (src/ai/crm-ia.ts: criarTarefa). Sem dona na conversa, vai para a gestão. */
export interface TarefasParaAutomacoes {
  criarTarefa(c: Conversa, t: { titulo: string; descricao: string; venceEm: Date | null; prioridade: 'baixa' | 'normal' | 'alta' }): Promise<{ responsavel: string }>;
}

/** O que o e-mail marketing oferece às automações (src/email). */
export interface EmailParaAutomacoes {
  modeloExiste(id: string): Promise<boolean>;
  deAutomacao(p: { conversa: Conversa; modeloId: string; chave: string }): Promise<{ ok: true; detalhe: string } | { ok: false; motivo: string }>;
}

/** Conversas que casam com os gatilhos de calendário agora. `chave` evita disparar duas vezes. */
export interface CalendarioAutomacoes {
  aniversariantes(agora: Date): Promise<Array<{ conversaId: string; chave: string }>>;
  compareceramHa(dias: number, agora: Date): Promise<Array<{ conversaId: string; chave: string }>>;
}

/** Contexto da execução em andamento: quem dispara de dentro dela herda a profundidade. */
interface Contexto {
  profundidade: number;
  teste: boolean;
}

/** Resultado de um passo. */
type Efeito = { seguir: true; reavaliar?: boolean } | { esperarAte: Date; repetir?: boolean } | { parar: 'cancelada' | 'erro'; motivo: string };

const RESERVA_MS = 5 * MIN;
const LIMITE_LOG = 200;

export class Automacoes {
  readonly empresaId: string;
  private readonly agora: () => Date;
  private readonly log: (msg: string, extra?: unknown) => void;
  private readonly contexto = new AsyncLocalStorage<Contexto>();
  private readonly emAndamento = new Set<Promise<unknown>>();
  private readonly maxEncadeamento: number;

  constructor(private readonly o: OpcoesAutomacoes) {
    this.empresaId = o.empresaId;
    this.agora = o.agora ?? (() => new Date());
    this.log = o.log ?? (() => {});
    this.maxEncadeamento = o.maxEncadeamento ?? 3;
  }

  // ---------- cadastro ----------

  async listar(): Promise<Automacao[]> {
    return (await this.o.armazem.listar(this.empresaId)).sort((a, b) => a.criadaEm.getTime() - b.criadaEm.getTime() || a.nome.localeCompare(b.nome, 'pt-BR'));
  }

  async exigir(id: string): Promise<Automacao> {
    const a = await this.o.armazem.buscar(id);
    if (!a || a.empresaId !== this.empresaId) throw new ErroAutomacao('Automação não encontrada.', 404);
    return a;
  }

  async criar(bruto: unknown, por: string): Promise<Automacao> {
    const d = AutomacaoNova.parse(bruto);
    const agora = this.agora();
    const a: Automacao = {
      id: randomUUID(),
      empresaId: this.empresaId,
      funilId: d.funilId ?? null,
      nome: d.nome,
      ligada: d.ligada,
      gatilho: d.gatilho,
      passos: d.passos,
      opcoes: d.opcoes,
      criadaPor: por,
      criadaEm: agora,
      atualizadaEm: agora,
      ligadaEm: d.ligada ? agora : null,
    };
    await this.validar(a);
    await this.o.armazem.salvar(a);
    return a;
  }

  /** Confere uma automação nova (formato, etapas, tags, pessoas) sem gravar: a Serena usa para a prévia. */
  async conferir(bruto: unknown): Promise<AutomacaoNova> {
    const d = AutomacaoNova.parse(bruto);
    const agora = this.agora();
    await this.validar({ id: 'previa', empresaId: this.empresaId, funilId: d.funilId ?? null, nome: d.nome, ligada: d.ligada, gatilho: d.gatilho, passos: d.passos, opcoes: d.opcoes, criadaPor: 'serena', criadaEm: agora, atualizadaEm: agora });
    return d;
  }

  async alterar(id: string, bruto: unknown): Promise<Automacao> {
    const atual = await this.exigir(id);
    const d = AutomacaoAlteracao.parse(bruto);
    const a: Automacao = {
      ...atual,
      nome: d.nome ?? atual.nome,
      funilId: d.funilId !== undefined ? d.funilId : atual.funilId,
      ligada: d.ligada ?? atual.ligada,
      gatilho: d.gatilho ?? atual.gatilho,
      passos: d.passos ?? atual.passos,
      opcoes: { ...atual.opcoes, ...Object.fromEntries(Object.entries(d.opcoes ?? {}).filter(([, v]) => v !== undefined)) },
      atualizadaEm: this.agora(),
    };
    // Ligou agora, ou trocou o gatilho de uma ligada: o prazo conta daqui (não pega quem já estava parado).
    if (a.ligada && (!atual.ligada || JSON.stringify(a.gatilho) !== JSON.stringify(atual.gatilho))) a.ligadaEm = this.agora();
    await this.validar(a);
    await this.o.armazem.salvar(a);
    return a;
  }

  async ligar(id: string, ligada: boolean): Promise<Automacao> {
    const a = await this.exigir(id);
    if (a.ligada === ligada) return a;
    if (ligada) await this.validar(a); // etapas/tags podem ter sido apagadas desde que foi criada
    const nova = { ...a, ligada, atualizadaEm: this.agora(), ...(ligada ? { ligadaEm: this.agora() } : {}) };
    await this.o.armazem.salvar(nova);
    return nova;
  }

  async apagar(id: string): Promise<void> {
    await this.exigir(id);
    await this.o.armazem.apagar(id);
  }

  async funilApagado(funilId: string): Promise<void> {
    await this.o.armazem.apagarDoFunil(funilId);
    // pos-venda: automações de outros funis que levavam para este (mover de etapa, "está no funil") são desligadas.
    for (const a of await this.o.armazem.listar(this.empresaId)) {
      if (!a.ligada) continue;
      const usa = [...percorrer(a.passos)].some(({ passo: p }) => (p.tipo === 'mover_etapa' && p.funilId === funilId) || (p.tipo === 'condicao' && p.se === 'no_funil' && p.valor === funilId));
      if (usa) await this.o.armazem.salvar({ ...a, ligada: false, atualizadaEm: this.agora() });
    }
  }

  async execucoes(id: string, limite = 50): Promise<Execucao[]> {
    await this.exigir(id);
    return this.o.armazem.execucoes(id, limite);
  }

  async config(): Promise<ConfigAutomacoes> {
    return this.o.armazem.config(this.empresaId);
  }
  async alterarConfig(c: ConfigAutomacoes, por: string): Promise<ConfigAutomacoes> {
    await this.o.armazem.salvarConfig(this.empresaId, c, por);
    return this.config();
  }

  /** Confere ids (funil, etapas, tags, pessoas) e limites. Recusa com 400 dizendo qual passo. */
  private async validar(a: Automacao): Promise<void> {
    const erro = (msg: string) => new ErroAutomacao(msg, 400);
    if (a.funilId) await this.o.funis.exigir(a.funilId).catch(() => Promise.reject(erro('Funil da automação não encontrado.')));
    const todas = await this.o.tags.listar();
    const tag = (id: string | undefined) => (id ? todas.find((t) => t.id === id) : undefined);
    const g = a.gatilho;
    if (g.tipo === 'entrou_na_etapa' || g.tipo === 'parada_na_etapa') {
      const e = tag(g.etapaId);
      if (!e?.funilId) throw erro('Gatilho: etapa não encontrada.');
      if (a.funilId && e.funilId !== a.funilId) throw erro('Gatilho: a etapa é de outro funil.');
    }
    if (g.tipo === 'tag_marcada' && !tag(g.tagId)) throw erro('Gatilho: tag não encontrada.');
    if (g.tipo === 'nota_nps' && g.min > g.max) throw erro('Gatilho: a nota mínima é maior que a máxima.');

    let n = 0;
    for (const { passo: p, nivel } of percorrer(a.passos)) {
      n++;
      const onde = `Passo ${n} (${p.tipo})`;
      if (n > LIMITE_PASSOS) throw erro(`Uma automação pode ter até ${LIMITE_PASSOS} passos.`);
      if (nivel >= PROFUNDIDADE_CONDICAO) throw erro(`${onde}: condições podem ficar no máximo ${PROFUNDIDADE_CONDICAO} níveis uma dentro da outra.`);
      if (p.tipo === 'mover_etapa') {
        const e = tag(p.etapaId);
        if (!e || e.funilId !== p.funilId) throw erro(`${onde}: etapa não encontrada neste funil.`);
      }
      if (p.tipo === 'marcar_tag' || p.tipo === 'desmarcar_tag') {
        const t = tag(p.tagId);
        if (!t) throw erro(`${onde}: tag não encontrada.`);
        if (p.tipo === 'desmarcar_tag' && t.chaveSistema) throw erro(`${onde}: toda conversa fica no funil do sistema; use mover_etapa.`);
      }
      if (p.tipo === 'atribuir' && p.usuarioId && this.o.contas) {
        const u = await this.o.contas.buscarPorId(p.usuarioId).catch(() => undefined);
        if (!u || u.empresaId !== this.empresaId || !u.ativo) throw erro(`${onde}: pessoa não encontrada ou inativa.`);
      }
      if (p.tipo === 'condicao') {
        if (p.se === 'tem_tag' && !tag(p.valor)) throw erro(`${onde}: escolha a tag em "valor".`);
        if (p.se === 'modo' && !MODOS.includes(p.valor as (typeof MODOS)[number])) throw erro(`${onde}: "valor" deve ser ia, copiloto ou humano.`);
        if (p.se === 'no_funil' && !(p.valor && (await this.o.funis.exigir(p.valor).then(() => true, () => false)))) throw erro(`${onde}: escolha o funil em "valor".`);
      }
      if (p.tipo === 'enviar_email' && this.o.email && !(await this.o.email.modeloExiste(p.modeloId))) throw erro(`${onde}: modelo de e-mail não encontrado.`);
    }
  }

  // ---------- disparos (chamados pelos ganchos, sob a trava da conversa: só registram) ----------

  /** Movimento de cartão: entrou_na_etapa e tag_marcada (etapa é tag). */
  async aoMover(m: MovimentoEtapa): Promise<void> {
    if (m.conversa.empresaId !== this.empresaId) return;
    if (m.de) await this.saiuDaEtapa(m.conversa, m.de);
    // reorganizar-funil: em silêncio só para o que esperava a saída da etapa; nada novo dispara.
    if (!m.para || m.silencioso) return;
    const para = m.para;
    await this.disparar(m.conversa, (g) => (g.tipo === 'entrou_na_etapa' && g.etapaId === para) || (g.tipo === 'tag_marcada' && g.tagId === para), `etapa:${para}:${randomUUID()}`);
  }

  /**
   * pos-venda: a conversa saiu da etapa: as execuções que esperam (pendentes) das automações com "parar se sair da
   * etapa" daquela etapa param já. As que estão rodando agora param na próxima volta (rodarSobTrava confere).
   */
  private async saiuDaEtapa(c: Conversa, etapaId: string): Promise<void> {
    const ativas = (await this.o.armazem.ativasDaConversa(c.id)).filter((e) => e.status === 'pendente' && !e.teste);
    if (!ativas.length) return;
    const porId = new Map((await this.o.armazem.listar(this.empresaId)).map((a) => [a.id, a]));
    for (const e of ativas) {
      const a = porId.get(e.automacaoId);
      if (a && this.etapaDoGatilho(a) === etapaId && a.opcoes.parar_se_sair_da_etapa) await this.encerrar(e, 'cancelada', 'A cliente saiu da etapa.');
    }
  }

  private etapaDoGatilho(a: Automacao): string | undefined {
    return a.gatilho.tipo === 'entrou_na_etapa' || a.gatilho.tipo === 'parada_na_etapa' ? a.gatilho.etapaId : undefined;
  }

  /**
   * pos-venda: a cliente pediu para não receber mais mensagens. Entra na lista (a mesma das transmissões) e todas as
   * execuções de automações de relacionamento (respeitar_limites) dela param. Devolve quantas pararam.
   */
  async pararRelacionamento(c: Conversa, motivo: string): Promise<number> {
    if (c.empresaId !== this.empresaId) return 0;
    await this.o.descadastrar?.(c.telefone, motivo).catch((x) => this.log('Falha ao registrar que a cliente não quer mensagens', String(x)));
    const porId = new Map((await this.o.armazem.listar(this.empresaId)).map((a) => [a.id, a]));
    let n = 0;
    for (const e of await this.o.armazem.ativasDaConversa(c.id)) {
      if (e.teste || !porId.get(e.automacaoId)?.opcoes.respeitar_limites) continue;
      await this.encerrar(e, 'cancelada', 'A cliente pediu para não receber mais mensagens.');
      n++;
    }
    await this.o.repo.registrarEvento({ tipo: 'automacao', conversaId: c.id, unidade: c.unidade, em: this.agora(), dados: { acao: 'nao_quer_mensagens', motivo, paradas: n } });
    return n;
  }

  /**
   * contato-equipe: a conversa foi para a Equipe: todas as execuções ativas dela param (sem descadastrar o telefone:
   * se voltar para Conversas, ela recebe de novo). Devolve quantas pararam.
   */
  async pararDaConversa(c: Conversa, motivo: string): Promise<number> {
    if (c.empresaId !== this.empresaId) return 0;
    let n = 0;
    for (const e of await this.o.armazem.ativasDaConversa(c.id)) {
      if (e.teste) continue;
      await this.encerrar(e, 'cancelada', motivo);
      n++;
    }
    return n;
  }

  /** Tag solta marcada. */
  async aoMarcarTag(c: Conversa, tag: Tag): Promise<void> {
    if (c.empresaId !== this.empresaId) return;
    await this.disparar(c, (g) => g.tipo === 'tag_marcada' && g.tagId === tag.id, `tag:${tag.id}:${randomUUID()}`);
  }

  /** Mensagem da cliente: nova_conversa (na primeira) e palavra_chave (o bot). */
  async mensagemCliente(c: Conversa, m: { texto: string; idExterno: string; primeira: boolean }): Promise<void> {
    if (c.empresaId !== this.empresaId) return;
    // pos-venda: "não quero mais receber mensagens" para as automações de relacionamento dela.
    if (pediuParaNaoReceber(m.texto)) await this.pararRelacionamento(c, `Respondeu "${m.texto.trim().slice(0, 60)}"`);
    if (m.primeira) await this.disparar(c, (g) => g.tipo === 'nova_conversa' && (!g.unidade || g.unidade === c.unidade), 'nova_conversa');
    await this.disparar(c, (g) => g.tipo === 'palavra_chave' && casaPalavra(m.texto, g.palavras, g.modo), `msg:${m.idExterno || randomUUID()}`);
    // automacao-vendas: qualquer mensagem da cliente.
    await this.disparar(c, (g) => g.tipo === 'mensagem_recebida' && (!g.unidade || g.unidade === c.unidade), `recebida:${m.idExterno || randomUUID()}`);
  }

  /**
   * automacao-vendas: eventos registrados (observarEventos no index): agendamento feito pela IA ou pela equipe e a
   * confirmação da cliente viram o gatilho "agendou". Quem registra está com a trava da conversa: aqui só se registra
   * a execução (ela roda quando a trava ficar livre, como os outros gatilhos).
   */
  aoEvento(e: Evento): Promise<void> {
    const p = this.agendouPorEvento(e);
    // Conta como "em andamento" (ocioso() espera), porque quem registra o evento não espera este gatilho.
    this.emAndamento.add(p);
    void p.finally(() => this.emAndamento.delete(p));
    return p;
  }

  private async agendouPorEvento(e: Evento): Promise<void> {
    if (!e.conversaId) return;
    if (e.dados?.externo === true) return; // ponte-rainha: agendamento lançado de fora não dispara automação
    let quando: Exclude<QuandoAgendou, 'qualquer'> | undefined;
    let chave = '';
    const d = e.dados ?? {};
    if (e.tipo === 'agendamento_ia' || e.tipo === 'agendamento_equipe') {
      quando = e.tipo === 'agendamento_ia' ? 'ia' : 'equipe';
      chave = `agendou:${String(d.trinksId ?? d.inicio ?? e.em.toISOString())}`;
    } else if (e.tipo === 'agendamento_sistema') {
      // trinks-presenca: marcado direto no sistema de agenda (src/funis/presenca-agenda.ts). Mesma chave do "agendou".
      quando = 'sistema';
      chave = `agendou:${String(d.trinksId ?? d.inicio ?? e.em.toISOString())}`;
    } else if (e.tipo === 'confirmacao' && d.status === 'confirmado' && d.silencio !== true) { /* confirmacao-presenca: confirmada em silêncio não dispara */
      quando = 'confirmou';
      chave = `confirmou:${String(d.agendamento ?? e.em.toISOString())}`;
    }
    if (!quando) return;
    try {
      const c = await this.o.repo.buscarConversa(e.conversaId);
      if (c) await this.agendou(c, quando, chave);
    } catch (x) {
      this.log('Falha no gatilho "agendou"', String(x));
    }
  }

  /** automacao-vendas: reunião marcada pelo link de agendamento online (src/reunioes), já ligada a uma conversa. */
  async aoAgendouOnline(conversaId: string, reuniaoId: string): Promise<void> {
    const c = await this.o.repo.buscarConversa(conversaId);
    if (c) await this.agendou(c, 'online', `reuniao:${reuniaoId}`);
  }

  private async agendou(c: Conversa, quando: Exclude<QuandoAgendou, 'qualquer'>, chave: string): Promise<void> {
    if (c.empresaId !== this.empresaId) return;
    await this.disparar(c, (g) => g.tipo === 'agendou' && (g.quando === quando || (g.quando === 'qualquer' && quando !== 'confirmou')), chave);
  }

  /** Atendimento finalizado (src/nps): gatilho atendimento_finalizado (com o filtro de motivos). */
  async aoFinalizar(c: Conversa, f: { id: string; motivo: string }): Promise<void> {
    if (c.empresaId !== this.empresaId) return;
    await this.disparar(c, (g) => g.tipo === 'atendimento_finalizado' && (!g.motivos.length || (g.motivos as string[]).includes(f.motivo)), `final:${f.id}`);
  }

  /** Nota da pesquisa de satisfação (src/nps): gatilho nota_nps (faixa de nota). */
  async aoNotaNps(c: Conversa, p: { id: string; nota: number }): Promise<void> {
    if (c.empresaId !== this.empresaId) return;
    await this.disparar(c, (g) => g.tipo === 'nota_nps' && p.nota >= g.min && p.nota <= g.max, `nps:${p.id}`);
  }

  /** A equipe respondeu: execuções com envio pendente (e a opção ligada) param. */
  async equipeRespondeu(c: Conversa): Promise<void> {
    const ativas = await this.o.armazem.ativasDaConversa(c.id);
    for (const e of ativas) {
      if (![...percorrer(e.fila)].some((x) => x.passo.tipo === 'enviar_mensagem')) continue;
      const a = await this.o.armazem.buscar(e.automacaoId);
      if (a && !a.opcoes.parar_se_equipe_responder) continue;
      await this.encerrar(e, 'cancelada', 'A equipe respondeu a conversa.');
    }
  }

  /** Objetivo do fluxo de IA, se a conversa está com a IA e ainda vale. */
  async objetivoIa(c: Conversa): Promise<string | undefined> {
    if (c.modo !== 'ia') return undefined;
    const o = await this.o.armazem.objetivo(c.id);
    if (!o || o.ate.getTime() <= this.agora().getTime()) return undefined;
    return o.objetivo;
  }

  private async disparar(c: Conversa, casa: (g: Gatilho) => boolean, chave: string): Promise<void> {
    const ctx = this.contexto.getStore();
    if (ctx?.teste) return; // "Testar" não dispara outras automações
    // pos-venda: as de relacionamento nunca rodam para grupos.
    const grupo = ehGrupo(c.telefone);
    const lista = (await this.o.armazem.listar(this.empresaId)).filter((a) => a.ligada && casa(a.gatilho) && !(grupo && a.opcoes.respeitar_limites));
    if (!lista.length) return;
    const profundidade = ctx ? ctx.profundidade + 1 : 0;
    if (profundidade > this.maxEncadeamento) {
      this.log('Automação não disparada: limite de encadeamento', { conversaId: c.id, automacoes: lista.map((a) => a.nome) });
      await this.o.repo.registrarEvento({
        tipo: 'falha',
        conversaId: c.id,
        unidade: c.unidade,
        em: this.agora(),
        dados: { etapa: 'automacao', erro: 'limite de encadeamento de automações', automacoes: lista.map((a) => a.id) },
      });
      return;
    }
    let criou = false;
    for (const a of lista) if (await this.novaExecucao(a, c.id, chave, profundidade, false)) criou = true;
    if (criou) this.rodarLogo(c.id);
  }

  private async novaExecucao(a: Automacao, conversaId: string, chave: string, profundidade: number, teste: boolean): Promise<Execucao | undefined> {
    const agora = this.agora();
    const e: Execucao = {
      id: randomUUID(),
      automacaoId: a.id,
      conversaId,
      chave,
      status: 'pendente',
      fila: copia(a.passos),
      feitos: 0,
      profundidade,
      teste,
      proximaEm: agora,
      reservadaAte: null,
      log: [{ em: agora.toISOString(), passo: 'inicio', ok: true, detalhe: teste ? 'Teste iniciado.' : `Disparada (${a.gatilho.tipo}).` }],
      erro: null,
      criadaEm: agora,
      atualizadaEm: agora,
    };
    return (await this.o.armazem.criarExecucao(e)) ? e : undefined;
  }

  /**
   * Roda as execuções prontas da conversa assim que a trava dela ficar livre (sem esperar aqui).
   * A trava é pedida JÁ (de forma síncrona): quem disparou ainda está com ela, e assim a automação roda
   * antes da IA pensar a resposta da mesma mensagem (o bot responde primeiro; a IA vê que já foi respondida).
   */
  private rodarLogo(conversaId: string): void {
    const p: Promise<unknown> = this.contexto.exit(() => this.rodarNaConversa(conversaId).catch((e) => this.log('Falha ao rodar automações', String(e))));
    this.emAndamento.add(p);
    void p.finally(() => this.emAndamento.delete(p));
  }

  /** Espera tudo que foi disparado terminar (testes e desligamento). */
  async ocioso(): Promise<void> {
    while (this.emAndamento.size) await Promise.allSettled([...this.emAndamento]);
  }

  /** Sob a trava da conversa: reserva as prontas (ou usa as já reservadas) e roda uma a uma. */
  private async rodarNaConversa(conversaId: string, jaReservadas?: Execucao[]): Promise<void> {
    const sintonia = this.o.sintonia();
    let reavaliar = false;
    const existe = await sintonia.comConversa(conversaId, async (c) => {
      const agora = this.agora();
      const lista = jaReservadas ?? (await this.o.armazem.reivindicar(agora, new Date(agora.getTime() + RESERVA_MS), { conversaId, limite: 20 }));
      for (const e of lista) if (await this.rodarSobTrava(e, c)) reavaliar = true;
      return true;
    });
    if (!existe) {
      for (const e of jaReservadas ?? []) await this.encerrar(e, 'cancelada', 'A conversa não existe mais.');
      return;
    }
    if (reavaliar) await sintonia.reavaliar(conversaId);
  }

  // ---------- relógio ----------

  /** Retoma "esperar"/"fora do horário" vencidos e execuções de um processo que caiu; dispara parada_na_etapa. */
  async tick(): Promise<void> {
    const agora = this.agora();
    for (const a of await this.o.armazem.listar(this.empresaId)) {
      if (a.ligada && this.o.calendario && (a.gatilho.tipo === 'aniversario' || a.gatilho.tipo === 'dias_apos_compareceu')) {
        try {
          const g = a.gatilho;
          const lista = g.tipo === 'aniversario' ? await this.o.calendario.aniversariantes(agora) : await this.o.calendario.compareceramHa(g.dias, agora);
          for (const x of lista) if (await this.novaExecucao(a, x.conversaId, x.chave, 0, false)) this.rodarLogo(x.conversaId);
        } catch (e) {
          this.log('Falha nos gatilhos de calendário', { automacao: a.id, erro: String(e) });
        }
        continue;
      }
      if (a.ligada && a.gatilho.tipo === 'sem_resposta') {
        try {
          const g = a.gatilho;
          for (const x of await this.semResposta(a, g.quem, new Date(agora.getTime() - g.minutos * MIN), g.minutos)) {
            if (await this.novaExecucao(a, x.conversaId, x.chave, 0, false)) this.rodarLogo(x.conversaId);
          }
        } catch (e) {
          this.log('Falha ao procurar conversas sem resposta', { automacao: a.id, erro: String(e) });
        }
        continue;
      }
      if (!a.ligada || a.gatilho.tipo !== 'parada_na_etapa') continue;
      const g = a.gatilho;
      try {
        const etapa = await this.o.tags.exigir(g.etapaId).catch(() => undefined);
        if (!etapa?.funilId) continue;
        const ate = new Date(agora.getTime() - g.horas * 3600_000);
        const lista = await this.o.armazem.paradas(a.id, etapa.funilId, etapa.id, ate, 100, new Date((a.ligadaEm ?? a.criadaEm).getTime() - g.horas * 3600_000));
        for (const p of lista) {
          if (await this.novaExecucao(a, p.conversaId, chaveParada(etapa.id, p.desde), 0, false)) this.rodarLogo(p.conversaId);
        }
      } catch (e) {
        this.log('Falha ao procurar conversas paradas', { automacao: a.id, erro: String(e) });
      }
    }
    await this.ocioso();
    for (let volta = 0; volta < 10; volta++) {
      const prontas = await this.o.armazem.reivindicar(agora, new Date(agora.getTime() + RESERVA_MS), { limite: 50 });
      if (!prontas.length) break;
      const porConversa = new Map<string, Execucao[]>();
      for (const e of prontas) porConversa.set(e.conversaId, [...(porConversa.get(e.conversaId) ?? []), e]);
      for (const [conversaId, lista] of porConversa) {
        await this.rodarNaConversa(conversaId, lista).catch((e) => this.log('Falha ao retomar automações', { conversaId, erro: String(e) }));
      }
      await this.ocioso();
    }
  }

  /** automacao-vendas: quem está em silêncio para o gatilho "sem resposta" (banco ou, na memória, o repositório). */
  private async semResposta(a: Automacao, quem: 'equipe' | 'cliente', ate: Date, minutos: number): Promise<Array<{ conversaId: string; chave: string }>> {
    // Religada: quem já tinha estourado a espera com ela desligada não entra.
    const desde = new Date(Math.max(a.criadaEm.getTime(), (a.ligadaEm ?? a.criadaEm).getTime() - minutos * MIN));
    const q: ConsultaSemResposta = { automacaoId: a.id, empresaId: this.empresaId, quem, ate, desde, limite: 100 };
    if (this.o.armazem.semResposta) return this.o.armazem.semResposta(q);
    const r: Array<{ conversaId: string; chave: string }> = [];
    for (const c of await this.o.repo.listarConversas({ empresaId: this.empresaId })) {
      const chave = chaveSemResposta(c, quem, ate, desde);
      if (chave) r.push({ conversaId: c.id, chave });
      if (r.length >= q.limite) break;
    }
    return r;
  }

  // ---------- testar ----------

  /**
   * Roda a automação agora na conversa (ligada ou não, sem olhar o gatilho) e devolve o que aconteceu.
   * No teste, "esperar" não espera, o horário da loja e o limite diário são só anotados, e outras automações não disparam.
   */
  async testar(id: string, conversaId: string): Promise<Execucao> {
    const a = await this.exigir(id);
    const e = await this.novaExecucao(a, conversaId, `teste:${randomUUID()}`, 0, true);
    if (!e) throw new ErroAutomacao('Não foi possível iniciar o teste.', 409);
    e.status = 'rodando';
    e.reservadaAte = new Date(this.agora().getTime() + RESERVA_MS);
    await this.o.armazem.salvarExecucao(e);
    await this.rodarNaConversa(conversaId, [e]);
    await this.ocioso();
    return (await this.o.armazem.execucao(e.id)) ?? e;
  }

  // ---------- execução ----------

  private anotar(e: Execucao, passo: RegistroPasso['passo'], ok: boolean, detalhe: string): void {
    e.log.push({ em: this.agora().toISOString(), passo, ok, detalhe });
    if (e.log.length > LIMITE_LOG) e.log.splice(1, e.log.length - LIMITE_LOG);
  }

  private async encerrar(e: Execucao, status: 'concluida' | 'cancelada' | 'erro', motivo?: string): Promise<void> {
    e.status = status;
    e.reservadaAte = null;
    e.atualizadaEm = this.agora();
    if (status !== 'concluida') e.erro = motivo ?? null;
    this.anotar(e, 'fim', status === 'concluida', motivo ?? 'Concluída.');
    await this.o.armazem.salvarExecucao(e);
  }

  /**
   * Roda uma execução já reservada (status "rodando"), já sob a trava da conversa, até acabar, esperar ou parar.
   * Devolve true se a IA precisa pensar de novo depois (modo/objetivo mudou).
   */
  private async rodarSobTrava(reservada: Execucao, c: Conversa): Promise<boolean> {
    const a = await this.o.armazem.buscar(reservada.automacaoId);
    // Pode ter sido cancelada (a equipe respondeu) enquanto esperava a trava.
    const e = await this.o.armazem.execucao(reservada.id);
    if (!a || !e || e.status !== 'rodando') return false;
    if (!a.ligada && !e.teste) {
      await this.encerrar(e, 'cancelada', 'A automação foi desligada.');
      return false;
    }
    // pos-venda: grupo nunca recebe as de relacionamento; quem saiu da etapa do gatilho não segue nas esperas.
    if (!e.teste && a.opcoes.respeitar_limites && ehGrupo(c.telefone)) {
      await this.encerrar(e, 'cancelada', 'Conversa de grupo: automação de relacionamento não roda em grupo.');
      return false;
    }
    const etapaGatilho = this.etapaDoGatilho(a);
    if (!e.teste && a.opcoes.parar_se_sair_da_etapa && etapaGatilho && !(await this.o.tags.temTag(c.id, etapaGatilho))) {
      await this.encerrar(e, 'cancelada', 'A cliente saiu da etapa.');
      return false;
    }
    let reavaliar = false;
    // pos-venda: depois de uma espera (≥ 1 min) a cadeia recomeça do zero: o limite de encadeamento é contra laços
    // instantâneos, e um caminho de etapas com esperas (30 dias, 60, 90…) não é laço.
    const esperou = e.proximaEm.getTime() - e.criadaEm.getTime() >= MIN;
    const ctx: Contexto = { profundidade: esperou ? 0 : e.profundidade, teste: e.teste };
    await this.contexto.run(ctx, async () => {
      while (e.fila.length) {
        const passo = e.fila.shift()!;
        e.feitos++;
        e.atualizadaEm = this.agora();
        // A fila é gravada sem o passo ANTES de executá-lo: se o processo cair no meio, o passo não repete
        // (melhor perder um envio do que mandar duas vezes para a cliente).
        await this.o.armazem.salvarExecucao(e);
        let efeito: Efeito;
        try {
          efeito = await this.executarPasso(a, e, c, passo);
        } catch (erro) {
          efeito = { parar: 'erro', motivo: (erro as Error).message || String(erro) };
        }
        await this.o.repo.salvarConversa(c);
        if ('parar' in efeito) {
          await this.encerrar(e, efeito.parar, efeito.motivo);
          return;
        }
        if ('esperarAte' in efeito) {
          if (efeito.repetir) {
            e.fila.unshift(passo);
            e.feitos--;
          }
          e.status = 'pendente';
          e.proximaEm = efeito.esperarAte;
          e.reservadaAte = null;
          e.atualizadaEm = this.agora();
          await this.o.armazem.salvarExecucao(e);
          return;
        }
        if (efeito.reavaliar) reavaliar = true;
      }
      await this.encerrar(e, 'concluida');
    });
    return reavaliar;
  }

  private async executarPasso(a: Automacao, e: Execucao, c: Conversa, p: Passo): Promise<Efeito> {
    const agora = this.agora();
    const sintonia = this.o.sintonia();
    const por = { nome: `Automação: ${a.nome}`, id: null };
    const evento = (acao: string, dados: Record<string, unknown> = {}) =>
      this.o.repo.registrarEvento({ tipo: 'automacao', conversaId: c.id, unidade: c.unidade, em: agora, dados: { automacaoId: a.id, execucaoId: e.id, acao, teste: e.teste, ...dados } });
    const unidade = unidadeDe(c.unidade);

    switch (p.tipo) {
      case 'enviar_mensagem': {
        if (p.so_no_horario && !estaAberta(unidade, agora)) {
          const abre = proximaAbertura(unidade, agora);
          if (e.teste) this.anotar(e, p.tipo, true, `Fora do horário da loja (no teste, envia assim mesmo; de verdade esperaria ${abre ? `até ${dataISO(abre)} ${horaHHmm(abre)}` : 'a abertura'}).`);
          else {
            if (!abre) return { parar: 'erro', motivo: 'A unidade não tem horário de atendimento para enviar.' };
            this.anotar(e, p.tipo, true, `Fora do horário da loja: envio marcado para ${dataISO(abre)} às ${horaHHmm(abre)}.`);
            return { esperarAte: abre, repetir: true };
          }
        }
        const relacionamento = a.opcoes.respeitar_limites;
        if (!e.teste && relacionamento && (await this.o.descadastrado?.(c.telefone).catch(() => false))) {
          return { parar: 'cancelada', motivo: 'A cliente pediu para não receber mais mensagens.' };
        }
        if (!e.teste) {
          const { limiteDiario } = await this.config();
          const d = partesBahia(agora);
          const enviadas = await this.o.armazem.contarEnvios(c.id, bahia(d.ano, d.mes, d.dia));
          if (enviadas >= limiteDiario) {
            // pos-venda: na de relacionamento a mensagem é pulada e o caminho (esperas, etapas) continua.
            if (!relacionamento) return { parar: 'cancelada', motivo: `Limite de ${limiteDiario} mensagem(ns) automática(s) por dia nesta conversa.` };
            this.anotar(e, p.tipo, false, `Mensagem pulada: limite de ${limiteDiario} mensagem(ns) automática(s) por dia nesta conversa.`);
            return { seguir: true };
          }
          if (relacionamento && this.o.limiteSemana) {
            const limite = await this.o.limiteSemana().catch(() => undefined);
            const desde = new Date(agora.getTime() - 7 * DIA);
            if (limite) {
              const semana = (await this.o.armazem.contarEnvios(c.id, desde)) + ((await this.o.enviadosFollowup?.(c.id, desde).catch(() => 0)) ?? 0);
              if (semana >= limite) {
                this.anotar(e, p.tipo, false, `Mensagem pulada: a cliente já recebeu ${semana} mensagem(ns) automática(s) nos últimos 7 dias (limite ${limite}, em Follow-up).`);
                return { seguir: true };
              }
            }
          }
        }
        const foraDaJanela = sintonia.precisaModelo ? sintonia.precisaModelo(c) : sintonia.canalDa(c) === 'meta' && agora.getTime() - (c.ultimaMensagemCliente?.getTime() ?? 0) > DIA;
        if (foraDaJanela) {
          // api-oficial: vai o modelo aprovado ligado a esta mensagem (Conexões › Modelos do WhatsApp oficial). Sem ele, para com o motivo.
          if (!sintonia.precisaModelo || e.teste) return { parar: 'erro', motivo: 'WhatsApp oficial: fora da janela de 24 h só com modelo aprovado pela Meta.' };
          try {
            await sintonia.enviarAutomatico(c, p.texto, `Automação: ${a.nome}`, { finalidade: finalidadeDaMensagem(a, p), valores: { nome: c.nome, unidade: unidade.nome, atendente: c.responsavelNome } });
          } catch (x) {
            return { parar: 'erro', motivo: (x as Error).message };
          }
          await this.o.armazem.registrarEnvio(c.id, agora);
          await evento('enviou', { modelo: true });
          this.anotar(e, p.tipo, true, 'Enviou o modelo aprovado (fora da janela de 24 h do WhatsApp oficial).');
          return { seguir: true };
        }
        const extras = (await this.o.variaveis?.().catch(() => undefined)) ?? {};
        if (p.texto.includes('{link_avaliacao}') && !extras.link_avaliacao) return { parar: 'erro', motivo: 'Falta o link de avaliação: preencha em Automações › Pesquisa de satisfação.' };
        let texto = preencher(p.texto, { nome: c.nome, unidade: unidade.nome, atendente: c.responsavelNome }, extras);
        // pos-venda: a IA escreve com o objetivo; sem IA (ou se falhar), vai o texto de reserva.
        let daIa = false;
        if (p.ia_objetivo && this.o.escreverComIa) {
          try {
            const ia = (await this.o.escreverComIa(c, preencher(p.ia_objetivo, { nome: c.nome, unidade: unidade.nome, atendente: c.responsavelNome }, extras)))?.trim();
            if (ia) {
              texto = ia;
              daIa = true;
            }
          } catch (x) {
            this.log('IA não escreveu a mensagem da automação; vai o texto de reserva', String(x));
          }
        }
        // pergunta-bonita: "---" da IA vira mensagens separadas
        if (daIa) await sintonia.enviarAutomatico(c, texto, `Automação: ${a.nome}`, { daIa: true });
        else await sintonia.enviarAutomatico(c, texto, `Automação: ${a.nome}`);
        await this.o.armazem.registrarEnvio(c.id, agora);
        await evento('enviou', { texto, ia: daIa });
        this.anotar(e, p.tipo, true, `${daIa ? 'Enviou (escrita pela IA)' : 'Enviou'}: "${texto}"`);
        return { seguir: true };
      }
      case 'esperar': {
        if (e.teste) {
          this.anotar(e, p.tipo, true, `Esperaria ${p.minutos} min (no teste não espera).`);
          return { seguir: true };
        }
        const ate = new Date(agora.getTime() + p.minutos * MIN);
        this.anotar(e, p.tipo, true, `Esperando ${p.minutos} min (até ${dataISO(ate)} ${horaHHmm(ate)}).`);
        return { esperarAte: ate };
      }
      case 'mudar_modo': {
        c.modo = p.modo;
        c.pausaIaAte = undefined;
        await evento('mudou_modo', { modo: p.modo });
        this.anotar(e, p.tipo, true, `Modo: ${p.modo}.`);
        return { seguir: true, reavaliar: p.modo !== 'humano' };
      }
      case 'fluxo_ia': {
        c.modo = 'ia';
        c.pausaIaAte = undefined;
        await this.o.armazem.definirObjetivo(c.id, { objetivo: p.objetivo, desde: agora, ate: new Date(agora.getTime() + p.dias * DIA), automacaoId: a.id });
        await evento('fluxo_ia', { objetivo: p.objetivo });
        this.anotar(e, p.tipo, true, `IA conduzindo com o objetivo: "${p.objetivo}".`);
        return { seguir: true, reavaliar: true };
      }
      case 'mover_etapa': {
        const r = await this.o.funis.moverSobTrava(c, p.funilId, p.etapaId, por, true);
        this.anotar(e, p.tipo, true, r.mudou ? 'Moveu de etapa.' : 'Já estava nesta etapa.');
        return { seguir: true };
      }
      case 'marcar_tag': {
        const tag = await this.o.tags.exigir(p.tagId);
        let mudou: boolean;
        if (tag.funilId) mudou = (await this.o.funis.moverSobTrava(c, tag.funilId, tag.id, por, true)).mudou;
        else mudou = (await this.o.tags.marcar(c, tag.id, por.nome)).mudou;
        if (mudou) await this.o.repo.registrarEvento({ tipo: 'tag_marcada', conversaId: c.id, unidade: c.unidade, em: agora, dados: { tagId: tag.id, nome: tag.nome, por: por.nome, porId: null } });
        this.anotar(e, p.tipo, true, mudou ? `Marcou "${tag.nome}".` : `"${tag.nome}" já estava marcada.`);
        return { seguir: true };
      }
      case 'desmarcar_tag': {
        const tag = await this.o.tags.exigir(p.tagId);
        let mudou = false;
        if (tag.funilId) {
          if (await this.o.tags.temTag(c.id, tag.id)) mudou = (await this.o.funis.moverSobTrava(c, tag.funilId, null, por, true)).mudou;
        } else mudou = (await this.o.tags.desmarcar(c, tag.id, por.nome)).mudou;
        if (mudou) await this.o.repo.registrarEvento({ tipo: 'tag_desmarcada', conversaId: c.id, unidade: c.unidade, em: agora, dados: { tagId: tag.id, nome: tag.nome, por: por.nome, porId: null } });
        this.anotar(e, p.tipo, true, mudou ? `Desmarcou "${tag.nome}".` : `"${tag.nome}" não estava marcada.`);
        return { seguir: true };
      }
      case 'atribuir': {
        if (p.unidade && p.unidade !== c.unidade) {
          this.anotar(e, p.tipo, true, `Pulado: a conversa não é da unidade ${unidadeDe(p.unidade).nome}.`);
          return { seguir: true };
        }
        if (!p.usuarioId) {
          await sintonia.trocarDonaSobTrava(c, null, { nome: por.nome }, 'automacao');
          this.anotar(e, p.tipo, true, 'Conversa sem dona.');
          return { seguir: true };
        }
        const alvo = this.o.contas ? await this.o.contas.buscarPorId(p.usuarioId).catch(() => undefined) : undefined;
        if (!alvo || !podeReceber(alvo, c)) {
          this.anotar(e, p.tipo, false, 'Pulado: a pessoa não está ativa ou não atende esta unidade.');
          return { seguir: true };
        }
        await sintonia.trocarDonaSobTrava(c, { id: alvo.id, nome: alvo.nome }, { nome: por.nome }, 'automacao');
        this.anotar(e, p.tipo, true, `Dona: ${alvo.nome}.`);
        return { seguir: true };
      }
      case 'lembrete_ligacao': {
        const quando = new Date(agora.getTime() + p.em_minutos * MIN);
        const texto = p.texto ? preencher(p.texto, { nome: c.nome, unidade: unidade.nome, atendente: c.responsavelNome }) : `Ligar (automação ${a.nome})`;
        await this.o.repo.registrarEvento({
          tipo: 'lembrete_ligacao',
          conversaId: c.id,
          unidade: c.unidade,
          em: agora,
          dados: { quando: quando.toISOString(), texto, automacaoId: a.id, automacaoNome: a.nome, teste: e.teste },
        });
        this.anotar(e, p.tipo, true, `Lembrete de ligação para ${dataISO(quando)} ${horaHHmm(quando)}.`);
        return { seguir: true };
      }
      case 'enviar_transmissao': {
        const t = this.o.transmissoes?.();
        if (!t) return { parar: 'erro', motivo: 'As transmissões não estão ligadas neste servidor.' };
        if (e.teste) {
          this.anotar(e, p.tipo, true, 'Entraria na transmissão (no teste não entra).');
          return { seguir: true };
        }
        const r = await t.adicionarConversa(p.transmissaoId, c, `automação: ${a.nome}`);
        await evento('transmissao', { transmissaoId: p.transmissaoId, entrou: r.entrou });
        this.anotar(e, p.tipo, r.entrou, r.entrou ? 'Entrou na fila da transmissão.' : `Não entrou na transmissão: ${r.motivo}`);
        return { seguir: true };
      }
      case 'enviar_email': {
        if (!this.o.email) return { parar: 'erro', motivo: 'E-mail marketing desligado neste servidor.' };
        if (e.teste) {
          this.anotar(e, p.tipo, true, 'Enviaria o e-mail do modelo (no teste não envia).');
          return { seguir: true };
        }
        const r = await this.o.email.deAutomacao({ conversa: c, modeloId: p.modeloId, chave: `auto:${e.id}:${e.feitos}` });
        if (!r.ok) {
          this.anotar(e, p.tipo, false, r.motivo);
          return { seguir: true };
        }
        await evento('email', { modeloId: p.modeloId });
        this.anotar(e, p.tipo, true, r.detalhe);
        return { seguir: true };
      }
      case 'criar_tarefa': {
        const t = this.o.tarefas?.();
        if (!t) return { parar: 'erro', motivo: 'As tarefas da equipe não estão ligadas neste servidor.' };
        const titulo = preencher(p.titulo, { nome: c.nome, unidade: unidade.nome, atendente: c.responsavelNome });
        if (e.teste) {
          this.anotar(e, p.tipo, true, `Criaria a tarefa "${titulo}" (no teste não cria).`);
          return { seguir: true };
        }
        const vence = new Date(agora.getTime() + p.em_minutos * MIN);
        try {
          const r = await t.criarTarefa(c, { titulo, descricao: `Criada pela automação "${a.nome}".`, venceEm: vence, prioridade: p.prioridade });
          await evento('tarefa', { titulo });
          this.anotar(e, p.tipo, true, `Tarefa "${titulo}" para ${r.responsavel} (vence ${dataISO(vence)} ${horaHHmm(vence)}).`);
        } catch (x) {
          this.anotar(e, p.tipo, false, `Tarefa não criada: ${(x as Error).message}`);
        }
        return { seguir: true };
      }
      case 'distribuir_rodizio': {
        const r = this.o.rodizio?.();
        if (!r) return { parar: 'erro', motivo: 'O rodízio de leads não está ligado neste servidor.' };
        if (e.teste) {
          this.anotar(e, p.tipo, true, 'Pediria ao rodízio uma pessoa para a conversa (no teste não pede).');
          return { seguir: true };
        }
        if (c.responsavelId) {
          this.anotar(e, p.tipo, true, `Pulado: a conversa já é de ${c.responsavelNome ?? 'alguém'}.`);
          return { seguir: true };
        }
        // O rodízio pega a trava da conversa: só fica pedido aqui e roda logo depois, por trás.
        r.pedir(c.id);
        this.anotar(e, p.tipo, true, 'Pedido ao rodízio de leads (vale se o rodízio da unidade estiver ligado e houver alguém disponível).');
        return { seguir: true };
      }
      case 'pesquisa_nps': {
        const n = this.o.nps?.();
        if (!n) return { parar: 'erro', motivo: 'A pesquisa de satisfação não está ligada neste servidor.' };
        if (e.teste) {
          this.anotar(e, p.tipo, true, 'Mandaria a pesquisa de satisfação (no teste não manda).');
          return { seguir: true };
        }
        const r = await n.enviarDeAutomacao(c);
        if (r.ok) await evento('pesquisa_nps', {});
        this.anotar(e, p.tipo, r.ok, r.ok ? r.detalhe : r.motivo);
        return { seguir: true };
      }
      case 'condicao': {
        let vale: boolean;
        if (p.se === 'cliente_respondeu') vale = (c.ultimaMensagemCliente?.getTime() ?? 0) > e.criadaEm.getTime();
        else if (p.se === 'tem_tag') vale = Boolean(p.valor) && (await this.o.tags.temTag(c.id, p.valor!));
        else if (p.se === 'modo') vale = c.modo === p.valor;
        else if (p.se === 'no_funil') vale = Boolean(p.valor) && (await this.o.funis.etapaNoFunil(c.id, p.valor!)) !== null;
        else vale = estaAberta(unidade, agora);
        const ramo = vale ? p.entao : p.senao;
        e.fila.unshift(...copia(ramo));
        this.anotar(e, p.tipo, true, `${p.se}${p.valor ? ` = ${p.valor}` : ''}: ${vale ? 'sim' : 'não'} (${ramo.length} passo(s)).`);
        return { seguir: true };
      }
    }
  }
}

/**
 * Liga tags ⇄ funis ⇄ automações e devolve os ganchos para a Sintonia.
 * Use o mesmo em produção (src/index.ts) e nos testes.
 */
export function ligarFunis(o: { tags: Tags; funis: Funis; automacoes?: Automacoes }): GanchosSintonia {
  const { tags, funis, automacoes } = o;
  tags.usarFunis(funis);
  if (automacoes) {
    funis.aoMover((m) => automacoes.aoMover(m), { tambemEmSilencio: true }); // reorganizar-funil: aoMover não dispara nada em silêncio
    funis.aoApagar((id) => automacoes.funilApagado(id));
    tags.aoMarcar((c, tag) => automacoes.aoMarcarTag(c, tag));
  }
  return {
    etapaMudou: (c, de, para, por, extra) => funis.etapaDoSistemaMudou(c, de, para, por, extra),
    mensagemCliente: async (c, m) => {
      await funis.garantirNoSistema(c);
      await automacoes?.mensagemCliente(c, m);
    },
    equipeRespondeu: async (c) => {
      await automacoes?.equipeRespondeu(c);
    },
    /* etapa-entrada: nos funis da empresa, a 1ª resposta da loja tira da "Entrada de leads". */
    lojaRespondeu: async (c, por) => {
      await funis.lojaRespondeu(c, por === 'ia' ? 'IA' : 'Equipe');
    },
    objetivoIa: async (c) => automacoes?.objetivoIa(c),
  };
}
