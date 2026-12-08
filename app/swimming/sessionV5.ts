import type { LoopPhase, LoopPoseFrame, Sample } from './session'

// ============================================================================
// 1. CANONICAL V5 ANATOMICAL MUSCLE & SKELETON CONTRACT (matches spec_v5_contract.py)
// ============================================================================

export const SWM5_MAGIC_STR = 'SWM5'
export const SWM5_VERSION = 1

/** Physical pool geometry: 18 m pool, camera covers 0..5.5 m turn zone; Oura HR extends 5.5..18 m. */
export const POOL_LENGTH_M = 18
export const ROUND_TRIP_M = POOL_LENGTH_M * 2 // 36 m per round-trip lap
export const TOTAL_LAPS_COUNT = 43
export const TOTAL_SWIM_DISTANCE_M = TOTAL_LAPS_COUNT * ROUND_TRIP_M // 1,548 m (86 x 18 m lengths)
export const CAMERA_TURN_ZONE_M = 5.5

/** Published Winter (2009) dimensionless reference segment lengths at generic 1.76m stature (0 PII). */
export const STD_SEG_FALLBACK = {
  hip_half_w: 0.102,
  sh_half_w: 0.192,
  pelvis_to_thorax: 0.278,
  thorax_to_sh: 0.242,
  sh_to_head: 0.214,
  upper_arm: 0.318,
  forearm: 0.264,
  hand: 0.184,
  thigh: 0.428,
  shank: 0.418,
  foot: 0.248,
} as const

export const PHASE_ID_TO_NAME: readonly LoopPhase[] = [
  'approach_crawl',
  'flip_turn',
  'underwater_glide',
  'breakout_exit',
] as const

export const PHASE_NAME_TO_ID: Record<LoopPhase, number> = {
  approach_crawl: 0,
  flip_turn: 1,
  underwater_glide: 2,
  breakout_exit: 3,
}

export const MUSCLE_ORDER_20 = [
  'lats_L', 'lats_R',
  'pecs_L', 'pecs_R',
  'deltoids_L', 'deltoids_R',
  'biceps_L', 'biceps_R',
  'triceps_L', 'triceps_R',
  'core_L', 'core_R',
  'glutes_L', 'glutes_R',
  'quads_L', 'quads_R',
  'hamstrings_L', 'hamstrings_R',
  'calves_L', 'calves_R',
] as const

export type MuscleChannelNameV5 = (typeof MUSCLE_ORDER_20)[number]

export type MuscleGroupIdV5 =
  | 'lats'
  | 'pecs'
  | 'deltoids'
  | 'biceps'
  | 'triceps'
  | 'core'
  | 'glutes'
  | 'quads'
  | 'hamstrings'
  | 'calves'

/** Bidirectional 3D <-> UI spotlight target: any of the 10 skeletal muscle groups or the cardiac myocardium. */
export type SpotlightTargetIdV5 = MuscleGroupIdV5 | 'heart'

export type FiberClassV5 = 'typeI' | 'typeIIa' | 'typeIIx'

export interface MuscleFiberMixV5 {
  /** Slow Oxidative (SO) fatigue-resistant endurance motor units (0..1). */
  typeI: number
  /** Fast Oxidative-Glycolytic (FOG) sustained aerobic-power motor units (0..1). */
  typeIIa: number
  /** Fast Glycolytic (FG) high-threshold explosive anaerobic motor units (0..1). */
  typeIIx: number
}

export interface GymExerciseSpecV5 {
  /** Most relevant targeted gym exercise matching the swimming joint torque vector. */
  exercise: string
  /** Short plural noun for compact chip display (e.g. "cable curls"). */
  unitPlural: string
  /** Standard reference load matched to low-load endurance water resistance. */
  loadLabel: string
  /** External mechanical work (Joules) per full bilateral gym repetition (F_load * ROM * moverShare). */
  joulesPerRep: number
  /** Optional isometric stabilization equivalent label for postural/anchor muscles (e.g. "hold", "plank"). */
  isoEquivUnit?: string
  /** Ratio converting underwater isometric hold time to dry-land gravity isometric equivalent (1.0 for elbow catch, ~0.34 for buoyant core plank). */
  isoGravityRatio?: number
}

export interface MuscleGroupMetaV5 {
  id: MuscleGroupIdV5
  label: string
  shortLabel: string
  movementRole: string
  leftChannel: MuscleChannelNameV5
  rightChannel: MuscleChannelNameV5
  defaultIdx: [number, number]
  fiberMix: MuscleFiberMixV5
  gymEquiv: GymExerciseSpecV5
}

/**
 * Canonical 10 bilateral muscle groups in English, paired with published human fiber-type
 * histochemistry (Johnson et al. 1973; Gollnick et al.) and mechanical-work-calibrated gym equivalents.
 */
export const MUSCLE_GROUPS_V5: readonly MuscleGroupMetaV5[] = [
  {
    id: 'lats',
    label: 'Latissimus dorsi',
    shortLabel: 'Lats',
    movementRole: 'EVF underwater pull',
    leftChannel: 'lats_L',
    rightChannel: 'lats_R',
    defaultIdx: [0, 1],
    fiberMix: { typeI: 0.50, typeIIa: 0.36, typeIIx: 0.14 },
    gymEquiv: { exercise: 'Lat pulldown', unitPlural: 'lat pulldowns', loadLabel: '45 kg', joulesPerRep: 215 },
  },
  {
    id: 'pecs',
    label: 'Pectoralis major',
    shortLabel: 'Pecs',
    movementRole: 'EVF catch & insweep',
    leftChannel: 'pecs_L',
    rightChannel: 'pecs_R',
    defaultIdx: [2, 3],
    fiberMix: { typeI: 0.43, typeIIa: 0.40, typeIIx: 0.17 },
    gymEquiv: { exercise: 'Cable chest fly', unitPlural: 'cable flyes', loadLabel: '2×10 kg', joulesPerRep: 148 },
  },
  {
    id: 'deltoids',
    label: 'Deltoids',
    shortLabel: 'Deltoids',
    movementRole: 'High-elbow recovery',
    leftChannel: 'deltoids_L',
    rightChannel: 'deltoids_R',
    defaultIdx: [4, 5],
    fiberMix: { typeI: 0.53, typeIIa: 0.34, typeIIx: 0.13 },
    gymEquiv: { exercise: 'Dumbbell lateral raise', unitPlural: 'lateral raises', loadLabel: '2×5 kg', joulesPerRep: 56 },
  },
  {
    id: 'biceps',
    label: 'Biceps brachii',
    shortLabel: 'Biceps',
    movementRole: 'EVF elbow catch anchor',
    leftChannel: 'biceps_L',
    rightChannel: 'biceps_R',
    defaultIdx: [6, 7],
    fiberMix: { typeI: 0.46, typeIIa: 0.38, typeIIx: 0.16 },
    gymEquiv: {
      exercise: 'Cable catch curl',
      unitPlural: 'curls',
      loadLabel: '2×8 kg',
      joulesPerRep: 88,
      isoEquivUnit: 'hold',
      isoGravityRatio: 1.0,
    },
  },
  {
    id: 'triceps',
    label: 'Triceps brachii',
    shortLabel: 'Triceps',
    movementRole: 'Finish elbow extension',
    leftChannel: 'triceps_L',
    rightChannel: 'triceps_R',
    defaultIdx: [8, 9],
    fiberMix: { typeI: 0.35, typeIIa: 0.43, typeIIx: 0.22 },
    gymEquiv: { exercise: 'Cable rope pushdown', unitPlural: 'rope pushdowns', loadLabel: '25 kg', joulesPerRep: 125 },
  },
  {
    id: 'core',
    label: 'Core & obliques',
    shortLabel: 'Core',
    movementRole: 'Body roll & turn tuck',
    leftChannel: 'core_L',
    rightChannel: 'core_R',
    defaultIdx: [10, 11],
    fiberMix: { typeI: 0.58, typeIIa: 0.31, typeIIx: 0.11 },
    gymEquiv: {
      exercise: 'Cable woodchop',
      unitPlural: 'woodchops',
      loadLabel: '20 kg',
      joulesPerRep: 125,
      isoEquivUnit: 'plank',
      isoGravityRatio: 0.34,
    },
  },
  {
    id: 'glutes',
    label: 'Gluteus maximus',
    shortLabel: 'Glutes',
    movementRole: 'Upbeat & wall extension',
    leftChannel: 'glutes_L',
    rightChannel: 'glutes_R',
    defaultIdx: [12, 13],
    fiberMix: { typeI: 0.52, typeIIa: 0.34, typeIIx: 0.14 },
    gymEquiv: { exercise: 'Barbell hip thrust', unitPlural: 'hip thrusts', loadLabel: '55 kg', joulesPerRep: 155 },
  },
  {
    id: 'quads',
    label: 'Quadriceps',
    shortLabel: 'Quads',
    movementRole: 'Downbeat & wall drive',
    leftChannel: 'quads_L',
    rightChannel: 'quads_R',
    defaultIdx: [14, 15],
    fiberMix: { typeI: 0.47, typeIIa: 0.37, typeIIx: 0.16 },
    gymEquiv: { exercise: 'Leg extension', unitPlural: 'leg extensions', loadLabel: '40 kg', joulesPerRep: 155 },
  },
  {
    id: 'hamstrings',
    label: 'Hamstrings',
    shortLabel: 'Hamstrings',
    movementRole: 'Upbeat sweep & trim',
    leftChannel: 'hamstrings_L',
    rightChannel: 'hamstrings_R',
    defaultIdx: [16, 17],
    fiberMix: { typeI: 0.44, typeIIa: 0.39, typeIIx: 0.17 },
    gymEquiv: { exercise: 'Seated leg curl', unitPlural: 'leg curls', loadLabel: '30 kg', joulesPerRep: 130 },
  },
  {
    id: 'calves',
    label: 'Calves',
    shortLabel: 'Calves',
    movementRole: 'Ankle whip & wall push',
    leftChannel: 'calves_L',
    rightChannel: 'calves_R',
    defaultIdx: [18, 19],
    fiberMix: { typeI: 0.64, typeIIa: 0.26, typeIIx: 0.10 },
    gymEquiv: { exercise: 'Standing calf raise', unitPlural: 'calf raises', loadLabel: '75 kg', joulesPerRep: 90 },
  },
] as const

export interface LiveFiberRecruitmentV5 {
  /** Highest threshold motor-unit family currently recruited (Henneman's Size Principle). */
  dominant: FiberClassV5
  /** Short UI badge label, e.g. "Red · Slow-twitch", "Red + White · Power", "White · Fast-twitch". */
  shortBadge: string
  /** Dynamic biomechanical contraction type (Concentric, Isometric, Ballistic, Streamline). */
  contractionMode: string
  /** Full physiological description for tooltips/accessibility. */
  detail: string
  /** Recruited fraction within each fiber pool [0..1] normalized to total pool = 1. */
  recruitedI: number
  recruitedIIa: number
  recruitedIIx: number
}

/**
 * Evaluate instantaneous motor-unit recruitment & red/white contraction physiology via Henneman's Size Principle (1957):
 * - Red fibers (Type I · Slow Oxidative): myoglobin-rich, dense mitochondria, slow fatigue-resistant aerobic contractions.
 * - White fibers (Type IIa/IIx · Fast Oxidative-Glycolytic & Fast Glycolytic): rapid cross-bridge cycling for heavy catch & explosive wall push-offs.
 */
export function evaluateFiberRecruitment(
  meta: MuscleGroupMetaV5,
  actL: number,
  actR: number,
  phase: LoopPhase = 'approach_crawl',
): LiveFiberRecruitmentV5 {
  const peakAct = Math.max(0, Math.min(1, Math.max(actL, actR)))
  // Dynamic shortening contractions in water lower motor-unit recruitment thresholds relative to slow isometric ramps (Desmedt & Godaux 1977; Gollnick et al.)
  const dynamicDrive = peakAct > 0 ? Math.pow(peakAct, 0.72) : 0
  const ballisticBoost = phase === 'flip_turn' ? 0.08 : phase === 'breakout_exit' ? 0.04 : 0
  const drive = Math.min(1, dynamicDrive + (peakAct > 0.18 ? ballisticBoost : 0))

  const { typeI, typeIIa, typeIIx } = meta.fiberMix
  const rI = Math.min(drive, typeI)
  const rIIa = Math.max(0, Math.min(drive - typeI, typeIIa))
  const rIIx = Math.max(0, Math.min(drive - typeI - typeIIa, typeIIx))

  const isIsoGroup = meta.id === 'core' || meta.id === 'biceps'
  const isLegGroup = meta.id === 'glutes' || meta.id === 'quads' || meta.id === 'hamstrings' || meta.id === 'calves'
  const contractionMode =
    phase === 'underwater_glide'
      ? isLegGroup
        ? 'Undulatory wave drive'
        : 'Isometric streamline hold'
      : phase === 'flip_turn'
        ? isLegGroup
          ? 'Explosive concentric push'
          : 'Rapid tuck stabilization'
        : isIsoGroup
          ? meta.id === 'biceps'
            ? 'Isometric elbow anchor'
            : 'Isometric roll control'
          : meta.id === 'deltoids'
            ? 'Concentric side-sweep lift'
            : isLegGroup
              ? 'Rhythmic concentric kick'
              : 'Concentric propulsive pull'

  if (rIIx > 0.015) {
    return {
      dominant: 'typeIIx',
      shortBadge: 'White · Fast-twitch',
      contractionMode,
      detail:
        'White fast-twitch glycolytic (Type IIx + IIa) + Red slow-twitch (Type I) fibers recruited for peak anaerobic force',
      recruitedI: rI,
      recruitedIIa: rIIa,
      recruitedIIx: rIIx,
    }
  }
  if (rIIa > 0.02) {
    return {
      dominant: 'typeIIa',
      shortBadge: 'Red + White · Power',
      contractionMode,
      detail:
        'Red slow-twitch (Type I) + intermediate White fast-oxidative (Type IIa) fibers co-contracting for sustained propulsive power',
      recruitedI: rI,
      recruitedIIa: rIIa,
      recruitedIIx: 0,
    }
  }
  return {
    dominant: 'typeI',
    shortBadge: 'Red · Slow-twitch',
    contractionMode,
    detail:
      'Red myoglobin-rich slow-twitch (Type I oxidative) fibers contracting aerobically with minimal lactate fatigue',
    recruitedI: rI,
    recruitedIIa: 0,
    recruitedIIx: 0,
  }
}

/**
 * Honest thermal activation color (slate -> amber -> coral-red) with uncertainty desaturation.
 * High uncertainty shifts chroma toward neutral slate and reduces opacity so uncertain estimates
 * never look falsely confident.
 */
export function muscleThermalRgba(
  activation: number,
  uncertainty = 0,
  isDark = true,
): { r: number; g: number; b: number; alpha: number } {
  const a = Math.max(0, Math.min(1, activation))
  const u = Math.max(0, Math.min(1, uncertainty))

  // Base slate (rest) -> warm amber (0.48) -> coral-red (1.0)
  const slateR = isDark ? 82 : 108
  const slateG = isDark ? 90 : 118
  const slateB = isDark ? 104 : 134

  let r: number
  let g: number
  let b: number
  if (a < 0.46) {
    const t = a / 0.46
    r = slateR + (204 - slateR) * t
    g = slateG + (134 - slateG) * t
    b = slateB + (20 - slateB) * t
  } else {
    const t = (a - 0.46) / 0.54
    r = 204 + (224 - 204) * t
    g = 134 + (74 - 134) * t
    b = 20 + (64 - 20) * t
  }

  // Desaturate toward neutral fascia slate when uncertainty is elevated
  const desat = 0.62 * u
  r = r * (1 - desat) + slateR * desat
  g = g * (1 - desat) + slateG * desat
  b = b * (1 - desat) + slateB * desat

  const alpha = Math.max(0.52, Math.min(0.98, 0.96 - 0.36 * u))
  return {
    r: Math.round(r),
    g: Math.round(g),
    b: Math.round(b),
    alpha,
  }
}

export function muscleThermalCss(activation: number, uncertainty = 0, isDark = true): string {
  const { r, g, b, alpha } = muscleThermalRgba(activation, uncertainty, isDark)
  return `rgba(${r}, ${g}, ${b}, ${alpha.toFixed(3)})`
}

// ============================================================================
// 2. CHAPTERS V5 MANIFEST & EXACT OURA CLOCK BIJECTION
// ============================================================================

export interface ChapterV5 {
  loop: number
  frameCount: number
  outputStartS: number
  outputEndS: number
  outputLastFrameS: number
  sourceStartS: number
  sourceEndSExact: number
  sourceSpanExactS: number
  turnOutputS: number
  splitS: number | null
  meanHr: number | null
  met: number | null
}

export interface ChaptersV5Manifest {
  schema: string
  fps: number
  width: number
  height: number
  totalMontageDurationS: number
  totalSessionDurationS: number
  ouraSessionDurationS: number
  loops: ChapterV5[]
}

// Exact 43-chapter timings from .paloma/swimming/v5/chapters_v5.json (privacy-verified, 0 PII)
// [loop, frameCount, outputStartS, outputEndS, sourceStartS, sourceEndSExact, turnOutputS, splitS, meanHr, met]
const EMBEDDED_CHAPTER_TUPLES: readonly [
  number, number, number, number, number, number, number, number | null, number | null, number | null,
][] = [
  [1, 202, 0, 13.466667, 62.48, 75.946667, 5.98, null, 131, 1.9],
  [2, 202, 13.466667, 26.933333, 94.47, 107.936667, 19.556667, 31.99, 125, 2.3],
  [3, 202, 26.933333, 40.4, 127.46, 140.926667, 33.413333, 32.99, 120, 2.3],
  [4, 187, 40.4, 52.866667, 161.45, 173.916667, 46.81, 33.99, 140, 2.9],
  [5, 188, 52.866667, 65.4, 194.43, 206.963333, 58.836667, 32.98, 157.5, 4.1],
  [6, 218, 65.4, 79.933333, 227.42, 241.953333, 72.53, 32.99, 169, 5.3],
  [7, 203, 79.933333, 93.466667, 262.41, 275.943333, 86.513333, 34.99, 166, 6.9],
  [8, 203, 93.466667, 107, 297.4, 310.933333, 99.776667, 34.99, 161, 6.9],
  [9, 218, 107, 121.533333, 330.39, 344.923333, 114.95, 32.99, 164, 5.7],
  [10, 202, 121.533333, 135, 365.38, 378.846667, 127.553333, 34.99, 164, 5.7],
  [11, 217, 135, 149.466667, 398.37, 412.836667, 141.98, 32.99, 167.5, 4.3],
  [12, 172, 149.466667, 160.933333, 433.36, 444.826667, 155.266667, 34.99, 161, 4.3],
  [13, 203, 160.933333, 174.466667, 467.34, 480.873333, 167.433333, 33.98, 161, 4.2],
  [14, 189, 174.466667, 187.066667, 502.33, 514.93, 180.386667, 34.99, 161, 4.2],
  [15, 202, 187.066667, 200.533333, 535.31, 548.776667, 194.816667, 32.98, 164, 4.2],
  [16, 173, 200.533333, 212.066667, 570.29, 581.823333, 206.503333, 34.98, 164, 5.3],
  [17, 217, 212.066667, 226.533333, 604.28, 618.746667, 219.046667, 33.99, 161, 5.3],
  [18, 203, 226.533333, 240.066667, 641.26, 654.793333, 232.773333, 36.98, 158, 4.4],
  [19, 203, 240.066667, 253.6, 676.24, 689.773333, 246.526667, 34.98, 161, 4.2],
  [20, 203, 253.6, 267.133333, 711.23, 724.763333, 260.68, 34.99, 161, 4.2],
  [21, 203, 267.133333, 280.666667, 747.21, 760.743333, 273.763333, 35.98, 156.5, 3.6],
  [22, 188, 280.666667, 293.2, 783.19, 795.723333, 286.836667, 35.98, 161, 3.6],
  [23, 217, 293.2, 307.666667, 818.18, 832.646667, 300.4, 34.99, 161, 3.9],
  [24, 188, 307.666667, 320.2, 855.16, 867.693333, 313.716667, 36.98, 155, 3.9],
  [25, 188, 320.2, 332.733333, 891.14, 903.673333, 326.89, 35.98, 158, 4.4],
  [26, 202, 332.733333, 346.2, 927.13, 940.596667, 339.663333, 35.99, 158, 4.2],
  [27, 187, 346.2, 358.666667, 964.11, 976.576667, 352.49, 36.98, 164, 4.2],
  [28, 203, 358.666667, 372.2, 1000.09, 1013.623333, 365.556667, 35.98, 155, 4.8],
  [29, 203, 372.2, 385.733333, 1037.07, 1050.603333, 379.19, 36.98, 158, 6.5],
  [30, 187, 385.733333, 398.2, 1074.06, 1086.526667, 392.103333, 36.99, 158, 6.5],
  [31, 188, 398.2, 410.733333, 1110.04, 1122.573333, 404.46, 35.98, 158, 9.7],
  [32, 203, 410.733333, 424.266667, 1147.02, 1160.553333, 417.023333, 36.98, 161, 9.7],
  [33, 202, 424.266667, 437.733333, 1183.01, 1196.476667, 431.426667, 35.99, 158, 8.2],
  [34, 202, 437.733333, 451.2, 1218.99, 1232.456667, 445.033333, 35.98, 155, 8.4],
  [35, 188, 451.2, 463.733333, 1257.97, 1270.503333, 457.77, 38.98, 155, 8.4],
  [36, 188, 463.733333, 476.266667, 1295.95, 1308.483333, 470.353333, 37.98, 155, 8.2],
  [37, 187, 476.266667, 488.733333, 1333.94, 1346.406667, 482.606667, 37.99, 158, 8.2],
  [38, 172, 488.733333, 500.2, 1370.92, 1382.386667, 494.823333, 36.98, 152, 8.9],
  [39, 188, 500.2, 512.733333, 1405.9, 1418.433333, 506.01, 34.98, 155, 9.9],
  [40, 187, 512.733333, 525.2, 1441.89, 1454.356667, 518.793333, 35.99, 161, 9.9],
  [41, 202, 525.2, 538.666667, 1478.87, 1492.336667, 531.98, 36.98, 158, 9.3],
  [42, 173, 538.666667, 550.2, 1517.85, 1529.383333, 543.516667, 38.98, 155, 9.5],
  [43, 188, 550.2, 562.733333, 1551.83, 1564.363333, 556.09, 33.98, 137, 9.5],
]

export const FALLBACK_CHAPTERS_V5: ChaptersV5Manifest = {
  schema: 'paloma.swimming.v5.chapters/1',
  fps: 15,
  width: 960,
  height: 682,
  totalMontageDurationS: 562.733333,
  totalSessionDurationS: 1501.883333,
  ouraSessionDurationS: 1587.351,
  loops: EMBEDDED_CHAPTER_TUPLES.map(
    ([loop, frameCount, outputStartS, outputEndS, sourceStartS, sourceEndSExact, turnOutputS, splitS, meanHr, met]) => ({
      loop,
      frameCount,
      outputStartS,
      outputEndS,
      outputLastFrameS: Math.max(outputStartS, outputEndS - 1 / 15),
      sourceStartS,
      sourceEndSExact,
      sourceSpanExactS: sourceEndSExact - sourceStartS,
      turnOutputS,
      splitS,
      meanHr,
      met,
    }),
  ),
}

/** Find active chapter covering media time tMedia in [outputStartS, outputEndS). */
export function findChapterAtMediaTime(tMedia: number, chapters: readonly ChapterV5[]): ChapterV5 {
  const n = chapters.length
  if (n === 0) return FALLBACK_CHAPTERS_V5.loops[0]
  if (tMedia <= chapters[0].outputStartS) return chapters[0]
  if (tMedia >= chapters[n - 1].outputEndS) return chapters[n - 1]

  let lo = 0
  let hi = n - 1
  while (lo <= hi) {
    const mid = (lo + hi) >> 1
    const c = chapters[mid]
    if (tMedia < c.outputStartS) {
      hi = mid - 1
    } else if (tMedia >= c.outputEndS) {
      lo = mid + 1
    } else {
      return c
    }
  }
  return chapters[Math.max(0, Math.min(n - 1, lo))]
}

/**
 * Exact piecewise-linear Oura clock forward map:
 * t_source = sourceStartS + (t_media - outputStartS) * (sourceEndSExact - sourceStartS) / (outputEndS - outputStartS)
 */
export function mediaTimeToSessionTime(tMedia: number, chapters: readonly ChapterV5[]): number {
  if (!chapters.length) return tMedia
  const c = findChapterAtMediaTime(tMedia, chapters)
  const clamped = Math.max(c.outputStartS, Math.min(c.outputEndS, tMedia))
  const outSpan = Math.max(1e-9, c.outputEndS - c.outputStartS)
  const u = (clamped - c.outputStartS) / outSpan
  return c.sourceStartS + u * (c.sourceEndSExact - c.sourceStartS)
}

/**
 * Exact piecewise-linear inverse Oura clock map:
 * Maps session clock tSession back to stitched montage mediaTime.
 * Inside any filmed segment [sourceStartS, sourceEndSExact], inverts to machine precision.
 * Across unfilmed turn-around gaps, snaps cleanly to the nearest chapter boundary.
 */
export function sessionTimeToMediaTime(tSession: number, chapters: readonly ChapterV5[]): number {
  const n = chapters.length
  if (n === 0) return 0
  if (tSession <= chapters[0].sourceStartS) return chapters[0].outputStartS
  const last = chapters[n - 1]
  if (tSession >= last.sourceEndSExact) return last.outputLastFrameS

  let lo = 0
  let hi = n - 1
  while (lo <= hi) {
    const mid = (lo + hi) >> 1
    const c = chapters[mid]
    if (tSession < c.sourceStartS) {
      hi = mid - 1
    } else if (tSession > c.sourceEndSExact) {
      lo = mid + 1
    } else {
      const srcSpan = Math.max(1e-9, c.sourceEndSExact - c.sourceStartS)
      const u = (tSession - c.sourceStartS) / srcSpan
      return c.outputStartS + u * (c.outputEndS - c.outputStartS)
    }
  }

  // tSession lies in unfilmed gap between chapters[hi] and chapters[lo]
  const prev = chapters[Math.max(0, hi)]
  const next = chapters[Math.min(n - 1, lo)]
  const dPrev = Math.abs(tSession - prev.sourceEndSExact)
  const dNext = Math.abs(next.sourceStartS - tSession)
  return dNext <= dPrev ? next.outputStartS : prev.outputStartS
}

// ============================================================================
// 3. SWM5 LITTLE-ENDIAN BINARY STREAM DECODER & ENCODER
// ============================================================================

export interface PresenceIntervalV5 {
  loop: number
  inS: number
  outS: number
}

export interface Swm5Header {
  version: number
  nFrames: number
  nJoints3d: number
  nBonesQuat: number
  nJoints2d: number
  nMuscles: number
  muscleNames: string[]
  phaseNames: string[]
  endian: 'little'
  noCrossCutInterp?: boolean
  fullClipContinuation?: boolean
  presence?: PresenceIntervalV5[]
  occludedBitMask?: number
  [key: string]: unknown
}

export interface Swm5Stream {
  header: Swm5Header
  timestampsMedia: Float32Array     // (N)
  points3d: Float32Array            // (N * 21 * 3)
  quatsXyzw: Float32Array           // (N * 13 * 4)
  proj2dNorm: Float32Array          // (N * 17 * 2)
  powerW: Float32Array              // (N)
  conf: Float32Array                // (N)
  segmentIds: Uint16Array           // (N) loop index 1..43
  phaseIds: Uint8Array              // (N) bits 0..1 = phase 0..3, bit 2 (4) = occluded
  musclesLr: Float32Array           // (N * M) in [0, 1]
  muscleUnc: Float32Array           // (N * M) in [0, 1]
  muscleNames: string[]
  channelPairByGroup: Record<MuscleGroupIdV5, [number, number]>
  presenceByLoop: Map<number, PresenceIntervalV5>
}

const IS_LITTLE_ENDIAN = (() => {
  const u16 = new Uint16Array([0x0102])
  return new Uint8Array(u16.buffer)[0] === 0x02
})()

function buildChannelPairMap(muscleNames: readonly string[]): Record<MuscleGroupIdV5, [number, number]> {
  const indexByName = new Map<string, number>()
  muscleNames.forEach((nm, idx) => indexByName.set(nm, idx))
  const out = {} as Record<MuscleGroupIdV5, [number, number]>
  for (const g of MUSCLE_GROUPS_V5) {
    const lIdx = indexByName.get(g.leftChannel) ?? g.defaultIdx[0]
    const rIdx = indexByName.get(g.rightChannel) ?? g.defaultIdx[1]
    out[g.id] = [lIdx, rIdx]
  }
  return out
}

/**
 * Exact little-endian SWM5 binary decoder matching spec_v5_contract.py (encode_session_v5_bin).
 */
export function decodeSwm5(input: ArrayBuffer | Uint8Array): Swm5Stream {
  let buf: ArrayBuffer
  let baseOffset = 0
  let byteLen: number

  if (input instanceof Uint8Array) {
    byteLen = input.byteLength
    if (input.byteOffset % 4 === 0) {
      buf = input.buffer as ArrayBuffer
      baseOffset = input.byteOffset
    } else {
      const copy = new Uint8Array(byteLen)
      copy.set(input)
      buf = copy.buffer
      baseOffset = 0
    }
  } else {
    buf = input
    byteLen = input.byteLength
  }

  if (byteLen < 12) {
    throw new Error(`SWM5 stream too short (${byteLen} bytes)`)
  }

  const dv = new DataView(buf, baseOffset, byteLen)
  const magic = String.fromCharCode(
    dv.getUint8(0),
    dv.getUint8(1),
    dv.getUint8(2),
    dv.getUint8(3),
  )
  if (magic !== SWM5_MAGIC_STR) {
    throw new Error(`Invalid SWM5 magic: ${magic}`)
  }

  const hdrLen = dv.getUint32(4, true)
  if (8 + hdrLen > byteLen) {
    throw new Error(`Corrupt SWM5 header length: ${hdrLen}`)
  }

  const hdrBytes = new Uint8Array(buf, baseOffset + 8, hdrLen)
  const header = JSON.parse(new TextDecoder('utf-8').decode(hdrBytes)) as Swm5Header
  const N = header.nFrames | 0
  const J3 = header.nJoints3d | 0
  const BQ = header.nBonesQuat | 0
  const J2 = header.nJoints2d | 0
  const M = header.nMuscles | 0

  if (J3 !== 21 || BQ !== 13 || J2 !== 17 || N < 0 || M <= 0) {
    throw new Error(`Unexpected SWM5 dimensions: N=${N}, J3=${J3}, BQ=${BQ}, J2=${J2}, M=${M}`)
  }

  let off = 8 + hdrLen

  const readF32 = (count: number): Float32Array => {
    const nBytes = count * 4
    if (off + nBytes > byteLen) throw new Error('SWM5 truncated in Float32 section')
    let arr: Float32Array
    if (IS_LITTLE_ENDIAN && (baseOffset + off) % 4 === 0) {
      arr = new Float32Array(buf, baseOffset + off, count)
    } else {
      arr = new Float32Array(count)
      for (let i = 0; i < count; i++) arr[i] = dv.getFloat32(off + i * 4, true)
    }
    off += nBytes
    return arr
  }

  const readU16 = (count: number): Uint16Array => {
    const nBytes = count * 2
    if (off + nBytes > byteLen) throw new Error('SWM5 truncated in Uint16 section')
    let arr: Uint16Array
    if (IS_LITTLE_ENDIAN && (baseOffset + off) % 2 === 0) {
      arr = new Uint16Array(buf, baseOffset + off, count)
    } else {
      arr = new Uint16Array(count)
      for (let i = 0; i < count; i++) arr[i] = dv.getUint16(off + i * 2, true)
    }
    off += nBytes
    return arr
  }

  const readU8 = (count: number): Uint8Array => {
    if (off + count > byteLen) throw new Error('SWM5 truncated in Uint8 section')
    const arr = new Uint8Array(buf, baseOffset + off, count)
    off += count
    return arr
  }

  const timestampsMedia = readF32(N)
  const points3d = readF32(N * 21 * 3)
  const quatsXyzw = readF32(N * 13 * 4)
  const proj2dNorm = readF32(N * 17 * 2)
  const powerW = readF32(N)
  const conf = readF32(N)
  const segmentIds = readU16(N)
  const phaseIds = readU8(N)

  const alignPad = (4 - ((N * 2 + N) % 4)) % 4
  off += alignPad

  const musclesRaw = readU8(N * M)
  const uncRaw = readU8(N * M)

  if (off !== byteLen) {
    throw new Error(`SWM5 trailing bytes mismatch: read ${off} of ${byteLen}`)
  }

  const inv255 = 1 / 255
  const musclesLr = new Float32Array(N * M)
  const muscleUnc = new Float32Array(N * M)
  for (let i = 0; i < N * M; i++) {
    musclesLr[i] = musclesRaw[i] * inv255
    muscleUnc[i] = uncRaw[i] * inv255
  }

  const muscleNames = Array.isArray(header.muscleNames) ? header.muscleNames : [...MUSCLE_ORDER_20]
  const presenceByLoop = new Map<number, PresenceIntervalV5>()
  if (Array.isArray(header.presence)) {
    for (const p of header.presence) {
      if (p && typeof p.loop === 'number' && typeof p.inS === 'number' && typeof p.outS === 'number') {
        presenceByLoop.set(p.loop, { loop: p.loop, inS: p.inS, outS: p.outS })
      }
    }
  } else if (N > 0) {
    // Fallback for legacy V5.0 binaries without header.presence: infer [firstTs, lastTs] per loop
    for (let i = 0; i < N; i++) {
      const seg = segmentIds[i]
      const tsVal = timestampsMedia[i]
      const cur = presenceByLoop.get(seg)
      if (!cur) {
        presenceByLoop.set(seg, { loop: seg, inS: tsVal, outS: tsVal })
      } else {
        if (tsVal < cur.inS) cur.inS = tsVal
        if (tsVal > cur.outS) cur.outS = tsVal
      }
    }
  }

  return {
    header,
    timestampsMedia,
    points3d,
    quatsXyzw,
    proj2dNorm,
    powerW,
    conf,
    segmentIds,
    phaseIds,
    musclesLr,
    muscleUnc,
    muscleNames,
    channelPairByGroup: buildChannelPairMap(muscleNames),
    presenceByLoop,
  }
}

// ============================================================================
// 4. CUT-AWARE SO(3) SLERP SAMPLER (ZERO BONE SHRINKAGE, ZERO CROSS-CUT INTERP)
// ============================================================================

export interface Swm5Sample {
  mediaTime: number
  segmentId: number
  phaseId: number
  phase: LoopPhase
  present: boolean
  /** True when swimmer is inside the [0..5.5 m] camera FoV; false during Option-1 5.5..18 m continuation. */
  inCameraZone: boolean
  occluded: boolean
  powerW: number
  conf: number
  points3d: Float32Array     // (21 * 3)
  quatsXyzw: Float32Array    // (13 * 4)
  proj2dNorm: Float32Array   // (17 * 2)
  muscles20: Float32Array    // (20) canonical MUSCLE_GROUPS_V5 L/R order
  unc20: Float32Array        // (20) canonical MUSCLE_GROUPS_V5 L/R uncertainty
}

export function createEmptySwm5Sample(): Swm5Sample {
  return {
    mediaTime: 0,
    segmentId: 1,
    phaseId: 0,
    phase: 'approach_crawl',
    present: false,
    inCameraZone: false,
    occluded: false,
    powerW: 0,
    conf: 0,
    points3d: new Float32Array(21 * 3),
    quatsXyzw: new Float32Array(13 * 4),
    proj2dNorm: new Float32Array(17 * 2),
    muscles20: new Float32Array(20),
    unc20: new Float32Array(20),
  }
}

/** Exact shortest-path unit quaternion SLERP (xyzw order, antipodal hemisphere safe). */
export function slerpQuatXyzw(
  ax: number, ay: number, az: number, aw: number,
  bx: number, by: number, bz: number, bw: number,
  t: number,
  out: Float32Array,
  outOff: number,
): void {
  let dot = ax * bx + ay * by + az * bz + aw * bw
  if (dot < 0) {
    dot = -dot
    bx = -bx
    by = -by
    bz = -bz
    bw = -bw
  }
  let s0: number
  let s1: number
  if (1 - dot > 1e-6) {
    const omega = Math.acos(Math.min(1, dot))
    const invSin = 1 / Math.sin(omega)
    s0 = Math.sin((1 - t) * omega) * invSin
    s1 = Math.sin(t * omega) * invSin
  } else {
    s0 = 1 - t
    s1 = t
  }
  const rx = s0 * ax + s1 * bx
  const ry = s0 * ay + s1 * by
  const rz = s0 * az + s1 * bz
  const rw = s0 * aw + s1 * bw
  const invN = 1 / Math.max(1e-12, Math.hypot(rx, ry, rz, rw))
  out[outOff] = rx * invN
  out[outOff + 1] = ry * invN
  out[outOff + 2] = rz * invN
  out[outOff + 3] = rw * invN
}

const _logPrev = new Float64Array(3)
const _logCurr = new Float64Array(3)
const _logNext = new Float64Array(3)

/** Exact SO(3) logarithm Log(qA^-1 * qB) in R^3 (shortest-arc hemisphere aligned, zero heap allocation). */
function quatRelLogXyzw(
  ax: number, ay: number, az: number, aw: number,
  bx: number, by: number, bz: number, bw: number,
  out3: Float64Array,
): void {
  if (ax * bx + ay * by + az * bz + aw * bw < 0) {
    bx = -bx
    by = -by
    bz = -bz
    bw = -bw
  }
  // qRel = conj(qA) * qB (xyzw)
  const rx = aw * bx - ax * bw - ay * bz + az * by
  const ry = aw * by + ax * bz - ay * bw - az * bx
  const rz = aw * bz - ax * by + ay * bx - az * bw
  const rw = Math.max(-1, Math.min(1, aw * bw + ax * bx + ay * by + az * bz))
  const vNorm = Math.hypot(rx, ry, rz)
  if (vNorm < 1e-7) {
    out3[0] = 2 * rx
    out3[1] = 2 * ry
    out3[2] = 2 * rz
    return
  }
  const theta = 2 * Math.atan2(vNorm, Math.max(1e-12, rw))
  const scale = theta / vNorm
  out3[0] = rx * scale
  out3[1] = ry * scale
  out3[2] = rz * scale
}

/**
 * 4-point C^1 Lie-algebra Cubic Hermite SO(3) quaternion spline (qPrev, qA, qB, qNext) at u in [0, 1].
 * - Exact endpoint interpolation: q(0) = qA, q(1) = qB.
 * - Reduces identically to geodesic SLERP(qA, qB, u) on constant-angular-velocity arcs.
 * - Eliminates 15 Hz C^0 angular-velocity corners on 60-120 Hz WebGL displays with zero heap allocation.
 */
function cubicHermiteQuatXyzw(
  quats: Float32Array,
  oPrev: number,
  oA: number,
  oB: number,
  oNext: number,
  hasPrev: boolean,
  hasNext: boolean,
  u: number,
  out: Float32Array,
  outOff: number,
): void {
  const ax = quats[oA]
  const ay = quats[oA + 1]
  const az = quats[oA + 2]
  const aw = quats[oA + 3]
  const bx = quats[oB]
  const by = quats[oB + 1]
  const bz = quats[oB + 2]
  const bw = quats[oB + 3]

  quatRelLogXyzw(ax, ay, az, aw, bx, by, bz, bw, _logCurr)
  let w0x = _logCurr[0]
  let w0y = _logCurr[1]
  let w0z = _logCurr[2]
  if (hasPrev) {
    quatRelLogXyzw(quats[oPrev], quats[oPrev + 1], quats[oPrev + 2], quats[oPrev + 3], ax, ay, az, aw, _logPrev)
    w0x = 0.5 * (_logPrev[0] + _logCurr[0])
    w0y = 0.5 * (_logPrev[1] + _logCurr[1])
    w0z = 0.5 * (_logPrev[2] + _logCurr[2])
  }

  let w1x = _logCurr[0]
  let w1y = _logCurr[1]
  let w1z = _logCurr[2]
  if (hasNext) {
    quatRelLogXyzw(bx, by, bz, bw, quats[oNext], quats[oNext + 1], quats[oNext + 2], quats[oNext + 3], _logNext)
    w1x = 0.5 * (_logCurr[0] + _logNext[0])
    w1y = 0.5 * (_logCurr[1] + _logNext[1])
    w1z = 0.5 * (_logCurr[2] + _logNext[2])
  }

  const u2 = u * u
  const u3 = u2 * u
  const h10 = u3 - 2 * u2 + u
  const h01 = -2 * u3 + 3 * u2
  const h11 = u3 - u2

  const vx = h10 * w0x + h01 * _logCurr[0] + h11 * w1x
  const vy = h10 * w0y + h01 * _logCurr[1] + h11 * w1y
  const vz = h10 * w0z + h01 * _logCurr[2] + h11 * w1z

  // q(u) = qA * Exp(v(u))
  const theta = Math.hypot(vx, vy, vz)
  let ex: number
  let ey: number
  let ez: number
  let ew: number
  if (theta < 1e-7) {
    ex = 0.5 * vx
    ey = 0.5 * vy
    ez = 0.5 * vz
    ew = 1
  } else {
    const half = 0.5 * theta
    const s = Math.sin(half) / theta
    ex = vx * s
    ey = vy * s
    ez = vz * s
    ew = Math.cos(half)
  }

  const qx = aw * ex + ax * ew + ay * ez - az * ey
  const qy = aw * ey - ax * ez + ay * ew + az * ex
  const qz = aw * ez + ax * ey - ay * ex + az * ew
  const qw = aw * ew - ax * ex - ay * ey - az * ez
  const invN = 1 / Math.max(1e-12, Math.hypot(qx, qy, qz, qw))
  out[outOff] = qx * invN
  out[outOff + 1] = qy * invN
  out[outOff + 2] = qz * invN
  out[outOff + 3] = qw * invN
}

/**
 * Fritsch-Carlson Monotone Cubic Hermite scalar interpolation (pPrev, pA, pB, pNext) at u in [0, 1].
 * Guarantees C^1 velocity continuity with 0.000 m overshoot at turn walls and waterline extrema.
 */
function monotoneCubicHermite1D(
  pPrev: number,
  pA: number,
  pB: number,
  pNext: number,
  hasPrev: boolean,
  hasNext: boolean,
  u: number,
): number {
  const d = pB - pA
  if (Math.abs(d) < 1e-9) return pA
  let m0 = d
  if (hasPrev) {
    const dPrev = pA - pPrev
    m0 = dPrev * d <= 0 ? 0 : 0.5 * (dPrev + d)
  }
  let m1 = d
  if (hasNext) {
    const dNext = pNext - pB
    m1 = d * dNext <= 0 ? 0 : 0.5 * (d + dNext)
  }
  // Fritsch-Carlson monotonicity clamp (alpha^2 + beta^2 <= 9)
  const alpha = m0 / d
  const beta = m1 / d
  const hyp = Math.hypot(alpha, beta)
  if (hyp > 3) {
    const tau = 3 / hyp
    m0 = tau * alpha * d
    m1 = tau * beta * d
  }
  const u2 = u * u
  const u3 = u2 * u
  return (2 * u3 - 3 * u2 + 1) * pA + (u3 - 2 * u2 + u) * m0 + (-2 * u3 + 3 * u2) * pB + (u3 - u2) * m1
}

/** Rotate vector v by unit quaternion q (xyzw) or its conjugate (conj = true). */
function quatRotateVec(
  qx: number, qy: number, qz: number, qw: number,
  vx: number, vy: number, vz: number,
  conj: boolean,
): [number, number, number] {
  if (conj) {
    qx = -qx
    qy = -qy
    qz = -qz
  }
  const tx = 2 * (qy * vz - qz * vy)
  const ty = 2 * (qz * vx - qx * vz)
  const tz = 2 * (qx * vy - qy * vx)
  return [
    vx + qw * tx + (qy * tz - qz * ty),
    vy + qw * ty + (qz * tx - qx * tz),
    vz + qw * tz + (qx * ty - qy * tx),
  ]
}

/**
 * Propagate child joint from interpolated parent joint along SLERPed bone quaternion,
 * guaranteeing 0.000 mm bone shrinkage at every sub-frame u in [0, 1] even during fast somersaults.
 */
function propagateRigidBoneJoint(
  ptsAll: Float32Array,
  quatsAll: Float32Array,
  iA: number,
  iB: number,
  parentJoint: number,
  childJoint: number,
  boneIdx: number,
  u: number,
  outPts: Float32Array,
  outQuats: Float32Array,
): void {
  const baseA = iA * 63
  const baseB = iB * 63
  const pOff = parentJoint * 3
  const cOff = childJoint * 3
  const qOffA = (iA * 13 + boneIdx) * 4
  const qOffB = (iB * 13 + boneIdx) * 4
  const qOut = boneIdx * 4

  const dax = ptsAll[baseA + cOff] - ptsAll[baseA + pOff]
  const day = ptsAll[baseA + cOff + 1] - ptsAll[baseA + pOff + 1]
  const daz = ptsAll[baseA + cOff + 2] - ptsAll[baseA + pOff + 2]

  const dbx = ptsAll[baseB + cOff] - ptsAll[baseB + pOff]
  const dby = ptsAll[baseB + cOff + 1] - ptsAll[baseB + pOff + 1]
  const dbz = ptsAll[baseB + cOff + 2] - ptsAll[baseB + pOff + 2]

  const lenA = Math.hypot(dax, day, daz)
  const lenB = Math.hypot(dbx, dby, dbz)
  const targetLen = lenA + (lenB - lenA) * u

  const locA = quatRotateVec(
    quatsAll[qOffA], quatsAll[qOffA + 1], quatsAll[qOffA + 2], quatsAll[qOffA + 3],
    dax, day, daz,
    true,
  )
  const locB = quatRotateVec(
    quatsAll[qOffB], quatsAll[qOffB + 1], quatsAll[qOffB + 2], quatsAll[qOffB + 3],
    dbx, dby, dbz,
    true,
  )

  let lx = locA[0] + (locB[0] - locA[0]) * u
  let ly = locA[1] + (locB[1] - locA[1]) * u
  let lz = locA[2] + (locB[2] - locA[2]) * u
  const locNorm = Math.hypot(lx, ly, lz)
  if (locNorm > 1e-8 && targetLen > 1e-8) {
    const s = targetLen / locNorm
    lx *= s
    ly *= s
    lz *= s
  }

  const rot = quatRotateVec(
    outQuats[qOut], outQuats[qOut + 1], outQuats[qOut + 2], outQuats[qOut + 3],
    lx, ly, lz,
    false,
  )
  outPts[cOff] = outPts[pOff] + rot[0]
  outPts[cOff + 1] = outPts[pOff + 1] + rot[1]
  outPts[cOff + 2] = outPts[pOff + 2] + rot[2]
}

function markAbsentSample(tMedia: number, segmentId: number, out: Swm5Sample): Swm5Sample {
  out.mediaTime = tMedia
  out.segmentId = segmentId
  out.present = false
  out.inCameraZone = false
  out.occluded = false
  out.powerW = 0
  out.conf = 0
  return out
}

const _qMidA = new Float32Array(4)
const _qMidB = new Float32Array(4)
const _qMidOut = new Float32Array(4)

function copyFrameExact(
  stream: Swm5Stream,
  idx: number,
  tMedia: number,
  out: Swm5Sample,
  inCam = true,
): Swm5Sample {
  out.mediaTime = tMedia
  out.segmentId = stream.segmentIds[idx]
  const rawPh = stream.phaseIds[idx]
  const phId = rawPh & 3
  out.phaseId = phId
  out.phase = PHASE_ID_TO_NAME[phId] ?? 'approach_crawl'
  out.present = true
  out.inCameraZone = inCam
  out.occluded = (rawPh & 4) !== 0
  out.powerW = stream.powerW[idx]
  out.conf = stream.conf[idx]

  const pOff = idx * 63
  for (let k = 0; k < 63; k++) out.points3d[k] = stream.points3d[pOff + k]

  const qOff = idx * 52
  for (let k = 0; k < 52; k++) out.quatsXyzw[k] = stream.quatsXyzw[qOff + k]

  const j2Off = idx * 34
  for (let k = 0; k < 34; k++) out.proj2dNorm[k] = stream.proj2dNorm[j2Off + k]

  const M = stream.header.nMuscles
  const mOff = idx * M
  for (let gIdx = 0; gIdx < MUSCLE_GROUPS_V5.length; gIdx++) {
    const g = MUSCLE_GROUPS_V5[gIdx]
    const [lCh, rCh] = stream.channelPairByGroup[g.id]
    out.muscles20[gIdx * 2] = lCh < M ? stream.musclesLr[mOff + lCh] : 0
    out.muscles20[gIdx * 2 + 1] = rCh < M ? stream.musclesLr[mOff + rCh] : 0
    out.unc20[gIdx * 2] = lCh < M ? stream.muscleUnc[mOff + lCh] : 0
    out.unc20[gIdx * 2 + 1] = rCh < M ? stream.muscleUnc[mOff + rCh] : 0
  }
  return out
}

/**
 * Cut-aware SWM5 sampler at exact presented video mediaTime (0 extrapolation lead!).
 * - Within the same segment & dt <= 0.25s: smooth root LERP + unit quaternion SLERP + rigid bone FK.
 * - Across any montage cut (segmentIds[i] !== segmentIds[i+1]) or gap > 0.25s: NEVER interpolates
 *   across the cut; snaps cleanly to the frame belonging to the active chapter.
 */
export function sampleSwm5AtMediaTime(
  stream: Swm5Stream,
  tMedia: number,
  chapters?: readonly ChapterV5[],
  target?: Swm5Sample,
): Swm5Sample {
  const out = target ?? createEmptySwm5Sample()
  const N = stream.header.nFrames
  if (N === 0) return markAbsentSample(tMedia, 1, out)

  // Authoritative offline presence interval check (Option 1 continues 3D swimming outside [inS, outS] when fullClipContinuation is packed!)
  const activeLoop = chapters && chapters.length > 0 ? findChapterAtMediaTime(tMedia, chapters).loop : -1
  let inCam = true
  if (activeLoop > 0 && stream.presenceByLoop.size > 0) {
    const interval = stream.presenceByLoop.get(activeLoop)
    inCam = Boolean(interval && tMedia >= interval.inS - 0.02 && tMedia <= interval.outS + 0.04)
    if (!inCam && !stream.header.fullClipContinuation) {
      return markAbsentSample(tMedia, activeLoop, out)
    }
  }

  const ts = stream.timestampsMedia
  if (tMedia < ts[0] - 0.04) {
    return markAbsentSample(tMedia, activeLoop > 0 ? activeLoop : stream.segmentIds[0], out)
  }
  if (tMedia > ts[N - 1] + 0.04) {
    return markAbsentSample(tMedia, activeLoop > 0 ? activeLoop : stream.segmentIds[N - 1], out)
  }
  if (N === 1 || tMedia <= ts[0]) {
    return copyFrameExact(stream, 0, tMedia, out, inCam)
  }
  if (tMedia >= ts[N - 1]) {
    return copyFrameExact(stream, N - 1, tMedia, out, inCam)
  }

  let lo = 0
  let hi = N - 1
  while (lo + 1 < hi) {
    const mid = (lo + hi) >> 1
    if (ts[mid] <= tMedia) lo = mid
    else hi = mid
  }

  const segLo = stream.segmentIds[lo]
  const segHi = stream.segmentIds[hi]
  const dt = ts[hi] - ts[lo]

  // Cut guard: NEVER interpolate across a montage chapter boundary or missing-frame gap
  if (segLo !== segHi || dt <= 1e-5 || dt > 0.25) {
    if (activeLoop > 0) {
      if (segLo === activeLoop && Math.abs(tMedia - ts[lo]) <= 0.12) return copyFrameExact(stream, lo, tMedia, out, inCam)
      if (segHi === activeLoop && Math.abs(tMedia - ts[hi]) <= 0.12) return copyFrameExact(stream, hi, tMedia, out, inCam)
      return markAbsentSample(tMedia, activeLoop, out)
    }
    const nearLo = Math.abs(tMedia - ts[lo])
    const nearHi = Math.abs(tMedia - ts[hi])
    if (Math.min(nearLo, nearHi) > 0.12) {
      return markAbsentSample(tMedia, nearLo <= nearHi ? segLo : segHi, out)
    }
    return copyFrameExact(stream, nearLo <= nearHi ? lo : hi, tMedia, out, inCam)
  }

  const u = Math.max(0, Math.min(1, (tMedia - ts[lo]) / dt))
  if (u <= 1e-4) return copyFrameExact(stream, lo, tMedia, out, inCam)
  if (u >= 1 - 1e-4) return copyFrameExact(stream, hi, tMedia, out, inCam)

  out.mediaTime = tMedia
  out.segmentId = segLo
  const rawPh = u < 0.5 ? stream.phaseIds[lo] : stream.phaseIds[hi]
  const phId = rawPh & 3
  out.phaseId = phId
  out.phase = PHASE_ID_TO_NAME[phId] ?? 'approach_crawl'
  out.present = true
  out.inCameraZone = inCam
  out.occluded = (rawPh & 4) !== 0
  out.powerW = stream.powerW[lo] + (stream.powerW[hi] - stream.powerW[lo]) * u
  out.conf = stream.conf[lo] + (stream.conf[hi] - stream.conf[lo]) * u

  // 1. C^1 4-point Lie-algebra Cubic Hermite SO(3) spline across all 13 canonical unit bone quaternions
  //    (strictly within the active chapter segment; never crosses a montage cut!)
  const hasPrevSeg = lo > 0 && stream.segmentIds[lo - 1] === segLo && ts[lo] - ts[lo - 1] <= 0.25
  const hasNextSeg = hi + 1 < N && stream.segmentIds[hi + 1] === segLo && ts[hi + 1] - ts[hi] <= 0.25
  const qBasePrev = (hasPrevSeg ? lo - 1 : lo) * 52
  const qBaseA = lo * 52
  const qBaseB = hi * 52
  const qBaseNext = (hasNextSeg ? hi + 1 : hi) * 52
  for (let b = 0; b < 13; b++) {
    const o = b * 4
    cubicHermiteQuatXyzw(
      stream.quatsXyzw,
      qBasePrev + o,
      qBaseA + o,
      qBaseB + o,
      qBaseNext + o,
      hasPrevSeg,
      hasNextSeg,
      u,
      out.quatsXyzw,
      o,
    )
  }

  // 2. Reconstruct 21 rigid joints from Fritsch-Carlson C^1 monotone pelvis root + splined bone quaternions (0 shrinkage, 0 wall/water overshoot!)
  const pPrev = (hasPrevSeg ? lo - 1 : lo) * 63
  const pA = lo * 63
  const pB = hi * 63
  const pNext = (hasNextSeg ? hi + 1 : hi) * 63

  // Pelvis center = 0.5 * (hip_L [11] + hip_R [12])
  const pelPrevX = 0.5 * (stream.points3d[pPrev + 33] + stream.points3d[pPrev + 36])
  const pelPrevY = 0.5 * (stream.points3d[pPrev + 34] + stream.points3d[pPrev + 37])
  const pelPrevZ = 0.5 * (stream.points3d[pPrev + 35] + stream.points3d[pPrev + 38])
  const pelAx = 0.5 * (stream.points3d[pA + 33] + stream.points3d[pA + 36])
  const pelAy = 0.5 * (stream.points3d[pA + 34] + stream.points3d[pA + 37])
  const pelAz = 0.5 * (stream.points3d[pA + 35] + stream.points3d[pA + 38])
  const pelBx = 0.5 * (stream.points3d[pB + 33] + stream.points3d[pB + 36])
  const pelBy = 0.5 * (stream.points3d[pB + 34] + stream.points3d[pB + 37])
  const pelBz = 0.5 * (stream.points3d[pB + 35] + stream.points3d[pB + 38])
  const pelNextX = 0.5 * (stream.points3d[pNext + 33] + stream.points3d[pNext + 36])
  const pelNextY = 0.5 * (stream.points3d[pNext + 34] + stream.points3d[pNext + 37])
  const pelNextZ = 0.5 * (stream.points3d[pNext + 35] + stream.points3d[pNext + 38])

  const pelX = monotoneCubicHermite1D(pelPrevX, pelAx, pelBx, pelNextX, hasPrevSeg, hasNextSeg, u)
  const pelY = monotoneCubicHermite1D(pelPrevY, pelAy, pelBy, pelNextY, hasPrevSeg, hasNextSeg, u)
  const pelZ = monotoneCubicHermite1D(pelPrevZ, pelAz, pelBz, pelNextZ, hasPrevSeg, hasNextSeg, u)

  // Hips (11, 12) rigidly attached to R_pelvis (bone 0)
  for (const hJoint of [11, 12]) {
    const hOff = hJoint * 3
    const hLocA = quatRotateVec(
      stream.quatsXyzw[qBaseA], stream.quatsXyzw[qBaseA + 1], stream.quatsXyzw[qBaseA + 2], stream.quatsXyzw[qBaseA + 3],
      stream.points3d[pA + hOff] - pelAx,
      stream.points3d[pA + hOff + 1] - pelAy,
      stream.points3d[pA + hOff + 2] - pelAz,
      true,
    )
    const hRot = quatRotateVec(
      out.quatsXyzw[0], out.quatsXyzw[1], out.quatsXyzw[2], out.quatsXyzw[3],
      hLocA[0], hLocA[1], hLocA[2],
      false,
    )
    out.points3d[hOff] = pelX + hRot[0]
    out.points3d[hOff + 1] = pelY + hRot[1]
    out.points3d[hOff + 2] = pelZ + hRot[2]
  }

  // Spine vector pelvis -> shoulder midpoint rotated via exact SO(3) SLERP of mid-spine frame
  // (replaces Euclidean chord LERP so fast somersaults never foreshorten or whip laterally!)
  const shMidAx = 0.5 * (stream.points3d[pA + 15] + stream.points3d[pA + 18])
  const shMidAy = 0.5 * (stream.points3d[pA + 16] + stream.points3d[pA + 19])
  const shMidAz = 0.5 * (stream.points3d[pA + 17] + stream.points3d[pA + 20])
  const shMidBx = 0.5 * (stream.points3d[pB + 15] + stream.points3d[pB + 18])
  const shMidBy = 0.5 * (stream.points3d[pB + 16] + stream.points3d[pB + 19])
  const shMidBz = 0.5 * (stream.points3d[pB + 17] + stream.points3d[pB + 20])

  const spAx = shMidAx - pelAx
  const spAy = shMidAy - pelAy
  const spAz = shMidAz - pelAz
  const spBx = shMidBx - pelBx
  const spBy = shMidBy - pelBy
  const spBz = shMidBz - pelBz
  const spTargetLen = Math.hypot(spAx, spAy, spAz) * (1 - u) + Math.hypot(spBx, spBy, spBz) * u

  slerpQuatXyzw(
    stream.quatsXyzw[qBaseA], stream.quatsXyzw[qBaseA + 1], stream.quatsXyzw[qBaseA + 2], stream.quatsXyzw[qBaseA + 3],
    stream.quatsXyzw[qBaseA + 4], stream.quatsXyzw[qBaseA + 5], stream.quatsXyzw[qBaseA + 6], stream.quatsXyzw[qBaseA + 7],
    0.5, _qMidA, 0,
  )
  slerpQuatXyzw(
    stream.quatsXyzw[qBaseB], stream.quatsXyzw[qBaseB + 1], stream.quatsXyzw[qBaseB + 2], stream.quatsXyzw[qBaseB + 3],
    stream.quatsXyzw[qBaseB + 4], stream.quatsXyzw[qBaseB + 5], stream.quatsXyzw[qBaseB + 6], stream.quatsXyzw[qBaseB + 7],
    0.5, _qMidB, 0,
  )
  slerpQuatXyzw(
    out.quatsXyzw[0], out.quatsXyzw[1], out.quatsXyzw[2], out.quatsXyzw[3],
    out.quatsXyzw[4], out.quatsXyzw[5], out.quatsXyzw[6], out.quatsXyzw[7],
    0.5, _qMidOut, 0,
  )
  const spLocA = quatRotateVec(_qMidA[0], _qMidA[1], _qMidA[2], _qMidA[3], spAx, spAy, spAz, true)
  const spLocB = quatRotateVec(_qMidB[0], _qMidB[1], _qMidB[2], _qMidB[3], spBx, spBy, spBz, true)
  let slx = spLocA[0] + (spLocB[0] - spLocA[0]) * u
  let sly = spLocA[1] + (spLocB[1] - spLocA[1]) * u
  let slz = spLocA[2] + (spLocB[2] - spLocA[2]) * u
  const slNorm = Math.hypot(slx, sly, slz)
  if (slNorm > 1e-8 && spTargetLen > 1e-8) {
    const s = spTargetLen / slNorm
    slx *= s
    sly *= s
    slz *= s
  }
  const spWorld = quatRotateVec(_qMidOut[0], _qMidOut[1], _qMidOut[2], _qMidOut[3], slx, sly, slz, false)
  const shMidX = pelX + spWorld[0]
  const shMidY = pelY + spWorld[1]
  const shMidZ = pelZ + spWorld[2]

  // Shoulders (5, 6) rigidly attached to R_thorax (bone 1)
  for (const sJoint of [5, 6]) {
    const sOff = sJoint * 3
    const sLocA = quatRotateVec(
      stream.quatsXyzw[qBaseA + 4], stream.quatsXyzw[qBaseA + 5], stream.quatsXyzw[qBaseA + 6], stream.quatsXyzw[qBaseA + 7],
      stream.points3d[pA + sOff] - shMidAx,
      stream.points3d[pA + sOff + 1] - shMidAy,
      stream.points3d[pA + sOff + 2] - shMidAz,
      true,
    )
    const sRot = quatRotateVec(
      out.quatsXyzw[4], out.quatsXyzw[5], out.quatsXyzw[6], out.quatsXyzw[7],
      sLocA[0], sLocA[1], sLocA[2],
      false,
    )
    out.points3d[sOff] = shMidX + sRot[0]
    out.points3d[sOff + 1] = shMidY + sRot[1]
    out.points3d[sOff + 2] = shMidZ + sRot[2]
  }

  // Head landmarks (0..4) rigidly attached to R_head (bone 2) around shMid
  for (let hj = 0; hj < 5; hj++) {
    const hOff = hj * 3
    const hLocA = quatRotateVec(
      stream.quatsXyzw[qBaseA + 8], stream.quatsXyzw[qBaseA + 9], stream.quatsXyzw[qBaseA + 10], stream.quatsXyzw[qBaseA + 11],
      stream.points3d[pA + hOff] - shMidAx,
      stream.points3d[pA + hOff + 1] - shMidAy,
      stream.points3d[pA + hOff + 2] - shMidAz,
      true,
    )
    const hRot = quatRotateVec(
      out.quatsXyzw[8], out.quatsXyzw[9], out.quatsXyzw[10], out.quatsXyzw[11],
      hLocA[0], hLocA[1], hLocA[2],
      false,
    )
    out.points3d[hOff] = shMidX + hRot[0]
    out.points3d[hOff + 1] = shMidY + hRot[1]
    out.points3d[hOff + 2] = shMidZ + hRot[2]
  }

  // Left arm: sh_L(5) -> el_L(7) [bone 3] -> wr_L(9) [bone 4] -> hd_L(17) [bone 4]
  propagateRigidBoneJoint(stream.points3d, stream.quatsXyzw, lo, hi, 5, 7, 3, u, out.points3d, out.quatsXyzw)
  propagateRigidBoneJoint(stream.points3d, stream.quatsXyzw, lo, hi, 7, 9, 4, u, out.points3d, out.quatsXyzw)
  propagateRigidBoneJoint(stream.points3d, stream.quatsXyzw, lo, hi, 9, 17, 4, u, out.points3d, out.quatsXyzw)

  // Right arm: sh_R(6) -> el_R(8) [bone 5] -> wr_R(10) [bone 6] -> hd_R(18) [bone 6]
  propagateRigidBoneJoint(stream.points3d, stream.quatsXyzw, lo, hi, 6, 8, 5, u, out.points3d, out.quatsXyzw)
  propagateRigidBoneJoint(stream.points3d, stream.quatsXyzw, lo, hi, 8, 10, 6, u, out.points3d, out.quatsXyzw)
  propagateRigidBoneJoint(stream.points3d, stream.quatsXyzw, lo, hi, 10, 18, 6, u, out.points3d, out.quatsXyzw)

  // Left leg: hip_L(11) -> kn_L(13) [bone 7] -> an_L(15) [bone 8] -> toe_L(19) [bone 9]
  propagateRigidBoneJoint(stream.points3d, stream.quatsXyzw, lo, hi, 11, 13, 7, u, out.points3d, out.quatsXyzw)
  propagateRigidBoneJoint(stream.points3d, stream.quatsXyzw, lo, hi, 13, 15, 8, u, out.points3d, out.quatsXyzw)
  propagateRigidBoneJoint(stream.points3d, stream.quatsXyzw, lo, hi, 15, 19, 9, u, out.points3d, out.quatsXyzw)

  // Right leg: hip_R(12) -> kn_R(14) [bone 10] -> an_R(16) [bone 11] -> toe_R(20) [bone 12]
  propagateRigidBoneJoint(stream.points3d, stream.quatsXyzw, lo, hi, 12, 14, 10, u, out.points3d, out.quatsXyzw)
  propagateRigidBoneJoint(stream.points3d, stream.quatsXyzw, lo, hi, 14, 16, 11, u, out.points3d, out.quatsXyzw)
  propagateRigidBoneJoint(stream.points3d, stream.quatsXyzw, lo, hi, 16, 20, 12, u, out.points3d, out.quatsXyzw)

  // 2D normalized overlay projection & 20-channel bilateral muscles + uncertainty
  const j2A = lo * 34
  const j2B = hi * 34
  for (let k = 0; k < 34; k++) {
    out.proj2dNorm[k] = stream.proj2dNorm[j2A + k] + (stream.proj2dNorm[j2B + k] - stream.proj2dNorm[j2A + k]) * u
  }

  const M = stream.header.nMuscles
  const mA = lo * M
  const mB = hi * M
  for (let gIdx = 0; gIdx < MUSCLE_GROUPS_V5.length; gIdx++) {
    const g = MUSCLE_GROUPS_V5[gIdx]
    const [lCh, rCh] = stream.channelPairByGroup[g.id]
    out.muscles20[gIdx * 2] =
      lCh < M ? stream.musclesLr[mA + lCh] + (stream.musclesLr[mB + lCh] - stream.musclesLr[mA + lCh]) * u : 0
    out.muscles20[gIdx * 2 + 1] =
      rCh < M ? stream.musclesLr[mA + rCh] + (stream.musclesLr[mB + rCh] - stream.musclesLr[mA + rCh]) * u : 0
    out.unc20[gIdx * 2] =
      lCh < M ? stream.muscleUnc[mA + lCh] + (stream.muscleUnc[mB + lCh] - stream.muscleUnc[mA + lCh]) * u : 0
    out.unc20[gIdx * 2 + 1] =
      rCh < M ? stream.muscleUnc[mA + rCh] + (stream.muscleUnc[mB + rCh] - stream.muscleUnc[mA + rCh]) * u : 0
  }

  return out
}

/**
 * Sample full-stroke-cycle (~2.64 s = ±1.32 s, covering one complete Left + Right freestyle stroke cycle)
 * bilateral mean activation within the current chapter so L/R % readouts reflect true bilateral balance
 * rather than jumping wildly between single-arm anti-phase pull snapshots (60% L / 10% R).
 */
export function sampleCycleSmoothedMuscles20(
  stream: Swm5Stream | null,
  tMedia: number,
  halfWindowS = 1.32,
  out?: Float32Array,
): Float32Array | null {
  if (!stream || stream.header.nFrames === 0) return null
  const N = stream.header.nFrames
  const M = stream.header.nMuscles
  const ts = stream.timestampsMedia
  const segs = stream.segmentIds
  const mLr = stream.musclesLr

  let lo = 0
  let hi = N - 1
  while (lo + 1 < hi) {
    const mid = (lo + hi) >> 1
    if (ts[mid] <= tMedia) lo = mid
    else hi = mid
  }
  const centerIdx = Math.abs(ts[hi] - tMedia) < Math.abs(tMedia - ts[lo]) ? hi : lo
  const seg0 = segs[centerIdx]
  const tMin = tMedia - halfWindowS
  const tMax = tMedia + halfWindowS

  let i0 = centerIdx
  while (i0 > 0 && segs[i0 - 1] === seg0 && ts[i0 - 1] >= tMin) i0--
  let i1 = centerIdx
  while (i1 + 1 < N && segs[i1 + 1] === seg0 && ts[i1 + 1] <= tMax) i1++

  const res = out ?? new Float32Array(20)
  res.fill(0)
  const count = Math.max(1, i1 - i0 + 1)
  const invCount = 1 / count

  for (let gIdx = 0; gIdx < MUSCLE_GROUPS_V5.length; gIdx++) {
    const [lCh, rCh] = stream.channelPairByGroup[MUSCLE_GROUPS_V5[gIdx].id]
    let sumL = 0
    let sumR = 0
    for (let k = i0; k <= i1; k++) {
      const mOff = k * M
      if (lCh < M) sumL += mLr[mOff + lCh]
      if (rCh < M) sumR += mLr[mOff + rCh]
    }
    res[gIdx * 2] = sumL * invCount
    res[gIdx * 2 + 1] = sumR * invCount
  }
  return res
}

// ============================================================================
// 5. FALLBACK GUARD: SYNTHESIZE SWM5 STREAM FROM EXISTING loop_*.json IF NEEDED
// ============================================================================

type Vec3 = [number, number, number]

function vSub(a: Vec3, b: Vec3): Vec3 {
  return [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
}
function vCross(a: Vec3, b: Vec3): Vec3 {
  return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]
}
function vDot(a: Vec3, b: Vec3): number {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
}
function vNorm(a: Vec3, fallback: Vec3 = [1, 0, 0]): Vec3 {
  const n = Math.hypot(a[0], a[1], a[2])
  return n > 1e-6 ? [a[0] / n, a[1] / n, a[2] / n] : fallback
}
function ortho(v: Vec3, axis: Vec3, fallback: Vec3): Vec3 {
  const d = vDot(v, axis)
  return vNorm([v[0] - axis[0] * d, v[1] - axis[1] * d, v[2] - axis[2] * d], fallback)
}

/** Convert 3x3 rotation columns (c0, c1, c2) into unit quaternion [x, y, z, w]. */
function colsToQuatXyzw(c0: Vec3, c1: Vec3, c2: Vec3, out: Float32Array, off: number): void {
  const m00 = c0[0], m01 = c1[0], m02 = c2[0]
  const m10 = c0[1], m11 = c1[1], m12 = c2[1]
  const m20 = c0[2], m21 = c1[2], m22 = c2[2]
  const tr = m00 + m11 + m22
  let x: number, y: number, z: number, w: number
  if (tr > 0) {
    const s = Math.sqrt(tr + 1) * 2
    w = 0.25 * s
    x = (m21 - m12) / s
    y = (m02 - m20) / s
    z = (m10 - m01) / s
  } else if (m00 > m11 && m00 > m22) {
    const s = Math.sqrt(Math.max(1e-12, 1 + m00 - m11 - m22)) * 2
    w = (m21 - m12) / s
    x = 0.25 * s
    y = (m01 + m10) / s
    z = (m02 + m20) / s
  } else if (m11 > m22) {
    const s = Math.sqrt(Math.max(1e-12, 1 + m11 - m00 - m22)) * 2
    w = (m02 - m20) / s
    x = (m01 + m10) / s
    y = 0.25 * s
    z = (m12 + m21) / s
  } else {
    const s = Math.sqrt(Math.max(1e-12, 1 + m22 - m00 - m11)) * 2
    w = (m10 - m01) / s
    x = (m02 + m20) / s
    y = (m12 + m21) / s
    z = 0.25 * s
  }
  const inv = 1 / Math.max(1e-12, Math.hypot(x, y, z, w))
  out[off] = x * inv
  out[off + 1] = y * inv
  out[off + 2] = z * inv
  out[off + 3] = w * inv
}

/** Derive the exact 13 canonical SO(3) bone quaternions from 21 3D joints when session_v5.bin isn't packed yet. */
function deriveBoneQuatsFromPoints3d(pts: Vec3[], out: Float32Array, baseOff: number): void {
  const pelMid: Vec3 = [0.5 * (pts[11][0] + pts[12][0]), 0.5 * (pts[11][1] + pts[12][1]), 0.5 * (pts[11][2] + pts[12][2])]
  const shMid: Vec3 = [0.5 * (pts[5][0] + pts[6][0]), 0.5 * (pts[5][1] + pts[6][1]), 0.5 * (pts[5][2] + pts[6][2])]
  const spineDir = vNorm(vSub(shMid, pelMid), [1, 0, 0])

  // 0: R_pelvis (+Z = hip_R - hip_L, +X = cranial, +Y = Z x X = ventral)
  const pelZ = vNorm(vSub(pts[12], pts[11]), [0, 0, 1])
  const pelX = ortho(spineDir, pelZ, [1, 0, 0])
  const pelY = vNorm(vCross(pelZ, pelX), [0, 1, 0])
  colsToQuatXyzw(pelX, pelY, pelZ, out, baseOff + 0)

  // 1: R_thorax (+Z = sh_R - sh_L, +X = cranial, +Y = Z x X = ventral)
  const thZ = vNorm(vSub(pts[6], pts[5]), [0, 0, 1])
  const thX = ortho(spineDir, thZ, [1, 0, 0])
  const thY = vNorm(vCross(thZ, thX), [0, 1, 0])
  colsToQuatXyzw(thX, thY, thZ, out, baseOff + 4)

  // 2: R_head (+Z = ear_R - ear_L, +Y = facial toward nose, +X = Y x Z = cranial)
  const earMid: Vec3 = [0.5 * (pts[3][0] + pts[4][0]), 0.5 * (pts[3][1] + pts[4][1]), 0.5 * (pts[3][2] + pts[4][2])]
  const hdZ = vNorm(vSub(pts[4], pts[3]), thZ)
  const hdY = ortho(vSub(pts[0], earMid), hdZ, thY)
  const hdX = vNorm(vCross(hdY, hdZ), thX)
  colsToQuatXyzw(hdX, hdY, hdZ, out, baseOff + 8)

  // Helper for arm chains (3,4 = L; 5,6 = R): +X = distal, +Y = elbow-flexion side
  const buildArm = (sh: Vec3, el: Vec3, wr: Vec3, uaIdx: number, faIdx: number) => {
    const uaX = vNorm(vSub(el, sh), thX)
    const faRaw = vNorm(vSub(wr, el), uaX)
    const bendSin = Math.hypot(...vCross(uaX, faRaw))
    const uaY = bendSin > 0.12 ? ortho(faRaw, uaX, thY) : ortho(thY, uaX, [0, 1, 0])
    const uaZ = vNorm(vCross(uaX, uaY), thZ)
    colsToQuatXyzw(uaX, uaY, uaZ, out, baseOff + uaIdx * 4)

    const faX = faRaw
    const faZ = ortho(uaZ, faX, thZ)
    const faY = vNorm(vCross(faZ, faX), uaY)
    colsToQuatXyzw(faX, faY, faZ, out, baseOff + faIdx * 4)
  }
  buildArm(pts[5], pts[7], pts[9], 3, 4)
  buildArm(pts[6], pts[8], pts[10], 5, 6)

  // Helper for leg chains (7,8,9 = L; 10,11,12 = R): -X = distal (so +X = proximal), +Y = anterior quads
  const buildLeg = (hip: Vec3, kn: Vec3, an: Vec3, toe: Vec3, thIdx: number, shkIdx: number, ftIdx: number) => {
    const fmX = vNorm(vSub(hip, kn), pelX)
    const shkDist = vNorm(vSub(an, kn), [-fmX[0], -fmX[1], -fmX[2]])
    const kneeSin = Math.hypot(...vCross(fmX, shkDist))
    // Shank flexes toward -Y -> +Y is opposite to shank bend component
    const negShk = [-shkDist[0], -shkDist[1], -shkDist[2]] as Vec3
    const fmY = kneeSin > 0.12 ? ortho(negShk, fmX, pelY) : ortho(pelY, fmX, [0, 1, 0])
    const fmZ = vNorm(vCross(fmX, fmY), pelZ)
    colsToQuatXyzw(fmX, fmY, fmZ, out, baseOff + thIdx * 4)

    const skX = vNorm(vSub(kn, an), fmX)
    const skZ = ortho(fmZ, skX, pelZ)
    const skY = vNorm(vCross(skZ, skX), fmY)
    colsToQuatXyzw(skX, skY, skZ, out, baseOff + shkIdx * 4)

    const ftX = vNorm(vSub(an, toe), skX)
    const ftZ = ortho(skZ, ftX, pelZ)
    const ftY = vNorm(vCross(ftZ, ftX), skY)
    colsToQuatXyzw(ftX, ftY, ftZ, out, baseOff + ftIdx * 4)
  }
  buildLeg(pts[11], pts[13], pts[15], pts[19], 7, 8, 9)
  buildLeg(pts[12], pts[14], pts[16], pts[20], 10, 11, 12)
}

/**
 * Build an in-memory Swm5Stream from legacy per-loop JSON frames while session_v5.bin is not yet present.
 * Leaves public/swimming/poses/loop_*.json completely untouched.
 */
export function buildFallbackSwm5FromLegacyLoops(
  posesByLoop: Record<number, LoopPoseFrame[]>,
  chapters: readonly ChapterV5[],
): Swm5Stream {
  const validEntries: { ch: ChapterV5; frame: LoopPoseFrame }[] = []
  for (const ch of chapters) {
    const frames = posesByLoop[ch.loop]
    if (!frames || !frames.length) continue
    for (const f of frames) {
      if (!f.points3d || f.points3d.length < 21) continue
      const tMedia = ch.outputStartS + f.t
      if (tMedia > ch.outputEndS + 0.02) break
      validEntries.push({ ch, frame: f })
    }
  }

  const N = validEntries.length
  const M = 20
  const timestampsMedia = new Float32Array(N)
  const points3d = new Float32Array(N * 63)
  const quatsXyzw = new Float32Array(N * 52)
  const proj2dNorm = new Float32Array(N * 34)
  const powerW = new Float32Array(N)
  const conf = new Float32Array(N)
  const segmentIds = new Uint16Array(N)
  const phaseIds = new Uint8Array(N)
  const musclesLr = new Float32Array(N * M)
  const muscleUnc = new Float32Array(N * M)

  for (let i = 0; i < N; i++) {
    const { ch, frame } = validEntries[i]
    timestampsMedia[i] = Math.min(ch.outputEndS - 1e-4, ch.outputStartS + frame.t)
    segmentIds[i] = ch.loop
    phaseIds[i] = PHASE_NAME_TO_ID[frame.phase] ?? 0
    powerW[i] = frame.pW ?? 0
    const cf = frame.conf ?? 0.5
    conf[i] = cf

    const pts = frame.points3d as Vec3[]
    // Place swimmer x slightly offset by (cx - 0.5) * 4.2m for natural lane progression in fallback
    const xLane = ((frame.cx ?? 0.5) - 0.5) * 4.2
    const shiftedPts: Vec3[] = new Array(21)
    for (let j = 0; j < 21; j++) {
      const px = pts[j][0] + xLane
      const py = pts[j][1]
      const pz = pts[j][2]
      shiftedPts[j] = [px, py, pz]
      points3d[i * 63 + j * 3] = px
      points3d[i * 63 + j * 3 + 1] = py
      points3d[i * 63 + j * 3 + 2] = pz
    }
    deriveBoneQuatsFromPoints3d(shiftedPts, quatsXyzw, i * 52)

    for (let j = 0; j < 17; j++) {
      const pt2 = frame.points[j]
      proj2dNorm[i * 34 + j * 2] = pt2 ? pt2[0] : -1
      proj2dNorm[i * 34 + j * 2 + 1] = pt2 ? pt2[1] : -1
    }

    // Remap legacy 20-channel V4 musclesLR into canonical V5 MUSCLE_ORDER_20
    const lr = frame.musclesLR
    const m10 = frame.muscles
    const mOff = i * M
    if (lr && lr.length >= 20) {
      musclesLr[mOff + 0] = lr[0]   // lats_L
      musclesLr[mOff + 1] = lr[1]   // lats_R
      musclesLr[mOff + 2] = lr[2]   // pecs_L
      musclesLr[mOff + 3] = lr[3]   // pecs_R
      musclesLr[mOff + 4] = lr[4]   // deltoids_L
      musclesLr[mOff + 5] = lr[5]   // deltoids_R
      musclesLr[mOff + 6] = lr[8]   // biceps_L (V4 8,9 -> V5 6,7)
      musclesLr[mOff + 7] = lr[9]   // biceps_R
      musclesLr[mOff + 8] = lr[6]   // triceps_L (V4 6,7 -> V5 8,9)
      musclesLr[mOff + 9] = lr[7]   // triceps_R
      musclesLr[mOff + 10] = Math.max(lr[10], lr[12] * 0.85) // core_L
      musclesLr[mOff + 11] = Math.max(lr[11], lr[12] * 0.85) // core_R
      musclesLr[mOff + 12] = lr[16] // glutes_L
      musclesLr[mOff + 13] = lr[17] // glutes_R
      musclesLr[mOff + 14] = lr[14] // quads_L
      musclesLr[mOff + 15] = lr[15] // quads_R
      musclesLr[mOff + 16] = lr[16] * 0.9 // hamstrings_L
      musclesLr[mOff + 17] = lr[17] * 0.9 // hamstrings_R
      musclesLr[mOff + 18] = lr[18] // calves_L
      musclesLr[mOff + 19] = lr[19] // calves_R
    } else if (m10 && m10.length >= 10) {
      const pairs = [m10[0], m10[1], m10[2], m10[4], m10[3], m10[5], m10[8], m10[7], m10[8] * 0.9, m10[9]]
      for (let g = 0; g < 10; g++) {
        musclesLr[mOff + g * 2] = pairs[g]
        musclesLr[mOff + g * 2 + 1] = pairs[g]
      }
    }

    // Honest uncertainty derived from observation confidence (higher when occluded)
    const baseUnc = Math.max(0.08, Math.min(0.55, (1 - cf) * 0.55))
    for (let k = 0; k < M; k++) {
      muscleUnc[mOff + k] = k >= 18 || k === 10 || k === 11 ? Math.min(0.65, baseUnc + 0.08) : baseUnc
    }
  }

  const muscleNames = [...MUSCLE_ORDER_20]
  const presenceByLoop = new Map<number, PresenceIntervalV5>()
  for (let i = 0; i < N; i++) {
    const seg = segmentIds[i]
    const tsVal = timestampsMedia[i]
    const cur = presenceByLoop.get(seg)
    if (!cur) {
      presenceByLoop.set(seg, { loop: seg, inS: tsVal, outS: tsVal })
    } else {
      if (tsVal < cur.inS) cur.inS = tsVal
      if (tsVal > cur.outS) cur.outS = tsVal
    }
  }
  return {
    header: {
      version: SWM5_VERSION,
      nFrames: N,
      nJoints3d: 21,
      nBonesQuat: 13,
      nJoints2d: 17,
      nMuscles: M,
      muscleNames,
      phaseNames: [...PHASE_ID_TO_NAME],
      endian: 'little',
      noCrossCutInterp: true,
      fallback: true,
    },
    timestampsMedia,
    points3d,
    quatsXyzw,
    proj2dNorm,
    powerW,
    conf,
    segmentIds,
    phaseIds,
    musclesLr,
    muscleUnc,
    muscleNames,
    channelPairByGroup: buildChannelPairMap(muscleNames),
    presenceByLoop,
  }
}

// ============================================================================
// 6. CUMULATIVE BILATERAL MUSCLE VOLUME OVER TIME (MECHANICAL WORK IN kJ)
// ============================================================================

export interface MuscleVolumeTimeline {
  /** Frame timestamps (N) copied from stream.timestampsMedia. */
  timestamps: Float32Array
  /** Prefix-sum cumulative mechanical work share in kJ per canonical channel (N * 20). */
  cumKj20: Float32Array
  /** Prefix-sum total mechanical work across all 20 channels in kJ (N). */
  cumTotalKj: Float32Array
  /** Total mechanical work at end of session in kJ. */
  totalSessionKj: number
  /** Peak single-channel cumulative work at end of session in kJ (shared bar/sparkline scale). */
  maxChannelTotalKj: number
  /** Full montage duration in seconds. */
  totalDurationS: number
  /** Downsampled sparkline grid timestamps (S) spanning [0, totalDurationS]. */
  sparkTimes: Float32Array
  /** Downsampled cumulative kJ curves per canonical channel (20 * S). */
  sparkKjByChannel: Float32Array[]
}

/**
 * Partition instantaneous positive mechanical power `stream.powerW[i]` across the 20 muscle channels
 * using Zajac–Hill force-moment capacity (`F_max * r_eff`), active drive above resting tone (`a - a_rest`),
 * limb water submergence, phase mechanics (`flip_turn` 2.8 BW closed-chain push-off vs `underwater_glide`
 * streamline vs `crawl` stroke), and 3D joint shortening rates from `stream.points3d`.
 * Also tracks active isometric hold rate `[0..1]` for postural/anchor stabilizers (Biceps EVF catch & Core trim).
 */
function computeStreamMechanicalPower20(
  stream: Swm5Stream,
  pairIdx: readonly [number, number][],
): {
  power20: Float32Array
  bicepsIsoRate: Float32Array
  coreIsoRate: Float32Array
} {
  const N = stream.header.nFrames | 0
  const M = stream.header.nMuscles | 0
  const power20 = new Float32Array(Math.max(1, N) * 20)
  const bicepsIsoRate = new Float32Array(Math.max(1, N))
  const coreIsoRate = new Float32Array(Math.max(1, N))
  if (N <= 0) return { power20, bicepsIsoRate, coreIsoRate }

  const ts = stream.timestampsMedia
  const pts = stream.points3d
  const pW = stream.powerW
  const segs = stream.segmentIds
  const phs = stream.phaseIds
  const mLr = stream.musclesLr

  const cranL = new Float32Array(N)
  const cranR = new Float32Array(N)
  const elFlexL = new Float32Array(N)
  const elFlexR = new Float32Array(N)
  const subArmL = new Float32Array(N)
  const subArmR = new Float32Array(N)
  const twistAng = new Float32Array(N)
  const knFlexL = new Float32Array(N)
  const knFlexR = new Float32Array(N)
  const ankVentL = new Float32Array(N)
  const ankVentR = new Float32Array(N)
  const ankPfL = new Float32Array(N)
  const ankPfR = new Float32Array(N)

  for (let i = 0; i < N; i++) {
    const b = i * 63
    const shLx = pts[b + 15], shLy = pts[b + 16], shLz = pts[b + 17]
    const shRx = pts[b + 18], shRy = pts[b + 19], shRz = pts[b + 20]
    const elLx = pts[b + 21], elLy = pts[b + 22], elLz = pts[b + 23]
    const elRx = pts[b + 24], elRy = pts[b + 25], elRz = pts[b + 26]
    const wrLx = pts[b + 27], wrLy = pts[b + 28], wrLz = pts[b + 29]
    const wrRx = pts[b + 30], wrRy = pts[b + 31], wrRz = pts[b + 32]
    const hpLx = pts[b + 33], hpLy = pts[b + 34], hpLz = pts[b + 35]
    const hpRx = pts[b + 36], hpRy = pts[b + 37], hpRz = pts[b + 38]
    const knLx = pts[b + 39], knLy = pts[b + 40], knLz = pts[b + 41]
    const knRx = pts[b + 42], knRy = pts[b + 43], knRz = pts[b + 44]
    const anLx = pts[b + 45], anLy = pts[b + 46], anLz = pts[b + 47]
    const anRx = pts[b + 48], anRy = pts[b + 49], anRz = pts[b + 50]
    const toLx = pts[b + 57], toLy = pts[b + 58], toLz = pts[b + 59]
    const toRx = pts[b + 60], toRy = pts[b + 61], toRz = pts[b + 62]

    let ucx = 0.5 * (shLx + shRx - hpLx - hpRx)
    let ucy = 0.5 * (shLy + shRy - hpLy - hpRy)
    let ucz = 0.5 * (shLz + shRz - hpLz - hpRz)
    const ucInv = 1 / Math.max(1e-8, Math.hypot(ucx, ucy, ucz))
    ucx *= ucInv; ucy *= ucInv; ucz *= ucInv

    let pzx = hpRx - hpLx, pzy = hpRy - hpLy, pzz = hpRz - hpLz
    const pzInv = 1 / Math.max(1e-8, Math.hypot(pzx, pzy, pzz))
    pzx *= pzInv; pzy *= pzInv; pzz *= pzInv

    // Ventral pelvis direction pel_y = norm(pel_z x u_cran)
    let pyx = pzy * ucz - pzz * ucy
    let pyy = pzz * ucx - pzx * ucz
    let pyz = pzx * ucy - pzy * ucx
    const pyInv = 1 / Math.max(1e-8, Math.hypot(pyx, pyy, pyz))
    pyx *= pyInv; pyy *= pyInv; pyz *= pyInv

    let tzx = shRx - shLx, tzy = shRy - shLy, tzz = shRz - shLz
    const tzInv = 1 / Math.max(1e-8, Math.hypot(tzx, tzy, tzz))
    tzx *= tzInv; tzy *= tzInv; tzz *= tzInv

    const cosTw = Math.max(-1, Math.min(1, tzx * pzx + tzy * pzy + tzz * pzz))
    const cxTw = pzy * tzz - pzz * tzy
    const cyTw = pzz * tzx - pzx * tzz
    const czTw = pzx * tzy - pzy * tzx
    const sinTw = cxTw * ucx + cyTw * ucy + czTw * ucz
    const twRaw = Math.atan2(sinTw, cosTw)
    twistAng[i] = Number.isFinite(twRaw) ? twRaw : 0

    let uaLx = elLx - shLx, uaLy = elLy - shLy, uaLz = elLz - shLz
    const uaLInv = 1 / Math.max(1e-8, Math.hypot(uaLx, uaLy, uaLz))
    uaLx *= uaLInv; uaLy *= uaLInv; uaLz *= uaLInv
    let faLx = wrLx - elLx, faLy = wrLy - elLy, faLz = wrLz - elLz
    const faLInv = 1 / Math.max(1e-8, Math.hypot(faLx, faLy, faLz))
    faLx *= faLInv; faLy *= faLInv; faLz *= faLInv

    let uaRx = elRx - shRx, uaRy = elRy - shRy, uaRz = elRz - shRz
    const uaRInv = 1 / Math.max(1e-8, Math.hypot(uaRx, uaRy, uaRz))
    uaRx *= uaRInv; uaRy *= uaRInv; uaRz *= uaRInv
    let faRx = wrRx - elRx, faRy = wrRy - elRy, faRz = wrRz - elRz
    const faRInv = 1 / Math.max(1e-8, Math.hypot(faRx, faRy, faRz))
    faRx *= faRInv; faRy *= faRInv; faRz *= faRInv

    cranL[i] = Number.isFinite(uaLx * ucx + uaLy * ucy + uaLz * ucz) ? uaLx * ucx + uaLy * ucy + uaLz * ucz : 0
    cranR[i] = Number.isFinite(uaRx * ucx + uaRy * ucy + uaRz * ucz) ? uaRx * ucx + uaRy * ucy + uaRz * ucz : 0
    const dotElL = uaLx * faLx + uaLy * faLy + uaLz * faLz
    const dotElR = uaRx * faRx + uaRy * faRy + uaRz * faRz
    elFlexL[i] = Number.isFinite(dotElL) ? Math.acos(Math.max(-1, Math.min(1, dotElL))) : 0.4
    elFlexR[i] = Number.isFinite(dotElR) ? Math.acos(Math.max(-1, Math.min(1, dotElR))) : 0.4
    const yArmL = 0.5 * (elLy + wrLy)
    const yArmR = 0.5 * (elRy + wrRy)
    subArmL[i] = Number.isFinite(yArmL) ? Math.max(0, Math.min(1, (yArmL + 0.03) / 0.1)) : 0.5
    subArmR[i] = Number.isFinite(yArmR) ? Math.max(0, Math.min(1, (yArmR + 0.03) / 0.1)) : 0.5

    let thLx = knLx - hpLx, thLy = knLy - hpLy, thLz = knLz - hpLz
    const thLInv = 1 / Math.max(1e-8, Math.hypot(thLx, thLy, thLz))
    thLx *= thLInv; thLy *= thLInv; thLz *= thLInv
    let skLx = anLx - knLx, skLy = anLy - knLy, skLz = anLz - knLz
    const skLInv = 1 / Math.max(1e-8, Math.hypot(skLx, skLy, skLz))
    skLx *= skLInv; skLy *= skLInv; skLz *= skLInv
    let ftLx = toLx - anLx, ftLy = toLy - anLy, ftLz = toLz - anLz
    const ftLInv = 1 / Math.max(1e-8, Math.hypot(ftLx, ftLy, ftLz))
    ftLx *= ftLInv; ftLy *= ftLInv; ftLz *= ftLInv

    let thRx = knRx - hpRx, thRy = knRy - hpRy, thRz = knRz - hpRz
    const thRInv = 1 / Math.max(1e-8, Math.hypot(thRx, thRy, thRz))
    thRx *= thRInv; thRy *= thRInv; thRz *= thRInv
    let skRx = anRx - knRx, skRy = anRy - knRy, skRz = anRz - knRz
    const skRInv = 1 / Math.max(1e-8, Math.hypot(skRx, skRy, skRz))
    skRx *= skRInv; skRy *= skRInv; skRz *= skRInv
    let ftRx = toRx - anRx, ftRy = toRy - anRy, ftRz = toRz - anRz
    const ftRInv = 1 / Math.max(1e-8, Math.hypot(ftRx, ftRy, ftRz))
    ftRx *= ftRInv; ftRy *= ftRInv; ftRz *= ftRInv

    const dotKnL = thLx * skLx + thLy * skLy + thLz * skLz
    const dotKnR = thRx * skRx + thRy * skRy + thRz * skRz
    knFlexL[i] = Number.isFinite(dotKnL) ? Math.acos(Math.max(-1, Math.min(1, dotKnL))) : 0.25
    knFlexR[i] = Number.isFinite(dotKnR) ? Math.acos(Math.max(-1, Math.min(1, dotKnR))) : 0.25
    const avL = (anLx - hpLx) * pyx + (anLy - hpLy) * pyy + (anLz - hpLz) * pyz
    const avR = (anRx - hpRx) * pyx + (anRy - hpRy) * pyy + (anRz - hpRz) * pyz
    ankVentL[i] = Number.isFinite(avL) ? avL : 0
    ankVentR[i] = Number.isFinite(avR) ? avR : 0
    // Included dorsiflexion angle between distal shank (an - kn) and foot (toe - an):
    // 90 deg dorsiflexed wall plant -> ~1.51 rad; pointed-toe plantarflexion -> ~0.14 rad (decreasing = concentric plantarflexion!)
    const dotAnkL = skLx * ftLx + skLy * ftLy + skLz * ftLz
    const dotAnkR = skRx * ftRx + skRy * ftRy + skRz * ftRz
    ankPfL[i] = Number.isFinite(dotAnkL) ? Math.acos(Math.max(-1, Math.min(1, dotAnkL))) : 0.3
    ankPfR[i] = Number.isFinite(dotAnkR) ? Math.acos(Math.max(-1, Math.min(1, dotAnkR))) : 0.3
  }

  const wBuf = new Float64Array(20)
  const actBuf = new Float64Array(20)

  for (let i = 0; i < N; i++) {
    const i0 = i > 0 && segs[i] === segs[i - 1] && ts[i] - ts[i - 1] > 0 && ts[i] - ts[i - 1] <= 0.25 ? i - 1 : i
    const i1 =
      i + 1 < N && segs[i + 1] === segs[i] && ts[i + 1] - ts[i] > 0 && ts[i + 1] - ts[i] <= 0.25 ? i + 1 : i
    const hasSpan = i1 > i0
    const dt = hasSpan ? Math.max(1e-3, ts[i1] - ts[i0]) : 0.0667
    const ph = phs[i] & 3
    const isTurn = ph === 1
    const isGlide = ph === 2
    const isCrawl = ph === 0 || ph === 3

    const pullL = hasSpan ? Math.min(2.6, Math.max(0, -(cranL[i1] - cranL[i0]) / dt)) : 0.6
    const pullR = hasSpan ? Math.min(2.6, Math.max(0, -(cranR[i1] - cranR[i0]) / dt)) : 0.6
    const recL = hasSpan ? Math.min(2.6, Math.max(0, (cranL[i1] - cranL[i0]) / dt)) : 0.4
    const recR = hasSpan ? Math.min(2.6, Math.max(0, (cranR[i1] - cranR[i0]) / dt)) : 0.4

    const dElL = hasSpan ? (elFlexL[i1] - elFlexL[i0]) / dt : 0
    const dElR = hasSpan ? (elFlexR[i1] - elFlexR[i0]) / dt : 0
    const elFlxL = hasSpan ? Math.min(3.0, Math.max(0, dElL)) : 0.1
    const elFlxR = hasSpan ? Math.min(3.0, Math.max(0, dElR)) : 0.1
    const elExtL = hasSpan ? Math.min(3.5, Math.max(0, -dElL)) : 0.4
    const elExtR = hasSpan ? Math.min(3.5, Math.max(0, -dElR)) : 0.4

    let dTw = hasSpan ? twistAng[i1] - twistAng[i0] : 0
    if (dTw > Math.PI) dTw -= 2 * Math.PI
    else if (dTw < -Math.PI) dTw += 2 * Math.PI
    const twRate = hasSpan ? Math.min(2.5, Math.abs(dTw) / dt) : 0.3

    const knExtL = hasSpan ? Math.min(4.0, Math.max(0, -(knFlexL[i1] - knFlexL[i0]) / dt)) : 0.5
    const knExtR = hasSpan ? Math.min(4.0, Math.max(0, -(knFlexR[i1] - knFlexR[i0]) / dt)) : 0.5
    const knFlxL = hasSpan ? Math.min(3.0, Math.max(0, (knFlexL[i1] - knFlexL[i0]) / dt)) : 0.3
    const knFlxR = hasSpan ? Math.min(3.0, Math.max(0, (knFlexR[i1] - knFlexR[i0]) / dt)) : 0.3

    const downL = hasSpan ? Math.min(1.8, Math.max(0, (ankVentL[i1] - ankVentL[i0]) / dt)) : 0.25
    const downR = hasSpan ? Math.min(1.8, Math.max(0, (ankVentR[i1] - ankVentR[i0]) / dt)) : 0.25
    const upL = hasSpan ? Math.min(1.8, Math.max(0, -(ankVentL[i1] - ankVentL[i0]) / dt)) : 0.25
    const upR = hasSpan ? Math.min(1.8, Math.max(0, -(ankVentR[i1] - ankVentR[i0]) / dt)) : 0.25
    // Concentric plantarflexion decreases included dorsiflexion angle ankPf (1.51 rad wall plant -> 0.14 rad pointed toe)
    const pfL = hasSpan ? Math.min(3.0, Math.max(0, -(ankPfL[i1] - ankPfL[i0]) / dt)) : 0.25
    const pfR = hasSpan ? Math.min(3.0, Math.max(0, -(ankPfR[i1] - ankPfR[i0]) / dt)) : 0.25

    const mOff = i * M
    for (let g = 0; g < 10; g++) {
      const [lCh, rCh] = pairIdx[g]
      const rawL = lCh < M ? mLr[mOff + lCh] : 0
      const rawR = rCh < M ? mLr[mOff + rCh] : 0
      actBuf[g * 2] = Number.isFinite(rawL) ? Math.max(0, rawL) : 0
      actBuf[g * 2 + 1] = Number.isFinite(rawR) ? Math.max(0, rawR) : 0
    }

    const armCrawlGate = isCrawl ? 1.0 : isTurn ? 0.18 : 0.06
    const turnBoost = isTurn ? 1.0 : isGlide ? 0.35 : 0.0

    // 0,1 Lats (F_max*r = 83.7 Nm): primary underwater pull engine
    wBuf[0] = 83.7 * Math.max(0, actBuf[0] - 0.058) * armCrawlGate * (subArmL[i] * (0.28 + 1.05 * pullL) + 0.04)
    wBuf[1] = 83.7 * Math.max(0, actBuf[1] - 0.058) * armCrawlGate * (subArmR[i] * (0.28 + 1.05 * pullR) + 0.04)
    // 2,3 Pecs (F_max*r = 56.0 Nm): EVF catch & early/mid insweep
    wBuf[2] = 56.0 * Math.max(0, actBuf[2] - 0.058) * armCrawlGate * (subArmL[i] * (0.24 + 0.90 * pullL) + 0.04)
    wBuf[3] = 56.0 * Math.max(0, actBuf[3] - 0.058) * armCrawlGate * (subArmR[i] * (0.24 + 0.90 * pullR) + 0.04)
    // 4,5 Deltoids (F_max*r = 44.0 Nm): aerial side-sweep recovery lifting arm weight (~3.7 kg) in air
    wBuf[4] = 44.0 * Math.max(0, actBuf[4] - 0.058) * armCrawlGate * ((1 - 0.65 * subArmL[i]) * (0.14 + 0.42 * recL) + 0.03)
    wBuf[5] = 44.0 * Math.max(0, actBuf[5] - 0.058) * armCrawlGate * ((1 - 0.65 * subArmR[i]) * (0.14 + 0.42 * recR) + 0.03)
    // 6,7 Biceps (F_max*r = 22.0 Nm): modest concentric work; primary role is isometric EVF elbow catch anchor
    wBuf[6] = 22.0 * Math.max(0, actBuf[6] - 0.058) * armCrawlGate * (0.12 + 0.65 * elFlxL + 0.16 * subArmL[i] * pullL)
    wBuf[7] = 22.0 * Math.max(0, actBuf[7] - 0.058) * armCrawlGate * (0.12 + 0.65 * elFlxR + 0.16 * subArmR[i] * pullR)
    // 8,9 Triceps (F_max*(r_el+r_sh) = 50.0 Nm): finish elbow extension + long-head shoulder extension
    wBuf[8] =
      50.0 * Math.max(0, actBuf[8] - 0.058) * armCrawlGate * (subArmL[i] * (0.28 + 1.05 * elExtL + 0.72 * pullL) + 0.04)
    wBuf[9] =
      50.0 * Math.max(0, actBuf[9] - 0.058) * armCrawlGate * (subArmR[i] * (0.28 + 1.05 * elExtR + 0.72 * pullR) + 0.04)
    // 10,11 Core & obliques (F_max*r = 88.0 Nm): roll torque transfer + somersault flip-turn tuck + undulatory wave
    const vCor = isCrawl ? 0.18 + 0.60 * twRate : isTurn ? 1.35 : 0.55
    wBuf[10] = 88.0 * Math.max(0, actBuf[10] - 0.095) * vCor
    wBuf[11] = 88.0 * Math.max(0, actBuf[11] - 0.095) * vCor
    // 12,13 Glutes (F_max*r = 112.0 Nm): upbeat hip extension + closed-chain wall push-off hip extension
    wBuf[12] = 112.0 * Math.max(0, actBuf[12] - 0.058) * (0.08 + 0.55 * upL + 1.35 * turnBoost)
    wBuf[13] = 112.0 * Math.max(0, actBuf[13] - 0.058) * (0.08 + 0.55 * upR + 1.35 * turnBoost)
    // 14,15 Quads (F_max*r = 140.0 Nm): high-force downbeat knee-whip + primary 2.8 BW wall push-off engine
    wBuf[14] = 140.0 * Math.max(0, actBuf[14] - 0.058) * (0.18 + 0.95 * knExtL + 1.30 * downL + 2.80 * turnBoost)
    wBuf[15] = 140.0 * Math.max(0, actBuf[15] - 0.058) * (0.18 + 0.95 * knExtR + 1.30 * downR + 2.80 * turnBoost)
    // 16,17 Hamstrings (F_max*r = 72.5 Nm): upbeat recovery sweep & trim (gated down during closed-chain wall push)
    const hamGate = isTurn ? 0.25 : isGlide ? 0.45 : 1.0
    wBuf[16] = 72.5 * Math.max(0, actBuf[16] - 0.058) * hamGate * (0.08 + 0.45 * upL + 0.30 * knFlxL)
    wBuf[17] = 72.5 * Math.max(0, actBuf[17] - 0.058) * hamGate * (0.08 + 0.45 * upR + 0.30 * knFlxR)
    // 18,19 Calves (F_max*r = 72.0 Nm): ankle whip snap on downbeat + metatarsal wall push-off plantarflexion
    wBuf[18] = 72.0 * Math.max(0, actBuf[18] - 0.068) * (0.16 + 0.85 * downL + 0.55 * pfL + 2.40 * turnBoost)
    wBuf[19] = 72.0 * Math.max(0, actBuf[19] - 0.068) * (0.16 + 0.85 * downR + 0.55 * pfR + 2.40 * turnBoost)

    let sumW = 0
    for (let c = 0; c < 20; c++) sumW += wBuf[c]
    const pw = Number.isFinite(pW[i]) ? Math.max(0, pW[i]) : 0
    const outOff = i * 20
    if (sumW > 1e-6) {
      const scale = pw / sumW
      for (let c = 0; c < 20; c++) power20[outOff + c] = wBuf[c] * scale
    } else {
      let sumA = 0
      for (let c = 0; c < 20; c++) sumA += actBuf[c]
      if (sumA > 1e-6) {
        const scale = pw / sumA
        for (let c = 0; c < 20; c++) power20[outOff + c] = actBuf[c] * scale
      } else {
        // Strict energy conservation even on synthetic zero-activation frames
        const uniform = pw * 0.05
        for (let c = 0; c < 20; c++) power20[outOff + c] = uniform
      }
    }

    // Active bilateral-equivalent isometric hold rate [0..1]:
    // - Biceps: gated strictly to submerged crawl EVF catch (`armCrawlGate * subArm`) and averaged across L/R to match bilateral `2×8 kg`
    // - Core: active thoraco-pelvic horizontal trim & streamline stabilization
    const bicIsoL =
      subArmL[i] * Math.max(0, Math.min(1, (actBuf[6] - 0.12) / 0.18)) * Math.max(0, 1 - Math.abs(dElL) / 1.1)
    const bicIsoR =
      subArmR[i] * Math.max(0, Math.min(1, (actBuf[7] - 0.12) / 0.18)) * Math.max(0, 1 - Math.abs(dElR) / 1.1)
    bicepsIsoRate[i] = 0.5 * armCrawlGate * (bicIsoL + bicIsoR)

    const coreAct = 0.5 * (actBuf[10] + actBuf[11])
    coreIsoRate[i] = Math.max(0, Math.min(1, (coreAct - 0.14) / 0.18)) * Math.max(0, 1 - twRate / 1.4)
  }

  return { power20, bicepsIsoRate, coreIsoRate }
}

/**
 * Integrate per-muscle mechanical work share (kJ) over all contiguous present swimming intervals
 * (never integrating across montage cuts or off-video "Hors champ" pauses).
 */
export function computeMuscleVolumeTimeline(
  stream: Swm5Stream,
  totalDurationS: number,
  sparkSamples = 120,
): MuscleVolumeTimeline {
  const N = stream.header.nFrames | 0
  const ts = stream.timestampsMedia
  const segs = stream.segmentIds
  const dur = Math.max(1e-3, totalDurationS || (N > 0 ? ts[N - 1] : 1))

  const cumKj20 = new Float32Array(Math.max(1, N) * 20)
  const cumTotalKj = new Float32Array(Math.max(1, N))

  const pairIdx: [number, number][] = MUSCLE_GROUPS_V5.map(g => stream.channelPairByGroup[g.id])
  const { power20 } = computeStreamMechanicalPower20(stream, pairIdx)

  if (N > 0) {
    for (let i = 1; i < N; i++) {
      const dt = ts[i] - ts[i - 1]
      const sameSeg = segs[i] === segs[i - 1]
      const validDt = sameSeg && dt > 0 && dt <= 0.25 ? dt : 0
      const prevOff = (i - 1) * 20
      const curOff = i * 20
      let tot = cumTotalKj[i - 1]
      for (let c = 0; c < 20; c++) {
        const dKj = validDt > 0 ? 0.5 * (power20[prevOff + c] + power20[curOff + c]) * validDt * 0.001 : 0
        cumKj20[curOff + c] = cumKj20[prevOff + c] + dKj
        tot += dKj
      }
      cumTotalKj[i] = tot
    }
  }

  const lastOff = Math.max(0, N - 1) * 20
  let maxChannelTotalKj = 1e-4
  for (let c = 0; c < 20; c++) {
    const v = N > 0 ? cumKj20[lastOff + c] : 0
    if (v > maxChannelTotalKj) maxChannelTotalKj = v
  }
  const totalSessionKj = N > 0 ? cumTotalKj[N - 1] : 0

  const S = Math.max(24, sparkSamples)
  const sparkTimes = new Float32Array(S)
  const sparkKjByChannel = Array.from({ length: 20 }, () => new Float32Array(S))
  const tmp20 = new Float32Array(20)

  const tempTl: MuscleVolumeTimeline = {
    timestamps: ts,
    cumKj20,
    cumTotalKj,
    totalSessionKj,
    maxChannelTotalKj,
    totalDurationS: dur,
    sparkTimes,
    sparkKjByChannel,
  }

  for (let s = 0; s < S; s++) {
    const tGrid = (s / (S - 1)) * dur
    sparkTimes[s] = tGrid
    sampleMuscleVolumeAtMediaTime(tempTl, tGrid, tmp20)
    for (let c = 0; c < 20; c++) {
      sparkKjByChannel[c][s] = tmp20[c]
    }
  }

  return tempTl
}

/** O(log N) exact lookup of cumulative mechanical work (kJ) per channel up to mediaTime tMedia. */
export function sampleMuscleVolumeAtMediaTime(
  timeline: MuscleVolumeTimeline,
  tMedia: number,
  out20?: Float32Array,
): { cumKj20: Float32Array; totalKj: number } {
  const res = out20 ?? new Float32Array(20)
  const ts = timeline.timestamps
  const N = ts.length
  if (N === 0 || tMedia <= ts[0]) {
    res.fill(0)
    return { cumKj20: res, totalKj: 0 }
  }
  if (tMedia >= ts[N - 1]) {
    const off = (N - 1) * 20
    for (let c = 0; c < 20; c++) res[c] = timeline.cumKj20[off + c]
    return { cumKj20: res, totalKj: timeline.cumTotalKj[N - 1] }
  }

  let lo = 0
  let hi = N - 1
  while (lo + 1 < hi) {
    const mid = (lo + hi) >> 1
    if (ts[mid] <= tMedia) lo = mid
    else hi = mid
  }

  const dt = ts[hi] - ts[lo]
  const u = dt > 1e-6 && dt <= 0.25 ? Math.max(0, Math.min(1, (tMedia - ts[lo]) / dt)) : 0
  const offA = lo * 20
  const offB = hi * 20
  for (let c = 0; c < 20; c++) {
    const a = timeline.cumKj20[offA + c]
    const b = timeline.cumKj20[offB + c]
    res[c] = a + (b - a) * u
  }
  const totalKj = timeline.cumTotalKj[lo] + (timeline.cumTotalKj[hi] - timeline.cumTotalKj[lo]) * u
  return { cumKj20: res, totalKj }
}

// ============================================================================
// 7. 18-METER POOL OURA HR EXTENSION, CARDIAC VOLUME INTENSITY & GYM EQUIVALENTS
// ============================================================================

export const HR_REST_BPM = 60
export const HR_MAX_BPM = 192

export type CardiacZoneClassV5 = 'z2' | 'z3' | 'z4' | 'z5'

export interface LiveCardiacStateV5 {
  bpm: number
  hrrFrac: number
  hrrPct: number
  zoneClass: CardiacZoneClassV5
  zoneShort: string
  zoneDetail: string
  cardiacOutputLMin: number
}

export interface CardiacVolumeSummaryV5 {
  totalDurationS: number
  meanBpm: number
  peakBpm: number
  meanHrrPct: number
  totalBeats: number
  excessBeatsAboveRest: number
  bloodPumpedLiters: number
  myocardialWorkKj: number
  bannisterTrimp: number
  zones: {
    z2Pct: number
    z3Pct: number
    z4Pct: number
    z5Pct: number
    z2Seconds: number
    z3Seconds: number
    z4Seconds: number
    z5Seconds: number
  }
  /** Equivalent brisk walking steps (~105 steps/min, +36 bpm over rest) matching net cardiac contractions. */
  walkingStepsEquiv: number
  walkingDistanceKm: number
}

export interface UnfilmedOuraSegmentV5 {
  index: number
  kind: 'warmup' | 'far_pool' | 'cooldown'
  afterLoop: number
  startS: number
  endS: number
  durationS: number
  meanBpm: number
  hrrFrac: number
  estKj: number
}

export interface MuscleGroupSessionStimulusV5 {
  id: MuscleGroupIdV5
  filmedKjL: number
  filmedKjR: number
  ouraExtendedKjL: number
  ouraExtendedKjR: number
  sessionKjL: number
  sessionKjR: number
  sessionKjTotal: number
  equivReps: number
  /** Active underwater isometric tension time (seconds) accumulated across the full 18 m pool session. */
  isoHoldSeconds: number
  /** Dry-land gravity-adjusted isometric equivalent duration (seconds), e.g. catch hold or forearm plank. */
  isoEquivSeconds: number
  fiberWorkShare: MuscleFiberMixV5
}

export interface MuscleStimulusSummaryV5 {
  byGroup: Record<MuscleGroupIdV5, MuscleGroupSessionStimulusV5>
  groups: MuscleGroupSessionStimulusV5[]
  filmedTotalKj: number
  ouraExtendedTotalKj: number
  totalSessionKj: number
  maxGroupKj: number
  unfilmedSegments: UnfilmedOuraSegmentV5[]
  /** Mean crawl activation profile per loop (44 * 20, index 1..43; 0 = global mean) for off-screen Oura estimation. */
  loopCrawlAct20: Float32Array
  /** Reference filmed HRR per loop (index 1..43; 0 = global mean). */
  loopFilmedHrr: Float32Array
  /** Mean crawl power (W) at reference HRR for off-screen Oura power estimation. */
  meanFilmedCrawlPowerW: number
}

function interpOuraBpm(ehrSamples: readonly Sample[], tSec: number): number {
  const n = ehrSamples.length
  if (n === 0) return 152
  if (tSec <= ehrSamples[0].time) return ehrSamples[0].value
  if (tSec >= ehrSamples[n - 1].time) return ehrSamples[n - 1].value
  let lo = 0
  let hi = n - 1
  while (lo + 1 < hi) {
    const mid = (lo + hi) >> 1
    if (ehrSamples[mid].time <= tSec) lo = mid
    else hi = mid
  }
  const a = ehrSamples[lo]
  const b = ehrSamples[hi]
  const span = Math.max(1e-6, b.time - a.time)
  const u = Math.max(0, Math.min(1, (tSec - a.time) / span))
  return a.value + (b.value - a.value) * u
}

export function interpOuraCadenceSpm(ehrSamples: readonly Sample[], tSec: number): number {
  const n = ehrSamples.length
  if (n === 0) return 67
  let lo = 0
  let hi = n - 1
  while (lo + 1 < hi) {
    const mid = (lo + hi) >> 1
    if (ehrSamples[mid].time <= tSec) lo = mid
    else hi = mid
  }
  const cA = ehrSamples[lo]?.cadence ?? 67
  const cB = ehrSamples[hi]?.cadence ?? cA
  return Math.max(48, Math.min(88, 0.5 * (cA + cB)))
}

export function evaluateLiveCardiacState(bpmInput: number | null | undefined): LiveCardiacStateV5 {
  const bpm = Math.max(HR_REST_BPM, Math.min(205, bpmInput ?? 152))
  const hrrFrac = Math.max(0, Math.min(1, (bpm - HR_REST_BPM) / (HR_MAX_BPM - HR_REST_BPM)))
  const hrrPct = Math.round(hrrFrac * 100)
  // Supine/prone immersion stroke volume (~98 mL rest -> ~134 mL plateau by ~55% HRR due to venous return in water)
  const strokeVolL = 0.098 + 0.036 * Math.min(1, hrrFrac / 0.55)
  const cardiacOutputLMin = bpm * strokeVolL

  if (bpm >= 167) {
    return {
      bpm: Math.round(bpm),
      hrrFrac,
      hrrPct,
      zoneClass: 'z5',
      zoneShort: 'Zone 5 · VO₂max',
      zoneDetail: 'Peak aerobic-anaerobic myocardial output (≥ 81% HR reserve)',
      cardiacOutputLMin,
    }
  }
  if (bpm >= 154) {
    return {
      bpm: Math.round(bpm),
      hrrFrac,
      hrrPct,
      zoneClass: 'z4',
      zoneShort: 'Zone 4 · Threshold',
      zoneDetail: 'Sustained lactate-threshold cardiac workload (71–80% HR reserve)',
      cardiacOutputLMin,
    }
  }
  if (bpm >= 138) {
    return {
      bpm: Math.round(bpm),
      hrrFrac,
      hrrPct,
      zoneClass: 'z3',
      zoneShort: 'Zone 3 · Tempo',
      zoneDetail: 'Moderate-heavy aerobic tempo cardiac load (59–70% HR reserve)',
      cardiacOutputLMin,
    }
  }
  return {
    bpm: Math.round(bpm),
    hrrFrac,
    hrrPct,
    zoneClass: 'z2',
    zoneShort: 'Zone 2 · Aerobic',
    zoneDetail: 'Oxidative aerobic base cardiac workload (< 59% HR reserve)',
    cardiacOutputLMin,
  }
}

/**
 * Integrate Oura Ring 5 continuous optical heart-rate series across the full 26:27 session:
 * computes total & net heartbeats, stroke-volume blood output (L), ventricular work (kJ),
 * Bannister TRIMP, 4-zone intensity-of-volume distribution, and equivalent brisk walking steps.
 */
export function computeCardiacVolumeSummary(
  ehrSamples: readonly Sample[],
  sessionDurationS = 1587.35,
): CardiacVolumeSummaryV5 {
  const dur = Math.max(60, sessionDurationS)
  const steps = Math.max(120, Math.round(dur))
  const dt = dur / steps

  let totalBeats = 0
  let excessBeats = 0
  let bloodL = 0
  let myoWorkJ = 0
  let trimp = 0
  let sumBpm = 0
  let peakBpm = 0
  let z2S = 0
  let z3S = 0
  let z4S = 0
  let z5S = 0

  for (let i = 0; i < steps; i++) {
    const t = (i + 0.5) * dt
    const bpm = interpOuraBpm(ehrSamples, t)
    if (bpm > peakBpm) peakBpm = bpm
    sumBpm += bpm
    const hrr = Math.max(0, Math.min(1, (bpm - HR_REST_BPM) / (HR_MAX_BPM - HR_REST_BPM)))

    const dBeats = (bpm / 60) * dt
    totalBeats += dBeats
    excessBeats += (Math.max(0, bpm - HR_REST_BPM) / 60) * dt

    const svL = 0.098 + 0.036 * Math.min(1, hrr / 0.55)
    bloodL += dBeats * svL
    // Left + right ventricular stroke work per beat (~13.8 kPa exercise MAP * SV * 1.18 RV+kinetic factor)
    const mapKpa = 11.2 + 3.6 * hrr
    myoWorkJ += dBeats * svL * mapKpa * 1.18 * 1e3 * 1e-3 // kPa * L = Joules!

    // Bannister exponential TRIMP (dt in minutes)
    trimp += (dt / 60) * hrr * 0.64 * Math.exp(1.92 * hrr)

    if (bpm >= 167) z5S += dt
    else if (bpm >= 154) z4S += dt
    else if (bpm >= 138) z3S += dt
    else z2S += dt
  }

  for (const s of ehrSamples) {
    if (s.value > peakBpm) peakBpm = s.value
  }

  const meanBpm = sumBpm / steps
  const meanHrrPct = Math.round(
    Math.max(0, Math.min(1, (meanBpm - HR_REST_BPM) / (HR_MAX_BPM - HR_REST_BPM))) * 100,
  )

  const z2Pct = Math.round((z2S / dur) * 100)
  const z3Pct = Math.round((z3S / dur) * 100)
  const z5Pct = Math.round((z5S / dur) * 100)
  const z4Pct = Math.max(0, 100 - z2Pct - z3Pct - z5Pct)

  // Equivalent brisk walking steps (~105 steps/min @ ~96 bpm = +36 excess bpm = 0.343 net cardiac beats/step)
  const walkingStepsEquiv = Math.max(100, Math.round(excessBeats / (36 / 105)))
  const walkingDistanceKm = Number(((walkingStepsEquiv * 0.76) / 1000).toFixed(1))

  return {
    totalDurationS: dur,
    meanBpm: Math.round(meanBpm),
    peakBpm: Math.round(peakBpm),
    meanHrrPct,
    totalBeats: Math.round(totalBeats),
    excessBeatsAboveRest: Math.round(excessBeats),
    bloodPumpedLiters: Math.round(bloodL),
    myocardialWorkKj: Math.round(myoWorkJ / 1000),
    bannisterTrimp: Math.round(trimp),
    zones: {
      z2Pct,
      z3Pct,
      z4Pct,
      z5Pct,
      z2Seconds: z2S,
      z3Seconds: z3S,
      z4Seconds: z4S,
      z5Seconds: z5S,
    },
    walkingStepsEquiv,
    walkingDistanceKm,
  }
}

/**
 * Extend the filmed 0..5.5 m near-wall camera zone across the unfilmed 5.5..18 m pool segments
 * using Oura Ring 5 continuous heart-rate reserve (`heartRateEhr`):
 * - Each 36 m round-trip in the 18 m pool has 1 filmed near-wall passage + 1 unfilmed excursion
 *   to the 18 m far wall (1 far-wall flip turn + streamline glide + out-and-back mid-pool freestyle).
 * - Unfilmed power and neural motor-unit drive scale with `(HRR_unfilmed(t) / HRR_filmed_lap)^1.15`.
 */
export function computeMuscleStimulusSummary(
  stream: Swm5Stream,
  chapters: readonly ChapterV5[] = FALLBACK_CHAPTERS_V5.loops,
  ehrSamples: readonly Sample[] = [],
  ouraSessionDurationS = 1587.35,
): MuscleStimulusSummaryV5 {
  const N = stream.header.nFrames | 0
  const M = stream.header.nMuscles | 0
  const ts = stream.timestampsMedia
  const segs = stream.segmentIds
  const phs = stream.phaseIds
  const mLr = stream.musclesLr

  const nLoops = Math.max(43, chapters.length)
  const pairIdx: [number, number][] = MUSCLE_GROUPS_V5.map(g => stream.channelPairByGroup[g.id])
  const { power20, bicepsIsoRate, coreIsoRate } = computeStreamMechanicalPower20(stream, pairIdx)

  const loopCrawlKj = Array.from({ length: nLoops + 1 }, () => new Float64Array(20))
  const loopTgKj = Array.from({ length: nLoops + 1 }, () => new Float64Array(20))
  const loopCrawlDur = new Float64Array(nLoops + 1)
  const loopTgDur = new Float64Array(nLoops + 1)
  const loopCrawlActSum = Array.from({ length: nLoops + 1 }, () => new Float64Array(20))
  const loopCrawlIsoS = Array.from({ length: nLoops + 1 }, () => new Float64Array(10))
  const loopTgIsoS = Array.from({ length: nLoops + 1 }, () => new Float64Array(10))
  const fiberWork = Array.from({ length: 10 }, () => [0, 0, 0])

  let globalCrawlWorkJ = 0
  let globalCrawlDurS = 0

  const curA = new Float64Array(20)
  const fillAct20 = (frameIdx: number) => {
    const mOff = frameIdx * M
    for (let g = 0; g < 10; g++) {
      const [lCh, rCh] = pairIdx[g]
      const rawL = lCh < M ? mLr[mOff + lCh] : 0
      const rawR = rCh < M ? mLr[mOff + rCh] : 0
      curA[g * 2] = Number.isFinite(rawL) ? Math.max(0, rawL) : 0
      curA[g * 2 + 1] = Number.isFinite(rawR) ? Math.max(0, rawR) : 0
    }
  }

  const filmedMarginKj20 = new Float64Array(20)
  const filmedMarginIso10 = new Float64Array(10)
  if (N > 0) {
    for (let i = 1; i < N; i++) {
      fillAct20(i)
      const dt = ts[i] - ts[i - 1]
      const lp = segs[i]
      if (lp === segs[i - 1] && lp >= 1 && lp <= nLoops && dt > 0 && dt <= 0.25) {
        const phId = phs[i - 1] & 3
        const isTurnGlide = phId === 1 || phId === 2
        const phaseName = PHASE_ID_TO_NAME[phId] ?? 'approach_crawl'
        const tMidMedia = 0.5 * (ts[i - 1] + ts[i])
        const presInt = stream.presenceByLoop.get(lp)
        const isInCam = !presInt || (tMidMedia >= presInt.inS - 0.02 && tMidMedia <= presInt.outS + 0.04)

        if (isInCam) {
          if (isTurnGlide) {
            loopTgDur[lp] += dt
          } else {
            loopCrawlDur[lp] += dt
            globalCrawlDurS += dt
          }
        }

        const dBicIso = 0.5 * (bicepsIsoRate[i - 1] + bicepsIsoRate[i]) * dt
        const dCorIso = 0.5 * (coreIsoRate[i - 1] + coreIsoRate[i]) * dt
        if (!isInCam) {
          filmedMarginIso10[3] += dBicIso
          filmedMarginIso10[5] += dCorIso
        } else if (isTurnGlide) {
          loopTgIsoS[lp][3] += dBicIso
          loopTgIsoS[lp][5] += dCorIso
        } else {
          loopCrawlIsoS[lp][3] += dBicIso
          loopCrawlIsoS[lp][5] += dCorIso
        }

        const prevOff = (i - 1) * 20
        const curOff = i * 20
        for (let g = 0; g < 10; g++) {
          const dKjL = 0.5 * (power20[prevOff + g * 2] + power20[curOff + g * 2]) * dt * 0.001
          const dKjR = 0.5 * (power20[prevOff + g * 2 + 1] + power20[curOff + g * 2 + 1]) * dt * 0.001
          if (!isInCam) {
            filmedMarginKj20[g * 2] += dKjL
            filmedMarginKj20[g * 2 + 1] += dKjR
          } else if (isTurnGlide) {
            loopTgKj[lp][g * 2] += dKjL
            loopTgKj[lp][g * 2 + 1] += dKjR
          } else {
            loopCrawlKj[lp][g * 2] += dKjL
            loopCrawlKj[lp][g * 2 + 1] += dKjR
            loopCrawlActSum[lp][g * 2] += curA[g * 2] * dt
            loopCrawlActSum[lp][g * 2 + 1] += curA[g * 2 + 1] * dt
            globalCrawlWorkJ += (dKjL + dKjR) * 1000
          }

          const meta = MUSCLE_GROUPS_V5[g]
          const rec = evaluateFiberRecruitment(meta, curA[g * 2], curA[g * 2 + 1], phaseName)
          const rSum = rec.recruitedI + rec.recruitedIIa + rec.recruitedIIx
          const dPair = dKjL + dKjR
          if (rSum > 1e-6 && dPair > 0) {
            fiberWork[g][0] += dPair * (rec.recruitedI / rSum)
            fiberWork[g][1] += dPair * (rec.recruitedIIa / rSum)
            fiberWork[g][2] += dPair * (rec.recruitedIIx / rSum)
          }
        }
      }
    }
  }

  // Build mean crawl activation profile per loop (and global fallback at index 0)
  const loopCrawlAct20 = new Float32Array((nLoops + 1) * 20)
  const globalActSum = new Float64Array(20)
  for (let lp = 1; lp <= nLoops; lp++) {
    const dCr = loopCrawlDur[lp]
    if (dCr > 0.2) {
      for (let c = 0; c < 20; c++) {
        const meanA = loopCrawlActSum[lp][c] / dCr
        loopCrawlAct20[lp * 20 + c] = meanA
        globalActSum[c] += loopCrawlActSum[lp][c]
      }
    }
  }
  for (let c = 0; c < 20; c++) {
    loopCrawlAct20[c] = globalCrawlDurS > 0.5 ? globalActSum[c] / globalCrawlDurS : 0.2
  }
  for (let lp = 1; lp <= nLoops; lp++) {
    if (loopCrawlDur[lp] <= 0.2) {
      for (let c = 0; c < 20; c++) loopCrawlAct20[lp * 20 + c] = loopCrawlAct20[c]
    }
  }

  // Compute filmed HRR per chapter from Oura EHR
  const loopFilmedHrr = new Float32Array(nLoops + 1)
  let sumFilmedHrr = 0
  for (const ch of chapters) {
    const midS = 0.5 * (ch.sourceStartS + ch.sourceEndSExact)
    const bpm = ehrSamples.length > 0 ? interpOuraBpm(ehrSamples, midS) : (ch.meanHr ?? 155)
    const hrr = Math.max(0.18, Math.min(1, (bpm - HR_REST_BPM) / (HR_MAX_BPM - HR_REST_BPM)))
    if (ch.loop >= 1 && ch.loop <= nLoops) {
      loopFilmedHrr[ch.loop] = hrr
      sumFilmedHrr += hrr
    }
  }
  loopFilmedHrr[0] = chapters.length > 0 ? sumFilmedHrr / chapters.length : 0.72

  const filmedKj20 = new Float64Array(20)
  const extKj20 = new Float64Array(20)
  const isoHold10 = new Float64Array(10)
  for (let c = 0; c < 20; c++) extKj20[c] = filmedMarginKj20[c]
  for (let g = 0; g < 10; g++) isoHold10[g] = filmedMarginIso10[g]
  for (let lp = 1; lp <= nLoops; lp++) {
    for (let c = 0; c < 20; c++) {
      filmedKj20[c] += loopCrawlKj[lp][c] + loopTgKj[lp][c]
    }
    for (let g = 0; g < 10; g++) {
      isoHold10[g] += loopCrawlIsoS[lp][g] + loopTgIsoS[lp][g]
    }
  }

  // Helper to integrate an unfilmed 18 m pool gap [g0, g1] using Oura HRR relative to reference chapter refLp
  const unfilmedSegments: UnfilmedOuraSegmentV5[] = []
  const integrateUnfilmedGap = (
    kind: 'warmup' | 'far_pool' | 'cooldown',
    afterLoop: number,
    refLp: number,
    g0: number,
    g1: number,
    hasFarWallTurn: boolean,
  ) => {
    const gapDur = g1 - g0
    if (gapDur < 0.8) return
    const nSub = Math.max(3, Math.min(40, Math.round(gapDur / 2)))
    const subDt = gapDur / nSub
    let sumBpm = 0
    let sumHrr = 0
    let sumRatio = 0
    const refHrr = Math.max(0.22, loopFilmedHrr[refLp] || loopFilmedHrr[0])

    for (let s = 0; s < nSub; s++) {
      const tMid = g0 + (s + 0.5) * subDt
      const bpm = ehrSamples.length > 0 ? interpOuraBpm(ehrSamples, tMid) : 154
      const hrr = Math.max(0.12, Math.min(1, (bpm - HR_REST_BPM) / (HR_MAX_BPM - HR_REST_BPM)))
      sumBpm += bpm
      sumHrr += hrr
      sumRatio += Math.pow(hrr / refHrr, 1.15)
    }

    const meanBpm = sumBpm / nSub
    const meanHrr = sumHrr / nSub
    const intensityRatio = sumRatio / nSub

    const refTgDur = loopTgDur[refLp] > 0.2 ? loopTgDur[refLp] : 2.1
    const refCrDur = Math.max(1.5, loopCrawlDur[refLp])
    const farTgDur = hasFarWallTurn ? Math.min(gapDur * 0.34, refTgDur) : 0
    const remCrDur = Math.max(0, gapDur - farTgDur)

    let segKj = 0
    const driveScale = Math.pow(Math.max(0.25, intensityRatio), 0.75)

    for (let g = 0; g < 10; g++) {
      const tgScale = hasFarWallTurn && refTgDur > 0 ? farTgDur / refTgDur : 0
      // Across the unfilmed ~25 m mid-pool out-and-back excursion (~10 full alternating stroke cycles),
      // Left and Right strokes alternate symmetrically (preserving exact pair total crL + crR)
      const crRateL = loopCrawlKj[refLp][g * 2] / refCrDur
      const crRateR = loopCrawlKj[refLp][g * 2 + 1] / refCrDur
      const crMean = 0.5 * (crRateL + crRateR)
      const addL =
        intensityRatio * (tgScale * loopTgKj[refLp][g * 2] + (0.25 * crRateL + 0.75 * crMean) * remCrDur)
      const addR =
        intensityRatio * (tgScale * loopTgKj[refLp][g * 2 + 1] + (0.25 * crRateR + 0.75 * crMean) * remCrDur)
      extKj20[g * 2] += addL
      extKj20[g * 2 + 1] += addR
      const dPair = addL + addR
      segKj += dPair

      isoHold10[g] +=
        driveScale * (tgScale * loopTgIsoS[refLp][g] + (loopCrawlIsoS[refLp][g] / refCrDur) * remCrDur)

      // Accumulate Oura-HR-scaled fiber recruitment in the unfilmed 5.5..18 m zone
      const baseAL = loopCrawlAct20[refLp * 20 + g * 2] * driveScale * 1.22
      const baseAR = loopCrawlAct20[refLp * 20 + g * 2 + 1] * driveScale * 1.22
      const meta = MUSCLE_GROUPS_V5[g]
      const rec = evaluateFiberRecruitment(meta, baseAL, baseAR, 'approach_crawl')
      const rSum = rec.recruitedI + rec.recruitedIIa + rec.recruitedIIx
      if (rSum > 1e-6 && dPair > 0) {
        fiberWork[g][0] += dPair * (rec.recruitedI / rSum)
        fiberWork[g][1] += dPair * (rec.recruitedIIa / rSum)
        fiberWork[g][2] += dPair * (rec.recruitedIIx / rSum)
      }
    }

    unfilmedSegments.push({
      index: unfilmedSegments.length,
      kind,
      afterLoop,
      startS: g0,
      endS: g1,
      durationS: gapDur,
      meanBpm: Math.round(meanBpm),
      hrrFrac: meanHrr,
      estKj: segKj,
    })
  }

  if (chapters.length > 0) {
    // 1) Initial warm-up swim before first camera entry [0 .. ch_1.sourceStartS]
    if (chapters[0].sourceStartS > 2.0) {
      integrateUnfilmedGap('warmup', 0, chapters[0].loop, 0, chapters[0].sourceStartS, true)
    }
    // 2) All 42 unfilmed 5.5..18 m round-trip segments between filmed near-wall clips
    for (let idx = 0; idx < chapters.length - 1; idx++) {
      const cur = chapters[idx]
      const nxt = chapters[idx + 1]
      integrateUnfilmedGap('far_pool', cur.loop, cur.loop, cur.sourceEndSExact, nxt.sourceStartS, true)
    }
    // 3) Cool-down tail after final filmed passage [ch_43.sourceEndSExact .. ouraSessionDurationS]
    const lastCh = chapters[chapters.length - 1]
    if (ouraSessionDurationS - lastCh.sourceEndSExact > 2.0) {
      integrateUnfilmedGap('cooldown', lastCh.loop, lastCh.loop, lastCh.sourceEndSExact, ouraSessionDurationS, false)
    }
  }

  const groups: MuscleGroupSessionStimulusV5[] = []
  const byGroup = {} as Record<MuscleGroupIdV5, MuscleGroupSessionStimulusV5>
  let filmedTotalKj = 0
  let ouraExtendedTotalKj = 0
  let totalSessionKj = 0
  let maxGroupKj = 1e-4

  for (let g = 0; g < MUSCLE_GROUPS_V5.length; g++) {
    const meta = MUSCLE_GROUPS_V5[g]
    const fL = filmedKj20[g * 2]
    const fR = filmedKj20[g * 2 + 1]
    const eL = extKj20[g * 2]
    const eR = extKj20[g * 2 + 1]
    const kjL = fL + eL
    const kjR = fR + eR
    const kjTot = kjL + kjR

    filmedTotalKj += fL + fR
    ouraExtendedTotalKj += eL + eR
    totalSessionKj += kjTot
    if (kjTot > maxGroupKj) maxGroupKj = kjTot

    const fw = fiberWork[g]
    const fwSum = fw[0] + fw[1] + fw[2]
    const fiberWorkShare: MuscleFiberMixV5 =
      fwSum > 1e-6
        ? {
            typeI: fw[0] / fwSum,
            typeIIa: fw[1] / fwSum,
            typeIIx: fw[2] / fwSum,
          }
        : meta.fiberMix

    const equivReps = Math.max(1, Math.round((kjTot * 1000) / meta.gymEquiv.joulesPerRep))
    const isoHoldSeconds = isoHold10[g]
    const isoEquivSeconds = isoHoldSeconds * (meta.gymEquiv.isoGravityRatio ?? 1)
    const entry: MuscleGroupSessionStimulusV5 = {
      id: meta.id,
      filmedKjL: fL,
      filmedKjR: fR,
      ouraExtendedKjL: eL,
      ouraExtendedKjR: eR,
      sessionKjL: kjL,
      sessionKjR: kjR,
      sessionKjTotal: kjTot,
      equivReps,
      isoHoldSeconds,
      isoEquivSeconds,
      fiberWorkShare,
    }
    groups.push(entry)
    byGroup[meta.id] = entry
  }

  const meanFilmedCrawlPowerW = globalCrawlDurS > 0.5 ? globalCrawlWorkJ / globalCrawlDurS : 62

  return {
    byGroup,
    groups,
    filmedTotalKj,
    ouraExtendedTotalKj,
    totalSessionKj,
    maxGroupKj,
    unfilmedSegments,
    loopCrawlAct20,
    loopFilmedHrr,
    meanFilmedCrawlPowerW,
  }
}

/**
 * Synthesize live Oura-HR-extended bilateral muscle activations & mechanical power when the swimmer
 * is outside the 0..5.5 m camera frame (swimming in the unfilmed 5.5..18 m pool zone).
 */
export function estimateOffscreenOuraState(
  summary: MuscleStimulusSummaryV5,
  loop: number,
  sessionTimeS: number,
  liveBpm: number | null,
  liveCadenceSpm: number,
  outMuscles20?: Float32Array,
): { muscles20: Float32Array; estPowerW: number } {
  const out = outMuscles20 ?? new Float32Array(20)
  const nLoops = summary.loopFilmedHrr.length - 1
  const lp = loop >= 1 && loop <= nLoops ? loop : 0
  const bpm = liveBpm ?? 154
  const hrr = Math.max(0.15, Math.min(1, (bpm - HR_REST_BPM) / (HR_MAX_BPM - HR_REST_BPM)))
  const refHrr = Math.max(0.22, summary.loopFilmedHrr[lp] || summary.loopFilmedHrr[0] || 0.72)
  const ratio = hrr / refHrr
  const actScale = Math.max(0.35, Math.min(1.35, Math.pow(ratio, 0.85)))
  const omega = ((liveCadenceSpm || 67) / 60) * Math.PI * 2
  const phi = sessionTimeS * omega

  for (let g = 0; g < 10; g++) {
    const baseL = summary.loopCrawlAct20[lp * 20 + g * 2] || summary.loopCrawlAct20[g * 2]
    const baseR = summary.loopCrawlAct20[lp * 20 + g * 2 + 1] || summary.loopCrawlAct20[g * 2 + 1]
    // Alternating left/right freestyle stroke & 2/4-beat kick modulation anchored to Oura cadence
    const freqMult = g >= 6 ? 2 : 1
    const modL = g === 5 ? 1 + 0.18 * Math.sin(phi) : Math.max(0.22, 1 + 0.68 * Math.sin(freqMult * phi))
    const modR = g === 5 ? 1 - 0.18 * Math.sin(phi) : Math.max(0.22, 1 - 0.68 * Math.sin(freqMult * phi))
    out[g * 2] = Math.max(0.05, Math.min(0.96, baseL * actScale * modL))
    out[g * 2 + 1] = Math.max(0.05, Math.min(0.96, baseR * actScale * modR))
  }

  const estPowerW = Math.round(summary.meanFilmedCrawlPowerW * Math.pow(ratio, 1.15))
  return { muscles20: out, estPowerW }
}
