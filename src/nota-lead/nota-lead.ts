import type { Conversa } from '../domain.js';
import { ehGrupo } from '../relatorio-dia/calculo.js';
import type { Evento, Repositorio } from '../store/repositorio.js';
import { MIN } from '../util/tempo.js';
import type { RotinasUnicas } from '../util/rotina-unica.js';
import type { ArmazemNota } from './armazem.js';
import type { Avaliador } from './avaliador.js';
import { combinar, temperaturaPorRegra, type ParteIa } from './temperatura.js';
import { AlteracaoNota, calorDaNota, CALORES, ConfigNota, visivel, type Avaliacao, type Calor, type ConfigNota as TipoConfig, type NotaLead as Nota, type NotaVisivel } from './tipos.js';

/**
 * nota-lead (dono 30/11, modelo 4 "Chama e gelo"): a IA dá a cada conversa uma nota (0 a 100), o calor e o próximo passo.
 *
 * Quando avalia: depois que chega mensagem da cliente ou a loja responde (equipe ou IA), esperando `esperaMin` sem
 * mensagem nova (a espera recomeça a cada mensagem), no máximo `porDia` avaliações da IA por conversa por dia.
 * Só conversas abertas: nada de grupo, conversa arquivada pela empresa, juntada em outra ou finalizada (sem a cliente
 * escrever depois). Com a nota desligada, nada é marcado nem avaliado.
 *
 * Porteiros da IA (os mesmos do resto do sistema): `iaDisponivel()` = chave da IA e Serena não pausada; o cliente da
 * Anthropic que o index passa já mede o uso e pergunta ao plano antes de cada chamada (limite do plano = a chamada nem
 * sai); a guarda de custo por conversa (`custoEstourou`) também segura. Sem IA: com a reserva ligada, calor básico por
 * regra; sem a reserva, nada muda (nem erro).
 *
 * "Feito" marca o passo como feito e ele some; a avaliação seguinte pode trazer outro (o mesmo texto não volta).
 *
 * origem-temperatura (dono 01/12: "a temperatura não está mostrando em lugar nenhum"): além da IA, a TEMPERATURA POR
 * REGRA (src/nota-lead/temperatura.ts), sem IA e sem custo, ligada por padrão: tempo de resposta da cliente, perguntas
 * de preço/horário, dias sem responder, agendou, não quer. Recalcula na hora a cada mensagem (dela ou da loja), numa
 * passada leve a cada 5 min (esfriar com o tempo) e numa rodada inicial para todas as conversas abertas. A IA, quando
 * existe, refina (ver `combinar`). Nada disso manda mensagem nem dispara automação.
 */
export interface OpcoesNotaLead {
  empresaId: string;
  armazem: ArmazemNota;
  repo: Pick<Repositorio, 'buscarConversa' | 'mensagens'> & Partial<Pick<Repositorio, 'listarConversas'>>;
  avaliador?: Avaliador;
  iaDisponivel: () => boolean;
  custoEstourou?: (conversaId: string) => boolean;
  /** Última finalização de cada conversa (pesquisa de satisfação / Finalizar). */
  finalizadas?: (ids: string[]) => Promise<Map<string, Date>>;
  negocio?: () => string | undefined;
  /** Rodada inicial uma vez só (marca no banco). */
  rotinas?: RotinasUnicas;
  agora?: () => Date;
  log?: (msg: string, extra?: unknown) => void;
}

const GATILHOS = new Set<Evento['tipo']>(['mensagem_cliente', 'equipe_respondeu', 'ia_respondeu']);
const CACHE_CONFIG_MS = 5_000;
const POR_RODADA = 20;
/** Passada periódica da regra (esfriar com o tempo): a cada 5 min, até 150 conversas conferidas há mais de 1 hora. */
const PASSADA_MS = 5 * 60_000;
const PASSADA_IDADE_MS = 60 * 60_000;
const POR_PASSADA = 150;
/** Mensagens lidas para a regra (tempo de resposta e o que ela disse). */
const MENSAGENS_REGRA = 60;
/** Chave da rodada inicial (uma vez só por empresa). */
export const CHAVE_RODADA_TEMPERATURA = 'temperatura-inicial:2026-12-01';

/** Dia de Brasília/Bahia (UTC-3), para o limite diário. */
const diaDe = (d: Date) => new Date(d.getTime() - 3 * 3600_000).toISOString().slice(0, 10);
const igual = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

/** Só as chaves que vieram no corpo (o `.partial()` do zod devolve as outras com o padrão). */
export const soEnviados = <T extends object>(parse: T, bruto: unknown): Partial<T> =>
  Object.fromEntries(Object.entries(parse).filter(([k]) => bruto !== null && typeof bruto === 'object' && Object.prototype.hasOwnProperty.call(bruto, k))) as Partial<T>;

export type ResultadoAvaliacao = 'ia' | 'regra' | 'pulou' | 'limite' | 'sem_ia' | 'desligada';

export interface ResumoRodada {
  conversas: number;
  calculadas: number;
  quente: number;
  morno: number;
  frio: number;
}

export class NotaLead {
  private readonly agora: () => Date;
  private readonly log: (msg: string, extra?: unknown) => void;
  private cfg: { em: number; v: Promise<TipoConfig> } | undefined;
  private ultimaPassada = 0;

  constructor(private readonly o: OpcoesNotaLead) {
    this.agora = o.agora ?? (() => new Date());
    this.log = o.log ?? (() => {});
  }

  get empresaId() {
    return this.o.empresaId;
  }

  config(): Promise<TipoConfig> {
    if (!this.cfg || Date.now() - this.cfg.em > CACHE_CONFIG_MS) this.cfg = { em: Date.now(), v: this.o.armazem.config(this.o.empresaId) };
    return this.cfg.v;
  }

  async alterarConfig(bruto: unknown, por: string): Promise<TipoConfig> {
    // Só os campos que vieram: o zod preenche os padrões nos que faltam (e voltaria tudo ao padrão a cada mudança).
    const alt = soEnviados(AlteracaoNota.parse(bruto), bruto);
    const nova = ConfigNota.parse({ ...(await this.o.armazem.config(this.o.empresaId)), ...alt });
    await this.o.armazem.gravarConfig(this.o.empresaId, nova, por, this.agora());
    this.cfg = undefined;
    return nova;
  }

  /** IA ligada para a nota agora (sem isso, só a reserva por regra, se ligada). */
  iaLigada(): boolean {
    return Boolean(this.o.avaliador) && this.o.iaDisponivel();
  }

  /** Evento do repositório: mensagem nova → avaliar depois da espera. */
  async aoEvento(e: Evento): Promise<void> {
    if (!GATILHOS.has(e.tipo) || !e.conversaId) return;
    const c = await this.config();
    if (!c.ligado) return;
    await this.o.armazem.marcarPendente(this.o.empresaId, e.conversaId, e.em ?? this.agora());
    // origem-temperatura: a regra recalcula na hora (sem IA, sem custo); a IA vem depois da espera.
    if (this.regraLigada(c)) await this.calcular(e.conversaId, { ia: false }).catch((x) => this.log('Temperatura: falha ao recalcular', { conversaId: e.conversaId, erro: String(x) }));
  }

  /** Temperatura por regra ligada (o "calor básico sem IA" antigo também liga quando a IA está desligada). */
  private regraLigada(c: TipoConfig): boolean {
    return c.regra || (c.reservaSemIa && !this.iaLigada());
  }

  /** Relógio (30 s): avalia as conversas cuja espera venceu. */
  async tick(): Promise<number> {
    const c = await this.config();
    if (!c.ligado) return 0;
    const ate = new Date(this.agora().getTime() - c.esperaMin * MIN);
    const ids = await this.o.armazem.pegarPendentes(this.o.empresaId, ate, POR_RODADA);
    let feitas = 0;
    for (const id of ids) {
      try {
        const r = await this.avaliar(id);
        if (r === 'ia' || r === 'regra') feitas++;
      } catch (e) {
        this.log('Nota do lead: falha ao avaliar', { conversaId: id, erro: String(e) });
      }
    }
    await this.passada(c).catch((e) => this.log('Temperatura: falha na passada', String(e)));
    return feitas;
  }

  /** origem-temperatura: a cada 5 min, recalcula pela regra as mais antigas (esfria quem sumiu). Sem IA. */
  private async passada(c: TipoConfig): Promise<number> {
    const agora = this.agora().getTime();
    if (!this.regraLigada(c) || agora - this.ultimaPassada < PASSADA_MS) return 0;
    this.ultimaPassada = agora;
    const ids = await this.o.armazem.paraRecalcular(this.o.empresaId, new Date(agora - PASSADA_IDADE_MS), POR_PASSADA);
    let n = 0;
    for (const id of ids) {
      const r = await this.calcular(id, { ia: false }).catch(() => 'pulou' as const);
      if (r === 'regra') n++;
      else await this.o.armazem.tocarRegra(id, this.agora()).catch(() => undefined);
    }
    return n;
  }

  /**
   * origem-temperatura: rodada inicial, em silêncio: a temperatura por regra de todas as conversas abertas que ainda
   * não têm (sem IA). Uma vez só por empresa (marcada em rotinas_unicas). Devolve undefined se já tinha rodado.
   */
  async rodadaInicial(o: { pausaMs?: number; chave?: string } = {}): Promise<ResumoRodada | undefined> {
    const chave = `${o.chave ?? CHAVE_RODADA_TEMPERATURA}:${this.o.empresaId}`;
    const cfg = await this.config();
    if (!cfg.ligado || !this.regraLigada(cfg) || !this.o.repo.listarConversas) return undefined;
    if (this.o.rotinas && (await this.o.rotinas.feita(chave))) return undefined;
    const todas = (await this.o.repo.listarConversas({ empresaId: this.o.empresaId })).filter(
      (c) => c.empresaId === this.o.empresaId && !c.arquivadaEm && !c.juntadaEm && !ehGrupo(c.telefone) && c.ultimaMensagemCliente,
    );
    const r: ResumoRodada = { conversas: todas.length, calculadas: 0, quente: 0, morno: 0, frio: 0 };
    for (let i = 0; i < todas.length; i += 100) {
      const bloco = todas.slice(i, i + 100);
      const ja = await this.o.armazem.comRegra(bloco.map((c) => c.id));
      for (const c of bloco) {
        if (ja.has(c.id)) continue;
        if ((await this.calcular(c.id, { ia: false }).catch(() => 'pulou')) === 'regra') r.calculadas++;
      }
      if (o.pausaMs) await new Promise((x) => setTimeout(x, o.pausaMs));
    }
    const calores = await this.o.armazem.calores(todas.map((c) => c.id));
    for (const k of calores.values()) r[k]++;
    await this.o.rotinas?.marcar(chave, r);
    // Só contagens no log (nunca nomes, telefones ou textos).
    this.log('Temperatura: rodada inicial pronta', r);
    return r;
  }

  private async aberta(c: Conversa | undefined): Promise<boolean> {
    if (!c || c.empresaId !== this.o.empresaId || c.arquivadaEm || c.juntadaEm || ehGrupo(c.telefone)) return false;
    if (this.o.finalizadas) {
      const fim = (await this.o.finalizadas([c.id]).catch(() => new Map<string, Date>())).get(c.id);
      if (fim && (!c.ultimaMensagemCliente || fim.getTime() >= c.ultimaMensagemCliente.getTime())) return false;
    }
    return true;
  }

  /** Avalia uma conversa agora (o relógio chama depois da espera): a regra e, se der, a IA. */
  avaliar(conversaId: string): Promise<ResultadoAvaliacao> {
    return this.calcular(conversaId, { ia: true });
  }

  /** Recalcula só pela regra (sem IA, sem custo). */
  recalcularRegra(conversaId: string): Promise<ResultadoAvaliacao> {
    return this.calcular(conversaId, { ia: false });
  }

  private async calcular(conversaId: string, op: { ia: boolean }): Promise<ResultadoAvaliacao> {
    const cfg = await this.config();
    if (!cfg.ligado) return 'desligada';
    const c = await this.o.repo.buscarConversa(conversaId).catch(() => undefined);
    if (!(await this.aberta(c))) return 'pulou';
    const conversa = c!;
    const agora = this.agora();
    const dia = diaDe(agora);
    const comRegra = this.regraLigada(cfg);
    let usarIa = op.ia && this.iaLigada();
    if (!usarIa && !comRegra) return op.ia && !this.iaLigada() ? 'sem_ia' : 'pulou';
    let limite = false;
    if (usarIa) {
      if ((await this.o.armazem.avaliacoesNoDia(conversa.id, dia)) >= cfg.porDia || this.o.custoEstourou?.(conversa.id)) {
        usarIa = false;
        limite = true;
        if (!comRegra) return 'limite';
      }
    }
    const mensagens = await this.o.repo.mensagens(conversa.id, MENSAGENS_REGRA);
    if (!mensagens.some((m) => m.autor === 'cliente')) return 'pulou';
    const regra = comRegra ? temperaturaPorRegra({ conversa, mensagens, agora, cfg }) : undefined;
    // régua da data: Agendado/Finalizado não têm temperatura (já agendou): tira o ícone e não chama a IA.
    if (comRegra && !regra) {
      await this.o.armazem.apagar(conversa.id);
      return 'pulou';
    }
    let novaIa: Avaliacao | null = null;
    if (usarIa) novaIa = await this.o.avaliador!({ conversa, mensagens: mensagens.slice(-40), agora, negocio: this.o.negocio?.() }, { modelo: cfg.modelo });
    const antes = await this.o.armazem.obter(conversa.id);
    const ultima = mensagens.filter((m) => m.autor !== 'sistema').reduce<Date | undefined>((a, m) => (!a || m.em.getTime() > a.getTime() ? m.em : a), undefined);
    const ia: ParteIa | undefined = novaIa
      ? { nota: novaIa.nota, motivo: novaIa.motivo, em: agora }
      : antes?.iaNota !== null && antes?.iaNota !== undefined && antes.iaEm ? { nota: antes.iaNota, motivo: antes.iaMotivo ?? antes.motivo, em: antes.iaEm } : undefined;
    const r = combinar(regra, ia, ultima);
    if (!r) return limite ? 'limite' : 'pulou';
    // Próximo passo: o da IA que acabou de avaliar; o da IA ainda em dia (sem mensagem nova depois); senão o da regra.
    const iaEmDia = !novaIa && ia && antes?.passo && (!ultima || ia.em.getTime() >= ultima.getTime());
    const passo = novaIa ? { passo: novaIa.passo, quando: novaIa.quando } : iaEmDia ? { passo: antes!.passo, quando: antes!.passoQuando } : regra ? { passo: regra.passo, quando: regra.quando } : { passo: antes?.passo ?? '', quando: antes?.passoQuando ?? null };
    // "Feito" vale para aquele passo: o mesmo texto não volta; um passo novo aparece.
    const mesmoFeito = antes?.passoFeitoEm && igual(antes.passo, passo.passo);
    const nota: Nota = {
      conversaId: conversa.id,
      empresaId: this.o.empresaId,
      nota: r.nota,
      calor: calorDaNota(r.nota, cfg),
      motivo: r.motivo,
      passo: passo.passo,
      passoQuando: passo.quando,
      passoFeitoEm: mesmoFeito ? antes!.passoFeitoEm : null,
      passoFeitoPor: mesmoFeito ? antes!.passoFeitoPor : null,
      origem: r.deIa ? 'ia' : 'regra',
      avaliadaEm: agora,
      regraNota: regra?.nota ?? null,
      regraMotivo: regra?.motivo ?? null,
      regraEm: regra ? agora : (antes?.regraEm ?? null),
      respostaMin: regra?.respostaMin ?? antes?.respostaMin ?? null,
      iaNota: ia?.nota ?? null,
      iaMotivo: ia?.motivo ?? null,
      iaEm: ia?.em ?? null,
    };
    await this.o.armazem.salvar(nota, novaIa ? { dia } : null);
    return novaIa ? 'ia' : 'regra';
  }

  /** Botão "Feito" do próximo passo. */
  async feito(conversaId: string, por: string): Promise<NotaVisivel | null> {
    const n = await this.o.armazem.marcarFeito(conversaId, this.agora(), por);
    return n ? visivel(n) : null;
  }

  /** Notas para a tela (lista, Pipeline, conversa). Nota desligada: nada. */
  async dasConversas(ids: string[]): Promise<Map<string, NotaVisivel>> {
    if (!ids.length || !(await this.config()).ligado) return new Map();
    const m = await this.o.armazem.dasConversas(ids);
    return new Map([...m].map(([id, n]) => [id, visivel(n)]));
  }

  /** Calor de cada conversa (filtro da lista em memória). */
  calores(ids: string[]): Promise<Map<string, Calor>> {
    return this.o.armazem.calores(ids);
  }

  /** origem-temperatura: conversas com estes calores (filtro do Pipeline). Temperatura desligada: undefined (não filtra). */
  async idsComCalor(calores: string[]): Promise<string[] | undefined> {
    const validos = calores.filter((k): k is Calor => (CALORES as readonly string[]).includes(k));
    if (!validos.length || !(await this.config()).ligado) return undefined;
    return this.o.armazem.idsComCalor(this.o.empresaId, validos);
  }
}
