import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { decodeSwm5, FALLBACK_CHAPTERS_V5, TOTAL_SWIM_DISTANCE_M, sampleSwm5AtMediaTime } from '../sessionV5'
import { atPoolPace, lapPace } from '../poolPace'
import { hybridReplay } from '../hybrid'
import { clipSummary } from '../replayAnalysis'

const load = path => decodeSwm5(readFileSync('public/swimming/'+path+'.bin'))
const { loops } = JSON.parse(readFileSync('public/swimming/v5/chapters_v5.json'))
assert.equal(TOTAL_SWIM_DISTANCE_M, 1548)
assert.deepEqual(loops.map(c=>c.splitS), FALLBACK_CHAPTERS_V5.loops.map(c=>c.splitS))
assert.equal(lapPace(null).per100,99)
for (const c of loops) if (c.splitS) assert(Math.abs(lapPace(c.splitS).speed*c.splitS-36)<1e-8)
const physics=load('v5/session_v5'), leon=load('v5/session_v5_leon_m')
const hybrid=hybridReplay(leon,physics)
for (const raw of [physics, leon, load('v5/session_v5_leon_npu_v521'), hybrid]) {
  const before=raw.points3d.slice(), watts=raw.powerW.slice()
  const s=atPoolPace(raw)
  assert.deepEqual(raw.points3d,before)
  assert.deepEqual(raw.powerW,watts)
  for(const field of ['timestampsMedia','quatsXyzw','proj2dNorm','musclesLr','segmentIds']) assert.equal(s[field],raw[field])
  const laps=new Set()
  let maxStep=0
  for(let f=0;f<s.header.nFrames;f++) {
    const o=f*63, dx=s.points3d[o]-before[o]
    if(dx<-.1) laps.add(s.segmentIds[f])
    if((before[o+33]+before[o+36])/2<1.25) assert.equal(dx,0)
    for(let k=0;k<63;k++) assert(Math.abs(s.points3d[o+k]-before[o+k]-(k%3?0:dx))<2e-6)
    assert(s.powerW[f]>=0 && s.powerW[f]<=watts[f])
    if(s.segmentIds[f]===s.segmentIds[f-1]){
      const root=i=>(s.points3d[i+33]+s.points3d[i+36])/2
      maxStep=Math.max(maxStep,Math.abs(root(o)-root(o-63)))
    }
  }
  assert.equal(laps.size,43)
  console.log('work kJ',clipSummary(s,'biceps').work,'max pelvis step',maxStep)
  assert(maxStep<.35)
}
for (const lap of [36,39,40]) {
  const s=atPoolPace(load('18m/motion/'+lap+'-N'), lap)
  assert(s.points3d.every(Number.isFinite))
  assert(sampleSwm5AtMediaTime(s,0).present)
}
