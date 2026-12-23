/*
 * QR Code generator library (TypeScript)
 *
 * Copyright (c) Project Nayuki. (MIT License)
 * https://www.nayuki.io/page/qr-code-generator-library
 *
 * Permission is hereby granted, free of charge, to any person obtaining a copy of
 * this software and associated documentation files (the "Software"), to deal in
 * the Software without restriction, including without limitation the rights to
 * use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies of
 * the Software, and to permit persons to whom the Software is furnished to do so,
 * subject to the following conditions:
 * - The above copyright notice and this permission notice shall be included in
 *   all copies or substantial portions of the Software.
 * - The Software is provided "as is", without warranty of any kind, express or
 *   implied, including but not limited to the warranties of merchantability,
 *   fitness for a particular purpose and noninfringement. In no event shall the
 *   authors or copyright holders be liable for any claim, damages or other
 *   liability, whether in an action of contract, tort or otherwise, arising from,
 *   out of or in connection with the Software or the use or other dealings in the
 *   Software.
 */

// Byte-mode, level-L subset of Project Nayuki's TypeScript QR encoder.
// Source: https://github.com/nayuki/QR-Code-generator/tree/9a217d443937f60cc56c1458c39a211d7f2d3af5

export type QrMatrix = readonly (readonly boolean[])[];

const BLOCK_COUNT = [1, 1, 1, 1, 1, 2, 2, 2, 2, 4];
const ECC_CODEWORDS = [7, 10, 15, 20, 26, 18, 20, 24, 30, 18];

function at<T>(items: readonly T[], index: number): T {
  const value = items[index];
  if (value === undefined) throw new RangeError("QR index out of bounds");
  return value;
}

function bit(value: number, index: number): boolean {
  return ((value >>> index) & 1) !== 0;
}

function rawCodewordCount(version: number): number {
  const alignmentCount = version < 2 ? 0 : Math.floor(version / 7) + 2;
  let modules = (16 * version + 128) * version + 64;
  if (alignmentCount) modules -= (25 * alignmentCount - 10) * alignmentCount - 55;
  if (version >= 7) modules -= 36;
  return Math.floor(modules / 8);
}

function dataCodewordCount(version: number): number {
  return rawCodewordCount(version) - at(BLOCK_COUNT, version - 1) * at(ECC_CODEWORDS, version - 1);
}

function dataCodewords(bytes: Uint8Array, version: number): number[] {
  const capacity = dataCodewordCount(version) * 8;
  const bits: number[] = [];
  const append = (value: number, length: number) => {
    for (let index = length - 1; index >= 0; index--) bits.push((value >>> index) & 1);
  };

  append(4, 4); // Byte mode
  append(bytes.length, version < 10 ? 8 : 16);
  for (const byte of bytes) append(byte, 8);
  append(0, Math.min(4, capacity - bits.length));
  append(0, (8 - (bits.length % 8)) % 8);

  const words = Array.from({ length: bits.length / 8 }, () => 0);
  for (const [index, value] of bits.entries()) {
    const wordIndex = index >>> 3;
    words[wordIndex] = at(words, wordIndex) | (value << (7 - (index % 8)));
  }
  for (let pad = 0xec; words.length < capacity / 8; pad ^= 0xfd) words.push(pad);
  return words;
}

// Reed-Solomon multiplication in GF(256), modulo x^8 + x^4 + x^3 + x^2 + 1.
function multiply(left: number, right: number): number {
  let product = 0;
  for (let index = 7; index >= 0; index--) {
    product = (product << 1) ^ ((product >>> 7) * 0x11d);
    if (bit(right, index)) product ^= left;
  }
  return product;
}

function divisor(degree: number): number[] {
  const coefficients = Array.from({ length: degree }, () => 0);
  coefficients[degree - 1] = 1;
  let root = 1;
  for (let index = 0; index < degree; index++) {
    for (let col = 0; col < degree; col++) {
      coefficients[col] = multiply(at(coefficients, col), root) ^ (coefficients[col + 1] ?? 0);
    }
    root = multiply(root, 2);
  }
  return coefficients;
}

function reedSolomonRemainder(data: readonly number[], generator: readonly number[]): number[] {
  const coefficients = generator.map(() => 0);
  for (const word of data) {
    const factor = word ^ at(coefficients, 0);
    coefficients.shift();
    coefficients.push(0);
    for (const [index, coefficient] of generator.entries()) {
      coefficients[index] = at(coefficients, index) ^ multiply(coefficient, factor);
    }
  }
  return coefficients;
}

function withErrorCorrection(data: readonly number[], version: number): number[] {
  const count = at(BLOCK_COUNT, version - 1);
  const eccLength = at(ECC_CODEWORDS, version - 1);
  const rawCount = rawCodewordCount(version);
  const shortBlocks = count - (rawCount % count);
  const shortDataLength = Math.floor(rawCount / count) - eccLength;
  const polynomial = divisor(eccLength);
  const blocks: Array<{ data: readonly number[]; ecc: readonly number[] }> = [];

  let offset = 0;
  for (let index = 0; index < count; index++) {
    const length = shortDataLength + (index < shortBlocks ? 0 : 1);
    const chunk = data.slice(offset, offset + length);
    offset += length;
    blocks.push({ data: chunk, ecc: reedSolomonRemainder(chunk, polynomial) });
  }

  const words: number[] = [];
  for (let index = 0; index <= shortDataLength; index++) {
    for (const block of blocks) {
      const word = block.data[index];
      if (word !== undefined) words.push(word);
    }
  }
  for (let index = 0; index < eccLength; index++) {
    for (const block of blocks) words.push(at(block.ecc, index));
  }
  return words;
}

const MASKS = [
  (x: number, y: number) => (x + y) % 2 === 0,
  (_x: number, y: number) => y % 2 === 0,
  (x: number) => x % 3 === 0,
  (x: number, y: number) => (x + y) % 3 === 0,
  (x: number, y: number) => (Math.floor(x / 3) + Math.floor(y / 2)) % 2 === 0,
  (x: number, y: number) => ((x * y) % 2) + ((x * y) % 3) === 0,
  (x: number, y: number) => (((x * y) % 2) + ((x * y) % 3)) % 2 === 0,
  (x: number, y: number) => (((x + y) % 2) + ((x * y) % 3)) % 2 === 0,
];

function finderPenalty(history: readonly number[]): number {
  const unit = at(history, 1);
  const core =
    unit > 0 &&
    history[2] === unit &&
    history[3] === 3 * unit &&
    history[4] === unit &&
    history[5] === unit;
  if (!core) return 0;
  const before = at(history, 0);
  const after = at(history, 6);
  return (
    (before >= unit && after >= 4 * unit ? 40 : 0) + (before >= 4 * unit && after >= unit ? 40 : 0)
  );
}

function linePenalty(line: readonly boolean[]): number {
  let penalty = 0;
  let color = false;
  let length = 0;
  const history = [0, 0, 0, 0, 0, 0, 0];
  const addRun = (run: number) => {
    history.pop();
    history.unshift(history[0] === 0 ? run + line.length : run);
  };

  for (const dark of line) {
    if (dark === color) {
      length++;
      if (length === 5) penalty += 3;
      else if (length > 5) penalty++;
    } else {
      addRun(length);
      if (!color) penalty += finderPenalty(history);
      color = dark;
      length = 1;
    }
  }
  if (color) {
    addRun(length);
    length = 0;
  }
  addRun(length + line.length);
  return penalty + finderPenalty(history);
}

class QrCode {
  private readonly _size: number;
  readonly modules: boolean[][];
  private readonly _functionModules: boolean[][];

  constructor(
    private readonly _version: number,
    words: readonly number[],
  ) {
    this._size = _version * 4 + 17;
    const grid = () =>
      Array.from({ length: this._size }, () => Array.from({ length: this._size }, () => false));
    this.modules = grid();
    this._functionModules = grid();
    this._drawFunctionPatterns();
    this._drawCodewords(words);

    let bestMask = 0;
    let lowestPenalty = Infinity;
    for (const index of MASKS.keys()) {
      this._applyMask(index);
      this._drawFormatBits(index);
      const penalty = this._penalty();
      if (penalty < lowestPenalty) {
        bestMask = index;
        lowestPenalty = penalty;
      }
      this._applyMask(index);
    }
    this._applyMask(bestMask);
    this._drawFormatBits(bestMask);
  }

  private _setFunction(x: number, y: number, dark: boolean): void {
    at(this.modules, y)[x] = dark;
    at(this._functionModules, y)[x] = true;
  }

  private _drawFunctionPatterns(): void {
    for (let index = 0; index < this._size; index++) {
      this._setFunction(6, index, index % 2 === 0);
      this._setFunction(index, 6, index % 2 === 0);
    }
    this._drawSquare(3, 3, 4, (distance) => distance !== 2 && distance !== 4);
    this._drawSquare(this._size - 4, 3, 4, (distance) => distance !== 2 && distance !== 4);
    this._drawSquare(3, this._size - 4, 4, (distance) => distance !== 2 && distance !== 4);

    const positions = this._alignmentPositions();
    const last = positions.length - 1;
    for (const [col, x] of positions.entries()) {
      for (const [row, y] of positions.entries()) {
        if ((row === 0 && (col === 0 || col === last)) || (col === 0 && row === last)) continue;
        this._drawSquare(x, y, 2, (distance) => distance !== 1);
      }
    }
    this._drawFormatBits(0);
    this._drawVersionBits();
  }

  private _drawSquare(
    centerX: number,
    centerY: number,
    radius: number,
    isDark: (distance: number) => boolean,
  ): void {
    for (let dy = -radius; dy <= radius; dy++) {
      for (let dx = -radius; dx <= radius; dx++) {
        const x = centerX + dx;
        const y = centerY + dy;
        if (x >= 0 && x < this._size && y >= 0 && y < this._size) {
          this._setFunction(x, y, isDark(Math.max(Math.abs(dx), Math.abs(dy))));
        }
      }
    }
  }

  private _alignmentPositions(): number[] {
    if (this._version === 1) return [];
    const count = Math.floor(this._version / 7) + 2;
    const step = Math.floor((this._version * 8 + count * 3 + 5) / (count * 4 - 4)) * 2;
    const positions = [6];
    for (let position = this._size - 7; positions.length < count; position -= step) {
      positions.splice(1, 0, position);
    }
    return positions;
  }

  private _drawFormatBits(mask: number): void {
    const data = (1 << 3) | mask; // Level L format code is 01.
    let remainder = data;
    for (let index = 0; index < 10; index++)
      remainder = (remainder << 1) ^ ((remainder >>> 9) * 0x537);
    const bits = ((data << 10) | remainder) ^ 0x5412;
    for (let index = 0; index <= 5; index++) this._setFunction(8, index, bit(bits, index));
    this._setFunction(8, 7, bit(bits, 6));
    this._setFunction(8, 8, bit(bits, 7));
    this._setFunction(7, 8, bit(bits, 8));
    for (let index = 9; index < 15; index++) this._setFunction(14 - index, 8, bit(bits, index));
    for (let index = 0; index < 8; index++)
      this._setFunction(this._size - 1 - index, 8, bit(bits, index));
    for (let index = 8; index < 15; index++)
      this._setFunction(8, this._size - 15 + index, bit(bits, index));
    this._setFunction(8, this._size - 8, true);
  }

  private _drawVersionBits(): void {
    if (this._version < 7) return;
    let remainder = this._version;
    for (let index = 0; index < 12; index++)
      remainder = (remainder << 1) ^ ((remainder >>> 11) * 0x1f25);
    const bits = (this._version << 12) | remainder;
    for (let index = 0; index < 18; index++) {
      const x = this._size - 11 + (index % 3);
      const y = Math.floor(index / 3);
      this._setFunction(x, y, bit(bits, index));
      this._setFunction(y, x, bit(bits, index));
    }
  }

  private _drawCodewords(words: readonly number[]): void {
    let index = 0;
    for (let right = this._size - 1; right >= 1; right -= 2) {
      if (right === 6) right = 5;
      const upward = ((right + 1) & 2) === 0;
      for (let row = 0; row < this._size; row++) {
        const y = upward ? this._size - 1 - row : row;
        for (let x = right; x >= right - 1; x--) {
          if (at(this._functionModules, y)[x] || index >= words.length * 8) continue;
          at(this.modules, y)[x] = bit(at(words, index >>> 3), 7 - (index % 8));
          index++;
        }
      }
    }
  }

  private _applyMask(index: number): void {
    const invert = at(MASKS, index);
    for (const [y, row] of this.modules.entries()) {
      const reserved = at(this._functionModules, y);
      for (const [x, dark] of row.entries()) {
        if (!reserved[x] && invert(x, y)) row[x] = !dark;
      }
    }
  }

  private _penalty(): number {
    let score = 0;
    let darkCount = 0;
    for (const [y, row] of this.modules.entries()) {
      score += linePenalty(row);
      score += linePenalty(this.modules.map((sourceRow) => at(sourceRow, y)));
      const next = this.modules[y + 1];
      for (const [x, dark] of row.entries()) {
        if (dark) darkCount++;
        if (next && dark === row[x + 1] && dark === next[x] && dark === next[x + 1]) score += 3;
      }
    }
    const area = this._size ** 2;
    const imbalance = Math.ceil(Math.abs(darkCount * 20 - area * 10) / area) - 1;
    return score + imbalance * 10;
  }
}

export function encodeQr(text: string): QrMatrix {
  const bytes = new TextEncoder().encode(text);
  for (let version = 1; version <= BLOCK_COUNT.length; version++) {
    const headerBits = version < 10 ? 12 : 20;
    if (headerBits + bytes.length * 8 <= dataCodewordCount(version) * 8) {
      const words = withErrorCorrection(dataCodewords(bytes, version), version);
      return new QrCode(version, words).modules;
    }
  }
  throw new RangeError("QR payload exceeds version 10 capacity");
}
