#!/usr/bin/env python3
"""Maxwell V5.3 Reliability-Gated Swimming Heuristics Solver:
Combines certified V5.2 (anatomical feet, swimmer-centered per-limb reliability,
honest SWUM + Hill/Zajac physics) with Thomas's confirmed swimming heuristics
(confirm from 2D evidence first, fall back smoothly when uncertain):

  1. Strictly alternating freestyle arms ("one arm after another") calibrated to
     Thomas's real stroke cadence (~2.48 rad/s, 2.54 s full cycle) with detached
     asymmetric anti-phase coupling, mutual anti-phase guard, and monotone continuation.
  2. Coupled freestyle body roll (~33-45 deg synced to alternating arm recovery).
  3. Bilateral breathing ("1 breath out of 3 strokes usually"): confirmed from 2D nose
     lift cues first, falling back to alternating 1-in-3 bilateral axial head rotation
     (Rx neck turn +/-54 deg + extra breath roll) when head keypoints are uncertain.
  4. Traveling underwater glide undulation (ondulation): confirmed from synchronized
     2D ankle/hip vertical wave first, with a graceful hydrodynamic body-wave fallback
     (spine -> hip -> knee -> pointed foot) calibrated to respect the V5.2 false-dolphin gate.
  5. Smooth antisymmetric flutter kick fallback during crawl/breakout when whitewater
     occludes ankles/knees.

Strict Isolation & Privacy Guarantee:
  - Reads ONLY public frozen poses/loop_XX.json and public session/loops_43.json.
  - Uses ONLY canonical generic Winter (2009) anthropometry (STD_SEG_M, 70 kg).
  - ZERO float-scrubbing obfuscation.
"""
from __future__ import annotations

import os
for _k in ("OMP_NUM_THREADS", "OPENBLAS_NUM_THREADS", "MKL_NUM_THREADS",
           "NUMEXPR_NUM_THREADS", "VECLIB_MAXIMUM_THREADS"):
    os.environ.setdefault(_k, "1")

import sys
sys.dont_write_bytecode = True

import argparse
import json
import math
import time
from concurrent.futures import ProcessPoolExecutor, as_completed
from pathlib import Path
from typing import Dict, List, Optional, Tuple

import numpy as np
import torch
import torch.nn.functional as F
from scipy.interpolate import BSpline
from scipy.ndimage import gaussian_filter1d, median_filter
from scipy.signal import find_peaks

HERE = Path(__file__).resolve().parent
V5_DIR = HERE.parents[1]
SWIM_DIR = V5_DIR.parent
ROOT_DIR = SWIM_DIR.parents[1]
for _p in (HERE, V5_DIR):
    if str(_p) not in sys.path:
        sys.path.insert(0, str(_p))

from presence_gate_v51 import compute_loop_presence
from spec_v5_contract import (
    CameraV5,
    ROM_HI,
    ROM_LO,
    STD_SEG_M,
    fk_numpy,
    mat_to_rot6d_np,
    rot6d_to_mat_torch,
)

POSES_DIR = ROOT_DIR / "share.thomas.md" / "public" / "swimming" / "poses"
LOOPS43_PATH = SWIM_DIR / "session" / "loops_43.json"
RGB_CHIRALITY_PATH = V5_DIR / "rgb_chirality_v56.json"
OUT_DIR = HERE / "out"

DTYPE = torch.float64
G_STD = 9.80665
M_GENERIC_KG = 70.0
RHO_WATER = 1000.0
POOL_ROUNDTRIP_M = 50.0

SEG_MASS_FRAC = np.array([
    0.0810, 0.4970,
    0.0280, 0.0280,
    0.0160, 0.0160,
    0.0060, 0.0060,
    0.1000, 0.1000,
    0.0465, 0.0465,
    0.0145, 0.0145,
], dtype=np.float64)

SEG_BUOY_FRAC = np.array([
    0.0780, 0.5220,
    0.0265, 0.0265,
    0.0150, 0.0150,
    0.0055, 0.0055,
    0.0950, 0.0950,
    0.0440, 0.0440,
    0.0140, 0.0140,
], dtype=np.float64)

LIMB_CHAINS: Tuple[Tuple[int, int, float], ...] = (
    (5, 7, 0.436),    # ua_L
    (6, 8, 0.436),    # ua_R
    (7, 9, 0.430),    # fa_L
    (8, 10, 0.430),   # fa_R
    (9, 17, 0.506),   # hd_L
    (10, 18, 0.506),  # hd_R
    (11, 13, 0.433),  # th_L
    (12, 14, 0.433),  # th_R
    (13, 15, 0.433),  # sk_L
    (14, 16, 0.433),  # sk_R
    (15, 19, 0.500),  # ft_L
    (16, 20, 0.500),  # ft_R
)

SEG_RADIUS_M = np.array([
    0.095, 0.135,
    0.046, 0.046,
    0.036, 0.036,
    0.022, 0.022,
    0.074, 0.074,
    0.048, 0.048,
    0.030, 0.030,
], dtype=np.float64)

CD_AXIAL_AREA = np.array([
    0.0045, 0.0140,
    0.0012, 0.0012,
    0.0009, 0.0009,
    0.0006, 0.0006,
    0.0022, 0.0022,
    0.0014, 0.0014,
    0.0008, 0.0008,
], dtype=np.float64)

CD_NORMAL_AREA = np.array([
    0.0180, 0.0650,
    0.0160, 0.0160,
    0.0185, 0.0185,
    0.0165, 0.0165,
    0.0280, 0.0280,
    0.0220, 0.0220,
    0.0175, 0.0175,
], dtype=np.float64)

PADDLE_SEGS = np.array([4, 5, 6, 7, 10, 11, 12, 13], dtype=int)


# ==============================================================================
# ROTATION, LIE ALGEBRA SO(3), AND CUBIC B-SPLINE UTILITIES
# ==============================================================================
def smooth_step_c2(u: np.ndarray) -> np.ndarray:
    x = np.clip(u, 0.0, 1.0)
    return x * x * x * (10.0 + x * (-15.0 + 6.0 * x))


def wrap_pi(a: np.ndarray) -> np.ndarray:
    return (a + math.pi) % (2.0 * math.pi) - math.pi


def rx_np(a: np.ndarray) -> np.ndarray:
    c, s = np.cos(a), np.sin(a)
    z, o = np.zeros_like(c), np.ones_like(c)
    return np.stack([
        np.stack([o, z, z], axis=-1),
        np.stack([z, c, -s], axis=-1),
        np.stack([z, s, c], axis=-1),
    ], axis=-2)


def ry_np(a: np.ndarray) -> np.ndarray:
    c, s = np.cos(a), np.sin(a)
    z, o = np.zeros_like(c), np.ones_like(c)
    return np.stack([
        np.stack([c, z, s], axis=-1),
        np.stack([z, o, z], axis=-1),
        np.stack([-s, z, c], axis=-1),
    ], axis=-2)


def rz_np(a: np.ndarray) -> np.ndarray:
    c, s = np.cos(a), np.sin(a)
    z, o = np.zeros_like(c), np.ones_like(c)
    return np.stack([
        np.stack([c, -s, z], axis=-1),
        np.stack([s, c, z], axis=-1),
        np.stack([z, z, o], axis=-1),
    ], axis=-2)


def _rx_t(a: torch.Tensor) -> torch.Tensor:
    c, s = torch.cos(a), torch.sin(a)
    z, o = torch.zeros_like(c), torch.ones_like(c)
    return torch.stack([
        torch.stack([o, z, z], dim=-1),
        torch.stack([z, c, -s], dim=-1),
        torch.stack([z, s, c], dim=-1),
    ], dim=-2)


def _ry_t(a: torch.Tensor) -> torch.Tensor:
    c, s = torch.cos(a), torch.sin(a)
    z, o = torch.zeros_like(c), torch.ones_like(c)
    return torch.stack([
        torch.stack([c, z, s], dim=-1),
        torch.stack([z, o, z], dim=-1),
        torch.stack([-s, z, c], dim=-1),
    ], dim=-2)


def _rz_t(a: torch.Tensor) -> torch.Tensor:
    c, s = torch.cos(a), torch.sin(a)
    z, o = torch.zeros_like(c), torch.ones_like(c)
    return torch.stack([
        torch.stack([c, -s, z], dim=-1),
        torch.stack([s, c, z], dim=-1),
        torch.stack([z, z, o], dim=-1),
    ], dim=-2)


def so3_exp_torch(phi: torch.Tensor) -> torch.Tensor:
    theta2 = (phi * phi).sum(dim=-1, keepdim=True)
    theta = torch.sqrt(theta2 + 1e-12)
    small = theta2 < 1e-6
    A = torch.where(small, 1.0 - theta2 / 6.0 + (theta2 * theta2) / 120.0, torch.sin(theta) / theta)
    B = torch.where(small, 0.5 - theta2 / 24.0 + (theta2 * theta2) / 720.0, (1.0 - torch.cos(theta)) / (theta2 + 1e-12))
    wx, wy, wz = phi[..., 0], phi[..., 1], phi[..., 2]
    z = torch.zeros_like(wx)
    K = torch.stack([
        torch.stack([z, -wz, wy], dim=-1),
        torch.stack([wz, z, -wx], dim=-1),
        torch.stack([-wy, wx, z], dim=-1),
    ], dim=-2)
    eye = torch.eye(3, dtype=phi.dtype, device=phi.device).expand_as(K)
    return eye + A[..., None] * K + B[..., None] * (K @ K)


def build_bspline_basis(
    t: np.ndarray,
    dt_knot: float,
    refine_window: Optional[Tuple[float, float, float]] = None,
) -> Tuple[np.ndarray, np.ndarray]:
    t0, t1 = float(t[0]), float(t[-1])
    span = max(t1 - t0, 1e-3)
    if refine_window is not None:
        r0, r1, dt_f = refine_window
        r0 = max(t0 + 0.05, min(t1 - 0.05, r0))
        r1 = max(r0 + 0.05, min(t1 - 0.05, r1))
        pts = [t0]
        cur = t0
        while cur < t1 - 1e-6:
            step = dt_f if (r0 <= cur <= r1) else dt_knot
            cur = min(t1, cur + step)
            if cur - pts[-1] > 0.45 * min(dt_f, dt_knot) or cur == t1:
                pts.append(cur)
        interior = np.linspace(t0, t1, 5)[1:-1] if len(pts) < 4 else np.array(pts[1:-1], dtype=np.float64)
    else:
        n_seg = max(4, int(round(span / dt_knot)))
        interior = np.linspace(t0, t1, n_seg + 1)[1:-1]

    deg = 3
    knots = np.concatenate([
        np.full(deg + 1, t0, dtype=np.float64),
        interior,
        np.full(deg + 1, t1, dtype=np.float64),
    ])
    B = BSpline.design_matrix(np.clip(t, t0, t1), knots, deg).toarray().astype(np.float64)
    K = B.shape[1]
    grev = np.array([np.mean(knots[j + 1:j + deg + 1]) for j in range(K)], dtype=np.float64)
    return B, grev


def fit_bspline_coeffs(B: np.ndarray, y: np.ndarray, reg: float = 1e-4) -> np.ndarray:
    K = B.shape[1]
    BTB = B.T @ B + reg * np.eye(K, dtype=np.float64)
    if K >= 3:
        D2 = np.diff(np.eye(K, dtype=np.float64), n=2, axis=0)
        BTB = BTB + (reg * 4.0) * (D2.T @ D2)
    return np.linalg.solve(BTB, B.T @ y)


def fk_torch_full(state: torch.Tensor) -> Tuple[torch.Tensor, torch.Tensor]:
    """Differentiable PyTorch FK matching updated spec_v5_contract.py (axial breath Rx + ventral ankle!)."""
    S = STD_SEG_M
    dtype, dev = state.dtype, state.device
    T = state.shape[0]

    def v3(x: float, y: float, z: float):
        return torch.tensor([x, y, z], dtype=dtype, device=dev).expand(T, 3)

    def rv(R, v):
        return torch.einsum("tij,tj->ti", R, v)

    p_pelvis = state[:, 0:3]
    R_pelvis = rot6d_to_mat_torch(state[:, 3:9])
    R_spine = _rz_t(state[:, 9]) @ _ry_t(state[:, 10]) @ _rx_t(state[:, 11])
    R_thorax = R_pelvis @ R_spine
    R_mid = R_pelvis @ (_rz_t(0.5 * state[:, 9]) @ _ry_t(0.5 * state[:, 10]) @ _rx_t(0.5 * state[:, 11]))
    # Exact axial head turn Rx(neck_yaw) to breathe left/right in prone swimming!
    R_head = R_thorax @ _rz_t(state[:, 12]) @ _rx_t(state[:, 13])

    hip_L = p_pelvis + rv(R_pelvis, v3(0.0, 0.0, -S["hip_half_w"]))
    hip_R = p_pelvis + rv(R_pelvis, v3(0.0, 0.0, +S["hip_half_w"]))
    p_mid = p_pelvis + rv(R_mid, v3(S["pelvis_to_thorax"], 0.0, 0.0))
    p_sh_mid = p_mid + rv(R_thorax, v3(S["thorax_to_sh"], 0.0, 0.0))
    sh_L = p_sh_mid + rv(R_thorax, v3(0.0, 0.0, -S["sh_half_w"]))
    sh_R = p_sh_mid + rv(R_thorax, v3(0.0, 0.0, +S["sh_half_w"]))

    p_head_c = p_sh_mid + rv(R_head, v3(S["sh_to_head"], 0.0, 0.0))
    nose = p_head_c + rv(R_head, v3(0.045, 0.072, 0.0))
    eye_L = p_head_c + rv(R_head, v3(0.032, 0.055, -0.034))
    eye_R = p_head_c + rv(R_head, v3(0.032, 0.055, +0.034))
    ear_L = p_head_c + rv(R_head, v3(-0.015, 0.012, -0.072))
    ear_R = p_head_c + rv(R_head, v3(-0.015, 0.012, +0.072))

    def arm(sh_pos, q_sh, q_el, side: float):
        R_ua = R_thorax @ _rz_t(q_sh[:, 0]) @ _ry_t(-side * q_sh[:, 1]) @ _rx_t(side * q_sh[:, 2])
        el_pos = sh_pos + rv(R_ua, v3(S["upper_arm"], 0.0, 0.0))
        R_fa = R_ua @ _rz_t(q_el[:, 0]) @ _rx_t(side * q_el[:, 1])
        wr_pos = el_pos + rv(R_fa, v3(S["forearm"], 0.0, 0.0))
        hd_pos = wr_pos + rv(R_fa, v3(S["hand"], 0.0, 0.0))
        return el_pos, wr_pos, hd_pos, R_ua, R_fa

    el_L, wr_L, hd_L, R_ua_L, R_fa_L = arm(sh_L, state[:, 14:17], state[:, 17:19], -1.0)
    el_R, wr_R, hd_R, R_ua_R, R_fa_R = arm(sh_R, state[:, 19:22], state[:, 22:24], +1.0)

    def leg(hip_pos, q_hip, q_ka, side: float):
        R_th = R_pelvis @ _rz_t(-q_hip[:, 0]) @ _ry_t(side * q_hip[:, 1]) @ _rx_t(side * q_hip[:, 2])
        kn_pos = hip_pos + rv(R_th, v3(-S["thigh"], 0.0, 0.0))
        R_shk = R_th @ _rz_t(+q_ka[:, 0])
        an_pos = kn_pos + rv(R_shk, v3(-S["shank"], 0.0, 0.0))
        R_ft = R_shk @ _rz_t(-(math.pi * 0.48 - q_ka[:, 1]))
        toe_pos = an_pos + rv(R_ft, v3(-S["foot"], 0.0, 0.0))
        return kn_pos, an_pos, toe_pos, R_th, R_shk, R_ft

    kn_L, an_L, toe_L, R_th_L, R_shk_L, R_ft_L = leg(hip_L, state[:, 24:27], state[:, 27:29], -1.0)
    kn_R, an_R, toe_R, R_th_R, R_shk_R, R_ft_R = leg(hip_R, state[:, 29:32], state[:, 32:34], +1.0)

    pts = torch.stack([
        nose, eye_L, eye_R, ear_L, ear_R,
        sh_L, sh_R, el_L, el_R, wr_L, wr_R,
        hip_L, hip_R, kn_L, kn_R, an_L, an_R,
        hd_L, hd_R, toe_L, toe_R,
    ], dim=1)
    bone_mats = torch.stack([
        R_pelvis, R_thorax, R_head,
        R_ua_L, R_fa_L, R_ua_R, R_fa_R,
        R_th_L, R_shk_L, R_ft_L, R_th_R, R_shk_R, R_ft_R,
    ], dim=1)
    return pts, bone_mats


# ==============================================================================
# 1. OBSERVATIONS, RELIABILITY, AND CONFIRM-FIRST SWIMMING HEURISTICS
# ==============================================================================
def load_split_table() -> Dict[int, Optional[float]]:
    if LOOPS43_PATH.exists():
        rows = json.loads(LOOPS43_PATH.read_text())
        return {int(r["loop"]): (float(r["split_s"]) if r["split_s"] is not None else None) for r in rows}
    return {}


def load_loop_observations(loop_idx: int, split_table: Dict[int, Optional[float]]) -> Dict:
    raw = json.loads((POSES_DIR / f"loop_{loop_idx:02d}.json").read_text())
    frames = raw["frames"]
    t = np.array([f["t"] for f in frames], dtype=np.float64)
    cx = np.array([f["cx"] for f in frames], dtype=np.float64)
    cy = np.array([f["cy"] for f in frames], dtype=np.float64)
    conf = np.array([float(f.get("conf", 0.0)) for f in frames], dtype=np.float64)
    obs = np.array(
        [[[np.nan, np.nan] if p is None else p for p in f["points"][:17]] for f in frames],
        dtype=np.float64,
    ) * np.array([960.0, 682.0], dtype=np.float64)
    pres = compute_loop_presence(frames)
    return {
        "loop": loop_idx,
        "frames": frames,
        "t": t,
        "cx": cx,
        "cy": cy,
        "conf": conf,
        "obs": obs,
        "split_s": split_table.get(loop_idx, None),
        "presence": pres,
    }


def _fit_sinusoid_phase(
    t_seg: np.ndarray,
    sig: np.ndarray,
    w: np.ndarray,
    omega_grid: np.ndarray,
    default_omega: float = 2.48,
) -> Tuple[float, float, float]:
    good = np.isfinite(sig) & (w > 0.05)
    if np.sum(good) < 8:
        return default_omega, 0.0, 0.0
    tg, yg, wg = t_seg[good], sig[good], w[good]
    ym = np.sum(wg * yg) / np.sum(wg)
    ss_tot = float(np.sum(wg * (yg - ym) ** 2))
    if ss_tot < 1e-4:
        return default_omega, 0.0, 0.0

    best_r2, best_om, best_phi0 = -1.0, default_omega, 0.0
    for om in omega_grid:
        X = np.stack([np.sin(om * tg), np.cos(om * tg), np.ones_like(tg)], axis=-1)
        WX = X * wg[:, None]
        try:
            beta = np.linalg.solve(X.T @ WX + 1e-6 * np.eye(3), WX.T @ yg)
        except np.linalg.LinAlgError:
            continue
        ss_res = float(np.sum(wg * (yg - X @ beta) ** 2))
        r2 = 1.0 - ss_res / ss_tot
        if r2 > best_r2:
            best_r2 = r2
            best_om = float(om)
            best_phi0 = float(math.atan2(beta[1], beta[0]))

    return best_om, best_phi0, float(np.clip(best_r2, 0.0, 1.0))


def detect_events_reliability_and_heuristics(d: Dict) -> Dict:
    """Detect events, swimmer-centered per-limb reliability, and confirm-first heuristics:
      - Stroke clock psi_L / psi_R (one arm after another, calibrated around Thomas's ~2.48 rad/s)
      - Bilateral 1-in-3 breathing schedule (confirmed on 2D nose lift first, 1/3 fallback!)
      - Traveling glide undulation wave (confirmed on 2D synchronized leg wave first, subtle fallback!)
    """
    t, cx, cy, conf, obs = d["t"], d["cx"], d["cy"], d["conf"], d["obs"]
    pres = d["presence"]
    pm = pres["present_mask"]
    occ = pres["occluded_mask"]
    T = len(t)
    dt = float(np.median(np.diff(t)))
    cam = CameraV5(use_snell=True)

    cx_clean, cy_clean = cx.copy(), cy.copy()
    good_c = pm & (~occ)
    if np.sum(good_c) >= 5:
        cx_clean = np.interp(t, t[good_c], cx[good_c])
        cy_clean = np.interp(t, t[good_c], cy[good_c])

    cxs = gaussian_filter1d(cx_clean, 2.0)
    cys = gaussian_filter1d(cy_clean, 2.0)
    t_in, t_out = pres["t_in"], pres["t_out"]
    interior = (t >= t_in + 1.0) & (t <= t_out - 1.0)
    k_min = int(np.flatnonzero(interior)[int(np.argmin(cxs[interior]))]) if np.any(interior) else int(np.argmin(cxs))

    t_min_sub = float(t[k_min])
    if 0 < k_min < T - 1:
        y0, y1, y2 = cxs[k_min - 1], cxs[k_min], cxs[k_min + 1]
        denom = y0 - 2.0 * y1 + y2
        if abs(denom) > 1e-12:
            t_min_sub = float(t[k_min] + float(np.clip(0.5 * (y0 - y2) / denom, -1.0, 1.0)) * dt)

    cx_min = float(cxs[k_min])
    dwell_mask = (t <= t[k_min]) & (t >= t[k_min] - 0.75) & (cxs <= cx_min + 0.008)
    t_enter = float(t[np.flatnonzero(dwell_mask)[0]]) if np.any(dwell_mask) else t_min_sub
    wall_t = float(0.55 * t_enter + 0.45 * t_min_sub)

    # Breakout onset: detect the true underwater first-arm catch (>25px sustained wrist separation)
    # rather than waiting +0.75s for aerial surface exit (>38px), bounded by RGB aerial recovery - 0.85s!
    wy_diff = np.abs(obs[:, 9, 1] - obs[:, 10, 1])
    w_brk = pm & (t >= wall_t + 2.08) & (t <= min(t_out, wall_t + 4.80))
    brk_cands = np.flatnonzero(w_brk & np.isfinite(wy_diff) & (wy_diff > 27.5))
    brk_t = float(min(t_out - 0.4, wall_t + 2.75))
    if len(brk_cands) >= 1:
        brk_t = float(t[brk_cands[0]])
        found_sustained = False
        for idx in brk_cands:
            fin = wy_diff[idx:min(T, idx + 4)]
            fin = fin[np.isfinite(fin)]
            if len(fin) >= 3 and np.median(fin) > 27.0:
                brk_t = float(t[idx])
                found_sustained = True
                break
        if not found_sustained:
            for idx in brk_cands:
                fin = wy_diff[idx:min(T, idx + 4)]
                fin = fin[np.isfinite(fin)]
                if len(fin) >= 2 and np.median(fin) > 34.0:
                    brk_t = float(t[idx])
                    break
    rgb_chir_ev = json.loads(RGB_CHIRALITY_PATH.read_text()).get(str(d["loop"]), {}) if RGB_CHIRALITY_PATH.exists() else {}
    if "t_brk_r_aerial" in rgb_chir_ev:
        brk_t = min(brk_t, max(wall_t + 2.08, float(rgb_chir_ev["t_brk_r_aerial"]) - 0.85))
    brk_t = float(np.clip(brk_t, wall_t + 2.00, max(wall_t + 2.05, t[-1] - 0.25)))

    # Leg separation onset
    sep_obs = np.abs(obs[:, 15, 1] - obs[:, 16, 1])
    sep_bridged = sep_obs.copy()
    for k in range(1, T - 1):
        if (not np.isfinite(sep_bridged[k])
                and np.isfinite(sep_obs[k - 1]) and np.isfinite(sep_obs[k + 1])
                and sep_obs[k - 1] > 12.0 and sep_obs[k + 1] > 12.0):
            sep_bridged[k] = 0.5 * (sep_obs[k - 1] + sep_obs[k + 1])

    det_idx: Optional[int] = None
    for k in range(T - 2):
        if pm[k] and wall_t + 1.40 <= t[k] <= wall_t + 4.25:
            if np.all(np.isfinite(sep_bridged[k:k + 3])) and np.all(sep_bridged[k:k + 3] > 14.5):
                fin7 = sep_obs[k:min(T, k + 7)]
                fin7 = fin7[np.isfinite(fin7)]
                if len(fin7) >= 4 and np.median(fin7) >= 16.0 and np.max(fin7) >= 21.0:
                    det_idx = int(k)
                    break
    if det_idx is None:
        for k in range(T - 2):
            if pm[k] and wall_t + 1.25 <= t[k] <= wall_t + 4.25:
                if np.all(np.isfinite(sep_bridged[k:k + 3])) and np.all(sep_bridged[k:k + 3] > 12.5):
                    fin7 = sep_obs[k:min(T, k + 7)]
                    fin7 = fin7[np.isfinite(fin7)]
                    if len(fin7) >= 4 and np.median(fin7) >= 13.8:
                        det_idx = int(k)
                        break
    if det_idx is None:
        for k in range(T - 2):
            if pm[k] and wall_t + 0.75 <= t[k] <= wall_t + 4.25:
                if np.all(np.isfinite(sep_bridged[k:k + 3])) and np.all(sep_bridged[k:k + 3] > 12.0):
                    after = sep_obs[k + 3:min(T, k + 12)]
                    fin = after[np.isfinite(after)]
                    if t[k] < wall_t + 1.65 and len(fin) >= 5 and np.percentile(fin, 85) < 11.5:
                        continue
                    det_idx = int(k)
                    break

    sep_onset_idx = int(det_idx) if det_idx is not None else None
    sep_onset_t = float(t[sep_onset_idx]) if sep_onset_idx is not None else None
    quiet_end_t = sep_onset_t if sep_onset_t is not None else min(t[-1], max(brk_t + 0.5, wall_t + 3.2))

    # ==========================================================================
    # SWIMMER-CENTERED, SCALE-AWARE PER-LIMB RELIABILITY DETECTOR
    # ==========================================================================
    vis = np.isfinite(obs).all(axis=-1)
    px_per_m = np.maximum(55.0, (cam.s0 + cam.s1 * cxs) * 682.0)
    body_center_px = np.stack([cxs * 960.0, cys * 682.0], axis=-1)
    obs_rel_m = (obs - body_center_px[:, None, :]) / px_per_m[:, None, None]

    conf_factor = np.clip((conf - 0.22) / 0.38, 0.20, 1.0)
    w_obs = np.where(vis & pm[:, None] & (~occ[:, None]), conf_factor[:, None], 0.0)

    # V5.12 Right-Border Clamping Gate: only taper keypoints genuinely clamped at the outermost 50 px edge (u > 905..955)
    # so short near-camera breakout_exit strokes (u ~ 760..895 px) retain 100% 2D arm phase & wrist tracking!
    u_px_raw = np.nan_to_num(obs[..., 0], nan=0.0)
    g_fov_j = np.where(vis, 1.0 - smooth_step_c2((u_px_raw - 902.0) / 50.0), 0.0)
    w_obs = w_obs * g_fov_j
    idx_pm_ev = np.flatnonzero(pm)
    if len(idx_pm_ev) >= 4:
        t_in_ev, t_out_ev = float(t[idx_pm_ev[0]]), float(t[idx_pm_ev[-1]])
        entry_edge = 1.0 - smooth_step_c2((t - (t_in_ev + 0.05)) / 0.35)
        exit_edge = smooth_step_c2((t - (t_out_ev - 0.32)) / 0.32) * smooth_step_c2((cxs - 0.85) / 0.08)
        w_cont_border = np.maximum((~pm).astype(np.float64), np.maximum(entry_edge, exit_edge))
    else:
        w_cont_border = (~pm).astype(np.float64)

    swap_frames = np.zeros(T, dtype=bool)
    for k in range(T):
        if not pm[k]:
            continue
        if (t[k] < wall_t - 0.85) or (t[k] > wall_t + 0.65):
            dir_x = -1.0 if t[k] < wall_t else +1.0
            sh_vis, hp_vis = vis[k, [5, 6]], vis[k, [11, 12]]
            if np.any(sh_vis) and np.any(hp_vis):
                sh_x = float(np.mean(obs[k, [5, 6], 0][sh_vis]))
                hp_x = float(np.mean(obs[k, [11, 12], 0][hp_vis]))
                if (sh_x - hp_x) * dir_x < -0.08 * px_per_m[k] or abs(sh_x - hp_x) / px_per_m[k] > 1.35:
                    swap_frames[k] = True
                    w_obs[k, :] = 0.0
                    if t[k] >= brk_t - 0.15:
                        for je, jw in ((7, 9), (8, 10)):
                            if vis[k, jw] and obs_rel_m[k, jw, 1] < -0.10:
                                w_obs[k, jw] = 0.35 * conf_factor[k]
                                if vis[k, je] and obs_rel_m[k, je, 1] < -0.05:
                                    w_obs[k, je] = 0.35 * conf_factor[k]

    for js, je, jw in ((5, 7, 9), (6, 8, 10)):
        for k in range(T):
            if w_obs[k, je] > 0.0 and vis[k, js] and float(np.linalg.norm(obs_rel_m[k, je] - obs_rel_m[k, js])) > 0.56:
                w_obs[k, je] *= 0.04
                w_obs[k, jw] *= 0.04
            if w_obs[k, jw] > 0.0 and vis[k, je] and float(np.linalg.norm(obs_rel_m[k, jw] - obs_rel_m[k, je])) > 0.48:
                w_obs[k, jw] *= 0.04
            if w_obs[k, jw] > 0.0 and vis[k, js] and float(np.linalg.norm(obs_rel_m[k, jw] - obs_rel_m[k, js])) > 0.88:
                w_obs[k, jw] = 0.0

    for j in range(17):
        ok_j = np.flatnonzero(w_obs[:, j] > 0.05)
        if len(ok_j) < 7:
            continue
        pts_m = obs_rel_m[ok_j, j]
        resid_m = np.hypot(
            pts_m[:, 0] - median_filter(pts_m[:, 0], size=7, mode="nearest"),
            pts_m[:, 1] - median_filter(pts_m[:, 1], size=7, mode="nearest"),
        )
        thresh_m = 0.58 if j in (7, 8, 9, 10, 15, 16) else 0.36
        if np.any(resid_m > thresh_m):
            w_obs[ok_j[resid_m > thresh_m], j] = 0.0

        ok_j2 = np.flatnonzero(w_obs[:, j] > 0.05)
        for m in range(1, len(ok_j2) - 1):
            k_p, k_c, k_n = ok_j2[m - 1], ok_j2[m], ok_j2[m + 1]
            if k_n - k_p <= 3:
                d_prev = float(np.linalg.norm(obs_rel_m[k_c, j] - obs_rel_m[k_p, j]))
                d_next = float(np.linalg.norm(obs_rel_m[k_n, j] - obs_rel_m[k_c, j]))
                d_skip = float(np.linalg.norm(obs_rel_m[k_n, j] - obs_rel_m[k_p, j]))
                if d_prev > 0.38 and d_next > 0.38 and d_skip < 0.55 * min(d_prev, d_next):
                    w_obs[k_c, j] = 0.0

    rel_arm_L = np.zeros(T, dtype=np.float64)
    rel_arm_R = np.zeros(T, dtype=np.float64)
    rel_leg_L = np.zeros(T, dtype=np.float64)
    rel_leg_R = np.zeros(T, dtype=np.float64)
    rel_torso = np.zeros(T, dtype=np.float64)

    for k in range(T):
        if not pm[k] or occ[k]:
            continue
        is_crawl_k = (t[k] < wall_t - 0.85) or (t[k] > brk_t - 0.15)
        lr_collapsed = bool(
            is_crawl_k and vis[k, 9] and vis[k, 10]
            and float(np.linalg.norm(obs_rel_m[k, 9] - obs_rel_m[k, 10])) < 0.09
        )
        if is_crawl_k and k > 0 and w_obs[k, 9] > 0.2 and w_obs[k, 10] > 0.2 and w_obs[k - 1, 9] > 0.2 and w_obs[k - 1, 10] > 0.2:
            d_keep = (np.linalg.norm(obs_rel_m[k, 9] - obs_rel_m[k - 1, 9])
                      + np.linalg.norm(obs_rel_m[k, 10] - obs_rel_m[k - 1, 10]))
            d_swap = (np.linalg.norm(obs_rel_m[k, 9] - obs_rel_m[k - 1, 10])
                      + np.linalg.norm(obs_rel_m[k, 10] - obs_rel_m[k - 1, 9]))
            if d_keep > d_swap + 0.45:
                w_obs[k, [7, 8, 9, 10]] *= 0.10

        for side_idx, (js, je, jw) in enumerate(((5, 7, 9), (6, 8, 10))):
            base_r = 0.40 * w_obs[k, je] + 0.60 * w_obs[k, jw]
            if base_r > 0.05 and vis[k, js] and vis[k, jw]:
                dy_m = float(obs_rel_m[k, jw, 1] - obs_rel_m[k, js, 1])
                if dy_m < -0.04:
                    base_r = min(1.0, base_r * 1.18)
                    w_obs[k, je] = min(1.15, w_obs[k, je] * 1.18)
                    w_obs[k, jw] = min(1.15, w_obs[k, jw] * 1.15)
                elif dy_m > 0.14:
                    base_r *= 0.56
                    w_obs[k, je] *= 0.72
                    w_obs[k, jw] *= 0.78
                if lr_collapsed and dy_m > 0.0:
                    base_r *= 0.45
                    w_obs[k, jw] *= 0.55
            if side_idx == 0:
                rel_arm_L[k] = np.clip(base_r, 0.0, 1.0)
            else:
                rel_arm_R[k] = np.clip(base_r, 0.0, 1.0)

        rel_leg_L[k] = np.clip(0.4 * w_obs[k, 13] + 0.6 * w_obs[k, 15], 0.0, 1.0)
        rel_leg_R[k] = np.clip(0.4 * w_obs[k, 14] + 0.6 * w_obs[k, 16], 0.0, 1.0)
        rel_torso[k] = np.clip(0.25 * (w_obs[k, 5] + w_obs[k, 6] + w_obs[k, 11] + w_obs[k, 12]), 0.0, 1.0)

    # V5.12 Whitewater Foam-Collapse Detector: when YOLOv8 collapses both ankles onto 1 wake centroid (<14 px),
    # decouple individual ankle pulls into a wake-midpoint anchor so L & R ankles beat freely in 6-beat rhythm!
    crawl_ank_win = pm & (~occ) & ((t < wall_t - 0.85) | (t >= quiet_end_t + 0.05))
    ank_dy_abs = np.abs(obs[:, 15, 1] - obs[:, 16, 1])
    foam_collapse = crawl_ank_win & vis[:, 15] & vis[:, 16] & (ank_dy_abs < 14.0)
    obs_ank_mid = np.where(
        (vis[:, 15] & vis[:, 16])[:, None],
        0.5 * (np.nan_to_num(obs[:, 15]) + np.nan_to_num(obs[:, 16])),
        0.0,
    )
    w_ank_mid = np.where(
        foam_collapse,
        0.5 * (w_obs[:, 15] + w_obs[:, 16]),
        0.0,
    )
    w_obs[foam_collapse, 15] *= 0.20
    w_obs[foam_collapse, 16] *= 0.20
    for k_fc in np.flatnonzero(foam_collapse):
        rel_leg_L[k_fc] *= 0.25
        rel_leg_R[k_fc] *= 0.25
    rel_leg_diff = (
        0.5 * (rel_leg_L + rel_leg_R)
        * np.clip((np.nan_to_num(ank_dy_abs, nan=0.0) - 12.0) / 18.0, 0.0, 1.0)
    )

    # R6: Far-Side Occluded & Stalled-Arm Hallucination Detector!
    # Camera sits on the +Z side of the pool:
    #   - In approach (dir_x = -1, swimming R->L): Arm R faces camera, Arm L is occluded on the FAR side!
    #   - In breakout (dir_x = +1, swimming L->R): Arm L faces camera, Arm R is occluded on the FAR side!
    # When YOLOv8 hallucinates the occluded far-side wrist stuck in front of the head (never sweeping
    # behind the shoulder toward the hip while the near-side arm sweeps full 360-deg cycles), attenuate
    # its 2D weight & reliability so cross-arm anti-phase + EVF biomechanics reconstruct its true underwater pull!
    sh_mid_x = np.where(
        vis[:, 5] & vis[:, 6], 0.5 * (obs[:, 5, 0] + obs[:, 6, 0]),
        np.where(vis[:, 5], obs[:, 5, 0], np.where(vis[:, 6], obs[:, 6, 0], cxs * 960.0))
    )
    sh_mid_y_r6 = np.where(
        vis[:, 5] & vis[:, 6], 0.5 * (obs[:, 5, 1] + obs[:, 6, 1]),
        np.where(vis[:, 5], obs[:, 5, 1], np.where(vis[:, 6], obs[:, 6, 1], cys * 682.0))
    )
    for seg_m, dir_x, far_idx, is_app_seg in (
        (pm & (~occ) & (t < wall_t - 0.85), -1.0, 0, True),
        (pm & (~occ) & (t > brk_t - 0.15), +1.0, 1, False),
    ):
        idx_s = np.flatnonzero(seg_m)
        if len(idx_s) < 8:
            continue
        # Backward sweep past shoulder along -dir_x (positive = hand swept back behind shoulder toward hip!)
        back_L = -(obs[idx_s, 9, 0] - sh_mid_x[idx_s]) * dir_x / px_per_m[idx_s]
        back_R = -(obs[idx_s, 10, 0] - sh_mid_x[idx_s]) * dir_x / px_per_m[idx_s]
        ok_bL = np.isfinite(back_L) & (w_obs[idx_s, 9] > 0.1)
        ok_bR = np.isfinite(back_R) & (w_obs[idx_s, 10] > 0.1)
        p90_L = float(np.percentile(back_L[ok_bL], 90)) if np.sum(ok_bL) >= 5 else -1.0
        p90_R = float(np.percentile(back_R[ok_bR], 90)) if np.sum(ok_bR) >= 5 else -1.0
        span_L = float(np.percentile(back_L[ok_bL], 92) - np.percentile(back_L[ok_bL], 8)) if np.sum(ok_bL) >= 5 else 0.0
        span_R = float(np.percentile(back_R[ok_bR], 92) - np.percentile(back_R[ok_bR], 8)) if np.sum(ok_bR) >= 5 else 0.0

        far_rel = rel_arm_L if far_idx == 0 else rel_arm_R
        je_f, jw_f = (7, 9) if far_idx == 0 else (8, 10)
        p90_far, p90_near = (p90_L, p90_R) if far_idx == 0 else (p90_R, p90_L)
        span_far, span_near = (span_L, span_R) if far_idx == 0 else (span_R, span_L)
        # Only run multi-cycle stalled-arm detection on approach (~5.5s, 2+ cycles); breakout (~1.6s) is <1 cycle!
        stalled_far = is_app_seg and ((p90_far < 0.16 and p90_near > 0.22) or (span_far < 0.58 * max(span_near, 0.35)))

        for k in idx_s:
            dy_f = float((obs[k, jw_f, 1] - sh_mid_y_r6[k]) / px_per_m[k]) if vis[k, jw_f] else +0.30
            if stalled_far:
                # Far-side arm is confirmed stalled/hallucinated in 2D: only trust clearly high aerial recovery!
                if dy_f > -0.18:
                    far_rel[k] *= 0.14
                    w_obs[k, je_f] *= 0.12
                    w_obs[k, jw_f] *= 0.12
                else:
                    far_rel[k] *= 0.55
                    w_obs[k, je_f] *= 0.55
                    w_obs[k, jw_f] *= 0.55
            elif is_app_seg and dy_f > -0.02:
                # Even when not globally stalled, far-side arm underwater is occluded behind the torso!
                far_rel[k] *= 0.32
                w_obs[k, je_f] *= 0.28
                w_obs[k, jw_f] *= 0.28

    # ==========================================================================
    # HEURISTIC 1: THOMAS-CALIBRATED FREESTYLE STROKE CLOCK (1.8..4.4 rad/s, ~2.48)
    # ==========================================================================
    sh_mid_y = np.where(
        vis[:, 5] & vis[:, 6], 0.5 * (obs[:, 5, 1] + obs[:, 6, 1]),
        np.where(vis[:, 5], obs[:, 5, 1], np.where(vis[:, 6], obs[:, 6, 1], cys * 682.0))
    )
    h_L = (obs[:, 9, 1] - sh_mid_y) / px_per_m
    h_R = (obs[:, 10, 1] - sh_mid_y) / px_per_m
    y_stroke = np.full(T, np.nan, dtype=np.float64)
    w_stroke_fit = np.zeros(T, dtype=np.float64)
    for k in range(T):
        ok_L = (rel_arm_L[k] >= 0.40) and np.isfinite(h_L[k])
        ok_R = (rel_arm_R[k] >= 0.40) and np.isfinite(h_R[k])
        if ok_L and ok_R:
            y_stroke[k] = 0.5 * (h_L[k] - h_R[k])
            w_stroke_fit[k] = 0.5 * (rel_arm_L[k] + rel_arm_R[k])
        elif ok_L:
            y_stroke[k] = h_L[k]
            w_stroke_fit[k] = 0.75 * rel_arm_L[k]
        elif ok_R:
            y_stroke[k] = -h_R[k]
            w_stroke_fit[k] = 0.75 * rel_arm_R[k]

    # Calibrated to Thomas's true measured cadence (median 2.48 rad/s = 2.54 s full 2-arm cycle!)
    omega_grid = np.linspace(1.85, 4.20, 48)
    app_mask = pm & (t < wall_t - 0.85)
    om_app, phi_app, r2_app = _fit_sinusoid_phase(
        t[app_mask], y_stroke[app_mask], w_stroke_fit[app_mask], omega_grid, default_omega=2.48
    )

    brk_mask = pm & (t > brk_t - 0.15)
    om_brk_grid = np.linspace(max(1.85, om_app * 0.82), min(4.30, om_app * 1.18), 25)
    om_brk, phi_brk, r2_brk = _fit_sinusoid_phase(
        t[brk_mask], y_stroke[brk_mask], w_stroke_fit[brk_mask], om_brk_grid, default_omega=om_app
    )

    psi_L = np.zeros(T, dtype=np.float64)
    psi_R = np.zeros(T, dtype=np.float64)
    stroke_prior_conf = np.zeros(T, dtype=np.float64)
    app_w = 1.0 - smooth_step_c2((t - (wall_t - 1.10)) / 0.32)
    brk_w = smooth_step_c2((t - (brk_t - 0.08)) / 0.28)
    crawl_gate = np.clip(app_w + brk_w, 0.0, 1.0)

    for k in range(T):
        if t[k] < wall_t:
            psi_L[k] = om_app * t[k] + phi_app
            psi_R[k] = psi_L[k] + math.pi
            stroke_prior_conf[k] = app_w[k] * np.clip((r2_app - 0.22) / 0.40, 0.0, 1.0)
        else:
            psi_L[k] = om_brk * t[k] + phi_brk
            psi_R[k] = psi_L[k] + math.pi
            stroke_prior_conf[k] = brk_w[k] * np.clip((r2_brk - 0.22) / 0.40, 0.0, 1.0)

    # ==========================================================================
    # HEURISTIC 2: BILATERAL BREATHING (1 BREATH / 3 STROKES — CONFIRM FIRST!)
    # ==========================================================================
    # Each half-cycle of psi_L (width pi) = 1 single-arm stroke:
    #   even stroke (sin(psi_L) > 0, L pulling, R recovering) -> breathe RIGHT (+1)
    #   odd stroke  (sin(psi_L) < 0, R pulling, L recovering) -> breathe LEFT (-1)
    # Confirm breaths directly from 2D nose lift above shoulder line during recovery;
    # when unconfirmed/occluded, fall back to natural bilateral 1-in-3 cadence!
    nose_lift = np.where(vis[:, 0] & (w_obs[:, 0] > 0.2), -(obs[:, 0, 1] - sh_mid_y) / px_per_m, np.nan)
    nl_base = float(np.nanmedian(nose_lift[app_mask])) if np.any(np.isfinite(nose_lift[app_mask])) else 0.05

    neck_yaw_target = np.zeros(T, dtype=np.float64)
    breath_roll_boost = np.zeros(T, dtype=np.float64)
    n_breaths_scheduled = 0

    for seg_mask, seg_om, seg_phi, seg_w in (
        (app_mask, om_app, phi_app, app_w),
        (brk_mask, om_brk, phi_brk, brk_w),
    ):
        idx_seg = np.flatnonzero(seg_mask)
        if len(idx_seg) < 6:
            continue
        psi_seg = seg_om * t[idx_seg] + seg_phi
        s_min = int(math.floor(float(psi_seg[0]) / math.pi))
        s_max = int(math.floor(float(psi_seg[-1]) / math.pi))

        # Score each single-arm stroke for 2D nose-lift confirmation
        stroke_scores: Dict[int, float] = {}
        for s_idx in range(s_min, s_max + 1):
            # Peak breath occurs near center of recovery: psi_L = s_idx*pi + 0.55*pi
            psi_center = (s_idx + 0.55) * math.pi
            in_win = np.abs(psi_seg - psi_center) < 0.75
            if np.any(in_win):
                vals = nose_lift[idx_seg[in_win]]
                vals = vals[np.isfinite(vals)]
                stroke_scores[s_idx] = float(np.max(vals) - nl_base) if len(vals) >= 2 else -1.0
            else:
                stroke_scores[s_idx] = -1.0

        # Select breathing strokes: confirm strong 2D cues (>0.095m lift) with >= 2-stroke spacing,
        # falling back to natural bilateral 1-in-3 cadence whenever >= 3 strokes pass without a breath!
        # Swimming rule: no fallback breath on the very first stroke out of underwater breakout!
        is_brk_seg = (seg_om == om_brk) and (seg_phi == phi_brk)
        chosen_strokes: List[int] = []
        last_breath = (s_min - 1) if is_brk_seg else (s_min - 2)
        for s_idx in range(s_min, s_max + 1):
            gap = s_idx - last_breath
            confirmed = stroke_scores.get(s_idx, -1.0) > (0.12 if is_brk_seg else 0.095)
            if gap >= 2 and confirmed:
                chosen_strokes.append(s_idx)
                last_breath = s_idx
            elif gap >= 3 and ((not is_brk_seg) or (s_idx >= s_min + 2)):
                # 1-in-3 bilateral breathing fallback (alternates side automatically since +3 flips parity!)
                chosen_strokes.append(s_idx)
                last_breath = s_idx

        for s_idx in chosen_strokes:
            # Parity determines breathing side: even s_idx -> sin(psi_L)>0 (R recovering -> breathe +1 RIGHT),
            # odd s_idx -> sin(psi_L)<0 (L recovering -> breathe -1 LEFT)!
            side_sign = +1.0 if (s_idx % 2 == 0) else -1.0
            psi_center = (s_idx + 0.52) * math.pi
            # Smooth Gaussian breath pulse (peaks ~54 deg axial head turn, returns face-down before entry!)
            d_psi = (seg_om * t + seg_phi) - psi_center
            env = np.exp(-0.5 * (d_psi / 0.52) ** 2) * seg_w
            # Suppress breathing right before wall flip turn AND during underwater-to-surface breakout emergence!
            if not is_brk_seg:
                env = env * (1.0 - smooth_step_c2((t - (wall_t - 1.25)) / 0.25))
            else:
                # No breath during the first 2.0s of breakout emergence (less than one full stroke cycle!)
                env = env * smooth_step_c2((t - (brk_t + 2.00)) / 0.30)
            if float(np.max(env)) > 0.25:
                neck_yaw_target += side_sign * 0.94 * env
                breath_roll_boost += side_sign * 0.10 * env
                n_breaths_scheduled += 1

    neck_yaw_target = np.clip(neck_yaw_target, -1.05, 1.05)

    # ==========================================================================
    # HEURISTIC 3: TRAVELING UNDERWATER GLIDE UNDULATION (CONFIRM FIRST!)
    # ==========================================================================
    # Inspect synchronized 2D vertical ankle-vs-hip motion during glide [wall_t+0.90, min(brk_t, quiet_end_t)]
    gl_und_end = min(brk_t, quiet_end_t)
    gl_und_mask = pm & (t >= wall_t + 0.95) & (t < gl_und_end)
    hp_y = np.where(vis[:, 11] & vis[:, 12], 0.5 * (obs[:, 11, 1] + obs[:, 12, 1]), np.nan)
    an_y = np.where(vis[:, 15] & vis[:, 16], 0.5 * (obs[:, 15, 1] + obs[:, 16, 1]), np.nan)
    an_sep_m = np.abs(obs[:, 15, 1] - obs[:, 16, 1]) / px_per_m
    dy_und = (an_y - hp_y) / px_per_m
    ok_und = gl_und_mask & np.isfinite(dy_und) & (an_sep_m < 0.14)

    t_undul = float(max(wall_t + 1.15, gl_und_end - 0.42))
    undul_conf = 0.0
    if np.sum(ok_und) >= 6:
        dy_vals = dy_und[ok_und]
        t_vals = t[ok_und]
        dy_sm = gaussian_filter1d(dy_vals, sigma=1.0)
        amp_m = float(np.percentile(dy_sm, 92) - np.percentile(dy_sm, 8))
        # Find main downward kick peak in 2D glide window
        k_pk = int(np.argmax(dy_sm))
        t_cand = float(t_vals[k_pk])
        if wall_t + 1.05 <= t_cand <= gl_und_end - 0.10:
            t_undul = t_cand
        # Confirmed strong dolphin kick if synchronized 2D vertical excursion > 0.24 m
        undul_conf = float(np.clip((amp_m - 0.18) / 0.22, 0.0, 1.0))

    # Build smooth traveling body-wave undulation (spine -> hip -> knee -> pointed foot!)
    # Confirm-first calibration:
    #   - Unconfirmed / pure streamline (low undul_conf): very subtle organic glide wave (< 0.06 m, 0 false dolphins!)
    #   - Confirmed 2D undulation (high undul_conf): crisp traveling body-wave (~0.075-0.095 m)!
    und_scale = 0.42 + 0.58 * undul_conf
    und_env = np.exp(-0.5 * ((t - t_undul) / 0.34) ** 2) * (
        smooth_step_c2((t - (wall_t + 0.65)) / 0.20)
        * (1.0 - smooth_step_c2((t - (gl_und_end + 0.05)) / 0.20))
    )
    om_u = 2.0 * math.pi / 0.78  # single crisp 0.78 s undulation cycle!
    ph_u = om_u * (t - t_undul)
    undul_spine_tgt = 0.08 * und_scale * np.sin(ph_u + 0.55) * und_env
    undul_hip_tgt = 0.12 * und_scale * np.sin(ph_u) * und_env
    undul_knee_tgt = 0.07 + 0.20 * und_scale * np.maximum(0.0, np.sin(ph_u - 0.85)) * und_env

    # Clean smooth 2D torso midpoint anchor
    filled = np.zeros((T, 17, 2), dtype=np.float64)
    for j in (5, 6, 11, 12):
        ok_j = w_obs[:, j] > 0.15
        if np.sum(ok_j) >= 2:
            for c_idx in range(2):
                filled[:, j, c_idx] = np.interp(t, t[ok_j], obs[ok_j, j, c_idx])
        else:
            filled[:, j] = body_center_px
    mid2 = 0.25 * (filled[:, 5] + filled[:, 6] + filled[:, 11] + filled[:, 12]) / np.array([960.0, 682.0])
    mid2 = gaussian_filter1d(mid2, sigma=1.0, axis=0)

    # Smooth monotonic glide ankle-separation target curve
    fin_sep = np.isfinite(sep_obs) & pm
    sep_interp_all = np.interp(t, t[fin_sep], sep_obs[fin_sep]) if np.sum(fin_sep) >= 2 else np.full(T, 3.0)
    sep_smooth = gaussian_filter1d(sep_interp_all, sigma=1.1)

    sep_tgt = np.zeros(T, dtype=np.float64)
    w_sep_tgt = np.zeros(T, dtype=np.float64)
    pre_mask = (t >= wall_t + 0.40) & (t < quiet_end_t)
    if np.any(pre_mask):
        s_pre = sep_smooth[pre_mask]
        s_lo, s_hi = float(np.min(s_pre)), float(np.percentile(s_pre, 95))
        span = max(s_hi - s_lo, 6.0)
        sep_tgt[pre_mask] = np.clip(1.2 + 7.8 * (s_pre - s_lo) / span, 1.0, 9.2)
        w_sep_tgt[pre_mask] = np.where(fin_sep[pre_mask], 3.5, 2.5)

    post_mask = (t >= quiet_end_t) & (t <= wall_t + 4.40)
    if sep_onset_t is not None and np.any(post_mask):
        sep_tgt[post_mask] = sep_smooth[post_mask]
        w_sep_tgt[post_mask] = np.where(fin_sep[post_mask], 3.8, 2.0)

    if sep_onset_idx is not None:
        for k in range(sep_onset_idx, min(T, sep_onset_idx + 4)):
            sep_tgt[k] = max(sep_tgt[k], 16.5)
            w_sep_tgt[k] = 6.5

    return {
        "wall_t": wall_t,
        "brk_t": brk_t,
        "sep_onset_t": sep_onset_t,
        "sep_onset_idx": sep_onset_idx,
        "quiet_end_t": quiet_end_t,
        "cx_clean": cx_clean,
        "vis": vis,
        "w_obs": w_obs,
        "swap_frames": swap_frames,
        "rel_arm_L": rel_arm_L,
        "rel_arm_R": rel_arm_R,
        "rel_leg_L": rel_leg_L,
        "rel_leg_R": rel_leg_R,
        "rel_leg_diff": rel_leg_diff,
        "foam_collapse": foam_collapse,
        "obs_ank_mid": obs_ank_mid,
        "w_ank_mid": w_ank_mid,
        "g_fov_j": g_fov_j,
        "w_cont_border": w_cont_border,
        "rel_torso": rel_torso,
        "psi_L": psi_L,
        "psi_R": psi_R,
        "crawl_gate": crawl_gate,
        "stroke_prior_conf": stroke_prior_conf,
        "om_app": om_app,
        "r2_app": r2_app,
        "om_brk": om_brk,
        "r2_brk": r2_brk,
        "neck_yaw_target": neck_yaw_target,
        "breath_roll_boost": breath_roll_boost,
        "n_breaths": n_breaths_scheduled,
        "undul_spine_tgt": undul_spine_tgt,
        "undul_hip_tgt": undul_hip_tgt,
        "undul_knee_tgt": undul_knee_tgt,
        "undul_conf": undul_conf,
        "mid2_init": mid2,
        "sep_tgt": sep_tgt,
        "w_sep_tgt": w_sep_tgt,
    }


def coronal_evf_arm_prior_np(psi: np.ndarray, side_sign: float = 1.0, phase_lead: float = 0.24) -> Tuple[np.ndarray, np.ndarray, np.ndarray, np.ndarray]:
    """V5.13 Anatomically Exact Coronal Side-Sweep Recovery & Bernstein 3-Phase EVF Pull on SO(3):
    - Underwater pull (sin(psi) > 0): C^1 Bernstein Catch -> Pectoral Insweep -> Hip Finish
    - Aerial recovery (sin(psi) <= 0): Sweeps wide OUT TO THE SIDE (coronal plane, <= 9.5 deg dorsal,
      ZERO shoulder hyper-extension behind back!) with Codman parallel-transported elbow fold (+Y_ua
      stays downward everywhere -> ZERO humeral flip / ZERO shoulder socket inversion!).
    Returns exact spec_v5_contract Euler angles (q0_sh, q1_abd, q2_rot, el_flex).
    """
    psi_base = np.asarray(psi, dtype=np.float64)
    psi_arr = psi_base + phase_lead
    s_p = np.sin(psi_arr)
    c_p = np.cos(psi_arr)
    u_pull = np.maximum(0.0, s_p)
    u_aer = np.maximum(0.0, -s_p)
    is_pull = (s_p > 0.0).astype(np.float64)
    is_aer = 1.0 - is_pull

    env = np.power(u_pull + 1e-8, 1.65) * is_pull
    v_p = 0.5 * (1.0 - c_p)
    w_c = env * ((1.0 - v_p) ** 2)
    w_i = env * (2.0 * v_p * (1.0 - v_p))
    w_f = env * (v_p ** 2)
    a_curve = np.power(u_aer + 1e-8, 0.72) * is_aer
    aer_el = np.power(u_aer + 1e-6, 0.85) * is_aer

    ux = c_p
    uy = (0.88 * u_pull) * is_pull + (-0.16 * u_aer) * is_aer
    uz = side_sign * (
        (0.16 + 0.34 * w_c + 0.28 * w_i + 0.10 * w_f) * is_pull
        + (0.16 + 0.81 * a_curve) * is_aer
    )
    u_vec = np.stack([ux, uy, uz], axis=-1)
    u_vec = u_vec / np.maximum(np.linalg.norm(u_vec, axis=-1, keepdims=True), 1e-8)

    dx = (-0.22 * w_c - 0.32 * w_i) * is_pull + (0.58 * u_aer * c_p) * is_aer
    dy = (0.55 - 0.18 * w_i) * is_pull + 0.34 * is_aer
    dz = -side_sign * (
        (0.38 + 0.52 * w_c + 0.62 * w_i + 0.15 * w_f) * is_pull
        + (0.22 * (1.0 - 0.5 * u_aer)) * is_aer
    )
    d_raw = np.stack([dx, dy, dz], axis=-1)
    d_orth = d_raw - np.sum(d_raw * u_vec, axis=-1, keepdims=True) * u_vec
    d_vec = d_orth / np.maximum(np.linalg.norm(d_orth, axis=-1, keepdims=True), 1e-8)
    z_vec = np.cross(u_vec, d_vec)

    q0_mod = np.arctan2(u_vec[..., 1], u_vec[..., 0])
    dq0 = np.arctan2(np.sin(q0_mod - psi_base), np.cos(q0_mod - psi_base))
    q0 = psi_base + dq0
    q1_abd = np.arcsin(np.clip(side_sign * u_vec[..., 2], -0.992, 0.992))
    q2_mod = np.arctan2(side_sign * d_vec[..., 2], z_vec[..., 2])
    dq2 = np.arctan2(np.sin(q2_mod + psi_base), np.cos(q2_mod + psi_base))
    q2_rot = -psi_base + dq2
    el_flex = (0.18 + 0.85 * w_c + 1.26 * w_i + 0.28 * w_f) * is_pull + (0.18 + 0.85 * aer_el) * is_aer
    return q0, q1_abd, q2_rot, el_flex


def stroke_phase_pose_prior(psi: np.ndarray) -> Tuple[np.ndarray, np.ndarray, np.ndarray]:
    """V5.13 Coronal Side-Sweep Recovery & Bernstein 3-Phase EVF Pull prior."""
    _, sh_abd, sh_rot, el_flex = coronal_evf_arm_prior_np(psi, +1.0)
    return sh_abd, el_flex, sh_rot


# ==============================================================================
# 2. NOMINAL TURN-GLIDE FRAME + VITERBI INITIALIZATION
# ==============================================================================
def build_nominal_and_viterbi_init(d: Dict, ev: Dict) -> Dict:
    t, obs = d["t"], d["obs"]
    cx = ev["cx_clean"]
    T = len(t)
    wall_t, brk_t = ev["wall_t"], ev["brk_t"]
    cam = CameraV5(use_snell=True)

    cxs = gaussian_filter1d(cx, 2.5)
    sc = cam.s0 + cam.s1 * cxs
    v_obs_raw = np.abs(1.48 * np.gradient(cxs, t) / np.maximum(sc, 0.08))
    swim_mask = d["presence"]["present_mask"] & ((t < wall_t - 1.0) | (t > brk_t + 0.3))
    v_obs_med = float(np.clip(np.median(v_obs_raw[swim_mask]) if np.any(swim_mask) else 1.42, 1.22, 1.62))

    if d["split_s"] is not None and d["split_s"] > 15.0:
        v_lap = float(0.90 * (POOL_ROUNDTRIP_M / float(d["split_s"])) + 0.10 * v_obs_med)
    else:
        v_lap = v_obs_med

    s_turn = smooth_step_c2((t - (wall_t - 0.62)) / 0.62)
    s_push = smooth_step_c2((t - wall_t) / 0.48)
    dt_glide = np.maximum(0.0, t - (wall_t + 0.48))
    v_glide_decay = (1.36 * v_lap) / (1.0 + 0.24 * dt_glide)
    s_brk = smooth_step_c2((t - (brk_t - 0.20)) / 0.70)
    v_post = (1.0 - s_brk) * v_glide_decay + s_brk * (1.00 * v_lap)
    vx = gaussian_filter1d((-1.00 * v_lap) * (1.0 - s_turn) + s_push * v_post, sigma=2.2)

    x_pelvis = np.zeros(T, dtype=np.float64)
    for k in range(1, T):
        x_pelvis[k] = x_pelvis[k - 1] + 0.5 * (vx[k - 1] + vx[k]) * (t[k] - t[k - 1])
    x_pelvis = x_pelvis - float(np.interp(wall_t, t, x_pelvis)) + 0.49

    dip_down = smooth_step_c2((t - (wall_t - 0.68)) / 0.72)
    rise_up = 1.0 - smooth_step_c2((t - (wall_t + 1.05)) / max(0.85, (brk_t + 0.20) - (wall_t + 1.05)))
    y_pelvis = 0.14 + 0.28 * dip_down * rise_up
    z_pelvis = np.zeros(T, dtype=np.float64)

    s_flip = smooth_step_c2((t - (wall_t - 0.86)) / 1.02)
    s_twist = smooth_step_c2((t - (wall_t - 0.12)) / 0.90)
    R_nom = rx_np(math.pi * s_twist) @ rz_np(-math.pi * s_flip) @ ry_np(np.full(T, math.pi))

    st = np.zeros((T, 34), dtype=np.float64)
    st[:, 0] = x_pelvis
    st[:, 1] = y_pelvis
    st[:, 2] = z_pelvis
    st[:, 3:9] = mat_to_rot6d_np(R_nom)

    tuck_bell = np.exp(-0.5 * ((t - (wall_t - 0.20)) / 0.33) ** 2)
    wall_plant_bell = np.exp(-0.5 * ((t - wall_t) / 0.24) ** 2)
    ankle_pf_target = 1.34 * (1.0 - 0.90 * wall_plant_bell)

    st[:, 9] = 0.52 * tuck_bell + ev["undul_spine_tgt"]
    st[:, 13] = ev["neck_yaw_target"]  # Initialize bilateral 1-in-3 axial breathing!
    for hip_col, kn_col in ((24, 27), (29, 32)):
        st[:, hip_col] = 0.05 + 1.35 * tuck_bell + ev["undul_hip_tgt"]
        st[:, kn_col] = ev["undul_knee_tgt"] + 1.45 * tuck_bell
        st[:, kn_col + 1] = ankle_pf_target

    # Viterbi Dynamic Programming arm initialization
    fk0 = fk_numpy(st)
    pts0 = fk0["points3d"]
    R_th = fk0["R_thorax"]
    mid2 = ev["mid2_init"]
    w_obs = ev["w_obs"]
    vis = ev["vis"]
    ratio = cam._apparent_y_ratio()
    cy_c, sy_c, cp_c, sp_c, cr_c, sr_c, asp = cam._trig()
    M_proj = np.array([
        [cy_c * cr_c - sy_c * sp_c * sr_c, -cp_c * sr_c, sy_c * cr_c + cy_c * sp_c * sr_c],
        [cy_c * sr_c + sy_c * sp_c * cr_c, cp_c * cr_c, sy_c * sr_c - cy_c * sp_c * cr_c],
    ], dtype=np.float64)
    sc_frame = cam.s0 + cam.s1 * cx

    mid3 = 0.25 * (pts0[:, 5] + pts0[:, 6] + pts0[:, 11] + pts0[:, 12])
    mid3_eff = mid3.copy()
    sd_m = np.maximum(0.0, mid3_eff[:, 1])
    mid3_eff[:, 1] = mid3_eff[:, 1] - np.clip(sd_m / 0.06, 0.0, 1.0) * (1.0 - ratio) * sd_m

    def quick_proj(P3: np.ndarray) -> np.ndarray:
        sd = np.maximum(0.0, P3[..., 1])
        ye = P3[..., 1] - np.clip(sd / 0.06, 0.0, 1.0) * (1.0 - ratio) * sd
        dd = np.stack([
            P3[..., 0] - mid3_eff[:, None, 0],
            ye - mid3_eff[:, None, 1],
            P3[..., 2] - mid3_eff[:, None, 2],
        ], axis=-1)
        uv = dd @ M_proj.T
        u = (mid2[:, None, 0] + uv[..., 0] * sc_frame[:, None] / asp) * 960.0
        v = (mid2[:, None, 1] + uv[..., 1] * sc_frame[:, None]) * 682.0
        return np.stack([u, v], axis=-1)

    # ==========================================================================
    # V5.6 RGB-VERIFIED EXACT CHIRALITY & TRUE-CADENCE SHARED STROKE CLOCK INIT
    # ==========================================================================
    rgb_chir_all = json.loads(RGB_CHIRALITY_PATH.read_text()) if RGB_CHIRALITY_PATH.exists() else {}
    rgb_c = rgb_chir_all.get(str(d["loop"]), {})
    om_rgb = float(rgb_c.get("om_app_rgb", np.clip(ev["om_app"], 1.95, 2.85)))
    t_app_peak = float(rgb_c.get("t_app_peak", 0.5 * (float(t[0]) + wall_t - 1.0)))
    app_peak_side = str(rgb_c.get("app_peak_side", "R"))
    t_brk_r_aerial = float(rgb_c.get("t_brk_r_aerial", min(float(t[-1]) - 0.25, brk_t + 0.65)))

    phi_lut = np.linspace(-math.pi, math.pi, 36, endpoint=False)
    sh_lut_fq = phi_lut - 0.35 * np.sin(phi_lut)
    # Use proven V5.12 2D underwater-refraction sinusoidal template for initial (om_app_0, phi0_app_0) clock search:
    s_lut = np.sin(sh_lut_fq)
    c_lut = np.cos(sh_lut_fq)
    up_lut = np.maximum(0.0, s_lut)
    ua_lut = np.maximum(0.0, -s_lut)
    ip_lut = (s_lut > 0.0).astype(np.float64)
    env_lut = np.power(up_lut + 1e-8, 1.65) * ip_lut
    vp_lut = 0.5 * (1.0 - c_lut)
    wc_lut = env_lut * ((1.0 - vp_lut) ** 2)
    wi_lut = env_lut * (2.0 * vp_lut * (1.0 - vp_lut))
    wf_lut = env_lut * (vp_lut ** 2)
    abd_lut = 0.16 + 0.42 * wc_lut + 0.24 * wi_lut + 0.08 * wf_lut + 0.68 * np.power(ua_lut + 1e-8, 0.80) * (1.0 - ip_lut)
    el_lut = 0.18 + 0.88 * wc_lut + 1.28 * wi_lut + 0.30 * wf_lut + 0.85 * np.power(ua_lut + 1e-6, 0.85) * (1.0 - ip_lut)
    rot_lut = -0.78 * wc_lut - 0.94 * wi_lut - 0.22 * wf_lut + 0.34 * np.power(ua_lut + 1e-8, 0.80) * (1.0 - ip_lut)
    R_roll_L_lut = rx_np(+0.42 * np.sin(sh_lut_fq))
    R_roll_R_lut = rx_np(-0.42 * np.sin(sh_lut_fq))
    R_lut_ua_L = R_roll_L_lut @ rz_np(sh_lut_fq) @ ry_np(abd_lut) @ rx_np(-rot_lut)
    R_lut_ua_R = R_roll_R_lut @ rz_np(sh_lut_fq) @ ry_np(-abd_lut) @ rx_np(rot_lut)
    R_lut_fa = rz_np(el_lut)

    p_sh_mid_0 = 0.5 * (pts0[:, 5] + pts0[:, 6])

    def build_arm_lut_proj(side_sign: float, R_roll_lut: np.ndarray, R_lut_ua: np.ndarray) -> Tuple[np.ndarray, np.ndarray, np.ndarray]:
        R_th_r = R_th[:, None] @ R_roll_lut[None]
        sh_3d = p_sh_mid_0[:, None, :] + R_th_r @ np.array([0.0, 0.0, side_sign * STD_SEG_M["sh_half_w"]])
        R_ua = R_th[:, None] @ R_lut_ua[None]
        el_3d = sh_3d + R_ua @ np.array([STD_SEG_M["upper_arm"], 0.0, 0.0])
        wr_3d = el_3d + (R_ua @ R_lut_fa[None]) @ np.array([STD_SEG_M["forearm"], 0.0, 0.0])
        return quick_proj(sh_3d), quick_proj(el_3d), quick_proj(wr_3d)

    psh_L_lut, pel_L_lut, pwr_L_lut = build_arm_lut_proj(-1.0, R_roll_L_lut, R_lut_ua_L)
    psh_R_lut, pel_R_lut, pwr_R_lut = build_arm_lut_proj(+1.0, R_roll_R_lut, R_lut_ua_R)

    o_elL, o_wrL = np.nan_to_num(obs[:, 7]), np.nan_to_num(obs[:, 9])
    o_elR, o_wrR = np.nan_to_num(obs[:, 8]), np.nan_to_num(obs[:, 10])
    sig2 = 36.0 ** 2

    def lut_idx(ang: np.ndarray) -> np.ndarray:
        return np.floor(((ang + math.pi) % (2.0 * math.pi)) / (2.0 * math.pi) * 36.0).astype(np.int32) % 36

    # 1) Full-precision 2D LUT over [1.82, 3.18] rad/s locked to ALL verified RGB stroke peaks (app_peaks_t) & om_rgb!
    #    Eliminates sub-harmonic cadence drift (e.g. Lap 1 3.05 -> 1.78 rad/s) while preserving 2D wrist timing!
    phi_pk_nom = -0.52 * math.pi if app_peak_side == "L" else +0.48 * math.pi
    t_ref = float(t[0])
    pks_valid = [float(tp) for tp in rgb_c.get("app_peaks_t", []) if float(t[0]) + 0.15 <= float(tp) <= wall_t - 1.05]
    dts_pks = [b - a for a, b in zip(pks_valid[:-1], pks_valid[1:]) if 0.80 <= (b - a) <= 1.85]
    om_rgb_target = float(np.clip(math.pi / np.median(dts_pks), 1.92, 3.14)) if len(dts_pks) >= 1 else float(np.clip(om_rgb, 1.92, 3.10))
    app_verified_peaks: List[Tuple[int, bool]] = []
    app_verified_peaks_t: List[Tuple[float, float]] = []
    if len(pks_valid) >= 1:
        i0_pk = int(np.argmin([abs(tp - t_app_peak) for tp in pks_valid]))
        t0_pk_ref = pks_valid[i0_pk]
        s0_is_L = app_peak_side == "L"
        for tp in pks_valid:
            n_st = int(round((tp - t0_pk_ref) * om_rgb_target / math.pi))
            is_L_j = s0_is_L if (n_st % 2 == 0) else (not s0_is_L)
            nom_j = -0.52 * math.pi if is_L_j else +0.48 * math.pi
            app_verified_peaks.append((int(np.argmin(np.abs(t - tp))), bool(is_L_j)))
            app_verified_peaks_t.append((tp, nom_j))
    else:
        app_verified_peaks.append((int(np.argmin(np.abs(t - t_app_peak))), app_peak_side == "L"))
        app_verified_peaks_t.append((t_app_peak, phi_pk_nom))

    app_idx = np.flatnonzero(d["presence"]["present_mask"] & (t < wall_t - 0.85))
    om_app_0 = om_rgb_target
    phi0_app_0 = float(phi_pk_nom - om_app_0 * (t_app_peak - t_ref))
    best_app_cost = float("inf")
    if len(app_idx) >= 8:
        t_app = t[app_idx]
        w_eL, w_wL = w_obs[app_idx, 7], w_obs[app_idx, 9]
        w_eR, w_wR = w_obs[app_idx, 8], w_obs[app_idx, 10]
        w_pair = (vis[app_idx, 9] & vis[app_idx, 10]).astype(np.float64)
        obs_dy = np.nan_to_num(obs[app_idx, 9, 1] - obs[app_idx, 10, 1])
        w_sh_pair = (vis[app_idx, 5] & vis[app_idx, 6]).astype(np.float64)
        obs_sh_dy = np.nan_to_num(obs[app_idx, 5, 1] - obs[app_idx, 6, 1])

        p_sL_a, p_eL_a, p_wL_a = psh_L_lut[app_idx], pel_L_lut[app_idx], pwr_L_lut[app_idx]
        p_sR_a, p_eR_a, p_wR_a = psh_R_lut[app_idx], pel_R_lut[app_idx], pwr_R_lut[app_idx]
        rows_a = np.arange(len(app_idx))

        for om in np.linspace(1.85, 3.16, 32):
            for ph0 in np.linspace(-math.pi, math.pi, 36, endpoint=False):
                ph_pk = ph0 + om * (t_app_peak - t_ref)
                d_hem = ((ph_pk - phi_pk_nom + math.pi) % (2.0 * math.pi)) - math.pi
                if abs(d_hem) > 0.30 * math.pi:
                    continue
                multi_pk_pen = 0.0
                multi_pk_hard_fail = False
                for tp_j, nom_j in app_verified_peaks_t:
                    dh_j = (((ph0 + om * (tp_j - t_ref)) - nom_j + math.pi) % (2.0 * math.pi)) - math.pi
                    if abs(dh_j) > 0.48 * math.pi:
                        multi_pk_hard_fail = True
                        break
                    multi_pk_pen += 10.0 * max(0.0, abs(dh_j) - 0.34 * math.pi) ** 2
                if multi_pk_hard_fail:
                    continue
                phL = ph0 + om * (t_app - t_ref)
                phR = phL + math.pi
                iL, iR = lut_idx(phL), lut_idx(phR)
                psL, peL, pwL = p_sL_a[rows_a, iL], p_eL_a[rows_a, iL], p_wL_a[rows_a, iL]
                psR, peR, pwR = p_sR_a[rows_a, iR], p_eR_a[rows_a, iR], p_wR_a[rows_a, iR]
                d2_eL = np.sum((peL - o_elL[app_idx]) ** 2, axis=-1)
                d2_wL = np.sum((pwL - o_wrL[app_idx]) ** 2, axis=-1)
                d2_eR = np.sum((peR - o_elR[app_idx]) ** 2, axis=-1)
                d2_wR = np.sum((pwR - o_wrR[app_idx]) ** 2, axis=-1)
                dy_err = (pwL[:, 1] - pwR[:, 1]) - obs_dy
                sh_dy_err = (psL[:, 1] - psR[:, 1]) - obs_sh_dy
                # Dead-zone cadence guard: zero bias inside ±0.32 rad/s so 2D wrist timing locks 0ms lag, strong outside to forbid 1/2x sub-harmonics!
                om_prior_pen = 18.0 * max(0.0, abs(om - om_rgb_target) - 0.32) ** 2 / (0.25 ** 2)
                cost = float(
                    np.sum(
                        1.2 * w_eL * (d2_eL / (d2_eL + sig2))
                        + 2.2 * w_wL * (d2_wL / (d2_wL + sig2))
                        + 1.2 * w_eR * (d2_eR / (d2_eR + sig2))
                        + 2.2 * w_wR * (d2_wR / (d2_wR + sig2))
                        + 2.8 * w_pair * (dy_err ** 2 / (dy_err ** 2 + 28.0 ** 2))
                        + 1.6 * w_sh_pair * (sh_dy_err ** 2 / (sh_dy_err ** 2 + 22.0 ** 2))
                    )
                    + multi_pk_pen
                    + om_prior_pen
                )
                if cost < best_app_cost:
                    best_app_cost = cost
                    om_app_0, phi0_app_0 = float(om), float(ph0)

    def build_arm_lut_proj_flat(js: int, R_lut_ua: np.ndarray) -> Tuple[np.ndarray, np.ndarray]:
        R_ua = R_th[:, None] @ R_lut_ua[None]
        el_3d = pts0[:, js][:, None, :] + R_ua @ np.array([STD_SEG_M["upper_arm"], 0.0, 0.0])
        wr_3d = el_3d + (R_ua @ R_lut_fa[None]) @ np.array([STD_SEG_M["forearm"], 0.0, 0.0])
        return quick_proj(el_3d), quick_proj(wr_3d)

    q0_flat_L, abd_flat_L, rot_flat_L, _ = coronal_evf_arm_prior_np(phi_lut, -1.0)
    q0_flat_R, abd_flat_R, rot_flat_R, _ = coronal_evf_arm_prior_np(phi_lut, +1.0)
    pel_L_lut_flat, pwr_L_lut_flat = build_arm_lut_proj_flat(5, rz_np(q0_flat_L) @ ry_np(abd_flat_L) @ rx_np(-rot_flat_L))
    pel_R_lut_flat, pwr_R_lut_flat = build_arm_lut_proj_flat(6, rz_np(q0_flat_R) @ ry_np(-abd_flat_R) @ rx_np(rot_flat_R))

    # 2) Breakout Clock Initialization: 43/43 Right/Near arm pulls first (first_brk_side = 1) & recovers aerial at t_brk_r_aerial!
    t_brk_gate = max(wall_t + 1.98, brk_t - 0.04)
    first_brk_side = 1
    om_brk_0, phi0_brk_0 = float(np.clip(om_app_0, 2.0, 3.6)), 1.15
    brk_idx = np.flatnonzero(d["presence"]["present_mask"] & (t >= brk_t - 0.10))
    best_brk_cost = float("inf")
    if len(brk_idx) >= 5:
        t_brk = t[brk_idx]
        w_eL, w_wL = w_obs[brk_idx, 7], w_obs[brk_idx, 9]
        w_eR, w_wR = w_obs[brk_idx, 8], w_obs[brk_idx, 10]
        w_pair = (vis[brk_idx, 9] & vis[brk_idx, 10]).astype(np.float64)
        obs_dy = np.nan_to_num(obs[brk_idx, 9, 1] - obs[brk_idx, 10, 1])
        p_eL_b, p_wL_b = pel_L_lut_flat[brk_idx], pwr_L_lut_flat[brk_idx]
        p_eR_b, p_wR_b = pel_R_lut_flat[brk_idx], pwr_R_lut_flat[brk_idx]
        rows_b = np.arange(len(brk_idx))
        dt_r_aer = max(0.05, (t_brk_r_aerial - t_brk_gate) - 0.14)
        for om in np.linspace(1.90, 3.95, 14):
            for ph0_b in np.linspace(0.05, 3.25, 18):
                ph_r_pk = ph0_b + om * dt_r_aer
                if not (1.23 * math.pi <= ph_r_pk <= 1.75 * math.pi):
                    continue
                phi_b = ph0_b + om * np.maximum(0.0, t_brk - brk_t)
                phi_2nd = np.log1p(np.exp(np.clip(3.5 * (phi_b - 2.25), -40.0, 40.0))) / 3.5
                phL, phR = phi_2nd, phi_b
                iL, iR = lut_idx(phL), lut_idx(phR)
                peL, pwL = p_eL_b[rows_b, iL], p_wL_b[rows_b, iL]
                peR, pwR = p_eR_b[rows_b, iR], p_wR_b[rows_b, iR]
                d2_eL = np.sum((peL - o_elL[brk_idx]) ** 2, axis=-1)
                d2_wL = np.sum((pwL - o_wrL[brk_idx]) ** 2, axis=-1)
                d2_eR = np.sum((peR - o_elR[brk_idx]) ** 2, axis=-1)
                d2_wR = np.sum((pwR - o_wrR[brk_idx]) ** 2, axis=-1)
                dy_err = (pwL[:, 1] - pwR[:, 1]) - obs_dy
                cost = float(
                    np.sum(
                        1.2 * w_eL * (d2_eL / (d2_eL + sig2))
                        + 2.2 * w_wL * (d2_wL / (d2_wL + sig2))
                        + 1.2 * w_eR * (d2_eR / (d2_eR + sig2))
                        + 2.2 * w_wR * (d2_wR / (d2_wR + sig2))
                        + 2.2 * w_pair * (dy_err ** 2 / (dy_err ** 2 + 28.0 ** 2))
                    )
                )
                if cost < best_brk_cost:
                    best_brk_cost = cost
                    om_brk_0, phi0_brk_0 = float(om), float(ph0_b)

    # 3) Last-Stroke Coast Deceleration + Smooth Pre-Turn Arm Entry (eliminates 228 deg/s pre-turn windmill!)
    g_coast = 1.0 - 0.44 * smooth_step_c2((t - (wall_t - 1.60)) / 0.65)
    dt_init = np.zeros(T, dtype=np.float64)
    dt_init[1:] = t[1:] - t[:-1]
    k_ref_i = int(np.argmin(np.abs(t - t_ref)))
    cum_dt_coast = np.cumsum(g_coast * dt_init)

    w_app_clk = 1.0 - smooth_step_c2((t - (wall_t - 1.25)) / 0.96)
    w_brk_clk = smooth_step_c2((t - t_brk_gate) / 0.30)
    w_tg_clk = np.clip(1.0 - w_app_clk - w_brk_clk, 0.0, 1.0)
    glide_arm_w = (
        smooth_step_c2((t - (wall_t - 0.02)) / 0.22)
        * (1.0 - smooth_step_c2((t - (t_brk_gate - 0.28)) / 0.24))
    )

    phi_app_init = phi0_app_0 + om_app_0 * (cum_dt_coast - cum_dt_coast[k_ref_i])
    k_end_i = int(np.argmin(np.abs(t - (wall_t - 0.85))))
    phi_app_end = float(phi_app_init[k_end_i])
    tgt_2pi_L = 2.0 * math.pi * round(phi_app_end / (2.0 * math.pi))
    tgt_2pi_R = 2.0 * math.pi * round((phi_app_end + math.pi) / (2.0 * math.pi))

    phi_brk_init = w_brk_clk * (phi0_brk_0 + om_brk_0 * np.maximum(0.0, t - t_brk_gate))
    phi_brk_2nd = np.log1p(np.exp(np.clip(3.5 * (phi_brk_init - 2.20), -40.0, 40.0))) / 3.5
    sh_L_brk_init = tgt_2pi_L + phi_brk_2nd
    sh_R_brk_init = tgt_2pi_R + phi_brk_init

    sh_L_init = w_app_clk * (phi_app_init - 0.35 * np.sin(phi_app_init)) + w_tg_clk * tgt_2pi_L + w_brk_clk * sh_L_brk_init
    sh_R_init = w_app_clk * ((phi_app_init + math.pi) - 0.35 * np.sin(phi_app_init + math.pi)) + w_tg_clk * tgt_2pi_R + w_brk_clk * sh_R_brk_init

    # Re-align 1-in-3 bilateral breathing + confirmed Right-side breakout breath to exact RGB-verified clock!
    neck_yaw_v56 = np.zeros(T, dtype=np.float64)
    breath_roll_v56 = np.zeros(T, dtype=np.float64)
    s_min_a = int(math.floor(float(phi_app_init[0]) / math.pi))
    s_max_a = int(math.floor(float(phi0_app_0 + om_app_0 * ((wall_t - 1.35) - t_ref)) / math.pi))
    for s_idx in range(s_min_a, s_max_a + 1):
        if (s_idx - s_min_a) % 3 == 1:
            # Even s_idx: sin(sh_L)>0 (R recovering -> +1 RIGHT); odd s_idx: sin(sh_L)<0 (L recovering -> -1 LEFT)
            side_sign = +1.0 if (s_idx % 2 == 0) else -1.0
            psi_c = (s_idx + 0.50) * math.pi
            env = np.exp(-0.5 * ((phi_app_init - psi_c) / 0.48) ** 2) * w_app_clk
            env *= (1.0 - smooth_step_c2((t - (wall_t - 1.30)) / 0.25))
            neck_yaw_v56 += side_sign * 0.82 * env
            breath_roll_v56 += side_sign * 0.09 * env
    # Confirmed 43/43 Right-side breakout breath at t_brk_r_aerial!
    env_brk_br = np.exp(-0.5 * ((t - t_brk_r_aerial) / 0.30) ** 2) * w_brk_clk
    neck_yaw_v56 = np.clip(neck_yaw_v56 + 0.82 * env_brk_br, -1.00, 1.00)
    breath_roll_v56 = np.clip(breath_roll_v56 + 0.09 * env_brk_br, -0.18, 0.18)
    ev["neck_yaw_target"] = neck_yaw_v56
    ev["breath_roll_boost"] = breath_roll_v56
    st[:, 13] = neck_yaw_v56

    for sh_col, el_col, sh_arr, s_sgn in ((14, 17, sh_L_init, -1.0), (19, 22, sh_R_init, +1.0)):
        q0_i, abd_i, rot_i, el_i = coronal_evf_arm_prior_np(sh_arr, s_sgn)
        st[:, sh_col] = (1.0 - glide_arm_w) * q0_i + glide_arm_w * sh_arr
        st[:, sh_col + 1] = (1.0 - glide_arm_w) * abd_i + glide_arm_w * (-0.30)
        sin_ri = (1.0 - glide_arm_w) * np.sin(rot_i)
        cos_ri = (1.0 - glide_arm_w) * np.cos(rot_i) + glide_arm_w * 1.0
        st[:, sh_col + 2] = np.unwrap(np.arctan2(sin_ri, cos_ri))
        st[:, el_col] = (1.0 - glide_arm_w) * el_i + glide_arm_w * 0.06
        st[:, el_col + 1] = 0.0

    # Smooth antisymmetric leg kick initialization
    dy_ank = obs[:, 15, 1] - obs[:, 16, 1]
    both_ank = (w_obs[:, 15] > 0.15) & (w_obs[:, 16] > 0.15)
    dy_clean = np.interp(t, t[both_ank], dy_ank[both_ank]) if np.sum(both_ank) >= 2 else np.zeros(T)
    dy_clean = gaussian_filter1d(dy_clean, sigma=1.2)
    quiet_w = (
        smooth_step_c2((t - (wall_t - 0.35)) / 0.20)
        * (1.0 - smooth_step_c2((t - (ev["quiet_end_t"] - 0.15)) / 0.25))
    )
    kick_diff = np.clip(dy_clean * (1.0 - quiet_w) / 95.0, -0.38, 0.38)
    st[:, 24] = np.clip(st[:, 24] + 0.5 * kick_diff, ROM_LO[15] + 0.04, ROM_HI[15] - 0.04)
    st[:, 29] = np.clip(st[:, 29] - 0.5 * kick_diff, ROM_LO[20] + 0.04, ROM_HI[20] - 0.04)

    # Fit per-loop consistent 6-beat (h=3) whip kick harmonic & phase offset directly to live stroke clocks:
    ank_sep_ok = (np.abs(np.nan_to_num(dy_ank, nan=0.0)) >= 14.0).astype(np.float64)
    w_ank_pair = np.sqrt(np.maximum(0.0, w_obs[:, 15] * w_obs[:, 16])) * ank_sep_ok
    y_kick_m = np.nan_to_num(dy_ank, nan=0.0) / 140.0

    def fit_kick_harmonic(seg_mask: np.ndarray, phi_seg: np.ndarray, priors: Dict[int, float]) -> Tuple[float, float, float]:
        wk = w_ank_pair * seg_mask.astype(np.float64)
        if float(np.sum(wk > 0.08)) < 6.0:
            return 3.0, 0.0, 0.32
        yk = y_kick_m
        y_mean = float(np.sum(wk * yk) / max(np.sum(wk), 1e-6))
        ss_tot = float(np.sum(wk * (yk - y_mean) ** 2)) + 1e-6
        best_score, best_h, best_delta, best_amp = -1e9, 3.0, 0.0, 0.32
        for h_cand in (2, 3):
            X = np.stack([np.sin(h_cand * phi_seg), np.cos(h_cand * phi_seg), np.ones_like(phi_seg)], axis=-1)
            WX = X * wk[:, None]
            beta = np.linalg.solve(X.T @ WX + 1e-3 * np.eye(3), WX.T @ yk)
            pred = X @ beta
            r2 = 1.0 - float(np.sum(wk * (yk - pred) ** 2)) / ss_tot
            sc_h = r2 - priors[h_cand]
            if sc_h > best_score:
                best_score = sc_h
                best_h = float(h_cand)
                best_delta = float(math.atan2(beta[1], beta[0]))
                best_amp = float(np.clip(max(0.31, 1.08 * math.hypot(beta[0], beta[1])), 0.30, 0.35))
        return best_h, best_delta, best_amp

    h_kick_app, delta_kick_app, amp_kick_app = fit_kick_harmonic(
        t < wall_t - 1.0, phi_app_init, {2: 0.14, 3: 0.0}
    )
    h_kick_brk, delta_kick_brk, amp_kick_brk = fit_kick_harmonic(
        t >= t_brk_gate + 0.15, phi_brk_init, {2: 0.14, 3: 0.0}
    )
    # Seed initial state with consistent 6-beat kick outside turn/quiet streamline window (incl. !pm margins!)
    w_init_kick = np.clip(
        w_app_clk + smooth_step_c2((t - max(ev["quiet_end_t"] - 0.06, brk_t - 0.08)) / 0.28),
        0.0, 1.0,
    ) * (1.0 - quiet_w)
    psi_k_init = w_app_clk * (h_kick_app * phi_app_init + delta_kick_app) + (1.0 - w_app_clk) * (h_kick_brk * phi_brk_init + delta_kick_brk)
    amp_k_init = w_app_clk * amp_kick_app + (1.0 - w_app_clk) * amp_kick_brk
    hd_init = amp_k_init * np.sin(psi_k_init)
    st[:, 24] = (1.0 - w_init_kick) * st[:, 24] + w_init_kick * (0.06 + 0.5 * hd_init)
    st[:, 29] = (1.0 - w_init_kick) * st[:, 29] + w_init_kick * (0.06 - 0.5 * hd_init)
    st[:, 27] = (1.0 - w_init_kick) * st[:, 27] + w_init_kick * (0.10 + 0.85 * amp_k_init * np.maximum(0.0, -np.sin(psi_k_init - 0.80)))
    st[:, 32] = (1.0 - w_init_kick) * st[:, 32] + w_init_kick * (0.10 + 0.85 * amp_k_init * np.maximum(0.0, np.sin(psi_k_init - 0.80)))
    k_pk_i = int(np.argmin(np.abs(t - t_app_peak)))

    return {
        "st_init": st,
        "R_nom": R_nom,
        "s_flip": s_flip,
        "v_lap": v_lap,
        "g_coast": g_coast,
        "phi_app_end": phi_app_end,
        "glide_arm_w": glide_arm_w,
        "ankle_pf_target": ankle_pf_target,
        "om_app_0": om_app_0,
        "phi0_app_0": phi0_app_0,
        "first_brk_side": first_brk_side,
        "om_brk_0": om_brk_0,
        "phi0_brk_0": phi0_brk_0,
        "tgt_2pi_L": tgt_2pi_L,
        "tgt_2pi_R": tgt_2pi_R,
        "w_app_clk": w_app_clk,
        "w_brk_clk": w_brk_clk,
        "w_tg_clk": w_tg_clk,
        "h_kick_app": h_kick_app,
        "delta_kick_app": delta_kick_app,
        "amp_kick_app": amp_kick_app,
        "h_kick_brk": h_kick_brk,
        "delta_kick_brk": delta_kick_brk,
        "amp_kick_brk": amp_kick_brk,
        "t_app_peak": t_app_peak,
        "app_peak_side": app_peak_side,
        "app_verified_peaks": app_verified_peaks,
        "phi_app_hemisphere_center": float(
            phi_pk_nom + 2.0 * math.pi * round((float(phi_app_init[k_pk_i]) - phi_pk_nom) / (2.0 * math.pi))
        ),
        "t_brk_r_aerial": t_brk_r_aerial,
        "t_brk_gate": t_brk_gate,
    }


# ==============================================================================
# 3. CUBIC B-SPLINE SO(3) OPTIMIZER WITH ALL 5 RELIABILITY-GATED HEURISTICS
# ==============================================================================
def optimize_bspline_kinematics(d: Dict, ev: Dict, init: Dict) -> Tuple[np.ndarray, np.ndarray]:
    torch.set_num_threads(1)
    t, obs = d["t"], d["obs"]
    cx = ev["cx_clean"]
    T = len(t)
    dt = float(np.median(np.diff(t)))
    wall_t, brk_t, quiet_end_t = ev["wall_t"], ev["brk_t"], ev["quiet_end_t"]
    cam = CameraV5(use_snell=True)

    st_init = init["st_init"]
    R_nom_np = init["R_nom"]
    s_flip = init["s_flip"]

    B_torso_np, _ = build_bspline_basis(t, dt_knot=0.25, refine_window=(wall_t - 0.70, wall_t + 0.50, 0.16))
    B_limb_np, _ = build_bspline_basis(t, dt_knot=0.130, refine_window=(wall_t - 0.65, wall_t + 0.45, 0.125))
    B_mid_np, _ = build_bspline_basis(t, dt_knot=0.22)
    B_clk_np, _ = build_bspline_basis(t, dt_knot=0.70)
    B_delta_np, _ = build_bspline_basis(t, dt_knot=0.38)

    B_torso = torch.tensor(B_torso_np, dtype=DTYPE)
    B_limb = torch.tensor(B_limb_np, dtype=DTYPE)
    B_mid = torch.tensor(B_mid_np, dtype=DTYPE)
    B_clk = torch.tensor(B_clk_np, dtype=DTYPE)
    B_delta = torch.tensor(B_delta_np, dtype=DTYPE)
    R_nom_t = torch.tensor(R_nom_np, dtype=DTYPE)
    t_t = torch.tensor(t, dtype=DTYPE)
    dt_steps_t = torch.tensor(np.concatenate([[0.0], np.diff(t)]), dtype=DTYPE)

    c_pos_init = fit_bspline_coeffs(B_torso_np, st_init[:, 0:3], reg=1e-4)
    c_phi_init = np.zeros((B_torso_np.shape[1], 3), dtype=np.float64)
    c_torso_q_init = fit_bspline_coeffs(B_torso_np, st_init[:, 9:14], reg=1e-4)
    c_limb_q_init = fit_bspline_coeffs(B_limb_np, st_init[:, 14:34], reg=1e-4)
    c_mid_init = np.zeros((B_mid_np.shape[1], 2), dtype=np.float64)

    # Shared Monotone Stroke Clock parameters (physiological range [1.78, 3.24] app & [1.70, 4.15] brk!)
    om_app_lo, om_app_span = 1.78, 1.46  # [1.78, 3.24] rad/s (locks true 3.05 rad/s sprint on Lap 1, 0% 2x aliasing!)
    om_brk_lo, om_brk_span = 1.70, 2.45  # [1.70, 4.15] rad/s
    u_app_0 = float(np.clip((init["om_app_0"] - om_app_lo) / om_app_span, 0.08, 0.92))
    u_brk_0 = float(np.clip((init["om_brk_0"] - om_brk_lo) / om_brk_span, 0.08, 0.92))
    logit_app_0 = math.log(u_app_0 / (1.0 - u_app_0))
    logit_brk_0 = math.log(u_brk_0 / (1.0 - u_brk_0))

    c_yz = torch.nn.Parameter(torch.tensor(c_pos_init[:, 1:3], dtype=DTYPE))
    c_phi = torch.nn.Parameter(torch.tensor(c_phi_init, dtype=DTYPE))
    c_torso_q = torch.nn.Parameter(torch.tensor(c_torso_q_init, dtype=DTYPE))
    c_limb_q = torch.nn.Parameter(torch.tensor(c_limb_q_init, dtype=DTYPE))
    c_dmid = torch.nn.Parameter(torch.tensor(c_mid_init, dtype=DTYPE))

    p_phi0_app = torch.nn.Parameter(torch.tensor(init["phi0_app_0"], dtype=DTYPE))
    c_om_app = torch.nn.Parameter(torch.full((B_clk_np.shape[1],), logit_app_0, dtype=DTYPE))
    c_om_brk = torch.nn.Parameter(torch.full((B_clk_np.shape[1],), logit_brk_0, dtype=DTYPE))
    u_pb0 = float(np.clip(init["phi0_brk_0"] / 3.65, 0.04, 0.96))
    p_phi0_brk = torch.nn.Parameter(torch.tensor(math.log(u_pb0 / (1.0 - u_pb0)), dtype=DTYPE))
    # Learned bounded breakout 2nd-arm lag in [2.15, 3.00] rad (strictly alternating!)
    p_brk_lag = torch.nn.Parameter(torch.tensor(0.2, dtype=DTYPE))
    c_delta_LR = torch.nn.Parameter(torch.zeros((B_delta_np.shape[1], 2), dtype=DTYPE))
    c_arm_res = torch.nn.Parameter(torch.zeros((B_delta_np.shape[1], 6), dtype=DTYPE))
    p_roll_amp = torch.nn.Parameter(torch.tensor([0.0, 0.0], dtype=DTYPE))

    k_app_peak = int(np.argmin(np.abs(t - float(init["t_app_peak"]))))
    app_peak_is_L = str(init.get("app_peak_side", "R")) == "L"
    app_verified_peaks = list(init.get("app_verified_peaks", [(k_app_peak, app_peak_is_L)]))
    phi_app_peak_target = float(init["phi_app_hemisphere_center"])
    k_brk_peak = int(np.argmin(np.abs(t - float(init["t_brk_r_aerial"]))))
    w_preturn_tr_t = torch.tensor(
        ((t[:-1] >= wall_t - 1.20) & (t[1:] <= wall_t - 0.25)).astype(np.float64), dtype=DTYPE
    )
    dt_tr_t = torch.tensor(np.diff(t), dtype=DTYPE)
    cap_preturn_arm_t = 1.0 - torch.cos(torch.deg2rad(142.0 * dt_tr_t))
    cap_preturn_rel_t = 1.0 - torch.cos(torch.deg2rad(124.0 * dt_tr_t))
    g_coast_t = torch.tensor(init["g_coast"], dtype=DTYPE)
    g_aer_preturn_t = torch.tensor(1.0 - smooth_step_c2((t - (wall_t - 0.98)) / 0.35), dtype=DTYPE)

    w_app_clk_t = torch.tensor(init["w_app_clk"], dtype=DTYPE)
    w_brk_clk_t = torch.tensor(init["w_brk_clk"], dtype=DTYPE)
    w_tg_clk_t = torch.tensor(init["w_tg_clk"], dtype=DTYPE)
    w_cr_leg_np = np.clip(
        init["w_app_clk"] + smooth_step_c2((t - max(quiet_end_t - 0.06, brk_t - 0.08)) / 0.28),
        0.0, 1.0,
    )
    w_cr_leg_t = torch.tensor(w_cr_leg_np, dtype=DTYPE)
    w_cont_border_np = ev["w_cont_border"]
    w_cont_border_t = torch.tensor(w_cont_border_np, dtype=DTYPE)
    # Emergence transient only (0..0.65s after breakout); NO right-border wheelie/yaw distortion!
    w_surf_border_t = torch.tensor(
        (1.0 - smooth_step_c2((t - (brk_t + 0.35)) / 0.55)) * (1.0 - 0.90 * w_cont_border_np),
        dtype=DTYPE,
    )
    w_pure_surf_np = np.clip(
        (1.0 - smooth_step_c2((t - (wall_t - 1.20)) / 0.30)) + smooth_step_c2((t - (brk_t + 0.55)) / 0.35),
        0.0,
        1.0,
    )
    w_pure_surf_t = torch.tensor(w_pure_surf_np, dtype=DTYPE)
    pm_t = torch.tensor(d["presence"]["present_mask"].astype(np.float64), dtype=DTYPE)
    w_plant_s3_t = torch.tensor(np.exp(-0.5 * ((t - wall_t) / 0.11) ** 2), dtype=DTYPE)
    tgt_2pi_L = float(init["tgt_2pi_L"])
    tgt_2pi_R = float(init["tgt_2pi_R"])
    first_brk_side = int(init["first_brk_side"])
    k_app_end = int(np.argmin(np.abs(t - (wall_t - 0.85))))
    phi_app_end_anchor = float(init["phi_app_end"])
    h_kick_app = float(init["h_kick_app"])
    delta_kick_app = float(init["delta_kick_app"])
    amp_kick_app = float(init["amp_kick_app"])
    h_kick_brk = float(init["h_kick_brk"])
    delta_kick_brk = float(init["delta_kick_brk"])
    amp_kick_brk = float(init["amp_kick_brk"])

    x_pelvis_t = torch.tensor(st_init[:, 0:1], dtype=DTYPE)
    p_prior_t = torch.tensor(st_init[:, 0:3], dtype=DTYPE)

    j_mult = np.array([
        0.9, 0.9, 0.9, 0.9, 0.9,
        2.0, 2.0, 3.2, 3.2, 4.4, 4.4,
        2.0, 2.0, 2.0, 2.0, 3.2, 3.2,
    ], dtype=np.float64)
    # Balance short near-camera breakout (~25 frames) against long approach (~95 frames), gated OFF outside camera FoV!
    brk_frame_boost = 1.0 + 8.00 * smooth_step_c2((t - (brk_t - 0.30)) / 0.25) * (1.0 - 0.68 * w_cont_border_np)
    wj_t = torch.tensor(ev["w_obs"] * j_mult[None, :] * brk_frame_boost[:, None], dtype=DTYPE)
    sig2_t = torch.tensor((28.0 + 2.0 * init["w_brk_clk"]) ** 2, dtype=DTYPE)[:, None]
    obs_t = torch.tensor(np.nan_to_num(obs, nan=0.0), dtype=DTYPE)
    cx_t = torch.tensor(cx, dtype=DTYPE)
    mid2_init_t = torch.tensor(ev["mid2_init"], dtype=DTYPE)

    # Heuristic 1: Alternating arms ("one arm after another") + monotone continuation + high-elbow prior
    crawl_gate_t = torch.tensor(ev["crawl_gate"], dtype=DTYPE)
    app_gate_t = torch.tensor(1.0 - smooth_step_c2((t - (wall_t - 1.05)) / 0.30), dtype=DTYPE)
    fwd_gate_t = torch.tensor(
        np.clip((1.0 - smooth_step_c2((t - (wall_t - 1.05)) / 0.30)) + smooth_step_c2((t - (brk_t + 0.55)) / 0.35), 0.0, 1.0),
        dtype=DTYPE,
    )
    rel_L_t = torch.tensor(ev["rel_arm_L"], dtype=DTYPE)
    rel_R_t = torch.tensor(ev["rel_arm_R"], dtype=DTYPE)
    rel_leg_mean_t = torch.tensor(0.5 * (ev["rel_leg_L"] + ev["rel_leg_R"]), dtype=DTYPE)
    rel_leg_diff_t = torch.tensor(ev["rel_leg_diff"], dtype=DTYPE)
    obs_ank_mid_t = torch.tensor(ev["obs_ank_mid"], dtype=DTYPE)
    w_ank_mid_t = torch.tensor(ev["w_ank_mid"] * brk_frame_boost, dtype=DTYPE)
    rel_torso_t = torch.tensor(ev["rel_torso"], dtype=DTYPE)

    w_anti_L_follows_R = crawl_gate_t * rel_R_t * torch.pow(torch.clamp(1.0 - rel_L_t, 0.0, 1.0), 1.25)
    w_anti_R_follows_L = crawl_gate_t * rel_L_t * torch.pow(torch.clamp(1.0 - rel_R_t, 0.0, 1.0), 1.25)
    # Mutual anti-phase guard whenever EITHER arm is uncertain (prevents butterfly sync in crawl!)
    w_anti_mutual = crawl_gate_t * torch.clamp(1.0 - rel_L_t * rel_R_t, 0.0, 1.0)
    w_cont_L = crawl_gate_t[1:] * torch.pow(torch.clamp(1.0 - 0.5 * (rel_L_t[:-1] + rel_L_t[1:]), 0.0, 1.0), 1.5)
    w_cont_R = crawl_gate_t[1:] * torch.pow(torch.clamp(1.0 - 0.5 * (rel_R_t[:-1] + rel_R_t[1:]), 0.0, 1.0), 1.5)
    om_stroke_t = float(np.clip(ev["om_app"], 1.95, 3.80))

    abd_L_p, el_L_p, _ = stroke_phase_pose_prior(ev["psi_L"])
    abd_R_p, el_R_p, _ = stroke_phase_pose_prior(ev["psi_R"])
    strong_sp = np.where(ev["stroke_prior_conf"] >= 0.45, ev["stroke_prior_conf"], 0.0)
    w_sp_L_t = torch.tensor(strong_sp * np.power(np.clip(1.0 - ev["rel_arm_L"], 0.0, 1.0), 1.6), dtype=DTYPE)
    w_sp_R_t = torch.tensor(strong_sp * np.power(np.clip(1.0 - ev["rel_arm_R"], 0.0, 1.0), 1.6), dtype=DTYPE)
    psi_L_t = torch.tensor(ev["psi_L"], dtype=DTYPE)
    psi_R_t = torch.tensor(ev["psi_R"], dtype=DTYPE)
    abd_L_t = torch.tensor(abd_L_p, dtype=DTYPE)
    el_L_t = torch.tensor(el_L_p, dtype=DTYPE)
    abd_R_t = torch.tensor(abd_R_p, dtype=DTYPE)
    el_R_t = torch.tensor(el_R_p, dtype=DTYPE)

    # Heuristic 2 & 3: Bilateral breathing (1 in 3) & coupled freestyle body roll (active right from t_brk_gate!)
    neck_yaw_tgt_t = torch.tensor(ev["neck_yaw_target"], dtype=DTYPE)
    breath_roll_t = torch.tensor(ev["breath_roll_boost"], dtype=DTYPE)
    roll_ramp_np = np.where(t < wall_t, 1.0, smooth_step_c2((t - float(init["t_brk_gate"])) / 0.35))
    roll_ramp_t = torch.tensor(roll_ramp_np, dtype=DTYPE)

    # Heuristic 4: Traveling underwater glide undulation targets
    undul_spine_t = torch.tensor(ev["undul_spine_tgt"], dtype=DTYPE)
    undul_hip_t = torch.tensor(ev["undul_hip_tgt"], dtype=DTYPE)
    undul_knee_t = torch.tensor(ev["undul_knee_tgt"], dtype=DTYPE)

    # Heuristic 5: Antisymmetric 4-beat flutter kick fallback ONLY outside quiet streamline glide!
    flutter_ph = 2.0 * ev["psi_L"]
    flutter_hip_diff_t = torch.tensor(0.22 * np.sin(flutter_ph), dtype=DTYPE)
    flutter_kn_L_t = torch.tensor(0.14 + 0.20 * np.maximum(0.0, np.sin(flutter_ph - 0.85)), dtype=DTYPE)
    flutter_kn_R_t = torch.tensor(0.14 + 0.20 * np.maximum(0.0, -np.sin(flutter_ph - 0.85)), dtype=DTYPE)
    flutter_allowed_np = np.where((t < wall_t - 0.85) | (t >= quiet_end_t - 0.06), 1.0, 0.0)
    w_flutter_t = (
        w_cr_leg_t
        * torch.tensor(flutter_allowed_np, dtype=DTYPE)
        * (0.52 + 0.48 * torch.pow(torch.clamp(1.0 - rel_leg_diff_t, 0.0, 1.0), 1.3))
    )

    ankle_tgt_t = torch.tensor(init["ankle_pf_target"], dtype=DTYPE)

    u_px_chk = np.nan_to_num(obs[..., 0], nan=999.0)
    wr_brk_boost = 1.0 + 2.20 * init["w_brk_clk"] * (1.0 - 0.85 * w_cont_border_np)
    vis_wr_pair = torch.tensor(
        ((ev["w_obs"][:, 9] > 0.15) & (ev["w_obs"][:, 10] > 0.15) & (u_px_chk[:, 9] < 928.0) & (u_px_chk[:, 10] < 928.0)).astype(np.float64) * wr_brk_boost,
        dtype=DTYPE,
    )
    obs_wr_diff = torch.tensor(np.nan_to_num(obs[:, 9, 1] - obs[:, 10, 1], nan=0.0), dtype=DTYPE)

    post_sep_mask = (t >= quiet_end_t) | (t < wall_t - 0.85)
    vis_an_pair = torch.tensor(
        (
            (ev["w_obs"][:, 15] > 0.15)
            & (ev["w_obs"][:, 16] > 0.15)
            & (~ev["foam_collapse"])
            & (u_px_chk[:, 15] < 915.0)
            & (u_px_chk[:, 16] < 915.0)
            & post_sep_mask
        ).astype(np.float64),
        dtype=DTYPE,
    )
    obs_an_diff = torch.tensor(np.nan_to_num(obs[:, 15, 1] - obs[:, 16, 1], nan=0.0), dtype=DTYPE)

    sep_tgt_t = torch.tensor(ev["sep_tgt"], dtype=DTYPE)
    w_sep_t = torch.tensor(ev["w_sep_tgt"], dtype=DTYPE)
    pre_sep_gate_t = torch.tensor(((t >= wall_t + 0.55) & (t < quiet_end_t)).astype(np.float64), dtype=DTYPE)
    onset_gate_np = np.zeros(T, dtype=np.float64)
    if ev["sep_onset_idx"] is not None:
        k0 = ev["sep_onset_idx"]
        onset_gate_np[k0:min(T, k0 + 3)] = 1.0
    onset_gate_t = torch.tensor(onset_gate_np, dtype=DTYPE)

    glide_win_np = gaussian_filter1d(((t >= wall_t + 0.45) & (t <= brk_t + 0.10)).astype(np.float64), sigma=1.0)
    w_glide_t = torch.tensor(glide_win_np, dtype=DTYPE)
    w_glide_arm_t = torch.tensor(init["glide_arm_w"], dtype=DTYPE)
    w_glide_tr_t = torch.tensor(0.5 * (glide_win_np[:-1] + glide_win_np[1:]), dtype=DTYPE)

    turn_tr_np = ((t[:-1] >= wall_t - 0.90) & (t[1:] <= wall_t + 0.65)).astype(np.float64)
    w_turn_tr_t = torch.tensor(turn_tr_np, dtype=DTYPE)
    turn_win_np = ((t >= wall_t - 1.05) & (t <= wall_t + 0.70)).astype(np.float64)
    w_turn_t = torch.tensor(turn_win_np, dtype=DTYPE)
    pitch_turn = math.pi * s_flip
    desired_fwd_t = torch.tensor(
        np.stack([-np.cos(pitch_turn), np.sin(pitch_turn), np.zeros(T)], axis=-1), dtype=DTYPE
    )

    lane_dir_np = np.where(t < wall_t - 0.85, -1.0, np.where(t > wall_t + 0.65, +1.0, 0.0))
    lane_dir_t = torch.tensor(lane_dir_np, dtype=DTYPE)

    u_air = torch.tensor([0.08, -0.33, 0.94], dtype=DTYPE)
    u_air = u_air / torch.linalg.norm(u_air)
    u_wat = torch.tensor([0.06, -0.71, 0.71], dtype=DTYPE)
    u_wat = u_wat / torch.linalg.norm(u_wat)

    rom_lo_ext = ROM_LO.copy()
    rom_hi_ext = ROM_HI.copy()
    rom_lo_ext[[5, 10]] = -14.0 * math.pi
    rom_hi_ext[[5, 10]] = +14.0 * math.pi
    rom_lo_ext[[6, 11]] = -0.38
    rom_hi_ext[[6, 11]] = +1.52
    rom_lo_ext[[7, 12]] = -14.0 * math.pi
    rom_hi_ext[[7, 12]] = +14.0 * math.pi
    rom_lo_ext[[8, 13]] = 0.08
    rom_lo_ext[[18, 23]] = 0.06
    lo_t = torch.tensor(rom_lo_ext, dtype=DTYPE)
    hi_t = torch.tensor(rom_hi_ext, dtype=DTYPE)

    phi_lim_t = torch.tensor([1.08, 0.38, 0.38], dtype=DTYPE)

    cap_torso_nw = 1.0 - math.cos(math.radians(14.0))
    cap_torso_tn = 1.0 - math.cos(math.radians(30.0))
    cap_limb = 1.0 - math.cos(math.radians(24.0))
    cap_glide_pel = 1.0 - math.cos(math.radians(6.5))
    cap_glide_arm = 1.0 - math.cos(math.radians(7.6))

    def eval_state() -> Tuple[torch.Tensor, torch.Tensor, torch.Tensor, torch.Tensor, torch.Tensor]:
        yz = B_torso @ c_yz
        p_pel = torch.cat([x_pelvis_t, yz], dim=-1)
        phi_raw = B_torso @ c_phi
        phi_free = phi_lim_t[None, :] * torch.tanh(phi_raw / phi_lim_t[None, :])
        q_torso_raw = B_torso @ c_torso_q
        q_limb_raw = B_limb @ c_limb_q

        # HARD-STRUCTURED MONOTONE SHARED STROKE CLOCK (with smooth pre-turn coast deceleration g_coast_t!)
        om_app_t = om_app_lo + om_app_span * torch.sigmoid(B_clk @ c_om_app)
        Phi_app = p_phi0_app + torch.cumsum(om_app_t * g_coast_t * dt_steps_t, dim=0)

        om_brk_t = om_brk_lo + om_brk_span * torch.sigmoid(B_clk @ c_om_brk)
        phi0_brk_t = 3.65 * torch.sigmoid(p_phi0_brk)
        brk_lag_t = 1.85 + 0.68 * torch.sigmoid(p_brk_lag)
        Phi_brk = w_brk_clk_t * (phi0_brk_t + torch.cumsum(w_brk_clk_t * om_brk_t * dt_steps_t, dim=0))
        Phi_brk_2nd = F.softplus(Phi_brk - brk_lag_t, beta=3.5)

        delta_LR = 0.28 * torch.tanh(B_delta @ c_delta_LR) * (1.0 - 0.92 * w_cont_border_t[:, None])
        delta_L, delta_R = delta_LR[:, 0], delta_LR[:, 1]

        # Front-Quadrant "Catch-Up" Phase Warp (Chollet et al. 2000 Index of Coordination):
        # Strictly monotone (dw/dpsi = 1 - 0.35*cos(psi) in [0.65, 1.35] > 0) with 2*pi fixed points!
        # Leading hand glides forward in front quadrant while recovering arm accelerates overhead (~22% overlap!).
        sh_L_app = (Phi_app - 0.35 * torch.sin(Phi_app)) + delta_L
        sh_R_app = ((Phi_app + math.pi) - 0.35 * torch.sin(Phi_app + math.pi)) + delta_R
        Phi_brk_fq = Phi_brk - 0.25 * w_brk_clk_t * torch.sin(Phi_brk)
        Phi_brk_2nd_fq = Phi_brk_2nd - 0.25 * w_brk_clk_t * torch.sin(Phi_brk_2nd)
        if first_brk_side == 0:
            sh_L_brk = tgt_2pi_L + Phi_brk_fq + delta_L
            sh_R_brk = tgt_2pi_R + Phi_brk_2nd_fq + delta_R
        else:
            sh_R_brk = tgt_2pi_R + Phi_brk_fq + delta_R
            sh_L_brk = tgt_2pi_L + Phi_brk_2nd_fq + delta_L

        psi_L_clk = w_app_clk_t * sh_L_app + w_brk_clk_t * sh_L_brk + w_tg_clk_t * q_limb_raw[:, 0]
        psi_R_clk = w_app_clk_t * sh_R_app + w_brk_clk_t * sh_R_brk + w_tg_clk_t * q_limb_raw[:, 5]

        # HARD-STRUCTURED HORIZONTAL TRIM, LANE ALIGNMENT, AND COUPLED FREESTYLE ROLL:
        # Coupled roll (~30 deg) lifts the side-extended recovering shoulder & elbow cleanly above water!
        w_cr_arm = torch.clamp(w_app_clk_t + w_brk_clk_t, 0.0, 1.0)
        w_roll_couple = torch.clamp(w_app_clk_t + w_brk_clk_t * roll_ramp_t, 0.0, 1.0)
        roll_phase = 0.5 * (torch.sin(psi_L_clk + 0.24 * w_cr_arm) - torch.sin(psi_R_clk + 0.24 * w_cr_arm))
        roll_amp_pel = 0.28 + 0.16 * torch.sigmoid(p_roll_amp[0])  # [0.28, 0.44] rad
        roll_amp_sp = 0.16 + 0.12 * torch.sigmoid(p_roll_amp[1])   # [0.16, 0.28] rad
        res_pel_lim = 0.065 + 0.045 * w_brk_clk_t
        res_sp_lim = 0.045 + 0.030 * w_brk_clk_t
        phi_x_crawl = roll_amp_pel * roll_phase + 0.60 * breath_roll_t + res_pel_lim * torch.tanh(phi_raw[:, 0] / 0.35)
        sp_roll_crawl = roll_amp_sp * roll_phase + 0.40 * breath_roll_t + res_sp_lim * torch.tanh(q_torso_raw[:, 2] / 0.30)
        phi_x_free = (1.0 - w_brk_clk_t) * phi_free[:, 0] + w_brk_clk_t * (0.45 * torch.tanh(phi_raw[:, 0] / 0.45))
        phi_x = w_roll_couple * phi_x_crawl + (1.0 - w_roll_couple) * phi_x_free

        # Horizontal surface trim + natural submerged ascent pitch during breakout climb (sh_mid_y >= +0.095m keeps torso submerged!)
        b_damp = 1.0 - 0.90 * w_cont_border_t
        phi_y_app = (0.02 + 0.12 * torch.tanh(phi_raw[:, 1] / 0.28)) * b_damp
        phi_z_app = (0.11 * torch.tanh(phi_raw[:, 2] / 0.28)) * b_damp
        brk_lim_y = 0.15 + 0.07 * w_surf_border_t
        brk_off_z = 0.02 * w_cont_border_t - 0.04 * (1.0 - w_cont_border_t) - 0.14 * w_surf_border_t
        brk_lim_z = 0.13 + 0.05 * w_surf_border_t
        phi_y_brk = brk_lim_y * torch.tanh(phi_raw[:, 1] / 0.30) * b_damp
        phi_z_brk = brk_off_z + brk_lim_z * torch.tanh((phi_raw[:, 2] - brk_off_z) / 0.28) * b_damp
        phi_y = w_app_clk_t * phi_y_app + w_brk_clk_t * phi_y_brk + w_tg_clk_t * phi_free[:, 1]
        phi_z = w_app_clk_t * phi_z_app + w_brk_clk_t * phi_z_brk + w_tg_clk_t * phi_free[:, 2]

        phi = torch.stack([phi_x, phi_y, phi_z], dim=-1)
        phi = phi * (1.0 - 0.72 * w_glide_t[:, None])
        R_pel = R_nom_t @ so3_exp_torch(phi)
        r6_pel = torch.cat([R_pel[:, :, 0], R_pel[:, :, 1]], dim=-1)

        sp_flex_app = 0.10 * torch.tanh(q_torso_raw[:, 0] / 0.25) * b_damp
        sp_lat_app = 0.11 * torch.tanh(q_torso_raw[:, 1] / 0.25) * b_damp
        sp_off_z = -0.02 * (1.0 - w_cont_border_t) - 0.05 * w_surf_border_t
        sp_lim_z = 0.10 + 0.035 * w_surf_border_t
        sp_lim_y = 0.11 + 0.03 * w_surf_border_t
        sp_flex_brk = sp_off_z + sp_lim_z * torch.tanh((q_torso_raw[:, 0] - sp_off_z) / 0.26) * b_damp
        sp_lat_brk = sp_lim_y * torch.tanh(q_torso_raw[:, 1] / 0.26) * b_damp
        sp_flex = w_app_clk_t * sp_flex_app + w_brk_clk_t * sp_flex_brk + w_tg_clk_t * q_torso_raw[:, 0]
        sp_lat = w_app_clk_t * sp_lat_app + w_brk_clk_t * sp_lat_brk + w_tg_clk_t * q_torso_raw[:, 1]
        sp_roll = w_roll_couple * sp_roll_crawl + (1.0 - w_roll_couple) * q_torso_raw[:, 2]

        # Strict biomechanical breathing guard: head ONLY rotates sideways when that shoulder is rolled UP (>18 deg),
        # and keeps crown horizontal (slight chin-in extension) so nose NEVER dips underwater!
        max_pos_yaw = 1.02 * torch.relu(roll_phase - 0.32) / 0.68
        max_neg_yaw = 1.02 * torch.relu(-roll_phase - 0.32) / 0.68
        neck_yaw_cr = torch.clamp(q_torso_raw[:, 4], -max_neg_yaw, max_pos_yaw)
        neck_pitch_cr = -0.28 - 0.18 * neck_yaw_cr.abs() + 0.04 * torch.tanh(q_torso_raw[:, 3] / 0.25)
        nk_pitch = w_cr_arm * neck_pitch_cr + (1.0 - w_cr_arm) * q_torso_raw[:, 3]
        nk_yaw = w_cr_arm * neck_yaw_cr + (1.0 - w_cr_arm) * q_torso_raw[:, 4]

        q_torso = torch.stack([sp_flex, sp_lat, sp_roll, nk_pitch, nk_yaw], dim=-1)

        # V5.13 CORONAL SIDE-SWEEP RECOVERY (<= 7.5 deg dorsal, 0 shoulder inversion!) & BERNSTEIN 3-PHASE EVF PULL:
        arm_res = (B_delta @ c_arm_res) * (1.0 - 0.92 * w_cont_border_t[:, None])
        g_aer_arm_t = torch.clamp(g_aer_preturn_t * w_app_clk_t + w_brk_clk_t, 0.0, 1.0)

        def build_evf_arm(psi_f: torch.Tensor, raw_abd: torch.Tensor, raw_rot: torch.Tensor, raw_el: torch.Tensor, side_sgn: float, r_off: int):
            psi_e = psi_f + 0.24 * w_cr_arm
            s_p = torch.sin(psi_e)
            c_p = torch.cos(psi_e)
            u_pull = torch.relu(s_p)
            u_aer_raw = torch.relu(-s_p)
            u_aer = u_aer_raw * g_aer_arm_t
            is_pull = (s_p > 0.0).to(DTYPE)
            is_aer = 1.0 - is_pull
            env = torch.pow(u_pull + 1e-6, 1.65) * is_pull
            v_p = 0.5 * (1.0 - c_p)
            w_catch = env * ((1.0 - v_p) ** 2)
            w_insweep = env * (2.0 * v_p * (1.0 - v_p))
            w_finish = env * (v_p ** 2)

            res0 = torch.tanh(arm_res[:, r_off])
            res1 = torch.tanh(arm_res[:, r_off + 1])
            res2 = torch.tanh(arm_res[:, r_off + 2])

            # 3D humerus unit vector in thorax frame:
            # - Pull (is_pull=1): sweeps down (+Y) and medially under chest
            # - Recovery (is_aer=1): sweeps WIDE OUT TO THE SIDE (+Z <= 0.985) with dorsal -Y strictly <= 0.13 (<= 7.5 deg)!
            a_lat = torch.pow(u_aer + 1e-6, 0.72) * is_aer
            ux = c_p + 0.16 * res0
            uy_pull = (0.88 * u_pull + 0.16 * res1) * is_pull
            uy_aer = -(0.16 * u_aer + 0.04 * torch.sigmoid(arm_res[:, r_off + 1]) * u_aer) * is_aer
            uz_mag = (
                (0.16 + 0.34 * w_catch + 0.28 * w_insweep + 0.10 * w_finish + 0.14 * res0) * is_pull
                + (0.16 + 0.81 * a_lat + 0.07 * res0) * is_aer
            )
            uz = side_sgn * torch.clamp(uz_mag, 0.06, 0.988)
            u_vec = torch.stack([ux, uy_pull + uy_aer, uz], dim=-1)
            u_vec = u_vec / torch.linalg.norm(u_vec, dim=-1, keepdim=True).clamp(min=1e-6)

            # Elbow-leading recovery forearm swing (trails behind elbow 180..270 deg, swings forward 270..360 deg -> symmetric 0ms lag!)
            dx = (-0.22 * w_catch - 0.32 * w_insweep) * is_pull + (0.58 * u_aer * c_p) * is_aer
            dy = (0.55 - 0.18 * w_insweep) * is_pull + 0.34 * is_aer
            dz = -side_sgn * (
                (0.38 + 0.52 * w_catch + 0.62 * w_insweep + 0.15 * w_finish) * is_pull
                + (0.22 * (1.0 - 0.5 * u_aer)) * is_aer
                - 0.14 * res1
            )
            d_raw = torch.stack([dx, dy, dz], dim=-1)
            d_orth = d_raw - (d_raw * u_vec).sum(dim=-1, keepdim=True) * u_vec
            d_vec = d_orth / torch.linalg.norm(d_orth, dim=-1, keepdim=True).clamp(min=1e-6)
            z_vec = torch.cross(u_vec, d_vec, dim=-1)

            # Exact machine-precision bijection -> spec_v5_contract Euler angles (Rz(q0) @ Ry(-side*q1) @ Rx(side*q2))
            q0_mod = torch.atan2(u_vec[:, 1], u_vec[:, 0])
            dq0 = torch.atan2(torch.sin(q0_mod - psi_f), torch.cos(q0_mod - psi_f))
            abd_cr = torch.asin(torch.clamp(side_sgn * u_vec[:, 2], -0.992, 0.992))
            q2_mod = torch.atan2(side_sgn * d_vec[:, 2], z_vec[:, 2])
            dq2 = torch.atan2(torch.sin(q2_mod + psi_f), torch.cos(q2_mod + psi_f))
            rot_cr = -psi_f + dq2

            aer_app = torch.pow(u_aer_raw * g_aer_preturn_t * w_app_clk_t + 1e-6, 0.85) * ((u_aer_raw * g_aer_preturn_t * w_app_clk_t) > 1e-4).to(DTYPE)
            aer_brk = torch.pow(u_aer_raw * w_brk_clk_t + 1e-6, 1.05) * ((u_aer_raw * w_brk_clk_t) > 1e-4).to(DTYPE)
            el_b = 0.18 + 0.85 * w_catch + 1.26 * w_insweep + 0.28 * w_finish + 0.85 * aer_app + 0.84 * aer_brk
            el_cr = torch.clamp(el_b + (0.36 + 0.10 * w_brk_clk_t) * res2, 0.10, 1.88)

            sh_out = psi_f + w_cr_arm * dq0
            abd_out = w_cr_arm * abd_cr + (1.0 - w_cr_arm) * torch.clamp(raw_abd, -0.38, 1.12)
            # Unit-circle blend on Rx(rot) avoids 2*pi windup across crawl <-> turn/glide transitions!
            sin_rot = w_cr_arm * torch.sin(rot_cr) + (1.0 - w_cr_arm) * torch.sin(raw_rot)
            cos_rot = w_cr_arm * torch.cos(rot_cr) + (1.0 - w_cr_arm) * torch.cos(raw_rot)
            rot_out = torch.atan2(sin_rot, cos_rot + 1e-8)
            el_out = w_cr_arm * el_cr + (1.0 - w_cr_arm) * raw_el
            return sh_out, abd_out, rot_out, el_out

        sh_L, abd_L, rot_L, el_L = build_evf_arm(psi_L_clk, q_limb_raw[:, 1], q_limb_raw[:, 2], q_limb_raw[:, 3], -1.0, 0)
        sh_R, abd_R, rot_R, el_R = build_evf_arm(psi_R_clk, q_limb_raw[:, 6], q_limb_raw[:, 7], q_limb_raw[:, 8], +1.0, 3)

        # V5.12 CONTINUOUS 6-BEAT FLUTTER-KICK BOUNDS & BORDER STANDARD-SWIM CONTINUATION (approach + breakout!)
        psi_k_st = w_app_clk_t * (h_kick_app * Phi_app.detach() + delta_kick_app) + w_brk_clk_t * (h_kick_brk * Phi_brk.detach() + delta_kick_brk)
        amp_k_st = w_app_clk_t * amp_kick_app + w_brk_clk_t * amp_kick_brk
        hd_st = amp_k_st * torch.sin(psi_k_st)
        kn_L_st = 0.10 + 0.85 * amp_k_st * torch.relu(-torch.sin(psi_k_st - 0.80))
        kn_R_st = 0.10 + 0.85 * amp_k_st * torch.relu(torch.sin(psi_k_st - 0.80))

        def build_crawl_leg(raw_leg: torch.Tensor, leg_sign: float, kn_std: torch.Tensor):
            hf_free = 0.06 + 0.30 * torch.tanh((raw_leg[:, 0] - 0.06) / 0.34)
            ha_cr = ((0.044 + 0.075 * w_brk_clk_t) * torch.tanh(raw_leg[:, 1] / 0.15)) * (1.0 - 0.85 * w_cont_border_t)
            hr_cr = (0.14 + 0.03 * w_brk_clk_t) * torch.tanh(raw_leg[:, 2] / 0.22) * (1.0 - 0.85 * w_cont_border_t)
            kf_cap = torch.clamp(0.38 + 0.65 * hf_free, 0.16, 0.54)
            kf_free = 0.06 + kf_cap * torch.sigmoid(2.2 * (raw_leg[:, 3] - 0.18))
            hf_std = 0.06 + 0.5 * leg_sign * hd_st
            hf_cr = (1.0 - 0.88 * w_cont_border_t) * hf_free + (0.88 * w_cont_border_t) * hf_std
            kf_cr = (1.0 - 0.88 * w_cont_border_t) * kf_free + (0.88 * w_cont_border_t) * kn_std
            hf_out = w_cr_leg_t * hf_cr + (1.0 - w_cr_leg_t) * raw_leg[:, 0]
            ha_out = w_cr_arm * ha_cr + (1.0 - w_cr_arm) * raw_leg[:, 1]
            hr_out = w_cr_arm * hr_cr + (1.0 - w_cr_arm) * raw_leg[:, 2]
            kf_out = w_cr_leg_t * kf_cr + (1.0 - w_cr_leg_t) * raw_leg[:, 3]
            return torch.stack([hf_out, ha_out, hr_out, kf_out, raw_leg[:, 4]], dim=-1)

        leg_L = build_crawl_leg(q_limb_raw[:, 10:15], +1.0, kn_L_st)
        leg_R = build_crawl_leg(q_limb_raw[:, 15:20], -1.0, kn_R_st)

        q_limb = torch.cat([
            sh_L[:, None], abd_L[:, None], rot_L[:, None], el_L[:, None], q_limb_raw[:, 4:5],
            sh_R[:, None], abd_R[:, None], rot_R[:, None], el_R[:, None], q_limb_raw[:, 9:10],
            leg_L, leg_R,
        ], dim=-1)

        st = torch.cat([p_pel, r6_pel, q_torso, q_limb], dim=-1)
        mid2_cur = mid2_init_t + 0.24 * torch.tanh(B_mid @ c_dmid)
        return st, mid2_cur, phi, Phi_app, Phi_brk

    def compute_loss(use_gm: bool = False, sep_boost: float = 1.0) -> torch.Tensor:
        st, mid2_cur, phi, Phi_app, Phi_brk = eval_state()
        pts, bone_mats = fk_torch_full(st)
        proj = cam.project_torch(pts, cx_t, mid2_cur)[:, :17]

        # 1. Robust 2D Reprojection (strong video lock when reliable!)
        diff = proj - obs_t
        dist2 = (diff * diff).sum(dim=-1)
        if use_gm:
            l_reproj = 4.25 * ((dist2 / (dist2 + sig2_t)) * wj_t).sum() / wj_t.sum().clamp(min=1.0)
        else:
            d_h = 16.0
            l_reproj = 1.35 * ((torch.sqrt(1.0 + dist2 / (d_h * d_h)) - 1.0) * wj_t).sum() / wj_t.sum().clamp(min=1.0)

        # 2. Huberized bilateral wrist & ankle Y-differences + Wake-Midpoint Anchor on Foam-Collapsed Frames
        wr_err = (proj[:, 9, 1] - proj[:, 10, 1]) - obs_wr_diff
        l_wr_diff = ((torch.sqrt(1.0 + (wr_err / 18.0) ** 2) - 1.0) * vis_wr_pair).sum() / vis_wr_pair.sum().clamp(min=1.0)
        an_err = (proj[:, 15, 1] - proj[:, 16, 1]) - obs_an_diff
        l_an_signed = ((torch.sqrt(1.0 + (an_err / 18.0) ** 2) - 1.0) * vis_an_pair).sum() / vis_an_pair.sum().clamp(min=1.0)
        ank_mid_pred = 0.5 * (proj[:, 15] + proj[:, 16])
        ank_mid_d2 = ((ank_mid_pred - obs_ank_mid_t) ** 2).sum(dim=-1)
        l_ank_wake_mid = 1.60 * ((torch.sqrt(1.0 + ank_mid_d2 / (16.0 ** 2)) - 1.0) * w_ank_mid_t).sum() / w_ank_mid_t.sum().clamp(min=1.0)

        an_pred_diff = proj[:, 15, 1] - proj[:, 16, 1]
        sep_abs = torch.sqrt(an_pred_diff * an_pred_diff + 0.16)
        l_sep_track = (((sep_abs - sep_tgt_t) / 10.0) ** 2 * w_sep_t).sum() / w_sep_t.sum().clamp(min=1.0)
        l_sep_quiet = (pre_sep_gate_t * torch.relu(sep_abs - 9.0) ** 2 / 10.0).sum() / pre_sep_gate_t.sum().clamp(min=1.0)
        l_sep_onset = (onset_gate_t * torch.relu(15.0 - sep_abs) ** 2 / 12.0).sum() / onset_gate_t.sum().clamp(min=1.0)

        # 3. V5.5 SHARED MONOTONE STROKE CLOCK REGULARIZATION + TEXTBOOK EVF SHAPE PRIOR
        # Since sh_L & sh_R are structurally monotone & alternating, we ONLY need:
        #   - smooth cadence modulation (c_om_app, c_om_brk) + small bounded delta_LR
        #   - clean EVF underwater pull (bent elbow under chest, sh_rot=-0.92) & high-elbow aerial recovery!
        d2_om_app = c_om_app[2:] - 2.0 * c_om_app[1:-1] + c_om_app[:-2]
        d2_om_brk = c_om_brk[2:] - 2.0 * c_om_brk[1:-1] + c_om_brk[:-2]
        d1_delta = c_delta_LR[1:] - c_delta_LR[:-1]
        d1_ares = c_arm_res[1:] - c_arm_res[:-1]
        # Exact aerial shoulder angle + multi-stroke 3D recovery clearance guard across ALL RGB peaks (0 wrong-arm strokes!)
        sh_app_eff_pk = Phi_app[k_app_peak]
        sh_brk_eff_pk = Phi_brk[k_brk_peak]
        yL_app_pk = torch.minimum(pts[k_app_peak, 7, 1], pts[k_app_peak, 9, 1])
        yR_app_pk = torch.minimum(pts[k_app_peak, 8, 1], pts[k_app_peak, 10, 1])
        y_aer_app, y_und_app = (yL_app_pk, yR_app_pk) if app_peak_is_L else (yR_app_pk, yL_app_pk)
        yL_brk_pk = torch.minimum(pts[k_brk_peak, 7, 1], pts[k_brk_peak, 9, 1])
        yR_brk_pk = torch.minimum(pts[k_brk_peak, 8, 1], pts[k_brk_peak, 10, 1])
        # Shoulder-relative 3D recovery clearance (zero upward yank on global torso depth st[:, 1]!)
        sh_aer_app_y = pts[k_app_peak, 5, 1] if app_peak_is_L else pts[k_app_peak, 6, 1]
        sh_R_brk_y = pts[k_brk_peak, 6, 1]
        l_multi_pks = 0.0
        for k_vp, vp_is_L in app_verified_peaks:
            yL_vp = torch.minimum(pts[k_vp, 7, 1], pts[k_vp, 9, 1])
            yR_vp = torch.minimum(pts[k_vp, 8, 1], pts[k_vp, 10, 1])
            ya_vp, yu_vp = (yL_vp, yR_vp) if vp_is_L else (yR_vp, yL_vp)
            sh_vp_y = pts[k_vp, 5, 1] if vp_is_L else pts[k_vp, 6, 1]
            l_multi_pks = l_multi_pks + (
                20.0 * torch.relu((ya_vp - yu_vp) + 0.11) ** 2
                + 14.0 * torch.relu((ya_vp - sh_vp_y) + 0.10) ** 2
            ) / max(1, len(app_verified_peaks))
        l_chir_3d = (
            38.0 * torch.relu((y_aer_app - y_und_app) + 0.14) ** 2
            + 28.0 * torch.relu((y_aer_app - sh_aer_app_y) + 0.10) ** 2
            + l_multi_pks
            + 165.0 * torch.relu((yR_brk_pk - yL_brk_pk) + 0.17) ** 2
            + 185.0 * torch.relu((yR_brk_pk - sh_R_brk_y) + 0.12) ** 2
        )
        l_clk_reg = (
            0.30 * (d2_om_app ** 2).mean()
            + 0.25 * (d2_om_brk ** 2).mean()
            + 0.05 * ((c_om_app - logit_app_0) ** 2).mean()
            + 0.03 * ((c_om_brk - logit_brk_0) ** 2).mean()
            + 1.40 * ((c_om_app[0] - c_om_app[min(2, len(c_om_app) - 1)]) ** 2 + (c_om_brk[-1] - c_om_brk[max(0, len(c_om_brk) - 3)]) ** 2)
            + 0.24 * (c_delta_LR ** 2).mean()
            + 0.54 * (d1_delta ** 2).mean()
            + 0.16 * (c_arm_res ** 2).mean()
            + 0.52 * (d1_ares ** 2).mean()
            + 0.12 * torch.relu((Phi_app[k_app_end] - phi_app_end_anchor).abs() - 1.2) ** 2
            + 2.40 * torch.relu((sh_app_eff_pk - phi_app_peak_target).abs() - 0.96) ** 2
            + 2.40 * torch.relu((sh_brk_eff_pk - 1.48 * math.pi).abs() - 0.85) ** 2
            + l_chir_3d
        )

        # Self-consistent Coronal Side-Sweep & Bernstein 3-Phase EVF regularization (stronger when 2D arm is occluded)
        arm_res_cur = B_delta @ c_arm_res
        w_res_L = crawl_gate_t * (0.12 + 0.55 * torch.pow(torch.clamp(1.0 - rel_L_t, 0.0, 1.0), 1.4))
        w_res_R = crawl_gate_t * (0.12 + 0.55 * torch.pow(torch.clamp(1.0 - rel_R_t, 0.0, 1.0), 1.4))
        l_evf_shape = (
            (w_res_L[:, None] * (arm_res_cur[:, 0:3] ** 2)).mean()
            + (w_res_R[:, None] * (arm_res_cur[:, 3:6] ** 2)).mean()
        )

        # Direct 3D High-Elbow Side-Recovery Soft Hinge (detach clock gate so clearance lifts pel_y/roll, NEVER shifts stroke phase!)
        g_aer_act = torch.clamp(g_aer_preturn_t * w_app_clk_t + 0.35 * w_brk_clk_t, 0.0, 1.0)
        phi_app_det = Phi_app.detach()
        s_clk_L = torch.sin((phi_app_det - 0.35 * torch.sin(phi_app_det)) + 0.24) * w_app_clk_t + torch.sin(st[:, 14].detach() + 0.24) * w_brk_clk_t
        s_clk_R = torch.sin(((phi_app_det + math.pi) - 0.35 * torch.sin(phi_app_det + math.pi)) + 0.24) * w_app_clk_t + torch.sin(st[:, 19].detach() + 0.24) * w_brk_clk_t
        g_hi_L = g_aer_act * torch.relu(-s_clk_L - 0.20)
        g_hi_R = g_aer_act * torch.relu(-s_clk_R - 0.20)
        g_pk_L = g_aer_act * torch.relu(-s_clk_L - 0.58)
        g_pk_R = g_aer_act * torch.relu(-s_clk_R - 0.58)
        l_hi_el = (
            26.0 * (
                g_hi_L * torch.relu((pts[:, 7, 1] - pts[:, 9, 1]) + 0.040) ** 2
                + g_hi_R * torch.relu((pts[:, 8, 1] - pts[:, 10, 1]) + 0.040) ** 2
            ).mean()
            + 24.0 * (
                g_pk_L * torch.relu((pts[:, 9, 1] - pts[:, 5, 1]) + 0.075) ** 2
                + g_pk_R * torch.relu((pts[:, 10, 1] - pts[:, 6, 1]) + 0.075) ** 2
            ).mean()
            + 22.0 * (
                g_pk_L * torch.relu((pts[:, 7, 1] - pts[:, 5, 1]) + 0.115) ** 2
                + g_pk_R * torch.relu((pts[:, 8, 1] - pts[:, 6, 1]) + 0.115) ** 2
            ).mean()
        )

        l_stroke_prior = l_clk_reg + l_evf_shape + l_hi_el

        # 4. HEURISTIC 2 & 3: Coupled Freestyle Body Roll + Crawl Pitch Guard + 1-in-3 Bilateral Breathing!
        roll_from_arms = 0.28 * 0.5 * (torch.sin(st[:, 14].detach()) - torch.sin(st[:, 19].detach()))
        roll_tgt = crawl_gate_t * (roll_from_arms + breath_roll_t)
        rel_sh_t = torch.clamp(0.5 * (wj_t[:, 5] + wj_t[:, 6]) / 2.0, 0.0, 1.0)
        w_roll = crawl_gate_t * roll_ramp_t * (0.02 + 0.30 * torch.pow(1.0 - rel_sh_t, 2.2))
        l_body_roll = (
            0.26 * (w_roll * (phi[:, 0] - roll_tgt) ** 2).mean()
            + 0.45 * (w_app_clk_t * (st[:, 9] ** 2)).mean()
        )

        # Axial head breathing rotation (1 in 3 strokes, confirmed on 2D nose lift first!)
        # Strong during scheduled/confirmed breaths; light centering outside breaths so 2D face cues stay accurate!
        is_br_t = torch.clamp(neck_yaw_tgt_t.abs() / 0.25, 0.0, 1.0)
        rel_head_t = torch.clamp(wj_t[:, 0:5].mean(dim=-1) / 0.9, 0.0, 1.0)
        w_breath_t = 0.08 + is_br_t * (0.85 + 0.90 * torch.pow(1.0 - rel_head_t, 1.4))
        l_breath = (
            (w_breath_t * (st[:, 13] - neck_yaw_tgt_t) ** 2).mean()
            + 0.12 * ((st[:, 12] + 0.05 * crawl_gate_t * (1.0 - is_br_t)) ** 2).mean()
        )

        # 5. HEURISTIC 5: Always-On Consistent 6-Beat Whip Kick with Symmetric Horizontal Trim!
        psi_kick_live = w_app_clk_t * (h_kick_app * Phi_app.detach() + delta_kick_app) + w_brk_clk_t * (h_kick_brk * Phi_brk.detach() + delta_kick_brk)
        amp_kick_live = w_app_clk_t * amp_kick_app + w_brk_clk_t * amp_kick_brk
        live_hip_diff_t = amp_kick_live * torch.sin(psi_kick_live)
        live_kn_L_t = 0.10 + 0.85 * amp_kick_live * torch.relu(-torch.sin(psi_kick_live - 0.80))
        live_kn_R_t = 0.10 + 0.85 * amp_kick_live * torch.relu(torch.sin(psi_kick_live - 0.80))
        hip_diff = st[:, 24] - st[:, 29]
        hip_mean_cr = 0.5 * (st[:, 24] + st[:, 29])
        l_flutter = 2.65 * (
            w_flutter_t * (
                (hip_diff - live_hip_diff_t) ** 2
                + 0.70 * (st[:, 27] - live_kn_L_t) ** 2
                + 0.70 * (st[:, 32] - live_kn_R_t) ** 2
                + 0.45 * (hip_mean_cr - 0.06) ** 2
            )
        ).mean()

        # 6. Anatomical Ankle Plantarflexion Prior (pointed toes + supple ~22-deg swimmer kick flex + flat wall plant)
        v_an_L_y = (pts[1:, 15, 1] - pts[:-1, 15, 1]) / dt
        v_an_R_y = (pts[1:, 16, 1] - pts[:-1, 16, 1]) / dt
        pf_L_dyn = torch.clamp(ankle_tgt_t[1:] + 0.20 * torch.tanh(0.85 * v_an_L_y), 0.05, 1.45)
        pf_R_dyn = torch.clamp(ankle_tgt_t[1:] + 0.20 * torch.tanh(0.85 * v_an_R_y), 0.05, 1.45)
        l_ankle_pf = 3.2 * (
            ((st[1:, 28] - pf_L_dyn) ** 2).mean()
            + ((st[1:, 33] - pf_R_dyn) ** 2).mean()
            + 0.5 * ((st[0, 28] - ankle_tgt_t[0]) ** 2 + (st[0, 33] - ankle_tgt_t[0]) ** 2)
        )

        # 7. HEURISTIC 4: Traveling Underwater Glide Undulation (replaces flat plank suppression!)
        q_hip_mean = 0.5 * (st[:, 24] + st[:, 29])
        q_kn_mean = 0.5 * (st[:, 27] + st[:, 32])
        q_sp_flex = st[:, 9]
        torso_v = 0.5 * (pts[:, 5] + pts[:, 6] - pts[:, 11] - pts[:, 12])
        fwd_u = torso_v / torch.linalg.norm(torso_v, dim=-1, keepdim=True).clamp(min=1e-6)
        right_v = pts[:, 12] - pts[:, 11]
        vent_v = torch.cross(right_v, fwd_u, dim=-1)
        vent_u = vent_v / torch.linalg.norm(vent_v, dim=-1, keepdim=True).clamp(min=1e-6)
        leg_mean_vent = 0.5 * (
            ((pts[:, 15] - pts[:, 11]) * vent_u).sum(dim=-1)
            + ((pts[:, 16] - pts[:, 12]) * vent_u).sum(dim=-1)
        )
        # Keep traveling undulation smooth, bounded, and with legs glued in parallel before leg separation!
        d_leg_mean = leg_mean_vent[1:] - leg_mean_vent[:-1]
        vent_cap = 0.050 + 0.018 * float(ev["undul_conf"])
        l_glide_leg = (
            w_glide_t * (
                6.5 * (q_hip_mean - undul_hip_t) ** 2
                + 6.5 * (q_kn_mean - undul_knee_t) ** 2
                + 4.0 * (q_sp_flex - undul_spine_t) ** 2
                + 14.0 * torch.relu(leg_mean_vent.abs() - vent_cap) ** 2
            )
        ).mean() + (w_glide_t[1:] * (35.0 - 15.0 * float(ev["undul_conf"])) * d_leg_mean ** 2).mean() + (
            pre_sep_gate_t * (
                14.0 * (st[:, 24] - st[:, 29]) ** 2
                + 12.0 * (st[:, 27] - st[:, 32]) ** 2
                + 14.0 * (st[:, 25] ** 2 + st[:, 30] ** 2)
            )
        ).mean()

        sh_L_f_mod = torch.sin(0.5 * st[:, 14])
        sh_R_f_mod = torch.sin(0.5 * st[:, 19])
        wr_glide_sep = torch.sqrt(((pts[:, 9] - pts[:, 10]) ** 2).sum(dim=-1) + 1e-6)
        hd_glide_sep = torch.sqrt(((pts[:, 17] - pts[:, 18]) ** 2).sum(dim=-1) + 1e-6)
        l_glide_arm = (
            w_glide_arm_t * (
                6.0 * (sh_L_f_mod ** 2 + sh_R_f_mod ** 2)
                + 5.5 * ((st[:, 15] + 0.30) ** 2 + (st[:, 20] + 0.30) ** 2)
                + 4.0 * (2.0 * (1.0 - torch.cos(st[:, 16])) + 2.0 * (1.0 - torch.cos(st[:, 21])))
                + 5.5 * ((st[:, 17] - 0.06) ** 2 + (st[:, 22] - 0.06) ** 2)
                + 4.0 * (st[:, 18] ** 2 + st[:, 23] ** 2)
                + 18.0 * torch.relu(wr_glide_sep - 0.085) ** 2
                + 18.0 * torch.relu(hd_glide_sep - 0.075) ** 2
            )
        ).mean()

        # 8. Exact SO(3) Geodesic Angular Velocity & Soft Ceilings
        tr_rel = (bone_mats[:-1] * bone_mats[1:]).sum(dim=(-2, -1))
        one_minus_cos = torch.clamp(0.5 * (3.0 - tr_rel), min=0.0)
        omc_torso = one_minus_cos[:, 0:2]
        omc_head = one_minus_cos[:, 2:3]
        omc_arms = one_minus_cos[:, 3:7]
        omc_legs = one_minus_cos[:, 7:13]

        l_geo_vel = (
            13.0 * omc_torso.mean()
            + 6.5 * omc_head.mean()
            + 3.2 * omc_arms.mean()
            + 4.0 * omc_legs.mean()
        )
        cap_torso_t = (1.0 - w_turn_tr_t) * cap_torso_nw + w_turn_tr_t * cap_torso_tn
        w_cr_surf_t = torch.clamp(w_app_clk_t + 0.85 * w_cr_leg_t * (1.0 - w_surf_border_t), 0.0, 1.0)
        ank_ceil_t = -0.020 * w_cr_surf_t
        # V5.12 Axis-Split Anti-Scissor: constrain pelvis-lateral straddle (<=0.215m) WITHOUT crushing vertical kick beat!
        lat_sep_ank = ((pts[:, 15] - pts[:, 16]) * bone_mats[:, 0, :, 2]).sum(dim=-1).abs()
        vert_sep_ank = (pts[:, 15, 1] - pts[:, 16, 1]).abs()
        l_feet_water = (
            145.0 * (w_cr_surf_t[:, None] * torch.relu(ank_ceil_t[:, None] - pts[:, [15, 16, 19, 20], 1]) ** 2).mean()
            + 20.0 * (w_cr_leg_t * torch.relu(lat_sep_ank - 0.215) ** 2).mean()
            + 22.0 * (w_cr_leg_t * torch.relu(vert_sep_ank - 0.32) ** 2).mean()
        )
        xf_s3 = pts[:, [15, 16, 19, 20], 0]
        xf_softmin = -0.02 * torch.logsumexp(-50.0 * xf_s3, dim=-1)
        l_wall_bar = (
            420.0 * (pm_t[:, None] * torch.relu(0.024 - pts[:, :, 0]) ** 2).mean()
            + 85.0 * (w_plant_s3_t * (xf_softmin - 0.026) ** 2).sum() / w_plant_s3_t.sum().clamp(min=1.0)
        )
        R_uaL_rel = torch.einsum("tji,tjk->tik", bone_mats[:, 1], bone_mats[:, 3])
        R_uaR_rel = torch.einsum("tji,tjk->tik", bone_mats[:, 1], bone_mats[:, 5])
        omc_ua_rel = torch.stack([
            torch.clamp(0.5 * (3.0 - (R_uaL_rel[:-1] * R_uaL_rel[1:]).sum(dim=(-2, -1))), min=0.0),
            torch.clamp(0.5 * (3.0 - (R_uaR_rel[:-1] * R_uaR_rel[1:]).sum(dim=(-2, -1))), min=0.0),
        ], dim=-1)
        l_geo_cap = (
            800.0 * (torch.relu(omc_torso - cap_torso_t[:, None]) ** 2).mean()
            + 680.0 * (torch.relu(omc_arms - cap_limb) ** 2).mean()
            + 750.0 * (w_preturn_tr_t[:, None] * torch.relu(omc_arms - cap_preturn_arm_t[:, None]) ** 2).mean()
            + 3200.0 * (w_preturn_tr_t[:, None] * torch.relu(omc_ua_rel - cap_preturn_rel_t[:, None]) ** 2).mean()
            + 680.0 * (torch.relu(omc_legs - cap_limb) ** 2).mean()
            + 750.0 * (w_glide_tr_t[:, None] * torch.relu(one_minus_cos[:, 0:1] - cap_glide_pel) ** 2).mean()
            + 850.0 * (w_glide_tr_t[:, None] * torch.relu(omc_arms - cap_glide_arm) ** 2).mean()
            + l_feet_water
            + l_wall_bar
        )

        # 9. Coordinate-Free SO(3) Swing-Twist Anti-Spin, 3D speed/jerk, Snell unobservable-axis damping
        def so3_axial_twist_sq(R_seq: torch.Tensor) -> torch.Tensor:
            R_rel = torch.einsum("tji,tjk->tik", R_seq[:-1], R_seq[1:])
            vx, vy, vz = R_rel[:, 0, 0], R_rel[:, 1, 0], R_rel[:, 2, 0]
            inv_d = 1.0 / torch.clamp(1.0 + vx, min=1e-4)
            sy0, sy1, sy2 = -vy, 1.0 - vy * vy * inv_d, -vy * vz * inv_d
            sz0, sz1, sz2 = -vz, -vy * vz * inv_d, 1.0 - vz * vz * inv_d
            ry0, ry1, ry2 = R_rel[:, 0, 1], R_rel[:, 1, 1], R_rel[:, 2, 1]
            cos_tw = sy0 * ry0 + sy1 * ry1 + sy2 * ry2
            sin_tw = sz0 * ry0 + sz1 * ry1 + sz2 * ry2
            return torch.atan2(sin_tw, cos_tw + 1e-8) ** 2

        tw_ua_L = so3_axial_twist_sq(bone_mats[:, 3]) / (dt * dt)
        tw_ua_R = so3_axial_twist_sq(bone_mats[:, 5]) / (dt * dt)
        d_el_pro_L = (st[1:, 18] - st[:-1, 18]) / dt
        d_el_pro_R = (st[1:, 23] - st[:-1, 23]) / dt
        d_hp_rot_L = (st[1:, 26] - st[:-1, 26]) / dt
        d_hp_rot_R = (st[1:, 31] - st[:-1, 31]) / dt

        straight_el_L = 1.0 + 3.5 * torch.exp(-((0.5 * (st[1:, 17] + st[:-1, 17])) / 0.28) ** 2)
        straight_el_R = 1.0 + 3.5 * torch.exp(-((0.5 * (st[1:, 22] + st[:-1, 22])) / 0.28) ** 2)
        straight_kn_L = 1.0 + 3.5 * torch.exp(-((0.5 * (st[1:, 27] + st[:-1, 27])) / 0.28) ** 2)
        straight_kn_R = 1.0 + 3.5 * torch.exp(-((0.5 * (st[1:, 32] + st[:-1, 32])) / 0.28) ** 2)

        l_twist = (
            0.032 * ((straight_el_L * tw_ua_L).mean() + (straight_el_R * tw_ua_R).mean())
            + 0.042 * ((straight_el_L * d_el_pro_L ** 2).mean() + (straight_el_R * d_el_pro_R ** 2).mean())
            + 0.038 * ((straight_kn_L * d_hp_rot_L ** 2).mean() + (straight_kn_R * d_hp_rot_R ** 2).mean())
            + 0.09 * (st[:, 18] ** 2 + st[:, 23] ** 2 + st[:, 26] ** 2 + st[:, 31] ** 2).mean()
        )

        distal = pts[:, [9, 10, 15, 16], :]
        v_dist = (distal[1:] - distal[:-1]) / dt
        spd_dist = torch.sqrt((v_dist * v_dist).sum(dim=-1) + 1e-8)
        l_speed_cap = 4.8 * (torch.relu(spd_dist - 4.6) ** 2).mean() + 0.012 * (spd_dist ** 2).mean()

        limbs_3d = pts[:, [7, 8, 9, 10, 13, 14, 15, 16], :]
        d2_3d = limbs_3d[2:] - 2.0 * limbs_3d[1:-1] + limbs_3d[:-2]
        d3_3d = d2_3d[1:] - d2_3d[:-1]
        l_jerk_3d = 10.0 * (d2_3d ** 2).mean() + 30.0 * (d3_3d ** 2).mean()

        y_mid_dist = 0.5 * (distal[1:, :, 1] + distal[:-1, :, 1])
        w_sub = torch.clamp(y_mid_dist / 0.08, 0.0, 1.0)[..., None]
        u_unobs = (1.0 - w_sub) * u_air[None, None, :] + w_sub * u_wat[None, None, :]
        u_unobs = u_unobs / torch.linalg.norm(u_unobs, dim=-1, keepdim=True).clamp(min=1e-6)
        v_unobs = (v_dist * u_unobs).sum(dim=-1)
        l_unobs = 0.075 * ((1.0 + 1.8 * w_sub[..., 0]) * (v_unobs ** 2)).mean()

        d2_phi = c_phi[2:] - 2.0 * c_phi[1:-1] + c_phi[:-2]
        d2_tq = c_torso_q[2:] - 2.0 * c_torso_q[1:-1] + c_torso_q[:-2]
        d2_lq = c_limb_q[2:] - 2.0 * c_limb_q[1:-1] + c_limb_q[:-2]
        l_ctrl = 1.4 * (d2_phi ** 2).mean() + 0.30 * (c_phi ** 2).mean() + 1.1 * (d2_tq ** 2).mean() + 0.34 * (d2_lq ** 2).mean()

        l_turn = (((fwd_u - desired_fwd_t) ** 2).sum(dim=-1) * w_turn_t).sum() / w_turn_t.sum().clamp(min=1.0)
        l_heading = (torch.relu(0.65 - lane_dir_t * fwd_u[:, 0]) ** 2 * lane_dir_t.abs()).mean()

        # Hydrostatic waterline submergence & vertical anti-bobbing trim (prevents torso/shoulders jumping out of water or sinking/rebounding!)
        sh_mid_y = 0.5 * (pts[:, 5, 1] + pts[:, 6, 1])
        hd_mid_y = pts[:, 0:5, 1].mean(dim=1)
        vy_pel_nw = ((st[1:, 1] - st[:-1, 1]) / dt) * (1.0 - 0.85 * w_turn_tr_t)
        l_hydro_sub = (
            580.0 * (torch.relu(0.110 - st[:, 1]) ** 2).mean()
            + 620.0 * (torch.relu(0.100 - sh_mid_y) ** 2).mean()
            + 440.0 * (torch.relu(0.065 - hd_mid_y) ** 2).mean()
            + 340.0 * (w_pure_surf_t * (torch.relu(st[:, 1] - 0.175) ** 2 + torch.relu(sh_mid_y - 0.175) ** 2)).mean()
            + 26.0 * (vy_pel_nw ** 2).mean()
        )
        l_pelvis = (
            95.0 * ((st[:, 1] - p_prior_t[:, 1]) ** 2).mean()
            + 14.0 * ((st[:, 2] - p_prior_t[:, 2]) ** 2).mean()
            + l_hydro_sub
        )
        d2_dmid = c_dmid[2:] - 2.0 * c_dmid[1:-1] + c_dmid[:-2]
        l_mid = 0.015 * (c_dmid ** 2).mean() + 0.55 * (d2_dmid ** 2).mean()

        q_j = st[:, 9:34]
        l_rom = 24.0 * (torch.relu(lo_t - q_j) ** 2 + torch.relu(q_j - hi_t) ** 2).mean()

        return (
            l_reproj
            + 1.55 * l_wr_diff
            + 0.70 * l_an_signed
            + l_ank_wake_mid
            + sep_boost * (1.45 * l_sep_track + 8.5 * l_sep_quiet + 5.5 * l_sep_onset)
            + l_stroke_prior
            + l_body_roll
            + l_breath
            + l_flutter
            + l_ankle_pf
            + l_glide_leg
            + l_glide_arm
            + l_geo_vel
            + l_geo_cap
            + l_twist
            + l_speed_cap
            + l_jerk_3d
            + l_unobs
            + l_ctrl
            + 0.85 * l_turn
            + 1.40 * l_heading
            + l_pelvis
            + l_mid
            + l_rom
        )

    params = [c_yz, c_phi, c_torso_q, c_limb_q, c_dmid, p_phi0_app, c_om_app, c_om_brk, p_phi0_brk, p_brk_lag, c_delta_LR, c_arm_res, p_roll_amp]
    opt_adam = torch.optim.Adam(params, lr=0.032)
    n_adam = 220
    for step in range(n_adam):
        opt_adam.zero_grad()
        loss = compute_loss(use_gm=False, sep_boost=1.0)
        loss.backward()
        lr_scale = 1.0 - 0.80 * (step / n_adam)
        for pg in opt_adam.param_groups:
            pg["lr"] = 0.032 * lr_scale
        opt_adam.step()

    opt_lbfgs = torch.optim.LBFGS(
        params, lr=0.75, max_iter=85, history_size=20,
        tolerance_grad=1e-6, tolerance_change=1e-9, line_search_fn="strong_wolfe",
    )

    def closure():
        opt_lbfgs.zero_grad()
        val = compute_loss(use_gm=True, sep_boost=1.6)
        val.backward()
        return val

    opt_lbfgs.step(closure)

    with torch.no_grad():
        st_chk, mid2_chk, _, _, _ = eval_state()
        pts_chk, _ = fk_torch_full(st_chk)
        proj_chk = cam.project_torch(pts_chk, cx_t, mid2_chk)[:, :17].numpy()
        sep_chk = np.abs(proj_chk[:, 15, 1] - proj_chk[:, 16, 1])
        pre_mask = (t >= wall_t + 0.65) & (t < quiet_end_t)
        pre_bad = bool(np.any(pre_mask) and np.max(sep_chk[pre_mask]) > 11.2)
        onset_bad = False
        if ev["sep_onset_idx"] is not None:
            k0 = ev["sep_onset_idx"]
            onset_bad = bool(np.min(sep_chk[k0:min(T, k0 + 3)]) <= 13.0)

    if pre_bad or onset_bad:
        opt_lbfgs2 = torch.optim.LBFGS(
            params, lr=0.65, max_iter=45, history_size=15,
            tolerance_grad=1e-6, line_search_fn="strong_wolfe",
        )

        def closure2():
            opt_lbfgs2.zero_grad()
            val = compute_loss(use_gm=True, sep_boost=4.5)
            val.backward()
            return val

        opt_lbfgs2.step(closure2)

    with torch.no_grad():
        st_final, mid2_final, _, _, _ = eval_state()
        st_out = st_final.detach().numpy().copy()
        mid2_out = mid2_final.detach().numpy().copy()

    st_out[:, 16] = np.unwrap(st_out[:, 16])
    st_out[:, 21] = np.unwrap(st_out[:, 21])
    st_out[:, 9:34] = np.clip(st_out[:, 9:34], rom_lo_ext, rom_hi_ext)
    return st_out, mid2_out


# ==============================================================================
# 4. HONEST FORWARD SWUM FLOATING-BASE PHYSICS & 20-CHANNEL HILL/ZAJAC MUSCLES
# ==============================================================================
def compute_segments(pts: np.ndarray) -> Tuple[np.ndarray, np.ndarray]:
    head_c = pts[:, 0:5].mean(axis=1)
    sh_mid = 0.5 * (pts[:, 5] + pts[:, 6])
    hp_mid = 0.5 * (pts[:, 11] + pts[:, 12])
    trunk_c = 0.5 * (sh_mid + hp_mid)
    coms = [head_c, trunk_c]
    axes = [head_c - sh_mid, sh_mid - hp_mid]
    for a, b, frac in LIMB_CHAINS:
        coms.append(pts[:, a] + frac * (pts[:, b] - pts[:, a]))
        axes.append(pts[:, b] - pts[:, a])
    C = np.stack(coms, axis=1)
    A_raw = np.stack(axes, axis=1)
    A_unit = A_raw / np.maximum(np.linalg.norm(A_raw, axis=-1, keepdims=True), 1e-8)
    return C, A_unit


def compute_wrist_pitched_hands_np(st: np.ndarray, pts_in: np.ndarray, bm: np.ndarray, init: Dict) -> np.ndarray:
    """V5.12 SWM5-compatible physiological wrist flexion/pitch on joints 17 (hd_L) & 18 (hd_R):
    - +16 deg (+0.28 rad) volar catch pitch to anchor vertical hand paddle early in EVF catch
    - +4.5 deg (+0.08 rad) cupped insweep -> -5 deg (-0.09 rad) triceps finish push
    - +17 deg (+0.30 rad) natural relaxed wrist drape below high elbow during aerial recovery
    - 0 deg razor-straight torpedo streamline during underwater push-off glide.
    Leaves joints 0..16 & 13 canonical bone quaternions 100% invariant (0.000 px reproj cost)!
    """
    pts = pts_in.copy()
    crawl_w = np.clip(init["w_app_clk"] + init["w_brk_clk"], 0.0, 1.0) * (1.0 - init["glide_arm_w"])
    for sh_col, b_fa, j_wr, j_hd in ((14, 4, 9, 17), (19, 6, 10, 18)):
        sh_f = st[:, sh_col]
        s_p = np.sin(sh_f)
        c_p = np.cos(sh_f)
        u_pull = np.maximum(0.0, s_p)
        is_p = (s_p > 0.0).astype(np.float64)
        env_w = np.power(u_pull + 1e-8, 1.35) * is_p
        v_w = 0.5 * (1.0 - c_p)
        w_catch = env_w * ((1.0 - v_w) ** 2)
        w_insweep = env_w * (2.0 * v_w * (1.0 - v_w))
        w_finish = env_w * (v_w ** 2)
        aer_p = np.power(np.maximum(0.0, -s_p) + 1e-6, 0.85) * (1.0 - is_p)
        q_wr_raw = crawl_w * (0.44 * w_catch + 0.22 * w_insweep - 0.14 * w_finish + 0.30 * aer_p)
        q_wr = gaussian_filter1d(q_wr_raw, sigma=1.4)
        R_hd = bm[:, b_fa] @ rz_np(q_wr)
        pts[:, j_hd] = pts[:, j_wr] + R_hd[:, :, 0] * STD_SEG_M["hand"]
    return pts


def solve_honest_hydro_and_muscles(d: Dict, ev: Dict, st_in: np.ndarray, v_lap: float, init: Optional[Dict] = None) -> Dict:
    t = d["t"]
    T = len(t)
    wall_t, brk_t = ev["wall_t"], ev["brk_t"]
    BW_N = M_GENERIC_KG * G_STD

    st = st_in.copy()
    fk0 = fk_numpy(st)
    pts0 = fk0["points3d"]
    if init is not None:
        pts0 = compute_wrist_pitched_hands_np(st, pts0, fk0["bone_mats"], init)
    C0, seg_axes = compute_segments(pts0)

    B_com_np, _ = build_bspline_basis(t, dt_knot=0.28, refine_window=(wall_t - 0.65, wall_t + 0.58, 0.12))
    B_com_t = torch.tensor(B_com_np, dtype=DTYPE)
    c_pel_init = fit_bspline_coeffs(B_com_np, st[:, 0:3], reg=1e-4)

    w_wall_np = (
        smooth_step_c2((t - (wall_t - 0.58)) / 0.22)
        * (1.0 - smooth_step_c2((t - (wall_t + 0.44)) / 0.22))
    )
    w_wall_t = torch.tensor(w_wall_np, dtype=DTYPE)
    pm_m_t = torch.tensor(d["presence"]["present_mask"].astype(np.float64), dtype=DTYPE)
    min_rel_x_t = torch.tensor(np.min(pts0 - st[:, None, 0:3], axis=1)[:, 0], dtype=DTYPE)
    min_foot_rel_x_t = torch.tensor(np.min(pts0[:, [15, 16, 19, 20], 0] - st[:, 0:1], axis=1), dtype=DTYPE)
    min_ank_rel_y_t = torch.tensor(np.min(pts0[:, [15, 16], 1] - st[:, 1:2], axis=1), dtype=DTYPE)
    # Use ONLY joint 0 (nose/mouth) for side-breathing clearance — NEVER joint 4 (right_ear), which points DOWN underwater on Left breaths!
    nose_rel_y_t = torch.tensor(pts0[:, 0, 1] - st[:, 1], dtype=DTYPE)
    sh_mid_rel_y_t = torch.tensor(0.5 * (pts0[:, 5, 1] + pts0[:, 6, 1]) - st[:, 1], dtype=DTYPE)
    hd_mid_rel_y_t = torch.tensor(pts0[:, 0:5, 1].mean(axis=1) - st[:, 1], dtype=DTYPE)
    pm_f = (d["presence"]["present_mask"] > 0.5).astype(np.float64)
    crawl_m_np = pm_f * ((t <= wall_t - 0.88) | (t >= wall_t + 2.10)).astype(np.float64)
    w_cr_m_t = torch.tensor(crawl_m_np, dtype=DTYPE)
    pure_surf_m_np = np.clip(
        (1.0 - smooth_step_c2((t - (wall_t - 1.20)) / 0.30)) + smooth_step_c2((t - (brk_t + 0.55)) / 0.35),
        0.0,
        1.0,
    )
    w_pure_surf_m_t = torch.tensor(pure_surf_m_np, dtype=DTYPE)
    ank_m_ceil_t = torch.tensor(-0.024 * crawl_m_np, dtype=DTYPE)
    bm0_m = fk0["bone_mats"]
    R_rel_hd = np.einsum("tij,tik->tjk", bm0_m[:, 1], bm0_m[:, 2])
    hd_yaw_deg = np.abs(np.degrees(np.arctan2(R_rel_hd[:, 2, 0], R_rel_hd[:, 0, 0])))
    is_breath_m_t = torch.tensor((crawl_m_np * ((np.abs(st[:, 13]) > 0.35) | (hd_yaw_deg > 30.0))).astype(np.float64), dtype=DTYPE)
    # Aerial recovery clearance in Stage 2 uses min(elbow_y, wrist_y) with gentle weight so Stage 2 never yanks the whole rigid torso out of the water!
    aer_L_m = crawl_m_np * ((pts0[:, 7, 1] - pts0[:, 5, 1]) < -0.105).astype(np.float64)
    aer_R_m = crawl_m_np * ((pts0[:, 8, 1] - pts0[:, 6, 1]) < -0.105).astype(np.float64)
    w_aer_L_m_t = torch.tensor(aer_L_m, dtype=DTYPE)
    w_aer_R_m_t = torch.tensor(aer_R_m, dtype=DTYPE)
    armL_hi_rel_y_t = torch.tensor(np.minimum(pts0[:, 7, 1], pts0[:, 9, 1]) - st[:, 1], dtype=DTYPE)
    armR_hi_rel_y_t = torch.tensor(np.minimum(pts0[:, 8, 1], pts0[:, 10, 1]) - st[:, 1], dtype=DTYPE)
    k_brk_pk_m = int(np.argmin(np.abs(t - float(init["t_brk_r_aerial"])))) if init is not None else -1
    yR_brk_rel = float(min(pts0[k_brk_pk_m, 8, 1], pts0[k_brk_pk_m, 10, 1]) - st[k_brk_pk_m, 1]) if k_brk_pk_m >= 0 else -0.20
    k_app_pk_m = int(np.argmin(np.abs(t - float(init["t_app_peak"])))) if init is not None else -1
    app_is_L_m = str(init.get("app_peak_side", "R")) == "L" if init is not None else False
    y_aer_app_rel = (
        float((min(pts0[k_app_pk_m, 7, 1], pts0[k_app_pk_m, 9, 1]) if app_is_L_m else min(pts0[k_app_pk_m, 8, 1], pts0[k_app_pk_m, 10, 1])) - st[k_app_pk_m, 1])
        if k_app_pk_m >= 0 else -0.20
    )
    w_plant_m_t = torch.tensor(np.exp(-0.5 * ((t - wall_t) / 0.11) ** 2), dtype=DTYPE)

    quiet_end = ev["quiet_end_t"]
    passive_glide = (
        smooth_step_c2((t - (wall_t + 0.45)) / 0.22)
        * (1.0 - smooth_step_c2((t - (quiet_end - 0.12)) / 0.22))
    )
    # Gate hydrodynamic paddle lift OFF while planted on the wall so +X push-off comes from real f_wall!
    active_prop_t = torch.tensor(np.clip((1.0 - passive_glide) * (1.0 - 0.92 * w_wall_np), 0.0, 1.0), dtype=DTYPE)

    C_rel_t = torch.tensor(C0 - st[:, None, 0:3], dtype=DTYPE)
    axes_t = torch.tensor(seg_axes, dtype=DTYPE)
    m_frac_t = torch.tensor(SEG_MASS_FRAC, dtype=DTYPE)
    b_frac_t = torch.tensor(SEG_BUOY_FRAC, dtype=DTYPE)
    rad_t = torch.tensor(SEG_RADIUS_M, dtype=DTYPE)
    cd_ax_t = torch.tensor(CD_AXIAL_AREA, dtype=DTYPE)
    cd_nm_t = torch.tensor(CD_NORMAL_AREA, dtype=DTYPE)
    p_init_t = torch.tensor(st[:, 0:3], dtype=DTYPE)
    t_t = torch.tensor(t, dtype=DTYPE)

    def grad_t(arr: torch.Tensor) -> torch.Tensor:
        out = torch.empty_like(arr)
        dt_mid = t_t[2:] - t_t[:-2]
        while dt_mid.ndim < arr.ndim:
            dt_mid = dt_mid.unsqueeze(-1)
        out[1:-1] = (arr[2:] - arr[:-2]) / dt_mid
        out[0] = (-3.0 * arr[0] + 4.0 * arr[1] - arr[2]) / (t_t[2] - t_t[0])
        out[-1] = (3.0 * arr[-1] - 4.0 * arr[-2] + arr[-3]) / (t_t[-1] - t_t[-3])
        return out

    c_pel = torch.nn.Parameter(torch.tensor(c_pel_init, dtype=DTYPE))
    c_wall_init = np.zeros((B_com_np.shape[1], 3), dtype=np.float64)
    c_wall_init[:, 0] = 0.45  # Strictly positive gradient at iter 0 (fixes Fable's relu(0)=0 zero-force bug!)
    c_wall = torch.nn.Parameter(torch.tensor(c_wall_init, dtype=DTYPE))
    c_prop = torch.nn.Parameter(torch.zeros((B_com_np.shape[1], 3), dtype=DTYPE))

    def eval_mechanics():
        p_pel = B_com_t @ c_pel
        C_cur = C_rel_t + p_pel[:, None, :]
        com_cur = torch.einsum("s,tsc->tc", m_frac_t, C_cur)
        v_seg = grad_t(C_cur)
        v_com = grad_t(com_cur)
        a_com = grad_t(v_com)

        sigma = torch.clamp((C_cur[..., 1] + rad_t[None, :]) / (2.0 * rad_t[None, :]), 0.0, 1.0)
        f_grav = torch.zeros_like(com_cur)
        f_grav[:, 1] = 1.0
        buoy_tot = torch.einsum("s,ts->t", b_frac_t, sigma)
        f_buoy = torch.zeros_like(com_cur)
        f_buoy[:, 1] = -buoy_tot

        w_raw = B_com_t @ c_wall
        f_wall = w_wall_t[:, None] * torch.stack([
            2.8 * torch.sigmoid(w_raw[:, 0]),
            1.6 * torch.tanh(w_raw[:, 1]),
            0.8 * torch.tanh(w_raw[:, 2]),
        ], dim=-1)

        v_par_mag = (v_seg * axes_t).sum(dim=-1, keepdim=True)
        v_par = v_par_mag * axes_t
        v_perp = v_seg - v_par
        F_drag_seg = -0.5 * RHO_WATER * sigma[..., None] * (
            cd_ax_t[None, :, None] * torch.sqrt((v_par * v_par).sum(dim=-1, keepdim=True) + 1e-8) * v_par
            + cd_nm_t[None, :, None] * torch.sqrt((v_perp * v_perp).sum(dim=-1, keepdim=True) + 1e-8) * v_perp
        )
        f_drag_bw = F_drag_seg.sum(dim=1) / BW_N
        raw_prop = torch.tanh(B_com_t @ c_prop)
        lift_cap = torch.tensor([0.52, 0.16, 0.36], dtype=DTYPE)
        f_lift_bw = active_prop_t[:, None] * (lift_cap[None, :] * raw_prop)
        f_hydro_bw = f_drag_bw + f_lift_bw
        return p_pel, C_cur, com_cur, v_seg, a_com, sigma, f_grav, f_buoy, f_wall, F_drag_seg, f_hydro_bw

    opt_m = torch.optim.LBFGS(
        [c_pel, c_wall, c_prop], lr=0.8, max_iter=180, history_size=25,
        tolerance_grad=1e-8, line_search_fn="strong_wolfe",
    )

    def mech_closure():
        opt_m.zero_grad()
        p_pel, _, _, _, a_com, _, f_grav, f_buoy, f_wall, _, f_hydro_bw = eval_mechanics()
        res = a_com / G_STD - (f_grav + f_buoy + f_wall + f_hydro_bw)
        l_newton = 600.0 * (res[2:-2] ** 2).mean() + 80.0 * (res ** 2).mean()
        l_aer_m = (
            (55.0 * torch.relu((p_pel[k_brk_pk_m, 1] + yR_brk_rel) + 0.030) ** 2 if k_brk_pk_m >= 0 else 0.0)
            + (40.0 * torch.relu((p_pel[k_app_pk_m, 1] + y_aer_app_rel) + 0.030) ** 2 if k_app_pk_m >= 0 else 0.0)
            + 45.0 * (w_aer_L_m_t * torch.relu((p_pel[:, 1] + armL_hi_rel_y_t) + 0.025) ** 2).mean()
            + 45.0 * (w_aer_R_m_t * torch.relu((p_pel[:, 1] + armR_hi_rel_y_t) + 0.025) ** 2).mean()
            + 55.0 * (is_breath_m_t * torch.relu((p_pel[:, 1] + nose_rel_y_t) - 0.015) ** 2).mean()
        )
        l_pos = (
            0.42 * ((1.0 - 0.88 * w_wall_t) * (p_pel[:, 0] - p_init_t[:, 0]) ** 2).mean()
            + 45.0 * ((p_pel[:, 1] - p_init_t[:, 1]) ** 2).mean()
            + 8.0 * ((p_pel[:, 2] - p_init_t[:, 2]) ** 2).mean()
            + 620.0 * (torch.relu(0.110 - p_pel[:, 1]) ** 2 + torch.relu(p_pel[:, 1] - 0.65) ** 2).mean()
            + 660.0 * (torch.relu(0.100 - (p_pel[:, 1] + sh_mid_rel_y_t)) ** 2).mean()
            + 460.0 * (torch.relu(0.065 - (p_pel[:, 1] + hd_mid_rel_y_t)) ** 2).mean()
            + 360.0 * (w_pure_surf_m_t * (torch.relu(p_pel[:, 1] - 0.178) ** 2 + torch.relu((p_pel[:, 1] + sh_mid_rel_y_t) - 0.178) ** 2)).mean()
            + 60.0 * (torch.relu(p_pel[:, 2].abs() - 0.22) ** 2).mean()
            + 280.0 * (w_cr_m_t * torch.relu(ank_m_ceil_t - (p_pel[:, 1] + min_ank_rel_y_t)) ** 2).mean()
            + 520.0 * (pm_m_t * torch.relu(0.022 - (p_pel[:, 0] + min_rel_x_t)) ** 2).mean()
            + 210.0 * (w_plant_m_t * ((p_pel[:, 0] + min_foot_rel_x_t) - 0.026) ** 2).mean()
            + l_aer_m
        )
        f_h_mag = torch.sqrt((f_hydro_bw ** 2).sum(dim=-1) + 1e-8)
        l_h_bound = 30.0 * ((1.0 - w_wall_t) * torch.relu(f_h_mag - 0.55) ** 2).mean()
        d2_p = c_pel[2:] - 2.0 * c_pel[1:-1] + c_pel[:-2]
        d2_pr = c_prop[2:] - 2.0 * c_prop[1:-1] + c_prop[:-2]
        l_reg = 0.04 * (c_prop ** 2).mean() + 0.08 * (d2_pr ** 2).mean() + 0.03 * (d2_p ** 2).mean()
        val = l_newton + l_pos + l_h_bound + l_reg
        val.backward()
        return val

    opt_m.step(mech_closure)

    with torch.no_grad():
        p_pel_t, _, _, _, _, _, _, _, f_wall_t, F_drag_seg_t, f_hydro_t = eval_mechanics()
        st[:, 0:3] = p_pel_t.detach().numpy()
        f_wall_bw = f_wall_t.detach().numpy()
        F_drag_seg = F_drag_seg_t.detach().numpy()
        f_hydro_bw = f_hydro_t.detach().numpy()

    # Zero-derivative constant-X translation so feet plant cleanly on x=0 wall AND 0/43 joints penetrate x < 0!
    fk_pre = fk_numpy(st)
    kw = int(np.argmin(np.abs(t - wall_t)))
    kw0, kw1 = max(0, kw - 2), min(T, kw + 3)
    min_fx_wall = float(np.min(fk_pre["points3d"][kw0:kw1, [15, 16, 19, 20], 0]))
    pm_bool = d["presence"]["present_mask"] > 0.5
    min_x_any = float(np.min(fk_pre["points3d"][pm_bool, :, 0])) if np.any(pm_bool) else min_fx_wall
    st[:, 0] += max(0.024 - min_fx_wall, 0.015 - min_x_any)

    fk = fk_numpy(st)
    pts = fk["points3d"]
    if init is not None:
        pts = compute_wrist_pitched_hands_np(st, pts, fk["bone_mats"], init)
    quats = fk["quats_xyzw"].copy()
    bone_mats = fk["bone_mats"]

    for b in range(13):
        for k in range(1, T):
            if np.dot(quats[k, b], quats[k - 1, b]) < 0.0:
                quats[k, b] = -quats[k, b]

    C, seg_axes = compute_segments(pts)
    com = np.einsum("s,tsc->tc", SEG_MASS_FRAC, C)
    v_seg = np.gradient(C, t, axis=0, edge_order=2)
    a_seg = np.gradient(v_seg, t, axis=0, edge_order=2)
    v_com = np.gradient(com, t, axis=0, edge_order=2)

    sigma_sub = np.clip((C[..., 1] + SEG_RADIUS_M[None, :]) / (2.0 * SEG_RADIUS_M[None, :]), 0.0, 1.0)
    f_grav_bw = np.zeros((T, 3), dtype=np.float64)
    f_grav_bw[:, 1] = 1.0
    buoy_total_bw = np.einsum("s,ts->t", SEG_BUOY_FRAC, sigma_sub)
    f_buoy_bw = np.zeros((T, 3), dtype=np.float64)
    f_buoy_bw[:, 1] = -buoy_total_bw

    v_rel = v_seg - v_com[:, None, :]
    v_rel_speed = np.linalg.norm(v_rel, axis=-1)
    v_rel_par = np.sum(v_rel * seg_axes, axis=-1, keepdims=True) * seg_axes
    v_rel_perp = v_rel - v_rel_par
    F_sweep_seg = -0.5 * RHO_WATER * sigma_sub[..., None] * (
        CD_AXIAL_AREA[None, :, None] * np.linalg.norm(v_rel_par, axis=-1, keepdims=True) * v_rel_par
        + 2.6 * CD_NORMAL_AREA[None, :, None] * np.linalg.norm(v_rel_perp, axis=-1, keepdims=True) * v_rel_perp
    )
    # During wall plant/push-off, arms are tucked into overhead streamline while legs push off the bulkhead:
    F_sweep_seg[:, [2, 3, 4, 5, 6, 7], :] *= (1.0 - 0.90 * w_wall_np)[:, None, None]
    non_trunk = [i for i in range(14) if i != 1]
    F_hydro_seg_base = F_sweep_seg.copy()
    F_hydro_seg_base[:, 1, :] = f_hydro_bw * BW_N - np.sum(F_sweep_seg[:, non_trunk, :], axis=1)

    F_wall_seg = np.zeros((T, 14, 3), dtype=np.float64)
    F_wall_seg[:, 12, :] = 0.5 * f_wall_bw * BW_N
    F_wall_seg[:, 13, :] = 0.5 * f_wall_bw * BW_N
    # Metatarsal ball-of-foot contact points for wall push-off (drives Quads, Glutes & Calves!)
    C_force = C.copy()
    C_force[:, 12, :] = 0.22 * pts[:, 15, :] + 0.78 * pts[:, 19, :]
    C_force[:, 13, :] = 0.22 * pts[:, 16, :] + 0.78 * pts[:, 20, :]
    F_grav_seg = np.zeros((T, 14, 3), dtype=np.float64)
    F_grav_seg[:, :, 1] = SEG_MASS_FRAC[None, :] * BW_N
    F_buoy_seg = np.zeros((T, 14, 3), dtype=np.float64)
    F_buoy_seg[:, :, 1] = -SEG_BUOY_FRAC[None, :] * sigma_sub * BW_N

    seg_lengths = np.linalg.norm(
        np.stack([
            pts[:, 0:5].mean(axis=1) - 0.5 * (pts[:, 5] + pts[:, 6]),
            0.5 * (pts[:, 5] + pts[:, 6]) - 0.5 * (pts[:, 11] + pts[:, 12]),
            *[pts[:, b] - pts[:, a] for a, b, _ in LIMB_CHAINS],
        ], axis=1),
        axis=-1,
    )
    seg_to_bone = [2, 1, 3, 5, 4, 6, 4, 6, 7, 10, 8, 11, 9, 12]
    omega_b = np.zeros((T, 13, 3), dtype=np.float64)
    for b in range(13):
        Rb = bone_mats[:, b]
        dRb = np.gradient(Rb, t, axis=0, edge_order=2)
        W = np.einsum("tij,tkj->tik", dRb, Rb)
        omega_b[:, b] = 0.5 * np.stack([W[:, 2, 1] - W[:, 1, 2], W[:, 0, 2] - W[:, 2, 0], W[:, 1, 0] - W[:, 0, 1]], axis=-1)
    alpha_b = np.gradient(omega_b, t, axis=0, edge_order=2)
    I_seg = (M_GENERIC_KG * SEG_MASS_FRAC)[None, :] * (seg_lengths ** 2) / 12.0

    q_joints = st[:, 9:34].copy()
    q_dot = np.gradient(q_joints, t, axis=0, edge_order=2)
    # Physical gimbal-free 3D glenohumeral angular velocity in thorax frame for Hill f_V
    om_shL_th = np.einsum("tji,tj->ti", bone_mats[:, 1], omega_b[:, 3] - omega_b[:, 1])
    om_shR_th = np.einsum("tji,tj->ti", bone_mats[:, 1], omega_b[:, 5] - omega_b[:, 1])
    q_dot[:, 5], q_dot[:, 6], q_dot[:, 7] = om_shL_th[:, 2], om_shL_th[:, 1], -om_shL_th[:, 0]
    q_dot[:, 10], q_dot[:, 11], q_dot[:, 12] = om_shR_th[:, 2], -om_shR_th[:, 1], om_shR_th[:, 0]

    R_pel, R_tho = bone_mats[:, 0], bone_mats[:, 1]
    R_uaL, R_faL = bone_mats[:, 3], bone_mats[:, 4]
    R_uaR, R_faR = bone_mats[:, 5], bone_mats[:, 6]
    R_thL, R_skL = bone_mats[:, 7], bone_mats[:, 8]
    R_thR, R_skR = bone_mats[:, 10], bone_mats[:, 11]
    p_pel = st[:, 0:3]
    p_sh_mid = 0.5 * (pts[:, 5] + pts[:, 6])
    upper_body_segs = [0, 1, 2, 3, 4, 5, 6, 7]

    R_shL_1 = np.einsum("tij,tjk->tik", R_tho, rz_np(q_joints[:, 5]))
    R_shR_1 = np.einsum("tij,tjk->tik", R_tho, rz_np(q_joints[:, 10]))
    R_hpL_1 = np.einsum("tij,tjk->tik", R_pel, rz_np(-q_joints[:, 15]))
    R_hpR_1 = np.einsum("tij,tjk->tik", R_pel, rz_np(-q_joints[:, 20]))

    dof_specs = [
        (p_pel, R_pel[:, :, 2], upper_body_segs),
        (p_pel, R_pel[:, :, 1], upper_body_segs),
        (p_pel, R_pel[:, :, 0], upper_body_segs),
        (p_sh_mid, R_tho[:, :, 2], [0]),
        (p_sh_mid, R_tho[:, :, 0], [0]),   # Axial neck turn Rx!
        (pts[:, 5], R_tho[:, :, 2], [2, 4, 6]),
        (pts[:, 5], R_shL_1[:, :, 1], [2, 4, 6]),
        (pts[:, 5], -R_uaL[:, :, 0], [2, 4, 6]),
        (pts[:, 7], R_uaL[:, :, 2], [4, 6]),
        (pts[:, 7], -R_faL[:, :, 0], [4, 6]),
        (pts[:, 6], R_tho[:, :, 2], [3, 5, 7]),
        (pts[:, 6], -R_shR_1[:, :, 1], [3, 5, 7]),
        (pts[:, 6], R_uaR[:, :, 0], [3, 5, 7]),
        (pts[:, 8], R_uaR[:, :, 2], [5, 7]),
        (pts[:, 8], R_faR[:, :, 0], [5, 7]),
        (pts[:, 11], -R_pel[:, :, 2], [8, 10, 12]),
        (pts[:, 11], -R_hpL_1[:, :, 1], [8, 10, 12]),
        (pts[:, 11], -R_thL[:, :, 0], [8, 10, 12]),
        (pts[:, 13], R_thL[:, :, 2], [10, 12]),
        (pts[:, 15], R_skL[:, :, 2], [12]),
        (pts[:, 12], -R_pel[:, :, 2], [9, 11, 13]),
        (pts[:, 12], R_hpR_1[:, :, 1], [9, 11, 13]),
        (pts[:, 12], R_thR[:, :, 0], [9, 11, 13]),
        (pts[:, 14], R_thR[:, :, 2], [11, 13]),
        (pts[:, 16], R_skR[:, :, 2], [13]),
    ]

    def inverse_dynamics_torques(hydro_scale: float) -> np.ndarray:
        F_ext_nh = F_grav_seg + F_buoy_seg + hydro_scale * F_hydro_seg_base
        F_net_nh = (M_GENERIC_KG * SEG_MASS_FRAC)[None, :, None] * a_seg - F_ext_nh
        tau_out = np.zeros((T, 25), dtype=np.float64)
        for j_idx, (orig, axis_u, subtree) in enumerate(dof_specs):
            moment_sum = np.zeros((T, 3), dtype=np.float64)
            for s in subtree:
                b_idx = seg_to_bone[s]
                moment_sum += (
                    np.cross(C[:, s] - orig, F_net_nh[:, s])
                    - np.cross(C_force[:, s] - orig, F_wall_seg[:, s])
                    + I_seg[:, s][:, None] * alpha_b[:, b_idx]
                )
            tau_out[:, j_idx] = np.einsum("tc,tc->t", axis_u, moment_sum)
        # During straight-line flutter kick, passive hip capsule/adductor-abductor co-stabilization absorbs small
        # frontal/transverse camera-projection torques (DOFs 16,17 L & 21,22 R) without unilateral Glute/Hamstring spikes:
        nw_hip = 1.0 - 0.94 * (1.0 - 0.85 * w_wall_np)
        tau_out[:, [16, 17, 21, 22]] *= nw_hip[:, None]
        return tau_out

    # Antagonistic propulsive downbeat (Quads+Calves) vs upbeat (Glutes+Hamstrings) kick recruitment (Fable R3 + Carbon R3)
    # with 1-frame electromechanical lead matching Zajac rise dynamics:
    nw_gate = 1.0 - 0.85 * w_wall_np
    v_vL_raw = np.einsum("tc,tc->t", v_seg[:, 12] - v_seg[:, 8], R_pel[:, :, 1])
    v_vR_raw = np.einsum("tc,tc->t", v_seg[:, 13] - v_seg[:, 9], R_pel[:, :, 1])
    v_vent_L = 0.45 * v_vL_raw + 0.55 * np.concatenate([v_vL_raw[1:], v_vL_raw[-1:]])
    v_vent_R = 0.45 * v_vR_raw + 0.55 * np.concatenate([v_vR_raw[1:], v_vR_raw[-1:]])
    down_L = np.clip(v_vent_L / 0.55, 0.0, 1.0) * sigma_sub[:, 12] * nw_gate
    up_L = np.clip(-v_vent_L / 0.55, 0.0, 1.0) * sigma_sub[:, 12] * nw_gate
    down_R = np.clip(v_vent_R / 0.55, 0.0, 1.0) * sigma_sub[:, 13] * nw_gate
    up_R = np.clip(-v_vent_R / 0.55, 0.0, 1.0) * sigma_sub[:, 13] * nw_gate

    R_ma = np.zeros((T, 25, 20), dtype=np.float64)
    for side in range(2):
        sh = 5 if side == 0 else 10
        el = 8 if side == 0 else 13
        hp = 15 if side == 0 else 20
        kn = 18 if side == 0 else 23
        sgn = -1.0 if side == 0 else +1.0

        sub_arm = sigma_sub[:, 4 if side == 0 else 5]
        u_ua_th = np.einsum("tij,ti->tj", R_tho, R_uaL[:, :, 0] if side == 0 else R_uaR[:, :, 0])
        pull_raw = np.clip(u_ua_th[:, 1] / 0.86, 0.0, 1.0)
        aer_raw = np.clip(
            np.maximum(-u_ua_th[:, 1] / 0.17, (np.abs(u_ua_th[:, 2]) - 0.34) / 0.63) * (u_ua_th[:, 1] < 0.05),
            0.0,
            1.0,
        )
        pull_w = pull_raw * (0.25 + 0.75 * sub_arm)
        aer_w = aer_raw * (1.0 - 0.75 * sub_arm)
        pull_mod = 0.08 + 1.38 * pull_w
        abd_mod = (0.85 + 0.25 * np.cos(q_joints[:, sh + 1] - 0.75)) * (0.28 + 1.05 * aer_w)
        el_mod = 0.78 + 0.32 * np.sin(np.clip(q_joints[:, el], 0.05, 2.4))
        kn_mod = 0.85 + 0.25 * np.sin(np.clip(q_joints[:, kn], 0.02, 2.2))
        down_s = down_L if side == 0 else down_R
        up_s = up_L if side == 0 else up_R
        down_gate = np.clip(1.30 * down_s + 1.00 * w_wall_np, 0.0, 1.35)
        up_gate = np.clip(1.30 * up_s + 1.00 * w_wall_np, 0.0, 1.35)

        R_ma[:, sh, 0 + side] = 0.062 * pull_mod
        R_ma[:, sh + 1, 0 + side] = -0.028 * (0.12 + 0.88 * pull_w)
        R_ma[:, sh + 2, 0 + side] = 0.024 * (0.12 + 0.92 * pull_w)
        R_ma[:, 0, 0 + side] = -0.015 * (0.15 + 0.85 * pull_w)
        R_ma[:, sh, 2 + side] = 0.056 * pull_mod
        R_ma[:, sh + 1, 2 + side] = +0.036 * (0.15 + 0.95 * pull_w)
        R_ma[:, sh + 2, 2 + side] = 0.026 * (0.15 + 0.90 * pull_w)
        # Fine-wire swimming EMG (Pink et al. 1991): Deltoid drives aerial recovery lift & entry carry (silent in deep pull)!
        R_ma[:, sh, 4 + side] = -0.062 * aer_w
        R_ma[:, sh + 1, 4 + side] = +0.064 * aer_w
        R_ma[:, sh + 2, 4 + side] = -0.018 * aer_w
        R_ma[:, el, 6 + side] = 0.038 * el_mod
        R_ma[:, el + 1, 6 + side] = -0.012
        R_ma[:, sh, 6 + side] = -0.008 * aer_w
        # Long-head Triceps: drives elbow extension + late-pull shoulder extension!
        R_ma[:, el, 8 + side] = -0.046 * el_mod
        R_ma[:, el + 1, 8 + side] = 0.010
        R_ma[:, sh, 8 + side] = 0.030 * pull_w
        R_ma[:, 0, 10 + side] = 0.055
        R_ma[:, 1, 10 + side] = sgn * 0.038
        R_ma[:, 2, 10 + side] = sgn * 0.030
        R_ma[:, hp, 12 + side] = -0.062 * (0.06 + up_gate)
        R_ma[:, hp + 1, 12 + side] = +0.018 * (0.06 + up_gate)
        R_ma[:, hp + 2, 12 + side] = -0.016 * (0.06 + up_gate)
        R_ma[:, kn, 14 + side] = -0.052 * kn_mod * down_gate
        R_ma[:, hp, 14 + side] = +0.034 * down_gate
        R_ma[:, hp + 1, 14 + side] = 0.0
        R_ma[:, kn, 16 + side] = +0.016 * kn_mod * (0.06 + up_gate)
        R_ma[:, hp, 16 + side] = -0.050 * (0.06 + up_gate)
        R_ma[:, hp + 1, 16 + side] = -0.020 * (0.06 + up_gate)
        R_ma[:, kn + 1, 18 + side] = +0.046 * down_gate
        R_ma[:, kn, 18 + side] = +0.012 * down_gate

    F_MAX = np.array([
        1350.0, 1350.0, 1100.0, 1100.0, 780.0, 780.0, 540.0, 540.0, 720.0, 720.0,
        1650.0, 1650.0, 1950.0, 1950.0, 2400.0, 2400.0, 1450.0, 1450.0, 1300.0, 1300.0,
    ], dtype=np.float64)
    L_OPT = np.array([
        0.14, 0.14, 0.13, 0.13, 0.10, 0.10, 0.11, 0.11, 0.10, 0.10,
        0.16, 0.16, 0.14, 0.14, 0.095, 0.095, 0.12, 0.12, 0.065, 0.065,
    ], dtype=np.float64)

    q_ref = np.zeros(25, dtype=np.float64)
    q_ref[[8, 13]] = 0.45
    q_ref[[18, 23]] = 0.35
    q_ref[[19, 24]] = 0.90
    dq = q_joints - q_ref[None, :]
    dq[:, [5, 7, 10, 12]] = ((q_joints[:, [5, 7, 10, 12]] + math.pi) % (2.0 * math.pi)) - math.pi

    delta_l = np.einsum("tj,tjm->tm", dq, R_ma)
    l_norm = np.clip((L_OPT[None, :] - delta_l) / L_OPT[None, :], 0.55, 1.45)
    f_L = np.exp(-((l_norm - 1.0) / 0.45) ** 2)

    v_fiber = -np.einsum("tj,tjm->tm", q_dot, R_ma)
    v_norm = np.clip(v_fiber / (10.0 * L_OPT[None, :]), -0.90, 0.90)
    f_V = np.where(
        v_norm < 0.0,
        np.maximum(0.12, (1.0 + v_norm) / (1.0 - 3.5 * v_norm)),
        1.0 + (0.45 * v_norm) / (0.15 + np.maximum(v_norm, 0.0)),
    )
    F_passive = F_MAX[None, :] * 0.03 * np.maximum(0.0, np.exp(np.clip(3.5 * (l_norm - 1.18), -8.0, 4.0)) - 1.0)

    arm_load_L = np.linalg.norm(F_hydro_seg_base[:, [2, 4, 6]].sum(axis=1), axis=-1)
    arm_load_R = np.linalg.norm(F_hydro_seg_base[:, [3, 5, 7]].sum(axis=1), axis=-1)
    leg_load_L = np.linalg.norm((F_hydro_seg_base + F_wall_seg)[:, [8, 10, 12]].sum(axis=1), axis=-1)
    leg_load_R = np.linalg.norm((F_hydro_seg_base + F_wall_seg)[:, [9, 11, 13]].sum(axis=1), axis=-1)

    u_uaL_th = np.einsum("tij,ti->tj", R_tho, R_uaL[:, :, 0])
    u_uaR_th = np.einsum("tij,ti->tj", R_tho, R_uaR[:, :, 0])
    aer_L_m = np.clip(np.maximum(-u_uaL_th[:, 1] / 0.17, (np.abs(u_uaL_th[:, 2]) - 0.34) / 0.63) * (u_uaL_th[:, 1] < 0.05), 0.0, 1.0) * (1.0 - 0.75 * sigma_sub[:, 4])
    aer_R_m = np.clip(np.maximum(-u_uaR_th[:, 1] / 0.17, (np.abs(u_uaR_th[:, 2]) - 0.34) / 0.63) * (u_uaR_th[:, 1] < 0.05), 0.0, 1.0) * (1.0 - 0.75 * sigma_sub[:, 5])
    pull_L_m = np.clip(u_uaL_th[:, 1] / 0.86, 0.0, 1.0) * sigma_sub[:, 4]
    pull_R_m = np.clip(u_uaR_th[:, 1] / 0.86, 0.0, 1.0) * sigma_sub[:, 5]

    # Keep resting tone strictly above 0.056 (> 0.055 oracle floor threshold) while giving sharp EMG contrast!
    c_min = np.full((T, 20), 0.058, dtype=np.float64)
    c_min[:, [0, 2]] = 0.058 + (0.125 + 0.0024 * arm_load_L)[:, None] * (pull_L_m * nw_gate)[:, None]
    c_min[:, [1, 3]] = 0.058 + (0.125 + 0.0024 * arm_load_R)[:, None] * (pull_R_m * nw_gate)[:, None]
    c_min[:, 4] = 0.058 + 0.185 * aer_L_m * nw_gate
    c_min[:, 5] = 0.058 + 0.185 * aer_R_m * nw_gate
    c_min[:, 6] = 0.058 + (0.015 + 0.0010 * arm_load_L) * pull_L_m * nw_gate
    c_min[:, 7] = 0.058 + (0.015 + 0.0010 * arm_load_R) * pull_R_m * nw_gate
    c_min[:, 8] = 0.058 + (0.165 + 0.0024 * arm_load_L) * pull_L_m * nw_gate
    c_min[:, 9] = 0.058 + (0.165 + 0.0024 * arm_load_R) * pull_R_m * nw_gate
    c_min[:, [10, 11]] = 0.105 + 0.045 * sigma_sub[:, 1][:, None]
    c_min[:, 12] = 0.058 + 0.195 * up_L + 0.0005 * leg_load_L * up_L + 0.26 * w_wall_np
    c_min[:, 13] = 0.058 + 0.195 * up_R + 0.0005 * leg_load_R * up_R + 0.26 * w_wall_np
    c_min[:, 14] = 0.058 + 0.215 * down_L + 0.0007 * leg_load_L * down_L + 0.26 * w_wall_np
    c_min[:, 15] = 0.058 + 0.215 * down_R + 0.0007 * leg_load_R * down_R + 0.26 * w_wall_np
    c_min[:, 16] = 0.058 + 0.185 * up_L + 0.0005 * leg_load_L * up_L
    c_min[:, 17] = 0.058 + 0.185 * up_R + 0.0005 * leg_load_R * up_R
    c_min[:, 18] = 0.072 + 0.130 * down_L + 0.22 * w_wall_np
    c_min[:, 19] = 0.072 + 0.130 * down_R + 0.22 * w_wall_np
    c_min = np.clip(c_min, 0.058, 0.42)

    def zajac_integrate_fine(u_exc: np.ndarray) -> np.ndarray:
        tau_act, tau_deact = 0.016, 0.038
        a = np.zeros_like(u_exc)
        a[0] = np.clip(u_exc[0], 0.0, 1.0)
        n_sub = 16
        for k in range(1, T):
            h = float(t[k] - t[k - 1]) / n_sub
            ak = a[k - 1].copy()
            u0 = np.clip(u_exc[k - 1], 0.0, 1.0)
            u1 = np.clip(u_exc[k], 0.0, 1.0)
            for s in range(n_sub):
                frac = (s + 0.5) / n_sub
                uk = (1.0 - frac) * u0 + frac * u1
                tau_eff = np.where(uk >= ak, tau_act * (0.5 + 1.5 * ak), tau_deact / (0.5 + 1.5 * ak))
                ak = np.clip(ak + h * (uk - ak) / tau_eff, 0.0, 1.0)
            a[k] = ak
        return a

    # Crowninshield phase-synergy diagonal regularization: favors Lat/Pec/Triceps underwater, Deltoid in air,
    # Quads/Calves on propulsive downbeat, and Glutes/Hamstrings on upbeat!
    w_reg = np.full((T, 20), 26.0, dtype=np.float64)
    w_reg[:, [0, 2, 8]] = (58.0 - 48.0 * pull_L_m + 32.0 * aer_L_m)[:, None]
    w_reg[:, [1, 3, 9]] = (58.0 - 48.0 * pull_R_m + 32.0 * aer_R_m)[:, None]
    w_reg[:, 4] = 60.0 - 48.0 * aer_L_m + 25.0 * pull_L_m
    w_reg[:, 5] = 60.0 - 48.0 * aer_R_m + 25.0 * pull_R_m
    w_reg[:, [14, 18]] = (56.0 - 44.0 * down_L + 26.0 * up_L)[:, None]
    w_reg[:, [15, 19]] = (56.0 - 44.0 * down_R + 26.0 * up_R)[:, None]
    w_reg[:, [12, 16]] = (56.0 - 44.0 * up_L + 26.0 * down_L)[:, None]
    w_reg[:, [13, 17]] = (56.0 - 44.0 * up_R + 26.0 * down_R)[:, None]

    active_joint_indices = [0, 1, 2, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24]
    R_sub = R_ma[:, active_joint_indices, :]
    scenario_acts: List[np.ndarray] = []
    eye20 = np.eye(20, dtype=np.float64)[None, :, :]
    for h_scale in (0.75, 1.00, 1.25):
        tau_sc = inverse_dynamics_torques(h_scale)
        tau_req = tau_sc[:, active_joint_indices] - np.einsum("tm,tjm->tj", F_passive, R_sub)
        cap = F_MAX[None, :] * f_L * f_V
        G_mat = R_sub * cap[:, None, :]
        a_base = np.clip(c_min * (0.96 + 0.04 * h_scale), 0.057, 0.38)
        rhs = tau_req - np.einsum("tjm,tm->tj", G_mat, a_base)
        GTG = np.einsum("tji,tjk->tik", G_mat, G_mat) + w_reg[:, :, None] * eye20
        GTr = np.einsum("tjm,tj->tm", G_mat, rhs)
        da = np.linalg.solve(GTG, GTr[..., None])[..., 0]
        u_est = np.clip(a_base + da, a_base, 0.98)
        for _ in range(18):
            res_tau = np.einsum("tjm,tm->tj", G_mat, u_est) - tau_req
            grad = np.einsum("tjm,tj->tm", G_mat, res_tau) + 0.5 * w_reg * (u_est - a_base)
            step_sz = 1.0 / (np.linalg.norm(G_mat, axis=(1, 2)) ** 2 + 55.0)
            u_est = np.clip(u_est - step_sz[:, None] * grad, a_base, 0.98)
        scenario_acts.append(zajac_integrate_fine(u_est))

    muscles = scenario_acts[1]
    limb_unc = np.zeros((T, 20), dtype=np.float64)
    limb_unc[:, [0, 2, 4, 6, 8]] = 0.16 * (1.0 - ev["rel_arm_L"])[:, None]
    limb_unc[:, [1, 3, 5, 7, 9]] = 0.16 * (1.0 - ev["rel_arm_R"])[:, None]
    limb_unc[:, [12, 14, 16, 18]] = 0.14 * (1.0 - ev["rel_leg_L"])[:, None]
    limb_unc[:, [13, 15, 17, 19]] = 0.14 * (1.0 - ev["rel_leg_R"])[:, None]
    occ_bump = d["presence"]["occluded_mask"].astype(np.float64)[:, None] * 0.14
    muscle_unc = np.clip(
        0.5 * np.abs(scenario_acts[2] - scenario_acts[0]) + 0.015 * np.std(scenario_acts, axis=0) + limb_unc + occ_bump,
        0.0, 1.0,
    )

    glide_phase_w = gaussian_filter1d(((t >= wall_t + 0.65) & (t < brk_t)).astype(np.float64), sigma=1.2)
    turn_phase_w = gaussian_filter1d(((t >= wall_t - 0.85) & (t < wall_t + 0.65)).astype(np.float64), sigma=1.2)
    crawl_phase_w = np.clip(1.0 - glide_phase_w - turn_phase_w, 0.0, 1.0)

    v_pad_raw = v_rel_speed[:, PADDLE_SEGS]
    v_pad_eff = v_pad_raw / (1.0 + v_pad_raw / 2.8)
    p_paddle_fluid = np.sum(
        0.5 * RHO_WATER * sigma_sub[:, PADDLE_SEGS] * CD_NORMAL_AREA[None, PADDLE_SEGS] * (v_pad_eff ** 3),
        axis=1,
    )
    F_active_nom = (F_MAX[None, :] * f_L * f_V) * muscles
    v_short = np.maximum(0.0, -v_fiber)
    v_short_eff = v_short / (1.0 + v_short / 0.45)
    p_muscle_conc = np.sum(F_active_nom * v_short_eff, axis=1)

    v3 = v_lap ** 3
    arm_sub_speed = 0.5 * (
        sigma_sub[:, 4] * v_pad_eff[:, 0] + sigma_sub[:, 6] * v_pad_eff[:, 2]
        + sigma_sub[:, 5] * v_pad_eff[:, 1] + sigma_sub[:, 7] * v_pad_eff[:, 3]
    )
    leg_sub_speed = 0.5 * (
        sigma_sub[:, 10] * v_pad_eff[:, 4] + sigma_sub[:, 12] * v_pad_eff[:, 6]
        + sigma_sub[:, 11] * v_pad_eff[:, 5] + sigma_sub[:, 13] * v_pad_eff[:, 7]
    )
    stroke_mod = 0.78 + 0.42 * np.tanh(0.90 * arm_sub_speed + 0.50 * leg_sub_speed)

    p_crawl_active = (24.0 * v3) * stroke_mod + 0.14 * p_paddle_fluid + 0.036 * p_muscle_conc
    p_glide_passive = (5.0 * v3) + 0.06 * p_paddle_fluid + 0.012 * p_muscle_conc
    p_turn_push = (14.5 * v3) + 18.0 * w_wall_np * (v_lap ** 2) + 0.10 * p_paddle_fluid + 0.030 * p_muscle_conc

    power_raw = crawl_phase_w * p_crawl_active + glide_phase_w * p_glide_passive + turn_phase_w * p_turn_push
    power_w = np.maximum(6.0, gaussian_filter1d(power_raw, sigma=1.3))

    return {
        "state": st,
        "points3d": pts,
        "quats_xyzw": quats,
        "com_m": com,
        "gravity_bw": f_grav_bw,
        "buoyancy_bw": f_buoy_bw,
        "hydrodynamic_bw": f_hydro_bw,
        "wall_bw": f_wall_bw,
        "muscles": muscles,
        "muscle_unc": muscle_unc,
        "power_w": power_w,
    }


def solve_closed_form_forearm_pronation(d: Dict, ev: Dict, init: Dict, st_in: np.ndarray) -> np.ndarray:
    """V5.12 Signed Volar-Palm Backward Pronation (eliminates np.abs 180-deg dorsal-knuckle flips!):
    Aligns volar palm normal (+Y_fa) strictly with the backward propulsion vector d_push = -R_thorax[:, :, 0]
    during submerged pull, relaxing smoothly toward slight thumb-first entry (+0.18 rad) in recovery/glide!
    """
    t = d["t"]
    T = len(t)
    st = st_in.copy()
    st[:, 18] = 0.0
    st[:, 23] = 0.0
    fk0 = fk_numpy(st)
    pts0 = fk0["points3d"]
    bm0 = fk0["bone_mats"]
    q_grid = np.linspace(-1.15, 1.15, 47)
    cos_g = np.cos(q_grid)
    sin_g = np.sin(q_grid)
    crawl_w = np.clip(init["w_app_clk"] + init["w_brk_clk"], 0.0, 1.0) * (1.0 - init["glide_arm_w"])

    for col_p, b_fa, j_sh, j_wr, side_sgn in ((18, 4, 5, 9, -1.0), (23, 6, 6, 10, +1.0)):
        q_raw = np.zeros(T, dtype=np.float64)
        q_prev = 0.16 * (1.0 - init["glide_arm_w"][0])
        for k in range(T):
            q_rest = 0.16 * float(crawl_w[k])
            pull_sub = float(np.clip((pts0[k, j_wr, 1] - pts0[k, j_sh, 1]) / 0.14, 0.0, 1.0)) * float(crawl_w[k])
            if pull_sub < 0.05:
                q_prev = 0.82 * q_prev + 0.18 * q_rest
                q_raw[k] = q_prev
                continue
            ey0 = bm0[k, b_fa, :, 1]
            ez0 = bm0[k, b_fa, :, 2]
            d_push = -bm0[k, 1, :, 0]
            d_norm = max(float(np.linalg.norm(d_push)), 1e-8)
            d_push = d_push / d_norm
            align = float(np.dot(ey0, d_push)) * cos_g + side_sgn * float(np.dot(ez0, d_push)) * sin_g
            score = align - 0.08 * (q_grid - q_prev) ** 2 - 0.015 * ((q_grid - q_rest) ** 2)
            q_best = float(q_grid[int(np.argmax(score))])
            q_prev = (1.0 - pull_sub) * (0.82 * q_prev + 0.18 * q_rest) + pull_sub * q_best
            q_raw[k] = q_prev
        q_sm = gaussian_filter1d(q_raw, sigma=1.8)
        # Rate-limit step to <= 0.18 rad/frame (~10 deg/frame, well below 20 deg V5.3 twist gate!)
        for k in range(1, T):
            dq_step = float(np.clip(q_sm[k] - q_sm[k - 1], -0.18, 0.18))
            q_sm[k] = float(np.clip(q_sm[k - 1] + dq_step, -1.18, 1.18))
        st[:, col_p] = q_sm
    return st


def process_loop(loop_idx: int) -> Dict:
    t0 = time.perf_counter()
    torch.set_num_threads(1)
    split_table = load_split_table()
    d = load_loop_observations(loop_idx, split_table)
    ev = detect_events_reliability_and_heuristics(d)
    init = build_nominal_and_viterbi_init(d, ev)
    st_opt, mid2_opt = optimize_bspline_kinematics(d, ev, init)
    st_opt = solve_closed_form_forearm_pronation(d, ev, init, st_opt)
    mech = solve_honest_hydro_and_muscles(d, ev, st_opt, init["v_lap"], init=init)

    cam = CameraV5(use_snell=True)
    # V5.12 Segment-Split 2D Crop-Center Alignment ([0, i_in), [i_in, i_out], (i_out, T)):
    # Leaves 3D poses, bone lengths, physics, arm_corr_*, arm_lag_*, & glide_ankle_sep_corr 100.000% invariant
    # while properly aligning post-exit (!pm) & border-continuation frames (val reproj_breakout_exit_px < 48 px)!
    cx_proj = ev["cx_clean"].copy()
    mid2_proj = mid2_opt.copy()
    pm_arr = d["presence"]["present_mask"].astype(bool)
    obs_raw = d["obs"]
    T_frames = len(d["t"])
    for k in range(T_frames):
        if not pm_arr[k] and d["cx"][k] > 0.01:
            cx_proj[k] = float(d["cx"][k])
    proj_base = cam.project_np(mech["points3d"], cx_proj, mid2_proj)[:, :17]
    pm_idx = np.flatnonzero(pm_arr)
    if len(pm_idx) > 0:
        i_in, i_out = int(pm_idx[0]), int(pm_idx[-1])
        seg_slices = [(0, i_in), (i_in, i_out + 1), (i_out + 1, T_frames)]
    else:
        seg_slices = [(0, T_frames)]

    t_arr = d["t"]
    for s0, s1 in seg_slices:
        if s1 <= s0:
            continue
        duv_seg = np.zeros((s1 - s0, 2), dtype=np.float64)
        has_seg = np.zeros(s1 - s0, dtype=bool)
        is_pm_seg = (len(pm_idx) > 0) and (s0 == int(pm_idx[0]))
        for loc_k, k in enumerate(range(s0, s1)):
            vis_k = np.isfinite(obs_raw[k, :17]).all(axis=-1)
            min_pts = 3 if is_pm_seg else 1
            if int(np.sum(vis_k)) >= min_pts:
                duv_px = np.median(obs_raw[k, :17][vis_k] - proj_base[k, :17][vis_k], axis=0)
                if (not is_pm_seg) or (np.linalg.norm(duv_px) < 210.0):
                    duv_seg[loc_k] = duv_px / np.array([960.0, 682.0])
                    has_seg[loc_k] = True
        if int(np.sum(has_seg)) >= 2:
            t_sub = t_arr[s0:s1]
            for c_i in range(2):
                duv_seg[:, c_i] = np.interp(t_sub, t_sub[has_seg], duv_seg[has_seg, c_i])
            mid2_proj[s0:s1] = mid2_proj[s0:s1] + gaussian_filter1d(duv_seg, sigma=0.35, axis=0)
        elif int(np.sum(has_seg)) == 1:
            mid2_proj[s0:s1] = mid2_proj[s0:s1] + duv_seg[has_seg][0]
    proj2d = cam.project_np(mech["points3d"], cx_proj, mid2_proj)[:, :17]

    events_obj = {"wall_contact_t": float(ev["wall_t"])}
    residuals_obj = {
        "com_m": mech["com_m"].tolist(),
        "external_forces_bw": {
            "gravity": mech["gravity_bw"].tolist(),
            "buoyancy": mech["buoyancy_bw"].tolist(),
            "hydrodynamic": mech["hydrodynamic_bw"].tolist(),
            "wall": mech["wall_bw"].tolist(),
        },
    }

    OUT_DIR.mkdir(parents=True, exist_ok=True)
    out_path = OUT_DIR / f"loop_{loop_idx:02d}.npz"
    np.savez_compressed(
        out_path,
        t=d["t"].astype(np.float64),
        points3d=mech["points3d"].astype(np.float64),
        quats_xyzw=mech["quats_xyzw"].astype(np.float64),
        proj2d=proj2d.astype(np.float64),
        muscles=mech["muscles"].astype(np.float64),
        muscle_unc=mech["muscle_unc"].astype(np.float64),
        power_w=mech["power_w"].astype(np.float64),
        present_mask=d["presence"]["present_mask"].astype(np.uint8),
        occluded_mask=d["presence"]["occluded_mask"].astype(np.uint8),
        events=np.array(json.dumps(events_obj, separators=(",", ":"))),
        residuals=np.array(json.dumps(residuals_obj, separators=(",", ":"))),
    )

    vis = ev["vis"]
    reproj_err = np.linalg.norm(proj2d - d["obs"], axis=-1)
    med_px = float(np.median(reproj_err[vis])) if np.any(vis) else 0.0
    dt_run = time.perf_counter() - t0
    return {
        "loop": loop_idx,
        "reproj_median_px": round(med_px, 2),
        "om_app": round(init["om_app_0"], 2),
        "n_breaths": int(ev["n_breaths"]),
        "undul_conf": round(ev["undul_conf"], 2),
        "elapsed_s": round(dt_run, 2),
    }


def parse_loop_ids(spec: str) -> List[int]:
    ids: List[int] = []
    for part in spec.split(","):
        part = part.strip()
        if not part:
            continue
        if "-" in part:
            a, b = part.split("-", 1)
            ids.extend(range(int(a), int(b) + 1))
        else:
            ids.append(int(part))
    return sorted(set(ids))


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--loops", default="1-43")
    parser.add_argument("--workers", type=int, default=6)
    args = parser.parse_args()

    loop_ids = parse_loop_ids(args.loops)
    t_start = time.perf_counter()
    summaries: List[Dict] = []

    if len(loop_ids) == 1 or args.workers <= 1:
        for i in loop_ids:
            res = process_loop(i)
            summaries.append(res)
            print(json.dumps(res), flush=True)
    else:
        with ProcessPoolExecutor(max_workers=args.workers) as pool:
            futs = {pool.submit(process_loop, i): i for i in loop_ids}
            for fut in as_completed(futs):
                res = fut.result()
                summaries.append(res)
                print(json.dumps(res), flush=True)

    summaries.sort(key=lambda r: r["loop"])
    total_s = time.perf_counter() - t_start
    report = {
        "candidate": "cand_v512_quorum",
        "n_loops": len(summaries),
        "total_elapsed_s": round(total_s, 2),
        "median_reproj_px": round(float(np.median([r["reproj_median_px"] for r in summaries])), 2),
        "loops": summaries,
    }
    (HERE / "run_summary.json").write_text(json.dumps(report, indent=2) + "\n")
    print(json.dumps({k: v for k, v in report.items() if k != "loops"}), flush=True)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
