import { z } from 'zod';
import { minutosDoDia, partesBahia } from '../util/tempo.js';

/** Tipos de notificação (cada um pode ser ligado/desligado nas preferências). */
export const TIPOS_NOTIFICACAO = ['nova_cliente', 'mensagem', 'ia_equipe', 'espera', 'transferida', 'agendamento', 'agenda_mudou', 'lembrete_ligacao', 'nps_baixa', 'falha', 'radar', 'reuniao', 'lead_parado', 'comentario' /* comentarios */] as const;
/**
 * O que ainda vira notificação (só o que pede ação). "nova_cliente", "mensagem" e "agendamento" (a IA agendou)
 * não são mais criadas, e as antigas desses tipos não aparecem no sino nem contam (filtro na leitura).
 */
export const TIPOS_VISIVEIS = ['espera', 'lead_parado', 'ia_equipe', 'transferida', 'agenda_mudou', 'lembrete_ligacao', 'radar', 'nps_baixa', 'falha', 'teste', 'reuniao', 'comentario' /* comentarios */] as const;
/**
 * notificacoes2 (modelo "Precisa de você"): avisos que pedem uma ação de quem recebe e entram no número do sino.
 * A IA pediu ajuda (com conversa), conversa passada para você e problema que impede o trabalho. O resto é "para saber".
 */
export const pedeAcao = (n: { tipo: string; conversaId?: string | null }): boolean =>
  n.tipo === 'transferida' || n.tipo === 'falha' || n.tipo === 'lead_parado' || (n.tipo === 'ia_equipe' && Boolean(n.conversaId));

/** Categorias que aparecem nas preferências (engrenagem), na ordem da tela. */
export const TIPOS_PREFERENCIA = ['espera', 'lead_parado', 'ia_equipe', 'transferida', 'agenda_mudou', 'reuniao', 'lembrete_ligacao', 'radar', 'nps_baixa', 'falha', 'comentario' /* comentarios */] as const;
export type TipoNotificacao = (typeof TIPOS_NOTIFICACAO)[number] | 'teste';

export const NOME_TIPO: Record<(typeof TIPOS_NOTIFICACAO)[number], string> = {
  nova_cliente: 'Nova cliente',
  mensagem: 'Mensagem da cliente',
  ia_equipe: 'A IA passou para a equipe',
  espera: 'Cliente esperando resposta',
  transferida: 'Conversa passada para você',
  agendamento: 'Agendamento feito (não é mais avisado)',
  agenda_mudou: 'Agendamento cancelado ou remarcado',
  lembrete_ligacao: 'Lembrete de ligação',
  nps_baixa: 'Nota baixa na pesquisa de satisfação (gestão)',
  falha: 'Problemas que impedem o trabalho (WhatsApp, chave da IA)',
  radar: 'Radar disparou',
  /* funil-atendimento */ lead_parado: 'Lead parado em Novo lead sem resposta',
  /* atendimento-extra */ reuniao: 'Reunião online marcada, cancelada ou chegando (link de agendamento)',
  /* comentarios */ comentario: 'Comentário novo no Instagram ou no Facebook',
};

export interface Notificacao {
  id: string;
  usuarioId: string;
  tipo: TipoNotificacao;
  titulo: string;
  texto: string;
  conversaId?: string;
  /** Tela do app que abre quando não é de conversa (ex.: conexoes, ligacoes). */
  vista?: string;
  /** Quantas mensagens foram juntadas nesta notificação. */
  contador: number;
  chave?: string;
  criadaEm: Date;
  atualizadaEm: Date;
  lidaEm?: Date;
  entregueEm?: Date;
}

export type NovaNotificacao = Omit<Notificacao, 'id' | 'atualizadaEm' | 'lidaEm' | 'entregueEm' | 'contador'> & { contador?: number; entregueEm?: Date };

export interface InscricaoPush {
  endpoint: string;
  usuarioId: string;
  p256dh: string;
  auth: string;
  agente?: string;
}

/**
 * Sons de mensagem (Web Audio, desenhados no app). notificacoes-simples: "sintonia" (toque curto de mensagem, parecido com
 * o de um app de conversa, com um brilho futurista) é o padrão e o único que o app toca; os outros ficam só para
 * preferências antigas continuarem válidas.
 */
export const SONS_MENSAGEM = ['sintonia', 'plump', 'futurista', 'gota', 'bolha', 'sininho', 'duplo'] as const;
/** Alarmes de cliente esperando. */
export const SONS_ALARME = ['futurista', 'sirene'] as const;
export type SomAlarme = (typeof SONS_ALARME)[number];
export type SomMensagem = (typeof SONS_MENSAGEM)[number];

/**
 * push-controlado: "resumo" = um push só, agrupado ("3 clientes esperando resposta"), com intervalo mínimo e teto por
 * hora e por dia; "cada" = um push por cliente e por nível, como era antes.
 */
export const MODOS_PUSH_ESPERA = ['resumo', 'cada'] as const;
export type ModoPushEspera = (typeof MODOS_PUSH_ESPERA)[number];

const HORA = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Use HH:MM');

export const EsquemaPreferencias = z.object({
  tipos: z.object(Object.fromEntries(TIPOS_NOTIFICACAO.map((t) => [t, z.boolean()])) as Record<(typeof TIPOS_NOTIFICACAO)[number], z.ZodBoolean>).partial(),
  som: z.boolean(),
  push: z.boolean(),
  naoPerturbe: z.object({ ligado: z.boolean(), inicio: HORA, fim: HORA }),
  mensagens: z.object({ push: z.boolean(), som: z.boolean(), vibrar: z.boolean(), tipoSom: z.enum(SONS_MENSAGEM), volume: z.number().int().min(0).max(100) }).partial(),
  espera: z
    .object({
      push: z.boolean(),
      alarme: z.boolean(),
      tipoAlarme: z.enum(SONS_ALARME),
      volume: z.number().int().min(0).max(100),
      silencioAte: z.string().datetime().nullable(),
      /* push-controlado: como o celular avisa de quem está esperando (resumo é o padrão) */
      modo: z.enum(MODOS_PUSH_ESPERA),
      intervaloMin: z.number().int().min(5).max(120),
      maxHora: z.number().int().min(1).max(12),
      maxDia: z.number().int().min(1).max(100),
      insistente: z.boolean(),
    })
    .partial(),
});
export type Preferencias = {
  tipos: Record<(typeof TIPOS_NOTIFICACAO)[number], boolean>;
  som: boolean;
  push: boolean;
  naoPerturbe: { ligado: boolean; inicio: string; fim: string };
  /** Cada mensagem recebida: push que toca de novo, som e vibração com o app aberto. */
  mensagens: { push: boolean; som: boolean; vibrar: boolean; tipoSom: SomMensagem; volume: number };
  /**
   * Cliente esperando: push dos alertas, alarme repetido no app e silêncio temporário (ISO ou null).
   * push-controlado: modo do push (resumo ou cada cliente), intervalo mínimo entre pushes de espera (min), teto por hora
   * e por dia, e se o push fica na tela até tocar (insistente; desligado por padrão).
   */
  espera: {
    push: boolean;
    alarme: boolean;
    tipoAlarme: SomAlarme;
    volume: number;
    silencioAte: string | null;
    modo: ModoPushEspera;
    intervaloMin: number;
    maxHora: number;
    maxDia: number;
    insistente: boolean;
  };
};

export const PREFERENCIAS_PADRAO: Preferencias = {
  tipos: Object.fromEntries(TIPOS_NOTIFICACAO.map((t) => [t, true])) as Preferencias['tipos'],
  som: true,
  push: true,
  naoPerturbe: { ligado: false, inicio: '22:00', fim: '07:00' },
  mensagens: { push: true, som: true, vibrar: true, tipoSom: 'sintonia', volume: 70 },
  /* notificacoes-simples: alarme repetido no app desligado por padrão (o dono não quer enxurrada) */
  espera: { push: true, alarme: false, tipoAlarme: 'futurista', volume: 80, silencioAte: null, modo: 'resumo', intervaloMin: 20, maxHora: 3, maxDia: 15, insistente: false },
};

/** Junta o que está guardado com o padrão (tipos novos nascem ligados). */
export function completarPreferencias(p?: Partial<Preferencias> | null): Preferencias {
  return {
    tipos: { ...PREFERENCIAS_PADRAO.tipos, ...(p?.tipos ?? {}) },
    som: p?.som ?? PREFERENCIAS_PADRAO.som,
    push: p?.push ?? PREFERENCIAS_PADRAO.push,
    naoPerturbe: { ...PREFERENCIAS_PADRAO.naoPerturbe, ...(p?.naoPerturbe ?? {}) },
    mensagens: { ...PREFERENCIAS_PADRAO.mensagens, ...(p?.mensagens ?? {}) },
    espera: { ...PREFERENCIAS_PADRAO.espera, ...(p?.espera ?? {}) },
  };
}

/** Está no horário de "não perturbe" (horário da Bahia)? Aceita faixa que passa da meia-noite (22:00–07:00). */
export function emNaoPerturbe(p: Preferencias, agora: Date): boolean {
  if (!p.naoPerturbe.ligado) return false;
  const h = partesBahia(agora);
  const m = h.hora * 60 + h.minuto;
  const ini = minutosDoDia(p.naoPerturbe.inicio);
  const fim = minutosDoDia(p.naoPerturbe.fim);
  if (ini === fim) return false;
  return ini < fim ? m >= ini && m < fim : m >= ini || m < fim;
}

/** A pessoa silenciou os alertas de espera até um horário que ainda não passou? */
export function esperaSilenciada(p: Preferencias, agora: Date): boolean {
  return Boolean(p.espera.silencioAte && new Date(p.espera.silencioAte).getTime() > agora.getTime());
}
