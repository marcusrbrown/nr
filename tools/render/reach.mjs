#!/usr/bin/env node
// Silhouette extents of an atlas: per clip, how far the opaque texels of any frame reach from the pivot, in world units.
//
//   node tools/render/reach.mjs <atlas dir> <name> [--ppu 64] [--out <file.json>]
//
// right and left are the reach to the right and to the left of the pivot (a plane facing left is the frame mirrored about
// the pivot, so the camera allowance needs the larger of the two); up and down are the reach above and below it. Units are
// texels / ppu, the same arithmetic as games/nr/tests/reach-check.mjs (ppu 64 is one world unit at the render camera).
// edgeMargin is the smallest distance in texels from an opaque texel to the frame's edge, over the clip.
//
// The record is deterministic: it depends on the colour sheet and the manifest only.
import { readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { decodePng } from './post.mjs';

/** The per-clip reach record of an atlas on disk. */
export function reachRecord(dir, name, ppu = 64) {
  const manifest = JSON.parse(readFileSync(join(resolve(dir), `${name}.json`), 'utf8'));
  const sheets = manifest.pages.map((p) => decodePng(readFileSync(join(resolve(dir), p.colour.file))));
  const round = (v) => Math.round(v * 1000) / 1000;
  const clips = manifest.clips.map((c) => {
    const r = { clip: c.name, frames: c.count, right: 0, rightFrame: -1, left: 0, leftFrame: -1, up: 0, upFrame: -1, down: -Infinity, downFrame: -1, edgeMargin: Infinity, edgeMarginFrame: -1 };
    for (let k = 0; k < c.count; k++) {
      const f = manifest.frames[c.first + k];
      const sheet = sheets[f.page];
      let lo = Infinity, hi = -Infinity, top = Infinity, bottom = -Infinity;
      for (let v = 0; v < f.rect.h; v++) {
        for (let u = 0; u < f.rect.w; u++) {
          if (sheet.data[((f.rect.y + v) * sheet.width + f.rect.x + u) * 4 + 3] !== 255) continue;
          lo = Math.min(lo, u); hi = Math.max(hi, u); top = Math.min(top, v); bottom = Math.max(bottom, v);
        }
      }
      if (hi < 0) continue; // an empty frame
      const right = (hi + 1 - f.pivot.x) / ppu, left = (f.pivot.x - lo) / ppu, up = (f.pivot.y - top) / ppu, down = (bottom + 1 - f.pivot.y) / ppu;
      if (right > r.right) { r.right = right; r.rightFrame = k; }
      if (left > r.left) { r.left = left; r.leftFrame = k; }
      if (up > r.up) { r.up = up; r.upFrame = k; }
      if (down > r.down) { r.down = down; r.downFrame = k; }
      const margin = Math.min(lo, top, f.rect.w - 1 - hi, f.rect.h - 1 - bottom);
      if (margin < r.edgeMargin) { r.edgeMargin = margin; r.edgeMarginFrame = k; }
    }
    if (r.downFrame < 0) throw new Error(`reach: clip "${c.name}" of atlas "${name}" has no opaque texel in any of its ${c.count} frame(s)`);
    const side = r.right >= r.left ? 'right' : 'left';
    return {
      clip: r.clip, frames: r.frames,
      widest: round(Math.max(r.right, r.left)), widestSide: side, widestFrame: side === 'right' ? r.rightFrame : r.leftFrame,
      right: round(r.right), rightFrame: r.rightFrame, left: round(r.left), leftFrame: r.leftFrame,
      up: round(r.up), upFrame: r.upFrame, down: round(r.down), downFrame: r.downFrame,
      edgeMargin: r.edgeMargin, edgeMarginFrame: r.edgeMarginFrame,
    };
  });
  const widest = clips.reduce((w, c) => (c.widest > w.widest ? c : w), clips[0]);
  return {
    schema: 1, atlas: name, cell: manifest.cell, ppu, unit: 'world units from the pivot (texels / ppu)',
    widest: { clip: widest.clip, frame: widest.widestFrame, side: widest.widestSide, units: widest.widest },
    clips,
  };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const argv = process.argv.slice(2);
  const opt = (k, d) => { const i = argv.indexOf(`--${k}`); return i >= 0 ? argv[i + 1] : d; };
  const [dir, name] = argv;
  if (!dir || !name) { console.error('usage: reach.mjs <atlas dir> <name> [--ppu 64] [--out file.json]'); process.exit(2); }
  let rec;
  try { rec = reachRecord(dir, name, Number(opt('ppu', 64))); } catch (e) { console.error(e.message); process.exit(1); }
  for (const c of rec.clips) console.log(`${c.clip.padEnd(20)} widest ${c.widest.toFixed(3)} (${c.widestSide}, frame ${c.widestFrame})  right ${c.right.toFixed(3)} left ${c.left.toFixed(3)}  up ${c.up.toFixed(3)} down ${c.down.toFixed(3)}  edge ${c.edgeMargin}px`);
  console.log(`widest: ${rec.widest.units} units (${rec.widest.clip}, frame ${rec.widest.frame}, ${rec.widest.side})`);
  if (opt('out')) { writeFileSync(resolve(opt('out')), `${JSON.stringify(rec, null, 2)}\n`); console.log(`wrote ${opt('out')}`); }
}
