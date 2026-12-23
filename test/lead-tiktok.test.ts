import { describe, expect, it } from 'vitest';
import { lerLeadsTikTok } from '../src/channels/tiktok.js';
import { Cofre } from '../src/conexoes/cofre.js';
import { ArmazemMemoria, Conexoes } from '../src/conexoes/conexoes.js';
import { contatoVazio, ContatosMemoria, ContatosPostgres, type ArmazemContatos } from '../src/contatos/contatos.js';
import { ServicoApi } from '../src/integracoes/servico.js';
import { receberLeadTikTok } from '../src/leads/formulario.js';
import { ArmazemRastreioMemoria, ArmazemRastreioPostgres, type ArmazemRastreio } from '../src/rastreio/armazem.js';
import { iconeDe, seloDe } from '../src/rastreio/rastreio.js';
import { criarServidor } from '../src/server.js';
import { ambientes, montarFunis } from './funis-ambiente.js';

/**
 * lead-tiktok (auditoria 30/11): o lead do formulário instantâneo do TikTok (Lead Generation, integração
 * "Custom API with Webhooks") vira lead/conversa como os leads criados pela API: contato pelo telefone, etapa de
 * entrada do funil, origem "Formulário do TikTok", sem mandar mensagem nenhuma.
 */

/** Exemplo de lead do TikTok Lead Gen (campos do formulário em lead_data, ids da campanha no topo). */
const PAYLOAD = {
  lead_id: '7301234567890123456',
  advertiser_id: '7001112223334445556',
  campaign_id: '1780000000000001',
  adgroup_id: '1780000000000002',
  ad_id: '1780000000000003',
  form_id: '7300000000000004',
  create_time: 1796040000,
  lead_data: {
    name: 'Joana Prado',
    phone_number: '+55 (71) 98812-4471',
    email: 'Joana.Prado@Exemplo.com',
    'qual serviço te interessa?': 'Progressiva',
  },
};

async function montar(amb: (typeof ambientes)[number]) {
  const m = await montarFunis(amb);
  const pool = m.pool;
  if (pool) await pool.query('truncate sintonia.origens_lead, sintonia.contatos cascade');
  const contatos: ArmazemContatos = pool ? new ContatosPostgres(pool) : new ContatosMemoria();
  const origens: ArmazemRastreio = pool ? new ArmazemRastreioPostgres(pool) : new ArmazemRastreioMemoria();
  // Só a Norte tem WhatsApp conectado.
  const servico = new ServicoApi({
    repo: m.repo,
    sintonia: m.sintonia,
    contatos,
    funis: () => m.funis,
    canalDa: (u) => (u === 'norte' ? { canalId: 'imperio-norte' } : { erro: 'Sem WhatsApp nesta unidade.' }),
    agora: () => m.relogio.t,
  });
  const logs: string[] = [];
  const deps = { empresaId: 'imperio', repo: m.repo, servico, origens, log: (msg: string) => logs.push(msg) };
  return { m, contatos, origens, servico, deps, logs };
}

describe('lerLeadsTikTok: exemplo do Lead Gen', () => {
  it('lê nome, telefone normalizado, e-mail, campanha, anúncio e formulário', () => {
    const [l] = lerLeadsTikTok(PAYLOAD);
    expect(l).toMatchObject({ leadId: PAYLOAD.lead_id, nome: 'Joana Prado', telefone: '5571988124471', email: 'Joana.Prado@Exemplo.com', adId: PAYLOAD.ad_id, campanhaId: PAYLOAD.campaign_id, formularioId: PAYLOAD.form_id });
    expect(l!.em).toEqual(new Date(1796040000 * 1000));
  });
});

for (const amb of ambientes) {
  it(`formulário do site vira lead com o selo Site e não mexe na ficha de quem já é contato (${amb.nome})`, async () => {
    const { m, contatos, origens } = await montar(amb);
    const servico = new ServicoApi({ repo: m.repo, sintonia: m.sintonia, contatos, origens, funis: () => m.funis, canalDa: (u) => (u === 'norte' ? { canalId: 'imperio-norte' } : { erro: 'Sem WhatsApp nesta unidade.' }), agora: () => m.relogio.t });
    const ctx = { empresaId: 'imperio', chaveId: 'k1', nomeChave: 'Site', criadaPor: null };
    const r = await servico.criarContato(ctx, { telefone: '71988124471', nome: 'Joana', email: 'joana@exemplo.com', observacoes: 'Formulário do site', origem: 'site' });
    expect(r.criado).toBe(true);
    const id = r.contato.conversas[0]!.id;
    expect((await origens.primeiros([id])).get(id)).toMatchObject({ canal: 'organico', fonte: 'site' });
    const r2 = await servico.criarContato(ctx, { telefone: '71988124471', nome: 'Outro nome', unidade: 'sumare', origem: 'site' });
    expect(r2.criado).toBe(false);
    expect((await contatos.obter('imperio', '5571988124471'))?.nome).toBe('Joana');
  });

  describe(`lead do TikTok vira lead (${amb.nome})`, () => {
    it('cria a conversa pelo telefone, na etapa de entrada, com ficha e origem "Formulário do TikTok", sem mandar mensagem', async () => {
      const { m, contatos, origens, deps } = await montar(amb);
      const [lead] = lerLeadsTikTok(PAYLOAD);
      // Unidade do TikTok (Sumaré) sem WhatsApp: entra pela que tem.
      const r = await receberLeadTikTok(deps, lead!, 'sumare');
      await m.automacoes.ocioso();
      expect(r).toMatchObject({ nova: true });
      const conversas = await m.repo.listarConversas({ empresaId: 'imperio' });
      expect(conversas).toHaveLength(1);
      const c = conversas[0]!;
      expect(c).toMatchObject({ id: (r as { conversaId: string }).conversaId, telefone: '5571988124471', nome: 'Joana Prado', unidade: 'norte', canalId: 'imperio-norte', etapa: 'entrada' });
      // Etapa de entrada do funil do sistema.
      expect((await m.funis.daConversa(c))[0]!.etapa).toMatchObject({ chaveSistema: 'entrada' });
      // Nenhuma mensagem saiu e a IA não foi chamada.
      expect(m.enviados).toEqual([]);
      expect(m.agente.pedidos).toEqual([]);
      expect(await m.repo.mensagens(c.id)).toEqual([]);
      // Ficha: e-mail e as respostas do formulário que não viraram campo.
      const ficha = await contatos.obter('imperio', '5571988124471');
      expect(ficha).toMatchObject({ nome: 'Joana Prado', email: 'joana.prado@exemplo.com' });
      expect(ficha!.observacoes).toBe('Formulário do TikTok\nqual serviço te interessa?: Progressiva');
      // Conta como lead novo, com a origem do TikTok.
      const eventos = (await m.repo.eventosEntre(new Date(0), new Date(Date.now() + 365 * 24 * 3600_000))).filter((e) => e.conversaId === c.id);
      expect(eventos.find((e) => e.tipo === 'conversa_nova')?.dados).toMatchObject({ origem: 'tiktok' });
      const origem = (await origens.primeiros([c.id])).get(c.id)!;
      expect(origem).toMatchObject({ canal: 'outro', fonte: 'tiktok', detalhe: 'Formulário do TikTok', origemPor: 'automatico', utmSource: 'tiktok', utmCampaign: PAYLOAD.campaign_id, utmContent: PAYLOAD.ad_id });
      expect(iconeDe(origem)).toBe('tiktok');
      expect(seloDe(origem).rotulo).toBe('Formulário do TikTok');
    });

    it('o mesmo lead de novo (ou quem já é cliente) não cria outra conversa nem mexe na ficha', async () => {
      const { m, contatos, deps } = await montar(amb);
      const ja = await m.conversa('norte', 'Joana', 'Oi', 'imperio-norte');
      await contatos.salvar('imperio', { ...contatoVazio(ja.telefone, 'Joana'), email: 'antigo@x.com' }, 'teste');
      const lead = { ...lerLeadsTikTok(PAYLOAD)[0]!, telefone: ja.telefone };
      const r1 = await receberLeadTikTok(deps, lead, 'norte');
      const r2 = await receberLeadTikTok(deps, lead, 'norte');
      expect(r1).toEqual({ conversaId: ja.id, nova: false });
      expect(r2).toEqual({ conversaId: ja.id, nova: false });
      expect(await m.repo.listarConversas({ empresaId: 'imperio' })).toHaveLength(1);
      expect((await contatos.obter('imperio', ja.telefone))!.email).toBe('antigo@x.com');
      expect(m.enviados).toEqual([]);
    });

    it('lead sem telefone não vira conversa (fica no log)', async () => {
      const { m, deps, logs } = await montar(amb);
      const [lead] = lerLeadsTikTok({ lead_id: 'L2', lead_data: { name: 'Sem Fone', email: 'semfone@x.com' } });
      expect(await receberLeadTikTok(deps, lead!, 'norte')).toEqual({ ignorado: 'sem_telefone' });
      expect(await m.repo.listarConversas({ empresaId: 'imperio' })).toEqual([]);
      expect(logs.some((l) => l.includes('sem telefone'))).toBe(true);
    });
  });
}

describe('webhook /webhook/tiktok entrega o lead para a Sintonia', () => {
  it('com o token certo e o TikTok ligado, o lead vira conversa', async () => {
    const { m, deps } = await montar(ambientes[0]!);
    const conexoes = new Conexoes(new ArmazemMemoria(), new Cofre('s'));
    await conexoes.carregar();
    await conexoes.salvar({ tiktokLigado: '1', tiktokUnidade: 'norte' }, 'teste');
    const app = criarServidor({
      sintonia: m.sintonia,
      repo: m.repo,
      sociais: { conexoes, canalDe: () => undefined, aoLeadTikTok: async (leads, unidade) => { for (const l of leads) await receberLeadTikTok(deps, l, unidade); } },
    });
    const r = await app.inject({ method: 'POST', url: `/webhook/tiktok?token=${conexoes.get('tiktokVerifyToken')}`, headers: { 'content-type': 'application/json' }, payload: JSON.stringify(PAYLOAD) });
    expect(r.statusCode, r.body).toBe(200);
    expect(r.json()).toEqual({ recebidos: 1 });
    const [c] = await m.repo.listarConversas({ empresaId: 'imperio' });
    expect(c).toMatchObject({ telefone: '5571988124471', unidade: 'norte', etapa: 'entrada' });
    expect(m.enviados).toEqual([]);
  });
});
