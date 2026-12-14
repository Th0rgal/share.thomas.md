import type { Metadata } from 'next'
import '../../swimming.css'
import './lab.css'
import Lab from './Lab'

export const metadata: Metadata = {
  title: 'LEON · 18 m motion lab',
  description: 'Compare stroke timing, inspect arm motion and edit a swimming replay in 3D.',
}
export default function Compare() {
  return <article className="swimming lab not-prose">
    <nav><a href="/swimming/18m">← 18 m study</a><a href="/swimming?model=v521">Full NPU replay ↗</a></nav>
    <h1>Stroke comparison</h1>
    <Lab />
  </article>
}
