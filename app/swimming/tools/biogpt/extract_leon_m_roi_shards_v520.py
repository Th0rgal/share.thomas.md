#!/usr/bin/env python3
"""GPU-Accelerated Causal Zoomed Swimmer-ROI RGB Patch Extractor for LEON-M (`extract_leon_m_roi_shards_v520.py`).

Extracts a 2x tighter `192x192 -> 128x128` (`half=96` px) swimmer-ROI RGB patch stream
(`leon_m_roi_rgb_patches_43loops.npz`, shape `(T, 16, 144)` float16 per loop) centered STRICTLY CAUSALLY
on the running 2D swimmer track `(cx_causal(k), cy_causal(k))` across ALL active camera frames
(`present_mask > 0` OR `sum(obs_vis > 0.5) >= 2`, fixing V5.18/V5.19's center-frame fallback on the
54 breakout frames where `present_mask == 0` despite live 2D detections!).

Runs on `NVIDIA GB10` CUDA GPU in ~10 seconds across all 43 loops.
"""
from __future__ import annotations

import argparse
import json
import subprocess
import sys
import time
import urllib.request
from pathlib import Path
from typing import Dict, Tuple

import cv2
import numpy as np
import torch
import torchvision.models as tvm

HERE = Path(__file__).resolve().parent
REPO_DEFAULT = HERE.parents[3]

CONTINUOUS_VIDEO_URL = (
    "https://kear9ofynjndqeod.public.blob.vercel-storage.com/swimming/2026-11-29/session_v5_43loops.mp4"
)


def verify_gpu_or_abort() -> Tuple[torch.device, str]:
    if not torch.cuda.is_available():
        print("FATAL: CUDA GPU required for extract_leon_m_roi_shards_v520.py", file=sys.stderr, flush=True)
        sys.exit(2)
    try:
        smi = subprocess.check_output(
            ["nvidia-smi", "--query-gpu=index,name,memory.total,driver_version", "--format=csv,noheader"],
            text=True, stderr=subprocess.STDOUT, timeout=10,
        ).strip().replace("\n", " ; ")
    except Exception as exc:
        smi = f"nvidia-smi-unavailable({exc})"
    banner = f"[ACCELERATOR] nvidia-smi: {smi} | torch.cuda.get_device_name(0): {torch.cuda.get_device_name(0)}"
    print(banner, flush=True)
    return torch.device("cuda:0"), banner


@torch.no_grad()
def run_stem_gpu(stem: torch.nn.Module, crops_nhwc: np.ndarray, W_p: torch.Tensor, device: torch.device, bs: int = 256) -> np.ndarray:
    N = len(crops_nhwc)
    out = np.empty((N, 16, 144), dtype=np.float16)
    mean = torch.tensor([0.485, 0.456, 0.406], dtype=torch.float32, device=device)[None, :, None, None]
    std = torch.tensor([0.229, 0.224, 0.225], dtype=torch.float32, device=device)[None, :, None, None]
    for i0 in range(0, N, bs):
        x = torch.from_numpy(crops_nhwc[i0 : i0 + bs]).to(device=device, dtype=torch.float32).permute(0, 3, 1, 2) / 255.0
        x = (x - mean) / std
        feat = stem(x)  # (B, 576, 4, 4)
        patches = feat.flatten(2).transpose(1, 2)  # (B, 16, 576)
        proj = patches @ W_p
        out[i0 : i0 + bs] = proj.to(torch.float16).cpu().numpy()
    return out


def compute_causal_roi_centers_norm(obs_2d: np.ndarray, obs_vis: np.ndarray, cx_cy_conf: np.ndarray, present_mask: np.ndarray) -> np.ndarray:
    """Strictly causal 2D ROI center `(u_c, v_c)` in `[0, 1]^2` prioritizing visible wrists/shoulders/hips."""
    T = len(present_mask)
    centers = np.zeros((T, 2), dtype=np.float32)
    u_ema, v_ema = 0.55, 0.50
    init_done = False
    # Priority weights: wrists (9, 10) + elbows (7, 8) + shoulders (5, 6) + hips (11, 12) + ankles (15, 16)
    kp_w = np.array([0.6, 0.4, 0.4, 0.4, 0.4, 1.8, 1.8, 1.5, 1.5, 2.0, 2.0, 1.6, 1.6, 1.0, 1.0, 1.2, 1.2], dtype=np.float32)
    for k in range(T):
        vis = (obs_vis[k] > 0.5).astype(np.float32)
        n_vis = float(vis.sum())
        active = (present_mask[k] > 0.5) or (n_vis >= 2.0)
        if active and n_vis >= 1.5:
            w = vis * kp_w
            ws = float(w.sum())
            uk = float((w * obs_2d[k, :, 0]).sum() / max(ws, 1e-5))
            vk = float((w * obs_2d[k, :, 1]).sum() / max(ws, 1e-5))
            if not init_done:
                u_ema, v_ema = uk, vk
                init_done = True
            else:
                u_ema = 0.35 * u_ema + 0.65 * uk
                v_ema = 0.35 * v_ema + 0.65 * vk
        elif active and cx_cy_conf[k, 2] > 0.15:
            uk, vk = float(cx_cy_conf[k, 0]), float(cx_cy_conf[k, 1])
            if not init_done:
                u_ema, v_ema = uk, vk
                init_done = True
            else:
                u_ema = 0.50 * u_ema + 0.50 * uk
                v_ema = 0.50 * v_ema + 0.50 * vk
        centers[k, 0] = float(np.clip(u_ema, 0.06, 0.94))
        centers[k, 1] = float(np.clip(v_ema, 0.08, 0.92))
    return centers


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--data-dir", type=Path, required=True)
    parser.add_argument("--chapters", type=Path, default=REPO_DEFAULT / "public/swimming/v5/chapters_v5.json")
    parser.add_argument("--video", type=Path, default=None)
    args = parser.parse_args()

    device, _ = verify_gpu_or_abort()
    t0 = time.perf_counter()

    out_npz = args.data_dir / "leon_m_roi_rgb_patches_43loops.npz"
    if out_npz.exists() and out_npz.stat().st_size > 5_000_000:
        print(f"[LEON-M ROI] Existing {out_npz} ({out_npz.stat().st_size / 1e6:.2f} MB) found — reusing.", flush=True)
        return 0

    mp4_path = args.video or (args.data_dir / "session_v5_43loops.mp4")
    if not mp4_path.exists():
        # Search sibling cache dirs on dgx-spark before downloading
        for cand in Path("/var/lib/sandboxed-node").glob("**/session_v5_43loops.mp4"):
            if cand.is_file() and cand.stat().st_size > 20_000_000:
                mp4_path = cand
                break
    if not mp4_path.exists():
        mp4_path = args.data_dir / "session_v5_43loops.mp4"
        print(f"[LEON-M ROI] Downloading {CONTINUOUS_VIDEO_URL} -> {mp4_path} ...", flush=True)
        urllib.request.urlretrieve(CONTINUOUS_VIDEO_URL, str(mp4_path))

    inp_z = np.load(args.data_dir / "biogpt_inputs_43loops.npz")
    rgb_z = np.load(args.data_dir / "biogpt_real_rgb_patches_43loops.npz")
    W_p = torch.from_numpy(rgb_z["stem_proj_576_144"].astype(np.float32)).to(device)

    stem = tvm.mobilenet_v3_small(weights=tvm.MobileNet_V3_Small_Weights.DEFAULT).features.to(device).eval()
    for p in stem.parameters():
        p.requires_grad_(False)

    chapters = {int(c["loop"]): c for c in json.loads(args.chapters.read_text())["loops"]}
    frame_to_loop: Dict[int, Tuple[int, int]] = {}
    loop_crops: Dict[int, np.ndarray] = {}
    loop_centers: Dict[int, np.ndarray] = {}

    for lp in range(1, 44):
        tag = f"L{lp:02d}"
        T = len(inp_z[f"{tag}__t"])
        f_start = int(chapters[lp]["outputStartFrame"])
        loop_crops[lp] = np.zeros((T, 128, 128, 3), dtype=np.uint8)
        loop_centers[lp] = compute_causal_roi_centers_norm(
            inp_z[f"{tag}__obs_2d"],
            inp_z[f"{tag}__obs_vis"],
            inp_z[f"{tag}__cx_cy_conf"],
            inp_z[f"{tag}__present_mask"],
        )
        for k in range(T):
            frame_to_loop[f_start + k] = (lp, k)

    cap = cv2.VideoCapture(str(mp4_path))
    assert cap.isOpened(), f"Failed to open {mp4_path}"
    f_idx = 0
    half = 96  # 192x192 tight swimmer/wrist ROI (2x finer spatial detail than V5.19's 384x384!)
    while True:
        ok, bgr = cap.read()
        if not ok:
            break
        if f_idx in frame_to_loop:
            lp, k = frame_to_loop[f_idx]
            H, W = bgr.shape[:2]
            un, vn = loop_centers[lp][k]
            uc = int(np.clip(un * W, half + 2, W - half - 2))
            vc = int(np.clip(vn * H, half + 2, H - half - 2))
            crop_rgb = cv2.cvtColor(bgr[vc - half : vc + half, uc - half : uc + half], cv2.COLOR_BGR2RGB)
            loop_crops[lp][k] = cv2.resize(crop_rgb, (128, 128), interpolation=cv2.INTER_LINEAR)
        f_idx += 1
    cap.release()

    roi_dict: Dict[str, np.ndarray] = {"roi_half_px": np.array(half, dtype=np.int32)}
    for lp in range(1, 44):
        tag = f"L{lp:02d}"
        roi_dict[f"{tag}__roi_patches"] = run_stem_gpu(stem, loop_crops[lp], W_p, device)
        roi_dict[f"{tag}__roi_centers"] = loop_centers[lp]

    np.savez_compressed(out_npz, **roi_dict)
    print(json.dumps({
        "out_npz": str(out_npz),
        "size_mb": round(out_npz.stat().st_size / 1e6, 2),
        "frames_decoded": f_idx,
        "elapsed_s": round(time.perf_counter() - t0, 2),
    }, indent=2), flush=True)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
