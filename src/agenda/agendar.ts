import type { Agendamento, Conversa, UnidadeId } from '../domain.js';
import { ehRoteador, ErroAgenda, NOMES_SISTEMA, type AgendaDaUnidade, type DadosExtrasCliente, type FonteAgenda } from './sistema.js';
import { espelhoAtivo } from './espelho.js';
import { aposAgendar, vinculoDaConversa } from './cliente-agenda.js';
import { unidadeDe } from '../unidades.js';
import { deDataEHora, dataISO, DIA, horaHHmm, normalizarHora } from '../util/tempo.js';

/**
 * Um único caminho para marcar horário no sistema de agenda da unidade (Trinks, Avec ou AppBarber),
 * usado tanto pela IA quanto pelo botão "Agendar" do CRM. Assim as regras (cliente certa, preço do
 * sistema, conferência de conflito) são sempre as mesmas, não importa quem agendou.
 */

export interface PedidoAgendamento {
  unidade: UnidadeId;
  servicoId: number;
  profissionalId: number;
  data: string; // AAAA-MM-DD
  hora: string; // HH:mm
  /** Usado só se a cliente ainda não tiver cadastro no sistema de agenda. */
  nomeCliente: string;
  /** Quem agendou, gravado na observação do agendamento. */
  origem: string;
  /**
   * serena-regras: a cliente no sistema já conhecida (achada pela IA, ex. pelo nome). Sem: a da conversa (id do Trinks
   * guardado ou pelo telefone) e, sem cadastro, cria uma nova.
   */
  clienteId?: number;
  /** serena-regras: o horário é para outra pessoa (não usa nem grava o cadastro da dona da conversa). */
  paraOutraPessoa?: { telefone?: string };
  /** serena-regras: nascimento e e-mail da cliente nova (vão para o cadastro). */
  extrasCliente?: DadosExtrasCliente;
  /** serena-regras: marcas que vão no começo da observação (ex.: "PD" = profissional pedida pela cliente). */
  marcas?: string[];
  /**
   * agendar-cliente: a equipe conferiu e é cliente nova: cria o cadastro (só agora, na confirmação), sem reaproveitar
   * o cadastro de outra pessoa com o mesmo telefone. `conferirTelefone`: antes de criar, consulta o sistema pelo
   * telefone e, se já existe cadastro, para (ErroAgendamento 'cliente_existe') em vez de criar duplicado.
   */
  criarNova?: { conferirTelefone: boolean };
}

export interface ResultadoAgendamento {
  agendamento: Agendamento;
  clienteTrinksId: number;
  valor: number;
}

export class ErroAgendamento extends Error {
  constructor(
    readonly codigo: 'sem_agenda' | 'servico' | 'horario_ocupado' | 'data_passada' | 'cliente_existe',
    mensagem: string,
    /** agendar-cliente: o cadastro que já existe (cliente_existe). */
    readonly cliente?: { id: number; nome: string | null },
  ) {
    super(mensagem);
  }
}

export function estabelecimentoDa(unidade: UnidadeId): string {
  const u = unidadeDe(unidade);
  if (!u.agendaAberta || !u.trinksEstabelecimentoId) {
    throw new ErroAgendamento('sem_agenda', `A unidade ${u.nome} ainda não tem agenda no Trinks.`);
  }
  return u.trinksEstabelecimentoId;
}

/**
 * Sistema e local (estabelecimento/loja) da unidade. Com um roteador, vale a escolha de Conexões › Agenda;
 * com um sistema só (jeito antigo e testes), é o Trinks com o estabelecimento de src/unidades.ts.
 */
export function agendaDaUnidade(fonte: FonteAgenda, unidade: UnidadeId): AgendaDaUnidade {
  if (ehRoteador(fonte)) return fonte.paraUnidade(unidade);
  return { sistema: fonte, tipo: fonte.sistema ?? 'trinks', local: estabelecimentoDa(unidade) };
}

export async function agendar(
  fonte: FonteAgenda,
  conversa: Conversa,
  p: PedidoAgendamento,
  agora: Date,
): Promise<ResultadoAgendamento> {
  const { sistema: agenda, tipo, local: est } = agendaDaUnidade(fonte, p.unidade);
  const nomeSistema = NOMES_SISTEMA[tipo];
  const hora = p.hora.padStart(5, '0');
  const inicio = deDataEHora(p.data, hora);
  if (inicio.getTime() <= agora.getTime()) {
    throw new ErroAgendamento('data_passada', 'Esse horário já passou.');
  }

  const servico = (await agenda.listarServicos(est)).find((s) => s.id === p.servicoId);
  if (!servico) throw new ErroAgendamento('servico', `Serviço não encontrado no ${nomeSistema}.`);
  const profissional = (await agenda.listarProfissionais(est)).find((x) => x.id === p.profissionalId);

  // O id guardado na conversa é do Trinks: em outro sistema, a cliente é procurada pelo telefone.
  // serena-regras: para outra pessoa, procura pelo telefone dela (se veio) e cria com o nome dela; nunca usa o da dona.
  const telefone = p.paraOutraPessoa ? p.paraOutraPessoa.telefone || conversa.telefone : conversa.telefone;
  let clienteId: number | undefined;
  let nomeCadastro: string | null = null;
  let criada = false;
  if (p.clienteId) clienteId = p.clienteId;
  else if (p.criarNova) {
    // agendar-cliente: cliente nova conferida pela equipe. Ainda assim, nunca cria duplicado do mesmo telefone sem ver.
    if (p.criarNova.conferirTelefone && (!p.paraOutraPessoa || p.paraOutraPessoa.telefone)) {
      const ja = await agenda.buscarClientePorTelefone(est, telefone);
      if (ja) throw new ErroAgendamento('cliente_existe', `Já existe cadastro ${tipo === 'avec' ? 'na' : 'no'} ${nomeSistema} com este telefone${ja.nome ? ` (${ja.nome.trim()})` : ''}. Confira quem é antes de agendar.`, { id: ja.id, nome: ja.nome?.trim() || null });
    }
  } else if (p.paraOutraPessoa) {
    if (p.paraOutraPessoa.telefone) clienteId = (await agenda.buscarClientePorTelefone(est, p.paraOutraPessoa.telefone))?.id;
  } else {
    // agendar-cliente: o cadastro que a equipe já escolheu para esta conversa (vínculo) vem antes de tudo.
    clienteId = (await vinculoDaConversa(conversa, p.unidade, tipo))?.clienteId ?? (tipo === 'trinks' ? conversa.trinksClienteId : undefined);
    if (!clienteId) {
      const achada = await agenda.buscarClientePorTelefone(est, conversa.telefone);
      clienteId = achada?.id;
      nomeCadastro = achada?.nome?.trim() || null;
    }
  }
  /* dono 02/12 ("pq ela não agendou?"): o cadastro da cliente nova não pode derrubar o agendamento. Se o sistema
     recusar (400: e-mail já usado em outro cadastro, data de nascimento em outro formato...), confere de novo pelo
     telefone e, sem achar, cria só com nome e telefone; e-mail e nascimento vão na observação do horário. */
  let extrasNaObs: DadosExtrasCliente | null = null;
  const criarSeguro = async (): Promise<number> => {
    try {
      return await agenda.criarCliente(est, p.nomeCliente, telefone, p.extrasCliente);
    } catch (e) {
      if (!(e instanceof ErroAgenda) || e.status !== 400) throw e;
      const ja = await agenda.buscarClientePorTelefone(est, telefone).catch(() => null);
      if (ja?.id) {
        nomeCadastro = ja.nome?.trim() || null;
        criada = false;
        return ja.id;
      }
      const ex = p.extrasCliente ?? {};
      if (!ex.email && !ex.dataNascimento) throw e;
      extrasNaObs = ex;
      return agenda.criarCliente(est, p.nomeCliente, telefone, {});
    }
  };
  if (!clienteId) {
    criada = true;
    clienteId = await criarSeguro();
  }

  const valor = servico.valorPromocional ?? servico.preco;
  const obsExtras = () => {
    const ex = extrasNaObs as DadosExtrasCliente | null;
    if (!ex) return '';
    const nasc = ex.dataNascimento ? ex.dataNascimento.split('-').reverse().join('/') : '';
    return ` - Cliente nova: ${[ex.email ? `e-mail ${ex.email}` : '', nasc ? `nascimento ${nasc}` : ''].filter(Boolean).join(', ')}`;
  };
  try {
    const marcar = (id: number) => agenda.criarAgendamento(est, {
      clienteId: id,
      servicoId: servico.id,
      profissionalId: p.profissionalId,
      data: p.data,
      hora,
      duracaoEmMinutos: servico.duracaoEmMinutos,
      valor,
      observacoes: `${p.marcas?.length ? `${p.marcas.join(' ')} - ` : ''}Agendado por ${p.origem} (Sintonia)${obsExtras()}`,
    });
    let trinksId: Awaited<ReturnType<typeof marcar>>;
    try {
      trinksId = await marcar(clienteId);
    } catch (e1) {
      // dono 01/12: o sistema de agenda disse que o cadastro não existe NESTA unidade (id guardado de outra unidade ou
      // antigo): procura de novo pelo telefone aqui; sem achar, cria; e tenta uma vez mais.
      if (!(e1 instanceof ErroAgenda) || e1.status !== 400 || !/cliente/i.test(e1.message) || criada) throw e1;
      const achada = await agenda.buscarClientePorTelefone(est, telefone).catch(() => null);
      if (achada?.id && achada.id !== clienteId) { clienteId = achada.id; nomeCadastro = achada.nome?.trim() || nomeCadastro; }
      else { criada = true; clienteId = await criarSeguro(); }
      trinksId = await marcar(clienteId);
    }
    // agendar-cliente: a cliente fica na base (próxima busca acha sem gastar cota) e, se é a da conversa, o vínculo.
    await aposAgendar(conversa, p.unidade, tipo, { id: clienteId, nome: criada ? p.nomeCliente.trim() : nomeCadastro, telefone: criada || !p.paraOutraPessoa ? telefone : null }, {
      paraOutra: Boolean(p.paraOutraPessoa),
      por: p.origem,
    });
    espelhoAtivo()?.sujar(p.unidade, p.data); // serena-regras: o espelho relê o dia agora
    return {
      clienteTrinksId: clienteId,
      valor,
      agendamento: {
        trinksId,
        unidade: p.unidade,
        servico: servico.nome,
        profissional: profissional?.apelido || profissional?.nome,
        inicio,
        duracaoMin: servico.duracaoEmMinutos,
      },
    };
  } catch (e) {
    if (e instanceof ErroAgenda && e.status === 409) {
      throw new ErroAgendamento('horario_ocupado', `O horário ${hora} de ${p.data} acabou de ser ocupado. Escolha outro.`);
    }
    throw e;
  }
}

/** Nome antigo, mantido para quem já importa. */
export const agendarNoTrinks = agendar;

/** Horários livres de um dia, já sem os que passaram (o Trinks devolve os de hoje que já foram). */
export async function horariosLivres(
  fonte: FonteAgenda,
  unidade: UnidadeId,
  data: string,
  servicoId: number,
  profissionalId: number | undefined,
  agora: Date,
  op: { espelho?: boolean } = {},
): Promise<Array<{ profissionalId: number; profissional: string | null; horarios: string[] }>> {
  if (data < dataISO(agora)) return [];
  if (data > dataISO(new Date(agora.getTime() + 120 * DIA))) return [];
  const { sistema, local } = agendaDaUnidade(fonte, unidade);
  // serena-regras: o espelho da agenda responde na hora quando está em dia (quem grava confere no sistema).
  const doEspelho = op.espelho ? espelhoAtivo()?.vagosDe(unidade, data, servicoId) : null;
  const lista = doEspelho
    ? doEspelho.filter((p) => !profissionalId || p.profissionalId === profissionalId).map((p) => ({ id: p.profissionalId, nome: p.profissional, horariosVagos: p.horarios }))
    : await sistema.horariosVagos(local, data, { servicoId, profissionalId });
  const limite = agora.getTime() + 30 * 60_000;
  /* agendar-servicos (dono 01/12: "fica botando que os horários estão ocupados e às vezes não estão"): a hora vem
     normalizada ("9:00"/"09:00:00" → "09:00"), sem repetir, em ordem; o corte de "já passou" é pelo relógio da Bahia
     (deDataEHora), nunca por comparação de texto. Hora que não dá para ler não derruba a lista inteira. */
  return lista
    .map((p) => ({
      profissionalId: p.id,
      profissional: p.nome,
      horarios: [...new Set((p.horariosVagos ?? []).map(normalizarHora).filter((h): h is string => Boolean(h)))]
        .filter((h) => deDataEHora(data, h).getTime() > limite)
        .sort(),
    }))
    .filter((p) => p.horarios.length > 0);
}

/**
 * dono 01/12 ("não recebi a mensagem modelo de agendamento confirmado com nome da unidade e as orientações"): a
 * confirmação da unidade escrita em Jeito de atender › Mensagens prontas, com os colchetes trocados pelos dados do
 * agendamento. [NOME] [PRIMEIRO NOME] [DATA] [DIA] [DIA DA SEMANA] [HORÁRIO] [HORA] [SERVIÇO] [PROFISSIONAL] [UNIDADE] [ENDEREÇO].
 */
export function preencherConfirmacao(modelo: string, nome: string | undefined, r: ResultadoAgendamento): string {
  const a = r.agendamento;
  const u = unidadeDe(a.unidade);
  const sem = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase().replace(/\s+/g, ' ').trim();
  const dia = dataISO(a.inicio).split('-').reverse().slice(0, 2).join('/');
  const semana = a.inicio.toLocaleDateString('pt-BR', { weekday: 'long', timeZone: 'America/Bahia' });
  const valores: Record<string, string> = {
    'NOME': nome?.trim() || '',
    'PRIMEIRO NOME': nome?.trim().split(/\s+/)[0] || '',
    'DATA': dia,
    'DIA': dia,
    'DIA DA SEMANA': semana,
    'HORARIO': horaHHmm(a.inicio),
    'HORA': horaHHmm(a.inicio),
    'SERVICO': a.servico,
    'PROFISSIONAL': a.profissional ?? '',
    'UNIDADE': u.nome,
    'ENDERECO': (u as { endereco?: string }).endereco ?? '',
  };
  return modelo.replace(/\[([^\]]{2,30})\]/g, (todo, chave: string) => (sem(chave) in valores ? valores[sem(chave)]! : todo)).trim();
}

/** Mensagem de confirmação padrão que a atendente pode mandar ao agendar pelo botão. */
export function textoConfirmacao(nome: string | undefined, r: ResultadoAgendamento): string {
  const a = r.agendamento;
  const dia = dataISO(a.inicio).split('-').reverse().slice(0, 2).join('/');
  const hora = horaHHmm(a.inicio);
  const com = a.profissional ? ` com ${a.profissional}` : '';
  const primeiro = nome?.split(' ')[0];
  return `${primeiro ? `Prontinho, ${primeiro}! ` : 'Prontinho! '}Seu horário está confirmado: ${a.servico}, dia ${dia} às ${hora}${com}, no ${unidadeDe(a.unidade).nome}. Te mando um lembrete na véspera.`;
}
