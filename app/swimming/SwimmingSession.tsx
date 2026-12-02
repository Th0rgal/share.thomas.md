'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import BenchmarkTable from './BenchmarkTable'
import BodyReplay from './BodyReplay'
import { LoopSplitsChart, Spo2Card, TimelineChart } from './Charts'
import {
  elapsed,
  parseImportedSession,
  type LoopPoseFile,
  type LoopPoseFrame,
  type Sample,
  type SwimmingSessionData,
} from './session'
import { DEFAULT_SWIMMING_SESSION } from './sessionData'

const clockFmt = new Intl.DateTimeFormat('fr-FR', {
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  timeZone: 'Europe/Lisbon',
})

const dateFmt = new Intl.DateTimeFormat('fr-FR', {
  dateStyle: 'long',
  timeZone: 'Europe/Lisbon',
})

export default function SwimmingSession() {
  const [session, setSession] = useState<SwimmingSessionData>(DEFAULT_SWIMMING_SESSION)
  const [activeLoopIdx, setActiveLoopIdx] = useState(0)
  const [cursor, setCursor] = useState(DEFAULT_SWIMMING_SESSION.loops[0]?.start ?? 0)
  const [ouraOffset, setOuraOffset] = useState(0)
  const [videoUrl, setVideoUrl] = useState<string>()
  const [loopClipUrls, setLoopClipUrls] = useState<Record<number, string>>({})
  const [importError, setImportError] = useState('')
  const [loadedVideoLabel, setLoadedVideoLabel] = useState('')
  const poseCacheRef = useRef<Map<number, LoopPoseFrame[]>>(new Map())
  const [loadedPoses, setLoadedPoses] = useState<Record<number, LoopPoseFrame[]>>({})
  const [loadingPoses, setLoadingPoses] = useState(false)

  // Clean up object URLs on unmount
  useEffect(() => {
    return () => {
      if (videoUrl) URL.revokeObjectURL(videoUrl)
    }
  }, [videoUrl])

  useEffect(() => {
    return () => {
      Object.values(loopClipUrls).forEach(u => URL.revokeObjectURL(u))
    }
  }, [loopClipUrls])

  // Keyboard navigation across loops (ArrowLeft / ArrowRight)
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return
      if (e.key === 'ArrowRight') {
        setActiveLoopIdx(i => Math.min(session.loops.length - 1, i + 1))
      } else if (e.key === 'ArrowLeft') {
        setActiveLoopIdx(i => Math.max(0, i - 1))
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [session.loops.length])

  const activeLoop = session.loops[activeLoopIdx] ?? session.loops[0]

  // Lazy-load per-loop full-frame pose+muscle JSON with AbortController, loop-key guard, and idx +- 1 prefetch
  useEffect(() => {
    const base = session.posesBaseUrl
    const lpNum = activeLoop?.loop
    if (!base || !lpNum) return
    if (session.posesByLoop[String(lpNum)]?.length) return
    if (poseCacheRef.current.has(lpNum)) return

    const ctrl = new AbortController()
    setLoadingPoses(true)
    const pad2 = String(lpNum).padStart(2, '0')
    fetch(`${base}/loop_${pad2}.json`, { signal: ctrl.signal })
      .then(r => (r.ok ? (r.json() as Promise<LoopPoseFile>) : Promise.reject(new Error(`HTTP ${r.status}`))))
      .then(data => {
        if (ctrl.signal.aborted || data.loop !== lpNum) return
        poseCacheRef.current.set(lpNum, data.frames)
        setLoadedPoses(prev => ({ ...prev, [lpNum]: data.frames }))
      })
      .catch(() => {})
      .finally(() => {
        if (!ctrl.signal.aborted) setLoadingPoses(false)
      })

    // Prefetch adjacent loops (idx +- 1) quietly in idle time
    const prefetchNeighbors = () => {
      for (const delta of [1, -1]) {
        const nb = session.loops[activeLoopIdx + delta]?.loop
        if (!nb || poseCacheRef.current.has(nb)) continue
        const p2 = String(nb).padStart(2, '0')
        fetch(`${base}/loop_${p2}.json`)
          .then(r => (r.ok ? (r.json() as Promise<LoopPoseFile>) : null))
          .then(d => {
            if (d && d.loop === nb) {
              poseCacheRef.current.set(nb, d.frames)
              setLoadedPoses(prev => (prev[nb] ? prev : { ...prev, [nb]: d.frames }))
            }
          })
          .catch(() => {})
      }
    }
    const win = window as Window & {
      requestIdleCallback?: (cb: () => void) => number
      cancelIdleCallback?: (id: number) => void
    }
    const idleId = win.requestIdleCallback
      ? win.requestIdleCallback(prefetchNeighbors)
      : globalThis.setTimeout(prefetchNeighbors, 250)

    return () => {
      ctrl.abort()
      if (win.cancelIdleCallback) win.cancelIdleCallback(idleId as number)
      else globalThis.clearTimeout(idleId as number)
    }
  }, [activeLoop?.loop, activeLoopIdx, session.loops, session.posesBaseUrl, session.posesByLoop])

  const activeFrames = useMemo(() => {
    const lpNum = activeLoop?.loop ?? 1
    return loadedPoses[lpNum] ?? session.posesByLoop[String(lpNum)] ?? []
  }, [activeLoop?.loop, loadedPoses, session.posesByLoop])
  const activeClipUrl = activeLoop
    ? (loopClipUrls[activeLoop.loop] ?? session.clipUrls?.[String(activeLoop.loop)])
    : undefined

  const handleSelectLoop = useCallback((idx: number) => {
    const clamped = Math.max(0, Math.min(session.loops.length - 1, idx))
    setActiveLoopIdx(clamped)
    if (session.loops[clamped]) {
      setCursor(session.loops[clamped].start)
    }
  }, [session.loops])

  const handleTimelineSeek = useCallback((time: number) => {
    setCursor(time)
    // Jump to nearest loop if user clicks on a chart
    let bestIdx = 0
    let bestDist = Infinity
    session.loops.forEach((lp, idx) => {
      const mid = (lp.start + lp.end) / 2
      const d = Math.abs(mid - time)
      if (d < bestDist) {
        bestDist = d
        bestIdx = idx
      }
    })
    setActiveLoopIdx(bestIdx)
  }, [session.loops])

  const shiftedSeries = useMemo(() => {
    const shift = (arr: Sample[]) =>
      ouraOffset === 0
        ? arr
        : arr
            .map(s => ({ ...s, time: s.time + ouraOffset }))
            .filter(s => s.time >= 0 && s.time <= session.duration)
    return {
      heartRateIbi: shift(session.series.heartRateIbi),
      heartRateEhr: shift(session.series.heartRateEhr),
      oxygen: shift(session.series.oxygen),
      acmIntensity: shift(session.series.acmIntensity),
      met: shift(session.series.met),
      skinTemp: shift(session.series.skinTemp),
    }
  }, [session, ouraOffset])

  const splits = useMemo(
    () => session.loops.map(l => l.splitS).filter((v): v is number => v !== null),
    [session.loops],
  )
  const medianSplit = useMemo(() => {
    if (!splits.length) return null
    const s = [...splits].sort((a, b) => a - b)
    return s[Math.floor(s.length / 2)]
  }, [splits])
  const peakMet = useMemo(
    () => (session.series.met.length ? Math.max(...session.series.met.map(m => m.value)) : null),
    [session.series.met],
  )
  const absClock = useMemo(
    () => new Date(Date.parse(session.videoStart) + Math.min(cursor, session.duration) * 1000),
    [session.videoStart, session.duration, cursor],
  )

  function onVideoFilesSelected(files: FileList | null) {
    if (!files || !files.length) return
    const list = Array.from(files)
    const clipMap: Record<number, string> = {}
    let singleVideo: File | undefined
    for (const f of list) {
      const m = f.name.match(/loop_(\d+)\.(mp4|mov|webm)$/i)
      if (m) {
        clipMap[Number(m[1])] = URL.createObjectURL(f)
      } else if (!singleVideo && /\.(mp4|mov|webm)$/i.test(f.name)) {
        singleVideo = f
      }
    }
    if (Object.keys(clipMap).length > 0) {
      Object.values(loopClipUrls).forEach(u => URL.revokeObjectURL(u))
      setLoopClipUrls(clipMap)
      setLoadedVideoLabel(`${Object.keys(clipMap).length} clips loop_XX.mp4 chargés localement`)
    } else if (singleVideo) {
      if (videoUrl) URL.revokeObjectURL(videoUrl)
      setVideoUrl(URL.createObjectURL(singleVideo))
      setLoadedVideoLabel(`Vidéo locale : ${singleVideo.name}`)
    }
  }

  return (
    <div className="swim-root">
      {/* KPI Hero Strip */}
      <section className="swim-kpi-grid" aria-label="Résumé de la séance">
        <div className="swim-kpi">
          <span>Durée filmée</span>
          <strong>{elapsed(session.duration)}</strong>
          <small>{dateFmt.format(new Date(session.videoStart))}</small>
        </div>
        <div className="swim-kpi">
          <span>Boucles filmées</span>
          <strong>{session.loops.length} passages</strong>
          <small>Split méd. {medianSplit ? `${medianSplit.toFixed(1)} s` : '—'} (32 → 39 → 34 s)</small>
        </div>
        <div className="swim-kpi">
          <span>Fréquence cardiaque</span>
          <strong>{session.postSwimPeakIbiBpm.toFixed(0)} bpm</strong>
          <small>Pic IBI sortie · EHR 0x73 continu</small>
        </div>
        <div className="swim-kpi">
          <span>Effort Oura</span>
          <strong>{peakMet ? `${peakMet.toFixed(1)} MET` : '—'}</strong>
          <small>ACM 0x74 (0,5 Hz) · Eau 31,1 °C</small>
        </div>
        <div className="swim-kpi">
          <span>Oxygénation SpO₂</span>
          <strong>{session.overnightSpo2.mean} %</strong>
          <small>Base nocturne (0 mesure en nage)</small>
        </div>
      </section>

      {/* Main Loop-by-Loop Viewer + Synchronized Oura Graphs */}
      <section className="swim-workspace">
        <div className="swim-left">
          <div className="swim-loop-header">
            <div>
              <h2>Mouvement du corps par boucle</h2>
              <p>
                La caméra filme un seul côté du bassin : chaque boucle couvre l’approche en crawl, le virage au mur, la
                coulée sous-marine et la reprise (~12 s visibles toutes les 32–39 s).
              </p>
            </div>
            <div className="swim-loop-nav">
              <button
                type="button"
                disabled={activeLoopIdx <= 0}
                onClick={() => handleSelectLoop(activeLoopIdx - 1)}
              >
                ← Préc.
              </button>
              <button
                type="button"
                disabled={activeLoopIdx >= session.loops.length - 1}
                onClick={() => handleSelectLoop(activeLoopIdx + 1)}
              >
                Suiv. →
              </button>
            </div>
          </div>

          {/* 43-Loop Pill Strip */}
          <div className="swim-loop-strip" role="listbox" aria-label="Sélectionner une boucle">
            {session.loops.map((lp, idx) => (
              <button
                key={lp.loop}
                type="button"
                role="option"
                aria-selected={idx === activeLoopIdx}
                className={`swim-loop-pill${idx === activeLoopIdx ? ' is-active' : ''}`}
                onClick={() => handleSelectLoop(idx)}
                title={`Boucle ${lp.loop} · ${elapsed(lp.start)} – ${elapsed(lp.end)}${lp.splitS ? ` · ${lp.splitS}s` : ''}`}
              >
                <b>B{lp.loop}</b>
                <span>{lp.splitS ? `${lp.splitS.toFixed(0)}s` : elapsed(lp.start)}</span>
              </button>
            ))}
          </div>

          {activeLoop && (
            <BodyReplay
              loop={activeLoop}
              frames={activeFrames}
              loadingPoses={loadingPoses && !activeFrames.length}
              poolCrop={session.poolCrop}
              videoUrl={videoUrl}
              loopClipUrl={activeClipUrl}
              onTimeSync={setCursor}
            />
          )}

          {/* Local Video & Custom JSON Controls (fallback) */}
          <details className="swim-local-box">
            <summary>
              Option de secours : importer une vidéo locale ou un autre JSON{loadedVideoLabel ? ` · ${loadedVideoLabel}` : ''}
            </summary>
            <div className="swim-local-grid">
              <label>
                Vidéo complète (.mp4) ou extraits <code>loop_01.mp4…loop_43.mp4</code>
                <input
                  type="file"
                  accept="video/*,.mp4,.mov"
                  multiple
                  onChange={e => onVideoFilesSelected(e.target.files)}
                />
              </label>
              <label>
                Importer une autre séance (.json)
                <input
                  type="file"
                  accept=".json,application/json"
                  onChange={async e => {
                    const f = e.target.files?.[0]
                    if (!f) return
                    try {
                      const parsed = parseImportedSession(JSON.parse(await f.text()), session)
                      setSession(parsed)
                      setActiveLoopIdx(0)
                      setOuraOffset(0)
                      setImportError('')
                    } catch (err) {
                      setImportError(err instanceof Error ? err.message : 'Fichier JSON invalide.')
                    }
                  }}
                />
              </label>
              <label>
                Correction horloge Oura (secondes)
                <input
                  type="number"
                  step="0.5"
                  min="-600"
                  max="600"
                  value={ouraOffset}
                  onChange={e => setOuraOffset(Number(e.target.value) || 0)}
                />
              </label>
            </div>
            {importError && <p role="alert" className="swim-alert">{importError}</p>}
          </details>
        </div>

        {/* Right Column: Synchronized Oura & Pacing Graphs */}
        <div className="swim-right">
          <div className="swim-measures-head">
            <h2>Évolution Oura Ring 5 & allure</h2>
            <time dateTime={absClock.toISOString()}>
              {clockFmt.format(absClock)} WET · t = {elapsed(cursor)}
            </time>
          </div>

          <TimelineChart
            title="Fréquence cardiaque (EHR 0x73 + IBI optique 0x80)"
            subtitle="Piste spectrale d’exercice (12 s, hors harmonique de cadence ~68 spm) + points IBI validés q=1 en rouge."
            unit="bpm"
            samples={shiftedSeries.heartRateEhr}
            secondarySamples={shiftedSeries.heartRateIbi}
            secondaryLabel="● IBI validé (0x80)"
            duration={session.duration}
            cursor={cursor}
            activeLoop={activeLoop}
            onSeek={handleTimelineSeek}
            maxGap={45}
            color="#e11d48"
            yBounds={[55, 180]}
          />

          <TimelineChart
            title="Intensité de mouvement (Oura ACM 0x74 · 0,5 Hz)"
            subtitle="794 mesures d’accéléromètre poignet/doigt sur les 26 min de nage."
            unit="u.a."
            samples={shiftedSeries.acmIntensity}
            duration={session.duration}
            cursor={cursor}
            activeLoop={activeLoop}
            onSeek={handleTimelineSeek}
            maxGap={25}
            color="#087e83"
          />

          <LoopSplitsChart
            loops={session.loops}
            activeLoopIndex={activeLoopIdx}
            onSelectLoop={handleSelectLoop}
          />

          <TimelineChart
            title="Dépense métabolique (MET · Oura 0x50)"
            subtitle="Montée progressive de 2,1 à 9,9 MET sur la seconde moitié de séance."
            unit="MET"
            samples={shiftedSeries.met}
            duration={session.duration}
            cursor={cursor}
            activeLoop={activeLoop}
            onSeek={handleTimelineSeek}
            maxGap={120}
            color="#7c3aed"
            yBounds={[1, 11]}
          />

          <TimelineChart
            title="Température cutanée (Oura 0x46)"
            subtitle="Verrouillage thermique autour de 31,1 °C dans l’eau du bassin."
            unit="°C"
            samples={shiftedSeries.skinTemp}
            duration={session.duration}
            cursor={cursor}
            activeLoop={activeLoop}
            onSeek={handleTimelineSeek}
            maxGap={120}
            color="#0284c7"
            yBounds={[29, 32.5]}
          />

          <Spo2Card samples={shiftedSeries.oxygen} baseline={session.overnightSpo2} />
        </div>
      </section>

      {/* V2 Rigid Musculoskeletal & Bi-TCN Quorum Summary */}
      {session.biomechanics && (
        <section className="swim-bio-summary" aria-label="Pipeline biomécanique V2 et validation A/B">
          <div className="swim-section-head">
            <h2>Pipeline biomécanique V2 (squelette rigide 3D + muscles + Bi-TCN)</h2>
            <p>{session.biomechanics.pipelineLabel}</p>
          </div>
          <div className="swim-bench-cards">
            <article className="swim-card">
              <h3>Suivi temporel sans piscine</h3>
              <ul>
                <li><b>{session.biomechanics.framesAnalyzed}</b> images suivies (100 % des 43 clips à 15 fps, rendu 60 fps) · <b>{session.biomechanics.absentTrimmedFrames}</b> images vides écartées en sortie de cadre</li>
                <li>Sauts brutaux (&gt;12 % largeur) : <b>{session.biomechanics.bigJumpsCount}</b> (vs 189 en V1 à 3 Hz)</li>
                <li>Erreur maximale de longueur osseuse 3D : <b>{session.biomechanics.maxBoneLengthErrMm.toFixed(2)} mm</b> (invariance anatomique exacte sur les 43 boucles)</li>
              </ul>
            </article>
            <article className="swim-card">
              <h3>Fine-tuning temporel Bi-TCN (A/B strict)</h3>
              <ul>
                <li>Split strict par boucles : <b>{session.biomechanics.bitcnAb.split}</b> (fenêtre 25 images = 1,67 s)</li>
                <li>Récupération d’occlusions masquées : <b>−{session.biomechanics.bitcnAb.maskedMaeReductionPct} %</b> d’erreur · Réduction du jerk p95 : <b>−{session.biomechanics.bitcnAb.jerkReductionPct} %</b></li>
                <li>Préservation de l’amplitude poignet : <b>{session.biomechanics.bitcnAb.wristAmplitudeRatio.toFixed(2)}×</b> · Statut : <b>{session.biomechanics.bitcnAb.adopted ? 'Retenu en production' : 'Rejeté par garde-fou'}</b></li>
              </ul>
            </article>
            <article className="swim-card">
              <h3>Recoupement énergétique hydro ↔ Oura Ring 5</h3>
              <ul>
                <li>Puissance mécanique articulaire moyenne : <b>{session.biomechanics.meanJointPowerW} W</b></li>
                <li>Métabolique estimé (η = 0,21 + basal) : <b>{session.biomechanics.estGrossMetabolicW} W</b> vs Oura MET : <b>{session.biomechanics.ouraImpliedMetabolicW} W</b></li>
                <li>Revue architecture (fable · astra · carbon) : {session.biomechanics.quorumNotes}</li>
              </ul>
            </article>
          </div>
        </section>
      )}

      {/* Hugging Face Multi-Model Benchmark Comparison */}
      <BenchmarkTable
        gpuName={session.benchmarks.gpuName}
        framesEvaluated={session.benchmarks.framesEvaluated}
        loopsCovered={session.benchmarks.loopsCovered}
        weightEquivalenceNote={session.benchmarks.weightEquivalenceNote}
        poseModels={session.benchmarks.poseModels}
        detectors={session.benchmarks.detectors}
        sam2={session.benchmarks.sam2}
      />
    </div>
  )
}
