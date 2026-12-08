// PWA 아이콘 생성기: 하나의 도형 정의로 public/icons/ 의 SVG·PNG 를 만든다.
// Node 내장 모듈만 사용한다. 실행: node scripts/gen-icons.mjs
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { deflateSync } from 'node:zlib';

const OUT_DIR = join(dirname(fileURLToPath(import.meta.url)), '..', 'public', 'icons');

// 512×512 좌표계: 한 파트에서 두 파트로 갈라지는 작업 흐름 + 상태 전구
const SIZE = 512;
const RADIUS = 112;
const BACKGROUND = '#2563eb';
const LINE = { color: '#ffffff', width: 28 };
const RING = 16;
const LINES = [
  [144, 256, 368, 144],
  [144, 256, 368, 368],
];
const NODES = [
  { x: 144, y: 256, r: 72, color: '#22c55e' },
  { x: 368, y: 144, r: 64, color: '#f59e0b' },
  { x: 368, y: 368, r: 64, color: '#d1d5db' },
];

function toSvg() {
  const lines = LINES.map(
    ([x1, y1, x2, y2]) =>
      `  <line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="${LINE.color}" stroke-width="${LINE.width}" stroke-linecap="round"/>`,
  );
  const nodes = NODES.map(
    (n) =>
      `  <circle cx="${n.x}" cy="${n.y}" r="${n.r - RING / 2}" fill="${n.color}" stroke="${LINE.color}" stroke-width="${RING}"/>`,
  );
  return [
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${SIZE} ${SIZE}">`,
    `  <rect width="${SIZE}" height="${SIZE}" rx="${RADIUS}" fill="${BACKGROUND}"/>`,
    ...lines,
    ...nodes,
    '</svg>',
    '',
  ].join('\n');
}

const rgb = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));

function insideBackground(x, y, radius) {
  const dx = Math.max(radius - x, 0, x - (SIZE - radius));
  const dy = Math.max(radius - y, 0, y - (SIZE - radius));
  return dx * dx + dy * dy <= radius * radius;
}

function segmentDistance(x, y, [x1, y1, x2, y2]) {
  const vx = x2 - x1;
  const vy = y2 - y1;
  const t = Math.min(1, Math.max(0, ((x - x1) * vx + (y - y1) * vy) / (vx * vx + vy * vy)));
  return Math.hypot(x - x1 - t * vx, y - y1 - t * vy);
}

/** 한 점의 색. 배경 바깥(둥근 모서리)이면 null. */
function sample(x, y, radius) {
  if (!insideBackground(x, y, radius)) return null;
  for (const n of NODES) {
    const d = Math.hypot(x - n.x, y - n.y);
    if (d <= n.r) return rgb(d <= n.r - RING ? n.color : LINE.color);
  }
  if (LINES.some((line) => segmentDistance(x, y, line) <= LINE.width / 2)) return rgb(LINE.color);
  return rgb(BACKGROUND);
}

/** 4×4 슈퍼샘플링으로 RGBA 픽셀을 만든다. */
function rasterize(size, radius) {
  const SS = 4;
  const scale = SIZE / size;
  const stride = size * 4 + 1; // 각 행 앞 1바이트는 PNG 필터 타입(0)
  const raw = Buffer.alloc(stride * size);
  for (let py = 0; py < size; py += 1) {
    for (let px = 0; px < size; px += 1) {
      const sum = [0, 0, 0];
      let covered = 0;
      for (let sy = 0; sy < SS; sy += 1) {
        for (let sx = 0; sx < SS; sx += 1) {
          const color = sample((px + (sx + 0.5) / SS) * scale, (py + (sy + 0.5) / SS) * scale, radius);
          if (!color) continue;
          covered += 1;
          color.forEach((value, i) => {
            sum[i] += value;
          });
        }
      }
      const offset = py * stride + 1 + px * 4;
      if (covered) sum.forEach((value, i) => (raw[offset + i] = Math.round(value / covered)));
      raw[offset + 3] = Math.round((covered / (SS * SS)) * 255);
    }
  }
  return raw;
}

const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});

function crc32(buffer) {
  let c = 0xffffffff;
  for (const byte of buffer) c = CRC_TABLE[(c ^ byte) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([length, body, crc]);
}

function toPng(size, radius) {
  const header = Buffer.alloc(13);
  header.writeUInt32BE(size, 0);
  header.writeUInt32BE(size, 4);
  header[8] = 8; // 채널당 8비트
  header[9] = 6; // RGBA
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', header),
    chunk('IDAT', deflateSync(rasterize(size, radius), { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

mkdirSync(OUT_DIR, { recursive: true });
writeFileSync(join(OUT_DIR, 'icon.svg'), toSvg());
writeFileSync(join(OUT_DIR, 'icon-192.png'), toPng(192, RADIUS));
writeFileSync(join(OUT_DIR, 'icon-512.png'), toPng(512, RADIUS));
// iOS 는 투명 영역을 검게 채우고 모서리를 직접 깎으므로 모서리 없는 불투명 사각형으로 만든다.
writeFileSync(join(OUT_DIR, 'apple-touch-icon-180.png'), toPng(180, 0));
console.log(`아이콘 4종 생성: ${OUT_DIR}`);
