# LEON replay validation

**The skeleton preserves limb lengths but crosses the turn wall.** This check measures geometric consistency in the exported coordinates. It does not validate the swimmer’s actual motion.

## Both public replays

Run the following commands in this directory. Exit status 1 indicates an invariant violation. Neither command modifies the replay.

```sh
python3 -ISB check_leon_replay.py v520
python3 -ISB check_leon_replay.py v521
```

| Model | Frames with any joint past the wall by >1 mm | Unflagged turns with a foot past the wall by >50 mm | Deepest toe crossing |
| --- | ---: | ---: | ---: |
| LEON-M V5.20 | 356 / 8,441 | 41 / 43 | 292.5 mm |
| LEON-NPU V5.21 | 461 / 8,441 | 42 / 43 | 322.7 mm |

The V5.21 replay (SHA-256 prefix `20a49e8edecf5fc7`) has 358 unflagged flip-turn frames with a foot beyond 50 mm. The largest limb length error is 0.000936 mm. The deepest crossing occurs in loop 33 at 431.067 s.

## LEON-M V5.20 detail

Run `python3 -ISB check_leon_replay.py` here against the public `public/swimming/v5/session_v5_leon_m.bin` (SHA-256 prefix `05debc8d149f2b20`). Exit 1 reports an invariant violation on this replay.

The check reads stored SWM5 samples using the layout in `sessionV5.ts`. It allows 1 mm for numerical error against the rigid lengths in `spec_v5_contract.py` and the wall at x = 0 in `SwimmerWebGL.tsx` (positive x into the pool). Across 8,441 frames, the largest length error among 12 limb segments was 0.000927 mm. At least one joint passed more than 1 mm behind the wall in 356 frames.

| Flip-turn samples | All 946 frames | 836 with occlusion bit clear |
| --- | ---: | ---: |
| Ankle or toe beyond wall by >1 mm | 342 | 287 |
| Ankle or toe beyond wall by >50 mm | 273 | 230 |
| Ankle alone suffices at >50 mm | 22 | 16 |

The 50 mm foot check still fails in 41 of 43 loops with flagged frames excluded. In loop 33 at 431.400 s (unflagged), the right toe reached x = −292.5 mm and the right ankle −118.3 mm. A constant shift of +292.5 mm preserves all lengths and clears the deepest foot crossing, yet leaves the nearest sampled ankle or toe in loop 22 **229.3 mm short** during the turn. One offset cannot put both sampled plants within 50 mm of the wall.

## What this rules out

A submerged joint behind the wall falsifies nonpenetration in replay coordinates. A length error above 1 mm would falsify the rigid model. Neither check identifies the cause. The 50 mm margin probes sensitivity and carries no clinical meaning.

These samples include modeled continuations. A clear flag does not establish visibility. Sampling can miss contact between frames. To test motion fidelity, compare synchronized, independently calibrated 3D landmarks and contact times against stated spatial and timing uncertainties. Disagreement beyond those bounds would refute fidelity for that event. This check gives no guarantee about actual technique, forces, muscle activation or injury risk.

## Optional display constraint

The WebGL renderer computes a nonnegative offset after interpolating each pose. A smooth maximum with a 6 mm transition bounds the largest penetration across the 21 joint centers. The renderer moves the entire rig along the wall normal. This preserves relative joint positions and tangential motion. The files, projected video coordinates, muscle channels and work estimates remain unchanged. The displayed pose and raw overlay can therefore disagree.

Run `bun app/swimming/tools/test-display.mjs` at the repository root. Four samples per within-clip interval plus each clip endpoint give 33,635 samples per replay. All displayed centers stayed on the pool side within 1 µm. Physics required no shift.

| Replay | Shift >1 mm | Peak shift | Largest adjacent change in shift | Largest tangential step near wall |
| --- | ---: | ---: | ---: | ---: |
| LEON-M | 1,423 | 292.5 mm | 43.1 mm | 44.6 mm |
| LEON-NPU | 1,862 | 324.6 mm | 47.7 mm | 37.1 mm |

Tangential steps use ankles and toes within 5 mm of the wall at both adjacent samples of a clip. Large steps can still occur. These figures do not establish planted contact, collision-free skin, correct reprojection or accurate acceleration. Use the raw replay for model evaluation.
