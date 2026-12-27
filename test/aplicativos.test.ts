import { generateKeyPairSync, verify } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { APP_IPHONE, ehIphone, EnviadorIphone, enderecoIphone, enviadorDosDois } from '../src/notificacoes/apns.js';
import type { EnviadorPush } from '../src/notificacoes/push.js';

const { publicKey, privateKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
const p8 = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
const CODIGO = 'AB'.repeat(32);
const carga = (x = {}) => JSON.stringify({ id: '1', titulo: 'Sintonia', texto: 'Mensagem nova', etiqueta: 'conversa-9', conversaId: '9', ...x });

function montar(status = 200, corpo = '') {
  const pedidos: Array<{ origem: string; caminho: string; cab: Record<string, string>; corpo: any }> = [];
  let agora = 1_800_000_000_000;
  const e = new EnviadorIphone(
    () => ({ p8: p8.replace(/\n/g, ' '), chaveId: 'CHAVE12345', equipeId: 'EQUIPE1234' }), // colado num campo de uma linha
    async (origem, caminho, cab, c) => { pedidos.push({ origem, caminho, cab, corpo: JSON.parse(c) }); return { status, corpo }; },
    () => agora,
  );
  return { e, pedidos, passar: (min: number) => { agora += min * 60_000; } };
}

describe('aplicativos: avisos no iPhone', () => {
  it('manda para a Apple com o passe assinado, título, texto e a conversa', async () => {
    const m = montar();
    await m.e.enviar(enderecoIphone(CODIGO), carga(), { ttlSeg: 60, urgencia: 'high' });
    const p = m.pedidos[0]!;
    expect([p.origem, p.caminho]).toEqual(['https://api.push.apple.com', `/3/device/${CODIGO.toLowerCase()}`]);
    expect(p.cab).toMatchObject({ 'apns-topic': APP_IPHONE, 'apns-priority': '10', 'apns-collapse-id': 'conversa-9' });
    expect(p.corpo).toMatchObject({ aps: { alert: { title: 'Sintonia', body: 'Mensagem nova' }, sound: 'default' }, conversaId: '9' });
    const [h, c, s] = p.cab.authorization!.replace('bearer ', '').split('.') as [string, string, string];
    expect(verify('sha256', Buffer.from(`${h}.${c}`), { key: publicKey, dsaEncoding: 'ieee-p1363' }, Buffer.from(s, 'base64url'))).toBe(true);
    expect(JSON.parse(Buffer.from(c, 'base64url').toString()).iss).toBe('EQUIPE1234');
  });

  it('atualização silenciosa não toca; o passe é o mesmo por 50 minutos e depois troca', async () => {
    const m = montar();
    const ir = () => m.e.enviar(enderecoIphone(CODIGO), carga({ silenciosa: true }), { ttlSeg: 60, urgencia: 'high' });
    await ir(); m.passar(20); await ir(); m.passar(40); await ir();
    expect(m.pedidos[0]!.corpo.aps.sound).toBeUndefined();
    const passes = m.pedidos.map((p) => p.cab.authorization);
    expect(passes[0]).toBe(passes[1]);
    expect(passes[2]).not.toBe(passes[0]);
  });

  it('aplicativo apagado do aparelho sai da lista (410); outro erro não', async () => {
    const o = { ttlSeg: 1, urgencia: 'normal' as const };
    await expect(montar(400, '{"reason":"BadDeviceToken"}').e.enviar(enderecoIphone(CODIGO), carga(), o)).rejects.toMatchObject({ statusCode: 410 });
    await expect(montar(403, '{"reason":"InvalidProviderToken"}').e.enviar(enderecoIphone(CODIGO), carga(), o)).rejects.toMatchObject({ statusCode: 403 });
    await expect(new EnviadorIphone(() => undefined).enviar(enderecoIphone(CODIGO), carga(), o)).rejects.toThrow(/Conexões/);
  });

  it('cada aparelho pelo seu caminho: iPhone pela Apple, navegador e Android pelo Web Push', async () => {
    const m = montar();
    const web: string[] = [];
    const envio = enviadorDosDois({ enviar: async (i) => void web.push(i.endpoint) } as EnviadorPush, m.e);
    for (const endpoint of [enderecoIphone(CODIGO), 'https://fcm.googleapis.com/fcm/send/x', 'https://api.push.apple.com.falso.com/3/device/a']) {
      await envio.enviar({ endpoint, usuarioId: 'u', p256dh: '', auth: '' }, carga(), { publica: '', privada: '', assunto: '' }, { ttlSeg: 1, urgencia: 'normal' });
    }
    expect(m.pedidos).toHaveLength(1);
    expect(web).toHaveLength(2);
    expect(ehIphone('https://web.push.apple.com/abc')).toBe(false); // site na Tela de Início do iPhone: continua Web Push
  });
});

describe('aplicativos: os três lugares falam do mesmo app', () => {
  const ler = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
  it('Android, iPhone e o arquivo do site usam o mesmo identificador', () => {
    expect(JSON.parse(ler('public/assetlinks.json'))[0].target.package_name).toBe(APP_IPHONE);
    expect(ler('aplicativos/android/app/build.gradle')).toContain(`applicationId '${APP_IPHONE}'`);
    expect(ler('aplicativos/ios/project.yml')).toContain(`PRODUCT_BUNDLE_IDENTIFIER: ${APP_IPHONE}`);
  });
  it('o site entrega a prova do Android em /.well-known/assetlinks.json', () => {
    expect(ler('src/web/paginas.ts')).toContain("'/.well-known/assetlinks.json'");
  });
});
