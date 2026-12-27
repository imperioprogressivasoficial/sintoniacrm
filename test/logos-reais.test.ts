import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { describe, expect, it } from 'vitest';
import { Sintonia } from '../src/app/sintonia.js';
import { criarServidor } from '../src/server.js';
import { RepositorioMemoria } from '../src/store/repositorio.js';

/* logos-reais (dono 29/11): toda logo de marca do front vem da central public/telas/logos.js (cópia do arquivo oficial). */
const pasta = new URL('../public/', import.meta.url);
const ler = (arq: string) => readFileSync(new URL(arq, pasta), 'utf8');

interface Central {
  svg: (nome: string, o?: { tamanho?: number; cor?: string; rotulo?: string; fundo?: string }) => string;
  tem: (nome: string) => boolean;
  nomes: string[];
}
/** Roda a central fora do navegador (ela só precisa de um "document" para pendurar o estilo). */
const central = ((): Central => {
  const ctx = { window: {} as { SintoniaLogos?: Central }, document: { getElementById: () => ({}), readyState: 'complete', querySelectorAll: () => [] } };
  runInNewContext(ler('telas/logos.js'), ctx);
  return ctx.window.SintoniaLogos!;
})();
/** Tira o que muda a cada uso (ids, classe da página, tamanho) para comparar só o desenho. */
const desenho = (svg: string) => svg.replace(/sl[a-z]?[0-9a-z§]+-/g, '#-').replace(/ class="[^"]*"/, '').replace(/ width="\d+" height="\d+"/, '');

describe('Central de logos oficiais (public/telas/logos.js)', () => {
  it('tem as marcas que o front mostra e responde por nome e por apelido', () => {
    for (const n of ['whatsapp', 'whatsapp-oficial', 'whatsapp-glifo', 'instagram', 'facebook', 'messenger', 'meta', 'tiktok', 'youtube', 'google-ads', 'gmail', 'outlook', 'hostinger', 'claude', 'trinks', 'avec', 'appbarber', 'pix' /* pix-sinal */]) {
      expect(central.tem(n), n).toBe(true);
      expect(central.svg(n), n).toMatch(/^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg" viewBox="[\d. -]+" class="sl-logo sl-[a-z-]+" aria-hidden="true" focusable="false">.+<\/svg>$/s);
    }
    expect(desenho(central.svg('meta_ads'))).toBe(desenho(central.svg('meta')));
    expect(desenho(central.svg('whatsapp_oficial'))).toBe(desenho(central.svg('whatsapp-oficial')));
    expect(desenho(central.svg('google_ads'))).toBe(desenho(central.svg('google-ads')));
    expect(central.tem('marca-que-nao-existe')).toBe(false);
    expect(central.svg('marca-que-nao-existe')).toBe('');
  });

  it('cada svg() sai com ids próprios (dá para repetir a mesma logo na tela sem um apagar o degradê do outro)', () => {
    for (const n of central.nomes) {
      const a = central.svg(n); const b = central.svg(n);
      expect(a, n).not.toContain('§');
      const ids = [...a.matchAll(/ id="([^"]+)"/g)].map((m) => m[1]!);
      expect(new Set(ids).size, n).toBe(ids.length);
      for (const id of ids) expect(b, `${n}: ${id}`).not.toContain(`"${id}"`);
      // toda referência aponta para um id do próprio svg
      for (const m of a.matchAll(/url\(#([^)]+)\)/g)) expect(ids, `${n}: url(#${m[1]})`).toContain(m[1]);
      expect(desenho(a), n).toBe(desenho(b));
    }
  });

  it('o WhatsApp é o glifo oficial de 2026 (Meta) no verde oficial, e o Facebook/Messenger/YouTube usam a cor atual da marca', () => {
    const glifo = 'M360,0C161.18,0,0,161.18,0,360c0,65.41,17.45,126.75,47.94,179.61L0,720l187.02-44.21';
    expect(central.svg('whatsapp')).toContain('<rect width="720" height="720" rx="161" fill="#25d366"/>');
    expect(central.svg('whatsapp')).toContain(`<path fill="#fff" d="${glifo}`);
    expect(central.svg('whatsapp-glifo')).toContain(`<path fill="var(--sl-cor,#25d366)" d="${glifo}`);
    expect(central.svg('whatsapp-glifo', { cor: 'currentColor' })).toContain('style="--sl-cor:currentColor"');
    expect(central.svg('facebook')).toContain('fill="#0866ff"');
    expect(central.svg('messenger')).toContain('fill="#0866ff"');
    expect(central.svg('youtube')).toContain('fill="#f03"');
  });

  it('as opções não deixam passar texto solto para dentro do SVG', () => {
    expect(central.svg('whatsapp', { tamanho: 20 })).toContain(' width="20" height="20"');
    expect(central.svg('whatsapp', { tamanho: '20" onload="x' as unknown as number })).not.toContain('onload');
    expect(central.svg('whatsapp', { rotulo: 'Origem: "WhatsApp" <b>' })).toContain('role="img" aria-label="Origem: &quot;WhatsApp&quot; &lt;b&gt;"');
    expect(central.svg('whatsapp-glifo', { cor: 'red;"><script>' })).not.toMatch(/<script|">;|;"/);
  });
});

describe('Logos de marca no front', () => {
  it('as origens (rastreio.js) pegam as marcas da central e não desenham mais logo nenhuma', () => {
    const fonte = ler('telas/rastreio.js');
    expect(fonte).toContain('window.SintoniaLogos?.svg(LOGO_DA_ORIGEM[ic])');
    const mapa = /const LOGO_DA_ORIGEM = (\{[^}]+\});/.exec(fonte)?.[1] ?? '{}';
    // eslint-disable-next-line no-new-func
    const origens = new Function(`return (${mapa});`)() as Record<string, string>;
    expect(Object.keys(origens).sort()).toEqual(['facebook', 'google_ads', 'instagram', 'meta_ads', 'tiktok', 'whatsapp', 'whatsapp_oficial', 'youtube']);
    for (const [origem, logo] of Object.entries(origens)) expect(central.tem(logo), origem).toBe(true);
    expect(fonte).not.toMatch(/Gradient|#25D366|#0866FF|#FF0000|#25F4EE/i);
    // as genéricas continuam no traço deste arquivo
    for (const g of ['site', 'indicacao', 'estabelecimento', 'outro', 'desconhecido']) expect(fonte).toContain(`    ${g}: generico(`);
  });

  it('a central carrega antes das telas no app e em Conexões', () => {
    const app = ler('app.html');
    const i = app.indexOf('<script src="/telas/logos.js"></script>');
    expect(i).toBeGreaterThan(0);
    expect(i).toBeLessThan(app.indexOf('</head>'));
    const conexoes = ler('conexoes.html');
    const j = conexoes.indexOf('<script src="/telas/logos.js"></script>');
    expect(j).toBeGreaterThan(0);
    expect(j).toBeLessThan(conexoes.indexOf('/telas/catalogo-conexoes.js'));
    // toda logo pedida por nome nas telas existe na central
    for (const arq of ['conexoes.html', 'telas/catalogo-conexoes.js', 'telas/conversa-extras.js', 'telas/ligacoes.js', 'telas/topo-conversa.js', 'telas/acessos.js', 'telas/anuncios-conexao.js']) {
      const fonte = ler(arq);
      const pedidas = [...fonte.matchAll(/data-logo="([a-z-]+)"|SintoniaLogos\?\.svg\('([a-z-]+)'|marca\('([a-z-]+)'\)|logo: '([a-z-]+)'/g)].map((m) => m[1] ?? m[2] ?? m[3] ?? m[4]!);
      expect(pedidas.length, arq).toBeGreaterThan(0);
      for (const n of pedidas) expect(central.tem(n), `${arq}: ${n}`).toBe(true);
    }
  });

  it('as logos embutidas nas páginas públicas são as mesmas da central (sem JS, para aparecerem na hora)', () => {
    const embutidas = (arq: string) => [...ler(arq).matchAll(/<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg" viewBox="[^"]+"(?: width="\d+" height="\d+")? class="(?:[a-z-]+ )?sl-logo sl-([a-z-]+)"( style="--sl-cor:currentColor")?[^>]*>.*?<\/svg>/g)];
    const vendas = embutidas('index.html');
    // 8 botões de WhatsApp + 2 selos + 6 do carrossel + 6 do rodapé + 3 do funil animado
    expect(vendas.map((m) => m[1]).sort().join(',')).toBe([...Array(9).fill('whatsapp-glifo'), 'meta', ...Array(3).fill('whatsapp'), ...Array(3).fill('instagram'), ...Array(3).fill('facebook'), ...Array(2).fill('messenger'), ...Array(2).fill('tiktok'), ...Array(2).fill('gmail')].sort().join(','));
    for (const arq of ['index.html', 'suporte.html', 'privacidade.html', 'termos.html']) {
      const lista = embutidas(arq);
      expect(lista.length, arq).toBeGreaterThan(0);
      for (const m of lista) expect(desenho(m[0]), `${arq}: ${m[1]}`).toBe(desenho(central.svg(m[1]!, m[2] ? { cor: 'currentColor' } : {})));
    }
    // ids das logos fixas da página de vendas não se repetem
    const ids = [...ler('index.html').matchAll(/ id="(slv\d+-[^"]+)"/g)].map((m) => m[1]!);
    expect(ids.length).toBeGreaterThan(0);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('o servidor entrega a central e os ícones oficiais em PNG (Trinks, Avec, AppBarber)', async () => {
    const repo = new RepositorioMemoria();
    const sintonia = new Sintonia({ empresaId: 'imperio', repo, numeros: [], agente: { executar: async () => ({ texto: '', acoes: [], recusou: false }) } });
    const app = criarServidor({ sintonia, repo });
    const js = await app.inject({ url: '/telas/logos.js' });
    expect(js.statusCode).toBe(200);
    expect(js.headers['content-type']).toContain('javascript');
    for (const png of [...ler('telas/logos.js').matchAll(/href=\\"(\/logos\/[a-z]+\.png)\\"/g)].map((m) => m[1]!)) {
      const r = await app.inject({ url: png });
      expect(r.statusCode, png).toBe(200);
      expect(r.headers['content-type'], png).toBe('image/png');
    }
    expect((await app.inject({ url: '/telas/logos-conexoes.js' })).statusCode).toBe(404);
    const vendas = (await app.inject({ url: '/' })).body;
    expect(vendas).toContain('class="v-wa-ic sl-logo sl-whatsapp-glifo"');
  });
});
