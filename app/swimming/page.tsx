import type { Metadata } from 'next'
import SwimmingSession from './SwimmingSession'
import './swimming.css'

export const metadata: Metadata = {
  title: 'LEON · Swimming replay · Nov 29, 2026',
  description:
    'Compare LEON-M, LEON-NPU and physics on one swim. Inspect 3D motion, estimated muscle recruitment and mechanical work across 43 clips.',
}

export default function SwimmingPage() {
  return (
    <article className="swimming not-prose" lang="en">
      <header className="swim-v5-header">
        <a href="/" className="swim-v5-back">← share.thomas.md</a>
        <div className="swim-v5-title-row">
          <h1>LEON · Swimming replay</h1>
          <span className="swim-v5-subtitle">Nov 29, 2026 · 18 m pool · 43 laps (1,548 m) · Oura Ring 5</span>
        </div>
      </header>
      <SwimmingSession />
    </article>
  )
}
