/* conversa-unica (dono 29/11): a mesma cliente numa conversa só, venha por qualquer chip, Instagram ou Messenger.
 * Registra window.SintoniaConversaUnica (ganchos do app.html, bloco "conversa-unica"):
 *   conversa(detalhe)  na conversa aberta: abre a principal se esta foi juntada; faixa "Juntar com a conversa de Fulana?";
 *                      seletor discreto "Responder por: WhatsApp (71)… ▾" em cima do campo de mensagem.
 *   aviso(texto, c)    linha do sistema "A cliente passou a falar pelo…" (com o logo do canal) e as de juntar/separar.
 *   selo(bal, m, ms)   selinho do canal em cada mensagem quando a conversa tem mais de um canal.
 *   ficha(c)           bloco "Canais desta cliente" na ficha: canais, conversas juntas (Separar) e "Juntar conversas".
 * E window.SintoniaTelas.conversaUnica.configurar(): Mais › Conversa única (ligar/desligar).
 * Os logos são os do rastreio (window.SintoniaRastreio.iconeEl). Texto do servidor entra sempre por textContent.
 * Claro e escuro, celular e computador. Sem animação em loop. Estilos com prefixo .cu-.
 */
(() => {
  const CSS = `
  .cu-resp { display: flex; align-items: center; gap: 6px; padding: 0 4px 6px; min-width: 0; flex-wrap: wrap; }
  .cu-resp[hidden] { display: none; }
  .cu-resp-bt { all: unset; box-sizing: border-box; cursor: pointer; display: inline-flex; align-items: center; gap: 6px; max-width: 100%; min-height: 30px; padding: 3px 10px 3px 8px;
    border-radius: 999px; font-size: 12.5px; color: var(--sub); background: var(--vidro-item, var(--painel)); box-shadow: inset 0 0 0 1px var(--vidro-borda, var(--linha)); }
  .cu-resp-bt:hover { color: var(--texto); }
  .cu-resp-bt:focus-visible { outline: 2px solid var(--marca-menta, #0ffcbe); outline-offset: 2px; }
  .cu-resp-bt b { font-weight: 700; color: var(--texto); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; min-width: 0; }
  .cu-resp-bt .cu-seta { width: 12px; height: 12px; flex: none; }
  .cu-resp-aviso { font-size: 12px; color: #b45309; line-height: 1.3; }
  html[data-tema="escuro"] .cu-resp-aviso { color: #fcd34d; }
  .cu-ic { display: inline-grid; place-items: center; flex: none; width: 16px; height: 16px; }
  .cu-ic .ra-ic, .cu-ic svg { width: 16px !important; height: 16px !important; }
  .cu-menu { position: fixed; z-index: 60; min-width: 260px; max-width: min(360px, calc(100vw - 24px)); padding: 6px; border-radius: 16px; background: var(--fundo);
    box-shadow: 0 12px 32px rgba(13,34,64,.22), inset 0 0 0 1px var(--vidro-borda, var(--linha)); display: grid; gap: 2px; }
  .cu-menu[hidden] { display: none; }
  .cu-menu h4 { margin: 6px 10px 4px; font-size: 12px; font-weight: 800; letter-spacing: .04em; text-transform: uppercase; color: var(--sub); }
  .cu-op { all: unset; box-sizing: border-box; cursor: pointer; display: grid; grid-template-columns: 20px minmax(0, 1fr) auto; gap: 10px; align-items: center; padding: 9px 10px; border-radius: 12px; }
  .cu-op:hover, .cu-op:focus-visible { background: var(--vidro-item, var(--painel)); }
  .cu-op[aria-checked="true"] { box-shadow: inset 0 0 0 1.5px #106ebe; }
  html[data-tema="escuro"] .cu-op[aria-checked="true"] { box-shadow: inset 0 0 0 1.5px #3aa0ff; }
  .cu-op b { display: block; font-size: 14px; color: var(--texto); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .cu-op small { display: block; font-size: 12px; color: var(--sub); margin-top: 1px; }
  .cu-op .cu-jan { font-size: 11.5px; font-weight: 700; white-space: nowrap; color: #0a8f7a; }
  .cu-op .cu-jan.fechada { color: #b45309; }
  html[data-tema="escuro"] .cu-op .cu-jan { color: #5eead4; }
  html[data-tema="escuro"] .cu-op .cu-jan.fechada { color: #fcd34d; }

  .cu-faixa { display: flex; align-items: center; gap: 10px; margin: 6px 12px 0; padding: 8px 8px 8px 12px; border-radius: 16px; position: relative; overflow: hidden;
    background: var(--vidro-item, var(--painel)); box-shadow: inset 0 0 0 1px var(--vidro-borda, var(--linha)); }
  .cu-faixa::after { content: ""; position: absolute; left: 12px; right: 12px; bottom: 0; height: 1px; background: linear-gradient(90deg, #0ffcbe, #3aa0ff); }
  .cu-faixa[hidden] { display: none; }
  .cu-faixa-ic { width: 30px; height: 30px; flex: none; border-radius: 10px; display: grid; place-items: center; color: #fff; background: linear-gradient(135deg, #106ebe, #3aa0ff); }
  .cu-faixa-ic svg { width: 18px; height: 18px; }
  .cu-faixa-tx { flex: 1; min-width: 0; display: grid; gap: 1px; }
  .cu-faixa-tx b { font-size: 14px; font-weight: 800; color: var(--texto); line-height: 1.25; }
  .cu-faixa-tx small { font-size: 12px; color: var(--sub); line-height: 1.3; }
  .cu-bt { all: unset; box-sizing: border-box; cursor: pointer; flex: none; min-height: 36px; padding: 0 14px; border-radius: 999px; display: inline-grid; place-items: center;
    font-weight: 800; font-size: 13.5px; color: #fff; background: linear-gradient(90deg, #106ebe, #3aa0ff); white-space: nowrap; }
  .cu-bt.sec { color: var(--texto); background: transparent; box-shadow: inset 0 0 0 1px var(--vidro-borda, var(--linha)); }
  .cu-bt:focus-visible { outline: 2px solid var(--marca-menta, #0ffcbe); outline-offset: 2px; }
  .cu-bt[aria-disabled="true"] { opacity: .55; cursor: default; }
  @media (max-width: 760px) { .cu-faixa { margin: 6px 8px 0; flex-wrap: wrap; } .cu-faixa-tx { flex-basis: calc(100% - 44px); } .cu-faixa .cu-bt { flex: 1; min-height: 40px; } }

  .sistema.cu-troca { display: inline-flex; align-items: center; gap: 8px; padding: 5px 12px 5px 8px; background: var(--vidro-item, var(--painel)); color: var(--texto); opacity: 1;
    box-shadow: inset 0 0 0 1px var(--vidro-borda, var(--linha)); text-align: left; }
  .sistema.cu-troca span:last-child { color: var(--texto); }
  .sistema.cu-troca .cu-ic { width: 18px; height: 18px; }
  .sistema.cu-junta { display: inline-flex; align-items: center; gap: 8px; }
  .sistema.cu-junta svg { width: 15px; height: 15px; flex: none; }
  .bal .cu-selo { display: inline-flex; align-items: center; gap: 3px; margin-right: 4px; vertical-align: -2px; opacity: .9; }
  .bal .cu-selo .cu-ic, .bal .cu-selo .ra-ic { width: 12px !important; height: 12px !important; }
  .bal .cu-selo .ra-ic svg { width: 12px !important; height: 12px !important; }
  .bal .cu-selo small { font-size: 10.5px; font-variant-numeric: tabular-nums; }

  .ficha #cu-ficha.cu-ficha { display: grid; gap: 8px; padding: 14px !important; margin: 0 0 12px; border-radius: 20px; background: #fff !important; box-shadow: 0 1px 2px rgba(13,34,64,.06), inset 0 0 0 1px var(--vidro-borda, var(--linha)) !important; }
  html[data-tema="escuro"] .ficha #cu-ficha.cu-ficha { background: var(--vidro-item, var(--painel)) !important; }
  .ficha #cu-ficha .cu-linha { background: var(--fundo) !important; }
  .ficha #cu-ficha h3 { margin: 0; font-size: 15px; font-weight: 800; color: var(--texto); }
  .ficha #cu-ficha .cu-linha { background: var(--fundo); box-shadow: inset 0 0 0 1px var(--vidro-borda, var(--linha)); }
  .ficha #cu-ficha .cu-bt { display: inline-flex; align-items: center; gap: 6px; min-height: 38px; padding: 0 14px; border-radius: 999px; box-shadow: inset 0 0 0 1px var(--vidro-borda, var(--linha)); background: var(--fundo); color: var(--texto); }
  .ficha #cu-ficha .cu-bt svg { width: 16px; height: 16px; }
  .cu-ficha .cu-sub { font-size: 12.5px; color: var(--sub); margin: -4px 0 2px; line-height: 1.4; }
  .cu-linha { display: grid; grid-template-columns: 20px minmax(0, 1fr) auto; gap: 10px; align-items: center; padding: 8px 10px; border-radius: 12px; background: var(--vidro-item, var(--painel)); box-shadow: inset 0 0 0 1px var(--vidro-borda, var(--linha)); }
  .cu-linha b { display: block; font-size: 13.5px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .cu-linha small { display: block; font-size: 12px; color: var(--sub); }
  .cu-ficha .cu-bt { justify-self: start; }
  .cu-link { all: unset; cursor: pointer; font-size: 13px; font-weight: 700; color: #106ebe; padding: 4px 6px; border-radius: 8px; }
  html[data-tema="escuro"] .cu-link { color: #7cc4ff; }
  .cu-link:focus-visible { outline: 2px solid var(--marca-menta, #0ffcbe); }

  dialog.cu-folha { width: min(520px, 100vw); color: var(--texto); max-height: 92dvh; overflow: auto; }
  .cu-folha h2 { font-size: 18px; font-weight: 800; margin: 0; text-align: center; }
  .cu-folha .cu-desc { margin: 2px 0 12px; text-align: center; font-size: 13.5px; color: var(--sub); line-height: 1.45; }
  .cu-busca { width: 100%; box-sizing: border-box; min-height: 46px; border: 0; border-radius: 14px; padding: 0 14px; font: inherit; font-size: 16px; color: var(--texto);
    background: var(--vidro-item, var(--painel)); box-shadow: inset 0 0 0 1px var(--vidro-borda, var(--linha)); }
  .cu-busca:focus { outline: 2px solid #106ebe; outline-offset: 1px; }
  .cu-res { display: grid; gap: 6px; margin-top: 10px; }
  .cu-res .cu-op { background: var(--vidro-item, var(--painel)); box-shadow: inset 0 0 0 1px var(--vidro-borda, var(--linha)); }
  .cu-vazio { font-size: 13.5px; color: var(--sub); text-align: center; padding: 14px 6px; }
  .cu-erro { color: #d93636; font-size: 13.5px; font-weight: 700; min-height: 18px; margin: 6px 2px 0; }
  html[data-tema="escuro"] .cu-erro { color: #ff8a80; }
  .cu-l { display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: 10px; align-items: center; padding: 10px 12px; border-radius: 16px; background: var(--vidro-item, var(--painel)); box-shadow: inset 0 0 0 1px var(--vidro-borda, var(--linha)); margin-bottom: 8px; }
  .cu-l b { display: block; font-size: 15px; }
  .cu-l small { display: block; font-size: 12.5px; color: var(--sub); line-height: 1.35; margin-top: 2px; }
  .cu-sw { all: unset; cursor: pointer; width: 46px; height: 28px; border-radius: 999px; background: color-mix(in srgb, var(--sub) 35%, transparent); position: relative; flex: none; }
  .cu-sw::after { content: ""; position: absolute; top: 3px; left: 3px; width: 22px; height: 22px; border-radius: 50%; background: #fff; box-shadow: 0 1px 3px rgba(0,0,0,.25); transition: transform .18s; }
  .cu-sw[aria-checked="true"] { background: linear-gradient(90deg, #106ebe, #3aa0ff); }
  .cu-sw[aria-checked="true"]::after { transform: translateX(18px); }
  .cu-sw:focus-visible { outline: 2px solid var(--marca-menta, #0ffcbe); outline-offset: 2px; }
  .cu-sw[aria-disabled="true"] { opacity: .55; cursor: default; }
  .cu-desfazer { display: flex; align-items: center; justify-content: space-between; gap: 10px; padding: 8px 12px; border-radius: 12px; font-size: 13.5px;
    background: color-mix(in srgb, #0ffcbe 16%, transparent); color: var(--texto); }
  `;
  const IC = {
    juntar: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M6 3v4a5 5 0 0 0 5 5h1"/><path d="M18 3v4a5 5 0 0 1-5 5h-1"/><path d="M12 12v9"/><path d="m9 18 3 3 3-3"/></svg>',
    separar: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3v9"/><path d="M12 12h-1a5 5 0 0 0-5 5v4"/><path d="M12 12h1a5 5 0 0 1 5 5v4"/><path d="m9 6 3-3 3 3"/></svg>',
    seta: '<svg class="cu-seta" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="m6 9 6 6 6-6"/></svg>',
    fechar: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M6 6l12 12M18 6 6 18"/></svg>',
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
  if (!document.getElementById('cu-css')) document.head.append(Object.assign(document.createElement('style'), { id: 'cu-css', textContent: CSS }));
  const ui = () => window.Sintonia && window.Sintonia.ui;
  const toast = (t) => ui()?.toast?.(t);
  const api = (url, op) => ui().api(url, op);
  const post = (url, corpo) => ui().post(url, corpo);
  const hora = (d) => new Date(d).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });

  /** Logo do canal: o mesmo do rastreio (logos reais). */
  const iconeDe = (rede, oficial) => ({ instagram: 'instagram', messenger: 'facebook', tiktok: 'tiktok', whatsapp: oficial ? 'whatsapp_oficial' : 'whatsapp', teste: 'whatsapp' })[rede] || 'whatsapp';
  function logo(rede, oficial, titulo) {
    const caixa = el('span', { class: 'cu-ic', 'aria-hidden': 'true' });
    const ra = window.SintoniaRastreio;
    if (ra?.iconeEl) { const i = ra.iconeEl({ icone: iconeDe(rede, oficial) }); i.removeAttribute('title'); i.removeAttribute('aria-label'); i.setAttribute('aria-hidden', 'true'); caixa.append(i); }
    if (titulo) caixa.title = titulo;
    return caixa;
  }
  const redeDoCanal = (canalId) => (/^ig-/.test(canalId) ? 'instagram' : /^fb-/.test(canalId) ? 'messenger' : /^tt-/.test(canalId) ? 'tiktok' : 'whatsapp');

  // ---------------------------------------------------------------- estado da conversa aberta
  const est = { id: null, chave: '', dados: null, em: 0, pedindo: null, autoAplicado: '' };
  const chaveDe = (c) => JSON.stringify([c.id, c.canalId, c.canais || null, c.responderPor || null, c.juntadaEm || null]);
  const opcaoDo = (canalId) => est.dados?.opcoes?.find((o) => o.canalId === canalId);

  async function carregarCanais(c, forcar) {
    const chave = chaveDe(c);
    if (!forcar && est.id === c.id && est.chave === chave && Date.now() - est.em < 60_000) return est.dados;
    if (est.pedindo && est.pedindo.chave === chave) return est.pedindo.p;
    const p = api(`/api/conversas/${c.id}/canais`).then((d) => {
      if (ui()?.estado?.aberta !== c.id) return d;
      est.id = c.id; est.chave = chave; est.dados = d; est.em = Date.now();
      return d;
    }).finally(() => { est.pedindo = null; });
    est.pedindo = { chave, p };
    return p;
  }

  function conversa(d) {
    const c = d?.conversa;
    if (!c) return;
    // Conversa juntada em outra: abre a principal (link antigo, notificação).
    if (c.juntadaEm) { ui()?.abrir?.(c.juntadaEm); return; }
    faixaSugestao(c);
    if (est.id !== c.id) { est.id = c.id; est.dados = null; est.chave = ''; }
    desenharSeletor(c);
    carregarCanais(c).then(() => { if (ui()?.estado?.aberta === c.id) { desenharSeletor(c); aplicarSugestao(c); redesenharSelos(); } }).catch(() => undefined);
  }

  /** A janela do canal da cliente fechou e há outro caminho: o "Responder por" já vai para ele (uma vez por situação). */
  function aplicarSugestao(c) {
    const dd = est.dados;
    if (!dd?.sugerido || c.responderPor) return;
    const atual = dd.opcoes.find((o) => o.daCliente);
    if (!atual || atual.aberta || (dd.sugerido.canalId === atual.canalId)) return;
    const marca = `${c.id}|${est.chave}|${dd.sugerido.canalId}`;
    if (est.autoAplicado === marca) return;
    est.autoAplicado = marca;
    post(`/api/conversas/${c.id}/responder-por`, dd.sugerido).then(() => ui()?.atualizar?.()).catch(() => undefined);
  }

  // ---------------------------------------------------------------- "Responder por"
  let menu;
  function desenharSeletor(c) {
    const compor = document.getElementById('texto')?.closest('.compor');
    if (!compor) return;
    let caixa = document.getElementById('cu-resp');
    if (!caixa) { caixa = el('div', { class: 'cu-resp', id: 'cu-resp', hidden: '' }); compor.prepend(caixa); }
    const dd = est.id === c.id ? est.dados : null;
    const ops = dd?.opcoes || [];
    if (ops.length < 2) { caixa.hidden = true; caixa.replaceChildren(); return; }
    const escolhido = (c.responderPor && ops.find((o) => o.canalId === c.responderPor.canalId)) || ops.find((o) => o.daCliente) || ops[0];
    const bt = el('button', { class: 'cu-resp-bt', type: 'button', 'aria-haspopup': 'menu', title: 'Escolher por onde a resposta sai' },
      el('span', { text: 'Responder por:' }), logo(escolhido.rede, escolhido.oficial), el('b', { text: escolhido.rotulo }), el('span', { html: IC.seta, 'aria-hidden': 'true' }));
    bt.addEventListener('click', (e) => { e.stopPropagation(); abrirMenu(bt, c, ops, escolhido); });
    caixa.replaceChildren(bt);
    if (dd.aviso) caixa.append(el('span', { class: 'cu-resp-aviso', text: dd.aviso }));
    caixa.hidden = false;
  }
  function fecharMenu() { if (menu) { menu.remove(); menu = null; document.removeEventListener('click', fecharMenu); document.removeEventListener('keydown', escMenu); } }
  function escMenu(e) { if (e.key === 'Escape') fecharMenu(); }
  function janelaTxt(o) {
    if (o.aberta && !o.fechaEm) return { t: 'sem janela', fechada: false };
    if (o.aberta) {
      const f = new Date(o.fechaEm), hoje = new Date();
      const dia = f.toDateString() === hoje.toDateString() ? '' : 'amanhã ';
      return { t: `aberta até ${dia}${hora(f)}`, fechada: false };
    }
    return { t: o.soModelo ? 'só modelo aprovado' : 'janela fechada', fechada: true };
  }
  function abrirMenu(ancora, c, ops, escolhido) {
    fecharMenu();
    menu = el('div', { class: 'cu-menu', role: 'menu', 'aria-label': 'Responder por' }, el('h4', { text: 'Responder por' }));
    for (const o of ops) {
      const j = janelaTxt(o);
      const detalhe = [o.daCliente ? 'Onde ela escreveu por último' : '', o.detalhe || ''].filter(Boolean).join(' · ');
      const b = el('button', { class: 'cu-op', type: 'button', role: 'menuitemradio', 'aria-checked': String(o === escolhido) },
        logo(o.rede, o.oficial), el('span', {}, el('b', { text: o.rotulo }), detalhe ? el('small', { text: detalhe }) : null), el('span', { class: `cu-jan${j.fechada ? ' fechada' : ''}`, text: j.t }));
      b.addEventListener('click', async (e) => {
        e.stopPropagation(); fecharMenu();
        try {
          await post(`/api/conversas/${c.id}/responder-por`, o.daCliente ? { padrao: true } : { canalId: o.canalId, endereco: o.endereco });
          est.autoAplicado = `${c.id}|manual`;
          toast(`A resposta vai por ${o.rotulo}`);
          await ui()?.atualizar?.();
        } catch (x) { toast(x.message || 'Não deu para trocar o canal.'); }
      });
      menu.append(b);
    }
    document.body.append(menu);
    const r = ancora.getBoundingClientRect();
    const alto = menu.offsetHeight;
    menu.style.left = `${Math.max(12, Math.min(r.left, innerWidth - menu.offsetWidth - 12))}px`;
    menu.style.top = `${r.top - alto - 6 > 8 ? r.top - alto - 6 : r.bottom + 6}px`;
    setTimeout(() => { document.addEventListener('click', fecharMenu); document.addEventListener('keydown', escMenu); }, 0);
    menu.querySelector('[aria-checked="true"]')?.focus();
  }

  // ---------------------------------------------------------------- "Juntar com a conversa de Fulana?"
  function faixaSugestao(c) {
    const msgs = document.getElementById('msgs');
    if (!msgs) return;
    let f = document.getElementById('cu-sugestao');
    if (!f) { f = el('div', { class: 'cu-faixa', id: 'cu-sugestao', hidden: '', role: 'status' }); msgs.before(f); }
    const s = c.sugestaoJuntar;
    if (!s || s.recusadaEm) { f.hidden = true; f.replaceChildren(); delete f.dataset.chave; return; }
    const chave = `${c.id}|${s.conversaId}`;
    if (f.dataset.chave === chave && !f.hidden) return;
    f.dataset.chave = chave;
    const nome = s.nome || ui().formatarTel?.(s.telefone) || s.telefone;
    const juntar = el('button', { class: 'cu-bt', type: 'button', text: 'Juntar' });
    const nao = el('button', { class: 'cu-bt sec', type: 'button', text: 'Não é ela' });
    juntar.addEventListener('click', async () => {
      if (juntar.getAttribute('aria-disabled') === 'true') return;
      juntar.setAttribute('aria-disabled', 'true');
      try { const r = await post(`/api/conversas/${c.id}/juntar`, { outraId: s.conversaId }); f.hidden = true; avisoDesfazer(r); ui().abrir(r.principalId); }
      catch (x) { toast(x.message || 'Não deu para juntar.'); juntar.removeAttribute('aria-disabled'); }
    });
    nao.addEventListener('click', async () => {
      try { await post(`/api/conversas/${c.id}/sugestao-juntar/recusar`, {}); f.hidden = true; toast('Certo, não pergunto de novo.'); } catch (x) { toast(x.message); }
    });
    f.replaceChildren(el('span', { class: 'cu-faixa-ic', html: IC.juntar, 'aria-hidden': 'true' }),
      el('div', { class: 'cu-faixa-tx' }, el('b', { text: `Juntar com a conversa de ${nome}?` }),
        el('small', { text: `A cliente escreveu o telefone ${ui().formatarTel?.(s.telefone) || s.telefone}, que já tem conversa. Juntando, fica uma conversa só com o histórico dos dois canais.` })),
      juntar, nao);
    f.hidden = false;
  }

  /** Logo depois de juntar: "Desfazer" por alguns segundos (depois, Separar na ficha). */
  function avisoDesfazer(r) {
    const t = document.getElementById('toast');
    toast('Conversas juntadas. Para desfazer, use Separar na ficha.');
    if (!t) return;
    const b = el('button', { class: 'cu-link', type: 'button', text: 'Desfazer', style: 'margin-left:8px;color:inherit;text-decoration:underline' });
    b.addEventListener('click', async () => {
      try { await post(`/api/conversas/${r.principalId}/separar`, { juntadaId: r.juntadaId }); toast('Separadas de novo.'); await ui()?.atualizar?.(); } catch (x) { toast(x.message); }
    });
    t.append(b);
  }

  // ---------------------------------------------------------------- linhas do sistema e selinhos
  function aviso(texto, c) {
    const t = String(texto || '');
    if (t.startsWith('A cliente passou a falar p')) {
      const rede = /Instagram/.test(t) ? 'instagram' : /Messenger/.test(t) ? 'messenger' : /TikTok/.test(t) ? 'tiktok' : 'whatsapp';
      return el('div', { class: 'sistema cu-troca' }, logo(rede, /API oficial/.test(t)), el('span', { text: t }));
    }
    if (/ (juntou nesta conversa|separou (desta|esta) conversa)/.test(t)) {
      return el('div', { class: 'sistema cu-junta' }, el('span', { html: /separou/.test(t) ? IC.separar : IC.juntar, 'aria-hidden': 'true' }), el('span', { text: t }));
    }
    return undefined;
  }

  const multiCache = new WeakMap();
  function variosCanais(ms) {
    if (!Array.isArray(ms)) return false;
    if (multiCache.has(ms)) return multiCache.get(ms);
    const s = new Set(ms.filter((m) => m.canalId && m.autor !== 'sistema').map((m) => m.canalId));
    const r = s.size > 1;
    multiCache.set(ms, r);
    return r;
  }
  /** Quatro últimos dígitos do número da loja quando há mais de um WhatsApp na conversa. */
  function finalDe(o) { const d = String(o?.rotulo || '').replace(/\D/g, ''); return d.length >= 4 ? d.slice(-4) : ''; }
  function selo(bal, m, ms) {
    if (!m?.canalId || m.autor === 'sistema' || !variosCanais(ms)) return;
    const o = opcaoDo(m.canalId);
    const rede = o?.rede || redeDoCanal(m.canalId);
    const meta = bal.querySelector(':scope .meta') || bal.querySelector('.meta');
    if (!meta || meta.querySelector('.cu-selo')) return;
    const whats = new Set((ms || []).filter((x) => x.canalId && redeDoCanal(x.canalId) === 'whatsapp').map((x) => x.canalId));
    const fim = rede === 'whatsapp' && whats.size > 1 ? window.SintoniaChip?.rotulo?.(m.canalId) || finalDe(o) : ''; // dono 01/12: o mesmo rótulo da foto
    const titulo = o ? `${o.rotulo}${o.detalhe ? ` · ${o.detalhe}` : ''}` : ({ instagram: 'Instagram', messenger: 'Messenger', tiktok: 'TikTok' })[rede] || 'WhatsApp';
    const s = el('span', { class: 'cu-selo', title: `Pelo ${titulo}` }, logo(rede, o?.oficial), fim ? el('small', { text: fim }) : null);
    s.dataset.canal = m.canalId;
    meta.prepend(s);
  }
  /** Depois que os rótulos chegam (o primeiro desenho usa só o logo pelo prefixo). */
  function redesenharSelos() {
    for (const s of document.querySelectorAll('#msgs .cu-selo')) {
      const o = opcaoDo(s.dataset.canal);
      if (!o) continue;
      s.title = `Pelo ${o.rotulo}${o.detalhe ? ` · ${o.detalhe}` : ''}`;
      if (o.oficial && !s.dataset.oficial) { s.dataset.oficial = '1'; s.querySelector('.cu-ic')?.replaceWith(logo(o.rede, true)); }
    }
  }

  // ---------------------------------------------------------------- ficha: canais, juntas, Juntar/Separar
  function ficha(c) {
    const ancora = document.getElementById('f-crm');
    if (!ancora || !c) return;
    let b = document.getElementById('cu-ficha');
    if (!b) { b = el('section', { class: 'bloco cu-ficha', id: 'cu-ficha', 'aria-label': 'Canais desta cliente' }); ancora.after(b); }
    const desenhar = (dd) => {
      if (ui()?.estado?.aberta && ui().estado.aberta !== c.id) return;
      const linhas = (dd?.opcoes || []).filter((o) => o.ultimaCliente || o.daCliente).map((o) => el('div', { class: 'cu-linha' }, logo(o.rede, o.oficial),
        el('span', {}, el('b', { text: o.rotulo }), el('small', { text: [o.detalhe, o.ultimaCliente ? `última mensagem ${ui().quando?.(o.ultimaCliente) || ''}` : ''].filter(Boolean).join(' · ') })), el('span')));
      const juntas = (dd?.juntadas || []).map((j) => {
        const sep = el('button', { class: 'cu-link', type: 'button', text: 'Separar' });
        sep.addEventListener('click', () => separar(c, j));
        return el('div', { class: 'cu-linha' }, logo(j.rede, false), el('span', {}, el('b', { text: j.nome }), el('small', { text: `Juntada por ${j.por}` })), sep);
      });
      const bt = el('button', { class: 'cu-bt sec', type: 'button' }, el('span', { html: IC.juntar, style: 'display:inline-grid;width:16px;height:16px', 'aria-hidden': 'true' }), 'Juntar conversas');
      bt.addEventListener('click', () => abrirJuntar(c));
      b.replaceChildren(el('h3', { text: 'Canais desta cliente' }),
        el('p', { class: 'cu-sub', text: 'Mesma cliente em outro chip, unidade ou no Instagram: uma conversa só.' }),
        ...linhas, ...(juntas.length ? [el('small', { class: 'cu-sub', text: 'Conversas juntadas nesta' }), ...juntas] : []), bt);
    };
    desenhar(est.id === c.id ? est.dados : null);
    carregarCanais(c, true).then(desenhar).catch(() => desenhar(null));
  }

  async function separar(c, j) {
    if (!(await window.SintoniaPergunta({ titulo: `Separar a conversa de ${j.nome}?`, texto: 'As mensagens dela voltam para a conversa de antes.', ok: 'Separar' }))) return; /* pergunta-bonita */
    try { await post(`/api/conversas/${c.id}/separar`, { juntadaId: j.juntadaId }); toast('Conversas separadas.'); await ui()?.atualizar?.(); ficha(c); }
    catch (x) { toast(x.message || 'Não deu para separar.'); }
  }

  function folha(titulo, desc) {
    const d = el('dialog', { class: 'folha cu-folha', 'aria-label': titulo });
    d.append(el('div', { class: 'folha-topo' }, el('span'), el('h2', { text: titulo }),
      el('button', { class: 'icone fechar-folha', type: 'button', 'aria-label': 'Fechar', html: IC.fechar, onclick: () => d.close() })),
      el('p', { class: 'cu-desc', text: desc }));
    d.addEventListener('click', (e) => { if (e.target === d) d.close(); });
    d.addEventListener('close', () => d.remove());
    document.body.append(d);
    d.showModal();
    return d;
  }

  function abrirJuntar(c) {
    const d = folha('Juntar conversas', 'Procure a outra conversa da mesma cliente (nome, telefone ou @ do Instagram). O histórico dos dois canais fica numa conversa só. Nunca junta sozinho.');
    const busca = el('input', { class: 'cu-busca', type: 'search', placeholder: 'Nome, telefone ou @', 'aria-label': 'Procurar conversa', autocomplete: 'off', enterkeyhint: 'search' });
    const res = el('div', { class: 'cu-res' }, el('div', { class: 'cu-vazio', text: 'Digite pelo menos 2 letras.' }));
    const erro = el('div', { class: 'cu-erro', role: 'alert' });
    d.append(busca, res, erro);
    let t, pedido = 0;
    busca.addEventListener('input', () => {
      clearTimeout(t);
      t = setTimeout(async () => {
        const q = busca.value.trim();
        if (q.length < 2) { res.replaceChildren(el('div', { class: 'cu-vazio', text: 'Digite pelo menos 2 letras.' })); return; }
        const meu = ++pedido;
        try {
          const r = await api(`/api/conversas/${c.id}/juntar/procurar?q=${encodeURIComponent(q)}`);
          if (meu !== pedido) return;
          if (!r.conversas.length) { res.replaceChildren(el('div', { class: 'cu-vazio', text: 'Nenhuma conversa com esse nome, telefone ou @.' })); return; }
          res.replaceChildren(...r.conversas.map((x) => {
            const sub = [x.rede === 'instagram' ? 'Instagram' : x.rede === 'messenger' ? 'Messenger' : ui().formatarTel?.(x.telefone) || x.telefone, ui().UNIDADE?.[x.unidade] || x.unidade].filter(Boolean).join(' · ');
            const b = el('button', { class: 'cu-op', type: 'button' }, logo(x.rede, false), el('span', {}, el('b', { text: x.nome }), el('small', { text: sub })), el('span', { class: 'cu-link', text: 'Juntar' }));
            b.addEventListener('click', () => confirmar(x));
            return b;
          }));
        } catch (x) { erro.textContent = x.message; }
      }, 250);
    });
    const confirmar = async (x) => {
      if (!(await window.SintoniaPergunta({ titulo: `Juntar a conversa de ${x.nome} com esta?`, texto: 'Fica uma conversa só (dá para separar depois).', ok: 'Juntar' }))) return; /* pergunta-bonita */
      try {
        const r = await post(`/api/conversas/${c.id}/juntar`, { outraId: x.id });
        d.close();
        avisoDesfazer(r);
        ui().abrir(r.principalId);
      } catch (e) { erro.textContent = e.message || 'Não deu para juntar.'; }
    };
    setTimeout(() => busca.focus(), 50);
  }

  // ---------------------------------------------------------------- Mais › Conversa única
  function configurar() {
    const d = folha('Conversa única', 'A mesma cliente numa conversa só, mesmo usando outro chip, outra unidade ou o Instagram.');
    const corpo = el('div', {}, el('div', { class: 'cu-vazio', text: 'Carregando…' }));
    d.append(corpo);
    api('/api/conversa-unica').then((r) => {
      const cfg = r.config, pode = r.podeEditar;
      const chave = (campo, titulo, sub) => {
        const b = el('button', { class: 'cu-sw', type: 'button', role: 'switch', 'aria-checked': String(Boolean(cfg[campo])), 'aria-label': titulo, ...(pode ? {} : { 'aria-disabled': 'true' }) });
        b.addEventListener('click', async () => {
          if (!pode) return;
          const v = b.getAttribute('aria-checked') !== 'true';
          b.setAttribute('aria-checked', String(v));
          try { const n = await api('/api/conversa-unica', { method: 'PUT', body: JSON.stringify({ [campo]: v }) }); Object.assign(cfg, n.config); toast('Salvo.'); }
          catch (x) { b.setAttribute('aria-checked', String(!v)); toast(x.message || 'Não deu para salvar.'); }
        });
        return el('div', { class: 'cu-l' }, el('div', {}, el('b', { text: titulo }), el('small', { text: sub })), b);
      };
      corpo.replaceChildren(
        chave('entreUnidades', 'Uma conversa por empresa', 'Ligado: a cliente que escreve para o número de outra unidade continua na conversa que já existe (a mais recente). Desligado: cada unidade tem a sua conversa.'),
        chave('sugerirJuntar', 'Sugerir juntar', 'Quando a cliente informa no Instagram ou no Messenger um telefone que já tem conversa, a equipe vê "Juntar com a conversa de…?". Nunca junta sozinho.'),
        chave('avisarTroca', 'Avisar troca de canal', 'Linha no meio da conversa: "A cliente passou a falar pelo número…" ou "pelo Instagram…".'),
      );
      if (!pode) corpo.append(el('div', { class: 'cu-vazio', text: 'Só a gestão muda estas opções.' }));
    }).catch((x) => corpo.replaceChildren(el('div', { class: 'cu-erro', text: x.message })));
  }

  window.SintoniaConversaUnica = { conversa, aviso, selo, ficha };
  window.SintoniaTelas = Object.assign(window.SintoniaTelas || {}, { conversaUnica: { configurar } });
})();
