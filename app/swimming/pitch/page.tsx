import type { Metadata } from 'next'
import '../swimming.css'

const title = 'LEON-M · I debugged my stroke'
const description = 'Fourteen seconds from pool footage to a 3D replay and an estimate of left and right muscle activity.'
const poster = '/swimming/pitch/poster.jpg'

export const metadata: Metadata = {
  title,
  description,
  alternates: { canonical: '/swimming/pitch' },
  openGraph: {
    title, description, type: 'video.other', url: '/swimming/pitch',
    images: [{ url: poster, width: 1080, height: 1080, alt: 'Anatomical overlay on a freestyle swimmer' }],
    videos: [{ url: '/swimming/pitch/leon-m.mp4', type: 'video/mp4', width: 1080, height: 1080 }],
  },
  twitter: { card: 'summary_large_image', title, description, images: [poster] },
}

export default function Pitch() {
  return (
    <article className="swimming swim-report not-prose">
      <a href="/swimming">← Full swim</a>
      <h1>I debugged my stroke.</h1>
      <video
        aria-label="LEON-M launch film, 14 seconds, silent"
        aria-describedby="film-description"
        poster={poster}
        controls playsInline muted preload="none"
        style={{ width: '100%', maxWidth: '70vh', aspectRatio: '1', display: 'block', borderRadius: 12 }}
      >
        <source src="/swimming/pitch/leon-m.mp4" type="video/mp4" />
        <source src="/swimming/pitch/leon-m.webm" type="video/webm" />
      </video>
      <nav className="swim-study" aria-label="Film and replay">
        <a href="/swimming/pitch/leon-m.mp4" download>Download MP4</a>
        <a href="/swimming?model=v520">Explore LEON-M</a>
        <a href="/swimming/18m/compare">Compare 18 m strokes</a>
      </nav>
      <p id="film-description">An anatomical overlay tracks my freestyle stroke. The view switches
        to a LEON-M replay, then an illustration of three triceps fiber types. Across the 43 clips,
        the model estimates average biceps activation of 19.0% on the left and 23.5% on the right.</p>
      <p>I used hand-placed tracking points for the opening overlay. The estimates come from
        the original 47.3M-parameter model’s replay. Fiber recruitment is illustrative.
        The <a href="/swimming/18m">18 m study</a> explains how the pool length affects the reconstruction.</p>
    </article>
  )
}
