/* etapa-na-conversa (dono 28/11): mostrar em Conversas em qual etapa do funil o lead está.
 * 5 modelos para o dono escolher (html[data-etapa-modelo="1".."5"]; padrão 1):
 *   1. Etiqueta colorida ao lado do nome (lista e topo da conversa).
 *   2. Barra de cor à esquerda do item + nome da etapa na prévia; no topo, seletor que muda a etapa ali mesmo.
 *   3. Ícone da etapa ao lado do nome; no topo, a linha do funil com a etapa atual destacada.
 *   4. Só quem está agendado ganha selo verde com dia e hora; no topo, faixa com a etapa e o horário marcado.
 *   5. Abas por etapa com a contagem acima da lista + bolinha da cor da etapa na foto; no topo, a etapa na linha de baixo.
 * Dados: a lista (GET /api/conversas) já traz conversa.etapa e conversa.unidade; nome e cor da etapa vêm do funil do
 * sistema (GET /api/funis, etapas com chaveSistema/unidade). Etapa de outro funil (ex.: Pós-venda) vem em c.tags com funilId.
 * Horário marcado: GET /api/agenda/agendamentos?dias=42 (só no modelo 4).
 * Ganchos no app.html: window.SintoniaEtapaConversa.item(c, linha) em desenharLista e .topo(c) em desenharDono.
 * Texto do servidor entra sempre por textContent. Estilos com prefixo .ec-.
 */
(() => {
  const ui = () => window.Sintonia && window.Sintonia.ui;
  const ic = (d) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
  const ICONE = {
    entrada: ic('<path d="M12 3.5l1.9 5 5.1 1.9-5.1 1.9-1.9 5-1.9-5L5 10.4l5.1-1.9L12 3.5Z"/><path d="M18.5 16l.6 1.6 1.6.6-1.6.6-.6 1.6-.6-1.6-1.6-.6 1.6-.6.6-1.6Z"/>'),
    em_conversa: ic('<path d="M20 12.5a8 8 0 0 1-11.7 7L4 20.5l1.1-3.9A8 8 0 1 1 20 12.5Z"/><path d="M8.5 12h.01M12 12h.01M15.5 12h.01"/>'),
    reagendar: ic('<rect x="3.75" y="5" width="16.5" height="15.25" rx="3"/><path d="M3.75 9.75h16.5M8.25 3v3.5M15.75 3v3.5"/><path d="M14.8 14.2a3 3 0 1 1-.9-2.1M14.3 11.2v1.9h-1.9"/>'),
    sem_resposta: ic('<path d="M7 3.75h10M7 20.25h10"/><path d="M8 3.75c0 4.2 8 4.5 8 8.25s-8 4-8 8.25M16 3.75c0 4.2-8 4.5-8 8.25s8 4 8 8.25"/>'),
    agendada: ic('<rect x="3.75" y="5" width="16.5" height="15.25" rx="3"/><path d="M3.75 9.75h16.5M8.25 3v3.5M15.75 3v3.5"/><path d="m9 14.6 2.1 2.1 4-4"/>'),
    compareceu: ic('<circle cx="12" cy="12" r="8.5"/><path d="m8.4 12.3 2.5 2.5 4.7-5"/>'),
    perdida: ic('<circle cx="12" cy="12" r="8.5"/><path d="m9.4 9.4 5.2 5.2M14.6 9.4l-5.2 5.2"/>'),
    outro: ic('<circle cx="12" cy="12" r="8.5"/><circle cx="12" cy="12" r="3" fill="currentColor" stroke="none"/>'),
    seta: ic('<path d="m7 10 5 5 5-5"/>'),
  };
  /* etapas antigas valem como a equivalente (igual a src/domain.ts) */
  const EQUIV = { novo_lead: 'entrada', interessada: 'em_conversa', manutencao: 'compareceu' };
  const chaveDe = (e) => EQUIV[e] || e;

  const CSS = `
  .ec-pil { --ec: #94a3b8; display: inline-flex; align-items: center; gap: 5px; flex: none; max-width: 150px; height: 20px; padding: 0 8px 0 7px; border-radius: 999px;
    font-size: 11.5px; font-weight: 700; line-height: 1; white-space: nowrap; overflow: hidden; letter-spacing: .01em;
    background: color-mix(in srgb, var(--ec) 15%, transparent); color: color-mix(in srgb, var(--ec) 72%, var(--texto, #0d2240));
    box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--ec) 34%, transparent); }
  .ec-pil > span { overflow: hidden; text-overflow: ellipsis; }
  .ec-pil i { width: 7px; height: 7px; border-radius: 50%; background: var(--ec); flex: none; }
  html[data-tema="escuro"] .ec-pil { color: color-mix(in srgb, var(--ec) 55%, #fff); background: color-mix(in srgb, var(--ec) 24%, transparent); }
  .ec-ic { --ec: #94a3b8; display: inline-grid; place-items: center; width: 18px; height: 18px; flex: none; color: var(--ec); }
  .ec-ic svg { width: 17px; height: 17px; display: block; }

  /* 1: etiqueta ao lado do nome */
  .item .previa .ec-pil { display: inline-flex; vertical-align: 1px; margin-right: 6px; max-width: 170px; }
  .chat-topo .quem.ec-q1 { display: flex; flex-wrap: wrap; align-items: center; column-gap: 8px; }
  .chat-topo .quem.ec-q1 #c-nome { flex: 0 1 auto; min-width: 0; max-width: calc(100% - 150px); }
  .chat-topo .quem.ec-q1 #c-sub { flex-basis: 100%; }
  .chat-topo .quem .ec-pil { display: inline-flex; max-width: 200px; height: 22px; font-size: 12px; }
  @media (max-width: 760px) {
    .chat-topo .quem.ec-q1 #c-nome { flex-basis: 100%; max-width: 100%; }
    .chat-topo .quem.ec-q1 #c-sub { display: none; }
    .chat-topo .quem.ec-q1 .ec-pil { max-width: 100%; height: 20px; font-size: 11.5px; margin-top: 2px; }
    .chat-topo .quem .ec-sel small { display: none; }
  }

  /* 2: barra de cor à esquerda + etapa na prévia; seletor no topo */
  .item.ec-barra { position: relative; }
  .item.ec-barra::before { content: ""; position: absolute; left: 0; top: 12px; bottom: 12px; width: 4px; border-radius: 0 4px 4px 0; background: var(--ec); }
  .item .ec-nap { color: color-mix(in srgb, var(--ec) 78%, var(--texto, #0d2240)); font-weight: 700; }
  html[data-tema="escuro"] .item .ec-nap { color: color-mix(in srgb, var(--ec) 55%, #fff); }
  .item .ec-nap::after { content: " · "; color: var(--sub); font-weight: 400; }
  .chat-topo .quem .ec-sel { all: unset; box-sizing: border-box; --ec: #94a3b8; display: inline-flex; align-items: center; gap: 6px; height: 24px; margin-top: 3px; padding: 0 6px 0 9px; border-radius: 999px; cursor: pointer;
    font-size: 12.5px; font-weight: 600; color: var(--texto); background: color-mix(in srgb, var(--ec) 13%, transparent); box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--ec) 38%, transparent); max-width: 100%; }
  .chat-topo .quem .ec-sel small { font-size: 12px; font-weight: 500; color: var(--sub); }
  .chat-topo .quem .ec-sel i { width: 8px; height: 8px; border-radius: 50%; background: var(--ec); flex: none; }
  .chat-topo .quem .ec-sel b { display: inline; min-width: 0; font-weight: 700; font-size: 12.5px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .chat-topo .quem .ec-sel svg { width: 15px; height: 15px; flex: none; color: var(--sub); }
  .chat-topo .quem .ec-sel:focus-visible { outline: 2px solid var(--marca-azul, #106ebe); outline-offset: 2px; }
  .chat-topo .quem.ec-q2 #c-sub { display: none; }
  .ec-menu { position: fixed; z-index: 90; min-width: 220px; max-width: calc(100vw - 32px); padding: 6px; border-radius: 16px; background: var(--vidro-fundo, #fff); border: 1px solid var(--vidro-borda, rgba(13,34,64,.12));
    box-shadow: 0 18px 40px rgba(13,34,64,.18); -webkit-backdrop-filter: blur(18px); backdrop-filter: blur(18px); display: grid; gap: 2px; }
  html[data-tema="escuro"] .ec-menu { background: #13253f; }
  .ec-menu h4 { margin: 4px 10px 6px; font-size: 11.5px; font-weight: 700; color: var(--sub); text-transform: uppercase; letter-spacing: .06em; }
  .ec-menu button { all: unset; box-sizing: border-box; --ec: #94a3b8; display: flex; align-items: center; gap: 10px; min-height: 40px; padding: 0 10px; border-radius: 10px; cursor: pointer; font-size: 14.5px; color: var(--texto); }
  .ec-menu button:hover, .ec-menu button:focus-visible { background: var(--vidro-item, rgba(127,127,127,.1)); }
  .ec-menu button i { width: 10px; height: 10px; border-radius: 50%; background: var(--ec); flex: none; }
  .ec-menu button[aria-checked="true"] { font-weight: 700; }
  .ec-menu button[aria-checked="true"]::after { content: "✓"; margin-left: auto; color: var(--marca-azul, #106ebe); }

  /* 3: ícone na lista + linha do funil no topo */
  .item .l1 .ec-ic { margin-left: 1px; }
  .ec-trilha { display: flex; align-items: center; gap: 10px; padding: 8px 16px 9px; border-bottom: 1px solid var(--vidro-linha, var(--linha, rgba(13,34,64,.08))); background: var(--vidro-fundo, transparent); font-size: 12.5px; color: var(--sub); }
  .ec-trilha ol { list-style: none; margin: 0; padding: 0; display: flex; align-items: center; flex: 1; min-width: 0; }
  .ec-trilha li { --ec: #94a3b8; flex: 1 1 0; display: flex; align-items: center; min-width: 0; }
  .ec-trilha li.atual { flex: 0 1 auto; }
  .ec-trilha li:last-child { flex: 0 0 auto; }
  .ec-trilha li > i { width: 9px; height: 9px; border-radius: 50%; flex: none; background: color-mix(in srgb, var(--sub, #6b7280) 35%, transparent); }
  .ec-trilha li.feito > i { background: color-mix(in srgb, #106ebe 55%, transparent); }
  .ec-trilha li::after { content: ""; flex: 1; min-width: 12px; height: 2px; margin: 0 4px; border-radius: 2px; background: color-mix(in srgb, var(--sub, #6b7280) 22%, transparent); }
  .ec-trilha li.feito::after { background: linear-gradient(90deg, #106ebe, #3aa0ff); opacity: .55; }
  .ec-trilha li:last-child::after { display: none; }
  .ec-trilha li.atual > i { width: auto; height: 24px; border-radius: 999px; padding: 0 10px 0 6px; display: inline-flex; align-items: center; gap: 5px; background: var(--ec); color: #fff; font-style: normal; font-weight: 700; font-size: 12.5px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; min-width: 0; box-shadow: 0 2px 8px color-mix(in srgb, var(--ec) 40%, transparent); }
  .ec-trilha li.atual > i svg { width: 15px; height: 15px; }
  .ec-trilha .ec-tr-rot { flex: none; font-weight: 600; white-space: nowrap; }
  @media (max-width: 760px) { .ec-trilha { padding: 7px 14px 8px; } .ec-trilha .ec-tr-rot { display: none; } }

  /* 4: selo de agendado na lista + faixa no topo */
  .ec-ag { display: inline-flex; align-items: center; gap: 4px; flex: none; height: 20px; padding: 0 7px 0 5px; border-radius: 7px; font-size: 11.5px; font-weight: 700; white-space: nowrap;
    color: #157a4a; background: color-mix(in srgb, #30A46C 14%, transparent); }
  html[data-tema="escuro"] .ec-ag { color: #6fe0a6; background: color-mix(in srgb, #30A46C 24%, transparent); }
  .ec-ag svg { width: 14px; height: 14px; }
  .item .l1 .ec-ag { margin-left: 2px; }
  .ec-faixa { --ec: #94a3b8; display: flex; align-items: center; gap: 10px; margin: 8px 12px 0; padding: 9px 12px; border-radius: 14px; font-size: 13.5px; color: var(--texto);
    background: color-mix(in srgb, var(--ec) 11%, var(--vidro-fundo, #fff)); box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--ec) 30%, transparent); position: relative; z-index: 2; }
  html[data-tema="escuro"] .ec-faixa { background: color-mix(in srgb, var(--ec) 20%, #0f1f36); }
  .ec-faixa .ec-ic { width: 30px; height: 30px; border-radius: 10px; background: color-mix(in srgb, var(--ec) 18%, transparent); }
  .ec-faixa .ec-ic svg { width: 18px; height: 18px; }
  .ec-faixa div { display: grid; gap: 1px; min-width: 0; }
  .ec-faixa b { font-weight: 700; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .ec-faixa small { font-size: 12.5px; color: var(--sub); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }

  /* 5: abas por etapa + bolinha na foto */
  .ec-abas { display: flex; gap: 6px; overflow-x: auto; scrollbar-width: none; padding: 2px 0 8px; margin: 0; -webkit-mask-image: linear-gradient(90deg, #000 90%, transparent); mask-image: linear-gradient(90deg, #000 90%, transparent); }
  .ec-abas::-webkit-scrollbar { display: none; }
  .ec-abas button { all: unset; box-sizing: border-box; --ec: #94a3b8; flex: none; display: inline-flex; align-items: center; gap: 6px; height: 30px; padding: 0 11px 0 9px; border-radius: 999px; cursor: pointer;
    font-size: 13px; font-weight: 600; color: var(--texto); background: var(--vidro-item, rgba(127,127,127,.08)); box-shadow: inset 0 0 0 1px var(--vidro-borda, rgba(127,127,127,.18)); }
  .ec-abas button i { width: 8px; height: 8px; border-radius: 50%; background: var(--ec); }
  .ec-abas button em { font-style: normal; font-size: 12px; font-weight: 700; color: var(--sub); font-variant-numeric: tabular-nums; }
  .ec-abas button[aria-pressed="true"] { background: color-mix(in srgb, var(--ec) 16%, transparent); box-shadow: inset 0 0 0 1.5px var(--ec); }
  .ec-abas button:focus-visible { outline: 2px solid var(--marca-azul, #106ebe); outline-offset: 2px; }
  .item .avatar.ec-pt { position: relative; overflow: visible; }
  .item .avatar .ec-pto { position: absolute; right: -1px; bottom: -1px; width: 15px; height: 15px; border-radius: 50%; background: var(--ec); box-shadow: 0 0 0 2.5px var(--fundo-lista, var(--vidro-fundo, #fff)); z-index: 2; }
  html[data-tema="escuro"] .item .avatar .ec-pto { box-shadow: 0 0 0 2.5px #0f1f36; }
  .item .l2 .ec-disc { flex: none; font-size: 12px; font-weight: 600; color: color-mix(in srgb, var(--ec) 75%, var(--sub, #6b7280)); }
  .chat-topo .quem #c-sub .ec-sub, .chat-topo .quem .ec-sub { display: inline; color: color-mix(in srgb, var(--ec) 78%, var(--texto, #0d2240)); font-weight: 700; }
  html[data-tema="escuro"] .chat-topo .quem .ec-sub { color: color-mix(in srgb, var(--ec) 55%, #fff); }
  .chat-topo .quem .ec-sub .ec-sep { font-style: normal; font-weight: 400; color: var(--sub); }
  .chat-topo .quem .ec-sub i { display: inline-block; width: 8px; height: 8px; border-radius: 50%; background: var(--ec); margin-right: 5px; vertical-align: 0; }
  `;
  const estilo = document.createElement('style'); estilo.id = 'estilo-etapa-na-conversa'; estilo.textContent = CSS; document.head.append(estilo);

  const modelo = () => Number(document.documentElement.dataset.etapaModelo) || 1;
  const h = (tag, cls, txt) => { const e = document.createElement(tag); if (cls) e.className = cls; if (txt != null) e.textContent = txt; return e; };

  /* ---------- dados: funil do sistema e horários marcados ---------- */
  let funis = null; let pedindoFunis = null;
  async function carregarFunis() {
    if (funis) return funis;
    pedindoFunis = pedindoFunis || ui()?.api('/api/funis').then((r) => { funis = Array.isArray(r) ? r : []; refazer(); return funis; }).catch(() => { pedindoFunis = null; return []; });
    return pedindoFunis;
  }
  const sistema = () => (funis || []).find((f) => f.sistema);
  /** Etapa da conversa: { id, nome, cor, chave, funilId } (Atendimento; quem está em Finalizado e tem etapa no Pós-venda mostra a do Pós-venda). */
  function etapaDe(c) {
    if (!c) return null;
    const f = sistema(); const chave = chaveDe(c.etapa);
    let e = null;
    if (f) {
      const da = (f.etapas || []).filter((x) => x.chaveSistema === chave);
      e = da.find((x) => !x.unidade || x.unidade === c.unidade) || da[0] || null;
    }
    const base = e ? { id: e.id, nome: e.nome, cor: e.cor, chave, funilId: f.id } : { id: null, nome: ui()?.NOME_ETAPA?.[c.etapa] || c.etapa, cor: '#94a3b8', chave, funilId: f?.id };
    const outra = chave === 'compareceu' ? (c.tags || []).find((t) => t.funilId && t.funilId !== f?.id && !/^entrada de leads$/i.test(t.nome)) : null;
    return outra ? { id: outra.id, nome: outra.nome, cor: outra.cor, chave: 'outro', funilId: outra.funilId } : base;
  }

  let horarios = null; let horariosEm = 0;
  async function carregarHorarios() {
    if (horarios && Date.now() - horariosEm < 120_000) return horarios;
    horariosEm = Date.now();
    try {
      const r = await ui().api('/api/agenda/agendamentos?dias=42');
      const agora = Date.now(); const m = new Map();
      for (const i of r.itens || []) {
        if (!i.conversaId || new Date(i.inicio).getTime() < agora) continue;
        const v = m.get(i.conversaId); if (!v || new Date(i.inicio) < new Date(v.inicio)) m.set(i.conversaId, i);
      }
      horarios = m; refazer();
    } catch { horarios = horarios || new Map(); }
    return horarios;
  }
  const FUSO = 'America/Bahia';
  const fmtDia = new Intl.DateTimeFormat('pt-BR', { weekday: 'short', day: '2-digit', month: '2-digit', timeZone: FUSO });
  const fmtHora = new Intl.DateTimeFormat('pt-BR', { hour: '2-digit', minute: '2-digit', timeZone: FUSO });
  const quandoCurto = (iso) => { const d = new Date(iso); return `${fmtDia.format(d).replace('.', '').replace(',', '')} ${fmtHora.format(d)}`; };
  const diaCurto = (iso) => { const d = new Date(iso); const hoje = new Date(); const am = new Date(Date.now() + 864e5);
    const igual = (a, b) => a.toLocaleDateString('pt-BR', { timeZone: FUSO }) === b.toLocaleDateString('pt-BR', { timeZone: FUSO });
    return igual(d, hoje) ? `hoje ${fmtHora.format(d)}` : igual(d, am) ? `amanhã ${fmtHora.format(d)}` : fmtDia.format(d).replace('.', '').replace(',', ''); };
  const haQuanto = (iso) => { const min = Math.max(0, (Date.now() - new Date(iso).getTime()) / 60000);
    return min < 60 ? 'há poucos minutos' : min < 1440 ? `há ${Math.round(min / 60)} h` : `há ${Math.round(min / 1440)} dia${Math.round(min / 1440) > 1 ? 's' : ''}`; };

  /* ---------- peças ---------- */
  function pilula(e) { const p = h('span', 'ec-pil'); p.style.setProperty('--ec', e.cor); p.title = 'Etapa: ' + e.nome; p.append(h('i'), h('span', '', e.nome)); return p; }
  function icone(e) { const s = h('span', 'ec-ic'); s.style.setProperty('--ec', e.cor); s.innerHTML = ICONE[e.chave] || ICONE.outro; s.title = 'Etapa: ' + e.nome; s.setAttribute('role', 'img'); s.setAttribute('aria-label', 'Etapa: ' + e.nome); return s; }

  /** Gancho da lista: chamado para cada linha nova (desenharLista). Não guarda nada na linha além do que desenha. */
  function item(c, linha) {
    if (!funis) { carregarFunis(); return; }
    const e = etapaDe(c); if (!e) return;
    const l1 = linha.querySelector('.l1'); const l2 = linha.querySelector('.l2'); const nome = l1 && l1.querySelector('.nome');
    linha.querySelectorAll('.ec-pil,.ec-ic,.ec-nap,.ec-ag,.ec-pto,.ec-disc').forEach((x) => x.remove());
    linha.classList.remove('ec-barra'); linha.style.removeProperty('--ec');
    const m = modelo();
    if (m === 1) { const pv = l2 && l2.querySelector('.previa'); if (pv) pv.prepend(pilula(e)); }
    if (m === 2) {
      linha.classList.add('ec-barra'); linha.style.setProperty('--ec', e.cor);
      const pv = l2 && l2.querySelector('.previa'); if (pv) pv.prepend(h('span', 'ec-nap', e.nome));
    }
    if (m === 3 && nome) (l1.querySelector('.ra-ic') || nome).after(icone(e));
    if (m === 4) {
      const ag = e.chave === 'agendada' && horarios ? horarios.get(c.id) : null;
      if (!horarios) carregarHorarios();
      if (e.chave === 'agendada' && nome) {
        const s = h('span', 'ec-ag'); s.innerHTML = ICONE.agendada; s.append(document.createTextNode(ag ? diaCurto(ag.inicio) : 'Agendado'));
        s.title = ag ? `${e.nome} · ${quandoCurto(ag.inicio)}` : e.nome; nome.after(s);
      }
    }
    if (m === 5) {
      const av = linha.querySelector('.avatar');
      if (av) { av.classList.add('ec-pt'); const p = h('i', 'ec-pto'); p.style.setProperty('--ec', e.cor); p.title = 'Etapa: ' + e.nome; av.append(p); }
    }
  }

  /* ---------- topo da conversa aberta ---------- */
  let ultimaTopo = null;
  function topo(c) {
    ultimaTopo = c || null;
    const quem = document.getElementById('abrir-ficha'); const cab = document.querySelector('#chat-aberto .chat-topo, .chat-topo');
    if (!quem || !cab) return;
    quem.querySelectorAll('.ec-pil,.ec-sel').forEach((x) => x.remove());
    quem.classList.remove('ec-q1', 'ec-q2');
    document.querySelectorAll('.ec-trilha,.ec-faixa').forEach((x) => x.remove());
    const sub = document.getElementById('c-sub'); sub?.querySelectorAll('.ec-sub').forEach((x) => x.remove());
    if (!c) return;
    if (!funis) { carregarFunis(); return; }
    const e = etapaDe(c); if (!e) return;
    const m = modelo(); const nome = document.getElementById('c-nome');
    if (m === 1) { quem.classList.add('ec-q1'); nome.after(pilula(e)); }
    if (m === 2) {
      quem.classList.add('ec-q2');
      const b = h('button', 'ec-sel'); b.type = 'button'; b.style.setProperty('--ec', e.cor);
      b.setAttribute('aria-haspopup', 'menu'); b.setAttribute('aria-label', `Etapa: ${e.nome}. Toque para mudar`);
      b.append(h('small', '', 'Etapa:'), h('i'), h('b', '', e.nome)); b.insertAdjacentHTML('beforeend', ICONE.seta);
      b.addEventListener('click', (ev) => { ev.stopPropagation(); abrirMenu(b, c, e); });
      b.addEventListener('keydown', (ev) => ev.stopPropagation());
      nome.after(b);
    }
    if (m === 3) cab.after(trilha(e));
    if (m === 4) cab.after(faixa(c, e));
    if (m === 5 && sub) {
      const s = h('span', 'ec-sub'); s.style.setProperty('--ec', e.cor); s.append(h('i'), document.createTextNode(e.nome), h('em', 'ec-sep', ' · '));
      sub.prepend(s);
    }
  }

  function trilha(e) {
    const f = sistema(); const caixa = h('div', 'ec-trilha'); caixa.setAttribute('role', 'group'); caixa.setAttribute('aria-label', 'Etapa no funil: ' + e.nome);
    const ol = h('ol');
    /* as etapas "Agendado <unidade>" viram um passo só; a da conversa aparece com o nome completo */
    const passos = []; for (const x of (f?.etapas || [])) { const k = x.chaveSistema || x.id; if (!passos.some((p) => p.k === k)) passos.push({ k, x }); }
    const atual = passos.findIndex((p) => p.k === e.chave);
    passos.forEach((p, i) => {
      const li = h('li', i === atual ? 'atual' : i < atual && !['perdida'].includes(e.chave) ? 'feito' : '');
      const cor = i === atual ? e.cor : p.x.cor; li.style.setProperty('--ec', cor);
      const pt = h('i'); li.title = i === atual ? e.nome : (p.k === 'agendada' ? 'Agendado' : p.x.nome);
      if (i === atual) { pt.innerHTML = ICONE[e.chave] || ICONE.outro; pt.append(document.createTextNode(e.nome)); }
      li.append(pt); ol.append(li);
    });
    if (atual < 0) { const li = h('li', 'atual'); li.style.setProperty('--ec', e.cor); const pt = h('i'); pt.innerHTML = ICONE.outro; pt.append(document.createTextNode(e.nome)); li.append(pt); ol.append(li); }
    caixa.append(h('span', 'ec-tr-rot', f?.nome || 'Funil'), ol);
    return caixa;
  }

  const desdeCache = new Map();
  function faixa(c, e) {
    const f = h('div', 'ec-faixa'); f.style.setProperty('--ec', e.cor);
    const t = h('div'); const b = h('b', '', e.nome); const s = h('small');
    t.append(b, s); f.append(icone(e), t);
    const ag = e.chave === 'agendada' && horarios ? horarios.get(c.id) : null;
    if (e.chave === 'agendada') {
      if (!horarios) carregarHorarios();
      b.textContent = ag ? `${e.nome} · ${quandoCurto(ag.inicio)}` : e.nome;
      s.textContent = ag ? [ag.servico, ag.profissional ? 'com ' + ag.profissional : ''].filter(Boolean).join(' ') || 'Horário marcado' : 'Horário marcado';
    } else {
      const d = desdeCache.get(c.id);
      s.textContent = d ? `Nesta etapa ${haQuanto(d)}` : 'Etapa no funil';
      if (!d) ui()?.api(`/api/conversas/${c.id}/funis`).then((l) => { const x = (l || []).find((y) => y.sistema); if (x?.desde) { desdeCache.set(c.id, x.desde); if (ultimaTopo?.id === c.id) topo(ultimaTopo); } }).catch(() => {});
    }
    return f;
  }

  /* modelo 2: menu para mudar a etapa ali mesmo (POST /api/conversas/:id/funis/:funilId) */
  function abrirMenu(botao, c, atual) {
    document.querySelector('.ec-menu')?.remove();
    const f = sistema(); if (!f) return;
    const menu = h('div', 'ec-menu'); menu.setAttribute('role', 'menu');
    menu.append(h('h4', '', 'Mudar etapa'));
    for (const x of f.etapas || []) {
      if (x.chaveSistema === 'agendada' && x.unidade && x.unidade !== c.unidade && atual.id !== x.id) continue;
      const b = h('button'); b.type = 'button'; b.setAttribute('role', 'menuitemradio'); b.setAttribute('aria-checked', String(x.id === atual.id));
      b.style.setProperty('--ec', x.cor); b.append(h('i'), h('span', '', x.nome));
      b.addEventListener('click', async () => {
        fechar();
        if (x.id === atual.id) return;
        try {
          await ui().post(`/api/conversas/${c.id}/funis/${f.id}`, { etapaId: x.id });
          ui().toast?.(`Etapa: ${x.nome}`); ui().atualizar?.();
        } catch (err) { ui().toast?.(err.message || 'Não deu para mudar a etapa.'); }
      });
      menu.append(b);
    }
    document.body.append(menu);
    const r = botao.getBoundingClientRect();
    menu.style.left = Math.max(16, Math.min(r.left, innerWidth - menu.offsetWidth - 16)) + 'px';
    menu.style.top = Math.min(r.bottom + 6, innerHeight - menu.offsetHeight - 16) + 'px';
    const fora = (ev) => { if (!menu.contains(ev.target)) fechar(); };
    const esc = (ev) => { if (ev.key === 'Escape') fechar(); };
    function fechar() { menu.remove(); document.removeEventListener('pointerdown', fora, true); document.removeEventListener('keydown', esc); }
    setTimeout(() => { document.addEventListener('pointerdown', fora, true); document.addEventListener('keydown', esc); });
    menu.querySelector('[aria-checked="true"]')?.focus();
  }

  /* ---------- modelo 5: abas por etapa acima da lista ---------- */
  let abaEscolhida = '';
  /** Abas com a contagem por etapa. `conversas` = a lista carregada; `aoEscolher(chaves[])` filtra ([] = todas). */
  function abas(conversas, aoEscolher) {
    const caixa = h('div', 'ec-abas'); caixa.setAttribute('role', 'group'); caixa.setAttribute('aria-label', 'Filtrar por etapa');
    const f = sistema(); if (!f) { carregarFunis(); return caixa; }
    const conta = new Map(); for (const c of conversas || []) { const k = chaveDe(c.etapa); conta.set(k, (conta.get(k) || 0) + 1); }
    const vistos = new Set();
    const botao = (k, nome, cor, n) => {
      const b = h('button'); b.type = 'button'; b.style.setProperty('--ec', cor); b.setAttribute('aria-pressed', String(abaEscolhida === k));
      if (k) b.append(h('i')); b.append(h('span', '', nome)); if (n != null) b.append(h('em', '', String(n)));
      b.addEventListener('click', () => { abaEscolhida = abaEscolhida === k ? '' : k; aoEscolher?.(abaEscolhida ? [abaEscolhida, ...Object.keys(EQUIV).filter((x) => EQUIV[x] === abaEscolhida)] : []); caixa.querySelectorAll('button').forEach((x, i) => x.setAttribute('aria-pressed', String(i === 0 ? !abaEscolhida : x.dataset.k === abaEscolhida))); });
      b.dataset.k = k; return b;
    };
    caixa.append(botao('', 'Todas', '#106ebe', null));
    for (const x of f.etapas || []) {
      const k = x.chaveSistema; if (!k || vistos.has(k)) continue; vistos.add(k);
      const nome = k === 'agendada' ? 'Agendado' : x.nome; caixa.append(botao(k, nome, x.cor, conta.get(k) || 0));
    }
    return caixa;
  }

  /* redesenha o que está na tela quando os dados chegam ou o modelo muda */
  function refazer() {
    const u = ui(); if (!u) return;
    const porId = new Map((u.estado?.conversas || []).map((c) => [c.id, c]));
    document.querySelectorAll('#itens .item[data-id]').forEach((l) => { const c = porId.get(l.dataset.id); if (c) item(c, l); });
    if (u.estado?.detalhe?.conversa) topo(u.estado.detalhe.conversa);
  }

  window.SintoniaEtapaConversa = { item, topo, abas, etapaDe, refazer, carregar: () => Promise.all([carregarFunis(), carregarHorarios()]) };
  if (ui()) carregarFunis(); else addEventListener('DOMContentLoaded', () => carregarFunis());
})();
