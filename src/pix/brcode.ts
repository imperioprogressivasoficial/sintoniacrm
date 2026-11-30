/**
 * pix-sinal: o "Pix Copia e Cola" (BR Code do Pix), gerado aqui mesmo, sem serviço de fora.
 *
 * Segue o Manual de Padrões para Iniciação do Pix / BR Code do Banco Central (padrão EMV® QRCPS-MPM):
 * cada campo é ID (2 dígitos) + tamanho (2 dígitos) + valor, e o último campo (63) é o CRC16-CCITT
 * (polinômio 0x1021, começa em 0xFFFF) calculado sobre tudo, incluindo o próprio "6304".
 *
 *   00 02 "01"                       formato do payload
 *   26 .. conta do recebedor:        00 "br.gov.bcb.pix" · 01 chave · 02 descrição (opcional)
 *   52 04 "0000"                     categoria (não informada)
 *   53 03 "986"                      moeda (real)
 *   54 .. valor ("100.00")           opcional (sem ele, a cliente digita o valor)
 *   58 02 "BR"                       país
 *   59 .. nome do recebedor          até 25 letras, sem acento
 *   60 .. cidade do recebedor        até 15 letras, sem acento
 *   62 .. 05 txid                    até 25 letras/números ("***" = sem identificador)
 *   63 04 CRC16
 */

export const TIPOS_CHAVE = ['cnpj', 'cpf', 'telefone', 'email', 'aleatoria'] as const;
export type TipoChave = (typeof TIPOS_CHAVE)[number];

export const NOME_TIPO_CHAVE: Record<TipoChave, string> = {
  cnpj: 'CNPJ',
  cpf: 'CPF',
  telefone: 'Telefone',
  email: 'E-mail',
  aleatoria: 'Chave aleatória',
};

/** CRC16-CCITT-FALSE (o do BR Code): 4 letras hexadecimais maiúsculas. */
export function crc16(texto: string): string {
  let crc = 0xffff;
  for (const byte of Buffer.from(texto, 'utf8')) {
    crc ^= byte << 8;
    for (let i = 0; i < 8; i++) crc = crc & 0x8000 ? ((crc << 1) ^ 0x1021) & 0xffff : (crc << 1) & 0xffff;
  }
  return crc.toString(16).toUpperCase().padStart(4, '0');
}

const campo = (id: string, valor: string): string => {
  const tam = Buffer.byteLength(valor, 'utf8');
  if (tam > 99) throw new ErroPix(`Campo ${id} do Pix grande demais.`);
  return `${id}${String(tam).padStart(2, '0')}${valor}`;
};

export class ErroPix extends Error {
  constructor(msg: string, readonly statusCode = 400) {
    super(msg);
  }
}

/** Sem acento e só com o que todo banco aceita no nome/cidade (letras, números, espaço e . - &). */
export function textoPix(s: string, max: number): string {
  return s
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^A-Za-z0-9 .&-]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, max)
    .trim();
}

/** txid: só letras e números, até 25 (vazio = "***"). */
export function txidPix(s: string | null | undefined): string {
  const t = String(s ?? '')
    .normalize('NFD')
    .replace(/[^A-Za-z0-9]/g, '')
    .slice(0, 25);
  return t || '***';
}

// ------------------------------------------------------------------ chaves

const soDigitos = (s: string) => s.replace(/\D/g, '');

function cpfValido(d: string): boolean {
  if (!/^\d{11}$/.test(d) || /^(\d)\1{10}$/.test(d)) return false;
  const dv = (n: number) => {
    let s = 0;
    for (let i = 0; i < n; i++) s += Number(d[i]) * (n + 1 - i);
    const r = (s * 10) % 11;
    return r === 10 ? 0 : r;
  };
  return dv(9) === Number(d[9]) && dv(10) === Number(d[10]);
}

function cnpjValido(d: string): boolean {
  if (!/^\d{14}$/.test(d) || /^(\d)\1{13}$/.test(d)) return false;
  const dv = (n: number) => {
    const pesos = n === 12 ? [5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2] : [6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2];
    let s = 0;
    for (let i = 0; i < n; i++) s += Number(d[i]) * pesos[i]!;
    const r = s % 11;
    return r < 2 ? 0 : 11 - r;
  };
  return dv(12) === Number(d[12]) && dv(13) === Number(d[13]);
}

/**
 * Confere e deixa a chave no formato que vai no BR Code:
 * CNPJ/CPF só dígitos; telefone "+55DDNNNNNNNNN"; e-mail minúsculo; aleatória (EVP) em minúsculas com hífens.
 * Chave que não confere: ErroPix com a frase para a tela.
 */
export function normalizarChave(tipo: TipoChave, chave: string): string {
  const c = String(chave ?? '').trim();
  switch (tipo) {
    case 'cnpj': {
      const d = soDigitos(c);
      if (!cnpjValido(d)) throw new ErroPix('CNPJ inválido: confira os 14 números.');
      return d;
    }
    case 'cpf': {
      const d = soDigitos(c);
      if (!cpfValido(d)) throw new ErroPix('CPF inválido: confira os 11 números.');
      return d;
    }
    case 'telefone': {
      let d = soDigitos(c);
      if (d.length === 10 || d.length === 11) d = `55${d}`;
      if (!/^55[1-9]\d{9,10}$/.test(d)) throw new ErroPix('Telefone inválido: use DDD e número, ex.: (71) 98812-4471.');
      return `+${d}`;
    }
    case 'email': {
      const e = c.toLowerCase();
      if (e.length > 77 || !/^[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}$/.test(e)) throw new ErroPix('E-mail inválido.');
      return e;
    }
    case 'aleatoria': {
      const e = c.toLowerCase();
      if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(e)) throw new ErroPix('Chave aleatória inválida: são 32 letras e números com hífens (ex.: 123e4567-e89b-12d3-a456-426614174000).');
      return e;
    }
  }
}

/** A chave como a pessoa lê (12.345.678/0001-90, (71) 98812-4471...). */
export function chaveParaLer(tipo: TipoChave, chave: string): string {
  if (tipo === 'cnpj' && /^\d{14}$/.test(chave)) return chave.replace(/^(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})$/, '$1.$2.$3/$4-$5');
  if (tipo === 'cpf' && /^\d{11}$/.test(chave)) return chave.replace(/^(\d{3})(\d{3})(\d{3})(\d{2})$/, '$1.$2.$3-$4');
  if (tipo === 'telefone') {
    const d = chave.replace(/\D/g, '').replace(/^55/, '');
    return d.length === 11 ? `(${d.slice(0, 2)}) ${d.slice(2, 7)}-${d.slice(7)}` : d.length === 10 ? `(${d.slice(0, 2)}) ${d.slice(2, 6)}-${d.slice(6)}` : chave;
  }
  return chave;
}

// ------------------------------------------------------------------ BR Code

export interface DadosBrCode {
  chave: string;
  /** Nome de quem recebe (vai sem acento, até 25). */
  nome: string;
  /** Cidade de quem recebe (vai sem acento, até 15). */
  cidade: string;
  /** Em reais; ausente/null = a cliente digita. */
  valor?: number | null;
  txid?: string | null;
  /** Texto curto que alguns bancos mostram (campo 26-02). */
  descricao?: string | null;
}

/** Valor em reais com 2 casas e ponto ("100.00"). */
export const valorPix = (v: number): string => (Math.round(v * 100) / 100).toFixed(2);

export function gerarBrCode(d: DadosBrCode): string {
  const nome = textoPix(d.nome, 25);
  const cidade = textoPix(d.cidade, 15);
  if (!d.chave) throw new ErroPix('Falta a chave Pix.');
  if (!nome) throw new ErroPix('Falta o nome de quem recebe.');
  if (!cidade) throw new ErroPix('Falta a cidade de quem recebe.');
  if (d.valor != null && !(d.valor > 0 && d.valor < 10_000_000)) throw new ErroPix('Valor do Pix inválido.');
  // A conta (26) inteira tem até 99: a descrição usa o que sobra depois da chave.
  const gui = campo('00', 'br.gov.bcb.pix') + campo('01', d.chave);
  const sobra = 99 - gui.length - 4;
  const desc = d.descricao ? textoPix(d.descricao, Math.min(72, sobra)) : '';
  const conta = gui + (desc && sobra > 0 ? campo('02', desc) : '');
  const corpo =
    campo('00', '01') +
    campo('26', conta) +
    campo('52', '0000') +
    campo('53', '986') +
    (d.valor != null ? campo('54', valorPix(d.valor)) : '') +
    campo('58', 'BR') +
    campo('59', nome) +
    campo('60', cidade) +
    campo('62', campo('05', txidPix(d.txid))) +
    '6304';
  return corpo + crc16(corpo);
}

/** Lê os campos de um BR Code (para conferir e para os testes). CRC errado = null. */
export function lerBrCode(codigo: string): Record<string, string> | null {
  if (codigo.length < 8 || crc16(codigo.slice(0, -4)) !== codigo.slice(-4).toUpperCase()) return null;
  const ler = (s: string): Record<string, string> => {
    const r: Record<string, string> = {};
    let i = 0;
    while (i + 4 <= s.length) {
      const id = s.slice(i, i + 2);
      const tam = Number(s.slice(i + 2, i + 4));
      r[id] = s.slice(i + 4, i + 4 + tam);
      i += 4 + tam;
    }
    return r;
  };
  const r = ler(codigo);
  const out: Record<string, string> = { ...r };
  if (r['26']) for (const [k, v] of Object.entries(ler(r['26']))) out[`26.${k}`] = v;
  if (r['62']) for (const [k, v] of Object.entries(ler(r['62']))) out[`62.${k}`] = v;
  return out;
}
