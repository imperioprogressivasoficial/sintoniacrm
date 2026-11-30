/* varios-negocios (dono 30/11, modelos 2 + 3 juntos): vários negócios por cliente.
 * - faixa(c): na conversa aberta, logo abaixo do topo, uma faixa com cada negócio (bolinha da cor da etapa, nome e
 *   valor) e o "+". Tocar num negócio abre o menu: Mover para <próxima etapa>, Mudar valor, Marcar como ganho,
 *   Marcar como perdido (o motivo da perda é pedido pelo fluxo de sempre: ui.api → SintoniaPerda), Tornar principal.
 *   O principal (o que a conversa segue) tem a borda azul.
 * - pilha(ui, cartao, etapaId, { modo }): no cartão do Pipeline, os negócios da cliente quando ela tem mais de um:
 *   o desta coluna em destaque, os outros resumidos ("+ Manutenção R$ 159 · Pós-venda") e o total da cliente.
 *   modo 'tambem' = uma linha só ("Também: Manutenção R$ 159 · Pós-venda"), para o cartão grande.
 * - empilhado(cartao): o cartão ganha a borda de "pilha" (mais de um negócio).
 * - itemMenu(ctx, icone): "Vários negócios por cliente" no ⋯ do Pipeline (gestão): ligar, máximo de abertos e o
 *   negócio de manutenção do pós-venda.
 * - moverNoQuadro(ui, cartao, paraId): no Pipeline, arrastar um cartão de uma coluna em que o principal não está move
 *   o negócio daquela coluna (e não a conversa).
 * Dados do servidor entram sempre por textContent. Estilos com prefixo .ng-. Sem animação em loop.
 */
(() => {
  const ui = () => window.Sintonia && window.Sintonia.ui;
  const SVG = (d, w = 1.8) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="${w}" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
  const IC = {
    mais: SVG('<path d="M12 5v14M5 12h14"/>', 2),
    seta: SVG('<path d="m9 6 6 6-6 6"/>'),
    valor: SVG('<path d="M12 3v18M16.5 7.5c0-1.7-2-3-4.5-3s-4.5 1.3-4.5 3 1.6 2.6 4.5 3.2 4.5 1.6 4.5 3.3-2 3.2-4.5 3.2-4.5-1.4-4.5-3"/>'),
    check: SVG('<path d="m5 12.5 4.5 4.5L19 7.5"/>'),
    lixo: SVG('<path d="M4 7h16M10 11v6M14 11v6M6 7l1 12.5A1.5 1.5 0 0 0 8.5 21h7a1.5 1.5 0 0 0 1.5-1.5L18 7M9 7V4.5A1.5 1.5 0 0 1 10.5 3h3A1.5 1.5 0 0 1 15 4.5V7"/>'),
    estrela: SVG('<path d="m12 3.5 2.6 5.3 5.9.9-4.3 4.1 1 5.8-5.2-2.7-5.2 2.7 1-5.8-4.3-4.1 5.9-.9Z"/>'),
    etapas: SVG('<path d="M4 6h10M4 12h16M4 18h7"/>'),
    pilha: SVG('<rect x="4" y="9" width="16" height="11" rx="2.5"/><path d="M7 6h10M9.5 3h5"/>'),
  };
  const dinheiro = (v) => Number(v).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL', maximumFractionDigits: Number(v) % 1 ? 2 : 0 });
  const dinheiro2 = (v) => Number(v).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
  const h = (tag, cls, txt) => { const e = document.createElement(tag); if (cls) e.className = cls; if (txt != null) e.textContent = txt; return e; };
  const podeMexer = () => { const eu = ui()?.estado?.eu; return !eu || !eu.permissoes || Boolean(eu.permissoes.crm_mover); };
  const gestao = () => { const u = ui(); return !u?.estado?.eu || u.ehGestor(u.estado.eu); };

  const CSS = `
  .ng-faixa { display: flex; align-items: center; gap: 8px; padding: 8px 12px; flex: none; overflow-x: auto; scrollbar-width: none; background: var(--painel); border-left: 1px solid var(--linha); border-top: 1px solid var(--linha); position: relative; z-index: 29; }
  .ng-faixa::-webkit-scrollbar { display: none; }
  .ng-faixa[hidden] { display: none; }
  .ng-neg { appearance: none; margin: 0; font: inherit; box-sizing: border-box; --ng: #94a3b8; display: inline-flex; align-items: center; gap: 7px; flex: none; height: 34px; padding: 0 13px 0 11px; border-radius: 999px;
    border: 1px solid var(--linha); background: var(--fundo, #fff); color: var(--texto); font-size: 13.5px; cursor: pointer; white-space: nowrap; max-width: 260px; }
  .ng-neg i { width: 8px; height: 8px; border-radius: 50%; background: var(--ng); flex: none; }
  .ng-neg b { font-weight: 700; overflow: hidden; text-overflow: ellipsis; min-width: 0; }
  .ng-neg span { color: var(--sub); font-variant-numeric: tabular-nums; flex: none; }
  .ng-neg.ng-principal { border: 2px solid #106ebe; padding: 0 12px 0 10px; }
  html[data-tema="escuro"] .ng-neg.ng-principal { border-color: #3aa0ff; }
  .ng-neg.ng-fim { opacity: .62; }
  .ng-neg.ng-fim b::after { content: " ✓"; color: #30a46c; font-weight: 700; }
  .ng-neg.ng-perdido b { text-decoration: line-through; }
  .ng-neg.ng-perdido b::after { content: none; }
  .ng-neg:focus-visible, .ng-mais:focus-visible { outline: 2px solid #106ebe; outline-offset: 2px; }
  html[data-tema="escuro"] .ng-neg { background: color-mix(in srgb, var(--painel) 70%, #000); }
  .ng-mais { appearance: none; margin: 0; padding: 0; flex: none; width: 34px; height: 34px; border-radius: 50%; border: 1px solid var(--linha); background: var(--fundo, #fff); color: #106ebe; display: grid; place-items: center; cursor: pointer; }
  .ng-mais { position: sticky; right: 0; box-shadow: -10px 0 10px 2px var(--painel); } /* o "+" fica sempre à vista */
  .ng-mais svg { width: 17px; height: 17px; }
  html[data-tema="escuro"] .ng-mais { background: color-mix(in srgb, var(--painel) 70%, #000); color: #3aa0ff; }
  .ng-mais[aria-disabled="true"] { opacity: .45; cursor: default; }
  .ng-total { margin-left: auto; flex: none; padding-left: 6px; font-size: 12.5px; color: var(--sub); white-space: nowrap; }
  .ng-total b { color: var(--texto); font-weight: 700; font-variant-numeric: tabular-nums; }
  @media (max-width: 760px) { .ng-faixa { padding: 7px 16px; border-left: 0; } .ng-total { display: none; } }

  .ng-menu { position: fixed; z-index: 95; width: 290px; max-width: calc(100vw - 32px); max-height: calc(100vh - 32px); overflow-y: auto; padding: 8px; border-radius: 18px; background: #fff; border: 1px solid rgba(13,34,64,.12);
    box-shadow: 0 18px 40px rgba(13,34,64,.2); display: grid; gap: 2px; }
  html[data-tema="escuro"] .ng-menu { background: #13253f; border-color: rgba(255,255,255,.1); }
  .ng-menu header { padding: 8px 10px 10px; display: grid; gap: 2px; }
  .ng-menu header b { font-size: 15.5px; font-weight: 800; color: var(--texto); }
  .ng-menu header small { font-size: 13px; color: var(--sub); }
  .ng-menu button { appearance: none; border: 0; margin: 0; font: inherit; background: none; text-align: left; display: flex; align-items: center; gap: 12px; min-height: 44px; padding: 0 12px; border-radius: 12px; cursor: pointer; font-size: 14.5px; color: var(--texto); }
  .ng-menu button svg { width: 18px; height: 18px; flex: none; color: var(--sub); }
  .ng-menu button:hover, .ng-menu button:focus-visible { background: rgba(127,127,127,.1); outline: none; }
  .ng-menu button.ng-forte { background: rgba(16,110,190,.08); font-weight: 700; }
  .ng-menu button.ng-forte svg { color: var(--texto); }
  html[data-tema="escuro"] .ng-menu button.ng-forte { background: rgba(58,160,255,.14); }
  .ng-menu button.ng-perigo { color: #d13438; }
  .ng-menu button.ng-perigo svg { color: #d13438; }
  html[data-tema="escuro"] .ng-menu button.ng-perigo, html[data-tema="escuro"] .ng-menu button.ng-perigo svg { color: #ff6b6e; }
  .ng-menu button small { display: block; font-size: 12px; color: var(--sub); font-weight: 400; }
  .ng-menu .ng-sub { display: grid; gap: 1px; }
  .ng-menu .ng-et { --ng: #94a3b8; }
  .ng-menu .ng-et i { width: 9px; height: 9px; border-radius: 50%; background: var(--ng); flex: none; margin: 0 4px; }
  .ng-menu .ng-et[aria-checked="true"] { font-weight: 700; }

  .ng-dlg { border: 0; padding: 0; border-radius: 20px; width: min(420px, calc(100vw - 32px)); background: var(--painel, #fff); color: var(--texto); box-shadow: 0 24px 60px rgba(13,34,64,.3); }
  .ng-dlg::backdrop { background: rgba(13,34,64,.35); }
  .ng-dlg form { display: grid; gap: 14px; padding: 20px; }
  .ng-dlg h3 { margin: 0; font-size: 18px; font-weight: 800; }
  .ng-dlg p { margin: -6px 0 0; font-size: 13.5px; color: var(--sub); }
  .ng-dlg label { display: grid; gap: 6px; font-size: 13px; font-weight: 600; color: var(--sub); }
  .ng-dlg input, .ng-dlg select { font: inherit; font-size: 15px; height: 42px; padding: 0 12px; border-radius: 12px; border: 1px solid var(--linha); background: var(--fundo, #fff); color: var(--texto); }
  html[data-tema="escuro"] .ng-dlg input, html[data-tema="escuro"] .ng-dlg select { background: color-mix(in srgb, var(--painel) 70%, #000); }
  .ng-dlg .ng-chave { display: flex; align-items: center; justify-content: space-between; gap: 12px; font-size: 14.5px; font-weight: 600; color: var(--texto); }
  .ng-dlg .ng-chave small { display: block; font-weight: 400; font-size: 12.5px; color: var(--sub); }
  .ng-dlg .ng-chave input { width: 44px; height: 26px; accent-color: #106ebe; flex: none; }
  .ng-dlg .ng-grupo { display: grid; gap: 12px; padding: 12px; border-radius: 14px; background: rgba(127,127,127,.07); }
  .ng-dlg .ng-erro { color: #d13438; font-size: 13px; min-height: 1em; }
  .ng-dlg .ng-botoes { display: flex; justify-content: flex-end; gap: 8px; }
  .ng-dlg .ng-botoes button { font: inherit; font-weight: 700; height: 42px; padding: 0 18px; border-radius: 999px; border: 1px solid var(--linha); background: none; color: var(--texto); cursor: pointer; }
  .ng-dlg .ng-botoes button.ng-ok { background: #0d2240; color: #fff; border-color: #0d2240; }
  html[data-tema="escuro"] .ng-dlg .ng-botoes button.ng-ok { background: #0ffcbe; color: #0d2240; border-color: #0ffcbe; }

  /* Pipeline: a pilha do cartão (modelo 2) */
  .ng-pilha { display: grid; gap: 4px; margin-top: 6px; min-width: 0; }
  .ng-linha { --ng: #94a3b8; display: flex; align-items: center; gap: 7px; min-width: 0; font-size: 12.5px; padding: 5px 8px; border-radius: 10px; background: color-mix(in srgb, var(--ng) 9%, transparent); }
  .ng-linha i { width: 7px; height: 7px; border-radius: 50%; background: var(--ng); flex: none; }
  .ng-linha span { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: var(--texto); }
  .ng-linha b { margin-left: auto; font-weight: 750; font-variant-numeric: tabular-nums; flex: none; color: var(--texto); }
  .ng-linha.ng-outro { background: none; padding: 1px 8px; color: var(--sub); }
  .ng-linha.ng-outro span, .ng-linha.ng-outro b { color: var(--sub); font-weight: 500; }
  .ng-linha.ng-outro em { font-style: normal; color: var(--sub); flex: none; }
  .ng-tot { display: flex; justify-content: space-between; gap: 8px; font-size: 12px; color: var(--sub); padding: 2px 8px 0; }
  .ng-tot b { color: var(--texto); font-weight: 800; font-variant-numeric: tabular-nums; }
  .ng-empilhado { box-shadow: inset 0 0 0 1px var(--vidro-borda, rgba(13,34,64,.1)), 0 1px 2px rgba(7,29,51,.06), 0 5px 0 -2px color-mix(in srgb, var(--texto, #0d2240) 16%, var(--painel, #fff)), 0 10px 0 -5px color-mix(in srgb, var(--texto, #0d2240) 9%, var(--painel, #fff)) !important; margin-bottom: 10px; content-visibility: visible !important; }
  @media (min-width: 761px) { /* o cartão do computador é chanfrado (clip-path): a área recortada desce para mostrar a pilha */
    #v-funil .fn-cartao.ng-empilhado { clip-path: polygon(12px 0, 100% 0, 100% 100%, calc(100% - 4px) calc(100% + 4px), calc(100% - 10px) calc(100% + 12px), 0 calc(100% + 12px), 0 12px) !important; } }
  .ng-tambem { --ng: #94a3b8; display: flex; align-items: center; gap: 8px; padding: 8px 12px; border-radius: 12px; background: rgba(127,127,127,.08); font-size: 13px; color: var(--sub); min-width: 0; }
  .ng-tambem i { width: 8px; height: 8px; border-radius: 50%; background: var(--ng); flex: none; }
  .ng-tambem span { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .ng-tambem b { color: var(--texto); font-weight: 700; }
  `;
  const st = document.createElement('style'); st.id = 'estilo-negocios'; st.textContent = CSS; document.head.append(st);

  /* ---------- faixa da conversa ---------- */
  const est = { id: null, dados: null, em: 0, chave: '', pedindo: null, etapa: null };

  function faixa(c) {
    const u = ui(); if (!u) return;
    const cab = document.querySelector('#chat-aberto > .chat-topo');
    if (!c || !cab) { document.querySelector('.ng-faixa')?.remove(); return; }
    const mudou = est.id !== c.id || est.etapa !== c.etapa;
    if (mudou) { if (est.id !== c.id) est.dados = null; est.id = c.id; est.etapa = c.etapa; est.em = 0; desenhar(); }
    else desenhar(); /* o topo pode ter sido refeito: a faixa volta para baixo dele */
    if (Date.now() - est.em > 60_000) carregar(c.id);
  }

  async function carregar(id) {
    const u = ui(); if (!u || est.pedindo === id) return;
    est.pedindo = id;
    try {
      const r = await u.api(`/api/conversas/${id}/negocios`);
      if (est.id !== id) return;
      est.dados = r; est.em = Date.now(); desenhar();
    } catch { if (est.id === id) { est.dados = null; est.em = Date.now(); desenhar(); } }
    finally { if (est.pedindo === id) est.pedindo = null; }
  }

  function desenhar() {
    const cab = document.querySelector('#chat-aberto > .chat-topo');
    let f = document.querySelector('.ng-faixa');
    const d = est.dados;
    if (!cab || !d || !d.ligado || !d.negocios.length) { f?.remove(); est.chave = ''; return; }
    const chave = JSON.stringify([est.id, d, podeMexer()]);
    if (f && est.chave === chave && f.previousElementSibling === cab) return;
    est.chave = chave;
    if (!f) { f = h('div', 'ng-faixa'); f.setAttribute('role', 'toolbar'); f.setAttribute('aria-label', 'Negócios da cliente'); }
    if (f.previousElementSibling !== cab) cab.after(f);
    const itens = d.negocios.map((n) => {
      const b = h('button', 'ng-neg' + (n.principal ? ' ng-principal' : '') + (n.situacao !== 'aberto' ? ' ng-fim' : '') + (n.situacao === 'perdido' ? ' ng-perdido' : ''));
      b.type = 'button';
      b.style.setProperty('--ng', n.etapa?.cor || '#94a3b8');
      b.append(h('i'), h('b', '', n.nome), h('span', '', n.valor != null ? dinheiro(n.valor) : 'R$ —'));
      const sit = n.situacao === 'ganho' ? ', ganho' : n.situacao === 'perdido' ? ', perdido' : '';
      b.setAttribute('aria-label', `${n.nome}, ${n.etapa?.nome || 'sem etapa'}, ${n.valor != null ? dinheiro(n.valor) : 'sem valor'}${sit}${n.principal ? ', principal' : ''}`);
      b.title = `${n.etapa?.nome || 'Sem etapa'}${n.principal ? ' · a conversa segue este negócio' : ''}`;
      if (podeMexer()) b.addEventListener('click', (e) => { e.stopPropagation(); abrirMenu(b, n); });
      else b.setAttribute('aria-disabled', 'true');
      return b;
    });
    const mais = h('button', 'ng-mais'); mais.type = 'button'; mais.innerHTML = IC.mais;
    mais.setAttribute('aria-label', d.podeAbrir ? 'Abrir outro negócio para esta cliente' : `Máximo de ${d.maxAbertos} negócios abertos`);
    mais.title = d.podeAbrir ? 'Novo negócio' : `Esta cliente já tem ${d.abertos} negócios abertos (máximo ${d.maxAbertos})`;
    if (!d.podeAbrir || !podeMexer()) mais.setAttribute('aria-disabled', 'true');
    mais.addEventListener('click', () => { if (d.podeAbrir && podeMexer()) novo(); else ui()?.toast(mais.title); });
    const tot = d.negocios.length > 1 && d.total != null ? (() => { const t = h('span', 'ng-total', `${d.negocios.length} negócios · `); t.append(h('b', '', dinheiro(d.total))); return t; })() : null;
    f.replaceChildren(...itens, ...(podeMexer() ? [mais] : []), ...(tot ? [tot] : []));
  }

  function fecharMenus() { document.querySelector('.ng-menu')?.dispatchEvent(new Event('fechar')); }

  function abrirMenu(botao, n) {
    fecharMenus();
    const menu = h('div', 'ng-menu'); menu.setAttribute('role', 'menu'); menu.setAttribute('aria-label', n.nome);
    const cab = h('header'); cab.append(h('b', '', n.nome), h('small', '', [n.etapa?.nome || 'Sem etapa', n.valor != null ? dinheiro2(n.valor) : 'sem valor', n.principal ? 'principal' : null].filter(Boolean).join(' · ')));
    menu.append(cab);
    const item = (icone, texto, acao, cls = '', sub = '') => {
      const b = h('button', cls); b.type = 'button'; b.setAttribute('role', 'menuitem');
      b.insertAdjacentHTML('afterbegin', icone);
      if (sub) { const t = h('span', 'ng-sub'); t.append(h('span', '', texto), h('small', '', sub)); b.append(t); } else b.append(h('span', '', texto));
      b.addEventListener('click', () => { fechar(); acao(); });
      menu.append(b);
      return b;
    };
    if (n.situacao === 'aberto' && n.proxima) item(IC.seta, `Mover para ${n.proxima.nome}`, () => mover(n, { para: 'proxima' }, `${n.nome} foi para “${n.proxima.nome}” ✓`), 'ng-forte');
    item(IC.valor, 'Mudar valor', () => editar(n));
    if (n.situacao === 'aberto' && n.ganho) item(IC.check, 'Marcar como ganho', () => mover(n, { para: 'ganho' }, `${n.nome}: ganho ✓`));
    if (n.situacao === 'aberto' && n.perda) item(IC.lixo, 'Marcar como perdido', () => mover(n, { para: 'perdido' }, `${n.nome}: perdido`), 'ng-perigo');
    item(IC.etapas, n.situacao === 'aberto' ? 'Mover para outra etapa…' : 'Reabrir em outra etapa…', () => escolherEtapa(botao, n));
    if (!n.principal && n.situacao === 'aberto') item(IC.estrela, 'Tornar principal', () => principal(n), '', 'A conversa passa a seguir este negócio');
    document.body.append(menu);
    const r = botao.getBoundingClientRect();
    menu.style.left = Math.max(16, Math.min(r.left, innerWidth - menu.offsetWidth - 16)) + 'px';
    menu.style.top = Math.max(16, Math.min(r.bottom + 6, innerHeight - menu.offsetHeight - 16)) + 'px';
    const fora = (ev) => { if (!menu.contains(ev.target)) fechar(); };
    const esc = (ev) => { if (ev.key === 'Escape') { fechar(); botao.focus(); } };
    function fechar() { menu.remove(); document.removeEventListener('pointerdown', fora, true); document.removeEventListener('keydown', esc); }
    menu.addEventListener('fechar', fechar);
    setTimeout(() => { document.addEventListener('pointerdown', fora, true); document.addEventListener('keydown', esc); });
    menu.querySelector('button')?.focus();
  }

  async function etapasDoFunil(funilId) {
    const lista = await ui().api('/api/funis');
    return (Array.isArray(lista) ? lista : []).find((f) => f.id === funilId)?.etapas || [];
  }
  async function escolherEtapa(botao, n) {
    let etapas = [];
    try { etapas = await etapasDoFunil(n.funil.id); } catch (x) { ui().toast(x.message); return; }
    const c = ui().estado?.detalhe?.conversa;
    const menu = h('div', 'ng-menu'); menu.setAttribute('role', 'menu');
    const cab = h('header'); cab.append(h('b', '', n.nome), h('small', '', `Mover · ${n.funil.nome}`)); menu.append(cab);
    const temDaUnidade = !!c && etapas.some((e) => e.chaveSistema === 'agendada' && e.unidade && e.unidade === c.unidade); /* sem unidade: mostra todas */
    for (const e of etapas) {
      if (temDaUnidade && e.chaveSistema === 'agendada' && e.unidade && e.unidade !== c.unidade && e.id !== n.etapa?.id) continue;
      const b = h('button', 'ng-et'); b.type = 'button'; b.setAttribute('role', 'menuitemradio'); b.setAttribute('aria-checked', String(e.id === n.etapa?.id));
      b.style.setProperty('--ng', e.cor); b.append(h('i'), h('span', '', e.nome));
      b.addEventListener('click', () => { fechar(); if (e.id !== n.etapa?.id) mover(n, { etapaId: e.id }, `${n.nome} foi para “${e.nome}” ✓`); });
      menu.append(b);
    }
    document.body.append(menu);
    const r = botao.getBoundingClientRect();
    menu.style.left = Math.max(16, Math.min(r.left, innerWidth - menu.offsetWidth - 16)) + 'px';
    menu.style.top = Math.max(16, Math.min(r.bottom + 6, innerHeight - menu.offsetHeight - 16)) + 'px';
    const fora = (ev) => { if (!menu.contains(ev.target)) fechar(); };
    function fechar() { menu.remove(); document.removeEventListener('pointerdown', fora, true); }
    menu.addEventListener('fechar', fechar);
    setTimeout(() => document.addEventListener('pointerdown', fora, true));
    menu.querySelector('[aria-checked="true"]')?.focus();
  }

  async function depois(r, ok) {
    const u = ui();
    if (r && Array.isArray(r.negocios)) { est.dados = r; est.em = Date.now(); desenhar(); }
    if (ok) u.toast(ok);
    await u.atualizar?.(); /* a etapa da conversa (topo e lista) pode ter mudado */
    window.SintoniaTelas?.funil?.recarregar?.();
  }
  async function mover(n, corpo, ok) {
    const u = ui(); if (!est.id || !n.id) return;
    try { await depois(await u.post(`/api/conversas/${est.id}/negocios/${n.id}/mover`, corpo), ok); }
    catch (x) { if (!x.cancelado) u.toast(x.message || 'Não deu para mover o negócio.'); }
  }
  async function principal(n) {
    const u = ui(); if (!est.id || !n.id) return;
    try { await depois(await u.post(`/api/conversas/${est.id}/negocios/${n.id}/principal`, {}), `A conversa agora segue “${n.nome}”`); }
    catch (x) { u.toast(x.message || 'Não deu.'); }
  }

  /** Diálogo com campos: [{ nome, rotulo, valor, tipo, opcoes, dica, max }]. Devolve os valores ou null. */
  function pedir({ titulo, aviso, campos, ok = 'Salvar', validar }) {
    return new Promise((resolver) => {
      const d = h('dialog', 'ng-dlg'); const f = h('form'); f.method = 'dialog';
      f.append(h('h3', '', titulo)); if (aviso) f.append(h('p', '', aviso));
      const els = {};
      for (const c of campos) {
        if (c.tipo === 'chave') {
          const l = h('label', 'ng-chave'); const t = h('span'); t.append(h('span', '', c.rotulo)); if (c.dica) t.append(h('small', '', c.dica));
          const i = h('input'); i.type = 'checkbox'; i.checked = Boolean(c.valor); i.setAttribute('role', 'switch'); l.append(t, i); els[c.nome] = i;
          (c.grupo || f).append(l); continue;
        }
        const l = h('label', '', c.rotulo);
        let i;
        if (c.tipo === 'escolha') { i = h('select'); for (const [v, t] of c.opcoes) { const o = h('option', '', t); o.value = v; i.append(o); } i.value = c.valor ?? ''; }
        else { i = h('input'); i.value = c.valor ?? ''; i.maxLength = c.max || 80; if (c.dica) i.placeholder = c.dica; if (c.numero) i.inputMode = 'decimal'; i.autocomplete = 'off'; }
        l.append(i); els[c.nome] = i; (c.grupo || f).append(l);
      }
      for (const g of new Set(campos.map((c) => c.grupo).filter(Boolean))) f.append(g);
      const erro = h('div', 'ng-erro'); erro.setAttribute('role', 'alert');
      const bts = h('div', 'ng-botoes'); const cancelar = h('button', '', 'Cancelar'); cancelar.type = 'button'; const salvar = h('button', 'ng-ok', ok); salvar.type = 'submit';
      bts.append(cancelar, salvar); f.append(erro, bts); d.append(f);
      let resposta = null;
      cancelar.addEventListener('click', () => d.close());
      f.addEventListener('submit', (e) => {
        const v = {}; for (const [k, i] of Object.entries(els)) v[k] = i.type === 'checkbox' ? i.checked : i.value;
        const msg = validar?.(v);
        if (msg) { e.preventDefault(); erro.textContent = msg; return; }
        resposta = v;
      });
      d.addEventListener('close', () => { d.remove(); resolver(resposta); });
      d.addEventListener('click', (e) => { if (e.target === d) d.close(); });
      document.body.append(d); d.showModal();
      (Object.values(els)[0])?.focus();
    });
  }
  const lerValor = (t) => { const s = String(t || '').trim().replace(/[R$\s.]/g, '').replace(',', '.'); return s === '' ? null : Number(s); };
  const valorRuim = (t) => { const v = lerValor(t); return v !== null && (!Number.isFinite(v) || v < 0 || v > 10_000_000) ? 'Valor inválido.' : ''; };
  const valorTexto = (v) => (v == null ? '' : String(v).replace('.', ','));

  async function novo() {
    const u = ui(); if (!est.id) return;
    const r = await pedir({ titulo: 'Novo negócio', aviso: 'Outro serviço ou produto para esta cliente. O que já está em andamento continua.', ok: 'Abrir negócio',
      campos: [{ nome: 'nome', rotulo: 'O que é', dica: 'Ex.: Manutenção' }, { nome: 'valor', rotulo: 'Valor (R$)', dica: '159', numero: true, max: 14 }],
      validar: (v) => (!v.nome.trim() ? 'Diga o que é o negócio.' : valorRuim(v.valor)) });
    if (!r) return;
    try { await depois(await u.post(`/api/conversas/${est.id}/negocios`, { nome: r.nome.trim(), valor: lerValor(r.valor) }), `Negócio “${r.nome.trim()}” aberto ✓`); }
    catch (x) { u.toast(x.message); }
  }
  async function editar(n) {
    const u = ui(); if (!est.id || !n.id) return;
    const r = await pedir({ titulo: 'Mudar valor', aviso: n.principal ? 'É o valor do cartão desta cliente no Pipeline.' : null,
      campos: [{ nome: 'valor', rotulo: 'Valor (R$)', valor: valorTexto(n.valor), dica: 'Vazio = sem valor', numero: true, max: 14 }, { nome: 'nome', rotulo: 'Nome do negócio', valor: n.nomeProprio || '', dica: n.nome }],
      validar: (v) => valorRuim(v.valor) });
    if (!r) return;
    const corpo = { valor: lerValor(r.valor), ...(r.nome.trim() !== (n.nomeProprio || '') ? { nome: r.nome.trim() || null } : {}) };
    try {
      const res = await u.api(`/api/conversas/${est.id}/negocios/${n.id}`, { method: 'PATCH', body: JSON.stringify(corpo) });
      await depois(res, 'Valor salvo ✓');
    } catch (x) { u.toast(x.message); }
  }

  /* ---------- Pipeline ---------- */
  const tem = (cartao) => Array.isArray(cartao?.negocios) && cartao.negocios.length > 1;
  function pilha(u, cartao, etapaId, o = {}) {
    if (!tem(cartao)) return null;
    const aqui = cartao.negocios.filter((n) => n.aqui);
    const outros = cartao.negocios.filter((n) => !n.aqui && n.situacao !== 'perdido');
    if (o.modo === 'tambem') {
      if (!outros.length) return null;
      const n = outros[0];
      const l = h('div', 'ng-tambem'); l.style.setProperty('--ng', n.etapa?.cor || '#94a3b8');
      const t = h('span'); t.append(document.createTextNode('Também: '), h('b', '', `${n.nome}${n.valor != null ? ' ' + dinheiro(n.valor) : ''}`), document.createTextNode(` · ${n.etapa?.nome || ''}${outros.length > 1 ? ` (+${outros.length - 1})` : ''}`));
      l.append(h('i'), t);
      return l;
    }
    const caixa = h('div', 'ng-pilha');
    for (const n of aqui) {
      const l = h('div', 'ng-linha'); l.style.setProperty('--ng', n.etapa?.cor || '#94a3b8');
      l.append(h('i'), h('span', '', n.nome), h('b', '', n.valor != null ? dinheiro(n.valor) : 'R$ —'));
      l.title = n.principal ? 'Negócio principal (a conversa segue este)' : 'Negócio nesta etapa';
      caixa.append(l);
    }
    for (const n of outros.slice(0, 3)) {
      const l = h('div', 'ng-linha ng-outro'); l.style.setProperty('--ng', n.etapa?.cor || '#94a3b8');
      l.append(h('i'), h('span', '', `+ ${n.nome}${n.valor != null ? ' ' + dinheiro(n.valor) : ''} · ${n.etapa?.nome || ''}${n.situacao === 'ganho' ? ' ✓' : ''}`));
      l.title = `${n.nome} · ${n.etapa?.nome || 'sem etapa'}`;
      caixa.append(l);
    }
    if (outros.length > 3) caixa.append(h('div', 'ng-linha ng-outro', `+ ${outros.length - 3} outro(s)`));
    if (cartao.totalCliente != null) { const t = h('div', 'ng-tot'); t.append(h('span', '', `${cartao.negocios.length} negócios`), h('b', '', `Total ${dinheiro(cartao.totalCliente)}`)); caixa.append(t); }
    return caixa;
  }
  const empilhado = (cartao) => tem(cartao);

  /**
   * Pipeline: mover o cartão da coluna `deId` para `paraId`. Quando o principal não está nesta coluna, quem vai é o
   * negócio desta coluna (a conversa fica onde está). Devolve true quando tratou (senão o quadro move a conversa).
   */
  async function moverNoQuadro(u, cartao, paraId, perda) {
    if (!tem(cartao) || cartao.principalAqui) return false;
    const n = cartao.negocios.find((x) => x.aqui && x.id);
    if (!n) return false;
    await u.post(`/api/conversas/${cartao.conversaId}/negocios/${n.id}/mover`, { etapaId: paraId, ...(perda ? { perda } : {}) });
    return true;
  }

  /* ---------- regra do dono (gestão) ---------- */
  function itemMenu(ctx, icone) {
    if (!gestao()) return null;
    return { nome: 'Vários negócios por cliente', info: 'Ligar, máximo de abertos e manutenção do pós-venda', icone: icone || IC.pilha, acao: () => abrirConfig(ctx) };
  }
  async function abrirConfig(ctx) {
    const u = ui();
    let cfg, funis;
    try { [cfg, funis] = await Promise.all([u.api('/api/negocios/config'), u.api('/api/funis')]); } catch (x) { u.toast(x.message); return; }
    const pv = cfg.posVenda || {};
    const opEtapas = [['', 'Primeira etapa aberta do funil'], ...(Array.isArray(funis) ? funis : []).flatMap((f) => (f.etapas || []).map((e) => [`${f.id}|${e.id}`, `${f.nome} › ${e.nome}`]))];
    const grupo = h('div', 'ng-grupo');
    const r = await pedir({
      titulo: 'Vários negócios por cliente',
      aviso: 'A cliente pode ter mais de um negócio aberto (ex.: o serviço agendado e a manutenção). Desligado, fica 1 cartão por cliente, como hoje.',
      campos: [
        { nome: 'ligado', tipo: 'chave', rotulo: 'Ligado', valor: cfg.ligado, dica: 'Faixa de negócios na conversa e pilha no Pipeline' },
        { nome: 'max', rotulo: 'Máximo de negócios abertos por cliente', tipo: 'escolha', valor: String(cfg.maxAbertos), opcoes: Array.from({ length: 10 }, (_, i) => [String(i + 1), String(i + 1)]) },
        { nome: 'pvLigado', tipo: 'chave', rotulo: 'Pós-venda: abrir a manutenção sozinho', valor: pv.ligado, dica: 'Ao ganhar um negócio, abre o de manutenção', grupo },
        { nome: 'pvNome', rotulo: 'Nome do negócio', valor: pv.nome || 'Manutenção', grupo },
        { nome: 'pvValor', rotulo: 'Valor (R$)', valor: valorTexto(pv.valor), dica: 'Vazio = sem valor', numero: true, max: 14, grupo },
        { nome: 'pvEtapa', rotulo: 'Começa em', tipo: 'escolha', valor: pv.etapaId ? `${pv.funilId || (funis || []).find((f) => f.sistema)?.id}|${pv.etapaId}` : '', opcoes: opEtapas, grupo },
      ],
      validar: (v) => (!v.pvNome.trim() ? 'Dê um nome ao negócio de manutenção.' : valorRuim(v.pvValor)),
    });
    if (!r) return;
    const [funilId, etapaId] = r.pvEtapa ? r.pvEtapa.split('|') : [null, null];
    try {
      await u.api('/api/negocios/config', { method: 'PUT', body: JSON.stringify({ ligado: r.ligado, maxAbertos: Number(r.max), posVenda: { ligado: r.pvLigado, nome: r.pvNome.trim(), valor: lerValor(r.pvValor), funilId: funilId || null, etapaId: etapaId || null } }) });
      u.toast(r.ligado ? 'Vários negócios por cliente: ligado ✓' : 'Vários negócios por cliente: desligado');
      est.em = 0; if (u.estado?.detalhe?.conversa) faixa(u.estado.detalhe.conversa);
      window.SintoniaTelas?.funil?.recarregar?.();
    } catch (x) { u.toast(x.message); }
  }

  /** Quem mexeu num negócio pelo Pipeline: a faixa da conversa aberta lê de novo. */
  function invalidar() { est.em = 0; const c = ui()?.estado?.detalhe?.conversa; if (c) faixa(c); }

  window.SintoniaNegocios = { faixa, pilha, empilhado, moverNoQuadro, itemMenu, abrirConfig, invalidar };
})();
