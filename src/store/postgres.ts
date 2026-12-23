import { randomUUID } from 'node:crypto';
import type pg from 'pg';
import type { Anexo, Conversa, Etapa, Mensagem, ModoAtendimento, SituacaoAnexo, TipoAnexo, UnidadeId } from '../domain.js';
import { comArquivadas, digitosBusca, type MarcaEquipe, ORDEM_ENTREGA, VALIDADE_DIGITANDO_MS, type Evento, type FiltroConversas, type MidiaPendente, type PedidoBuscaMensagens, type PedidoPagina, type Repositorio, type Tarefa, type TipoEvento } from './repositorio.js';
import { nomeEhReal, nomeParaTrocar } from '../contatos/nome.js';

/** Repositório de produção: tudo no Postgres, esquema "sintonia". Mesmo contrato do RepositorioMemoria. */

export interface LinhaConversa {
  id: string;
  empresa_id: string;
  unidade: string;
  canal_id: string;
  telefone: string;
  nome: string | null;
  modo: string;
  etapa: string;
  trinks_cliente_id: number | null;
  pausa_ia_ate: Date | null;
  ultima_mensagem_cliente: Date | null;
  ultima_mensagem_equipe: Date | null;
  ultima_mensagem_ia: Date | null;
  etiquetas: string[];
  resumo: string | null;
  responsavel_id: string | null;
  responsavel_nome: string | null;
  arquivada_em: Date | null;
  arquivada_motivo: string | null;
  canais: Array<{ canalId: string; endereco: string; ultimaCliente?: string; origem?: string }> | null;
  responder_por: { canalId: string; endereco: string } | null;
  juntada_em: string | null;
  sugestao_juntar: { conversaId: string; nome?: string; telefone: string; em: string; recusadaEm?: string } | null;
  /* contato-equipe */
  equipe_em: Date | null;
  equipe_por: string | null;
  equipe_por_nome: string | null;
  /** ia-so-aqui (opcional: consultas antigas não trazem). */
  ia_liberada?: { porId?: string | null; porNome?: string; em?: string } | null;
  criada_em: Date;
  atualizada_em: Date;
}

const ou = <T>(v: T | null): T | undefined => (v === null ? undefined : v);
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** conversa-unica: a sugestão de juntar gravada em JSON (datas em texto). */
function sugestaoDa(j: NonNullable<LinhaConversa['sugestao_juntar']>): NonNullable<Conversa['sugestaoJuntar']> {
  return { conversaId: j.conversaId, telefone: j.telefone, em: new Date(j.em), ...(j.nome ? { nome: j.nome } : {}), ...(j.recusadaEm ? { recusadaEm: new Date(j.recusadaEm) } : {}) };
}

/** ia-so-aqui: o que fica gravado (só no modo IA). */
export function iaLiberadaParaGuardar(c: Conversa): string | null {
  return c.modo === 'ia' && c.iaLiberada ? JSON.stringify({ porId: c.iaLiberada.porId, porNome: c.iaLiberada.porNome, em: c.iaLiberada.em.toISOString() }) : null;
}

export function paraConversa(l: LinhaConversa): Conversa {
  return {
    id: l.id,
    empresaId: l.empresa_id,
    unidade: l.unidade as UnidadeId,
    canalId: l.canal_id,
    telefone: l.telefone,
    nome: ou(l.nome),
    modo: l.modo as ModoAtendimento,
    etapa: l.etapa as Etapa,
    trinksClienteId: ou(l.trinks_cliente_id),
    pausaIaAte: ou(l.pausa_ia_ate),
    ultimaMensagemCliente: ou(l.ultima_mensagem_cliente),
    ultimaMensagemEquipe: ou(l.ultima_mensagem_equipe),
    ultimaMensagemIa: ou(l.ultima_mensagem_ia),
    etiquetas: l.etiquetas ?? [],
    resumo: ou(l.resumo),
    responsavelId: ou(l.responsavel_id),
    responsavelNome: ou(l.responsavel_nome),
    ...(l.arquivada_em ? { arquivadaEm: l.arquivada_em, arquivadaMotivo: l.arquivada_motivo ?? undefined } : {}),
    /* conversa-unica */
    ...(l.canais?.length ? { canais: l.canais.map((k) => ({ canalId: k.canalId, endereco: k.endereco, ...(k.ultimaCliente ? { ultimaCliente: new Date(k.ultimaCliente) } : {}), ...(k.origem ? { origem: k.origem } : {}) })) } : {}),
    ...(l.responder_por ? { responderPor: l.responder_por } : {}),
    ...(l.juntada_em ? { juntadaEm: l.juntada_em } : {}),
    ...(l.sugestao_juntar ? { sugestaoJuntar: sugestaoDa(l.sugestao_juntar) } : {}),
    /* contato-equipe */
    ...(l.equipe_em ? { equipeEm: l.equipe_em, ...(l.equipe_por ? { equipePor: l.equipe_por } : {}), ...(l.equipe_por_nome ? { equipePorNome: l.equipe_por_nome } : {}) } : {}),
    ...(l.ia_liberada?.em && l.modo === 'ia' ? { iaLiberada: { porId: l.ia_liberada.porId ?? null, porNome: String(l.ia_liberada.porNome ?? 'Equipe').slice(0, 120), em: new Date(l.ia_liberada.em) } } : {}) /* ia-so-aqui */,
    criadaEm: l.criada_em,
    atualizadaEm: l.atualizada_em,
  };
}

export const COLUNAS_CONVERSA = `id, empresa_id, unidade, canal_id, telefone, nome, modo, etapa, trinks_cliente_id, pausa_ia_ate,
  ultima_mensagem_cliente, ultima_mensagem_equipe, ultima_mensagem_ia, etiquetas, resumo, responsavel_id, responsavel_nome, arquivada_em, arquivada_motivo,
  canais, responder_por, juntada_em, sugestao_juntar, equipe_em, equipe_por, equipe_por_nome, ia_liberada, criada_em, atualizada_em`;

/** Mensagem com os dados da mídia (sem o arquivo). */
interface LinhaMensagem {
  id: string;
  conversa_id: string;
  autor: Mensagem['autor'];
  autor_nome: string | null;
  texto: string;
  id_externo: string | null;
  em: Date;
  md_tipo: TipoAnexo | null;
  md_mimetype: string | null;
  md_nome_arquivo: string | null;
  md_duracao_seg: number | null;
  md_legenda: string | null;
  md_tamanho: string | null;
  md_voz: boolean | null;
  md_situacao: SituacaoAnexo | null;
  md_largura: number | null;
  md_altura: number | null;
  entrega: Mensagem['entrega'] | null;
  canal_id: string | null;
}

const COLUNAS_MENSAGEM = `m.id, m.conversa_id, m.autor, m.autor_nome, m.texto, m.id_externo, m.em, m.entrega, m.canal_id,
  md.tipo as md_tipo, md.mimetype as md_mimetype, md.nome_arquivo as md_nome_arquivo, md.duracao_seg as md_duracao_seg,
  md.legenda as md_legenda, md.tamanho as md_tamanho, md.voz as md_voz, md.situacao as md_situacao,
  md.largura as md_largura, md.altura as md_altura`; /* velocidade: a miniatura não vem aqui (só em miniaturas()) */

function anexoDa(l: Omit<LinhaMensagem, 'id' | 'conversa_id' | 'autor' | 'autor_nome' | 'texto' | 'id_externo' | 'em' | 'entrega' | 'canal_id'>): Anexo | undefined {
  if (!l.md_tipo || !l.md_situacao) return undefined;
  const a: Anexo = { tipo: l.md_tipo, situacao: l.md_situacao };
  if (l.md_mimetype) a.mimetype = l.md_mimetype;
  if (l.md_nome_arquivo) a.nomeArquivo = l.md_nome_arquivo;
  if (l.md_duracao_seg !== null) a.duracaoSeg = l.md_duracao_seg;
  if (l.md_legenda) a.legenda = l.md_legenda;
  if (l.md_tamanho !== null) a.tamanho = Number(l.md_tamanho);
  if (l.md_voz) a.voz = true;
  if (l.md_largura && l.md_altura) { a.largura = l.md_largura; a.altura = l.md_altura; } /* velocidade */
  return a;
}

function paraMensagem(r: LinhaMensagem): Mensagem {
  const m: Mensagem = {
    id: r.id,
    conversaId: r.conversa_id,
    autor: r.autor,
    autorNome: ou(r.autor_nome),
    texto: r.texto,
    idExterno: ou(r.id_externo),
    em: r.em,
  };
  const anexo = anexoDa(r);
  if (anexo) m.anexo = anexo;
  if (r.entrega) m.entrega = r.entrega;
  if (r.canal_id) m.canalId = r.canal_id; /* conversa-unica */
  return m;
}

export class RepositorioPostgres implements Repositorio {
  constructor(readonly pool: pg.Pool) {}

  async buscarConversa(id: string) {
    const { rows } = await this.pool.query<LinhaConversa>(
      `select ${COLUNAS_CONVERSA} from sintonia.conversas where id = $1`,
      [id],
    );
    return rows[0] ? paraConversa(rows[0]) : undefined;
  }

  async buscarOuCriarConversa(d: {
    empresaId: string;
    unidade: UnidadeId;
    canalId: string;
    telefone: string;
    nome?: string;
    agora: Date;
  }) {
    // Insere se não existe; se existe, só completa o nome que faltava. Seguro com dois processos ao mesmo tempo.
    const { rows } = await this.pool.query<LinhaConversa & { nova: boolean }>(
      `insert into sintonia.conversas (id, empresa_id, unidade, canal_id, telefone, nome, criada_em, atualizada_em)
       values ($1, $2, $3, $4, $5, $6, $7, $7)
       on conflict (empresa_id, unidade, telefone)
         -- trocar-numero: mensagem nova tira a conversa do arquivo da empresa.
         -- conversa-unica: a conversa juntada em outra continua escondida (serve só de ponte para a principal).
         -- contato-equipe: a de alguém da equipe continua na aba Equipe.
         do update set nome = coalesce(sintonia.conversas.nome, excluded.nome),
                       arquivada_em = case when sintonia.conversas.juntada_em is null and sintonia.conversas.equipe_em is null then null else sintonia.conversas.arquivada_em end,
                       arquivada_motivo = case when sintonia.conversas.juntada_em is null and sintonia.conversas.equipe_em is null then null else sintonia.conversas.arquivada_motivo end
       returning ${COLUNAS_CONVERSA}, (xmax = 0) as nova`,
      [randomUUID(), d.empresaId, d.unidade, d.canalId, d.telefone, d.nome ?? null, d.agora],
    );
    const l = rows[0]!;
    const conversa = paraConversa(l);
    // contato-nome: a conversa estava só com o número (ou vazia, ou símbolos) e chegou um nome de verdade: usa o nome.
    // Nome de verdade (pode ter sido digitado pela equipe) nunca é trocado. Só grava se ninguém mexeu no meio.
    const novo = l.nova ? undefined : nomeParaTrocar(conversa.nome, d.nome);
    if (novo) {
      const r = await this.pool.query('update sintonia.conversas set nome = $2 where id = $1 and nome is not distinct from $3', [conversa.id, novo, l.nome]);
      if (r.rowCount) conversa.nome = novo;
    }
    return { conversa, nova: l.nova };
  }

  async arquivarConversas(empresaId: string, ids: string[], em: Date | null, motivo?: string) {
    const validos = ids.filter((x) => UUID.test(x));
    if (!validos.length) return 0;
    const r = await this.pool.query(
      `update sintonia.conversas set arquivada_em = $3, arquivada_motivo = case when $3::timestamptz is null then null else $4 end
        where empresa_id = $1 and id = any($2::uuid[]) and (arquivada_em is null) = ($3::timestamptz is not null) and juntada_em is null
          and equipe_em is null /* contato-equipe: só sai da Equipe por "Voltar para Conversas" */`,
      [empresaId, validos, em, motivo ?? 'numero_antigo'],
    );
    return r.rowCount ?? 0;
  }

  async marcarEquipe(empresaId: string, id: string, marca: MarcaEquipe | null) {
    if (!UUID.test(id)) return false;
    const r = marca
      ? await this.pool.query(
          `update sintonia.conversas set equipe_em = $3, equipe_por = $4, equipe_por_nome = $5, arquivada_em = $3, arquivada_motivo = 'equipe'
            where empresa_id = $1 and id = $2 and equipe_em is null and arquivada_em is null and juntada_em is null`,
          [empresaId, id, marca.em, marca.por ?? null, marca.porNome ?? null],
        )
      : await this.pool.query(
          `update sintonia.conversas set equipe_em = null, equipe_por = null, equipe_por_nome = null, arquivada_em = null, arquivada_motivo = null
            where empresa_id = $1 and id = $2 and equipe_em is not null and juntada_em is null`,
          [empresaId, id],
        );
    return (r.rowCount ?? 0) > 0;
  }

  async conversasSemNome(empresaId: string, limite: number) {
    // contato-nome: candidatas a receber o nome do WhatsApp (sem letra no nome). A conferência final é em nomeEhReal.
    const { rows } = await this.pool.query<{ id: string; telefone: string; nome: string | null }>(
      `select id, telefone, nome from sintonia.conversas
        where empresa_id = $1 and telefone ~ '^[0-9]+$' and (nome is null or nome !~ '[[:alpha:]]')
        order by atualizada_em desc limit $2`,
      [empresaId, limite],
    );
    return rows.filter((r) => !nomeEhReal(r.nome)).map((r) => ({ id: r.id, telefone: r.telefone, nome: r.nome ?? undefined }));
  }

  async salvarConversa(c: Conversa) {
    await this.pool.query(
      `update sintonia.conversas set
         nome = $2, modo = $3, etapa = $4, trinks_cliente_id = $5, pausa_ia_ate = $6,
         ultima_mensagem_cliente = $7, ultima_mensagem_equipe = $8, ultima_mensagem_ia = $9,
         etiquetas = $10, resumo = $11, atualizada_em = $12, canal_id = $13,
         responsavel_id = $14, responsavel_nome = $15,
         canais = $16, responder_por = $17, sugestao_juntar = $18, ia_liberada = $19
       where id = $1`,
      [
        c.id,
        c.nome ?? null,
        c.modo,
        c.etapa,
        c.trinksClienteId ?? null,
        c.pausaIaAte ?? null,
        c.ultimaMensagemCliente ?? null,
        c.ultimaMensagemEquipe ?? null,
        c.ultimaMensagemIa ?? null,
        c.etiquetas,
        c.resumo ?? null,
        c.atualizadaEm,
        c.canalId,
        c.responsavelId ?? null,
        c.responsavelNome ?? null,
        /* conversa-unica */
        c.canais?.length ? JSON.stringify(c.canais) : null,
        c.responderPor ? JSON.stringify(c.responderPor) : null,
        c.sugestaoJuntar ? JSON.stringify(c.sugestaoJuntar) : null,
        /* ia-so-aqui: a Serena "só nesta conversa" só existe no modo IA: qualquer troca de modo (equipe, copiloto, a IA
           passando para a equipe, bot, automação) encerra a liberação. */
        iaLiberadaParaGuardar(c),
      ],
    );
  }

  async mudarUnidadeConversa(id: string, unidade: UnidadeId) {
    // unidade-cliente: a unidade é parte da chave única (empresa, unidade, telefone): outra conversa da mesma cliente
    // nessa unidade = 'conflito' (nada muda).
    if (!UUID.test(id)) return 'nao_existe' as const;
    try {
      const r = await this.pool.query('update sintonia.conversas set unidade = $2 where id = $1', [id, unidade]);
      return r.rowCount ? ('ok' as const) : ('nao_existe' as const);
    } catch (e) {
      if ((e as { code?: string }).code === '23505') return 'conflito' as const;
      throw e;
    }
  }

  async conversasDoTelefone(empresaId: string, telefone: string) {
    // conversa-unica: o mesmo número em qualquer formato (índice conversas_telefone_chave, 631) ou o identificador social.
    const { rows } = await this.pool.query<LinhaConversa>(
      `select ${COLUNAS_CONVERSA} from sintonia.conversas
        where empresa_id = $1
          and (telefone = $2 or ($2 ~ '^[0-9]+$' and telefone_chave = sintonia.telefone_chave($2)))
        order by atualizada_em desc, id desc limit 20`,
      [empresaId, telefone],
    );
    return rows.map(paraConversa);
  }

  async listarConversas(f: FiltroConversas = {}) {
    // robustez: sem o antigo "limit 500". Filtros opcionais no banco (ids, telefone, empresa, escopo de quem vê).
    const ids = f.ids?.filter((x) => UUID.test(x));
    if (ids && !ids.length) return [];
    const e = f.escopo ?? {};
    const { rows } = await this.pool.query<LinhaConversa>(
      `select ${COLUNAS_CONVERSA} from sintonia.conversas
        where ($1::uuid[] is null or id = any($1))
          and ($2::text is null or telefone = $2)
          and ($3::text is null or empresa_id = $3)
          and ($4::text is null or empresa_id = $4)
          and ($5::text[] is null or unidade = any($5))
          and ($6::uuid is null or responsavel_id is null or responsavel_id = $6)
          and ($7::boolean or arquivada_em is null)
          and (not $8::boolean or equipe_em is not null) /* contato-equipe: só as da aba Equipe */
        order by atualizada_em desc, id desc`,
      [ids ?? null, f.telefone ?? null, f.empresaId ?? null, e.empresaId ?? null, e.unidades ?? null, e.donaOuSemDona ?? null, comArquivadas(f), f.equipe === true],
    );
    return rows.map(paraConversa);
  }

  async paginaConversas(p: PedidoPagina) {
    const e = p.escopo ?? {};
    const busca = p.busca?.trim();
    const padrao = busca ? `%${busca.replace(/[\\%_]/g, (x) => `\\${x}`)}%` : null;
    const digitos = busca ? digitosBusca(busca) : '';
    // Cursor por (atualizada_em, id): a rolagem continua certa mesmo com conversas mudando de lugar.
    // Busca: nome ou telefone (trigramas) ou texto de alguma mensagem (trigramas em mensagens.texto, migração 550).
    const { rows } = await this.pool.query<LinhaConversa>(
      `select ${COLUNAS_CONVERSA} from sintonia.conversas c
        where ($1::text is null or c.empresa_id = $1)
          and ($2::text[] is null or c.unidade = any($2))
          and ($10::text is null or c.unidade = $10)
          and ($3::uuid is null or c.responsavel_id is null or c.responsavel_id = $3)
          and ($4::timestamptz is null or (c.atualizada_em, c.id) < ($4, $5::uuid))
          and ($6::text is null
               or c.nome ilike $6
               or ($7 <> '' and c.telefone like '%' || $7 || '%')
               or c.id in (select m.conversa_id from sintonia.mensagens m where m.texto ilike $6))
          and ($8::uuid is null or exists (select 1 from sintonia.conversa_tags ct where ct.conversa_id = c.id and ct.tag_id = $8))
          and (c.arquivada_em is not null) = $11::boolean
          and c.juntada_em is null
          and c.equipe_em is null /* contato-equipe: fica só na aba Equipe */
        order by c.atualizada_em desc, c.id desc
        limit $9`,
      // banco-seguranca: com uma unidade só, o "= $10" deixa o Postgres 16 usar o índice conversas_unidade_recentes (631).
      [e.empresaId ?? null, e.unidades ?? null, e.donaOuSemDona ?? null, p.antes?.em ?? null, p.antes?.id ?? null, padrao, digitos, p.tagId ?? null, p.limite + 1, e.unidades?.length === 1 ? e.unidades[0] : null, p.arquivadas === true],
    );
    const pagina = rows.slice(0, p.limite).map(paraConversa);
    const ultima = pagina.at(-1);
    return {
      conversas: pagina,
      ultimas: await this.ultimasMensagens(pagina.map((c) => c.id)),
      proximo: rows.length > p.limite && ultima ? { em: ultima.atualizadaEm, id: ultima.id } : null,
    };
  }

  /** serena-super: busca no texto das mensagens (trigramas em mensagens.texto, migração 550), com o escopo de quem vê. */
  async buscarMensagens(p: PedidoBuscaMensagens) {
    const termo = p.texto.trim();
    if (termo.length < 2) return [];
    const e = p.escopo ?? {};
    const padrao = `%${termo.replace(/[\\%_]/g, (x) => `\\${x}`)}%`;
    const autores = p.autores?.length ? p.autores : ['cliente', 'equipe', 'ia'];
    const ids = p.conversaIds?.filter((id) => /^[0-9a-f-]{36}$/i.test(id));
    if (p.conversaIds && !ids?.length) return [];
    const { rows } = await this.pool.query<LinhaMensagem>(
      `select ${COLUNAS_MENSAGEM}
         from sintonia.mensagens m
         join sintonia.conversas c on c.id = m.conversa_id
         left join sintonia.midias md on md.mensagem_id = m.id
        where m.texto ilike $1
          and m.autor = any($2::text[])
          and ($3::text is null or c.empresa_id = $3)
          and ($4::text[] is null or c.unidade = any($4))
          and ($5::uuid is null or c.responsavel_id is null or c.responsavel_id = $5)
          and ($6::timestamptz is null or m.em >= $6)
          and ($7::timestamptz is null or m.em < $7)
          and ($8::text is null or c.unidade = $8)
          and ($9::uuid[] is null or m.conversa_id = any($9))
          and c.arquivada_em is null
        order by m.em desc, m.id desc
        limit $10`,
      [padrao, autores, e.empresaId ?? null, e.unidades ?? null, e.donaOuSemDona ?? null, p.desde ?? null, p.ate ?? null, p.unidade ?? null, ids ?? null, p.limite],
    );
    return rows.map(paraMensagem);
  }

  async adicionarMensagem(m: Omit<Mensagem, 'id'> & { id?: string; refMidia?: string; proximaMidia?: Date; origemConversa?: string }) {
    const valores = [m.id ?? randomUUID(), m.conversaId, m.autor, m.autorNome ?? null, m.texto, m.idExterno || null, m.em, m.canalId ?? null, m.origemConversa ?? null];
    // conversa-unica: sem canal informado, vale o canal da conversa agora (por onde a resposta saiu).
    const inserir = `insert into sintonia.mensagens (id, conversa_id, autor, autor_nome, texto, id_externo, em, canal_id, origem_conversa)
       values ($1, $2, $3, $4, $5, $6, $7, coalesce($8::text, (select canal_id from sintonia.conversas where id = $2)), $9::uuid)
       on conflict (id_externo) do nothing`;
    if (!m.anexo) {
      const r = await this.pool.query(inserir, valores);
      return (r.rowCount ?? 0) > 0;
    }
    // Mensagem e dados da mídia num comando só: ou entram os dois, ou nenhum (mensagem repetida).
    const a = m.anexo;
    const r = await this.pool.query(
      `with nova as (${inserir} returning id)
       insert into sintonia.midias (mensagem_id, tipo, mimetype, nome_arquivo, duracao_seg, legenda, tamanho, voz, situacao, ref_canal, proxima_tentativa, miniatura, largura, altura)
       select id, $10, $11, $12, $13, $14, $15, $16, $17, $18, coalesce($19::timestamptz, '-infinity'), $20, $21, $22 from nova`,
      [...valores, a.tipo, a.mimetype ?? null, a.nomeArquivo ?? null, a.duracaoSeg ?? null, a.legenda ?? null, a.tamanho ?? null, a.voz ?? false, a.situacao, m.refMidia ?? null, m.proximaMidia ?? null,
        a.miniatura ?? null, a.largura ?? null, a.altura ?? null],
    );
    return (r.rowCount ?? 0) > 0;
  }

  async completarMidia(conversaId: string, idExterno: string, a: Anexo, o: { ref?: string; proxima?: Date } = {}) {
    // Só a mensagem desta conversa, e só se ainda não tem mídia (o "on conflict" segura dois resgates ao mesmo tempo).
    const { rows } = await this.pool.query<{ mensagem_id: string }>(
      `insert into sintonia.midias (mensagem_id, tipo, mimetype, nome_arquivo, duracao_seg, legenda, tamanho, voz, situacao, ref_canal, proxima_tentativa, miniatura, largura, altura)
       select m.id, $3, $4, $5, $6, $7, $8, $9, $10, $11, coalesce($12::timestamptz, '-infinity'), $13, $14, $15
         from sintonia.mensagens m where m.id_externo = $2 and m.conversa_id = $1
       on conflict (mensagem_id) do update
         -- Já existia e falhou (ex.: antes não havia a mensagem completa): com a referência nova, tenta de novo do zero.
         -- midia-sob-demanda: foto/vídeo que fica para o clique continua esperando o clique (só ganha a referência nova).
         set ref_canal = excluded.ref_canal, situacao = case when excluded.situacao = 'sob_demanda' then 'sob_demanda' else 'pendente' end,
             tentativas = 0, erro = null, proxima_tentativa = excluded.proxima_tentativa,
             miniatura = coalesce(sintonia.midias.miniatura, excluded.miniatura), largura = coalesce(sintonia.midias.largura, excluded.largura),
             altura = coalesce(sintonia.midias.altura, excluded.altura)
         where sintonia.midias.situacao in ('falhou', 'pendente', 'sob_demanda', 'expirada') and excluded.ref_canal is not null
           and sintonia.midias.ref_canal is distinct from excluded.ref_canal
       returning mensagem_id`,
      [conversaId, idExterno, a.tipo, a.mimetype ?? null, a.nomeArquivo ?? null, a.duracaoSeg ?? null, a.legenda ?? null, a.tamanho ?? null, a.voz ?? false, a.situacao, o.ref ?? null, o.proxima ?? null,
        a.miniatura ?? null, a.largura ?? null, a.altura ?? null],
    );
    return rows[0]?.mensagem_id;
  }

  async registrarEntrega(idExterno: string, status: NonNullable<Mensagem['entrega']>, em: Date) {
    const ordem = (col: string) => `case ${col} ${Object.entries(ORDEM_ENTREGA).map(([k, n]) => `when '${k}' then ${n}`).join(' ')} else 0 end`;
    // "Ouvida" só vale para áudio; em texto, foto etc. conta como lida. Só avança: nunca volta atrás.
    const r = await this.pool.query(
      `update sintonia.mensagens m set entrega = v.status, entrega_em = $3
         from (select x.id, case when $2::text = 'ouvida' and not exists (select 1 from sintonia.midias md where md.mensagem_id = x.id and md.tipo = 'audio')
                                 then 'lida' else $2::text end as status
                 from sintonia.mensagens x where x.id_externo = $1) v
        where m.id = v.id and ${ordem('m.entrega')} < ${ordem('v.status')}`,
      [idExterno, status, em],
    );
    return (r.rowCount ?? 0) > 0;
  }

  async midia(mensagemId: string) {
    const { rows } = await this.pool.query<LinhaMensagem & { conteudo: Buffer | null }>(
      `select ${COLUNAS_MENSAGEM}, md.conteudo
         from sintonia.midias md join sintonia.mensagens m on m.id = md.mensagem_id
        where md.mensagem_id = $1`,
      [mensagemId],
    );
    const r = rows[0];
    if (!r) return undefined;
    return { conversaId: r.conversa_id, anexo: anexoDa(r)!, conteudo: r.conteudo };
  }

  async guardarMidia(mensagemId: string, r: { conteudo: Buffer; mimetype?: string; nomeArquivo?: string }) {
    await this.pool.query(
      `update sintonia.midias set conteudo = $2, tamanho = $3, situacao = 'pronta', erro = null,
         mimetype = coalesce(mimetype, $4), nome_arquivo = coalesce(nome_arquivo, $5)
       where mensagem_id = $1`,
      [mensagemId, r.conteudo, r.conteudo.length, r.mimetype ?? null, r.nomeArquivo ?? null],
    );
  }

  async midiaGrande(mensagemId: string, tamanho?: number) {
    await this.pool.query(
      `update sintonia.midias set situacao = 'grande', conteudo = null, tamanho = coalesce($2, tamanho) where mensagem_id = $1`,
      [mensagemId, tamanho ?? null],
    );
  }

  async falhaMidia(mensagemId: string, erro: string, proxima?: Date) {
    await this.pool.query(
      `update sintonia.midias set erro = $2,
         proxima_tentativa = coalesce($3, proxima_tentativa),
         situacao = case when $3::timestamptz is null then 'falhou' else situacao end
       where mensagem_id = $1 and situacao = 'pendente'`,
      [mensagemId, erro.slice(0, 1000), proxima ?? null],
    );
  }

  async reivindicarMidias(agora: Date, limite = 10, reservaMs = 5 * 60_000) {
    // "skip locked": dois processos nunca baixam a mesma mídia; a reserva vence se o processo cair.
    const { rows } = await this.pool.query<{ mensagem_id: string; conversa_id: string; canal_id: string; id_externo: string; tentativas: number; ref_canal: string | null }>(
      `with prontas as (
         select md.mensagem_id from sintonia.midias md
          where md.situacao = 'pendente' and md.proxima_tentativa <= $1
          order by md.proxima_tentativa
          limit $2
          for update skip locked
       )
       update sintonia.midias md
          set tentativas = md.tentativas + 1,
              proxima_tentativa = $1::timestamptz + make_interval(secs => $3::double precision / 1000)
         from prontas, sintonia.mensagens m, sintonia.conversas c
        where md.mensagem_id = prontas.mensagem_id and m.id = md.mensagem_id and c.id = m.conversa_id
          and m.id_externo is not null
       returning md.mensagem_id, m.conversa_id, c.canal_id, m.id_externo, md.tentativas, md.ref_canal`,
      [agora, limite, reservaMs],
    );
    return rows.map(
      (r): MidiaPendente => ({
        mensagemId: r.mensagem_id,
        conversaId: r.conversa_id,
        canalId: r.canal_id,
        idExterno: r.id_externo,
        tentativas: r.tentativas,
        ...(r.ref_canal ? { ref: r.ref_canal } : {}),
      }),
    );
  }

  async reservarMidia(mensagemId: string, agora: Date, reservaMs = 5 * 60_000) {
    // midia-sob-demanda: um "update" só, condicionado à situação: dois cliques (ou dois processos) nunca baixam a mesma.
    const { rows } = await this.pool.query<{ mensagem_id: string; conversa_id: string; canal_id: string; id_externo: string; tentativas: number; ref_canal: string | null }>(
      `update sintonia.midias md
          set situacao = 'pendente', tentativas = 1, erro = null,
              proxima_tentativa = $2::timestamptz + make_interval(secs => $3::double precision / 1000)
         from sintonia.mensagens m, sintonia.conversas c
        where md.mensagem_id = $1 and m.id = md.mensagem_id and c.id = m.conversa_id
          and md.situacao in ('sob_demanda', 'expirada', 'falhou') and m.id_externo is not null
       returning md.mensagem_id, m.conversa_id, coalesce(m.canal_id, c.canal_id) as canal_id, m.id_externo, md.tentativas, md.ref_canal`,
      [mensagemId, agora, reservaMs],
    );
    const r = rows[0];
    if (!r) return undefined;
    return { mensagemId: r.mensagem_id, conversaId: r.conversa_id, canalId: r.canal_id, idExterno: r.id_externo, tentativas: r.tentativas, ...(r.ref_canal ? { ref: r.ref_canal } : {}) };
  }

  async midiaNaoBaixada(mensagemId: string, situacao: 'sob_demanda' | 'expirada', erro: string) {
    await this.pool.query(`update sintonia.midias set situacao = $2, erro = $3 where mensagem_id = $1 and situacao = 'pendente'`, [mensagemId, situacao, erro.slice(0, 1000)]);
  }

  async rebaixarMidia(mensagemId: string, agora: Date) {
    const r = await this.pool.query(
      `update sintonia.midias set situacao = 'pendente', tentativas = 0, proxima_tentativa = $2, erro = null
        where mensagem_id = $1 and situacao = 'falhou'`,
      [mensagemId, agora],
    );
    return (r.rowCount ?? 0) > 0;
  }

  async foto(telefone: string) {
    const { rows } = await this.pool.query<{ conteudo: Buffer | null; tipo: string | null; atualizada_em: Date }>(
      'select conteudo, tipo, atualizada_em from sintonia.fotos where telefone = $1',
      [telefone],
    );
    const r = rows[0];
    return r ? { conteudo: r.conteudo, tipo: r.tipo, atualizadaEm: r.atualizada_em } : undefined;
  }

  async salvarFoto(telefone: string, foto: { conteudo: Buffer; tipo: string } | null, em: Date) {
    await this.pool.query(
      `insert into sintonia.fotos (telefone, conteudo, tipo, atualizada_em) values ($1, $2, $3, $4)
       on conflict (telefone) do update set conteudo = excluded.conteudo, tipo = excluded.tipo, atualizada_em = excluded.atualizada_em`,
      [telefone, foto?.conteudo ?? null, foto?.tipo ?? null, em],
    );
  }

  async ultimasMensagens(ids?: string[]) {
    if (ids) {
      ids = ids.filter((x) => UUID.test(x));
      // robustez: só das conversas pedidas, uma busca no índice (conversa_id, em desc, id desc) por conversa,
      // em vez de ler e ordenar o histórico inteiro (204 mil mensagens: 250-280 ms e 28 MB em disco a cada chamada).
      if (!ids.length) return new Map<string, Mensagem>();
      const { rows } = await this.pool.query<LinhaMensagem>(
        `select ${COLUNAS_MENSAGEM}
           from unnest($1::uuid[]) as q(id)
           cross join lateral (
             select * from sintonia.mensagens x where x.conversa_id = q.id order by x.em desc, x.id desc limit 1
           ) m
           left join sintonia.midias md on md.mensagem_id = m.id`,
        [ids],
      );
      return this.semApagadas(new Map(rows.map((r) => [r.conversa_id, paraMensagem(r)])));
    }
    const { rows } = await this.pool.query<LinhaMensagem>(
      `select distinct on (m.conversa_id) ${COLUNAS_MENSAGEM}
         from sintonia.mensagens m left join sintonia.midias md on md.mensagem_id = m.id
        order by m.conversa_id, m.em desc, m.id desc`,
    );
    return this.semApagadas(new Map(rows.map((r) => [r.conversa_id, paraMensagem(r)])));
  }

  /** vistoria: a prévia da lista (e do funil) não mostra o texto de uma mensagem apagada (menu-mensagem, migração 730). */
  private async semApagadas(ultimas: Map<string, Mensagem>) {
    const ids = [...ultimas.values()].map((m) => m.id).filter((x) => UUID.test(x));
    if (!ids.length) return ultimas;
    const { rows } = await this.pool
      .query<{ mensagem_id: string; apagada: string }>(
        `select mensagem_id, apagada from sintonia.mensagem_extras where mensagem_id = any($1::uuid[]) and apagada is not null`,
        [ids],
      )
      .catch(() => ({ rows: [] as Array<{ mensagem_id: string; apagada: string }> }));
    if (!rows.length) return ultimas;
    const apagadas = new Map(rows.map((r) => [r.mensagem_id, r.apagada]));
    for (const [conversa, m] of ultimas) {
      const a = apagadas.get(m.id);
      if (!a) continue;
      const { anexo: _anexo, ...resto } = m;
      ultimas.set(conversa, { ...resto, texto: a === 'cliente' ? 'A cliente apagou esta mensagem' : 'Mensagem apagada' });
    }
    return ultimas;
  }

  /** velocidade: miniaturas do WhatsApp das mensagens pedidas (só as que têm), para o detalhe da conversa. */
  async miniaturas(mensagemIds: string[]) {
    const ids = mensagemIds.filter((x) => UUID.test(x)).slice(0, 500);
    if (!ids.length) return new Map<string, string>();
    const { rows } = await this.pool.query<{ mensagem_id: string; miniatura: string }>(
      `select mensagem_id, miniatura from sintonia.midias where mensagem_id = any($1::uuid[]) and miniatura is not null`,
      [ids],
    );
    return new Map(rows.map((r) => [r.mensagem_id, r.miniatura]));
  }

  async mensagens(conversaId: string, limite = 40) {
    const { rows } = await this.pool.query<LinhaMensagem>(
      `select * from (
         select ${COLUNAS_MENSAGEM}
           from sintonia.mensagens m left join sintonia.midias md on md.mensagem_id = m.id
          where m.conversa_id = $1
          order by m.em desc, m.id desc limit $2
       ) ultimas order by em asc`,
      [conversaId, limite],
    );
    return rows.map(paraMensagem);
  }

  /* origem-auto */
  async primeirasDaCliente(conversaId: string, limite: number) {
    const { rows } = await this.pool.query<{ texto: string; em: Date }>(
      `select texto, em from sintonia.mensagens where conversa_id = $1 and autor = 'cliente' order by em asc, id asc limit $2`,
      [conversaId, limite],
    );
    return rows.map((r) => ({ texto: r.texto ?? '', autor: 'cliente', em: r.em }));
  }

  /* menu-mensagem */
  async mensagemPorId(id: string) {
    if (!/^[0-9a-f-]{36}$/i.test(id)) return undefined;
    const { rows } = await this.pool.query<LinhaMensagem>(
      `select ${COLUNAS_MENSAGEM} from sintonia.mensagens m left join sintonia.midias md on md.mensagem_id = m.id where m.id = $1`,
      [id],
    );
    return rows[0] ? paraMensagem(rows[0]) : undefined;
  }
  async mensagemPorIdExterno(idExterno: string) {
    if (!idExterno) return undefined;
    const { rows } = await this.pool.query<LinhaMensagem>(
      `select ${COLUNAS_MENSAGEM} from sintonia.mensagens m left join sintonia.midias md on md.mensagem_id = m.id where m.id_externo = $1`,
      [idExterno],
    );
    return rows[0] ? paraMensagem(rows[0]) : undefined;
  }
  async trocarTexto(id: string, texto: string) {
    const r = await this.pool.query('update sintonia.mensagens set texto = $2 where id = $1', [id, texto]);
    return (r.rowCount ?? 0) > 0;
  }

  async buscarNaConversa(conversaId: string, termo: string, limite = 50) {
    const padrao = '%' + termo.replace(/[\\%_]/g, (c) => '\\' + c) + '%';
    const { rows } = await this.pool.query<LinhaMensagem>(
      `select ${COLUNAS_MENSAGEM}
         from sintonia.mensagens m left join sintonia.midias md on md.mensagem_id = m.id
        where m.conversa_id = $1 and m.texto ilike $2
        order by m.em desc, m.id desc limit $3`,
      [conversaId, padrao, limite],
    );
    return rows.map(paraMensagem);
  }

  async registrarEnviadoPorNos(idExterno: string) {
    if (!idExterno) return;
    await this.pool.query('insert into sintonia.enviados (id_externo) values ($1) on conflict do nothing', [idExterno]);
  }

  async foiEnviadoPorNos(idExterno: string) {
    if (!idExterno) return false;
    const { rowCount } = await this.pool.query('select 1 from sintonia.enviados where id_externo = $1', [idExterno]);
    return (rowCount ?? 0) > 0;
  }

  async programar(t: Omit<Tarefa, 'id' | 'feita'>) {
    await this.pool.query('insert into sintonia.tarefas (id, conversa_id, tipo, quando) values ($1, $2, $3, $4)', [
      randomUUID(),
      t.conversaId,
      t.tipo,
      t.quando,
    ]);
  }

  async cancelarTarefas(conversaId: string, tipos?: Tarefa['tipo'][]) {
    if (tipos) {
      await this.pool.query(
        'update sintonia.tarefas set feita = true where conversa_id = $1 and not feita and tipo = any($2)',
        [conversaId, tipos],
      );
    } else {
      await this.pool.query('update sintonia.tarefas set feita = true where conversa_id = $1 and not feita', [conversaId]);
    }
  }

  async reivindicarTarefas(agora: Date, limite = 100) {
    // "skip locked": dois trabalhadores nunca pegam a mesma tarefa.
    const { rows } = await this.pool.query<{ id: string; conversa_id: string; tipo: Tarefa['tipo']; quando: Date }>(
      `update sintonia.tarefas set feita = true
        where id in (
          select id from sintonia.tarefas
           where not feita and quando <= $1
           order by quando
           limit $2
           for update skip locked)
       returning id, conversa_id, tipo, quando`,
      [agora, limite],
    );
    return rows
      .map((r) => ({ id: r.id, conversaId: r.conversa_id, tipo: r.tipo, quando: r.quando, feita: true }))
      .sort((a, b) => a.quando.getTime() - b.quando.getTime());
  }

  async registrarEvento(e: Evento) {
    await this.pool.query(
      'insert into sintonia.eventos (conversa_id, unidade, tipo, dados, em) values ($1, $2, $3, $4, $5)',
      [e.conversaId ?? null, e.unidade ?? null, e.tipo, e.dados ? JSON.stringify(e.dados) : null, e.em],
    );
  }

  async eventosEntre(inicio: Date, fim: Date) {
    const { rows } = await this.pool.query<{
      tipo: TipoEvento;
      conversa_id: string | null;
      unidade: UnidadeId | null;
      em: Date;
      dados: Record<string, unknown> | null;
    }>(
      'select tipo, conversa_id, unidade, em, dados from sintonia.eventos where em >= $1 and em < $2 order by em, id',
      [inicio, fim],
    );
    return rows.map((r) => ({
      tipo: r.tipo,
      conversaId: ou(r.conversa_id),
      unidade: ou(r.unidade),
      em: r.em,
      dados: ou(r.dados),
    }));
  }

  async guardarSugestao(conversaId: string, texto: string) {
    await this.pool.query('update sintonia.conversas set sugestao = $2 where id = $1', [conversaId, texto]);
  }

  async sugestao(conversaId: string) {
    const { rows } = await this.pool.query<{ sugestao: string | null }>(
      'select sugestao from sintonia.conversas where id = $1',
      [conversaId],
    );
    return ou(rows[0]?.sugestao ?? null);
  }

  /** Tarefas ainda por fazer de uma conversa (painel e testes). */
  async tarefasPendentes(conversaId: string) {
    const { rows } = await this.pool.query<{ id: string; conversa_id: string; tipo: Tarefa['tipo']; quando: Date }>(
      'select id, conversa_id, tipo, quando from sintonia.tarefas where conversa_id = $1 and not feita order by quando',
      [conversaId],
    );
    return rows.map((r) => ({ id: r.id, conversaId: r.conversa_id, tipo: r.tipo, quando: r.quando, feita: false }));
  }

  async registrarDigitando(conversaId: string, quem: { usuarioId: string; nome: string }, em: Date) {
    // A sequência continua se o último sinal foi há pouco; senão recomeça agora.
    await this.pool.query(
      `insert into sintonia.digitando (conversa_id, usuario_id, nome, desde, em) values ($1, $2, $3, $4, $4)
       on conflict (conversa_id, usuario_id) do update set
         nome = excluded.nome,
         desde = case when sintonia.digitando.em >= excluded.em - make_interval(secs => $5) then sintonia.digitando.desde else excluded.em end,
         em = excluded.em`,
      [conversaId, quem.usuarioId, quem.nome, em, VALIDADE_DIGITANDO_MS / 1000],
    );
  }

  async digitando(conversaId: string, desde: Date) {
    const { rows } = await this.pool.query<{ usuario_id: string; nome: string; desde: Date; em: Date }>(
      'select usuario_id, nome, desde, em from sintonia.digitando where conversa_id = $1 and em >= $2 order by desde, usuario_id',
      [conversaId, desde],
    );
    return rows.map((r) => ({ usuarioId: r.usuario_id, nome: r.nome, desde: r.desde, em: r.em }));
  }

  async pararDigitando(conversaId: string, usuarioId: string) {
    await this.pool.query('delete from sintonia.digitando where conversa_id = $1 and usuario_id = $2', [conversaId, usuarioId]);
  }
}
