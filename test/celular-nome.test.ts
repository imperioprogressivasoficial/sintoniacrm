import { describe, expect, it } from 'vitest';
import type { PedidoAgente, RespostaAgente } from '../src/ai/agente.js';
import { Sintonia, nomePeloCelular } from '../src/app/sintonia.js';
import type { CanalWhatsApp, MensagemRecebida } from '../src/channels/tipos.js';
import { bahia } from '../src/util/tempo.js';
import { fabricas } from './repos.js';

/* Dono 29/11: mensagem mandada direto pelo WhatsApp (fora da Sintonia) aparece como "Usuário desconhecido",
   com o aparelho quando a Evolution informa (iPhone, Android, WhatsApp Web, computador). */
class CanalFalso implements CanalWhatsApp {
  readonly tipo = 'evolution' as const;
  n = 0;
  lerWebhook() { return []; }
  async enviarTexto() { return { idExterno: `out-${++this.n}` }; }
}
const agente = { async executar(_p: PedidoAgente): Promise<RespostaAgente> { return { texto: 'ok', acoes: [], recusou: false }; } };
const tarde = bahia(2026, 11, 5, 15, 0);
let seq = 0;
const msg = (deMim: boolean, texto: string, em: Date): MensagemRecebida => ({ canalId: 'c', telefone: '5571988124471', nome: 'Marina', texto, deMim, idExterno: `e-${++seq}`, em });

describe.each(fabricas)('quem mandou pelo celular ($nome)', (f) => {
  async function montar() {
    const repo = await f.criar();
    const s = new Sintonia({ empresaId: 'imperio', repo, numeros: [{ canalId: 'c', unidade: 'norte', canal: new CanalFalso() }], agente, agora: () => tarde });
    await s.receber(msg(false, 'oi', tarde));
    const [c] = await repo.listarConversas();
    await s.mudarModo(c!.id, 'humano');
    return { s, repo, id: c!.id };
  }
  const daEquipe = async (repo: Awaited<ReturnType<(typeof f)['criar']>>, id: string) => (await repo.mensagens(id, 50)).filter((m) => m.autor === 'equipe').map((m) => m.autorNome);

  it('sem aparelho: "Usuário desconhecido"', async () => {
    const { s, repo, id } = await montar();
    await s.receber(msg(true, 'mandei pelo celular', new Date(tarde.getTime() + 60_000)));
    expect(await daEquipe(repo, id)).toEqual(['Usuário desconhecido']);
  });
  it('mesmo com dona, não põe o nome dela: "Usuário desconhecido (iPhone)"', async () => {
    const { s, repo, id } = await montar();
    await s.definirResponsavel(id, { id: '00000000-0000-4000-8000-0000000000c1', nome: 'Carla' }, { id: '00000000-0000-4000-8000-0000000000a1', nome: 'Bruno' }, 'transferiu');
    await s.receber({ ...msg(true, 'mandei pelo celular', new Date(tarde.getTime() + 60_000)), dispositivo: 'ios' });
    expect((await daEquipe(repo, id)).at(-1)).toBe('Usuário desconhecido (iPhone)');
  });
  it('mandou pela Sintonia: continua o nome de quem mandou', async () => {
    const { s, repo, id } = await montar();
    await s.equipeEnviou(id, 'oi, aqui é a Jéssica', 'Jéssica');
    expect((await daEquipe(repo, id)).at(-1)).toBe('Jéssica');
  });
  it('nomes dos aparelhos', () => {
    expect(nomePeloCelular('android')).toBe('Usuário desconhecido (Android)');
    expect(nomePeloCelular('web')).toBe('Usuário desconhecido (WhatsApp Web)');
    expect(nomePeloCelular('desktop')).toBe('Usuário desconhecido (computador)');
    expect(nomePeloCelular('unknown')).toBe('Usuário desconhecido');
    expect(nomePeloCelular('instagram')).toBe('Usuário desconhecido (Instagram)');
  });
});
