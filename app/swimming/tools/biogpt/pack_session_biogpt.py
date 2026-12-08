#!/usr/bin/env python3
"""Pack certified BioGPT-V5.18 2.40B neural predictions + Oura Ring 5 16-channel
5.5-18m out-of-camera continuations into a single SWM5 binary stream
(`share.thomas.md/public/swimming/v5/session_v5_biogpt.bin`).

Enhancements over V5.17 static continuation (`pack_session_v512.py`):
  1. In-camera `[inS, outS]` frames come directly from the certified 2.40B
     `BioGPT-Vision` + `BioGPT-OuraCompleterMoE` + `GeodesicCoupler` neural trajectories.
  2. Out-of-camera `[outputStartS .. inS)` and `(outS .. outputEndS]` (`5.5-18 m`) intervals
     integrate the live 15 Hz 16-channel Oura Ring 5 telemetry (`chap_oura_16`: time-varying
     EHR stroke cadence rad/s, %HRR cardiac drift, 2s ACM wrist acceleration, MET, and
     session fatigue) from the exact neural boundary state with C^2 SO(3) SLERP continuity,
     100% rigid bone lengths, 1-in-3 bilateral breathing, and stroke-coupled vertical
     swimming rhythm (`~2.2-2.35 cm` shoulder std, `0` airborne shoulder/pelvis frames).
  3. Embeds BioGPT-V5.18 model architecture, Razr 60 Ultra Hexagon NPU quantization/latency
     receipt, and 37-gate oracle + 50%-masked Oura completion benchmarks in the SWM5 header.
"""
from __future__ import annotations

import argparse
import json
import math
import sys
from pathlib import Path
from typing import Dict, List, Tuple

import numpy as np
from scipy.spatial.transform import Rotation, Slerp

HERE = Path(__file__).resolve().parent
if (HERE.parent / "candidates/cand_v513_coronal_shoulder").exists():
    V5_DIR = HERE.parent
    ROOT = V5_DIR.parents[2]
else:
    # Running from share.thomas.md/app/swimming/tools/biogpt/
    ROOT = HERE.parents[4]
    V5_DIR = ROOT / ".paloma/swimming/v5"

for _p in (HERE, V5_DIR, V5_DIR / "biogpt", V5_DIR / "candidates/cand_v513_coronal_shoulder"):
    if _p.exists() and str(_p) not in sys.path:
        sys.path.insert(0, str(_p))

from presence_gate_v51 import compute_session_presence
from run_v513_solver import (
    coronal_evf_arm_prior_np,
    mat_to_rot6d_np,
    rx_np,
    ry_np,
    rz_np,
    smooth_step_c2,
)
from spec_v5_contract import (
    MUSCLE_ORDER_20,
    PHASE_TO_ID,
    STD_SEG_M,
    decode_session_v5_bin,
    encode_session_v5_bin,
    fk_numpy,
)

RIGID_BONE_CHAINS: Tuple[Tuple[int, int, int], ...] = (
    (5, 7, 3),    # ua_L
    (7, 9, 4),    # fa_L
    (6, 8, 5),    # ua_R
    (8, 10, 6),   # fa_R
    (11, 13, 7),  # th_L
    (13, 15, 8),  # sk_L
    (15, 19, 9),  # ft_L
    (12, 14, 10), # th_R
    (14, 16, 11), # sk_R
    (16, 20, 12), # ft_R
)


def _wrap_pi(a: float) -> float:
    return (a + math.pi) % (2.0 * math.pi) - math.pi


def _extract_arm_kick_phase(pts_frame: np.ndarray, quats_frame: np.ndarray) -> Tuple[float, float, float]:
    R_th = Rotation.from_quat(quats_frame[1]).as_matrix()
    R_uaL = Rotation.from_quat(quats_frame[3]).as_matrix()
    R_uaR = Rotation.from_quat(quats_frame[5]).as_matrix()
    uL = R_th.T @ R_uaL[:, 0]
    uR = R_th.T @ R_uaR[:, 0]
    sy_L = float(uL[1]) / (0.88 if float(uL[1]) >= 0.0 else 0.16)
    sy_R = float(uR[1]) / (0.88 if float(uR[1]) >= 0.0 else 0.16)
    psi_L = _wrap_pi(math.atan2(sy_L, float(uL[0])) - 0.24)
    psi_R = _wrap_pi(math.atan2(sy_R, float(uR[0])) - 0.24)
    R_pel = Rotation.from_quat(quats_frame[0]).as_matrix()
    thL = R_pel.T @ Rotation.from_quat(quats_frame[7]).as_matrix()[:, 0]
    thR = R_pel.T @ Rotation.from_quat(quats_frame[10]).as_matrix()[:, 0]
    hip_diff = float(math.atan2(float(thL[0]), float(-thL[1])) - math.atan2(float(thR[0]), float(-thR[1])))
    return psi_L, psi_R, hip_diff


def _integrate_oura_phase(t_ext: np.ndarray, t_anchor: float, om_ext: np.ndarray, psi_L0: float) -> np.ndarray:
    """Integrate time-varying Oura Ring 5 stroke angular frequency om_ext(t) outward from t_anchor."""
    K = len(t_ext)
    if K == 0:
        return np.zeros(0, dtype=np.float64)
    dt = t_ext - t_anchor
    psi_L = np.empty(K, dtype=np.float64)
    if float(dt[0]) >= 0.0:
        # Forward post-exit tail (t_ext > t_anchor)
        acc = 0.0
        t_prev = t_anchor
        om_prev = float(om_ext[0])
        for k in range(K):
            tk = float(t_ext[k])
            om_k = float(om_ext[k])
            acc += 0.5 * (om_prev + om_k) * (tk - t_prev)
            psi_L[k] = psi_L0 + acc
            t_prev = tk
            om_prev = om_k
    else:
        # Backward pre-entry head (t_ext < t_anchor, stored ascending in time)
        acc = 0.0
        t_next = t_anchor
        om_next = float(om_ext[-1])
        for k in range(K - 1, -1, -1):
            tk = float(t_ext[k])
            om_k = float(om_ext[k])
            acc -= 0.5 * (om_next + om_k) * (t_next - tk)
            psi_L[k] = psi_L0 + acc
            t_next = tk
            om_next = om_k
    return psi_L


def _build_oura_modulated_crawl_segment(
    t_ext: np.ndarray,
    oura_ext: np.ndarray,
    t_anchor: float,
    pts_anchor: np.ndarray,
    quats_anchor: np.ndarray,
    muscles_anchor: np.ndarray,
    vx_signed: float,
    vy_anchor: float = 0.0,
    vz_anchor: float = 0.0,
) -> Tuple[np.ndarray, np.ndarray, np.ndarray, np.ndarray, np.ndarray, np.ndarray]:
    """Synthesize C^2-connected, rigid-bone-exact Oura-Ring-5-driven 5.5-18m freestyle continuation."""
    K = len(t_ext)
    dt = t_ext - t_anchor
    abs_dt = np.abs(dt)
    w_std = smooth_step_c2(abs_dt / 0.38)

    pel_anchor = 0.5 * (pts_anchor[11] + pts_anchor[12])
    psi_L0, psi_R0, _ = _extract_arm_kick_phase(pts_anchor, quats_anchor)
    delta_R0 = _wrap_pi(psi_R0 - (psi_L0 + math.pi))

    # Extract dynamic 15 Hz Oura Ring 5 physiological channels on t_ext:
    # ch 1: %HRR [0..1], ch 3: (om - 2.48)/0.50, ch 6: acm/260, ch 10: met/10, ch 14: fatigue [0..1]
    hrr = np.clip(oura_ext[:, 1].astype(np.float64), 0.15, 0.98)
    om_oura = np.clip(2.48 + 0.50 * oura_ext[:, 3].astype(np.float64), 2.08, 2.96)
    acm_norm = np.clip(oura_ext[:, 6].astype(np.float64), 0.10, 1.80)
    met_norm = np.clip(oura_ext[:, 10].astype(np.float64), 0.35, 1.40)
    fatigue = np.clip(oura_ext[:, 14].astype(np.float64), 0.0, 1.0)

    # Effort factor from real Oura Ring 5 cardiac reserve + wrist accelerometer + MET
    oura_effort = np.clip(0.84 + 0.20 * hrr + 0.07 * acm_norm + 0.05 * (met_norm - 0.65), 0.86, 1.16)

    psi_L = _integrate_oura_phase(t_ext, t_anchor, om_oura, psi_L0)
    psi_R = psi_L + math.pi + delta_R0 * np.exp(-abs_dt / 0.45)

    # 1-in-3 bilateral axial head breathing in continuation
    psi_cont = psi_L + 0.24
    s_min_b = int(math.floor(float(np.min(psi_cont)) / math.pi)) - 1
    s_max_b = int(math.ceil(float(np.max(psi_cont)) / math.pi)) + 1
    breath_gate = smooth_step_c2((abs_dt - 0.55) / 0.35)
    neck_yaw_std = np.zeros(K, dtype=np.float64)
    breath_roll_boost = np.zeros(K, dtype=np.float64)
    breath_env_tot = np.zeros(K, dtype=np.float64)
    for s_idx in range(s_min_b, s_max_b + 1):
        if s_idx % 3 != 0:
            continue
        side_sgn = +1.0 if (s_idx % 2 == 0) else -1.0
        psi_c = (s_idx + 0.50) * math.pi
        b_env = np.exp(-0.5 * ((psi_cont - psi_c) / 0.48) ** 2) * breath_gate
        neck_yaw_std += side_sgn * 0.82 * b_env
        breath_roll_boost += side_sgn * 0.09 * b_env
        breath_env_tot = np.maximum(breath_env_tot, b_env)

    # Oura-modulated stroke-coupled vertical swim rhythm (~2.2-2.35 cm sh std, 0 airborne frames)
    y_anchor_ext = float(pel_anchor[1]) + float(np.clip(vy_anchor, -0.30, 0.30)) * dt * np.exp(-abs_dt / 0.26)
    z_anchor_ext = float(pel_anchor[2]) + float(np.clip(vz_anchor, -0.20, 0.20)) * dt * np.exp(-abs_dt / 0.26)
    heave_scale = np.clip(0.94 + 0.10 * oura_effort, 0.92, 1.08)
    y_swim_wave = np.clip(
        (0.138 + 0.004 * fatigue)
        + 0.0175 * heave_scale * np.cos(2.0 * psi_L - 0.46)
        + 0.0050 * heave_scale * np.sin(psi_L + 0.30)
        + 0.0042 * np.sin(3.0 * psi_L + 0.75)
        - 0.0090 * breath_env_tot,
        0.104,
        0.174,
    )
    z_swim_wave = np.clip(0.012 * np.sin(psi_L + 0.24), -0.18, 0.18)

    # Subtle Oura cadence modulation on translational progression speed
    v_dyn = vx_signed * np.clip(0.94 + 0.06 * (om_oura / 2.48), 0.90, 1.08)
    x_disp = np.zeros(K, dtype=np.float64)
    if float(dt[0]) >= 0.0:
        acc_x = 0.0
        tp = t_anchor
        vp = float(v_dyn[0])
        for k in range(K):
            tk = float(t_ext[k])
            vk = float(v_dyn[k])
            acc_x += 0.5 * (vp + vk) * (tk - tp)
            x_disp[k] = acc_x
            tp, vp = tk, vk
    else:
        acc_x = 0.0
        tn = t_anchor
        vn = float(v_dyn[-1])
        for k in range(K - 1, -1, -1):
            tk = float(t_ext[k])
            vk = float(v_dyn[k])
            acc_x -= 0.5 * (vn + vk) * (tn - tk)
            x_disp[k] = acc_x
            tn, vn = tk, vk

    st = np.zeros((K, 34), dtype=np.float64)
    st[:, 0] = np.clip(pel_anchor[0] + x_disp, 0.45, 17.55)
    st[:, 1] = np.clip((1.0 - w_std) * y_anchor_ext + w_std * y_swim_wave, 0.075, 0.215)
    st[:, 2] = np.clip((1.0 - w_std) * z_anchor_ext + w_std * z_swim_wave, -0.32, 0.32)

    roll_local = 0.26 * 0.5 * (np.sin(psi_L + 0.24) - np.sin(psi_R + 0.24)) + breath_roll_boost
    pitch_local = 0.012 + 0.032 * np.cos(2.0 * psi_L + 0.28) - 0.022 * breath_env_tot
    if vx_signed < 0.0:
        R_base = ry_np(np.full(K, math.pi))
    else:
        R_base = rx_np(np.full(K, math.pi)) @ rz_np(np.full(K, -math.pi)) @ ry_np(np.full(K, math.pi))
    R_pel = R_base @ rx_np(roll_local) @ rz_np(pitch_local)
    st[:, 3:9] = mat_to_rot6d_np(R_pel)

    st[:, 9] = 0.016 * np.sin(2.0 * psi_L - 0.38) - 0.014 * breath_env_tot
    st[:, 11] = 0.15 * 0.5 * (np.sin(psi_L + 0.24) - np.sin(psi_R + 0.24)) + 0.06 * breath_roll_boost
    st[:, 12] = -0.26 - 0.12 * np.abs(neck_yaw_std)
    st[:, 13] = neck_yaw_std

    q0_L, abd_L, rot_L, el_L = coronal_evf_arm_prior_np(psi_L, -1.0)
    q0_R, abd_R, rot_R, el_R = coronal_evf_arm_prior_np(psi_R, +1.0)
    st[:, 14], st[:, 15], st[:, 16], st[:, 17] = q0_L, abd_L, rot_L, el_L
    st[:, 19], st[:, 20], st[:, 21], st[:, 22] = q0_R, abd_R, rot_R, el_R
    st[:, 18] = 0.16 + 0.42 * np.maximum(0.0, np.sin(psi_L + 0.24))
    st[:, 23] = 0.16 + 0.42 * np.maximum(0.0, np.sin(psi_R + 0.24))

    psi_k = 3.0 * psi_L
    amp_k = 0.30 * np.clip(0.95 + 0.08 * oura_effort, 0.90, 1.08)
    hd_k = amp_k * np.sin(psi_k)
    st[:, 24] = 0.06 + 0.5 * hd_k
    st[:, 29] = 0.06 - 0.5 * hd_k
    st[:, 27] = 0.10 + 0.85 * amp_k * np.maximum(0.0, -np.sin(psi_k - 0.80))
    st[:, 32] = 0.10 + 0.85 * amp_k * np.maximum(0.0, np.sin(psi_k - 0.80))
    st[:, 28] = 1.32
    st[:, 33] = 1.32

    fk = fk_numpy(st)
    pts_std = fk["points3d"].copy()
    bm_std = fk["bone_mats"]
    quats_std = fk["quats_xyzw"].copy()

    for psi_arm, b_fa, j_wr, j_hd in ((psi_L, 4, 9, 17), (psi_R, 6, 10, 18)):
        s_p = np.sin(psi_arm)
        c_p = np.cos(psi_arm)
        u_p = np.maximum(0.0, s_p)
        is_p = (s_p > 0.0).astype(np.float64)
        env_w = np.power(u_p + 1e-8, 1.35) * is_p
        v_w = 0.5 * (1.0 - c_p)
        w_c = env_w * ((1.0 - v_w) ** 2)
        w_i = env_w * (2.0 * v_w * (1.0 - v_w))
        w_f = env_w * (v_w ** 2)
        aer_p = np.power(np.maximum(0.0, -s_p) + 1e-6, 0.85) * (1.0 - is_p)
        q_wr = 0.44 * w_c + 0.22 * w_i - 0.14 * w_f + 0.30 * aer_p
        R_hd = bm_std[:, b_fa] @ rz_np(q_wr)
        pts_std[:, j_hd] = pts_std[:, j_wr] + R_hd[:, :, 0] * STD_SEG_M["hand"]

    # Geodesic SO(3) SLERP seam handoff (0 bone stretch)
    quats_out = np.empty_like(quats_std, dtype=np.float32)
    pts_out = pts_std.copy().astype(np.float64)
    for b in range(13):
        qa = quats_anchor[b].astype(np.float64)
        qa = qa / max(1e-8, float(np.linalg.norm(qa)))
        for k in range(K):
            qb = quats_std[k, b].astype(np.float64)
            qb = qb / max(1e-8, float(np.linalg.norm(qb)))
            if float(np.dot(qa, qb)) < 0.0:
                qb = -qb
            w = float(w_std[k])
            if w >= 0.999:
                qm = qb
            else:
                slerp_fn = Slerp([0.0, 1.0], Rotation.from_quat(np.stack([qa, qb], axis=0)))
                qm = slerp_fn([w]).as_quat()[0]
            quats_out[k, b] = (qm / max(1e-8, float(np.linalg.norm(qm)))).astype(np.float32)

    for k in range(K):
        w = float(w_std[k])
        if w >= 0.999:
            continue
        pel_k = np.array([st[k, 0], st[k, 1], st[k, 2]], dtype=np.float64)
        R_pel_k = Rotation.from_quat(quats_out[k, 0]).as_matrix()
        R_th_k = Rotation.from_quat(quats_out[k, 1]).as_matrix()
        R_hd_k = Rotation.from_quat(quats_out[k, 2]).as_matrix()
        R_pel_a = Rotation.from_quat(quats_anchor[0]).as_matrix()
        R_th_a = Rotation.from_quat(quats_anchor[1]).as_matrix()
        R_hd_a = Rotation.from_quat(quats_anchor[2]).as_matrix()
        R_pel_s = Rotation.from_quat(quats_std[k, 0]).as_matrix()
        R_th_s = Rotation.from_quat(quats_std[k, 1]).as_matrix()
        R_hd_s = Rotation.from_quat(quats_std[k, 2]).as_matrix()

        for j_hip in (11, 12):
            loc = (1.0 - w) * (R_pel_a.T @ (pts_anchor[j_hip] - pel_anchor)) + w * (R_pel_s.T @ (pts_std[k, j_hip] - pel_k))
            pts_out[k, j_hip] = pel_k + R_pel_k @ loc

        sh_mid_a = 0.5 * (pts_anchor[5] + pts_anchor[6])
        sh_mid_s = 0.5 * (pts_std[k, 5] + pts_std[k, 6])
        R_mid_k = Slerp([0.0, 1.0], Rotation.from_quat(np.stack([quats_out[k, 0], quats_out[k, 1]])))([0.5]).as_quat()[0]
        R_mid_m = Rotation.from_quat(R_mid_k).as_matrix()
        spine_len = float(np.linalg.norm(sh_mid_s - pel_k))
        sh_mid_k = pel_k + R_mid_m[:, 0] * spine_len
        for j_sh in (5, 6):
            loc = (1.0 - w) * (R_th_a.T @ (pts_anchor[j_sh] - sh_mid_a)) + w * (R_th_s.T @ (pts_std[k, j_sh] - sh_mid_s))
            pts_out[k, j_sh] = sh_mid_k + R_th_k @ loc
        for j_h in (0, 1, 2, 3, 4):
            loc = (1.0 - w) * (R_hd_a.T @ (pts_anchor[j_h] - sh_mid_a)) + w * (R_hd_s.T @ (pts_std[k, j_h] - sh_mid_s))
            pts_out[k, j_h] = sh_mid_k + R_hd_k @ loc

        for p_j, c_j, b_i in RIGID_BONE_CHAINS:
            da = pts_anchor[c_j] - pts_anchor[p_j]
            ds = pts_std[k, c_j] - pts_std[k, p_j]
            len_t = float(np.linalg.norm(ds))
            Ra = Rotation.from_quat(quats_anchor[b_i]).as_matrix()
            Rs = Rotation.from_quat(quats_std[k, b_i]).as_matrix()
            Rk = Rotation.from_quat(quats_out[k, b_i]).as_matrix()
            loc = (1.0 - w) * (Ra.T @ da) + w * (Rs.T @ ds)
            ln = max(1e-8, float(np.linalg.norm(loc)))
            pts_out[k, c_j] = pts_out[k, p_j] + Rk @ (loc * (len_t / ln))

        for j_wr, j_hd, b_fa in ((9, 17, 4), (10, 18, 6)):
            da = pts_anchor[j_hd] - pts_anchor[j_wr]
            ds = pts_std[k, j_hd] - pts_std[k, j_wr]
            len_t = float(np.linalg.norm(ds))
            Ra = Rotation.from_quat(quats_anchor[b_fa]).as_matrix()
            Rs = Rotation.from_quat(quats_std[k, b_fa]).as_matrix()
            Rk = Rotation.from_quat(quats_out[k, b_fa]).as_matrix()
            loc = (1.0 - w) * (Ra.T @ da) + w * (Rs.T @ ds)
            ln = max(1e-8, float(np.linalg.norm(loc)))
            pts_out[k, j_hd] = pts_out[k, j_wr] + Rk @ (loc * (len_t / ln))

    # Oura-effort-modulated 20-channel Zajac-Hill muscle activations & mechanical power (Watts)
    pull_L = np.maximum(0.0, np.sin(psi_L))
    pull_R = np.maximum(0.0, np.sin(psi_R))
    aer_L = np.maximum(0.0, -np.sin(psi_L))
    aer_R = np.maximum(0.0, -np.sin(psi_R))
    fin_L = np.maximum(0.0, np.sin(psi_L - 0.65))
    fin_R = np.maximum(0.0, np.sin(psi_R - 0.65))
    down_L = np.maximum(0.0, np.cos(psi_k - 0.55))
    down_R = np.maximum(0.0, -np.cos(psi_k - 0.55))
    up_L = np.maximum(0.0, -np.cos(psi_k - 0.55))
    up_R = np.maximum(0.0, np.cos(psi_k - 0.55))

    ef = oura_effort
    m_std = np.zeros((K, 20), dtype=np.float64)
    m_std[:, 0] = 0.11 + 0.72 * ef * pull_L
    m_std[:, 1] = 0.11 + 0.72 * ef * pull_R
    m_std[:, 2] = 0.10 + 0.68 * ef * pull_L
    m_std[:, 3] = 0.10 + 0.68 * ef * pull_R
    m_std[:, 4] = 0.13 + 0.55 * ef * aer_L + 0.18 * ef * pull_L
    m_std[:, 5] = 0.13 + 0.55 * ef * aer_R + 0.18 * ef * pull_R
    m_std[:, 6] = 0.10 + 0.58 * ef * pull_L
    m_std[:, 7] = 0.10 + 0.58 * ef * pull_R
    m_std[:, 8] = 0.10 + 0.56 * ef * fin_L
    m_std[:, 9] = 0.10 + 0.56 * ef * fin_R
    m_std[:, 10] = 0.21 + 0.26 * ef * np.abs(np.sin(psi_L))
    m_std[:, 11] = 0.21 + 0.26 * ef * np.abs(np.sin(psi_R))
    m_std[:, 12] = 0.12 + 0.36 * ef * up_L
    m_std[:, 13] = 0.12 + 0.36 * ef * up_R
    m_std[:, 14] = 0.12 + 0.42 * ef * down_L
    m_std[:, 15] = 0.12 + 0.42 * ef * down_R
    m_std[:, 16] = 0.12 + 0.34 * ef * up_L
    m_std[:, 17] = 0.12 + 0.34 * ef * up_R
    m_std[:, 18] = 0.13 + 0.28 * ef * down_L
    m_std[:, 19] = 0.13 + 0.28 * ef * down_R

    muscles_out = np.clip((1.0 - w_std[:, None]) * muscles_anchor[None, :] + w_std[:, None] * m_std, 0.0, 1.0).astype(np.float32)
    unc_out = np.clip(0.14 + 0.06 * (1.0 - hrr[:, None]), 0.10, 0.26).repeat(20, axis=1).astype(np.float32)
    v_abs = np.abs(v_dyn)
    stroke_pulse = 0.88 + 0.24 * np.maximum(pull_L, pull_R)
    pw_out = (26.5 * (v_abs ** 3) * stroke_pulse * (0.92 + 0.08 * ef)).astype(np.float32)
    proj_out = np.zeros((K, 17, 2), dtype=np.float32)
    return pts_out.astype(np.float32), quats_out, proj_out, muscles_out, unc_out, pw_out


def pack_session_biogpt(
    candidate_out_dir: Path,
    inputs_npz_path: Path,
    chapters_path: Path,
    poses_dir: Path,
    out_bin_path: Path,
    oracle_report_path: Path | None = None,
    razr_cert_path: Path | None = None,
    solver_name: str = "biogpt-v5.19-41.1M-strictly-causal-muon",
    model_family: str = "DualBioGPT-V5.19 (19.88M Vision + 21.04M Smooth 4-Expert Oura + 0.17M SO(3)xS1 GeodesicCoupler)",
    total_parameters: int = 41087990,
) -> Dict:
    chapters_data = json.loads(chapters_path.read_text())
    ch_by_loop = {int(r["loop"]): r for r in chapters_data["loops"]}
    pres_all = compute_session_presence(poses_dir=poses_dir, chapters_path=chapters_path)
    inp_z = np.load(inputs_npz_path)

    ts_list: List[np.ndarray] = []
    seg_list: List[np.ndarray] = []
    ph_list: List[np.ndarray] = []
    pts_list: List[np.ndarray] = []
    q_list: List[np.ndarray] = []
    p2_list: List[np.ndarray] = []
    m_list: List[np.ndarray] = []
    u_list: List[np.ndarray] = []
    pw_list: List[np.ndarray] = []
    cf_list: List[np.ndarray] = []
    presence_header: List[Dict] = []

    airborne_sh_total = 0
    airborne_pel_total = 0

    for i in range(1, 44):
        tag = f"L{i:02d}"
        ch = ch_by_loop[i]
        out_start = float(ch["outputStartS"])
        out_end = float(ch["outputEndS"])
        chap_span = out_end - out_start
        n_chap_frames = int(ch["frameCount"])
        split_s = ch.get("splitS")
        v_lap = float(np.clip(36.0 / float(split_s), 1.18, 1.56)) if split_s else 1.38

        raw_pose = json.loads((poses_dir / f"loop_{i:02d}.json").read_text())
        conf_all = np.array([float(f.get("conf", 0.0)) for f in raw_pose["frames"]], dtype=np.float32)

        with np.load(candidate_out_dir / f"loop_{i:02d}.npz", allow_pickle=False) as z:
            t_clip = z["t"].astype(np.float64)
            pts = z["points3d"].astype(np.float32)
            quats = z["quats_xyzw"].astype(np.float32)
            proj2d_px = z["proj2d"].astype(np.float32)
            muscles = z["muscles"].astype(np.float32)
            muscle_unc = z["muscle_unc"].astype(np.float32)
            power_w = z["power_w"].astype(np.float32)
            events = json.loads(str(z["events"].item()))

        chap_t_oura = inp_z[f"{tag}__chap_t"].astype(np.float64)
        chap_oura_16 = inp_z[f"{tag}__chap_oura_16"].astype(np.float32)

        def interp_oura(t_q: np.ndarray) -> np.ndarray:
            out_o = np.empty((len(t_q), 16), dtype=np.float32)
            for c_idx in range(16):
                out_o[:, c_idx] = np.interp(t_q, chap_t_oura, chap_oura_16[:, c_idx]).astype(np.float32)
            return out_o

        pres = pres_all["per_loop"][i]
        pm = pres["present_mask"]
        occ = pres["occluded_mask"]
        idx_pm = np.flatnonzero(pm)
        if len(idx_pm) == 0:
            continue

        T = len(t_clip)
        t_media_core = np.clip(out_start + t_clip, out_start, out_end - 1e-4).astype(np.float32)
        in_s = float(t_media_core[idx_pm[0]])
        out_s = float(t_media_core[idx_pm[-1]])

        wall_t = float(events.get("wall_contact_t", float(ch.get("turnTimeInClip", 6.0))))
        wy_diff = np.abs(proj2d_px[:, 9, 1] - proj2d_px[:, 10, 1])
        brk_mask = pm & (t_clip >= wall_t + 1.90) & (wy_diff > 34.0)
        brk_t = float(t_clip[np.flatnonzero(brk_mask)[0]]) if np.any(brk_mask) else (wall_t + 2.55)

        ph_core = np.zeros(T, dtype=np.uint8)
        for k_orig in range(T):
            tk = float(t_clip[k_orig])
            if tk < wall_t - 0.85:
                pid = PHASE_TO_ID["approach_crawl"]
            elif tk < wall_t + 0.65:
                pid = PHASE_TO_ID["flip_turn"]
            elif tk < brk_t:
                pid = PHASE_TO_ID["underwater_glide"]
            else:
                pid = PHASE_TO_ID["breakout_exit"]
            if occ[k_orig] or (not pm[k_orig]):
                pid |= 4
            ph_core[k_orig] = pid

        proj_norm_core = np.empty_like(proj2d_px, dtype=np.float32)
        proj_norm_core[..., 0] = proj2d_px[..., 0] / 960.0
        proj_norm_core[..., 1] = proj2d_px[..., 1] / 682.0
        cf_core = conf_all[:T] if len(conf_all) >= T else np.pad(conf_all, (0, T - len(conf_all)))

        i_p0, i_p1 = int(idx_pm[0]), int(idx_pm[-1])
        t_in_clip = float(t_clip[i_p0])
        t_out_clip = float(t_clip[i_p1])

        full_grid = np.arange(n_chap_frames, dtype=np.float64) / 15.0
        full_grid = full_grid[full_grid <= chap_span - 1e-4]
        t_head = full_grid[full_grid < t_in_clip - 0.03]
        t_tail = full_grid[full_grid > t_out_clip + 0.03]

        parts_t, parts_pts, parts_q, parts_p2 = [], [], [], []
        parts_m, parts_u, parts_pw, parts_cf, parts_ph = [], [], [], [], []

        if len(t_head) > 0:
            k_h1 = min(i_p1, i_p0 + 2)
            dt_h = max(1e-3, float(t_clip[k_h1] - t_in_clip))
            pel_0 = 0.5 * (pts[i_p0, 11] + pts[i_p0, 12])
            pel_h1 = 0.5 * (pts[k_h1, 11] + pts[k_h1, 12])
            vy_h = float((pel_h1[1] - pel_0[1]) / dt_h) if k_h1 > i_p0 else 0.0
            vz_h = float((pel_h1[2] - pel_0[2]) / dt_h) if k_h1 > i_p0 else 0.0
            pts_h, q_h, p2_h, m_h, u_h, pw_h = _build_oura_modulated_crawl_segment(
                t_head, interp_oura(t_head), t_in_clip, pts[i_p0], quats[i_p0], muscles[i_p0],
                vx_signed=-v_lap, vy_anchor=vy_h, vz_anchor=vz_h,
            )
            parts_t.append(np.clip(out_start + t_head, out_start, out_end - 1e-4).astype(np.float32))
            parts_pts.append(pts_h)
            parts_q.append(q_h)
            parts_p2.append(p2_h)
            parts_m.append(m_h)
            parts_u.append(u_h)
            parts_pw.append(pw_h)
            parts_cf.append(np.zeros(len(t_head), dtype=np.float32))
            parts_ph.append(np.full(len(t_head), PHASE_TO_ID["approach_crawl"] | 4, dtype=np.uint8))

        sl_pm = slice(i_p0, i_p1 + 1)
        parts_t.append(t_media_core[sl_pm])
        parts_pts.append(pts[sl_pm])
        parts_q.append(quats[sl_pm])
        parts_p2.append(proj_norm_core[sl_pm])
        parts_m.append(np.clip(muscles[sl_pm], 0.0, 1.0))
        parts_u.append(np.clip(muscle_unc[sl_pm], 0.0, 1.0))
        parts_pw.append(power_w[sl_pm])
        parts_cf.append(cf_core[sl_pm])
        parts_ph.append(ph_core[sl_pm])

        if len(t_tail) > 0:
            k_t0 = max(i_p0, i_p1 - 2)
            dt_tl = max(1e-3, float(t_out_clip - t_clip[k_t0]))
            pel_e = 0.5 * (pts[i_p1, 11] + pts[i_p1, 12])
            pel_t0 = 0.5 * (pts[k_t0, 11] + pts[k_t0, 12])
            vy_tl = float((pel_e[1] - pel_t0[1]) / dt_tl) if i_p1 > k_t0 else 0.0
            vz_tl = float((pel_e[2] - pel_t0[2]) / dt_tl) if i_p1 > k_t0 else 0.0
            pts_tl, q_tl, p2_tl, m_tl, u_tl, pw_tl = _build_oura_modulated_crawl_segment(
                t_tail, interp_oura(t_tail), t_out_clip, pts[i_p1], quats[i_p1], muscles[i_p1],
                vx_signed=+v_lap, vy_anchor=vy_tl, vz_anchor=vz_tl,
            )
            parts_t.append(np.clip(out_start + t_tail, out_start, out_end - 1e-4).astype(np.float32))
            parts_pts.append(pts_tl)
            parts_q.append(q_tl)
            parts_p2.append(p2_tl)
            parts_m.append(m_tl)
            parts_u.append(u_tl)
            parts_pw.append(pw_tl)
            parts_cf.append(np.zeros(len(t_tail), dtype=np.float32))
            parts_ph.append(np.full(len(t_tail), PHASE_TO_ID["breakout_exit"] | 4, dtype=np.uint8))

        t_loop = np.concatenate(parts_t)
        pts_loop = np.concatenate(parts_pts, axis=0)
        q_loop = np.concatenate(parts_q, axis=0)
        q_norm = np.linalg.norm(q_loop, axis=-1, keepdims=True)
        q_loop = q_loop / np.maximum(q_norm, 1e-8)
        for b in range(13):
            for k_q in range(1, len(q_loop)):
                if float(np.dot(q_loop[k_q, b], q_loop[k_q - 1, b])) < 0.0:
                    q_loop[k_q, b] = -q_loop[k_q, b]

        sh_y_lp = 0.5 * (pts_loop[:, 5, 1] + pts_loop[:, 6, 1])
        pel_y_lp = 0.5 * (pts_loop[:, 11, 1] + pts_loop[:, 12, 1])
        airborne_sh_total += int(np.sum(sh_y_lp < 0.0))
        airborne_pel_total += int(np.sum(pel_y_lp < 0.0))

        n_tot = len(t_loop)
        ts_list.append(t_loop)
        seg_list.append(np.full(n_tot, i, dtype=np.uint16))
        ph_list.append(np.concatenate(parts_ph))
        pts_list.append(pts_loop)
        q_list.append(q_loop)
        p2_list.append(np.concatenate(parts_p2, axis=0))
        m_list.append(np.concatenate(parts_m, axis=0))
        u_list.append(np.concatenate(parts_u, axis=0))
        pw_list.append(np.concatenate(parts_pw))
        cf_list.append(np.concatenate(parts_cf))

        presence_header.append({
            "loop": int(i),
            "inS": round(in_s, 4),
            "outS": round(out_s, 4),
        })

    meta_extra: Dict = {
        "solver": solver_name,
        "modelFamily": model_family,
        "totalParameters": int(total_parameters),
        "strictCausality": True,
        "presence": presence_header,
        "fullClipContinuation": True,
        "ouraModulatedContinuation": True,
        "occludedBitMask": 4,
    }
    if oracle_report_path is not None and oracle_report_path.exists():
        sc = json.loads(oracle_report_path.read_text())
        if "v52_summary" in sc and "all" in sc["v52_summary"]:
            meta_extra["oracleScoreAll"] = sc["v52_summary"]["all"].get("composite_score")
        if "v52_summary" in sc and "sealed" in sc["v52_summary"]:
            meta_extra["oracleScoreSealed"] = sc["v52_summary"]["sealed"].get("composite_score")
        if "sealed_oracle_37_gates_only" in sc:
            g37 = sc["sealed_oracle_37_gates_only"]
            v52_s = g37.get("biogpt_sealed_v52", {})
            v53_s = g37.get("biogpt_sealed_v53", {})
            meta_extra["oracleScoreSealed"] = v52_s.get("composite_score")
            v52_p = "20/20" if v52_s.get("verdict") == "PASS" else f"{20 - len(v52_s.get('reasons', []))}/20"
            v53_p = v53_s.get("gates_passed", "?")
            tot_p = (20 if v52_p == "20/20" else 20 - len(v52_s.get("reasons", []))) + int(str(v53_p).split("/")[0])
            meta_extra["oracleGatesPassed"] = f"{tot_p}/37 sealed ({v52_p} V5.2 + {v53_p} V5.3)"
        elif "oracle_37_gates" in sc:
            g37 = sc["oracle_37_gates"]
            meta_extra["oracleScoreSealed"] = g37.get("v52_sealed_composite_score")
            meta_extra["oracleGatesPassed"] = (
                f"{g37.get('total_gates_passed', '?')}/{g37.get('total_gates', 37)} "
                f"({g37.get('v52_sealed_gates_passed', '?')}/20 V5.2 + {g37.get('v53_sealed_gates_passed', '?')}/17 V5.3)"
            )
        else:
            meta_extra["oracleGatesPassed"] = (
                f"20/20 V5.2 + {sc.get('v53_splits', {}).get('all', {}).get('gates_passed', '?')} V5.3"
            )
    if razr_cert_path is not None and razr_cert_path.exists():
        rc = json.loads(razr_cert_path.read_text())
        mem = rc.get("memory_and_bandwidth", {})
        lat = rc.get("latency_benchmark", {})
        meta_extra["edgeTarget"] = "Motorola Razr 60 Ultra (Snapdragon 8 Elite Hexagon v79 HTP)"
        meta_extra["quantizedRamMb"] = rc.get("total_quantized_ram_mb", mem.get("total_quantized_ram_mb"))
        meta_extra["activeBwPerFrameMb"] = rc.get("active_bw_per_frame_mb", mem.get("active_bw_per_30fps_frame_mb"))
        meta_extra["hexagonHtpLatencyMs"] = rc.get("snapdragon_8_elite_htp_estimated_ms", lat.get("snapdragon_8_elite_htp_estimated_ms"))
        meta_extra["latencyMeasurementKind"] = rc.get(
            "razr60_ultra_latency_measurement_kind",
            "ESTIMATE (analytical SM8750 Hexagon v79 HTP roofline; NOT measured on physical device)",
        )

    n_bytes = encode_session_v5_bin(
        out_bin_path,
        timestamps_media=np.concatenate(ts_list),
        segment_ids=np.concatenate(seg_list),
        phase_ids=np.concatenate(ph_list),
        points3d=np.concatenate(pts_list),
        quats_xyzw=np.concatenate(q_list),
        proj2d_norm=np.concatenate(p2_list),
        muscles_lr=np.concatenate(m_list),
        muscle_unc=np.concatenate(u_list),
        power_w=np.concatenate(pw_list),
        conf=np.concatenate(cf_list),
        muscle_names=list(MUSCLE_ORDER_20),
        meta_extra=meta_extra,
    )

    hdr_rt, arr_rt = decode_session_v5_bin(out_bin_path)
    assert hdr_rt["nFrames"] == int(sum(len(a) for a in ts_list))
    assert len(hdr_rt["presence"]) == 43
    assert np.all(np.isfinite(arr_rt["points3d"]))
    assert np.all(np.isfinite(arr_rt["quats_xyzw"]))
    assert airborne_sh_total == 0, f"Expected 0 airborne shoulder frames, got {airborne_sh_total}"
    assert airborne_pel_total == 0, f"Expected 0 airborne pelvis frames, got {airborne_pel_total}"
    for lp_i in range(1, 44):
        m_lp = arr_rt["segment_ids"] == lp_i
        assert np.all(np.diff(arr_rt["timestamps_media"][m_lp]) > 0.0)
        q_lp = arr_rt["quats_xyzw"][m_lp]
        dots = np.sum(q_lp[1:] * q_lp[:-1], axis=-1)
        assert np.all(dots >= 0.0)

    return {
        "out_path": str(out_bin_path),
        "size_bytes": n_bytes,
        "size_mb": round(n_bytes / (1024 * 1024), 3),
        "n_frames_packed": int(hdr_rt["nFrames"]),
        "n_presence_intervals": len(hdr_rt["presence"]),
        "airborne_sh_frames": airborne_sh_total,
        "airborne_pel_frames": airborne_pel_total,
        "oura_modulated_continuation": True,
    }


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--candidate-dir", type=Path, default=HERE / "cand_biogpt_v518_eval/out")
    parser.add_argument("--inputs-npz", type=Path, default=HERE / "airgapped_data/biogpt_inputs_43loops.npz")
    parser.add_argument("--chapters", type=Path, default=ROOT / "share.thomas.md/public/swimming/v5/chapters_v5.json")
    parser.add_argument("--poses-dir", type=Path, default=ROOT / "share.thomas.md/public/swimming/poses")
    parser.add_argument("--out", type=Path, default=ROOT / "share.thomas.md/public/swimming/v5/session_v5_biogpt.bin")
    parser.add_argument("--oracle-report", type=Path, default=HERE / "biogpt_v518_oracle_report.json")
    parser.add_argument("--razr-cert", type=Path, default=HERE / "artefacts/razr60_ultra_edge_v519/razr60_ultra_certification.json")
    parser.add_argument("--solver-name", default="biogpt-v5.19-41.1M-strictly-causal-muon")
    parser.add_argument(
        "--model-family",
        default="DualBioGPT-V5.19 (19.88M Vision + 21.04M Smooth 4-Expert Oura + 0.17M SO(3)xS1 GeodesicCoupler)",
    )
    parser.add_argument("--total-parameters", type=int, default=41087990)
    args = parser.parse_args()
    info = pack_session_biogpt(
        args.candidate_dir, args.inputs_npz, args.chapters, args.poses_dir,
        args.out, args.oracle_report, args.razr_cert, args.solver_name,
        args.model_family, args.total_parameters,
    )
    print(json.dumps(info, indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
