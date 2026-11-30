import type { Conversa } from '../domain.js';
import { ehGrupo } from '../relatorio-dia/calculo.js';
import type { Evento, Repositorio } from '../store/repositorio.js';
import { MIN } from '../util/tempo.js';
import type { ArmazemNota } from './armazem.js';
import { avaliarSemIa, type Avaliador } from './avaliador.js';
import { AlteracaoNota, calorDaNota, ConfigNota, visivel, type Calor, type ConfigNota as TipoConfig, type NotaLead as Nota, type NotaVisivel } from './tipos.js';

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
 */
export interface OpcoesNotaLead {
  empresaId: string;
  armazem: ArmazemNota;
  repo: Pick<Repositorio, 'buscarConversa' | 'mensagens'>;
  avaliador?: Avaliador;
  iaDisponivel: () => boolean;
  custoEstourou?: (conversaId: string) => boolean;
  /** Última finalização de cada conversa (pesquisa de satisfação / Finalizar). */
  finalizadas?: (ids: string[]) => Promise<Map<string, Date>>;
  negocio?: () => string | undefined;
  agora?: () => Date;
  log?: (msg: string, extra?: unknown) => void;
}

const GATILHOS = new Set<Evento['tipo']>(['mensagem_cliente', 'equipe_respondeu', 'ia_respondeu']);
const CACHE_CONFIG_MS = 5_000;
const POR_RODADA = 20;

/** Dia de Brasília/Bahia (UTC-3), para o limite diário. */
const diaDe = (d: Date) => new Date(d.getTime() - 3 * 3600_000).toISOString().slice(0, 10);
const igual = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

export type ResultadoAvaliacao = 'ia' | 'regra' | 'pulou' | 'limite' | 'sem_ia' | 'desligada';

export class NotaLead {
  private readonly agora: () => Date;
  private readonly log: (msg: string, extra?: unknown) => void;
  private cfg: { em: number; v: Promise<TipoConfig> } | undefined;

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
    const alt = AlteracaoNota.parse(bruto);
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
    return feitas;
  }

  private async aberta(c: Conversa | undefined): Promise<boolean> {
    if (!c || c.empresaId !== this.o.empresaId || c.arquivadaEm || c.juntadaEm || ehGrupo(c.telefone)) return false;
    if (this.o.finalizadas) {
      const fim = (await this.o.finalizadas([c.id]).catch(() => new Map<string, Date>())).get(c.id);
      if (fim && (!c.ultimaMensagemCliente || fim.getTime() >= c.ultimaMensagemCliente.getTime())) return false;
    }
    return true;
  }

  /** Avalia uma conversa agora (o relógio chama depois da espera). */
  async avaliar(conversaId: string): Promise<ResultadoAvaliacao> {
    const cfg = await this.config();
    if (!cfg.ligado) return 'desligada';
    const c = await this.o.repo.buscarConversa(conversaId).catch(() => undefined);
    if (!(await this.aberta(c))) return 'pulou';
    const conversa = c!;
    const agora = this.agora();
    const dia = diaDe(agora);
    const usarIa = this.iaLigada();
    if (!usarIa && !cfg.reservaSemIa) return 'sem_ia';
    if (usarIa) {
      if ((await this.o.armazem.avaliacoesNoDia(conversa.id, dia)) >= cfg.porDia) return 'limite';
      if (this.o.custoEstourou?.(conversa.id)) return 'limite';
    }
    const mensagens = await this.o.repo.mensagens(conversa.id, 40);
    if (!mensagens.some((m) => m.autor === 'cliente')) return 'pulou';
    const pedido = { conversa, mensagens, agora, negocio: this.o.negocio?.() };
    const r = usarIa ? await this.o.avaliador!(pedido, { modelo: cfg.modelo }) : avaliarSemIa(pedido);
    if (!r) return 'pulou';
    const antes = await this.o.armazem.obter(conversa.id);
    // "Feito" vale para aquele passo: o mesmo texto não volta; um passo novo aparece.
    const mesmoFeito = antes?.passoFeitoEm && igual(antes.passo, r.passo);
    const nota: Nota = {
      conversaId: conversa.id,
      empresaId: this.o.empresaId,
      nota: r.nota,
      calor: calorDaNota(r.nota, cfg),
      motivo: r.motivo,
      passo: r.passo,
      passoQuando: r.quando,
      passoFeitoEm: mesmoFeito ? antes!.passoFeitoEm : null,
      passoFeitoPor: mesmoFeito ? antes!.passoFeitoPor : null,
      origem: usarIa ? 'ia' : 'regra',
      avaliadaEm: agora,
    };
    await this.o.armazem.salvar(nota, usarIa ? { dia } : null);
    return nota.origem;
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
}
