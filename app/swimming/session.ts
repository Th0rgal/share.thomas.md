export type Sample = { time: number; value: number; cadence?: number | null }
export type Joint2D = [number, number]
export type Joint3D = [number, number, number]

export type LoopPhase = 'approach_crawl' | 'flip_turn' | 'underwater_glide' | 'breakout_exit'

export type LoopPoseFrame = {
  t: number
  absTime: number
  phase: LoopPhase
  cx: number
  cy?: number
  conf?: number
  pW?: number
  torques?: number[]
  points: (Joint2D | null)[]
  points3d?: Joint3D[]
  muscles?: number[]
  musclesLR?: number[]
}

export type PoolCamProj = {
  yaw_deg: number
  pitch_deg: number
  roll_deg: number
  s0: number
  s1: number
  aspect: number
}

export const POOL_CAM_PROJ: PoolCamProj = {
  yaw_deg: -4.59,
  pitch_deg: -19.45,
  roll_deg: 23.81,
  s0: 0.0701,
  s1: 0.2846,
  aspect: 960 / 682,
}

export type LoopPoseFile = {
  loop: number
  fps: number
  muscleOrder: string[]
  muscleOrderLR?: string[]
  camProj?: PoolCamProj
  frames: LoopPoseFrame[]
}

export type MuscleMeta = {
  id: string
  label: string
  shortLabel: string
  zone: 'bras_dos' | 'tronc' | 'jambes'
  lrIdx: [number, number]
  role: string
  inferred?: boolean
}

export const MUSCLE_META: MuscleMeta[] = [
  { id: 'latissimus_dorsi', label: 'Grand dorsal', shortLabel: 'Dorsaux', zone: 'bras_dos', lrIdx: [0, 1], role: 'Traction sous-marine principale' },
  { id: 'pectoralis_major', label: 'Grand pectoral', shortLabel: 'Pectoraux', zone: 'bras_dos', lrIdx: [2, 3], role: 'Prise d’appui & balayage interne' },
  { id: 'deltoids', label: 'Deltoïdes', shortLabel: 'Épaules', zone: 'bras_dos', lrIdx: [4, 5], role: 'Retour aérien coude haut' },
  { id: 'triceps', label: 'Triceps brachial', shortLabel: 'Triceps', zone: 'bras_dos', lrIdx: [6, 7], role: 'Extension finale de poussée' },
  { id: 'biceps', label: 'Biceps brachial', shortLabel: 'Biceps', zone: 'bras_dos', lrIdx: [8, 9], role: 'Maintien du coude haut en appui' },
  { id: 'obliques_core', label: 'Obliques & gainage', shortLabel: 'Obliques', zone: 'tronc', lrIdx: [10, 11], role: 'Roulis thoraco-lombaire alterné' },
  { id: 'rectus_abdominis', label: 'Abdos & rachis', shortLabel: 'Abdos/Dos', zone: 'tronc', lrIdx: [12, 13], role: 'Enroulement culbute & ondulation', inferred: true },
  { id: 'quadriceps', label: 'Quadriceps', shortLabel: 'Quadriceps', zone: 'jambes', lrIdx: [14, 15], role: 'Poussée murale & battement descendant' },
  { id: 'glutes_hamstrings', label: 'Fessiers & ischios', shortLabel: 'Fessiers', zone: 'jambes', lrIdx: [16, 17], role: 'Battement montant & gainage bassin' },
  { id: 'calves', label: 'Mollets', shortLabel: 'Mollets', zone: 'jambes', lrIdx: [18, 19], role: 'Fouetté cheville & impulsion murale', inferred: true },
]

export type LoopSummary = {
  loop: number
  start: number
  end: number
  visibleDur: number
  splitS: number | null
  turnTimeInClip: number | null
  framesTracked: number
  approachSpeedPctS: number | null
  glideSpeedPctS: number | null
  medianElbowDeg: number | null
  medianBodyPitchDeg: number | null
  meanPowerW?: number | null
  fitScorePct?: number | null
  armPhaseCorr?: number | null
  kickLabel?: string | null
  reprojPx?: number | null
  peakMuscles?: Record<string, number>
  hrEhrMean: number | null
  acmMean: number | null
  metMean: number | null
  skinTempMean: number | null
}

export type BiomechanicsSummary = {
  pipelineLabel: string
  framesAnalyzed: number
  absentTrimmedFrames: number
  bigJumpsCount: number
  maxBoneLengthErrMm: number
  meanJointPowerW: number
  estGrossMetabolicW: number
  ouraImpliedMetabolicW: number
  medianPelvisResidualBw: number | null
  bitcnAb: {
    split: string
    maskedMaeReductionPct: number
    jerkReductionPct: number
    wristAmplitudeRatio: number
    adopted: boolean
  }
  quorumNotes: string
}

export type OvernightSpo2Baseline = {
  windowLabel: string
  samples: number
  mean: number
  median: number
  p5: number
  min: number
}

export type BenchmarkModelRow = {
  id: string
  name: string
  hfRepo: string
  category: 'Natation (spécialisé)' | 'Fondation / Dense' | 'Temps réel' | 'Référence CPU'
  runtime: string
  detRate: number | null
  underwaterDetRate: number | null
  coveragePct: number | null
  avgPts: number | null
  expectedJoints: number
  medianMs: number | null
  cpuMs?: number | null
  peakVramMb: number | null
  boneCv: number | null
  notes: string
}

export type DetectorBenchmarkRow = {
  name: string
  hfRepo: string
  recall: number | null
  underwaterRecall: number | null
  medianMs: number | null
  notes: string
}

export type Sam2BenchmarkSummary = {
  hfRepo: string
  frames: number
  medianMs: number | null
  meanIou: number | null
  underwaterMeanIou: number | null
  peakVramMb: number | null
  notes: string
}

export type SwimmingSessionData = {
  videoStart: string
  duration: number
  ringModel: string
  poolCrop: { x: number; y: number; w: number; h: number; origW: number; origH: number }
  overnightSpo2: OvernightSpo2Baseline
  postSwimPeakIbiBpm: number
  series: {
    heartRateIbi: Sample[]
    heartRateEhr: Sample[]
    oxygen: Sample[]
    acmIntensity: Sample[]
    met: Sample[]
    skinTemp: Sample[]
    position: Sample[]
  }
  loops: LoopSummary[]
  posesByLoop: Record<string, LoopPoseFrame[]>
  posesBaseUrl?: string
  clipUrls?: Record<string, string>
  biomechanics?: BiomechanicsSummary
  benchmarks: {
    gpuName: string
    framesEvaluated: number
    loopsCovered?: number
    weightEquivalenceNote?: string
    poseModels: BenchmarkModelRow[]
    detectors: DetectorBenchmarkRow[]
    sam2: Sam2BenchmarkSummary | null
  }
}

export const COCO_BONES: [number, number][] = [
  [5, 6], [5, 7], [7, 9], [6, 8], [8, 10],
  [5, 11], [6, 12], [11, 12], [11, 13], [13, 15], [12, 14], [14, 16],
]

export const PHASE_LABELS: Record<LoopPhase, string> = {
  approach_crawl: 'Approche crawl',
  flip_turn: 'Virage au mur',
  underwater_glide: 'Coulée sous-marine',
  breakout_exit: 'Reprise de nage',
}

export const PHASE_COLORS: Record<LoopPhase, string> = {
  approach_crawl: '#0e9aa7',
  flip_turn: '#d97706',
  underwater_glide: '#0284c7',
  breakout_exit: '#059669',
}

export function elapsed(seconds: number): string {
  const whole = Math.max(0, Math.floor(seconds))
  const minutes = Math.floor(whole / 60)
  return `${minutes}:${String(whole % 60).padStart(2, '0')}`
}

export function elapsedTenths(seconds: number): string {
  const safe = Math.max(0, seconds)
  const minutes = Math.floor(safe / 60)
  const rem = safe - minutes * 60
  return `${minutes}:${rem < 10 ? '0' : ''}${rem.toFixed(1)}`
}

export function nearest<T extends { time: number }>(items: T[], time: number): T | undefined {
  if (!items.length) return undefined
  let low = 0
  let high = items.length
  while (low < high) {
    const mid = Math.floor((low + high) / 2)
    if (items[mid].time < time) low = mid + 1
    else high = mid
  }
  const before = items[low - 1]
  const after = items[low]
  if (!before) return after
  if (!after) return before
  return time - before.time <= after.time - time ? before : after
}

export function nearestByT<T extends { t: number }>(items: T[], t: number): T | undefined {
  if (!items.length) return undefined
  let low = 0
  let high = items.length
  while (low < high) {
    const mid = Math.floor((low + high) / 2)
    if (items[mid].t < t) low = mid + 1
    else high = mid
  }
  const before = items[low - 1]
  const after = items[low]
  if (!before) return after
  if (!after) return before
  return t - before.t <= after.t - t ? before : after
}

function catmullRom(p0: number, p1: number, p2: number, p3: number, u: number): number {
  const u2 = u * u
  const u3 = u2 * u
  return 0.5 * (
    2 * p1 +
    (-p0 + p2) * u +
    (2 * p0 - 5 * p1 + 4 * p2 - p3) * u2 +
    (-p0 + 3 * p1 - 3 * p2 + p3) * u3
  )
}

/** C^1 continuous Catmull-Rom 60 fps interpolation across dense 15 fps pose frames.
 * Eliminates the 15 Hz start-stop pulsing of smoothstep in 0.25x / 0.5x slow motion.
 */
export function interpolatePoseFrame(frames: LoopPoseFrame[], t: number): LoopPoseFrame | undefined {
  if (!frames.length) return undefined
  if (t <= frames[0].t) return frames[0]
  if (t >= frames[frames.length - 1].t) return frames[frames.length - 1]
  let lo = 0
  let hi = frames.length - 1
  while (lo + 1 < hi) {
    const mid = (lo + hi) >> 1
    if (frames[mid].t <= t) lo = mid
    else hi = mid
  }
  const a = frames[lo]
  const b = frames[hi]
  const dt = b.t - a.t
  if (dt <= 1e-4 || dt > 0.35) {
    return t - a.t <= b.t - t ? a : b
  }
  const u = Math.max(0, Math.min(1, (t - a.t) / dt))
  const f0 = frames[Math.max(0, lo - 1)]
  const f3 = frames[Math.min(frames.length - 1, hi + 1)]
  const useCubic = b.t - f0.t <= 0.35 && f3.t - a.t <= 0.35

  const points: (Joint2D | null)[] = a.points.map((pa, idx) => {
    const pb = b.points[idx]
    if (pa && pb) return [pa[0] + (pb[0] - pa[0]) * u, pa[1] + (pb[1] - pa[1]) * u]
    return u < 0.5 ? pa : pb
  })

  let points3d: Joint3D[] | undefined
  if (a.points3d && b.points3d && a.points3d.length === b.points3d.length) {
    const hasCubic3d =
      useCubic &&
      f0.points3d?.length === a.points3d.length &&
      f3.points3d?.length === a.points3d.length
    points3d = a.points3d.map((pa, idx) => {
      const pb = b.points3d![idx]
      if (hasCubic3d) {
        const p0 = f0.points3d![idx]
        const p3 = f3.points3d![idx]
        return [
          catmullRom(p0[0], pa[0], pb[0], p3[0], u),
          catmullRom(p0[1], pa[1], pb[1], p3[1], u),
          catmullRom(p0[2], pa[2], pb[2], p3[2], u),
        ]
      }
      return [
        pa[0] + (pb[0] - pa[0]) * u,
        pa[1] + (pb[1] - pa[1]) * u,
        pa[2] + (pb[2] - pa[2]) * u,
      ]
    })
  } else {
    points3d = u < 0.5 ? a.points3d : b.points3d
  }

  let muscles: number[] | undefined
  if (a.muscles && b.muscles && a.muscles.length === b.muscles.length) {
    muscles = a.muscles.map((ma, idx) => Math.max(0, Math.min(1, ma + (b.muscles![idx] - ma) * u)))
  } else {
    muscles = u < 0.5 ? a.muscles : b.muscles
  }
  let musclesLR: number[] | undefined
  if (a.musclesLR && b.musclesLR && a.musclesLR.length === b.musclesLR.length) {
    musclesLR = a.musclesLR.map((ma, idx) => Math.max(0, Math.min(1, ma + (b.musclesLR![idx] - ma) * u)))
  } else {
    musclesLR = u < 0.5 ? a.musclesLR : b.musclesLR
  }
  let torques: number[] | undefined
  if (a.torques && b.torques && a.torques.length === b.torques.length) {
    torques = a.torques.map((ta, idx) => ta + (b.torques![idx] - ta) * u)
  } else {
    torques = u < 0.5 ? a.torques : b.torques
  }
  return {
    t,
    absTime: a.absTime + (b.absTime - a.absTime) * u,
    phase: u < 0.5 ? a.phase : b.phase,
    cx: a.cx + (b.cx - a.cx) * u,
    cy: a.cy !== undefined && b.cy !== undefined ? a.cy + (b.cy - a.cy) * u : (a.cy ?? b.cy),
    conf: a.conf !== undefined && b.conf !== undefined ? a.conf + (b.conf - a.conf) * u : (a.conf ?? b.conf),
    pW: a.pW !== undefined && b.pW !== undefined ? a.pW + (b.pW - a.pW) * u : (a.pW ?? b.pW),
    torques,
    points,
    points3d,
    muscles,
    musclesLR,
  }
}

/** Project 3D fitted swimmer joints into normalized [0..1]x[0..1] crop-video coordinates using calibrated Pi(P). */
export function project3DToVideo(
  pts3d: Joint3D[],
  cx: number,
  cy: number,
  cam: PoolCamProj = POOL_CAM_PROJ,
): Joint2D[] {
  if (pts3d.length < 17) return []
  const mid3: Joint3D = [
    0.25 * (pts3d[5][0] + pts3d[6][0] + pts3d[11][0] + pts3d[12][0]),
    0.25 * (pts3d[5][1] + pts3d[6][1] + pts3d[11][1] + pts3d[12][1]),
    0.25 * (pts3d[5][2] + pts3d[6][2] + pts3d[11][2] + pts3d[12][2]),
  ]
  const yaw = (cam.yaw_deg * Math.PI) / 180
  const pitch = (cam.pitch_deg * Math.PI) / 180
  const roll = (cam.roll_deg * Math.PI) / 180
  const cY = Math.cos(yaw), sY = Math.sin(yaw)
  const cP = Math.cos(pitch), sP = Math.sin(pitch)
  const cR = Math.cos(roll), sR = Math.sin(roll)
  const sc = cam.s0 + cam.s1 * cx
  return pts3d.map(pt => {
    const dx = pt[0] - mid3[0]
    const dy = pt[1] - mid3[1]
    const dz = pt[2] - mid3[2]
    const x1 = dx * cY + dz * sY
    const z1 = -dx * sY + dz * cY
    const y2 = dy * cP - z1 * sP
    const u = x1 * cR - y2 * sR
    const v = x1 * sR + y2 * cR
    return [cx + (u * sc) / cam.aspect, cy + v * sc]
  })
}

/** Map a cropped-frame normalized point [x, y] to full 1080x1920 video normalized coordinates if needed. */
export function mapPointToVideo(
  pt: Joint2D,
  videoW: number,
  videoH: number,
  crop: SwimmingSessionData['poolCrop'],
): Joint2D {
  // If user loaded a cropped landscape loop clip (w > h), points are already in [0..1] crop space
  if (videoW >= videoH) return pt
  // If user loaded the full vertical phone video (1080x1920), map crop coordinates into full frame
  const origX = (crop.x + pt[0] * crop.w) / crop.origW
  const origY = (crop.y + pt[1] * crop.h) / crop.origH
  return [origX, origY]
}

/** Parse either a rich SwimmingSessionData JSON or a legacy minimal export_session.py JSON. */
export function parseImportedSession(input: unknown, fallback: SwimmingSessionData): SwimmingSessionData {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    throw new Error('Un objet JSON est attendu.')
  }
  const obj = input as Record<string, unknown>
  if (Array.isArray(obj.loops) && obj.posesByLoop && typeof obj.posesByLoop === 'object') {
    return input as SwimmingSessionData
  }
  if (typeof obj.videoStart === 'string' && typeof obj.duration === 'number' && obj.series && typeof obj.series === 'object') {
    const s = obj.series as Record<string, Sample[]>
    return {
      ...fallback,
      videoStart: obj.videoStart,
      duration: obj.duration,
      series: {
        ...fallback.series,
        heartRateIbi: Array.isArray(s.heartRate) ? s.heartRate : fallback.series.heartRateIbi,
        oxygen: Array.isArray(s.oxygen) ? s.oxygen : fallback.series.oxygen,
        position: Array.isArray(s.position) ? s.position : fallback.series.position,
      },
    }
  }
  throw new Error('Format JSON non reconnu (attendu : export de séance natation).')
}
