/* tour-guiado (dono 03/12): "quando qualquer usuário fizer o primeiro acesso, e uma vez na semana, o tour guiado:
 * explicar o que a gente tem na ferramenta e o nosso diferencial: onde ficam conversas, dashboard, ligação (ainda não
 * funciona), que a IA move sozinha, os chips, as mensagens rápidas, o foguinho, o gelo, o termômetro, como ligar e
 * desligar a IA, como mover. O tour demora, então a pessoa confirma que vai entrar."
 * - Convite no 1º acesso e de novo a cada 7 dias (por pessoa, guardado neste aparelho). "Agora não" = volta na semana.
 * - Também dá para abrir quando quiser: menu lateral "Tour guiado" e, no celular, Mais › Tour guiado.
 * - Cada passo destaca um ponto da tela (quando ele aparece) e explica; sem o ponto na tela, o cartão fica no meio.
 * - Não muda nada no sistema: só mostra telas (Conversas, Dashboard...) e, se a pessoa pedir, abre uma conversa.
 * Texto todo fixo daqui. Estilos com prefixo .tg-.
 */
(() => {
  const ui = () => window.Sintonia && window.Sintonia.ui;
  const chave = () => `sintonia.tour.${ui()?.estado?.eu?.id || 'eu'}`;
  const ler = () => { try { return JSON.parse(localStorage.getItem(chave()) || '{}') || {}; } catch { return {}; } };
  /** dono 23/12: o convite é lembrado na conta da pessoa (vale em qualquer aparelho) e aparece uma vez só. */
  const marcarVisto = () => { try { ui().api('/api/conta', { method: 'PATCH', body: JSON.stringify({ preferencias: { tourVisto: true } }) }).catch(() => {}); } catch { /* fica lembrado no aparelho */ } };
  const gravar = (m) => { try { localStorage.setItem(chave(), JSON.stringify({ ...ler(), ...m })); } catch { /* sem armazenamento: só não lembra */ } };

  const CSS = `
  .tg-fundo { position: fixed; inset: 0; z-index: 9000; background: transparent; }
  .tg-fundo.sem-foco { background: rgba(8, 20, 40, .55); }
  .tg-foco { position: fixed; z-index: 9001; border-radius: 14px; pointer-events: none; box-shadow: 0 0 0 9999px rgba(8, 20, 40, .55), 0 0 0 3px #39d0b0;
    transition: top .25s ease, left .25s ease, width .25s ease, height .25s ease; }
  .tg-cartao { position: fixed; z-index: 9002; width: min(380px, calc(100vw - 32px)); max-height: calc(100vh - 32px); overflow: auto; background: var(--tg-fundo, #fff); color: var(--tg-texto, #0d2240);
    border-radius: 18px; padding: 18px 18px 14px; box-shadow: 0 12px 40px rgba(8, 20, 40, .35); font-size: 14.5px; line-height: 1.5; }
  html[data-tema="escuro"] .tg-cartao { --tg-fundo: #13253f; --tg-texto: #e8eef7; }
  .tg-cartao h3 { margin: 0 0 8px; font-size: 17px; line-height: 1.3; }
  .tg-cartao p { margin: 0 0 8px; }
  .tg-cartao ul { margin: 0 0 8px; padding-left: 18px; }
  .tg-cartao li { margin: 3px 0; }
  .tg-cartao .tg-ic { display: inline-flex; vertical-align: -3px; margin-right: 4px; }
  .tg-cartao .tg-ic svg { width: 17px; height: 17px; }
  .tg-passo { font-size: 12px; font-weight: 700; letter-spacing: .02em; color: #0a8f7a; margin-bottom: 4px; }
  html[data-tema="escuro"] .tg-passo { color: #39d0b0; }
  .tg-barra { height: 4px; border-radius: 4px; background: rgba(13, 34, 64, .1); margin: 10px 0 12px; overflow: hidden; }
  .tg-barra i { display: block; height: 100%; background: #39d0b0; transition: width .25s ease; }
  .tg-botoes { display: flex; gap: 8px; align-items: center; flex-wrap: wrap; position: sticky; bottom: -14px; margin: 0 -18px -14px; padding: 8px 18px 14px; background: var(--tg-fundo, #fff); }
  .tg-botoes .tg-espaco { flex: 1; }
  .tg-bt { border: 0; border-radius: 999px; padding: 9px 16px; font: inherit; font-weight: 600; cursor: pointer; background: rgba(13, 34, 64, .08); color: inherit; }
  html[data-tema="escuro"] .tg-bt { background: rgba(255, 255, 255, .1); }
  .tg-bt.tg-principal { background: #0d2240; color: #fff; }
  html[data-tema="escuro"] .tg-bt.tg-principal { background: #39d0b0; color: #0d2240; }
  .tg-bt.tg-link { background: none; padding: 9px 6px; font-weight: 500; opacity: .75; }
  .tg-acao { margin: 4px 0 10px; }
  @media (max-width: 760px) {
    .tg-cartao { left: 12px !important; right: 12px; width: auto; max-height: 52vh; }
  }`;

  const h = (tag, props = {}, ...filhos) => {
    const e = document.createElement(tag);
    for (const [k, v] of Object.entries(props)) {
      if (k === 'class') e.className = v;
      else if (k === 'text') e.textContent = v;
      else if (k === 'html') e.innerHTML = v; // só texto fixo deste arquivo
      else if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
      else e.setAttribute(k, v);
    }
    for (const f of filhos) if (f != null) e.append(f);
    return e;
  };
  const visivel = (e) => {
    if (!e) return false;
    const r = e.getBoundingClientRect();
    if (r.width < 4 || r.height < 4) return false;
    const s = getComputedStyle(e);
    return s.visibility !== 'hidden' && s.display !== 'none';
  };
  const achar = (seletores) => {
    for (const s of [].concat(seletores || [])) {
      for (const e of document.querySelectorAll(s)) if (visivel(e)) return e;
    }
    return null;
  };
  const icone = (k, reserva) => {
    const i = window.SintoniaNotaLead?.iconeFiltro?.(k);
    return i ? `<span class="tg-ic">${i.outerHTML}</span>` : reserva;
  };
  const mostrar = (v) => { try { ui()?.mostrar?.(v); } catch { /* tela que a pessoa não pode ver */ } };
  // #chat-aberto usa display: contents (não tem tamanho): confere o nome no topo da conversa.
  const conversaAberta = () => Boolean(ui()?.estado?.aberta) && visivel(document.getElementById('c-nome'));
  const abrirPrimeira = () => {
    mostrar('conversas');
    const linha = achar('#itens .item');
    if (linha) linha.click();
    return Boolean(linha);
  };

  // ------------------------------------------------------------------ os passos
  const PASSOS = [
    {
      titulo: 'Bem-vinda à Sintonia 👋',
      html: () => `<p>A Sintonia junta o WhatsApp de todas as lojas, a nossa IA (a Serena) e a agenda num lugar só.</p>
        <p><b>O que ela tem de diferente:</b></p>
        <ul>
          <li>A <b>Serena</b> atende 24 horas: tira dúvidas, manda a tabela e <b>agenda direto no Trinks</b>.</li>
          <li>O <b>funil anda sozinho</b>: conforme a conversa, a IA muda a cliente de etapa.</li>
          <li>A <b>temperatura</b> de cada cliente (foguinho, termômetro e gelo) mostra quem atender primeiro.</li>
          <li>Todos os <b>chips</b> (números de WhatsApp) das lojas na mesma tela.</li>
        </ul>
        <p>Vou te mostrar cada parte. Use <b>Próximo</b> para seguir e <b>Voltar</b> para rever.</p>`,
    },
    {
      titulo: 'Conversas',
      alvo: ['.lt-grupo[data-grupo="conversas"] > .lt-cab', 'nav [data-vista="conversas"]', '[data-vista="conversas"]'],
      antes: () => mostrar('conversas'),
      html: () => `<p>Aqui ficam <b>todas as conversas</b> com as clientes, de todos os chips. É onde você passa a maior parte do tempo.</p>
        <p>No computador, Conversas também abre os <b>grupos do WhatsApp</b> e o <b>chat da equipe</b>.</p>`,
    },
    {
      titulo: 'Dashboard',
      alvo: ['#lateral [data-vista="painel"]', '[data-vista="painel"]'],
      html: () => `<p>O <b>Dashboard</b> mostra os números do mês: agendamentos, a <b>meta</b>, quantas clientes chegaram e como está cada unidade.</p>
        <p>Vale olhar todo dia para saber se estamos no ritmo da meta.</p>`,
    },
    {
      titulo: 'Ligações (em breve)',
      alvo: ['#lateral [data-vista="ligacoes"]', '[data-vista="ligacoes"]', '#lateral .lt-grupo[data-grupo="atendimento"] > .lt-cab'],
      html: () => `<p>Aqui vão ficar as <b>ligações</b> pela Sintonia.</p>
        <p>⚠️ <b>Ainda não está funcionando.</b> Quando estiver pronto, a gente avisa.</p>`,
    },
    {
      titulo: 'Serena, a nossa IA',
      alvo: ['#lateral [data-vista="serena"]', '[data-vista="serena"]'],
      html: () => `<p>Na tela da <b>Serena</b> você vê o que ela está fazendo e com quem está conversando.</p>
        <p>A gestão pode <b>pausar</b> a Serena para todo mundo (aí a equipe atende tudo) e ligar de novo quando quiser.</p>`,
    },
    {
      titulo: 'A lista de conversas',
      alvo: ['#itens'],
      antes: () => mostrar('conversas'),
      html: () => `<p>Cada linha é uma cliente: foto, nome, a última mensagem e a hora.</p>
        <ul>
          <li>A <b>barrinha colorida</b> à esquerda e o nome antes da mensagem mostram a <b>etapa</b> em que ela está (Em conversa, Agendado...).</li>
          <li>A <b>bolinha com número</b> são as mensagens sem resposta. Ela <b>só some quando alguém responde</b>, mesmo que você abra a conversa.</li>
        </ul>`,
    },
    {
      titulo: 'Foguinho, termômetro e gelo',
      alvo: ['#itens .nl-marca', '#itens'],
      html: () => `<p>No cantinho da foto aparece a <b>temperatura</b> da cliente. Ela se atualiza sozinha a cada mensagem:</p>
        <ul>
          <li>${icone('quente', '🔥')}<b>Quente (foguinho):</b> quer ser atendida em até 2 dias ou tem pressa. <b>Atenda primeiro!</b></li>
          <li>${icone('morno', '🌡️')}<b>Morno (termômetro):</b> ainda não disse a data, ou quer para esta semana.</li>
          <li>${icone('frio', '❄️')}<b>Frio (gelo):</b> quer para a semana que vem em diante, parou de responder ou disse que não quer.</li>
        </ul>
        <p>Quando a cliente agenda, o ícone some: ela já está garantida.</p>`,
    },
    {
      titulo: 'Os chips (números de WhatsApp)',
      alvo: ['#itens .chip-fim', '#itens'],
      html: () => `<p><b>Chip</b> é cada número de WhatsApp das lojas ligado na Sintonia.</p>
        <ul>
          <li>Embaixo da hora aparece o <b>final do número</b> (ex.: •• 4471): assim você sabe <b>por qual chip a cliente chegou</b>.</li>
          <li>A resposta sai sempre <b>pelo mesmo chip</b> em que ela escreveu.</li>
          <li>Se um chip cair (desconectar), a gestão recebe um aviso para ligar de novo.</li>
        </ul>`,
    },
    {
      titulo: 'Buscar e filtrar',
      alvo: ['#bt-filtros', '#busca'],
      html: () => `<p>Use a <b>busca</b> para achar uma cliente pelo nome ou número.</p>
        <p>Em <b>Filtros</b> você separa, por exemplo: <b>não lidas</b>, as que estão com a <b>Serena atendendo</b>, por <b>temperatura</b> (só as quentes), por unidade ou por etapa.</p>`,
    },
    {
      titulo: 'Dentro da conversa',
      precisaConversa: true,
      alvo: ['#c-nome', '#chat-aberto'],
      html: () => `<p>Este é o <b>topo da conversa</b>. Toque no <b>nome</b> para abrir a <b>ficha</b> da cliente: dados, cadastro do Trinks, origem (de qual anúncio veio) e histórico.</p>`,
    },
    {
      titulo: 'Como mover a cliente de etapa',
      precisaConversa: true,
      alvo: ['#chat-aberto [class*="enc-"]', '#f-etapa', '#c-sub', '#chat-aberto'],
      html: () => `<p><b>A IA move sozinha:</b> quando a Serena agenda, a cliente vai para <b>Agendado</b>; depois passa por confirmação e comparecimento conforme a agenda do Trinks.</p>
        <p><b>Para mover você mesma:</b> toque na <b>etapa</b> (debaixo do nome, “Etapa: ● ...”) e escolha a nova. No <b>Pipeline</b> dá para arrastar o cartão de uma coluna para outra.</p>
        <p>Se escolher uma etapa de perda, a Sintonia pede o motivo.</p>`,
    },
    {
      titulo: 'Ligar e desligar a IA nesta conversa',
      precisaConversa: true,
      alvo: ['#modo'],
      html: () => `<p>Este botão escolhe <b>quem atende esta conversa</b>:</p>
        <ul>
          <li><b>Agente de IA:</b> a Serena responde sozinha (IA ligada).</li>
          <li><b>Sugestões:</b> a Serena escreve uma sugestão e <b>você decide</b> se envia.</li>
          <li><b>Minha resposta:</b> você atende e a IA fica <b>desligada</b> nesta conversa.</li>
        </ul>
        <p>Quando a Serena está <b>pausada para todos</b>, dá para ligar ela <b>só nesta conversa</b> pelo mesmo botão.</p>`,
    },
    {
      titulo: 'Mensagens rápidas',
      precisaConversa: true,
      alvo: ['#mais'],
      html: () => `<p>No <b>+</b> você manda <b>fotos, documentos</b> e as <b>Respostas rápidas</b>: textos prontos que a equipe usa sempre (endereço, horário, explicação dos procedimentos...).</p>
        <p>Para criar ou editar as respostas rápidas: menu <b>Atendimento › Respostas rápidas</b>.</p>`,
    },
    {
      titulo: 'Agendar sem sair da conversa',
      precisaConversa: true,
      alvo: ['#topo-agendar'],
      html: () => `<p>Pelo <b>Agendar</b> você marca o horário <b>direto no Trinks</b>, sem sair da conversa. A cliente já vai para a etapa <b>Agendado</b>.</p>`,
    },
    {
      titulo: 'Pipeline (funil de vendas)',
      alvo: ['#lateral .lt-grupo[data-grupo="crm"] > .lt-cab', '[data-vista="funil"]'],
      html: () => `<p>No <b>Pipeline</b> cada cliente é um cartão numa coluna (etapa). Ali aparecem a <b>temperatura</b> e o <b>próximo passo</b> sugerido pela IA.</p>
        <p>Arraste o cartão para mudar de etapa. O que a Serena faz nas conversas já aparece aqui sozinho.</p>`,
    },
    {
      titulo: 'Pronto! 🎉',
      html: () => `<p>Agora você já conhece o principal da Sintonia.</p>
        <p>Para ver de novo é só abrir <b>Tour guiado</b> no menu (no celular: <b>Mais › Tour guiado</b>).</p>`,
    },
  ];

  // ------------------------------------------------------------------ o tour
  let aberto = null;
  function fechar(concluiu) {
    if (!aberto) return;
    aberto.fundo.remove(); aberto.foco.remove(); aberto.cartao.remove();
    removeEventListener('resize', aberto.reposicionar); removeEventListener('scroll', aberto.reposicionar, true); removeEventListener('keydown', aberto.teclas);
    aberto = null;
    gravar(concluiu ? { feitoEm: Date.now() } : { saiuEm: Date.now() });
  }

  function comecar() {
    if (aberto) return;
    document.getElementById('tg-convite')?.remove();
    gravar({ oferecidoEm: Date.now() });
    marcarVisto();
    const fundo = h('div', { class: 'tg-fundo', 'aria-hidden': 'true' });
    const foco = h('div', { class: 'tg-foco' });
    const cartao = h('div', { class: 'tg-cartao', role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': 'tg-titulo' });
    document.body.append(fundo, foco, cartao);
    let i = 0;
    let alvoAtual = null;
    const reposicionar = () => {
      if (!aberto) return;
      const e = alvoAtual && document.contains(alvoAtual) && visivel(alvoAtual) ? alvoAtual : null;
      fundo.classList.toggle('sem-foco', !e);
      foco.style.display = e ? '' : 'none';
      if (!e && innerWidth <= 760) { Object.assign(cartao.style, { top: 'auto', bottom: 'calc(12px + env(safe-area-inset-bottom))' }); return; }
      if (!e) { Object.assign(cartao.style, { left: `calc(50% - ${cartao.offsetWidth / 2}px)`, top: `calc(50% - ${cartao.offsetHeight / 2}px)` }); return; }
      const r = e.getBoundingClientRect();
      const m = 6;
      Object.assign(foco.style, { left: `${r.left - m}px`, top: `${r.top - m}px`, width: `${r.width + 2 * m}px`, height: `${r.height + 2 * m}px` });
      const cw = cartao.offsetWidth, ch = cartao.offsetHeight, W = innerWidth, H = innerHeight;
      if (W <= 760) { // celular: cartão embaixo; se o ponto destacado está embaixo, o cartão vai para cima
        const emCima = r.top + r.height / 2 > H / 2;
        Object.assign(cartao.style, emCima ? { top: '12px', bottom: 'auto' } : { top: 'auto', bottom: 'calc(12px + env(safe-area-inset-bottom))' });
        return;
      }
      let left, top;
      if (r.right + 16 + cw <= W - 12) { left = r.right + 16; top = Math.min(Math.max(12, r.top), H - ch - 12); } // à direita
      else if (r.bottom + 16 + ch <= H - 12) { top = r.bottom + 16; left = Math.min(Math.max(12, r.left), W - cw - 12); } // embaixo
      else if (r.top - 16 - ch >= 12) { top = r.top - 16 - ch; left = Math.min(Math.max(12, r.left), W - cw - 12); } // em cima
      else { left = Math.max(12, W - cw - 12); top = Math.max(12, H - ch - 12); } // alvo grande: no canto
      Object.assign(cartao.style, { left: `${left}px`, top: `${top}px` });
    };
    const ir = async (n) => {
      i = Math.max(0, Math.min(PASSOS.length - 1, n));
      const p = PASSOS[i];
      try { p.antes?.(); } catch { /* segue */ }
      if (p.precisaConversa && !conversaAberta()) mostrar('conversas');
      await new Promise((r) => setTimeout(r, 180)); // a tela troca antes de medir
      alvoAtual = p.precisaConversa && !conversaAberta() ? null : achar(p.alvo);
      if (alvoAtual) alvoAtual.scrollIntoView({ block: 'nearest', inline: 'nearest' });
      const ultimo = i === PASSOS.length - 1;
      const corpo = h('div', { html: p.html() });
      const semConversa = p.precisaConversa && !conversaAberta();
      cartao.replaceChildren(...[
        h('div', { class: 'tg-passo', text: `Passo ${i + 1} de ${PASSOS.length}` }),
        h('h3', { id: 'tg-titulo', text: p.titulo }),
        corpo,
        semConversa ? h('div', { class: 'tg-acao' },
          h('p', { text: 'Para ver isso na tela, abra uma conversa.' }),
          h('button', { class: 'tg-bt', type: 'button', text: 'Abrir a primeira conversa', onclick: () => { if (abrirPrimeira()) setTimeout(() => ir(i), 450); } })) : null,
        h('div', { class: 'tg-barra' }, h('i', { style: `width:${Math.round(((i + 1) / PASSOS.length) * 100)}%` })),
        h('div', { class: 'tg-botoes' },
          ultimo ? null : h('button', { class: 'tg-bt tg-link', type: 'button', text: 'Sair do tour', onclick: () => fechar(false) }),
          h('span', { class: 'tg-espaco' }),
          i > 0 ? h('button', { class: 'tg-bt', type: 'button', text: 'Voltar', onclick: () => ir(i - 1) }) : null,
          h('button', { class: 'tg-bt tg-principal', type: 'button', text: ultimo ? 'Concluir' : 'Próximo', onclick: () => (ultimo ? fechar(true) : ir(i + 1)) })),
      ].filter(Boolean)); // sem filtrar, replaceChildren escreveria null na tela
      reposicionar();
      cartao.querySelector('.tg-principal')?.focus({ preventScroll: true });
    };
    const teclas = (e) => {
      if (e.key === 'Escape') fechar(false);
      else if (e.key === 'ArrowRight') ir(i + 1);
      else if (e.key === 'ArrowLeft') ir(i - 1);
    };
    aberto = { fundo, foco, cartao, reposicionar, teclas };
    addEventListener('resize', reposicionar);
    addEventListener('scroll', reposicionar, true);
    addEventListener('keydown', teclas);
    ir(0);
  }

  // ------------------------------------------------------------------ o convite (só no 1º acesso da pessoa)
  function convidar() {
    if (aberto || document.getElementById('tg-convite')) return;
    gravar({ oferecidoEm: Date.now() });
    marcarVisto();
    const nome = String(ui()?.estado?.eu?.nome || '').trim().split(/\s+/)[0];
    const fundo = h('div', { class: 'tg-fundo sem-foco', id: 'tg-convite' });
    const cartao = h('div', { class: 'tg-cartao', role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': 'tg-convite-tit', style: innerWidth <= 760 ? 'bottom:calc(12px + env(safe-area-inset-bottom))' : 'left:calc(50% - min(190px, 50vw - 16px));top:20vh' },
      h('div', { class: 'tg-passo', text: 'Tour guiado' }),
      h('h3', { id: 'tg-convite-tit', text: `${nome ? `${nome}, quer` : 'Quer'} conhecer a Sintonia por dentro?` }),
      h('p', { text: 'Vou te mostrar onde fica cada coisa: conversas, dashboard, a Serena, a temperatura das clientes (foguinho, termômetro e gelo), os chips, as mensagens rápidas e como ligar, desligar a IA e mover a cliente de etapa.' }),
      h('p', { html: 'São 16 passos e leva <b>uns 5 minutos</b>. Quer começar agora?' }),
      h('div', { class: 'tg-botoes' },
        h('button', { class: 'tg-bt tg-link', type: 'button', text: 'Agora não', onclick: () => fundo.remove() }),
        h('span', { class: 'tg-espaco' }),
        h('button', { class: 'tg-bt tg-principal', type: 'button', text: 'Começar o tour', onclick: () => { fundo.remove(); comecar(); } })));
    fundo.append(cartao);
    document.body.append(fundo);
    cartao.querySelector('.tg-principal')?.focus({ preventScroll: true });
  }

  const outraJanelaAberta = () => [...document.querySelectorAll('dialog[open], [aria-modal="true"], .modal:not([hidden]), .folha:not([hidden])')].some(visivel);
  function talvezConvidar(tentativas = 0) {
    const eu = ui()?.estado?.eu;
    if (!eu || !visivel(document.getElementById('casca')) || outraJanelaAberta()) {
      if (tentativas < 90) setTimeout(() => talvezConvidar(tentativas + 1), 2000); // até 3 minutos esperando a tela ficar livre
      return;
    }
    if (ler().oferecidoEm) return marcarVisto();
    // sem resposta da conta, não convida: melhor não aparecer do que aparecer de novo
    ui().api('/api/conta').then((c) => { if (c?.preferencias?.tourVisto === false && !outraJanelaAberta()) convidar(); }).catch(() => {});
  }

  // ------------------------------------------------------------------ onde abrir quando quiser
  const ICONE = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="8.5"/><path d="m15.5 8.5-2 5-5 2 2-5 5-2Z"/></svg>';
  function botoes() {
    const ref = document.getElementById('lt-pref-notif');
    if (ref && !document.getElementById('lt-tour')) {
      ref.after(h('button', { class: 'lt-item', id: 'lt-tour', type: 'button', title: 'Tour guiado: conheça a Sintonia', html: `${ICONE}<span class="lt-rot">Tour guiado</span>`, onclick: comecar }));
    }
    const cfg = document.getElementById('configuracoes');
    if (cfg) {
      const por = () => {
        if (!cfg.childElementCount || cfg.querySelector('#cfg-tour')) return;
        cfg.append(h('button', { class: 'tg-bt', id: 'cfg-tour', type: 'button', style: 'justify-self:start;display:inline-flex;gap:8px;align-items:center', html: `<span class="tg-ic">${ICONE}</span>Tour guiado: conheça a Sintonia`, onclick: comecar }));
      };
      new MutationObserver(por).observe(cfg, { childList: true });
      por();
    }
  }

  document.head.append(h('style', { text: CSS }));
  window.SintoniaTour = { comecar, convidar };
  const iniciar = () => { botoes(); setTimeout(() => talvezConvidar(), 4000); };
  if (document.readyState === 'loading') addEventListener('DOMContentLoaded', iniciar); else iniciar();
})();
