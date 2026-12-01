/* Puxar para atualizar na lista de Conversas (celular), com o símbolo da Sintonia (pedido do dono em 29/11, modelo 2):
 * puxando a lista para baixo no topo, aparece o símbolo com um anel azul que vai enchendo; cheio = pode soltar;
 * ao soltar, o anel gira enquanto busca as conversas e some quando termina. Sem animação em loop fora disso. */
(() => {
  const celular = () => innerWidth <= 760;
  const LIMITE = 72; // px para atualizar
  const MAX = 120;
  const CSS = `
  .pxa { display: none; }
  .pxa img { width: 24px; height: 24px; }
  @media (max-width: 760px) {
    #itens, #msgs { overscroll-behavior-y: contain; }
    .pxa { display: grid; position: absolute; left: 0; right: 0; top: 0; height: 0; display: grid; place-items: center; overflow: visible; pointer-events: none; z-index: 2; }
    .pxa-anel { --p: 0; width: 44px; height: 44px; opacity: 0; transform: translateY(-10px) scale(.8); }
    .pxa-roda { width: 44px; height: 44px; border-radius: 50%; display: grid; place-items: center;
      background: conic-gradient(var(--marca-azul, #106ebe) calc(var(--p) * 1turn), color-mix(in srgb, var(--texto, #0d2240) 10%, transparent) 0); }
    .pxa-roda span { width: 38px; height: 38px; border-radius: 50%; display: grid; place-items: center; background: var(--fundo, #f3f7fc); }
    .pxa-roda img { width: 24px; height: 24px; }
    .pxa.pxa-girando .pxa-anel { --p: .3 !important; }
    .pxa.pxa-girando .pxa-roda { animation: pxa-gira .8s linear infinite; }
    .pxa.pxa-girando .pxa-roda span { animation: pxa-gira .8s linear infinite reverse; }
    @keyframes pxa-gira { to { transform: rotate(360deg); } }
    @media (prefers-reduced-motion: reduce) { .pxa.pxa-girando .pxa-roda, .pxa.pxa-girando .pxa-roda span { animation: none; } }
  }`;
  /* dono 01/12: também dentro da conversa (puxar as mensagens para baixo atualiza a conversa) */
  function ligar() {
    ligarEm(document.getElementById('itens'), () => window.Sintonia?.ui?.atualizar?.() ?? window.Sintonia?.atualizar?.());
    ligarEm(document.getElementById('msgs'), () => window.Sintonia?.ui?.recarregarConversa?.());
  }
  function ligarEm(lista, acao) {
    if (!lista || lista.dataset.pxa) return;
    lista.dataset.pxa = '1';
    if (!document.getElementById('estilo-pxa')) { const s = document.createElement('style'); s.id = 'estilo-pxa'; s.textContent = CSS; document.head.append(s); }
    const pai = lista.parentElement; if (getComputedStyle(pai).position === 'static') pai.style.position = 'relative';
    const ind = document.createElement('div'); ind.className = 'pxa'; ind.setAttribute('aria-hidden', 'true');
    const escuro = () => document.documentElement.dataset.tema === 'escuro';
    ind.innerHTML = '<div class="pxa-anel"><div class="pxa-roda"><span><img alt="" width="24" height="24" src="/simbolo.png"></span></div></div>';
    pai.insertBefore(ind, lista);
    const anel = ind.firstElementChild; const img = anel.querySelector('img');
    let y0 = null, puxado = 0, ocupado = false;
    const pos = () => { ind.style.top = (lista.offsetTop) + 'px'; };
    function mostrar(d) {
      pos();
      const p = Math.min(1, d / LIMITE);
      img.src = escuro() ? '/simbolo-escuro.png' : '/simbolo.png';
      anel.style.setProperty('--p', String(p));
      anel.style.opacity = String(Math.min(1, d / 30));
      anel.style.transform = `translateY(${Math.min(d, MAX) / 2 - 10}px) scale(${0.8 + 0.2 * p})`;
      lista.style.transform = d ? `translateY(${Math.min(d, MAX)}px)` : '';
    }
    function voltar() {
      lista.style.transition = 'transform .28s cubic-bezier(.2,.8,.2,1)'; anel.style.transition = 'opacity .2s, transform .28s cubic-bezier(.2,.8,.2,1)';
      mostrar(0); anel.style.opacity = '0';
      setTimeout(() => { lista.style.transition = ''; anel.style.transition = ''; }, 300);
    }
    lista.addEventListener('touchstart', (e) => {
      if (!celular() || ocupado || lista.scrollTop > 0 || e.touches.length !== 1) { y0 = null; return; }
      y0 = e.touches[0].clientY; puxado = 0;
    }, { passive: true });
    lista.addEventListener('touchmove', (e) => {
      if (y0 === null) return;
      const d = e.touches[0].clientY - y0;
      if (d <= 0 || lista.scrollTop > 0) { if (puxado) { puxado = 0; mostrar(0); } return; }
      puxado = Math.min(MAX, d * 0.55); // resistência
      if (e.cancelable) e.preventDefault();
      mostrar(puxado);
    }, { passive: false });
    lista.addEventListener('touchend', async () => {
      if (y0 === null) return; y0 = null;
      if (puxado < LIMITE) { puxado = 0; voltar(); return; }
      ocupado = true; puxado = 0;
      lista.style.transition = 'transform .2s'; lista.style.transform = 'translateY(64px)';
      anel.style.transform = 'translateY(22px) scale(1)'; anel.style.opacity = '1';
      ind.classList.add('pxa-girando');
      try { await acao(); } catch { /* segue */ }
      await new Promise((r) => setTimeout(r, 350));
      ind.classList.remove('pxa-girando'); ocupado = false; voltar();
    });
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', ligar); else ligar();
  addEventListener('load', ligar, { once: true });
})();
