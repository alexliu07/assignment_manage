// Generates crisp 256x256 NJU-purple icon.png + Windows icon.ico in electron/
// Pure Node.js (zlib only), zero native dependencies.
import fs from 'node:fs';
import zlib from 'node:zlib';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SIZE = 256;
const raw = Buffer.alloc(SIZE * (SIZE * 4 + 1));

function blendPixel(buf, offset, r, g, b, a) {
  const alpha = a / 255;
  const inv = 1 - alpha;
  buf[offset] = Math.round(r * alpha + buf[offset] * inv);
  buf[offset + 1] = Math.round(g * alpha + buf[offset + 1] * inv);
  buf[offset + 2] = Math.round(b * alpha + buf[offset + 2] * inv);
  buf[offset + 3] = Math.min(255, Math.round(a + buf[offset + 3] * inv));
}

function insideRoundedRect(x, y, rx, ry, rw, rh, rad) {
  if (x < rx || x >= rx + rw || y < ry || y >= ry + rh) return false;
  const cx = Math.max(rx + rad, Math.min(x, rx + rw - rad));
  const cy = Math.max(ry + rad, Math.min(y, ry + rh - rad));
  const dx = x - cx;
  const dy = y - cy;
  return dx * dx + dy * dy <= rad * rad;
}

for (let y = 0; y < SIZE; y++) {
  const rowStart = y * (SIZE * 4 + 1);
  raw[rowStart] = 0;
  for (let x = 0; x < SIZE; x++) {
    const px = rowStart + 1 + x * 4;
    if (!insideRoundedRect(x, y, 10, 10, SIZE - 20, SIZE - 20, 48)) {
      raw[px] = 0;
      raw[px + 1] = 0;
      raw[px + 2] = 0;
      raw[px + 3] = 0;
      continue;
    }

    const t = (x + y) / (2 * SIZE);
    raw[px] = Math.round(99 + (139 - 99) * t);
    raw[px + 1] = Math.round(6 + (43 - 6) * t);
    raw[px + 2] = Math.round(95 + (145 - 95) * t);
    raw[px + 3] = 255;

    if (!insideRoundedRect(x, y, 16, 16, SIZE - 32, SIZE - 32, 42)) {
      blendPixel(raw, px, 255, 255, 255, 42);
    }

    const inLeftPage = insideRoundedRect(x, y, 52, 68, 66, 118, 12);
    const inRightPage = insideRoundedRect(x, y, 138, 68, 66, 118, 12);
    const inSpine = x >= 114 && x < 142 && y >= 78 && y < 186;

    if (inLeftPage || inRightPage || inSpine) {
      blendPixel(raw, px, 255, 255, 255, 245);
    }

    const isLine1 = x >= 66 && x <= 104 && y >= 94 && y <= 103;
    const isLine2 = x >= 66 && x <= 104 && y >= 118 && y <= 127;
    const isLine3 = x >= 66 && x <= 96 && y >= 142 && y <= 151;
    const isRLine1 = x >= 152 && x <= 190 && y >= 94 && y <= 103;
    const isRLine2 = x >= 152 && x <= 184 && y >= 118 && y <= 127;
    const isRLine3 = x >= 152 && x <= 190 && y >= 142 && y <= 151;
    const isCenterDivider = x >= 125 && x <= 130 && y >= 76 && y <= 186;

    if (isLine1 || isLine2 || isLine3 || isRLine1 || isRLine2 || isRLine3) {
      blendPixel(raw, px, 99, 6, 95, 210);
    }
    if (isCenterDivider) {
      blendPixel(raw, px, 99, 6, 95, 120);
    }
  }
}

const crcTable = new Uint32Array(256);
for (let n = 0; n < 256; n++) {
  let c = n;
  for (let k = 0; k < 8; k++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
  crcTable[n] = c >>> 0;
}
function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = crcTable[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function pngChunk(type, data) {
  const typeBuf = Buffer.from(type, 'ascii');
  const lenBuf = Buffer.alloc(4);
  lenBuf.writeUInt32BE(data.length, 0);
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([lenBuf, typeBuf, data, crcBuf]);
}

const ihdr = Buffer.alloc(13);
ihdr.writeUInt32BE(SIZE, 0);
ihdr.writeUInt32BE(SIZE, 4);
ihdr[8] = 8;
ihdr[9] = 6;

const idat = zlib.deflateSync(raw, { level: 9 });
const png = Buffer.concat([
  Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
  pngChunk('IHDR', ihdr),
  pngChunk('IDAT', idat),
  pngChunk('IEND', Buffer.alloc(0))
]);

const outDir = path.resolve(__dirname, '../electron');
fs.mkdirSync(outDir, { recursive: true });
fs.writeFileSync(path.join(outDir, 'icon.png'), png);

const icoHeader = Buffer.alloc(6);
icoHeader.writeUInt16LE(0, 0);
icoHeader.writeUInt16LE(1, 2);
icoHeader.writeUInt16LE(1, 4);

const icoEntry = Buffer.alloc(16);
icoEntry[0] = 0;
icoEntry[1] = 0;
icoEntry[2] = 0;
icoEntry[3] = 0;
icoEntry.writeUInt16LE(1, 4);
icoEntry.writeUInt16LE(32, 6);
icoEntry.writeUInt32LE(png.length, 8);
icoEntry.writeUInt32LE(22, 12);

const ico = Buffer.concat([icoHeader, icoEntry, png]);
fs.writeFileSync(path.join(outDir, 'icon.ico'), ico);
console.log(`Generated ${path.join(outDir, 'icon.png')} (${png.length} bytes) and icon.ico (${ico.length} bytes)`);
