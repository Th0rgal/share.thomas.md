"""NumPy stroke priors shared by the solver and SWM5 exporter."""
from typing import Tuple

import numpy as np


def smooth_step_c2(u: np.ndarray) -> np.ndarray:
    x = np.clip(u, 0.0, 1.0)
    return x * x * x * (10.0 + x * (-15.0 + 6.0 * x))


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


def coronal_evf_arm_prior_np(psi: np.ndarray, side_sign: float = 1.0, phase_lead: float = 0.24) -> Tuple[np.ndarray, np.ndarray, np.ndarray, np.ndarray]:
    """Return shoulder angles and elbow flexion for the V5.13 crawl prior.

    The underwater pull blends catch, insweep and finish. The recovery
    follows a lateral arc. These angles are a heuristic for missing poses.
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
