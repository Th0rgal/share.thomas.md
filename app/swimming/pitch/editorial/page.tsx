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
      <p>All three films use the same swim. The close-up illustrates estimated fiber recruitment in my left calf. The final figures compare estimated mean biceps activation across 43 clips.</p>
      <a href="/swimming/pitch">Original film and method</a>
    </article>
  )
}
