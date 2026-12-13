import type { Swm5Stream, MuscleGroupIdV5 } from './sessionV5'

// Smooth upper bound on the largest penetration, in metres. Apply to the
// display root after interpolation. This constrains joint centres, not skin.
export function wallOffset(points: Float32Array) {
  let shift = 0
  const k = 0.006
  for (let j = 0; j < points.length; j += 3) {
    const depth = -points[j]
    const overlap = Math.max(0, k - Math.abs(shift - depth))
    shift = Math.max(shift, depth) + overlap * overlap / (4 * k)
  }
  return shift
}

export function clipSummary(stream: Swm5Stream, id: MuscleGroupIdV5) {
  const [l, r] = stream.channelPairByGroup[id]
  const { nFrames, nMuscles } = stream.header
  let left = 0, right = 0, watts = 0
  for (let i = 0; i < nFrames; i++) {
    left += stream.musclesLr[i * nMuscles + l]
    right += stream.musclesLr[i * nMuscles + r]
    watts += stream.powerW[i]
  }
  // All three public SWM5 streams are sampled at 15 Hz.
  return { left: left * 100 / nFrames, right: right * 100 / nFrames, work: watts / 15000 }
}
