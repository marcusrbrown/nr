# Blade fighter

The [two-player replay](../../../games/nr/tests/input-2p-full.json) pairs P1 Brawler with P2 Blade.
Both survive wave four. The run clears at tick 1816 with six lives and checksum `3406495392`.
Native and romdev agree on simulation state at ticks 1816 and 2000 on GL and WebGPU.

[Render and clips](render.md) · [Simulation](sim.md) · [Frame bounds](widest-frame.json) · [Brawler baselines](notitle-baseline.json)

## Look set

| Pose | Tick | P1 | P2 |
| --- | ---: | --- | --- |
| Idle under the amber light | 80 | [Magenta](look/blade-p1-idle-light.png) | [Cyan](look/blade-p2-idle-light.png) |
| Guard | 100 | [Magenta](look/blade-p1-guard.png) | [Cyan](look/blade-p2-guard.png) |
| Second hit beside a falling grunt | 168 | [Magenta](look/blade-p1-combo.png) | [Cyan](look/blade-p2-combo.png) |

The [capture report](look/set.json) compares the native WebGPU frames with Chromium. All six match pixel for pixel.
The same romdev frames match native. No shader states are missing. Seven negative controls reject the wrong light, pose or player.

For a visual pass:

- [ ] Compare the two idle silhouettes and check the hand against the blade.
- [ ] Hold Grab to guard. Turn in place and block a frontal hit.
- [ ] Chain three attacks at the edge of reach. Compare each damage reaction with the visible swing.
- [ ] Join during a fight. Disconnect P2 and reconnect on the same port. Check that P2 keeps the locked hero.

The game tracks player ports, not physical controllers. Port 3 cannot take P2's hero, but any device assigned to port 2 resumes it.

The coloured arc shows the reach of each strike during its active ticks. At tick 209 in `input-blade.json`, the second strike reduces actor 5's HP from 98 to 97.
`slash-check.mjs` samples the arc near the front of the hit box and checks both facings. It also checks that the arc disappears after the strike.

## Reproduce

From the repository root on macOS, build all three targets. Use the pinned SDK and a running romdev observer.

```sh
export CW_PROJECT_ROOT="$PWD" CW_TEST_GPU=desktop CW_CHROMIUM_ARGS=--use-angle=metal
TARGETS='native cart cart-wgpu' scripts/build.sh
node games/nr/tests/ui-check.mjs --out out/blade/ui
node games/nr/tests/glow-check.mjs
node games/nr/tests/slash-check.mjs
node games/nr/tests/sim-check.mjs
node games/nr/tests/programs-controls.mjs --out out/blade/programs
node games/nr/tests/romdev-unit8.mjs --out out/blade/dual
CW_TEST_GPU=software CW_WGPU_ADAPTER=apple node deps/cartwheel-engine/tests/gate.mjs \
  nr-2p-full-romdev nr-2p-full-chromium nr-waves-romdev nr-waves-chromium \
  nr-combat-romdev nr-combat-chromium nr-join-mid-romdev nr-join-mid-chromium \
  nr-upgrade-romdev nr-upgrade-chromium nr-strict nr-wgpu nr-controls
```

`out/blade/dual/events.ndjson` records the replay stops. `out/blade/dual/session-summary.json` compares state with native.
`out/gate/` holds the GL inputs to the strict comparison.
`out/gate/wgpu/results.json` records the WebGPU comparisons. `out/unit8/controls/controls.json` records the 56 control outcomes.

For the idle reference, repack a copy with only the amber neon active. The other captures use the normal game assets.

```sh
mkdir -p out/blade
one=$(mktemp -d "$PWD/out/blade/amber.XXXXXX")
cp -R games/nr/assets "$one/source"
cp build/native/games/nr/nr build/native/games/nr/*.dylib "$one/"
jq '.lights[0,1].intensity = 0' games/nr/assets/arena/lights.json > "$one/source/arena/lights.json"
deps/cartwheel-sdk/macos-arm64/bin/cwpack --manifest "$one/source/roots.txt" --out "$one/pack" \
  --name nr --engine-root "$PWD/deps/cartwheel-sdk/macos-arm64" -q --pak "$one/nr.cwpak"
cp build/cart-wgpu/carts/nr.wasc "$one/nr.wasc"
(cd "$one/pack" && zip -q ../nr.wasc assets/arena/lights.json assets/res.index)
node games/nr/tests/look-set.mjs --only blade --work out/blade/frames --control
node games/nr/tests/look-set.mjs --only blade --work out/blade/frames --one-light "$one" --out out/blade/look
```

## Memory

The decoded sheets use 159,565,824 bytes, including padding and both player colours. The cart starts at 128 MiB and can grow to 1024 MiB.
The table shows linear memory at tick 2000 in headless Chromium. A 4 KiB page counts as filled if any byte is nonzero.
This measures a lower bound on memory touched, not peak usage.

| Backend | Filled pages | Filled MiB | Allocated MiB |
| --- | ---: | ---: | ---: |
| GL | 34,562 | 135.01 | 185.88 |
| WebGPU | 34,668 | 135.42 | 186.63 |

```sh
node games/nr/tests/hero-variant-check.mjs --out out/blade/atlas
for gpu in gl webgpu; do
  node games/nr/tests/perf-carts.mjs --host chromium --gpu "$gpu" --cart build/cart-wgpu/carts/nr.wasc \
    --runs 1 --frames 2000 --input games/nr/tests/input-2p-full.json --out out/blade/memory
done
```
