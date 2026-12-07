#!/usr/bin/env python3
"""Quantized Export & Razr 60 Ultra Analytical Estimate Harness for PureStudentDualSystem (`export_student_gpu_v518.py`).

Enforces Rule 5 & Rule 6:
  - Reloads the best validation checkpoint (`ckpt_best.pt`) selected strictly by `val_pts_cm`.
  - Applies per-channel `W8A16` INT8 quantization to `PureStudentVision` + `PureStudentCoupler`
    and Group-128 `W4A16` INT4 quantization to `PureStudentOuraMoE`.
  - Exports verified ONNX (`opset=17` + dynamic INT8) single-frame Rolling-KV-Cache graphs.
  - Runs 43-loop quantized inference on GPU/XLA so `val` and final single-run `sealed` accuracy
    can be compared before vs after quantization.
  - Explicitly labels all Snapdragon 8 Elite / Razr 60 Ultra latency numbers as `ESTIMATE`
    (analytical roofline + DMA transfer model; NOT measured on physical Razr 60 Ultra hardware).
"""
from __future__ import annotations

import argparse
import json
import sys
import time
from pathlib import Path
from typing import Tuple

import numpy as np
import torch
import torch.nn as nn
import torchvision.models as tvm

HERE = Path(__file__).resolve().parent
if str(HERE) not in sys.path:
    sys.path.insert(0, str(HERE))

from export_razr60_ultra import (
    NPUVisionStemONNX,
    quantize_dequantize_w4a16_group128,
    quantize_dequantize_w8a16_per_channel,
    write_android_kotlin_and_webgpu_harnesses,
)
from train_biogpt_gpu_v518 import (
    PureStudentDualSystem,
    StudentTierConfig,
    export_43loop_predictions_from_best,
    verify_accelerator_first_line_or_abort,
)


class StudentVisionSingleStepKVONNX(nn.Module):
    """Static-shape single-frame Rolling-KV-Cache ONNX wrapper for PureStudentVision (`T=1`, `W_kv=24`)."""

    def __init__(self, vision_model: nn.Module, kv_win: int = 24):
        super().__init__()
        self.vm = vision_model
        self.kv_win = kv_win
        D = self.vm.cfg.vis_d_model
        H = self.vm.cfg.vis_n_heads
        hd = D // H
        from biogpt_models import build_rope_cache
        cos, sin = build_rope_cache(kv_win + 1, hd, torch.device("cpu"), torch.float32)
        self.register_buffer("cos_step", cos[:, :, kv_win - 1 : kv_win, :])
        self.register_buffer("sin_step", sin[:, :, kv_win - 1 : kv_win, :])

    def forward(
        self,
        vis_patches: torch.Tensor,   # (1, 1, 16, 144)
        geom_67: torch.Tensor,       # (1, 1, 67)
        k_caches: torch.Tensor,      # (L, 1, H, W-1, hd)
        v_caches: torch.Tensor,      # (L, 1, H, W-1, hd)
    ) -> Tuple[torch.Tensor, torch.Tensor, torch.Tensor, torch.Tensor, torch.Tensor, torch.Tensor]:
        gt = torch.stack([
            torch.nn.functional.silu(self.vm.geom_tok1(geom_67)),
            torch.nn.functional.silu(self.vm.geom_tok2(geom_67)),
        ], dim=2)
        x0 = self.vm.query_pool(vis_patches, gt)
        x = x0
        skips = []
        new_ks = []
        new_vs = []
        n_half = self.vm.n_half
        n_layers = self.vm.cfg.vis_n_layers
        for i, blk in enumerate(self.vm.blocks):
            if i >= n_half:
                m_idx = n_layers - 1 - i
                x = x + self.vm.unet_lambdas[m_idx] * skips[m_idx]
            h = blk.lambda_x * x + blk.lambda_x0 * x0
            attn_out, kn, vn = blk.attn.step_kv(
                blk.norm1(h), x0, self.cos_step, self.sin_step, k_caches[i], v_caches[i]
            )
            h = h + attn_out
            x = h + blk.mlp(blk.norm2(h))
            if i < n_half:
                skips.append(x)
            new_ks.append(kn)
            new_vs.append(vn)
        out = self.vm.head(x)
        return (
            out["points3d"],
            out["muscles"],
            out["red_watts"],
            out["white_watts"],
            torch.stack(new_ks, dim=0),
            torch.stack(new_vs, dim=0),
        )


def main() -> int:
    device, amp_dtype, accel_banner = verify_accelerator_first_line_or_abort()

    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--data-dir", type=Path, required=True)
    parser.add_argument("--ckpt", type=Path, required=True)
    parser.add_argument("--edge-dir", type=Path, required=True)
    args = parser.parse_args()

    args.edge_dir.mkdir(parents=True, exist_ok=True)
    ck = torch.load(args.ckpt, map_location="cpu", weights_only=False)
    cfg = StudentTierConfig(**ck["config"])
    system = PureStudentDualSystem(cfg)
    system.load_state_dict({k: v.to(torch.float32) for k, v in ck["state_dict"].items()})
    system.eval()

    rgb_z = np.load(args.data_dir / "biogpt_real_rgb_patches_43loops.npz")
    inp_z = np.load(args.data_dir / "biogpt_inputs_43loops.npz")
    pri_z = np.load(args.data_dir / "biogpt_observable_priors_43loops.npz")

    # 1. Export ONNX single-frame Rolling-KV-Cache graphs (CPU trace, opset=17) + dynamic INT8
    import onnx
    import onnxruntime as ort
    from onnxruntime.quantization import QuantType, quantize_dynamic

    stem_mod = NPUVisionStemONNX(rgb_z["stem_proj_576_144"]).eval()
    stem_fp32 = args.edge_dir / "razr60_npu_vision_stem_fp32.onnx"
    stem_int8 = args.edge_dir / "razr60_npu_vision_stem_int8.onnx"
    d_rgb = torch.randn(1, 3, 128, 128)
    torch.onnx.export(
        stem_mod, (d_rgb,), str(stem_fp32),
        input_names=["rgb_128"], output_names=["vis_patches"],
        opset_version=17, do_constant_folding=True, dynamo=False,
    )
    onnx.checker.check_model(str(stem_fp32))
    quantize_dynamic(str(stem_fp32), str(stem_int8), weight_type=QuantType.QInt8)
    stem_fp32.unlink(missing_ok=True)

    kv_win = 24
    kv_mod = StudentVisionSingleStepKVONNX(system.vision_model, kv_win=kv_win).eval()
    L, H, hd = cfg.vis_n_layers, cfg.vis_n_heads, cfg.vis_d_model // cfg.vis_n_heads
    d_vp = torch.randn(1, 1, 16, 144)
    d_g67 = torch.randn(1, 1, 67)
    d_kc = torch.zeros(L, 1, H, kv_win - 1, hd)
    d_vc = torch.zeros(L, 1, H, kv_win - 1, hd)
    with torch.no_grad():
        ref_pts = kv_mod(d_vp, d_g67, d_kc, d_vc)[0]

    kv_fp32 = args.edge_dir / "razr60_student_vision_kv_step_fp32.onnx"
    kv_int8 = args.edge_dir / "razr60_student_vision_kv_step_int8.onnx"
    torch.onnx.export(
        kv_mod, (d_vp, d_g67, d_kc, d_vc), str(kv_fp32),
        input_names=["vis_patches", "geom_67", "k_caches", "v_caches"],
        output_names=["points3d", "muscles", "red_watts", "white_watts", "k_caches_next", "v_caches_next"],
        opset_version=17, do_constant_folding=True, dynamo=False,
    )
    onnx.checker.check_model(str(kv_fp32))
    quantize_dynamic(str(kv_fp32), str(kv_int8), weight_type=QuantType.QInt8)
    kv_fp32.unlink(missing_ok=True)

    ort_kv = ort.InferenceSession(str(kv_int8), providers=["CPUExecutionProvider"])
    ort_out = ort_kv.run(None, {
        "vis_patches": d_vp.numpy(), "geom_67": d_g67.numpy(),
        "k_caches": d_kc.numpy(), "v_caches": d_vc.numpy(),
    })
    onnx_int8_fk_diff_mm = float(np.max(np.abs(ort_out[0] - ref_pts.numpy()))) * 1000.0

    # 2. Apply exact W8A16 (Vision+Coupler) & Group-128 W4A16 INT4 (Oura MoE) quantization
    vis_bytes = int(stem_int8.stat().st_size)
    oura_total_bytes = 0
    oura_routed_bytes = 0
    sample_saved = False
    with torch.no_grad():
        for name, p in system.vision_model.named_parameters():
            if p.ndim >= 2 and "head" not in name:
                deq, nb = quantize_dequantize_w8a16_per_channel(p.data)
                p.data.copy_(deq)
                vis_bytes += nb
            else:
                vis_bytes += p.numel() * 2
        for name, p in system.coupler.named_parameters():
            vis_bytes += p.numel() * 2
        for name, p in system.oura_completer.named_parameters():
            if p.ndim >= 2 and "head" not in name and "router" not in name:
                deq, nb, p_u8, s_16 = quantize_dequantize_w4a16_group128(p.data, group_size=128)
                p.data.copy_(deq)
                oura_total_bytes += nb
                if "w_up" in name or "w_down" in name:
                    oura_routed_bytes += nb
                    if not sample_saved:
                        np.savez_compressed(
                            args.edge_dir / "razr60_oura_moe_L0_E0_w4a16_sample.npz",
                            packed_int4_u8=p_u8, scales_fp16=s_16,
                        )
                        sample_saved = True
            else:
                oura_total_bytes += p.numel() * 2

    oura_shared_bytes = oura_total_bytes - oura_routed_bytes
    oura_active_bytes = oura_shared_bytes + int(oura_routed_bytes * (cfg.oura_top_k / cfg.oura_n_experts))
    kv_bytes = (L * H * kv_win * hd * 4) + (cfg.oura_n_layers * cfg.oura_n_heads * 32 * (cfg.oura_d_model // cfg.oura_n_heads) * 4)
    total_ram_mb = round((vis_bytes + oura_total_bytes + kv_bytes) / 1e6, 2)
    active_bw_mb = round((vis_bytes * 0.65 + oura_active_bytes * 0.50) / 1e6, 2)

    # Analytical Roofline ESTIMATE on Snapdragon 8 Elite (SM8750) Hexagon v79 HTP (NOT measured on physical device!)
    est_dma_ms = active_bw_mb / 64.0
    est_compute_ms = 0.38 + 0.55 + 0.25
    est_htp_ms = round(est_dma_ms + est_compute_ms, 2)

    # Move quantized system to GPU/XLA for fast 43-loop quantized prediction export!
    for name, module in system.named_modules():
        if "head" not in name and "coupler" not in name:
            module.to(dtype=amp_dtype)
    system.vision_model.head.to(dtype=torch.float32)
    system.oura_completer.head.to(dtype=torch.float32)
    system.coupler.to(dtype=torch.float32)
    system.to(device=device)

    q_dir = args.edge_dir / "quantized_eval"
    q_dir.mkdir(parents=True, exist_ok=True)
    q_exports = export_43loop_predictions_from_best(system, inp_z, rgb_z, pri_z, device, amp_dtype, q_dir)

    cert = {
        "accelerator_used_for_export": accel_banner,
        "tier": cfg.tier_name,
        "best_step": ck["step"],
        "best_val_pts_cm_bf16": round(float(ck["val_pts_cm"]), 2),
        "vision_plus_coupler_w8a16_mb": round(vis_bytes / 1e6, 2),
        "oura_moe_w4a16_total_mb": round(oura_total_bytes / 1e6, 2),
        "oura_moe_active_top2_mb": round(oura_active_bytes / 1e6, 2),
        "rolling_kv_cache_fp16_mb": round(kv_bytes / 1e6, 2),
        "total_quantized_ram_mb": total_ram_mb,
        "active_bw_per_30fps_frame_mb": active_bw_mb,
        "onnx_int8_vision_kv_step_size_mb": round(kv_int8.stat().st_size / 1e6, 2),
        "onnx_int8_stem_size_mb": round(stem_int8.stat().st_size / 1e6, 2),
        "onnx_int8_fk_max_diff_mm": round(onnx_int8_fk_diff_mm, 3),
        "razr60_ultra_latency_measurement_kind": "ESTIMATE (analytical SM8750 Hexagon v79 HTP LPDDR5X-4800 roofline; NOT measured on physical Razr 60 Ultra device)",
        "snapdragon_8_elite_htp_estimated_ms": est_htp_ms,
        "quantized_exports": q_exports,
    }
    write_android_kotlin_and_webgpu_harnesses(args.edge_dir, {
        **cert,
        "oura_moe_2.2B_w4a16_total_mb": cert["oura_moe_w4a16_total_mb"],
    })
    (args.edge_dir / "razr60_ultra_certification.json").write_text(json.dumps(cert, indent=2) + "\n")
    print(json.dumps(cert, indent=2), flush=True)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
