import type { Metadata } from 'next'
import { POOL_LENGTH_M, TOTAL_SWIM_DISTANCE_M, TOTAL_LAPS_COUNT } from './sessionV5'
import SwimmingSession from './SwimmingSession'
import './swimming.css'

export const metadata: Metadata = {
  title: 'LEON · Swimming replay · Nov 29, 2026',
  description:
    'Compare Hybrid, LEON-M, LEON-NPU and Physics on one swim. Inspect 3D motion, estimated muscle recruitment and mechanical work across 43 clips.',
}

export default function SwimmingPage() {
  return (
    <article className="swimming not-prose" lang="en">
      <header className="swim-v5-header">
        <a href="https://thomas.md/posts" className="swim-v5-back">
          <span className="swim-v5-back-arrow" aria-hidden="true">←</span>
          <span>Back to other cool things</span>
        </a>
        <div className="swim-v5-title-row">
          <h1>LEON · Swimming replay</h1>
          <span className="swim-v5-subtitle"><span className="swim-session-date">29 Nov 2026 · </span>{POOL_LENGTH_M} m pool · {TOTAL_LAPS_COUNT} laps · ≈{TOTAL_SWIM_DISTANCE_M.toLocaleString('en-US')} m</span>
        </div>
      </header>
      <SwimmingSession />
    </article>
  )
}
