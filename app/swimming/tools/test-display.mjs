// Run with Bun from the repository root. Read only the published replays.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { decodeSwm5, sampleSwm5AtMediaTime } from '../sessionV5'
import { wallOffset, clipSummary } from '../replayAnalysis'

for (const name of ['session_v5', 'session_v5_leon_m', 'session_v5_leon_npu_v521']) {
  const stream = decodeSwm5(readFileSync('public/swimming/v5/' + name + '.bin'))
  const summary = clipSummary(stream, 'biceps')
  if (name.endsWith('_m')) {
    assert.deepEqual([summary.left, summary.right, summary.work].map(x => x.toFixed(1)), ['19.0', '23.5', '36.8'])
  }
  const times = stream.timestampsMedia
  let peak = 0, jump = 0, count = 0, corrected = 0, previous
  let slip = 0, prevShift = 0
  for (let i = 0; i < times.length; i++) {
    const continuous = stream.segmentIds[i] === stream.segmentIds[i + 1]
    for (let k = 0; k < (continuous ? 4 : 1); k++) {
      const t = times[i] + (k ? k * (times[i + 1] - times[i]) / 4 : 0)
      const sample = sampleSwm5AtMediaTime(stream, t)
      if (!sample.present) { previous = undefined; continue }
      const p = sample.points3d
      const raw = p.slice()
      const delta = wallOffset(p)
      assert.deepEqual(raw, p)
      const displayed = p.map((v, j) => j % 3 ? v : v + delta)
      for (let j = 0; j < p.length; j += 3) {
        assert(displayed[j] >= -1e-6)
        assert(Math.abs(displayed[j] - displayed[0] - (p[j] - p[0])) < 2e-6)
      }
      if (previous?.segmentId === sample.segmentId) {
        jump = Math.max(jump, Math.abs(delta - prevShift))
        for (const j of [45, 48, 57, 60]) {
          const q = previous.points3d
          if (displayed[j] < .005 && q[j] + prevShift < .005)
            slip = Math.max(slip, Math.hypot(p[j+1]-q[j+1], p[j+2]-q[j+2]))
        }
      }
      previous = sample
      prevShift = delta
      count++
      if (delta > .001) corrected++
      peak = Math.max(peak, delta)
    }
  }
  assert(count >= 8000)
  console.log(name, {count, corrected, peak, jump, slip})
}
