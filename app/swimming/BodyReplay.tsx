'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import MusclePanel, { activationColor } from './MusclePanel'
import {
  COCO_BONES,
  PHASE_COLORS,
  PHASE_LABELS,
  elapsedTenths,
  interpolatePoseFrame,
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
  const x1 = x * Math.cos(yaw) + z * Math.sin(yaw)
  const z1 = -x * Math.sin(yaw) + z * Math.cos(yaw)
  const y2 = y * Math.cos(pitch) - z1 * Math.sin(pitch)
  const z2 = y * Math.sin(pitch) + z1 * Math.cos(pitch)
  return [x1, y2, z2]
}

type MuscleCapsuleSpec = {
  a: number | 'midSh' | 'midHip' | 'midTorso'
  b: number | 'midSh' | 'midHip' | 'midTorso'
  muscleIdx: number
  radius: number
  inferred?: boolean
}

/** ~20 anatomical muscle-group capsules mapped to the 10-group activation vector:
 * 0:lat, 1:pec, 2:delt, 3:triceps, 4:biceps, 5:obliques, 6:abs, 7:quads, 8:glutes/hams, 9:calves
 */
const MUSCLE_CAPSULES: MuscleCapsuleSpec[] = [
  // Torso: lats (shoulder -> midHip flanks), pecs (shoulders -> midSh), obliques, abs
  { a: 5, b: 11, muscleIdx: 0, radius: 10 },
  { a: 6, b: 12, muscleIdx: 0, radius: 10 },
  { a: 5, b: 'midSh', muscleIdx: 1, radius: 9 },
  { a: 6, b: 'midSh', muscleIdx: 1, radius: 9 },
  { a: 'midSh', b: 'midHip', muscleIdx: 6, radius: 11, inferred: true },
  { a: 5, b: 12, muscleIdx: 5, radius: 6 },
  { a: 6, b: 11, muscleIdx: 5, radius: 6 },
  // Arms: delts (proximal upper arm), triceps/biceps (upper arm & forearm)
  { a: 5, b: 7, muscleIdx: 2, radius: 7.5 },
  { a: 6, b: 8, muscleIdx: 2, radius: 7.5 },
  { a: 7, b: 9, muscleIdx: 3, radius: 5.5 },
  { a: 8, b: 10, muscleIdx: 3, radius: 5.5 },
  // Legs: quads (thigh front), glutes/hams (hip -> knee), calves (shank, inferred)
  { a: 11, b: 13, muscleIdx: 7, radius: 9 },
  { a: 12, b: 14, muscleIdx: 7, radius: 9 },
  { a: 'midHip', b: 13, muscleIdx: 8, radius: 7 },
  { a: 'midHip', b: 14, muscleIdx: 8, radius: 7 },
  { a: 13, b: 15, muscleIdx: 9, radius: 6, inferred: true },
  { a: 14, b: 16, muscleIdx: 9, radius: 6, inferred: true },
]

function drawTaperedCapsule(
  ctx: CanvasRenderingContext2D,
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  r1: number,
  r2: number,
  fill: string,
  dashed = false,
) {
  const dx = x2 - x1
  const dy = y2 - y1
  const len = Math.hypot(dx, dy)
  if (len < 1.5) return
  const nx = -dy / len
  const ny = dx / len
  ctx.beginPath()
  ctx.moveTo(x1 + nx * r1, y1 + ny * r1)
  ctx.lineTo(x2 + nx * r2, y2 + ny * r2)
  ctx.arc(x2, y2, r2, Math.atan2(ny, nx), Math.atan2(-ny, -nx), false)
  ctx.lineTo(x1 - nx * r1, y1 - ny * r1)
  ctx.arc(x1, y1, r1, Math.atan2(-ny, -nx), Math.atan2(ny, nx), false)
  ctx.closePath()
  ctx.fillStyle = fill
  ctx.fill()
  if (dashed) {
    ctx.save()
    ctx.setLineDash([3, 3])
    ctx.strokeStyle = 'rgba(255,255,255,0.42)'
    ctx.lineWidth = 1
    ctx.stroke()
    ctx.restore()
  }
}

export default function BodyReplay({
  loop,
  frames,
  loadingPoses,
  poolCrop,
  videoUrl,
  loopClipUrl,
  onTimeSync,
}: {
  loop: LoopSummary
  frames: LoopPoseFrame[]
  loadingPoses?: boolean
  poolCrop: SwimmingSessionData['poolCrop']
  videoUrl?: string
  loopClipUrl?: string
  onTimeSync: (absTime: number) => void
}) {
  const videoRef = useRef<HTMLVideoElement>(null)
  const overlayCanvasRef = useRef<HTMLCanvasElement>(null)
  const lane2dCanvasRef = useRef<HTMLCanvasElement>(null)
  const body3dCanvasRef = useRef<HTMLCanvasElement>(null)

  const activeVideoSrc = loopClipUrl || videoUrl
  const isFullVideo = Boolean(videoUrl && !loopClipUrl)
  const hadVideoRef = useRef(Boolean(activeVideoSrc))

  const [playing, setPlaying] = useState(true)
  const [speed, setSpeed] = useState<number>(0.5)
  const [uiTime, setUiTime] = useState(0)
  const [videoDims, setVideoDims] = useState({ w: 0, h: 0 })
  const [videoDur, setVideoDur] = useState<number | null>(null)
  const [videoError, setVideoError] = useState('')
  const [viewMode, setViewMode] = useState<'video' | 'dual'>(activeVideoSrc ? 'video' : 'dual')
  const [camPreset, setCamPreset] = useState<'iso' | 'side' | 'top'>('iso')

  // Imperative refs for zero-React-cascade 60 fps rendering
  const framesRef = useRef<LoopPoseFrame[]>(frames)
  const playingRef = useRef(playing)
  const speedRef = useRef(speed)
  const viewModeRef = useRef(viewMode)
  const camPresetRef = useRef(camPreset)
  const videoDimsRef = useRef(videoDims)
  const clipTimeRef = useRef(0)
  const mediaAnchorRef = useRef<{ mediaTime: number; perfNow: number } | null>(null)
  const onTimeSyncRef = useRef(onTimeSync)

  framesRef.current = frames
  playingRef.current = playing
  speedRef.current = speed
  viewModeRef.current = viewMode
  camPresetRef.current = camPreset
  videoDimsRef.current = videoDims
  onTimeSyncRef.current = onTimeSync

  const baseDur = Math.max(1, loop.end - loop.start)
  const clipDur = !isFullVideo && videoDur && Number.isFinite(videoDur) ? Math.min(baseDur, videoDur) : baseDur

  useEffect(() => {
    const hasVideo = Boolean(activeVideoSrc)
    if (hasVideo && !hadVideoRef.current) setViewMode('video')
    hadVideoRef.current = hasVideo
  }, [activeVideoSrc])

  // Reset playback state when loop changes
  useEffect(() => {
    setVideoError('')
    setVideoDur(null)
    const firstT = frames.length ? frames[0].t : 0
    clipTimeRef.current = firstT
    mediaAnchorRef.current = null
    setUiTime(firstT)
    onTimeSyncRef.current(loop.start + firstT)
    const v = videoRef.current
    if (v && activeVideoSrc) {
      if (isFullVideo) v.currentTime = loop.start + firstT
      else v.currentTime = 0
      v.playbackRate = speedRef.current
      if (playingRef.current) void v.play().catch(() => {})
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loop.loop, activeVideoSrc])

  useEffect(() => {
    if (videoRef.current) videoRef.current.playbackRate = speed
  }, [speed])

  // Anchor exact video presentation timestamps via requestVideoFrameCallback (fable + astra + carbon catch)
  useEffect(() => {
    const v = videoRef.current
    if (!v || !activeVideoSrc || viewMode !== 'video') return
    type RVFC = (cb: (now: number, meta: { mediaTime: number }) => void) => number
    type CancelRVFC = (id: number) => void
    const hasRVFC = 'requestVideoFrameCallback' in v
    let handle = 0
    if (hasRVFC) {
      const onFrame = (now: number, meta: { mediaTime: number }) => {
        const tRel = isFullVideo ? Math.max(0, meta.mediaTime - loop.start) : meta.mediaTime
        if (isFullVideo && meta.mediaTime >= loop.end) {
          v.currentTime = loop.start
        }
        mediaAnchorRef.current = { mediaTime: tRel, perfNow: now }
        handle = (v as unknown as { requestVideoFrameCallback: RVFC }).requestVideoFrameCallback(onFrame)
      }
      handle = (v as unknown as { requestVideoFrameCallback: RVFC }).requestVideoFrameCallback(onFrame)
      return () => {
        if (handle) (v as unknown as { cancelVideoFrameCallback: CancelRVFC }).cancelVideoFrameCallback(handle)
      }
    }
    return undefined
  }, [activeVideoSrc, viewMode, isFullVideo, loop.start, loop.end])

  const draw2DOverlay = useCallback(
    (canvas: HTMLCanvasElement, frame: LoopPoseFrame | undefined, isStandalone: boolean, trail: { x: number; y: number; phase: string }[]) => {
      const ctx = canvas.getContext('2d')
      if (!ctx) return
      const dpr = Math.min(window.devicePixelRatio || 1, 2)
      const W = canvas.clientWidth || 480
      const H = canvas.clientHeight || 340
      if (canvas.width !== Math.round(W * dpr) || canvas.height !== Math.round(H * dpr)) {
        canvas.width = Math.round(W * dpr)
        canvas.height = Math.round(H * dpr)
      }
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
      ctx.clearRect(0, 0, W, H)

      if (isStandalone) {
        const g = ctx.createLinearGradient(0, 0, 0, H)
        g.addColorStop(0, '#0a293c')
        g.addColorStop(1, '#071c2b')
        ctx.fillStyle = g
        ctx.fillRect(0, 0, W, H)
        // Pool lane lines & wall
        ctx.fillStyle = 'rgba(255,255,255,0.16)'
        ctx.fillRect(0, 0, 12, H)
        ctx.strokeStyle = 'rgba(255,255,255,0.18)'
        ctx.setLineDash([6, 6])
        ctx.beginPath()
        ctx.moveTo(0, H * 0.14)
        ctx.lineTo(W, H * 0.35)
        ctx.moveTo(0, H * 0.27)
        ctx.lineTo(W, H * 0.67)
        ctx.stroke()
        ctx.setLineDash([])
        // Swimmer trajectory trail
        if (trail.length > 1) {
          ctx.beginPath()
          trail.forEach((pt, i) => {
            if (i === 0) ctx.moveTo(pt.x * W, pt.y * H)
            else ctx.lineTo(pt.x * W, pt.y * H)
          })
          ctx.strokeStyle = 'rgba(125,211,252,0.45)'
          ctx.lineWidth = 2
          ctx.stroke()
        }
      }

      if (!frame || (frame.conf !== undefined && frame.conf < 0.34)) return
      const vw = videoDimsRef.current.w || 960
      const vh = videoDimsRef.current.h || 682
      const mapPt = (pt: [number, number] | null): [number, number] | null => {
        if (!pt) return null
        const [mx, my] = !isStandalone && isFullVideo ? mapPointToVideo(pt, vw, vh, poolCrop) : pt
        return [mx * W, my * H]
      }
      const mapped = frame.points.map(mapPt)
      const alpha = frame.conf !== undefined ? Math.max(0.45, Math.min(1, frame.conf * 1.35)) : 0.92
      ctx.globalAlpha = alpha

      // Draw bones
      ctx.lineCap = 'round'
      for (const [a, b] of COCO_BONES) {
        const pa = mapped[a]
        const pb = mapped[b]
        if (!pa || !pb) continue
        ctx.strokeStyle = LEFT_JOINTS.has(a) && LEFT_JOINTS.has(b)
          ? '#38bdf8'
          : RIGHT_JOINTS.has(a) && RIGHT_JOINTS.has(b)
            ? '#fb923c'
            : '#f8fafc'
        ctx.lineWidth = isStandalone ? 3.2 : 2.6
        ctx.beginPath()
        ctx.moveTo(pa[0], pa[1])
        ctx.lineTo(pb[0], pb[1])
        ctx.stroke()
      }
      // Draw joints
      for (let i = 0; i < mapped.length; i++) {
        const pt = mapped[i]
        if (!pt) continue
        ctx.fillStyle = LEFT_JOINTS.has(i) ? '#38bdf8' : RIGHT_JOINTS.has(i) ? '#fb923c' : '#fde047'
        ctx.beginPath()
        ctx.arc(pt[0], pt[1], i === 0 ? 4.2 : 3.2, 0, Math.PI * 2)
        ctx.fill()
      }
      ctx.globalAlpha = 1
    },
    [isFullVideo, poolCrop],
  )

  const draw3DMannequin = useCallback((canvas: HTMLCanvasElement, frame: LoopPoseFrame | undefined) => {
    const ctx = canvas.getContext('2d')
    if (!ctx) return
    const dpr = Math.min(window.devicePixelRatio || 1, 2)
    const W = canvas.clientWidth || 360
    const H = canvas.clientHeight || 270
    if (canvas.width !== Math.round(W * dpr) || canvas.height !== Math.round(H * dpr)) {
      canvas.width = Math.round(W * dpr)
      canvas.height = Math.round(H * dpr)
    }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    ctx.clearRect(0, 0, W, H)

    // Subtle dark-pool radial stage
    const bg = ctx.createRadialGradient(W * 0.5, H * 0.48, 12, W * 0.5, H * 0.5, Math.max(W, H) * 0.65)
    bg.addColorStop(0, '#0f2d42')
    bg.addColorStop(1, '#071724')
    ctx.fillStyle = bg
    ctx.fillRect(0, 0, W, H)

    // Waterline reference grid
    ctx.strokeStyle = 'rgba(125,211,252,0.12)'
    ctx.lineWidth = 1
    ctx.beginPath()
    ctx.moveTo(14, H * 0.5)
    ctx.lineTo(W - 14, H * 0.5)
    ctx.stroke()

    const pts3 = frame?.points3d
    if (!pts3 || pts3.length < 17) {
      ctx.fillStyle = 'rgba(203,213,225,0.65)'
      ctx.font = '12px system-ui, sans-serif'
      ctx.textAlign = 'center'
      ctx.fillText('En attente des poses 3D…', W * 0.5, H * 0.5)
      return
    }

    const preset = camPresetRef.current
    const yaw = preset === 'iso' ? 34 : preset === 'side' ? 88 : 0
    const pitch = preset === 'iso' ? 20 : preset === 'side' ? 8 : 82

    const proj: [number, number, number][] = pts3.map(p => project3D(p, yaw, pitch))
    const scale = Math.min(W, H) * 0.44
    const cx = W * 0.5
    const cy = H * 0.52
    const toScreen = (p: [number, number, number]): [number, number, number] => [
      cx + p[0] * scale,
      cy + p[1] * scale,
      p[2],
    ]
    const sp = proj.map(toScreen)

    const avg = (a: [number, number, number], b: [number, number, number]): [number, number, number] => [
      0.5 * (a[0] + b[0]),
      0.5 * (a[1] + b[1]),
      0.5 * (a[2] + b[2]),
    ]
    const midSh = avg(sp[5], sp[6])
    const midHip = avg(sp[11], sp[12])
    const midTorso = avg(midSh, midHip)
    const resolve = (key: MuscleCapsuleSpec['a']): [number, number, number] => {
      if (key === 'midSh') return midSh
      if (key === 'midHip') return midHip
      if (key === 'midTorso') return midTorso
      return sp[key]
    }

    const muscles = frame?.muscles ?? []
    const lowConf = (frame?.conf ?? 0.8) < 0.42

    // Build depth-sorted renderables (back-to-front by z2!) (carbon + fable catch)
    type DrawItem = { z: number; draw: () => void }
    const items: DrawItem[] = []

    // 1. Anatomical muscle capsules colored by global activation scale
    for (const cap of MUSCLE_CAPSULES) {
      const pa = resolve(cap.a)
      const pb = resolve(cap.b)
      const act = muscles[cap.muscleIdx] ?? 0.15
      const z = 0.5 * (pa[2] + pb[2])
      const radScale = Math.min(W, H) / 280
      const r1 = cap.radius * radScale * (0.85 + 0.35 * act)
      const r2 = r1 * 0.72
      const alpha = lowConf ? 0.38 : cap.inferred ? 0.55 : 0.82
      const col = activationColor(act, alpha)
      items.push({
        z,
        draw: () => drawTaperedCapsule(ctx, pa[0], pa[1], pb[0], pb[1], r1, r2, col, Boolean(cap.inferred || lowConf)),
      })
    }

    // 2. Crisp rigid bone core lines overlaid cleanly at each bone's exact depth
    for (const [a, b] of COCO_BONES) {
      const pa = sp[a]
      const pb = sp[b]
      const z = 0.5 * (pa[2] + pb[2]) + 0.02
      items.push({
        z,
        draw: () => {
          ctx.beginPath()
          ctx.moveTo(pa[0], pa[1])
          ctx.lineTo(pb[0], pb[1])
          ctx.strokeStyle = 'rgba(248,250,252,0.75)'
          ctx.lineWidth = 1.6
          ctx.stroke()
        },
      })
    }

    // 3. Head sphere & joints
    items.push({
      z: sp[0][2] + 0.04,
      draw: () => {
        ctx.beginPath()
        ctx.arc(sp[0][0], sp[0][1], Math.min(W, H) * 0.048, 0, Math.PI * 2)
        ctx.fillStyle = 'rgba(226,232,240,0.85)'
        ctx.fill()
      },
    })
    for (const ji of [5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16]) {
      const p = sp[ji]
      items.push({
        z: p[2] + 0.05,
        draw: () => {
          ctx.beginPath()
          ctx.arc(p[0], p[1], 3.1, 0, Math.PI * 2)
          ctx.fillStyle = LEFT_JOINTS.has(ji) ? '#38bdf8' : '#fb923c'
          ctx.fill()
        },
      })
    }

    // Painter's sort: farthest first -> closest last!
    items.sort((a, b) => a.z - b.z)
    for (const it of items) it.draw()

    // Compact legend pill in top-left of 3D stage (fits down to 320px mobile!)
    ctx.fillStyle = 'rgba(248,250,252,0.78)'
    ctx.font = '600 10.5px ui-monospace, monospace'
    ctx.textAlign = 'left'
    ctx.fillText('Squelette 3D rigide · Muscles', 10, 18)
  }, [])

  // Precompute 2D torso trail for standalone mode
  const trail = useMemo(
    () =>
      frames
        .map(f => {
          const pts = [5, 6, 11, 12].map(i => f.points[i]).filter((p): p is [number, number] => Boolean(p))
          if (!pts.length) return null
          return {
            x: pts.reduce((a, p) => a + p[0], 0) / pts.length,
            y: pts.reduce((a, p) => a + p[1], 0) / pts.length,
            phase: f.phase,
          }
        })
        .filter((v): v is { x: number; y: number; phase: LoopPoseFrame['phase'] } => Boolean(v)),
    [frames],
  )
  const trailRef = useRef(trail)
  trailRef.current = trail

  // Single 60 fps requestAnimationFrame render loop (ZERO per-frame React setState!)
  useEffect(() => {
    let raf = 0
    let lastNow = performance.now()
    let lastUiCommit = 0

    const tick = (now: number) => {
      const dtWall = Math.min(0.1, (now - lastNow) / 1000)
      lastNow = now
      const fs = framesRef.current
      const minT = fs.length ? fs[0].t : 0
      const maxT = fs.length ? Math.max(fs[fs.length - 1].t, minT + 0.5) : clipDur

      let tSmooth = clipTimeRef.current
      let tVideoExact = tSmooth
      const v = videoRef.current

      if (viewModeRef.current === 'video' && activeVideoSrc && v) {
        if (mediaAnchorRef.current && playingRef.current && !v.paused && !v.seeking) {
          const extrap = Math.min(1 / 15, Math.max(0, (now - mediaAnchorRef.current.perfNow) / 1000) * speedRef.current)
          tSmooth = mediaAnchorRef.current.mediaTime + extrap
          tVideoExact = mediaAnchorRef.current.mediaTime
        } else {
          const rawT = isFullVideo ? Math.max(0, v.currentTime - loop.start) : v.currentTime
          tSmooth = rawT
          tVideoExact = rawT
        }
        clipTimeRef.current = tSmooth
      } else if (playingRef.current) {
        tSmooth = clipTimeRef.current + dtWall * speedRef.current
        if (tSmooth > maxT) tSmooth = minT
        clipTimeRef.current = tSmooth
        tVideoExact = tSmooth
      }

      // 1. Video overlay: snap strictly to exact presented video frame (no sliding off 15 fps video!)
      if (overlayCanvasRef.current && viewModeRef.current === 'video') {
        const frame2d = nearestByT(fs, tVideoExact)
        draw2DOverlay(overlayCanvasRef.current, frame2d, false, trailRef.current)
      }
      // 2. Standalone 2D pool canvas: 60 fps smooth interpolation
      if (lane2dCanvasRef.current && viewModeRef.current === 'dual') {
        const frameSmooth = interpolatePoseFrame(fs, tSmooth)
        draw2DOverlay(lane2dCanvasRef.current, frameSmooth, true, trailRef.current)
      }
      // 3. 3D rigid skeleton + muscle activation mannequin: ALWAYS 60 fps smooth!
      if (body3dCanvasRef.current) {
        const frame3d = interpolatePoseFrame(fs, tSmooth)
        draw3DMannequin(body3dCanvasRef.current, frame3d)
      }

      // Throttle React UI readout & parent Oura cursor sync to 10 Hz (~100 ms)
      if (now - lastUiCommit >= 95) {
        lastUiCommit = now
        setUiTime(tSmooth)
        onTimeSyncRef.current(loop.start + tSmooth)
      }

      raf = requestAnimationFrame(tick)
    }

    raf = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(raf)
  }, [activeVideoSrc, clipDur, draw2DOverlay, draw3DMannequin, isFullVideo, loop.start])

  function seekClip(nextT: number) {
    clipTimeRef.current = nextT
    mediaAnchorRef.current = null
    setUiTime(nextT)
    onTimeSyncRef.current(loop.start + nextT)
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

  const currentUiFrame = useMemo(() => nearestByT(frames, uiTime), [frames, uiTime])
  const phase = currentUiFrame?.phase ?? 'approach_crawl'
  const phaseColor = PHASE_COLORS[phase]

  return (
    <div className="swim-replay">
      {/* Top toolbar */}
      <div className="swim-replay-bar">
        <div className="swim-replay-title">
          <span className="swim-badge" style={{ background: phaseColor }}>
            {PHASE_LABELS[phase]}
          </span>
          <strong>Boucle {loop.loop}</strong>
          <span className="swim-muted">
            {elapsedTenths(uiTime)} / {elapsedTenths(clipDur)}
            {loop.splitS ? ` · tour ${loop.splitS.toFixed(1)} s` : ''}
            {loadingPoses ? ' · chargement…' : ` · ${frames.length} img`}
          </span>
        </div>

        <div className="swim-replay-modes">
          {activeVideoSrc && (
            <>
              <button
                type="button"
                className={viewMode === 'video' ? 'is-on' : ''}
                onClick={() => setViewMode('video')}
              >
                Vidéo + 3D Muscles
              </button>
              <button
                type="button"
                className={viewMode === 'dual' ? 'is-on' : ''}
                onClick={() => setViewMode('dual')}
              >
                2D + 3D 60 fps
              </button>
            </>
          )}
          <div className="swim-cam-pills" aria-label="Angle 3D">
            {(['iso', 'side', 'top'] as const).map(p => (
              <button
                key={p}
                type="button"
                className={camPreset === p ? 'is-on' : ''}
                onClick={() => setCamPreset(p)}
              >
                {p === 'iso' ? '3D Iso' : p === 'side' ? 'Profil' : 'Dessus'}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Main synchronized visualizers: Video+2D overlay OR Standalone 2D alongside 60fps 3D Muscle Mannequin */}
      <div className="swim-v2-stage">
        {viewMode === 'video' && activeVideoSrc ? (
          <div className="swim-video-wrap">
            <video
              ref={videoRef}
              key={`${loop.loop}-${activeVideoSrc}`}
              src={activeVideoSrc}
              muted
              playsInline
              loop={!isFullVideo}
              preload="auto"
              onLoadedMetadata={e => {
                const v = e.currentTarget
                setVideoDims({ w: v.videoWidth, h: v.videoHeight })
                setVideoDur(Number.isFinite(v.duration) ? v.duration : null)
                v.playbackRate = speedRef.current
                if (isFullVideo) v.currentTime = loop.start + clipTimeRef.current
                if (playingRef.current) void v.play().catch(() => {})
              }}
              onError={() => setVideoError('Clip temporairement indisponible — basculez en mode 2D + 3D 60 fps.')}
            />
            <canvas ref={overlayCanvasRef} className="swim-overlay-canvas" />
            {videoError && <div className="swim-video-err">{videoError}</div>}
          </div>
        ) : (
          <div className="swim-canvas-box">
            <canvas ref={lane2dCanvasRef} className="swim-2d-canvas" />
          </div>
        )}

        <div className="swim-canvas-box swim-3d-box">
          <canvas ref={body3dCanvasRef} className="swim-3d-canvas" />
          <div className="swim-3d-scale" aria-hidden="true">
            <span>0 %</span>
            <i />
            <span>100 %</span>
          </div>
        </div>
      </div>

      {/* Playback controls */}
      <div className="swim-controls">
        <button type="button" className="swim-play-btn" onClick={togglePlay}>
          {playing ? '⏸ Pause' : '▶ Lire'}
        </button>
        <input
          type="range"
          min={0}
          max={clipDur}
          step={0.03}
          value={Math.min(uiTime, clipDur)}
          onChange={e => seekClip(Number(e.target.value))}
          aria-label="Position dans la boucle"
        />
        <div className="swim-speeds">
          {[0.25, 0.5, 1].map(r => (
            <button
              key={r}
              type="button"
              className={speed === r ? 'is-on' : ''}
              onClick={() => setSpeed(r)}
            >
              {r}×
            </button>
          ))}
        </div>
      </div>

      {/* Loop kinematics KPI strip */}
      <div className="swim-loop-metrics">
        <div>
          <span>FC Oura (EHR)</span>
          <strong>{loop.hrEhrMean ? `${Math.round(loop.hrEhrMean)} bpm` : '—'}</strong>
        </div>
        <div>
          <span>Coude médian</span>
          <strong>{loop.medianElbowDeg ? `${loop.medianElbowDeg.toFixed(0)}°` : '—'}</strong>
        </div>
        <div>
          <span>Roulis tronc</span>
          <strong>{loop.medianBodyPitchDeg ? `${loop.medianBodyPitchDeg.toFixed(0)}°` : '—'}</strong>
        </div>
        <div>
          <span>Puissance moy.</span>
          <strong>{loop.meanPowerW ? `${Math.round(loop.meanPowerW)} W` : '—'}</strong>
        </div>
        <div>
          <span>Virage au mur</span>
          <strong>{loop.turnTimeInClip !== null ? `${loop.turnTimeInClip.toFixed(1)} s` : '—'}</strong>
        </div>
      </div>

      {/* Real-time 10-group anatomical muscle activation panel */}
      <MusclePanel loop={loop} frames={frames} clipTime={uiTime} onSeek={seekClip} />
    </div>
  )
}
