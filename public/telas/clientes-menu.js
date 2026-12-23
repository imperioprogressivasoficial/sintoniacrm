/* clientes-menu: itens do grupo Clientes no menu lateral (Todos os clientes, Matriz RFV, Sem voltar, Aniversariantes,
 * Empresas, Importar e exportar). Registra window.SintoniaClientesMenu = { marcar }.
 * Roda na abertura (é pequeno); a tela Clientes e as páginas novas (telas/clientes.js e telas/clientes-rfv.js) chegam
 * sob demanda: SintoniaTelas.clientes.irAba guarda o pedido até a tela chegar (public/telas/sob-demanda.js). */
window.SintoniaTelas = window.SintoniaTelas || {};
(() => {
  // Itens .lt-cl (data-cl = aba da tela Clientes). "Todos os clientes" é o item .nav de sempre (data-vista="clientes").
  const ITEM_DA_ABA = { clientes: 'clientes', trinks: 'clientes', empresas: 'empresas', importar: 'importar', exportar: 'importar', rfv: 'rfv', 'sem-voltar': 'sem-voltar', aniversariantes: 'aniversariantes' };
  function marcar() {
    const ui = window.Sintonia?.ui; if (!ui) return;
    const todos = document.querySelector('#lt-grupos .nav[data-vista="clientes"]');
    const itens = [...document.querySelectorAll('#lt-grupos .lt-cl')];
    const naTela = ui.estado?.vista === 'clientes';
    const alvo = naTela ? ITEM_DA_ABA[window.SintoniaTelas.clientes?.aba?.() || 'clientes'] || 'clientes' : null;
    for (const b of itens) {
      if (naTela && b.dataset.cl === alvo) { if (b.getAttribute('aria-current') !== 'page') b.setAttribute('aria-current', 'page'); }
      else if (b.hasAttribute('aria-current')) b.removeAttribute('aria-current');
    }
    if (todos && naTela && alvo !== 'clientes' && todos.hasAttribute('aria-current')) todos.removeAttribute('aria-current');
  }
  function ligarMenu() {
    document.querySelectorAll('#lt-grupos .lt-cl').forEach((b) => b.addEventListener('click', () => {
      const ui = window.Sintonia?.ui; const C = window.SintoniaTelas.clientes;
      if (!ui || !C) return;
      C.irAba(b.dataset.cl);
      ui.mostrar('clientes');
    }));
    // "Todos os clientes" (e a aba Clientes da barra do celular) sempre abre a lista de todos
    document.addEventListener('click', (e) => { if (e.target.closest?.('.nav[data-vista="clientes"]')) window.SintoniaTelas.clientes?.irAba?.('clientes'); }, true);
  }
  window.SintoniaClientesMenu = { marcar };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', ligarMenu); else ligarMenu();
})();
