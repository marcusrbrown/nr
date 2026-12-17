// Tests of the atlas review tools on a tiny synthetic atlas: contact.mjs keeps every mark inside its own cell, and
// reach.mjs skips empty frames and refuses a clip with nothing opaque.
//
//   node --test tools/render/tests/contact-reach.mjs        artifacts under out/render-test-contact/ (OUT=<dir> to move them)
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, mkdtempSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { decodePng, encodePng } from '../post.mjs';
import { reachRecord } from '../reach.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
const parent = resolve(process.env.OUT ?? join(ROOT, 'out/render-test-contact'));
mkdirSync(parent, { recursive: true });
const OUT = mkdtempSync(join(parent, 'run-'));
const CONTACT = join(ROOT, 'tools/render/contact.mjs');
const BG = '303844';
const CELL = 8;


/** An atlas of one 8x8 cell per frame, in one row. `frames`: [{ pivot: {x, y}, px?: [x, y] }]; px is the frame's one opaque texel. */
function atlas(label, frames, clips) {
  const dir = join(OUT, label);
  mkdirSync(dir, { recursive: true });
  const W = frames.length * CELL, data = new Uint8Array(W * CELL * 4);
  frames.forEach((f, i) => {
    if (!f.px) return;
    data.set([200, 40, 40, 255], (f.px[1] * W + i * CELL + f.px[0]) * 4);
  });
  writeFileSync(join(dir, 'a.png'), encodePng(W, CELL, data));
  const manifest = {
    cell: { width: CELL, height: CELL },
    pages: [{ index: 0, colour: { file: 'a.png' } }],
    clips: clips ?? [{ name: 'c', first: 0, count: frames.length }],
    frames: frames.map((f, i) => ({ index: i, page: 0, rect: { x: i * CELL, y: 0, w: CELL, h: CELL }, pivot: f.pivot })),
  };
  writeFileSync(join(dir, 'a.json'), JSON.stringify(manifest));
  return dir;
}

function contact(dir, label, ...args) {
  const out = join(OUT, `${label}.png`);
  const r = spawnSync(process.execPath, [CONTACT, dir, 'a', out, '--bg', BG, ...args], { encoding: 'utf8' });
  return { status: r.status, stderr: r.stderr, out, img: existsSync(out) ? decodePng(readFileSync(out)) : null };
}

const bgOnly = (img, x0, y0, w, h) => {
  const bg = Buffer.from(BG, 'hex');
  for (let y = y0; y < y0 + h; y++) for (let x = x0; x < x0 + w; x++) {
    const o = (y * img.width + x) * 4;
    if (img.data[o] !== bg[0] || img.data[o + 1] !== bg[1] || img.data[o + 2] !== bg[2]) return false;
  }
  return true;
};

test('a pivot outside the crop does not draw into the next (blank) cell', () => {
  const dir = atlas('pivot-right', [{ pivot: { x: 6, y: 2 }, px: [1, 1] }]);
  const r = contact(dir, 'right', '--crop', '0,0,4,4', '--frames', '0,999', '--scale', '3');
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.img.width, 2 * 4 * 3);
  assert.ok(bgOnly(r.img, 12, 0, 12, 12), 'the blank cell on the right is untouched');
});

test('a pivot just past the crop edge draws only the arm pixels inside its cell', () => {
  const dir = atlas('pivot-edge', [{ pivot: { x: 4, y: 2 }, px: [1, 1] }]);
  const r = contact(dir, 'edge', '--crop', '0,0,4,4', '--frames', '0,999', '--scale', '3');
  assert.equal(r.status, 0, r.stderr);
  assert.ok(bgOnly(r.img, 12, 0, 12, 12), 'the cross at x = 12 stays out of the next cell');
  const o = (6 * r.img.width + 11) * 4;
  assert.deepEqual([...r.img.data.subarray(o, o + 3)], [255, 255, 0], 'the arm pixel on the cell edge is drawn');
});

test('a pivot left of the crop does not draw into the previous (blank) cell', () => {
  const dir = atlas('pivot-left', [{ pivot: { x: 2, y: 2 }, px: [5, 1] }]);
  const r = contact(dir, 'left', '--crop', '4,0,4,4', '--frames', '999,0', '--scale', '3');
  assert.equal(r.status, 0, r.stderr);
  assert.ok(bgOnly(r.img, 0, 0, 12, 12), 'the blank cell on the left is untouched');
});

test('a pivot below the crop does not draw into the next row', () => {
  const dir = atlas('pivot-below', [{ pivot: { x: 2, y: 6 }, px: [1, 1] }]);
  const r = contact(dir, 'below', '--crop', '0,0,4,4', '--frames', '0,999', '--wrap', '1', '--scale', '3');
  assert.equal(r.status, 0, r.stderr);
  assert.ok(bgOnly(r.img, 0, 12, 12, 12), 'the blank row below is untouched');
});

test('a crop that leaves the cell is refused rather than sampling the neighbouring cells', () => {
  const dir = atlas('crop-invalid', [{ pivot: { x: 2, y: 2 }, px: [1, 1] }, { pivot: { x: 2, y: 2 }, px: [1, 1] }]);
  for (const crop of ['6,0,4,4', '-1,0,4,4', '0,6,4,4', '0,0,0,4', '0,0,4,9', '0,0,x,4']) {
    const r = contact(dir, `crop-${crop}`, '--crop', crop);
    assert.equal(r.status, 2, `${crop}: ${r.stderr}`);
    assert.equal(r.img, null, `${crop}: no sheet written`);
    assert.match(r.stderr, /crop/);
  }
});

test('a frame position past the clip stays blank without a cell frame', () => {
  const dir = atlas('blank', [{ pivot: { x: 2, y: 2 }, px: [1, 1] }]);
  const r = contact(dir, 'blank', '--frames', '0,999');
  assert.equal(r.status, 0, r.stderr);
  assert.ok(bgOnly(r.img, CELL, 0, CELL, CELL));
});

test('a missing colour sheet fails with the page named', () => {
  const dir = atlas('missing', [{ pivot: { x: 2, y: 2 }, px: [1, 1] }]);
  const file = join(dir, 'a.json');
  const manifest = JSON.parse(readFileSync(file, 'utf8'));
  manifest.pages[0].colour.file = 'missing.png';
  writeFileSync(file, JSON.stringify(manifest));
  const r = contact(dir, 'missing');
  assert.equal(r.status, 1);
  assert.match(r.stderr, /no colour sheet for page 0/);
  assert.equal(r.img, null);
  const g = contact(dir, 'missing-glow', '--role', 'glow');
  assert.equal(g.status, 1);
  assert.match(g.stderr, /no glow sheet for page 0/);
});

test('reach skips an empty frame of a mixed clip and keeps its numbers finite', () => {
  const dir = atlas('reach-mixed', [{ pivot: { x: 4, y: 6 } }, { pivot: { x: 4, y: 6 }, px: [5, 2] }]);
  const [clip] = reachRecord(dir, 'a', 8).clips;
  assert.deepEqual(clip, {
    clip: 'c', frames: 2, widest: 0.25, widestSide: 'right', widestFrame: 1,
    right: 0.25, rightFrame: 1, left: 0, leftFrame: -1, up: 0.5, upFrame: 1, down: -0.375, downFrame: 1,
    edgeMargin: 2, edgeMarginFrame: 1,
  });
});

test('reach names a clip with no opaque frame instead of recording infinities', () => {
  const dir = atlas('reach-empty', [{ pivot: { x: 4, y: 6 }, px: [5, 2] }, { pivot: { x: 4, y: 6 } }, { pivot: { x: 4, y: 6 } }],
    [{ name: 'ok', first: 0, count: 1 }, { name: 'hollow', first: 1, count: 2 }]);
  assert.throws(() => reachRecord(dir, 'a'), /hollow/);
  const r = spawnSync(process.execPath, [join(ROOT, 'tools/render/reach.mjs'), dir, 'a'], { encoding: 'utf8' });
  assert.equal(r.status, 1);
  assert.match(r.stderr, /hollow/);
});
