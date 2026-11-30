import { describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import Fastify from 'fastify';
import { Sintonia } from '../src/app/sintonia.js';
import type { CanalWhatsApp, MensagemRecebida, MidiaEnvio } from '../src/channels/tipos.js';
import type { Conversa } from '../src/domain.js';
import { crc16, gerarBrCode, lerBrCode, normalizarChave, chaveParaLer, textoPix } from '../src/pix/brcode.js';
import { gerarQr, qrPng } from '../src/pix/qrcode.js';
import {
  ArmazemPixMemoria,
  ArmazemPixPostgres,
  chaveBate,
  conferirComprovante,
  montarMensagem,
  nomeBate,
  ServicoPix,
  type ArmazemPix,
  type EnviadorPix,
  type LeituraComprovante,
  moverEtapaPix,
  type AlvoEtapaPix,
} from '../src/pix/pix.js';
import { Funis, ArmazemFunisMemoria } from '../src/funis/funis.js';
import { ArmazemTagsMemoria, Tags } from '../src/tags/tags.js';
import { registrarPix } from '../src/pix/rotas.js';
import { executarFerramenta, ferramentaCobrarPix, novaSessao, type AcaoAgente } from '../src/ai/ferramentas.js';
import { RepositorioMemoria } from '../src/store/repositorio.js';
import { RepositorioPostgres } from '../src/store/postgres.js';
import { poolDeTeste, temPostgres } from './repos.js';

const EMPRESA = 'imperio';
const CNPJ = '12.345.678/0001-95'; // CNPJ de exemplo com dígitos válidos
const INICIO = new Date('2026-12-01T18:20:00Z'); // 15:20 na Bahia

// ---------------------------------------------------------------- BR Code

describe('pix-sinal: BR Code (Pix Copia e Cola)', () => {
  it('CRC16-CCITT: valor de conferência do padrão e o exemplo do manual do BR Code do Banco Central', () => {
    expect(crc16('123456789')).toBe('29B1');
    // Exemplo do Manual do BR Code (Bacen): chave aleatória, Fulano de Tal, Brasília, sem valor.
    const manual = gerarBrCode({ chave: '123e4567-e12b-12d1-a456-426655440000', nome: 'Fulano de Tal', cidade: 'BRASILIA' });
    expect(manual).toBe('00020126580014br.gov.bcb.pix0136123e4567-e12b-12d1-a456-4266554400005204000053039865802BR5913Fulano de Tal6008BRASILIA62070503***63041D3D');
  });

  it('campos: GUI, chave, valor, nome e cidade sem acento, txid e CRC certo', () => {
    const c = gerarBrCode({ chave: normalizarChave('cnpj', CNPJ), nome: 'Império Progressivas', cidade: 'Salvador', valor: 100, txid: 'SINAL-MARY', descricao: 'Sinal do agendamento' });
    const f = lerBrCode(c)!;
    expect(f).toMatchObject({ '00': '01', '26.00': 'br.gov.bcb.pix', '26.01': '12345678000195', '26.02': 'Sinal do agendamento', '52': '0000', '53': '986', '54': '100.00', '58': 'BR', '59': 'Imperio Progressivas', '60': 'Salvador', '62.05': 'SINALMARY' });
    expect(f['63']).toBe(crc16(c.slice(0, -4)));
    // um caractere trocado = CRC não confere
    expect(lerBrCode(c.replace('100.00', '900.00'))).toBeNull();
  });

  it('nome até 25 e cidade até 15; descrição cabe no campo 26 (até 99)', () => {
    const c = gerarBrCode({ chave: 'contato.muito.comprido@empresa-de-exemplo.com.br', nome: 'Salão de Beleza Maravilhosa da Esquina', cidade: 'São José dos Campos', valor: 50.5, descricao: 'x'.repeat(200) });
    const f = lerBrCode(c)!;
    expect(f['59']!.length).toBeLessThanOrEqual(25);
    expect(f['60']).toBe('Sao Jose dos Ca');
    expect(f['26']!.length).toBeLessThanOrEqual(99);
    expect(f['54']).toBe('50.50');
  });

  it('chaves validadas: CNPJ, CPF, telefone, e-mail e aleatória', () => {
    expect(normalizarChave('cnpj', CNPJ)).toBe('12345678000195');
    expect(() => normalizarChave('cnpj', '12.345.678/0001-90')).toThrow(/CNPJ inválido/);
    expect(normalizarChave('cpf', '529.982.247-25')).toBe('52998224725');
    expect(() => normalizarChave('cpf', '111.111.111-11')).toThrow(/CPF/);
    expect(normalizarChave('telefone', '(71) 98812-4471')).toBe('+5571988124471');
    expect(() => normalizarChave('telefone', '123')).toThrow(/Telefone/);
    expect(normalizarChave('email', ' Pix@Imperio.com.BR ')).toBe('pix@imperio.com.br');
    expect(() => normalizarChave('email', 'sem-arroba')).toThrow(/E-mail/);
    expect(normalizarChave('aleatoria', '123E4567-E89B-12D3-A456-426614174000')).toBe('123e4567-e89b-12d3-a456-426614174000');
    expect(() => normalizarChave('aleatoria', 'abc')).toThrow(/aleatória/);
    expect(chaveParaLer('cnpj', '12345678000195')).toBe('12.345.678/0001-95');
    expect(chaveParaLer('telefone', '+5571988124471')).toBe('(71) 98812-4471');
    expect(textoPix('Açaí & Cia!', 25)).toBe('Acai & Cia');
  });
});

describe('pix-sinal: QR Code', () => {
  it('versão certa para o tamanho, localizadores nos 3 cantos e PNG válido', () => {
    const codigo = gerarBrCode({ chave: '12345678000195', nome: 'Imperio Progressivas', cidade: 'Salvador', valor: 100, txid: 'SINALMARY' });
    const m = gerarQr(codigo);
    expect((m.length - 17) % 4).toBe(0);
    const v = (m.length - 17) / 4;
    expect(v).toBeGreaterThanOrEqual(6);
    expect(v).toBeLessThanOrEqual(8);
    // localizador: anel escuro de 7x7 com miolo 3x3
    for (const [x0, y0] of [[0, 0], [m.length - 7, 0], [0, m.length - 7]] as const) {
      expect(m[y0]![x0]).toBe(true);
      expect(m[y0 + 1]![x0 + 1]).toBe(false);
      expect(m[y0 + 3]![x0 + 3]).toBe(true);
    }
    expect(m[m.length - 8]![8]).toBe(true); // módulo escuro fixo
    const png = qrPng(codigo, 4);
    expect(png.subarray(0, 8).toString('hex')).toBe('89504e470d0a1a0a');
    expect(png.readUInt32BE(16)).toBe((m.length + 8) * 4);
    expect(gerarQr(codigo)).toEqual(m); // sempre o mesmo desenho
  });
});

// ---------------------------------------------------------------- serviço (memória e Postgres)

function relogio(inicio = INICIO) {
  let t = inicio.getTime();
  return { agora: () => new Date(t), andarHoras: (h: number) => (t += h * 3600_000) };
}

/** Envio falso: anota o que sairia para a cliente, com o id de cada mensagem. */
function enviadorFalso() {
  const saiu: Array<{ tipo: 'texto' | 'imagem'; texto: string; id: string; quem: string; tamanho?: number }> = [];
  const de = (quem: string): EnviadorPix => ({
    texto: async (_c, texto, id) => void saiu.push({ tipo: 'texto', texto, id, quem }),
    imagem: async (_c, png, legenda) => {
      const id = randomUUID();
      saiu.push({ tipo: 'imagem', texto: legenda, id, quem, tamanho: png.length });
      return id;
    },
  });
  return { saiu, de };
}

interface Montado {
  armazem: ArmazemPix;
  repo: RepositorioMemoria | RepositorioPostgres;
}
const fabricas: Array<{ nome: string; criar: () => Promise<Montado> }> = [
  { nome: 'memória', criar: async () => ({ armazem: new ArmazemPixMemoria(), repo: new RepositorioMemoria() }) },
  ...(temPostgres
    ? [
        {
          nome: 'postgres',
          criar: async (): Promise<Montado> => {
            const pool = await poolDeTeste();
            await pool.query('delete from sintonia.pix_cobrancas; delete from sintonia.pix_config');
            return { armazem: new ArmazemPixPostgres(pool), repo: new RepositorioPostgres(pool) };
          },
        },
      ]
    : []),
];

const RECEBEDOR_NORTE = { tipoChave: 'cnpj' as const, chave: CNPJ, nome: 'Império Progressivas', cidade: 'Salvador' };
const RECEBEDOR_SUMARE = { tipoChave: 'telefone' as const, chave: '(71) 98812-4471', nome: 'Império Sumaré', cidade: 'Salvador' };

for (const f of fabricas) {
  describe(`pix-sinal: cobrança (${f.nome})`, () => {
    async function montar(o: { leitor?: (a: { conteudo: Buffer; mimetype: string }) => Promise<LeituraComprovante>; mover?: boolean } = {}) {
      const { armazem, repo } = await f.criar();
      const r = relogio();
      const env = enviadorFalso();
      const movidos: string[] = [];
      const { conversa } = await repo.buscarOuCriarConversa({ empresaId: EMPRESA, unidade: 'norte', canalId: 't', telefone: '5571988887777', nome: 'Mary Souza', agora: INICIO });
      const pix = new ServicoPix({
        armazem,
        empresaId: EMPRESA,
        repo,
        enviadorEquipe: (q) => env.de(q.nome),
        agora: r.agora,
        valorNegocio: async () => 389,
        nomeUnidade: (u) => (u === 'norte' ? 'Salvador Norte' : u),
        ...(o.mover ? { moverEtapa: async (c: Conversa, alvo: AlvoEtapaPix) => (movidos.push(`${c.id}:${alvo.tipo === 'fixa' ? `${alvo.funilId}:${alvo.etapaId}` : alvo.tipo}`), 'Agendado') } : {}),
        ...(o.leitor ? { leitor: o.leitor } : {}),
      });
      await pix.salvarConfig({ ligado: true, recebedores: { norte: RECEBEDOR_NORTE, sumare: RECEBEDOR_SUMARE } }, 'Bruno');
      return { pix, armazem, repo, r, env, conversa, movidos };
    }

    it('configuração por unidade: chave validada e normalizada; outra unidade usa a sua; sem chave não cobra', async () => {
      const m = await montar();
      const cfg = await m.pix.config();
      expect(cfg.recebedores.norte).toMatchObject({ tipoChave: 'cnpj', chave: '12345678000195', nome: 'Império Progressivas' });
      expect(cfg.recebedores.sumare!.chave).toBe('+5571988124471');
      await expect(m.pix.salvarConfig({ recebedores: { feira: { tipoChave: 'cnpj', chave: '11.111.111/1111-11', nome: 'X', cidade: 'Feira' } } }, 'Bruno')).rejects.toThrow(/CNPJ/);
      const sumare = { ...m.conversa, unidade: 'sumare' };
      expect(lerBrCode(m.pix.montar(cfg, sumare, 50, 'Sinal', 'T1').codigo)!['26.01']).toBe('+5571988124471');
      const feira = { ...m.conversa, unidade: 'feira' };
      const d = await m.pix.daConversa(feira as Conversa);
      expect(d).toMatchObject({ pronto: false });
      expect(d.falta).toMatch(/não tem chave/);
      // a chave da empresa vale para a unidade sem chave própria
      await m.pix.salvarConfig({ recebedores: { _padrao: { tipoChave: 'email', chave: 'pix@imperio.com.br', nome: 'Império', cidade: 'Salvador' } } }, 'Bruno');
      expect((await m.pix.daConversa(feira as Conversa)).pronto).toBe(true);
      // sugestões: os valores da empresa e o valor do negócio
      const n = await m.pix.daConversa(m.conversa);
      expect(n.valores.map((v) => v.valor)).toEqual([50, 100, 389]);
      expect(n.valores[2]!.rotulo).toContain('valor do negócio');
      expect(n.sinalPadrao).toBe(100);
    });

    it('envia 2 mensagens: o texto (valor, descrição, quem recebe e chave) e outra SÓ com o código', async () => {
      const m = await montar();
      const cob = await m.pix.cobrar(m.conversa, { valor: 100, descricao: 'Sinal do agendamento de sábado 6/12' }, { nome: 'Carla' });
      expect(m.env.saiu).toHaveLength(2);
      const [t, cod] = m.env.saiu;
      expect(t!.texto).toContain('Oi Mary!');
      expect(t!.texto).toContain('Sinal do agendamento de sábado 6/12');
      expect(t!.texto).toContain('R$ 100,00');
      expect(t!.texto).toContain('12.345.678/0001-95');
      expect(t!.texto).toContain('Império Progressivas');
      expect(cod!.texto).toBe(cob.codigo);
      expect(lerBrCode(cod!.texto)).toMatchObject({ '54': '100.00', '26.01': '12345678000195', '62.05': cob.txid });
      expect(cob).toMatchObject({ situacao: 'aguardando', mensagemIds: [t!.id, cod!.id], criadaPor: 'Carla', valor: 100 });
      expect(cob.venceEm).toEqual(new Date(INICIO.getTime() + 24 * 3600_000));
      const lista = (await m.pix.daConversa(m.conversa)).cobrancas;
      expect(lista).toHaveLength(1);
      expect(lista[0]).toMatchObject({ id: cob.id, valorTexto: 'R$ 100,00', situacao: 'aguardando' });
    });

    it('QR Code em imagem só quando ligado e só no WhatsApp', async () => {
      const m = await montar();
      await m.pix.salvarConfig({ mandarQr: true }, 'Bruno');
      const cob = await m.pix.cobrar(m.conversa, { valor: 50, descricao: '' }, { nome: 'Carla' });
      expect(m.env.saiu.map((x) => x.tipo)).toEqual(['texto', 'texto', 'imagem']);
      expect(cob.mensagemIds).toHaveLength(3);
      expect(m.env.saiu[0]!.texto).toContain('Sinal: *R$ 50,00*'); // sem descrição = "Sinal"
    });

    it('marcar como pago (a equipe) e não paga duas vezes; cancelado não volta a pago', async () => {
      const m = await montar();
      const cob = await m.pix.cobrar(m.conversa, { valor: 100, descricao: 'Sinal' }, { nome: 'Carla' });
      m.r.andarHoras(0.2);
      const pago = await m.pix.marcarPago(cob.id, { nome: 'Carla' }, 'equipe');
      expect(pago).toMatchObject({ situacao: 'pago', pagoPor: 'Carla', pagoComo: 'equipe', etapaAoPagar: null });
      expect(pago.pagoEm).toEqual(new Date(INICIO.getTime() + 0.2 * 3600_000));
      expect((await m.pix.marcarPago(cob.id, { nome: 'Outra' }, 'equipe')).pagoPor).toBe('Carla');
      await expect(m.pix.cancelar(cob.id, { nome: 'Carla' })).rejects.toThrow(/já foi pago/);
      const outro = await m.pix.cobrar(m.conversa, { valor: 50, descricao: 'Sinal' }, { nome: 'Carla' });
      expect((await m.pix.cancelar(outro.id, { nome: 'Carla' })).situacao).toBe('cancelado');
      await expect(m.pix.marcarPago(outro.id, { nome: 'Carla' }, 'equipe')).rejects.toThrow(/cancelado/);
    });

    it('etapa ao pagar: o negócio vai para a etapa escolhida e o cartão mostra o nome dela', async () => {
      const m = await montar({ mover: true });
      expect((await m.pix.config()).etapaAoPagar).toEqual({ tipo: 'agendado_unidade' }); // padrão
      await m.pix.salvarConfig({ etapaAoPagar: { tipo: 'fixa', funilId: 'f-sis', etapaId: 'e-agendado' } }, 'Bruno');
      const cob = await m.pix.cobrar(m.conversa, { valor: 100, descricao: 'Sinal' }, { nome: 'Carla' });
      const pago = await m.pix.marcarPago(cob.id, { nome: 'Carla' }, 'equipe');
      expect(m.movidos).toEqual([`${m.conversa.id}:f-sis:e-agendado`]);
      expect(pago.etapaAoPagar).toBe('Agendado');
    });

    it('vencimento: passou do prazo sem pagar vira "Vencido" (e ainda dá para marcar pago); prazo 0 não vence', async () => {
      const m = await montar();
      const cob = await m.pix.cobrar(m.conversa, { valor: 100, descricao: 'Sinal' }, { nome: 'Carla' });
      m.r.andarHoras(23);
      expect((await m.pix.tick()).vencidos).toBe(0);
      m.r.andarHoras(1.5);
      expect((await m.pix.tick()).vencidos).toBe(1);
      expect((await m.pix.obter(cob.id))!.situacao).toBe('vencido');
      expect((await m.pix.marcarPago(cob.id, { nome: 'Carla' }, 'equipe')).situacao).toBe('pago');
      await m.pix.salvarConfig({ prazoHoras: 0 }, 'Bruno');
      const semPrazo = await m.pix.cobrar(m.conversa, { valor: 100, descricao: 'Sinal' }, { nome: 'Carla' });
      expect(semPrazo.venceEm).toBeNull();
      m.r.andarHoras(24 * 40);
      await m.pix.tick();
      expect((await m.pix.obter(semPrazo.id))!.situacao).toBe('aguardando');
    });

    it('comprovante que confere: a IA lê, mostra "confere" e NÃO marca pago sozinha (a equipe confirma com 1 toque)', async () => {
      const lidos: string[] = [];
      const leitor = async (a: { conteudo: Buffer; mimetype: string }) => (lidos.push(a.mimetype), { ehComprovante: true, valor: 100, recebedorNome: 'IMPERIO PROGRESSIVAS LTDA', recebedorChave: '**.345.678/0001-**' });
      const m = await montar({ leitor });
      const cob = await m.pix.cobrar(m.conversa, { valor: 100, descricao: 'Sinal' }, { nome: 'Carla' });
      m.r.andarHoras(0.1);
      const msgId = await clienteMandaArquivo(m.repo, m.conversa.id, m.r.agora(), 'image/jpeg');
      const r1 = await m.pix.tick();
      expect(r1.lidos).toBe(1);
      expect(lidos).toEqual(['image/jpeg']);
      const depois = (await m.pix.obter(cob.id))!;
      expect(depois.situacao).toBe('aguardando');
      expect(depois.comprovante).toMatchObject({ mensagemId: msgId, confere: true, valor: 100 });
      // não lê a mesma mensagem de novo
      expect((await m.pix.tick()).lidos).toBe(0);
      // "Confirmar pago"
      expect((await m.pix.marcarPago(cob.id, { nome: 'Carla' }, 'comprovante')).pagoComo).toBe('comprovante');
    });

    it('comprovante que não confere (valor e destino errados): avisa o motivo e não paga', async () => {
      const leitor = async () => ({ ehComprovante: true, valor: 50, recebedorNome: 'Outra Loja Ltda', recebedorChave: null });
      const m = await montar({ leitor });
      const cob = await m.pix.cobrar(m.conversa, { valor: 100, descricao: 'Sinal' }, { nome: 'Carla' });
      await clienteMandaArquivo(m.repo, m.conversa.id, new Date(INICIO.getTime() + 60_000), 'application/pdf');
      await m.pix.tick();
      const depois = (await m.pix.obter(cob.id))!;
      expect(depois.situacao).toBe('aguardando');
      expect(depois.comprovante!.confere).toBe(false);
      expect(depois.comprovante!.motivo).toContain('R$ 50,00');
      expect(depois.comprovante!.motivo).toContain('Outra Loja');
    });

    it('"confirmar sozinho" ligado: comprovante que confere já marca pago; arquivo de antes do Pix é ignorado', async () => {
      const leitor = async () => ({ ehComprovante: true, valor: 100, recebedorNome: 'Império Progressivas', recebedorChave: null });
      const m = await montar({ leitor });
      await m.pix.salvarConfig({ confirmarSozinho: true }, 'Bruno');
      await clienteMandaArquivo(m.repo, m.conversa.id, new Date(INICIO.getTime() - 60_000), 'image/png');
      const cob = await m.pix.cobrar(m.conversa, { valor: 100, descricao: 'Sinal' }, { nome: 'Carla' });
      expect((await m.pix.tick()).lidos).toBe(0);
      await clienteMandaArquivo(m.repo, m.conversa.id, new Date(INICIO.getTime() + 60_000), 'image/png');
      await m.pix.tick();
      expect((await m.pix.obter(cob.id))).toMatchObject({ situacao: 'pago', pagoComo: 'comprovante' });
    });
  });
}

/** A cliente manda uma foto/PDF (já baixada). */
async function clienteMandaArquivo(repo: RepositorioMemoria | RepositorioPostgres, conversaId: string, em: Date, mimetype: string): Promise<string> {
  const id = randomUUID();
  const tipo = mimetype === 'application/pdf' ? 'documento' : 'imagem';
  await repo.adicionarMensagem({ id, conversaId, autor: 'cliente', texto: `[${tipo}]`, em, idExterno: `in-${id}`, anexo: { tipo, mimetype, situacao: 'pendente' } });
  await repo.guardarMidia(id, { conteudo: Buffer.from('arquivo'), mimetype });
  return id;
}

describe('pix-sinal: conferência do comprovante', () => {
  const cob = { valor: 100, recebedor: 'Império Progressivas', chave: '12345678000195', tipoChave: 'cnpj' as const };
  it('valor e (nome ou chave) precisam bater', () => {
    expect(conferirComprovante(cob, { ehComprovante: true, valor: 100, recebedorNome: 'IMPERIO PROGRESSIVAS LTDA', recebedorChave: null }).confere).toBe(true);
    expect(conferirComprovante(cob, { ehComprovante: true, valor: 100, recebedorNome: null, recebedorChave: '12.345.678/0001-95' }).confere).toBe(true);
    expect(conferirComprovante(cob, { ehComprovante: true, valor: 100.01, recebedorNome: 'Império Progressivas', recebedorChave: null }).confere).toBe(false);
    expect(conferirComprovante(cob, { ehComprovante: true, valor: 100, recebedorNome: 'Fulana', recebedorChave: null }).confere).toBe(false);
    expect(conferirComprovante(cob, { ehComprovante: false, valor: 100, recebedorNome: 'Império Progressivas', recebedorChave: null }).motivo).toMatch(/Não parece/);
    expect(nomeBate('Império Progressivas', 'IMPERIO PROGRESSIVAS LTDA')).toBe(true);
    expect(nomeBate('Império Progressivas', 'Império Cosméticos')).toBe(false);
    expect(chaveBate('telefone', '+5571988124471', '(71) 98812-4471')).toBe(true);
    expect(chaveBate('email', 'pix@imperio.com.br', 'PIX@imperio.com.br')).toBe(true);
  });
  it('mensagem com variáveis e sem nome da cliente', () => {
    expect(montarMensagem('Oi {nome}! {descricao}: {valor}', { nome: '', valor: 'R$ 1,00', descricao: 'Sinal', recebedor: '', chave: '', tipo_chave: '', unidade: '' })).toBe('Oi! Sinal: R$ 1,00');
  });
});

// ---------------------------------------------------------------- etapa ao pagar segue a unidade da conversa

describe('pix-sinal: "Agendado da unidade da conversa" ao pagar', () => {
  async function montar() {
    const repo = new RepositorioMemoria();
    const armazemTags = new ArmazemTagsMemoria(() => repo.listarConversas());
    const funis = new Funis({
      armazem: new ArmazemFunisMemoria(repo, armazemTags), armazemTags, tags: new Tags(armazemTags, EMPRESA), repo, empresaId: EMPRESA,
      comConversa: async (id, fn) => { const c = await repo.buscarConversa(id); return c ? fn(c) : undefined; },
      unidadesQueAgendam: () => [{ id: 'norte', nome: 'Norte' }, { id: 'sumare', nome: 'Sumaré' }],
    });
    await funis.listar();
    await funis.conferirAgendados();
    const env = enviadorFalso();
    const pix = new ServicoPix({ armazem: new ArmazemPixMemoria(), empresaId: EMPRESA, repo, enviadorEquipe: (q) => env.de(q.nome), moverEtapa: (c, alvo, por) => moverEtapaPix(funis, c, alvo, por) });
    await pix.salvarConfig({ ligado: true, recebedores: { _padrao: RECEBEDOR_NORTE } }, 'Bruno');
    const conversa = async (unidade: string, tel: string) => (await repo.buscarOuCriarConversa({ empresaId: EMPRESA, unidade, canalId: 't', telefone: tel, nome: 'Mary', agora: INICIO })).conversa;
    return { repo, funis, pix, conversa };
  }

  it('Norte vai para "Agendado Norte" e Sumaré para "Agendado Sumaré"; o aviso mostra a etapa real', async () => {
    const m = await montar();
    for (const [unidade, tel] of [['norte', '5571900000001'], ['sumare', '5571900000002']] as const) {
      const c = await m.conversa(unidade, tel);
      const cob = await m.pix.cobrar(c, { valor: 100, descricao: 'Sinal' }, { nome: 'Carla' });
      const pago = await m.pix.marcarPago(cob.id, { nome: 'Carla' }, 'equipe');
      const esperada = (await m.funis.tagDoSistema('agendada', unidade))!.tag;
      expect(esperada.unidade).toBe(unidade);
      expect(pago.etapaAoPagar).toBe(esperada.nome);
      expect(pago.etapaAoPagar).toMatch(unidade === 'norte' ? /Norte/ : /Sumaré/);
      expect((await m.repo.buscarConversa(c.id))!.etapa).toBe('agendada');
      expect((await m.pix.daConversa(c)).cobrancas[0]!.etapaAoPagar).toBe(esperada.nome);
    }
  });

  it('etapa fixa continua valendo (e "não mudar" não mexe)', async () => {
    const m = await montar();
    const sis = (await m.funis.listar()).find((f) => f.sistema)!;
    const sumare = (await m.funis.tagDoSistema('agendada', 'sumare'))!.tag;
    await m.pix.salvarConfig({ etapaAoPagar: { tipo: 'fixa', funilId: sis.id, etapaId: sumare.id } }, 'Bruno');
    const c = await m.conversa('norte', '5571900000003');
    const cob = await m.pix.cobrar(c, { valor: 50, descricao: 'Sinal' }, { nome: 'Carla' });
    expect((await m.pix.marcarPago(cob.id, { nome: 'Carla' }, 'equipe')).etapaAoPagar).toBe(sumare.nome);
    await m.pix.salvarConfig({ etapaAoPagar: null }, 'Bruno');
    const c2 = await m.conversa('norte', '5571900000004');
    const cob2 = await m.pix.cobrar(c2, { valor: 50, descricao: 'Sinal' }, { nome: 'Carla' });
    expect((await m.pix.marcarPago(cob2.id, { nome: 'Carla' }, 'equipe')).etapaAoPagar).toBeNull();
    expect((await m.repo.buscarConversa(c2.id))!.etapa).not.toBe('agendada');
  });
});

// ---------------------------------------------------------------- rotas

describe('pix-sinal: rotas', () => {
  async function montar() {
    const repo = new RepositorioMemoria();
    const env = enviadorFalso();
    const pix = new ServicoPix({ armazem: new ArmazemPixMemoria(), empresaId: EMPRESA, repo, enviadorEquipe: (q) => env.de(q.nome) });
    const app = Fastify();
    registrarPix(app, { pix, empresaId: EMPRESA, repo, unidades: () => [{ id: 'norte', nome: 'Norte' }] });
    const { conversa } = await repo.buscarOuCriarConversa({ empresaId: EMPRESA, unidade: 'norte', canalId: 't', telefone: '5571988887777', nome: 'Mary', agora: INICIO });
    return { app, env, conversa, repo };
  }
  it('configura, cobra, marca pago e valida (zod)', async () => {
    const m = await montar();
    const desligado = await m.app.inject({ method: 'POST', url: `/api/conversas/${m.conversa.id}/pix`, payload: { valor: 100, descricao: 'Sinal' } });
    expect(desligado.statusCode).toBe(400);
    expect(desligado.json().erro).toMatch(/desligado/);
    const ruim = await m.app.inject({ method: 'PUT', url: '/api/pix/config', payload: { ligado: true, recebedores: { norte: { tipoChave: 'cnpj', chave: '123', nome: 'Império', cidade: 'Salvador' } } } });
    expect(ruim.statusCode).toBe(400);
    expect((await m.app.inject({ method: 'PUT', url: '/api/pix/config', payload: { ligado: true, chaveErrada: 1 } })).statusCode).toBe(400);
    expect((await m.app.inject({ method: 'PUT', url: '/api/pix/config', payload: { ligado: true, recebedores: { norte: RECEBEDOR_NORTE } } })).statusCode).toBe(200);
    const previa = (await m.app.inject({ method: 'POST', url: '/api/pix/previa', payload: { unidade: 'norte', valor: 100 } })).json();
    expect(previa.texto).toContain('Oi Mary!');
    expect(lerBrCode(previa.codigo)).not.toBeNull();
    expect((await m.app.inject({ method: 'POST', url: `/api/conversas/${m.conversa.id}/pix`, payload: { valor: -5 } })).statusCode).toBe(400);
    expect((await m.app.inject({ method: 'POST', url: `/api/conversas/${randomUUID()}/pix`, payload: { valor: 5 } })).statusCode).toBe(404);
    const r = await m.app.inject({ method: 'POST', url: `/api/conversas/${m.conversa.id}/pix`, payload: { valor: 100, descricao: 'Sinal de sábado' } });
    expect(r.statusCode).toBe(201);
    const cob = r.json();
    expect(m.env.saiu).toHaveLength(2);
    const g = (await m.app.inject({ method: 'GET', url: `/api/conversas/${m.conversa.id}/pix` })).json();
    expect(g).toMatchObject({ ligado: true, pronto: true, recebedor: { nome: 'Império Progressivas', tipoChave: 'CNPJ', chave: '12.345.678/0001-95' } });
    expect(g.cobrancas[0].id).toBe(cob.id);
    const pago = (await m.app.inject({ method: 'POST', url: `/api/conversas/${m.conversa.id}/pix/${cob.id}/pago` })).json();
    expect(pago.situacao).toBe('pago');
    expect((await m.app.inject({ method: 'POST', url: `/api/conversas/${m.conversa.id}/pix/${cob.id}/cancelar` })).statusCode).toBe(409);
    // webhook de provedor: nenhum ligado ainda
    expect((await m.app.inject({ method: 'POST', url: '/webhook/pix/banco-x', payload: {} })).statusCode).toBe(404);
  });
});

// ---------------------------------------------------------------- ferramenta da IA

describe('pix-sinal: IA (ferramenta cobrar_sinal_pix)', () => {
  it('modo strict sem uniões (union count = 0) e só com campos obrigatórios simples', () => {
    const f = ferramentaCobrarPix([50, 100]);
    expect(f.strict).toBe(true);
    const props = f.input_schema.properties as Record<string, { type: unknown; anyOf?: unknown }>;
    const unioes = Object.values(props).filter((p) => Array.isArray(p.type) || p.anyOf).length;
    expect(unioes).toBe(0);
    expect(f.input_schema.required).toEqual(['valor', 'descricao']);
    expect(f.description).toContain('R$ 100,00');
  });

  it('pede a ação só quando a empresa deixou; modo sugestão recusa', async () => {
    const acoes: AcaoAgente[] = [];
    const ctx = { agenda: {} as never, conversa: { id: 'c1' } as Conversa, agora: INICIO, acoes, podeEscrever: true, sessao: novaSessao() };
    const sem = await executarFerramenta('cobrar_sinal_pix', { valor: 100, descricao: 'Sinal' }, ctx);
    expect(sem.erro).toBe(true);
    const ok = await executarFerramenta('cobrar_sinal_pix', { valor: 100, descricao: 'Sinal de sábado' }, { ...ctx, pix: { valores: [100] } });
    expect(ok.erro).toBe(false);
    expect(acoes).toEqual([{ tipo: 'cobrar_pix', valor: 100, descricao: 'Sinal de sábado' }]);
    const sug = await executarFerramenta('cobrar_sinal_pix', { valor: 100, descricao: 'x' }, { ...ctx, acoes: [], podeEscrever: false, pix: { valores: [100] } });
    expect(sug.erro).toBe(true);
  });

  it('Sintonia de verdade: a IA responde e o Pix (texto + código) sai logo depois, ligado ao cartão; desligado não sai', async () => {
    const repo = new RepositorioMemoria();
    const canal = new CanalGravador();
    const armazem = new ArmazemPixMemoria();
    let s!: Sintonia;
    const pix = new ServicoPix({ armazem, empresaId: EMPRESA, repo, enviadorEquipe: () => ({ texto: async () => undefined, imagem: async () => '' }) });
    await pix.salvarConfig({ ligado: true, iaPodeCobrar: true, recebedores: { norte: RECEBEDOR_NORTE } }, 'Bruno');
    s = new Sintonia({
      empresaId: EMPRESA,
      repo,
      numeros: [{ canalId: 'imperio-norte', unidade: 'norte', canal }],
      agente: {
        executar: async (p) => {
          expect(p.pix).toEqual({ valores: [50, 100] });
          return { texto: 'Combinado, Mary! O Pix do sinal vem a seguir.', acoes: [{ tipo: 'cobrar_pix', valor: 100, descricao: 'Sinal do sábado' }], recusou: false };
        },
      },
      configIa: async () => ({ modoPadrao: 'ia' }),
      agora: () => INICIO,
      juntarMs: 0,
      esperar: async () => undefined,
      pixIa: { disponivel: (c) => pix.disponivelIa(c), cobrar: (c, a, e) => pix.cobrarIa(c, a, e) },
    });
    const msg: MensagemRecebida = { canalId: 'imperio-norte', telefone: '5571988124471', nome: 'Mary', texto: 'pode ser sábado 9h', deMim: false, idExterno: 'in-1', em: INICIO };
    await s.receber(msg);
    expect(canal.textos.map((t) => t.slice(0, 20))).toEqual(['Combinado, Mary! O P', 'Oi Mary! Sinal do sá', '00020126550014br.gov']);
    const c = (await repo.listarConversas())[0]!;
    const [cob] = await armazem.daConversa(EMPRESA, c.id);
    expect(cob).toMatchObject({ valor: 100, criadaPor: 'IA', situacao: 'aguardando' });
    const msgs = await repo.mensagens(c.id);
    expect(msgs.find((x) => x.id === cob!.mensagemIds[0])!.autor).toBe('ia');
    expect(msgs.find((x) => x.id === cob!.mensagemIds[1])!.texto).toBe(cob!.codigo);
    // a empresa desligou "A IA pode cobrar": nada sai
    await pix.salvarConfig({ iaPodeCobrar: false }, 'Bruno');
    expect(await pix.disponivelIa(c)).toBeNull();
    await expect(pix.cobrarIa(c, { valor: 100, descricao: 'x' }, { texto: async () => undefined, imagem: async () => '' })).rejects.toThrow(/não deixou/);
  });
});

class CanalGravador implements CanalWhatsApp {
  readonly tipo = 'evolution' as const;
  textos: string[] = [];
  midias: MidiaEnvio[] = [];
  lerWebhook() {
    return [];
  }
  async enviarTexto(_c: string, _t: string, texto: string) {
    this.textos.push(texto);
    return { idExterno: `out-${this.textos.length}` };
  }
  async enviarMidia(_c: string, _t: string, m: MidiaEnvio) {
    this.midias.push(m);
    return { idExterno: `midia-${this.midias.length}` };
  }
}
