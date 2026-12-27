import { deflateSync } from 'node:zlib';

/**
 * pix-sinal: QR Code feito aqui mesmo (sem biblioteca de fora), para a imagem do Pix.
 * Modo byte, correção de erro nível M (o que os bancos usam no BR Code), versões 1 a 40,
 * máscara escolhida pela menor penalidade (ISO/IEC 18004). Baseado no algoritmo de referência
 * do Projeto Nayuki (domínio público na descrição do método).
 */

// Nível M: códigos de correção por bloco e número de blocos, por versão (índice 0 não usado).
const ECC_POR_BLOCO = [-1, 10, 16, 26, 18, 24, 16, 18, 22, 22, 26, 30, 22, 22, 24, 24, 28, 28, 26, 26, 26, 26, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28];
const BLOCOS = [-1, 1, 1, 1, 2, 2, 4, 4, 4, 5, 5, 5, 8, 9, 9, 10, 10, 11, 13, 14, 16, 17, 17, 18, 20, 21, 23, 25, 26, 28, 29, 31, 33, 35, 37, 38, 40, 43, 45, 47, 49];
const BITS_FORMATO_M = 0;

function modulosDeDados(v: number): number {
  let r = (16 * v + 128) * v + 64;
  if (v >= 2) {
    const n = Math.floor(v / 7) + 2;
    r -= (25 * n - 10) * n - 55;
    if (v >= 7) r -= 36;
  }
  return r;
}
const codewordsDeDados = (v: number) => Math.floor(modulosDeDados(v) / 8) - ECC_POR_BLOCO[v]! * BLOCOS[v]!;

function mulGf(x: number, y: number): number {
  let z = 0;
  for (let i = 7; i >= 0; i--) {
    z = (z << 1) ^ ((z >>> 7) * 0x11d);
    z ^= ((y >>> i) & 1) * x;
  }
  return z & 0xff;
}
function divisorRs(grau: number): number[] {
  const r = new Array<number>(grau).fill(0);
  r[grau - 1] = 1;
  let raiz = 1;
  for (let i = 0; i < grau; i++) {
    for (let j = 0; j < r.length; j++) {
      r[j] = mulGf(r[j]!, raiz);
      if (j + 1 < r.length) r[j]! ^= r[j + 1]!;
    }
    raiz = mulGf(raiz, 0x02);
  }
  return r;
}
function restoRs(dados: number[], divisor: number[]): number[] {
  const r = new Array<number>(divisor.length).fill(0);
  for (const b of dados) {
    const f = b ^ r.shift()!;
    r.push(0);
    for (let i = 0; i < r.length; i++) r[i]! ^= mulGf(divisor[i]!, f);
  }
  return r;
}

/** Matriz do QR Code (true = módulo escuro), sem a margem branca. */
export function gerarQr(texto: string): boolean[][] {
  const bytes = [...Buffer.from(texto, 'utf8')];
  let v = 1;
  for (; v <= 40; v++) {
    const bits = 4 + (v < 10 ? 8 : 16) + bytes.length * 8;
    if (bits <= codewordsDeDados(v) * 8) break;
  }
  if (v > 40) throw new Error('Texto grande demais para um QR Code.');
  const cap = codewordsDeDados(v) * 8;

  // bits: modo byte (0100), tamanho, dados, terminador, completa o byte e os bytes de enchimento
  const bits: number[] = [];
  const por = (val: number, n: number) => { for (let i = n - 1; i >= 0; i--) bits.push((val >>> i) & 1); };
  por(4, 4);
  por(bytes.length, v < 10 ? 8 : 16);
  for (const b of bytes) por(b, 8);
  por(0, Math.min(4, cap - bits.length));
  por(0, (8 - (bits.length % 8)) % 8);
  for (let p = 0xec; bits.length < cap; p ^= 0xec ^ 0x11) por(p, 8);
  const dados: number[] = [];
  for (let i = 0; i < bits.length; i += 8) dados.push(bits.slice(i, i + 8).reduce((a, b) => (a << 1) | b, 0));

  // correção de erro por bloco e intercalação
  const nBlocos = BLOCOS[v]!, eccLen = ECC_POR_BLOCO[v]!;
  const brutos = Math.floor(modulosDeDados(v) / 8);
  const curtos = nBlocos - (brutos % nBlocos);
  const lenCurto = Math.floor(brutos / nBlocos);
  const div = divisorRs(eccLen);
  const blocos: number[][] = [];
  for (let i = 0, k = 0; i < nBlocos; i++) {
    const dat = dados.slice(k, k + lenCurto - eccLen + (i < curtos ? 0 : 1));
    k += dat.length;
    const ecc = restoRs(dat, div);
    if (i < curtos) dat.push(0);
    blocos.push(dat.concat(ecc));
  }
  const final: number[] = [];
  for (let i = 0; i < blocos[0]!.length; i++) {
    for (let j = 0; j < blocos.length; j++) if (i !== lenCurto - eccLen || j >= curtos) final.push(blocos[j]![i]!);
  }

  const tam = v * 4 + 17;
  const mod: boolean[][] = Array.from({ length: tam }, () => new Array<boolean>(tam).fill(false));
  const fun: boolean[][] = Array.from({ length: tam }, () => new Array<boolean>(tam).fill(false));
  const pos = (x: number, y: number, escuro: boolean) => { mod[y]![x] = escuro; fun[y]![x] = true; };

  for (let i = 0; i < tam; i++) { pos(6, i, i % 2 === 0); pos(i, 6, i % 2 === 0); }
  const localizador = (x: number, y: number) => {
    for (let dy = -4; dy <= 4; dy++) for (let dx = -4; dx <= 4; dx++) {
      const d = Math.max(Math.abs(dx), Math.abs(dy));
      const xx = x + dx, yy = y + dy;
      if (xx >= 0 && xx < tam && yy >= 0 && yy < tam) pos(xx, yy, d !== 2 && d !== 4);
    }
  };
  localizador(3, 3); localizador(tam - 4, 3); localizador(3, tam - 4);
  const alin: number[] = [];
  if (v > 1) {
    const n = Math.floor(v / 7) + 2;
    const passo = v === 32 ? 26 : Math.ceil((v * 4 + 4) / (n * 2 - 2)) * 2;
    alin.push(6);
    for (let p = v * 4 + 10; alin.length < n; p -= passo) alin.splice(1, 0, p);
  }
  for (let i = 0; i < alin.length; i++) for (let j = 0; j < alin.length; j++) {
    if ((i === 0 && j === 0) || (i === 0 && j === alin.length - 1) || (i === alin.length - 1 && j === 0)) continue;
    for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) pos(alin[i]! + dx, alin[j]! + dy, Math.max(Math.abs(dx), Math.abs(dy)) !== 1);
  }
  const formato = (mascara: number) => {
    const d = (BITS_FORMATO_M << 3) | mascara;
    let r = d;
    for (let i = 0; i < 10; i++) r = (r << 1) ^ ((r >>> 9) * 0x537);
    const b = ((d << 10) | r) ^ 0x5412;
    const bit = (i: number) => ((b >>> i) & 1) === 1;
    for (let i = 0; i <= 5; i++) pos(8, i, bit(i));
    pos(8, 7, bit(6)); pos(8, 8, bit(7)); pos(7, 8, bit(8));
    for (let i = 9; i < 15; i++) pos(14 - i, 8, bit(i));
    for (let i = 0; i < 8; i++) pos(tam - 1 - i, 8, bit(i));
    for (let i = 8; i < 15; i++) pos(8, tam - 15 + i, bit(i));
    pos(8, tam - 8, true);
  };
  formato(0); // reserva as posições
  if (v >= 7) {
    let r = v;
    for (let i = 0; i < 12; i++) r = (r << 1) ^ ((r >>> 11) * 0x1f25);
    const b = (v << 12) | r;
    for (let i = 0; i < 18; i++) {
      const bit = ((b >>> i) & 1) === 1;
      const a = tam - 11 + (i % 3), c = Math.floor(i / 3);
      pos(a, c, bit); pos(c, a, bit);
    }
  }
  // dados em zigue-zague
  let i = 0;
  for (let dir = tam - 1; dir >= 1; dir -= 2) {
    if (dir === 6) dir = 5;
    for (let vert = 0; vert < tam; vert++) for (let j = 0; j < 2; j++) {
      const x = dir - j;
      const subindo = ((dir + 1) & 2) === 0;
      const y = subindo ? tam - 1 - vert : vert;
      if (!fun[y]![x] && i < final.length * 8) { mod[y]![x] = ((final[i >>> 3]! >>> (7 - (i & 7))) & 1) === 1; i++; }
    }
  }
  const MASCARAS: Array<(x: number, y: number) => boolean> = [
    (x, y) => (x + y) % 2 === 0,
    (_x, y) => y % 2 === 0,
    (x) => x % 3 === 0,
    (x, y) => (x + y) % 3 === 0,
    (x, y) => (Math.floor(x / 3) + Math.floor(y / 2)) % 2 === 0,
    (x, y) => ((x * y) % 2) + ((x * y) % 3) === 0,
    (x, y) => (((x * y) % 2) + ((x * y) % 3)) % 2 === 0,
    (x, y) => (((x + y) % 2) + ((x * y) % 3)) % 2 === 0,
  ];
  const aplicar = (m: number) => {
    for (let y = 0; y < tam; y++) for (let x = 0; x < tam; x++) if (!fun[y]![x] && MASCARAS[m]!(x, y)) mod[y]![x] = !mod[y]![x];
  };
  let melhor = 0, menor = Infinity;
  for (let m = 0; m < 8; m++) {
    aplicar(m); formato(m);
    const p = penalidade(mod);
    if (p < menor) { menor = p; melhor = m; }
    aplicar(m);
  }
  aplicar(melhor); formato(melhor);
  return mod;
}

function penalidade(m: boolean[][]): number {
  const n = m.length;
  let p = 0;
  const linhas = (get: (a: number, b: number) => boolean) => {
    for (let a = 0; a < n; a++) {
      let corrida = 1;
      for (let b = 1; b <= n; b++) {
        if (b < n && get(a, b) === get(a, b - 1)) corrida++;
        else { if (corrida >= 5) p += 3 + (corrida - 5); corrida = 1; }
      }
      // padrão parecido com o localizador: 1011101 com 4 claros de um lado
      const s = Array.from({ length: n }, (_, b) => (get(a, b) ? '1' : '0')).join('');
      p += 40 * ((`0000${s}0000`.match(/(?=00001011101|10111010000)/g) ?? []).length);
    }
  };
  linhas((a, b) => m[a]![b]!);
  linhas((a, b) => m[b]![a]!);
  let escuros = 0;
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
    if (m[y]![x]) escuros++;
    if (y + 1 < n && x + 1 < n && m[y]![x] === m[y]![x + 1] && m[y]![x] === m[y + 1]![x] && m[y]![x] === m[y + 1]![x + 1]) p += 3;
  }
  const total = n * n;
  p += (Math.ceil(Math.abs(escuros * 20 - total * 10) / total) - 1) * 10;
  return p;
}

// ------------------------------------------------------------------ PNG

const TABELA_CRC = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();
function crc32(b: Buffer): number {
  let c = 0xffffffff;
  for (const x of b) c = TABELA_CRC[(c ^ x) & 0xff]! ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function pedaco(tipo: string, dados: Buffer): Buffer {
  const t = Buffer.from(tipo, 'ascii');
  const tam = Buffer.alloc(4);
  tam.writeUInt32BE(dados.length);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([t, dados])));
  return Buffer.concat([tam, t, dados, crc]);
}

/** PNG em preto e branco do QR Code (margem de 4 módulos, `escala` pixels por módulo). */
export function qrPng(texto: string, escala = 8): Buffer {
  const m = gerarQr(texto);
  const margem = 4;
  const lado = (m.length + margem * 2) * escala;
  const linha = lado + 1; // 1 byte de filtro por linha, 1 byte (cinza) por pixel
  const bruto = Buffer.alloc(linha * lado, 255);
  for (let y = 0; y < lado; y++) {
    bruto[y * linha] = 0;
    const my = Math.floor(y / escala) - margem;
    for (let x = 0; x < lado; x++) {
      const mx = Math.floor(x / escala) - margem;
      if (my >= 0 && my < m.length && mx >= 0 && mx < m.length && m[my]![mx]) bruto[y * linha + 1 + x] = 0;
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(lado, 0);
  ihdr.writeUInt32BE(lado, 4);
  ihdr[8] = 8; // 8 bits
  ihdr[9] = 0; // tons de cinza
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), pedaco('IHDR', ihdr), pedaco('IDAT', deflateSync(bruto)), pedaco('IEND', Buffer.alloc(0))]);
}
