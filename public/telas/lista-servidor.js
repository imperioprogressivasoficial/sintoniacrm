/* robustez + filtros-servidor: lista de Conversas sem corte e com os filtros no servidor (window.SintoniaListaServidor).
 *
 * Sem filtro ("Todas"): o servidor manda as conversas mais recentes (padrão 300) a cada 4 s, com ETag (sem novidade =
 * 304, nada é baixado), e a rolagem infinita pede as páginas seguintes (?antes=<cursor>).
 *
 * filtros-servidor (dono 30/11): com qualquer filtro ligado (chip Não lidas, Esperando, IA, Radar; painel: quem atende,
 * unidade, etapa, etiqueta, origem; a pasta Arquivadas; pesquisa com 2+ letras), a lista pede /api/conversas?f=... e o
 * SERVIDOR filtra todas as conversas no banco — antes o aparelho filtrava só as já carregadas (até ~3.000), errava com
 * mais clientes que isso e pesava no celular. A página filtrada também é pedida a cada 4 s (mensagem nova aparece com
 * o filtro ligado) e tem a própria rolagem infinita. Os números ("Não lidas 6", painel de filtros, "Arquivadas", Radar
 * e o "Mostrar N conversas") vêm contados no banco (cabeçalho x-sintonia-contagens e x-sintonia-total).
 *
 * A lista da tela continua sendo `estado.conversas` (app.html): `juntar` devolve a página recente + as páginas mais
 * antigas + o que o filtro do servidor trouxe, sem repetir, da mais recente para a mais antiga. A tela continua passando
 * o filtro dela por cima (a resposta já vem filtrada; enquanto o servidor responde, a tela mostra o que já tem).
 * Nada aqui muda o visual.
 */
(() => {
  const LIMITE = 300;
  const MAX_EXTRAS = 3000;
  let base = [];
  const extras = new Map();
  let fim = false;
  let carregando = null;
  /** Contagens do pedido sem filtro (o do app a cada 4 s). */
  let contBase = null;
  /** O filtro ligado agora (chave = parâmetros do pedido; '' = sem filtro). */
  const F = { chave: '', pagina: [], extras: new Map(), proximo: '', total: null, contagens: null, pronta: false, pedido: 0, texto: '', espera: 0 };

  const ordenar = (a, b) => (new Date(b.atualizadaEm) - new Date(a.atualizadaEm)) || (a.id < b.id ? 1 : a.id > b.id ? -1 : 0);
  const cursorDe = (c) => {
    const s = `${new Date(c.atualizadaEm).toISOString()}|${c.id}`;
    return btoa(unescape(encodeURIComponent(s))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  };
  const avisar = () => dispatchEvent(new CustomEvent('sintonia:lista'));
  const lerContagens = (h) => { if (!h) return null; try { return JSON.parse(decodeURIComponent(h)); } catch { return null; } };

  async function pedir(qs) {
    const r = await fetch('/api/conversas?' + qs, { credentials: 'same-origin' });
    if (!r.ok) throw new Error('lista ' + r.status);
    const texto = await r.text();
    const total = r.headers.get('x-sintonia-total');
    return { lista: JSON.parse(texto), texto, proximo: r.headers.get('x-sintonia-proximo') || '', total: total === null ? null : Number(total), contagens: lerContagens(r.headers.get('x-sintonia-contagens')) };
  }

  // ---------------------------------------------------------------- qual filtro está ligado
  const termoDe = (chave) => new URLSearchParams(chave).get('q') || '';
  /** Parâmetros do filtro da tela ('' = nenhum; null = a tela ainda não montou). */
  function parametros() {
    const e = window.Sintonia?.ui?.estado;
    if (!e) return null;
    const busca = String(e.busca || '').trim();
    const arquivo = !!window.SintoniaConversaExtra?.emArquivo?.();
    const origem = window.SintoniaRastreio?.filtro?.() || '';
    const etapas = [...(e.etapasFiltro || [])].sort();
    const chip = e.filtro && e.filtro !== 'todas' ? e.filtro : '';
    const calores = [...(e.caloresFiltro || [])].sort(); /* nota-lead */
    if (!chip && !e.quem && !e.unidadeFiltro && !etapas.length && !e.tagFiltro && !origem && !arquivo && busca.length < 2 && !calores.length) return '';
    const p = new URLSearchParams({ f: chip || 'todas' });
    if (e.quem) p.set('quem', e.quem);
    if (e.unidadeFiltro) p.set('unidade', e.unidadeFiltro);
    if (etapas.length) p.set('etapa', etapas.join(','));
    if (calores.length) p.set('calor', calores.join(','));
    if (e.tagFiltro) p.set('tag', e.tagFiltro);
    if (origem) p.set('origem', origem);
    if (arquivo) p.set('arquivo', '1');
    if (busca) p.set('q', busca);
    return p.toString();
  }
  /** Arquivo e pesquisa mudam a base do painel: esses pedidos trazem as contagens deles. */
  const painelAberto = () => !!window.SintoniaPainel?.aberto?.('filtros');
  const precisaContagens = (chave) => { const p = new URLSearchParams(chave); return p.has('arquivo') || p.has('q'); };

  /** Chamado a cada desenho da lista: se o filtro mudou, pede a primeira página filtrada ao servidor. */
  function verificar() {
    const k = parametros();
    if (k === null || k === F.chave) return;
    const digitando = Boolean((F.chave && k && termoDe(F.chave) !== termoDe(k)) || (!F.chave && termoDe(k)));
    Object.assign(F, { chave: k, pagina: [], proximo: '', total: null, contagens: null, pronta: false, texto: '' });
    F.extras.clear();
    F.pedido++;
    clearTimeout(F.espera); F.espera = 0;
    // Sem filtro de novo: a lista volta a ser só a recente (o que o filtro trouxe sai).
    if (!k) { setTimeout(avisar, 0); return; }
    F.espera = setTimeout(() => { F.espera = 0; void carregarFiltro(); }, digitando ? 280 : 0); // pesquisa: espera parar de digitar
  }

  async function carregarFiltro() {
    const k = F.chave;
    if (!k) return;
    const meu = ++F.pedido;
    try {
      const r = await pedir(`${k}${precisaContagens(k) ? `&contagens=${painelAberto() ? 2 : 1}` : ''}&limite=${LIMITE}`);
      if (meu !== F.pedido || k !== F.chave) return;
      const mudou = r.texto !== F.texto || r.total !== F.total || JSON.stringify(r.contagens) !== JSON.stringify(F.contagens);
      F.texto = r.texto;
      // Já rolou para as páginas seguintes e uma conversa nova entrou no topo: as do fim da página 1 que ainda passam
      // no filtro "desceram" para a página 2 (que já estava carregada a partir delas): ficam guardadas, sem buraco.
      // As que eram mais novas que o fim da página nova e sumiram saíram do filtro (ex.: foram lidas) e saem da tela.
      const ultimaNova = r.lista.at(-1);
      if (F.extras.size && r.proximo && ultimaNova) {
        const novas = new Set(r.lista.map((c) => c.id));
        for (const c of F.pagina) if (!novas.has(c.id) && ordenar(c, ultimaNova) > 0) F.extras.set(c.id, c);
      }
      F.pagina = r.lista;
      for (const c of r.lista) F.extras.delete(c.id);
      if (!F.extras.size) F.proximo = r.proximo;
      F.total = r.total;
      F.contagens = r.contagens;
      F.pronta = true;
      if (mudou) avisar();
    } catch { /* sem rede: a tela continua com o que tem e tenta de novo na próxima atualização */ }
  }

  /** Página recente (do servidor) + páginas mais antigas + o que o filtro trouxe. Sem `lista`, usa a última recebida. */
  function juntar(lista) {
    if (Array.isArray(lista)) {
      base = lista;
      // Conversa que voltou para a página recente sai dos "a mais" (vale a versão nova).
      for (const c of lista) extras.delete(c.id);
    }
    if (!extras.size && !F.pagina.length && !F.extras.size) return base.slice();
    const vistos = new Set(); const out = [];
    const por = (xs) => { for (const c of xs) if (!vistos.has(c.id)) { vistos.add(c.id); out.push(c); } };
    por(base); por(extras.values()); por(F.pagina); por(F.extras.values());
    return out.sort(ordenar);
  }

  async function maisAntigas() {
    if (carregando) return carregando;
    if (F.chave) {
      // Filtro ligado: a página seguinte do filtro, pelo cursor do servidor.
      if (!F.pronta || !F.proximo) return;
      const k = F.chave;
      carregando = (async () => {
        try {
          const r = await pedir(`${k}&limite=${LIMITE}&antes=${encodeURIComponent(F.proximo)}`);
          if (k !== F.chave) return;
          for (const c of r.lista) F.extras.set(c.id, c);
          F.proximo = r.proximo;
          if (r.lista.length) avisar();
        } catch { /* sem rede: tenta de novo na próxima rolagem */ }
        finally { carregando = null; }
      })();
      return carregando;
    }
    if (fim) return;
    const todas = [...base, ...[...extras.values()].filter((c) => !base.some((b) => b.id === c.id))].sort(ordenar);
    const ultima = todas.at(-1);
    if (!ultima || todas.length < LIMITE) { fim = todas.length < LIMITE && !!ultima; return; }
    if (extras.size >= MAX_EXTRAS) return;
    carregando = (async () => {
      try {
        const pagina = await pedir(`limite=${LIMITE}&antes=${encodeURIComponent(cursorDe(ultima))}`);
        for (const c of pagina.lista) if (!base.some((b) => b.id === c.id)) extras.set(c.id, c);
        if (pagina.lista.length < LIMITE) fim = true;
        if (pagina.lista.length) avisar();
      } catch { /* sem rede: tenta de novo na próxima rolagem */ }
      finally { carregando = null; }
    })();
    return carregando;
  }

  /** A busca do servidor achou esta conversa (pelo texto de alguma mensagem, por exemplo)? */
  const achou = (id) => F.pronta && termoDe(F.chave).length >= 2 && (F.pagina.some((c) => c.id === id) || F.extras.has(id));

  /** Contagens que valem para o modo da tela agora (arquivo/pesquisa); null = ainda não chegou (a tela conta sozinha).
   *  `comOrigens`: só as que trazem os números por origem (vêm com o painel de filtros aberto). */
  let contPainel = null;
  function contagens(comOrigens) {
    const e = window.Sintonia?.ui?.estado;
    const busca = !!String(e?.busca || '').trim();
    const arquivo = !!window.SintoniaConversaExtra?.emArquivo?.();
    for (const c of [F.contagens, contBase, contPainel]) if (c && c.busca === busca && c.arquivo === arquivo && (!comOrigens || c.origens)) return c;
    return null;
  }
  /** Painel de filtros abrindo: os números (com os de origem) na hora, sem esperar a próxima atualização. */
  async function contagensPainel() {
    const e = window.Sintonia?.ui?.estado;
    const busca = String(e?.busca || '').trim();
    const arquivo = !!window.SintoniaConversaExtra?.emArquivo?.();
    const p = new URLSearchParams({ contagens: '2', limite: '1' });
    if (arquivo) p.set('arquivo', '1');
    if (busca) p.set('q', busca);
    try { contPainel = (await pedir(p.toString())).contagens; } catch { /* fica com o que tem */ }
  }
  /** Quantas conversas passam no filtro (todas, não só as carregadas); null = ainda não se sabe. */
  function total() {
    verificar(); // o painel pergunta logo depois de mudar o filtro: não mostra o total do filtro anterior
    if (F.chave) return F.pronta && termoDe(F.chave).length !== 1 ? F.total : null;
    const c = contagens();
    return c && !c.busca ? c.base : null;
  }

  // Rolagem infinita: perto do fim da caixa que rola a lista.
  const perto = (el) => el && el.scrollHeight - el.scrollTop - el.clientHeight < 900;
  document.addEventListener('scroll', (e) => {
    const t = e.target;
    const itens = document.getElementById('itens');
    if (!itens || !t || !(t === document || (t.contains && t.contains(itens)))) return;
    const caixa = t === document ? document.scrollingElement : t;
    if (perto(caixa)) void maisAntigas();
  }, { capture: true, passive: true });

  // Lista quase vazia na tela e ainda há mais no servidor: pede a página seguinte (uma de cada vez).
  let conferindo = false;
  function conferirPoucas() {
    if (conferindo) return;
    conferindo = true;
    requestAnimationFrame(() => {
      conferindo = false;
      const itens = document.getElementById('itens');
      if (!itens || !itens.offsetParent) return;
      if (itens.querySelectorAll('.item').length >= 30) return;
      if (F.chave ? F.pronta && F.proximo : !String(window.Sintonia?.ui?.estado?.busca || '').trim()) void maisAntigas();
    });
  }
  addEventListener('sintonia:lista', conferirPoucas);
  document.addEventListener('click', (e) => { if (e.target.closest?.('#filtros, .pilula-filtro, #painel-filtros')) setTimeout(conferirPoucas, 50); }, true);

  window.SintoniaListaServidor = {
    juntar, achou, maisAntigas, conferirPoucas, verificar, contagens, contagensPainel, total,
    /** Contagens do pedido sem filtro (app.html, função api). */
    contagensChegaram: (c) => { contBase = c; },
    contagensBase: () => contBase,
    /** A cada atualização (4 s): a página filtrada também (mensagem nova aparece com o filtro ligado). */
    atualizarFiltro: () => (F.chave && !F.espera ? carregarFiltro() : undefined),
    situacao: () => ({ base: base.length, extras: extras.size, fim, filtro: F.chave, filtradas: F.pagina.length + F.extras.size, total: F.total }),
  };
})();
