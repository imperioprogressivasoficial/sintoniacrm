/* pix-sinal (dono 30/11, modelo 1 "Pelo clipe"): Pix do sinal na conversa.
 * - "+" (clipe) › Pix: folha "Cobrar sinal por Pix" com valores prontos (sinal da empresa e valor do negócio), descrição
 *   e "Mandar para a <cliente>". O servidor manda o texto e, logo depois, uma mensagem só com o código Pix Copia e Cola
 *   (e, se a empresa ligou, o QR Code em imagem) — src/pix.
 * - Na conversa, a 1ª mensagem do Pix vira o cartão "Pix do sinal · R$ 100,00" com a situação (Aguardando → Pago às
 *   HH:MM, Cancelado, Vencido); as outras (código, QR) ficam escondidas atrás do cartão (botão "Copiar código").
 *   Comprovante lido pela IA: "Comprovante confere" + "Confirmar pago" (1 toque). Pago com etapa: aviso
 *   "Sinal pago · negócio foi para Agendado" logo abaixo.
 * - Empresa › Pix do sinal (window.SintoniaTelas.pix.configurar): chave por unidade, valores, mensagem, QR, prazo,
 *   etapa ao pagar, conferência do comprovante e se a IA pode cobrar.
 * Ganchos no app.html (blocos "pix-sinal"): conversa() ao carregar a conversa, decorar() em cada balão e o item do menu.
 * Texto que vem do servidor entra sempre por textContent. */
(() => {
  const TEAL = '#32BCAD';
  const ui = () => window.Sintonia?.ui;
  const $ = (id) => document.getElementById(id);
  const ic = (d) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">${d}</svg>`;
  const SVG = {
    fechar: ic('<path d="M6 6l12 12M18 6 6 18"/>'),
    check: ic('<path d="m5 12.5 4.5 4.5L19 7.5"/>'),
    ampulheta: ic('<path d="M7 3.5h10M7 20.5h10M8 3.5c0 4.5 8 4.5 8 8.5s-8 4-8 8.5M16 3.5c0 4.5-8 4.5-8 8.5s8 4 8 8.5"/>'),
    enviar: ic('<path d="M4 12 20 4l-4 16-4-7-8-1Z"/><path d="m12 13 8-9"/>'),
    copiar: ic('<rect x="8" y="8" width="12" height="12" rx="2"/><path d="M16 8V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h2"/>'),
    escudo: ic('<path d="M12 3.5 5 6v5.5c0 4.3 3 7.6 7 9 4-1.4 7-4.7 7-9V6l-7-2.5Z"/><path d="m9 12 2.2 2.2L15.5 10"/>'),
    alerta: ic('<path d="M12 4 2.8 19.5h18.4L12 4Z"/><path d="M12 10v4.5M12 17.2h.01"/>'),
    x: ic('<circle cx="12" cy="12" r="8.5"/><path d="m9.5 9.5 5 5M14.5 9.5l-5 5"/>'),
    lapis: ic('<path d="M4 20h4L19 9a2.8 2.8 0 0 0-4-4L4 16v4Z"/><path d="m13.5 6.5 4 4"/>'),
  };
  const logo = (tam, cor) => window.SintoniaLogos?.svg('pix', { tamanho: tam, ...(cor ? { cor } : {}) }) || '';

  const CSS = `
  /* item do "+" (clipe) */
  #menu-mais #m-pix > i { background: color-mix(in srgb, ${TEAL} 15%, var(--fundo)) !important; box-shadow: inset 0 0 0 1.5px color-mix(in srgb, ${TEAL} 55%, transparent); }
  #menu-mais #m-pix > i svg { width: 20px; height: 20px; }
  /* cartão do Pix no balão */
  .bal.px-bal { width: min(290px, 86%); max-width: min(290px, 86%); padding: 10px 11px 8px; white-space: normal; }
  .bal.px-oculta { display: none !important; }
  .px-cartao { display: grid; gap: 9px; }
  .px-cab { display: flex; align-items: center; gap: 10px; min-width: 0; }
  .px-logo { width: 40px; height: 40px; border-radius: 12px; flex: none; display: grid; place-items: center; background: color-mix(in srgb, ${TEAL} 16%, var(--fundo)); }
  .px-logo svg { width: 23px; height: 23px; }
  .px-txt { display: grid; min-width: 0; flex: 1; }
  .px-txt small { font-size: 12.5px; color: var(--sub); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .px-txt b { font-size: 18px; letter-spacing: -.01em; line-height: 1.25; }
  .px-linha { display: flex; align-items: center; justify-content: space-between; gap: 8px; flex-wrap: wrap; }
  .px-pil { display: inline-flex; align-items: center; gap: 5px; padding: 3px 10px 3px 8px; border-radius: 999px; font-size: 12.5px; font-weight: 700; width: max-content; }
  .px-pil svg { width: 14px; height: 14px; }
  .px-pil.aguardando { background: #fff3dc; color: #b45309; }
  .px-pil.pago { background: #e3f8ef; color: #0b8f63; }
  .px-pil.vencido { background: rgba(229,72,77,.12); color: #d93036; }
  .px-pil.cancelado { background: color-mix(in srgb, var(--texto) 9%, transparent); color: var(--sub); }
  html[data-tema="escuro"] .px-pil.aguardando { background: rgba(255,183,77,.14); color: #ffc35c; }
  html[data-tema="escuro"] .px-pil.pago { background: rgba(15,252,190,.13); color: #3ee0a8; }
  html[data-tema="escuro"] .px-pil.vencido { color: #ff7b80; }
  .px-quando { font-size: 12px; color: var(--sub); }
  .px-acoes { display: flex; gap: 6px; flex-wrap: wrap; }
  .px-bt { all: unset; cursor: pointer; box-sizing: border-box; min-height: 32px; padding: 0 11px; border-radius: 999px; display: inline-flex; align-items: center; gap: 5px; font-size: 12.5px; font-weight: 600;
    background: var(--fundo); color: var(--marca-azul); box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--marca-azul) 25%, transparent); white-space: nowrap; }
  html[data-tema="escuro"] .px-bt { color: #7cc0ff; background: color-mix(in srgb, #fff 6%, transparent); }
  .px-bt svg { width: 14px; height: 14px; }
  .px-bt:hover { background: color-mix(in srgb, var(--marca-azul) 9%, var(--fundo)); }
  .px-bt:focus-visible, .px-mais:focus-visible { outline: 2px solid var(--marca-azul); outline-offset: 2px; }
  .px-bt.ok { background: #0b8f63; color: #fff; box-shadow: none; }
  html[data-tema="escuro"] .px-bt.ok { background: #13a774; color: #fff; }
  .px-bt[disabled] { opacity: .55; cursor: default; }
  .px-mais { all: unset; cursor: pointer; font-size: 12px; color: var(--sub); padding: 4px 2px; }
  .px-mais:hover { color: var(--texto); text-decoration: underline; }
  .px-comp { display: grid; gap: 8px; padding: 9px 10px; border-radius: 12px; background: #e3f8ef; color: #0b5d42; }
  .px-comp.nao { background: #fff3dc; color: #8a4a06; }
  html[data-tema="escuro"] .px-comp { background: rgba(15,252,190,.10); color: #bff5df; }
  html[data-tema="escuro"] .px-comp.nao { background: rgba(255,183,77,.12); color: #ffe2b0; }
  .px-comp-l { display: flex; gap: 8px; align-items: flex-start; font-size: 12.8px; line-height: 1.35; }
  .px-comp-l svg { width: 18px; height: 18px; flex: none; margin-top: 1px; }
  .px-comp-l b { display: block; font-size: 13.2px; }
  .px-aviso { align-self: center; display: inline-flex; align-items: center; gap: 6px; margin: 6px auto 2px; padding: 5px 12px; border-radius: 9px; font-size: 12.5px; font-weight: 600; color: #0b8f63; background: var(--data, var(--painel)); box-shadow: var(--sombra); }
  html[data-tema="escuro"] .px-aviso { color: #3ee0a8; }
  .px-aviso svg { width: 14px; height: 14px; }
  /* folha "Cobrar sinal por Pix" e configuração */
  dialog.px-folha { border: 0; color: var(--texto); width: min(460px, 100vw); max-width: 100vw; box-sizing: border-box; margin: auto auto 0; border-radius: 22px 22px 0 0; padding: 14px 16px calc(18px + env(safe-area-inset-bottom)); background: var(--fundo); max-height: min(92vh, 92dvh); overflow-y: auto; overscroll-behavior: contain; }
  dialog.px-folha.larga { width: min(620px, 100vw); }
  @media (min-width: 761px) { dialog.px-folha { margin: auto; border-radius: 22px; padding: 20px 22px; } }
  dialog.px-folha::backdrop { background: rgba(4,18,31,.45); }
  .px-f { display: grid; grid-template-columns: minmax(0, 1fr); gap: 14px; }
  .px-f > *, .px-sec > *, .px-un > *, .px-grade > * { min-width: 0; }
  .px-f-topo { display: flex; align-items: center; gap: 10px; }
  .px-f-topo h2 { margin: 0; font-size: 18px; flex: 1; display: flex; align-items: center; gap: 9px; min-width: 0; }
  .px-f-topo h2 i { width: 34px; height: 34px; border-radius: 11px; display: grid; place-items: center; background: color-mix(in srgb, ${TEAL} 15%, var(--fundo)); flex: none; }
  .px-f-topo h2 i svg { width: 20px; height: 20px; }
  .px-xx { all: unset; cursor: pointer; width: 36px; height: 36px; border-radius: 50%; display: grid; place-items: center; color: var(--sub); flex: none; }
  .px-xx:hover { background: var(--hover, rgba(0,0,0,.05)); }
  .px-xx svg { width: 20px; height: 20px; }
  .px-sub { margin: -8px 0 0; font-size: 13.5px; color: var(--sub); }
  .px-valor { text-align: center; display: grid; gap: 2px; padding: 4px 0; }
  .px-valor input { all: unset; box-sizing: border-box; width: 100%; text-align: center; font-size: 36px; font-weight: 700; letter-spacing: -.02em; line-height: 1.15; color: var(--texto); }
  .px-valor small { font-size: 12.5px; color: var(--sub); }
  .px-chips { display: flex; gap: 7px; flex-wrap: wrap; justify-content: center; }
  .px-chip { all: unset; cursor: pointer; box-sizing: border-box; min-height: 36px; padding: 0 14px; border-radius: 999px; display: inline-flex; align-items: center; font-size: 13.5px; font-weight: 600; background: var(--painel); box-shadow: inset 0 0 0 1px var(--linha); color: var(--texto); }
  .px-chip[aria-pressed="true"] { background: ${TEAL}; color: #fff; box-shadow: 0 4px 12px color-mix(in srgb, ${TEAL} 35%, transparent); }
  .px-chip:focus-visible { outline: 2px solid var(--marca-azul); outline-offset: 2px; }
  .px-rot { font-size: 13px; font-weight: 600; color: var(--sub); margin: 0 0 -8px; }
  .px-f input.px-in, .px-f textarea, .px-f select { box-sizing: border-box; width: 100%; min-height: 44px; padding: 10px 12px; border-radius: 12px; border: 1px solid var(--linha); background: var(--painel); color: var(--texto); font: inherit; font-size: 15px; color-scheme: light dark; }
  .px-f textarea { min-height: 110px; resize: vertical; line-height: 1.4; }
  .px-f input.px-in:focus, .px-f textarea:focus, .px-f select:focus { outline: 2px solid var(--marca-azul); outline-offset: 0; border-color: transparent; }
  .px-para { display: flex; align-items: center; gap: 10px; padding: 10px 12px; border-radius: 14px; background: var(--painel); box-shadow: inset 0 0 0 1px var(--linha); font-size: 13.5px; }
  .px-para > svg { width: 20px; height: 20px; flex: none; }
  .px-para b { font-weight: 600; }
  .px-para small { display: block; color: var(--sub); font-size: 12.5px; }
  .px-info { font-size: 13px; color: var(--sub); margin: 0; }
  .px-erro { font-size: 13.5px; margin: 0; padding: 10px 12px; border-radius: 12px; background: rgba(229,72,77,.1); }
  .px-erro:empty { display: none; }
  .px-acoes-f { display: flex; gap: 8px; justify-content: flex-end; flex-wrap: wrap; }
  .px-btf { all: unset; cursor: pointer; box-sizing: border-box; min-height: 44px; padding: 0 18px; border-radius: 999px; display: inline-flex; align-items: center; justify-content: center; gap: 8px; font-size: 14.5px; font-weight: 600; background: var(--painel); box-shadow: inset 0 0 0 1px var(--linha); color: var(--texto); }
  .px-btf svg { width: 17px; height: 17px; }
  .px-btf.forte { background: var(--marca-gradiente, linear-gradient(135deg,#106ebe,#3aa0ff)); color: #fff; box-shadow: 0 6px 16px rgba(16,110,190,.28); flex: 1; }
  .px-btf[disabled] { opacity: .55; cursor: default; }
  .px-btf:focus-visible { outline: 2px solid var(--marca-azul); outline-offset: 2px; }
  /* configuração */
  .px-sec { display: grid; grid-template-columns: minmax(0, 1fr); gap: 10px; padding: 14px; border-radius: 18px; background: var(--painel); box-shadow: inset 0 0 0 1px var(--linha); }
  .px-sec h3 { margin: 0; font-size: 14.5px; }
  .px-sec > p { margin: -4px 0 0; font-size: 12.8px; color: var(--sub); }
  .px-l { display: flex; align-items: center; gap: 12px; }
  .px-l > div { flex: 1; min-width: 0; }
  .px-l b { display: block; font-size: 14px; font-weight: 600; }
  .px-l small { display: block; font-size: 12.5px; color: var(--sub); }
  .px-sw { all: unset; cursor: pointer; flex: none; width: 44px; height: 26px; border-radius: 999px; background: color-mix(in srgb, var(--texto) 18%, transparent); position: relative; transition: background .15s; }
  .px-sw::after { content: ''; position: absolute; top: 3px; left: 3px; width: 20px; height: 20px; border-radius: 50%; background: #fff; box-shadow: 0 1px 3px rgba(0,0,0,.25); transition: transform .15s; }
  .px-sw[aria-checked="true"] { background: ${TEAL}; }
  .px-sw[aria-checked="true"]::after { transform: translateX(18px); }
  .px-sw[aria-disabled="true"] { opacity: .45; cursor: default; }
  .px-sw:focus-visible { outline: 2px solid var(--marca-azul); outline-offset: 2px; }
  .px-un { display: grid; grid-template-columns: minmax(0, 1fr); gap: 8px; padding: 10px 12px; border-radius: 14px; background: var(--fundo); box-shadow: inset 0 0 0 1px var(--linha); }
  .px-un-l { display: flex; align-items: center; gap: 10px; }
  .px-un-l > div { flex: 1; min-width: 0; }
  .px-un-l b { display: block; font-size: 14px; }
  .px-un-l small { display: block; font-size: 12.5px; color: var(--sub); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .px-un-l small.sem { color: #b45309; }
  html[data-tema="escuro"] .px-un-l small.sem { color: #ffc35c; }
  .px-grade { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); gap: 8px; }
  .px-grade .px-cheia { grid-column: 1 / -1; }
  @media (max-width: 520px) { .px-grade { grid-template-columns: minmax(0, 1fr); } }
  .px-vars { display: flex; gap: 6px; flex-wrap: wrap; }
  .px-var { all: unset; cursor: pointer; font-size: 12px; font-weight: 600; padding: 3px 9px; border-radius: 999px; background: color-mix(in srgb, var(--marca-azul) 10%, transparent); color: var(--marca-azul); }
  html[data-tema="escuro"] .px-var { color: #7cc0ff; }
  .px-previa { display: grid; gap: 6px; padding: 12px; border-radius: 14px; background: #efeae2; }
  html[data-tema="escuro"] .px-previa { background: #0b141a; }
  .px-previa .px-wa { justify-self: start; max-width: 88%; padding: 7px 9px; border-radius: 8px; background: #fff; color: #111b21; font-size: 13.5px; line-height: 1.38; white-space: pre-wrap; overflow-wrap: anywhere; box-shadow: 0 1px .5px rgba(11,20,26,.13); }
  html[data-tema="escuro"] .px-previa .px-wa { background: #202c33; color: #e9edef; }
  .px-previa .px-wa.cod { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 12px; }
  .px-previa small { font-size: 11.5px; color: #667781; }
  `;
  function estilo() {
    if ($('px-estilo')) return;
    const s = document.createElement('style'); s.id = 'px-estilo'; s.textContent = CSS; document.head.append(s);
  }

  // ------------------------------------------------------------ dados da conversa
  const porConversa = new Map(); // conversaId -> resposta de GET /api/conversas/:id/pix
  const porMensagem = new Map(); // mensagemId -> { cob, ordem }
  let ultima = null;

  function guardar(conversaId, r) {
    porConversa.set(conversaId, r);
    for (const cob of r.cobrancas || []) cob.mensagemIds.forEach((id, i) => porMensagem.set(id, { cob, ordem: i, conversaId }));
    if (ui()?.estado?.aberta === conversaId) { pintarMenu(r); redecorar(); }
  }
  async function conversa(id) {
    estilo(); ligarMenu();
    if (!id) return;
    const pedido = ultima = id;
    try {
      const r = await ui().api(`/api/conversas/${id}/pix`);
      if (pedido !== ultima && ui()?.estado?.aberta !== id) return;
      guardar(id, r);
    } catch { /* sem Pix nesta conversa (ou sem permissão): nada muda */ }
  }

  // ------------------------------------------------------------ cartão no balão
  // mesma hora que o resto da conversa mostra (a do aparelho)
  const hora = (iso) => (ui()?.hm ? ui().hm(iso) : new Date(iso).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' }));
  const dataHora = (iso) => `${new Date(iso).toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' })} às ${hora(iso)}`;

  function pilula(cob) {
    const el = ui().el;
    const t = cob.situacao === 'pago' ? `Pago às ${hora(cob.pagoEm)}` : cob.situacao === 'vencido' ? 'Vencido' : cob.situacao === 'cancelado' ? 'Cancelado' : 'Aguardando';
    const icone = cob.situacao === 'pago' ? SVG.check : cob.situacao === 'aguardando' ? SVG.ampulheta : cob.situacao === 'vencido' ? SVG.alerta : SVG.x;
    return el('span', { class: `px-pil ${cob.situacao}`, html: icone }, document.createTextNode(t));
  }

  function cartao(cob, conversaId) {
    const el = ui().el;
    const aberto = cob.situacao === 'aguardando' || cob.situacao === 'vencido';
    const cab = el('div', { class: 'px-cab' },
      el('span', { class: 'px-logo', html: logo(23) }),
      el('div', { class: 'px-txt' }, el('small', { text: `Pix do sinal${cob.descricao ? ` · ${cob.descricao}` : ''}` }), el('b', { text: cob.valorTexto })));
    const quando = cob.situacao === 'vencido' && cob.venceEm ? `venceu ${dataHora(cob.venceEm)}` : `enviado ${hora(cob.criadaEm)}`;
    const linha = el('div', { class: 'px-linha' }, pilula(cob), el('span', { class: 'px-quando', text: quando }));
    const partes = [cab, linha];
    const comp = cob.comprovante;
    if (aberto && comp) {
      const caixa = el('div', { class: 'px-comp' + (comp.confere ? '' : ' nao') },
        el('div', { class: 'px-comp-l', html: comp.confere ? SVG.escudo : SVG.alerta },
          el('span', {}, el('b', { text: comp.confere ? 'Comprovante confere' : 'Comprovante não confere' }), document.createTextNode(comp.motivo || ''))));
      if (comp.confere) caixa.append(el('div', { class: 'px-acoes' }, botao('Confirmar pago', SVG.check, 'ok', () => pagar(conversaId, cob))));
      partes.push(caixa);
    }
    if (aberto) {
      const acoes = el('div', { class: 'px-acoes' });
      if (!comp?.confere) acoes.append(botao('Marcar como pago', SVG.check, '', () => pagar(conversaId, cob)));
      acoes.append(botao('Copiar código', SVG.copiar, '', () => copiar(cob.codigo)));
      partes.push(acoes);
      partes.push(el('button', { type: 'button', class: 'px-mais', text: 'Cancelar este Pix', onclick: () => cancelar(conversaId, cob) }));
    } else if (cob.situacao === 'pago' && cob.pagoPor) {
      partes.push(el('span', { class: 'px-quando', text: cob.pagoComo === 'provedor' ? 'Confirmado pelo banco' : cob.pagoComo === 'comprovante' ? `Comprovante conferido · ${cob.pagoPor}` : `Marcado por ${cob.pagoPor}` }));
    }
    return el('div', { class: 'px-cartao' }, ...partes);
  }
  function botao(texto, icone, classe, fn) {
    const b = ui().el('button', { type: 'button', class: `px-bt ${classe}`, html: icone }, document.createTextNode(texto));
    b.addEventListener('click', async (e) => { e.stopPropagation(); if (b.disabled) return; b.disabled = true; try { await fn(); } finally { b.disabled = false; } });
    return b;
  }

  /** Gancho do app.html: cada balão desenhado passa por aqui. */
  function decorar(bal, m) {
    const x = porMensagem.get(m?.id);
    if (!x) return;
    estilo();
    if (x.ordem > 0) { bal.classList.add('px-oculta'); return; }
    aplicarCartao(bal, x.cob, x.conversaId);
  }
  function aplicarCartao(bal, cob, conversaId) {
    bal.classList.add('px-bal');
    bal.classList.remove('px-oculta');
    // tira só o texto da mensagem (fica o nome de quem mandou, a hora e as marcas do menu da mensagem)
    for (const n of [...bal.childNodes]) if (n.nodeType === 3 || n.classList?.contains('px-cartao')) n.remove();
    const meta = bal.querySelector(':scope > .meta');
    const c = cartao(cob, conversaId);
    if (meta) meta.before(c); else bal.append(c);
    const aviso = bal.nextElementSibling?.classList?.contains('px-aviso') ? bal.nextElementSibling : null;
    if (cob.situacao === 'pago') {
      const t = cob.etapaAoPagar ? `Sinal pago · negócio foi para ${cob.etapaAoPagar}` : 'Sinal pago';
      const novo = ui().el('div', { class: 'px-aviso', html: SVG.check }, document.createTextNode(t));
      if (aviso) aviso.replaceWith(novo);
      else if (bal.isConnected) bal.after(novo);
      else queueMicrotask(() => bal.isConnected && !bal.nextElementSibling?.classList?.contains('px-aviso') && bal.after(novo));
    } else aviso?.remove();
  }
  /** Os dados chegaram depois do desenho: aplica nos balões que já estão na tela. */
  function redecorar() {
    const caixa = $('msgs'); if (!caixa) return;
    for (const bal of caixa.querySelectorAll('.bal[data-id]')) {
      const x = porMensagem.get(bal.dataset.id);
      if (!x) continue;
      if (x.ordem > 0) bal.classList.add('px-oculta'); else aplicarCartao(bal, x.cob, x.conversaId);
    }
  }

  async function copiar(texto) {
    try { await navigator.clipboard.writeText(texto); ui().toast('Código Pix copiado.'); }
    catch { ui().toast('Não deu para copiar.'); }
  }
  async function pagar(conversaId, cob) {
    const ok = await window.SintoniaPergunta?.({ titulo: `Marcar ${cob.valorTexto} como pago?`, texto: cob.comprovante?.confere ? 'A IA conferiu o comprovante. Confirme se o dinheiro caiu na conta.' : 'Confirme que o Pix caiu na conta da empresa.', ok: 'Marcar como pago' });
    if (ok === false) return;
    try {
      await ui().api(`/api/conversas/${conversaId}/pix/${cob.id}/pago`, { method: 'POST' });
      ui().toast('Sinal marcado como pago.');
      await conversa(conversaId);
    } catch (x) { ui().toast(x.message || 'Não deu para marcar.'); }
  }
  async function cancelar(conversaId, cob) {
    const ok = await window.SintoniaPergunta?.({ titulo: 'Cancelar este Pix?', texto: 'O cartão fica como "Cancelado". A cliente não é avisada.', ok: 'Cancelar Pix', perigo: true });
    if (ok === false) return;
    try {
      await ui().api(`/api/conversas/${conversaId}/pix/${cob.id}/cancelar`, { method: 'POST' });
      await conversa(conversaId);
    } catch (x) { ui().toast(x.message || 'Não deu para cancelar.'); }
  }

  // ------------------------------------------------------------ "+" (clipe) › Pix
  function ligarMenu() {
    const menu = $('menu-mais');
    if (!menu || menu.querySelector('#m-pix')) return;
    const b = document.createElement('button');
    b.id = 'm-pix'; b.type = 'button'; b.hidden = true;
    b.innerHTML = `<i>${logo(20)}</i>`;
    b.append(document.createTextNode('Pix'));
    b.addEventListener('click', () => { menu.hidden = true; const id = ui()?.estado?.aberta; if (id) abrirFolha(id); });
    const depois = $('m-fotos') || $('m-documento');
    if (depois) depois.after(b); else menu.append(b);
  }
  function pintarMenu(r) {
    const b = $('m-pix'); if (b) b.hidden = !r?.ligado;
  }

  // ------------------------------------------------------------ folha "Cobrar sinal por Pix"
  const reais = (v) => Number(v).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' }).replace(/ /g, ' ');
  const lerValor = (t) => { const n = Number(String(t).replace(/[^\d,.-]/g, '').replace(/\.(?=\d{3}(\D|$))/g, '').replace(',', '.')); return Number.isFinite(n) ? Math.round(n * 100) / 100 : NaN; };

  function folha(titulo, larga) {
    estilo();
    const el = ui().el;
    const d = el('dialog', { class: 'px-folha' + (larga ? ' larga' : ''), 'aria-label': titulo });
    const fechar = () => d.close();
    d.addEventListener('close', () => d.remove());
    d.addEventListener('click', (e) => { if (e.target === d) fechar(); });
    const topo = el('div', { class: 'px-f-topo' }, el('h2', {}, el('i', { html: logo(20) }), el('span', { text: titulo })), el('button', { type: 'button', class: 'px-xx', html: SVG.fechar, 'aria-label': 'Fechar', onclick: fechar }));
    return { d, topo, fechar };
  }

  async function abrirFolha(conversaId) {
    const u = ui(); const el = u.el;
    const c = u.estado.detalhe?.conversa;
    const nome = (c?.nome || '').trim().split(/\s+/)[0] || 'a cliente';
    const { d, topo, fechar } = folha('Cobrar sinal por Pix');
    const corpo = el('div', { class: 'px-f' }, topo, el('p', { class: 'px-info', text: 'Carregando…' }));
    d.append(corpo); document.body.append(d); d.showModal();
    let r = porConversa.get(conversaId);
    try { r = await u.api(`/api/conversas/${conversaId}/pix`); guardar(conversaId, r); } catch (x) { if (!r) { corpo.replaceChildren(topo, el('p', { class: 'px-erro', text: x.message || 'Não deu para abrir.' })); return; } }
    if (!r.pronto) {
      corpo.replaceChildren(topo, el('p', { class: 'px-erro', text: r.falta || 'O Pix do sinal ainda não está pronto.' }),
        u.ehGestor?.(u.estado.eu) ? el('div', { class: 'px-acoes-f' }, el('button', { type: 'button', class: 'px-btf forte', text: 'Configurar o Pix', onclick: () => { fechar(); configurar(); } })) : el('p', { class: 'px-info', text: 'Peça para a gestão cadastrar a chave Pix em Empresa › Pix do sinal.' }));
      return;
    }
    let valor = r.sinalPadrao ?? r.valores[0]?.valor ?? 0;
    const campoValor = el('input', { inputmode: 'decimal', 'aria-label': 'Valor do sinal', value: reais(valor) });
    const chips = el('div', { class: 'px-chips', role: 'group', 'aria-label': 'Valores prontos' });
    const desenharChips = () => chips.replaceChildren(...r.valores.map((v) => {
      const b = el('button', { type: 'button', class: 'px-chip', 'aria-pressed': String(Math.abs(v.valor - valor) < 0.005), title: v.rotulo, text: v.rotulo.replace(/ \(valor do negócio\)$/, '') });
      b.addEventListener('click', () => { valor = v.valor; campoValor.value = reais(valor); desenharChips(); atualizar(); });
      return b;
    }), (() => { const b = el('button', { type: 'button', class: 'px-chip', text: 'Outro' }); b.addEventListener('click', () => { campoValor.value = ''; campoValor.focus(); }); return b; })());
    const ajuda = el('small', { text: '' });
    campoValor.addEventListener('input', () => { valor = lerValor(campoValor.value); desenharChips(); atualizar(); });
    campoValor.addEventListener('blur', () => { if (valor > 0) campoValor.value = reais(valor); });
    const negocio = r.valores.find((v) => /valor do negócio/.test(v.rotulo));
    const descricao = el('input', { class: 'px-in', maxlength: '120', 'aria-label': 'Descrição', placeholder: 'Ex.: Sinal do agendamento de sábado 6/12', value: 'Sinal do agendamento' });
    const erro = el('p', { class: 'px-erro', role: 'alert' });
    const btn = el('button', { type: 'button', class: 'px-btf forte', html: SVG.enviar });
    btn.append(document.createTextNode(`Mandar para ${nome === 'a cliente' ? 'a cliente' : nome}`));
    const atualizar = () => {
      const ok = valor > 0 && valor <= 100000;
      btn.disabled = !ok;
      ajuda.textContent = !ok ? 'Escolha um valor.' : negocio && Math.abs(valor - negocio.valor) >= 0.005 ? `Valor do negócio: ${reais(negocio.valor)}` : 'Valor do sinal';
    };
    btn.addEventListener('click', async () => {
      if (btn.disabled) return;
      btn.disabled = true; erro.textContent = '';
      try {
        await u.api(`/api/conversas/${conversaId}/pix`, { method: 'POST', body: JSON.stringify({ valor, descricao: descricao.value.trim() }) });
        fechar();
        u.toast('Pix enviado. O cartão mostra quando for pago.');
        await conversa(conversaId);
        u.atualizar?.();
      } catch (x) { erro.textContent = x.message || 'Não deu para mandar.'; btn.disabled = false; }
    });
    desenharChips(); atualizar();
    const rec = r.recebedor;
    corpo.replaceChildren(
      topo,
      el('p', { class: 'px-sub', text: `Para ${c?.nome || 'a cliente'}` }),
      el('div', { class: 'px-valor' }, campoValor, ajuda),
      chips,
      el('p', { class: 'px-rot', text: 'Descrição' }), descricao,
      el('div', { class: 'px-para', html: logo(20) }, el('span', {}, el('b', { text: `Vai para ${rec.nome}` }), el('small', { text: `Chave ${rec.tipoChave} ${rec.chave}` }))),
      el('p', { class: 'px-info', text: `${nome === 'a cliente' ? 'A cliente' : nome} recebe uma mensagem com o valor e a chave e, logo depois, outra só com o código Pix Copia e Cola, fácil de copiar${r.mandarQr ? ', e o QR Code' : ''}.` }),
      erro,
      el('div', { class: 'px-acoes-f' }, btn));
    setTimeout(() => campoValor.focus({ preventScroll: true }), 60);
  }

  // ------------------------------------------------------------ Empresa › Pix do sinal
  /** A chave como a pessoa lê (o servidor guarda só os números). */
  function chaveLer(tipo, chave) {
    const d = String(chave || '').replace(/\D/g, '');
    if (tipo === 'cnpj' && d.length === 14) return d.replace(/^(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})$/, '$1.$2.$3/$4-$5');
    if (tipo === 'cpf' && d.length === 11) return d.replace(/^(\d{3})(\d{3})(\d{3})(\d{2})$/, '$1.$2.$3-$4');
    if (tipo === 'telefone') { const t = d.replace(/^55(?=\d{10,11}$)/, ''); if (t.length === 11) return `(${t.slice(0, 2)}) ${t.slice(2, 7)}-${t.slice(7)}`; }
    return chave;
  }
  async function configurar() {
    const u = ui(); const el = u.el;
    const { d, topo, fechar } = folha('Pix do sinal', true);
    const corpo = el('div', { class: 'px-f' }, topo, el('p', { class: 'px-info', text: 'Carregando…' }));
    d.append(corpo); document.body.append(d); d.showModal();
    let r, funis = [];
    try { [r, funis] = await Promise.all([u.api('/api/pix/config'), u.api('/api/funis').then((x) => x.funis || x || []).catch(() => [])]); }
    catch (x) { corpo.replaceChildren(topo, el('p', { class: 'px-erro', text: x.message || 'Não deu para abrir.' })); return; }
    const cfg = JSON.parse(JSON.stringify(r.config));
    const pode = r.podeEditar;
    const mudou = {};
    const marcar = (k) => { mudou[k] = cfg[k]; salvarBt.disabled = !pode; };
    const sw = (campo, titulo, sub, extra) => {
      const b = el('button', { type: 'button', class: 'px-sw', role: 'switch', 'aria-checked': String(!!cfg[campo]), 'aria-label': titulo, ...(pode ? {} : { 'aria-disabled': 'true' }) });
      b.addEventListener('click', () => { if (!pode || b.getAttribute('aria-disabled') === 'true') return; cfg[campo] = !cfg[campo]; b.setAttribute('aria-checked', String(cfg[campo])); marcar(campo); extra?.(); });
      return { linha: el('div', { class: 'px-l' }, el('div', {}, el('b', { text: titulo }), el('small', { text: sub })), b), b };
    };
    const erro = el('p', { class: 'px-erro', role: 'alert' });

    // chaves por unidade
    const listaUn = el('div', { style: 'display:grid;gap:8px' });
    const tipos = r.tipos;
    const desenharUnidades = () => listaUn.replaceChildren(...r.unidades.map((un) => {
      const rec = cfg.recebedores[un.id];
      const nomeTipo = rec ? (tipos.find((t) => t.id === rec.tipoChave)?.nome || rec.tipoChave) : '';
      const resumo = el('small', { class: rec ? '' : 'sem', text: rec ? `${nomeTipo} ${chaveLer(rec.tipoChave, rec.chave)} · ${rec.nome}` : un.id === '_padrao' ? 'Sem chave (cada unidade usa a sua)' : 'Sem chave própria' });
      const caixa = el('div', { class: 'px-un' }, el('div', { class: 'px-un-l' }, el('div', {}, el('b', { text: un.nome }), resumo),
        pode ? el('button', { type: 'button', class: 'px-bt', html: SVG.lapis, onclick: () => editar() }, document.createTextNode(rec ? 'Mudar' : 'Cadastrar')) : null));
      const editar = () => {
        const tipo = el('select', { 'aria-label': 'Tipo da chave' }, ...tipos.map((t) => el('option', { value: t.id, text: t.nome })));
        tipo.value = rec?.tipoChave || 'cnpj';
        const chave = el('input', { class: 'px-in', placeholder: 'Chave Pix', value: rec?.chave || '', maxlength: '120' });
        const nome = el('input', { class: 'px-in', placeholder: 'Nome de quem recebe (como no banco)', value: rec?.nome || '', maxlength: '60' });
        const cidade = el('input', { class: 'px-in', placeholder: 'Cidade', value: rec?.cidade || '', maxlength: '60' });
        const ok = el('button', { type: 'button', class: 'px-bt ok', html: SVG.check }, document.createTextNode('Usar esta chave'));
        ok.addEventListener('click', () => {
          if (!chave.value.trim() || nome.value.trim().length < 2 || cidade.value.trim().length < 2) { erro.textContent = 'Preencha a chave, o nome e a cidade.'; return; }
          erro.textContent = '';
          cfg.recebedores[un.id] = { tipoChave: tipo.value, chave: chave.value.trim(), nome: nome.value.trim(), cidade: cidade.value.trim() };
          mudou.recebedores = { ...(mudou.recebedores || {}), [un.id]: cfg.recebedores[un.id] }; salvarBt.disabled = false;
          desenharUnidades(); previa();
        });
        const tirar = rec ? el('button', { type: 'button', class: 'px-bt', text: 'Tirar chave', onclick: () => { delete cfg.recebedores[un.id]; mudou.recebedores = { ...(mudou.recebedores || {}), [un.id]: null }; salvarBt.disabled = false; desenharUnidades(); } }) : null;
        caixa.replaceChildren(el('b', { text: un.nome }), el('div', { class: 'px-grade' }, tipo, chave, nome, cidade), el('div', { class: 'px-acoes' }, ok, tirar, el('button', { type: 'button', class: 'px-mais', text: 'Voltar', onclick: desenharUnidades })));
        chave.focus();
      };
      return caixa;
    }));
    desenharUnidades();

    // valores
    const valores = el('input', { class: 'px-in', inputmode: 'decimal', value: cfg.valoresSugeridos.map((v) => String(v).replace('.', ',')).join('; '), 'aria-label': 'Valores prontos', ...(pode ? {} : { disabled: '' }) });
    valores.addEventListener('change', () => { cfg.valoresSugeridos = valores.value.split(/[;\s]+/).map(lerValor).filter((v) => v > 0).slice(0, 6); marcar('valoresSugeridos'); });
    const padrao = el('input', { class: 'px-in', inputmode: 'decimal', value: cfg.sinalPadrao ? String(cfg.sinalPadrao).replace('.', ',') : '', placeholder: 'Ex.: 100', 'aria-label': 'Sinal padrão', ...(pode ? {} : { disabled: '' }) });
    padrao.addEventListener('change', () => { const v = lerValor(padrao.value); cfg.sinalPadrao = v > 0 ? v : null; marcar('sinalPadrao'); previa(); });

    // mensagem e prévia
    const msg = el('textarea', { maxlength: '1000', 'aria-label': 'Mensagem para a cliente', ...(pode ? {} : { disabled: '' }) }); msg.value = cfg.mensagem;
    const vars = el('div', { class: 'px-vars' }, ...r.variaveis.map((v) => el('button', { type: 'button', class: 'px-var', text: `{${v}}`, onclick: () => { if (!pode) return; const i = msg.selectionStart ?? msg.value.length; msg.value = msg.value.slice(0, i) + `{${v}}` + msg.value.slice(msg.selectionEnd ?? i); msg.dispatchEvent(new Event('input')); msg.focus(); } })));
    const caixaPrevia = el('div', { class: 'px-previa' });
    let tPrevia;
    const previa = () => {
      clearTimeout(tPrevia);
      tPrevia = setTimeout(async () => {
        const un = Object.keys(cfg.recebedores)[0];
        if (!un) { caixaPrevia.replaceChildren(el('small', { text: 'Cadastre uma chave para ver a prévia.' })); return; }
        try {
          const p = await u.api('/api/pix/previa', { method: 'POST', body: JSON.stringify({ unidade: un, mensagem: msg.value, ...(cfg.sinalPadrao ? { valor: cfg.sinalPadrao } : {}) }) });
          caixaPrevia.replaceChildren(el('small', { text: 'O que a cliente recebe (exemplo)' }), el('div', { class: 'px-wa', text: p.texto.replace(/\*/g, '') }), el('div', { class: 'px-wa cod', text: p.codigo }), cfg.mandarQr ? el('div', { class: 'px-wa', text: '[imagem do QR Code]' }) : '');
        } catch (x) { caixaPrevia.replaceChildren(el('small', { text: x.message || 'Sem prévia.' })); }
      }, 350);
    };
    msg.addEventListener('input', () => { cfg.mensagem = msg.value; marcar('mensagem'); previa(); });
    const padraoMsg = pode ? el('button', { type: 'button', class: 'px-mais', text: 'Voltar ao texto padrão', onclick: () => { msg.value = r.mensagemPadrao; msg.dispatchEvent(new Event('input')); } }) : null;

    // prazo e etapa
    const prazo = el('select', { 'aria-label': 'Prazo para pagar', ...(pode ? {} : { disabled: '' }) }, ...[[0, 'Não vence'], [2, '2 horas'], [6, '6 horas'], [12, '12 horas'], [24, '24 horas'], [48, '2 dias'], [72, '3 dias'], [168, '7 dias']].map(([v, n]) => el('option', { value: String(v), text: n })));
    if (![...prazo.options].some((o) => Number(o.value) === cfg.prazoHoras)) prazo.append(el('option', { value: String(cfg.prazoHoras), text: `${cfg.prazoHoras} horas` }));
    prazo.value = String(cfg.prazoHoras);
    prazo.addEventListener('change', () => { cfg.prazoHoras = Number(prazo.value); marcar('prazoHoras'); });
    const etapa = el('select', { 'aria-label': 'Etapa ao pagar', ...(pode ? {} : { disabled: '' }) }, el('option', { value: '', text: 'Não mudar a etapa' }), el('option', { value: '_unidade', text: 'Agendado da unidade da conversa' }));
    for (const f of Array.isArray(funis) ? funis : []) {
      const g = el('optgroup', { label: f.nome });
      for (const e of f.etapas || []) g.append(el('option', { value: `${f.id}|${e.id}`, text: e.nome }));
      etapa.append(g);
    }
    /* "Agendado da unidade da conversa": "Agendado Norte" para quem é da Norte, "Agendado Sumaré" para a Sumaré */
    const ea = cfg.etapaAoPagar;
    etapa.value = !ea ? '' : ea.tipo === 'agendado_unidade' ? '_unidade' : `${ea.funilId}|${ea.etapaId}`;
    etapa.addEventListener('change', () => {
      const [funilId, etapaId] = etapa.value.split('|');
      cfg.etapaAoPagar = !etapa.value ? null : etapa.value === '_unidade' ? { tipo: 'agendado_unidade' } : { tipo: 'fixa', funilId, etapaId };
      marcar('etapaAoPagar');
    });

    const ligado = sw('ligado', 'Cobrar sinal por Pix nas conversas', 'Aparece "Pix" no "+" da conversa.');
    const qr = sw('mandarQr', 'Mandar também o QR Code', 'Uma imagem com o QR Code depois do código (só no WhatsApp).', previa);
    let sozinho;
    const conf = sw('conferirComprovante', 'A IA confere o comprovante', 'Quando a cliente manda a foto ou o PDF do comprovante, a IA lê o valor e quem recebeu. Se bater, aparece "Confirmar pago".', () => { if (!cfg.conferirComprovante) { cfg.confirmarSozinho = false; sozinho.b.setAttribute('aria-checked', 'false'); marcar('confirmarSozinho'); } sozinho.b.setAttribute('aria-disabled', String(!pode || !cfg.conferirComprovante)); });
    sozinho = sw('confirmarSozinho', 'Confirmar sozinho', 'Comprovante que confere já marca "Pago", sem a equipe tocar. Deixe desligado se quiser conferir no banco antes.');
    if (!cfg.conferirComprovante) sozinho.b.setAttribute('aria-disabled', 'true');
    const ia = sw('iaPodeCobrar', 'A IA pode mandar a cobrança', 'A Serena manda o Pix do sinal quando a cliente confirmar (com os valores acima).');

    const salvarBt = el('button', { type: 'button', class: 'px-btf forte', text: 'Salvar', disabled: '' });
    salvarBt.addEventListener('click', async () => {
      salvarBt.disabled = true; erro.textContent = '';
      try {
        const n = await u.api('/api/pix/config', { method: 'PUT', body: JSON.stringify(mudou) });
        Object.assign(cfg, n.config); for (const k of Object.keys(mudou)) delete mudou[k];
        u.toast('Pix do sinal salvo.'); desenharUnidades();
        const aberta = u.estado.aberta; if (aberta) conversa(aberta);
      } catch (x) { erro.textContent = x.message || 'Não deu para salvar.'; salvarBt.disabled = false; }
    });

    corpo.replaceChildren(...[
      topo,
      el('p', { class: 'px-sub', text: 'Cobre o sinal pelo Pix dentro da conversa. A cliente recebe o texto e o código Pix Copia e Cola; você vê "Aguardando" virar "Pago".' }),
      el('div', { class: 'px-sec' }, ligado.linha),
      el('div', { class: 'px-sec' }, el('h3', { text: 'Chave Pix de cada unidade' }), el('p', { text: 'O dinheiro cai na chave da unidade da conversa. Sem chave própria, vale a da empresa.' }), listaUn),
      el('div', { class: 'px-sec' }, el('h3', { text: 'Valores' }),
        el('div', { class: 'px-grade' }, el('label', { style: 'display:grid;gap:6px;font-size:13px;color:var(--sub)' }, document.createTextNode('Valores prontos (separe com ;)'), valores), el('label', { style: 'display:grid;gap:6px;font-size:13px;color:var(--sub)' }, document.createTextNode('Sinal que já vem escolhido'), padrao)),
        el('p', { text: 'O valor do negócio da conversa (quando houver) aparece junto.' })),
      el('div', { class: 'px-sec' }, el('h3', { text: 'Mensagem para a cliente' }), el('p', { text: 'Vai antes do código. Toque numa variável para colocar no texto.' }), vars, msg, padraoMsg, caixaPrevia, qr.linha),
      el('div', { class: 'px-sec' }, el('h3', { text: 'Pagamento' }),
        el('div', { class: 'px-grade' }, el('label', { style: 'display:grid;gap:6px;font-size:13px;color:var(--sub)' }, document.createTextNode('Vence em'), prazo), el('label', { style: 'display:grid;gap:6px;font-size:13px;color:var(--sub)' }, document.createTextNode('Ao pagar, o negócio vai para'), etapa)),
        conf.linha, sozinho.linha),
      el('div', { class: 'px-sec' }, ia.linha),
      pode ? null : el('p', { class: 'px-info', text: 'Só a gestão muda estas opções.' }),
      erro,
      pode ? el('div', { class: 'px-acoes-f' }, el('button', { type: 'button', class: 'px-btf', text: 'Fechar', onclick: fechar }), salvarBt) : null].filter(Boolean));
    previa();
  }

  function iniciar() { estilo(); ligarMenu(); }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', iniciar); else iniciar();

  /** Prévia na lista de conversas: a última mensagem é o código do Pix (BR Code) → texto curto. */
  const previa = (u) => (/^000201\S*br\.gov\.bcb\.pix/i.test(String(u?.texto || '')) ? 'Código Pix (copia e cola)' : undefined);

  window.SintoniaPix = { conversa, decorar, previa, abrir: abrirFolha };
  window.SintoniaTelas = Object.assign(window.SintoniaTelas || {}, { pix: { configurar } });
})();
