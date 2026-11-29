/* Rastreamento de leads na tela: selo de origem (lista de Conversas e cartão do CRM), seção "Origem" na ficha,
 * filtro por origem/campanha e a tela de links rastreados (window.SintoniaTelas.links).
 * Registra window.SintoniaRastreio. Estilos em <style id="estilo-rastreio">, prefixo .ra-.
 */
window.SintoniaTelas = window.SintoniaTelas || {};
(() => {
  const CSS = `
  .ra-selo { display: inline-flex; align-items: center; gap: 4px; max-width: 190px; font-size: 11.5px; font-weight: 700; line-height: 1.2; padding: 2px 8px 2px 6px; border-radius: 999px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
    background: color-mix(in srgb, var(--ra-cor) 16%, transparent); color: var(--ra-txt, var(--texto)); box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--ra-cor) 40%, transparent); }
  .ra-selo i { font-style: normal; font-size: 11px; }
  .ra-selo .ra-ic, .ra-selo .ra-ic svg { width: 14px; height: 14px; vertical-align: 0; }
  .ra-criativo .ra-sem .ra-ic, .ra-criativo .ra-sem .ra-ic svg { width: 30px; height: 30px; }
  .ra-ic { display: inline-grid; place-items: center; width: 16px; height: 16px; flex: none; vertical-align: -3px; color: var(--sub, #6b7280); }
  .ra-ic svg { width: 16px; height: 16px; display: block; }
  .item .l1 .ra-ic { margin: 0 2px 0 4px; }
  #c-nome .ra-ic { display: inline-grid; margin-left: 6px; vertical-align: -2px; }
  @media (max-width: 760px) { .item .l2 .ra-selo { display: none; } }
  .fn-nome .ra-ic { margin-right: 5px; vertical-align: -2px; }
  .ra-ficha h3 .ra-ic { width: 18px; height: 18px; } .ra-ficha h3 .ra-ic svg { width: 18px; height: 18px; }
  .ra-selo span { overflow: hidden; text-overflow: ellipsis; }
  .ra-anuncio { --ra-cor: #106ebe; } .ra-link { --ra-cor: #19c3a6; } .ra-organico { --ra-cor: #9db8ff; } .ra-indicacao { --ra-cor: #f5b800; } .ra-outro { --ra-cor: #8b8d98; }
  .fn-cartao .ra-selo { background: rgba(255,255,255,.55); color: var(--tx); box-shadow: inset 0 0 0 1px var(--vd-b); }
  html[data-tema="escuro"] .fn-cartao .ra-selo { background: rgba(255,255,255,.14); }
  .ra-ficha { display: grid; gap: 10px; }
  .ra-ficha h3 { display: flex; align-items: center; gap: 8px; }
  .ra-criativo { display: grid; grid-template-columns: 64px minmax(0, 1fr); gap: 10px; align-items: center; padding: 10px; border-radius: 14px; background: var(--vidro-item, rgba(127,127,127,.08)); box-shadow: inset 0 0 0 1px var(--vidro-borda, rgba(127,127,127,.2)); text-decoration: none; color: inherit; }
  .ra-criativo img, .ra-criativo .ra-sem { width: 64px; height: 64px; border-radius: 10px; object-fit: cover; background: color-mix(in srgb, #106ebe 18%, transparent); display: grid; place-items: center; font-size: 26px; }
  .ra-criativo b { display: block; font-size: 14px; line-height: 1.3; }
  .ra-criativo small { display: block; font-size: 12.5px; color: var(--sub); line-height: 1.35; margin-top: 2px; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; }
  .ra-dl { display: grid; grid-template-columns: auto minmax(0, 1fr); gap: 6px 12px; margin: 0; font-size: 13.5px; }
  .ra-dl dt { color: var(--sub); }
  .ra-tec { font-size: 11px; font-weight: 500; color: var(--sub); opacity: .75; margin-left: 6px; font-family: var(--fonte-mono, ui-monospace, monospace); letter-spacing: 0; white-space: nowrap; }
  .ra-dl dt { max-width: 11em; } .ra-dl dt .ra-tec { display: block; margin: 1px 0 0; line-height: 1.2; }
  .ra-rot { display: grid; gap: 1px; } .ra-rot .ra-tec { margin-left: 0; }
  .ra-dl dd { margin: 0; text-align: right; overflow-wrap: anywhere; font-weight: 600; }
  .ra-vazio { font-size: 13.5px; color: var(--sub); line-height: 1.45; }
  .ra-filtro { display: inline-flex; }

  /* tela de links */
  .ra-tela { display: grid; gap: 16px; max-width: 1100px; margin: 0 auto; width: 100%; padding-bottom: 110px; min-width: 0; }
  .ra-painel { border-radius: 24px; padding: 18px; display: grid; gap: 14px; min-width: 0; background: var(--vidro-fundo); border: 1px solid var(--vidro-borda); box-shadow: var(--vidro-brilho); -webkit-backdrop-filter: blur(18px); backdrop-filter: blur(18px); }
  .ra-painel h2 { margin: 0; font-size: 16px; font-weight: 800; }
  .ra-painel h2 small { display: block; font-size: 12.5px; font-weight: 500; color: var(--sub); margin-top: 3px; line-height: 1.4; }
  .ra-form { display: grid; gap: 10px; grid-template-columns: repeat(auto-fit, minmax(190px, 1fr)); align-items: end; }
  .ra-form select { height: 44px; }
  .ra-form label { display: grid; align-content: start; gap: 5px; font-size: 12.5px; font-weight: 700; color: var(--sub); min-width: 0; }
  .ra-form input, .ra-form select { font: inherit; font-size: 15px; color: var(--texto); background: var(--vidro-item); border: 1px solid var(--vidro-borda); border-radius: 12px; padding: 10px 12px; min-width: 0; width: 100%; box-sizing: border-box; }
  .ra-form .ra-largo { grid-column: 1 / -1; }
  .ra-botao { all: unset; box-sizing: border-box; cursor: pointer; display: inline-flex; align-items: center; justify-content: center; gap: 6px; min-height: 44px; padding: 0 18px; border-radius: 999px; background: var(--marca-menta, #0ffcbe); color: #071d33; font-weight: 800; font-size: 14.5px; }
  .ra-botao.leve { background: var(--vidro-item); color: var(--texto); box-shadow: inset 0 0 0 1px var(--vidro-borda); font-weight: 700; }
  .ra-botao:focus-visible { outline: 2px solid var(--marca-azul, #106ebe); outline-offset: 2px; }
  .ra-erro { color: #c43a3a; font-size: 13.5px; font-weight: 600; }
  .ra-links { display: grid; gap: 10px; }
  .ra-item { display: grid; gap: 8px; padding: 14px; border-radius: 18px; background: var(--vidro-item); box-shadow: inset 0 0 0 1px var(--vidro-borda); min-width: 0; }
  .ra-item .ra-l1 { display: flex; flex-wrap: wrap; gap: 6px 12px; align-items: baseline; }
  .ra-item .ra-l1 b { font-size: 15px; }
  .ra-item .ra-l1 span { font-size: 12.5px; color: var(--sub); }
  .ra-copia { display: flex; gap: 6px; min-width: 0; }
  .ra-copia input { flex: 1; min-width: 0; font-family: var(--fonte-mono); font-size: 13px; background: var(--vidro-ativo); border: 1px solid var(--vidro-borda); border-radius: 10px; padding: 9px 10px; color: var(--texto); }
  .ra-numeros { display: flex; gap: 16px; font-size: 13px; color: var(--sub); flex-wrap: wrap; }
  .ra-numeros b { color: var(--texto); font-size: 16px; font-variant-numeric: tabular-nums; margin-right: 4px; }
  .ra-dica { font-size: 13px; color: var(--sub); line-height: 1.5; }
  .ra-dica code { font-size: 12px; background: var(--vidro-ativo); padding: 1px 5px; border-radius: 6px; overflow-wrap: anywhere; }
  `;
  /* origens-canais (dono 29/11): todas as origens em SVG no mesmo tamanho. Marcas com as cores reais
   * (WhatsApp, Instagram, Facebook, Meta, Google Ads); genéricas com traço 1.8 e pontas arredondadas, num fundo suave.
   * "GID" vira um id único por ícone (degradês). */
  const WA = '<path fill="#25D366" d="M17.47 14.38c-.3-.15-1.76-.87-2.03-.97-.27-.1-.47-.15-.67.15-.2.3-.77.97-.94 1.16-.17.2-.35.22-.64.08-.3-.15-1.26-.47-2.39-1.48-.88-.79-1.48-1.76-1.65-2.06-.17-.3-.02-.46.13-.6.13-.14.3-.35.45-.52.15-.18.2-.3.3-.5.1-.2.05-.37-.03-.52-.07-.15-.67-1.61-.92-2.2-.24-.59-.49-.5-.67-.51h-.57c-.2 0-.52.07-.8.37-.27.3-1.04 1.02-1.04 2.48 0 1.46 1.07 2.88 1.21 3.07.15.2 2.1 3.2 5.08 4.49.7.3 1.26.49 1.7.62.71.23 1.36.2 1.87.12.57-.08 1.76-.72 2-1.41.25-.7.25-1.29.18-1.41-.08-.13-.28-.2-.57-.35m-5.42 7.4h-.01a9.87 9.87 0 0 1-5.03-1.37l-.36-.22-3.74.98 1-3.65-.24-.37a9.86 9.86 0 0 1-1.51-5.26c0-5.45 4.44-9.88 9.89-9.88a9.82 9.82 0 0 1 6.99 2.9 9.82 9.82 0 0 1 2.89 6.99c0 5.45-4.44 9.88-9.88 9.88m8.41-18.3A11.82 11.82 0 0 0 12.05 0C5.5 0 .16 5.34.16 11.89c0 2.1.55 4.14 1.59 5.95L.06 24l6.3-1.65a11.88 11.88 0 0 0 5.69 1.45h.01c6.55 0 11.89-5.34 11.89-11.9a11.82 11.82 0 0 0-3.48-8.41Z"/>';
  const generico = (cor, miolo) => `<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="1" y="1" width="22" height="22" rx="7" fill="${cor}" fill-opacity=".16"/><g transform="translate(4 4) scale(.6667)" fill="none" stroke="${cor}" stroke-width="2.7" stroke-linecap="round" stroke-linejoin="round">${miolo}</g></svg>`;
  const SVG_ICONE = {
    meta_ads: '<svg viewBox="0 0 24 24" aria-hidden="true"><defs><linearGradient id="GID" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="#0064E0"/><stop offset="1" stop-color="#0082FB"/></linearGradient></defs><path fill="url(#GID)" d="M6.915 4.03c-1.968 0-3.683 1.28-4.871 3.113C.704 9.208 0 11.883 0 14.449c0 .706.07 1.369.21 1.973a6.624 6.624 0 0 0 .265.86 5.297 5.297 0 0 0 .371.761c.696 1.159 1.818 1.927 3.593 1.927 1.497 0 2.633-.671 3.965-2.444.76-1.012 1.144-1.626 2.663-4.32l.756-1.339.186-.325c.061.1.121.196.183.3l2.152 3.595c.724 1.21 1.665 2.556 2.47 3.314 1.046.987 1.992 1.22 3.06 1.22 1.075 0 1.876-.355 2.455-.843a3.743 3.743 0 0 0 .81-.973c.542-.939.861-2.127.861-3.745 0-2.72-.681-5.357-2.084-7.45-1.282-1.912-2.957-2.93-4.716-2.93-1.047 0-2.088.467-3.053 1.308-.652.57-1.257 1.29-1.82 2.05-.69-.875-1.335-1.547-1.958-2.056-1.182-.966-2.315-1.303-3.454-1.303zm10.16 2.053c1.147 0 2.188.758 2.992 1.999 1.132 1.748 1.647 4.195 1.647 6.4 0 1.548-.368 2.9-1.839 2.9-.58 0-1.027-.23-1.664-1.004-.496-.601-1.343-1.878-2.832-4.358l-.617-1.028a44.908 44.908 0 0 0-1.255-1.98c.07-.109.141-.224.211-.327 1.12-1.667 2.118-2.602 3.358-2.602zm-10.201.553c1.265 0 2.058.791 2.675 1.446.307.327.737.871 1.234 1.579l-1.02 1.566c-.757 1.163-1.882 3.017-2.837 4.338-1.191 1.649-1.81 1.817-2.486 1.817-.524 0-1.038-.237-1.383-.794-.263-.426-.464-1.13-.464-2.046 0-2.221.63-4.535 1.66-6.088.454-.687.964-1.226 1.533-1.533a2.264 2.264 0 0 1 1.088-.285z"/></svg>',
    instagram: '<svg viewBox="0 0 24 24" aria-hidden="true"><defs><radialGradient id="GID" cx="0.15" cy="1.05" r="1.25"><stop offset="0" stop-color="#FFD600"/><stop offset=".22" stop-color="#FF7A00"/><stop offset=".45" stop-color="#FF0069"/><stop offset=".7" stop-color="#D300C5"/><stop offset="1" stop-color="#7638FA"/></radialGradient></defs><rect x="1" y="1" width="22" height="22" rx="6.4" fill="url(#GID)"/><rect x="5.3" y="5.3" width="13.4" height="13.4" rx="4" fill="none" stroke="#fff" stroke-width="1.9"/><circle cx="12" cy="12" r="3.2" fill="none" stroke="#fff" stroke-width="1.9"/><circle cx="16.4" cy="7.6" r="1.05" fill="#fff"/></svg>',
    facebook: '<svg viewBox="0 0 24 24" aria-hidden="true"><path fill="#0866FF" d="M9.101 23.691v-7.98H6.627v-3.667h2.474v-1.58c0-4.085 1.848-5.978 5.858-5.978.401 0 .955.042 1.468.103a8.68 8.68 0 0 1 1.141.195v3.325a8.623 8.623 0 0 0-.653-.036 26.805 26.805 0 0 0-.733-.009c-.707 0-1.259.096-1.675.309a1.686 1.686 0 0 0-.679.622c-.258.42-.374.995-.374 1.752v1.297h3.919l-.386 2.103-.287 1.564h-3.246v8.245C19.396 23.238 24 18.179 24 12.044c0-6.627-5.373-12-12-12s-12 5.373-12 12c0 5.628 3.874 10.35 9.101 11.647Z"/></svg>',
    whatsapp: `<svg viewBox="0 0 24 24" aria-hidden="true">${WA}</svg>`,
    // API oficial: o mesmo logo com o selo de verificado (azul) no canto.
    whatsapp_oficial: `<svg viewBox="0 0 24 24" aria-hidden="true">${WA}<circle cx="19.2" cy="19.2" r="4.6" fill="#1877F2" stroke="var(--fundo, #fff)" stroke-width="1.4"/><path d="m17.2 19.3 1.4 1.4 2.6-2.7" fill="none" stroke="#fff" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/></svg>`,
    google_ads: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5.2 17.8 12 6.2" stroke="#FBBC04" stroke-width="6.6" stroke-linecap="round" fill="none"/><path d="M12 6.2l6.8 11.6" stroke="#4285F4" stroke-width="6.6" stroke-linecap="round" fill="none"/><circle cx="5.2" cy="17.8" r="3.3" fill="#34A853"/></svg>',
    tiktok: '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="0.5" y="0.5" width="23" height="23" rx="6" fill="#010101"/><g transform="translate(5 4.4) scale(.6)"><path fill="#25F4EE" transform="translate(-.9 -.6)" d="M12.525.02c1.31-.02 2.61-.01 3.91-.02.08 1.53.63 3.09 1.75 4.17 1.12 1.11 2.7 1.62 4.24 1.79v4.03c-1.44-.05-2.89-.35-4.2-.97-.57-.26-1.1-.59-1.62-.93-.01 2.92.01 5.84-.02 8.75-.08 1.4-.54 2.79-1.35 3.94-1.31 1.92-3.58 3.17-5.91 3.21-1.43.08-2.86-.31-4.08-1.03-2.02-1.19-3.44-3.37-3.65-5.71-.02-.5-.03-1-.01-1.49.18-1.9 1.12-3.72 2.58-4.96 1.66-1.44 3.98-2.13 6.15-1.72.02 1.48-.04 2.96-.04 4.44-.99-.32-2.15-.23-3.02.37-.63.41-1.11 1.04-1.36 1.75-.21.51-.15 1.07-.14 1.61.24 1.64 1.82 3.02 3.5 2.87 1.12-.01 2.19-.66 2.77-1.61.19-.33.4-.67.41-1.06.1-1.79.06-3.57.07-5.36.01-4.03-.01-8.05.02-12.07z"/><path fill="#FE2C55" transform="translate(.9 .6)" d="M12.525.02c1.31-.02 2.61-.01 3.91-.02.08 1.53.63 3.09 1.75 4.17 1.12 1.11 2.7 1.62 4.24 1.79v4.03c-1.44-.05-2.89-.35-4.2-.97-.57-.26-1.1-.59-1.62-.93-.01 2.92.01 5.840-.02 8.75-.08 1.4-.54 2.79-1.35 3.94-1.31 1.92-3.58 3.17-5.91 3.21-1.43.08-2.86-.31-4.08-1.03-2.02-1.19-3.44-3.37-3.65-5.71-.02-.5-.03-1-.01-1.49.18-1.9 1.12-3.72 2.58-4.96 1.66-1.44 3.98-2.13 6.15-1.72.02 1.48-.04 2.96-.04 4.44-.99-.32-2.15-.23-3.02.37-.63.41-1.11 1.04-1.36 1.75-.21.51-.15 1.07-.14 1.61.24 1.64 1.82 3.02 3.5 2.87 1.12-.01 2.19-.66 2.77-1.61.19-.33.4-.67.41-1.06.1-1.79.06-3.57.07-5.36.01-4.030-.01-8.05.02-12.07z"/><path fill="#fff" d="M12.525.02c1.31-.02 2.61-.01 3.91-.02.08 1.53.63 3.09 1.75 4.17 1.12 1.11 2.7 1.62 4.24 1.79v4.03c-1.44-.05-2.89-.35-4.2-.97-.57-.26-1.1-.59-1.62-.93-.01 2.92.01 5.84-.02 8.75-.08 1.4-.54 2.79-1.35 3.94-1.31 1.92-3.58 3.17-5.91 3.21-1.43.08-2.86-.31-4.08-1.03-2.02-1.19-3.44-3.37-3.65-5.71-.02-.5-.03-1-.01-1.49.18-1.9 1.12-3.72 2.58-4.96 1.66-1.44 3.98-2.13 6.15-1.72.02 1.48-.04 2.96-.04 4.44-.99-.32-2.15-.23-3.02.37-.63.41-1.11 1.04-1.36 1.75-.21.51-.15 1.07-.14 1.61.24 1.64 1.82 3.02 3.5 2.87 1.12-.01 2.19-.66 2.77-1.61.19-.33.4-.67.41-1.06.1-1.79.06-3.57.07-5.36.01-4.03-.01-8.05.02-12.07z"/></g></svg>',
    youtube: '<svg viewBox="0 0 24 24" aria-hidden="true"><path fill="#fff" d="M9.2 8.2h7v7.6h-7z"/><path fill="#FF0000" d="M23.498 6.186a3.016 3.016 0 0 0-2.122-2.136C19.505 3.545 12 3.545 12 3.545s-7.505 0-9.377.505A3.017 3.017 0 0 0 .502 6.186C0 8.07 0 12 0 12s0 3.93.502 5.814a3.016 3.016 0 0 0 2.122 2.136c1.871.505 9.376.505 9.376.505s7.505 0 9.377-.505a3.015 3.015 0 0 0 2.122-2.136C24 15.93 24 12 24 12s0-3.93-.502-5.814zM9.545 15.568V8.432L15.818 12l-6.273 3.568z"/></svg>',
    site: generico('#106EBE', '<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3c2.5 2.6 3.8 5.6 3.8 9s-1.3 6.4-3.8 9c-2.5-2.6-3.8-5.6-3.8-9S9.5 5.6 12 3Z"/>'),
    indicacao: generico('#D99A00', '<circle cx="9" cy="8" r="3.5"/><path d="M2.5 20v-1.2A4.8 4.8 0 0 1 7.3 14h3.4a4.8 4.8 0 0 1 4.8 4.8V20"/><path d="M15.5 4.6a3.5 3.5 0 0 1 0 6.8M18.5 14.2a4.8 4.8 0 0 1 3 4.4V20"/>'),
    estabelecimento: generico('#12A594', '<path d="M3 9.5 4.6 4h14.8L21 9.5a3 3 0 0 1-6 0 3 3 0 0 1-6 0 3 3 0 0 1-6 0Z"/><path d="M4.5 12.3V20h15v-7.7"/><path d="M10 20v-4.5h4V20"/>'),
    organico: generico('#2F9E5B', '<path d="M12 21v-8.5"/><path d="M12 12.5C12 8 15.2 4.5 21 4.5c0 4.6-3.4 8-9 8Z"/><path d="M12 15c0-3.6-2.8-6.3-8.5-6.3 0 3.6 3 6.3 8.5 6.3Z"/>'),
    outro: generico('#7C7F8C', '<circle cx="12" cy="12" r="9"/><path d="M7.8 12h.01M12 12h.01M16.2 12h.01" stroke-width="3.6"/>'),
    // só no filtro (canal "Link rastreado" e as campanhas), para nenhuma linha ficar com bolinha cinza
    link: generico('#19A0C3', '<path d="M10 14a4.5 4.5 0 0 0 6.4 0l3.2-3.2a4.5 4.5 0 0 0-6.4-6.4l-1 1"/><path d="M14 10a4.5 4.5 0 0 0-6.4 0l-3.2 3.2a4.5 4.5 0 0 0 6.4 6.4l1-1"/>'),
    campanha: generico('#106EBE', '<path d="M3.5 10v4h3l7 4.5v-13l-7 4.5Z"/><path d="M6.5 14l1.2 5.5h2.6"/><path d="M17.5 9a4 4 0 0 1 0 6"/>'),
    desconhecido: generico('#8B8D98', '<circle cx="12" cy="12" r="9"/><path d="M9.4 9.3a2.7 2.7 0 1 1 3.8 2.5c-.8.4-1.2.9-1.2 1.8"/><path d="M12 17h.01" stroke-width="3.4"/>'),
  };
  const NOME_ICONE = {
    meta_ads: 'Anúncio (Meta)', instagram: 'Instagram', facebook: 'Facebook', whatsapp: 'WhatsApp (Não oficial)', whatsapp_oficial: 'WhatsApp (API oficial)', google_ads: 'Google Ads', tiktok: 'TikTok', youtube: 'YouTube', site: 'Site',
    indicacao: 'Indicação', estabelecimento: 'Estabelecimento', outro: 'Outro', desconhecido: 'Sem origem',
  };
  const NOME_EXTRA = { link: 'Link rastreado', campanha: 'Campanha' };
  /** Ícone de cada canal (para o selo do "último toque", que não traz o ícone). */
  const ICONE_DO_CANAL = { anuncio_meta: 'meta_ads', link: 'link', organico: 'outro', indicacao: 'indicacao', outro: 'outro' };
  const CLASSE = { anuncio_meta: 'ra-anuncio', link: 'ra-link', organico: 'ra-organico', indicacao: 'ra-indicacao', outro: 'ra-outro' };
  const NOME_CANAL = { anuncio_meta: 'Anúncio (Meta)', link: 'Link rastreado', organico: 'Outro', indicacao: 'Indicação', outro: 'Outro' };
  const s = { selos: {}, em: 0, buscando: null, filtro: '', canais: [], canaisEm: 0 };

  function estilo() {
    if (document.getElementById('estilo-rastreio')) return;
    const st = document.createElement('style');
    st.id = 'estilo-rastreio';
    st.textContent = CSS;
    document.head.append(st);
  }
  const ui = () => window.Sintonia && window.Sintonia.ui;

  async function carregarSelos(forcar) {
    if (!ui()) return;
    if (!forcar && Date.now() - s.em < 20000) return;
    if (s.buscando) return s.buscando;
    s.buscando = ui().api('/api/rastreio/selos').then((r) => {
      const antes = JSON.stringify(s.selos);
      s.selos = r || {}; s.em = Date.now();
      if (antes !== JSON.stringify(s.selos)) { ui().desenharLista?.(); window.SintoniaTelas.funil?.redesenhar?.(); }
    }).catch(() => {}).finally(() => { s.buscando = null; });
    carregarCanais();
    return s.buscando;
  }
  /* origens-canais: número da loja, @ do Instagram, página do Facebook e conta de anúncios (descrição no filtro) */
  async function carregarCanais() {
    if (Date.now() - s.canaisEm < 300000) return;
    s.canaisEm = Date.now();
    try { const r = await ui().api('/api/rastreio/canais'); s.canais = Array.isArray(r?.canais) ? r.canais : []; } catch { s.canaisEm = 0; }
  }

  /** Ícone da origem: aceita a origem que veio da API ({ icone }) ou o id da conversa (cache dos selos). */
  function iconeEl(x) {
    const ic = (x && typeof x === 'object' ? x.icone : s.selos[x]?.icone) || 'desconhecido';
    const rot = (x && typeof x === 'object' && x.rotulo) || (typeof x === 'string' && s.selos[x]?.rotulo) || '';
    const nome = NOME_ICONE[ic] || NOME_EXTRA[ic] || NOME_ICONE.desconhecido;
    const e = document.createElement('span');
    e.className = `ra-ic ra-ic-${ic}`;
    e.setAttribute('role', 'img');
    e.setAttribute('aria-label', `Origem: ${nome}`);
    e.title = rot && rot !== nome ? `Origem: ${nome} · ${rot}` : `Origem: ${nome}`;
    // id do degradê único por ícone: com o mesmo id repetido, um ícone escondido apagaria a cor dos outros
    const unico = `g${Math.random().toString(36).slice(2, 8)}`;
    e.innerHTML = (SVG_ICONE[ic] || SVG_ICONE.desconhecido).replaceAll('GID', unico); /* SVG fixo do próprio arquivo (nada do servidor) */
    return e;
  }

  function seloEl(id) {
    const x = s.selos[id];
    if (!x || !ui()) return null;
    const e = ui().el('span', { class: `ra-selo ${CLASSE[x.canal] || 'ra-outro'}`, title: `Origem: ${x.rotulo}` }, iconeEl({ icone: x.icone || ICONE_DO_CANAL[x.canal] || 'outro' }), ui().el('span', { text: x.rotulo }));
    return e;
  }

  /** Filtro: '' (todas), 'canal:anuncio_meta', 'campanha:<nome>', 'sem'. */
  function passa(id, _origem, filtro = s.filtro) {
    if (!filtro) return true;
    const x = s.selos[id];
    // "Sem origem" junta a origem desconhecida e a sem selo nenhum.
    if (filtro === 'sem') return !x || (x.icone || 'desconhecido') === 'desconhecido';
    const [tipo, ...resto] = filtro.split(':');
    const v = resto.join(':');
    if (tipo === 'icone') {
      // "icone:whatsapp@<canal>": um número/conta só (quando a empresa tem mais de um)
      const [ic, canal] = v.split('@');
      return (x?.icone || 'desconhecido') === ic && (!canal || x?.canalId === canal);
    }
    if (!x) return false;
    return tipo === 'canal' ? x.canal === v : x.campanha === v;
  }
  function opcoesFiltro() {
    const canais = new Set(); const campanhas = new Set();
    for (const x of Object.values(s.selos)) { canais.add(x.canal); if (x.campanha) campanhas.add(x.campanha); }
    /* origens-canais: embaixo de cada canal, a descrição (número, @, página, conta). Mais de um número/conta: uma linha por canal. */
    const porIcone = (ic) => {
      const ds = s.canais.filter((d) => d.icone === ic);
      if (ds.length > 1 && ds.every((d) => d.canalId)) return ds.map((d) => ({ nome: NOME_ICONE[ic], valor: `icone:${ic}@${d.canalId}`, icone: ic, descricao: d.descricao || '' }));
      return [{ nome: NOME_ICONE[ic], valor: `icone:${ic}`, icone: ic, descricao: ds.map((d) => d.descricao).filter(Boolean).join(' · ') }];
    };
    return [
      { nome: 'Todas as origens', valor: '' },
      ...Object.keys(NOME_ICONE).filter((ic) => ic !== 'desconhecido').flatMap(porIcone),
      /* dono 29/11: sem repetir (ex.: "Indicação" do ícone e do canal) e sem emoji no nome */
      ...[...canais].filter((c) => !Object.values(NOME_ICONE).some((n) => n.trim().toLowerCase() === String(NOME_CANAL[c] || c).trim().toLowerCase())).map((c) => ({ nome: `${NOME_CANAL[c] || c}`, valor: `canal:${c}`, icone: c === 'link' ? 'link' : ICONE_DO_CANAL[c] || 'outro' })),
      ...[...campanhas].sort().map((c) => ({ nome: `Campanha: ${c}`, valor: `campanha:${c}`, icone: 'campanha' })),
      { nome: 'Sem origem', valor: 'sem', icone: 'desconhecido' },
    ];
  }
  /** Botão de filtro (lista de Conversas e CRM). */
  function botaoFiltro(aoMudar) {
    const u = ui();
    const b = u.el('button', { class: 'chip ra-filtro', type: 'button', 'aria-pressed': String(!!s.filtro), title: 'Filtrar por origem ou campanha' });
    const rotulo = () => {
      const o = opcoesFiltro().find((x) => x.valor === s.filtro);
      b.replaceChildren();
      if (o?.icone) b.append(iconeEl({ icone: o.icone }), document.createTextNode(' '));
      b.append(document.createTextNode(s.filtro && o ? o.nome.trim() + (o.descricao ? ` · ${o.descricao}` : '') : 'Origem'));
      b.setAttribute('aria-pressed', String(!!s.filtro));
    };
    rotulo();
    b.addEventListener('click', async () => {
      await carregarSelos(true);
      const sel = u.el('select', { 'aria-label': 'Origem', style: 'position:fixed;opacity:0;pointer-events:none' }, ...opcoesFiltro().map((o) => u.el('option', { value: o.valor, text: o.nome })));
      // Escolha simples e nativa (no celular abre a lista do sistema).
      sel.value = s.filtro;
      document.body.append(sel);
      sel.addEventListener('change', () => { s.filtro = sel.value; rotulo(); aoMudar(); sel.remove(); });
      sel.addEventListener('blur', () => setTimeout(() => sel.remove(), 300));
      if (sel.showPicker) { try { sel.showPicker(); return; } catch {} }
      sel.focus(); sel.click();
    });
    return b;
  }

  // ---------- ficha ----------
  /* origens-canais: por qual número/conta a conversa chegou ("WhatsApp (API oficial) · (71) 99999-0000") */
  function chegouPor(selo) {
    if (!selo?.canalId) return '';
    const d = s.canais.find((x) => x.canalId === selo.canalId);
    // o número não quebra no meio ("(71) 99912-" / "8844")
    const desc = d && /^whatsapp/.test(d.icone) && d.descricao ? d.descricao.replace(/ /g, '\u00a0').replace(/-/g, '\u2011') : d?.descricao;
    return d ? [NOME_ICONE[d.icone], desc].filter(Boolean).join(' · ') : '';
  }
  const quando = (d) => (d ? new Intl.DateTimeFormat('pt-BR', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', timeZone: 'America/Bahia' }).format(new Date(d)) : '—');
  async function ficha(conversa, caixa) {
    const u = ui(); if (!u || !caixa) return;
    estilo();
    await carregarCanais();
    let r;
    try { r = await u.api(`/api/conversas/${conversa.id}/origem`); } catch (x) { caixa.replaceChildren(u.el('h3', { text: 'Origem' }), u.el('div', { class: 'ra-vazio', text: x.message })); return; }
    const el = u.el;
    const o = r.primeiro;
    const cab = el('h3', {}, iconeEl(r.selo || { icone: 'desconhecido' }), 'Origem', o ? seloLivre(r.selo) : null);
    if (!o) {
      caixa.replaceChildren(cab, el('div', { class: 'ra-vazio', text: 'Ainda sem origem identificada. Ela aparece sozinha quando a cliente vem de um anúncio, de um link rastreado ou diz de onde veio ("vim pelo Instagram"). Se souber, marque aqui.' }), marcarOrigem(conversa, caixa, null));
      return;
    }
    const linha = (rot, v) => (v ? [el('dt', { text: rot }), el('dd', { text: v })] : []);
    // aud-telas: rótulo simples, com o nome técnico em letra pequena ao lado (para quem monta os links)
    const linhaT = (rot, tec, v) => (v ? [el('dt', {}, rot, el('small', { class: 'ra-tec', text: tec })), el('dd', { text: v })] : []);
    const filhos = [cab];
    if (o.canal === 'anuncio_meta') {
      /* seguranca-abertura: só endereço http(s) vira link ou imagem (nunca javascript:) */
      const web = (u) => (typeof u === 'string' && /^https?:\/\//i.test(u) ? u : '');
      const img = web(o.anuncioMiniatura) || web(o.anuncioMidiaUrl);
      const urlAnuncio = web(o.anuncioUrl);
      const criativo = el(urlAnuncio ? 'a' : 'div', { class: 'ra-criativo', ...(urlAnuncio ? { href: urlAnuncio, target: '_blank', rel: 'noopener noreferrer', title: 'Abrir o anúncio' } : {}) },
        img ? el('img', { src: img, alt: 'Criativo do anúncio', loading: 'lazy', referrerpolicy: 'no-referrer', onerror: (e) => e.target.replaceWith(el('span', { class: 'ra-sem' }, iconeEl({ icone: 'meta_ads' }))) }) : el('span', { class: 'ra-sem' }, iconeEl({ icone: 'meta_ads' })),
        el('div', {}, el('b', { text: o.anuncioTitulo || o.adNome || 'Anúncio' }), o.anuncioTexto ? el('small', { text: o.anuncioTexto }) : null));
      filhos.push(criativo);
    }
    const dl = el('dl', { class: 'ra-dl' },
      ...linha('Canal', NOME_CANAL[o.canal] || o.canal),
      ...linha('Rede', o.fonte ? ({ loja: 'Estabelecimento', meta: 'Meta', messenger: 'Facebook', whatsapp: 'WhatsApp' }[o.fonte.toLowerCase()] || o.fonte.charAt(0).toUpperCase() + o.fonte.slice(1)) : ''),
      ...linha('Chegou por', chegouPor(r.selo)),
      ...linha('Campanha', o.campaignNome || o.campaignId),
      ...linha('Conjunto', o.adsetNome || o.adsetId),
      ...linha('Anúncio', o.adNome || o.adId),
      ...linha('Link', r.link ? `${r.link.nome} (/l/${r.link.codigo})` : ''),
      ...linha('Código', o.codigo),
      ...linhaT('De onde veio', 'utm_source', o.utmSource), ...linhaT('Tipo', 'utm_medium', o.utmMedium), ...linhaT('Campanha', 'utm_campaign', o.utmCampaign), ...linhaT('Anúncio ou peça', 'utm_content', o.utmContent), ...linhaT('Palavra-chave', 'utm_term', o.utmTerm),
      ...linha('Indicada por', o.indicadoPor),
      ...linha('Detalhe', o.canal !== 'link' ? (o.detalhe === 'Passou na loja' ? 'Estabelecimento' : o.detalhe) : ''),
      ...linha('Clique do anúncio', o.ctwaClid ? 'registrado ✓ (vai para a API de Conversões)' : ''),
      ...linhaT('Clique do anúncio (Meta/Google)', o.fbclid && o.gclid ? 'fbclid · gclid' : o.fbclid ? 'fbclid' : 'gclid', o.fbclid || o.gclid ? 'registrado ✓' : ''),
      ...linha('Chegou em', quando(o.em)),
      ...linha('Quem identificou', o.origemPor === 'automatico' ? 'Automático' : o.origemPor === 'ia' ? 'IA (pela conversa)' : 'Equipe'),
      ...linha('Primeira mensagem', o.primeiraMensagem ? `“${o.primeiraMensagem.slice(0, 140)}”` : ''));
    filhos.push(dl);
    const ul = r.ultimo;
    if (ul && (ul.adId !== o.adId || ul.codigo !== o.codigo || ul.canal !== o.canal)) {
      filhos.push(el('div', { class: 'ra-vazio' }, 'Último toque: ', seloLivre({ canal: ul.canal, rotulo: ul.campaignNome || ul.utmCampaign || ul.anuncioTitulo || ul.detalhe || NOME_CANAL[ul.canal] }), ` em ${quando(ul.em)}`));
    }
    filhos.push(marcarOrigem(conversa, caixa, o));
    caixa.replaceChildren(...filhos);
  }
  // origem-auto: a equipe marca ou corrige a origem (vale mais que o palpite e o automático).
  const OPCOES_ORIGEM = [
    ['anuncio_instagram', 'Anúncio (Meta) no Instagram'], ['anuncio_facebook', 'Anúncio (Meta) no Facebook'],
    ['instagram_bio', 'Bio do Instagram'], ['instagram_direct', 'Direct do Instagram'], ['instagram', 'Instagram (perfil, stories)'],
    ['facebook', 'Facebook (Messenger, página)'], ['google', 'Google'], ['site', 'Site'], ['tiktok', 'TikTok'], ['youtube', 'YouTube'],
    ['indicacao', 'Indicação'], ['loja', 'Estabelecimento'], ['cliente_antiga', 'Cliente antiga'], ['whatsapp', 'WhatsApp direto'],
  ];
  function marcarOrigem(conversa, caixa, o) {
    const u = ui(); const el = u.el;
    const abrir = el('button', { type: 'button', class: 'ra-botao leve', style: 'justify-self:start;min-height:38px;padding:0 14px;font-size:13.5px', text: o ? 'Trocar origem' : 'Marcar origem' });
    const area = el('div', { style: 'display:grid;gap:8px' }, abrir);
    abrir.addEventListener('click', () => {
      const sel = el('select', { 'aria-label': 'De onde a cliente veio', style: 'min-height:40px;border-radius:12px;padding:0 10px;font:inherit;background:var(--painel);color:var(--texto);border:1px solid var(--vidro-borda)' },
        el('option', { value: '', text: 'De onde ela veio?' }), ...OPCOES_ORIGEM.map(([v, t]) => el('option', { value: v, text: t })));
      const quem = el('input', { type: 'text', maxlength: '80', placeholder: 'Quem indicou (opcional)', hidden: '', style: 'min-height:40px;border-radius:12px;padding:0 12px;font:inherit;background:var(--painel);color:var(--texto);border:1px solid var(--vidro-borda)' });
      const salvar = el('button', { type: 'button', class: 'ra-botao', style: 'min-height:40px;font-size:14px', text: 'Salvar' });
      const cancelar = el('button', { type: 'button', class: 'ra-botao leve', style: 'min-height:40px;font-size:14px', text: 'Cancelar' });
      const erro = el('span', { class: 'ra-vazio', role: 'alert' });
      sel.addEventListener('change', () => { quem.hidden = sel.value !== 'indicacao'; });
      cancelar.addEventListener('click', () => ficha(conversa, caixa));
      salvar.addEventListener('click', async () => {
        if (!sel.value) { erro.textContent = 'Escolha de onde ela veio.'; return; }
        salvar.disabled = true;
        try {
          await u.api(`/api/conversas/${conversa.id}/origem`, { method: 'PUT', body: JSON.stringify({ opcao: sel.value, ...(quem.value.trim() ? { indicadoPor: quem.value.trim() } : {}) }), headers: { 'content-type': 'application/json' } });
          await carregarSelos(true);
          ficha(conversa, caixa);
        } catch (x) { erro.textContent = x.message || 'Não deu para salvar agora.'; salvar.disabled = false; }
      });
      area.replaceChildren(sel, quem, el('div', { style: 'display:flex;gap:8px;flex-wrap:wrap' }, salvar, cancelar), erro);
      sel.focus();
    });
    return area;
  }
  function seloLivre(x) {
    const el = ui().el;
    return el('span', { class: `ra-selo ${CLASSE[x.canal] || 'ra-outro'}` }, iconeEl({ icone: x.icone || ICONE_DO_CANAL[x.canal] || 'outro' }), el('span', { text: x.rotulo }));
  }

  // ---------- tela de links rastreados ----------
  const t = { caixa: null, dados: null, erro: '' };
  const NUMERO_CHAVE = 'sintonia.links.numero.';
  const lembrar = (k, v) => { try { localStorage.setItem(k, v); } catch {} };
  const lembrado = (k) => { try { return localStorage.getItem(k) || ''; } catch { return ''; } };
  async function carregarLinks() {
    try { t.dados = await ui().api('/api/rastreio/links'); t.erro = ''; } catch (x) { t.erro = x.message; }
    desenharLinks();
  }
  function desenharLinks() {
    const u = ui(); const el = u.el; if (!t.caixa) return;
    const base = location.origin;
    const form = el('form', { class: 'ra-form', autocomplete: 'off' });
    const campo = (rot, nome, extra = {}) => el('label', { class: extra.largo ? 'ra-largo' : '' }, rot, el(extra.tag || 'input', { name: nome, ...extra.at }, ...(extra.opcoes || [])));
    const rotT = (rot, tec) => el('span', { class: 'ra-rot' }, rot, el('small', { class: 'ra-tec', text: tec })); // aud-telas: sem jargão
    form.append(
      campo('Nome do link', 'nome', { at: { required: '', maxlength: '60', placeholder: 'Ex.: Link Bio Instagram' } }),
      campo('Unidade', 'unidade', { tag: 'select', opcoes: (u.unidadesAtivas ? u.unidadesAtivas().map((x) => [x.id, x.nome]) : Object.entries(u.UNIDADE || {})).map(([v, t]) => el('option', { value: v, text: t })) }),
      campo('WhatsApp da unidade (com DDD)', 'numero', { at: { required: '', inputmode: 'tel', placeholder: '71 99999-9999' } }),
      campo('Código no endereço (opcional)', 'codigo', { at: { maxlength: '40', placeholder: 'bio-insta', pattern: '[a-z0-9][a-z0-9-]{1,39}' } }),
      campo('Mensagem que a cliente envia', 'mensagem', { largo: true, at: { maxlength: '300', value: 'Olá! Vim pelo link e quero saber mais.' } }),
      campo(rotT('De onde veio (ex.: instagram)', 'utm_source'), 'utmSource', { at: { placeholder: 'instagram' } }),
      campo(rotT('Tipo (ex.: bio, stories)', 'utm_medium'), 'utmMedium', { at: { placeholder: 'bio' } }),
      campo(rotT('Campanha', 'utm_campaign'), 'utmCampaign', { at: { placeholder: 'promo-novembro' } }),
      campo(rotT('Anúncio ou peça', 'utm_content'), 'utmContent', { at: { placeholder: 'video-antes-depois' } }),
      el('div', { class: 'ra-largo', style: 'display:flex;gap:10px;align-items:center;flex-wrap:wrap' }, el('button', { class: 'ra-botao', type: 'submit', text: 'Criar link' }), el('span', { class: 'ra-erro', id: 'ra-erro' })));
    const unid = form.elements.unidade; const num = form.elements.numero;
    const preencherNumero = () => { num.value = lembrado(NUMERO_CHAVE + unid.value); };
    unid.addEventListener('change', preencherNumero); preencherNumero();
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const f = new FormData(form); const corpo = {};
      for (const [k, v] of f.entries()) if (String(v).trim()) corpo[k] = String(v).trim();
      try {
        await u.post('/api/rastreio/links', corpo);
        lembrar(NUMERO_CHAVE + corpo.unidade, corpo.numero);
        u.toast('Link criado ✓'); await carregarLinks();
      } catch (x) { form.querySelector('#ra-erro').textContent = x.message; }
    });
    const links = t.dados?.links || [];
    const lista = el('div', { class: 'ra-links' }, ...(links.length ? links.map((l) => {
      const url = `${base}/l/${l.codigo}`;
      const inp = el('input', { readonly: '', value: url, 'aria-label': `Endereço do link ${l.nome}` });
      return el('div', { class: 'ra-item' },
        el('div', { class: 'ra-l1' }, el('b', { text: l.nome }), el('span', { text: [(u.UNIDADE && u.UNIDADE[l.unidade]) || l.unidade, l.utmSource && `De onde veio: ${l.utmSource}`, l.utmCampaign && `Campanha: ${l.utmCampaign}`, l.ativo ? '' : 'desligado'].filter(Boolean).join(' · ') })),
        el('div', { class: 'ra-copia' }, inp, el('button', { class: 'ra-botao leve', type: 'button', text: 'Copiar', onclick: async () => { try { await navigator.clipboard.writeText(url); u.toast('Link copiado'); } catch { inp.select(); } } })),
        el('div', { class: 'ra-numeros' }, el('span', {}, el('b', { text: String(l.cliques) }), 'cliques'), el('span', {}, el('b', { text: String(l.leads) }), 'conversas'), el('span', {}, el('b', { text: l.cliques ? `${Math.round((l.leads / l.cliques) * 100)}%` : '—' }), 'viraram conversa'),
          el('button', { class: 'ra-botao leve', type: 'button', style: 'min-height:36px;padding:0 14px;margin-left:auto', text: l.ativo ? 'Desligar' : 'Ligar', onclick: async () => { try { await u.api(`/api/rastreio/links/${l.id}`, { method: 'PATCH', body: JSON.stringify({ ativo: !l.ativo }) }); carregarLinks(); } catch (x) { u.toast(x.message); } } })));
    }) : [el('div', { class: 'ra-vazio', text: t.erro || 'Nenhum link ainda. Crie o primeiro acima (ex.: o link da bio do Instagram).' })]));
    t.caixa.replaceChildren(el('div', { class: 'ra-tela' },
      /* rotas-celular: título no topo, como nas outras telas (antes a tela começava direto no formulário) */
      el('div', { class: 'ds-cab-tela' }, el('div', { class: 'ds-cab-txt' }, el('h1', { class: 'titulo-grande', text: 'Rastreamento e links' }),
        el('p', { text: 'Links que mostram de onde veio cada cliente: bio do Instagram, anúncio, site.' }))),
      el('section', { class: 'ra-painel', 'aria-label': 'Criar link rastreado' },
        el('h2', {}, 'Criar link', el('small', { text: 'Cada clique ganha um código curto que vai na mensagem do WhatsApp. Quando a cliente envia, a conversa fica ligada ao clique (com os dados do link e do anúncio).' })),
        form,
        el('p', { class: 'ra-dica', html: 'Dica: dá para mudar os dados do link no próprio endereço, e eles valem por cima dos que foram salvos: <code>/l/bio?utm_campaign=black-friday</code>. Nos anúncios da Meta, em “Parâmetros de URL”, use <code>utm_source=meta&amp;utm_campaign={{campaign.name}}&amp;utm_content={{ad.name}}</code>.' })),
      el('section', { class: 'ra-painel', 'aria-label': 'Links' }, el('h2', { text: 'Seus links' }), lista)));
  }

  window.SintoniaTelas.links = {
    async desenhar(caixa) { estilo(); t.caixa = caixa; desenharLinks(); await carregarLinks(); },
  };
  window.SintoniaRastreio = {
    iconeEl, seloEl, passa, botaoFiltro, ficha, carregarSelos, opcoesFiltro, selo: (id) => s.selos[id],
    /** origens-canais: nome de cada origem (Clientes, CRM e relatórios usam os mesmos nomes). */
    nomeIcone: (ic) => NOME_ICONE[ic] || NOME_ICONE.desconhecido,
    /** Filtro de origem da lista de Conversas (o CRM guarda o seu e passa para passa()). */
    filtro: () => s.filtro, definirFiltro: (v) => { s.filtro = v || ''; },
  };
  estilo();
  const iniciar = () => {
    if (!ui()) return setTimeout(iniciar, 300);
    // O filtro de origem da lista fica no botão "Filtros" (app.html), não numa pílula solta.
    carregarSelos(true);
    setInterval(() => carregarSelos(false), 20000);
  };
  iniciar();
})();
