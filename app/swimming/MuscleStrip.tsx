'use client'

import { useMemo, useState } from 'react'
import {
  MUSCLE_GROUPS_V5,
  muscleThermalCss,
  sampleMuscleVolumeAtMediaTime,
  type MuscleGroupIdV5,
  type MuscleVolumeTimeline,
  type Swm5Sample,
} from './sessionV5'

type MuscleViewMode = 'volume' | 'instant'

export interface MuscleStripProps {
  sample: Swm5Sample | null
  volumeTimeline: MuscleVolumeTimeline | null
  mediaTime: number
  highlightedMuscle: MuscleGroupIdV5 | null
  lockedMuscle: MuscleGroupIdV5 | null
  onHighlightMuscle: (id: MuscleGroupIdV5 | null, locked?: boolean) => void
}

function formatKj(v: number): string {
  return v.toFixed(2).replace('.', ',')
}

const SPARK_W = 240
const SPARK_H = 22
const SPARK_PAD_Y = 2

export default function MuscleStrip({
  sample,
  volumeTimeline,
  mediaTime,
  highlightedMuscle,
  lockedMuscle,
  onHighlightMuscle,
}: MuscleStripProps) {
  const [mode, setMode] = useState<MuscleViewMode>('volume')
  const isPresent = Boolean(sample?.present)

  // Precompute static SVG path strings for the full session (G & D cumulative curves per group)
  const sparkPaths = useMemo(() => {
    if (!volumeTimeline) return null
    const S = volumeTimeline.sparkTimes.length
    const scaleY = Math.max(1e-4, volumeTimeline.maxChannelTotalKj)
    const innerH = SPARK_H - SPARK_PAD_Y * 2

    return MUSCLE_GROUPS_V5.map((_, idx) => {
      const arrL = volumeTimeline.sparkKjByChannel[idx * 2]
      const arrR = volumeTimeline.sparkKjByChannel[idx * 2 + 1]
      const ptsL: string[] = []
      const ptsR: string[] = []
      for (let s = 0; s < S; s++) {
        const x = ((s / Math.max(1, S - 1)) * SPARK_W).toFixed(1)
        const yL = (SPARK_PAD_Y + (1 - Math.min(1, arrL[s] / scaleY)) * innerH).toFixed(1)
        const yR = (SPARK_PAD_Y + (1 - Math.min(1, arrR[s] / scaleY)) * innerH).toFixed(1)
        ptsL.push(`${s === 0 ? 'M' : 'L'}${x},${yL}`)
        ptsR.push(`${s === 0 ? 'M' : 'L'}${x},${yR}`)
      }
      const lineL = ptsL.join(' ')
      const lineR = ptsR.join(' ')
      const areaL = `${lineL} L${SPARK_W},${SPARK_H - SPARK_PAD_Y} L0,${SPARK_H - SPARK_PAD_Y} Z`
      const areaR = `${lineR} L${SPARK_W},${SPARK_H - SPARK_PAD_Y} L0,${SPARK_H - SPARK_PAD_Y} Z`
      return { lineL, lineR, areaL, areaR }
    })
  }, [volumeTimeline])

  // Sample exact cumulative kJ up to current mediaTime (monotonically grows as video plays)
  const liveVol = useMemo(() => {
    if (!volumeTimeline) return null
    return sampleMuscleVolumeAtMediaTime(volumeTimeline, mediaTime)
  }, [volumeTimeline, mediaTime])

  const progressFrac = volumeTimeline
    ? Math.max(0, Math.min(1, mediaTime / Math.max(1e-3, volumeTimeline.totalDurationS)))
    : 0
  const playheadX = progressFrac * SPARK_W
  const scaleMax = volumeTimeline ? Math.max(1e-4, volumeTimeline.maxChannelTotalKj) : 1
  const canInteract = mode === 'volume' ? Boolean(volumeTimeline) : isPresent

  return (
    <section
      className="swim-v5-muscles"
      aria-label={
        mode === 'volume'
          ? 'Volume musculaire cumulé au cours du temps G / D'
          : 'Activation musculaire instantanée bilatérale G / D'
      }
    >
      <div className="swim-v5-section-bar">
        <div className="swim-v5-kicker-group">
          <span className="swim-v5-kicker">
            GROUPES MUSCULAIRES · G / D
            {mode === 'volume'
              ? ' · VOLUME CUMULÉ'
              : !isPresent
                ? ' · HORS CHAMP'
                : ''}
          </span>
          {mode === 'volume' && liveVol && volumeTimeline && (
            <span className="swim-v5-vol-total" title="Travail mécanique cumulé jusqu'à l'instant courant">
              {formatKj(liveVol.totalKj)} / {formatKj(volumeTimeline.totalSessionKj)} kJ
            </span>
          )}
          {mode === 'volume' && (
            <span className="swim-v5-vol-legend" aria-hidden="true">
              <i className="is-left" />G
              <i className="is-right" />D
            </span>
          )}
        </div>

        <div className="swim-v5-section-actions">
          {highlightedMuscle && (
            <button
              type="button"
              className="swim-v5-reset-chip"
              onClick={() => onHighlightMuscle(null, false)}
            >
              Tout afficher
            </button>
          )}
          <div className="swim-v5-mode-toggle" role="group" aria-label="Mode d'affichage musculaire">
            <button
              type="button"
              className={mode === 'volume' ? 'is-active' : ''}
              aria-pressed={mode === 'volume'}
              onClick={() => setMode('volume')}
            >
              Volume
            </button>
            <button
              type="button"
              className={mode === 'instant' ? 'is-active' : ''}
              aria-pressed={mode === 'instant'}
              onClick={() => setMode('instant')}
            >
              Instantané
            </button>
          </div>
        </div>
      </div>

      <div className="swim-v5-mgrid">
        {MUSCLE_GROUPS_V5.map((m, idx) => {
          const instL = isPresent && sample ? (sample.muscles20[idx * 2] ?? 0) : 0
          const instR = isPresent && sample ? (sample.muscles20[idx * 2 + 1] ?? 0) : 0
          const uncL = isPresent && sample ? (sample.unc20[idx * 2] ?? 0) : 0
          const uncR = isPresent && sample ? (sample.unc20[idx * 2 + 1] ?? 0) : 0

          const volL = liveVol ? (liveVol.cumKj20[idx * 2] ?? 0) : 0
          const volR = liveVol ? (liveVol.cumKj20[idx * 2 + 1] ?? 0) : 0
          const sharePct =
            liveVol && liveVol.totalKj > 1e-4 ? Math.round(((volL + volR) / liveVol.totalKj) * 100) : 0

          const pctL = Math.round(instL * 100)
          const pctR = Math.round(instR * 100)
          const pctUnc = Math.round(0.5 * (uncL + uncR) * 100)

          const isActive = canInteract && highlightedMuscle === m.id
          const isLocked = canInteract && lockedMuscle === m.id
          const sp = sparkPaths?.[idx]
          const innerH = SPARK_H - SPARK_PAD_Y * 2
          const dotYL = SPARK_PAD_Y + (1 - Math.min(1, volL / scaleMax)) * innerH
          const dotYR = SPARK_PAD_Y + (1 - Math.min(1, volR / scaleMax)) * innerH
          const clipId = `swim-v5-vol-clip-${m.id}`

          return (
            <button
              key={m.id}
              type="button"
              className={`swim-v5-mrow${isActive ? ' is-active' : ''}${!canInteract ? ' is-absent' : ''}`}
              aria-pressed={isLocked}
              disabled={!canInteract}
              onMouseEnter={() => {
                if (canInteract && !lockedMuscle) onHighlightMuscle(m.id, false)
              }}
              onMouseLeave={() => {
                if (canInteract && !lockedMuscle) onHighlightMuscle(null, false)
              }}
              onClick={() => {
                if (!canInteract) return
                if (isLocked) onHighlightMuscle(null, false)
                else onHighlightMuscle(m.id, true)
              }}
            >
              <div className="swim-v5-mrow-top">
                <span className="swim-v5-mname">{m.label}</span>
                <span className="swim-v5-mvals">
                  {mode === 'volume' ? (
                    liveVol ? (
                      <>
                        <b>
                          G {formatKj(volL)} · D {formatKj(volR)} kJ
                        </b>
                        {sharePct > 0 && <em>{sharePct}%</em>}
                      </>
                    ) : (
                      <b>G — · D —</b>
                    )
                  ) : isPresent ? (
                    <>
                      <b>
                        G {String(pctL).padStart(2, '\u2007')} · D {String(pctR).padStart(2, '\u2007')}%
                      </b>
                      {pctUnc > 0 && <em>±{pctUnc}%</em>}
                    </>
                  ) : (
                    <b>G — · D —</b>
                  )}
                </span>
              </div>

              {mode === 'volume' ? (
                <div className="swim-v5-vol-viz" aria-hidden="true">
                  <div className="swim-v5-mbars">
                    <div className="swim-v5-mtrack">
                      <div
                        className="swim-v5-mfill is-vol-left"
                        style={{ width: `${Math.max(0, Math.min(100, (volL / scaleMax) * 100)).toFixed(1)}%` }}
                      />
                    </div>
                    <div className="swim-v5-mtrack">
                      <div
                        className="swim-v5-mfill is-vol-right"
                        style={{ width: `${Math.max(0, Math.min(100, (volR / scaleMax) * 100)).toFixed(1)}%` }}
                      />
                    </div>
                  </div>

                  {sp && (
                    <svg
                      className="swim-v5-vol-spark"
                      viewBox={`0 0 ${SPARK_W} ${SPARK_H}`}
                      preserveAspectRatio="none"
                    >
                      <defs>
                        <clipPath id={clipId}>
                          <rect x={0} y={0} width={playheadX} height={SPARK_H} />
                        </clipPath>
                      </defs>
                      {/* Ghost full-session volume trajectory */}
                      <path d={sp.lineL} className="swim-v5-spark-ghost" fill="none" vectorEffect="non-scaling-stroke" />
                      <path d={sp.lineR} className="swim-v5-spark-ghost" fill="none" vectorEffect="non-scaling-stroke" />
                      {/* Filled & solid cumulative trajectory up to playhead */}
                      <g clipPath={`url(#${clipId})`}>
                        <path d={sp.areaL} className="swim-v5-spark-area-l" />
                        <path d={sp.areaR} className="swim-v5-spark-area-r" />
                        <path d={sp.lineL} className="swim-v5-spark-line-l" fill="none" vectorEffect="non-scaling-stroke" />
                        <path d={sp.lineR} className="swim-v5-spark-line-r" fill="none" vectorEffect="non-scaling-stroke" />
                      </g>
                      {/* Live playhead hairline & non-stretched G/D cumulative value markers */}
                      <line
                        x1={playheadX}
                        x2={playheadX}
                        y1={0}
                        y2={SPARK_H}
                        className="swim-v5-spark-cursor"
                        vectorEffect="non-scaling-stroke"
                      />
                      <ellipse cx={playheadX} cy={dotYL} rx={1.15} ry={2.3} className="swim-v5-spark-dot-l" />
                      <ellipse cx={playheadX} cy={dotYR} rx={1.15} ry={2.3} className="swim-v5-spark-dot-r" />
                    </svg>
                  )}
                </div>
              ) : (
                <div className="swim-v5-mbars" aria-hidden="true">
                  <div className="swim-v5-mtrack">
                    {isPresent && (
                      <div
                        className="swim-v5-mfill"
                        style={{
                          width: `${Math.max(0, Math.min(100, instL * 100)).toFixed(1)}%`,
                          backgroundColor: muscleThermalCss(instL, uncL),
                        }}
                      />
                    )}
                    {isPresent && uncL > 0.01 && (
                      <div
                        className="swim-v5-munc"
                        style={{
                          left: `${Math.max(0, (instL - uncL) * 100).toFixed(1)}%`,
                          width: `${Math.min(100 - Math.max(0, (instL - uncL) * 100), uncL * 200).toFixed(1)}%`,
                        }}
                      />
                    )}
                  </div>
                  <div className="swim-v5-mtrack">
                    {isPresent && (
                      <div
                        className="swim-v5-mfill"
                        style={{
                          width: `${Math.max(0, Math.min(100, instR * 100)).toFixed(1)}%`,
                          backgroundColor: muscleThermalCss(instR, uncR),
                        }}
                      />
                    )}
                    {isPresent && uncR > 0.01 && (
                      <div
                        className="swim-v5-munc"
                        style={{
                          left: `${Math.max(0, (instR - uncR) * 100).toFixed(1)}%`,
                          width: `${Math.min(100 - Math.max(0, (instR - uncR) * 100), uncR * 200).toFixed(1)}%`,
                        }}
                      />
                    )}
                  </div>
                </div>
              )}
            </button>
          )
        })}
      </div>
    </section>
  )
}
