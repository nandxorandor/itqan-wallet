#!/usr/bin/env python3
"""
build_network.py
Reads the clean, public source-of-truth model from data/general.json
(plus any optional public overlays in data/projects/*.json), validates strict
MBSE invariants, computes clean aggregated system links, and writes network.json.

Strict checks (fails with exit code 1 on any violation):
1. Readable slug IDs only (no custom_<timestamp> IDs)
2. Zero duplicate system or part IDs
3. Zero unknown IDs in deps, helps, feedback, or start_paths
4. Zero cycles across deps + helps
5. Zero links pointing to a later layer (dep.layer <= part.layer)
6. Zero private/closed-source leaks in public general.json
"""

import glob
import json
import os
import re
import sys

ROOT = os.path.dirname(os.path.abspath(__file__))
GENERAL_FILE = os.path.join(ROOT, "data", "general.json")
PROJECTS_DIR = os.path.join(ROOT, "data", "projects")
OUT_FILE = os.path.join(ROOT, "network.json")

SLUG_RE = re.compile(r"^[a-z][a-z0-9_]{1,40}$")


def validate_model(net):
    errors = []
    sys_ids = set()
    part_layer = {}
    part_obj = {}

    for s in net.get("systems", []):
        sid = s.get("id", "")
        if not SLUG_RE.match(sid) or sid.startswith("custom_"):
            errors.append(f"Invalid system slug id: '{sid}'")
        if sid in sys_ids:
            errors.append(f"Duplicate system id: '{sid}'")
        sys_ids.add(sid)
        layer = s.get("layer")
        if layer not in (0, 1, 2, 3):
            errors.append(f"Invalid layer {layer} on system '{sid}'")

        for p in s.get("subs", []):
            pid = p.get("id", "")
            if not SLUG_RE.match(pid) or pid.startswith("custom_"):
                errors.append(f"Invalid part slug id: '{pid}'")
            if pid in part_layer:
                errors.append(f"Duplicate part id: '{pid}'")
            if p.get("availability") == "private":
                errors.append(f"Private item leaked into public general model: '{pid}'")
            if p.get("status") not in ("ready", "wip", "gap"):
                errors.append(f"Invalid status '{p.get('status')}' on part '{pid}'")
            step = p.get("build_step")
            if step is not None and not (1 <= int(step) <= 9):
                errors.append(f"Invalid build_step '{step}' on part '{pid}'")
            part_layer[pid] = layer
            part_obj[pid] = p

    # Check deps & helps existence and layer monotonicity
    for pid, p in part_obj.items():
        my_l = part_layer[pid]
        for d in p.get("deps", []):
            if d not in part_layer:
                errors.append(f"Unknown required dep '{d}' in '{pid}'")
            elif part_layer[d] > my_l:
                errors.append(f"Later-layer dep: '{pid}' (L{my_l}) -> '{d}' (L{part_layer[d]})")
        for h in p.get("helps", []):
            if h not in part_layer:
                errors.append(f"Unknown optional helps '{h}' in '{pid}'")
            elif part_layer[h] > my_l:
                errors.append(f"Later-layer helps: '{pid}' (L{my_l}) -> '{h}' (L{part_layer[h]})")

    # Check feedback references
    for fb in net.get("feedback", []):
        if fb.get("from") not in part_layer:
            errors.append(f"Unknown feedback.from '{fb.get('from')}'")
        if fb.get("to") not in part_layer:
            errors.append(f"Unknown feedback.to '{fb.get('to')}'")

    # Check start_paths references
    for sp in net.get("start_paths", []):
        for nid in sp.get("nodes", []):
            if nid not in part_layer:
                errors.append(f"Unknown start_path node '{nid}' in '{sp.get('title')}'")

    # Cycle detection (3-color DFS across deps + helps; never follows feedback)
    color = {pid: 0 for pid in part_obj}

    def dfs(u, path):
        color[u] = 1
        for v in part_obj[u].get("deps", []) + part_obj[u].get("helps", []):
            if v not in color:
                continue
            if color[v] == 1:
                errors.append(f"Cycle detected: {' -> '.join(path + [v])}")
                return
            if color[v] == 0:
                dfs(v, path + [v])
        color[u] = 2

    for pid in part_obj:
        if color[pid] == 0:
            dfs(pid, [pid])

    if errors:
        print("VALIDATION FAILED:")
        for e in errors:
            print("  ERROR:", e)
        sys.exit(1)

    req_cnt = sum(len(p.get("deps", [])) for p in part_obj.values())
    help_cnt = sum(len(p.get("helps", [])) for p in part_obj.values())
    print(
        f"VALIDATION PASSED! {len(sys_ids)} systems, {len(part_obj)} parts, "
        f"{req_cnt} required links, {help_cnt} optional links, {len(net.get('feedback', []))} feedback loops."
    )


def build():
    with open(GENERAL_FILE, encoding="utf-8") as f:
        net = json.load(f)

    # Optional future public project overlays in data/projects/*.json
    if os.path.isdir(PROJECTS_DIR):
        for pfile in sorted(glob.glob(os.path.join(PROJECTS_DIR, "*.json"))):
            with open(pfile, encoding="utf-8") as pf:
                proj = json.load(pf)
            if proj.get("public"):
                net.setdefault("public_projects", []).append(proj)

    validate_model(net)

    with open(OUT_FILE, "w", encoding="utf-8") as f:
        json.dump(net, f, ensure_ascii=False, indent=2)
    print("Built public validated network.json successfully:", OUT_FILE)


if __name__ == "__main__":
    build()
