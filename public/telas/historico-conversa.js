/* historico-conversa (dono 01/12): "precisa ficar na conversa o histórico caso tenha movido cliente CRM, ligação,
 * assim como está dizendo que o cliente passou".
 * Registra window.SintoniaHistoricoConversa.intercalar(caixa, conversa, mensagens) (gancho do app.html, bloco
 * "historico-conversa", no fim de desenharConversa): pede GET /api/conversas/:id/historico e põe as linhas
 * ("Movida para Agendado Norte por Vinícius", "Ligação de Vinícius", "Passou para Tássia") entre as mensagens de
 * #msgs, pela hora, no mesmo jeito da linha "A cliente passou a falar pelo…". Nada é gravado como mensagem.
 * Cada mensagem desenhada leva data-em (app.html); as linhas daqui levam a classe .hc-linha e são refeitas a cada
 * desenho (não duplicam ao puxar para atualizar ou quando chega mensagem nova).
 * E window.SintoniaTelas.historicoConversa.configurar(): Configurações › Atendimento › Histórico na conversa.
 * Texto do servidor entra sempre por textContent. Claro e escuro, celular e computador. Sem animação em loop.
 */
(() => {
  const CSS = `
  .sistema.hc-linha { display: inline-flex; align-items: center; gap: 8px; padding: 5px 12px 5px 6px; background: var(--vidro-item, var(--painel)); color: var(--texto); opacity: 1;
    box-shadow: inset 0 0 0 1px var(--vidro-borda, var(--linha)); text-align: left; max-width: min(92%, 560px); line-height: 1.35; }
  /* acima do véu do papel de parede (.chat::before), como os balões; vale também para a linha "A cliente passou a falar pelo…" */
  .msgs > .sistema.hc-linha, .msgs > .sistema.cu-troca { position: relative; }
  .hc-linha .hc-ic { width: 20px; height: 20px; flex: none; border-radius: 50%; display: grid; place-items: center; color: #fff; background: linear-gradient(135deg, #106ebe, #3aa0ff); }
  .hc-linha .hc-ic svg { width: 12px; height: 12px; }
  .hc-linha.t-perda .hc-ic, .hc-linha.t-ligacao_perdida .hc-ic { background: linear-gradient(135deg, #d93636, #f26b6b); }
  .hc-linha.t-ligacao .hc-ic { background: linear-gradient(135deg, #15803d, #22c55e); }
  .hc-linha.t-responsavel .hc-ic { background: linear-gradient(135deg, #0a8f7a, #14b8a6); }
  .hc-linha.t-serena .hc-ic { background: linear-gradient(135deg, #106ebe, #3aa0ff); } /* ia-so-aqui */
  .hc-linha .hc-tx { min-width: 0; overflow-wrap: anywhere; }
  .hc-linha .hc-hora { flex: none; font-size: 11px; color: var(--sub); font-variant-numeric: tabular-nums; margin-left: 2px; }
  html[data-tema="escuro"] .hc-linha .hc-ic { box-shadow: 0 0 0 1px rgba(255,255,255,.08); }
  @media (max-width: 760px) { .sistema.hc-linha { max-width: 94%; font-size: 12px; } }

  dialog.hc-folha { width: min(520px, 100vw); color: var(--texto); max-height: 92dvh; overflow: auto; }
  .hc-folha h2 { font-size: 18px; font-weight: 800; margin: 0; text-align: center; }
  .hc-folha .hc-desc { margin: 2px 0 12px; text-align: center; font-size: 13.5px; color: var(--sub); line-height: 1.45; }
  .hc-l { display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: 10px; align-items: center; padding: 10px 12px; border-radius: 16px; background: var(--vidro-item, var(--painel)); box-shadow: inset 0 0 0 1px var(--vidro-borda, var(--linha)); margin-bottom: 8px; }
  .hc-l b { display: block; font-size: 15px; }
  .hc-l small { display: block; font-size: 12.5px; color: var(--sub); line-height: 1.35; margin-top: 2px; }
  .hc-l.sub { margin-left: 14px; }
  .hc-l.apagada { opacity: .5; }
  .hc-sw { all: unset; cursor: pointer; width: 46px; height: 28px; border-radius: 999px; background: color-mix(in srgb, var(--sub) 35%, transparent); position: relative; flex: none; }
  .hc-sw::after { content: ""; position: absolute; top: 3px; left: 3px; width: 22px; height: 22px; border-radius: 50%; background: #fff; box-shadow: 0 1px 3px rgba(0,0,0,.25); transition: transform .18s; }
  .hc-sw[aria-checked="true"] { background: linear-gradient(90deg, #106ebe, #3aa0ff); }
  .hc-sw[aria-checked="true"]::after { transform: translateX(18px); }
  .hc-sw:focus-visible { outline: 2px solid var(--marca-menta, #0ffcbe); outline-offset: 2px; }
  .hc-sw[aria-disabled="true"] { opacity: .55; cursor: default; }
  .hc-exemplo { display: grid; justify-items: center; gap: 6px; padding: 12px 8px 14px; margin: 0 0 12px; border-radius: 16px; background: var(--fundo); box-shadow: inset 0 0 0 1px var(--vidro-borda, var(--linha)); }
  .hc-exemplo .sistema { margin: 0; }
  .hc-vazio { font-size: 13.5px; color: var(--sub); text-align: center; padding: 14px 6px; }
  .hc-erro { color: #d93636; font-size: 13.5px; font-weight: 700; text-align: center; padding: 10px; }
  html[data-tema="escuro"] .hc-erro { color: #ff8a80; }
  `;
  const P = (d) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">${d}</svg>`;
  const IC = {
    etapa: P('<path d="M4 12h12"/><path d="m12 7 5 5-5 5"/><path d="M20 5v14"/>'),
    perda: P('<path d="M7 7l10 10M17 7 7 17"/>'),
    negocio: P('<rect x="4" y="7.5" width="16" height="11.5" rx="2.5"/><path d="M9 7.5V6a2 2 0 0 1 2-2h2a2 2 0 0 1 2 2v1.5"/>'),
    ligacao: P('<path d="M6.5 3.8h2.6l1.4 4-2 1.3a11 11 0 0 0 6.4 6.4l1.3-2 4 1.4v2.6a2 2 0 0 1-2.2 2A16.5 16.5 0 0 1 4.5 6a2 2 0 0 1 2-2.2Z"/>'),
    ligacao_perdida: P('<path d="M6.5 3.8h2.6l1.4 4-2 1.3a11 11 0 0 0 6.4 6.4l1.3-2 4 1.4v2.6a2 2 0 0 1-2.2 2A16.5 16.5 0 0 1 4.5 6a2 2 0 0 1 2-2.2Z"/><path d="m15 3 5 5M20 3l-5 5"/>'),
    responsavel: P('<circle cx="9" cy="8" r="3.5"/><path d="M3 20a6 6 0 0 1 12 0"/><path d="M16 11h5M19 8.5 21.5 11 19 13.5"/>'),
    serena: P('<path d="M12 3.5l1.9 4.6 4.6 1.9-4.6 1.9L12 16.5l-1.9-4.6L5.5 10l4.6-1.9Z"/><path d="M18.5 15.5l.8 1.9 1.9.8-1.9.8-.8 1.9-.8-1.9-1.9-.8 1.9-.8Z"/>'), /* ia-so-aqui */
    fechar: P('<path d="M6 6l12 12M18 6 6 18"/>'),
  };
  const el = (tag, props = {}, ...filhos) => {
    const e = document.createElement(tag);
    for (const [k, v] of Object.entries(props)) {
      if (v === undefined || v === null || v === false) continue;
      if (k === 'class') e.className = v;
      else if (k === 'text') e.textContent = v;
      else if (k === 'html') e.innerHTML = v; // só ícones fixos daqui
      else if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
      else e.setAttribute(k, v);
    }
    for (const f of filhos) if (f != null && f !== false) e.append(typeof f === 'string' ? document.createTextNode(f) : f);
    return e;
  };
  if (!document.getElementById('hc-css')) document.head.append(Object.assign(document.createElement('style'), { id: 'hc-css', textContent: CSS }));
  const ui = () => window.Sintonia && window.Sintonia.ui;
  const toast = (t) => ui()?.toast?.(t);
  const api = (url, op) => ui().api(url, op);

  // As mesmas regras de dia e hora do app.html (rótulo "Hoje", "Ontem", dia da semana ou data).
  const FMT_HM = new Intl.DateTimeFormat('pt-BR', { hour: '2-digit', minute: '2-digit' });
  const FMT_SEMANA = new Intl.DateTimeFormat('pt-BR', { weekday: 'long' });
  const FMT_DIA = new Intl.DateTimeFormat('pt-BR');
  const diaChave = (t) => new Date(t).toDateString();
  const zeroH = (t) => { const x = new Date(t); x.setHours(0, 0, 0, 0); return x.getTime(); };
  const rotuloDia = (t) => {
    const x = new Date(t), h = new Date(); const ontem = new Date(h); ontem.setDate(h.getDate() - 1);
    const dx = zeroH(x); if (dx === zeroH(h)) return 'Hoje'; if (dx === zeroH(ontem)) return 'Ontem';
    return (h - x) < 6 * 864e5 ? FMT_SEMANA.format(x) : FMT_DIA.format(x);
  };

  /** A linha (mesmo jeito do "A cliente passou a falar pelo…"): ícone, texto e a hora. */
  function linha(it) {
    const tipo = IC[it.tipo] ? it.tipo : 'etapa';
    return el('div', { class: `sistema hc-linha t-${tipo}`, 'data-em': it.em, 'data-hc': it.id, role: 'note' },
      el('span', { class: 'hc-ic', html: IC[tipo], 'aria-hidden': 'true' }),
      el('span', { class: 'hc-tx', text: it.texto }),
      el('span', { class: 'hc-hora', text: FMT_HM.format(new Date(it.em)) }));
  }

  // ---------------------------------------------------------------- linhas na conversa aberta
  /** Última leitura de cada conversa: desenha na hora (sem piscar) e confere de novo no servidor. */
  const cache = new Map();
  const pedindo = new Set();
  const LIMITE_MSGS = 200; // o servidor manda as últimas 200 mensagens da conversa

  function desenhar(caixa, ent) {
    for (const n of caixa.querySelectorAll(':scope > .hc-linha, :scope > .hc-dia')) n.remove();
    if (!ent?.ligado || !ent.itens?.length) return;
    const noFim = caixa.scrollHeight - caixa.scrollTop - caixa.clientHeight < 80;
    const corte = Number(caixa.dataset.hcCorte || '') || -Infinity;
    const ancoras = [...caixa.querySelectorAll(':scope > [data-em]')].map((n) => ({ n, t: Date.parse(n.dataset.em) })).filter((a) => Number.isFinite(a.t));
    for (const it of ent.itens) {
      const t = Date.parse(it.em);
      if (!Number.isFinite(t) || t < corte) continue; // mais antiga que as mensagens carregadas: ficaria fora do lugar
      const novo = linha(it);
      let i = ancoras.findIndex((a) => a.t > t);
      if (i < 0) i = ancoras.length;
      const antes = ancoras[i - 1], depois = ancoras[i];
      const dia = diaChave(t);
      if (antes && diaChave(antes.t) === dia) antes.n.after(novo);
      else if (depois && diaChave(depois.t) === dia) depois.n.before(novo);
      else {
        // Dia sem mensagens: põe o rótulo do dia, como o app faz.
        const sep = el('div', { class: 'dia hc-dia', text: rotuloDia(t) });
        if (antes) antes.n.after(sep, novo); else caixa.prepend(sep, novo);
      }
      ancoras.splice(i, 0, { n: novo, t });
    }
    if (noFim) caixa.scrollTop = caixa.scrollHeight;
  }

  function intercalar(caixa, c, mensagens) {
    if (!caixa || !c?.id) return;
    const lista = Array.isArray(mensagens) ? mensagens : [];
    caixa.dataset.hcCorte = lista.length >= LIMITE_MSGS && lista[0] ? String(Date.parse(lista[0].em)) : '';
    const ent = cache.get(c.id);
    if (ent) desenhar(caixa, ent);
    if (pedindo.has(c.id) || (ent && Date.now() - ent.em < 1500)) return;
    pedindo.add(c.id);
    api(`/api/conversas/${encodeURIComponent(c.id)}/historico`)
      .then((r) => {
        const novo = { em: Date.now(), ligado: Boolean(r?.ligado), itens: Array.isArray(r?.itens) ? r.itens : [] };
        const igual = ent && ent.ligado === novo.ligado && JSON.stringify(ent.itens) === JSON.stringify(novo.itens);
        cache.set(c.id, novo);
        if (cache.size > 40) cache.delete(cache.keys().next().value);
        if (!igual && caixa.dataset.conversa === c.id) desenhar(caixa, novo);
      })
      .catch(() => {})
      .finally(() => pedindo.delete(c.id));
  }

  // ---------------------------------------------------------------- Configurações › Atendimento › Histórico na conversa
  function folha(titulo, desc) {
    const d = el('dialog', { class: 'folha hc-folha', 'aria-label': titulo });
    d.append(el('div', { class: 'folha-topo' }, el('span'), el('h2', { text: titulo }),
      el('button', { class: 'icone fechar-folha', type: 'button', 'aria-label': 'Fechar', html: IC.fechar, onclick: () => d.close() })),
      el('p', { class: 'hc-desc', text: desc }));
    d.addEventListener('click', (e) => { if (e.target === d) d.close(); });
    d.addEventListener('close', () => d.remove());
    document.body.append(d);
    d.showModal();
    return d;
  }

  function configurar() {
    const d = folha('Histórico na conversa', 'Linhas discretas no meio das mensagens, na hora em que aconteceu. Só aparecem para a equipe: a cliente não recebe nada.');
    const agora = new Date().toISOString();
    d.append(el('div', { class: 'hc-exemplo', 'aria-hidden': 'true' },
      linha({ id: 'ex1', tipo: 'etapa', em: agora, texto: 'Movida para Agendado por Vinícius' }),
      linha({ id: 'ex2', tipo: 'ligacao', em: agora, texto: 'Ligação de Vinícius para a cliente' }),
      linha({ id: 'ex3', tipo: 'responsavel', em: agora, texto: 'Passou para Tássia' })));
    const corpo = el('div', {}, el('div', { class: 'hc-vazio', text: 'Carregando…' }));
    d.append(corpo);
    api('/api/historico-conversa').then((r) => {
      const cfg = r.config, pode = r.podeEditar;
      const linhas = [];
      const atualizar = () => { for (const l of linhas) l.classList.toggle('apagada', !cfg.ligado); for (const b of corpo.querySelectorAll('.hc-l.sub .hc-sw')) b.setAttribute('aria-disabled', String(!pode || !cfg.ligado)); };
      const chave = (campo, titulo, sub, filho) => {
        const b = el('button', { class: 'hc-sw', type: 'button', role: 'switch', 'aria-checked': String(Boolean(cfg[campo])), 'aria-label': titulo, ...(pode ? {} : { 'aria-disabled': 'true' }) });
        b.addEventListener('click', async () => {
          if (b.getAttribute('aria-disabled') === 'true') return;
          const v = b.getAttribute('aria-checked') !== 'true';
          b.setAttribute('aria-checked', String(v));
          try {
            const n = await api('/api/historico-conversa', { method: 'PUT', body: JSON.stringify({ [campo]: v }) });
            Object.assign(cfg, n.config); cache.clear(); atualizar(); toast('Salvo.');
            ui()?.recarregarConversa?.();
          } catch (x) { b.setAttribute('aria-checked', String(!v)); toast(x.message || 'Não deu para salvar.'); }
        });
        const l = el('div', { class: 'hc-l' + (filho ? ' sub' : '') }, el('div', {}, el('b', { text: titulo }), el('small', { text: sub })), b);
        if (filho) linhas.push(l);
        return l;
      };
      corpo.replaceChildren(
        chave('ligado', 'Mostrar o histórico na conversa', 'Ligado: a equipe vê, entre as mensagens, o que aconteceu com a cliente no CRM.'),
        chave('etapas', 'Mudança de etapa', '"Movida para Agendado por Vinícius", "pela IA", "pela automação…" e o motivo da perda.', true),
        chave('ligacoes', 'Ligações', 'Quem ligou e as ligações da cliente pelo WhatsApp (atendidas ou não).', true),
        chave('responsavel', 'Troca de responsável', '"Passou para Tássia", "assumiu a conversa".', true),
      );
      atualizar();
      if (!pode) corpo.append(el('div', { class: 'hc-vazio', text: 'Só a gestão muda estas opções.' }));
    }).catch((x) => corpo.replaceChildren(el('div', { class: 'hc-erro', text: x.message || 'Não deu para carregar.' })));
  }

  window.SintoniaHistoricoConversa = { intercalar, linha };
  window.SintoniaTelas = Object.assign(window.SintoniaTelas || {}, { historicoConversa: { configurar } });
})();
