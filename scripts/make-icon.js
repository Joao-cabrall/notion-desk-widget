// Draws the app logo: a white box with a thick black outline and offset
// black "depth" (bold, hand-made look), with a black tick inside.
// Writes build/icon.png (installer), src/renderer/logo.png (header) and the
// tray icon src/tray/tray.ico (16-64 px).
// Run once: node scripts/make-icon.js
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const clamp = (v) => Math.max(0, Math.min(1, v));

// Signed distance to a rounded rectangle (negative inside).
function roundRect(x, y, x0, y0, x1, y1, r) {
  const cx = (x0 + x1) / 2, cy = (y0 + y1) / 2;
  const qx = Math.abs(x - cx) - ((x1 - x0) / 2 - r);
  const qy = Math.abs(y - cy) - ((y1 - y0) / 2 - r);
  return Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - r;
}

// Distance from a point to segment a-b.
function seg(x, y, ax, ay, bx, by) {
  const dx = bx - ax, dy = by - ay;
  const t = clamp(((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy));
  return Math.hypot(x - ax - t * dx, y - ay - t * dy);
}

// Layers painted bottom to top, in a 256x256 design space: [coverage(x, y, px), colour].
// px = size of one output pixel in design units (keeps edges crisp at any size).
const BLACK = [17, 17, 17], WHITE = [255, 255, 255];
const tick = (w, a, b, c) => (x, y, p) => clamp((w - Math.min(seg(x, y, ...a, ...b), seg(x, y, ...b, ...c))) / p + 0.5);
const box = (x0, y0, x1, y1, r) => (x, y, p) => clamp(0.5 - roundRect(x, y, x0, y0, x1, y1, r) / p);

const FULL = [
  [box(40, 40, 236, 236, 40), BLACK],   // depth
  [box(20, 20, 216, 216, 40), BLACK],   // outline
  [box(36, 36, 200, 200, 26), WHITE],   // face
  [tick(13, [66, 120], [104, 158], [168, 82]), BLACK],
];
// Tray sizes: the same 3D box, but every edge is snapped to whole pixels for
// that size so it stays sharp (a shrunk 256 px image turns to mush).
function small(S) {
  const u = 256 / S;                                // one pixel in design units
  const m = 1;                                      // light rim, so the black edge shows on a dark taskbar
  const d = Math.max(2, Math.round(S * 0.09));      // depth offset, px
  const t = Math.max(2, Math.round(S * 0.085));     // outline width, px
  const e = S - m - d;                              // outline box ends here
  const r = Math.round(S * 0.22);
  const f0 = m + t, f1 = e - t, fw = f1 - f0;       // white face
  const at = (x, y) => [(f0 + x * fw) * u, (f0 + y * fw) * u];
  const B = (x0, y0, x1, y1, rr) => box(x0 * u, y0 * u, x1 * u, y1 * u, rr * u);
  const RIM = [225, 225, 225];
  return [
    [B(m + d - m, m + d - m, S, S, r + m), RIM],          // rim around the depth
    [B(0, 0, e + m, e + m, r + m), RIM],                  // rim around the box
    [B(m + d, m + d, S - m, S - m, r), BLACK],            // depth
    [B(m, m, e, e, r), BLACK],                            // outline
    [B(f0, f0, f1, f1, Math.max(1, r - t)), WHITE],       // face
    [tick(Math.max(1, Math.round(S * 0.15) / 2) * u, at(0.17, 0.5), at(0.42, 0.75), at(0.85, 0.25)), BLACK],
  ];
}

function render(S, layers) {
  const p = 256 / S, n = S <= 32 ? 8 : 2; // n x n supersampling
  const px = Buffer.alloc(S * S * 4);
  for (let y = 0; y < S; y++) {
    for (let x = 0; x < S; x++) {
      let r = 0, g = 0, b = 0, a = 0;
      for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
        const dx = (x + (i + 0.5) / n) * p, dy = (y + (j + 0.5) / n) * p;
        let cr = 0, cg = 0, cb = 0, ca = 0;
        for (const [cov, col] of layers) {
          const c = cov(dx, dy, p * 0.6);
          cr = col[0] * c + cr * (1 - c); cg = col[1] * c + cg * (1 - c); cb = col[2] * c + cb * (1 - c);
          ca = c + ca * (1 - c);
        }
        r += cr / (n * n); g += cg / (n * n); b += cb / (n * n); a += ca / (n * n);
      }
      const k = (y * S + x) * 4;
      // Colours above are premultiplied by coverage; un-premultiply for PNG.
      px[k] = a ? r / a : 0; px[k + 1] = a ? g / a : 0; px[k + 2] = a ? b / a : 0; px[k + 3] = Math.round(a * 255);
    }
  }
  return png(S, px);
}

// Minimal PNG encoder.
const crcTable = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
const crc = (buf) => { let c = ~0; for (const v of buf) c = crcTable[(c ^ v) & 0xff] ^ (c >>> 8); return ~c >>> 0; };
const chunk = (type, data) => {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type), data]);
  const c = Buffer.alloc(4); c.writeUInt32BE(crc(td));
  return Buffer.concat([len, td, c]);
};
function png(S, px) {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(S, 0); ihdr.writeUInt32BE(S, 4);
  ihdr[8] = 8; ihdr[9] = 6; // 8-bit RGBA
  const raw = Buffer.alloc(S * (S * 4 + 1));
  for (let y = 0; y < S; y++) px.copy(raw, y * (S * 4 + 1) + 1, y * S * 4, (y + 1) * S * 4);
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0)),
  ]);
}

const root = path.join(__dirname, '..');
const outputs = [
  ['build/icon.png', 256, FULL],
  ['src/renderer/logo.png', 256, FULL],
];
for (const [rel, size, layers] of outputs) {
  const out = path.join(root, rel);
  fs.mkdirSync(path.dirname(out), { recursive: true });
  fs.writeFileSync(out, render(size, layers));
  console.log('wrote', rel);
}

// Tray icon: one .ico holding every size, so Windows uses the exact one for
// the screen scale (16 px at 100 %, 24 at 150 %, 32 at 200 % ...).
const SIZES = [16, 20, 24, 32, 40, 48, 64];
const pngs = SIZES.map((S) => render(S, small(S)));
const head = Buffer.alloc(6 + 16 * SIZES.length);
head.writeUInt16LE(1, 2); head.writeUInt16LE(SIZES.length, 4);
let offset = head.length;
SIZES.forEach((S, i) => {
  const e = 6 + 16 * i;
  head[e] = S; head[e + 1] = S;
  head.writeUInt16LE(1, e + 4); head.writeUInt16LE(32, e + 6);
  head.writeUInt32LE(pngs[i].length, e + 8); head.writeUInt32LE(offset, e + 12);
  offset += pngs[i].length;
});
fs.mkdirSync(path.join(root, 'src/tray'), { recursive: true });
fs.writeFileSync(path.join(root, 'src/tray/tray.ico'), Buffer.concat([head, ...pngs]));
console.log('wrote src/tray/tray.ico');
// Previews (not used by the app).
if (process.argv[2]) SIZES.forEach((S, i) => fs.writeFileSync(path.join(process.argv[2], 'tray-' + S + '.png'), pngs[i]));
