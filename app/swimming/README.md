<h1 align="center">LEON</h1>

<p align="center"><strong>A 3D replay of my swim, down to which muscles I’m using, from one camera and an Oura Ring.</strong></p>

<p align="center">
  <a href="https://share.thomas.md/swimming?model=hybrid">Interactive replay</a> ·
  <a href="https://share.thomas.md/swimming/pitch/editorial/d.mp4?v=agi40">20-second film</a> ·
  <a href="references/README.md">43 blurred clips</a> ·
  <a href="#2-the-models">Models</a> ·
  <a href="https://github.com/Th0rgal/leon">Dedicated repo</a>
</p>

My camera could see about 5.5 m of an 18 m pool. I could watch myself turn, but as soon as I pushed off the wall I swam out of frame. My ring kept recording.

I trained **LEON-M**, a custom **47.3M-parameter transformer**, to estimate my pose and muscle activity from the video and ring data. Physics post-processing turns those estimates into a replay I can pause, rotate and compare with the footage.

**I was the only swimmer in the training data.** The model is overfit to my body, my stroke and this camera angle. I haven’t tested it on another swimmer.

## 1. What happens when I swim out of frame?

```mermaid
flowchart LR
  A["Camera · 43 clips"] --> C["LEON-M · pose and muscle activity"]
  B["Oura · heart rate and cadence"] --> C
  A --> D["Physics · body motion and turns"]
  C --> E["Hybrid · 3D replay"]
  D --> E
```

1. **In frame.** The [vision model](tools/biogpt/train_leon_m_gpu_v520.py) looks at my whole body and smaller regions around it. Earlier frames help it follow a wrist through a splash.
2. **Out of frame.** The ring gives clues about rhythm and effort. The model uses that signal and the motion it has already seen to estimate what comes next. A heart rate of 155 bpm can’t tell you where my wrist was.
3. **In the replay.** [Hybrid](hybrid.ts) takes the body trajectory and wall turns from Physics. It blends the two estimates of muscle activity for ten muscle groups on each side. The closer the poses agree, the more LEON-M contributes.

Try pausing at a push-off. Switch between [LEON-M](https://share.thomas.md/swimming?model=v520), [Physics](https://share.thomas.md/swimming?model=v517) and [Hybrid](https://share.thomas.md/swimming?model=hybrid) in the player. Watch the feet at the wall, then compare the left and right calves.

## 2. The models

| Model card | Parameters | Replay | Training record |
| --- | ---: | --- | --- |
| [LEON-M V5.20](https://huggingface.co/th0rgal/leon-m-v5.20) | 47,293,086 | [Play](https://share.thomas.md/swimming?model=v520) · [SWM5](../../public/swimming/v5/session_v5_leon_m.bin) | [Scorecard](../../public/swimming/v5/leon_m_v520_scorecard.json) |
| [LEON-NPU V5.21](https://huggingface.co/th0rgal/leon-npu-v5.21) | 22,112,123 | [Play](https://share.thomas.md/swimming?model=v521) · [SWM5](../../public/swimming/v5/session_v5_leon_npu_v521.bin) | [Scorecard](../../public/swimming/v5/leon_npu_v521_scorecard.json) |

**Weights.** The [V5.20 checkpoint checksum](tools/biogpt/artefacts/ckpt_best_leon_m_v520.pt.sha256) and [V5.21 export manifest](tools/biogpt/artefacts/razr60_ultra_edge_leon_v521/sha256sums_run_full.txt) identify the trained files. The weights are not yet available for download. The SWM5 files contain precomputed predictions. The browser plays those predictions without running the transformer. Phone inference speed is unverified.

## 3. What I can check

The ring recorded 133 heart-rate samples over 26:27. The [blurred video](https://kear9ofynjndqeod.public.blob.vercel-storage.com/swimming/2026-11-29/session_v5_43loops.mp4) covers 9:23. The [clip index](references/README.md) connects the two clocks. The [session data](sessionData.ts) and [chapter map](../../public/swimming/v5/chapters_v5.json) are the inputs to the web player.

A difference between my left and right biceps gives me a moment to inspect on video. Muscle colors are estimates, and the fiber animation assumes a typical fiber mix. I didn’t measure muscle activity directly. [The wall check](tools/biogpt/BIOMECHANICS.md) shows where the raw pose can go wrong.

<details>
<summary>Implementation, calibration and local setup</summary>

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

</details>
