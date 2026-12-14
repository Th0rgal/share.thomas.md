import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { cutOpacity, followCamera } from '../playback'
import { decodeSwm5, sampleSwm5AtMediaTime } from '../sessionV5'

const load = name => readFileSync('public/swimming/v5/' + name)
const { loops, totalMontageDurationS: total } = JSON.parse(load('chapters_v5.json'))
const stream = decodeSwm5(load('session_v5.bin'))
const opacity = (t, ch) => cutOpacity(t, ch.outputStartS, ch.outputEndS, total)
assert.equal(opacity(0, loops[0]), 1)
assert.equal(opacity(total, loops.at(-1)), 1)
for (let i = 1; i < loops.length; i++) {
  const a = loops[i-1], b = loops[i], t = b.outputStartS
  assert.equal(t, a.outputEndS)
  assert.equal(opacity(t, a), 0)
  assert.equal(opacity(t, b), 0)
  for (const sign of [-1, 1]) {
    const ch = sign < 0 ? a : b
    let previous = 0
    for (let k = 1; k <= 26; k++) {
      const time = t + sign*k/120
      const pose = sampleSwm5AtMediaTime(stream, time, loops)
      assert(pose.present)
      assert.equal(pose.segmentId, ch.loop)
      const alpha = opacity(time, ch)
      assert(alpha >= previous && alpha <= 1)
      previous = alpha
    }
    assert.equal(previous, 1)
  }
}
for (const velocity of [-2, 0, 2]) {
  const end = velocity * .25
  const single = followCamera(-.1, 0, end, .25)
  let regular = -.1
  for (let i=1;i<=15;i++) regular = followCamera(regular, (i-1)*velocity/60, i*velocity/60, 1/60)
  assert(Math.abs(regular-single)<1e-10)
}
console.log(loops.length-1, 'lap cuts and camera recovery passed')
