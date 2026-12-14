'use client'

import { memo, useMemo } from 'react'
import MuscleAnatomyGlyph from './MuscleAnatomyGlyph'
import {
  MUSCLE_GROUPS_V5,
  TOTAL_SWIM_DISTANCE_M,
  estimateOffscreenOuraState,
  evaluateFiberRecruitment,
  evaluateLiveCardiacState,
  muscleThermalCss,
  sampleCycleSmoothedMuscles20,
  type CardiacVolumeSummaryV5,
  type MuscleStimulusSummaryV5,
  type Swm5Sample,
  type Swm5Stream,
} from './sessionV5'
import { spotlightStoreV5, useSpotlightV5 } from './spotlightStore'

export interface MuscleStripProps {
  stream?: Swm5Stream | null
  sample: Swm5Sample | null
  stimulusSummary: MuscleStimulusSummaryV5 | null
  cardiacSummary: CardiacVolumeSummaryV5
  currentBpm: number | null
  currentCadenceSpm: number
  sessionTimeS: number
  activeLoop: number
}

/** Map live BPM onto the 4-zone intensity-of-volume bar [0..100%] so the live needle lands inside its active zone. */
function mapBpmToZoneBarPct(bpm: number, zones: CardiacVolumeSummaryV5['zones']): number {
  const { z2Pct, z3Pct, z4Pct, z5Pct } = zones
  if (bpm < 138) {
    const u = Math.max(0, Math.min(1, (bpm - 95) / (138 - 95)))
    return u * z2Pct
  }
  if (bpm < 154) {
    const u = (bpm - 138) / (154 - 138)
    return z2Pct + u * z3Pct
  }
  if (bpm < 167) {
    const u = (bpm - 154) / (167 - 154)
    return z2Pct + z3Pct + u * z4Pct
  }
  const u = Math.max(0, Math.min(1, (bpm - 167) / (178 - 167)))
  return z2Pct + z3Pct + z4Pct + u * z5Pct
}

function MuscleStripInner({
  stream = null,
  sample,
  stimulusSummary,
  cardiacSummary,
  currentBpm,
  currentCadenceSpm,
  sessionTimeS,
  activeLoop,
}: MuscleStripProps) {
  const { active: highlightedMuscle, locked: lockedMuscle } = useSpotlightV5()
  const isPresent = Boolean(sample?.present)
  const inCameraZone = Boolean(sample?.inCameraZone)
  const isContinuation = isPresent && !inCameraZone
  const canInteract = isPresent || Boolean(stimulusSummary)

  // Approximate off-screen (5.5..18 m far pool) bilateral freestyle recruitment when no SWM5 frame is active
  const offscreenEst =
    !isPresent && stimulusSummary
      ? estimateOffscreenOuraState(stimulusSummary, activeLoop, sessionTimeS, currentBpm, currentCadenceSpm)
      : null

  // Full 2-arm stroke-cycle (~2.64 s) bilateral average so L/R % badges reflect true stroke-cycle symmetry
  // while the anatomical figure & dual L/R bars animate live with every alternating stroke!
  const cycleBuf = useMemo(() => new Float32Array(20), [])
  const cycleMuscles20 =
    isPresent && sample && stream
      ? sampleCycleSmoothedMuscles20(stream, sample.mediaTime, 1.32, cycleBuf)
      : null

  const liveCardiac = evaluateLiveCardiacState(currentBpm ?? cardiacSummary.meanBpm)
  const isHeartActive = highlightedMuscle === 'heart'
  const isHeartLocked = lockedMuscle === 'heart'
  const heartCursorPct = mapBpmToZoneBarPct(liveCardiac.bpm, cardiacSummary.zones)

  return (
    <section
      className="swim-v5-muscles"
      aria-label="Cardiac volume intensity, bilateral muscle anatomy, red and white fiber contraction physiology, and 18 m pool Oura-extended equivalents"
    >
      <div className="swim-v5-section-bar">
        <div className="swim-v5-kicker-group">
          <span className="swim-v5-kicker">
            Heart &amp; muscles
            {isContinuation ? ' · 5.5–18 M CONT.' : !isPresent ? ' · 5.5–18 M OURA' : ''}
          </span>
        </div>

        <div className="swim-v5-section-actions">
          <button
            type="button"
            className={`swim-v5-reset-chip${lockedMuscle ? '' : ' is-hidden'}`}
            tabIndex={lockedMuscle ? 0 : -1}
            aria-hidden={!lockedMuscle}
            onClick={() => spotlightStoreV5.clearAll()}
          >
            Unlock
          </button>
          {stimulusSummary && (
            <span
              className="swim-v5-vol-total"
              title={`Full 18 m pool session (${TOTAL_SWIM_DISTANCE_M.toLocaleString('en-US')} m across 43 round-trips): ${stimulusSummary.filmedTotalKj.toFixed(1)} kJ filmed in 0–5.5 m camera zone + ${stimulusSummary.ouraExtendedTotalKj.toFixed(1)} kJ extended across unfilmed 5.5–18 m segments via Oura Ring 5 HR reserve`}
            >
              {TOTAL_SWIM_DISTANCE_M.toLocaleString('en-US')} m · {stimulusSummary.totalSessionKj.toFixed(0)} kJ{' '}
              <em>
                ({stimulusSummary.filmedTotalKj.toFixed(0)} filmed + {stimulusSummary.ouraExtendedTotalKj.toFixed(0)} Oura)
              </em>
            </span>
          )}
        </div>
      </div>

      <details className="swim-key">
        <summary>Muscle fibers and work estimates</summary>
        <div className="swim-v5-fiber-guide" aria-label="Red versus white muscle fiber contraction physiology and mechanical work equivalence">
          <div className="swim-v5-fg-item">
            <span className="swim-v5-fg-dot is-red" aria-hidden="true" />
            <div>
              <strong>Red fibers · Slow-twitch (Type I)</strong>
              <span>Myoglobin-rich aerobic endurance — slow, fatigue-resistant contractions sustaining rhythm &amp; body trim.</span>
            </div>
          </div>
          <div className="swim-v5-fg-item">
            <span className="swim-v5-fg-dot is-white" aria-hidden="true" />
            <div>
              <strong>White fibers · Fast-twitch (Type IIa / IIx)</strong>
              <span>Glycogen-fueled rapid force — recruited above threshold for heavy water catch &amp; explosive wall push-offs.</span>
            </div>
          </div>
          <div className="swim-v5-fg-item">
            <span className="swim-v5-fg-dot is-work" aria-hidden="true" />
            <div>
              <strong>Gym equivalents · Endurance work (kJ)</strong>
              <span>Matched by 3D concentric work (force × shortening) + isometric holds across ~1,200 low-load strokes, not failure sets.</span>
            </div>
          </div>
        </div>
      </details>

      {/* FEATURED CARDIAC MYOCARDIUM VOLUME, INTENSITY ZONES & WALKING EQUIVALENT */}
      <button
        type="button"
        className={`swim-v5-heart-card${isHeartActive ? ' is-active' : ''}`}
        aria-pressed={isHeartLocked}
        onMouseEnter={() => spotlightStoreV5.setHovered('heart')}
        onMouseLeave={() => spotlightStoreV5.setHovered(null)}
        onClick={() => spotlightStoreV5.toggleLock('heart')}
      >
        <div className="swim-v5-mcard-layout">
          <MuscleAnatomyGlyph
            id="heart"
            actL={liveCardiac.hrrFrac}
            actR={liveCardiac.hrrFrac}
            colorL="var(--sw-red)"
            colorR="var(--sw-red)"
          />

          <div className="swim-v5-mbody">
            <div className="swim-v5-mrow-top">
              <div className="swim-v5-mtitle">
                <span
                  className="swim-v5-heart-dot"
                  style={{ animationDuration: `${Math.max(0.32, 60 / liveCardiac.bpm).toFixed(2)}s` }}
                  aria-hidden="true"
                />
                <span className="swim-v5-mname">Heart · Cardiac myocardium</span>
                <span
                  className="swim-v5-fiber-pill is-typeI"
                  title="100% Red oxidative striated cardiomyocytes (~40% mitochondrial volume, continuous non-fatiguing rhythmic isotonic contraction)"
                >
                  100% Red · Oxidative
                </span>
                <span className={`swim-v5-zone-pill is-${liveCardiac.zoneClass}`} title={liveCardiac.zoneDetail}>
                  {liveCardiac.zoneShort}
                </span>
              </div>

              <span className="swim-v5-mvals">
                <b>
                  {liveCardiac.bpm} bpm · {liveCardiac.hrrPct}% HRR
                </b>
                <em>~{liveCardiac.cardiacOutputLMin.toFixed(1)} L/min</em>
              </span>
            </div>

            <div
              className="swim-v5-heart-bar"
              title={`26m 27s cardiac intensity distribution: Z2 Aerobic ${cardiacSummary.zones.z2Pct}% · Z3 Tempo ${cardiacSummary.zones.z3Pct}% · Z4 Threshold ${cardiacSummary.zones.z4Pct}% · Z5 VO₂max ${cardiacSummary.zones.z5Pct}%`}
            >
              <div className="swim-v5-hz-seg is-z2" style={{ width: `${cardiacSummary.zones.z2Pct}%` }} />
              <div className="swim-v5-hz-seg is-z3" style={{ width: `${cardiacSummary.zones.z3Pct}%` }} />
              <div className="swim-v5-hz-seg is-z4" style={{ width: `${cardiacSummary.zones.z4Pct}%` }} />
              <div className="swim-v5-hz-seg is-z5" style={{ width: `${cardiacSummary.zones.z5Pct}%` }} />
              <span
                className="swim-v5-heart-needle"
                style={{ left: `${Math.max(0.8, Math.min(99.2, heartCursorPct)).toFixed(1)}%` }}
              />
            </div>

            <div className="swim-v5-heart-zones" aria-hidden="true">
              <div className="swim-v5-hz-legend">
                <span>
                  <i className="is-z2" />
                  Z2 {cardiacSummary.zones.z2Pct}%
                </span>
                <span>
                  <i className="is-z3" />
                  Z3 {cardiacSummary.zones.z3Pct}%
                </span>
                <span className="is-dominant">
                  <i className="is-z4" />
                  Z4 Threshold {cardiacSummary.zones.z4Pct}%
                </span>
                <span>
                  <i className="is-z5" />
                  Z5 {cardiacSummary.zones.z5Pct}%
                </span>
              </div>
              <span className="swim-v5-hz-stats">
                Mean {cardiacSummary.meanBpm} bpm · Peak {cardiacSummary.peakBpm} bpm
              </span>
            </div>

            <div className="swim-v5-mrow-sub">
              <span className="swim-v5-mrole">
                Rhythmic ventricular contraction · {cardiacSummary.totalBeats.toLocaleString('en-US')} beats (~
                {cardiacSummary.bloodPumpedLiters} L blood)
              </span>
              <span
                className="swim-v5-mgym"
                title={`Net exercise cardiac volume (+${cardiacSummary.excessBeatsAboveRest.toLocaleString('en-US')} beats above 60 bpm rest across 26m 27s) matches ≈ ${cardiacSummary.walkingStepsEquiv.toLocaleString('en-US')} brisk walking steps (~${cardiacSummary.walkingDistanceKm.toFixed(1)} km at 105 steps/min, ~96 bpm)`}
              >
                <b>≈ {cardiacSummary.walkingStepsEquiv.toLocaleString('en-US')}</b> brisk walking steps{' '}
                <em className="swim-v5-mgym-iso">(~{cardiacSummary.walkingDistanceKm.toFixed(1)}{'\u00A0'}km)</em>
              </span>
            </div>
          </div>
        </div>
      </button>

      {/* 10 SPACIOUS BILATERAL SKELETAL MUSCLE CARDS WITH ANATOMY & RED/WHITE FIBER PHYSIOLOGY */}
      <div className="swim-v5-mgrid">
        {MUSCLE_GROUPS_V5.map((m, idx) => {
          const hasLiveOrEst = isPresent || Boolean(offscreenEst)
          const instL =
            isPresent && sample
              ? (sample.muscles20[idx * 2] ?? 0)
              : offscreenEst
                ? (offscreenEst.muscles20[idx * 2] ?? 0)
                : 0
          const instR =
            isPresent && sample
              ? (sample.muscles20[idx * 2 + 1] ?? 0)
              : offscreenEst
                ? (offscreenEst.muscles20[idx * 2 + 1] ?? 0)
                : 0
          const uncL = isPresent && sample ? (sample.unc20[idx * 2] ?? 0) : offscreenEst ? 0.14 : 0
          const uncR = isPresent && sample ? (sample.unc20[idx * 2 + 1] ?? 0) : offscreenEst ? 0.14 : 0

          // Stroke-cycle (~2.6s) smoothed bilateral balance so L/R % shows true bilateral symmetry (~38% · 38%)
          // while the anatomical muscle diagram & dual L/R bars pulse live with every stroke!
          const dispL = cycleMuscles20 ? cycleMuscles20[idx * 2] : instL
          const dispR = cycleMuscles20 ? cycleMuscles20[idx * 2 + 1] : instR
          const pctL = Math.round(dispL * 100)
          const pctR = Math.round(dispR * 100)

          const liveFiber = evaluateFiberRecruitment(
            m,
            instL,
            instR,
            isPresent ? (sample?.phase ?? 'approach_crawl') : 'approach_crawl',
          )
          const stim = stimulusSummary?.byGroup[m.id]
          const fw = stim?.fiberWorkShare ?? m.fiberMix
          const redPct = Math.round(fw.typeI * 100)
          const pctIIa = Math.round(fw.typeIIa * 100)
          const pctIIx = Math.max(0, 100 - redPct - pctIIa)
          const whitePct = Math.max(0, 100 - redPct)

          // Henneman dynamic recruitment threshold tick where fast White fibers join slow Red fibers
          const threshWhitePct = (Math.pow(m.fiberMix.typeI, 1 / 0.72) * 100).toFixed(1)

          const isActive = canInteract && highlightedMuscle === m.id
          const isLocked = canInteract && lockedMuscle === m.id
          const filmedKj = stim ? stim.filmedKjL + stim.filmedKjR : 0
          const extKj = stim ? stim.ouraExtendedKjL + stim.ouraExtendedKjR : 0
          const colorL = muscleThermalCss(instL, uncL)
          const colorR = muscleThermalCss(instR, uncR)

          return (
            <button
              key={m.id}
              type="button"
              className={`swim-v5-mrow${isActive ? ' is-active' : ''}${!inCameraZone ? ' is-oura-est' : ''}`}
              aria-pressed={isLocked}
              onMouseEnter={() => {
                if (canInteract) spotlightStoreV5.setHovered(m.id)
              }}
              onMouseLeave={() => {
                if (canInteract) spotlightStoreV5.setHovered(null)
              }}
              onClick={() => {
                if (!canInteract) return
                spotlightStoreV5.toggleLock(m.id)
              }}
            >
              <div className="swim-v5-mcard-layout">
                <MuscleAnatomyGlyph id={m.id} actL={instL} actR={instR} colorL={colorL} colorR={colorR} />

                <div className="swim-v5-mbody">
                  <div className="swim-v5-mrow-top">
                    <div className="swim-v5-mtitle">
                      <span className="swim-v5-mname">{m.label}</span>
                      <span
                        className={`swim-v5-fiber-pill is-${hasLiveOrEst ? liveFiber.dominant : 'idle'}`}
                        title={
                          hasLiveOrEst
                            ? `${liveFiber.detail} · Session work split: ${redPct}% Red slow-twitch (Type I) · ${whitePct}% White fast-twitch (${pctIIa}% IIa + ${pctIIx}% IIx)`
                            : `Session work split: ${redPct}% Red slow-twitch (Type I) · ${whitePct}% White fast-twitch`
                        }
                      >
                        {hasLiveOrEst ? liveFiber.shortBadge : `Red ${redPct}% · White ${whitePct}%`}
                      </span>
                    </div>

                    <span
                      className="swim-v5-mvals"
                      title="Stroke-cycle bilateral effort average (~2.6 s window covering both Left and Right strokes); bars below pulse live per frame"
                    >
                      {isPresent && inCameraZone ? (
                        <b>
                          L {String(pctL).padStart(2, '\u2007')}% · R {String(pctR).padStart(2, '\u2007')}%
                        </b>
                      ) : isContinuation ? (
                        <>
                          <b>
                            ~L {String(pctL).padStart(2, '\u2007')} · R {String(pctR).padStart(2, '\u2007')}%
                          </b>
                          <em>Cont.</em>
                        </>
                      ) : offscreenEst ? (
                        <>
                          <b>
                            ~L {String(pctL).padStart(2, '\u2007')} · R {String(pctR).padStart(2, '\u2007')}%
                          </b>
                          <em>Oura</em>
                        </>
                      ) : (
                        <b>L — · R —</b>
                      )}
                    </span>
                  </div>

                  <div className="swim-v5-mcontraction">
                    {liveFiber.contractionMode} <span>· {m.movementRole}</span>
                  </div>

                  <div className="swim-v5-mbars" aria-hidden="true">
                    <div className="swim-v5-mbar-line">
                      <span className="swim-v5-mside">L</span>
                      <div className="swim-v5-mtrack">
                        <span
                          className="swim-v5-mtick"
                          style={{ left: `${threshWhitePct}%` }}
                          title="White fast-twitch recruitment threshold"
                        />
                        {hasLiveOrEst && (
                          <div
                            className="swim-v5-mfill"
                            style={{
                              transform: `scaleX(${Math.max(0, Math.min(1, instL)).toFixed(3)})`,
                              backgroundColor: colorL,
                            }}
                          />
                        )}
                      </div>
                    </div>
                    <div className="swim-v5-mbar-line">
                      <span className="swim-v5-mside">R</span>
                      <div className="swim-v5-mtrack">
                        <span className="swim-v5-mtick" style={{ left: `${threshWhitePct}%` }} />
                        {hasLiveOrEst && (
                          <div
                            className="swim-v5-mfill"
                            style={{
                              transform: `scaleX(${Math.max(0, Math.min(1, instR)).toFixed(3)})`,
                              backgroundColor: colorR,
                            }}
                          />
                        )}
                      </div>
                    </div>
                  </div>

                  <div className="swim-v5-mrow-sub">
                    <span
                      className="swim-v5-mrw-share"
                      title={`Stimulated session fiber work: ${redPct}% Red slow-twitch oxidative (Type I) · ${whitePct}% White fast-twitch (${pctIIa}% Type IIa fast-oxidative + ${pctIIx}% Type IIx glycolytic)`}
                    >
                      <span className="swim-v5-mrw-bar" aria-hidden="true">
                        <i className="is-red" style={{ width: `${redPct}%` }} />
                        <i className="is-white" style={{ width: `${whitePct}%` }} />
                      </span>
                      <span>
                        <b className="is-red-txt">Red {redPct}%</b> · <b className="is-white-txt">White {whitePct}%</b>
                      </span>
                    </span>

                    <span
                      className="swim-v5-mgym"
                      title={
                        stim
                          ? `18 m pool session (${stim.sessionKjTotal.toFixed(1)} kJ concentric 3D work = ${filmedKj.toFixed(1)} kJ filmed 0–5.5 m + ${extKj.toFixed(1)} kJ Oura HR-extended 5.5–18 m) ≈ ${stim.equivReps} ${m.gymEquiv.unitPlural} at ${m.gymEquiv.loadLabel}${
                              m.gymEquiv.isoEquivUnit && stim.isoEquivSeconds >= 15
                                ? ` + ${
                                    stim.isoEquivSeconds < 90
                                      ? `${Math.round(stim.isoEquivSeconds)} s`
                                      : `${(stim.isoEquivSeconds / 60).toFixed(1)} min`
                                  } bilateral isometric ${m.gymEquiv.isoEquivUnit}`
                                : ''
                            } — equal endurance mechanical work across ~1,200 low-load strokes`
                          : `Targeted gym work equivalent (${m.gymEquiv.exercise} at ${m.gymEquiv.loadLabel})`
                      }
                    >
                      {stim ? (
                        <>
                          <b>≈ {stim.equivReps}</b> {m.gymEquiv.unitPlural}{' '}
                          <em className="swim-v5-mgym-iso">({m.gymEquiv.loadLabel.replace(' ', '\u00A0')})</em>
                          {m.gymEquiv.isoEquivUnit && stim.isoEquivSeconds >= 15 && (
                            <>
                              {' '}
                              <span className="swim-v5-mgym-iso">
                                +{' '}
                                <b>
                                  {stim.isoEquivSeconds < 90
                                    ? `${Math.round(stim.isoEquivSeconds)}s`
                                    : `${(stim.isoEquivSeconds / 60).toFixed(1)}m`}
                                </b>
                                {'\u00A0'}
                                {m.gymEquiv.isoEquivUnit}
                              </span>
                            </>
                          )}
                        </>
                      ) : (
                        <>— {m.gymEquiv.unitPlural}</>
                      )}
                    </span>
                  </div>
                </div>
              </div>
            </button>
          )
        })}
      </div>
    </section>
  )
}

const MuscleStrip = memo(MuscleStripInner)
export default MuscleStrip
