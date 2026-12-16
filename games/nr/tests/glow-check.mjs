#!/usr/bin/env node
// Run nr_blade through the tick 40 or inspect a saved frame and state with --shot and --state.
import { mkdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { ROOT, camera, lum, project, readImage, texelWorld } from './look-lib.mjs';
import { nativeWgpu } from './capture-lib.mjs';

const argv = process.argv.slice(2);
const opt = (k) => argv.includes(k) ? argv[argv.indexOf(k) + 1] : null;
const base = resolve(ROOT, 'out/blade/glow');
const SHOT = opt('--shot'), STATE = opt('--state');
if (!SHOT && !STATE) {
  const inputDir = resolve(ROOT, 'out/blade/input');
  mkdirSync(inputDir, { recursive: true });
  const run = nativeWgpu('nr_blade', base, 40, { input: 'games/nr/tests/input-blade.json', inputDir });
  if (run.status !== 0) throw run.error ?? new Error(run.stderr);
} else if (!SHOT || !STATE) throw new Error('Supply both --shot and --state');

const fail = (m) => { console.log(`FAIL ${m}`); process.exit(1); };
const pass = (m) => { console.log(`PASS ${m}`); process.exit(0); };

const st = JSON.parse(readFileSync(STATE ?? `${base}.json`, 'utf8'));
if (st['cw.three.missing'] !== 0) fail('missing shader state');
if (st['nr.phase'] !== 1 || st['nr.ticks'] !== 40) fail(`expected phase 1 tick 40, got phase ${st['nr.phase']} tick ${st['nr.ticks']}`);
if (!Array.isArray(st['nr.actor_hero']) || !Array.isArray(st['nr.actor_present']) || !Array.isArray(st['nr.glow_on']) || !Array.isArray(st['nr.glow_page'])) fail('missing actor/glow arrays');

const actor = [0, 1].find((i) => st['nr.actor_present'][i] === 1 && st['nr.actor_hero'][i] === 1);
if (actor == null) fail('no present blade actor in player slots');
if (st['nr.glow_on'][actor] !== 1) fail(`blade actor ${actor} has glow_off`);
if (!Array.isArray(st['nr.hero_pos']) || !Array.isArray(st['nr.actor_facing']) || !Array.isArray(st['nr.hero_frame'])) fail('missing position/facing/frame arrays');
if (!Number.isFinite(st['nr.hero_pos'][actor * 3]) || !Number.isFinite(st['nr.hero_pos'][actor * 3 + 2]) || Math.abs(st['nr.actor_facing'][actor]) !== 1) fail('invalid hero_pos or facing');

const atlas = resolve(ROOT, 'games/nr/assets/atlases');
const blade = JSON.parse(readFileSync(resolve(atlas, 'blade.json'), 'utf8'));
const frame = st['nr.hero_frame'][actor];
const fr = blade.frames[frame];
if (!fr) fail(`frame ${frame} out of range`);
if (st['nr.glow_page'][actor] !== fr.page) fail(`glow page mismatch: state ${st['nr.glow_page'][actor]} frame ${fr.page}`);

const col = readImage(resolve(atlas, blade.pages[fr.page].colour.file));
const glw = readImage(resolve(atlas, blade.pages[fr.page].glow.file));
if (col.w !== glw.w || col.h !== glw.h) fail('atlas colour/glow page size mismatch');
const shot = readImage(SHOT ?? `${base}.png`);
const cam = camera(st['nr.cam_x']);
const hero = { x: st['nr.hero_pos'][actor * 3], z: st['nr.hero_pos'][actor * 3 + 2] };
const flip = st['nr.actor_facing'][actor] < 0;

let bladeAll = 0, bladeVisible = 0, glowing = 0, bodyAll = 0, bodyNonBlack = 0;
for (let v = 0; v < fr.rect.h; v++) for (let u = 0; u < fr.rect.w; u++) {
  const o = ((fr.rect.y + v) * col.w + fr.rect.x + u) * 4;
  if (col.rgba[o + 3] !== 255) continue;
  const go = ((fr.rect.y + v) * glw.w + fr.rect.x + u) * 4;
  const bladeTexel = glw.rgba[go] === 255 && glw.rgba[go + 1] === 255 && glw.rgba[go + 2] === 255;
  const world = texelWorld({ manifest: blade }, cam, hero, u, v, flip);
  const [px, py] = project(cam, world, shot.w, shot.h);
  const sx = Math.round(px), sy = Math.round(py);
  if (sx < 0 || sx >= shot.w || sy < 0 || sy >= shot.h) continue;
  const nonBlack = lum(shot, sx, sy) > 12;
  if (bladeTexel) {
    bladeAll++;
    if (nonBlack) bladeVisible++;
    const i = (sy * shot.w + sx) * 4;
    const primary = shot.rgba[i + actor], other = shot.rgba[i + 1 - actor];
    // The unlit mask control leaves the sword visible, but without the player's bright magenta or cyan.
    if (primary >= 220 && shot.rgba[i + 2] >= 180 && primary - other >= 40) glowing++;
  } else {
    bodyAll++;
    if (nonBlack) bodyNonBlack++;
  }
}

if (bladeAll < 100 || bodyAll < 1500) fail(`insufficient mapped texels: blade ${bladeAll}, body ${bodyAll}`);
const bladeRatio = bladeVisible / bladeAll;
const bodyRatio = bodyNonBlack / bodyAll;
if (bladeRatio < 0.95) fail(`blade not visible enough: ${bladeVisible}/${bladeAll} (${bladeRatio.toFixed(3)})`);
if (bodyRatio < 0.60) fail(`black-body regression: body nonblack ${bodyNonBlack}/${bodyAll} (${bodyRatio.toFixed(3)})`);
if (glowing < 0.75 * bladeAll) fail(`missing blade accent: ${glowing}/${bladeAll} texels glow`);
pass(`phase ${st['nr.phase']} tick ${st['nr.ticks']} actor ${actor} frame ${frame} facing ${st['nr.actor_facing'][actor]} blade ${bladeVisible}/${bladeAll} glow ${glowing}/${bladeAll} body ${bodyNonBlack}/${bodyAll}`);
