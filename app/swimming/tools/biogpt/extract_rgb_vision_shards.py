#!/usr/bin/env python3
"""Extract real RGB spatial patch embeddings from `session_v5_43loops.mp4` (all 43 loops)
plus synthetic 3D refracted-water RGB visualizations (from `dev` loops ONLY, zero val/sealed leakage!)
using the NPU-native pretrained `MobileNetV3-Small` spatial feature stem (`3x128x128 -> 16x576`).

Saves:
  - `airgapped_data/biogpt_real_rgb_patches_43loops.npz` (`L01__vis_patches` [T, 16, 144] float16 + frozen stem proj matrix)
  - `airgapped_data/biogpt_synth_rgb_dev_shards.npz` (synthetic 3D refracted-water RGB patch + s38/muscle/Oura pairs)
"""
from __future__ import annotations

import json
import time
from pathlib import Path
from typing import Dict

import cv2
import numpy as np
import torch
import torchvision.models as tvm

HERE = Path(__file__).resolve().parent
V5_DIR = HERE.parent
SWIM_DIR = V5_DIR.parent
ROOT_DIR = SWIM_DIR.parents[1]

import sys
if str(HERE) not in sys.path:
    sys.path.insert(0, str(HERE))
from synth_3d_refraction_renderer import synthesize_perturbed_dev_sequence


def load_npu_vision_stem() -> torch.nn.Module:
    m = tvm.mobilenet_v3_small(weights=tvm.MobileNet_V3_Small_Weights.DEFAULT).features
    m.eval()
    for p in m.parameters():
        p.requires_grad_(False)
    return m


def preprocess_crops_uint8(crops_nhwc: np.ndarray) -> torch.Tensor:
    """Convert (N, H, W, 3) uint8 RGB -> ImageNet-normalized (N, 3, 128, 128) float32 tensor."""
    if crops_nhwc.shape[1] != 128 or crops_nhwc.shape[2] != 128:
        resized = np.empty((len(crops_nhwc), 128, 128, 3), dtype=np.uint8)
        for i in range(len(crops_nhwc)):
            resized[i] = cv2.resize(crops_nhwc[i], (128, 128), interpolation=cv2.INTER_LINEAR)
        crops_nhwc = resized
    x = torch.from_numpy(crops_nhwc).permute(0, 3, 1, 2).to(torch.float32) / 255.0
    mean = torch.tensor([0.485, 0.456, 0.406], dtype=torch.float32)[None, :, None, None]
    std = torch.tensor([0.229, 0.224, 0.225], dtype=torch.float32)[None, :, None, None]
    return (x - mean) / std


@torch.no_grad()
def run_stem_batched(stem: torch.nn.Module, crops_nhwc: np.ndarray, proj_576_to_144: np.ndarray, bs: int = 128) -> np.ndarray:
    """Extract (N, 16, 144) float16 spatial patch tokens from (N, H, W, 3) uint8 RGB crops."""
    N = len(crops_nhwc)
    out = np.empty((N, 16, 144), dtype=np.float16)
    W_p = torch.from_numpy(proj_576_to_144)  # (576, 144)
    for i0 in range(0, N, bs):
        x = preprocess_crops_uint8(crops_nhwc[i0 : i0 + bs])
        feat = stem(x)  # (B, 576, 4, 4)
        patches = feat.flatten(2).transpose(1, 2)  # (B, 16, 576)
        proj = patches @ W_p  # (B, 16, 144)
        out[i0 : i0 + bs] = proj.numpy().astype(np.float16)
    return out


def main() -> int:
    import argparse
    REPO_DEFAULT = HERE.parents[3]
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--data-dir", type=Path, default=HERE / "airgapped_data")
    parser.add_argument("--chapters", type=Path, default=REPO_DEFAULT / "public/swimming/v5/chapters_v5.json")
    parser.add_argument("--video", type=Path, default=HERE / "airgapped_data/session_v5_43loops.mp4")
    parser.add_argument("--threads", type=int, default=8)
    args = parser.parse_args()

    t0 = time.perf_counter()
    torch.set_num_threads(args.threads)
    stem = load_npu_vision_stem()

    # Deterministic orthogonal Johnson-Lindenstrauss projection 576 -> 144 (exported into ONNX/LiteRT stem!)
    rng_proj = np.random.default_rng(20261207)
    G = rng_proj.standard_normal((576, 576)).astype(np.float32)
    Q, _ = np.linalg.qr(G)
    proj_576_to_144 = (Q[:, :144] * np.sqrt(576.0 / 144.0)).astype(np.float32)

    out_dir = args.data_dir
    inp_z = np.load(out_dir / "biogpt_inputs_43loops.npz")
    tgt_z = np.load(out_dir / "biogpt_targets_dev_val.npz")
    chapters = {int(c["loop"]): c for c in json.loads(args.chapters.read_text())["loops"]}

    mp4_path = args.video
    cap = cv2.VideoCapture(str(mp4_path))
    assert cap.isOpened(), f"Failed to open {mp4_path}"

    real_dict: Dict[str, np.ndarray] = {
        "stem_proj_576_144": proj_576_to_144,
    }

    # Read continuous video sequentially and slice exact chapter frames for each loop 1..43
    total_vid_frames = int(cap.get(cv2.CAP_PROP_FRAME_COUNT))
    # Map frame index -> (lp, local_k)
    frame_to_loop: Dict[int, tuple] = {}
    loop_crops: Dict[int, np.ndarray] = {}
    for lp in range(1, 44):
        tag = f"L{lp:02d}"
        T = len(inp_z[f"{tag}__t"])
        ch = chapters[lp]
        f_start = int(ch["outputStartFrame"])
        loop_crops[lp] = np.zeros((T, 128, 128, 3), dtype=np.uint8)
        for k in range(T):
            frame_to_loop[f_start + k] = (lp, k)

    f_idx = 0
    while True:
        ok, bgr = cap.read()
        if not ok:
            break
        if f_idx in frame_to_loop:
            lp, k = frame_to_loop[f_idx]
            tag = f"L{lp:02d}"
            pm_k = int(inp_z[f"{tag}__present_mask"][k])
            H, W = bgr.shape[:2]
            if pm_k > 0:
                cx_n, cy_n, _ = inp_z[f"{tag}__cx_cy_conf"][k]
                uc = int(np.clip(cx_n * W, 195, W - 195))
                vc = int(np.clip(cy_n * H, 195, H - 195))
            else:
                uc, vc = W // 2, H // 2
            half = 192
            y0, y1 = max(0, vc - half), min(H, vc + half)
            x0, x1 = max(0, uc - half), min(W, uc + half)
            crop_rgb = cv2.cvtColor(bgr[y0:y1, x0:x1], cv2.COLOR_BGR2RGB)
            loop_crops[lp][k] = cv2.resize(crop_rgb, (128, 128), interpolation=cv2.INTER_AREA)
        f_idx += 1
    cap.release()

    for lp in range(1, 44):
        tag = f"L{lp:02d}"
        real_dict[f"{tag}__vis_patches"] = run_stem_batched(stem, loop_crops[lp], proj_576_to_144)

    real_out = out_dir / "biogpt_real_rgb_patches_43loops.npz"
    np.savez_compressed(real_out, **real_dict)

    # Now synthesize 50 domain-randomized 3D refracted-water RGB visualizations strictly from the 25 `dev` loops (2x per dev loop)
    dev_loops = [int(x) for x in inp_z["dev_loops"]]
    rng_s = np.random.default_rng(777)
    synth_dict: Dict[str, np.ndarray] = {"n_synth_sequences": np.array(len(dev_loops) * 2, dtype=np.int32)}
    s_idx = 0
    for rep in range(2):
        for lp in dev_loops:
            tag = f"L{lp:02d}"
            base_inp = {k: inp_z[f"{tag}__{k}"] for k in ("t", "obs_2d", "obs_vis", "cx_cy_conf", "rgb_cues", "oura_16", "present_mask")}
            base_tgt = {k: tgt_z[f"{tag}__{k}"] for k in ("s38", "muscles", "muscle_unc", "power_w", "mid2", "wall_contact_t")}
            syn = synthesize_perturbed_dev_sequence(base_inp, base_tgt, rng_s, render_rgb=True, rgb_res=128)
            stag = f"S{s_idx:03d}"
            synth_dict[f"{stag}__vis_patches"] = run_stem_batched(stem, syn["rgb_frames"], proj_576_to_144)
            for k_keep in ("t", "obs_2d", "obs_vis", "cx_cy_conf", "rgb_cues", "oura_16", "present_mask",
                           "s38", "muscles", "muscle_unc", "red_watts", "white_watts", "mid2", "wall_contact_t"):
                synth_dict[f"{stag}__{k_keep}"] = syn[k_keep]
            s_idx += 1

    synth_out = out_dir / "biogpt_synth_rgb_dev_shards.npz"
    np.savez_compressed(synth_out, **synth_dict)

    dt = time.perf_counter() - t0
    print(json.dumps({
        "real_rgb_patches_npz": str(real_out),
        "real_mb": round(real_out.stat().st_size / 1e6, 3),
        "synth_rgb_dev_npz": str(synth_out),
        "synth_mb": round(synth_out.stat().st_size / 1e6, 3),
        "video_frames_decoded": f_idx,
        "n_synth_rgb_sequences": s_idx,
        "elapsed_s": round(dt, 2),
    }, indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
