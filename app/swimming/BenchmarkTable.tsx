'use client'

import { useMemo, useState } from 'react'
import type { BenchmarkModelRow, DetectorBenchmarkRow, Sam2BenchmarkSummary } from './session'

type SortKey = 'detRate' | 'underwaterDetRate' | 'coveragePct' | 'medianMs'

export default function BenchmarkTable({
  gpuName,
  framesEvaluated,
  poseModels,
  detectors,
  sam2,
}: {
  gpuName: string
  framesEvaluated: number
  poseModels: BenchmarkModelRow[]
  detectors: DetectorBenchmarkRow[]
  sam2: Sam2BenchmarkSummary | null
}) {
  const [sortBy, setSortBy] = useState<SortKey>('coveragePct')
  const [sortAsc, setSortAsc] = useState(false)

  const sorted = useMemo(() => {
    const copy = [...poseModels]
    copy.sort((a, b) => {
      const av = a[sortBy] ?? (sortAsc ? Infinity : -Infinity)
      const bv = b[sortBy] ?? (sortAsc ? Infinity : -Infinity)
      return sortAsc ? av - bv : bv - av
    })
    return copy
  }, [poseModels, sortBy, sortAsc])

  function toggleSort(key: SortKey) {
    if (sortBy === key) setSortAsc(v => !v)
    else {
      setSortBy(key)
      setSortAsc(key === 'medianMs')
    }
  }

  const isGpu = !/cpu/i.test(gpuName)

  return (
    <section className="swim-bench" aria-label="Comparatif des modèles Hugging Face">
      <div className="swim-section-head">
        <h2>Comparatif des modèles IA (Hugging Face · {gpuName})</h2>
        <p>
          Évaluation sur les mêmes boîtes nageur extraites de la séance ({framesEvaluated} images couvrant approche crawl,
          virage culbute, coulée sous-marine et reprise). Inférence chronométrée hors décodage vidéo.
        </p>
      </div>

      <div className="swim-table-wrap">
        <table className="swim-table">
          <thead>
            <tr>
              <th>Modèle (Hugging Face)</th>
              <th>Famille</th>
              <th>
                <button type="button" onClick={() => toggleSort('detRate')}>
                  Détection {sortBy === 'detRate' ? (sortAsc ? '↑' : '↓') : ''}
                </button>
              </th>
              <th>
                <button type="button" onClick={() => toggleSort('underwaterDetRate')}>
                  Sous l’eau {sortBy === 'underwaterDetRate' ? (sortAsc ? '↑' : '↓') : ''}
                </button>
              </th>
              <th>
                <button type="button" onClick={() => toggleSort('coveragePct')}>
                  Articulations {sortBy === 'coveragePct' ? (sortAsc ? '↑' : '↓') : ''}
                </button>
              </th>
              <th>
                <button type="button" onClick={() => toggleSort('medianMs')}>
                  {isGpu ? 'Latence GPU' : 'Latence CPU'} {sortBy === 'medianMs' ? (sortAsc ? '↑' : '↓') : ''}
                </button>
              </th>
              <th>{isGpu ? 'VRAM / Stabilité' : 'Runtime / Stabilité'}</th>
              <th>Observations</th>
            </tr>
          </thead>
          <tbody>
            {sorted.map(row => (
              <tr key={row.id} className={row.id === 'vitpose_l_swimxyz' ? 'is-winner' : undefined}>
                <td>
                  <strong>{row.name}</strong>
                  <div className="swim-repo-link">
                    {row.hfRepo.includes('/') ? (
                      <a href={`https://huggingface.co/${row.hfRepo}`} target="_blank" rel="noreferrer">{row.hfRepo}</a>
                    ) : (
                      <span>{row.hfRepo}</span>
                    )}
                  </div>
                </td>
                <td><span className="swim-cat-tag">{row.category}</span></td>
                <td className="swim-num">{row.detRate !== null ? `${Math.round(row.detRate * 100)} %` : '—'}</td>
                <td className="swim-num">
                  {row.underwaterDetRate !== null ? `${Math.round(row.underwaterDetRate * 100)} %` : '—'}
                </td>
                <td className="swim-num">
                  {row.avgPts !== null ? `${row.avgPts.toFixed(1)}/${row.expectedJoints}` : '—'}
                  {row.coveragePct !== null && <small> ({row.coveragePct} %)</small>}
                </td>
                <td className="swim-num">
                  {row.medianMs !== null ? `${row.medianMs.toFixed(1)} ms` : '—'}
                  {row.cpuMs ? <small> · CPU {Math.round(row.cpuMs)} ms</small> : null}
                </td>
                <td className="swim-num">
                  {row.peakVramMb ? `${Math.round(row.peakVramMb)} Mo` : row.runtime}
                  {row.boneCv !== null && <small> · CV {row.boneCv.toFixed(2)}</small>}
                </td>
                <td className="swim-notes">{row.notes}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <div className="swim-bench-cards">
        <article className="swim-card">
          <h3>Détection du nageur & filtrage couloir</h3>
          <p>
            La caméra filme deux couloirs adjacents ; un détecteur générique seul déclenche sur le nageur de la ligne
            voisine (« Pista Rápida ») et rate la coulée sous-marine profonde.
          </p>
          <ul>
            {detectors.map(d => (
              <li key={d.name}>
                <strong>{d.name}</strong> ({d.hfRepo}) : rappel global{' '}
                <b>{d.recall !== null ? `${Math.round(d.recall * 100)} %` : '—'}</b>, sous l’eau{' '}
                <b>{d.underwaterRecall !== null ? `${Math.round(d.underwaterRecall * 100)} %` : '—'}</b>,{' '}
                {d.medianMs !== null ? `${d.medianMs.toFixed(1)} ms/img` : '—'}. {d.notes}
              </li>
            ))}
          </ul>
        </article>

        {sam2 && (
          <article className="swim-card">
            <h3>Suivi par masque (SAM 2.1)</h3>
            <p>
              <a href={`https://huggingface.co/${sam2.hfRepo}`} target="_blank" rel="noreferrer">{sam2.hfRepo}</a>{' '}
              segmente la silhouette complète à travers les éclaboussures et la réfraction.
            </p>
            <ul>
              <li>IoU moyen : <b>{sam2.meanIou !== null ? sam2.meanIou.toFixed(3) : '—'}</b> (sous l’eau :{' '}
                <b>{sam2.underwaterMeanIou !== null ? sam2.underwaterMeanIou.toFixed(3) : '—'}</b>)</li>
              <li>{isGpu ? 'Latence GPU' : 'Latence CPU'} : <b>{sam2.medianMs !== null ? `${sam2.medianMs.toFixed(1)} ms/img` : '—'}</b>{sam2.peakVramMb ? <> · VRAM : <b>{Math.round(sam2.peakVramMb)} Mo</b></> : null}</li>
              <li>{sam2.notes}</li>
            </ul>
          </article>
        )}

        <article className="swim-card is-accent">
          <h3>Pipeline retenu pour les 43 boucles</h3>
          <p>
            <strong>Masque géométrique couloir proche + détection peau/maillot → <code>willalexm/vitpose-l-swimxyz</code> (2D) → <code>lifter-swimxyz-realistic</code> (3D)</strong>.
          </p>
          <p>
            Les modèles COCO généralistes décrochent sous l’eau ou projettent des membres fantômes dans les gerbes
            d’écume. Le fine-tuning multi-vues SwimXYZ conserve les 17 articulations en crawl comme en coulée
            sous-marine tout en permettant le relèvement 3D en mètres.
          </p>
        </article>
      </div>
    </section>
  )
}
