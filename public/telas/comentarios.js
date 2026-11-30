/* comentarios (dono 29/11, teste): aba "Comentários" ao lado de Conversas, Grupos e Equipe.
 * Comentários do Instagram e da Página do Facebook: por comentário (mais recentes) ou por post, filtro por rede,
 * "sem resposta", "não lidos" e busca. Em cada um: responder em público, no privado (vira conversa em Conversas),
 * ocultar/mostrar, curtir (Facebook), marcar como lido e a sugestão da Serena. comentarios-ia: a gestão escolhe
 * "Só sugerir" ou "Responder sozinha" (com regras) na configuração; o cartão mostra o que a IA fez.
 * Registra window.SintoniaTelas.comentarios = { desenhar(caixa, ui), configurar(), ligada() }. Servidor: src/comentarios.
 * Desligada até a gestão ligar (Mais › Atendimento › Comentários das redes). Texto do servidor entra sempre por textContent. */
window.SintoniaTelas = window.SintoniaTelas || {};
(() => {
  const CSS = `
  #comentarios.painel { padding: 0; gap: 0; display: flex; flex-direction: column; overflow: hidden; background: var(--fundo); }
  .cm { flex: 1; min-height: 0; display: flex; flex-direction: column; }
  .cm .lista-topo { max-width: 880px; width: 100%; margin: 0 auto; box-sizing: border-box; }
  .cm .titulo-linha { display: flex; align-items: center; gap: 8px; }
  .cm .titulo-linha h1 { flex: 1; min-width: 0; }
  .cm-bt-ic { all: unset; cursor: pointer; width: 38px; height: 38px; border-radius: 50%; display: grid; place-items: center; color: var(--texto); background: var(--painel); flex: none; }
  .cm-bt-ic svg { width: 19px; height: 19px; }
  .cm-bt-ic:disabled { opacity: .5; cursor: default; }
  .cm-bt-ic:focus-visible, .cm-chip:focus-visible, .cm-acao:focus-visible, .cm-bt:focus-visible { outline: 2px solid var(--marca-menta, #0ffcbe); outline-offset: 1px; }
  .cm-filtros { display: flex; flex-wrap: wrap; gap: 6px; align-items: center; max-width: 880px; width: 100%; margin: 0 auto; padding: 0 16px 8px; box-sizing: border-box; }
  .cm-chip { all: unset; cursor: pointer; height: 30px; padding: 0 12px; border-radius: 999px; display: inline-flex; align-items: center; gap: 6px; font-size: 13px; font-weight: 600;
    color: var(--sub); background: color-mix(in srgb, var(--texto) 6%, transparent); box-sizing: border-box; }
  .cm-chip[aria-pressed="true"] { color: #fff; background: linear-gradient(90deg, #106ebe, #3aa0ff); }
  .cm-chip .ra-ic, .cm-logo .ra-ic { width: 16px; height: 16px; display: inline-flex; }
  .cm-chip .ra-ic svg, .cm-logo .ra-ic svg { width: 100%; height: 100%; }
  .cm-chip i { font-style: normal; min-width: 18px; height: 18px; padding: 0 5px; border-radius: 999px; display: inline-grid; place-items: center; font-size: 11px; font-weight: 700; background: var(--badge, #0ffcbe); color: var(--badge-txt, #0d2240); box-sizing: border-box; }
  .cm-espaco { flex: 1; }
  .cm-modo { display: inline-flex; padding: 3px; gap: 2px; border-radius: 999px; background: color-mix(in srgb, var(--texto) 6%, transparent); }
  .cm-modo button { all: unset; cursor: pointer; height: 26px; padding: 0 12px; border-radius: 999px; font-size: 13px; font-weight: 600; color: var(--sub); }
  .cm-modo button[aria-pressed="true"] { background: var(--fundo); color: var(--texto); box-shadow: 0 1px 3px rgba(0,0,0,.12), inset 0 0 0 1px var(--linha); }
  html[data-tema="escuro"] .cm-modo button[aria-pressed="true"] { background: color-mix(in srgb, var(--texto) 14%, transparent); box-shadow: none; }
  .cm-corpo { flex: 1; min-height: 0; overflow-y: auto; -webkit-overflow-scrolling: touch; }
  .cm-lista { max-width: 880px; margin: 0 auto; padding: 4px 16px 24px; display: grid; gap: 10px; box-sizing: border-box; }
  .cm-aviso { padding: 10px 14px; border-radius: 14px; font-size: 13.5px; line-height: 1.4; background: color-mix(in srgb, #106ebe 10%, transparent); color: var(--texto); }
  .cm-vazio { padding: 48px 20px; text-align: center; color: var(--sub); font-size: 14px; line-height: 20px; display: grid; gap: 10px; justify-items: center; }
  .cm-vazio b { color: var(--texto); font-size: 16px; }
  .cm-vazio svg { width: 54px; height: 54px; opacity: .6; }
  .cm-card { position: relative; border-radius: 16px; background: var(--painel); padding: 12px 14px 10px; display: grid; gap: 8px; box-shadow: inset 0 0 0 1px var(--linha); }
  .cm-card.nao-lido::before { content: ''; position: absolute; left: 0; top: 14px; bottom: 14px; width: 3px; border-radius: 0 3px 3px 0; background: linear-gradient(180deg, #0ffcbe, #3aa0ff); }
  .cm-cab { display: flex; gap: 10px; align-items: center; min-width: 0; }
  .cm-av { width: 36px; height: 36px; border-radius: 50%; flex: none; display: grid; place-items: center; font-weight: 700; font-size: 15px; color: #fff; position: relative; }
  .cm-av .cm-logo { position: absolute; right: -3px; bottom: -3px; width: 16px; height: 16px; border-radius: 50%; background: var(--painel); display: grid; place-items: center; box-shadow: 0 0 0 2px var(--painel); }
  .cm-av .cm-logo .ra-ic { width: 14px; height: 14px; }
  .cm-quem { flex: 1; min-width: 0; display: grid; }
  .cm-quem b { font-size: 14.5px; font-weight: 600; color: var(--texto); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .cm-quem small { font-size: 12.5px; color: var(--sub); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .cm-selo { flex: none; height: 22px; padding: 0 8px; border-radius: 999px; font-size: 11.5px; font-weight: 700; display: inline-flex; align-items: center; color: var(--sub); background: color-mix(in srgb, var(--texto) 7%, transparent); }
  .cm-selo.anuncio { color: #0b5cad; background: color-mix(in srgb, #106ebe 14%, transparent); }
  html[data-tema="escuro"] .cm-selo.anuncio { color: #8cc6ff; }
  .cm-selo.ok { color: #0a7d68; background: color-mix(in srgb, #0ffcbe 22%, transparent); }
  html[data-tema="escuro"] .cm-selo.ok { color: #0ffcbe; }
  .cm-texto { font-size: 15px; line-height: 21px; color: var(--texto); white-space: pre-wrap; overflow-wrap: anywhere; }
  .cm-card.oculto .cm-texto { opacity: .55; }
  .cm-ref { font-size: 12.5px; color: var(--sub); }
  .cm-post { all: unset; cursor: pointer; display: flex; gap: 8px; align-items: center; padding: 6px; border-radius: 10px; background: color-mix(in srgb, var(--texto) 4%, transparent); min-width: 0; box-sizing: border-box; }
  .cm-mini { width: 36px; height: 36px; border-radius: 8px; object-fit: cover; flex: none; background: color-mix(in srgb, var(--texto) 8%, transparent); display: grid; place-items: center; color: var(--sub); overflow: hidden; }
  .cm-mini svg { width: 18px; height: 18px; }
  .cm-mini img { width: 100%; height: 100%; object-fit: cover; }
  .cm-post .cm-pt { flex: 1; min-width: 0; font-size: 12.5px; color: var(--sub); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .cm-respostas { display: grid; gap: 6px; padding-left: 14px; border-left: 2px solid var(--linha); }
  .cm-resp { font-size: 13.5px; line-height: 19px; color: var(--texto); overflow-wrap: anywhere; }
  .cm-resp b { font-weight: 600; color: var(--sub); margin-right: 6px; }
  .cm-status { font-size: 12.5px; color: var(--sub); display: flex; gap: 8px; align-items: center; flex-wrap: wrap; }
  .cm-status a, .cm-link { all: unset; cursor: pointer; color: #106ebe; font-weight: 600; }
  html[data-tema="escuro"] .cm-status a, html[data-tema="escuro"] .cm-link { color: #6db8ff; }
  .cm-acoes { display: flex; gap: 2px; flex-wrap: wrap; margin: 0 -6px; }
  .cm-acao { all: unset; cursor: pointer; height: 32px; padding: 0 9px; border-radius: 999px; display: inline-flex; align-items: center; gap: 6px; font-size: 13px; font-weight: 600; color: var(--sub); }
  .cm-acao:hover { background: var(--hover); color: var(--texto); }
  .cm-acao svg { width: 17px; height: 17px; }
  .cm-acao:disabled { opacity: .45; cursor: default; background: none; }
  .cm-acao.ligado { color: #106ebe; }
  .cm-compor { display: grid; gap: 8px; }
  .cm-compor[hidden] { display: none; }
  .cm-compor textarea { width: 100%; box-sizing: border-box; min-height: 72px; resize: vertical; border-radius: 12px; border: 1px solid var(--linha); background: var(--fundo); color: var(--texto); font: inherit; font-size: 15px; padding: 10px 12px; }
  .cm-compor textarea:focus { outline: 2px solid color-mix(in srgb, #3aa0ff 60%, transparent); border-color: transparent; }
  .cm-compor-linha { display: flex; gap: 8px; align-items: center; flex-wrap: wrap; }
  .cm-compor-linha small { flex: 1; min-width: 140px; font-size: 12px; color: var(--sub); line-height: 16px; }
  .cm-bt { all: unset; cursor: pointer; height: 34px; padding: 0 14px; border-radius: 999px; font-size: 13.5px; font-weight: 700; display: inline-flex; align-items: center; gap: 6px; box-sizing: border-box; }
  .cm-bt.prim { color: #fff; background: linear-gradient(90deg, #106ebe, #3aa0ff); }
  .cm-bt.sec { color: var(--texto); background: color-mix(in srgb, var(--texto) 7%, transparent); }
  .cm-bt.serena { color: #0b5cad; background: color-mix(in srgb, #0ffcbe 22%, transparent); }
  html[data-tema="escuro"] .cm-bt.serena { color: #0ffcbe; }
  .cm-bt svg { width: 16px; height: 16px; }
  .cm-bt:disabled { opacity: .5; cursor: default; }
  .cm-postlinha { all: unset; cursor: pointer; display: flex; gap: 12px; align-items: center; padding: 10px 12px; border-radius: 16px; background: var(--painel); box-shadow: inset 0 0 0 1px var(--linha); box-sizing: border-box; }
  .cm-postlinha .cm-mini { width: 56px; height: 56px; border-radius: 10px; position: relative; }
  .cm-postlinha .cm-pl-corpo { flex: 1; min-width: 0; display: grid; gap: 3px; }
  .cm-postlinha .cm-pl-corpo b { font-size: 14px; font-weight: 600; color: var(--texto); display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; line-height: 19px; }
  .cm-postlinha .cm-pl-corpo small { font-size: 12.5px; color: var(--sub); display: flex; gap: 6px; align-items: center; }
  .cm-postlinha i { font-style: normal; min-width: 22px; height: 22px; padding: 0 6px; border-radius: 999px; display: inline-grid; place-items: center; font-size: 12px; font-weight: 700; background: var(--badge, #0ffcbe); color: var(--badge-txt, #0d2240); box-sizing: border-box; }
  .cm-postlinha i:empty { display: none; }
  .cm-postcab { display: flex; gap: 10px; align-items: center; padding: 10px 12px; border-radius: 16px; background: color-mix(in srgb, #106ebe 8%, transparent); }
  .cm-postcab .cm-mini { width: 48px; height: 48px; }
  .cm-postcab .cm-pt { flex: 1; min-width: 0; font-size: 13.5px; line-height: 18px; color: var(--texto); overflow-wrap: anywhere; }
  /* janela de configuração */
  .cm-fundo { position: fixed; inset: 0; z-index: 80; background: rgba(5, 15, 30, .45); display: grid; place-items: center; padding: 16px; }
  .cm-janela { width: min(520px, 100%); max-height: calc(100dvh - 32px); overflow: auto; border-radius: 20px; background: var(--fundo); color: var(--texto); padding: 18px 18px 14px; display: grid; gap: 12px; box-shadow: 0 20px 60px rgba(0,0,0,.3); box-sizing: border-box; position: relative; }
  .cm-janela::before { content: ''; position: absolute; left: 20px; right: 20px; top: 0; height: 1px; background: linear-gradient(90deg, #0ffcbe, #3aa0ff); }
  .cm-janela h2 { margin: 0; font-size: 18px; }
  .cm-janela p { margin: 0; font-size: 13.5px; line-height: 19px; color: var(--sub); }
  .cm-opcao { display: flex; gap: 12px; align-items: center; padding: 10px 12px; border-radius: 14px; background: var(--painel); cursor: pointer; }
  .cm-opcao .cm-op-t { flex: 1; min-width: 0; display: grid; gap: 2px; font-size: 14.5px; font-weight: 600; }
  .cm-opcao .cm-logo .ra-ic { width: 22px; height: 22px; display: inline-flex; }
  .cm-opcao .cm-op-t small { font-size: 12.5px; font-weight: 400; color: var(--sub); line-height: 16px; }
  .cm-opcao input { width: 20px; height: 20px; accent-color: #106ebe; flex: none; }
  .cm-opcao.desligada { opacity: .6; cursor: default; }
  .cm-janela details { font-size: 13.5px; line-height: 20px; background: var(--painel); border-radius: 14px; padding: 10px 12px; }
  .cm-janela details summary { cursor: pointer; font-weight: 600; }
  .cm-janela details ol { margin: 8px 0 0; padding-left: 20px; color: var(--sub); }
  .cm-janela details code { font-size: 12px; background: color-mix(in srgb, var(--texto) 8%, transparent); padding: 1px 5px; border-radius: 6px; overflow-wrap: anywhere; }
  .cm-janela .cm-rodape { display: flex; justify-content: flex-end; gap: 8px; }
  /* comentarios-ia: IA responde comentários (modo e regras) */
  .cm-ia { display: grid; gap: 8px; padding: 10px 12px; border-radius: 14px; background: var(--painel); }
  .cm-ia-cab { display: flex; gap: 10px; align-items: center; flex-wrap: wrap; }
  .cm-ia-cab .cm-op-t { flex: 1; min-width: 180px; display: grid; gap: 2px; font-size: 14.5px; font-weight: 600; }
  .cm-ia-cab .cm-op-t small { font-size: 12.5px; font-weight: 400; color: var(--sub); line-height: 16px; }
  .cm-ia .cm-modo button[aria-pressed="true"] { background: var(--fundo); }
  .cm-ia-regras { display: grid; gap: 6px; }
  .cm-ia-regras[hidden] { display: none; }
  .cm-ia-linha[hidden], .cm-ia-dias[hidden] { display: none; }
  .cm-ia-regras .cm-opcao { background: var(--fundo); padding: 8px 10px; }
  html[data-tema="escuro"] .cm-ia-regras .cm-opcao { background: color-mix(in srgb, var(--texto) 5%, transparent); }
  .cm-ia-grupo { display: grid; gap: 8px; padding: 8px 10px; border-radius: 14px; background: var(--fundo); font-size: 13.5px; }
  html[data-tema="escuro"] .cm-ia-grupo { background: color-mix(in srgb, var(--texto) 5%, transparent); }
  .cm-ia-grupo > b { font-size: 14px; font-weight: 600; }
  .cm-ia-grupo input[type="checkbox"] { width: 20px; height: 20px; accent-color: #106ebe; flex: none; margin: 0; }
  .cm-ia-grupo small { font-size: 12.5px; color: var(--sub); line-height: 16px; }
  .cm-ia-linha { display: flex; gap: 8px; align-items: center; flex-wrap: wrap; color: var(--sub); }
  .cm-ia-linha span { color: var(--texto); }
  .cm-ia-linha .cm-ia-rot { flex: 1 1 120px; min-width: 0; line-height: 18px; }
  .cm-ia-linha { flex-wrap: nowrap; }
  .cm-ia-grupo > .cm-ia-linha:has(input[type="time"]) { flex-wrap: wrap; }
  .cm-ia-linha label { display: inline-flex; gap: 6px; align-items: center; }
  .cm-ia input[type="number"], .cm-ia input[type="time"] { height: 32px; border-radius: 10px; border: 1px solid var(--linha); background: var(--painel); color: var(--texto); font: inherit; font-size: 14px; padding: 0 8px; box-sizing: border-box; }
  .cm-ia input[type="number"] { width: 64px; }
  .cm-ia input:focus, .cm-ia textarea:focus { outline: 2px solid color-mix(in srgb, #3aa0ff 60%, transparent); border-color: transparent; }
  .cm-ia textarea { width: 100%; box-sizing: border-box; min-height: 56px; resize: vertical; border-radius: 10px; border: 1px solid var(--linha); background: var(--painel); color: var(--texto); font: inherit; font-size: 14px; padding: 8px 10px; }
  .cm-ia-dias { display: flex; gap: 4px; flex-wrap: wrap; }
  .cm-ia-dias .cm-chip { height: 28px; min-width: 40px; justify-content: center; padding: 0 8px; }
  .cm-ia-aviso { font-size: 12.5px; line-height: 16px; padding: 8px 10px; border-radius: 10px; background: color-mix(in srgb, #106ebe 10%, transparent); color: var(--texto); }
  .cm-ia-status { font-size: 12.5px; line-height: 17px; color: var(--sub); display: flex; gap: 6px; align-items: flex-start; flex-wrap: wrap; padding: 7px 10px; border-radius: 10px; background: color-mix(in srgb, #0ffcbe 10%, transparent); }
  .cm-ia-status svg { width: 15px; height: 15px; flex: none; margin-top: 1px; color: #106ebe; }
  html[data-tema="escuro"] .cm-ia-status svg { color: #0ffcbe; }
  .cm-ia-status.equipe { background: color-mix(in srgb, #106ebe 9%, transparent); }
  .cm-ia-status > span { flex: 1; min-width: 160px; }
  @media (min-width: 761px) { .cm .lista-topo > .tl-topo { display: none; } }
  @media (max-width: 760px) {
    #v-comentarios > .painel { background: transparent; }
    .cm .lista-topo { padding-top: 6px; }
    .cm .lista-topo .titulo-grande { margin: 2px 0 8px; }
    .cm .titulo-linha > .cm-bt-ic { display: none; }
    .cm-filtros { padding: 0 14px 8px; flex-wrap: nowrap; overflow-x: auto; scrollbar-width: none; }
    .cm-filtros::-webkit-scrollbar { display: none; }
    .cm-filtros > * { flex: none; }
    .cm-espaco { display: none; }
    .cm-lista { padding: 2px 12px calc(96px + env(safe-area-inset-bottom)); }
    .cm-acao span { display: none; }
    .cm-acao { padding: 0 10px; height: 36px; }
    .cm-acao.com-rotulo span { display: inline; }
  }`;
  const I = (d) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">${d}</svg>`;
  const IC = {
    comentario: I('<path d="M20 11.5a7.5 7.5 0 0 1-11 6.6L4 19.5l1.4-4.3A7.5 7.5 0 1 1 20 11.5Z"/><path d="M8.5 10.5h7M8.5 13.5h4.5"/>'),
    sinc: I('<path d="M20 11a8 8 0 0 0-14.3-4.9L4 8"/><path d="M4 4v4h4"/><path d="M4 13a8 8 0 0 0 14.3 4.9L20 16"/><path d="M20 20v-4h-4"/>'),
    config: I('<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1Z"/>'),
    responder: I('<path d="M9 14 4 9l5-5"/><path d="M4 9h10.5a5.5 5.5 0 0 1 0 11H11"/>'),
    privado: I('<path d="M21 4 10 15"/><path d="M21 4l-7 17-4-6-6-4 17-7Z"/>'),
    ocultar: I('<path d="M3 3l18 18"/><path d="M10.6 6.1A9.8 9.8 0 0 1 12 6c6 0 9.5 6 9.5 6a16 16 0 0 1-3 3.7M6.6 6.6A16 16 0 0 0 2.5 12S6 18 12 18c1.6 0 3-.4 4.3-1"/><path d="M9.9 9.9a3 3 0 0 0 4.2 4.2"/>'),
    mostrar: I('<path d="M2.5 12S6 6 12 6s9.5 6 9.5 6-3.5 6-9.5 6-9.5-6-9.5-6Z"/><circle cx="12" cy="12" r="3"/>'),
    curtir: I('<path d="M7 11v9H4.5A1.5 1.5 0 0 1 3 18.5v-6A1.5 1.5 0 0 1 4.5 11H7Z"/><path d="M7 11l4-7a2 2 0 0 1 3 1.8L13.5 10h5a2 2 0 0 1 2 2.3l-1.1 6.5a2 2 0 0 1-2 1.7H7"/>'),
    lido: I('<path d="m3.5 12.5 4 4L14 10"/><path d="m11 16.5 1 0L20.5 8"/>'),
    serena: I('<path d="M12 3l1.6 4.6L18 9.2l-4.4 1.6L12 15.4l-1.6-4.6L6 9.2l4.4-1.6L12 3Z"/><path d="M18.5 15l.7 1.8 1.8.7-1.8.7-.7 1.8-.7-1.8-1.8-.7 1.8-.7.7-1.8Z"/>'),
    voltar: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="m15 5-7 7 7 7"/></svg>',
    foto: I('<rect x="3.5" y="4.5" width="17" height="15" rx="2.5"/><circle cx="9" cy="10" r="1.8"/><path d="m20.5 16-5-5-8.5 8.5"/>'),
  };
  const NOME_REDE = { instagram: 'Instagram', facebook: 'Facebook' };
  const CORES = ['#106ebe', '#0a8f7a', '#7c4dcc', '#d9480f', '#c2255c', '#2b8a3e', '#1971c2', '#5f3dc4'];

  const s = {
    ui: null, caixa: null, raiz: null, dados: null, carregou: false, ligada: false, podeConfigurar: false, naoLidos: 0,
    filtro: 'todos', rede: '', modo: 'recentes', post: '', busca: '', abertos: new Map(), timer: 0, timerResumo: 0, ass: '',
  };
  const $ = (sel, raiz = s.raiz) => raiz?.querySelector(sel);
  const el = (...a) => (s.ui || window.Sintonia.ui).el(...a);
  const api = (url, o) => (s.ui || window.Sintonia.ui).api(url, o);
  const post = (url, corpo) => (s.ui || window.Sintonia.ui).post(url, corpo);
  const toast = (t) => (s.ui || window.Sintonia?.ui)?.toast?.(t);
  const ativa = () => document.getElementById('v-comentarios')?.classList.contains('ativa');
  const svg = (html) => Object.assign(document.createElement('span'), { innerHTML: html }).firstChild; /* SVG fixo deste arquivo */
  const logo = (rede) => {
    const e = window.SintoniaRastreio?.iconeEl?.({ icone: rede, rotulo: NOME_REDE[rede] });
    const c = el('span', { class: 'cm-logo', title: NOME_REDE[rede] });
    if (e) { e.setAttribute('aria-label', NOME_REDE[rede]); e.title = NOME_REDE[rede]; c.append(e); }
    return c;
  };
  const corDe = (t) => { let h = 0; for (const ch of String(t || '')) h = (h * 31 + ch.charCodeAt(0)) >>> 0; return CORES[h % CORES.length]; };
  function quando(d) {
    const t = new Date(d).getTime(), m = Math.round((Date.now() - t) / 60000);
    if (m < 1) return 'agora';
    if (m < 60) return `${m} min`;
    if (m < 24 * 60) return `${Math.round(m / 60)} h`;
    if (m < 7 * 24 * 60) return `${Math.round(m / 1440)} d`;
    return new Date(d).toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' });
  }
  const httpsOk = (u) => typeof u === 'string' && /^https:\/\//.test(u);
  function mini(p, classe = '') {
    const c = el('span', { class: 'cm-mini ' + classe });
    if (p && httpsOk(p.miniatura)) {
      const img = el('img', { alt: '', loading: 'lazy', referrerpolicy: 'no-referrer' });
      img.src = p.miniatura;
      img.addEventListener('error', () => { img.remove(); c.append(svg(IC.foto)); });
      c.append(img);
    } else c.append(svg(IC.foto));
    return c;
  }
  const legendaDe = (p) => (p?.legenda ? p.legenda : p?.anuncio ? 'Anúncio sem texto' : 'Publicação sem legenda');

  // ---------------------------------------------------------------- menu e aba

  function contar(n) {
    s.naoLidos = n;
    const item = document.getElementById('lt-comentarios');
    if (item) item.hidden = !s.ligada;
    const qtd = document.getElementById('lt-comentarios-qtd');
    if (qtd) { const txt = n > 0 ? String(n > 99 ? '99+' : n) : ''; if (qtd.textContent !== txt) qtd.textContent = txt; qtd.hidden = !txt; }
    window.SintoniaAbasConversas?.contar?.('comentarios', s.ligada ? n : 0);
  }
  async function resumo() {
    let r;
    try { r = await fetch('/api/comentarios/resumo', { credentials: 'same-origin' }).then((x) => (x.ok ? x.json() : Promise.reject(x))); } catch { return; }
    const mudou = s.ligada !== Boolean(r.ligado);
    s.ligada = Boolean(r.ligado);
    s.podeConfigurar = Boolean(r.podeConfigurar);
    contar(Number(r.naoLidos) || 0);
    if (mudou) window.SintoniaAbasConversas?.refazer?.();
    // Desligaram com a tela aberta: volta para Conversas.
    if (!s.ligada && ativa() && !s.podeConfigurar) window.Sintonia?.mostrar?.('conversas');
  }

  // ---------------------------------------------------------------- dados

  function urlLista() {
    const q = new URLSearchParams();
    if (s.rede) q.set('rede', s.rede);
    if (s.filtro === 'sem') q.set('semResposta', '1');
    if (s.filtro === 'naolidos') q.set('naoLidos', '1');
    if (s.busca) q.set('busca', s.busca);
    if (s.modo === 'posts' && s.post) q.set('post', s.post);
    return '/api/comentarios' + (q.toString() ? '?' + q : '');
  }
  async function carregar() {
    let r;
    try { r = await api(urlLista()); } catch { return; }
    s.dados = r; s.carregou = true;
    s.ligada = Boolean(r.ligado); s.podeConfigurar = Boolean(r.podeConfigurar);
    contar(Number(r.naoLidos) || 0);
    const ass = JSON.stringify([s.modo, s.post, s.filtro, s.rede, s.busca, r]); /* a troca de modo (Por post) usa a mesma resposta */
    if (ass === s.ass) return;
    s.ass = ass;
    desenhar();
  }

  // ---------------------------------------------------------------- tela

  function montar() {
    const busca = el('input', { type: 'search', placeholder: 'Pesquisar comentário ou pessoa', 'aria-label': 'Pesquisar comentário ou pessoa' });
    let espera = 0;
    busca.addEventListener('input', () => { clearTimeout(espera); espera = setTimeout(() => { s.busca = busca.value.trim(); carregar(); }, 250); });
    const btBuscar = el('button', { class: 'cm-bt-ic cm-buscar', type: 'button', title: 'Buscar comentários recentes', 'aria-label': 'Buscar comentários recentes', html: IC.sinc });
    btBuscar.addEventListener('click', buscarRecentes);
    const btConfig = el('button', { class: 'cm-bt-ic cm-config', type: 'button', title: 'Configurar comentários', 'aria-label': 'Configurar comentários', html: IC.config });
    btConfig.addEventListener('click', configurar);
    const barraCima = window.SintoniaTopoLista?.({ menu: [
      { id: 'lidos', nome: 'Marcar todos como lidos', ic: IC.lido, acao: marcarTodos },
      { id: 'buscar', nome: 'Buscar comentários recentes', ic: IC.sinc, acao: buscarRecentes },
      { id: 'config', nome: 'Configurar comentários', ic: IC.config, acao: configurar },
    ] });
    const topo = el('div', { class: 'lista-topo' }, barraCima || null,
      el('div', { class: 'titulo-linha' }, el('h1', { class: 'titulo-grande', text: 'Comentários' }), btBuscar, btConfig),
      el('div', { class: 'linha-busca' }, el('label', { class: 'busca' }, svg('<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg>'), busca)));
    const abas = window.SintoniaAbasConversas?.barra?.('comentarios');
    if (abas) topo.querySelector(':scope > .titulo-linha').after(abas);
    const filtros = el('div', { class: 'cm-filtros', role: 'toolbar', 'aria-label': 'Filtros dos comentários' });
    s.raiz = el('div', { class: 'cm' }, topo, filtros, el('div', { class: 'cm-corpo' }, el('div', { class: 'cm-lista', 'aria-live': 'polite' })));
    s.caixa.replaceChildren(s.raiz);
  }

  function desenharFiltros() {
    const f = $('.cm-filtros'); if (!f) return;
    const chip = (rotulo, ativo, acao, extra) => {
      const b = el('button', { class: 'cm-chip', type: 'button', 'aria-pressed': String(ativo) });
      if (extra) b.append(extra);
      b.append(document.createTextNode(rotulo));
      b.addEventListener('click', acao);
      return b;
    };
    const nl = s.dados?.naoLidos || 0;
    const itens = [
      chip('Todos', s.filtro === 'todos', () => { s.filtro = 'todos'; carregar(); }),
      chip('Sem resposta', s.filtro === 'sem', () => { s.filtro = 'sem'; carregar(); }),
      (() => { const b = chip('Não lidos', s.filtro === 'naolidos', () => { s.filtro = 'naolidos'; carregar(); }); if (nl) b.append(el('i', { text: String(nl > 99 ? '99+' : nl) })); return b; })(),
    ];
    const redes = s.dados?.redes || { instagram: true, facebook: true };
    for (const r of ['instagram', 'facebook']) if (redes[r]) itens.push(chip(NOME_REDE[r], s.rede === r, () => { s.rede = s.rede === r ? '' : r; carregar(); }, logo(r)));
    const modo = el('div', { class: 'cm-modo', role: 'group', 'aria-label': 'Como mostrar' });
    for (const [m, rot] of [['recentes', 'Recentes'], ['posts', 'Por post']]) {
      const b = el('button', { type: 'button', 'aria-pressed': String(s.modo === m), text: rot });
      b.addEventListener('click', () => { if (s.modo === m) return; s.modo = m; s.post = ''; carregar(); });
      modo.append(b);
    }
    f.replaceChildren(...itens, el('span', { class: 'cm-espaco' }), modo);
  }

  function desenhar() {
    if (!s.raiz || !s.raiz.isConnected) return;
    const gestor = s.podeConfigurar;
    $('.cm-buscar').hidden = !gestor; $('.cm-config').hidden = !gestor;
    for (const id of ['buscar', 'config']) { const b = $(`.tl-menu [data-id="${id}"]`); if (b) b.hidden = !gestor; }
    desenharFiltros();
    const lista = $('.cm-lista');
    const d = s.dados;
    if (!d) return lista.replaceChildren(el('div', { class: 'cm-vazio', text: 'Carregando…' }));
    if (!d.ligado) {
      const caixa = el('div', { class: 'cm-vazio' }, svg(IC.comentario), el('b', { text: 'A aba Comentários está desligada' }),
        el('span', { text: gestor ? 'Ligue para ver aqui os comentários do Instagram e do Facebook e responder sem sair da Sintonia.' : 'Peça para a gestão ligar em Mais › Atendimento › Comentários das redes.' }));
      if (gestor) { const b = el('button', { class: 'cm-bt prim', type: 'button', text: 'Ligar e configurar' }); b.addEventListener('click', configurar); caixa.append(b); }
      return lista.replaceChildren(caixa);
    }
    const frag = [];
    if (d.buscando) frag.push(el('div', { class: 'cm-aviso', role: 'status', text: 'Buscando os comentários das últimas publicações…' }));
    if (s.modo === 'posts' && !s.post) {
      if (!d.posts.length) frag.push(vazio());
      for (const p of d.posts) frag.push(linhaPost(p));
    } else {
      if (s.modo === 'posts' && s.post) frag.push(cabecalhoPost(d.posts.find((p) => p.postId === s.post)));
      if (!d.comentarios.length) frag.push(vazio());
      const posts = new Map(d.posts.map((p) => [p.rede + '|' + p.postId, p]));
      for (const c of d.comentarios) frag.push(cartao(c, posts.get(c.rede + '|' + c.postId)));
    }
    lista.replaceChildren(...frag);
  }

  function vazio() {
    const filtrando = s.filtro !== 'todos' || s.rede || s.busca;
    return el('div', { class: 'cm-vazio' }, svg(IC.comentario),
      el('b', { text: filtrando ? 'Nada com esse filtro' : 'Nenhum comentário ainda' }),
      el('span', { text: filtrando ? 'Tire um filtro para ver mais.' : 'Quando alguém comentar nas publicações do Instagram ou da Página do Facebook, o comentário aparece aqui.' }));
  }

  function linhaPost(p) {
    const b = el('button', { class: 'cm-postlinha', type: 'button' }, mini(p),
      el('span', { class: 'cm-pl-corpo' }, el('b', { text: legendaDe(p) }),
        el('small', {}, logo(p.rede), document.createTextNode(`${p.comentarios} ${p.comentarios === 1 ? 'comentário' : 'comentários'} · ${quando(p.ultimoEm)}`), p.anuncio ? el('span', { class: 'cm-selo anuncio', text: 'Anúncio' }) : null)),
      el('i', { text: p.naoLidos ? String(p.naoLidos) : '' }));
    b.addEventListener('click', () => { s.post = p.postId; carregar(); });
    return b;
  }

  function cabecalhoPost(p) {
    const volta = el('button', { class: 'cm-bt-ic', type: 'button', title: 'Voltar aos posts', 'aria-label': 'Voltar aos posts', html: IC.voltar });
    volta.addEventListener('click', () => { s.post = ''; carregar(); });
    const filhos = [volta, mini(p), el('span', { class: 'cm-pt', text: legendaDe(p) })];
    if (p && httpsOk(p.link)) { const a = el('a', { class: 'cm-link', target: '_blank', rel: 'noopener noreferrer', text: 'Abrir' }); a.href = p.link; filhos.push(a); }
    return el('div', { class: 'cm-postcab' }, ...filhos);
  }

  function acao(ic, rotulo, fn, o = {}) {
    const b = el('button', { class: 'cm-acao' + (o.ligado ? ' ligado' : '') + (o.rotulo ? ' com-rotulo' : ''), type: 'button', title: o.titulo || rotulo, 'aria-label': o.titulo || rotulo, html: ic });
    b.append(el('span', { text: rotulo }));
    if (o.desligado) b.disabled = true;
    b.addEventListener('click', () => fn(b));
    return b;
  }

  function cartao(c, p) {
    const pode = window.Sintonia?.ui?.estado?.eu?.permissoes?.responder !== false;
    const nome = c.autor || 'Pessoa';
    const av = el('span', { class: 'cm-av', style: `background:${corDe(nome)}`, text: nome.replace(/^@/, '').charAt(0).toUpperCase() || '?' });
    av.append(logo(c.rede));
    const sub = [c.autorUsuario && !nome.startsWith('@') ? '@' + c.autorUsuario : null, NOME_REDE[c.rede], quando(c.em)].filter(Boolean).join(' · ');
    const cab = el('div', { class: 'cm-cab' }, av, el('span', { class: 'cm-quem' }, el('b', { text: nome }), el('small', { text: sub })),
      c.anuncio ? el('span', { class: 'cm-selo anuncio', text: 'Anúncio' }) : null,
      c.tipo === 'mencao' ? el('span', { class: 'cm-selo', text: 'Menção' }) : null,
      c.oculto ? el('span', { class: 'cm-selo', text: 'Oculto' }) : null);
    const card = el('article', { class: 'cm-card' + (c.lido ? '' : ' nao-lido') + (c.oculto ? ' oculto' : ''), 'aria-label': `Comentário de ${nome}` }, cab);
    if (c.emRespostaA) card.append(el('div', { class: 'cm-ref', text: `Em resposta a ${c.emRespostaA}` }));
    card.append(el('div', { class: 'cm-texto', text: c.texto || '(sem texto)' }));
    if (s.modo !== 'posts' || !s.post) {
      const pb = el('button', { class: 'cm-post', type: 'button', title: 'Ver os comentários deste post' }, mini(p), el('span', { class: 'cm-pt', text: legendaDe(p) }));
      pb.addEventListener('click', () => { s.modo = 'posts'; s.post = c.postId; carregar(); });
      card.append(pb);
    }
    if (c.respostas?.length) card.append(el('div', { class: 'cm-respostas' }, ...c.respostas.map((r) => el('div', { class: 'cm-resp' }, el('b', { text: r.quem }), document.createTextNode(r.texto)))));
    const status = [];
    if (c.privado) {
      status.push(el('span', { class: 'cm-selo ok', text: 'Respondido no privado' }));
      if (c.privadoConversaId) { const a = el('a', { href: '#', text: 'Abrir conversa' }); a.addEventListener('click', (e) => { e.preventDefault(); window.Sintonia?.ui?.abrir?.(c.privadoConversaId); }); status.push(a); }
    } else if (c.respondido) status.push(el('span', { class: 'cm-selo ok', text: c.respondidoPor ? `Respondido · ${c.respondidoPor}` : 'Respondido' }));
    if (status.length) card.append(el('div', { class: 'cm-status' }, ...status));
    const linhaIa = statusIa(c);

    const compor = el('div', { class: 'cm-compor', hidden: '' });
    const acoes = el('div', { class: 'cm-acoes' });
    if (pode) {
      acoes.append(acao(IC.responder, 'Responder', () => abrirCompor(c, compor, 'publico'), { rotulo: true, titulo: 'Responder em público' }));
      acoes.append(acao(IC.privado, 'No privado', () => abrirCompor(c, compor, 'privado'), { desligado: !c.podePrivado, titulo: c.privado ? 'Já respondido no privado' : c.podePrivado ? `Responder no ${c.rede === 'instagram' ? 'Direct' : 'Messenger'}` : 'A Meta só deixa responder no privado até 7 dias depois do comentário' }));
      if (c.podeOcultar) acoes.append(acao(c.oculto ? IC.mostrar : IC.ocultar, c.oculto ? 'Mostrar' : 'Ocultar', (b) => fazer(b, `/api/comentarios/${c.id}/ocultar`, { valor: !c.oculto }, c.oculto ? 'Comentário visível de novo.' : 'Comentário oculto: só a pessoa e os amigos dela veem.')));
      if (c.podeCurtir) acoes.append(acao(IC.curtir, c.curtido ? 'Curtido' : 'Curtir', (b) => fazer(b, `/api/comentarios/${c.id}/curtir`, { valor: !c.curtido }), { ligado: c.curtido }));
    }
    acoes.append(acao(IC.lido, c.lido ? 'Não lido' : 'Lido', (b) => fazer(b, '/api/comentarios/lidos', { ids: [c.id], lido: !c.lido }), { titulo: c.lido ? 'Marcar como não lido' : 'Marcar como lido' }));
    if (linhaIa) {
      card.append(linhaIa);
      const usar = linhaIa.querySelector('.cm-link');
      if (usar) usar.addEventListener('click', () => abrirCompor(c, compor, 'publico', c.ia.sugestao));
    }
    card.append(acoes, compor);
    // O que estava sendo escrito continua aberto depois de atualizar a lista.
    const aberto = s.abertos.get(c.id);
    if (aberto) abrirCompor(c, compor, aberto.modo, aberto.texto);
    return card;
  }

  async function fazer(b, url, corpo, msg) {
    b.disabled = true;
    try { await post(url, corpo); if (msg) toast(msg); s.ass = ''; await carregar(); } catch (e) { toast(e.message || 'Não deu certo agora.'); b.disabled = false; }
  }

  function abrirCompor(c, compor, modo, texto = '') {
    const privado = modo === 'privado';
    const ta = el('textarea', { placeholder: privado ? `Mensagem no ${c.rede === 'instagram' ? 'Direct' : 'Messenger'} para ${c.autor}` : `Resposta pública para ${c.autor}`, maxlength: '2000', 'aria-label': 'Sua resposta' });
    ta.value = texto;
    ta.addEventListener('input', () => s.abertos.set(c.id, { modo, texto: ta.value }));
    s.abertos.set(c.id, { modo, texto });
    const serena = el('button', { class: 'cm-bt serena', type: 'button', html: IC.serena });
    serena.append(document.createTextNode('Serena sugere'));
    serena.addEventListener('click', async () => {
      serena.disabled = true;
      try { const r = await post(`/api/comentarios/${c.id}/sugerir`, { privado }); ta.value = r.texto || ''; s.abertos.set(c.id, { modo, texto: ta.value }); ta.focus(); }
      catch (e) { toast(e.message || 'A Serena não conseguiu sugerir agora.'); }
      serena.disabled = false;
    });
    const cancelar = el('button', { class: 'cm-bt sec', type: 'button', text: 'Cancelar' });
    cancelar.addEventListener('click', () => { s.abertos.delete(c.id); compor.hidden = true; compor.replaceChildren(); });
    const enviar = el('button', { class: 'cm-bt prim', type: 'button', text: privado ? 'Enviar no privado' : 'Responder em público' });
    enviar.addEventListener('click', async () => {
      const t = ta.value.trim();
      if (!t) { ta.focus(); return; }
      enviar.disabled = true; cancelar.disabled = true;
      try {
        await post(`/api/comentarios/${c.id}/${privado ? 'privado' : 'responder'}`, { texto: t });
        s.abertos.delete(c.id);
        toast(privado ? 'Enviado no privado. A conversa está em Conversas.' : 'Resposta publicada.');
        s.ass = ''; await carregar();
      } catch (e) { toast(e.message || 'Não deu para enviar agora.'); enviar.disabled = false; cancelar.disabled = false; }
    });
    const dica = privado ? 'A pessoa recebe no ' + (c.rede === 'instagram' ? 'Direct' : 'Messenger') + ' e a conversa aparece em Conversas. A Meta deixa uma mensagem por comentário, até 7 dias depois dele.' : 'Fica visível para todos, embaixo do comentário.';
    compor.replaceChildren(ta, el('div', { class: 'cm-compor-linha' }, serena, el('small', { text: dica }), cancelar, enviar));
    compor.hidden = false;
    if (!texto) setTimeout(() => ta.focus(), 0);
  }

  async function marcarTodos() {
    const ids = (s.dados?.comentarios || []).filter((c) => !c.lido).map((c) => c.id);
    if (!ids.length) return toast('Nada para marcar.');
    try { await post('/api/comentarios/lidos', { ids: ids.slice(0, 500) }); s.ass = ''; await carregar(); toast('Marcados como lidos.'); } catch (e) { toast(e.message || 'Não deu certo agora.'); }
  }

  async function buscarRecentes() {
    const b = $('.cm-buscar'); if (b) b.disabled = true;
    toast('Buscando os comentários das últimas publicações…');
    try {
      const r = await post('/api/comentarios/buscar');
      const novos = (r.redes || []).reduce((t, x) => t + (x.novos || 0), 0);
      const erros = (r.redes || []).filter((x) => x.erro).map((x) => `${NOME_REDE[x.rede]}: ${x.erro}`);
      toast(erros.length ? erros.join(' · ') : novos ? `${novos} ${novos === 1 ? 'comentário novo' : 'comentários novos'}.` : 'Nenhum comentário novo.');
      s.ass = ''; await carregar();
    } catch (e) { toast(e.message || 'Não deu para buscar agora.'); }
    if (b) b.disabled = false;
  }

  /** "A Serena…" → "a Serena…"; "IA…" fica como está. */
  const minuscula = (t) => (/^[A-ZÀ-Ú][a-zà-ú]/.test(t) ? t.charAt(0).toLowerCase() + t.slice(1) : t);
  /** comentarios-ia: o que a IA fez com o comentário (agendada, deixou para a equipe, respondeu). */
  function statusIa(c) {
    const ia = c.ia;
    if (!ia || ia.estado === 'cancelada' || ia.estado === 'respondida') return null;
    if (ia.estado === 'agendada' || ia.estado === 'respondendo') {
      const min = ia.quando ? Math.max(0, Math.ceil((new Date(ia.quando).getTime() - Date.now()) / 60000)) : 0;
      return el('div', { class: 'cm-ia-status', role: 'status' }, svg(IC.serena),
        el('span', { text: ia.estado === 'respondendo' || min <= 0 ? 'A IA está respondendo…' : `A IA responde em ${min} min (responda antes, se quiser).` }));
    }
    if (c.respondido) return null;
    const linha = el('div', { class: 'cm-ia-status equipe' }, svg(IC.serena), el('span', { text: `A IA deixou para a equipe: ${minuscula((ia.motivo || 'sem motivo').replace(/\.$/, ''))}.` }));
    if (ia.sugestao) linha.append(el('button', { class: 'cm-link', type: 'button', text: 'Usar sugestão' }));
    return linha;
  }

  // ---------------------------------------------------------------- configuração (gestão)

  async function configurar() {
    let c;
    try { c = await api('/api/comentarios/config'); } catch (e) { toast(e.message || 'Só a gestão configura os comentários.'); return; }
    const opcao = (chave, titulo, sub, o = {}) => {
      const inp = el('input', { type: 'checkbox' }); inp.checked = Boolean(c[chave]); if (o.desligado) inp.disabled = true;
      const lab = el('label', { class: 'cm-opcao' + (o.desligado ? ' desligada' : '') }, o.logo || null, el('span', { class: 'cm-op-t' }, document.createTextNode(titulo), el('small', { text: sub })), inp);
      lab.inp = inp; return lab;
    };
    const ligado = opcao('ligado', 'Ligar a aba Comentários', 'Mostra a aba ao lado de Conversas, Grupos e Equipe para quem atende.');
    const ig = opcao('instagram', 'Instagram', 'Comentários e menções da conta ligada em Conexões › Instagram Direct.', { logo: logo('instagram') });
    const fb = opcao('facebook', 'Facebook', 'Comentários nas publicações e anúncios da Página ligada em Conexões › Facebook Messenger.', { logo: logo('facebook') });
    const avisar = opcao('avisar', 'Avisar no sino', 'Um aviso quando chega comentário novo (cada pessoa pode desligar nas notificações).');
    const ia = blocoIa(c, opcao);
    const base = location.origin;
    const ajuda = el('details', {}, el('summary', { text: 'Como ligar na Meta (passo a passo)' }),
      el('ol', {},
        el('li', { text: 'Ligue o Instagram Direct e o Facebook Messenger em Mais › Conexões (mesmo token e App Secret).' }),
        el('li', {}, document.createTextNode('No app da Meta (developers.facebook.com › seu app › Webhooks), assine: Instagram → '), el('code', { text: 'comments' }), document.createTextNode(' e '), el('code', { text: 'mentions' }), document.createTextNode('; Página → '), el('code', { text: 'feed' }), document.createTextNode('.')),
        el('li', {}, document.createTextNode('As URLs são as mesmas das mensagens: '), el('code', { text: `${base}/webhook/instagram` }), document.createTextNode(' e '), el('code', { text: `${base}/webhook/messenger` }), document.createTextNode('.')),
        el('li', {}, document.createTextNode('O token precisa das permissões '), el('code', { text: 'instagram_manage_comments' }), document.createTextNode(', '), el('code', { text: 'pages_manage_engagement' }), document.createTextNode(' e '), el('code', { text: 'pages_read_engagement' }), document.createTextNode('.')),
        el('li', { text: 'Volte aqui e toque em "Buscar comentários recentes" para trazer os das últimas publicações.' })));
    const fundo = el('div', { class: 'cm-fundo', role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Comentários das redes' });
    const fechar = () => fundo.remove();
    const cancelar = el('button', { class: 'cm-bt sec', type: 'button', text: 'Cancelar' }); cancelar.addEventListener('click', fechar);
    const salvar = el('button', { class: 'cm-bt prim', type: 'button', text: 'Salvar' });
    salvar.addEventListener('click', async () => {
      salvar.disabled = true;
      try {
        const r = await api('/api/comentarios/config', { method: 'PUT', body: JSON.stringify({ ligado: ligado.inp.checked, instagram: ig.inp.checked, facebook: fb.inp.checked, avisar: avisar.inp.checked, ...ia.valor() }) });
        toast(r.buscando ? 'Aba ligada. Buscando os comentários recentes…' : 'Configuração salva.');
        fechar();
        s.ass = ''; await resumo(); window.SintoniaAbasConversas?.refazer?.();
        if (ligado.inp.checked) { window.Sintonia?.mostrar?.('comentarios'); setTimeout(carregar, 1500); } else if (ativa()) await carregar();
      } catch (e) { toast(e.message || 'Não deu para salvar.'); salvar.disabled = false; }
    });
    fundo.addEventListener('click', (e) => { if (e.target === fundo) fechar(); });
    fundo.addEventListener('keydown', (e) => { if (e.key === 'Escape') fechar(); });
    fundo.append(el('div', { class: 'cm-janela' }, el('h2', { text: 'Comentários das redes' }),
      el('p', { text: 'Os comentários do Instagram e do Facebook numa aba só. Responder no privado abre a conversa em Conversas.' }),
      ligado, ig, fb, avisar, ia, ajuda, el('div', { class: 'cm-rodape' }, cancelar, salvar)));
    document.body.append(fundo);
    salvar.focus();
  }

  /** comentarios-ia: modo (Só sugerir / Responder sozinha) e as regras. Devolve o elemento com .valor(). */
  function blocoIa(c, opcao) {
    const r = c.ia || {};
    const h = r.horario || {};
    let sozinha = Boolean(c.iaResponde);
    const reg = { ...c, ...r }; /* opcao() lê c[chave] */
    const publico = opcao('publico', 'Responder em público', 'A resposta fica embaixo do comentário, para todos verem.');
    const privado = opcao('privado', 'Chamar no Direct/Messenger', 'Manda uma mensagem para quem comentou e a conversa aparece em Conversas. A Meta deixa uma por comentário, até 7 dias depois dele.');
    const anuncios = opcao('anuncios', 'Responder comentários de anúncios', 'Desligado, os comentários de anúncios ficam para a equipe.');
    const negativos = opcao('negativosParaEquipe', 'Reclamação fica para a equipe', 'Comentário negativo ou reclamação não é respondido: a equipe recebe com a sugestão pronta.');
    for (const [o, k] of [[publico, 'publico'], [privado, 'privado'], [anuncios, 'anuncios'], [negativos, 'negativosParaEquipe']]) o.inp.checked = Boolean(reg[k]);
    const num = (v, min, max, passo = 1) => { const i = el('input', { type: 'number', min: String(min), max: String(max), step: String(passo), inputmode: 'decimal' }); i.value = String(v); return i; };
    // Horário
    const hor = el('input', { type: 'checkbox', 'aria-label': 'Responder só em um horário' }); hor.checked = Boolean(h.ligado);
    const ini = el('input', { type: 'time', 'aria-label': 'Começa às' }); ini.value = h.inicio || '08:00';
    const fim = el('input', { type: 'time', 'aria-label': 'Termina às' }); fim.value = h.fim || '20:00';
    const dias = new Set(Array.isArray(h.dias) ? h.dias : [1, 2, 3, 4, 5, 6]);
    const caixaDias = el('div', { class: 'cm-ia-dias', role: 'group', 'aria-label': 'Dias da semana' });
    ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'].forEach((nome, d) => {
      const b = el('button', { class: 'cm-chip', type: 'button', 'aria-pressed': String(dias.has(d)), text: nome });
      b.addEventListener('click', () => { if (dias.has(d)) dias.delete(d); else dias.add(d); b.setAttribute('aria-pressed', String(dias.has(d))); });
      caixaDias.append(b);
    });
    const linhaHor = el('div', { class: 'cm-ia-linha' }, el('label', {}, document.createTextNode('das'), ini), el('label', {}, document.createTextNode('às'), fim));
    const mostrarHor = () => { linhaHor.hidden = !hor.checked; caixaDias.hidden = !hor.checked; };
    hor.addEventListener('change', mostrarHor); mostrarHor();
    const grupoHor = el('div', { class: 'cm-ia-grupo' },
      el('label', { class: 'cm-ia-linha', style: 'justify-content:space-between;cursor:pointer' }, el('b', { text: 'Responder só em um horário' }), hor),
      el('small', { text: 'Fora do horário o comentário fica para a equipe. Hora de Brasília.' }), linhaHor, caixaDias);
    // Limites e espera
    const porPost = num(r.limitePorPostHora ?? 10, 0, 200);
    const porPessoa = num(r.limitePorPessoaDia ?? 2, 0, 50);
    const grupoLim = el('div', { class: 'cm-ia-grupo' }, el('b', { text: 'Limites' }),
      el('div', { class: 'cm-ia-linha' }, porPost, el('span', { class: 'cm-ia-rot', text: 'respostas por post, a cada hora' })),
      el('div', { class: 'cm-ia-linha' }, porPessoa, el('span', { class: 'cm-ia-rot', text: 'respostas para a mesma pessoa, por dia' })),
      el('small', { text: 'Passou do limite, o comentário fica para a equipe. 0 = sem limite.' }));
    const minAt = num(+((r.atrasoMinSeg ?? 60) / 60).toFixed(1), 0, 30, 0.5);
    const maxAt = num(+((r.atrasoMaxSeg ?? 180) / 60).toFixed(1), 0, 30, 0.5);
    const grupoAt = el('div', { class: 'cm-ia-grupo' }, el('b', { text: 'Espera antes de responder' }),
      el('div', { class: 'cm-ia-linha' }, el('span', { text: 'de' }), minAt, el('span', { text: 'a' }), maxAt, el('span', { text: 'minutos' })),
      el('small', { text: 'Parece gente respondendo. Se alguém da equipe responder antes, a IA não responde.' }));
    const palavras = el('textarea', { placeholder: 'Ex.: reembolso, Procon, processo', maxlength: '3000', 'aria-label': 'Palavras que a IA nunca responde' });
    palavras.value = (r.palavras || []).join(', ');
    const grupoPal = el('div', { class: 'cm-ia-grupo' }, el('b', { text: 'Palavras que a IA nunca responde' }), palavras,
      el('small', { text: 'Separe por vírgula. Comentário com uma delas fica para a equipe.' }));
    const regras = el('div', { class: 'cm-ia-regras' }, publico, privado, anuncios, negativos, grupoHor, grupoLim, grupoAt, grupoPal,
      el('div', { class: 'cm-ia-aviso', text: 'A IA usa o Jeito de atender e a Base de conhecimento. Não inventa preço: sem certeza, só sugere e deixa para a equipe. As respostas aparecem como "IA da Sintonia".' }));
    const modo = el('div', { class: 'cm-modo', role: 'group', 'aria-label': 'O que a IA faz' });
    const bts = [['sugerir', 'Só sugerir'], ['sozinha', 'Responder sozinha']].map(([m, rot]) => {
      const b = el('button', { type: 'button', text: rot });
      b.addEventListener('click', () => { sozinha = m === 'sozinha'; pintar(); });
      modo.append(b); return [m, b];
    });
    const sub = el('small', {});
    const pintar = () => {
      for (const [m, b] of bts) b.setAttribute('aria-pressed', String((m === 'sozinha') === sozinha));
      regras.hidden = !sozinha;
      sub.textContent = sozinha ? 'A IA responde sozinha, com as regras abaixo.' : 'A Serena sugere a resposta e alguém da equipe envia.';
    };
    pintar();
    const filhos = [el('div', { class: 'cm-ia-cab' }, el('span', { class: 'cm-op-t' }, document.createTextNode('IA responde comentários'), sub), modo)];
    if (c.iaDisponivel === false) filhos.push(el('div', { class: 'cm-ia-aviso', text: 'A Serena está desligada ou pausada: ligue a IA em Mais › Conexões para ela responder.' }));
    const caixa = el('div', { class: 'cm-ia' }, ...filhos, regras);
    const seg = (i) => Math.round(Math.min(30, Math.max(0, Number(String(i.value).replace(',', '.')) || 0)) * 60);
    const int = (i, max) => Math.min(max, Math.max(0, Math.round(Number(i.value) || 0)));
    caixa.valor = () => ({
      iaResponde: sozinha,
      ia: {
        publico: publico.inp.checked, privado: privado.inp.checked, anuncios: anuncios.inp.checked, negativosParaEquipe: negativos.inp.checked,
        horario: { ligado: hor.checked, inicio: ini.value || '08:00', fim: fim.value || '20:00', dias: [...dias].sort() },
        limitePorPostHora: int(porPost, 200), limitePorPessoaDia: int(porPessoa, 50),
        atrasoMinSeg: seg(minAt), atrasoMaxSeg: seg(maxAt),
        palavras: [...new Set(palavras.value.split(/[,\n]/).map((x) => x.trim()).filter(Boolean))].slice(0, 60).map((x) => x.slice(0, 60)),
      },
    });
    return caixa;
  }

  // ---------------------------------------------------------------- atualização

  function agendar() {
    clearTimeout(s.timer);
    if (ativa()) s.timer = setTimeout(async () => { if (!document.hidden) await carregar(); agendar(); }, 8000);
  }
  document.addEventListener('visibilitychange', () => { if (!document.hidden) { resumo(); if (ativa()) carregar(); } });

  let estilo = false;
  window.SintoniaTelas.comentarios = {
    recarregar: async () => { s.ass = ''; await carregar(); },
    desenhar(caixa, ui) {
      if (!estilo) { estilo = true; document.head.append(Object.assign(document.createElement('style'), { id: 'cm-css', textContent: CSS })); }
      s.ui = ui;
      // No celular, a aba Conversas da barra de baixo continua acesa (Conversas › Comentários).
      document.querySelector('.trilho .nav[data-vista="conversas"]')?.setAttribute('aria-current', 'page');
      if (s.caixa !== caixa || !caixa.contains(s.raiz)) { s.caixa = caixa; montar(); s.ass = ''; }
      desenhar();
      carregar().then(agendar);
    },
    configurar,
    ligada: () => s.ligada,
    naoLidos: () => s.naoLidos,
  };

  const iniciar = () => {
    if (window.Sintonia?.ui) s.ui = window.Sintonia.ui;
    resumo();
    clearInterval(s.timerResumo);
    s.timerResumo = setInterval(() => { if (!document.hidden && !ativa()) resumo(); }, 30000);
  };
  if (document.readyState === 'complete') iniciar(); else addEventListener('load', iniciar, { once: true });
})();
