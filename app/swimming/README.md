# LEON · Swimming replay

[Watch the session](https://share.thomas.md/swimming) · [Motion format](sessionV5.ts) · [Validation and limitations](tools/biogpt/BIOMECHANICS.md)

LEON reconstructs one swimmer’s session from pool video and Oura telemetry. The browser synchronizes a recorded montage with precomputed 3D motion. Switch from the default V5.17 physics replay to LEON-NPU to compare the same stroke.

| Replay | Parameters | Availability |
| --- | ---: | --- |
| [LEON-M V5.20](../../public/swimming/v5/leon_m_v520_scorecard.json) | 47,293,086 | Archived SWM5 replay |
| [LEON-NPU V5.21](../../public/swimming/v5/leon_npu_v521_scorecard.json) | 22,112,123 | Web comparison |

The public binaries contain motion samples, joint rotations and modeled muscle signals. Neural weights are separate. Browser playback speed does not establish phone inference speed.

## Reading the animation

- The camera covers part of the pool. Some motion is inferred outside its view.
- Muscle colors illustrate estimated recruitment. Fiber proportions come from group-level assumptions. A left/right difference is a model output, not a diagnosis.
- Mechanical work over the replay differs from metabolic calories over the entire workout.
- Both LEON replays can cross the turn wall. See the [wall check](tools/biogpt/BIOMECHANICS.md) before using turn measurements.

## Run locally

From the repository root, run `bun install --frozen-lockfile` and `bun run dev`, then open `/swimming`. The default video streams from remote storage. Set `NEXT_PUBLIC_SWIMMING_V5_VIDEO_URL` to use your own compatible montage.

With NumPy and SciPy installed, run `python3 app/swimming/tools/biogpt/test_replay_tools.py` to check the public V5.21 binary round trip and synthetic crop calibration. The [exporter](tools/biogpt/pack_session_biogpt.py) also needs private inputs and candidate predictions to generate a new replay.

[Session preparation](tools/README.md) · [Historical V5.18–19 training report](tools/biogpt/REPORT.md)

Keep raw footage, personal sensor files and unpublished checkpoints outside this repository.
