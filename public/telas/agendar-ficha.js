/* agendar-ficha (dono 29/11): a folha "Agendar" da conversa vira uma FICHA (modelo 3) com o cartão "A IA entendeu
 * da conversa" em cima (modelo 5).
 *
 * - Ficha: linhas tocáveis, como os Ajustes do iPhone — Cliente (com "trocar": esta cliente ou OUTRA pessoa, no lugar
 *   do antigo "Agendar para outra pessoa"), Unidade, Serviço, Profissional, Dia e Horário — e o interruptor "Mandar
 *   confirmação no WhatsApp da <nome>". O que falta fica em laranja; o rodapé diz "Falta: serviço e horário" e o
 *   Confirmar só acende com tudo pronto. Tocar numa linha abre a escolha na própria folha (com "‹" para voltar).
 * - Cartão da IA: GET /api/conversas/:id/sugestao-agendamento (regras de texto, sem custo de IA). O que ela pediu já
 *   entra na ficha (as linhas preenchidas assim ganham um ✦) e o cartão explica, com a frase dela e se o horário está
 *   livre. Sem nada entendido, o cartão não aparece.
 * - Carregando e erro de verdade: "Buscando serviços…" enquanto carrega; erro do sistema de agenda (ex.: 429 do Trinks)
 *   com a frase do servidor e "Tentar de novo". "Nenhum serviço" só quando a lista vem vazia.
 * - Unidade sem sistema de agenda (Avec/AppBarber sem chave, "nenhum"): a caixa "Agenda pronta — falta só conectar…".
 * - Ela já tem horário futuro: uma faixa "Já tem horário … · Reagendar" (a folha Reagendar de telas/agenda-topo.js).
 *
 * agendar-trinks (dono 01/12): estilo Trinks juntando os modelos 1, 3 e 5 — faixa laranja no topo com a logo do Trinks
 *   ("Agendar" e "cliente · unidade"), o cartão da IA logo abaixo, a ficha com o selo "no Trinks" (o que falta em
 *   vermelho) e, ao tocar numa linha, o passo a passo do Trinks (Serviço → Profissional → Dia e hora → Confirmar) com
 *   serviços em cartões, profissionais em bolinhas, dias em faixa e horários em pílulas por turno. Rodapé com o resumo
 *   ("Qua 3/12 · 19:00 / Serviço · R$") e o botão. O laranja é só do Trinks: Avec, AppBarber e sem sistema ficam no azul.
 *
 * agendar-fluxo (dono 01/12): "Deixe apenas a agenda" — o dia se escolhe num calendário do mês sempre à vista (‹ ›,
 *   dias passados apagados, hoje e o escolhido destacados; pontinho nos dias que já se sabe que têm horário livre, sem
 *   chamada nova). A profissional vem por ÚLTIMO ("aí mostra se está disponível ou não"): Serviço → Dia e hora →
 *   Profissional → Confirmar. Os horários do dia são de qualquer profissional (união); no passo Profissional só aparecem
 *   as livres naquele dia e horário, mais "Qualquer uma". Ao tocar em Agendar: logo do Trinks animado ("Agendando no
 *   Trinks…") e depois o ✓ "Agendado!" (com "Confirmação enviada no WhatsApp" quando foi), que fecha sozinho.
 *
 * Usa a mesma <dialog id="d-agendar"> (no celular, folha de baixo; no computador, diálogo): o formulário antigo fica
 * escondido e este manda o mesmo POST /api/conversas/:id/agendar (com paraOutra quando é outra pessoa).
 * Texto do servidor entra sempre por textContent.
 */
(() => {
  'use strict';
  const $ = (id) => document.getElementById(id);
  const dlg = $('d-agendar');
  const formVelho = $('f-agendar');
  const selUni = $('ag-unidade');
  if (!dlg || !formVelho || window.SintoniaTelas?.agendarFicha) return;
  const ui = () => window.Sintonia?.ui;

  const MAX = 5;       // itens visíveis nas listas
  const MAX_BOLAS = 7; // profissionais em bolinhas (mais a "Qualquer uma")
  const MIN_BUSCA = 3; // letras para filtrar
  const FECHA_EM = 1500; // ms: o "Agendado!" fecha sozinho

  // ---------------------------------------------------------------- utilidades
  function el(tag, a = {}, ...filhos) {
    const n = document.createElement(tag);
    for (const [k, v] of Object.entries(a)) {
      if (v == null || v === false) continue;
      if (k === 'text') n.textContent = v;
      else if (k === 'html') n.innerHTML = v; // só ícones fixos deste arquivo
      else if (k === 'class') n.className = v;
      else if (k.startsWith('on')) n.addEventListener(k.slice(2), v);
      else n.setAttribute(k, v === true ? '' : v);
    }
    for (const f of filhos.flat()) if (f != null && f !== false) n.append(f);
    return n;
  }
  const semAcento = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();
  const svg = (d) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
  const IC = {
    cliente: svg('<circle cx="12" cy="8.5" r="3.6"/><path d="M5 20c.8-3.6 3.6-5.6 7-5.6s6.2 2 7 5.6"/>'),
    unidade: svg('<path d="M12 21s-6.5-5.6-6.5-11A6.5 6.5 0 0 1 18.5 10c0 5.4-6.5 11-6.5 11Z"/><circle cx="12" cy="10" r="2.3"/>'),
    servico: svg('<circle cx="6.5" cy="7" r="2.6"/><circle cx="6.5" cy="17" r="2.6"/><path d="M8.6 8.6 19 17M8.6 15.4 19 7"/>'),
    prof: svg('<circle cx="12" cy="7.5" r="3.3"/><path d="M6 20.5v-1.8A4.7 4.7 0 0 1 10.7 14h2.6a4.7 4.7 0 0 1 4.7 4.7v1.8"/><path d="m10.4 14 1.6 3 1.6-3"/>'),
    dia: svg('<rect x="3.5" y="5" width="17" height="15.5" rx="2.5"/><path d="M3.5 10h17M8 3v4M16 3v4"/>'),
    hora: svg('<circle cx="12" cy="12" r="8.5"/><path d="M12 7.5V12l3 2"/>'),
    zap: svg('<path d="M4.5 19.5 5.6 16A8 8 0 1 1 8.4 18.6Z"/><path d="M9.5 9.5c.3 2.3 2.3 4.4 5 5l1-1.2-1.8-1-.8.8c-1-.4-1.8-1.2-2.2-2.2l.8-.8-1-1.8Z"/>'),
    seta: svg('<path d="m9.5 6 6 6-6 6"/>'),
    voltar: svg('<path d="m14.5 6-6 6 6 6"/>'),
    lupa: svg('<circle cx="11" cy="11" r="6.5"/><path d="m20 20-4.2-4.2"/>'),
    x: svg('<path d="M6 6l12 12M18 6 6 18"/>'),
    trocar: svg('<path d="M4 9h13l-3.5-3.5M20 15H7l3.5 3.5"/>'),
    ok: svg('<path d="m5 12.5 4.5 4.5L19 7.5"/>'),
    grupo: svg('<circle cx="9" cy="8.5" r="3.2"/><path d="M3.5 19.5c.6-3.2 2.8-5 5.5-5s4.9 1.8 5.5 5"/><circle cx="16.8" cy="9.3" r="2.5"/><path d="M16.6 14.3c2.2.2 3.6 1.8 4 4.4"/>'),
  };
  const DSEM = ['dom', 'seg', 'ter', 'qua', 'qui', 'sex', 'sáb'];
  const iso = (d) => new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
  const meioDia = (v) => new Date(v + 'T12:00:00');
  /* agendar-servicos (dono 01/12): "hoje" no fuso da Bahia, o mesmo do servidor (um aparelho em outro fuso não apaga
     nem libera um dia a mais no calendário). */
  const FUSO = 'America/Bahia';
  const diaNoFuso = (ms) => { try { return new Intl.DateTimeFormat('en-CA', { timeZone: FUSO, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(ms)); } catch { return iso(new Date(ms)); } };
  const hoje = () => diaNoFuso(Date.now());
  const maisDias = (v, n) => { const d = meioDia(v); d.setDate(d.getDate() + n); return iso(d); };
  /** "9:00", "09:00:00", "9h", "2026-12-03T09:00:00" → "09:00". Sem jeito de ler: devolve como veio (nunca some). */
  function hhmm(h) {
    const t = String(h ?? '').trim();
    const m = /(?:^|T|\s)(\d{1,2})(?::|h)(\d{2})?/i.exec(t);
    if (!m) return t;
    const hh = Number(m[1]), mm = Number(m[2] || 0);
    return hh > 23 || mm > 59 ? t : `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`;
  }
  const maiuscula = (s) => s.charAt(0).toUpperCase() + s.slice(1);
  const diaLongo = (v) => maiuscula(meioDia(v).toLocaleDateString('pt-BR', { weekday: 'long', day: 'numeric', month: 'long' }));
  function diaCurto(v) {
    const d = meioDia(v);
    if (v === hoje()) return 'hoje';
    if (v === maisDias(hoje(), 1)) return 'amanhã';
    return `${DSEM[d.getDay()]}, ${String(d.getDate()).padStart(2, '0')}/${String(d.getMonth() + 1).padStart(2, '0')}`;
  }
  const duracao = (m) => { m = Number(m) || 0; if (!m) return ''; if (m < 60) return `${m} min`; const h = Math.floor(m / 60), r = m % 60; return r ? `${h}h${String(r).padStart(2, '0')}` : `${h}h`; };
  const reais = (v) => (v == null || Number.isNaN(Number(v)) ? '' : `R$ ${Number(v).toFixed(2).replace('.', ',')}`);
  const ddmm = (v) => v.slice(8, 10) + '/' + v.slice(5, 7);
  const horaCurta = (h) => (h.endsWith(':00') ? `${Number(h.slice(0, 2))}h` : `${Number(h.slice(0, 2))}h${h.slice(3)}`);
  const primeiroNome = (s) => String(s || '').trim().split(/\s+/)[0] || '';

  // ---------------------------------------------------------------- estilo
  document.head.append(el('style', { id: 'agf-estilo', text: `
  #d-agendar { width: min(500px, calc(100vw - 24px)); }
  #d-agendar #f-agendar { display: none !important; }
  /* agendar-trinks (dono 01/12): junta os modelos 1 (faixa laranja), 3 (passo a passo) e 5 (ficha) do estilo Trinks.
     O laranja é só do Trinks; Avec, AppBarber e unidade sem sistema ficam no azul da Sintonia. */
  #d-agendar { --agf-g1: #106ebe; --agf-g2: #3aa0ff; --agf-forte: #106ebe; --agf-cor: #106ebe; }
  html[data-tema="escuro"] #d-agendar { --agf-cor: var(--marca-menta, #0ffcbe); }
  #d-agendar[data-marca="trinks"] { --agf-g1: #ec5702; --agf-g2: #ff7a2f; --agf-forte: #ec5702; --agf-cor: #ec5702; }
  html[data-tema="escuro"] #d-agendar[data-marca="trinks"] { --agf-cor: #ff8a3d; }
  /* dono 01/12: o aviso "falta conectar o Trinks" bem menor: uma linha só, com o botão pequeno ao lado */
  #d-agendar .ag-pendente { display: flex; align-items: center; gap: 8px; margin: 0; padding: 7px 8px 7px 12px; border-radius: 12px; font-size: 12.5px; line-height: 1.3; background: color-mix(in srgb, var(--agf-cor) 9%, transparent); border-color: color-mix(in srgb, var(--agf-cor) 28%, transparent); }
  #d-agendar .ag-pendente[hidden] { display: none; }
  #d-agendar .ag-pendente ul, #d-agendar .ag-pendente p { display: none; }
  #d-agendar .ag-pendente b { flex: 1; min-width: 0; font-weight: 600; }
  #d-agendar .ag-pendente .botao { flex: none; display: inline-flex; align-items: center; justify-content: center; min-height: 30px; height: 30px; padding: 0 12px; font-size: 12.5px; line-height: 1; border-radius: 999px; background: var(--agf-forte); border-color: transparent; color: #fff; }
  #d-agendar .agf { --agf-pad: 20px; padding: 0 var(--agf-pad); display: grid; gap: 14px; min-width: 0; --agf-falta: #c8283a; --agf-falta-fundo: #fdecee; --agf-ok: #0b7a5e; --agf-cinza: #e9edf3; --agf-fundo: var(--fundo); }
  html[data-tema="escuro"] #d-agendar .agf { --agf-falta: #ff6b7a; --agf-falta-fundo: color-mix(in srgb, #ff6b7a 15%, transparent); --agf-ok: #34d399; --agf-cinza: rgba(255,255,255,.09); --agf-fundo: #0a2440; }
  .agf h2[tabindex] { outline: none; }
  #d-agendar.fz-folha-pega::before { margin: 6px auto -11px; top: 6px; background: rgba(255,255,255,.6); }
  /* modelo 1: faixa no topo */
  .agf-cab { display: flex; align-items: center; gap: 12px; margin: 0 calc(-1 * var(--agf-pad)); padding: 16px 10px 16px var(--agf-pad); min-height: 76px; box-sizing: border-box; background: linear-gradient(120deg, var(--agf-g1), var(--agf-g2)); color: #fff; }
  .agf-cab-logo { flex: none; width: 42px; height: 42px; border-radius: 12px; background: #fff; display: grid; place-items: center; box-shadow: 0 2px 8px rgba(0,0,0,.12); color: var(--agf-forte); }
  .agf-cab-logo svg { width: 30px; height: 30px; }
  .agf-cab-logo .agf-cab-ic svg { width: 24px; height: 24px; }
  .agf-cab-txt { flex: 1; min-width: 0; display: grid; gap: 1px; }
  .agf-cab h2 { margin: 0; font-size: 21px; font-weight: 700; color: #fff; line-height: 1.2; overflow-wrap: anywhere; }
  .agf-cab-sub { font-size: 13px; color: rgba(255,255,255,.9); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .agf-cab-bt { all: unset; box-sizing: border-box; cursor: pointer; flex: none; width: 44px; height: 44px; border-radius: 12px; display: grid; place-items: center; color: #fff; }
  .agf-cab-bt svg { width: 22px; height: 22px; }
  .agf-cab-bt:hover { background: rgba(255,255,255,.14); }
  .agf-cab-bt:focus-visible { outline: 2px solid #fff; outline-offset: -2px; }
  .agf-cab-bt.agf-cab-voltar { margin-left: -12px; margin-right: -6px; }
  .agf-cab-bt.agf-cab-voltar svg { width: 26px; height: 26px; }
  /* modelo 3: barrinha de progresso */
  .agf-passos { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 6px; margin-top: -2px; }
  .agf-passo { all: unset; box-sizing: border-box; cursor: pointer; display: grid; gap: 6px; padding: 4px 0 2px; font-size: 11.5px; color: var(--sub); text-align: center; }
  .agf-passo::before { content: ""; height: 4px; border-radius: 9px; background: var(--agf-cinza); }
  .agf-passo.agf-feito::before, .agf-passo[aria-current="step"]::before { background: var(--agf-forte); }
  .agf-passo[aria-current="step"] { color: var(--agf-cor); font-weight: 700; }
  .agf-passo:focus-visible { outline: 2px solid var(--agf-cor); outline-offset: 2px; border-radius: 6px; }
  .agf-sec { display: flex; align-items: center; justify-content: space-between; gap: 8px; margin-bottom: -6px; font-size: 12px; font-weight: 700; letter-spacing: .04em; text-transform: uppercase; color: var(--sub); }
  /* modelo 5: selo "no Trinks" */
  .agf-selo { display: inline-flex; align-items: center; gap: 5px; padding: 3px 10px 3px 5px; border-radius: 999px; font-size: 12px; font-weight: 700; letter-spacing: 0; text-transform: none; color: var(--agf-cor); background: color-mix(in srgb, var(--agf-cor) 11%, transparent); }
  .agf-selo svg { width: 18px; height: 18px; }
  /* ficha */
  .agf-ficha { border: 1px solid var(--linha); border-radius: 18px; overflow: hidden; background: var(--entrada); }
  .agf-linha { all: unset; box-sizing: border-box; cursor: pointer; width: 100%; display: flex; align-items: center; gap: 12px; min-height: 56px; padding: 8px 12px 8px 14px; color: var(--texto); }
  .agf-linha + .agf-linha { border-top: 1px solid var(--linha); }
  .agf-linha:focus-visible { background: color-mix(in srgb, var(--agf-cor) 7%, transparent); }
  @media (hover: hover) { .agf-linha:hover { background: color-mix(in srgb, var(--agf-cor) 7%, transparent); } }
  .agf-linha:focus-visible { outline: 2px solid var(--agf-cor); outline-offset: -2px; }
  .agf-linha[aria-disabled="true"] { cursor: default; opacity: .55; }
  .agf-linha[aria-disabled="true"]:hover { background: none; }
  .agf-ic { flex: none; width: 32px; height: 32px; border-radius: 10px; display: grid; place-items: center; color: var(--agf-cor); background: color-mix(in srgb, var(--agf-cor) 12%, transparent); }
  .agf-ic svg { width: 18px; height: 18px; }
  .agf-txt { flex: 1; min-width: 0; display: grid; gap: 1px; }
  .agf-k { font-size: 12px; color: var(--sub); display: flex; align-items: center; gap: 5px; }
  .agf-ia { color: var(--agf-ok); font-weight: 700; font-size: 11px; white-space: nowrap; }
  .agf-v { font-size: 15px; font-weight: 600; overflow-wrap: anywhere; line-height: 1.3; }
  .agf-d { font-size: 12.5px; color: var(--sub); overflow-wrap: anywhere; }
  .agf-s { flex: none; display: inline-flex; align-items: center; gap: 2px; color: var(--sub); font-size: 13.5px; }
  .agf-s svg { width: 18px; height: 18px; }
  .agf-s b { font-weight: 600; color: var(--agf-cor); }
  /* o que falta: vermelho (não o laranja do Trinks) */
  .agf-linha.agf-falta .agf-v { color: var(--agf-falta); }
  .agf-linha.agf-falta .agf-ic { color: var(--agf-falta); background: var(--agf-falta-fundo); }
  .agf-linha.agf-falta .agf-k::after { content: "falta"; margin-left: 2px; padding: 0 6px; border-radius: 999px; font-size: 10.5px; font-weight: 700; line-height: 16px; color: var(--agf-falta); background: var(--agf-falta-fundo); }
  .agf-linha.agf-espera .agf-v { color: var(--sub); font-weight: 500; }
  /* interruptor */
  .agf-chave { flex: none; width: 48px; height: 30px; border-radius: 999px; background: var(--linha); position: relative; }
  .agf-chave::after { content: ""; position: absolute; top: 3px; left: 3px; width: 24px; height: 24px; border-radius: 50%; background: #fff; box-shadow: 0 1px 3px rgba(0,0,0,.3); transition: transform .15s ease; }
  .agf-linha[aria-checked="true"] .agf-chave { background: linear-gradient(135deg, var(--agf-g1), var(--agf-g2)); }
  .agf-linha[aria-checked="true"] .agf-chave::after { transform: translateX(18px); }
  .agf-erro { color: #dc2626; font-size: 13.5px; text-align: center; }
  html[data-tema="escuro"] .agf-erro { color: #f87171; }
  /* rodapé: resumo + botão (modelo 1) */
  .agf .rodape { position: sticky; bottom: 0; z-index: 2; display: flex; align-items: center; gap: 12px; margin: 0 calc(-1 * var(--agf-pad)); padding: 12px var(--agf-pad) 18px; border-top: 1px solid var(--linha); background: var(--fundo); }
  html[data-tema="escuro"] .agf .rodape { background: #0a2440; }
  .agf-resumo { flex: 1; min-width: 0; display: grid; gap: 1px; font-size: 12.5px; color: var(--sub); line-height: 1.35; }
  .agf-resumo b { font-size: 14.5px; font-weight: 700; color: var(--texto); }
  .agf-resumo b, .agf-resumo span { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .agf-resumo.agf-resumo-falta b { color: var(--agf-falta); white-space: normal; }
  .agf .rodape .botao { flex: none; min-height: 48px; box-sizing: border-box; display: inline-grid; place-items: center; padding: 0 26px; border-radius: 999px; white-space: nowrap; font-weight: 700; font-size: 15.5px; }
  .agf .rodape .botao.leve, .agf .rodape .botao:only-child { flex: 1; }
  .agf > :last-child:not(.rodape) { margin-bottom: 20px; }
  .agf .rodape .agf-ok { background: linear-gradient(120deg, var(--agf-g1), var(--agf-g2)); border-color: transparent; color: #fff !important; }
  .agf .rodape .agf-ok:disabled { opacity: .45; cursor: default; }
  /* cartão da IA (fica logo abaixo da faixa) */
  .agf-ia-cartao { display: grid; gap: 7px; padding: 13px 14px; border-radius: 18px; background: linear-gradient(135deg, #eef6ff, #e9fff8); border: 1px solid #bfe1ff; }
  html[data-tema="escuro"] .agf-ia-cartao { background: linear-gradient(135deg, color-mix(in srgb, #106ebe 22%, transparent), color-mix(in srgb, #0ffcbe 10%, transparent)); border-color: color-mix(in srgb, #3aa0ff 40%, transparent); }
  .agf-ia-t { display: flex; align-items: center; gap: 8px; }
  .agf-ia-foto { width: 26px; height: 26px; border-radius: 50%; object-fit: cover; flex: none; box-shadow: 0 0 0 2px var(--painel, #fff), 0 0 0 3.5px #0fd8a6; }
  .agf-ia-t { display: flex; align-items: center; gap: 6px; font-size: 13px; font-weight: 700; color: var(--agf-ok); }
  .agf-cita { margin: 0; font-size: 13px; color: var(--sub); border-left: 3px solid #0ffcbe; padding-left: 9px; font-style: italic; overflow-wrap: anywhere; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; }
  .agf-dados { display: flex; flex-wrap: wrap; align-items: baseline; gap: 2px 7px; font-size: 14.5px; line-height: 1.35; }
  .agf-dados b { font-weight: 600; overflow-wrap: anywhere; }
  .agf-dados .agf-pt { color: var(--sub); }
  .agf-livre { color: var(--agf-ok); }
  .agf-ocupado { color: var(--agf-falta); }
  .agf-dados i { font-style: normal; font-weight: 500; color: var(--sub); }
  .agf-ia-nota { font-size: 12.5px; color: var(--sub); }
  .agf-ia-nota.agf-ocupado { color: var(--agf-falta); font-weight: 600; }
  /* faixas */
  .agf-ja { display: flex; align-items: center; gap: 10px; padding: 10px 12px; border-radius: 14px; border: 1px solid var(--linha); background: var(--entrada); font-size: 13.5px; }
  .agf-ja .agf-txt b { font-weight: 600; font-size: 14px; }
  .agf-ja .agf-txt span { color: var(--sub); font-size: 12.5px; }
  .agf-mini { all: unset; box-sizing: border-box; cursor: pointer; flex: none; min-height: 40px; padding: 0 14px; border-radius: 999px; font-size: 13.5px; font-weight: 700; color: var(--agf-cor); background: color-mix(in srgb, var(--agf-cor) 11%, transparent); display: inline-grid; place-items: center; }
  /* limite do sistema de agenda: âmbar (aviso), diferente do laranja do Trinks e do vermelho do que falta */
  .agf-aviso { display: grid; gap: 2px; padding: 10px 12px; border-radius: 14px; font-size: 13px; color: var(--sub); background: #fff8e6; border: 1px solid #f5d27a; }
  .agf-aviso b { color: #8a5a00; font-size: 13.5px; font-weight: 600; }
  html[data-tema="escuro"] .agf-aviso { background: color-mix(in srgb, #fbbf24 12%, transparent); border-color: color-mix(in srgb, #fbbf24 38%, transparent); }
  html[data-tema="escuro"] .agf-aviso b { color: #fcd34d; }
  .agf-guardada { font-size: 12px; }
  /* páginas de escolha */
  .agf-busca { display: flex; align-items: center; gap: 8px; min-width: 0; min-height: 46px; box-sizing: border-box; padding: 0 6px 0 12px; border-radius: 12px; border: 1px solid var(--linha); background: var(--entrada); color: var(--sub); }
  .agf-busca:focus-within { border-color: var(--agf-cor); }
  .agf-busca svg { width: 18px; height: 18px; flex: none; }
  #d-agendar .agf-busca input { all: unset; flex: 1; width: 0; min-width: 0; min-height: 42px; font-size: 15px; color: var(--texto); }
  .agf-busca input::-webkit-search-cancel-button { display: none; }
  .agf-lista { display: grid; border: 1px solid var(--linha); border-radius: 14px; overflow: hidden; background: var(--entrada); }
  .agf-opcao { all: unset; box-sizing: border-box; cursor: pointer; display: flex; align-items: center; gap: 10px; min-height: 50px; padding: 6px 14px; color: var(--texto); font-size: 15px; }
  .agf-opcao + .agf-opcao { border-top: 1px solid var(--linha); }
  .agf-opcao span { flex: 1; min-width: 0; overflow-wrap: anywhere; }
  .agf-opcao small { flex: none; color: var(--sub); font-size: 12.5px; text-align: right; }
  .agf mark { background: color-mix(in srgb, var(--agf-cor) 25%, transparent); color: inherit; border-radius: 3px; }
  .agf-opcao[aria-selected="true"] { font-weight: 600; background: color-mix(in srgb, var(--agf-cor) 10%, transparent); }
  .agf-opcao[aria-selected="true"]::after { content: "✓"; color: var(--agf-cor); font-weight: 700; }
  .agf-opcao:hover, .agf-opcao:focus-visible { background: color-mix(in srgb, var(--agf-cor) 7%, transparent); }
  /* serviços em cartões com preço e duração (modelo 3) */
  .agf-cartoes { display: grid; gap: 8px; }
  .agf-cartao { all: unset; box-sizing: border-box; cursor: pointer; display: flex; align-items: center; gap: 10px; min-height: 60px; padding: 10px 14px; border-radius: 14px; border: 1px solid var(--linha); background: var(--entrada); color: var(--texto); }
  .agf-cartao-txt { flex: 1; min-width: 0; display: grid; gap: 2px; }
  .agf-cartao-txt b { font-size: 15px; font-weight: 600; overflow-wrap: anywhere; line-height: 1.3; }
  .agf-cartao-txt small { font-size: 12.5px; color: var(--sub); display: flex; flex-wrap: wrap; gap: 0 6px; }
  .agf-preco { flex: none; font-size: 15px; font-weight: 700; font-variant-numeric: tabular-nums; }
  .agf-cartao[aria-selected="true"], .agf-cartao.agf-escolhido { border: 2px solid var(--agf-forte); padding: 9px 13px; background: color-mix(in srgb, var(--agf-forte) 7%, var(--entrada)); }
  html[data-tema="escuro"] .agf-cartao[aria-selected="true"], html[data-tema="escuro"] .agf-cartao.agf-escolhido { border-color: var(--agf-cor); background: color-mix(in srgb, var(--agf-cor) 12%, transparent); }
  .agf-cartao:focus-visible { outline: 2px solid var(--agf-cor); outline-offset: 2px; }
  /* profissionais em bolinhas */
  .agf-bolas { display: grid; grid-template-columns: repeat(auto-fill, minmax(76px, 1fr)); gap: 12px 6px; }
  .agf-bola { all: unset; box-sizing: border-box; cursor: pointer; display: grid; justify-items: center; gap: 6px; padding: 6px 2px; border-radius: 14px; font-size: 12.5px; color: var(--sub); text-align: center; min-width: 0; }
  .agf-bola > i { width: 52px; height: 52px; border-radius: 50%; display: grid; place-items: center; font-style: normal; font-weight: 700; font-size: 16px; color: var(--sub); background: var(--agf-cinza); }
  .agf-bola > i svg { width: 24px; height: 24px; }
  .agf-bola > span { max-width: 100%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .agf-bola[aria-selected="true"] { color: var(--agf-cor); font-weight: 700; }
  .agf-bola[aria-selected="true"] > i { color: var(--agf-cor); background: color-mix(in srgb, var(--agf-cor) 15%, transparent); box-shadow: 0 0 0 2.5px var(--agf-fundo), 0 0 0 4.5px var(--agf-cor); }
  .agf-bola:focus-visible { outline: 2px solid var(--agf-cor); outline-offset: 1px; }
  @media (hover: hover) { .agf-bola:hover > i { box-shadow: 0 0 0 2px var(--agf-cor); } .agf-bola[aria-selected="true"]:hover > i { box-shadow: 0 0 0 2.5px var(--agf-fundo), 0 0 0 4.5px var(--agf-cor); } }
  .agf-nota { font-size: 13px; color: var(--sub); line-height: 1.4; }
  .agf-estado { display: grid; gap: 10px; justify-items: start; padding: 14px; border-radius: 14px; border: 1px dashed var(--linha); font-size: 14px; color: var(--sub); }
  .agf-estado.agf-mal { border-style: solid; border-color: color-mix(in srgb, var(--agf-falta) 45%, transparent); background: var(--agf-falta-fundo); color: var(--texto); }
  .agf-ia-passo { display: flex; flex-wrap: wrap; align-items: center; gap: 2px 4px; margin-bottom: -4px; font-size: 13px; }
  .agf-ia-passo .agf-mini { min-height: 32px; margin-left: 6px; }
  .agf-ia-ja { color: var(--texto); }
  .agf-hora[aria-pressed="true"] { background: var(--agf-forte); border-color: var(--agf-forte); color: #fff; }
  html[data-tema="escuro"] #d-agendar .agf input[type=date] { color-scheme: dark; }
  .agf-turno { font-size: 12px; font-weight: 700; color: var(--sub); text-transform: uppercase; letter-spacing: .04em; margin: 2px 0 -6px; }
  .agf-grade { display: grid; grid-template-columns: repeat(auto-fill, minmax(84px, 1fr)); gap: 8px; }
  .agf-hora { all: unset; box-sizing: border-box; cursor: pointer; display: grid; place-items: center; min-height: 44px; padding: 0 8px; border-radius: 999px; border: 1.5px solid var(--linha); background: var(--entrada); color: var(--texto); font-size: 15px; font-weight: 600; font-variant-numeric: tabular-nums; position: relative; }
  .agf-hora.agf-pedida:not([aria-pressed="true"]) { border-color: var(--agf-ok); }
  .agf-hora .agf-ia { position: absolute; top: -8px; right: 6px; padding: 0 5px; border-radius: 999px; background: var(--agf-fundo); line-height: 15px; font-size: 10px; }
  .agf-quem { display: grid; gap: 10px; }
  .agf-quem .agf-opcao { min-height: 60px; }
  .agf-quem .agf-opcao span { display: grid; gap: 1px; }
  .agf-quem .agf-opcao b { font-weight: 600; }
  .agf-quem .agf-opcao small { text-align: left; }
  .agf-campos { display: grid; gap: 10px; grid-template-columns: 1fr 1fr; }
  .agf-campos label { min-width: 0; font-size: 13px; font-weight: 600; }
  .agf-campos label.agf-largo { grid-column: 1 / -1; }
  .agf-campos input { width: 100%; min-width: 0; box-sizing: border-box; font-weight: 400; }
  .agf-hora:focus-visible, .agf-opcao:focus-visible, .agf-mini:focus-visible { outline: 2px solid var(--agf-cor); outline-offset: 1px; }
  @media (hover: hover) { .agf-hora:hover, .agf-cartao:hover { border-color: var(--agf-cor); } }
  @media (max-width: 760px) {
    #d-agendar { width: 100vw; }
    #d-agendar .agf { --agf-pad: 16px; gap: 12px; }
    #d-agendar .agf .rodape { margin: 0 -16px; padding: 12px 16px calc(12px + env(safe-area-inset-bottom)); background: var(--fundo); }
    html[data-tema="escuro"] #d-agendar .agf .rodape { background: #0a2440; }
    #d-agendar .agf .rodape .botao { flex: none; }
    #d-agendar .agf .rodape .botao.leve, #d-agendar .agf .rodape .botao:only-child { flex: 1; }
    #d-agendar .agf-busca input, #d-agendar .agf input { font-size: 16px; } /* 16 px: o iPhone não dá zoom no campo */
    .agf-grade { grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 7px; }
    .agf-hora { font-size: 14.5px; padding: 0 4px; }
    .agf-bolas { grid-template-columns: repeat(4, minmax(0, 1fr)); }
    .agf-campos { grid-template-columns: 1fr; }
    .agf-linha { min-height: 54px; }
    .agf-cab { min-height: 70px; padding-top: 14px; padding-bottom: 14px; }
  }
  /* agendar-cliente (dono 01/12): "Para quem é?" busca sozinha a cliente (telefone e nome) e mostra se é ela */
  .agf-achado { display: grid; gap: 10px; padding: 12px; border-radius: 16px; border: 1px solid var(--linha); background: var(--entrada); }
  .agf-achado-t { display: flex; align-items: center; gap: 8px; font-size: 14px; font-weight: 700; line-height: 1.3; }
  .agf-achado-t svg { width: 20px; height: 20px; flex: none; }
  .agf-achado-s { font-size: 12.5px; color: var(--sub); line-height: 1.4; margin-top: -6px; }
  .agf-achado.agf-ok-cli { border-color: color-mix(in srgb, var(--agf-ok) 45%, transparent); background: color-mix(in srgb, var(--agf-ok) 7%, var(--entrada)); }
  .agf-achado.agf-ok-cli .agf-achado-t { color: var(--agf-ok); }
  .agf-achado.agf-varias .agf-achado-t { color: var(--agf-cor); }
  .agf-achado.agf-nova-cli { border-color: color-mix(in srgb, #106ebe 40%, transparent); background: color-mix(in srgb, #106ebe 6%, var(--entrada)); }
  .agf-achado.agf-nova-cli .agf-achado-t { color: #106ebe; }
  html[data-tema="escuro"] .agf-achado.agf-nova-cli .agf-achado-t { color: #6cb8ff; }
  .agf-achado.agf-aviso-cli { background: #fff8e6; border-color: #f5d27a; }
  .agf-achado.agf-aviso-cli .agf-achado-t { color: #8a5a00; }
  html[data-tema="escuro"] .agf-achado.agf-aviso-cli { background: color-mix(in srgb, #fbbf24 12%, transparent); border-color: color-mix(in srgb, #fbbf24 38%, transparent); }
  html[data-tema="escuro"] .agf-achado.agf-aviso-cli .agf-achado-t { color: #fcd34d; }
  .agf-achado.agf-buscando { border-style: dashed; color: var(--sub); }
  .agf-achado.agf-buscando .agf-achado-t { color: var(--sub); font-weight: 600; }
  .agf-cands { display: grid; gap: 8px; }
  .agf-cand { display: flex; align-items: center; gap: 10px; padding: 10px; border-radius: 14px; border: 1px solid var(--linha); background: var(--fundo); min-width: 0; }
  html[data-tema="escuro"] .agf-cand { background: #0a2440; }
  .agf-cand.agf-cand-sel { border: 2px solid var(--agf-ok); padding: 9px; }
  .agf-cand > i { flex: none; width: 40px; height: 40px; border-radius: 50%; display: grid; place-items: center; font-style: normal; font-weight: 700; font-size: 14px; color: var(--agf-cor); background: color-mix(in srgb, var(--agf-cor) 13%, transparent); }
  .agf-cand-txt { flex: 1; min-width: 0; display: grid; gap: 2px; }
  .agf-cand-txt b { font-size: 15px; font-weight: 600; overflow-wrap: anywhere; line-height: 1.3; }
  .agf-cand-txt small { font-size: 12.5px; color: var(--sub); overflow-wrap: anywhere; }
  .agf-chips { display: flex; flex-wrap: wrap; gap: 4px; margin-top: 2px; }
  .agf-chip { padding: 1px 8px; border-radius: 999px; font-size: 11px; font-weight: 700; line-height: 18px; color: var(--sub); background: var(--agf-cinza); }
  .agf-chip.agf-chip-forte { color: var(--agf-ok); background: color-mix(in srgb, var(--agf-ok) 14%, transparent); }
  .agf-eela { all: unset; box-sizing: border-box; cursor: pointer; flex: none; min-height: 40px; padding: 0 14px; border-radius: 999px; font-size: 13.5px; font-weight: 700; color: var(--agf-cor); border: 1.5px solid color-mix(in srgb, var(--agf-cor) 45%, transparent); display: inline-flex; align-items: center; gap: 4px; white-space: nowrap; }
  .agf-eela[aria-pressed="true"] { color: #fff; background: var(--agf-ok); border-color: var(--agf-ok); }
  .agf-eela svg { width: 16px; height: 16px; }
  .agf-eela:focus-visible, .agf-link:focus-visible { outline: 2px solid var(--agf-cor); outline-offset: 2px; }
  /* dono 01/12: "Não é nenhuma — cadastrar" ficava escondido: vira botão */
  /* agendar-fluxo (dono 01/12: "Deixe apenas a agenda"): o calendário do mês é o único jeito de escolher o dia */
  .agf-cal { padding: 10px 10px 12px; border-radius: 18px; border: 1px solid var(--linha); background: var(--entrada); }
  .agf-cal-topo { display: flex; align-items: center; justify-content: space-between; gap: 6px; margin-bottom: 4px; }
  .agf-cal-topo b { font-size: 15.5px; font-weight: 700; }
  .agf-cal-nav { all: unset; box-sizing: border-box; cursor: pointer; width: 44px; height: 44px; display: grid; place-items: center; border-radius: 50%; color: var(--agf-cor); }
  .agf-cal-nav svg { width: 22px; height: 22px; }
  .agf-cal-nav[disabled] { opacity: .3; cursor: default; }
  @media (hover: hover) { .agf-cal-nav:not([disabled]):hover { background: color-mix(in srgb, var(--agf-cor) 10%, transparent); } }
  .agf-cal-grade { display: grid; grid-template-columns: repeat(7, minmax(0, 1fr)); gap: 2px; text-align: center; }
  .agf-cal-grade small { font-size: 11.5px; font-weight: 700; color: var(--sub); padding: 2px 0 4px; }
  .agf-cal-dia { all: unset; box-sizing: border-box; cursor: pointer; position: relative; height: 44px; display: grid; place-items: center; border-radius: 12px; font-size: 15px; font-weight: 600; font-variant-numeric: tabular-nums; color: var(--texto); -webkit-tap-highlight-color: transparent; touch-action: manipulation; }
  @media (hover: hover) { .agf-cal-dia:not([disabled]):not(.sel):hover { background: color-mix(in srgb, var(--agf-cor) 10%, transparent); } }
  .agf-cal-dia.hoje { color: var(--agf-cor); box-shadow: inset 0 0 0 1.5px var(--agf-cor); }
  .agf-cal-dia.sel { background: var(--agf-forte); color: #fff; box-shadow: none; }
  .agf-cal-dia[disabled] { opacity: .32; cursor: default; font-weight: 500; }
  .agf-cal-dia:focus-visible, .agf-cal-nav:focus-visible { outline: 2px solid var(--agf-cor); outline-offset: 1px; }
  .agf-cal-dia.livre::after { content: ""; position: absolute; bottom: 5px; left: 50%; width: 5px; height: 5px; margin-left: -2.5px; border-radius: 50%; background: var(--agf-ok); }
  .agf-cal-dia.sel.livre::after { background: #fff; }
  .agf-cal-dia.lotado:not(.sel) { color: var(--sub); text-decoration: line-through; text-decoration-color: color-mix(in srgb, var(--sub) 60%, transparent); }
  .agf-cal-dia .agf-ia { position: absolute; top: -2px; right: 1px; font-size: 10px; line-height: 14px; }
  .agf-cal-dia.sel .agf-ia { color: #fff; }
  .agf-cal-leg { display: flex; flex-wrap: wrap; gap: 4px 12px; margin: 6px 4px 0; font-size: 11.5px; color: var(--sub); }
  .agf-cal-leg span { display: inline-flex; align-items: center; gap: 5px; }
  .agf-cal-leg i { width: 6px; height: 6px; border-radius: 50%; background: var(--agf-ok); }
  .agf-dia-esc { display: flex; align-items: baseline; justify-content: space-between; gap: 8px; margin: 2px 0 -4px; font-size: 14.5px; font-weight: 700; }
  .agf-dia-esc small { font-size: 12px; font-weight: 600; color: var(--sub); }
  .agf-bola > span.agf-bola-qq { white-space: normal; line-height: 1.2; }
  .agf-bola-livre { display: block; font-size: 11px; font-weight: 700; color: var(--agf-ok); margin-top: 1px; }
  /* agendar-fluxo: "Agendando no Trinks…" (logo animado só enquanto agenda) → ✓ "Agendado!" (uma vez) */
  .agf-envio { display: grid; justify-items: center; align-content: center; gap: 14px; min-height: 380px; padding: 36px 8px 28px; text-align: center; }
  .agf-envio-logo { position: relative; width: 96px; height: 96px; display: grid; place-items: center; border-radius: 28px; background: #fff; box-shadow: 0 8px 28px color-mix(in srgb, var(--agf-forte) 28%, transparent); color: var(--agf-forte); }
  html[data-tema="escuro"] .agf-envio-logo { box-shadow: 0 8px 28px rgba(0,0,0,.45); }
  .agf-envio-logo > svg, .agf-envio-logo > span > svg { width: 64px; height: 64px; }
  .agf-envio-logo > span { display: grid; }
  .agf-envio-logo::before { content: ""; position: absolute; inset: -12px; border-radius: 50%; border: 3px solid color-mix(in srgb, var(--agf-cor) 22%, transparent); border-top-color: var(--agf-cor); }
  .agf-envio.agf-indo .agf-envio-logo > svg, .agf-envio.agf-indo .agf-envio-logo > span { animation: agf-flor 1.6s cubic-bezier(.6,0,.3,1) infinite; }
  .agf-envio.agf-indo .agf-envio-logo { animation: agf-pulsa 1.6s ease-in-out infinite; }
  .agf-envio.agf-indo .agf-envio-logo::before { animation: agf-gira 1s linear infinite; }
  @keyframes agf-flor { 0% { transform: rotate(0) scale(1); } 50% { transform: rotate(45deg) scale(.86); } 100% { transform: rotate(90deg) scale(1); } }
  @keyframes agf-pulsa { 0%, 100% { transform: scale(1); } 50% { transform: scale(1.04); } }
  @keyframes agf-gira { to { transform: rotate(360deg); } }
  .agf-envio h2 { margin: 6px 0 0; font-size: 21px; font-weight: 700; color: var(--texto); }
  .agf-envio p { margin: 0; font-size: 14px; color: var(--sub); line-height: 1.4; overflow-wrap: anywhere; }
  .agf-envio-resumo { display: grid; gap: 2px; padding: 10px 16px; border-radius: 14px; background: var(--entrada); border: 1px solid var(--linha); font-size: 13.5px; color: var(--sub); max-width: 100%; box-sizing: border-box; }
  .agf-envio-resumo b { font-size: 15px; color: var(--texto); }
  .agf-ok-grande { width: 104px; height: 104px; color: var(--agf-ok); }
  .agf-ok-grande circle { fill: color-mix(in srgb, var(--agf-ok) 13%, transparent); stroke: currentColor; stroke-width: 3; stroke-dasharray: 302; stroke-dashoffset: 0; transform: rotate(-90deg); transform-origin: 50% 50%; animation: agf-roda .5s ease-out both; }
  .agf-ok-grande path { fill: none; stroke: currentColor; stroke-width: 6; stroke-linecap: round; stroke-linejoin: round; stroke-dasharray: 62; stroke-dashoffset: 0; animation: agf-risca .35s .4s ease-out both; }
  .agf-envio.agf-feito-ok .agf-ok-grande { animation: agf-surge .45s cubic-bezier(.2,1.4,.4,1) both; }
  @keyframes agf-roda { from { stroke-dashoffset: 302; } }
  @keyframes agf-risca { from { stroke-dashoffset: 62; } }
  @keyframes agf-surge { from { transform: scale(.6); opacity: 0; } }
  .agf-envio-zap { display: inline-flex; align-items: center; gap: 7px; padding: 7px 14px; border-radius: 999px; font-size: 13.5px; font-weight: 600; color: #0b7a3e; background: color-mix(in srgb, #25d366 14%, transparent); }
  html[data-tema="escuro"] .agf-envio-zap { color: #5ee39a; }
  .agf-envio-zap svg { width: 18px; height: 18px; flex: none; }
  .agf-envio .botao { margin-top: 6px; min-height: 46px; padding: 0 30px; border-radius: 999px; font-weight: 700; }
  .agf-link.agf-link-nova { justify-self: stretch; justify-content: center; min-height: 44px; margin-top: 6px; padding: 0 14px; border-radius: 999px; color: #fff; background: var(--agf-cor); font-size: 14px; }
  .agf-link { all: unset; box-sizing: border-box; cursor: pointer; justify-self: start; min-height: 36px; display: inline-flex; align-items: center; font-size: 13.5px; font-weight: 700; color: var(--agf-cor); }
  .agf-link:hover { text-decoration: underline; }
  .agf-campo-fixo { display: grid; gap: 4px; font-size: 13px; font-weight: 600; }
  .agf-campo-fixo span { font-weight: 400; font-size: 15px; color: var(--sub); padding: 9px 0 2px; }
  @media (max-width: 760px) { .agf-cand { flex-wrap: wrap; align-items: flex-start; } .agf-cand-txt { flex-basis: calc(100% - 52px); } .agf-cand .agf-eela { margin-left: 50px; min-height: 38px; } }
  @media (prefers-reduced-motion: reduce) {
    .agf-chave::after { transition: none; }
    .agf-envio .agf-envio-logo, .agf-envio .agf-envio-logo > svg, .agf-envio .agf-envio-logo > span, .agf-envio .agf-envio-logo::before,
    .agf-envio .agf-ok-grande, .agf-ok-grande circle, .agf-ok-grande path { animation: none !important; }
    .agf-envio-logo::before { border-color: color-mix(in srgb, var(--agf-cor) 35%, transparent); }
  }
  ` }));

  // ---------------------------------------------------------------- estado
  const form = el('form', { method: 'dialog', class: 'agf', id: 'agf', novalidate: true });
  dlg.append(form);
  formVelho.style.display = 'none';
  /** Troca o conteúdo da folha (null/false ficam de fora: replaceChildren escreveria "null"). */
  const por = (...xs) => form.replaceChildren(...xs.flat().filter((x) => x != null && x !== false));

  const st = {};
  function zerar() {
    Object.assign(st, {
      id: null, pagina: 'ficha', unidade: '', nome: '', outra: false, outraDados: { nome: '', tel: '', nasc: '', email: '' },
      servicoId: '', profId: '', data: hoje(), hora: '', horaProfId: null, horaProf: '',
      horas: { chave: '', estado: '', lista: [], erro: '' }, confirmar: true, podeEnviar: true, enviando: false, erro: '',
      sug: null, sugPedida: false, sugRefeita: false, sugListaFaltou: false, ia: new Set(), mexeu: new Set(), desejo: { servicoId: null, servicoNome: '', hora: '', horaIa: false },
      marcados: null, limite: null, termo: '', focar: null, trilha: [],
      /* agendar-fluxo: mês à vista no calendário; dias já consultados (unidade|serviço|dia → nº de horários livres, só o
         que já veio, sem chamada nova); profissional que saiu porque não está livre no horário novo; tela de envio */
      calMes: null, diasVistos: new Map(), profSaiu: '', fase: '', envio: null,
      /* agendar-cliente: busca automática (esta conversa), busca manual e a cliente escolhida (esta conversa / outra pessoa) */
      cliTodas: null, cli: { chave: '', estado: '', res: null, erro: '' }, busca: { termo: '', estado: '', res: null, erro: '', chave: '', api: false },
      escolha: null, outraEscolha: null, nova: { nasc: '', email: '' },
    });
  }
  zerar();

  // ---------------------------------------------------------------- unidades e "agenda pronta"
  const unidades = () => [...(selUni?.options || [])].filter((o) => o.value).map((o) => ({ id: o.value, nome: o.textContent || o.value }));
  const nomeUnidade = (id) => unidades().find((u) => u.id === id)?.nome || '';
  function infoAgenda() {
    const s = ui()?.estado?.situacao || {};
    const ag = s.agenda || { chave: s.agendaLigada, unidades: [] };
    return { ag, u: (ag.unidades || []).find((x) => x.id === st.unidade) };
  }
  function pendencias() {
    const { ag, u } = infoAgenda();
    if (!st.unidade) return ['Escolher a unidade'];
    if (u && u.sistema === 'nenhum') return ['Escolher o sistema de agenda desta unidade'];
    if (u && Array.isArray(u.falta)) return u.falta;
    const falta = [];
    if (!ag.chave) falta.push('Chave da API do Trinks');
    if (u && !u.estabelecimento) falta.push(`ID do estabelecimento (${u.nome})`);
    return falta;
  }
  const agendaPronta = () => Boolean(st.unidade) && !pendencias().length;

  // ---------------------------------------------------------------- catálogo (serviços e profissionais) por unidade
  const catalogos = new Map(); // unidade -> { servicos: {estado, lista, erro, em}, profs: {...} }
  const VALIDADE = 10 * 60 * 1000;
  function cat(u = st.unidade) {
    if (!catalogos.has(u)) catalogos.set(u, { servicos: { estado: '', lista: [], erro: '' }, profs: { estado: '', lista: [], erro: '' } });
    return catalogos.get(u);
  }
  /** GET com o cabeçalho junto (x-agenda-desatualizada). Erro = Error com status e a frase do servidor. */
  async function pedir(url) {
    const r = await fetch(url, { credentials: 'same-origin' });
    if (r.status === 401) { location.href = '/entrar'; throw new Error('sem sessão'); }
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw Object.assign(new Error(j.erro || 'Algo deu errado'), { status: r.status, codigo: j.codigo, ate: j.ate || null });
    return { j, desatualizada: r.headers.get('x-agenda-desatualizada') };
  }
  const hhmmDe = (isoTxt) => { const d = new Date(isoTxt); return Number.isNaN(d.getTime()) ? '' : d.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' }); };
  const fraseErro = (x, oque) => (x && x.message && x.message !== 'Erro interno' && x.message !== 'Algo deu errado' ? x.message : `Não deu para buscar ${oque} agora.`);
  async function carregarLista(tipo, forcar) {
    const u = st.unidade; if (!u || !agendaPronta()) return;
    const c = cat(u)[tipo];
    if (!forcar && (c.estado === 'carregando' || (c.estado === 'ok' && Date.now() - c.em < VALIDADE))) return;
    Object.assign(c, { estado: 'carregando', erro: '' });
    desenhar();
    try {
      const { j: l, desatualizada } = await pedir(`/api/agenda/${tipo === 'servicos' ? 'servicos' : 'profissionais'}?unidade=${encodeURIComponent(u)}`);
      // trinks-limite: lista guardada no banco (o sistema não respondeu agora) vem com a hora em que foi lida
      Object.assign(c, { estado: 'ok', lista: Array.isArray(l) ? l : [], em: desatualizada ? Date.now() - VALIDADE + 60_000 : Date.now(), guardadaEm: desatualizada || null });
      if (c.estado === 'ok' && !desatualizada && st.limite?.noLimite && st.limite.unidade === u) { /* respondeu: o aviso de limite pode ter passado */ void conferirLimite(); }
    } catch (x) {
      Object.assign(c, { estado: 'erro', erro: fraseErro(x, tipo === 'servicos' ? 'os serviços' : 'as profissionais'), status: x.status || 0 });
    }
    if (u !== st.unidade) return;
    if (tipo === 'servicos') aplicarDesejoServico();
    desenhar();
    if (tipo === 'servicos' && c.estado === 'ok' && st.sug && !st.sug.servico && st.sugListaFaltou && !st.sugRefeita) { st.sugRefeita = true; void pedirSugestao(); }
  }
  function carregarCatalogo(forcar) { void carregarLista('servicos', forcar); void carregarLista('profs', forcar); carregarUsados(st.unidade); void conferirLimite(); }
  const servicoAtual = () => cat().servicos.lista.find((s) => String(s.id) === String(st.servicoId));
  const profAtual = () => cat().profs.lista.find((p) => String(p.id) === String(st.profId));

  // ---------------------------------------------------------------- mais usados (servidor) + recentes (este aparelho)
  const usados = new Map();
  function carregarUsados(u) {
    if (!u || usados.has(u)) return;
    usados.set(u, { servicos: new Map(), profissionais: new Map() });
    fetch('/api/agenda/mais-usados?unidade=' + encodeURIComponent(u), { credentials: 'same-origin' })
      .then((r) => (r.ok ? r.json() : {})).catch(() => ({}))
      .then((j) => {
        const mapa = (l) => new Map((Array.isArray(l) ? l : []).map((x) => [semAcento(x.nome), Number(x.vezes) || 0]));
        const destaque = Array.isArray(j.destaque) ? j.destaque.filter((x) => typeof x === 'string' && x.trim()) : null;
        usados.set(u, { servicos: mapa(j.servicos), profissionais: mapa(j.profissionais), destaque });
        if (st.pagina === 'servico' || st.pagina === 'prof') desenhar();
      });
  }
  const chaveRec = (tipo) => `sintonia.agendar.recentes.${st.unidade || '-'}.${tipo}`; // a mesma do Agendar anterior
  function recentes(tipo) { try { const v = JSON.parse(localStorage.getItem(chaveRec(tipo)) || '[]'); return Array.isArray(v) ? v : []; } catch { return []; } }
  function lembrar(tipo, nome) { try { localStorage.setItem(chaveRec(tipo), JSON.stringify([semAcento(nome), ...recentes(tipo).filter((x) => x !== semAcento(nome))].slice(0, MAX))); } catch { /* sem armazenamento: tudo bem */ } }
  function ordenar(lista, tipo, tipoUsados) {
    const u = usados.get(st.unidade)?.[tipoUsados] || new Map();
    const rec = recentes(tipo);
    const pos = (n) => { const i = rec.indexOf(semAcento(n)); return i < 0 ? 99 : i; };
    return lista.slice().sort((a, b) => pos(a.nome) - pos(b.nome) || (u.get(semAcento(b.nome)) || 0) - (u.get(semAcento(a.nome)) || 0) || a.nome.localeCompare(b.nome, 'pt-BR'));
  }
  /* agendar-servicos (dono 01/12: "quando a pessoa for selecionar um serviço, já deixa os mais escolhidos: Progressiva
     Essencial, Progressiva Ultra Liss, Avaliação gratuita e Retoque. O mais escolhido vai ranqueando. Os primeiros; o
     resto a pessoa tem que buscar"). No topo do passo Serviço ficam só os EM DESTAQUE (de MIN_DESTAQUE a MAX_DESTAQUE):
     a lista inicial (SERVICOS_EM_DESTAQUE em src/agenda/mais-usados.ts, vem em /api/agenda/mais-usados; DESTAQUE_PADRAO
     abaixo se o servidor não mandar) junto com os mais marcados da unidade, em ordem de vezes. Os outros só aparecem
     ao buscar ou em "Ver todos". */
  const DESTAQUE_PADRAO = ['Progressiva Essencial', 'Progressiva Ultra Liss', 'Avaliação Gratuita', 'Retoque'];
  const MIN_DESTAQUE = 4, MAX_DESTAQUE = 6;
  const palavras = (n) => semAcento(n).replace(/[^a-z0-9 ]+/g, ' ').split(' ').filter(Boolean);
  /** O serviço do catálogo que casa com um nome da lista inicial: igual (sem acento/maiúscula); senão o que tem todas as
   *  palavras (juntas ou não: "ultra liss" acha "Ultraliss"), o de nome mais curto. Nunca repete um já usado. */
  function casarServico(lista, nome, usados) {
    const alvo = semAcento(nome);
    const livres = lista.filter((s) => !usados.has(String(s.id)));
    const igual = livres.find((s) => semAcento(s.nome) === alvo);
    if (igual) return igual;
    const ps = palavras(nome);
    if (!ps.length) return null;
    const cabe = livres.filter((s) => { const ws = palavras(s.nome); const junto = ws.join(''); return ps.every((p) => ws.includes(p) || junto.includes(p)); });
    // o que COMEÇA como o nome da lista vem antes ("Progressiva Essencial" acha "Progressiva Espelhada Essencial", não
    // "Retoque Progressiva Essencial"); depois o de menos palavras a mais
    const comeca = (x) => (palavras(x.nome)[0] === ps[0] ? 0 : 1);
    return cabe.sort((a, b) => comeca(a) - comeca(b) || palavras(a.nome).length - palavras(b.nome).length || a.nome.length - b.nome.length || a.nome.localeCompare(b.nome, 'pt-BR'))[0] || null;
  }
  /** Os serviços em destaque desta unidade, na ordem em que aparecem. */
  function destaquesServico(lista) {
    const u = usados.get(st.unidade);
    const vezes = u?.servicos || new Map();
    const iniciais = u?.destaque?.length ? u.destaque : DESTAQUE_PADRAO;
    const pegos = new Set();
    const cands = [];
    iniciais.forEach((nome, i) => { const s = casarServico(lista, nome, pegos); if (s) { pegos.add(String(s.id)); cands.push({ s, ordem: i }); } });
    // os mais marcados da unidade (pelo nome; os eventos guardam o nome, não o id)
    for (const [nome, n] of vezes) {
      if (!(n > 0)) continue;
      const s = lista.find((x) => semAcento(x.nome) === nome && !pegos.has(String(x.id)));
      if (s) { pegos.add(String(s.id)); cands.push({ s, ordem: 100 }); }
    }
    const n = (s) => vezes.get(semAcento(s.nome)) || 0;
    cands.sort((a, b) => n(b.s) - n(a.s) || a.ordem - b.ordem || a.s.nome.localeCompare(b.s.nome, 'pt-BR'));
    const top = cands.slice(0, MAX_DESTAQUE).map((x) => x.s);
    // menos de MIN_DESTAQUE (catálogo sem esses nomes e sem histórico): completa em ordem alfabética
    if (top.length < MIN_DESTAQUE) for (const s of lista.slice().sort((a, b) => a.nome.localeCompare(b.nome, 'pt-BR'))) { if (top.length >= MIN_DESTAQUE) break; if (!top.includes(s)) top.push(s); }
    return top;
  }
  const temHistorico = (tipo, tipoUsados) => (usados.get(st.unidade)?.[tipoUsados]?.size || 0) + recentes(tipo).length > 0;
  function filtrar(lista, tipo, tipoUsados, max = MAX) {
    const q = semAcento(st.termo);
    if (q.length < MIN_BUSCA) return { lista: ordenar(lista, tipo, tipoUsados).slice(0, max), total: lista.length, achados: lista.length, buscou: false };
    const partes = q.split(' ').filter(Boolean);
    const achados = lista.filter((i) => { const n = semAcento(i.nome); return partes.every((p) => n.includes(p)); });
    const comeca = (i) => (semAcento(i.nome).split(' ').some((w) => w.startsWith(partes[0])) ? 0 : 1);
    return { lista: ordenar(achados, tipo, tipoUsados).sort((a, b) => comeca(a) - comeca(b)).slice(0, max), total: lista.length, achados: achados.length, buscou: true };
  }
  function realce(nome) {
    const q = semAcento(st.termo);
    if (q.length < MIN_BUSCA) return [nome];
    const p = q.split(' ')[0];
    const base = semAcento(nome);
    const i = base.length === nome.length ? base.indexOf(p) : -1;
    if (i < 0) return [nome];
    return [nome.slice(0, i), el('mark', { text: nome.slice(i, i + p.length) }), nome.slice(i + p.length)];
  }

  // ---------------------------------------------------------------- horários livres
  /* agendar-fluxo (dono 01/12): a profissional vem DEPOIS do horário, então os horários do dia são sempre os de
     QUALQUER profissional (união; sem profissionalId) — trocar a profissional não busca de novo. */
  const chaveHoras = () => [st.unidade, st.servicoId, st.data].join('|');
  /* agendar-servicos (dono 01/12: "fica botando que os dias/horários estão ocupados e às vezes não estão"):
     - a lista do dia vale por FRESCO (depois disso, abrir o dia de novo confere outra vez);
     - o calendário só risca um dia com consulta recente (< VISTO_VALE), que voltou OK e vazia, do mesmo serviço e unidade,
       de todas as profissionais (sem profissionalId) e com a lista em dia (sem x-agenda-desatualizada). Erro, limite do
       Trinks ou dia fora da janela que a agenda mostra: NÃO risca (na dúvida, não risca) e apaga o que se sabia do dia. */
  const FRESCO = 3 * 60 * 1000;
  const VISTO_VALE = 10 * 60 * 1000;
  const JANELA_DIAS = 120; // o servidor só consulta até 120 dias à frente (src/agenda/agendar.ts, horariosLivres)
  const foraDaJanela = (v) => Boolean(v) && v > maisDias(hoje(), JANELA_DIAS);
  /** Os horários do dia escolhido estão carregados, certos (mesmo serviço/unidade/dia) e recentes. */
  const horasOk = () => st.horas.estado === 'ok' && st.horas.chave === chaveHoras() && Date.now() - (st.horas.em || 0) < VISTO_VALE;
  async function carregarHoras(forcar) {
    if (!st.servicoId || !st.data || !agendaPronta()) { st.horas = { chave: '', estado: '', lista: [], erro: '' }; carregarDisp(); return; }
    const chave = chaveHoras();
    if (!forcar && st.horas.chave === chave && (st.horas.estado === 'carregando' || st.horas.recarregando || (st.horas.estado === 'ok' && Date.now() - (st.horas.em || 0) < FRESCO))) return;
    const antes = st.horas.chave === chave && st.horas.estado === 'ok' ? st.horas : null; // em dia, mas velha: mostra até a nova chegar
    st.horas = antes ? { ...antes, recarregando: true } : { chave, estado: 'carregando', lista: [], erro: '' };
    if (!antes) { carregarDisp(); desenhar(); }
    if (foraDaJanela(st.data)) { // o servidor devolveria lista vazia: não é "sem horário"
      st.horas = { chave, estado: 'longe', lista: [], erro: '' };
      st.diasVistos.delete(chave); carregarDisp(); desenhar(); return;
    }
    try {
      const q = new URLSearchParams({ unidade: st.unidade, data: st.data, servicoId: String(st.servicoId) });
      const { j: l, desatualizada } = await pedir('/api/agenda/horarios?' + q);
      if (st.horas.chave !== chave) return;
      st.horas = { chave, estado: 'ok', lista: Array.isArray(l) ? l : [], erro: '', em: Date.now() };
      if (desatualizada) st.diasVistos.delete(chave);
      else st.diasVistos.set(chave, { n: porHora().size, em: Date.now() }); // pontinho/riscado no calendário (só o que já veio)
    } catch (x) {
      if (st.horas.chave !== chave) return;
      const limite = x.status === 429 || x.codigo === 'agenda_no_limite';
      st.horas = { chave, estado: 'erro', lista: [], erro: fraseErro(x, 'os horários'), limite, ate: x.ate || null };
      st.diasVistos.delete(chave); // falhou: não sabe mais nada desse dia (nem livre, nem lotado)
    }
    carregarDisp();
    // a hora escolhida ainda está livre? (com a profissional escolhida, se ela ainda estiver livre). Só com a lista OK:
    // uma consulta que falhou não tira a hora escolhida (o servidor confere de novo ao agendar).
    if (st.hora && st.horas.estado === 'ok') { if (opcoesDaHora(st.hora).length) escolherHora(st.hora); else limparHora(); }
    aplicarDesejoHora();
    desenhar();
  }
  /* dono 01/12 ("só quem estiver com horário disponível; tem que avisar quem tem"): quantos horários cada profissional
     tem no dia. Agora sai dos próprios horários do dia (já vêm de todas as profissionais), sem outra chamada. */
  st.disp = { chave: '', estado: '', porProf: new Map(), erro: '' };
  function carregarDisp() {
    const h = st.horas || { chave: '', estado: '', lista: [], erro: '' };
    const m = new Map();
    for (const p of h.lista || []) if (p?.horarios?.length) m.set(String(p.profissionalId), p.horarios.length);
    st.disp = { chave: h.chave, estado: h.estado, porProf: m, erro: h.erro || '' };
  }
  /** hora → [{ profissionalId, profissional }] */
  function porHora() {
    const m = new Map();
    for (const p of st.horas.lista) for (const h0 of p.horarios || []) {
      const h = hhmm(h0); // "9:00" e "09:00" são o mesmo horário (antes um pedido "9:00" aparecia como ocupado)
      if (!m.has(h)) m.set(h, []);
      m.get(h).push({ profissionalId: p.profissionalId, profissional: p.profissional || '' });
    }
    return m;
  }
  const opcoesDaHora = (h) => porHora().get(hhmm(h)) || [];
  function limparHora() { st.hora = ''; st.horaProfId = null; st.horaProf = ''; }
  const mesmoId = (a, b) => a != null && b != null && String(a) === String(b);
  /** Escolhe a hora. Com uma profissional escolhida que não está livre nessa hora, volta para "Qualquer uma" (e avisa). */
  function escolherHora(h, op) {
    const ops = opcoesDaHora(h); if (!ops.length) return;
    if (st.profId && !ops.some((x) => mesmoId(x.profissionalId, st.profId))) { st.profSaiu = profAtual()?.nome || st.horaProf || 'A profissional escolhida'; st.profId = ''; }
    const o = op || (st.profId ? ops.find((x) => mesmoId(x.profissionalId, st.profId)) : null) || ops.find((x) => mesmoId(x.profissionalId, st.horaProfId)) || ops[0];
    st.hora = hhmm(h); st.horaProfId = o.profissionalId; st.horaProf = o.profissional || '';
  }

  // ---------------------------------------------------------------- limite do sistema de agenda (trinks-limite)
  async function conferirLimite() {
    const u = st.unidade; if (!u || !agendaPronta()) { st.limite = null; return; }
    try {
      const { j } = await pedir('/api/agenda/limite?unidade=' + encodeURIComponent(u));
      if (u !== st.unidade) return;
      const x = (j.unidades || []).find((y) => y.unidade === u);
      st.limite = x && x.noLimite ? { unidade: u, noLimite: true, mensagem: x.mensagem || '', ate: x.ate } : null;
    } catch { st.limite = null; }
    if (st.pagina === 'ficha') desenhar();
  }
  function faixaLimite() {
    const l = st.limite; if (!l || l.unidade !== st.unidade) return null;
    const ate = l.ate ? hhmmDe(l.ate) : '';
    return el('div', { class: 'agf-aviso', role: 'status' },
      el('b', { text: l.mensagem || (ate ? `O sistema de agenda está no limite até ${ate}.` : 'O sistema de agenda está no limite agora.') }),
      el('span', { text: 'Os horários livres podem não carregar até lá. Dá para tentar de novo em cada linha.' }));
  }
  /** "Lista guardada às 14:05; o Trinks não respondeu agora." */
  function notaGuardada(c) {
    if (!c.guardadaEm) return null;
    const { u } = infoAgenda();
    return el('div', { class: 'agf-nota agf-guardada', text: `Lista guardada às ${hhmmDe(c.guardadaEm)}; ${u?.sistemaNome ? (u.sistemaNome === 'Avec' ? 'a ' : 'o ') + u.sistemaNome : 'o sistema de agenda'} não respondeu agora.` });
  }

  // ---------------------------------------------------------------- sugestão da conversa ("A IA entendeu")
  async function pedirSugestao() {
    const id = st.id; if (!id) return;
    st.sugPedida = true;
    try {
      const r = await fetch(`/api/conversas/${encodeURIComponent(id)}/sugestao-agendamento`, { credentials: 'same-origin' });
      const j = r.ok ? await r.json() : {};
      if (st.id !== id) return;
      st.sugListaFaltou = j.listaServicos === false;
      if (!j.sugestao) { if (st.sug) return; st.sug = null; desenhar(); return; }
      const novaServico = st.sug && !st.sug.servico && j.sugestao.servico;
      st.sug = j.sugestao;
      aplicarSugestao(Boolean(novaServico));
    } catch { /* sem sugestão: fica só a ficha */ }
  }
  function aplicarSugestao(soServico) {
    const s = st.sug; if (!s || st.outra) { desenhar(); return; }
    if (!soServico) {
      if (s.unidade?.id && !st.mexeu.has('unidade') && unidades().some((u) => u.id === s.unidade.id) && s.unidade.id !== st.unidade) {
        trocarUnidade(s.unidade.id, false); st.ia.add('unidade');
      } else if (s.unidade?.id === st.unidade) st.ia.add('unidade');
      if (s.data && s.data >= hoje() && !st.mexeu.has('data')) { st.data = s.data; st.ia.add('data'); limparHora(); }
      if (s.hora && !st.mexeu.has('hora')) { st.desejo.hora = s.hora; st.desejo.horaIa = true; }
    }
    if (s.servico && !st.mexeu.has('servico')) { st.desejo.servicoId = s.servico.id ?? null; st.desejo.servicoNome = s.servico.nome || ''; }
    aplicarDesejoServico();
    void carregarHoras();
    desenhar();
  }
  function aplicarDesejoServico() {
    const d = st.desejo; if (!d.servicoId && !d.servicoNome) return;
    const c = cat().servicos; if (c.estado !== 'ok') return;
    const s = c.lista.find((x) => d.servicoId != null && String(x.id) === String(d.servicoId)) || c.lista.find((x) => semAcento(x.nome) === semAcento(d.servicoNome));
    d.servicoId = null; d.servicoNome = '';
    if (!s || st.mexeu.has('servico')) return;
    st.servicoId = String(s.id); st.ia.add('servico'); limparHora();
    void carregarHoras();
  }
  function aplicarDesejoHora() {
    const { hora: h, horaIa } = st.desejo; if (!h || !horasOk()) return;
    st.desejo.hora = ''; st.desejo.horaIa = false;
    if (horaIa && st.mexeu.has('hora')) return;
    if (opcoesDaHora(h).length) { escolherHora(h); if (horaIa) st.ia.add('hora'); }
  }
  /** Situação do horário que ela pediu: 'livre' | 'ocupado' | 'conferindo' | 'sem-servico' | 'outro-dia' | ''. */
  function situacaoPedida() {
    const s = st.sug; if (!s?.hora) return '';
    if (s.data && s.data !== st.data) return 'outro-dia';
    if (!st.servicoId) return 'sem-servico';
    if (st.horas.estado === 'carregando' || st.horas.chave !== chaveHoras()) return 'conferindo';
    if (!horasOk()) return ''; // erro, limite ou lista velha: não diz que está ocupado
    return opcoesDaHora(s.hora).length ? 'livre' : 'ocupado';
  }

  // ---------------------------------------------------------------- trocas
  function trocarUnidade(id, pelaPessoa = true) {
    if (id === st.unidade) return;
    st.unidade = id; st.servicoId = ''; st.profId = ''; st.profSaiu = ''; limparHora();
    st.horas = { chave: '', estado: '', lista: [], erro: '' };
    st.ia.delete('servico'); st.ia.delete('hora'); st.ia.delete('unidade');
    if (pelaPessoa) st.mexeu.add('unidade');
    carregarCatalogo();
    /* agendar-cliente: o cadastro é por unidade: confere de novo (a escolha manual de outra unidade não vale aqui) */
    st.outraEscolha = null; st.busca = { termo: '', estado: '', res: null, erro: '', chave: '', api: false };
    if (st.escolha && !st.escolha.auto) st.escolha = null;
    void buscarCliente(true);
  }
  // ---------------------------------------------------------------- navegação: ficha ⇄ passo a passo (agendar-trinks)
  /** Os passos do Trinks (modelo 3). "Confirmar" é a própria ficha. agendar-fluxo (dono 01/12): a profissional por
   *  último, "porque aí mostra se está disponível ou não". */
  const PASSOS = [['servico', 'Serviço'], ['diahora', 'Dia e hora'], ['prof', 'Profissional'], ['ficha', 'Confirmar']];
  const FOCO_DA = { servico: 'agf-l-servico', prof: 'agf-l-prof', diahora: 'agf-l-hora', unidade: 'agf-l-unidade', cliente: 'agf-l-cliente' };
  function ir(pagina, focar) {
    st.pagina = pagina; st.termo = ''; st.erro = ''; st.focar = focar || null;
    if (pagina === 'ficha') st.trilha = [];
    if (pagina === 'diahora') { st.calMes = null; void carregarHoras(); } // o calendário abre no mês do dia escolhido; lista velha: confere de novo
    if (pagina === 'servico') st.verTodos = false;
    desenhar(); form.scrollTop = 0; dlg.scrollTop = 0;
  }
  const voltar = (foco) => ir('ficha', foco);
  /** Da ficha para uma escolha: o "‹" volta para a ficha. */
  function abrirPasso(p, focar) { st.trilha = []; ir(p, focar); }
  /** Para o próximo passo: o "‹" volta para este. */
  function seguir(p, focar) { if (p === 'ficha') { voltar(focar); return; } if (st.pagina !== p) st.trilha.push(st.pagina); ir(p, focar); }
  function atras() { const p = st.trilha.pop(); if (p && p !== 'ficha') ir(p, p === 'servico' ? 'busca' : null); else voltar(FOCO_DA[st.pagina]); }
  /** Ainda não tem horário (nem um pedido que vai voltar sozinho quando os horários chegarem). */
  const horaFalta = () => !st.hora && !st.desejo.hora;

  // ---------------------------------------------------------------- marca do sistema de agenda (laranja só no Trinks)
  function sistemaDaUnidade() {
    const { ag, u } = infoAgenda();
    /* dono 01/12: conversa ainda sem unidade: se as unidades da empresa agendam pelo Trinks, já mostra no estilo Trinks */
    if (!st.unidade) {
      const sist = (ag.unidades || []).map((x) => x.sistema || 'trinks').filter((x) => x !== 'nenhum');
      return !sist.length || sist.every((x) => x === 'trinks') ? { tipo: 'trinks', nome: 'Trinks' } : { tipo: '', nome: '' };
    }
    if (!u) return { tipo: 'trinks', nome: 'Trinks' }; // sem a lista nova: as unidades antigas agendam pelo Trinks
    if (u.sistema === 'nenhum') return { tipo: 'nenhum', nome: '' };
    const tipo = u.sistema || 'trinks';
    return { tipo, nome: u.sistemaNome || ({ trinks: 'Trinks', avec: 'Avec', appbarber: 'AppBarber' })[tipo] || '' };
  }
  const logo = (tipo, tamanho) => (tipo && window.SintoniaLogos?.tem?.(tipo) ? window.SintoniaLogos.el(tipo, { tamanho }) : null);
  const noSistema = (nome) => (nome === 'Avec' ? 'na ' : 'no ') + nome;

  // ---------------------------------------------------------------- desenho: ficha
  function linha({ id, ic, k, v, d, s, falta, espera, ia, onclick, desligada, extra }) {
    return el('button', { type: 'button', class: `agf-linha${falta ? ' agf-falta' : ''}${espera ? ' agf-espera' : ''}`, id, 'aria-disabled': desligada ? 'true' : null, onclick: desligada ? null : onclick },
      el('span', { class: 'agf-ic', html: ic }),
      el('span', { class: 'agf-txt' }, el('span', { class: 'agf-k' }, el('span', { text: k }), ia ? el('span', { class: 'agf-ia', text: '✦ IA', title: 'Preenchido pela IA a partir da conversa' }) : null), el('span', { class: 'agf-v', text: v }), d ? el('span', { class: 'agf-d', text: d }) : null),
      extra || el('span', { class: 'agf-s' }, s ? el('b', { text: s }) : null, el('span', { html: IC.seta, style: 'display:grid' })));
  }
  function faltando() {
    const f = [];
    if (!clienteOk()) f.push(st.outra ? (st.outraEscolha ? 'nome da outra pessoa' : 'quem é a outra pessoa') : cliPrecisaEscolher() ? 'confirmar a cliente' : 'nome da cliente');
    if (!st.unidade) f.push('unidade');
    if (!st.servicoId) f.push('serviço');
    if (!st.data) f.push('dia');
    if (!st.hora) f.push('horário');
    return f;
  }
  const juntar = (l) => (l.length <= 1 ? l.join('') : `${l.slice(0, -1).join(', ')} e ${l[l.length - 1]}`);
  function clienteOk() {
    if (!st.outra) {
      if (st.escolha?.tipo === 'existente') return true;
      if (cliPrecisaEscolher()) return false;
      return st.nome.trim().length >= 3;
    }
    if (st.outraEscolha?.tipo === 'existente') return true;
    if (!st.outraEscolha) return false;
    return st.outraDados.nome.trim().split(/\s+/).filter(Boolean).length >= 2;
  }
  /** agendar-cliente: a busca desta conversa ainda não deixou claro quem é (carregando, várias, não conferida). */
  function cliPrecisaEscolher() {
    if (st.escolha) return false;
    const c = st.cli;
    if (!c.estado || c.estado === 'erro') return false; // sem busca (sem agenda) ou erro: o jeito de antes (pelo telefone)
    return true;
  }
  const nomeConversa = () => primeiroNome(ui()?.estado?.detalhe?.conversa?.nome) || primeiroNome(st.nome) || 'cliente';

  function cartaoIa() {
    const s = st.sug; if (!s || st.outra) return null;
    const sv = servicoAtual();
    // Uma linha só com o que ela pediu (as linhas da ficha mostram o resto): serviço · unidade · dia · hora (livre?)
    const itens = [];
    if (s.servico) itens.push(el('b', { text: s.servico.nome }));
    if (s.unidade) itens.push(el('b', { text: nomeUnidade(s.unidade.id) || s.unidade.nome }));
    if (s.data) itens.push(el('b', { text: diaCurto(s.data) }));
    const sit = situacaoPedida();
    if (s.hora) {
      itens.push(el('b', {}, s.hora, sit === 'livre' ? el('span', { class: 'agf-livre', text: ' livre ✓' })
        : sit === 'ocupado' ? el('span', { class: 'agf-ocupado', text: ' ocupado' })
        : sit === 'conferindo' ? el('i', { text: ' conferindo…' }) : null));
    }
    if (sv && st.ia.has('servico') && Number(sv.precoHoje) > 0) itens.push(el('b', { text: reais(sv.precoHoje) }));
    const nota = sit === 'ocupado' ? `As ${s.hora} estão ocupadas nesse dia. Escolha outro horário na ficha.`
      : sit === 'sem-servico' ? 'Escolha o serviço para conferir se o horário está livre.'
      : sit === 'outro-dia' ? '' : 'Já está na ficha abaixo. Confira e agende.';
    // agendar-trinks: ela já tem horário marcado? a IA diz se o pedido é esse mesmo ou se é para remarcar
    const ja = !st.outra && st.marcados?.horarios?.length ? st.marcados.horarios[0] : null;
    const notaJa = !ja ? '' : s.data === ja.data && (!s.hora || s.hora === ja.hora) ? `É o horário que ela já tem marcado (${diaCurto(ja.data)} às ${ja.hora}).`
      : `Ela já tem ${diaCurto(ja.data)} às ${ja.hora}. Se o pedido é para trocar esse, use “Reagendar” abaixo.`;
    const linhaDados = el('div', { class: 'agf-dados' });
    itens.forEach((x, i) => { if (i) linhaDados.append(el('span', { class: 'agf-pt', text: '·', 'aria-hidden': 'true' })); linhaDados.append(x); });
    return el('section', { class: 'agf-ia-cartao', 'aria-label': 'O que a IA entendeu da conversa' },
      /* dono 01/12: a foto da Serena e "O que a Serena entendeu" no lugar de "A IA entendeu da conversa" */
      el('div', { class: 'agf-ia-t' }, ...(window.SintoniaSerenaFoto ? [el('img', { class: 'agf-ia-foto', src: window.SintoniaSerenaFoto, alt: '', width: '26', height: '26', decoding: 'async' })] : [el('span', { text: '✦' })]), el('span', { text: 'O que a Serena entendeu' })),
      s.trecho ? el('p', { class: 'agf-cita', text: `“${s.trecho}”` }) : null,
      linhaDados,
      nota ? el('div', { class: `agf-ia-nota${sit === 'ocupado' ? ' agf-ocupado' : ''}`, text: nota }) : null,
      notaJa ? el('div', { class: 'agf-ia-nota agf-ia-ja', text: notaJa }) : null);
  }
  function faixaJaTem() {
    const m = st.marcados; if (!m || !m.horarios?.length || st.outra) return null;
    const h = m.horarios[0];
    const topo = window.SintoniaTelas?.agendaTopo;
    return el('div', { class: 'agf-ja' },
      el('span', { class: 'agf-ic', html: IC.dia }),
      el('span', { class: 'agf-txt' }, el('b', { text: m.horarios.length > 1 ? `Já tem ${m.horarios.length} horários marcados` : `Já tem horário: ${diaCurto(h.data)} às ${h.hora}` }), el('span', { text: m.horarios.length > 1 ? `O próximo: ${diaCurto(h.data)} às ${h.hora}` : [h.servico, m.unidadeNome].filter(Boolean).join(' · ') })),
      topo?.abrirReagendar ? el('button', { type: 'button', class: 'agf-mini', text: 'Reagendar', onclick: () => { const id = st.id; dlg.close(); topo.abrirReagendar(id, m); } }) : null);
  }
  function caixaPendente() {
    const falta = pendencias();
    const gestor = ['admin', 'direcao'].includes(ui()?.estado?.eu?.papel);
    const { u } = infoAgenda();
    if (!st.unidade) return el('div', { class: 'ag-pendente' }, el('b', { text: 'Escolha a unidade para agendar.' }));
    const sis = u?.sistemaNome || (u?.sistema === 'nenhum' ? null : 'Trinks');
    const art = sis === 'Avec' ? 'a' : 'o';
    return el('div', { class: 'ag-pendente' },
      el('b', { text: sis ? `Agenda pronta — falta só conectar ${art} ${sis}` : 'Agenda pronta — falta só escolher o sistema de agenda' }),
      el('ul', {}, ...falta.map((f) => el('li', { text: f }))),
      el('p', { text: gestor ? `Preencha em Conexões › Agenda. Assim que salvar, o Agendar e a IA já marcam horário direto ${sis ? (art === 'a' ? 'na ' : 'no ') + sis : 'no sistema escolhido'}.` : 'Peça para a administração preencher em Conexões › Agenda.' }),
      gestor ? el('a', { class: 'botao', href: '/conexoes#agenda', text: 'Conectar', title: 'Abrir Conexões › Agenda' }) : null);
  }

  // ---------------------------------------------------------------- faixa do topo, passos e rodapé (agendar-trinks)
  /** Modelo 1: faixa no topo com a logo do sistema num quadradinho branco, o título e "cliente · unidade". */
  function cabecalho(titulo, comVoltar) {
    const sis = sistemaDaUnidade();
    const quem = st.outra ? (st.outraDados.nome.trim() || 'Outra pessoa') : (st.nome.trim() || nomeConversa());
    const sub = [quem, nomeUnidade(st.unidade)].filter(Boolean).join(' · ');
    return el('header', { class: 'agf-cab' },
      comVoltar ? el('button', { type: 'button', class: 'agf-cab-bt agf-cab-voltar', 'aria-label': st.trilha.length ? 'Voltar' : 'Voltar para a ficha', onclick: () => atras() }, el('span', { html: IC.voltar, style: 'display:grid' })) : null,
      comVoltar ? null : el('span', { class: 'agf-cab-logo', title: sis.nome || null }, logo(sis.tipo, 30) || el('span', { class: 'agf-cab-ic', html: IC.dia, style: 'display:grid' })),
      el('div', { class: 'agf-cab-txt' }, el('h2', { id: 'agf-titulo', tabindex: '-1', text: titulo }), sub ? el('span', { class: 'agf-cab-sub', text: sub }) : null),
      el('button', { type: 'button', class: 'agf-cab-bt', 'aria-label': 'Fechar', onclick: () => dlg.close() }, el('span', { html: IC.x, style: 'display:grid' })));
  }
  /** Modelo 3: barrinha laranja Serviço → Profissional → Dia e hora → Confirmar (cada nome leva ao passo). */
  function passos(atual) {
    const i = PASSOS.findIndex(([p]) => p === atual);
    return el('nav', { class: 'agf-passos', 'aria-label': 'Passos do agendamento' }, ...PASSOS.map(([p, nome], j) => el('button', {
      type: 'button', class: `agf-passo${j < i ? ' agf-feito' : ''}`, 'aria-current': j === i ? 'step' : null, text: nome,
      onclick: () => { if (j !== i) seguir(p, p === 'servico' ? 'busca' : FOCO_DA[atual]); },
    })));
  }
  const diaResumo = (v) => { const d = meioDia(v); return `${maiuscula(DSEM[d.getDay()])} ${d.getDate()}/${d.getMonth() + 1}`; };
  /** "Qua 3/12 · 19:00" / "Progressiva Essencial · R$ 159,90" — ou o que falta, em vermelho. */
  function resumo(faltaTxt) {
    const sv = servicoAtual();
    const l1 = st.data ? diaResumo(st.data) + (st.hora ? ` · ${st.hora}` : '') : '';
    const l2 = sv ? [sv.nome, Number(sv.precoHoje) > 0 ? reais(sv.precoHoje) : ''].filter(Boolean).join(' · ') : '';
    if (faltaTxt) return el('div', { class: 'agf-resumo agf-resumo-falta', id: 'agf-resumo' }, el('b', { text: faltaTxt }), l2 ? el('span', { text: l2 }) : null);
    return el('div', { class: 'agf-resumo', id: 'agf-resumo' }, l1 ? el('b', { text: l1 }) : null, l2 ? el('span', { text: l2 }) : null);
  }
  function rodapePasso(pode, acao, texto = 'Continuar') {
    return el('div', { class: 'rodape' }, resumo(), el('button', { type: 'button', class: 'botao agf-ok', id: 'agf-continuar', disabled: pode ? null : true, text: texto, onclick: acao }));
  }

  // ---------------------------------------------------------------- desenho: ficha (modelo 5)
  /** Nome da profissional pelo id (catálogo; senão o nome que veio nos horários). */
  function nomeProf(id) {
    const p = cat().profs.lista.find((x) => mesmoId(x.id, id));
    if (p) return p.nome;
    for (const h of st.horas.lista) if (mesmoId(h.profissionalId, id)) return h.profissional || '';
    return '';
  }
  /** agendar-fluxo: a linha "Profissional" da ficha: quem é e se está livre no horário escolhido. */
  function linhaProf(pronto) {
    if (!pronto) return { v: 'Aparece depois de conectar', espera: true };
    const escolhida = st.profId ? nomeProf(st.profId) || st.horaProf || 'Profissional escolhida' : '';
    if (!st.hora) return { v: escolhida || 'Qualquer uma', d: 'Escolha o dia e o horário antes para ver quem está livre', espera: !escolhida };
    if (st.profId) return { v: escolhida, d: `Livre às ${st.hora} ✓` };
    return { v: 'Qualquer uma', d: [st.horaProf ? `Fica com ${st.horaProf}, livre às ${st.hora}` : '', st.profSaiu ? `${st.profSaiu} não está livre nesse horário` : ''].filter(Boolean).join(' · ') };
  }
  function desenharFicha() {
    const pronto = agendaPronta();
    const c = cat();
    const sv = servicoAtual();
    const nUni = unidades().length;
    // Serviço
    let lServ;
    if (!pronto) lServ = { v: 'Aparece depois de conectar', espera: true };
    else if (c.servicos.estado === 'carregando' || (!c.servicos.estado && st.unidade)) lServ = { v: 'Buscando serviços…', espera: true };
    else if (c.servicos.estado === 'erro') lServ = { v: 'Não carregou — toque para tentar de novo', d: c.servicos.erro, falta: true };
    else if (sv) lServ = { v: [sv.nome, Number(sv.precoHoje) > 0 ? reais(sv.precoHoje) : ''].filter(Boolean).join(' · '), d: [duracao(sv.duracaoMin), c.servicos.guardadaEm ? `lista de ${hhmmDe(c.servicos.guardadaEm)}` : ''].filter(Boolean).join(' · ') };
    else if (!c.servicos.lista.length) lServ = { v: 'Nenhum serviço disponível nesta unidade', falta: true };
    else lServ = { v: 'Escolher serviço', falta: true };
    // Horário
    let lHora;
    if (!pronto) lHora = { v: 'Aparece depois de conectar', espera: true };
    else if (!st.servicoId) lHora = { v: 'Escolha o serviço antes', falta: true };
    else if (st.hora) lHora = { v: st.hora };
    else if (st.horas.estado === 'carregando') lHora = { v: 'Buscando horários livres…', espera: true };
    else if (st.horas.estado === 'erro') lHora = { v: 'Não consegui conferir os horários agora', d: 'Toque para tentar de novo', falta: true };
    else if (st.horas.estado === 'longe') lHora = { v: 'Esse dia ainda não abriu na agenda', d: `Dá para ver até ${JANELA_DIAS} dias à frente. Toque para trocar o dia`, falta: true };
    else if (horasOk() && !porHora().size) lHora = { v: 'Sem horário livre nesse dia', d: 'Toque para trocar o dia', falta: true }; // só com a consulta OK, recente e vazia
    else lHora = { v: 'Escolher horário', falta: true };
    // Profissional (agendar-fluxo: por último; diz se está livre no horário escolhido)
    const lProf = linhaProf(pronto);
    const lCli = linhaCliente();
    const falta = faltando();
    const permitido = st.podeEnviar;
    const sis = sistemaDaUnidade();
    const chave = el('button', { type: 'button', class: 'agf-linha', role: 'switch', 'aria-checked': String(st.confirmar && permitido), 'aria-disabled': permitido ? null : 'true', id: 'agf-confirmar',
      onclick: permitido ? () => { st.confirmar = !st.confirmar; desenhar(); $('agf-confirmar')?.focus({ preventScroll: true }); } : null },
    el('span', { class: 'agf-ic', html: IC.zap }),
    el('span', { class: 'agf-txt' }, el('span', { class: 'agf-v', text: 'Mandar confirmação no WhatsApp' }), el('span', { class: 'agf-d', text: permitido ? `para a ${nomeConversa()}${st.outra ? ' (com o horário da outra pessoa)' : ''}` : 'Você não tem permissão para responder clientes' })),
    el('span', { class: 'agf-chave', 'aria-hidden': 'true' }));

    por(
      cabecalho(st.outra ? 'Agendar para outra pessoa' : 'Agendar'),
      pronto ? null : caixaPendente(),
      pronto ? cartaoIa() : null,
      pronto ? faixaLimite() : null,
      faixaJaTem(),
      el('div', { class: 'agf-sec' }, el('span', { text: 'Agendamento' }),
        sis.nome ? el('span', { class: 'agf-selo', title: `O horário é marcado direto ${noSistema(sis.nome)}` }, logo(sis.tipo, 18), el('span', { text: noSistema(sis.nome) })) : null),
      el('div', { class: 'agf-ficha' },
        linha({ id: 'agf-l-cliente', ic: IC.cliente, k: st.outra ? 'Outra pessoa' : 'Cliente', ...lCli, s: 'trocar', falta: !clienteOk() && !lCli.espera, onclick: () => abrirPasso('cliente') }),
        nUni > 1 || !st.unidade ? linha({ id: 'agf-l-unidade', ic: IC.unidade, k: 'Unidade', v: nomeUnidade(st.unidade) || 'Escolher unidade', falta: !st.unidade, ia: st.ia.has('unidade'), onclick: () => abrirPasso('unidade') }) : null,
        linha({ id: 'agf-l-servico', ic: IC.servico, k: 'Serviço', ...lServ, ia: st.ia.has('servico') && Boolean(sv), desligada: !pronto, onclick: () => { if (c.servicos.estado === 'erro') { void carregarLista('servicos', true); } abrirPasso('servico', 'busca'); } }),
        linha({ id: 'agf-l-dia', ic: IC.dia, k: 'Dia', v: st.data ? diaLongo(st.data) : 'Escolher dia', falta: !st.data, ia: st.ia.has('data'), desligada: !pronto, onclick: () => abrirPasso('diahora') }),
        linha({ id: 'agf-l-hora', ic: IC.hora, k: 'Horário', ...lHora, ia: st.ia.has('hora') && Boolean(st.hora), desligada: !pronto, onclick: () => { if (!st.servicoId) return abrirPasso('servico', 'busca'); if (st.horas.estado === 'erro') void carregarHoras(true); abrirPasso('diahora'); } }),
        linha({ id: 'agf-l-prof', ic: IC.prof, k: 'Profissional', ...lProf, desligada: !pronto, onclick: () => { if (c.profs.estado === 'erro') void carregarLista('profs', true); if (!st.servicoId) return abrirPasso('servico', 'busca'); abrirPasso(st.hora ? 'prof' : 'diahora'); } })),
      el('div', { class: 'agf-ficha' }, chave),
      st.erro ? el('div', { class: 'agf-erro', role: 'alert', text: st.erro }) : null,
      el('div', { class: 'rodape' },
        pronto ? resumo(falta.length ? `Falta: ${juntar(falta)}` : '') : null,
        pronto ? el('button', { type: 'submit', class: 'botao agf-ok', id: 'agf-ok', value: 'ok', disabled: falta.length || st.enviando ? true : null, text: st.enviando ? 'Agendando…' : 'Agendar' })
          : el('button', { type: 'button', class: 'botao leve', text: 'Fechar', onclick: () => dlg.close() })));
  }

  // ---------------------------------------------------------------- desenho: passo a passo (modelo 3)
  function estadoLista(c, oque, recarregar) {
    if (c.estado === 'carregando' || !c.estado) return el('div', { class: 'agf-estado', 'aria-live': 'polite', text: `Buscando ${oque}…` });
    if (c.estado === 'erro') return el('div', { class: 'agf-estado agf-mal', role: 'alert' }, el('span', { text: c.erro }), el('button', { type: 'button', class: 'agf-mini', text: 'Tentar de novo', onclick: recarregar }));
    return null;
  }
  /** Lista com busca (a partir de 3 letras), os mais marcados primeiro e só `max` à vista; `item` desenha cada opção. */
  function paginaLista({ titulo, passo, classe, tipo, tipoUsados, c, oque, placeholder, vazio, valor, qualquer, max = MAX, item, escolher, recarregar, rodape, inicial, maxBusca, rotuloInicial }) {
    const cab = [cabecalho(titulo, true), passos(passo)];
    const espera = estadoLista(c, oque, recarregar);
    if (espera) { por(cab, espera, rodape); return; }
    const campo = el('input', { type: 'search', id: 'agf-busca', placeholder, 'aria-label': placeholder, autocomplete: 'off', autocapitalize: 'off', spellcheck: 'false', enterkeyhint: 'search', value: st.termo });
    const lista = el('div', { class: classe, role: 'listbox', 'aria-label': titulo, id: 'agf-opcoes' });
    const nota = el('div', { class: 'agf-nota', 'aria-live': 'polite' });
    const secao = inicial ? el('div', { class: 'agf-sec', id: 'agf-sec-lista' }, el('span', { text: '' })) : null;
    const verTodos = inicial ? el('button', { type: 'button', class: 'agf-link agf-ver-todos', id: 'agf-ver-todos', onclick: () => { st.verTodos = !st.verTodos; st.termo = ''; campo.value = ''; desenharLista(); } }) : null;
    function desenharLista() {
      let f;
      if (inicial && semAcento(st.termo).length < MIN_BUSCA) {
        // agendar-servicos: sem busca, só os em destaque (ou todos, em ordem alfabética, com "Ver todos")
        const todos = c.lista.slice().sort((a, b) => a.nome.localeCompare(b.nome, 'pt-BR'));
        const l = st.verTodos ? todos : inicial(c.lista);
        f = { lista: l, total: c.lista.length, achados: c.lista.length, buscou: false, mostrados: l.length };
      } else f = filtrar(c.lista, tipo, tipoUsados, inicial ? (maxBusca || max) : max);
      if (secao) { secao.hidden = f.buscou; secao.firstChild.textContent = st.verTodos ? `Todos os serviços (${f.total})` : (rotuloInicial || 'Mais escolhidos'); }
      if (verTodos) { verTodos.hidden = f.buscou || f.total <= (f.mostrados ?? 0) && !st.verTodos; verTodos.textContent = st.verTodos ? 'Mostrar só os mais escolhidos' : `Ver todos os ${f.total} serviços`; }
      const ops = [];
      if (qualquer && !f.buscou) ops.push({ id: '', nome: qualquer });
      // o escolhido aparece sempre (mesmo fora dos que cabem)
      const atual = c.lista.find((x) => String(x.id) === String(valor));
      if (atual && !f.buscou && !f.lista.includes(atual)) { f.lista = [atual, ...f.lista]; if (!inicial && f.lista.length > max) f.lista.pop(); }
      ops.push(...f.lista);
      lista.hidden = !ops.length;
      lista.replaceChildren(...ops.map((it) => {
        const b = item(it, String(it.id) === String(valor ?? ''));
        b.setAttribute('role', 'option');
        b.classList.add('agf-escolha');
        b.addEventListener('click', () => escolher(it.id === '' ? null : it));
        b.addEventListener('keydown', (e) => {
          if (e.key === 'ArrowDown' || e.key === 'ArrowRight') { e.preventDefault(); b.nextElementSibling?.focus(); }
          if (e.key === 'ArrowUp' || e.key === 'ArrowLeft') { e.preventDefault(); (b.previousElementSibling || (campo.isConnected ? campo : null))?.focus(); }
        });
        return b;
      }));
      let t = '';
      const maxB = inicial ? (maxBusca || max) : max;
      if (!f.total) t = vazio;
      else if (f.buscou && !f.achados) t = `Nada com “${st.termo.trim()}”. Tente outra palavra.`;
      else if (f.buscou && f.achados > maxB) t = `Mais ${f.achados - maxB} — continue digitando.`;
      else if (inicial && !f.buscou) t = st.verTodos || f.total <= f.mostrados ? '' : semAcento(st.termo).length ? `Digite ${MIN_BUSCA} letras para buscar entre os ${f.total}.` : `Não está aqui? Busque acima ou veja todos.`;
      else if (!f.buscou && f.total > max) t = semAcento(st.termo).length ? `Digite ${MIN_BUSCA} letras para buscar entre os ${f.total}.` : `${temHistorico(tipo, tipoUsados) ? 'Os mais marcados aqui' : 'Os primeiros em ordem alfabética'}. Busque para ver os outros ${f.total - max}.`;
      nota.textContent = t; nota.hidden = !t;
    }
    campo.addEventListener('input', () => { st.termo = campo.value; desenharLista(); });
    campo.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') { e.preventDefault(); const p = filtrar(c.lista, tipo, tipoUsados, max).lista[0]; if (p && semAcento(st.termo).length >= MIN_BUSCA) escolher(p); }
      else if (e.key === 'ArrowDown') { e.preventDefault(); lista.querySelector('.agf-escolha')?.focus(); }
    });
    por(cab,
      c.lista.length > max || inicial ? el('label', { class: 'agf-busca' }, el('span', { html: IC.lupa, style: 'display:grid' }), campo) : null,
      secao, lista, nota, verTodos, notaGuardada(c), rodape);
    desenharLista();
  }

  /** Serviço em cartão: nome, duração e preço (o escolhido com borda laranja). */
  function cartaoServico(s, escolhido, extra) {
    return el('button', { type: 'button', class: 'agf-cartao', 'aria-selected': String(escolhido) },
      el('span', { class: 'agf-cartao-txt' }, el('b', {}, ...realce(s.nome)),
        el('small', {}, extra ? el('span', { text: extra }) : duracao(s.duracaoMin) ? el('span', { text: duracao(s.duracaoMin) }) : null,
          escolhido && st.ia.has('servico') ? el('span', { class: 'agf-ia', text: '✦ IA', title: 'A IA tirou da conversa' }) : null)),
      Number(s.precoHoje) > 0 ? el('span', { class: 'agf-preco', text: reais(s.precoHoje) }) : null);
  }
  function paginaServico() {
    const depois = () => seguir(horaFalta() ? 'diahora' : 'ficha', 'agf-l-servico');
    paginaLista({
      titulo: 'Escolha o serviço', passo: 'servico', classe: 'agf-cartoes', tipo: 'servico', tipoUsados: 'servicos', c: cat().servicos, oque: 'serviços', placeholder: 'Buscar outro serviço',
      vazio: 'Nenhum serviço disponível nesta unidade.', valor: st.servicoId,
      inicial: destaquesServico, maxBusca: 8, rotuloInicial: 'Mais escolhidos',
      item: (s, sel) => cartaoServico(s, sel),
      recarregar: () => void carregarLista('servicos', true),
      rodape: rodapePasso(Boolean(st.servicoId), depois),
      escolher: (s) => {
        if (!s) return;
        st.mexeu.add('servico'); st.ia.delete('servico');
        if (String(s.id) !== String(st.servicoId)) { st.servicoId = String(s.id); const h = st.hora; limparHora(); if (h) { st.desejo.hora = h; st.desejo.horaIa = st.ia.has('hora'); } }
        lembrar('servico', s.nome);
        void carregarHoras();
        depois(); // falta horário: segue para dia e hora; senão volta para a ficha
      },
    });
  }
  const iniciais = (nome) => { const p = String(nome || '').trim().split(/\s+/).filter(Boolean); return ((p[0]?.[0] || '') + (p.length > 1 ? p[p.length - 1][0] : '')).toUpperCase() || '?'; };
  function paginaProf() {
    const cab = [cabecalho('Escolha a profissional', true), passos('prof')];
    /* agendar-fluxo (dono 01/12): a profissional vem por último. Sem horário ainda, não tem como dizer quem está livre. */
    if (!st.hora) {
      por(cab,
        el('div', { class: 'agf-estado' }, el('span', { text: st.servicoId ? 'Escolha o dia e o horário antes. Aí aparecem só as profissionais livres nesse horário.' : 'Escolha o serviço, o dia e o horário antes. Aí aparecem só as profissionais livres.' }),
          el('button', { type: 'button', class: 'agf-mini', text: st.servicoId ? 'Escolher dia e horário' : 'Escolher serviço', onclick: () => (st.servicoId ? seguir('diahora') : seguir('servico', 'busca')) })),
        rodapePasso(false, () => {}));
      return;
    }
    // Só as livres no dia + horário escolhidos (os horários do dia já vêm de todas as profissionais).
    const livres = opcoesDaHora(st.hora).map((o) => ({ id: String(o.profissionalId), nome: nomeProf(o.profissionalId) || o.profissional || 'Profissional' }));
    const ocupadas = cat().profs.lista.filter((p) => !livres.some((x) => mesmoId(x.id, p.id))).length;
    const curto = (n) => { const pn = primeiroNome(n); const p = String(n).trim().split(/\s+/); return livres.filter((x) => primeiroNome(x.nome) === pn).length > 1 && p.length > 1 ? `${pn} ${p[p.length - 1][0]}.` : pn; };
    const quando = `${diaCurto(st.data)} às ${st.hora}`;
    const c = { estado: st.horas.estado, lista: livres, erro: st.horas.erro, em: Date.now() };
    paginaLista({
      titulo: 'Escolha a profissional', passo: 'prof', classe: 'agf-bolas', tipo: 'prof', tipoUsados: 'profissionais', c, oque: 'quem está livre', placeholder: 'Buscar profissional',
      vazio: `Ninguém livre ${quando}. Volte e escolha outro horário.`, valor: st.profId, qualquer: 'Qualquer uma', max: MAX_BOLAS,
      item: (p, sel) => el('button', { type: 'button', class: 'agf-bola', 'aria-selected': String(sel), 'aria-label': p.id === '' ? `Qualquer uma (${livres.length} livre${livres.length > 1 ? 's' : ''} ${quando})` : `${p.nome}, livre ${quando}`, title: p.id === '' ? 'Qualquer uma' : p.nome },
        p.id === '' ? el('i', { html: IC.grupo }) : el('i', { text: iniciais(p.nome) }), el('span', { class: p.id === '' ? 'agf-bola-qq' : null, text: p.id === '' ? 'Qualquer uma' : curto(p.nome) }),
        el('small', { class: 'agf-bola-livre', text: p.id === '' ? `${livres.length} livre${livres.length > 1 ? 's' : ''}` : 'livre ✓' })),
      recarregar: () => void carregarHoras(true),
      rodape: el('div', {},
        st.profSaiu ? el('div', { class: 'agf-nota', text: `${st.profSaiu} não está livre ${quando}.` }) : null,
        !st.profId && st.horaProf ? el('div', { class: 'agf-nota', text: `Com “Qualquer uma”, o horário fica com ${st.horaProf}.` }) : null,
        ocupadas ? el('div', { class: 'agf-nota', text: `${ocupadas} ${ocupadas > 1 ? 'profissionais' : 'profissional'} sem horário livre ${quando} não aparece${ocupadas > 1 ? 'm' : ''} aqui.` }) : null,
        rodapePasso(true, () => seguir('ficha', 'agf-l-prof'))),
      escolher: (p) => {
        st.profSaiu = '';
        if (p) { lembrar('prof', p.nome); st.profId = String(p.id); } else st.profId = '';
        escolherHora(st.hora); // "Qualquer uma": fica com uma livre nesse horário
        seguir('ficha', 'agf-l-prof');
      },
    });
  }
  function paginaUnidade() {
    por(cabecalho('Unidade', true), el('div', { class: 'agf-lista', role: 'listbox', 'aria-label': 'Unidade' }, ...unidades().map((u) => el('button', {
      type: 'button', class: 'agf-opcao', role: 'option', 'aria-selected': String(u.id === st.unidade),
      onclick: () => { st.ia.delete('unidade'); trocarUnidade(u.id); voltar('agf-l-unidade'); },
    }, el('span', { text: u.nome })))));
  }
  /** agendar-fluxo (dono 01/12: "Deixe apenas a agenda"): o calendário do mês, sempre à vista, é o único seletor de dia.
   *  ‹ › trocam o mês; dias passados apagados; hoje com contorno; o escolhido cheio. Pontinho = dia que já se sabe que
   *  tem horário livre (dias já consultados nesta folha; nenhuma chamada nova); riscado = já se sabe que não tem. */
  function calendario(escolherDia) {
    const mesVisto = st.calMes || (st.data || hoje()).slice(0, 7);
    const [a, m] = mesVisto.split('-').map(Number);
    const primeiro = new Date(a, m - 1, 1, 12);
    const diasNoMes = new Date(a, m, 0, 12).getDate();
    const mudar = (n) => { const d = new Date(a, m - 1 + n, 1, 12); st.calMes = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`; desenhar(); };
    const titulo = maiuscula(primeiro.toLocaleDateString('pt-BR', { month: 'long', year: 'numeric' }));
    /* agendar-servicos: só o que foi conferido há pouco, com a consulta OK (ver carregarHoras); o resto fica neutro */
    const visto = (v) => { if (foraDaJanela(v)) return undefined; const x = st.diasVistos.get([st.unidade, st.servicoId, v].join('|')); return x && Date.now() - x.em < VISTO_VALE ? x.n : undefined; };
    let temLivre = false, temLotado = false;
    const cels = [];
    for (let i = 0; i < primeiro.getDay(); i++) cels.push(el('span', { 'aria-hidden': 'true' }));
    for (let d = 1; d <= diasNoMes; d++) {
      const v = `${a}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
      const passado = v < hoje();
      const n = passado ? undefined : visto(v);
      if (n > 0) temLivre = true; else if (n === 0) temLotado = true;
      const rotulo = [diaLongo(v), v === hoje() ? 'hoje' : '', n > 0 ? 'tem horário livre' : n === 0 ? 'sem horário livre' : ''].filter(Boolean).join(', ');
      cels.push(el('button', {
        type: 'button', class: `agf-cal-dia${v === st.data ? ' sel' : ''}${v === hoje() ? ' hoje' : ''}${n > 0 ? ' livre' : n === 0 ? ' lotado' : ''}`, id: `agf-cal-${v}`, 'data-dia': v,
        disabled: passado ? true : null, 'aria-pressed': String(v === st.data), 'aria-current': v === hoje() ? 'date' : null, 'aria-label': rotulo, text: String(d), onclick: () => escolherDia(v),
      }, v === st.data && st.ia.has('data') ? el('span', { class: 'agf-ia', text: '✦', 'aria-hidden': 'true' }) : null));
    }
    const grade = el('div', { class: 'agf-cal-grade' }, ...['D', 'S', 'T', 'Q', 'Q', 'S', 'S'].map((x) => el('small', { text: x, 'aria-hidden': 'true' })), ...cels);
    // teclado: setas andam pelos dias do mês à vista
    grade.addEventListener('keydown', (e) => {
      const passo = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 }[e.key]; if (!passo) return;
      const atual = e.target.closest?.('.agf-cal-dia'); if (!atual) return;
      const d = meioDia(atual.dataset.dia); d.setDate(d.getDate() + passo);
      const alvo = $(`agf-cal-${iso(d)}`);
      if (alvo && !alvo.disabled) { e.preventDefault(); alvo.focus(); }
    });
    return el('div', { class: 'agf-cal', role: 'group', 'aria-label': `Calendário, ${titulo}` },
      el('div', { class: 'agf-cal-topo' },
        el('button', { type: 'button', class: 'agf-cal-nav', id: 'agf-cal-ant', 'aria-label': 'Mês anterior', disabled: mesVisto <= hoje().slice(0, 7) ? true : null, onclick: () => mudar(-1) }, el('span', { html: IC.voltar, style: 'display:grid' })),
        el('b', { text: titulo, 'aria-live': 'polite' }),
        el('button', { type: 'button', class: 'agf-cal-nav', id: 'agf-cal-prox', 'aria-label': 'Próximo mês', onclick: () => mudar(1) }, el('span', { html: IC.seta, style: 'display:grid' }))),
      grade,
      temLivre || temLotado ? el('div', { class: 'agf-cal-leg' }, temLivre ? el('span', {}, el('i'), 'Tem horário livre') : null, temLotado ? el('span', { text: 'Riscado: conferido agora, sem horário livre' }) : null) : null);
  }
  function paginaDiaHora() {
    const sv = servicoAtual();
    const partes = [cabecalho('Escolha dia e horário', true), passos('diahora')];
    if (sv) {
      const extra = duracao(sv.duracaoMin);
      const card = cartaoServico(sv, true, extra);
      card.classList.add('agf-escolhido'); card.removeAttribute('aria-selected'); card.id = 'agf-dh-servico';
      card.setAttribute('aria-label', `${sv.nome}${extra ? `, ${extra}` : ''}. Toque para trocar o serviço`);
      card.addEventListener('click', () => seguir('servico', 'busca'));
      partes.push(card);
    }
    const escolherDia = (v) => {
      if (!v || v < hoje()) return;
      st.mexeu.add('data'); st.ia.delete('data');
      if (v !== st.data) { st.data = v; const h = st.hora; limparHora(); if (h) { st.desejo.hora = h; st.desejo.horaIa = st.ia.has('hora'); } }
      st.calMes = v.slice(0, 7);
      desenhar(); void carregarHoras();
    };
    partes.push(calendario(escolherDia));
    // o que a IA entendeu sobre o horário
    const s = st.sug;
    const sit = situacaoPedida();
    if (s?.hora && hhmm(s.hora) >= '06:00' && !st.outra && sit && sit !== 'sem-servico') { // dono 01/12: "01:00" lido errado não aparece
      if (sit === 'outro-dia') {
        partes.push(el('div', { class: 'agf-ia-nota agf-ia-passo' }, el('span', { class: 'agf-ia', text: '✦ IA' }), el('span', { text: ` Ela pediu ${s.hora} em ${diaCurto(s.data)}.` }),
          s.data >= hoje() ? el('button', { type: 'button', class: 'agf-mini', text: 'Ver esse dia', onclick: () => { st.data = s.data; st.calMes = null; limparHora(); st.ia.add('data'); st.mexeu.delete('hora'); st.desejo.hora = s.hora; st.desejo.horaIa = true; desenhar(); void carregarHoras(); } }) : null));
      } else {
        partes.push(el('div', { class: `agf-ia-nota agf-ia-passo${sit === 'ocupado' ? ' agf-ocupado' : ''}` }, el('span', { class: 'agf-ia', text: '✦ IA' }), el('span', { text: ` Ela pediu ${s.hora}` }),
          sit === 'livre' ? el('span', { class: 'agf-livre', text: ' · livre ✓' }) : sit === 'ocupado' ? el('span', { text: ' · ocupado nesse dia. Escolha outro horário.' }) : el('i', { text: ' · conferindo…' })));
      }
    }
    // horários do dia escolhido: de qualquer profissional (a profissional vem no próximo passo)
    const certo = sv && horasOk();
    const m = certo ? porHora() : null;
    if (st.data) partes.push(el('div', { class: 'agf-dia-esc', id: 'agf-dia-esc' }, el('span', { text: diaLongo(st.data) }), m ? el('small', { text: m.size ? `${m.size} horário${m.size > 1 ? 's' : ''} livre${m.size > 1 ? 's' : ''}` : '' }) : null));
    if (!sv) partes.push(el('div', { class: 'agf-estado' }, el('span', { text: 'Escolha o serviço para ver os horários livres.' }), el('button', { type: 'button', class: 'agf-mini', text: 'Escolher serviço', onclick: () => seguir('servico', 'busca') })));
    else if (st.horas.estado === 'longe') partes.push(el('div', { class: 'agf-estado', role: 'status' }, el('b', { text: 'Esse dia ainda não abriu na agenda.' }), el('span', { text: `Dá para ver os horários até ${JANELA_DIAS} dias à frente. Escolha um dia mais perto.` })));
    else if (st.horas.estado === 'erro') {
      /* agendar-servicos (dono 01/12): falhou ou está no limite: NÃO é "sem horário" */
      const ate = st.horas.ate ? hhmmDe(st.horas.ate) : '';
      const motivo = st.horas.limite ? `${sistemaDaUnidade().nome ? `O ${sistemaDaUnidade().nome}` : 'O sistema de agenda'} está no limite de consultas${ate ? ` até ${ate}` : ' agora'}. Os horários podem estar livres.` : st.horas.erro;
      partes.push(el('div', { class: 'agf-estado agf-mal', role: 'alert', id: 'agf-horas-erro' }, el('b', { text: 'Não consegui conferir os horários agora' }), motivo ? el('span', { text: motivo }) : null,
        el('button', { type: 'button', class: 'agf-mini', id: 'agf-horas-de-novo', text: 'Tentar de novo', onclick: () => void carregarHoras(true) })));
    } else if (!certo) partes.push(el('div', { class: 'agf-estado', 'aria-live': 'polite', text: 'Buscando horários livres…' }));
    else {
      const horas = [...m.keys()].sort();
      const pedida = s?.hora && !st.outra && (!s.data || s.data === st.data) ? hhmm(s.hora) : '';
      if (!horas.length) partes.push(el('div', { class: 'agf-estado', text: 'Sem horário livre nesse dia. Escolha outro dia no calendário.' }));
      const turnos = [['Manhã', (h) => h < '12:00'], ['Tarde', (h) => h >= '12:00' && h < '18:00'], ['Noite', (h) => h >= '18:00']];
      for (const [nome, cabe] of turnos) {
        const hs = horas.filter(cabe); if (!hs.length) continue;
        partes.push(el('div', { class: 'agf-turno', text: nome }), el('div', { class: 'agf-grade', role: 'group', 'aria-label': nome }, ...hs.map((h) => el('button', {
          type: 'button', class: `agf-hora${h === pedida ? ' agf-pedida' : ''}`, id: `agf-h-${h.replace(':', '')}`, 'aria-pressed': String(h === st.hora), 'aria-label': h === pedida ? `${h}, o horário que ela pediu` : h,
          onclick: () => {
            st.mexeu.add('hora'); st.ia.delete('hora'); st.desejo.hora = '';
            escolherHora(h);
            seguir('prof'); // agendar-fluxo: depois do horário, quem está livre nele
          },
        }, h, h === pedida ? el('span', { class: 'agf-ia', text: '✦', 'aria-hidden': 'true' }) : null))));
      }
    }
    partes.push(rodapePasso(Boolean(st.hora), () => seguir('prof')));
    por(...partes);
  }
  // ---------------------------------------------------------------- agendar-cliente: quem é a cliente
  /* dono 01/12: "não consigo buscar cliente pelo número e ele não busca sozinho". Ao abrir, a Sintonia procura pelo
     telefone e pelo nome da conversa (base local primeiro; o Trinks só se precisar) e mostra no topo do passo:
     encontrada ("É ela", já escolhida quando o telefone bate), várias (lista curta com o porquê) ou cliente nova (aí sim
     o cadastro, que só é criado ao confirmar). Campo "Buscar por telefone ou nome" com resultado enquanto digita. */
  const MOTIVO = { vinculo: 'usada antes nesta conversa', ja_agendou: 'já agendou por esta conversa', mesmo_telefone: 'mesmo telefone', nome_igual: 'mesmo nome', nome_parecido: 'nome parecido' };
  const FORTES = new Set(['vinculo', 'ja_agendou', 'mesmo_telefone']);
  const cliUrl = (q) => `/api/conversas/${encodeURIComponent(st.id)}/agenda-cliente?${new URLSearchParams({ unidade: st.unidade, ...(q || {}) })}`;
  const telConversa = () => String(ui()?.estado?.detalhe?.conversa?.telefone || '');
  function telBonito(t) {
    const d = String(t || '').replace(/\D/g, '');
    const n = d.startsWith('55') && d.length >= 12 ? d.slice(2) : d;
    if (n.length === 11) return `(${n.slice(0, 2)}) ${n.slice(2, 7)}-${n.slice(7)}`;
    if (n.length === 10) return `(${n.slice(0, 2)}) ${n.slice(2, 6)}-${n.slice(6)}`;
    return t || '';
  }
  const dataBr = (v) => (v ? `${v.slice(8, 10)}/${v.slice(5, 7)}${v.slice(0, 4) !== String(new Date().getFullYear()) ? '/' + v.slice(2, 4) : ''}` : '');
  async function buscarCliente(forcar) {
    if (!st.id || !st.unidade || !agendaPronta()) { st.cli = { chave: '', estado: '', res: null, erro: '' }; return; }
    const chave = `${st.id}|${st.unidade}`;
    if (!forcar && st.cli.chave === chave && (st.cli.estado === 'carregando' || st.cli.estado === 'ok')) return;
    st.cli = { chave, estado: 'carregando', res: null, erro: '' };
    if (st.escolha?.auto || forcar) st.escolha = null;
    desenhar();
    try {
      const { j } = await pedir(cliUrl());
      if (st.cli.chave !== chave) return;
      st.cli = { chave, estado: 'ok', res: j, erro: '' };
      escolherAuto(j);
    } catch (x) {
      if (st.cli.chave !== chave) return;
      st.cli = { chave, estado: 'erro', res: null, erro: fraseErro(x, 'o cadastro da cliente') };
    }
    desenhar();
  }
  /**
   * dono 01/12 ("tem que ter o processo que mostra se achou a cliente ou não"): conversa sem unidade: procura o telefone
   * dela em todas as unidades. Achou numa: a unidade passa a ser essa e o cadastro já vem escolhido. Não achou: avisa e
   * pede a unidade para cadastrar como cliente nova.
   */
  async function buscarNasUnidades() {
    if (!st.id || st.unidade || st.cliTodas) return;
    const us = unidades();
    if (!us.length) return;
    const id = st.id;
    st.cliTodas = { estado: 'carregando', erros: 0 };
    desenhar();
    for (const u of us) {
      try {
        const url = `/api/conversas/${encodeURIComponent(id)}/agenda-cliente?${new URLSearchParams({ unidade: u.id })}`;
        const { j } = await pedir(url);
        if (st.id !== id || st.unidade) return;
        if (j?.escolhidaId != null || (j?.situacao === 'encontrada' && j.candidatas?.length)) {
          st.cliTodas = { estado: 'achou', unidade: u.nome };
          trocarUnidade(u.id, false); // busca de novo nessa unidade e já escolhe o cadastro
          desenhar();
          return;
        }
      } catch { st.cliTodas.erros++; }
    }
    if (st.id !== id || st.unidade) return;
    st.cliTodas = { estado: 'nenhuma', erros: st.cliTodas.erros, nomes: us.map((u) => u.nome) };
    desenhar();
  }

  /** Telefone exato (ou vínculo) já vem escolhido; cliente nova conferida já começa o cadastro. Nome sozinho, nunca. */
  function escolherAuto(r) {
    if (st.escolha && !st.escolha.auto) return; // a atendente já escolheu
    const c = r.escolhidaId != null ? r.candidatas.find((x) => x.id === r.escolhidaId) : null;
    if (c) st.escolha = { tipo: 'existente', id: c.id, nome: c.nome || '', tel: c.telefone || '', auto: true };
    else if (r.situacao === 'nova') { st.escolha = { tipo: 'nova', auto: true, conferido: true, mesmoTel: false }; preencherNova(); }
    else st.escolha = null;
  }
  const mesmoTelEm = (r) => Boolean(r?.candidatas?.some((c) => c.motivos.includes('mesmo_telefone')));
  /** O que a linha "Cliente" da ficha mostra. */
  function linhaCliente() {
    const sis = sistemaDaUnidade().nome || 'sistema de agenda';
    const no = noSistema(sis);
    if (st.outra) {
      const e = st.outraEscolha;
      if (e?.tipo === 'existente') return { v: e.nome || 'Cadastro sem nome', d: `Cadastro ${no} ✓${e.tel ? ` · ${e.tel}` : ''} · conversa da ${nomeConversa()}` };
      if (e?.tipo === 'nova') return { v: st.outraDados.nome.trim() || 'Nome da outra pessoa', d: `Cliente nova · cadastro criado ao agendar · conversa da ${nomeConversa()}` };
      return { v: 'Quem é a outra pessoa?', d: 'Busque por telefone ou nome' };
    }
    const e = st.escolha;
    if (e?.tipo === 'existente') return { v: e.nome || st.nome || 'Cadastro sem nome', d: `Cadastro ${no} ✓${e.tel ? ` · ${e.tel}` : ''}` };
    if (e?.tipo === 'nova') return { v: st.nome.trim() || 'Nome da cliente', d: 'Cliente nova · cadastro criado ao agendar' };
    const c = st.cli;
    if (c.estado === 'carregando') return { v: st.nome.trim() || 'Cliente', d: 'Conferindo o cadastro…', espera: true };
    if (c.estado === 'ok' && c.res?.situacao === 'varias') return { v: st.nome.trim() || 'Cliente', d: 'Mais de um cadastro possível — toque para escolher' };
    if (c.estado === 'ok' && c.res?.situacao === 'nao_conferida') return { v: st.nome.trim() || 'Cliente', d: 'Não deu para conferir o cadastro — toque para ver' };
    return { v: st.nome.trim() || 'Nome da cliente', d: '' };
  }
  const iniciaisCli = (nome) => { const p = String(nome || '').trim().split(/\s+/).filter(Boolean); return ((p[0]?.[0] || '') + (p.length > 1 ? p[p.length - 1][0] : '')).toUpperCase() || '?'; };
  /** Uma candidata: nome, telefone mascarado, visitas, por que apareceu e o botão "É ela". */
  function linhaCandidata(c, sel, escolher) {
    const info = [c.telefone, c.visitas ? `${c.visitas} visita${c.visitas > 1 ? 's' : ''} no ano` : ''].filter(Boolean).join(' · ');
    const ultima = c.ultimaVisita ? `Última visita em ${dataBr(c.ultimaVisita)}` : '';
    return el('div', { class: `agf-cand${sel ? ' agf-cand-sel' : ''}` },
      el('i', { text: iniciaisCli(c.nome), 'aria-hidden': 'true' }),
      el('span', { class: 'agf-cand-txt' }, el('b', { text: c.nome || 'Cadastro sem nome' }), info ? el('small', { text: info }) : null, ultima ? el('small', { text: ultima }) : null,
        el('span', { class: 'agf-chips' }, ...c.motivos.map((m) => el('span', { class: `agf-chip${FORTES.has(m) ? ' agf-chip-forte' : ''}`, text: MOTIVO[m] || m })))),
      el('button', { type: 'button', class: 'agf-eela', 'aria-pressed': String(sel), 'aria-label': `É ela: ${c.nome || 'cadastro sem nome'}`, onclick: () => escolher(c) },
        sel ? el('span', { html: IC.ok, style: 'display:grid' }) : null, el('span', { text: 'É ela' })));
  }
  /** O cartão do topo: encontrada / várias / nova / não deu para conferir / procurando. */
  function cartaoAchado(r, { selId, escolher, nova, procurando, outra }) {
    const sis = r?.sistemaNome || sistemaDaUnidade().nome || 'sistema de agenda';
    const no = noSistema(sis);
    if (procurando) return el('div', { class: 'agf-achado agf-buscando', role: 'status' }, el('div', { class: 'agf-achado-t' }, el('span', { html: IC.lupa, style: 'display:grid' }), el('span', { text: procurando })));
    if (!r) return null;
    const cands = r.candidatas || [];
    const lista = cands.length ? el('div', { class: 'agf-cands', role: 'list' }, ...cands.map((c) => linhaCandidata(c, c.id === selId, escolher))) : null;
    const linkNova = nova ? el('button', { type: 'button', class: 'agf-link agf-link-nova', text: cands.length ? (outra ? 'Não é nenhuma — cadastrar nova pessoa' : 'Não é nenhuma — cadastrar como cliente nova') : 'Cadastrar cliente nova', onclick: () => nova(mesmoTelEm(r)) }) : null;
    if (r.situacao === 'encontrada') {
      return el('section', { class: 'agf-achado agf-ok-cli', 'aria-label': 'Cliente encontrada' },
        el('div', { class: 'agf-achado-t' }, el('span', { html: IC.ok, style: 'display:grid' }), el('span', { text: `Cliente encontrada ${no}` })),
        el('div', { class: 'agf-achado-s', text: 'O agendamento usa este cadastro (não cria outro).' }), lista, linkNova);
    }
    if (r.situacao === 'varias') {
      const so1 = cands.length === 1;
      return el('section', { class: 'agf-achado agf-varias', 'aria-label': 'Cadastros possíveis' },
        el('div', { class: 'agf-achado-t' }, el('span', { html: IC.grupo, style: 'display:grid' }), el('span', { text: so1 ? `Achei um cadastro parecido ${no}` : `Achei ${cands.length} cadastros possíveis ${no}` })),
        el('div', { class: 'agf-achado-s', text: so1 ? 'O telefone não bate: confira se é ela antes de usar.' : 'Toque em “É ela” no cadastro certo.' }),
        r.aviso ? el('div', { class: 'agf-achado-s', text: r.aviso }) : null, lista, linkNova);
    }
    if (r.situacao === 'nova') {
      return el('section', { class: 'agf-achado agf-nova-cli', 'aria-label': 'Cliente nova' },
        el('div', { class: 'agf-achado-t' }, el('span', { html: IC.cliente, style: 'display:grid' }), el('span', { text: outra ? 'Cliente nova — não encontrei cadastro com este telefone ou nome' : 'Cliente nova — não encontrei cadastro com este telefone ou nome' })),
        el('div', { class: 'agf-achado-s', text: `O cadastro ${no} só é criado quando você confirmar o agendamento.` }), outra ? linkNova : null);
    }
    if (r.situacao === 'nao_conferida') {
      return el('section', { class: 'agf-achado agf-aviso-cli', role: 'status', 'aria-label': 'Cadastro não conferido' },
        el('div', { class: 'agf-achado-t' }, el('span', { html: IC.hora, style: 'display:grid' }), el('span', { text: r.aviso || `Nada na base da Sintonia. Conferindo ${no}…` })),
        r.aviso ? el('div', { class: 'agf-achado-s', text: 'Busque pelo telefone ou nome antes de criar cadastro novo, para não duplicar.' }) : null,
        nova ? el('button', { type: 'button', class: 'agf-link', text: 'Cadastrar como cliente nova mesmo assim', onclick: () => nova(mesmoTelEm(r)) }) : null);
    }
    return null;
  }
  // busca manual: base local enquanto digita; o sistema de agenda só depois de uma pausa, se a base não achou
  let tBusca = 0, tApi = 0;
  const digitos = (t) => t.replace(/\D/g, '').length;
  const letras = (t) => semAcento(t).replace(/[^a-z]/g, '').length;
  const termoCurto = (t) => digitos(t) < 8 && letras(t) < 3;
  const termoCompleto = (t) => digitos(t) >= 10 || (digitos(t) >= 8 && Boolean(telConversa())) || letras(t) >= 4;
  async function buscarManual(api) {
    const termo = st.busca.termo.trim();
    if (termoCurto(termo) || !st.id || !st.unidade) return;
    const chave = `${st.id}|${st.unidade}|${st.outra ? 1 : 0}|${termo}|${api ? 1 : 0}`;
    Object.assign(st.busca, { estado: 'carregando', chave, erro: '' });
    pintarBusca?.();
    try {
      const { j } = await pedir(cliUrl({ q: termo, outra: st.outra ? '1' : '0', api: api ? '1' : '0' }));
      if (st.busca.chave !== chave) return;
      Object.assign(st.busca, { estado: 'ok', res: j, api });
      if (!api && !j.candidatas.length && termoCompleto(termo)) { clearTimeout(tApi); tApi = setTimeout(() => { if (st.busca.termo.trim() === termo) void buscarManual(true); }, 900); }
    } catch (x) {
      if (st.busca.chave !== chave) return;
      Object.assign(st.busca, { estado: 'erro', res: null, erro: fraseErro(x, 'a cliente') });
    }
    pintarBusca?.();
  }
  let pintarBusca = null;
  function escolherExistente(c) {
    const e = { tipo: 'existente', id: c.id, nome: c.nome || '', tel: c.telefone || '' };
    if (st.outra) { st.outraEscolha = e; if (c.nome) st.outraDados.nome = c.nome; }
    else { st.escolha = e; if (c.nome) st.nome = c.nome; }
    st.erro = '';
    desenhar();
    $('agf-pronto')?.focus({ preventScroll: true });
  }
  /** dono 01/12: o que a cliente escreveu na conversa (nome completo, e-mail, nascimento), das mensagens dela mais novas. */
  /**
   * Nome completo, e-mail e nascimento que a cliente mandou (dono 01/12, Polly: "Lilian de Jesus / Jesuslili 8794@iCloud.com /
   * 06/09/97" numa mensagem só, respondendo ao "Nome e sobrenome, E-mail, Data de nascimento"). Lê linha por linha.
   */
  function dadosDaConversa() {
    const todas = (ui()?.estado?.detalhe?.mensagens || []).filter((m) => m.texto).slice(-60);
    const pediu = todas.some((m) => m.autor !== 'cliente' && /nascimento|sobrenome|nome completo|e-?mail/i.test(String(m.texto)));
    const msgs = todas.filter((m) => m.autor === 'cliente').reverse();
    const r = { nome: '', email: '', nasc: '' };
    const anoAgora = new Date().getFullYear();
    const lerNasc = (t) => {
      const x = /\b(\d{1,2})[\/.-](\d{1,2})[\/.-](\d{2}|\d{4})\b/.exec(t);
      if (!x) return '';
      let a = Number(x[3]); if (a < 100) a += a > (anoAgora % 100) ? 1900 : 2000;
      const dia = Number(x[1]), mes = Number(x[2]), idade = anoAgora - a;
      // Com ano e idade de gente (10 a 95 anos): é nascimento (data de agendamento não vem com ano de nascimento).
      if (dia < 1 || dia > 31 || mes < 1 || mes > 12 || idade < 10 || idade > 95) return '';
      return `${a}-${String(mes).padStart(2, '0')}-${String(dia).padStart(2, '0')}`;
    };
    const ehNome = (l) => /^[A-Za-zÀ-ÿ'´`]+(?:\s+[A-Za-zÀ-ÿ'´`]+){1,5}$/.test(l) && !/\b(oi|ol[aá]|bom|boa|dia|tarde|noite|quero|obrigad|sim|n[aã]o|sexta|s[aá]bado|domingo|segunda|ter[cç]a|quarta|quinta|hor[aá]rio|agendar|tudo|bem)\b/i.test(l);
    for (const m of msgs) {
      const t = String(m.texto);
      const linhas = t.split(/\n+/).map((l) => l.trim()).filter(Boolean);
      const temDados = /@/.test(t) || Boolean(lerNasc(t)) || /nome|nasc|e-?mail/i.test(t);
      for (const l of linhas) {
        if (!r.email && l.includes('@')) {
          const sem = l.replace(/^(e-?mail|email)\s*[:=-]?\s*/i, '');
          const junto = sem.split(/\s+/).length <= 3 ? sem.replace(/\s+/g, '') : sem; // "Jesuslili 8794@iCloud.com"
          const x = /[\w.+-]+@[\w-]+(\.[\w-]+)+/.exec(junto);
          if (x) r.email = x[0].toLowerCase();
        }
        if (!r.nasc) { const n = lerNasc(l); if (n && (pediu || /nasc|anivers/i.test(t) || temDados)) r.nasc = n; }
        if (!r.nome) {
          const x = /nome(?:\s+completo|\s+e\s+sobrenome)?\s*[:=-]\s*([A-Za-zÀ-ÿ' ]{5,80})/i.exec(l);
          if (x) r.nome = x[1].trim().replace(/\s+/g, ' ');
          else if ((pediu || temDados) && linhas.length > 1 && ehNome(l)) r.nome = l.replace(/\s+/g, ' ');
        }
      }
      if (r.nome && r.email && r.nasc) break;
    }
    return r;
  }

  /** dono 01/12 ("aqui precisa auto preencher"): nome completo, e-mail e nascimento que ela mandou na conversa. */
  function preencherNova() {
    const d = dadosDaConversa();
    if (d.nome) st.nome = d.nome; // o nome que ela mandou vale mais que o do perfil do WhatsApp
    if (d.email && !st.nova.email) st.nova.email = d.email;
    if (d.nasc && !st.nova.nasc) st.nova.nasc = d.nasc;
  }

  function escolherNova(mesmoTel, r) {
    const conferido = Boolean(r?.conferido);
    if (st.outra) {
      st.outraEscolha = { tipo: 'nova', conferido, mesmoTel };
      const t = st.busca.termo.trim();
      if (t && !st.outraDados.nome && !st.outraDados.tel) { if (digitos(t) >= 8) st.outraDados.tel = t; else st.outraDados.nome = t; }
      st.focar = st.outraDados.nome ? 'agf-outra-tel' : 'agf-outra-nome';
    } else {
      if (st.escolha?.tipo === 'existente') st.nome = ui()?.estado?.detalhe?.conversa?.nome || st.nome; // o nome do cadastro escolhido antes não vale
      st.escolha = { tipo: 'nova', conferido, mesmoTel };
      preencherNova();
      st.focar = 'agf-nome';
    }
    st.erro = '';
    desenhar();
  }
  function paginaCliente() {
    const conv = ui()?.estado?.detalhe?.conversa;
    const nomeConv = conv?.nome || 'Esta cliente';
    const ela = el('button', { type: 'button', class: 'agf-opcao', role: 'radio', 'aria-checked': String(!st.outra), 'aria-selected': String(!st.outra), onclick: () => { if (!st.outra) return; st.outra = false; st.busca = { termo: '', estado: '', res: null, erro: '', chave: '', api: false }; desenhar(); } },
      el('span', {}, el('b', { text: nomeConv }), el('small', { text: 'Esta conversa' })));
    const outra = el('button', { type: 'button', class: 'agf-opcao', role: 'radio', 'aria-checked': String(st.outra), 'aria-selected': String(st.outra), onclick: () => { if (st.outra) return; st.outra = true; st.busca = { termo: '', estado: '', res: null, erro: '', chave: '', api: false }; st.focar = 'agf-busca-cli'; desenhar(); } },
      el('span', {}, el('b', { text: 'Outra pessoa' }), el('small', { text: 'Mãe, filha, amiga… marca no cadastro dela' })));
    const campo = (rotulo, id, attrs, obj, chave, largo) => {
      const i = el('input', { id, ...attrs, value: obj[chave] || '' });
      i.addEventListener('input', () => { obj[chave] = i.value; });
      return el('label', { class: largo ? 'agf-largo' : null }, rotulo, i);
    };
    // busca manual (as duas opções)
    const sisNome = sistemaDaUnidade().nome;
    const inBusca = el('input', { type: 'search', id: 'agf-busca-cli', placeholder: 'Buscar por telefone ou nome', 'aria-label': 'Buscar por telefone ou nome', autocomplete: 'off', autocapitalize: 'off', spellcheck: 'false', enterkeyhint: 'search', inputmode: 'search', value: st.busca.termo });
    const areaBusca = el('div', { class: 'agf-quem', 'aria-live': 'polite' });
    const selAtual = () => (st.outra ? st.outraEscolha : st.escolha);
    pintarBusca = () => {
      if (!areaBusca.isConnected && st.pagina !== 'cliente') return;
      const t = st.busca.termo.trim();
      const b = st.busca;
      let conteudo = null;
      if (termoCurto(t)) conteudo = st.outra && !t ? el('div', { class: 'agf-nota', text: 'Digite o telefone ou o nome dela para ver se já tem cadastro.' }) : null;
      else if (b.estado === 'erro') conteudo = el('div', { class: 'agf-estado agf-mal', role: 'alert' }, el('span', { text: b.erro }), el('button', { type: 'button', class: 'agf-mini', text: 'Tentar de novo', onclick: () => void buscarManual(true) }));
      else if (b.res && b.chave.startsWith(`${st.id}|${st.unidade}|${st.outra ? 1 : 0}|${t}|`)) {
        const r = b.res;
        const sel = selAtual();
        conteudo = cartaoAchado(r, { selId: sel?.tipo === 'existente' ? sel.id : null, escolher: escolherExistente, nova: (m) => escolherNova(m, r), outra: st.outra,
          procurando: b.estado === 'carregando' && !r.candidatas.length ? `Procurando “${t}”…` : !r.candidatas.length && !b.api && r.situacao !== 'vazia' && termoCompleto(t) ? `Nada na base da Sintonia. Conferindo ${sisNome ? noSistema(sisNome) : 'no sistema'}…` : '' });
        if (!r.candidatas.length && !b.api && !termoCompleto(t)) conteudo = el('div', { class: 'agf-nota' }, el('span', { text: 'Nada na base da Sintonia ainda. ' }), el('button', { type: 'button', class: 'agf-link', text: `Procurar ${sisNome ? noSistema(sisNome) : 'no sistema'}`, onclick: () => void buscarManual(true) }));
      } else if (b.estado === 'carregando') conteudo = cartaoAchado(null, { procurando: `Procurando “${t}”…` });
      areaBusca.replaceChildren(...[conteudo].filter(Boolean));
    };
    inBusca.addEventListener('input', () => {
      st.busca.termo = inBusca.value; clearTimeout(tBusca); clearTimeout(tApi);
      if (termoCurto(inBusca.value.trim())) { st.busca.res = null; st.busca.estado = ''; st.busca.chave = ''; pintarBusca(); return; }
      tBusca = setTimeout(() => void buscarManual(false), 300);
    });
    inBusca.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); clearTimeout(tBusca); clearTimeout(tApi); void buscarManual(true); } });
    const caixaBusca = el('label', { class: 'agf-busca' }, el('span', { html: IC.lupa, style: 'display:grid' }), inBusca);

    let corpo;
    if (st.outra) {
      const e = st.outraEscolha;
      corpo = [caixaBusca, areaBusca,
        e?.tipo === 'existente' ? cartaoAchado({ situacao: 'encontrada', sistemaNome: sisNome, candidatas: [{ id: e.id, nome: e.nome, telefone: e.tel, motivos: [], visitas: null, ultimaVisita: null }] }, { selId: e.id, escolher: () => {} }) : null,
        e?.tipo === 'nova' ? el('div', { class: 'agf-achado agf-nova-cli' }, el('div', { class: 'agf-achado-t' }, el('span', { html: IC.cliente, style: 'display:grid' }), el('span', { text: 'Cadastro novo da outra pessoa' })),
          el('div', { class: 'agf-achado-s', text: `O cadastro ${sisNome ? noSistema(sisNome) : ''} só é criado quando você confirmar o agendamento.` }),
          el('div', { class: 'agf-campos' },
            campo('Nome completo dela', 'agf-outra-nome', { autocomplete: 'off', maxlength: '120', placeholder: 'Nome e sobrenome' }, st.outraDados, 'nome', true),
            campo('Telefone (opcional)', 'agf-outra-tel', { type: 'tel', inputmode: 'tel', autocomplete: 'off', maxlength: '30', placeholder: '(71) 99999-9999' }, st.outraDados, 'tel'),
            campo('Nascimento (opcional)', 'agf-outra-nasc', { type: 'date' }, st.outraDados, 'nasc'),
            campo('E-mail (opcional)', 'agf-outra-email', { type: 'email', autocomplete: 'off', maxlength: '200', placeholder: 'nome@email.com' }, st.outraDados, 'email', true))) : null];
    } else {
      const c = st.cli;
      const e = st.escolha;
      let topo = null;
      if (!c.estado) {
        // dono 01/12 ("aqui precisa ter a lupa de buscar e, se não achar, cadastrar"): a conversa sem unidade não buscava
        // nada. Agora pede a unidade aqui mesmo (o cadastro é por unidade) e já busca pelo telefone.
        if (!st.unidade) {
          const t = st.cliTodas;
          if (!t) setTimeout(() => void buscarNasUnidades(), 0);
          const titulo = !t || t.estado === 'carregando'
            ? `Procurando o telefone ${telBonito(telConversa())} em todas as unidades…`
            : t.erros && t.erros >= (t.nomes || []).length ? 'Não deu para conferir o cadastro agora. Escolha a unidade:'
            : `Cliente nova — não achei este telefone em nenhuma unidade (${(t.nomes || []).join(', ')}). Escolha a unidade para cadastrar:`;
          topo = el('div', { class: `agf-achado${t && t.estado === 'nenhuma' ? ' agf-nova-cli' : ''}`, 'aria-live': 'polite' },
            el('div', { class: 'agf-achado-t' }, el('span', { html: !t || t.estado === 'carregando' ? IC.lupa : IC.cliente, style: 'display:grid' }), el('span', { text: titulo })),
            el('div', { class: 'agf-lista', role: 'radiogroup', 'aria-label': 'Unidade' }, ...unidades().map((u) => el('button', { type: 'button', class: 'agf-opcao', role: 'radio', 'aria-checked': 'false', onclick: () => { trocarUnidade(u.id); desenhar(); } }, el('span', {}, el('b', { text: u.nome }))))));
        } else if (!agendaPronta()) topo = el('div', { class: 'agf-nota', text: `A agenda desta unidade ainda não está ligada (${pendencias().join(', ')}). Dá para seguir só com o nome.` });
      }
      else if (c.estado === 'carregando') topo = cartaoAchado(null, { procurando: `Procurando ${sisNome ? noSistema(sisNome) : ''} pelo telefone…` });
      else if (c.estado === 'erro') topo = el('div', { class: 'agf-estado agf-mal', role: 'alert' }, el('span', { text: c.erro }), el('button', { type: 'button', class: 'agf-mini', text: 'Tentar de novo', onclick: () => void buscarCliente(true) }));
      else {
        const r = c.res;
        // a escolhida de uma busca manual aparece também
        const r2 = e?.tipo === 'existente' && !r.candidatas.some((x) => x.id === e.id) ? { ...r, situacao: 'encontrada', candidatas: [{ id: e.id, nome: e.nome, telefone: e.tel, motivos: [], visitas: null, ultimaVisita: null }, ...r.candidatas] } : r;
        topo = cartaoAchado(r2, { selId: e?.tipo === 'existente' ? e.id : null, escolher: escolherExistente, nova: (m) => escolherNova(m, r), outra: false });
        if (r.situacao === 'nao_conferida') topo.append(el('button', { type: 'button', class: 'agf-link', text: 'Tentar conferir de novo', onclick: () => void buscarCliente(true) }));
      }
      let form = null;
      if (e?.tipo === 'nova' || !c.estado || c.estado === 'erro') {
        const i = el('input', { id: 'agf-nome', autocomplete: 'off', maxlength: '120', value: st.nome });
        i.addEventListener('input', () => { st.nome = i.value; });
        form = el('div', { class: 'agf-campos' },
          el('label', { class: 'agf-largo' }, e?.tipo === 'nova' ? 'Nome completo' : 'Nome no cadastro da agenda', i),
          e?.tipo === 'nova' ? el('div', { class: 'agf-campo-fixo' }, 'Telefone', el('span', { text: telBonito(telConversa()) + ' (o da conversa)' })) : null,
          e?.tipo === 'nova' ? campo('Nascimento (opcional)', 'agf-nova-nasc', { type: 'date' }, st.nova, 'nasc') : null,
          e?.tipo === 'nova' ? campo('E-mail (opcional)', 'agf-nova-email', { type: 'email', autocomplete: 'off', maxlength: '200', placeholder: 'nome@email.com' }, st.nova, 'email', true) : null);
      }
      const busca = Boolean(c.estado) || (st.unidade && agendaPronta());
      corpo = [topo, form, busca ? el('div', { class: 'agf-sec' }, el('span', { text: c.estado ? 'Não é ela? Busque' : 'Buscar o cadastro' })) : null, busca ? caixaBusca : null, busca ? areaBusca : null,
        busca && !c.estado && e?.tipo !== 'nova' ? el('button', { type: 'button', class: 'agf-link agf-link-nova', text: 'Cadastrar cliente nova', onclick: () => escolherNova(false, c.res) }) : null];
    }
    por(cabecalho('Para quem é?', true),
      el('div', { class: 'agf-quem' }, el('div', { class: 'agf-lista', role: 'radiogroup', 'aria-label': 'Para quem é o horário' }, ela, outra), ...corpo,
        st.erro ? el('div', { class: 'agf-erro', role: 'alert', text: st.erro }) : null),
      el('div', { class: 'rodape' }, el('button', { type: 'button', class: 'botao agf-ok', id: 'agf-pronto', text: 'Pronto', onclick: () => {
        if (st.outra && !st.outraEscolha) { st.erro = 'Busque a outra pessoa pelo telefone ou nome e escolha o cadastro, ou cadastre como nova.'; desenhar(); $('agf-busca-cli')?.focus(); return; }
        if (st.outra && !clienteOk()) { st.erro = 'Informe o nome completo da outra pessoa (nome e sobrenome).'; desenhar(); $('agf-outra-nome')?.focus(); return; }
        if (!st.outra && cliPrecisaEscolher()) { st.erro = st.cli.estado === 'carregando' ? 'Ainda conferindo o cadastro. Um instante.' : 'Toque em “É ela” no cadastro certo, ou cadastre como cliente nova.'; desenhar(); return; }
        if (!st.outra && !clienteOk()) { st.erro = 'Informe o nome da cliente (pelo menos 3 letras).'; desenhar(); $('agf-nome')?.focus(); return; }
        voltar('agf-l-cliente');
      } })));
    pintarBusca();
  }

  // ---------------------------------------------------------------- agendar-fluxo: tela de envio
  /** "Agendando no Trinks…" com o logo do Trinks animado (só enquanto agenda) → ✓ "Agendado!" (anima uma vez). */
  function desenharEnvio() {
    const sis = sistemaDaUnidade();
    const sv = servicoAtual();
    const quem = st.outra ? (st.outraEscolha?.tipo === 'existente' ? st.outraEscolha.nome : st.outraDados.nome).trim() || 'Outra pessoa' : (st.escolha?.tipo === 'existente' ? st.escolha.nome : '') || st.nome.trim() || nomeConversa();
    const resumoEnvio = el('div', { class: 'agf-envio-resumo' },
      el('b', { text: st.data && st.hora ? `${diaResumo(st.data)} às ${st.hora}` : '' }),
      el('span', { text: [sv?.nome, st.horaProf ? `com ${st.horaProf}` : ''].filter(Boolean).join(' · ') }),
      el('span', { text: [quem, nomeUnidade(st.unidade)].filter(Boolean).join(' · ') }));
    if (st.fase === 'agendando') {
      por(el('div', { class: 'agf-envio agf-indo', role: 'status', 'aria-live': 'polite', 'aria-busy': 'true' },
        el('div', { class: 'agf-envio-logo', 'aria-hidden': 'true' }, logo(sis.tipo, 64) || el('span', { html: IC.dia })),
        el('h2', { id: 'agf-titulo', tabindex: '-1', text: `Agendando ${sis.nome ? noSistema(sis.nome) : 'no sistema de agenda'}…` }),
        el('p', { text: 'Só um instante. Não feche esta tela.' }),
        resumoEnvio));
      $('agf-titulo')?.focus({ preventScroll: true });
      return;
    }
    const r = st.envio || {};
    por(el('div', { class: 'agf-envio agf-feito-ok', role: 'status', 'aria-live': 'polite' },
      el('span', { style: 'display:grid', html: '<svg class="agf-ok-grande" viewBox="0 0 104 104" aria-hidden="true"><circle cx="52" cy="52" r="48"/><path d="M32 54l14 14 27-30"/></svg>' }),
      el('h2', { id: 'agf-titulo', tabindex: '-1', text: 'Agendado!' }),
      resumoEnvio,
      r.confirmacaoEnviada ? el('div', { class: 'agf-envio-zap' }, logo('whatsapp', 18) || el('span', { html: IC.zap, style: 'display:grid' }), el('span', { text: 'Confirmação enviada no WhatsApp' })) : null,
      r.erroConfirmacao ? el('div', { class: 'agf-erro', role: 'alert', text: 'Agendado no Trinks, mas a confirmação não saiu no WhatsApp. Mande pela conversa.' }) : null, /* dono 01/12 */
      el('button', { type: 'button', class: 'botao agf-ok', id: 'agf-fechar', text: 'Fechar', onclick: () => dlg.close() })));
    $('agf-fechar')?.focus({ preventScroll: true });
  }
  let tFechar = 0;
  const esperar = (ms) => new Promise((ok) => setTimeout(ok, Math.max(0, ms)));

  function desenhar() {
    if (!dlg.open && st.id == null) return;
    const ativo = document.activeElement;
    const focoId = ativo && form.contains(ativo) ? ativo.id : '';
    dlg.dataset.marca = sistemaDaUnidade().tipo === 'trinks' ? 'trinks' : 'sintonia'; // laranja só no Trinks
    /* agendar-fluxo: "Agendando no Trinks…" / "Agendado!" — desenha uma vez só por fase (outro desenhar() no meio,
       ex.: uma lista que chegou atrasada, não reinicia a animação) */
    if (st.fase) {
      if (form.dataset.fase !== st.fase) { form.dataset.fase = st.fase; desenharEnvio(); dlg.setAttribute('aria-labelledby', 'agf-titulo'); }
      return;
    }
    form.dataset.fase = '';
    const p = st.pagina;
    if (p === 'servico') paginaServico();
    else if (p === 'prof') paginaProf();
    else if (p === 'unidade') paginaUnidade();
    else if (p === 'diahora') paginaDiaHora();
    else if (p === 'cliente') paginaCliente();
    else desenharFicha();
    dlg.setAttribute('aria-labelledby', 'agf-titulo');
    const alvo = st.focar === 'busca' ? $('agf-busca') : st.focar ? $(st.focar) : focoId ? $(focoId) : null;
    if (st.focar && !alvo && st.focar === 'busca') { /* lista curta ou ainda carregando: foca a opção escolhida (ou a primeira) */ form.querySelector('.agf-escolha[aria-selected="true"], .agf-escolha')?.focus({ preventScroll: true }); st.focar = null; }
    else if (alvo) { alvo.focus({ preventScroll: true }); if (st.focar && st.focar !== 'busca') alvo.scrollIntoView?.({ block: 'nearest' }); st.focar = null; }
  }

  // ---------------------------------------------------------------- enviar
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (st.pagina !== 'ficha' || st.enviando || faltando().length || !agendaPronta()) return;
    const u = ui(); if (!u) return;
    const corpo = {
      unidade: st.unidade, servicoId: Number(st.servicoId), profissionalId: st.horaProfId, data: st.data, hora: st.hora,
      nomeCliente: (st.outra ? (st.outraEscolha?.tipo === 'existente' ? st.outraEscolha.nome || st.outraDados.nome || 'Outra pessoa' : st.outraDados.nome) : (st.escolha?.tipo === 'existente' ? st.escolha.nome || st.nome || 'Cliente' : st.nome)).trim(), enviarConfirmacao: Boolean(st.confirmar && st.podeEnviar),
      ...(u.estado?.eu?.nome ? { atendente: u.estado.eu.nome } : {}),
    };
    /* agendar-cliente: o cadastro confirmado no "Para quem é?" (existente = esse id, nunca cria outro; nova = cria agora) */
    const esc = st.outra ? st.outraEscolha : st.escolha;
    if (esc?.tipo === 'existente') corpo.cliente = { tipo: 'existente', id: esc.id };
    else if (esc?.tipo === 'nova') {
      corpo.cliente = { tipo: 'nova', conferido: Boolean(esc.conferido), mesmoTelefoneVisto: Boolean(esc.mesmoTel) };
      if (!st.outra) {
        if (st.nova.nasc) corpo.cliente.dataNascimento = st.nova.nasc;
        if (st.nova.email.trim()) {
          if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(st.nova.email.trim())) { st.erro = 'Esse e-mail não parece certo. Corrija ou apague.'; desenhar(); return; }
          corpo.cliente.email = st.nova.email.trim();
        }
      }
    }
    if (st.outra && esc?.tipo === 'existente') corpo.paraOutra = {};
    else if (st.outra) {
      const o = st.outraDados, p = {};
      if (o.tel.trim()) p.telefone = o.tel.trim();
      if (o.nasc) p.dataNascimento = o.nasc;
      if (o.email.trim()) {
        if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(o.email.trim())) { st.erro = 'Esse e-mail não parece certo. Corrija ou apague.'; desenhar(); return; }
        p.email = o.email.trim();
      }
      corpo.paraOutra = p;
    }
    const id = st.id;
    /* agendar-fluxo (dono 01/12): ao tocar em Agendar, a tela "Agendando no Trinks…" com o logo animado; deu certo: ✓
       "Agendado!" (+ "Confirmação enviada no WhatsApp" quando o servidor diz que mandou) e fecha sozinho; erro: volta
       para o resumo com a mensagem. */
    st.enviando = true; st.erro = ''; st.fase = 'agendando'; desenhar();
    const t0 = Date.now();
    const aberta = () => dlg.open && st.id === id;
    try {
      const r = await u.post(`/api/conversas/${encodeURIComponent(id)}/agendar`, corpo);
      const quando = `${diaCurto(st.data)} às ${st.hora}`;
      const aviso = `Agendado ✓ ${quando}${st.outra ? ` para ${primeiroNome(corpo.nomeCliente)}` : ''}`;
      window.SintoniaTelas?.agendaTopo?.esquecer?.(id);
      const depois = () => { u.toast(aviso); void u.atualizar?.(); };
      if (!aberta()) { depois(); return; } // fecharam a folha no meio: só o aviso
      await esperar(700 - (Date.now() - t0)); // o logo aparece pelo menos um instante (não pisca)
      if (!aberta()) { depois(); return; }
      st.enviando = false; st.fase = 'ok';
      st.envio = { confirmacaoEnviada: r?.confirmacaoEnviada === true, erroConfirmacao: r?.erroConfirmacao || '', depois };
      desenhar();
      clearTimeout(tFechar);
      if (!st.envio.erroConfirmacao) tFechar = setTimeout(() => { if (aberta() && st.fase === 'ok') dlg.close(); }, FECHA_EM); // com aviso de confirmação que não saiu, fica aberto até tocar em Fechar
    } catch (x) {
      st.fase = '';
      if (!aberta()) { st.enviando = false; u.toast(x.message || 'Não deu para agendar agora.'); return; }
      await esperar(400 - (Date.now() - t0));
      if (x.codigo === 'cliente_existe' || x.codigo === 'cliente_desconhecida') {
        /* agendar-cliente: já existe cadastro com este telefone (ou o escolhido sumiu): volta para conferir quem é */
        st.erro = x.message || 'Confira quem é a cliente antes de agendar.';
        if (st.outra) { st.outraEscolha = null; if (st.outraDados.tel) { st.busca.termo = st.outraDados.tel; } }
        else { st.escolha = null; void buscarCliente(true); }
        st.enviando = false; ir('cliente'); if (st.outra && st.busca.termo) void buscarManual(true);
        return;
      }
      st.erro = x.status === 409 ? 'Esse horário acabou de ser ocupado. Escolha outro.' : x.message || 'Não deu para agendar agora.';
      if (x.status === 409) { limparHora(); void carregarHoras(true); }
    } finally {
      st.enviando = false;
      if (dlg.open && !st.fase && st.pagina === 'ficha') { desenhar(); form.querySelector('.agf-erro')?.scrollIntoView?.({ block: 'nearest' }); }
    }
  });
  // Esc num passo volta um passo (até a ficha); não fecha a folha. Enquanto agenda, não fecha.
  dlg.addEventListener('cancel', (e) => {
    if (st.fase === 'agendando') { e.preventDefault(); return; }
    if (dlg.open && st.pagina !== 'ficha' && st.id && !st.fase) { e.preventDefault(); atras(); }
  });
  dlg.addEventListener('close', () => {
    clearTimeout(tFechar);
    const depois = st.fase === 'ok' ? st.envio?.depois : null;
    st.id = null; st.fase = ''; st.envio = null;
    depois?.(); // "Agendado ✓ …" e a lista atualizada, depois que a folha fecha
  });

  // ---------------------------------------------------------------- abrir
  function abrir(op = {}) {
    const u = ui(); const c = u?.estado?.detalhe?.conversa; if (!c) return;
    $('menu-mais') && ($('menu-mais').hidden = true);
    zerar();
    st.id = c.id;
    const us = unidades();
    st.unidade = us.some((x) => x.id === c.unidade) ? c.unidade : (us.length === 1 ? us[0].id : '');
    st.nome = c.nome || '';
    st.podeEnviar = u.estado?.eu?.permissoes?.responder !== false;
    st.confirmar = st.podeEnviar;
    if (op.outra) st.outra = true;
    desenhar();
    if (!st.unidade) void buscarNasUnidades(); // dono 01/12: conversa sem unidade: procura a cliente em todas
    if (!dlg.open) dlg.showModal();
    form.scrollTop = 0; dlg.scrollTop = 0;
    if (op.outra) ir('cliente');
    else $('agf-titulo')?.focus({ preventScroll: true }); // sem anel de foco na 1ª linha ao abrir
    if (agendaPronta()) { carregarCatalogo(); void buscarCliente(); } /* agendar-cliente: já confere quem é ao abrir */
    void pedirSugestao();
    const topo = window.SintoniaTelas?.agendaTopo;
    if (topo?.marcados) topo.marcados(c.id).then((m) => { if (st.id === c.id) { st.marcados = m; if (st.pagina === 'ficha') desenhar(); } }).catch(() => {});
    if (op.data || op.hora) preencher(op);
  }
  /** Já põe o dia e/ou a hora (ex.: toque num horário vago da aba Agenda). */
  function preencher({ data, hora } = {}) {
    if (!st.id) return;
    if (data && data >= hoje()) { st.data = data; st.mexeu.add('data'); limparHora(); }
    if (hora) { st.desejo.hora = hora; st.desejo.horaIa = false; }
    void carregarHoras();
    aplicarDesejoHora();
    desenhar();
  }

  window.SintoniaTelas = window.SintoniaTelas || {};
  window.SintoniaTelas.agendarFicha = { abrir, preencher, estado: () => st };
})();
