import { describe, expect, it } from 'vitest';
import type { MensagemRecebida } from '../src/channels/tipos.js';
import { ArmazemMemoria, Conexoes } from '../src/conexoes/conexoes.js';
import { Cofre } from '../src/conexoes/cofre.js';
import type { Conversa } from '../src/domain.js';
import { ArmazemRastreioMemoria } from '../src/rastreio/armazem.js';
import { CanaisOrigem, telefoneBonito } from '../src/rastreio/canais.js';
import { origemPeloTexto } from '../src/rastreio/pelo-texto.js';
import { nomeFonte, Rastreio, seloDe, tipoPeloCanalId } from '../src/rastreio/rastreio.js';

/** origens-canais (dono 29/11): Anúncio (Meta) separado dos canais; WhatsApp oficial x não oficial; "Estabelecimento". */
const conversa = (id: string, canalId: string) => ({ id, canalId, empresaId: 'e1' }) as unknown as Conversa;
const msg = (m: Partial<MensagemRecebida>): MensagemRecebida => ({ canalId: 'x', telefone: '5571988887777', texto: 'Oi', deMim: false, idExterno: `m-${Math.random()}`, em: new Date(), ...m }) as MensagemRecebida;

describe('origens: anúncio da Meta x canais', () => {
  it('anúncio no Instagram (Direct com referral) → Anúncio (Meta)', async () => {
    const armazem = new ArmazemRastreioMemoria();
    const r = new Rastreio({ armazem, empresaId: 'e1' });
    await r.aoMensagem(conversa('c1', 'ig-1789'), msg({ rede: 'instagram', referencia: { via: 'meta', tipo: 'ad', adId: '120000000001', app: 'instagram' } }));
    expect((await r.selos(['c1'])).c1).toMatchObject({ icone: 'meta_ads', canal: 'anuncio_meta', fonte: 'instagram' });
  });

  it('mensagem pelo Facebook (Messenger, sem anúncio) → canal Facebook; Instagram Direct → Instagram', async () => {
    const armazem = new ArmazemRastreioMemoria();
    const r = new Rastreio({ armazem, empresaId: 'e1' });
    await r.aoMensagem(conversa('fb', 'fb-55'), msg({ rede: 'facebook', texto: 'Oi, quero agendar' }));
    await r.aoMensagem(conversa('ig', 'ig-66'), msg({ rede: 'instagram', texto: 'Oi' }));
    const selos = await r.selos(['fb', 'ig']);
    expect(selos.fb).toMatchObject({ icone: 'facebook', rotulo: 'Facebook', canalId: 'fb-55' });
    expect(selos.ig).toMatchObject({ icone: 'instagram', rotulo: 'Instagram' });
  });

  it('a cliente diz que veio pelo anúncio (no Instagram ou no Facebook) → Anúncio (Meta); "vi no Facebook" → Facebook', async () => {
    const armazem = new ArmazemRastreioMemoria();
    const r = new Rastreio({ armazem, empresaId: 'e1' });
    await r.aoMensagem(conversa('a', 'sintonia-1'), msg({ texto: 'Oi! Vi a campanha de vocês no Facebook' }));
    await r.aoMensagem(conversa('b', 'sintonia-1'), msg({ texto: 'vi o anúncio no insta' }));
    await r.aoMensagem(conversa('c', 'sintonia-1'), msg({ texto: 'Oi, vi vocês no Facebook' }));
    const selos = await r.selos(['a', 'b', 'c']);
    expect(selos.a?.icone).toBe('meta_ads');
    expect(selos.b?.icone).toBe('meta_ads');
    expect(selos.c?.icone).toBe('facebook');
  });
});

describe('WhatsApp: API oficial x não oficial', () => {
  it('pelo tipo do número da conversa (lista de números) e, sem ela, pelo formato do id', async () => {
    const armazem = new ArmazemRastreioMemoria();
    const tipos: Record<string, 'evolution' | 'meta'> = { 'loja-centro': 'meta', 'sintonia-ab': 'evolution' };
    const r = new Rastreio({ armazem, empresaId: 'e1', tipoDoCanal: (id) => tipos[id] });
    const em = new Date();
    for (const [id, canal] of [['c1', 'loja-centro'], ['c2', 'sintonia-ab'], ['c3', '106540352242922']] as const) {
      await armazem.gravarOrigem(id, 'primeiro', { canal: 'organico', fonte: 'whatsapp', origemPor: 'equipe', em, canalConversa: canal }, 'substituir');
    }
    const selos = await r.selos(['c1', 'c2', 'c3']);
    expect(selos.c1?.icone).toBe('whatsapp_oficial');
    expect(selos.c2?.icone).toBe('whatsapp');
    expect(selos.c3?.icone).toBe('whatsapp_oficial');
    expect(tipoPeloCanalId('sintonia-x')).toBe('evolution');
    expect(tipoPeloCanalId('ig-123')).toBeUndefined();
  });

  it('rota leve de canais: número formatado de cada WhatsApp, @ do Instagram e página do Facebook (sem token)', async () => {
    const conexoes = new Conexoes(new ArmazemMemoria(), new Cofre('s'));
    await conexoes.carregar();
    await conexoes.salvar({ instagramLigado: '1', instagramAccountId: '1789', instagramToken: 'EAAG-IG', messengerLigado: '1', messengerPageId: '55', messengerToken: 'EAAG-FB', metaAdsConta: '9001', metaAdsToken: 'ADS' }, 'teste');
    const urls: string[] = [];
    const fetchFn = (async (url: string) => {
      urls.push(url);
      if (url.includes('/1789?')) return new Response(JSON.stringify({ username: 'imperio.progressivas' }));
      if (url.includes('/55?')) return new Response(JSON.stringify({ name: 'Império Progressivas', username: 'imperiooficial' }));
      if (url.includes('/act_9001?')) return new Response(JSON.stringify({ name: 'Império Ads' }));
      return new Response('{}', { status: 404 });
    }) as typeof fetch;
    const c = new CanaisOrigem({
      conexoes,
      fetchFn,
      numeros: () => [
        { canalId: 'sintonia-a', tipo: 'evolution', nome: 'Atendimento' },
        { canalId: 'sintonia-b', tipo: 'evolution' },
        { canalId: 'teste-norte', tipo: 'teste' },
      ],
      numeroGuardado: async (id) => (id === 'sintonia-a' ? '5571999998888' : null),
    });
    const lista = await c.listar();
    expect(lista).toEqual([
      { icone: 'whatsapp', canalId: 'sintonia-a', descricao: '(71) 99999-8888' },
      { icone: 'whatsapp', canalId: 'sintonia-b' },
      { icone: 'instagram', canalId: 'ig-1789', descricao: '@imperio.progressivas' },
      { icone: 'facebook', canalId: 'fb-55', descricao: 'Império Progressivas · @imperiooficial' },
      { icone: 'meta_ads', descricao: 'Império Ads' },
    ]);
    expect(JSON.stringify(lista)).not.toContain('EAAG');
    // Cache: a segunda leitura não chama a Meta de novo.
    const antes = urls.length;
    await c.listar();
    expect(urls.length).toBe(antes);
    expect(telefoneBonito('557133334444')).toBe('(71) 3333-4444');
    expect(telefoneBonito(null)).toBeUndefined();
  });
});

describe('"Passou na loja" agora é "Estabelecimento"', () => {
  it('no palpite pelo texto, no selo, no nome da fonte e nas origens antigas', () => {
    expect(origemPeloTexto('passei na loja ontem e queria saber o preço')).toMatchObject({ canal: 'outro', fonte: 'loja', detalhe: 'Estabelecimento' });
    expect(nomeFonte('loja')).toBe('Estabelecimento');
    const em = new Date();
    expect(seloDe({ canal: 'outro', fonte: 'loja', detalhe: 'Passou na loja', origemPor: 'ia', em })).toMatchObject({ icone: 'estabelecimento', rotulo: 'Estabelecimento' });
    expect(seloDe({ canal: 'outro', fonte: 'loja', origemPor: 'ia', em }).rotulo).toBe('Estabelecimento');
    expect(origemPeloTexto('qual o horário do estabelecimento?')).toBeUndefined();
  });
});
