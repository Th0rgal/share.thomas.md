# LEON · Swimming replay

[Watch the 14-second launch film](https://share.thomas.md/swimming/pitch) · [Animation pitch and tweet draft](pitch/README.md) · [Featured 18 m comparison](https://share.thomas.md/swimming/18m/compare)

[Watch the session](https://share.thomas.md/swimming) · [Motion format](sessionV5.ts) · [Validation and limitations](tools/biogpt/BIOMECHANICS.md)

LEON reconstructs one swimmer’s session from pool video and Oura telemetry. The browser synchronizes a recorded montage with precomputed 3D motion. The default [Hybrid replay](https://share.thomas.md/swimming?model=hybrid) downloads Physics and LEON-M together. Switch to [LEON-M](https://share.thomas.md/swimming?model=v520), [LEON-NPU](https://share.thomas.md/swimming?model=v521) or [physics](https://share.thomas.md/swimming?model=v517) at the same timestamp. Direct links to individual models load a single stream.

| Replay | Parameters | Availability |
| --- | ---: | --- |
| [LEON-M V5.20](../../public/swimming/v5/leon_m_v520_scorecard.json) | 47,293,086 | Web comparison |
| [LEON-NPU V5.21](../../public/swimming/v5/leon_npu_v521_scorecard.json) | 22,112,123 | Web comparison |

The public binaries contain motion samples, joint rotations and modeled muscle signals. Neural weights are separate. Browser playback speed does not establish phone inference speed.

## How Hybrid works

[Hybrid](hybrid.ts) uses the Physics trajectory for the whole body, including turns, camera projection and mechanical power. For each of 20 muscle channels it blends the two activation estimates. A matching, visible phase gives LEON-M up to 75% weight. Occlusion or a phase mismatch lowers that starting weight to 25%. A 25 cm RMS discrepancy in relative joint positions halves the weight. A centered five-frame filter smooths weights within each clip before blending.

This is a display heuristic with no additional learned parameters. It preserves Physics motion exactly. It has no independent muscle validation and requires both precomputed streams. The same pace adjustment applies to Hybrid and Physics.

## Pool length

The replay uses 18 m per length, 36 m per round trip and about 1,548 m for 43 laps. [Playback code](poolPace.ts) derives speed from each split and uses the median split for lap 1. It translates all joints together along the lane, preserving wall contact geometry, pose, activation, timestamps and the recorded camera overlay. The original source streams stay intact.

The archived solver blended the old split speed with visual speed. The adjustment estimates this blend with a nominal visual speed of 1.42 m/s and accounts separately for the speed clamp used outside the camera window. Estimated power above the filmed solver floor scales with the cube of the speed ratio, or its square during the turn. This approximates drag and wall effort. The original model’s individual power components are unavailable in the replay. The [19-lap physics study](https://share.thomas.md/swimming/18m) is a separate solver run. Its historical comparisons remain available.

## Reading the animation

- The camera covers part of the pool. Some motion is inferred outside its view.
- Muscle colors illustrate estimated recruitment. Fiber proportions come from group-level assumptions. Treat left/right differences as estimates. Select a muscle to focus the camera. The bars show estimated recruitment as a share of the whole pool of fibers.
- The clip summary averages each activation channel over 8,441 frames. It sums power samples and divides by 15,000 to convert watts at 15 Hz to kJ. This includes modeled continuations. The full workout estimates below use a different time window.
- Open **Details** and turn off **Wall constraint** to see the pace-adjusted joints without wall assistance. The display adjustment preserves pose and leaves the video overlay unchanged. Both raw LEON replays can cross the turn wall. See the [wall check](tools/biogpt/BIOMECHANICS.md) before using turn measurements.

## Run locally

From the repository root, run `bun install --frozen-lockfile` and `bun run dev`, then open `/swimming`. The default video streams from remote storage. Set `NEXT_PUBLIC_SWIMMING_V5_VIDEO_URL` to use your own compatible montage.

Run `bun app/swimming/tools/test-pool-pace.mjs` to verify distance, pose preservation and power across all four modes. Run `bun app/swimming/tools/test-playback.mjs` to check all 42 lap transitions and dropped-frame camera motion. Run `bun app/swimming/tools/test-hybrid.mjs` to check motion parity, blending and clip boundaries. Run `bun app/swimming/tools/test-display.mjs` to check interpolated joint placement and the LEON-M clip summary.

With NumPy and SciPy installed, run `python3 app/swimming/tools/biogpt/test_replay_tools.py` to check the public V5.21 binary round trip and synthetic crop calibration. The [exporter](tools/biogpt/pack_session_biogpt.py) also needs private inputs and candidate predictions to generate a new replay.

[Session preparation](tools/README.md) · [Historical V5.18–19 training report](tools/biogpt/REPORT.md)

Keep raw footage, personal sensor files and unpublished checkpoints outside this repository.
