// Run from the repository root with Bun. Only uses public replay exports.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { decodeSwm5, sampleSwm5AtMediaTime } from '../sessionV5'
import { hybridReplay } from '../hybrid'
import { clipSummary } from '../replayAnalysis'

const load = name => decodeSwm5(readFileSync('public/swimming/v5/' + name + '.bin'))
const m = load('session_v5_leon_m')
const p = load('session_v5')
const before = [m, p].map(s => s.musclesLr.slice())
const h = hybridReplay(m, p)
assert.equal(h.header.nFrames, 8441)
assert.equal(new Set(h.segmentIds).size, 43)
let changed = 0
for (let i = 0; i < h.musclesLr.length; i++) {
  const x = h.musclesLr[i], y = m.musclesLr[i], z = p.musclesLr[i]
  assert(x >= Math.min(y,z) && x <= Math.max(y,z))
  assert(h.muscleUnc[i] >= 0 && h.muscleUnc[i] <= 1)
  if (x !== y && x !== z) changed++
}
assert(changed > h.musclesLr.length / 2)
for (const [j, s] of [m, p].entries()) assert.deepEqual(s.musclesLr, before[j])
for (const t of h.timestampsMedia) {
  for (const delta of [0, 1/30]) {
    const a = sampleSwm5AtMediaTime(h,t+delta)
    const b = sampleSwm5AtMediaTime(p,t+delta)
    for (const key of ['points3d','quatsXyzw','proj2dNorm','powerW','phaseId','present']) {
      assert.deepEqual(a[key],b[key])
    }
  }
}
const cut = h.segmentIds.findIndex(i => i !== h.segmentIds[0])
const altered = {...m, points3d:m.points3d.slice()}
altered.points3d.fill(0,0,cut*63)
assert.deepEqual(hybridReplay(altered,p).musclesLr.slice(cut*20),h.musclesLr.slice(cut*20))
for (const key of ['timestampsMedia','segmentIds']) {
  const x = {...m,[key]:m[key].slice()}
  x[key][cut]++
  assert.throws(()=>hybridReplay(x,p),/identical frame times/)
}
assert.throws(()=>hybridReplay({...m,muscleNames:[...m.muscleNames].reverse()},p),/bilateral channels/)
console.log('Hybrid',clipSummary(h,'biceps'),{changed})
