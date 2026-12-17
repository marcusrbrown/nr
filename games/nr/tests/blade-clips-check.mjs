#!/usr/bin/env node
// Focused checks of blade render integration data: state mapping, clip/frame layout, pivots, accents, and installed pages.
//
//   node games/nr/tests/blade-clips-check.mjs [--out <dir>]
//
// Exit status 1 when checks fail. No Blender, GPU or network needed.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { decodePng } from '../../../tools/render/post.mjs';
import { ROOT } from './look-lib.mjs';

const argv = process.argv.slice(2);
const opt = (k) => { const i = argv.indexOf(`--${k}`); return i >= 0 ? argv[i + 1] : undefined; };
const OUT = resolve(opt('out') ?? join(ROOT, 'out/refresh/blade-clips-check'));
mkdirSync(OUT, { recursive: true });

const ATLAS = join(ROOT, 'games/nr/assets/atlases');
const json = (p) => JSON.parse(readFileSync(p, 'utf8'));
const blade = json(join(ATLAS, 'blade.json'));
const bladeP2 = json(join(ATLAS, 'blade-p2.json'));
const animC = readFileSync(join(ROOT, 'games/nr/anim.c'), 'utf8');
const animH = readFileSync(join(ROOT, 'games/nr/anim.h'), 'utf8');
const uiC = readFileSync(join(ROOT, 'games/nr/ui.c'), 'utf8');

const results = [];
const check = (name, ok, detail) => { results.push({ name, ok: Boolean(ok), detail }); console.log(`${ok ? 'PASS' : 'FAIL'} ${name}: ${detail}`); };

const hud = (name) => {
  const m = uiC.match(new RegExp(`#define ${name} cw_rgba\\(([0-9.]+)f, ([0-9.]+)f, ([0-9.]+)f`));
  return m ? m.slice(1, 4).map((v) => Math.round(parseFloat(v) * 255)) : null;
};
const PINK = hud('PINK');
const CYAN = hud('CYAN');

const table = [...animC.matchAll(/\[NR_BLADE_([A-Z0-9_]+)\]\s*=\s*\{\s*"([a-z0-9_]+)",\s*(true|false)\s*\}/g)].map((m) => ({ id: m[1], name: m[2], gap: m[3] === 'true' }));
const enumIds = [...(animH.match(/typedef enum \{([\s\S]*?)NR_BLADE_CLIP_COUNT\s*\} nr_blade_clip;/)?.[1] ?? '').matchAll(/NR_BLADE_([A-Z0-9_]+)/g)].map((m) => m[1]);
check('state mappings: blade table matches blade atlas clip names (no gaps)', table.length === blade.clips.length && table.every((t) => !t.gap) &&
  JSON.stringify(table.map((t) => t.name)) === JSON.stringify(blade.clips.map((c) => c.name)), `${table.length} table slots, ${blade.clips.length} atlas clips`);
check('state mappings: blade enum ids match blade table ids', JSON.stringify(enumIds) === JSON.stringify(table.map((t) => t.id)), `${enumIds.length} enum ids`);

check('pages: blade atlas installs exactly two page sets with glow', blade.pages.length === 2 &&
  blade.pages.every((p) => p.glow?.file && existsSync(join(ATLAS, p.colour.file)) && existsSync(join(ATLAS, p.normal.file)) && existsSync(join(ATLAS, p.glow.file))),
  blade.pages.map((p) => `p${p.index}: ${p.colour.file}, ${p.normal.file}, ${p.glow?.file ?? 'no-glow'}`).join(' | '));
check('pages: blade-p2 installs exactly two colour pages', bladeP2.pages.length === 2 &&
  bladeP2.pages.every((p) => existsSync(join(ATLAS, p.colour.file))), bladeP2.pages.map((p) => `p${p.index}: ${p.colour.file}`).join(' | '));

let contiguous = true;
let allFramesPresent = true;
let pivotsInside = true;
let next = 0;
const pageUse = new Set();
for (const c of blade.clips) {
  if (c.count < 4 || c.first !== next) contiguous = false;
  for (let k = 0; k < c.count; k++) {
    const fi = c.first + k;
    const f = blade.frames[fi];
    if (!f || f.index !== fi || f.clip !== c.name || f.clipFrame !== k) allFramesPresent = false;
    if (!f || !(f.pivot.x >= 0 && f.pivot.x <= blade.cell.width && f.pivot.y >= 0 && f.pivot.y <= blade.cell.height)) pivotsInside = false;
    if (f) pageUse.add(f.page);
  }
  next = c.first + c.count;
}
check('clips: every blade clip has >=4 frames and frame ranges are contiguous', contiguous, `${blade.clips.length} clips, ${blade.frames.length} frames`);
check('frames: blade frame metadata matches clip order', allFramesPresent && next === blade.frames.length, `${next} of ${blade.frames.length} frames covered`);
check('pivots: every blade frame pivot is inside cell bounds', pivotsInside, `cell ${blade.cell.width}x${blade.cell.height}, used pages [${[...pageUse].sort((a, b) => a - b).join(', ')}]`);

const sameGeom = JSON.stringify({ cell: blade.cell, supersample: blade.supersample, frames: blade.frames, clips: blade.clips }) ===
  JSON.stringify({ cell: bladeP2.cell, supersample: bladeP2.supersample, frames: bladeP2.frames, clips: bladeP2.clips });
check('variant geometry: blade-p2 manifest matches blade cell/frames/clips', sameGeom, `${blade.frames.length} frames, ${blade.clips.length} clips`);

const pages = blade.pages.map((p) => decodePng(readFileSync(join(ATLAS, p.colour.file))));
const pagesP2 = bladeP2.pages.map((p) => decodePng(readFileSync(join(ATLAS, p.colour.file))));
let alphaDiff = 0, opaque = 0, opaqueDiff = 0, transparentDiff = 0;
const pairs = new Map();
for (let p = 0; p < blade.pages.length; p++) {
  const a = pages[p], b = pagesP2[p];
  if (a.width !== b.width || a.height !== b.height) {
    alphaDiff++;
    continue;
  }
  for (let i = 0; i < a.width * a.height; i++) {
    const o = i * 4;
    if (a.data[o + 3] === 255) opaque++;
    if (a.data[o + 3] !== b.data[o + 3]) alphaDiff++;
    if (a.data[o] === b.data[o] && a.data[o + 1] === b.data[o + 1] && a.data[o + 2] === b.data[o + 2]) continue;
    const k = `${a.data[o]},${a.data[o + 1]},${a.data[o + 2]}>${b.data[o]},${b.data[o + 1]},${b.data[o + 2]}`;
    pairs.set(k, (pairs.get(k) ?? 0) + 1);
    if (a.data[o + 3] === 255) opaqueDiff++; else transparentDiff++;
  }
}
const pairRows = [...pairs.entries()].sort((x, y) => y[1] - x[1]);
const pinkCyanPair = PINK && CYAN ? `${PINK.join(',')}>${CYAN.join(',')}` : '';
check('accents: blade and blade-p2 alpha match exactly', alphaDiff === 0, `${alphaDiff} texels differ in alpha`);
check('accents: blade->blade-p2 colour remap is exactly two pairs', pairRows.length === 2, pairRows.map(([k, n]) => `${k} x${n}`).join('; '));
check('accents: HUD PINK->CYAN pair exists in remap', pairRows.some(([k]) => k === pinkCyanPair), pairRows.map(([k]) => k).join(', '));
check('accents: opaque remap share is substantial', opaqueDiff / Math.max(opaque, 1) > 0.20, `${(100 * opaqueDiff / Math.max(opaque, 1)).toFixed(2)}% opaque remap, ${transparentDiff} transparent remap texels`);

check('shared normal hashes: blade-p2 manifest reuses blade normal page hashes',
  blade.pages.length === bladeP2.pages.length && blade.pages.every((p, i) => p.normal.pixelsSha256 === bladeP2.pages[i].normal.pixelsSha256),
  blade.pages.map((p, i) => `p${i}: ${p.normal.pixelsSha256.slice(0, 10)} vs ${bladeP2.pages[i].normal.pixelsSha256.slice(0, 10)}`).join(' | '));

const report = { results, pairs: pairRows, opaqueDiff, opaque, transparentDiff };
writeFileSync(join(OUT, 'blade-clips-check.json'), `${JSON.stringify(report, null, 2)}\n`);
writeFileSync(join(OUT, 'blade-clips-check.txt'), `${results.map((r) => `${r.ok ? 'PASS' : 'FAIL'} ${r.name}: ${r.detail}`).join('\n')}\n`);
process.exit(results.every((r) => r.ok) ? 0 : 1);
