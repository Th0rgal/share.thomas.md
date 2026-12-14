import { FALLBACK_CHAPTERS_V5, ROUND_TRIP_M, type Swm5Stream } from './sessionV5'

// The first lap has no split. Use the median of the 42 timed round trips.
const splits = FALLBACK_CHAPTERS_V5.loops.flatMap(c => c.splitS ? [c.splitS] : []).sort((a,b) => a-b)
const median = (splits[(splits.length-1) >> 1] + splits[splits.length >> 1]) / 2

export function lapPace(split: number | null) {
  const seconds = split ?? median
  return { speed: ROUND_TRIP_M / seconds, per100: Math.round(seconds * 100 / ROUND_TRIP_M) }
}

// Approximate playback correction for archived exports only. The filmed solver
// used a 90% split prior and 10% visual speed (1.42 m/s nominal). The packer
// used a different speed clamp outside the filmed interval.
export function atPoolPace(source: Swm5Stream, labLap?: number): Swm5Stream {
  const points3d = source.points3d.slice()
  const powerW = source.powerW.slice()
  const x = (f: number) => (source.points3d[63*f+33] + source.points3d[63*f+36]) / 2
  // Integral of a ramp from 0 to 1 over 1.25–2.25 m. Preserve the turn
  // and contact geometry, then progressively change lane speed.
  const travel = (d: number) => d < 1.25 ? 0 : d < 2.25 ? (d-1.25)**2 / 2 : d-1.75
  for (let start = 0, end; start < powerW.length; start = end) {
    const segment = source.segmentIds[start]
    end = start+1
    while (end < powerW.length && source.segmentIds[end] === segment) end++
    const loop = labLap ?? segment
    const chapter = FALLBACK_CHAPTERS_V5.loops[loop-1]
    if (!chapter || chapter.loop !== loop) throw new Error('Unknown swim lap')
    const split = chapter.splitS
    const { speed } = lapPace(split)
    const filmedRatio = speed / (split ? .9 * 50 / split + .1 * 1.42 : 1.42)
    const outsideRatio = speed / (split ? Math.min(1.56, Math.max(1.18, 36 / split)) : 1.38)
    const bounds = !labLap && source.header.fullClipContinuation && source.presenceByLoop.get(loop)
    let first = start, last = end-1
    if (bounds) {
      while (first < last && source.timestampsMedia[first] < bounds.inS-.001) first++
      while (last > first && source.timestampsMedia[last] > bounds.outS+.001) last--
    }
    for (let f = start; f < end; f++) {
      const anchor = Math.max(first, Math.min(last, f))
      const outside = f !== anchor
      const shift = (filmedRatio-1)*travel(x(anchor)) + (outsideRatio-1)*(x(f)-x(anchor))
      for (let j = 63*f; j < 63*(f+1); j+=3) points3d[j] += shift
      // Drag power varies with speed cubed. Preserve the solver floor and
      // approximate the wall impulse with its quadratic speed dependence.
      const floor = outside ? 0 : Math.min(6, powerW[f])
      const exponent = (source.phaseIds[f] & 3) === 1 && !outside ? 2 : 3
      powerW[f] = floor + (powerW[f]-floor) * (outside ? outsideRatio : filmedRatio)**exponent
    }
  }
  return { ...source, points3d, powerW }
}
