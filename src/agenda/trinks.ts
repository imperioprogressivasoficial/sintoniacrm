import { normalizarCelular, partesTrinks } from '../util/telefone.js';
import { MIN, HORA, normalizarHora } from '../util/tempo.js';
import { ClienteHttpFila, type ConfigLimite, type MetodoHttp } from './fila-http.js';
import {
  ErroAgenda,
  type AgendamentoDaAgenda,
  type AgendamentoDoSistema,
  type ClienteAgenda,
  type DadosExtrasCliente,
  type DadosNovoAgendamento,
  type FiltrosHorarios,
  type ProfissionalAgenda,
  type ProfissionalComHorarios,
  type ServicoAgenda,
  type SistemaAgenda,
} from './sistema.js';

/**
 * Cliente da API do Trinks (https://api.trinks.com/v1), conforme o OpenAPI público
 * em trinks.readme.io. Autenticação: header X-Api-Key + header estabelecimentoId.
 *
 * Cuidados com a cota (a mesma chave é usada pelo cashback no n8n):
 * - limites do Trinks (trinks.readme.io › Limites de requisição): 60 chamadas por minuto e 5.000 por mês por chave
 *   (padrão; dá para comprar mais). Estourou: 429. O do minuto volta no minuto seguinte; o do mês ("Limit Exceeded")
 *   só no próximo ciclo, e não há aviso antes;
 * - fila única com pausa mínima entre chamadas, gente na frente do segundo plano, disjuntor no 429 e a cota do mês
 *   dividida (fila-http.ts);
 * - cache de serviços/profissionais (horas, guardado no banco: sobrevive a publicação) e de horários vagos (minutos).
 */

export type TrinksServico = ServicoAgenda;
export type TrinksProfissional = ProfissionalAgenda;
export type TrinksProfissionalComAgenda = ProfissionalComHorarios;
export type TrinksCliente = ClienteAgenda;
export type TrinksAgendamento = AgendamentoDoSistema;

interface Paginado<T> {
  page: number;
  totalPages: number;
  totalRecords?: number;
  data: T[] | null;
}

/** importar-trinks: uma página da listagem, como o importador usa (página, total de páginas e itens). */
export interface PaginaTrinks<T> {
  pagina: number;
  totalPaginas: number;
  total?: number;
  itens: T[];
}

/** importar-trinks: cliente da listagem com IncluirDetalhes (e-mail, nascimento e telefones em texto). */
export interface TrinksClienteDetalhado extends TrinksCliente {
  email?: string | null;
  clienteDetalhes?: {
    email?: string | null;
    dataNascimento?: string | null;
    telefone?: string[] | null;
    ativo?: boolean | null;
  } | null;
}

/** importar-trinks: filtros da listagem de clientes (AAAA-MM-DD). */
export interface FiltroClientesTrinks {
  cadastroDesde?: string;
  alteracaoDesde?: string;
}

export class ErroTrinks extends ErroAgenda {}

/** Cota padrão de uma chave do Trinks (chamadas por mês). */
export const COTA_MES_TRINKS = 5000;

export interface OpcoesTrinks {
  apiKey: string;
  baseUrl?: string;
  /** Pausa mínima entre chamadas (ms). */
  intervaloMs?: number;
  /** Disjuntor e cota do mês (trinks-limite). Padrão: cota de 5.000 chamadas por mês, como a chave padrão do Trinks. */
  limites?: Partial<ConfigLimite> | (() => Partial<ConfigLimite>);
  fetchFn?: typeof fetch;
  agora?: () => number;
  dormir?: (ms: number) => Promise<void>;
}

export class ClienteTrinks extends ClienteHttpFila implements SistemaAgenda {
  readonly sistema = 'trinks' as const;
  protected readonly rotulo = 'Trinks';

  constructor(private readonly opcoes: OpcoesTrinks) {
    const l = opcoes.limites;
    super({
      ...opcoes,
      baseUrl: opcoes.baseUrl ?? 'https://api.trinks.com',
      limites: () => ({ cotaMes: COTA_MES_TRINKS, ...(typeof l === 'function' ? l() : (l ?? {})) }),
    });
  }

  protected erroHttp(status: number, mensagem: string): Error {
    return new ErroTrinks(status, mensagem);
  }

  /** Troca a chave sem reiniciar (tela de Conexões). Limpa o cache, que pode ser de outra conta. */
  definirChave(apiKey: string): void {
    if (this.opcoes.apiKey === apiKey) return;
    this.opcoes.apiKey = apiKey;
    this.limparCache();
  }

  // ---------- leitura (com cache) ----------

  async listarServicos(estabelecimentoId: string): Promise<TrinksServico[]> {
    return this.emCacheDuravel('servicos', estabelecimentoId, 6 * HORA, () =>
      this.todasAsPaginas<TrinksServico>(estabelecimentoId, '/v1/servicos', { pageSize: '50' }),
    );
  }

  async listarProfissionais(estabelecimentoId: string): Promise<TrinksProfissional[]> {
    return this.emCacheDuravel('profissionais', estabelecimentoId, 6 * HORA, () =>
      this.todasAsPaginas<TrinksProfissional>(estabelecimentoId, '/v1/profissionais', { pageSize: '50' }),
    );
  }

  /**
   * Horários vagos do dia por profissional. O Trinks já calcula onde cabe a duração do serviço.
   * Cache curto: o suficiente para várias clientes perguntando o mesmo dia não gastarem cota.
   */
  async horariosVagos(
    estabelecimentoId: string,
    data: string,
    filtros: FiltrosHorarios = {},
  ): Promise<TrinksProfissionalComAgenda[]> {
    const query: Record<string, string> = {};
    if (filtros.servicoId) query.servicoId = String(filtros.servicoId);
    if (filtros.profissionalId) query.profissionalId = String(filtros.profissionalId);
    query.intervalos = String(filtros.intervalos ?? 30);
    const chave = `vagos:${estabelecimentoId}:${data}:${JSON.stringify(query)}`;
    return this.emCache(chave, 5 * MIN, () =>
      this.todasAsPaginas<TrinksProfissionalComAgenda>(
        estabelecimentoId,
        `/v1/agendamentos/profissionais/${encodeURIComponent(data)}`,
        query,
        'page',
      ),
    );
  }

  /** Busca a cliente pelo celular. Confere o número exato, porque o Trinks busca por trecho. */
  async buscarClientePorTelefone(estabelecimentoId: string, telefone: string): Promise<TrinksCliente | null> {
    const alvo = normalizarCelular(telefone);
    if (!alvo) return null;
    const r = await this.pedir<Paginado<TrinksCliente>>(estabelecimentoId, 'GET', '/v1/clientes', {
      query: { Telefone: alvo.slice(2), PageSize: '50' },
    });
    for (const c of r.data ?? []) {
      for (const t of c.telefones ?? []) {
        const n = normalizarCelular(`${t.ddi ?? ''}${t.ddd ?? ''}${t.telefone ?? ''}`);
        if (n === alvo) return c;
      }
    }
    return null;
  }

  async listarAgendamentosDoCliente(
    estabelecimentoId: string,
    clienteId: number,
    dataInicio?: string,
    dataFim?: string,
  ): Promise<TrinksAgendamento[]> {
    const query: Record<string, string> = { clienteId: String(clienteId), pageSize: '50' };
    if (dataInicio) query.dataInicio = dataInicio;
    if (dataFim) query.dataFim = dataFim;
    const r = await this.pedir<Paginado<TrinksAgendamento>>(estabelecimentoId, 'GET', '/v1/agendamentos', { query });
    // Status 9 = cancelado no Trinks.
    return (r.data ?? []).map((a) => ({ ...a, cancelado: a.status?.id === 9 }));
  }

  /**
   * A agenda inteira do estabelecimento no período (GET /v1/agendamentos com dataInicio/dataFim e sem clienteId),
   * com o que a recepção marcou direto no Trinks. Sem cache aqui: quem chama (agenda-externa.ts) guarda por 1 minuto.
   * Status 9 = cancelado no Trinks.
   */
  async listarAgendamentosDoPeriodo(estabelecimentoId: string, dataInicio: string, dataFim: string): Promise<AgendamentoDaAgenda[]> {
    const lista = await this.todasAsPaginas<AgendamentoDaAgenda>(estabelecimentoId, '/v1/agendamentos', {
      dataInicio,
      dataFim,
      pageSize: '50',
    });
    return lista.filter((a) => a && typeof a.id === 'number').map((a) => ({ ...a, cancelado: a.status?.id === 9 }));
  }

  /**
   * importar-trinks: uma página de TODOS os clientes do estabelecimento (GET /v1/clientes, 50 por página, em ordem de
   * nome), com os detalhes (e-mail, nascimento). Filtros: cadastrados ou alterados desde uma data (sincronizar).
   */
  async listarClientesPagina(estabelecimentoId: string, pagina: number, filtros: FiltroClientesTrinks = {}): Promise<PaginaTrinks<TrinksClienteDetalhado>> {
    const query: Record<string, string> = { Page: String(pagina), PageSize: '50', IncluirDetalhes: 'true' };
    if (filtros.cadastroDesde) query.DataCadastroInicio = filtros.cadastroDesde;
    if (filtros.alteracaoDesde) query.DataAlteracaoCadastralInicio = filtros.alteracaoDesde;
    const r = await this.pedir<Paginado<TrinksClienteDetalhado>>(estabelecimentoId, 'GET', '/v1/clientes', { query });
    return { pagina: r.page ?? pagina, totalPaginas: r.totalPages ?? 1, total: r.totalRecords, itens: r.data ?? [] };
  }

  /** importar-trinks: uma página da agenda inteira do período (sem o limite de 20 páginas do listarAgendamentosDoPeriodo). */
  async listarAgendamentosPagina(estabelecimentoId: string, dataInicio: string, dataFim: string, pagina: number): Promise<PaginaTrinks<AgendamentoDaAgenda>> {
    const r = await this.pedir<Paginado<AgendamentoDaAgenda>>(estabelecimentoId, 'GET', '/v1/agendamentos', {
      query: { dataInicio, dataFim, page: String(pagina), pageSize: '50' },
    });
    const itens = (r.data ?? []).filter((a) => a && typeof a.id === 'number').map((a) => ({ ...a, cancelado: a.status?.id === 9 }));
    return { pagina: r.page ?? pagina, totalPaginas: r.totalPages ?? 1, total: r.totalRecords, itens };
  }

  // ---------- escrita ----------

  async criarCliente(estabelecimentoId: string, nome: string, telefone: string, extras: DadosExtrasCliente = {}): Promise<number> {
    const tel = normalizarCelular(telefone);
    if (!tel) throw new Error(`Telefone inválido para cadastro: ${telefone}`);
    const p = partesTrinks(tel);
    const r = await this.pedir<{ id: number }>(estabelecimentoId, 'POST', '/v1/clientes', {
      corpo: {
        nome,
        telefones: [{ ddi: p.ddi, ddd: p.ddd, numero: p.numero, tipoId: 6 }],
        // serena-regras: cliente nova informa nascimento e e-mail no WhatsApp.
        ...(extras.email ? { email: extras.email } : {}),
        ...(extras.dataNascimento ? { dataNascimento: extras.dataNascimento } : {}),
      },
    });
    return r.id;
  }

  /**
   * serena-regras: clientes pelo nome (o Trinks busca por trecho). Segunda chave para achar o cadastro de quem
   * escreve de outro número: quem chama confere o nome inteiro e confirma com a cliente.
   */
  async buscarClientesPorNome(estabelecimentoId: string, nome: string): Promise<TrinksCliente[]> {
    const n = nome.trim();
    if (n.length < 3) return [];
    const r = await this.pedir<Paginado<TrinksCliente>>(estabelecimentoId, 'GET', '/v1/clientes', { query: { Nome: n, PageSize: '20' } });
    return r.data ?? [];
  }

  /**
   * Cria o agendamento. Atenção (regra do Trinks): a API NÃO confere conflito de horário.
   * Por isso sempre reconsultamos os horários vagos sem cache antes de gravar.
   */
  async criarAgendamento(
    estabelecimentoId: string,
    dados: DadosNovoAgendamento,
  ): Promise<number> {
    this.invalidar(`vagos:${estabelecimentoId}:${dados.data}:`);
    const agenda = await this.horariosVagos(estabelecimentoId, dados.data, {
      servicoId: dados.servicoId,
      profissionalId: dados.profissionalId,
    });
    const prof = agenda.find((p) => p.id === dados.profissionalId);
    const hora = normalizarHora(dados.hora); // "9:00" do Trinks e "09:00" da tela são o mesmo horário
    if (!hora || !prof?.horariosVagos?.some((h) => normalizarHora(h) === hora)) {
      throw new ErroTrinks(409, `O horário ${dados.hora} de ${dados.data} não está mais livre.`);
    }
    const r = await this.pedir<{ id: number }>(estabelecimentoId, 'POST', '/v1/agendamentos', {
      corpo: {
        clienteId: dados.clienteId,
        servicoId: dados.servicoId,
        profissionalId: dados.profissionalId,
        dataHoraInicio: `${dados.data}T${hora}:00`,
        duracaoEmMinutos: dados.duracaoEmMinutos,
        valor: dados.valor,
        observacoes: dados.observacoes,
        confirmado: true,
      },
    });
    this.invalidar(`vagos:${estabelecimentoId}:${dados.data}:`);
    return r.id;
  }

  /** Cancela no Trinks (PATCH /v1/agendamentos/{id}/status/cancelado) e libera o cache de horários. */
  async cancelarAgendamento(estabelecimentoId: string, agendamentoId: number): Promise<void> {
    await this.pedir(estabelecimentoId, 'PATCH', `/v1/agendamentos/${agendamentoId}/status/cancelado`);
    this.invalidar(`vagos:${estabelecimentoId}:`);
  }

  async testar(estabelecimentoId: string): Promise<string> {
    return `${(await this.listarProfissionais(estabelecimentoId)).length} profissionais`;
  }

  // ---------- infraestrutura ----------

  private async todasAsPaginas<T>(
    estabelecimentoId: string,
    caminho: string,
    query: Record<string, string>,
    nomePagina = 'page',
  ): Promise<T[]> {
    const itens: T[] = [];
    for (let pagina = 1; pagina <= 20; pagina++) {
      const r = await this.pedir<Paginado<T>>(estabelecimentoId, 'GET', caminho, {
        query: { ...query, [nomePagina]: String(pagina) },
      });
      itens.push(...(r.data ?? []));
      if (pagina >= (r.totalPages ?? 1)) break;
    }
    return itens;
  }

  private pedir<T>(
    estabelecimentoId: string,
    metodo: MetodoHttp,
    caminho: string,
    op: { query?: Record<string, string>; corpo?: unknown } = {},
  ): Promise<T> {
    return this.enfileirar<T>(metodo, caminho, { ...op, cabecalhos: { 'X-Api-Key': this.opcoes.apiKey, estabelecimentoId } });
  }
}
