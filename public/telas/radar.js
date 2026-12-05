/* Radar ("tô no radar") — window.SintoniaTelas.radar.
 * Só entra no radar a conversa que alguém da equipe coloca, dizendo o que vigiar ("se ela falar que recebeu o salário",
 * "se não responder até sexta"), um prazo opcional e o que fazer quando acontecer (me avisar / a IA responde).
 * A IA confere cada mensagem nova da cliente; prazo vencido também dispara (servidor: src/radar).
 * Ganchos usados pelo app.html (bloco "radar:"):
 *   tem(id)            — a conversa está no radar? (filtro Radar)
 *   etiqueta(id)       — pílula da linha da lista: o que está vigiando (ou "Aconteceu: ...")
 *   alertas(conversas) — número vermelho do chip: disparos meus ainda não vistos
 *   faixa(caixa, id)   — faixa na conversa aberta (e marca o disparo como visto)
 * Ação "Colocar no radar": botão de radar no topo da conversa (posto aqui, não no app.html).
 * Texto que vem do servidor entra sempre por textContent. */
window.SintoniaTelas = window.SintoniaTelas || {};
(() => {
  const ui = window.Sintonia && window.Sintonia.ui;
  if (!ui) return;
  const { api, el, toast, estado } = ui;
  const $ = (id) => document.getElementById(id);

  const SVG = {
    radar: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="5" opacity=".5"/><path d="M12 12 18.2 5.8"/><circle cx="12" cy="12" r="1.3" fill="currentColor" stroke="none"/></svg>',
    sino: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 4a5.5 5.5 0 0 1 5.5 5.5v4.2l1.6 2.3a.8.8 0 0 1-.7 1.2H5.6a.8.8 0 0 1-.7-1.2l1.6-2.3V9.5A5.5 5.5 0 0 1 12 4Z"/><path d="M10.2 20.2h3.6"/></svg>',
    ia: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3l1.6 4.6L18 9.2l-4.4 1.6L12 15.4l-1.6-4.6L6 9.2l4.4-1.6L12 3Z"/><path d="M18.5 15.5l.7 1.8 1.8.7-1.8.7-.7 1.8-.7-1.8-1.8-.7 1.8-.7.7-1.8Z"/></svg>',
    relogio: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="8.5"/><path d="M12 7.5V12l3 2"/></svg>',
    seta: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12h14M13 6l6 6-6 6"/></svg>',
    abre: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m7 10 5 5 5-5"/></svg>',
    dinheiro: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="6" width="18" height="12" rx="2.5"/><circle cx="12" cy="12" r="2.6"/><path d="M6.5 9.5v5M17.5 9.5v5"/></svg>',
    etiqueta: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3.5 12.2V4.5a1 1 0 0 1 1-1h7.7l8.3 8.3a1.4 1.4 0 0 1 0 2l-6.7 6.7a1.4 1.4 0 0 1-2 0Z"/><circle cx="8.2" cy="8.2" r="1.4"/></svg>',
    ampulheta: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6.5 3.5h11M6.5 20.5h11M7.5 3.5c0 4.5 4.5 5.5 4.5 8.5s-4.5 4-4.5 8.5M16.5 3.5c0 4.5-4.5 5.5-4.5 8.5s4.5 4 4.5 8.5"/></svg>',
  };

  const CSS = `
  /* Chip Radar: a luz só corre quando há disparo não visto (sem animação em loop à toa). */
  #filtros .chip-radar:not(.rd-alerta)::before, #filtros .chip-radar:not(.rd-alerta) .feixe { animation-play-state: paused; }
  /* Pílula da linha: vigiando (azul) e disparou (laranja, a de antes). */
  .motivo-radar.rd-vigiando { background: #e8f2fc; color: #0d5ea6; max-width: 46%; overflow: hidden; text-overflow: ellipsis; }
  html[data-tema="escuro"] .motivo-radar.rd-vigiando { background: rgba(58,160,255,.14); color: #8cc8ff; }
  .motivo-radar.rd-disparou { max-width: 46%; overflow: hidden; text-overflow: ellipsis; }
  .motivo-radar.rd-novo::before { content: ""; display: inline-block; width: 7px; height: 7px; margin-right: 5px; border-radius: 50%; background: #e8473f; vertical-align: 1px; }

  /* Botão do topo da conversa. */
  #topo-radar.rd-ligado { color: var(--marca-azul, #106ebe); }
  /* dono 01/12: o radar do topo com a cor da marca em degradê (azul → menta), como a logo do Trinks ao lado */
  /* dono 01/12: "coloque mais degradê": o radar vira uma bolinha cheia em degradê azul → menta, com o desenho em branco */
  #topo-radar > svg { box-sizing: border-box; width: 23px; height: 23px; padding: 3.5px; border-radius: 50%; stroke: #fff; stroke-width: 2.3;
    background: linear-gradient(135deg, #106ebe 0%, #2a9fd8 50%, #0fd8a6 100%); box-shadow: 0 2px 8px rgba(16,110,190,.28); }
  #topo-radar > svg [fill="currentColor"] { fill: #fff; }
  #topo-radar > svg circle[opacity] { opacity: .75; }
  html[data-tema="escuro"] #topo-radar.rd-ligado { color: #0ffcbe; }

  /* Faixa na conversa aberta. */
  .rd-faixa { display: flex; align-items: center; gap: 10px; margin: 6px 10px 0; padding: 9px 12px; border-radius: 14px; font-size: 13.5px; line-height: 18px;
    background: #eef6fe; color: #0d2240; box-shadow: inset 0 0 0 1px rgba(16,110,190,.18); position: relative; overflow: hidden; }
  .rd-faixa::after { content: ""; position: absolute; left: 0; right: 0; top: 0; height: 1px; background: linear-gradient(90deg, #0ffcbe, #3aa0ff); opacity: .9; }
  html[data-tema="escuro"] .rd-faixa { background: rgba(58,160,255,.10); color: #e6f1ff; box-shadow: inset 0 0 0 1px rgba(58,160,255,.25); }
  .rd-faixa.disparou { background: #fff4ec; color: #5a2a0c; box-shadow: inset 0 0 0 1px rgba(194,65,12,.25); }
  html[data-tema="escuro"] .rd-faixa.disparou { background: rgba(255,155,115,.10); color: #ffe2d4; box-shadow: inset 0 0 0 1px rgba(255,155,115,.25); }
  .rd-faixa[hidden] { display: none; }
  .rd-faixa > svg { width: 20px; height: 20px; flex: none; color: #106ebe; }
  html[data-tema="escuro"] .rd-faixa > svg { color: #0ffcbe; }
  .rd-faixa.disparou > svg { color: #c2410c; }
  html[data-tema="escuro"] .rd-faixa.disparou > svg { color: #ffb08f; }
  .rd-faixa .rd-txt { flex: 1; min-width: 0; }
  .rd-faixa .rd-txt b { font-weight: 700; }
  .rd-faixa .rd-txt small { display: block; opacity: .75; font-size: 12.5px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .rd-faixa .rd-bt { all: unset; cursor: pointer; flex: none; font-size: 12.5px; font-weight: 700; padding: 6px 11px; border-radius: 999px; background: rgba(16,110,190,.12); color: inherit; }
  .rd-faixa .rd-bt:focus-visible { outline: 2px solid #3aa0ff; outline-offset: 2px; }
  @media (max-width: 760px) { .rd-faixa { margin: 6px 8px 0; } .rd-faixa .rd-bt.rd-so-pc { display: none; } }

  /* Formulário (painel lateral). */
  .rd-form { display: grid; gap: 16px; padding: 16px; }
  .rd-form label, .rd-campo { display: grid; gap: 7px; font-size: 13.5px; color: var(--sub); }
  .rd-form label > b, .rd-campo > b { color: var(--texto); font-size: 15px; font-weight: 700; }
  .rd-form textarea, .rd-form input[type="datetime-local"] { font: inherit; font-size: 16px; color: var(--texto); background: var(--entrada, var(--painel)); border: 1px solid var(--linha); border-radius: 12px; padding: 12px 14px; box-sizing: border-box; width: 100%; }
  .rd-form textarea { resize: vertical; min-height: 76px; }
  html[data-tema="escuro"] .rd-form input[type="datetime-local"] { color-scheme: dark; }
  .rd-chips { display: flex; flex-wrap: wrap; gap: 8px; }
  .rd-chips button { all: unset; cursor: pointer; padding: 7px 12px; border-radius: 999px; font-size: 13.5px; font-weight: 600; background: var(--sel); color: var(--texto); }
  .rd-chips button[aria-pressed="true"] { background: #106ebe; color: #fff; }
  .rd-chips button:focus-visible, .rd-op:focus-visible { outline: 2px solid #3aa0ff; outline-offset: 2px; }
  .rd-ops { display: grid; grid-template-columns: 1fr 1fr; gap: 10px; }
  .rd-op { all: unset; cursor: pointer; box-sizing: border-box; display: grid; gap: 4px; padding: 13px 14px; border-radius: 16px; border: 1px solid var(--linha); background: var(--entrada, var(--painel)); }
  .rd-op svg { width: 22px; height: 22px; color: #106ebe; }
  html[data-tema="escuro"] .rd-op svg { color: #0ffcbe; }
  .rd-op b { font-size: 15px; color: var(--texto); }
  .rd-op small { font-size: 12.5px; color: var(--sub); line-height: 16px; }
  .rd-op[aria-pressed="true"] { border-color: #106ebe; box-shadow: 0 0 0 2px rgba(16,110,190,.35); background: color-mix(in srgb, #106ebe 7%, var(--entrada, var(--painel))); }
  .rd-aviso { font-size: 13px; line-height: 18px; padding: 10px 12px; border-radius: 12px; background: var(--aviso, #fff7e0); color: var(--aviso-txt, #6b4e00); }
  .rd-acoes { display: flex; gap: 10px; flex-wrap: wrap; }
  .rd-acoes .botao { flex: 1; min-height: 46px; display: inline-flex; align-items: center; justify-content: center; font-size: 15px; box-sizing: border-box; }
  .rd-principal { background: linear-gradient(90deg, #106ebe, #3aa0ff) !important; color: #fff !important; }
  .rd-tirar { color: #c4313b !important; }
  html[data-tema="escuro"] .rd-tirar { color: #ff8a8f !important; }
  .rd-hist { display: grid; gap: 0; margin: 0; padding: 0; list-style: none; border-top: 1px solid var(--linha); }
  .rd-hist li { display: grid; gap: 2px; padding: 10px 2px; border-bottom: 1px solid var(--linha); font-size: 14px; color: var(--texto); }
  .rd-hist small { color: var(--sub); font-size: 12px; }
  .rd-tit { margin: 6px 0 -6px; font-size: 12.5px; font-weight: 800; letter-spacing: .06em; text-transform: uppercase; color: var(--sub); }
  .rd-erro { color: #ea0038; font-size: 13.5px; min-height: 0; }

  /* Formulário (modelo 5 escolhido pelo dono em 29/11): radar no topo, campo grande, ideias, e embaixo, perto do dedo,
     os botões de prazo e de ação + o botão de enviar. */
  .rd5 { position: relative; display: flex; flex-direction: column; height: 100%; min-height: 0; }
  .rd5-rolar { flex: 1; min-height: 0; overflow-y: auto; overscroll-behavior: contain; padding: 18px 18px 22px; display: grid; gap: 16px; align-content: start; }
  .rd5-hero { display: grid; justify-items: center; gap: 6px; text-align: center; padding-top: 4px; }
  .rd5-anel { width: 84px; height: 84px; border-radius: 50%; display: grid; place-items: center; position: relative; margin-bottom: 4px; overflow: hidden; box-shadow: inset 0 0 0 1.5px rgba(16,110,190,.25);
    background: radial-gradient(circle, color-mix(in srgb, #106ebe 10%, var(--fundo)) 0 30%, transparent 31%), repeating-radial-gradient(circle, transparent 0 13px, rgba(16,110,190,.16) 14px 15px); }
  /* dono 29/11: o feixe gira enquanto a tela do radar está aberta (só nela; some ao fechar). Ao enviar, gira mais rápido. */
  .rd5-anel::after { content: ""; position: absolute; inset: 0; border-radius: 50%; background: conic-gradient(from 0deg, transparent 0 280deg, rgba(15,252,190,.15) 300deg, rgba(15,252,190,.6) 358deg, rgba(15,252,190,.9) 360deg);
    animation: rd5-varre 2.6s linear infinite; }
  .rd5-anel::before { content: ""; position: absolute; width: 7px; height: 7px; border-radius: 50%; background: #0ffcbe; box-shadow: 0 0 8px #0ffcbe; top: 18px; right: 20px; opacity: 0; animation: rd5-ponto 2.6s linear infinite; }
  .rd5.enviando .rd5-anel::after, .rd5.enviando .rd5-anel::before { animation-duration: .8s; }
  @keyframes rd5-varre { to { transform: rotate(360deg); } }
  @keyframes rd5-ponto { 0%, 8% { opacity: 0; } 12% { opacity: 1; } 45% { opacity: 0; } 100% { opacity: 0; } }
  @media (prefers-reduced-motion: reduce) { .rd5-anel::after, .rd5-anel::before { animation: none; } }
  .rd5-anel svg { width: 32px; height: 32px; color: #106ebe; position: relative; z-index: 1; }
  html[data-tema="escuro"] .rd5-anel svg { color: #0ffcbe; }
  html[data-tema="escuro"] .rd5-anel { background: radial-gradient(circle, rgba(58,160,255,.16) 0 30%, transparent 31%), repeating-radial-gradient(circle, transparent 0 13px, rgba(58,160,255,.2) 14px 15px); }
  .rd5-hero b { font-size: 17px; color: var(--texto); }
  .rd5-hero span { font-size: 13.5px; color: var(--sub); }
  .rd5-campo { font: inherit; font-size: 17px; font-weight: 600; line-height: 24px; color: var(--texto); background: transparent; border: 0; border-bottom: 2px solid #106ebe; border-radius: 0;
    padding: 8px 0; width: 100%; box-sizing: border-box; resize: none; overflow: hidden; min-height: 42px; outline: none; }
  .rd5-campo::placeholder { color: var(--sub); font-weight: 500; opacity: .8; }
  html[data-tema="escuro"] .rd5-campo { border-bottom-color: #3aa0ff; }
  .rd5-tit { margin: 0 0 -8px; font-size: 12px; font-weight: 700; letter-spacing: .06em; text-transform: uppercase; color: var(--sub); }
  .rd5-sug { display: grid; border: 1px solid var(--linha); border-radius: 14px; overflow: hidden; }
  .rd5-sug button { all: unset; cursor: pointer; display: flex; align-items: center; gap: 11px; padding: 12px 14px; font-size: 14.5px; color: var(--texto); border-bottom: 1px solid var(--linha); }
  .rd5-sug button:last-child { border-bottom: 0; }
  .rd5-sug button:hover { background: var(--sel); }
  .rd5-sug button:focus-visible { outline: 2px solid #3aa0ff; outline-offset: -2px; }
  .rd5-sug svg { width: 20px; height: 20px; color: #106ebe; flex: none; }
  html[data-tema="escuro"] .rd5-sug svg { color: #0ffcbe; }
  .rd5 .rd5-instr { display: grid; gap: 6px; font-size: 13.5px; color: var(--sub); }
  .rd5 .rd5-instr b { color: var(--texto); font-size: 14.5px; }
  .rd5 .rd5-instr textarea { font: inherit; font-size: 16px; color: var(--texto); background: var(--entrada, var(--painel)); border: 1px solid var(--linha); border-radius: 12px; padding: 11px 13px; box-sizing: border-box; width: 100%; resize: vertical; min-height: 70px; }
  .rd5-barra { flex: none; display: flex; align-items: center; gap: 8px; padding: 10px 14px calc(12px + env(safe-area-inset-bottom)); border-top: 1px solid var(--linha); background: var(--fundo); }
  .rd5-pilula { all: unset; cursor: pointer; box-sizing: border-box; display: inline-flex; align-items: center; gap: 6px; min-height: 40px; padding: 0 12px; border-radius: 999px; border: 1px solid var(--linha);
    font-size: 13.5px; font-weight: 600; color: var(--texto); white-space: nowrap; flex: none; }
  .rd5-pilula span { flex: none; overflow: hidden; text-overflow: ellipsis; max-width: 132px; }
  @media (max-width: 360px) { .rd5-pilula span { max-width: 96px; } }
  .rd5-pilula svg { width: 18px; height: 18px; flex: none; }
  .rd5-pilula .rd5-v { width: 14px; height: 14px; opacity: .7; }
  .rd5-pilula.ativa { border-color: #106ebe; color: #106ebe; background: color-mix(in srgb, #106ebe 7%, transparent); }
  html[data-tema="escuro"] .rd5-pilula.ativa { border-color: #3aa0ff; color: #8cc8ff; }
  .rd5-pilula[aria-expanded="true"] { box-shadow: 0 0 0 2px rgba(16,110,190,.3); }
  .rd5-pilula:focus-visible, .rd5-enviar:focus-visible { outline: 2px solid #3aa0ff; outline-offset: 2px; }
  .rd5-enviar { all: unset; cursor: pointer; margin-left: auto; flex: none; width: 48px; height: 48px; border-radius: 50%; display: grid; place-items: center; color: #fff;
    background: linear-gradient(135deg, #106ebe, #3aa0ff); box-shadow: 0 6px 16px rgba(16,110,190,.3); }
  .rd5-enviar svg { width: 22px; height: 22px; }
  .rd5-enviar:disabled, .rd5-enviar[aria-disabled="true"] { opacity: .45; box-shadow: none; }
  .rd5-pop { position: absolute; left: 12px; right: 12px; bottom: calc(74px + env(safe-area-inset-bottom)); z-index: 5; background: var(--painel, #fff); border: 1px solid var(--linha); border-radius: 18px;
    box-shadow: 0 14px 40px rgba(13,34,64,.22); padding: 6px; display: grid; gap: 2px; }
  html[data-tema="escuro"] .rd5-pop { box-shadow: 0 14px 40px rgba(0,0,0,.5); }
  .rd5-pop[hidden] { display: none; }
  .rd5-pop > button { all: unset; cursor: pointer; display: flex; align-items: center; gap: 11px; padding: 11px 12px; border-radius: 12px; font-size: 14.5px; color: var(--texto); }
  .rd5-pop > button:hover { background: var(--sel); }
  .rd5-pop > button[aria-checked="true"] { background: color-mix(in srgb, #106ebe 10%, transparent); font-weight: 600; }
  .rd5-pop > button:focus-visible { outline: 2px solid #3aa0ff; outline-offset: -2px; }
  .rd5-pop > button svg { width: 20px; height: 20px; color: #106ebe; flex: none; }
  html[data-tema="escuro"] .rd5-pop > button svg { color: #0ffcbe; }
  .rd5-pop small { display: block; font-size: 12px; color: var(--sub); font-weight: 400; }
  .rd5-pop .rd5-ok { margin-left: auto; color: #106ebe; font-weight: 700; }
  .rd5-data { display: grid; gap: 6px; padding: 6px 8px 8px; font-size: 13px; color: var(--sub); }
  .rd5-data input { display: block; min-width: 0; max-width: 100%; width: 100%; box-sizing: border-box; -webkit-appearance: none; appearance: none; font: inherit; font-size: 16px; color: var(--texto);
    background: var(--entrada, var(--painel)); border: 1px solid var(--linha); border-radius: 12px; padding: 10px 12px; min-height: 44px; text-align: left; }
  html[data-tema="escuro"] .rd5-data input { color-scheme: dark; }
  .rd5-tirar { all: unset; cursor: pointer; justify-self: center; font-size: 14px; font-weight: 600; color: #c4313b; padding: 6px 10px; border-radius: 10px; }
  html[data-tema="escuro"] .rd5-tirar { color: #ff8a8f; }
  `;
  document.head.append(el('style', { text: CSS }));

  // ------------------------------------------------------------ dados
  const R = { itens: new Map(), iaLigada: true, assinatura: '' };
  async function carregar() {
    let d; try { d = await api('/api/radar'); } catch { return; }
    R.iaLigada = d.iaLigada !== false;
    const ass = JSON.stringify(d.itens);
    if (ass === R.assinatura) return;
    R.assinatura = ass;
    R.itens = new Map(d.itens.map((x) => [x.conversaId, x]));
    dispatchEvent(new Event('sintonia:radar'));
    marcarBotao();
  }
  const poe = (x) => { if (x) R.itens.set(x.conversaId, x); R.assinatura = ''; dispatchEvent(new Event('sintonia:radar')); marcarBotao(); };
  const tira = (id) => { R.itens.delete(id); R.assinatura = ''; dispatchEvent(new Event('sintonia:radar')); marcarBotao(); };
  carregar();
  setInterval(() => { if (!document.hidden) carregar(); }, 20000);
  addEventListener('visibilitychange', () => { if (!document.hidden) carregar(); });
  // Notificação nova (sino): pode ser um disparo do radar.
  addEventListener('sintonia:notificacoes', () => carregar());

  const naoVisto = (x) => x.estado === 'disparou' && !x.visto && x.meu;
  const DIAS = ['dom', 'seg', 'ter', 'qua', 'qui', 'sex', 'sáb'];
  const dataCurta = (d) => { const x = new Date(d); return `${DIAS[x.getDay()]}, ${x.toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' })} ${x.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}`; };
  const quando = (d) => new Date(d).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });

  function tem(id) { return R.itens.has(id); }
  function etiqueta(id) {
    const x = R.itens.get(id); if (!x) return null;
    const disparou = x.estado === 'disparou';
    const txt = disparou ? (x.motivo || 'Aconteceu') : x.vigiar;
    return el('em', { class: 'motivo-radar ' + (disparou ? 'rd-disparou' : 'rd-vigiando') + (naoVisto(x) ? ' rd-novo' : ''), title: (disparou ? 'Aconteceu: ' : 'Vigiando: ') + txt, text: txt });
  }
  function alertas(conversas) {
    const ids = conversas ? new Set(conversas.map((c) => c.id)) : null;
    let n = 0; for (const x of R.itens.values()) if (naoVisto(x) && (!ids || ids.has(x.conversaId))) n++;
    document.querySelector('#filtros .chip-radar')?.classList.toggle('rd-alerta', n > 0);
    return n;
  }

  // ------------------------------------------------------------ faixa na conversa
  async function marcarVisto(id) {
    const x = R.itens.get(id); if (!x || !naoVisto(x)) return;
    x.visto = true; poe(x);
    try { await ui.post(`/api/radar/conversa/${id}/visto`, {}); } catch {}
  }
  function faixa(caixa, id) {
    caixa = caixa || $('rd-selo'); if (!caixa) return;
    const x = R.itens.get(id);
    const bt = $('topo-radar');
    if (bt && id === estado.aberta) { bt.classList.toggle('rd-ligado', !!x); bt.setAttribute('aria-label', x ? 'Mudar o radar desta conversa' : 'Colocar no radar'); }
    caixa.replaceChildren(); caixa.hidden = !x;
    if (!x) return;
    const disparou = x.estado === 'disparou';
    caixa.className = 'rd-faixa' + (disparou ? ' disparou' : '');
    caixa.insertAdjacentHTML('afterbegin', SVG.radar);
    const sub = [];
    if (x.prazo && !disparou) sub.push(`até ${dataCurta(x.prazo)}`);
    sub.push(x.acao === 'ia' ? 'a IA responde' : 'avisa ' + (x.meu ? 'você' : (x.donoNome || 'a equipe')));
    if (!x.meu && x.donoNome) sub.push(`de ${x.donoNome}`);
    if (disparou && x.resposta === 'pendente') sub.push('IA respondendo…');
    caixa.append(
      el('div', { class: 'rd-txt' }, el('b', { text: disparou ? 'Aconteceu: ' : 'No radar: ' }), document.createTextNode(disparou ? (x.motivo || x.vigiar) : x.vigiar), el('small', { text: (disparou ? `Vigiava: ${x.vigiar} · ` : '') + sub.join(' · ') })),
      ...(disparou ? [el('button', { class: 'rd-bt rd-so-pc', type: 'button', text: 'Vigiar de novo', onclick: () => deNovo(id) })] : []),
      el('button', { class: 'rd-bt', type: 'button', text: disparou ? 'Ver' : 'Mudar', onclick: () => abrirForm(id) }));
    if (disparou && naoVisto(x)) marcarVisto(id);
  }
  async function deNovo(id) {
    try { const d = await ui.post(`/api/radar/conversa/${id}/de-novo`, {}); poe(d.item); faixa(null, id); toast('Vigiando de novo.'); } catch (e) { toast(e.message || 'Não deu agora.'); }
  }

  // Botão de radar no topo da conversa + a faixa logo abaixo do topo (criados aqui para mexer pouco no app.html).
  function montarTopo() {
    const pilula = document.querySelector('#chat-aberto .pilula-topo');
    if (pilula && !$('topo-radar')) {
      const b = el('button', { class: 'icone', id: 'topo-radar', type: 'button', title: 'Radar: vigiar esta conversa', 'aria-label': 'Colocar no radar', html: SVG.radar.replace('aria-hidden="true">', 'aria-hidden="true"><defs><linearGradient id="rd-grad" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#106ebe"/><stop offset="1" stop-color="#0fd8a6"/></linearGradient></defs>'), onclick: () => estado.aberta && abrirForm(estado.aberta) });
      pilula.prepend(b);
    }
    if (!$('rd-selo')) { const fu = $('fu-selo'); const f = el('div', { class: 'rd-faixa', id: 'rd-selo', hidden: '' }); if (fu) fu.after(f); }
  }
  function marcarBotao() { if (estado.aberta) faixa(null, estado.aberta); }
  montarTopo();

  // ------------------------------------------------------------ formulário
  function proxima(diaSemana, hora = 18) { const d = new Date(); d.setHours(hora, 0, 0, 0); let add = (diaSemana - d.getDay() + 7) % 7; if (add === 0 && d <= new Date()) add = 7; d.setDate(d.getDate() + add); return d; }
  const PRAZOS = [
    ['Sem prazo', () => null],
    ['Amanhã', () => { const d = new Date(); d.setDate(d.getDate() + 1); d.setHours(18, 0, 0, 0); return d; }],
    ['Sexta', () => proxima(5)],
    ['Em 1 semana', () => { const d = new Date(); d.setDate(d.getDate() + 7); d.setHours(18, 0, 0, 0); return d; }],
  ];
  const paraInput = (d) => { if (!d) return ''; const x = new Date(d); const p = (n) => String(n).padStart(2, '0'); return `${x.getFullYear()}-${p(x.getMonth() + 1)}-${p(x.getDate())}T${p(x.getHours())}:${p(x.getMinutes())}`; };

  async function abrirForm(id) {
    const c = estado.conversas.find((x) => x.id === id) || estado.detalhe?.conversa;
    let d; try { d = await api(`/api/radar/conversa/${id}`); } catch (e) { toast(e.message || 'Não deu para abrir o radar.'); return; }
    R.iaLigada = d.iaLigada !== false;
    const atual = d.item;
    const P = window.SintoniaPainel;
    if (!P) return;
    P.abrir({ id: 'radar', semMargem: true, titulo: atual ? 'Radar desta conversa' : 'Colocar no radar', montar: (corpo) => desenharForm(corpo, id, c, atual, d.historico) });
  }

  const IDEIAS = [['dinheiro', 'Se ela falar que recebeu o salário'], ['etiqueta', 'Quando pedir desconto'], ['ampulheta', 'Se não responder até sexta']];
  const rotuloPrazo = (v) => { if (!v) return 'Sem prazo'; const x = new Date(v); if (isNaN(x)) return 'Sem prazo'; return 'Até ' + dataCurta(x); };

  function desenharForm(corpo, id, c, atual, historico) {
    const f = { prazo: atual?.prazo ? paraInput(atual.prazo) : '', acao: atual?.acao || 'avisar' };
    const nome = c ? ui.nomeDe(c) : 'esta cliente';
    const raiz = el('form', { class: 'rd5', novalidate: '' });
    const rolar = el('div', { class: 'rd5-rolar' });

    const anel = el('div', { class: 'rd5-anel', html: SVG.radar });
    rolar.append(el('div', { class: 'rd5-hero' }, anel, el('b', { text: atual ? `Vigiando a conversa com ${nome}` : `O que vigiar na ${nome}?` }), el('span', { text: 'A IA lê cada mensagem nova dela e age quando acontecer.' })));

    const vigiar = el('textarea', { class: 'rd5-campo', maxlength: '300', rows: '1', placeholder: 'Ex.: se ela falar que recebeu o salário', 'aria-label': 'O que vigiar' });
    vigiar.value = atual?.vigiar || '';
    const crescer = () => { vigiar.style.height = 'auto'; vigiar.style.height = vigiar.scrollHeight + 'px'; };
    vigiar.addEventListener('input', () => { crescer(); erroTxt.textContent = ''; pronto(); });
    vigiar.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing && matchMedia('(hover: hover)').matches) { e.preventDefault(); raiz.requestSubmit(); } });
    rolar.append(vigiar);

    const instr = el('textarea', { maxlength: '600', rows: '2', placeholder: 'Ex.: ofereça o horário de sábado e lembre do Pix com desconto', 'aria-label': 'O que a IA deve fazer' });
    instr.value = atual?.instrucao || '';
    const caixaInstr = el('label', { class: 'rd5-instr' }, el('b', { text: 'O que a IA deve fazer (opcional)' }), instr);
    const avisoIa = el('div', { class: 'rd-aviso', text: 'A IA está desligada ou sem chave agora: quando acontecer, só avisamos você.' });
    const erroTxt = el('div', { class: 'rd-erro', role: 'alert' });
    rolar.append(caixaInstr, avisoIa, erroTxt);

    rolar.append(el('p', { class: 'rd5-tit', text: 'Ideias' }), el('div', { class: 'rd5-sug' }, ...IDEIAS.map(([ic, t]) => el('button', { type: 'button', html: SVG[ic], onclick: () => { vigiar.value = t; crescer(); pronto(); vigiar.focus(); } }, el('span', { text: t })))));

    if (historico?.length) {
      rolar.append(el('p', { class: 'rd-tit', text: 'Histórico' }), el('ul', { class: 'rd-hist' }, ...historico.map((h) => el('li', {}, el('span', { text: h.texto }), el('small', { text: quando(h.em) + (h.por ? ` · ${h.por}` : '') })))));
    }
    if (atual) rolar.append(el('button', { type: 'button', class: 'rd5-tirar', text: 'Tirar do radar', onclick: async () => {
      try { await ui.api(`/api/radar/conversa/${id}`, { method: 'DELETE' }); tira(id); window.SintoniaPainel.fechar(); toast('Saiu do radar.'); } catch (e) { toast(e.message || 'Não deu agora.'); }
    } }));

    // ---- barra de baixo: prazo, ação e enviar
    const btPrazo = el('button', { type: 'button', class: 'rd5-pilula', 'aria-haspopup': 'true', 'aria-expanded': 'false' });
    const btAcao = el('button', { type: 'button', class: 'rd5-pilula', 'aria-haspopup': 'true', 'aria-expanded': 'false' });
    const enviar = el('button', { type: 'submit', class: 'rd5-enviar', html: SVG.seta, 'aria-label': atual ? 'Salvar o radar' : 'Colocar no radar', title: atual ? 'Salvar' : 'Colocar no radar' });
    const barra = el('div', { class: 'rd5-barra' }, btPrazo, btAcao, enviar);

    const popPrazo = el('div', { class: 'rd5-pop', role: 'menu', 'aria-label': 'Prazo', hidden: '' });
    const popAcao = el('div', { class: 'rd5-pop', role: 'menu', 'aria-label': 'Quando acontecer', hidden: '' });
    const dataLivre = el('input', { type: 'datetime-local', 'aria-label': 'Escolher data e hora' });
    dataLivre.addEventListener('change', () => { if (dataLivre.value) { f.prazo = dataLivre.value; marcar(); } });
    const caixaData = el('label', { class: 'rd5-data', hidden: '' }, el('span', { text: 'Escolha a data e a hora' }), dataLivre);
    const opPrazo = (t, fn) => el('button', { type: 'button', role: 'menuitemradio', html: SVG.relogio, onclick: () => { f.prazo = paraInput(fn()); marcar(); fecharPop(); } }, el('span', { text: t }));
    PRAZOS.forEach(([t, fn]) => popPrazo.append(opPrazo(t, fn)));
    popPrazo.append(el('button', { type: 'button', role: 'menuitemradio', 'data-livre': '1', html: SVG.relogio, onclick: (e) => { popPrazo.querySelectorAll('button').forEach((b) => b.setAttribute('aria-checked', String(b === e.currentTarget))); caixaData.hidden = false; dataLivre.value = f.prazo || paraInput(PRAZOS[1][1]()); dataLivre.min = paraInput(new Date()); dataLivre.focus(); try { dataLivre.showPicker?.(); } catch {} } }, el('span', { text: 'Escolher data e hora…' })), caixaData);
    const opAcao = (v, ic, t, sub) => el('button', { type: 'button', role: 'menuitemradio', 'data-v': v, html: ic, onclick: () => { f.acao = v; marcar(); fecharPop(); if (v === 'ia') setTimeout(() => instr.focus(), 50); } }, el('span', {}, document.createTextNode(t), el('small', { text: sub })));
    popAcao.append(opAcao('avisar', SVG.sino, 'Me avisar', 'Aviso no sino e no celular.'), opAcao('ia', SVG.ia, 'A IA responde', `Ela responde a ${nome} e te avisa.`));

    let aberto = null;
    function fecharPop() { [popPrazo, popAcao].forEach((p) => { p.hidden = true; }); [btPrazo, btAcao].forEach((b) => b.setAttribute('aria-expanded', 'false')); aberto = null; }
    function abrirPop(pop, bt) {
      if (aberto === pop) { fecharPop(); return; }
      fecharPop(); pop.hidden = false; bt.setAttribute('aria-expanded', 'true'); aberto = pop;
      caixaData.hidden = !(pop === popPrazo && f.prazo && !PRAZOS.some(([, fn]) => paraInput(fn()) === f.prazo));
      if (!caixaData.hidden) dataLivre.value = f.prazo;
      (pop.querySelector('[aria-checked="true"]') || pop.querySelector('button'))?.focus({ preventScroll: true });
    }
    btPrazo.addEventListener('click', () => abrirPop(popPrazo, btPrazo));
    btAcao.addEventListener('click', () => abrirPop(popAcao, btAcao));
    // tocar fora fecha (pedido do dono: menus fecham ao tocar fora); Esc fecha o menu antes de fechar o painel
    raiz.addEventListener('pointerdown', (e) => { if (aberto && !aberto.contains(e.target) && !barra.contains(e.target)) fecharPop(); });
    raiz.addEventListener('keydown', (e) => { if (e.key === 'Escape' && aberto) { e.preventDefault(); e.stopPropagation(); const b = aberto === popPrazo ? btPrazo : btAcao; fecharPop(); b.focus(); } });

    function marcar() {
      btPrazo.innerHTML = SVG.relogio; btPrazo.append(el('span', { text: rotuloPrazo(f.prazo) }));
      btPrazo.classList.toggle('ativa', !!f.prazo);
      btAcao.innerHTML = f.acao === 'ia' ? SVG.ia : SVG.sino; btAcao.append(el('span', { text: f.acao === 'ia' ? 'A IA responde' : 'Me avisar' })); btAcao.insertAdjacentHTML('beforeend', SVG.abre.replace('<svg', '<svg class="rd5-v"'));
      btAcao.classList.add('ativa');
      const livre = f.prazo && !PRAZOS.some(([, fn]) => paraInput(fn()) === f.prazo);
      popPrazo.querySelectorAll('button').forEach((b, i) => {
        const on = b.dataset.livre ? !!livre : (i === 0 ? !f.prazo : !livre && !!f.prazo && paraInput(PRAZOS[i][1]()) === f.prazo);
        b.setAttribute('aria-checked', String(on));
      });
      popAcao.querySelectorAll('button').forEach((b) => b.setAttribute('aria-checked', String(b.dataset.v === f.acao)));
      caixaInstr.hidden = f.acao !== 'ia'; avisoIa.hidden = f.acao !== 'ia' || R.iaLigada;
    }
    function pronto() { enviar.setAttribute('aria-disabled', String(vigiar.value.trim().length < 3)); }

    raiz.addEventListener('submit', async (e) => {
      e.preventDefault(); erroTxt.textContent = ''; fecharPop();
      const corpoReq = { vigiar: vigiar.value.trim(), acao: f.acao, prazo: f.prazo ? new Date(f.prazo).toISOString() : null, instrucao: f.acao === 'ia' ? instr.value.trim() || null : null };
      if (corpoReq.vigiar.length < 3) { erroTxt.textContent = 'Diga o que vigiar.'; vigiar.focus(); return; }
      if (corpoReq.prazo && new Date(corpoReq.prazo) <= new Date()) { erroTxt.textContent = 'O prazo precisa ser no futuro.'; abrirPop(popPrazo, btPrazo); return; }
      enviar.disabled = true; raiz.classList.add('enviando');
      try {
        const r = await ui.api(`/api/radar/conversa/${id}`, { method: 'PUT', body: JSON.stringify(corpoReq), headers: { 'content-type': 'application/json' } });
        poe(r.item); window.SintoniaPainel.fechar();
        toast(atual ? 'Radar atualizado.' : 'No radar. A IA vai ficar de olho.');
      } catch (x) { erroTxt.textContent = x.message || 'Não deu para salvar.'; }
      enviar.disabled = false; raiz.classList.remove('enviando');
    });

    raiz.append(rolar, popPrazo, popAcao, barra);
    corpo.append(raiz);
    marcar(); pronto();
    requestAnimationFrame(crescer);
    if (!atual) setTimeout(() => vigiar.focus(), 250);
  }

  window.SintoniaTelas.radar = { tem, etiqueta, alertas, faixa, abrirForm, carregar };
})();
