import type { Metadata } from 'next'
import SwimmingSession from './SwimmingSession'
import './swimming.css'

export const metadata: Metadata = {
  title: 'Séance de natation · 29 nov. 2026',
  description: 'Analyse synchronisée Oura Ring 5, suivi 2D/3D sur 43 boucles et comparatif de 11 modèles de pose Hugging Face.',
}

export default function SwimmingPage() {
  return (
    <article className="swimming" lang="fr">
      <header className="swimming-header">
        <a href="/">← share.thomas.md</a>
        <h1>Séance de natation</h1>
        <p>
          43 boucles détectées sur le côté filmé du bassin, synchronisées avec les capteurs Oura Ring 5 et comparées à
          travers 11 modèles de pose et 2 détecteurs Hugging Face.
        </p>
      </header>
      <SwimmingSession />
    </article>
  )
}
