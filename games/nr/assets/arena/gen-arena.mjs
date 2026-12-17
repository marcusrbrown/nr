// Generates layout.json: the street block of games/nr/arena.c, as a list of boxes, planes and decals.
//
//   node games/nr/assets/arena/gen-arena.mjs            write layout.json next to this script
//   node games/nr/assets/arena/gen-arena.mjs --check    exit 1 when layout.json differs from what this script generates
//
// Deterministic: a fixed-seed integer generator and values rounded to 1/1000. World units: x runs along the street,
// y is up, z is the lane (a larger z is nearer the camera). One world unit is 64 scene pixels at the belt's centre
// lane. The street is three screens (30 units) wide, x -5 to 25; the play lane runs from LANE_MIN to LANE_MAX.
//
// Layers: near = shop fronts behind the sidewalk, far = the buildings behind them, mid = a lower row of dark buildings
// behind those, backdrop = the sky, the haze and the skyline of distant towers,
// play = the pillar that stands in the play lane (it blocks movement and occludes actors behind it), ground = street
// surface and markings.
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const OUT = join(HERE, 'layout.json');

const LANE_MIN = -1.6, LANE_MAX = 1.8;
const X_MIN = -4.0, X_MAX = 24.0; // where an actor's ground point may stand; the camera shows x -5 to 25

let seed = 0x4e52; // "NR"
const rand = () => { seed = (Math.imul(seed, 1103515245) + 12345) >>> 0; return (seed >>> 8) / 0x1000000; };
const r3 = (v) => Math.round(v * 1000) / 1000;
const hex = (n) => `#${n.toString(16).padStart(6, '0')}`;
const pick = (list) => list[Math.floor(rand() * list.length)];
const inVisibleBand = (x) => x >= -8 && x <= 28; // centres retained for the outer rows of towers

// The parallax check tracks the right edges of four bright landmarks by colour.
const NEON = [0x24d6d3, 0x59d7ff, 0xff8a55, 0xff4fa3, 0xffb650];
const REF = { nearSign: 0x39ff14, farSign: 0x5a4cff, pillarBand: 0xff1a1a, skyWindow: 0xb0ff00, x: 12.6 };
const WINDOW = [0xffbe72, 0xff9d5a, 0x83dcff, 0xffcf95];
const SHOP = [0x171d34, 0x1b2540, 0x1d2038, 0x14243a, 0x232947, 0x1d2b46];
const AWNING = [0x1f4d57, 0x5c4322, 0x23596e, 0x4f3848];
const TOWER = [0x11182d, 0x121c32, 0x151a30, 0x171e35];
const MID = [0x0d1528, 0x0f172b, 0x121a2f, 0x13182a];

const solids = [];
const add = (s) => solids.push(Object.fromEntries(Object.entries({ blocks: undefined, ...s }).filter(([, v]) => v !== undefined).map(([k, v]) => [k, typeof v === 'number' ? r3(v) : v])));
const box = (id, layer, x, y, z, w, h, d, color, extra = {}) => add({ id, layer, shape: 'box', x, y, z, w, h, d, color: hex(color), ...(extra.emissive != null ? { emissive: hex(extra.emissive), emissive_intensity: extra.intensity ?? 1 } : {}), ...(extra.blocks ? { blocks: true } : {}) });

// ground: street surface (never in the depth buffer, so an actor's feet below its pivot are not cut), markings
add({ id: 'street', layer: 'ground', shape: 'decal', x: 10, y: 0, z: 0.8, w: 46, d: 9.6, color: '#1f263a', order: -10 });
for (let i = 0; i < 8; i++) add({ id: `dash-${i}`, layer: 'ground', shape: 'decal', x: -4 + i * 4, y: 0.005, z: -1.0, w: 1.6, d: 0.12, color: '#8a8fa5', order: -9 });
box('sidewalk', 'ground', 10, 0.06, -2.75, 46, 0.12, 1.7, 0x2f3650);
box('curb', 'ground', 10, 0.08, -1.9, 46, 0.16, 0.1, 0x46516f);
const wet = [];

// near layer: shop fronts, facade plane z = -2.75
const FACE_Z = -2.75;
const shops = [];
for (let x = -8; x < 28;) {
  const w = r3(3.0 + Math.floor(rand() * 15) / 10);
  shops.push({ cx: r3(x + w / 2), w });
  x += w + 0.5;
}
const refShop = shops.reduce((b, s, i) => (Math.abs(s.cx - REF.x) < Math.abs(shops[b].cx - REF.x) ? i : b), 0);
shops.forEach((s, i) => {
  const n = String(i).padStart(2, '0');
  const shuttered = i % 3 === 2;
  const signColor = i === refShop ? REF.nearSign : pick(NEON);
  const wx = s.cx - s.w * 0.12, ww = s.w * 0.42;
  box(`shop-${n}`, 'near', s.cx, 1.35, FACE_Z - 0.5, s.w, 2.7, 1.0, pick(SHOP));
  if (!shuttered) box(`shop-${n}-window`, 'near', wx, 1.2, FACE_Z + 0.02, ww, 0.95, 0.06, 0x151820, { emissive: pick(WINDOW), intensity: 0.24 });
  box(`shop-${n}-door`, 'near', s.cx + s.w * 0.3, 0.95, FACE_Z + 0.02, 0.9, 1.9, 0.06, 0x171b26);
  box(`shop-${n}-awning`, 'near', s.cx, 2.2, FACE_Z + 0.33, s.w * 0.86, 0.18, 0.68, pick(AWNING));
  box(`shop-${n}-sign`, 'near', s.cx, 2.5, FACE_Z + 0.05, s.w * 0.7, 0.3, 0.08, 0x0d0f18, { emissive: 0x15233a, intensity: 0.35 });
  box(`shop-${n}-sign-stripe-t`, 'near', s.cx, 2.62, FACE_Z + 0.11, s.w * 0.66, 0.04, 0.05, 0x0c1118, { emissive: signColor, intensity: 1.15 });
  box(`shop-${n}-sign-stripe-b`, 'near', s.cx, 2.38, FACE_Z + 0.11, s.w * 0.66, 0.04, 0.05, 0x0c1118, { emissive: signColor, intensity: 1.15 });
  if (shuttered) { // shuttered industrial bay
    box(`shop-${n}-shutter`, 'near', wx, 1.12, FACE_Z + 0.06, ww, 1.5, 0.09, 0x1c2436);
    box(`shop-${n}-shutter-slat-a`, 'near', wx, 0.86, FACE_Z + 0.12, ww * 0.96, 0.06, 0.03, 0x2d3d5a);
    box(`shop-${n}-shutter-slat-b`, 'near', wx, 1.38, FACE_Z + 0.126, ww * 0.92, 0.06, 0.03, 0x2d3d5a);
    box(`shop-${n}-safety`, 'near', wx, 1.87, FACE_Z + 0.095, ww * 0.94, 0.05, 0.03, 0x0d121d, { emissive: 0xff8a55, intensity: 0.95 });
  }
  if (i % 3 === 1) { // segmented marquee
    const mx = s.cx + s.w * 0.1;
    for (let k = 0; k < 2; k++) box(`shop-${n}-marquee-${k}`, 'near', mx - 0.12 + k * 0.24, 2.48, FACE_Z + 0.16 + k * 0.006, 0.16, 0.08, 0.04, 0x0d121d, { emissive: [0x24d6d3, 0xff4fa3][k], intensity: 1.05 });
  }
  if (i === 1 || i === 4 || i === 6) {
    const sx = wx - ww * 0.62, sz = FACE_Z + 0.29, sy = 1.55;
    box(`shop-${n}-vsign`, 'near', sx, sy, sz, 0.42, 2.0, 0.18, 0x101623, { emissive: 0x14243a, intensity: 0.72 });
    if (i === 1) { // magenta medical plus
      box(`shop-${n}-med-v`, 'near', sx, sy, sz + 0.1, 0.11, 1.05, 0.03, 0x0e121c, { emissive: 0xff4fa3, intensity: 1.22 });
      box(`shop-${n}-med-h`, 'near', sx, sy, sz + 0.106, 0.28, 0.26, 0.03, 0x0e121c, { emissive: 0xff4fa3, intensity: 1.22 });
      box(`shop-${n}-med-notch`, 'near', sx, sy - 0.62, sz + 0.112, 0.09, 0.15, 0.03, 0x0e121c, { emissive: 0xff4fa3, intensity: 1.22 });
    } else if (i === 4) { // steaming aqua cup
      box(`shop-${n}-cup-bowl`, 'near', sx, sy - 0.12, sz + 0.1, 0.24, 0.3, 0.03, 0x0e121c, { emissive: 0x24d6d3, intensity: 1.18 });
      box(`shop-${n}-cup-handle`, 'near', sx + 0.12, sy - 0.12, sz + 0.106, 0.06, 0.14, 0.03, 0x0e121c, { emissive: 0x24d6d3, intensity: 1.18 });
      box(`shop-${n}-cup-steam-a`, 'near', sx - 0.04, sy + 0.3, sz + 0.112, 0.06, 0.35, 0.03, 0x0e121c, { emissive: 0x24d6d3, intensity: 1.18 });
      box(`shop-${n}-cup-steam-b`, 'near', sx + 0.04, sy + 0.36, sz + 0.118, 0.06, 0.28, 0.03, 0x0e121c, { emissive: 0x24d6d3, intensity: 1.18 });
    } else { // amber battery
      box(`shop-${n}-bat-body`, 'near', sx, sy - 0.05, sz + 0.1, 0.2, 0.9, 0.03, 0x0e121c, { emissive: 0xffb650, intensity: 1.2 });
      box(`shop-${n}-bat-cap`, 'near', sx, sy + 0.45, sz + 0.106, 0.08, 0.12, 0.03, 0x0e121c, { emissive: 0xffb650, intensity: 1.2 });
      box(`shop-${n}-bat-slot`, 'near', sx, sy - 0.25, sz + 0.112, 0.12, 0.12, 0.03, 0x0e121c, { emissive: 0xffb650, intensity: 1.2 });
    }
    wet.push({ x: sx, color: i === 1 ? 0xff4fa3 : i === 4 ? 0x24d6d3 : 0xffb650, wide: 0.62 });
  } else if (inVisibleBand(s.cx)) wet.push({ x: s.cx, color: signColor, wide: 0.5 });
});
wet.forEach((r, i) => {
  const x = r.x + ((i % 3) - 1) * 0.12;
  const z0 = -1.62 + (i % 2) * 0.04;
  add({ id: `wet-streak-${i}-a`, layer: 'ground', shape: 'decal', x, y: 0.006, z: z0, w: r3(r.wide), d: 0.16, color: '#242c40', emissive: hex(r.color), emissive_intensity: 0.16, order: -9 });
  add({ id: `wet-streak-${i}-b`, layer: 'ground', shape: 'decal', x: r3(x + 0.08), y: 0.006, z: r3(z0 + 0.92), w: r3(r.wide * 0.72), d: 0.12, color: '#21283b', emissive: hex(r.color), emissive_intensity: 0.12, order: -9 });
  add({ id: `wet-streak-${i}-c`, layer: 'ground', shape: 'decal', x: r3(x - 0.05), y: 0.006, z: r3(z0 + 1.84), w: r3(r.wide * 0.46), d: 0.08, color: '#1d2434', emissive: hex(r.color), emissive_intensity: 0.08, order: -9 });
});
// colonnade on the sidewalk, in front of each alley between shops
for (let i = 0; i < shops.length - 1; i++) {
  const x = (shops[i].cx + shops[i].w / 2 + shops[i + 1].cx - shops[i + 1].w / 2) / 2;
  box(`column-${String(i).padStart(2, '0')}`, 'near', x, 1.5, -2.2, 0.5, 3.0, 0.5, 0x4a5062);
}

// returns and value steps on the shop fronts, so the street reads depth without the camera moving: a dark plinth and a
// light cornice that stand proud of the facade (their end faces and undersides are lit differently from the facade), a pilaster
// at each end of every shop that projects 0.25 (its side face turns to the camera on either side of the screen), and a frame,
// mullions and a sill that break the window into panes. Nothing here draws from rand(), so the layout above is unchanged; every
// piece stays behind the colonnade's front (z -1.95) and an actor's head (z -2.37 at the back lane), is not a blocker, and stands at its
// own depth: no face of it lies in the plane of an overlapping face of another solid facing the same way (games/nr/tests/depth-check.mjs).
shops.forEach((s, i) => {
  const shuttered = i % 3 === 2;
  const n = String(i).padStart(2, '0'), wx = s.cx - s.w * 0.12, ww = s.w * 0.42;
  box(`shop-${n}-plinth`, 'near', s.cx, 0.22, FACE_Z + 0.06, s.w, 0.44, 0.12, 0x171a26);
  box(`shop-${n}-cornice`, 'near', s.cx, 2.76, FACE_Z + 0.12, s.w + 0.2, 0.14, 0.28, 0x565d78);
  for (const side of [-1, 1]) box(`shop-${n}-pilaster-${side < 0 ? 'l' : 'r'}`, 'near', s.cx + side * (s.w / 2 - 0.15), 1.35, FACE_Z + 0.125, 0.26, 2.66, 0.25, 0x434a64);
  if (!shuttered) {
    box(`shop-${n}-frame`, 'near', wx, 1.2, FACE_Z + 0.01, ww + 0.16, 1.11, 0.04, 0x3a4058);
    box(`shop-${n}-mullion-v`, 'near', wx, 1.2, FACE_Z + 0.04, 0.05, 0.93, 0.08, 0x1c2030);
    box(`shop-${n}-mullion-h`, 'near', wx, 1.2, FACE_Z + 0.04, ww - 0.04, 0.05, 0.1, 0x1c2030);
    box(`shop-${n}-sill`, 'near', wx, 0.68, FACE_Z + 0.17, ww + 0.2, 0.08, 0.3, 0x5d6480);
  }
});

// far layer: buildings behind the shop fronts, facade plane z = -5.5. The belt camera looks 20 degrees down, so the
// top of the frame at this depth is y 3.33: the buildings stop at 2.75 to 3.4 and what shows above the lower ones is the
// mid and skyline layers behind them.
// The far row has one wide gap, FAR_GAP, and the skyline's reference window stands behind it: the scroll check follows
// that window while the camera moves 4.44 units, and it has to stay in view through a gap at both ends of the move.
// The far tower with the reference sign ends where the gap begins, so its sign stays in view through that move too.
const FAR_GAP = [16.4, 20.0], SKY_REF_X = 18.8, REF_TOWER = { cx: 14.6, w: 3.4 };
const towers = [];
for (let x = -10; x < 30;) {
  const w = r3(3.2 + Math.floor(rand() * 15) / 10);
  const cx = r3(x + w / 2);
  if (cx + w / 2 > REF_TOWER.cx - REF_TOWER.w / 2 - 0.1 && cx - w / 2 < FAR_GAP[1] + 0.1) x = FAR_GAP[1] + 0.1;
  else { towers.push({ cx, w }); x += w + r3(1.8 + Math.floor(rand() * 17) / 10); }
}
towers.push(REF_TOWER);
towers.sort((a, b) => a.cx - b.cx);
const refTower = towers.indexOf(REF_TOWER);
towers.forEach((s, i) => {
  const n = String(i).padStart(2, '0');
  const h = i === refTower ? 3.2 : 2.75 + Math.floor(rand() * 7) / 10;
  box(`tower-${n}`, 'far', s.cx, h / 2, -6.3, s.w, h, 1.6, pick(TOWER));
  const bandW = s.w * (0.62 + (i % 3) * 0.08);
  box(`tower-${n}-band-a`, 'far', s.cx + (i % 2 ? -0.08 : 0.1), 2.3 + (i % 2) * 0.15, -5.48, bandW, 0.16, 0.05, 0x0c1323, { emissive: pick(WINDOW), intensity: 0.16 });
  box(`tower-${n}-band-b`, 'far', s.cx + (i % 3 === 0 ? 0.14 : -0.1), 2.76 + (i % 3) * 0.04, -5.48, bandW * 0.86, 0.14, 0.05, 0x0c1323, { emissive: pick(WINDOW), intensity: 0.16 });
  box(`tower-${n}-sign`, 'far', s.cx + s.w * 0.36, h - 0.45, -5.44, 0.35, 0.8, 0.08, 0x101010, { emissive: i === refTower ? REF.farSign : pick(NEON), intensity: 1.3 });
});
// tall piers between the near and far rows
for (const x of [-3, 5, 13, 21, 29]) box(`pier-${x}`, 'far', x, 2.1, -4.4, 0.9, 4.2, 0.9, 0x3c4254);

// mid layer: a row of lower dark buildings at z = -10.5 (frame top y 2.35 there; the buildings stop at 0.8 to 1.6 so the skyline shows above them) with a few lit windows
const MID_Z = -10.5;
for (let x = -14, i = 0; x < 34; i++) {
  const w = r3(2.4 + Math.floor(rand() * 20) / 10), h = 0.8 + Math.floor(rand() * 9) / 10;
  const cx = r3(x + w / 2);
  if (inVisibleBand(cx)) {
    box(`mid-${String(i).padStart(2, '0')}`, 'mid', cx, h / 2, MID_Z, w, h, 1.4, pick(MID), { emissive: 0x121830, intensity: 0.6 });
    for (let k = 0; k < 3; k++) {
      if (rand() < 0.45) continue;
      box(`mid-${String(i).padStart(2, '0')}-window-${k}`, 'mid', r3(cx - w * 0.3 + k * w * 0.3), r3(0.3 + rand() * (h - 0.5)), MID_Z + 0.72, 0.18, 0.22, 0.04, 0x0c0e18, { emissive: pick(WINDOW), intensity: 0.85 });
    }
  }
  x += w + r3(0.2 + Math.floor(rand() * 8) / 10);
}

// backdrop: the sky, a haze that glows toward the horizon, and the skyline: dark silhouettes of distant towers at
// z = -15.4 (frame top y 1.4 there) with a few lit windows and aerials
add({ id: 'sky', layer: 'backdrop', shape: 'plane', x: 10, y: 12, z: -16, w: 90, h: 30, color: '#0c1022', emissive: hex(0x132243), emissive_intensity: 0.55 });
// haze-1 and haze-2 overlap in y 0.9 to 1.1, so haze-2 stands 0.02 behind the others: planes at one depth are ordered by
// the host's depth-buffer and draw-order tie-break, which differs between hosts
[[0.12, 0.82, 0x1f5a66, 0.96, -15.95], [0.84, 0.62, 0x287487, 0.9, -15.95], [1.34, 0.82, 0x2f8d8a, 0.85, -15.97]].forEach(([y, h, c, k, z], i) => add({ id: `haze-${i}`, layer: 'backdrop', shape: 'plane', x: 10, y, z, w: 90, h, color: '#0c1022', emissive: hex(c), emissive_intensity: k }));
const SKY_Z = -15.4;
for (let x = -18, i = 0; x < 38; i++) {
  const w = r3(1.4 + Math.floor(rand() * 22) / 10), h = r3(0.6 + Math.floor(rand() * 75) / 100);
  const cx = r3(x + w / 2), n = String(i).padStart(2, '0');
  if (inVisibleBand(cx)) {
    box(`skyline-${n}`, 'backdrop', cx, h / 2, SKY_Z, w, h, 1.2, 0x0b0e1a, { emissive: 0x141a3c, intensity: 0.55 });
    if (rand() < 0.5) box(`skyline-${n}-aerial`, 'backdrop', r3(cx + w * 0.2), h + 0.2, SKY_Z, 0.04, 0.4, 0.04, 0x0b0e1a, { emissive: 0x141a3c, intensity: 0.55 });
    for (let k = 0; k < 5; k++) {
      if (rand() < 0.45) continue;
      box(`skyline-${n}-window-${k}`, 'backdrop', r3(cx - w * 0.38 + rand() * w * 0.76), r3(0.2 + rand() * (h - 0.35)), SKY_Z + 0.62 + k * 0.012, 0.18, 0.2, 0.03, 0x0a0c14, { emissive: pick(WINDOW), intensity: 1.15 }); // k * 0.012: windows of one tower overlap, so each stands at its own depth
    }
  }
  x += w + r3(0.1 + Math.floor(rand() * 5) / 10);
}
// the skyline's reference: a tower of its own behind the far row's gap, with a window of a colour used nowhere else
box('skyline-ref', 'backdrop', SKY_REF_X, 0.65, SKY_Z - 0.02, 1.4, 1.3, 1.2, 0x0b0e1a, { emissive: 0x141a3c, intensity: 0.55 });
box('skyline-ref-window', 'backdrop', SKY_REF_X, 0.95, SKY_Z + 0.62, 0.22, 0.24, 0.03, 0x0a0c14, { emissive: REF.skyWindow, intensity: 1.0 });

// play lane: the pillar. Its front face is at z = PILLAR_Z + d / 2.
const P = { x: 12.0, z: -0.15, w: 1.2, h: 3.2, d: 0.5 };
box('pillar', 'play', P.x, P.h / 2, P.z, P.w, P.h, P.d, 0x6a7080, { blocks: true });
box('pillar-band', 'play', P.x, 2.5, P.z, P.w + 0.04, 0.14, P.d + 0.04, 0x101010, { emissive: REF.pillarBand, intensity: 1.2 });

// the pillar's plinth and capital stand proud of its shaft (0.4 each side in z, 0.15 in x) and its shaft has two panel lines; the
// plinth's front (z 0.25) is behind the nearest an actor can stand (lane 0.9), the capital is above an actor's head, and neither blocks
box('pillar-plinth', 'play', P.x, 0.15, P.z, P.w + 0.3, 0.3, 0.8, 0x474d60);
box('pillar-capital', 'play', P.x, 3.31, P.z, P.w + 0.3, 0.22, 0.8, 0x8a90a4);
for (const k of [-1, 1]) box(`pillar-groove-${k < 0 ? 'l' : 'r'}`, 'play', P.x + k * 0.33, 1.375, P.z + P.d / 2 + 0.0075, 0.08, 2.05, 0.015, 0x3a4052);

const layout = {
  bounds: { x_min: X_MIN, x_max: X_MAX, lane_min: LANE_MIN, lane_max: LANE_MAX, street_x_min: -5, street_x_max: 25 },
  reference: { near_sign: hex(REF.nearSign), far_sign: hex(REF.farSign), pillar_band: hex(REF.pillarBand), sky_window: hex(REF.skyWindow), x: REF.x },
  solids,
};
const text = `{\n"bounds": ${JSON.stringify(layout.bounds)},\n"reference": ${JSON.stringify(layout.reference)},\n"solids": [\n${solids.map((s) => JSON.stringify(s)).join(',\n')}\n]\n}\n`;
if (process.argv.includes('--check')) {
  const same = readFileSync(OUT, 'utf8') === text;
  console.log(same ? `layout.json matches the generator (${solids.length} solids)` : 'layout.json differs from the generator');
  process.exit(same ? 0 : 1);
}
writeFileSync(OUT, text);
console.log(`layout.json: ${solids.length} solids`);
