/* api-oficial: Conexões › WhatsApp oficial › Modelos do WhatsApp oficial.
 * - Lista os modelos de cada número (nome, categoria, idioma, situação: aprovado / em análise / recusado com o motivo),
 *   cria e manda para aprovação, edita e apaga. A situação se atualiza sozinha (aviso da Meta e consulta periódica).
 * - "Criar modelos sugeridos": o kit pronto (só cria os que ainda não existem).
 * - "Quando usar cada modelo": fora da janela de 24 h, cada mensagem automática usa o modelo ligado a ela.
 * - Custo estimado do mês, com as tarifas editáveis.
 * Usa os estilos da página de Conexões (section, .cartao, .botao, .estado, .res, details.passos).
 * Textos do servidor entram sempre por textContent.
 */
(() => {
  const secao = document.getElementById('oficial');
  if (!secao) return;
  const CSS = `
  #mo { display: grid; gap: 16px; min-width: 0; }
  #mo .mo-cab { display: flex; align-items: center; gap: 12px; flex-wrap: wrap; }
  #mo .mo-cab h3 { font-size: 17px; flex: 1; min-width: 200px; }
  #mo .mo-cab h3 small { display: block; font-size: 12.5px; font-weight: 600; color: var(--sub); margin-top: 2px; }
  #mo .mo-acoes { display: flex; gap: 8px; flex-wrap: wrap; }
  @media (max-width: 560px) { #mo .mo-acoes .botao { flex: 1 1 auto; } }
  #mo .mo-bloco { border-radius: 18px; padding: 16px; display: grid; gap: 12px; background: var(--vidro-item); box-shadow: inset 0 0 0 1px var(--vidro-borda); min-width: 0; }
  #mo .mo-bloco > h4 { margin: 0; font-size: 15px; display: flex; align-items: center; gap: 8px; }
  #mo .mo-bloco > h4 svg { width: 18px; height: 18px; flex: none; color: var(--marca-azul, #106ebe); }
  html[data-tema="escuro"] #mo .mo-bloco > h4 svg { color: #0ffcbe; }
  #mo .mo-lista { display: grid; gap: 10px; grid-template-columns: repeat(auto-fill, minmax(280px, 1fr)); }
  #mo .mo-modelo { border-radius: 16px; padding: 14px; display: grid; gap: 10px; align-content: start; background: var(--vidro-fundo); box-shadow: inset 0 0 0 1px var(--vidro-borda); min-width: 0; }
  #mo .mo-nome { font-family: var(--fonte-mono); font-size: 13px; font-weight: 700; color: var(--texto); overflow-wrap: anywhere; }
  #mo .mo-chips { display: flex; gap: 6px; flex-wrap: wrap; align-items: center; }
  #mo .mo-chip { font-size: 11.5px; font-weight: 700; padding: 3px 9px; border-radius: 999px; background: var(--vidro-item); box-shadow: inset 0 0 0 1px var(--vidro-borda); color: var(--sub); white-space: nowrap; }
  #mo .mo-chip.aprovado { background: var(--ok-fundo); color: var(--ok); box-shadow: inset 0 0 0 1px rgba(15,252,190,.35); }
  #mo .mo-chip.pendente, #mo .mo-chip.pausado { background: var(--aviso); color: var(--aviso-txt); box-shadow: none; }
  #mo .mo-chip.rejeitado, #mo .mo-chip.desativado { background: color-mix(in srgb, var(--erro) 12%, transparent); color: var(--erro); box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--erro) 30%, transparent); }
  #mo .mo-balao { border-radius: 4px 14px 14px 14px; padding: 10px 12px; font-size: 13.5px; line-height: 1.45; white-space: pre-wrap; overflow-wrap: anywhere; color: var(--texto);
    background: color-mix(in srgb, #dcf8c6 70%, var(--vidro-fundo)); box-shadow: 0 1px 0 rgba(8,36,63,.08); }
  html[data-tema="escuro"] #mo .mo-balao { background: #12382f; }
  #mo .mo-balao b { display: block; margin-bottom: 4px; }
  #mo .mo-balao small { display: block; margin-top: 6px; color: var(--sub); font-size: 12px; }
  #mo .mo-var { font-weight: 700; color: var(--marca-azul, #106ebe); }
  html[data-tema="escuro"] #mo .mo-var { color: #6fd8ff; }
  #mo .mo-botoes { display: grid; gap: 4px; }
  #mo .mo-botoes span { text-align: center; font-size: 13px; font-weight: 600; padding: 7px; border-radius: 10px; color: var(--marca-azul, #106ebe); background: var(--vidro-fundo); box-shadow: inset 0 0 0 1px var(--vidro-borda); }
  html[data-tema="escuro"] #mo .mo-botoes span { color: #6fd8ff; }
  #mo .mo-motivo { font-size: 13px; color: var(--erro); line-height: 1.4; }
  #mo .mo-linha-acoes { display: flex; gap: 8px; flex-wrap: wrap; }
  #mo .mo-vazio { font-size: 14px; color: var(--sub); padding: 6px 2px; }
  #mo select, #mo-dlg select, #mo textarea, #mo-dlg textarea { font: inherit; font-size: 15px; padding: 10px 12px; border-radius: 12px; background: var(--vidro-item); border: 1px solid var(--vidro-borda); color: var(--texto); min-width: 0; width: 100%; }
  #mo-dlg textarea { min-height: 120px; resize: vertical; line-height: 1.45; }
  #mo .mo-grupo { font-size: 11.5px; font-weight: 800; letter-spacing: .1em; text-transform: uppercase; color: var(--sub); margin: 6px 2px -2px; }
  #mo .mo-lig { display: grid; gap: 8px; padding: 12px 0; border-top: 1px solid var(--vidro-borda); min-width: 0; }
  #mo .mo-lig:first-of-type { border-top: 0; }
  #mo .mo-lig-cab { display: flex; gap: 8px; align-items: center; justify-content: space-between; flex-wrap: wrap; }
  #mo .mo-lig-cab b { font-size: 14px; color: var(--texto); }
  #mo .mo-lig-texto { font-size: 12.5px; color: var(--sub); line-height: 1.4; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; }
  #mo .mo-lig-campos { display: grid; gap: 8px; grid-template-columns: minmax(0, 1.3fr) minmax(0, 2fr) auto; align-items: end; }
  #mo .mo-vars { display: grid; gap: 6px; grid-template-columns: repeat(auto-fill, minmax(150px, 1fr)); }
  #mo .mo-vars label, #mo .mo-lig-campos label { font-size: 12px; }
  @media (max-width: 640px) { #mo .mo-lig-campos { grid-template-columns: minmax(0, 1fr); } }
  #mo table { width: 100%; border-collapse: collapse; font-size: 14px; }
  #mo th, #mo td { text-align: right; padding: 8px 6px; border-bottom: 1px solid var(--vidro-borda); font-variant-numeric: tabular-nums; }
  #mo th:first-child, #mo td:first-child { text-align: left; }
  #mo th { font-size: 12px; color: var(--sub); font-weight: 700; }
  #mo tfoot td { font-weight: 800; border-bottom: 0; color: var(--texto); }
  #mo .mo-total { font-size: 26px; font-weight: 800; color: var(--texto); letter-spacing: -.01em; }
  #mo .mo-aviso { display: flex; gap: 10px; align-items: flex-start; padding: 10px 12px; border-radius: 14px; font-size: 13px; line-height: 1.45; background: var(--aviso); color: var(--aviso-txt); }
  #mo .mo-aviso svg { width: 18px; height: 18px; flex: none; margin-top: 1px; }
  #mo .mo-tarifas { display: grid; gap: 10px; grid-template-columns: repeat(auto-fit, minmax(150px, 1fr)); }
  #mo details.passos ol { margin: 0; padding: 0 0 14px 20px; display: grid; gap: 10px; font-size: 14px; line-height: 1.5; color: var(--sub); }
  #mo details.passos ol ul { margin: 6px 0 0; padding-left: 18px; display: grid; gap: 4px; }
  #mo code { font-family: var(--fonte-mono); font-size: 12.5px; background: var(--vidro-fundo); padding: 1px 5px; border-radius: 6px; overflow-wrap: anywhere; }
  #mo-dlg { width: min(640px, calc(100vw - 16px)); max-height: 92vh; overflow-y: auto; text-align: left; padding: 20px; }
  #mo-dlg { --mo-pe: #f2f6fb; }
  html[data-tema="escuro"] #mo-dlg { --mo-pe: #0b2136; }
  #mo-dlg form { display: grid; gap: 12px; }
  #mo-dlg h3 { font-size: 18px; }
  #mo-dlg .mo-2 { display: grid; gap: 10px; grid-template-columns: repeat(auto-fit, minmax(180px, 1fr)); }
  #mo-dlg .mo-ex { display: grid; gap: 8px; grid-template-columns: repeat(auto-fill, minmax(160px, 1fr)); }
  #mo-dlg .mo-bt-linha { display: flex; gap: 6px; }
  #mo-dlg .mo-rodape { display: flex; gap: 8px; justify-content: flex-end; flex-wrap: wrap; position: sticky; bottom: -20px; margin: 0 -20px -20px; padding: 12px 20px calc(16px + env(safe-area-inset-bottom));
    background: var(--mo-pe); -webkit-backdrop-filter: blur(18px); backdrop-filter: blur(18px); border-top: 1px solid var(--vidro-borda); }
  @media (max-width: 560px) { #mo-dlg .mo-rodape .botao { flex: 1 1 auto; } }
  html[data-tema="escuro"] #mo-dlg .mo-botoes span { color: #6fd8ff; }
  #mo-dlg .mo-kit { display: grid; gap: 10px; }
  #mo-dlg .mo-kit .mo-modelo { border-radius: 14px; padding: 12px; display: grid; gap: 8px; background: var(--vidro-item); box-shadow: inset 0 0 0 1px var(--vidro-borda); }
  #mo-dlg .mo-balao { border-radius: 4px 14px 14px 14px; padding: 10px 12px; font-size: 13.5px; line-height: 1.45; white-space: pre-wrap; overflow-wrap: anywhere; background: color-mix(in srgb, #dcf8c6 70%, var(--vidro-fundo)); color: var(--texto); }
  html[data-tema="escuro"] #mo-dlg .mo-balao { background: #12382f; }
  #mo-dlg .mo-nome { font-family: var(--fonte-mono); font-size: 13px; font-weight: 700; }
  #mo-dlg .mo-chip { font-size: 11.5px; font-weight: 700; padding: 3px 9px; border-radius: 999px; background: var(--vidro-fundo); box-shadow: inset 0 0 0 1px var(--vidro-borda); color: var(--sub); }
  #mo-dlg .mo-var { font-weight: 700; color: var(--marca-azul, #106ebe); }
  html[data-tema="escuro"] #mo-dlg .mo-var { color: #6fd8ff; }
  #mo-dlg .mo-botoes { display: grid; gap: 4px; }
  #mo-dlg .mo-botoes span { text-align: center; font-size: 13px; font-weight: 600; padding: 7px; border-radius: 10px; color: var(--marca-azul, #106ebe); background: var(--vidro-fundo); box-shadow: inset 0 0 0 1px var(--vidro-borda); }
  `;
  const st = document.createElement('style'); st.textContent = CSS; document.head.append(st);

  const el = (tag, props = {}, ...filhos) => {
    const e = document.createElement(tag);
    for (const [k, v] of Object.entries(props)) {
      if (k === 'class') e.className = v; else if (k === 'text') e.textContent = v;
      else if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
      else if (k === 'checked' || k === 'value' || k === 'selected') e[k] = v;
      else if (v !== undefined && v !== null && v !== false) e.setAttribute(k, v === true ? '' : v);
    }
    for (const f of filhos.flat()) if (f != null && f !== false) e.append(f);
    return e;
  };
  const icone = (d) => { const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg'); s.setAttribute('viewBox', '0 0 24 24'); s.setAttribute('fill', 'none'); s.setAttribute('stroke', 'currentColor'); s.setAttribute('stroke-width', '1.8'); s.setAttribute('stroke-linecap', 'round'); s.setAttribute('stroke-linejoin', 'round'); s.innerHTML = d; return s; };
  const IC = {
    modelo: '<rect x="4" y="3" width="16" height="18" rx="3"/><path d="M8 8h8M8 12h8M8 16h5"/>',
    ligar: '<path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1"/><path d="M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1"/>',
    custo: '<path d="M12 3v18M16.5 7.5c0-1.7-2-3-4.5-3s-4.5 1.3-4.5 3 2 2.7 4.5 3 4.5 1.3 4.5 3-2 3-4.5 3-4.5-1.3-4.5-3"/>',
    ajuda: '<circle cx="12" cy="12" r="9"/><path d="M9.5 9.5a2.5 2.5 0 1 1 3.5 2.3c-.6.3-1 .9-1 1.6V14M12 17h.01"/>',
  };
  const api = async (url, opcoes = {}) => {
    const r = await fetch(url, { ...opcoes, headers: opcoes.body ? { 'content-type': 'application/json' } : undefined });
    if (r.status === 401) { location.href = '/entrar'; throw new Error('Sua sessão acabou. Entre de novo.'); }
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(j.detalhes?.[0]?.message || j.erro || j.message || 'Não deu certo. Tente de novo.');
    return j;
  };
  const ocupado = async (b, fn) => { b.setAttribute('aria-busy', 'true'); try { await fn(); } finally { b.removeAttribute('aria-busy'); } };
  const dizer = (res, ok, texto) => { res.className = 'res ' + (ok ? 'ok' : 'erro'); res.textContent = texto; };
  const reais = (v) => v.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL', minimumFractionDigits: 2, maximumFractionDigits: v && v < 1 ? 4 : 2 });
  const CATEGORIA = { MARKETING: 'Marketing', UTILITY: 'Utilidade', AUTHENTICATION: 'Autenticação' };
  const CUSTO = { marketing: 'Marketing', utilidade: 'Utilidade', servico: 'Serviço (respostas)', autenticacao: 'Autenticação' };

  /** Texto do modelo com as variáveis destacadas ({{1}} → [Primeiro nome]). */
  function balao(m, nomesVars) {
    const corpo = el('div', { class: 'mo-balao' });
    if (m.cabecalho) corpo.append(el('b', { text: m.cabecalho }));
    const partes = String(m.corpo || '').split(/(\{\{\s*\d+\s*\}\})/);
    for (const p of partes) {
      const v = p.match(/^\{\{\s*(\d+)\s*\}\}$/);
      if (v) corpo.append(el('span', { class: 'mo-var', text: nomesVars?.[Number(v[1]) - 1] ? `[${nomesVars[Number(v[1]) - 1]}]` : (m.exemplos?.[Number(v[1]) - 1] ?? p) }));
      else if (p) corpo.append(document.createTextNode(p));
    }
    if (m.rodape) corpo.append(el('small', { text: m.rodape }));
    const frag = [corpo];
    if (m.botoes?.length) frag.push(el('div', { class: 'mo-botoes' }, m.botoes.map((b) => el('span', { text: typeof b === 'string' ? b : b.texto }))));
    return frag;
  }

  let d = null;
  let unidadeSel = '';
  const raiz = el('div', { id: 'mo' });
  /* dono 02/12: a tela do WhatsApp oficial fica simples; os modelos ficam recolhidos em "Avançado". */
  (document.getElementById('mo-lugar') || secao).append(raiz);

  async function carregar() {
    try { d = await api('/api/api-oficial'); } catch (x) { raiz.replaceChildren(el('p', { class: 'res erro', text: x.message })); return; }
    if (!unidadeSel || !d.unidades.some((u) => u.unidade === unidadeSel)) unidadeSel = d.unidades.find((u) => u.pronta)?.unidade || '';
    desenhar();
  }

  function desenhar() {
    const prontas = d.unidades.filter((u) => u.pronta);
    const res = el('span', { class: 'res', role: 'status' });
    const sel = prontas.length > 1
      ? el('select', { 'aria-label': 'Número', onchange: (e) => { unidadeSel = e.target.value; desenhar(); } }, prontas.map((u) => el('option', { value: u.unidade, selected: u.unidade === unidadeSel, text: u.nome })))
      : null;
    const bAtualizar = el('button', { class: 'botao leve mini', type: 'button', text: 'Atualizar agora', onclick: () => ocupado(bAtualizar, async () => {
      try { const r = await api('/api/api-oficial/atualizar', { method: 'POST', body: '{}' }); d.modelos = r.modelos; desenhar(); if (r.erros.length) window.SintoniaPergunta.aviso('Não deu para consultar a Meta agora: ' + r.erros.join(' · ')); }
      catch (x) { dizer(res, false, x.message); }
    }) });
    const bNovo = el('button', { class: 'botao mini', type: 'button', text: 'Criar modelo', onclick: () => abrirForm() });
    const bKit = el('button', { class: 'botao leve mini', type: 'button', text: 'Criar modelos sugeridos', onclick: () => abrirKit() });
    if (!prontas.length) { bNovo.disabled = true; bKit.disabled = true; bAtualizar.disabled = true; [bNovo, bKit, bAtualizar].forEach((b) => b.setAttribute('aria-disabled', 'true')); }

    raiz.replaceChildren(
      el('div', { class: 'mo-cab' },
        el('h3', { text: 'Modelos do WhatsApp oficial' }, el('small', { text: 'Mensagens aprovadas pela Meta: as únicas que saem para quem não escreve há mais de 24 horas.' })),
        sel),
      el('div', { class: 'mo-acoes' }, bNovo, bKit, bAtualizar),
      res,
      ajuda(),
      prontas.length ? blocoModelos() : el('div', { class: 'mo-aviso', role: 'status' }, el('span', { text: d.unidades.length
        ? `Falta o WhatsApp Business Account ID de ${d.unidades.map((u) => u.nome).join(', ')} (no cartão da loja, aqui em cima). Com ele, os modelos aparecem aqui.`
        : 'Preencha primeiro os dados da API oficial de uma loja (Phone Number ID, WhatsApp Business Account ID, token e App Secret, nos cartões aqui em cima). Veja o passo a passo abaixo.' })),
      blocoLigacoes(),
      blocoCusto(),
    );
  }

  // ---------------------------------------------------------------- passo a passo
  function ajuda() {
    const li = (...f) => el('li', {}, ...f);
    const b = (t) => el('b', { text: t });
    const c = (t) => el('code', { text: t });
    const det = el('details', { class: 'passos' }, el('summary', { text: 'Passo a passo: ligar o número na API oficial (sem intermediário)' }),
      el('ol', {},
        li(b('Gerenciador de Negócios da Meta: '), 'entre em business.facebook.com com o Facebook do dono e crie (ou abra) o portfólio da empresa. Use o nome e o CNPJ certos: a Meta confere.'),
        li(b('App da Meta: '), 'em developers.facebook.com › Meus apps › Criar app, escolha o tipo ', b('Business (Empresa)'), ' e ligue ao portfólio. No app, adicione o produto ', b('WhatsApp'), '. A Meta cria a conta do WhatsApp (WABA) se ainda não existir.'),
        li(b('Número: '), 'em WhatsApp › Configuração da API › Adicionar número, digite o número e confirme com o código por SMS ou ligação.',
          el('ul', {},
            el('li', { text: 'Número que hoje está no WhatsApp Business do celular: apague a conta do WhatsApp nesse celular (Configurações › Conta › Apagar conta) ou use a opção de migrar do app, quando a Meta oferecer. As conversas do celular não vêm junto.' }),
            el('li', { text: 'Número que está em outro CRM ou BSP (ex.: outra plataforma de WhatsApp): peça para eles desconectarem o número ou para liberarem a migração para a sua WABA (migração de número entre WABAs). Enquanto ele estiver lá, a Meta não deixa registrar aqui.' }),
            el('li', { text: 'Quer testar antes? Use um número novo (chip) só para a API oficial e mude o principal depois.' }))),
        li(b('Token permanente: '), 'em Configurações do negócio › Usuários › ', b('Usuários do sistema'), ', crie um usuário do sistema (Administrador), adicione o app e a conta do WhatsApp como ativos (controle total) e gere um token sem validade com as permissões ', c('whatsapp_business_messaging'), ' e ', c('whatsapp_business_management'), '.'),
        li(b('Os números de identificação: '), 'em WhatsApp › Configuração da API, copie o ', b('Phone Number ID'), ' (identificação do número) e o ', b('WhatsApp Business Account ID'), '. Em Configurações do app › Básico, copie a ', b('Chave secreta do app (App Secret)'), '.'),
        li(b('Na Sintonia: '), 'nos cartões das lojas aqui em cima, cole o Phone Number ID, o WhatsApp Business Account ID, o Token de acesso e o App Secret e toque em ', b('Salvar'), ' e ', b('Testar'), '. As chaves ficam guardadas só no banco, com segredo.'),
        li(b('Webhook: '), 'no app da Meta, em WhatsApp › Configuração › Webhook › Editar, cole a ', b('URL do webhook'), ' e o ', b('Verify Token'), ' que a Sintonia mostra aqui em cima. Depois, em Campos do webhook, assine ', c('messages'), ' e ', c('message_template_status_update'), ' (avisa quando um modelo é aprovado ou recusado).'),
        li(b('Verificação do negócio e pagamento: '), 'em Configurações do negócio › Central de segurança, faça a ', b('Verificação da empresa'), ' (documentos da empresa). No WhatsApp Manager › Cobrança, cadastre o cartão de crédito. Sem isso a Meta limita os envios.'),
        li(b('Ligar: '), 'em “Qual WhatsApp cada loja usa”, escolha ', b('Oficial'), ' para a loja. Aqui embaixo, toque em ', b('Criar modelos sugeridos'), ', espere a Meta aprovar (de minutos a 1 dia) e confira em “Quando usar cada modelo”.')));
    return det;
  }

  // ---------------------------------------------------------------- modelos
  function blocoModelos() {
    const lista = d.modelos.filter((m) => m.unidade === unidadeSel);
    const titulo = el('h4', {}, icone(IC.modelo), el('span', { text: `Modelos deste número (${lista.length})` }));
    if (!lista.length) return el('div', { class: 'mo-bloco' }, titulo, el('p', { class: 'mo-vazio', text: 'Nenhum modelo ainda. Toque em “Criar modelos sugeridos” para começar com o kit pronto, ou em “Criar modelo”.' }));
    const ordem = { rejeitado: 0, pendente: 1, pausado: 2, aprovado: 3, desativado: 4 };
    lista.sort((a, b) => (ordem[a.situacao] ?? 9) - (ordem[b.situacao] ?? 9) || a.nome.localeCompare(b.nome));
    return el('div', { class: 'mo-bloco' }, titulo, el('div', { class: 'mo-lista' }, lista.map(cartaoModelo)));
  }

  function cartaoModelo(m) {
    const res = el('span', { class: 'res', role: 'status' });
    const bApagar = el('button', { class: 'botao perigo mini', type: 'button', text: 'Apagar', onclick: async () => {
      if (!(await window.SintoniaPergunta({ titulo: `Apagar o modelo “${m.nome}”?`, texto: 'Ele some da Meta também, e a Meta não deixa usar o mesmo nome de novo por 30 dias.', ok: 'Apagar modelo', perigo: true }))) return; /* pergunta-bonita */
      ocupado(bApagar, async () => {
        try { await api(`/api/api-oficial/modelos?${new URLSearchParams({ unidade: m.unidade, nome: m.nome, idioma: m.idioma })}`, { method: 'DELETE' }); await carregar(); }
        catch (x) { dizer(res, false, x.message); }
      });
    } });
    return el('div', { class: 'mo-modelo' },
      el('div', { class: 'mo-nome', text: m.nome }),
      el('div', { class: 'mo-chips' },
        el('span', { class: `mo-chip ${m.situacao}`, text: m.situacaoNome }),
        el('span', { class: 'mo-chip', text: CATEGORIA[m.categoria] || m.categoria || '—' }),
        el('span', { class: 'mo-chip', text: m.idioma }),
        m.simulado ? el('span', { class: 'mo-chip', text: 'teste' }) : null),
      m.situacao === 'rejeitado' ? el('div', { class: 'mo-motivo', text: `Recusado: ${m.motivo}. Ajuste o texto e toque em Editar para mandar de novo.` }) : null,
      ...balao(m),
      el('div', { class: 'mo-linha-acoes' }, el('button', { class: 'botao leve mini', type: 'button', text: 'Editar', onclick: () => abrirForm(m) }), bApagar),
      res);
  }

  // ---------------------------------------------------------------- formulário (criar / editar)
  function dialogo() {
    let dlg = document.getElementById('mo-dlg');
    if (!dlg) { dlg = el('dialog', { id: 'mo-dlg', 'aria-labelledby': 'mo-dlg-t' }); document.body.append(dlg); }
    return dlg;
  }

  function abrirForm(m) {
    const editando = Boolean(m);
    const dlg = dialogo();
    const nome = el('input', { type: 'text', value: m?.nome || '', placeholder: 'ex.: confirmacao_presenca', autocomplete: 'off', disabled: editando });
    const categoria = el('select', { disabled: editando && m.situacao === 'aprovado' },
      el('option', { value: 'UTILITY', selected: (m?.categoria || 'UTILITY') === 'UTILITY', text: 'Utilidade (horário, lembrete, aviso sobre algo que ela pediu)' }),
      el('option', { value: 'MARKETING', selected: m?.categoria === 'MARKETING', text: 'Marketing (convite, promoção, pós-venda)' }));
    const cab = el('input', { type: 'text', value: m?.cabecalho || '', maxlength: '60', placeholder: 'Opcional' });
    const corpo = el('textarea', { maxlength: '1024', placeholder: 'Oi, {{1}}! Seu horário é amanhã às {{2}}. Podemos confirmar?' }); corpo.value = m?.corpo || '';
    const rodape = el('input', { type: 'text', value: m?.rodape || '', maxlength: '60', placeholder: 'Opcional' });
    const exemplos = el('div', { class: 'mo-ex' });
    const botoes = el('div', { class: 'mo-bt-lista', style: 'display:grid;gap:6px' });
    const previa = el('div', { style: 'display:grid;gap:6px' });
    const res = el('span', { class: 'res', role: 'status' });
    const valoresEx = [...(m?.exemplos || [])];
    const listaBotoes = [...(m?.botoes || [])];
    const vars = () => [...new Set([...corpo.value.matchAll(/\{\{\s*(\d+)\s*\}\}/g)].map((x) => Number(x[1])))].sort((a, b) => a - b);
    function desenharExemplos() {
      exemplos.replaceChildren(...vars().map((n) => {
        const i = el('input', { type: 'text', value: valoresEx[n - 1] || '', placeholder: n === 1 ? 'ex.: Marina' : 'ex.: 14:00', oninput: (e) => { valoresEx[n - 1] = e.target.value; desenharPrevia(); } });
        return el('label', {}, `Exemplo para {{${n}}}`, i);
      }));
      if (!vars().length) exemplos.append(el('p', { text: 'Sem variáveis. Use “Inserir variável” para pôr o nome, a data ou a hora.' }));
    }
    function desenharBotoes() {
      botoes.replaceChildren(...listaBotoes.map((t, i) => el('div', { class: 'mo-bt-linha' },
        el('input', { type: 'text', value: t, maxlength: '25', 'aria-label': `Botão ${i + 1}`, oninput: (e) => { listaBotoes[i] = e.target.value; desenharPrevia(); } }),
        el('button', { type: 'button', class: 'botao perigo mini', text: 'Tirar', onclick: () => { listaBotoes.splice(i, 1); desenharBotoes(); desenharPrevia(); } }))));
      if (listaBotoes.length < 3) botoes.append(el('button', { type: 'button', class: 'botao leve mini', text: '+ Botão de resposta rápida', onclick: () => { listaBotoes.push(listaBotoes.length ? 'Preciso remarcar' : 'Confirmar'); desenharBotoes(); desenharPrevia(); } }));
    }
    function desenharPrevia() {
      previa.replaceChildren(el('span', { class: 'mo-chip', text: 'Como a cliente vê' }), ...balao({ cabecalho: cab.value.trim(), corpo: corpo.value, rodape: rodape.value.trim(), exemplos: valoresEx, botoes: listaBotoes.filter((x) => x.trim()) }));
    }
    const inserir = el('button', { type: 'button', class: 'botao leve mini', text: 'Inserir variável', onclick: () => {
      const n = (vars().at(-1) || 0) + 1;
      const pos = corpo.selectionStart ?? corpo.value.length;
      corpo.value = corpo.value.slice(0, pos) + `{{${n}}}` + corpo.value.slice(pos);
      corpo.focus(); desenharExemplos(); desenharPrevia();
    } });
    corpo.addEventListener('input', () => { desenharExemplos(); desenharPrevia(); });
    cab.addEventListener('input', desenharPrevia); rodape.addEventListener('input', desenharPrevia);
    const unidades = d.unidades.filter((u) => u.pronta);
    const onde = !editando && unidades.length > 1
      ? el('select', {}, el('option', { value: '', text: 'Todos os números oficiais' }), unidades.map((u) => el('option', { value: u.unidade, text: u.nome })))
      : null;
    const enviar = el('button', { type: 'submit', class: 'botao', text: editando ? 'Salvar e mandar para análise' : 'Enviar para aprovação' });
    const form = el('form', { method: 'dialog' },
      el('h3', { id: 'mo-dlg-t', text: editando ? `Editar ${m.nome}` : 'Novo modelo' }),
      el('p', { text: editando ? 'A Meta analisa de novo. Modelo aprovado: até 1 edição por dia e 10 por mês, sem trocar a categoria.' : 'A Meta analisa em minutos ou em até 1 dia. Utilidade não pode ter oferta nem tom de venda.' }),
      el('div', { class: 'mo-2' }, el('label', {}, 'Nome (minúsculas e _)', nome), el('label', {}, 'Categoria', categoria)),
      onde ? el('label', {}, 'Em qual número', onde) : null,
      el('label', {}, 'Título (opcional)', cab),
      el('label', {}, 'Texto da mensagem', corpo, el('span', { class: 'dica', text: 'Variáveis: {{1}}, {{2}}… Nunca no começo nem no fim do texto. Sem emoji de rosto.' })),
      el('div', {}, inserir),
      exemplos,
      el('label', {}, 'Rodapé (opcional)', rodape),
      el('div', { style: 'display:grid;gap:6px' }, el('span', { style: 'font-size:13px;font-weight:600;color:var(--sub)', text: 'Botões (até 3)' }), botoes),
      previa,
      res,
      el('div', { class: 'mo-rodape' }, el('button', { type: 'button', class: 'botao leve', text: 'Cancelar', onclick: () => dlg.close() }), enviar));
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      const corpoJ = {
        nome: editando ? m.nome : nome.value, categoria: categoria.value, idioma: m?.idioma || 'pt_BR',
        cabecalho: cab.value.trim() || undefined, corpo: corpo.value, rodape: rodape.value.trim() || undefined,
        exemplos: vars().map((n) => (valoresEx[n - 1] || '').trim()), botoes: listaBotoes.map((t) => t.trim()).filter(Boolean).map((texto) => ({ texto })),
        ...(editando ? { unidade: m.unidade } : onde?.value ? { unidade: onde.value } : {}),
      };
      ocupado(enviar, async () => {
        try {
          await api('/api/api-oficial/modelos', { method: editando ? 'PUT' : 'POST', body: JSON.stringify(corpoJ) });
          dlg.close(); await carregar();
        } catch (x) { dizer(res, false, x.message); }
      });
    });
    dlg.replaceChildren(form);
    desenharExemplos(); desenharBotoes(); desenharPrevia();
    dlg.showModal();
  }

  // ---------------------------------------------------------------- kit sugerido
  async function abrirKit() {
    const dlg = dialogo();
    const res = el('span', { class: 'res', role: 'status' });
    let itens = [];
    try { itens = (await api('/api/api-oficial/kit')).itens; } catch (x) { window.SintoniaPergunta.aviso(x.message); return; }
    const existentes = new Set(d.modelos.filter((m) => m.unidade === unidadeSel).map((m) => m.nome));
    const novos = itens.filter((i) => !existentes.has(i.nome));
    const criar = el('button', { type: 'button', class: 'botao', text: novos.length ? `Criar ${novos.length} e mandar para aprovação` : 'Todos já existem', disabled: !novos.length });
    criar.addEventListener('click', () => ocupado(criar, async () => {
      try {
        const r = await api('/api/api-oficial/kit', { method: 'POST', body: '{}' });
        const partes = [r.criados.length ? `${r.criados.length} criado(s) e enviado(s) para a Meta.` : 'Nenhum novo.', r.jaExistiam.length ? `${r.jaExistiam.length} já existia(m).` : '', r.ligadas.length ? `${r.ligadas.length} mensagem(ns) automática(s) ligada(s).` : ''];
        if (r.falhas.length) partes.push('Não foram: ' + r.falhas.map((f) => `${f.nome} (${f.erro})`).join('; '));
        dizer(res, !r.falhas.length, partes.filter(Boolean).join(' '));
        await carregar();
      } catch (x) { dizer(res, false, x.message); }
    }));
    dlg.replaceChildren(el('div', { class: 'mo-kit' },
      el('h3', { id: 'mo-dlg-t', text: 'Modelos sugeridos' }),
      el('p', { text: 'Textos curtos, prontos para a Meta aprovar. Só cria os que ainda não existem e já liga cada um à mensagem automática certa (você pode trocar depois).' }),
      itens.map((i) => el('div', { class: 'mo-modelo' },
        el('div', { class: 'mo-chips', style: 'display:flex;gap:6px;flex-wrap:wrap;align-items:center' }, el('span', { class: 'mo-nome', text: i.nome }), el('span', { class: 'mo-chip', text: CATEGORIA[i.categoria] }), existentes.has(i.nome) ? el('span', { class: 'mo-chip', text: 'já existe' }) : null),
        ...balao(i, i.variaveis.map((v) => d.fontes.find((f) => f.id === v)?.nome || v)))),
      res,
      el('div', { class: 'mo-rodape' }, el('button', { type: 'button', class: 'botao leve', text: 'Fechar', onclick: () => dlg.close() }), criar)));
    dlg.showModal();
  }

  // ---------------------------------------------------------------- ligações
  function blocoLigacoes() {
    const porNome = new Map();
    for (const m of d.modelos) { const k = `${m.nome}|${m.idioma}`; if (!porNome.has(k) || m.unidade === unidadeSel) porNome.set(k, m); }
    const modelos = [...porNome.values()].sort((a, b) => a.nome.localeCompare(b.nome));
    const lig = new Map(d.ligacoes.map((l) => [l.finalidade, l]));
    const grupos = new Map();
    for (const f of d.finalidades) { if (!grupos.has(f.grupo)) grupos.set(f.grupo, []); grupos.get(f.grupo).push(f); }
    const linhas = [];
    for (const [grupo, fs] of grupos) {
      linhas.push(el('div', { class: 'mo-grupo', text: grupo }));
      for (const f of fs) linhas.push(linhaLigacao(f, lig.get(f.id), modelos));
    }
    return el('div', { class: 'mo-bloco' },
      el('h4', {}, icone(IC.ligar), el('span', { text: 'Quando usar cada modelo (fora das 24 horas)' })),
      el('p', { text: 'Dentro das 24 horas depois da última mensagem da cliente, a Sintonia manda o texto normal. Fora delas, no número oficial, manda o modelo aprovado ligado aqui, com as variáveis preenchidas. Sem modelo aprovado, a mensagem não sai e o motivo fica registrado.' }),
      linhas);
  }

  function linhaLigacao(f, l, modelos) {
    const res = el('span', { class: 'res', role: 'status' });
    const escolhido = l ? modelos.find((m) => m.nome === l.modelo && m.idioma === l.idioma) : undefined;
    const sel = el('select', { 'aria-label': `Modelo para ${f.nome}` },
      el('option', { value: '', text: 'Nenhum (não sai fora das 24 h)' }),
      modelos.map((m) => el('option', { value: `${m.nome}|${m.idioma}`, selected: Boolean(l && l.modelo === m.nome && l.idioma === m.idioma), text: `${m.nome}${m.situacao !== 'aprovado' ? ` · ${m.situacaoNome.toLowerCase()}` : ''}` })),
      l && !escolhido ? el('option', { value: `${l.modelo}|${l.idioma}`, selected: true, text: `${l.modelo} · não existe neste número` }) : null);
    const varsBox = el('div', { class: 'mo-vars' });
    const escolhas = [...(l?.variaveis || [])];
    function desenharVars() {
      const [nome, idioma] = sel.value.split('|');
      const m = modelos.find((x) => x.nome === nome && x.idioma === idioma);
      const n = m ? m.variaveis : 0;
      varsBox.replaceChildren(...Array.from({ length: n }, (_, i) => {
        if (!escolhas[i]) escolhas[i] = f.fontes[i] || 'primeiro_nome';
        return el('label', {}, `{{${i + 1}}} é`, el('select', { onchange: (e) => { escolhas[i] = e.target.value; } }, d.fontes.map((x) => el('option', { value: x.id, selected: escolhas[i] === x.id, text: x.nome }))));
      }));
    }
    sel.addEventListener('change', () => { escolhas.length = 0; desenharVars(); });
    const salvar = el('button', { type: 'button', class: 'botao mini', text: 'Salvar', onclick: () => ocupado(salvar, async () => {
      try {
        if (!sel.value) { await api(`/api/api-oficial/ligacoes?${new URLSearchParams({ finalidade: f.id })}`, { method: 'DELETE' }); }
        else {
          const [modelo, idioma] = sel.value.split('|');
          const m = modelos.find((x) => x.nome === modelo && x.idioma === idioma);
          await api('/api/api-oficial/ligacoes', { method: 'PUT', body: JSON.stringify({ finalidade: f.id, modelo, idioma, variaveis: escolhas.slice(0, m ? m.variaveis : escolhas.length) }) });
        }
        const r = await api('/api/api-oficial'); d.ligacoes = r.ligacoes; dizer(res, true, 'Salvo ✓');
      } catch (x) { dizer(res, false, x.message); }
    }) });
    const situacao = l ? (escolhido ? el('span', { class: `mo-chip ${escolhido.situacao}`, text: escolhido.situacao === 'aprovado' ? 'Pronto para usar' : escolhido.situacaoNome }) : el('span', { class: 'mo-chip rejeitado', text: 'Modelo não encontrado' })) : el('span', { class: 'mo-chip', text: 'Sem modelo' });
    desenharVars();
    return el('div', { class: 'mo-lig' },
      el('div', { class: 'mo-lig-cab' }, el('b', { text: f.nome }), situacao),
      f.texto ? el('div', { class: 'mo-lig-texto', text: `Dentro das 24 h: “${f.texto}”` }) : null,
      el('div', { class: 'mo-lig-campos' }, el('label', {}, 'Modelo', sel), varsBox, salvar),
      res);
  }

  // ---------------------------------------------------------------- custo
  function blocoCusto() {
    const c = d.custo;
    const res = el('span', { class: 'res', role: 'status' });
    const t = c.tarifas;
    const num = (k, rot, passo = '0.0001') => el('label', {}, rot, el('input', { type: 'number', min: '0', step: passo, value: String(t[k]), 'data-k': k, inputmode: 'decimal' }));
    const campos = el('div', { class: 'mo-tarifas' },
      num('marketing', 'Marketing (R$)'), num('utilidade', 'Utilidade (R$)'), num('servico', 'Serviço (R$)'), num('servicoGratis', 'Serviço grátis por número', '1'));
    const salvar = el('button', { type: 'button', class: 'botao leve mini', text: 'Salvar tarifas', onclick: () => ocupado(salvar, async () => {
      const nova = { ...t };
      campos.querySelectorAll('input').forEach((i) => { nova[i.dataset.k] = Number(String(i.value).replace(',', '.')) || 0; });
      try { const r = await api('/api/api-oficial/tarifas', { method: 'PUT', body: JSON.stringify(nova) }); d.custo = r.custo; desenhar(); }
      catch (x) { dizer(res, false, x.message); }
    }) });
    return el('div', { class: 'mo-bloco' },
      el('h4', {}, icone(IC.custo), el('span', { text: `Custo estimado de ${c.mes}` })),
      el('div', { class: 'mo-total', text: reais(c.total) }),
      el('table', {},
        el('thead', {}, el('tr', {}, el('th', { text: 'Categoria' }), el('th', { text: 'Enviadas' }), el('th', { text: 'Cobradas' }), el('th', { text: 'Tarifa' }), el('th', { text: 'Valor' }))),
        el('tbody', {}, c.linhas.map((l) => el('tr', {}, el('td', { text: CUSTO[l.categoria] || l.categoria }), el('td', { text: String(l.enviadas) }), el('td', { text: String(l.cobradas) }), el('td', { text: reais(l.tarifa) }), el('td', { text: reais(l.valor) })))),
        el('tfoot', {}, el('tr', {}, el('td', { text: 'Total' }), el('td', { text: String(c.linhas.reduce((s, l) => s + l.enviadas, 0)) }), el('td', { text: String(c.linhas.reduce((s, l) => s + l.cobradas, 0)) }), el('td'), el('td', { text: reais(c.total) })))),
      c.porUnidade.length > 1 ? el('p', { text: c.porUnidade.map((u) => `${u.nome}: ${u.enviadas} mensagem(ns)`).join(' · ') }) : null,
      el('div', { class: 'mo-aviso', role: 'note' }, icone(IC.ajuda), el('span', { text: `${c.aviso} Utilidade dentro das 24 horas e as primeiras ${t.servicoGratis} respostas de serviço por número no mês não entram na conta.` })),
      el('details', { class: 'passos' }, el('summary', { text: 'Tarifas usadas na conta (Brasil)' }), el('div', { style: 'display:grid;gap:10px;padding:4px 0 14px' }, campos, el('div', {}, salvar), res)));
  }

  carregar();
})();
