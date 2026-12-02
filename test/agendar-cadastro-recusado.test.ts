import { describe, expect, it } from 'vitest';
import { agendar } from '../src/agenda/agendar.js';
import { ErroTrinks } from '../src/agenda/trinks.js';
import type { Agenda } from '../src/ai/ferramentas.js';
import type { Conversa } from '../src/domain.js';
import { bahia } from '../src/util/tempo.js';

/* dono 02/12 ("pq ela não agendou?"): o Trinks recusou o cadastro da cliente nova e o horário não foi gravado.
   O cadastro recusado não pode derrubar o agendamento. */
const agora = bahia(2026, 12, 2, 9, 30);
const conversa = { id: 'c1', telefone: '5571988550009', nome: 'Cati', unidade: 'norte', empresaId: 'imperio' } as unknown as Conversa;

function agendaFalsa(o: { recusa: (extras: Record<string, unknown>) => boolean; achaDepois?: boolean }) {
  const cadastros: Array<Record<string, unknown>> = [];
  const horarios: Array<Record<string, unknown>> = [];
  let buscas = 0;
  const agenda: Agenda = {
    listarServicos: async () => [{ id: 1, nome: 'Progressiva', duracaoEmMinutos: 180, preco: 300, visivelParaCliente: true }],
    listarProfissionais: async () => [{ id: 7, nome: 'Ana', possuiAgenda: true }],
    horariosVagos: async () => [{ id: 7, nome: 'Ana', horariosVagos: ['15:30'] }],
    buscarClientePorTelefone: async () => (buscas++ > 0 && o.achaDepois ? { id: 77, nome: 'Catiane Chaves' } : null),
    criarCliente: async (_l, nome, telefone, extras = {}) => {
      if (o.recusa(extras as Record<string, unknown>)) throw new ErroTrinks(400, 'E-mail já cadastrado para outro cliente.');
      cadastros.push({ nome, telefone, ...extras });
      return 55;
    },
    criarAgendamento: async (_e, dados) => {
      horarios.push(dados as unknown as Record<string, unknown>);
      return 999;
    },
    listarAgendamentosDoCliente: async () => [],
  };
  return { agenda, cadastros, horarios };
}

const pedido = {
  unidade: 'norte' as const,
  servicoId: 1,
  profissionalId: 7,
  data: '2026-12-09',
  hora: '15:30',
  nomeCliente: 'Catiane de Oliveira Santana Chaves',
  origem: 'IA via WhatsApp',
  extrasCliente: { email: 'cati@exemplo.com', dataNascimento: '1980-02-28' },
};

describe('Cadastro da cliente nova recusado pelo Trinks', () => {
  it('cria só com nome e telefone, agenda e põe e-mail e nascimento na observação', async () => {
    const f = agendaFalsa({ recusa: (ex) => Boolean(ex.email || ex.dataNascimento) });
    const r = await agendar(f.agenda, conversa, pedido, agora);
    expect(r.agendamento.trinksId).toBe(999);
    expect(f.cadastros).toEqual([{ nome: pedido.nomeCliente, telefone: '5571988550009' }]);
    expect(String(f.horarios[0]!.observacoes)).toContain('e-mail cati@exemplo.com');
    expect(String(f.horarios[0]!.observacoes)).toContain('nascimento 28/02/1980');
  });

  it('se o cadastro já existe pelo telefone, usa ele (não cria outro)', async () => {
    const f = agendaFalsa({ recusa: () => true, achaDepois: true });
    const r = await agendar(f.agenda, conversa, pedido, agora);
    expect(r.clienteTrinksId).toBe(77);
    expect(f.cadastros).toHaveLength(0);
    expect(String(f.horarios[0]!.observacoes)).not.toContain('Cliente nova');
  });

  it('sem e-mail e nascimento, a recusa continua aparecendo (não esconde erro)', async () => {
    const f = agendaFalsa({ recusa: () => true });
    await expect(agendar(f.agenda, conversa, { ...pedido, extrasCliente: {} }, agora)).rejects.toThrow(/E-mail já cadastrado/);
    expect(f.horarios).toHaveLength(0);
  });

  it('cadastro aceito de primeira: tudo como antes', async () => {
    const f = agendaFalsa({ recusa: () => false });
    await agendar(f.agenda, conversa, pedido, agora);
    expect(f.cadastros).toEqual([{ nome: pedido.nomeCliente, telefone: '5571988550009', email: 'cati@exemplo.com', dataNascimento: '1980-02-28' }]);
    expect(String(f.horarios[0]!.observacoes)).not.toContain('Cliente nova');
  });
});
