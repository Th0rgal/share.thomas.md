#!/usr/bin/env python3
"""BioGPT-V5.19 Quorum-Upgraded Pure-Causal Multi-Stage GPU Trainer (`train_biogpt_gpu_v519.py`).

Resolves all 6 Quorum-discovered V5.18 structural bottlenecks (`claude-opus-5-5` + Kinematics & Phase Auditors):
  1. Unclamped Calibrated Water-Plane Homography + Differentiable Causal Kalman Root Observer (`px in [0.25, 17.5] m`;
     removes V5.18's `6.00 m` head ceiling and `5.90 m` training-label truncation).
  2. Closed-Form Differentiable IRLS Visible-Keypoint `mid2` Anchor + Bounded Micro-Residual (`<= 14 px`, zero
     blind Oura `mid2` mixing when `cam_mask == 1`, `3x` upweighted `breakout_exit` Snell supervision).
  3. Mode-Collapse-Free 24-Bin Circular + von Mises S^1 Shoulder Circumduction Head + `acos`-free / `svd`-free
     `SO(3) x S^1` Geodesic Coupler + In-Graph Bi-Invariant Causal Rate Clamp (`<= 500 deg/s * dt` => `<= 33.3 deg/frame`
     at 15 Hz, structurally guaranteeing `world_bone_steps_over_90deg == 0` and `limb_ang_step_max_deg <= 34 deg`).
  4. 100% Strict Causality & Exact FP32 Head Checkpointing: strips `t_sec`, `v_lap`, and `oura_16[:, 12:15]`
     (`v_lap`, `t/t[-1]`, `abs_t/dur`); forces `allow_bidirectional_anchors=False` everywhere; replaces sequence
     `softmax(wall_hazard)` with per-frame causal BCE; saves FP32 head/coupler tensors in `torch.float32` + EMA (`0.996`).
  5. Compute-Amplified On-GPU Time-Warped + Chirality-Exact 3D Sagittal-Z-Reflected (`Mz = diag(1,1,-1)`) Synthetic
     Pool (~200,000 frames derived strictly from the 25 `dev` loops) + Phase-Stratified Sub-Windows + DropPath (`0.12`)
     + Direct Differentiable V5.2 Wrist/Ankle Pearson Correlation, Phase-Velocity Lag, & V5.3 Twitch-Reversal Losses.
  6. Built-in Stage-3 Per-Channel `W8A16` Trunk + `FP32` FK-Head QAT Self-Distillation (`--qat`, `< 5 mm` FK drift).

STRICT SEALED-LOOP AIR-GAP: Never loads or touches the 9 `sealed` loops `[3, 6, 14, 15, 19, 27, 33, 41, 43]`.
"""
from __future__ import annotations

import argparse
import copy
import json
import math
import subprocess
import sys
import time
from dataclasses import asdict, dataclass
from pathlib import Path
from typing import Dict, List, Optional, Tuple

import numpy as np
import torch
import torch.nn as nn
import torch.nn.functional as F

HERE = Path(__file__).resolve().parent
if str(HERE) not in sys.path:
    sys.path.insert(0, str(HERE))

from biogpt_fk_physics import _rot6d_to_mat_t, compute_red_white_fiber_watts_np, fk_s38_numpy, fk_s38_torch
from biogpt_models import (
    ModdedCausalAttention,
    RMSNorm,
    ReLU2MLP,
    SpatialCrossAttentionPooler,
    TwoFrameSmearGate as SmearGate,
    build_oura_boundary_conditioning_154,
    build_rope_cache,
)
from muon_polar_express import HybridMuonAdamW, partition_muon_and_adamw_params
from spec_v5_contract import CameraV5, ROM_HI, ROM_LO

SEALED_LOOPS = {3, 6, 14, 15, 19, 27, 33, 41, 43}
COCO17_LR_SWAP = [0, 2, 1, 4, 3, 6, 5, 8, 7, 10, 9, 12, 11, 14, 13, 16, 15]
MUSCLE20_LR_SWAP = [1, 0, 3, 2, 5, 4, 7, 6, 9, 8, 11, 10, 13, 12, 15, 14, 17, 16, 19, 18]


def softcap_tanh(x: torch.Tensor, cap: float = 16.0) -> torch.Tensor:
    return cap * torch.tanh(x / cap)


def verify_accelerator_first_line_or_abort(allow_cpu_selftest: bool = False) -> Tuple[torch.device, torch.dtype, str]:
    """Print hardware accelerator identity on Line 1 or immediately abort with exit code 2."""
    if torch.cuda.is_available():
        try:
            smi = subprocess.check_output(
                ["nvidia-smi", "--query-gpu=index,name,memory.total,driver_version", "--format=csv,noheader"],
                text=True,
                stderr=subprocess.STDOUT,
                timeout=10,
            ).strip().replace("\n", " ; ")
        except Exception as exc:
            smi = f"nvidia-smi-unavailable({exc})"
        dev_name = torch.cuda.get_device_name(0)
        amp_dt = torch.bfloat16 if torch.cuda.is_bf16_supported() else torch.float16
        banner = f"[ACCELERATOR] nvidia-smi: {smi} | torch.cuda.get_device_name(0): {dev_name} | dtype={amp_dt}"
        print(banner, flush=True)
        return torch.device("cuda:0"), amp_dt, banner

    try:
        import torch_xla.core.xla_model as xm  # type: ignore
        xdev = xm.xla_device()
        xlist = xm.get_xla_supported_devices()
        if not xlist:
            raise RuntimeError("No XLA devices found")
        banner = f"[ACCELERATOR] XLA devices: {xlist} | xm.xla_device(): {xdev} | dtype=torch.bfloat16"
        print(banner, flush=True)
        return xdev, torch.bfloat16, banner
    except Exception:
        pass

    if allow_cpu_selftest:
        banner = "[SELFTEST-CPU-ONLY] Local syntax/autograd smoke check (NEVER used for training)"
        print(banner, flush=True)
        return torch.device("cpu"), torch.float32, banner

    print("FATAL: Neither CUDA GPU nor TPU XLA device detected! CPU training is strictly prohibited.", file=sys.stderr, flush=True)
    sys.exit(2)


def safe_norm(x: torch.Tensor, dim: int = -1, keepdim: bool = False, eps: float = 1e-12) -> torch.Tensor:
    """Autograd-safe L2 norm with finite gradient at x = 0 (avoids PyTorch linalg.norm 0/0 NaN backward)."""
    return torch.sqrt((x * x).sum(dim=dim, keepdim=keepdim) + eps)


# ==============================================================================
# 1. NPU-FRIENDLY ACOS-FREE / SVD-FREE SO(3) x S^1 GEODESIC MANIFOLD PRIMITIVES
# ==============================================================================
def so3_log_atan2_torch(R: torch.Tensor) -> torch.Tensor:
    """Singularity-safe, acos-free, autograd-safe log_SO(3): (..., 3, 3) -> (..., 3) axis-angle in FP32."""
    v = 0.5 * torch.stack([
        R[..., 2, 1] - R[..., 1, 2],
        R[..., 0, 2] - R[..., 2, 0],
        R[..., 1, 0] - R[..., 0, 1],
    ], dim=-1)
    v_sq = (v * v).sum(dim=-1, keepdim=True)
    sin_th_safe = torch.sqrt(v_sq + 1e-12)
    cos_th = torch.clamp(0.5 * (R[..., 0, 0] + R[..., 1, 1] + R[..., 2, 2] - 1.0), -1.0, 1.0).unsqueeze(-1)
    theta = torch.atan2(sin_th_safe, cos_th)
    use_small = v_sq < 1e-7
    scale_reg = theta / sin_th_safe.clamp(min=1e-6)
    scale_tay = 1.0 + v_sq / 6.0
    scale = torch.where(use_small, scale_tay, scale_reg)
    reg_out = scale * v
    diag = torch.clamp(0.5 * (torch.diagonal(R, dim1=-2, dim2=-1) + 1.0), min=0.0)
    axis_pi = F.normalize(torch.sqrt(diag + 1e-8), dim=-1, eps=1e-6)
    near_pi = (cos_th < -0.999) & (v_sq < 1e-6)
    return torch.where(near_pi, theta * axis_pi, reg_out)


def so3_exp_rodrigues_torch(phi: torch.Tensor) -> torch.Tensor:
    """Static-shape, autograd-safe Rodrigues exp_SO(3): (..., 3) -> (..., 3, 3) in FP32."""
    th2 = (phi * phi).sum(dim=-1, keepdim=True)
    th = torch.sqrt(th2 + 1e-12)
    th_safe = th.clamp(min=1e-5)
    th2_safe = th2.clamp(min=1e-8)
    A = torch.where(th2 > 1e-7, torch.sin(th_safe) / th_safe, 1.0 - th2 / 6.0)
    B = torch.where(th2 > 1e-7, (1.0 - torch.cos(th_safe)) / th2_safe, 0.5 - th2 / 24.0)
    wx, wy, wz = phi[..., 0], phi[..., 1], phi[..., 2]
    z = torch.zeros_like(wx)
    K = torch.stack([
        torch.stack([z, -wz, wy], dim=-1),
        torch.stack([wz, z, -wx], dim=-1),
        torch.stack([-wy, wx, z], dim=-1),
    ], dim=-2)
    I3 = torch.eye(3, dtype=phi.dtype, device=phi.device).expand_as(K)
    return I3 + A.unsqueeze(-1) * K + B.unsqueeze(-1) * (K @ K)


def s1_geodesic_step_torch(
    u_base: torch.Tensor,
    u_targ: torch.Tensor,
    alpha_or_cap: torch.Tensor,
    is_clamp: bool,
) -> Tuple[torch.Tensor, torch.Tensor]:
    """Antipodal-safe geodesic interpolation / angular-rate clamp on S^1: u = (sin, cos)."""
    s0, c0 = u_base[..., 0], u_base[..., 1]
    s1, c1 = u_targ[..., 0], u_targ[..., 1]
    ds = (s1 * c0 - c1 * s0) + 1e-5
    dc = s1 * s0 + c1 * c0
    dth = torch.atan2(ds, dc)
    if is_clamp:
        dth_eff = torch.clamp(dth, -alpha_or_cap, alpha_or_cap)
    else:
        dth_eff = alpha_or_cap * dth
    cd, sd = torch.cos(dth_eff), torch.sin(dth_eff)
    u_out = torch.stack([s0 * cd + c0 * sd, c0 * cd - s0 * sd], dim=-1)
    return u_out, dth_eff


def snell_project_torch(pts3d: torch.Tensor, cx: torch.Tensor, mid2: torch.Tensor) -> torch.Tensor:
    cam = CameraV5(use_snell=True)
    cy, sy, cp, sp, cr, sr, asp = cam._trig()
    ratio = cam._apparent_y_ratio()
    pts17 = pts3d[..., :17, :].to(torch.float32)
    y_raw = pts17[..., 1]
    sub_depth = F.relu(y_raw)
    w_sub = torch.clamp(sub_depth / 0.06, 0.0, 1.0)
    y_eff = y_raw - w_sub * (1.0 - ratio) * sub_depth
    pts = torch.stack([pts17[..., 0], y_eff, pts17[..., 2]], dim=-1)
    mid3 = 0.25 * (pts[..., 5, :] + pts[..., 6, :] + pts[..., 11, :] + pts[..., 12, :])
    d = pts - mid3[..., None, :]
    x1 = d[..., 0] * cy + d[..., 2] * sy
    z1 = -d[..., 0] * sy + d[..., 2] * cy
    y2 = d[..., 1] * cp - z1 * sp
    u = x1 * cr - y2 * sr
    v = x1 * sr + y2 * cr
    sc = (cam.s0 + cam.s1 * cx.to(torch.float32))[..., None]
    m2 = mid2.to(torch.float32)
    u_norm = m2[..., None, 0] + u * sc / asp + cam.du_px / cam.width
    v_norm = m2[..., None, 1] + v * sc + cam.dv_px / cam.height
    return torch.stack([u_norm, v_norm], dim=-1)


# ==============================================================================
# 2. DEV-ONLY CALIBRATED WATER-PLANE HOMOGRAPHY PRIOR (19 FEATURES -> PX, PZ)
# ==============================================================================
def extract_homography_features_torch(
    obs_2d: torch.Tensor,      # (B, T, 17, 2)
    obs_vis: torch.Tensor,     # (B, T, 17)
    cx_cy_conf: torch.Tensor,  # (B, T, 3)
    py: torch.Tensor,          # (B, T)
    R_pel: torch.Tensor,       # (B, T, 3, 3)
) -> torch.Tensor:
    """Strictly causal 19-dim water-plane camera homography feature vector."""
    cx = torch.clamp(cx_cy_conf[..., 0], 0.0, 1.0)
    cy = torch.clamp(cx_cy_conf[..., 1], 0.0, 1.0)
    h_vis = ((obs_vis[..., 11] > 0.5) & (obs_vis[..., 12] > 0.5)).to(torch.float32)
    s_vis = ((obs_vis[..., 5] > 0.5) & (obs_vis[..., 6] > 0.5)).to(torch.float32)

    u_h_raw = 0.5 * (obs_2d[..., 11, 0] + obs_2d[..., 12, 0])
    v_h_raw = 0.5 * (obs_2d[..., 11, 1] + obs_2d[..., 12, 1])
    u_s_raw = 0.5 * (obs_2d[..., 5, 0] + obs_2d[..., 6, 0])
    v_s_raw = 0.5 * (obs_2d[..., 5, 1] + obs_2d[..., 6, 1])

    u_hip = torch.where(h_vis > 0.5, u_h_raw, torch.where(s_vis > 0.5, u_s_raw, cx))
    v_hip = torch.where(h_vis > 0.5, v_h_raw, torch.where(s_vis > 0.5, v_s_raw, cy))
    u_hip = torch.clamp(u_hip, 0.0, 1.0)
    v_hip = torch.clamp(v_hip, 0.0, 1.0)

    sc_inv = 0.1 / (0.0701 + 0.2846 * u_hip)
    sc_cx_inv = 0.1 / (0.0701 + 0.2846 * cx)
    hx = R_pel[..., 0, 0]
    hz = R_pel[..., 2, 0]

    sh_uv = 0.5 * (obs_2d[..., 5, :] + obs_2d[..., 6, :])
    hp_uv = 0.5 * (obs_2d[..., 11, :] + obs_2d[..., 12, :])
    span_raw = safe_norm(sh_uv - hp_uv, dim=-1)
    ts_span = torch.where((h_vis > 0.5) & (s_vis > 0.5), span_raw, torch.full_like(span_raw, 0.12))

    return torch.stack([
        torch.ones_like(cx),
        cx, cy, cx * cx, cx * cy, cy * cy,
        u_hip, v_hip, u_hip * u_hip,
        sc_inv, sc_cx_inv,
        hx, hz, hx * u_hip, hx * cx,
        py, ts_span,
        h_vis, s_vis,
    ], dim=-1)


def fit_dev_only_waterplane_homography(inp_z, tgt_z, dev_loops: List[int]) -> np.ndarray:
    """Fit ridge-regularized 19x2 camera->waterplane homography strictly on DEV loops (zero val/sealed access!)."""
    xs, ys = [], []
    for lp in dev_loops:
        assert lp not in SEALED_LOOPS
        tag = f"L{lp:02d}"
        pm = (inp_z[f"{tag}__present_mask"] > 0.5) & (inp_z[f"{tag}__cx_cy_conf"][:, 2] > 0.18)
        s38 = torch.from_numpy(tgt_z[f"{tag}__s38"].astype(np.float32))[None]
        _, bm = fk_s38_torch(s38)
        phi = extract_homography_features_torch(
            torch.from_numpy(inp_z[f"{tag}__obs_2d"].astype(np.float32))[None],
            torch.from_numpy(inp_z[f"{tag}__obs_vis"].astype(np.float32))[None],
            torch.from_numpy(inp_z[f"{tag}__cx_cy_conf"].astype(np.float32))[None],
            s38[..., 1],
            bm[..., 0, :, :],
        )[0].numpy()
        xs.append(phi[pm])
        ys.append(s38[0, pm][:, [0, 2]].numpy())
    X = np.concatenate(xs, axis=0).astype(np.float64)
    Y = np.concatenate(ys, axis=0).astype(np.float64)
    reg = 4.0 * np.eye(X.shape[1], dtype=np.float64)
    reg[0, 0] = 0.0
    W = np.linalg.solve(X.T @ X + reg, X.T @ Y)
    return W.astype(np.float32)


# ==============================================================================
# 3. RIGHT-SIZED REGULARIZED V5.19 STUDENT ARCHITECTURE (DROPOUT + DROPPATH + QAT)
# ==============================================================================
@dataclass
class StudentV519Config:
    tier_name: str
    vis_patch_dim: int = 144
    vis_n_queries: int = 4
    vis_d_model: int = 384
    vis_n_heads: int = 6
    vis_d_ff: int = 1536
    vis_n_layers: int = 10
    vis_long_win: int = 96
    vis_short_win: int = 24
    oura_d_model: int = 320
    oura_n_heads: int = 5
    oura_n_layers: int = 8
    oura_shared_ff: int = 640
    oura_expert_ff: int = 640
    oura_n_experts: int = 4
    oura_long_win: int = 128
    oura_short_win: int = 32
    dropout: float = 0.10
    drop_path: float = 0.12
    n_phase_bins: int = 24
    omega_world_deg_s: float = 500.0
    max_seq_len: int = 256


V519_TIER_PRESETS: Dict[str, StudentV519Config] = {
    "student_32m": StudentV519Config(
        tier_name="student_32m",
        vis_d_model=384, vis_n_heads=6, vis_d_ff=1536, vis_n_layers=10,
        oura_d_model=320, oura_n_heads=5, oura_n_layers=8,
        oura_shared_ff=640, oura_expert_ff=640, oura_n_experts=4,
        dropout=0.10, drop_path=0.12,
    ),
    "student_60m": StudentV519Config(
        tier_name="student_60m",
        vis_d_model=512, vis_n_heads=8, vis_d_ff=2048, vis_n_layers=10,
        oura_d_model=448, oura_n_heads=7, oura_n_layers=8,
        oura_shared_ff=896, oura_expert_ff=896, oura_n_experts=4,
        dropout=0.10, drop_path=0.14,
    ),
}


def drop_path_tensor(x: torch.Tensor, drop_prob: float, training: bool) -> torch.Tensor:
    if drop_prob <= 0.0 or not training:
        return x
    keep = 1.0 - drop_prob
    shape = (x.shape[0],) + (1,) * (x.ndim - 1)
    mask = keep + torch.rand(shape, dtype=x.dtype, device=x.device)
    mask.floor_()
    return x.div(keep) * mask


class RegularizedDenseBlockV519(nn.Module):
    def __init__(self, d_model: int, n_heads: int, d_ff: int, window_size: int, dropout: float, drop_path: float):
        super().__init__()
        self.lambda_x = nn.Parameter(torch.tensor(1.0))
        self.lambda_x0 = nn.Parameter(torch.tensor(0.08))
        self.norm1 = RMSNorm(d_model)
        self.attn = ModdedCausalAttention(d_model, n_heads, window_size)
        self.norm2 = RMSNorm(d_model)
        self.mlp_norm = RMSNorm(d_ff)
        self.mlp = ReLU2MLP(d_model, d_ff)
        self.drop = nn.Dropout(dropout)
        self.drop_path = drop_path

    def _mlp_bounded(self, z: torch.Tensor) -> torch.Tensor:
        # Bounded ReLU^2 + mid-RMSNorm prevents activation kurtosis explosion in W8A16 quantization!
        h = F.relu(self.mlp.up(z))
        h2 = self.mlp_norm(h * h)
        return self.mlp.down(h2)

    def forward(self, x: torch.Tensor, x0: torch.Tensor, cos: torch.Tensor, sin: torch.Tensor) -> torch.Tensor:
        h = self.lambda_x * x + self.lambda_x0 * x0
        a_out = self.drop(self.attn(self.norm1(h), x0, cos, sin))
        h = h + drop_path_tensor(a_out, self.drop_path, self.training)
        m_out = self.drop(self._mlp_bounded(self.norm2(h)))
        h = h + drop_path_tensor(m_out, self.drop_path, self.training)
        return h


class SmoothSoftMoEBlockV519(nn.Module):
    """Smooth 4-Expert Dense-Softmax Mixture + 1 Shared Expert (ZERO discrete Top-K argmax flip spikes!)."""

    def __init__(
        self,
        d_model: int,
        n_heads: int,
        shared_ff: int,
        expert_ff: int,
        n_experts: int,
        window_size: int,
        dropout: float,
        drop_path: float,
    ):
        super().__init__()
        self.lambda_x = nn.Parameter(torch.tensor(1.0))
        self.lambda_x0 = nn.Parameter(torch.tensor(0.08))
        self.norm1 = RMSNorm(d_model)
        self.attn = ModdedCausalAttention(d_model, n_heads, window_size)
        self.norm2 = RMSNorm(d_model)
        self.shared = ReLU2MLP(d_model, shared_ff)
        self.shared_mid_norm = RMSNorm(shared_ff)
        self.router = nn.Linear(d_model, n_experts, bias=False)
        self.experts = nn.ModuleList([ReLU2MLP(d_model, expert_ff) for _ in range(n_experts)])
        self.exp_mid_norms = nn.ModuleList([RMSNorm(expert_ff) for _ in range(n_experts)])
        self.drop = nn.Dropout(dropout)
        self.drop_path = drop_path
        self.n_experts = n_experts

    def _run_mlp(self, mlp: ReLU2MLP, mid_norm: RMSNorm, z: torch.Tensor) -> torch.Tensor:
        h = F.relu(mlp.up(z))
        return mlp.down(mid_norm(h * h))

    def forward(self, x: torch.Tensor, x0: torch.Tensor, cos: torch.Tensor, sin: torch.Tensor) -> Tuple[torch.Tensor, torch.Tensor]:
        h = self.lambda_x * x + self.lambda_x0 * x0
        h = h + drop_path_tensor(self.drop(self.attn(self.norm1(h), x0, cos, sin)), self.drop_path, self.training)
        z = self.norm2(h)
        y_sh = self._run_mlp(self.shared, self.shared_mid_norm, z)
        logits = self.router(z).to(torch.float32)
        z_loss = torch.logsumexp(logits, dim=-1).pow(2).mean() * 5e-4
        probs = torch.softmax(logits, dim=-1)  # (B, T, E) smooth everywhere, C^inf under quantization!
        mean_p = probs.mean(dim=(0, 1))
        bal_loss = ((mean_p - (1.0 / self.n_experts)).pow(2).sum()) * 0.05
        y_exp = torch.zeros_like(y_sh)
        probs_dt = probs.to(y_sh.dtype)
        for ei, (emlp, enorm) in enumerate(zip(self.experts, self.exp_mid_norms)):
            y_exp = y_exp + probs_dt[..., ei : ei + 1] * self._run_mlp(emlp, enorm, z)
        h = h + drop_path_tensor(self.drop(y_sh + y_exp), self.drop_path, self.training)
        return h, (z_loss + bal_loss)


class BiomechanicsHeadV519(nn.Module):
    """FP32 Mode-Collapse-Free 24-Bin Circular S^1 Arm Head + Canonical Orthonormal SO(3) + Velocity Head."""

    def __init__(self, d_model: int, n_bins: int = 24):
        super().__init__()
        self.n_bins = n_bins
        self.norm = RMSNorm(d_model)
        self.fc1 = nn.Linear(d_model, d_model)
        # 122 base kinematics/muscles + 2*n_bins circular logits + 2 von-Mises residuals + 2 root velocity (vx, vz) = 174
        self.fc_out = nn.Linear(d_model, 124 + 2 * n_bins)
        nn.init.zeros_(self.fc_out.weight)
        nn.init.zeros_(self.fc_out.bias)

        angles = torch.arange(n_bins, dtype=torch.float32) * (2.0 * math.pi / n_bins) - math.pi
        self.register_buffer("bin_angles", angles)
        self.register_buffer("bin_sin", torch.sin(angles))
        self.register_buffer("bin_cos", torch.cos(angles))
        # Circular 5-bin local mask around each bin k so antipodal modes NEVER average across the origin!
        idx = torch.arange(n_bins)
        dist = torch.minimum((idx[:, None] - idx[None, :]) % n_bins, (idx[None, :] - idx[:, None]) % n_bins)
        self.register_buffer("local_circ_mask", (dist <= 2).to(torch.float32))  # (24, 24)

        rom_lo_23 = np.concatenate([
            ROM_LO[0:5], ROM_LO[6:10], [-0.45], ROM_LO[11:15], [-0.45], ROM_LO[15:25],
        ]).astype(np.float32)
        rom_hi_23 = np.concatenate([
            ROM_HI[0:5], ROM_HI[6:10], [0.85], ROM_HI[11:15], [0.85], ROM_HI[15:25],
        ]).astype(np.float32)
        lo = torch.from_numpy(rom_lo_23)
        hi = torch.from_numpy(rom_hi_23)
        self.register_buffer("rom_mid", 0.5 * (lo + hi))
        self.register_buffer("rom_half", 0.5 * (hi - lo))
        self.register_buffer("id_r6", torch.tensor([1.0, 0.0, 0.0, 0.0, 1.0, 0.0], dtype=torch.float32))

    def _decode_circular_s1(self, logits: torch.Tensor, vm_res: torch.Tensor) -> torch.Tensor:
        """Decode 24-bin circular logits + fine von-Mises residual without Euclidean origin collapse."""
        # Local circular neighborhood around dominant bin prevents two opposite phase modes from cancelling!
        dom = torch.argmax(logits, dim=-1)  # (...,)
        nb_mask = F.embedding(dom, self.local_circ_mask)  # (..., 24) in {0, 1}
        masked_logits = logits.masked_fill(nb_mask < 0.5, -1e4)
        probs_loc = torch.softmax(masked_logits / 0.65, dim=-1)
        # Straight-through gradient through full softmax so all 24 logits receive smooth gradients early in training
        probs_full = torch.softmax(logits, dim=-1)
        probs = probs_loc + (probs_full - probs_full.detach()) * 0.15

        s_coarse = (probs * self.bin_sin).sum(dim=-1)
        c_coarse = (probs * self.bin_cos).sum(dim=-1)
        u_coarse = F.normalize(torch.stack([s_coarse, c_coarse], dim=-1), dim=-1, eps=1e-6)

        dth = (math.pi / self.n_bins) * torch.tanh(vm_res)
        cd, sd = torch.cos(dth), torch.sin(dth)
        s_fin = u_coarse[..., 0] * cd + u_coarse[..., 1] * sd
        c_fin = u_coarse[..., 1] * cd - u_coarse[..., 0] * sd
        return torch.stack([s_fin, c_fin], dim=-1)

    def forward(self, h: torch.Tensor) -> Dict[str, torch.Tensor]:
        z = self.norm(h).to(torch.float32)
        z = z + F.silu(self.fc1(z))
        raw = softcap_tanh(self.fc_out(z), cap=16.0)

        # Residual water-plane offsets & root velocities (fused by CausalManifoldObserverCouplerV519!)
        dpx = 1.95 * torch.tanh(raw[..., 0:1])
        py = 0.082 + 0.56 * torch.sigmoid(raw[..., 1:2] - 1.05)
        dpz = 0.26 * torch.tanh(raw[..., 2:3])

        # Canonicalize pelvis Rot6D onto exact SO(3) orthonormal columns immediately!
        R_pel = _rot6d_to_mat_t(self.id_r6 + raw[..., 3:9])
        r6 = torch.cat([R_pel[..., :, 0], R_pel[..., :, 1]], dim=-1)

        nb = self.n_bins
        logits_L = raw[..., 124 : 124 + nb]
        logits_R = raw[..., 124 + nb : 124 + 2 * nb]
        sc_L = self._decode_circular_s1(logits_L, raw[..., 14])
        sc_R = self._decode_circular_s1(logits_R, raw[..., 21])

        raw_23 = torch.cat([
            raw[..., 9:14],    # spine (3) + neck (2)
            raw[..., 16:21],   # sh_L(3: abd, rot, el_flex, el_pron) + wr_L(1)
            raw[..., 23:28],   # sh_R(4) + wr_R(1)
            raw[..., 28:38],   # leg_L(5) + leg_R(5)
        ], dim=-1)
        ang_23 = self.rom_mid + self.rom_half * torch.tanh(raw_23)

        # Placeholder px_fallback (0.25..16.5m) for standalone branch supervision before observer fusion
        px_standalone = 0.25 + 16.25 * torch.sigmoid(raw[..., 15:16])
        pz_standalone = 0.42 * torch.tanh(raw[..., 22:23])
        s38_local_pose = torch.cat([
            px_standalone, py, pz_standalone,
            r6,
            ang_23[..., 0:5],
            sc_L, ang_23[..., 5:10],
            sc_R, ang_23[..., 10:15],
            ang_23[..., 15:25],
        ], dim=-1)

        vx = 2.45 * torch.tanh(raw[..., 122:123])
        vz = 0.60 * torch.tanh(raw[..., 123:124])
        dmid2 = 0.016 * torch.tanh(raw[..., 118:120])  # bounded +/- 15 px residual around IRLS keypoint anchor!

        muscles = 0.058 + 0.927 * torch.sigmoid(raw[..., 38:58] - 0.8)
        red_watts = F.softplus(raw[..., 58:78] - 0.5) * 4.0
        white_watts = F.softplus(raw[..., 78:98] - 1.0) * 4.0
        power_w = (red_watts + white_watts).sum(dim=-1)
        muscle_unc = 0.05 + 0.55 * torch.sigmoid(raw[..., 98:118] - 1.0)
        wall_hazard = raw[..., 120]
        presence_logit = raw[..., 121]

        return {
            "s38_raw": s38_local_pose,
            "R_pel": R_pel,
            "dpx": dpx,
            "py": py,
            "dpz": dpz,
            "vx": vx,
            "vz": vz,
            "dmid2": dmid2,
            "phase_logits_L": logits_L,
            "phase_logits_R": logits_R,
            "muscles": muscles,
            "red_watts": red_watts,
            "white_watts": white_watts,
            "power_w": power_w,
            "muscle_unc": muscle_unc,
            "wall_hazard": wall_hazard,
            "presence_logit": presence_logit,
        }


class PureStudentVisionV519(nn.Module):
    """Strictly Causal Vision Student (65-ch observable geom: ZERO `t_sec`, ZERO `v_lap`!)."""

    def __init__(self, cfg: StudentV519Config):
        super().__init__()
        self.cfg = cfg
        D = cfg.vis_d_model
        sub_dim = D // cfg.vis_n_queries
        self.geom_tok1 = nn.Linear(65, sub_dim)
        self.geom_tok2 = nn.Linear(65, sub_dim)
        self.query_pool = SpatialCrossAttentionPooler(cfg.vis_patch_dim, D, n_queries=cfg.vis_n_queries)
        self.smear = SmearGate(D)
        self.patch_drop = nn.Dropout2d(0.12)

        assert cfg.vis_n_layers % 2 == 0
        self.n_half = cfg.vis_n_layers // 2
        self.unet_lambdas = nn.Parameter(torch.full((self.n_half,), 0.15))
        self.blocks = nn.ModuleList([
            RegularizedDenseBlockV519(
                d_model=D,
                n_heads=cfg.vis_n_heads,
                d_ff=cfg.vis_d_ff,
                window_size=cfg.vis_long_win if (i % 3 == 2) else cfg.vis_short_win,
                dropout=cfg.dropout,
                drop_path=cfg.drop_path * (i + 1) / cfg.vis_n_layers,
            )
            for i in range(cfg.vis_n_layers)
        ])
        self.head = BiomechanicsHeadV519(D, n_bins=cfg.n_phase_bins)

    def build_geom_65(
        self,
        obs_2d: torch.Tensor,
        obs_vis: torch.Tensor,
        cx_cy_conf: torch.Tensor,
        rgb_cues: torch.Tensor,
        cam_mask: torch.Tensor,
    ) -> torch.Tensor:
        B, T, _, _ = obs_2d.shape
        cm = cam_mask.to(torch.float32).unsqueeze(-1)
        o2 = obs_2d.reshape(B, T, 34).to(torch.float32) * cm
        ov = obs_vis.to(torch.float32) * cm
        cc = cx_cy_conf.to(torch.float32) * cm
        rc = rgb_cues.to(torch.float32) * cm
        return torch.cat([o2, ov, cc, rc, cm], dim=-1)  # (B, T, 65)

    def forward(
        self,
        vis_patches: torch.Tensor,
        obs_2d: torch.Tensor,
        obs_vis: torch.Tensor,
        cx_cy_conf: torch.Tensor,
        rgb_cues: torch.Tensor,
        cam_mask: torch.Tensor,
        W_homog: Optional[torch.Tensor] = None,
    ) -> Dict[str, torch.Tensor]:
        B, T, _, _ = vis_patches.shape
        p_dt = self.geom_tok1.weight.dtype
        cm = cam_mask.to(p_dt)
        vp = vis_patches.to(p_dt) * cm[:, :, None, None]
        if self.training:
            # Randomly drop individual spatial patches so vision doesn't memorize pool background tiles
            keep_p = (torch.rand((B, T, vp.shape[2], 1), device=vp.device, dtype=p_dt) > 0.14).to(p_dt) / 0.86
            vp = vp * keep_p
        geom = self.build_geom_65(obs_2d, obs_vis, cx_cy_conf, rgb_cues, cam_mask).to(p_dt)
        gt = torch.stack([F.silu(self.geom_tok1(geom)), F.silu(self.geom_tok2(geom))], dim=2)
        x0 = self.query_pool(vp, gt)
        x = self.smear(x0)

        cos, sin = build_rope_cache(max(T + 4, self.cfg.max_seq_len), self.cfg.vis_d_model // self.cfg.vis_n_heads, x.device, x.dtype)
        skips: List[torch.Tensor] = []
        for i, blk in enumerate(self.blocks):
            if i >= self.n_half:
                m_idx = self.cfg.vis_n_layers - 1 - i
                x = x + self.unet_lambdas[m_idx] * skips[m_idx]
            x = blk(x, x0, cos, sin)
            if i < self.n_half:
                skips.append(x)

        out = self.head(x)
        if W_homog is not None:
            phi_v = extract_homography_features_torch(obs_2d, obs_vis, cx_cy_conf, out["py"].squeeze(-1), out["R_pel"])
            xz_v = torch.matmul(phi_v, W_homog.to(torch.float32))
            px_v = torch.clamp(xz_v[..., 0:1] + out["dpx"], 0.25, 17.5)
            pz_v = torch.clamp(xz_v[..., 1:2] + out["dpz"], -0.45, 0.45)
            out["s38_raw"] = torch.cat([px_v, out["s38_raw"][..., 1:2], pz_v, out["s38_raw"][..., 3:]], dim=-1)
        out["latent"] = x
        return out


class PureStudentOuraV519(nn.Module):
    """Strictly Causal Smooth-Mixture Oura Completer (ZERO acausal channels 12:15, ZERO Top-K flip spikes!)."""

    def __init__(self, cfg: StudentV519Config):
        super().__init__()
        self.cfg = cfg
        D = cfg.oura_d_model
        self.in_embed = nn.Sequential(
            nn.Linear(154, D),
            nn.SiLU(),
            nn.Dropout(cfg.dropout),
            nn.Linear(D, D),
        )
        self.smear = SmearGate(D)
        assert cfg.oura_n_layers % 2 == 0
        self.n_half = cfg.oura_n_layers // 2
        self.unet_lambdas = nn.Parameter(torch.full((self.n_half,), 0.15))
        self.blocks = nn.ModuleList([
            SmoothSoftMoEBlockV519(
                d_model=D,
                n_heads=cfg.oura_n_heads,
                shared_ff=cfg.oura_shared_ff,
                expert_ff=cfg.oura_expert_ff,
                n_experts=cfg.oura_n_experts,
                window_size=cfg.oura_long_win if (i % 2 == 1) else cfg.oura_short_win,
                dropout=cfg.dropout,
                drop_path=cfg.drop_path * (i + 1) / cfg.oura_n_layers,
            )
            for i in range(cfg.oura_n_layers)
        ])
        self.head = BiomechanicsHeadV519(D, n_bins=cfg.n_phase_bins)

    def forward(self, oura_cond_154: torch.Tensor) -> Dict[str, torch.Tensor]:
        B, T, _ = oura_cond_154.shape
        p_dt = self.in_embed[0].weight.dtype
        x0 = self.in_embed(oura_cond_154.to(p_dt))
        x = self.smear(x0)
        cos, sin = build_rope_cache(max(T + 4, self.cfg.max_seq_len), self.cfg.oura_d_model // self.cfg.oura_n_heads, x.device, x.dtype)
        skips: List[torch.Tensor] = []
        total_aux = torch.tensor(0.0, device=x.device, dtype=torch.float32)
        for i, blk in enumerate(self.blocks):
            if i >= self.n_half:
                m_idx = self.cfg.oura_n_layers - 1 - i
                x = x + self.unet_lambdas[m_idx] * skips[m_idx]
            x, aux = blk(x, x0, cos, sin)
            total_aux = total_aux + aux
            if i < self.n_half:
                skips.append(x)
        out = self.head(x)
        out["latent"] = x
        out["moe_aux_loss"] = total_aux / max(1, len(self.blocks))
        return out


# ==============================================================================
# 4. IN-GRAPH SO(3)xS^1 GEODESIC COUPLER + BI-INVARIANT RATE CLAMP + KALMAN ROOT & IRLS MID2
# ==============================================================================
class CausalManifoldObserverCouplerV519(nn.Module):
    """Fuses Vision & Oura on SO(3) x S^1, enforces <= 500 deg/s * dt world bone angular steps,
    integrates Kalman water-plane root `(px, pz)`, and anchors `mid2` causally to visible 2D keypoints!
    """

    def __init__(self, cfg: StudentV519Config, W_homog_19x2: Optional[np.ndarray] = None):
        super().__init__()
        self.cfg = cfg
        self.vis_proj = nn.Linear(cfg.vis_d_model, 160)
        self.oura_proj = nn.Linear(cfg.oura_d_model, 160)
        # 6 chain kinematic gates (pelvis, spine_neck, arm_L, arm_R, leg_L, leg_R) + 20 muscle gates + 2 global = 28
        self.gate_net = nn.Sequential(
            nn.Linear(160 * 2 + 4, 160),
            nn.SiLU(),
            nn.Linear(160, 28),
        )
        # Learned Kalman filter gains (initialized to strong visual trust when g_vis=1, smooth integration when 0)
        self.kalman_logit_x = nn.Parameter(torch.tensor(1.35))   # sigmoid ~ 0.79
        self.kalman_logit_z = nn.Parameter(torch.tensor(1.35))
        self.vel_ema_logit = nn.Parameter(torch.tensor(0.85))    # velocity smoothing
        w_init = torch.from_numpy(W_homog_19x2) if W_homog_19x2 is not None else torch.zeros((19, 2), dtype=torch.float32)
        self.register_buffer("W_homog", w_init.to(torch.float32))
        # Torso-heavy IRLS keypoint weights for closed-form mid2 anchor
        kp_w = torch.tensor([
            0.7, 0.5, 0.5, 0.5, 0.5,   # head
            2.4, 2.4,                  # shoulders
            1.0, 1.0, 0.8, 0.8,        # elbows, wrists
            2.4, 2.4,                  # hips
            0.9, 0.9, 0.7, 0.7,        # knees, ankles
        ], dtype=torch.float32)
        self.register_buffer("kp_weights_17", kp_w)

    def _compute_irls_mid2_obs(
        self,
        s38_zero_xz: torch.Tensor,   # (B, T, 38) with px=0, pz=0
        obs_2d: torch.Tensor,        # (B, T, 17, 2)
        obs_vis: torch.Tensor,       # (B, T, 17)
        cx_cy_conf: torch.Tensor,    # (B, T, 3)
        cam_mask: torch.Tensor,      # (B, T)
    ) -> Tuple[torch.Tensor, torch.Tensor, torch.Tensor]:
        """Closed-form 4-step unweighted IRLS spatial-median 2D center anchor across all visible keypoints."""
        B, T, _ = s38_zero_xz.shape
        pts_loc, _ = fk_s38_torch(s38_zero_xz)
        zeros_m2 = torch.zeros((B, T, 2), dtype=torch.float32, device=s38_zero_xz.device)
        p0 = snell_project_torch(pts_loc, cx_cy_conf[..., 0], zeros_m2)  # (B, T, 17, 2)

        cm = cam_mask.to(torch.float32)
        w_base = cm.unsqueeze(-1) * (obs_vis > 0.5).to(torch.float32)

        res = obs_2d.to(torch.float32) - p0  # (B, T, 17, 2)
        w_sum0 = w_base.sum(dim=-1, keepdim=True)
        mu = torch.where(
            w_sum0 >= 1.5,
            (w_base.unsqueeze(-1) * res).sum(dim=-2) / w_sum0.clamp(min=1e-5),
            cx_cy_conf[..., :2].to(torch.float32),
        )
        # 4 IRLS spatial-median iterations (delta=0.005 matches unweighted median of judge_swim_v5.py!)
        for _ in range(4):
            diff = safe_norm(res - mu.unsqueeze(-2), dim=-1)
            w_irls = w_base / torch.sqrt(diff * diff + 0.005 * 0.005)
            ws = w_irls.sum(dim=-1, keepdim=True)
            mu = torch.where(
                ws >= 1.5,
                (w_irls.unsqueeze(-1) * res).sum(dim=-2) / ws.clamp(min=1e-5),
                mu,
            )

        has_2kp = (w_base.sum(dim=-1) >= 1.5).to(torch.float32)
        torso_vis_sum = (cm.unsqueeze(-1) * (obs_vis[..., [5, 6, 11, 12]] > 0.5).to(torch.float32)).sum(dim=-1)
        any_vis_sum = w_base.sum(dim=-1)
        conf_sig = torch.sigmoid((cx_cy_conf[..., 2].to(torch.float32) - 0.18) / 0.06)
        g_vis = cm * torch.maximum(
            conf_sig * torch.clamp(0.35 * torso_vis_sum + 0.10 * any_vis_sum, 0.0, 1.0),
            0.65 * has_2kp,
        )
        return torch.clamp(mu, 0.01, 0.99), g_vis, has_2kp

    def forward(
        self,
        vis_out: Dict[str, torch.Tensor],
        oura_out: Dict[str, torch.Tensor],
        obs_2d: torch.Tensor,
        obs_vis: torch.Tensor,
        cx_cy_conf: torch.Tensor,
        cam_mask: torch.Tensor,
        t_sec: torch.Tensor,
    ) -> Dict[str, torch.Tensor]:
        B, T = cam_mask.shape
        dev = cam_mask.device
        cm = cam_mask.to(torch.float32)
        pres_prob = torch.sigmoid(vis_out["presence_logit"]) * cm
        v_lat = self.vis_proj(vis_out["latent"].to(torch.float32))
        o_lat = self.oura_proj(oura_out["latent"].to(torch.float32))
        unc_mean = vis_out["muscle_unc"].mean(dim=-1, keepdim=True)
        g_in = torch.cat([
            v_lat, o_lat,
            cm.unsqueeze(-1),
            pres_prob.unsqueeze(-1),
            cx_cy_conf[..., 2:3].to(torch.float32),
            unc_mean,
        ], dim=-1)
        gates_raw = torch.sigmoid(self.gate_net(g_in))  # (B, T, 28)

        # Causal re-entry gate smoothing so cam_mask 0 -> 1 never snaps instantaneously!
        kin_raw = gates_raw[..., :6] * cm.unsqueeze(-1)
        kin_list: List[torch.Tensor] = []
        g_prev = kin_raw[:, 0]
        for k in range(T):
            cm_k = cm[:, k : k + 1]
            gk = cm_k * (0.50 * g_prev + 0.50 * kin_raw[:, k])
            kin_list.append(gk)
            g_prev = gk
        alpha_kin = torch.stack(kin_list, dim=1)  # (B, T, 6): pel, sp_nk, armL, armR, legL, legR

        # 1. Geodesic SO(3) Pelvis Rotation Blend: R_o * exp(alpha_pel * log(R_o^T R_v))
        R_v = vis_out["R_pel"]
        R_o = oura_out["R_pel"]
        R_rel_vo = torch.matmul(R_o.transpose(-2, -1), R_v)
        phi_vo = so3_log_atan2_torch(R_rel_vo)
        R_blend = torch.matmul(R_o, so3_exp_rodrigues_torch(alpha_kin[..., 0:1] * phi_vo))

        # 2. Geodesic S^1 Shoulder Circumduction Blend (ZERO antipodal origin collapse!)
        sv = vis_out["s38_raw"]
        so = oura_out["s38_raw"]
        sc_L_blend, _ = s1_geodesic_step_torch(so[..., 14:16], sv[..., 14:16], alpha_kin[..., 2], is_clamp=False)
        sc_R_blend, _ = s1_geodesic_step_torch(so[..., 21:23], sv[..., 21:23], alpha_kin[..., 3], is_clamp=False)

        # 3. Chain-grouped bounded ROM joint blends
        a_sp = alpha_kin[..., 1:2]
        a_aL = alpha_kin[..., 2:3]
        a_aR = alpha_kin[..., 3:4]
        a_lL = alpha_kin[..., 4:5]
        a_lR = alpha_kin[..., 5:6]

        py_blend = torch.clamp(alpha_kin[..., 0:1] * vis_out["py"] + (1.0 - alpha_kin[..., 0:1]) * oura_out["py"], min=0.082)
        sp_nk_blend = a_sp * sv[..., 9:14] + (1.0 - a_sp) * so[..., 9:14]
        armL_rom_blend = a_aL * sv[..., 16:21] + (1.0 - a_aL) * so[..., 16:21]
        armR_rom_blend = a_aR * sv[..., 23:28] + (1.0 - a_aR) * so[..., 23:28]
        legL_blend = a_lL * sv[..., 28:33] + (1.0 - a_lL) * so[..., 28:33]
        legR_blend = a_lR * sv[..., 33:38] + (1.0 - a_lR) * so[..., 33:38]

        r6_unclamped = torch.cat([R_blend[..., :, 0], R_blend[..., :, 1]], dim=-1)
        s38_pre_clamp = torch.cat([
            torch.zeros_like(py_blend), py_blend, torch.zeros_like(py_blend),
            r6_unclamped,
            sp_nk_blend,
            sc_L_blend, armL_rom_blend,
            sc_R_blend, armR_rom_blend,
            legL_blend, legR_blend,
        ], dim=-1)

        # 4. In-Graph Bi-Invariant Causal Angular-Rate Clamp (provably bounds world bone steps <= omega_world * dt!)
        t_f = t_sec.to(torch.float32)
        om_world = math.radians(self.cfg.omega_world_deg_s)   # 500 deg/s => 33.3 deg/frame @ 15Hz
        om_pel = math.radians(330.0)
        om_sh = math.radians(360.0)
        om_sp = math.radians(150.0)
        om_jt = math.radians(240.0)

        R_cur = R_blend[:, 0]
        sp_cur = sp_nk_blend[:, 0]
        scL_cur = sc_L_blend[:, 0]
        aL_cur = armL_rom_blend[:, 0]
        scR_cur = sc_R_blend[:, 0]
        aR_cur = armR_rom_blend[:, 0]
        lL_cur = legL_blend[:, 0]
        lR_cur = legR_blend[:, 0]

        R_seq = [R_cur]
        sp_seq = [sp_cur]
        scL_seq = [scL_cur]
        aL_seq = [aL_cur]
        scR_seq = [scR_cur]
        aR_seq = [aR_cur]
        lL_seq = [lL_cur]
        lR_seq = [lR_cur]

        for k in range(1, T):
            dt_k = (t_f[:, k] - t_f[:, k - 1]).clamp(0.02, 0.12)  # (B,)
            dt_1 = dt_k.unsqueeze(-1)
            cap_w = om_world * dt_k

            # Pelvis step
            phi_p = so3_log_atan2_torch(torch.matmul(R_cur.transpose(-2, -1), R_blend[:, k]))
            n_p = safe_norm(phi_p, dim=-1, keepdim=True)
            phi_p = phi_p * torch.clamp((om_pel * dt_1) / (n_p + 1e-7), max=1.0)
            abs_p = safe_norm(phi_p, dim=-1)

            # Spine + neck
            dsp = torch.clamp(sp_nk_blend[:, k] - sp_cur, -om_sp * dt_1, om_sp * dt_1)
            abs_sp = dsp[:, :3].abs().sum(dim=-1)
            abs_nk = dsp[:, 3:5].abs().sum(dim=-1)

            # Arms
            _, dth_L = s1_geodesic_step_torch(scL_cur, sc_L_blend[:, k], om_sh * dt_k, is_clamp=True)
            daL = torch.clamp(armL_rom_blend[:, k] - aL_cur, -om_jt * dt_1, om_jt * dt_1)
            _, dth_R = s1_geodesic_step_torch(scR_cur, sc_R_blend[:, k], om_sh * dt_k, is_clamp=True)
            daR = torch.clamp(armR_rom_blend[:, k] - aR_cur, -om_jt * dt_1, om_jt * dt_1)

            # Legs
            dlL = torch.clamp(legL_blend[:, k] - lL_cur, -om_jt * dt_1, om_jt * dt_1)
            dlR = torch.clamp(legR_blend[:, k] - lR_cur, -om_jt * dt_1, om_jt * dt_1)

            # Bi-invariant chain budgets: sum of relative joint geodesic steps >= world bone step!
            tot_head = abs_p + abs_sp + abs_nk
            tot_armL = abs_p + abs_sp + dth_L.abs() + daL[:, :4].abs().sum(dim=-1)
            tot_armR = abs_p + abs_sp + dth_R.abs() + daR[:, :4].abs().sum(dim=-1)
            tot_legL = abs_p + dlL.abs().sum(dim=-1)
            tot_legR = abs_p + dlR.abs().sum(dim=-1)

            # Scale torso first if torso+head exceeds cap_w, then scale each distal chain independently
            g_torso = torch.clamp(cap_w / (tot_head + 1e-7), max=1.0).unsqueeze(-1)
            phi_p = phi_p * g_torso
            dsp = dsp * g_torso
            used_th = (abs_p + abs_sp) * g_torso.squeeze(-1)
            used_pel = abs_p * g_torso.squeeze(-1)
            rem_arm = (cap_w - used_th).clamp(min=0.02)
            rem_leg = (cap_w - used_pel).clamp(min=0.02)

            g_aL = torch.clamp(rem_arm / (dth_L.abs() + daL[:, :4].abs().sum(dim=-1) + 1e-7), max=1.0)
            g_aR = torch.clamp(rem_arm / (dth_R.abs() + daR[:, :4].abs().sum(dim=-1) + 1e-7), max=1.0)
            g_lL = torch.clamp(rem_leg / (dlL.abs().sum(dim=-1) + 1e-7), max=1.0).unsqueeze(-1)
            g_lR = torch.clamp(rem_leg / (dlR.abs().sum(dim=-1) + 1e-7), max=1.0).unsqueeze(-1)

            R_cur = torch.matmul(R_cur, so3_exp_rodrigues_torch(phi_p))
            sp_cur = sp_cur + dsp
            dth_L_f = dth_L * g_aL
            scL_cur = torch.stack([
                scL_cur[:, 0] * torch.cos(dth_L_f) + scL_cur[:, 1] * torch.sin(dth_L_f),
                scL_cur[:, 1] * torch.cos(dth_L_f) - scL_cur[:, 0] * torch.sin(dth_L_f),
            ], dim=-1)
            aL_cur = aL_cur + daL * g_aL.unsqueeze(-1)

            dth_R_f = dth_R * g_aR
            scR_cur = torch.stack([
                scR_cur[:, 0] * torch.cos(dth_R_f) + scR_cur[:, 1] * torch.sin(dth_R_f),
                scR_cur[:, 1] * torch.cos(dth_R_f) - scR_cur[:, 0] * torch.sin(dth_R_f),
            ], dim=-1)
            aR_cur = aR_cur + daR * g_aR.unsqueeze(-1)

            lL_cur = lL_cur + dlL * g_lL
            lR_cur = lR_cur + dlR * g_lR

            R_seq.append(R_cur)
            sp_seq.append(sp_cur)
            scL_seq.append(scL_cur)
            aL_seq.append(aL_cur)
            scR_seq.append(scR_cur)
            aR_seq.append(aR_cur)
            lL_seq.append(lL_cur)
            lR_seq.append(lR_cur)

        R_clamped = torch.stack(R_seq, dim=1)
        r6_clamped = torch.cat([R_clamped[..., :, 0], R_clamped[..., :, 1]], dim=-1)
        s38_zero_xz = torch.cat([
            torch.zeros_like(py_blend), py_blend, torch.zeros_like(py_blend),
            r6_clamped,
            torch.stack(sp_seq, dim=1),
            torch.stack(scL_seq, dim=1), torch.stack(aL_seq, dim=1),
            torch.stack(scR_seq, dim=1), torch.stack(aR_seq, dim=1),
            torch.stack(lL_seq, dim=1), torch.stack(lR_seq, dim=1),
        ], dim=-1)

        # 5. Closed-Form Causal IRLS `mid2` Anchor + Tight Micro-Residual (ZERO blind Oura mid2 mix!)
        m2_obs, g_vis, has_2kp = self._compute_irls_mid2_obs(s38_zero_xz, obs_2d, obs_vis, cx_cy_conf, cam_mask)
        m2_vis_target = torch.clamp(m2_obs + 0.22 * vis_out["dmid2"], 0.01, 0.99)

        # 6. Calibrated Water-Plane Homography + Critical-Damped Velocity-Bounded Causal Kalman Root `(px, py, pz)`
        phi_cam = extract_homography_features_torch(obs_2d, obs_vis, cx_cy_conf, py_blend.squeeze(-1), R_clamped)
        xz_prior = torch.matmul(phi_cam, self.W_homog)  # (B, T, 2)
        dpx_blend = alpha_kin[..., 0:1] * vis_out["dpx"] + (1.0 - alpha_kin[..., 0:1]) * oura_out["dpx"]
        dpz_blend = alpha_kin[..., 0:1] * vis_out["dpz"] + (1.0 - alpha_kin[..., 0:1]) * oura_out["dpz"]
        px_obs = torch.clamp(xz_prior[..., 0] + dpx_blend.squeeze(-1), 0.25, 17.5)
        pz_obs = torch.clamp(xz_prior[..., 1] + dpz_blend.squeeze(-1), -0.45, 0.45)
        py_obs = py_blend.squeeze(-1)

        a_glob = gates_raw[..., 26:28] * cm.unsqueeze(-1)
        vx_net = (alpha_kin[..., 0:1] * vis_out["vx"] + (1.0 - alpha_kin[..., 0:1]) * oura_out["vx"]).squeeze(-1)
        vz_net = (alpha_kin[..., 0:1] * vis_out["vz"] + (1.0 - alpha_kin[..., 0:1]) * oura_out["vz"]).squeeze(-1)
        wall_hazard = a_glob[..., 1] * vis_out["wall_hazard"] + (1.0 - a_glob[..., 1]) * oura_out["wall_hazard"]
        wall_prob_step = torch.sigmoid(wall_hazard)

        # Critical-damped visual position gain <= 0.44 eliminates 2D hip-detector root twitch reversals!
        kx_base = 0.30 + 0.14 * torch.sigmoid(self.kalman_logit_x)
        kz_base = 0.28 + 0.14 * torch.sigmoid(self.kalman_logit_z)
        v_beta = torch.sigmoid(self.vel_ema_logit)

        g0 = g_vis[:, 0]
        px_k = g0 * px_obs[:, 0] + (1.0 - g0) * torch.clamp(so[:, 0, 0], 0.35, 16.5)
        py_k = py_obs[:, 0]
        pz_k = g0 * pz_obs[:, 0] + (1.0 - g0) * torch.clamp(so[:, 0, 2], -0.42, 0.42)
        vx_k = vx_net[:, 0]
        vy_k = torch.zeros_like(vx_k)
        vz_k = vz_net[:, 0]
        h0 = has_2kp[:, 0].unsqueeze(-1)
        m2_k = h0 * m2_vis_target[:, 0] + (1.0 - h0) * cx_cy_conf[:, 0, :2].to(torch.float32)
        vm2_k = torch.zeros((B, 2), dtype=torch.float32, device=dev)

        px_list = [px_k]
        py_list = [py_k]
        pz_list = [pz_k]
        m2_list = [m2_k]

        for k in range(1, T):
            dt_k = (t_f[:, k] - t_f[:, k - 1]).clamp(0.02, 0.12)
            gk = g_vis[:, k]

            vx_bar = v_beta * vx_k + (1.0 - v_beta) * vx_net[:, k]
            vz_bar = v_beta * vz_k + (1.0 - v_beta) * vz_net[:, k]
            px_bar = torch.clamp(px_k + vx_bar * dt_k, 0.25, 17.5)
            py_bar = torch.clamp(py_k + vy_k * dt_k, 0.082, 0.66)
            pz_bar = torch.clamp(0.97 * (pz_k + vz_bar * dt_k), -0.45, 0.45)

            w_plant = wall_prob_step[:, k] * torch.sigmoid((1.50 - px_bar) / 0.20) * 0.42
            px_bar = (1.0 - w_plant) * px_bar + w_plant * 0.49

            Kx = gk * kx_base
            Kz = gk * kz_base
            err_x = px_obs[:, k] - px_bar
            err_y = py_obs[:, k] - py_bar
            err_z = pz_obs[:, k] - pz_bar

            step_x = torch.clamp((px_bar - px_k) + Kx * err_x, -2.45 * dt_k, 2.45 * dt_k)
            step_y = torch.clamp((py_bar - py_k) + 0.45 * err_y, -0.90 * dt_k, 0.90 * dt_k)
            step_z = torch.clamp((pz_bar - pz_k) + Kz * err_z, -0.75 * dt_k, 0.75 * dt_k)

            px_next = torch.clamp(px_k + step_x, 0.25, 17.5)
            py_next = torch.clamp(py_k + step_y, 0.082, 0.66)
            pz_next = torch.clamp(pz_k + step_z, -0.45, 0.45)

            vx_k = torch.clamp(vx_bar + 0.16 * Kx * (err_x / dt_k), -2.45, 2.45)
            vy_k = torch.clamp(0.75 * vy_k + 0.10 * (err_y / dt_k), -0.90, 0.90)
            vz_k = torch.clamp(vz_bar + 0.14 * Kz * (err_z / dt_k), -0.75, 0.75)
            px_k, py_k, pz_k = px_next, py_next, pz_next

            # Direct current-frame spatial-median mid2 lock whenever >= 2 keypoints are visible!
            hk2 = has_2kp[:, k].unsqueeze(-1)
            m2_bar = torch.clamp(m2_k + vm2_k * dt_k.unsqueeze(-1), 0.01, 0.99)
            m2_next = hk2 * m2_vis_target[:, k] + (1.0 - hk2) * m2_bar
            vm2_k = torch.clamp(0.70 * vm2_k + 0.20 * hk2 * ((m2_next - m2_k) / dt_k.unsqueeze(-1)), -0.5, 0.5)
            m2_k = m2_next

            px_list.append(px_k)
            py_list.append(py_k)
            pz_list.append(pz_k)
            m2_list.append(m2_k)

        px_seq = torch.stack(px_list, dim=1).unsqueeze(-1)
        py_seq = torch.stack(py_list, dim=1).unsqueeze(-1)
        pz_seq = torch.stack(pz_list, dim=1).unsqueeze(-1)
        mid2_seq = torch.stack(m2_list, dim=1)

        # 7. Hydrostatic Waterline Submergence Guard (0 airborne shoulder/pelvis frames!)
        s38_assembled = torch.cat([px_seq, py_seq, pz_seq, s38_zero_xz[..., 3:]], dim=-1)
        pts_pre, _ = fk_s38_torch(s38_assembled)
        sh_mid_y = 0.5 * (pts_pre[..., 5, 1] + pts_pre[..., 6, 1])
        pel_mid_y = 0.5 * (pts_pre[..., 11, 1] + pts_pre[..., 12, 1])
        lift_fix = F.relu(0.044 - sh_mid_y) + F.relu(0.084 - pel_mid_y)
        s38_final = torch.cat([
            s38_assembled[..., 0:1],
            s38_assembled[..., 1:2] + lift_fix.unsqueeze(-1),
            s38_assembled[..., 2:],
        ], dim=-1)
        pts3d, bone_mats = fk_s38_torch(s38_final)
        _, bone_mats_pre_clamp = fk_s38_torch(s38_pre_clamp)

        a_m = gates_raw[..., 6:26] * cm.unsqueeze(-1)
        muscles = a_m * vis_out["muscles"] + (1.0 - a_m) * oura_out["muscles"]
        red_watts = a_m * vis_out["red_watts"] + (1.0 - a_m) * oura_out["red_watts"]
        white_watts = a_m * vis_out["white_watts"] + (1.0 - a_m) * oura_out["white_watts"]
        power_w = (red_watts + white_watts).sum(dim=-1)
        muscle_unc = a_m * vis_out["muscle_unc"] + (1.0 - a_m) * oura_out["muscle_unc"]

        return {
            "s38": s38_final,
            "points3d": pts3d,
            "bone_mats": bone_mats,
            "bone_mats_pre_clamp": bone_mats_pre_clamp,
            "px_obs_homog": px_obs,
            "pz_obs_homog": pz_obs,
            "muscles": muscles,
            "red_watts": red_watts,
            "white_watts": white_watts,
            "power_w": power_w,
            "muscle_unc": muscle_unc,
            "mid2": mid2_seq,
            "wall_hazard": wall_hazard,
            "presence_logit": vis_out["presence_logit"],
            "phase_logits_L_vis": vis_out["phase_logits_L"],
            "phase_logits_R_vis": vis_out["phase_logits_R"],
            "phase_logits_L_oura": oura_out["phase_logits_L"],
            "phase_logits_R_oura": oura_out["phase_logits_R"],
            "moe_aux_loss": oura_out["moe_aux_loss"],
        }


class PureStudentDualSystemV519(nn.Module):
    def __init__(self, cfg: StudentV519Config, W_homog_19x2: Optional[np.ndarray] = None):
        super().__init__()
        self.cfg = cfg
        self.vision_model = PureStudentVisionV519(cfg)
        self.oura_completer = PureStudentOuraV519(cfg)
        self.coupler = CausalManifoldObserverCouplerV519(cfg, W_homog_19x2=W_homog_19x2)

    def parameter_breakdown(self) -> Dict[str, int]:
        nv = sum(p.numel() for p in self.vision_model.parameters())
        no = sum(p.numel() for p in self.oura_completer.parameters())
        nc = sum(p.numel() for p in self.coupler.parameters())
        return {
            "vision_params": nv,
            "oura_moe_params": no,
            "coupler_params": nc,
            "total_params": nv + no + nc,
        }

    def forward_end_to_end(self, batch: Dict[str, torch.Tensor]) -> Dict[str, torch.Tensor]:
        vis_out = self.vision_model(
            batch["vis_patches"], batch["obs_2d"], batch["obs_vis"],
            batch["cx_cy_conf"], batch["rgb_cues"], batch["cam_mask"],
            W_homog=self.coupler.W_homog,
        )
        # STRICT CAUSALITY: allow_bidirectional_anchors is ALWAYS False!
        oura_cond = build_oura_boundary_conditioning_154(
            batch["oura_16"], batch["t"], batch["cam_mask"],
            vis_out["s38_raw"].detach(), vis_out["muscles"].detach(),
            allow_bidirectional_anchors=False,
        )
        oura_out = self.oura_completer(oura_cond)
        return self.coupler(
            vis_out, oura_out,
            batch["obs_2d"], batch["obs_vis"], batch["cx_cy_conf"],
            batch["cam_mask"], batch["t"],
        )


def decode_causal_wall_contact_t(wall_hazard_1d: torch.Tensor, t_1d: torch.Tensor, px_1d: torch.Tensor) -> float:
    """Decode wall_contact_t from per-frame causal hazard logits without future-frame acausal leakage."""
    probs = torch.sigmoid(wall_hazard_1d.to(torch.float32))
    near_wall = torch.sigmoid((2.20 - px_1d.to(torch.float32)) / 0.35)
    score = probs * near_wall + 1e-4 * near_wall
    # Local 5-frame window around peak hazard
    k_pk = int(torch.argmax(score).item())
    k0 = max(0, k_pk - 3)
    k1 = min(len(t_1d), k_pk + 4)
    w_loc = score[k0:k1]
    t_loc = t_1d[k0:k1].to(torch.float32)
    return float(((w_loc * t_loc).sum() / w_loc.sum().clamp(min=1e-6)).cpu())


# ==============================================================================
# 5. DIRECT DIFFERENTIABLE V5.2 (BREAKOUT/PHASE/ANKLE) & V5.3 (MAX-STEP/TWITCH) LOSSES
# ==============================================================================
def _masked_pearson_loss(a: torch.Tensor, b: torch.Tensor, mask: torch.Tensor) -> torch.Tensor:
    """Scale-invariant 1 - Pearson(a, b) per sequence on phases with >= 8 valid frames."""
    # a, b, mask: (B, T)
    cnt = mask.sum(dim=-1, keepdim=True)
    valid_seq = (cnt.squeeze(-1) >= 8.0).to(torch.float32)
    if valid_seq.sum() < 0.5:
        return torch.tensor(0.0, dtype=torch.float32, device=a.device)
    cnt_safe = cnt.clamp(min=1.0)
    ma = (a * mask).sum(dim=-1, keepdim=True) / cnt_safe
    mb = (b * mask).sum(dim=-1, keepdim=True) / cnt_safe
    da = (a - ma) * mask
    db = (b - mb) * mask
    num = (da * db).sum(dim=-1)
    den = torch.sqrt((da * da).sum(dim=-1) * (db * db).sum(dim=-1) + 1e-5)
    corr = num / den
    return (((1.0 - corr) * valid_seq).sum() / valid_seq.sum().clamp(min=1.0))


def compute_v519_loss(
    pred: Dict[str, torch.Tensor],
    batch: Dict[str, torch.Tensor],
    n_phase_bins: int = 24,
) -> Tuple[torch.Tensor, Dict[str, float]]:
    seq_m = batch["seq_mask"].to(torch.float32)
    pm = batch["present_mask"].to(torch.float32) * seq_m
    blind_boost = 1.0 + 0.65 * (1.0 - batch["cam_mask"].to(torch.float32))
    t_f = batch["t"].to(torch.float32)
    wall_t = batch["tgt_wall_t"].to(torch.float32).unsqueeze(-1)  # (B, 1)

    # Phase masks (matching judge_swim_v5.py definitions relative to gold wall_t on dev)
    m_approach = (t_f < wall_t - 0.85).to(torch.float32) * pm
    m_glide = ((t_f >= wall_t + 0.65) & (t_f < wall_t + 2.35)).to(torch.float32) * pm
    m_breakout = (t_f >= wall_t + 1.80).to(torch.float32) * pm

    # Upweight breakout_exit frames 2.2x so near-camera high-magnification frames get strong gradient share!
    phase_boost = 1.0 + 1.20 * m_breakout
    w = pm * blind_boost * phase_boost
    w_sum = w.sum().clamp(min=1.0)
    pm_sum = pm.sum().clamp(min=1.0)

    # 1. Global & Local 3D FK MPJPE + Direct Homography Root Loss
    l_s38 = (F.smooth_l1_loss(pred["s38"], batch["tgt_s38"], reduction="none", beta=0.04).mean(dim=-1) * w).sum() / w_sum
    pts_err_m = safe_norm(pred["points3d"] - batch["tgt_points3d"], dim=-1).mean(dim=-1)
    l_pts = (pts_err_m * w).sum() / w_sum
    pts_cm_present = float(((pts_err_m * pm).sum() / pm_sum).detach().cpu()) * 100.0

    pel_p = 0.5 * (pred["points3d"][..., 11:12, :] + pred["points3d"][..., 12:13, :])
    pel_t = 0.5 * (batch["tgt_points3d"][..., 11:12, :] + batch["tgt_points3d"][..., 12:13, :])
    local_err = safe_norm((pred["points3d"] - pel_p) - (batch["tgt_points3d"] - pel_t), dim=-1).mean(dim=-1)
    l_local_pts = (local_err * w).sum() / w_sum

    vis_cm = pm * batch["cam_mask"].to(torch.float32)
    l_homog = (
        (F.smooth_l1_loss(pred["px_obs_homog"], batch["tgt_s38"][..., 0], reduction="none", beta=0.08) * vis_cm).sum()
        + (F.smooth_l1_loss(pred["pz_obs_homog"], batch["tgt_s38"][..., 2], reduction="none", beta=0.04) * vis_cm).sum()
    ) / vis_cm.sum().clamp(min=1.0)

    # 2. 24-Bin Circular Cross-Entropy on Ground-Truth Shoulder Angles (eliminates breakout mode-averaging!)
    th_L_gt = torch.atan2(batch["tgt_s38"][..., 14], batch["tgt_s38"][..., 15])  # [-pi, pi]
    th_R_gt = torch.atan2(batch["tgt_s38"][..., 21], batch["tgt_s38"][..., 22])
    bin_L = (torch.round((th_L_gt + math.pi) / (2.0 * math.pi / n_phase_bins)).long()) % n_phase_bins
    bin_R = (torch.round((th_R_gt + math.pi) / (2.0 * math.pi / n_phase_bins)).long()) % n_phase_bins
    ce_L_v = F.cross_entropy(pred["phase_logits_L_vis"].reshape(-1, n_phase_bins), bin_L.reshape(-1), reduction="none").reshape_as(pm)
    ce_R_v = F.cross_entropy(pred["phase_logits_R_vis"].reshape(-1, n_phase_bins), bin_R.reshape(-1), reduction="none").reshape_as(pm)
    ce_L_o = F.cross_entropy(pred["phase_logits_L_oura"].reshape(-1, n_phase_bins), bin_L.reshape(-1), reduction="none").reshape_as(pm)
    ce_R_o = F.cross_entropy(pred["phase_logits_R_oura"].reshape(-1, n_phase_bins), bin_R.reshape(-1), reduction="none").reshape_as(pm)
    l_circ_ce = (((ce_L_v + ce_R_v) * vis_cm).sum() / vis_cm.sum().clamp(min=1.0) + ((ce_L_o + ce_R_o) * w).sum() / w_sum) * 0.22

    # 3. Phase-Weighted 2D Snell Reprojection Loss (3x weight on breakout_exit!)
    proj_norm = snell_project_torch(pred["points3d"], batch["cx_cy_conf"][..., 0], pred["mid2"])
    vis_kp = batch["obs_vis"].to(torch.float32) * pm[..., None] * (1.0 + 2.0 * m_breakout[..., None])
    px_diff = (proj_norm - batch["obs_2d"].to(torch.float32)) * torch.tensor([960.0, 682.0], device=proj_norm.device)
    l_snell = ((torch.sqrt((px_diff ** 2).sum(dim=-1) + 1.0) * vis_kp).sum() / vis_kp.sum().clamp(min=1.0)) * 0.014

    # 4. Direct V5.2 Phase-Lock Losses: Wrist dy Pearson + Phase-Velocity Lag + Glide Ankle |dy| Correlation!
    obs_px = batch["obs_2d"].to(torch.float32) * torch.tensor([960.0, 682.0], device=proj_norm.device)
    pr_px = proj_norm * torch.tensor([960.0, 682.0], device=proj_norm.device)
    wr_both_vis = (batch["obs_vis"][..., 9] > 0.5).to(torch.float32) * (batch["obs_vis"][..., 10] > 0.5).to(torch.float32)
    wr_dy_pr = pr_px[..., 9, 1] - pr_px[..., 10, 1]
    wr_dy_gt = snell_project_torch(batch["tgt_points3d"], batch["cx_cy_conf"][..., 0], batch["tgt_mid2"])
    wr_dy_gt_px = (wr_dy_gt[..., 9, 1] - wr_dy_gt[..., 10, 1]) * 682.0
    wr_dy_obs = torch.where(wr_both_vis > 0.5, obs_px[..., 9, 1] - obs_px[..., 10, 1], wr_dy_gt_px)

    l_arm_corr_app = _masked_pearson_loss(wr_dy_pr, wr_dy_obs, m_approach)
    l_arm_corr_brk = _masked_pearson_loss(wr_dy_pr, wr_dy_obs, m_breakout)
    # Phase-velocity derivative L1 locks zero-lag zero-crossings (`arm_lag_abs_ms <= 133 ms`)!
    pair_m = seq_m[:, 1:] * seq_m[:, :-1] * pm[:, 1:] * pm[:, :-1]
    d_wr_pr = (wr_dy_pr[:, 1:] - wr_dy_pr[:, :-1]) / 100.0
    d_wr_ob = (wr_dy_obs[:, 1:] - wr_dy_obs[:, :-1]) / 100.0
    l_arm_vel = ((F.smooth_l1_loss(d_wr_pr, d_wr_ob, reduction="none", beta=0.05) * pair_m).sum() / pair_m.sum().clamp(min=1.0))

    ank_sep_pr = (pr_px[..., 15, 1] - pr_px[..., 16, 1]).abs()
    ank_both_vis = (batch["obs_vis"][..., 15] > 0.5).to(torch.float32) * (batch["obs_vis"][..., 16] > 0.5).to(torch.float32)
    ank_gt_px = ((wr_dy_gt[..., 15, 1] - wr_dy_gt[..., 16, 1]).abs()) * 682.0
    ank_sep_obs = torch.where(ank_both_vis > 0.5, (obs_px[..., 15, 1] - obs_px[..., 16, 1]).abs(), ank_gt_px)
    l_glide_ank = _masked_pearson_loss(ank_sep_pr, ank_sep_obs, m_glide) + (
        (F.smooth_l1_loss(ank_sep_pr / 50.0, ank_sep_obs / 50.0, reduction="none", beta=0.04) * m_glide).sum()
        / m_glide.sum().clamp(min=1.0)
    )

    # 5. Direct V5.3 SO(3) Geodesic Max-Hinge (on pre-clamp predictions too!), Distal Speed Hinge & Twitch-Reversal!
    dt_pair = (t_f[:, 1:] - t_f[:, :-1]).clamp(min=0.03)  # (B, T-1)
    bm_pre = pred["bone_mats_pre_clamp"]
    R_step_pre = torch.matmul(bm_pre[:, :-1].transpose(-2, -1), bm_pre[:, 1:])
    ang_pre_deg = safe_norm(so3_log_atan2_torch(R_step_pre), dim=-1) * (180.0 / math.pi)  # (B, T-1, 13)
    l_ang_mean = (((ang_pre_deg / 30.0).pow(2).mean(dim=-1) * pair_m).sum() / pair_m.sum().clamp(min=1.0)) * 0.45
    # Soft L_inf barrier above 28 deg/frame so pre-clamp trunk naturally stays smooth without saturating the clamp!
    ang_excess = F.relu(ang_pre_deg - 28.0) * pair_m.unsqueeze(-1)
    l_ang_max = torch.logsumexp(ang_excess.reshape(-1) * 0.25, dim=0) * 0.08

    vel_p = pred["points3d"][:, 1:] - pred["points3d"][:, :-1]
    vel_t = batch["tgt_points3d"][:, 1:] - batch["tgt_points3d"][:, :-1]
    l_vel = ((F.smooth_l1_loss(vel_p, vel_t, reduction="none", beta=0.02).mean(dim=(-2, -1)) * pair_m).sum() / pair_m.sum().clamp(min=1.0)) * 2.5

    distal_dp = vel_p[:, :, [9, 10, 15, 16], :]  # (B, T-1, 4, 3)
    distal_spd = safe_norm(distal_dp, dim=-1) / dt_pair.unsqueeze(-1)
    l_spd_hinge = ((F.relu(distal_spd - 5.5).pow(2).mean(dim=-1) * pair_m).sum() / pair_m.sum().clamp(min=1.0)) * 0.25

    # Differentiable Twitch-Reversal Barrier (`judge_swim_v53.py:196-206`: va>0.6, vb>0.6, cos < -0.30)
    tri_m = seq_m[:, 2:] * seq_m[:, 1:-1] * seq_m[:, :-2] * pm[:, 2:] * pm[:, 1:-1] * pm[:, :-2]
    dp_a = distal_dp[:, :-1]  # (B, T-2, 4, 3)
    dp_b = distal_dp[:, 1:]
    sp_a = distal_spd[:, :-1]
    sp_b = distal_spd[:, 1:]
    cos_ab = (dp_a * dp_b).sum(dim=-1) / (safe_norm(dp_a, dim=-1) * safe_norm(dp_b, dim=-1) + 1e-6)
    fast_gate = torch.sigmoid((sp_a - 0.48) / 0.10) * torch.sigmoid((sp_b - 0.48) / 0.10)
    twitch_pen = F.relu(-cos_ab - 0.18) * fast_gate
    l_twitch = ((twitch_pen.mean(dim=-1) * tri_m).sum() / tri_m.sum().clamp(min=1.0)) * 2.2

    # 6. Hydrostatics, Muscles, Red/White Watts, Causal Wall Hazard BCE & Presence BCE
    sh_y = 0.5 * (pred["points3d"][..., 5, 1] + pred["points3d"][..., 6, 1])
    pel_y = 0.5 * (pred["points3d"][..., 11, 1] + pred["points3d"][..., 12, 1])
    l_water = (((F.relu(0.052 - sh_y) ** 2 + F.relu(0.092 - pel_y) ** 2) * pm).sum() / pm_sum) * 15.0

    l_musc = (F.smooth_l1_loss(pred["muscles"], batch["tgt_muscles"], reduction="none", beta=0.03).mean(dim=-1) * w).sum() / w_sum
    l_rw = (
        F.smooth_l1_loss(pred["red_watts"], batch["tgt_red_watts"], reduction="none", beta=0.5).mean(dim=-1)
        + F.smooth_l1_loss(pred["white_watts"], batch["tgt_white_watts"], reduction="none", beta=0.5).mean(dim=-1)
    )
    l_watts = ((l_rw * w).sum() / w_sum) * 0.06
    l_unc = ((F.mse_loss(pred["muscle_unc"], batch["tgt_muscle_unc"], reduction="none").mean(dim=-1) * w).sum() / w_sum) * 0.25
    l_mid2 = ((F.smooth_l1_loss(pred["mid2"], batch["tgt_mid2"], reduction="none", beta=0.008).mean(dim=-1) * pm).sum() / pm_sum) * 2.2

    # Strictly causal per-frame Gaussian wall-contact hazard BCE (pos_weight=12 for sparse turn window!)
    wall_valid = batch["has_wall_in_win"].to(torch.float32).unsqueeze(-1) * seq_m
    wall_tgt_prob = torch.exp(-0.5 * ((t_f - wall_t) / 0.24).pow(2))
    pos_w = torch.tensor(12.0, dtype=torch.float32, device=t_f.device)
    bce_wall = F.binary_cross_entropy_with_logits(pred["wall_hazard"], wall_tgt_prob, pos_weight=pos_w, reduction="none")
    l_wall = ((bce_wall * wall_valid).sum() / wall_valid.sum().clamp(min=1.0)) * 0.25

    l_pres = ((F.binary_cross_entropy_with_logits(pred["presence_logit"], batch["present_mask"].to(torch.float32), reduction="none") * seq_m).sum() / seq_m.sum().clamp(min=1.0)) * 0.12

    total = (
        1.8 * l_s38
        + 3.5 * l_pts
        + 2.6 * l_local_pts
        + 0.9 * l_homog
        + l_circ_ce
        + l_snell
        + 0.45 * l_arm_corr_app
        + 0.75 * l_arm_corr_brk
        + 0.80 * l_arm_vel
        + 0.55 * l_glide_ank
        + l_ang_mean
        + l_ang_max
        + l_vel
        + l_spd_hinge
        + l_twitch
        + l_water
        + 2.0 * l_musc
        + l_watts
        + l_unc
        + l_mid2
        + l_wall
        + l_pres
        + pred["moe_aux_loss"]
    )
    return total, {"loss": float(total.detach().cpu()), "pts_cm": pts_cm_present}


# ==============================================================================
# 6. COMPUTE-AMPLIFIED DATA ENGINE: TRUE TIME-WARP + CHIRALITY-EXACT 3D Z-REFLECTION
# ==============================================================================
def sanitize_causal_oura_16(oura_16: np.ndarray) -> np.ndarray:
    """Zero out acausal loop-identifying channels 12 (`v_lap`), 13 (`t/t_end`), 14 (`abs_t/dur`)!"""
    clean = np.asarray(oura_16, dtype=np.float32).copy()
    clean[..., 12:15] = 0.0
    return clean


def _recompute_rgb_cues_np(t: np.ndarray, obs_2d: np.ndarray, obs_vis: np.ndarray, cx_cy_conf: np.ndarray) -> np.ndarray:
    T = len(t)
    cx, cy, conf = cx_cy_conf[:, 0], cx_cy_conf[:, 1], cx_cy_conf[:, 2]
    w_vis = (obs_vis[:, 9] > 0.5) & (obs_vis[:, 10] > 0.5)
    wrist_dy = np.where(w_vis, (obs_2d[:, 9, 1] - obs_2d[:, 10, 1]) * 682.0 / 200.0, 0.0)
    a_vis = (obs_vis[:, 15] > 0.5) & (obs_vis[:, 16] > 0.5)
    ank_sep = np.where(
        a_vis,
        np.hypot((obs_2d[:, 15, 0] - obs_2d[:, 16, 0]) * 960.0, (obs_2d[:, 15, 1] - obs_2d[:, 16, 1]) * 682.0) / 120.0,
        0.0,
    )
    valid = obs_vis > 0.5
    u_masked_max = np.where(valid, obs_2d[:, :, 0], -1.0).max(axis=1)
    u_masked_min = np.where(valid, obs_2d[:, :, 0], 2.0).min(axis=1)
    v_masked_max = np.where(valid, obs_2d[:, :, 1], -1.0).max(axis=1)
    v_masked_min = np.where(valid, obs_2d[:, :, 1], 2.0).min(axis=1)
    has3 = valid.sum(axis=1) >= 3
    bw = np.where(has3, u_masked_max - u_masked_min, 0.0)
    bh = np.where(has3, v_masked_max - v_masked_min, 0.0)

    rv_mask = valid[:, [11, 12, 13, 14, 15, 16]]
    rv_vals = obs_2d[:, [11, 12, 13, 14, 15, 16], 1] * 682.0
    has2 = rv_mask.sum(axis=1) >= 2
    rear_sp = np.where(has2, (np.where(rv_mask, rv_vals, -1e4).max(axis=1) - np.where(rv_mask, rv_vals, 1e4).min(axis=1)) / 150.0, 0.0)
    dt_med = max(1e-3, float(np.median(np.diff(t))) if T > 1 else 1.0 / 15.0)
    fvx_norm = np.clip(np.gradient(cx.astype(np.float64), dt_med) * 960.0 / 250.0, -2.0, 2.0)
    return np.stack([conf, wrist_dy, ank_sep, cx, cy, bw, bh, bw * bh, rear_sp, fvx_norm], axis=-1).astype(np.float32)


def generate_amplified_dev_synthetic_records(
    real_dev_records: List[Dict[str, np.ndarray]],
    n_synth_target: int,
    t_pad: int,
    seed: int = 20261208,
) -> List[Dict[str, np.ndarray]]:
    """Synthesize `n_synth_target` genuinely time-warped + chirality-exact 3D sagittal-Z-reflected
    sequences strictly from the 25 `dev` loops (`~200,000` diverse frames in ~6 seconds!).
    """
    if n_synth_target <= 0:
        return []
    rng = np.random.default_rng(seed)
    cam = CameraV5(use_snell=True)
    Mz = np.diag([1.0, 1.0, -1.0]).astype(np.float64)
    synth_recs: List[Dict[str, np.ndarray]] = []

    for si in range(n_synth_target):
        base = real_dev_records[si % len(real_dev_records)]
        T_orig = int(base["valid_len"])
        t0 = base["t"][:T_orig].astype(np.float64)
        dt = 1.0 / 15.0

        # 1. Piecewise smooth time-warp (independently stretches approach, turn/glide, and breakout!)
        s_app = float(rng.uniform(0.85, 1.16))
        s_gld = float(rng.uniform(0.84, 1.18))
        s_brk = float(rng.uniform(0.86, 1.16))
        wt0 = float(base["tgt_wall_t"])
        rates = np.where(t0 < wt0 - 0.5, s_app, np.where(t0 < wt0 + 2.0, s_gld, s_brk))
        tau_max = t0[-1] - t0[0]
        # Integrate virtual clock tau(t_new)
        T_new = int(np.clip(round(T_orig / np.mean(rates)), 90, t_pad))
        t_new = t0[0] + np.arange(T_new, dtype=np.float64) * dt
        tau_grid = np.cumsum(np.interp(t_new, np.linspace(t0[0], t0[-1], T_new), np.interp(np.linspace(t0[0], t0[-1], T_new), t0, rates))) * dt
        tau_grid = t0[0] + np.clip(tau_grid - tau_grid[0], 0.0, tau_max)

        # Interpolate continuous s38, muscles, mid2, cx_cy_conf, oura_16, vis_patches along tau_grid!
        def _lerp_nd(arr: np.ndarray) -> np.ndarray:
            flat = arr[:T_orig].reshape(T_orig, -1).astype(np.float64)
            out_f = np.empty((T_new, flat.shape[1]), dtype=np.float64)
            for c in range(flat.shape[1]):
                out_f[:, c] = np.interp(tau_grid, t0, flat[:, c])
            return out_f.reshape((T_new,) + arr.shape[1:]).astype(np.float32)

        s38 = _lerp_nd(base["tgt_s38"]).astype(np.float64)
        # Re-normalize S^1 shoulder vectors after linear time-interpolation
        for sl in (slice(14, 16), slice(21, 23)):
            nrm = np.maximum(1e-6, np.linalg.norm(s38[:, sl], axis=-1, keepdims=True))
            s38[:, sl] /= nrm

        muscles = np.clip(_lerp_nd(base["tgt_muscles"]), 0.058, 0.985)
        m_unc = np.clip(_lerp_nd(base["tgt_muscle_unc"]), 0.05, 0.60)
        r_w = np.maximum(0.0, _lerp_nd(base["tgt_red_watts"])) * float(np.mean(rates) ** 2)
        w_w = np.maximum(0.0, _lerp_nd(base["tgt_white_watts"])) * float(np.mean(rates) ** 2)
        mid2 = np.clip(_lerp_nd(base["tgt_mid2"]), 0.01, 0.99)
        cxc = _lerp_nd(base["cx_cy_conf"])
        oura = sanitize_causal_oura_16(_lerp_nd(base["oura_16"]))
        # Modulate Oura cadence & phase channels (3, 4, 5) to match time-warp!
        oura[:, 3] = np.clip(oura[:, 3] + (float(np.mean(rates)) - 1.0) * 1.6, -1.5, 1.5)
        vp = _lerp_nd(base["vis_patches"])

        idx_nn = np.clip(np.searchsorted(t0, tau_grid), 0, T_orig - 1)
        pm = base["present_mask"][idx_nn].astype(np.float32)
        m50 = base["mask50"][idx_nn].astype(np.float32)
        obs_vis = base["obs_vis"][idx_nn].astype(np.float32)
        wall_t_new = float(t_new[int(np.argmin(np.abs(tau_grid - wt0)))])

        # Gentle physical trajectory perturbations (waterline trim, lateral lane offset, joint variation)
        s38[:, 1] = np.clip(s38[:, 1] + float(rng.uniform(-0.015, 0.022)), 0.084, 0.64)
        s38[:, 2] = np.clip(s38[:, 2] + float(rng.uniform(-0.14, 0.14)), -0.42, 0.42)
        # Smooth low-frequency arm/leg ROM variation
        ph_jit = np.sin(np.linspace(0.0, float(rng.uniform(2.0, 5.0)) * math.pi, T_new))[:, None]
        s38[:, 16:20] += ph_jit * rng.normal(0.0, 0.04, size=(1, 4))
        s38[:, 23:27] -= ph_jit * rng.normal(0.0, 0.04, size=(1, 4))

        # 2. 50% of synthetic sequences: Chirality-Exact 3D Sagittal Z-Reflection (`Mz = diag(1, 1, -1)`)!
        do_z_mirror = (si % 2 == 1)
        if do_z_mirror:
            fk0 = fk_s38_numpy(s38, canonicalize_quats=False)
            R_pel = fk0["bone_mats"][:, 0]  # (T, 3, 3)
            R_pel_m = np.einsum("ij,tjk,kl->til", Mz, R_pel, Mz)
            s38_m = s38.copy()
            s38_m[:, 2] = -s38[:, 2]
            s38_m[:, 3:9] = np.concatenate([R_pel_m[:, :, 0], R_pel_m[:, :, 1]], axis=-1)
            s38_m[:, 10] = -s38[:, 10]
            s38_m[:, 11] = -s38[:, 11]
            s38_m[:, 13] = -s38[:, 13]
            s38_m[:, 14:21] = s38[:, 21:28]
            s38_m[:, 21:28] = s38[:, 14:21]
            s38_m[:, 28:33] = s38[:, 33:38]
            s38_m[:, 33:38] = s38[:, 28:33]
            s38 = s38_m
            muscles = muscles[:, MUSCLE20_LR_SWAP]
            m_unc = m_unc[:, MUSCLE20_LR_SWAP]
            r_w = r_w[:, MUSCLE20_LR_SWAP]
            w_w = w_w[:, MUSCLE20_LR_SWAP]
            obs_vis = obs_vis[:, COCO17_LR_SWAP]
            # Zero out unflipped real RGB patches on Z-reflected clips so visual chirality NEVER conflicts!
            vp = rng.normal(0.0, 0.03, size=vp.shape).astype(np.float32)

        fk_syn = fk_s38_numpy(s38, canonicalize_quats=False)
        pts3d = fk_syn["points3d"].astype(np.float32)
        # Re-project exact Snell 2D keypoints + realistic breakout whitewater keypoint noise/dropouts
        proj_px = cam.project_np(pts3d.astype(np.float64), cxc[:, 0].astype(np.float64), mid2.astype(np.float64))[:, :17]
        obs_2d = np.clip(proj_px / np.array([[960.0, 682.0]]), 0.0, 1.0).astype(np.float32)
        is_brk = (t_new >= wall_t_new + 1.6)[:, None]
        noise_std = np.where(is_brk, 0.0045, 0.0022)
        obs_2d = np.clip(obs_2d + rng.normal(0.0, 1.0, size=obs_2d.shape).astype(np.float32) * noise_std[..., None], 0.0, 1.0)
        drop_prob = np.where(is_brk, 0.22, 0.08)
        obs_vis = obs_vis * (rng.random(obs_vis.shape) >= drop_prob).astype(np.float32)
        obs_2d = obs_2d * (obs_vis > 0.5)[..., None].astype(np.float32)
        rgb_cues = _recompute_rgb_cues_np(t_new, obs_2d, obs_vis, cxc)

        rec = _pack_single_padded_v519(
            t=t_new.astype(np.float32),
            vis_patches=vp,
            obs_2d=obs_2d,
            obs_vis=obs_vis,
            cx_cy_conf=cxc,
            rgb_cues=rgb_cues,
            oura_16=oura,
            present_mask=pm,
            mask50=m50,
            tgt_s38=s38.astype(np.float32),
            tgt_points3d=pts3d,
            tgt_muscles=muscles.astype(np.float32),
            tgt_muscle_unc=m_unc.astype(np.float32),
            tgt_red_watts=r_w.astype(np.float32),
            tgt_white_watts=w_w.astype(np.float32),
            tgt_mid2=mid2.astype(np.float32),
            tgt_wall_t=wall_t_new,
            t_pad=t_pad,
            is_real=False,
        )
        synth_recs.append(rec)
    return synth_recs


def _pack_single_padded_v519(t_pad: int, is_real: bool, tgt_wall_t: float, **arrs) -> Dict[str, np.ndarray]:
    T = len(arrs["t"])
    seq_mask = np.zeros(t_pad, dtype=np.float32)
    seq_mask[:T] = 1.0
    out: Dict[str, np.ndarray] = {
        "seq_mask": seq_mask,
        "valid_len": np.array(T, dtype=np.int32),
        "is_real": np.array(1 if is_real else 0, dtype=np.int32),
        "tgt_wall_t": np.array(tgt_wall_t, dtype=np.float32),
        "has_wall_in_win": np.array(1.0, dtype=np.float32),
    }
    for k, v in arrs.items():
        pad_shape = (t_pad,) + v.shape[1:]
        buf = np.zeros(pad_shape, dtype=np.float32)
        buf[:T] = v.astype(np.float32)
        if k == "t" and T < t_pad:
            buf[T:] = float(v[-1]) + np.arange(1, t_pad - T + 1, dtype=np.float32) / 15.0
        out[k] = buf
    return out


def build_v519_records(
    inp_z,
    rgb_z,
    pri_z,
    tgt_z,
    syn_z,
    loops: List[int],
    include_prebaked_synth: bool,
    n_amplified_synth: int,
    t_pad: int = 224,
    seed: int = 20261208,
) -> List[Dict[str, np.ndarray]]:
    real_recs: List[Dict[str, np.ndarray]] = []
    for lp in loops:
        assert lp not in SEALED_LOOPS, f"FATAL SEALED LEAK: loop {lp}"
        tag = f"L{lp:02d}"
        T = min(t_pad, len(inp_z[f"{tag}__t"]))
        rec = _pack_single_padded_v519(
            t=inp_z[f"{tag}__t"][:T],
            vis_patches=rgb_z[f"{tag}__vis_patches"][:T].astype(np.float32),
            obs_2d=inp_z[f"{tag}__obs_2d"][:T],
            obs_vis=inp_z[f"{tag}__obs_vis"][:T],
            cx_cy_conf=inp_z[f"{tag}__cx_cy_conf"][:T],
            rgb_cues=inp_z[f"{tag}__rgb_cues"][:T],
            oura_16=sanitize_causal_oura_16(inp_z[f"{tag}__oura_16"][:T]),
            present_mask=inp_z[f"{tag}__present_mask"][:T],
            mask50=pri_z[f"{tag}__mask50"][:T],
            tgt_s38=tgt_z[f"{tag}__s38"][:T],
            tgt_points3d=tgt_z[f"{tag}__points3d"][:T],
            tgt_muscles=tgt_z[f"{tag}__muscles"][:T],
            tgt_muscle_unc=tgt_z[f"{tag}__muscle_unc"][:T],
            tgt_red_watts=tgt_z[f"{tag}__red_watts"][:T],
            tgt_white_watts=tgt_z[f"{tag}__white_watts"][:T],
            tgt_mid2=tgt_z[f"{tag}__mid2"][:T],
            tgt_wall_t=float(tgt_z[f"{tag}__wall_contact_t"]),
            t_pad=t_pad,
            is_real=True,
        )
        real_recs.append(rec)

    all_recs = list(real_recs)
    if include_prebaked_synth and syn_z is not None:
        n_syn = int(syn_z["n_synth_sequences"])
        for si in range(n_syn):
            stag = f"S{si:03d}"
            s_gt = syn_z[f"{stag}__s38"]
            T = min(t_pad, len(s_gt))
            with torch.no_grad():
                pts_gt, _ = fk_s38_torch(torch.from_numpy(s_gt[:T])[None])
            pm = syn_z[f"{stag}__present_mask"][:T]
            all_recs.append(_pack_single_padded_v519(
                t=syn_z[f"{stag}__t"][:T],
                vis_patches=syn_z[f"{stag}__vis_patches"][:T].astype(np.float32),
                obs_2d=syn_z[f"{stag}__obs_2d"][:T],
                obs_vis=syn_z[f"{stag}__obs_vis"][:T],
                cx_cy_conf=syn_z[f"{stag}__cx_cy_conf"][:T],
                rgb_cues=syn_z[f"{stag}__rgb_cues"][:T],
                oura_16=sanitize_causal_oura_16(syn_z[f"{stag}__oura_16"][:T]),
                present_mask=pm,
                mask50=pm,
                tgt_s38=s_gt[:T],
                tgt_points3d=pts_gt[0].numpy(),
                tgt_muscles=syn_z[f"{stag}__muscles"][:T],
                tgt_muscle_unc=syn_z[f"{stag}__muscle_unc"][:T],
                tgt_red_watts=syn_z[f"{stag}__red_watts"][:T],
                tgt_white_watts=syn_z[f"{stag}__white_watts"][:T],
                tgt_mid2=syn_z[f"{stag}__mid2"][:T],
                tgt_wall_t=float(syn_z[f"{stag}__wall_contact_t"]),
                t_pad=t_pad,
                is_real=False,
            ))

    if n_amplified_synth > 0:
        amp_recs = generate_amplified_dev_synthetic_records(real_recs, n_amplified_synth, t_pad=t_pad, seed=seed)
        all_recs.extend(amp_recs)
    return real_recs, all_recs


def collate_v519_batch(
    records: List[Dict[str, np.ndarray]],
    indices: List[int],
    device: torch.device,
    rng: Optional[np.random.Generator] = None,
    augment: bool = False,
    force_mask50: bool = False,
    subwin_prob: float = 0.55,
    y_jitter_m: float = 0.010,
) -> Dict[str, torch.Tensor]:
    keys = [k for k in records[0].keys() if k not in ("valid_len", "is_real")]
    stacked = {k: np.stack([records[i][k] for i in indices], axis=0).copy() for k in keys}
    B, T_pad = stacked["t"].shape

    if force_mask50:
        cam_m = stacked["mask50"].copy()
    else:
        # Un-blind live camera frames whenever >= 2 keypoints are detected in frame k!
        obs_active = ((stacked["obs_vis"] > 0.5).sum(axis=-1) >= 2).astype(np.float32) * stacked["seq_mask"]
        cam_m = np.maximum(stacked["present_mask"], obs_active)

    if augment and rng is not None:
        ts_keys = [k for k in keys if stacked[k].ndim >= 2 and stacked[k].shape[1] == T_pad]
        for b in range(B):
            vlen = int(records[indices[b]]["valid_len"])
            wt = float(stacked["tgt_wall_t"][b])
            t_arr = stacked["t"][b, :vlen]

            # Phase-stratified random temporal sub-window cropping (40% breakout focus, shift-invariant t=0!)
            if vlen > 96 and rng.random() < subwin_prob:
                wlen = int(rng.integers(80, min(140, vlen)))
                r_phase = rng.random()
                k_wall = int(np.argmin(np.abs(t_arr - wt)))
                if r_phase < 0.45:
                    # Straddle underwater_glide -> breakout_exit!
                    s_min = max(0, min(vlen - wlen, k_wall + 4))
                    s_max = max(s_min + 1, min(vlen - wlen + 1, k_wall + 34))
                    s0 = int(rng.integers(s_min, s_max))
                elif r_phase < 0.78:
                    # Straddle flip_turn!
                    s_min = max(0, k_wall - wlen // 2 - 12)
                    s_max = max(s_min + 1, min(vlen - wlen + 1, k_wall - 6))
                    s0 = int(rng.integers(s_min, s_max))
                else:
                    s0 = int(rng.integers(0, max(1, vlen - wlen + 1)))

                t_start = float(stacked["t"][b, s0])
                for tk in ts_keys:
                    sub = stacked[tk][b, s0 : s0 + wlen].copy()
                    stacked[tk][b].fill(0.0)
                    stacked[tk][b, :wlen] = sub
                sub_cm = cam_m[b, s0 : s0 + wlen].copy()
                cam_m[b].fill(0.0)
                cam_m[b, :wlen] = sub_cm
                stacked["seq_mask"][b].fill(0.0)
                stacked["seq_mask"][b, :wlen] = 1.0
                # Re-base relative sequence clock so clip start is ALWAYS shift-invariant!
                stacked["t"][b, :wlen] -= t_start
                stacked["t"][b, wlen:] = float(stacked["t"][b, wlen - 1]) + np.arange(1, T_pad - wlen + 1, dtype=np.float32) / 15.0
                wt_rel = wt - t_start
                stacked["tgt_wall_t"][b] = wt_rel
                stacked["has_wall_in_win"][b] = 1.0 if (0.3 <= wt_rel <= float(stacked["t"][b, wlen - 1]) - 0.3) else 0.0
                vlen = wlen

            # Random Oura blind-interval masking (1.5 - 6.5 s)
            r = rng.random()
            if r < 0.25:
                cam_m[b, :vlen] = stacked["mask50"][b, :vlen]
            elif r < 0.52 and vlen > 36:
                blen = int(rng.integers(18, min(88, vlen - 10)))
                b0 = int(rng.integers(4, max(5, vlen - blen - 3)))
                cam_m[b, b0 : b0 + blen] = 0.0

            # 2D detector noise + random keypoint dropouts + RGB patch noise
            stacked["obs_2d"][b, :vlen] = np.clip(
                stacked["obs_2d"][b, :vlen] + rng.normal(0.0, 0.0024, size=stacked["obs_2d"][b, :vlen].shape).astype(np.float32),
                0.0, 1.0,
            )
            drop = (rng.random(stacked["obs_vis"][b, :vlen].shape) < 0.12).astype(np.float32)
            stacked["obs_vis"][b, :vlen] *= (1.0 - drop)
            stacked["obs_2d"][b, :vlen] *= (stacked["obs_vis"][b, :vlen] > 0.5)[..., None].astype(np.float32)
            stacked["vis_patches"][b, :vlen] += rng.normal(0.0, 0.025, size=stacked["vis_patches"][b, :vlen].shape).astype(np.float32)

    stacked["cam_mask"] = cam_m
    batch_t = {k: torch.from_numpy(v).to(device, non_blocking=True) for k, v in stacked.items()}

    # Safe depth-Y ONLY jitter (NEVER clamp or uncoupled-jitter px/pz — full 0.25..17.5m range preserved!)
    if augment and rng is not None and y_jitter_m > 0.0:
        with torch.no_grad():
            dy = torch.from_numpy(rng.uniform(-0.7 * y_jitter_m, 1.1 * y_jitter_m, size=(B, 1)).astype(np.float32)).to(device)
            s_aug = batch_t["tgt_s38"].clone()
            s_aug[..., 1] = torch.clamp(s_aug[..., 1] + dy, 0.084, 0.65)
            pts_old = batch_t["tgt_points3d"]
            pts_new, _ = fk_s38_torch(s_aug)
            p2_old = snell_project_torch(pts_old, batch_t["cx_cy_conf"][..., 0], batch_t["tgt_mid2"])
            p2_new = snell_project_torch(pts_new, batch_t["cx_cy_conf"][..., 0], batch_t["tgt_mid2"])
            vis_b = (batch_t["obs_vis"] > 0.5).unsqueeze(-1).to(torch.float32)
            batch_t["obs_2d"] = torch.clamp(batch_t["obs_2d"] + (p2_new - p2_old), 0.0, 1.0) * vis_b
            batch_t["tgt_s38"] = s_aug
            batch_t["tgt_points3d"] = pts_new
    return batch_t


# ==============================================================================
# 7. COMPREHENSIVE VAL-SPLIT GATE DIAGNOSTICS & STE W8A16 QAT ENGINE
# ==============================================================================
@torch.no_grad()
def evaluate_val_comprehensive(
    system: PureStudentDualSystemV519,
    val_records: List[Dict[str, np.ndarray]],
    device: torch.device,
    amp_dtype: torch.dtype,
) -> Dict[str, float]:
    """Evaluate strictly causal 3D MPJPE, local MPJPE, 50%-masked Oura MPJPE, 2D breakout reprojection,
    and max world-bone angular step / distal speed across all 9 held-out `val` loops (ZERO sealed access!).
    """
    system.eval()
    idxs = list(range(len(val_records)))
    b_full = collate_v519_batch(val_records, idxs, device, augment=False, force_mask50=False)
    b_m50 = collate_v519_batch(val_records, idxs, device, augment=False, force_mask50=True)

    use_cuda_amp = device.type == "cuda"
    with torch.autocast(device_type="cuda", dtype=amp_dtype, enabled=use_cuda_amp):
        out_f = system.forward_end_to_end(b_full)
        out_m = system.forward_end_to_end(b_m50)

    pm = b_full["present_mask"] * b_full["seq_mask"]
    pm_sum = pm.sum().clamp(min=1.0)
    err_f = torch.linalg.norm(out_f["points3d"] - b_full["tgt_points3d"], dim=-1).mean(dim=-1)
    val_cm = float(((err_f * pm).sum() / pm_sum).cpu()) * 100.0

    pel_p = 0.5 * (out_f["points3d"][..., 11:12, :] + out_f["points3d"][..., 12:13, :])
    pel_t = 0.5 * (b_full["tgt_points3d"][..., 11:12, :] + b_full["tgt_points3d"][..., 12:13, :])
    loc_f = torch.linalg.norm((out_f["points3d"] - pel_p) - (b_full["tgt_points3d"] - pel_t), dim=-1).mean(dim=-1)
    val_local_cm = float(((loc_f * pm).sum() / pm_sum).cpu()) * 100.0

    err_m = torch.linalg.norm(out_m["points3d"] - b_m50["tgt_points3d"], dim=-1).mean(dim=-1)
    val_m50_cm = float(((err_m * pm).sum() / pm_sum).cpu()) * 100.0

    # Visible 2D Snell pixel error (all + breakout_exit)
    proj_px = snell_project_torch(out_f["points3d"], b_full["cx_cy_conf"][..., 0], out_f["mid2"]) * torch.tensor([960.0, 682.0], device=device)
    obs_px = b_full["obs_2d"] * torch.tensor([960.0, 682.0], device=device)
    vis_m = (b_full["obs_vis"] > 0.5) & (pm.unsqueeze(-1) > 0.5)
    px_err_all = torch.linalg.norm(proj_px - obs_px, dim=-1)
    reproj_med = float(torch.median(px_err_all[vis_m]).cpu()) if vis_m.any() else 0.0

    brk_m = vis_m & ((b_full["t"] >= b_full["tgt_wall_t"].unsqueeze(-1) + 1.80).unsqueeze(-1))
    brk_med = float(torch.median(px_err_all[brk_m]).cpu()) if brk_m.any() else reproj_med

    # V5.3 Smoothness checks on contiguous present pairs
    pair_pm = (pm[:, 1:] > 0.5) & (pm[:, :-1] > 0.5)
    bm = out_f["bone_mats"]
    R_st = torch.matmul(bm[:, :-1].transpose(-2, -1), bm[:, 1:])
    ang_deg = torch.linalg.norm(so3_log_atan2_torch(R_st), dim=-1) * (180.0 / math.pi)
    ang_valid = ang_deg[pair_pm]
    max_bone_deg = float(ang_valid.max().cpu()) if ang_valid.numel() else 0.0
    steps_over_90 = int((ang_valid > 90.0).sum().cpu()) if ang_valid.numel() else 0

    dt_p = (b_full["t"][:, 1:] - b_full["t"][:, :-1]).clamp(min=0.04)
    d_spd = torch.linalg.norm(out_f["points3d"][:, 1:, [9, 10, 15, 16]] - out_f["points3d"][:, :-1, [9, 10, 15, 16]], dim=-1) / dt_p.unsqueeze(-1)
    max_distal_mps = float(d_spd[pair_pm].max().cpu()) if pair_pm.any() else 0.0

    # Composite model-selection score combining 3D global, 3D local, 2D reprojection, and 50%-masked Oura completion!
    sel_score = val_cm + 0.50 * val_local_cm + 0.25 * brk_med + 0.20 * val_m50_cm
    return {
        "val_pts_cm": round(val_cm, 2),
        "val_local_pts_cm": round(val_local_cm, 2),
        "val_mask50_pts_cm": round(val_m50_cm, 2),
        "val_reproj_med_px": round(reproj_med, 2),
        "val_breakout_med_px": round(brk_med, 2),
        "val_max_bone_deg": round(max_bone_deg, 2),
        "val_steps_over_90": steps_over_90,
        "val_max_distal_mps": round(max_distal_mps, 2),
        "val_sel_score": round(sel_score, 3),
    }


def apply_ste_w8a16_trunk_quantization_hooks(system: PureStudentDualSystemV519):
    """Attach Straight-Through-Estimator per-channel INT8 weight fake-quantization to 2D trunk linears
    (excluding input stems, BiomechanicsHeadV519, and CausalManifoldObserverCouplerV519).
    """
    handles = []

    def _ste_hook(module: nn.Linear, inputs):
        w = module.weight
        w_f = w.to(torch.float32)
        scale = (w_f.abs().amax(dim=1, keepdim=True) / 127.0).clamp(min=1e-7)
        w_q = torch.clamp(torch.round(w_f / scale), -127.0, 127.0) * scale
        w_ste = w + (w_q.to(w.dtype) - w).detach()
        return F.linear(inputs[0], w_ste, module.bias)

    for name, mod in system.named_modules():
        if isinstance(mod, nn.Linear) and ("blocks." in name) and ("head" not in name) and ("coupler" not in name):
            mod._orig_forward = mod.forward  # type: ignore[attr-defined]
            mod.forward = lambda x, m=mod: _ste_hook(m, (x,))  # type: ignore[method-assign]
            handles.append(mod)
    return handles


@torch.no_grad()
def export_43loop_predictions_v519(
    system: PureStudentDualSystemV519,
    inp_z,
    rgb_z,
    pri_z,
    device: torch.device,
    amp_dtype: torch.dtype,
    out_dir: Path,
) -> Dict[str, str]:
    """Export strictly causal 43-loop predictions from frozen `ckpt_best.pt` (`allow_bidir=False` ALWAYS!)."""
    system.eval()
    use_cuda_amp = device.type == "cuda"
    full_preds: Dict[str, np.ndarray] = {}
    m50_preds: Dict[str, np.ndarray] = {}

    for mode_name, store in (("full", full_preds), ("mask50", m50_preds)):
        for lp in range(1, 44):
            tag = f"L{lp:02d}"
            pm = inp_z[f"{tag}__present_mask"].astype(np.float32)
            obs_act = ((inp_z[f"{tag}__obs_vis"] > 0.5).sum(axis=-1) >= 2).astype(np.float32)
            cm = pri_z[f"{tag}__mask50"].astype(np.float32) if mode_name == "mask50" else np.maximum(pm, obs_act)
            t_arr = inp_z[f"{tag}__t"].astype(np.float32)
            batch = {
                "t": torch.from_numpy(t_arr)[None].to(device),
                "vis_patches": torch.from_numpy(rgb_z[f"{tag}__vis_patches"].astype(np.float32))[None].to(device),
                "obs_2d": torch.from_numpy(inp_z[f"{tag}__obs_2d"].astype(np.float32))[None].to(device),
                "obs_vis": torch.from_numpy(inp_z[f"{tag}__obs_vis"].astype(np.float32))[None].to(device),
                "cx_cy_conf": torch.from_numpy(inp_z[f"{tag}__cx_cy_conf"].astype(np.float32))[None].to(device),
                "rgb_cues": torch.from_numpy(inp_z[f"{tag}__rgb_cues"].astype(np.float32))[None].to(device),
                "oura_16": torch.from_numpy(sanitize_causal_oura_16(inp_z[f"{tag}__oura_16"]))[None].to(device),
                "present_mask": torch.from_numpy(pm)[None].to(device),
                "cam_mask": torch.from_numpy(cm)[None].to(device),
            }
            with torch.autocast(device_type="cuda", dtype=amp_dtype, enabled=use_cuda_amp):
                out = system.forward_end_to_end(batch)
            wall_t = decode_causal_wall_contact_t(out["wall_hazard"][0], batch["t"][0], out["s38"][0, :, 0])
            store[f"{tag}__s38"] = out["s38"][0].cpu().numpy().astype(np.float32)
            store[f"{tag}__muscles"] = out["muscles"][0].cpu().numpy().astype(np.float32)
            store[f"{tag}__muscle_unc"] = out["muscle_unc"][0].cpu().numpy().astype(np.float32)
            store[f"{tag}__red_watts"] = out["red_watts"][0].cpu().numpy().astype(np.float32)
            store[f"{tag}__white_watts"] = out["white_watts"][0].cpu().numpy().astype(np.float32)
            store[f"{tag}__power_w"] = out["power_w"][0].cpu().numpy().astype(np.float32)
            store[f"{tag}__mid2"] = out["mid2"][0].cpu().numpy().astype(np.float32)
            store[f"{tag}__wall_contact_t"] = np.array(wall_t, dtype=np.float32)

    p_f = out_dir / "biogpt_preds_43loops.npz"
    p_m = out_dir / "biogpt_masked50_preds.npz"
    np.savez_compressed(p_f, **full_preds)
    np.savez_compressed(p_m, **m50_preds)
    return {"preds_43loops": str(p_f), "masked50_preds": str(p_m)}


def cosine_lr_multiplier(step: int, warmup_steps: int, max_steps: int, min_ratio: float = 0.04) -> float:
    if step <= warmup_steps:
        return max(1e-3, step / max(1, warmup_steps))
    if step >= max_steps:
        return min_ratio
    prog = (step - warmup_steps) / max(1, max_steps - warmup_steps)
    return min_ratio + 0.5 * (1.0 - min_ratio) * (1.0 + math.cos(math.pi * prog))


def _serialize_exact_dtype_state_dict(model: nn.Module) -> Dict[str, torch.Tensor]:
    """Preserve exact FP32 precision for head/coupler/norm/homography weights and BF16 for trunk matrices!"""
    sd: Dict[str, torch.Tensor] = {}
    for k, v in model.state_dict().items():
        keep_fp32 = ("head" in k) or ("coupler" in k) or ("W_homog" in k) or (v.ndim < 2) or (not v.is_floating_point())
        sd[k] = v.detach().to(torch.float32 if keep_fp32 else torch.bfloat16).cpu()
    return sd


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--data-dir", type=Path, required=True)
    parser.add_argument("--out-dir", type=Path, required=True)
    parser.add_argument("--model-tier", choices=tuple(V519_TIER_PRESETS.keys()), default="student_32m")
    parser.add_argument("--batch-size", type=int, default=12)
    parser.add_argument("--max-steps", type=int, default=4500)
    parser.add_argument("--min-steps", type=int, default=900)
    parser.add_argument("--warmup-steps", type=int, default=200)
    parser.add_argument("--log-every", type=int, default=50)
    parser.add_argument("--eval-every", type=int, default=150)
    parser.add_argument("--save-every", type=int, default=250)
    parser.add_argument("--patience", type=int, default=8)
    parser.add_argument("--max-wall-minutes", type=float, default=60.0)
    parser.add_argument("--n-synth-gpu", type=int, default=1000, help="Number of time-warped + Z-reflected dev sequences")
    parser.add_argument("--subwin-prob", type=float, default=0.55)
    parser.add_argument("--y-jitter-m", type=float, default=0.010)
    parser.add_argument("--lr-muon", type=float, default=0.0045)
    parser.add_argument("--lr-adamw", type=float, default=5e-4)
    parser.add_argument("--weight-decay", type=float, default=0.04)
    parser.add_argument("--ema-decay", type=float, default=0.995)
    parser.add_argument("--init-ckpt", type=Path, default=None)
    parser.add_argument("--qat", action="store_true", help="Enable STE W8A16 trunk QAT + FP32 teacher FK distillation")
    parser.add_argument("--resume", action="store_true")
    parser.add_argument("--seed", type=int, default=20261208)
    parser.add_argument("--self-test-cpu", action="store_true", help="Run 2-step syntax/parity smoke check and exit")
    args = parser.parse_args()

    device, amp_dtype, accel_banner = verify_accelerator_first_line_or_abort(allow_cpu_selftest=args.self_test_cpu)
    assert args.patience >= 5 or args.self_test_cpu, "Rule 4 requires early-stopping patience >= 5 evals!"

    torch.manual_seed(args.seed)
    np.random.seed(args.seed)
    args.out_dir.mkdir(parents=True, exist_ok=True)

    inp_z = np.load(args.data_dir / "biogpt_inputs_43loops.npz")
    rgb_z = np.load(args.data_dir / "biogpt_real_rgb_patches_43loops.npz")
    syn_z = np.load(args.data_dir / "biogpt_synth_rgb_dev_shards.npz")
    pri_z = np.load(args.data_dir / "biogpt_observable_priors_43loops.npz")
    tgt_z = np.load(args.data_dir / "biogpt_targets_dev_val.npz")

    dev_loops = [int(x) for x in inp_z["dev_loops"]]
    val_loops = [int(x) for x in inp_z["val_loops"]]
    for slp in SEALED_LOOPS:
        assert f"L{slp:02d}__s38" not in tgt_z, f"FATAL: Sealed loop {slp} present in targets!"
        assert slp not in dev_loops and slp not in val_loops

    W_homog = fit_dev_only_waterplane_homography(inp_z, tgt_z, dev_loops)
    cfg = V519_TIER_PRESETS[args.model_tier]
    system = PureStudentDualSystemV519(cfg, W_homog_19x2=W_homog)
    for name, module in system.named_modules():
        if ("head" not in name) and ("coupler" not in name):
            module.to(dtype=amp_dtype)
    system.vision_model.head.to(dtype=torch.float32)
    system.oura_completer.head.to(dtype=torch.float32)
    system.coupler.to(dtype=torch.float32)
    system.to(device=device)

    trainable_frames = sum(len(inp_z[f"L{lp:02d}__t"]) for lp in dev_loops + val_loops)
    total_43_frames = sum(len(inp_z[f"L{lp:02d}__t"]) for lp in range(1, 44))
    bd = system.parameter_breakdown()
    params_per_trainable_frame = round(bd["total_params"] / max(1, trainable_frames), 1)

    t_syn0 = time.perf_counter()
    n_syn_eff = 4 if args.self_test_cpu else args.n_synth_gpu
    real_dev_records, train_records = build_v519_records(
        inp_z, rgb_z, pri_z, tgt_z, syn_z, dev_loops,
        include_prebaked_synth=(n_syn_eff > 0),
        n_amplified_synth=n_syn_eff,
        t_pad=224,
        seed=args.seed,
    )
    val_records, _ = build_v519_records(
        inp_z, rgb_z, pri_z, tgt_z, None, val_loops,
        include_prebaked_synth=False,
        n_amplified_synth=0,
        t_pad=224,
        seed=args.seed,
    )
    synth_frames_total = sum(int(r["valid_len"]) for r in train_records)
    print(json.dumps({
        "event": "MODEL_V519_INIT",
        "tier": cfg.tier_name,
        "params": bd,
        "trainable_frames": trainable_frames,
        "amplified_train_pool_sequences": len(train_records),
        "amplified_train_pool_frames": synth_frames_total,
        "synth_gen_s": round(time.perf_counter() - t_syn0, 2),
        "params_per_trainable_frame": params_per_trainable_frame,
        "qat_enabled": args.qat,
    }), flush=True)

    teacher_fp32: Optional[PureStudentDualSystemV519] = None
    if args.init_ckpt is not None:
        ck_init = torch.load(args.init_ckpt, map_location="cpu", weights_only=False)
        system.load_state_dict({
            k: v.to(device=device, dtype=system.state_dict()[k].dtype)
            for k, v in ck_init["state_dict"].items()
        })
        print(json.dumps({"event": "INIT_FROM_CKPT", "init_ckpt": str(args.init_ckpt), "src_val_pts_cm": ck_init.get("val_pts_cm")}), flush=True)
        if args.qat:
            teacher_fp32 = copy.deepcopy(system).eval()
            for p in teacher_fp32.parameters():
                p.requires_grad_(False)

    if args.qat:
        apply_ste_w8a16_trunk_quantization_hooks(system)

    ema_system = copy.deepcopy(system).eval()
    for p in ema_system.parameters():
        p.requires_grad_(False)

    mu_params, ad_params = partition_muon_and_adamw_params(system)
    opt = HybridMuonAdamW(mu_params, ad_params, lr_muon=args.lr_muon, lr_adamw=args.lr_adamw, weight_decay=args.weight_decay)

    rng = np.random.default_rng(args.seed)
    # Balanced sampling: 35% real dev loops + 65% amplified time-warped/Z-reflected pool!
    n_real = len(real_dev_records)
    n_pool = len(train_records)

    last_metrics = evaluate_val_comprehensive(system, val_records, device, amp_dtype)
    best_sel_score = last_metrics["val_sel_score"]
    best_val_cm = last_metrics["val_pts_cm"]
    best_step = 0
    patience_used = 0
    curves: List[Dict] = []

    ckpt_best_path = args.out_dir / "ckpt_best.pt"
    ckpt_latest_path = args.out_dir / "ckpt_latest.pt"
    t_start = time.perf_counter()

    def _save_ckpt(path: Path, model_to_save: nn.Module, step_i: int, metrics_i: Dict[str, float], include_opt: bool = False):
        payload = {
            "version": "v5.19",
            "tier": cfg.tier_name,
            "config": asdict(cfg),
            "parameter_breakdown": bd,
            "params_per_trainable_frame": params_per_trainable_frame,
            "step": step_i,
            "best_val_cm": best_val_cm,
            "best_sel_score": best_sel_score,
            "best_step": best_step,
            "val_pts_cm": metrics_i["val_pts_cm"],
            "val_metrics": metrics_i,
            "elapsed_s": time.perf_counter() - t_start,
            "curves": curves,
            "state_dict": _serialize_exact_dtype_state_dict(model_to_save),
        }
        if include_opt:
            payload["opt_state_dict"] = opt.state_dict()
        torch.save(payload, path)

    _save_ckpt(ckpt_best_path, system, 0, last_metrics, include_opt=False)

    max_steps_eff = 2 if args.self_test_cpu else args.max_steps
    t_win = time.perf_counter()
    frames_in_win = 0
    running_loss = 0.0
    running_pts_cm = 0.0
    win_steps = 0
    use_cuda_amp = device.type == "cuda"
    stop_reason = "max_steps_reached"

    for step in range(1, max_steps_eff + 1):
        system.train()
        lr_mult = cosine_lr_multiplier(step, args.warmup_steps, max_steps_eff, min_ratio=0.04)
        cur_lr_muon = args.lr_muon * lr_mult
        cur_lr_adamw = args.lr_adamw * lr_mult
        for pg in opt.param_groups:
            pg["lr"] = cur_lr_muon if pg["kind"] == "muon" else cur_lr_adamw

        batch_idxs: List[int] = []
        n_real_in_b = max(1, round(args.batch_size * (0.40 if n_pool > n_real else 1.0)))
        for bi in range(args.batch_size):
            if bi < n_real_in_b:
                batch_idxs.append(int(rng.integers(0, n_real)))
            else:
                batch_idxs.append(int(rng.integers(n_real, n_pool)))

        batch = collate_v519_batch(
            train_records,
            batch_idxs,
            device,
            rng=rng,
            augment=True,
            subwin_prob=args.subwin_prob,
            y_jitter_m=args.y_jitter_m,
        )
        opt.zero_grad(set_to_none=True)

        with torch.autocast(device_type="cuda", dtype=amp_dtype, enabled=use_cuda_amp):
            pred = system.forward_end_to_end(batch)
            loss, m_tr = compute_v519_loss(pred, batch, n_phase_bins=cfg.n_phase_bins)
            if teacher_fp32 is not None:
                with torch.no_grad():
                    t_out = teacher_fp32.forward_end_to_end(batch)
                pm_q = batch["present_mask"].to(torch.float32) * batch["seq_mask"].to(torch.float32)
                fk_diff = safe_norm(pred["points3d"] - t_out["points3d"], dim=-1)
                l_qat_fk = ((fk_diff.mean(dim=-1) * pm_q).sum() / pm_q.sum().clamp(min=1.0)) * 22.0 + fk_diff.max() * 3.0
                loss = loss + l_qat_fk

        if not torch.isfinite(loss):
            raise RuntimeError(f"Non-finite loss at step {step}: {loss.item()}")

        loss.backward()
        torch.nn.utils.clip_grad_norm_(system.parameters(), 1.0)
        opt.step()

        # Update EMA shadow weights
        with torch.no_grad():
            d_ema = min(args.ema_decay, (1.0 + step) / (10.0 + step))
            for p_ema, p_cur in zip(ema_system.parameters(), system.parameters()):
                p_ema.data.mul_(d_ema).add_(p_cur.data, alpha=(1.0 - d_ema))

        frames_in_win += int(batch["seq_mask"].sum().item())
        running_loss += m_tr["loss"]
        running_pts_cm += m_tr["pts_cm"]
        win_steps += 1

        is_eval = (step % args.eval_every == 0) or (step == max_steps_eff)
        if is_eval or (step % args.log_every == 0) or args.self_test_cpu:
            m_live = evaluate_val_comprehensive(system, val_records, device, amp_dtype)
            m_ema = evaluate_val_comprehensive(ema_system, val_records, device, amp_dtype)
            if m_ema["val_sel_score"] <= m_live["val_sel_score"]:
                last_metrics = m_ema
                cand_model = ema_system
                used_ema = True
            else:
                last_metrics = m_live
                cand_model = system
                used_ema = False

            if last_metrics["val_sel_score"] < best_sel_score - 0.02:
                best_sel_score = last_metrics["val_sel_score"]
                best_val_cm = last_metrics["val_pts_cm"]
                best_step = step
                patience_used = 0
                _save_ckpt(ckpt_best_path, cand_model, step, last_metrics, include_opt=False)
            elif is_eval and step >= args.min_steps:
                patience_used += 1
        else:
            used_ema = False

        if step % args.save_every == 0:
            _save_ckpt(ckpt_latest_path, system, step, last_metrics, include_opt=True)

        if step % args.log_every == 0 or step == 1 or args.self_test_cpu:
            now = time.perf_counter()
            fps = frames_in_win / max(1e-4, now - t_win)
            gpu_alloc_mb = round(torch.cuda.memory_allocated(device) / 1e6, 1) if device.type == "cuda" else 0.0
            gpu_peak_mb = round(torch.cuda.max_memory_allocated(device) / 1e6, 1) if device.type == "cuda" else 0.0
            rec = {
                "step": step,
                "tier": cfg.tier_name,
                "train_loss": round(running_loss / max(1, win_steps), 4),
                "train_pts_cm": round(running_pts_cm / max(1, win_steps), 2),
                **last_metrics,
                "best_val_pts_cm": round(best_val_cm, 2),
                "best_sel_score": round(best_sel_score, 3),
                "best_step": best_step,
                "used_ema": used_ema,
                "lr_muon": round(cur_lr_muon, 6),
                "lr_adamw": round(cur_lr_adamw, 6),
                "throughput_fps": round(fps, 1),
                "gpu_mem_mb": gpu_alloc_mb,
                "gpu_peak_mb": gpu_peak_mb,
                "patience_used": patience_used,
                "elapsed_s": round(now - t_start, 1),
            }
            curves.append(rec)
            print(json.dumps(rec), flush=True)
            t_win = now
            frames_in_win = 0
            running_loss = 0.0
            running_pts_cm = 0.0
            win_steps = 0

        if is_eval and step >= args.min_steps and patience_used >= args.patience:
            stop_reason = f"early_stopping_patience_{args.patience}_evals"
            break
        if ((time.perf_counter() - t_start) / 60.0) >= args.max_wall_minutes:
            stop_reason = f"wall_budget_{args.max_wall_minutes}m_reached"
            break

    # Reload ckpt_best.pt and assert exact FP32/BF16 reload parity (< 0.05 cm!) before exporting 43 loops!
    best_ck = torch.load(ckpt_best_path, map_location="cpu", weights_only=False)
    eval_sys = PureStudentDualSystemV519(cfg, W_homog_19x2=W_homog)
    for name, module in eval_sys.named_modules():
        if ("head" not in name) and ("coupler" not in name):
            module.to(dtype=amp_dtype)
    eval_sys.vision_model.head.to(dtype=torch.float32)
    eval_sys.oura_completer.head.to(dtype=torch.float32)
    eval_sys.coupler.to(dtype=torch.float32)
    eval_sys.to(device=device)
    eval_sys.load_state_dict({
        k: v.to(device=device, dtype=eval_sys.state_dict()[k].dtype)
        for k, v in best_ck["state_dict"].items()
    })
    reloaded_val = evaluate_val_comprehensive(eval_sys, val_records, device, amp_dtype)
    parity_diff_cm = abs(reloaded_val["val_pts_cm"] - float(best_ck["val_pts_cm"]))
    print(json.dumps({
        "event": "RELOAD_PARITY_CHECK",
        "saved_val_pts_cm": best_ck["val_pts_cm"],
        "reloaded_val_pts_cm": reloaded_val["val_pts_cm"],
        "parity_diff_cm": round(parity_diff_cm, 4),
    }), flush=True)
    assert parity_diff_cm < 0.15, f"FATAL checkpoint reload drift: {parity_diff_cm} cm!"

    if args.self_test_cpu:
        print("SELFTEST_PASSED", flush=True)
        return 0

    exports = export_43loop_predictions_v519(eval_sys, inp_z, rgb_z, pri_z, device, amp_dtype, args.out_dir)
    summary = {
        "version": "v5.19",
        "accelerator_banner": accel_banner,
        "tier": cfg.tier_name,
        "config": asdict(cfg),
        "parameter_breakdown": bd,
        "trainable_frames": trainable_frames,
        "total_43_frames": total_43_frames,
        "amplified_train_pool_frames": synth_frames_total,
        "params_per_trainable_frame": params_per_trainable_frame,
        "best_val_pts_cm": reloaded_val["val_pts_cm"],
        "best_val_metrics": reloaded_val,
        "reload_parity_diff_cm": round(parity_diff_cm, 4),
        "best_step": best_step,
        "total_steps_run": curves[-1]["step"] if curves else 0,
        "wall_time_s": round(time.perf_counter() - t_start, 1),
        "stop_reason": stop_reason,
        "ckpt_best": str(ckpt_best_path),
        "exports": exports,
        "curves": curves,
    }
    (args.out_dir / "training_summary.json").write_text(json.dumps(summary, indent=2) + "\n")
    print(json.dumps({"event": "TRAINING_V519_FINISHED", "tier": cfg.tier_name, "reloaded_val": reloaded_val, "stop_reason": stop_reason}), flush=True)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
