// Tests of the blade fighter's render route: her profile and recipes, the sword attachment, the two accents, her full clip set
// with its frame ranges, the cell and the widest-frame record, and a two-run reproducibility check of the atlas.
//
//   node --test tools/render/tests/blade-profile.mjs        artifacts under out/render-test-blade/ (OUT=<dir> to move them)
//
// Needs deps/blender (scripts/fetch-deps.sh) and the staged kits (tools/render/fetch-kits.sh).
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { PROFILE_SCHEMA_PATH, PostError, decodePng, layoutFrames, postProcess, validateRecipe } from '../post.mjs';
import { reachRecord } from '../reach.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
const OUT = resolve(process.env.OUT ?? join(ROOT, 'out/render-test-blade'));
const BLENDER = join(ROOT, 'deps/blender/Blender.app/Contents/MacOS/Blender');
const RENDER = join(ROOT, 'tools/render');
const sha256 = (b) => createHash('sha256').update(b).digest('hex');
const json = (p) => JSON.parse(readFileSync(p, 'utf8'));
const profilePath = join(RENDER, 'profiles/blade.json');
const profile = json(profilePath);
const recipePath = (name) => join(RENDER, `recipes/${name}.json`);
const recipe = json(recipePath('blade'));
const recipeP2 = json(recipePath('blade-p2'));

rmSync(OUT, { recursive: true, force: true });
mkdirSync(OUT, { recursive: true });

function render(recipeFile, outDir) {
  const r = spawnSync(BLENDER, ['--background', '--factory-startup', '--python-exit-code', '1', '--python', join(RENDER, 'nr_render.py'), '--', '--recipe', recipeFile, '--out', outDir, '--kits', join(ROOT, 'deps/kits')], { encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 });
  return { status: r.status, log: `${r.stdout}${r.stderr}` };
}

/** Render a committed recipe (profile beside it) into <OUT>/<label> and post-process it. */
function pipeline(label, name) {
  const dir = join(OUT, label);
  mkdirSync(dir, { recursive: true });
  const r = render(recipePath(name), join(dir, 'raw'));
  assert.equal(r.status, 0, r.log.slice(-2500));
  const manifest = postProcess({ recipePath: recipePath(name), rawDir: join(dir, 'raw'), outDir: join(dir, 'atlas') });
  return { dir, manifest, atlas: join(dir, 'atlas'), done: json(join(dir, 'raw/done.json')) };
}

const sheet = (atlas, page) => decodePng(readFileSync(join(atlas, page)));
const texel = (img, x, y) => img.data.subarray((y * img.width + x) * 4, (y * img.width + x) * 4 + 4);
const hex = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
const near = (a, b, tol = 3) => a.every((v, i) => Math.abs(v - b[i]) <= tol);

/** The silhouette of one frame as a set of "x,y" offsets from its pivot. */
function silhouette(atlas, name, index = 0) {
  const m = json(join(atlas, `${name}.json`));
  const f = m.frames[index];
  const img = sheet(atlas, m.pages[f.page].colour.file);
  const set = new Set();
  let top = Infinity, bottom = -1;
  for (let y = 0; y < f.rect.h; y++) for (let x = 0; x < f.rect.w; x++) {
    if (texel(img, f.rect.x + x, f.rect.y + y)[3] !== 255) continue;
    set.add(`${Math.round(x - f.pivot.x)},${Math.round(y - f.pivot.y)}`);
    top = Math.min(top, y); bottom = Math.max(bottom, y);
  }
  return { set, height: bottom + 1 - top };
}

/** The manifest without the raw normal-pass payload hashes: Blender's normal pass differs by 1/255 in one channel of one texel about
 * one run in five (a float rounding tie, measured on the unmodified renderer); the sheets, which absorb it, are compared by pixel hash. */
const stable = (m) => ({ ...m, inputs: m.inputs.map(({ normalSha256, ...rest }) => rest) });

let a = null; // the first run of the blade recipe, reused below

test('the blade profile and recipes validate against their schemas', () => {
  assert.deepEqual(validateRecipe(profile, json(PROFILE_SCHEMA_PATH)), []);
  assert.deepEqual(validateRecipe(recipe), []);
  assert.deepEqual(validateRecipe(recipeP2), []);
  const bad = structuredClone(profile);
  bad.attachments[0].fit = 'no';
  assert.ok(validateRecipe(bad, json(PROFILE_SCHEMA_PATH)).length > 0, 'fit is a boolean');
});

test('every kit file the profile names is a CC0 kit file kits.json pins, and both recipes pin this profile', () => {
  const kits = json(join(RENDER, 'kits.json'));
  for (const ref of profile.kitFiles) {
    const kit = kits.kits.find((k) => k.id === ref.kit);
    assert.ok(kit, ref.kit);
    assert.equal(kit.licence.spdx, 'CC0-1.0');
    assert.equal(kit.files.find((f) => f.path === ref.path)?.sha256, ref.sha256, ref.path);
  }
  const used = [profile.models.body, ...profile.models.animations, ...profile.models.hair];
  for (const m of used) assert.ok(profile.kitFiles.some((r) => r.kit === m.kit && r.path === m.path), m.path);
  for (const r of [recipe, recipeP2]) assert.equal(r.model.profileSha256, sha256(readFileSync(profilePath)), `run: node tools/render/pin-profile.mjs tools/render/recipes/${r.name}.json`);
});

test('her body, hair and eyebrows are the pinned female files, and her hair is the buns', () => {
  assert.equal(profile.models.body.path, 'Superhero_Female_FullBody.gltf');
  assert.equal(profile.models.body.mesh, 'Superhero_Female');
  assert.deepEqual(profile.models.hair.map((h) => [h.path, h.mesh]), [['Hair_Buns.gltf', 'Hair_Buns'], ['Eyebrows_Female.gltf', 'Eyebrows_Female']]);
  assert.ok(!profile.kitFiles.some((r) => /Male|SimpleParted|Long/.test(r.path)), 'no brawler or grunt file');
});

test('the sword is five rigid primitives on hand_r, outside the height fit, with a blade of its own to colour and mask', () => {
  const sword = profile.attachments.filter((x) => ['hilt', 'pommel', 'guard', 'blade', 'blade-tip'].includes(x.id));
  assert.deepEqual(sword.map((x) => x.id), ['hilt', 'pommel', 'guard', 'blade', 'blade-tip']);
  for (const part of sword) {
    assert.equal(part.bone, 'hand_r', `${part.id}: the sword hand`);
    assert.equal(part.fit, false, `${part.id}: a held weapon does not set her height`);
  }
  assert.ok(profile.attachments.filter((x) => x.fit === false).every((x) => sword.includes(x)), 'only the sword is outside the fit');
  assert.equal(sword.find((x) => x.id === 'blade').color, 'blade');
  assert.equal(sword.find((x) => x.id === 'blade-tip').color, 'blade');
  assert.ok(!profile.attachments.some((x) => !sword.includes(x) && x.color === 'blade'), 'nothing but the blade has the blade colour');
  assert.ok('blade' in profile.palette);
  assert.equal(profile.body.handScale ?? 1, 1, 'the sword scales with its hand');
});

test('the second player recolours the accents and the blade, and only those', () => {
  assert.deepEqual(Object.keys(recipeP2.model.paletteOverride).sort(), ['blade', 'glove', 'hair', 'trim']);
  for (const k of Object.keys(recipeP2.model.paletteOverride)) assert.ok(k in profile.palette, k);
  assert.deepEqual({ hair: profile.palette.hair, trim: profile.palette.trim, glove: profile.palette.glove }, { hair: '#ff2bd6', trim: '#ff2bd6', glove: '#ff2bd6' }, 'player 1 is the HUD magenta');
  for (const k of ['hair', 'trim', 'glove']) assert.equal(recipeP2.model.paletteOverride[k], '#1fe8ff', 'player 2 is the HUD cyan');
  const { model: m1, name: n1, ...rest1 } = recipe;
  const { model: m2, name: n2, ...rest2 } = recipeP2;
  assert.equal(rest1.render.glow, true, 'player 1 renders the glow mask');
  assert.equal(rest2.render.glow, undefined, 'the mask is accent-neutral: player 2 has none of its own');
  delete rest1.render.glow;
  assert.deepEqual(rest1, rest2, 'the two recipes differ only in name, palette and the glow mask');
  assert.equal(m1.profile, m2.profile);
});

test('her planned frame set is counted against one atlas page at her cell, and both recipes render exactly that set', () => {
  const ready = Object.entries(profile.clips).filter(([, c]) => c.ready);
  assert.equal(ready.length, 15);
  for (const [name, c] of ready) assert.ok(c.proposal.frames >= 4, `${name}: ${c.proposal.frames} frames`);
  const frames = ready.reduce((n, [, c]) => n + c.proposal.frames, 0);
  assert.equal(frames, 113);
  for (const r of [recipe, recipeP2]) {
    assert.deepEqual(r.slots.map((s) => s.clip), ready.map(([n]) => n), `${r.name}: every ready clip once, in the profile's order`);
    for (const s of r.slots) {
      const c = profile.clips[s.clip];
      assert.deepEqual([s.frames, s.ms, s.loop ?? false, s.facing], [c.proposal.frames, c.proposal.ms, c.loop, 'east'], `${r.name} slot ${s.id}`);
    }
  }
  const { pages } = layoutFrames(frames, recipe.cell.width, recipe.cell.height, recipe.atlas.pageSize);
  assert.equal(pages.length, 2, `${frames} frames of ${recipe.cell.width}x${recipe.cell.height} do not fit one ${recipe.atlas.pageSize} page`);
  const audit = readFileSync(join(ROOT, 'docs/evidence/combat-slice/clip-audit.md'), 'utf8');
  assert.ok(audit.includes('## Page budget: blade'), 'the clip audit carries the page budget');
  assert.ok(audit.includes(`${frames} frames. **Does not fit one page: 2 pages (63 + 50 frames).**`), 'the clip audit states the same count');
  assert.ok(audit.includes('**The sword hand is `hand_r`**'), 'the clip audit states the sword hand');
});

test('every clip names real actions of the audit with the audit status, and the sword clips are her armed ones', () => {
  const auditJson = join(ROOT, 'out/render/audit/clip-audit.json');
  if (!existsSync(auditJson)) assert.equal(spawnSync('bash', [join(RENDER, 'render-all.sh'), '--audit'], { encoding: 'utf8' }).status, 0);
  const actions = new Map(json(auditJson).files.flatMap((f) => f.actions.map((x) => [x.name, x])));
  const targets = json(join(RENDER, 'clip-targets.json')).characters.blade;
  for (const [name, clip] of Object.entries(profile.clips)) {
    assert.equal(clip.ready, true, `${name} is rendered`);
    for (const sg of clip.segments) {
      const x = actions.get(sg.action);
      assert.ok(x, `${name}: no action ${sg.action}`);
      for (const f of [sg.start, sg.end]) assert.ok(f >= x.start - 1e-6 && f <= x.end + 1e-6, `${name}: ${sg.action} frame ${f} outside ${x.start}-${x.end}`);
    }
    const t = targets.find((x) => x.slot === name);
    assert.ok(t, `clip-targets.json has no blade slot ${name}`);
    assert.equal(t.status, clip.status, `${name}: profile status differs from the audit table`);
    assert.deepEqual([...new Set(clip.segments.map((s) => s.action))], t.actions, `${name}: actions differ from the audit table`);
  }
  assert.equal(targets.length, Object.keys(profile.clips).length);
  const armed = ['idle', 'hit1', 'hit2', 'hit3', 'dash', 'guard'].flatMap((n) => profile.clips[n].segments.map((s) => s.action));
  assert.ok(armed.every((n) => n.startsWith('Sword_')), `armed clips: ${armed}`);
});

test('blade, all 15 clips: identical hashes on two runs, pivot on the ground, in the cell, green-up normals, frame ranges as planned', () => {
  a = pipeline('a', 'blade');
  const b = pipeline('b', 'blade');
  assert.deepEqual(stable(a.manifest).inputs, stable(b.manifest).inputs);
  assert.deepEqual(a.manifest.pages.map((p) => [p.colour.pixelsSha256, p.normal.pixelsSha256, p.glow?.pixelsSha256]), b.manifest.pages.map((p) => [p.colour.pixelsSha256, p.normal.pixelsSha256, p.glow?.pixelsSha256]));
  assert.deepEqual(stable(a.manifest), stable(b.manifest));
  for (const f of ['blade.png', 'blade-n.png', 'blade-glow.png', 'blade.1.png', 'blade.1-n.png', 'blade.1-glow.png']) assert.equal(sha256(readFileSync(join(a.atlas, f))), sha256(readFileSync(join(b.atlas, f))), `${f} differs between runs`);
  assert.deepEqual(a.manifest.clips.map((c) => [c.name, c.count, c.ms, c.loop]), recipe.slots.map((s) => [s.clip, s.frames, s.ms, s.loop]));
  let next = 0;
  for (const c of a.manifest.clips) { assert.equal(c.first, next, `${c.name} starts where the previous clip ends`); next += c.count; }
  assert.equal(next, 113);
  assert.equal(a.manifest.profile.sha256, recipe.model.profileSha256);
  assert.deepEqual(a.manifest.cell, { width: 272, height: 216 });
  assert.deepEqual(a.manifest.pages.map((p) => [p.width, p.height]), [[1904, 1944], [1904, 1728]], 'two pages: 63 frames, then 50');
  assert.deepEqual(a.manifest.frames.map((f) => f.page), a.manifest.frames.map((f) => (f.index < 63 ? 0 : 1)));
  assert.ok(a.done.profile.figure.heightPx > 127.9 && a.done.profile.figure.heightPx < 128.1, `fitted height ${a.done.profile.figure.heightPx}`);

  const sheets = a.manifest.pages.map((p) => ({ colour: sheet(a.atlas, p.colour.file), normal: sheet(a.atlas, p.normal.file) }));
  for (const f of a.manifest.frames) {
    assert.ok(Math.abs(f.pivot.x - 136) < 1e-3 && Math.abs(f.pivot.y - 196) < 1e-3, `frame ${f.index}: pivot ${JSON.stringify(f.pivot)}`);
    assert.equal(f.empty, false, `frame ${f.index} (${f.clip} ${f.clipFrame}) is not empty`);
    const { colour, normal } = sheets[f.page];
    let top = Infinity, bottom = -1, minX = Infinity, maxX = -1, g = 0, n = 0;
    for (let y = 0; y < f.rect.h; y++) for (let x = 0; x < f.rect.w; x++) {
      if (texel(colour, f.rect.x + x, f.rect.y + y)[3] !== 255) continue;
      top = Math.min(top, y); bottom = Math.max(bottom, y); minX = Math.min(minX, x); maxX = Math.max(maxX, x);
    }
    assert.ok(bottom + 1 >= f.pivot.y - 36 && bottom + 1 <= f.pivot.y + 24, `frame ${f.index} (${f.clip} ${f.clipFrame}): lowest row ${bottom + 1} vs ground ${f.pivot.y}`);
    assert.ok(minX >= 3 && maxX <= f.rect.w - 4 && top >= 3, `frame ${f.index} (${f.clip} ${f.clipFrame}): silhouette within 3 px of the cell edge`);
    if (!['idle', 'walk', 'run'].includes(f.clip)) continue;
    for (let y = top; y < top + 5; y++) for (let x = 0; x < f.rect.w; x++) {
      if (texel(colour, f.rect.x + x, f.rect.y + y)[3] !== 255) continue;
      g += texel(normal, f.rect.x + x, f.rect.y + y)[1]; n++;
    }
    assert.ok(n > 3 && g / n > 140, `frame ${f.index} (${f.clip}): the top of the head faces up, mean green ${g / n}`);
  }
  const heights = a.manifest.frames.filter((f) => f.clip === 'idle').map((f) => silhouette(a.atlas, 'blade', f.index).height);
  assert.ok(heights.every((h) => Math.abs(h - 128) <= 4), `idle silhouette heights ${heights}`);
});

// The one frame of her set in which the blade is entirely hidden: hit3's lunge swings the sword arm behind the torso (seen from the
// camera side, the far arm). Measured against the other frame counts of the clip (10 to 14): the pose spans a stretch of the action
// and the blade is hidden in at least one frame of every count, so the clip keeps its range and the frame is recorded here.
const BLADE_HIDDEN = new Set(['hit3:5']);

test('every clip renders its audit frame range and the sword is in her hand in each: the blade shows in every frame but the recorded one', () => {
  assert.ok(a, 'needs the run above');
  const audit = json(join(ROOT, 'out/render/audit/clip-audit.json'));
  const actions = new Map(audit.files.flatMap((f) => f.actions.map((x) => [x.name, x])));
  const colour = a.manifest.pages.map((p) => sheet(a.atlas, p.colour.file));
  const bladeColour = hex(profile.palette.blade);
  const range = [];
  for (const c of a.manifest.clips) {
    const clip = profile.clips[c.name];
    const total = clip.segments.reduce((n, sg) => n + Math.abs(sg.end - sg.start), 0);
    assert.ok(total > 0, c.name);
    for (const sg of clip.segments) assert.ok(actions.get(sg.action), `${c.name}: ${sg.action} is in the audit`);
    range.push(`${c.name} ${c.first}-${c.first + c.count - 1} (${clip.segments.map((sg) => `${sg.action} ${sg.start}-${sg.end}`).join(' + ')})`);
    for (let k = 0; k < c.count; k++) {
      const f = a.manifest.frames[c.first + k];
      let lit = 0;
      for (let y = 0; y < f.rect.h; y++) for (let x = 0; x < f.rect.w; x++) {
        const t = texel(colour[f.page], f.rect.x + x, f.rect.y + y);
        if (t[3] === 255 && near([...t.subarray(0, 3)], bladeColour)) lit++;
      }
      if (BLADE_HIDDEN.has(`${c.name}:${k}`)) { assert.equal(lit, 0, `${c.name} frame ${k} is the recorded hidden-blade frame`); continue; }
      assert.ok(lit > 20, `${c.name} frame ${k}: ${lit} blade texels; the sword is not in the frame`);
    }
  }
  writeFileSync(join(OUT, 'clip-ranges.txt'), `${range.join('\n')}\n`);
});

test('the widest-frame record is the one the atlas measures, and every clip\'s widest frame stays inside her cell', () => {
  assert.ok(a, 'needs the run above');
  const record = reachRecord(a.atlas, 'blade');
  const committed = json(join(ROOT, 'docs/evidence/blade-fighter/widest-frame.json'));
  assert.deepEqual(record, committed, 'run: node tools/render/reach.mjs games/nr/assets/atlases blade --out docs/evidence/blade-fighter/widest-frame.json');
  assert.deepEqual(record.clips.map((c) => c.clip), recipe.slots.map((s) => s.clip));
  const half = Math.min(a.manifest.frames[0].pivot.x, a.manifest.cell.width - a.manifest.frames[0].pivot.x) / record.ppu;
  for (const c of record.clips) {
    assert.ok(c.widest > 0 && c.widest < half, `${c.clip}: widest ${c.widest} units against the cell's ${half}`);
    assert.ok(c.edgeMargin >= 3, `${c.clip}: ${c.edgeMargin} px from the cell edge at frame ${c.edgeMarginFrame}`);
    assert.equal(c.widest, Math.max(c.right, c.left));
  }
  assert.equal(record.widest.units, Math.max(...record.clips.map((c) => c.widest)));
  assert.equal(record.widest.clip, 'special_dash');
});

test('her silhouette is not the brawler\'s: the idle frames overlap at an IoU below 0.7 when aligned on the pivot', () => {
  assert.ok(a, 'needs the run above');
  const hero = silhouette(join(ROOT, 'games/nr/assets/atlases'), 'hero', 0).set;
  const her = silhouette(a.atlas, 'blade', 0).set;
  let inter = 0;
  for (const k of her) if (hero.has(k)) inter++;
  const iou = inter / (hero.size + her.size - inter);
  writeFileSync(join(OUT, 'silhouette-iou.txt'), `hero idle 0 against blade idle 0, aligned on the pivot: IoU ${iou.toFixed(3)}\n`);
  assert.ok(iou < 0.7, `IoU ${iou}`);
});

test('blade-p2 differs from blade only in the accent and blade texels: same rects, alpha and normals', () => {
  assert.ok(a, 'needs the run above');
  const p2 = pipeline('p2', 'blade-p2');
  assert.deepEqual(p2.manifest.frames, a.manifest.frames);
  assert.deepEqual(p2.manifest.clips.map((c) => ({ ...c })), a.manifest.clips.map((c) => ({ ...c })));
  assert.deepEqual(p2.manifest.cell, a.manifest.cell);
  assert.deepEqual(p2.manifest.pages.map((p) => [p.width, p.height, p.normal.pixelsSha256]), a.manifest.pages.map((p) => [p.width, p.height, p.normal.pixelsSha256]), 'the normal sheet is the same');
  assert.ok(p2.manifest.pages.every((p) => !p.glow), 'the mask is accent-neutral: no glow sheet of its own');
  for (const k of [0, 1]) assert.notEqual(p2.manifest.pages[k].colour.pixelsSha256, a.manifest.pages[k].colour.pixelsSha256);

  const pairs = [['#ff2bd6', '#1fe8ff'], [profile.palette.blade, recipeP2.model.paletteOverride.blade]].map(([x, y]) => [hex(x), hex(y)]);
  const changed = [0, 0];
  let stray = 0;
  for (const k of [0, 1]) {
    const c1 = sheet(a.atlas, a.manifest.pages[k].colour.file), c2 = sheet(p2.atlas, p2.manifest.pages[k].colour.file);
    assert.deepEqual([c1.width, c1.height], [c2.width, c2.height]);
    for (let y = 0; y < c1.height; y++) for (let x = 0; x < c1.width; x++) {
      const t1 = texel(c1, x, y), t2 = texel(c2, x, y);
      assert.equal(t1[3], t2[3], `page ${k}: alpha differs at (${x}, ${y})`);
      if (t1[3] !== 255) continue;
      const same = t1[0] === t2[0] && t1[1] === t2[1] && t1[2] === t2[2];
      const j = pairs.findIndex(([from]) => near([...t1.subarray(0, 3)], from));
      if (j < 0) { assert.ok(same, `page ${k}: texel (${x}, ${y}) is not an accent or blade colour but differs: ${t1} against ${t2}`); continue; }
      assert.ok(near([...t2.subarray(0, 3)], pairs[j][1]), `page ${k}: texel (${x}, ${y}): ${t1} should be ${pairs[j][1]} in player 2, is ${t2}`);
      changed[j]++;
      if (near([...t2.subarray(0, 3)], pairs[j][0])) stray++;
    }
  }
  assert.equal(stray, 0, 'no player 1 accent is left in the player 2 sheet');
  assert.ok(changed[0] > 4000, `${changed[0]} accent texels changed`);
  assert.ok(changed[1] > 1000, `${changed[1]} blade texels changed`);
  writeFileSync(join(OUT, 'p2-diff.txt'), `accent texels recoloured ${changed[0]}, blade texels recoloured ${changed[1]}; alpha, rects and the normal sheet identical\n`);
});

test('a silhouette that leaves its cell fails naming the clip and the frame', () => {
  const dir = join(OUT, 'narrow');
  mkdirSync(join(dir, 'recipes'), { recursive: true });
  cpSync(join(RENDER, 'profiles'), join(dir, 'profiles'), { recursive: true });
  const narrow = structuredClone(recipe);
  narrow.name = 'blade-narrow';
  narrow.cell.width = 224; // the first slash reaches 1.89 units: 121 texels from the pivot, 9 more than half this cell
  narrow.slots = [{ id: 'hit1', clip: 'hit1', frames: 9, facing: 'east', ms: 60, loop: false }];
  const rp = join(dir, 'recipes/blade-narrow.json');
  writeFileSync(rp, `${JSON.stringify(narrow, null, 2)}\n`);
  const r = render(rp, join(dir, 'raw'));
  assert.equal(r.status, 0, r.log.slice(-1500));
  let message = '';
  assert.throws(() => postProcess({ recipePath: rp, rawDir: join(dir, 'raw'), outDir: join(dir, 'atlas') }), (e) => { message = e.message; return e instanceof PostError && /^frame \d+ \(hit1 \d+\): the silhouette comes within \d+ px of the cell edge, 3 px are required \(the cell is 224x216/.test(e.message); });
  assert.equal(existsSync(join(dir, 'atlas')), false, 'nothing was written');
  writeFileSync(join(OUT, 'edge-margin.txt'), `fails: ${message}\n`);

  const wide = structuredClone(narrow);
  wide.cell.width = 272;
  writeFileSync(rp, `${JSON.stringify(wide, null, 2)}\n`);
  rmSync(join(dir, 'raw'), { recursive: true, force: true });
  assert.equal(render(rp, join(dir, 'raw')).status, 0);
  assert.equal(postProcess({ recipePath: rp, rawDir: join(dir, 'raw'), outDir: join(dir, 'atlas') }).frames.length, 9, 'the same slash fits her cell');
});
