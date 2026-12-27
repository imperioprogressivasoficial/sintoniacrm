import { describe, expect, it } from 'vitest';
import { Cofre } from '../src/conexoes/cofre.js';
import { ArmazemMemoria, Conexoes, type ValoresConexao } from '../src/conexoes/conexoes.js';
import { situacaoSociais } from '../src/conexoes/sociais.js';
import { RenovadorTokenInstagram } from '../src/conexoes/token-instagram.js';

const HORA = 3_600_000;
const DIA = 24 * HORA;

async function montar(valores: ValoresConexao, resposta: () => Response | Promise<Response>) {
  const armazem = new ArmazemMemoria();
  const cofre = new Cofre('segredo-de-teste-bem-comprido-123');
  const conexoes = new Conexoes(armazem, cofre);
  await conexoes.carregar();
  await conexoes.salvar(valores, 'teste');
  const pedidos: string[] = [];
  const avisos: Array<{ titulo: string; texto: string; chave: string }> = [];
  const logs: string[] = [];
  let agora = Date.parse('2027-01-05T12:00:00Z');
  const criar = () => new RenovadorTokenInstagram({
    conexoes,
    agora: () => new Date(agora),
    fetchFn: (async (u: string) => (pedidos.push(u), resposta())) as typeof fetch,
    avisar: async (a) => void avisos.push(a),
    log: (m, x) => void logs.push(m + JSON.stringify(x ?? '')),
  });
  return { conexoes, armazem, cofre, pedidos, avisos, logs, criar, passar: (ms: number) => void (agora += ms) };
}
const ok = (token = 'IGNOVO') => new Response(JSON.stringify({ access_token: token, token_type: 'bearer', expires_in: 60 * 86400 }));
const recusa = (code: number) => new Response(JSON.stringify({ error: { message: 'segredo IGVELHO', code } }), { status: 400 });

describe('Token do Instagram se renova sozinho', () => {
  it('espera 25 h, renova mesmo com o Instagram desligado e depois toda semana', async () => {
    let n = 0;
    const t = await montar({ instagramToken: 'IGVELHO', instagramLigado: '0' }, () => ok(`IGNOVO${++n}`));
    const r = t.criar();
    expect(await r.tick()).toBe('anotado');
    t.passar(24 * HORA);
    expect(await r.tick()).toBe('nada');
    t.passar(HORA);
    expect(await r.tick()).toBe('renovado');
    expect(t.pedidos).toEqual(['https://graph.instagram.com/refresh_access_token?grant_type=ig_refresh_token&access_token=IGVELHO']);
    expect(t.conexoes.get('instagramToken')).toBe('IGNOVO1');
    t.passar(6 * DIA);
    expect(await r.tick()).toBe('nada');
    t.passar(DIA);
    // Servidor reiniciado: o prazo fica no banco, não na memória.
    expect(await t.criar().tick()).toBe('renovado');
    expect(t.conexoes.get('instagramToken')).toBe('IGNOVO2');
    expect(t.logs.join()).not.toContain('IG' + 'NOVO');
  });

  it('o token novo fica cifrado no banco e a tela mostra até quando vale', async () => {
    const t = await montar({ instagramToken: 'IGVELHO' }, () => ok());
    const ig = () => situacaoSociais(t.conexoes, 'https://x').find((x) => x.rede === 'instagram')!;
    expect(ig().token).toEqual({ renovaSozinho: true, venceEm: null });
    const r = t.criar();
    await r.tick();
    t.passar(25 * HORA);
    await r.tick();
    const brutos = await t.armazem.lerTudo();
    expect(brutos.instagramToken).toMatch(/^v1\./);
    expect(t.cofre.decifrar(brutos.instagramToken!)).toBe('IGNOVO');
    expect(ig().token!.venceEm).toBe('2027-03-07T13:00:00.000Z');
    expect(JSON.stringify(t.conexoes.resumo())).not.toContain('IGNOVO');
  });

  it('token do login do Facebook ou vazio: não faz nada', async () => {
    for (const valores of [{ instagramToken: 'EAAPAGINA' }, {}] as ValoresConexao[]) {
      const t = await montar(valores, () => ok());
      const r = t.criar();
      await r.tick();
      t.passar(30 * DIA);
      expect(await r.tick()).toBe('nada');
      expect(t.pedidos).toEqual([]);
    }
  });

  it('token inválido: mantém o que está salvo, avisa a gestão e não insiste sem parar', async () => {
    const t = await montar({ instagramToken: 'IGVELHO' }, () => recusa(190));
    const r = t.criar();
    await r.tick();
    t.passar(25 * HORA);
    expect(await r.tick()).toBe('falhou');
    expect(await r.tick()).toBe('nada');
    expect(t.pedidos).toHaveLength(1);
    expect(t.conexoes.get('instagramToken')).toBe('IGVELHO');
    expect(t.avisos).toHaveLength(1);
    expect(t.avisos[0]!.titulo).toBe('O Instagram desconectou');
    expect(t.logs.join() + JSON.stringify(t.avisos)).not.toContain('IGVELHO');
  });

  it('falha passageira: tenta de novo em 6 h e só avisa quando o prazo aperta', async () => {
    let fora = false;
    const t = await montar({ instagramToken: 'IGVELHO' }, () => (fora ? Promise.reject(new Error('rede')) : ok()));
    const r = t.criar();
    await r.tick();
    t.passar(25 * HORA);
    await r.tick();
    fora = true;
    t.passar(7 * DIA);
    expect(await r.tick()).toBe('falhou');
    expect(t.avisos).toEqual([]);
    t.passar(6 * HORA);
    expect(await r.tick()).toBe('falhou');
    t.passar(40 * DIA);
    expect(await r.tick()).toBe('falhou');
    expect(t.avisos.map((a) => a.titulo)).toEqual(['O acesso do Instagram vai vencer']);
    fora = false;
    t.passar(6 * HORA);
    expect(await r.tick()).toBe('renovado');
  });

  it('token trocado na tela enquanto a Meta respondia: vale o da pessoa, e a contagem recomeça', async () => {
    const t = await montar({ instagramToken: 'IGVELHO' }, async () => {
      await t.conexoes.salvar({ instagramToken: 'IGDAPESSOA' }, 'Bruno');
      return ok();
    });
    const r = t.criar();
    await r.tick();
    t.passar(25 * HORA);
    expect(await r.tick()).toBe('trocado');
    expect(t.conexoes.get('instagramToken')).toBe('IGDAPESSOA');
    expect(await r.tick()).toBe('anotado');
  });
});
