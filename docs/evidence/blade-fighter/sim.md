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
| `input-pick.json` (new) | `nr` | title-flow |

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
