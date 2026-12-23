import { describe, expect, it } from 'vitest';
import { ArmazemFollowupMemoria } from '../src/followup/armazem.js';
import { Followup } from '../src/followup/followup.js';

/** dono 01/12: ao ligar a Serena de novo, os follow-ups que venceram durante a pausa não saem todos juntos. */
describe('follow-ups acumulados na pausa da Serena', () => {
  it('cancela só as cadências já vencidas; as futuras e as confirmações ficam', async () => {
    const agora = new Date('2026-12-01T18:00:00Z');
    const armazem = new ArmazemFollowupMemoria();
    const base = { situacao: 'sem_resposta', passo: 0, total: 2, dados: {} };
    await armazem.programar('imperio', { ...base, conversaId: 'a', tipo: 'cadencia', chave: 'a', quando: new Date(agora.getTime() + 5 * 60_000) }, agora); // adiada pela pausa
    await armazem.programar('imperio', { ...base, conversaId: 'b', tipo: 'cadencia', chave: 'b', quando: new Date(agora.getTime() - 60 * 60_000) }, agora); // vencida
    await armazem.programar('imperio', { ...base, conversaId: 'c', tipo: 'cadencia', chave: 'c', quando: new Date(agora.getTime() + 3 * 3600_000) }, agora); // futura
    await armazem.programar('imperio', { ...base, conversaId: 'd', tipo: 'confirmacao', situacao: 'confirmacao', chave: 'd', quando: new Date(agora.getTime() - 60_000) }, agora); // lembrete de horário
    await armazem.programar('outra', { ...base, conversaId: 'e', tipo: 'cadencia', chave: 'e', quando: new Date(agora.getTime() - 60_000) }, agora); // outra empresa
    const fu = new Followup({ empresaId: 'imperio', armazem, agora: () => agora } as unknown as ConstructorParameters<typeof Followup>[0]);
    expect(await fu.descartarAcumuladasNaPausa(agora)).toBe(2);
    const estado = async (id: string) => (await armazem.envios(id))[0]!.estado;
    expect(await estado('a')).toBe('cancelado');
    expect(await estado('b')).toBe('cancelado');
    expect(await estado('c')).toBe('pendente');
    expect(await estado('d')).toBe('pendente');
    expect(await estado('e')).toBe('pendente');
  });
});
