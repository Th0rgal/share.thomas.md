import type { Metadata } from 'next'
import '../swimming.css'

export const metadata: Metadata = {
  title: 'LEON · Reconstructing an 18 m swim',
  description: 'How pool length changes inferred position, mechanical power and muscle activation across 19 timed laps.',
  alternates: { canonical: '/swimming/18m' },
}

export default function PoolReport() {
  return (
    <article className="swimming swim-report">
      <a href="/swimming">← Full session</a>
      <h1>How far did I swim?</h1>
      <p>The pool was about 18 m long. The original simulation assumed 25 m.
        For a 35-second round trip, that assumption raises the estimated speed from 1.03 to 1.43 m/s.
        I reran the simulation with 36 m per lap to see what changed.</p>
      <nav className="swim-study" aria-label="Experiment">
        <a href="/swimming/18m/compare">Compare the 3D replays →</a>
        <a href="/swimming/18m/report.md">Full report (Markdown)</a>
      </nav>
      <h2>Position changed more than posture</h2>
      <p>Across 16 training laps, joints shifted by 83 cm on average. Align the two
        skeletons at the pelvis and the gap drops to 1 cm. Try <strong>Align pelvis</strong> in the
        comparison to separate movement along the lane from limb motion.</p>
      <table>
        <caption>Change from the archived simulation, averaged by lap</caption>
        <thead><tr><th>Metric</th><th>16 training</th><th>3 calibration</th></tr></thead>
        <tbody>
          <tr><th scope="row">Joint displacement</th><td>82.77 cm</td><td>81.71 cm</td></tr>
          <tr><th scope="row">Pelvis aligned</th><td>1.04 cm</td><td>2.60 cm</td></tr>
          <tr><th scope="row">Power at 25 m</th><td>71.38 W</td><td>65.46 W</td></tr>
          <tr><th scope="row">Power at 18 m</th><td>34.05 W</td><td>31.66 W</td></tr>
        </tbody>
      </table>
      <p>These are estimates of mechanical power during filmed motion. They cannot tell
        us how many calories I burned. The distance is approximate. Changing the assumed
        length by one metre shifted the initial reconstruction by about 12 cm on the three calibration laps.</p>
      <h2>Did the learned correction help?</h2>
      <p>On laps 36, 39 and 40, it reduced the average gap to the new physics simulation
        from 25.66 to 22.92 cm. Elbow error rose from 8.24° to 9.38° and muscle activation
        error rose from 11.52 to 12.13 percentage points.</p>
      <p>The replay shows 21 joints and 20 estimated muscle channels. Both systems
        share physics assumptions. We have no independent measurements of muscle activation.
        The 43-lap replay adjusts lane travel and power to the 18 m pace. This study separately reran the physics solver on 19 laps.</p>
      <h2>Arm timing and the new replay</h2>
      <p>The constrained baseline smooths the 18 m correction and keeps the joints inside the wall.
        On the three calibration clips, smoothing reduced motion jerk by 77%.
        Wrist error relative to each shoulder barely changed, from 26.29 to 26.22 cm.</p>
      <p>The learned timing experiment brought that wrist error to 25.61 cm,
        but elbow error increased to 10.41°. The separate Physics-guided option
        retimes the arms using the reference itself. Use it to inspect a stroke,
        never to score the independent model.</p>
      <p>A follow-up <a href="/swimming/18m/compare?model=shoulder&amp;align=1">adaptive shoulders trial</a> preserved
        elbow flexion and reduced wrist error to 24.87 cm. This was an exploratory
        change on the same laps. The comparison opens on lap 40, the strongest of the three for shoulder-relative wrist error with this model. The smoother baseline remains selectable.</p>
      <p>Use Stroke loop to repeat a blended approach stroke in place.
        For the recorded timing, leave it off. Expand Edit arm poses to adjust
        the shoulders, elbows and wrists. The browser saves these edits locally.</p>
      <a href="/swimming/18m/compare">Inspect the three calibration laps →</a>
    </article>
  )
}
