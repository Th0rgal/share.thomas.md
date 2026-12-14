# LEON Hybrid · Swimming in motion

[![An anatomical reconstruction over the swimmer’s body in the pool](../../../public/swimming/pitch/poster.jpg)](https://share.thomas.md/swimming/pitch)

[Watch the film](https://share.thomas.md/swimming/pitch) · [MP4 with subtitles](https://share.thomas.md/swimming/pitch/leon-m.mp4) · [MP4 without text](https://share.thomas.md/swimming/pitch/leon-m-clean.mp4) · [Try the replay](https://share.thomas.md/swimming?model=hybrid)

## Animation pitch

Start with the pool camera. Keep the swimmer in frame as a translucent anatomical model appears over the moving body. Cut to the same turn in a modeled 18 m pool. Finish with one question an engineer might actually take back to the pool. Why does the model estimate more activation in my right biceps?

| Time | Picture |
|---|---|
| 0–1.2 s | Wide square crop of the pool camera. |
| 1.2–3.2 s | Anatomical overlay with hand-placed tracking points and estimated foot positions through spray. |
| 3.2–5.4 s | Full-body Physics turn in the tiled pool, colored by Hybrid muscle estimates. |
| 5.4–7.8 s | The camera follows the left gastrocnemius through the turn, then moves inside the muscle. |
| 7.8–11.4 s | The view opens from a single red bundle to show Type I, IIa and IIx recruitment in slow motion. |
| 11.4–14 s | Return to the pool with estimated biceps activation across 43 clips. Left 20.8%, right 23.6%. |

## Subtitles

- **0–3.2 s** I trained a 47M-parameter model on my swim data.
- **3.2–7.0 s** It uses my ring and camera data to replay my stroke in 3D.
- **7.8–11.4 s** It predicts activation by muscle group and fiber type.
- **11.4–14 s** And spots asymmetries in my stroke.

The fiber shot follows the replay’s estimated left calf recruitment during the turn, slowed down for clarity. Hybrid predicts muscle group activation. The replay estimates recruitment by fiber type using a population-based fiber mix and thresholds. Color, shape and shortening are illustrative.

The closing line compares estimated mean biceps activation across 43 clips. A difference between sides alone cannot establish a technique fault. The text-free edit omits captions, labels and numbers.

## Draft tweet

> Fellow engineers, our brains may be toast, but we can still vibe-code our way to the Olympics.
>
> I trained LEON-M (47.3M parameters) on my swim data. Hybrid pairs it with physics to replay my stroke in 3D and estimate muscle activity.
>
> My right biceps has some explaining to do.

Attach the square film (1080 × 1080, 30 fps, silent).

## Suggested reply

The opening overlay uses hand-assisted tracking. Physics drives the full-body turn. Hybrid blends LEON-M and Physics muscle estimates. The replay is precomputed and the fiber detail is illustrative.

https://share.thomas.md/swimming?model=hybrid

## Alt text

A muscle model overlays a freestyle swimmer, followed by a slow-motion 3D turn against the tiled pool wall. The camera moves into the left calf, revealing three contracting fiber types in red, copper and ivory. The swimmer returns to view. Across 43 clips, Hybrid estimates average biceps activation of 20.8% on the left and 23.6% on the right.
