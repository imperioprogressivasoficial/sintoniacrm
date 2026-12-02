import type pg from 'pg';
import { z } from 'zod';
import { emSegundoPlano, ErroLimiteAgenda } from '../agenda/fila-http.js';
import type { AgendamentoDaAgenda } from '../agenda/sistema.js';
import type { FiltroClientesTrinks, PaginaTrinks, TrinksClienteDetalhado } from '../agenda/trinks.js';
import { normalizarTelefoneBR } from '../leads/telefone-br.js';
import { dataISO, DIA, partesBahia } from '../util/tempo.js';
import { contatoVazio, type ContatosMemoria } from './contatos.js';
import { limparNome, nomeEhReal } from './nome.js';

/**
 * importar-trinks (dono 28/11): "Agora eu preciso alimentar o CRM com a base toda de clientes do Trinks."
 *
 * Lê TODOS os clientes de cada estabelecimento do Trinks (GET /v1/clientes, 50 por página) e grava a ficha do contato
 * (sintonia.contatos: chave empresa + telefone 55+DDD). Depois lê a agenda dos últimos 24 meses para contar os
 * atendimentos concluídos (visitas nos últimos 12 meses e a data da última visita).
 * - A mesma cliente nas duas unidades vira um contato só (pelo telefone), ligado aos dois ids do Trinks.
 * - Nunca sobrescreve o que a equipe editou: só preenche campo vazio; o nome só quando o atual não é nome de verdade.
 * - Cliente sem telefone válido não vira ficha: fica à parte (trinks_clientes com telefone nulo) e conta no resumo.
 * - NÃO cria conversa, NÃO manda mensagem, NÃO dispara automação, transmissão nem CAPI: só grava a ficha.
 * - Roda em segundo plano, uma página por vez, com pausa (a chave do Trinks é a mesma da IA e do n8n). O andamento
 *   fica no banco depois de cada página: se o app cair, continua de onde parou.
 * - trinks-limite: as chamadas vão com prioridade de segundo plano (as da IA e da equipe passam na frente) e só usam
 *   a parte da cota do mês que é do segundo plano. Trinks no limite (ou essa parte acabou por agora): a importação
 *   espera, sem gastar chamada, e continua sozinha (verificar, a cada 15 min).
 * - Logs e resumo só com contagens, sem dados pessoais.
 *
 * Para o perfil da cliente (tipo-cliente): `resumoContatos()` ou a view sintonia.trinks_clientes_resumo
 * (telefone, unidades, ids_trinks, visitas_ano, ultima_visita).
 * historico-trinks (dono 02/12, migração 819): cada visita guarda também serviço, profissional e valor (vêm na mesma
 * página da agenda, sem chamada a mais). `historico(telefone)` lista os atendimentos da cliente para a ficha; as visitas
 * gravadas antes ganham o detalhe na próxima importação completa (upsert que só completa, nunca apaga).
 */

export const QUEM_IMPORTA = 'Importação do Trinks';
/** Quantos meses de agenda lemos para achar a última visita (as visitas do ano contam só os últimos 12). */
export const MESES_VISITAS = 24;
/** Teto de páginas por passo (50 por página = 100 mil clientes por unidade). Só para nunca rodar sem fim. */
const MAX_PAGINAS = 2000;
const TENTATIVAS_PAGINA = 3;

// ---------------------------------------------------------------- tipos

export interface UnidadeTrinks {
  unidade: string;
  nome: string;
  estabelecimento: string;
}

/** O que o importador usa do Trinks (ClienteTrinks implementa; os testes usam um Trinks falso). */
export interface FonteTrinks {
  listarClientesPagina(estabelecimento: string, pagina: number, filtros?: FiltroClientesTrinks): Promise<PaginaTrinks<TrinksClienteDetalhado>>;
  listarAgendamentosPagina(estabelecimento: string, dataInicio: string, dataFim: string, pagina: number): Promise<PaginaTrinks<AgendamentoDaAgenda>>;
}

export type Passo =
  | { tipo: 'clientes'; unidade: string; estabelecimento: string; filtro?: FiltroClientesTrinks }
  | { tipo: 'visitas'; unidade: string; estabelecimento: string; de: string; ate: string };

export interface Progresso {
  tipo: 'completa' | 'diaria';
  passos: Passo[];
  /** Passo atual (índice em passos). */
  atual: number;
  /** Próxima página a ler no passo atual. */
  pagina: number;
  totalPaginas: number | null;
}

export interface ResumoImportacao {
  tipo: 'completa' | 'diaria';
  por: string;
  iniciadaEm: string;
  terminadaEm: string | null;
  /** Clientes lidos do Trinks. */
  lidos: number;
  /** Fichas novas no CRM. */
  novos: number;
  /** Fichas que já existiam e ganharam algum dado que estava vazio. */
  atualizados: number;
  /** Já estava tudo igual (ou a equipe já tinha preenchido). */
  iguais: number;
  /** Sem telefone válido: guardadas à parte, sem ficha. */
  semTelefone: number;
  /** Inativas no Trinks (apagadas lá): não entram. */
  inativos: number;
  /** A mesma cliente achada na outra unidade (juntada pelo telefone). */
  juntados: number;
  /** Atendimentos concluídos gravados. */
  visitas: number;
  erros: number;
  /** Mensagem simples para a tela quando parou com erro. */
  aviso: string | null;
}

export type Situacao = 'parada' | 'rodando' | 'pronta' | 'erro';

export interface EstadoImportacao {
  manterSincronizado: boolean;
  inicialEm: Date | null;
  situacao: Situacao;
  progresso: Progresso | null;
  resumo: ResumoImportacao | null;
  ultimaCompletaEm: Date | null;
  ultimaSincEm: Date | null;
}

export interface DadosFicha {
  nome?: string;
  email?: string;
  nascimento?: string;
}

export interface VisitaTrinks {
  agendamentoId: number;
  clienteId: number;
  dia: string;
  /** historico-trinks (dono 02/12): o que foi feito, com quem e quanto, como o Trinks devolve na agenda (sem chamada a mais). */
  servico?: string | null;
  profissional?: string | null;
  valor?: number | null;
}

/** historico-trinks: um atendimento concluído da cliente, para a ficha (Clientes › Do Trinks). */
export interface ItemHistoricoTrinks {
  unidade: string;
  dia: string;
  servico: string | null;
  profissional: string | null;
  valor: number | null;
}

/** O que o perfil da cliente (tipo-cliente) usa: por contato (telefone). */
export interface ResumoTrinksContato {
  telefone: string;
  unidades: string[];
  /** id do cliente no Trinks por unidade. */
  idsTrinks: Record<string, number>;
  /** Atendimentos concluídos nos últimos 12 meses (somando as unidades). */
  visitasAno: number;
  /** AAAA-MM-DD da última visita concluída (até 24 meses atrás), ou null. */
  ultimaVisita: string | null;
}

export interface ItemBase extends ResumoTrinksContato {
  nome: string | null;
}

export interface FiltroBase {
  busca?: string;
  /** Só contatos destas unidades (escopo de quem vê só a própria unidade). */
  unidades?: string[];
  pagina: number;
  porPagina: number;
}

export interface ArmazemImportacaoTrinks {
  estado(empresaId: string): Promise<EstadoImportacao>;
  gravar(empresaId: string, parcial: Partial<EstadoImportacao>): Promise<void>;
  /** Reserva a primeira importação automática (true = esta chamada reservou; false = já tinha sido). */
  reservarInicial(empresaId: string, em: Date): Promise<boolean>;
  /** O telefone como já está salvo no CRM (o mesmo número em outro formato), ou o próprio. */
  telefoneSalvo(empresaId: string, telefone: string): Promise<string>;
  /** Cria a ficha ou só preenche o que está vazio. */
  preencherFicha(empresaId: string, telefone: string, dados: DadosFicha, quem: string): Promise<'novo' | 'atualizado' | 'igual'>;
  /** Liga o cliente do Trinks (unidade + id) ao telefone. true = a mesma pessoa já estava em outra unidade e esta ligação é nova. */
  ligarCliente(empresaId: string, unidade: string, clienteId: number, telefone: string | null, /** agendar-cliente: nome no cadastro do Trinks */ nome?: string | null): Promise<boolean>;
  /** Grava visitas concluídas (sem repetir) e tira as que deixaram de ser (cancelada depois). Devolve quantas são novas. */
  gravarVisitas(empresaId: string, unidade: string, concluidas: VisitaTrinks[], naoConcluidas: number[]): Promise<number>;
  apagarVisitasAntes(empresaId: string, dia: string): Promise<void>;
  resumoContatos(empresaId: string, telefones?: string[], hoje?: string): Promise<ResumoTrinksContato[]>;
  listarBase(empresaId: string, f: FiltroBase, hoje?: string): Promise<{ total: number; itens: ItemBase[] }>;
  /** historico-trinks: atendimentos concluídos da cliente (pelo telefone), do mais novo para o mais antigo. */
  historico(empresaId: string, telefone: string, unidades?: string[]): Promise<ItemHistoricoTrinks[]>;
}

/** historico-trinks: texto curto e limpo (o Trinks manda nome de serviço e profissional livres). */
const textoCurto = (v: unknown): string | null => {
  const t = String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, 120);
  return t || null;
};
/** historico-trinks: valor em reais com 2 casas; o que não é número fica nulo. */
const valorReais = (v: unknown): number | null => {
  const n = typeof v === 'number' ? v : Number(v);
  return Number.isFinite(n) && n >= 0 ? Math.round(n * 100) / 100 : null;
};

export class ErroImportacao extends Error {
  constructor(
    message: string,
    readonly statusCode: 400 | 403 | 409,
  ) {
    super(message);
  }
}

// ---------------------------------------------------------------- regras puras

/** O melhor telefone da cliente: o primeiro celular; se não tiver, o primeiro fixo. Null = nenhum válido. */
export function telefoneDoCliente(c: TrinksClienteDetalhado): string | null {
  const candidatos: string[] = [];
  for (const t of c.telefones ?? []) candidatos.push(`${t.ddi ?? ''}${t.ddd ?? ''}${t.telefone ?? ''}`);
  for (const t of c.clienteDetalhes?.telefone ?? []) candidatos.push(String(t ?? ''));
  let fixo: string | null = null;
  for (const bruto of candidatos) {
    const n = normalizarTelefoneBR(bruto);
    if (!n.ok) continue;
    if (n.tipo === 'celular') return n.telefone;
    fixo ??= n.telefone;
  }
  return fixo;
}

const Email = z.string().trim().toLowerCase().email().max(200);

/** Nome, e-mail e nascimento da cliente, já limpos (o que não serve fica de fora). */
export function dadosDoCliente(c: TrinksClienteDetalhado, hoje: string): DadosFicha {
  const d: DadosFicha = {};
  const nome = limparNome(c.nome, 120);
  if (nomeEhReal(nome)) d.nome = nome;
  const email = Email.safeParse(c.email || c.clienteDetalhes?.email || '');
  if (email.success) d.email = email.data;
  const nasc = String(c.clienteDetalhes?.dataNascimento ?? '').slice(0, 10);
  if (/^\d{4}-\d{2}-\d{2}$/.test(nasc)) {
    const ano = Number(nasc.slice(0, 4));
    const valida = !Number.isNaN(new Date(`${nasc}T12:00:00Z`).getTime());
    if (valida && ano >= 1900 && nasc <= hoje) d.nascimento = nasc;
  }
  return d;
}

/**
 * Atendimento concluído? Pelo nome do status no Trinks ("Finalizado"). Cancelado (id 9), faltou ou desmarcado nunca.
 * Sem nome de status: conta se já passou e não foi cancelado.
 */
export function visitaConcluida(a: AgendamentoDaAgenda, agora: Date): boolean {
  const nome = String(a.status?.nome ?? '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase();
  if (a.cancelado || a.status?.id === 9 || /cancel|falt|desmarc|nao compareceu/.test(nome)) return false;
  if (nome) return /finaliz|conclu|atendid|fechad|pago/.test(nome);
  const inicio = new Date(String(a.dataHoraInicio ?? ''));
  return !Number.isNaN(inicio.getTime()) && inicio.getTime() < agora.getTime();
}

const somarDias = (iso: string, dias: number) => dataISO(new Date(new Date(`${iso}T12:00:00-03:00`).getTime() + dias * DIA));

/** Janelas de um mês (AAAA-MM-DD, as duas inclusas) de `de` até `ate`. */
export function janelasMensais(de: string, ate: string): Array<{ de: string; ate: string }> {
  const saida: Array<{ de: string; ate: string }> = [];
  let ini = de;
  while (ini <= ate) {
    const [a, m] = ini.split('-').map(Number) as [number, number];
    const proxMes = m === 12 ? `${a + 1}-01-01` : `${a}-${String(m + 1).padStart(2, '0')}-01`;
    const fim = somarDias(proxMes, -1);
    saida.push({ de: ini, ate: fim < ate ? fim : ate });
    ini = proxMes;
  }
  return saida;
}

const mesesAtras = (hoje: string, meses: number) => {
  const [a, m] = hoje.split('-').map(Number) as [number, number];
  const total = a * 12 + (m - 1) - meses;
  return `${Math.floor(total / 12)}-${String((total % 12) + 1).padStart(2, '0')}-01`;
};

export const resumoVazio = (tipo: 'completa' | 'diaria', por: string, em: Date): ResumoImportacao => ({
  tipo,
  por,
  iniciadaEm: em.toISOString(),
  terminadaEm: null,
  lidos: 0,
  novos: 0,
  atualizados: 0,
  iguais: 0,
  semTelefone: 0,
  inativos: 0,
  juntados: 0,
  visitas: 0,
  erros: 0,
  aviso: null,
});

const estadoVazio = (): EstadoImportacao => ({
  manterSincronizado: true,
  inicialEm: null,
  situacao: 'parada',
  progresso: null,
  resumo: null,
  ultimaCompletaEm: null,
  ultimaSincEm: null,
});

// ---------------------------------------------------------------- o importador

export interface OpcoesImportador {
  empresaId: string;
  armazem: ArmazemImportacaoTrinks;
  trinks: FonteTrinks;
  /** Unidades que estão no Trinks e conectadas (Conexões › Agenda). */
  unidades: () => UnidadeTrinks[];
  /** Pausa entre páginas, para deixar cota para a IA e o n8n (padrão 2 s). */
  pausaMs?: number;
  /** Primeira importação automática (só em produção). */
  automatica?: boolean;
  agora?: () => Date;
  dormir?: (ms: number) => Promise<void>;
  log?: (msg: string, extra?: string) => void;
  /** trinks-presenca: cada página da agenda lida (com o status de cada horário). Sem chamada a mais. */
  aoLerAgenda?: (unidade: string, agendamentos: AgendamentoDaAgenda[]) => void;
}

export class ImportadorTrinks {
  private rodando: Promise<void> | null = null;
  private readonly agora: () => Date;
  private readonly dormir: (ms: number) => Promise<void>;
  private readonly log: (msg: string, extra?: string) => void;

  constructor(private readonly o: OpcoesImportador) {
    this.agora = o.agora ?? (() => new Date());
    this.dormir = o.dormir ?? ((ms) => new Promise((r) => setTimeout(r, ms).unref?.()));
    this.log = o.log ?? (() => undefined);
  }

  get emAndamento(): boolean {
    return Boolean(this.rodando);
  }

  estado(): Promise<EstadoImportacao> {
    return this.o.armazem.estado(this.o.empresaId);
  }

  async configurar(c: { manterSincronizado: boolean }): Promise<EstadoImportacao> {
    await this.o.armazem.gravar(this.o.empresaId, { manterSincronizado: c.manterSincronizado });
    return this.estado();
  }

  /** Espera a rodada em andamento (testes e desligar). */
  async ocioso(): Promise<void> {
    await this.rodando?.catch(() => undefined);
  }

  /**
   * Pela tela (gestão): começa em segundo plano. Se a última parou no meio (erro ou queda), continua de onde parou;
   * senão, uma importação completa nova.
   */
  async importar(por: string): Promise<EstadoImportacao> {
    if (this.rodando) throw new ErroImportacao('A importação já está rodando. Espere terminar.', 409);
    const unidades = this.o.unidades();
    if (!unidades.length) throw new ErroImportacao('Conecte o Trinks em Mais › Conexões › Agenda antes de importar.', 400);
    const st = await this.estado();
    if (st.progresso && st.resumo && (st.situacao === 'erro' || st.situacao === 'rodando')) this.comecar(st.progresso, { ...st.resumo, aviso: null });
    else this.comecar(this.planoCompleto(unidades), resumoVazio('completa', por.slice(0, 80), this.agora()));
    await this.o.armazem.gravar(this.o.empresaId, { situacao: 'rodando' });
    return this.estado();
  }

  /**
   * Chamado ao subir e a cada 15 minutos (só em produção):
   * 1) o app caiu no meio de uma rodada → continua de onde parou;
   * 2) a primeira importação automática ainda não rodou → roda uma vez (marcada no banco);
   * 3) "Manter sincronizado" ligado, de madrugada (3h às 5h), uma vez por dia → puxa clientes novos/alterados e as visitas recentes.
   */
  async verificar(): Promise<void> {
    if (this.rodando) return;
    const unidades = this.o.unidades();
    if (!unidades.length) return;
    const st = await this.estado();
    if (st.situacao === 'rodando' && st.progresso && st.resumo) {
      this.log('Importação do Trinks: continuando de onde parou');
      this.comecar(st.progresso, st.resumo);
      return;
    }
    const agora = this.agora();
    if (this.o.automatica && !st.inicialEm) {
      if (await this.o.armazem.reservarInicial(this.o.empresaId, agora)) {
        this.log('Importação do Trinks: primeira importação automática');
        this.comecar(this.planoCompleto(unidades), resumoVazio('completa', 'Sistema', agora));
        await this.o.armazem.gravar(this.o.empresaId, { situacao: 'rodando' });
      }
      return;
    }
    const hora = partesBahia(agora).hora;
    const hoje = dataISO(agora);
    if (!st.manterSincronizado || hora < 3 || hora >= 5) return;
    if (st.situacao === 'erro' && st.progresso && st.resumo) {
      if (st.ultimaSincEm && dataISO(st.ultimaSincEm) === hoje) return;
      await this.o.armazem.gravar(this.o.empresaId, { ultimaSincEm: agora });
      this.comecar(st.progresso, { ...st.resumo, aviso: null });
      return;
    }
    if (!st.ultimaCompletaEm) return; // sem a completa, a diária não tem base: a gestão importa pela tela
    if (st.ultimaSincEm && dataISO(st.ultimaSincEm) === hoje) return;
    if (dataISO(st.ultimaCompletaEm) === hoje) return;
    const desde = somarDias(dataISO(st.ultimaSincEm && st.ultimaSincEm > st.ultimaCompletaEm ? st.ultimaSincEm : st.ultimaCompletaEm), -1);
    await this.o.armazem.gravar(this.o.empresaId, { ultimaSincEm: agora, situacao: 'rodando' });
    this.comecar(this.planoDiario(unidades, desde, hoje), resumoVazio('diaria', 'Sincronização diária', agora));
  }

  planoCompleto(unidades: UnidadeTrinks[]): Progresso {
    const hoje = dataISO(this.agora());
    const passos: Passo[] = unidades.map((u) => ({ tipo: 'clientes', unidade: u.unidade, estabelecimento: u.estabelecimento }));
    const janelas = janelasMensais(mesesAtras(hoje, MESES_VISITAS), hoje);
    for (const u of unidades) for (const j of janelas) passos.push({ tipo: 'visitas', unidade: u.unidade, estabelecimento: u.estabelecimento, ...j });
    return { tipo: 'completa', passos, atual: 0, pagina: 1, totalPaginas: null };
  }

  planoDiario(unidades: UnidadeTrinks[], desde: string, hoje: string): Progresso {
    const passos: Passo[] = [];
    for (const u of unidades) {
      passos.push({ tipo: 'clientes', unidade: u.unidade, estabelecimento: u.estabelecimento, filtro: { cadastroDesde: desde } });
      passos.push({ tipo: 'clientes', unidade: u.unidade, estabelecimento: u.estabelecimento, filtro: { alteracaoDesde: desde } });
    }
    for (const u of unidades) passos.push({ tipo: 'visitas', unidade: u.unidade, estabelecimento: u.estabelecimento, de: somarDias(desde, -1), ate: hoje });
    return { tipo: 'diaria', passos, atual: 0, pagina: 1, totalPaginas: null };
  }

  private comecar(progresso: Progresso, resumo: ResumoImportacao): void {
    this.rodando = emSegundoPlano(() => this.executar(progresso, resumo)).finally(() => {
      this.rodando = null;
    });
  }

  private async executar(p: Progresso, r: ResumoImportacao): Promise<void> {
    const e = this.o.empresaId;
    const a = this.o.armazem;
    await a.gravar(e, { situacao: 'rodando', progresso: p, resumo: r });
    try {
      while (p.atual < p.passos.length) {
        const passo = p.passos[p.atual]!;
        const pagina = await this.lerPagina(passo, p.pagina);
        if (r.aviso?.startsWith('Esperando o Trinks')) r.aviso = null;
        if (passo.tipo === 'clientes') await this.gravarClientes(passo.unidade, pagina.itens as TrinksClienteDetalhado[], r);
        else await this.gravarAgenda(passo.unidade, pagina.itens as AgendamentoDaAgenda[], r);
        p.totalPaginas = Math.max(1, pagina.totalPaginas || 1);
        if (p.pagina >= p.totalPaginas || p.pagina >= MAX_PAGINAS || !pagina.itens.length) {
          p.atual++;
          p.pagina = 1;
          p.totalPaginas = null;
        } else p.pagina++;
        await a.gravar(e, { progresso: p, resumo: r });
        if (p.atual < p.passos.length) await this.dormir(this.o.pausaMs ?? 2000);
      }
      const agora = this.agora();
      r.terminadaEm = agora.toISOString();
      if (p.tipo === 'completa') await a.apagarVisitasAntes(e, mesesAtras(dataISO(agora), MESES_VISITAS + 1));
      await a.gravar(e, {
        situacao: 'pronta',
        progresso: null,
        resumo: r,
        ...(p.tipo === 'completa' ? { ultimaCompletaEm: agora } : { ultimaSincEm: agora }),
      });
      this.log(
        'Importação do Trinks: pronta',
        `lidos=${r.lidos} novos=${r.novos} atualizados=${r.atualizados} iguais=${r.iguais} semTelefone=${r.semTelefone} juntados=${r.juntados} visitas=${r.visitas} erros=${r.erros}`,
      );
    } catch (x) {
      if (x instanceof ErroLimiteAgenda) {
        // trinks-limite: não é erro da importação: espera o Trinks liberar e continua sozinha (fica "rodando").
        r.aviso = `Esperando o Trinks liberar consultas. ${x.message} A importação continua sozinha de onde parou.`;
        await a.gravar(e, { situacao: 'rodando', progresso: p, resumo: r }).catch(() => undefined);
        this.log('Importação do Trinks: esperando a cota', `motivo=${x.motivo} passo=${p.atual + 1}/${p.passos.length} pagina=${p.pagina}`);
        return;
      }
      const status = (x as { status?: number }).status;
      r.aviso =
        status === 401 || status === 403
          ? 'O Trinks recusou a chave. Confira a chave em Mais › Conexões e toque em Continuar.'
          : 'O Trinks não respondeu. A importação parou no meio e continua de onde parou quando você tocar em Continuar (ou sozinha de madrugada).';
      await a.gravar(e, { situacao: 'erro', progresso: p, resumo: r }).catch(() => undefined);
      this.log('Importação do Trinks: parou', `status=${status ?? 'sem'} passo=${p.atual + 1}/${p.passos.length} pagina=${p.pagina}`);
    }
  }

  private async lerPagina(passo: Passo, pagina: number): Promise<PaginaTrinks<unknown>> {
    for (let t = 1; ; t++) {
      try {
        return passo.tipo === 'clientes'
          ? await this.o.trinks.listarClientesPagina(passo.estabelecimento, pagina, passo.filtro)
          : await this.o.trinks.listarAgendamentosPagina(passo.estabelecimento, passo.de, passo.ate, pagina);
      } catch (x) {
        const status = (x as { status?: number }).status;
        // trinks-limite: no limite, tentar de novo só gasta cota.
        if (x instanceof ErroLimiteAgenda || t >= TENTATIVAS_PAGINA || status === 401 || status === 403) throw x;
        await this.dormir(5000 * t);
      }
    }
  }

  private async gravarClientes(unidade: string, itens: TrinksClienteDetalhado[], r: ResumoImportacao): Promise<void> {
    const e = this.o.empresaId;
    const hoje = dataISO(this.agora());
    for (const c of itens) {
      if (!c || typeof c.id !== 'number') continue;
      r.lidos++;
      try {
        if (c.clienteDetalhes?.ativo === false) {
          r.inativos++;
          continue;
        }
        const tel = telefoneDoCliente(c);
        if (!tel) {
          r.semTelefone++;
          await this.o.armazem.ligarCliente(e, unidade, c.id, null, dadosDoCliente(c, hoje).nome ?? null);
          continue;
        }
        const telefone = await this.o.armazem.telefoneSalvo(e, tel);
        const dados = dadosDoCliente(c, hoje);
        const res = await this.o.armazem.preencherFicha(e, telefone, dados, QUEM_IMPORTA);
        if (res === 'novo') r.novos++;
        else if (res === 'atualizado') r.atualizados++;
        else r.iguais++;
        if (await this.o.armazem.ligarCliente(e, unidade, c.id, telefone, dados.nome ?? null)) r.juntados++;
      } catch {
        r.erros++;
      }
    }
  }

  private async gravarAgenda(unidade: string, itens: AgendamentoDaAgenda[], r: ResumoImportacao): Promise<void> {
    const agora = this.agora();
    try {
      this.o.aoLerAgenda?.(unidade, itens); // trinks-presenca
    } catch {
      /* quem ouve não atrapalha a importação */
    }
    const concluidas: VisitaTrinks[] = [];
    const nao: number[] = [];
    for (const ag of itens) {
      const clienteId = ag.cliente?.id;
      const dia = String(ag.dataHoraInicio ?? '').slice(0, 10);
      if (typeof clienteId !== 'number' || !/^\d{4}-\d{2}-\d{2}$/.test(dia)) continue;
      if (visitaConcluida(ag, agora)) {
        concluidas.push({
          agendamentoId: ag.id,
          clienteId,
          dia,
          servico: textoCurto(ag.servico?.nome),
          profissional: textoCurto(ag.profissional?.nome),
          valor: valorReais(ag.valor),
        });
      }
      else nao.push(ag.id);
    }
    try {
      r.visitas += await this.o.armazem.gravarVisitas(this.o.empresaId, unidade, concluidas, nao);
    } catch {
      r.erros++;
    }
  }

  resumoContatos(telefones?: string[]): Promise<ResumoTrinksContato[]> {
    return this.o.armazem.resumoContatos(this.o.empresaId, telefones, dataISO(this.agora()));
  }

  listarBase(f: FiltroBase): Promise<{ total: number; itens: ItemBase[] }> {
    return this.o.armazem.listarBase(this.o.empresaId, f, dataISO(this.agora()));
  }

  /** historico-trinks: os atendimentos concluídos da cliente (só das unidades que quem pede vê). */
  historico(telefone: string, unidades?: string[]): Promise<ItemHistoricoTrinks[]> {
    return this.o.armazem.historico(this.o.empresaId, telefone, unidades);
  }
}

// ---------------------------------------------------------------- memória

export class ArmazemImportacaoTrinksMemoria implements ArmazemImportacaoTrinks {
  private readonly estados = new Map<string, EstadoImportacao>();
  /** empresa|unidade|clienteId → telefone */
  readonly clientes = new Map<string, string | null>();
  /** empresa|unidade|agendamentoId → visita */
  readonly visitas = new Map<string, VisitaTrinks & { unidade: string; empresaId: string }>();

  constructor(private readonly fichas: ContatosMemoria) {}

  async estado(empresaId: string) {
    return structuredClone(this.estados.get(empresaId) ?? estadoVazio());
  }
  async gravar(empresaId: string, parcial: Partial<EstadoImportacao>) {
    this.estados.set(empresaId, { ...(this.estados.get(empresaId) ?? estadoVazio()), ...structuredClone(parcial) });
  }
  async reservarInicial(empresaId: string, em: Date) {
    const st = this.estados.get(empresaId) ?? estadoVazio();
    if (st.inicialEm) return false;
    this.estados.set(empresaId, { ...st, inicialEm: em });
    return true;
  }
  async telefoneSalvo(_empresaId: string, telefone: string) {
    return telefone;
  }
  async preencherFicha(empresaId: string, telefone: string, d: DadosFicha, quem: string) {
    const atual = await this.fichas.obter(empresaId, telefone);
    if (!atual) {
      await this.fichas.salvar(empresaId, { ...contatoVazio(telefone, d.nome ?? null), email: d.email ?? null, nascimento: d.nascimento ?? null }, quem);
      return 'novo' as const;
    }
    let mudou = false;
    if (d.nome && !nomeEhReal(atual.nome) && atual.nome !== d.nome) (atual.nome = d.nome), (mudou = true);
    if (d.email && !atual.email) (atual.email = d.email), (mudou = true);
    if (d.nascimento && !atual.nascimento) (atual.nascimento = d.nascimento), (mudou = true);
    if (!mudou) return 'igual' as const;
    await this.fichas.salvar(empresaId, atual, quem);
    return 'atualizado' as const;
  }
  /** agendar-cliente: empresa|unidade|clienteId → nome no Trinks */
  readonly nomes = new Map<string, string>();
  async ligarCliente(empresaId: string, unidade: string, clienteId: number, telefone: string | null, nome?: string | null) {
    const k = `${empresaId}|${unidade}|${clienteId}`;
    if (nome) this.nomes.set(k, nome);
    const nova = !this.clientes.has(k) || this.clientes.get(k) !== telefone;
    const outra =
      telefone !== null &&
      [...this.clientes.entries()].some(([kk, t]) => t === telefone && kk.startsWith(`${empresaId}|`) && kk.split('|')[1] !== unidade);
    const jaNaUnidade = telefone !== null && [...this.clientes.entries()].some(([kk, t]) => t === telefone && kk !== k && kk.startsWith(`${empresaId}|${unidade}|`));
    this.clientes.set(k, telefone);
    return nova && outra && !jaNaUnidade;
  }
  async gravarVisitas(empresaId: string, unidade: string, concluidas: VisitaTrinks[], nao: number[]) {
    let novas = 0;
    for (const v of concluidas) {
      const k = `${empresaId}|${unidade}|${v.agendamentoId}`;
      const antes = this.visitas.get(k);
      if (!antes) novas++;
      // historico-trinks: a visita que já existia ganha o detalhe que faltava (nunca perde o que tinha).
      this.visitas.set(k, {
        ...v,
        servico: v.servico ?? antes?.servico ?? null,
        profissional: v.profissional ?? antes?.profissional ?? null,
        valor: v.valor ?? antes?.valor ?? null,
        unidade,
        empresaId,
      });
    }
    for (const id of nao) this.visitas.delete(`${empresaId}|${unidade}|${id}`);
    return novas;
  }
  async apagarVisitasAntes(empresaId: string, dia: string) {
    for (const [k, v] of this.visitas) if (v.empresaId === empresaId && v.dia < dia) this.visitas.delete(k);
  }
  async resumoContatos(empresaId: string, telefones?: string[], hoje = dataISO(new Date())) {
    const so = telefones ? new Set(telefones) : null;
    const limite = mesesAtras12(hoje);
    const mapa = new Map<string, ResumoTrinksContato>();
    for (const [k, tel] of this.clientes) {
      const [emp, unidade, id] = k.split('|') as [string, string, string];
      if (emp !== empresaId || !tel || (so && !so.has(tel))) continue;
      const r = mapa.get(tel) ?? { telefone: tel, unidades: [], idsTrinks: {}, visitasAno: 0, ultimaVisita: null };
      if (!r.unidades.includes(unidade)) r.unidades.push(unidade);
      r.idsTrinks[unidade] = Number(id);
      for (const v of this.visitas.values()) {
        if (v.empresaId !== empresaId || v.unidade !== unidade || v.clienteId !== Number(id)) continue;
        if (v.dia >= limite) r.visitasAno++;
        if (!r.ultimaVisita || v.dia > r.ultimaVisita) r.ultimaVisita = v.dia;
      }
      mapa.set(tel, r);
    }
    for (const r of mapa.values()) r.unidades.sort();
    return [...mapa.values()];
  }
  async listarBase(empresaId: string, f: FiltroBase, hoje?: string) {
    const busca = (f.busca ?? '').trim().toLowerCase();
    const digitos = busca.replace(/\D/g, '');
    const itens: ItemBase[] = [];
    for (const r of await this.resumoContatos(empresaId, undefined, hoje)) {
      if (f.unidades && !r.unidades.some((u) => f.unidades!.includes(u))) continue;
      const nome = (await this.fichas.obter(empresaId, r.telefone))?.nome ?? null;
      if (busca && !(nome ?? '').toLowerCase().includes(busca) && !(digitos.length >= 3 && r.telefone.includes(digitos))) continue;
      itens.push({ ...r, nome });
    }
    itens.sort((a, b) => (b.ultimaVisita ?? '').localeCompare(a.ultimaVisita ?? '') || (a.nome ?? '').localeCompare(b.nome ?? '', 'pt-BR'));
    return { total: itens.length, itens: itens.slice(f.pagina * f.porPagina, (f.pagina + 1) * f.porPagina) };
  }
  async historico(empresaId: string, telefone: string, unidades?: string[]) {
    const ligados = new Set<string>();
    for (const [k, tel] of this.clientes) {
      const [emp, unidade, id] = k.split('|') as [string, string, string];
      if (emp === empresaId && tel === telefone && (!unidades || unidades.includes(unidade))) ligados.add(`${unidade}|${id}`);
    }
    const itens: ItemHistoricoTrinks[] = [];
    for (const v of this.visitas.values()) {
      if (v.empresaId !== empresaId || !ligados.has(`${v.unidade}|${v.clienteId}`)) continue;
      itens.push({ unidade: v.unidade, dia: v.dia, servico: v.servico ?? null, profissional: v.profissional ?? null, valor: v.valor ?? null });
    }
    return itens.sort((a, b) => b.dia.localeCompare(a.dia) || a.unidade.localeCompare(b.unidade));
  }
}

const mesesAtras12 = (hoje: string) => {
  const [a, m, d] = hoje.split('-');
  return `${Number(a) - 1}-${m}-${d}`;
};

// ---------------------------------------------------------------- Postgres

type LinhaEstado = {
  manter_sincronizado: boolean;
  inicial_em: Date | null;
  situacao: Situacao;
  progresso: Progresso | null;
  resumo: ResumoImportacao | null;
  ultima_completa_em: Date | null;
  ultima_sinc_em: Date | null;
};

const COLUNAS: Record<keyof EstadoImportacao, string> = {
  manterSincronizado: 'manter_sincronizado',
  inicialEm: 'inicial_em',
  situacao: 'situacao',
  progresso: 'progresso',
  resumo: 'resumo',
  ultimaCompletaEm: 'ultima_completa_em',
  ultimaSincEm: 'ultima_sinc_em',
};

export class ArmazemImportacaoTrinksPostgres implements ArmazemImportacaoTrinks {
  constructor(private readonly pool: pg.Pool) {}

  async estado(empresaId: string): Promise<EstadoImportacao> {
    const { rows } = await this.pool.query<LinhaEstado>(
      `select manter_sincronizado, inicial_em, situacao, progresso, resumo, ultima_completa_em, ultima_sinc_em
         from sintonia.trinks_importacao where empresa_id = $1`,
      [empresaId],
    );
    const r = rows[0];
    if (!r) return estadoVazio();
    return {
      manterSincronizado: r.manter_sincronizado,
      inicialEm: r.inicial_em,
      situacao: r.situacao,
      progresso: r.progresso,
      resumo: r.resumo,
      ultimaCompletaEm: r.ultima_completa_em,
      ultimaSincEm: r.ultima_sinc_em,
    };
  }

  async gravar(empresaId: string, parcial: Partial<EstadoImportacao>) {
    const chaves = (Object.keys(parcial) as Array<keyof EstadoImportacao>).filter((k) => parcial[k] !== undefined);
    if (!chaves.length) return;
    const valores = chaves.map((k) => {
      const v = parcial[k];
      return k === 'progresso' || k === 'resumo' ? (v === null ? null : JSON.stringify(v)) : v;
    });
    const cols = chaves.map((k) => COLUNAS[k]);
    await this.pool.query(
      `insert into sintonia.trinks_importacao (empresa_id, ${cols.join(', ')}) values ($1, ${cols.map((_, i) => `$${i + 2}`).join(', ')})
       on conflict (empresa_id) do update set ${cols.map((c) => `${c} = excluded.${c}`).join(', ')}, atualizado_em = now()`,
      [empresaId, ...valores],
    );
  }

  async reservarInicial(empresaId: string, em: Date) {
    await this.pool.query('insert into sintonia.trinks_importacao (empresa_id) values ($1) on conflict do nothing', [empresaId]);
    const r = await this.pool.query('update sintonia.trinks_importacao set inicial_em = $2, atualizado_em = now() where empresa_id = $1 and inicial_em is null', [
      empresaId,
      em,
    ]);
    return (r.rowCount ?? 0) > 0;
  }

  async telefoneSalvo(empresaId: string, telefone: string) {
    const { rows } = await this.pool.query<{ telefone: string }>(
      `select telefone from sintonia.contatos where empresa_id = $1 and telefone_chave = sintonia.telefone_chave($2)
        order by (telefone = $2) desc limit 1`,
      [empresaId, telefone],
    );
    return rows[0]?.telefone ?? telefone;
  }

  async preencherFicha(empresaId: string, telefone: string, d: DadosFicha, quem: string) {
    const { rows: atual } = await this.pool.query<{ nome: string | null }>('select nome from sintonia.contatos where empresa_id = $1 and telefone = $2', [
      empresaId,
      telefone,
    ]);
    const nomeAntes = atual[0]?.nome ?? null;
    const trocaNome = Boolean(d.nome) && !nomeEhReal(nomeAntes);
    // A troca de nome só vale se ninguém mexeu no nome entre a leitura e a gravação (is not distinct from o lido).
    const { rows } = await this.pool.query<{ novo: boolean }>(
      `insert into sintonia.contatos (empresa_id, telefone, nome, email, nascimento, atualizado_em, atualizado_por)
       values ($1, $2, $3, $4, $5::date, now(), $6)
       on conflict (empresa_id, telefone) do update set
         nome = case when $7::boolean and contatos.nome is not distinct from $8::text then excluded.nome else contatos.nome end,
         email = coalesce(contatos.email, excluded.email),
         nascimento = coalesce(contatos.nascimento, excluded.nascimento),
         atualizado_em = now(), atualizado_por = excluded.atualizado_por
       where ($7::boolean and contatos.nome is not distinct from $8::text and contatos.nome is distinct from excluded.nome)
          or (contatos.email is null and excluded.email is not null)
          or (contatos.nascimento is null and excluded.nascimento is not null)
       returning (xmax = 0) as novo`,
      [empresaId, telefone, d.nome ?? null, d.email ?? null, d.nascimento ?? null, quem, trocaNome, nomeAntes],
    );
    if (!rows[0]) return 'igual' as const;
    return rows[0].novo ? ('novo' as const) : ('atualizado' as const);
  }

  async ligarCliente(empresaId: string, unidade: string, clienteId: number, telefone: string | null, nome?: string | null) {
    const { rows } = await this.pool.query<{ antes: string | null; existia: boolean }>(
      `with antes as (select telefone from sintonia.trinks_clientes where empresa_id = $1 and unidade = $2 and cliente_id = $3)
       insert into sintonia.trinks_clientes (empresa_id, unidade, cliente_id, telefone, nome) values ($1, $2, $3, $4, $5)
       on conflict (empresa_id, unidade, cliente_id) do update set telefone = excluded.telefone,
         nome = coalesce(excluded.nome, trinks_clientes.nome), atualizado_em = now()
       returning (select telefone from antes) as antes, exists (select 1 from antes) as existia`,
      [empresaId, unidade, clienteId, telefone, nome ?? null],
    );
    if (!telefone || (rows[0]?.existia && rows[0].antes === telefone)) return false;
    const { rows: outras } = await this.pool.query<{ outra: boolean; mesma: boolean }>(
      `select bool_or(unidade <> $2) as outra, bool_or(unidade = $2 and cliente_id <> $3) as mesma
         from sintonia.trinks_clientes where empresa_id = $1 and telefone = $4`,
      [empresaId, unidade, clienteId, telefone],
    );
    return Boolean(outras[0]?.outra) && !outras[0]?.mesma;
  }

  async gravarVisitas(empresaId: string, unidade: string, concluidas: VisitaTrinks[], nao: number[]) {
    let novas = 0;
    if (concluidas.length) {
      // historico-trinks: a visita que já existia só ganha o detalhe que faltava ou mudou (nunca apaga o que tinha);
      // "novas" conta só as que entraram agora (xmax = 0), como antes.
      const { rows } = await this.pool.query<{ novo: boolean }>(
        `insert into sintonia.trinks_visitas as t (empresa_id, unidade, agendamento_id, cliente_id, dia, servico, profissional, valor)
         select $1, $2, x.a, x.c, x.d, x.s, x.p, x.v
           from unnest($3::bigint[], $4::bigint[], $5::date[], $6::text[], $7::text[], $8::numeric[]) as x(a, c, d, s, p, v)
         on conflict (empresa_id, unidade, agendamento_id) do update set
           servico = coalesce(excluded.servico, t.servico),
           profissional = coalesce(excluded.profissional, t.profissional),
           valor = coalesce(excluded.valor, t.valor)
         where (excluded.servico is not null and excluded.servico is distinct from t.servico)
            or (excluded.profissional is not null and excluded.profissional is distinct from t.profissional)
            or (excluded.valor is not null and excluded.valor is distinct from t.valor)
         returning (xmax = 0) as novo`,
        [
          empresaId,
          unidade,
          concluidas.map((v) => v.agendamentoId),
          concluidas.map((v) => v.clienteId),
          concluidas.map((v) => v.dia),
          concluidas.map((v) => v.servico ?? null),
          concluidas.map((v) => v.profissional ?? null),
          concluidas.map((v) => v.valor ?? null),
        ],
      );
      novas = rows.filter((r) => r.novo).length;
    }
    if (nao.length) {
      await this.pool.query('delete from sintonia.trinks_visitas where empresa_id = $1 and unidade = $2 and agendamento_id = any($3::bigint[])', [
        empresaId,
        unidade,
        nao,
      ]);
    }
    return novas;
  }

  async apagarVisitasAntes(empresaId: string, dia: string) {
    await this.pool.query('delete from sintonia.trinks_visitas where empresa_id = $1 and dia < $2::date', [empresaId, dia]);
  }

  private readonly sqlResumo = (filtro: string) => `
    with c as (
      select telefone, unidade, cliente_id from sintonia.trinks_clientes
       where empresa_id = $1 and telefone is not null ${filtro}
    ), v as (
      select c.telefone, count(*) filter (where t.dia >= ($2::date - interval '12 months')::date) as ano, max(t.dia) as ultima
        from c join sintonia.trinks_visitas t on t.empresa_id = $1 and t.unidade = c.unidade and t.cliente_id = c.cliente_id
       group by c.telefone
    )
    select c.telefone, array_agg(distinct c.unidade order by c.unidade) as unidades, jsonb_object_agg(c.unidade, c.cliente_id) as ids,
           coalesce(max(v.ano), 0)::int as visitas_ano, to_char(max(v.ultima), 'YYYY-MM-DD') as ultima_visita
      from c left join v on v.telefone = c.telefone
     group by c.telefone`;

  async resumoContatos(empresaId: string, telefones?: string[], hoje = dataISO(new Date())) {
    const { rows } = await this.pool.query<{ telefone: string; unidades: string[]; ids: Record<string, number>; visitas_ano: number; ultima_visita: string | null }>(
      this.sqlResumo(telefones ? 'and telefone = any($3::text[])' : ''),
      telefones ? [empresaId, hoje, telefones] : [empresaId, hoje],
    );
    return rows.map((r) => ({
      telefone: r.telefone,
      unidades: r.unidades,
      idsTrinks: Object.fromEntries(Object.entries(r.ids).map(([k, v]) => [k, Number(v)])),
      visitasAno: r.visitas_ano,
      ultimaVisita: r.ultima_visita,
    }));
  }

  async listarBase(empresaId: string, f: FiltroBase, hoje = dataISO(new Date())) {
    const busca = (f.busca ?? '').trim();
    const digitos = busca.replace(/\D/g, '');
    const { rows } = await this.pool.query<{
      telefone: string;
      unidades: string[];
      ids: Record<string, number>;
      visitas_ano: number;
      ultima_visita: string | null;
      nome: string | null;
      total: string;
    }>(
      `with r as (${this.sqlResumo('')})
       select r.*, ct.nome, count(*) over () as total
         from r left join sintonia.contatos ct on ct.empresa_id = $1 and ct.telefone = r.telefone
        where ($3::text[] is null or r.unidades && $3::text[])
          and ($4 = '' or ct.nome ilike '%' || $4 || '%' or ($5 <> '' and r.telefone like '%' || $5 || '%'))
        order by r.ultima_visita desc nulls last, ct.nome nulls last
        limit $6 offset $7`,
      [empresaId, hoje, f.unidades ?? null, busca.replace(/[%_\\]/g, ''), digitos.length >= 3 ? digitos : '', f.porPagina, f.pagina * f.porPagina],
    );
    return {
      total: Number(rows[0]?.total ?? 0),
      itens: rows.map((r) => ({
        telefone: r.telefone,
        nome: r.nome,
        unidades: r.unidades,
        idsTrinks: Object.fromEntries(Object.entries(r.ids).map(([k, v]) => [k, Number(v)])),
        visitasAno: r.visitas_ano,
        ultimaVisita: r.ultima_visita,
      })),
    };
  }

  async historico(empresaId: string, telefone: string, unidades?: string[]) {
    const { rows } = await this.pool.query<{ unidade: string; dia: string; servico: string | null; profissional: string | null; valor: string | null }>(
      `select v.unidade, to_char(v.dia, 'YYYY-MM-DD') as dia, v.servico, v.profissional, v.valor
         from sintonia.trinks_clientes c
         join sintonia.trinks_visitas v on v.empresa_id = c.empresa_id and v.unidade = c.unidade and v.cliente_id = c.cliente_id
        where c.empresa_id = $1 and c.telefone = $2 and ($3::text[] is null or c.unidade = any($3::text[]))
        order by v.dia desc, v.unidade
        limit 500`,
      [empresaId, telefone, unidades ?? null],
    );
    return rows.map((r) => ({ unidade: r.unidade, dia: r.dia, servico: r.servico, profissional: r.profissional, valor: r.valor === null ? null : Number(r.valor) }));
  }
}
