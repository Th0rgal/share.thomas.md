import type { Metadata } from 'next'
import SwimmingSession from './SwimmingSession'
import './swimming.css'

export const metadata: Metadata = {
  title: 'Swimming Session · Nov 29, 2026',
  description:
    '18 m pool session (43 round-trip laps, 1,548 m): 0–5.5 m continuous video + 5.5–18 m Oura Ring 5 heart-rate extension, 3D WebGL2 muscle-fiber & cardiac biomechanics, and sport/gym equivalents.',
}

export default function SwimmingPage() {
  return (
    <article className="swimming not-prose" lang="en">
      <header className="swim-v5-header">
        <a href="/" className="swim-v5-back">← share.thomas.md</a>
        <div className="swim-v5-title-row">
          <h1>Swimming Session</h1>
          <span className="swim-v5-subtitle">Nov 29, 2026 · 18 m pool · 43 laps (1,548 m) · Oura Ring 5</span>
        </div>
      </header>
      <SwimmingSession />
    </article>
  )
}
