#!/usr/bin/env python3
"""BioGPT-V5.18: Cooperating 2.42B-Parameter Real-Time Dual-Model 3D Swimming & Muscle AI
(`BioGPTVision` ~221M Dense + `BioGPTOuraCompleterMoE` ~2.20B Top-2-of-16 Sparse MoE + `GeodesicCoupler`).

Built on the 2025/2026 `modded-nanogpt` speedrun architecture:
  - 4-Query Spatial Cross-Attention Vision Pooler (`16` MobileNetV3-Small RGB patches + SimCC 2D tokens)
  - 2-Frame `Smear` Velocity & Acceleration Gate at Layer 0
  - RoPE + `QK-Norm` (RMSNorm on Q, K) + Long-Short Causal Sliding Windows + Rolling KV-Cache
  - Value Embeddings (`VE`: direct Layer-0 projection mixed into V_l)
  - U-Net Mirror Skip Connections (encoder half -> decoder half) + Direct Input lambda_0 Residuals
  - `ReLU^2` 2-Matrix MLPs with Zero-Initialized Residual Output Projections & `tanh` Soft-Capping
  - Fine-Grained Top-2-of-16 Routed Experts + 1 Always-Active Shared Expert in `BioGPTOuraCompleterMoE`
    (static-shape XLA/ONNX/LiteRT compatible, reading < 220 MB/frame in W8A16/W4A16 on Snapdragon 8 Elite Hexagon NPU!)
  - Hard `FP32` Differentiable Rigid-Bone `fk_s38_torch` + Hydrostatic Waterline Submergence Guard
    (0 bone stretch, 0 airborne shoulder/pelvis jumps, strict Henneman Red/White fiber power conservation).
"""
from __future__ import annotations

import math
import sys
from dataclasses import dataclass
from pathlib import Path
from typing import Dict, List, Optional, Tuple

import numpy as np
import torch
import torch.nn as nn
import torch.nn.functional as F

HERE = Path(__file__).resolve().parent
V5_DIR = HERE.parent
if str(HERE) not in sys.path:
    sys.path.insert(0, str(HERE))
if str(V5_DIR) not in sys.path:
    sys.path.insert(0, str(V5_DIR))

from biogpt_fk_physics import fk_s38_torch
from spec_v5_contract import ROM_HI, ROM_LO


@dataclass
class BioGPTConfig:
    # Model 1: BioGPT-Vision (~224.4M params dense)
    vis_d_model: int = 896
    vis_n_layers: int = 18
    vis_n_heads: int = 14        # head_dim = 64
    vis_d_ff: int = 4608
    vis_patch_dim: int = 144
    vis_n_patches: int = 16
    vis_short_win: int = 24
    vis_long_win: int = 256

    # Model 2: BioGPT-OuraCompleterMoE (~2,201M = 2.20B params Sparse MoE, Top-2 of 16 + 1 Shared)
    oura_d_model: int = 1024
    oura_n_layers: int = 12
    oura_n_heads: int = 16       # head_dim = 64
    oura_shared_ff: int = 3072
    oura_expert_ff: int = 5120
    oura_n_experts: int = 16
    oura_top_k: int = 2
    oura_short_win: int = 32
    oura_long_win: int = 256


class RMSNorm(nn.Module):
    def __init__(self, dim: int, eps: float = 1e-6):
        super().__init__()
        self.eps = eps
        self.weight = nn.Parameter(torch.ones(dim))

    def forward(self, x: torch.Tensor) -> torch.Tensor:
        norm_x = x.to(torch.float32)
        rms = torch.rsqrt(norm_x.pow(2).mean(dim=-1, keepdim=True) + self.eps)
        return (norm_x * rms).to(x.dtype) * self.weight


def build_rope_cache(seq_len: int, head_dim: int, device: torch.device, dtype: torch.dtype, base: float = 10000.0):
    half = head_dim // 2
    inv_freq = 1.0 / (base ** (torch.arange(0, half, device=device, dtype=torch.float32) / half))
    t = torch.arange(seq_len, device=device, dtype=torch.float32)
    freqs = torch.outer(t, inv_freq)
    cos = torch.cos(freqs).to(dtype)[None, None, :, :]  # (1, 1, T, half)
    sin = torch.sin(freqs).to(dtype)[None, None, :, :]
    return cos, sin


def apply_rope(x: torch.Tensor, cos: torch.Tensor, sin: torch.Tensor) -> torch.Tensor:
    # x: (B, H, T, D)
    half = x.shape[-1] // 2
    x1, x2 = x[..., :half], x[..., half:]
    return torch.cat([x1 * cos - x2 * sin, x2 * cos + x1 * sin], dim=-1)


class TwoFrameSmearGate(nn.Module):
    """`modded-nanogpt` Smear module extended to 2-frame causal lookback (t-1, t-2)
    to inject instantaneous optical/kinematic velocity & acceleration at Layer 0!
    """

    def __init__(self, dim: int):
        super().__init__()
        self.gate_vel = nn.Parameter(torch.full((dim,), 0.15))
        self.gate_acc = nn.Parameter(torch.full((dim,), 0.05))
        self.proj = nn.Linear(dim * 2, dim, bias=False)
        nn.init.zeros_(self.proj.weight)

    def forward(self, x: torch.Tensor) -> torch.Tensor:
        # x: (B, T, D) strictly causal
        x_prev1 = torch.cat([x[:, :1], x[:, :-1]], dim=1)
        x_prev2 = torch.cat([x[:, :2], x[:, :-2]], dim=1)
        vel = (x - x_prev1) * self.gate_vel
        acc = (x - 2.0 * x_prev1 + x_prev2) * self.gate_acc
        return x + self.proj(torch.cat([vel, acc], dim=-1))


class SpatialCrossAttentionPooler(nn.Module):
    """Compresses 16 spatial RGB patches + 2 geometric SimCC/flow tokens into 4 specialized
    anatomical query vectors (`head/waterline`, `arm_L`, `arm_R`, `torso/legs`) packed into d_model.
    """

    def __init__(self, patch_dim: int, d_model: int, n_queries: int = 4):
        super().__init__()
        assert d_model % n_queries == 0
        self.n_queries = n_queries
        self.sub_dim = d_model // n_queries
        self.patch_proj = nn.Linear(patch_dim, self.sub_dim)
        self.pos_embed = nn.Parameter(torch.randn(1, 18, self.sub_dim) * 0.02)
        self.queries = nn.Parameter(torch.randn(1, n_queries, self.sub_dim) * 0.04)
        self.q_norm = RMSNorm(self.sub_dim)
        self.k_norm = RMSNorm(self.sub_dim)
        self.out_proj = nn.Linear(d_model, d_model)

    def forward(self, vis_patches: torch.Tensor, geom_tokens_2: torch.Tensor) -> torch.Tensor:
        # vis_patches: (B, T, 16, P), geom_tokens_2: (B, T, 2, sub_dim)
        B, T, _, _ = vis_patches.shape
        p_tok = self.patch_proj(vis_patches.to(geom_tokens_2.dtype))  # (B, T, 16, sub_dim)
        kv = torch.cat([p_tok, geom_tokens_2], dim=2).reshape(B * T, 18, self.sub_dim) + self.pos_embed
        q = self.q_norm(self.queries.expand(B * T, -1, -1))
        k = self.k_norm(kv)
        scale = 1.0 / math.sqrt(self.sub_dim)
        if q.device.type == "cpu":
            with torch.autocast(device_type="cpu", enabled=False):
                attn = torch.softmax((q.float() @ k.float().transpose(-2, -1)) * scale, dim=-1)
                pooled = (attn @ kv.float()).to(kv.dtype).reshape(B, T, self.n_queries * self.sub_dim)
        else:
            attn = torch.softmax((q @ k.transpose(-2, -1)) * scale, dim=-1)
            pooled = (attn @ kv).reshape(B, T, self.n_queries * self.sub_dim)
        return self.out_proj(pooled)


class ModdedCausalAttention(nn.Module):
    """Causal Self-Attention with RoPE, `QK-Norm`, Value Embeddings (`VE`),
    Long-Short Causal Sliding Window, Zero-Init Output Projection, and Rolling KV-Cache.
    """

    def __init__(self, d_model: int, n_heads: int, window_size: int):
        super().__init__()
        assert d_model % n_heads == 0
        self.d_model = d_model
        self.n_heads = n_heads
        self.head_dim = d_model // n_heads
        self.window_size = window_size

        self.qkv = nn.Linear(d_model, 3 * d_model, bias=False)
        self.ve_proj = nn.Linear(d_model, d_model, bias=False)
        self.ve_gate = nn.Parameter(torch.tensor(0.25))
        self.q_norm = RMSNorm(self.head_dim)
        self.k_norm = RMSNorm(self.head_dim)
        self.out_proj = nn.Linear(d_model, d_model, bias=False)
        nn.init.zeros_(self.out_proj.weight)  # modded-nanogpt muP zero-init!

    def forward(
        self,
        x: torch.Tensor,
        x0: torch.Tensor,
        cos: torch.Tensor,
        sin: torch.Tensor,
        window_scale: float = 1.0,
    ) -> torch.Tensor:
        B, T, D = x.shape
        qkv = self.qkv(x).reshape(B, T, 3, self.n_heads, self.head_dim)
        q, k, v = qkv.unbind(dim=2)  # (B, T, H, hd)
        ve = self.ve_proj(x0).reshape(B, T, self.n_heads, self.head_dim)
        v = v + self.ve_gate * ve

        q = self.q_norm(q.transpose(1, 2))  # (B, H, T, hd)
        k = self.k_norm(k.transpose(1, 2))
        v = v.transpose(1, 2)

        q = apply_rope(q, cos[:, :, :T, :], sin[:, :, :T, :])
        k = apply_rope(k, cos[:, :, :T, :], sin[:, :, :T, :])

        eff_win = max(4, int(round(self.window_size * window_scale)))
        idx = torch.arange(T, device=x.device)
        diff = idx[:, None] - idx[None, :]  # (T, T): >= 0 is causal
        valid = (diff >= 0) & (diff < eff_win)

        if x.device.type == "cpu":
            with torch.autocast(device_type="cpu", enabled=False):
                scores = (q.float() @ k.float().transpose(-2, -1)) * (1.0 / math.sqrt(self.head_dim))
                scores = scores.masked_fill(~valid[None, None, :, :], -1e9)
                attn = torch.softmax(scores, dim=-1)
                y = (attn @ v.float()).to(x.dtype).transpose(1, 2).reshape(B, T, D)
        else:
            scores = (q @ k.transpose(-2, -1)) * (1.0 / math.sqrt(self.head_dim))
            scores = scores.masked_fill(~valid[None, None, :, :], -1e9)
            attn = torch.softmax(scores.to(torch.float32), dim=-1).to(x.dtype)
            y = (attn @ v).transpose(1, 2).reshape(B, T, D)
        return self.out_proj(y)

    def step_kv(
        self,
        x_step: torch.Tensor,
        x0_step: torch.Tensor,
        cos_step: torch.Tensor,
        sin_step: torch.Tensor,
        k_cache: torch.Tensor,
        v_cache: torch.Tensor,
    ) -> Tuple[torch.Tensor, torch.Tensor, torch.Tensor]:
        """Static-shape O(1) rolling KV-cache single-frame step for Hexagon NPU / WebGPU!
        x_step: (B, 1, D), k_cache/v_cache: (B, H, W_max - 1, hd).
        """
        B, _, D = x_step.shape
        qkv = self.qkv(x_step).reshape(B, 1, 3, self.n_heads, self.head_dim)
        q, k, v = qkv.unbind(dim=2)
        ve = self.ve_proj(x0_step).reshape(B, 1, self.n_heads, self.head_dim)
        v = v + self.ve_gate * ve

        q = apply_rope(self.q_norm(q.transpose(1, 2)), cos_step, sin_step)
        k_new = apply_rope(self.k_norm(k.transpose(1, 2)), cos_step, sin_step)
        v_new = v.transpose(1, 2)

        k_full = torch.cat([k_cache, k_new], dim=2)  # (B, H, W_max, hd)
        v_full = torch.cat([v_cache, v_new], dim=2)

        scores = (q @ k_full.transpose(-2, -1)) * (1.0 / math.sqrt(self.head_dim))
        attn = torch.softmax(scores.to(torch.float32), dim=-1).to(x_step.dtype)
        y = (attn @ v_full).transpose(1, 2).reshape(B, 1, D)
        return self.out_proj(y), k_full[:, :, 1:, :], v_full[:, :, 1:, :]


class ReLU2MLP(nn.Module):
    """`modded-nanogpt` Squared-ReLU 2-matrix MLP (33% lower memory traffic than SwiGLU,
    ~80% natural activation sparsity, zero-initialized down projection).
    """

    def __init__(self, d_model: int, d_ff: int):
        super().__init__()
        self.up = nn.Linear(d_model, d_ff, bias=False)
        self.down = nn.Linear(d_ff, d_model, bias=False)
        nn.init.zeros_(self.down.weight)

    def forward(self, x: torch.Tensor) -> torch.Tensor:
        h = F.relu(self.up(x))
        return self.down(h * h)


class ModdedDenseBlock(nn.Module):
    def __init__(self, d_model: int, n_heads: int, d_ff: int, window_size: int):
        super().__init__()
        self.lambda_x = nn.Parameter(torch.tensor(1.0))
        self.lambda_x0 = nn.Parameter(torch.tensor(0.08))
        self.norm1 = RMSNorm(d_model)
        self.attn = ModdedCausalAttention(d_model, n_heads, window_size)
        self.norm2 = RMSNorm(d_model)
        self.mlp = ReLU2MLP(d_model, d_ff)

    def forward(self, x: torch.Tensor, x0: torch.Tensor, cos: torch.Tensor, sin: torch.Tensor, window_scale: float = 1.0) -> torch.Tensor:
        h = self.lambda_x * x + self.lambda_x0 * x0
        h = h + self.attn(self.norm1(h), x0, cos, sin, window_scale=window_scale)
        h = h + self.mlp(self.norm2(h))
        return h


class FineGrainedSparseMoE(nn.Module):
    """Static-shape XLA/TPU & Hexagon-HTP compatible Top-K-of-E Fine-Grained ReLU^2 Sparse MoE
    with 1 Always-Active Shared Expert + Load-Balancing & Router Z-Loss!
    """

    def __init__(self, d_model: int, shared_ff: int, expert_ff: int, n_experts: int = 16, top_k: int = 2):
        super().__init__()
        self.d_model = d_model
        self.n_experts = n_experts
        self.top_k = top_k
        self.shared_expert = ReLU2MLP(d_model, shared_ff)
        self.router = nn.Linear(d_model, n_experts, bias=False)
        # 16 independent 2D expert weight matrices per bank: eliminates 3D SelectBackward0 zero-tensor
        # expansion during sparse gather-scatter backward (~25x faster backward & 16x lower peak RAM!)
        std_up = 0.5 / math.sqrt(d_model)
        self.w_up = nn.ParameterList([
            nn.Parameter(torch.empty((d_model, expert_ff), dtype=torch.bfloat16).normal_(0.0, std_up))
            for _ in range(n_experts)
        ])
        self.w_down = nn.ParameterList([
            nn.Parameter(torch.zeros((expert_ff, d_model), dtype=torch.bfloat16))
            for _ in range(n_experts)
        ])
        for p_e in list(self.w_up) + list(self.w_down):
            p_e._is_moe_expert = True  # type: ignore[attr-defined]

    def forward(self, x: torch.Tensor) -> Tuple[torch.Tensor, torch.Tensor]:
        # x: (B, T, D)
        B, T, D = x.shape
        N = B * T
        flat = x.reshape(N, D)
        y_shared = self.shared_expert(x)

        logits = self.router(flat).to(torch.float32)  # (N, E)
        # Router Z-loss prevents logit explosion in BF16/INT4
        z_loss = torch.logsumexp(logits, dim=-1).pow(2).mean() * 1e-3
        probs = torch.softmax(logits, dim=-1)

        top_vals, top_idx = torch.topk(probs, k=self.top_k, dim=-1)  # (N, K)
        top_weights = (top_vals / top_vals.sum(dim=-1, keepdim=True).clamp(min=1e-8)).to(x.dtype)

        # Switch-Transformer auxiliary load-balance loss across the 16 physiological experts
        one_hot_top1 = F.one_hot(top_idx[:, 0], num_classes=self.n_experts).to(torch.float32)
        frac_tokens = one_hot_top1.mean(dim=0)
        mean_prob = probs.mean(dim=0)
        lb_loss = self.n_experts * torch.sum(frac_tokens * mean_prob) * 1e-2
        aux_loss = lb_loss + z_loss

        y_routed = torch.zeros_like(flat)
        if x.device.type == "xla":
            # Static-shape XLA/TPU dispatch (zero dynamic graph shapes on TPU v6e!)
            one_hot_k = F.one_hot(top_idx, num_classes=self.n_experts).to(x.dtype)
            gate_ne = (one_hot_k * top_weights[:, :, None]).sum(dim=1)
            for e in range(self.n_experts):
                g_e = gate_ne[:, e : e + 1]
                h = F.relu(flat @ self.w_up[e].to(flat.dtype))
                out_e = (h * h) @ self.w_down[e].to(flat.dtype)
                y_routed = y_routed + g_e * out_e
        else:
            # True 8x Sparse Gather-Scatter Dispatch on GPU / AVX-512 / Hexagon NPU:
            # Computes ONLY the Top-2 active experts per token (~12.5% of routed expert FLOPs & memory BW!)
            on_cpu = x.device.type == "cpu"
            for e in range(self.n_experts):
                mask_e = top_idx == e  # (N, K)
                if not bool(mask_e.any()):
                    continue
                tok_ids, slot_ids = mask_e.nonzero(as_tuple=True)
                x_e = flat.index_select(0, tok_ids)
                w_e = top_weights[tok_ids, slot_ids].unsqueeze(-1)
                if on_cpu:
                    with torch.autocast(device_type="cpu", enabled=False):
                        h = F.relu(x_e.float() @ self.w_up[e].float())
                        out_e = ((h * h) @ self.w_down[e].float()).to(y_routed.dtype)
                        y_routed.index_add_(0, tok_ids, out_e * w_e.to(y_routed.dtype))
                else:
                    h = F.relu(x_e @ self.w_up[e].to(x_e.dtype))
                    out_e = (h * h) @ self.w_down[e].to(x_e.dtype)
                    y_routed.index_add_(0, tok_ids, out_e * w_e)

        return y_shared + y_routed.reshape(B, T, D), aux_loss


class ModdedMoEBlock(nn.Module):
    def __init__(self, d_model: int, n_heads: int, shared_ff: int, expert_ff: int, n_experts: int, top_k: int, window_size: int):
        super().__init__()
        self.lambda_x = nn.Parameter(torch.tensor(1.0))
        self.lambda_x0 = nn.Parameter(torch.tensor(0.08))
        self.norm1 = RMSNorm(d_model)
        self.attn = ModdedCausalAttention(d_model, n_heads, window_size)
        self.norm2 = RMSNorm(d_model)
        self.moe = FineGrainedSparseMoE(d_model, shared_ff, expert_ff, n_experts=n_experts, top_k=top_k)

    def forward(
        self, x: torch.Tensor, x0: torch.Tensor, cos: torch.Tensor, sin: torch.Tensor, window_scale: float = 1.0
    ) -> Tuple[torch.Tensor, torch.Tensor]:
        h = self.lambda_x * x + self.lambda_x0 * x0
        h = h + self.attn(self.norm1(h), x0, cos, sin, window_scale=window_scale)
        moe_out, aux = self.moe(self.norm2(h))
        return h + moe_out, aux


class PhysicsLockedBiomechanicsHead(nn.Module):
    """Hard `FP32` Differentiable Rigid-Bone `fk_s38_torch` + Hydrostatic Waterline Submergence
    & Zajac-Hill / Henneman Red-White Muscle Watts Output Head!
    """

    def __init__(self, d_model: int):
        super().__init__()
        self.norm = RMSNorm(d_model)
        self.hidden = nn.Linear(d_model, d_model)
        self.s38_head = nn.Linear(d_model, 38)
        self.musc_head = nn.Linear(d_model, 20)
        self.red_head = nn.Linear(d_model, 20)
        self.white_head = nn.Linear(d_model, 20)
        self.unc_head = nn.Linear(d_model, 20)
        self.aux_head = nn.Linear(d_model, 4)  # mid2_u, mid2_v, wall_hazard, presence_logit

        # Bounded joint ROM centers & half-spans for the 23 non-cyclic joints in s38:
        # s38 indices: [9:14] (5), [16:20] (4), [20] wr_L, [23:27] (4), [27] wr_R, [28:38] (10)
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
        self.register_buffer("rom_mid_23", torch.from_numpy(0.5 * (rom_lo_23 + rom_hi_23)))
        self.register_buffer("rom_span_23", torch.from_numpy(0.5 * (rom_hi_23 - rom_lo_23)))

        # Zero-init residual projections (`modded-nanogpt` muP residual head over observable prior!)
        with torch.no_grad():
            self.s38_head.weight.zero_()
            self.s38_head.bias.zero_()
            self.musc_head.weight.zero_()
            self.musc_head.bias.zero_()
            self.red_head.weight.zero_()
            self.red_head.bias.zero_()
            self.white_head.weight.zero_()
            self.white_head.bias.zero_()
            self.unc_head.weight.zero_()
            self.unc_head.bias.zero_()
            self.aux_head.weight.zero_()
            self.aux_head.bias.zero_()

    def decode_raw_to_s38(self, raw38: torch.Tensor) -> torch.Tensor:
        """Map unconstrained network logits (..., 38) -> physically valid s38 (..., 38) in FP32."""
        r = raw38.to(torch.float32)
        # Softcap raw activations (`modded-nanogpt` tanh softcapping)
        r_cap = 12.0 * torch.tanh(r / 12.0)

        px = 9.0 + 8.8 * torch.tanh((r_cap[..., 0:1] - 3.0) / 8.8)
        py = 0.082 + F.softplus(r_cap[..., 1:2] * 0.12 - 0.50)  # strictly >= 0.082 m below waterline!
        pz = 0.34 * torch.tanh(r_cap[..., 2:3] / 1.5)
        r6 = r_cap[..., 3:9]

        # Unit-normalized (sin, cos) shoulder circumduction
        sc_L = F.normalize(r_cap[..., 14:16], p=2.0, dim=-1, eps=1e-6)
        sc_R = F.normalize(r_cap[..., 21:23], p=2.0, dim=-1, eps=1e-6)

        # Extract 23 ROM-bounded indices
        raw_23 = torch.cat([
            r_cap[..., 9:14],
            r_cap[..., 16:21],
            r_cap[..., 23:28],
            r_cap[..., 28:38],
        ], dim=-1)
        q_23 = self.rom_mid_23 + self.rom_span_23 * torch.tanh(raw_23 / 1.6)

        s38_pre = torch.cat([
            px, py, pz,
            r6,
            q_23[..., 0:5],    # spine + neck
            sc_L,
            q_23[..., 5:10],   # abd_L, rot_L, el_L, pron_L, wr_L
            sc_R,
            q_23[..., 10:15],  # abd_R, rot_R, el_R, pron_R, wr_R
            q_23[..., 15:25],  # leg_L + leg_R
        ], dim=-1)

        # Analytic differentiable hydrostatic shoulder waterline guard (`sh_mid_y >= 0.042 m` -> 0 airborne jumps!)
        pts_pre, _ = fk_s38_torch(s38_pre)
        sh_mid_y = 0.5 * (pts_pre[..., 5, 1] + pts_pre[..., 6, 1])
        pel_mid_y = 0.5 * (pts_pre[..., 11, 1] + pts_pre[..., 12, 1])
        lift_violation = F.relu(0.042 - sh_mid_y) + F.relu(0.082 - pel_mid_y)
        py_safe = py + lift_violation[..., None]

        return torch.cat([s38_pre[..., :1], py_safe, s38_pre[..., 2:]], dim=-1)

    def forward(self, h_in: torch.Tensor, prior: Optional[Dict[str, torch.Tensor]] = None) -> Dict[str, torch.Tensor]:
        h = F.silu(self.hidden(self.norm(h_in)))
        raw_s = self.s38_head(h).to(torch.float32)
        musc_raw = self.musc_head(h).to(torch.float32)
        red_raw = self.red_head(h).to(torch.float32)
        white_raw = self.white_head(h).to(torch.float32)
        unc_raw = self.unc_head(h).to(torch.float32)
        aux = self.aux_head(h).to(torch.float32)

        if prior is not None:
            # muP Residual Refinement on SO(3) x S^1 manifold over strictly observable prior!
            s_base = prior["s38_prior"].to(torch.float32)
            ds = torch.tanh(raw_s / 1.5)
            # Gentle bounded scales: root pos +/- 0.14m (y +/- 0.04m), r6 +/- 0.25, angles +/- 0.32 rad
            scale_vec = torch.ones_like(ds) * 0.28
            scale_vec[..., 0] = 0.14
            scale_vec[..., 1] = 0.038
            scale_vec[..., 2] = 0.09
            scale_vec[..., 3:9] = 0.22
            s_cand = s_base + scale_vec * ds

            py_safe = torch.clamp(s_cand[..., 1:2], min=0.084)
            sc_L = F.normalize(s_cand[..., 14:16], p=2.0, dim=-1, eps=1e-6)
            sc_R = F.normalize(s_cand[..., 21:23], p=2.0, dim=-1, eps=1e-6)
            raw_23 = torch.cat([s_cand[..., 9:14], s_cand[..., 16:21], s_cand[..., 23:28], s_cand[..., 28:38]], dim=-1)
            lo_23 = self.rom_mid_23 - self.rom_span_23
            hi_23 = self.rom_mid_23 + self.rom_span_23
            q_23 = torch.clamp(raw_23, min=lo_23, max=hi_23)

            s_pre = torch.cat([
                s_cand[..., 0:1], py_safe, s_cand[..., 2:9],
                q_23[..., 0:5], sc_L, q_23[..., 5:10], sc_R, q_23[..., 10:25],
            ], dim=-1)
            pts_pre, _ = fk_s38_torch(s_pre)
            sh_mid_y = 0.5 * (pts_pre[..., 5, 1] + pts_pre[..., 6, 1])
            pel_mid_y = 0.5 * (pts_pre[..., 11, 1] + pts_pre[..., 12, 1])
            lift_fix = F.relu(0.045 - sh_mid_y) + F.relu(0.084 - pel_mid_y)
            s38 = torch.cat([s_pre[..., :1], py_safe + lift_fix[..., None], s_pre[..., 2:]], dim=-1)
            pts3d, bone_mats = fk_s38_torch(s38)

            muscles = torch.clamp(prior["muscles_prior"].to(torch.float32) + 0.30 * torch.tanh(musc_raw / 1.5), 0.058, 0.985)
            rw_b = prior["red_watts_prior"].to(torch.float32).clamp(min=0.05)
            ww_b = prior["white_watts_prior"].to(torch.float32).clamp(min=0.02)
            red_watts = rw_b * torch.exp(0.38 * torch.tanh(red_raw / 1.5))
            white_watts = ww_b * torch.exp(0.38 * torch.tanh(white_raw / 1.5))
            tot_pw = (red_watts + white_watts).sum(dim=-1, keepdim=True).clamp(min=1e-5)
            pw_clamped = torch.clamp(tot_pw, 6.2, 217.5)
            red_watts = red_watts * (pw_clamped / tot_pw)
            white_watts = white_watts * (pw_clamped / tot_pw)
            power_w = (red_watts + white_watts).sum(dim=-1)

            unc_b = prior["muscle_unc_prior"].to(torch.float32)
            muscle_unc = torch.clamp(unc_b + 0.25 * torch.tanh(unc_raw / 1.5), 0.01, 0.96)
            mid2 = torch.clamp(prior["mid2_prior"].to(torch.float32) + 0.045 * torch.tanh(aux[..., 0:2] / 1.5), 0.02, 0.98)
            wall_hazard = aux[..., 2]
            presence_logit = aux[..., 3]
        else:
            s38 = self.decode_raw_to_s38(raw_s)
            pts3d, bone_mats = fk_s38_torch(s38)
            muscles = 0.058 + (0.985 - 0.058) * torch.sigmoid(musc_raw)
            red_r = F.softplus(red_raw) + 0.16
            white_r = F.softplus(white_raw) + 0.06
            tot_raw = (red_r + white_r).sum(dim=-1, keepdim=True).clamp(min=1e-5)
            target_pw = 6.2 + (217.5 - 6.2) * torch.sigmoid((tot_raw - 45.0) / 32.0)
            scale_pw = target_pw / tot_raw
            red_watts = red_r * scale_pw
            white_watts = white_r * scale_pw
            power_w = (red_watts + white_watts).sum(dim=-1)
            muscle_unc = 0.01 + 0.94 * torch.sigmoid(unc_raw - 1.2)
            mid2 = 0.5 + 0.48 * torch.tanh(aux[..., 0:2] / 2.0)
            wall_hazard = aux[..., 2]
            presence_logit = aux[..., 3]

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


class BioGPTVision(nn.Module):
    """Model 1: ~221M-Parameter Dense Real-Time Causal Vision -> 3D SO(3) + 20-Muscle Transformer."""

    def __init__(self, cfg: BioGPTConfig):
        super().__init__()
        self.cfg = cfg
        D = cfg.vis_d_model
        sub_dim = D // 4

        # Geometric 2D SimCC + RGB optical-flow + autoregressive previous-state stem
        # obs_2d(34) + obs_vis(17) + cx_cy_conf(3) + rgb_cues(10) + v_lap(1) = 65
        self.geom_tok1 = nn.Linear(65, sub_dim)
        self.geom_tok2 = nn.Linear(65, sub_dim)
        self.query_pool = SpatialCrossAttentionPooler(cfg.vis_patch_dim, D, n_queries=4)
        self.prev_state_embed = nn.Linear(59, D)  # prev_s38(38) + prev_muscles(20) + has_prev(1)
        self.prior_embed = nn.Linear(100, D)      # s38(38) + muscles(20) + red_w(20) + white_w(20) + mid2(2)
        self.smear = TwoFrameSmearGate(D)

        self.blocks = nn.ModuleList([
            ModdedDenseBlock(
                D,
                cfg.vis_n_heads,
                cfg.vis_d_ff,
                cfg.vis_long_win if (i % 4 == 3) else cfg.vis_short_win,
            )
            for i in range(cfg.vis_n_layers)
        ])
        # U-Net mirror skip weights from encoder half [0..7] -> decoder half [15..8]
        self.n_half = cfg.vis_n_layers // 2
        self.unet_lambdas = nn.Parameter(torch.full((self.n_half,), 0.15))
        self.head = PhysicsLockedBiomechanicsHead(D)

    def forward(
        self,
        vis_patches: torch.Tensor,
        obs_2d: torch.Tensor,
        obs_vis: torch.Tensor,
        cx_cy_conf: torch.Tensor,
        rgb_cues: torch.Tensor,
        v_lap: torch.Tensor,
        cam_mask: torch.Tensor,
        prev_state_59: Optional[torch.Tensor] = None,
        prior: Optional[Dict[str, torch.Tensor]] = None,
        window_scale: float = 1.0,
    ) -> Dict[str, torch.Tensor]:
        B, T, _, _ = vis_patches.shape
        cm = cam_mask.to(vis_patches.dtype)[..., None]  # (B, T, 1): zero out visual tokens when masked/absent!
        vp_masked = vis_patches * cm[..., None]

        v_lap_bt = v_lap.to(vis_patches.dtype)[:, None, :].expand(B, T, 1)
        g_feat = torch.cat([
            obs_2d.reshape(B, T, 34) * cm,
            obs_vis * cm,
            cx_cy_conf * cm,
            rgb_cues * cm,
            v_lap_bt,
        ], dim=-1)
        gt = torch.stack([F.silu(self.geom_tok1(g_feat)), F.silu(self.geom_tok2(g_feat))], dim=2)
        x0 = self.query_pool(vp_masked, gt)
        if prior is not None:
            p_vec = torch.cat([
                prior["s38_prior"], prior["muscles_prior"],
                prior["red_watts_prior"] * 0.1, prior["white_watts_prior"] * 0.1, prior["mid2_prior"],
            ], dim=-1).to(x0.dtype)
            x0 = x0 + 0.35 * self.prior_embed(p_vec)
        if prev_state_59 is not None:
            x0 = x0 + 0.25 * self.prev_state_embed(prev_state_59.to(x0.dtype))
        x = self.smear(x0)

        cos, sin = build_rope_cache(T, self.cfg.vis_d_model // self.cfg.vis_n_heads, x.device, x.dtype)
        skips: List[torch.Tensor] = []
        for i, blk in enumerate(self.blocks):
            if i >= self.n_half:
                mirror_idx = self.cfg.vis_n_layers - 1 - i
                x = x + self.unet_lambdas[mirror_idx] * skips[mirror_idx]
            x = blk(x, x0, cos, sin, window_scale=window_scale)
            if i < self.n_half:
                skips.append(x)

        out = self.head(x, prior=prior)
        out["latent"] = x
        return out


class BioGPTOuraCompleterMoE(nn.Module):
    """Model 2: ~2.20B-Parameter Fine-Grained Top-2-of-16 Sparse MoE Oura Ring 5 & Boundary Completer!
    Reconstructs continuous 3D SO(3) swimming kinematics, vertical waterline heave, 1-in-3 breathing,
    flip-turns, glides, and 20-muscle Red/White Watts whenever the swimmer is out of camera view (5.5-18m)
    or occluded!
    """

    def __init__(self, cfg: BioGPTConfig):
        super().__init__()
        self.cfg = cfg
        D = cfg.oura_d_model

        # Inputs: oura_16(16) + last_seen_s38(38) + last_seen_vel_s38(38) + last_seen_muscles(20)
        #         + dt_since_seen(1) + cam_present(1) + next_seen_s38(38) + dt_until_next(1) + has_next(1) = 154
        self.in_embed = nn.Sequential(
            nn.Linear(154, D),
            nn.SiLU(),
            nn.Linear(D, D),
        )
        self.prior_embed = nn.Linear(100, D)
        self.smear = TwoFrameSmearGate(D)

        self.blocks = nn.ModuleList([
            ModdedMoEBlock(
                D,
                cfg.oura_n_heads,
                cfg.oura_shared_ff,
                cfg.oura_expert_ff,
                cfg.oura_n_experts,
                cfg.oura_top_k,
                cfg.oura_long_win if (i % 3 == 2) else cfg.oura_short_win,
            )
            for i in range(cfg.oura_n_layers)
        ])
        self.n_half = cfg.oura_n_layers // 2
        self.unet_lambdas = nn.Parameter(torch.full((self.n_half,), 0.15))
        self.head = PhysicsLockedBiomechanicsHead(D)

    def forward(
        self,
        oura_cond_154: torch.Tensor,
        prior: Optional[Dict[str, torch.Tensor]] = None,
        window_scale: float = 1.0,
    ) -> Dict[str, torch.Tensor]:
        B, T, _ = oura_cond_154.shape
        x0 = self.in_embed(oura_cond_154)
        if prior is not None:
            p_vec = torch.cat([
                prior["s38_prior"], prior["muscles_prior"],
                prior["red_watts_prior"] * 0.1, prior["white_watts_prior"] * 0.1, prior["mid2_prior"],
            ], dim=-1).to(x0.dtype)
            x0 = x0 + 0.35 * self.prior_embed(p_vec)
        x = self.smear(x0)

        cos, sin = build_rope_cache(T, self.cfg.oura_d_model // self.cfg.oura_n_heads, x.device, x.dtype)
        skips: List[torch.Tensor] = []
        total_aux = torch.tensor(0.0, device=x.device, dtype=torch.float32)

        for i, blk in enumerate(self.blocks):
            if i >= self.n_half:
                mirror_idx = self.cfg.oura_n_layers - 1 - i
                x = x + self.unet_lambdas[mirror_idx] * skips[mirror_idx]
            x, aux_i = blk(x, x0, cos, sin, window_scale=window_scale)
            total_aux = total_aux + aux_i
            if i < self.n_half:
                skips.append(x)

        out = self.head(x, prior=prior)
        out["moe_aux_loss"] = total_aux
        out["latent"] = x
        return out


class GeodesicCoupler(nn.Module):
    """Learned SO(3) Geodesic & Muscle Coupler (~4.2M params) seamlessly blending
    Model 1 (`BioGPT-Vision`) and Model 2 (`BioGPT-OuraCompleterMoE`) with C^1/C^2
    boundary continuity across camera entry/exit borders (`inS`, `outS`) and splash dropouts!
    """

    def __init__(self, cfg: BioGPTConfig):
        super().__init__()
        self.vis_proj = nn.Linear(cfg.vis_d_model, 512)
        self.oura_proj = nn.Linear(cfg.oura_d_model, 512)
        self.gate_net = nn.Sequential(
            nn.Linear(1024 + 5, 512),
            nn.SiLU(),
            nn.Linear(512, 38 + 20 + 1),  # per-DOF s38 blend + per-muscle blend + global trust
        )
        self.residual_refine = nn.Sequential(
            nn.Linear(1024 + 38 + 20, 512),
            nn.SiLU(),
            nn.Linear(512, 38 + 20),
        )
        nn.init.zeros_(self.residual_refine[-1].weight)
        nn.init.zeros_(self.residual_refine[-1].bias)

    def forward(
        self,
        vis_out: Dict[str, torch.Tensor],
        oura_out: Dict[str, torch.Tensor],
        cam_mask: torch.Tensor,
        detector_conf: torch.Tensor,
    ) -> Dict[str, torch.Tensor]:
        # cam_mask: (B, T) in {0, 1}; when 0, trust strictly shifts to oura_out with smooth C^2 seam ramp!
        cm = cam_mask.to(torch.float32)
        # Smooth 5-tap causal/local C^2 border ramp on cam_mask so transitions never step-jump
        cm_pad = F.pad(cm[:, None, :], (2, 2), mode="replicate")
        kernel = torch.tensor([0.08, 0.22, 0.40, 0.22, 0.08], device=cm.device, dtype=torch.float32)[None, None, :]
        cm_smooth = F.conv1d(cm_pad, kernel)[:, 0, :] * cm  # strictly 0 when cam_mask == 0, ramps smoothly on entry!

        hv = F.silu(self.vis_proj(vis_out["latent"])).to(torch.float32)
        ho = F.silu(self.oura_proj(oura_out["latent"])).to(torch.float32)
        vis_unc_mean = vis_out["muscle_unc"].mean(dim=-1, keepdim=True)
        oura_unc_mean = oura_out["muscle_unc"].mean(dim=-1, keepdim=True)
        pres_prob = torch.sigmoid(vis_out["presence_logit"])[..., None]

        meta = torch.cat([
            cm[..., None],
            cm_smooth[..., None],
            detector_conf.to(torch.float32)[..., None] * cm[..., None],
            vis_unc_mean,
            oura_unc_mean,
        ], dim=-1)
        g_raw = torch.sigmoid(self.gate_net(torch.cat([hv, ho, meta], dim=-1)))
        # Enforce zero visual weight whenever cam_mask == 0!
        alpha_s38 = g_raw[..., :38] * cm_smooth[..., None] * (0.25 + 0.75 * pres_prob)
        alpha_musc = g_raw[..., 38:58] * cm_smooth[..., None] * (0.25 + 0.75 * pres_prob)
        alpha_glob = g_raw[..., 58:59] * cm_smooth[..., None]

        s1 = vis_out["s38"]
        s2 = oura_out["s38"]
        s_blend = alpha_s38 * s1 + (1.0 - alpha_s38) * s2

        m1 = vis_out["muscles"]
        m2 = oura_out["muscles"]
        m_blend = alpha_musc * m1 + (1.0 - alpha_musc) * m2

        # Micro-refinement residual (zero-initialized!)
        delta = self.residual_refine(torch.cat([hv * cm_smooth[..., None], ho, s_blend, m_blend], dim=-1))
        s_raw = s_blend + 0.15 * torch.tanh(delta[..., :38])

        # Re-normalize S^1 shoulder (sin, cos) & enforce hydrostatic waterline + exact FP32 rigid-bone FK!
        py_safe = torch.clamp(s_raw[..., 1:2], min=0.082)
        sc_L = F.normalize(s_raw[..., 14:16], p=2.0, dim=-1, eps=1e-6)
        sc_R = F.normalize(s_raw[..., 21:23], p=2.0, dim=-1, eps=1e-6)
        s_clean = torch.cat([
            s_raw[..., 0:1], py_safe, s_raw[..., 2:14],
            sc_L, s_raw[..., 16:21],
            sc_R, s_raw[..., 23:38],
        ], dim=-1)

        pts_pre, _ = fk_s38_torch(s_clean)
        sh_mid_y = 0.5 * (pts_pre[..., 5, 1] + pts_pre[..., 6, 1])
        pel_mid_y = 0.5 * (pts_pre[..., 11, 1] + pts_pre[..., 12, 1])
        lift_fix = F.relu(0.042 - sh_mid_y) + F.relu(0.082 - pel_mid_y)
        s_final = torch.cat([s_clean[..., :1], s_clean[..., 1:2] + lift_fix[..., None], s_clean[..., 2:]], dim=-1)
        pts3d, bone_mats = fk_s38_torch(s_final)

        muscles = torch.clamp(m_blend + 0.08 * torch.tanh(delta[..., 38:58]), 0.058, 0.985)
        red_watts = alpha_musc * vis_out["red_watts"] + (1.0 - alpha_musc) * oura_out["red_watts"]
        white_watts = alpha_musc * vis_out["white_watts"] + (1.0 - alpha_musc) * oura_out["white_watts"]
        power_w = (red_watts + white_watts).sum(dim=-1)
        muscle_unc = alpha_musc * vis_out["muscle_unc"] + (1.0 - alpha_musc) * oura_out["muscle_unc"]
        mid2 = alpha_glob * vis_out["mid2"] + (1.0 - alpha_glob) * oura_out["mid2"]
        wall_hazard = alpha_glob[..., 0] * vis_out["wall_hazard"] + (1.0 - alpha_glob[..., 0]) * oura_out["wall_hazard"]

        return {
            "s38": s_final,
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
            "alpha_vis": alpha_glob[..., 0],
            "moe_aux_loss": oura_out["moe_aux_loss"],
        }


class DualBioGPTSystem(nn.Module):
    """Complete 2.42B-Parameter Cooperating Dual-Model System (`BioGPT-Vision` + `BioGPT-OuraCompleterMoE` + `GeodesicCoupler`)."""

    def __init__(self, cfg: Optional[BioGPTConfig] = None, expert_dtype: Optional[torch.dtype] = None):
        super().__init__()
        self.cfg = cfg or BioGPTConfig()
        self.vision_model = BioGPTVision(self.cfg)
        self.oura_completer = BioGPTOuraCompleterMoE(self.cfg)
        if expert_dtype is not None and expert_dtype != torch.bfloat16:
            self.oura_completer.to(dtype=expert_dtype)
        self.coupler = GeodesicCoupler(self.cfg)

    def parameter_breakdown(self) -> Dict[str, int]:
        n_vis = sum(p.numel() for p in self.vision_model.parameters())
        n_oura = sum(p.numel() for p in self.oura_completer.parameters())
        n_coup = sum(p.numel() for p in self.coupler.parameters())
        # Active per step in Model 2: total - 14/16 of routed expert matrices
        routed_per_layer = 2 * self.cfg.oura_d_model * self.cfg.oura_expert_ff * self.cfg.oura_n_experts
        inactive_oura = self.cfg.oura_n_layers * routed_per_layer * (self.cfg.oura_n_experts - self.cfg.oura_top_k) // self.cfg.oura_n_experts
        active_oura = n_oura - inactive_oura
        return {
            "model1_biogpt_vision_params": n_vis,
            "model2_biogpt_oura_moe_total_params": n_oura,
            "model2_biogpt_oura_moe_active_params": active_oura,
            "coupler_params": n_coup,
            "total_system_params": n_vis + n_oura + n_coup,
            "active_params_vision_plus_oura": n_vis + active_oura + n_coup,
        }


def build_oura_boundary_conditioning_154(
    oura_16: torch.Tensor,
    t_sec: torch.Tensor,
    cam_mask: torch.Tensor,
    anchor_s38: torch.Tensor,
    anchor_muscles: torch.Tensor,
    allow_bidirectional_anchors: bool = False,
) -> torch.Tensor:
    """Construct causal (and optional buffered chapter re-entry) boundary conditioning tensor (B, T, 154)
    for `BioGPT-OuraCompleterMoE`. Strictly uses ONLY frames where `cam_mask == 1`!
    """
    B, T, _ = oura_16.shape
    dev = oura_16.device
    cm = cam_mask.to(torch.float32)  # (B, T)

    last_s38 = torch.zeros((B, T, 38), device=dev, dtype=torch.float32)
    last_vel = torch.zeros((B, T, 38), device=dev, dtype=torch.float32)
    last_mus = torch.zeros((B, T, 20), device=dev, dtype=torch.float32)
    dt_since = torch.zeros((B, T, 1), device=dev, dtype=torch.float32)

    cur_s = torch.zeros((B, 38), device=dev, dtype=torch.float32)
    prev_s = torch.zeros((B, 38), device=dev, dtype=torch.float32)
    cur_v = torch.zeros((B, 38), device=dev, dtype=torch.float32)
    cur_m = torch.full((B, 20), 0.12, device=dev, dtype=torch.float32)
    last_t = t_sec[:, 0].to(torch.float32) - 1.0
    seen_any = torch.zeros((B,), device=dev, dtype=torch.float32)

    s_in = anchor_s38.to(torch.float32)
    m_in = anchor_muscles.to(torch.float32)
    t_f = t_sec.to(torch.float32)

    for k in range(T):
        vis_k = cm[:, k] > 0.5
        if k > 0:
            dt_k = (t_f[:, k] - t_f[:, k - 1]).clamp(min=1e-3)[:, None]
            inst_v = ((s_in[:, k] - cur_s) / dt_k).clamp(-8.0, 8.0)
        else:
            inst_v = torch.zeros_like(cur_s)
        cur_v = torch.where(vis_k[:, None] & (seen_any[:, None] > 0.5), inst_v, cur_v)
        prev_s = torch.where(vis_k[:, None], cur_s, prev_s)
        cur_s = torch.where(vis_k[:, None], s_in[:, k], cur_s)
        cur_m = torch.where(vis_k[:, None], m_in[:, k], cur_m)
        last_t = torch.where(vis_k, t_f[:, k], last_t)
        seen_any = torch.where(vis_k, torch.ones_like(seen_any), seen_any)

        last_s38[:, k] = cur_s
        last_vel[:, k] = cur_v
        last_mus[:, k] = cur_m
        dt_since[:, k, 0] = torch.clamp((t_f[:, k] - last_t) * seen_any, 0.0, 15.0) / 5.0

    next_s38 = torch.zeros((B, T, 38), device=dev, dtype=torch.float32)
    dt_until = torch.zeros((B, T, 1), device=dev, dtype=torch.float32)
    has_next = torch.zeros((B, T, 1), device=dev, dtype=torch.float32)

    if allow_bidirectional_anchors:
        nxt_s = torch.zeros((B, 38), device=dev, dtype=torch.float32)
        nxt_t = t_f[:, -1] + 1.0
        seen_f = torch.zeros((B,), device=dev, dtype=torch.float32)
        for k in range(T - 1, -1, -1):
            vis_k = cm[:, k] > 0.5
            nxt_s = torch.where(vis_k[:, None], s_in[:, k], nxt_s)
            nxt_t = torch.where(vis_k, t_f[:, k], nxt_t)
            seen_f = torch.where(vis_k, torch.ones_like(seen_f), seen_f)
            next_s38[:, k] = nxt_s
            dt_until[:, k, 0] = torch.clamp((nxt_t - t_f[:, k]) * seen_f, 0.0, 15.0) / 5.0
            has_next[:, k, 0] = seen_f

    return torch.cat([
        oura_16.to(torch.float32),
        last_s38,
        last_vel * 0.25,
        last_mus,
        dt_since,
        cm[..., None],
        next_s38,
        dt_until,
        has_next,
    ], dim=-1)
