'use client'

import {
  MUSCLE_GROUPS_V5,
  evaluateFiberRecruitment,
  muscleThermalCss,
  type MuscleGroupIdV5,
  type MuscleStimulusSummaryV5,
  type Swm5Sample,
} from './sessionV5'

export interface MuscleStripProps {
  sample: Swm5Sample | null
  stimulusSummary: MuscleStimulusSummaryV5 | null
  highlightedMuscle: MuscleGroupIdV5 | null
  lockedMuscle: MuscleGroupIdV5 | null
  onHighlightMuscle: (id: MuscleGroupIdV5 | null, locked?: boolean) => void
}

export default function MuscleStrip({
  sample,
  stimulusSummary,
  highlightedMuscle,
  lockedMuscle,
  onHighlightMuscle,
}: MuscleStripProps) {
  const isPresent = Boolean(sample?.present)
  const canInteract = isPresent || Boolean(stimulusSummary)

  return (
    <section
      className="swim-v5-muscles"
      aria-label="Bilateral muscle recruitment, stimulated fiber types, and 43-lap gym equivalents"
    >
      <div className="swim-v5-section-bar">
        <div className="swim-v5-kicker-group">
          <span className="swim-v5-kicker">
            MUSCLE RECRUITMENT &amp; FIBER STIMULATION · L / R
            {!isPresent ? ' · OUT OF FRAME' : ''}
          </span>
          <span className="swim-v5-fiber-legend" aria-hidden="true">
            <span>
              <i className="is-typeI" />
              Type I (Slow Ox.)
            </span>
            <span>
              <i className="is-typeIIa" />
              Type IIa (Fast Ox.)
            </span>
            <span>
              <i className="is-typeIIx" />
              Type IIx (Fast Glyc.)
            </span>
          </span>
        </div>

        <div className="swim-v5-section-actions">
          {highlightedMuscle && (
            <button
              type="button"
              className="swim-v5-reset-chip"
              onClick={() => onHighlightMuscle(null, false)}
            >
              Show all
            </button>
          )}
          {stimulusSummary && (
            <span
              className="swim-v5-vol-total"
              title="Total external mechanical work integrated across all 43 pool laps (2,150 m)"
            >
              43-lap work · {stimulusSummary.totalSessionKj.toFixed(0)} kJ
            </span>
          )}
        </div>
      </div>

      <div className="swim-v5-mgrid">
        {MUSCLE_GROUPS_V5.map((m, idx) => {
          const instL = isPresent && sample ? (sample.muscles20[idx * 2] ?? 0) : 0
          const instR = isPresent && sample ? (sample.muscles20[idx * 2 + 1] ?? 0) : 0
          const uncL = isPresent && sample ? (sample.unc20[idx * 2] ?? 0) : 0
          const uncR = isPresent && sample ? (sample.unc20[idx * 2 + 1] ?? 0) : 0

          const pctL = Math.round(instL * 100)
          const pctR = Math.round(instR * 100)
          const pctUnc = Math.round(0.5 * (uncL + uncR) * 100)

          const liveFiber = evaluateFiberRecruitment(m, instL, instR, sample?.phase ?? 'approach_crawl')
          const stim = stimulusSummary?.byGroup[m.id]
          const fw = stim?.fiberWorkShare ?? m.fiberMix
          const pctI = Math.round(fw.typeI * 100)
          const pctIIa = Math.round(fw.typeIIa * 100)
          const pctIIx = Math.max(0, 100 - pctI - pctIIa)

          // Henneman dynamic recruitment threshold ticks along [0..100%] activation bar (inverse of drive = act^0.72)
          const threshIIaPct = (Math.pow(m.fiberMix.typeI, 1 / 0.72) * 100).toFixed(1)
          const threshIIxPct = (Math.pow(m.fiberMix.typeI + m.fiberMix.typeIIa, 1 / 0.72) * 100).toFixed(1)

          const isActive = canInteract && highlightedMuscle === m.id
          const isLocked = canInteract && lockedMuscle === m.id

          return (
            <button
              key={m.id}
              type="button"
              className={`swim-v5-mrow${isActive ? ' is-active' : ''}${!isPresent ? ' is-idle-pose' : ''}`}
              aria-pressed={isLocked}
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
                <div className="swim-v5-mtitle">
                  <span className="swim-v5-mname">{m.label}</span>
                  <span
                    className={`swim-v5-fiber-pill is-${isPresent ? liveFiber.dominant : 'idle'}`}
                    title={
                      isPresent
                        ? `${liveFiber.detail} · 43-lap fiber work: ${pctI}% Type I, ${pctIIa}% Type IIa, ${pctIIx}% Type IIx`
                        : `43-lap stimulated fiber share: ${pctI}% Type I, ${pctIIa}% Type IIa, ${pctIIx}% Type IIx`
                    }
                  >
                    {isPresent ? liveFiber.shortBadge : `I ${pctI}% · IIa ${pctIIa}% · IIx ${pctIIx}%`}
                  </span>
                </div>

                <span className="swim-v5-mvals">
                  {isPresent ? (
                    <>
                      <b>
                        L {String(pctL).padStart(2, '\u2007')} · R {String(pctR).padStart(2, '\u2007')}%
                      </b>
                      {pctUnc > 0 && <em>±{pctUnc}%</em>}
                    </>
                  ) : (
                    <b>L — · R —</b>
                  )}
                </span>
              </div>

              <div className="swim-v5-mbars" aria-hidden="true">
                <div className="swim-v5-mtrack">
                  <span className="swim-v5-mtick" style={{ left: `${threshIIaPct}%` }} />
                  <span className="swim-v5-mtick" style={{ left: `${threshIIxPct}%` }} />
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
                  <span className="swim-v5-mtick" style={{ left: `${threshIIaPct}%` }} />
                  <span className="swim-v5-mtick" style={{ left: `${threshIIxPct}%` }} />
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

              <div className="swim-v5-mrow-sub">
                <span className="swim-v5-mrole">
                  {m.movementRole}
                  <span className="swim-v5-mfiber-split">
                    {' · '}I {pctI}% · IIa {pctIIa}%{pctIIx > 0 ? ` · IIx ${pctIIx}%` : ''}
                  </span>
                </span>
                <span
                  className="swim-v5-mgym"
                  title={
                    stim
                      ? `43-lap session stimulus (${stim.sessionKjTotal.toFixed(1)} kJ) ≈ ${stim.equivReps} ${m.gymEquiv.unitPlural} at ${m.gymEquiv.loadLabel}`
                      : `Targeted gym equivalent (${m.gymEquiv.exercise} at ${m.gymEquiv.loadLabel})`
                  }
                >
                  {stim ? (
                    <>
                      <b>≈ {stim.equivReps}</b> {m.gymEquiv.unitPlural} <em>({m.gymEquiv.loadLabel})</em>
                    </>
                  ) : (
                    <>— {m.gymEquiv.unitPlural}</>
                  )}
                </span>
              </div>
            </button>
          )
        })}
      </div>
    </section>
  )
}
