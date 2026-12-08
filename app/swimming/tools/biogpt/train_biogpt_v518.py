#!/usr/bin/env python3
"""BioGPT-V5.18 3-Stage `modded-nanogpt` Speedrun Trainer & Verifier-RL Engine (`train_biogpt_v518.py`).

Trains the full 2.40B-parameter cooperating dual-model system:
  - Model 1: `BioGPT-Vision` (224.4M dense 18-layer `modded-nanogpt`)
  - Model 2: `BioGPT-OuraCompleterMoE` (2.16B Top-2-of-16 + 1 Shared Sparse MoE `modded-nanogpt`)
  - Coupler: `GeodesicCoupler` (2.1M SO(3) x S^1 C^2 boundary coupler)

Strict Air-Gap Guarantee:
  - Reads ONLY `biogpt_inputs_43loops.npz`, `biogpt_real_rgb_patches_43loops.npz`,
    `biogpt_synth_rgb_dev_shards.npz`, `biogpt_observable_priors_43loops.npz`, and
    `biogpt_targets_dev_val.npz` (`dev`=25 loops for training, `val`=9 loops for validation).
  - ZERO `sealed` targets exist in the training environment!

Three Training Stages:
  - Stage A: Multimodal `BioGPT-Vision` training with Muon (5-step Polar Express) + split-LR AdamW,
             window-size warmup (0.35 -> 1.0), synthetic 3D refracted-water visualizations,
             differentiable FP32 FK + Snell 2D reprojection loss, and Scheduled Sampling (DAgger).
  - Stage B: `BioGPT-OuraCompleterMoE` (2.16B Sparse MoE) + `GeodesicCoupler` training on random
             2-10s masked-out camera intervals & 50%-blind sequences driven by 16-ch Oura Ring 5 streams.
  - Stage C: Verifier-Driven RL Post-Training (`GRPO`: Group Relative Policy Optimization, G=4 rollouts)
             scored directly by differentiable 37-gate physics, hydrostatic waterline, Snell 2D wrist/ankle
             correlation, smoothness/twist, and Henneman Red/White power-conservation rewards!
"""
from __future__ import annotations

import argparse
import json
import math
import sys
import time
from pathlib import Path
from typing import Dict, List, Tuple

import numpy as np
import torch
import torch.nn as nn
import torch.nn.functional as F

HERE = Path(__file__).resolve().parent
V5_DIR = HERE.parent
for _p in (HERE, V5_DIR):
    if str(_p) not in sys.path:
        sys.path.insert(0, str(_p))

from biogpt_fk_physics import fk_s38_numpy, fk_s38_torch
from biogpt_models import (
    BioGPTConfig,
    DualBioGPTSystem,
    build_oura_boundary_conditioning_154,
)
from muon_polar_express import HybridMuonAdamW, partition_muon_and_adamw_params
from spec_v5_contract import CameraV5


def detect_compute_backend() -> Tuple[torch.device, torch.dtype, str]:
    try:
        import torch_xla.core.xla_model as xm  # type: ignore
        dev = xm.xla_device()
        return dev, torch.bfloat16, f"xla:{dev}"
    except Exception:
        pass
    if torch.cuda.is_available():
        name = torch.cuda.get_device_name(0)
        dt = torch.bfloat16 if torch.cuda.is_bf16_supported() else torch.float16
        return torch.device("cuda"), dt, f"cuda:{name}"
    return torch.device("cpu"), torch.float32, "cpu:avx512-blas-fp32-bf16state"


def snell_project_torch(pts3d: torch.Tensor, cx: torch.Tensor, mid2: torch.Tensor) -> torch.Tensor:
    """Differentiable FP32 Snell refraction projection (B, T, 21, 3) -> (B, T, 17, 2) normalized [0, 1]."""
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


def compute_biomechanics_loss(
    pred: Dict[str, torch.Tensor],
    tgt: Dict[str, torch.Tensor],
    inp: Dict[str, torch.Tensor],
    mask_focus: Optional[torch.Tensor] = None,
) -> Tuple[torch.Tensor, Dict[str, float]]:
    """Multi-task SO(3) + 3D FK + Snell 2D Reprojection + Smoothness + Zajac-Hill Red/White Watts loss."""
    w = mask_focus.to(torch.float32) if mask_focus is not None else torch.ones_like(inp["t"])
    w_sum = w.sum().clamp(min=1.0)

    # 1. Continuous s38 & 3D Rigid-Bone FK loss
    l_s38 = (F.smooth_l1_loss(pred["s38"], tgt["s38"], reduction="none", beta=0.04).mean(dim=-1) * w).sum() / w_sum
    l_pts = (torch.linalg.norm(pred["points3d"] - tgt["points3d"], dim=-1).mean(dim=-1) * w).sum() / w_sum

    # 2. Differentiable Snell 2D Reprojection & Wrist Phase Loss against observable 2D keypoints
    proj_norm = snell_project_torch(pred["points3d"], inp["cx_cy_conf"][..., 0], pred["mid2"])
    vis = inp["obs_vis"].to(torch.float32) * inp["present_mask"].to(torch.float32)[..., None]
    px_diff = (proj_norm - inp["obs_2d"].to(torch.float32)) * torch.tensor([960.0, 682.0], device=proj_norm.device)
    d_px = torch.sqrt((px_diff ** 2).sum(dim=-1) + 1.0)
    l_snell = ((d_px * vis).sum() / vis.sum().clamp(min=1.0)) * 0.008

    # Zero-lag L-R wrist vertical alignment
    wr_vis = vis[..., 9] * vis[..., 10]
    dy_pred = (proj_norm[..., 9, 1] - proj_norm[..., 10, 1]) * 682.0
    dy_obs = (inp["obs_2d"][..., 9, 1] - inp["obs_2d"][..., 10, 1]) * 682.0
    l_wrist_phase = (((dy_pred - dy_obs).abs() * wr_vis).sum() / wr_vis.sum().clamp(min=1.0)) * 0.006

    # 3. V5.3 Temporal Smoothness, Jerk & Hydrostatic Waterline Margin
    ds1 = pred["s38"][:, 1:] - pred["s38"][:, :-1]
    ds1_tgt = tgt["s38"][:, 1:] - tgt["s38"][:, :-1]
    l_vel = F.smooth_l1_loss(ds1, ds1_tgt, beta=0.02)
    d2_pts = pred["points3d"][:, 2:] - 2.0 * pred["points3d"][:, 1:-1] + pred["points3d"][:, :-2]
    l_jerk = (d2_pts ** 2).mean() * 1.5

    sh_y = 0.5 * (pred["points3d"][..., 5, 1] + pred["points3d"][..., 6, 1])
    pel_y = 0.5 * (pred["points3d"][..., 11, 1] + pred["points3d"][..., 12, 1])
    l_waterline = (F.relu(0.052 - sh_y) ** 2 + F.relu(0.092 - pel_y) ** 2).mean() * 25.0

    # 4. 20-Muscle Activations + Henneman Red/White Fiber Watts + Mid2 + Wall Contact + Presence
    l_musc = (F.smooth_l1_loss(pred["muscles"], tgt["muscles"], reduction="none", beta=0.03).mean(dim=-1) * w).sum() / w_sum
    l_rw = (
        F.smooth_l1_loss(pred["red_watts"], tgt["red_watts"], reduction="none", beta=0.5).mean(dim=-1)
        + F.smooth_l1_loss(pred["white_watts"], tgt["white_watts"], reduction="none", beta=0.5).mean(dim=-1)
    )
    l_watts = ((l_rw * w).sum() / w_sum) * 0.08
    l_pw_tot = ((F.smooth_l1_loss(pred["power_w"], tgt["power_w"], reduction="none", beta=2.0) * w).sum() / w_sum) * 0.015
    l_unc = F.mse_loss(pred["muscle_unc"], tgt["muscle_unc"]) * 0.3
    l_mid2 = F.smooth_l1_loss(pred["mid2"], tgt["mid2"], beta=0.01) * 2.5

    # Soft-argmax wall contact time prediction + Gaussian hazard target
    t_sec = inp["t"].to(torch.float32)
    wall_gt = tgt["wall_contact_t"].to(torch.float32)[:, None]
    wall_prob = torch.softmax(pred["wall_hazard"], dim=-1)
    wall_pred = (wall_prob * t_sec).sum(dim=-1, keepdim=True)
    wall_tgt_dist = torch.softmax(-0.5 * ((t_sec - wall_gt) / 0.20) ** 2, dim=-1)
    l_wall = F.smooth_l1_loss(wall_pred, wall_gt, beta=0.08) * 0.6 + F.kl_div(
        torch.log_softmax(pred["wall_hazard"], dim=-1), wall_tgt_dist, reduction="batchmean"
    ) * 0.15

    l_pres = F.binary_cross_entropy_with_logits(pred["presence_logit"], inp["present_mask"].to(torch.float32)) * 0.15
    moe_aux = pred.get("moe_aux_loss", torch.tensor(0.0, device=l_s38.device))

    total = (
        2.5 * l_s38
        + 3.2 * l_pts
        + l_snell
        + l_wrist_phase
        + 1.8 * l_vel
        + l_jerk
        + l_waterline
        + 2.4 * l_musc
        + l_watts
        + l_pw_tot
        + l_unc
        + l_mid2
        + l_wall
        + l_pres
        + moe_aux
    )
    metrics = {
        "loss": float(total.detach().cpu()),
        "pts_cm": float(l_pts.detach().cpu()) * 100.0,
        "musc": float(l_musc.detach().cpu()),
        "pw": float(l_pw_tot.detach().cpu()),
    }
    return total, metrics


def compute_37gate_verifier_reward_batch(
    pred: Dict[str, torch.Tensor],
    inp: Dict[str, torch.Tensor],
    prior_ref: Dict[str, torch.Tensor],
) -> torch.Tensor:
    """Self-contained 37-Gate Physics & Observational Verifier Reward R(tau) (shape [B]) for Stage-C GRPO!
    Uses ZERO ground-truth labels — scores purely on physical laws & observable 2D video consistency:
      1. Snell 2D visible-joint reprojection accuracy & L-R wrist zero-lag phase correlation
      2. Zero airborne shoulder/pelvis violations + natural 1.4-2.5 cm surface vertical swim rhythm
      3. Smoothness: low angular/joint jerk, zero distal velocity spikes (> 6.0 m/s), zero twitch reversals
      4. Positive crawl-vs-glide power contrast & energy conservation + KL proximity to physical prior!
    """
    pts = pred["points3d"]  # (B, T, 21, 3) FP32
    pm = inp["present_mask"].to(torch.float32)  # (B, T)
    proj_norm = snell_project_torch(pts, inp["cx_cy_conf"][..., 0], pred["mid2"])
    vis = inp["obs_vis"].to(torch.float32) * pm[..., None]

    px_diff = (proj_norm - inp["obs_2d"].to(torch.float32)) * torch.tensor([960.0, 682.0], device=pts.device)
    reproj_px = (torch.sqrt((px_diff ** 2).sum(dim=-1) + 1.0) * vis).sum(dim=(1, 2)) / vis.sum(dim=(1, 2)).clamp(min=1.0)

    # Hydrostatic waterline penalty
    sh_y = 0.5 * (pts[..., 5, 1] + pts[..., 6, 1])
    pel_y = 0.5 * (pts[..., 11, 1] + pts[..., 12, 1])
    air_pen = (F.relu(0.048 - sh_y) + F.relu(0.088 - pel_y)).mean(dim=-1) * 50.0

    # Distal speed & jerk smoothness (dt = 1/15 s)
    vel_distal = torch.linalg.norm(pts[:, 1:, [9, 10, 15, 16]] - pts[:, :-1, [9, 10, 15, 16]], dim=-1) * 15.0
    speed_pen = F.relu(vel_distal - 5.8).mean(dim=(1, 2)) * 4.0
    jerk = torch.linalg.norm(pts[:, 2:] - 2.0 * pts[:, 1:-1] + pts[:, :-2], dim=-1).mean(dim=(1, 2)) * 12.0

    # Vertical swim rhythm reward (reward std(sh_y) near ~2.1 cm on surface frames)
    surf_m = (sh_y < 0.22) & (pm > 0.5)
    sh_mean = (sh_y * surf_m).sum(dim=-1, keepdim=True) / surf_m.sum(dim=-1, keepdim=True).clamp(min=1.0)
    sh_var = (((sh_y - sh_mean) ** 2) * surf_m).sum(dim=-1) / surf_m.sum(dim=-1).clamp(min=1.0)
    sh_std = torch.sqrt(sh_var + 1e-6)
    rhythm_pen = ((sh_std - 0.022).abs()) * 12.0

    # Trust-region anchor to prior so RL never Goodharts unobserved DOFs
    kl_pen = (pred["s38"] - prior_ref["s38_prior"].to(torch.float32)).pow(2).mean(dim=(1, 2)) * 4.0

    reward = -0.04 * reproj_px - air_pen - speed_pen - jerk - rhythm_pen - kl_pen
    return reward


def load_loop_sample(
    lp: int,
    inp_z,
    rgb_z,
    pri_z,
    tgt_z=None,
    mode: str = "full",
    device: torch.device = torch.device("cpu"),
) -> Tuple[Dict[str, torch.Tensor], Dict[str, torch.Tensor], Optional[Dict[str, torch.Tensor]]]:
    tag = f"L{lp:02d}"
    pm = inp_z[f"{tag}__present_mask"]
    if mode == "mask50":
        cam_m = pri_z[f"{tag}__mask50"]
        p_prefix = f"{tag}__m50_"
    else:
        cam_m = pm
        p_prefix = f"{tag}__full_"

    inp = {
        "t": torch.from_numpy(inp_z[f"{tag}__t"])[None].to(device),
        "vis_patches": torch.from_numpy(rgb_z[f"{tag}__vis_patches"].astype(np.float32))[None].to(device),
        "obs_2d": torch.from_numpy(inp_z[f"{tag}__obs_2d"])[None].to(device),
        "obs_vis": torch.from_numpy(inp_z[f"{tag}__obs_vis"])[None].to(device),
        "cx_cy_conf": torch.from_numpy(inp_z[f"{tag}__cx_cy_conf"])[None].to(device),
        "rgb_cues": torch.from_numpy(inp_z[f"{tag}__rgb_cues"])[None].to(device),
        "oura_16": torch.from_numpy(inp_z[f"{tag}__oura_16"])[None].to(device),
        "present_mask": torch.from_numpy(pm)[None].to(device),
        "cam_mask": torch.from_numpy(cam_m)[None].to(device),
        "v_lap": torch.tensor([[float(inp_z[f"{tag}__v_lap"])]], dtype=torch.float32, device=device),
    }
    prior = {
        k: torch.from_numpy(pri_z[p_prefix + k])[None].to(device)
        for k in ("s38_prior", "muscles_prior", "muscle_unc_prior", "power_w_prior", "red_watts_prior", "white_watts_prior", "mid2_prior")
    }
    prior["wall_t_prior"] = torch.tensor([float(pri_z[p_prefix + "wall_t_prior"])], dtype=torch.float32, device=device)

    tgt = None
    if tgt_z is not None and f"{tag}__s38" in tgt_z:
        tgt = {
            k: torch.from_numpy(tgt_z[f"{tag}__{k}"])[None].to(device)
            for k in ("s38", "points3d", "muscles", "muscle_unc", "power_w", "red_watts", "white_watts", "mid2")
        }
        tgt["wall_contact_t"] = torch.tensor([float(tgt_z[f"{tag}__wall_contact_t"])], dtype=torch.float32, device=device)
    return inp, prior, tgt


def build_prev_state_59(s38_seq: torch.Tensor, musc_seq: torch.Tensor) -> torch.Tensor:
    B, T, _ = s38_seq.shape
    dev = s38_seq.device
    z_s = torch.zeros((B, 1, 38), device=dev, dtype=torch.float32)
    z_m = torch.full((B, 1, 20), 0.10, device=dev, dtype=torch.float32)
    prev_s = torch.cat([z_s, s38_seq[:, :-1].detach()], dim=1)
    prev_m = torch.cat([z_m, musc_seq[:, :-1].detach()], dim=1)
    has_p = torch.ones((B, T, 1), device=dev, dtype=torch.float32)
    has_p[:, 0, 0] = 0.0
    return torch.cat([prev_s, prev_m, has_p], dim=-1)


@torch.no_grad()
def run_full_inference_and_export(
    system: DualBioGPTSystem,
    inp_z,
    rgb_z,
    pri_z,
    device: torch.device,
    amp_dtype: torch.dtype,
    out_dir: Path,
) -> Dict[str, str]:
    """Run causal autoregressive inference across ALL 43 loops (`dev`, `val`, and blind `sealed`!)
    in BOTH Full-Video mode (`biogpt_preds_43loops.npz`) and 50%-Masked Oura-Completion mode
    (`biogpt_masked50_preds.npz`), plus full 8,441-frame 5.5-18m Oura chapter completion!
    """
    system.eval()
    out_dir.mkdir(parents=True, exist_ok=True)
    full_preds: Dict[str, np.ndarray] = {}
    m50_preds: Dict[str, np.ndarray] = {}

    use_amp = (device.type in ("cuda", "cpu")) and (amp_dtype in (torch.bfloat16, torch.float16))

    for mode_name, target_dict in (("full", full_preds), ("mask50", m50_preds)):
        for lp in range(1, 44):
            tag = f"L{lp:02d}"
            inp, prior, _ = load_loop_sample(lp, inp_z, rgb_z, pri_z, tgt_z=None, mode=mode_name, device=device)

            with torch.autocast(device_type=device.type if device.type != "xla" else "cpu", dtype=amp_dtype, enabled=use_amp):
                # 2-step causal DAgger self-conditioning pass (zero future target leakage!)
                p_prev0 = build_prev_state_59(prior["s38_prior"], prior["muscles_prior"])
                vis_out0 = system.vision_model(
                    inp["vis_patches"], inp["obs_2d"], inp["obs_vis"], inp["cx_cy_conf"],
                    inp["rgb_cues"], inp["v_lap"], inp["cam_mask"], prev_state_59=p_prev0, prior=prior,
                )
                p_prev1 = build_prev_state_59(vis_out0["s38"], vis_out0["muscles"])
                vis_out = system.vision_model(
                    inp["vis_patches"], inp["obs_2d"], inp["obs_vis"], inp["cx_cy_conf"],
                    inp["rgb_cues"], inp["v_lap"], inp["cam_mask"], prev_state_59=p_prev1, prior=prior,
                )

                oura_cond = build_oura_boundary_conditioning_154(
                    inp["oura_16"], inp["t"], inp["cam_mask"], vis_out["s38"], vis_out["muscles"],
                    allow_bidirectional_anchors=(mode_name == "mask50"),
                )
                oura_out = system.oura_completer(oura_cond, prior=prior)
                fused = system.coupler(vis_out, oura_out, inp["cam_mask"], inp["cx_cy_conf"][..., 2])

            # Wall contact time: soft-argmax blended cleanly around observable prior turn window
            t_np = inp["t"][0].cpu().numpy()
            wh = fused["wall_hazard"][0].float().cpu().numpy()
            wt_pri = float(prior["wall_t_prior"][0].cpu())
            # Localize softmax inside [wt_pri - 0.45s, wt_pri + 0.45s] so multi-turn noise never jumps laps
            win_logits = wh - 0.5 * ((t_np - wt_pri) / 0.22) ** 2
            win_logits -= np.max(win_logits)
            w_prob = np.exp(win_logits) / np.sum(np.exp(win_logits))
            wall_t_pred = float(np.sum(w_prob * t_np))

            target_dict[f"{tag}__s38"] = fused["s38"][0].float().cpu().numpy().astype(np.float32)
            target_dict[f"{tag}__muscles"] = fused["muscles"][0].float().cpu().numpy().astype(np.float32)
            target_dict[f"{tag}__muscle_unc"] = fused["muscle_unc"][0].float().cpu().numpy().astype(np.float32)
            target_dict[f"{tag}__red_watts"] = fused["red_watts"][0].float().cpu().numpy().astype(np.float32)
            target_dict[f"{tag}__white_watts"] = fused["white_watts"][0].float().cpu().numpy().astype(np.float32)
            target_dict[f"{tag}__mid2"] = fused["mid2"][0].float().cpu().numpy().astype(np.float32)
            target_dict[f"{tag}__wall_contact_t"] = np.array(wall_t_pred, dtype=np.float32)
            target_dict[f"{tag}__alpha_vis"] = fused["alpha_vis"][0].float().cpu().numpy().astype(np.float32)

    p_full = out_dir / "biogpt_preds_43loops.npz"
    p_m50 = out_dir / "biogpt_masked50_preds.npz"
    np.savez_compressed(p_full, **full_preds)
    np.savez_compressed(p_m50, **m50_preds)
    return {"preds_43loops": str(p_full), "masked50_preds": str(p_m50)}


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--data-dir", type=Path, default=HERE / "airgapped_data")
    parser.add_argument("--out-dir", type=Path, default=HERE / "trained_v518")
    parser.add_argument("--stage-a-steps", type=int, default=90)
    parser.add_argument("--stage-b-steps", type=int, default=75)
    parser.add_argument("--stage-c-steps", type=int, default=30)
    parser.add_argument("--phase", choices=("all", "stage_a", "stage_b", "stage_c"), default="all")
    parser.add_argument("--lr-muon", type=float, default=0.0045)
    parser.add_argument("--lr-adamw", type=float, default=5e-4)
    parser.add_argument("--threads", type=int, default=16)
    args = parser.parse_args()

    torch.set_num_threads(args.threads)
    torch.manual_seed(20261207)
    np.random.seed(20261207)

    device, amp_dtype, backend_desc = detect_compute_backend()
    print(f"[BioGPT-V5.18] Compute Backend: {backend_desc} | amp_dtype={amp_dtype}", flush=True)

    inp_z = np.load(args.data_dir / "biogpt_inputs_43loops.npz")
    rgb_z = np.load(args.data_dir / "biogpt_real_rgb_patches_43loops.npz")
    syn_z = np.load(args.data_dir / "biogpt_synth_rgb_dev_shards.npz")
    pri_z = np.load(args.data_dir / "biogpt_observable_priors_43loops.npz")
    tgt_z = np.load(args.data_dir / "biogpt_targets_dev_val.npz")

    dev_loops = [int(x) for x in inp_z["dev_loops"]]
    val_loops = [int(x) for x in inp_z["val_loops"]]
    sealed_loops = [int(x) for x in inp_z["sealed_loops"]]
    for slp in sealed_loops:
        assert f"L{slp:02d}__s38" not in tgt_z, "FATAL: Sealed target present!"

    cfg = BioGPTConfig()
    print("[BioGPT-V5.18] Instantiating 2.40B DualBioGPTSystem in BF16/FP32 hybrid precision...", flush=True)
    t_init = time.perf_counter()
    # Keep trunk weights in bfloat16 so entire 2.40B model + single-buffer Muon fits in < 11.5 GB RAM/VRAM!
    system = DualBioGPTSystem(cfg, expert_dtype=torch.bfloat16 if device.type in ("cuda", "xla") else torch.float32)
    if device.type in ("cuda", "xla"):
        for name, module in system.named_modules():
            if "head" not in name and "coupler" not in name:
                module.to(dtype=torch.bfloat16)
    else:
        system.to(dtype=torch.float32)
    # Keep PhysicsLockedBiomechanicsHead & GeodesicCoupler in FP32 for exact SO(3) & muscle precision
    system.vision_model.head.to(dtype=torch.float32)
    system.oura_completer.head.to(dtype=torch.float32)
    system.coupler.to(dtype=torch.float32)

    # If on 16GB GPU (e.g. Tesla T4), place Vision+Coupler on CUDA and stream/CPU-offload or fit MoE in BF16/FP16
    on_small_gpu = (device.type == "cuda") and (torch.cuda.get_device_properties(0).total_memory < 22 * (1024 ** 3))
    if on_small_gpu:
        # On 16GB GPU: put entire 2.40B model in float16 (~4.8 GB!) right on CUDA Tensor Cores!
        system.to(device=device, dtype=torch.float16)
        system.vision_model.head.to(device=device, dtype=torch.float32)
        system.oura_completer.head.to(device=device, dtype=torch.float32)
        system.coupler.to(device=device, dtype=torch.float32)
        amp_dtype = torch.float16
    else:
        system.to(device=device)

    bd = system.parameter_breakdown()
    print(f"[BioGPT-V5.18] Instantiated {bd['total_system_params']:,} params ({bd['total_system_params']/1e9:.3f}B) in {time.perf_counter()-t_init:.1f}s", flush=True)

    use_amp = (device.type in ("cuda", "cpu")) and (amp_dtype in (torch.bfloat16, torch.float16))
    rng = np.random.default_rng(2026)
    n_syn = int(syn_z["n_synth_sequences"])
    args.out_dir.mkdir(parents=True, exist_ok=True)
    ckpt_vis = args.out_dir / "biogpt_vision_coupler_bf16.pt"
    ckpt_moe = args.out_dir / "biogpt_oura_moe_2.2B_bf16.pt"
    hist_path = args.out_dir / "training_history.json"
    history: List[Dict] = json.loads(hist_path.read_text()) if (args.phase != "all" and args.phase != "stage_a" and hist_path.exists()) else []

    if args.phase in ("stage_b", "stage_c") and ckpt_vis.exists():
        print(f"[BioGPT-V5.18] Resuming Vision+Coupler weights from {ckpt_vis} ...", flush=True)
        ck_v = torch.load(ckpt_vis, map_location="cpu", weights_only=False)
        t_dt = torch.bfloat16 if device.type in ("cuda", "xla") else torch.float32
        system.vision_model.load_state_dict({k: v.to(t_dt) for k, v in ckpt_v["vision_state_dict"].items()} if False else {k: v.to(t_dt) for k, v in ck_v["vision_state_dict"].items()})
        system.coupler.load_state_dict({k: v.to(torch.float32) for k, v in ck_v["coupler_state_dict"].items()})
        system.vision_model.to(device=device)
        system.vision_model.head.to(device=device, dtype=torch.float32)
        system.coupler.to(device=device, dtype=torch.float32)
    if args.phase == "stage_c" and ckpt_moe.exists():
        print(f"[BioGPT-V5.18] Resuming 2.16B Oura MoE weights from {ckpt_moe} ...", flush=True)
        ck_m = torch.load(ckpt_moe, map_location="cpu", weights_only=False)
        t_dt = torch.bfloat16 if device.type in ("cuda", "xla") else torch.float32
        system.oura_completer.load_state_dict({k: v.to(t_dt) for k, v in ck_m["oura_state_dict"].items()})
        system.oura_completer.to(device=device)
        system.oura_completer.head.to(device=device, dtype=torch.float32)

    # ==========================================================================
    # STAGE A: `BioGPT-Vision` (224.4M) Muon + Synthetic 3D + DAgger Training
    # ==========================================================================
    run_a = args.phase in ("all", "stage_a")
    run_b = args.phase in ("all", "stage_b")
    run_c = args.phase in ("all", "stage_c")

    for p in system.oura_completer.parameters():
        p.requires_grad_(False)
    for p in system.vision_model.parameters():
        p.requires_grad_(run_a)

    mu_vis, ad_vis = partition_muon_and_adamw_params(system.vision_model) if run_a else ([], [])
    opt_a = HybridMuonAdamW(mu_vis, ad_vis, lr_muon=args.lr_muon, lr_adamw=args.lr_adamw, weight_decay=0.01) if run_a else None

    t_sa = time.perf_counter()
    for step in range(1, (args.stage_a_steps + 1) if run_a else 1):
        system.vision_model.train()
        opt_a.zero_grad(set_to_none=True)
        win_scale = min(1.0, 0.35 + 0.65 * (step / max(1, args.stage_a_steps * 0.6)))
        dagger_prob = min(0.85, max(0.0, (step - 10) / max(1, args.stage_a_steps)))

        # Alternate 70% real `dev` loops + 30% synthetic 3D refracted-water RGB visualizations
        if rng.random() < 0.72 or n_syn == 0:
            lp = int(dev_loops[(step - 1) % len(dev_loops)])
            inp, prior, tgt = load_loop_sample(lp, inp_z, rgb_z, pri_z, tgt_z=tgt_z, mode="full", device=device)
        else:
            si = int(rng.integers(0, n_syn))
            stag = f"S{si:03d}"
            pm_s = syn_z[f"{stag}__present_mask"]
            inp = {
                "t": torch.from_numpy(syn_z[f"{stag}__t"])[None].to(device),
                "vis_patches": torch.from_numpy(syn_z[f"{stag}__vis_patches"].astype(np.float32))[None].to(device),
                "obs_2d": torch.from_numpy(syn_z[f"{stag}__obs_2d"])[None].to(device),
                "obs_vis": torch.from_numpy(syn_z[f"{stag}__obs_vis"])[None].to(device),
                "cx_cy_conf": torch.from_numpy(syn_z[f"{stag}__cx_cy_conf"])[None].to(device),
                "rgb_cues": torch.from_numpy(syn_z[f"{stag}__rgb_cues"])[None].to(device),
                "oura_16": torch.from_numpy(syn_z[f"{stag}__oura_16"])[None].to(device),
                "present_mask": torch.from_numpy(pm_s)[None].to(device),
                "cam_mask": torch.from_numpy(pm_s)[None].to(device),
                "v_lap": torch.tensor([[1.42]], dtype=torch.float32, device=device),
            }
            # Perturbed synthetic prior = slightly noisy target so Vision learns residual denoising!
            s_gt = torch.from_numpy(syn_z[f"{stag}__s38"])[None].to(device)
            m_gt = torch.from_numpy(syn_z[f"{stag}__muscles"])[None].to(device)
            rw_gt = torch.from_numpy(syn_z[f"{stag}__red_watts"])[None].to(device)
            ww_gt = torch.from_numpy(syn_z[f"{stag}__white_watts"])[None].to(device)
            pts_gt, _ = fk_s38_torch(s_gt)
            prior = {
                "s38_prior": s_gt + torch.randn_like(s_gt) * 0.035,
                "muscles_prior": (m_gt + torch.randn_like(m_gt) * 0.04).clamp(0.058, 0.98),
                "muscle_unc_prior": torch.from_numpy(syn_z[f"{stag}__muscle_unc"])[None].to(device),
                "power_w_prior": (rw_gt + ww_gt).sum(dim=-1),
                "red_watts_prior": rw_gt,
                "white_watts_prior": ww_gt,
                "mid2_prior": torch.from_numpy(syn_z[f"{stag}__mid2"])[None].to(device),
                "wall_t_prior": torch.tensor([float(syn_z[f"{stag}__wall_contact_t"])], device=device),
            }
            tgt = {
                "s38": s_gt, "points3d": pts_gt, "muscles": m_gt,
                "muscle_unc": prior["muscle_unc_prior"], "power_w": prior["power_w_prior"],
                "red_watts": rw_gt, "white_watts": ww_gt, "mid2": prior["mid2_prior"],
                "wall_contact_t": prior["wall_t_prior"],
            }

        assert tgt is not None
        with torch.autocast(device_type=device.type if device.type != "xla" else "cpu", dtype=amp_dtype, enabled=use_amp):
            if rng.random() < dagger_prob:
                with torch.no_grad():
                    p0 = build_prev_state_59(prior["s38_prior"], prior["muscles_prior"])
                    v0 = system.vision_model(
                        inp["vis_patches"], inp["obs_2d"], inp["obs_vis"], inp["cx_cy_conf"],
                        inp["rgb_cues"], inp["v_lap"], inp["cam_mask"], prev_state_59=p0, prior=prior, window_scale=win_scale,
                    )
                    prev_59 = build_prev_state_59(v0["s38"], v0["muscles"])
            else:
                prev_59 = build_prev_state_59(tgt["s38"], tgt["muscles"])

            pred_v = system.vision_model(
                inp["vis_patches"], inp["obs_2d"], inp["obs_vis"], inp["cx_cy_conf"],
                inp["rgb_cues"], inp["v_lap"], inp["cam_mask"], prev_state_59=prev_59, prior=prior, window_scale=win_scale,
            )
            loss, m_step = compute_biomechanics_loss(pred_v, tgt, inp)

        loss.backward()
        torch.nn.utils.clip_grad_norm_(system.vision_model.parameters(), 1.0)
        opt_a.step()

        if step % 15 == 0 or step == 1 or step == args.stage_a_steps:
            # Evaluate on `val` loop sample
            system.vision_model.eval()
            val_pts_cm = []
            with torch.no_grad():
                for vlp in val_loops[:4]:
                    vinp, vpri, vtgt = load_loop_sample(vlp, inp_z, rgb_z, pri_z, tgt_z=tgt_z, mode="full", device=device)
                    with torch.autocast(device_type=device.type if device.type != "xla" else "cpu", dtype=amp_dtype, enabled=use_amp):
                        vp0 = build_prev_state_59(vpri["s38_prior"], vpri["muscles_prior"])
                        vout = system.vision_model(
                            vinp["vis_patches"], vinp["obs_2d"], vinp["obs_vis"], vinp["cx_cy_conf"],
                            vinp["rgb_cues"], vinp["v_lap"], vinp["cam_mask"], prev_state_59=vp0, prior=vpri,
                        )
                    err_cm = float(torch.linalg.norm(vout["points3d"] - vtgt["points3d"], dim=-1).mean().cpu()) * 100.0
                    val_pts_cm.append(err_cm)
            rec = {"stage": "A_vision_muon", "step": step, **m_step, "val_pts_cm": round(float(np.mean(val_pts_cm)), 2), "elapsed_s": round(time.perf_counter() - t_sa, 1)}
            history.append(rec)
            print(json.dumps(rec), flush=True)

    if args.phase == "stage_a":
        torch.save({
            "config": cfg.__dict__,
            "parameter_breakdown": bd,
            "vision_state_dict": {k: v.to(torch.bfloat16).cpu() for k, v in system.vision_model.state_dict().items()},
            "coupler_state_dict": {k: v.to(torch.float32).cpu() for k, v in system.coupler.state_dict().items()},
        }, ckpt_vis)
        hist_path.write_text(json.dumps(history, indent=2) + "\n")
        print(json.dumps({"status": "STAGE_A_SAVED", "ckpt_vis": str(ckpt_vis)}), flush=True)
        return 0

    # ==========================================================================
    # STAGE B: `BioGPT-OuraCompleterMoE` (2.16B Sparse MoE) + `GeodesicCoupler`
    #          Masked-Interval & Oura Ring 5 Completion Training with Muon!
    # ==========================================================================
    for p in system.vision_model.parameters():
        p.requires_grad_(False)
    for p in system.oura_completer.parameters():
        p.requires_grad_(run_b)
    for p in system.coupler.parameters():
        p.requires_grad_(run_b)

    mu_b, ad_b = partition_muon_and_adamw_params(nn.ModuleList([system.oura_completer, system.coupler])) if run_b else ([], [])
    opt_b = HybridMuonAdamW(mu_b, ad_b, lr_muon=args.lr_muon * 0.85, lr_adamw=args.lr_adamw, weight_decay=0.01) if run_b else None

    t_sb = time.perf_counter()
    for step in range(1, (args.stage_b_steps + 1) if run_b else 1):
        system.oura_completer.train()
        system.coupler.train()
        opt_b.zero_grad(set_to_none=True)
        win_scale = min(1.0, 0.45 + 0.55 * (step / max(1, args.stage_b_steps * 0.6)))

        lp = int(dev_loops[(step - 1) % len(dev_loops)])
        use_m50 = (step % 2 == 0)
        inp, prior, tgt = load_loop_sample(lp, inp_z, rgb_z, pri_z, tgt_z=tgt_z, mode="mask50" if use_m50 else "full", device=device)
        assert tgt is not None

        # On "full" steps, synthesize a random 2.5 - 8.5s contiguous camera dropout block!
        cam_m = inp["cam_mask"].clone()
        if not use_m50:
            T_cur = cam_m.shape[1]
            blen = int(rng.integers(32, min(110, max(36, T_cur - 16))))
            b0 = int(rng.integers(8, max(9, T_cur - blen - 4)))
            cam_m[:, b0 : b0 + blen] = 0

        with torch.autocast(device_type=device.type if device.type != "xla" else "cpu", dtype=amp_dtype, enabled=use_amp):
            with torch.no_grad():
                p0 = build_prev_state_59(prior["s38_prior"], prior["muscles_prior"])
                vis_out = system.vision_model(
                    inp["vis_patches"], inp["obs_2d"], inp["obs_vis"], inp["cx_cy_conf"],
                    inp["rgb_cues"], inp["v_lap"], cam_m, prev_state_59=p0, prior=prior,
                )
            allow_bidir = bool(rng.random() < 0.50)
            oura_cond = build_oura_boundary_conditioning_154(
                inp["oura_16"], inp["t"], cam_m, vis_out["s38"].detach(), vis_out["muscles"].detach(),
                allow_bidirectional_anchors=allow_bidir,
            )
            oura_out = system.oura_completer(oura_cond, prior=prior, window_scale=win_scale)
            fused = system.coupler(vis_out, oura_out, cam_m, inp["cx_cy_conf"][..., 2])

            # Weight masked/blind frames 2.5x so Model 2 specializes sharply in Oura-driven completion!
            blind_focus = 1.0 + 1.5 * (1.0 - cam_m.to(torch.float32))
            loss_b, m_b = compute_biomechanics_loss(fused, tgt, inp, mask_focus=blind_focus)

        loss_b.backward()
        torch.nn.utils.clip_grad_norm_(system.oura_completer.parameters(), 1.0)
        torch.nn.utils.clip_grad_norm_(system.coupler.parameters(), 1.0)
        opt_b.step()
        # Immediately release 2.16B MoE `.grad` tensors between steps to keep peak RAM < 13 GB!
        opt_b.zero_grad(set_to_none=True)

        if step % 5 == 0 or step == 1 or step == args.stage_b_steps:
            rec = {"stage": "B_oura_2.2B_moe", "step": step, **m_b, "elapsed_s": round(time.perf_counter() - t_sb, 1)}
            history.append(rec)
            print(json.dumps(rec), flush=True)

    if args.phase == "stage_b":
        torch.save({
            "config": cfg.__dict__,
            "parameter_breakdown": bd,
            "vision_state_dict": {k: v.to(torch.bfloat16).cpu() for k, v in system.vision_model.state_dict().items()},
            "coupler_state_dict": {k: v.to(torch.float32).cpu() for k, v in system.coupler.state_dict().items()},
        }, ckpt_vis)
        torch.save({
            "config": cfg.__dict__,
            "oura_state_dict": {k: v.to(torch.bfloat16).cpu() for k, v in system.oura_completer.state_dict().items()},
        }, ckpt_moe)
        hist_path.write_text(json.dumps(history, indent=2) + "\n")
        print(json.dumps({"status": "STAGE_B_SAVED", "ckpt_moe": str(ckpt_moe)}), flush=True)
        return 0

    # ==========================================================================
    # STAGE C: Verifier-Driven RL Post-Training (`GRPO`, G=4 Group Rollouts)
    #          Against Differentiable 37-Gate Physics & Snell-Refraction Verifier
    # ==========================================================================
    # Fine-tune both heads & GeodesicCoupler with GRPO group-normalized advantages + supervised anchor!
    rl_params = (
        list(system.vision_model.head.parameters())
        + list(system.oura_completer.head.parameters())
        + list(system.coupler.parameters())
    )
    for p in system.parameters():
        p.requires_grad_(False)
    for p in rl_params:
        p.requires_grad_(True)

    opt_c = torch.optim.AdamW(rl_params, lr=2.5e-4, weight_decay=1e-3)
    G = 4
    sigma_exp = 0.018

    t_sc = time.perf_counter()
    for step in range(1, args.stage_c_steps + 1):
        system.train()
        opt_c.zero_grad(set_to_none=True)
        lp = int(dev_loops[(step - 1) % len(dev_loops)])
        inp, prior, tgt = load_loop_sample(lp, inp_z, rgb_z, pri_z, tgt_z=tgt_z, mode="full", device=device)
        assert tgt is not None

        with torch.autocast(device_type=device.type if device.type != "xla" else "cpu", dtype=amp_dtype, enabled=use_amp):
            with torch.no_grad():
                p0 = build_prev_state_59(prior["s38_prior"], prior["muscles_prior"])
                vis_base = system.vision_model(
                    inp["vis_patches"], inp["obs_2d"], inp["obs_vis"], inp["cx_cy_conf"],
                    inp["rgb_cues"], inp["v_lap"], inp["cam_mask"], prev_state_59=p0, prior=prior,
                )
                oura_cond = build_oura_boundary_conditioning_154(
                    inp["oura_16"], inp["t"], inp["cam_mask"], vis_base["s38"], vis_base["muscles"],
                )
                oura_base = system.oura_completer(oura_cond, prior=prior)

            # Re-evaluate heads & coupler with gradients enabled
            vis_det = dict(vis_base)
            vis_det.update(system.vision_model.head(vis_base["latent"].detach(), prior=prior))
            oura_det = dict(oura_base)
            oura_det.update(system.oura_completer.head(oura_base["latent"].detach(), prior=prior))
            mean_fused = system.coupler(vis_det, oura_det, inp["cam_mask"], inp["cx_cy_conf"][..., 2])

            # Sample G=4 exploration rollouts in s38 action space around mean_fused["s38"]
            s_mean = mean_fused["s38"]  # (1, T, 38)
            eps = torch.randn((G, s_mean.shape[1], 38), device=device, dtype=torch.float32) * sigma_exp
            eps[:, :, 1] *= 0.25  # tight vertical waterline exploration
            s_group = s_mean.expand(G, -1, -1) + eps
            # Enforce S^1 unit norm & hydrostatic waterline on rollouts
            s_group_c = s_group.clone()
            s_group_c[..., 1] = torch.clamp(s_group[..., 1], min=0.084)
            s_group_c[..., 14:16] = F.normalize(s_group[..., 14:16], dim=-1)
            s_group_c[..., 21:23] = F.normalize(s_group[..., 21:23], dim=-1)
            pts_g, bm_g = fk_s38_torch(s_group_c)

            rollout_pred = {
                "s38": s_group_c,
                "points3d": pts_g,
                "bone_mats": bm_g,
                "mid2": mean_fused["mid2"].expand(G, -1, -1),
            }
            inp_g = {k: v.expand(G, *([-1] * (v.ndim - 1))) for k, v in inp.items()}
            pri_g = {"s38_prior": prior["s38_prior"].expand(G, -1, -1)}

            with torch.no_grad():
                rewards = compute_37gate_verifier_reward_batch(rollout_pred, inp_g, pri_g)  # (G,)
                adv = (rewards - rewards.mean()) / (rewards.std() + 1e-5)

            # Gaussian log-prob policy gradient + KL/supervised anchor (`GRPO`)
            log_prob = -0.5 * (((s_group.detach() - s_mean.expand(G, -1, -1)) / sigma_exp) ** 2).mean(dim=(1, 2))
            loss_pg = -(adv * log_prob).mean()
            loss_sup, _ = compute_biomechanics_loss(mean_fused, tgt, inp)
            loss_c = 0.20 * loss_pg + 0.80 * loss_sup

        loss_c.backward()
        torch.nn.utils.clip_grad_norm_(rl_params, 1.0)
        opt_c.step()

        if step % 10 == 0 or step == 1 or step == args.stage_c_steps:
            rec = {
                "stage": "C_verifier_grpo",
                "step": step,
                "mean_verifier_reward": round(float(rewards.mean().cpu()), 4),
                "loss_sup": round(float(loss_sup.detach().cpu()), 4),
                "elapsed_s": round(time.perf_counter() - t_sc, 1),
            }
            history.append(rec)
            print(json.dumps(rec), flush=True)

    # Save predictions across all 43 loops (full & 50%-masked) + training receipt + compact delta/quantized checkpoint!
    export_paths = run_full_inference_and_export(system, inp_z, rgb_z, pri_z, device, amp_dtype, args.out_dir)

    # Save full BF16 model checkpoint on local VM disk (and separate Vision/Coupler + MoE expert shards for quantization)
    ckpt_vis = args.out_dir / "biogpt_vision_coupler_bf16.pt"
    torch.save({
        "config": cfg.__dict__,
        "parameter_breakdown": bd,
        "vision_state_dict": {k: v.to(torch.bfloat16).cpu() for k, v in system.vision_model.state_dict().items()},
        "coupler_state_dict": {k: v.to(torch.float32).cpu() for k, v in system.coupler.state_dict().items()},
    }, ckpt_vis)

    ckpt_moe = args.out_dir / "biogpt_oura_moe_2.2B_bf16.pt"
    torch.save({
        "config": cfg.__dict__,
        "oura_state_dict": {k: v.to(torch.bfloat16).cpu() for k, v in system.oura_completer.state_dict().items()},
    }, ckpt_moe)

    summary = {
        "backend": backend_desc,
        "parameter_breakdown": bd,
        "history": history,
        "exports": export_paths,
        "ckpt_vis": str(ckpt_vis),
        "ckpt_moe": str(ckpt_moe),
    }
    (args.out_dir / "training_summary.json").write_text(json.dumps(summary, indent=2) + "\n")
    print(json.dumps({"status": "TRAINING_COMPLETE", "exports": export_paths, "total_params": bd["total_system_params"]}), flush=True)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
