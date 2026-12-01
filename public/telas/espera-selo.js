/* Selo de tempo da lista de conversas (pedido do dono em 20/11), no lugar do horário da última mensagem:
 * - Cliente esperando a nossa resposta: cronômetro correndo (4:07 · 1:04:12 · 2d 03h).
 *   Até 10 min = branco (vidro neutro) · de 10 min a 1 h = amarelo · mais de 1 h = vermelho.
 *   O horário em que a mensagem chegou continua visível, pequeno, na linha de baixo.
 * - Já respondemos e a cliente ainda não voltou: horário em vidro branco (a bola está com ela).
 * - Atendimento finalizado (e ela não escreveu depois): horário em verde com um ✓.
 * Sem fundo nem contorno: só o texto na cor do estado.
 * Registra window.SintoniaTelas.esperaSelo = { hora(c, u), chegou(c) }. O relógio atualiza só o texto, 1x por segundo,
 * e só quando há cronômetro na tela (nada de animação). */
window.SintoniaTelas = window.SintoniaTelas || {};
(() => {
  const CSS = `
  /* Sem contorno (pedido do dono 20/11): só o texto colorido com o reloginho. */
  .ts-selo { flex: none; margin-left: auto; display: inline-flex; align-items: center; gap: 4px; padding: 0;
    font: 600 12px/1 var(--fonte, system-ui); font-variant-numeric: tabular-nums; letter-spacing: .01em; white-space: nowrap; color: var(--ts-cor); }
  .ts-selo.neutro:not(.espera) { font-weight: 500; }
  .ts-selo svg { width: 11px; height: 11px; flex: none; opacity: .85; }
  .ts-selo.neutro { --ts-cor: var(--sub, #5b6b80); --ts-fundo: rgba(255,255,255,.55); --ts-borda: rgba(13,34,64,.10); }
  .ts-selo.espera.neutro { --ts-cor: var(--texto, #0d2240); }
  .ts-selo.amarelo { --ts-cor: #8a5a00; --ts-fundo: rgba(245,183,0,.13); --ts-borda: rgba(245,183,0,.38); }
  .ts-selo.vermelho { --ts-cor: #b3261e; --ts-fundo: rgba(229,57,53,.09); --ts-borda: rgba(229,57,53,.30); }
  .ts-selo.verde { --ts-cor: #0b7a52; --ts-fundo: rgba(15,190,130,.10); --ts-borda: rgba(15,190,130,.32); }
  html[data-tema="escuro"] .ts-selo.neutro { --ts-cor: rgba(255,255,255,.72); --ts-fundo: rgba(255,255,255,.07); --ts-borda: rgba(255,255,255,.12); }
  html[data-tema="escuro"] .ts-selo.espera.neutro { --ts-cor: #fff; }
  html[data-tema="escuro"] .ts-selo.amarelo { --ts-cor: #ffd666; --ts-fundo: rgba(255,200,40,.10); --ts-borda: rgba(255,200,40,.28); }
  html[data-tema="escuro"] .ts-selo.vermelho { --ts-cor: #ff9a92; --ts-fundo: rgba(255,90,80,.10); --ts-borda: rgba(255,90,80,.28); }
  html[data-tema="escuro"] .ts-selo.verde { --ts-cor: #5ef0b8; --ts-fundo: rgba(15,252,190,.08); --ts-borda: rgba(15,252,190,.24); }
  .ts-chegou { flex: none; font: 500 11px/1 var(--fonte, system-ui); color: var(--sub, #5b6b80); font-variant-numeric: tabular-nums; white-space: nowrap; }
  @media (max-width: 760px) {
    .ts-selo { font-size: 14px; }
    .ts-chegou { font-size: 12px; margin-top: 3px; }
  }
  /* O destaque antigo (linha inteira vermelha + selo vermelho forte) sai: o selo novo já mostra a espera. */
  #itens .item.esp-item, #itens .item.esp-item.esp-item-1 { box-shadow: none; background: none; }
  #itens .esp-tempo { display: none; }
  /* dono 30/11 (modelo 2 "Anel na foto"): esperando resposta = anel em volta da foto da cliente, na cor da espera,
     com o cronômetro pequeno embaixo da foto. A coluna da direita fica só com quem atende, horário e número. */
  #itens .avatar.ts-anel { --ts-anel: #106ebe; }
  /* dono 01/12: "único contorno": esperando, o fio da foto vira a cor da espera (não um segundo anel por fora) e o
     cronômetro encosta nele, sem borda branca: foto e tempo num contorno só. */
  #itens .item > .avatar.ts-anel { box-shadow: 0 0 0 2px var(--ts-anel) !important; }
  #itens .item > .avatar.ts-anel:has(> img) { box-shadow: none !important; background: var(--ts-anel) !important; }
  #itens .avatar.ts-anel.amarelo { --ts-anel: #e08a00; }
  #itens .avatar.ts-anel.vermelho { --ts-anel: #d93025; }
  html[data-tema="escuro"] #itens .avatar.ts-anel { --ts-anel: #3aa0ff; }
  html[data-tema="escuro"] #itens .avatar.ts-anel.amarelo { --ts-anel: #ffb02e; }
  html[data-tema="escuro"] #itens .avatar.ts-anel.vermelho { --ts-anel: #ff5a50; }
  #itens .avatar.ts-anel { position: relative; overflow: visible; }
  #itens .avatar .ts-anel-t { position: absolute; left: 50%; bottom: -9px; transform: translateX(-50%); z-index: 2; margin: 0; padding: 1px 5px 2px;
    border-radius: 999px; background: var(--ts-anel); color: #fff; font: 700 9.5px/1.15 var(--fonte, system-ui); font-variant-numeric: tabular-nums;
    white-space: nowrap; box-shadow: none; pointer-events: none; }
  #itens .avatar .ts-anel-t svg { display: none; }
  @media (max-width: 760px) { #itens .avatar .ts-anel-t { font-size: 10px; } }
  `;
  if (!document.getElementById('ts-css')) document.head.append(Object.assign(document.createElement('style'), { id: 'ts-css', textContent: CSS }));

  const RELOGIO = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="13" r="8"/><path d="M12 9v4l2.5 2"/><path d="M10 2.5h4"/></svg>';
  const CHECK = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="m5 12.5 4.5 4.5L19 7.5"/></svg>';
  const ms = (d) => (d ? new Date(d).getTime() : 0);
  const dois = (n) => String(n).padStart(2, '0');
  const FMT_HM = new Intl.DateTimeFormat('pt-BR', { hour: '2-digit', minute: '2-digit' }); /* fluidez2: um formatador só */
  const hm = (d) => FMT_HM.format(new Date(d));
  const FMT_DM = new Intl.DateTimeFormat('pt-BR', { day: '2-digit', month: '2-digit' });
  const zeroH = (t) => { const x = new Date(t); x.setHours(0, 0, 0, 0); return x.getTime(); };

  /** Cronômetro: 0:42 · 4:07 · 1:04:12 · 2d 03h */
  function cronometro(seg) {
    seg = Math.max(0, Math.floor(seg));
    const d = Math.floor(seg / 86400), h = Math.floor((seg % 86400) / 3600), m = Math.floor((seg % 3600) / 60), s = seg % 60;
    if (d) return `${d}d ${dois(h)}h`;
    if (h) return `${h}:${dois(m)}:${dois(s)}`;
    return `${m}:${dois(s)}`;
  }
  const cor = (seg, lim) => (seg >= (lim ? lim.vermelho : 3600) ? 'vermelho' : seg >= (lim ? lim.amarelo : 600) ? 'amarelo' : 'neutro');

  /* automacao-vendas: prazo de resposta (SLA) da unidade/etapa (Atendimento › Distribuição e prazos). Com prazo próprio
   * (primeira resposta ou da etapa): branco dentro do prazo, amarelo quando estourou, vermelho quando escalou para a
   * gerência. Sem prazo próprio: as cores de sempre (até 10 min branco, até 1 h amarelo, depois vermelho). */
  let regras = null, regrasEm = 0, pedindo = null;
  function carregarRegras() {
    if (pedindo || Date.now() - regrasEm < 5 * 60_000) return;
    const api = window.Sintonia?.ui?.api; if (!api || !window.Sintonia?.ui?.estado?.eu) return;
    regrasEm = Date.now();
    pedindo = api('/api/espera/regras').then((r) => { regras = new Map((r.unidades || []).map((u) => [u.id, u.regra])); }).catch(() => {}).finally(() => { pedindo = null; });
  }
  function limites(c) {
    carregarRegras();
    const r = regras && regras.get(c.unidade);
    if (!r || !r.ligado) return null;
    const semResposta = !c.ultimaMensagemEquipe && !c.ultimaMensagemIa;
    const prazo = (semResposta && r.primeiraMin) || (r.etapas && r.etapas[c.etapa]) || null;
    if (!prazo) return null;
    const escalar = Math.max(1, (r.forteMin || 15) - (r.avisoMin || 5));
    return { amarelo: prazo * 60, vermelho: (prazo + escalar) * 60, prazo };
  }
  const esperando = (c) => { const cl = ms(c.ultimaMensagemCliente); return Boolean(cl) && cl > Math.max(ms(c.ultimaMensagemEquipe), ms(c.ultimaMensagemIa)); };
  const finalizada = (c) => Boolean(c.finalizadaEm) && ms(c.finalizadaEm) >= ms(c.ultimaMensagemCliente);

  function selo(classe, icone, texto, titulo) {
    const s = document.createElement('span');
    s.className = 'ts-selo ' + classe; s.title = titulo; s.setAttribute('aria-label', titulo);
    if (icone) s.insertAdjacentHTML('beforeend', icone);
    const t = document.createElement('span'); t.textContent = texto; s.append(t);
    return s;
  }

  /** O que vai no lugar do horário da linha. `textoHora` = o horário que a lista já mostraria (Hoje 14:32 / Ontem / 12/11). */
  function hora(c, textoHora) {
    if (finalizada(c)) return selo('verde', CHECK, textoHora, 'Atendimento finalizado');
    if (esperando(c)) {
      const seg = (Date.now() - ms(c.ultimaMensagemCliente)) / 1000;
      const lim = limites(c);
      const s = selo('espera ' + cor(seg, lim), RELOGIO, cronometro(seg), `Esperando resposta. Chegou às ${hm(c.ultimaMensagemCliente)}${lim ? ` · prazo de ${lim.prazo} min` : ''}`);
      s.dataset.desde = String(ms(c.ultimaMensagemCliente));
      if (lim) { s.dataset.amarelo = String(lim.amarelo); s.dataset.vermelho = String(lim.vermelho); }
      ligar();
      return s;
    }
    return selo('neutro', '', textoHora, 'Respondida. Esperando a cliente');
  }
  /** Horário em que chegou a mensagem que está esperando (vai na linha de baixo). Nada quando não está esperando. */
  function chegou(c, textoHora) {
    if (finalizada(c) || !esperando(c)) return null;
    const s = document.createElement('span');
    const d = new Date(c.ultimaMensagemCliente); const hoje = new Date(); const ontem = new Date(hoje.getTime() - 86400000);
    const dk = zeroH(d); /* fluidez2: dia por número e formatador guardado */
    const dia = dk === zeroH(hoje) ? '' : dk === zeroH(ontem) ? 'Ontem ' : FMT_DM.format(d) + ' ';
    s.className = 'ts-chegou'; s.textContent = dia + hm(d); s.title = 'Horário em que a mensagem chegou';
    return s;
  }

  /** Anel na foto (modelo 2): liga/desliga o anel e o cronômetro embaixo da foto da linha. A foto é reaproveitada entre
   *  os desenhos da lista, então sempre limpa antes. */
  function anel(c, linha) {
    const av = linha && linha.querySelector(':scope > .avatar'); if (!av) return;
    av.querySelector(':scope > .ts-anel-t')?.remove();
    av.classList.remove('ts-anel', 'neutro', 'amarelo', 'vermelho');
    if (finalizada(c) || !esperando(c)) return;
    const seg = (Date.now() - ms(c.ultimaMensagemCliente)) / 1000;
    const lim = limites(c); const k = cor(seg, lim);
    av.classList.add('ts-anel', k);
    const t = selo('espera ts-anel-t ' + k, '', cronometro(seg), `Esperando resposta há ${cronometro(seg)}. Chegou às ${hm(c.ultimaMensagemCliente)}${lim ? ` · prazo de ${lim.prazo} min` : ''}`);
    t.dataset.desde = String(ms(c.ultimaMensagemCliente));
    if (lim) { t.dataset.amarelo = String(lim.amarelo); t.dataset.vermelho = String(lim.vermelho); }
    av.append(t); ligar();
  }

  let relogio = null;
  function ligar() { if (!relogio) relogio = setInterval(tique, 1000); }
  function tique() {
    const todos = document.querySelectorAll('.ts-selo.espera[data-desde]');
    if (!todos.length) { clearInterval(relogio); relogio = null; return; }
    if (document.hidden) return;
    const agora = Date.now();
    for (const s of todos) {
      const seg = (agora - Number(s.dataset.desde)) / 1000;
      const t = cronometro(seg); const alvo = s.lastChild;
      if (alvo.textContent !== t) alvo.textContent = t;
      const c = cor(seg, s.dataset.amarelo ? { amarelo: Number(s.dataset.amarelo), vermelho: Number(s.dataset.vermelho) } : null);
      if (!s.classList.contains(c)) {
        s.classList.remove('neutro', 'amarelo', 'vermelho'); s.classList.add(c);
        if (s.classList.contains('ts-anel-t')) { const av = s.parentElement; av?.classList.remove('neutro', 'amarelo', 'vermelho'); av?.classList.add(c); }
      }
    }
  }

  window.SintoniaTelas.esperaSelo = { hora, chegou, cronometro, anel };
})();
