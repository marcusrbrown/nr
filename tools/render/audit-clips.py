# SPDX-License-Identifier: GPL-3.0-or-later
# Copyright (C) 2026 Marcus R. Brown
"""Headless Blender clip audit of the staged character kits (deps/kits, tools/render/fetch-kits.sh).

    Blender --background --factory-startup --python-exit-code 1 --python audit-clips.py -- \
        --kits deps/kits --manifest tools/render/kits.json --targets tools/render/clip-targets.json \
        --out out/audit/clip-audit.json --md docs/evidence/combat-slice/clip-audit.md

For every animation file of every pinned kit (.glb/.gltf with actions) the script imports the file into an empty
scene and records each action: name, frame range, scene fps, the number of animated bones and the keyframe count. For
every file with an armature (the animation libraries and the base characters) it records the bone names. The output is
one JSON document (--out) and, from it and clip-targets.json (the judgement table: which action fills which slot), the
markdown audit with the gap table (--md). A target action that no audited file contains fails the run (exit 12).

Exit codes: 0 ok, 1 uncaught exception, 12 input error.
"""

from __future__ import annotations

import json
import math
import sys
import traceback
from pathlib import Path

import bpy

EXIT_OK = 0
EXIT_SCRIPT_ERROR = 1
EXIT_INPUT = 12
ANIMATION_SUFFIXES = (".glb", ".gltf")
ROOT_MOTION_SUFFIX = "_RM.glb"  # a root-motion copy of a library: same action names, so it is audited but never indexed


class InputError(Exception):
    """An argument or a kit file is missing or wrong. Exits with EXIT_INPUT."""


def parse_args() -> dict[str, Path]:
    argv = sys.argv[sys.argv.index("--") + 1 :] if "--" in sys.argv else []
    opts: dict[str, Path] = {}
    for key, value in zip(argv[0::2], argv[1::2]):
        opts[key.lstrip("-")] = Path(value)
    for key in ("kits", "manifest", "targets", "out", "md"):
        if key not in opts:
            raise InputError("usage: -- --kits <deps/kits> --manifest <kits.json> --targets <clip-targets.json> --out <audit.json> --md <audit.md>")
    return opts


def reset_scene() -> None:
    bpy.ops.wm.read_factory_settings(use_empty=True)
    for action in list(bpy.data.actions):
        bpy.data.actions.remove(action)


def import_gltf(path: Path) -> None:
    result = bpy.ops.import_scene.gltf(filepath=str(path))
    if "FINISHED" not in result:
        raise InputError(f"glTF import of {path} returned {result}")


def action_record(action: bpy.types.Action, fps: float) -> dict:
    start, end = action.frame_range
    bones: set[str] = set()
    keys = 0
    for fc in action.fcurves:
        keys += len(fc.keyframe_points)
        if fc.data_path.startswith('pose.bones["'):
            bones.add(fc.data_path.split('"')[1])
    return {
        "name": action.name,
        "start": round(start, 3),
        "end": round(end, 3),
        "frames": int(round(end - start)) + 1,
        "fps": fps,
        "seconds": round((end - start) / fps, 4),
        "animatedBones": len(bones),
        "keyframes": keys,
        "loops": bool(getattr(action, "use_cyclic", False)),
    }


SWORD_PREFIX = "Sword_"
FINGERS = ("index", "middle", "ring", "pinky")
SWORD_SAMPLES = 9


def finger_curl(pose_bones, side: str) -> float:
    """Mean over the four fingers of the bend at the second and third joint, in degrees (0 is a straight finger)."""
    total = 0.0
    for finger in FINGERS:
        p = [pose_bones[f"{finger}_0{i}_{side}"] for i in (1, 2, 3)]
        a = (p[1].head - p[0].head).normalized()
        b = (p[2].head - p[1].head).normalized()
        c = (p[2].tail - p[2].head).normalized()
        total += math.degrees(a.angle(b)) + math.degrees(b.angle(c))
    return total / len(FINGERS)


def sword_hand_records(armature, actions) -> list[dict]:
    """For each Sword_* action: both hands' mean finger bend and widest distance from the pelvis, over SWORD_SAMPLES
    frames. A hand that holds a sword keeps its fingers in the closed grip; the free hand is posed open."""
    out = []
    ad = armature.animation_data or armature.animation_data_create()
    for action in actions:
        if not action.name.startswith(SWORD_PREFIX):
            continue
        ad.action = action
        if hasattr(ad, "action_slot") and getattr(action, "slots", None):
            ad.action_slot = action.slots[0]
        start, end = action.frame_range
        rec = {"action": action.name, "samples": SWORD_SAMPLES}
        for side in ("l", "r"):
            curls, reach = [], 0.0
            for i in range(SWORD_SAMPLES):
                bpy.context.scene.frame_set(int(round(start + (end - start) * i / (SWORD_SAMPLES - 1))))
                bpy.context.view_layer.update()
                pb = armature.pose.bones
                curls.append(finger_curl(pb, side))
                reach = max(reach, (pb[f"hand_{side}"].head - pb["pelvis"].head).length)
            rec[f"hand_{side}"] = {"fingerBendDeg": round(sum(curls) / len(curls), 1), "maxReach": round(reach, 3)}
        out.append(rec)
    return out


def audit_file(path: Path, kit_id: str, rel: str) -> dict:
    reset_scene()
    import_gltf(path)
    fps = bpy.context.scene.render.fps / (bpy.context.scene.render.fps_base or 1.0)
    armatures = [o for o in bpy.data.objects if o.type == "ARMATURE"]
    meshes = [o for o in bpy.data.objects if o.type == "MESH"]
    record = {
        "kit": kit_id,
        "path": rel,
        "sceneFps": fps,
        "armatures": [
            {
                "object": a.name,
                "bones": [b.name for b in a.data.bones],
                "boneCount": len(a.data.bones),
                "rootBones": [b.name for b in a.data.bones if b.parent is None],
            }
            for a in armatures
        ],
        "meshes": [{"object": m.name, "vertices": len(m.data.vertices), "materials": [s.material.name for s in m.material_slots if s.material]} for m in meshes],
        "actions": sorted((action_record(a, fps) for a in bpy.data.actions), key=lambda r: r["name"]),
    }
    if armatures and not rel.endswith(ROOT_MOTION_SUFFIX):
        sword = sword_hand_records(armatures[0], sorted(bpy.data.actions, key=lambda a: a.name))
        if sword:
            record["swordHand"] = sword
    return record


# --- markdown ------------------------------------------------------------------------------------------------------


STATUS_LABEL = {"exact": "exact match", "substitute": "usable substitute", "gap": "gap"}


def action_index(files: list[dict]) -> dict[str, tuple[dict, dict]]:
    index: dict[str, tuple[dict, dict]] = {}
    for f in files:
        if f["path"].endswith(ROOT_MOTION_SUFFIX):
            continue
        for a in f["actions"]:
            index.setdefault(a["name"], (f, a))
    return index


def describe(index: dict, names: list[str]) -> str:
    parts = []
    for n in names:
        if n not in index:
            raise InputError(f"clip-targets.json names the action {n!r}, which no audited kit file contains")
        f, a = index[n]
        parts.append(f"`{n}` ({a['frames']} f @ {a['fps']:g} fps, {f['path']})")
    return ", ".join(parts)


def sword_hand_section(files: list[dict]) -> list[str]:
    rows = [(f, r) for f in files for r in f.get("swordHand", [])]
    if not rows:
        return []
    lines = [
        "## Sword hand",
        "",
        "Measured on every `Sword_*` action (9 frames each): the mean bend of the four fingers (0 is a straight finger; the library's default hand is a closed fist, about 154) and the widest distance of the hand from the pelvis, in metres. A hand that holds the sword keeps its fingers in the closed grip; the free hand is posed open.",
        "",
        "| Action | File | hand_l bend | hand_r bend | hand_l reach | hand_r reach |",
        "| --- | --- | ---: | ---: | ---: | ---: |",
    ]
    for f, r in rows:
        lines.append(f"| `{r['action']}` | {f['path']} | {r['hand_l']['fingerBendDeg']:g} | {r['hand_r']['fingerBendDeg']:g} | {r['hand_l']['maxReach']:.3f} | {r['hand_r']['maxReach']:.3f} |")
    closed_r = all(r["hand_r"]["fingerBendDeg"] > r["hand_l"]["fingerBendDeg"] for _, r in rows)
    closed_l = all(r["hand_l"]["fingerBendDeg"] > r["hand_r"]["fingerBendDeg"] for _, r in rows)
    grip = "hand_r" if closed_r else "hand_l" if closed_l else None
    lines.append("")
    if grip:
        free = "hand_l" if grip == "hand_r" else "hand_r"
        farther = sum(1 for _, r in rows if r[grip]["maxReach"] > r[free]["maxReach"])
        lines.append(f"**The sword hand is `{grip}`**: its fingers stay closed in all {len(rows)} sword actions while `{free}` is posed open, and `{grip}` reaches further from the pelvis in {farther} of them. The blade attachment of `tools/render/profiles/blade.json` is skinned to `{grip}`.")
    else:
        lines.append("**No single hand holds the sword in every action**; the attachment hand needs the owner's decision.")
    lines.append("")
    return lines


def page_budget_section(who: str, spec: dict, base: Path) -> list[str]:
    profile = json.loads((base / spec["profile"]).read_text())
    recipe = json.loads((base / spec["recipe"]).read_text())
    cw, ch = recipe["cell"]["width"], recipe["cell"]["height"]
    page = recipe.get("atlas", {}).get("pageSize", 2048)
    cols, rows = page // cw, page // ch
    per_page = cols * rows
    clips = [(n, c) for n, c in profile["clips"].items() if c.get("ready")]
    total = sum(c["proposal"]["frames"] for _, c in clips)
    pages = -(-total // per_page)
    lines = [
        f"## Page budget: {who}",
        "",
        f"The planned set of `{spec['profile']}` ({len(clips)} clips) at the cell of `{spec['recipe']}`: {cw}x{ch} texels, so a {page}x{page} page holds {cols} x {rows} = {per_page} frames.",
        "",
        "| Clip | Frames | ms a frame | Loop |",
        "| --- | ---: | ---: | --- |",
    ]
    for n, c in clips:
        lines.append(f"| {n} | {c['proposal']['frames']} | {c['proposal']['ms']} | {'yes' if c['loop'] else 'no'} |")
    mib = cw * ch * 4 / 1048576
    lines += [
        "",
        f"{total} frames. **{'Fits one page.' if pages == 1 else f'Does not fit one page: {pages} pages ({per_page} + {total - per_page * (pages - 1)} frames).'}** Decoded RGBA is {mib:.3f} MiB a frame, {total * mib:.2f} MiB a sheet (colour, normal, the second player's colour and the glow mask are four sheets of this size: {4 * total * mib:.2f} MiB).",
        "",
    ]
    return lines


def render_markdown(data: dict, manifest: dict, targets: dict, targets_dir: Path) -> str:
    files = data["files"]
    index = action_index(files)
    armature_files = [f for f in files if f["armatures"]]
    lines = [
        "# Clip audit",
        "",
        f"Generated by `tools/render/audit-clips.py` under Blender {data['blender']} from the kits staged by `tools/render/fetch-kits.sh`; the judgement table is `tools/render/clip-targets.json`. Do not edit by hand.",
        "",
        "## Kits audited",
        "",
        "| Kit | File | sha256 | Actions | Armature bones |",
        "| --- | --- | --- | ---: | ---: |",
    ]
    for f in files:
        bones = f["armatures"][0]["boneCount"] if f["armatures"] else 0
        lines.append(f"| {f['kit']} | `{f['path']}` | `{f['sha256'][:12]}` | {len(f['actions'])} | {bones} |")
    pinned = {k["id"]: k for k in manifest["kits"]}
    unaudited = [k["id"] for k in manifest["kits"] if not any(f["kit"] == k["id"] for f in files)]
    for kit in manifest["kits"]:
        held = sum(len(f["actions"]) for f in files if f["kit"] == kit["id"] and not f["path"].endswith(ROOT_MOTION_SUFFIX))
        if kit.get("advertisedActions") and held:
            lines.append("")
            lines.append(f"`{kit['id']}`: the pack page advertises {kit['advertisedActions']} animations; the pinned Standard (free) file holds {held}.")
    lines += ["", "Not audited (no file pinned, nothing downloaded): " + (", ".join(f"`{k}`" for k in unaudited) if unaudited else "none") + ". Every gap below is a gap in the audited files only.", ""]

    names = [set(b for ar in f["armatures"] for b in ar["bones"]) for f in armature_files]
    same = all(n == names[0] for n in names) if names else True
    lines += ["## Rig comparison", ""]
    if names:
        lines.append(f"Armature files compared ({len(armature_files)}): {', '.join('`' + f['path'] + '`' for f in armature_files)}.")
        lines.append("")
        if same:
            lines.append(f"Bone names are identical in every file: {len(names[0])} bones, root `{armature_files[0]['armatures'][0]['rootBones'][0]}`, hierarchy root-to-leaf `pelvis`/`spine_01..03`/`neck_01`/`Head`, `clavicle_*`/`upperarm_*`/`lowerarm_*`/`hand_*` with `index|middle|pinky|ring|thumb_01..03` and `*_04_leaf_*`, `thigh_*`/`calf_*`/`foot_*`/`ball_*`/`ball_leaf_*` (`_l`, `_r` suffixes). **No retarget map is needed between the base-character armature and the animation library rig.** Only `Head` is capitalised.")
        else:
            base = names[0]
            for f, n in zip(armature_files, names):
                lines.append(f"- `{f['path']}` only: {sorted(n - base)}; missing: {sorted(base - n)}")
            lines.append("")
            lines.append("**The rigs differ; the profile needs a retarget map.**")
    lines += ["", "Frame rate: " + ", ".join(sorted({f"{f['sceneFps']:g} fps" for f in files})) + ". glTF carries no cyclic flag; a `_Loop` suffix is the library's loop marker.", ""]

    for who, rows in targets["characters"].items():
        lines += [f"## Gap table: {who}", "", "| Slot | Status | Source | Notes |", "| --- | --- | --- | --- |"]
        for r in rows:
            src = describe(index, r["actions"]) if r["actions"] else "—"
            note = r.get("note", "")
            if r.get("derived"):
                note = (f"Derived: {r['derived']}. " + note).strip()
            if r.get("nearest"):
                note = (f"Nearest pose sources: {describe(index, r['nearest'])}. " + note).strip()
            lines.append(f"| {r['slot']} | {STATUS_LABEL[r['status']]} | {src} | {note} |")
        counts = {k: sum(1 for r in rows if r["status"] == k) for k in STATUS_LABEL}
        lines += ["", f"{counts['exact']} exact, {counts['substitute']} usable substitute, {counts['gap']} gap of {len(rows)}.", ""]

    lines += sword_hand_section(files)
    for who, spec in targets.get("pageBudget", {}).items():
        lines += page_budget_section(who, spec, targets_dir)

    for f in files:
        if not f["actions"]:
            continue
        if f["path"].endswith(ROOT_MOTION_SUFFIX):
            twin = next((g for g in files if g["kit"] == f["kit"] and g["path"] == f["path"][: -len(ROOT_MOTION_SUFFIX)] + ".glb"), None)
            same = twin is not None and [a["name"] for a in twin["actions"]] == [a["name"] for a in f["actions"]]
            lines += [f"## Actions in `{f['kit']}/{f['path']}`", "", ("The same action names, in the same order, as `" + twin["path"] + "` (the root-motion variant of that file); not indexed and not listed again." if same else "A root-motion file whose actions differ from its twin: listed in the kit table only."), ""]
            continue
        lines += [f"## Actions in `{f['kit']}/{f['path']}`", "", "| Action | Frames | Seconds | Range |", "| --- | ---: | ---: | --- |"]
        for a in f["actions"]:
            lines.append(f"| `{a['name']}` | {a['frames']} | {a['seconds']:.2f} | {a['start']:g}–{a['end']:g} |")
        lines.append("")
    return "\n".join(lines).rstrip() + "\n"


def main() -> int:
    try:
        opts = parse_args()
        kits_dir, manifest_path, out_path = opts["kits"], opts["manifest"], opts["out"]
        manifest = json.loads(manifest_path.read_text())
        targets = json.loads(opts["targets"].read_text())
    except (InputError, OSError, ValueError) as e:
        print(f"AUDIT input error: {e}", flush=True)
        return EXIT_INPUT

    files = []
    try:
        for kit in manifest["kits"]:
            for f in kit["files"]:
                if not f["path"].lower().endswith(ANIMATION_SUFFIXES):
                    continue
                path = kits_dir / kit["id"] / f["path"]
                if not path.exists():
                    raise InputError(f"{path} is not staged: run tools/render/fetch-kits.sh")
                print(f"AUDIT {kit['id']}/{f['path']}", flush=True)
                files.append({**audit_file(path, kit["id"], f["path"]), "sha256": f["sha256"]})
    except InputError as e:
        print(f"AUDIT input error: {e}", flush=True)
        return EXIT_INPUT

    data = {"schemaVersion": 1, "blender": bpy.app.version_string.split()[0], "files": files}
    try:
        markdown = render_markdown(data, manifest, targets, opts["targets"].parent)
    except InputError as e:
        print(f"AUDIT input error: {e}", flush=True)
        return EXIT_INPUT
    out_path.parent.mkdir(parents=True, exist_ok=True)
    out_path.write_text(json.dumps(data, indent=2, sort_keys=True) + "\n")
    opts["md"].parent.mkdir(parents=True, exist_ok=True)
    opts["md"].write_text(markdown)
    print(f"AUDIT wrote {out_path} and {opts['md']} ({len(files)} files)", flush=True)
    return EXIT_OK


if __name__ == "__main__":
    try:
        code = main()
    except SystemExit:
        raise
    except BaseException:
        traceback.print_exc()
        code = EXIT_SCRIPT_ERROR
    sys.stdout.flush()
    sys.exit(code)
