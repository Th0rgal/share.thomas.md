'use client'

import { useMemo } from 'react'
import { MUSCLE_META, PHASE_COLORS, type LoopPoseFrame, type LoopSummary } from './session'

/** Fixed global activation color scale across all 43 loops (never auto-rescaled per loop). */
export function activationColor(a: number, alpha = 1): string {
  const c = Math.max(0, Math.min(1, a))
  // 0.0: cool slate (#4b6b84) -> 0.4: pool teal (#0e9aa7) -> 0.7: warm amber (#d97706) -> 1.0: crimson (#e11d48)
  let r: number, g: number, b: number
  if (c < 0.4) {
    const u = c / 0.4
    r = 75 + (14 - 75) * u
    g = 107 + (154 - 107) * u
    b = 132 + (167 - 132) * u
  } else if (c < 0.7) {
    const u = (c - 0.4) / 0.3
    r = 14 + (217 - 14) * u
    g = 154 + (119 - 154) * u
    b = 167 + (6 - 167) * u
  } else {
    const u = (c - 0.7) / 0.3
    r = 217 + (225 - 217) * u
    g = 119 + (29 - 119) * u
    b = 6 + (72 - 6) * u
  }
  return `rgba(${Math.round(r)}, ${Math.round(g)}, ${Math.round(b)}, ${alpha})`
}

export default function MusclePanel({
  loop,
  frames,
  clipTime,
  onSeek,
}: {
  loop: LoopSummary
  frames: LoopPoseFrame[]
  clipTime: number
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

  const muscles = current?.muscles ?? []
  const hasMuscles = muscles.length === 10

  return (
    <section className="swim-muscle-panel" aria-label="Activation musculaire estimée">
      <div className="swim-muscle-head">
        <div>
          <h3>Activation musculaire estimée (modèle 3D + hydrodynamique)</h3>
          <p>
            Sortie de modèle (non mesurée par EMG) : calculée par dynamique inverse sur le squelette rigide invariant
            (traînée/portance SWUM + poussée murale). La co-contraction isométrique n’est pas observable par caméra ;
            les groupes marqués <em>indirect</em> (sans points pied/rachis dédiés) portent une incertitude plus large.
          </p>
        </div>
        {current?.pW !== undefined && (
          <div className="swim-power-pill">
            <span>Puissance articulaire</span>
            <strong>{Math.round(current.pW)} W</strong>
          </div>
        )}
      </div>

      {hasMuscles ? (
        <>
          <div className="swim-muscle-bars">
            {MUSCLE_META.map((m, idx) => {
              const val = muscles[idx] ?? 0
              const pct = Math.round(val * 100)
              return (
                <div key={m.id} className={`swim-mbar${m.inferred ? ' is-inferred' : ''}`}>
                  <div className="swim-mbar-label">
                    <span>{m.label}</span>
                    {m.inferred && <em>indirect</em>}
                    <b>{pct} %</b>
                  </div>
                  <div className="swim-mbar-track">
                    <div
                      className="swim-mbar-fill"
                      style={{
                        width: `${pct}%`,
                        background: activationColor(val, m.inferred ? 0.65 : 0.92),
                      }}
                    />
                  </div>
                </div>
              )
            })}
          </div>

          {zonePaths && (
            <div className="swim-muscle-chart-wrap">
              <div className="swim-muscle-legend">
                <span style={{ color: '#0e9aa7' }}>● Bras & dos (traction)</span>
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
