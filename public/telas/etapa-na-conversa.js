/* etapa-na-conversa (dono 28/11, modelo 2 escolhido): em Conversas, a etapa do funil em que o lead está.
 * - Lista: barra da cor da etapa na beirada esquerda do item + nome da etapa (colorido) antes da prévia.
 * - Topo da conversa aberta: "Etapa: ● Agendado Sumaré ▾", que abre o menu para mudar a etapa ali mesmo
 *   (POST /api/conversas/:id/funis/:funilId). Etapa de perda pede o motivo pelo mesmo fluxo do Pipeline
 *   (ui.api chama window.SintoniaPerda.pedir quando o servidor responde codigo "motivo_perda").
 *   No computador fica debaixo do nome; no celular, numa linha própria logo abaixo do topo (não corta o nome da etapa).
 *   Quem não tem a permissão "crm_mover" vê a etapa, sem o menu.
 * Dados: a lista já traz conversa.etapa e conversa.unidade; nome e cor vêm do funil do sistema (GET /api/funis).
 * Quem está em Finalizado e tem etapa em outro funil (ex.: Pós-venda, em c.tags com funilId) mostra a de lá.
 * Ganchos no app.html: SintoniaEtapaConversa.item(c, linha) em desenharLista e .topo(c) em desenharDono.
 * Texto do servidor entra sempre por textContent. Estilos com prefixo .enc-.
 */
(() => {
  const ui = () => window.Sintonia && window.Sintonia.ui;
  const SETA = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m7 10 5 5 5-5"/></svg>';
  /* etapas antigas valem como a equivalente (igual a src/domain.ts) */
  const EQUIV = { novo_lead: 'entrada', interessada: 'em_conversa', manutencao: 'compareceu' };
  const CELULAR = matchMedia('(max-width: 760px)');

  const CSS = `
  .item.enc-barra { position: relative; }
  .item.enc-barra::before { content: ""; position: absolute; left: 0; top: 16px; bottom: 16px; width: 2px; border-radius: 0 2px 2px 0; background: var(--enc); }
  .item .enc-nap { color: color-mix(in srgb, var(--enc) 78%, var(--texto, #0d2240)); font-weight: 500; }
  html[data-tema="escuro"] .item .enc-nap { color: color-mix(in srgb, var(--enc) 55%, #fff); }
  .item .enc-nap::after { content: " · "; color: var(--sub); font-weight: 400; }

  .enc-sel { appearance: none; border: 0; margin: 0; font: inherit; background: none; text-align: left; box-sizing: border-box; --enc: #94a3b8; display: inline-flex; align-items: center; gap: 6px; height: 26px; padding: 0 9px; border-radius: 999px; max-width: 100%; min-width: 0;
    font-size: 12.5px; font-weight: 600; color: var(--texto); background: color-mix(in srgb, var(--enc) 13%, transparent); box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--enc) 38%, transparent); }
  button.enc-sel { cursor: pointer; padding-right: 6px; }
  .enc-sel small { font-size: 12px; font-weight: 500; color: var(--sub); flex: none; }
  .enc-sel i { width: 8px; height: 8px; border-radius: 50%; background: var(--enc); flex: none; }
  .enc-sel b { font-weight: 700; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .enc-sel svg { width: 15px; height: 15px; flex: none; color: var(--sub); }
  .enc-sel:focus-visible { outline: 2px solid var(--marca-azul, #106ebe); outline-offset: 2px; }
  html[data-tema="escuro"] .enc-sel { background: color-mix(in srgb, var(--enc) 22%, transparent); }
  /* computador: debaixo do nome, antes de "Sumaré · ver ficha" */
  .chat-topo .quem.enc-q { display: flex; flex-wrap: wrap; align-items: center; column-gap: 8px; row-gap: 3px; }
  .chat-topo .quem.enc-q #c-nome { flex-basis: 100%; min-width: 0; }
  .chat-topo .quem.enc-q #c-sub { flex: 1 1 0; min-width: 0; }
  .chat-topo .quem .enc-sel { flex: 0 1 auto; height: auto; padding: 0; gap: 5px; background: none; box-shadow: none; border-radius: 6px; }
  html[data-tema="escuro"] .chat-topo .quem .enc-sel { background: none; }
  .chat-topo .quem .enc-sel i { width: 7px; height: 7px; }
  .chat-topo .quem .enc-sel b { display: inline; font-size: 13px; font-weight: 500; color: color-mix(in srgb, var(--enc) 78%, var(--texto, #0d2240)); }
  html[data-tema="escuro"] .chat-topo .quem .enc-sel b { color: color-mix(in srgb, var(--enc) 55%, #fff); }
  .chat-topo .quem .enc-sel svg { width: 13px; height: 13px; margin-left: -2px; }
  @media (max-width: 760px) { .chat-topo .quem .enc-sel svg { display: none; } .chat-topo .quem .enc-sel { gap: 4px; } .chat-topo .quem .enc-sel i { width: 6px; height: 6px; } .chat-topo .quem .enc-sel b { font-size: 12px !important; } }
  .chat-topo .quem .enc-sel small { display: inline; font-size: 12px; }

  .enc-menu { position: fixed; z-index: 90; min-width: 230px; max-width: calc(100vw - 32px); max-height: calc(100vh - 32px); overflow-y: auto; padding: 6px; border-radius: 16px; background: #fff; border: 1px solid var(--vidro-borda, rgba(13,34,64,.12));
    box-shadow: 0 18px 40px rgba(13,34,64,.18); -webkit-backdrop-filter: blur(18px); backdrop-filter: blur(18px); display: grid; gap: 2px; }
  html[data-tema="escuro"] .enc-menu { background: #13253f; }
  .enc-menu h4 { margin: 4px 10px 6px; font-size: 11.5px; font-weight: 700; color: var(--sub); text-transform: uppercase; letter-spacing: .06em; }
  .enc-menu button { appearance: none; border: 0; margin: 0; font: inherit; background: none; text-align: left; box-sizing: border-box; --enc: #94a3b8; display: flex; align-items: center; gap: 10px; min-height: 42px; padding: 0 10px; border-radius: 10px; cursor: pointer; font-size: 14.5px; color: var(--texto); }
  .enc-menu button:hover, .enc-menu button:focus-visible { background: var(--vidro-item, rgba(127,127,127,.1)); }
  .enc-menu button i { width: 10px; height: 10px; border-radius: 50%; background: var(--enc); flex: none; }
  .enc-menu button[aria-checked="true"] { font-weight: 700; }
  .enc-menu button[aria-checked="true"]::after { content: "✓"; margin-left: auto; color: var(--marca-azul, #106ebe); }
  html[data-tema="escuro"] .enc-menu button[aria-checked="true"]::after { color: var(--marca-menta, #0ffcbe); }
  `;
  const estilo = document.createElement('style'); estilo.id = 'estilo-etapa-na-conversa'; estilo.textContent = CSS; document.head.append(estilo);
  const h = (tag, cls, txt) => { const e = document.createElement(tag); if (cls) e.className = cls; if (txt != null) e.textContent = txt; return e; };

  /* ---------- funis (cache de 5 min; ao chegar, redesenha o que está na tela) ---------- */
  let funis = null; let pedido = null; let carregadoEm = 0;
  function carregarFunis() {
    if (pedido || (funis && Date.now() - carregadoEm < 300_000)) return;
    const u = ui(); if (!u) return;
    pedido = u.api('/api/funis').then((r) => { const novo = JSON.stringify(r); const mudou = novo !== JSON.stringify(funis); funis = Array.isArray(r) ? r : []; carregadoEm = Date.now(); if (mudou) refazer(); })
      .catch(() => { carregadoEm = Date.now(); funis = funis || []; }).finally(() => { pedido = null; });
  }
  const sistema = () => (funis || []).find((f) => f.sistema);
  /** Etapa da conversa: { id, nome, cor, funilId } — a do Atendimento, ou a do Pós-venda para quem já foi finalizado. */
  function etapaDe(c) {
    const f = sistema(); if (!c || !f) return null;
    const chave = EQUIV[c.etapa] || c.etapa;
    if (chave === 'compareceu') {
      const outra = (c.tags || []).find((t) => t.funilId && t.funilId !== f.id && !/^entrada de leads$/i.test(t.nome));
      if (outra) return { id: outra.id, nome: outra.nome, cor: outra.cor, funilId: outra.funilId };
    }
    const da = (f.etapas || []).filter((x) => x.chaveSistema === chave);
    const e = da.find((x) => !x.unidade || x.unidade === c.unidade) || da[0];
    return e ? { id: e.id, nome: e.nome, cor: e.cor, funilId: f.id } : null;
  }
  const podeMover = () => { const eu = ui()?.estado?.eu; return !eu || !eu.permissoes || Boolean(eu.permissoes.crm_mover); };

  /* ---------- lista ---------- */
  function item(c, linha) {
    carregarFunis();
    linha.querySelector('.enc-nap')?.remove();
    const e = etapaDe(c);
    if (!e) { linha.classList.remove('enc-barra'); return; }
    linha.classList.add('enc-barra'); linha.style.setProperty('--enc', e.cor);
    const pv = linha.querySelector('.l2 .previa');
    if (pv) { const n = h('span', 'enc-nap', e.nome); n.title = 'Etapa: ' + e.nome; pv.prepend(n); }
  }

  /* ---------- topo da conversa aberta ---------- */
  let aberta = null;
  function topo(c) {
    aberta = c || null; carregarFunis();
    const quem = document.getElementById('abrir-ficha'); const cab = quem?.closest('.chat-topo');
    const e0 = c && etapaDe(c); const chave = e0 ? [c.id, e0.id, e0.nome, e0.cor, podeMover(), CELULAR.matches].join('|') : '';
    const ja = document.querySelector('.enc-linha .enc-sel, .chat-topo .enc-sel');
    if (chave && ja && ja.dataset.chave === chave) return; /* nada mudou: não troca o botão (não perde o foco) */
    document.querySelectorAll('.enc-linha, .chat-topo .enc-sel').forEach((x) => x.remove());
    quem?.classList.remove('enc-q');
    const e = e0; if (!e || !quem || !cab) return;
    const mover = podeMover();
    const s = h(mover ? 'button' : 'span', 'enc-sel'); s.style.setProperty('--enc', e.cor); s.dataset.chave = chave;
    /* celular: o topo é estreito; "Agendado Sumaré" vira "Agendado" (a unidade já é a da conversa) */
    const curto = CELULAR.matches && ((e.chaveSistema === 'agendada' && e.unidade) || /^agendad[oa]\s/i.test(e.nome)) ? e.nome.split(/\s+/)[0] : e.nome;
    s.append(h('i'), h('b', '', curto));
    if (mover) {
      s.type = 'button'; s.setAttribute('aria-haspopup', 'menu'); s.setAttribute('aria-label', `Etapa: ${e.nome}. Toque para mudar`);
      s.insertAdjacentHTML('beforeend', SETA);
      s.addEventListener('click', (ev) => { ev.stopPropagation(); abrirMenu(s, c, e); });
      s.addEventListener('keydown', (ev) => ev.stopPropagation()); /* Enter/Espaço não abrem a ficha */
    } else s.title = 'Etapa: ' + e.nome;
    /* dono 28/11 (modelo A): a etapa fica na linha de baixo do nome, no celular e no computador */
    quem.classList.add('enc-q'); document.getElementById('c-nome')?.after(s);
  }
  CELULAR.addEventListener?.('change', () => topo(aberta));

  function abrirMenu(botao, c, atual) {
    document.querySelector('.enc-menu')?.remove();
    const f = (funis || []).find((x) => x.id === atual.funilId); if (!f) return;
    const menu = h('div', 'enc-menu'); menu.setAttribute('role', 'menu');
    menu.append(h('h4', '', f.sistema ? 'Mudar etapa' : `Mudar etapa · ${f.nome}`));
    /* "Agendado <unidade>": só a da unidade da conversa. Conversa sem unidade (ou de unidade sem etapa própria):
       mostra todas, senão nenhuma aparece (dono 30/11: "o agendado Sumaré e Norte não aparece"). */
    const temDaUnidade = (f.etapas || []).some((x) => x.chaveSistema === 'agendada' && x.unidade && x.unidade === c.unidade);
    for (const x of f.etapas || []) {
      if (temDaUnidade && x.chaveSistema === 'agendada' && x.unidade && x.unidade !== c.unidade && x.id !== atual.id) continue;
      const b = h('button'); b.type = 'button'; b.setAttribute('role', 'menuitemradio'); b.setAttribute('aria-checked', String(x.id === atual.id));
      b.style.setProperty('--enc', x.cor); b.append(h('i'), h('span', '', x.nome));
      b.addEventListener('click', () => { fechar(); if (x.id !== atual.id) mover(c, f, x); });
      menu.append(b);
    }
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

  async function mover(c, f, x) {
    const u = ui();
    try {
      /* etapa de perda: ui.api abre a escolha do motivo (SintoniaPerda) e manda de novo com ele */
      await u.post(`/api/conversas/${c.id}/funis/${f.id}`, { etapaId: x.id });
      u.toast(`Etapa: ${x.nome}`);
      await u.atualizar?.();
    } catch (err) {
      if (!err.cancelado) u.toast(err.message || 'Não deu para mudar a etapa.');
    }
  }

  /* redesenha o que está na tela (quando o funil chega ou muda) */
  function refazer() {
    const u = ui(); if (!u) return;
    const porId = new Map((u.estado?.conversas || []).map((c) => [c.id, c]));
    document.querySelectorAll('#itens .item[data-id]').forEach((l) => { const c = porId.get(l.dataset.id); if (c) item(c, l); });
    if (u.estado?.detalhe?.conversa) topo(u.estado.detalhe.conversa);
  }

  /** Cor da etapa do funil do sistema pela chave (para os filtros). */
  const corEtapa = (chave) => (sistema()?.etapas || []).find((e) => e.chaveSistema === chave)?.cor || null;
  window.SintoniaEtapaConversa = { item, topo, etapaDe, refazer, corEtapa };
  carregarFunis();
})();
