import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { escopoDe, podeVer } from '../auth/acesso.js';
import { pode } from '../auth/permissoes.js';
import { ehContatoEquipe, type Conversa, type Mensagem } from '../domain.js';
import type { Leituras } from '../app/leituras.js';
import type { Repositorio } from '../store/repositorio.js';
import { chaveTelefone } from '../leads/telefone-br.js';

/**
 * contato-equipe (dono 01/12): "Tem um contato aqui que é da nossa equipe, e eu quero mover o contato dela para a seção
 * de Equipe". No menu de ações da conversa, "Mover para Equipe" (e "Voltar para Conversas").
 *
 * - A conversa do WhatsApp continua funcionando (ler e responder pelo mesmo número), mas sai de Conversas e aparece na
 *   aba Equipe, na seção "Contatos da equipe no WhatsApp".
 * - Guardado na própria conversa (equipe_em, equipe_por, migração 811) e arquivada pela empresa com o motivo 'equipe':
 *   assim sai, pelo mesmo caminho das conversas do número antigo, da lista de Conversas, dos contadores, do Pipeline,
 *   dos relatórios, do Radar, da nota/temperatura, do RFV/Clientes e das transmissões/automações.
 * - Mensagem nova dela NÃO tira do arquivo (continua na Equipe). A IA não responde e nada automático sai para ela
 *   (src/app/sintonia.ts: semAutomaticoNaEquipe). Sem push de "cliente esperando": só o número de não lidas na aba Equipe.
 * - Quem pode mover: quem tem a permissão "Equipe e usuários" (gestão) e vê a conversa.
 */

export interface PessoaDaEquipe {
  id: string;
  nome: string;
  telefone?: string;
}

export interface OpcoesContatoEquipe {
  repo: Pick<Repositorio, 'buscarConversa' | 'marcarEquipe' | 'listarConversas' | 'ultimasMensagens' | 'mensagens' | 'cancelarTarefas' | 'adicionarMensagem' | 'guardarSugestao' | 'conversasDoTelefone'>;
  leituras?: Leituras;
  /** Pessoas da Sintonia (Atendentes e acessos) com o telefone do perfil, para mostrar o nome/foto de quem é usuária. */
  pessoas?: (empresaId: string) => Promise<PessoaDaEquipe[]>;
  /** Depois de mover para a Equipe: tira do Radar, para automações, follow-ups e bots (cada parte falha sozinha). */
  aoMover?: (c: Conversa, quem: { id?: string; nome: string }) => Promise<void>;
  agora?: () => Date;
  log?: (msg: string, extra?: unknown) => void;
}

const Corpo = z.object({ equipe: z.boolean() });
const Param = z.object({ id: z.string().uuid() });

export const erroContatoEquipe = (msg: string, statusCode: number) => Object.assign(new Error(msg), { statusCode });

/** Linha da seção "Contatos da equipe no WhatsApp". */
export interface LinhaContatoEquipe {
  id: string;
  nome: string | null;
  telefone: string;
  unidade: string;
  canalId: string;
  ultima: { autor: Mensagem['autor']; autorNome?: string; texto: string; em: Date; anexo?: { tipo: string; voz?: boolean } } | null;
  naoLidas: number;
  atualizadaEm: Date;
  equipeEm: Date;
  equipePorNome: string | null;
  /** É uma pessoa da Sintonia (mesmo telefone do perfil): nome e foto dela. */
  usuario: { id: string; nome: string } | null;
}

export function registrarContatoEquipe(app: FastifyInstance, o: OpcoesContatoEquipe): void {
  const agora = o.agora ?? (() => new Date());
  const log = o.log ?? (() => {});

  const logado = (req: FastifyRequest) => {
    const u = req.usuario;
    if (!u) throw erroContatoEquipe('Faça login para continuar.', 401);
    return u;
  };

  /** Mover para a Equipe / Voltar para Conversas. */
  app.post('/api/conversas/:id/equipe', async (req) => {
    const u = logado(req);
    const { id } = Param.parse(req.params);
    const b = Corpo.safeParse(req.body ?? {});
    if (!b.success) throw erroContatoEquipe('Confira os dados enviados.', 400);
    const c = await o.repo.buscarConversa(id).catch(() => undefined);
    // Conversa de outra empresa ou que a pessoa não vê: 404 (não revela que existe).
    if (!c || (u.empresaId && c.empresaId !== u.empresaId) || !podeVer(u, c)) throw erroContatoEquipe('Conversa não encontrada', 404);
    if (!pode(req, 'equipe')) throw erroContatoEquipe('Só a gestão pode mover uma conversa para a Equipe.', 403);
    if (c.juntadaEm) throw erroContatoEquipe('Esta conversa foi juntada em outra. Abra a conversa principal.', 409);
    const quem = { id: u.id, nome: u.nome };
    const nome = (c.nome || '').trim() || 'A conversa';
    if (b.data.equipe) {
      if (ehContatoEquipe(c)) return { ok: true, equipe: true, mudou: false };
      if (c.arquivadaEm) throw erroContatoEquipe('Esta conversa está arquivada (número antigo). Tire do arquivo antes.', 409);
      const em = agora();
      const mudou = await o.repo.marcarEquipe(c.empresaId, c.id, { em, por: u.id, porNome: u.nome });
      if (!mudou) throw erroContatoEquipe('Não deu para mover agora. Tente de novo.', 409);
      // Nada automático fica na fila: lembretes e follow-ups da IA, sugestão pronta, radar, automações e bots.
      await o.repo.cancelarTarefas(c.id).catch((e) => log('contato-equipe: falha ao cancelar tarefas', String(e)));
      await o.repo.guardarSugestao(c.id, '').catch(() => undefined);
      await o.repo.adicionarMensagem({ conversaId: c.id, autor: 'sistema', texto: `Movida para Equipe por ${u.nome}. A IA e as mensagens automáticas não falam com ela.`, em }).catch(() => undefined);
      if (o.aoMover) await o.aoMover({ ...c, equipeEm: em }, quem).catch((e) => log('contato-equipe: falha ao parar o que era automático', String(e)));
      // A mesma pessoa em outra conversa (outro número/unidade) vai junto.
      for (const x of (await o.repo.conversasDoTelefone?.(c.empresaId, c.telefone).catch(() => [] as Conversa[])) ?? []) {
        if (x.id === c.id || ehContatoEquipe(x) || x.arquivadaEm || x.juntadaEm || /^(ig|fb):/.test(x.telefone)) continue;
        if (await o.repo.marcarEquipe(x.empresaId, x.id, { em, por: u.id, porNome: u.nome }).catch(() => false)) {
          await o.repo.cancelarTarefas(x.id).catch(() => undefined);
          if (o.aoMover) await o.aoMover({ ...x, equipeEm: em }, quem).catch(() => undefined);
        }
      }
      return { ok: true, equipe: true, mudou: true, texto: `${nome} foi para Equipe.` };
    }
    if (!ehContatoEquipe(c)) return { ok: true, equipe: false, mudou: false };
    const mudou = await o.repo.marcarEquipe(c.empresaId, c.id, null);
    if (!mudou) throw erroContatoEquipe('Não deu para mover agora. Tente de novo.', 409);
    await o.repo.adicionarMensagem({ conversaId: c.id, autor: 'sistema', texto: `Voltou para Conversas por ${u.nome}.`, em: agora() }).catch(() => undefined);
    return { ok: true, equipe: false, mudou: true, texto: `${nome} voltou para Conversas.` };
  });

  /** Seção "Contatos da equipe no WhatsApp" da aba Equipe (só as conversas que a pessoa vê). */
  app.get('/api/equipe/contatos', async (req) => {
    const u = logado(req);
    const conversas = (await o.repo.listarConversas({ equipe: true, escopo: escopoDe(u) }))
      .filter((c) => ehContatoEquipe(c) && !c.juntadaEm && (!u.empresaId || c.empresaId === u.empresaId) && podeVer(u, c));
    const ids = conversas.map((c) => c.id);
    const [ultimas, lidas, pessoas] = await Promise.all([
      ids.length ? o.repo.ultimasMensagens(ids) : Promise.resolve(new Map<string, Mensagem>()),
      o.leituras && ids.length ? o.leituras.doUsuario(u.id, ids) : Promise.resolve(new Map<string, Date>()),
      o.pessoas && ids.length ? o.pessoas(u.empresaId ?? conversas[0]!.empresaId).catch(() => [] as PessoaDaEquipe[]) : Promise.resolve([] as PessoaDaEquipe[]),
    ]);
    const porTelefone = new Map<string, PessoaDaEquipe>();
    for (const p of pessoas) {
      const d = String(p.telefone ?? '').replace(/\D/g, '');
      if (d.length >= 10) porTelefone.set(chaveTelefone(d), p);
    }
    const contatos: LinhaContatoEquipe[] = [];
    let total = 0;
    for (const c of conversas) {
      const lida = lidas.get(c.id);
      let naoLidas = 0;
      if (c.ultimaMensagemCliente && (!lida || c.ultimaMensagemCliente.getTime() > lida.getTime())) {
        // Poucas conversas (só as da equipe): conta as mensagens dela depois da última leitura (até 99).
        const ms = await o.repo.mensagens(c.id, 100).catch(() => [] as Mensagem[]);
        naoLidas = Math.max(1, ms.filter((m) => m.autor === 'cliente' && (!lida || m.em.getTime() > lida.getTime())).length);
      }
      total += naoLidas;
      const m = ultimas.get(c.id);
      const pessoa = /^\d+$/.test(c.telefone) ? porTelefone.get(chaveTelefone(c.telefone)) : undefined;
      contatos.push({
        id: c.id,
        nome: c.nome ?? null,
        telefone: c.telefone,
        unidade: c.unidade,
        canalId: c.canalId,
        ultima: m ? { autor: m.autor, ...(m.autorNome ? { autorNome: m.autorNome } : {}), texto: m.texto.slice(0, 140), em: m.em, ...(m.anexo ? { anexo: { tipo: m.anexo.tipo, ...(m.anexo.voz ? { voz: true } : {}) } } : {}) } : null,
        naoLidas,
        atualizadaEm: c.atualizadaEm,
        equipeEm: c.equipeEm!,
        equipePorNome: c.equipePorNome ?? null,
        usuario: pessoa ? { id: pessoa.id, nome: pessoa.nome } : null,
      });
    }
    contatos.sort((a, b) => (b.ultima?.em.getTime() ?? b.atualizadaEm.getTime()) - (a.ultima?.em.getTime() ?? a.atualizadaEm.getTime()));
    return { contatos, naoLidas: total, podeMover: pode(req, 'equipe') };
  });
}
