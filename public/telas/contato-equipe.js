/* contato-equipe (dono 01/12): "Mover para Equipe" — window.SintoniaContatoEquipe.
 * Uma conversa do WhatsApp de alguém da equipe sai de Conversas e vai para a aba Equipe, na seção
 * "Contatos da equipe no WhatsApp". Ela continua funcionando (ler e responder pelo mesmo número), mas a IA e as
 * mensagens automáticas não falam com ela, e ela sai dos números, do Pipeline e dos relatórios.
 * Servidor: src/contato-equipe (POST /api/conversas/:id/equipe { equipe }, GET /api/equipe/contatos).
 * Ganchos: conversas-gestos.js (acoes(c) no segurar/"Mais"; fazer(acao, c)), topo-conversa.js (⋯ da conversa aberta),
 * equipe.js (secao(itens, busca) no fim da lista; naoLidas() no contador) e app.html (conversa(c) ao desenhar a conversa).
 * Só a gestão (permissão "Equipe e usuários") move. Texto do servidor entra sempre por textContent. */
(() => {
  const ui = window.Sintonia && window.Sintonia.ui;
  if (!ui) return;
  const { api, post, el, toast, estado } = ui;

  const ic = (d, w = 1.8) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="${w}" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
  const SVG = {
    equipe: ic('<circle cx="9" cy="8" r="3"/><path d="M3.5 19a5.5 5.5 0 0 1 11 0"/><circle cx="17" cy="9" r="2.4"/><path d="M15.5 14.2A4.5 4.5 0 0 1 21 18.5"/>'),
    voltar: ic('<path d="M20.5 11.5a8.5 8.5 0 0 1-12.4 7.6L3.5 20.5l1.4-4.4A8.5 8.5 0 1 1 20.5 11.5Z"/><path d="M14.5 9 11 12.5l3.5 3.5"/>'),
    abrir: ic('<path d="M20.5 11.5a8.5 8.5 0 0 1-12.4 7.6L3.5 20.5l1.4-4.4A8.5 8.5 0 1 1 20.5 11.5Z"/>'),
    fechar: ic('<path d="M6 6l12 12M18 6 6 18"/>', 2),
    mais: ic('<circle cx="5" cy="12" r="1" fill="currentColor"/><circle cx="12" cy="12" r="1" fill="currentColor"/><circle cx="19" cy="12" r="1" fill="currentColor"/>', 2),
    zap: '<svg viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M12 3.2a8.8 8.8 0 0 0-7.5 13.4L3.3 20.8l4.3-1.1A8.8 8.8 0 1 0 12 3.2Zm4.6 12.3c-.2.5-1.1 1-1.6 1.1-.4.1-.9.1-1.5-.1a13.6 13.6 0 0 1-1.4-.5 10.8 10.8 0 0 1-4.1-3.6c-.3-.4-1-1.3-1-2.5s.6-1.8.9-2c.2-.3.5-.3.6-.3h.5c.1 0 .4 0 .5.4l.7 1.7c.1.1.1.3 0 .4l-.3.4-.3.4c-.1.1-.2.3-.1.5.2.3.7 1.2 1.5 1.9 1 .9 1.9 1.2 2.1 1.3.3.1.4.1.6-.1l.7-.9c.2-.2.3-.2.6-.1l1.6.8c.2.1.4.2.5.3.1.1.1.6-.1 1.1Z"/></svg>',
  };

  const CSS = `
  /* seção da aba Equipe */
  .ce-secao { display: flex; align-items: center; gap: 8px; padding: 14px 16px 6px; font-size: 12px; font-weight: 800; letter-spacing: .06em; text-transform: uppercase; color: var(--sub); }
  .ce-secao svg { width: 15px; height: 15px; color: #16a34a; flex: none; }
  .ce-item { position: relative; }
  .ce-av { position: relative; flex: none; display: inline-grid; }
  .ce-av .avatar { color: #fff; }
  .ce-zap { position: absolute; right: -2px; bottom: -2px; width: 18px; height: 18px; border-radius: 50%; display: grid; place-items: center; background: #25d366; color: #fff; box-shadow: 0 0 0 2px var(--fundo); }
  .ce-zap svg { width: 12px; height: 12px; }
  .ce-item .nome { display: inline-flex; align-items: center; gap: 6px; min-width: 0; }
  .ce-item .nome span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .ce-item .ce-quem { flex: none; font-size: 11px; font-weight: 600; color: var(--sub); padding: 1px 6px; border-radius: 999px; box-shadow: inset 0 0 0 1px var(--linha); }
  .ce-item.tem-nova .nome span { font-weight: 700; }
  .ce-item .hora.nova { color: #106ebe; font-weight: 600; }
  html[data-tema="escuro"] .ce-item .hora.nova { color: #0ffcbe; }
  .ce-item .ce-mais { all: unset; cursor: pointer; position: absolute; right: 8px; top: 50%; translate: 0 -50%; width: 30px; height: 30px; border-radius: 50%; display: none; place-items: center; color: var(--sub); background: var(--painel); box-shadow: var(--sombra); }
  .ce-item .ce-mais svg { width: 18px; height: 18px; }
  @media (hover: hover) { .ce-item:hover .ce-mais, .ce-item .ce-mais:focus-visible { display: grid; } }
  .ce-vazio { padding: 2px 16px 12px; font-size: 13px; line-height: 18px; color: var(--sub); }
  /* conversa aberta de alguém da equipe */
  .ce-faixa { flex: none; display: flex; align-items: center; gap: 10px; margin: 8px 12px 0; padding: 8px 10px 8px 12px; border-radius: 12px; font-size: 13px; line-height: 17px; color: var(--texto);
    background: color-mix(in srgb, #106ebe 9%, var(--painel)); box-shadow: inset 0 0 0 1px color-mix(in srgb, #106ebe 25%, transparent); }
  html[data-tema="escuro"] .ce-faixa { background: color-mix(in srgb, #3aa0ff 12%, var(--painel)); box-shadow: inset 0 0 0 1px color-mix(in srgb, #0ffcbe 30%, transparent); }
  .ce-faixa[hidden] { display: none; }
  .ce-faixa .ce-ic { flex: none; display: grid; place-items: center; width: 22px; height: 22px; color: #106ebe; }
  .ce-faixa .ce-ic svg { width: 20px; height: 20px; }
  html[data-tema="escuro"] .ce-faixa .ce-ic { color: #0ffcbe; }
  .ce-faixa span { flex: 1; min-width: 0; color: var(--texto); opacity: 1; }
  @media (max-width: 760px) { .ce-faixa { flex-wrap: wrap; row-gap: 6px; } .ce-faixa span { flex-basis: calc(100% - 40px); } .ce-faixa button { margin-left: 32px; } }
  .ce-faixa b { font-weight: 700; }
  .ce-faixa button { all: unset; cursor: pointer; flex: none; padding: 5px 10px; border-radius: 999px; font-size: 12.5px; font-weight: 600; color: #106ebe; background: var(--fundo); box-shadow: inset 0 0 0 1px var(--linha); }
  html[data-tema="escuro"] .ce-faixa button { color: #0ffcbe; }
  .ce-faixa button:focus-visible { outline: 2px solid #3aa0ff; outline-offset: 2px; }
  /* sem "quem atende/IA" nem agendar para quem é da equipe */
  #v-conversas.ce-eh-equipe #modo, #v-conversas.ce-eh-equipe #topo-agendar, #v-conversas.ce-eh-equipe #sugestao,
  #v-conversas.ce-eh-equipe #topo-radar, #v-conversas.ce-eh-equipe #cux-radar, #v-conversas.ce-eh-equipe .enc-linha, #v-conversas.ce-eh-equipe .chat-topo .enc-sel { display: none !important; }
  /* folha de opções da linha */
  dialog.folha.ce-folha .ce-sub { margin: -4px 0 12px; text-align: center; font-size: 14px; color: var(--sub); }
  `;
  document.head.append(el('style', { text: CSS }));

  const st = { contatos: [], naoLidas: 0, podeMover: false, versao: '', carregou: false, voltarParaEquipe: false };

  /** Pode mover para a Equipe? Permissão "Equipe e usuários" (gestão). */
  const podeMover = () => {
    const eu = estado.eu;
    if (!eu) return false;
    if (eu.permissoes && typeof eu.permissoes.equipe === 'boolean') return eu.permissoes.equipe;
    return ui.ehGestor ? ui.ehGestor(eu) : eu.papel === 'admin' || eu.papel === 'direcao';
  };
  const nomeDe = (c) => (ui.nomeDe ? ui.nomeDe(c) : c.nome || c.telefone || 'Contato');
  const primeiro = (n) => String(n || '').trim().split(/\s+/)[0] || 'Esta pessoa';

  // ------------------------------------------------------------ mover / voltar

  async function mover(c, equipe) {
    const nome = nomeDe(c);
    const ok = await (window.SintoniaPergunta
      ? window.SintoniaPergunta(equipe
        ? { titulo: `${primeiro(nome)} é da equipe?`, texto: 'A conversa sai de Conversas e vai para Equipe. Você continua lendo e respondendo pelo mesmo número; a IA e as mensagens automáticas não falam com ela.', ok: 'Mover para Equipe' }
        : { titulo: `Voltar ${primeiro(nome)} para Conversas?`, texto: 'A conversa volta a ser de cliente: aparece em Conversas, no Pipeline e nos números, e a IA pode responder de novo.', ok: 'Voltar para Conversas' })
      : Promise.resolve(confirm(equipe ? `${nome} é da equipe? A conversa sai de Conversas e vai para Equipe.` : `Voltar ${nome} para Conversas?`)));
    if (!ok) return false;
    try {
      const r = await post(`/api/conversas/${c.id}/equipe`, { equipe });
      toast(r.texto || (equipe ? `${nome} foi para Equipe.` : `${nome} voltou para Conversas.`));
    } catch (x) { toast(x.message || 'Não deu agora.'); return false; }
    // Some da lista de Conversas na hora (sem esperar a próxima atualização).
    if (equipe && Array.isArray(estado.conversas)) {
      const i = estado.conversas.findIndex((x) => x.id === c.id);
      if (i >= 0) estado.conversas.splice(i, 1);
    }
    if (estado.detalhe?.conversa?.id === c.id) {
      if (equipe) estado.detalhe.conversa.equipeEm = new Date().toISOString(); else delete estado.detalhe.conversa.equipeEm;
      conversa(estado.detalhe.conversa);
    }
    ui.atualizar?.();
    await carregar(true);
    return true;
  }

  /** Ações para os gestos da lista de Conversas (segurar, "Mais") e o ⋯ da conversa aberta. */
  function acoes(c) {
    if (!c || !podeMover() || !/^\d{8,15}$/.test(String(c.telefone || '').replace(/\D/g, '')) && !c.equipeEm) return [];
    return c.equipeEm
      ? [{ acao: 'ce-voltar', svg: SVG.voltar, texto: 'Voltar para Conversas', sub: 'Volta a ser conversa de cliente' }]
      : [{ acao: 'ce-mover', svg: SVG.equipe, texto: 'Mover para Equipe', sub: 'É alguém da equipe: sai de Conversas' }];
  }
  function fazer(acao, c) {
    if (acao === 'ce-mover') return mover(c, true);
    if (acao === 'ce-voltar') return mover(c, false);
  }

  // ------------------------------------------------------------ conversa aberta

  function faixa() {
    let f = document.getElementById('ce-faixa');
    if (!f) {
      const msgs = document.getElementById('msgs'); if (!msgs) return null;
      f = el('div', { class: 'ce-faixa', id: 'ce-faixa', role: 'note', hidden: '' });
      msgs.before(f);
    }
    return f;
  }
  /** Gancho do app.html (desenharConversa): faixa "Contato da equipe" e o jeito da tela para quem é da equipe. */
  function conversa(c) {
    const eq = Boolean(c?.equipeEm);
    document.getElementById('v-conversas')?.classList.toggle('ce-eh-equipe', eq);
    const f = faixa(); if (!f) return;
    if (!eq) { f.hidden = true; st.voltarParaEquipe = false; return; }
    const texto = el('span', {}, el('b', { text: 'Contato da equipe.' }), document.createTextNode(' A IA e as mensagens automáticas não falam com ela. Fica na aba Equipe.'));
    const partes = [el('i', { class: 'ce-ic', html: SVG.equipe }), texto];
    if (podeMover()) partes.push(el('button', { type: 'button', text: 'Voltar para Conversas', onclick: () => mover(c, false) }));
    f.replaceChildren(...partes);
    f.hidden = false;
  }

  /** Gancho do app.html (desenharDono): no topo, "Contato da equipe" no lugar da etapa. */
  function topo(c) {
    const sub = document.getElementById('c-sub');
    if (!c?.equipeEm || !sub || sub.classList.contains('digitando') || sub.textContent) return;
    sub.textContent = 'Contato da equipe';
  }

  /** Abre a conversa (a mesma tela de Conversas); no celular, o voltar leva de novo para a aba Equipe. */
  function abrir(id) {
    st.voltarParaEquipe = true;
    ui.abrir(id);
  }
  document.getElementById('voltar')?.addEventListener('click', () => {
    if (!st.voltarParaEquipe) return;
    st.voltarParaEquipe = false;
    setTimeout(() => window.SintoniaTelas?.equipe?.abrir?.(), 0);
  });

  // ------------------------------------------------------------ aba Equipe

  function folhaOpcoes(c) {
    document.getElementById('ce-folha')?.remove();
    const d = el('dialog', { class: 'folha ce-folha', id: 'ce-folha', 'aria-label': nomeDe(c) });
    const ir = (fn) => () => { d.close(); setTimeout(fn, 60); };
    const op = (svg, titulo, sub, onclick) => el('button', { type: 'button', html: svg, onclick }, el('span', {}, el('b', { text: titulo }), sub ? el('small', { text: sub }) : null));
    d.append(
      el('div', { class: 'folha-topo' }, el('span'), el('h2', { text: nomeDe(c) }), el('button', { type: 'button', class: 'icone fechar-folha', 'aria-label': 'Fechar', html: SVG.fechar, onclick: () => d.close() })),
      el('p', { class: 'ce-sub', text: 'Contato da equipe no WhatsApp' }),
      el('div', { class: 'folha-lista' },
        op(SVG.abrir, 'Abrir conversa', null, ir(() => abrir(c.id))),
        st.podeMover ? op(SVG.voltar, 'Voltar para Conversas', 'Volta a ser conversa de cliente', ir(() => mover({ ...c, equipeEm: c.equipeEm || true }, false))) : null));
    d.addEventListener('click', (e) => { if (e.target === d) d.close(); });
    d.addEventListener('close', () => setTimeout(() => d.remove(), 300));
    document.body.append(d);
    d.showModal();
  }

  function avatarDe(c) {
    let a;
    if (c.usuario && window.SintoniaFotos?.url?.(c.usuario.id)) {
      a = el('span', { class: 'avatar p', text: '' });
      window.SintoniaFotos.aplicar(a, c.usuario.id);
    } else a = ui.avatar({ id: c.id, nome: c.nome, telefone: c.telefone }, 'p');
    return el('span', { class: 'ce-av' }, a, el('i', { class: 'ce-zap', title: 'WhatsApp', 'aria-label': 'WhatsApp', html: SVG.zap }));
  }

  function linha(c) {
    const nome = c.usuario?.nome || nomeDe(c);
    const previa = el('span', { class: 'previa' });
    if (c.ultima) {
      if (c.ultima.autor === 'equipe') previa.append(el('b', { text: (c.ultima.autorNome ? primeiro(c.ultima.autorNome) : 'Equipe') + ': ' }));
      const t = ui.textoPrevia ? ui.textoPrevia(c.ultima) : c.ultima.texto;
      previa.append(document.createTextNode(String(t || '').replace(/\s+/g, ' ')));
    } else previa.textContent = 'Nenhuma mensagem ainda';
    const b = el('button', { class: 'item ce-item' + (c.naoLidas ? ' tem-nova' : ''), type: 'button', role: 'listitem', 'data-id': c.id, 'aria-current': String(estado.aberta === c.id), onclick: () => abrir(c.id) },
      avatarDe(c),
      el('div', { class: 'corpo' },
        el('div', { class: 'l1' },
          el('span', { class: 'nome' }, el('span', { text: nome }), c.usuario ? el('i', { class: 'ce-quem', text: 'Sintonia', title: 'Usa a Sintonia' }) : null),
          el('span', { class: 'hora' + (c.naoLidas ? ' nova' : ''), text: c.ultima ? ui.horaLista(c.ultima.em) : '' })),
        el('div', { class: 'l2' }, previa, c.naoLidas ? el('span', { class: 'badge', text: String(c.naoLidas > 99 ? '99+' : c.naoLidas), 'aria-label': `${c.naoLidas} não lidas` }) : null)));
    // Segurar o dedo ou botão direito: opções (como na lista de Conversas). No computador, também o ⋯ ao passar o mouse.
    let t = 0, segurou = false;
    b.addEventListener('contextmenu', (e) => { e.preventDefault(); folhaOpcoes(c); });
    b.addEventListener('pointerdown', (e) => { if (e.pointerType === 'mouse') return; segurou = false; t = setTimeout(() => { segurou = true; try { navigator.vibrate?.(12); } catch {} folhaOpcoes(c); }, 450); });
    for (const ev of ['pointerup', 'pointercancel', 'pointerleave']) b.addEventListener(ev, () => clearTimeout(t));
    b.addEventListener('click', (e) => { if (segurou) { e.preventDefault(); e.stopImmediatePropagation(); segurou = false; } }, true);
    const mais = el('span', { class: 'ce-mais', role: 'button', tabindex: '0', title: 'Opções', 'aria-label': `Opções de ${nome}`, html: SVG.mais });
    mais.addEventListener('click', (e) => { e.stopPropagation(); e.preventDefault(); folhaOpcoes(c); });
    mais.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); e.stopPropagation(); folhaOpcoes(c); } });
    b.append(mais);
    return b;
  }

  /** Gancho do equipe.js: a seção vai no fim da lista da Equipe (depois das salas internas). */
  function secao(itens, busca) {
    if (!itens) return;
    itens.querySelectorAll(':scope > .ce-bloco').forEach((x) => x.remove());
    const q = String(busca || '').toLowerCase();
    const lista = st.contatos.filter((c) => !q || String(c.usuario?.nome || c.nome || '').toLowerCase().includes(q) || String(c.telefone).includes(q.replace(/\D/g, '') || '§') || String(c.ultima?.texto || '').toLowerCase().includes(q));
    if (!lista.length && (q || !st.podeMover)) return;
    // Sem nenhum ainda: uma dica curta (só para quem pode mover), sem ocupar a tela.
    const bloco = el('div', { class: 'ce-bloco', role: 'group', 'aria-label': 'Contatos da equipe no WhatsApp' },
      el('div', { class: 'ce-secao', html: SVG.zap }, el('span', { text: 'Contatos da equipe no WhatsApp' })),
      ...(lista.length ? lista.map(linha) : [el('div', { class: 'ce-vazio', text: 'Alguém da equipe fala com vocês pelo WhatsApp? Em Conversas, segure a conversa (ou clique com o botão direito) e escolha “Mover para Equipe”.' })]));
    itens.append(bloco);
  }

  // ------------------------------------------------------------ atualizar

  async function carregar(forcar) {
    if (!estado.eu || (document.hidden && !forcar)) return;
    let r;
    try { r = await api('/api/equipe/contatos'); } catch { return; }
    const versao = JSON.stringify(r);
    st.carregou = true;
    st.podeMover = Boolean(r.podeMover);
    if (versao === st.versao && !forcar) return;
    st.versao = versao;
    st.contatos = r.contatos || [];
    st.naoLidas = r.naoLidas || 0;
    window.SintoniaTelas?.equipe?.redesenhar?.();
  }

  async function iniciar() {
    for (let i = 0; i < 100 && !estado.eu; i++) await new Promise((r) => setTimeout(r, 150));
    if (!estado.eu) return;
    await carregar(true);
    setInterval(() => carregar(false), 8000);
    addEventListener('visibilitychange', () => { if (!document.hidden) carregar(false); });
    addEventListener('sintonia:fotos', () => window.SintoniaTelas?.equipe?.redesenhar?.());
  }

  window.SintoniaContatoEquipe = { acoes, fazer, mover, conversa, topo, secao, abrir, naoLidas: () => (st.contatos.length ? st.contatos.filter((c) => c.naoLidas > 0).length : st.naoLidas > 0 ? 1 : 0), /* dono 01/12: contatos com mensagem nova */ recarregar: () => carregar(true) };
  iniciar();
})();
