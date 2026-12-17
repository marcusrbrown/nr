// Tests of the glow mask pass (recipe render.glow): the blade as white and every other mesh as black through per-object
// materials, packed as a fourth sheet role with the colour sheet's rects, and nothing changing for recipes that do not ask for it.
//
//   node --test tools/render/tests/glow-mask.mjs        artifacts under out/render-test-glow/ (OUT=<dir> to move them)
//
// Needs deps/blender (scripts/fetch-deps.sh) and the staged kits (tools/render/fetch-kits.sh).
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { PostError, decodePng, encodePng, postProcess, validateRecipe, verifyLayout, verifyRects } from '../post.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
const OUT = resolve(process.env.OUT ?? join(ROOT, 'out/render-test-glow'));
const BLENDER = join(ROOT, 'deps/blender/Blender.app/Contents/MacOS/Blender');
const RENDER = join(ROOT, 'tools/render');
const ATLASES = join(ROOT, 'games/nr/assets/atlases');
const sha256 = (b) => createHash('sha256').update(b).digest('hex');
const json = (p) => JSON.parse(readFileSync(p, 'utf8'));
const recipePath = (name) => join(RENDER, `recipes/${name}.json`);
const hex = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
const near = (px, rgb, tol = 2) => rgb.every((v, i) => Math.abs(px[i] - v) <= tol);
const texel = (img, x, y) => img.data.subarray((y * img.width + x) * 4, (y * img.width + x) * 4 + 4);

rmSync(OUT, { recursive: true, force: true });
mkdirSync(OUT, { recursive: true });

function render(recipeFile, outDir) {
  const r = spawnSync(BLENDER, ['--background', '--factory-startup', '--python-exit-code', '1', '--python', join(RENDER, 'nr_render.py'), '--', '--recipe', recipeFile, '--out', outDir, '--kits', join(ROOT, 'deps/kits')], { encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 });
  return { status: r.status, log: `${r.stdout}${r.stderr}` };
}

function pipeline(label, recipeFile) {
  const dir = join(OUT, label);
  mkdirSync(dir, { recursive: true });
  const r = render(recipeFile, join(dir, 'raw'));
  assert.equal(r.status, 0, r.log.slice(-2500));
  const manifest = postProcess({ recipePath: recipeFile, rawDir: join(dir, 'raw'), outDir: join(dir, 'atlas') });
  return { dir, manifest, atlas: join(dir, 'atlas'), done: json(join(dir, 'raw/done.json')) };
}

/** Per frame of an atlas on disk: the colour and glow texels of its rect, as arrays of [x, y, colour RGBA, glow RGBA]. */
function* texels(dir, name) {
  const m = json(join(dir, `${name}.json`));
  const sheets = m.pages.map((p) => ({ colour: decodePng(readFileSync(join(dir, p.colour.file))), glow: decodePng(readFileSync(join(dir, p.glow.file))) }));
  for (const f of m.frames) {
    const { colour, glow } = sheets[f.page];
    for (let y = 0; y < f.rect.h; y++) for (let x = 0; x < f.rect.w; x++) yield { frame: f, x, y, c: texel(colour, f.rect.x + x, f.rect.y + y), g: texel(glow, f.rect.x + x, f.rect.y + y) };
  }
}

/** The manifest without the raw normal-pass payload hashes. Blender's normal pass is not reproducible to the last bit: about one run in
 * five, one channel of one supersampled texel of one frame differs by 1/255 (a float rounding tie; measured on the committed hero and
 * heavy recipes with the unmodified renderer, single- and multi-threaded). The downsample absorbs it: every sheet hash is identical. */
const stable = (m) => ({ ...m, inputs: m.inputs.map(({ normalSha256, ...rest }) => rest) });

let first = null;

test('the glow recipes validate, and render.glow must be a boolean', () => {
  for (const n of ['glow-control', 'blade']) assert.deepEqual(validateRecipe(json(recipePath(n))), [], n);
  const bad = json(recipePath('glow-control'));
  bad.render.glow = 'yes';
  assert.ok(validateRecipe(bad).some((e) => /render\.glow/.test(e)));
  const part = json(recipePath('glow-control'));
  part.model.parts[1].glow = 1;
  assert.ok(validateRecipe(part).some((e) => /glow/.test(e)));
});

test('control: the blade is white, a hand across it is black, everything else is black, and two runs hash the same', () => {
  const rp = recipePath('glow-control');
  const a = pipeline('control-a', rp);
  const b = pipeline('control-b', rp);
  first = a;
  assert.deepEqual(stable(a.manifest).inputs, stable(b.manifest).inputs);
  assert.ok(a.manifest.inputs.every((i) => /^[0-9a-f]{64}$/.test(i.glowSha256)), 'raw glow frames are hashed');
  assert.deepEqual(a.manifest.pages.map((p) => p.glow.pixelsSha256), b.manifest.pages.map((p) => p.glow.pixelsSha256));
  assert.equal(sha256(readFileSync(join(a.atlas, 'glow-control-glow.png'))), sha256(readFileSync(join(b.atlas, 'glow-control-glow.png'))));
  assert.deepEqual(stable(a.manifest), stable(b.manifest));
  assert.equal(a.manifest.pages[0].glow.file, 'glow-control-glow.png');
  verifyLayout(a.manifest, a.atlas);
  verifyRects(a.manifest, a.atlas);

  const blade = hex('#ff8800'), hand = hex('#f2c9a0');
  const stats = { white: 0, bladeColour: 0, handBlack: 0, outside: 0, handInBladeBox: 0 };
  const byFrame = new Map();
  for (const t of texels(a.atlas, 'glow-control')) {
    if (t.c[3] === 0) {
      assert.deepEqual([...t.g], [0, 0, 0, 0], `frame ${t.frame.index} (${t.x}, ${t.y}): a transparent texel is (0, 0, 0, 0) in the mask`);
      continue;
    }
    const white = t.g[0] === 255 && t.g[1] === 255 && t.g[2] === 255;
    const black = t.g[0] === 0 && t.g[1] === 0 && t.g[2] === 0;
    assert.ok(white || black, `frame ${t.frame.index} (${t.x}, ${t.y}): mask ${[...t.g]} is neither white nor black`);
    assert.equal(t.g[3], 255);
    const isBlade = near(t.c, blade);
    assert.equal(white, isBlade, `frame ${t.frame.index} (${t.x}, ${t.y}): colour ${[...t.c]} but mask ${[...t.g]}`);
    if (white) stats.white++;
    if (isBlade) stats.bladeColour++;
    if (near(t.c, hand)) {
      const f = byFrame.get(t.frame.index) ?? { hand: [], blade: [] };
      f.hand.push([t.x, t.y]);
      byFrame.set(t.frame.index, f);
      assert.ok(black, `frame ${t.frame.index} (${t.x}, ${t.y}): the hand is black in the mask`);
      stats.handBlack++;
    }
    if (isBlade) { const f = byFrame.get(t.frame.index) ?? { hand: [], blade: [] }; f.blade.push([t.x, t.y]); byFrame.set(t.frame.index, f); }
  }
  for (const [i, f] of byFrame) {
    if (!f.blade.length || !f.hand.length) continue;
    const ys = f.blade.map(([, y]) => y), xs = f.blade.map(([x]) => x);
    const [top, bottom, left, right] = [Math.min(...ys), Math.max(...ys), Math.min(...xs), Math.max(...xs)];
    const crossing = f.hand.filter(([x, y]) => x >= left && x <= right && y > top && y < bottom);
    assert.ok(crossing.length > 20, `frame ${i}: ${crossing.length} hand texels lie across the blade's box (${left}-${right}, ${top}-${bottom})`);
    stats.handInBladeBox += crossing.length;
    assert.ok(f.blade.some(([, y]) => y < Math.min(...crossing.map(([, cy]) => cy))), `frame ${i}: blade shows above the hand`);
    assert.ok(f.blade.some(([, y]) => y > Math.max(...crossing.map(([, cy]) => cy))), `frame ${i}: blade shows below the hand`);
  }
  assert.ok(stats.white > 400 && stats.white === stats.bladeColour, JSON.stringify(stats));
  assert.ok(stats.handBlack > 100 && stats.handInBladeBox > 40, JSON.stringify(stats));
  const empty = a.manifest.frames.find((f) => f.empty);
  assert.equal(empty?.index, 2, 'the hidden frame is empty in every role');
  writeFileSync(join(OUT, 'control-stats.json'), `${JSON.stringify({ recipe: 'tools/render/recipes/glow-control.json', ...stats, glowPixelsSha256: a.manifest.pages[0].glow.pixelsSha256 }, null, 2)}\n`);
});

test('the mask follows the marking, not the draw order: the same scene with the hand marked glow lights the hand', () => {
  assert.ok(first, 'needs the control run above');
  const dir = join(OUT, 'hand-glow');
  mkdirSync(join(dir, 'recipes'), { recursive: true });
  const r = json(recipePath('glow-control'));
  r.name = 'glow-hand';
  r.model.parts[2].glow = true;
  const rp = join(dir, 'recipes/glow-hand.json');
  writeFileSync(rp, `${JSON.stringify(r, null, 2)}\n`);
  const p = pipeline('hand-glow', rp);
  let lit = 0, handLit = 0;
  for (const t of texels(p.atlas, 'glow-hand')) {
    if (t.c[3] === 0) continue;
    if (t.g[0] === 255) lit++;
    if (near(t.c, hex('#f2c9a0')) && t.g[0] === 255) handLit++;
  }
  assert.ok(handLit > 100, `${handLit} hand texels lit when the hand is marked glow`);
  assert.ok(lit > handLit);
});

test('blade atlas: the white texels of the glow sheet are exactly the blade-coloured texels of the colour sheet', () => {
  const m = json(join(ATLASES, 'blade.json'));
  assert.ok(m.pages.every((p) => p.glow?.file), 'the installed atlas has a glow sheet per page');
  const bladeColour = hex(json(join(RENDER, 'profiles/blade.json')).palette.blade);
  let white = 0, frames = new Set();
  for (const t of texels(ATLASES, 'blade')) {
    if (t.c[3] === 0) { assert.deepEqual([...t.g], [0, 0, 0, 0]); continue; }
    const isWhite = t.g[0] === 255 && t.g[1] === 255 && t.g[2] === 255;
    assert.ok(isWhite || (t.g[0] | t.g[1] | t.g[2]) === 0, `frame ${t.frame.index}: mask ${[...t.g]}`);
    assert.equal(isWhite, near(t.c, bladeColour), `frame ${t.frame.index} (${t.x}, ${t.y}): colour ${[...t.c]}, mask ${[...t.g]}`);
    if (isWhite) { white++; frames.add(t.frame.index); }
  }
  const dark = m.frames.filter((f) => !frames.has(f.index)).map((f) => `${f.clip}:${f.clipFrame}`);
  assert.deepEqual(dark, ['hit3:5'], 'the blade is lit in every frame but the one the lunge hides behind her torso');
  assert.ok(white > m.frames.length * 60, `${white} lit texels`);
});

test('a glow rect that differs from its colour rect, or a lit texel outside the opaque ones, fails naming the frame', () => {
  assert.ok(first, 'needs the control run above');
  const dir = join(OUT, 'glow-mismatch');
  rmSync(dir, { recursive: true, force: true });
  cpSync(first.atlas, dir, { recursive: true });
  const man = json(join(dir, 'glow-control.json'));
  const messages = [];
  const g = decodePng(readFileSync(join(dir, 'glow-control-glow.png')));
  const [from, to] = [man.frames[2].rect, man.frames[1].rect]; // the empty frame's rect over frame 1's
  for (let y = 0; y < to.h; y++) g.data.copyWithin(((to.y + y) * g.width + to.x) * 4, ((from.y + y) * g.width + from.x) * 4, ((from.y + y) * g.width + from.x + to.w) * 4);
  writeFileSync(join(dir, 'glow-control-glow.png'), encodePng(g.width, g.height, g.data));
  assert.throws(() => verifyRects(man, dir), (e) => { messages.push(e.message); return e instanceof PostError && /^frame 1 \(idle 1\): the glow sheet's rect differs from the colour sheet's at texel \(\d+, \d+\): alpha 0 against 255/.test(e.message); });

  cpSync(first.atlas, dir, { recursive: true });
  const lit = decodePng(readFileSync(join(dir, 'glow-control-glow.png')));
  const f2 = man.frames[2].rect;
  lit.data.set([255, 255, 255, 0], ((f2.y + 5) * lit.width + f2.x + 5) * 4);
  writeFileSync(join(dir, 'glow-control-glow.png'), encodePng(lit.width, lit.height, lit.data));
  assert.throws(() => verifyRects(man, dir), (e) => { messages.push(e.message); return e instanceof PostError && /^frame 2 \(idle 2\): the glow sheet is lit at texel \(5, 5\) outside the colour sheet's opaque texels/.test(e.message); });

  cpSync(first.atlas, dir, { recursive: true });
  const small = decodePng(readFileSync(join(dir, 'glow-control-glow.png')));
  writeFileSync(join(dir, 'glow-control-glow.png'), encodePng(small.width, small.height - 1, small.data.subarray(0, small.width * (small.height - 1) * 4)));
  assert.throws(() => verifyLayout(man, dir), (e) => { messages.push(e.message); return /glow sheet \d+x\d+ differ/.test(e.message); });
  writeFileSync(join(OUT, 'glow-mismatch.txt'), `${messages.map((m) => `fails: ${m}`).join('\n')}\n`);
});

test('render.glow without a glow object exits 12, and a recipe without render.glow writes no glow output', () => {
  const dir = join(OUT, 'no-glow-object');
  mkdirSync(dir, { recursive: true });
  const r = json(recipePath('glow-control'));
  r.model.parts[1].glow = false;
  const rp = join(dir, 'recipe.json');
  writeFileSync(rp, JSON.stringify(r));
  const run = render(rp, join(dir, 'raw'));
  assert.equal(run.status, 12, run.log.slice(-800));
  assert.match(run.log, /render\.glow is true but no part or attachment is marked glow/);
  assert.equal(existsSync(join(dir, 'raw')) || existsSync(join(dir, 'raw.partial')), false);

  const off = json(recipePath('glow-control'));
  off.name = 'glow-off';
  delete off.render.glow;
  const op = join(dir, 'off.json');
  writeFileSync(op, JSON.stringify(off));
  const p = pipeline('glow-off', op);
  assert.equal(existsSync(join(p.dir, 'raw/glow')), false);
  assert.ok(p.done.frames.every((f) => !('glowSha256' in f)));
  assert.ok(p.manifest.pages.every((pg) => !('glow' in pg)));
  assert.ok(p.manifest.inputs.every((i) => !('glowSha256' in i)));
  assert.deepEqual(readdirNames(p.atlas), ['glow-off-n.png', 'glow-off.json', 'glow-off.png']);
  // the colour and normal sheets do not depend on the mask pass
  assert.deepEqual(p.manifest.pages.map((pg) => [pg.colour.pixelsSha256, pg.normal.pixelsSha256]), first.manifest.pages.map((pg) => [pg.colour.pixelsSha256, pg.normal.pixelsSha256]));
});

function readdirNames(dir) {
  return spawnSync('ls', [dir], { encoding: 'utf8' }).stdout.split('\n').filter(Boolean).sort();
}

test('the brawler, her second-player sheet, the grunt and the heavy render byte-identical to the committed atlases', () => {
  // none of these recipes requests a glow role: every sheet is compared byte for byte, and every manifest field except the raw
  // normal-pass hashes (see `stable`) is compared as parsed JSON.
  const compared = [];
  for (const name of ['hero', 'hero-p2', 'grunt', 'heavy']) {
    const p = pipeline(`existing-${name}`, recipePath(name));
    const files = readdirNames(p.atlas);
    assert.ok(files.every((f) => !f.endsWith('-glow.png')), `${name}: no glow sheet`);
    for (const f of files) {
      if (f === `${name}.json`) continue;
      const committedFile = f === 'hero-p2-n.png' ? 'hero-n.png' : f; // the second player's colour sheet shares the brawler's normal sheet
      assert.equal(sha256(readFileSync(join(p.atlas, f))), sha256(readFileSync(join(ATLASES, committedFile))), `${f} differs from the committed ${committedFile}`);
      compared.push(committedFile);
    }
    assert.deepEqual(stable(p.manifest), stable(json(join(ATLASES, `${name}.json`))), `${name}.json differs from the committed manifest`);
    compared.push(`${name}.json`);
  }
  writeFileSync(join(OUT, 'existing-atlases.txt'), `${[...new Set(compared)].map((f) => `${sha256(readFileSync(join(ATLASES, f)))}  ${f}`).join('\n')}\n`);
});
