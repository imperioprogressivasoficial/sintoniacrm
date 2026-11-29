import { randomUUID } from 'node:crypto';
import type pg from 'pg';
import type { CanalWhatsApp } from '../channels/tipos.js';
import { nomeOuTelefone } from '../contatos/nome.js';
import type { Conversa } from '../domain.js';
import { camposJuntos } from '../leads/leads.js';
import type { RepositorioMemoria, Repositorio } from '../store/repositorio.js';
import type { ArmazemTags } from '../tags/tags.js';
import { canaisDe, CONFIG_PADRAO, ehEnderecoSocial, juntarCanais, type ConfigConversaUnica } from './canais.js';

/**
 * conversa-unica (dono 29/11): juntar a mesma cliente numa conversa só (Instagram + WhatsApp, dois chips, duas
 * unidades), desfazer ("Separar"), a sugestão "Juntar com a conversa de Fulana?" e o "Responder por".
 *
 * A junção não apaga nada: a outra conversa fica escondida (arquivada 'juntada', com juntada_em = a principal) e serve
 * de ponte (mensagem nova por aquele endereço cai na principal). As mensagens passam para a principal marcadas com a
 * origem; eventos, tarefas, follow-ups, pós-venda e o resto do histórico também passam (os ids ficam anotados);
 * as tags e a etapa são copiadas. "Separar" devolve tudo e tira o que foi copiado.
 */

/** Ids movidos por tabela numa junção (para devolver no "Separar"). */
export type Movidos = Record<string, Array<string | number>>;

export interface RegistroJuntada {
  id: string;
  empresaId: string;
  principalId: string;
  juntadaId: string;
  em: Date;
  por: string;
  porId?: string;
  /** Campos da principal antes e logo depois da junção, as tags copiadas. */
  antes: { campos: Partial<Conversa>; depois: Partial<Conversa>; tags: string[] };
  movidos: Movidos;
  desfeitaEm?: Date;
}

export interface ArmazemConversaUnica {
  config(empresaId: string): Promise<ConfigConversaUnica>;
  salvarConfig(empresaId: string, c: ConfigConversaUnica, por: string): Promise<void>;
  /** Passa o histórico de `deId` para `paraId` e esconde `deId` (ponte). Devolve o que moveu. */
  mover(deId: string, paraId: string, em: Date): Promise<Movidos>;
  /** "Separar": devolve para `deId` o que veio dela e mostra `deId` de novo. Devolve quantas mensagens voltaram. */
  voltar(deId: string, paraId: string, movidos: Movidos): Promise<number>;
  registrar(r: RegistroJuntada): Promise<void>;
  /** Junções em vigor desta principal. */
  ativas(principalId: string): Promise<RegistroJuntada[]>;
  desfazer(id: string, em: Date, por: string): Promise<void>;
}

const CAMPOS_RESTAURAVEIS = ['nome', 'etapa', 'trinksClienteId', 'responsavelId', 'responsavelNome', 'ultimaMensagemCliente', 'ultimaMensagemEquipe', 'ultimaMensagemIa', 'etiquetas', 'resumo', 'criadaEm', 'canalId'] as const;

function fotoCampos(c: Conversa): Partial<Conversa> {
  const r: Record<string, unknown> = {};
  for (const k of CAMPOS_RESTAURAVEIS) r[k] = c[k];
  return r as Partial<Conversa>;
}

const igual = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

// ---------------------------------------------------------------- armazéns

export class ArmazemConversaUnicaMemoria implements ArmazemConversaUnica {
  private readonly cfg = new Map<string, ConfigConversaUnica>();
  private readonly registros: RegistroJuntada[] = [];
  constructor(private readonly repo: RepositorioMemoria) {}

  async config(empresaId: string) {
    return { ...CONFIG_PADRAO, ...(this.cfg.get(empresaId) ?? {}) };
  }
  async salvarConfig(empresaId: string, c: ConfigConversaUnica) {
    this.cfg.set(empresaId, { ...c });
  }
  async mover(deId: string, paraId: string, em: Date): Promise<Movidos> {
    const r = this.repo.moverParaJuntadaMemoria(deId, paraId);
    this.repo.marcarJuntadaMemoria(deId, paraId, em);
    return { tarefas: r.tarefas, eventos: r.eventos };
  }
  async voltar(deId: string, paraId: string, movidos: Movidos) {
    const n = this.repo.voltarDaJuntadaMemoria(deId, paraId, { tarefas: (movidos.tarefas ?? []).map(String), eventos: (movidos.eventos ?? []).map(Number) });
    this.repo.marcarJuntadaMemoria(deId, null, new Date());
    return n;
  }
  async registrar(r: RegistroJuntada) {
    this.registros.push(structuredClone(r));
  }
  async ativas(principalId: string) {
    return this.registros.filter((r) => r.principalId === principalId && !r.desfeitaEm).map((r) => structuredClone(r));
  }
  async desfazer(id: string, em: Date) {
    const r = this.registros.find((x) => x.id === id);
    if (r) r.desfeitaEm = em;
  }
}

/** Tabelas do histórico que passam para a principal com os ids anotados (todas têm `id`). */
const TABELAS_COM_ID = ['eventos', 'mensagens_agendadas', 'nps_pesquisas', 'perdas', 'atendimentos_finalizados', 'radar_historico', 'followup_envios', 'reunioes', 'rotina_tarefas', 'transmissao_destinos', 'email_envios'] as const;
/** Sem `id`: passam para a principal e ficam lá no "Separar" (confirmações de agenda e a memória da IA). */
const TABELAS_SEM_ID = ['agenda_confirmacoes', 'memoria_cliente'] as const;

export class ArmazemConversaUnicaPostgres implements ArmazemConversaUnica {
  constructor(private readonly pool: pg.Pool) {}

  async config(empresaId: string) {
    const { rows } = await this.pool.query<{ config: Partial<ConfigConversaUnica> }>('select config from sintonia.conversa_unica_config where empresa_id = $1', [empresaId]);
    return { ...CONFIG_PADRAO, ...(rows[0]?.config ?? {}) };
  }
  async salvarConfig(empresaId: string, c: ConfigConversaUnica, por: string) {
    await this.pool.query(
      `insert into sintonia.conversa_unica_config (empresa_id, config, atualizada_em, atualizada_por) values ($1, $2, now(), $3)
       on conflict (empresa_id) do update set config = excluded.config, atualizada_em = now(), atualizada_por = excluded.atualizada_por`,
      [empresaId, JSON.stringify(c), por],
    );
  }

  async mover(deId: string, paraId: string, em: Date): Promise<Movidos> {
    const c = await this.pool.connect();
    try {
      await c.query('begin');
      await c.query('select id from sintonia.conversas where id = any($1::uuid[]) order by id for update', [[deId, paraId]]);
      await c.query('update sintonia.mensagens set conversa_id = $2, origem_conversa = coalesce(origem_conversa, $1) where conversa_id = $1', [deId, paraId]);
      const movidos: Movidos = {};
      for (const t of TABELAS_COM_ID) {
        const r = await c.query<{ id: string }>(`update sintonia.${t} set conversa_id = $2 where conversa_id = $1 returning id::text`, [deId, paraId]);
        if (r.rows.length) movidos[t] = r.rows.map((x) => x.id);
      }
      for (const t of TABELAS_SEM_ID) await c.query(`update sintonia.${t} set conversa_id = $2 where conversa_id = $1`, [deId, paraId]);
      // Tarefas pendentes que a principal ainda não tem; as outras da juntada param (ela fica só de ponte).
      const t = await c.query<{ id: string }>(
        `update sintonia.tarefas t set conversa_id = $2
          where t.conversa_id = $1 and not t.feita
            and not exists (select 1 from sintonia.tarefas x where x.conversa_id = $2 and not x.feita and x.tipo = t.tipo)
        returning id::text`,
        [deId, paraId],
      );
      if (t.rows.length) movidos.tarefas = t.rows.map((x) => x.id);
      await c.query('update sintonia.tarefas set feita = true where conversa_id = $1 and not feita', [deId]);
      await c.query(
        `update sintonia.conversas p set sugestao = coalesce(p.sugestao, d.sugestao) from sintonia.conversas d where p.id = $2 and d.id = $1`,
        [deId, paraId],
      );
      await c.query(`update sintonia.conversas set juntada_em = $2, arquivada_em = $3, arquivada_motivo = 'juntada', sugestao = null where id = $1`, [deId, paraId, em]);
      await c.query('commit');
      return movidos;
    } catch (e) {
      await c.query('rollback').catch(() => {});
      throw e;
    } finally {
      c.release();
    }
  }

  async voltar(deId: string, paraId: string, movidos: Movidos) {
    const c = await this.pool.connect();
    try {
      await c.query('begin');
      await c.query('select id from sintonia.conversas where id = any($1::uuid[]) order by id for update', [[deId, paraId]]);
      const r = await c.query('update sintonia.mensagens set conversa_id = $1, origem_conversa = null where conversa_id = $2 and origem_conversa = $1', [deId, paraId]);
      for (const [t, ids] of Object.entries(movidos)) {
        if (!ids.length || !(TABELAS_COM_ID as readonly string[]).concat('tarefas').includes(t)) continue;
        await c.query(`update sintonia.${t} set conversa_id = $1 where conversa_id = $2 and id::text = any($3::text[])`, [deId, paraId, ids.map(String)]);
      }
      await c.query('update sintonia.conversas set juntada_em = null, arquivada_em = null, arquivada_motivo = null where id = $1', [deId]);
      await c.query('commit');
      return r.rowCount ?? 0;
    } catch (e) {
      await c.query('rollback').catch(() => {});
      throw e;
    } finally {
      c.release();
    }
  }

  async registrar(r: RegistroJuntada) {
    await this.pool.query(
      `insert into sintonia.conversa_juntadas (id, empresa_id, principal_id, juntada_id, em, por, por_id, antes, movidos)
       values ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
      [r.id, r.empresaId, r.principalId, r.juntadaId, r.em, r.por, r.porId ?? null, JSON.stringify(r.antes), JSON.stringify(r.movidos)],
    );
  }
  async ativas(principalId: string) {
    const { rows } = await this.pool.query<{ id: string; empresa_id: string; principal_id: string; juntada_id: string; em: Date; por: string; por_id: string | null; antes: RegistroJuntada['antes']; movidos: Movidos }>(
      `select id, empresa_id, principal_id, juntada_id, em, por, por_id, antes, movidos from sintonia.conversa_juntadas
        where principal_id = $1 and desfeita_em is null order by em`,
      [principalId],
    );
    return rows.map((x) => ({ id: x.id, empresaId: x.empresa_id, principalId: x.principal_id, juntadaId: x.juntada_id, em: x.em, por: x.por, ...(x.por_id ? { porId: x.por_id } : {}), antes: x.antes, movidos: x.movidos }));
  }
  async desfazer(id: string, em: Date, por: string) {
    await this.pool.query('update sintonia.conversa_juntadas set desfeita_em = $2, desfeita_por = $3 where id = $1 and desfeita_em is null', [id, em, por]);
  }
}

// ---------------------------------------------------------------- serviço

/** Um canal possível no "Responder por". */
export interface OpcaoResposta {
  canalId: string;
  endereco: string;
  rede: 'whatsapp' | 'instagram' | 'messenger' | 'tiktok' | 'teste';
  /** "WhatsApp (71) 99999-8888", "Instagram @fulana", "Messenger". */
  rotulo: string;
  /** "API oficial", "Não oficial", unidade... */
  detalhe?: string;
  aberta: boolean;
  fechaEm: Date | null;
  /** Fora da janela, só sai modelo aprovado (WhatsApp oficial). */
  soModelo: boolean;
  ultimaCliente?: Date;
  /** Último canal em que a cliente escreveu (padrão). */
  daCliente: boolean;
  /** WhatsApp pela API oficial (logo do oficial no selinho). */
  oficial: boolean;
}

export interface FonteSintonia {
  numerosConectados(): ReadonlyArray<{ canalId: string; unidade: string; canal: CanalWhatsApp }>;
  janelaDa(c: Conversa, canalId?: string): { canal: CanalWhatsApp['tipo'] | null; aberta: boolean; fechaEm: Date | null };
  comConversa<T>(id: string, fn: (c: Conversa) => Promise<T>): Promise<T | undefined>;
}

export interface OpcoesConversaUnica {
  empresaId: string;
  repo: Repositorio;
  armazem: ArmazemConversaUnica;
  tags?: ArmazemTags;
  /** Funil do sistema: a principal fica na etapa dela. */
  funis?: { garantirNoSistema(c: Conversa): Promise<void> };
  /** "(71) 99999-8888" do número da loja, "@fulana" da cliente no Instagram. */
  descreverCanal?: (p: { canalId: string; tipo: CanalWhatsApp['tipo']; endereco: string; unidade: string }) => Promise<string | undefined>;
  nomeUnidade?: (id: string) => string;
  agora?: () => Date;
  log?: (msg: string, extra?: unknown) => void;
}

export class ErroConversaUnica extends Error {
  constructor(msg: string, readonly statusCode = 400) {
    super(msg);
  }
}

const REDE: Record<string, OpcaoResposta['rede']> = { evolution: 'whatsapp', meta: 'whatsapp', instagram: 'instagram', messenger: 'messenger', tiktok: 'tiktok', teste: 'teste' };

export class ConversaUnica {
  private sintonia?: FonteSintonia;
  private readonly descricoes = new Map<string, { em: number; valor?: string }>();
  constructor(private readonly o: OpcoesConversaUnica) {}

  /** A Sintonia nasce depois (ela usa a configuração daqui): liga quando existir. */
  ligar(s: FonteSintonia): void {
    this.sintonia = s;
  }
  private s(): FonteSintonia {
    if (!this.sintonia) throw new ErroConversaUnica('Conversa única ainda não está pronta.', 503);
    return this.sintonia;
  }
  private agora() {
    return this.o.agora?.() ?? new Date();
  }
  private log(msg: string, extra?: unknown) {
    this.o.log?.(msg, extra);
  }

  config() {
    return this.o.armazem.config(this.o.empresaId);
  }
  async salvarConfig(parcial: Partial<ConfigConversaUnica>, por: string) {
    const nova = { ...(await this.config()), ...parcial };
    await this.o.armazem.salvarConfig(this.o.empresaId, nova, por);
    return nova;
  }

  /** Descrição do canal, guardada por 6 h (consulta a Meta no máximo uma vez nesse tempo). Nunca lança. */
  async descrever(p: { canalId: string; tipo: CanalWhatsApp['tipo']; endereco: string; unidade: string }): Promise<string | undefined> {
    if (!this.o.descreverCanal) return undefined;
    const chave = `${p.canalId}|${ehEnderecoSocial(p.endereco) ? p.endereco : ''}`;
    const c = this.descricoes.get(chave);
    const agora = Date.now();
    if (c && agora - c.em < (c.valor ? 6 * 3600_000 : 10 * 60_000)) return c.valor;
    let valor: string | undefined;
    try {
      valor = (await this.o.descreverCanal(p))?.trim() || undefined;
    } catch {
      valor = c?.valor;
    }
    this.descricoes.set(chave, { em: agora, valor });
    if (this.descricoes.size > 2000) this.descricoes.delete(this.descricoes.keys().next().value!);
    return valor;
  }

  /**
   * "Responder por": os canais desta cliente (os que ela já usou, mais o WhatsApp oficial para mandar modelo quando
   * ela tem telefone), com a janela de 24 h de cada um, e o sugerido: o escolhido pela equipe, senão o último que
   * ela usou; se a janela dele fechou, outro aberto; senão, o oficial (modelo aprovado).
   */
  async opcoesResposta(c: Conversa): Promise<{ opcoes: OpcaoResposta[]; sugerido: { canalId: string; endereco: string } | null; aviso?: string }> {
    const s = this.s();
    const numeros = s.numerosConectados();
    const usados = canaisDe(c);
    const lista: Array<{ canalId: string; endereco: string; ultimaCliente?: Date }> = usados.map((k) => ({ canalId: k.canalId, endereco: k.endereco, ...(k.ultimaCliente ? { ultimaCliente: k.ultimaCliente } : {}) }));
    // Telefone de verdade: o WhatsApp oficial (modelo aprovado) e o número principal da unidade também servem.
    const telefone = !ehEnderecoSocial(c.telefone) ? c.telefone : usados.find((k) => !ehEnderecoSocial(k.endereco))?.endereco;
    if (telefone) {
      const extras = numeros.filter((n) => (n.canal.tipo === 'meta' || (n.canal.tipo === 'evolution' && n.unidade === c.unidade)) && !lista.some((k) => k.canalId === n.canalId));
      for (const n of extras.slice(0, 4)) lista.push({ canalId: n.canalId, endereco: telefone });
    }
    const ultimo = c.canalId;
    const opcoes: OpcaoResposta[] = [];
    for (const k of lista) {
      const n = numeros.find((x) => x.canalId === k.canalId);
      if (!n) continue; // desconectado: não dá para responder por ele
      const tipo = n.canal.tipo;
      const rede = REDE[tipo] ?? 'whatsapp';
      const desc = await this.descrever({ canalId: n.canalId, tipo, endereco: k.endereco, unidade: n.unidade });
      const j = s.janelaDa(c, n.canalId);
      const rotulo = rede === 'whatsapp' ? `WhatsApp${desc ? ` ${desc}` : ''}` : rede === 'instagram' ? `Instagram${desc ? ` ${desc}` : ''}` : rede === 'messenger' ? `Messenger${desc ? ` · ${desc}` : ''}` : rede === 'tiktok' ? 'TikTok' : 'WhatsApp de teste';
      const detalhe = [tipo === 'meta' ? 'API oficial' : tipo === 'evolution' ? 'Não oficial' : '', n.unidade !== c.unidade ? (this.o.nomeUnidade?.(n.unidade) ?? n.unidade) : ''].filter(Boolean).join(' · ');
      opcoes.push({
        canalId: n.canalId, endereco: k.endereco, rede, rotulo, ...(detalhe ? { detalhe } : {}),
        aberta: j.aberta, fechaEm: j.fechaEm, soModelo: !j.aberta && tipo === 'meta',
        ...(k.ultimaCliente ? { ultimaCliente: k.ultimaCliente } : {}), daCliente: n.canalId === ultimo, oficial: tipo === 'meta',
      });
    }
    // O canal da cliente primeiro, depois os abertos.
    opcoes.sort((a, b) => Number(b.daCliente) - Number(a.daCliente) || Number(b.aberta) - Number(a.aberta) || (b.ultimaCliente?.getTime() ?? 0) - (a.ultimaCliente?.getTime() ?? 0));
    const escolhida = c.responderPor ? opcoes.find((x) => x.canalId === c.responderPor!.canalId) : undefined;
    const daCliente = opcoes.find((x) => x.daCliente);
    let sugerido = escolhida ?? daCliente;
    let aviso: string | undefined;
    if (!escolhida && daCliente && !daCliente.aberta) {
      const aberta = opcoes.find((x) => x.aberta);
      const modelo = opcoes.find((x) => x.soModelo);
      if (aberta) {
        sugerido = aberta;
        aviso = `A janela de 24 h do ${daCliente.rotulo.split(' ')[0]} fechou: a resposta vai por ${aberta.rotulo}.`;
      } else if (modelo) {
        sugerido = modelo;
        aviso = 'Todas as janelas de 24 h fecharam: mande um modelo aprovado pelo WhatsApp oficial.';
      } else aviso = `A janela de 24 h do ${daCliente.rotulo.split(' ')[0]} fechou. Espere a cliente escrever de novo.`;
    }
    return { opcoes, sugerido: sugerido ? { canalId: sugerido.canalId, endereco: sugerido.endereco } : null, ...(aviso ? { aviso } : {}) };
  }

  /** A equipe escolheu por onde responder (null = volta ao último canal da cliente). */
  async escolherResposta(conversaId: string, via: { canalId: string; endereco?: string } | null): Promise<Conversa | undefined> {
    const s = this.s();
    return s.comConversa(conversaId, async (c) => {
      if (via) {
        const ops = await this.opcoesResposta(c);
        const op = ops.opcoes.find((x) => x.canalId === via.canalId && (!via.endereco || x.endereco === via.endereco));
        if (!op) throw new ErroConversaUnica('Este canal não serve para responder esta cliente.', 400);
        // O canal em que ela escreveu por último é o padrão: escolher ele volta ao padrão.
        c.responderPor = op.daCliente ? undefined : { canalId: op.canalId, endereco: op.endereco };
      } else c.responderPor = undefined;
      await this.o.repo.salvarConversa(c);
      return c;
    });
  }

  /** Quem pode ser juntado nesta conversa: busca por nome, telefone ou @ (só o que a pessoa vê). */
  async procurar(conversaId: string, termo: string, podeVer: (c: Conversa) => boolean): Promise<Array<{ id: string; nome: string; telefone: string; unidade: string; rede: string; atualizadaEm: Date }>> {
    const t = termo.trim().replace(/^@/, '');
    if (t.length < 2) return [];
    const pagina = await this.o.repo.paginaConversas({ busca: t, limite: 40, escopo: { empresaId: this.o.empresaId } });
    const baixo = t.toLowerCase();
    const dig = t.replace(/\D/g, '');
    return pagina.conversas
      .filter((c) => c.id !== conversaId && !c.juntadaEm && podeVer(c))
      .filter((c) => (c.nome ?? '').toLowerCase().includes(baixo) || (dig.length >= 3 && c.telefone.includes(dig)) || c.telefone.toLowerCase().includes(baixo))
      .slice(0, 12)
      .map((c) => ({ id: c.id, nome: nomeOuTelefone(c.nome, c.telefone), telefone: c.telefone, unidade: c.unidade, rede: c.telefone.startsWith('ig:') ? 'instagram' : c.telefone.startsWith('fb:') ? 'messenger' : 'whatsapp', atualizadaEm: c.atualizadaEm }));
  }

  /** Junções em vigor da conversa (para a ficha: "Separar"). */
  async juntadas(principalId: string) {
    const lista = await this.o.armazem.ativas(principalId);
    const saida = [];
    for (const r of lista) {
      const j = await this.o.repo.buscarConversa(r.juntadaId);
      if (!j) continue;
      saida.push({ id: r.id, juntadaId: j.id, nome: nomeOuTelefone(j.nome, j.telefone), telefone: j.telefone, rede: j.telefone.startsWith('ig:') ? 'instagram' : j.telefone.startsWith('fb:') ? 'messenger' : 'whatsapp', unidade: j.unidade, em: r.em, por: r.por });
    }
    return saida;
  }

  /**
   * Junta `aId` e `bId` numa conversa só. A principal é `aId`, menos quando ela é do Instagram/Messenger e a outra tem
   * telefone (aí a do telefone fica). Nada se perde: a etapa mais avançada, a dona, as tags, o histórico de todos os
   * canais em ordem. Devolve a principal e o id do registro (para "Desfazer").
   */
  async juntar(aId: string, bId: string, quem: { nome: string; id?: string }): Promise<{ principalId: string; juntadaId: string; registroId: string }> {
    if (aId === bId) throw new ErroConversaUnica('Escolha outra conversa para juntar.');
    const [a, b] = await Promise.all([this.o.repo.buscarConversa(aId), this.o.repo.buscarConversa(bId)]);
    if (!a || !b || a.empresaId !== b.empresaId || a.empresaId !== this.o.empresaId) throw new ErroConversaUnica('Conversa não encontrada.', 404);
    if (a.juntadaEm || b.juntadaEm) throw new ErroConversaUnica('Uma dessas conversas já foi juntada em outra.', 409);
    const [principal, outra] = ehEnderecoSocial(a.telefone) && !ehEnderecoSocial(b.telefone) ? [b, a] : [a, b];
    const s = this.s();
    const em = this.agora();
    const registroId = randomUUID();
    // Trava das duas (sempre na mesma ordem): ninguém grava nelas no meio da junção.
    const [primeira, segunda] = principal.id < outra.id ? [principal.id, outra.id] : [outra.id, principal.id];
    const feito = await s.comConversa(primeira, () => s.comConversa(segunda, async () => {
      const p = await this.o.repo.buscarConversa(principal.id);
      const o2 = await this.o.repo.buscarConversa(outra.id);
      if (!p || !o2 || p.juntadaEm || o2.juntadaEm) throw new ErroConversaUnica('Uma dessas conversas já foi juntada em outra.', 409);
      const antes = fotoCampos(p);
      const tagsCopiadas = await this.copiarTags(o2, p);
      const movidos = await this.o.armazem.mover(o2.id, p.id, em);
      const novo: Conversa = { ...camposJuntos(p, o2), canais: juntarCanais(p, o2) };
      // A resposta sai pelo canal em que a cliente escreveu por último (de qualquer das duas).
      const ultimoCanal = [...novo.canais!].sort((x, y) => (y.ultimaCliente?.getTime() ?? 0) - (x.ultimaCliente?.getTime() ?? 0))[0];
      if (ultimoCanal) novo.canalId = ultimoCanal.canalId;
      novo.responderPor = undefined;
      if (novo.sugestaoJuntar?.conversaId === o2.id) novo.sugestaoJuntar = undefined;
      await this.o.repo.salvarConversa(novo);
      await this.o.funis?.garantirNoSistema(novo).catch(() => {});
      await this.o.armazem.registrar({
        id: registroId, empresaId: this.o.empresaId, principalId: p.id, juntadaId: o2.id, em, por: quem.nome, ...(quem.id ? { porId: quem.id } : {}),
        antes: { campos: antes, depois: fotoCampos(novo), tags: tagsCopiadas }, movidos,
      });
      await this.o.repo.adicionarMensagem({ conversaId: p.id, autor: 'sistema', texto: `${quem.nome} juntou nesta conversa a de ${rotuloConversa(o2)}. Se foi engano, use Separar na ficha.`, em });
      return true;
    }));
    if (!feito) throw new ErroConversaUnica('Conversa não encontrada.', 404);
    this.log('Conversas juntadas', { principal: principal.id, juntada: outra.id, por: quem.nome });
    return { principalId: principal.id, juntadaId: outra.id, registroId };
  }

  /** "Separar" (e o "Desfazer" logo depois de juntar): tudo volta para a conversa de onde veio. */
  async separar(principalId: string, juntadaId: string, quem: { nome: string; id?: string }): Promise<{ principalId: string; juntadaId: string; mensagens: number }> {
    const r = (await this.o.armazem.ativas(principalId)).find((x) => x.juntadaId === juntadaId);
    if (!r) throw new ErroConversaUnica('Estas conversas não estão juntadas.', 404);
    const s = this.s();
    const em = this.agora();
    const [primeira, segunda] = principalId < juntadaId ? [principalId, juntadaId] : [juntadaId, principalId];
    let mensagens = 0;
    await s.comConversa(primeira, () => s.comConversa(segunda, async () => {
      mensagens = await this.o.armazem.voltar(juntadaId, principalId, r.movidos);
      const p = await this.o.repo.buscarConversa(principalId);
      const j = await this.o.repo.buscarConversa(juntadaId);
      if (p) {
        // O que a junção mudou na principal volta ao que era (se ninguém mexeu depois).
        const depois = r.antes.depois as Record<string, unknown>;
        const antes = r.antes.campos as Record<string, unknown>;
        const pr = p as unknown as Record<string, unknown>;
        for (const k of CAMPOS_RESTAURAVEIS) {
          if (k === 'canalId') continue;
          if (igual(pr[k], depois[k])) pr[k] = reviver(k, antes[k]);
        }
        const restantes = (p.canais ?? []).filter((k) => k.origem !== juntadaId);
        // A resposta volta a sair pelo canal mais recente que ficou (ou o de antes da junção).
        if (!restantes.some((k) => k.canalId === p.canalId)) p.canalId = restantes[0]?.canalId ?? (antes.canalId as string | undefined) ?? p.canalId;
        if (restantes.length) p.canais = restantes;
        else delete p.canais;
        if (p.responderPor && !canaisDe(p).some((k) => k.canalId === p.responderPor!.canalId && k.endereco === p.responderPor!.endereco)) p.responderPor = undefined;
        await this.o.repo.salvarConversa(p);
        for (const tagId of r.antes.tags) await this.o.tags?.desmarcar(p.id, tagId).catch(() => false);
        await this.o.repo.adicionarMensagem({ conversaId: p.id, autor: 'sistema', texto: `${quem.nome} separou desta conversa a de ${j ? rotuloConversa(j) : 'outra cliente'}.`, em });
      }
      if (j) await this.o.repo.adicionarMensagem({ conversaId: j.id, autor: 'sistema', texto: `${quem.nome} separou esta conversa da de ${p ? rotuloConversa(p) : 'outra cliente'}.`, em });
      await this.o.armazem.desfazer(r.id, em, quem.nome);
    }));
    this.log('Conversas separadas', { principal: principalId, juntada: juntadaId, por: quem.nome });
    return { principalId, juntadaId, mensagens };
  }

  /** "Não é ela": a sugestão de juntar some e não volta para a mesma conversa. */
  async recusarSugestao(conversaId: string): Promise<void> {
    await this.s().comConversa(conversaId, async (c) => {
      if (!c.sugestaoJuntar) return;
      c.sugestaoJuntar = { ...c.sugestaoJuntar, recusadaEm: this.agora() };
      await this.o.repo.salvarConversa(c);
    });
  }

  /** Copia as tags (e as etapas de funil em que a principal não está) da outra para a principal. Devolve as copiadas. */
  private async copiarTags(de: Conversa, para: Conversa): Promise<string[]> {
    const t = this.o.tags;
    if (!t) return [];
    const copiadas: string[] = [];
    try {
      const jaNaPrincipal = new Set((await t.marcacoes(para.empresaId, [para.id])).get(para.id) ?? []);
      const funisPara = new Set((await t.etapasDaConversa(para.id)).map((m) => m.funilId));
      const etapasDe = new Map((await t.etapasDaConversa(de.id)).map((m) => [m.tagId, m]));
      for (const tagId of (await t.marcacoes(de.empresaId, [de.id])).get(de.id) ?? []) {
        if (jaNaPrincipal.has(tagId)) continue;
        const etapa = etapasDe.get(tagId);
        if (etapa) {
          if (funisPara.has(etapa.funilId)) continue;
          await t.marcarEtapa(para.id, tagId, etapa.funilId, 'Juntar conversas', etapa.desde);
          funisPara.add(etapa.funilId);
          copiadas.push(tagId);
        } else if (await t.marcar(para.id, tagId, 'Juntar conversas', this.agora())) copiadas.push(tagId);
      }
    } catch (e) {
      this.log('Falha ao copiar as tags na junção', String(e));
    }
    return copiadas;
  }
}

/** Datas do registro (JSON no Postgres) voltam como Date. */
function reviver(k: string, v: unknown): unknown {
  if (v === null || v === undefined) return undefined;
  if (/^(ultimaMensagem|criadaEm)/.test(k) && typeof v === 'string') return new Date(v);
  return v;
}

/** "Marina (Instagram)", "Ana (71) 9…" para as linhas do sistema. */
function rotuloConversa(c: Conversa): string {
  const nome = nomeOuTelefone(c.nome, c.telefone);
  if (c.telefone.startsWith('ig:')) return `${nome} (Instagram)`;
  if (c.telefone.startsWith('fb:')) return `${nome} (Messenger)`;
  return nome;
}
