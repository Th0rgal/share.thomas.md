'use client'

import {
  MUSCLE_GROUPS_V5,
  type MuscleGroupIdV5,
  type Swm5Sample,
  muscleThermalCss,
} from './sessionV5'

export interface MuscleStripProps {
  sample: Swm5Sample | null
  highlightedMuscle: MuscleGroupIdV5 | null
  lockedMuscle: MuscleGroupIdV5 | null
  onHighlightMuscle: (id: MuscleGroupIdV5 | null, locked?: boolean) => void
}

export default function MuscleStrip({
  sample,
  highlightedMuscle,
  lockedMuscle,
  onHighlightMuscle,
}: MuscleStripProps) {
  const isPresent = Boolean(sample?.present)
  return (
    <section className="swim-v5-muscles" aria-label="Activation musculaire bilatérale G / D">
      <div className="swim-v5-section-bar">
        <span className="swim-v5-kicker">
          GROUPES MUSCULAIRES · G / D{!isPresent ? ' · HORS CHAMP' : ''}
        </span>
        {highlightedMuscle && (
          <button
            type="button"
            className="swim-v5-reset-chip"
            onClick={() => onHighlightMuscle(null, false)}
          >
            Tout afficher
          </button>
        )}
      </div>

      <div className="swim-v5-mgrid">
        {MUSCLE_GROUPS_V5.map((m, idx) => {
          const valL = isPresent && sample ? (sample.muscles20[idx * 2] ?? 0) : 0
          const valR = isPresent && sample ? (sample.muscles20[idx * 2 + 1] ?? 0) : 0
          const uncL = isPresent && sample ? (sample.unc20[idx * 2] ?? 0) : 0
          const uncR = isPresent && sample ? (sample.unc20[idx * 2 + 1] ?? 0) : 0
          const pctL = Math.round(valL * 100)
          const pctR = Math.round(valR * 100)
          const pctUnc = Math.round(0.5 * (uncL + uncR) * 100)
          const isActive = isPresent && highlightedMuscle === m.id
          const isLocked = isPresent && lockedMuscle === m.id

          return (
            <button
              key={m.id}
              type="button"
              className={`swim-v5-mrow${isActive ? ' is-active' : ''}${!isPresent ? ' is-absent' : ''}`}
              aria-pressed={isLocked}
              disabled={!isPresent}
              onMouseEnter={() => {
                if (isPresent && !lockedMuscle) onHighlightMuscle(m.id, false)
              }}
              onMouseLeave={() => {
                if (isPresent && !lockedMuscle) onHighlightMuscle(null, false)
              }}
              onClick={() => {
                if (!isPresent) return
                if (isLocked) onHighlightMuscle(null, false)
                else onHighlightMuscle(m.id, true)
              }}
            >
              <div className="swim-v5-mrow-top">
                <span className="swim-v5-mname">{m.label}</span>
                <span className="swim-v5-mvals">
                  {isPresent ? (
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

              <div className="swim-v5-mbars" aria-hidden="true">
                <div className="swim-v5-mtrack">
                  {isPresent && (
                    <div
                      className="swim-v5-mfill"
                      style={{
                        width: `${Math.max(0, Math.min(100, valL * 100)).toFixed(1)}%`,
                        backgroundColor: muscleThermalCss(valL, uncL),
                      }}
                    />
                  )}
                  {isPresent && uncL > 0.01 && (
                    <div
                      className="swim-v5-munc"
                      style={{
                        left: `${Math.max(0, (valL - uncL) * 100).toFixed(1)}%`,
                        width: `${Math.min(100 - Math.max(0, (valL - uncL) * 100), uncL * 200).toFixed(1)}%`,
                      }}
                    />
                  )}
                </div>
                <div className="swim-v5-mtrack">
                  {isPresent && (
                    <div
                      className="swim-v5-mfill"
                      style={{
                        width: `${Math.max(0, Math.min(100, valR * 100)).toFixed(1)}%`,
                        backgroundColor: muscleThermalCss(valR, uncR),
                      }}
                    />
                  )}
                  {isPresent && uncR > 0.01 && (
                    <div
                      className="swim-v5-munc"
                      style={{
                        left: `${Math.max(0, (valR - uncR) * 100).toFixed(1)}%`,
                        width: `${Math.min(100 - Math.max(0, (valR - uncR) * 100), uncR * 200).toFixed(1)}%`,
                      }}
                    />
                  )}
                </div>
              </div>
            </button>
          )
        })}
      </div>
    </section>
  )
}
