// Generates icons/icon{16,32,48,128}.png with no dependencies (Node zlib only).
// A rounded shield with an ocean→navy gradient (#0f6a83 → #073549) and a white "browser tab" glyph.
// Run: npm run icons
import { deflateSync } from 'node:zlib';
import { writeFileSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
mkdirSync(join(root, 'icons'), { recursive: true });

const CRC_TABLE = new Uint32Array(256).map((_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
const crc32 = (buf) => {
  let c = 0xffffffff;
  for (const b of buf) c = CRC_TABLE[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
};
const chunk = (type, data) => {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, crc]);
};

function png(size, rgba) {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  const raw = Buffer.alloc((size * 4 + 1) * size);
  for (let y = 0; y < size; y++) {
    raw[y * (size * 4 + 1)] = 0;
    rgba.copy(raw, y * (size * 4 + 1) + 1, y * size * 4, (y + 1) * size * 4);
  }
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

// Shape tests in unit coordinates (0..1).
function inShield(x, y) {
  const top = 0.06, shoulder = 0.5, bottom = 0.96, half = 0.42, r = 0.1;
  if (y < top || y > bottom) return false;
  const dx = Math.abs(x - 0.5);
  if (y < shoulder) {
    if (dx > half) return false;
    // rounded top corners
    if (y < top + r && dx > half - r) {
      const cx = half - r, cy = top + r;
      return (dx - cx) ** 2 + (y - cy) ** 2 <= r * r;
    }
    return true;
  }
  const t = (y - shoulder) / (bottom - shoulder);
  return dx <= half * Math.cos((t * Math.PI) / 2) ** 0.85;
}

function roundRect(x, y, x0, y0, x1, y1, r) {
  if (x < x0 || x > x1 || y < y0 || y > y1) return false;
  const cx = Math.min(Math.max(x, x0 + r), x1 - r);
  const cy = Math.min(Math.max(y, y0 + r), y1 - r);
  return (x - cx) ** 2 + (y - cy) ** 2 <= r * r;
}

// Browser-tab glyph: a body plus a tab on its top-left, with a cut-out "page" line.
function inGlyph(x, y, size) {
  const small = size <= 16;
  const body = roundRect(x, y, 0.27, 0.36, 0.73, 0.68, 0.05);
  const tab = roundRect(x, y, 0.27, 0.27, 0.5, 0.4, 0.04);
  const shape = body || tab;
  if (!shape) return false;
  if (small) return true;
  const hole = roundRect(x, y, 0.33, 0.44, 0.67, 0.62, 0.025);
  const bar = roundRect(x, y, 0.38, 0.49, 0.62, 0.535, 0.02);
  return !hole || bar;
}

const lerp = (a, b, t) => Math.round(a + (b - a) * t);
const C1 = [15, 106, 131]; // #0f6a83
const C2 = [7, 53, 73]; // #073549

for (const size of [16, 32, 48, 128]) {
  const buf = Buffer.alloc(size * size * 4);
  const SS = 4;
  for (let py = 0; py < size; py++) {
    for (let px = 0; px < size; px++) {
      let shield = 0, glyph = 0;
      for (let sy = 0; sy < SS; sy++) {
        for (let sx = 0; sx < SS; sx++) {
          const x = (px + (sx + 0.5) / SS) / size;
          const y = (py + (sy + 0.5) / SS) / size;
          if (inShield(x, y)) {
            shield++;
            if (inGlyph(x, y, size)) glyph++;
          }
        }
      }
      const a = shield / (SS * SS);
      const g = shield ? glyph / shield : 0;
      const t = py / size;
      const base = [lerp(C1[0], C2[0], t), lerp(C1[1], C2[1], t), lerp(C1[2], C2[2], t)];
      const i = (py * size + px) * 4;
      buf[i] = lerp(base[0], 255, g);
      buf[i + 1] = lerp(base[1], 255, g);
      buf[i + 2] = lerp(base[2], 255, g);
      buf[i + 3] = Math.round(a * 255);
    }
  }
  writeFileSync(join(root, 'icons', `icon${size}.png`), png(size, buf));
  console.log(`icons/icon${size}.png`);
}
