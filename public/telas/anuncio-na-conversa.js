/**
 * dono 01/12 ("mostra o criativo que o cliente veio na mensagem"): quando a cliente chegou por um anúncio da Meta
 * (clique para WhatsApp), a conversa mostra o criativo (imagem, título e texto do anúncio) logo acima da 1ª mensagem
 * dela, como o WhatsApp mostra. Lê a origem já gravada (/api/conversas/:id/origem); não chama a Meta.
 * Estilos com prefixo .anc-, claro/escuro.
 */
(function () {
  const ui = () => window.Sintonia && window.Sintonia.ui;
  const msgs = () => document.getElementById('msgs');
  const cache = new Map(); // conversaId -> origem (primeiro toque) ou null
  const web = (u) => (typeof u === 'string' && /^https?:\/\//i.test(u) ? u : '');

  const estilo = document.createElement('style');
  estilo.id = 'estilo-anuncio-conversa';
  estilo.textContent = `
  .anc { align-self: flex-start; display: grid; grid-template-columns: 72px 1fr; gap: 10px; align-items: center; max-width: min(78%, 420px);
    margin: 10px 0 2px; padding: 8px; border-radius: 12px; background: var(--recebida, #fff); box-shadow: var(--sombra, 0 1px 1px rgba(0,0,0,.08));
    border: 1px solid rgba(16,110,190,.18); color: inherit; text-decoration: none; }
  a.anc:hover { border-color: #106ebe; }
  .anc-img { width: 72px; height: 72px; border-radius: 8px; object-fit: cover; background: rgba(16,110,190,.08); display: block; }
  .anc-sem { width: 72px; height: 72px; border-radius: 8px; display: grid; place-items: center; background: rgba(16,110,190,.1); color: #106ebe; font-weight: 800; font-size: 12px; }
  .anc-corpo { min-width: 0; display: grid; gap: 2px; }
  .anc-selo { display: inline-flex; align-items: center; gap: 5px; font-size: 11px; font-weight: 800; letter-spacing: .02em; color: #106ebe; text-transform: uppercase; }
  .anc-titulo { font-weight: 700; font-size: 14px; line-height: 18px; overflow: hidden; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; }
  .anc-texto { font-size: 12.5px; line-height: 16px; opacity: .75; overflow: hidden; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; white-space: normal; }
  .anc-camp { font-size: 11.5px; opacity: .6; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  @media (prefers-color-scheme: dark) { :root:not([data-theme="light"]) .anc { border-color: rgba(58,160,255,.28); } :root:not([data-theme="light"]) .anc-selo, :root:not([data-theme="light"]) .anc-sem { color: #3aa0ff; } }
  :root[data-theme="dark"] .anc { border-color: rgba(58,160,255,.28); } :root[data-theme="dark"] .anc-selo, :root[data-theme="dark"] .anc-sem { color: #3aa0ff; }
  `;
  document.head.append(estilo);

  function cartao(o) {
    const u = ui();
    const el = u.el;
    const img = web(o.anuncioMiniatura) || (o.anuncioMidiaTipo !== 'video' ? web(o.anuncioMidiaUrl) : '');
    const url = web(o.anuncioUrl);
    const rede = String(o.fonte || '').toLowerCase() === 'instagram' ? 'Instagram' : String(o.fonte || '').toLowerCase() === 'facebook' ? 'Facebook' : 'Meta';
    const titulo = o.anuncioTitulo || o.adNome || 'Anúncio';
    const camp = [o.campaignNome, o.adNome && o.adNome !== titulo ? o.adNome : ''].filter(Boolean).join(' · ');
    const midia = img
      ? el('img', { class: 'anc-img', src: img, alt: 'Criativo do anúncio', loading: 'lazy', referrerpolicy: 'no-referrer', onerror: (e) => e.target.replaceWith(el('span', { class: 'anc-sem', text: 'Anúncio' })) })
      : el('span', { class: 'anc-sem', text: o.anuncioMidiaTipo === 'video' ? 'Vídeo' : 'Anúncio' });
    return el(url ? 'a' : 'div', { class: 'anc', 'data-anuncio': '1', ...(url ? { href: url, target: '_blank', rel: 'noopener noreferrer', title: 'Abrir o anúncio' } : {}) },
      midia,
      el('div', { class: 'anc-corpo' },
        el('span', { class: 'anc-selo', text: `Veio pelo anúncio · ${rede}` }),
        el('span', { class: 'anc-titulo', text: titulo }),
        o.anuncioTexto ? el('span', { class: 'anc-texto', text: o.anuncioTexto }) : null,
        camp ? el('span', { class: 'anc-camp', text: camp }) : null));
  }

  /** O balão da 1ª mensagem da cliente que veio do anúncio (a mais perto da hora da origem). */
  function balaoAlvo(o) {
    const d = ui()?.estado?.detalhe;
    if (!d) return null;
    const t = new Date(o.em || 0).getTime();
    const dela = (d.mensagens || []).filter((m) => m.autor === 'cliente');
    if (!dela.length) return null;
    let alvo = dela.find((m) => Math.abs(new Date(m.em).getTime() - t) < 5 * 60_000);
    if (!alvo && (o.primeiraMensagem || '').trim()) alvo = dela.find((m) => String(m.texto || '').trim().slice(0, 60) === String(o.primeiraMensagem).trim().slice(0, 60));
    if (!alvo) return null;
    return msgs()?.querySelector(`.bal[data-id="${window.CSS.escape(alvo.id)}"]`) || null;
  }

  function pintar() {
    const u = ui(); const c = u?.estado?.detalhe?.conversa; const lista = msgs();
    if (!u || !c || !lista || c.id == null) return;
    const o = cache.get(c.id);
    const atual = lista.querySelector('[data-anuncio]');
    if (!o) { atual?.remove(); return; }
    const bal = balaoAlvo(o);
    if (!bal) { atual?.remove(); return; }
    if (atual && atual.nextElementSibling === bal && atual.dataset.conv === c.id) return;
    atual?.remove();
    const card = cartao(o);
    card.dataset.conv = c.id;
    bal.before(card);
  }

  async function carregar(id) {
    if (cache.has(id)) return pintar();
    cache.set(id, null);
    try {
      const r = await ui().api(`/api/conversas/${encodeURIComponent(id)}/origem`);
      const o = r?.primeiro;
      cache.set(id, o && o.canal === 'anuncio_meta' ? o : null);
    } catch { cache.delete(id); return; }
    pintar();
  }

  function iniciar() {
    const lista = msgs();
    if (!lista || !ui()) return setTimeout(iniciar, 500);
    let pintando = false;
    new MutationObserver(() => {
      if (pintando) return;
      const c = ui()?.estado?.detalhe?.conversa;
      if (!c?.id || ui()?.estado?.detalhe?.provisoria) return;
      pintando = true;
      try { if (cache.has(c.id)) pintar(); else void carregar(c.id); } finally { pintando = false; }
    }).observe(lista, { childList: true });
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', iniciar); else iniciar();
})();
