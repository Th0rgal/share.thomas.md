'use client'

import { memo, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { COCO_BONES } from './session'
import { followCamera } from './playback'
import { wallOffset } from './replayAnalysis'
import * as THREE from 'three'
import {
  MUSCLE_GROUPS_V5,
  POOL_LENGTH_M,
  STD_SEG_FALLBACK,
  evaluateFiberRecruitment,
  evaluateLiveCardiacState,
  type MuscleGroupIdV5,
  type SpotlightTargetIdV5,
  type Swm5Sample,
  muscleThermalRgba,
} from './sessionV5'
import { spotlightStoreV5, useSpotlightV5 } from './spotlightStore'

export interface SwimmerWebGLProps {
  neutralMuscles?: boolean
  strokeLoop?: boolean
  comparisonMode?: 'anatomy' | 'skeleton' | 'overlay' | 'difference'
  /** Synchronised with the selected frame and already in its coordinate system. */
  getReference?: () => Swm5Sample | null
  /** Bump on clip changes, seeks or in-place edits, including while paused. */
  revision?: number
  onUnavailable?: () => void
  wallAssist: boolean
  /** Latest sampled SWM5 frame (used when paused/seeking and as fallback). */
  sample: Swm5Sample | null
  /** Optional zero-overhead live getter read inside WebGL rAF loop during playback. */
  getLiveSample?: () => Swm5Sample | null
  /** Whether continuous video is currently playing. */
  isPlaying: boolean
  /** Live Oura Ring 5 optical heart rate (bpm) driving 3D cardiac myocardium pulse & intensity. */
  currentBpm?: number | null
}

const COMPARISON_BONES: [number, number][] = [
  ...COCO_BONES,
  [5, 3], [3, 1], [1, 0], [0, 2], [2, 4], [4, 6], // head
  [9, 17], [10, 18], [15, 19], [16, 20], // hands and feet
]

const DEFAULT_ORBIT = {
  azimuth: 0.34,     // slight 3/4 oblique angle from near lane side (+Z_scene)
  elevation: 0.34,   // ~19.5 deg above waterline (matches pool deck perspective, free 360 orbit)
  distance: 2.82,
}

interface MuscleShaderUniforms {
  uTendonProx: { value: number }
  uTendonDist: { value: number }
  uTendonColor: { value: THREE.Color }
  uPennation: { value: number }
  uStriationFreq: { value: number }
  uIntersections: { value: number }
  uActivation: { value: number }
}

interface MuscleMeshEntry {
  mesh: THREE.Mesh<THREE.BufferGeometry, THREE.MeshStandardMaterial>
  uniforms: MuscleShaderUniforms
  groupId: MuscleGroupIdV5
  side: 'L' | 'R'
  pairIndex: number       // primary 0..19 channel in sample.muscles20 / sample.unc20
  secondaryIndex?: number // optional synergistic channel for forearm/shin stabilizers
  secondaryWeight?: number
  baseScaleY: number
  baseScaleZ: number
}

function detectDarkTheme(): boolean {
  if (typeof document === 'undefined') return true
  const root = document.documentElement
  return root.classList.contains('dark') || root.getAttribute('data-theme') === 'dark'
}

/**
 * Build a watertight, smooth-shaded 3D parametric anatomical muscle geometry:
 * u in [0, 1] runs from proximal tendon origin to distal tendon insertion;
 * v in [0, 2*pi) wraps around the cross-section with multi-head anatomical lobes & fiber striations.
 */
function createSculptedBellyGeometry(opts: {
  uSteps?: number
  vSteps?: number
  spine: (u: number) => [number, number, number]
  radii: (u: number) => [number, number] // [rThicknessY, rWidthZ]
  lobeMod?: (u: number, theta: number) => number
}): THREE.BufferGeometry {
  const uSteps = opts.uSteps ?? 24
  const vSteps = opts.vSteps ?? 20
  const verts: number[] = []
  const uvs: number[] = []
  const indices: number[] = []

  // Finite-difference tangent frame along spine(u)
  const samplePoint = (u: number): [number, number, number] => opts.spine(Math.max(0, Math.min(1, u)))

  for (let iu = 0; iu <= uSteps; iu++) {
    const u = iu / uSteps
    const [cx, cy, cz] = samplePoint(u)

    // Pinched tendon caps at u=0 and u=1 so mesh is strictly closed & watertight
    if (iu === 0 || iu === uSteps) {
      for (let iv = 0; iv <= vSteps; iv++) {
        verts.push(cx, -cy, cz)
        uvs.push(u, iv / vSteps)
      }
      continue
    }

    const eps = 0.02
    const pPrev = samplePoint(u - eps)
    const pNext = samplePoint(u + eps)
    let tx = pNext[0] - pPrev[0]
    let ty = pNext[1] - pPrev[1]
    let tz = pNext[2] - pPrev[2]
    const tLen = Math.hypot(tx, ty, tz) || 1
    tx /= tLen
    ty /= tLen
    tz /= tLen

    // Orthonormal cross-section basis (nY ~ local +Y, nZ ~ local +Z)
    let refY = 0
    let refX = 0
    const refZ = 0
    if (Math.abs(ty) < 0.92) {
      refY = 1
    } else {
      refX = 1
    }
    // bZ = T x ref
    let bzX = ty * refZ - tz * refY
    let bzY = tz * refX - tx * refZ
    let bzZ = tx * refY - ty * refX
    const bzLen = Math.hypot(bzX, bzY, bzZ) || 1
    bzX /= bzLen
    bzY /= bzLen
    bzZ /= bzLen

    // bY = bZ x T (aligns closely with +Y when T is along +-X)
    const byX = bzY * tz - bzZ * ty
    const byY = bzZ * tx - bzX * tz
    const byZ = bzX * ty - bzY * tx

    const [ry, rz] = opts.radii(u)
    // Smooth myotendinous taper envelope preserving slender distal/proximal tendon shafts
    const tendonEnv = Math.pow(Math.sin(Math.PI * u), 0.48)

    for (let iv = 0; iv <= vSteps; iv++) {
      const theta = (iv / vSteps) * Math.PI * 2
      const mod = opts.lobeMod ? opts.lobeMod(u, theta) : 1
      const dy = Math.cos(theta) * ry * tendonEnv * mod
      const dz = Math.sin(theta) * rz * tendonEnv * mod
      verts.push(
        cx + byX * dy + bzX * dz,
        -(cy + byY * dy + bzY * dz),
        cz + byZ * dy + bzZ * dz,
      )
      uvs.push(u, iv / vSteps)
    }
  }

  const ring = vSteps + 1
  const iuMid = Math.max(1, Math.min(uSteps - 1, Math.floor(uSteps / 2)))
  const [mcx, mcy, mcz] = samplePoint(iuMid / uSteps)
  const a0 = iuMid * ring
  const b0 = (iuMid + 1) * ring
  const d0 = iuMid * ring + 1
  const rxOut = verts[a0 * 3] - mcx
  const ryOut = verts[a0 * 3 + 1] - -mcy
  const rzOut = verts[a0 * 3 + 2] - mcz
  const e1x = verts[b0 * 3] - verts[a0 * 3]
  const e1y = verts[b0 * 3 + 1] - verts[a0 * 3 + 1]
  const e1z = verts[b0 * 3 + 2] - verts[a0 * 3 + 2]
  const e2x = verts[d0 * 3] - verts[a0 * 3]
  const e2y = verts[d0 * 3 + 1] - verts[a0 * 3 + 1]
  const e2z = verts[d0 * 3 + 2] - verts[a0 * 3 + 2]
  const nx = e1y * e2z - e1z * e2y
  const ny = e1z * e2x - e1x * e2z
  const nz = e1x * e2y - e1y * e2x
  const ccwIsOutward = nx * rxOut + ny * ryOut + nz * rzOut >= 0

  for (let iu = 0; iu < uSteps; iu++) {
    for (let iv = 0; iv < vSteps; iv++) {
      const a = iu * ring + iv
      const b = (iu + 1) * ring + iv
      const c = (iu + 1) * ring + (iv + 1)
      const d = iu * ring + (iv + 1)
      if (ccwIsOutward) {
        indices.push(a, b, d)
        indices.push(b, c, d)
      } else {
        indices.push(a, d, b)
        indices.push(b, d, c)
      }
    }
  }

  const geom = new THREE.BufferGeometry()
  geom.setAttribute('position', new THREE.Float32BufferAttribute(verts, 3))
  geom.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2))
  geom.setIndex(indices)
  geom.computeVertexNormals()
  geom.computeBoundingSphere()
  return geom
}

/**
 * Build a broad 3D anatomical sheet/fan muscle (Latissimus dorsi, Pectoralis major, Gluteus maximus)
 * with genuine thickness (dorsal + ventral walls stitched seamlessly along perimeter).
 */
function createSculptedFanGeometry(opts: {
  uSteps?: number // 0 = broad origin line -> 1 = humeral/femoral tendon apex
  wSteps?: number // -1..+1 across fan breadth
  evalSurface: (u: number, w: number) => { pos: [number, number, number]; normal: [number, number, number]; halfThick: number }
}): THREE.BufferGeometry {
  const uSteps = opts.uSteps ?? 18
  const wSteps = opts.wSteps ?? 16
  const vRing = wSteps * 2 // closed cross-section loop around fan breadth (top surface + bottom surface)
  const verts: number[] = []
  const uvs: number[] = []
  const indices: number[] = []

  for (let iu = 0; iu <= uSteps; iu++) {
    const u = iu / uSteps
    const endTaper = iu === 0 || iu === uSteps ? 0 : Math.pow(Math.sin(Math.PI * u), 0.42)

    for (let ir = 0; ir <= vRing; ir++) {
      const angle = (ir / vRing) * Math.PI * 2
      const w = Math.sin(angle) // -1..+1 across fan width
      const side = Math.cos(angle) // +1 outer surface, -1 inner surface, 0 at fan edges!
      const { pos, normal, halfThick } = opts.evalSurface(u, w)
      const h = halfThick * endTaper * side
      const edgeSquash = iu === 0 || iu === uSteps ? 0 : 1
      const base = opts.evalSurface(u, 0).pos
      const px = edgeSquash ? pos[0] + normal[0] * h : base[0]
      const py = edgeSquash ? pos[1] + normal[1] * h : base[1]
      const pz = edgeSquash ? pos[2] + normal[2] * h : base[2]
      verts.push(px, -py, pz)
      uvs.push(u, (w + 1) * 0.5)
    }
  }

  const stride = vRing + 1
  const iuMid = Math.max(1, Math.min(uSteps - 1, Math.floor(uSteps / 2)))
  const baseMid = opts.evalSurface(iuMid / uSteps, 0).pos
  const a0 = iuMid * stride
  const b0 = (iuMid + 1) * stride
  const d0 = iuMid * stride + 1
  const ox = verts[a0 * 3] - baseMid[0]
  const oy = verts[a0 * 3 + 1] - -baseMid[1]
  const oz = verts[a0 * 3 + 2] - baseMid[2]
  const e1x = verts[b0 * 3] - verts[a0 * 3]
  const e1y = verts[b0 * 3 + 1] - verts[a0 * 3 + 1]
  const e1z = verts[b0 * 3 + 2] - verts[a0 * 3 + 2]
  const e2x = verts[d0 * 3] - verts[a0 * 3]
  const e2y = verts[d0 * 3 + 1] - verts[a0 * 3 + 1]
  const e2z = verts[d0 * 3 + 2] - verts[a0 * 3 + 2]
  const nx = e1y * e2z - e1z * e2y
  const ny = e1z * e2x - e1x * e2z
  const nz = e1x * e2y - e1y * e2x
  const ccwIsOutward = nx * ox + ny * oy + nz * oz >= 0

  for (let iu = 0; iu < uSteps; iu++) {
    for (let ir = 0; ir < vRing; ir++) {
      const a = iu * stride + ir
      const b = (iu + 1) * stride + ir
      const c = (iu + 1) * stride + (ir + 1)
      const d = iu * stride + (ir + 1)
      if (ccwIsOutward) {
        indices.push(a, b, d)
        indices.push(b, c, d)
      } else {
        indices.push(a, d, b)
        indices.push(b, d, c)
      }
    }
  }

  const geom = new THREE.BufferGeometry()
  geom.setAttribute('position', new THREE.Float32BufferAttribute(verts, 3))
  geom.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2))
  geom.setIndex(indices)
  geom.computeVertexNormals()
  geom.computeBoundingSphere()
  return geom
}

/** Merge static indexed BufferGeometries into a single draw call (zero runtime overhead, disposes temporaries). */
function mergeStaticGeometries(parts: THREE.BufferGeometry[]): THREE.BufferGeometry {
  let totalVerts = 0
  let totalIdx = 0
  for (const g of parts) {
    totalVerts += g.getAttribute('position').count
    const idx = g.getIndex()
    totalIdx += idx ? idx.count : g.getAttribute('position').count
  }
  const posOut = new Float32Array(totalVerts * 3)
  const normOut = new Float32Array(totalVerts * 3)
  const uvOut = new Float32Array(totalVerts * 2)
  const idxOut = totalVerts > 65535 ? new Uint32Array(totalIdx) : new Uint16Array(totalIdx)

  let vCursor = 0
  let iCursor = 0
  for (const g of parts) {
    const pos = g.getAttribute('position')
    const norm = g.getAttribute('normal')
    const uv = g.getAttribute('uv')
    const nV = pos.count
    posOut.set(pos.array as Float32Array, vCursor * 3)
    if (norm) normOut.set(norm.array as Float32Array, vCursor * 3)
    if (uv) uvOut.set(uv.array as Float32Array, vCursor * 2)
    const idx = g.getIndex()
    if (idx) {
      const arr = idx.array
      for (let k = 0; k < idx.count; k++) idxOut[iCursor + k] = arr[k] + vCursor
      iCursor += idx.count
    } else {
      for (let k = 0; k < nV; k++) idxOut[iCursor + k] = k + vCursor
      iCursor += nV
    }
    vCursor += nV
    g.dispose()
  }

  const merged = new THREE.BufferGeometry()
  merged.setAttribute('position', new THREE.BufferAttribute(posOut, 3))
  merged.setAttribute('normal', new THREE.BufferAttribute(normOut, 3))
  merged.setAttribute('uv', new THREE.BufferAttribute(uvOut, 2))
  merged.setIndex(new THREE.BufferAttribute(idxOut, 1))
  merged.computeBoundingSphere()
  return merged
}

/**
 * 1-draw-call anatomical thoracic skeleton: Sternum (manubrium/body/xiphoid) + 10 pairs of costal rib arcs
 * (leaving genuine intercostal windows over the beating 3D Heart!) + S-curved clavicles + dorsal scapulae.
 */
function buildThoracicSkeletonGeometry(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = []

  // 1) Sternum (manubrium + sternal body + xiphoid process)
  parts.push(
    createSculptedBellyGeometry({
      uSteps: 12,
      vSteps: 12,
      spine: u => [-0.012 - u * 0.186, 0.074 - 0.006 * u, 0],
      radii: u => [0.0065, 0.020 * (1 - 0.42 * u) * (1 + 0.22 * Math.exp(-Math.pow((u - 0.12) / 0.14, 2)))],
    }),
  )

  // 2) 10 bilateral costal rib pairs sweeping from thoracic spine around lateral chest to sternum / costal arch
  for (let r = 0; r < 10; r++) {
    const f = r / 9
    const xPost = -0.018 - r * 0.0255
    const xDrop = 0.034 + 0.016 * f
    const zMax = 0.098 + 0.050 * Math.sin(Math.PI * Math.min(1, (r + 1.3) / 9.2))
    const yDepth = 0.068 + 0.010 * Math.sin(Math.PI * f)
    const zAnt = r <= 6 ? 0.017 : 0.020 + (r - 6) * 0.024
    const yAnt = r <= 6 ? 0.072 : 0.070 - (r - 6) * 0.011
    for (const s of [-1, 1] as const) {
      parts.push(
        createSculptedBellyGeometry({
          uSteps: 16,
          vSteps: 8,
          spine: u => {
            const ang = u * Math.PI
            const x = xPost - xDrop * Math.sin(ang * 0.78) - 0.012 * u
            const y =
              -0.068 * Math.cos(ang) +
              (yAnt - 0.068) * Math.pow(u, 2.2) +
              0.006 * Math.sin(ang) * (yDepth / 0.07)
            const z = s * (0.018 * (1 - u) + zAnt * u + (zMax - 0.018) * Math.pow(Math.sin(ang), 0.78))
            return [x, y, z]
          },
          radii: () => [0.0052, 0.0038],
        }),
      )
    }
  }

  // 3) S-curved Clavicles & Dorsal Scapular Blades + Scapular Spines
  for (const s of [-1, 1] as const) {
    parts.push(
      createSculptedBellyGeometry({
        uSteps: 14,
        vSteps: 10,
        spine: u => [
          -0.014 + 0.016 * u + 0.012 * Math.sin(Math.PI * u * 2),
          0.068 * (1 - u) - 0.008 * u + 0.014 * Math.sin(Math.PI * u * 2),
          s * (0.018 + u * (STD_SEG_FALLBACK.sh_half_w - 0.018)),
        ],
        radii: () => [0.0068, 0.0062],
      }),
    )
    parts.push(
      createSculptedFanGeometry({
        uSteps: 10,
        wSteps: 8,
        evalSurface: (u, w) => {
          const x = -0.024 - 0.145 * (0.5 * (w + 1)) * (1 - 0.55 * u) - 0.022 * u
          const z = s * (0.056 + u * 0.124)
          const lat = Math.min(1, Math.abs(z) / 0.175)
          const y = -0.075 + 0.022 * Math.pow(lat, 1.6)
          const spineRidge = 1 + 1.4 * Math.exp(-Math.pow((w + 0.62) / 0.22, 2))
          return { pos: [x, y, z], normal: [0, -1, s * 0.25], halfThick: 0.0038 * spineRidge }
        },
      }),
    )
  }

  return mergeStaticGeometries(parts)
}

/**
 * Chiral sculpted swimmer hand (concave volar palm cup + abducted radial thumb + 4 hydrodynamic finger rays).
 * In forearm local coordinates: +X distal, +cy volar palm, -sideSign * Z radial (thumb) border.
 */
function buildChiralSwimmerHandGeom(sideSign: -1 | 1): THREE.BufferGeometry {
  const L = STD_SEG_FALLBACK.hand // 0.184 m wrist -> middle fingertip
  const parts: THREE.BufferGeometry[] = []

  parts.push(
    createSculptedBellyGeometry({
      uSteps: 14,
      vSteps: 16,
      spine: u => [-0.008 + u * (L * 0.55), 0.003 * Math.sin(Math.PI * u), 0],
      radii: u => {
        const wEnv = 0.64 + 0.36 * Math.sin(Math.PI * Math.min(1, u * 1.15))
        return [0.0125 * (1 - 0.28 * u), 0.042 * wEnv]
      },
      lobeMod: (u, th) =>
        Math.cos(th) > 0 ? 1 - 0.18 * Math.cos(th) * Math.sin(Math.PI * u) : 1 + 0.06 * Math.cos(th * 3),
    }),
  )

  parts.push(
    createSculptedBellyGeometry({
      uSteps: 12,
      vSteps: 10,
      spine: u => [
        0.012 + u * (L * 0.47),
        0.005 + 0.013 * Math.pow(u, 1.15),
        -sideSign * (0.024 + u * 0.032),
      ],
      radii: u => {
        const thenar = 1 + 0.55 * Math.exp(-Math.pow((u - 0.22) / 0.22, 2))
        return [0.0072 * thenar * (1 - 0.35 * u), 0.0082 * thenar * (1 - 0.35 * u)]
      },
    }),
  )

  const fingers: readonly [number, number, number][] = [
    [-0.027, 0.90, 0.0068],
    [-0.009, 1.00, 0.0072],
    [+0.009, 0.92, 0.0067],
    [+0.026, 0.77, 0.0058],
  ]
  const xKnuckle = L * 0.46
  for (const [zRadUln, lenFrac, rBase] of fingers) {
    const fLen = L * lenFrac - xKnuckle
    parts.push(
      createSculptedBellyGeometry({
        uSteps: 10,
        vSteps: 8,
        spine: u => [
          xKnuckle + u * fLen,
          0.002 + 0.010 * u * u,
          sideSign * zRadUln * (1 - 0.08 * u),
        ],
        radii: u => [rBase * (1 - 0.38 * u), rBase * 1.06 * (1 - 0.34 * u)],
      }),
    )
  }

  return mergeStaticGeometries(parts)
}

/**
 * Chiral anatomical foot (projecting calcaneus heel + hollowed medial arch + dorsal instep + 5-toe forefoot).
 */
function buildChiralSwimmerFootGeom(sideSign: -1 | 1): THREE.BufferGeometry {
  const L = STD_SEG_FALLBACK.foot
  const parts: THREE.BufferGeometry[] = []

  parts.push(
    createSculptedBellyGeometry({
      uSteps: 18,
      vSteps: 16,
      spine: u => [
        0.034 - u * (L * 0.86 + 0.034),
        -0.011 * (1 - u) + 0.005 * Math.sin(Math.PI * u),
        -sideSign * 0.004 * Math.sin(Math.PI * u),
      ],
      radii: u => {
        const heel = 0.55 * Math.exp(-Math.pow((u - 0.14) / 0.15, 2))
        const ball = 0.45 * Math.exp(-Math.pow((u - 0.82) / 0.18, 2))
        return [
          0.024 * (0.62 + heel + 0.25 * (1 - u)) * (1 - 0.42 * u),
          0.036 * (0.66 + 0.22 * heel + ball),
        ]
      },
      lobeMod: (u, th) => {
        const isPlantar = Math.max(0, -Math.cos(th))
        const isMedial = Math.max(0, sideSign * Math.sin(th))
        const archHollow = 0.26 * isPlantar * isMedial * Math.exp(-Math.pow((u - 0.50) / 0.20, 2))
        return 1 - archHollow
      },
    }),
  )

  const toes: readonly [number, number, number][] = [
    [-0.026, 1.00, 0.0086],
    [-0.011, 0.96, 0.0062],
    [+0.002, 0.90, 0.0058],
    [+0.014, 0.83, 0.0054],
    [+0.025, 0.74, 0.0050],
  ]
  const xMtp = -L * 0.76
  for (const [zMedLat, reach, rToe] of toes) {
    const xTip = -L * reach
    parts.push(
      createSculptedBellyGeometry({
        uSteps: 8,
        vSteps: 8,
        spine: u => [xMtp + u * (xTip - xMtp), -0.003 * (1 - u), sideSign * zMedLat],
        radii: u => [rToe * (1 - 0.35 * u), rToe * 1.08 * (1 - 0.32 * u)],
      }),
    )
  }

  return mergeStaticGeometries(parts)
}

/**
 * Anatomically contoured, joint-overlapping subcutaneous limb envelope (u extends [-0.07, 1.07] with smooth
 * hemispherical caps so shoulder, elbow, wrist, hip, knee, and ankle silhouettes stay 100% continuous).
 */
function createContouredLimbShell(
  dirSign: 1 | -1,
  segLen: number,
  profile: (u: number) => [number, number, number],
): THREE.BufferGeometry {
  return createSculptedBellyGeometry({
    uSteps: 20,
    vSteps: 18,
    spine: u => {
      const sU = -0.07 + u * 1.14
      const [, , yOff] = profile(Math.max(0, Math.min(1, sU)))
      return [dirSign * sU * segLen, yOff, 0]
    },
    radii: u => {
      const sU = Math.max(0, Math.min(1, -0.07 + u * 1.14))
      const [ry, rz] = profile(sU)
      return [ry, rz]
    },
  })
}

/**
 * Procedural GLSL myofibrillar fascicle striation & collagenous aponeurosis/tendon material:
 * - Smoothly transitions origin/insertion ends into satin pearlescent collagen tendon
 * - Sculpts anisotropic parallel, pennate, or fan fascicle bundles along the muscle belly
 * - Zero texture fetches, zero extra draw calls, 100% compatible with PBR lights & depth fog.
 */
function createAnatomicalMuscleMaterial(opts: {
  tendonProx: number
  tendonDist: number
  pennation: number
  striationFreq: number
  intersections?: number
  isDark: boolean
}): { mat: THREE.MeshStandardMaterial; uniforms: MuscleShaderUniforms } {
  const uniforms: MuscleShaderUniforms = {
    uTendonProx: { value: opts.tendonProx },
    uTendonDist: { value: opts.tendonDist },
    uTendonColor: { value: new THREE.Color(opts.isDark ? 0x9aa4b2 : 0xdad5ca) },
    uPennation: { value: opts.pennation },
    uStriationFreq: { value: opts.striationFreq },
    uIntersections: { value: opts.intersections ?? 0 },
    uActivation: { value: 0 },
  }

  const mat = new THREE.MeshStandardMaterial({
    color: 0x586272,
    roughness: 0.44,
    metalness: 0.05,
    transparent: true,
    opacity: 0.95,
    depthWrite: true,
    depthTest: true,
  })

  mat.customProgramCacheKey = () => 'swim-v5-anatomical-muscle-v1'
  mat.onBeforeCompile = shader => {
    Object.assign(shader.uniforms, uniforms)
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
        varying vec2 vMuscleUv;`,
      )
      .replace(
        '#include <uv_vertex>',
        `#include <uv_vertex>
        vMuscleUv = uv;`,
      )

    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        varying vec2 vMuscleUv;
        uniform float uTendonProx;
        uniform float uTendonDist;
        uniform vec3 uTendonColor;
        uniform float uPennation;
        uniform float uStriationFreq;
        uniform float uIntersections;
        uniform float uActivation;`,
      )
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
        float mU = clamp(vMuscleUv.x, 0.0, 1.0);
        float mV = vMuscleUv.y;
        float proxT = uTendonProx > 0.001 ? (1.0 - smoothstep(uTendonProx * 0.28, uTendonProx, mU)) : 0.0;
        float distT = uTendonDist > 0.001 ? smoothstep(1.0 - uTendonDist, 1.0 - uTendonDist * 0.25, mU) : 0.0;
        float tendonMask = clamp(max(proxT, distT), 0.0, 1.0);
        if (uIntersections > 0.5) {
          float rectusMedial = 1.0 - smoothstep(0.42, 0.58, mV);
          float lineaAlba = 1.0 - smoothstep(0.04, 0.13, mV);
          float insc = pow(max(0.0, cos((mU - 0.16) * 3.14159265 * 3.6)), 14.0) * step(0.16, mU) * step(mU, 0.86);
          tendonMask = clamp(max(tendonMask, max(lineaAlba * 0.72, insc * rectusMedial * 0.58)), 0.0, 1.0);
        }
        float fasciclePhase = mV * 6.2831853 * uStriationFreq + uPennation * abs(mV - 0.5) * mU * 20.0;
        float fascicleWave = 0.64 * sin(fasciclePhase) + 0.36 * sin(fasciclePhase * 2.0 + 0.85);
        float bellyShade = 1.0 + (0.135 + 0.085 * uActivation) * fascicleWave * (1.0 - 0.78 * tendonMask);
        vec3 bellyRgb = diffuseColor.rgb * bellyShade;
        vec3 collagenRgb = uTendonColor * (0.93 + 0.07 * sin(mV * 6.2831853 * 14.0));
        diffuseColor.rgb = mix(bellyRgb, collagenRgb, tendonMask * 0.88);`,
      )
      .replace(
        '#include <roughnessmap_fragment>',
        `#include <roughnessmap_fragment>
        float rProx = uTendonProx > 0.001 ? (1.0 - smoothstep(uTendonProx * 0.28, uTendonProx, vMuscleUv.x)) : 0.0;
        float rDist = uTendonDist > 0.001 ? smoothstep(1.0 - uTendonDist, 1.0 - uTendonDist * 0.25, vMuscleUv.x) : 0.0;
        float rTendon = clamp(max(rProx, rDist), 0.0, 1.0);
        roughnessFactor = clamp(mix(roughnessFactor - 0.09 * uActivation, 0.32, rTendon), 0.18, 0.85);`,
      )
  }

  return { mat, uniforms }
}

const SwimmerHudOverlay = memo(function SwimmerHudOverlay({
  sample,
  currentBpm,
}: {
  sample: Swm5Sample | null
  currentBpm?: number | null
  revision?: number
}) {
  const { active: activeSpotState } = useSpotlightV5()
  const isPresent = Boolean(sample?.present)
  const inCam = Boolean(sample?.inCameraZone)
  const activeSpotId = isPresent ? activeSpotState : null
  const isHeartHud = activeSpotId === 'heart'
  const liveCardiacHud = isHeartHud ? evaluateLiveCardiacState(currentBpm) : null
  const spotMeta =
    activeSpotId && activeSpotId !== 'heart' ? MUSCLE_GROUPS_V5.find(m => m.id === activeSpotId) : undefined
  const spotIdx =
    activeSpotId && activeSpotId !== 'heart' ? MUSCLE_GROUPS_V5.findIndex(m => m.id === activeSpotId) : -1
  const spotL = spotIdx >= 0 && sample ? Math.round((sample.muscles20[spotIdx * 2] ?? 0) * 100) : 0
  const spotR = spotIdx >= 0 && sample ? Math.round((sample.muscles20[spotIdx * 2 + 1] ?? 0) * 100) : 0
  const spotUnc =
    spotIdx >= 0 && sample
      ? Math.round(0.5 * ((sample.unc20[spotIdx * 2] ?? 0) + (sample.unc20[spotIdx * 2 + 1] ?? 0)) * 100)
      : 0
  const spotFiber =
    spotMeta && sample
      ? evaluateFiberRecruitment(
          spotMeta,
          sample.muscles20[spotIdx * 2] ?? 0,
          sample.muscles20[spotIdx * 2 + 1] ?? 0,
          sample.phase,
        )
      : null

  return (
    <>
      {!isPresent && sample && (
        <div className="swim-v5-webgl-hud is-absent">
          <span>Off camera · Oura HR</span>
        </div>
      )}
      {isPresent && !inCam && !activeSpotId && (
        <div className="swim-v5-webgl-hud is-continuation">
          <span>Inferred stroke · Oura HR</span>
        </div>
      )}
      {isPresent && isHeartHud && liveCardiacHud && (
        <div className="swim-v5-webgl-hud">
          <span>Heart · Cardiac myocardium</span>
          <b>
            {String(liveCardiacHud.bpm).padStart(3, '\u2007')} bpm · {String(liveCardiacHud.hrrPct).padStart(2, '\u2007')}% HRR
          </b>
          <i className={`swim-v5-hud-fiber is-${liveCardiacHud.zoneClass}`}>{liveCardiacHud.zoneShort}</i>
        </div>
      )}
      {isPresent && spotMeta && sample && (
        <div className="swim-v5-webgl-hud">
          <span>{spotMeta.label}</span>
          <b>
            L {String(spotL).padStart(2, '\u2007')}% · R {String(spotR).padStart(2, '\u2007')}%
          </b>
          <em style={{ visibility: spotUnc > 0 ? 'visible' : 'hidden' }}>
            ±{String(spotUnc).padStart(2, '\u2007')}%
          </em>
          {spotFiber && <i className={`swim-v5-hud-fiber is-${spotFiber.dominant}`}>{spotFiber.shortBadge}</i>}
        </div>
      )}
      {isPresent && (
        <div className="swim-v5-webgl-scale" aria-hidden="true">
          <span>0%</span>
          <i />
          <span>100%</span>
        </div>
      )}
    </>
  )
})

function SwimmerWebGLInner(props: SwimmerWebGLProps) {
  const { sample, currentBpm, comparisonMode = 'anatomy' } = props
  const containerRef = useRef<HTMLDivElement | null>(null)
  const propsRef = useRef(props)
  const needsRenderRef = useRef(true)
  const failureReported = useRef(false)
  const [unavailable, setUnavailable] = useState(false)
  const [isDragging, setIsDragging] = useState(false)

  // Keep the scene mounted and invalidate even if a paused sample was edited in place.
  useLayoutEffect(() => {
    propsRef.current = props
    needsRenderRef.current = true
  }, [props])

  useEffect(() => {
    const container = containerRef.current
    if (!container || unavailable || failureReported.current) return

    const reportUnavailable = () => {
      if (failureReported.current) return
      failureReported.current = true
      setUnavailable(true)
      propsRef.current.onUnavailable?.()
    }

    let isDark = detectDarkTheme()

    // 1. WebGL2 Renderer & Scene
    let renderer: THREE.WebGLRenderer
    try {
      renderer = new THREE.WebGLRenderer({
        antialias: true,
        alpha: false,
        powerPreference: 'high-performance',
      })
    } catch {
      reportUnavailable()
      return
    }
    renderer.outputColorSpace = THREE.SRGBColorSpace
    renderer.toneMapping = THREE.ACESFilmicToneMapping
    renderer.toneMappingExposure = 1.06
    container.appendChild(renderer.domElement)

    const scene = new THREE.Scene()
    const bgDark = new THREE.Color('#141414')
    const bgLight = new THREE.Color('#F5F6F8')
    scene.background = isDark ? bgDark : bgLight

    const camera = new THREE.PerspectiveCamera(34, 1, 0.08, 25)
    camera.up.set(0, 1, 0)

    // Balanced studio + underwater rim lighting (clean PBR, zero muddy shadows)
    const hemiLight = new THREE.HemisphereLight(0xf8fafc, 0x283848, isDark ? 1.05 : 1.25)
    hemiLight.position.set(0, 4, 0)
    scene.add(hemiLight)

    const keyLight = new THREE.DirectionalLight(0xffffff, isDark ? 1.35 : 1.15)
    keyLight.position.set(1.6, 3.2, 2.8)
    scene.add(keyLight)

    const rimLight = new THREE.DirectionalLight(0x9ec5e8, isDark ? 0.65 : 0.45)
    rimLight.position.set(-2.2, -1.4, -2.4)
    scene.add(rimLight)

    const fillLight = new THREE.DirectionalLight(0xf3efe8, isDark ? 0.42 : 0.55)
    fillLight.position.set(-1.2, 1.5, 2.4)
    scene.add(fillLight)

    // 2. Waterline plane at y = 0 (Schlick Fresnel sheen + surface-breach meniscus/wake rings, clipped at x >= 0)
    const waterGroup = new THREE.Group()
    scene.add(waterGroup)

    const breachUniforms = Array.from({ length: 8 }, () => new THREE.Vector4(0, 0, 0, 0))
    const waterBaseDark = new THREE.Color(0x1b2e3a)
    const waterBaseLight = new THREE.Color(0xc8dae6)
    const waterRimDark = new THREE.Color(0x527a96)
    const waterRimLight = new THREE.Color(0x7ba1bd)

    const waterGeom = new THREE.PlaneGeometry(5.6, 2.2)
    waterGeom.rotateX(-Math.PI / 2)
    const waterMat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      uniforms: {
        uBaseColor: { value: (isDark ? waterBaseDark : waterBaseLight).clone() },
        uRimColor: { value: (isDark ? waterRimDark : waterRimLight).clone() },
        uBaseOpacity: { value: isDark ? 0.22 : 0.28 },
        uCenterX: { value: 2.0 },
        uCenterZ: { value: 0.0 },
        uTime: { value: 0.0 },
        uBreach: { value: breachUniforms },
      },
      vertexShader: `
        varying vec3 vWorldPos;
        void main() {
          vec4 worldPos = modelMatrix * vec4(position, 1.0);
          vWorldPos = worldPos.xyz;
          gl_Position = projectionMatrix * viewMatrix * worldPos;
        }
      `,
      fragmentShader: `
        uniform vec3 uBaseColor;
        uniform vec3 uRimColor;
        uniform float uBaseOpacity;
        uniform float uCenterX;
        uniform float uCenterZ;
        uniform float uTime;
        uniform vec4 uBreach[8];
        varying vec3 vWorldPos;
        void main() {
          if (vWorldPos.x < -0.002) discard;
          vec3 V = normalize(cameraPosition - vWorldPos);
          float ndotv = abs(V.y);
          float fresnel = 0.06 + 0.56 * pow(clamp(1.0 - ndotv, 0.0, 1.0), 3.5);

          float ringSum = 0.0;
          for (int i = 0; i < 8; i++) {
            float w = uBreach[i].w;
            if (w > 0.005) {
              float d = length(vWorldPos.xz - uBreach[i].xz);
              float men = exp(-22.0 * d);
              float rip = exp(-7.2 * d) * pow(0.5 + 0.5 * cos(26.0 * d - 4.5 * uTime), 2.0);
              ringSum += w * (0.66 * men + 0.34 * rip);
            }
          }
          ringSum = clamp(ringSum, 0.0, 1.15);

          float zFade = 1.0 - smoothstep(0.80, 1.09, abs(vWorldPos.z - uCenterZ));
          float xRightFade = 1.0 - smoothstep(2.15, 2.78, vWorldPos.x - uCenterX);
          float xLeftSoft = 1.0 - smoothstep(2.15, 2.78, uCenterX - vWorldPos.x);
          float xLeftFade = mix(xLeftSoft, 1.0, smoothstep(3.1, 2.3, uCenterX));

          vec3 col = mix(uBaseColor, uRimColor, clamp(fresnel + 0.45 * ringSum, 0.0, 1.0));
          float alpha = (uBaseOpacity * (0.80 + 0.55 * fresnel) + 0.22 * ringSum) * zFade * xRightFade * xLeftFade;
          gl_FragColor = vec4(col, clamp(alpha, 0.0, 0.66));
        }
      `,
    })
    const waterMesh = new THREE.Mesh(waterGeom, waterMat)
    waterMesh.renderOrder = 5
    waterGroup.add(waterMesh)

    // World-anchored 0.5m lane tick hairlines on y = 0 (strictly clipped to x >= 0!)
    const N_GRID_TICKS = 12
    const gridArray = new Float32Array((N_GRID_TICKS + 2) * 2 * 3)
    const gridPosAttr = new THREE.BufferAttribute(gridArray, 3)
    gridPosAttr.setUsage(THREE.DynamicDrawUsage)
    const gridGeom = new THREE.BufferGeometry()
    gridGeom.setAttribute('position', gridPosAttr)
    const gridMat = new THREE.LineBasicMaterial({
      color: isDark ? 0x355063 : 0x8ea7b8,
      transparent: true,
      opacity: isDark ? 0.36 : 0.42,
      depthWrite: false,
    })
    const waterGrid = new THREE.LineSegments(gridGeom, gridMat)
    waterGrid.frustumCulled = false
    waterGrid.renderOrder = 5
    waterGroup.add(waterGrid)

    // 2a-ii. World-Anchored Segmented FINA Anti-Wave Lane Ropes at z = +-1.00 m (1 draw call, 96 instances, 0 allocs/frame)
    const N_FLOATS_PER_SIDE = 48 // 48 * 0.125m = 6.0m moving window indexed in world X
    const floatGeom = new THREE.CylinderGeometry(0.026, 0.026, 0.104, 10, 1)
    floatGeom.rotateZ(Math.PI / 2)
    const floatMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      roughness: 0.62,
      metalness: 0.04,
      transparent: true,
      opacity: isDark ? 0.78 : 0.84,
    })
    const laneRopes = new THREE.InstancedMesh(floatGeom, floatMat, N_FLOATS_PER_SIDE * 2)
    laneRopes.instanceMatrix.setUsage(THREE.DynamicDrawUsage)
    laneRopes.frustumCulled = false
    laneRopes.renderOrder = 5
    waterGroup.add(laneRopes)
    const tmpFloatMat4 = new THREE.Matrix4()
    const cRopeZone = new THREE.Color()
    const cRopeCollar = new THREE.Color()
    const cRopeAltA = new THREE.Color()
    const cRopeAltB = new THREE.Color()

    // 2b. World-Anchored 3D Pool Turn Bulkhead Wall at x = 0 (with FINA T-mark & overflow coping)
    const wallGroup = new THREE.Group()
    scene.add(wallGroup)

    const wallSlabGeom = new THREE.BoxGeometry(0.14, 1.72, 2.20)
    const wallSlabMat = new THREE.MeshStandardMaterial({
      color: isDark ? 0x1e242b : 0xdde4ec,
      roughness: 0.72,
      metalness: 0.04,
      transparent: true,
      opacity: isDark ? 0.88 : 0.92,
    })
    const wallSlabMesh = new THREE.Mesh(wallSlabGeom, wallSlabMat)
    wallSlabMesh.position.set(-0.072, -0.68, 0)
    wallSlabMesh.renderOrder = 1
    wallGroup.add(wallSlabMesh)

    const wallCopingGeom = new THREE.BoxGeometry(0.18, 0.042, 2.22)
    const wallCopingMesh = new THREE.Mesh(wallCopingGeom, wallSlabMat)
    wallCopingMesh.position.set(-0.082, 0.165, 0)
    wallCopingMesh.renderOrder = 1
    wallGroup.add(wallCopingMesh)

    // FINA Target Cross ("T"-mark) on submerged wall face x = 0.001
    const wallMarkMat = new THREE.MeshBasicMaterial({
      color: isDark ? 0x465c70 : 0x677e94,
      transparent: true,
      opacity: 0.72,
      side: THREE.DoubleSide,
      depthWrite: false,
    })
    const tCrossHorizGeom = new THREE.PlaneGeometry(0.50, 0.056)
    tCrossHorizGeom.rotateY(Math.PI / 2)
    const tCrossHorizMesh = new THREE.Mesh(tCrossHorizGeom, wallMarkMat)
    tCrossHorizMesh.position.set(0.001, -0.28, 0)
    tCrossHorizMesh.renderOrder = 2
    wallGroup.add(tCrossHorizMesh)

    const tCrossVertGeom = new THREE.PlaneGeometry(0.056, 0.72)
    tCrossVertGeom.rotateY(Math.PI / 2)
    const tCrossVertMesh = new THREE.Mesh(tCrossVertGeom, wallMarkMat)
    tCrossVertMesh.position.set(0.001, -0.64, 0)
    tCrossVertMesh.renderOrder = 2
    wallGroup.add(tCrossVertMesh)

    // Architectural tile & overflow gutter hairlines on x = 0.002
    const wallLineVerts: number[] = [
      0.002, 0.0, -1.10, 0.002, 0.0, 1.10,       // Waterline gutter lip
      0.002, 0.18, -1.10, 0.002, 0.18, 1.10,     // Deck coping top edge
      0.002, -1.52, -1.10, 0.002, 0.18, -1.10,   // Near/far vertical frame hairlines
      0.002, -1.52, 1.10, 0.002, 0.18, 1.10,
    ]
    for (let yTile = -0.25; yTile >= -1.26; yTile -= 0.25) {
      wallLineVerts.push(0.002, yTile, -1.08, 0.002, yTile, 1.08)
    }
    for (let zTile = -0.75; zTile <= 0.76; zTile += 0.50) {
      wallLineVerts.push(0.002, -1.50, zTile, 0.002, 0.16, zTile)
    }
    const wallLineGeom = new THREE.BufferGeometry()
    wallLineGeom.setAttribute('position', new THREE.Float32BufferAttribute(wallLineVerts, 3))
    const wallLineMat = new THREE.LineBasicMaterial({
      color: isDark ? 0x364958 : 0x95aab9,
      transparent: true,
      opacity: isDark ? 0.42 : 0.48,
      depthWrite: false,
    })
    const wallLines = new THREE.LineSegments(wallLineGeom, wallLineMat)
    wallLines.renderOrder = 3
    wallGroup.add(wallLines)

    // 2c. World-Anchored 3D Pool-Floor FINA Center Lane T-Line at y = -1.50 m (z = 0)
    const floorGroup = new THREE.Group()
    scene.add(floorGroup)

    const floorMarkMat = new THREE.MeshBasicMaterial({
      color: isDark ? 0x2f4354 : 0x8aa2b5,
      transparent: true,
      opacity: isDark ? 0.46 : 0.42,
      side: THREE.DoubleSide,
      depthWrite: false,
    })
    // 1.00 m x 0.24 m FINA floor T-crossbar at x = 2.00 m (world-fixed turn cue!)
    const floorTCrossGeom = new THREE.PlaneGeometry(0.24, 1.00)
    floorTCrossGeom.rotateX(-Math.PI / 2)
    const floorTCrossMesh = new THREE.Mesh(floorTCrossGeom, floorMarkMat)
    floorTCrossMesh.position.set(2.00, -1.50, 0)
    floorTCrossMesh.renderOrder = 1
    floorGroup.add(floorTCrossMesh)

    // 0.24 m wide longitudinal center stripe extending x >= 2.00 m under the swimmer
    const floorStripeGeom = new THREE.PlaneGeometry(1.0, 0.24)
    floorStripeGeom.rotateX(-Math.PI / 2)
    const floorStripeMesh = new THREE.Mesh(floorStripeGeom, floorMarkMat)
    floorStripeMesh.position.set(4.5, -1.50, 0)
    floorStripeMesh.renderOrder = 1
    floorGroup.add(floorStripeMesh)

    // 3. Swimmer Root in Right-Handed Three.js Scene Frame via exact M = diag(1, -1, 1) conjugation:
    //    (+X right/away from wall, +Y_scene = -Y_solver UP out of water, +Z_scene = +Z_solver TOWARD pool-deck camera!)
    //    Every bone rotation R_3 = M @ R_s @ M has det(R_3) = +1 (zero L/R mirroring, exact outward normals!).
    const swimmerWorld = new THREE.Group()
    scene.add(swimmerWorld)

    // Shared materials for skeleton & translucent subcutaneous envelope
    const boneMat = new THREE.MeshStandardMaterial({
      color: isDark ? 0x5c616b : 0xd5d2c9,
      roughness: 0.58,
      metalness: 0.06,
    })

    const shellMat = new THREE.MeshPhysicalMaterial({
      color: isDark ? 0x94a3b8 : 0x64748b,
      transparent: true,
      opacity: isDark ? 0.13 : 0.14,
      roughness: 0.38,
      metalness: 0.0,
      clearcoat: 0.25,
      depthWrite: false,
      side: THREE.FrontSide,
    })
    shellMat.customProgramCacheKey = () => 'swim-v5-fresnel-shell-v1'
    shellMat.onBeforeCompile = shader => {
      shader.fragmentShader = shader.fragmentShader.replace(
        '#include <opaque_fragment>',
        `#include <opaque_fragment>
        float rimNdotV = abs(dot(normalize(vNormal), normalize(vViewPosition)));
        float rimShell = 0.42 + 1.55 * pow(clamp(1.0 - rimNdotV, 0.0, 1.0), 2.2);
        gl_FragColor.a = clamp(gl_FragColor.a * rimShell, 0.0, 0.38);`,
      )
    }

    // CapMat & GoggleLensMat for minimalist swim cap & goggles silhouette on head
    const capMat = new THREE.MeshStandardMaterial({
      color: isDark ? 0x2b3038 : 0x47505e,
      roughness: 0.45,
      metalness: 0.08,
    })
    const goggleLensMat = new THREE.MeshPhysicalMaterial({
      color: isDark ? 0x162430 : 0x2a3b4c,
      roughness: 0.18,
      metalness: 0.15,
      clearcoat: 0.65,
    })
    const depthTintDark = new THREE.Color(0x1b3344)
    const depthTintLight = new THREE.Color(0x88a8bf)

    const disposables: { dispose: () => void }[] = [
      waterGeom, waterMat, gridGeom, gridMat, floatGeom, floatMat, laneRopes,
      boneMat, shellMat, capMat, goggleLensMat,
      wallSlabGeom, wallCopingGeom, wallSlabMat, wallMarkMat,
      tCrossHorizGeom, tCrossVertGeom, wallLineGeom, wallLineMat,
      floorMarkMat, floorTCrossGeom, floorStripeGeom,
    ]
    const trackGeom = <T extends THREE.BufferGeometry>(g: T): T => {
      disposables.push(g)
      return g
    }

    // 14 canonical articulated bone nodes
    const pelvisNode = new THREE.Group()
    const midSpineNode = new THREE.Group()
    const thoraxNode = new THREE.Group()
    const headNode = new THREE.Group()
    const uaLNode = new THREE.Group()
    const faLNode = new THREE.Group()
    const uaRNode = new THREE.Group()
    const faRNode = new THREE.Group()
    const thLNode = new THREE.Group()
    const shkLNode = new THREE.Group()
    const ftLNode = new THREE.Group()
    const thRNode = new THREE.Group()
    const shkRNode = new THREE.Group()
    const ftRNode = new THREE.Group()
    // Twist-free acromial shoulder-cap nodes (bridge clavicle/acromion -> humerus without flipping upside-down!)
    const deltoidLNode = new THREE.Group()
    const deltoidRNode = new THREE.Group()

    swimmerWorld.add(
      pelvisNode, midSpineNode, thoraxNode, headNode,
      uaLNode, faLNode, uaRNode, faRNode,
      deltoidLNode, deltoidRNode,
      thLNode, shkLNode, ftLNode, thRNode, shkRNode, ftRNode,
    )

    // Dynamic endpoint-locked bone shafts (unit Y cylinder oriented from joint A -> joint B)
    const unitCylGeom = trackGeom(new THREE.CylinderGeometry(1, 0.82, 1, 12, 1))
    const jointSphereGeom = trackGeom(new THREE.SphereGeometry(1, 12, 10))

    interface EndpointLimb {
      boneMesh: THREE.Mesh
      jA: number
      jB: number
      rBone: number
    }
    const endpointLimbs: EndpointLimb[] = []

    const addEndpointSegment = (jA: number, jB: number, rBone: number) => {
      const bMesh = new THREE.Mesh(unitCylGeom, boneMat)
      bMesh.renderOrder = 1
      swimmerWorld.add(bMesh)
      endpointLimbs.push({ boneMesh: bMesh, jA, jB, rBone })
    }

    // Contoured, joint-overlapping subcutaneous limb envelopes (zero inter-segment cylinder gaps!)
    const uaShellGeom = trackGeom(
      createContouredLimbShell(+1, STD_SEG_FALLBACK.upper_arm, u => {
        const delt = 0.012 * Math.exp(-Math.pow((u - 0.14) / 0.20, 2))
        const biceps = 0.008 * Math.sin(Math.PI * u)
        return [0.039 + delt + biceps - 0.008 * u, 0.038 + delt + 0.005 * Math.sin(Math.PI * u) - 0.006 * u, 0.002 * Math.sin(Math.PI * u)]
      }),
    )
    const faShellGeom = trackGeom(
      createContouredLimbShell(+1, STD_SEG_FALLBACK.forearm, u => {
        const brach = 0.011 * Math.exp(-Math.pow((u - 0.24) / 0.26, 2))
        return [0.025 + brach - 0.006 * u, 0.029 + brach - 0.003 * u, 0.002 * (1 - u)]
      }),
    )
    const thShellGeom = trackGeom(
      createContouredLimbShell(-1, STD_SEG_FALLBACK.thigh, u => {
        const quad = 0.018 * Math.exp(-Math.pow((u - 0.36) / 0.36, 2))
        return [0.052 + quad - 0.012 * u, 0.056 + quad - 0.014 * u, 0.004 * Math.sin(Math.PI * u)]
      }),
    )
    const shkShellGeom = trackGeom(
      createContouredLimbShell(-1, STD_SEG_FALLBACK.shank, u => {
        const calf = 0.018 * Math.exp(-Math.pow((u - 0.28) / 0.24, 2))
        return [0.031 + calf - 0.006 * u, 0.032 + calf - 0.005 * u, -0.005 * Math.exp(-Math.pow((u - 0.30) / 0.25, 2))]
      }),
    )

    // Upper arms, forearms, thighs, shanks (bone shafts + contoured skin silhouettes)
    addEndpointSegment(5, 7, 0.015)   // Humerus L
    addEndpointSegment(6, 8, 0.015)   // Humerus R
    addEndpointSegment(7, 9, 0.013)   // Radius/Ulna L
    addEndpointSegment(8, 10, 0.013)  // Radius/Ulna R
    addEndpointSegment(11, 13, 0.019) // Femur L
    addEndpointSegment(12, 14, 0.019) // Femur R
    addEndpointSegment(13, 15, 0.016) // Tibia/Fibula L
    addEndpointSegment(14, 16, 0.016) // Tibia/Fibula R
    addEndpointSegment(11, 12, 0.014) // Pelvic inter-acetabular bar

    for (const [node, sGeom] of [
      [uaLNode, uaShellGeom],
      [uaRNode, uaShellGeom],
      [faLNode, faShellGeom],
      [faRNode, faShellGeom],
      [thLNode, thShellGeom],
      [thRNode, thShellGeom],
      [shkLNode, shkShellGeom],
      [shkRNode, shkShellGeom],
    ] as const) {
      const m = new THREE.Mesh(sGeom, shellMat)
      m.renderOrder = 4
      node.add(m)
    }

    // Chiral Sculpted Swimmer Hands (concave volar palm + radial thumb + 4 fingers, wrist-pitched via handLNode/handRNode!)
    const handLNode = new THREE.Group()
    const handRNode = new THREE.Group()
    handLNode.position.set(STD_SEG_FALLBACK.forearm, 0, 0)
    handRNode.position.set(STD_SEG_FALLBACK.forearm, 0, 0)
    faLNode.add(handLNode)
    faRNode.add(handRNode)

    const handGeomL = trackGeom(buildChiralSwimmerHandGeom(-1))
    const handGeomR = trackGeom(buildChiralSwimmerHandGeom(+1))
    const handBoneL = new THREE.Mesh(handGeomL, boneMat)
    const handBoneR = new THREE.Mesh(handGeomR, boneMat)
    const handShellL = new THREE.Mesh(handGeomL, shellMat)
    const handShellR = new THREE.Mesh(handGeomR, shellMat)
    handBoneL.renderOrder = 1
    handBoneR.renderOrder = 1
    handShellL.scale.set(1.03, 1.14, 1.06)
    handShellR.scale.set(1.03, 1.14, 1.06)
    handShellL.renderOrder = 4
    handShellR.renderOrder = 4
    handLNode.add(handBoneL, handShellL)
    handRNode.add(handBoneR, handShellR)

    // Chiral Sculpted Anatomical Feet (calcaneus heel + hollowed medial arch + 5-toe forefoot)
    const footGeomL = trackGeom(buildChiralSwimmerFootGeom(-1))
    const footGeomR = trackGeom(buildChiralSwimmerFootGeom(+1))
    const footBoneL = new THREE.Mesh(footGeomL, boneMat)
    const footBoneR = new THREE.Mesh(footGeomR, boneMat)
    const footShellL = new THREE.Mesh(footGeomL, shellMat)
    const footShellR = new THREE.Mesh(footGeomR, shellMat)
    footBoneL.renderOrder = 1
    footBoneR.renderOrder = 1
    footShellL.scale.set(1.03, 1.12, 1.06)
    footShellR.scale.set(1.03, 1.12, 1.06)
    footShellL.renderOrder = 4
    footShellR.renderOrder = 4
    ftLNode.add(footBoneL, footShellL)
    ftRNode.add(footBoneR, footShellR)

    // Joint condyle spheres (shoulders, elbows, wrists, hips, knees, ankles)
    const condyleJoints: { idx: number; r: number }[] = [
      { idx: 5, r: 0.024 }, { idx: 6, r: 0.024 },
      { idx: 7, r: 0.020 }, { idx: 8, r: 0.020 },
      { idx: 9, r: 0.015 }, { idx: 10, r: 0.015 },
      { idx: 11, r: 0.026 }, { idx: 12, r: 0.026 },
      { idx: 13, r: 0.024 }, { idx: 14, r: 0.024 },
      { idx: 15, r: 0.018 }, { idx: 16, r: 0.018 },
    ]
    const condyleMeshes = condyleJoints.map(({ r }) => {
      const m = new THREE.Mesh(jointSphereGeom, boneMat)
      m.scale.setScalar(r)
      m.renderOrder = 1
      swimmerWorld.add(m)
      return m
    })

    // Anatomical Cranium + Swim Cap + Subtle Torso Ribcage & Pelvis Skeleton
    const skullGeom = trackGeom(new THREE.SphereGeometry(1, 20, 16))
    const skullMesh = new THREE.Mesh(skullGeom, boneMat)
    skullMesh.position.set(STD_SEG_FALLBACK.sh_to_head, -0.008, 0)
    skullMesh.scale.set(0.106, 0.092, 0.078)
    skullMesh.renderOrder = 1
    headNode.add(skullMesh)

    const capGeom = trackGeom(new THREE.SphereGeometry(1, 20, 14, 0, Math.PI * 2, 0, Math.PI * 0.56))
    const capMesh = new THREE.Mesh(capGeom, capMat)
    capMesh.position.set(STD_SEG_FALLBACK.sh_to_head + 0.006, 0.005, 0)
    capMesh.rotation.z = -Math.PI * 0.22
    capMesh.scale.set(0.109, 0.096, 0.081)
    capMesh.renderOrder = 2
    headNode.add(capMesh)

    // Minimalist low-profile racing goggles (makes 1-in-3 bilateral head-turn breaths crisp & legible!)
    const goggleLensL = new THREE.Mesh(skullGeom, goggleLensMat)
    goggleLensL.position.set(STD_SEG_FALLBACK.sh_to_head + 0.033, -0.056, -0.032)
    goggleLensL.scale.set(0.016, 0.014, 0.022)
    goggleLensL.renderOrder = 3
    const goggleLensR = new THREE.Mesh(skullGeom, goggleLensMat)
    goggleLensR.position.set(STD_SEG_FALLBACK.sh_to_head + 0.033, -0.056, 0.032)
    goggleLensR.scale.set(0.016, 0.014, 0.022)
    goggleLensR.renderOrder = 3
    const goggleBridge = new THREE.Mesh(unitCylGeom, capMat)
    goggleBridge.position.set(STD_SEG_FALLBACK.sh_to_head + 0.042, -0.056, 0)
    goggleBridge.rotation.x = Math.PI / 2
    goggleBridge.scale.set(0.004, 0.026, 0.004)
    goggleBridge.renderOrder = 3
    const strapGeom = trackGeom(new THREE.TorusGeometry(1, 0.032, 8, 24))
    const goggleStrap = new THREE.Mesh(strapGeom, capMat)
    goggleStrap.position.set(STD_SEG_FALLBACK.sh_to_head + 0.002, -0.018, 0)
    goggleStrap.rotation.x = Math.PI / 2
    goggleStrap.rotation.y = 0.34
    goggleStrap.scale.set(0.108, 0.082, 0.095)
    goggleStrap.renderOrder = 3
    headNode.add(goggleLensL, goggleLensR, goggleBridge, goggleStrap)

    const headShell = new THREE.Mesh(skullGeom, shellMat)
    headShell.position.set(STD_SEG_FALLBACK.sh_to_head, -0.012, 0)
    headShell.scale.set(0.114, 0.100, 0.084)
    headShell.renderOrder = 4
    headNode.add(headShell)

    // Cervical neck cylinder inside headNode (0 -> sh_to_head * 0.62)
    const neckBone = new THREE.Mesh(unitCylGeom, boneMat)
    neckBone.position.set(0.068, 0.006, 0)
    neckBone.rotation.z = -Math.PI / 2
    neckBone.scale.set(0.016, 0.135, 0.016)
    neckBone.renderOrder = 1
    headNode.add(neckBone)

    const neckShell = new THREE.Mesh(unitCylGeom, shellMat)
    neckShell.position.set(0.068, 0, 0)
    neckShell.rotation.z = Math.PI / 2
    neckShell.scale.set(0.046, 0.13, 0.048)
    neckShell.renderOrder = 4
    headNode.add(neckShell)

    // 1-Draw-Call Anatomical Thoracic Ribcage (Sternum + 10 Costal Rib Pairs + S-Clavicles + Scapulae)
    const ribCageMat = new THREE.MeshStandardMaterial({
      color: isDark ? 0x626875 : 0xd5d2c9,
      roughness: 0.54,
      metalness: 0.06,
      transparent: true,
      opacity: isDark ? 0.56 : 0.62,
      depthWrite: false,
    })
    disposables.push(ribCageMat)

    const thoracicSkelGeom = trackGeom(buildThoracicSkeletonGeometry())
    const ribCoreBone = new THREE.Mesh(thoracicSkelGeom, ribCageMat)
    ribCoreBone.renderOrder = 1
    thoraxNode.add(ribCoreBone)

    const ribBasketGeom = trackGeom(
      createSculptedBellyGeometry({
        uSteps: 18,
        vSteps: 22,
        spine: u => [0.02 - u * 0.31, 0.003, 0],
        radii: u => [
          0.084 * (0.74 + 0.34 * Math.sin(Math.PI * Math.min(1, u * 1.12))),
          0.162 * (0.80 + 0.24 * Math.sin(Math.PI * Math.min(1, u * 1.08))),
        ],
      }),
    )
    const thoraxShell = new THREE.Mesh(ribBasketGeom, shellMat)
    thoraxShell.renderOrder = 4
    thoraxNode.add(thoraxShell)

    // Continuous Lumbar-Abdominal Torso Bridge on midSpineNode (closes the ~18 cm ribcage-to-pelvis waist gap!)
    const midSpineShellGeom = trackGeom(
      createSculptedBellyGeometry({
        uSteps: 16,
        vSteps: 20,
        spine: u => [-0.21 + u * 0.42, 0.002 * Math.sin(Math.PI * u), 0],
        radii: u => {
          const waistTaper = 1 - 0.08 * Math.sin(Math.PI * u)
          return [0.076 * waistTaper, 0.144 * (0.94 + 0.08 * u) * waistTaper]
        },
      }),
    )
    const midSpineShell = new THREE.Mesh(midSpineShellGeom, shellMat)
    midSpineShell.renderOrder = 4
    midSpineNode.add(midSpineShell)

    // Segmented spine vertebrae (10 discs interpolated along pelvis -> mid -> sh_mid)
    const vertebraeMeshes = Array.from({ length: 10 }, () => {
      const v = new THREE.Mesh(jointSphereGeom, boneMat)
      v.scale.set(0.017, 0.020, 0.024)
      v.renderOrder = 1
      swimmerWorld.add(v)
      return v
    })

    // Pelvic iliac ring on pelvisNode
    const pelvisBoneGeom = trackGeom(
      createSculptedBellyGeometry({
        uSteps: 12,
        vSteps: 18,
        spine: u => [-0.05 + u * 0.13, -0.004, 0],
        radii: u => [0.062 * (0.8 + 0.2 * Math.sin(Math.PI * u)), 0.128 * (0.75 + 0.3 * u)],
      }),
    )
    const pelvisBoneMesh = new THREE.Mesh(pelvisBoneGeom, boneMat)
    pelvisBoneMesh.scale.set(0.92, 0.82, 0.88)
    pelvisBoneMesh.renderOrder = 1
    pelvisNode.add(pelvisBoneMesh)

    const pelvisShell = new THREE.Mesh(pelvisBoneGeom, shellMat)
    pelvisShell.scale.set(1.12, 1.15, 1.14)
    pelvisShell.renderOrder = 4
    pelvisNode.add(pelvisShell)

    // ========================================================================
    // 4. TWENTY (10 x L/R) SCULPTED 3D ANATOMICAL MUSCLE VOLUMES (1-to-1 SWM5)
    // ========================================================================
    const muscleMeshes: MuscleMeshEntry[] = []
    const raycastTargets: THREE.Mesh[] = []

    const registerMusclePair = (
      groupId: MuscleGroupIdV5,
      pairBaseIdx: number, // 0, 2, 4, ..., 18
      parentL: THREE.Object3D,
      parentR: THREE.Object3D,
      shaderCfg: {
        tendonProx: number
        tendonDist: number
        pennation: number
        striationFreq: number
        intersections?: number
        secondaryBaseIdx?: number
        secondaryWeight?: number
      },
      buildSideGeom: (sideSign: -1 | 1) => THREE.BufferGeometry,
    ) => {
      const sides: readonly [
        { side: 'L'; sign: -1; parent: THREE.Object3D; idx: number; secIdx?: number },
        { side: 'R'; sign: 1; parent: THREE.Object3D; idx: number; secIdx?: number },
      ] = [
        {
          side: 'L',
          sign: -1,
          parent: parentL,
          idx: pairBaseIdx,
          secIdx: shaderCfg.secondaryBaseIdx !== undefined ? shaderCfg.secondaryBaseIdx : undefined,
        },
        {
          side: 'R',
          sign: 1,
          parent: parentR,
          idx: pairBaseIdx + 1,
          secIdx: shaderCfg.secondaryBaseIdx !== undefined ? shaderCfg.secondaryBaseIdx + 1 : undefined,
        },
      ]
      for (const s of sides) {
        const geom = trackGeom(buildSideGeom(s.sign))
        const { mat, uniforms } = createAnatomicalMuscleMaterial({
          tendonProx: shaderCfg.tendonProx,
          tendonDist: shaderCfg.tendonDist,
          pennation: shaderCfg.pennation,
          striationFreq: shaderCfg.striationFreq,
          intersections: shaderCfg.intersections,
          isDark,
        })
        disposables.push(mat)
        const mesh = new THREE.Mesh(geom, mat)
        mesh.renderOrder = 2
        mesh.userData = { groupId, side: s.side, pairIndex: s.idx }
        s.parent.add(mesh)
        muscleMeshes.push({
          mesh,
          uniforms,
          groupId,
          side: s.side,
          pairIndex: s.idx,
          secondaryIndex: s.secIdx,
          secondaryWeight: shaderCfg.secondaryWeight,
          baseScaleY: 1,
          baseScaleZ: 1,
        })
        raycastTargets.push(mesh)
      }
    }

    // (1) Latissimus dorsi & Teres major — thoracolumbar fascia origin sweeping into thick axillary fold
    registerMusclePair(
      'lats',
      0,
      thoraxNode,
      thoraxNode,
      { tendonProx: 0.24, tendonDist: 0.14, pennation: 0.22, striationFreq: 18 },
      s =>
        createSculptedFanGeometry({
          uSteps: 20,
          wSteps: 16,
          evalSurface: (u, w) => {
            const x = -0.315 + u * 0.30 + w * 0.038 * (1 - u)
            const zSpan = (1 - 0.70 * u) * 0.072
            const zCenter = s * (0.044 + 0.132 * Math.pow(u, 0.80))
            const z = zCenter + s * w * zSpan
            const latWrap = Math.min(1, Math.abs(z) / 0.168)
            const y = -0.078 + 0.055 * Math.pow(latWrap, 1.65)
            const nx = -0.08
            const ny = -Math.cos(latWrap * 0.95)
            const nz = s * Math.sin(latWrap * 0.95)
            const nLen = Math.hypot(nx, ny, nz) || 1
            // Distinct superior teres-major ridge + radiating lat fascicles
            const teresRidge = 1 + 0.14 * Math.exp(-Math.pow((w - 0.58) / 0.28, 2)) * u
            const striation = (1 + 0.06 * Math.cos(w * Math.PI * 4)) * teresRidge
            const halfThick = (0.011 + 0.010 * Math.sin(Math.PI * Math.pow(u, 0.85))) * (1 - 0.52 * w * w) * striation
            return { pos: [x, y, z], normal: [nx / nLen, ny / nLen, nz / nLen], halfThick }
          },
        }),
    )

    // (1b) Infraspinatus, Teres Minor & Teres Major — scapular rotator-cuff fan stabilizing EVF catch
    registerMusclePair(
      'lats',
      0,
      thoraxNode,
      thoraxNode,
      {
        tendonProx: 0.12,
        tendonDist: 0.18,
        pennation: 0.28,
        striationFreq: 16,
        secondaryBaseIdx: 4,
        secondaryWeight: 0.38,
      },
      s =>
        createSculptedFanGeometry({
          uSteps: 14,
          wSteps: 12,
          evalSurface: (u, w) => {
            const x = -0.095 + 0.065 * u + w * 0.042 * (1 - 0.65 * u)
            const z = s * (0.058 + u * 0.125)
            const lat = Math.min(1, Math.abs(z) / 0.175)
            const y = -0.078 + 0.032 * Math.pow(lat, 1.5)
            const twoBelly = 1 + 0.14 * Math.cos(w * Math.PI * 2)
            const halfThick = 0.011 * Math.sin(Math.PI * (0.14 + 0.78 * u)) * (1 - 0.44 * w * w) * twoBelly
            return { pos: [x, y, z], normal: [-0.06, -0.92, s * 0.38], halfThick }
          },
        }),
    )

    // (2) Pectoralis major — distinct clavicular & sternocostal heads converging to humeral crest tendon
    registerMusclePair(
      'pecs',
      2,
      thoraxNode,
      thoraxNode,
      { tendonProx: 0.09, tendonDist: 0.17, pennation: 0.26, striationFreq: 16 },
      s =>
        createSculptedFanGeometry({
          uSteps: 18,
          wSteps: 16,
          evalSurface: (u, w) => {
            const xCenter = -0.106 + 0.084 * u
            const xBreadth = (1 - 0.68 * u) * 0.076
            const x = xCenter + w * xBreadth
            const z = s * (0.018 + u * 0.164)
            const latCurve = Math.min(1, Math.abs(z) / 0.178)
            const y = 0.076 - 0.035 * Math.pow(latCurve, 1.62)
            const ny = Math.cos(latCurve * 0.72)
            const nz = s * Math.sin(latCurve * 0.72)
            // Clavicular-sternocostal sulcus at w ~ +0.28
            const cleft = 1 - 0.14 * Math.exp(-Math.pow((w - 0.28) / 0.16, 2)) * (1 - 0.6 * u)
            const halfThick = (0.016 + 0.008 * Math.sin(Math.PI * (0.15 + 0.75 * u))) * (1 - 0.48 * w * w) * cleft
            return { pos: [x, y, z], normal: [0.05, ny, nz], halfThick }
          },
        }),
    )

    // (2b) Serratus anterior — 5 interdigitating sawtooth slips wrapping anterolateral ribs 2..7 under axilla
    registerMusclePair(
      'pecs',
      2,
      thoraxNode,
      thoraxNode,
      {
        tendonProx: 0.08,
        tendonDist: 0.12,
        pennation: 0.32,
        striationFreq: 22,
        secondaryBaseIdx: 4,
        secondaryWeight: 0.42,
      },
      s =>
        createSculptedFanGeometry({
          uSteps: 14,
          wSteps: 16,
          evalSurface: (u, w) => {
            const x = -0.145 + 0.075 * u + w * 0.065 * (1 - 0.35 * u)
            const angle = 0.62 + 0.68 * u
            const z = s * 0.144 * Math.sin(angle)
            const y = 0.068 * Math.cos(angle)
            const digitations = 1 + 0.24 * Math.cos(w * Math.PI * 5) * (1 - u)
            const halfThick = 0.0085 * Math.sin(Math.PI * (0.12 + 0.80 * u)) * (1 - 0.38 * w * w) * digitations
            return { pos: [x, y, z], normal: [0, Math.cos(angle), s * Math.sin(angle)], halfThick }
          },
        }),
    )

    // (3b) Trapezius (Upper, Middle & Lower diamond sheet + Rhomboids) — bridges neck/occiput to acromion & T12
    registerMusclePair(
      'deltoids',
      4,
      thoraxNode,
      thoraxNode,
      {
        tendonProx: 0.16,
        tendonDist: 0.14,
        pennation: 0.24,
        striationFreq: 18,
        secondaryBaseIdx: 0,
        secondaryWeight: 0.35,
      },
      s =>
        createSculptedFanGeometry({
          uSteps: 18,
          wSteps: 16,
          evalSurface: (u, w) => {
            const xOrigin = -0.10 + w * 0.155
            const xApex = 0.002 + w * 0.022
            const x = xOrigin * (1 - u) + xApex * u
            const z = s * (0.014 + u * 0.166 * (1 - 0.22 * w * w))
            const lat = Math.min(1, Math.abs(z) / 0.175)
            const y = -0.076 + 0.048 * Math.pow(lat, 1.8) + 0.024 * Math.max(0, w) * (1 - 0.5 * u)
            const cervicalAponeurosis = 1 - 0.16 * Math.exp(-Math.pow((w - 0.25) / 0.22, 2)) * (1 - u)
            const halfThick = 0.0105 * Math.sin(Math.PI * (0.12 + 0.80 * u)) * (1 - 0.45 * w * w) * cervicalAponeurosis
            return { pos: [x, y, z], normal: [0.06, -0.94, s * 0.32], halfThick }
          },
        }),
    )

    // (3) Deltoids — multipennate anterior, acromial & posterior 3-head shoulder cap (twist-free acromial frame)
    registerMusclePair(
      'deltoids',
      4,
      deltoidLNode,
      deltoidRNode,
      { tendonProx: 0.10, tendonDist: 0.18, pennation: 0.42, striationFreq: 15 },
      s =>
        createSculptedFanGeometry({
          uSteps: 18,
          wSteps: 16,
          evalSurface: (u, w) => {
            const x = -0.032 + u * 0.178
            const wrapAngle = w * 1.22 * (1 - 0.40 * u)
            const rCap = 0.050 * (1 - 0.44 * u * u)
            const y = Math.sin(wrapAngle) * rCap
            const z = s * (0.012 + Math.cos(wrapAngle) * rCap)
            const threeHeads = 1 + 0.15 * Math.cos(w * Math.PI * 2)
            const halfThick = 0.016 * Math.sin(Math.PI * (0.12 + 0.82 * u)) * (1 - 0.42 * w * w) * threeHeads
            return {
              pos: [x, y, z],
              normal: [-0.08 * u, Math.sin(wrapAngle), s * Math.cos(wrapAngle)],
              halfThick,
            }
          },
        }),
    )

    // (4) Biceps brachii — parallel fusiform long & short heads with longitudinal cleft + distal tendon
    registerMusclePair(
      'biceps',
      6,
      uaLNode,
      uaRNode,
      { tendonProx: 0.14, tendonDist: 0.20, pennation: 0.04, striationFreq: 20 },
      s =>
        createSculptedBellyGeometry({
          uSteps: 24,
          vSteps: 20,
          spine: u => [0.038 + u * 0.252, 0.025 + 0.009 * Math.sin(Math.PI * u), s * 0.003],
          radii: u => {
            const belly = Math.exp(-Math.pow((u - 0.53) / 0.31, 2))
            return [0.012 + 0.017 * belly, 0.015 + 0.019 * belly]
          },
          lobeMod: (u, th) => {
            const twoHeadSulcus = 1 - 0.12 * Math.exp(-Math.pow(Math.sin(th), 2) / 0.14) * Math.sin(Math.PI * u)
            return twoHeadSulcus
          },
        }),
    )

    // (4b) Synergistic Forearm Flexors & Brachioradialis (EVF catch wrist/paddle anchor, linked to biceps + pecs)
    registerMusclePair(
      'biceps',
      6,
      faLNode,
      faRNode,
      {
        tendonProx: 0.08,
        tendonDist: 0.34,
        pennation: 0.18,
        striationFreq: 16,
        secondaryBaseIdx: 2,
        secondaryWeight: 0.30,
      },
      s =>
        createSculptedBellyGeometry({
          uSteps: 20,
          vSteps: 16,
          spine: u => [0.012 + u * 0.236, 0.014 * (1 - 0.62 * u), -s * 0.004 * (1 - u)],
          radii: u => {
            const brBelly = Math.exp(-Math.pow((u - 0.28) / 0.26, 2))
            return [0.008 + 0.015 * brBelly, 0.010 + 0.017 * brBelly]
          },
          lobeMod: (u, th) => (u < 0.62 ? 1 + 0.07 * Math.cos(2 * th) : 1),
        }),
    )

    // (5) Triceps brachii — 3-head lateral/long/medial horseshoe framing flat olecranon tendon sheet
    registerMusclePair(
      'triceps',
      8,
      uaLNode,
      uaRNode,
      { tendonProx: 0.11, tendonDist: 0.28, pennation: 0.30, striationFreq: 18 },
      s =>
        createSculptedBellyGeometry({
          uSteps: 24,
          vSteps: 20,
          spine: u => [0.030 + u * 0.264, -0.025 - 0.008 * Math.sin(Math.PI * u * 0.82), -s * 0.002],
          radii: u => {
            const horseshoe = Math.exp(-Math.pow((u - 0.40) / 0.28, 2))
            return [0.011 + 0.018 * horseshoe, 0.017 + 0.020 * horseshoe]
          },
          lobeMod: (u, th) => (u < 0.66 ? 1 + 0.13 * Math.cos(2 * th) : 1 - 0.15 * Math.abs(Math.cos(th))),
        }),
    )

    // (5b) Synergistic Forearm Extensors (wrist stabilization during recovery & entry, linked to triceps + deltoids)
    registerMusclePair(
      'triceps',
      8,
      faLNode,
      faRNode,
      {
        tendonProx: 0.08,
        tendonDist: 0.36,
        pennation: 0.16,
        striationFreq: 16,
        secondaryBaseIdx: 4,
        secondaryWeight: 0.35,
      },
      s =>
        createSculptedBellyGeometry({
          uSteps: 20,
          vSteps: 16,
          spine: u => [0.014 + u * 0.232, -0.013 * (1 - 0.60 * u), s * 0.005 * (1 - u)],
          radii: u => {
            const extBelly = Math.exp(-Math.pow((u - 0.30) / 0.25, 2))
            return [0.007 + 0.012 * extBelly, 0.009 + 0.014 * extBelly]
          },
        }),
    )

    // (6) Core & obliques — metameric Rectus abdominis (with tendinous intersections) + diagonal External obliques
    registerMusclePair(
      'core',
      10,
      midSpineNode,
      midSpineNode,
      { tendonProx: 0.08, tendonDist: 0.08, pennation: 0.34, striationFreq: 14, intersections: 3 },
      s =>
        createSculptedFanGeometry({
          uSteps: 24,
          wSteps: 16,
          evalSurface: (u, w) => {
            const x = -0.168 + u * 0.336
            const tLat = (w + 1) * 0.5
            const z = s * (0.010 + tLat * 0.122)
            const wrap = Math.min(1, tLat * 0.95)
            const y = 0.068 * Math.cos(wrap * 1.12)
            const rectusSeg = (1 - tLat) * 0.19 * Math.cos(u * Math.PI * 6)
            const halfThick = (0.014 - 0.003 * tLat) * (1 + rectusSeg) * (1 - 0.36 * w * w)
            return {
              pos: [x, y, z],
              normal: [0, Math.cos(wrap * 1.12), s * Math.sin(wrap * 1.12)],
              halfThick,
            }
          },
        }),
    )

    // (6b) Erector spinae (Iliocostalis & Longissimus dorsal paraspinal columns)
    registerMusclePair(
      'core',
      10,
      midSpineNode,
      midSpineNode,
      {
        tendonProx: 0.18,
        tendonDist: 0.12,
        pennation: 0.16,
        striationFreq: 16,
        secondaryBaseIdx: 12,
        secondaryWeight: 0.42,
      },
      s =>
        createSculptedBellyGeometry({
          uSteps: 20,
          vSteps: 14,
          spine: u => [-0.185 + u * 0.37, -0.056 - 0.006 * Math.sin(Math.PI * u), s * 0.032],
          radii: u => {
            const col = 0.65 + 0.35 * Math.sin(Math.PI * u)
            return [0.014 * col, 0.022 * col]
          },
        }),
    )

    // (6c) Sternocleidomastoid & Splenius capitis — cervical breath-rotation straps on headNode
    registerMusclePair(
      'core',
      10,
      headNode,
      headNode,
      {
        tendonProx: 0.14,
        tendonDist: 0.14,
        pennation: 0.10,
        striationFreq: 14,
        secondaryBaseIdx: 4,
        secondaryWeight: 0.30,
      },
      s =>
        createSculptedBellyGeometry({
          uSteps: 14,
          vSteps: 12,
          spine: u => [0.006 + u * 0.128, 0.032 * (1 - u) - 0.010 * u, s * (0.022 + 0.028 * u)],
          radii: () => [0.0085, 0.0115],
        }),
    )

    // (7) Gluteus maximus & medius — coarse-fascicle pelvic extensor sweeping into iliotibial aponeurosis
    registerMusclePair(
      'glutes',
      12,
      pelvisNode,
      pelvisNode,
      { tendonProx: 0.12, tendonDist: 0.20, pennation: 0.18, striationFreq: 14 },
      s =>
        createSculptedFanGeometry({
          uSteps: 18,
          wSteps: 16,
          evalSurface: (u, w) => {
            const x = 0.068 - u * 0.182 + w * 0.026 * (1 - u)
            const z = s * (0.022 + u * 0.090 + w * 0.050 * (1 - 0.35 * u))
            const lat = Math.min(1, Math.abs(z) / 0.138)
            const dome = Math.sin(Math.PI * u) * (1 - 0.32 * w * w)
            const y = -0.058 - 0.026 * dome + 0.030 * Math.pow(lat, 1.55)
            const halfThick = (0.019 + 0.013 * dome) * (1 - 0.42 * w * w)
            return {
              pos: [x, y, z],
              normal: [-0.14, -Math.cos(lat * 0.8), s * Math.sin(lat * 0.8)],
              halfThick,
            }
          },
        }),
    )

    // (7b) Tensor fasciae latae (TFL) & pearlescent lateral Iliotibial (IT) tract along lateral thigh
    registerMusclePair(
      'glutes',
      12,
      thLNode,
      thRNode,
      {
        tendonProx: 0.08,
        tendonDist: 0.66, // long collagenous lateral IT band sweeping down to Gerdy's tubercle!
        pennation: 0.18,
        striationFreq: 14,
        secondaryBaseIdx: 14,
        secondaryWeight: 0.36,
      },
      s =>
        createSculptedBellyGeometry({
          uSteps: 20,
          vSteps: 14,
          spine: u => [0.018 - u * 0.402, 0.010 * (1 - 0.7 * u), s * (0.052 - 0.010 * u)],
          radii: u => {
            const tfl = Math.exp(-Math.pow((u - 0.18) / 0.18, 2))
            return [0.010 + 0.012 * tfl, 0.006 + 0.010 * tfl]
          },
        }),
    )

    // (8) Quadriceps — distinct 3-belly sculpting: central Rectus femoris + sweeping Vastus lateralis + medial VMO teardrop
    registerMusclePair(
      'quads',
      14,
      thLNode,
      thRNode,
      { tendonProx: 0.10, tendonDist: 0.17, pennation: 0.38, striationFreq: 22 },
      s =>
        createSculptedBellyGeometry({
          uSteps: 26,
          vSteps: 22,
          spine: u => [-0.022 - u * 0.378, 0.034 + 0.012 * Math.sin(Math.PI * u), s * 0.004],
          radii: u => {
            const rfBelly = Math.exp(-Math.pow((u - 0.44) / 0.34, 2))
            const vmoDistal = 0.36 * Math.exp(-Math.pow((u - 0.75) / 0.14, 2))
            return [0.017 + 0.025 * (rfBelly + vmoDistal), 0.027 + 0.028 * (rfBelly + vmoDistal)]
          },
          lobeMod: (u, th) => {
            const threeHeads = 1 + 0.16 * Math.cos(3 * th - s * 0.22) * Math.sin(Math.PI * u)
            return threeHeads
          },
        }),
    )

    // (9b) Hip Adductors (Adductor magnus, longus & gracilis) — medial thigh belly closing inner-thigh silhouette
    registerMusclePair(
      'hamstrings',
      16,
      thLNode,
      thRNode,
      {
        tendonProx: 0.12,
        tendonDist: 0.24,
        pennation: 0.22,
        striationFreq: 16,
        secondaryBaseIdx: 12,
        secondaryWeight: 0.38,
      },
      s =>
        createSculptedBellyGeometry({
          uSteps: 20,
          vSteps: 14,
          spine: u => [-0.018 - u * 0.340, -0.004, -s * (0.032 - 0.012 * u)],
          radii: u => {
            const addProx = Math.exp(-Math.pow((u - 0.30) / 0.28, 2))
            return [0.013 + 0.018 * addProx, 0.012 + 0.017 * addProx]
          },
        }),
    )

    // (9) Hamstrings — divided lateral Biceps femoris & medial Semitendinosus bellies
    registerMusclePair(
      'hamstrings',
      16,
      thLNode,
      thRNode,
      { tendonProx: 0.14, tendonDist: 0.20, pennation: 0.20, striationFreq: 18 },
      s =>
        createSculptedBellyGeometry({
          uSteps: 24,
          vSteps: 18,
          spine: u => [-0.044 - u * 0.354, -0.031 - 0.009 * Math.sin(Math.PI * u), -s * 0.002],
          radii: u => {
            const belly = Math.exp(-Math.pow((u - 0.48) / 0.32, 2))
            return [0.014 + 0.020 * belly, 0.021 + 0.023 * belly]
          },
          lobeMod: (u, th) => 1 + 0.11 * Math.cos(2 * th) * Math.sin(Math.PI * u),
        }),
    )

    // (10) Calves — asymmetrical Medial & Lateral Gastrocnemius twin heads + Soleus + long Achilles tendon
    registerMusclePair(
      'calves',
      18,
      shkLNode,
      shkRNode,
      { tendonProx: 0.08, tendonDist: 0.36, pennation: 0.36, striationFreq: 18 },
      s =>
        createSculptedBellyGeometry({
          uSteps: 26,
          vSteps: 20,
          spine: u => [-0.020 - u * 0.372, -0.021 - 0.014 * Math.exp(-Math.pow((u - 0.31) / 0.22, 2)), 0],
          radii: u => {
            const gastroc = Math.exp(-Math.pow((u - 0.29) / 0.21, 2))
            const soleus = 0.46 * Math.exp(-Math.pow((u - 0.50) / 0.22, 2))
            return [0.008 + 0.023 * (gastroc + soleus), 0.009 + 0.028 * (gastroc + soleus)]
          },
          lobeMod: (u, th) =>
            u < 0.58 ? 1 + 0.14 * Math.cos(2 * th - s * 0.18) : 1 - 0.12 * Math.cos(2 * th),
        }),
    )

    // (10b) Synergistic Tibialis Anterior (anterolateral shin stabilizer during kick & wall plant)
    registerMusclePair(
      'calves',
      18,
      shkLNode,
      shkRNode,
      {
        tendonProx: 0.08,
        tendonDist: 0.32,
        pennation: 0.22,
        striationFreq: 14,
        secondaryBaseIdx: 14,
        secondaryWeight: 0.42,
      },
      s =>
        createSculptedBellyGeometry({
          uSteps: 20,
          vSteps: 14,
          spine: u => [-0.028 - u * 0.338, 0.016 * (1 - 0.55 * u), s * 0.009 * (1 - 0.4 * u)],
          radii: u => {
            const tibBelly = Math.exp(-Math.pow((u - 0.34) / 0.27, 2))
            return [0.007 + 0.011 * tibBelly, 0.008 + 0.012 * tibBelly]
          },
        }),
    )

    // (11) 3D Anatomical Heart (Cardiac Myocardium) inside translucent ribcage (left mediastinum -> apex cordis)
    const heartGeom = trackGeom(
      createSculptedBellyGeometry({
        uSteps: 24,
        vSteps: 22,
        spine: u => [-0.068 - u * 0.104, 0.016 + u * 0.028, -0.006 - u * 0.032],
        radii: u => {
          const ventFullness = Math.exp(-Math.pow((u - 0.38) / 0.34, 2))
          const atrialBase = 0.35 * Math.exp(-Math.pow((u - 0.14) / 0.14, 2))
          return [
            0.012 + 0.025 * (ventFullness + atrialBase) * (1 - 0.32 * u),
            0.014 + 0.029 * (ventFullness + atrialBase) * (1 - 0.28 * u),
          ]
        },
        lobeMod: (u, th) => {
          // Anterior/posterior interventricular sulcus dividing left and right ventricles
          const ivSulcus = 1 - 0.11 * Math.exp(-Math.pow(Math.sin(th - 0.35), 2) / 0.12) * Math.sin(Math.PI * u)
          return ivSulcus
        },
      }),
    )
    const { mat: heartMat, uniforms: heartUniforms } = createAnatomicalMuscleMaterial({
      tendonProx: 0.15, // fibrous valve ring & aortic/pulmonary root
      tendonDist: 0.02, // muscular left-ventricular apex
      pennation: 0.58,  // helical myocardial fiber sheets
      striationFreq: 18,
      isDark,
    })
    disposables.push(heartMat)
    const heartMesh = new THREE.Mesh(heartGeom, heartMat)
    heartMesh.renderOrder = 3
    heartMesh.userData = { groupId: 'heart' as SpotlightTargetIdV5 }
    thoraxNode.add(heartMesh)
    if (!propsRef.current.comparisonMode) raycastTargets.push(heartMesh)

    // ========================================================================
    // 5. ORBIT, ZOOM, RESET & RAYCAST INTERACTION (PointerEvents + Wheel)
    // ========================================================================
    let azimuth = DEFAULT_ORBIT.azimuth
    let elevation = DEFAULT_ORBIT.elevation
    let distance = DEFAULT_ORBIT.distance
    const camTarget = new THREE.Vector3(0, 0, 0)
    let smoothedPelvisX = 0
    let smoothedPelvisZ = 0
    let previousX = 0, previousZ = 0
    let initializedTarget = false

    const activePointers = new Map<number, { x: number; y: number }>()
    let pointerDownPos: { x: number; y: number } | null = null
    let lastPinchDist: number | null = null
    let pendingHoverClient: { x: number; y: number } | null = null
    let hoverDirty = false
    let lastRaycastPerf = 0
    let localHovered: SpotlightTargetIdV5 | null = null

    const unsubSpotlight = spotlightStoreV5.subscribe(() => {
      needsRenderRef.current = true
    })

    const raycaster = new THREE.Raycaster()
    const ndc = new THREE.Vector2()

    const pickMuscleAtClient = (clientX: number, clientY: number): SpotlightTargetIdV5 | null => {
      const rect = renderer.domElement.getBoundingClientRect()
      if (rect.width < 4 || rect.height < 4) return null
      ndc.x = ((clientX - rect.left) / rect.width) * 2 - 1
      ndc.y = -((clientY - rect.top) / rect.height) * 2 + 1
      raycaster.setFromCamera(ndc, camera)
      const hits = raycaster.intersectObjects(raycastTargets, false)
      if (!hits.length) return null
      return (hits[0].object.userData?.groupId as SpotlightTargetIdV5 | undefined) ?? null
    }

    const dom = renderer.domElement
    dom.addEventListener('webglcontextlost', reportUnavailable)

    const onPointerDown = (e: PointerEvent) => {
      dom.setPointerCapture(e.pointerId)
      activePointers.set(e.pointerId, { x: e.clientX, y: e.clientY })
      if (activePointers.size === 1) {
        pointerDownPos = { x: e.clientX, y: e.clientY }
        setIsDragging(true)
      } else if (activePointers.size === 2) {
        const pts = Array.from(activePointers.values())
        lastPinchDist = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y)
      }
      needsRenderRef.current = true
    }

    const onPointerMove = (e: PointerEvent) => {
      const prev = activePointers.get(e.pointerId)
      if (prev) {
        const dx = e.clientX - prev.x
        const dy = e.clientY - prev.y
        activePointers.set(e.pointerId, { x: e.clientX, y: e.clientY })

        if (activePointers.size === 1) {
          azimuth -= dx * 0.0075
          elevation = Math.max(-1.28, Math.min(1.38, elevation + dy * 0.0065))
          needsRenderRef.current = true
        } else if (activePointers.size === 2) {
          const pts = Array.from(activePointers.values())
          const d = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y)
          if (lastPinchDist && lastPinchDist > 8) {
            distance = Math.max(1.15, Math.min(4.2, distance * (lastPinchDist / Math.max(8, d))))
            needsRenderRef.current = true
          }
          lastPinchDist = d
        }
        return
      }

      // Coalesce hover coordinates; actual 3D raycast runs at most once per rAF tick!
      pendingHoverClient = { x: e.clientX, y: e.clientY }
      hoverDirty = true
    }

    const finishPointer = (e: PointerEvent) => {
      if (dom.hasPointerCapture(e.pointerId)) {
        dom.releasePointerCapture(e.pointerId)
      }
      activePointers.delete(e.pointerId)
      if (activePointers.size < 2) lastPinchDist = null
      if (activePointers.size === 0) {
        setIsDragging(false)
        const mode = propsRef.current.comparisonMode
        if (mode !== 'skeleton' && mode !== 'difference' && pointerDownPos &&
          Math.hypot(e.clientX - pointerDownPos.x, e.clientY - pointerDownPos.y) < 5) {
          const hit = swimmerWorld.visible ? pickMuscleAtClient(e.clientX, e.clientY) : null
          if (hit) {
            spotlightStoreV5.toggleLock(hit)
          } else {
            spotlightStoreV5.clearAll()
          }
          needsRenderRef.current = true
        }
        pointerDownPos = null
      }
    }

    const onPointerLeave = () => {
      pendingHoverClient = null
      hoverDirty = false
      if (activePointers.size === 0 && localHovered !== null) {
        localHovered = null
        dom.style.cursor = 'grab'
        spotlightStoreV5.setHovered(null)
        needsRenderRef.current = true
      }
    }

    const onWheel = (e: WheelEvent) => {
      e.preventDefault()
      const factor = Math.exp(e.deltaY * 0.0011)
      distance = Math.max(1.15, Math.min(4.2, distance * factor))
      needsRenderRef.current = true
    }

    const onDoubleClick = () => {
      azimuth = DEFAULT_ORBIT.azimuth
      elevation = DEFAULT_ORBIT.elevation
      distance = DEFAULT_ORBIT.distance
      spotlightStoreV5.clearAll()
      needsRenderRef.current = true
    }

    dom.addEventListener('pointerdown', onPointerDown)
    dom.addEventListener('pointermove', onPointerMove)
    dom.addEventListener('pointerup', finishPointer)
    dom.addEventListener('pointercancel', finishPointer)
    dom.addEventListener('pointerleave', onPointerLeave)
    dom.addEventListener('wheel', onWheel, { passive: false })
    dom.addEventListener('dblclick', onDoubleClick)

    // 6. Responsive ResizeObserver & Live Theme MutationObserver
    let resolutionScale = 1
    let slowFrames = 0
    let fastFrames = 0
    const updateSize = () => {
      const w = Math.max(1, container.clientWidth)
      const h = Math.max(1, container.clientHeight)
      const ratio = Math.min(window.devicePixelRatio || 1, w < 480 ? 1.5 : 2, Math.sqrt(650000 / (w * h)))
      renderer.setPixelRatio(ratio * resolutionScale)
      renderer.setSize(w, h, false)
      camera.aspect = w / h
      camera.updateProjectionMatrix()
      needsRenderRef.current = true
    }
    updateSize()
    const resizeObs = new ResizeObserver(updateSize)
    resizeObs.observe(container)

    const syncTheme = () => {
      const nextDark = detectDarkTheme()
      if (nextDark === isDark) return
      isDark = nextDark
      scene.background = isDark ? bgDark : bgLight
      hemiLight.intensity = isDark ? 1.05 : 1.25
      keyLight.intensity = isDark ? 1.35 : 1.15
      waterMat.uniforms.uBaseColor.value.copy(isDark ? waterBaseDark : waterBaseLight)
      waterMat.uniforms.uRimColor.value.copy(isDark ? waterRimDark : waterRimLight)
      waterMat.uniforms.uBaseOpacity.value = isDark ? 0.22 : 0.28
      gridMat.color.setHex(isDark ? 0x355063 : 0x8ea7b8)
      wallSlabMat.color.setHex(isDark ? 0x1e242b : 0xdde4ec)
      wallMarkMat.color.setHex(isDark ? 0x465c70 : 0x677e94)
      wallLineMat.color.setHex(isDark ? 0x364958 : 0x95aab9)
      floorMarkMat.color.setHex(isDark ? 0x2f4354 : 0x8aa2b5)
      floorMarkMat.opacity = isDark ? 0.46 : 0.42
      boneMat.color.setHex(isDark ? 0x5c616b : 0xd5d2c9)
      ribCageMat.color.setHex(isDark ? 0x626875 : 0xd5d2c9)
      shellMat.color.setHex(isDark ? 0x94a3b8 : 0x64748b)
      shellMat.opacity = isDark ? 0.13 : 0.14
      capMat.color.setHex(isDark ? 0x2b3038 : 0x47505e)
      goggleLensMat.color.setHex(isDark ? 0x162430 : 0x2a3b4c)
      heartUniforms.uTendonColor.value.setHex(isDark ? 0x9aa4b2 : 0xdad5ca)
      for (let i = 0; i < muscleMeshes.length; i++) {
        muscleMeshes[i].uniforms.uTendonColor.value.setHex(isDark ? 0x9aa4b2 : 0xdad5ca)
      }
      needsRenderRef.current = true
    }
    const themeObs = new MutationObserver(syncTheme)
    themeObs.observe(document.documentElement, { attributes: true, attributeFilter: ['class', 'data-theme'] })

    // Reusable math scratch objects (zero per-frame allocations!)
    const tmpVecA = new THREE.Vector3()
    const tmpVecB = new THREE.Vector3()
    const tmpMid = new THREE.Vector3()
    const tmpDir = new THREE.Vector3()
    const upY = new THREE.Vector3(0, 1, 0)
    const axisXPos = new THREE.Vector3(1, 0, 0)
    const qPelvis = new THREE.Quaternion()
    const qThorax = new THREE.Quaternion()
    const qMid = new THREE.Quaternion()
    const qTmp = new THREE.Quaternion()
    const qFaInv = new THREE.Quaternion()
    const deltX = new THREE.Vector3()
    const deltY = new THREE.Vector3()
    const deltZ = new THREE.Vector3()
    const deltAcromion = new THREE.Vector3()
    const deltFallback = new THREE.Vector3()
    const deltMat4 = new THREE.Matrix4()
    const tmpColor = new THREE.Color()

    const orientAcromialDeltoidNode = (
      node: THREE.Group,
      sx: number, sy: number, sz: number,
      ex: number, ey: number, ez: number,
      sideSign: -1 | 1,
      qTh: THREE.Quaternion,
    ) => {
      node.position.set(sx, sy, sz)
      deltX.set(ex - sx, ey - sy, ez - sz)
      if (deltX.lengthSq() < 1e-6) {
        deltX.set(1, 0, 0).applyQuaternion(qTh)
      } else {
        deltX.normalize()
      }
      // Acromion superior-lateral reference in thorax scene space: +0.62 dorsal-up (+Y_scene) & +0.785 lateral (side*Z_scene)
      deltAcromion.set(0, 0.62, sideSign * 0.785).applyQuaternion(qTh)
      deltAcromion.addScaledVector(deltX, -deltAcromion.dot(deltX))
      if (deltAcromion.lengthSq() < 1e-3) {
        deltFallback.set(1, 0, 0).applyQuaternion(qTh)
        deltAcromion.addScaledVector(deltFallback, 0.5)
        deltAcromion.addScaledVector(deltX, -deltAcromion.dot(deltX))
      }
      deltAcromion.normalize()
      deltZ.copy(deltAcromion).multiplyScalar(sideSign)
      deltY.crossVectors(deltZ, deltX).normalize()
      deltMat4.makeBasis(deltX, deltY, deltZ)
      node.quaternion.setFromRotationMatrix(deltMat4)
    }

    // At most two draws per skeleton, using the anatomical rig's existing primitives.
    // Draw the wider orange reference first so it outlines even an exact match.
    const createSkeleton = (reference: boolean) => {
      const material = new THREE.MeshBasicMaterial({
        transparent: true, depthTest: false, depthWrite: false, toneMapped: false,
      })
      const joints = new THREE.InstancedMesh(jointSphereGeom, material, 21)
      const bones = new THREE.InstancedMesh(unitCylGeom, material, COMPARISON_BONES.length)
      for (const mesh of [bones, joints]) {
        mesh.frustumCulled = false
        mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage)
        mesh.renderOrder = (reference ? 6 : 8) + (mesh === joints ? 1 : 0)
        scene.add(mesh)
      }
      disposables.push(material, joints, bones)

      const positions = Array.from({ length: 21 }, () => new THREE.Vector3())
      const errors = new Float32Array(21)
      const matrix = new THREE.Matrix4()
      const scale = new THREE.Vector3()
      const radius = reference ? 0.014 : 0.011
      const color = new THREE.Color()
      const colorFor = (error: number) => {
        if (reference) return color.setHex(isDark ? 0xff963b : 0xe86a0d)
        if (!Number.isFinite(error)) return color.setHex(0x8995a5)
        // Allow for sub-millimeter rounding in Float32 world coordinates.
        if (error > 0.15 + 1e-5) return color.setHex(isDark ? 0xff5066 : 0xd82742)
        if (error > 0.05 + 1e-5) return color.setHex(isDark ? 0xffdf42 : 0xc49900)
        return color.setHex(isDark ? 0x34dc91 : 0x008953)
      }

      // undefined = solid color, null = difference requested without a valid reference.
      return (p: Float32Array | null, offset: number, compare?: Float32Array | null) => {
        joints.visible = bones.visible = !!p
        if (!p) return
        const thickness = reference && propsRef.current.comparisonMode === 'overlay' ? 0.007 : radius
        joints.position.x = bones.position.x = offset
        for (let i = 0; i < positions.length; i++) {
          const k = 3 * i
          const v = positions[i].set(p[k], -p[k + 1], p[k + 2])
          errors[i] = compare
            ? v.distanceTo(tmpVecA.set(compare[k], -compare[k + 1], compare[k + 2]))
            : compare === null ? NaN : 0
          const r = thickness * (i < 5 ? 1.15 : 1.85)
          joints.setMatrixAt(i, matrix.makeScale(r, r, r).setPosition(v))
          joints.setColorAt(i, colorFor(errors[i]))
        }
        for (let i = 0; i < COMPARISON_BONES.length; i++) {
          const [a, b] = COMPARISON_BONES[i]
          tmpMid.addVectors(positions[a], positions[b]).multiplyScalar(0.5)
          tmpDir.subVectors(positions[b], positions[a])
          const length = tmpDir.length()
          qTmp.setFromUnitVectors(upY, tmpDir.normalize())
          bones.setMatrixAt(i, matrix.compose(tmpMid, qTmp, scale.set(thickness, length, thickness)))
          bones.setColorAt(i, colorFor((errors[a] + errors[b]) * 0.5))
        }
        joints.instanceMatrix.needsUpdate = bones.instanceMatrix.needsUpdate = true
        joints.instanceColor!.needsUpdate = bones.instanceColor!.needsUpdate = true
      }
    }
    let drawSelected: ReturnType<typeof createSkeleton> | undefined
    let drawReference: ReturnType<typeof createSkeleton> | undefined

    const pelvis = new THREE.Vector3()
    const shoulders = new THREE.Vector3()
    const applyAnatomy = (
      s: Swm5Sample,
      activeSpotlight: SpotlightTargetIdV5 | null,
      fadeAlpha: number,
      wallClockSec: number,
    ) => {
      const p = s.points3d
      const q = s.quatsXyzw
      const { x: pelX, y: pelY, z: pelZ } = pelvis
      const { x: shX, y: shY, z: shZ } = shoulders

      // Exact M = diag(1, -1, 1) world & SO(3) conjugation:
      //   p_scene = (x_s, -y_s, +z_s),  q_scene = (-qx, +qy, -qz, +qw) (det = +1, zero L/R mirroring!)
      qPelvis.set(-q[0], q[1], -q[2], q[3])
      qThorax.set(-q[4], q[5], -q[6], q[7])
      qMid.slerpQuaternions(qPelvis, qThorax, 0.5)

      pelvisNode.position.set(pelX, pelY, pelZ)
      pelvisNode.quaternion.copy(qPelvis)

      thoraxNode.position.set(shX, shY, shZ)
      thoraxNode.quaternion.copy(qThorax)

      // Mid-spine node + dynamic core length scaling along spine arc
      const spineDx = shX - pelX
      const spineDy = shY - pelY
      const spineDz = shZ - pelZ
      const spineDist = Math.hypot(spineDx, spineDy, spineDz) || 0.52
      midSpineNode.position.set(0.5 * (pelX + shX), 0.5 * (pelY + shY), 0.5 * (pelZ + shZ))
      midSpineNode.quaternion.copy(qMid)
      midSpineNode.scale.set(spineDist / 0.52, 1, 1)

      // Head node at shoulder midpoint
      headNode.position.set(shX, shY, shZ)
      headNode.quaternion.set(-q[8], q[9], -q[10], q[11])

      // Limb bone nodes (exact M @ R @ M quaternions!)
      uaLNode.position.set(p[15], -p[16], p[17])
      uaLNode.quaternion.set(-q[12], q[13], -q[14], q[15])

      faLNode.position.set(p[21], -p[22], p[23])
      faLNode.quaternion.set(-q[16], q[17], -q[18], q[19])

      uaRNode.position.set(p[18], -p[19], p[20])
      uaRNode.quaternion.set(-q[20], q[21], -q[22], q[23])

      faRNode.position.set(p[24], -p[25], p[26])
      faRNode.quaternion.set(-q[24], q[25], -q[26], q[27])

      // Twist-free acromial shoulder-cap orientation (deltoid stays anchored over acromion & never inverts into armpit)
      orientAcromialDeltoidNode(deltoidLNode, p[15], -p[16], p[17], p[21], -p[22], p[23], -1, qThorax)
      orientAcromialDeltoidNode(deltoidRNode, p[18], -p[19], p[20], p[24], -p[25], p[26], +1, qThorax)

      // Wrist-pitched chiral swimmer hands: orient handLNode / handRNode from (p[17]-p[9]) and (p[18]-p[10])
      tmpDir.set(p[51] - p[27], -(p[52] - p[28]), p[53] - p[29])
      if (tmpDir.lengthSq() > 1e-6) {
        tmpDir.normalize()
        qFaInv.copy(faLNode.quaternion).invert()
        tmpDir.applyQuaternion(qFaInv)
        handLNode.quaternion.setFromUnitVectors(axisXPos, tmpDir)
      }
      tmpDir.set(p[54] - p[30], -(p[55] - p[31]), p[56] - p[32])
      if (tmpDir.lengthSq() > 1e-6) {
        tmpDir.normalize()
        qFaInv.copy(faRNode.quaternion).invert()
        tmpDir.applyQuaternion(qFaInv)
        handRNode.quaternion.setFromUnitVectors(axisXPos, tmpDir)
      }

      thLNode.position.set(p[33], -p[34], p[35])
      thLNode.quaternion.set(-q[28], q[29], -q[30], q[31])

      shkLNode.position.set(p[39], -p[40], p[41])
      shkLNode.quaternion.set(-q[32], q[33], -q[34], q[35])

      ftLNode.position.set(p[45], -p[46], p[47])
      ftLNode.quaternion.set(-q[36], q[37], -q[38], q[39])

      thRNode.position.set(p[36], -p[37], p[38])
      thRNode.quaternion.set(-q[40], q[41], -q[42], q[43])

      shkRNode.position.set(p[42], -p[43], p[44])
      shkRNode.quaternion.set(-q[44], q[45], -q[46], q[47])

      ftRNode.position.set(p[48], -p[49], p[50])
      ftRNode.quaternion.set(-q[48], q[49], -q[50], q[51])

      // Endpoint-locked bone shafts
      for (const seg of endpointLimbs) {
        const a3 = seg.jA * 3
        const b3 = seg.jB * 3
        tmpVecA.set(p[a3], -p[a3 + 1], p[a3 + 2])
        tmpVecB.set(p[b3], -p[b3 + 1], p[b3 + 2])
        tmpMid.addVectors(tmpVecA, tmpVecB).multiplyScalar(0.5)
        tmpDir.subVectors(tmpVecB, tmpVecA)
        const len = Math.max(1e-4, tmpDir.length())
        tmpDir.divideScalar(len)
        qTmp.setFromUnitVectors(upY, tmpDir)

        seg.boneMesh.position.copy(tmpMid)
        seg.boneMesh.quaternion.copy(qTmp)
        seg.boneMesh.scale.set(seg.rBone, len, seg.rBone)
      }

      // Condyle spheres
      for (let i = 0; i < condyleJoints.length; i++) {
        const j3 = condyleJoints[i].idx * 3
        condyleMeshes[i].position.set(p[j3], -p[j3 + 1], p[j3 + 2])
      }

      // Vertebral discs along curved spine (+0.022 dorsal arch in +Y_scene)
      for (let i = 0; i < vertebraeMeshes.length; i++) {
        const t = (i + 0.5) / vertebraeMeshes.length
        vertebraeMeshes[i].position.set(
          pelX + spineDx * t,
          pelY + spineDy * t + 0.022 * Math.sin(Math.PI * t),
          pelZ + spineDz * t,
        )
        vertebraeMeshes[i].quaternion.slerpQuaternions(qPelvis, qThorax, t)
      }

      // Update muscle materials: striated belly + collagenous tendons + uncertainty desaturation + spotlight
      const occMult = s.occluded ? 0.84 : 1.0
      for (let i = 0; i < muscleMeshes.length; i++) {
        const entry = muscleMeshes[i]
        const primAct = s.muscles20[entry.pairIndex] ?? 0
        const secAct =
          entry.secondaryIndex !== undefined ? (s.muscles20[entry.secondaryIndex] ?? 0) : primAct
        const wSec = entry.secondaryWeight ?? 0
        const act = propsRef.current.neutralMuscles ? 0 : (1 - wSec) * primAct + wSec * secAct
        const unc = s.unc20[entry.pairIndex] ?? 0
        entry.uniforms.uActivation.value = act
        const { r, g, b, alpha } = muscleThermalRgba(act, unc, isDark)
        const mat = entry.mesh.material

        const isSpot = activeSpotlight !== null
        const isMine = activeSpotlight === entry.groupId

        if (isSpot && !isMine) {
          mat.color.setRGB(isDark ? 0.24 : 0.62, isDark ? 0.27 : 0.65, isDark ? 0.31 : 0.70)
          mat.emissive.setRGB(0, 0, 0)
          mat.opacity = 0.22 * fadeAlpha * occMult
          mat.depthWrite = false
          entry.mesh.renderOrder = 2
        } else {
          if (propsRef.current.neutralMuscles) tmpColor.setHex(isDark ? 0xa2abb5 : 0x778697)
          else tmpColor.setRGB(r / 255, g / 255, b / 255, THREE.SRGBColorSpace)
          // Subtle physical underwater depth absorption on submerged parent nodes (leaves aerial recovery crisp!)
          const parentY = entry.mesh.parent ? entry.mesh.parent.position.y : 0
          const subDepth = Math.max(0, -parentY - 0.04)
          if (subDepth > 0) {
            const fogW = Math.min(0.18, 1 - Math.exp(-0.55 * subDepth))
            tmpColor.lerp(isDark ? depthTintDark : depthTintLight, fogW)
          }
          mat.color.copy(tmpColor)
          const glow = isMine ? 0.26 : Math.max(0, (act - 0.40) * 0.26 * (1 - 0.7 * unc))
          mat.emissive.copy(tmpColor).multiplyScalar(glow * fadeAlpha)
          mat.opacity = (isMine ? 0.99 : alpha) * fadeAlpha * occMult
          mat.depthWrite = true
          entry.mesh.renderOrder = isMine ? 3 : 2
        }

        // Physiological isometric/concentric belly radial expansion on activation
        const bulge = 1 + 0.14 * act
        entry.mesh.scale.set(1, entry.baseScaleY * bulge, entry.baseScaleZ * bulge)
      }

      heartMesh.visible = !propsRef.current.comparisonMode
      if (!heartMesh.visible) return
      // Update 3D Anatomical Heart (pulsing at live Oura BPM & shaded by %HRR intensity)
      const cardiac = evaluateLiveCardiacState(propsRef.current.currentBpm ?? 155)
      const isSpotAny = activeSpotlight !== null
      const isHeartSpot = activeSpotlight === 'heart'
      ribCageMat.opacity = (isHeartSpot ? 0.16 : isDark ? 0.56 : 0.62) * fadeAlpha
      const beatClock = propsRef.current.isPlaying ? s.mediaTime : wallClockSec
      const beatPhase = (((beatClock * cardiac.bpm) / 60) % 1 + 1) % 1
      const systole =
        Math.exp(-Math.pow((beatPhase - 0.16) / 0.10, 2)) +
        0.30 * Math.exp(-Math.pow((beatPhase - 0.42) / 0.12, 2))
      const heartAct = Math.max(0.32, Math.min(1, 0.28 + 0.72 * cardiac.hrrFrac))
      heartUniforms.uActivation.value = heartAct
      if (isSpotAny && !isHeartSpot) {
        heartMat.color.setRGB(isDark ? 0.26 : 0.60, isDark ? 0.25 : 0.60, isDark ? 0.28 : 0.64)
        heartMat.emissive.setRGB(0, 0, 0)
        heartMat.opacity = 0.20 * fadeAlpha * occMult
        heartMat.depthWrite = false
        heartMesh.renderOrder = 2
      } else {
        const hCol = muscleThermalRgba(Math.min(1, heartAct + 0.10 * systole), 0, isDark)
        tmpColor.setRGB(hCol.r / 255, hCol.g / 255, hCol.b / 255, THREE.SRGBColorSpace)
        heartMat.color.copy(tmpColor)
        const heartGlow = (isHeartSpot ? 0.34 : 0.16) + 0.14 * systole
        heartMat.emissive.copy(tmpColor).multiplyScalar(heartGlow * fadeAlpha)
        heartMat.opacity = (isHeartSpot ? 0.99 : 0.88) * fadeAlpha * occMult
        heartMat.depthWrite = true
        heartMesh.renderOrder = isHeartSpot ? 4 : 3
      }
      const beatScale = 1 + 0.068 * systole
      heartMesh.scale.set(1 - 0.025 * systole, beatScale, beatScale)
    }

    let lastSegmentId = -1
    let lastMediaTime = -1
    let lastRevision: number | undefined
    let resetOrbit = false
    const updatePoolAndCamera = (s: Swm5Sample, offset: number, dtSec: number, fadeAlpha: number) => {
      const p = s.points3d
      pelvis.set(p[33] + p[36], -p[34] - p[37], p[35] + p[38]).multiplyScalar(0.5)
      shoulders.set(p[15] + p[18], -p[16] - p[19], p[17] + p[20]).multiplyScalar(0.5)

      // Reset both the torso follow and any spotlight interpolation on playback discontinuities.
      const scenePelvisX = offset + 0.65 * pelvis.x + 0.35 * shoulders.x
      const scenePelvisZ = 0.65 * pelvis.z + 0.35 * shoulders.z
      const elapsed = s.mediaTime - lastMediaTime
      resetOrbit = !initializedTarget || s.segmentId !== lastSegmentId ||
        propsRef.current.revision !== lastRevision || (elapsed < 0 && !propsRef.current.strokeLoop) || elapsed > 0.6 ||
        (!propsRef.current.isPlaying && elapsed !== 0) ||
        Math.hypot(scenePelvisX - previousX, scenePelvisZ - previousZ) > 1.2
      lastSegmentId = s.segmentId
      lastMediaTime = s.mediaTime
      lastRevision = propsRef.current.revision
      if (resetOrbit || !propsRef.current.isPlaying) {
        smoothedPelvisX = scenePelvisX
        smoothedPelvisZ = scenePelvisZ
        initializedTarget = true
      } else {
        smoothedPelvisX = followCamera(smoothedPelvisX, previousX, scenePelvisX, dtSec)
        smoothedPelvisZ = followCamera(smoothedPelvisZ, previousZ, scenePelvisZ, dtSec)
      }
      previousX = scenePelvisX
      previousZ = scenePelvisZ

      // Leave room for the submerged hands during the flip turn.
      camTarget.set(smoothedPelvisX, propsRef.current.comparisonMode ? -0.04 : -0.30, smoothedPelvisZ)

      // Clip water plane & world-anchored 0.5m grid ticks cleanly at the x = 0 pool bulkhead wall!
      const waterLeft = Math.max(0, smoothedPelvisX - 2.8)
      const waterRight = smoothedPelvisX + 2.8
      const waterSpan = Math.max(0.4, waterRight - waterLeft)
      waterMesh.position.set(0.5 * (waterLeft + waterRight), 0, 0)
      waterMesh.scale.set(waterSpan / 5.6, 1, 1)
      waterMat.uniforms.uCenterX.value = smoothedPelvisX
      waterMat.uniforms.uCenterZ.value = smoothedPelvisZ
      waterMat.uniforms.uTime.value = s.mediaTime

      // Surface-breach meniscus & wake rings (8 anatomical breach probes, zero per-frame allocations)
      const breachJoints = [0, 7, 8, 9, 10, 17, 18, 19]
      for (let b = 0; b < 8; b++) {
        const j3 = breachJoints[b] * 3
        const bx = Math.max(0.02, p[j3] + offset)
        const by = -p[j3 + 1]
        const bz = p[j3 + 2]
        const distSurf = Math.abs(by)
        const bw = distSurf < 0.135 ? fadeAlpha * (1 - distSurf / 0.135) * (1 - distSurf / 0.135) : 0
        breachUniforms[b].set(bx, 0, bz, bw)
      }

      const baseTickX = Math.floor((smoothedPelvisX - 2.5) * 2) * 0.5
      const zMin = -1.0
      const zMax = 1.0
      for (let i = 0; i < N_GRID_TICKS; i++) {
        const tx = baseTickX + i * 0.5
        const o = i * 6
        if (tx >= -0.001 && tx <= waterRight) {
          const cx = Math.max(0.003, tx)
          gridArray[o] = cx; gridArray[o + 1] = 0.001; gridArray[o + 2] = zMin
          gridArray[o + 3] = cx; gridArray[o + 4] = 0.001; gridArray[o + 5] = zMax
        } else {
          gridArray[o] = 0; gridArray[o + 1] = 0; gridArray[o + 2] = 0
          gridArray[o + 3] = 0; gridArray[o + 4] = 0; gridArray[o + 5] = 0
        }
      }
      const laneOff = N_GRID_TICKS * 6
      gridArray[laneOff] = waterLeft; gridArray[laneOff + 1] = 0.001; gridArray[laneOff + 2] = zMin
      gridArray[laneOff + 3] = waterRight; gridArray[laneOff + 4] = 0.001; gridArray[laneOff + 5] = zMin
      gridArray[laneOff + 6] = waterLeft; gridArray[laneOff + 7] = 0.001; gridArray[laneOff + 8] = zMax
      gridArray[laneOff + 9] = waterRight; gridArray[laneOff + 10] = 0.001; gridArray[laneOff + 11] = zMax
      gridPosAttr.needsUpdate = true

      // Update 96 world-indexed FINA anti-wave lane floats for 18.0 m pool ([0..5m] & [13..18m] turn zones, 5m/13m collars)
      const farZoneStartM = POOL_LENGTH_M - 5.0 // 13.0 m in an 18.0 m pool
      const farCollarIdx = Math.round(farZoneStartM / 0.125) - 1 // kIdx = 103
      const clampedPoolRight = Math.min(POOL_LENGTH_M, waterRight)
      floatMat.opacity = (isDark ? 0.76 : 0.82) * fadeAlpha
      cRopeZone.setHex(isDark ? 0x9e6b14 : 0xb37400)
      cRopeCollar.setHex(isDark ? 0xf4f4f5 : 0x111318)
      cRopeAltA.setHex(isDark ? 0x26282e : 0xdce0e6)
      cRopeAltB.setHex(isDark ? 0x4b5563 : 0x8892a2)
      const kFloatStart = Math.max(0, Math.floor((smoothedPelvisX - 2.9) / 0.125))
      let floatInst = 0
      for (const zRope of [-1.0, 1.0]) {
        // Retain a lane reference behind the swimmer. Taper it out as
        // the viewer rotates toward an end-on view to avoid crossing limbs.
        const visibility = Math.min(1, Math.max(0, -zRope * Math.cos(azimuth) * 4))
        for (let i = 0; i < N_FLOATS_PER_SIDE; i++) {
          const kIdx = kFloatStart + i
          const fx = (kIdx + 0.5) * 0.125
          const endFade = Math.min(
            1,
            (fx - (smoothedPelvisX - 2.9)) / 0.45,
            (smoothedPelvisX + 2.9 - fx) / 0.45,
          )
          const sc = fx <= clampedPoolRight && endFade > 0.02 ? endFade * visibility : 0
          tmpFloatMat4.makeScale(sc > 0 ? 1 : 0, sc, sc)
          tmpFloatMat4.setPosition(fx, 0.002, zRope)
          laneRopes.setMatrixAt(floatInst, tmpFloatMat4)
          const isCollar = kIdx === 39 || kIdx === farCollarIdx
          const inTurnZone = fx < 5.0 || fx > farZoneStartM
          const rCol = isCollar
            ? cRopeCollar
            : inTurnZone
              ? cRopeZone
              : Math.floor(fx * 2) % 2 === 0
                ? cRopeAltA
                : cRopeAltB
          laneRopes.setColorAt(floatInst, rCol)
          floatInst++
        }
      }
      laneRopes.instanceMatrix.needsUpdate = true
      if (laneRopes.instanceColor) laneRopes.instanceColor.needsUpdate = true

      // Smooth architectural distance fade for x = 0 turn bulkhead & world-fixed FINA floor T-line (z = 0)
      const wallAlpha = Math.max(0, Math.min(1, (3.8 - smoothedPelvisX) / 1.35))
      wallGroup.visible = wallAlpha > 0.005
      if (wallGroup.visible) {
        wallGroup.position.z = 0
        wallSlabMat.opacity = (isDark ? 0.88 : 0.92) * wallAlpha
        wallMarkMat.opacity = 0.72 * wallAlpha
        wallLineMat.opacity = (isDark ? 0.42 : 0.48) * wallAlpha
      }
      const stripeLeft = Math.max(2.00, smoothedPelvisX - 2.6)
      const stripeRight = Math.max(stripeLeft + 0.05, smoothedPelvisX + 2.6)
      floorStripeMesh.visible = smoothedPelvisX + 2.6 > 2.02
      if (floorStripeMesh.visible) {
        const sLen = stripeRight - stripeLeft
        floorStripeMesh.position.set(0.5 * (stripeLeft + stripeRight), -1.50, 0)
        floorStripeMesh.scale.set(sLen, 1, 1)
      }
      floorTCrossMesh.visible = Math.abs(smoothedPelvisX - 2.0) < 3.2
    }

    // 7. Render Loop (60-120Hz when playing/fading/interacting, 0% idle GPU when paused & still)
    let rafId = 0
    let lastRenderedMediaTime = -1
    let lastRenderedPresent: boolean | null = null
    let lastSpotlight: SpotlightTargetIdV5 | null = null
    let lastTickPerf = performance.now()
    let presenceFade = 0 // smooth C^2 fade: 1.0 in camera zone, 0.80 in Option-1 5.5..18m continuation!

    const orbit = new THREE.Vector3()
    const focus = new THREE.Vector3()
    const centre = new THREE.Vector3()
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)')
    let zoom = 0
    const tick = (nowPerf: number) => {
      rafId = window.requestAnimationFrame(tick)
      const frameDuration = Math.max(0.001, (nowPerf - lastTickPerf) / 1000)
      const dtSec = Math.min(0.08, frameDuration)
      lastTickPerf = nowPerf

      // Back off only after sustained missed frames. Restore detail when
      // paused or after a stable recovery to avoid rapid canvas reallocations.
      const { isPlaying: playing, comparisonMode: mode = 'anatomy', getLiveSample, getReference } = propsRef.current
      const showAnatomy = mode === 'anatomy' || mode === 'overlay'
      slowFrames = playing && dtSec > 0.045 ? slowFrames + 1 : 0
      fastFrames = playing && dtSec < 0.022 ? fastFrames + 1 : 0
      if (resolutionScale === 1 && slowFrames >= 6) {
        resolutionScale = 0.7
        updateSize()
      } else if (resolutionScale < 1 && (!playing || fastFrames >= 120)) {
        resolutionScale = 1
        updateSize()
      }

      const curSample = getLiveSample?.() ?? propsRef.current.sample
      const isPresent = Boolean(curSample?.present)
      const inCamZone = Boolean(curSample?.inCameraZone)

      // Coalesced rAF raycast (max 1 raycast/frame when paused, <= 30 Hz while playing, 0 raw pointermove storms!)
      if (hoverDirty && pendingHoverClient && activePointers.size === 0) {
        const minIntervalMs = playing ? 33 : 0
        if (nowPerf - lastRaycastPerf >= minIntervalMs) {
          hoverDirty = false
          lastRaycastPerf = nowPerf
          const hit = showAnatomy && isPresent ? pickMuscleAtClient(pendingHoverClient.x, pendingHoverClient.y) : null
          dom.style.cursor = hit ? 'pointer' : 'grab'
          if (localHovered !== hit) {
            localHovered = hit
            spotlightStoreV5.setHovered(hit)
            needsRenderRef.current = true
          }
        }
      }

      const activeSpot = showAnatomy && isPresent ? spotlightStoreV5.getSnapshot().active : null
      const heartPulseActive = isPresent && activeSpot === 'heart'

      // Option 1: 1.0 opacity in [0..5.5 m] camera zone; 0.82 opacity in [5.5..18 m] standard-swim continuation!
      const targetFade = !isPresent ? 0 : inCamZone ? 1 : 0.82
      const prevFade = presenceFade
      if (!playing) {
        presenceFade = targetFade
      } else if (presenceFade < targetFade) {
        presenceFade = Math.min(targetFade, presenceFade + dtSec / 0.15)
      } else if (presenceFade > targetFade) {
        presenceFade = Math.max(targetFade, presenceFade - dtSec / 0.18)
      }
      const isFading = Math.abs(presenceFade - prevFade) > 1e-4

      if (curSample && curSample.mediaTime !== lastRenderedMediaTime) {
        needsRenderRef.current = true
        lastRenderedMediaTime = curSample.mediaTime
      }
      if (!showAnatomy && localHovered !== null) onPointerLeave()
      if (isPresent !== lastRenderedPresent) {
        needsRenderRef.current = true
        lastRenderedPresent = isPresent
        if (!isPresent && localHovered !== null) {
          localHovered = null
          spotlightStoreV5.setHovered(null)
        }
      }
      if (activeSpot !== lastSpotlight || isFading || heartPulseActive) {
        needsRenderRef.current = true
        lastSpotlight = activeSpot
      }

      if (!needsRenderRef.current && !playing && activePointers.size === 0) {
        return
      }
      needsRenderRef.current = false

      const fadeAlpha =
        presenceFade >= 0.999 ? 1 : presenceFade <= 0.001 ? 0 : presenceFade
      const showSwimmer = fadeAlpha > 0.005
      swimmerWorld.visible = showSwimmer && showAnatomy
      const baseShellOp = isDark ? 0.13 : 0.14
      shellMat.opacity = baseShellOp * fadeAlpha
      boneMat.transparent = fadeAlpha < 0.995
      boneMat.opacity = fadeAlpha
      capMat.transparent = fadeAlpha < 0.995
      capMat.opacity = fadeAlpha
      goggleLensMat.transparent = fadeAlpha < 0.995
      goggleLensMat.opacity = fadeAlpha

      const selected = showSwimmer && curSample?.present ? curSample.points3d : null
      const offset = selected && propsRef.current.wallAssist ? wallOffset(selected) : 0
      const reference = selected && mode !== 'anatomy' ? getReference?.() : null
      const refPoints = reference?.present ? reference.points3d : null
      if (refPoints) drawReference ??= createSkeleton(true)
      if (!showAnatomy && selected) drawSelected ??= createSkeleton(false)
      drawReference?.(refPoints, offset)
      drawSelected?.(showAnatomy ? null : selected, offset, mode === 'difference' ? refPoints : undefined)

      if (selected && curSample) {
        updatePoolAndCamera(curSample, offset, frameDuration, fadeAlpha)
        if (showAnatomy) {
          swimmerWorld.position.x = offset
          applyAnatomy(curSample, activeSpot, fadeAlpha, nowPerf * 0.001)
        }
      } else {
        initializedTarget = false
        for (let b = 0; b < 8; b++) breachUniforms[b].w = 0
        if (showSwimmer) {
          heartMat.opacity = Math.min(heartMat.opacity, fadeAlpha)
          for (let i = 0; i < muscleMeshes.length; i++) {
            const mat = muscleMeshes[i].mesh.material
            mat.opacity = Math.min(mat.opacity, fadeAlpha)
          }
        }
      }

      const locked = spotlightStoreV5.getSnapshot().locked
      let count = 0
      focus.set(0, 0, 0)
      if (locked && swimmerWorld.visible) {
        for (const mesh of raycastTargets) {
          if (mesh.userData.groupId !== locked) continue
          if (!mesh.geometry.boundingSphere) mesh.geometry.computeBoundingSphere()
          centre.copy(mesh.geometry.boundingSphere!.center)
          focus.add(mesh.localToWorld(centre))
          count++
        }
      }
      const targetZoom = count ? 1 : 0
      const alpha = reduced.matches || resetOrbit || !showAnatomy ? 1 : 1 - Math.exp(-dtSec * 12)
      resetOrbit = false
      zoom += (targetZoom - zoom) * alpha
      if (Math.abs(targetZoom - zoom) > 0.001) needsRenderRef.current = true
      else zoom = targetZoom
      if (count) focus.divideScalar(count)
      if (zoom || count) orbit.lerp(count ? focus : camTarget, alpha)
      else orbit.copy(camTarget)
      if (count && orbit.distanceToSquared(focus) > 1e-6) needsRenderRef.current = true
      const radius = distance * Math.max(1, 1.74 / camera.aspect) * (1 - 0.43 * zoom)
      const cosEl = Math.cos(elevation)
      camera.position.set(
        orbit.x + radius * cosEl * Math.sin(azimuth),
        orbit.y + radius * Math.sin(elevation),
        orbit.z + radius * cosEl * Math.cos(azimuth),
      )
      camera.lookAt(orbit)
      try {
        renderer.render(scene, camera)
      } catch {
        window.cancelAnimationFrame(rafId)
        reportUnavailable()
      }
    }
    let visible = false
    const syncVisibility = () => {
      window.cancelAnimationFrame(rafId)
      if (!visible || document.hidden) return
      needsRenderRef.current = true
      rafId = window.requestAnimationFrame(tick)
    }
    const observer = new IntersectionObserver(([entry]) => {
      visible = entry.isIntersecting
      syncVisibility()
    })
    observer.observe(container)
    document.addEventListener('visibilitychange', syncVisibility)

    return () => {
      observer.disconnect()
      document.removeEventListener('visibilitychange', syncVisibility)
      window.cancelAnimationFrame(rafId)
      unsubSpotlight()
      resizeObs.disconnect()
      themeObs.disconnect()
      dom.removeEventListener('webglcontextlost', reportUnavailable)
      dom.removeEventListener('pointerdown', onPointerDown)
      dom.removeEventListener('pointermove', onPointerMove)
      dom.removeEventListener('pointerup', finishPointer)
      dom.removeEventListener('pointercancel', finishPointer)
      dom.removeEventListener('pointerleave', onPointerLeave)
      dom.removeEventListener('wheel', onWheel)
      dom.removeEventListener('dblclick', onDoubleClick)
      for (const d of disposables) d.dispose()
      renderer.dispose()
      if (dom.parentNode === container) {
        container.removeChild(dom)
      }
    }
  }, [unavailable])

  return (
    <div
      ref={containerRef}
      className={`swim-v5-webgl${isDragging ? ' is-dragging' : ''}`}
      role="img"
      aria-label={`Interactive 3D swimmer ${comparisonMode} in 18 m pool (drag to orbit, scroll to zoom, double-click to reset)`}
    >
      {unavailable ? <p>3D requires WebGL 2. Video and estimates remain available.</p>
        : !props.comparisonMode && (
          <SwimmerHudOverlay sample={sample} currentBpm={currentBpm} revision={props.revision} />
        )}
    </div>
  )
}

const SwimmerWebGL = memo(SwimmerWebGLInner)
export default SwimmerWebGL
