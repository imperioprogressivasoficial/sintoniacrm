import { describe, expect, it } from 'vitest';
import { unidadeDeEntrada } from '../src/app/sintonia.js';
import type { CanalWhatsApp } from '../src/channels/tipos.js';
import { ArmazemMemoria, Conexoes } from '../src/conexoes/conexoes.js';
import { Cofre } from '../src/conexoes/cofre.js';
import { numerosDasConexoes, numeroParaUnidade } from '../src/conexoes/numeros.js';

const canal = (tipo: 'meta' | 'evolution'): CanalWhatsApp => ({ tipo, lerWebhook: () => [], enviarTexto: async () => ({ idExterno: '1' }) }) as CanalWhatsApp;
const oficial = (vaga: string, id: string) => ({ [`metaPhoneNumberId${vaga}`]: id, [`metaToken${vaga}`]: `T${id}`, [`canal${vaga}`]: 'meta' });

async function numeros(valores: Record<string, string>, chips: Array<{ canalId: string; unidade: string; amarrado?: boolean }> = []) {
  const c = new Conexoes(new ArmazemMemoria(), new Cofre('s'));
  await c.carregar();
  await c.salvar(valores, 'teste');
  c.numeros = () => chips as never;
  return numerosDasConexoes({ conexoes: c, evolution: canal('evolution'), criarMeta: () => canal('meta') });
}

describe('chips gerais (dono 23/12)', () => {
  it('os 2 oficiais atendem as duas lojas: a conversa nasce sem loja', async () => {
    const lista = await numeros({ ...oficial('Norte', '111'), ...oficial('Sumare', '222') });
    expect(lista.map((n) => n.canalId)).toEqual(['111', '222']);
    expect(lista.map((n) => unidadeDeEntrada(n))).toEqual(['', '']);
  });

  it('um chip só para tudo: as duas lojas enviam por ele', async () => {
    const lista = await numeros(oficial('Norte', '111'));
    expect(numeroParaUnidade(lista, 'norte', () => true)?.canalId).toBe('111');
    expect(numeroParaUnidade(lista, 'sumare', () => true)?.canalId).toBe('111');
  });

  it('chip por QR Code solto continua junto dos oficiais; o amarrado à loja que virou oficial sai', async () => {
    const chips = [{ canalId: 'sintonia-geral', unidade: 'norte' }, { canalId: 'sintonia-preso', unidade: 'norte', amarrado: true }];
    expect((await numeros(oficial('Norte', '111'), chips)).map((n) => n.canalId)).toEqual(['111', 'sintonia-geral']);
  });
});
