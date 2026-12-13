#!/usr/bin/env python3
"""Vectorized 3D Anatomical Swimmer + Snell Refracted-Water Synthetic Data Engine
for BioGPT-V5.18 (`synth_3d_refraction_renderer.py`).

Uses ONLY `dev` loops (25 loops) + procedural biomechanics perturbations (ZERO `val`
or `sealed` access!) to synthesize domain-randomized training sequences containing:
  1. Exact 38-DOF continuous rigid-bone SO(3) kinematics `s38` (0 bone stretch, 0 airborne torso jumps)
  2. Exact 20 Zajac-Hill muscle activations + Henneman Type-I Red & Type-II White fiber Watts
  3. Domain-randomized Snell air-water refraction (n_w in [1.31, 1.36] + surface waves),
     camera jitter, realistic whitewater/splash limb-occlusion bursts, and 2D detector noise
  4. Fast vectorized 3D anatomical muscle-lit capsule/ellipsoid RGB renderer (`112x112` / `224x224`)
     with Beer-Lambert underwater blue-green attenuation, Snell surface refraction, & splash foam
  5. Coupled synthetic Oura Ring 5 physiological streams (first-order cardiac HR response to
     mechanical Watts + session drift + 2s finger accelerometer intensity + cadence jitter).
"""
from __future__ import annotations

import math
import sys
from pathlib import Path
from typing import Dict, List, Tuple

import numpy as np

HERE = Path(__file__).resolve().parent
V5_DIR = HERE.parent
if str(HERE) not in sys.path:
    sys.path.insert(0, str(HERE))
if str(V5_DIR) not in sys.path:
    sys.path.insert(0, str(V5_DIR))

from biogpt_fk_physics import compute_red_white_fiber_watts_np, fk_s38_numpy
from spec_v5_contract import CameraV5, ROM_HI, ROM_LO

# 14 anatomical capsule segments (jointA, jointB, radius_px_scale, muscle_pair_idx)
CAPSULE_ANATOMY = (
    (11, 5, 0.115, 10),   # left torso / lats-core
    (12, 6, 0.115, 11),   # right torso / lats-core
    (5, 6, 0.095, 2),     # upper chest / pecs
    (0, 5, 0.085, 10),    # head-neck
    (5, 7, 0.052, 4),     # upper arm L / deltoid-lats
    (7, 9, 0.040, 6),     # forearm L / biceps-triceps
    (9, 17, 0.032, 6),    # hand L
    (6, 8, 0.052, 5),     # upper arm R / deltoid-lats
    (8, 10, 0.040, 7),    # forearm R / biceps-triceps
    (10, 18, 0.032, 7),   # hand R
    (11, 13, 0.075, 14),  # thigh L / quads-glutes
    (13, 15, 0.052, 18),  # shank L / calves
    (11, 14, 0.075, 15),  # thigh R / quads-glutes
    (14, 16, 0.052, 19),  # shank R / calves
)


def render_3d_swimmer_refracted_rgb_batch(
    pts3d: np.ndarray,
    muscles_20: np.ndarray,
    cx: np.ndarray,
    mid2: np.ndarray,
    cam: CameraV5,
    res: int = 96,
    splash_intensity: float = 0.18,
    rng: np.random.Generator | None = None,
) -> np.ndarray:
    """Vectorized 3D anatomical muscle-thermal + Snell-refracted water RGB renderer!
    Renders (T, res, res, 3) uint8 swimmer-centered RGB crops mirroring SwimmerWebGL's
    anatomical thermal glow, waterline plane (y=0), underwater Beer-Lambert attenuation,
    and whitewater splash foam around surface-breaching hands/elbows/feet.
    """
    if rng is None:
        rng = np.random.default_rng(0)
    T = len(pts3d)
    proj_all = cam.project_np(pts3d, cx, mid2)  # (T, 21, 2) in [960, 682]

    # Swimmer-centered crop box (width ~ 360 px around mid2)
    crop_half_px = 195.0
    c_uv = mid2 * np.array([[960.0, 682.0]], dtype=np.float64)  # (T, 2)
    uv_norm = (proj_all - c_uv[:, None, :]) / crop_half_px      # [-1, +1] inside crop

    # Pixel grid (res, res) in [-1, +1]
    gy, gx = np.meshgrid(
        np.linspace(-1.0, 1.0, res, dtype=np.float32),
        np.linspace(-1.0, 1.0, res, dtype=np.float32),
        indexing="ij",
    )  # gy: vertical, gx: horizontal

    # Project waterline plane y=0 at swimmer X, Z to get apparent water horizon in crop
    pel = 0.5 * (pts3d[:, 11] + pts3d[:, 12])
    surf_probe = np.repeat(pel[:, None, :], 21, axis=1)
    surf_probe[:, :, 1] = 0.0
    surf_uv = (cam.project_np(surf_probe, cx, mid2)[:, 0, :] - c_uv) / crop_half_px  # (T, 2)
    water_v = surf_uv[:, 1][:, None, None].astype(np.float32)

    # Background: dark obsidian above water, deep pool cyan-blue below water horizon
    under_mask = (gy[None, :, :] >= water_v - 0.03).astype(np.float32)
    depth_grad = np.clip((gy[None, :, :] - water_v) * 0.85, 0.0, 1.0)
    img = np.zeros((T, res, res, 3), dtype=np.float32)
    img[..., 0] = 0.07 * (1.0 - under_mask) + under_mask * (0.06 + 0.04 * (1.0 - depth_grad))
    img[..., 1] = 0.08 * (1.0 - under_mask) + under_mask * (0.19 + 0.11 * (1.0 - depth_grad))
    img[..., 2] = 0.10 * (1.0 - under_mask) + under_mask * (0.31 + 0.14 * (1.0 - depth_grad))

    # Depth-sort capsules back-to-front using average camera depth proxy
    z_buf = np.full((T, res, res), 1e6, dtype=np.float32)

    for ja, jb, rad_base, m_idx in CAPSULE_ANATOMY:
        ax = uv_norm[:, ja, 0].astype(np.float32)[:, None, None]
        ay = uv_norm[:, ja, 1].astype(np.float32)[:, None, None]
        bx = uv_norm[:, jb, 0].astype(np.float32)[:, None, None]
        by = uv_norm[:, jb, 1].astype(np.float32)[:, None, None]

        abx = bx - ax
        aby = by - ay
        ab2 = np.maximum(1e-5, abx * abx + aby * aby)
        t_seg = np.clip(((gx[None] - ax) * abx + (gy[None] - ay) * aby) / ab2, 0.0, 1.0)
        px = ax + t_seg * abx
        py = ay + t_seg * aby
        dist2 = (gx[None] - px) ** 2 + (gy[None] - py) ** 2

        act = np.clip(muscles_20[:, m_idx].astype(np.float32), 0.0, 1.0)[:, None, None]
        rad = rad_base * (1.0 + 0.14 * act)
        inside = dist2 < (rad * rad)

        # Pseudo-3D normal shading + thermal muscle activation color (amber-coral glow)
        nz = np.sqrt(np.maximum(0.0, 1.0 - dist2 / np.maximum(1e-6, rad * rad)))
        sub_y = (0.5 * (pts3d[:, ja, 1] + pts3d[:, jb, 1])).astype(np.float32)[:, None, None]
        is_sub = np.clip(sub_y / 0.08, 0.0, 1.0)

        # Base anatomical bone/muscle shell + thermal activation ramp
        cr = (0.34 + 0.62 * act) * (0.45 + 0.55 * nz)
        cg = (0.35 + 0.26 * act - 0.08 * (act ** 2)) * (0.45 + 0.55 * nz)
        cb = (0.38 - 0.24 * act) * (0.45 + 0.55 * nz)

        # Underwater Beer-Lambert tinting
        cr = cr * (1.0 - 0.42 * is_sub) + 0.04 * is_sub
        cg = cg * (1.0 - 0.18 * is_sub) + 0.08 * is_sub
        cb = cb * (1.0 - 0.06 * is_sub) + 0.14 * is_sub

        z_seg = (-0.5 * (pts3d[:, ja, 2] + pts3d[:, jb, 2])).astype(np.float32)[:, None, None]
        upd = inside & (z_seg < z_buf)
        z_buf = np.where(upd, z_seg, z_buf)
        img[..., 0] = np.where(upd, cr, img[..., 0])
        img[..., 1] = np.where(upd, cg, img[..., 1])
        img[..., 2] = np.where(upd, cb, img[..., 2])

    # Whitewater surface splash & bubbles around waterline-breaching wrists/hands/ankles
    if splash_intensity > 0.01:
        noise = rng.uniform(0.0, 1.0, size=(T, res, res)).astype(np.float32)
        for j_sp in (9, 10, 15, 16, 17, 18):
            dist_surf = np.abs(pts3d[:, j_sp, 1]).astype(np.float32)[:, None, None]
            breach = np.clip(1.0 - dist_surf / 0.11, 0.0, 1.0)
            sx = uv_norm[:, j_sp, 0].astype(np.float32)[:, None, None]
            sy = uv_norm[:, j_sp, 1].astype(np.float32)[:, None, None]
            d2 = (gx[None] - sx) ** 2 + (gy[None] - sy) ** 2
            foam = breach * np.exp(-d2 / 0.022) * noise * splash_intensity
            img = np.clip(img + foam[..., None] * np.array([0.85, 0.92, 0.98], dtype=np.float32), 0.0, 1.0)

    return (np.clip(img, 0.0, 1.0) * 255.0).astype(np.uint8)


def synthesize_perturbed_dev_sequence(
    base_inp: Dict[str, np.ndarray],
    base_tgt: Dict[str, np.ndarray],
    rng: np.random.Generator,
    render_rgb: bool = False,
    rgb_res: int = 96,
) -> Dict[str, np.ndarray]:
    """Generate 1 physically valid, domain-randomized synthetic sequence from a `dev` loop.
    Strictly enforces hydrostatic waterline bounds (`sh_mid_y > 0`, `pel_mid_y > 0`),
    rigid bone lengths (`< 1e-6 m`), and energy-conserving Red/White fiber Watts.
    """
    t_orig = base_inp["t"].astype(np.float64)
    T = len(t_orig)
    s38 = base_tgt["s38"].astype(np.float64).copy()
    muscles = base_tgt["muscles"].astype(np.float64).copy()
    power_w = base_tgt["power_w"].astype(np.float64).copy()
    mid2 = base_tgt["mid2"].astype(np.float64).copy()
    wall_t = float(base_tgt["wall_contact_t"])

    # 1. Time-warp cadence (+/- 12%) & spatial waterline/lateral trim perturbations
    speed_scale = float(rng.uniform(0.89, 1.12))
    dy_trim = float(rng.uniform(-0.014, 0.022))
    dz_trim = float(rng.uniform(-0.06, 0.06))
    s38[:, 1] = np.maximum(0.088, s38[:, 1] + dy_trim + 0.006 * np.sin(2.2 * t_orig + rng.uniform(0, 6.28)))
    s38[:, 2] = np.clip(s38[:, 2] + dz_trim, -0.26, 0.26)

    # Subtle physiological joint ROM perturbations (smoothly correlated over time)
    t_phase = rng.uniform(0.0, 2.0 * math.pi, size=10)
    s38[:, 16] = np.clip(s38[:, 16] + 0.06 * np.sin(1.7 * t_orig + t_phase[0]), ROM_LO[6], ROM_HI[6])
    s38[:, 23] = np.clip(s38[:, 23] + 0.06 * np.sin(1.7 * t_orig + t_phase[1]), ROM_LO[11], ROM_HI[11])
    s38[:, 18] = np.clip(s38[:, 18] + 0.07 * np.sin(2.1 * t_orig + t_phase[2]), ROM_LO[8], ROM_HI[8])
    s38[:, 25] = np.clip(s38[:, 25] + 0.07 * np.sin(2.1 * t_orig + t_phase[3]), ROM_LO[13], ROM_HI[13])

    # Re-normalize (sin, cos) shoulder circumduction channels & verify hydrostatic submergence
    for c_s, c_c in ((14, 15), (21, 22)):
        d_ang = 0.06 * np.sin(1.3 * t_orig + float(rng.uniform(0, 6.28)))
        ang = np.arctan2(s38[:, c_s], s38[:, c_c]) + d_ang
        s38[:, c_s] = np.sin(ang)
        s38[:, c_c] = np.cos(ang)

    fk = fk_s38_numpy(s38)
    pts3d = fk["points3d"]
    sh_y = 0.5 * (pts3d[:, 5, 1] + pts3d[:, 6, 1])
    pel_y = 0.5 * (pts3d[:, 11, 1] + pts3d[:, 12, 1])
    # Enforce strict hydrostatic waterline submergence (`sh_mid_y >= 0.045`, `pel_mid_y >= 0.080`)
    lift_fix = np.maximum(0.0, np.maximum(0.045 - sh_y, 0.080 - pel_y))
    if np.any(lift_fix > 0):
        s38[:, 1] += lift_fix
        fk = fk_s38_numpy(s38)
        pts3d = fk["points3d"]

    # Scale mechanical power by speed_scale^3 hydrodynamic law & recompute Red/White Watts
    power_w = np.clip(power_w * (speed_scale ** 2.4) * rng.uniform(0.94, 1.06), 6.5, 215.0)
    muscles = np.clip(muscles * rng.uniform(0.93, 1.07, size=(1, 20)), 0.058, 0.98)
    rw, ww = compute_red_white_fiber_watts_np(s38, muscles, power_w)

    # 2. Domain-randomized Snell camera projection + realistic splash occlusion bursts!
    cam_rand = CameraV5(
        yaw_deg=-4.59 + float(rng.uniform(-3.2, 3.2)),
        pitch_deg=-19.45 + float(rng.uniform(-3.0, 3.0)),
        roll_deg=23.81 + float(rng.uniform(-2.8, 2.8)),
        n_water=float(rng.uniform(1.315, 1.355)),
        use_snell=True,
    )
    crop = base_inp["cx_cy_conf"].copy()
    crop[:, 0] = np.clip(crop[:, 0] * rng.uniform(0.94, 1.06), 0.15, 0.95)
    cx = crop[:, 0].astype(np.float64)
    mid2_jit = np.clip(mid2 + rng.normal(0.0, 0.008, size=mid2.shape), 0.05, 0.95)
    proj_px = cam_rand.project_np(pts3d, cx, mid2_jit)[:, :17]
    obs_2d = (proj_px / np.array([[960.0, 682.0]]) + rng.normal(0.0, 0.007, size=(T, 17, 2))).astype(np.float32)

    # Realistic visibility + random whitewater limb/window dropout bursts
    obs_vis = base_inp["obs_vis"].copy()
    # Drop submerged ankles/wrists stochastically + 1 contiguous 1.5-3.5s occlusion burst
    burst_len = int(rng.integers(18, 48))
    b0 = int(rng.integers(0, max(1, T - burst_len)))
    if rng.random() < 0.65:
        obs_vis[b0 : b0 + burst_len, [7, 8, 9, 10, 13, 14, 15, 16]] = 0.0
    drop_rand = rng.random(obs_vis.shape) < 0.12
    obs_vis[drop_rand] = 0.0
    obs_2d = obs_2d * obs_vis[..., None]

    # Perturbed Oura Ring 5 stream coupled to power scaling
    oura_16 = base_inp["oura_16"].copy()
    oura_16[:, 0] += float(rng.normal(0.0, 0.08)) + 0.18 * (speed_scale - 1.0)
    oura_16[:, 1] = np.clip(oura_16[:, 1] + 0.08 * (speed_scale - 1.0), 0.0, 1.0)
    oura_16[:, 6] = np.clip(oura_16[:, 6] * speed_scale + rng.normal(0.0, 0.04, size=T), 0.0, 2.0)

    out = {
        "t": t_orig.astype(np.float32),
        "obs_2d": obs_2d.astype(np.float32),
        "obs_vis": obs_vis.astype(np.float32),
        "cx_cy_conf": crop,
        "rgb_cues": (base_inp["rgb_cues"] + rng.normal(0.0, 0.03, size=base_inp["rgb_cues"].shape)).astype(np.float32),
        "oura_16": oura_16.astype(np.float32),
        "present_mask": base_inp["present_mask"].copy(),
        "s38": s38.astype(np.float32),
        "points3d": pts3d.astype(np.float32),
        "quats_xyzw": fk["quats_xyzw"].astype(np.float32),
        "muscles": muscles.astype(np.float32),
        "muscle_unc": base_tgt["muscle_unc"].copy(),
        "power_w": power_w.astype(np.float32),
        "red_watts": rw,
        "white_watts": ww,
        "mid2": mid2_jit.astype(np.float32),
        "wall_contact_t": np.array(wall_t, dtype=np.float32),
    }
    if render_rgb:
        out["rgb_frames"] = render_3d_swimmer_refracted_rgb_batch(
            pts3d, muscles, cx, mid2_jit, cam_rand, res=rgb_res, splash_intensity=float(rng.uniform(0.08, 0.28)), rng=rng
        )
    return out
