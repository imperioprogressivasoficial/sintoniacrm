import type { LeadTikTok } from '../channels/tiktok.js';
import { EdicaoContato } from '../contatos/contatos.js';
import type { UnidadeId } from '../domain.js';
import { ErroApi, type Contexto, type ServicoApi } from '../integracoes/servico.js';
import type { ArmazemRastreio, Origem } from '../rastreio/armazem.js';
import type { Repositorio } from '../store/repositorio.js';

/**
 * lead-tiktok (auditoria 30/11): lead de formulário instantâneo (hoje, o do TikTok) vira lead na Sintonia pelo mesmo
 * caminho do "Criar contato" da API (src/integracoes/servico.ts): conversa pelo telefone, sem mandar mensagem, na
 * etapa de entrada do funil (as automações de "entrou na etapa" rodam como para qualquer lead novo) e ficha com
 * nome, e-mail e as respostas do formulário. A origem fica gravada como "Formulário do TikTok" (ícone do TikTok).
 * Lead sem telefone não vira conversa (a conversa é pelo número): fica só no log.
 */

export interface DependenciasLeadFormulario {
  empresaId: string;
  repo: Pick<Repositorio, 'listarConversas'>;
  servico: Pick<ServicoApi, 'criarContato'>;
  /** Origem do lead (Rastreio). Sem ela, o lead entra do mesmo jeito, só sem o selo. */
  origens?: Pick<ArmazemRastreio, 'gravarOrigem'>;
  log?: (msg: string, extra?: unknown) => void;
}

export type ResultadoLeadFormulario =
  | { conversaId: string; nova: boolean }
  | { ignorado: 'sem_telefone' };

/** Campos que já viram nome, telefone e e-mail: não se repetem nas observações. */
const JA_USADOS = /^(name|full_name|nome|nome_completo)$|phone|telefone|celular|whatsapp|e-?mail/;

/** "Formulário do TikTok" + as respostas que não viraram campo da ficha. */
function observacoes(lead: LeadTikTok): string {
  const linhas = Object.entries(lead.respostas)
    .filter(([k]) => !JA_USADOS.test(k))
    .map(([k, v]) => `${k}: ${v}`);
  return ['Formulário do TikTok', ...linhas].join('\n').slice(0, 4000);
}

export async function receberLeadTikTok(d: DependenciasLeadFormulario, lead: LeadTikTok, unidade?: UnidadeId): Promise<ResultadoLeadFormulario> {
  const log = d.log ?? (() => {});
  if (!lead.telefone) {
    log('Lead do TikTok sem telefone: não vira conversa', { leadId: lead.leadId, temEmail: Boolean(lead.email) });
    return { ignorado: 'sem_telefone' };
  }
  const ctx: Contexto = { empresaId: d.empresaId, chaveId: 'tiktok', nomeChave: 'TikTok', criadaPor: null };
  // Já é lead (qualquer unidade): não cria outra conversa nem mexe na ficha; só marca o último toque.
  const ja = (await d.repo.listarConversas({ empresaId: d.empresaId })).some((c) => c.empresaId === d.empresaId && c.telefone === lead.telefone);
  const email = EdicaoContato.shape.email.safeParse(lead.email).data ?? undefined;
  const nome = lead.nome?.trim().slice(0, 120) || undefined;
  const dados = ja ? { telefone: lead.telefone } : { telefone: lead.telefone, ...(nome ? { nome } : {}), ...(email ? { email } : {}), observacoes: observacoes(lead) };
  let r: Awaited<ReturnType<ServicoApi['criarContato']>>;
  try {
    r = await d.servico.criarContato(ctx, { ...dados, ...(!ja && unidade ? { unidade } : {}) }, { origem: 'tiktok' });
  } catch (e) {
    // A unidade escolhida para o TikTok está sem WhatsApp: entra pela primeira unidade que tem.
    if (!(e instanceof ErroApi) || e.codigo !== 'sem_whatsapp' || !unidade) throw e;
    r = await d.servico.criarContato(ctx, dados, { origem: 'tiktok' });
  }
  const conversaId = r.contato.conversas[0]?.id;
  if (!conversaId) throw new Error('Lead do TikTok: a conversa não foi criada');

  if (d.origens) {
    const o: Origem = {
      canal: 'outro',
      fonte: 'tiktok',
      detalhe: 'Formulário do TikTok',
      origemPor: 'automatico',
      utmSource: 'tiktok',
      utmMedium: 'formulario',
      ...(lead.campanhaId ? { utmCampaign: lead.campanhaId } : {}),
      ...(lead.adId ? { utmContent: lead.adId } : {}),
      ...(lead.formularioId ? { utmTerm: lead.formularioId } : {}),
      em: lead.em,
    };
    // Primeiro toque: só se não houver (ou se for palpite da IA). Último toque: sempre este.
    await d.origens.gravarOrigem(conversaId, 'primeiro', o, 'sobre_ia');
    await d.origens.gravarOrigem(conversaId, 'ultimo', o, 'substituir');
  }
  log('Lead do TikTok registrado', { leadId: lead.leadId, conversaId, nova: r.criado });
  return { conversaId, nova: r.criado };
}
