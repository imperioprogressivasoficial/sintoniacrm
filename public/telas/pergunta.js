/* pergunta-bonita: a pergunta da Sintonia (no lugar do confirm/alert/prompt do navegador) e o "tocar fora fecha"
 * das folhas do app.
 *
 *   await window.SintoniaPergunta({ titulo, texto, ok: 'Ligar a Serena', cancelar: 'Agora não', perigo, icone, imagem })
 *     → true (ok) | false (cancelar, Esc, tocar fora, arrastar para baixo)
 *   await window.SintoniaPergunta({ ..., campo: { valor, placeholder, rotulo, tipo, exigir: 'APAGAR' } })
 *     → o texto digitado | null (cancelou)
 *   await window.SintoniaPergunta({ ..., cancelar: null })   → só o botão OK (aviso que precisa de atenção)
 *   window.SintoniaPergunta.aviso(texto)                    → aviso rápido (toast); sem toast, a pergunta só com OK
 *
 * Celular: folha que sobe de baixo (arrastar para baixo fecha). Computador: caixa no meio. Claro e escuro.
 * Textos entram sempre por textContent. Sem animação em loop: só a entrada e a saída.
 */
(() => {
  if (window.SintoniaPergunta) return;

  const ICONES = {
    pergunta: '<path d="M9.2 9.2a2.9 2.9 0 0 1 5.6 1c0 1.9-2.8 2.5-2.8 4.3"/><path d="M12 18h.01"/><circle cx="12" cy="12" r="9.2"/>',
    perigo: '<path d="M4 7h16"/><path d="M9.5 7V5.2c0-.7.5-1.2 1.2-1.2h2.6c.7 0 1.2.5 1.2 1.2V7"/><path d="M6.3 7l.9 11.6c.1 1 .9 1.9 2 1.9h5.6c1 0 1.9-.8 2-1.9L17.7 7"/><path d="M10.2 11v5.4M13.8 11v5.4"/>',
    alerta: '<path d="M12 4.2 2.9 19.3c-.4.7.1 1.5.9 1.5h16.4c.8 0 1.3-.8.9-1.5L12 4.2Z"/><path d="M12 10v4.4"/><path d="M12 17.6h.01"/>',
    info: '<circle cx="12" cy="12" r="9.2"/><path d="M12 11v5.4"/><path d="M12 7.8h.01"/>',
    ok: '<circle cx="12" cy="12" r="9.2"/><path d="m8.2 12.3 2.6 2.6 5-5.4"/>',
    texto: '<path d="M4 20h4L19 9a2.8 2.8 0 0 0-4-4L4 16v4Z"/><path d="m13.5 6.5 4 4"/>',
  };
  const svg = (nome) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONES[nome] || ICONES.pergunta}</svg>`;

  const CSS = `
  dialog.sp-pergunta { --sp-azul: #106ebe; --sp-azul2: #3aa0ff; --sp-menta: #0ffcbe; --sp-perigo: #d92d20; --sp-perigo2: #f0524a;
    position: fixed; padding: 0; border: 0; margin: auto auto 0; width: min(520px, 100vw); max-width: 100vw; max-height: 92dvh;
    background: transparent; color: var(--texto, #08243f); overflow: visible; font-family: var(--fonte, system-ui);
    box-shadow: none; border-radius: 0; -webkit-backdrop-filter: none; backdrop-filter: none; }
  dialog.sp-pergunta::backdrop { background: rgba(8, 26, 46, .34); -webkit-backdrop-filter: blur(6px) saturate(1.05); backdrop-filter: blur(6px) saturate(1.05); }
  html[data-tema="escuro"] dialog.sp-pergunta::backdrop { background: rgba(0, 6, 14, .58); }
  .sp-caixa { position: relative; box-sizing: border-box; display: flex; flex-direction: column; align-items: center; text-align: center;
    padding: 10px 20px calc(18px + env(safe-area-inset-bottom)); border-radius: 26px 26px 0 0; overflow: hidden;
    background: var(--vidro, rgba(255,255,255,.9)); -webkit-backdrop-filter: blur(28px) saturate(1.4); backdrop-filter: blur(28px) saturate(1.4);
    border: 1px solid var(--vidro-borda, rgba(255,255,255,.85)); border-bottom: 0;
    box-shadow: inset 0 1px 0 rgba(255,255,255,.55), 0 -12px 48px rgba(4, 18, 31, .22); }
  html[data-tema="escuro"] .sp-caixa { background: rgba(9, 31, 54, .9); box-shadow: inset 0 1px 0 rgba(255,255,255,.08), 0 -12px 48px rgba(0,0,0,.5); }
  /* fio de brilho da marca no alto */
  .sp-caixa::before { content: ""; position: absolute; top: 0; left: 18%; right: 18%; height: 1px; background: linear-gradient(90deg, transparent, var(--sp-menta), var(--sp-azul2), transparent); opacity: .9; }
  .sp-perigo .sp-caixa::before { background: linear-gradient(90deg, transparent, #ff9b8f, var(--sp-perigo2), transparent); }
  .sp-puxador { width: 38px; height: 5px; border-radius: 3px; background: var(--linha, #dbe6f1); margin: 0 0 14px; flex: none; }
  html[data-tema="escuro"] .sp-puxador { background: rgba(255,255,255,.18); }
  .sp-icone { width: 56px; height: 56px; border-radius: 18px; display: grid; place-items: center; margin: 4px 0 12px; flex: none;
    color: var(--sp-azul); background: linear-gradient(145deg, rgba(16,110,190,.14), rgba(15,252,190,.14)); box-shadow: inset 0 0 0 1px rgba(16,110,190,.16); }
  html[data-tema="escuro"] .sp-icone { color: #7cc0ff; background: linear-gradient(145deg, rgba(58,160,255,.2), rgba(15,252,190,.12)); box-shadow: inset 0 0 0 1px rgba(124,192,255,.2); }
  .sp-icone svg { width: 28px; height: 28px; }
  .sp-perigo .sp-icone { color: var(--sp-perigo); background: rgba(217,45,32,.1); box-shadow: inset 0 0 0 1px rgba(217,45,32,.18); }
  html[data-tema="escuro"] .sp-perigo .sp-icone { color: #ff8a80; background: rgba(240,82,74,.16); box-shadow: inset 0 0 0 1px rgba(255,138,128,.22); }
  .sp-foto { width: 72px; height: 72px; border-radius: 50%; object-fit: cover; margin: 4px 0 12px; flex: none; background: var(--linha, #dbe6f1);
    box-shadow: 0 0 0 3px var(--fundo, #fff), 0 0 0 4.5px var(--sp-menta), 0 8px 22px rgba(16,110,190,.25); }
  .sp-titulo { margin: 0; font: 700 19px/1.3 var(--fonte-titulo, var(--fonte, system-ui)); letter-spacing: -.01em; color: var(--texto, #08243f); overflow-wrap: anywhere; }
  .sp-texto { margin: 8px 0 0; font-size: 15px; line-height: 1.5; color: var(--sub, #5a6b7d); white-space: pre-line; overflow-wrap: anywhere; max-height: 40dvh; overflow-y: auto; }
  .sp-texto:empty { display: none; }
  .sp-campo { width: 100%; margin-top: 16px; text-align: left; }
  .sp-campo label { display: block; font-size: 13px; font-weight: 600; color: var(--sub, #5a6b7d); margin: 0 0 6px 2px; }
  .sp-campo input { box-sizing: border-box; width: 100%; height: 48px; padding: 0 14px; border-radius: 14px; border: 1px solid var(--linha, #dbe6f1);
    background: var(--fundo, #fff); color: var(--texto, #08243f); font: 400 16px var(--fonte, system-ui); outline: none; }
  .sp-campo input:focus { border-color: var(--sp-azul); box-shadow: 0 0 0 3px rgba(16,110,190,.18); }
  .sp-botoes { width: 100%; display: flex; flex-direction: column; gap: 8px; margin-top: 20px; }
  .sp-botoes button { all: unset; box-sizing: border-box; cursor: pointer; width: 100%; min-height: 50px; padding: 12px 16px; border-radius: 16px; text-align: center;
    font: 600 16px/1.25 var(--fonte, system-ui); -webkit-tap-highlight-color: transparent; transition: filter .12s ease, transform .12s ease, background .12s ease; }
  .sp-botoes button:active { transform: scale(.98); }
  .sp-botoes button:focus-visible { outline: 2px solid var(--sp-azul2); outline-offset: 2px; }
  .sp-botoes .sp-ok { color: #fff; background: linear-gradient(135deg, var(--sp-azul), var(--sp-azul2)); box-shadow: 0 8px 20px rgba(16,110,190,.28), inset 0 1px 0 rgba(255,255,255,.25); }
  .sp-botoes .sp-ok:hover { filter: brightness(1.06); }
  .sp-perigo .sp-botoes .sp-ok { background: linear-gradient(135deg, var(--sp-perigo), var(--sp-perigo2)); box-shadow: 0 8px 20px rgba(217,45,32,.26), inset 0 1px 0 rgba(255,255,255,.22); }
  .sp-botoes .sp-ok[aria-disabled="true"] { opacity: .45; cursor: default; filter: none; }
  .sp-botoes .sp-nao { color: var(--texto, #08243f); background: rgba(8,36,63,.06); }
  .sp-botoes .sp-nao:hover { background: rgba(8,36,63,.1); }
  html[data-tema="escuro"] .sp-botoes .sp-nao { background: rgba(255,255,255,.08); color: var(--texto, #eaf3fc); }
  html[data-tema="escuro"] .sp-botoes .sp-nao:hover { background: rgba(255,255,255,.13); }
  /* entrada e saída (uma vez; nada em loop) */
  dialog.sp-pergunta[open] .sp-caixa { animation: sp-sobe .32s cubic-bezier(.2,.9,.25,1) both; }
  dialog.sp-pergunta[open]::backdrop { animation: sp-fundo .22s ease both; }
  dialog.sp-pergunta.sp-saindo .sp-caixa { animation: none; transform: translateY(105%); transition: transform .2s cubic-bezier(.4,0,1,1); }
  dialog.sp-pergunta.sp-saindo::backdrop { opacity: 0; transition: opacity .2s ease; }
  dialog.sp-pergunta .sp-caixa.sp-puxando { animation: none; transition: none; }
  @keyframes sp-sobe { from { transform: translateY(100%); } }
  @keyframes sp-fundo { from { opacity: 0; } }
  @media (min-width: 761px) {
    dialog.sp-pergunta { margin: auto; width: min(420px, calc(100vw - 48px)); }
    .sp-caixa { border-radius: 24px; padding: 26px 26px 22px; border-bottom: 1px solid var(--vidro-borda, rgba(255,255,255,.85)); box-shadow: inset 0 1px 0 rgba(255,255,255,.55), 0 28px 70px rgba(4,18,31,.3); }
    html[data-tema="escuro"] .sp-caixa { box-shadow: inset 0 1px 0 rgba(255,255,255,.08), 0 28px 70px rgba(0,0,0,.55); }
    .sp-puxador { display: none; }
    .sp-botoes { flex-direction: row-reverse; }
    .sp-botoes button { flex: 1 1 0; min-height: 46px; font-size: 15px; }
    dialog.sp-pergunta[open] .sp-caixa { animation: sp-surge .2s cubic-bezier(.2,.9,.25,1) both; }
    dialog.sp-pergunta.sp-saindo .sp-caixa { transform: scale(.96); opacity: 0; transition: transform .14s ease, opacity .14s ease; }
  }
  @keyframes sp-surge { from { opacity: 0; transform: scale(.94); } }
  @media (prefers-reduced-motion: reduce) {
    dialog.sp-pergunta[open] .sp-caixa, dialog.sp-pergunta[open]::backdrop { animation: none; }
    dialog.sp-pergunta.sp-saindo .sp-caixa, dialog.sp-pergunta.sp-saindo::backdrop { transition: none; }
  }
  .sp-caixa.sp-voltando { transition: translate .22s cubic-bezier(.2,.8,.2,1) !important; }
  `;
  const estilo = document.createElement('style');
  estilo.textContent = CSS;
  document.head.append(estilo);

  const celular = () => matchMedia('(max-width: 760px)').matches;
  const calmo = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
  const fora = (d, x, y, caixa = d) => {
    const r = caixa.getBoundingClientRect();
    return x < r.left || x > r.right || y < r.top || y > r.bottom;
  };
  const mk = (tag, cls, txt) => {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (txt != null) n.textContent = String(txt);
    return n;
  };

  /** Arrastar para baixo (celular, dedo) move o elemento e, passando do ponto, chama `fechar`. */
  function puxarParaFechar(alvo, mover, fechar, podeComecar) {
    let ini = null;
    const comecar = (e) => {
      if (e.pointerType === 'mouse' || !celular()) return;
      if (podeComecar && !podeComecar(e)) return;
      ini = { id: e.pointerId, x: e.clientX, y: e.clientY, t0: Date.now(), dy: 0, puxando: false };
    };
    alvo.addEventListener('pointerdown', comecar);
    alvo.addEventListener('pointermove', (e) => {
      if (!ini || e.pointerId !== ini.id) return;
      const dx = e.clientX - ini.x, dy = e.clientY - ini.y;
      if (!ini.puxando) {
        if (dy < 10 || Math.abs(dx) > dy) { if (Math.abs(dx) > 10 || dy < -10) ini = null; return; }
        ini.puxando = true;
        mover.classList.add('sp-puxando');
        try { alvo.setPointerCapture(e.pointerId); } catch {}
      }
      ini.dy = Math.max(0, dy);
      mover.style.translate = `0 ${ini.dy}px`;
    });
    const soltar = (e, cancelou) => {
      if (!ini || e.pointerId !== ini.id) return;
      const a = ini; ini = null;
      if (!a.puxando) return;
      mover.classList.remove('sp-puxando');
      // o clique que vem ao soltar não aperta nada embaixo do dedo
      const engole = (ev) => { ev.stopPropagation(); ev.preventDefault(); };
      addEventListener('click', engole, { capture: true, once: true });
      setTimeout(() => removeEventListener('click', engole, { capture: true }), 350);
      const rapido = a.dy / Math.max(1, Date.now() - a.t0) > 0.6;
      if (!cancelou && (a.dy > Math.min(140, (mover.offsetHeight || 300) * 0.3) || (rapido && a.dy > 40))) {
        if (fechar() !== false) return;
      }
      mover.classList.add('sp-voltando');
      mover.style.translate = '';
      setTimeout(() => mover.classList.remove('sp-voltando'), 240);
    };
    alvo.addEventListener('pointerup', (e) => soltar(e, false));
    alvo.addEventListener('pointercancel', (e) => soltar(e, true));
    return comecar;
  }

  function pergunta(op = {}) {
    if (typeof op === 'string') op = { texto: op };
    const comCampo = Boolean(op.campo);
    const soOk = op.cancelar === null || op.soOk === true;
    return new Promise((resolver) => {
      const d = mk('dialog', 'sp-pergunta' + (op.perigo ? ' sp-perigo' : ''));
      d.setAttribute('aria-modal', 'true');
      const caixa = mk('div', 'sp-caixa');
      const titulo = mk('h2', 'sp-titulo', op.titulo || (soOk ? 'Aviso' : 'Confirmar'));
      titulo.id = 'sp-t-' + Math.random().toString(36).slice(2, 8);
      d.setAttribute('aria-labelledby', titulo.id);
      caixa.append(mk('div', 'sp-puxador'));
      if (op.imagem) {
        const img = mk('img', 'sp-foto');
        img.src = op.imagem; img.alt = ''; img.decoding = 'async';
        img.addEventListener('error', () => img.replaceWith(Object.assign(mk('div', 'sp-icone'), { innerHTML: svg(op.icone || 'pergunta') })), { once: true });
        caixa.append(img);
      } else if (op.icone !== false) {
        const ic = mk('div', 'sp-icone');
        ic.innerHTML = svg(op.icone || (op.perigo ? 'perigo' : comCampo ? 'texto' : soOk ? 'info' : 'pergunta'));
        caixa.append(ic);
      }
      caixa.append(titulo);
      const texto = mk('p', 'sp-texto', op.texto || '');
      if (op.texto) { texto.id = titulo.id + 'd'; d.setAttribute('aria-describedby', texto.id); }
      caixa.append(texto);

      let entrada = null;
      const ok = mk('button', 'sp-ok', op.ok || 'OK');
      ok.type = 'button';
      const nao = soOk ? null : mk('button', 'sp-nao', op.cancelar || 'Cancelar');
      if (nao) nao.type = 'button';
      const pronto = () => {
        if (!entrada) return true;
        const v = entrada.value.trim();
        if (op.campo.exigir) return v.toUpperCase() === String(op.campo.exigir).toUpperCase();
        return op.campo.obrigatorio ? Boolean(v) : true;
      };
      if (comCampo) {
        const c = op.campo === true ? {} : op.campo;
        const caixaCampo = mk('div', 'sp-campo');
        entrada = mk('input');
        entrada.type = c.tipo || 'text';
        entrada.value = c.valor || '';
        if (c.placeholder) entrada.placeholder = c.placeholder;
        entrada.autocomplete = 'off';
        entrada.id = titulo.id + 'c';
        if (c.rotulo) { const l = mk('label', '', c.rotulo); l.htmlFor = entrada.id; caixaCampo.append(l); }
        else entrada.setAttribute('aria-label', op.titulo || 'Resposta');
        caixaCampo.append(entrada);
        caixa.append(caixaCampo);
        const atualizar = () => ok.setAttribute('aria-disabled', String(!pronto()));
        entrada.addEventListener('input', atualizar);
        entrada.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); if (pronto()) terminar(true); } });
        atualizar();
      }
      const botoes = mk('div', 'sp-botoes');
      botoes.append(ok);
      if (nao) botoes.append(nao);
      caixa.append(botoes);
      d.append(caixa);

      let feito = false;
      function terminar(sim) {
        if (feito) return;
        if (sim && !pronto()) { entrada?.focus(); return; }
        feito = true;
        const valor = comCampo ? (sim ? entrada.value : null) : soOk ? true : Boolean(sim);
        d.classList.add('sp-saindo');
        setTimeout(() => { try { d.close(); } catch {} d.remove(); }, calmo() ? 0 : 210);
        resolver(valor);
      }
      ok.addEventListener('click', () => terminar(true));
      nao?.addEventListener('click', () => terminar(false));
      d.addEventListener('cancel', (e) => { e.preventDefault(); terminar(false); });
      d.addEventListener('close', () => terminar(false)); // fechada por qualquer outro caminho: conta como cancelar
      // tocar fora (no fundo) = cancelar; começa e termina fora, para não fechar ao arrastar uma seleção
      let comecouFora = false;
      d.addEventListener('pointerdown', (e) => { comecouFora = e.target === d && fora(d, e.clientX, e.clientY, caixa); });
      d.addEventListener('click', (e) => { if (e.target === d && comecouFora && fora(d, e.clientX, e.clientY, caixa)) terminar(false); comecouFora = false; });
      puxarParaFechar(caixa, caixa, () => terminar(false), (e) => !(e.target instanceof Element && e.target.closest('input, textarea, .sp-texto')));

      document.body.append(d);
      try { d.showModal(); } catch { d.setAttribute('open', ''); }
      // foco: no campo; numa pergunta de perigo, no "Cancelar" (Enter não apaga sem querer); nas outras, no botão principal
      requestAnimationFrame(() => {
        if (entrada) { entrada.focus(); entrada.select?.(); }
        else (op.perigo && nao ? nao : ok).focus({ preventScroll: true });
      });
    });
  }

  /** Aviso rápido: o toast do app; sem ele, a pergunta só com OK. */
  pergunta.aviso = (texto, op = {}) => {
    const t = window.Sintonia?.ui?.toast;
    if (t && !op.titulo) { t(String(texto)); return Promise.resolve(true); }
    return pergunta({ ...op, texto: String(texto), cancelar: null });
  };
  window.SintoniaPergunta = pergunta;

  // ---------------------------------------------------------------- folhas do app: tocar fora fecha
  // Toda folha (<dialog> aberto como modal) fecha ao tocar no fundo, como o Esc: dispara "cancel" (as telas que
  // perguntam "Sair sem salvar?" ou que não podem fechar agora seguram com preventDefault) e, se ninguém segurar, fecha.
  // Roda depois dos ouvintes da própria tela: se ela já fechou (ou decidiu não fechar), não faz nada a mais.
  let downFora = null;
  document.addEventListener('pointerdown', (e) => {
    const d = e.target;
    downFora = d instanceof HTMLDialogElement && d.open && !d.classList.contains('sp-pergunta') && fora(d, e.clientX, e.clientY) ? d : null;
  }, true);
  function pedirFechar(d) {
    if (!d.open || d.dataset.semFora != null) return false;
    const ev = new Event('cancel', { cancelable: true });
    d.dispatchEvent(ev);
    if (ev.defaultPrevented) return !d.open;
    d.close(); // no celular, public/telas/fluidez.js faz a folha descer antes de fechar
    return true;
  }
  document.addEventListener('click', (e) => {
    const d = e.target;
    const era = downFora; downFora = null;
    if (!(d instanceof HTMLDialogElement) || d !== era || d.classList.contains('sp-pergunta')) return;
    if (e.defaultPrevented || !d.open || d.__fzFechando || !fora(d, e.clientX, e.clientY)) return; // __fzFechando: já descendo (fluidez.js)
    let modal = true;
    try { modal = d.matches(':modal'); } catch {}
    if (!modal) return;
    // a tela já tratou o toque (fechou ou decidiu manter): só age se a folha continua aberta e ninguém parou o clique
    pedirFechar(d);
  });
  // Arrastar para baixo nas folhas do app: já feito em public/telas/fluidez.js (vale para toda folha que sobe de baixo).
})();
