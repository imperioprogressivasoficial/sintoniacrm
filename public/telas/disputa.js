/* disputa (dono 28/11): "senso de competição" justo entre a IA e as atendentes. Registra window.SintoniaDisputa:
 *   topo(detalhe)      faixa na conversa aberta: "Lead novo · Puxe em 0:45 [Puxar]" ou
 *                      "Serena atendendo até agendar [Entrar mesmo assim]" (detalhe.disputa vem do GET /api/conversas/:id).
 *   item(c, linha)     selo na lista: "Puxe 0:45" ou "IA até agendar" (de GET /api/disputa/ativas, a cada 15 s).
 *   recusa(info, url)  chamado pelo api() do app.html quando o servidor responde 409 { codigo: 'ia_atendendo' }:
 *                      abre "Entrar mesmo assim" (motivo obrigatório); entrou = o app manda o pedido de novo.
 *   configurar(ui)     folha Automações › Disputa IA × equipe (ligar, segundos, horas da trava, sinais) + placar.
 *   blocoPainel(ctx)   bloco "Placar IA × equipe" do Dashboard (public/telas/painel.js).
 * Texto do servidor entra sempre por textContent. Claro e escuro. O relógio só roda (1x por segundo, só o texto)
 * enquanto há lead esperando alguém puxar; sem animação em loop. Estilos com prefixo .dp-.
 */
(() => {
  const CSS = `
  .dp-faixa { display: flex; align-items: center; gap: 10px; margin: 6px 12px 0; padding: 8px 8px 8px 12px; border-radius: 16px;
    background: var(--vidro-item, var(--painel)); box-shadow: inset 0 0 0 1px var(--vidro-borda, var(--linha)); position: relative; overflow: hidden; }
  .dp-faixa::after { content: ""; position: absolute; left: 12px; right: 12px; bottom: 0; height: 1px; background: linear-gradient(90deg, #0ffcbe, #3aa0ff); opacity: .9; }
  .dp-faixa[hidden] { display: none; }
  .dp-ic { width: 30px; height: 30px; flex: none; border-radius: 10px; display: grid; place-items: center; color: #fff; background: linear-gradient(135deg, #106ebe, #3aa0ff); }
  .dp-ic svg { width: 18px; height: 18px; }
  .dp-ic.ia { background: linear-gradient(135deg, #0d2240, #106ebe); }
  .dp-tx { flex: 1; min-width: 0; display: grid; gap: 1px; }
  .dp-tx b { font-size: 14px; font-weight: 800; color: var(--texto); font-variant-numeric: tabular-nums; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .dp-tx small { font-size: 12px; color: var(--sub); line-height: 1.3; }
  .dp-tx b .dp-n { color: #106ebe; }
  html[data-tema="escuro"] .dp-tx b .dp-n { color: #7cc4ff; }
  .dp-faixa.urgente .dp-tx b .dp-n { color: #c2410c; }
  html[data-tema="escuro"] .dp-faixa.urgente .dp-tx b .dp-n { color: #ffb38a; }
  .dp-bt { all: unset; box-sizing: border-box; cursor: pointer; flex: none; min-height: 38px; padding: 0 16px; border-radius: 999px; display: inline-grid; place-items: center;
    font-weight: 800; font-size: 14px; color: #fff; background: linear-gradient(90deg, #106ebe, #3aa0ff); white-space: nowrap; }
  .dp-bt.sec { color: var(--texto); background: var(--fundo, transparent); box-shadow: inset 0 0 0 1px var(--vidro-borda, var(--linha)); }
  .dp-bt:focus-visible { outline: 2px solid var(--marca-menta, #0ffcbe); outline-offset: 2px; }
  .dp-bt[aria-disabled="true"] { opacity: .55; cursor: default; }
  @media (max-width: 760px) { .dp-faixa { margin: 6px 8px 0; } .dp-tx small, .dp-lg { display: none; } .dp-tx b { white-space: normal; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; line-height: 1.25; } .dp-bt { min-height: 40px; padding: 0 14px; } }

  .dp-chip { flex: none; display: inline-flex; align-items: center; gap: 4px; margin-left: 6px; padding: 2px 7px; border-radius: 999px; font: 700 11px/1.3 var(--fonte, system-ui);
    font-variant-numeric: tabular-nums; white-space: nowrap; color: #0b5aa0; background: color-mix(in srgb, #3aa0ff 14%, transparent); }
  .dp-chip svg { width: 11px; height: 11px; }
  .dp-chip.trava { color: #0d2240; background: color-mix(in srgb, #0ffcbe 22%, transparent); }
  html[data-tema="escuro"] .dp-chip { color: #9fd3ff; background: rgba(58,160,255,.16); }
  html[data-tema="escuro"] .dp-chip.trava { color: #7dffd9; background: rgba(15,252,190,.12); }

  dialog.dp-folha { width: min(520px, 100vw); color: var(--texto); max-height: 92dvh; overflow: auto; }
  .dp-folha h2 { font-size: 18px; font-weight: 800; margin: 0; text-align: center; }
  .dp-sub { margin: 2px 0 12px; text-align: center; font-size: 13.5px; color: var(--sub); line-height: 1.45; }
  .dp-lista { display: grid; gap: 8px; margin: 0 0 12px; padding: 0; border: 0; }
  .dp-rot { display: block; font-size: 13px; font-weight: 700; color: var(--sub); margin: 0 0 6px 2px; }
  .dp-op { display: flex; align-items: center; gap: 12px; min-height: 48px; padding: 0 14px; border-radius: 16px; background: var(--vidro-item, var(--painel)); box-shadow: inset 0 0 0 1px var(--vidro-borda, var(--linha)); cursor: pointer; font-size: 15px; font-weight: 600; position: relative; }
  .dp-op input { position: absolute; opacity: 0; pointer-events: none; }
  .dp-op i { width: 20px; height: 20px; border-radius: 50%; flex: none; box-shadow: inset 0 0 0 2px var(--sub); display: grid; place-items: center; }
  .dp-op:has(input:checked) { box-shadow: inset 0 0 0 2px #106ebe; }
  html[data-tema="escuro"] .dp-op:has(input:checked) { box-shadow: inset 0 0 0 2px #3aa0ff; }
  .dp-op:has(input:checked) i { background: linear-gradient(135deg, #106ebe, #3aa0ff); box-shadow: none; }
  .dp-op:has(input:checked) i::after { content: ""; width: 8px; height: 8px; border-radius: 50%; background: #fff; }
  .dp-op:has(input:focus-visible) { outline: 2px solid var(--marca-menta, #0ffcbe); outline-offset: 2px; }
  .dp-texto { width: 100%; box-sizing: border-box; min-height: 70px; resize: vertical; border: 0; border-radius: 14px; padding: 12px 14px; font: inherit; font-size: 16px; color: var(--texto); background: var(--vidro-item, var(--painel)); box-shadow: inset 0 0 0 1px var(--vidro-borda, var(--linha)); }
  .dp-texto:focus { outline: 2px solid #106ebe; outline-offset: 1px; }
  .dp-erro { color: #d93636; font-size: 13.5px; font-weight: 700; min-height: 18px; margin: 6px 2px 0; }
  html[data-tema="escuro"] .dp-erro { color: #ff8a80; }
  .dp-acoes { display: grid; grid-template-columns: 1fr 1.4fr; gap: 10px; margin-top: 12px; position: sticky; bottom: 0; padding: 10px 0 2px; background: var(--fundo); }
  .dp-acoes .dp-bt { min-height: 48px; font-size: 15px; }

  .dp-cfg { display: grid; gap: 8px; }
  .dp-sec { font-size: 12px; font-weight: 800; letter-spacing: .04em; text-transform: uppercase; color: var(--sub); margin: 12px 2px 0; }
  .dp-l { display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: 10px; align-items: center; padding: 10px 12px; border-radius: 16px; background: var(--vidro-item, var(--painel)); box-shadow: inset 0 0 0 1px var(--vidro-borda, var(--linha)); }
  .dp-l b { display: block; font-size: 15px; }
  .dp-l small { display: block; font-size: 12.5px; color: var(--sub); line-height: 1.35; margin-top: 2px; }
  .dp-l select { font: inherit; font-size: 15px; font-weight: 700; color: var(--texto); background: var(--fundo); border: 0; border-radius: 10px; padding: 8px 10px; box-shadow: inset 0 0 0 1px var(--vidro-borda, var(--linha)); }
  .dp-sw { all: unset; cursor: pointer; width: 46px; height: 28px; border-radius: 999px; background: color-mix(in srgb, var(--sub) 35%, transparent); position: relative; flex: none; }
  .dp-sw::after { content: ""; position: absolute; top: 3px; left: 3px; width: 22px; height: 22px; border-radius: 50%; background: #fff; box-shadow: 0 1px 3px rgba(0,0,0,.25); transition: transform .18s; }
  .dp-sw[aria-checked="true"] { background: linear-gradient(90deg, #106ebe, #3aa0ff); }
  .dp-sw[aria-checked="true"]::after { transform: translateX(18px); }
  .dp-sw:focus-visible { outline: 2px solid var(--marca-menta, #0ffcbe); outline-offset: 2px; }
  .dp-sw[aria-disabled="true"], .dp-l select:disabled { opacity: .55; cursor: default; }
  .dp-mini { display: flex; gap: 8px; align-items: center; margin-top: 8px; font-size: 13px; color: var(--sub); }

  .dp-abas { display: flex; gap: 6px; margin: 4px 0 10px; }
  .dp-aba { all: unset; cursor: pointer; padding: 6px 12px; border-radius: 999px; font-size: 13px; font-weight: 700; color: var(--sub); box-shadow: inset 0 0 0 1px var(--vidro-borda, var(--linha)); }
  .dp-aba[aria-selected="true"] { color: #fff; background: linear-gradient(90deg, #106ebe, #3aa0ff); box-shadow: none; }
  .dp-vs { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; margin-bottom: 10px; }
  .dp-vs > div { padding: 10px 12px; border-radius: 16px; background: var(--vidro-item, var(--painel)); box-shadow: inset 0 0 0 1px var(--vidro-borda, var(--linha)); }
  .dp-vs > div.ia { background: linear-gradient(135deg, rgba(16,110,190,.12), rgba(15,252,190,.10)); }
  .dp-vs b { display: block; font-size: 13px; color: var(--sub); }
  .dp-vs strong { display: block; font-size: 22px; font-weight: 800; font-variant-numeric: tabular-nums; }
  .dp-vs span { font-size: 12px; color: var(--sub); }
  .dp-rk { display: grid; gap: 6px; }
  .dp-rk-l { display: grid; grid-template-columns: 22px minmax(0, 1fr) auto; gap: 8px; align-items: center; padding: 8px 10px; border-radius: 14px; background: var(--vidro-item, var(--painel)); }
  .dp-rk-l.ia { box-shadow: inset 0 0 0 1px color-mix(in srgb, #3aa0ff 45%, transparent); }
  .dp-rk-l > em { font-style: normal; font-weight: 800; color: var(--sub); text-align: center; font-variant-numeric: tabular-nums; }
  .dp-rk-l b { display: block; font-size: 14px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .dp-rk-l small { display: block; font-size: 12px; color: var(--sub); line-height: 1.35; }
  .dp-rk-l strong { font-size: 15px; font-variant-numeric: tabular-nums; text-align: right; }
  .dp-rk-l strong small { text-align: right; }
  .dp-vazio { font-size: 13px; color: var(--sub); padding: 8px 2px; }
  `;
  const IC = {
    relogio: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="13" r="8"/><path d="M12 9v4l2.5 2"/><path d="M10 2.5h4"/></svg>',
    trava: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="5" y="11" width="14" height="9" rx="2.5"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/></svg>',
    fechar: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M6 6l12 12M18 6 6 18"/></svg>',
  };
  const MOTIVOS = [
    ['cliente_pediu_pessoa', 'A cliente pediu para falar com uma pessoa'],
    ['reclamacao', 'Reclamação'],
    ['urgencia', 'Urgência'],
    ['outro', 'Outro motivo'],
  ];
  const el = (tag, props = {}, ...filhos) => {
    const e = document.createElement(tag);
    for (const [k, v] of Object.entries(props)) {
      if (v === undefined || v === null) continue;
      if (k === 'class') e.className = v;
      else if (k === 'text') e.textContent = v;
      else if (k === 'html') e.innerHTML = v; // só ícones fixos daqui
      else if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
      else e.setAttribute(k, v);
    }
    for (const f of filhos) if (f != null) e.append(typeof f === 'string' ? document.createTextNode(f) : f);
    return e;
  };
  if (!document.getElementById('dp-css')) document.head.append(Object.assign(document.createElement('style'), { id: 'dp-css', textContent: CSS }));
  const ui = () => window.Sintonia && window.Sintonia.ui;
  const toast = (t) => ui()?.toast?.(t);
  const dois = (n) => String(n).padStart(2, '0');
  const mmss = (seg) => { seg = Math.max(0, Math.ceil(seg)); return `${Math.floor(seg / 60)}:${dois(seg % 60)}`; };
  const restam = (prazo) => (new Date(prazo).getTime() - Date.now()) / 1000;
  const tempo = (s) => (s == null ? '—' : s < 60 ? `${Math.round(s)} s` : s < 3600 ? `${Math.round(s / 60)} min` : `${Math.round(s / 360) / 10} h`);
  const plural = (n, um, varios) => `${n} ${n === 1 ? um : varios}`;

  // ---------------------------------------------------------------- estado (lista)
  const est = { ligada: null, nomeIa: 'IA', mapa: new Map(), relogio: null, faixa: null, pedindo: null, ultimo: 0 };
  function carregar(forcar) {
    const u = ui();
    if (!u?.api || !u.estado?.eu || est.pedindo) return;
    if (!forcar && Date.now() - est.ultimo < (est.ligada === false ? 120_000 : 15_000)) return;
    est.ultimo = Date.now();
    est.pedindo = u.api('/api/disputa/ativas').then((r) => {
      est.ligada = Boolean(r.ligada);
      est.nomeIa = r.nomeIa || 'IA';
      est.mapa = new Map((r.conversas || []).map((x) => [x.conversaId, x]));
      decorarLista();
    }).catch(() => {}).finally(() => { est.pedindo = null; });
  }
  setInterval(() => { if (!document.hidden) carregar(false); }, 5_000);
  addEventListener('visibilitychange', () => { if (!document.hidden) carregar(true); });

  function chip(x) {
    if (x.estado === 'puxar') {
      const r = restam(x.prazoAte);
      return el('span', { class: 'dp-chip', 'data-dp-prazo': x.prazoAte, title: 'Lead novo: puxe antes da IA', html: IC.relogio }, el('span', { text: r > 0 ? `Puxe ${mmss(r)}` : 'IA puxando' }));
    }
    return el('span', { class: 'dp-chip trava', title: `${est.nomeIa} atendendo até agendar`, html: IC.trava }, el('span', { text: 'Com a IA' }));
  }
  /** Selo na linha da lista (gancho do desenharLista; também redesenhado aqui quando os dados mudam). */
  function item(c, linha) {
    carregar(false);
    const nome = linha.querySelector('.l1');
    if (!nome) return;
    nome.querySelector('.dp-chip')?.remove();
    const x = est.mapa.get(c.id);
    if (x) nome.append(chip(x));
    ligarRelogio();
  }
  function decorarLista() {
    for (const linha of document.querySelectorAll('#itens .item[data-id]')) {
      const l1 = linha.querySelector('.l1');
      if (!l1) continue;
      const x = est.mapa.get(linha.dataset.id);
      const tem = l1.querySelector('.dp-chip');
      if (!x) { tem?.remove(); continue; }
      tem?.remove();
      l1.append(chip(x));
    }
    ligarRelogio();
  }

  // ---------------------------------------------------------------- relógio (só com contagem na tela)
  function ligarRelogio() {
    const precisa = [...est.mapa.values()].some((x) => x.estado === 'puxar' && restam(x.prazoAte) > -5) || (est.faixa?.estado === 'puxar');
    if (precisa && !est.relogio) est.relogio = setInterval(tique, 1000);
    if (!precisa && est.relogio) { clearInterval(est.relogio); est.relogio = null; }
  }
  function tique() {
    for (const c of document.querySelectorAll('.dp-chip[data-dp-prazo]')) {
      const r = restam(c.dataset.dpPrazo);
      const t = c.querySelector('span');
      if (t) t.textContent = r > 0 ? `Puxe ${mmss(r)}` : 'IA puxando';
    }
    const f = est.faixa;
    if (f?.estado === 'puxar' && f.no?.isConnected) {
      const r = restam(f.prazoAte);
      f.n.textContent = r > 0 ? mmss(r) : '0:00';
      f.no.classList.toggle('urgente', r <= 10);
      if (r <= 0 && !f.esgotou) { f.esgotou = true; f.sub.textContent = `Tempo esgotado: ${est.nomeIa} vai puxar.`; setTimeout(() => { carregar(true); ui()?.atualizar?.(); }, 2500); }
    }
    if ([...est.mapa.values()].some((x) => x.estado === 'puxar' && restam(x.prazoAte) < -3)) carregar(false);
    ligarRelogio();
  }

  // ---------------------------------------------------------------- faixa da conversa aberta
  function caixaFaixa() {
    let f = document.getElementById('dp-faixa');
    if (!f) {
      const topo = document.querySelector('#chat-aberto > header.chat-topo');
      if (!topo) return null;
      f = el('div', { class: 'dp-faixa', id: 'dp-faixa', role: 'status', hidden: '' });
      topo.after(f);
    }
    return f;
  }
  function topo(detalhe) {
    const f = caixaFaixa();
    if (!f) return;
    const d = detalhe?.disputa;
    const c = detalhe?.conversa;
    if (!d || !c || (d.estado !== 'puxar' && d.estado !== 'ia_trava')) { f.hidden = true; f.replaceChildren(); est.faixa = null; ligarRelogio(); return; }
    // Mesmo estado: só o relógio atualiza (sem redesenhar a cada 4 s).
    if (est.faixa && est.faixa.id === c.id && est.faixa.estado === d.estado && (d.estado !== 'puxar' || est.faixa.prazoAte === d.prazoAte) && f.childElementCount) return;
    f.hidden = false;
    f.classList.remove('urgente');
    if (d.estado === 'puxar') {
      const n = el('span', { class: 'dp-n', text: mmss(restam(d.prazoAte)) });
      const sub = el('small', { text: `Quem puxar primeiro fica com o atendimento. Depois disso, ${est.nomeIa} puxa.` });
      const bt = el('button', { class: 'dp-bt', type: 'button', text: 'Puxar', onclick: async () => {
        if (bt.getAttribute('aria-disabled') === 'true') return;
        bt.setAttribute('aria-disabled', 'true');
        try { await ui().post(`/api/conversas/${c.id}/assumir`); toast('Você puxou o lead. A conversa é sua.'); }
        catch (x) { toast(x.message || 'Não deu para puxar.'); }
        finally { bt.removeAttribute('aria-disabled'); carregar(true); ui()?.atualizar?.(); }
      } });
      f.replaceChildren(el('span', { class: 'dp-ic', html: IC.relogio }), el('div', { class: 'dp-tx' }, el('b', {}, 'Lead novo · Puxe em ', n), sub), bt);
      est.faixa = { id: c.id, estado: 'puxar', prazoAte: d.prazoAte, n, sub, no: f, esgotou: false };
    } else {
      const nome = d.nomeIa || est.nomeIa;
      const bt = el('button', { class: 'dp-bt sec', type: 'button', 'aria-label': 'Entrar mesmo assim', onclick: async () => {
        const ok = await pedirMotivo(c.id, nome, c.nome);
        if (ok) { toast('Você entrou na conversa. Ela é sua agora.'); carregar(true); ui()?.atualizar?.(); }
      } });
      bt.append('Entrar', el('span', { class: 'dp-lg', text: ' mesmo assim' }));
      f.replaceChildren(el('span', { class: 'dp-ic ia', html: IC.trava }), el('div', { class: 'dp-tx' }, el('b', { text: `${nome} atendendo até agendar` }),
        el('small', { text: `A equipe entra quando ${nome} agendar, passar para a equipe ou a conversa ficar ${d.horasTrava} h parada.` })), bt);
      est.faixa = { id: c.id, estado: 'ia_trava', no: f };
    }
    ligarRelogio();
  }

  // ---------------------------------------------------------------- "Entrar mesmo assim"
  function pedirMotivo(conversaId, nomeIa, cliente) {
    return new Promise((resolver) => {
      const d = el('dialog', { class: 'folha dp-folha', 'aria-labelledby': 'dp-titulo' });
      let entrou = false;
      const lista = el('fieldset', { class: 'dp-lista' }, el('legend', { class: 'dp-rot', text: 'Por que você precisa entrar?' }));
      const texto = el('textarea', { class: 'dp-texto', id: 'dp-detalhe', maxlength: '300', placeholder: 'Conte em poucas palavras (opcional)' });
      const erro = el('div', { class: 'dp-erro', role: 'alert' });
      const escolhido = () => lista.querySelector('input:checked')?.value;
      const entrar = el('button', { class: 'dp-bt', type: 'button', 'aria-disabled': 'true', text: 'Entrar agora' });
      const atualizar = () => {
        const m = escolhido();
        texto.placeholder = m === 'outro' ? 'Obrigatório: conte o motivo em poucas palavras' : 'Conte em poucas palavras (opcional)';
        entrar.setAttribute('aria-disabled', String(!m || (m === 'outro' && texto.value.trim().length < 2)));
      };
      MOTIVOS.forEach(([id, nome], i) => {
        const r = el('input', { type: 'radio', name: 'dp-motivo', value: id, id: `dp-m-${i}` });
        r.addEventListener('change', () => { erro.textContent = ''; atualizar(); if (id === 'outro') texto.focus(); });
        lista.append(el('label', { class: 'dp-op', for: `dp-m-${i}` }, r, el('i', { 'aria-hidden': 'true' }), el('span', { text: nome })));
      });
      texto.addEventListener('input', atualizar);
      const fechar = () => d.close();
      entrar.addEventListener('click', async () => {
        const motivo = escolhido();
        if (!motivo) { erro.textContent = 'Escolha o motivo.'; return; }
        const t = texto.value.trim();
        if (motivo === 'outro' && t.length < 2) { erro.textContent = 'Em “Outro motivo”, escreva o motivo.'; texto.focus(); return; }
        entrar.setAttribute('aria-disabled', 'true');
        try {
          const r = await ui().post(`/api/conversas/${conversaId}/entrar`, { motivo, ...(t ? { texto: t.slice(0, 300) } : {}) });
          entrou = true;
          if (!r.entrou) toast(`${nomeIa} já tinha terminado: a conversa está livre.`);
          fechar();
        } catch (x) { erro.textContent = x.message || 'Não deu para entrar.'; atualizar(); }
      });
      const primeiroNome = cliente ? String(cliente).trim().split(/\s+/)[0] : '';
      d.append(
        el('div', { class: 'folha-topo' }, el('span'), el('h2', { id: 'dp-titulo', text: `Entrar na conversa de ${nomeIa}?` }),
          el('button', { class: 'icone fechar-folha', type: 'button', 'aria-label': 'Cancelar', html: IC.fechar, onclick: fechar })),
        el('p', { class: 'dp-sub', text: `${nomeIa} puxou ${primeiroNome ? `o lead de ${primeiroNome}` : 'este lead'} e atende até agendar. Se você entrar agora, fica no placar como “interrompeu a IA”, e o agendamento continua contando para ${nomeIa}.` }),
        lista, el('label', { class: 'dp-rot', for: 'dp-detalhe', text: 'Detalhe' }), texto, erro,
        el('div', { class: 'dp-acoes' }, el('button', { class: 'dp-bt sec', type: 'button', text: 'Cancelar', onclick: fechar }), entrar));
      d.addEventListener('click', (e) => { if (e.target === d) fechar(); });
      d.addEventListener('close', () => { d.remove(); resolver(entrou); });
      document.body.append(d);
      d.showModal();
      requestAnimationFrame(() => lista.querySelector('input')?.focus());
    });
  }
  /** api() do app.html: 409 ia_atendendo. Devolve true se a pessoa entrou (o pedido vai de novo). */
  async function recusa(info, url) {
    const m = /\/api\/(?:agentes-ia\/)?conversas?\/([^/]+)\//.exec(String(url || ''));
    const id = m?.[1] || ui()?.estado?.aberta;
    if (!id) return false;
    const nome = est.nomeIa || 'A IA';
    const cliente = ui()?.estado?.detalhe?.conversa?.id === id ? ui().estado.detalhe.conversa.nome : '';
    const ok = await pedirMotivo(id, nome, cliente);
    if (ok) carregar(true);
    return ok;
  }

  // ---------------------------------------------------------------- placar
  async function placar(periodo) {
    return ui().api(`/api/disputa/placar?periodo=${encodeURIComponent(periodo)}`);
  }
  const cachePlacar = new Map();
  function placarCache(periodo) {
    const c = cachePlacar.get(periodo);
    if (c && Date.now() - c.em < 20_000) return c.p;
    const p = placar(periodo);
    cachePlacar.set(periodo, { em: Date.now(), p });
    p.catch(() => cachePlacar.delete(periodo));
    return p;
  }
  function desenharPlacar(p) {
    const ia = p.ranking.find((x) => x.ia) || { puxados: 0, agendamentos: 0, conversaoPct: null, nome: 'IA' };
    const eq = p.equipe || {};
    const cartao = (classe, nome, x) => el('div', { class: classe },
      el('b', { text: nome }), el('strong', { text: String(x.agendamentos || 0) }),
      el('span', { text: `${plural(x.agendamentos || 0, 'agendamento', 'agendamentos')} · ${plural(x.puxados || 0, 'lead puxado', 'leads puxados')}${x.conversaoPct != null ? ` · ${x.conversaoPct}%` : ''}` }));
    const linhas = p.ranking.filter((x) => x.ia || x.puxados || x.ajudas || x.interrupcoesFeitas || x.interrupcoesSofridas || p.ranking.length <= 8);
    const rk = el('div', { class: 'dp-rk', role: 'list' }, ...linhas.map((x, i) => {
      const extra = [x.tempoPuxarSeg != null && !x.ia ? `puxa em ${tempo(x.tempoPuxarSeg)}` : null, x.primeiraRespostaSeg != null ? `1ª resposta ${tempo(x.primeiraRespostaSeg)}` : null,
        x.ajudas ? plural(x.ajudas, 'ajuda', 'ajudas') : null, x.interrupcoesFeitas ? `interrompeu ${x.interrupcoesFeitas}` : null, x.interrupcoesSofridas ? `foi interrompida ${x.interrupcoesSofridas}` : null].filter(Boolean).join(' · ');
      return el('div', { class: 'dp-rk-l' + (x.ia ? ' ia' : ''), role: 'listitem' }, el('em', { text: String(i + 1) }),
        el('div', {}, el('b', { text: x.nome }), el('small', { text: `${plural(x.puxados, 'lead puxado', 'leads puxados')}${extra ? ` · ${extra}` : ''}` })),
        el('strong', {}, String(x.agendamentos), el('small', { text: x.conversaoPct != null ? `${x.conversaoPct}%` : '—' })));
    }));
    return [el('div', { class: 'dp-vs' }, cartao('ia', ia.nome, ia), cartao('', 'Equipe', eq)),
      p.leads ? rk : el('div', { class: 'dp-vazio', text: 'Nenhum lead disputado neste período ainda. Assim que as clientes chamarem com a disputa ligada, o placar aparece aqui.' }),
      p.leads ? el('div', { class: 'dp-vazio', text: `${plural(p.leads, 'lead', 'leads')} no período. O agendamento conta para quem puxou; quem entrou depois ganha “ajuda”. % = agendou ÷ puxou.` }) : null];
  }

  // ---------------------------------------------------------------- configuração
  function configurar(u) {
    const d = el('dialog', { class: 'folha dp-folha', 'aria-labelledby': 'dp-cfg-t' });
    const corpo = el('div', { class: 'dp-cfg' }, el('div', { class: 'dp-vazio', text: 'Carregando…' }));
    d.append(el('div', { class: 'folha-topo' }, el('span'), el('h2', { id: 'dp-cfg-t', text: 'Disputa IA × equipe' }),
      el('button', { class: 'icone fechar-folha', type: 'button', 'aria-label': 'Fechar', html: IC.fechar, onclick: () => d.close() })),
      el('p', { class: 'dp-sub', text: 'Chegou lead, a equipe tem alguns segundos para puxar. Ninguém puxou, a IA puxa e atende até agendar. O placar mostra quem puxou e quem agendou.' }), corpo);
    d.addEventListener('click', (e) => { if (e.target === d) d.close(); });
    d.addEventListener('close', () => d.remove());
    document.body.append(d);
    d.showModal();
    (u || ui()).api('/api/disputa').then((r) => desenharCfg(corpo, r)).catch((x) => corpo.replaceChildren(el('div', { class: 'dp-erro', text: x.message })));
  }
  function desenharCfg(corpo, r) {
    const cfg = r.config, sr = r.semResposta, pode = r.podeEditar;
    const salvar = async (mud, desfazer) => {
      try { const n = await ui().api('/api/disputa', { method: 'PUT', body: JSON.stringify(mud) }); Object.assign(cfg, n.config); Object.assign(sr, n.semResposta); est.ultimo = 0; carregar(true); toast('Salvo.'); }
      catch (x) { toast(x.message || 'Não deu para salvar.'); desfazer?.(); }
    };
    const chave = (ligada, mudar) => {
      const b = el('button', { class: 'dp-sw', type: 'button', role: 'switch', 'aria-checked': String(ligada), ...(pode ? {} : { 'aria-disabled': 'true' }) });
      b.addEventListener('click', () => { if (!pode) return; const v = b.getAttribute('aria-checked') !== 'true'; b.setAttribute('aria-checked', String(v)); mudar(v, () => b.setAttribute('aria-checked', String(!v))); });
      return b;
    };
    const escolha = (valor, opcoes, mudar) => {
      const s = el('select', pode ? {} : { disabled: '' }, ...opcoes.map(([v, t]) => el('option', { value: String(v), text: t })));
      s.value = String(valor);
      if (![...s.options].some((o) => o.value === String(valor))) { s.append(el('option', { value: String(valor), text: String(valor) })); s.value = String(valor); }
      let antes = s.value;
      s.addEventListener('change', () => { const v = Number(s.value); const a = antes; antes = s.value; mudar(v, () => { s.value = a; antes = a; }); });
      return s;
    };
    const linha = (titulo, sub, controle, extra) => el('div', { class: 'dp-l' }, el('div', {}, el('b', { text: titulo }), sub ? el('small', { text: sub }) : null, extra || null), controle);
    const minutosSr = escolha(sr.minutos, [[1, '1 min'], [2, '2 min'], [3, '3 min'], [5, '5 min'], [10, '10 min'], [15, '15 min'], [30, '30 min']], (v, volta) => salvar({ semResposta: { minutos: v } }, volta));
    const abas = el('div', { class: 'dp-abas', role: 'tablist' });
    const caixaPlacar = el('div', {}, el('div', { class: 'dp-vazio', text: 'Carregando o placar…' }));
    const mostrar = (periodo) => {
      for (const b of abas.children) b.setAttribute('aria-selected', String(b.dataset.p === periodo));
      placar(periodo).then((p) => caixaPlacar.replaceChildren(...desenharPlacar(p).filter(Boolean))).catch((x) => caixaPlacar.replaceChildren(el('div', { class: 'dp-erro', text: x.message })));
    };
    for (const [p, t] of [['hoje', 'Hoje'], ['semana', 'Semana'], ['mes', 'Mês']]) abas.append(el('button', { class: 'dp-aba', type: 'button', role: 'tab', 'data-p': p, text: t, onclick: () => mostrar(p) }));
    corpo.replaceChildren(
      linha('Ligar a disputa', pode ? 'Desligada, tudo funciona como antes.' : 'Só a gestão muda estas opções.', chave(cfg.ligada, (v, volta) => salvar({ ligada: v }, volta))),
      el('div', { class: 'dp-sec', text: 'Puxar o lead' }),
      linha('Tempo para a equipe puxar', 'Lead novo, ou cliente voltando numa conversa sem dona. Depois disso, a IA puxa.',
        escolha(cfg.segundosPuxar, [[30, '30 s'], [45, '45 s'], [60, '60 s'], [90, '90 s'], [120, '2 min'], [180, '3 min']], (v, volta) => salvar({ segundosPuxar: v }, volta))),
      el('div', { class: 'dp-sec', text: 'Trava até agendar' }),
      linha('A trava da IA acaba depois de', 'Com a IA dona, a equipe só entra com “Entrar mesmo assim” (pede o motivo). Acaba quando a IA agenda, passa para a equipe ou a conversa fica parada este tempo.',
        escolha(cfg.horasTrava, [[2, '2 h'], [4, '4 h'], [6, '6 h'], [12, '12 h'], [24, '24 h'], [48, '48 h']], (v, volta) => salvar({ horasTrava: v }, volta))),
      el('div', { class: 'dp-sec', text: 'Quando a IA entra na conversa de uma atendente' }),
      linha('A atendente não respondeu a cliente', 'Vale também fora da disputa (é o “IA assume quando ninguém responde”). Sugestão: 5 min.',
        chave(sr.ligado, (v, volta) => salvar({ semResposta: { ligado: v } }, volta)), el('div', { class: 'dp-mini' }, el('span', { text: 'Depois de' }), minutosSr)),
      linha('A atendente ficou indisponível ou fora do expediente', 'Desligou “Disponível para atender” ou a loja fechou.', chave(cfg.sinais.indisponivel, (v, volta) => salvar({ sinais: { indisponivel: v } }, volta))),
      linha('A atendente devolveu para a IA', 'Desligado, a conversa puxada por uma pessoa não volta para a IA.', chave(cfg.sinais.devolveu, (v, volta) => salvar({ sinais: { devolveu: v } }, volta))),
      el('div', { class: 'dp-sec', text: 'Placar' }), abas, caixaPlacar);
    mostrar('hoje');
  }

  // ---------------------------------------------------------------- bloco do Dashboard
  function blocoPainel(ctx) {
    return {
      cat: 'Atendimento', nome: 'Placar da disputa (IA × equipe)', desc: 'Quem puxou mais leads, quem agendou e quem ajudou: a IA e cada atendente.', coluna: 'lateral',
      pode: (c) => !c.pessoal && est.ligada === true,
      titulo: () => 'Placar IA × equipe', dica: (c) => ctx.CURTO_PERIODO[c.periodo] || '',
      explica: (c) => `Leads disputados ${ctx.NO_PERIODO[c.periodo] || ''}: quem puxou, em quanto tempo, a 1ª resposta e quantos agendou. O agendamento conta para quem puxou o lead; quem entrou depois ganha “ajuda”.`,
      extras: (u) => [u.el('button', { class: 'pn-link', type: 'button', text: 'Ajustar', onclick: () => configurar(u) })],
      corpo: (u, c) => {
        const caixa = u.el('div', {}, u.el('div', { class: 'dp-vazio', text: 'Carregando…' }));
        placarCache(c.periodo || 'hoje').then((p) => caixa.replaceChildren(...desenharPlacar(p).filter(Boolean))).catch(() => caixa.replaceChildren(u.el('div', { class: 'dp-vazio', text: 'Não deu para carregar o placar agora.' })));
        return [caixa];
      },
    };
  }

  window.SintoniaDisputa = { topo, item, recusa, configurar, blocoPainel, get ligada() { return est.ligada; } };
  window.SintoniaTelas = window.SintoniaTelas || {};
  window.SintoniaTelas.disputa = { configurar };
  carregar(true);
})();
