# BioGPT V5.18 — GPU Training, Sizing & Sealed-Loop Evaluation Report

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
