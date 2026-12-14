import { MUSCLE_ORDER_20, type Swm5Stream } from './sessionV5'

// Offline display fusion, not an inverse-dynamics solve. Physics supplies the
// complete rigid trajectory, contacts, phase, projection and mechanical power.
// Use LEON-M muscle detail where the corresponding limb agrees with that pose.
export function hybridReplay(leon: Swm5Stream, physics: Swm5Stream): Swm5Stream {
  const count = physics.header.nFrames
  const channels = MUSCLE_ORDER_20.length
  for (const stream of [leon, physics]) {
    if (stream.header.nFrames !== count || stream.header.nMuscles !== channels ||
        MUSCLE_ORDER_20.some((name, i) => stream.muscleNames[i] !== name)) {
      throw new Error('Hybrid requires matching SWM5 streams and bilateral channels')
    }
  }
  const weights = new Float32Array(count * channels)
  const musclesLr = new Float32Array(weights.length)
  const muscleUnc = new Float32Array(weights.length)
  for (let f = 0; f < count; f++) {
    if (leon.segmentIds[f] !== physics.segmentIds[f] ||
        leon.timestampsMedia[f] !== physics.timestampsMedia[f]) {
      throw new Error('Hybrid requires identical frame times and lap boundaries')
    }
    const phaseMatch = (leon.phaseIds[f] & 3) === (physics.phaseIds[f] & 3)
    const occluded = ((leon.phaseIds[f] | physics.phaseIds[f]) & 4) !== 0
    const cap = phaseMatch && !occluded ? 0.75 : 0.25
    // Compare relative joint vectors so an overall lane offset is not counted
    // as a shoulder or knee error. Half the neural influence at 25 cm mismatch.
    const delta = (j: number, anchor: number) => {
      const a = leon.points3d, b = physics.points3d
      let squared = 0
      for (let axis = 0; axis < 3; axis++) {
        const i = f * 63 + 3 * j + axis, k = f * 63 + 3 * anchor + axis
        squared += ((a[i] - a[k]) - (b[i] - b[k])) ** 2
      }
      return squared
    }
    for (let s = 0; s < 2; s++) {
      const arm = (delta(7+s, 5+s) + delta(9+s, 5+s)) / 2
      const trunk = delta(5+s, 11+s)
      const leg = (delta(13+s, 11+s) + delta(15+s, 11+s)) / 2
      for (let c = s; c < channels; c += 2) {
        const mismatch = c < 10 ? arm : c < 12 ? trunk : leg
        weights[f * channels + c] = cap / (1 + mismatch / (0.25 ** 2))
      }
    }
  }
  // Symmetric five-tap filter on the blend weights, never on joint positions
  // or activation peaks. No history or lookahead across a chapter cut.
  const taps = [1, 4, 6, 4, 1]
  for (let i = 0; i < weights.length; i++) {
    const f = Math.floor(i / channels)
    let sum = 0, total = 0
    for (let k = -2; k <= 2; k++) {
      if (physics.segmentIds[f+k] !== physics.segmentIds[f]) continue
      sum += weights[i+k*channels] * taps[k+2]
      total += taps[k+2]
    }
    const w = sum / total
    const diff = leon.musclesLr[i] - physics.musclesLr[i]
    musclesLr[i] = physics.musclesLr[i] + w * diff
    muscleUnc[i] = Math.min(1, w * leon.muscleUnc[i] + (1-w) * physics.muscleUnc[i] +
      w * (1-w) * Math.abs(diff))
  }
  return { ...physics, musclesLr, muscleUnc }
}
