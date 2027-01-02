/* aplicativos: o que muda quando a Sintonia é aberta pelo aplicativo das lojas (Play Store / App Store).
 *   window.SintoniaNaLoja            → true só dentro do aplicativo (iPhone: SintoniaApp/; Android: veio do pacote)
 *   window.SintoniaDenunciarIa(txt)  → "Denunciar resposta da IA" (vale também no navegador)
 * No aplicativo:
 *   - antes de usar a IA, a pessoa vê que o texto vai para a Anthropic (outra empresa) e concorda ou não;
 *     sem concordar, todo botão de IA (chat, melhorar resposta, traduzir, testar…) pergunta de novo antes de mandar
 *     qualquer coisa (Apple 5.1.2(i));
 *   - na tela de entrar não há convite para comprar ou contratar: o acesso vem da empresa da pessoa (Apple 3.1.3(c));
 *   - Conexões mostra só o WhatsApp oficial (o WhatsApp por QR Code continua no navegador) (Apple 5.2.2).
 * Entra no <head>, antes de tudo: não depende de nenhuma outra tela. */
(() => {
  if ('SintoniaNaLoja' in window) return;
  const PACOTE = 'android-app://br.com.imperioprogressivas.sintonia';
  const lembrar = (v) => { try { if (v) sessionStorage.setItem('sintonia.loja', '1'); return v || sessionStorage.getItem('sintonia.loja') === '1'; } catch { return v; } };
  window.SintoniaNaLoja = lembrar(/SintoniaApp\//.test(navigator.userAgent) || document.referrer.startsWith(PACOTE));

  const pronto = async (teste, vezes = 100) => { for (let i = 0; i < vezes; i++) { if (teste()) return true; await new Promise((r) => setTimeout(r, 100)); } return false; };
  const falar = (t) => (window.Sintonia?.ui?.toast ? window.Sintonia.ui.toast(t) : window.SintoniaPergunta?.aviso?.(t));
  const pedir = (caminho, metodo, corpo) => window.fetch(caminho, { method: metodo, credentials: 'same-origin', headers: { 'content-type': 'application/json' }, body: JSON.stringify(corpo) });

  // ---------- denunciar resposta da IA ----------
  const MOTIVOS = [['ofensiva', 'É ofensiva ou imprópria'], ['errada', 'Está errada'], ['perigosa', 'Pode fazer mal a alguém'], ['outro', 'Outro motivo']];
  const CSS = `
  dialog.nl-den { border: 0; padding: 22px; width: min(420px, calc(100vw - 32px)); border-radius: 24px; background: var(--fundo, #fff); color: var(--texto, #08243f); font-family: var(--fonte, system-ui); box-shadow: 0 24px 80px rgba(4,18,31,.35); }
  dialog.nl-den::backdrop { background: rgba(8,26,46,.4); }
  .nl-den h3 { margin: 0 0 6px; font-size: 19px; } .nl-den p { margin: 0 0 14px; font-size: 14.5px; line-height: 1.5; color: var(--sub, #5a6b7d); }
  .nl-den label { display: flex; align-items: center; gap: 12px; min-height: 48px; font-size: 16px; border-top: 1px solid var(--linha, #dbe6f1); }
  .nl-den input { width: 20px; height: 20px; accent-color: #106ebe; }
  .nl-den div { display: flex; gap: 10px; margin-top: 16px; }
  .nl-den button { all: unset; box-sizing: border-box; flex: 1; min-height: 48px; text-align: center; border-radius: 14px; font-weight: 600; font-size: 16px; cursor: pointer; background: var(--linha, #e8eff6); }
  .nl-den button.vai { background: #106ebe; color: #fff; } .nl-den button[disabled] { opacity: .45; cursor: default; }
  .nl-den button:focus-visible { outline: 2px solid #3aa0ff; outline-offset: 2px; }`;
  /** Motivos para denunciar uma pessoa (contato ou colega); os mesmos códigos dos da IA. */
  window.SintoniaMotivosPessoa = [['ofensiva', 'Ofensa ou assédio'], ['perigosa', 'Golpe ou ameaça'], ['errada', 'Propaganda ou spam'], ['outro', 'Outro motivo']];
  /** Janela única de denúncia. `enviar(motivo, marcado)` devolve a resposta do servidor; `caixa` = opção extra (ex.: bloquear junto). */
  window.SintoniaDenunciar = ({ titulo, explica, motivos = MOTIVOS, caixa, enviar, feito }) => {
    const no = (t, p = {}, ...f) => { const e = document.createElement(t); Object.assign(e, p); e.append(...f); return e; };
    if (!document.getElementById('nl-den-css')) document.head.append(no('style', { id: 'nl-den-css', textContent: CSS }));
    const d = no('dialog', { className: 'nl-den' });
    const vai = no('button', { type: 'button', className: 'vai', textContent: 'Enviar', disabled: true });
    const opcoes = motivos.map(([v, r]) => no('label', {}, no('input', { type: 'radio', name: 'nl-motivo', value: v, onchange: () => { vai.disabled = false; } }), r));
    const marca = caixa ? no('input', { type: 'checkbox', checked: true }) : null;
    if (marca) opcoes.push(no('label', {}, marca, caixa));
    const fechar = () => { d.close(); d.remove(); };
    vai.onclick = async () => {
      vai.disabled = true;
      try {
        const r = await enviar(d.querySelector('input[type=radio]:checked').value, Boolean(marca?.checked));
        if (!r.ok) throw new Error();
        fechar(); falar('Denúncia enviada. Obrigado!'); feito?.(Boolean(marca?.checked));
      } catch { vai.disabled = false; falar('Não deu para enviar agora. Tente de novo.'); }
    };
    d.append(no('h3', { textContent: titulo }), no('p', { textContent: explica }), ...opcoes,
      no('div', {}, no('button', { type: 'button', textContent: 'Cancelar', onclick: fechar }), vai));
    d.addEventListener('cancel', () => d.remove());
    d.addEventListener('click', (e) => { if (e.target === d) fechar(); });
    document.body.append(d); d.showModal();
  };
  window.SintoniaDenunciarIa = (texto) => window.SintoniaDenunciar({
    titulo: 'Denunciar resposta da IA', explica: 'O que há de errado com esta resposta? A administração da empresa recebe o texto.',
    enviar: (motivo) => pedir('/api/ia/denuncia', 'POST', { motivo, texto: String(texto || '').slice(0, 4000) || '(sem texto)' }),
  });

  if (!window.SintoniaNaLoja) return;
  document.documentElement.dataset.naLoja = '1';
  const estilo = document.createElement('style');
  estilo.textContent = 'html[data-na-loja] #nao-oficial, html[data-na-loja] a[href="#nao-oficial"] { display: none !important; }';
  document.head.append(estilo);
  if (location.pathname === '/entrar') document.addEventListener('DOMContentLoaded', () => {
    const p = document.querySelector('.sem-acesso');
    if (p) p.textContent = 'Não tem acesso? Peça para a administração da sua empresa.';
  });
  if (!/^\/app(\/|$)/.test(location.pathname)) return;

  // ---------- concordar com a IA ----------
  let aceita; // undefined = ainda não sei
  const buscar = window.fetch.bind(window);
  const ler = async () => {
    if (aceita !== undefined) return aceita;
    try { const r = await buscar('/api/conta', { credentials: 'same-origin' }); if (r.ok) aceita = (await r.json()).preferencias?.iaAceita === true; } catch { /* sem internet: pergunta na hora de usar */ }
    return aceita === true;
  };
  let aberta = null; // uma pergunta por vez
  const perguntar = () => (aberta ??= (async () => {
    if (!(await pronto(() => window.SintoniaPergunta))) return false;
    const sim = await window.SintoniaPergunta({
      titulo: 'A Sintonia usa inteligência artificial', icone: 'info', ok: 'Concordo', cancelar: 'Agora não',
      texto: 'Para responder, resumir e sugerir mensagens, o que você escreve e o trecho necessário da conversa (texto, foto e nome de quem conversa) são enviados à Anthropic, a empresa da IA Claude, nos Estados Unidos. Ela não usa esses dados para treinar a IA.\n\nVocê pode mudar de ideia em Configurações › Minha conta › Privacidade. Detalhes na Política de privacidade.',
    });
    aceita = sim === true;
    if (aceita) await buscar('/api/conta', { method: 'PATCH', credentials: 'same-origin', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ preferencias: { iaAceita: true } }) }).catch(() => {});
    return aceita;
  })().finally(() => { aberta = null; }));
  window.SintoniaIaAceita = { ler, definir: async (v) => { const r = await buscar('/api/conta', { method: 'PATCH', credentials: 'same-origin', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ preferencias: { iaAceita: v } }) }); if (!r.ok) throw new Error('Não deu para salvar agora.'); aceita = v; } };
  // Só os pedidos que mandam texto para a IA passam pela pergunta; ler telas e configurações, não.
  const USA_IA = /^\/api\/(ia\/(chat|comando|testar|aprender\/(documento|estudar))|agentes-ia\/[^/]+\/testar|comentarios\/[^/]+\/sugerir|funis\/reorganizar|conversas\/[^/]+\/(ia|mensagens\/[^/]+\/traduzir))$/;
  window.fetch = async (alvo, op) => {
    const url = typeof alvo === 'string' ? alvo : alvo?.url || String(alvo);
    const metodo = String(op?.method || alvo?.method || 'GET').toUpperCase();
    if (metodo === 'POST' && USA_IA.test(new URL(url, location.href).pathname) && !(await ler()) && !(await perguntar())) {
      return new Response(JSON.stringify({ erro: 'Para usar a IA, toque em Concordo no aviso.' }), { status: 403, headers: { 'content-type': 'application/json' } });
    }
    return buscar(alvo, op);
  };
  (async () => {
    if (!(await pronto(() => window.Sintonia?.ui?.estado?.eu, 300))) return;
    await new Promise((r) => setTimeout(r, 1500));
    if (await ler() || document.querySelector('dialog[open]')) return;
    await perguntar();
  })();
})();
