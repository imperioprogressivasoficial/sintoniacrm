import { agendaDaUnidade } from '../agenda/agendar.js';
import type { FonteAgenda, ServicoAgenda } from '../agenda/sistema.js';
import { unidadesDa } from '../unidades.js';

/**
 * dono 01/12 ("os serviços e valores para alimentar a Serena", os mesmos que o Espaço Rainha puxa do Trinks):
 * a Serena já sabe o catálogo de serviços de cada unidade (nome, preço, duração), lido do sistema de agenda (Trinks).
 * Guardado por 6 h por unidade; se a agenda não responder, vale a lista anterior; a 1ª leitura espera no máximo 4 s.
 * Preço de alisamento/progressiva continua indo pela tabela (imagem); os outros serviços podem ser ditos daqui.
 */

const VALIDADE_MS = 6 * 3600_000;
const PRAZO_MS = 4000;
const cache = new Map<string, { em: number; lista: ServicoAgenda[]; buscando?: Promise<void> }>();

const reais = (n: number) => `R$ ${n.toFixed(2).replace('.', ',')}`;
/** dono 02/12 ("a Ultra Liss não é 199,90"): progressiva/alisamento têm preço fixo na tabela (imagem), nunca o do cadastro da agenda. */
export const PRECO_PELA_TABELA = /progressiv|alisament|liss\b|liso infinito|espelhad/i;
export const ehPrecoDaTabela = (s: { nome: string; categoria?: string | null }) => PRECO_PELA_TABELA.test(s.nome) || PRECO_PELA_TABELA.test(s.categoria ?? '');

async function buscar(fonte: FonteAgenda, unidade: string): Promise<void> {
  const { sistema, local } = agendaDaUnidade(fonte, unidade);
  const lista = (await sistema.listarServicos(local)).filter((s) => s.visivelParaCliente !== false);
  cache.set(unidade, { em: Date.now(), lista });
}

async function servicosDa(fonte: FonteAgenda, unidade: string): Promise<ServicoAgenda[]> {
  const c = cache.get(unidade);
  if (c && Date.now() - c.em < VALIDADE_MS) return c.lista;
  if (!c?.buscando) {
    const p = buscar(fonte, unidade).catch(() => undefined).finally(() => {
      const x = cache.get(unidade);
      if (x) delete x.buscando;
    });
    cache.set(unidade, { em: c?.em ?? 0, lista: c?.lista ?? [], buscando: p });
  }
  if (c?.lista.length) return c.lista; // velha, mas serve enquanto atualiza
  await Promise.race([cache.get(unidade)?.buscando, new Promise((r) => setTimeout(r, PRAZO_MS))]);
  return cache.get(unidade)?.lista ?? [];
}

/** Bloco <servicos_da_agenda> para o contexto da IA ('' sem agenda ou sem serviço). */
export async function blocoCatalogo(fonte: FonteAgenda | undefined): Promise<string> {
  if (!fonte) return '';
  const unidades = unidadesDa().filter((u) => u.agendaAberta);
  const partes: string[] = [];
  for (const u of unidades) {
    const l = await servicosDa(fonte, u.id).catch(() => []);
    if (!l.length) continue;
    const linhas = l.slice(0, 80).map((s) => {
      if (ehPrecoDaTabela(s)) return `- ${s.nome}${s.categoria ? ` [${s.categoria}]` : ''}: preço pela tabela de valores (imagem), ${s.duracaoEmMinutos} min`;
      const promo = s.valorPromocional && s.valorPromocional < s.preco ? ` (hoje ${reais(s.valorPromocional)})` : '';
      return `- ${s.nome}${s.categoria ? ` [${s.categoria}]` : ''}: ${s.preco > 0 ? reais(s.preco) : 'preço na tabela'}${promo}, ${s.duracaoEmMinutos} min`;
    });
    partes.push(`${u.nomeApp}:\n${linhas.join('\n')}`);
  }
  if (!partes.length) return '';
  return `<servicos_da_agenda>\nServiços cadastrados na agenda de cada unidade (nome, preço de tabela, duração). Use para dizer se a casa faz um serviço e quanto custa. Alisamento/progressiva (Liso Infinito): o preço vai pela imagem da tabela, como manda a regra de preço. Serviço que não está aqui: diga que vai confirmar com a equipe.\n${partes.join('\n\n')}\n</servicos_da_agenda>`;
}

/** Testes. */
export function esquecerCatalogo(): void {
  cache.clear();
}
