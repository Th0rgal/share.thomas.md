'use client'

import { elapsed, nearest, type LoopSummary, type OvernightSpo2Baseline, type Sample } from './session'

function buildPath(samples: Sample[], x: (t: number) => number, y: (v: number) => number, maxGap: number): string {
  return samples.map(({ time, value }, i) => {
    const prev = samples[i - 1]
    const cmd = prev && time - prev.time <= maxGap ? 'L' : 'M'
    return `${cmd}${x(time).toFixed(1)},${y(value).toFixed(1)}`
  }).join(' ')
}

export function TimelineChart({
  title,
  subtitle,
  unit,
  samples,
  secondarySamples,
  secondaryLabel,
  duration,
  cursor,
  activeLoop,
  onSeek,
  maxGap,
  color = 'var(--pool-accent)',
  yBounds,
}: {
  title: string
  subtitle?: string
  unit: string
  samples: Sample[]
  secondarySamples?: Sample[]
  secondaryLabel?: string
  duration: number
  cursor: number
  activeLoop?: LoopSummary
  onSeek: (time: number) => void
  maxGap: number
  color?: string
  yBounds?: [number, number]
}) {
  const allVals = [...samples.map(s => s.value), ...(secondarySamples ?? []).map(s => s.value)]
  const minRaw = yBounds ? yBounds[0] : Math.min(...allVals)
  const maxRaw = yBounds ? yBounds[1] : Math.max(...allVals)
  const min = Math.floor(minRaw - (yBounds ? 0 : 1))
  const max = Math.ceil(maxRaw + (yBounds ? 0 : 1))
  const span = Math.max(1, max - min)

  const x = (t: number) => 46 + (554 * Math.max(0, Math.min(duration, t))) / duration
  const y = (v: number) => 122 - (102 * (v - min)) / span

  const mainPath = buildPath(samples, x, y, maxGap)
  const secPath = secondarySamples?.length ? buildPath(secondarySamples, x, y, maxGap * 3) : ''

  const closest = nearest(samples, cursor)
  const current = closest && Math.abs(closest.time - cursor) <= Math.max(maxGap, 30) ? closest : undefined

  return (
    <section className="swim-chart">
      <div className="swim-chart-head">
        <div>
          <h3>{title}</h3>
          {subtitle && <p className="swim-chart-sub">{subtitle}</p>}
        </div>
        <div className="swim-chart-val">
          {current ? `${current.value.toLocaleString('fr-FR')} ${unit}` : '—'}
        </div>
      </div>

      {samples.length || secondarySamples?.length ? (
        <svg
          viewBox="0 0 620 150"
          role="img"
          aria-label={`${title} en ${unit}`}
          onPointerDown={e => {
            const ctm = e.currentTarget.getScreenCTM()
            if (!ctm) return
            const p = new DOMPoint(e.clientX, e.clientY).matrixTransform(ctm.inverse())
            onSeek(Math.max(0, Math.min(duration, ((p.x - 46) / 554) * duration)))
          }}
        >
          {activeLoop && (
            <rect
              x={x(activeLoop.start)}
              y={16}
              width={Math.max(3, x(activeLoop.end) - x(activeLoop.start))}
              height={108}
              fill={color}
              opacity="0.14"
            />
          )}
          {[min, Math.round((min + max) / 2), max].map(v => (
            <g key={v}>
              <line x1="46" x2="600" y1={y(v)} y2={y(v)} className="swim-grid" />
              <text x="38" y={y(v) + 4} textAnchor="end">{v}</text>
            </g>
          ))}
          {mainPath && <path d={mainPath} fill="none" stroke={color} strokeWidth="2.2" />}
          {secPath && <path d={secPath} fill="none" stroke="#e11d48" strokeWidth="2" strokeDasharray="3 3" />}
          {secondarySamples?.map((s, idx) => (
            <circle key={idx} cx={x(s.time)} cy={y(s.value)} r="3.8" fill="#e11d48" stroke="var(--paper-raised)" strokeWidth="1.2" />
          ))}
          <line x1={x(cursor)} x2={x(cursor)} y1="14" y2="126" className="swim-cursor" />
          <text x="46" y="143">0:00</text>
          <text x="323" y="143" textAnchor="middle">{elapsed(duration / 2)}</text>
          <text x="600" y="143" textAnchor="end">{elapsed(duration)}</text>
          {secondaryLabel && (
            <text x="600" y="12" textAnchor="end" fill="#e11d48" fontSize="11">{secondaryLabel}</text>
          )}
        </svg>
      ) : (
        <p className="swim-empty">Aucune mesure horodatée sur cet intervalle.</p>
      )}
    </section>
  )
}

export function Spo2Card({ samples, baseline }: { samples: Sample[]; baseline: OvernightSpo2Baseline }) {
  return (
    <section className="swim-chart">
      <div className="swim-chart-head">
        <div>
          <h3>Oxygénation sanguine (SpO₂ · Oura 0x8b)</h3>
          <p className="swim-chart-sub">
            {samples.length
              ? `${samples.length} mesures capturées pendant la séance`
              : 'Oura Ring 5 ne mesure pas la SpO₂ en nage diurne (0 événement 0x8b entre 15:53 et 16:20 UTC).'}
          </p>
        </div>
        <div className="swim-chart-val">{baseline.mean.toLocaleString('fr-FR')} % <small>nuit</small></div>
      </div>
      <div className="swim-spo2-baseline">
        <div><span>Fenêtre nocturne (29 nov.)</span><strong>{baseline.windowLabel}</strong></div>
        <div><span>Moyenne / Médiane</span><strong>{baseline.mean} % / {baseline.median} %</strong></div>
        <div><span>5ᵉ percentile</span><strong>{baseline.p5} %</strong></div>
        <div><span>Échantillons 0x8b</span><strong>{baseline.samples.toLocaleString('fr-FR')}</strong></div>
      </div>
    </section>
  )
}

export function LoopSplitsChart({
  loops,
  activeLoopIndex,
  onSelectLoop,
}: {
  loops: LoopSummary[]
  activeLoopIndex: number
  onSelectLoop: (idx: number) => void
}) {
  const validSplits = loops.map(l => l.splitS).filter((v): v is number => v !== null)
  const minS = validSplits.length ? Math.floor(Math.min(...validSplits) - 2) : 28
  const maxS = validSplits.length ? Math.ceil(Math.max(...validSplits) + 2) : 42
  const span = Math.max(1, maxS - minS)
  const barW = 540 / Math.max(1, loops.length)

  return (
    <section className="swim-chart">
      <div className="swim-chart-head">
        <div>
          <h3>Allure des 43 boucles (temps par aller-retour)</h3>
          <p className="swim-chart-sub">Dérive progressive de fatigue (32 s → 39 s) puis accélération sur la boucle 43 (34 s). Cliquez une barre pour voir la boucle.</p>
        </div>
        <div className="swim-chart-val">
          {loops[activeLoopIndex]?.splitS ? `${loops[activeLoopIndex].splitS?.toFixed(1)} s` : 'B1'}
        </div>
      </div>
      <svg viewBox="0 0 620 148" role="img" aria-label="Temps par boucle des 43 passages">
        {[minS, Math.round((minS + maxS) / 2), maxS].map(v => {
          const yPos = 118 - (96 * (v - minS)) / span
          return (
            <g key={v}>
              <line x1="46" x2="594" y1={yPos} y2={yPos} className="swim-grid" />
              <text x="38" y={yPos + 4} textAnchor="end">{v}s</text>
            </g>
          )
        })}
        {loops.map((lp, idx) => {
          const val = lp.splitS ?? validSplits[0] ?? 34
          const h = Math.max(4, (96 * (val - minS)) / span)
          const xPos = 48 + idx * barW
          const isActive = idx === activeLoopIndex
          return (
            <g key={lp.loop} className="swim-bar" onClick={() => onSelectLoop(idx)}>
              <rect
                x={xPos + 1}
                y={118 - h}
                width={Math.max(3, barW - 2.2)}
                height={h}
                rx="2"
                fill={isActive ? '#d97706' : 'var(--pool-accent)'}
                opacity={isActive ? 1 : 0.72}
              />
              <title>{`Boucle ${lp.loop} : ${lp.splitS ? lp.splitS + ' s' : 'départ'} (${elapsed(lp.start)})`}</title>
            </g>
          )
        })}
        <text x="48" y="138">B1</text>
        <text x="320" y="138" textAnchor="middle">B22</text>
        <text x="594" y="138" textAnchor="end">B{loops.length}</text>
      </svg>
    </section>
  )
}
