import type pg from 'pg';
import { NOME_ETAPA, etapaDoFunil, type Conversa, type Etapa } from '../domain.js';
import type { ArmazemChamadas, Chamada } from '../ligacoes/chamadas.js';
import type { ArmazemPerdas } from '../perdas/armazem.js';
import type { Perda } from '../perdas/tipos.js';
import type { Evento, Repositorio } from '../store/repositorio.js';

/**
 * historico-conversa (dono 01/12): "precisa ficar na conversa o histórico caso tenha movido cliente CRM, ligação,
 * assim como está dizendo que o cliente passou".
 *
 * Linhas discretas no meio das mensagens, na hora certa, montadas na hora a partir do que já fica gravado:
 * - mudança de etapa (eventos etapa_movida, etapa_mudou, etapa_reorganizada e negocio), com o NOME atual da etapa,
 *   quem moveu ("por Vinícius", "pela IA", "pela automação X", "automático: o horário passou") e o motivo da perda;
 * - ligações da tela Ligações e as avisadas pelo WhatsApp (tabela chamadas). As que já têm o resultado registrado
 *   ("📞 Vinícius ligou: atendeu") já são uma mensagem do sistema e não repetem;
 * - troca de responsável (evento transferencia). Rodízio e "entrou na conversa da IA" já deixam a mensagem deles.
 * Nada é gravado como mensagem: contagens, IA e relatórios continuam iguais. Liga/desliga por empresa em
 * Configurações › Atendimento › Histórico na conversa.
 */

export type TipoItem = 'etapa' | 'perda' | 'negocio' | 'ligacao' | 'ligacao_perdida' | 'responsavel' | 'serena';

export interface ItemHistorico {
  /** Estável entre uma leitura e outra (a tela usa para não repetir a linha). */
  id: string;
  tipo: TipoItem;
  em: Date;
  /** Texto pronto, curto, em português simples. */
  texto: string;
}

export interface ConfigHistorico {
  /** Chave geral (padrão ligado). */
  ligado: boolean;
  etapas: boolean;
  ligacoes: boolean;
  responsavel: boolean;
}
export const CONFIG_PADRAO: ConfigHistorico = { ligado: true, etapas: true, ligacoes: true, responsavel: true };

export function normalizarConfig(bruto: unknown): ConfigHistorico {
  const o = (bruto && typeof bruto === 'object' ? bruto : {}) as Record<string, unknown>;
  const b = (k: keyof ConfigHistorico) => (typeof o[k] === 'boolean' ? (o[k] as boolean) : CONFIG_PADRAO[k]);
  return { ligado: b('ligado'), etapas: b('etapas'), ligacoes: b('ligacoes'), responsavel: b('responsavel') };
}

export interface EtapaInfo {
  id: string;
  nome: string;
  funilId: string | null;
  chaveSistema: string | null;
  unidade?: string | null;
  ordem: number;
}
export interface FunilInfo {
  id: string;
  nome: string;
  sistema: boolean;
}
export type ChamadaHistorico = Pick<Chamada, 'id' | 'direcao' | 'resultado' | 'atendenteNome' | 'em' | 'modo'>;
export type PerdaHistorico = Pick<Perda, 'funilId' | 'etapaId' | 'motivoNome' | 'detalhe' | 'em'>;

export interface DadosHistorico {
  eventos: Evento[];
  chamadas: ChamadaHistorico[];
  perdas: PerdaHistorico[];
  etapas: EtapaInfo[];
  funis: FunilInfo[];
  config?: ConfigHistorico;
}

/** Tipos de evento que viram linha (ou ajudam a montar uma). */
export const TIPOS_EVENTO = ['etapa_movida', 'etapa_mudou', 'etapa_reorganizada', 'negocio', 'transferencia', 'serena_liberada' /* ia-so-aqui */] as const;

/** Resultados que a tela registra com "📞 Fulana ligou: …" (já são mensagem do sistema na conversa). */
const RESULTADOS_COM_MENSAGEM = new Set(['atendeu', 'nao_atendeu', 'agendou', 'caixa_postal']);

/** Por que o sistema moveu sozinho (motivo gravado no evento), em palavras simples. */
const MOTIVO_AUTOMATICO: Record<string, string> = {
  sem_resposta: 'a cliente não respondeu',
  horario_passou: 'o horário passou',
  mensagem_cliente: 'a cliente escreveu',
  primeira_resposta: 'a loja respondeu',
  primeira_resposta_ia: 'a loja respondeu',
  primeira_resposta_equipe: 'a loja respondeu',
  agendamento_criado: 'agendou',
  agendamento_remarcado: 'remarcou',
  remarcou: 'remarcou',
  agendamento_cancelado: 'o horário foi cancelado',
  agenda_cancelado: 'o horário foi cancelado',
  pediu_remarcar: 'a cliente pediu para remarcar',
  tag_remarcar: 'pediu para remarcar',
  followups_esgotados: 'não respondeu aos follow-ups',
  atendimento_finalizado: 'atendimento finalizado',
  cliente_faltou: 'a cliente faltou',
  agenda_compareceu: 'atendimento feito na agenda',
  manutencao_vencida: 'hora da manutenção',
  agendamento_mensagem: 'mensagem de agendamento confirmado', // agendamento-padrao
  confirmacao_presenca: 'mensagem de confirmação de presença', // confirmacao-presenca
};
/** Nomes que o sistema usa como "quem moveu" quando ninguém da equipe moveu. */
const NOMES_DO_SISTEMA = new Set(['sintonia', 'sincronia', 'agenda', 'sistema']);

const str = (v: unknown): string => (typeof v === 'string' ? v.trim() : '');
const primeiroNome = (n: string) => n.trim().split(/\s+/)[0] ?? n;
const corta = (t: string, max = 180) => (t.length > max ? `${t.slice(0, max - 1).trimEnd()}…` : t);
const PERTO_MS = 5_000;
const PERDA_MS = 60_000;

/**
 * Quem moveu, já com a ligação da frase: "por Vinícius", "pela IA", "pela automação Boas-vindas",
 * "pelo bot Triagem", "pela reorganização da IA" ou "(automático: o horário passou)".
 */
export function quemMoveu(porBruto: unknown, automatico: unknown, motivoBruto?: unknown): string {
  const por = str(porBruto);
  const motivo = str(motivoBruto);
  if (motivo === 'reorganizacao_ia' || por === 'IA da Sintonia') return 'pela reorganização da IA';
  if (por === 'IA' || motivo === 'ia_classificou') return 'pela IA';
  let m = /^Automação:\s*(.+)$/i.exec(por);
  if (m) return `pela automação ${m[1]!.trim()}`;
  m = /^Bot:\s*(.+)$/i.exec(por);
  if (m) return `pelo bot ${m[1]!.trim()}`;
  if (!por || NOMES_DO_SISTEMA.has(por.toLowerCase()) || (automatico === true && por === 'Equipe')) {
    const porque = MOTIVO_AUTOMATICO[motivo];
    return porque ? `(automático: ${porque})` : por.toLowerCase() === 'agenda' ? '(automático: pela agenda)' : '(automático)';
  }
  if (por === 'Equipe') return 'pela equipe';
  if (por === 'Pós-venda') return 'pelo pós-venda';
  if (por === 'Demonstração') return '(demonstração)';
  return `por ${primeiroNome(por)}`;
}

function textoPerda(p: PerdaHistorico | undefined): string {
  if (!p) return '';
  const detalhe = str(p.detalhe);
  return ` · Motivo: ${str(p.motivoNome) || 'não informado'}${detalhe ? ` (${detalhe})` : ''}`;
}

/** Monta as linhas da conversa (mais antigas primeiro). Função pura: os testes chamam direto. */
export function montarHistorico(d: DadosHistorico): ItemHistorico[] {
  const cfg = d.config ?? CONFIG_PADRAO;
  if (!cfg.ligado) return [];
  const etapas = new Map(d.etapas.map((e) => [e.id, e]));
  const funis = new Map(d.funis.map((f) => [f.id, f]));
  const sistema = d.funis.find((f) => f.sistema);
  const tagsSistema = sistema ? d.etapas.filter((e) => e.funilId === sistema.id && e.chaveSistema) : [];
  /** A etapa do funil do sistema para uma chave (para os eventos que só guardam a chave). */
  const tagDaChave = (chave: string, unidade?: string | null): EtapaInfo | undefined => {
    const c = etapaDoFunil(chave as Etapa);
    const l = tagsSistema.filter((t) => t.chaveSistema === c || t.chaveSistema === chave).sort((a, b) => a.ordem - b.ordem || a.id.localeCompare(b.id));
    return (unidade ? l.find((t) => t.unidade === unidade) : undefined) ?? l.find((t) => !t.unidade) ?? l[0];
  };
  const nomeDaChave = (chave: string, unidade?: string | null) => tagDaChave(chave, unidade)?.nome ?? NOME_ETAPA[chave as Etapa] ?? chave;
  const ehPerda = (e: EtapaInfo | undefined, chave?: string) =>
    chave === 'perdida' || e?.chaveSistema === 'perdida' || (!e?.chaveSistema && /perd/i.test(e?.nome ?? ''));
  const noFunil = (funilId: unknown) => {
    const f = funis.get(str(funilId));
    return f && !f.sistema ? ` no funil ${f.nome}` : '';
  };
  const perdasUsadas = new Set<PerdaHistorico>();
  const perdaDe = (funilId: string | undefined, etapaId: string | undefined, em: Date) => {
    const p = d.perdas.find(
      (x) => !perdasUsadas.has(x) && (!funilId || x.funilId === funilId) && (!etapaId || !x.etapaId || x.etapaId === etapaId) && Math.abs(x.em.getTime() - em.getTime()) <= PERDA_MS,
    );
    if (p) perdasUsadas.add(p);
    return p;
  };

  const itens: ItemHistorico[] = [];
  const add = (tipo: TipoItem, em: Date, texto: string, chave: string) => itens.push({ id: `${tipo}:${em.getTime()}:${chave}`, tipo, em, texto: corta(texto) });
  const eventos = [...d.eventos].sort((a, b) => a.em.getTime() - b.em.getTime());

  if (cfg.etapas) {
    // Um movimento no funil do sistema grava dois eventos (etapa_mudou com o motivo e etapa_movida com a etapa):
    // junta os dois numa linha só.
    const movidas = eventos.filter((e) => e.tipo === 'etapa_movida');
    const parDe = new Map<Evento, Evento>();
    const usadas = new Set<Evento>();
    for (const e of eventos) {
      if (e.tipo !== 'etapa_mudou') continue;
      const para = str(e.dados?.para);
      const candidatas = movidas.filter((m) => !usadas.has(m) && Math.abs(m.em.getTime() - e.em.getTime()) <= PERTO_MS && (!sistema || str(m.dados?.funilId) === sistema.id));
      const tag = (m: Evento) => etapas.get(str(m.dados?.para));
      const m = candidatas.find((x) => tag(x)?.chaveSistema && etapaDoFunil(tag(x)!.chaveSistema as Etapa) === etapaDoFunil(para as Etapa)) ?? candidatas.find((x) => !tag(x));
      if (m) {
        usadas.add(m);
        parDe.set(m, e);
        parDe.set(e, m);
      }
    }

    for (const e of eventos) {
      const dd = e.dados ?? {};
      if (e.tipo === 'etapa_movida') {
        const funilId = str(dd.funilId);
        const mudou = parDe.get(e);
        const motivo = str(mudou?.dados?.motivo);
        const quem = quemMoveu(dd.por, dd.automatico, motivo);
        const paraId = str(dd.para);
        if (!paraId) {
          const f = funis.get(funilId);
          add('etapa', e.em, `Saiu do funil${f ? ` ${f.nome}` : ''} ${quem}`, `saiu:${funilId}`);
          continue;
        }
        const para = etapas.get(paraId);
        const nome = para?.nome ?? (mudou ? nomeDaChave(str(mudou.dados?.para), str(mudou.dados?.unidade) || null) : 'outra etapa');
        // A entrada automática no funil do sistema (toda conversa nova) não vira linha: é o começo da conversa.
        if (!str(dd.de) && sistema && funilId === sistema.id && /\(automático/.test(quem)) continue;
        const perda = ehPerda(para, str(mudou?.dados?.para)) ? perdaDe(funilId, paraId, e.em) : undefined;
        const verbo = str(dd.de) ? 'Movida para' : 'Entrou em';
        add(perda || ehPerda(para) ? 'perda' : 'etapa', e.em, `${verbo} ${nome}${noFunil(funilId)} ${quem}${textoPerda(perda)}`, paraId);
        continue;
      }
      if (e.tipo === 'etapa_mudou') {
        if (parDe.has(e)) continue;
        const para = str(dd.para);
        if (!para || para === str(dd.de)) continue;
        const tag = tagDaChave(para, str(dd.unidade) || null);
        const perda = para === 'perdida' ? perdaDe(sistema?.id, tag?.id, e.em) : undefined;
        add(para === 'perdida' ? 'perda' : 'etapa', e.em, `Movida para ${nomeDaChave(para, str(dd.unidade) || null)} ${quemMoveu(dd.por, true, dd.motivo)}${textoPerda(perda)}`, para);
        continue;
      }
      if (e.tipo === 'etapa_reorganizada') {
        const para = str(dd.para);
        if (!para || para === str(dd.de)) continue;
        const tag = tagDaChave(para, str(dd.unidade) || null);
        const perda = para === 'perdida' ? perdaDe(sistema?.id, tag?.id, e.em) : undefined;
        // agendamento-padrao/confirmacao-presenca: em silêncio também mexem as regras (mensagem padrão, horário passou).
        const porque = str(dd.motivo) !== 'reorganizacao_ia' ? MOTIVO_AUTOMATICO[str(dd.motivo)] : undefined;
        add(para === 'perdida' ? 'perda' : 'etapa', e.em, `Movida para ${nomeDaChave(para, str(dd.unidade) || null)} ${porque ? `(automático: ${porque})` : 'pela reorganização da IA'}${textoPerda(perda)}`, `reorg:${para}`);
        continue;
      }
      if (e.tipo === 'negocio') {
        const acao = str(dd.acao);
        const funilId = str(dd.funilId);
        const para = etapas.get(str(dd.para));
        const quem = quemMoveu(dd.por, false);
        if (acao === 'principal') {
          // Só a troca que moveu o cartão sem outro aviso (marcarSemAviso grava etapaDe); a outra já tem etapa_movida.
          if (!('etapaDe' in dd) || !para || str(dd.para) === str(dd.de)) continue;
          add('etapa', e.em, `Movida para ${para.nome}${noFunil(funilId)} ${quem} (troca do negócio principal)`, `neg:${str(dd.para)}`);
        } else if (acao === 'movido' || acao === 'ganho' || acao === 'perdido') {
          const neg = str(dd.nome) || 'Negócio';
          const motivo = acao === 'perdido' && str(dd.motivoNome) ? textoPerda({ funilId, etapaId: null, motivoNome: str(dd.motivoNome), detalhe: str(dd.detalhe) || null, em: e.em }) : '';
          const onde = para ? para.nome : 'outra etapa';
          const frase = acao === 'movido' ? `Negócio "${neg}" movido para ${onde}` : acao === 'ganho' ? `Negócio "${neg}" ganho (${onde})` : `Negócio "${neg}" perdido`;
          add(acao === 'perdido' ? 'perda' : 'negocio', e.em, `${frase} ${quem}${motivo}`, `neg:${str(dd.negocioId)}:${acao}`);
        }
      }
    }
  }

  if (cfg.responsavel) {
    for (const e of eventos) {
      if (e.tipo !== 'transferencia') continue;
      const dd = e.dados ?? {};
      const motivo = str(dd.motivo);
      // Rodízio e "entrou na conversa da IA" já deixam a mensagem do sistema deles.
      if (motivo === 'rodizio' || motivo === 'entrou_ia') continue;
      const para = str(dd.paraNome);
      const por = str(dd.porNome);
      const p = primeiroNome(para);
      let texto: string;
      if (motivo === 'assumiu' || (motivo === 'transferiu' && por && por === para)) texto = `${p} assumiu a conversa`;
      else if (motivo === 'assumiu_da_ia') texto = `${p} assumiu a conversa da IA`;
      else if (motivo === 'puxou') texto = `${p} puxou a conversa`;
      else if (motivo === 'primeira_resposta') texto = `Passou para ${p} (respondeu primeiro)`;
      else if (!para) texto = motivo === 'liberou' && por ? `Conversa sem responsável (liberada por ${primeiroNome(por)})` : `Conversa sem responsável ${quemMoveu(por, true)}`.trim();
      else if (motivo === 'automacao') texto = `Passou para ${p} ${quemMoveu(por, true)}`;
      else texto = `Passou para ${p}${por && por !== para ? ` (por ${primeiroNome(por)})` : ''}`;
      add('responsavel', e.em, texto, `${str(dd.paraId) || 'ninguem'}`);
    }
  }

  // ia-so-aqui: "Bruno ligou a Serena só nesta conversa" e quando ela voltou a ficar pausada aqui.
  for (const e of eventos) {
    if (e.tipo !== 'serena_liberada') continue;
    const dd = e.dados ?? {};
    const p = primeiroNome(str(dd.porNome));
    if (str(dd.acao) === 'ligou') {
      add('serena', e.em, `${p || 'Alguém da equipe'} ligou a Serena só nesta conversa`, 'ligou');
      continue;
    }
    const motivo = str(dd.motivo);
    const texto =
      motivo === 'finalizou' ? 'Atendimento finalizado: a Serena voltou a ficar pausada nesta conversa'
      : motivo === 'assumiu' || motivo === 'transferiu' ? 'A equipe assumiu: a Serena voltou a ficar pausada nesta conversa'
      : motivo === 'equipe' ? 'A Serena passou a conversa para a equipe e voltou a ficar pausada aqui'
      : motivo === 'serena_ligada' ? 'A pausa da Serena acabou: ela atende esta conversa como as outras'
      : `${p || 'A equipe'} desligou a Serena nesta conversa`;
    add('serena', e.em, texto, `fim:${motivo}`);
  }

  if (cfg.ligacoes) {
    for (const x of d.chamadas) {
      const pelo = x.modo === 'whatsapp' ? ' pelo WhatsApp' : x.modo === 'voip' ? ' pela linha da loja' : '';
      if (x.direcao === 'efetuada') {
        if (x.resultado && RESULTADOS_COM_MENSAGEM.has(x.resultado)) continue;
        const quem = str(x.atendenteNome);
        add('ligacao', x.em, `Ligação${quem ? ` de ${primeiroNome(quem)}` : ' da equipe'}${pelo} para a cliente`, x.id);
      } else if (x.direcao === 'recebida') {
        add('ligacao', x.em, `A cliente ligou${pelo || ' pelo WhatsApp'} e foi atendida`, x.id);
      } else {
        add('ligacao_perdida', x.em, `Ligação não atendida: a cliente ligou${pelo || ' pelo WhatsApp'}`, x.id);
      }
    }
  }

  return itens.sort((a, b) => a.em.getTime() - b.em.getTime() || a.id.localeCompare(b.id));
}

// ---------------------------------------------------------------- de onde vêm os dados

export interface FonteHistorico {
  eventos(conversaId: string): Promise<Evento[]>;
  chamadas(empresaId: string, conversaId: string): Promise<ChamadaHistorico[]>;
  perdas(empresaId: string, conversaId: string): Promise<PerdaHistorico[]>;
  config(empresaId: string): Promise<ConfigHistorico>;
  salvarConfig(empresaId: string, c: ConfigHistorico, por: string): Promise<void>;
}

/** Quantos de cada coisa (os mais recentes): a conversa mostra as últimas 200 mensagens. */
const LIMITE = 400;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export class FonteHistoricoPostgres implements FonteHistorico {
  constructor(private readonly pool: pg.Pool) {}
  async eventos(conversaId: string) {
    if (!UUID.test(conversaId)) return [];
    const { rows } = await this.pool.query<{ tipo: Evento['tipo']; em: Date; dados: Record<string, unknown> | null }>(
      `select tipo, em, dados from sintonia.eventos where conversa_id = $1 and tipo = any($2::text[]) order by em desc, id desc limit ${LIMITE}`,
      [conversaId, TIPOS_EVENTO],
    );
    return rows.reverse().map((r) => ({ tipo: r.tipo, conversaId, em: r.em, dados: r.dados ?? undefined }));
  }
  async chamadas(empresaId: string, conversaId: string) {
    if (!UUID.test(conversaId)) return [];
    const { rows } = await this.pool.query<{ id: string; direcao: Chamada['direcao']; resultado: string | null; atendente_nome: string | null; em: Date; modo: Chamada['modo'] }>(
      `select id::text, direcao, resultado, atendente_nome, em, modo from sintonia.chamadas where empresa_id = $1 and conversa_id = $2 order by em desc limit ${LIMITE}`,
      [empresaId, conversaId],
    );
    return rows.map((r) => ({ id: r.id, direcao: r.direcao, resultado: r.resultado, atendenteNome: r.atendente_nome, em: r.em, modo: r.modo ?? null }));
  }
  async perdas(empresaId: string, conversaId: string) {
    if (!UUID.test(conversaId)) return [];
    const { rows } = await this.pool.query<{ funil_id: string; etapa_id: string | null; motivo_nome: string; detalhe: string | null; em: Date }>(
      `select funil_id::text, etapa_id::text, motivo_nome, detalhe, em from sintonia.perdas where empresa_id = $1 and conversa_id = $2 order by em desc limit ${LIMITE}`,
      [empresaId, conversaId],
    );
    return rows.map((r) => ({ funilId: r.funil_id, etapaId: r.etapa_id, motivoNome: r.motivo_nome, detalhe: r.detalhe, em: r.em }));
  }
  async config(empresaId: string) {
    const { rows } = await this.pool.query<{ config: unknown }>('select config from sintonia.historico_conversa_config where empresa_id = $1', [empresaId]);
    return normalizarConfig(rows[0]?.config);
  }
  async salvarConfig(empresaId: string, c: ConfigHistorico, por: string) {
    await this.pool.query(
      `insert into sintonia.historico_conversa_config (empresa_id, config, atualizada_em, atualizada_por) values ($1, $2, now(), $3)
       on conflict (empresa_id) do update set config = excluded.config, atualizada_em = now(), atualizada_por = excluded.atualizada_por`,
      [empresaId, JSON.stringify(c), por],
    );
  }
}

export class FonteHistoricoMemoria implements FonteHistorico {
  private readonly cfg = new Map<string, ConfigHistorico>();
  constructor(private readonly o: { repo: Pick<Repositorio, 'eventosEntre'>; chamadas?: ArmazemChamadas; perdas?: ArmazemPerdas }) {}
  async eventos(conversaId: string) {
    const todos = await this.o.repo.eventosEntre(new Date(0), new Date(8.64e15));
    return todos.filter((e) => e.conversaId === conversaId && (TIPOS_EVENTO as readonly string[]).includes(e.tipo)).slice(-LIMITE);
  }
  async chamadas(empresaId: string, conversaId: string) {
    if (!this.o.chamadas) return [];
    return this.o.chamadas.listar({ empresaId, limite: LIMITE }, (x) => x.conversaId === conversaId);
  }
  async perdas(empresaId: string, conversaId: string) {
    if (!this.o.perdas) return [];
    const l = await this.o.perdas.listar({ inicio: new Date(0), fim: new Date(8.64e15), escopo: { empresaId } });
    return l.filter((p) => p.conversaId === conversaId);
  }
  async config(empresaId: string) {
    return normalizarConfig(this.cfg.get(empresaId));
  }
  async salvarConfig(empresaId: string, c: ConfigHistorico) {
    this.cfg.set(empresaId, { ...c });
  }
}

// ---------------------------------------------------------------- serviço

export interface OpcoesHistorico {
  fonte: FonteHistorico;
  empresaId: string;
  /** Todas as tags da empresa (as etapas são as que têm funilId), inclusive as escondidas: o nome atual de cada etapa. */
  etapas: () => Promise<EtapaInfo[]>;
  funis: () => Promise<FunilInfo[]>;
  log?: (msg: string, extra?: unknown) => void;
  /** Quanto tempo os nomes de etapas e funis ficam guardados (padrão 20 s). */
  cacheMs?: number;
}

export class HistoricoConversa {
  private cache?: { em: number; etapas: EtapaInfo[]; funis: FunilInfo[] };
  constructor(private readonly o: OpcoesHistorico) {}

  config(): Promise<ConfigHistorico> {
    return this.o.fonte.config(this.o.empresaId);
  }
  async salvarConfig(mudanca: Partial<ConfigHistorico>, por: string): Promise<ConfigHistorico> {
    const nova = normalizarConfig({ ...(await this.config()), ...mudanca });
    await this.o.fonte.salvarConfig(this.o.empresaId, nova, por);
    return nova;
  }

  /** Nomes de etapas e funis guardados por 20 s (a tela pede a cada vez que a conversa muda). */
  private async nomes() {
    if (this.cache && Date.now() - this.cache.em < (this.o.cacheMs ?? 20_000)) return this.cache;
    const [etapas, funis] = await Promise.all([this.o.etapas(), this.o.funis()]);
    this.cache = { em: Date.now(), etapas, funis };
    return this.cache;
  }

  async daConversa(c: Conversa): Promise<{ ligado: boolean; itens: ItemHistorico[] }> {
    if (c.empresaId !== this.o.empresaId) return { ligado: false, itens: [] };
    const config = await this.config();
    if (!config.ligado) return { ligado: false, itens: [] };
    const seguro = <T>(p: Promise<T[]>, o: string) => p.catch((e) => (this.o.log?.(`Histórico da conversa: falha ao ler ${o}`, String(e)), [] as T[]));
    const [eventos, chamadas, perdas, nomes] = await Promise.all([
      config.etapas || config.responsavel ? seguro(this.o.fonte.eventos(c.id), 'eventos') : Promise.resolve([]),
      config.ligacoes ? seguro(this.o.fonte.chamadas(this.o.empresaId, c.id), 'ligações') : Promise.resolve([]),
      config.etapas ? seguro(this.o.fonte.perdas(this.o.empresaId, c.id), 'perdas') : Promise.resolve([]),
      this.nomes(),
    ]);
    return { ligado: true, itens: montarHistorico({ eventos, chamadas, perdas, etapas: nomes.etapas, funis: nomes.funis, config }) };
  }
}
