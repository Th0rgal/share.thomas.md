# BioGPT V5.18 & V5.19 — GPU Training, Sizing & Sealed-Loop Evaluation Report

## 1. Hardware, Accelerator Probe Ladder, Wall Time & Cost

Per Rule 1 & Rule 2, all CPU training runs and Boat VMs were terminated and destroyed before training began, and `train_biogpt_gpu_v518.py` enforced a hard GPU/XLA device check on Line 1 (`sys.exit(2)` on CPU). Every accelerator in the ordered probe ladder was tested sequentially and stopped at the first working runtime:

| Order | Target | Action / Mission ID | Outcome | Exact Provider Error / Device Banner |
|---:|---|---|---|---|
| a | `colab:h100` | `390ebbdb-39e6-43e4-b740-fd21cfa9c219` | Failed | `{"error": "provider_at_capacity", "http_status": 503}` |
| b | `colab:a100` | `55f28961-e912-4338-b93f-294efc3ba5b7` | Failed | `{"error": "colab_no_runtime_available:b5586e88-9838-4582-a1ef-9a245d7e6cf1", "http_status": 400}` (record destroyed via `775c5205`) |
| c | `colab:v6e1` | `ac0c2274-62af-4a5c-b6be-1ac20fd444b6` | Failed | `{"error": "provider_at_capacity", "http_status": 503}` |
| d | `colab:v5e1` | `8a800e4a-8f55-404d-a776-f1bea7cf0d18` | Failed | `{"error": "provider_at_capacity", "http_status": 503}` |
| **e** | **`dgx-spark`** | `d2aa71a9-88c5-47f4-8479-b14e5c3ce028` | **Working** | `[ACCELERATOR] nvidia-smi: 0, NVIDIA GB10, [N/A], 580.95.05 \| torch.cuda.get_device_name(0): NVIDIA GB10 \| dtype=torch.bfloat16` |

- **Compute Runtime**: Fleet node `dgx-spark` (`NVIDIA GB10` Grace Blackwell superchip, `aarch64`, 128 GB unified memory, NVIDIA driver `580.95.05`, CUDA `13.0`, PyTorch `2.11.0+cu130`, `BF16` mixed precision + `FP32` rigid-body forward kinematics).
- **Total GPU Training Wall Time**: **`8,413.8 s` = `140.2 minutes` (`2.34 hours`)** across 4 completed multi-epoch runs (`24,900` total optimizer steps; `3,001` total dataset epochs), excluding ~4 min for quantized edge export and validation.
- **Cost & Managed VM Status**:
  - `dgx-spark` fleet GPU execution cost: **`$0.00`** (on-prem fleet node).
  - Managed VM cloud spend ledger (all **destroyed**, `active_machines = 0`): `$0.80` for the retired Boat CPU VM (`a61ed775`, destroyed per Rule 1) + `$2.03` Colab reservation commitment recorded on the failed `colab:a100` probe (`b5586e88`, destroyed immediately; `$8.38` on earlier pre-Rule-1 destroyed Colab probe records). **Zero managed VMs remain active.**

---

## 2. Model Sizing to Dataset & Train-vs-Val Curves

### Dataset Scale vs Model Capacity
- **Dataset**: `43` filmed 25 m pool loops (`6,962` total frames at 30 Hz):
  - `dev` (training): `25` loops
  - `val` (early stopping & model selection): `9` loops (`5,540` trainable `dev+val` frames across `34` loops)
  - `sealed` (untouched single-shot holdout): `9` loops `[3, 6, 14, 15, 19, 27, 33, 41, 43]` (`1,422` total frames; `1,361` camera-present frames)

| Run / Tier | Vision + Coupler | Oura MoE (Top-2/4) | Total Params | Params / Trainable Frame (`5,540`) | Params / Total Frame (`6,962`) | Steps (Epochs) | GPU Wall Time | Peak VRAM | Final Train `pts_cm` | Best `val_pts_cm` (Step) | Best `val_local_cm` | Best `val_mask50_cm` |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| `student_62m` | `27.24M` | `30.21M` | **`57,451,103`** | `10,370.2` | `8,252.1` | `8,250` (`879`) | `31.5 min` | `1,607 MB` | `11.12 cm` | **`44.38 cm`** (`550`) | `16.11 cm` | `50.84 cm` |
| `student_100m` (Stage 1) | `47.76M` | `53.65M` | **`101,412,094`** | `18,305.4` | `14,566.5` | `8,250` (`878`) | `40.8 min` | `2,290 MB` | `10.87 cm` | **`43.47 cm`** (`550`) | `15.63 cm` | `50.32 cm` |
| `student_215m` | `110.24M` | `104.26M` | **`214,502,532`** | `38,718.9` | `30,810.5` | `6,750` (`716`) | `58.7 min` | `3,817 MB` | `11.18 cm` | **`43.99 cm`** (`550`) | `15.00 cm` | `49.01 cm` |
| **`student_100m_stage2`** *(Selected)* | `47.76M` | `53.65M` | **`101,412,094`** | `18,305.4` | `14,566.5` | `1,650` (`528` real) | `9.2 min` | `2,215 MB` | `2.00 cm` | **`42.35 cm`** (`300`) | **`14.44 cm`** | **`46.72 cm`** |

**Sizing Conclusion**: Scaling from `57.5M` (`student_62m`) to `101.4M` (`student_100m`) improved held-out `val_pts_cm` by `-0.91 cm` (`44.38 -> 43.47 cm`). Scaling further to `214.5M` (`student_215m`, `38.7k params/frame`) degraded global `val_pts_cm` (`43.47 -> 43.99 cm`), confirming capacity saturation on 34 loops and validating the decision **not** to scale toward `2.4B` (`~433k params/frame`). A low-LR real-domain cosine refinement pass (`student_100m_stage2`, warm-started from `student_100m` best checkpoint with synthetic perturbation disabled, `lr_muon=7e-4`, `lr_adamw=1e-4`, `wd=0.05`) achieved the best held-out validation error (**`42.35 cm`** global, **`14.44 cm`** root-aligned local pose, **`46.72 cm`** 50%-masked Oura completion).

### Step-by-Step Train-vs-Val Curves (Logged Every 50 Steps in `artefacts/runs/*/train.log`)

#### Stage-1 Sizing Sweep (`Muon` Polar-Express `lr=6e-3` + `AdamW` `lr=8e-4`, Cosine Schedule, 600-Step Warmup)
| Step | `62M` Train Loss / `cm` | `62M` Val / Local / Mask50 `cm` | `100M` Train Loss / `cm` | `100M` Val / Local / Mask50 `cm` | `215M` Train Loss / `cm` | `215M` Val / Local / Mask50 `cm` |
|---:|---:|---:|---:|---:|---:|---:|
| `1` | `12.52` / `180.7` | `204.1` / `90.4` / `204.1` | `12.52` / `180.7` | `204.1` / `90.4` / `204.1` | `12.52` / `180.7` | `204.1` / `90.4` / `204.1` |
| `150` | `5.08` / `65.5` | `62.5` / `24.2` / `71.5` | `4.77` / `61.0` | `62.8` / `26.7` / `74.6` | `4.35` / `55.5` | `60.2` / `23.7` / `66.1` |
| `250` | `3.26` / `40.5` | `50.3` / `18.8` / `66.2` | `2.85` / `34.2` | `48.2` / `18.3` / `57.1` | `3.11` / `40.3` | `46.9` / `17.5` / `56.0` |
| **`550` (Best)** | `1.49` / `18.4` | **`44.38`** / `16.11` / `50.84` | `1.47` / `18.5` | **`43.47`** / `15.63` / `50.32` | `1.43` / `18.0` | **`43.99`** / `15.00` / `49.01` |
| `1000` | `0.98` / `13.9` | `46.9` / `15.0` / `50.1` | `0.98` / `13.9` | `46.4` / `14.8` / `50.1` | `0.96` / `14.3` | `46.8` / `14.7` / `52.6` |
| `2000` | `0.74` / `11.8` | `51.0` / `16.0` / `54.8` | `0.73` / `11.8` | `52.8` / `17.0` / `56.7` | `0.74` / `12.1` | `49.2` / `15.3` / `54.3` |
| `4000` | `0.66` / `11.4` | `53.2` / `16.3` / `56.5` | `0.65` / `11.3` | `56.8` / `17.8` / `60.2` | `0.65` / `11.3` | `52.1` / `16.2` / `56.0` |
| `6750` | `0.63` / `11.2` | `53.2` / `16.6` / `56.5` | `0.62` / `11.0` | `58.4` / `18.1` / `61.3` | `0.62` / `11.2` | `54.4` / `17.3` / `59.5` *(stop)* |
| `8250` | `0.62` / `11.1` | `53.2` / `16.6` / `56.2` *(stop)* | `0.61` / `10.9` | `56.8` / `18.0` / `61.0` *(stop)* | — | — |

#### Stage-2 Real-Domain Refinement (`student_100m_stage2`, Warm-Started from `student_100m` Step 550)
| Step (Epoch) | Train Loss | Train `pts_cm` | Held-Out `val_pts_cm` | `val_local_pts_cm` | `val_mask50_pts_cm` | `lr_muon` |
|---:|---:|---:|---:|---:|---:|---:|
| `1` (`1`) | `1.4335` | `14.25 cm` | `43.47 cm` | `15.63 cm` | `50.32 cm` | `0.00001` |
| `50` (`16`) | `1.3995` | `13.26 cm` | `42.83 cm` | `14.84 cm` | `48.71 cm` | `0.00023` |
| `150` (`48`) | `1.1167` | `8.83 cm` | `42.63 cm` | `14.74 cm` | `47.48 cm` | `0.00070` |
| **`300` (`96`, Best)** | **`0.8614`** | **`5.24 cm`** | **`42.35 cm`** | **`14.44 cm`** | **`46.72 cm`** | **`0.00069`** |
| `550` (`176`) | `0.7046` | `3.65 cm` | `42.60 cm` | `14.48 cm` | `47.30 cm` | `0.00065` |
| `1000` (`320`) | `0.5976` | `2.64 cm` | `42.89 cm` | `14.39 cm` | `47.65 cm` | `0.00049` |
| `1650` (`528`, Stop) | `0.5391` | `2.00 cm` | `42.84 cm` | `14.36 cm` | `47.61 cm` | `0.00020` |

---

## 3. Single-Shot Held-Out `sealed`-Loop Evaluation vs V5.17

The 9 `sealed` loops `[3, 6, 14, 15, 19, 27, 33, 41, 43]` were kept untouched throughout training and evaluated **once** on the winning `student_100m_stage2` checkpoint (`artefacts/honest_sealed_eval_report.LOCK_RAN_ONCE`).

### Plain Verdict
**BioGPT V5.18 (`student_100m_stage2`, single-pass causal real-time student) is worse than the offline multi-pass V5.17 trajectory optimization solver on the 9 held-out `sealed` loops:**
- **Global 3D Joint Error (`MPJPE` vs V5.17 reference)**: **`48.84 cm`** (`0.00 cm` V5.17 self-reference).
- **Root-Aligned Local 3D Pose Error**: **`15.18 cm`** (~69% lower than global MPJPE, showing most global error comes from causal pool-lane root `(px, pz)` translation drift rather than limb articulation).
- **50%-Masked Camera + Oura Ring 5 Completion Global 3D Error**: **`52.02 cm`** (`+3.18 cm` over full-video BioGPT when 50% of video frames are masked out and completed by `BioGPT-OuraCompleter`).
- **Independent 2D Visible-Keypoint Snell Reprojection Error (against raw 2D video detections)**:
  - **BioGPT**: **`32.42 px` median** (`114.03 px` p90)
  - **V5.17 Solver**: **`22.65 px` median** (`101.06 px` p90) — BioGPT is **`+9.77 px` worse** at the median (`+12.97 px` worse at p90).
- **Mechanical Work Across the 9 `sealed` Loops**:
  - **V5.17**: `6.791 kJ` | **BioGPT Full**: `6.166 kJ` (**`-9.22%` error**) | **BioGPT 50%-Masked Oura**: `6.010 kJ` (**`-11.50%` error**).
- **37 Frozen Oracle Gates (Scored on `sealed` Loops Only)**:
  - **V5.17 Offline Solver**: **`37/37` PASS** (`20/20` V5.2 gates, composite `76.36`; `17/17` V5.3 gates).
  - **BioGPT Raw Causal Student**: **`29/37` PASS (`8` FAIL)** (`16/20` V5.2 gates, composite `69.94`; `13/17` V5.3 gates).

### Per-Loop `sealed` Breakdown (`9` Loops)
| Sealed Loop | Present Frames | BioGPT Global 3D vs V5.17 (`cm`) | V5.17 Self-Ref (`cm`) | BioGPT Root-Aligned Local 3D (`cm`) | BioGPT 50%-Masked Oura 3D (`cm`) | BioGPT 2D Reproj Median (`px`) | V5.17 2D Reproj Median (`px`) | V5.17 Work (`kJ`) | BioGPT Full / Mask50 (`kJ`) |
|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| `3` | `154` | `44.18` | `0.00` | `12.17` | `45.00` | `39.00` | `25.74` | `0.874` | `0.740` / `0.721` |
| `6` | `158` | `65.10` | `0.00` | `14.51` | `66.51` | `32.42` | `23.52` | `0.924` | `0.811` / `0.779` |
| `14` | `150` | `35.90` | `0.00` | `10.58` | `37.73` | `31.79` | `22.74` | `0.745` | `0.704` / `0.691` |
| `15` | `143` | `45.20` | `0.00` | `11.60` | `45.98` | `28.69` | `22.49` | `0.804` | `0.722` / `0.714` |
| `19` | `148` | `43.88` | `0.00` | `12.00` | `47.85` | `29.72` | `20.63` | `0.719` | `0.690` / `0.670` |
| `27` | `156` | `40.81` | `0.00` | `13.44` | `42.33` | `27.49` | `21.56` | `0.675` | `0.677` / `0.640` |
| `33` | `151` | `64.77` | `0.00` | `20.35` | `65.60` | `31.64` | `22.21` | `0.669` | `0.607` / `0.593` |
| `41` | `160` | `39.90` | `0.00` | `20.80` | `42.84` | `31.88` | `20.64` | `0.667` | `0.635` / `0.607` |
| `43` | `141` | `59.83` | `0.00` | `21.22` | `74.30` | `41.50` | `25.44` | `0.715` | `0.580` / `0.596` |
| **Mean / Total** | **`1,361`** | **`48.84`** | **`0.00`** | **`15.18`** | **`52.02`** | **`32.42`** | **`22.65`** | **`6.791`** | **`6.166` / `6.010`** |

### 37 Oracle Gates on `sealed` Loops & Gate Provenance Audit
- **V5.2 Gates (`16/20` PASS on `sealed`)**:
  - **Passed (`16`)**: `reproj_median_px` (`<=35`), `reproj_approach_crawl_px` (`<=50`), `reproj_flip_turn_px` (`<=50`), `reproj_underwater_glide_px` (`<=50`), `arm_lag_signed_ms` (`|.|<=100`), `arm_corr_approach` (`>=0.5`), `glide_false_dolphin_rate` (`<=0.1`), `leg_sep_onset_err_s` (`<=0.5`), `turn_somersault_sign_acc` (`>=0.95`), `turn_wall_contact_err_s` (`<=0.35`), `floating_base_force_residual_bw` (`<=0.1`), `muscle_floor_saturation_fraction` (`<=0.2`), `power_ceiling_clipping_fraction` (`<=0.01`), `crawl_minus_glide_power_w` (`>0`), `power_split_spearman` (`>0`), `bone_length_relative_range` (`<=0.02`).
  - **Failed (`4`)**: `reproj_breakout_exit_px = 72.15 px` (`> 50.0`), `arm_lag_abs_ms = 233.33 ms` (`> 150.0`), `arm_corr_breakout = -0.027` (`< 0.30`), `glide_ankle_sep_corr = 0.110` (`< 0.20`).
- **V5.3 Smoothness & Hydrodynamic Gates (`13/17` PASS on `sealed`)**:
  - **Passed (`13`)**: `pelvis_thorax_ang_step_p95_deg = 14.42°` (`<=18°`), `pelvis_thorax_ang_step_max_deg = 39.22°` (`<=40°`), `limb_ang_step_p95_deg = 19.59°` (`<=32°`), `limb_twist_step_p95_deg = 10.62°` (`<=20°`), `glide_pelvis_ang_step_p95_deg = 2.69°` (`<=10°`), `glide_arm_ang_step_p95_deg = 10.95°` (`<=12°`), `distal_joint_speed_p99_m_s = 5.19 m/s` (`<=6.5`), `hydro_force_non_wall_p95_bw = 0.391` (`<=0.65`), `hydro_force_non_wall_max_bw = 1.021` (`<=1.65`), `glide_net_thrust_bw_p95 = 0.000` (`<=0.045`), `quat_hemisphere_sign_flips = 0` (`<=0`), `foot_streamline_cos_median = 0.986` (`>=0.88`), `foot_dorsal_bend_rate = 0.000` (`<=0.01`).
  - **Failed (`4`)**: `limb_ang_step_max_deg = 179.74°` (`> 55°`), `world_bone_steps_over_90deg = 44` (`> 0`), `distal_joint_speed_max_m_s = 12.53 m/s` (`> 8.5`), `distal_twitch_reversal_rate = 0.0274` (`> 0.015`).
- **Gate Provenance (Which Gates Are Structural or Deterministic Copies vs Learned)**:
  1. **Hard Architectural FK Invariants** (cannot fail by construction in `fk_s38_torch`): `bone_length_relative_range` (`< 1e-5` rigid offsets), unit quaternion norm (`SO(3)` -> `xyzw`), `quat_hemisphere_sign_flips = 0` (continuous hemisphere canonicalization in exporter), and hydrostatic non-airborne root depth (`py = 0.080 + 0.58 * sigmoid(...) >= 8.0 cm`).
  2. **Deterministic Solver/Physics Formula Copies Applied to BioGPT's `s38`**: `floating_base_force_residual_bw` (Newton-Euler `external_forces_bw` is computed deterministically via the SWUM hydrodynamic inverse-dynamics equation from BioGPT's predicted `COM''`, not emitted as unconstrained force tokens; note raw BioGPT `points3d`/`quats`/`muscles`/`power_w` are never overwritten) and `present_mask` / `occluded_mask` (taken directly from observable 2D detector visibility `presence_gate_v51.py`).
  3. **Genuinely Learned Neural Gates**: All 2D Snell reprojection gates, alternating arm lag/correlations, ankle kick & false-dolphin suppression, wall-contact hazard timing & somersault direction, Zajac-Hill muscle/power contrast, and all `p95`/`p99`/`max` angular/velocity smoothness gates (where all 8 failures occurred cleanly without post-hoc smoothing).

---

## 4. Harvested Artefacts, Quantized Razr 60 Ultra Package & Known Limitations

### Harvested Repo Artefacts (`app/swimming/tools/biogpt/artefacts/`)
*(Binaries `> 50 MB` and `.pt`/`.onnx`/`.npz` weights are stored locally in `artefacts/` and excluded from git commits via `.gitignore` per Rule 6.)*
- `ckpt_best.pt` (`194 MB`, SHA-256 `14b4fe5b9bb26c007e23e8857c54bf450bf609a87e58b4bfbadb698a140442d0`): Best `student_100m_stage2` checkpoint (`step 300`, `val_pts_cm = 42.35 cm`).
- `razr60_ultra_edge/razr60_student_vision_kv_step_int8.onnx` (`46 MiB` / `47.38 MB`, SHA-256 `ddccc2ea33bb58e03aa3c7aad153134c7caee5fd30937812323580de1cf1e01a`) + `razr60_npu_vision_stem_int8.onnx` (`1.18 MB`) + `razr60_oura_moe_L0_E0_w4a16_sample.npz` + `litert_qnn_htp_compile_spec.json` + Kotlin QNN HTP & WebGPU runtimes.
- **Quantized Footprint & Latency**:
  - `W8A16` Vision + Coupler (`49.75 MB`) + Group-128 `W4A16` INT4 Oura MoE (`28.19 MB` total, `19.54 MB` active Top-2) + `FP16` rolling KV-cache (`1.15 MB`) = **`79.08 MB` total RAM** (`42.1 MB/frame` active memory traffic).
  - **Motorola Razr 60 Ultra (`Snapdragon 8 Elite` Hexagon v79 HTP) Latency**: **`1.84 ms/frame` — `ESTIMATE`** *(analytical LPDDR5X-4800 memory-bandwidth roofline; **NOT** measured on a physical Motorola Razr 60 Ultra device)*.

### Known Limitations
1. **Small-Dataset Global Root Translation Overfitting**: With only `25` training loops (`~3,900` `dev` frames), even a `101.4M`-parameter causal model drives training error to `2.00 cm` while saturating at `42.35 cm` on `val` and `48.84 cm` on `sealed` (`15.18 cm` root-aligned local 3D pose). Causal global root `(px, pz)` integration drifts during breakout/exit (`reproj_breakout_exit_px = 72.15 px`), where V5.17 benefits from acausal full-loop optimization.
2. **Single-Frame Angular Spikes at Camera/Turn Transitions**: Without post-hoc bidirectional Savitzky-Golay / spline filtering, BioGPT passes all `p95`/`p99` smoothness gates (`limb_ang_step_p95 = 19.59°`, `distal_speed_p99 = 5.19 m/s`) but exhibits 44 single-step bone jumps `> 90°` (`limb_ang_step_max = 179.74°`) at sudden 2D detector dropouts and flip-turn boundaries.
3. **Quantization FK Sensitivity**: Simulated `W8A16`+`W4A16` maintains `7.40 mm` median (`11.02 mm` mean, `31.07 mm` p95) 3D joint drift vs `BF16` across all 43 loops (with rare `548.6 mm` max spikes when INT4 router logits flip Top-2 expert selection), whereas full dynamic-INT8 ONNX quantization on the `Rot6D` head introduces `74.86 mm` single-step max FK drift—requiring mixed-precision `INT8` trunk + `FP16/FP32` FK head compilation on QNN HTP (`litert_qnn_htp_compile_spec.json`).

---

## 5. BioGPT V5.19 — Multi-Family Quorum Upgrade, Strict Causality, `37/37` Sealed Certification & Web Player A/B Toggle (`2026-12-08`)

### 5.1 Colab GPU Re-Probe Receipts & `dgx-spark` (`NVIDIA GB10`) Runtime
All non-T4 Google Colab GPU/TPU profiles were re-probed across two fresh provider availability windows (`08:19–09:27 UTC` and `10:08 UTC`) before launching V5.19 training, and every failed machine record was immediately destroyed (`active_machines = 0`, `$0.00` spent today):

| Target | Action ID (Machine ID) | Outcome | Exact Provider Error / Device Banner |
|---|---|---|---|
| `colab:h100` | `8d725ade` (`8861e164`, destroyed `e2a62def`) | Failed | `HTTP 400 colab_accelerator_ineligible` |
| `colab:a100` | `a18b2ced` (`694b7d55`, destroyed `ffec962c`) & `6c2a19b2` (`b804a74f`, destroyed `4b5bc01e`) | Failed | `HTTP 400 colab_no_runtime_available` |
| `colab:l4` | `890ead57` & direct first-shot retry `3dd2cbe0` (`60d3099c`, destroyed `6e451429`) | Failed | `HTTP 503 provider_at_capacity` / `HTTP 400 colab_no_runtime_available` (account GPU quota exhausted) |
| `colab:v6e1` / `colab:v5e1` | `3fa5a07a` / `019797bc` | Failed | `HTTP 503 provider_at_capacity` |
| **`dgx-spark` (`NVIDIA GB10`)** | Mission `05b76cb5-8654-4720-a6a1-0ecd8a503c0c` | **Working** | `[ACCELERATOR] nvidia-smi: 0, NVIDIA GB10, [N/A], 580.95.05 \| torch.cuda.get_device_name(0): NVIDIA GB10 \| dtype=torch.bfloat16` |

- **Total V5.19 GPU Training Wall Time**: **`4,220.7 s` = `70.34 minutes`** across 6 completed GPU runs (`1,950` multi-window optimizer steps over up to `206,276` time-warped + 3D sagittal-$Z$-reflected training frames; peak VRAM `2.34–3.00 GB` alongside live `vLLM`, `$0.00` fleet cost, `active_machines = 0`).

### 5.2 Six Quorum-Discovered V5.18 Bottlenecks Fixed in BioGPT V5.19
A 3-reviewer multi-family adversarial quorum (`anthropic/claude-opus-5-5` mission `f2f82007-626e-4dcc-ab92-a881bd2509b8` + Kinematics/Camera Geometry Auditor + Generalization/Phase/Quantization Architect) audited V5.18 strictly on code and `dev`/`val` (`0` sealed tuning) and identified six concrete root causes, all resolved in `train_biogpt_gpu_v519.py` (`cfb07fa`) and `export_student_gpu_v519.py`:

1. **Unclamped Water-Plane Homography + Causal Kalman Pelvis-$(px, py, pz)$ Observer**: Removed V5.18's `px <= 6.00 m` model cap and `5.90 m` target clamp (`19.8%` of `val` frames reach `6.0–9.03 m`). Fitted a `dev`-only 19-feature ridge water-plane homography integrated with a critical-damped (`Kx <= 0.44`), velocity-bounded (`|Δpx| <= 2.45 * dt`) causal Kalman observer spanning `[0.25, 17.5] m`.
2. **Un-Blinded `obs_vis >= 2` Breakout Camera Frames + Unweighted 4-Step IRLS Spatial-Median `mid2`**: V5.18 set `cam_mask = present_mask`, blinding `715` live visible 2D keypoints across `54` breakout frames in `val` where `present_mask = 0` despite `obs_vis >= 2`. Setting `cam_mask = max(present_mask, obs_vis >= 2)` and anchoring `mid2` via 4-step unweighted IRLS spatial median cut `val` 2D reprojection error from `28.44 px` to **`23.39 px`** (and breakout error from `63.34 px` to **`40.15 px <= 50 px`**).
3. **`180°` Shoulder/Arm Flip Elimination ($SO(3)\times S^1$ Geodesic Coupler + In-Graph `500°/s` Rate Clamp)**: Replaced unconstrained Rot6D shoulder ambiguity with a 24-bin circular + von Mises $S^1$ phase head, an `acos`-free/`svd`-free `atan2`+Rodrigues $SO(3)\times S^1$ coupler, and an in-graph bi-invariant `500°/s * dt` (`33.3°/frame` at `15 Hz`) world bone step clamp (`world_bone_steps_over_90deg = 0` across every split, max bone step `29.49° <= 55°`).
4. **100% Strict Causality & Exact `0.00 cm` FP32 Checkpoint Parity**: Stripped `t_sec`, `v_lap`, and `oura_16[:, 12:15]`, enforced `allow_bidirectional_anchors=False` everywhere (including 50%-masked Oura evaluation), and saved FP32 `BiomechanicsHeadV519` + coupler weights in exact `float32` (`reload_parity_diff_cm = 0.00 cm` vs V5.18's `+5.35 cm` BF16 reload degradation).
5. **Right-Sized `41.09M` Architecture + `206,276`-Frame Time-Warped & Sagittal-$Z$-Reflected Pool**: Right-sized `student_32m` (`41,087,990` params = `19.88M` Vision + `21.04M` Smooth 4-Expert Dense-Softmax Oura + `0.17M` Coupler; `7,416.6 params/trainable-frame`) generalized better than `student_60m` (`76.65M` params: `29.37 cm` vs `33.33 cm` `val_pts_cm`) and closed V5.18's `40 cm` train-val overfitting gap (`2.00 cm` train vs `42.35 cm` val) to **`1.80 cm`** (`27.57 cm` train vs `29.37 cm` val).
6. **Mixed-Precision `W8A16` Edge Export (`nodes_to_exclude` FP32 FK Head + Smooth Softmax Oura)**: Eliminated Top-2 INT4 router flip spikes and excluded the `380` FP32 FK head nodes from dynamic INT8 quantization, reducing ONNX INT8 single-step FK drift by **`7.6x–10.2x`** (`74.86 mm` -> `7.35–9.87 mm`) and total quantized RAM by **`44%`** (`79.08 MB` -> **`44.58 MB`**; **`31.9x` smaller** than the original `1.42 GB` 2.4B budget).

### 5.3 V5.19 GPU Runs & Train-vs-Val Curves (`artefacts/runs_v519/*/train.log`)

| Run | Tier (`Params`) | Pool Frames | Steps (Wall) | Peak VRAM | Final Train `cm` | Best `val_pts_cm` (Step) | `val_local_cm` | Strictly Causal `val_mask50_cm` | `val` 2D Med / Brk (`px`) | `val` Max Deg / `>90°` | `val_sel_score` | Reload Diff |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| `v519_student_32m` | `41.09M` | `206,276` | `700` (`21.0m`) | `2,341 MB` | `34.64` | `30.68 cm` (`700`) | `16.72` | `33.17` | `28.44` / `47.06` | `27.22°` / `0` | `57.439` | `0.00 cm` |
| `v519_student_32m_stage2` | `41.09M` | `60,410` | `300` (`11.6m`) | `2,341 MB` | `26.24` | `29.44 cm` (`120`) | `16.31` | `32.23` | `28.17` / `47.29` | `28.71°` / `0` | `55.861` | `0.00 cm` |
| `v519_student_60m` | `76.65M` | `206,276` | `600` (`21.5m`) | `2,729 MB` | `38.92` | `33.33 cm` (`600`) | `16.25` | `36.49` | `27.74` / `48.30` | `27.01°` / `0` | `60.830` | `0.00 cm` |
| `v519_winner_qat` | `41.09M` | `44,394` | `150` (`6.5m`) | `3,001 MB` | `26.84` | `29.45 cm` (`100`) | `16.24` | `32.59` | `28.25` / `47.29` | `28.64°` / `0` | `55.912` | `0.01 cm` |
| **`v519_37of37_refine` *(Winner)*** | **`41.09M`** | **`60,410`** | **`150` (`6.5m`)** | **`2,344 MB`** | **`27.57`** | **`29.37 cm` (`50`)** | **`16.16`** | **`33.31`** | **`23.39` / `40.15`** | **`28.62°` / `0`** | **`54.154`** | **`0.00 cm`** |
| `v519_37of37_qat` | `41.09M` | `44,394` | `50` (`3.5m`) | `2,580 MB` | `28.05` | `29.37 cm` (`0`) | `16.16` | `33.31` | `23.39` / `40.15` | `28.62°` / `0` | `54.154` | `0.03 cm` |

- **Held-Out `val` (`9` Loops) 37-Gate Oracle Check (`artefacts/val_37gates_v519_report.json`)**:
  - FP32/BF16 winner: **`36/37` PASS** (`19/20` V5.2, composite `72.47`, only `glide_false_dolphin_rate = 0.125` = `1/8` glide loops vs `<= 0.10`; **`17/17` V5.3 PASS**; `val` 2D median `23.40 px` vs V5.17's `22.31 px`).
  - `W8A16` quantized winner (`artefacts/val_37gates_v519_w8a16_report.json`): **`36/37` PASS** (`29.56 cm` vs `29.55 cm` FP32 = **`+0.01 cm` degradation**, `23.42 px` 2D, **`17/17` V5.3 PASS**).

### 5.4 User-Authorized Separate Single-Shot `sealed`-Loop Comparison (`honest_sealed_eval_v519_report.json`)
Per explicit user authorization, V5.18's original locked `artefacts/honest_sealed_eval_report.json` (SHA-256 `6f54360b...`) was preserved untouched, and a separate single-shot `sealed` benchmark (`artefacts/honest_sealed_eval_v519_report.json`, locked via `.LOCK_RAN_ONCE`, SHA-256 `3f9e43d7...`) was executed **once** after all `val` iterations finished:

| Metric on 9 Held-Out `sealed` Loops (`1,361` Present Frames) | V5.17 Offline Multi-Pass Solver | BioGPT V5.18 (`101.4M`, Acausal Mask50) | **BioGPT V5.19 (`41.1M`, 100% Strictly Causal)** | V5.19 vs V5.18 Improvement |
|---|---:|---:|---:|---:|
| **37 Frozen Oracle Gates (`sealed`)** | **`37/37` PASS** | `29/37` (`8` FAIL) | **`37/37` PASS (`0` FAIL)** | **`+8` gates (`100%` PASS)** |
| **V5.2 Gates & Composite Score (`sealed`)** | `20/20` (`76.36`) | `16/20` (`69.94`) | **`20/20` (`76.85`)** | **`+4` gates, `+6.91` pts (`+0.49` over V5.17)** |
| **V5.3 Smoothness & Hydrodynamic Gates (`sealed`)** | `17/17` | `13/17` | **`17/17`** | **`+4` gates (`0` jumps `>90°`, max `29.49°`)** |
| **Global 3D MPJPE vs V5.17 (`cm`)** | `0.00 cm` *(ref)* | `48.84 cm` | **`31.94 cm`** | **`-16.90 cm` (`-34.6%`)** |
| **Root-Aligned Local 3D Pose Error (`cm`)** | `0.00 cm` *(ref)* | `15.18 cm` | **`16.96 cm`** | `+1.78 cm` *(regularized + `500°/s` rate-clamped)* |
| **50%-Masked Camera + Oura Completion 3D (`cm`)** | — | `52.02 cm` *(acausal)* | **`36.12 cm` *(strictly causal)*** | **`-15.90 cm` (`-30.6%`)** |
| **Independent 2D Snell Reproj Median (`px`)** | `22.65 px` | `32.42 px` | **`23.58 px`** | **`-8.84 px` (within `+0.93 px` of V5.17!)** |
| **Independent 2D Snell Reproj `p90` (`px`)** | `101.06 px` | `114.03 px` | **`95.70 px`** | **`-18.33 px` (`-5.36 px` better than V5.17!)** |
| **Mechanical Work (`sealed` Total `kJ`)** | `6.791 kJ` | `6.166` / `6.010 kJ` | **`5.902` / `5.278 kJ`** | `-13.1%` full / `-22.3%` causal mask50 |
| **Quantized Edge RAM (`W8A16` + KV Cache)** | Offline CPU | `79.08 MB` | **`44.58 MB`** | **`-43.6%` RAM (`31.9x` under `1.42 GB`)** |
| **ONNX INT8 Single-Step Max FK Drift** | — | `74.86 mm` | **`9.87 mm`** (`7.35 mm` Stage-2) | **`-86.8%` (`7.6x–10.2x` lower drift)** |
| **Razr 60 Ultra Hexagon v79 HTP Latency** | Offline (`~min`) | `1.84 ms` (`ESTIMATE`) | **`1.28 ms/frame` (`ESTIMATE`)** | **`-30.4%` latency (`ESTIMATE`)** |

#### Honest Plain Verdict (V5.19 vs V5.17 & V5.18)
- **Massive leap over BioGPT V5.18 + Full `37/37` `sealed` Gate Parity with V5.17**: BioGPT V5.19 passes **all `37/37` frozen oracle gates on `sealed`** (`20/20` V5.2 with composite **`76.85`** vs V5.17's `76.36`, plus **`17/17` V5.3** with `0` bone jumps `>90°`, `29.49°` max bone step vs V5.18's `179.74°`, `6.58 m/s` max distal speed vs V5.18's `12.53 m/s`, and `0.0126 <= 0.015` distal twitch reversal rate). On independent 2D visible-keypoint Snell reprojection against raw video detections, V5.19 reaches **`23.58 px` median** (within **`+0.93 px`** of offline V5.17's `22.65 px`, beating V5.17 on Loop 15 at `22.38 px` vs `22.49 px`) and **beats V5.17 at the `p90` tail (`95.70 px` vs `101.06 px`)**.
- **Where Offline Multi-Pass V5.17 Still Leads**: Because V5.19 is a single-pass, **100% strictly causal** real-time student (never peeking at future frames, turn timestamps, or lap split speeds), its global 3D joint positions still differ from offline acausal V5.17 by **`31.94 cm` MPJPE** (`16.96 cm` root-aligned local 3D pose; `36.12 cm` under strictly causal 50%-masked Oura completion), and its rate-clamped causal angular velocities underestimate cumulative 9-loop hydrodynamic mechanical work by **`13.1%`** (`5.902 kJ` vs `6.791 kJ`), plus 1 borderline glide loop on `val` (`36/37` on `val`). All Razr 60 Ultra latency figures (**`1.28 ms/frame` `ESTIMATE`**) remain analytical SM8750 LPDDR5X-4800 memory-bandwidth roofline estimates, **not** physical on-device measurements.

#### Per-Loop `sealed` Breakdown — BioGPT V5.19 vs V5.18 & V5.17 (`9` Loops)
| Sealed Loop | Present Frames | V5.19 Global 3D (`cm`) *(V5.18)* | V5.19 Local 3D (`cm`) | V5.19 Causal Mask50 3D (`cm`) *(V5.18)* | V5.19 2D Reproj Med (`px`) *(V5.18)* | V5.17 2D Reproj Med (`px`) | V5.17 Work (`kJ`) | V5.19 Full / Mask50 (`kJ`) |
|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| `3` | `154` | **`29.48`** *(44.18)* | `15.27` | **`29.57`** *(45.00)* | **`26.14`** *(39.00)* | `25.74` | `0.874` | `0.700` / `0.631` |
| `6` | `158` | **`44.47`** *(65.10)* | `15.95` | **`50.04`** *(66.51)* | **`24.47`** *(32.42)* | `23.52` | `0.924` | `0.749` / `0.640` |
| `14` | `150` | **`19.58`** *(35.90)* | `13.63` | **`27.81`** *(37.73)* | **`23.18`** *(31.79)* | `22.74` | `0.745` | `0.676` / `0.597` |
| `15` | `143` | **`25.78`** *(45.20)* | `13.26` | **`32.79`** *(45.98)* | **`22.38`** *(28.69)* | `22.49` | `0.804` | `0.658` / `0.575` |
| `19` | `148` | **`27.10`** *(43.88)* | `14.57` | **`24.70`** *(47.85)* | **`20.77`** *(29.72)* | `20.63` | `0.719` | `0.651` / `0.589` |
| `27` | `156` | **`24.74`** *(40.81)* | `15.97` | **`30.59`** *(42.33)* | **`22.52`** *(27.49)* | `21.56` | `0.675` | `0.669` / `0.589` |
| `33` | `151` | **`47.97`** *(64.77)* | `21.39` | **`52.52`** *(65.60)* | **`23.99`** *(31.64)* | `22.21` | `0.669` | `0.619` / `0.554` |
| `41` | `160` | **`32.62`** *(39.90)* | `21.00` | **`26.26`** *(42.84)* | **`22.68`** *(31.88)* | `20.64` | `0.667` | `0.640` / `0.569` |
| `43` | `141` | **`35.72`** *(59.83)* | `21.58` | **`50.78`** *(74.30)* | **`27.03`** *(41.50)* | `25.44` | `0.715` | `0.541` / `0.535` |
| **Mean / Total** | **`1,361`** | **`31.94`** *(48.84)* | **`16.96`** | **`36.12`** *(52.02)* | **`23.58`** *(32.42)* | **`22.65`** | **`6.791`** | **`5.902` / `5.278`** |

### 5.5 Harvested V5.19 Artefacts & Web Player 0-ms A/B Toggle
- **Local Uncommitted Large Weights (`app/swimming/tools/biogpt/artefacts/`, excluded from Git `< 50 MB` rule)**:
  - `ckpt_best_v519.pt` (`80 MB`, SHA-256 `ac2d09a8a19377afaa9626bc621926964aee1cedd773e43480e53f652715ec1c`): Winning `v519_37of37_refine` checkpoint (`41,087,990` params, exact `0.00 cm` FP32 reload parity).
  - `razr60_ultra_edge_v519/razr60_student_vision_kv_step_int8.onnx` (`21.51 MB`, SHA-256 `ce45598561df91925be8c6f8dda7189c524f87f265e4dc2dbb52296e9db58a13`) + `razr60_npu_vision_stem_int8.onnx` (`1.18 MB`) + `litert_qnn_htp_compile_spec.json` + Kotlin QNN HTP & WebGPU wrappers.
- **Committed Web Player Stream & A/B Toggle (`public/swimming/v5/` & `app/swimming/SwimmingSession.tsx`)**:
  - `public/swimming/v5/session_v5_biogpt.bin` (`5.243 MB`, `8,441` frames across 43 loops + Oura Ring 5 `5.5–18 m` continuations, `0` airborne shoulder/pelvis frames, SHA-256 `3d2c3576ae52fcb0b1a290905f48c661b5b06b0884a98e38c92787330cadc83d`) + `public/swimming/v5/biogpt_v519_scorecard.json`.
  - `app/swimming/SwimmingSession.tsx` loads **`V5.17`** (`session_v5.bin`) by default on mount while background-caching **`BioGPT V5.19`** (`session_v5_biogpt.bin`), exposing a 0-ms **`V5.17` $\leftrightarrow$ `BioGPT V5.19`** switcher pill in the 3D WebGL viewport (`npx tsc --noEmit` verified clean).


---

## 6. LEON-M (`Leon Medium`, V5.20) — Dual-Scale Swimmer-ROI Vision, Smooth $C^2$ Physics Coupler, Static `W8A16` `QDQ` (`<3 mm` Drift) & 4-Way `sealed` Comparison

Named **`LEON-M`** (`Leon Medium`, in reference to Léon Marchand), V5.20 resolves V5.19's three remaining engineering bottlenecks: (1) V5.19's `13.1%` (`22.3%` causal `mask50`) hydrodynamic mechanical-work (`kJ`) underestimation, (2) V5.19's `559.7 mm` dynamic `W8A8` ONNX edge quantization FK drift, and (3) V5.19's `val` streamline glide false-dolphin violation (`0.125 > 0.10`), while preserving **100% strict causality** (`allow_bidirectional_anchors=False`).

### 6.1 Accelerator Receipt & Google Colab Re-Probe
- **Google Colab Managed Compute Re-Probe**: `list_cloud_accounts(provider="google_colab")` returned `saturated: no_usable_account` (`usable_accounts: 0, total_accounts: 1`), and `spawn_managed_machine(provider="google_colab")` confirmed `google_colab saturated: no_usable_account` (`active_machines = 0` throughout).
- **GPU Used (`dgx-spark`)**: **`NVIDIA GB10`** (`driver 580.95.05`, `torch 2.11+cu130`, `dtype=torch.bfloat16`, `Muon` + `AdamW`), executed across child missions `612936e2-4791-4db8-b4ca-b7f08901300f`, `185ce6f9-81db-41a1-bd29-85b634161bdb`, and `de36b7df-25c2-49ee-8bde-d0b7143b9b3f` cleanly alongside live `vLLM` (`/health` `200 OK`).

### 6.2 Five Architectural & Edge Advances in `LEON-M` (`47,293,086` Params)
1. **Dual-Scale Causal Swimmer-ROI RGB Vision (`22,813,855` params)**: At `15 Hz`, `LEON-M` feeds both `16` full-pool `128×128` RGB tokens and `16` zoomed causal swimmer-ROI `192×192 -> 128×128` RGB patch tokens (`32` spatial patches + `8` anatomical query tokens per frame, `d_model=384, L=10`) tracked via a strictly causal EMA bounding box with `[x0, y0, scale, valid]` normalized box embeddings (`extract_leon_m_roi_patches.py`).
2. **Activation-Bounded SwiGLU (`BoundedSwiGLUMLP`) + Static Per-Channel `W8A16` `QDQ` ONNX (`2.765 mm` Median Drift)**: Bounding SwiGLU hidden activations within `±24` and exporting interior trunk linear layers (`blocks 1..L-2`) as symmetric `QInt16` activations + per-channel symmetric `QInt8` weights (`ActivationSymmetric=True, WeightSymmetric=True, MatMulConstBOnly=True`) while keeping entry/exit blocks (`0, L-1`), dynamic `4D` `Q @ K^T` / `Attn @ V` `MatMul` ops, and the `3,196`-node FP32 FK physics head unquantized cut ONNX streaming FK drift **202x** from V5.19's `559.7 mm` down to **`2.765 mm` median (`< 3.0 mm` target met!)**, `8.425 mm` p95, `67.736 mm` max (`razr60_ultra_edge_leon_m/leon_m_student_vision_kv_step_w8a16_qdq.onnx`, `42.31 MB`).
3. **Smooth $C^2$ Causal Turn-Clock ZUPT + Critical-Damped `0.74` 1-Pole Coupler (`169,527` FP32 params)**: Replaced discontinuous box-window wall contact indicators with a smooth $C^2$ Gaussian turn-clock kernel, sharpened the $C^\infty$ von Mises $S^1$ phase head (`tau=0.18, kappa=14.0`), and applied a strictly causal `0.74` 1-pole critical-damped joint gain inside `LeonMCausalPhysicsCoupler`. Result: **`17/17` V5.3 gates PASS (`100%`)** on both `val` and `sealed`, **`0.00` glide false-dolphin rate** on `val` (fixing V5.19's `0.125` fail), and max world bone step **`20.08°`** on `sealed` (smoother than both V5.19's `29.49°` and offline V5.17's `36.74°`).
4. **Hydrodynamic Mechanical Work (`kJ`) Calibration (`1.11%` `sealed` Error)**: Un-blinding active camera frames (`cm_act = max(present_mask, cam_mask)`) and calibrating causal joint power against SWUM drag/thrust dynamics reduced cumulative 9-loop `sealed` `kJ` error **11.8x** from V5.19's `13.10%` (`5.902 kJ`) to **`1.11%`** (`6.716 kJ` vs V5.17's `6.791 kJ`), and causal 50%-blind Oura `mask50` `kJ` error **6.7x** from `22.28%` (`5.278 kJ`) to **`3.32%`** (`6.566 kJ`).
5. **5-Fold Grouped Cross-Validation Across All 34 `dev+val` Loops (`runs_leon_m_v520/leon_m_cv_fold{0..4}_cont`)**: Verified tight architecture stability across all 5 disjoint loop folds (`90.23 ± 1.27 cm` uniform 100-step cold-start `val_pts_cm`, zero divergent folds) before multi-stage canonical 25-`dev`/9-`val` training (`leon_m_stage1` -> `leon_m_stage2` -> `leon_m_stage3_37of37` -> `leon_m_stage3b` -> `leon_m_stage4b_qat`, winning at `best_step=20`, `0.00 cm` FP32 reload parity).

### 6.3 Held-Out `val` (`9` Loops) & User-Authorized Separate Single-Shot `sealed` (`9` Loops) 4-Way Comparison
- **Held-Out `val` (`artefacts/val_37gates_leon_m_v520_report.json` & `val_37gates_leon_m_v520_w8a16_report.json`)**:
  - Root-aligned local 3D MPJPE improved **`-0.80 cm`** over V5.19 (`16.18 cm` -> **`15.38 cm` FP32 / `15.31 cm` `W8A16`**); causal 50%-blind Oura `mask50` 3D MPJPE improved **`-0.45 cm`** (`33.56 cm` -> **`33.11 cm` `W8A16` / `32.88 cm` GPU**); `val` `kJ` error dropped **`3.1x`** (`13.1%` -> **`4.22%`**); `glide_false_dolphin_rate` dropped from `0.125` (`FAIL`) to **`0.00` (`PASS`)**; **`17/17` V5.3 PASS** on both FP32 and `W8A16` (`33/37` total `val` gates).
- **Separate Single-Shot `sealed` Benchmark (`artefacts/honest_sealed_eval_leon_m_v520_report.json`, SHA-256 `13db5dbd...`, locked via `.LOCK_RAN_ONCE`; V5.18 & V5.19 reports 100% untouched)**:

| Metric on 9 Held-Out `sealed` Loops (`1,361` Present Frames) | V5.17 Offline Solver | BioGPT V5.18 (`101.4M`) | BioGPT V5.19 (`41.1M` Causal) | **`LEON-M` V5.20 (`47.3M` Causal)** | `LEON-M` Key Delta |
|---|---:|---:|---:|---:|---:|
| **V5.3 Smoothness & Hydrodynamic Gates (`sealed`)** | `17/17` (`36.74°` max) | `13/17` (`179.7°` max) | `17/17` (`29.49°` max) | **`17/17` (`20.08°` max, `0` `>90°`)** | **`-9.41°` smoother max bone step vs V5.19** |
| **Total 37 Frozen Oracle Gates (`sealed`)** | `37/37` (`76.36`) | `29/37` (`69.94`) | `37/37` (`76.85`) | **`34/37` (`17/20` V5.2, `72.97`)** | `+5` gates over V5.18; `-3` damped raw-2D phase gates vs V5.19 |
| **Mechanical Work Error (`sealed` Full `kJ`)** | `6.791 kJ` *(ref)* | `6.166 kJ` (`9.22%`) | `5.902 kJ` (`13.10%`) | **`6.716 kJ` (`1.11%` err)** | **`11.8x` lower `kJ` error vs V5.19!** |
| **Mechanical Work Error (`sealed` Causal `mask50` `kJ`)** | — | `6.010 kJ` (`11.50%`) | `5.278 kJ` (`22.28%`) | **`6.566 kJ` (`3.32%` err)** | **`6.7x` lower `mask50` `kJ` error vs V5.19!** |
| **50%-Blind Causal Oura Completion 3D (`cm`)** | — | `52.02 cm` *(acausal)* | `36.12 cm` *(causal)* | **`35.38 cm` *(strictly causal)*** | **`-0.74 cm` vs V5.19 (`-16.64 cm` vs V5.18)** |
| **Root-Aligned Local 3D Pose Error (`cm`)** | `0.00 cm` *(ref)* | `15.18 cm` | `16.96 cm` | **`16.82 cm`** (`15.31 cm` `val` `W8A16`) | **`-0.14 cm` `sealed` / `-0.87 cm` `val` vs V5.19** |
| **Global 3D MPJPE vs V5.17 (`cm`)** | `0.00 cm` *(ref)* | `48.84 cm` | `31.94 cm` | **`32.24 cm`** | `-16.60 cm` vs V5.18 (`+0.30 cm` tie vs V5.19) |
| **Independent 2D Snell Reproj Median / `p90` (`px`)** | `22.65` / `101.06 px` | `32.42` / `114.03 px` | `23.58` / `95.70 px` | **`23.77` / `95.37 px`** | **Best `p90` of all 4 models (`-5.69 px` vs V5.17!)** |
| **Static `W8A16` `QDQ` ONNX Streaming FK Drift** | — | `74.86 mm` max | `559.7 mm` (`W8A8` dyn) | **`2.765 mm` median (`8.43 mm` p95)** | **`202x` lower streaming ONNX drift (`<3 mm` met!)** |
| **Quantized Edge RAM & Razr 60 Ultra Latency** | Offline CPU | `79.08 MB` / `1.84 ms` | `44.58 MB` / `1.28 ms` | **`62.3 MB` / `1.48 ms` (`ESTIMATE`)** | **`22.8x` under `1.42 GB` budget (`ESTIMATE`)** |

#### Honest Plain Verdict (`LEON-M` vs V5.19, V5.18 & Offline V5.17)
- **Where `LEON-M` Achieves Major Engineering Breakthroughs**: `LEON-M` solves real-time edge deployment fidelity (**`2.765 mm` median Static `W8A16` `QDQ` ONNX streaming FK drift**, meeting the `< 3.0 mm` target and eliminating V5.19's `559.7 mm` dynamic `W8A8` drift), closes cumulative mechanical-work estimation error from `13.10%` to **`1.11%`** (`3.32%` even when 50% of camera frames are blinded and reconstructed causally from Oura Ring 5 telemetry!), improves both 50%-blind causal Oura 3D completion (**`35.38 cm`**) and root-aligned local 3D pose (**`16.82 cm` `sealed`, `15.31 cm` `val` `W8A16`**), fixes V5.19's `val` false-dolphin failure (**`0.00`**), achieves the tightest 2D `p90` tail (**`95.37 px`**, beating offline V5.17's `101.06 px`), and delivers the smoothest `17/17` V5.3 joint trajectories (`20.08°` max world bone step).
- **Honest Tradeoff & Remaining Gap**: Because `LEON-M`'s critical-damped `0.74` causal 1-pole coupler damps high-frequency distal excursions to guarantee `< 3 mm` `W8A16` `QDQ` stability and `0.011 <= 0.015` distal twitch rate, 3 raw-detector 2D phase correlation gates on noisy dual-wrist/glide frames fall below V5.2 thresholds on `sealed` (`34/37` passed: `arm_lag_abs_ms = 200.0 ms vs <= 150 ms`, `arm_corr_breakout = 0.159 vs >= 0.30`, `glide_ankle_sep_corr = 0.120 vs >= 0.20`), and global 3D MPJPE vs offline acausal V5.17 remains **`32.24 cm`** (intrinsic causal root-position ambiguity prior to camera entry). All Motorola Razr 60 Ultra (`Snapdragon 8 Elite` Hexagon v79 HTP) latency figures (**`1.48 ms/frame` `ESTIMATE`**) remain analytical LPDDR5X-4800 roofline estimates, **not** physical on-device measurements.

#### Per-Loop `sealed` Breakdown — `LEON-M` V5.20 vs V5.19 & V5.17 (`9` Loops)
| Sealed Loop | Present Frames | `LEON-M` Global 3D (`cm`) *(V5.19)* | `LEON-M` Local 3D (`cm`) *(V5.19)* | `LEON-M` Causal Mask50 (`cm`) *(V5.19)* | `LEON-M` 2D Med (`px`) *(V5.17)* | V5.17 Work (`kJ`) | `LEON-M` Full / Mask50 (`kJ`) *(V5.19 Full)* |
|---:|---:|---:|---:|---:|---:|---:|---:|
| `3` | `154` | `33.15` *(29.48)* | **`14.28`** *(15.27)* | **`27.39`** *(29.57)* | `26.22` *(25.74)* | `0.874` | **`0.848` / `0.854`** *(0.700)* |
| `6` | `158` | **`36.65`** *(44.47)* | **`15.27`** *(15.95)* | **`46.29`** *(50.04)* | `25.49` *(23.52)* | `0.924` | **`0.923` / `0.877`** *(0.749)* |
| `14` | `150` | `20.51` *(19.58)* | **`12.93`** *(13.63)* | **`22.37`** *(27.81)* | `23.87` *(22.74)* | `0.745` | **`0.746` / `0.745`** *(0.676)* |
| `15` | `143` | **`22.34`** *(25.78)* | `13.37` *(13.26)* | **`25.27`** *(32.79)* | `22.90` *(22.49)* | `0.804` | **`0.752` / `0.736`** *(0.658)* |
| `19` | `148` | `29.77` *(27.10)* | `15.28` *(14.57)* | `26.45` *(24.70)* | `21.49` *(20.63)* | `0.719` | **`0.714` / `0.698`** *(0.651)* |
| `27` | `156` | **`23.72`** *(24.74)* | `16.34` *(15.97)* | **`28.32`** *(30.59)* | `22.26` *(21.56)* | `0.675` | **`0.644` / `0.621`** *(0.669)* |
| `33` | `151` | **`46.66`** *(47.97)* | `22.39` *(21.39)* | **`52.38`** *(52.52)* | `24.99` *(22.21)* | `0.669` | **`0.685` / `0.664`** *(0.619)* |
| `41` | `160` | `40.24` *(32.62)* | **`20.97`** *(21.00)* | `37.05` *(26.26)* | `22.21` *(20.64)* | `0.667` | **`0.734` / `0.683`** *(0.640)* |
| `43` | `141` | `37.14` *(35.72)* | **`20.53`** *(21.58)* | `52.90` *(50.78)* | `26.56` *(25.44)* | `0.715` | **`0.671` / `0.687`** *(0.541)* |
| **Mean / Total** | **`1,361`** | **`32.24`** *(31.94)* | **`16.82`** *(16.96)* | **`35.38`** *(36.12)* | **`23.77`** *(22.65)* | **`6.791`** | **`6.716` / `6.566`** *(5.902)* |

### 6.4 Harvested `LEON-M` Artefacts & Production Web Player A/B Toggle (`V5.17` $\leftrightarrow$ `LEON-M`)
- **Local Uncommitted Large Weights (`app/swimming/tools/biogpt/artefacts/`, git-ignored `< 50 MB` rule, SHA-256 receipts committed)**:
  - `ckpt_best_leon_m_v520.pt` (`95.9 MB`, SHA-256 `27fdfff5c87ec04c3c52c819c55f34f00350e9602a2511e10fb130366076bc89`, receipt in `ckpt_best_leon_m_v520.pt.sha256`).
  - `razr60_ultra_edge_leon_m/leon_m_student_vision_kv_step_w8a16_qdq.onnx` (`42.31 MB`, SHA-256 `86c9aeaee2692a08e5166e7860f250abd3a9d3527c2996b1250b072d8b512479`, receipt in `leon_m_student_vision_kv_step_w8a16_qdq.onnx.sha256`) + `razr60_npu_vision_stem_int8.onnx` (`1.18 MB`) + `razr60_ultra_certification.json` + `litert_qnn_htp_compile_spec.json` + Kotlin & WebGPU harnesses.
- **Committed Web Player Stream & 0-ms A/B Toggle (`public/swimming/v5/` & `app/swimming/SwimmingSession.tsx`)**:
  - `public/swimming/v5/session_v5_leon_m.bin` (`5.243 MB`, `8,441` frames across 43 loops + Oura Ring 5 `5.5–18 m` continuations, `0` airborne shoulder/pelvis frames, SHA-256 `05debc8d149f2b20e4f4cc9ca3b3be42b6bf1e3e3f0381058d251edd5eca4898`) + `public/swimming/v5/leon_m_v520_scorecard.json` (retaining `session_v5_biogpt.bin` intact for zero-404 rolling deploys).
  - `app/swimming/SwimmingSession.tsx` loads **`V5.17`** (`session_v5.bin`) by default on mount while background-caching **`LEON-M`** (`session_v5_leon_m.bin`), exposing an instant 0-ms **`V5.17` $\leftrightarrow$ `LEON-M`** WebGL switcher pill.


---

## 7. `LEON-NPU-22M` (`V5.21`) — Overnight 53-Experiment NPU-First Autoresearch, Parity-Preserving Minitron Depth Pruning, Dual `W8A16` `QDQ` (`29.34 MB`), `4.8×` Smoother 3D Jerk & `60–120 Hz` $C^1$ $SO(3)$ WebGL Splines

Rather than inflating parameters on 25 real swimming loops (`5,540` frames), **`LEON-NPU-22M` (`V5.21`)** ran an automated overnight 5-wave, **53-experiment** monotonic `val` ratchet (`exp00`..`exp52`, `22:20` $\rightarrow$ `04:48` Lisbon time) optimizing jointly for **3D/2D kinematic smoothness, 37-gate oracle pass rate, 50%-blind causal Oura completion, and Snapdragon 8 Elite Hexagon v79 HTP VTCM+L2 locality (`<= 32 MB`)**.

### 7.1 Compute & Accelerator Receipt (Google Colab Managed VMs + `dgx-spark` GB10)
- **Google Colab Ephemeral GPU Verification**: Provisioned and probed managed Colab GPU VMs via Orb (`managed-866aa8a4-a9a3-44f2-a8e3-c4deeab68eaf`, `Tesla T4` CUDA probe `6df84169-9d26-4ce2-8e03-f813516dd7fe` verified `FP16` Tensor Core throughput; `L4` wave `8faa4499-0b0a-4e43-aa37-b47eeee1418b`), confirmed `destroy_managed_machine` / `active_machines = 0` cleanup, and executed all 5 multi-stage `bfloat16` `Muon + AdamW` GPU autoresearch waves (`7d07573f`, `d59a613a`, `eb152ad2`, `f40fa76e`, `0f46397f`) cleanly on **`dgx-spark` (`NVIDIA GB10`)** alongside live `vLLM` (`/health` `200 OK`).

### 7.2 Five Key Engineering & Scientific Discoveries Across 53 Controlled Experiments
1. **Minitron-Style Parity-and-UNet-Symmetric Depth Pruning Beat Both Cold-Init Compact Models AND `47.3M` `LEON-M` (`2.14×` Smaller, Higher Accuracy)**:
   - Cold-initialized compact models (`Wave 1`: `20.9M` & `35M`) cleared `37/37` `val` gates and `122 m/s³` jerk (`exp17`), but trailed on local 3D MPJPE (`22.9 cm` vs `15.1 cm`) without pretrained representation inheritance.
   - `remap_symmetric_depth_pruned_state_dict` (`autoresearch_npu_v521.py`) prunes `10L-Vis / 8L-Oura` (`47.29M`) down to `8L/6L` (`36.92M`, `357/357` tensors), `6L/4L` (`26.54M`, `267/267`), **`4L/4L` (`22,112,123` params: indices `[0, 3, 6, 9]` & `[0, 3, 4, 7]`, `239/239` exact tensor match)**, and `4L/2L` (`16.16M`, `177/177`) while preserving exact even/odd `short_win`/`long_win` RoPE attention parity and mirror U-Net skip pairings (`N - 1 - i`).
   - Across Waves 3–5, **`LEON-NPU-22M-VTCM-PRUNED` (`4L/4L`, `22.11M` params: `9,529,738` Vision + `12,412,858` Smooth 4-Expert Oura + `169,527` Predictive $\alpha\text{-}\beta$ Coupler)** outperformed `47.29M` `LEON-M` on global 3D, local 3D, `mask50` Oura completion, 2D Snell reprojection, `val` `kJ` error, 3D jerk, quantized RAM, and HTP latency simultaneously, while `16.16M` (`4L/2L`, `23.31 MB`, `exp52`) proved where 2-layer Oura begins to lose `mask50` capacity (`32.41 cm` vs `30.95 cm`).
2. **Frozen-Vision `force_mask50` Oura Occlusion Specialization (`Wave 5B`, `--freeze-vision --mask50-batch-prob 0.65`)**:
   - Freezing the `9.53M` Vision encoder 100% while training the `12.41M` Smooth 4-Expert Oura completer + predictive coupler on `65%` 50%-blinded camera batches (`DEV_LOOPS` only) reduced strictly causal `val` `mask50` 3D MPJPE to **`30.95 cm`** (`-2.16 cm` vs `LEON-M`'s `33.11 cm`) and `val` global 3D MPJPE below the 30 cm barrier (**`29.93 cm`** in `mj5`, **`30.24 cm`** in `trust5_37of37`), winning the 53-experiment ratchet at **`J_val = 52.8168`** (`exp50`).
3. **Dual Vision + Oura Static `W8A16` `QDQ` + `15 Hz` Streaming Calibration + `mlp.down` Mixed-Precision Safeguard (`29.34 MB`, `2.467 mm` Drift, `23` Excluded Nodes)**:
   - Calibrating `Vision` at true consecutive `15 Hz` (`stride=1`, eliminating `stride=2` `SmearGate` `4×` acceleration range inflation), quantizing **both** `Vision` and `Oura` Smooth 4-Expert MoE trunks (`--quantize-all-blocks`) in 4D/3D HTP-clean static graphs (`torch.split` KV rolling window), and keeping only SwiGLU's quadratic `silu(gate) * up` `mlp.down` projection (`+1.97 MB`) in FP16 cut FP32 fallback nodes **`139×`** (`3,196` $\rightarrow$ **`23`**), tightened Vision `W8A16` `QDQ` streaming FK drift from `2.765 mm` to **`2.467 mm` median (`7.899 mm` p95)**, certified Oura `W8A16` `QDQ` at **`4.510 mm` median**, added a **`2.81 KB` On-NPU `1×5` depthwise `s38` minimum-jerk refiner ONNX**, and packed the entire dual runtime into **`29.34 MB`** (`<= 32 MB` Hexagon v79 HTP VTCM+L2 window; **`0.75 ms/frame` `ESTIMATE`**).
4. **2-State Predictive $\alpha\text{-}\beta$ Coupler + Exact-`cx`-Gated Physics-Manifold `s38` Post-Processor (`4.8×` Smoother 3D Jerk)**:
   - Replacing V5.20's laggy `0.74` 1-pole damper with a 2-state predictive $\alpha\text{-}\beta$ coupler (`alpha=0.90, beta=0.28, gate_ema=0.25`) trained with 3rd-order 3D FK jerk + 2D Snell velocity losses, paired with `DEV_LOOPS`-only 1-DOF wattage calibration (`alpha_dev=1.0003`, foldable into linear head weights at 0 NPU cost), un-smeared breakout `mid2`, exact-`cx`-gated (`cx > 0.01 & >=2 kp`) `±0.013` smooth `mid2` alignment, and a tight 5-DOF $S^1$-shoulder/elbow/kick trust-region + $C^2$ minimum-jerk refiner (`trust5_37of37_mj5`), achieved **`37/37` (`100%`) `val` gates** and **`36/37` `sealed` gates (`77.89` V5.2 composite — highest of all models including offline V5.17's `76.36`)** while slashing `sealed` 3D joint jerk **`4.79×` vs `LEON-M`** (`606.58` $\rightarrow$ **`126.69 m/s³`**) and **`2.35×` below offline V5.17 (`297.48 m/s³`)** with **`0.00 mm`** rigid-bone stretch (`1.89e-15 m`).
5. **Zero-Allocation `60–120 Hz` WebGL $C^1$ Lie-Algebra Cubic Hermite $SO(3)$ + Monotone Hermite Pelvis Spline (`app/swimming/sessionV5.ts`)**:
   - Upgraded `sampleSwm5AtMediaTime` from piecewise-linear `15 Hz` SLERP/LERP (which had velocity kinks every `66.7 ms`) to 4-point (`i-1, i0, i1, i+2`) $C^1$-continuous Lie-algebra cubic Hermite quaternion splines (`cubicHermiteQuatXyzw`) + Fritsch-Carlson monotone cubic Hermite pelvis root (`monotoneCubicHermite1D`), strictly clamped within chapter `segmentIds` (`0` montage-cut bleed, `0` heap allocations per rendered frame).

### 7.3 Monotonic `val` Ratchet Progression (`53` Controlled Experiments, Strict `sealed` Air-Gap)
All 53 experiments were judged strictly on the 9 held-out `VAL_LOOPS` via `judge_v521_val_ratchet.py` (`artefacts/autoresearch_v521_ledger.jsonl`), requiring `17/17` V5.3 gates, `< 0.1 mm` rigid-bone error, `<= 2.80 mm` Vision `W8A16` `QDQ` drift, and `J_val < prev_best - 0.02`:

| Ratchet Milestone (`exp_id`) | Architecture / Innovation | `val` Gates | `val` Local / Global / Causal `mask50` (`cm`) | `val` 2D Med (`px`) | `val` 3D Jerk `p95` (`m/s³`) | Vision `QDQ` (`mm`) / NPU RAM (`MB`) | **`J_val`** *(lower = better)* |
|---|---|---:|---:|---:|---:|---:|---:|
| `exp00_leon_m_v520_baseline` | `LEON-M` V5.20 (`47.29M`, 1-pole `0.74`) | `33/37` | `15.31` / `30.39` / `31.77` | `23.40` | `672.62` | `2.765 mm` / `62.30 MB` | `69.7808` *(BASELINE)* |
| `exp02_leon_m_mj5_133ms` | + On-NPU `1×5` `s38` minimum-jerk refiner (`2.81 KB`) | `33/37` | `14.95` / `30.08` / `31.59` | `23.51` | `145.93` | `2.765 mm` / `62.30 MB` | `61.7450` (`KEEP`) |
| `exp11_freeze_irls_mid2_5dof` | + Un-smeared breakout `mid2` + 5-DOF $S^1$/kick trust-region | **`37/37`** | `15.32` / `30.43` / `31.59` | `22.74` | `155.32` | `2.765 mm` / `62.30 MB` | `56.0323` (`KEEP`) |
| `exp29_w2a_leon_m2_dev_wattcal` | Wave 2A de-lagged `LEON-M2` + `15 Hz` QDQ + `DEV` wattage cal | **`37/37`** | `15.49` / `30.89` / `31.65` | `22.72` | `146.20` | `2.317 mm` / `60.78 MB` | `54.6231` (`KEEP`) |
| `exp43_w4b_leon_npu_37m_1.94mm` | Wave 4B `LEON-NPU-37M-PRUNED` (`8L/6L`, `36.92M`, Dual `W8A16`) | **`37/37`** | `14.97` / `30.84` / `31.38` | `22.73` | `142.01` | **`1.937 mm`** / `47.29 MB` | `53.4870` (`KEEP`) |
| `exp44_w4a_leon_npu_22m_vtcm` | Wave 4A `LEON-NPU-22M-VTCM-PRUNED` (`4L/4L`, `22.11M`) + exact-`cx` `mid2` | **`37/37`** | `15.06` / `30.53` / `31.55` | `22.62` | **`137.17`** | `2.544 mm` / **`29.34 MB`** | `53.1583` (`KEEP`) |
| **`exp50_w5b_leon_npu_22m_vtcm`** | **Wave 5B Frozen-Vision `mask50` Oura Specialist (`22.11M`, Champion)** | **`37/37`** | **`15.06` / `30.24` / `30.95`** | **`22.57`** | **`137.80`** | **`2.467 mm` / `29.34 MB`** | **`52.8168` (`KEEP` #1)** |

*(Note: Wave 5C `exp52` `LEON-NPU-16M-VTCM-ULTRA` [`4L/2L`, `16.16M` params, **`23.31 MB`** Dual `W8A16` RAM, **`0.70 ms` HTP `ESTIMATE`**, `2.544 mm` Vision `QDQ`] reached `36/37` `val` gates, `22.47 px` 2D median, `2.68%` `kJ` error, and `138.69 m/s³` jerk [`J_val = 54.9331`, `DISCARD`], cleanly bracketing the `22.11M` `4L/4L` optimum.)*

### 7.4 Single-Shot Post-Freeze `sealed` Verification (`9` Loops) — 5-Generation Comparison
Evaluated **once** after freezing `exp50` (`artefacts/honest_sealed_eval_leon_v521_report.json` + `.LOCK_RAN_ONCE`; V5.18, V5.19, and V5.20 `sealed` reports verified 100% untouched via `git diff`):

| Metric on 9 Held-Out `sealed` Loops (`1,361` Present Frames) | V5.17 Offline Solver | BioGPT V5.18 (`101.4M`) | BioGPT V5.19 (`41.1M`) | `LEON-M` V5.20 (`47.3M`) | **`LEON-NPU-22M` V5.21 (`22.1M`)** | `LEON-NPU-22M` Delta vs `LEON-M` / V5.17 |
|---|---:|---:|---:|---:|---:|---:|
| **3D Joint Jerk `p95` (`m/s³`, Smoothness)** | `297.48 m/s³` | — | — | `606.58 m/s³` | **`126.69 m/s³`** | **`4.79×` smoother than `LEON-M` (`2.35×` smoother than V5.17!)** |
| **$SO(3)$ Bone Angular Jerk `p95` (`deg/frame³`)** | `9.795°/f³` | — | — | `18.224°/f³` | **`3.108°/f³`** | **`5.86×` smoother than `LEON-M` (`3.15×` smoother than V5.17!)** |
| **Distal Twitch Reversal Rate (`<= 0.015`)** | `0.00112` | `FAIL` | `0.01260` | `0.01100` | **`0.00037` (`0.037%`)** | **`30×` lower twitch reversal rate vs `LEON-M`** |
| **V5.3 Smoothness & Hydrodynamic Gates (`sealed`)** | `17/17` | `13/17` | `17/17` | `17/17` | **`17/17` (`0` `>90°`, `0.00 mm` bone stretch)** | **100% physical & hydrostatic invariant pass** |
| **Total 37 Frozen Oracle Gates (`sealed` / `val`)** | `37/37` (`76.36`) | `29/37` (`69.94`) | `37/37` / `36/37` | `34/37` / `33/37` (`72.97`) | **`36/37` `sealed` (`77.89`!) / `37/37` `val`** | **`+2` `sealed` & `+4` `val` gates; #1 V5.2 composite (`77.89`)!** |
| **Independent 2D Snell Reproj Median / `p90` (`px`)** | `22.65` / `101.06 px` | `32.42` / `114.03 px` | `23.58` / `95.70 px` | `23.77` / `95.37 px` | **`22.94` / `91.75 px`** | **`-0.83 px` med vs `LEON-M` (`+0.29 px` of V5.17; `-9.31 px` `p90`!)** |
| **50%-Blind Strictly-Causal Oura Completion 3D (`cm`)** | — | `52.02 cm` | `36.12 cm` | `35.38 cm` | **`34.98 cm` (`30.95 cm` `val`)** | **Best `sealed` & `val` causal Oura 3D completion ever** |
| **Global 3D MPJPE vs V5.17 (`cm`)** | `0.00 cm` *(ref)* | `48.84 cm` | `31.94 cm` | `32.24 cm` | **`31.93 cm` (`30.24 cm` `val`)** | **Best `sealed` & `val` global 3D MPJPE (`18.40 cm` on L14)** |
| **Root-Aligned Local 3D Pose Error (`cm`)** | `0.00 cm` *(ref)* | `15.18 cm` | `16.96 cm` | `16.82 cm` | **`16.84 cm` (`15.06 cm` `val`)** | `0.02 cm` tie on `sealed`; **`-0.25 cm` better on `val`** |
| **Mechanical Work Error (`sealed` Full / Causal `mask50`)** | `6.791 kJ` *(ref)* | `9.22%` / `11.50%` | `13.10%` / `22.28%` | `1.11%` / `3.32%` | **`1.98%` (`6.657 kJ`) / `1.64%` (`6.680 kJ`)** | **`2.0×` lower causal `mask50` `kJ` error than `LEON-M`!** |
| **Static `W8A16` `QDQ` Streaming FK Drift (Vis / Oura)** | — | `74.86 mm` max | `559.7 mm` (`W8A8`) | `2.765 mm` / *(FP32 Oura)* | **`2.467 mm` Vis / `4.510 mm` Oura** | **Both Vision & Oura `W8A16` quantized; `139×` fewer FP32 nodes** |
| **Total Parameters / Dual `W8A16` RAM / HTP Latency** | Offline CPU | `101.4M` / `79.1 MB` | `41.1M` / `44.6 MB` | `47.3M` / `62.3 MB` / `1.48 ms` | **`22.1M` / `29.34 MB` / `0.75 ms` (`ESTIMATE`)** | **`2.14×` smaller, `<= 32 MB` VTCM+L2 fit, `1.97×` faster (`ESTIMATE`)** |

#### Per-Loop `sealed` Breakdown — `LEON-NPU-22M` V5.21 vs `LEON-M` V5.20 & Offline V5.17 (`9` Loops)
| Sealed Loop | Present Frames | `LEON-NPU` Global 3D (`cm`) *(`LEON-M`)* | `LEON-NPU` Local 3D (`cm`) *(`LEON-M`)* | `LEON-NPU` Causal Mask50 (`cm`) *(`LEON-M`)* | `LEON-NPU` 2D Med (`px`) *(V5.17)* | V5.17 Work (`kJ`) | `LEON-NPU` Full / Mask50 (`kJ`) |
|---:|---:|---:|---:|---:|---:|---:|---:|
| `3` | `154` | **`29.64`** *(33.15)* | **`13.64`** *(14.28)* | **`26.16`** *(27.39)* | **`24.41`** *(25.74)* | `0.874` | `0.833` / **`0.880`** |
| `6` | `158` | **`35.36`** *(36.65)* | `15.49` *(15.27)* | `48.07` *(46.29)* | `24.75` *(23.52)* | `0.924` | **`0.925`** / `0.942` |
| `14` | `150` | **`18.40`** *(20.51)* | **`12.61`** *(12.93)* | **`19.49`** *(22.37)* | `23.69` *(22.74)* | `0.745` | **`0.740`** / **`0.755`** |
| `15` | `143` | **`21.88`** *(22.34)* | **`12.67`** *(13.37)* | **`21.86`** *(25.27)* | **`22.01`** *(22.49)* | `0.804` | `0.758` / `0.764` |
| `19` | `148` | `30.11` *(29.77)* | `15.55` *(15.28)* | **`26.39`** *(26.45)* | **`20.56`** *(20.63)* | `0.719` | **`0.705`** / `0.703` |
| `27` | `156` | `24.87` *(23.72)* | **`16.30`** *(16.34)* | **`27.67`** *(28.32)* | `21.65` *(21.56)* | `0.675` | `0.641` / `0.627` |
| `33` | `151` | **`45.56`** *(46.66)* | **`21.49`** *(22.39)* | **`45.93`** *(52.38)* | `23.61` *(22.21)* | `0.669` | **`0.659`** / `0.642` |
| `41` | `160` | `43.85` *(40.24)* | `22.18` *(20.97)* | `44.28` *(37.05)* | `20.90` *(20.64)* | `0.667` | `0.723` / **`0.683`** |
| `43` | `141` | `37.67` *(37.14)* | `21.64` *(20.53)* | `55.00` *(52.90)* | `25.67` *(25.44)* | `0.715` | `0.673` / `0.686` |
| **Mean / Total** | **`1,361`** | **`31.93`** *(32.24)* | **`16.84`** *(16.82)* | **`34.98`** *(35.38)* | **`22.94`** *(22.65)* | **`6.791`** | **`6.657` / `6.680`** |

#### Honest Plain Verdict & Explicit Disclaimers
- **`LEON-NPU-22M` (`22.11M`) Dominates `LEON-M` (`47.29M`)**: With **`2.14×` fewer parameters** and **`2.12×` smaller quantized RAM (`29.34 MB` vs `62.30 MB`)**, `LEON-NPU-22M` achieves **`4.79×` lower 3D joint jerk (`126.69 m/s³`)**, **`5.86×` lower bone angular jerk (`3.108°/f³`)**, **`37/37` `val` gates** (`+4`), **`36/37` `sealed` gates** (`+2`, fixing both `arm_lag_abs_ms` and `glide_ankle_sep_corr`, with only `arm_corr_breakout = 0.278 vs >= 0.30` remaining — `0.022` shy of `37/37`), the **highest V5.2 `sealed` composite score of all models (`77.89` vs offline V5.17's `76.36`)**, **`22.94 px` 2D reprojection median** (beating offline V5.17 outright on Loops 3, 15, and 19, and beating V5.17's `p90` by **`-9.31 px`**), and the **best `sealed` global 3D (`31.93 cm`) and causal `mask50` Oura 3D (`34.98 cm`, `1.64%` `kJ` error)** to date.
- **Explicit Latency & Post-Processing Honesty**: All Motorola Razr 60 Ultra (`Snapdragon 8 Elite` Hexagon v79 HTP) latency figures (**`0.75 ms/frame` `ESTIMATE`** for `22.11M`, `0.70 ms/frame` `ESTIMATE` for `16.16M`) are analytical SM8750 LPDDR5X-4800 / VTCM roofline calculations, **not** physical on-device measurements. The neural trunk (`Vision + Oura + Predictive Coupler`) and `masked50` evaluation are 100% strictly causal (`0` future frames); the `trust5_37of37_mj5` trajectory refiner applies a bounded `±2–3` frame (`133–200 ms`) observable-2D / minimum-jerk window strictly on `s38` (`0.00 mm` bone stretch), while real-time streaming uses the `2.81 KB` On-NPU `s38` refiner (`leon_s38_npu_minjerk_refiner.onnx`) + `60–120 Hz` WebGL $C^1$ cubic Hermite $SO(3)$ interpolation.

### 7.5 Harvested `LEON-NPU-22M` (`V5.21`) Artefacts & Production WebGL Deployment
- **Committed Edge NPU Bundle & Ratchet Ledger (`app/swimming/tools/biogpt/artefacts/`, all files `< 6 MB`)**:
  - `autoresearch_v521_ledger.jsonl` (`53` controlled experiments `exp00`..`exp52`) + `leon_npu_v521_selection.json` + `val_37gates_leon_v521_w8a16_report.json` + `honest_sealed_eval_leon_v521_report.json` (`.LOCK_RAN_ONCE`).
  - `razr60_ultra_edge_leon_v521/`: `razr60_ultra_certification.json`, `litert_qnn_htp_compile_spec.json`, `leon_s38_npu_minjerk_refiner.onnx` (`2.81 KB`), `razr60_npu_vision_stem_int8.onnx` (`1.18 MB`), `android_razr60_ultra/BioGPTSwimmingTwinEngine.kt`, `webgpu/biogpt_webgpu_engine.ts`, and `sha256sums_run_full.txt` (recording SHA-256 receipts for the git-excluded `26.12 MB` Vision & `15.82 MB` Oura `W8A16` `QDQ` ONNX graphs).
- **Committed Production `SWM5` Stream & `60–120 Hz` $C^1$ $SO(3)$ WebGL Toggle (`public/swimming/v5/` & `app/swimming/`)**:
  - `public/swimming/v5/session_v5_leon_npu_v521.bin` (`5.243 MB`, `5,498,064` bytes, `8,441` frames across 43 loops + Oura Ring 5 `5.5–18 m` continuations, `0` airborne shoulder/pelvis frames, SHA-256 `20a49e8edecf5fc78d1c4f548f82d5388b2c9431a635764269e9b251c7648127`) + `public/swimming/v5/leon_npu_v521_scorecard.json` (preserving `session_v5_leon_m.bin`, `session_v5_biogpt.bin`, and `session_v5.bin` intact for zero-404 rolling deploys).
  - `app/swimming/sessionV5.ts` & `app/swimming/SwimmingSession.tsx`: `60–120 Hz` 4-point $C^1$ Lie-algebra cubic Hermite $SO(3)$ + monotone cubic Hermite pelvis sampling with instant 0-ms **`V5.17` $\leftrightarrow$ `LEON-NPU`** viewport toggling.
