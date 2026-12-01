/* nota-lead (dono 30/11, modelo 4 "Chama e gelo"): a nota do lead e o próximo passo, dados pela IA.
 * - Lista de Conversas: só um ícone pequeno no cantinho da foto (chama = quente, termômetro = morno, floco = frio).
 *   dono 01/12: morno é TERMÔMETRO (não fogo); o calor segue a régua da data em que a cliente quer (src/nota-lead/temperatura.ts).
 * - Pipeline: o mesmo ícone na foto, a palavra "Quente/Morno/Frio" no topo do cartão e o próximo passo como caixinha
 *   de marcar ("Próximo passo · hoje"). Marcar = Feito (some).
 * - Conversa aberta: "Quente · quer agendar" debaixo do nome e a faixa fixa "Próximo passo: …" com o botão Feito.
 * - Inteligência › Comportamento: cartão "Nota do lead" (liga/desliga, onde aparece, limites, avaliações por dia, modelo,
 *   calor básico sem IA).
 * Dados: c.nota / cartao.nota = { nota, calor, motivo, passo, quando, origem } (servidor, src/nota-lead). Sem nota, nada.
 * Texto da IA entra sempre por textContent; os desenhos são fixos daqui. Estilos com prefixo .nl-.
 * Ganchos: SintoniaNotaLead.item(c, linha), .topo(c), .cartao(no, cartao, tipo), .cartaoConfig(ui), .ativo(onde).
 */
(() => {
  const ui = () => window.Sintonia && window.Sintonia.ui;
  const NOME = { quente: 'Quente', morno: 'Morno', frio: 'Frio' };
  const PATH_CHAMA = 'M12 21.5c4.1 0 7-2.8 7-6.7 0-3.6-2.4-5.7-3.9-8.8-.5 2.1-1.5 3.3-2.8 3.9.3-2.9-.9-6-3.6-7.9.2 3.6-3.7 6-3.7 11.4 0 4.6 2.9 8.1 7 8.1Z';
  const SVG = {
    quente: `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${PATH_CHAMA}" fill="currentColor"/><path d="M12 19.5c1.9 0 3.2-1.2 3.2-3 0-1.7-1.2-2.6-1.9-4-.3 1-.8 1.5-1.4 1.8.1-1.3-.5-2.7-1.7-3.5 0 1.6-1.7 2.7-1.7 5.2 0 2.1 1.6 3.5 3.5 3.5Z" fill="#fff" opacity=".55"/></svg>`,
    /* dono 01/12: termômetro (traço 1.8, pontas arredondadas) */
    morno: '<svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M14.5 13.8V5a2.5 2.5 0 0 0-5 0v8.8a4.5 4.5 0 1 0 5 0Z"/><path d="M12 9v7"/><circle cx="12" cy="17" r="1.6" fill="currentColor"/></svg>',
    frio: '<svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3v18M4.2 7.5l15.6 9M4.2 16.5l15.6-9M9.6 4.6 12 6.1l2.4-1.5M9.6 19.4 12 17.9l2.4 1.5M3.9 10.6l2.5-.1.1-2.5M20.1 13.4l-2.5.1-.1 2.5M3.9 13.4l2.5.1.1 2.5M20.1 10.6l-2.5-.1-.1-2.5"/></svg>',
    fixar: '<svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M9 4h6l-1 5 3 3v2H7v-2l3-3-1-5Z"/><path d="M12 14v6"/></svg>',
    check: '<svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="m5 12.5 4.5 4.5L19 7.5"/></svg>',
  };

  const CSS = `
  :root { --nl-quente: #e5484d; --nl-morno: #f08c00; --nl-frio: #3a8dde; }
  html[data-tema="escuro"] { --nl-quente: #ff6b6f; --nl-morno: #ffa733; --nl-frio: #63aef0; }
  .nl-cor-quente { --nl: var(--nl-quente); } .nl-cor-morno { --nl: var(--nl-morno); } .nl-cor-frio { --nl: var(--nl-frio); }
  /* ícone no cantinho da foto (não ocupa espaço na linha) */
  .avatar.nl-av { position: relative; overflow: visible !important; }
  /* sem o corte da foto, o boneco e a foto continuam redondos */
  .avatar.nl-av > svg, .avatar.nl-av > img { clip-path: circle(50%); }
  .nl-marca { position: absolute; left: -4px; top: -3px; /* dono 01/12: foguinho no canto de cima, à esquerda */ width: 40%; height: 40%; min-width: 17px; min-height: 17px; max-width: 22px; max-height: 22px; border-radius: 50%;
    background: var(--nl-fundo, #fff); display: grid; place-items: center; box-shadow: 0 1px 4px rgba(13,34,64,.22); color: var(--nl); pointer-events: none; z-index: 1; }
  html[data-tema="escuro"] .nl-marca { --nl-fundo: #13253f; box-shadow: 0 1px 4px rgba(0,0,0,.45), 0 0 0 1px rgba(255,255,255,.08); }
  .nl-marca svg { width: 72%; height: 72%; display: block; }
  /* palavra com a chama (topo do cartão do Pipeline) */
  .nl-palavra { display: inline-flex; align-items: center; gap: 4px; flex: none; color: var(--nl); font-weight: 700; font-size: 12.5px; line-height: 1; white-space: nowrap; }
  .nl-palavra svg { width: 15px; height: 15px; flex: none; }
  /* caixinha do próximo passo (Pipeline) */
  .nl-passo { all: unset; box-sizing: border-box; cursor: pointer; display: flex; align-items: center; gap: 10px; width: 100%; padding: 8px 10px; margin-top: 8px; border-radius: 14px;
    border: 1.5px dashed var(--linha, rgba(13,34,64,.16)); text-align: left; }
  html[data-tema="escuro"] .nl-passo { border-color: rgba(255,255,255,.2); }
  html[data-tema="escuro"] .nl-passo .nl-caixa { border-color: rgba(255,255,255,.55); }
  .nl-passo:hover { border-color: color-mix(in srgb, var(--marca-azul, #106ebe) 45%, transparent); }
  .nl-passo:focus-visible { outline: 2px solid var(--marca-azul, #106ebe); outline-offset: 2px; }
  .nl-passo .nl-caixa { width: 20px; height: 20px; border-radius: 6px; border: 1.8px solid var(--sub, #5b6b80); flex: none; display: grid; place-items: center; color: #fff; }
  .nl-passo .nl-caixa svg { width: 14px; height: 14px; opacity: 0; }
  .nl-passo.feito .nl-caixa { background: var(--marca-azul, #106ebe); border-color: var(--marca-azul, #106ebe); }
  .nl-passo.feito .nl-caixa svg { opacity: 1; }
  .nl-passo.feito b { text-decoration: line-through; color: var(--sub); }
  .nl-passo .nl-txt { display: grid; min-width: 0; }
  .nl-passo small { font-size: 12px; color: var(--sub, #5b6b80); line-height: 1.3; }
  .nl-passo b { font-size: 13px; font-weight: 700; color: var(--texto); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; line-height: 1.35; }
  .fn-cartao .nl-passo { margin-top: 6px; padding: 6px 8px; border-radius: 12px; gap: 8px; }
  .fn-cartao .nl-passo .nl-caixa { width: 18px; height: 18px; border-radius: 5px; }
  .fn-cartao .nl-passo small { font-size: 11.5px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .fn-cartao .nl-passo b { font-size: 12.5px; white-space: normal; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; }
  .fn-nome.nl-com { display: flex; align-items: center; gap: 6px; } .fn-nome.nl-com > span:first-child { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; flex: 1; }
  .fn-nome .nl-palavra { margin-left: auto; font-size: 12px; }
  .fn-nome .nl-palavra svg { width: 14px; height: 14px; }
  .fc-g0 .nl-palavra, .fc-c0 .nl-palavra { margin-right: 6px; font-size: 13px; }
  /* modo Foco (celular): a carta tem altura fixa, o passo vai numa linha só */
  .fc-carta .nl-passo { margin-top: 0; flex: none; padding: 7px 10px; gap: 8px; border-radius: 12px; }
  .fc-carta .nl-passo .nl-txt { display: block; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 13px; }
  .fc-carta .nl-passo small { font-size: 12.5px; } .fc-carta .nl-passo small::after { content: ": "; }
  .fc-carta .nl-passo b { display: inline; }
  .fc-carta .nl-passo .nl-caixa { width: 18px; height: 18px; border-radius: 5px; }
  .fc-carta .fc-msg { min-height: 64px; }
  .fc-c0:has(.nl-palavra) .fc-etq { display: block; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .fc-c0 > div:has(.nl-palavra) { flex: none; }
  /* topo da conversa: "Quente · quer agendar" */
  /* dono 01/12: no topo da conversa fica só o foguinho na foto, sem a palavra (Quente/Morno/Frio) */
  .chat-topo .quem .nl-topo { display: none !important; }
  .chat-topo .quem .nl-topo { display: inline-flex; align-items: center; gap: 4px; min-width: 0; max-width: 100%; font-size: 13px; font-weight: 600; color: var(--nl); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .chat-topo .quem .nl-topo span { overflow: hidden; text-overflow: ellipsis; }
  .chat-topo .quem .nl-topo svg { width: 14px; height: 14px; flex: none; }
  .chat-topo .quem .nl-topo .nl-motivo { margin-left: -4px; flex: 0 1 auto; min-width: 0; }
  /* celular: o topo é estreito; fica só "Quente" (o motivo está no título do ícone e na faixa) */
  @media (max-width: 760px) { .chat-topo .quem .nl-topo { font-size: 12px; } .chat-topo .quem .nl-topo svg { width: 13px; height: 13px; } .chat-topo .quem .nl-topo .nl-motivo { display: none; } }
  /* faixa fixa do próximo passo, logo abaixo do topo */
  .nl-faixa { display: flex; align-items: center; gap: 10px; padding: 8px 12px 8px 14px; border-bottom: 1px solid var(--vidro-borda, var(--linha)); background: var(--vidro-fundo, var(--painel, #fff)); position: relative; z-index: 2; }
  .nl-faixa[hidden] { display: none; }
  .nl-faixa > i { display: grid; place-items: center; width: 24px; height: 24px; flex: none; color: var(--marca-azul, #106ebe); }
  html[data-tema="escuro"] .nl-faixa > i { color: #3aa0ff; }
  .nl-faixa > i svg { width: 20px; height: 20px; }
  .nl-faixa .nl-txt { display: grid; min-width: 0; flex: 1; }
  .nl-faixa small { font-size: 12px; color: var(--sub); line-height: 1.3; }
  .nl-faixa b { font-size: 14px; font-weight: 700; color: var(--texto); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; line-height: 1.35; }
  .nl-feito { all: unset; cursor: pointer; flex: none; display: inline-flex; align-items: center; gap: 6px; min-height: 34px; padding: 0 14px; border-radius: 999px; font-size: 13.5px; font-weight: 600;
    color: var(--marca-azul, #106ebe); background: color-mix(in srgb, var(--marca-azul, #106ebe) 10%, transparent); }
  html[data-tema="escuro"] .nl-feito { color: #7cc2ff; background: rgba(58,160,255,.14); }
  .nl-feito:hover { background: color-mix(in srgb, var(--marca-azul, #106ebe) 16%, transparent); }
  .nl-feito:focus-visible { outline: 2px solid var(--marca-azul, #106ebe); outline-offset: 2px; }
  .nl-feito svg { width: 16px; height: 16px; }
  .nl-feito[aria-busy="true"] { opacity: .6; pointer-events: none; }
  /* cartão da configuração (Inteligência › Comportamento) */
  .nl-cfg-corpo[hidden] { display: none; }
  .nl-cfg-linha { display: flex; align-items: center; justify-content: space-between; gap: 12px; padding: 10px 14px; border-top: 1px solid var(--linha); font-size: 14px; }
  .nl-cfg-linha > span { min-width: 0; }
  .nl-cfg-linha small { display: block; color: var(--sub); font-size: 12.5px; margin-top: 2px; line-height: 1.35; }
  .nl-cfg-linha select { flex: none; height: 36px; border-radius: 10px; border: 1px solid var(--linha); background: var(--fundo); color: var(--texto); padding: 0 8px; font: inherit; font-size: 14px; max-width: 52%; }
  .nl-cfg-tit { padding: 12px 14px 2px; font-size: 12px; font-weight: 700; letter-spacing: .05em; text-transform: uppercase; color: var(--sub); }
  .nl-cfg-icones { display: inline-flex; gap: 4px; vertical-align: -3px; margin-left: 6px; }
  .nl-cfg-icones i { width: 16px; height: 16px; display: inline-grid; color: var(--nl); }
  .nl-cfg-icones svg { width: 16px; height: 16px; }
  `;
  if (!document.getElementById('nl-css')) document.head.append(Object.assign(document.createElement('style'), { id: 'nl-css', textContent: CSS }));

  const h = (tag, cls, txt) => { const e = document.createElement(tag); if (cls) e.className = cls; if (txt != null) e.textContent = txt; return e; };
  const valida = (n) => n && Object.prototype.hasOwnProperty.call(NOME, n.calor);

  /* ---------- configuração (o que aparece onde) ---------- */
  let cfg = null; let cfgEm = 0; let pedindo = null; let iaLigada = null;
  function carregar(forcar) {
    if (pedindo || (!forcar && cfg && Date.now() - cfgEm < 60_000)) return pedindo;
    const u = ui(); if (!u?.api || !u.estado?.eu) return null;
    pedindo = u.api('/api/nota-lead/config').then((r) => {
      const novo = JSON.stringify(r.config); const mudou = novo !== JSON.stringify(cfg);
      cfg = r.config; iaLigada = r.iaLigada; cfgEm = Date.now(); if (mudou) refazer();
      return r;
    }).catch(() => { cfgEm = Date.now(); }).finally(() => { pedindo = null; });
    return pedindo;
  }
  /** A nota aparece neste lugar ('lista' | 'pipeline' | 'conversa')? Sem a configuração ainda: não (evita piscar). */
  function ativo(onde) { carregar(); return Boolean(cfg && cfg.ligado && (!onde || cfg[onde])); }

  /* origem-temperatura: "responde em ~5 min" e de onde veio (regra ou IA) no título do ícone */
  const tempo = (m) => (m < 60 ? `${Math.max(1, Math.round(m))} min` : m < 2880 ? `${Math.round(m / 60)} h` : `${Math.round(m / 1440)} dias`);
  /* dono 01/12: o motivo curto da régua da data ("quer para amanhã", "sem data ainda", "sem responder há 3 dias") */
  function rotulo(n) {
    return [NOME[n.calor], n.motivo, n.origem === 'ia' ? 'nota da IA' : ''].filter(Boolean).join(' · ');
  }

  function marca(n) {
    const s = h('span', 'nl-marca nl-cor-' + n.calor);
    s.setAttribute('role', 'img'); s.setAttribute('aria-label', rotulo(n)); s.title = rotulo(n);
    s.innerHTML = SVG[n.calor]; /* desenho fixo daqui */
    return s;
  }
  function palavra(n) {
    const s = h('span', 'nl-palavra nl-cor-' + n.calor); s.title = rotulo(n);
    s.innerHTML = SVG[n.calor]; s.append(h('span', '', NOME[n.calor]));
    return s;
  }
  function porNaFoto(av, n) {
    if (!av) return;
    av.querySelector(':scope > .nl-marca')?.remove();
    if (!n) { av.classList.remove('nl-av'); return; }
    av.classList.add('nl-av'); av.append(marca(n));
  }
  const notaDe = (c) => {
    if (!c) return null;
    if (c.nota !== undefined) return valida(c.nota) ? c.nota : null;
    const l = ui()?.estado?.conversas?.find?.((x) => x.id === c.id);
    return l && valida(l.nota) ? l.nota : null;
  };

  /* ---------- Feito ---------- */
  async function marcarFeito(conversaId) {
    const u = ui(); if (!u) return false;
    try {
      await u.post(`/api/conversas/${conversaId}/proximo-passo/feito`, {});
      /* some na hora em todo lugar (a próxima atualização confirma) */
      for (const c of [...(u.estado?.conversas || []), u.estado?.detalhe?.conversa].filter(Boolean)) if (c.id === conversaId && c.nota) c.nota = { ...c.nota, passo: null, quando: null };
      return true;
    } catch (x) { u.toast?.(x.message || 'Não deu para marcar agora.'); return false; }
  }

  /* ---------- lista ---------- */
  function item(c, linha) {
    const av = linha.querySelector(':scope > .avatar');
    porNaFoto(av, ativo('lista') ? notaDe(c) : null);
  }

  /* ---------- Pipeline ---------- */
  function caixaPasso(n, conversaId, aoFazer) {
    const b = h('button', 'nl-passo'); b.type = 'button';
    b.setAttribute('role', 'checkbox'); b.setAttribute('aria-checked', 'false');
    b.setAttribute('aria-label', `Próximo passo: ${n.passo}. Marcar como feito`);
    const cx = h('span', 'nl-caixa'); cx.innerHTML = SVG.check;
    const t = h('span', 'nl-txt'); t.append(h('small', '', 'Próximo passo' + (n.quando ? ` · ${n.quando}` : '')), h('b', '', n.passo));
    b.append(cx, t);
    const parar = (e) => e.stopPropagation();
    b.addEventListener('pointerdown', parar); b.addEventListener('keydown', parar);
    b.addEventListener('click', async (e) => {
      e.stopPropagation(); e.preventDefault();
      if (b.classList.contains('feito')) return;
      b.classList.add('feito'); b.setAttribute('aria-checked', 'true');
      if (await marcarFeito(conversaId)) { aoFazer?.(); setTimeout(() => b.remove(), 450); }
      else { b.classList.remove('feito'); b.setAttribute('aria-checked', 'false'); }
    });
    return b;
  }
  /** tipo: 'pc' (cartão do quadro), 'grande' (celular, "próximo a atender") ou 'pequeno' (lista do celular). */
  function cartao(no, c, tipo) {
    if (!no || !c) return no;
    no._nlCartao = { c, tipo }; /* para redesenhar quando a configuração chegar ou mudar */
    no.querySelectorAll('.nl-palavra, .nl-passo').forEach((x) => x.remove());
    no.querySelector('.fn-nome.nl-com')?.classList.remove('nl-com');
    const n = ativo('pipeline') && valida(c.nota) ? c.nota : null;
    porNaFoto(no.querySelector('.avatar'), n);
    if (!n || tipo === 'pequeno') return no;
    const limpar = () => { if (c.nota) c.nota = { ...c.nota, passo: null, quando: null }; };
    if (tipo === 'grande') {
      const topo = no.querySelector('.fc-g0 > div, .fc-c0 > div'); if (topo) topo.prepend(palavra(n));
      const passo = n.passo ? caixaPasso(n, c.conversaId, limpar) : null;
      if (passo) { const balao = no.querySelector('.fc-balao, .fc-msg'); balao ? balao.after(passo) : no.append(passo); }
      return no;
    }
    const nome = no.querySelector('.fn-nome');
    if (nome) { nome.classList.add('nl-com'); nome.append(palavra(n)); }
    if (n.passo) { const pe = no.querySelector('.fn-pe'); const passo = caixaPasso(n, c.conversaId, limpar); pe ? pe.before(passo) : no.querySelector('.fn-corpo')?.append(passo); }
    return no;
  }

  /* ---------- conversa aberta ---------- */
  let abertaId = null;
  function topo(c) {
    abertaId = c?.id || null;
    const n = c && ativo('conversa') ? notaDe(c) : null;
    porNaFoto(document.getElementById('c-avatar'), n);
    const quem = document.getElementById('abrir-ficha');
    const chave = n ? [c.id, n.calor, n.motivo, n.nota].join('|') : '';
    const ja = quem?.querySelector('.nl-topo');
    if (!ja || ja.dataset.chave !== chave) {
      ja?.remove();
      if (n && quem) {
        const s = h('span', 'nl-topo nl-cor-' + n.calor); s.dataset.chave = chave; s.title = rotulo(n);
        s.innerHTML = SVG[n.calor]; s.append(h('span', '', NOME[n.calor]));
        if (n.motivo) s.append(h('span', 'nl-motivo', ` · ${n.motivo}`));
        const depois = quem.querySelector('.enc-sel') || document.getElementById('c-nome');
        depois ? depois.after(s) : quem.append(s);
      }
    }
    faixa(c, n);
  }
  function faixa(c, n) {
    const cab = document.querySelector('#chat-aberto .chat-topo'); if (!cab) return;
    let f = document.getElementById('nl-faixa');
    if (!n || !n.passo) { if (f) f.hidden = true; return; }
    const chave = [c.id, n.passo, n.quando].join('|');
    if (f && !f.hidden && f.dataset.chave === chave) return;
    if (!f) { f = h('div', 'nl-faixa'); f.id = 'nl-faixa'; f.setAttribute('role', 'region'); f.setAttribute('aria-label', 'Próximo passo'); }
    if (cab.nextElementSibling !== f) cab.after(f);
    f.dataset.chave = chave; f.hidden = false;
    const ic = h('i'); ic.innerHTML = SVG.fixar;
    const t = h('span', 'nl-txt'); t.append(h('small', '', 'Próximo passo' + (n.quando ? ` · ${n.quando}` : '')), h('b', '', n.passo));
    t.title = n.passo;
    const bt = h('button', 'nl-feito'); bt.type = 'button'; bt.setAttribute('aria-label', `Marcar como feito: ${n.passo}`);
    bt.innerHTML = SVG.check; bt.append(h('span', '', 'Feito'));
    bt.addEventListener('click', async () => {
      bt.setAttribute('aria-busy', 'true');
      if (await marcarFeito(c.id)) { f.hidden = true; ui()?.toast?.('Próximo passo feito ✓'); }
      bt.removeAttribute('aria-busy');
    });
    f.replaceChildren(ic, t, bt);
  }

  /* configuração chegou ou mudou: redesenha o que está na tela */
  function refazer() {
    const u = ui(); if (!u) return;
    const porId = new Map((u.estado?.conversas || []).map((c) => [c.id, c]));
    document.querySelectorAll('#itens .item[data-id]').forEach((l) => { const c = porId.get(l.dataset.id); if (c) item(c, l); });
    if (u.estado?.detalhe?.conversa) topo(u.estado.detalhe.conversa);
    else if (!abertaId) document.getElementById('nl-faixa')?.setAttribute('hidden', '');
    document.querySelectorAll('.fn-cartao[data-id], .fc-grande[data-id], .fc-carta[data-id], .fc-peq[data-id]').forEach((no) => { if (no._nlCartao) cartao(no, no._nlCartao.c, no._nlCartao.tipo); });
    dispatchEvent(new CustomEvent('sintonia:nota-lead'));
  }

  /* ---------- cartão da configuração (Inteligência › Comportamento) ---------- */
  function cartaoConfig(u) {
    const { el, api, toast } = u;
    const cx = el('div', { class: 'iax-cartao', 'aria-busy': 'true' });
    const icones = el('span', { class: 'nl-cfg-icones', 'aria-hidden': 'true' }, ...['quente', 'morno', 'frio'].map((k) => el('i', { class: 'nl-cor-' + k, html: SVG[k] })));
    cx.append(el('div', { class: 'iax-opcao', style: 'border-bottom:0' },
      el('span', { class: 'iax-txt' }, el('b', {}, el('span', { text: 'Temperatura do lead' }), icones),
        el('span', { text: 'Temperatura de cada conversa e o próximo passo. Quente (fogo): quer ser atendida logo, em até 2 dias ou com urgência. Morno (termômetro): ainda sem data, ou ainda nesta semana. Frio (gelo): mais longe, não quer ou parou de responder. Atualiza sozinha a cada mensagem e com o passar dos dias; a IA refina quando está ligada.' }))));
    carregar(true)?.then((r) => {
      cx.removeAttribute('aria-busy');
      if (!r) { cx.append(el('div', { class: 'nl-cfg-linha' }, el('span', { text: 'Não deu para carregar agora.' }))); return; }
      montarConfig(cx, r, el, api, toast);
    });
    return cx;
  }
  function montarConfig(cx, r, el, api, toast) {
    const atual = { ...r.config };
    const travado = !r.podeEditar;
    const salvar = async (parcial, desfazer) => {
      try {
        const nova = await api('/api/nota-lead/config', { method: 'PATCH', body: JSON.stringify(parcial) });
        Object.assign(atual, nova.config); cfg = { ...nova.config }; cfgEm = Date.now(); refazer(); toast('Salvo ✓');
      } catch (x) { desfazer(); toast(x.message || 'Não deu para salvar.'); }
    };
    const chave = (campo, rot) => {
      const b = el('button', { class: 'iax-int', type: 'button', role: 'switch', 'aria-checked': String(Boolean(atual[campo])), 'aria-label': rot, 'aria-disabled': travado ? 'true' : null });
      b.addEventListener('click', () => {
        if (travado) return;
        const v = !atual[campo]; atual[campo] = v; b.setAttribute('aria-checked', String(v)); depois(campo);
        salvar({ [campo]: v }, () => { atual[campo] = !v; b.setAttribute('aria-checked', String(!v)); depois(campo); });
      });
      return b;
    };
    const escolha = (campo, rot, opcoes) => {
      const vals = [...new Set([...opcoes.map((o) => o[0]), atual[campo]])];
      const s = el('select', { 'aria-label': rot }, ...vals.map((v) => { const o = opcoes.find((x) => x[0] === v); return el('option', { value: String(v), text: o ? o[1] : String(v) }); }));
      s.value = String(atual[campo]); s.disabled = travado;
      s.addEventListener('change', () => {
        const antes = atual[campo]; const v = typeof antes === 'number' ? Number(s.value) : s.value;
        atual[campo] = v; salvar({ [campo]: v }, () => { atual[campo] = antes; s.value = String(antes); });
      });
      return s;
    };
    const linha = (rot, sub, ctl) => el('div', { class: 'nl-cfg-linha' }, el('span', {}, document.createTextNode(rot), sub ? el('small', { text: sub }) : null), ctl);
    const pct = (de, ate, passo) => { const o = []; for (let i = de; i <= ate; i += passo) o.push([i, `nota ${i}`]); return o; };
    const corpo = el('div', { class: 'nl-cfg-corpo', hidden: atual.ligado ? null : '' },
      el('div', { class: 'nl-cfg-tit', text: 'Onde aparece' }),
      linha('Na lista de Conversas', 'Ícone no cantinho da foto.', chave('lista', 'Mostrar na lista de Conversas')),
      linha('No Pipeline', 'Ícone na foto, “Quente” e o próximo passo no cartão.', chave('pipeline', 'Mostrar no Pipeline')),
      linha('Na conversa aberta', '“Quente · quer agendar” e a faixa do próximo passo.', chave('conversa', 'Mostrar na conversa aberta')),
      el('div', { class: 'nl-cfg-tit', text: 'Temperatura automática (sem IA)' }),
      linha('Calcular sozinha', 'Pela data em que a cliente quer ser atendida e se ela está respondendo. Não gasta créditos e funciona mesmo sem a IA.', chave('regra', 'Temperatura automática sem IA')),
      linha('Quente quando quer em até', 'Pela data que a cliente disse ("amanhã", "quinta", "dia 5") ou se pediu urgência. Sem data ou ainda nesta semana: morno. Semana que vem em diante: frio.', escolha('quenteDias', 'Quente quando quer em até', [[0, 'Só hoje'], [1, '1 dia'], [2, '2 dias'], [3, '3 dias']])),
      linha('Sem responder, vira morno depois de', null, escolha('mornoHoras', 'Sem responder, vira morno depois de', [[6, '6 horas'], [12, '12 horas'], [24, '1 dia'], [48, '2 dias']])),
      linha('Sem responder, vira frio depois de', null, escolha('frioDias', 'Sem responder, vira frio depois de', [[2, '2 dias'], [3, '3 dias'], [5, '5 dias'], [7, '7 dias'], [15, '15 dias'], [30, '30 dias']])),
      el('div', { class: 'nl-cfg-tit', text: 'Nota e IA' }),
      linha('Quente a partir de', null, escolha('quente', 'Quente a partir da nota', pct(50, 95, 5))),
      linha('Morno a partir de', 'Abaixo disso é frio.', escolha('morno', 'Morno a partir da nota', pct(10, 70, 5))),
      linha('Avaliações por conversa por dia', 'Limita o gasto com a IA.', escolha('porDia', 'Avaliações por conversa por dia', [1, 2, 3, 4, 6, 8, 10, 15, 20].map((n) => [n, String(n)]))),
      linha('Esperar antes de avaliar', 'Tempo sem mensagem nova (junta várias mensagens numa avaliação só).', escolha('esperaMin', 'Esperar antes de avaliar', [[0, 'Na hora'], [1, '1 min'], [2, '2 min'], [5, '5 min'], [10, '10 min'], [30, '30 min']])),
      linha('Modelo da IA', null, escolha('modelo', 'Modelo da IA', [['claude-haiku-5-5', 'Haiku (mais barato)'], ['claude-sonnet-5-5', 'Sonnet'], ['claude-opus-5-5', 'Opus (mais caro)']])));
    const depois = (campo) => { if (campo === 'ligado') corpo.hidden = !atual.ligado; };
    cx.querySelector('.iax-opcao').append(chave('ligado', 'Temperatura do lead'));
    cx.append(corpo);
    if (r.iaLigada === false) cx.append(el('div', { class: 'nl-cfg-linha' }, el('small', { text: atual.regra || atual.reservaSemIa ? 'A IA está desligada agora: vale a temperatura automática (sem IA).' : 'A IA está desligada agora e a temperatura automática também: nenhuma temperatura nova aparece.' })));
    if (travado) cx.append(el('div', { class: 'nl-cfg-linha' }, el('small', { text: 'Só a gerência, a direção e a administração mudam essas opções.' })));
  }

  /** Ícone do filtro "Calor" (painel de filtros da lista). */
  function iconeFiltro(k) { const s = h('span', 'nl-palavra nl-cor-' + k); s.style.marginRight = '-2px'; s.innerHTML = SVG[k]; return s; }
  window.SintoniaNotaLead = { item, topo, cartao, cartaoConfig, ativo, carregar, refazer, iconeFiltro, NOME };
  /* a configuração pode chegar depois do primeiro desenho: tenta quando a pessoa já entrou */
  let tentativas = 0;
  const iniciar = () => { if (cfg || carregar() || ++tentativas > 40) return; setTimeout(iniciar, 500); };
  iniciar();
})();
