// Checks of the Unit 7 flow on the native binary (WebGPU): title, join, the upgrade pause, the end screens, sound and the
// HUD's glyph baking.
//
//   CW_TEST_GPU=desktop node games/nr/tests/ui-check.mjs [--out out/unit7/ui] [--publish docs/evidence/combat-slice/unit7]
//
// Method. The app publishes the phase, the pick, the joins, the sounds the simulation asked for and an event log of every
// state entry, join, pick and phase change (nr.*). Each scenario runs a script from games/nr/tests (written by
// gen-input-unit7.mjs; the menu presses sit at fixed ticks after the pause began) and reads the log and the state at chosen
// ticks. Expectations come from the source's own constants (sim.h, sim.c, main.c), not from numbers typed here. Every
// scenario records ok or FAIL with its detail and artifact (ui-report.json holds the data).
//
//   title               nobody is present until start; players at the title put 3 lives each into the pool; the tick-30
//                       presence rule does not apply; the fight begins on a second start from a player that is in
//   AE2 upgrade         a pick in the grace period and a start from a player that is in change nothing; player 2's pick of the
//                       dash is the special of both heroes, to the end of the arena; the knockback never returns
//   pause               nothing but the tick counter moves while the pause is up
//   same frame          both players pick on one frame: the lower port's pick applies
//   joiner in pause     pad 2 starts during the pause: it joins (+3 lives), the pause stays up, player 1's pick is its special,
//                       and the pause does not come again
//   AE3 mid-fight join  pad 2 starts mid-fight: it stands at the left edge of the camera's frame with +3 lives and the next spawns split
//   no duplicate        start on a joined pad, in the fight, joins nobody
//   full run            title -> four waves -> clear: one run's whole whitelist and screenshot twice byte-identical, the same
//                       as the bot's own run
//   clear -> title      back at the clear screen returns to the title
//   game over           start is refused (counted), back returns to the title; the tick counter goes on
//   glyphs              no glyph is baked after frame 0 on any screen (a profiler trace of each); the control sees the bakes of frame 0
//   sound               every sound is asked for, counted with its tick, played with a voice, within its voice cap
//
// Hero selection (Unit 3). Start opens a pad's selection, a tap moves the cursor, attack confirms; the presence, the lives, the
// join and the spawn happen on the confirm. The scripts of the flow (the bot's buttons and the menu presses after the pause) are
// what gen-input-unit7.mjs makes from the bots now, written to out/ for the run, so they always carry the confirm presses; the
// committed input-*.json files of the older flow are not read.
//   pick                P2 confirms the blade first: P1's confirm of it is refused and its next confirm takes the brawler
//   pick no confirm     start from both pads and again: nobody is present and no fight begins
//   pick ties           both confirm the blade on one tick: the lower port gets it; brawler and blade on one tick both lock
//   pick mid-fight      a second pad selects while the fight runs: not an actor, not targeted, no lives; only the blade can be
//                       confirmed; it stands at the camera's edge with the join rule's lives
//   pick disconnect     a selecting player whose pad goes away is dropped (title and fight); a confirmed blade whose pad goes
//                       away keeps the lock: the other pad cannot confirm it, and the pad back plays the blade again
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { nativeWgpu } from './capture-lib.mjs';
import { botRows, scriptText } from './gen-input-waves.mjs';
import { ROOT } from './look-lib.mjs';

const argv = process.argv.slice(2);
const opt = (k, d) => { const i = argv.indexOf(`--${k}`); return i >= 0 && argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[i + 1] : d; };
const OUT = resolve(ROOT, opt('out', 'out/unit7/ui'));
const PUBLISH = opt('publish') ? resolve(ROOT, opt('publish')) : null;
mkdirSync(join(OUT, 'input'), { recursive: true });
const readJson = (p) => JSON.parse(readFileSync(p, 'utf8'));
const results = [];
let failed = 0;
const lines = [];
function record(name, ok, detail, data = {}) {
  results.push({ name, ok, detail, ...data });
  if (!ok) failed++;
  const line = `${ok ? 'ok  ' : 'FAIL'} ${name}: ${detail}${data.artifact ? ` [${data.artifact}]` : ''}`;
  lines.push(line);
  console.log(line);
}
const near = (a, b, eps = 1e-3) => Math.abs(a - b) <= eps;

// ── what the check reads from the source ────────────────────────────────────────────────────────────────────────────
const T = 'games/nr/tests/';
const src = (f) => readFileSync(join(ROOT, 'games/nr', f), 'utf8');
const simH = src('sim.h'), simC = src('sim.c'), mainC = src('main.c');
const enumNames = (s, type, prefix, first = 0) => [...s.match(new RegExp(`typedef enum \\{([\\s\\S]*?)\\} ${type};`))[1].matchAll(new RegExp(`${prefix}([A-Z_0-9]+)`, 'g'))].map((m, i) => [m[1], first + i]);
const ST = Object.fromEntries(enumNames(simH, 'nr_state', 'NR_ST_').filter(([n]) => n !== 'COUNT'));
const EV = Object.fromEntries(enumNames(simH, 'nr_event_kind', 'NR_EV_', 1));
const PH = Object.fromEntries(enumNames(simH, 'nr_phase', 'NR_PH_').filter(([n]) => n !== 'COUNT'));
const SFX = Object.fromEntries(enumNames(simH, 'nr_sfx', 'NR_SFX_').filter(([n]) => n !== 'COUNT'));
const define = (s, name) => +s.match(new RegExp(`#define ${name} ([0-9.]+)`))[1];
const LIVES = define(simH, 'NR_LIVES_PER_PLAYER'), GRACE = define(simH, 'NR_UPGRADE_GRACE'), PRESENCE = define(simH, 'NR_PRESENCE_TICKS');
const MARGIN = define(simC, 'RESPAWN_MARGIN'), PPU = define(mainC, 'PPU'), DESIGN_W = define(mainC, 'DESIGN_W'), DESIGN_H = define(mainC, 'DESIGN_H'), SCALE = define(mainC, 'PIXEL_SCALE');
const CONFIRM_DELAY = define(mainC, 'BOT_CONFIRM_DELAY');
const FOV = define(mainC, 'FOV_DEG'), PITCH = define(mainC, 'PITCH_DEG'), ALLOWANCE = define(mainC, 'CAMERA_ALLOWANCE'), BLADE_ALLOWANCE = define(mainC, 'BLADE_ALLOWANCE');
const voiceCaps = Object.fromEntries([...mainC.matchAll(/\[NR_SFX_([A-Z]+)\] = \{ "audio\/(\w+)\.wav", (\d+) \}/g)].map((m) => [m[1], { file: `${m[2]}.wav`, maxVoices: +m[3] }]));

/** the half width of the frame at `lane`, less the camera's allowance, as nr_sim_view_half computes it from main.c's camera constants */
function viewHalf(lane, allowance = ALLOWANCE) {
  const tanHalf = Math.tan((FOV * 0.5 * Math.PI) / 180), dist = (DESIGN_H / SCALE / PPU) / (2 * tanHalf), cosP = Math.cos((PITCH * Math.PI) / 180);
  return (DESIGN_W / SCALE / PPU) * 0.5 * (dist - lane * cosP) / dist - allowance;
}

// ── the scripts of the flow ─────────────────────────────────────────────────────────────────────────────────────────
/** Rows of a script file as { frame, buttons, pad2? } with `press` laid over them: the buttons of `who` ('p0' | 'p1') held for `hold` frames from `frame`. */
function withPress(rows, frame, who, buttons, hold = 2) {
  const at = (f) => rows.filter((r) => r.frame <= f).at(-1) ?? rows[0];
  const ensure = (f) => {
    if (rows.some((r) => r.frame === f)) return;
    const r = at(f);
    rows.push({ frame: f, buttons: [...r.buttons], ...(r.pad2 ? { pad2: { buttons: [...r.pad2.buttons] } } : {}) });
    rows.sort((a, b) => a.frame - b.frame);
  };
  ensure(frame);
  ensure(frame + hold);
  for (const r of rows) {
    if (r.frame < frame || r.frame >= frame + hold) continue;
    if (who === 'p0') r.buttons = [...new Set([...r.buttons, ...buttons])];
    else { r.pad2 ??= { buttons: [] }; r.pad2.buttons = [...new Set([...r.pad2.buttons, ...buttons])]; }
  }
  return rows;
}
const rowsText = (rows) => `[\n${rows.map((e) => `  ${JSON.stringify(e)}`).join(',\n')}\n]\n`;
/** A script from presses [{ f, p0?, p1?, hold? }]; pad 2 is connected on [pad2From, pad2Until) (pad 1 always). */
function script(presses, { pad2From = 1, pad2Until = Infinity, last } = {}) {
  const frames = new Set([1, pad2From]);
  for (const p of presses) { frames.add(p.f); frames.add(p.f + (p.hold ?? 2)); }
  if (isFinite(pad2Until)) frames.add(pad2Until);
  if (last) frames.add(last);
  return [...frames].sort((a, b) => a - b).map((f) => {
    const held = (who) => [...new Set(presses.filter((p) => p[who] && f >= p.f && f < p.f + (p.hold ?? 2)).flatMap((p) => p[who]))];
    return { frame: f, buttons: held('p0'), ...(f >= pad2From && f < pad2Until ? { pad2: { buttons: held('p1') } } : {}) };
  });
}
const writeScript = (name, rows) => { const f = join(OUT, 'input', name); writeFileSync(f, rowsText(rows)); return f; };
mkdirSync(join(ROOT, 'out/unit7/input'), { recursive: true }); // where the generator keeps the bots' runs

const FULL_N = 2000; // the blade's bot clears the street at 1816; its back press comes 300 ticks later
/** The scripts of gen-input-unit7.mjs, made from the bots as they play now. The blade clears the street faster than the brawler,
 * so the full run is FULL_N ticks (the clear screen, before the bot's back press): the scripts cut from it follow the pause. */
function makeScripts() {
  const files = {};
  const compose = (rows, cut, hand, p1From) => {
    const ev = [...rows.filter((r) => r.frame <= cut).map((r) => ({ frame: r.frame, p0: r.buttons, p1: r.pad2?.buttons ?? [] })), ...hand].sort((a, b) => a.frame - b.frame);
    const out = [];
    let p0 = [], p1 = [];
    for (const e of ev) {
      p0 = e.p0 ?? p0;
      p1 = e.p1 ?? p1;
      const row = { frame: e.frame, buttons: p0, ...(e.frame >= p1From ? { pad2: { buttons: p1 } } : {}) };
      if (out.length && out[out.length - 1].frame === e.frame) out[out.length - 1] = row; else out.push(row);
    }
    return out;
  };
  const phaseTick = (st, phase) => {
    const e = st['nr.events'];
    for (let i = 0; i < st['nr.event_count']; i++) if (e[i * 5 + 1] === EV.PHASE && e[i * 5 + 3] === phase) return e[i * 5];
    throw new Error(`no phase ${phase} in the run`);
  };
  const press = (frame, who, ...buttons) => [{ frame, [who]: buttons }, { frame: frame + 2, [who]: [] }];
  const full = botRows('nr_botfull', FULL_N);
  files['input-2p-full.json'] = scriptText(full.rows);
  const T0 = phaseTick(full.st, PH.UPGRADE);
  files['input-upgrade.json'] = scriptText(compose(full.rows, T0, [{ frame: T0 + 1, p0: [], p1: [] }, ...press(T0 + 5, 'p1', 'start'), ...press(T0 + 10, 'p0', 'right'), ...press(T0 + 40, 'p1', 'right'),
    ...press(T0 + 100, 'p0', 'north'), ...press(T0 + 140, 'p1', 'north'), { frame: T0 + 260, p0: [], p1: [] }], 0));
  files['input-upgrade-tie.json'] = scriptText(compose(full.rows, T0, [{ frame: T0 + 1, p0: [], p1: [] }, { frame: T0 + 40, p0: ['left'], p1: ['right'] }, { frame: T0 + 42, p0: [], p1: [] },
    ...press(T0 + 100, 'p0', 'north'), ...press(T0 + 140, 'p1', 'north'), { frame: T0 + 260, p0: [], p1: [] }], 0));
  const solo = botRows('nr_botsolo', 1500), TS0 = phaseTick(solo.st, PH.UPGRADE);
  files['input-upgrade-join.json'] = scriptText(compose(solo.rows, TS0, [{ frame: TS0 + 1, p0: [], p1: [] }, ...press(TS0 + 20, 'p1', 'start'), ...press(TS0 + 60, 'p0', 'right'), ...press(TS0 + 100, 'p1', 'north'),
    { frame: TS0 + 220, p0: [], p1: [] }], TS0 + 20));
  const J0 = 200;
  files['input-join-mid.json'] = scriptText(compose(solo.rows, 800, [...press(J0, 'p1', 'start'), ...press(J0 + 60, 'p1', 'start'), ...press(J0 + 80, 'p0', 'start')], J0));
  return files;
}
const GEN = makeScripts();
const gen = (name) => JSON.parse(GEN[name]);
const genFile = (name) => writeScript(`gen-${name}`, gen(name));

// ── runs ────────────────────────────────────────────────────────────────────────────────────────────────────────────
const cache = new Map();
function run(ticks, input, tag, app = 'nr', env = {}) {
  const key = `${tag}-${ticks}`;
  if (cache.has(key)) return cache.get(key);
  const base = join(OUT, `${tag}-t${ticks}`);
  const r = nativeWgpu(app, base, ticks, { input, inputDir: join(OUT, 'input'), env });
  if (r.status !== 0) throw new Error(`${app} to tick ${ticks}: ${(r.stderr || r.stdout || '').slice(-300)}`);
  const out = { base, st: readJson(`${base}.json`) };
  cache.set(key, out);
  return out;
}
const decode = (st) => {
  const e = st['nr.events'], kinds = Object.fromEntries(Object.entries(EV).map(([n, v]) => [v, n])), states = Object.fromEntries(Object.entries(ST).map(([n, v]) => [v, n]));
  return Array.from({ length: st['nr.event_count'] }, (_, i) => {
    const [tick, k, actor, a, b] = e.slice(i * 5, i * 5 + 5);
    return { tick, kind: kinds[k], actor, a: kinds[k] === 'ENTER' ? states[a] : a, b };
  });
};
const ofKind = (events, kind, pred = () => true) => events.filter((e) => e.kind === kind && pred(e));
const scriptOf = (name) => readJson(join(ROOT, T, name));
const digest = (st) => createHash('sha256').update(JSON.stringify(Object.keys(st).filter((k) => k.startsWith('nr.')).sort().map((k) => [k, st[k]]))).digest('hex');
const pos = (st, i) => [st['nr.hero_pos'][i * 3], st['nr.hero_pos'][i * 3 + 1]];

/** the tick the pause began, and a script's tick for a menu press relative to it, from the run's own log */
const pauseTick = (events) => ofKind(events, 'PHASE', (e) => e.a === PH.UPGRADE)[0]?.tick;

// ── title ───────────────────────────────────────────────────────────────────────────────────────────────────────────
const FULL_IN = genFile('input-2p-full.json');
const full = run(FULL_N, FULL_IN, 'full');
const fev = decode(full.st);
{
  const joins = ofKind(fev, 'JOIN'), begin = ofKind(fev, 'BEGIN')[0];
  const s30 = run(30, FULL_IN, 'full').st, s50 = run(50, FULL_IN, 'full').st, idle = run(120, `${T}input-idle.json`, 'idle').st;
  const ok = joins.length === 2 && joins[0].actor === 0 && joins[0].a === LIVES && joins[1].actor === 1 && joins[1].a === 2 * LIVES && joins.every((j) => j.b === PH.TITLE) &&
    begin?.a === 2 && begin?.b === 2 * LIVES && begin.tick > joins[1].tick &&
    s30['nr.phase'] === PH.TITLE && s30['nr.players'] === 1 && s30['nr.lives'] === LIVES && s50['nr.phase'] === PH.TITLE && s50['nr.players'] === 2 && s50['nr.lives'] === 2 * LIVES &&
    idle['nr.phase'] === PH.TITLE && idle['nr.players'] === 0 && idle['nr.lives'] === 0 && idle['nr.actor_present'].slice(0, 2).join() === '0,0';
  record('title', ok, `with nobody pressing start the title holds at tick 120 (phase ${idle['nr.phase']}, players ${idle['nr.players']}, lives ${idle['nr.lives']}; both pads are connected, so the tick-${PRESENCE} presence rule is not applied); start from pad 1 at tick ${joins[0]?.tick} joins player 1 (pool ${joins[0]?.a}), from pad 2 at ${joins[1]?.tick} joins player 2 (pool ${joins[1]?.a}); a start from a player that is in begins the fight at ${begin?.tick} with ${begin?.a} players and ${begin?.b} lives`,
    { joins, begin, artifact: 'ui-report.json' });
}

const UPGRADE_IN = genFile('input-upgrade.json'), TIE_IN = genFile('input-upgrade-tie.json');
// ── AE2 ─────────────────────────────────────────────────────────────────────────────────────────────────────────────
let TP;
{
  const probe = run(FULL_N, FULL_IN, 'full');
  TP = pauseTick(decode(probe.st));
  const up = run(TP + 260, UPGRADE_IN, 'upgrade'), ev = decode(up.st);
  const picks = ofKind(ev, 'PICK'), ign = ofKind(ev, 'START_IGNORED'), knock = ev.filter((e) => e.kind === 'ENTER' && e.a === 'SPECIAL_KNOCKBACK' && e.tick > TP), dash = ev.filter((e) => e.kind === 'ENTER' && e.a === 'SPECIAL_DASH' && e.tick > TP);
  const fulls = fev, pick = ofKind(fulls, 'PICK')[0];
  const knockAfter = fulls.filter((e) => e.kind === 'ENTER' && e.a === 'SPECIAL_KNOCKBACK' && e.tick > pick.tick), dashAfter = fulls.filter((e) => e.kind === 'ENTER' && e.a === 'SPECIAL_DASH' && e.tick > pick.tick);
  const ok = TP > 0 && picks.length === 1 && picks[0].actor === 1 && picks[0].a === 1 && picks[0].b === 40 && ign.length === 1 && ign[0].actor === 1 && ign[0].tick === TP + 5 &&
    dash.map((e) => `${e.actor}@${e.tick}`).join() === `0@${TP + 100},1@${TP + 140}` && !knock.length && up.st['nr.special_variant'] === 1 && up.st['nr.pick_player'] === 1 && up.st['nr.phase'] === PH.FIGHT &&
    knockAfter.length === 0 && dashAfter.length > 0 && pick.actor === 1 && pick.a === 1;
  record('AE2 upgrade', ok, `the pause begins at tick ${TP} (wave 2's last kill); a pick at +10 is inside the ${GRACE}-tick grace period and does nothing; start from player 2 (in) at +5 is ignored (${ign.length} logged); player 2 picks the dash at +40; the heroes' next specials, at +100 (player 1) and +140 (player 2), are both special_dash (${dash.length} dash, ${knock.length} knockback); in the full run ${dashAfter.length} dash specials and ${knockAfter.length} knockback specials follow the pick to the end of the arena`,
    { pauseTick: TP, picks, ignored: ign, dash, knockbackAfterPick: knockAfter.length, artifact: 'upgrade-events.json' });
  writeFileSync(join(OUT, 'upgrade-events.json'), `${JSON.stringify({ pauseTick: TP, events: ev.filter((e) => e.tick >= TP), fullRunDashAfterPick: dashAfter.length, fullRunKnockbackAfterPick: knockAfter.length }, null, 2)}\n`);

  // nothing advances in the pause
  const a = run(TP + 6, UPGRADE_IN, 'upgrade').st, b = run(TP + 29, UPGRADE_IN, 'upgrade').st;
  const same = ['nr.hero_pos', 'nr.actor_hp', 'nr.actor_state', 'nr.actor_state_tick', 'nr.rng', 'nr.cam_x', 'nr.wave_phase', 'nr.lives'].every((k) => JSON.stringify(a[k]) === JSON.stringify(b[k]));
  record('pause', same && a['nr.phase'] === PH.UPGRADE && b['nr.phase'] === PH.UPGRADE && b['nr.ticks'] - a['nr.ticks'] === 23,
    `between ticks ${a['nr.ticks']} and ${b['nr.ticks']} of the pause (phase ${b['nr.phase']}) every position, hp, state, state tick, the rng, the camera, the wave phase and the lives are unchanged; only the tick counter moved`, { artifact: 'upgrade-events.json' });
}

// ── same frame ──────────────────────────────────────────────────────────────────────────────────────────────────────
{
  const up = run(TP + 260, TIE_IN, 'tie'), ev = decode(up.st);
  const picks = ofKind(ev, 'PICK'), sp = ev.filter((e) => e.kind === 'ENTER' && (e.a === 'SPECIAL_KNOCKBACK' || e.a === 'SPECIAL_DASH') && e.tick > TP);
  const ok = picks.length === 1 && picks[0].actor === 0 && picks[0].a === 0 && up.st['nr.pick_player'] === 0 && up.st['nr.special_variant'] === 0 && sp.length === 2 && sp.every((e) => e.a === 'SPECIAL_KNOCKBACK');
  record('same frame', ok, `player 1 presses left and player 2 right on tick ${TP + 40}: one pick, by player ${picks[0]?.actor + 1} (the lower port), special ${picks[0]?.a} (knockback); player 2's special at +140 is ${sp[1]?.a}`, { picks, specials: sp, artifact: 'ui-report.json' });
}

// ── joiner in the pause ─────────────────────────────────────────────────────────────────────────────────────────────
{
  const probeRows = gen('input-upgrade-join.json');
  const sole = run(1500, genFile('input-upgrade-join.json'), 'solo-probe', 'nr_botsolo');
  const TS = pauseTick(decode(sole.st));
  const JOIN_IN = writeScript('gen-input-upgrade-join-confirm.json', withPress(probeRows, TS + 20 + CONFIRM_DELAY, 'p1', ['west']));
  const up = run(TS + 220, JOIN_IN, 'upjoin'), ev = decode(up.st);
  const mid = run(TS + 30, JOIN_IN, 'upjoin').st;
  const joins = ofKind(ev, 'JOIN'), picks = ofKind(ev, 'PICK'), pauses = ofKind(ev, 'PHASE', (e) => e.a === PH.UPGRADE), dash = ev.filter((e) => e.kind === 'ENTER' && e.a === 'SPECIAL_DASH' && e.tick > TS);
  const ok = TS > 0 && joins.filter((j) => j.tick > TS).length === 1 && joins.at(-1).actor === 1 && joins.at(-1).tick === TS + 20 + CONFIRM_DELAY && joins.at(-1).b === PH.UPGRADE && joins.at(-1).a === 2 * LIVES &&
    mid['nr.phase'] === PH.UPGRADE && mid['nr.players'] === 2 && picks.length === 1 && picks[0].actor === 0 && picks[0].a === 1 && picks[0].b === 60 && pauses.length === 1 &&
    dash.length === 1 && dash[0].actor === 1 && up.st['nr.phase'] === PH.FIGHT && up.st['nr.special_variant'] === 1;
  record('joiner in pause', ok, `player 1 alone reaches the pause at tick ${TS}; pad 2 starts at +20, confirms at +${20 + CONFIRM_DELAY} and joins (pool ${joins.at(-1)?.a}, players ${mid['nr.players']}) while the pause stays up (phase ${mid['nr.phase']} at +30); player 1 picks the dash at +60 (${picks.length} pick); the joiner's special at +100 is ${dash[0]?.a}; the pause entered ${pauses.length} time(s), so the joiner got no second prompt`,
    { pauseTick: TS, joins, picks, artifact: 'ui-report.json' });
}

// ── AE3 and no duplicate ────────────────────────────────────────────────────────────────────────────────────────────
{
  const J = 200, JC = J + CONFIRM_DELAY;
  const MID_IN = writeScript('gen-input-join-mid-confirm.json', withPress(gen('input-join-mid.json'), JC, 'p1', ['west']));
  const m = run(800, MID_IN, 'mid'), ev = decode(m.st);
  const before = run(JC - 1, MID_IN, 'mid').st, at = run(JC, MID_IN, 'mid').st;
  const joins = ofKind(ev, 'JOIN', (e) => e.actor === 1), spawns = ofKind(ev, 'SPAWN', (e) => e.tick > JC), after = spawns.map((e) => e.b);
  const n0 = after.filter((t) => t === 0).length, n1 = after.filter((t) => t === 1).length;
  const [x, lane] = pos(at, 1), want = at['nr.cam_x'] - viewHalf(lane, BLADE_ALLOWANCE) + MARGIN;
  const alternates = after.every((t, i) => i === 0 || t !== after[i - 1] || spawns[i].tick - spawns[i - 1].tick > 0) && Math.abs(n0 - n1) <= 1 && n0 + n1 === after.length;
  const ok = joins.length === 1 && joins[0].tick === JC && joins[0].a === before['nr.lives'] + LIVES && joins[0].b === PH.FIGHT && before['nr.players'] === 1 && at['nr.players'] === 2 &&
    before['nr.actor_present'][1] === 0 && at['nr.actor_present'][1] === 1 && near(x, want, 0.02) && x < at['nr.cam_x'] - 3 && spawns.length >= 4 && alternates && n0 > 0 && n1 > 0;
  record('AE3 mid-fight join', ok, `solo, ${before['nr.lives']} lives; pad 2 starts at tick ${J} and confirms at ${JC}: player 2 (the hero left, the blade) stands at x ${x.toFixed(3)} (left edge of the frame: camera ${at['nr.cam_x'].toFixed(3)} - half-width ${viewHalf(lane, BLADE_ALLOWANCE).toFixed(3)} + ${MARGIN} = ${want.toFixed(3)}), the pool goes ${before['nr.lives']} -> ${at['nr.lives']} (+${LIVES}), players 1 -> 2; the ${spawns.length} spawns after it target ${after.join(',')} (${n0} to player 1, ${n1} to player 2)`,
    { joins, spawnTargets: after, x, want, artifact: 'join-events.json' });
  const igns = ofKind(ev, 'START_IGNORED'), joinAll = ofKind(ev, 'JOIN');
  const okDup = joinAll.length === 2 && igns.length === 2 && igns[0].actor === 1 && igns[0].tick === J + 60 && igns[1].actor === 0 && igns[1].tick === J + 80 && m.st['nr.joins'] === 1 && m.st['nr.ignored_starts'] === 2 && m.st['nr.players'] === 2;
  record('no duplicate', okDup, `start from pad 2 again at tick ${J + 60} and from pad 1 at ${J + 80} (both in) join nobody: ${joinAll.length} joins in all (player 1 at the title, player 2 once), ${igns.length} starts logged as ignored (actors ${igns.map((e) => e.actor)}), players ${m.st['nr.players']}, mid-run joins ${m.st['nr.joins']}`,
    { ignored: igns, artifact: 'join-events.json' });
  writeFileSync(join(OUT, 'join-events.json'), `${JSON.stringify({ joinTick: J, events: ev.filter((e) => ['JOIN', 'START_IGNORED', 'SPAWN', 'RESPAWN', 'PHASE'].includes(e.kind)) }, null, 2)}\n`);
}

// ── the frame's edge per hero ───────────────────────────────────────────────────────────────────────────────────────
{
  const J = 125, JC = J + CONFIRM_DELAY;
  const rows = writeScript('input-allowance.json', script([{ f: 21, p0: ['start'] }, { f: 25, p0: ['right'] }, { f: 29, p0: ['west'] }, { f: 61, p0: ['start'] }, { f: J, p1: ['start'] }, { f: JC, p1: ['west'] }], { last: 300 }));
  const before = run(JC - 1, rows, 'allow').st, at = run(JC, rows, 'allow').st, ev = decode(run(JC + 1, rows, 'allow').st);
  const [x, lane] = pos(at, 1), want = at['nr.cam_x'] - viewHalf(lane, ALLOWANCE) + MARGIN, blade = at['nr.cam_x'] - viewHalf(lane, BLADE_ALLOWANCE) + MARGIN;
  const lock = ofKind(ev, 'LOCK', (e) => e.actor === 1);
  const ok = before['nr.actor_hero'][0] === 1 && at['nr.actor_hero'][1] === 0 && lock.length === 1 && lock[0].a === 0 && near(x, want, 0.02) && !near(x, blade, 0.1) && BLADE_ALLOWANCE > ALLOWANCE;
  record('allowance per hero', ok, `player 1 is the blade; a brawler joins at the left edge of the frame with the brawler's allowance ${ALLOWANCE}: x ${x.toFixed(3)} (camera ${at['nr.cam_x'].toFixed(3)} - half-width ${viewHalf(lane, ALLOWANCE).toFixed(3)} + ${MARGIN} = ${want.toFixed(3)}), not where the blade's ${BLADE_ALLOWANCE} would put it (${blade.toFixed(3)}); the blade joiners of the other scenarios stand at the blade's`, { x, want, blade, artifact: 'ui-report.json' });
}

// ── full run ────────────────────────────────────────────────────────────────────────────────────────────────────────
{
  const again = run(FULL_N, FULL_IN, 'full-again');
  const bot = run(FULL_N, `${T}input-idle.json`, 'bot', 'nr_botfull');
  const a = readFileSync(`${full.base}.png`), b = readFileSync(`${again.base}.png`);
  const ok = full.st['nr.checksum'] === again.st['nr.checksum'] && digest(full.st) === digest(again.st) && a.equals(b) && full.st['nr.checksum'] === bot.st['nr.checksum'] && full.st['nr.sim_checksum'] === bot.st['nr.sim_checksum'] &&
    full.st['nr.phase'] === PH.CLEAR && full.st['nr.cleared'] === 1 && full.st['nr.events_dropped'] === 0 && full.st['cw.three.missing'] === 0;
  record('full run', ok, `${gen('input-2p-full.json').length} script entries, ${FULL_N} ticks, title to the clear screen (phase ${full.st['nr.phase']}) twice: ${Object.keys(full.st).filter((k) => k.startsWith('nr.')).length} nr.* fields byte-identical (sha256 ${digest(full.st).slice(0, 16)}), checksum ${full.st['nr.checksum']} both times and the screenshot identical; the bot's own run ends on ${bot.st['nr.checksum']}, the same; ${full.st['nr.event_count']} events, ${full.st['nr.events_dropped']} dropped, cw.three.missing ${full.st['cw.three.missing']}`,
    { checksum: [full.st['nr.checksum'], again.st['nr.checksum'], bot.st['nr.checksum']], whitelistSha256: digest(full.st), artifact: 'full-determinism.json' });
  writeFileSync(join(OUT, 'full-determinism.json'), `${JSON.stringify({ ticks: FULL_N, checksum: [full.st['nr.checksum'], again.st['nr.checksum']], botChecksum: bot.st['nr.checksum'], simChecksum: [full.st['nr.sim_checksum'], again.st['nr.sim_checksum']], whitelistSha256: [digest(full.st), digest(again.st)], screenshotEqual: a.equals(b) }, null, 2)}\n`);
}

// ── clear -> title, game over ───────────────────────────────────────────────────────────────────────────────────────
{
  const rows = gen('input-2p-full.json').filter((r) => r.frame <= FULL_N);
  const withBack = [...rows, { frame: 1900, buttons: ['start'], pad2: { buttons: [] } }, { frame: 1902, buttons: ['back'], pad2: { buttons: [] } }, { frame: 1904, buttons: [], pad2: { buttons: [] } }];
  const f1 = join(OUT, 'input-clear-back.json');
  writeFileSync(f1, `${JSON.stringify(withBack)}\n`);
  const before = run(1901, f1, 'clearback').st, after = run(1950, f1, 'clearback').st;
  const clearEv = decode(run(1901, f1, 'clearback').st);
  const ok = before['nr.phase'] === PH.CLEAR && before['nr.start_refused'] === 1 && ofKind(clearEv, 'START_REFUSED').length === 1 && ofKind(clearEv, 'START_REFUSED')[0].tick === 1900 && after['nr.phase'] === PH.TITLE && after['nr.players'] === 0 && after['nr.lives'] === 0 && after['nr.wave'] === 0 && after['nr.ticks'] === 1950 && after['nr.cleared'] === 0;
  record('clear -> title', ok, `the clear screen at tick 1901 (phase ${before['nr.phase']}) refuses the start at 1900 (counted ${before['nr.start_refused']}, logged); back at 1902 returns to the title: phase ${after['nr.phase']}, players ${after['nr.players']}, lives ${after['nr.lives']}, wave ${after['nr.wave']}, cleared ${after['nr.cleared']}, the tick counter on at ${after['nr.ticks']}`, { artifact: 'ui-report.json' });


  // title return unlocks both heroes: the blade is free for the first player to ask for it again
  const rows2 = [...withPress(withPress(withPress(JSON.parse(JSON.stringify(withBack)), 1910, 'p0', ['start']), 1914, 'p0', ['right']), 1918, 'p0', ['west'])];
  const f1b = join(OUT, 'input-clear-back-pick.json');
  writeFileSync(f1b, rowsText(rows2));
  const gone = run(1903, f1b, 'clearback2').st, again2 = run(1940, f1b, 'clearback2').st, ev2 = decode(again2).filter((e) => e.tick > 1902);
  const okLock = before['nr.hero_lock'] === 3 && gone['nr.hero_lock'] === 0 && gone['nr.refused_confirms'] === 0 && again2['nr.hero_lock'] === 2 && again2['nr.actor_hero'][0] === 1 && again2['nr.players'] === 1 && ofKind(ev2, 'LOCK').length === 1 && ofKind(ev2, 'REFUSED').length === 0;
  record('title return unlocks', okLock, `the clear screen holds both heroes (lock mask ${before['nr.hero_lock']}); back at 1902 clears the mask (${gone['nr.hero_lock']}); player 1 then asks for the blade (start 1910, right 1914, attack 1918) and gets it at once: lock mask ${again2['nr.hero_lock']}, hero ${again2['nr.actor_hero'][0]}, no refusal`, { artifact: 'ui-report.json' });

  // game over: player 1 alone, left to be beaten; start at the end is refused, back returns to the title, a start there joins again
  const idle = [{ frame: 1, buttons: [], pad2: { buttons: [] } }, { frame: 20, buttons: ['start'] }, { frame: 22, buttons: [] }, { frame: 24, buttons: ['west'] }, { frame: 26, buttons: [] }, { frame: 60, buttons: ['start'] }, { frame: 62, buttons: [] }, { frame: 4300, buttons: ['start'] }, { frame: 4302, buttons: [] },
    { frame: 4400, buttons: ['back'] }, { frame: 4402, buttons: [] }, { frame: 4500, buttons: ['start'] }, { frame: 4502, buttons: [] }, { frame: 4504, buttons: ['west'] }, { frame: 4506, buttons: [] }];
  const f2 = join(OUT, 'input-gameover.json');
  writeFileSync(f2, `${JSON.stringify(idle)}\n`);
  const go = run(4350, f2, 'gameover'), gev = decode(go.st), over = ofKind(gev, 'GAME_OVER')[0];
  const frozen = run(4300, f2, 'gameover').st, ref = run(4350, f2, 'gameover').st, back = run(4450, f2, 'gameover').st, again = run(4520, f2, 'gameover').st;
  const same = ['nr.hero_pos', 'nr.actor_hp', 'nr.actor_state', 'nr.cam_x', 'nr.wave', 'nr.lives'].every((k) => JSON.stringify(frozen[k]) === JSON.stringify(ref[k]));
  const okGo = over && go.st['nr.phase'] === PH.GAMEOVER && go.st['nr.game_over'] === 1 && go.st['nr.start_refused'] === 1 && ofKind(gev, 'START_REFUSED').length === 1 && same &&
    back['nr.phase'] === PH.TITLE && back['nr.ticks'] === 4450 && back['nr.start_refused'] === 0 && again['nr.phase'] === PH.TITLE && again['nr.players'] === 1 && again['nr.lives'] === LIVES;
  record('game over', okGo, `solo and idle: the pool empties and the game is over at tick ${over?.tick}; the start at 4300 is refused (counted ${go.st['nr.start_refused']}, logged) and nothing moves; back at 4400 returns to the title (phase ${back['nr.phase']}, the tick counter on at ${back['nr.ticks']}); a start at 4500 opens its selection and the confirm at 4504 joins a new player 1 (players ${again['nr.players']}, lives ${again['nr.lives']})`, { gameOverTick: over?.tick, artifact: 'ui-report.json' });
}

// ── hero selection ──────────────────────────────────────────────────────────────────────────────────────────────────
const HERO = { BRAWLER: 0, BLADE: 1 };
{
  // pick, pick no confirm: input-pick.json (both pads at the title)
  const PICK = `${T}input-pick.json`, pick = scriptOf('input-pick.json');
  const first = (who, button, n = 0) => { const out = []; let prev = false; for (const r of pick) { const list = who === 'p1' ? r.pad2?.buttons ?? [] : r.buttons, d = list.includes(button); if (d && !prev) out.push(r.frame); prev = d; } return out[n]; };
  const sStart = first('p0', 'start'), noConfirmAgain = first('p0', 'start', 1), p2Right = first('p1', 'right'), p2Attack = first('p1', 'west'), p1Right = first('p0', 'right'), p1Refused = first('p0', 'west'), p1Takes = first('p0', 'west', 1), begin = first('p0', 'start', 2);
  const at = (t) => run(t, PICK, 'pick').st, ev = decode(run(begin + 40, PICK, 'pick').st);
  const open = at(noConfirmAgain + 30), p2In = at(p2Attack + 1), refused = at(p1Refused + 1), both = at(p1Takes + 1), fight = at(begin + 40);
  const lock = ofKind(ev, 'LOCK'), ref = ofKind(ev, 'REFUSED'), joins = ofKind(ev, 'JOIN'), sel = ofKind(ev, 'SELECT');
  const okNo = open['nr.phase'] === PH.TITLE && open['nr.players'] === 0 && open['nr.lives'] === 0 && open['nr.actor_present'].slice(0, 2).join() === '0,0' && open['nr.select_active'].join() === '1,1' && open['nr.hero_lock'] === 0 &&
    sel.length === 2 && sel.every((e) => e.tick === sStart) && ofKind(ev, 'BEGIN').filter((e) => e.tick < p2Attack).length === 0 && open['nr.ignored_starts'] === 0;
  record('pick no confirm', okNo, `start from both pads at tick ${sStart} and again at ${noConfirmAgain} with no confirm: at tick ${noConfirmAgain + 30} the title holds (phase ${open['nr.phase']}), nobody is present, the pool is ${open['nr.lives']}, both selections are open (${open['nr.select_active']}), no hero is locked and no fight has begun`,
    { sel, artifact: 'ui-report.json' });
  const okPick = p2In['nr.hero_lock'] === 2 && p2In['nr.actor_present'].slice(0, 2).join() === '0,1' && p2In['nr.actor_hero'][1] === HERO.BLADE && p2In['nr.players'] === 1 && p2In['nr.lives'] === LIVES && p2In['nr.select_active'].join() === '1,0' &&
    lock[0]?.actor === 1 && lock[0].a === HERO.BLADE && lock[0].tick === p2Attack && ref.length === 1 && ref[0].actor === 0 && ref[0].a === HERO.BLADE && ref[0].b === 1 && ref[0].tick === p1Refused &&
    refused['nr.refused_confirms'] === 1 && refused['nr.actor_present'][0] === 0 && refused['nr.select_active'][0] === 1 && refused['nr.select_cursor'][0] === HERO.BRAWLER && refused['nr.hero_lock'] === 2 &&
    lock[1]?.actor === 0 && lock[1].a === HERO.BRAWLER && lock[1].tick === p1Takes && both['nr.hero_lock'] === 3 && both['nr.actor_hero'].slice(0, 2).join() === '0,1' && both['nr.players'] === 2 && both['nr.lives'] === 2 * LIVES &&
    joins.map((j) => `${j.actor}@${j.tick}`).join() === `1@${p2Attack},0@${p1Takes}` && joins.every((j) => j.b === PH.TITLE) && fight['nr.phase'] === PH.FIGHT && ofKind(ev, 'BEGIN')[0].tick === begin && ofKind(ev, 'BEGIN')[0].a === 2;
  record('pick', okPick, `player 2 taps right (blade) at ${p2Right} and confirms at ${p2Attack}: it holds the blade (lock mask ${p2In['nr.hero_lock']}, pool ${p2In['nr.lives']}); player 1 taps right at ${p1Right} and confirms the blade at ${p1Refused}: refused (logged against holder ${ref[0]?.b}, counted ${refused['nr.refused_confirms']}), still not present, its cursor sent to the brawler; its next confirm at ${p1Takes} locks the brawler (mask ${both['nr.hero_lock']}, heroes ${both['nr.actor_hero'].slice(0, 2)}, pool ${both['nr.lives']}); the fight begins at ${begin} from player 1's start`,
    { lock, refused: ref, joins, artifact: 'ui-report.json' });

  // pick ties: two scripts on one tick
  const tieScript = (name, extra) => writeScript(name, script([{ f: 21, p0: ['start'], p1: ['start'] }, ...extra, { f: 61, p0: ['start'] }], { last: 90 }));
  const BOTH = tieScript('input-pick-tie.json', [{ f: 25, p0: ['right'], p1: ['right'] }, { f: 29, p0: ['west'], p1: ['west'] }, { f: 33, p1: ['west'] }]);
  const tie = run(40, BOTH, 'tie-blade'), tev = decode(tie.st);
  const okTie = ofKind(tev, 'LOCK').map((e) => `${e.actor}:${e.a}@${e.tick}`).join() === '0:1@29,1:0@33' && ofKind(tev, 'REFUSED').length === 1 && ofKind(tev, 'REFUSED')[0].actor === 1 && ofKind(tev, 'REFUSED')[0].tick === 29 && ofKind(tev, 'REFUSED')[0].b === 0 &&
    tie.st['nr.actor_hero'].slice(0, 2).join() === '1,0' && tie.st['nr.hero_lock'] === 3 && tie.st['nr.players'] === 2;
  const SPLIT = tieScript('input-pick-split.json', [{ f: 25, p1: ['right'] }, { f: 29, p0: ['west'], p1: ['west'] }]);
  const spl = run(40, SPLIT, 'tie-split'), sev = decode(spl.st);
  const okSplit = ofKind(sev, 'LOCK').map((e) => `${e.actor}:${e.a}@${e.tick}`).join() === '0:0@29,1:1@29' && !ofKind(sev, 'REFUSED').length && spl.st['nr.actor_hero'].slice(0, 2).join() === '0,1' && spl.st['nr.hero_lock'] === 3 && spl.st['nr.refused_confirms'] === 0;
  record('pick ties', okTie && okSplit, `both players move to the blade and confirm on tick 29: the lower port (player 1) locks it, player 2 is refused (holder 0) and takes the brawler at 33 (lock events ${ofKind(tev, 'LOCK').map((e) => `${e.actor}:${e.a}@${e.tick}`)}); with player 1 on the brawler and player 2 on the blade, both lock on tick 29 (${ofKind(sev, 'LOCK').map((e) => `${e.actor}:${e.a}@${e.tick}`)}) and nothing is refused`,
    { tie: ofKind(tev, 'LOCK'), split: ofKind(sev, 'LOCK'), artifact: 'ui-report.json' });
}

// pick mid-fight: player 1 alone fights; pad 2 selects while the fight runs (wave 1's grunts spawn meanwhile)
{
  const J = 125, SOLO = [{ f: 21, p0: ['start'] }, { f: 21 + CONFIRM_DELAY, p0: ['west'] }, { f: 61, p0: ['start'] }];
  const MIDP = writeScript('input-pick-mid.json', script([...SOLO, { f: J, p1: ['start'] }, { f: J + 4, p1: ['left'] }, { f: J + 8, p1: ['west'] }, { f: J + 60, p1: ['west'] }], { pad2From: 1, last: 320 }));
  const at = (t) => run(t, MIDP, 'pickmid').st, m = run(320, MIDP, 'pickmid'), ev = decode(m.st);
  const before = at(J - 1), sel = at(J + 6), refusedAt = at(J + 9), waiting = at(J + 59), joined = at(J + 60), later = at(320);
  const sp = ofKind(ev, 'SPAWN', (e) => e.tick > J && e.tick < J + 60), lock = ofKind(ev, 'LOCK', (e) => e.actor === 1), ref = ofKind(ev, 'REFUSED', (e) => e.actor === 1), joinEv = ofKind(ev, 'JOIN', (e) => e.actor === 1);
  const [x, lane] = pos(joined, 1), want = joined['nr.cam_x'] - viewHalf(lane, BLADE_ALLOWANCE) + MARGIN;
  const targetsP2 = (st) => st['nr.actor_target'].map((t, i) => (i >= 2 && st['nr.actor_present'][i] && t === 1 ? i : -1)).filter((i) => i >= 0);
  const ok = before['nr.players'] === 1 && before['nr.lives'] === LIVES && sel['nr.select_active'].join() === '0,1' && sel['nr.actor_present'][1] === 0 && sel['nr.players'] === 1 && sel['nr.lives'] === LIVES && sel['nr.joins'] === 0 &&
    refusedAt['nr.select_cursor'][1] === HERO.BLADE && refusedAt['nr.refused_confirms'] === 1 && refusedAt['nr.actor_present'][1] === 0 && refusedAt['nr.lives'] === LIVES &&
    ref.length === 1 && ref[0].tick === J + 8 && ref[0].a === HERO.BRAWLER && ref[0].b === 0 && lock.length === 1 && lock[0].tick === J + 60 && lock[0].a === HERO.BLADE &&
    !targetsP2(sel).length && !targetsP2(refusedAt).length && !targetsP2(waiting).length && sp.length >= 2 && sp.every((e) => e.b === 0) && waiting['nr.players'] === 1 && waiting['nr.lives'] === LIVES && waiting['nr.actor_present'][1] === 0 &&
    waiting['nr.actor_target'].some((t, i) => i >= 2 && waiting['nr.actor_present'][i] && t === 0) &&
    joined['nr.players'] === 2 && joined['nr.lives'] === 2 * LIVES && joined['nr.actor_hero'][1] === HERO.BLADE && joined['nr.hero_lock'] === 3 && joinEv.length === 1 && joinEv[0].tick === J + 60 && joinEv[0].b === PH.FIGHT && joinEv[0].a === 2 * LIVES &&
    near(x, want, 0.02) && joined['nr.joins'] === 1 && later['nr.select_active'].join() === '0,0';
  record('pick mid-fight', ok, `player 1 fights alone (${before['nr.lives']} lives); pad 2 starts at ${J}: its selection opens (player 2 is not present, the pool stays ${sel['nr.lives']}, no enemy targets it, the ${sp.length} spawns meanwhile all go to player 1); it moves to the brawler player 1 holds and confirms at ${J + 8}: refused (counted ${refusedAt['nr.refused_confirms']}), the cursor goes to the blade; the confirm at ${J + 60}, with ${sp.length} enemies spawned and chasing player 1 meanwhile, locks the blade and joins it at x ${x.toFixed(3)} (the left edge of the frame: ${want.toFixed(3)}), pool ${joined['nr.lives']}, mid-fight joins ${joined['nr.joins']}`,
    { lock, refused: ref, x, want, artifact: 'ui-report.json' });
}

// pick disconnect: a selecting player is dropped, a confirmed blade keeps the hero
{
  const D1 = writeScript('input-pick-drop-title.json', script([{ f: 21, p1: ['start'] }], { pad2Until: 40, last: 80 }));
  const d1 = run(60, D1, 'drop-title'), dev1 = decode(d1.st), drop1 = ofKind(dev1, 'DROPPED');
  const okTitle = drop1.length === 1 && drop1[0].actor === 1 && drop1[0].tick === 40 && drop1[0].a === PH.TITLE && d1.st['nr.select_active'].join() === '0,0' && d1.st['nr.actor_present'].slice(0, 2).join() === '0,0' && d1.st['nr.players'] === 0 && d1.st['nr.lives'] === 0;
  const J = 200, SOLO = [{ f: 21, p0: ['start'] }, { f: 21 + CONFIRM_DELAY, p0: ['west'] }, { f: 61, p0: ['start'] }];
  const D2 = writeScript('input-pick-drop-fight.json', script([...SOLO, { f: J, p1: ['start'] }], { pad2Until: J + 6, last: 300 }));
  const d2 = run(260, D2, 'drop-fight'), dev2 = decode(d2.st), drop2 = ofKind(dev2, 'DROPPED');
  const okFight = drop2.length === 1 && drop2[0].actor === 1 && drop2[0].tick === J + 6 && drop2[0].a === PH.FIGHT && d2.st['nr.select_active'].join() === '0,0' && d2.st['nr.actor_present'][1] === 0 && d2.st['nr.players'] === 1 && d2.st['nr.lives'] === LIVES && d2.st['nr.joins'] === 0;
  record('pick drop', okTitle && okFight, `a selecting player whose pad goes away is dropped: at the title (pad 2 starts at 21, goes away at 40: dropped at ${drop1[0]?.tick}, nobody present, pool ${d1.st['nr.lives']}) and in the fight (pad 2 starts at ${J}, goes away at ${J + 6}: dropped at ${drop2[0]?.tick}, pool ${d2.st['nr.lives']}, mid-fight joins ${d2.st['nr.joins']})`,
    { drop1, drop2, artifact: 'ui-report.json' });

  // a confirmed blade keeps the lock while its pad is away; the other pad cannot confirm it; the pad back plays the blade again
  const AWAY = [40, 120], FIGHT = 141, AJ = 200;
  const KEEP = writeScript('input-pick-keep.json', script([{ f: 21, p1: ['start'] }, { f: 25, p1: ['right'] }, { f: 29, p1: ['west'] },
    { f: 61, p0: ['start'] }, { f: 65, p0: ['right'] }, { f: 69, p0: ['west'] }, { f: 73, p0: ['west'] }, { f: FIGHT, p0: ['start'] }], { pad2From: 1, last: 400 }));
  // pad 2 is away on [40, 120) and [AJ, AJ + 40): the rows without pad2 are what the platform reads as a disconnected pad
  const keepRows = JSON.parse(readFileSync(KEEP, 'utf8')).map((r) => ({ ...r }));
  for (const r of keepRows) if ((r.frame >= AWAY[0] && r.frame < AWAY[1]) || (r.frame >= AJ && r.frame < AJ + 40)) delete r.pad2;
  for (const f of [AWAY[0], AWAY[1], AJ, AJ + 40]) if (!keepRows.some((r) => r.frame === f)) { const prev = keepRows.filter((r) => r.frame <= f).at(-1); keepRows.push({ frame: f, buttons: [...prev.buttons], ...(!((f >= AWAY[0] && f < AWAY[1]) || (f >= AJ && f < AJ + 40)) ? { pad2: { buttons: [] } } : {}) }); }
  keepRows.sort((a, b) => a.frame - b.frame);
  const KEEPF = writeScript('input-pick-keep-away.json', keepRows);
  const k = run(400, KEEPF, 'keep'), kev = decode(k.st), at = (t) => run(t, KEEPF, 'keep').st;
  const away = at(100), back = at(130), fight = at(FIGHT + 20), gone = at(AJ + 20), home = at(AJ + 60);
  const ref = ofKind(kev, 'REFUSED'), lock = ofKind(kev, 'LOCK');
  const ok = lock[0]?.actor === 1 && lock[0].a === HERO.BLADE && lock[0].tick === 29 && ref.length === 1 && ref[0].actor === 0 && ref[0].a === HERO.BLADE && ref[0].b === 1 && ref[0].tick === 69 && lock[1]?.actor === 0 && lock[1].a === HERO.BRAWLER && lock[1].tick === 73 &&
    away['nr.hero_lock'] === 3 && away['nr.actor_present'].slice(0, 2).join() === '1,1' && away['nr.actor_hero'][1] === HERO.BLADE && back['nr.actor_hero'][1] === HERO.BLADE && back['nr.players'] === 2 &&
    fight['nr.phase'] === PH.FIGHT && fight['nr.players'] === 2 && fight['nr.actor_away'][1] === 0 && fight['nr.actor_hero'].slice(0, 2).join() === '0,1' &&
    gone['nr.actor_away'][1] === 1 && gone['nr.actor_hero'][1] === HERO.BLADE && gone['nr.hero_lock'] === 3 && gone['nr.actor_present'][1] === 1 && home['nr.actor_away'][1] === 0 && home['nr.actor_hero'][1] === HERO.BLADE && home['nr.players'] === 2;
  record('pick keeps hero', ok, `player 2 confirms the blade at 29 and its pad goes away at ${AWAY[0]}: at 100 it is still present as the blade and the lock mask is ${away['nr.hero_lock']}; player 1 asks for the blade at 69: refused (holder ${ref[0]?.b}) although the holder's pad is away, and takes the brawler at 73; the pad back at ${AWAY[1]} is the blade again (hero ${back['nr.actor_hero'][1]}); in the fight a second disconnect at ${AJ} leaves it present and away with hero ${gone['nr.actor_hero'][1]}, and the pad back at ${AJ + 40} plays it again (away ${home['nr.actor_away'][1]})`,
    { lock, refused: ref, artifact: 'ui-report.json' });
}

// ── glyphs ──────────────────────────────────────────────────────────────────────────────────────────────────────────
{
  const windows = [['frame 0 (control)', 0, 4], ['title and joins', 1, 80], ['fight', 400, 60], ['upgrade pause', TP + 1, 60], ['clear screen', 1830, 90]];
  const bakes = [];
  for (const [label, start, n] of windows) {
    const tag = `trace-${start}`, file = join(OUT, `${tag}.trace.json`);
    const r = nativeWgpu('nr', join(OUT, tag), start + n + 2, { input: FULL_IN, inputDir: join(OUT, 'input'),
      env: { CW_PROFILE_TRACE: file, CW_PROFILE_TRACE_START: String(start), CW_PROFILE_TRACE_FRAMES: String(n) } });
    if (r.status !== 0) throw new Error(`trace ${label}: ${(r.stderr || r.stdout || '').slice(-200)}`);
    const tr = readJson(file), events = Array.isArray(tr) ? tr : tr.traceEvents;
    const frames = events.filter((e) => e.name === 'frame' && e.ph === 'X' && e.args && e.args.frame !== undefined);
    const baked = events.filter((e) => e.name === 'text.glyph_bake');
    const perFrame = {};
    for (const b of baked) { const f = frames.find((fr) => b.ts >= fr.ts && b.ts <= fr.ts + fr.dur); const k = f ? f.args.frame : 'outside'; perFrame[k] = (perFrame[k] || 0) + 1; }
    bakes.push({ label, start, frames: frames.length, bakeZones: baked.length, afterFrame0: Object.entries(perFrame).filter(([k]) => k !== '0').reduce((s, [, v]) => s + v, 0), perFrame });
  }
  const ctl = bakes[0], rest = bakes.slice(1);
  const st = full.st;
  const ok = ctl.bakeZones > 0 && (ctl.perFrame[0] || 0) > 0 && rest.every((w) => w.frames > 0 && w.afterFrame0 === 0 && w.bakeZones === 0) && st['nr.ui_glyphs_missing'] === 0 && st['r2d.atlas_pages'] === 1;
  record('glyphs', ok, `a profiler trace of each screen: the control sees ${ctl.perFrame[0] || 0} text.glyph_bake zones in frame 0 (the preload), and the title (${rest[0].frames} frames traced), the fight (${rest[1].frames}), the upgrade screen (${rest[2].frames}) and the clear screen (${rest[3].frames}) bake ${rest.map((w) => w.bakeZones).join(', ')} after it; glyphs missing ${st['nr.ui_glyphs_missing']}, render2d atlas pages ${st['r2d.atlas_pages']}`,
    { windows: bakes, artifact: 'glyph-bakes.json' });
  writeFileSync(join(OUT, 'glyph-bakes.json'), `${JSON.stringify({ windows: bakes, glyphsMissing: st['nr.ui_glyphs_missing'], atlasPages: st['r2d.atlas_pages'] }, null, 2)}\n`);
}

// ── sound ───────────────────────────────────────────────────────────────────────────────────────────────────────────
{
  const st = full.st, names = Object.keys(SFX), counts = st['nr.sfx_count'], ticks = st['nr.sfx_tick'], played = st['nr.sfx_played'];
  const capsOk = names.every((n) => voiceCaps[n]?.maxVoices > 0);
  const ok = counts.length === names.length && counts.every((c) => c > 0) && ticks.every((t) => t > 0 && t <= FULL_N) && played.every((p) => p > 0 && p <= FULL_N) && st['nr.voice_created'] === 1 && capsOk;
  record('sound', ok, `${names.map((n, i) => `${n.toLowerCase()} asked ${counts[i]}x, last at tick ${ticks[i]}, ${played[i]} voices`).join('; ')}; a voice was created (${st['nr.voice_created']}); per-sound voice caps ${names.map((n) => `${n.toLowerCase()} ${voiceCaps[n]?.maxVoices}`).join(', ')}`,
    { counts, ticks, played, voiceCaps, artifact: 'ui-report.json' });
}

writeFileSync(join(OUT, 'ui-report.json'), `${JSON.stringify({ results, constants: { LIVES, GRACE, PRESENCE, MARGIN }, voiceCaps }, null, 2)}\n`);
writeFileSync(join(OUT, 'ui-report.txt'), `${lines.join('\n')}\n`);
if (PUBLISH) { mkdirSync(PUBLISH, { recursive: true }); for (const f of ['ui-report.json', 'ui-report.txt', 'upgrade-events.json', 'join-events.json', 'full-determinism.json', 'glyph-bakes.json']) copyFileSync(join(OUT, f), join(PUBLISH, f)); }
console.log(failed ? `${failed} scenario(s) FAILED` : `all ${results.length} scenarios passed`);
process.exit(failed ? 1 : 0);
