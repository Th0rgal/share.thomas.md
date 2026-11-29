export const metrics = [
  { key: 'heartRate', label: 'Fréquence cardiaque', unit: 'bpm' },
  { key: 'oxygen', label: 'Saturation en oxygène', unit: '%' },
  { key: 'position', label: 'Position horizontale dans l’image', unit: '%' },
] as const

type Metric = typeof metrics[number]['key']
export type Sample = { time: number; value: number }
export type Passage = { start: number; end: number; label: string }
export type Joint = [number, number]
export type Pose = { time: number; points: (Joint | null)[] }
export type Session = {
  videoStart: string
  duration: number
  series: Record<Metric, Sample[]>
  passages: Passage[]
  poses: Pose[]
}

function object(value: unknown): Record<string, unknown> {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error('Un objet JSON est attendu.')
  }
  return value as Record<string, unknown>
}

function number(value: unknown, low: number, high: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < low || value > high) {
    throw new Error('Une mesure ou un repère temporel est hors limites.')
  }
  return value
}

function array(value: unknown): unknown[] {
  if (!Array.isArray(value)) throw new Error('Une liste est attendue.')
  return value
}

export function parseSession(input: unknown): Session {
  const data = object(input)
  const { videoStart } = data
  if (typeof videoStart !== 'string' || !/(Z|[+-]\d{2}:\d{2})$/.test(videoStart) || !Number.isFinite(Date.parse(videoStart))) {
    throw new Error('videoStart doit inclure la date, l’heure et le fuseau horaire.')
  }
  const duration = number(data.duration, .001, (8.64e15 - Date.parse(videoStart)) / 1000)
  const rawSeries = object(data.series)
  const series = { heartRate: [], oxygen: [], position: [] } as Session['series']
  for (const { key, unit } of metrics) {
    series[key] = array(rawSeries[key] ?? []).map(raw => {
      const sample = object(raw)
      return { time: number(sample.time, 0, duration), value: number(sample.value, 0, unit === '%' ? 100 : 300) }
    }).sort((a, b) => a.time - b.time)
  }
  const passages = array(data.passages ?? []).map((raw, index) => {
    const passage = object(raw)
    const start = number(passage.start, 0, duration)
    const end = number(passage.end, 0, duration)
    if (end <= start) throw new Error('La fin d’un passage doit suivre son début.')
    return { start, end, label: typeof passage.label === 'string' && passage.label.trim() ? passage.label : `Passage ${index + 1}` }
  }).sort((a, b) => a.start - b.start)
  const poses = array(data.poses ?? []).map(raw => {
    const pose = object(raw)
    const points = array(pose.points)
    if (points.length !== 17) throw new Error('Une pose doit contenir 17 points au format COCO.')
    return {
      time: number(pose.time, 0, duration),
      points: points.map(point => {
        if (point === null) return null
        const pair = array(point)
        if (pair.length !== 2) throw new Error('Un point doit contenir deux coordonnées.')
        return [number(pair[0], 0, 1), number(pair[1], 0, 1)] satisfies Joint
      }),
    }
  }).sort((a, b) => a.time - b.time)
  return { videoStart, duration, series, passages, poses }
}

export function elapsed(seconds: number) {
  const whole = Math.floor(seconds)
  const minutes = Math.floor(whole / 60)
  return `${minutes}:${String(whole % 60).padStart(2, '0')}`
}

export function nearest<T extends { time: number }>(items: T[], time: number): T | undefined {
  let low = 0
  let high = items.length
  while (low < high) {
    const middle = Math.floor((low + high) / 2)
    if (items[middle].time < time) low = middle + 1
    else high = middle
  }
  const before = items[low - 1]
  const after = items[low]
  if (!before) return after
  if (!after) return before
  return time - before.time <= after.time - time ? before : after
}
