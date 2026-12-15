'use client'

import { memo, useCallback, useMemo, useState } from 'react'
import {
  sankey,
  sankeyJustify,
  sankeyLinkHorizontal,
  type SankeyLink,
  type SankeyNode
} from 'd3-sankey'
import { area, curveMonotoneX, line } from 'd3-shape'
import {
  BUCKET_MINUTES,
  CAMPAIGN_SUMMARY,
  DAG_SESSIONS,
  FRESH_LINKS,
  FRESH_NODES,
  FRESH_SERIES,
  MISSION_SPAN_MINUTES,
  MODEL_ROWS,
  TASK_ROWS,
  TOTAL_LINKS,
  TOTAL_NODES,
  TOTAL_SERIES,
  type OrbLinkDatum,
  type OrbNodeDatum
} from './resourcesData'

type TokenLens = 'total' | 'fresh'
type ViewMode = 'flow' | 'bars' | 'dag'

type SNode = SankeyNode<OrbNodeDatum, OrbLinkDatum>
type SLink = SankeyLink<OrbNodeDatum, OrbLinkDatum>

interface IsolatedTarget {
  id: string
  label: string
  value: number
  meta: string
  color: string
  note: string
}

const TASK_HEADERS: Record<string, string> = {
  coord: 'Coordinators (79 h continuous campaign)',
  t_compiler: 'lean-native RV32IMAC Backend & ELF Validators',
  t_sphincs: 'SPHINCS- & Protocol Proofs (lean-sphincs)',
  t_sail: 'Official RISC-V Sail ISA & PMP/PMA Refinement',
  t_audit: 'Dual-Family Adversarial Audits & Reviews',
  t_hal: 'Bare-Metal HAL & 5.84 s SCE Acceleration',
  t_silicon: 'Silicon Bring-Up, SW2 Receipts & Tooling'
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

function formatClockAtBucket(idx: number): string {
  // Bucket 0 = 2026-12-12T11:00:00Z
  const baseUtcMs = Date.UTC(2026, 11, 12, 11, 0, 0) + idx * BUCKET_MINUTES * 60_000
  const d = new Date(baseUtcMs)
  const mon = MONTHS[d.getUTCMonth()]
  const day = d.getUTCDate()
  const hh = String(d.getUTCHours()).padStart(2, '0')
  return `${mon} ${day}, ${hh}:00 UTC`
}

function fmtTokM(m: number): string {
  if (m >= 1000) return `${(m / 1000).toFixed(2)}B`
  if (m >= 100) return `${m.toFixed(0)}M`
  if (m >= 10) return `${m.toFixed(1)}M`
  return `${m.toFixed(2)}M`
}

export default function VerityOrbResources() {
  const [lens, setLens] = useState<TokenLens>('total')
  const [view, setView] = useState<ViewMode>('flow')
  const [isolated, setIsolated] = useState<IsolatedTarget | null>(null)
  const [hoverText, setHoverText] = useState<string | null>(null)
  const [hoverIdx, setHoverIdx] = useState<number | null>(null)

  const handleHoverText = useCallback((txt: string | null) => {
    setHoverText((prev) => (prev === txt ? prev : txt))
  }, [])

  const handleHoverIdx = useCallback((idx: number | null) => {
    setHoverIdx((prev) => (prev === idx ? prev : idx))
  }, [])

  const handleSelectTarget = useCallback((target: IsolatedTarget) => {
    setIsolated((prev) => (prev?.id === target.id ? null : target))
  }, [])

  const nodes = lens === 'total' ? TOTAL_NODES : FRESH_NODES
  const links = lens === 'total' ? TOTAL_LINKS : FRESH_LINKS
  const seriesMap = lens === 'total' ? TOTAL_SERIES : FRESH_SERIES

  const totalM = useMemo(
    () => links.reduce((acc, l) => acc + l.value, 0),
    [links]
  )

  const graph = useMemo(() => {
    const layout = sankey<OrbNodeDatum, OrbLinkDatum>()
      .nodeId((d) => d.id)
      .nodeAlign(sankeyJustify)
      .nodeWidth(14)
      .nodePadding(16)
      .nodeSort(null)
      .linkSort(null)
      .extent([
        [222, 14],
        [724, 332]
      ])

    return layout({
      nodes: nodes.map((n) => ({ ...n })),
      links: links.map((l) => ({ ...l }))
    })
  }, [nodes, links])

  const linkPath = useMemo(
    () => sankeyLinkHorizontal<OrbNodeDatum, OrbLinkDatum>(),
    []
  )

  const activeSeriesKey = isolated ? isolated.id : 'all'
  const activeColor = isolated
    ? isolated.color
    : lens === 'total'
      ? 'var(--blue)'
      : 'var(--green)'

  const curve = useMemo(() => {
    const pts = seriesMap[activeSeriesKey] ?? seriesMap.all
    const peak = Math.max(...pts, 0.05)
    const hi = peak * 1.15
    const W = 960
    const padL = 44
    const padR = 16
    const plotW = W - padL - padR
    const topY = 10
    const baseY = 92
    const x = (i: number) => padL + (i / (pts.length - 1)) * plotW
    const y = (v: number) => topY + (1 - v / hi) * (baseY - topY)
    const linePath =
      line<number>()
        .x((_, i) => x(i))
        .y((d) => y(d))
        .curve(curveMonotoneX)(pts) ?? ''
    const areaPath =
      area<number>()
        .x((_, i) => x(i))
        .y0(baseY)
        .y1((d) => y(d))
        .curve(curveMonotoneX)(pts) ?? ''
    return { pts, peak, hi, W, padL, padR, plotW, baseY, x, y, linePath, areaPath }
  }, [seriesMap, activeSeriesKey])

  const switchLens = (next: TokenLens) => {
    setLens(next)
    setIsolated(null)
    setHoverText(null)
  }

  return (
    <div className="ldgr-orb-breakout not-prose">
      <div className="ldgr-orb">
        {/* Topbar */}
        <div className="ldgr-orb-topbar">
          <div className="ldgr-orb-topbar-left">
            <div className="ldgr-orb-crumb">
              <span className="ldgr-orb-dot" />
              <span className="ldgr-orb-crumb-title">verity-signer + lean-native</span>
            </div>

            <div className="ldgr-orb-seg" role="group" aria-label="Visualization view">
              <button
                type="button"
                className={`ldgr-orb-seg-btn ${view === 'flow' ? 'is-active' : ''}`}
                onClick={() => setView('flow')}
              >
                Flow (Model → Task)
              </button>
              <button
                type="button"
                className={`ldgr-orb-seg-btn ${view === 'bars' ? 'is-active' : ''}`}
                onClick={() => setView('bars')}
              >
                By Task &amp; Model
              </button>
              <button
                type="button"
                className={`ldgr-orb-seg-btn ${view === 'dag' ? 'is-active' : ''}`}
                onClick={() => setView('dag')}
              >
                DAG · Sessions ({CAMPAIGN_SUMMARY.sessions})
              </button>
            </div>

            <div className="ldgr-orb-seg" role="group" aria-label="Token accounting lens">
              <button
                type="button"
                className={`ldgr-orb-seg-btn ${lens === 'total' ? 'is-active' : ''}`}
                onClick={() => switchLens('total')}
              >
                All Tokens (2.35B)
              </button>
              <button
                type="button"
                className={`ldgr-orb-seg-btn ${lens === 'fresh' ? 'is-active' : ''}`}
                onClick={() => switchLens('fresh')}
              >
                Uncached + Out (93.5M)
              </button>
            </div>
          </div>

          <div className="ldgr-orb-topbar-right">
            <span className="ldgr-orb-stamp">
              <strong>{fmtTokM(totalM)} tok</strong>
              <span>·</span>
              <span>{CAMPAIGN_SUMMARY.turns.toLocaleString()} turns</span>
              <span>·</span>
              <span>peak {curve.peak.toFixed(1)}M/h</span>
            </span>
          </div>
        </div>

        {/* Main Card */}
        <div className="ldgr-orb-card">
          <div className="ldgr-orb-card-head vs-orb-card-head">
            <div className="vs-orb-head-left">
              <span className="ldgr-orb-col-title">
                {view === 'flow'
                  ? lens === 'total'
                    ? 'Inference Flow · Models → Tasks'
                    : 'Fresh Flow · Uncached + Output'
                  : view === 'bars'
                    ? 'Breakdown · Tasks & Models'
                    : 'Session DAG · 44 Major Runs'}
              </span>
              {isolated && (
                <button
                  type="button"
                  className="ldgr-orb-filter-chip vs-orb-chip"
                  onClick={() => setIsolated(null)}
                >
                  <span className="vs-orb-chip-lbl">{isolated.label}</span>
                  <span aria-hidden="true">×</span>
                </button>
              )}
            </div>

            <div className="vs-orb-head-right">
              <span
                className={
                  hoverText
                    ? 'ldgr-orb-hover-pill vs-orb-status'
                    : 'vs-orb-hint vs-orb-status'
                }
              >
                {hoverText ??
                  (view === 'flow'
                    ? 'Click any model, ribbon, or task to isolate its curve'
                    : view === 'bars'
                      ? 'Click any bar to isolate its hourly throughput'
                      : 'Hover any session bar to inspect model, turns, and tokens')}
              </span>
            </div>
          </div>

          {view === 'flow' ? (
            <div
              className="ldgr-orb-sankey-wrap"
              onMouseLeave={() => handleHoverText(null)}
            >
              <svg
                className="ldgr-orb-svg"
                viewBox="0 0 960 348"
                role="img"
                aria-label="Sankey diagram of inference tokens flowing from seven model pools into six verification and firmware tasks"
              >
                <g>
                  {graph.links.map((l) => {
                    const s = l.source as SNode
                    const t = l.target as SNode
                    const isMatch =
                      isolated?.id === l.id ||
                      isolated?.id === s.id ||
                      isolated?.id === t.id
                    const dimmed = isolated !== null && !isMatch
                    return (
                      <path
                        key={l.id}
                        d={linkPath(l) ?? ''}
                        fill="none"
                        stroke={s.color}
                        strokeWidth={Math.max(2, l.width ?? 2)}
                        strokeOpacity={dimmed ? 0.08 : isMatch ? 0.78 : 0.44}
                        className="ldgr-orb-ribbon"
                        onMouseEnter={() =>
                          handleHoverText(
                            `${s.label} → ${t.label} · ${fmtTokM(l.value)} tok · ${l.meta}`
                          )
                        }
                        onClick={() =>
                          setIsolated((prev) =>
                            prev?.id === l.id
                              ? null
                              : {
                                  id: l.id,
                                  label: `${s.label} → ${t.label}`,
                                  value: l.value,
                                  meta: l.meta,
                                  color: s.color,
                                  note: l.note
                                }
                          )
                        }
                      />
                    )
                  })}
                </g>

                <g>
                  {graph.nodes.map((n) => {
                    const h = Math.max(3, (n.y1 ?? 0) - (n.y0 ?? 0))
                    const isLeft = (n.x0 ?? 0) < 400
                    const isMatch =
                      isolated?.id === n.id ||
                      graph.links.some(
                        (l) =>
                          l.id === isolated?.id &&
                          ((l.source as SNode).id === n.id ||
                            (l.target as SNode).id === n.id)
                      )
                    const dimmed = isolated !== null && !isMatch
                    const cy = (n.y0 ?? 0) + h / 2
                    return (
                      <g
                        key={n.id}
                        className="ldgr-orb-node"
                        style={{ opacity: dimmed ? 0.32 : 1 }}
                        onMouseEnter={() =>
                          handleHoverText(
                            `${n.label} · ${fmtTokM(n.value ?? 0)} tok · ${n.meta}`
                          )
                        }
                        onClick={() =>
                          setIsolated((prev) =>
                            prev?.id === n.id
                              ? null
                              : {
                                  id: n.id,
                                  label: n.label,
                                  value: n.value ?? 0,
                                  meta: n.meta,
                                  color: n.color,
                                  note: n.note
                                }
                          )
                        }
                      >
                        <rect
                          x={n.x0}
                          y={n.y0}
                          width={(n.x1 ?? 0) - (n.x0 ?? 0)}
                          height={h}
                          rx={3}
                          fill={n.color}
                          stroke={isolated?.id === n.id ? 'var(--fg-strong)' : 'none'}
                          strokeWidth={1.5}
                        />
                        <text
                          className="ldgr-orb-node-lbl"
                          x={isLeft ? (n.x0 ?? 0) - 10 : (n.x1 ?? 0) + 10}
                          y={cy - 4}
                          textAnchor={isLeft ? 'end' : 'start'}
                        >
                          {n.label}
                        </text>
                        <text
                          className="ldgr-orb-node-sub"
                          x={isLeft ? (n.x0 ?? 0) - 10 : (n.x1 ?? 0) + 10}
                          y={cy + 9}
                          textAnchor={isLeft ? 'end' : 'start'}
                        >
                          {fmtTokM(n.value ?? 0)} · {n.sub}
                        </text>
                      </g>
                    )
                  })}
                </g>
              </svg>
            </div>
          ) : view === 'bars' ? (
            <BarsBreakdown
              lens={lens}
              isolatedId={isolated?.id ?? null}
              onSelect={handleSelectTarget}
              onHoverText={handleHoverText}
            />
          ) : (
            <DagTimeline
              lens={lens}
              hoverIdx={hoverIdx}
              onHoverIdx={handleHoverIdx}
              onHoverText={handleHoverText}
            />
          )}
        </div>

        {/* Synchronized Hourly Consumption Curve */}
        <div className="ldgr-orb-curve-card">
          <div className="ldgr-orb-curve-head vs-orb-curve-head">
            <span className="ldgr-orb-col-title vs-orb-ellipsis">
              {isolated ? isolated.label : lens === 'total' ? 'All Models & Tasks' : 'Uncached + Output'}{' '}
              · M tok / h
            </span>
            <span className="ldgr-orb-curve-meta vs-orb-ellipsis">
              {hoverIdx !== null ? (
                <>
                  {formatClockAtBucket(hoverIdx)} ·{' '}
                  <strong style={{ color: 'var(--fg-strong)' }}>
                    {curve.pts[hoverIdx].toFixed(lens === 'total' ? 1 : 2)}M tok/h
                  </strong>
                </>
              ) : (
                <>
                  Peak {curve.peak.toFixed(lens === 'total' ? 1 : 2)}M/h · Total{' '}
                  {fmtTokM(isolated ? isolated.value : totalM)} ·{' '}
                  {isolated
                    ? isolated.meta
                    : `${CAMPAIGN_SUMMARY.cacheHitPct}% cached`}
                </>
              )}
            </span>
          </div>

          <svg
            className="ldgr-orb-svg"
            viewBox={`0 0 ${curve.W} 114`}
            role="img"
            aria-label="Hourly token throughput over the four-day build from December 12 to December 15, 2026"
            onMouseMove={(e) => {
              const r = e.currentTarget.getBoundingClientRect()
              const relX = ((e.clientX - r.left) / r.width) * curve.W
              const frac = (relX - curve.padL) / curve.plotW
              const idx = Math.max(
                0,
                Math.min(curve.pts.length - 1, Math.round(frac * (curve.pts.length - 1)))
              )
              handleHoverIdx(idx)
            }}
            onMouseLeave={() => handleHoverIdx(null)}
          >
            <defs>
              <linearGradient id={`vsOrbGrad-${lens}`} x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor={activeColor} stopOpacity={0.28} />
                <stop offset="100%" stopColor={activeColor} stopOpacity={0.01} />
              </linearGradient>
            </defs>

            {[0.5, 1].map((f) => {
              const yv = curve.y(curve.hi * f)
              const lbl =
                curve.hi * f >= 10
                  ? `${Math.round(curve.hi * f)}`
                  : `${(curve.hi * f).toFixed(1)}`
              return (
                <g key={f}>
                  <line
                    x1={curve.padL}
                    x2={curve.W - curve.padR}
                    y1={yv}
                    y2={yv}
                    stroke="var(--stroke-soft)"
                    strokeWidth={1}
                  />
                  <text
                    x={curve.padL - 6}
                    y={yv + 3}
                    textAnchor="end"
                    className="ldgr-orb-node-sub"
                  >
                    {lbl}
                  </text>
                </g>
              )
            })}

            <line
              x1={curve.padL}
              x2={curve.W - curve.padR}
              y1={curve.baseY}
              y2={curve.baseY}
              stroke="var(--stroke)"
              strokeWidth={1}
            />

            <path d={curve.areaPath} fill={`url(#vsOrbGrad-${lens})`} />
            <path
              d={curve.linePath}
              fill="none"
              stroke={activeColor}
              strokeWidth={1.9}
            />

            {hoverIdx !== null && (
              <g>
                <line
                  x1={curve.x(hoverIdx)}
                  y1={8}
                  x2={curve.x(hoverIdx)}
                  y2={curve.baseY}
                  stroke="var(--fg-strong)"
                  strokeOpacity={0.45}
                  strokeDasharray="3 3"
                />
                <circle
                  cx={curve.x(hoverIdx)}
                  cy={curve.y(curve.pts[hoverIdx])}
                  r={3.5}
                  fill={activeColor}
                />
              </g>
            )}

            {[
              { idx: 0, lbl: 'Dec 12 · 11:00 UTC (spec & RV32)' },
              { idx: 25, lbl: 'Dec 13 · 12:00' },
              { idx: 49, lbl: 'Dec 14 · 12:00 (linked ELF)' },
              { idx: 62, lbl: 'Dec 15 · 01:00 (Sail + ANF + SCE)' },
              { idx: 78, lbl: 'Dec 15 · 17:00 UTC' }
            ].map((tk, i, arr) => (
              <text
                key={tk.lbl}
                x={curve.x(tk.idx)}
                y={109}
                textAnchor={
                  i === 0 ? 'start' : i === arr.length - 1 ? 'end' : 'middle'
                }
                className="ldgr-orb-node-sub"
              >
                {tk.lbl}
              </text>
            ))}
          </svg>
        </div>

        {/* Footer */}
        <div className="ldgr-orb-foot vs-orb-foot">
          <span className="vs-orb-ellipsis">
            {isolated
              ? isolated.note
              : `${CAMPAIGN_SUMMARY.proofSharePct}% of total inference (2.05B) went into Lean 4 + Sail proofs; 1.93% (45.4M) went into the HAL & 5.84 s SCE driver.`}
          </span>
          <span className="ldgr-orb-foot-mono vs-orb-foot-right">
            {CAMPAIGN_SUMMARY.cachedM.toFixed(0)}M cached · {CAMPAIGN_SUMMARY.uncachedM.toFixed(1)}M in · {CAMPAIGN_SUMMARY.outputM.toFixed(1)}M out
          </span>
        </div>
      </div>
    </div>
  )
}

const BarsBreakdown = memo(function BarsBreakdown({
  lens,
  isolatedId,
  onSelect,
  onHoverText
}: {
  lens: TokenLens
  isolatedId: string | null
  onSelect: (t: IsolatedTarget) => void
  onHoverText: (txt: string | null) => void
}) {
  const tasks = TASK_ROWS.map((r) => ({
    ...r,
    val: lens === 'total' ? r.totalM : r.uncachedM + r.outputM
  })).sort((a, b) => b.val - a.val)
  const models = MODEL_ROWS.map((r) => ({
    ...r,
    val: lens === 'total' ? r.totalM : r.uncachedM + r.outputM
  })).sort((a, b) => b.val - a.val)

  const maxTask = Math.max(...tasks.map((t) => t.val))
  const maxModel = Math.max(...models.map((m) => m.val))
  const sumVal = tasks.reduce((a, b) => a + b.val, 0)

  return (
    <div className="vs-bars-grid" onMouseLeave={() => onHoverText(null)}>
      <div className="vs-bars-col">
        <div className="vs-bars-col-title">By Task (6 workstreams)</div>
        {tasks.map((t) => {
          const pct = (t.val / sumVal) * 100
          const isSel = isolatedId === t.id
          return (
            <button
              key={t.id}
              type="button"
              className={`vs-bar-btn${isSel ? ' is-active' : ''}`}
              onMouseEnter={() =>
                onHoverText(
                  `${t.name} · ${fmtTokM(t.val)} (${pct.toFixed(1)}%) · ${t.turns.toLocaleString()} turns across ${t.sessions} sessions`
                )
              }
              onClick={() =>
                onSelect({
                  id: t.id,
                  label: t.name,
                  value: t.val,
                  meta: `${pct.toFixed(1)}% · ${t.turns.toLocaleString()} turns`,
                  color: t.color,
                  note: t.note ?? ''
                })
              }
            >
              <div className="vs-bar-top">
                <span className="vs-bar-name">{t.name}</span>
                <span className="vs-bar-num">
                  <strong>{fmtTokM(t.val)}</strong> ({pct.toFixed(1)}%)
                </span>
              </div>
              <div className="vs-bar-track">
                <span
                  className="vs-bar-fill"
                  style={{ width: `${Math.max(2, (t.val / maxTask) * 100)}%`, background: t.color }}
                />
              </div>
              <div className="vs-bar-sub">
                {t.turns.toLocaleString()} turns · {t.uncachedM.toFixed(1)}M new in · {t.outputM.toFixed(2)}M out
              </div>
            </button>
          )
        })}
      </div>

      <div className="vs-bars-col">
        <div className="vs-bars-col-title">By Model (7 models across 4 families)</div>
        {models.map((m) => {
          const pct = (m.val / sumVal) * 100
          const isSel = isolatedId === m.id
          return (
            <button
              key={m.id}
              type="button"
              className={`vs-bar-btn${isSel ? ' is-active' : ''}`}
              onMouseEnter={() =>
                onHoverText(
                  `${m.name} · ${fmtTokM(m.val)} (${pct.toFixed(1)}%) · ${m.turns.toLocaleString()} turns across ${m.sessions} sessions`
                )
              }
              onClick={() =>
                onSelect({
                  id: m.id,
                  label: m.name,
                  value: m.val,
                  meta: `${pct.toFixed(1)}% · ${m.turns.toLocaleString()} turns`,
                  color: m.color,
                  note: m.role ?? ''
                })
              }
            >
              <div className="vs-bar-top">
                <span className="vs-bar-name">{m.name}</span>
                <span className="vs-bar-num">
                  <strong>{fmtTokM(m.val)}</strong> ({pct.toFixed(1)}%)
                </span>
              </div>
              <div className="vs-bar-track">
                <span
                  className="vs-bar-fill"
                  style={{ width: `${Math.max(2, (m.val / maxModel) * 100)}%`, background: m.color }}
                />
              </div>
              <div className="vs-bar-sub">
                {m.sessions} {m.sessions === 1 ? 'session' : 'sessions'} · {m.turns.toLocaleString()} turns · {m.role}
              </div>
            </button>
          )
        })}
      </div>
    </div>
  )
})

type DagRowItem = {
  id: string
  label: string
  header?: string
  startMin: number
  durMin: number
  color: string
  isCoord: boolean
  detail: string
  y: number
}

const DagStaticRows = memo(function DagStaticRows({
  items,
  height,
  onHoverText
}: {
  items: DagRowItem[]
  height: number
  onHoverText: (txt: string | null) => void
}) {
  const x0 = 264
  const x1 = 946
  const plotW = x1 - x0
  const xAt = (min: number) => x0 + (min / MISSION_SPAN_MINUTES) * plotW

  return (
    <>
      {[0, 1440, 2880, 4320, 4740].map((m, idx, arr) => {
        const gx = xAt(m)
        const labels = ['Dec 12 11:00', '+24h (Dec 13)', '+48h (Dec 14)', '+72h (Dec 15)', '+79h']
        return (
          <g key={m}>
            <line
              x1={gx}
              y1={8}
              x2={gx}
              y2={height - 16}
              stroke="var(--stroke-soft)"
              strokeWidth={1}
            />
            <text
              x={gx}
              y={height - 4}
              textAnchor={idx === 0 ? 'start' : idx === arr.length - 1 ? 'end' : 'middle'}
              className="ldgr-orb-node-sub"
            >
              {labels[idx]}
            </text>
          </g>
        )
      })}

      {items.map((rw) => {
        const bx = xAt(rw.startMin)
        const bw = Math.max(5, xAt(rw.startMin + rw.durMin) - bx)
        const shortLbl = rw.label.length > 37 ? `${rw.label.slice(0, 36)}...` : rw.label
        return (
          <g
            key={rw.id}
            onMouseEnter={() => onHoverText(rw.detail)}
            style={{ cursor: 'pointer' }}
          >
            {rw.header && (
              <text
                x={6}
                y={rw.y - 4}
                style={{
                  fontSize: 9.5,
                  fontWeight: 600,
                  textTransform: 'uppercase',
                  letterSpacing: '0.05em',
                  fill: 'var(--fg-3)'
                }}
              >
                {rw.header}
              </text>
            )}
            <text
              x={x0 - 8}
              y={rw.y + 11}
              textAnchor="end"
              style={{ fontSize: 10.2, fill: 'var(--fg-2)' }}
            >
              {shortLbl}
            </text>
            <rect
              x={bx}
              y={rw.y}
              width={bw}
              height={14}
              rx={3.5}
              fill={rw.color}
              fillOpacity={rw.isCoord ? 0.36 : 0.86}
            />
          </g>
        )
      })}
    </>
  )
})

function DagTimeline({
  lens,
  hoverIdx,
  onHoverIdx,
  onHoverText
}: {
  lens: TokenLens
  hoverIdx: number | null
  onHoverIdx: (idx: number | null) => void
  onHoverText: (txt: string | null) => void
}) {
  const x0 = 264
  const x1 = 946
  const plotW = x1 - x0

  const rows = useMemo(() => {
    const out: DagRowItem[] = []
    let y = 16
    let prevGroup = ''
    for (const a of DAG_SESSIONS) {
      const grp = a.isCoord ? 'coord' : a.taskId
      let header: string | undefined
      if (grp !== prevGroup) {
        if (prevGroup) y += 12
        header = TASK_HEADERS[grp] ?? grp
        prevGroup = grp
        y += 14
      }
      const valStr = lens === 'total' ? `${fmtTokM(a.tokensM)} tok` : `${a.freshM.toFixed(2)}M fresh tok`
      out.push({
        id: a.id,
        label: `${a.model.replace('Gemini 4 ', 'G4 ').replace(' Astra', '')} · ${a.label}`,
        header,
        startMin: a.startMin,
        durMin: a.durMin,
        color: a.color,
        isCoord: a.isCoord,
        detail: `[${a.model}] ${a.label} · ${valStr} (${a.turns.toLocaleString()} turns, ${(a.durMin / 60).toFixed(1)} h window)`,
        y
      })
      y += 20
    }
    return { items: out, height: y + 24 }
  }, [lens])

  return (
    <div
      className="ldgr-orb-dag-scroll"
      onMouseLeave={() => {
        onHoverText(null)
        onHoverIdx(null)
      }}
    >
      <svg
        className="ldgr-orb-svg"
        viewBox={`0 0 960 ${rows.height}`}
        onMouseMove={(e) => {
          const r = e.currentTarget.getBoundingClientRect()
          const relX = ((e.clientX - r.left) / r.width) * 960
          if (relX >= x0 && relX <= x1) {
            const frac = (relX - x0) / plotW
            onHoverIdx(Math.max(0, Math.min(78, Math.round(frac * 78))))
          }
        }}
      >
        <DagStaticRows items={rows.items} height={rows.height} onHoverText={onHoverText} />

        {hoverIdx !== null && (
          <line
            x1={x0 + (hoverIdx / 78) * plotW}
            y1={8}
            x2={x0 + (hoverIdx / 78) * plotW}
            y2={rows.height - 16}
            stroke="var(--fg-strong)"
            strokeOpacity={0.45}
            strokeDasharray="3 3"
          />
        )}
      </svg>
    </div>
  )
}
