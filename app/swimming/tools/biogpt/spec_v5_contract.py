"""Canonical V5 Swimming Articulated Skeleton, Differentiable SO(3) Quaternion FK,
Calibrated Camera + Flat-Interface Snell Refraction, and Binary Motion Stream (SWM5).

Shared identically by:
  - All Stage-3 SO(3) trajectory optimizers (PyTorch / SciPy)
  - All Stage-3 Hill-type musculoskeletal inverse-dynamics solvers
  - The frozen V5 oracle & verification scripts
  - The Three.js WebGL2 single-video browser client

Coordinate convention (matches CONTRACT.md & V4 pool frame):
  +X : along pool lane (L -> R in video = away from turn wall; approach crawl is -X)
  +Y : downward (gravity = [0, +1, 0], water surface = y_water = 0.0, submerged y > 0)
  +Z : right-handed lateral axis across lane (+Z = swimmer's right when facing +X prone)

Privacy guarantee:
  Uses standard published Winter (2009) dimensionless adult swimmer proportions at a
  generic reference stature (1.76 m) — NEVER reads or embeds private calibration.json scalars.
"""

from __future__ import annotations

import json
import math
import struct
from dataclasses import dataclass
from pathlib import Path
from typing import Dict, List, Optional, Tuple

import numpy as np

try:
    import torch
    HAS_TORCH = True
except ImportError:
    torch = None
    HAS_TORCH = False

# ==============================================================================
# 1. CANONICAL 21-JOINT ARTICULATED SKELETON (STRICTLY RIGID BONES, 0 SHRINKAGE)
# ==============================================================================
# COCO-17 indices (0..16) + hands (17, 18) + toes (19, 20)
JOINT_NAMES: Tuple[str, ...] = (
    "nose",            # 0
    "left_eye",        # 1
    "right_eye",       # 2
    "left_ear",        # 3
    "right_ear",       # 4
    "left_shoulder",   # 5
    "right_shoulder",  # 6
    "left_elbow",      # 7
    "right_elbow",     # 8
    "left_wrist",      # 9
    "right_wrist",     # 10
    "left_hip",        # 11
    "right_hip",       # 12
    "left_knee",       # 13
    "right_knee",      # 14
    "left_ankle",      # 15
    "right_ankle",     # 16
    "left_hand",       # 17
    "right_hand",      # 18
    "left_toe",        # 19
    "right_toe",       # 20
)

# Standardized Winter (2009) adult anthropometry (generic 1.76 m stature, zero PII)
STD_SEG_M: Dict[str, float] = {
    "hip_half_w": 0.102,
    "sh_half_w": 0.192,
    "pelvis_to_thorax": 0.278,
    "thorax_to_sh": 0.242,
    "sh_to_head": 0.214,
    "upper_arm": 0.318,
    "forearm": 0.264,
    "hand": 0.184,
    "thigh": 0.428,
    "shank": 0.418,
    "foot": 0.248,
}

# Anatomical muscle channels (20 bilateral + 44 extended anatomical head map)
MUSCLE_ORDER_20: Tuple[str, ...] = (
    "lats_L", "lats_R",
    "pecs_L", "pecs_R",
    "deltoids_L", "deltoids_R",
    "biceps_L", "biceps_R",
    "triceps_L", "triceps_R",
    "core_L", "core_R",
    "glutes_L", "glutes_R",
    "quads_L", "quads_R",
    "hamstrings_L", "hamstrings_R",
    "calves_L", "calves_R",
)

# 24-channel extended anatomical muscle map (adds explicit iliopsoas & rotator cuff)
MUSCLE_ORDER_24: Tuple[str, ...] = MUSCLE_ORDER_20 + (
    "iliopsoas_L", "iliopsoas_R",
    "rotator_cuff_L", "rotator_cuff_R",
)

PHASE_TO_ID: Dict[str, int] = {
    "approach_crawl": 0,
    "flip_turn": 1,
    "underwater_glide": 2,
    "breakout_exit": 3,
}
ID_TO_PHASE: Tuple[str, ...] = (
    "approach_crawl",
    "flip_turn",
    "underwater_glide",
    "breakout_exit",
)

# ------------------------------------------------------------------------------
# Continuous 33-DOF Per-Frame Kinematic Parameterization:
#   [0:3]   p_pelvis    (world pelvis center in meters: x, y_depth, z)
#   [3:9]   r6_pelvis   (6D continuous SO(3) rotation of pelvis -> exact R_pelvis)
#   [9:12]  q_spine     (lumbar+thorax flex, lateral bend, axial twist in rad)
#   [12:14] q_neck      (neck pitch, yaw in rad)
#   [14:17] q_sh_L      (left shoulder: flex/elev, abd, int/ext rot)
#   [17:19] q_el_L      (left elbow: flexion >=0, forearm pronation)
#   [19:22] q_sh_R      (right shoulder: flex/elev, abd, int/ext rot)
#   [22:24] q_el_R      (right elbow: flexion >=0, forearm pronation)
#   [24:27] q_hip_L     (left hip: flexion, abduction, int/ext rot)
#   [27:29] q_kn_an_L   (left knee flexion >=0, left ankle plantarflexion)
#   [29:32] q_hip_R     (right hip: flexion, abduction, int/ext rot)
#   [32:34] q_kn_an_R   (right knee flexion >=0, right ankle plantarflexion)
# Total: 34 continuous scalars per frame (completely independent L & R chains!)
# ------------------------------------------------------------------------------
DOF_DIM = 34

# Physiological ROM bounds (radians) for indices [9:34]
ROM_BOUNDS_RAD: Dict[str, Tuple[float, float]] = {
    "spine_flex": (-0.65, 1.45),     # + = tuck flexion, - = mild arch
    "spine_lat": (-0.45, 0.45),
    "spine_twist": (-0.85, 0.85),
    "neck_pitch": (-0.70, 0.85),
    "neck_yaw": (-1.15, 1.15),
    "sh_flex": (-3.14, 3.14),        # full circumduction around coronal/sagittal plane
    "sh_abd": (-0.55, 2.35),
    "sh_rot": (-1.65, 1.65),
    "el_flex": (0.04, 2.45),         # strictly >= 0 (no hyperextension!)
    "el_pron": (-1.40, 1.40),
    "hip_flex": (-0.55, 2.15),       # + = flexion (tuck/kick down), - = extension
    "hip_abd": (-0.35, 0.75),        # free L/R lateral separation!
    "hip_rot": (-0.65, 0.65),
    "knee_flex": (0.02, 2.35),       # strictly >= 0 (bends backward/dorsally)
    "ankle_pf": (-0.25, 1.48),       # 0 = neutral 90 deg ventral (wall plant), +1.35 = streamlined pointed toes (-X)
}

ROM_LO = np.array([
    ROM_BOUNDS_RAD["spine_flex"][0], ROM_BOUNDS_RAD["spine_lat"][0], ROM_BOUNDS_RAD["spine_twist"][0],
    ROM_BOUNDS_RAD["neck_pitch"][0], ROM_BOUNDS_RAD["neck_yaw"][0],
    ROM_BOUNDS_RAD["sh_flex"][0], ROM_BOUNDS_RAD["sh_abd"][0], ROM_BOUNDS_RAD["sh_rot"][0],
    ROM_BOUNDS_RAD["el_flex"][0], ROM_BOUNDS_RAD["el_pron"][0],
    ROM_BOUNDS_RAD["sh_flex"][0], ROM_BOUNDS_RAD["sh_abd"][0], ROM_BOUNDS_RAD["sh_rot"][0],
    ROM_BOUNDS_RAD["el_flex"][0], ROM_BOUNDS_RAD["el_pron"][0],
    ROM_BOUNDS_RAD["hip_flex"][0], ROM_BOUNDS_RAD["hip_abd"][0], ROM_BOUNDS_RAD["hip_rot"][0],
    ROM_BOUNDS_RAD["knee_flex"][0], ROM_BOUNDS_RAD["ankle_pf"][0],
    ROM_BOUNDS_RAD["hip_flex"][0], ROM_BOUNDS_RAD["hip_abd"][0], ROM_BOUNDS_RAD["hip_rot"][0],
    ROM_BOUNDS_RAD["knee_flex"][0], ROM_BOUNDS_RAD["ankle_pf"][0],
], dtype=np.float64)

ROM_HI = np.array([
    ROM_BOUNDS_RAD["spine_flex"][1], ROM_BOUNDS_RAD["spine_lat"][1], ROM_BOUNDS_RAD["spine_twist"][1],
    ROM_BOUNDS_RAD["neck_pitch"][1], ROM_BOUNDS_RAD["neck_yaw"][1],
    ROM_BOUNDS_RAD["sh_flex"][1], ROM_BOUNDS_RAD["sh_abd"][1], ROM_BOUNDS_RAD["sh_rot"][1],
    ROM_BOUNDS_RAD["el_flex"][1], ROM_BOUNDS_RAD["el_pron"][1],
    ROM_BOUNDS_RAD["sh_flex"][1], ROM_BOUNDS_RAD["sh_abd"][1], ROM_BOUNDS_RAD["sh_rot"][1],
    ROM_BOUNDS_RAD["el_flex"][1], ROM_BOUNDS_RAD["el_pron"][1],
    ROM_BOUNDS_RAD["hip_flex"][1], ROM_BOUNDS_RAD["hip_abd"][1], ROM_BOUNDS_RAD["hip_rot"][1],
    ROM_BOUNDS_RAD["knee_flex"][1], ROM_BOUNDS_RAD["ankle_pf"][1],
    ROM_BOUNDS_RAD["hip_flex"][1], ROM_BOUNDS_RAD["hip_abd"][1], ROM_BOUNDS_RAD["hip_rot"][1],
    ROM_BOUNDS_RAD["knee_flex"][1], ROM_BOUNDS_RAD["ankle_pf"][1],
], dtype=np.float64)


# ==============================================================================
# 2. EXACT SO(3) ROTATION HELPERS (NUMPY + DIFFERENTIABLE PYTORCH PARITY)
# ==============================================================================
def rot6d_to_mat_np(r6: np.ndarray) -> np.ndarray:
    """Zhou et al. 6D continuous representation (..., 6) -> exact orthonormal (..., 3, 3)."""
    a1 = r6[..., 0:3]
    a2 = r6[..., 3:6]
    b1 = a1 / np.maximum(np.linalg.norm(a1, axis=-1, keepdims=True), 1e-8)
    proj = np.sum(b1 * a2, axis=-1, keepdims=True) * b1
    b2 = a2 - proj
    b2 = b2 / np.maximum(np.linalg.norm(b2, axis=-1, keepdims=True), 1e-8)
    b3 = np.cross(b1, b2)
    return np.stack([b1, b2, b3], axis=-1)


def mat_to_rot6d_np(R: np.ndarray) -> np.ndarray:
    """Rotation matrix (..., 3, 3) -> 6D vector (..., 6) = [col0, col1]."""
    return np.concatenate([R[..., :, 0], R[..., :, 1]], axis=-1)


def mat_to_quat_xyzw_np(R: np.ndarray) -> np.ndarray:
    """Exact rotation matrix (..., 3, 3) -> unit quaternion (..., 4) in xyzw order."""
    shape = R.shape[:-2]
    Rf = R.reshape(-1, 3, 3)
    N = Rf.shape[0]
    q = np.zeros((N, 4), dtype=np.float64)
    tr = Rf[:, 0, 0] + Rf[:, 1, 1] + Rf[:, 2, 2]
    for i in range(N):
        m = Rf[i]
        t = tr[i]
        if t > 0.0:
            s = math.sqrt(t + 1.0) * 2.0
            w = 0.25 * s
            x = (m[2, 1] - m[1, 2]) / s
            y = (m[0, 2] - m[2, 0]) / s
            z = (m[1, 0] - m[0, 1]) / s
        elif m[0, 0] > m[1, 1] and m[0, 0] > m[2, 2]:
            s = math.sqrt(max(1e-12, 1.0 + m[0, 0] - m[1, 1] - m[2, 2])) * 2.0
            w = (m[2, 1] - m[1, 2]) / s
            x = 0.25 * s
            y = (m[0, 1] + m[1, 0]) / s
            z = (m[0, 2] + m[2, 0]) / s
        elif m[1, 1] > m[2, 2]:
            s = math.sqrt(max(1e-12, 1.0 + m[1, 1] - m[0, 0] - m[2, 2])) * 2.0
            w = (m[0, 2] - m[2, 0]) / s
            x = (m[0, 1] + m[1, 0]) / s
            y = 0.25 * s
            z = (m[1, 2] + m[2, 1]) / s
        else:
            s = math.sqrt(max(1e-12, 1.0 + m[2, 2] - m[0, 0] - m[1, 1])) * 2.0
            w = (m[1, 0] - m[0, 1]) / s
            x = (m[0, 2] + m[2, 0]) / s
            y = (m[1, 2] + m[2, 1]) / s
            z = 0.25 * s
        norm = math.sqrt(x * x + y * y + z * z + w * w)
        q[i] = [x / norm, y / norm, z / norm, w / norm]
    return q.reshape(*shape, 4)


def quat_xyzw_to_mat_np(q: np.ndarray) -> np.ndarray:
    """Unit quaternion (..., 4) xyzw -> rotation matrix (..., 3, 3)."""
    qn = q / np.maximum(np.linalg.norm(q, axis=-1, keepdims=True), 1e-8)
    x, y, z, w = qn[..., 0], qn[..., 1], qn[..., 2], qn[..., 3]
    xx, yy, zz = x * x, y * y, z * z
    xy, xz, yz = x * y, x * z, y * z
    wx, wy, wz = w * x, w * y, w * z
    R = np.empty(q.shape[:-1] + (3, 3), dtype=np.float64)
    R[..., 0, 0] = 1.0 - 2.0 * (yy + zz)
    R[..., 0, 1] = 2.0 * (xy - wz)
    R[..., 0, 2] = 2.0 * (xz + wy)
    R[..., 1, 0] = 2.0 * (xy + wz)
    R[..., 1, 1] = 1.0 - 2.0 * (xx + zz)
    R[..., 1, 2] = 2.0 * (yz - wx)
    R[..., 2, 0] = 2.0 * (xz - wy)
    R[..., 2, 1] = 2.0 * (yz + wx)
    R[..., 2, 2] = 1.0 - 2.0 * (xx + yy)
    return R


def _rx_np(a: np.ndarray) -> np.ndarray:
    c, s = np.cos(a), np.sin(a)
    z, o = np.zeros_like(c), np.ones_like(c)
    return np.stack([
        np.stack([o, z, z], axis=-1),
        np.stack([z, c, -s], axis=-1),
        np.stack([z, s, c], axis=-1),
    ], axis=-2)


def _ry_np(a: np.ndarray) -> np.ndarray:
    c, s = np.cos(a), np.sin(a)
    z, o = np.zeros_like(c), np.ones_like(c)
    return np.stack([
        np.stack([c, z, s], axis=-1),
        np.stack([z, o, z], axis=-1),
        np.stack([-s, z, c], axis=-1),
    ], axis=-2)


def _rz_np(a: np.ndarray) -> np.ndarray:
    c, s = np.cos(a), np.sin(a)
    z, o = np.zeros_like(c), np.ones_like(c)
    return np.stack([
        np.stack([c, -s, z], axis=-1),
        np.stack([s, c, z], axis=-1),
        np.stack([z, z, o], axis=-1),
    ], axis=-2)


def fk_numpy(state: np.ndarray, seg: Optional[Dict[str, float]] = None) -> Dict[str, np.ndarray]:
    """Exact rigid-bone SO(3) Forward Kinematics in NumPy.

    Args:
      state: (T, 34) continuous kinematic state per frame.
        Neutral rest pose (R_pelvis = I, all angles = 0):
          Swimmer is prone facing +X (head at +X, feet at -X, belly toward +Y down,
          right side toward +Z, left side toward -Z).
          Arms at q_sh = 0 point forward along +X (streamline!).
          Legs at q_hip = 0 point backward along -X (streamline!).

    Returns dict with:
      points3d: (T, 21, 3) world positions in meters
      quats_xyzw: (T, 14, 4) canonical bone world unit quaternions
                  [pelvis, thorax, head, sh_L, el_L, hand_L, sh_R, el_R, hand_R,
                   hip_L, knee_L, foot_L, hip_R, knee_R] (+ foot_R = 15)
      rot_mats: dict of key segment world rotation matrices (T, 3, 3)
    """
    S = seg or STD_SEG_M
    st = np.atleast_2d(np.asarray(state, dtype=np.float64))
    T = st.shape[0]

    p_pelvis = st[:, 0:3]
    R_pelvis = rot6d_to_mat_np(st[:, 3:9])  # (T, 3, 3)

    # Spine: R_thorax = R_pelvis @ Rz(flex) @ Ry(lat) @ Rx(twist)
    # Note: +flex pitches cranial +X axis toward ventral +Y -> Rz(+flex) maps (1,0,0) -> (cos, sin, 0)!
    R_spine_loc = _rz_np(st[:, 9]) @ _ry_np(st[:, 10]) @ _rx_np(st[:, 11])
    R_thorax = R_pelvis @ R_spine_loc
    R_mid_spine = R_pelvis @ (_rz_np(0.5 * st[:, 9]) @ _ry_np(0.5 * st[:, 10]) @ _rx_np(0.5 * st[:, 11]))

    # Neck / Head: Rz(pitch) pitches chin up/down; Rx(yaw) turns face axially left/right to breathe!
    R_head = R_thorax @ _rz_np(st[:, 12]) @ _rx_np(st[:, 13])

    def vec(x: float, y: float, z: float) -> np.ndarray:
        return np.broadcast_to(np.array([x, y, z], dtype=np.float64), (T, 3))

    def rot_v(R: np.ndarray, v: np.ndarray) -> np.ndarray:
        return np.einsum("tij,tj->ti", R, v)

    # Pelvis hips (strictly rigid distance 2 * hip_half_w)
    hip_L = p_pelvis + rot_v(R_pelvis, vec(0.0, 0.0, -S["hip_half_w"]))
    hip_R = p_pelvis + rot_v(R_pelvis, vec(0.0, 0.0, +S["hip_half_w"]))

    # Thorax center & shoulders (strictly rigid distance 2 * sh_half_w)
    p_mid = p_pelvis + rot_v(R_mid_spine, vec(S["pelvis_to_thorax"], 0.0, 0.0))
    p_sh_mid = p_mid + rot_v(R_thorax, vec(S["thorax_to_sh"], 0.0, 0.0))
    sh_L = p_sh_mid + rot_v(R_thorax, vec(0.0, 0.0, -S["sh_half_w"]))
    sh_R = p_sh_mid + rot_v(R_thorax, vec(0.0, 0.0, +S["sh_half_w"]))

    # Head landmarks (COCO 0..4) rigidly attached to R_head
    p_head_c = p_sh_mid + rot_v(R_head, vec(S["sh_to_head"], 0.0, 0.0))
    nose = p_head_c + rot_v(R_head, vec(0.045, 0.072, 0.0))
    eye_L = p_head_c + rot_v(R_head, vec(0.032, 0.055, -0.034))
    eye_R = p_head_c + rot_v(R_head, vec(0.032, 0.055, +0.034))
    ear_L = p_head_c + rot_v(R_head, vec(-0.015, 0.012, -0.072))
    ear_R = p_head_c + rot_v(R_head, vec(-0.015, 0.012, +0.072))

    # Independent Left & Right Arm Chains
    # At q_sh = 0, upper arm points along +X (streamline overhead!).
    # Rz(+flex) sweeps arm ventrally (+Y underwater pull) through -X (hip push) to -Y (aerial recovery)!
    # Ry(-side * abd) abducts laterally away from midline (-Z for L, +Z for R).
    def arm_chain(sh_pos: np.ndarray, q_sh: np.ndarray, q_el: np.ndarray, side: float):
        R_ua = R_thorax @ _rz_np(q_sh[:, 0]) @ _ry_np(-side * q_sh[:, 1]) @ _rx_np(side * q_sh[:, 2])
        el_pos = sh_pos + rot_v(R_ua, vec(S["upper_arm"], 0.0, 0.0))
        # Elbow flexion folds forearm ventrally/medially (+Y in local arm frame via Rz(+el_flex))
        R_fa = R_ua @ _rz_np(q_el[:, 0]) @ _rx_np(side * q_el[:, 1])
        wr_pos = el_pos + rot_v(R_fa, vec(S["forearm"], 0.0, 0.0))
        hd_pos = wr_pos + rot_v(R_fa, vec(S["hand"], 0.0, 0.0))
        return el_pos, wr_pos, hd_pos, R_ua, R_fa

    el_L, wr_L, hd_L, R_ua_L, R_fa_L = arm_chain(sh_L, st[:, 14:17], st[:, 17:19], -1.0)
    el_R, wr_R, hd_R, R_ua_R, R_fa_R = arm_chain(sh_R, st[:, 19:22], st[:, 22:24], +1.0)

    # Independent Left & Right Leg Chains
    # At q_hip = 0, thigh points along -X (streamline trailing behind pelvis!).
    # Rz(-hip_flex) pitches (-1, 0, 0) toward +Y ventral (hip flexion = knee forward/down!).
    # Ry(+side * hip_abd) abducts thigh laterally (-Z for L, +Z for R).
    # Knee flexion (+knee_flex) bends shank dorsally/backward via Rz(+knee_flex).
    def leg_chain(hip_pos: np.ndarray, q_hip: np.ndarray, q_ka: np.ndarray, side: float):
        R_th = R_pelvis @ _rz_np(-q_hip[:, 0]) @ _ry_np(side * q_hip[:, 1]) @ _rx_np(side * q_hip[:, 2])
        kn_pos = hip_pos + rot_v(R_th, vec(-S["thigh"], 0.0, 0.0))
        R_shk = R_th @ _rz_np(+q_ka[:, 0])
        an_pos = kn_pos + rot_v(R_shk, vec(-S["shank"], 0.0, 0.0))
        # Foot at ankle_pf=0 is neutral (~86 deg ventral/+Y, soles flat on wall);
        # at ankle_pf=+1.36 points streamlined backward (-X) with ~8 deg ventral contour (+Y, NEVER dorsal -Y!).
        # Note: Rz(-theta) rotates (-1, 0, 0) -> (-cos(theta), +sin(theta), 0) where +Y is ventral/down!
        R_ft = R_shk @ _rz_np(-(math.pi * 0.48 - q_ka[:, 1]))
        toe_pos = an_pos + rot_v(R_ft, vec(-S["foot"], 0.0, 0.0))
        return kn_pos, an_pos, toe_pos, R_th, R_shk, R_ft

    kn_L, an_L, toe_L, R_th_L, R_shk_L, R_ft_L = leg_chain(hip_L, st[:, 24:27], st[:, 27:29], -1.0)
    kn_R, an_R, toe_R, R_th_R, R_shk_R, R_ft_R = leg_chain(hip_R, st[:, 29:32], st[:, 32:34], +1.0)

    pts = np.stack([
        nose, eye_L, eye_R, ear_L, ear_R,
        sh_L, sh_R, el_L, el_R, wr_L, wr_R,
        hip_L, hip_R, kn_L, kn_R, an_L, an_R,
        hd_L, hd_R, toe_L, toe_R,
    ], axis=1)  # (T, 21, 3)

    bone_mats = np.stack([
        R_pelvis, R_thorax, R_head,
        R_ua_L, R_fa_L, R_ua_R, R_fa_R,
        R_th_L, R_shk_L, R_ft_L, R_th_R, R_shk_R, R_ft_R,
    ], axis=1)  # (T, 13, 3, 3)
    quats = mat_to_quat_xyzw_np(bone_mats)

    return {
        "points3d": pts,
        "quats_xyzw": quats,
        "bone_mats": bone_mats,
        "R_pelvis": R_pelvis,
        "R_thorax": R_thorax,
    }


# ==============================================================================
# 3. DIFFERENTIABLE PYTORCH FK (EXACT PARITY WITH fk_numpy TO < 1e-6 m)
# ==============================================================================
if HAS_TORCH:
    def rot6d_to_mat_torch(r6: "torch.Tensor") -> "torch.Tensor":
        a1 = r6[..., 0:3]
        a2 = r6[..., 3:6]
        b1 = a1 / torch.clamp(torch.linalg.norm(a1, dim=-1, keepdim=True), min=1e-8)
        b2 = a2 - (b1 * a2).sum(dim=-1, keepdim=True) * b1
        b2 = b2 / torch.clamp(torch.linalg.norm(b2, dim=-1, keepdim=True), min=1e-8)
        b3 = torch.cross(b1, b2, dim=-1)
        return torch.stack([b1, b2, b3], dim=-1)

    def _rx_t(a: "torch.Tensor") -> "torch.Tensor":
        c, s = torch.cos(a), torch.sin(a)
        z, o = torch.zeros_like(c), torch.ones_like(c)
        return torch.stack([
            torch.stack([o, z, z], dim=-1),
            torch.stack([z, c, -s], dim=-1),
            torch.stack([z, s, c], dim=-1),
        ], dim=-2)

    def _ry_t(a: "torch.Tensor") -> "torch.Tensor":
        c, s = torch.cos(a), torch.sin(a)
        z, o = torch.zeros_like(c), torch.ones_like(c)
        return torch.stack([
            torch.stack([c, z, s], dim=-1),
            torch.stack([z, o, z], dim=-1),
            torch.stack([-s, z, c], dim=-1),
        ], dim=-2)

    def _rz_t(a: "torch.Tensor") -> "torch.Tensor":
        c, s = torch.cos(a), torch.sin(a)
        z, o = torch.zeros_like(c), torch.ones_like(c)
        return torch.stack([
            torch.stack([c, -s, z], dim=-1),
            torch.stack([s, c, z], dim=-1),
            torch.stack([z, z, o], dim=-1),
        ], dim=-2)

    def fk_torch(state: "torch.Tensor", seg: Optional[Dict[str, float]] = None) -> "torch.Tensor":
        """Differentiable PyTorch FK: state (T, 34) -> points3d (T, 21, 3)."""
        S = seg or STD_SEG_M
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
            return el_pos, wr_pos, hd_pos

        el_L, wr_L, hd_L = arm(sh_L, state[:, 14:17], state[:, 17:19], -1.0)
        el_R, wr_R, hd_R = arm(sh_R, state[:, 19:22], state[:, 22:24], +1.0)

        def leg(hip_pos, q_hip, q_ka, side: float):
            R_th = R_pelvis @ _rz_t(-q_hip[:, 0]) @ _ry_t(side * q_hip[:, 1]) @ _rx_t(side * q_hip[:, 2])
            kn_pos = hip_pos + rv(R_th, v3(-S["thigh"], 0.0, 0.0))
            R_shk = R_th @ _rz_t(+q_ka[:, 0])
            an_pos = kn_pos + rv(R_shk, v3(-S["shank"], 0.0, 0.0))
            R_ft = R_shk @ _rz_t(-(math.pi * 0.48 - q_ka[:, 1]))
            toe_pos = an_pos + rv(R_ft, v3(-S["foot"], 0.0, 0.0))
            return kn_pos, an_pos, toe_pos

        kn_L, an_L, toe_L = leg(hip_L, state[:, 24:27], state[:, 27:29], -1.0)
        kn_R, an_R, toe_R = leg(hip_R, state[:, 29:32], state[:, 32:34], +1.0)

        return torch.stack([
            nose, eye_L, eye_R, ear_L, ear_R,
            sh_L, sh_R, el_L, el_R, wr_L, wr_R,
            hip_L, hip_R, kn_L, kn_R, an_L, an_R,
            hd_L, hd_R, toe_L, toe_R,
        ], dim=1)

    def rom_barrier_torch(state: "torch.Tensor") -> "torch.Tensor":
        """Smooth quadratic ROM violation barrier on state[:, 9:34]."""
        lo = torch.tensor(ROM_LO, dtype=state.dtype, device=state.device)
        hi = torch.tensor(ROM_HI, dtype=state.dtype, device=state.device)
        q = state[:, 9:34]
        below = torch.relu(lo - q)
        above = torch.relu(q - hi)
        return (below * below + above * above).mean()


# ==============================================================================
# 4. CALIBRATED CAMERA PROJECTION + FLAT-INTERFACE SNELL REFRACTION (n=1.333)
# ==============================================================================
@dataclass(frozen=True)
class CameraV5:
    """Pool tripod oblique camera with perspective scale & optional flat-interface Snell refraction.

    Projects world 3D points (meters, +Y down, water surface at y=0) into 960x682 pixels.
    For submerged points (y > 0), flat-interface Snell refraction (n_w = 1.333) raises apparent
    depth from y_true to y_app = y_true * apparent_depth_ratio(grazing_angle, n_w).
    At pitch ~ 19.5 deg (incidence angle theta_i ~ 70.5 deg from water normal):
      sin(theta_r) = sin(theta_i) / 1.333 -> theta_r ~ 45.0 deg
      apparent depth ratio dy_app / dy_true = cos(theta_i)^3 / (n_w * cos(theta_r)^3)
      and first-order ray intersection gives y_app ≈ y_true * (tan(theta_r) / tan(theta_i)) ≈ 0.354 * y_true
      (smoothly blended across the wavy surface band [-0.04 m, +0.06 m]).
    """
    width: float = 960.0
    height: float = 682.0
    yaw_deg: float = -4.59
    pitch_deg: float = -19.45
    roll_deg: float = 23.81
    s0: float = 0.0701
    s1: float = 0.2846
    n_water: float = 1.333
    use_snell: bool = True
    du_px: float = 0.0
    dv_px: float = 0.0

    def _apparent_y_ratio(self) -> float:
        theta_i = math.radians(90.0 - abs(self.pitch_deg))
        sin_r = min(0.99, math.sin(theta_i) / self.n_water)
        theta_r = math.asin(sin_r)
        return math.tan(theta_r) / max(1e-4, math.tan(theta_i))

    def _trig(self) -> Tuple[float, float, float, float, float, float, float]:
        return (
            math.cos(math.radians(self.yaw_deg)),
            math.sin(math.radians(self.yaw_deg)),
            math.cos(math.radians(self.pitch_deg)),
            math.sin(math.radians(self.pitch_deg)),
            math.cos(math.radians(self.roll_deg)),
            math.sin(math.radians(self.roll_deg)),
            self.width / self.height,
        )

    def project_np(
        self,
        pts3d: np.ndarray,
        anchor_cx: np.ndarray,
        anchor_mid2_norm: np.ndarray,
        y_water: float = 0.0,
    ) -> np.ndarray:
        """Project (T, J, 3) meters -> (T, J, 2) pixels in [960, 682]."""
        cy, sy, cp, sp, cr, sr, asp = self._trig()
        pts = np.array(pts3d, dtype=np.float64, copy=True)
        if self.use_snell:
            ratio = self._apparent_y_ratio()
            sub_depth = np.maximum(0.0, pts[..., 1] - y_water)
            # Smooth wave-band blend over 0..0.06 m
            w_sub = np.clip(sub_depth / 0.06, 0.0, 1.0)
            pts[..., 1] = pts[..., 1] - w_sub * (1.0 - ratio) * sub_depth

        mid3 = 0.25 * (pts[:, 5] + pts[:, 6] + pts[:, 11] + pts[:, 12])
        d = pts - mid3[:, None, :]
        x1 = d[..., 0] * cy + d[..., 2] * sy
        z1 = -d[..., 0] * sy + d[..., 2] * cy
        y2 = d[..., 1] * cp - z1 * sp
        u = x1 * cr - y2 * sr
        v = x1 * sr + y2 * cr
        sc = (self.s0 + self.s1 * anchor_cx)[:, None]
        u_px = (anchor_mid2_norm[:, None, 0] + u * sc / asp) * self.width + self.du_px
        v_px = (anchor_mid2_norm[:, None, 1] + v * sc) * self.height + self.dv_px
        return np.stack([u_px, v_px], axis=-1)

    def project_torch(
        self,
        pts3d: "torch.Tensor",
        anchor_cx: "torch.Tensor",
        anchor_mid2_norm: "torch.Tensor",
        y_water: float = 0.0,
    ) -> "torch.Tensor":
        """Differentiable PyTorch projection: (T, J, 3) -> (T, J, 2) pixels [960, 682]."""
        cy, sy, cp, sp, cr, sr, asp = self._trig()
        if self.use_snell:
            ratio = self._apparent_y_ratio()
            y_raw = pts3d[..., 1]
            sub_depth = torch.relu(y_raw - y_water)
            w_sub = torch.clamp(sub_depth / 0.06, 0.0, 1.0)
            y_eff = y_raw - w_sub * (1.0 - ratio) * sub_depth
            pts = torch.stack([pts3d[..., 0], y_eff, pts3d[..., 2]], dim=-1)
        else:
            pts = pts3d

        mid3 = 0.25 * (pts[:, 5] + pts[:, 6] + pts[:, 11] + pts[:, 12])
        d = pts - mid3[:, None, :]
        x1 = d[..., 0] * cy + d[..., 2] * sy
        z1 = -d[..., 0] * sy + d[..., 2] * cy
        y2 = d[..., 1] * cp - z1 * sp
        u = x1 * cr - y2 * sr
        v = x1 * sr + y2 * cr
        sc = (self.s0 + self.s1 * anchor_cx)[:, None]
        u_px = (anchor_mid2_norm[:, None, 0] + u * sc / asp) * self.width + self.du_px
        v_px = (anchor_mid2_norm[:, None, 1] + v * sc) * self.height + self.dv_px
        return torch.stack([u_px, v_px], dim=-1)


# ==============================================================================
# 5. VERSIONED BINARY MOTION STREAM (SWM5) FOR ZERO-RELOAD BROWSER PLAYBACK
# ==============================================================================
SWM5_MAGIC = b"SWM5"
SWM5_VERSION = 1


def encode_session_v5_bin(
    out_path: str | Path,
    *,
    timestamps_media: np.ndarray,   # (N,) float32 seconds in stitched video
    segment_ids: np.ndarray,        # (N,) uint16 loop index 1..43 (never interp across cuts!)
    phase_ids: np.ndarray,          # (N,) uint8 (0..3)
    points3d: np.ndarray,           # (N, 21, 3) float32 meters
    quats_xyzw: np.ndarray,         # (N, 13, 4) float32 unit quaternions
    proj2d_norm: np.ndarray,        # (N, 17, 2) float32 normalized [0..1]
    muscles_lr: np.ndarray,         # (N, M) float32 in [0, 1] -> packed uint8 [0..255]
    muscle_unc: np.ndarray,         # (N, M) float32 in [0, 1] -> packed uint8 [0..255]
    power_w: np.ndarray,            # (N,) float32 mechanical watts
    conf: np.ndarray,               # (N,) float32 frame confidence
    muscle_names: List[str],
    meta_extra: Optional[Dict] = None,
) -> int:
    """Write single-file SWM5 binary motion stream for WebGL2 Three.js playback."""
    N = int(timestamps_media.shape[0])
    M = int(muscles_lr.shape[1])
    assert points3d.shape == (N, 21, 3)
    assert quats_xyzw.shape == (N, 13, 4)
    assert proj2d_norm.shape == (N, 17, 2)
    assert muscle_unc.shape == (N, M)

    header = {
        "version": SWM5_VERSION,
        "nFrames": N,
        "nJoints3d": 21,
        "nBonesQuat": 13,
        "nJoints2d": 17,
        "nMuscles": M,
        "muscleNames": list(muscle_names),
        "phaseNames": list(ID_TO_PHASE),
        "endian": "little",
        "noCrossCutInterp": True,
        **(meta_extra or {}),
    }
    header_bytes = json.dumps(header, separators=(",", ":")).encode("utf-8")
    # Pad header to 4-byte alignment so all Float32Array views are aligned in JS!
    pad = (4 - ((8 + len(header_bytes)) % 4)) % 4
    header_padded = header_bytes + (b" " * pad)

    p_buf = np.ascontiguousarray(timestamps_media, dtype="<f4").tobytes()
    seg_buf = np.ascontiguousarray(segment_ids, dtype="<u2").tobytes()
    ph_buf = np.ascontiguousarray(phase_ids, dtype="u1").tobytes()
    # Align to 4 bytes after uint16 + uint8 arrays
    pre_f32_len = len(seg_buf) + len(ph_buf)
    align_pad = b"\x00" * ((4 - (pre_f32_len % 4)) % 4)

    pts3_buf = np.ascontiguousarray(points3d, dtype="<f4").tobytes()
    q_buf = np.ascontiguousarray(quats_xyzw, dtype="<f4").tobytes()
    proj_buf = np.ascontiguousarray(proj2d_norm, dtype="<f4").tobytes()
    pw_buf = np.ascontiguousarray(power_w, dtype="<f4").tobytes()
    cf_buf = np.ascontiguousarray(conf, dtype="<f4").tobytes()
    m_buf = np.ascontiguousarray(np.clip(np.round(muscles_lr * 255.0), 0, 255), dtype="u1").tobytes()
    u_buf = np.ascontiguousarray(np.clip(np.round(muscle_unc * 255.0), 0, 255), dtype="u1").tobytes()

    out_p = Path(out_path)
    out_p.parent.mkdir(parents=True, exist_ok=True)
    with out_p.open("wb") as f:
        f.write(SWM5_MAGIC)
        f.write(struct.pack("<I", len(header_padded)))
        f.write(header_padded)
        f.write(p_buf)
        f.write(pts3_buf)
        f.write(q_buf)
        f.write(proj_buf)
        f.write(pw_buf)
        f.write(cf_buf)
        f.write(seg_buf)
        f.write(ph_buf)
        f.write(align_pad)
        f.write(m_buf)
        f.write(u_buf)
    return out_p.stat().st_size


def decode_session_v5_bin(in_path: str | Path) -> Tuple[Dict, Dict[str, np.ndarray]]:
    """Decode SWM5 binary motion stream back into header + exact NumPy arrays."""
    raw = Path(in_path).read_bytes()
    assert raw[:4] == SWM5_MAGIC, f"Invalid magic: {raw[:4]!r}"
    hdr_len = struct.unpack("<I", raw[4:8])[0]
    header = json.loads(raw[8:8 + hdr_len].decode("utf-8"))
    N = int(header["nFrames"])
    M = int(header["nMuscles"])
    off = 8 + hdr_len

    def take(dtype, count, shape=None):
        nonlocal off
        dt = np.dtype(dtype)
        nbytes = count * dt.itemsize
        arr = np.frombuffer(raw, dtype=dt, count=count, offset=off)
        off += nbytes
        return arr.reshape(shape) if shape is not None else arr

    t = take("<f4", N)
    pts3d = take("<f4", N * 21 * 3, (N, 21, 3))
    quats = take("<f4", N * 13 * 4, (N, 13, 4))
    proj2d = take("<f4", N * 17 * 2, (N, 17, 2))
    power_w = take("<f4", N)
    conf = take("<f4", N)
    seg_ids = take("<u2", N)
    phase_ids = take("u1", N)
    pad = (4 - ((N * 2 + N) % 4)) % 4
    off += pad
    muscles = take("u1", N * M, (N, M)).astype(np.float32) / 255.0
    muscle_unc = take("u1", N * M, (N, M)).astype(np.float32) / 255.0
    assert off == len(raw), f"Trailing bytes: {len(raw) - off}"
    return header, {
        "timestamps_media": t,
        "points3d": pts3d,
        "quats_xyzw": quats,
        "proj2d_norm": proj2d,
        "power_w": power_w,
        "conf": conf,
        "segment_ids": seg_ids,
        "phase_ids": phase_ids,
        "muscles_lr": muscles,
        "muscle_unc": muscle_unc,
    }
