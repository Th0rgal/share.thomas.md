// Run from the repository root with Bun. Only the three public 18 m clips.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { decodeSwm5, sampleSwm5AtMediaTime } from '../sessionV5'
import { constrainWall, applyEdits, parseEdits } from '../18m/editor'

const distance = (p, j, k) => Math.hypot(...[0,1,2].map(a=>p[j*3+a]-p[k*3+a]))
const lengths = p => [[5,7],[7,9],[9,17],[6,8],[8,10],[10,18]].map(([j,k])=>distance(p,j,k))
let count=0, worst=0
for(const loop of [36,39,40]){
  const load = name => decodeSwm5(readFileSync('public/swimming/18m/motion/'+loop+'-'+name+'.bin'))
  const ref = load('ref')
  for(const model of ['ref','smooth','guided','shoulder','adaptive','residual','prior','pace','blind','N']){
    const stream=load(model)
    const {sourceFrames,cycleFrames,nFrames}=stream.header
    assert.deepEqual(stream.timestampsMedia,ref.timestampsMedia)
    assert.equal(sourceFrames+cycleFrames+3,nFrames)
    for(const k of ['cycleStart','cycleRoll','sourceFrames','cycleFrames'])assert.equal(stream.header[k],ref.header[k])
    const sample = f=>sampleSwm5AtMediaTime(stream,f/15)
    assert.deepEqual(sample(sourceFrames+1).points3d,sample(nFrames-2).points3d)
    assert.deepEqual(sample(sourceFrames+1).muscles20,sample(nFrames-2).muscles20)
    // Both sides of the wrap have the same neighbors for cubic interpolation.
    for(let j=0;j<3;j++)assert.deepEqual(sample(sourceFrames+j).points3d,sample(nFrames-3+j).points3d)
    assert.equal(sample(sourceFrames-.75).segmentId,loop)
    assert.equal(sample(sourceFrames-.25).segmentId,100+loop)
    const base=lengths(sample(0).points3d)
    for(let i=0;i<=(nFrames-1)*4;i++){
      const frame=i/4
      if(frame>sourceFrames-1 && frame<sourceFrames+1 || frame>nFrames-2)continue
      const pose=sample(frame)
      assert(pose.present && pose.segmentId===loop+(frame<sourceFrames?0:100))
      assert(pose.points3d.every(Number.isFinite))
      constrainWall(pose,model)
      if(["smooth","adaptive","shoulder","guided"].includes(model)) for(let j=0;j<21;j++)worst=Math.max(worst,-pose.points3d[j*3])
      const edit={loop,model,side:'R',frame:Math.round(frame),shoulder:15,elbow:8,wrist:-8}
      const original=pose.points3d.slice()
      applyEdits(pose,parseEdits([edit]),loop,model,frame)
      if(model==='ref'||model==='guided')assert.deepEqual(original,pose.points3d)
      else assert.notDeepEqual(original,pose.points3d)
      lengths(pose.points3d).forEach((value,k)=>assert(Math.abs(value-base[k])<1e-5))
      count++
    }
  }
}
console.log(count,'sample checks. Constrained wall penetration (mm)',worst*1000)
assert(worst<.001)
