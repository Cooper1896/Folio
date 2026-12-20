#!/usr/bin/env node
/**
 * Generates resources/icon.png — a 1024x1024 app icon (Folio primary #4F46E5 with a
 * white open-book glyph). The asset is generated so it can be regenerated
 * deterministically instead of being an opaque binary blob.
 *
 * Usage: node scripts/gen-icon.mjs
 */
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const outPath = path.join(root, 'resources', 'icon.png');

const SIZE = 1024;
const PRIMARY = [79, 70, 229]; // #4F46E5
const WHITE = [255, 255, 255];

const LEFT_PAGE = [
  [168, 336],
  [498, 282],
  [498, 742],
  [168, 664],
];
const RIGHT_PAGE = [
  [526, 282],
  [856, 336],
  [856, 664],
  [526, 742],
];
const LINES = [
  { x0: 230, y0: 430, x1: 440, y1: 400, w: 16 },
  { x0: 230, y0: 500, x1: 440, y1: 470, w: 16 },
  { x0: 230, y0: 570, x1: 400, y1: 546, w: 16 },
  { x0: 584, y0: 400, x1: 794, y1: 430, w: 16 },
  { x0: 584, y0: 470, x1: 794, y1: 500, w: 16 },
  { x0: 624, y0: 546, x1: 794, y1: 570, w: 16 },
];

function pointInPolygon(x, y, poly) {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i];
    const [xj, yj] = poly[j];
    const intersects = yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi;
    if (intersects) inside = !inside;
  }
  return inside;
}

function distanceToSegment(px, py, x0, y0, x1, y1) {
  const dx = x1 - x0;
  const dy = y1 - y0;
  const lenSq = dx * dx + dy * dy;
  if (lenSq === 0) return Math.hypot(px - x0, py - y0);
  let t = ((px - x0) * dx + (py - y0) * dy) / lenSq;
  t = Math.max(0, Math.min(1, t));
  return Math.hypot(px - (x0 + t * dx), py - (y0 + t * dy));
}

function inPages(x, y) {
  return pointInPolygon(x, y, LEFT_PAGE) || pointInPolygon(x, y, RIGHT_PAGE);
}

function inTextLines(x, y) {
  for (const line of LINES) {
    if (distanceToSegment(x, y, line.x0, line.y0, line.x1, line.y1) <= line.w) return true;
  }
  return false;
}

/** 2x2 supersampled coverage: white book, primary "text" lines carved out. */
function coverage(x, y) {
  let hits = 0;
  for (const dx of [0.25, 0.75]) {
    for (const dy of [0.25, 0.75]) {
      const px = x + dx;
      const py = y + dy;
      if (inPages(px, py) && !inTextLines(px, py)) hits++;
    }
  }
  return hits / 4;
}

const raw = Buffer.alloc((SIZE * 4 + 1) * SIZE);
let p = 0;
for (let y = 0; y < SIZE; y++) {
  raw[p++] = 0; // filter type: none
  for (let x = 0; x < SIZE; x++) {
    const cov = coverage(x, y);
    const r = Math.round(PRIMARY[0] * (1 - cov) + WHITE[0] * cov);
    const g = Math.round(PRIMARY[1] * (1 - cov) + WHITE[1] * cov);
    const b = Math.round(PRIMARY[2] * (1 - cov) + WHITE[2] * cov);
    raw[p++] = r;
    raw[p++] = g;
    raw[p++] = b;
    raw[p++] = 255;
  }
}

const CRC_TABLE = (() => {
  const table = new Int32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c;
  }
  return table;
})();

function crc32(buf) {
  let c = 0xffffffff;
  for (const byte of buf) c = CRC_TABLE[(c ^ byte) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const typeBuf = Buffer.from(type, 'ascii');
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([len, typeBuf, data, crcBuf]);
}

const ihdr = Buffer.alloc(13);
ihdr.writeUInt32BE(SIZE, 0);
ihdr.writeUInt32BE(SIZE, 4);
ihdr[8] = 8; // bit depth
ihdr[9] = 6; // colour type RGBA
ihdr[10] = 0;
ihdr[11] = 0;
ihdr[12] = 0;

const png = Buffer.concat([
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  chunk('IHDR', ihdr),
  chunk('IDAT', zlib.deflateSync(raw, { level: 9 })),
  chunk('IEND', Buffer.alloc(0)),
]);

fs.mkdirSync(path.dirname(outPath), { recursive: true });
fs.writeFileSync(outPath, png);
process.stdout.write(`wrote ${outPath} (${png.length} bytes, ${SIZE}x${SIZE})\n`);
