#!/usr/bin/env node
import assert from 'node:assert/strict';
import { mkdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { ROOT, lum, readImage } from './look-lib.mjs';
import { nativeWgpu } from './capture-lib.mjs';

const OUT = resolve(ROOT, 'out/special-hud');
mkdirSync(join(OUT, 'input'), { recursive: true });

const icon = { x: 282, y: 72, cell: 6 };
const cells = { ring: [[2, 0], [0, 4], [4, 8]], dash: [[0, 1], [3, 4], [0, 7]] };
const scenarios = [
  { id: 'pre-upgrade-fight', input: 'games/nr/tests/input-2p-full.json', frame: 650, phase: 1, pick: -1, variant: 0, glyph: 'ring' },
  { id: 'post-dash-choice', input: 'games/nr/tests/input-upgrade.json', frame: 900, phase: 1, pick: 1, variant: 1, glyph: 'dash' },
  { id: 'post-knockback-choice', input: 'games/nr/tests/input-upgrade-tie.json', frame: 900, phase: 1, pick: 0, variant: 0, glyph: 'ring' },
];

const cellLum = (im, gx, gy) => lum(im, icon.x + gx * icon.cell + 3, icon.y + gy * icon.cell + 3);

for (const sc of scenarios) {
  const base = join(OUT, sc.id);
  const run = nativeWgpu('nr', base, sc.frame, { input: sc.input, inputDir: join(OUT, 'input') });
  assert.equal(run.status, 0, `${sc.id}: native run failed`);
  const st = JSON.parse(readFileSync(`${base}.json`, 'utf8'));
  assert.equal(st['nr.phase'], sc.phase, `${sc.id}: phase`);
  assert.equal(st['nr.pick_player'], sc.pick, `${sc.id}: pick player`);
  assert.equal(st['nr.special_variant'], sc.variant, `${sc.id}: variant`);
  const img = readImage(`${base}.png`);
  const other = sc.glyph === 'dash' ? 'ring' : 'dash';
  for (const [gx, gy] of cells[sc.glyph]) assert(cellLum(img, gx, gy) >= 170, `${sc.id}: ${sc.glyph} lit ${gx},${gy}`);
  for (const [gx, gy] of cells[other]) assert(cellLum(img, gx, gy) <= 130, `${sc.id}: ${other} dark ${gx},${gy}`);
  console.log(`ok   ${sc.id}`);
}
