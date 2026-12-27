/* Lente de vidro na barra de baixo (celular), como no iPhone/WhatsApp novo (pedido do dono em 29/11):
 * segurar o dedo numa aba (ou arrastar) faz aparecer uma "lente" de vidro sobre ela; arrastando para o lado a lente
 * acompanha o dedo, a aba de baixo cresce um pouco e o celular dá um toque leve ao trocar; ao soltar, abre a aba de
 * baixo da lente e a lente some deslizando até ela. Toque rápido continua funcionando como sempre (abre a aba).
 * Sem animação em loop: só anima enquanto o dedo está na barra. */
(() => {
  const celular = () => innerWidth <= 760;
  const reduzido = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
  const SEGURAR_MS = 170;
  const MOVER_PX = 7;

  const CSS = `
  @media (max-width: 760px) {
    .trilho { touch-action: none; -webkit-user-select: none; user-select: none; }
    .trilho .lente { position: absolute; top: -6px; bottom: -6px; left: 0; border-radius: 999px; pointer-events: none; z-index: 4; opacity: 0;
      transform: translateX(var(--x, 0px)) scale(var(--s, .9)); transform-origin: center;
      transition: opacity .16s ease, transform .2s cubic-bezier(.2,.8,.2,1), width .2s cubic-bezier(.2,.8,.2,1);
      background: linear-gradient(180deg, rgba(255,255,255,.14), rgba(255,255,255,.03));
      -webkit-backdrop-filter: saturate(1.7) brightness(1.05) contrast(1.04); backdrop-filter: saturate(1.7) brightness(1.05) contrast(1.04);
      box-shadow: inset 0 1px 1px rgba(255,255,255,.9), inset 0 -1.5px 3px rgba(13,34,64,.12), 0 8px 22px rgba(13,34,64,.18), 0 0 0 .5px rgba(255,255,255,.55); }
    .trilho .lente::before { content: ""; position: absolute; inset: 0; border-radius: inherit; padding: 1.6px;
      background: conic-gradient(from 200deg, rgba(255,110,199,.75), rgba(110,231,255,.85), rgba(167,255,131,.7), rgba(255,211,110,.75), rgba(255,110,199,.75));
      -webkit-mask: linear-gradient(#000 0 0) content-box, linear-gradient(#000 0 0); -webkit-mask-composite: xor; mask-composite: exclude; opacity: .7; }
    .trilho .lente::after { content: ""; position: absolute; left: 18%; right: 18%; top: 2px; height: 22%; border-radius: 999px;
      background: linear-gradient(180deg, rgba(255,255,255,.4), rgba(255,255,255,0)); }
    .trilho .lente.ligada { opacity: 1; --s: 1; }
    html[data-tema="escuro"] .trilho .lente { background: linear-gradient(180deg, rgba(255,255,255,.08), rgba(255,255,255,.02));
      box-shadow: inset 0 1.5px 1px rgba(255,255,255,.4), inset 0 -2px 4px rgba(0,0,0,.35), 0 10px 26px rgba(0,0,0,.45), 0 0 0 .5px rgba(255,255,255,.25); }
    .trilho .nav > svg, .trilho .nav .ia-bola, .trilho .nav .rotulo { transition: transform .18s cubic-bezier(.2,.8,.2,1); }
    .trilho .nav.sob-lente > svg, .trilho .nav.sob-lente .ia-bola { transform: scale(1.18) translateY(-1px); }
    .trilho .nav.sob-lente .rotulo { transform: scale(1.06); }
  }
  @media (max-width: 760px) and (prefers-reduced-motion: reduce) {
    .trilho .lente, .trilho .nav > svg, .trilho .nav .ia-bola, .trilho .nav .rotulo { transition: none; }
  }`;

  function estilo() {
    if (document.getElementById('estilo-barra-lente')) return;
    const st = document.createElement('style'); st.id = 'estilo-barra-lente'; st.textContent = CSS; document.head.append(st);
  }

  function ligar() {
    const barra = document.querySelector('nav.trilho');
    if (!barra || barra.dataset.lente) return;
    barra.dataset.lente = '1';
    estilo();
    const abas = () => [...barra.querySelectorAll('.nav[data-vista]')].filter((b) => !b.hidden && b.offsetParent !== null);
    let lente = null, toque = null, timer = 0, ativo = false, sob = null, engolirClique = false;

    const caixa = () => barra.getBoundingClientRect();
    const maisPerto = (x) => {
      let melhor = null, dist = Infinity;
      for (const b of abas()) { const r = b.getBoundingClientRect(); const d = Math.abs(r.left + r.width / 2 - x); if (d < dist) { dist = d; melhor = b; } }
      return melhor;
    };
    const largura = () => { const l = abas(); if (!l.length) return 72; const r = caixa(); return Math.min(Math.max((r.width / l.length) * 1.75, 96), 150); };
    function posicionar(xTela) {
      const r = caixa(); const w = largura();
      const x = Math.max(-6, Math.min(r.width - w + 6, xTela - r.left - w / 2));
      lente.style.width = w + 'px'; lente.style.setProperty('--x', x + 'px');
    }
    function marcar(b) {
      if (b === sob) return;
      sob?.classList.remove('sob-lente'); sob = b; b?.classList.add('sob-lente');
      if (b && ativo) try { navigator.vibrate?.(6); } catch { /* sem vibração */ }
    }
    function comecar(x) {
      ativo = true; engolirClique = true;
      if (!lente) { lente = document.createElement('span'); lente.className = 'lente'; lente.setAttribute('aria-hidden', 'true'); barra.append(lente); }
      lente.style.transition = 'none'; posicionar(x); void lente.offsetWidth; lente.style.transition = '';
      lente.classList.add('ligada'); marcar(maisPerto(x));
    }
    function terminar(abrir) {
      clearTimeout(timer); timer = 0;
      const alvo = sob;
      if (ativo && lente && alvo) {
        const r = alvo.getBoundingClientRect(); posicionar(r.left + r.width / 2);
        setTimeout(() => { lente?.classList.remove('ligada'); }, reduzido() ? 0 : 140);
        if (abrir && alvo.getAttribute('aria-current') !== 'page') { engolirClique = false; alvo.click(); engolirClique = true; }
      }
      sob?.classList.remove('sob-lente'); sob = null;
      ativo = false; toque = null;
      setTimeout(() => { engolirClique = false; }, 60);
    }

    barra.addEventListener('pointerdown', (e) => {
      if (!celular() || e.button > 0 || !e.isPrimary) return;
      toque = { x: e.clientX, y: e.clientY, id: e.pointerId };
      engolirClique = false;
      clearTimeout(timer);
      timer = setTimeout(() => { if (toque) { try { barra.setPointerCapture(toque.id); } catch { /* ok */ } comecar(toque.x); } }, SEGURAR_MS);
    });
    barra.addEventListener('pointermove', (e) => {
      if (!toque || e.pointerId !== toque.id) return;
      if (!ativo) {
        if (Math.abs(e.clientX - toque.x) < MOVER_PX) return;
        clearTimeout(timer); try { barra.setPointerCapture(e.pointerId); } catch { /* ok */ }
        comecar(e.clientX);
      }
      posicionar(e.clientX); marcar(maisPerto(e.clientX));
    });
    barra.addEventListener('pointerup', (e) => { if (toque && e.pointerId === toque.id) terminar(true); });
    barra.addEventListener('pointercancel', () => terminar(false));
    // depois de arrastar, o "click" do navegador não abre a aba onde o dedo começou
    barra.addEventListener('click', (e) => { if (engolirClique) { e.stopPropagation(); e.preventDefault(); } }, true);
    barra.addEventListener('contextmenu', (e) => { if (celular()) e.preventDefault(); });
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', ligar); else ligar();
  addEventListener('load', ligar, { once: true });
})();
