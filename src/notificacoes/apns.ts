import { connect } from 'node:http2';
import { createPrivateKey, sign } from 'node:crypto';
import type { CargaPush, EnviadorPush } from './push.js';

/**
 * Avisos do aplicativo do iPhone (App Store). O iPhone só recebe pelo serviço da Apple (APNs), não pelo Web Push do
 * navegador. O aparelho fica guardado na mesma tabela das inscrições: o endereço é o da Apple com o código do aparelho.
 * A chave (.p8), o ID dela e o ID da equipe vêm da conta Apple Developer e são colados em Conexões.
 */
export const APP_IPHONE = 'br.com.imperioprogressivas.sintonia';
const APPLE = 'https://api.push.apple.com';
const APPLE_TESTE = 'https://api.sandbox.push.apple.com';

export interface ChaveApple {
  /** Conteúdo do arquivo .p8 */
  p8: string;
  chaveId: string;
  equipeId: string;
}

export const enderecoIphone = (codigo: string, teste = false) => `${teste ? APPLE_TESTE : APPLE}/3/device/${codigo.toLowerCase()}`;
export const ehIphone = (endpoint: string) => endpoint.startsWith(`${APPLE}/3/device/`) || endpoint.startsWith(`${APPLE_TESTE}/3/device/`);

/** Quem fala com a Apple (nos testes, um falso). */
export type PedirApple = (origem: string, caminho: string, cabecalhos: Record<string, string>, corpo: string) => Promise<{ status: number; corpo: string }>;

export const pedirApple: PedirApple = (origem, caminho, cabecalhos, corpo) =>
  new Promise((ok, falha) => {
    const cliente = connect(origem);
    const fim = (f: () => void) => { clearTimeout(limite); cliente.close(); f(); };
    const limite = setTimeout(() => { cliente.destroy(); falha(new Error('A Apple não respondeu a tempo')); }, 15_000);
    cliente.on('error', (e) => fim(() => falha(e)));
    const req = cliente.request({ ':method': 'POST', ':path': caminho, ...cabecalhos });
    let status = 0;
    let texto = '';
    req.setEncoding('utf8');
    req.on('response', (h) => { status = Number(h[':status']); });
    req.on('data', (d: string) => { texto += d; });
    req.on('end', () => fim(() => ok({ status, corpo: texto })));
    req.on('error', (e) => fim(() => falha(e)));
    req.end(corpo);
  });

/** O .p8 colado numa linha só (campo de senha) volta ao formato certo. */
export function arrumarP8(texto: string): string {
  const miolo = texto.replace(/-----(BEGIN|END) PRIVATE KEY-----/g, '').replace(/\s+/g, '');
  return `-----BEGIN PRIVATE KEY-----\n${miolo.match(/.{1,64}/g)?.join('\n') ?? ''}\n-----END PRIVATE KEY-----\n`;
}

const b64 = (x: string | Buffer) => Buffer.from(x).toString('base64url');

export function corpoIphone(c: CargaPush): string {
  return JSON.stringify({
    aps: {
      alert: { title: c.titulo, body: c.texto },
      'thread-id': c.etiqueta,
      ...(c.silenciosa ? { 'interruption-level': 'passive' } : { sound: 'default' }),
    },
    ...(c.conversaId ? { conversaId: c.conversaId } : {}),
    ...(c.vista ? { vista: c.vista } : {}),
  });
}

export class EnviadorIphone {
  private passe?: { chave: string; valor: string; em: number };
  constructor(
    private readonly ler: () => ChaveApple | undefined,
    private readonly pedir: PedirApple = pedirApple,
    private readonly agora: () => number = Date.now,
  ) {}

  /** O passe (JWT) vale 1 h na Apple, que recusa quem troca toda hora: refaz a cada 50 minutos. */
  private autorizacao(k: ChaveApple): string {
    const id = `${k.equipeId}|${k.chaveId}|${k.p8}`;
    if (this.passe?.chave === id && this.agora() - this.passe.em < 50 * 60_000) return this.passe.valor;
    const texto = `${b64(JSON.stringify({ alg: 'ES256', kid: k.chaveId }))}.${b64(JSON.stringify({ iss: k.equipeId, iat: Math.floor(this.agora() / 1000) }))}`;
    const assinatura = sign('sha256', Buffer.from(texto), { key: createPrivateKey(arrumarP8(k.p8)), dsaEncoding: 'ieee-p1363' });
    const valor = `${texto}.${b64(assinatura)}`;
    this.passe = { chave: id, valor, em: this.agora() };
    return valor;
  }

  async enviar(endpoint: string, carga: string, opcoes: { ttlSeg: number; urgencia: 'normal' | 'high' }): Promise<void> {
    const k = this.ler();
    if (!k) throw Object.assign(new Error('Falta a chave de avisos da Apple em Conexões'), { statusCode: 501 });
    const c = JSON.parse(carga) as CargaPush;
    const u = new URL(endpoint);
    const r = await this.pedir(u.origin, u.pathname, {
      authorization: `bearer ${this.autorizacao(k)}`,
      'apns-topic': APP_IPHONE,
      'apns-push-type': 'alert',
      'apns-priority': opcoes.urgencia === 'high' && !c.silenciosa ? '10' : '5',
      'apns-expiration': String(Math.floor(this.agora() / 1000) + opcoes.ttlSeg),
      'apns-collapse-id': c.etiqueta.slice(0, 64),
    }, corpoIphone(c));
    if (r.status === 200) return;
    let motivo = '';
    try { motivo = String((JSON.parse(r.corpo) as { reason?: string }).reason ?? ''); } catch { /* sem corpo */ }
    // Código de aparelho que não existe mais (app apagado): 410, para a inscrição sair da lista.
    const morto = r.status === 410 || motivo === 'BadDeviceToken' || motivo === 'DeviceTokenNotForTopic';
    throw Object.assign(new Error(`Apple: ${motivo || r.status}`), { statusCode: morto ? 410 : r.status });
  }
}

/** Escolhe o caminho pelo endereço da inscrição: iPhone (Apple) ou navegador/Android (Web Push). */
export const enviadorDosDois = (web: EnviadorPush, iphone: EnviadorIphone): EnviadorPush => ({
  enviar: (i, carga, chaves, opcoes) => (ehIphone(i.endpoint) ? iphone.enviar(i.endpoint, carga, opcoes) : web.enviar(i, carga, chaves, opcoes)),
});
