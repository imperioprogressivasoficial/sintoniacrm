import { expect, it, describe } from 'vitest';
import { LimpezaNumeroPostgres } from '../src/conexoes/troca-numero.js';
import { limparConversasDosChips } from '../src/conversa/limpeza-chips.js';
import { RepositorioPostgres } from '../src/store/postgres.js';
import { poolDeTeste, temPostgres } from './repos.js';

const EMPRESA = 'imperio';
const CHIPS = ['sintonia-norte', 'sintonia-chip2', 'sintonia-chip3'];
const antes = new Date('2026-12-05T12:00:00Z');
const corte = new Date('2026-12-27T12:00:00Z');

describe.skipIf(!temPostgres)('Limpeza das conversas dos chips antigos (dono 27/12)', () => {
  it('apaga só as conversas dos chips; ficam vendas, agendamentos, clientes do Trinks, equipe e outros canais', async () => {
    const pool = await poolDeTeste();
    await pool.query('drop table if exists sintonia.backup_limpeza_chips');
    await pool.query('truncate sintonia.trinks_clientes, sintonia.contatos, sintonia.pix_cobrancas restart identity cascade');
    const repo = new RepositorioPostgres(pool);
    const nova = async (telefone: string, canalId: string, unidade = 'norte', em = antes) => {
      const { conversa } = await repo.buscarOuCriarConversa({ empresaId: EMPRESA, unidade, canalId, telefone, nome: `Cliente ${telefone.slice(-4)}`, agora: antes });
      await repo.adicionarMensagem({ conversaId: conversa.id, autor: 'cliente', texto: 'oi', idExterno: `${telefone}-${canalId}`, em } as never);
      await pool.query('insert into sintonia.contatos (empresa_id, telefone, nome) values ($1, $2, $3) on conflict do nothing', [EMPRESA, telefone, 'Cliente']);
      return conversa.id;
    };
    const cliente = await nova('5571911110001', CHIPS[0]!);
    const curiosa = await nova('5571911110002', CHIPS[1]!, 'sumare');
    const equipe = await nova('5571911110003', CHIPS[2]!);
    const insta = await nova('178000000001', 'ig-123');
    const juntada = await nova('178000000002', 'ig-123');
    const recente = await nova('5571911110005', CHIPS[0]!, 'norte', new Date('2026-12-27T13:00:00Z'));
    await pool.query('update sintonia.conversas set equipe_em = now(), arquivada_em = now() where id = $1', [equipe]);
    await pool.query(`update sintonia.conversas set juntada_em = $2, arquivada_em = now(), arquivada_motivo = 'juntada' where id = $1`, [juntada, cliente]);
    // Cliente do Trinks com o número escrito sem o 55.
    await pool.query(`insert into sintonia.trinks_clientes (empresa_id, unidade, cliente_id, telefone) values ($1, 'norte', 1, '71911110001')`, [EMPRESA]);
    const evento = (tipo: string, dados: object) => pool.query('insert into sintonia.eventos (tipo, conversa_id, unidade, em, dados) values ($1, $2, $3, $4, $5)', [tipo, cliente, 'norte', antes, JSON.stringify(dados)]);
    await evento('venda_externa', { total: 497 });
    await evento('agendamento_mensagem', { inicio: '2026-12-10T13:00:00Z' });
    await evento('agendamento_ia', { inicio: '2026-12-11T13:00:00Z' });
    await evento('etapa_mudou', { para: 'agendado' });

    const r = await limparConversasDosChips({ pool, limpeza: new LimpezaNumeroPostgres(pool), empresaId: EMPRESA, canais: CHIPS, corte, lote: 1, pausaMs: 0 });

    expect(r).toMatchObject({ conversas: 2, mensagens: 2, contatos: 1, ficaram: { equipe: 1, outrosCanais: 2, comMensagemNova: 1 } });
    const ids = (await pool.query<{ id: string }>('select id::text from sintonia.conversas where empresa_id = $1', [EMPRESA])).rows.map((x) => x.id);
    expect(ids.sort()).toEqual([equipe, insta, juntada, recente].sort());
    expect(ids).not.toContain(curiosa);
    const fones = (await pool.query<{ telefone: string }>('select telefone from sintonia.contatos')).rows.map((x) => x.telefone);
    expect(fones).toContain('5571911110001'); // cliente do Trinks
    expect(fones).not.toContain('5571911110002'); // só existia pela conversa
    const ev = (await pool.query<{ tipo: string; conversa_id: string | null; dados: Record<string, unknown> }>(`select tipo, conversa_id, dados from sintonia.eventos where dados->>'telefone' = '5571911110001' order by tipo`)).rows;
    expect(ev.map((e) => e.tipo)).toEqual(['agendamento_ia', 'agendamento_mensagem', 'venda_externa']);
    for (const e of ev) expect(e).toMatchObject({ conversa_id: null, dados: { empresaId: EMPRESA, semConversa: true } });
    // A que estava juntada numa conversa apagada volta a aparecer.
    expect((await pool.query('select 1 from sintonia.conversas where id = $1 and juntada_em is null and arquivada_em is null', [juntada])).rowCount).toBe(1);
    // De novo: não acha mais nada.
    expect((await limparConversasDosChips({ pool, limpeza: new LimpezaNumeroPostgres(pool), empresaId: EMPRESA, canais: CHIPS, corte, pausaMs: 0 })).conversas).toBe(0);
  });

  it('volume: milhares de conversas com a base do Trinks cheia', async () => {
    const pool = await poolDeTeste();
    await pool.query('truncate sintonia.trinks_clientes, sintonia.contatos restart identity cascade');
    await pool.query(`insert into sintonia.trinks_clientes (empresa_id, unidade, cliente_id, telefone) select $1, 'norte', g, '719' || lpad(g::text, 8, '0') from generate_series(1, 15000) g`, [EMPRESA]);
    await pool.query(`insert into sintonia.conversas (id, empresa_id, unidade, canal_id, telefone, criada_em, atualizada_em) select gen_random_uuid(), $1, 'norte', $2, '55719' || lpad((g * 20)::text, 8, '0'), $3, $3 from generate_series(1, 1000) g`, [EMPRESA, CHIPS[0], antes]);
    await pool.query(`insert into sintonia.contatos (empresa_id, telefone) select empresa_id, telefone from sintonia.conversas on conflict do nothing`);
    const ini = Date.now();
    const r = await limparConversasDosChips({ pool, limpeza: new LimpezaNumeroPostgres(pool), empresaId: EMPRESA, canais: CHIPS, corte, pausaMs: 0 });
    console.log('tempo', Date.now() - ini, 'ms', JSON.stringify(r));
    expect(r.conversas).toBe(1000);
    expect(r.contatos).toBe(250);
  }, 60_000);
});
