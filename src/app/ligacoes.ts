import type pg from 'pg';
import type { EscopoVisao } from '../auth/acesso.js';
import type { Conversa, UnidadeId } from '../domain.js';
import { sqlEscopo } from '../painel/escopo-sql.js';
import type { Evento, Repositorio } from '../store/repositorio.js';
import { bahia, DIA, horaHHmm, partesBahia } from '../util/tempo.js';

/**
 * Aba "Ligações": quem precisa de uma ligação e o registro do que aconteceu.
 * A ligação em si sai do celular da atendente (telefone ou WhatsApp): a Evolution não faz chamadas de voz.
 */

/** lembrete = criado por uma automação (passo lembrete_ligacao). */
export type MotivoLigacao = 'nao_responde' | 'interessada_sem_agendar' | 'faltou' | 'lembrete';
export type ResultadoLigacao = 'atendeu' | 'nao_atendeu' | 'agendou' | 'caixa_postal';

export interface SugestaoLigacao {
  conversaId: string;
  cliente: string | null;
  telefone: string;
  unidade: Conversa['unidade'];
  motivo: MotivoLigacao;
  texto: string;
  desde: Date;
}

const HORA = 3600_000;
const RESULTADOS: Record<ResultadoLigacao, string> = {
  atendeu: 'atendeu',
  nao_atendeu: 'não atendeu',
  agendou: 'agendou',
  caixa_postal: 'caiu na caixa postal',
};

const dias = (ms: number) => Math.max(1, Math.round(ms / DIA));

/** Eventos que decidem quem ligar (os outros não mudam a lista). */
const TIPOS_LIGAR = ['ligacao', 'envio_ativo', 'lembrete_ligacao'] as const;

/**
 * Quem ligar hoje. Não repete quem já recebeu ligação nas últimas 20 horas.
 * relatorios-banco: no Postgres o banco escolhe as candidatas (com lembrete ou falta na semana, ou "nós falamos por
 * último há 1 a 7 dias" fora de agendada/finalizada/perdida) e só os eventos que contam; as regras abaixo são as mesmas.
 * `escopo` (opcional) só adianta o filtro no banco: quem decide quem vê o quê continua sendo `podeVer`.
 */
export async function quemLigar(
  repo: Repositorio,
  agora: Date,
  podeVer: (c: Conversa) => boolean = () => true,
  escopo?: EscopoVisao,
): Promise<SugestaoLigacao[]> {
  const semana = new Date(agora.getTime() - 7 * DIA);
  const pool = (repo as { pool?: pg.Pool }).pool;
  if (!pool) {
    const eventos = await repo.eventosEntre(semana, new Date(agora.getTime() + 1));
    return montarQuemLigar(await repo.listarConversas(), eventos, agora, podeVer);
  }
  const { rows } = await pool.query<{ tipo: Evento['tipo']; conversa_id: string; unidade: UnidadeId | null; em: Date; dados: Record<string, unknown> | null }>(
    `select tipo, conversa_id::text as conversa_id, unidade, em, dados from sintonia.eventos
      where em >= $1 and em < $2 and tipo = any($3::text[]) and conversa_id is not null order by em, id`,
    [semana, new Date(agora.getTime() + 1), TIPOS_LIGAR],
  );
  const eventos: Evento[] = rows.map((r) => ({ tipo: r.tipo, conversaId: r.conversa_id, unidade: r.unidade ?? undefined, em: r.em, dados: r.dados ?? undefined }));
  const comEvento = [...new Set(eventos.filter((e) => e.tipo !== 'ligacao').map((e) => e.conversaId!))];
  const p: unknown[] = [new Date(agora.getTime() - 7 * DIA), new Date(agora.getTime() - DIA), comEvento];
  const onde = sqlEscopo(escopo ?? {}, 'c', p);
  const nossa = `greatest(coalesce(c.ultima_mensagem_equipe, '-infinity'), coalesce(c.ultima_mensagem_ia, '-infinity'))`;
  const ids = await pool.query<{ id: string }>(
    `select c.id::text as id from sintonia.conversas c
      where ${onde} and (c.id = any($3::uuid[])
        or (c.etapa not in ('agendada', 'confirmacao', 'compareceu', 'perdida') and ${nossa} > $1 and ${nossa} < $2 and ${nossa} > coalesce(c.ultima_mensagem_cliente, '-infinity')))`,
    p,
  );
  const candidatas = ids.rows.length ? (await repo.listarConversas({ ids: ids.rows.map((r) => r.id) })).filter((c) => !c.arquivadaEm) : [];
  return montarQuemLigar(candidatas, eventos, agora, podeVer);
}

/** As regras de quem ligar, sobre as conversas e os eventos da última semana. */
export function montarQuemLigar(conversas: Conversa[], eventos: Evento[], agora: Date, podeVer: (c: Conversa) => boolean): SugestaoLigacao[] {
  const ligouRecente = new Set(eventos.filter((e) => e.tipo === 'ligacao' && agora.getTime() - e.em.getTime() < 20 * HORA).map((e) => e.conversaId));
  const faltas = new Map<string, Date>();
  for (const e of eventos) if (e.tipo === 'envio_ativo' && e.dados?.tipo === 'recuperar_falta' && e.conversaId) faltas.set(e.conversaId, e.em);
  // Lembretes das automações que vencem até o fim de hoje e ainda não tiveram ligação depois de criados.
  const p = partesBahia(agora);
  const fimDoDia = bahia(p.ano, p.mes, p.dia).getTime() + DIA;
  const lembretes = new Map<string, { quando: Date; texto: string }>();
  for (const e of eventos) {
    if (e.tipo !== 'lembrete_ligacao' || !e.conversaId || e.dados?.teste) continue;
    const quando = new Date(String(e.dados?.quando ?? ''));
    if (Number.isNaN(quando.getTime()) || quando.getTime() >= fimDoDia) continue;
    const ligouDepois = eventos.some((x) => x.tipo === 'ligacao' && x.conversaId === e.conversaId && x.em.getTime() >= e.em.getTime());
    const atual = lembretes.get(e.conversaId);
    if (!ligouDepois && (!atual || quando < atual.quando)) lembretes.set(e.conversaId, { quando, texto: String(e.dados?.texto ?? 'Ligar') });
  }

  const saida: SugestaoLigacao[] = [];
  for (const c of conversas) {
    if (!podeVer(c) || ligouRecente.has(c.id)) continue;
    const base = { conversaId: c.id, cliente: c.nome ?? null, telefone: c.telefone, unidade: c.unidade };
    const lembrete = lembretes.get(c.id);
    if (lembrete) {
      saida.push({ ...base, motivo: 'lembrete', texto: `${lembrete.texto}${lembrete.quando.getTime() > agora.getTime() ? ` (às ${horaHHmm(lembrete.quando)})` : ''}`, desde: lembrete.quando });
      continue;
    }
    const falta = faltas.get(c.id);
    if (falta) {
      saida.push({ ...base, motivo: 'faltou', texto: 'Faltou ao horário: ligar para remarcar', desde: falta });
      continue;
    }
    if (c.etapa === 'agendada' || c.etapa === 'confirmacao' || c.etapa === 'compareceu' || c.etapa === 'perdida') continue;
    const cliente = c.ultimaMensagemCliente?.getTime() ?? 0;
    const nossa = Math.max(c.ultimaMensagemEquipe?.getTime() ?? 0, c.ultimaMensagemIa?.getTime() ?? 0);
    // Nós falamos por último e ela sumiu há mais de 1 dia (e menos de 7).
    if (nossa > cliente && agora.getTime() - nossa > DIA && agora.getTime() - nossa < 7 * DIA) {
      saida.push({
        ...base,
        motivo: c.etapa === 'interessada' ? 'interessada_sem_agendar' : 'nao_responde',
        texto: c.etapa === 'interessada' ? `Interessada e não agendou: sem resposta há ${dias(agora.getTime() - nossa)} dia(s)` : `Não responde há ${dias(agora.getTime() - nossa)} dia(s)`,
        desde: new Date(nossa),
      });
    }
  }
  const peso: Record<MotivoLigacao, number> = { lembrete: -1, faltou: 0, interessada_sem_agendar: 1, nao_responde: 2 };
  return saida.sort((a, b) => peso[a.motivo] - peso[b.motivo] || a.desde.getTime() - b.desde.getTime());
}

/** Registra o resultado: aparece na conversa (para todo mundo ver) e conta no histórico. */
export async function registrarLigacao(
  repo: Repositorio,
  c: Conversa,
  p: { resultado: ResultadoLigacao; nota?: string; atendente: string; atendenteId?: string; agora: Date },
): Promise<void> {
  const nota = p.nota?.trim();
  await repo.adicionarMensagem({
    conversaId: c.id,
    autor: 'sistema',
    texto: `📞 ${p.atendente} ligou: ${RESULTADOS[p.resultado]}${nota ? ` · ${nota}` : ''}`,
    em: p.agora,
  });
  await repo.registrarEvento({ tipo: 'ligacao', conversaId: c.id, unidade: c.unidade, em: p.agora, dados: { resultado: p.resultado, atendente: p.atendente, atendenteId: p.atendenteId, nota } });
}

/** Ligações registradas hoje (mais novas primeiro). */
export async function ligacoesDoDia(repo: Repositorio, inicio: Date, fim: Date, podeVer: (c: Conversa | undefined) => boolean = () => true) {
  // robustez: só as conversas das ligações do período.
  const eventos = (await repo.eventosEntre(inicio, fim)).filter((e) => e.tipo === 'ligacao');
  const conversas = new Map((await repo.listarConversas({ ids: [...new Set(eventos.flatMap((e) => (e.conversaId ? [e.conversaId] : [])))] })).map((c) => [c.id, c]));
  return eventos
    .filter((e) => e.tipo === 'ligacao' && podeVer(e.conversaId ? conversas.get(e.conversaId) : undefined))
    .map((e) => ({
      conversaId: e.conversaId,
      cliente: (e.conversaId && conversas.get(e.conversaId)?.nome) || null,
      em: e.em,
      resultado: e.dados?.resultado as ResultadoLigacao,
      atendente: String(e.dados?.atendente ?? ''),
      nota: (e.dados?.nota as string | undefined) ?? null,
    }))
    .sort((a, b) => b.em.getTime() - a.em.getTime());
}
