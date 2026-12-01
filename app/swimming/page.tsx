import type { Metadata } from 'next'
import SwimmingSession from './SwimmingSession'
import './swimming.css'

export const metadata: Metadata = {
  title: 'Séance de natation · 29 nov. 2026',
  description: 'Analyse synchronisée Oura Ring 5, suivi temporel 60 fps, squelette rigide 3D, estimation d’activation musculaire hydrodynamique et comparatif GPU sur 60 images.',
}

export default function SwimmingPage() {
  return (
    <article className="swimming" lang="fr">
      <header className="swimming-header">
        <a href="/">← share.thomas.md</a>
        <h1>Séance de natation</h1>
        <p>
          43 boucles suivies image par image (squelette rigide 3D invariant, dynamique inverse hydrodynamique et
          estimation d’activation de 10 groupes musculaires à 60 fps), synchronisées avec Oura Ring 5 et comparées sur
          GPU à travers 13 modèles de pose, 2 détecteurs et SAM 2.1.
        </p>
      </header>
      <SwimmingSession />
    </article>
  )
}
