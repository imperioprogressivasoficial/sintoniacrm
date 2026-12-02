import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { Quem } from '../auth/acesso.js';
import { z } from 'zod';
import type { ResultadoBaixar } from '../app/midias.js';
import type { Sintonia } from '../app/sintonia.js';
import type { Repositorio } from '../store/repositorio.js';
import { LIMITE_ENVIO, nomeParaCabecalho, semPrefixoDataUrl, tamanhoBase64, tipoPeloMimetype } from '../midia.js';
import { ConversorFfmpeg, precisaConverter, type ConversorAudio } from './audio-compat.js';

/**
 * Rotas de mídia das conversas (fotos, áudios, vídeos, documentos):
 * - GET  /api/conversas/:id/midias/:mensagemId          arquivo (aceita Range, para áudio e vídeo no iPhone)
 *        ?formato=tocar: áudio OGG/WebM convertido para MP3 (o Safari do iPhone não toca OGG)
 * - POST /api/conversas/:id/midias/:mensagemId/baixar   tenta baixar de novo o que falhou
 * - POST /api/conversas/:id/midias/:mensagemId/baixar-agora   midia-sob-demanda: botão "Baixar" de foto/vídeo que não
 *        baixou sozinho (também expirada ou que falhou). Baixa na hora e responde quando terminar.
 * - POST /api/conversas/:id/enviar-midia                a atendente envia foto, vídeo, documento ou nota de voz
 * Ficam em /api: exigem login como todo o resto.
 */
export interface DependenciasMidias {
  sintonia: Sintonia;
  repo: Repositorio;
  /** Baixador: avisado quando a equipe pede para tentar de novo; `baixarAgora` = botão "Baixar" (midia-sob-demanda). */
  midias?: { avisar(): void; baixarAgora?(mensagemId: string): Promise<ResultadoBaixar> };
  agora?: () => Date;
  /** Permissões: só a conversa que a pessoa logada pode ver (outra dá 404). */
  conversaVisivel?: (req: FastifyRequest) => Promise<unknown>;
  /** Quem está agindo (vez de responder, dona da conversa). */
  quemDe?: (req: FastifyRequest) => Quem | undefined;
  /** Conversor de áudio para o formato que todo aparelho toca (padrão: ffmpeg). */
  conversor?: ConversorAudio;
}

/** Tipos mostrados dentro da página. O resto vai como download (um HTML ou SVG mandado pela cliente nunca roda aqui). */
const EXIBIVEIS = /^(image\/(jpeg|png|gif|webp|heic|heif)|audio\/[\w.+-]+|video\/[\w.+-]+|application\/pdf)$/;

/** Corpo do envio: o arquivo em base64 cabe no limite com folga (base64 cresce 1/3). */
const LIMITE_CORPO = Math.ceil((LIMITE_ENVIO * 4) / 3) + 64 * 1024;

const EnvioMidia = z.object({
  tipo: z.enum(['imagem', 'video', 'documento', 'audio']).optional(),
  base64: z.string().min(1),
  mimetype: z
    .string()
    .trim()
    .max(150)
    .regex(/^[\w.+-]+\/[\w.+-]+(\s*;.*)?$/, 'Tipo de arquivo inválido'),
  nomeArquivo: z.string().trim().min(1).max(200).optional(),
  legenda: z.string().max(3000).optional(),
  duracaoSeg: z.number().min(0).max(4 * 3600).optional(),
  atendente: z.string().min(1).max(120).optional(),
});

export function registrarRotasMidia(app: FastifyInstance, d: DependenciasMidias): void {
  const agora = d.agora ?? (() => new Date());
  const conversor = d.conversor ?? new ConversorFfmpeg({ log: (msg, extra) => app.log.warn({ extra }, msg) });

  async function midiaDaConversa(conversaId: string, mensagemId: string) {
    const m = z.string().uuid().safeParse(mensagemId).success ? await d.repo.midia(mensagemId) : undefined;
    // A mídia precisa ser desta conversa: o endereço não serve para ler arquivo de outra.
    return m && m.conversaId === conversaId ? m : undefined;
  }

  app.get('/api/conversas/:id/midias/:mensagemId', async (req, reply) => {
    const { id, mensagemId } = req.params as { id: string; mensagemId: string };
    await d.conversaVisivel?.(req);
    const m = await midiaDaConversa(id, mensagemId);
    if (!m) return reply.code(404).header('cache-control', 'no-store').send({ erro: 'Arquivo não encontrado' });
    if (!m.conteudo) {
      const erro =
        m.anexo.situacao === 'grande' ? 'Arquivo grande demais para guardar' : m.anexo.situacao === 'pendente' ? 'Ainda baixando'
          : m.anexo.situacao === 'sob_demanda' ? 'Ainda não baixado: toque em Baixar' : m.anexo.situacao === 'expirada' ? 'Não está mais disponível no WhatsApp' : 'Não foi possível baixar';
      return reply.code(m.anexo.situacao === 'pendente' ? 409 : 404).header('cache-control', 'no-store').send({ erro, situacao: m.anexo.situacao });
    }

    let tipo = (m.anexo.mimetype ?? 'application/octet-stream').toLowerCase();
    let conteudo = m.conteudo;
    const q = req.query as { baixar?: string; formato?: string };
    // conversa-ux: ?formato=tocar entrega o áudio OGG/WebM em MP3, que o Safari do iPhone toca.
    if (q.formato === 'tocar' && m.anexo.tipo === 'audio' && precisaConverter(tipo)) {
      const c = await conversor.converter(mensagemId, m.conteudo);
      if (!c) return reply.code(415).header('cache-control', 'no-store').send({ erro: 'Não foi possível preparar este áudio para tocar aqui. Baixe o arquivo.' });
      conteudo = c.conteudo;
      tipo = c.mimetype;
    }
    const base = tipo.split(';')[0]!.trim();
    const baixar = q.baixar === '1' || !EXIBIVEIS.test(base);
    const nome = m.anexo.nomeArquivo ?? `${m.anexo.tipo}-${mensagemId.slice(0, 8)}${extensao(base)}`;
    reply
      .header('cache-control', 'private, max-age=86400')
      .header('x-content-type-options', 'nosniff')
      .header('content-security-policy', "sandbox; default-src 'none'; img-src 'self'; media-src 'self'")
      .header('content-disposition', `${baixar ? 'attachment' : 'inline'}; ${nomeParaCabecalho(nome)}`)
      .header('accept-ranges', 'bytes')
      .type(EXIBIVEIS.test(base) ? tipo : 'application/octet-stream');

    // Pedaço do arquivo (o Safari só toca áudio e vídeo assim).
    const total = conteudo.length;
    const faixa = /^bytes=(\d*)-(\d*)$/.exec(String(req.headers.range ?? ''));
    if (faixa && (faixa[1] || faixa[2])) {
      let inicio = faixa[1] ? Number(faixa[1]) : Math.max(0, total - Number(faixa[2]));
      let fim = faixa[1] && faixa[2] ? Number(faixa[2]) : total - 1;
      fim = Math.min(fim, total - 1);
      if (inicio > fim || inicio >= total) {
        return reply.code(416).header('content-range', `bytes */${total}`).send();
      }
      inicio = Math.max(0, inicio);
      return reply
        .code(206)
        .header('content-range', `bytes ${inicio}-${fim}/${total}`)
        .send(conteudo.subarray(inicio, fim + 1));
    }
    return reply.send(conteudo);
  });

  app.post('/api/conversas/:id/midias/:mensagemId/baixar', async (req, reply) => {
    const { id, mensagemId } = req.params as { id: string; mensagemId: string };
    await d.conversaVisivel?.(req);
    const m = await midiaDaConversa(id, mensagemId);
    if (!m) return reply.code(404).send({ erro: 'Arquivo não encontrado' });
    if (m.anexo.situacao === 'pronta') return { ok: true, situacao: 'pronta' };
    if (!(await d.repo.rebaixarMidia(mensagemId, agora()))) {
      return reply.code(409).send({ erro: m.anexo.situacao === 'grande' ? 'Arquivo grande demais para guardar' : 'Já está baixando' });
    }
    d.midias?.avisar();
    return { ok: true, situacao: 'pendente' };
  });

  // midia-sob-demanda: o "Baixar" da foto/vídeo. Mesmo controle de acesso das outras rotas da conversa (outra dá 404).
  app.post('/api/conversas/:id/midias/:mensagemId/baixar-agora', async (req, reply) => {
    const { id, mensagemId } = req.params as { id: string; mensagemId: string };
    await d.conversaVisivel?.(req);
    const m = await midiaDaConversa(id, mensagemId);
    if (!m) return reply.code(404).send({ erro: 'Arquivo não encontrado' });
    if (m.anexo.situacao === 'pronta') return { ok: true, situacao: 'pronta' };
    if (!d.midias?.baixarAgora) return reply.code(501).send({ erro: 'Este servidor não baixa arquivos agora' });
    const r = await d.midias.baixarAgora(mensagemId);
    reply.header('cache-control', 'no-store');
    switch (r.situacao) {
      case 'pronta': return { ok: true, situacao: 'pronta' };
      case 'pendente': return reply.code(202).send({ ok: true, situacao: 'pendente' });
      case 'grande': return reply.code(413).send({ erro: 'Arquivo grande demais para guardar. Veja no celular da loja.', situacao: 'grande' });
      case 'expirada': return reply.code(410).send({ erro: r.erro, situacao: 'expirada' });
      case 'sob_demanda': return reply.code(502).send({ erro: r.erro, situacao: 'sob_demanda' });
      default: return reply.code(404).send({ erro: 'Arquivo não encontrado' });
    }
  });

  app.post('/api/conversas/:id/enviar-midia', { bodyLimit: LIMITE_CORPO }, async (req, reply) => {
    await d.conversaVisivel?.(req);
    const b = EnvioMidia.parse(req.body);
    const base64 = semPrefixoDataUrl(b.base64);
    const tamanho = tamanhoBase64(base64);
    if (tamanho === 0) return reply.code(400).send({ erro: 'Arquivo vazio' });
    if (tamanho > LIMITE_ENVIO) {
      return reply.code(413).send({ erro: `Arquivo grande demais: o limite é ${LIMITE_ENVIO / 1024 / 1024} MB.` });
    }
    const mimetype = b.mimetype.toLowerCase();
    const pelo = tipoPeloMimetype(mimetype);
    const tipo = b.tipo ?? (pelo === 'figurinha' ? 'imagem' : pelo);
    const confere = { imagem: 'image/', video: 'video/', audio: 'audio/' } as const;
    if (tipo !== 'documento' && !mimetype.startsWith(confere[tipo])) {
      return reply.code(400).send({ erro: 'O tipo do arquivo não confere' });
    }
    const atendente = req.usuario?.nome ?? b.atendente;
    if (!atendente) return reply.code(400).send({ erro: 'Informe quem está enviando' });
    const nomeArquivo = b.nomeArquivo ?? (tipo === 'documento' ? `arquivo${extensao(mimetype.split(';')[0]!)}` : undefined);
    const r = await d.sintonia.equipeEnviouMidia(
      (req.params as { id: string }).id,
      { tipo, conteudo: Buffer.from(base64, 'base64'), mimetype, nomeArquivo, legenda: b.legenda, duracaoSeg: b.duracaoSeg === undefined ? undefined : Math.round(b.duracaoSeg) },
      atendente,
      d.quemDe?.(req),
    );
    return { ok: true, mensagemId: r.mensagemId };
  });
}

const EXTENSOES: Record<string, string> = {
  'image/jpeg': '.jpg',
  'image/png': '.png',
  'image/gif': '.gif',
  'image/webp': '.webp',
  'audio/ogg': '.ogg',
  'audio/mpeg': '.mp3',
  'audio/mp4': '.m4a',
  'audio/webm': '.webm',
  'video/mp4': '.mp4',
  'video/webm': '.webm',
  'video/quicktime': '.mov',
  'application/pdf': '.pdf',
};
const extensao = (mimetype: string) => EXTENSOES[mimetype] ?? '';
