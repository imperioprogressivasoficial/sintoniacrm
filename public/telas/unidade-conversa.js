/* unidade-cliente (dono 29/11): a unidade da conversa segue a cliente, não o chip.
 * - Conversa que chega por um número sem amarra nasce "Sem unidade" (todas as unidades veem e podem pegar) e passa
 *   para a unidade da cliente quando ela escolhe (a IA liga), quando agenda ou quando a equipe troca aqui.
 * - Lista: selo discreto "Sem unidade" antes da prévia (gancho .item(c, linha) em desenharLista).
 * - Topo da conversa aberta: "Sem unidade ▾" / "Sumaré ▾" ao lado da etapa, que abre o menu para trocar (gancho .topo(c)).
 * - Ficha: a linha "Unidade" vira uma escolha (gancho .ficha(c) em desenharFicha).
 * Troca: POST /api/conversas/:id/unidade { unidade } ('' = Sem unidade). Quem deixa de ver a conversa (outra unidade)
 * volta para a lista com um aviso. Só aparece com 2 ou mais unidades ativas. Texto do servidor por textContent. Estilos .unc-.
 */
(() => {
  const ui = () => window.Sintonia && window.Sintonia.ui;
  const SETA = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m7 10 5 5 5-5"/></svg>';
  const PINO = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 21s-7-6.2-7-11.5a7 7 0 0 1 14 0C19 14.8 12 21 12 21Z"/><circle cx="12" cy="9.5" r="2.5"/></svg>';

  const CSS = `
  .item .unc-selo { display: inline-flex; align-items: center; gap: 3px; margin-right: 6px; padding: 0 6px; height: 17px; border-radius: 999px; vertical-align: 1px;
    font-size: 11px; font-weight: 600; color: #106ebe; background: rgba(16,110,190,.09); box-shadow: inset 0 0 0 1px rgba(16,110,190,.22); white-space: nowrap; }
  html[data-tema="escuro"] .item .unc-selo { color: #7cc0ff; background: rgba(58,160,255,.14); box-shadow: inset 0 0 0 1px rgba(58,160,255,.3); }
  .item .unc-selo svg { width: 11px; height: 11px; }

  .unc-sel { appearance: none; border: 0; margin: 0; font: inherit; background: none; box-sizing: border-box; display: inline-flex; align-items: center; gap: 4px; padding: 0; border-radius: 6px; cursor: pointer;
    color: var(--sub); font-size: 13px; font-weight: 500; min-width: 0; max-width: 100%; }
  .unc-sel b { font-weight: 500; color: inherit; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .unc-sel svg { width: 13px; height: 13px; flex: none; }
  .unc-sel .unc-pino { width: 13px; height: 13px; display: inline-grid; }
  .unc-sel.sem { color: #106ebe; }
  html[data-tema="escuro"] .unc-sel.sem { color: #7cc0ff; }
  .unc-sel:focus-visible { outline: 2px solid #106ebe; outline-offset: 2px; }
  .unc-sel[aria-busy="true"] { opacity: .55; pointer-events: none; }
  .chat-topo .quem .unc-sel { flex: 0 0 auto; }
  /* o topo estiliza ".quem b" (nome) e ".quem span" (linha de baixo): aqui volta a ser o texto pequeno da unidade */
  .chat-topo .quem .unc-sel b { display: inline; font-size: 13px; font-weight: 500; color: inherit; letter-spacing: 0; }
  .chat-topo .quem .unc-sel .unc-pino { display: inline-grid; color: inherit; }
  @media (max-width: 760px) { .chat-topo .quem .unc-sel { font-size: 12px; gap: 3px; } .chat-topo .quem .unc-sel b { font-size: 12px !important; } .chat-topo .quem .unc-sel .unc-pino { display: none; } .chat-topo .quem .unc-sel > svg:last-child { display: none; } }

  .unc-menu { position: fixed; z-index: 90; min-width: 220px; max-width: calc(100vw - 32px); max-height: calc(100vh - 32px); overflow-y: auto; padding: 6px; border-radius: 16px; background: #fff;
    border: 1px solid var(--vidro-borda, rgba(13,34,64,.12)); box-shadow: 0 18px 40px rgba(13,34,64,.18); display: grid; gap: 2px; }
  html[data-tema="escuro"] .unc-menu { background: #13253f; }
  .unc-menu h4 { margin: 4px 10px 2px; font-size: 11.5px; font-weight: 700; color: var(--sub); text-transform: uppercase; letter-spacing: .06em; }
  .unc-menu p { margin: 0 10px 6px; font-size: 12.5px; color: var(--sub); line-height: 1.35; }
  .unc-menu button { appearance: none; border: 0; margin: 0; font: inherit; background: none; text-align: left; display: flex; align-items: center; gap: 10px; min-height: 42px; padding: 0 10px; border-radius: 10px; cursor: pointer; font-size: 14.5px; color: var(--texto); }
  .unc-menu button svg { width: 16px; height: 16px; color: var(--sub); flex: none; }
  .unc-menu button:hover, .unc-menu button:focus-visible { background: var(--vidro-item, rgba(127,127,127,.1)); }
  .unc-menu button[aria-checked="true"] { font-weight: 700; }
  .unc-menu button[aria-checked="true"]::after { content: "✓"; margin-left: auto; color: #106ebe; }
  html[data-tema="escuro"] .unc-menu button[aria-checked="true"]::after { color: #0ffcbe; }
  .unc-menu .unc-sub { font-size: 12px; color: var(--sub); font-weight: 400; margin-left: auto; }

  #f-unidade .unc-escolha { font: inherit; font-size: 14px; color: var(--texto); background: var(--vidro-item, rgba(127,127,127,.08)); border: 1px solid var(--vidro-borda, rgba(13,34,64,.14)); border-radius: 10px; padding: 6px 28px 6px 10px; max-width: 100%;
    appearance: none; background-image: linear-gradient(45deg, transparent 50%, currentColor 50%), linear-gradient(135deg, currentColor 50%, transparent 50%); background-position: calc(100% - 14px) 52%, calc(100% - 9px) 52%; background-size: 5px 5px; background-repeat: no-repeat; }
  html[data-tema="escuro"] #f-unidade .unc-escolha { color: #e8eef7; background-color: rgba(255,255,255,.06); border-color: rgba(255,255,255,.14); }
  #f-unidade .unc-escolha:focus-visible { outline: 2px solid #106ebe; outline-offset: 2px; }
  `;
  const estilo = document.createElement('style'); estilo.id = 'estilo-unidade-conversa'; estilo.textContent = CSS; document.head.append(estilo);
  const h = (tag, cls, txt) => { const e = document.createElement(tag); if (cls) e.className = cls; if (txt != null) e.textContent = txt; return e; };

  const ativas = () => (ui()?.unidadesAtivas?.() || []);
  const varias = () => ativas().length > 1;
  const nome = (id) => (id ? (ui()?.UNIDADE?.[id] || id) : 'Sem unidade');

  /* ---------- lista: selo "Sem unidade" ---------- */
  function item(c, linha) {
    linha.querySelector('.unc-selo')?.remove();
    return; /* dono 29/11: não mostrar "Sem unidade" na lista */
    const pv = linha.querySelector('.l2 .previa'); if (!pv) return;
    const s = h('span', 'unc-selo'); s.insertAdjacentHTML('beforeend', PINO); s.append(document.createTextNode('Sem unidade'));
    s.title = 'A cliente ainda não escolheu a unidade: todas as unidades veem esta conversa.';
    pv.prepend(s);
  }

  /* ---------- trocar ---------- */
  async function trocar(c, unidade, gatilho) {
    const u = ui(); if (!u || unidade === (c.unidade || '')) return;
    gatilho?.setAttribute('aria-busy', 'true');
    try {
      const r = await u.post(`/api/conversas/${c.id}/unidade`, { unidade });
      if (r && r.visivel === false) {
        u.toast(`Conversa passada para ${nome(unidade)}. Ela sai da sua lista.`);
        u.fecharConversa?.();
      } else u.toast(`Unidade: ${nome(unidade)}`);
      await u.atualizar?.();
    } catch (err) {
      u.toast(err.message || 'Não deu para trocar a unidade.');
      if (gatilho?.tagName === 'SELECT') gatilho.value = c.unidade || '';
    } finally { gatilho?.removeAttribute('aria-busy'); }
  }

  /* ---------- topo da conversa aberta ---------- */
  let aberta = null;
  function topo(c) {
    aberta = c || null;
    const quem = document.getElementById('abrir-ficha');
    const chave = c && varias() ? [c.id, c.unidade || '', ativas().map((x) => x.id + x.nome).join(',')].join('|') : '';
    const ja = quem?.querySelector('.unc-sel');
    const antes = quem?.querySelector('.enc-sel') || document.getElementById('c-nome');
    if (chave && ja && ja.dataset.chave === chave && ja.previousElementSibling === antes) return; /* nada mudou: não perde o foco */
    ja?.remove();
    return; /* dono 29/11: não mostrar a unidade ("Sem unidade ▾") no topo da conversa; a troca fica na ficha */
    const s = h('button', 'unc-sel' + (c.unidade ? '' : ' sem')); s.type = 'button'; s.dataset.chave = chave;
    const pino = h('span', 'unc-pino'); pino.innerHTML = PINO;
    s.append(pino, h('b', '', nome(c.unidade))); s.insertAdjacentHTML('beforeend', SETA);
    s.setAttribute('aria-haspopup', 'menu'); s.setAttribute('aria-label', `Unidade: ${nome(c.unidade)}. Toque para trocar`);
    s.addEventListener('click', (ev) => { ev.stopPropagation(); abrirMenu(s, c); });
    s.addEventListener('keydown', (ev) => ev.stopPropagation()); /* Enter/Espaço não abrem a ficha */
    /* depois da etapa (etapa-na-conversa); sem etapa, logo abaixo do nome */
    const etapa = quem.querySelector('.enc-sel');
    quem.classList.add('enc-q');
    if (etapa) etapa.after(s); else { s.classList.add('primeiro'); document.getElementById('c-nome')?.after(s); }
  }

  function abrirMenu(botao, c) {
    document.querySelector('.unc-menu')?.remove();
    const menu = h('div', 'unc-menu'); menu.setAttribute('role', 'menu');
    menu.append(h('h4', '', 'Unidade da conversa'), h('p', '', 'A equipe da unidade escolhida passa a ver e atender esta cliente.'));
    const opcao = (id, rotulo, sub) => {
      const b = h('button'); b.type = 'button'; b.setAttribute('role', 'menuitemradio'); b.setAttribute('aria-checked', String((c.unidade || '') === id));
      b.innerHTML = PINO; b.append(h('span', '', rotulo)); if (sub) b.append(h('span', 'unc-sub', sub));
      b.addEventListener('click', () => { fechar(); trocar(c, id, botao); });
      return b;
    };
    menu.append(opcao('', 'Sem unidade', 'todas veem'), ...ativas().map((x) => opcao(x.id, x.nome)));
    document.body.append(menu);
    const r = botao.getBoundingClientRect();
    menu.style.left = Math.max(16, Math.min(r.left, innerWidth - menu.offsetWidth - 16)) + 'px';
    menu.style.top = Math.max(16, Math.min(r.bottom + 6, innerHeight - menu.offsetHeight - 16)) + 'px';
    const fora = (ev) => { if (!menu.contains(ev.target)) fechar(); };
    const esc = (ev) => { if (ev.key === 'Escape') { fechar(); botao.focus(); } };
    function fechar() { menu.remove(); document.removeEventListener('pointerdown', fora, true); document.removeEventListener('keydown', esc); }
    setTimeout(() => { document.addEventListener('pointerdown', fora, true); document.addEventListener('keydown', esc); });
    menu.querySelector('[aria-checked="true"]')?.focus();
  }

  /* ---------- ficha: escolha da unidade ---------- */
  function ficha(c) {
    const alvo = document.getElementById('f-unidade'); if (!alvo || !c) return;
    if (!varias()) { alvo.textContent = nome(c.unidade); return; }
    const sel = h('select', 'unc-escolha'); sel.setAttribute('aria-label', 'Unidade da conversa');
    const opt = (id, rotulo) => { const o = h('option', '', rotulo); o.value = id; return o; };
    sel.append(opt('', 'Sem unidade (todas veem)'), ...ativas().map((x) => opt(x.id, x.nome)));
    /* unidade desativada que a conversa ainda tem: aparece para não sumir */
    if (c.unidade && !ativas().some((x) => x.id === c.unidade)) sel.append(opt(c.unidade, nome(c.unidade)));
    sel.value = c.unidade || '';
    sel.addEventListener('change', () => trocar(c, sel.value, sel));
    alvo.replaceChildren(sel);
  }

  addEventListener('unidades', () => { if (aberta) topo(aberta); });
  window.SintoniaUnidadeConversa = { item, topo, ficha, trocar };
})();
