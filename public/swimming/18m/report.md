# LEON · estimated 18 m pool · DEV 33–34

The swimmer estimates about 18 m between walls. The published model remains unchanged. A 36 m round trip materially changes absolute position and estimated power. No model tested here meets all quality requirements.

[Interactive comparison](https://share.thomas.md/swimming/18m/compare) · [Full session](https://share.thomas.md/swimming)

## What changed

16 timed training loops (2,420 frames) and three separate calibration loops (471 frames) were solved with the V5.16 physics code at 36 m per round trip. Three previous 36 m solves were reused after checksum verification. Untimed loop 1 remains separate. No official tests or additional validation loops were evaluated. No source footage, archived labels or production artifacts changed.

The isolated input builder uses 36 divided by recorded split duration, updates the main and chapter Oura speed features, and reverses the calculation using the same distance. Every split round-tripped. The solver retains its historical 90% split and 10% visual speed blend. The visual component still has its 1.22–1.62 m/s clamp. This isolates the distance change and leaves possible speed bias. The website already describes 18 m. Its existing exports and continuation logic were not regenerated.

| Equal-loop averages | Training | Calibration |
|---|---:|---:|
| Joint shift vs archived V5.16 | 82.77 cm | 81.71 cm |
| Shift after pelvis alignment | 1.04 cm | 2.60 cm |
| Archived mechanical power | 71.38 W | 65.46 W |
| New mechanical power | 34.05 W | 31.66 W |
| Muscle activation change | 1.45 pp | 1.43 pp |

These are in-camera mechanical estimates. They do not measure metabolic expenditure. Historical and fresh runs have small numerical differences even at the same distance. On the three calibration loops, changing only the observable prior to 17 or 19 m moved joints by 11.77 or 11.89 cm respectively. Mean prior power at 17, 18 and 19 m was 29.54, 32.81 and 36.46 W. These perturbations illustrate sensitivity only.

## Training and decision

Fit three 512-center regressors per variant with independent center draws. Report the mean prediction. The camera models used recorded keypoints, visibility and crop information. The residual learner used a cheaper offline physics prior including the split and archived RGB phase cues. Prior and reference share modeling assumptions. Neither is independent ground truth. The pre-existing V5.21 export uses different geometry and previously saw these loops.

| Calibration vs 18 m simulation | World cm | Relative cm | Elbow ° | Muscle error pp | Power error W |
|---|---:|---:|---:|---:|---:|
| V5.21 historical |85.45|13.59|17.56|9.12|33.71|
| Camera only |42.17|23.77|13.30|15.29|5.15|
| Camera and split |42.29|23.57|13.31|15.27|4.34|
| 18 m prior |25.66|18.09|8.24|11.52|2.90|
| Prior with learned correction |22.92|15.64|9.38|12.13|2.12|

The correction improved position and power error on all three calibration loops. Elbow error and left/right activation difference worsened on all three. Peak recall fell from 55.3% to 39.9%. Torso-aligned reprojection is insufficient to identify distance. Camera-only predictions fit the input image landmarks better than the teacher on average despite weaker 3D agreement.

Across four held-out training folds the correction reduced world error from 30.47 to 17.43 cm, but peak wall penetration reached 6.57 cm and mean p95 jerk was 590 vs 276 for the teacher. In a separate training-fold diagnostic, one-frame Gaussian smoothing in rotation-matrix space and a soft wall constraint reduced jerk to 144 and eliminated penetration, with world error 17.28 cm. Muscle predictions were unchanged. This offline post-processing does not establish a raw model improvement. No additional calibration tuning.

**Decision** Retain 36 m for distance-matched research and reject promotion. The next direct training step requires access to trainable LEON weights. Further physical validation needs measured camera and wall geometry, synchronized independent joint measurements and appropriate muscle recordings. Neither reviewer has certified this iteration.

## Verification

Checkpoint reloads reproduced the calibration predictions. All 2,891 frames and metrics were checked. The comparison covers three laps with five alternatives each.

## Motion lab · follow-up 35

[Open the interactive motion lab](https://share.thomas.md/swimming/18m/compare)

The same video-rate clock drives the 18 m comparison streams. Each replay uses the full session's rigid-body interpolation and WebGL anatomy. A display-only contact guard on the constrained, adaptive and guided variants moves the entire skeleton away from the wall if necessary between samples. Pelvis alignment is a separate diagnostic transform.

| Three calibration laps | Wrist gap relative to shoulders | Elbow error | Mean p95 joint jerk |
|---|---:|---:|---:|
| Original correction | 26.29 cm | 9.38° | 588 m/s³ |
| Constrained | 26.22 cm | 9.21° | 133 m/s³ |
| Arm learner without timing adaptation | 24.52 cm | 10.08° | 155 m/s³ |
| Learned arm timing with edited supervision | 25.61 cm | 10.41° | 145 m/s³ |

These scores use source samples before display transforms. The 16 timed training laps were split into four folds. A shared bilateral arm correction used three kernel fits per variant. Shoulder-relative 2D detections and an offline physical prior estimated separate timing offsets for each arm. The adaptive model increased out-of-fold wrist error from 16.72 to 17.10 cm. Eight agent-authored wrist pitch edits on four training laps had negligible effect on hand-tip error. None came from the calibration editor. Muscle and power predictions were inherited. The constrained baseline is the smoother comparison option. The separate Physics-guided replay uses the reference to align the arms and cannot establish predictive accuracy.

Stroke loop is an illustration. Each lap uses an approach window chosen from Physics, a nine-frame blend, periodic smoothing and a common seam across variants. Time runs forward and the swimmer stays in place. The full clip stops before the cut. For all 30 exported streams the largest frame-sampled seam differences in velocity, acceleration, jerk and activation stayed below their respective within-cycle 95th percentiles. Browser edits change kinematics only and are disabled during the illustrated cycle. The full-session LEON weights are unchanged.

## Bilateral follow-up · 36

[Inspect adaptive shoulders](https://share.thomas.md/swimming/18m/compare?model=shoulder&align=1) · [Physics-guided stroke loop](https://share.thomas.md/swimming/18m/compare?model=guided&cycle=1)

Independent Carbon and Astra reviews rejected parity for experiment 35. The follow-up standardized right and left shoulder rotations in torso coordinates, evaluated shifted arms against the current camera and torso, interpolated timing evidence through missing detections, and used symmetric time context. The new full arm learner reduced calibration wrist error to 25.01 cm but increased elbow error to 9.61°. It remains offline.

The separate Adaptive shoulders trial retains the constrained elbow configuration, uses the revised learned shoulder rotations and hand pitch, and reapplies wall contact. Mean shoulder-relative wrist gap fell from 26.22 to 24.87 cm across the three calibration laps. The left side went from 26.78 to 25.96 cm and the right from 25.66 to 23.78 cm. Elbow error stayed at 9.21°. Mean p95 jerk increased from 133 to 147 m/s³. The corresponding wrist gap on the 16 training laps with held-out predictions went from 16.67 to 16.61 cm. This exploratory variant was designed after observing calibration results. It has no fresh independent evaluation. The viewer features lap 40 with pelvis alignment because this trial had its lowest shoulder-relative wrist error there (20.32 cm). This is a selected example. The editor exports local edits for inspection and cannot feed calibration changes into training.
