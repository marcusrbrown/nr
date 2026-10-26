# nr asset provenance

## atlases/hero.png, hero-n.png, hero.json

Rendered by `tools/render/render-all.sh hero` from `tools/render/recipes/hero.json` and `tools/render/profiles/hero.json`
under Blender 4.5.15 (build `5afeabba6097`, `scripts/deps.lock`), installed with `INSTALL=games/nr/assets/atlases`.
The manifest `hero.json` records the recipe, profile and per-frame payload hashes.

| Input | sha256 |
| --- | --- |
| `tools/render/recipes/hero.json` | `eef2ab8a6c28acb6d410208887fa24ae4269937bc49609b6557ff41bb3c15c10` |
| `tools/render/profiles/hero.json` | `4f1e9cb5f79d6d3ffa2e355696bb73116abc50ca01e6d30de4ee128a0193c476` |
| `atlases/hero.png` | `cdabeb058e51a7cd272a5a0e353a9ff52a6d88838e6fa57cb058c18d08c070a0` |
| `atlases/hero-n.png` | `00534efd682bfe77f8cd4e4b8db29300f1a423690e3a5dd610b3683ec83e144f` |
| `atlases/hero.json` | `0aa259258ac1c1a4b7a215878e79d7f8f926878ec5d30a6c5c818939305fa3c5` |

The atlas holds 14 clips and 96 frames on one 1920x1280 page per sheet: idle, walk, run, hit1, hit2, hit3, jump, throw,
hurt, knockdown, getup, dash, special_knockback and special_dash. Rendered twice from this recipe and profile, the
manifest and both sheets are byte-identical (`docs/evidence/combat-slice/unit3/reproducibility.json`).

Changing the profile changes its hash; `tools/render/pin-profile.mjs` re-pins the recipe, and the atlas is re-rendered.
The accents (`hair`, `trim`, `glove`) are the HUD's magenta (`PINK` of `ui.c`, `#ff2bd6`): this atlas is player 1's.

## atlases/hero-p2.png, hero-p2.json

Player 2's colour sheet: rendered by `tools/render/render-all.sh hero-p2` from `tools/render/recipes/hero-p2.json`, which pins the
same `tools/render/profiles/hero.json` as the hero's recipe and overrides its `hair`, `trim` and `glove` palette entries with the HUD's
cyan (`CYAN` of `ui.c`, `#1fe8ff`) (`model.paletteOverride`), installed with `INSTALL=games/nr/assets/atlases INSTALL_SKIP=hero-p2-n.png`.
Everything but those texels is the hero atlas: the frames, clips, pivots, alpha and the normal sheet are the same, so the game loads this
colour sheet over `hero-n.png` and the normal sheet of this render is not kept. `games/nr/tests/hero-variant-check.mjs` checks all of it.

| Input | sha256 |
| --- | --- |
| `tools/render/recipes/hero-p2.json` | `b6feffebbcff9c088172eb235b167d7554fa61e1b7509fd0c06326404507f8e5` |
| `atlases/hero-p2.png` | `83f217e742f77f185f6e64086e799c60af2406157b7a0d73349b1ee82afeda61` |
| `atlases/hero-p2.json` | `6d36e4358f92bec3496a47bfc066ae648112e63d5b5e4aa49d368e03da5b9a78` |

## atlases/grunt.png, grunt-n.png, grunt.json

Rendered by `tools/render/render-all.sh grunt` from `tools/render/recipes/grunt.json` and `tools/render/profiles/grunt.json` under
Blender 4.5.15 (build `5afeabba6097`, `scripts/deps.lock`), installed with `INSTALL=games/nr/assets/atlases`. The manifest
`grunt.json` records the recipe, profile and per-frame payload hashes.

| Input | sha256 |
| --- | --- |
| `tools/render/recipes/grunt.json` | `692f3760d32545ffc0121e7c00e852a6cc093c19b79928da680438522d2abdd5` |
| `tools/render/profiles/grunt.json` | `62c13d1c9f19c914300230c576d12adcabdd2b753d5bd14108dc2a3555016e74` |
| `atlases/grunt.png` | `83de76247aa2f4de928b569a227c8caac00c550c3eef966f48c6595dbfe52a4d` |
| `atlases/grunt-n.png` | `0adce3ab25877b876f87221b2e8e4f4fd50abf76d510b051591a9a5b760cc82a` |
| `atlases/grunt.json` | `b260ec6fb469533ae3a3eb8d11b018586641f836383b1a42ae1d9754c175bdca` |

Clips (27 frames, one 1920x480 page per sheet, 160x160 cells like the hero's): idle (`Idle_Loop`), walk (`Walk_Loop`), attack
(`Punch_Jab`), hurt (`Hit_Chest`), knockdown (`Hit_Knockback`) and getup (`LayToIdle`). The body is the kit's Superhero
mesh made leaner by the profile (`widthScale` 0.86), with `Hair_Long` and the profile's hoodie, jeans and lime accent; the
pinned base-character files hold no Regular body, so the grunt is on the same body as the hero.

## atlases/heavy.png, heavy-n.png, heavy.json

Rendered by `tools/render/render-all.sh heavy` from `tools/render/recipes/heavy.json` and `tools/render/profiles/heavy.json` under
Blender 4.5.15 (build `5afeabba6097`, `scripts/deps.lock`), installed with `INSTALL=games/nr/assets/atlases`. The manifest
`heavy.json` records the recipe, profile and per-frame payload hashes.

| Input | sha256 |
| --- | --- |
| `tools/render/recipes/heavy.json` | `ba3a1029e5f208c3aa3c6270c4fe68e3f001e176d0da3530b29638fbbe1da285` |
| `tools/render/profiles/heavy.json` | `91b2ee0c040d0260e78fb3007034cacccea35a88ca5686bf8cd4daa62bce7567` |
| `atlases/heavy.png` | `d5ef71aa1684da053c2a8b731aa06752fa0469b1e3ebaed027930383cbabc103` |
| `atlases/heavy-n.png` | `76890c40d3e8cf2f1922457b88790885671fe172c2098a84202ada5505f8d405` |
| `atlases/heavy.json` | `59640cb614df5aaad60ffbe15cdb8522c9287a049d35f505b79c2da4c66dc7bb` |

Clips (27 frames, one 2016x672 page per sheet, 224x224 cells at the hero's 64 pixels per unit): idle (`Idle_FoldArms_Loop`),
walk (`Walk_Loop`), attack (`Melee_Hook` then `Melee_Hook_Rec`), hurt (`Hit_Chest`) and stagger (`Hit_Head`). The body is
the kit's Superhero mesh widened by the profile (`widthScale` 1.55, `depthScale` 1.3), with a helmet, chest plate,
pauldrons, bracers, knee plates and back pack in a steel palette (plates, helmet and boots set well above the street's value
under the darkest neon, the armour lighter than the suit so its boundaries show) with a red-orange accent, and no hair mesh. The cell is wider
than the hero's because the hook reaches 190 texels from its left edge.

Actions used by the enemies, by file: `UAL1_Standard.glb` for `Idle_Loop`, `Walk_Loop`, `Punch_Jab`, `Hit_Chest` and
`Hit_Head`; `UAL2_Standard.glb` for `Idle_FoldArms_Loop`, `Hit_Knockback`, `LayToIdle`, `Melee_Hook` and `Melee_Hook_Rec`.
Hair for the grunt: `Hair_Long.gltf`, `.bin` (`27e2c63e8f98...`, full digests in `kits.json`). Colours, proportions and
attachments are the profiles', drafted by the implementing agent and open to the owner's tuning.

## atlases/blade.png, blade-n.png, blade-glow.png, blade.json (+ blade.1.png, blade.1-n.png, blade.1-glow.png when the set spans two pages)

The blade fighter's atlas: rendered by `tools/render/render-all.sh blade` from `tools/render/recipes/blade.json` and
`tools/render/profiles/blade.json` under Blender 4.5.15 (build `5afeabba6097`, `scripts/deps.lock`), installed with
`INSTALL=games/nr/assets/atlases INSTALL_SKIP=blade-p2-n.png`. The manifest `blade.json` records the recipe, profile and per-frame
payload hashes. This is player 1's colour sheet (accents `#ff2bd6`), her normal sheet, and the glow mask (`render.glow`): white on the blade,
black on every other opaque texel, alpha the colour sheet's, rects identical to the colour sheet's. The mask is accent-neutral, so the second
player has none of its own.

| Input | sha256 |
| --- | --- |
| `tools/render/recipes/blade.json` | `33b9a4391591a333ce81f537e216cc3dad8f44e5fef75e0ea113ebcab625c980` |
| `tools/render/profiles/blade.json` | `79b84b564143ebb75ab2fe2e3ab6e6afd87e270e6bbbc0d8ea05ac9cad4f9624` |
| `atlases/blade-glow.png` | `7db09b389bd54921240f3bb4c19ee5ab67fc12b26a4eb772f3c8e571f4ef13d1` |
| `atlases/blade-n.png` | `d2b5fd05ffa88da9d1cb88e4df655c1708ae15293e0f3edc26ec8bc8de8d6e99` |
| `atlases/blade.json` | `7e06027fa29307a89420fb868289eb480283d700af5c27beffbe20b20ddbb1fc` |
| `atlases/blade.png` | `c4e61474bb0a6222a38ead263036a57dc8ce7f8f93b1b38ed6fd08628d87650f` |

Clips: idle (Sword_Idle) and walk (Walk_Loop), 16 frames. 272x216 cells, 1904x648 pages. The body is the Universal
Base Characters `Superhero_Female_FullBody` with `Hair_Buns` and `Eyebrows_Female` (the head-bone variant, the one the male hair uses);
the neon retexture, the hip skirt, bracer, pauldron and knee guards are the profile's, drafted by the implementing agent and open to the
owner's tuning. The sword is generated, not from a kit: a hilt, pommel, guard, blade and tip, five primitives skinned to `hand_r`, the hand
that holds it in the kit's `Sword_*` actions (`docs/evidence/combat-slice/clip-audit.md`, "Sword hand"), so it is in her hand in every clip.

## atlases/blade-p2.png, blade-p2.json (+ blade-p2.1.png)

Player 2's colour sheet: `tools/render/render-all.sh blade-p2` from `tools/render/recipes/blade-p2.json`, which pins the same profile and
overrides `hair`, `trim` and `glove` with the HUD's cyan (`#1fe8ff`) and the blade with `#c4f6ff` (`model.paletteOverride`), installed with
`INSTALL_SKIP=blade-p2-n.png`. The frames, clips, pivots, alpha and the normal sheet are the blade atlas's (`tools/render/tests/blade-profile.mjs`
compares every texel); the game loads this colour sheet over `blade-n.png`.

| Input | sha256 |
| --- | --- |
| `tools/render/recipes/blade-p2.json` | `4f46633681fd55d6677dbdce2fec31a2da61a062eeb6166a10be9627b5a2bc99` |
| `atlases/blade-p2.json` | `c49e30d5e4634269900ae383b0c3b68125da8a35e975b791f011c831dd2ec672` |
| `atlases/blade-p2.png` | `8a600e44dda42338998a8118cece0e9e7d7fb0720336e3b1e381f07b5ef58fad` |

## Kits

Models and animation by Quaternius, CC0 1.0 Universal (public domain dedication,
https://creativecommons.org/publicdomain/zero/1.0/). The kits are not redistributed in this repository: `deps/kits/`
is gitignored and filled by `tools/render/fetch-kits.sh`, which refuses a licence outside the allowlist (CC0-1.0 only)
and any file whose sha256 differs from `tools/render/kits.json`. The rendered sprites are derived works of CC0 material.

| Kit | Source | Files used | sha256 |
| --- | --- | --- | --- |
| Universal Base Characters [Standard] | https://quaternius.com/packs/universalbasecharacters.html (download: https://quaternius.itch.io/universal-base-characters) | `Superhero_Male_FullBody.gltf`, `.bin` | `e7fcea214ecf...` (gltf), `459003f97458...` (bin); full digests in `kits.json` |
| | | `Hair_SimpleParted.gltf`, `.bin` | `fe0f354d7f95...`, `ecd7c81959f3...` |
| | | `Superhero_Female_FullBody.gltf`, `.bin` (the blade fighter's body) | `adedf28000a0...`, `3a8220a485b3...` |
| | | `Hair_Buns.gltf`, `.bin` | `cbdd6f509ec8...`, `811606cc84f0...` |
| | | `Eyebrows_Female.gltf`, `.bin` | `ec294eb3dbe1...`, `7a450832ca27...` |
| | | licence `License_Standard.txt` | `0f4beaf0fe360a7732e58bbe3dbf60a2422367fbea60cb9ea4add968f383268e` |
| Universal Animation Library [Standard] | https://quaternius.com/packs/universalanimationlibrary.html (download: https://quaternius.itch.io/universal-animation-library) | `UAL1_Standard.glb` | `69591853d817...`; full digest in `kits.json` |
| | | licence `License.txt` | `6d01f55c6e4c49a2c9963e147e561945ae2c83958c8ca667d90a6bffdbfac061` |

| Universal Animation Library 2 [Standard] | https://quaternius.com/packs/universalanimationlibrary2.html (download: https://quaternius.itch.io/universal-animation-library-2) | `UAL2_Standard.glb` (the profile's second animation file; the clip map draws on it for the hook, throw, knockdown, get-up and slide) | `8cee20ab1bc5...`; full digest in `kits.json` |
| | | licence `License.txt` | `6d01f55c6e4c49a2c9963e147e561945ae2c83958c8ca667d90a6bffdbfac061` |

Actions used, by file: `UAL1_Standard.glb` for idle, walk, run, hit1, hit2, jump, hurt and dash (`Idle_Loop`,
`Walk_Loop`, `Jog_Fwd_Loop`, `Punch_Jab`, `Punch_Cross`, `Jump_Start`/`Jump_Loop`/`Jump_Land`, `Hit_Chest`,
`Sprint_Loop`); `UAL2_Standard.glb` for hit3
(`Melee_Hook`, `Melee_Hook_Rec`), special_knockback (`NinjaJump_Land`, frames 2 to 24), throw (`OverhandThrow`), knockdown (`Hit_Knockback`), getup (`LayToIdle`) and
special_dash (`Slide_Start`/`Loop`/`Exit`). `UAL2_Standard_RM.glb` (root motion) and `Mannequin_F.*` are pinned and
audited, not used.

## Hand-keyed and derived clips

Hand-keyed: none yet. `jumpkick` and `grab` are placeholder entries in `tools/render/profiles/hero.json` (not ready, no
segments, a `handKey` note naming the pose sources) and gap slots in the clip table in `games/nr/anim.c`; the renderer
refuses them and the atlas has no frames for them. The owner hand-keys them in Blender and pins the actions as `.blend`
files.

Derived from library actions (the owner's accepted picks, `docs/evidence/combat-slice/clip-audit.md`): special_knockback
is the landing crouch of `NinjaJump_Land` (the hand to the ground, read as an area attack from the side; the earlier
Spell_Simple actions pointed one arm forward); special_dash is the three Slide actions in sequence; hit3 is
`Melee_Hook` followed by `Melee_Hook_Rec`; jump is take-off, air loop and landing in sequence. hit1, hit2 and dash are
single library actions standing in for a role the kits do not name.

Colours, hair choice, proportions, the height-band painting and the attachments (belt, buckle, pauldrons, baggy
trouser legs, knee pads, pocket, back pack and band) are the profile's, drafted by the implementing agent and tuned
from the owner's Unit 2 review notes; they remain open to tuning. The pose anchor is the pelvis (`pose.anchor`), so a
figure lying down stays inside its cell on both sides of the plane origin.
