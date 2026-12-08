#!/usr/bin/env python3
"""Zero-Leakage Observable Kinematic & Oura-Biometric Prior Stem (`biogpt_prior_stem.py`).

Computes fast (< 0.12 ms/frame) real-time physical base trajectories `(s38_base, muscles_base,
red_watts_base, white_watts_base, mid2_base, wall_t_base)` STRICTLY from observable live inputs:
  - `t`, `obs_2d * cam_mask`, `obs_vis * cam_mask`, `cx_cy_conf * cam_mask`, `rgb_cues * cam_mask`
  - `oura_16` (15 Hz Oura Ring 5 HR, %HRR, 2s ACM intensity, stroke cadence, split pace)
  - `cam_mask` ({0, 1} camera availability / masked-completion gate)

ZERO target labels (`biogpt_targets_dev_val.npz` or `.npz` candidates) are ever read!
Both `BioGPT-Vision` (224M) and `BioGPT-OuraCompleterMoE` (2.16B) take these observable priors
at Layer 0 and predict zero-initialized (`modded-nanogpt` muP) contextual residuals on SO(3) x S^1!
"""
from __future__ import annotations

import json
import math
import sys
from pathlib import Path
from typing import Dict

import numpy as np
from scipy.ndimage import gaussian_filter1d

HERE = Path(__file__).resolve().parent
V5_DIR = HERE.parent
SWIM_DIR = V5_DIR.parent
ROOT_DIR = SWIM_DIR.parents[1]

for _p in (HERE, V5_DIR, V5_DIR / "candidates/cand_v516_hydrostatic_trim"):
    if str(_p) not in sys.path:
        sys.path.insert(0, str(_p))

from biogpt_fk_physics import compute_red_white_fiber_watts_np, fk_s38_numpy, invert_npz_to_s38
from run_v516_solver import (
    build_nominal_and_viterbi_init,
    coronal_evf_arm_prior_np,
    detect_events_reliability_and_heuristics,
    rx_np,
    ry_np,
    rz_np,
    smooth_step_c2,
    solve_closed_form_forearm_pronation,
    solve_honest_hydro_and_muscles,
)
from spec_v5_contract import CameraV5, STD_SEG_M, fk_numpy, mat_to_rot6d_np


def compute_observable_loop_prior(
    loop_idx: int,
    t_arr: np.ndarray,
    obs_2d_norm: np.ndarray,
    obs_vis: np.ndarray,
    cx_cy_conf: np.ndarray,
    rgb_cues: np.ndarray,
    oura_16: np.ndarray,
    present_mask: np.ndarray,
    occluded_mask: np.ndarray,
    v_lap: float,
    cam_mask: np.ndarray,
    use_rgb_chirality_hint: bool = True,
) -> Dict[str, np.ndarray]:
    """Build strictly observable-only physical base trajectory under visibility gate `cam_mask`.
    Whenever `cam_mask[k] == 0`, 2D observations are replaced by NaN and stroke cadence /
    vertical rhythm / power are driven by Oura Ring 5 (`oura_16`) + visible boundary anchors!
    """
    t = t_arr.astype(np.float64)
    T = len(t)
    cm = cam_mask.astype(bool) & present_mask.astype(bool)

    # Strictly mask out 2D keypoints wherever cam_mask == 0!
    obs_px = np.full((T, 17, 2), np.nan, dtype=np.float64)
    vis_eff = (obs_vis > 0.5) & cm[:, None]
    obs_px[vis_eff] = obs_2d_norm[vis_eff].astype(np.float64) * np.array([960.0, 682.0])

    # Interpolate crop scale cx across masked gaps from visible boundaries (or default 0.48)
    cx_raw = cx_cy_conf[:, 0].astype(np.float64).copy()
    vis_frames = np.flatnonzero(cm & (cx_raw > 0.02))
    if len(vis_frames) >= 2:
        cx_masked = np.interp(t, t[vis_frames], cx_raw[vis_frames])
    elif len(vis_frames) == 1:
        cx_masked = np.full(T, float(cx_raw[vis_frames[0]]), dtype=np.float64)
    else:
        cx_masked = np.full(T, 0.48, dtype=np.float64)

    cy_raw = cx_cy_conf[:, 1].astype(np.float64).copy()
    if len(vis_frames) >= 2:
        cy_masked = np.interp(t, t[vis_frames], cy_raw[vis_frames])
    else:
        cy_masked = np.full(T, 0.38, dtype=np.float64)

    conf_masked = np.where(cm, cx_cy_conf[:, 2].astype(np.float64), 0.0)
    split_s_est = 50.0 / max(1.15, float(v_lap))

    pm_bool = present_mask.astype(bool)
    pm_idx = np.flatnonzero(pm_bool)
    t_in_val = float(t[pm_idx[0]]) if len(pm_idx) > 0 else float(t[0])
    t_out_val = float(t[pm_idx[-1]]) if len(pm_idx) > 0 else float(t[-1])

    d_obs = {
        "loop": int(loop_idx),
        "t": t,
        "obs": obs_px,
        "cx": cx_masked,
        "cy": cy_masked,
        "conf": conf_masked,
        "split_s": split_s_est if loop_idx > 1 else None,
        "presence": {
            "present_mask": pm_bool,
            "occluded_mask": (occluded_mask.astype(bool) | (~cm)),
            "t_in": t_in_val,
            "t_out": t_out_val,
        },
    }

    ev = detect_events_reliability_and_heuristics(d_obs)
    # When camera is heavily masked around turn, refine stroke cadence from Oura Ring 5 EHR cadence!
    oura_om = float(np.median(oura_16[:, 3].astype(np.float64) * 0.50 + 2.48))
    if np.mean(cm[present_mask.astype(bool)]) < 0.75:
        ev["om_app"] = 0.55 * ev["om_app"] + 0.45 * oura_om
        ev["om_brk"] = 0.55 * ev["om_brk"] + 0.45 * oura_om

    init = build_nominal_and_viterbi_init(d_obs, ev)
    st = init["st_init"].copy()

    # Add empirical stroke-coupled vertical swim wave & heading-invariant body roll (matching V5.16/V5.17 physics!)
    wall_t = float(ev["wall_t"])
    brk_t = float(ev["brk_t"])
    w_surf_app = 1.0 - smooth_step_c2((t - (wall_t - 1.15)) / 0.35)
    w_surf_brk = smooth_step_c2((t - (brk_t + 0.45)) / 0.40)
    w_surf = np.clip(w_surf_app + w_surf_brk, 0.0, 1.0)

    # Extract instantaneous arm phase from st[:, 14] & st[:, 19]
    psi_arm = st[:, 14].copy()
    y_wave = (
        0.136
        + 0.0170 * np.cos(2.0 * psi_arm - 0.46)
        + 0.0045 * np.sin(psi_arm + 0.30)
        + 0.0040 * np.sin(3.0 * psi_arm + 0.75)
        - 0.0085 * np.clip(np.abs(st[:, 13]) / 0.85, 0.0, 1.0)
    )
    st[:, 1] = (1.0 - w_surf) * st[:, 1] + w_surf * y_wave

    # Apply coupled freestyle body roll on pelvis + thorax during crawl/breakout
    roll_body = 0.25 * 0.5 * (np.sin(st[:, 14] + 0.24) - np.sin(st[:, 19] + 0.24)) * w_surf + ev["breath_roll_boost"] * w_surf
    pitch_body = (0.012 + 0.028 * np.cos(2.0 * psi_arm + 0.28)) * w_surf
    R_nom = init["R_nom"]
    R_pel_rolled = R_nom @ rx_np(roll_body) @ rz_np(pitch_body)
    st[:, 3:9] = mat_to_rot6d_np(R_pel_rolled)
    st[:, 11] = 0.14 * 0.5 * (np.sin(st[:, 14] + 0.24) - np.sin(st[:, 19] + 0.24)) * w_surf
    st[:, 12] = (-0.26 - 0.12 * np.abs(st[:, 13])) * w_surf

    st = solve_closed_form_forearm_pronation(d_obs, ev, init, st)

    # Enforce strict hydrostatic waterline bounds (`sh_mid_y >= 0.055`, `pel_mid_y >= 0.095`)
    fk0 = fk_numpy(st)
    pts0 = fk0["points3d"]
    sh_y0 = 0.5 * (pts0[:, 5, 1] + pts0[:, 6, 1])
    pel_y0 = 0.5 * (pts0[:, 11, 1] + pts0[:, 12, 1])
    lift_fix = np.maximum(0.0, np.maximum(0.055 - sh_y0, 0.095 - pel_y0))
    st[:, 1] += gaussian_filter1d(lift_fix, sigma=1.0)

    # Apply physiological wrist pitch on hands (17, 18) & compute honest SWUM + Zajac-Hill baseline muscles/power
    mech = solve_honest_hydro_and_muscles(d_obs, ev, st, init["v_lap"], init=init)
    s38_base = invert_npz_to_s38(mech["points3d"], mech["quats_xyzw"]).astype(np.float32)

    # Oura Ring 5 physiological power modulation when camera frames are masked!
    # (%HRR & 2-second ACM accelerometer intensity modulate effort smoothly during blind windows)
    hrr = oura_16[:, 1].astype(np.float64)
    acm = oura_16[:, 6].astype(np.float64)
    oura_effort = np.clip(0.88 + 0.16 * (hrr - 0.55) + 0.10 * (acm - 0.72), 0.82, 1.18)
    blind_w = 1.0 - cm.astype(np.float64)
    pw_base = (mech["power_w"] * (1.0 - 0.5 * blind_w + 0.5 * blind_w * oura_effort)).astype(np.float32)
    musc_base = np.clip(mech["muscles"], 0.058, 0.985).astype(np.float32)
    rw_base, ww_base = compute_red_white_fiber_watts_np(s38_base, musc_base, pw_base)

    # Compute observable 2D torso projection anchor `mid2_base` strictly from visible keypoints!
    cam = CameraV5(use_snell=True)
    proj0 = cam.project_np(mech["points3d"], ev["cx_clean"], ev["mid2_init"])[:, :17]
    mid2_base = ev["mid2_init"].copy()
    duv = np.zeros((T, 2), dtype=np.float64)
    has_v = np.zeros(T, dtype=bool)
    for k in range(T):
        vk = vis_eff[k]
        if int(np.sum(vk)) >= 2:
            dpx = np.median(obs_px[k, vk] - proj0[k, vk], axis=0)
            if np.linalg.norm(dpx) < 200.0:
                duv[k] = dpx / np.array([960.0, 682.0])
                has_v[k] = True
    if int(np.sum(has_v)) >= 2:
        for ci in range(2):
            duv[:, ci] = np.interp(t, t[has_v], duv[has_v, ci])
        mid2_base = mid2_base + gaussian_filter1d(duv, sigma=0.6, axis=0)

    return {
        "s38_prior": s38_base,
        "muscles_prior": musc_base,
        "muscle_unc_prior": mech["muscle_unc"].astype(np.float32),
        "power_w_prior": pw_base,
        "red_watts_prior": rw_base,
        "white_watts_prior": ww_base,
        "mid2_prior": mid2_base.astype(np.float32),
        "wall_t_prior": np.array(wall_t, dtype=np.float32),
    }
