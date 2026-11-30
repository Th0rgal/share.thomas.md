'use client'

import { useEffect, useMemo, useRef, useState } from 'react'
import {
  COCO_BONES,
  PHASE_COLORS,
  PHASE_LABELS,
  elapsedTenths,
  mapPointToVideo,
  nearestByT,
  type Joint3D,
  type LoopPoseFrame,
  type LoopSummary,
  type SwimmingSessionData,
} from './session'

const LEFT_JOINTS = new Set([1, 3, 5, 7, 9, 11, 13, 15])
const RIGHT_JOINTS = new Set([2, 4, 6, 8, 10, 12, 14, 16])

function project3D(pt: Joint3D, yawDeg: number, pitchDeg: number): [number, number, number] {
  const yaw = (yawDeg * Math.PI) / 180
  const pitch = (pitchDeg * Math.PI) / 180
  const [x, y, z] = pt
  // Rotate around Y (yaw) then X (pitch)
  const x1 = x * Math.cos(yaw) + z * Math.sin(yaw)
  const z1 = -x * Math.sin(yaw) + z * Math.cos(yaw)
  const y2 = y * Math.cos(pitch) - z1 * Math.sin(pitch)
  const z2 = y * Math.sin(pitch) + z1 * Math.cos(pitch)
  return [x1, y2, z2]
}

export default function BodyReplay({
  loop,
  frames,
  poolCrop,
  videoUrl,
  loopClipUrl,
  onTimeSync,
}: {
  loop: LoopSummary
  frames: LoopPoseFrame[]
  poolCrop: SwimmingSessionData['poolCrop']
  videoUrl?: string
  loopClipUrl?: string
  onTimeSync: (absTime: number) => void
}) {
  const videoRef = useRef<HTMLVideoElement>(null)
  const activeVideoSrc = loopClipUrl || videoUrl
  const isFullVideo = Boolean(videoUrl && !loopClipUrl)
  const hadVideoRef = useRef(Boolean(activeVideoSrc))
  const [playing, setPlaying] = useState(true)
  const [speed, setSpeed] = useState<number>(0.5)
  const [clipTime, setClipTime] = useState(0)
  const [videoDims, setVideoDims] = useState({ w: 0, h: 0 })
  const [videoDur, setVideoDur] = useState<number | null>(null)
  const [videoError, setVideoError] = useState('')
  const [viewMode, setViewMode] = useState<'dual' | 'video'>(activeVideoSrc ? 'video' : 'dual')
  const [camPreset, setCamPreset] = useState<'iso' | 'side' | 'top'>('iso')

  const baseDur = Math.max(1, loop.end - loop.start)
  const clipDur = !isFullVideo && videoDur && Number.isFinite(videoDur) ? Math.min(baseDur, videoDur) : baseDur

  // Auto-switch to video mode only when transitioning from no-video -> video (preserve manual toggle across loops)
  useEffect(() => {
    const hasVideo = Boolean(activeVideoSrc)
    if (hasVideo && !hadVideoRef.current) setViewMode('video')
    hadVideoRef.current = hasVideo
  }, [activeVideoSrc])

  // Reset clip playback time whenever loop changes
  useEffect(() => {
    setVideoError('')
    setVideoDur(null)
    const firstT = frames.length ? frames[0].t : 0
    setClipTime(firstT)
    onTimeSync(loop.start + firstT)
    const v = videoRef.current
    if (v && activeVideoSrc) {
      if (isFullVideo) {
        v.currentTime = loop.start + firstT
      }
      v.playbackRate = speed
      if (playing) void v.play().catch(() => {})
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loop.loop, activeVideoSrc])

  // Sync playback rate
  useEffect(() => {
    if (videoRef.current) videoRef.current.playbackRate = speed
  }, [speed])

  // Synthetic animation loop when in 2D/3D replay mode (no video required!)
  useEffect(() => {
    if (viewMode === 'video' && activeVideoSrc) return
    if (!playing || !frames.length) return
    let raf = 0
    let last = performance.now()
    const minT = frames[0].t
    const maxT = Math.max(frames[frames.length - 1].t, minT + 0.5)

    const tick = (now: number) => {
      const dt = Math.min(0.1, (now - last) / 1000) * speed
      last = now
      setClipTime(prev => {
        const next = prev + dt
        const wrapped = next > maxT ? minT : next
        onTimeSync(loop.start + wrapped)
        return wrapped
      })
      raf = requestAnimationFrame(tick)
    }
    raf = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(raf)
  }, [playing, speed, viewMode, activeVideoSrc, frames, loop.start, onTimeSync])

  // Sync video loop bounds
  function handleVideoTimeUpdate() {
    const v = videoRef.current
    if (!v) return
    if (isFullVideo) {
      if (v.currentTime >= loop.end || v.currentTime < loop.start - 0.2) {
        v.currentTime = loop.start
      }
      const rel = Math.max(0, v.currentTime - loop.start)
      setClipTime(rel)
      onTimeSync(v.currentTime)
    } else {
      if (v.currentTime >= clipDur - 0.05) {
        v.currentTime = 0
      }
      setClipTime(v.currentTime)
      onTimeSync(loop.start + v.currentTime)
    }
  }

  function seekClip(nextT: number) {
    setClipTime(nextT)
    onTimeSync(loop.start + nextT)
    const v = videoRef.current
    if (v && activeVideoSrc) {
      v.currentTime = isFullVideo ? loop.start + nextT : nextT
    }
  }

  function togglePlay() {
    const next = !playing
    setPlaying(next)
    const v = videoRef.current
    if (v && activeVideoSrc && viewMode === 'video') {
      if (next) void v.play().catch(() => {})
      else v.pause()
    }
  }

  const currentFrame = useMemo(() => nearestByT(frames, clipTime), [frames, clipTime])
  const phase = currentFrame?.phase ?? 'approach_crawl'
  const phaseColor = PHASE_COLORS[phase]

  // Trail of torso centroids for the current loop
  const trailPath = useMemo(() => {
    if (!frames.length) return ''
    return frames.map((f, i) => {
      const sh = [f.points[5], f.points[6], f.points[11], f.points[12]].filter(Boolean) as [number, number][]
      if (!sh.length) return ''
      const x = (sh.reduce((a, p) => a + p[0], 0) / sh.length) * 600
      const y = (sh.reduce((a, p) => a + p[1], 0) / sh.length) * 420
      return `${i === 0 ? 'M' : 'L'}${x.toFixed(1)},${y.toFixed(1)}`
    }).filter(Boolean).join(' ')
  }, [frames])

  // 3D projection camera angles
  const [yaw, pitch] = camPreset === 'side' ? [0, 8] : camPreset === 'top' ? [0, 82] : [34, 22]

  return (
    <div className="swim-stage">
      <div className="swim-stage-bar">
        <div className="swim-stage-meta">
          <span className="swim-loop-badge">Boucle {loop.loop}</span>
          <span className="swim-phase-pill" style={{ '--pill-color': phaseColor } as React.CSSProperties}>
            {PHASE_LABELS[phase]}
          </span>
          <span className="swim-mono">
            {elapsedTenths(loop.start + clipTime)} · +{clipTime.toFixed(1)} s
          </span>
        </div>
        <div className="swim-stage-controls">
          {activeVideoSrc && (
            <div className="swim-seg" role="group" aria-label="Mode d’affichage">
              <button type="button" aria-pressed={viewMode === 'video'} onClick={() => setViewMode('video')}>Vidéo + Pose</button>
              <button type="button" aria-pressed={viewMode === 'dual'} onClick={() => setViewMode('dual')}>Modèle 2D/3D</button>
            </div>
          )}
          <div className="swim-seg" role="group" aria-label="Vitesse">
            {[0.25, 0.5, 1].map(s => (
              <button key={s} type="button" aria-pressed={speed === s} onClick={() => setSpeed(s)}>{s}×</button>
            ))}
          </div>
          <button type="button" className="swim-play-btn" onClick={togglePlay}>
            {playing ? 'Pause' : 'Lire'}
          </button>
        </div>
      </div>

      {viewMode === 'video' && activeVideoSrc ? (
        <div className="swim-video-wrap">
          <video
            key={activeVideoSrc}
            ref={videoRef}
            src={activeVideoSrc}
            playsInline
            muted
            autoPlay
            preload="metadata"
            crossOrigin="anonymous"
            loop={!isFullVideo}
            controls
            onLoadedMetadata={e => {
              const v = e.currentTarget
              setVideoDims({ w: v.videoWidth, h: v.videoHeight })
              if (Number.isFinite(v.duration) && v.duration > 0) setVideoDur(v.duration)
              const startAt = isFullVideo ? loop.start + clipTime : Math.min(clipTime, Math.max(0, (v.duration || clipDur) - 0.1))
              v.currentTime = startAt
              v.playbackRate = speed
              if (playing) void v.play().catch(() => {})
            }}
            onPlay={() => setPlaying(true)}
            onPause={() => setPlaying(false)}
            onTimeUpdate={handleVideoTimeUpdate}
            onError={() => setVideoError('Ce navigateur ne peut pas décoder ce flux (utilisez un MP4 H.264 SDR ou les clips extraits loop_XX.mp4).')}
          />
          {currentFrame && videoDims.w > 0 && (
            <svg className="swim-video-overlay" viewBox={`0 0 ${videoDims.w} ${videoDims.h}`} aria-hidden="true">
              {COCO_BONES.map(([a, b]) => {
                const pa = currentFrame.points[a]
                const pb = currentFrame.points[b]
                if (!pa || !pb) return null
                const ma = mapPointToVideo(pa, videoDims.w, videoDims.h, poolCrop)
                const mb = mapPointToVideo(pb, videoDims.w, videoDims.h, poolCrop)
                return (
                  <line
                    key={`${a}-${b}`}
                    x1={ma[0] * videoDims.w} y1={ma[1] * videoDims.h}
                    x2={mb[0] * videoDims.w} y2={mb[1] * videoDims.h}
                    stroke={phaseColor}
                  />
                )
              })}
              {currentFrame.points.map((pt, idx) => {
                if (!pt) return null
                const m = mapPointToVideo(pt, videoDims.w, videoDims.h, poolCrop)
                return (
                  <circle
                    key={idx}
                    cx={m[0] * videoDims.w}
                    cy={m[1] * videoDims.h}
                    r={Math.max(3, videoDims.w / 220)}
                    fill={LEFT_JOINTS.has(idx) ? '#38bdf8' : RIGHT_JOINTS.has(idx) ? '#fbbf24' : '#ffffff'}
                  />
                )
              })}
            </svg>
          )}
          {videoError && <p role="alert" className="swim-alert">{videoError}</p>}
        </div>
      ) : (
        <div className="swim-dual-canvas">
          {/* Panel 1: 2D Pool-Lane Camera View */}
          <div className="swim-canvas-card">
            <div className="swim-canvas-head">
              <span>Vue bassin 2D (couloir proche · 1 seul côté filmé)</span>
              <span className="swim-mono">ViTPose-L SwimXYZ</span>
            </div>
            <svg viewBox="0 0 600 420" className="swim-svg-2d" role="img" aria-label={`Trajectoire 2D et squelette de la boucle ${loop.loop}`}>
              {/* Stylized static pool geometry matching actual camera perspective */}
              <rect x="0" y="0" width="600" height="420" fill="var(--pool-bg)" />
              {/* Wall & Deck */}
              <polygon points="0,0 600,0 600,150 245,58 10,80" fill="var(--pool-wall)" />
              <polygon points="0,95 600,400 600,420 0,420" fill="var(--pool-deck)" />
              {/* Near lane water */}
              <polygon points="10,80 245,58 600,150 600,400 10,95" fill="var(--pool-water)" />
              {/* Pool wall T-mark & ladder hint */}
              <line x1="10" y1="80" x2="245" y2="58" stroke="var(--pool-edge)" strokeWidth="4" />
              {/* Blue lane rope */}
              <line x1="245" y1="58" x2="600" y2="150" stroke="#2563eb" strokeWidth="5" strokeDasharray="8 4" opacity="0.85" />
              <text x="18" y="68" className="swim-svg-label">MUR / VIRAGE</text>
              <text x="455" y="102" className="swim-svg-label">LIGNE D’EAU BLEUE</text>
              <text x="452" y="395" className="swim-svg-label">HORS CHAMP (AUTRE BOUT) →</text>

              {/* Full loop trajectory trail */}
              {trailPath && <path d={trailPath} fill="none" stroke={phaseColor} strokeWidth="2.5" strokeDasharray="5 4" opacity="0.55" />}

              {/* Animated 2D skeleton */}
              {currentFrame && (
                <g>
                  {COCO_BONES.map(([a, b]) => {
                    const pa = currentFrame.points[a]
                    const pb = currentFrame.points[b]
                    if (!pa || !pb) return null
                    return (
                      <line
                        key={`${a}-${b}`}
                        x1={pa[0] * 600} y1={pa[1] * 420}
                        x2={pb[0] * 600} y2={pb[1] * 420}
                        stroke={phaseColor}
                        strokeWidth="4"
                        strokeLinecap="round"
                      />
                    )
                  })}
                  {currentFrame.points.map((pt, idx) =>
                    pt ? (
                      <circle
                        key={idx}
                        cx={pt[0] * 600}
                        cy={pt[1] * 420}
                        r={idx === 0 ? 5.5 : 3.8}
                        fill={LEFT_JOINTS.has(idx) ? '#38bdf8' : RIGHT_JOINTS.has(idx) ? '#fbbf24' : '#ffffff'}
                        stroke="#0f172a"
                        strokeWidth="1.2"
                      />
                    ) : null,
                  )}
                </g>
              )}
            </svg>
          </div>

          {/* Panel 2: 3D Lifted Body Model */}
          <div className="swim-canvas-card">
            <div className="swim-canvas-head">
              <span>Squelette 3D</span>
              <div className="swim-seg swim-seg-sm">
                <button type="button" aria-pressed={camPreset === 'iso'} onClick={() => setCamPreset('iso')}>3D</button>
                <button type="button" aria-pressed={camPreset === 'side'} onClick={() => setCamPreset('side')}>Profil</button>
                <button type="button" aria-pressed={camPreset === 'top'} onClick={() => setCamPreset('top')}>Dessus</button>
              </div>
            </div>
            <svg viewBox="0 0 360 300" className="swim-svg-3d" role="img" aria-label={`Modèle 3D du nageur sur la boucle ${loop.loop}`}>
              <rect x="0" y="0" width="360" height="300" fill="var(--pool-bg)" />
              {/* Reference water plane grid */}
              {[-0.8, -0.4, 0, 0.4, 0.8].map(g => {
                const a = project3D([g, 0.25, -0.8], yaw, pitch)
                const b = project3D([g, 0.25, 0.8], yaw, pitch)
                const c = project3D([-0.8, 0.25, g], yaw, pitch)
                const d = project3D([0.8, 0.25, g], yaw, pitch)
                return (
                  <g key={g} opacity="0.22" stroke="var(--ink-muted)" strokeWidth="1">
                    <line x1={180 + a[0] * 130} y1={155 + a[1] * 130} x2={180 + b[0] * 130} y2={155 + b[1] * 130} />
                    <line x1={180 + c[0] * 130} y1={155 + c[1] * 130} x2={180 + d[0] * 130} y2={155 + d[1] * 130} />
                  </g>
                )
              })}
              {currentFrame?.points3d ? (
                <g>
                  {COCO_BONES.map(([a, b]) => {
                    const pa = project3D(currentFrame.points3d![a], yaw, pitch)
                    const pb = project3D(currentFrame.points3d![b], yaw, pitch)
                    return (
                      <line
                        key={`${a}-${b}`}
                        x1={180 + pa[0] * 140} y1={150 + pa[1] * 140}
                        x2={180 + pb[0] * 140} y2={150 + pb[1] * 140}
                        stroke={phaseColor}
                        strokeWidth="4.2"
                        strokeLinecap="round"
                      />
                    )
                  })}
                  {currentFrame.points3d.map((pt, idx) => {
                    const p = project3D(pt, yaw, pitch)
                    return (
                      <circle
                        key={idx}
                        cx={180 + p[0] * 140}
                        cy={150 + p[1] * 140}
                        r={idx === 0 ? 5.5 : 3.6}
                        fill={LEFT_JOINTS.has(idx) ? '#38bdf8' : RIGHT_JOINTS.has(idx) ? '#fbbf24' : '#ffffff'}
                        stroke="#0f172a"
                        strokeWidth="1.2"
                      />
                    )
                  })}
                </g>
              ) : (
                <text x="180" y="150" textAnchor="middle" className="swim-svg-label">Pose 3D indisponible sur cette image</text>
              )}
              <text x="12" y="286" className="swim-svg-label">Bleu : gauche · Or : droit · 3D SwimXYZ</text>
            </svg>
          </div>
        </div>
      )}

      <div className="swim-scrubber">
        <input
          type="range"
          min={0}
          max={clipDur}
          step={0.05}
          value={Math.min(clipDur, Math.max(0, clipTime))}
          onChange={e => seekClip(Number(e.target.value))}
          aria-label="Position dans la boucle"
        />
        <div className="swim-loop-stats">
          <div><span>Split boucle</span><strong>{loop.splitS ? `${loop.splitS.toFixed(1)} s` : 'Départ'}</strong></div>
          <div><span>Approche</span><strong>{loop.approachSpeedPctS ? `${loop.approachSpeedPctS} %/s` : '—'}</strong></div>
          <div><span>Coulée</span><strong>{loop.glideSpeedPctS ? `${loop.glideSpeedPctS} %/s` : '—'}</strong></div>
          <div><span>Coude méd.</span><strong>{loop.medianElbowDeg ? `${loop.medianElbowDeg}°` : '—'}</strong></div>
          <div><span>FC EHR</span><strong>{loop.hrEhrMean ? `${loop.hrEhrMean} bpm` : '—'}</strong></div>
          <div><span>ACM Oura</span><strong>{loop.acmMean ? `${loop.acmMean}` : '—'}</strong></div>
        </div>
      </div>
    </div>
  )
}
