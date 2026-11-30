/* chip-final (dono 30/11, modelo 5 "Final do número"): para saber por qual chip a cliente chegou, mostra os 4 últimos
 * dígitos do chip ("•• 4471") embaixo do horário na lista de Conversas e, no topo da conversa aberta, ao lado da etapa.
 * Só aparece quando há 2 ou mais chips com número conhecido (com um chip só, não ajuda em nada).
 *   window.SintoniaChip.fim(c)   → <span class="chip-fim"> ou null (lista)
 *   window.SintoniaChip.topo(c)  → põe/atualiza o "•• 4471" no topo da conversa aberta
 * O número vem de GET /api/canais/finais (só o fim e o nome do chip). Texto entra por textContent. */
(() => {
  const CSS = `
  .chip-fim { display: block; margin-top: 1px; font-size: 10.5px; line-height: 13px; font-weight: 600; letter-spacing: .02em; color: var(--sub); text-align: right; white-space: nowrap; }
  .chat-topo .chip-fim-topo { margin-left: 6px; font-size: 11.5px; font-weight: 600; color: var(--sub); white-space: nowrap; }
  `;
  const st = document.createElement('style'); st.textContent = CSS; document.head.append(st);
  let finais = {}; let carregando = null;
  function carregar() {
    if (carregando) return carregando;
    carregando = fetch('/api/canais/finais', { credentials: 'same-origin' })
      .then((r) => (r.ok ? r.json() : { finais: {} }))
      .then((d) => {
        const antes = JSON.stringify(finais); finais = (d && d.finais) || {};
        if (JSON.stringify(finais) !== antes) window.dispatchEvent(new Event('sintonia:chip-final'));
      })
      .catch(() => {})
      .finally(() => { setTimeout(() => { carregando = null; }, 60_000); });
    return carregando;
  }
  const varios = () => Object.keys(finais).length >= 2;
  function info(c) { return c && varios() ? finais[c.canalId] || null : null; }
  function fim(c) {
    carregar();
    const i = info(c); if (!i) return null;
    const s = document.createElement('span'); s.className = 'chip-fim'; s.textContent = '•• ' + i.fim;
    s.title = `Chegou pelo chip ${i.nome} (final ${i.fim})`; s.setAttribute('aria-label', s.title);
    return s;
  }
  function topo(c) {
    carregar();
    document.querySelectorAll('.chat-topo .chip-fim-topo').forEach((x) => x.remove());
    const i = info(c); if (!i) return;
    const ancora = document.querySelector('.chat-topo .enc-sel') || document.getElementById('c-nome'); if (!ancora) return;
    const s = document.createElement('span'); s.className = 'chip-fim-topo'; s.textContent = '· •• ' + i.fim;
    s.title = `Chegou pelo chip ${i.nome} (final ${i.fim})`; s.setAttribute('aria-label', s.title);
    ancora.after(s);
  }
  carregar();
  window.SintoniaChip = { fim, topo, carregar };
})();
