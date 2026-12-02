/* importar-trinks: aba "Do Trinks" da tela Clientes. Registra window.SintoniaTelas.clientesTrinks.
 * - Cartão "Importar clientes do Trinks" (só a gestão): botão, andamento (página x de y), resumo da última importação
 *   (só contagens) e a chave "Manter sincronizado" (uma vez por dia de madrugada).
 * - Lista dos contatos que vieram do Trinks: nome, telefone, unidades, visitas nos últimos 12 meses e a última visita.
 *   Toque abre o histórico da cliente (historico-trinks: data, unidade, serviço, profissional, valor), com o botão para
 *   abrir a conversa quando ela já tem uma (a importação não cria conversa nem manda mensagem).
 * Dados de /api/clientes/trinks e /api/clientes/trinks/base. Textos do servidor por textContent. Estilos com prefixo .ctt-.
 */
window.SintoniaTelas = window.SintoniaTelas || {};
(() => {
  const s = { st: null, carregando: null, base: null, busca: '', pagina: 0, casa: null, ui: null, espera: null, pedindo: false, hist: null };

  const CSS = `
  .ctt { display: grid; gap: 14px; min-width: 0; }
  .ctt-card { background: var(--vidro-fundo); border: 1px solid var(--vidro-borda); box-shadow: var(--vidro-brilho); border-radius: 22px; padding: 18px 20px; display: grid; gap: 14px; min-width: 0; position: relative; overflow: hidden; -webkit-backdrop-filter: blur(22px) saturate(1.5); backdrop-filter: blur(22px) saturate(1.5); }
  .ctt-card::before { content: ''; position: absolute; left: 20px; right: 20px; top: 0; height: 1px; background: linear-gradient(90deg, transparent, #0ffcbe, #3aa0ff, transparent); opacity: .8; }
  @media (max-width: 760px) { .ctt-card { padding: 16px; border-radius: 18px; } }
  .ctt-topo { display: flex; align-items: flex-start; gap: 14px; flex-wrap: wrap; }
  .ctt-ic { width: 42px; height: 42px; border-radius: 13px; display: grid; place-items: center; flex: none; color: #fff; background: linear-gradient(135deg, #106ebe, #3aa0ff); }
  .ctt-ic svg { width: 22px; height: 22px; }
  .ctt-tit { flex: 1 1 240px; min-width: 0; display: grid; gap: 3px; }
  .ctt-tit b { font-size: 16px; color: var(--texto); }
  .ctt-tit span { font-size: 13.5px; color: var(--sub); line-height: 1.45; }
  .ctt-bt { all: unset; box-sizing: border-box; cursor: pointer; min-height: 40px; padding: 0 18px; border-radius: 999px; display: inline-flex; align-items: center; justify-content: center; gap: 8px; font-size: 14px; font-weight: 700; color: #fff; background: linear-gradient(135deg, #106ebe, #3aa0ff); box-shadow: 0 6px 18px rgba(16, 110, 190, .28); white-space: nowrap; }
  .ctt-bt svg { width: 18px; height: 18px; }
  .ctt-bt[disabled] { opacity: .5; pointer-events: none; }
  .ctt-bt:focus-visible { outline: 2px solid var(--marca-menta); outline-offset: 2px; }
  @media (max-width: 760px) { .ctt-bt { width: 100%; } }
  .ctt-barra { height: 8px; border-radius: 999px; background: var(--vidro-item); border: 1px solid var(--vidro-borda); overflow: hidden; }
  .ctt-barra i { display: block; height: 100%; width: 0; border-radius: 999px; background: linear-gradient(90deg, #106ebe, #3aa0ff); transition: width .4s ease; }
  .ctt-and { display: grid; gap: 6px; font-size: 13.5px; color: var(--sub); }
  .ctt-and b { color: var(--texto); font-weight: 600; }
  .ctt-num { display: grid; grid-template-columns: repeat(auto-fill, minmax(118px, 1fr)); gap: 8px; }
  .ctt-num div { background: var(--vidro-item); border: 1px solid var(--vidro-borda); border-radius: 14px; padding: 10px 12px; display: grid; gap: 2px; }
  .ctt-num b { font-size: 19px; font-weight: 700; color: var(--texto); font-variant-numeric: tabular-nums; }
  .ctt-num span { font-size: 12px; color: var(--sub); }
  .ctt-aviso { font-size: 13.5px; line-height: 1.45; padding: 10px 12px; border-radius: 12px; background: color-mix(in srgb, #f59e0b 14%, transparent); border: 1px solid color-mix(in srgb, #f59e0b 40%, transparent); color: var(--texto); }
  .ctt-rodape { display: flex; align-items: center; justify-content: space-between; gap: 10px 16px; flex-wrap: wrap; padding-top: 12px; border-top: 1px solid var(--vidro-linha); }
  .ctt-sinc { display: flex; align-items: center; gap: 12px; cursor: pointer; min-width: 0; flex: 1 1 260px; }
  .ctt-sinc span { display: grid; gap: 2px; min-width: 0; }
  .ctt-sinc b { font-size: 14px; color: var(--texto); font-weight: 600; }
  .ctt-sinc small { font-size: 12.5px; color: var(--sub); }
  .ctt-chave { position: relative; width: 44px; height: 26px; flex: none; }
  .ctt-chave input { position: absolute; inset: 0; opacity: 0; margin: 0; cursor: pointer; }
  .ctt-chave i { position: absolute; inset: 0; border-radius: 999px; background: var(--vidro-item); border: 1px solid var(--vidro-borda); transition: background .2s; pointer-events: none; }
  .ctt-chave i::after { content: ''; position: absolute; top: 2px; left: 2px; width: 20px; height: 20px; border-radius: 50%; background: #fff; box-shadow: 0 1px 4px rgba(0, 0, 0, .25); transition: transform .2s; }
  .ctt-chave input:checked + i { background: linear-gradient(135deg, #106ebe, #3aa0ff); border-color: transparent; }
  .ctt-chave input:checked + i::after { transform: translateX(18px); }
  .ctt-chave input:focus-visible + i { outline: 2px solid var(--marca-menta); outline-offset: 2px; }
  .ctt-quando { font-size: 12.5px; color: var(--sub); }
  .ctt-pessoa { display: flex; align-items: center; gap: 10px; min-width: 180px; }
  .ctt-av { width: 30px; height: 30px; border-radius: 50%; flex: none; display: grid; place-items: center; font-size: 12px; font-weight: 700; color: #fff; background: linear-gradient(135deg, #0d2240, #106ebe); }
  html[data-tema="escuro"] .ctt-av { background: linear-gradient(135deg, #16395c, #3aa0ff); }
  .ctt-pessoa b { font-weight: 600; overflow: hidden; text-overflow: ellipsis; max-width: 260px; }
  .ctt-uni { display: inline-flex; gap: 4px; flex-wrap: wrap; }
  .ctt-sem { cursor: default !important; }
  .ctt-hist-res { display: flex; flex-wrap: wrap; gap: 6px 18px; font-size: 13.5px; color: var(--sub); }
  .ctt-hist-res b { color: var(--texto); font-weight: 700; font-variant-numeric: tabular-nums; }
  .ctt-hist { display: grid; gap: 0; max-height: 420px; overflow: auto; border: 1px solid var(--vidro-borda); border-radius: 14px; }
  .ctt-hist div { display: grid; grid-template-columns: 92px minmax(0, 1fr) auto; gap: 2px 12px; padding: 10px 12px; border-bottom: 1px solid var(--vidro-linha); font-size: 13.5px; }
  .ctt-hist div:last-child { border-bottom: 0; }
  .ctt-hist span { color: var(--sub); font-variant-numeric: tabular-nums; }
  .ctt-hist b { font-weight: 600; color: var(--texto); overflow: hidden; text-overflow: ellipsis; }
  .ctt-hist em { font-style: normal; font-weight: 600; color: var(--texto); font-variant-numeric: tabular-nums; text-align: right; }
  .ctt-hist small { grid-column: 2 / span 2; color: var(--sub); font-size: 12.5px; }
  .ctt-acoes { display: flex; gap: 8px; flex-wrap: wrap; }
  .ctt-bt-2 { all: unset; box-sizing: border-box; cursor: pointer; min-height: 38px; padding: 0 16px; border-radius: 999px; display: inline-flex; align-items: center; font-size: 14px; font-weight: 600; color: var(--texto); background: var(--vidro-item); border: 1px solid var(--vidro-borda); }
  .ctt-bt-2:focus-visible { outline: 2px solid var(--marca-menta); outline-offset: 2px; }
  @media (max-width: 760px) {
    .ctt-c { display: grid; grid-template-columns: auto minmax(0, 1fr) auto; gap: 2px 10px; align-items: center; padding: 11px 14px; border-bottom: 1px solid var(--vidro-linha); cursor: pointer; }
    .ctt-c:last-child { border-bottom: 0; }
    .ctt-c > .ctt-av { grid-row: 1 / span 2; width: 40px; height: 40px; font-size: 14px; }
    .ctt-c b { font-size: 15px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .ctt-c em { font-style: normal; font-size: 12px; color: var(--sub); }
    .ctt-c small { grid-column: 2 / span 2; font-size: 12.5px; color: var(--sub); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  }
  `;
  const IC = {
    baixar: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M12 4v11M7 10.5l5 5 5-5M5 20h14"/></svg>',
    pessoas: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="9" cy="8" r="3.5"/><path d="M2.5 20a6.5 6.5 0 0 1 13 0"/><path d="M16 4.6a3.5 3.5 0 0 1 0 6.8M18 14.2a6.5 6.5 0 0 1 3.5 5.8"/></svg>',
    lupa: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg>',
  };
  const num = (n) => Number(n || 0).toLocaleString('pt-BR');
  const dataBR = (iso) => (iso ? String(iso).slice(0, 10).split('-').reverse().join('/') : '—');
  const quando = (d) => (d ? new Date(d).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : null);
  const iniciais = (nome, tel) => { const p = String(nome || '').trim().split(/\s+/).filter(Boolean); return p.length ? (p[0][0] + (p.length > 1 ? p[p.length - 1][0] : '')).toUpperCase() : String(tel || '').slice(-2); };

  function estilo() {
    if (document.getElementById('estilo-clientes-trinks')) return;
    const st = document.createElement('style'); st.id = 'estilo-clientes-trinks'; st.textContent = CSS; document.head.append(st);
  }

  /** Busca o andamento (uma vez por abertura da tela, e a cada poucos segundos enquanto importa). */
  function carregar(ui) {
    s.ui = ui;
    s.carregando ??= ui.api('/api/clientes/trinks').then((r) => { s.st = r; return r; }).catch(() => s.st).finally(() => { s.carregando = null; });
    return s.carregando;
  }

  async function carregarBase() {
    if (s.pedindo) return;
    s.pedindo = true;
    try {
      const q = new URLSearchParams({ pagina: String(s.pagina) }); if (s.busca.trim()) q.set('busca', s.busca.trim());
      s.base = await s.ui.api('/api/clientes/trinks/base?' + q.toString());
    } catch { s.base = s.base || { total: 0, itens: [], porPagina: 50 }; } finally { s.pedindo = false; }
    if (s.casa?.isConnected) desenhar();
  }

  /** Enquanto importa, pergunta o andamento a cada 4 s (só com a aba aberta; para sozinho quando termina). */
  function acompanhar() {
    clearTimeout(s.espera);
    if (s.st?.situacao !== 'rodando') return;
    s.espera = setTimeout(async () => {
      if (!s.casa?.isConnected) return;
      const antes = s.st?.ultima?.lidos;
      await carregar(s.ui);
      if (s.st?.situacao !== 'rodando' || s.st?.ultima?.lidos !== antes) carregarBase();
      else desenhar();
    }, 4000);
  }

  async function importar() {
    try { s.st = await s.ui.post('/api/clientes/trinks/importar', {}); s.ui.toast('Importação começou. Pode sair da tela: ela continua sozinha.'); } catch (x) { s.ui.toast(x.message); }
    desenhar();
  }

  async function sincronizar(sim) {
    try { s.st = await s.ui.api('/api/clientes/trinks/config', { method: 'PATCH', body: JSON.stringify({ manterSincronizado: sim }) }); s.ui.toast(sim ? 'Fica sincronizado todo dia de madrugada.' : 'Sincronização diária desligada.'); } catch (x) { s.ui.toast(x.message); }
    desenhar();
  }

  const reais = (v) => Number(v || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });

  /** historico-trinks: abre o histórico da cliente (atendimentos concluídos importados do Trinks). */
  async function abrirHistorico(i) {
    s.hist = { item: i, dados: null, erro: null };
    desenhar();
    try { s.hist.dados = await s.ui.api('/api/clientes/trinks/historico?' + new URLSearchParams({ telefone: i.telefone }).toString()); } catch (x) { if (s.hist) s.hist.erro = x.message || 'Não deu para carregar o histórico.'; }
    if (s.hist?.item === i) { desenhar(); s.casa?.querySelector('.ctt-hist-card')?.scrollIntoView({ block: 'nearest', behavior: 'smooth' }); }
  }

  function historico() {
    const h = s.hist; if (!h) return null;
    const u = s.ui; const el = u.el; const i = h.item;
    const conversa = (u.estado.conversas || []).find((c) => c.telefone === i.telefone);
    const nomeUni = (id) => (s.st?.unidades || []).find((x) => x.id === id)?.nome || id;
    const partes = [el('div', { class: 'ctt-topo' },
      el('span', { class: 'ctt-av', style: 'width:42px;height:42px;font-size:15px', text: iniciais(i.nome, i.telefone) }),
      el('div', { class: 'ctt-tit' }, el('b', { text: i.nome || u.formatarTel(i.telefone) }), el('span', { text: [u.formatarTel(i.telefone), i.unidades.map(nomeUni).join(' e ')].join(' · ') })))];
    if (h.erro) partes.push(el('div', { class: 'ctt-aviso', text: h.erro }));
    else if (!h.dados) partes.push(el('span', { class: 'ctt-quando', text: 'Carregando o histórico…' }));
    else if (!h.dados.itens.length) partes.push(el('span', { class: 'ctt-quando', text: 'Nenhum atendimento concluído no Trinks nos últimos 24 meses.' }));
    else {
      const d = h.dados;
      partes.push(el('div', { class: 'ctt-hist-res' },
        el('span', {}, el('b', { text: num(d.visitas) }), document.createTextNode(d.visitas === 1 ? ' atendimento' : ' atendimentos')),
        el('span', {}, document.createTextNode('desde '), el('b', { text: dataBR(d.primeiraVisita) })),
        d.valorTotal ? el('span', {}, el('b', { text: reais(d.valorTotal) }), document.createTextNode(' no total')) : null));
      partes.push(el('div', { class: 'ctt-hist', role: 'list', 'aria-label': 'Atendimentos da cliente' }, ...d.itens.map((x) => el('div', { role: 'listitem' },
        el('span', { text: dataBR(x.dia) }), el('b', { text: x.servico || 'Atendimento' }), el('em', { text: x.valor === null || x.valor === undefined ? '' : reais(x.valor) }),
        el('small', { text: [x.profissional, nomeUni(x.unidade)].filter(Boolean).join(' · ') })))));
      if (d.itens.some((x) => !x.servico && x.valor === null)) partes.push(el('span', { class: 'ctt-quando', text: 'Atendimentos sem serviço e valor foram gravados antes do detalhe existir: aparecem na próxima importação completa.' }));
    }
    partes.push(el('div', { class: 'ctt-acoes' },
      conversa ? el('button', { type: 'button', class: 'ctt-bt', text: 'Abrir conversa', onclick: () => u.abrir(conversa.id) }) : null,
      el('button', { type: 'button', class: 'ctt-bt-2', text: 'Fechar', onclick: () => { s.hist = null; desenhar(); } })));
    return el('div', { class: 'ctt-card ctt-hist-card', 'aria-live': 'polite' }, ...partes);
  }

  function cartao() {
    const el = s.ui.el; const st = s.st || {};
    const rodando = st.situacao === 'rodando';
    const parou = st.situacao === 'erro' && st.progresso;
    const r = st.ultima;
    const partes = [];
    partes.push(el('div', { class: 'ctt-topo' },
      el('span', { class: 'ctt-ic', html: IC.pessoas }),
      el('div', { class: 'ctt-tit' }, el('b', { text: 'Importar clientes do Trinks' }),
        el('span', { text: 'Traz a base toda de clientes das unidades ligadas ao Trinks para o CRM: nome, telefone, e-mail, nascimento e visitas. Só preenche o que está vazio na ficha. Ninguém recebe mensagem.' })),
      st.podeImportar ? el('button', { type: 'button', class: 'ctt-bt', disabled: rodando ? '' : null, onclick: importar, html: IC.baixar + `<span>${rodando ? 'Importando…' : parou ? 'Continuar importação' : r ? 'Importar de novo' : 'Importar clientes do Trinks'}</span>` }) : null));
    if (rodando && st.progresso) {
      const p = st.progresso;
      const frac = p.passos ? ((p.passo - 1) + (p.totalPaginas ? Math.min(1, (p.pagina - 1) / p.totalPaginas) : 0)) / p.passos : 0;
      const barra = el('div', { class: 'ctt-barra', role: 'progressbar', 'aria-valuemin': '0', 'aria-valuemax': '100', 'aria-valuenow': String(Math.round(frac * 100)), 'aria-label': 'Andamento da importação' }, el('i'));
      barra.firstChild.style.width = `${Math.max(3, Math.round(frac * 100))}%`;
      partes.push(el('div', { class: 'ctt-and' }, barra,
        el('span', {}, el('b', { text: p.o || 'Preparando' }), document.createTextNode(p.totalPaginas ? ` · página ${num(p.pagina)} de ${num(p.totalPaginas)}` : ' · começando'), document.createTextNode(` · etapa ${p.passo} de ${p.passos}`))));
    }
    if (r?.aviso && !rodando) partes.push(el('div', { class: 'ctt-aviso', text: r.aviso }));
    if (r) {
      const caixas = [['lidos', 'lidos no Trinks'], ['novos', 'contatos novos'], ['atualizados', 'fichas completadas'], ['juntados', 'nas duas unidades'], ['semTelefone', 'sem telefone'], ['visitas', 'visitas gravadas'], ...(r.erros ? [['erros', 'com erro']] : [])];
      partes.push(el('div', { class: 'ctt-num', 'aria-label': 'Resumo da última importação' }, ...caixas.map(([k, n]) => el('div', {}, el('b', { text: num(r[k]) }), el('span', { text: n })))));
      const fim = quando(r.terminadaEm);
      partes.push(el('span', { class: 'ctt-quando', text: rodando ? `Começou em ${quando(r.iniciadaEm)} (${r.por}).` : fim ? `${r.tipo === 'diaria' ? 'Última sincronização' : 'Última importação'}: ${fim} (${r.por}).` : `Começou em ${quando(r.iniciadaEm)} e parou no meio.` }));
    }
    if (st.podeImportar) {
      const ch = el('input', { type: 'checkbox', role: 'switch', 'aria-label': 'Manter sincronizado' }); ch.checked = st.manterSincronizado !== false;
      ch.addEventListener('change', () => sincronizar(ch.checked));
      partes.push(el('div', { class: 'ctt-rodape' },
        el('label', { class: 'ctt-sinc' }, el('span', { class: 'ctt-chave' }, ch, el('i')),
          el('span', {}, el('b', { text: 'Manter sincronizado' }), el('small', { text: 'Uma vez por dia, de madrugada, puxa as clientes novas ou alteradas no Trinks e as visitas.' }))),
        st.ultimaSincEm ? el('span', { class: 'ctt-quando', text: `Última sincronização: ${quando(st.ultimaSincEm)}` }) : null));
    }
    return el('div', { class: 'ctt-card' }, ...partes);
  }

  function lista() {
    const u = s.ui; const el = u.el; const b = s.base;
    const conversaDe = (tel) => (u.estado.conversas || []).find((c) => c.telefone === tel);
    const nomeUni = (id) => (s.st?.unidades || []).find((x) => x.id === id)?.nome || id;
    const busca = el('input', { type: 'search', placeholder: 'Buscar por nome ou telefone', 'aria-label': 'Buscar cliente do Trinks', 'data-busca': 'trinks', value: s.busca });
    let t = null;
    busca.addEventListener('input', () => { s.busca = busca.value; s.pagina = 0; clearTimeout(t); t = setTimeout(carregarBase, 300); });
    const filtros = el('div', { class: 'ct-filtros' }, el('label', { class: 'ct-busca' }, el('span', { html: IC.lupa, style: 'display:grid' }), busca));
    if (!b) return [filtros, el('div', { class: 'ct-cartao' }, el('div', { class: 'ct-vazio', text: 'Carregando…' }))];
    if (!b.itens.length) {
      return [filtros, el('div', { class: 'ct-cartao' }, el('div', { class: 'ct-vazio' }, el('b', { text: s.busca ? 'Ninguém com essa busca' : 'Nenhuma cliente do Trinks ainda' }),
        el('span', { text: s.busca ? 'Mude a busca.' : s.st?.podeImportar ? 'Toque em “Importar clientes do Trinks” acima.' : 'Quando a gestão importar, as clientes aparecem aqui.' })))];
    }
    const abrir = (i) => abrirHistorico(i);
    const visitas = (i) => (i.visitasAno === 1 ? '1 visita' : `${num(i.visitasAno)} visitas`);
    const tabela = el('table', { class: 'ct-tab' },
      el('thead', {}, el('tr', {}, ...['Nome', 'Telefone', 'Unidades', 'Visitas (12 meses)', 'Última visita'].map((x) => el('th', { text: x })))),
      el('tbody', {}, ...b.itens.map((i) => {
        const tr = el('tr', { tabindex: '0', title: 'Ver o histórico' },
          el('td', { style: 'padding-left:16px' }, el('span', { class: 'ctt-pessoa' }, el('span', { class: 'ctt-av', text: iniciais(i.nome, i.telefone) }), el('b', { text: i.nome || u.formatarTel(i.telefone) }))),
          el('td', { class: 'ct-sub', text: u.formatarTel(i.telefone) }),
          el('td', {}, el('span', { class: 'ctt-uni' }, ...i.unidades.map((x) => el('span', { class: 'ct-pilula', text: nomeUni(x) })))),
          el('td', { text: num(i.visitasAno) }),
          el('td', { class: 'ct-sub', text: dataBR(i.ultimaVisita) }));
        tr.addEventListener('click', () => abrir(i));
        tr.addEventListener('keydown', (e) => { if (e.key === 'Enter') abrir(i); });
        return tr;
      })));
    const cartoes = el('div', { class: 'ct-cartoes' }, ...b.itens.map((i) => {
      const linha = el('div', { class: 'ctt-c', role: 'button', tabindex: '0' },
        el('span', { class: 'ctt-av', text: iniciais(i.nome, i.telefone) }), el('b', { text: i.nome || u.formatarTel(i.telefone) }), el('em', { text: i.ultimaVisita ? dataBR(i.ultimaVisita) : '' }),
        el('small', { text: [visitas(i) + ' no ano', u.formatarTel(i.telefone), i.unidades.map(nomeUni).join(' e ')].join(' · ') }));
      linha.addEventListener('click', () => abrir(i));
      return linha;
    }));
    const por = b.porPagina || 50; const paginas = Math.max(1, Math.ceil(b.total / por));
    const ir = (p) => { s.pagina = p; carregarBase(); };
    const pag = el('div', { class: 'ct-paginas' }, el('span', { text: `${num(b.total)} ${b.total === 1 ? 'cliente' : 'clientes'} do Trinks` }),
      paginas > 1 ? el('div', {}, el('button', { type: 'button', class: 'ct-bt', disabled: s.pagina === 0 ? '' : null, text: 'Anterior', onclick: () => ir(s.pagina - 1) }), el('span', { text: `${s.pagina + 1} de ${paginas}` }),
        el('button', { type: 'button', class: 'ct-bt', disabled: s.pagina >= paginas - 1 ? '' : null, text: 'Próxima', onclick: () => ir(s.pagina + 1) })) : null);
    return [filtros, el('div', { class: 'ct-cartao' }, el('div', { class: 'ct-rolar' }, tabela), cartoes, pag)];
  }

  function desenhar() {
    const casa = s.casa; if (!casa?.isConnected || !s.ui) return;
    const ativo = document.activeElement; const foco = ativo && casa.contains(ativo) && ativo.dataset?.busca ? ativo.selectionStart : null;
    casa.replaceChildren(s.ui.el('div', { class: 'ctt' }, cartao(), historico(), ...lista()));
    if (foco !== null) { const i = casa.querySelector('[data-busca="trinks"]'); i?.focus(); try { i?.setSelectionRange(foco, foco); } catch { /* campo search */ } }
    acompanhar();
  }

  window.SintoniaTelas.clientesTrinks = {
    carregar,
    /** A empresa tem alguma unidade no Trinks? (a aba só aparece aí) */
    disponivel: () => Boolean(s.st?.disponivel),
    carregado: () => Boolean(s.st),
    desenhar(casa, ui) {
      estilo();
      const nova = s.casa !== casa;
      s.casa = casa; s.ui = ui;
      if (nova || !s.base) { s.base = s.base || null; carregarBase(); }
      desenhar();
      carregar(ui).then(() => desenhar());
    },
  };
})();
