import type { Fonte, ModeloForm } from './tipos.js';

/**
 * api-oficial: kit de modelos sugeridos (botão "Criar modelos sugeridos"). Só cria os que ainda não existem.
 *
 * Regras seguidas (Meta): utilidade fala só do horário da cliente, sem oferta nem tom de venda; marketing pode
 * convidar. Variável nunca no começo nem no fim do texto, sempre com exemplo. Sem emoji de rosto. Nomes em
 * minúsculas_com_sublinhado. O nome da empresa entra fixo no texto (cada WABA é de uma empresa).
 *
 * `estilo` 'salao' usa o jeito da Império ("maravilhosa", cuidados com o cabelo); 'geral' serve para qualquer empresa.
 */

export interface ItemKit {
  modelo: Omit<ModeloForm, 'unidade'>;
  /** Fonte de cada variável ({{1}} = variaveis[0]): vira a ligação sugerida. */
  variaveis: Fonte[];
  /** Mensagens automáticas que já nascem ligadas a este modelo (só se ainda não tiverem modelo). */
  finalidades: string[];
  /** Pós-venda: a automação (pelo nome) e a mensagem dela que usa o modelo. */
  automacao?: { nome: RegExp; mensagem: number };
  /** Follow-up "Não respondeu": a mensagem que sai perto deste tempo (em horas desde o começo). */
  cadencia?: { situacao: string; horas: number };
}

export type EstiloKit = 'salao' | 'geral';

const BOTOES_CONFIRMAR = [{ texto: 'Confirmar' }, { texto: 'Preciso remarcar' }];

export function kitSugerido(p: { empresa: string; estilo: EstiloKit; confirmacoes?: Array<{ unidade: string; nomeUnidade: string; texto: string }> }): ItemKit[] {
  const e = p.empresa.trim() || 'nossa loja';
  const salao = p.estilo === 'salao';
  const ola = salao ? 'Olá, maravilhosa!' : 'Olá!';
  const itens: ItemKit[] = [
    // ---------------------------------------------------------------- utilidade (só o horário da cliente)
    {
      modelo: {
        nome: 'confirmacao_presenca_vespera',
        categoria: 'UTILITY',
        idioma: 'pt_BR',
        corpo: salao
          ? `${ola} Chegou seu momento especial aqui na ${e}!\n\nPodemos confirmar sua presença? Seu horário é {{1}}, às {{2}}, na unidade {{3}}.\n\nTemos uma especialista exclusiva te esperando com todo carinho.`
          : `${ola} Podemos confirmar seu horário na ${e}? É {{1}}, às {{2}}, na unidade {{3}}.\n\nToque em um dos botões abaixo para responder.`,
        exemplos: ['sexta, 05/12', '14:00', 'Shopping Sumaré'],
        botoes: BOTOES_CONFIRMAR,
      },
      variaveis: ['data', 'hora', 'unidade'],
      finalidades: ['confirmacao'],
    },
    {
      modelo: {
        nome: 'lembrete_do_dia',
        categoria: 'UTILITY',
        idioma: 'pt_BR',
        corpo: `Oi, {{1}}! Passando para lembrar do seu horário de hoje às {{2}} na unidade {{3}} da ${e}.\n\nSe precisar de alguma coisa, é só responder esta mensagem.`,
        exemplos: ['Marina', '14:00', 'Shopping Sumaré'],
        botoes: BOTOES_CONFIRMAR,
      },
      variaveis: ['primeiro_nome', 'hora', 'unidade'],
      finalidades: ['lembrete', 'lembrete_confirmado', 'ia:lembrete_2h'],
    },
    {
      modelo: {
        nome: 'cancelado_sem_confirmacao',
        categoria: 'UTILITY',
        idioma: 'pt_BR',
        corpo: `${ola} Como não recebemos a confirmação, o seu horário de {{1}} às {{2}} na ${e} foi cancelado.\n\nQuando quiser remarcar, é só responder esta mensagem.`,
        exemplos: ['sexta, 05/12', '14:00'],
        botoes: [],
      },
      variaveis: ['data', 'hora'],
      finalidades: [],
    },
    {
      modelo: {
        nome: 'retomar_conversa',
        categoria: 'UTILITY',
        idioma: 'pt_BR',
        corpo: `Oi, {{1}}! Passando para saber se ainda quer agendar o horário que você pediu na ${e}.\n\nSe quiser, é só responder esta mensagem que eu vejo os horários para você.`,
        exemplos: ['Marina'],
        botoes: [],
      },
      variaveis: ['primeiro_nome'],
      finalidades: ['ia:followup_1d'],
      cadencia: { situacao: 'sem_resposta', horas: 24 },
    },
    // ---------------------------------------------------------------- marketing (relacionamento e convite)
    {
      modelo: {
        nome: 'followup_3_dias',
        categoria: 'MARKETING',
        idioma: 'pt_BR',
        corpo: `Oi, {{1}}! Ainda tenho alguns horários livres nesta semana na ${e}. Quer que eu reserve um para você?`,
        exemplos: ['Marina'],
        botoes: [{ texto: 'Quero agendar' }, { texto: 'Agora não' }],
      },
      variaveis: ['primeiro_nome'],
      finalidades: ['ia:followup_3d'],
      cadencia: { situacao: 'sem_resposta', horas: 72 },
    },
    {
      modelo: {
        nome: 'posvenda_agradecimento',
        categoria: 'MARKETING',
        idioma: 'pt_BR',
        corpo: salao
          ? `Oi, {{1}}! Obrigada por ter vindo à ${e}. Nos primeiros dias, use shampoo sem sal e evite prender o cabelo molhado. Qualquer dúvida sobre os cuidados, é só responder aqui.`
          : `Oi, {{1}}! Obrigada por ter vindo à ${e}. Se surgir qualquer dúvida nos próximos dias, é só responder aqui.`,
        exemplos: ['Marina'],
        botoes: [],
      },
      variaveis: ['primeiro_nome'],
      finalidades: [],
      automacao: { nome: /p[oó]s-venda.*conscientiza/i, mensagem: 0 },
    },
    {
      modelo: {
        nome: 'posvenda_retorno_30_dias',
        categoria: 'MARKETING',
        idioma: 'pt_BR',
        corpo: salao
          ? `Oi, {{1}}! Já faz um mês do seu procedimento na ${e}. Uma dica: hidratar uma vez por semana ajuda o liso a durar mais. Quando quiser, vejo um horário de manutenção para você.`
          : `Oi, {{1}}! Já faz um mês do seu atendimento na ${e}. Como está tudo? Se precisar de alguma coisa, é só responder aqui.`,
        exemplos: ['Marina'],
        botoes: [],
      },
      variaveis: ['primeiro_nome'],
      finalidades: [],
      automacao: { nome: /p[oó]s-venda.*retorno 30/i, mensagem: 0 },
    },
    {
      modelo: {
        nome: 'posvenda_manutencao_60_dias',
        categoria: 'MARKETING',
        idioma: 'pt_BR',
        corpo: salao
          ? `Oi, {{1}}! Dois meses do seu procedimento: é uma boa hora para uma hidratação ou manutenção na unidade {{2}} da ${e}. Quer que eu veja um horário para você?`
          : `Oi, {{1}}! Dois meses do seu atendimento: quer que eu veja um horário de manutenção na unidade {{2}} da ${e}?`,
        exemplos: ['Marina', 'Shopping Sumaré'],
        botoes: [{ texto: 'Quero agendar' }, { texto: 'Agora não' }],
      },
      variaveis: ['primeiro_nome', 'unidade'],
      finalidades: [],
      automacao: { nome: /p[oó]s-venda.*manuten[cç][aã]o 60/i, mensagem: 0 },
    },
    {
      modelo: {
        nome: 'posvenda_retorno_90_dias',
        categoria: 'MARKETING',
        idioma: 'pt_BR',
        corpo: salao
          ? `Oi, {{1}}! Já são 3 meses desde o seu último procedimento na ${e}, é o tempo certo para refazer. Quer que eu separe um horário para você esta semana?`
          : `Oi, {{1}}! Já são 3 meses desde o seu último atendimento na ${e}. Quer que eu separe um horário para você?`,
        exemplos: ['Marina'],
        botoes: [{ texto: 'Quero agendar' }, { texto: 'Agora não' }],
      },
      variaveis: ['primeiro_nome'],
      finalidades: [],
      automacao: { nome: /p[oó]s-venda.*retorno 90/i, mensagem: 0 },
    },
    {
      modelo: {
        nome: 'sentimos_sua_falta',
        categoria: 'MARKETING',
        idioma: 'pt_BR',
        corpo: `Oi, {{1}}! Faz um tempinho que você não vem e sentimos sua falta aqui na ${e}. Quando quiser voltar, é só responder esta mensagem que eu vejo o melhor horário para você.`,
        exemplos: ['Marina'],
        botoes: [],
      },
      variaveis: ['primeiro_nome'],
      finalidades: [],
      automacao: { nome: /p[oó]s-venda.*inativa/i, mensagem: 0 },
    },
  ];

  // Agendamento confirmado por unidade: o texto que a equipe já usa (Jeito de atender › confirmação), com data e hora.
  for (const c of p.confirmacoes ?? []) {
    let corpo = c.texto
      .replace(/\[DATA\]/gi, '{{1}}')
      .replace(/\[HOR[ÁA]RIO\]|\[HORA\]/gi, '{{2}}')
      .trim();
    if (!/\{\{1\}\}/.test(corpo) || !/\{\{2\}\}/.test(corpo)) corpo = `Agendamento confirmado na ${e}.\nData: {{1}}\nHorário: {{2}}\n\n${corpo}`;
    if (corpo.length > 1024) continue;
    itens.push({
      modelo: { nome: `agendamento_confirmado_${c.unidade}`.replace(/-/g, '_'), categoria: 'UTILITY', idioma: 'pt_BR', corpo, exemplos: ['sexta, 05/12', '14:00'], botoes: [] },
      variaveis: ['data', 'hora'],
      finalidades: [],
    });
  }
  return itens;
}
