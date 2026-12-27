/* rotas-fontes: endereços organizados do app (window.SintoniaRotas).
 *   Cada tela tem um endereço próprio, em português e estável: /app/dashboard, /app/conversas, /app/conversas/<id>,
 *   /app/pipelines/<funilId>, /app/clientes, /app/agenda, /app/analises/<aba>, /app/configuracoes…
 *   - Trocar de tela = uma entrada nova no histórico (pushState); voltar/avançar do navegador e o voltar do Android
 *     andam pelas telas (popstate). Voltar com uma conversa aberta fecha a conversa (não sai do app).
 *   - Recarregar a página mantém a tela; link direto abre a tela (o servidor serve o app.html para /app/*).
 *   - Links antigos continuam valendo: /app#vista=chat-equipe, /app#conversa=<id>, /app#criativos.
 *   - O painel lateral (painel-lateral.js) também usa o histórico, na mesma URL: quando o próprio app volta no
 *     histórico (history.back/go), o estado da tela é que vale e o endereço é acertado depois.
 * Os nomes internos das vistas (#v-*) não mudam: CAMINHO faz o mapa vista ⇄ caminho.
 * Ganchos no app.html: mostrar(), abrir() e fecharConversa() chamam SintoniaRotas.mudou().
 * rotas-celular: cada entrada nova guarda de onde a pessoa veio (state.origem: tela, área aberta de Configurações,
 *   rolagem) e a entrada de onde ela saiu ganha state.reabrir. Voltar (botão "Voltar" do celular, arrastar da borda,
 *   voltar do navegador/Android) cai na entrada anterior e, se lá havia uma área aberta, ela abre de novo no mesmo
 *   ponto (public/telas/voltar-celular.js). state.seq diz a ordem das entradas (as do painel lateral copiam a da tela). */
(() => {
  const ui = window.Sintonia?.ui;
  if (!ui || !history.pushState) return;
  const $ = (id) => document.getElementById(id);
  const estado = ui.estado;

  // vista interna → caminho no endereço (o que a pessoa vê)
  const CAMINHO = {
    conversas: 'conversas', funil: 'pipelines', painel: 'dashboard', serena: 'serena', ligacoes: 'ligacoes',
    agenda: 'agenda', clientes: 'clientes', tags: 'tags', respostas: 'respostas-rapidas', reunioes: 'agendamento-online',
    grupos: 'grupos', 'chat-equipe': 'chat-equipe', comentarios: 'comentarios' /* comentarios */, rotina: 'rotina', tarefas: 'tarefas', scripts: 'scripts',
    automacoes: 'fluxos', bot: 'chatbot', ia: 'agente-ia',
    relatorios: 'relatorios', desempenho: 'desempenho', analises: 'analises', comercial: 'comercial',
    transmissoes: 'transmissoes', email: 'email-marketing', links: 'rastreamento', criativos: 'criativos',
    acessos: 'acessos', empresa: 'empresa', equipe: 'equipe', configuracoes: 'configuracoes', /* sem-pagamento: saiu planos (/app/plano) */
    conta: 'conta', agendadas: 'mensagens-agendadas', integracoes: 'integracoes', distribuicao: 'rodizio-de-leads', prazos: 'prazo-de-resposta', /* automacao-vendas */ // telas que chegaram junto (empresa-conta, msg-agendada, integracoes)
  };
  const VISTA = {};
  for (const [v, c] of Object.entries(CAMINHO)) { VISTA[c] = v; if (!VISTA[v]) VISTA[v] = v; }
  Object.assign(VISTA, { 'distribuicao-e-prazos': 'distribuicao' /* endereço antigo */, inicio: 'painel', crm: 'funil', funil: 'funil', vendas: 'funil', pipeline: 'funil', 'agente-de-ia': 'ia',
    respostas: 'respostas', relatorio: 'relatorios', atendimento: 'desempenho', mais: 'configuracoes',
    'email': 'email', importar: 'leads', leads: 'leads' });
  const ABAS_CLIENTES = new Set(['clientes', 'empresas', 'importar', 'exportar', 'trinks', 'rfv', 'sem-voltar', 'aniversariantes']); /* clientes-menu: /app/clientes/rfv … */

  const celular = () => innerWidth <= 760;
  const T = () => window.SintoniaTelas || {};
  /** Conversa aberta na tela agora (no celular só conta se está na frente da lista). */
  function conversaAberta() {
    if (estado.vista !== 'conversas' || !estado.aberta) return null;
    if (celular() && !$('v-conversas')?.classList.contains('abrindo')) return null;
    return String(estado.aberta);
  }
  const limpo = (x) => (x == null ? '' : String(x).slice(0, 120));
  /** Endereço da tela que está aberta. */
  function caminhoAtual() {
    const v = estado.vista;
    let sub = '';
    if (v === 'conversas') sub = conversaAberta() || '';
    else if (v === 'funil') { try { sub = limpo(T().funil?.atual?.()); } catch {} }
    else if (v === 'analises') { try { sub = limpo(T().analises?.aba?.()); } catch {} }
    else if (v === 'automacoes') { try { sub = limpo(T().automacoes?.aba?.()); } catch {} } // atendimento-extra: /app/fluxos/follow-up
    else if (v === 'clientes') { try { const a = T().clientes?.aba?.(); if (a && a !== 'clientes') sub = limpo(a); } catch {} } // clientes-menu: /app/clientes/rfv
    return '/app/' + (CAMINHO[v] || encodeURIComponent(v)) + (sub ? '/' + encodeURIComponent(sub) : '');
  }
  const dec = (x) => { try { return decodeURIComponent(x); } catch { return ''; } };
  /** Lê o endereço: { vista, sub } (vista null = /app puro ou desconhecido). */
  function lerCaminho(p = location.pathname) {
    const partes = p.replace(/^\/app\/?/, '').split('/').filter(Boolean).map(dec);
    if (!partes.length) return { vista: null, sub: '' };
    let vista = VISTA[partes[0]] || null;
    let sub = (partes[1] || '').slice(0, 120);
    if (vista === 'leads') { vista = 'clientes'; sub = 'importar'; }
    if (vista === 'clientes' && sub && !ABAS_CLIENTES.has(sub)) sub = '';
    return { vista, sub };
  }
  /** Links antigos: #vista=…, #conversa=…, #criativos. Devolve null se não for um deles. */
  function lerHashAntigo() {
    const h = location.hash.slice(1);
    if (!h) return null;
    if (h === 'criativos') return { vista: 'criativos', sub: '' };
    const q = new URLSearchParams(h);
    const id = q.get('conversa'), v = q.get('vista');
    if (id) return { vista: 'conversas', sub: id.slice(0, 120) };
    if (v && !v.startsWith('conexoes')) { const r = lerCaminho('/app/' + v); return r.vista ? r : { vista: v, sub: '' }; }
    return null;
  }

  // ---------------------------------------------------------------- voltas do próprio app no histórico
  // O painel lateral e este arquivo voltam no histórico para desfazer entradas (fechar painel, fechar conversa).
  // Enquanto essa volta não termina, o estado da tela é que vale: nada de aplicar o endereço velho por cima.
  let pendentes = 0, atrasado = false, tempo = 0;
  const hb = history.back.bind(history), hg = history.go.bind(history);
  const contar = () => { pendentes++; clearTimeout(tempo); tempo = setTimeout(() => { pendentes = 0; if (atrasado) { atrasado = false; mudou(); } }, 1200); };
  try {
    history.back = () => { contar(); hb(); };
    history.go = (n) => { if (n) contar(); hg(n); };
  } catch { /* navegador não deixa trocar: segue sem a proteção */ }

  let pronto = false, aplicando = false;
  /* rotas-celular: número de ordem das entradas (sobe sempre, mesmo depois de recarregar) */
  let seqAtual = Number(history.state?.seq) || 0;
  const novoSeq = () => (seqAtual = Math.max(seqAtual + 1, Date.now()));
  const V = () => window.SintoniaVoltar;
  const marca = (anterior) => ({ ...(history.state && typeof history.state === 'object' ? history.state : {}), sintoniaRota: 1, rotaAnterior: anterior, seq: Number(history.state?.seq) || novoSeq() });
  /* vistoria: duas mudanças de tela no mesmo toque (ex.: ui.abrir = mostrar('conversas') + abrir(id), vindo do Pipeline,
     da Agenda ou de uma notificação) viram UMA entrada no histórico. Antes ficava uma entrada a mais (/app/conversas ou a
     conversa anterior) e o "voltar" caía nela em vez de voltar para a tela de onde a pessoa veio. */
  let recem = null;
  function trocarEndereco(novo, empurrar) {
    if (novo === location.pathname) return;
    try {
      if (empurrar && recem && recem === location.pathname && history.state?.sintoniaRota) {
        history.replaceState({ ...history.state }, '', novo);
        recem = novo;
        V()?.guardar?.(history.state);
        V()?.atualizar?.();
        return;
      }
      if (empurrar) {
        // rotas-celular: de onde veio (fica na entrada nova) e o que reabrir ao voltar (fica na entrada de onde saiu)
        let origem = null, reabrir = null;
        try { ({ origem, reabrir } = V()?.saida?.(location.pathname, novo) || {}); } catch (x) { console.error(x); }
        const daqui = { ...marca(history.state?.rotaAnterior) };
        if (reabrir) daqui.reabrir = reabrir; else delete daqui.reabrir;
        history.replaceState(daqui, '', location.pathname + location.search + location.hash);
        history.pushState({ sintoniaRota: 1, rotaAnterior: location.pathname, seq: novoSeq(), ...(origem ? { origem } : {}) }, '', novo); // entrada nova: sem o estado do painel
        recem = novo; setTimeout(() => { recem = null; }, 0); /* vistoria */
        V()?.guardar?.(history.state);
      } else history.replaceState(marca(history.state?.rotaAnterior), '', novo + location.search + location.hash);
    } catch {}
    V()?.atualizar?.();
  }

  /** A tela mudou (mostrar, abrir conversa, fechar conversa, clique numa aba): o endereço acompanha.
   *  op.fechar: fechou a conversa — se a entrada anterior é a lista, volta nela (não empilha). */
  function mudou(op = {}) {
    if (!pronto || aplicando) return;
    if (pendentes > 0) { atrasado = true; return; }
    const novo = caminhoAtual();
    if (novo === location.pathname) return;
    const st = history.state || {};
    if (op.fechar && st.sintoniaRota && !st.sintoniaPainel && st.rotaAnterior === novo) { contar(); atrasado = true; hb(); return; }
    trocarEndereco(novo, !op.trocar);
  }

  /** Mostra a tela pedida pelo endereço (recarregar, link direto, voltar/avançar). */
  function aplicar(r) {
    if (!r?.vista) return;
    aplicando = true;
    try {
      const t = T();
      if (r.vista === 'funil' && r.sub) t.funil?.abrirFunil?.(r.sub);
      if (r.vista === 'analises' && r.sub && r.sub !== t.analises?.aba?.()) t.analises?.focar?.(r.sub);
      if (r.vista === 'clientes') t.clientes?.irAba?.(r.sub || 'clientes'); // clientes-menu: /app/clientes = a lista de todos
      if (r.vista === 'automacoes') t.automacoes?.irAba?.(r.sub || 'fluxos', false); // atendimento-extra
      if (r.vista !== estado.vista || (r.sub && r.vista !== 'conversas') || r.vista === 'automacoes') ui.mostrar(r.vista);
      if (r.vista === 'conversas') {
        const aberta = conversaAberta();
        if (r.sub && r.sub !== aberta) ui.abrir(r.sub);
        else if (!r.sub && aberta) {
          if (celular()) $('voltar')?.click();
          else ui.fecharConversa?.();
        }
      }
    } catch (x) { console.error(x); } finally { aplicando = false; }
    // a tela pode ter ido para outro lugar (ex.: atendente não configura a IA → Serena): o endereço acompanha
    setTimeout(() => { if (!pendentes) trocarEndereco(caminhoAtual(), false); }, 0);
  }

  addEventListener('popstate', (e) => {
    if (!pronto) return;
    /* rotas-celular: voltou de outra tela (não só fechou um painel) para uma entrada que tinha algo aberto */
    const seqDe = seqAtual, seqPara = Number(e.state?.seq) || 0;
    if (seqPara) seqAtual = seqPara;
    const voltouDeTela = seqPara && seqDe && seqPara < seqDe;
    if (pendentes > 0) {
      pendentes--;
      if (!pendentes) clearTimeout(tempo);
      setTimeout(() => { if (!pendentes) { atrasado = false; mudou(); } }, 0);
      return;
    }
    if (e.state?.sintoniaPainel && window.SintoniaPainel?.aberto?.()) return; // o painel cuida das próprias páginas
    const r = lerCaminho();
    if (!r.vista) { setTimeout(() => trocarEndereco(caminhoAtual(), false), 0); return; }
    aplicar(r);
    // depois deste popstate (o painel lateral também ouve o mesmo evento e fecharia o que abrisse agora)
    if (voltouDeTela && e.state?.reabrir && estado.vista === r.vista) { const m = e.state.reabrir; setTimeout(() => { try { if (estado.vista === m.vista) V()?.reabrir?.(m); } catch (x) { console.error(x); } }, 0); }
    V()?.atualizar?.();
  });

  // Voltar da conversa (seta, arrastar da borda no celular): fecha sem empilhar outra entrada.
  $('voltar')?.addEventListener('click', () => mudou({ fechar: true }));
  // Abas dentro da tela (pipeline escolhido, aba das Análises): mudam no clique, o endereço vem logo depois.
  const depois = () => setTimeout(() => mudou(), 0);
  document.addEventListener('click', depois, true);
  document.addEventListener('change', depois, true);
  // O que muda sozinho (ex.: pipeline padrão carregado): acerta o endereço sem criar entrada nova.
  setInterval(() => { if (pronto && !pendentes && !aplicando && !document.hidden) mudou({ trocar: true }); }, 1500);

  // ---------------------------------------------------------------- abertura
  const r0 = lerHashAntigo() || lerCaminho();
  const doHash = !!lerHashAntigo();
  if (doHash) { try { history.replaceState(history.state, '', location.pathname + location.search); } catch {} } // o link antigo é tratado aqui
  (async () => {
    // espera o app saber quem entrou (a tela da IA, por exemplo, muda conforme o papel)
    for (let i = 0; i < 80 && !estado.eu; i++) await new Promise((ok) => setTimeout(ok, 100));
    if (r0.vista) aplicar(r0);
    pronto = true;
    setTimeout(() => {
      try { history.replaceState(marca(history.state?.rotaAnterior), '', caminhoAtual() + location.search + location.hash); } catch {}
    }, 0);
  })();

  /* rotas-celular: volta para a tela de onde a pessoa veio (botão "Voltar" e arrastar da borda no celular).
   * Com origem: anda para trás no histórico (o popstate acima mostra a tela e reabre a área). Sem origem (entrou
   * direto pelo endereço): vai para Configurações no lugar desta entrada. Devolve false se não havia para onde voltar. */
  function voltar() {
    const o = history.state?.origem;
    const passos = Math.max(1, Math.min(20, Number(o?.passos) || 1));
    if (o && history.length > passos) { try { hg(-passos); return true; } catch {} }
    const destino = lerCaminho(o?.caminho || '/app/configuracoes').vista || 'configuracoes';
    aplicar({ vista: destino, sub: '' });
    setTimeout(() => { trocarEndereco(caminhoAtual(), false); try { const st = { ...(history.state || {}) }; delete st.origem; history.replaceState(st, ''); } catch {} V()?.atualizar?.(); }, 0);
    return true;
  }

  window.SintoniaRotas = { mudou, caminho: caminhoAtual, ler: lerCaminho, CAMINHO, voltar, ir: (caminho) => { const r = lerCaminho(caminho); if (r.vista) { aplicar(r); setTimeout(() => mudou(), 0); } } };
})();
