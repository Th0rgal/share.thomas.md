import type { Metadata } from 'next'
import SwimmingSession from './SwimmingSession'
import './swimming.css'

export const metadata: Metadata = {
  title: 'Séance de natation · 29 nov. 2026',
  description: 'Analyse synchronisée Oura Ring 5, suivi 2D/3D sur 43 boucles et comparatif GPU sur 60 images de 13 modèles de pose (dont Sapiens-Pose) + SAM 2.1.',
}

export default function SwimmingPage() {
  return (
    <article className="swimming" lang="fr">
      <header className="swimming-header">
        <a href="/">← share.thomas.md</a>
        <h1>Séance de natation</h1>
        <p>
          43 boucles détectées sur le côté filmé du bassin, synchronisées avec les capteurs Oura Ring 5 et comparées sur
          GPU à travers 13 modèles de pose (dont Sapiens-Pose), 2 détecteurs et SAM 2.1 sur 60 images.
        </p>
      </header>
      <SwimmingSession />
    </article>
  )
}
