import { describe, expect, it } from 'vitest';
import { AVISO_EXPIRADA, Midias } from '../src/app/midias.js';
import { PercepcaoIa } from '../src/app/percepcao.js';
import { Sintonia } from '../src/app/sintonia.js';
import { ContasMemoria } from '../src/auth/contas.js';
import { gerarHash } from '../src/auth/senha.js';
import { lerWebhookEvolution } from '../src/channels/evolution.js';
import type { CanalWhatsApp, MensagemRecebida, MidiaBaixada, MidiaEnvio } from '../src/channels/tipos.js';
import { ErroMidiaExpirada } from '../src/midia.js';
import { criarServidor } from '../src/server.js';
import { RepositorioMemoria, type Repositorio } from '../src/store/repositorio.js';
import { fabricas } from './repos.js';

// midia-sob-demanda (dono 01/12): "para não sobrecarregar o servidor, tira o download automático de imagens e vídeos.
// Para baixar um vídeo ou uma imagem, tem que clicar em Baixar."

const JPG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0x10, 0x4a, 0x46, 0x49, 0x46, 1, 2, 3, 4]);
const MINI = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(200, 7)]).toString('base64');

class Canal implements CanalWhatsApp {
  readonly tipo = 'evolution' as const;
  baixados: string[] = [];
  erro: Error | null = null;
  arquivo: MidiaBaixada = { conteudo: JPG, mimetype: 'image/jpeg' };
  lerWebhook() {
    return [];
  }
  async enviarTexto() {
    return { idExterno: `out-${Math.random()}` };
  }
  async enviarMidia(_c: string, _t: string, _m: MidiaEnvio) {
    return { idExterno: `out-${Math.random()}` };
  }
  async baixarMidia(_c: string, idExterno: string) {
    this.baixados.push(idExterno);
    if (this.erro) throw this.erro;
    return this.arquivo;
  }
}

let seq = 0;
const recebida = (extra: Partial<MensagemRecebida> = {}): MensagemRecebida => ({
  canalId: 'imperio-norte',
  telefone: '5571988124471',
  nome: 'Marina',
  texto: '[foto] meu cabelo',
  deMim: false,
  idExterno: `sob-${++seq}`,
  em: new Date('2026-11-05T05:00:00Z'),
  anexo: { tipo: 'imagem', mimetype: 'image/jpeg', legenda: 'meu cabelo', tamanho: 183_442, miniatura: MINI, ref: '{"key":{},"message":{}}' },
  ...extra,
});

function montar(repo: Repositorio, o: { sobDemanda?: boolean; percepcao?: boolean } = {}) {
  const canal = new Canal();
  const relogio = { t: new Date('2026-11-05T05:00:00Z') };
  const midias = new Midias(repo, () => canal, () => relogio.t);
  const vistas: number[] = [];
  const sintonia = new Sintonia({
    empresaId: 'imperio',
    repo,
    numeros: [{ canalId: 'imperio-norte', unidade: 'norte', canal }],
    agente: {
      executar: async (p) => {
        vistas.push([...(p.percepcao?.values() ?? [])].filter((x) => x.imagem).length);
        return { texto: 'Recebi!', acoes: [], recusou: false };
      },
    },
    agora: () => relogio.t,
    midias,
    midiaSobDemanda: () => o.sobDemanda ?? true,
    ...(o.percepcao ? { percepcao: new PercepcaoIa({ repo, baixar: (id) => midias.garantir(id) }) } : {}),
  });
  return { sintonia, midias, canal, relogio, vistas };
}

async function midiaDe(repo: Repositorio) {
  const [c] = await repo.listarConversas();
  const m = (await repo.mensagens(c!.id)).find((x) => x.anexo);
  if (!m) throw new Error('sem mídia');
  return { c: c!, m };
}

describe.each(fabricas)('Foto e vídeo recebidos só baixam no clique ($nome)', (f) => {
  it('foto e vídeo recebidos não baixam sozinhos; ficam com os dados e a miniatura', async () => {
    const repo = await f.criar();
    const { sintonia, midias, canal } = montar(repo);
    await sintonia.receber(recebida());
    await sintonia.receber(recebida({ texto: '[vídeo]', anexo: { tipo: 'video', mimetype: 'video/mp4', tamanho: 2_000_000, duracaoSeg: 9, ref: '{}' } }));
    await midias.ocioso();
    await midias.rodada();
    expect(canal.baixados).toEqual([]);
    const [c] = await repo.listarConversas();
    const ms = (await repo.mensagens(c!.id)).filter((x) => x.anexo);
    expect(ms.map((x) => x.anexo!.situacao)).toEqual(['sob_demanda', 'sob_demanda']);
    const foto = ms.find((x) => x.anexo!.tipo === 'imagem')!;
    expect(foto.anexo).toMatchObject({ tamanho: 183_442 });
    expect((await repo.miniaturas!([foto.id])).get(foto.id)).toBe(MINI);
  });

  it('arquivo que veio junto no webhook também não é guardado (com a referência para baixar depois)', async () => {
    const repo = await f.criar();
    const { sintonia, midias } = montar(repo);
    await sintonia.receber(recebida({ anexo: { tipo: 'imagem', mimetype: 'image/jpeg', base64: JPG.toString('base64'), ref: '{}' } }));
    await midias.ocioso();
    const { m } = await midiaDe(repo);
    expect(m.anexo!.situacao).toBe('sob_demanda');
    expect((await repo.midia(m.id))?.conteudo).toBeNull();
  });

  it('áudio e documento continuam baixando sozinhos; foto mandada pela loja do celular também', async () => {
    const repo = await f.criar();
    const { sintonia, midias, canal } = montar(repo);
    await sintonia.receber(recebida({ texto: '[áudio]', anexo: { tipo: 'audio', mimetype: 'audio/ogg', voz: true } }));
    await sintonia.receber(recebida({ texto: '[documento]', anexo: { tipo: 'documento', mimetype: 'application/pdf' } }));
    await sintonia.receber(recebida({ deMim: true }));
    await midias.ocioso();
    expect(canal.baixados).toHaveLength(3);
  });

  it('com "baixar sozinho" ligado, volta a baixar como antes', async () => {
    const repo = await f.criar();
    const { sintonia, midias, canal } = montar(repo, { sobDemanda: false });
    await sintonia.receber(recebida());
    await midias.ocioso();
    expect(canal.baixados).toHaveLength(1);
    expect((await midiaDe(repo)).m.anexo!.situacao).toBe('pronta');
  });

  it('clique em Baixar: baixa, guarda e fica pronta (só uma vez)', async () => {
    const repo = await f.criar();
    const { sintonia, midias, canal } = montar(repo);
    await sintonia.receber(recebida());
    const { m } = await midiaDe(repo);
    const [a, b] = await Promise.all([midias.baixarAgora(m.id), midias.baixarAgora(m.id)]);
    expect(a).toEqual({ situacao: 'pronta' });
    expect(b).toEqual({ situacao: 'pronta' });
    expect(canal.baixados).toHaveLength(1);
    expect((await repo.midia(m.id))?.conteudo).toEqual(JPG);
    expect(await midias.baixarAgora(m.id)).toEqual({ situacao: 'pronta' });
    expect(canal.baixados).toHaveLength(1);
  });

  it('erro: volta a esperar o clique ("Tentar de novo"); expirada: aviso claro', async () => {
    const repo = await f.criar();
    const { sintonia, midias, canal } = montar(repo);
    await sintonia.receber(recebida());
    const { m } = await midiaDe(repo);
    canal.erro = new Error('Evolution fora do ar');
    expect(await midias.baixarAgora(m.id)).toMatchObject({ situacao: 'sob_demanda' });
    expect((await repo.midia(m.id))?.anexo.situacao).toBe('sob_demanda');
    await midias.rodada();
    expect(canal.baixados).toHaveLength(1); // o relógio não tenta sozinho
    canal.erro = new ErroMidiaExpirada();
    expect(await midias.baixarAgora(m.id)).toEqual({ situacao: 'expirada', erro: AVISO_EXPIRADA });
    expect((await repo.midia(m.id))?.anexo.situacao).toBe('expirada');
    canal.erro = null;
    expect(await midias.baixarAgora(m.id)).toEqual({ situacao: 'pronta' });
  });

  it('IA: a foto nova que ela vai ver é baixada na hora (e fica guardada)', async () => {
    const repo = await f.criar();
    const { sintonia, canal, vistas } = montar(repo, { percepcao: true });
    await sintonia.receber(recebida());
    expect(vistas).toEqual([1]);
    expect(canal.baixados).toHaveLength(1);
    expect((await midiaDe(repo)).m.anexo!.situacao).toBe('pronta');
  });

  it('IA: download falhou, ela responde mesmo assim (sem a foto)', async () => {
    const repo = await f.criar();
    const { sintonia, canal, vistas } = montar(repo, { percepcao: true });
    canal.erro = new Error('fora do ar');
    await sintonia.receber(recebida());
    expect(vistas).toEqual([0]);
    expect((await midiaDe(repo)).m.anexo!.situacao).toBe('sob_demanda');
  });
});

describe('webhook da Evolution: foto com o arquivo junto guarda a referência', () => {
  it('ref presente mesmo com base64 (foto); documento com base64 segue sem ref', () => {
    const corpo = (message: Record<string, unknown>) => ({
      event: 'messages.upsert',
      instance: 'i',
      data: { key: { remoteJid: '5571999990001@s.whatsapp.net', fromMe: false, id: 'X1' }, message: { ...message, base64: JPG.toString('base64') }, messageTimestamp: 1763690000 },
    });
    expect(lerWebhookEvolution(corpo({ imageMessage: { mimetype: 'image/jpeg', mediaKey: 'Q2hhdmU=' } }))[0]!.anexo!.ref).toBeTruthy();
    expect(lerWebhookEvolution(corpo({ documentMessage: { mimetype: 'application/pdf', fileName: 'a.pdf' } }))[0]!.anexo!.ref).toBeUndefined();
  });
});

describe('Rota do "Baixar"', () => {
  async function servidor() {
    const repo = new RepositorioMemoria();
    const { sintonia, midias, canal } = montar(repo);
    const contas = new ContasMemoria();
    const senhaHash = await gerarHash('Imperio2026xyz');
    await contas.criarUsuario({ empresaId: 'imperio', nome: 'Carla', email: 'carla@imperio.com', papel: 'atendente', unidades: ['norte'], senhaHash });
    await contas.criarUsuario({ empresaId: 'imperio', nome: 'Bia', email: 'bia@imperio.com', papel: 'atendente', unidades: ['sumare'], senhaHash });
    const app = criarServidor({ sintonia, repo, midias, auth: { contas } });
    const entrar = async (email: string) =>
      String((await app.inject({ method: 'POST', url: '/api/auth/entrar', payload: { email, senha: 'Imperio2026xyz' } })).headers['set-cookie']).split(';')[0]!;
    await sintonia.receber(recebida());
    const { c, m } = await midiaDe(repo);
    return { app, repo, canal, entrar, url: `/api/conversas/${c.id}/midias/${m.id}`, c, m };
  }

  it('clique baixa na hora e o arquivo abre; a conversa traz a miniatura enquanto não baixa', async () => {
    const { app, canal, entrar, url, c, m } = await servidor();
    const carla = await entrar('carla@imperio.com');
    const det = (await app.inject({ url: `/api/conversas/${c.id}`, headers: { cookie: carla } })).json();
    const msg = det.mensagens.find((x: { id: string }) => x.id === m.id);
    expect(msg.anexo).toMatchObject({ situacao: 'sob_demanda', miniatura: MINI });
    expect((await app.inject({ url, headers: { cookie: carla } })).statusCode).toBe(404);
    const r = await app.inject({ method: 'POST', url: url + '/baixar-agora', headers: { cookie: carla } });
    expect(r.statusCode).toBe(200);
    expect(r.json()).toEqual({ ok: true, situacao: 'pronta' });
    expect(canal.baixados).toHaveLength(1);
    const arq = await app.inject({ url, headers: { cookie: carla } });
    expect(arq.statusCode).toBe(200);
    expect(arq.rawPayload).toEqual(JPG);
  });

  it('sem acesso à conversa (outra unidade) ou sem login: negado, nada é baixado', async () => {
    const { app, canal, entrar, url } = await servidor();
    expect((await app.inject({ method: 'POST', url: url + '/baixar-agora' })).statusCode).toBe(401);
    const bia = await entrar('bia@imperio.com');
    expect((await app.inject({ method: 'POST', url: url + '/baixar-agora', headers: { cookie: bia } })).statusCode).toBe(404);
    expect(canal.baixados).toEqual([]);
  });

  it('expirada: 410 com aviso claro; erro comum: 502 para tentar de novo', async () => {
    const { app, canal, entrar, url } = await servidor();
    const carla = await entrar('carla@imperio.com');
    canal.erro = new Error('fora do ar');
    const r1 = await app.inject({ method: 'POST', url: url + '/baixar-agora', headers: { cookie: carla } });
    expect(r1.statusCode).toBe(502);
    expect(r1.json()).toMatchObject({ situacao: 'sob_demanda' });
    canal.erro = new ErroMidiaExpirada();
    const r2 = await app.inject({ method: 'POST', url: url + '/baixar-agora', headers: { cookie: carla } });
    expect(r2.statusCode).toBe(410);
    expect(r2.json()).toEqual({ erro: AVISO_EXPIRADA, situacao: 'expirada' });
  });
});
