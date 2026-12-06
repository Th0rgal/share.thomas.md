'use client'

import { memo } from 'react'
import {
  MUSCLE_GROUPS_V5,
  TOTAL_SWIM_DISTANCE_M,
  estimateOffscreenOuraState,
  evaluateFiberRecruitment,
  evaluateLiveCardiacState,
  muscleThermalCss,
  type CardiacVolumeSummaryV5,
  type MuscleStimulusSummaryV5,
  type Swm5Sample,
} from './sessionV5'
import { spotlightStoreV5, useSpotlightV5 } from './spotlightStore'

export interface MuscleStripProps {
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

  const liveCardiac = evaluateLiveCardiacState(currentBpm ?? cardiacSummary.meanBpm)
  const isHeartActive = highlightedMuscle === 'heart'
  const isHeartLocked = lockedMuscle === 'heart'
  const heartCursorPct = mapBpmToZoneBarPct(liveCardiac.bpm, cardiacSummary.zones)

  return (
    <section
      className="swim-v5-muscles"
      aria-label="Cardiac volume intensity, bilateral muscle recruitment, stimulated fiber types, and 18 m pool Oura-extended equivalents"
    >
      <div className="swim-v5-section-bar">
        <div className="swim-v5-kicker-group">
          <span className="swim-v5-kicker">
            CARDIAC &amp; MUSCLE STIMULATION
            {isContinuation ? ' · 5.5–18 M CONT.' : !isPresent ? ' · 5.5–18 M OURA' : ''}
          </span>
          <span className="swim-v5-fiber-legend" aria-hidden="true">
            <span>
              <i className="is-typeI" />
              Type I (Ox.)
            </span>
            <span>
              <i className="is-typeIIa" />
              Type IIa (FOG)
            </span>
            <span>
              <i className="is-typeIIx" />
              Type IIx (Glyc.)
            </span>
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

      {/* FEATURED CARDIAC MYOCARDIUM VOLUME, INTENSITY ZONES & WALKING EQUIVALENT */}
      <button
        type="button"
        className={`swim-v5-heart-card${isHeartActive ? ' is-active' : ''}`}
        aria-pressed={isHeartLocked}
        onMouseEnter={() => spotlightStoreV5.setHovered('heart')}
        onMouseLeave={() => spotlightStoreV5.setHovered(null)}
        onClick={() => spotlightStoreV5.toggleLock('heart')}
      >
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
              title="Striated branched cardiomyocytes (~40% mitochondrial volume, fatigue-resistant oxidative metabolism)"
            >
              Cardiac Striated · Oxidative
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
              Z2 Aerobic {cardiacSummary.zones.z2Pct}%
            </span>
            <span>
              <i className="is-z3" />
              Z3 Tempo {cardiacSummary.zones.z3Pct}%
            </span>
            <span className="is-dominant">
              <i className="is-z4" />
              Z4 Threshold {cardiacSummary.zones.z4Pct}%
            </span>
            <span>
              <i className="is-z5" />
              Z5 VO₂max {cardiacSummary.zones.z5Pct}%
            </span>
          </div>
          <span className="swim-v5-hz-stats">
            Mean {cardiacSummary.meanBpm} bpm ({cardiacSummary.meanHrrPct}% HRR) · Peak {cardiacSummary.peakBpm} bpm
          </span>
        </div>

        <div className="swim-v5-mrow-sub">
          <span className="swim-v5-mrole">
            {cardiacSummary.totalBeats.toLocaleString('en-US')} heartbeats (+
            {cardiacSummary.excessBeatsAboveRest.toLocaleString('en-US')} net)
            <span className="swim-v5-mfiber-split">
              {' · '}~{cardiacSummary.bloodPumpedLiters} L blood pumped · ~{cardiacSummary.myocardialWorkKj} kJ stroke work ·{' '}
              {cardiacSummary.bannisterTrimp} TRIMP
            </span>
          </span>
          <span
            className="swim-v5-mgym"
            title={`Net exercise cardiac volume (+${cardiacSummary.excessBeatsAboveRest.toLocaleString('en-US')} beats above 60 bpm rest across 26m 27s) matches ≈ ${cardiacSummary.walkingStepsEquiv.toLocaleString('en-US')} brisk walking steps (~${cardiacSummary.walkingDistanceKm.toFixed(1)} km at 105 steps/min, ~96 bpm)`}
          >
            <b>≈ {cardiacSummary.walkingStepsEquiv.toLocaleString('en-US')}</b> brisk walking steps{' '}
            <em>(~{cardiacSummary.walkingDistanceKm.toFixed(1)} km)</em>
          </span>
        </div>
      </button>

      {/* 10 BILATERAL SKELETAL MUSCLE GROUPS (0..5.5m Camera + 5.5..18m Oura HR Extension) */}
      <div className="swim-v5-mgrid">
        {MUSCLE_GROUPS_V5.map((m, idx) => {
          const hasLiveOrEst = isPresent || Boolean(offscreenEst)
          const instL = isPresent && sample
            ? (sample.muscles20[idx * 2] ?? 0)
            : offscreenEst
              ? (offscreenEst.muscles20[idx * 2] ?? 0)
              : 0
          const instR = isPresent && sample
            ? (sample.muscles20[idx * 2 + 1] ?? 0)
            : offscreenEst
              ? (offscreenEst.muscles20[idx * 2 + 1] ?? 0)
              : 0
          const uncL = isPresent && sample ? (sample.unc20[idx * 2] ?? 0) : offscreenEst ? 0.14 : 0
          const uncR = isPresent && sample ? (sample.unc20[idx * 2 + 1] ?? 0) : offscreenEst ? 0.14 : 0

          const pctL = Math.round(instL * 100)
          const pctR = Math.round(instR * 100)
          const pctUnc = Math.round(0.5 * (uncL + uncR) * 100)

          const liveFiber = evaluateFiberRecruitment(
            m,
            instL,
            instR,
            isPresent ? (sample?.phase ?? 'approach_crawl') : 'approach_crawl',
          )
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
          const filmedKj = stim ? stim.filmedKjL + stim.filmedKjR : 0
          const extKj = stim ? stim.ouraExtendedKjL + stim.ouraExtendedKjR : 0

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
              <div className="swim-v5-mrow-top">
                <div className="swim-v5-mtitle">
                  <span className="swim-v5-mname">{m.label}</span>
                  <span
                    className={`swim-v5-fiber-pill is-${hasLiveOrEst ? liveFiber.dominant : 'idle'}`}
                    title={
                      hasLiveOrEst
                        ? `${liveFiber.detail}${!inCameraZone ? ' (5.5–18 m standard-swim continuation + Oura HR)' : ''} · Full-session share: ${pctI}% Type I, ${pctIIa}% Type IIa, ${pctIIx}% Type IIx`
                        : `Full-session stimulated fiber share: ${pctI}% Type I, ${pctIIa}% Type IIa, ${pctIIx}% Type IIx`
                    }
                  >
                    {hasLiveOrEst ? liveFiber.shortBadge : `I ${pctI}% · IIa ${pctIIa}%`}
                  </span>
                </div>

                <span className="swim-v5-mvals">
                  {isPresent && inCameraZone ? (
                    <>
                      <b>
                        L {String(pctL).padStart(2, '\u2007')} · R {String(pctR).padStart(2, '\u2007')}%
                      </b>
                      <em style={{ visibility: pctUnc > 0 ? 'visible' : 'hidden' }}>
                        ±{String(pctUnc).padStart(2, '\u2007')}%
                      </em>
                    </>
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

              <div className="swim-v5-mbars" aria-hidden="true">
                <div className="swim-v5-mtrack">
                  <span className="swim-v5-mtick" style={{ left: `${threshIIaPct}%` }} />
                  <span className="swim-v5-mtick" style={{ left: `${threshIIxPct}%` }} />
                  {hasLiveOrEst && (
                    <div
                      className="swim-v5-mfill"
                      style={{
                        transform: `scaleX(${Math.max(0, Math.min(1, instL)).toFixed(3)})`,
                        backgroundColor: muscleThermalCss(instL, uncL),
                      }}
                    />
                  )}
                  {isPresent && inCameraZone && uncL > 0.01 && (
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
                  {hasLiveOrEst && (
                    <div
                      className="swim-v5-mfill"
                      style={{
                        transform: `scaleX(${Math.max(0, Math.min(1, instR)).toFixed(3)})`,
                        backgroundColor: muscleThermalCss(instR, uncR),
                      }}
                    />
                  )}
                  {isPresent && inCameraZone && uncR > 0.01 && (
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
                      ? `18 m pool session (${stim.sessionKjTotal.toFixed(1)} kJ = ${filmedKj.toFixed(1)} kJ filmed 0–5.5 m + ${extKj.toFixed(1)} kJ Oura HR-extended 5.5–18 m) ≈ ${stim.equivReps} ${m.gymEquiv.unitPlural} at ${m.gymEquiv.loadLabel}`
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

const MuscleStrip = memo(MuscleStripInner)
export default MuscleStrip
