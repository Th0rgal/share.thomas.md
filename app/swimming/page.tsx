import type { Metadata } from 'next'
import SwimmingSession from './SwimmingSession'
import './swimming.css'

export const metadata: Metadata = {
  title: 'Swimming Session · Nov 29, 2026',
  description:
    'Continuous 43-lap pool footage, interactive 3D WebGL2 muscle-fiber biomechanics, gym-exercise equivalents, and Oura Ring 5 heart-rate telemetry.',
}

export default function SwimmingPage() {
  return (
    <article className="swimming not-prose" lang="en">
      <header className="swim-v5-header">
        <a href="/" className="swim-v5-back">← share.thomas.md</a>
        <div className="swim-v5-title-row">
          <h1>Swimming Session</h1>
          <span className="swim-v5-subtitle">Nov 29, 2026 · 43 laps · Oura Ring 5</span>
        </div>
      </header>
      <SwimmingSession />
    </article>
  )
}
