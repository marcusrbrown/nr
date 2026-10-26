# Blade fighter: simulation notes (Units 3 and 4)

Plan: `docs/plans/2026-10-25-001-feat-blade-fighter-plan.md`. Origin: `docs/brainstorms/2026-10-25-blade-hero-requirements.md`.
Measured on one machine: Apple M1 Pro, macOS 15.7.9, native binary on WebGPU (Dawn on Metal), romdev 0.150.2. Commands and logs are at
the end of each unit's section.

## Unit 3: hero identity and the pick flow

### What changed in the simulation

- `nr_actor.hero` (0 brawler, 1 blade) sits in `n[]` pad slot 24 of `checksum_of`, so it is hashed for every actor; a brawler (and
  every enemy) holds 0 there, so their hashes are what they were.
- `ex[]` grows from 8 to 16 words: the per-player selecting flag and cursor, the lock mask and the refused-confirm count are added
  after the old eight. It is hashed only when the run has a title (`!auto_presence`), as before.
- `nr_input.grab_held` is the held grab button; `input_from_mask` and `read_input` both build it. `grab` stays the edge.
- Start opens a pad's selection (cursor on the first free hero); a tap moves it (left the brawler, right the blade); Attack confirms.
  Presence, lives, the join event and the mid-fight spawn happen on the confirm. A player that confirmed this tick stands up with
  nothing pressed. Confirms go in port order, so the lower port wins a same-hero tie and different heroes both lock; a refused
  confirm sends the cursor to the first free hero. Taps and confirms count only for a player that was selecting before the tick.
- At the title only a start from a confirmed player begins the fight; a player still selecting goes on selecting into the fight.
- A selecting player whose pad disconnects is dropped (`NR_EV_DROPPED`). A confirmed player whose pad disconnects stays present and
  keeps the hero and the lock (`set_away` is unchanged); the lock mask clears only when a new run begins on the title.
- Start on the clear screen is refused and counted like Start at game over (`start_refused`, `NR_EV_START_REFUSED`).
- New events appended after `NR_EV_PHASE`: `NR_EV_SELECT`, `NR_EV_LOCK`, `NR_EV_REFUSED`, `NR_EV_DROPPED`.
- Builds without a title assign heroes with `-DNR_BLADE_MASK=<bits>` (CMake cache variable, default 0): `nr_sim_set_hero` after
  `nr_sim_init`. This is the control that moves a golden.
- Bot: on the title player 1 opens its selection (start at 20) and confirms the hero the cursor offers (attack at 24), player 2 does the
  same (start 40, attack 44), player 1 starts the fight (60). Player 1 gets the brawler and player 2 the blade, so a two-player bot
  run is a two-hero run.

### Input scripts: no-title or title-flow

An input script is classified by the app it runs on. A script on a no-title app (`NR_NO_TITLE`, `NR_DUMMIES`, `NR_LOOK`, the legacy
stages: the fight starts on tick 1 and the players are decided on tick 30) never touches the title flow and its final state is held
byte-identical to `notitle-baseline.json`. A script on `nr`, `nr_botfull` or `nr_botsolo` goes through the title.

| Script | Apps | Class |
| --- | --- | --- |
| `input-waves.json` | `nr_waves` (also `nr_bot` for the bot's own run) | no-title |
| `input-waves-solo.json` | `nr_waves` | no-title |
| `input-waves-disconnect.json` | `nr_waves` | no-title |
| `input-combat.json` | `nr_dummies` | no-title |
| `input-scroll.json` | `nr_dummies` | no-title |
| `input-pillar.json` | `nr_dummies`, `nr_arena_bare` | no-title |
| `input-look.json` | `nr_look` | no-title |
| `input-fx-p2.json` | `nr_look` | no-title |
| `input-idle.json` | `nr_bot`, `nr_bot1`, `nr_stress` | no-title |
| `input-idle.json` | `nr_botfull` (`waves-hosts.mjs`, `ui-check.mjs`) | title-flow: the bot plays the menus and the script only holds the pads connected |
| `input-2p-full.json` | `nr` | title-flow |
| `input-join-mid.json` | `nr` | title-flow |
| `input-upgrade.json` | `nr` | title-flow |
| `input-upgrade-tie.json` | `nr` | title-flow |
| `input-upgrade-join.json` | `nr`, `nr_botsolo` | title-flow |
| `input-pick.json` (Unit 3) | `nr` | title-flow |
| `input-blade.json` (Unit 4) | `nr_blade` (`NR_DUMMIES` + `NR_BLADE_SCENE`) | no-title |

The five committed title-flow scripts predate the pick flow: their Start presses now open a selection that nothing confirms, so they
never leave the title. They are regenerated from the bots in Unit 7 (`gen-input-unit7.mjs`); until then `ui-check.mjs` runs the scripts
the generator makes now (written to its `out/` directory) and adds the confirm presses the generator does not know about (the pad-2
joins of `input-upgrade-join` and `input-join-mid`). Still naming the old files, for Unit 7: `brawler.mjs`, `controls.mjs`,
`look-set.mjs`, `perf-carts.mjs`, `romdev-look.mjs`, `romdev-unit7.mjs`, `romdev-unit8.mjs`, `title-contrast-check.mjs`,
`ui-captures.mjs`, `waves-hosts.mjs`, `goldens.json` and `tests/gates.json`.

### No-title proof

`notitle-baseline.json` holds the checksum, the simulation checksum and a digest of the whole `nr.*` state (less host-local counters
and the fields added since) of 13 no-title (app, script) pairs, recorded on the binary of `6cedcb4` before any change to the
simulation. `sim-check.mjs` ("no-title runs") runs the same 13 on the current binary: all match, and the waves and combat goldens of
`goldens.json` (1922784415, 1835212864) reproduce. The control ("hero control") builds `nr_waves` with `-DNR_BLADE_MASK=1`: the same
script ends on 1523572666 (simulation checksum 355102718) instead of 1922784415 (562435507).

### New debug fields (Unit 7 adds them to every whitelist copy)

`nr.actor_hero` (i32 x 11), `nr.select_active` (i32 x 2), `nr.select_cursor` (i32 x 2), `nr.hero_lock` (i32), `nr.refused_confirms` (i32).
Whitelist copies that list `nr.actor_present` and so need the same five entries: `games/nr/tests/brawler.mjs`,
`games/nr/tests/waves-hosts.mjs`, `games/nr/tests/ui-captures.mjs`, `games/nr/tests/look-captures.mjs` and `tests/gates.json`
(its `fields` arrays). `sim-check.mjs` and `ui-check.mjs` read the debug state whole and need no change.

## Unit 4: the blade's moveset and Guard

### Rows and numbers (starting values; no blade clips exist yet)

Six states are appended after `NR_ST_STAGGER`, in the existing `DEF` row format (`sim-check.mjs` and `enemies-check.mjs` parse them by regex):

| State | length / startup / active | reach (x0..x1) | damage | notes |
| --- | --- | --- | --- | --- |
| `blade_hit1` | 26 / 5 / 9 | 0.2 .. 1.9 | 1 | brawler hit1: 22 / 4 / 9, 0.2 .. 1.3 |
| `blade_hit2` | 26 / 5 / 9 | 0.2 .. 1.9 | 1 | chains from hit1 on a recovery tick, as the brawler's |
| `blade_hit3` | 32 / 5 / 9 | 0.2 .. 2.2 | 2, knocks down | brawler hit3: 25 / 4 / 9, 0.2 .. 1.5; total 84 ticks against 69 |
| `blade_dash` | 28 / 3 / 13 | -0.3 .. 1.4 | 1 | moves 0.2 a tick on its 13 active ticks (2.6 units), so the swept box hits each enemy on its path once |
| `guard` | held (0) | | | entered on the held Grab; ends the tick the button is up; move input only turns her |
| `guard_flinch` | 14 | | | returns to `guard` if Grab is still down, else to idle |

Her specials, jump, jump attack (`jumpkick`), hurt, knockdown and get-up are the shared states. `hero_free` picks the entry state by
hero; the grab button grabs for the brawler and holds Guard for the blade (`guard_held`, hashed in `n[]` slot 25, built from
`nr_input.grab_held`). The block check sits in `resolve_hits` before `apply_hit`: a frontal hit (attacker on her facing side, an
attacker at exactly her x counts) on a guarding blade, or on one in the flinch with Grab down, costs no hp, does not turn her, grants
no invulnerability, and pushes her away from the attacker (along her back for a same-x attacker) into the flinch: `GUARD_PUSH` 0.09 x 10
ticks = 0.495 units for a grunt, `GUARD_PUSH_HEAVY` 0.2 x 12 = 1.3 units for the heavy's hook (2.6 times as far). A rear hit goes through
`apply_hit`. A flinch with Grab released is not a block: the hit lands. New event `NR_EV_BLOCK` (actor attacker, a blocker, b the hp the hit
would have taken), appended after `NR_EV_DROPPED`; it asks for the hit sound.

### Camera margin

`nr_sim_view_half(s, lane, allowance)` takes the allowance; `nr_sim_allowance(s, i)` gives the blade's `blade_allowance` to a player
holding the blade and the view's `allowance` (1.2) to everyone else. The checks that name the left-edge respawn and the leash read both.

- Provisional blade allowance: **`BLADE_ALLOWANCE` 1.6** in `main.c` (her third hit reaches 2.2 units, and there is no atlas to measure). Unit 5
  replaces it from her widest frame; `ui-check.mjs` and `sim-check.mjs` read the macro from `main.c`.

### Stand-in for the blade's visuals

Chosen: the blade actor reuses the brawler's visuals. `VIS_HERO` maps `blade_hit1..3` to hit1..3, `blade_dash` to dash, `guard` to the
idle's first frame and `guard_flinch` to hurt. No asset is touched, no compile switch; Unit 5 gives her her own atlas and tables. The
second player's hero sheet is still chosen by player (`hero_p2`), not by hero.

### The bot

`bot_choose` guards a blade: when a grunt or heavy within reach is in its swing and the hit ticks have not passed, the blade holds Grab
(with a direction toward it, which turns her in Guard) and lets go when the threat has gone; otherwise the sword combo (hit1 to hit3 on
the recovery window), the knockback special on a crowd or a heavy and no grab attempt. `nr_bot` with `-DNR_BLADE_MASK=3` (two blades) clears
all four waves with 17 guards, 12 blocked hits and 4 landed; no grab, throw or brawler hit is entered.

### Test build

`nr_blade` (CMake, `NR_DUMMIES` + `NR_BLADE_SCENE`, blade as player 1, brawler as player 2): nine 99 hp dummies that do not grab,
scheduled punches and a hook, walked through by `input-blade.json`. The swing ticks are in `layout_blade` (`main.c`) and
`STRIKE` (`sim-check.mjs`).

### Verification

All on this machine's native binary on WebGPU, `CW_TEST_GPU=desktop`:

- `node games/nr/tests/sim-check.mjs --out out/blade-sim/sim`: 39 scenarios passed (the earlier ones, the Unit 3 no-title proof and hero control, the Unit 4 blade scenarios).
- `node games/nr/tests/ui-check.mjs --out out/blade-sim/ui`: 20 scenarios passed.
- The cart (build/cart-wgpu, romdev session `nr-blade-sim`): `input-blade.json` on `nr_blade` ends on checksum 1935924409 / simulation checksum 1216389922 at tick 720, the native run's numbers.
- `scroll-check`, `stage-check`, `lit-side-check` on fresh captures, `reach-check`, `depth-check`, `clips-check`, `enemies-check`, `fx-check`,
  `hero-variant-check`, `ordering-check`, `title-contrast-check`: exit 0.
- `gate.mjs` for the five `nr-*-chromium` gates (native against headless Chromium on build/cart): all pass. `gate-strict.mjs`: `nr-waves-chromium` and
  `nr-combat-chromium` pass with their goldens; `nr-2p-full`, `nr-join-mid` and `nr-upgrade` fail on goldens only (below).

### For Unit 7

- Goldens that move (title-flow, the old scripts do not leave the title): `nr-2p-full`, `nr-join-mid`, `nr-upgrade` (and anything built from `input-upgrade*.json`).
  `gate-strict.mjs` reports `nr.checksum`, `nr.sim_checksum`, `nr.wave`, `nr.special_variant`, `nr.actor_hp`, `nr.actor_state` and the pick as not the golden;
  native and the cart still agree with each other.
- New whitelist entries: see Unit 3 (`nr.actor_hero`, `nr.select_active`, `nr.select_cursor`, `nr.hero_lock`, `nr.refused_confirms`). Unit 4 adds no field.
- New event kind `BLOCK` (after `DROPPED`): any events decoder with a fixed list needs it.
- New app `nr_blade` (`input-blade.json`, no-title): a gate entry and a golden if Unit 7 wants one.
