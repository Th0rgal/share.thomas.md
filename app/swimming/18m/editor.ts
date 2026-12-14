import { wallOffset } from '../replayAnalysis'
import { Quaternion, Vector3 } from 'three'
import type { Swm5Sample } from '../sessionV5'

export type Edit = {
  loop: number
  model: string
  frame: number
  side: 'L' | 'R'
  shoulder: number
  elbow: number
  wrist: number
}

export const limits = { shoulder: 60, elbow: 60, wrist: 45 } as const
export const fadeFrames = 10
const models = new Set(['N', 'prior', 'blind', 'pace', 'residual', 'adaptive', 'shoulder', 'smooth'])
export const editable = (model: string) => models.has(model)

function validAngle(value: unknown, limit: number): value is number {
  return typeof value === 'number' && Math.abs(value) <= limit
}

/** Read the parent's stored list. The last valid entry for each key wins. */
export function parseEdits(data: unknown): Edit[] {
  if (!Array.isArray(data)) return []
  const keys = new Map<string, Edit>()
  for (const item of data) {
    if (!item || typeof item !== 'object') continue
    const { loop, model, frame, side, shoulder, elbow, wrist } = item
    if (!Number.isSafeInteger(loop) || loop < 1 || !editable(model) ||
        !Number.isSafeInteger(frame) || frame < 0 || (side !== 'L' && side !== 'R') ||
        !validAngle(shoulder, limits.shoulder) || !validAngle(elbow, limits.elbow) ||
        !validAngle(wrist, limits.wrist)) continue
    keys.set(`${loop}/${model}/${frame}/${side}`, { loop, model, frame, side, shoulder, elbow, wrist })
  }
  return [...keys.values()]
}

type Angles = Pick<Edit, keyof typeof limits>
const zero: Angles = { shoulder: 0, elbow: 0, wrist: 0 }

function smoothstep(t: number) {
  return t * t * (3 - 2 * t)
}

/** Interpolate close keys directly. More distant keys fade toward the sampled pose. */
export function anglesAt(edits: Edit[], loop: number, model: string, frame: number, side: Edit['side']): Angles {
  let prev: Edit | undefined
  let next: Edit | undefined
  for (const key of edits) {
    if (key.loop !== loop || key.model !== model || key.side !== side) continue
    if (key.frame === frame) return key
    if (key.frame < frame && (!prev || key.frame > prev.frame)) prev = key
    if (key.frame > frame && (!next || key.frame < next.frame)) next = key
  }

  const before = prev ? frame - prev.frame : Infinity
  const after = next ? next.frame - frame : Infinity
  if (before >= fadeFrames && after >= fadeFrames) return zero
  const span = Math.min(fadeFrames, before + after)
  const a = smoothstep(Math.max(0, 1 - before / span))
  const b = smoothstep(Math.max(0, 1 - after / span))
  return {
    shoulder: (prev?.shoulder ?? 0) * a + (next?.shoulder ?? 0) * b,
    elbow: (prev?.elbow ?? 0) * a + (next?.elbow ?? 0) * b,
    wrist: (prev?.wrist ?? 0) * a + (next?.wrist ?? 0) * b,
  }
}

// s38 flexion and pitch are rotations about the parent's +Z on both sides.
// SWM5 stores world-space bone quaternions. Hand pitch lives in the wrist-to-tip vector.
function rotateArm(sample: Swm5Sample, side: Edit['side'], angles: Angles) {
  const offset = side === 'L' ? 0 : 1
  const joints = [5 + offset, 7 + offset, 9 + offset, 17 + offset]
  const upper = 3 + 2 * offset
  const bones = [1, upper, upper + 1] // thorax, upper arm, forearm
  const { points3d, quatsXyzw } = sample
  const pivot = new Vector3()
  const v = new Vector3()
  const q = new Quaternion()
  const delta = new Quaternion()

  function rotate(index: number, degrees: number) {
    if (!degrees) return
    q.fromArray(quatsXyzw, 4 * bones[index]).normalize()
    v.set(0, 0, 1).applyQuaternion(q)
    delta.setFromAxisAngle(v, degrees * Math.PI / 180)
    pivot.fromArray(points3d, 3 * joints[index])
    for (let i = index + 1; i < joints.length; ++i) {
      const p = 3 * joints[i]
      v.fromArray(points3d, p).sub(pivot).applyQuaternion(delta).add(pivot).toArray(points3d, p)
      if (i < bones.length) {
        const b = 4 * bones[i]
        q.fromArray(quatsXyzw, b).premultiply(delta).normalize().toArray(quatsXyzw, b)
      }
    }
  }

  rotate(0, angles.shoulder)
  rotate(1, angles.elbow)
  rotate(2, angles.wrist)
}

/** Apply once to a freshly sampled pose, including at fractional playback frames. */
export function applyEdits(sample: Swm5Sample, edits: Edit[], loop: number, model: string, frame: number): void {
  if (!edits.length || !editable(model) || !Number.isFinite(frame)) return
  for (const side of ['L', 'R'] as const) {
    const angles = anglesAt(edits, loop, model, frame, side)
    if (angles.shoulder || angles.elbow || angles.wrist) rotateArm(sample, side, angles)
  }
}

/** After interpolation or edits, keep constrained variants inside the pool. */
export function constrainWall(sample: Swm5Sample, model: string) {
  if (!['smooth', 'adaptive', 'shoulder', 'guided'].includes(model)) return
  const p = sample.points3d
  const translation = wallOffset(p)
  for (let j = 0; j < p.length; j += 3) p[j] += translation
}
