import type { Metadata } from 'next'
import '../swimming.css'

const title = 'LEON Hybrid · Swimming in motion'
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
    <article className="swimming swim-report swim-film not-prose" aria-label="LEON Hybrid">
      <video
        aria-label="LEON Hybrid launch film, 14 seconds, silent with subtitles"
        aria-describedby="film-description"
        poster={poster}
        controls playsInline muted preload="none"
      >
        <source src="/swimming/pitch/leon-m.mp4" type="video/mp4" />
        <source src="/swimming/pitch/leon-m.webm" type="video/webm" />
      </video>
      <nav className="swim-study" aria-label="Film and replay">
        <a href="/swimming/pitch/leon-m.mp4" download>MP4 with subtitles</a>
        <a href="/swimming/pitch/leon-m-clean.mp4" download>MP4 without text</a>
        <a href="/swimming?model=hybrid">Explore Hybrid</a>
        <a href="/swimming/18m/compare">Compare 18 m strokes</a>
      </nav>
      <p id="film-description">I used hand-placed tracking points for the opening overlay.
        Physics drives the slow-motion turn in a modeled 18 m pool. Hybrid blends LEON-M and Physics
        to color the muscles. Across 43 clips, mean estimated biceps activation was 20.8% on
        the left and 23.6% on the right.</p>
      <details>
        <summary>Subtitles</summary>
        <p>I trained a 47M-parameter model on my swim data.
          It uses my ring and camera data to replay my stroke in 3D.
          It predicts activation by muscle group and fiber type.
          And spots asymmetries in my stroke.</p>
      </details>
      <p>The animation uses estimated calf activation during the push-off to illustrate recruitment of Type I, IIa and IIx fibers.
        The model assumes a typical fiber mix. I did not measure my fiber composition or muscle activity directly.
        The <a href="/swimming/18m">18 m study</a> explains how pool length affects the reconstruction.</p>
    </article>
  )
}
