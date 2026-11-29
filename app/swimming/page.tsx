import type { Metadata } from 'next'
import SwimmingSession from './SwimmingSession'
import './swimming.css'

export const metadata: Metadata = {
  title: 'Natation',
  description: 'Lecture synchronisée d’une vidéo de natation, des mesures Oura et des mouvements observés.',
}

export default function SwimmingPage() {
  return (
    <article className="swimming" lang="fr">
      <header className="swimming-header">
        <a href="/">← share.thomas.md</a>
        <h1>Séance de natation</h1>
        <p>Retrouvez les passages filmés et les mesures Oura sur la même chronologie.</p>
      </header>
      <SwimmingSession />
    </article>
  )
}
