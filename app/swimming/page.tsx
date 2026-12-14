import type { Metadata } from 'next'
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
        <a href="/" className="swim-v5-back">← share.thomas.md</a>
        <div className="swim-v5-title-row">
          <h1>LEON · Swimming replay</h1>
          <span className="swim-v5-subtitle">Nov 29, 2026 · ~18 m pool · 43 laps (~1,548 m) · Oura Ring 5</span>
        </div>
        <nav className="swim-study" aria-label="Pool distance study">
          <a href="/swimming/18m/compare">Featured 18 m replay →</a>
          <a href="/swimming/pitch">Watch the 14 s film</a>
          <a href="/swimming/18m">18 m report</a>
          <span>Full session below uses the original 25 m pace assumption.</span>
        </nav>
      </header>
      <SwimmingSession />
    </article>
  )
}
