#!/usr/bin/env node
// Contact sheet of an atlas for review: one row per clip, one column per frame, nearest-neighbour upscaled. Each cell
// carries a one-pixel frame (so a silhouette leaving its cell is visible) and a dot on the pivot.
//
//   node tools/render/contact.mjs <atlas dir> <name> <out.png> [--role colour|normal|glow] [--scale 1] [--bg 303844]
//                                 [--clips idle,walk] [--frames 0,3,5] [--crop x,y,w,h] [--wrap n]
//
// --wrap n starts a new row after n frames of a clip, so a long clip is one block of rows. --frames keeps only those frame positions of each clip (a position past a clip's end is left empty). --crop keeps a
// window in whole cell pixels. The pivot mark is clipped to that window.
//
// --role glow reads the glow sheet (<name>-glow.png) of the atlas and draws only its lit (non-black) texels.
// The numbers on a sheet's edge are not drawn: rows follow the manifest's clip order, columns the frame order.
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { decodePng, encodePng } from './post.mjs';

const argv = process.argv.slice(2);
const opt = (k, d) => { const i = argv.indexOf(`--${k}`); return i >= 0 ? argv[i + 1] : d; };
const [dir, name, out] = argv;
if (!dir || !name || !out) { console.error('usage: contact.mjs <atlas dir> <name> <out.png> [--role colour|normal|glow] [--scale n] [--bg rrggbb] [--clips a,b]'); process.exit(2); }
const role = opt('role', 'colour');
const scale = Number(opt('scale', 1));
const bg = Buffer.from(opt('bg', '303844'), 'hex');
const manifest = JSON.parse(readFileSync(join(resolve(dir), `${name}.json`), 'utf8'));
const want = opt('clips')?.split(',');
const clips = manifest.clips.filter((c) => !want || want.includes(c.name));
const { width: fw, height: fh } = manifest.cell;
const [cx, cy, cw, ch] = opt('crop')?.split(',').map(Number) ?? [0, 0, fw, fh];
if (![cx, cy, cw, ch].every(Number.isInteger) || cx < 0 || cy < 0 || cw < 1 || ch < 1 || cx + cw > fw || cy + ch > fh) {
  console.error(`contact: --crop must be x,y,w,h in whole texels inside the ${fw}x${fh} cell`);
  process.exit(2);
}
const file = (p) => (role === 'glow' ? p.glow?.file : p[role].file);
const pages = manifest.pages.map((p) => {
  const f = file(p);
  if (!f || !existsSync(join(resolve(dir), f))) { console.error(`contact: the atlas has no ${role} sheet for page ${p.index}`); process.exit(1); }
  return decodePng(readFileSync(join(resolve(dir), f)));
});
const picks = opt('frames')?.split(',').map(Number);
const ks = (c) => picks ?? Array.from({ length: c.count }, (_, k) => k);
const wrap = opt('wrap') ? Number(opt('wrap')) : Math.max(...clips.map((c) => ks(c).length));
const cols = wrap;
const rowsOf = (c) => Math.ceil(ks(c).length / wrap);
const totalRows = clips.reduce((n, c) => n + rowsOf(c), 0);
const W = cols * cw * scale, H = totalRows * ch * scale;
const img = new Uint8Array(W * H * 4);
for (let i = 0; i < W * H; i++) { img.set([bg[0], bg[1], bg[2], 255], i * 4); }
const put = (x, y, rgb) => { if (x >= 0 && y >= 0 && x < W && y < H) img.set([rgb[0], rgb[1], rgb[2], 255], (y * W + x) * 4); };
let rowBase = 0;
clips.forEach((c) => {
  const list = ks(c);
  for (let i = 0; i < list.length; i++) {
    const col = i % wrap, row = rowBase + Math.floor(i / wrap);
    const k = list[i];
    if (k >= c.count) continue;
    const f = manifest.frames[c.first + k];
    const src = pages[f.page];
    const x0 = col * cw * scale, y0 = row * ch * scale;
    for (let y = 0; y < ch * scale; y++) for (let x = 0; x < cw * scale; x++) {
      const s = ((f.rect.y + cy + Math.floor(y / scale)) * src.width + f.rect.x + cx + Math.floor(x / scale)) * 4;
      if (src.data[s + 3] === 0) continue;
      if (role === 'glow' && src.data[s] + src.data[s + 1] + src.data[s + 2] === 0) continue;
      put(x0 + x, y0 + y, [src.data[s], src.data[s + 1], src.data[s + 2]]);
    }
    for (let x = 0; x < cw * scale; x++) { put(x0 + x, y0, [70, 80, 96]); put(x0 + x, y0 + ch * scale - 1, [70, 80, 96]); }
    for (let y = 0; y < ch * scale; y++) { put(x0, y0 + y, [70, 80, 96]); put(x0 + cw * scale - 1, y0 + y, [70, 80, 96]); }
    const mark = (x, y) => { if (x >= 0 && y >= 0 && x < cw * scale && y < ch * scale) put(x0 + x, y0 + y, [255, 255, 0]); };
    const px = Math.round((f.pivot.x - cx) * scale), py = Math.round((f.pivot.y - cy) * scale);
    for (let d = -1; d <= 1; d++) mark(px + d, py);
    mark(px, py - 1);
    mark(px, py + 1);
  }
  rowBase += rowsOf(c);
});
writeFileSync(resolve(out), encodePng(W, H, img));
console.log(`${out}: ${clips.length} clip(s), ${totalRows} row(s), ${cols} column(s), ${W}x${H}`);
