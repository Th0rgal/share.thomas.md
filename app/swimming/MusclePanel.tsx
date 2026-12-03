'use client'

import { useMemo } from 'react'
import { MUSCLE_META, PHASE_COLORS, type LoopPoseFrame, type LoopSummary } from './session'

/** Fixed global activation color scale across all 43 loops (never auto-rescaled per loop). */
export function activationColor(a: number, alpha = 1): string {
  const c = Math.max(0, Math.min(1, a))
  let r: number, g: number, b: number
  if (c < 0.38) {
    const u = c / 0.38
    r = 68 + (14 - 68) * u
    g = 96 + (165 - 96) * u
    b = 124 + (178 - 124) * u
  } else if (c < 0.68) {
    const u = (c - 0.38) / 0.3
    r = 14 + (234 - 14) * u
    g = 165 + (138 - 165) * u
    b = 178 + (18 - 178) * u
  } else {
    const u = (c - 0.68) / 0.32
    r = 234 + (239 - 234) * u
    g = 138 + (35 - 138) * u
    b = 18 + (60 - 18) * u
  }
  return `rgba(${Math.round(r)}, ${Math.round(g)}, ${Math.round(b)}, ${alpha})`
}

export default function MusclePanel({
  loop,
  frames,
  clipTime,
  highlightedMuscle,
  onHighlightMuscle,
  onSeek,
}: {
  loop: LoopSummary
  frames: LoopPoseFrame[]
  clipTime: number
  highlightedMuscle: string | null
  onHighlightMuscle: (id: string | null) => void
  onSeek: (t: number) => void
}) {
  const current = useMemo(() => {
    if (!frames.length) return undefined
    let lo = 0
    let hi = frames.length
    while (lo < hi) {
      const m = (lo + hi) >> 1
      if (frames[m].t < clipTime) lo = m + 1
      else hi = m
    }
    const a = frames[lo - 1]
    const b = frames[lo]
    if (!a) return b
    if (!b) return a
    return clipTime - a.t <= b.t - clipTime ? a : b
  }, [frames, clipTime])

  const maxT = frames.length ? Math.max(frames[frames.length - 1].t, 1) : Math.max(1, loop.visibleDur)
  const minT = frames.length ? frames[0].t : 0
  const spanT = Math.max(0.5, maxT - minT)

  const zonePaths = useMemo(() => {
    if (frames.length < 2) return null
    const W = 440
    const H = 88
    const padL = 6
    const padR = 6
    const padT = 8
    const padB = 14
    const innerW = W - padL - padR
    const innerH = H - padT - padB
    const xOf = (t: number) => padL + ((t - minT) / spanT) * innerW
    const yOf = (v: number) => padT + (1 - Math.max(0, Math.min(1, v))) * innerH

    const buildPath = (idxs: number[]) => {
      let d = ''
      let prevT = -999
      for (const f of frames) {
        if (!f.muscles || f.muscles.length < 10) continue
        const mean = idxs.reduce((acc, idx) => acc + f.muscles![idx], 0) / idxs.length
        const cmd = f.t - prevT > 0.25 ? 'M' : 'L'
        d += `${cmd}${xOf(f.t).toFixed(1)},${yOf(mean).toFixed(1)}`
        prevT = f.t
      }
      return d
    }

    return {
      W,
      H,
      xOf,
      brasDos: buildPath([0, 1, 2, 3, 4]),
      tronc: buildPath([5, 6]),
      jambes: buildPath([7, 8, 9]),
    }
  }, [frames, minT, spanT])

  const mLR = current?.musclesLR
  const muscles = current?.muscles ?? []
  const hasMuscles = muscles.length === 10

  return (
    <section className="swim-muscle-panel" aria-label="Activation musculaire bilatérale estimée">
      <div className="swim-muscle-head">
        <div>
          <h3>Activation musculaire déduite par dynamique inverse 3D (SWUM + QP OpenSim)</h3>
          <p>
            Activations <b>G</b>auche / <b>D</b>roite résolues par Newton-Euler récursif (traînée &amp; portance SWUM,
            masse ajoutée, poussée murale) et optimisation statique Crowninshield-Brandt sur bras de levier OpenSim
            (non mesurées par EMG). Survolez ou cliquez un groupe pour l’isoler en 3D.
          </p>
        </div>
        {current?.pW !== undefined && (
          <div className="swim-power-pill">
            <span>Puissance mécanique</span>
            <strong>{Math.round(current.pW)} W</strong>
          </div>
        )}
      </div>

      {current?.torques && current.torques.length >= 7 && (
        <div className="swim-torque-strip" aria-label="Couples articulaires Newton-Euler instantanés">
          <span>
            Épaule G/D <b>{Math.round(current.torques[0])} / {Math.round(current.torques[1])} N·m</b>
          </span>
          <span>
            Coude G/D <b>{Math.round(current.torques[2])} / {Math.round(current.torques[3])} N·m</b>
          </span>
          <span>
            Rachis L5 <b>{Math.round(current.torques[4])} N·m</b>
          </span>
          <span>
            Genou G/D <b>{Math.round(current.torques[5])} / {Math.round(current.torques[6])} N·m</b>
          </span>
        </div>
      )}

      {hasMuscles ? (
        <>
          <div className="swim-muscle-bars">
            {MUSCLE_META.map((m, idx) => {
              const valL = mLR && mLR.length >= 20 ? mLR[m.lrIdx[0]] : (muscles[idx] ?? 0)
              const valR = mLR && mLR.length >= 20 ? mLR[m.lrIdx[1]] : (muscles[idx] ?? 0)
              const isCorePair = m.id === 'rectus_abdominis'
              const isSel = highlightedMuscle === m.id
              return (
                <button
                  key={m.id}
                  type="button"
                  className={`swim-mbar swim-mbar-btn${m.inferred ? ' is-inferred' : ''}${isSel ? ' is-selected' : ''}`}
                  onMouseEnter={() => onHighlightMuscle(m.id)}
                  onMouseLeave={() => onHighlightMuscle(null)}
                  onClick={() => onHighlightMuscle(isSel ? null : m.id)}
                  title={`${m.label} : ${m.role}`}
                >
                  <div className="swim-mbar-label">
                    <span>{m.label}</span>
                    {m.inferred && <em>indirect</em>}
                    <b>
                      {isCorePair ? 'Ab' : 'G'} {Math.round(valL * 100)} · {isCorePair ? 'Do' : 'D'} {Math.round(valR * 100)} %
                    </b>
                  </div>
                  <div className="swim-mbar-dual">
                    <div className="swim-mbar-track">
                      <div
                        className="swim-mbar-fill"
                        style={{
                          width: `${Math.round(valL * 100)}%`,
                          background: activationColor(valL, m.inferred ? 0.72 : 0.95),
                        }}
                      />
                    </div>
                    <div className="swim-mbar-track">
                      <div
                        className="swim-mbar-fill"
                        style={{
                          width: `${Math.round(valR * 100)}%`,
                          background: activationColor(valR, m.inferred ? 0.72 : 0.95),
                        }}
                      />
                    </div>
                  </div>
                </button>
              )
            })}
          </div>

          {zonePaths && (
            <div className="swim-muscle-chart-wrap">
              <div className="swim-muscle-legend">
                <span style={{ color: '#0e9aa7' }}>● Bras & dos (traction alternée)</span>
                <span style={{ color: '#d97706' }}>● Tronc & obliques (roulis/culbute)</span>
                <span style={{ color: '#e11d48' }}>● Jambes (poussée mur + battement)</span>
              </div>
              <svg
                viewBox={`0 0 ${zonePaths.W} ${zonePaths.H}`}
                className="swim-muscle-svg"
                role="img"
                aria-label="Courbes d’activation par zone musculaire sur la boucle"
                onClick={e => {
                  const rect = e.currentTarget.getBoundingClientRect()
                  const frac = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width))
                  onSeek(minT + frac * spanT)
                }}
              >
                <line x1="6" y1="8" x2="434" y2="8" stroke="var(--rule)" strokeDasharray="2 3" />
                <line x1="6" y1="41" x2="434" y2="41" stroke="var(--rule)" strokeDasharray="2 3" />
                <line x1="6" y1="74" x2="434" y2="74" stroke="var(--rule)" />
                <path d={zonePaths.brasDos} fill="none" stroke="#0e9aa7" strokeWidth="1.8" />
                <path d={zonePaths.tronc} fill="none" stroke="#d97706" strokeWidth="1.6" strokeDasharray="4 2" />
                <path d={zonePaths.jambes} fill="none" stroke="#e11d48" strokeWidth="1.8" />
                <line
                  x1={zonePaths.xOf(Math.max(minT, Math.min(maxT, clipTime)))}
                  y1="4"
                  x2={zonePaths.xOf(Math.max(minT, Math.min(maxT, clipTime)))}
                  y2="78"
                  stroke={PHASE_COLORS[current?.phase ?? 'approach_crawl']}
                  strokeWidth="1.6"
                />
              </svg>
            </div>
          )}
        </>
      ) : (
        <p className="swim-muted">Chargement des données musculaires de la boucle {loop.loop}…</p>
      )}
    </section>
  )
}
