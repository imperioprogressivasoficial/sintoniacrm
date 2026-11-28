/* tipo-cliente (dono 28/11): ícone pequeno antes do nome da cliente, mostrando o tipo de cliente.
 *   ✦ Cliente nova (estrelinha menta) · casa = Da casa (azul) · coroa = Fiel (dourado) · relógio = Sumida (cinza)
 * - Lista de Conversas: antes do nome (gancho SintoniaTipoCliente.item(c, linha) em desenharLista).
 * - Topo da conversa aberta: antes do nome, só o ícone (gancho .topo(c) em desenharDono; não mexe em #c-sub,
 *   onde fica "Fulana está respondendo…").
 * - Ficha: "Tipo de cliente: ♛ Fiel · 5 visitas no ano · última 12/11" (gancho .ficha(c) em desenharFicha).
 * Dados: a lista e o detalhe da conversa já trazem c.tipoCliente = { tipo, visitasAno, ultimaVisita } (servidor,
 * src/tipo-cliente). Sem perfil ainda (null): não mostra nada. Texto do servidor entra por textContent. Estilos .tc-.
 */
(() => {
  const ui = () => window.Sintonia && window.Sintonia.ui;
  const D = {
    nova: '<path d="M12 3.2Q13.3 10.7 20.8 12 13.3 13.3 12 20.8 10.7 13.3 3.2 12 10.7 10.7 12 3.2Z" fill="currentColor"/>',
    casa: '<path d="M4 11l8-6 8 6"/><path d="M6 10v9h12v-9"/><path d="M10 19v-5h4v5"/>',
    fiel: '<path d="M4 8l4 4 4-6 4 6 4-4-2 10H6Z"/>',
    sumida: '<circle cx="12" cy="12" r="8"/><path d="M12 8v4l3 2"/>',
  };
  const NOME = { nova: 'Cliente nova', casa: 'Da casa', fiel: 'Fiel', sumida: 'Sumida' };

  const CSS = `
  .tc-ic { --tc: #8a97a8; display: inline-grid; place-items: center; flex: none; width: 15px; height: 15px; color: var(--tc); vertical-align: -2px; }
  .tc-ic svg { width: 15px; height: 15px; fill: none; stroke: currentColor; stroke-width: 1.8; stroke-linecap: round; stroke-linejoin: round; display: block; }
  .tc-ic[data-tipo="nova"] { --tc: #0bbf93; }
  .tc-ic[data-tipo="nova"] svg { width: 14px; height: 14px; }
  .tc-ic[data-tipo="casa"] { --tc: #106ebe; }
  .tc-ic[data-tipo="fiel"] { --tc: #d49b12; }
  .tc-ic[data-tipo="sumida"] { --tc: #8a97a8; }
  html[data-tema="escuro"] .tc-ic[data-tipo="nova"] { --tc: #0ffcbe; }
  html[data-tema="escuro"] .tc-ic[data-tipo="casa"] { --tc: #3aa0ff; }
  html[data-tema="escuro"] .tc-ic[data-tipo="fiel"] { --tc: #e8b53a; }
  html[data-tema="escuro"] .tc-ic[data-tipo="sumida"] { --tc: #9aa7b8; }
  /* lista: antes do nome, na mesma linha */
  .item .l1 .tc-ic { margin-right: -1px; align-self: center; }
  /* topo da conversa: dentro do nome, antes do texto */
  /* (o topo tem ".quem span { display:block; color: var(--sub) }": aqui volta a ser ícone na linha do nome) */
  #c-nome .tc-ic { display: inline-grid; color: var(--tc); overflow: visible; font-size: inherit; margin-right: 6px; vertical-align: -1px; }
  /* ficha: linha logo abaixo do telefone */
  .tc-ficha { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; justify-content: center; font-size: 13.5px; color: var(--sub); margin: 2px 0 4px; text-align: center; }
  .tc-ficha .tc-rot { color: var(--sub); }
  .tc-ficha .tc-val { color: var(--texto); font-weight: 500; }
  .tc-ficha .tc-ic { display: inline-grid; color: var(--tc); }
  `;
  const estilo = document.createElement('style'); estilo.id = 'estilo-tipo-cliente'; estilo.textContent = CSS; document.head.append(estilo);

  const ddmm = (iso) => { const [a, m, d] = String(iso || '').split('-'); if (!d) return ''; return a === String(new Date().getFullYear()) ? `${d}/${m}` : `${d}/${m}/${a.slice(2)}`; };
  const visitasTxt = (n) => `${n} visita${n === 1 ? '' : 's'} no ano`;
  const valido = (t) => t && Object.prototype.hasOwnProperty.call(D, t.tipo);

  /** Rótulo curto (title/aria-label): "Cliente nova", "Da casa", "Fiel · 5 visitas no ano", "Sumida · última visita 12/07". */
  function rotulo(t) {
    if (!valido(t)) return '';
    if (t.tipo === 'fiel') return `Fiel · ${visitasTxt(t.visitasAno || 0)}`;
    if (t.tipo === 'sumida') return t.ultimaVisita ? `Sumida · última visita ${ddmm(t.ultimaVisita)}` : 'Sumida';
    return NOME[t.tipo];
  }
  /** Texto da ficha: "Fiel · 5 visitas no ano · última 12/11". */
  function detalhe(t) {
    if (!valido(t)) return '';
    if (t.tipo === 'nova') return NOME.nova;
    if (t.tipo === 'sumida') return rotulo(t);
    return [NOME[t.tipo], visitasTxt(t.visitasAno || 0), t.ultimaVisita ? `última ${ddmm(t.ultimaVisita)}` : ''].filter(Boolean).join(' · ');
  }
  function icone(t) {
    const s = document.createElement('span');
    s.className = 'tc-ic'; s.dataset.tipo = t.tipo;
    s.setAttribute('role', 'img'); s.setAttribute('aria-label', rotulo(t)); s.title = rotulo(t);
    s.innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true">${D[t.tipo]}</svg>`; /* desenho fixo daqui, nada do servidor */
    return s;
  }
  /** Tipo da conversa: o que veio nela, ou o da mesma conversa na lista. */
  function tipoDe(c) {
    if (!c) return null;
    if (c.tipoCliente !== undefined) return c.tipoCliente;
    const l = ui()?.estado?.conversas?.find?.((x) => x.id === c.id);
    return l ? l.tipoCliente ?? null : null;
  }

  function item(c, linha) {
    const l1 = linha.querySelector('.l1'); if (!l1) return;
    l1.querySelector('.tc-ic')?.remove();
    const t = tipoDe(c); if (!valido(t)) return;
    l1.prepend(icone(t));
  }

  function topo(c) {
    const n = document.getElementById('c-nome'); if (!n) return;
    const t = tipoDe(c); const ja = n.querySelector(':scope > .tc-ic');
    if (ja && valido(t) && ja.dataset.tipo === t.tipo && ja.title === rotulo(t) && n.firstChild === ja) return;
    ja?.remove();
    if (valido(t)) n.prepend(icone(t));
  }

  function ficha(c) {
    const tel = document.getElementById('f-tel'); if (!tel) return;
    let caixa = document.getElementById('f-tipo-cliente');
    const t = tipoDe(c);
    if (!valido(t)) { caixa?.remove(); return; }
    /* logo abaixo da linha do telefone (que pode ser uma linha com o botão de copiar) */
    const ancora = tel.closest('.cux-tel') || tel;
    if (!caixa) caixa = document.createElement('div');
    caixa.id = 'f-tipo-cliente'; caixa.className = 'tc-ficha';
    if (ancora.nextElementSibling !== caixa) ancora.after(caixa);
    const rot = document.createElement('span'); rot.className = 'tc-rot'; rot.textContent = 'Tipo de cliente:';
    const txt = document.createElement('span'); txt.className = 'tc-val'; txt.textContent = detalhe(t);
    caixa.replaceChildren(rot, icone(t), txt);
  }

  window.SintoniaTipoCliente = { item, topo, ficha, rotulo, detalhe };
})();
