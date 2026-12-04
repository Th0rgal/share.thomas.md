import type { Metadata } from 'next'
import SwimmingSession from './SwimmingSession'
import './swimming.css'

export const metadata: Metadata = {
  title: 'Séance de natation · 29 nov. 2026',
  description: 'Vidéo continue des 43 longueurs, modélisation anatomique 3D WebGL2 et suivi cardiaque Oura Ring 5.',
}

export default function SwimmingPage() {
  return (
    <article className="swimming not-prose" lang="fr">
      <header className="swim-v5-header">
        <a href="/" className="swim-v5-back">← share.thomas.md</a>
        <div className="swim-v5-title-row">
          <h1>Séance de natation</h1>
          <span className="swim-v5-subtitle">29 nov. 2026 · 43 longueurs · Oura Ring 5</span>
        </div>
      </header>
      <SwimmingSession />
    </article>
  )
}
