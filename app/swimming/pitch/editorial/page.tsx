import { Cuts } from './Cuts'
import styles from './review.module.css'

export const metadata = {
  title: 'LEON — Editorial Cut',
  robots: { index: false },
}

export default function Editorial() {
  return (
    <article className={styles.review}>
      <h1>LEON <em>— Editorial Cut</em></h1>
      <Cuts />
      <p>The blue sections mark the 43 filmed passages. In gray, Hybrid estimates effort outside the camera’s view using my smart ring and the filmed strokes. The heart-rate line connects 133 ring readings across the whole session.</p>
      <p>The calf illustration and left–right biceps comparison show estimated activation. The biceps figures are averages across all 43 clips.</p>
      <a href="/swimming/pitch">Original film and method</a>
    </article>
  )
}
