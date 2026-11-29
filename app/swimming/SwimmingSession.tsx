'use client'

import { useEffect, useMemo, useRef, useState } from 'react'
import { elapsed, metrics, nearest, parseSession, type Sample, type Session } from './session'

const bones = [[5, 6], [5, 7], [7, 9], [6, 8], [8, 10], [5, 11], [6, 12], [11, 12], [11, 13], [13, 15], [12, 14], [14, 16]]
const localClock = new Intl.DateTimeFormat('fr-FR', { hour: '2-digit', minute: '2-digit', second: '2-digit', timeZone: 'Europe/Berlin' })
const localDate = new Intl.DateTimeFormat('fr-FR', { dateStyle: 'long', timeZone: 'Europe/Berlin' })

function Chart({ samples, label, unit, duration, cursor, seek, maxGap }: {
  samples: Sample[]
  label: string
  unit: string
  duration: number
  cursor: number
  seek: (time: number) => void
  maxGap: number
}) {
  const x = (time: number) => 42 + 558 * time / duration
  const range = samples.reduce(([min, max], sample) => [Math.min(min, sample.value), Math.max(max, sample.value)], [Infinity, -Infinity])
  const min = Math.floor(range[0] - 1)
  const max = Math.ceil(range[1] + 1)
  const y = (value: number) => 124 - 105 * (value - min) / (max - min)
  const path = samples.map(({ time, value }, i) => {
    const previous = samples[i - 1]
    return `${previous && time - previous.time <= maxGap ? 'L' : 'M'}${x(time)},${y(value)}`
  }).join(' ')
  const closest = nearest(samples, cursor)
  const current = closest && Math.abs(closest.time - cursor) <= maxGap / 2 ? closest : undefined

  return (
    <section className="swimming-chart">
      <div className="swimming-chart-title">
        <h3>{label}</h3>
        {current && <span>{current.value.toLocaleString('fr-FR')} {unit}</span>}
      </div>
      {samples.length ? (
        <svg viewBox="0 0 620 156" role="img" aria-label={`${label} en ${unit}, de ${min} à ${max}`}
          onPointerDown={event => {
            const svg = event.currentTarget
            const matrix = svg.getScreenCTM()
            if (!matrix) return
            const point = new DOMPoint(event.clientX, event.clientY).matrixTransform(matrix.inverse())
            seek(Math.max(0, Math.min(duration, (point.x - 42) / 558 * duration)))
          }}>
          {[min, (min + max) / 2, max].map(value => (
            <g key={value}>
              <line x1="42" x2="600" y1={y(value)} y2={y(value)} className="swimming-grid" />
              <text x="34" y={y(value) + 4} textAnchor="end">{value}</text>
            </g>
          ))}
          <path d={path} fill="none" className="swimming-series" />
          {samples.filter(({ time }, i) => (
            (i === 0 || time - samples[i - 1].time > maxGap) && (i === samples.length - 1 || samples[i + 1].time - time > maxGap)
          )).map(({ time, value }, i) => <circle key={i} cx={x(time)} cy={y(value)} r="3" className="swimming-dot" />)}
          <line x1={x(cursor)} x2={x(cursor)} y1="14" y2="129" className="swimming-cursor" />
          <text x="42" y="148">0:00</text>
          <text x="600" y="148" textAnchor="end">{elapsed(duration)}</text>
        </svg>
      ) : <p>Aucune mesure horodatée pendant la vidéo.</p>}
    </section>
  )
}

export default function SwimmingSession() {
  const video = useRef<HTMLVideoElement>(null)
  const [file, setFile] = useState<File>()
  const [videoUrl, setVideoUrl] = useState<string>()
  const [videoSize, setVideoSize] = useState({ width: 0, height: 0, duration: 0 })
  const [session, setSession] = useState<Session>()
  const [importError, setImportError] = useState('')
  const [videoError, setVideoError] = useState('')
  const [cursor, setCursor] = useState(0)
  const [frameTime, setFrameTime] = useState(0)
  const [loop, setLoop] = useState<number>()
  const [offset, setOffset] = useState(0)

  useEffect(() => {
    if (!file) return
    const url = URL.createObjectURL(file)
    setVideoUrl(url)
    return () => URL.revokeObjectURL(url)
  }, [file])

  useEffect(() => {
    const media = video.current
    if (!media || typeof media.requestVideoFrameCallback !== 'function') return
    const passage = loop === undefined ? undefined : session?.passages[loop]
    let callbackId = 0
    function onFrame(_: number, frame: VideoFrameCallbackMetadata) {
      if (!media) return
      if (passage && frame.mediaTime >= passage.end && !media.seeking) {
        media.currentTime = passage.start
      } else {
        setFrameTime(frame.mediaTime)
      }
      callbackId = media.requestVideoFrameCallback(onFrame)
    }
    callbackId = media.requestVideoFrameCallback(onFrame)
    return () => media.cancelVideoFrameCallback(callbackId)
  }, [videoUrl, loop, session])

  function seek(time: number) {
    setLoop(undefined)
    const media = video.current
    const target = media && Number.isFinite(media.duration) ? Math.min(time, media.duration) : time
    if (media && Number.isFinite(media.duration)) media.currentTime = target
    setCursor(target)
    setFrameTime(target)
  }

  function syncVideo() {
    const media = video.current
    if (!media) return
    const passage = loop === undefined ? undefined : session?.passages[loop]
    if (passage && (media.currentTime >= passage.end || media.currentTime < passage.start)) {
      media.currentTime = passage.start
    }
    setCursor(media.currentTime)
    if (typeof media.requestVideoFrameCallback !== 'function') setFrameTime(media.currentTime)
  }

  const duration = session?.duration ?? videoSize.duration
  const pose = session && nearest(session.poses, frameTime)
  const points = pose && Math.abs(pose.time - frameTime) <= .15 ? pose.points : undefined
  const absoluteTime = session && new Date(Date.parse(session.videoStart) + Math.min(cursor, duration) * 1000)
  const adjustedSeries = useMemo(() => {
    if (!session) return
    const shift = (samples: Sample[]) => samples
      .map(sample => ({ ...sample, time: sample.time + offset }))
      .filter(sample => sample.time >= 0 && sample.time <= session.duration)
    return {
      heartRate: shift(session.series.heartRate),
      oxygen: shift(session.series.oxygen),
      position: session.series.position,
    }
  }, [session, offset])

  return (
    <>
      <div className="swimming-inputs">
        <label>Vidéo de la séance<input type="file" accept="video/*,.mp4,.mov" onChange={event => {
          const selected = event.target.files?.[0]
          if (!selected) return
          setFile(selected)
          setCursor(0)
          setFrameTime(0)
          setLoop(undefined)
          setVideoSize({ width: 0, height: 0, duration: 0 })
          setVideoError('')
        }} /></label>
        <label>Données de séance (.json)<input type="file" accept=".json,application/json" onChange={async event => {
          const selected = event.target.files?.[0]
          if (!selected) return
          try {
            setSession(parseSession(JSON.parse(await selected.text())))
            setLoop(undefined)
            setOffset(0)
            setImportError('')
          } catch (error) {
            setImportError(error instanceof Error ? error.message : 'Impossible de lire le fichier.')
          }
        }} /></label>
      </div>
      <p className="swimming-note">Les fichiers sont ouverts sur cet appareil et restent dans le navigateur.</p>
      {importError && <p role="alert">{importError}</p>}
      {videoError && <p role="alert">{videoError}</p>}
      {session && videoSize.duration > 0 && Math.abs(session.duration - videoSize.duration) > 1 &&
        <p role="alert">La durée de la vidéo diffère de celle du fichier de données. Vérifiez que les deux fichiers correspondent.</p>}
      <div className="swimming-layout">
        <section className="swimming-playback" aria-label="Vidéo et passages">
          {videoUrl ? (
            <div className="swimming-video">
              <video ref={video} src={videoUrl} controls playsInline aria-label="Vidéo de la séance"
                onLoadedMetadata={event => {
                  const media = event.currentTarget
                  setVideoSize({ width: media.videoWidth, height: media.videoHeight, duration: media.duration })
                  if (cursor > 0) seek(cursor)
                }}
                onTimeUpdate={syncVideo}
                onEnded={() => {
                  if (loop === undefined || !session || !video.current) return
                  video.current.currentTime = session.passages[loop].start
                  void video.current.play().catch(() => {})
                }}
                onError={() => setVideoError('Cette vidéo ne peut pas être lue. Essayez un MP4 H.264.')}
              />
              {points && videoSize.width > 0 && (
                <svg viewBox={`0 0 ${videoSize.width} ${videoSize.height}`} aria-hidden="true">
                  {bones.map(([a, b]) => {
                    const from = points[a]
                    const to = points[b]
                    return from && to && <line key={`${a}-${b}`}
                      x1={from[0] * videoSize.width} y1={from[1] * videoSize.height}
                      x2={to[0] * videoSize.width} y2={to[1] * videoSize.height} />
                  })}
                  {points.map((point, index) => point && <circle key={index} cx={point[0] * videoSize.width} cy={point[1] * videoSize.height} r={videoSize.width / 300} />)}
                </svg>
              )}
            </div>
          ) : <div className="swimming-placeholder">Ouvrez la vidéo pour lire la séance.</div>}
          {duration > 0 && (
            <label className="swimming-seek">
              <span>Chronologie <b>{elapsed(cursor)} / {elapsed(duration)}</b></span>
              <input type="range" min="0" max={duration} step="0.05" value={Math.min(cursor, duration)} onChange={event => seek(Number(event.target.value))} />
            </label>
          )}
          <div className="swimming-passages">
            <h2>Passages filmés</h2>
            <p>La caméra montre un seul côté du bassin. Chaque extrait couvre la portion visible du passage.</p>
            {session?.passages.length ? (
              <ol>
                {session.passages.map((passage, index) => (
                  <li key={index}>
                    <button type="button" aria-pressed={loop === index}
                      disabled={videoSize.duration > 0 && passage.end > videoSize.duration}
                      onClick={() => {
                        if (loop === index) {
                          setLoop(undefined)
                          return
                        }
                        seek(passage.start)
                        if (!video.current || !videoSize.duration) return
                        setLoop(index)
                        void video.current.play().catch(() => {})
                      }}>
                      <span>{passage.label}</span><span>{elapsed(passage.start)} – {elapsed(passage.end)}</span>
                    </button>
                  </li>
                ))}
              </ol>
            ) : <p>Aucun passage annoté.</p>}
          </div>
        </section>
        <section className="swimming-measures" aria-label="Mesures et mouvements">
          <div className="swimming-measures-title">
            <h2>Mesures et mouvements</h2>
            {absoluteTime && <time dateTime={absoluteTime.toISOString()}>{localDate.format(absoluteTime)} · {localClock.format(absoluteTime)}</time>}
          </div>
          {adjustedSeries ? (
            <>
              {metrics.map(metric => <Chart key={metric.key} label={metric.label} unit={metric.unit} samples={adjustedSeries[metric.key]}
                duration={duration} cursor={cursor} seek={seek} maxGap={{ heartRate: 30, oxygen: 60, position: .5 }[metric.key]} />)}
              <label className="swimming-offset">Correction de l’horloge Oura (s)
                <input type="number" step="0.1" min="-3600" max="3600" value={offset}
                  onChange={event => setOffset(Math.max(-3600, Math.min(3600, Number(event.target.value))))} />
              </label>
            </>
          ) : <p>Ouvrez le fichier de données pour afficher les courbes de la séance.</p>}
        </section>
      </div>
    </>
  )
}
