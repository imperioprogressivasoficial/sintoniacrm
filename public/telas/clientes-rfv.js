/* clientes-menu: as páginas novas do grupo Clientes do menu. Registra window.SintoniaTelas.clientesRfv e
 * window.SintoniaClientesMenu (os itens do grupo Clientes no menu lateral).
 * - Matriz RFV  (/app/clientes/rfv): grade de 10 segmentos (Campeões… Perdidos) pela Recência (última visita),
 *   Frequência (quantas vezes veio) e Valor (quanto gastou), com contagem e valor de cada um. Tocar num segmento
 *   abre a lista das clientes (painel lateral) com Conversa e Ficha. Período 3, 6, 12 ou 24 meses.
 * - Sem voltar  (/app/clientes/sem-voltar): quem não volta há 30, 60, 90 ou 180 dias, do maior valor para o menor.
 * - Aniversariantes (/app/clientes/aniversariantes): hoje, 7 dias, até o fim do mês ou 30 dias (data da ficha).
 * Dados de /api/clientes/rfv, /api/clientes/rfv/lista e /api/clientes/aniversariantes (cálculo no servidor).
 * Textos do servidor entram por textContent. Estilos em <style id="estilo-clientes-rfv">, prefixo .rfv-.
 */
window.SintoniaTelas = window.SintoniaTelas || {};
(() => {
  const CHAVE = 'sintonia.clientes.rfv';
  const ler = () => { try { return JSON.parse(localStorage.getItem(CHAVE) || '{}'); } catch { return {}; } };
  const pref = ler();
  const s = {
    ui: null, casa: null, pagina: 'rfv',
    meses: [3, 6, 12, 24].includes(pref.meses) ? pref.meses : 12,
    unidade: typeof pref.unidade === 'string' ? pref.unidade : '',
    semVoltar: [30, 60, 90, 180].includes(pref.semVoltar) ? pref.semVoltar : 60,
    quando: ['hoje', 'semana', 'mes', '30dias'].includes(pref.quando) ? pref.quando : 'semana',
    cache: new Map(), // url → { em, dados }
    pedindo: new Map(),
    lista: null, // Sem voltar: { chave, itens, total, valor, pagina }
  };
  const gravar = () => { try { localStorage.setItem(CHAVE, JSON.stringify({ meses: s.meses, unidade: s.unidade, semVoltar: s.semVoltar, quando: s.quando })); } catch { /* sem armazenamento */ } };
  const GUARDA = 60_000;

  const NUM = new Intl.NumberFormat('pt-BR');
  const BRL = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL', maximumFractionDigits: 0 });
  const num = (x) => NUM.format(Number(x) || 0);
  const reais = (x) => BRL.format(Number(x) || 0);
  const plural = (n, um, varios) => `${num(n)} ${n === 1 ? um : varios}`;
  const iniciais = (nome, tel) => { const p = String(nome || '').normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^A-Za-z0-9\s]/g, ' ').split(/\s+/).filter(Boolean); return p.length ? (p[0][0] + (p.length > 1 ? p[p.length - 1][0] : '')).toUpperCase() : String(tel || '').slice(-2) || '?'; };
  const haDias = (d) => (d === 0 ? 'hoje' : d === 1 ? 'ontem' : `há ${num(d)} dias`);
  /* Nome curto para as casas pequenas da grade (celular) */
  const CURTO = { atencao: 'Atenção', nao_pode_perder: 'Não pode perder', quase_dormindo: 'Quase dormindo', hibernando: 'Hiber\u00adnando', campeoes: 'Cam\u00adpeões' };
  const AREA = { campeoes: 'cam', fieis: 'fie', promissores: 'pro', novos: 'nov', atencao: 'ate', quase_dormindo: 'qua', em_risco: 'ris', nao_pode_perder: 'npp', hibernando: 'hib', perdidos: 'per' };

  const I = (d, w = 1.8) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="${w}" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
  const IC = {
    conversa: I('<path d="M6 4h12a3 3 0 0 1 3 3v8a3 3 0 0 1-3 3h-8l-4.5 3.5V18H6a3 3 0 0 1-3-3V7a3 3 0 0 1 3-3Z"/>'),
    ficha: I('<rect x="4" y="3.5" width="16" height="17" rx="2.5"/><circle cx="12" cy="10" r="2.6"/><path d="M7.8 16.5a4.4 4.4 0 0 1 8.4 0"/>'),
    lupa: I('<circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/>'),
    seta: I('<path d="m9 6 6 6-6 6"/>', 2.2),
    aviso: I('<path d="M12 3.5 2.8 19a1 1 0 0 0 .9 1.5h16.6a1 1 0 0 0 .9-1.5L12 3.5Z"/><path d="M12 10v4.5M12 17.5h.01"/>'),
    bolo: I('<path d="M4 20h16M5 20v-6a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2v6"/><path d="M5 16c1.2 0 1.8-1 3.5-1s2.3 1 3.5 1 1.8-1 3.5-1 2.3 1 3.5 1"/><path d="M12 12V8.5"/><path d="M12 4.5c.8.9 1.2 1.6 1.2 2.2a1.2 1.2 0 0 1-2.4 0c0-.6.4-1.3 1.2-2.2Z"/>'),
    envio: I('<path d="M22 2 11 13M22 2l-7 20-4-9-9-4 20-7Z"/>'),
  };

  const CSS = `
  .rfv { display: grid; grid-template-columns: minmax(0, 1fr); gap: 16px; min-width: 0; padding-bottom: 36px; align-content: start; }
  @media (max-width: 760px) { .rfv { padding-bottom: 120px; gap: 14px; } }
  .rfv-cab { display: flex; align-items: flex-end; justify-content: space-between; gap: 10px 16px; flex-wrap: wrap; }
  .rfv-cab h1.titulo-grande { margin: 0 !important; }
  .rfv-cab p { margin: 4px 0 0; color: var(--sub); font-size: 14px; line-height: 1.45; max-width: 640px; }
  .rfv-ctl { display: flex; gap: 8px; flex-wrap: wrap; align-items: center; }
  .rfv-ctl select { box-sizing: border-box; height: 40px; padding: 0 12px; border-radius: 10px; font: inherit; font-size: 14px; color: var(--texto); background: var(--vidro-item); border: 1px solid var(--vidro-borda); max-width: 210px; }
  html[data-tema="escuro"] .rfv-ctl select { color-scheme: dark; }
  .rfv-chips { display: flex; gap: 2px; padding: 4px; border-radius: 999px; background: var(--vidro-fundo); border: 1px solid var(--vidro-borda); box-shadow: var(--vidro-brilho); width: max-content; max-width: 100%; overflow-x: auto; box-sizing: border-box; }
  .rfv-chips button { all: unset; cursor: pointer; white-space: nowrap; padding: 7px 14px; border-radius: 999px; font-size: 13.5px; font-weight: 600; color: var(--sub); }
  .rfv-chips button[aria-pressed="true"] { background: var(--vidro-ativo); color: var(--texto); box-shadow: 0 2px 10px rgba(0, 0, 0, .08); font-weight: 700; }
  .rfv-chips button:focus-visible { outline: 2px solid var(--marca-menta); outline-offset: -2px; }
  @media (max-width: 760px) { .rfv-chips { width: 100%; } .rfv-chips button { flex: 1 1 0; text-align: center; padding: 7px 8px; } }
  .rfv-cartao { position: relative; background: var(--vidro-fundo); border: 1px solid var(--vidro-borda); box-shadow: var(--vidro-brilho); border-radius: 22px; min-width: 0; -webkit-backdrop-filter: blur(22px) saturate(1.5); backdrop-filter: blur(22px) saturate(1.5); }
  .rfv-cartao.rfv-fio::before { content: ''; position: absolute; left: 22px; right: 22px; top: 0; height: 1px; background: linear-gradient(90deg, transparent, #0ffcbe, #3aa0ff, transparent); opacity: .85; pointer-events: none; }
  .rfv-num { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 10px; }
  @media (max-width: 760px) { .rfv-num { grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 8px; } }
  .rfv-num > div { padding: 14px 16px; display: grid; gap: 2px; min-width: 0; }
  .rfv-num b { font-size: 24px; font-weight: 800; letter-spacing: -.01em; font-variant-numeric: tabular-nums; color: var(--texto); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .rfv-num span { font-size: 12.5px; color: var(--sub); line-height: 1.35; }
  @media (max-width: 760px) { .rfv-num > div { padding: 10px 12px; border-radius: 16px; } .rfv-num b { font-size: 19px; } .rfv-num span { font-size: 12px; } }
  @media (max-width: 760px) { .rfv-ctl { width: 100%; flex-wrap: nowrap; } .rfv-ctl select { flex: 1 1 0; min-width: 0; max-width: none; } .rfv-tit small { display: none; } .rfv-plano { grid-template-columns: 16px minmax(0, 1fr); gap: 4px; } .rfv-eixo-y, .rfv-eixo-x { font-size: 10.5px; } }
  .rfv-aviso { display: flex; gap: 10px; align-items: flex-start; font-size: 13.5px; line-height: 1.45; padding: 11px 14px; border-radius: 14px; background: color-mix(in srgb, #f59e0b 13%, transparent); border: 1px solid color-mix(in srgb, #f59e0b 42%, transparent); color: var(--texto); }
  .rfv-aviso svg { width: 18px; height: 18px; flex: none; margin-top: 1px; color: #d97706; }
  .rfv-matriz { padding: 18px 20px 16px; display: grid; gap: 12px; }
  @media (max-width: 760px) { .rfv-matriz { padding: 14px 12px 12px; } }
  .rfv-tit { display: flex; align-items: baseline; justify-content: space-between; gap: 8px; flex-wrap: wrap; }
  .rfv-tit h2 { margin: 0; font-size: 17px; font-weight: 700; }
  .rfv-tit small { font-size: 12.5px; color: var(--sub); }
  .rfv-plano { display: grid; grid-template-columns: 22px minmax(0, 1fr); grid-template-rows: auto 22px; gap: 6px; }
  .rfv-eixo-y { writing-mode: vertical-rl; transform: rotate(180deg); text-align: center; font-size: 11.5px; font-weight: 600; color: var(--sub); letter-spacing: .02em; }
  .rfv-eixo-x { grid-column: 2; display: flex; justify-content: space-between; font-size: 11.5px; font-weight: 600; color: var(--sub); padding: 0 2px; }
  .rfv-grade { display: grid; grid-template-columns: repeat(5, minmax(0, 1fr)); grid-template-rows: repeat(5, minmax(64px, 1fr)); gap: 6px;
    grid-template-areas: "npp npp fie fie cam" "ris ris fie fie cam" "ris ris ate pro pro" "per hib qua pro pro" "per hib qua nov nov"; min-height: 380px; }
  @media (min-width: 1200px) { .rfv-grade { min-height: 440px; } }
  @media (max-width: 760px) { .rfv-grade { grid-template-rows: repeat(5, minmax(54px, auto)); gap: 4px; min-height: 0; } }
  .rfv-cel { all: unset; box-sizing: border-box; cursor: pointer; position: relative; min-width: 0; border-radius: 14px; padding: 10px 12px; display: flex; flex-direction: column; justify-content: space-between; gap: 4px; overflow: hidden;
    background: color-mix(in srgb, var(--c) 15%, var(--vidro-item)); border: 1px solid color-mix(in srgb, var(--c) 38%, transparent); color: var(--texto); transition: transform .15s ease, box-shadow .15s ease, background .15s ease; }
  html[data-tema="escuro"] .rfv-cel { background: color-mix(in srgb, var(--c) 22%, transparent); border-color: color-mix(in srgb, var(--c) 45%, transparent); }
  .rfv-cel::before { content: ''; position: absolute; left: 0; top: 0; bottom: 0; width: 3px; background: var(--c); opacity: .9; }
  .rfv-cel:hover { transform: translateY(-1px); box-shadow: 0 8px 22px color-mix(in srgb, var(--c) 28%, transparent); background: color-mix(in srgb, var(--c) 22%, var(--vidro-item)); }
  .rfv-cel:focus-visible { outline: 2px solid var(--marca-menta); outline-offset: 2px; }
  .rfv-cel[data-vazio] { opacity: .55; }
  .rfv-cel-nome { font-size: 13px; font-weight: 700; line-height: 1.2; overflow-wrap: anywhere; hyphens: auto; }
  .rfv-cel-qtd { font-size: 26px; font-weight: 800; letter-spacing: -.02em; font-variant-numeric: tabular-nums; line-height: 1; }
  .rfv-cel-pe { font-size: 12px; color: var(--sub); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .rfv-cel.rfv-p .rfv-cel-qtd { font-size: 20px; }
  @media (max-width: 760px) {
    .rfv-cel { padding: 6px 4px 6px 8px; border-radius: 10px; gap: 2px; }
    .rfv-cel-nome { font-size: 10px; hyphens: manual; overflow-wrap: normal; }
    .rfv-cel-qtd, .rfv-cel.rfv-p .rfv-cel-qtd { font-size: 17px; }
    .rfv-cel-pe { display: none; }
    .rfv-cel-longo { display: none; }
  }
  @media (min-width: 761px) { .rfv-cel-curto { display: none; } }
  .rfv-legenda { font-size: 12.5px; color: var(--sub); line-height: 1.45; }
  .rfv-segs { display: grid; grid-template-columns: repeat(auto-fill, minmax(280px, 1fr)); gap: 10px; }
  @media (max-width: 760px) { .rfv-segs { grid-template-columns: minmax(0, 1fr); } }
  .rfv-seg { all: unset; box-sizing: border-box; cursor: pointer; display: grid; gap: 8px; padding: 14px 16px; border-radius: 18px; background: var(--vidro-fundo); border: 1px solid var(--vidro-borda); box-shadow: var(--vidro-brilho); min-width: 0; align-content: start; }
  .rfv-seg:hover { border-color: color-mix(in srgb, var(--c) 50%, var(--vidro-borda)); }
  .rfv-seg:focus-visible { outline: 2px solid var(--marca-menta); outline-offset: 2px; }
  .rfv-seg-topo { display: flex; align-items: center; gap: 10px; min-width: 0; }
  .rfv-seg-topo i { width: 12px; height: 12px; border-radius: 4px; background: var(--c); flex: none; }
  .rfv-seg-topo b { font-size: 15px; flex: 1; min-width: 0; }
  .rfv-seg-topo em { font-style: normal; font-size: 13px; font-weight: 700; padding: 2px 9px; border-radius: 999px; background: color-mix(in srgb, var(--c) 16%, transparent); color: var(--texto); font-variant-numeric: tabular-nums; }
  .rfv-seg p { margin: 0; font-size: 13.5px; color: var(--sub); line-height: 1.45; }
  .rfv-acao { font-size: 13.5px; line-height: 1.45; padding: 8px 10px; border-radius: 12px; background: var(--vidro-item); border: 1px solid var(--vidro-borda); color: var(--texto); }
  .rfv-acao b { font-weight: 700; }
  .rfv-seg-pe { display: flex; align-items: center; justify-content: space-between; gap: 8px; font-size: 12.5px; color: var(--sub); }
  .rfv-seg-pe span:last-child { display: inline-flex; align-items: center; gap: 2px; font-weight: 700; color: var(--marca-azul); }
  html[data-tema="escuro"] .rfv-seg-pe span:last-child { color: #6cb8ff; }
  .rfv-seg-pe svg { width: 15px; height: 15px; }
  .rfv-como { padding: 4px 18px; }
  .rfv-como summary { cursor: pointer; font-size: 14px; font-weight: 700; padding: 12px 0; list-style: none; display: flex; align-items: center; gap: 8px; }
  .rfv-como summary::-webkit-details-marker { display: none; }
  .rfv-como summary svg { width: 16px; height: 16px; transition: transform .2s; }
  .rfv-como[open] summary svg { transform: rotate(90deg); }
  .rfv-como div { display: grid; gap: 8px; padding: 0 0 14px; font-size: 13.5px; color: var(--sub); line-height: 1.5; }
  .rfv-como p { margin: 0; }
  .rfv-como b { color: var(--texto); }
  .rfv-vazio { padding: 40px 18px; text-align: center; color: var(--sub); font-size: 14.5px; line-height: 1.5; display: grid; gap: 6px; justify-items: center; }
  .rfv-vazio b { color: var(--texto); font-size: 16px; }
  .rfv-vazio.rfv-carregando b { opacity: .75; }
  /* lista de clientes (painel do segmento, Sem voltar, Aniversariantes) */
  .rfv-lista { display: grid; }
  .rfv-cli { display: grid; grid-template-columns: auto minmax(0, 1fr) auto; gap: 2px 12px; align-items: center; padding: 11px 14px; border-bottom: 1px solid var(--vidro-linha); }
  .rfv-cli:last-child { border-bottom: 0; }
  .rfv-av { width: 38px; height: 38px; border-radius: 50%; display: grid; place-items: center; font-size: 13px; font-weight: 700; color: #fff; background: linear-gradient(135deg, #0d2240, #106ebe); grid-row: 1 / span 2; flex: none; }
  html[data-tema="escuro"] .rfv-av { background: linear-gradient(135deg, #16395c, #3aa0ff); }
  .rfv-av-bolo { background: linear-gradient(135deg, #106ebe, #3aa0ff) !important; box-shadow: 0 0 0 2px color-mix(in srgb, #0ffcbe 70%, transparent); }
  .rfv-av svg { width: 20px; height: 20px; }
  .rfv-cli b { font-size: 14.5px; font-weight: 600; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .rfv-cli small { grid-column: 2; font-size: 12.5px; color: var(--sub); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .rfv-cli-bts { grid-column: 3; grid-row: 1 / span 2; display: flex; gap: 6px; align-items: center; }
  .rfv-bt { all: unset; box-sizing: border-box; cursor: pointer; height: 34px; padding: 0 12px; border-radius: 999px; display: inline-flex; align-items: center; gap: 6px; font-size: 13px; font-weight: 600; background: var(--vidro-item); border: 1px solid var(--vidro-borda); color: var(--texto); white-space: nowrap; }
  .rfv-bt:hover { background: var(--vidro-ativo); }
  .rfv-bt:focus-visible { outline: 2px solid var(--marca-menta); outline-offset: 2px; }
  .rfv-bt svg { width: 16px; height: 16px; }
  .rfv-bt.rfv-forte { background: linear-gradient(135deg, #106ebe, #3aa0ff); border-color: transparent; color: #fff; }
  .rfv-sem { font-size: 12px; color: var(--sub); white-space: nowrap; }
  .rfv-notas { display: inline-flex; gap: 3px; margin-left: 6px; vertical-align: 1px; }
  .rfv-notas i { font-style: normal; font-size: 10.5px; font-weight: 700; padding: 1px 5px; border-radius: 6px; background: var(--vidro-item); border: 1px solid var(--vidro-borda); color: var(--sub); }
  .rfv-pilula { display: inline-flex; align-items: center; gap: 5px; font-size: 11.5px; font-weight: 600; padding: 1px 8px; border-radius: 999px; background: color-mix(in srgb, var(--c) 15%, transparent); color: var(--texto); margin-left: 6px; vertical-align: 1px; }
  .rfv-pilula::before { content: ''; width: 6px; height: 6px; border-radius: 50%; background: var(--c); }
  @media (max-width: 760px) {
    .rfv-cli { grid-template-columns: auto minmax(0, 1fr); padding: 11px 12px; }
    .rfv-cli-bts { grid-column: 2; grid-row: auto; margin-top: 6px; }
    .rfv-cli small { white-space: normal; }
    .rfv-bt { height: 32px; padding: 0 11px; }
    .rfv-notas, .rfv-pilula { display: none; }
  }
  .rfv-mais { display: flex; justify-content: center; padding: 12px; border-top: 1px solid var(--vidro-linha); }
  .rfv-resumo { display: flex; align-items: center; justify-content: space-between; gap: 8px 14px; flex-wrap: wrap; padding: 12px 16px; border-bottom: 1px solid var(--vidro-linha); font-size: 13.5px; color: var(--sub); }
  .rfv-resumo b { color: var(--texto); }
  .rfv-busca { display: flex; align-items: center; gap: 8px; height: 40px; padding: 0 12px; border-radius: 10px; background: var(--vidro-item); border: 1px solid var(--vidro-borda); box-sizing: border-box; min-width: 0; flex: 1 1 220px; }
  .rfv-busca input { all: unset; flex: 1; min-width: 0; font-size: 14px; color: var(--texto); }
  .rfv-busca svg { width: 18px; height: 18px; color: var(--sub); flex: none; }
  .rfv-dia { padding: 10px 16px 6px; font-size: 12px; font-weight: 700; text-transform: uppercase; letter-spacing: .06em; color: var(--sub); border-bottom: 1px solid var(--vidro-linha); }
  .rfv-dia.rfv-hoje { color: var(--marca-azul); }
  html[data-tema="escuro"] .rfv-dia.rfv-hoje { color: #6cb8ff; }
  /* painel do segmento */
  .rfv-pl { display: grid; gap: 12px; }
  .rfv-pl-cab { display: grid; gap: 8px; padding: 14px; border-radius: 16px; background: color-mix(in srgb, var(--c) 12%, transparent); border: 1px solid color-mix(in srgb, var(--c) 35%, transparent); }
  .rfv-pl-cab p { margin: 0; font-size: 14px; line-height: 1.45; }
  .rfv-pl-cab .rfv-acao { background: var(--fundo); }
  .rfv-pl .rfv-cartao { border-radius: 16px; overflow: hidden; }
  `;
  function estilo() {
    if (document.getElementById('estilo-clientes-rfv')) return;
    const st = document.createElement('style'); st.id = 'estilo-clientes-rfv'; st.textContent = CSS; document.head.append(st);
  }

  // ---------------------------------------------------------------- dados
  function pedir(url, forcar) {
    const g = s.cache.get(url);
    if (!forcar && g && Date.now() - g.em < GUARDA) return Promise.resolve(g.dados);
    if (s.pedindo.has(url)) return s.pedindo.get(url);
    const p = s.ui.api(url).then((dados) => { s.cache.set(url, { em: Date.now(), dados }); return dados; }).finally(() => s.pedindo.delete(url));
    s.pedindo.set(url, p);
    return p;
  }
  const guardado = (url) => { const g = s.cache.get(url); return g && Date.now() - g.em < GUARDA ? g.dados : null; };
  const qs = (o) => { const q = new URLSearchParams(); for (const [k, v] of Object.entries(o)) if (v !== '' && v != null) q.set(k, String(v)); return q.toString(); };
  const urlResumo = () => '/api/clientes/rfv?' + qs({ meses: s.meses, unidade: s.unidade });
  const urlLista = (extra) => '/api/clientes/rfv/lista?' + qs({ meses: s.meses, unidade: s.unidade, ...extra });
  const urlAniv = () => '/api/clientes/aniversariantes?' + qs({ quando: s.quando, unidade: s.unidade });

  /** Desenha de novo só se a página ainda é a mesma (o pedido pode chegar depois de trocar de tela). */
  function quandoChegar(p, pagina) {
    p.then(() => { if (s.casa?.isConnected && s.pagina === pagina) desenhar(); })
      .catch((e) => { if (s.casa?.isConnected && s.pagina === pagina) { s.erro = e?.message || 'Não deu para carregar agora.'; desenhar(); } });
  }

  // ---------------------------------------------------------------- pedaços
  const el = (...a) => s.ui.el(...a);
  function cabecalho(titulo, sub, ...controles) {
    return el('div', { class: 'rfv-cab' }, el('div', {}, el('h1', { class: 'titulo-grande', text: titulo }), el('p', { text: sub })), el('div', { class: 'rfv-ctl' }, ...controles.filter(Boolean)));
  }
  function seletor(rotulo, valor, opcoes, mudar) {
    const x = el('select', { 'aria-label': rotulo }, ...opcoes.map(([v, n]) => el('option', { value: String(v), text: n })));
    x.value = String(valor);
    x.addEventListener('change', () => mudar(x.value));
    return x;
  }
  const seletorPeriodo = () => seletor('Período', s.meses, [[3, 'Últimos 3 meses'], [6, 'Últimos 6 meses'], [12, 'Últimos 12 meses'], [24, 'Últimos 24 meses']], (v) => { s.meses = Number(v); gravar(); s.lista = null; desenhar(); });
  function seletorUnidade(unidades) {
    if (!unidades || unidades.length < 2) return null;
    return seletor('Unidade', s.unidade, [['', 'Todas as unidades'], ...unidades.map((u) => [u.id, u.nome])], (v) => { s.unidade = v; gravar(); s.lista = null; desenhar(); });
  }
  function chips(rotulo, valor, opcoes, mudar) {
    return el('div', { class: 'rfv-chips', role: 'group', 'aria-label': rotulo }, ...opcoes.map(([v, n]) => el('button', { type: 'button', 'aria-pressed': String(v === valor), onclick: () => mudar(v) }, n)));
  }
  const vazio = (titulo, texto, carregando) => el('div', { class: 'rfv-cartao' }, el('div', { class: 'rfv-vazio' + (carregando ? ' rfv-carregando' : '') }, el('b', { text: titulo }), texto ? el('span', { text: texto }) : null));
  function erroOu(titulo) {
    if (!s.erro) return vazio(titulo, 'Um instante.', true);
    const e = s.erro; s.erro = null;
    return el('div', { class: 'rfv-cartao' }, el('div', { class: 'rfv-vazio' }, el('b', { text: 'Não deu para carregar agora' }), el('span', { text: e }), el('button', { type: 'button', class: 'rfv-bt', text: 'Tentar de novo', onclick: () => desenhar(true) })));
  }

  function abrirConversa(id, ficha) {
    window.SintoniaPainel?.fechar?.();
    s.ui.abrir(id);
    if (ficha) setTimeout(() => s.ui.abrirFicha?.(), 450);
  }
  function botoesCliente(c) {
    if (!c.conversaId) return el('div', { class: 'rfv-cli-bts' }, el('span', { class: 'rfv-sem', title: 'Veio pela base importada e ainda não conversou pelo WhatsApp', text: 'Sem conversa ainda' }));
    return el('div', { class: 'rfv-cli-bts' },
      el('button', { type: 'button', class: 'rfv-bt rfv-forte', title: 'Abrir a conversa', onclick: () => abrirConversa(c.conversaId) }, el('span', { html: IC.conversa, style: 'display:grid' }), 'Conversa'),
      el('button', { type: 'button', class: 'rfv-bt', title: 'Abrir a ficha do contato', onclick: () => abrirConversa(c.conversaId, true) }, el('span', { html: IC.ficha, style: 'display:grid' }), 'Ficha'));
  }
  function linhaCliente(c, segs, semValor) {
    const seg = segs?.find((x) => x.id === c.segmento);
    const nome = c.nome || s.ui.formatarTel(c.telefone) || 'Cliente';
    const partes = [`Última visita ${haDias(c.diasSem)}`, plural(c.visitas, 'visita', 'visitas')];
    if (!semValor) partes.push(c.valor > 0 ? reais(c.valor) : 'sem valor');
    if (c.unidadeNome) partes.push(c.unidadeNome);
    const notas = el('span', { class: 'rfv-notas', title: 'Notas de 1 a 5: Recência, Frequência e Valor' }, el('i', { text: `R${c.r}` }), el('i', { text: `F${c.f}` }), c.v != null ? el('i', { text: `V${c.v}` }) : null);
    return el('div', { class: 'rfv-cli' },
      el('span', { class: 'rfv-av', text: iniciais(c.nome, c.telefone) }),
      el('b', {}, nome, seg && s.pagina !== 'rfv' ? el('span', { class: 'rfv-pilula', style: `--c:${seg.cor}`, text: seg.nome }) : null, notas),
      el('small', { text: partes.join(' · ') }),
      botoesCliente(c));
  }

  // ---------------------------------------------------------------- Matriz RFV
  function paginaRfv() {
    const url = urlResumo();
    const d = guardado(url);
    const partes = [cabecalho('Matriz RFV', 'Quem são suas melhores clientes e quem está sumindo: pela última visita, por quantas vezes veio e por quanto gastou.', seletorPeriodo(), seletorUnidade(d?.unidades))];
    if (!d) { quandoChegar(pedir(url), 'rfv'); partes.push(erroOu('Calculando a matriz…')); return partes; }
    if (!d.total) {
      partes.push(vazio('Ainda não há visitas nesse período', 'A matriz usa os agendamentos, quem compareceu e as visitas importadas do Trinks. Tente um período maior.'));
      return partes;
    }
    const segs = d.segmentos;
    const valorMedio = d.total ? d.valorTotal / d.total : 0;
    partes.push(el('div', { class: 'rfv-num' },
      el('div', { class: 'rfv-cartao' }, el('b', { text: num(d.total) }), el('span', { text: 'clientes com visita no período' })),
      el('div', { class: 'rfv-cartao' }, el('b', { text: `${Math.round((d.voltaram * 100) / d.total)}%` }), el('span', { text: `voltaram mais de uma vez (${num(d.voltaram)})` })),
      el('div', { class: 'rfv-cartao' }, el('b', { text: d.semValor ? '—' : reais(d.valorTotal) }), el('span', { text: d.semValor ? 'sem valor registrado' : 'gastos no período' })),
      el('div', { class: 'rfv-cartao' }, el('b', { text: d.semValor ? (d.visitasTotal / d.total).toLocaleString('pt-BR', { maximumFractionDigits: 1 }) : reais(valorMedio) }), el('span', { text: d.semValor ? 'visitas por cliente, em média' : 'gasto médio por cliente' }))));
    for (const a of d.avisos || []) partes.push(el('div', { class: 'rfv-aviso', role: 'note' }, el('span', { html: IC.aviso, style: 'display:grid' }), el('span', { text: a })));

    const grade = el('div', { class: 'rfv-grade', role: 'list', 'aria-label': 'Matriz RFV' }, ...segs.map((g) => {
      const larga = (g.r[1] - g.r[0] + 1) * (g.fv[1] - g.fv[0] + 1);
      const cel = el('button', { type: 'button', role: 'listitem', class: 'rfv-cel' + (larga === 1 ? ' rfv-p' : ''), style: `grid-area:${AREA[g.id]};--c:${g.cor}`, title: `${g.nome}: ${g.explicacao}`, 'aria-label': `${g.nome}: ${plural(g.qtd, 'cliente', 'clientes')}`, ...(g.qtd ? {} : { 'data-vazio': '' }), onclick: () => abrirSegmento(g, d) },
        el('span', { class: 'rfv-cel-nome' }, el('span', { class: 'rfv-cel-longo', text: g.nome }), el('span', { class: 'rfv-cel-curto', text: CURTO[g.id] || g.nome })),
        el('span', {}, el('span', { class: 'rfv-cel-qtd', text: num(g.qtd) }), el('span', { class: 'rfv-cel-pe', text: ` ${g.pct}%` })),
        el('span', { class: 'rfv-cel-pe', text: d.semValor ? plural(g.visitas, 'visita', 'visitas') : reais(g.valor) }));
      return cel;
    }));
    const eixoY = d.semValor ? 'Quantas vezes veio  →' : 'Quantas vezes veio e quanto gastou  →';
    partes.push(el('section', { class: 'rfv-cartao rfv-fio rfv-matriz', 'aria-label': 'Matriz' },
      el('div', { class: 'rfv-tit' }, el('h2', { text: 'Matriz' }), el('small', { text: 'Toque num quadro para ver as clientes' })),
      el('div', { class: 'rfv-plano' }, el('div', { class: 'rfv-eixo-y', text: eixoY }), grade, el('div', { class: 'rfv-eixo-x' }, el('span', { text: '← Faz tempo' }), el('span', { text: 'Última visita' }), el('span', { text: 'Recente →' })))));

    // Cartões dos segmentos, na ordem de prioridade (o servidor já manda assim)
    partes.push(el('div', { class: 'rfv-segs' }, ...segs.map((g) => el('button', { type: 'button', class: 'rfv-seg', style: `--c:${g.cor}`, onclick: () => abrirSegmento(g, d) },
      el('span', { class: 'rfv-seg-topo' }, el('i'), el('b', { text: g.nome }), el('em', { text: num(g.qtd) })),
      el('p', { text: g.explicacao }),
      el('span', { class: 'rfv-acao' }, el('b', { text: 'O que fazer: ' }), g.acao),
      el('span', { class: 'rfv-seg-pe' }, el('span', { text: g.qtd ? (d.semValor ? `${g.pct}% das clientes` : `${reais(g.valor)} · ${g.pct}% das clientes`) : 'Ninguém aqui agora' }), el('span', {}, 'Ver clientes', el('span', { html: IC.seta, style: 'display:grid' })))))));
    partes.push(comoFunciona(d));
    return partes;
  }

  function faixas(c, menorMelhor, fmt) {
    // Cada nota e até onde vai (as faixas iguais por empate somem)
    const out = [];
    for (let k = 0; k < 5; k++) {
      const nota = menorMelhor ? 5 - k : k + 1;
      const ate = c[k];
      const de = k ? c[k - 1] : null;
      if (k < 4 && de !== null && ate === de) continue;
      out.push(k < 4 ? `${nota} = até ${fmt(ate)}` : `${nota} = mais de ${fmt(c[3])}`);
    }
    return out.join(' · ');
  }
  function comoFunciona(d) {
    const dias = (x) => plural(x, 'dia', 'dias');
    const vez = (x) => plural(x, 'vez', 'vezes');
    const det = el('details', { class: 'rfv-cartao rfv-como' },
      el('summary', {}, el('span', { html: IC.seta, style: 'display:grid' }), 'Como a matriz é feita'),
      el('div', {},
        el('p', {}, el('b', { text: 'R (recência): ' }), 'quantos dias desde a última visita ou compra. ', el('b', { text: 'F (frequência): ' }), 'quantas vezes veio no período. ', d.semValor ? null : el('b', { text: 'V (valor): ' }), d.semValor ? null : 'quanto gastou no período.'),
        el('p', { text: 'Cada um vira uma nota de 1 a 5: as 20% melhores clientes ganham 5, as 20% seguintes 4, e assim por diante. Empates ficam com a mesma nota. Frequência e valor viram um eixo só (a média das duas notas).' }),
        el('p', { text: `Recência: ${d.iguais?.r ? `todas iguais (${dias(d.cortes.r[0])}), nota 3` : faixas(d.cortes.r, true, dias)}.` }),
        el('p', { text: `Frequência: ${d.iguais?.f ? `todas vieram ${vez(d.cortes.f[0])}, nota 3` : faixas(d.cortes.f, false, vez)}.` }),
        d.cortes.v ? el('p', { text: `Valor: ${d.iguais?.v ? `todas iguais (${reais(d.cortes.v[0])}), nota 3` : faixas(d.cortes.v, false, reais)}.` }) : null,
        el('p', { text: 'Conta como visita: agendamento marcado pela IA ou pela equipe (menos faltas e cancelamentos), “compareceu” na agenda ou no Pipeline e os atendimentos importados do Trinks. Visitas com até 2 dias de diferença contam como uma. A mesma pessoa em duas unidades conta uma vez.' }),
        el('p', { text: 'Valor: o valor do agendamento ou o preço do serviço na tabela de preços; sem isso, o valor do cartão no Pipeline de quem compareceu.' })));
    return det;
  }

  function abrirSegmento(g, d) {
    const P = window.SintoniaPainel;
    if (!P) return;
    const st = { pagina: 0, itens: [], total: 0, busca: '', valor: 0 };
    P.abrir({ id: 'rfv-seg', titulo: g.nome, larga: true, montar: (corpo) => {
      const caixa = el('div', { class: 'rfv-pl', style: `--c:${g.cor}` });
      const cab = el('div', { class: 'rfv-pl-cab' }, el('p', { text: g.explicacao }), el('span', { class: 'rfv-acao' }, el('b', { text: 'O que fazer: ' }), g.acao));
      const busca = el('input', { type: 'search', placeholder: 'Buscar por nome ou telefone', 'aria-label': 'Buscar cliente neste grupo' });
      const lista = el('div', { class: 'rfv-cartao' });
      caixa.append(cab, el('label', { class: 'rfv-busca' }, el('span', { html: IC.lupa, style: 'display:grid' }), busca), lista);
      corpo.append(caixa);
      let tempo = 0;
      busca.addEventListener('input', () => { clearTimeout(tempo); tempo = setTimeout(() => { st.busca = busca.value.trim(); st.pagina = 0; st.itens = []; carregar(); }, 300); });
      const pintar = () => {
        const linhas = st.itens.map((c) => linhaCliente(c, d.segmentos, d.semValor));
        const resumo = el('div', { class: 'rfv-resumo' }, el('span', {}, el('b', { text: plural(st.total, 'cliente', 'clientes') }), d.semValor ? '' : ` · ${reais(st.valor)} no período`));
        const mais = st.itens.length < st.total ? el('div', { class: 'rfv-mais' }, el('button', { type: 'button', class: 'rfv-bt', text: `Mostrar mais (${num(st.total - st.itens.length)})`, onclick: () => { st.pagina++; carregar(); } })) : null;
        lista.replaceChildren(resumo, st.itens.length ? el('div', { class: 'rfv-lista' }, ...linhas) : el('div', { class: 'rfv-vazio' }, el('b', { text: st.busca ? 'Ninguém com essa busca' : 'Ninguém neste grupo agora' })), mais || '');
      };
      const carregar = () => {
        if (!st.itens.length) lista.replaceChildren(el('div', { class: 'rfv-vazio rfv-carregando' }, el('b', { text: 'Carregando…' })));
        pedir(urlLista({ segmento: g.id, busca: st.busca, pagina: st.pagina })).then((r) => { if (!lista.isConnected) return; st.total = r.total; st.valor = r.valor; st.itens = st.pagina ? [...st.itens, ...r.itens] : r.itens; pintar(); })
          .catch((e) => { if (lista.isConnected) lista.replaceChildren(el('div', { class: 'rfv-vazio' }, el('b', { text: 'Não deu para carregar agora' }), el('span', { text: e?.message || '' }))); });
      };
      carregar();
    } });
  }

  // ---------------------------------------------------------------- Sem voltar
  function paginaSemVoltar() {
    const resumo = guardado(urlResumo());
    const partes = [cabecalho('Sem voltar', 'Clientes que já vieram e não voltam há um tempo, de quem mais gastou para quem menos. Bom para mandar uma mensagem de saudade.',
      seletorPeriodo(), seletorUnidade(resumo?.unidades))];
    if (!resumo) pedir(urlResumo()).then(() => { if (s.pagina === 'sem-voltar' && s.casa?.isConnected) desenhar(); }).catch(() => {});
    partes.push(chips('Sem voltar há', s.semVoltar, [[30, '30 dias'], [60, '60 dias'], [90, '90 dias'], [180, '180 dias']], (v) => { s.semVoltar = v; gravar(); s.lista = null; desenhar(); }));
    const chave = urlLista({ semVoltar: s.semVoltar });
    if (!s.lista || s.lista.chave !== chave) {
      s.lista = { chave, itens: [], total: 0, valor: 0, pagina: 0, pronto: false };
      quandoChegar(pedir(chave + '&pagina=0').then((r) => { if (s.lista?.chave === chave) Object.assign(s.lista, { itens: r.itens, total: r.total, valor: r.valor, semValor: r.semValor, pronto: true }); }), 'sem-voltar');
    }
    const L = s.lista;
    if (!L.pronto) { partes.push(erroOu('Procurando quem sumiu…')); return partes; }
    if (!L.total) { partes.push(vazio(`Ninguém sem voltar há ${s.semVoltar} dias`, 'Que bom! Todo mundo que veio no período voltou há pouco. Tente um período maior.')); return partes; }
    const mais = () => {
      L.pagina++;
      pedir(`${chave}&pagina=${L.pagina}`).then((r) => { if (s.lista !== L) return; L.itens.push(...r.itens); desenhar(); }).catch((e) => s.ui.toast(e?.message || 'Não deu para carregar agora.'));
    };
    const dica = window.Sintonia?.ui?.ehGestor?.(s.ui.estado.eu) && s.ui.estado.eu?.permissoes?.transmissoes !== false
      ? el('button', { type: 'button', class: 'rfv-bt', onclick: () => s.ui.mostrar('transmissoes') }, el('span', { html: IC.envio, style: 'display:grid' }), 'Mandar uma transmissão')
      : null;
    partes.push(el('div', { class: 'rfv-cartao' },
      el('div', { class: 'rfv-resumo' }, el('span', {}, el('b', { text: plural(L.total, 'cliente', 'clientes') }), ` sem voltar há ${s.semVoltar} dias ou mais`, L.semValor ? '' : ` · gastaram ${reais(L.valor)} no período`), dica),
      el('div', { class: 'rfv-lista' }, ...L.itens.map((c) => linhaCliente(c, resumo?.segmentos, L.semValor))),
      L.itens.length < L.total ? el('div', { class: 'rfv-mais' }, el('button', { type: 'button', class: 'rfv-bt', text: `Mostrar mais (${num(L.total - L.itens.length)})`, onclick: mais })) : null));
    return partes;
  }

  // ---------------------------------------------------------------- Aniversariantes
  const FMT_DIA = new Intl.DateTimeFormat('pt-BR', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' });
  function nomeDoDia(iso, emDias) {
    if (emDias === 0) return 'Hoje';
    if (emDias === 1) return 'Amanhã';
    return FMT_DIA.format(new Date(iso + 'T12:00:00Z'));
  }
  function paginaAniversariantes() {
    const url = urlAniv();
    const d = guardado(url);
    const partes = [cabecalho('Aniversariantes', 'Quem faz aniversário, pela data de nascimento da ficha. Um parabéns na hora certa traz a cliente de volta.', seletorUnidade(d?.unidades))];
    partes.push(chips('Quando', s.quando, [['hoje', 'Hoje'], ['semana', '7 dias'], ['mes', 'Até o fim do mês'], ['30dias', '30 dias']], (v) => { s.quando = v; gravar(); desenhar(); }));
    if (!d) { quandoChegar(pedir(url), 'aniversariantes'); partes.push(erroOu('Procurando aniversariantes…')); return partes; }
    const gestor = window.Sintonia?.ui?.ehGestor?.(s.ui.estado.eu) && s.ui.estado.eu?.permissoes?.transmissoes !== false;
    if (!d.comData) {
      partes.push(vazio('Nenhuma ficha tem data de nascimento ainda', 'A data entra pela ficha do contato, pela importação do Trinks ou quando a IA agenda uma cliente nova.'));
      return partes;
    }
    if (!d.total) {
      partes.push(vazio('Ninguém faz aniversário nesse período', `${plural(d.comData, 'ficha tem', 'fichas têm')} data de nascimento. Tente “30 dias”.`));
    } else {
      const grupos = [];
      for (const i of d.itens) {
        const ult = grupos.at(-1);
        if (ult && ult.dia === i.dia) ult.itens.push(i); else grupos.push({ dia: i.dia, emDias: i.emDias, itens: [i] });
      }
      partes.push(el('div', { class: 'rfv-cartao' },
        el('div', { class: 'rfv-resumo' }, el('span', {}, el('b', { text: plural(d.total, 'aniversariante', 'aniversariantes') })), null),
        ...grupos.flatMap((g) => [
          el('div', { class: 'rfv-dia' + (g.emDias === 0 ? ' rfv-hoje' : ''), text: nomeDoDia(g.dia, g.emDias) }),
          el('div', { class: 'rfv-lista' }, ...g.itens.map((i) => el('div', { class: 'rfv-cli' },
            g.emDias === 0 ? el('span', { class: 'rfv-av rfv-av-bolo', html: IC.bolo, title: 'Faz aniversário hoje' }) : el('span', { class: 'rfv-av', text: iniciais(i.nome, i.telefone) }),
            el('b', { text: i.nome || s.ui.formatarTel(i.telefone) || 'Cliente' }),
            el('small', { text: [i.idade ? `faz ${i.idade} anos` : 'faz aniversário', s.ui.formatarTel(i.telefone), i.unidadeNome].filter(Boolean).join(' · ') }),
            botoesCliente(i)))),
        ])));
    }
    if (gestor) {
      partes.push(el('div', { class: 'rfv-aviso', role: 'note', style: 'background:color-mix(in srgb,#106ebe 10%,transparent);border-color:color-mix(in srgb,#106ebe 35%,transparent)' },
        el('span', { html: IC.envio, style: 'display:grid;color:#106ebe' }),
        el('span', {}, 'Quer mandar parabéns sozinho? Crie uma transmissão automática com o gatilho “Aniversário da cliente” em Marketing › Transmissões. ',
          el('button', { type: 'button', class: 'rfv-bt', style: 'margin-top:8px', text: 'Abrir Transmissões', onclick: () => s.ui.mostrar('transmissoes') }))));
    }
    return partes;
  }

  // ---------------------------------------------------------------- tela
  function desenhar(forcar) {
    const casa = s.casa; if (!casa?.isConnected || !s.ui) return;
    if (forcar) { s.cache.clear(); s.lista = null; }
    const rolagem = casa.closest('.vista')?.scrollTop;
    const partes = s.pagina === 'sem-voltar' ? paginaSemVoltar() : s.pagina === 'aniversariantes' ? paginaAniversariantes() : paginaRfv();
    casa.replaceChildren(el('div', { class: 'rfv' }, ...partes));
    if (rolagem) { const v = casa.closest('.vista'); if (v) v.scrollTop = rolagem; }
  }

  window.SintoniaTelas.clientesRfv = {
    PAGINAS: ['rfv', 'sem-voltar', 'aniversariantes'],
    desenhar(casa, ui, pagina) {
      estilo();
      s.casa = casa; s.ui = ui; s.pagina = pagina || 'rfv';
      desenhar();
    },
  };

})();
