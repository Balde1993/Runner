// Source of the app icon and splash: a tiny anti-aliased rasterizer for the Runner symbol (no image
// libraries needed; same approach as Scambiaposti). Regenerate the PNGs in assets/ with:
// node assets/source/variants.mjs
import { deflateSync } from 'node:zlib';
import { writeFileSync } from 'node:fs';

const rrect = (x0, y0, x1, y1, r) => (x, y) => {
  const cx = Math.min(Math.max(x, x0 + r), x1 - r), cy = Math.min(Math.max(y, y0 + r), y1 - r);
  return x >= x0 && x <= x1 && y >= y0 && y <= y1 && (x - cx) ** 2 + (y - cy) ** 2 <= r * r;
};
const tri = (ax, ay, bx, by, cx, cy) => (x, y) => {
  const s = (px, py, qx, qy) => (qx - px) * (y - py) - (qy - py) * (x - px);
  const d1 = s(ax, ay, bx, by), d2 = s(bx, by, cx, cy), d3 = s(cx, cy, ax, ay);
  return (d1 >= 0 && d2 >= 0 && d3 >= 0) || (d1 <= 0 && d2 <= 0 && d3 <= 0);
};
// Upper half ring (y above center), stroke width w.
const arcTop = (cx, cy, r, w) => (x, y) => {
  const d = Math.hypot(x - cx, y - cy);
  return y <= cy + 0.5 && d >= r - w / 2 && d <= r + w / 2;
};

/** Moves a shape by (dx, dy). */
const at = (f, dx, dy) => (x, y) => f(x - dx, y - dy);

/**
 * The symbol in a 1024 box: a shopping bag on the move, three speed lines behind it — errands,
 * done quickly. `bag`, `lines` and `holes` are RGB colours; `holes` null leaves them out.
 */
export function symbol(bag, lines, holes) {
  // Drawn on a grid spanning x 210..800, y 333..800, then centred in the box.
  const ox = 7, oy = -55;
  const shapes = [
    [arcTop(600, 470, 88, 34), bag],
    [paperBag(600, 430, 800, 168, 200, 44), bag],
    // The handle's two holes: in the background colour, or cut out (null) on transparent images.
    [circle(512, 480, 17), holes],
    [circle(688, 480, 17), holes],
    [rrect(210, 518, 376, 562, 22), lines],
    [rrect(250, 618, 376, 662, 22), lines],
    [rrect(290, 718, 376, 762, 22), lines],
  ];
  return shapes.filter(([, c]) => c).map(([f, c]) => [at(f, ox, oy), c]);
}

const circle = (cx, cy, r) => (x, y) => (x - cx) ** 2 + (y - cy) ** 2 <= r * r;

/** A bag widening from `top` half-width to `bottom` half-width, bottom corners rounded by r. */
function paperBag(cx, y0, y1, top, bottom, r) {
  const hw = (y) => top + ((y - y0) / (y1 - y0)) * (bottom - top);
  return (x, y) => {
    if (y < y0 || y > y1 || Math.abs(x - cx) > hw(y)) return false;
    if (y < y1 - r) return true;
    const ccx = cx + Math.sign(x - cx) * (bottom - r), ccy = y1 - r;
    return Math.abs(x - cx) <= bottom - r || (x - ccx) ** 2 + (y - ccy) ** 2 <= r * r;
  };
}

// Kept for other shapes (an arrowhead), unused by the current symbol.
export { tri };

/** Renders shapes (in a 1024 box, scaled by `scale` around the centre) to an RGBA PNG. */
export function render(file, size, bg, shapes, scale = 1, dy = 0) {
  const px = Buffer.alloc(size * size * 4);
  const SS = 4, k = 1024 / size;
  for (let j = 0; j < size; j++) for (let i = 0; i < size; i++) {
    let acc = bg ? [bg[0], bg[1], bg[2], 1] : [0, 0, 0, 0];
    const cov = shapes.map(() => 0);
    for (let sj = 0; sj < SS; sj++) for (let si = 0; si < SS; si++) {
      const X = ((i + (si + 0.5) / SS) * k - 512) / scale + 512;
      const Y = ((j + (sj + 0.5) / SS) * k - 512) / scale + 512 - dy;
      shapes.forEach(([f], n) => { if (f(X, Y)) cov[n]++; });
    }
    shapes.forEach(([, c], n) => {
      const a = cov[n] / (SS * SS);
      if (!a) return;
      const oa = a + acc[3] * (1 - a);
      for (let ch = 0; ch < 3; ch++) acc[ch] = (c[ch] * a + acc[ch] * acc[3] * (1 - a)) / oa;
      acc[3] = oa;
    });
    const o = (j * size + i) * 4;
    px[o] = Math.round(acc[0]); px[o + 1] = Math.round(acc[1]); px[o + 2] = Math.round(acc[2]); px[o + 3] = Math.round(acc[3] * 255);
  }
  writeFileSync(file, png(size, size, px));
}

function png(w, h, rgba) {
  const raw = Buffer.alloc((w * 4 + 1) * h);
  for (let y = 0; y < h; y++) { raw[y * (w * 4 + 1)] = 0; rgba.copy(raw, y * (w * 4 + 1) + 1, y * w * 4, (y + 1) * w * 4); }
  const crcT = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
  const crc = (b) => { let c = 0xffffffff; for (const x of b) c = crcT[(c ^ x) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
  const chunk = (t, d) => { const l = Buffer.alloc(4); l.writeUInt32BE(d.length); const td = Buffer.concat([Buffer.from(t), d]); const c = Buffer.alloc(4); c.writeUInt32BE(crc(td)); return Buffer.concat([l, td, c]); };
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 6;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw, { level: 9 })), chunk('IEND', Buffer.alloc(0))]);
}
