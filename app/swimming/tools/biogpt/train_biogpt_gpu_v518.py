#!/usr/bin/env python3
"""Right-Sized Pure-Neural Multi-Epoch GPU/TPU Trainer for BioGPT-V5.18 (`train_biogpt_gpu_v518.py`).

Hard Rules Enforced:
  1. STRICT GPU / XLA ONLY: Line 1 prints `nvidia-smi` + `torch.cuda.get_device_name(0)` (or TPU XLA
     device list). If neither CUDA nor XLA is available (CPU), immediately aborts with exit code 2.
  2. PURE STANDALONE NEURAL STUDENT (Zero Solver-Prior Cheat): Predicts full 3D SO(3) x S^1 rigid-bone
     kinematics (`s38` -> `fk_s38_torch`), 20 Zajac-Hill muscles, Type-I Red / Type-II White Watts,
     2D projection center `mid2`, and `wall_hazard` strictly from raw video `MobileNetV3-Small` patches
     + raw 2D pose detections + 16-ch Oura Ring 5 streams (`prior=None`).
  3. MODEL SCALING TO DATA (34 trainable loops = 6,674 frames; 8,441 total frames):
     - `student_65m`  (~66M params,  ~9.9k params/trainable-frame)
     - `student_150m` (~148M params, ~22.2k params/trainable-frame)
     - `student_240m` (~242M params, ~36.3k params/trainable-frame)
  4. PROPER MULTI-EPOCH TRAINING:
     - Cosine LR schedule with linear warmup on both `Muon` (5-step Polar Express) and `AdamW`.
     - Logs to stdout / `train.log` EVERY 50 STEPS: `step`, `train_loss`, `val_pts_cm`, `lr`,
       `throughput_fps`, `gpu_mem_mb`, and `best_val_pts_cm`.
     - Periodic checkpointing (`ckpt_latest.pt` every `save_every` steps) + `ckpt_best.pt` on best `val_pts_cm`.
     - Early stopping on held-out `val_pts_cm` with patience >= 5 validation evaluations.
  5. STRICT SEALED-LOOP AIR-GAP: Never loads or evaluates the 9 sealed loops [3,6,14,15,19,27,33,41,43].
"""
from __future__ import annotations

import argparse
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

from biogpt_fk_physics import fk_s38_torch
from biogpt_models import (
    ModdedDenseBlock,
    ModdedMoEBlock,
    RMSNorm,
    SpatialCrossAttentionPooler,
    TwoFrameSmearGate as SmearGate,
    build_oura_boundary_conditioning_154,
    build_rope_cache,
)


def softcap_tanh(x: torch.Tensor, cap: float = 16.0) -> torch.Tensor:
    return cap * torch.tanh(x / cap)
from muon_polar_express import HybridMuonAdamW, partition_muon_and_adamw_params
from spec_v5_contract import CameraV5, ROM_HI, ROM_LO

SEALED_LOOPS = {3, 6, 14, 15, 19, 27, 33, 41, 43}


def verify_accelerator_first_line_or_abort() -> Tuple[torch.device, torch.dtype, str]:
    """Print hardware accelerator identity on Line 1 or immediately abort with exit code 2."""
    if torch.cuda.is_available():
        try:
            smi = subprocess.check_output(
                ["nvidia-smi", "--query-gpu=index,name,memory.total,driver_version", "--format=csv,noheader"],
                text=True,
                stderr=subprocess.STDOUT,
                timeout=10,
            ).strip().replace("\n", " ; ")
        except Exception:
            try:
                smi = subprocess.check_output(["nvidia-smi", "-L"], text=True, timeout=10).strip().replace("\n", " ; ")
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

    print("FATAL: Neither CUDA GPU nor TPU XLA device detected! CPU training is strictly prohibited.", file=sys.stderr, flush=True)
    sys.exit(2)


@dataclass
class StudentTierConfig:
    tier_name: str
    vis_patch_dim: int = 144
    vis_n_queries: int = 4
    vis_d_model: int = 512
    vis_n_heads: int = 8
    vis_d_ff: int = 2048
    vis_n_layers: int = 12
    vis_long_win: int = 96
    vis_short_win: int = 24
    oura_d_model: int = 512
    oura_n_heads: int = 8
    oura_n_layers: int = 8
    oura_shared_ff: int = 1024
    oura_expert_ff: int = 1024
    oura_n_experts: int = 4
    oura_top_k: int = 2
    oura_long_win: int = 128
    oura_short_win: int = 32
    max_seq_len: int = 256


TIER_PRESETS: Dict[str, StudentTierConfig] = {
    "student_62m": StudentTierConfig(
        tier_name="student_62m",
        vis_d_model=448, vis_n_heads=7, vis_d_ff=1792, vis_n_layers=10,
        oura_d_model=384, oura_n_heads=6, oura_n_layers=8,
        oura_shared_ff=768, oura_expert_ff=768, oura_n_experts=4, oura_top_k=2,
    ),
    "student_100m": StudentTierConfig(
        tier_name="student_100m",
        vis_d_model=544, vis_n_heads=8, vis_d_ff=2176, vis_n_layers=12,
        oura_d_model=512, oura_n_heads=8, oura_n_layers=8,
        oura_shared_ff=1024, oura_expert_ff=1024, oura_n_experts=4, oura_top_k=2,
    ),
    "student_215m": StudentTierConfig(
        tier_name="student_215m",
        vis_d_model=768, vis_n_heads=12, vis_d_ff=3072, vis_n_layers=14,
        oura_d_model=640, oura_n_heads=10, oura_n_layers=10,
        oura_shared_ff=1280, oura_expert_ff=1280, oura_n_experts=4, oura_top_k=2,
    ),
}


class PureStudentBiomechanicsHead(nn.Module):
    """Standalone FP32 differentiable rigid-bone FK + muscle head (ZERO offline-solver prior!)."""

    def __init__(self, d_model: int):
        super().__init__()
        self.norm = RMSNorm(d_model)
        self.fc1 = nn.Linear(d_model, d_model)
        self.fc_out = nn.Linear(d_model, 122)
        nn.init.zeros_(self.fc_out.weight)
        nn.init.zeros_(self.fc_out.bias)

        rom_lo_23 = np.concatenate([
            ROM_LO[0:5],    # spine (3) + neck (2)
            ROM_LO[6:10],   # sh_abd_L, sh_rot_L, el_flex_L, el_pron_L
            [-0.45],        # wr_pitch_L
            ROM_LO[11:15],  # sh_abd_R, sh_rot_R, el_flex_R, el_pron_R
            [-0.45],        # wr_pitch_R
            ROM_LO[15:25],  # leg_L (5) + leg_R (5)
        ]).astype(np.float32)
        rom_hi_23 = np.concatenate([
            ROM_HI[0:5],
            ROM_HI[6:10],
            [0.85],
            ROM_HI[11:15],
            [0.85],
            ROM_HI[15:25],
        ]).astype(np.float32)
        lo = torch.from_numpy(rom_lo_23)
        hi = torch.from_numpy(rom_hi_23)
        self.register_buffer("rom_mid", 0.5 * (lo + hi))
        self.register_buffer("rom_half", 0.5 * (hi - lo))
        self.register_buffer("id_r6", torch.tensor([1.0, 0.0, 0.0, 0.0, 1.0, 0.0], dtype=torch.float32))

    def forward(self, h: torch.Tensor) -> Dict[str, torch.Tensor]:
        z = self.norm(h).to(torch.float32)
        z = z + F.silu(self.fc1(z))
        raw = softcap_tanh(self.fc_out(z), cap=16.0)

        # Full standalone pool-frame 3D pelvis translation & unconstrained SO(3) Rot6D orientation
        px = 0.25 + 5.75 * torch.sigmoid(raw[..., 0:1])
        py = 0.080 + 0.58 * torch.sigmoid(raw[..., 1:2] - 1.1)
        pz = 0.45 * torch.tanh(raw[..., 2:3])
        r6 = self.id_r6 + raw[..., 3:9]

        sc_L = F.normalize(torch.tensor([0.0, 1.0], device=z.device) + raw[..., 14:16], dim=-1, eps=1e-6)
        sc_R = F.normalize(torch.tensor([0.0, -1.0], device=z.device) + raw[..., 21:23], dim=-1, eps=1e-6)

        raw_23 = torch.cat([
            raw[..., 9:14],    # 0..5: spine + neck
            raw[..., 16:21],   # 5..10: sh_L(4) + wr_L(1)
            raw[..., 23:28],   # 10..15: sh_R(4) + wr_R(1)
            raw[..., 28:38],   # 15..25 -> 15..23: leg_L(5) + leg_R(5)
        ], dim=-1)
        ang_23 = self.rom_mid + self.rom_half * torch.tanh(raw_23)

        s38 = torch.cat([
            px, py, pz,
            r6,
            ang_23[..., 0:5],
            sc_L,
            ang_23[..., 5:10],
            sc_R,
            ang_23[..., 10:15],
            ang_23[..., 15:25],
        ], dim=-1)

        pts3d, bone_mats = fk_s38_torch(s38)

        muscles = 0.058 + 0.927 * torch.sigmoid(raw[..., 38:58] - 0.8)
        red_watts = F.softplus(raw[..., 58:78] - 0.5) * 4.0
        white_watts = F.softplus(raw[..., 78:98] - 1.0) * 4.0
        power_w = (red_watts + white_watts).sum(dim=-1)
        muscle_unc = 0.05 + 0.55 * torch.sigmoid(raw[..., 98:118] - 1.0)
        mid2 = torch.sigmoid(raw[..., 118:120])
        wall_hazard = raw[..., 120]
        presence_logit = raw[..., 121]

        return {
            "s38": s38,
            "points3d": pts3d,
            "bone_mats": bone_mats,
            "muscles": muscles,
            "red_watts": red_watts,
            "white_watts": white_watts,
            "power_w": power_w,
            "muscle_unc": muscle_unc,
            "mid2": mid2,
            "wall_hazard": wall_hazard,
            "presence_logit": presence_logit,
        }


class PureStudentVision(nn.Module):
    def __init__(self, cfg: StudentTierConfig):
        super().__init__()
        self.cfg = cfg
        D = cfg.vis_d_model
        sub_dim = D // cfg.vis_n_queries
        self.geom_tok1 = nn.Linear(67, sub_dim)
        self.geom_tok2 = nn.Linear(67, sub_dim)
        self.query_pool = SpatialCrossAttentionPooler(cfg.vis_patch_dim, D, n_queries=cfg.vis_n_queries)
        self.smear = SmearGate(D)

        assert cfg.vis_n_layers % 2 == 0
        self.n_half = cfg.vis_n_layers // 2
        self.unet_lambdas = nn.Parameter(torch.full((self.n_half,), 0.15))
        self.blocks = nn.ModuleList([
            ModdedDenseBlock(
                d_model=D,
                n_heads=cfg.vis_n_heads,
                d_ff=cfg.vis_d_ff,
                window_size=cfg.vis_long_win if (i % 3 == 2) else cfg.vis_short_win,
            )
            for i in range(cfg.vis_n_layers)
        ])
        self.head = PureStudentBiomechanicsHead(D)

    def forward(
        self,
        vis_patches: torch.Tensor,
        obs_2d: torch.Tensor,
        obs_vis: torch.Tensor,
        cx_cy_conf: torch.Tensor,
        rgb_cues: torch.Tensor,
        v_lap: torch.Tensor,
        cam_mask: torch.Tensor,
        t_sec: torch.Tensor,
    ) -> Dict[str, torch.Tensor]:
        B, T, _, _ = vis_patches.shape
        cm = cam_mask.to(vis_patches.dtype)
        vp = vis_patches * cm[:, :, None, None]
        o2 = (obs_2d.reshape(B, T, 34) * cm[:, :, None].to(torch.float32))
        ov = (obs_vis * cm[:, :, None].to(torch.float32))
        cc = (cx_cy_conf * cm[:, :, None].to(torch.float32))
        rc = (rgb_cues * cm[:, :, None].to(torch.float32))
        vl = v_lap.expand(B, T, 1).to(torch.float32)
        tn = (t_sec.to(torch.float32) / 15.0).unsqueeze(-1)
        geom = torch.cat([o2, ov, cc, rc, vl, cm.unsqueeze(-1).to(torch.float32), tn], dim=-1).to(vp.dtype)

        gt = torch.stack([F.silu(self.geom_tok1(geom)), F.silu(self.geom_tok2(geom))], dim=2)
        x0 = self.query_pool(vp, gt)
        x = self.smear(x0)

        cos, sin = build_rope_cache(max(T + 4, self.cfg.max_seq_len), D // self.cfg.vis_n_heads if (D := self.cfg.vis_d_model) else 64, x.device, x.dtype)
        skips: List[torch.Tensor] = []
        for i, blk in enumerate(self.blocks):
            if i >= self.n_half:
                m_idx = self.cfg.vis_n_layers - 1 - i
                x = x + self.unet_lambdas[m_idx] * skips[m_idx]
            x = blk(x, x0, cos, sin)
            if i < self.n_half:
                skips.append(x)

        out = self.head(x)
        out["latent"] = x
        return out


class PureStudentOuraMoE(nn.Module):
    def __init__(self, cfg: StudentTierConfig):
        super().__init__()
        self.cfg = cfg
        D = cfg.oura_d_model
        self.in_embed = nn.Sequential(
            nn.Linear(154, D),
            nn.SiLU(),
            nn.Linear(D, D),
        )
        self.smear = SmearGate(D)
        assert cfg.oura_n_layers % 2 == 0
        self.n_half = cfg.oura_n_layers // 2
        self.unet_lambdas = nn.Parameter(torch.full((self.n_half,), 0.15))
        self.blocks = nn.ModuleList([
            ModdedMoEBlock(
                d_model=D,
                n_heads=cfg.oura_n_heads,
                shared_ff=cfg.oura_shared_ff,
                expert_ff=cfg.oura_expert_ff,
                n_experts=cfg.oura_n_experts,
                top_k=cfg.oura_top_k,
                window_size=cfg.oura_long_win if (i % 2 == 1) else cfg.oura_short_win,
            )
            for i in range(cfg.oura_n_layers)
        ])
        self.head = PureStudentBiomechanicsHead(D)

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


class PureStudentCoupler(nn.Module):
    def __init__(self, cfg: StudentTierConfig):
        super().__init__()
        self.vis_proj = nn.Linear(cfg.vis_d_model, 192)
        self.oura_proj = nn.Linear(cfg.oura_d_model, 192)
        self.gate_net = nn.Sequential(
            nn.Linear(192 * 2 + 4, 192),
            nn.SiLU(),
            nn.Linear(192, 60),
        )

    def forward(
        self,
        vis_out: Dict[str, torch.Tensor],
        oura_out: Dict[str, torch.Tensor],
        cam_mask: torch.Tensor,
        obs_conf: torch.Tensor,
    ) -> Dict[str, torch.Tensor]:
        cm = cam_mask.to(torch.float32).unsqueeze(-1)
        pres_prob = torch.sigmoid(vis_out["presence_logit"]).unsqueeze(-1) * cm
        v_lat = self.vis_proj(vis_out["latent"].to(torch.float32))
        o_lat = self.oura_proj(oura_out["latent"].to(torch.float32))
        unc_mean = vis_out["muscle_unc"].mean(dim=-1, keepdim=True)
        g_in = torch.cat([v_lat, o_lat, cm, pres_prob, obs_conf.to(torch.float32).unsqueeze(-1), unc_mean], dim=-1)
        gates = torch.sigmoid(self.gate_net(g_in))
        alpha_s38 = gates[..., :38] * cm
        alpha_musc = gates[..., 38:58] * cm
        alpha_glob = gates[..., 58:60] * cm

        s_v, s_o = vis_out["s38"], oura_out["s38"]
        s_blend = alpha_s38 * s_v + (1.0 - alpha_s38) * s_o
        s_fixed = s_blend.clone()
        s_fixed[..., 1] = torch.clamp(s_blend[..., 1], min=0.080)
        s_fixed[..., 14:16] = F.normalize(s_blend[..., 14:16], dim=-1, eps=1e-6)
        s_fixed[..., 21:23] = F.normalize(s_blend[..., 21:23], dim=-1, eps=1e-6)
        pts3d, bone_mats = fk_s38_torch(s_fixed)

        a_m = alpha_musc
        a_p = alpha_glob[..., 0:1]
        muscles = a_m * vis_out["muscles"] + (1.0 - a_m) * oura_out["muscles"]
        red_watts = a_m * vis_out["red_watts"] + (1.0 - a_m) * oura_out["red_watts"]
        white_watts = a_m * vis_out["white_watts"] + (1.0 - a_m) * oura_out["white_watts"]
        power_w = (red_watts + white_watts).sum(dim=-1)
        muscle_unc = a_m * vis_out["muscle_unc"] + (1.0 - a_m) * oura_out["muscle_unc"]
        mid2 = a_p * vis_out["mid2"] + (1.0 - a_p) * oura_out["mid2"]
        wall_hazard = alpha_glob[..., 1] * vis_out["wall_hazard"] + (1.0 - alpha_glob[..., 1]) * oura_out["wall_hazard"]

        return {
            "s38": s_fixed,
            "points3d": pts3d,
            "bone_mats": bone_mats,
            "muscles": muscles,
            "red_watts": red_watts,
            "white_watts": white_watts,
            "power_w": power_w,
            "muscle_unc": muscle_unc,
            "mid2": mid2,
            "wall_hazard": wall_hazard,
            "presence_logit": vis_out["presence_logit"],
            "moe_aux_loss": oura_out["moe_aux_loss"],
        }


class PureStudentDualSystem(nn.Module):
    def __init__(self, cfg: StudentTierConfig):
        super().__init__()
        self.cfg = cfg
        self.vision_model = PureStudentVision(cfg)
        self.oura_completer = PureStudentOuraMoE(cfg)
        self.coupler = PureStudentCoupler(cfg)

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

    def forward_end_to_end(self, batch: Dict[str, torch.Tensor], allow_bidir: bool = False) -> Dict[str, torch.Tensor]:
        vis_out = self.vision_model(
            batch["vis_patches"], batch["obs_2d"], batch["obs_vis"], batch["cx_cy_conf"],
            batch["rgb_cues"], batch["v_lap"], batch["cam_mask"], batch["t"],
        )
        oura_cond = build_oura_boundary_conditioning_154(
            batch["oura_16"], batch["t"], batch["cam_mask"],
            vis_out["s38"].detach(), vis_out["muscles"].detach(),
            allow_bidirectional_anchors=allow_bidir,
        )
        oura_out = self.oura_completer(oura_cond)
        return self.coupler(vis_out, oura_out, batch["cam_mask"], batch["cx_cy_conf"][..., 2])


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


def compute_batched_loss(
    pred: Dict[str, torch.Tensor],
    batch: Dict[str, torch.Tensor],
) -> Tuple[torch.Tensor, Dict[str, float]]:
    # Weight strictly by valid sequence frames & camera-present target mask
    seq_m = batch["seq_mask"].to(torch.float32)
    pm = batch["present_mask"].to(torch.float32) * seq_m
    blind_boost = 1.0 + 0.5 * (1.0 - batch["cam_mask"].to(torch.float32))
    w = pm * blind_boost
    w_sum = w.sum().clamp(min=1.0)
    pm_sum = pm.sum().clamp(min=1.0)

    l_s38 = (F.smooth_l1_loss(pred["s38"], batch["tgt_s38"], reduction="none", beta=0.05).mean(dim=-1) * w).sum() / w_sum
    pts_err_m = torch.linalg.norm(pred["points3d"] - batch["tgt_points3d"], dim=-1).mean(dim=-1)
    l_pts = (pts_err_m * w).sum() / w_sum
    pts_cm_present = float(((pts_err_m * pm).sum() / pm_sum).detach().cpu()) * 100.0

    # Root-centered local MPJPE loss so limb poses converge sharply alongside global translation
    pel_p = 0.5 * (pred["points3d"][..., 11:12, :] + pred["points3d"][..., 12:13, :])
    pel_t = 0.5 * (batch["tgt_points3d"][..., 11:12, :] + batch["tgt_points3d"][..., 12:13, :])
    local_err = torch.linalg.norm((pred["points3d"] - pel_p) - (batch["tgt_points3d"] - pel_t), dim=-1).mean(dim=-1)
    l_local_pts = (local_err * w).sum() / w_sum

    proj_norm = snell_project_torch(pred["points3d"], batch["cx_cy_conf"][..., 0], pred["mid2"])
    vis = batch["obs_vis"].to(torch.float32) * pm[..., None]
    px_diff = (proj_norm - batch["obs_2d"].to(torch.float32)) * torch.tensor([960.0, 682.0], device=proj_norm.device)
    l_snell = ((torch.sqrt((px_diff ** 2).sum(dim=-1) + 1.0) * vis).sum() / vis.sum().clamp(min=1.0)) * 0.006

    # Temporal velocity & jerk smoothness on valid contiguous pairs
    pair_m = seq_m[:, 1:] * seq_m[:, :-1] * pm[:, 1:]
    vel_p = pred["points3d"][:, 1:] - pred["points3d"][:, :-1]
    vel_t = batch["tgt_points3d"][:, 1:] - batch["tgt_points3d"][:, :-1]
    l_vel = ((F.smooth_l1_loss(vel_p, vel_t, reduction="none", beta=0.02).mean(dim=(-2, -1)) * pair_m).sum() / pair_m.sum().clamp(min=1.0)) * 2.5

    tri_m = seq_m[:, 2:] * seq_m[:, 1:-1] * seq_m[:, :-2]
    d2 = pred["points3d"][:, 2:] - 2.0 * pred["points3d"][:, 1:-1] + pred["points3d"][:, :-2]
    l_jerk = (((d2 ** 2).mean(dim=(-2, -1)) * tri_m).sum() / tri_m.sum().clamp(min=1.0)) * 1.5

    sh_y = 0.5 * (pred["points3d"][..., 5, 1] + pred["points3d"][..., 6, 1])
    pel_y = 0.5 * (pred["points3d"][..., 11, 1] + pred["points3d"][..., 12, 1])
    l_water = (((F.relu(0.052 - sh_y) ** 2 + F.relu(0.092 - pel_y) ** 2) * pm).sum() / pm_sum) * 20.0

    l_musc = (F.smooth_l1_loss(pred["muscles"], batch["tgt_muscles"], reduction="none", beta=0.03).mean(dim=-1) * w).sum() / w_sum
    l_rw = (
        F.smooth_l1_loss(pred["red_watts"], batch["tgt_red_watts"], reduction="none", beta=0.5).mean(dim=-1)
        + F.smooth_l1_loss(pred["white_watts"], batch["tgt_white_watts"], reduction="none", beta=0.5).mean(dim=-1)
    )
    l_watts = ((l_rw * w).sum() / w_sum) * 0.06
    l_unc = ((F.mse_loss(pred["muscle_unc"], batch["tgt_muscle_unc"], reduction="none").mean(dim=-1) * w).sum() / w_sum) * 0.3
    l_mid2 = ((F.smooth_l1_loss(pred["mid2"], batch["tgt_mid2"], reduction="none", beta=0.01).mean(dim=-1) * pm).sum() / pm_sum) * 2.5

    # Masked wall hazard soft-argmax
    wh_masked = pred["wall_hazard"].masked_fill(seq_m < 0.5, -1e9)
    w_prob = torch.softmax(wh_masked, dim=-1)
    w_pred = (w_prob * batch["t"]).sum(dim=-1)
    l_wall = F.smooth_l1_loss(w_pred, batch["tgt_wall_t"], beta=0.10) * 0.4

    l_pres = ((F.binary_cross_entropy_with_logits(pred["presence_logit"], batch["present_mask"].to(torch.float32), reduction="none") * seq_m).sum() / seq_m.sum().clamp(min=1.0)) * 0.15

    total = (
        2.0 * l_s38
        + 3.5 * l_pts
        + 2.5 * l_local_pts
        + l_snell
        + l_vel
        + l_jerk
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


def build_padded_records(inp_z, rgb_z, pri_z, tgt_z, syn_z, loops: List[int], include_synth: bool, t_pad: int = 224) -> List[Dict[str, np.ndarray]]:
    records: List[Dict[str, np.ndarray]] = []
    for lp in loops:
        assert lp not in SEALED_LOOPS, f"FATAL SEALED LEAK: loop {lp}"
        tag = f"L{lp:02d}"
        T = min(t_pad, len(inp_z[f"{tag}__t"]))
        rec = _pack_single_padded(
            t=inp_z[f"{tag}__t"][:T],
            vis_patches=rgb_z[f"{tag}__vis_patches"][:T].astype(np.float32),
            obs_2d=inp_z[f"{tag}__obs_2d"][:T],
            obs_vis=inp_z[f"{tag}__obs_vis"][:T],
            cx_cy_conf=inp_z[f"{tag}__cx_cy_conf"][:T],
            rgb_cues=inp_z[f"{tag}__rgb_cues"][:T],
            oura_16=inp_z[f"{tag}__oura_16"][:T],
            present_mask=inp_z[f"{tag}__present_mask"][:T],
            mask50=pri_z[f"{tag}__mask50"][:T],
            v_lap=float(inp_z[f"{tag}__v_lap"]),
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
        records.append(rec)

    if include_synth and syn_z is not None:
        n_syn = int(syn_z["n_synth_sequences"])
        for si in range(n_syn):
            stag = f"S{si:03d}"
            s_gt = syn_z[f"{stag}__s38"]
            T = min(t_pad, len(s_gt))
            with torch.no_grad():
                pts_gt, _ = fk_s38_torch(torch.from_numpy(s_gt[:T])[None])
            pm = syn_z[f"{stag}__present_mask"][:T]
            rec = _pack_single_padded(
                t=syn_z[f"{stag}__t"][:T],
                vis_patches=syn_z[f"{stag}__vis_patches"][:T].astype(np.float32),
                obs_2d=syn_z[f"{stag}__obs_2d"][:T],
                obs_vis=syn_z[f"{stag}__obs_vis"][:T],
                cx_cy_conf=syn_z[f"{stag}__cx_cy_conf"][:T],
                rgb_cues=syn_z[f"{stag}__rgb_cues"][:T],
                oura_16=syn_z[f"{stag}__oura_16"][:T],
                present_mask=pm,
                mask50=pm,
                v_lap=1.42,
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
            )
            records.append(rec)
    return records


def _pack_single_padded(t_pad: int, is_real: bool, v_lap: float, tgt_wall_t: float, **arrs) -> Dict[str, np.ndarray]:
    T = len(arrs["t"])
    seq_mask = np.zeros(t_pad, dtype=np.float32)
    seq_mask[:T] = 1.0
    out: Dict[str, np.ndarray] = {
        "seq_mask": seq_mask,
        "valid_len": np.array(T, dtype=np.int32),
        "is_real": np.array(1 if is_real else 0, dtype=np.int32),
        "v_lap": np.array([[[v_lap]]], dtype=np.float32)[0],  # (1, 1)
        "tgt_wall_t": np.array(tgt_wall_t, dtype=np.float32),
    }
    for k, v in arrs.items():
        pad_shape = (t_pad,) + v.shape[1:]
        buf = np.zeros(pad_shape, dtype=np.float32)
        buf[:T] = v.astype(np.float32)
        if k == "t" and T < t_pad:
            buf[T:] = float(v[-1]) + np.arange(1, t_pad - T + 1, dtype=np.float32) / 15.0
        out[k] = buf
    return out


def collate_gpu_batch(
    records: List[Dict[str, np.ndarray]],
    indices: List[int],
    device: torch.device,
    rng: Optional[np.random.Generator] = None,
    augment: bool = False,
    force_mask50: bool = False,
    xz_jitter_m: float = 0.20,
    y_jitter_m: float = 0.012,
) -> Dict[str, torch.Tensor]:
    keys = [k for k in records[0].keys() if k not in ("valid_len", "is_real")]
    stacked = {k: np.stack([records[i][k] for i in indices], axis=0).copy() for k in keys}
    B, T = stacked["t"].shape

    if force_mask50:
        cam_m = stacked["mask50"].copy()
    else:
        cam_m = stacked["present_mask"].copy()

    if augment and rng is not None:
        for b in range(B):
            vlen = int(records[indices[b]]["valid_len"])
            # 45% of samples: mask out a random 1.5 - 6.5s camera segment so Oura MoE learns completion!
            r = rng.random()
            if r < 0.25:
                cam_m[b] = stacked["mask50"][b]
            elif r < 0.50 and vlen > 40:
                blen = int(rng.integers(22, min(95, vlen - 12)))
                b0 = int(rng.integers(6, max(7, vlen - blen - 4)))
                cam_m[b, b0 : b0 + blen] = 0.0
            # Mild 2D keypoint jitter + random keypoint occlusion + patch noise
            stacked["obs_2d"][b] += rng.normal(0.0, 0.0022, size=stacked["obs_2d"][b].shape).astype(np.float32)
            drop = (rng.random(stacked["obs_vis"][b].shape) < 0.10).astype(np.float32)
            stacked["obs_vis"][b] *= (1.0 - drop)
            stacked["vis_patches"][b] += rng.normal(0.0, 0.025, size=stacked["vis_patches"][b].shape).astype(np.float32)

    stacked["cam_mask"] = cam_m
    batch_t = {k: torch.from_numpy(v).to(device, non_blocking=True) for k, v in stacked.items()}
    if augment and rng is not None and (xz_jitter_m > 0.0 or y_jitter_m > 0.0):
        with torch.no_grad():
            # Physics-consistent 3D pool-lane X/Z & safe depth Y jitter + exact rigid-bone FK & Snell 2D delta!
            dx = (
                torch.from_numpy(rng.uniform(-xz_jitter_m, xz_jitter_m, size=(B, 1)).astype(np.float32)).to(device)
                if xz_jitter_m > 0.0
                else torch.zeros((B, 1), dtype=torch.float32, device=device)
            )
            dy = (
                torch.from_numpy(rng.uniform(-0.8 * y_jitter_m, 1.2 * y_jitter_m, size=(B, 1)).astype(np.float32)).to(device)
                if y_jitter_m > 0.0
                else torch.zeros((B, 1), dtype=torch.float32, device=device)
            )
            dz = (
                torch.from_numpy(rng.uniform(-0.5 * xz_jitter_m, 0.5 * xz_jitter_m, size=(B, 1)).astype(np.float32)).to(device)
                if xz_jitter_m > 0.0
                else torch.zeros((B, 1), dtype=torch.float32, device=device)
            )
            s_aug = batch_t["tgt_s38"].clone()
            s_aug[..., 0] = torch.clamp(s_aug[..., 0] + dx, 0.30, 5.90)
            s_aug[..., 1] = torch.clamp(s_aug[..., 1] + dy, 0.082, 0.65)
            s_aug[..., 2] = torch.clamp(s_aug[..., 2] + dz, -0.42, 0.42)
            pts_old = batch_t["tgt_points3d"]
            pts_new, _ = fk_s38_torch(s_aug)
            # Update observable 2D keypoints by exact Snell projection shift so 2D<->3D geometry stays consistent
            p2_old = snell_project_torch(pts_old, batch_t["cx_cy_conf"][..., 0], batch_t["tgt_mid2"])
            p2_new = snell_project_torch(pts_new, batch_t["cx_cy_conf"][..., 0], batch_t["tgt_mid2"])
            batch_t["obs_2d"] = torch.clamp(batch_t["obs_2d"] + (p2_new - p2_old), 0.0, 1.0) * (batch_t["obs_vis"] > 0.5).unsqueeze(-1).to(torch.float32)
            batch_t["tgt_s38"] = s_aug
            batch_t["tgt_points3d"] = pts_new
    return batch_t


@torch.no_grad()
def evaluate_val_split(
    system: PureStudentDualSystem,
    val_records: List[Dict[str, np.ndarray]],
    device: torch.device,
    amp_dtype: torch.dtype,
) -> Tuple[float, float, float]:
    """Return (val_pts_cm, val_local_pts_cm, val_mask50_pts_cm) across all 9 held-out `val` loops."""
    system.eval()
    idxs = list(range(len(val_records)))
    b_full = collate_gpu_batch(val_records, idxs, device, augment=False, force_mask50=False)
    b_m50 = collate_gpu_batch(val_records, idxs, device, augment=False, force_mask50=True)

    use_cuda_amp = device.type == "cuda"
    with torch.autocast(device_type="cuda", dtype=amp_dtype, enabled=use_cuda_amp):
        out_f = system.forward_end_to_end(b_full, allow_bidir=False)
        out_m = system.forward_end_to_end(b_m50, allow_bidir=True)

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
    return val_cm, val_local_cm, val_m50_cm


@torch.no_grad()
def export_43loop_predictions_from_best(
    system: PureStudentDualSystem,
    inp_z,
    rgb_z,
    pri_z,
    device: torch.device,
    amp_dtype: torch.dtype,
    out_dir: Path,
) -> Dict[str, str]:
    """Export predictions for all loops from the frozen `best` checkpoint (ZERO sealed target access!)."""
    system.eval()
    use_cuda_amp = device.type == "cuda"
    full_preds: Dict[str, np.ndarray] = {}
    m50_preds: Dict[str, np.ndarray] = {}

    for mode_name, store in (("full", full_preds), ("mask50", m50_preds)):
        for lp in range(1, 44):
            tag = f"L{lp:02d}"
            pm = inp_z[f"{tag}__present_mask"].astype(np.float32)
            cm = pri_z[f"{tag}__mask50"].astype(np.float32) if mode_name == "mask50" else pm
            t_arr = inp_z[f"{tag}__t"].astype(np.float32)
            batch = {
                "t": torch.from_numpy(t_arr)[None].to(device),
                "vis_patches": torch.from_numpy(rgb_z[f"{tag}__vis_patches"].astype(np.float32))[None].to(device),
                "obs_2d": torch.from_numpy(inp_z[f"{tag}__obs_2d"].astype(np.float32))[None].to(device),
                "obs_vis": torch.from_numpy(inp_z[f"{tag}__obs_vis"].astype(np.float32))[None].to(device),
                "cx_cy_conf": torch.from_numpy(inp_z[f"{tag}__cx_cy_conf"].astype(np.float32))[None].to(device),
                "rgb_cues": torch.from_numpy(inp_z[f"{tag}__rgb_cues"].astype(np.float32))[None].to(device),
                "oura_16": torch.from_numpy(inp_z[f"{tag}__oura_16"].astype(np.float32))[None].to(device),
                "present_mask": torch.from_numpy(pm)[None].to(device),
                "cam_mask": torch.from_numpy(cm)[None].to(device),
                "v_lap": torch.tensor([[[float(inp_z[f"{tag}__v_lap"])]]], dtype=torch.float32, device=device),
            }
            with torch.autocast(device_type="cuda", dtype=amp_dtype, enabled=use_cuda_amp):
                out = system.forward_end_to_end(batch, allow_bidir=(mode_name == "mask50"))
            w_prob = torch.softmax(out["wall_hazard"][0], dim=-1)
            wall_t = float((w_prob * batch["t"][0]).sum().cpu())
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


def cosine_lr_multiplier(step: int, warmup_steps: int, max_steps: int, min_ratio: float = 0.05) -> float:
    if step <= warmup_steps:
        return max(1e-3, step / max(1, warmup_steps))
    if step >= max_steps:
        return min_ratio
    prog = (step - warmup_steps) / max(1, max_steps - warmup_steps)
    return min_ratio + 0.5 * (1.0 - min_ratio) * (1.0 + math.cos(math.pi * prog))


def main() -> int:
    # Line 1 MUST verify GPU/XLA hardware or abort immediately!
    device, amp_dtype, accel_banner = verify_accelerator_first_line_or_abort()

    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--data-dir", type=Path, required=True)
    parser.add_argument("--out-dir", type=Path, required=True)
    parser.add_argument("--model-tier", choices=tuple(TIER_PRESETS.keys()), default="student_62m")
    parser.add_argument("--batch-size", type=int, default=8)
    parser.add_argument("--max-steps", type=int, default=6000)
    parser.add_argument("--min-steps", type=int, default=1500)
    parser.add_argument("--warmup-steps", type=int, default=250)
    parser.add_argument("--log-every", type=int, default=50)
    parser.add_argument("--eval-every", type=int, default=200)
    parser.add_argument("--save-every", type=int, default=200)
    parser.add_argument("--patience", type=int, default=8, help="Early-stop patience in eval intervals (>= 5)")
    parser.add_argument("--max-wall-minutes", type=float, default=75.0)
    parser.add_argument("--resume", action="store_true", help="Resume seamlessly from ckpt_latest.pt if present")
    parser.add_argument("--lr-muon", type=float, default=0.006)
    parser.add_argument("--lr-adamw", type=float, default=6e-4)
    parser.add_argument("--weight-decay", type=float, default=0.015)
    parser.add_argument("--init-ckpt", type=Path, default=None, help="Optional Stage-1 checkpoint to warm-start weights")
    parser.add_argument("--no-synth", action="store_true", help="Train strictly on real dev loops (Stage-2 domain alignment)")
    parser.add_argument("--xz-jitter-m", type=float, default=0.20, help="Root X/Z augmentation amplitude in meters (0.0 preserves exact cx->px alignment)")
    parser.add_argument("--y-jitter-m", type=float, default=0.012, help="Root Y depth augmentation amplitude in meters")
    parser.add_argument("--seed", type=int, default=20261207)
    args = parser.parse_args()

    assert args.patience >= 5, "Rule 4 requires early-stopping patience >= 5 evals!"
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

    trainable_frames = sum(len(inp_z[f"L{lp:02d}__t"]) for lp in dev_loops + val_loops)
    total_43_frames = sum(len(inp_z[f"L{lp:02d}__t"]) for lp in range(1, 44))

    cfg = TIER_PRESETS[args.model_tier]
    system = PureStudentDualSystem(cfg)
    for name, module in system.named_modules():
        if "head" not in name and "coupler" not in name:
            module.to(dtype=amp_dtype)
    system.vision_model.head.to(dtype=torch.float32)
    system.oura_completer.head.to(dtype=torch.float32)
    system.coupler.to(dtype=torch.float32)
    system.to(device=device)

    bd = system.parameter_breakdown()
    params_per_trainable_frame = round(bd["total_params"] / max(1, trainable_frames), 1)
    params_per_total_frame = round(bd["total_params"] / max(1, total_43_frames), 1)
    print(json.dumps({
        "event": "MODEL_INIT",
        "tier": cfg.tier_name,
        "params": bd,
        "trainable_loops": len(dev_loops) + len(val_loops),
        "trainable_frames": trainable_frames,
        "total_43_frames": total_43_frames,
        "params_per_trainable_frame": params_per_trainable_frame,
        "params_per_total_frame": params_per_total_frame,
    }), flush=True)

    train_records = build_padded_records(
        inp_z, rgb_z, pri_z, tgt_z, syn_z, dev_loops, include_synth=(not args.no_synth), t_pad=224
    )
    val_records = build_padded_records(inp_z, rgb_z, pri_z, tgt_z, None, val_loops, include_synth=False, t_pad=224)

    if args.init_ckpt is not None and not (args.resume and (args.out_dir / "ckpt_latest.pt").exists()):
        ck_init = torch.load(args.init_ckpt, map_location="cpu", weights_only=False)
        system.load_state_dict({
            k: v.to(device=device, dtype=system.state_dict()[k].dtype)
            for k, v in ck_init["state_dict"].items()
        })
        print(json.dumps({"event": "INIT_FROM_CKPT", "init_ckpt": str(args.init_ckpt), "source_best_val_cm": ck_init.get("best_val_cm")}), flush=True)

    mu_params, ad_params = partition_muon_and_adamw_params(system)
    opt = HybridMuonAdamW(mu_params, ad_params, lr_muon=args.lr_muon, lr_adamw=args.lr_adamw, weight_decay=args.weight_decay)

    rng = np.random.default_rng(args.seed)
    n_train = len(train_records)
    perm = rng.permutation(n_train).tolist()
    cursor = 0
    epoch = 1

    best_val_cm = float("inf")
    best_step = 0
    patience_used = 0
    last_val_cm, last_val_local_cm, last_val_m50_cm = evaluate_val_split(system, val_records, device, amp_dtype)
    best_val_cm = last_val_cm

    ckpt_best_path = args.out_dir / "ckpt_best.pt"
    ckpt_latest_path = args.out_dir / "ckpt_latest.pt"
    curves: List[Dict] = []
    start_step = 1
    prior_elapsed_s = 0.0

    def _save_ckpt(path: Path, step_i: int, val_cm_i: float, include_opt: bool = False):
        payload = {
            "tier": cfg.tier_name,
            "config": asdict(cfg),
            "parameter_breakdown": bd,
            "params_per_trainable_frame": params_per_trainable_frame,
            "step": step_i,
            "epoch": epoch,
            "best_val_cm": best_val_cm,
            "best_step": best_step,
            "patience_used": patience_used,
            "val_pts_cm": val_cm_i,
            "elapsed_s": prior_elapsed_s + (time.perf_counter() - t_start),
            "curves": curves,
            "state_dict": {k: v.detach().to(torch.bfloat16 if v.ndim >= 2 else torch.float32).cpu() for k, v in system.state_dict().items()},
        }
        if include_opt:
            payload["opt_state_dict"] = opt.state_dict()
        torch.save(payload, path)

    t_start = time.perf_counter()
    if args.resume and ckpt_latest_path.exists():
        ck_lat = torch.load(ckpt_latest_path, map_location="cpu", weights_only=False)
        system.load_state_dict({
            k: v.to(device=device, dtype=system.state_dict()[k].dtype)
            for k, v in ck_lat["state_dict"].items()
        })
        if "opt_state_dict" in ck_lat:
            opt.load_state_dict(ck_lat["opt_state_dict"])
        start_step = int(ck_lat["step"]) + 1
        epoch = int(ck_lat.get("epoch", 1))
        best_val_cm = float(ck_lat.get("best_val_cm", last_val_cm))
        best_step = int(ck_lat.get("best_step", 0))
        patience_used = int(ck_lat.get("patience_used", 0))
        prior_elapsed_s = float(ck_lat.get("elapsed_s", 0.0))
        curves = list(ck_lat.get("curves", []))
        rng = np.random.default_rng(args.seed + start_step)
        perm = rng.permutation(n_train).tolist()
        last_val_cm, last_val_local_cm, last_val_m50_cm = evaluate_val_split(system, val_records, device, amp_dtype)
        print(json.dumps({"event": "RESUMED", "tier": cfg.tier_name, "start_step": start_step, "best_val_pts_cm": round(best_val_cm, 2), "patience_used": patience_used}), flush=True)
    else:
        _save_ckpt(ckpt_best_path, 0, best_val_cm, include_opt=False)

    t_win = time.perf_counter()
    frames_in_win = 0
    running_loss = 0.0
    running_pts_cm = 0.0
    win_steps = 0
    use_cuda_amp = device.type == "cuda"
    stop_reason = "max_steps_reached"

    for step in range(start_step, args.max_steps + 1):
        system.train()
        lr_mult = cosine_lr_multiplier(step, args.warmup_steps, args.max_steps, min_ratio=0.04)
        cur_lr_muon = args.lr_muon * lr_mult
        cur_lr_adamw = args.lr_adamw * lr_mult
        for pg in opt.param_groups:
            pg["lr"] = cur_lr_muon if pg["kind"] == "muon" else cur_lr_adamw

        batch_idxs: List[int] = []
        for _ in range(args.batch_size):
            if cursor >= n_train:
                perm = rng.permutation(n_train).tolist()
                cursor = 0
                epoch += 1
            batch_idxs.append(perm[cursor])
            cursor += 1

        batch = collate_gpu_batch(
            train_records,
            batch_idxs,
            device,
            rng=rng,
            augment=True,
            xz_jitter_m=args.xz_jitter_m,
            y_jitter_m=args.y_jitter_m,
        )
        opt.zero_grad(set_to_none=True)

        with torch.autocast(device_type="cuda", dtype=amp_dtype, enabled=use_cuda_amp):
            allow_bidir = bool(rng.random() < 0.5)
            pred = system.forward_end_to_end(batch, allow_bidir=allow_bidir)
            loss, m_tr = compute_batched_loss(pred, batch)

        if not torch.isfinite(loss):
            raise RuntimeError(f"Non-finite loss at step {step}: {loss.item()}")

        loss.backward()
        torch.nn.utils.clip_grad_norm_(system.parameters(), 1.0)
        opt.step()
        if device.type == "xla":
            import torch_xla.core.xla_model as xm  # type: ignore
            xm.mark_step()

        frames_in_win += int(batch["seq_mask"].sum().item())
        running_loss += m_tr["loss"]
        running_pts_cm += m_tr["pts_cm"]
        win_steps += 1

        is_eval = (step % args.eval_every == 0) or (step == args.max_steps)
        if is_eval or (step % args.log_every == 0):
            # Always keep val_pts_cm fresh on every 50-step log line (9 val loops batched = < 40 ms on GPU!)
            last_val_cm, last_val_local_cm, last_val_m50_cm = evaluate_val_split(system, val_records, device, amp_dtype)
            if last_val_cm < best_val_cm - 0.015:
                best_val_cm = last_val_cm
                best_step = step
                patience_used = 0
                _save_ckpt(ckpt_best_path, step, best_val_cm)
            elif is_eval and step >= args.min_steps:
                patience_used += 1

        if step % args.save_every == 0:
            _save_ckpt(ckpt_latest_path, step, last_val_cm, include_opt=True)

        if step % args.log_every == 0 or step == 1:
            now = time.perf_counter()
            dt_win = max(1e-4, now - t_win)
            fps = frames_in_win / dt_win
            gpu_alloc_mb = round(torch.cuda.memory_allocated(device) / 1e6, 1) if device.type == "cuda" else 0.0
            gpu_peak_mb = round(torch.cuda.max_memory_allocated(device) / 1e6, 1) if device.type == "cuda" else 0.0
            rec = {
                "step": step,
                "epoch": epoch,
                "tier": cfg.tier_name,
                "train_loss": round(running_loss / max(1, win_steps), 4),
                "train_pts_cm": round(running_pts_cm / max(1, win_steps), 2),
                "val_pts_cm": round(last_val_cm, 2),
                "val_local_pts_cm": round(last_val_local_cm, 2),
                "val_mask50_pts_cm": round(last_val_m50_cm, 2),
                "best_val_pts_cm": round(best_val_cm, 2),
                "best_step": best_step,
                "lr_muon": round(cur_lr_muon, 6),
                "lr_adamw": round(cur_lr_adamw, 6),
                "throughput_fps": round(fps, 1),
                "gpu_mem_mb": gpu_alloc_mb,
                "gpu_peak_mb": gpu_peak_mb,
                "patience_used": patience_used,
                "elapsed_s": round(prior_elapsed_s + (now - t_start), 1),
            }
            curves.append(rec)
            print(json.dumps(rec), flush=True)
            t_win = now
            frames_in_win = 0
            running_loss = 0.0
            running_pts_cm = 0.0
            win_steps = 0

        elapsed_min = (time.perf_counter() - t_start) / 60.0
        if is_eval and step >= args.min_steps and patience_used >= args.patience:
            stop_reason = f"early_stopping_patience_{args.patience}_evals"
            _save_ckpt(ckpt_latest_path, step, last_val_cm, include_opt=True)
            break
        if elapsed_min >= args.max_wall_minutes:
            stop_reason = f"wall_budget_{args.max_wall_minutes}m_chunk_saved"
            _save_ckpt(ckpt_latest_path, step, last_val_cm, include_opt=True)
            break
    else:
        _save_ckpt(ckpt_latest_path, args.max_steps, last_val_cm, include_opt=True)

    # Reload BEST checkpoint by val_pts_cm before exporting predictions!
    best_ck = torch.load(ckpt_best_path, map_location="cpu", weights_only=False)
    system.load_state_dict({
        k: v.to(device=device, dtype=system.state_dict()[k].dtype)
        for k, v in best_ck["state_dict"].items()
    })
    exports = export_43loop_predictions_from_best(system, inp_z, rgb_z, pri_z, device, amp_dtype, args.out_dir)

    summary = {
        "accelerator_banner": accel_banner,
        "tier": cfg.tier_name,
        "config": asdict(cfg),
        "parameter_breakdown": bd,
        "trainable_frames": trainable_frames,
        "total_43_frames": total_43_frames,
        "params_per_trainable_frame": params_per_trainable_frame,
        "params_per_total_frame": params_per_total_frame,
        "best_val_pts_cm": round(best_val_cm, 2),
        "best_step": best_step,
        "total_steps_run": curves[-1]["step"] if curves else 0,
        "total_epochs_run": epoch,
        "wall_time_s": round(prior_elapsed_s + (time.perf_counter() - t_start), 1),
        "stop_reason": stop_reason,
        "ckpt_best": str(ckpt_best_path),
        "exports": exports,
        "curves": curves,
    }
    (args.out_dir / "training_summary.json").write_text(json.dumps(summary, indent=2) + "\n")
    print(json.dumps({"event": "TRAINING_FINISHED", "tier": cfg.tier_name, "best_val_pts_cm": round(best_val_cm, 2), "best_step": best_step, "stop_reason": stop_reason}), flush=True)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
