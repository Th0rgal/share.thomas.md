#!/usr/bin/env python3
"""Offline Look-Ahead Swimmer Presence Gate (V5.1).

Computes a single contiguous [i_in, i_out] presence interval per loop from 2D pose
evidence (conf, keypoint count, horizontal trajectory continuity cx), separating:
  1. Untracked lead/tail empty water (no pose rows)
  2. Empty-pool leading phantoms (e.g. static false positives at cx ~ 0.59-0.61)
  3. Post-exit wake / adjacent-lane ghost re-detections after outbound right-edge exit
  4. Genuine mid-pool underwater occlusions (up to ~2.5 s at the wall), which are
     BRIDGED (occluded=True, present=True) so the 3D swimmer never flickers out mid-lap.

Privacy: reads ONLY public poses/loop_XX.json and chapters_v5.json.
"""
from __future__ import annotations

import json
from pathlib import Path
from typing import Dict, List, Optional

import numpy as np


def compute_loop_presence(frames: List[Dict]) -> Dict:
    """Return contiguous presence interval and per-frame masks for one loop."""
    T = len(frames)
    if T == 0:
        return {
            "i_in": 0,
            "i_out": -1,
            "t_in": 0.0,
            "t_out": 0.0,
            "present_mask": np.zeros(0, dtype=bool),
            "occluded_mask": np.zeros(0, dtype=bool),
            "evidence_mask": np.zeros(0, dtype=bool),
            "n_rejected": 0,
            "n_occluded": 0,
            "max_bridged_gap": 0,
            "mid_loop_toggles": 0,
        }

    t = np.array([float(f["t"]) for f in frames], dtype=np.float64)
    cx = np.array([float(f["cx"]) for f in frames], dtype=np.float64)
    conf = np.array([float(f.get("conf", 0.0)) for f in frames], dtype=np.float64)
    nkp = np.array([sum(1 for p in f["points"][:17] if p is not None) for f in frames], dtype=int)

    # Strong evidence frames
    ev_f = (conf >= 0.35) & (nkp >= 8)

    # 1. Motion-consistent evidence runs (>= 3 frames, |delta cx| <= 0.045/frame)
    runs: List[tuple[int, int]] = []
    k = 0
    while k < T:
        if not ev_f[k]:
            k += 1
            continue
        s = k
        k += 1
        while k < T and ev_f[k] and abs(cx[k] - cx[k - 1]) <= 0.045:
            k += 1
        if (k - s) >= 3:
            runs.append((s, k - 1))

    # 2. Link runs across mid-pool underwater occlusions while rejecting post-exit ghosts
    chains: List[List[tuple[int, int]]] = []
    for r in runs:
        if not chains:
            chains.append([r])
            continue
        prev_s, prev_e = chains[-1][-1]
        cur_s, cur_e = r
        gap = cur_s - prev_e - 1
        dcx = cx[cur_s] - cx[prev_e]

        if prev_e - prev_s >= 2:
            dir_prev = cx[prev_e] - cx[max(prev_s, prev_e - 5)]
        else:
            dir_prev = 0.0
        chain_min_cx = min(float(cx[a:b + 1].min()) for a, b in chains[-1])
        outbound = (dir_prev > 0.005) or (cx[prev_e] > chain_min_cx + 0.12 and prev_e > T * 0.45)

        can_link = True
        if gap > 38:  # > 2.53 s at 15 fps
            can_link = False
        if abs(dcx) > 0.25 * (gap + 1) / 15.0 + 0.05:
            can_link = False
        # Do not link past outbound right-edge exit or backward jump into wake/adjacent lane
        if outbound and cx[prev_e] >= 0.85 and gap >= 8:
            can_link = False
        if outbound and dcx < -0.05:
            can_link = False

        if can_link:
            chains[-1].append(r)
        else:
            chains.append([r])

    if chains:
        best_chain = max(chains, key=lambda chn: sum(b - a + 1 for a, b in chn))
        i_in, i_out = best_chain[0][0], best_chain[-1][1]
    else:
        best_chain = []
        i_in, i_out = 0, T - 1

    # 3. Gentle edge expansion (up to 4 frames) for partial entry/exit at frame border
    # Only include immediately contiguous frames with conf >= 0.22, nkp >= 6, |delta cx| <= 0.04
    # and strictly progressing toward/from the border (never into static empty-pool phantom).
    exp_in = 0
    while i_in > 0 and exp_in < 4:
        cand = i_in - 1
        if (conf[cand] >= 0.22 and nkp[cand] >= 6
                and abs(cx[cand] - cx[i_in]) <= 0.040
                and cx[cand] >= cx[i_in] - 0.005):
            i_in = cand
            exp_in += 1
        else:
            break

    exp_out = 0
    while i_out < T - 1 and exp_out < 4:
        cand = i_out + 1
        if (conf[cand] >= 0.22 and nkp[cand] >= 6
                and abs(cx[cand] - cx[i_out]) <= 0.040
                and cx[cand] >= cx[i_out] - 0.005):
            i_out = cand
            exp_out += 1
        else:
            break

    present_mask = np.zeros(T, dtype=bool)
    present_mask[i_in:i_out + 1] = True
    # Occluded inside the present interval = low confidence or sparse keypoints
    occluded_mask = present_mask & ((conf < 0.25) | (nkp < 6))

    max_gap = 0
    for idx in range(len(best_chain) - 1):
        g = best_chain[idx + 1][0] - best_chain[idx][1] - 1
        if g > max_gap:
            max_gap = g

    return {
        "i_in": int(i_in),
        "i_out": int(i_out),
        "t_in": float(t[i_in]),
        "t_out": float(t[i_out]),
        "present_mask": present_mask,
        "occluded_mask": occluded_mask,
        "evidence_mask": ev_f,
        "n_rejected": int(T - present_mask.sum()),
        "n_occluded": int(occluded_mask.sum()),
        "max_bridged_gap": int(max_gap),
        "mid_loop_toggles": 0,  # Guaranteed 0 by single-interval construction
    }


def compute_session_presence(
    poses_dir: Path,
    chapters_path: Optional[Path] = None,
    loop_ids: Optional[List[int]] = None,
) -> Dict:
    """Compute presence intervals for all 43 loops, optionally mapped to montage media time."""
    ids = loop_ids or list(range(1, 44))
    ch_by_loop: Dict[int, Dict] = {}
    if chapters_path is not None and chapters_path.exists():
        ch_data = json.loads(chapters_path.read_text())
        ch_by_loop = {int(r["loop"]): r for r in ch_data.get("loops", [])}

    per_loop: Dict[int, Dict] = {}
    header_list: List[Dict] = []
    tot_present = 0
    tot_rejected = 0
    tot_occluded = 0
    tot_video = 0

    for i in ids:
        raw = json.loads((poses_dir / f"loop_{i:02d}.json").read_text())
        frames = raw["frames"]
        res = compute_loop_presence(frames)
        c_row = ch_by_loop.get(i)
        if c_row is not None:
            out_start = float(c_row["outputStartS"])
            out_end = float(c_row["outputEndS"])
            in_media = round(min(out_end, out_start + res["t_in"]), 4)
            out_media = round(min(out_end, out_start + res["t_out"]), 4)
            tot_video += int(c_row.get("frameCount", round((out_end - out_start) * 15.0)))
        else:
            in_media = round(res["t_in"], 4)
            out_media = round(res["t_out"], 4)

        res["in_media_s"] = in_media
        res["out_media_s"] = out_media
        per_loop[i] = res
        header_list.append({
            "loop": int(i),
            "inS": in_media,
            "outS": out_media,
        })
        tot_present += int(res["present_mask"].sum())
        tot_rejected += int(res["n_rejected"])
        tot_occluded += int(res["n_occluded"])

    return {
        "per_loop": per_loop,
        "header_presence": header_list,
        "summary": {
            "n_loops": len(ids),
            "total_video_frames": tot_video,
            "total_present_frames": tot_present,
            "total_rejected_pose_frames": tot_rejected,
            "total_occluded_inside_frames": tot_occluded,
            "present_video_fraction": round(tot_present / max(1, tot_video), 4) if tot_video else None,
            "mid_loop_toggles": 0,
        },
    }


if __name__ == "__main__":
    here = Path(__file__).resolve().parent
    root = here.parents[2]
    res = compute_session_presence(
        root / "share.thomas.md/public/swimming/poses",
        here / "chapters_v5.json",
    )
    print(json.dumps(res["summary"], indent=2))
