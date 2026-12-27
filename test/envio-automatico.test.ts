import { describe, expect, it } from 'vitest';
import { ErroEnviosParados, Sintonia } from '../src/app/sintonia.js';
import { classeDoErroMeta, codigoDoAviso } from '../src/channels/meta.js';
import type { CanalWhatsApp } from '../src/channels/tipos.js';
import { origemPeloTexto } from '../src/rastreio/pelo-texto.js';
import { RepositorioMemoria } from '../src/store/repositorio.js';

const AGORA = new Date('2026-12-22T15:00:00Z');
const TEL = '5571988124471';

/** Loja que era chip (QR Code) e passou para a API oficial: a conversa ainda aponta para o chip antigo. */
async function montar(o: { categoria?: string; canalId?: string; unidadeDoNumero?: 'norte' | 'sumare'; geral?: boolean } = {}) {
  const enviados: Array<{ canalId: string; telefone: string; modelo?: string; texto?: string }> = [];
  const meta: CanalWhatsApp = {
    tipo: 'meta',
    lerWebhook: () => [],
    enviarTexto: async (canalId, telefone, texto) => (enviados.push({ canalId, telefone, texto }), { idExterno: `t${enviados.length}` }),
    enviarModelo: async (canalId, telefone, m) => (enviados.push({ canalId, telefone, modelo: m.nome }), { idExterno: `m${enviados.length}` }),
  };
  const estado = { parados: false, saiu: false };
  const repo = new RepositorioMemoria();
  const sintonia = new Sintonia({
    empresaId: 'imperio',
    repo,
    numeros: [{ canalId: '921742', unidade: o.unidadeDoNumero ?? 'norte', canal: meta, ...(o.geral ? { amarrado: false } : {}) }],
    agente: { executar: async () => ({ texto: '', acoes: [], recusou: false }) },
    agora: () => AGORA,
    enviosParados: () => estado.parados,
    descadastrado: async () => estado.saiu,
    modelosOficiais: {
      resolver: async () => ({ ok: true, modelo: { nome: 'lembrete', idioma: 'pt_BR', categoria: o.categoria ?? 'UTILITY', corpo: 'Seu horário é hoje.', parametros: [] } }) as never,
      registrarEnvio: async () => {},
    },
  });
  const { conversa } = await repo.buscarOuCriarConversa({ empresaId: 'imperio', unidade: 'norte', canalId: o.canalId ?? 'sintonia-norte-antigo', telefone: TEL, nome: 'Marina', agora: AGORA });
  // Falou há 2 horas, mas pelo chip antigo.
  conversa.ultimaMensagemCliente = new Date(AGORA.getTime() - 2 * 3600_000);
  await repo.salvarConversa(conversa);
  return { sintonia, enviados, estado, conversa: (await repo.buscarConversa(conversa.id))! };
}

describe('envio automático', () => {
  it('loja que virou oficial: a conversa do chip antigo sai pelo número oficial, com modelo (a janela dele está fechada)', async () => {
    const m = await montar();
    expect(m.sintonia.precisaModelo(m.conversa)).toBe(true);
    await m.sintonia.enviarAutomatico(m.conversa, 'texto livre', 'Lembrete', { finalidade: 'lembrete' });
    expect(m.enviados).toEqual([{ canalId: '921742', telefone: TEL, modelo: 'lembrete' }]);
  });

  it('número oficial geral (sem amarra) atende a conversa antiga de qualquer loja', async () => {
    const m = await montar({ unidadeDoNumero: 'sumare', geral: true });
    await m.sintonia.enviarAutomatico(m.conversa, 'oi', 'Lembrete', { finalidade: 'lembrete' });
    expect(m.enviados).toEqual([{ canalId: '921742', telefone: TEL, modelo: 'lembrete' }]);
  });

  it('chip por QR Code que saiu do aparelho passa a conversa para o oficial; ligado, continua nele', async () => {
    const m = await montar({ geral: true });
    const chip = { tipo: 'evolution', lerWebhook: () => [], enviarTexto: async (canalId: string, telefone: string, texto: string) => (m.enviados.push({ canalId, telefone, texto }), { idExterno: 'c' }) } as unknown as CanalWhatsApp;
    const d = (m.sintonia as unknown as { d: { numeros: unknown[]; chipForaDoAr?: (id: string) => boolean } }).d;
    d.numeros.push({ canalId: 'sintonia-norte-antigo', unidade: 'norte', canal: chip, amarrado: false });
    await m.sintonia.enviarAutomatico(m.conversa, 'oi', 'Lembrete', { finalidade: 'lembrete' });
    d.chipForaDoAr = () => true;
    await m.sintonia.enviarAutomatico(m.conversa, 'oi', 'Lembrete', { finalidade: 'lembrete' });
    expect(m.enviados.map((e) => e.canalId)).toEqual(['sintonia-norte-antigo', '921742']);
  });

  it('não troca de loja nem mexe em rede social: continua o erro claro', async () => {
    const outra = await montar({ unidadeDoNumero: 'sumare' });
    await expect(outra.sintonia.enviarAutomatico(outra.conversa, 'oi', 'X', { finalidade: 'lembrete' })).rejects.toThrow(/não está conectado/);
    const rede = await montar({ canalId: 'ig-1784' });
    await expect(rede.sintonia.enviarAutomatico(rede.conversa, 'oi', 'X', { finalidade: 'lembrete' })).rejects.toThrow(/não está conectado/);
  });

  it('parada geral: nada automático sai, só a resposta ao que a cliente acabou de fazer', async () => {
    const m = await montar();
    m.estado.parados = true;
    await expect(m.sintonia.enviarAutomatico(m.conversa, 'oi', 'X', { finalidade: 'lembrete' })).rejects.toBeInstanceOf(ErroEnviosParados);
    expect(m.enviados).toEqual([]);
    await m.sintonia.enviarAutomatico(m.conversa, 'oi', 'Agendamento online', { finalidade: 'lembrete', resposta: true });
    expect(m.enviados).toHaveLength(1);
  });

  it('quem pediu para sair não recebe modelo de marketing; o de utilidade continua', async () => {
    const marketing = await montar({ categoria: 'MARKETING' });
    marketing.estado.saiu = true;
    await expect(marketing.sintonia.enviarAutomatico(marketing.conversa, 'oi', 'X', { finalidade: 'cadencia' })).rejects.toThrow(/não receber mais/);
    const utilidade = await montar();
    utilidade.estado.saiu = true;
    await utilidade.sintonia.enviarAutomatico(utilidade.conversa, 'oi', 'X', { finalidade: 'lembrete' });
    expect(utilidade.enviados).toHaveLength(1);
  });

  it('erros da Meta viram a ação certa', () => {
    expect([130429, 131056, 132015, 131042, 131049, 999].map(classeDoErroMeta)).toEqual(['ritmo', 'par', 'modelo', 'conta', 'pessoa', undefined]);
    expect(codigoDoAviso('131049 This message was not delivered; detalhe')).toBe(131049);
    expect(codigoDoAviso('O WhatsApp avisou falha na entrega')).toBeUndefined();
  });
});

describe('botões de WhatsApp do site (site-imperio-progressivas)', () => {
  it('o texto que o site escreve diz de onde a cliente veio', () => {
    expect(origemPeloTexto('Olá, vim pelo site! Quero agendar uma avaliação')).toMatchObject({ canal: 'organico', fonte: 'site' });
    expect(origemPeloTexto('Olá, vim pelo site do Google! Quero saber os valores')).toMatchObject({ fonte: 'google' });
  });
});
