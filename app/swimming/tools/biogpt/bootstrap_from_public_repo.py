#!/usr/bin/env python3
"""Self-Contained Public Bootstrap for BioGPT-V5.18 (`bootstrap_from_public_repo.py`).

Reconstructs the 5 strictly air-gapped BioGPT-V5.18 `.npz` training shards directly from a
fresh clone of `https://github.com/Th0rgal/share.thomas.md` + the public Vercel Blob video
`CONTINUOUS_VIDEO_URL`, requiring ZERO private `.paloma/` files and ZERO binary blobs in Git:

  1. `biogpt_inputs_43loops.npz` — Observable 2D keypoints, RGB cues, and 16-channel 15 Hz
     anonymized Oura Ring 5 physiological streams across all 43 loops.
  2. `biogpt_observable_priors_43loops.npz` — Zero-leakage observable kinematic & Oura-modulated
     priors (`full` and `mask50`) computed strictly from observable inputs.
  3. `biogpt_targets_dev_val.npz` — Ground-truth V5.17 targets strictly for `DEV_LOOPS` (25) and
     `VAL_LOOPS` (9) ONLY; **all 9 `SEALED_LOOPS` `[3, 6, 14, 15, 19, 27, 33, 41, 43]` are
     physically excluded** so training and model selection have zero test-set leakage!
  4. `biogpt_real_rgb_patches_43loops.npz` & `biogpt_synth_rgb_dev_shards.npz` — Decodes all
     8,441 real video frames + 50 synthetic 3D Snell-refracted water sequences through the
     NPU-native pretrained `MobileNetV3-Small` spatial stem.
"""
from __future__ import annotations

import argparse
import json
import math
import multiprocessing as mp
import re
import subprocess
import sys
import time
import urllib.request
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path
from typing import Dict, List, Tuple

import numpy as np

HERE = Path(__file__).resolve().parent
REPO_ROOT_DEFAULT = HERE.parents[3]
if str(HERE) not in sys.path:
    sys.path.insert(0, str(HERE))

from biogpt_fk_physics import compute_red_white_fiber_watts_np, fk_s38_numpy, invert_npz_to_s38
from biogpt_prior_stem import compute_observable_loop_prior
from presence_gate_v51 import compute_loop_presence
from spec_v5_contract import CameraV5, decode_session_v5_bin

DEV_LOOPS = [1, 2, 4, 5, 9, 10, 11, 12, 16, 20, 22, 23, 24, 25, 26, 28, 29, 31, 32, 34, 36, 37, 38, 39, 40]
VAL_LOOPS = [7, 8, 13, 17, 18, 21, 30, 35, 42]
SEALED_LOOPS = [3, 6, 14, 15, 19, 27, 33, 41, 43]

CONTINUOUS_VIDEO_URL = (
    "https://kear9ofynjndqeod.public.blob.vercel-storage.com/swimming/2026-11-29/session_v5_43loops.mp4"
)


def build_deterministic_50pct_camera_mask(pm: np.ndarray, loop_idx: int) -> np.ndarray:
    """Identical deterministic 50% contiguous camera dropout mask used by `evaluate_biogpt_oracle.py`."""
    pm_bool = pm.astype(bool)
    idx = np.flatnonzero(pm_bool)
    keep = pm_bool.copy()
    if len(idx) < 20:
        return keep.astype(np.uint8)
    n_pres = len(idx)
    n_to_mask = n_pres // 2
    b1_len = n_to_mask // 2
    b2_len = n_to_mask - b1_len
    offset = (loop_idx * 3) % 7
    s1 = idx[0] + min(10 + offset, max(6, n_pres // 5))
    e1 = min(idx[-1] - 4, s1 + b1_len)
    s2 = min(idx[-1] - b2_len - 2, idx[0] + int(0.58 * n_pres) + (offset // 2))
    s2 = max(e1 + 6, s2)
    e2 = min(idx[-1] + 1, s2 + b2_len)
    keep[s1:e1] = False
    keep[s2:e2] = False
    return keep.astype(np.uint8)


def _interp_series(times_target: np.ndarray, samples: List[Dict], key: str = "value", default: float = 0.0) -> np.ndarray:
    if not samples:
        return np.full_like(times_target, default, dtype=np.float64)
    pts = sorted([(float(s["time"]), float(s[key])) for s in samples if key in s and s[key] is not None], key=lambda x: x[0])
    if not pts:
        return np.full_like(times_target, default, dtype=np.float64)
    tx = np.array([p[0] for p in pts], dtype=np.float64)
    vy = np.array([p[1] for p in pts], dtype=np.float64)
    return np.interp(times_target, tx, vy)


def parse_public_oura_session(session_data_ts_path: Path):
    """Parse anonymized Oura Ring 5 telemetry JSON directly from `app/swimming/sessionData.ts`."""
    txt = session_data_ts_path.read_text()
    marker = "export const DEFAULT_SWIMMING_SESSION: SwimmingSessionData = "
    i0 = txt.index(marker) + len(marker)
    # Extract balanced top-level JSON object on line 12
    line = txt[i0:].splitlines()[0].strip().rstrip(";")
    raw = json.loads(line)
    ser = raw["series"]
    dur = max(1600.0, float(raw.get("duration", 1587.35)))
    t_grid = np.arange(-30.0, dur + 60.0, 0.10, dtype=np.float64)

    ehr = ser.get("heartRateEhr", [])
    bpm_fused = _interp_series(t_grid, ehr, "value", 118.0)
    cad_rpm = _interp_series(t_grid, ehr, "cadence", 70.0)
    cad_rad_s = np.clip((cad_rpm / 60.0) * 2.0 * math.pi * 0.34, 1.95, 3.25)
    oura_phase = np.cumsum(cad_rad_s * 0.10)

    acm = _interp_series(t_grid, ser.get("acmIntensity", []), "value", 180.0)
    met = _interp_series(t_grid, ser.get("met", []), "value", 6.5)
    stemp = _interp_series(t_grid, ser.get("skinTemp", []), "value", 31.1)
    ibi = _interp_series(t_grid, ser.get("heartRateIbi", []), "value", 70.0)
    pos = _interp_series(t_grid, ser.get("position", []), "value", 60.0)

    dbpm = np.gradient(bpm_fused, 0.10)
    dacm = np.gradient(acm, 0.10)

    def query(abs_t: np.ndarray, v_lap: float, t_rel_frac: np.ndarray) -> np.ndarray:
        at = np.asarray(abs_t, dtype=np.float64)
        b_f = np.interp(at, t_grid, bpm_fused)
        hrr = np.clip((b_f - 54.0) / (188.0 - 54.0), 0.0, 1.0)
        db = np.clip(np.interp(at, t_grid, dbpm) / 5.0, -1.5, 1.5)
        om = np.interp(at, t_grid, cad_rad_s)
        ph = np.interp(at, t_grid, oura_phase)
        ac = np.clip(np.interp(at, t_grid, acm) / 260.0, 0.0, 2.0)
        dac = np.clip(np.interp(at, t_grid, dacm) / 40.0, -1.5, 1.5)
        mm = np.clip(ac * 0.72, 0.0, 2.0)
        mh = np.clip(np.interp(at, t_grid, pos) / 100.0, 0.0, 1.5)
        mt = np.clip(np.interp(at, t_grid, met) / 10.0, 0.0, 1.5)
        st_d = np.clip((np.interp(at, t_grid, stemp) - 30.5) / 2.5, -1.5, 1.5)
        ib_n = np.clip((np.interp(at, t_grid, ibi) - 65.0) / 35.0, -1.5, 1.5)

        return np.stack([
            (b_f - 115.0) / 45.0,
            hrr,
            db,
            (om - 2.48) / 0.50,
            np.sin(ph),
            np.cos(ph),
            ac,
            dac,
            mm,
            mh,
            mt,
            st_d,
            np.full_like(at, (v_lap - 1.38) / 0.25),
            np.asarray(t_rel_frac, dtype=np.float64),
            np.clip(at / dur, 0.0, 1.0),
            ib_n,
        ], axis=-1).astype(np.float32)

    return query


def _compute_rgb_cues_from_obs2d(t: np.ndarray, obs_2d: np.ndarray, obs_vis: np.ndarray, cx: np.ndarray, cy: np.ndarray, conf: np.ndarray) -> np.ndarray:
    """Derive 10-channel observable geometric/kinematic cues directly from public 2D pose detections."""
    T = len(t)
    w_vis = (obs_vis[:, 9] > 0.5) & (obs_vis[:, 10] > 0.5)
    wrist_dy = np.where(w_vis, (obs_2d[:, 9, 1] - obs_2d[:, 10, 1]) * 682.0 / 200.0, 0.0)
    a_vis = (obs_vis[:, 15] > 0.5) & (obs_vis[:, 16] > 0.5)
    ank_sep = np.where(
        a_vis,
        np.hypot((obs_2d[:, 15, 0] - obs_2d[:, 16, 0]) * 960.0, (obs_2d[:, 15, 1] - obs_2d[:, 16, 1]) * 682.0) / 120.0,
        0.0,
    )
    bw = np.zeros(T, dtype=np.float64)
    bh = np.zeros(T, dtype=np.float64)
    rear_sp = np.zeros(T, dtype=np.float64)
    for k in range(T):
        vk = obs_vis[k] > 0.5
        if int(np.sum(vk)) >= 3:
            us = obs_2d[k, vk, 0]
            vs = obs_2d[k, vk, 1]
            bw[k] = float(np.max(us) - np.min(us))
            bh[k] = float(np.max(vs) - np.min(vs))
        rk = obs_vis[k, [11, 12, 13, 14, 15, 16]] > 0.5
        if int(np.sum(rk)) >= 2:
            rvs = obs_2d[k, [11, 12, 13, 14, 15, 16], 1][rk] * 682.0
            rear_sp[k] = float(np.max(rvs) - np.min(rvs)) / 150.0
    dcx_dt = np.gradient(cx.astype(np.float64), np.maximum(1e-3, float(np.median(np.diff(t))) if T > 1 else 1.0 / 15.0))
    fvx_norm = np.clip(dcx_dt * 960.0 / 250.0, -2.0, 2.0)

    cues = np.stack([
        conf.astype(np.float64),
        wrist_dy,
        ank_sep,
        cx.astype(np.float64),
        cy.astype(np.float64),
        bw,
        bh,
        bw * bh,
        rear_sp,
        fvx_norm,
    ], axis=-1).astype(np.float32)
    return np.nan_to_num(cues, nan=0.0, posinf=0.0, neginf=0.0)


def _estimate_mid2_from_proj_norm(pts3d: np.ndarray, proj_norm: np.ndarray, cx: np.ndarray) -> np.ndarray:
    cam = CameraV5(use_snell=True)
    T = len(pts3d)
    zero_mid2 = np.zeros((T, 2), dtype=np.float64)
    p0_px = cam.project_np(pts3d, cx, zero_mid2)[:, :17]
    proj_px = proj_norm.astype(np.float64) * np.array([960.0, 682.0])
    valid = (proj_norm[:, :, 0] > 0.005) & (proj_norm[:, :, 1] > 0.005)
    mid2 = np.zeros((T, 2), dtype=np.float32)
    for k in range(T):
        vk = valid[k]
        if int(np.sum(vk)) >= 3:
            diff = proj_px[k, vk] - p0_px[k, vk]
            mid2[k, 0] = float(np.median(diff[:, 0]) / cam.width)
            mid2[k, 1] = float(np.median(diff[:, 1]) / cam.height)
        else:
            mid2[k] = [float(cx[k]), 0.38]
    return mid2


def _prior_worker(task: Tuple) -> Tuple[int, np.ndarray, Dict[str, np.ndarray], Dict[str, np.ndarray]]:
    import torch
    torch.set_num_threads(1)
    lp, t, obs_2d, obs_vis, cx_cy_conf, rgb_cues, oura_16, pm, om, v_lap = task
    m50 = build_deterministic_50pct_camera_mask(pm, lp)
    p_full = compute_observable_loop_prior(lp, t, obs_2d, obs_vis, cx_cy_conf, rgb_cues, oura_16, pm, om, v_lap, pm)
    p_m50 = compute_observable_loop_prior(lp, t, obs_2d, obs_vis, cx_cy_conf, rgb_cues, oura_16, pm, om, v_lap, m50)
    return lp, m50, p_full, p_m50


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--repo-root", type=Path, default=REPO_ROOT_DEFAULT)
    parser.add_argument("--out-dir", type=Path, default=HERE / "airgapped_data")
    parser.add_argument("--workers", type=int, default=8)
    args = parser.parse_args()

    t0 = time.perf_counter()
    repo = args.repo_root.resolve()
    out_dir = args.out_dir.resolve()
    out_dir.mkdir(parents=True, exist_ok=True)

    dev_set, val_set, sealed_set = set(DEV_LOOPS), set(VAL_LOOPS), set(SEALED_LOOPS)
    assert len(dev_set & sealed_set) == 0 and len(val_set & sealed_set) == 0

    chapters = json.loads((repo / "public/swimming/v5/chapters_v5.json").read_text())["loops"]
    chap_by_loop = {int(c["loop"]): c for c in chapters}
    poses_dir = repo / "public/swimming/poses"
    oura_query = parse_public_oura_session(repo / "app/swimming/sessionData.ts")
    _, swm5_arr = decode_session_v5_bin(repo / "public/swimming/v5/session_v5.bin")

    inputs_dict: Dict[str, np.ndarray] = {
        "dev_loops": np.array(sorted(dev_set), dtype=np.int32),
        "val_loops": np.array(sorted(val_set), dtype=np.int32),
        "sealed_loops": np.array(sorted(sealed_set), dtype=np.int32),
    }

    worker_tasks = []
    for lp in range(1, 44):
        tag = f"L{lp:02d}"
        ch = chap_by_loop[lp]
        pose_json = json.loads((poses_dir / f"loop_{lp:02d}.json").read_text())
        frames = pose_json["frames"]
        T = len(frames)

        t = np.array([float(f["t"]) for f in frames], dtype=np.float32)
        src_start = float(ch.get("sourceStartS", 0.0))
        abs_t = np.array([float(f.get("absTime", src_start + float(f["t"]))) for f in frames], dtype=np.float64)
        cx = np.array([float(f.get("cx", 0.5)) for f in frames], dtype=np.float32)
        cy = np.array([float(f.get("cy", 0.4)) for f in frames], dtype=np.float32)
        conf = np.array([float(f.get("conf", 0.0)) for f in frames], dtype=np.float32)

        obs_2d = np.zeros((T, 17, 2), dtype=np.float32)
        obs_vis = np.zeros((T, 17), dtype=np.float32)
        for k, f in enumerate(frames):
            pts_k = f.get("points") or []
            for j in range(min(17, len(pts_k))):
                pt = pts_k[j]
                if pt is not None and len(pt) >= 2 and pt[0] is not None and pt[1] is not None:
                    u, v = float(pt[0]), float(pt[1])
                    if math.isfinite(u) and math.isfinite(v):
                        obs_2d[k, j, 0] = u
                        obs_2d[k, j, 1] = v
                        obs_vis[k, j] = 1.0

        pres = compute_loop_presence(frames)
        pm = pres["present_mask"].astype(np.uint8)
        om = pres["occluded_mask"].astype(np.uint8)
        rgb_cues = _compute_rgb_cues_from_obs2d(t, obs_2d, obs_vis, cx, cy, conf)

        split_s = ch.get("splitS")
        v_lap = float(np.clip(50.0 / float(split_s), 1.18, 1.62)) if split_s else 1.42
        oura_16 = oura_query(abs_t, v_lap, t / max(float(t[-1]), 1e-3))

        n_ch = int(ch["frameCount"])
        chap_span = float(ch["outputEndS"]) - float(ch["outputStartS"])
        chap_t = (np.arange(n_ch, dtype=np.float64) / 15.0)
        chap_t = chap_t[chap_t <= chap_span - 1e-4].astype(np.float32)
        abs_t0 = float(abs_t[0]) - float(t[0])
        chap_oura_16 = oura_query(abs_t0 + chap_t.astype(np.float64), v_lap, chap_t / max(float(chap_t[-1]), 1e-3))

        cx_cy_conf = np.stack([cx, cy, conf], axis=-1)
        inputs_dict[f"{tag}__t"] = t
        inputs_dict[f"{tag}__obs_2d"] = obs_2d
        inputs_dict[f"{tag}__obs_vis"] = obs_vis
        inputs_dict[f"{tag}__cx_cy_conf"] = cx_cy_conf
        inputs_dict[f"{tag}__rgb_cues"] = rgb_cues
        inputs_dict[f"{tag}__oura_16"] = oura_16
        inputs_dict[f"{tag}__present_mask"] = pm
        inputs_dict[f"{tag}__occluded_mask"] = om
        inputs_dict[f"{tag}__v_lap"] = np.array(v_lap, dtype=np.float32)
        inputs_dict[f"{tag}__chap_t"] = chap_t
        inputs_dict[f"{tag}__chap_oura_16"] = chap_oura_16

        worker_tasks.append((lp, t, obs_2d, obs_vis, cx_cy_conf, rgb_cues, oura_16, pm, om, v_lap))

    np.savez_compressed(out_dir / "biogpt_inputs_43loops.npz", **inputs_dict)
    print(f"[1/4] Saved biogpt_inputs_43loops.npz ({round(time.perf_counter() - t0, 1)}s)", flush=True)

    # 2. Compute zero-leakage observable priors across all 43 loops in parallel (use 'spawn' to avoid PyTorch/OpenMP fork deadlock!)
    priors_dict: Dict[str, np.ndarray] = {}
    with ProcessPoolExecutor(max_workers=max(1, args.workers), mp_context=mp.get_context("spawn")) as ex:
        for done_cnt, (lp, m50, p_full, p_m50) in enumerate(ex.map(_prior_worker, worker_tasks), 1):
            tag = f"L{lp:02d}"
            priors_dict[f"{tag}__mask50"] = m50
            for k, v in p_full.items():
                priors_dict[f"{tag}__full_{k}"] = v
            for k, v in p_m50.items():
                priors_dict[f"{tag}__m50_{k}"] = v
            if done_cnt % 11 == 0 or done_cnt == 43:
                print(f"  priors {done_cnt}/43 ({round(time.perf_counter() - t0, 1)}s)", flush=True)
    np.savez_compressed(out_dir / "biogpt_observable_priors_43loops.npz", **priors_dict)
    print(f"[2/4] Saved biogpt_observable_priors_43loops.npz ({round(time.perf_counter() - t0, 1)}s)", flush=True)

    # 3. Build STRICTLY AIR-GAPPED `dev` + `val` targets from `session_v5.bin` (ZERO `sealed` loops!)
    targets_dict: Dict[str, np.ndarray] = {
        "dev_loops": np.array(sorted(dev_set), dtype=np.int32),
        "val_loops": np.array(sorted(val_set), dtype=np.int32),
    }
    for lp in range(1, 44):
        if lp in sealed_set:
            continue
        tag = f"L{lp:02d}"
        ch = chap_by_loop[lp]
        t_clip = inputs_dict[f"{tag}__t"].astype(np.float64)
        pm = inputs_dict[f"{tag}__present_mask"].astype(bool)
        cx = inputs_dict[f"{tag}__cx_cy_conf"][:, 0].astype(np.float64)

        m_lp = swm5_arr["segment_ids"] == lp
        ts_bin = swm5_arr["timestamps_media"][m_lp].astype(np.float64) - float(ch["outputStartS"])
        idx_map = np.array([int(np.argmin(np.abs(ts_bin - tk))) for tk in t_clip], dtype=np.int64)

        pts_bin = swm5_arr["points3d"][m_lp][idx_map].astype(np.float64)
        quats_bin = swm5_arr["quats_xyzw"][m_lp][idx_map].astype(np.float64)
        proj_norm_bin = swm5_arr["proj2d_norm"][m_lp][idx_map].astype(np.float64)
        musc_bin = swm5_arr["muscles_lr"][m_lp][idx_map].astype(np.float32)
        unc_bin = swm5_arr["muscle_unc"][m_lp][idx_map].astype(np.float32)
        pw_bin = swm5_arr["power_w"][m_lp][idx_map].astype(np.float32)

        s38_bin = invert_npz_to_s38(pts_bin, quats_bin).astype(np.float32)
        # On empty-water margins (pm == False), keep zero-residual alignment with observable prior
        s38_pri = priors_dict[f"{tag}__full_s38_prior"]
        s38 = np.where(pm[:, None], s38_bin, s38_pri).astype(np.float32)
        fk_rec = fk_s38_numpy(s38.astype(np.float64))
        pts_full = np.where(pm[:, None, None], pts_bin, fk_rec["points3d"]).astype(np.float32)
        quats_full = np.where(pm[:, None, None], quats_bin, fk_rec["quats_xyzw"]).astype(np.float32)
        musc = np.where(pm[:, None], musc_bin, priors_dict[f"{tag}__full_muscles_prior"]).astype(np.float32)
        unc = np.where(pm[:, None], unc_bin, priors_dict[f"{tag}__full_muscle_unc_prior"]).astype(np.float32)
        pw = np.where(pm, pw_bin, priors_dict[f"{tag}__full_power_w_prior"]).astype(np.float32)
        rw, ww = compute_red_white_fiber_watts_np(s38, musc, pw)

        mid2_bin = _estimate_mid2_from_proj_norm(pts_full.astype(np.float64), proj_norm_bin, cx)
        mid2 = np.where(pm[:, None], mid2_bin, priors_dict[f"{tag}__full_mid2_prior"]).astype(np.float32)

        ph_lp = swm5_arr["phase_ids"][m_lp] & 3
        idx_ft = np.flatnonzero(ph_lp == 1)
        if len(idx_ft) > 0:
            wall_t = float(0.5 * ((ts_bin[idx_ft[0]] + 0.85) + (ts_bin[idx_ft[-1]] - 0.65 + 1.0 / 15.0)))
        else:
            wall_t = float(ch.get("turnTimeInClip", float(priors_dict[f"{tag}__full_wall_t_prior"])))

        targets_dict[f"{tag}__s38"] = s38
        targets_dict[f"{tag}__points3d"] = pts_full
        targets_dict[f"{tag}__quats_xyzw"] = quats_full
        targets_dict[f"{tag}__muscles"] = musc
        targets_dict[f"{tag}__muscle_unc"] = unc
        targets_dict[f"{tag}__power_w"] = pw
        targets_dict[f"{tag}__red_watts"] = rw
        targets_dict[f"{tag}__white_watts"] = ww
        targets_dict[f"{tag}__mid2"] = mid2
        targets_dict[f"{tag}__wall_contact_t"] = np.array(wall_t, dtype=np.float32)

    for s_lp in sealed_set:
        stag = f"L{s_lp:02d}__"
        assert not any(k.startswith(stag) for k in targets_dict), f"SEALED LEAKAGE: {stag}"
    np.savez_compressed(out_dir / "biogpt_targets_dev_val.npz", **targets_dict)
    print(f"[3/4] Saved air-gapped biogpt_targets_dev_val.npz (0 sealed loops) ({round(time.perf_counter() - t0, 1)}s)", flush=True)

    # 4. Download public `session_v5_43loops.mp4` if needed & extract MobileNetV3-Small RGB shards
    mp4_path = out_dir / "session_v5_43loops.mp4"
    if not mp4_path.exists() or mp4_path.stat().st_size < 10_000_000:
        print(f"Downloading {CONTINUOUS_VIDEO_URL} -> {mp4_path} ...", flush=True)
        urllib.request.urlretrieve(CONTINUOUS_VIDEO_URL, mp4_path)

    subprocess.run(
        [
            sys.executable,
            str(HERE / "extract_rgb_vision_shards.py"),
            "--data-dir", str(out_dir),
            "--chapters", str(repo / "public/swimming/v5/chapters_v5.json"),
            "--video", str(mp4_path),
            "--threads", str(max(1, args.workers)),
        ],
        check=True,
    )

    print(json.dumps({
        "status": "BOOTSTRAP_COMPLETE",
        "out_dir": str(out_dir),
        "dev_loops": len(dev_set),
        "val_loops": len(val_set),
        "sealed_loops_airgapped": len(sealed_set),
        "elapsed_s": round(time.perf_counter() - t0, 2),
    }, indent=2), flush=True)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
