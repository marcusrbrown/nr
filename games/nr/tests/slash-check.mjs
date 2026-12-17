#!/usr/bin/env node
// Sample active and inactive blade poses on both facings. Compare against a prior nr_blade executable with --ref.
//   node games/nr/tests/slash-check.mjs [--out <dir>] [--ref <exe>] [--exe <nr_blade>] [--nr <nr>] [--blade-only]
import { mkdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { ROOT, camera, project, readImage } from './look-lib.mjs';
import { nativeWgpu } from './capture-lib.mjs';

const argv = process.argv.slice(2);
const opt = (k) => { const i = argv.indexOf(`--${k}`); return i >= 0 ? argv[i + 1] : undefined; };
const OUT = resolve(opt('out') ?? join(ROOT, 'out/blade/slash-check'));
const EXE = resolve(opt('exe') ?? join(ROOT, 'build/native/games/nr/nr_blade'));
const NR = resolve(opt('nr') ?? join(ROOT, 'build/native/games/nr/nr'));
const REF = opt('ref') ? resolve(opt('ref')) : null;
mkdirSync(OUT, { recursive: true });

const sim = readFileSync(join(ROOT, 'games/nr/sim.c'), 'utf8');
const main = readFileSync(join(ROOT, 'games/nr/main.c'), 'utf8');
const num = (s) => +s.replace(/f$/, '');
const BLADE_STATE = { 22: 'HIT1', 23: 'HIT2', 24: 'HIT3' };
const box = (name) => {
  const m = sim.match(new RegExp(`\\[NR_ST_BLADE_${name}\\] = \\{ \\{ "[a-z_0-9]+", (\\d+), (\\d+), (\\d+) \\}, SHAPE_BOX, ([-\\d.]+f), ([-\\d.]+f), ([-\\d.]+f), ([-\\d.]+f), ([-\\d.]+f)`));
  return { startup: +m[2], active: +m[3], x0: num(m[4]), x1: num(m[5]), y0: num(m[7]), y1: num(m[8]) };
};
const BOXES = Object.fromEntries(['HIT1', 'HIT2', 'HIT3'].map((n) => [n, box(n)]));
const K = Object.fromEntries(['FROM', 'TO', 'BELLY'].map((n) => [n, num(main.match(new RegExp(`#define SLASH_${n} ([0-9.]+f)`))[1])]));

const results = [];
const check = (name, ok, detail) => { results.push(ok); console.log(`${ok ? 'PASS' : 'FAIL'} ${name}: ${detail}`); };

// A pixel is the player's accent when its own channel leads the other accent's (magenta: red over green, cyan: green over red).
const accent = (img, p, x, y) => {
  const o = (Math.round(y) * img.w + Math.round(x)) * 4, r = img.rgba[o], g = img.rgba[o + 1], b = img.rgba[o + 2];
  return p === 0 ? r >= 150 && b >= 110 && r - g >= 70 : g >= 150 && b >= 150 && g - r >= 70;
};

/** Samples along the centreline of the crescent a strike of box `bx` would draw for actor `p`: [{s, reach, accent}] */
function samples(img, st, p, bx) {
  const cam = camera(st['nr.cam_x']), face = st['nr.actor_facing'][p] < 0 ? -1 : 1;
  const hx = st['nr.hero_pos'][p * 3], hz = st['nr.hero_pos'][p * 3 + 2], hy = st['nr.actor_y'][p];
  const out = [];
  for (let s = 0.1; s <= 0.851; s += 0.05) {
    const a = K.FROM + (K.TO - K.FROM) * s, r = 1 - 0.5 * K.BELLY * Math.sin(Math.PI * s);
    const x = Math.cos(a);
    const lx = bx.x0 + x * r * (bx.x1 - bx.x0), ly = bx.y0 + Math.sin(a) * r * (1 - 0.36 * (1 - x) ** 2) * (bx.y1 - bx.y0);
    const [px, py] = project(cam, [hx + face * lx, hy + ly * cam.cp, hz - ly * cam.sp], img.w, img.h);
    if (px < 0 || px >= img.w || py < 0 || py >= img.h) continue;
    out.push({ s, reach: lx, accent: accent(img, p, px, py) });
  }
  return out;
}

function run(label, exe, app, input, frame) {
  const base = join(OUT, `${label}-f${frame}`);
  const r = nativeWgpu(app, base, frame, { input, exe, inputDir: join(OUT, 'input') });
  if (r.status !== 0) throw new Error(`${label} f${frame}: ${r.error ?? r.stderr}`);
  return { st: JSON.parse(readFileSync(`${base}.json`, 'utf8')), img: readImage(`${base}.png`) };
}

function frameCheck(label, exe, app, input, frame, p, expected, expectActive) {
  const { st, img } = run(label, exe, app, input, frame);
  const name = BLADE_STATE[st['nr.actor_state'][p]], tick = st['nr.actor_state_tick'][p];
  const bx = BOXES[name ?? 'HIT2'], k = tick - bx.startup;
  const active = !!name && k >= 0 && k < bx.active;
  const tag = `${label} tick ${frame} (${name ?? 'state ' + st['nr.actor_state'][p]}, state tick ${tick}${active ? `, active ${k}` : ''}, ${st['nr.actor_facing'][p] < 0 ? 'left' : 'right'})`;
  check(`${tag}: fixture`, st['nr.ticks'] === frame && active === expectActive && st['nr.actor_hero'][p] === 1 && st['nr.actor_state'][p] === expected && st['nr.actor_facing'][p] === (p ? -1 : 1), `expected blade state ${expected}`);
  check(`${tag}: slash flag`, st['nr.slash_on']?.[p] === (active ? 1 : 0) && st['cw.three.missing'] === 0, `slash_on ${st['nr.slash_on']?.[p]}, expected ${active ? 1 : 0}, missing ${st['cw.three.missing']}`);
  const sm = samples(img, st, p, bx), front = sm.filter((m) => m.s >= 0.45), hit = (a) => a.filter((m) => m.accent).length;
  if (active) {
    const far = Math.max(0, ...front.filter((m) => m.accent).map((m) => m.reach));
    check(`${tag}: crescent spans the hit box`, front.length >= 8 && hit(front) >= 0.7 * front.length && hit(sm) >= 0.7 * sm.length,
      `${hit(front)}/${front.length} forward and ${hit(sm)}/${sm.length} total samples lit; furthest lit ${far.toFixed(2)} of the box's ${bx.x1} units`);
    check(`${tag}: out to the box's front`, far >= bx.x1 - 0.3, `furthest lit sample ${far.toFixed(2)} units, box front ${bx.x1}`);
  } else {
    check(`${tag}: no crescent`, front.length >= 8 && hit(front) <= 0.3 * front.length, `${hit(front)}/${front.length} forward samples lit`);
  }
  return st;
}

const cases = [[185, 0, false], [195, 22, true], [209, 23, true], [217, 23, true], [223, 24, true], [240, 24, false]];
for (const [frame, state, active] of cases) {
  const input = 'games/nr/tests/input-blade.json';
  const a = frameCheck('nr_blade', EXE, 'nr_blade', input, frame, 0, state, active);
  if (!REF) continue;
  const b = run('ref', REF, 'nr_blade', input, frame).st;
  check(`tick ${frame}: reference simulation`, a['nr.sim_checksum'] === b['nr.sim_checksum'] && a['nr.checksum'] === b['nr.checksum'] && JSON.stringify(a['nr.actor_hp']) === JSON.stringify(b['nr.actor_hp']),
    `sim ${a['nr.sim_checksum']} / ${b['nr.sim_checksum']}, checksum ${a['nr.checksum']} / ${b['nr.checksum']}`);
}
if (!argv.includes('--blade-only')) {
  for (const [frame, state, active] of [[130, 0, false], [146, 22, true], [152, 22, true], [160, 22, false]]) {
    frameCheck('nr-p2', NR, 'nr', 'games/nr/tests/input-slash-p2.json', frame, 1, state, active);
  }
}
process.exit(results.every(Boolean) ? 0 : 1);
