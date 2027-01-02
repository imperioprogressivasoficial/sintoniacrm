import { request as pedirHttp, type IncomingMessage, type OutgoingHttpHeaders } from 'node:http';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';

/**
 * Porta da empresa de demonstração (revisão da App Store e da Play Store).
 *
 * O aplicativo só conhece um endereço, e quem revisa não pode ver cliente de verdade. Por isso a demonstração é outra
 * Sintonia, com banco próprio (serviço "demo" da receita: scripts/gerar-deploy.mjs com DEMO_LOJAS=1), e este arquivo
 * só leva o pedido até ela:
 *  - entrou com um e-mail da lista SINTONIA_DEMO_EMAILS: a senha é conferida LÁ e o navegador ganha um cookie de rumo;
 *  - com esse cookie, tudo (telas e API) vai para a demonstração. Webhooks, /api/v1 e /.well-known nunca vão;
 *  - entrou com qualquer outro e-mail, ou saiu: o cookie some e volta tudo ao normal.
 * Sem SINTONIA_DEMO_URL nada disto é ligado. Nenhum dado passa de um banco para o outro.
 */
export const COOKIE_DEMO = 'sintonia_demo';
/** Primeiro acesso da conta de teste: põe o rumo e abre "criar senha" na demonstração. */
export const ROTA_DEMO = '/demonstracao';
const NUNCA = [/^\/webhooks?\//, /^\/api\/v1(\/|$)/, /^\/\.well-known\//, /^\/saude$/];
const SO_DA_CONEXAO = new Set(['connection', 'keep-alive', 'transfer-encoding', 'upgrade', 'te', 'trailer', 'proxy-authorization', 'proxy-authenticate']);

export interface OpcoesPortaDemo {
  /** Endereço interno da demonstração (rede do Docker), ex.: http://demo:3333 */
  url: string;
  /** E-mails que entram na demonstração. */
  emails: string[];
  cookieSeguro?: boolean;
  tempoMs?: number;
  log?: (msg: string, extra?: unknown) => void;
}

/** Lê do ambiente; sem endereço ou sem e-mail, a porta fica desligada. */
export function lerPortaDemo(env: NodeJS.ProcessEnv = process.env): Pick<OpcoesPortaDemo, 'url' | 'emails'> | undefined {
  const url = (env.SINTONIA_DEMO_URL ?? '').trim().replace(/\/+$/, '');
  const emails = (env.SINTONIA_DEMO_EMAILS ?? '').split(',').map((e) => e.trim().toLowerCase()).filter(Boolean);
  return /^http:\/\/[a-z0-9.-]+(:\d+)?$/i.test(url) && emails.length ? { url, emails } : undefined;
}

const temRumo = (cabecalho: string | undefined) => (cabecalho ?? '').split(';').some((p) => p.trim() === `${COOKIE_DEMO}=1`);

export function registrarPortaDemo(app: FastifyInstance, o: OpcoesPortaDemo): void {
  const base = new URL(o.url);
  const lista = new Set(o.emails.map((e) => e.toLowerCase()));
  const cookie = (ligado: boolean) => `${COOKIE_DEMO}=${ligado ? '1' : ''}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${ligado ? 12 * 3600 : 0}${o.cookieSeguro ? '; Secure' : ''}`;

  const cabecalhos = (req: FastifyRequest): OutgoingHttpHeaders => {
    const h: OutgoingHttpHeaders = {};
    for (const [k, v] of Object.entries(req.raw.headers)) if (v !== undefined && !SO_DA_CONEXAO.has(k)) h[k] = v;
    // Quem chega à demonstração é este servidor: o endereço do visitante vai no cabeçalho (os limites de senha usam).
    h['x-forwarded-for'] = req.ip;
    return h;
  };
  const chamar = (req: FastifyRequest, h: OutgoingHttpHeaders, corpo?: string) =>
    new Promise<IncomingMessage>((ok, falhou) => {
      const p = pedirHttp({ hostname: base.hostname, port: base.port || 80, method: req.method, path: req.raw.url, headers: h, timeout: o.tempoMs ?? 120_000 }, ok);
      p.on('timeout', () => p.destroy(new Error('a demonstração demorou demais')));
      p.on('error', falhou);
      if (corpo !== undefined) p.end(corpo);
      else req.raw.pipe(p);
    });
  /** Escreve a resposta da demonstração como veio (inclusive a que chega aos poucos). `extra`: cookies nossos. */
  const devolver = (reply: FastifyReply, r: IncomingMessage, extra: string[] = []) => {
    const h: OutgoingHttpHeaders = {};
    for (const [k, v] of Object.entries(r.headers)) if (v !== undefined && !SO_DA_CONEXAO.has(k)) h[k] = v;
    if (extra.length) h['set-cookie'] = [...(r.headers['set-cookie'] ?? []), ...extra];
    reply.hijack();
    reply.raw.writeHead(r.statusCode ?? 502, h);
    r.on('error', () => reply.raw.destroy());
    reply.raw.on('close', () => r.destroy());
    r.pipe(reply.raw);
  };
  /** Demonstração fora do ar: tira o rumo, para ninguém ficar preso nela. */
  const foraDoAr = (req: FastifyRequest, reply: FastifyReply, e: unknown) => {
    o.log?.('Demonstração das lojas fora do ar', String(e));
    reply.header('set-cookie', cookie(false));
    if (!req.url.startsWith('/api/') && req.method === 'GET') return reply.redirect('/entrar');
    return reply.code(503).send({ erro: 'A demonstração está fora do ar agora. Tente de novo em alguns minutos.' });
  };

  app.addHook('onRequest', async (req, reply) => {
    const caminho = req.url.split('?')[0] ?? '';
    if (caminho === ROTA_DEMO && req.method === 'GET') return reply.header('set-cookie', cookie(true)).redirect('/primeiro-acesso');
    if (!temRumo(req.headers.cookie) || NUNCA.some((r) => r.test(caminho))) return;
    if (caminho === '/api/auth/entrar') return; // quem decide é o e-mail digitado (preHandler, abaixo)
    try {
      devolver(reply, await chamar(req, cabecalhos(req)), caminho === '/api/auth/sair' ? [cookie(false)] : []);
      return reply;
    } catch (e) {
      return foraDoAr(req, reply, e);
    }
  });

  app.addHook('preHandler', async (req, reply) => {
    if (req.method !== 'POST' || req.url.split('?')[0] !== '/api/auth/entrar') return;
    const email = String((req.body as { email?: unknown } | null | undefined)?.email ?? '').trim().toLowerCase();
    if (!lista.has(email)) {
      if (temRumo(req.headers.cookie)) reply.header('set-cookie', cookie(false));
      return;
    }
    const corpo = JSON.stringify(req.body);
    const h = { ...cabecalhos(req), 'content-type': 'application/json', 'content-length': String(Buffer.byteLength(corpo)) };
    try {
      const r = await chamar(req, h, corpo);
      devolver(reply, r, r.statusCode === 200 ? [cookie(true)] : []);
      return reply;
    } catch (e) {
      return foraDoAr(req, reply, e);
    }
  });
}
