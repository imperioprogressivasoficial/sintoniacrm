/* reorganizar-funil (dono 28/11): Pipeline › ⋯ › Reorganizar com a IA.
 * A IA lê as conversas e põe cada lead na etapa certa do funil Atendimento, em silêncio (nada é enviado às clientes,
 * nenhuma automação dispara). Aqui a gestão vê o resumo da última vez (só números) e pode rodar de novo, com confirmação.
 * - GET  /api/funis/reorganizar  → { ultima: { rodadaEm, resumo } | null, rodando }
 * - POST /api/funis/reorganizar  → começa em segundo plano
 * Abre num painel lateral (window.SintoniaPainel): window.SintoniaFunilReorganizar.abrir(ui).
 * Texto do servidor entra sempre por textContent (ui.el(..., { text })). */
(() => {
  const I = (d) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
  const IC = {
    ia: I('<path d="M12 3v3M12 18v3M3 12h3M18 12h3"/><path d="m6.5 6.5 2 2M15.5 15.5l2 2M6.5 17.5l2-2M15.5 8.5l2-2"/><circle cx="12" cy="12" r="3"/>'),
    silencio: I('<path d="M4 9v6h4l5 4V5L8 9Z"/><path d="m17 9 4 6M21 9l-4 6"/>'),
    mao: I('<path d="M8 13V6.5a1.5 1.5 0 0 1 3 0V12"/><path d="M11 11.5V5a1.5 1.5 0 0 1 3 0v6.5"/><path d="M14 11.5V7a1.5 1.5 0 0 1 3 0v7a6 6 0 0 1-6 6h-.5a6 6 0 0 1-4.7-2.3L4 15.5a1.6 1.6 0 0 1 2.5-2L8 15"/>'),
  };
  const NOMES = { entrada: 'Novo lead', em_conversa: 'Em atendimento', reagendar: 'Reagendar', sem_resposta: 'Follow up', agendada: 'Agendado', confirmacao: 'Confirmação', compareceu: 'Finalizado', perdida: 'Perdido' };
  const ORDEM = ['entrada', 'em_conversa', 'reagendar', 'sem_resposta', 'agendada', 'confirmacao', 'compareceu', 'perdida'];
  const CSS = `
  .fz { display: grid; gap: 14px; }
  .fz-intro { margin: 0; color: var(--sub); font-size: 14px; line-height: 1.45; }
  .fz-cartao { padding: 14px; border-radius: 18px; background: var(--painel); border: 1px solid var(--linha); display: grid; gap: 10px; }
  .fz-linha { display: grid; grid-template-columns: 36px 1fr; gap: 12px; align-items: start; }
  .fz-ic { width: 36px; height: 36px; border-radius: 12px; display: grid; place-items: center; color: #fff; background: linear-gradient(135deg, #106ebe, #3aa0ff); }
  .fz-ic svg { width: 20px; height: 20px; }
  .fz-linha h4 { margin: 0; font-size: 15px; font-weight: 700; line-height: 1.3; }
  .fz-linha p { margin: 2px 0 0; font-size: 13.5px; color: var(--sub); line-height: 1.4; }
  .fz-numeros { display: grid; grid-template-columns: repeat(auto-fit, minmax(120px, 1fr)); gap: 8px; }
  .fz-num { padding: 10px 12px; border-radius: 14px; background: color-mix(in srgb, var(--texto) 4%, transparent); border: 1px solid var(--linha); }
  .fz-num b { display: block; font-size: 20px; font-weight: 800; line-height: 1.1; font-variant-numeric: tabular-nums; }
  .fz-num span { font-size: 12.5px; color: var(--sub); }
  .fz-etapas { display: grid; gap: 6px; margin: 0; padding: 0; list-style: none; }
  .fz-etapas li { display: flex; justify-content: space-between; gap: 10px; font-size: 14px; padding: 6px 2px; border-bottom: 1px solid var(--linha); }
  .fz-etapas li:last-child { border-bottom: 0; }
  .fz-etapas b { font-variant-numeric: tabular-nums; }
  .fz-titulo { margin: 4px 2px 0; font-size: 12px; font-weight: 800; letter-spacing: .06em; text-transform: uppercase; color: var(--sub); }
  .fz-aviso { padding: 10px 12px; border-radius: 12px; background: color-mix(in srgb, #3aa0ff 12%, transparent); font-size: 13.5px; line-height: 1.4; }
  .fz-aviso.forte { background: color-mix(in srgb, #f5a524 16%, transparent); }
  .fz-botao { min-height: 46px; border-radius: 14px; border: 0; font: inherit; font-size: 15px; font-weight: 700; color: #fff; cursor: pointer; padding: 0 18px;
    background: linear-gradient(135deg, #106ebe, #3aa0ff); box-shadow: inset 0 0 0 1px rgba(15, 252, 190, .35); }
  .fz-botao.armado { background: #0d2240; box-shadow: inset 0 0 0 1.5px #0ffcbe; }
  html[data-tema="escuro"] .fz-botao.armado { background: #0b1a30; }
  .fz-botao:disabled { opacity: .6; cursor: default; }
  .fz-botao:focus-visible { outline: 2px solid #0ffcbe; outline-offset: 2px; }
  .fz-acoes { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; }
  .fz-cancelar { min-height: 46px; border-radius: 14px; border: 1px solid var(--linha); background: transparent; color: var(--texto); font: inherit; font-size: 14px; padding: 0 14px; cursor: pointer; }
  .fz-rodape { margin: 0 2px; font-size: 12.5px; color: var(--sub); }
  `;
  function estilo() {
    if (document.getElementById('fz-estilo')) return;
    document.head.append(Object.assign(document.createElement('style'), { id: 'fz-estilo', textContent: CSS }));
  }
  const n = (x) => (Number(x) || 0).toLocaleString('pt-BR');
  const quandoTexto = (iso) => { const d = new Date(iso); return `${d.toLocaleDateString('pt-BR')} às ${d.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}`; };

  async function abrir(ui) {
    const P = window.SintoniaPainel;
    if (!P || !ui) return;
    estilo();
    const { el } = ui;
    let dados = null;
    let corpo = null;
    let armado = false;
    let espera = null;

    async function carregar() {
      try { dados = await ui.api('/api/funis/reorganizar'); } catch (e) { dados = { erro: e && e.status ? e.message : 'Não deu para carregar agora.' }; }
      desenhar();
      clearTimeout(espera);
      // Enquanto roda, confere de novo de tempos em tempos (só com o painel aberto).
      if (corpo && dados && dados.rodando) espera = setTimeout(carregar, 5000);
    }

    async function rodar() {
      try {
        await ui.api('/api/funis/reorganizar', { method: 'POST', body: '{}' });
        ui.toast('Reorganização começou. Nenhuma mensagem vai para as clientes.');
      } catch (e) { ui.toast(e && e.status ? e.message : 'Não deu para começar. Confira a internet.'); }
      armado = false;
      await carregar();
    }

    function numero(valor, rotulo) { return el('div', { class: 'fz-num' }, el('b', { text: n(valor) }), el('span', { text: rotulo })); }

    function resumo(r, rodadaEm) {
      const f = r.ficaram || {};
      const ficaram = (f.semCerteza || 0) + (f.antigas || 0) + (f.movidasAMao || 0) + (f.semIa || 0) + (f.mudaramDurante || 0) + (f.erros || 0);
      const etapas = ORDEM.filter((k) => r.porEtapa && r.porEtapa[k]);
      const situacao = r.situacao === 'rodando' ? (dados.rodando ? 'Rodando agora…' : 'Foi interrompida (o servidor reiniciou). Pode rodar de novo.')
        : r.situacao === 'falhou' ? 'Não terminou. Pode rodar de novo.' : `Feita em ${quandoTexto(r.fim || rodadaEm)}.`;
      return el('section', { class: 'fz-cartao', 'aria-live': 'polite' },
        el('h3', { class: 'fz-titulo', text: r.chave === 'inicial' ? 'Primeira reorganização (automática)' : `Última vez, por ${r.por || 'alguém da gestão'}` }),
        el('p', { class: 'fz-intro', text: situacao }),
        el('div', { class: 'fz-numeros' },
          numero(r.total, 'conversas olhadas'),
          numero(r.movidas, 'mudaram de etapa'),
          numero(r.pelaIa, 'pela leitura da IA'),
          numero(r.pelaRegra, 'por regra certa (agenda)'),
          numero(r.jaCertas, 'já estavam certas'),
          numero(ficaram, 'ficaram onde estavam')),
        etapas.length ? el('h3', { class: 'fz-titulo', text: 'Para onde foram' }) : null,
        etapas.length ? el('ul', { class: 'fz-etapas' }, ...etapas.map((k) => el('li', {}, el('span', { text: NOMES[k] || k }), el('b', { text: n(r.porEtapa[k]) })))) : null,
        ficaram ? el('p', { class: 'fz-rodape', text: [
          f.semCerteza ? `${n(f.semCerteza)} sem certeza da IA` : '',
          f.antigas ? `${n(f.antigas)} sem conversa nos últimos 60 dias` : '',
          f.movidasAMao ? `${n(f.movidasAMao)} movidas à mão pela equipe nas últimas 12 h` : '',
          f.mudaramDurante ? `${n(f.mudaramDurante)} tiveram mensagem nova durante a leitura` : '',
          f.semIa ? `${n(f.semIa)} sem a IA` : '',
          f.erros ? `${n(f.erros)} com erro` : '',
        ].filter(Boolean).join(' · ') + '.' }) : null,
        r.iaParou ? el('div', { class: 'fz-aviso forte', text: r.iaParou }) : null,
      );
    }

    function desenhar() {
      if (!corpo) return;
      if (!dados) { corpo.replaceChildren(el('p', { class: 'fz-intro', text: 'Carregando…' })); return; }
      if (dados.erro) { corpo.replaceChildren(el('p', { class: 'fz-intro', text: dados.erro })); return; }
      const bt = el('button', { class: 'fz-botao' + (armado ? ' armado' : ''), type: 'button', text: dados.rodando ? 'Rodando…' : armado ? 'Confirmar: reorganizar agora' : (dados.ultima ? 'Reorganizar de novo' : 'Reorganizar agora') });
      bt.disabled = Boolean(dados.rodando);
      bt.addEventListener('click', () => { if (!armado) { armado = true; desenhar(); return; } bt.disabled = true; rodar(); });
      const cancelar = armado ? el('button', { class: 'fz-cancelar', type: 'button', text: 'Cancelar' }) : null;
      cancelar?.addEventListener('click', () => { armado = false; desenhar(); });
      const linha = (icone, titulo, texto) => el('div', { class: 'fz-linha' }, el('span', { class: 'fz-ic', html: icone }), el('div', {}, el('h4', { text: titulo }), el('p', { text: texto })));
      corpo.replaceChildren(el('div', { class: 'fz' },
        el('p', { class: 'fz-intro', text: 'A IA lê as conversas e coloca cada lead na etapa certa do funil Atendimento: Novo lead, Em atendimento, Reagendar, Follow up, Agendado, Finalizado ou Perdido.' }),
        el('section', { class: 'fz-cartao' },
          linha(IC.silencio, 'Em silêncio', 'Nenhuma mensagem vai para as clientes e nenhuma automação dispara. Só muda a etapa.'),
          linha(IC.ia, 'Primeiro a agenda, depois a IA', 'Horário marcado vai para o Agendado da unidade; pediu para remarcar vai para Reagendar. O resto a IA lê (conversas dos últimos 60 dias). Sem certeza, fica onde está.'),
          linha(IC.mao, 'A equipe vence', 'Quem alguém da equipe moveu à mão nas últimas 12 horas não muda.')),
        dados.ultima ? resumo(dados.ultima.resumo, dados.ultima.rodadaEm) : el('div', { class: 'fz-aviso', text: 'Ainda não rodou nesta empresa.' }),
        armado ? el('div', { class: 'fz-aviso', text: 'Confirme: a IA vai ler as conversas agora e mudar as etapas. Leva alguns minutos e usa créditos da IA.' }) : null,
        el('div', { class: 'fz-acoes' }, bt, cancelar),
      ));
    }

    const montar = (c) => { corpo = c; desenhar(); };
    const sair = () => { corpo = null; clearTimeout(espera); };
    if (P.aberto() && !P.aberto('funil-reorganizar')) P.empurrar({ titulo: 'Reorganizar com a IA', montar, aoSair: sair });
    else P.abrir({ id: 'funil-reorganizar', titulo: 'Reorganizar com a IA', larga: true, montar, aoFechar: sair });
    await carregar();
  }

  window.SintoniaFunilReorganizar = { abrir };
})();
