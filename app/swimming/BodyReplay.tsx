'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import MusclePanel, { activationColor } from './MusclePanel'
import {
  COCO_BONES,
  MUSCLE_META,
  PHASE_COLORS,
  PHASE_LABELS,
  elapsedTenths,
  interpolatePoseFrame,
  mapPointToVideo,
  nearestByT,
  project3DToVideo,
  type Joint3D,
  type LoopPoseFrame,
  type LoopSummary,
  type SwimmingSessionData,
} from './session'

const LEFT_JOINTS = new Set([1, 3, 5, 7, 9, 11, 13, 15])
const RIGHT_JOINTS = new Set([2, 4, 6, 8, 10, 12, 14, 16])

type Vec3 = [number, number, number]
type CamPreset = 'iso' | 'side' | 'back' | 'top' | 'custom'

const CAM_PRESETS: Record<Exclude<CamPreset, 'custom'>, { yaw: number; pitch: number; label: string }> = {
  iso: { yaw: 26, pitch: -24, label: '3D Iso' },
  side: { yaw: 0, pitch: -8, label: 'Profil' },
  back: { yaw: -22, pitch: -54, label: 'Dos' },
  top: { yaw: 0, pitch: -78, label: 'Dessus' },
}

function vAdd(a: Vec3, b: Vec3): Vec3 {
  return [a[0] + b[0], a[1] + b[1], a[2] + b[2]]
}
function vSub(a: Vec3, b: Vec3): Vec3 {
  return [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
}
function vScale(a: Vec3, s: number): Vec3 {
  return [a[0] * s, a[1] * s, a[2] * s]
}
function vLerp(a: Vec3, b: Vec3, t: number): Vec3 {
  return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t]
}
function vDot(a: Vec3, b: Vec3): number {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
}
function vCross(a: Vec3, b: Vec3): Vec3 {
  return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]
}
function vNorm(a: Vec3): Vec3 {
  const n = Math.hypot(a[0], a[1], a[2])
  return n > 1e-6 ? [a[0] / n, a[1] / n, a[2] / n] : [0, 1, 0]
}

function project3D(pt: Joint3D, yawDeg: number, pitchDeg: number): Vec3 {
  const yaw = (yawDeg * Math.PI) / 180
  const pitch = (pitchDeg * Math.PI) / 180
  const [x, y, z] = pt
  const cy = Math.cos(yaw)
  const sy = Math.sin(yaw)
  const cp = Math.cos(pitch)
  const sp = Math.sin(pitch)
  const x1 = x * cy + z * sy
  const z1 = -x * sy + z * cy
  const y2 = y * cp - z1 * sp
  const z2 = y * sp + z1 * cp
  return [x1, y2, z2]
}

/** Parse rgba(...) into [r,g,b] for directional 3D muscle shading gradients. */
function activationRgb(a: number): [number, number, number] {
  const c = Math.max(0, Math.min(1, a))
  if (c < 0.38) {
    const u = c / 0.38
    return [Math.round(68 + (14 - 68) * u), Math.round(96 + (165 - 96) * u), Math.round(124 + (178 - 124) * u)]
  }
  if (c < 0.68) {
    const u = (c - 0.38) / 0.3
    return [Math.round(14 + (234 - 14) * u), Math.round(165 + (138 - 165) * u), Math.round(178 + (18 - 178) * u)]
  }
  const u = (c - 0.68) / 0.32
  return [Math.round(234 + (239 - 234) * u), Math.round(138 + (35 - 138) * u), Math.round(18 + (60 - 18) * u)]
}

function shadeRgba(rgb: [number, number, number], factor: number, alpha: number): string {
  const r = Math.max(0, Math.min(255, Math.round(rgb[0] * factor)))
  const g = Math.max(0, Math.min(255, Math.round(rgb[1] * factor)))
  const b = Math.max(0, Math.min(255, Math.round(rgb[2] * factor)))
  return `rgba(${r},${g},${b},${alpha.toFixed(3)})`
}

function drawLimbShell(
  ctx: CanvasRenderingContext2D,
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  r1: number,
  r2: number,
  baseRgb: [number, number, number] = [30, 52, 70],
  alpha = 0.94,
) {
  const dx = x2 - x1
  const dy = y2 - y1
  const len = Math.hypot(dx, dy)
  if (len < 1.2) return
  const nx = -dy / len
  const ny = dx / len
  const mx = 0.5 * (x1 + x2)
  const my = 0.5 * (y1 + y2)
  const rMax = Math.max(r1, r2)
  const grad = ctx.createLinearGradient(mx - nx * rMax, my - ny * rMax, mx + nx * rMax, my + ny * rMax)
  grad.addColorStop(0, shadeRgba(baseRgb, 1.42, alpha))
  grad.addColorStop(0.45, shadeRgba(baseRgb, 1.0, alpha))
  grad.addColorStop(1, shadeRgba(baseRgb, 0.55, alpha))

  ctx.beginPath()
  ctx.moveTo(x1 + nx * r1, y1 + ny * r1)
  ctx.lineTo(x2 + nx * r2, y2 + ny * r2)
  ctx.arc(x2, y2, r2, Math.atan2(ny, nx), Math.atan2(-ny, -nx), true)
  ctx.lineTo(x1 - nx * r1, y1 - ny * r1)
  ctx.arc(x1, y1, r1, Math.atan2(-ny, -nx), Math.atan2(ny, nx), true)
  ctx.closePath()
  ctx.fillStyle = grad
  ctx.fill()
  ctx.strokeStyle = 'rgba(148,184,210,0.22)'
  ctx.lineWidth = 0.75
  ctx.stroke()
}

/** Draw a fusiform, tendon-tapered anatomical muscle belly with 3D lighting & longitudinal fiber striations. */
function drawFusiformBelly(
  ctx: CanvasRenderingContext2D,
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  bellyWidth: number,
  act: number,
  shade: number,
  alpha: number,
  striations: number,
  selected: boolean,
  inferred: boolean,
  curveBias = 0,
) {
  const dx = x2 - x1
  const dy = y2 - y1
  const len = Math.hypot(dx, dy)
  if (len < 2.2) return
  const ux = dx / len
  const uy = dy / len
  const nx = -uy
  const ny = ux
  const w = bellyWidth * (0.88 + 0.24 * act)
  const mx = 0.5 * (x1 + x2) + nx * curveBias
  const my = 0.5 * (y1 + y2) + ny * curveBias

  // Two quadratic Bezier sides forming a fusiform spindle (pinched at tendons, full across muscle belly)
  const c1x = x1 + ux * len * 0.44 + nx * (w + curveBias * 0.7)
  const c1y = y1 + uy * len * 0.44 + ny * (w + curveBias * 0.7)
  const c2x = x1 + ux * len * 0.44 - nx * (w - curveBias * 0.7)
  const c2y = y1 + uy * len * 0.44 - ny * (w - curveBias * 0.7)

  const rgb = activationRgb(act)
  const grad = ctx.createLinearGradient(mx - nx * w, my - ny * w, mx + nx * w, my + ny * w)
  grad.addColorStop(0, shadeRgba(rgb, 1.32 * shade, alpha))
  grad.addColorStop(0.5, shadeRgba(rgb, 1.0 * shade, alpha))
  grad.addColorStop(1, shadeRgba(rgb, 0.58 * shade, alpha))

  ctx.save()
  if (selected || act > 0.68) {
    ctx.shadowColor = activationColor(act, selected ? 0.72 : 0.42)
    ctx.shadowBlur = selected ? 11 : 6
  }
  ctx.beginPath()
  ctx.moveTo(x1, y1)
  ctx.quadraticCurveTo(c1x, c1y, x2, y2)
  ctx.quadraticCurveTo(c2x, c2y, x1, y1)
  ctx.closePath()
  ctx.fillStyle = grad
  ctx.fill()
  ctx.shadowBlur = 0

  // Delicate curved muscle fiber striations inside belly
  if (striations > 0 && w >= 2.6 && alpha > 0.28) {
    ctx.strokeStyle = `rgba(255,255,255,${(0.24 * alpha).toFixed(3)})`
    ctx.lineWidth = 0.7
    for (let i = 1; i <= striations; i++) {
      const f = (i / (striations + 1)) * 2 - 1 // -1..+1
      const cx = x1 + ux * len * 0.46 + nx * (f * w * 0.72 + curveBias * 0.65)
      const cy = y1 + uy * len * 0.46 + ny * (f * w * 0.72 + curveBias * 0.65)
      ctx.beginPath()
      ctx.moveTo(x1 + ux * len * 0.08, y1 + uy * len * 0.08)
      ctx.quadraticCurveTo(cx, cy, x2 - ux * len * 0.08, y2 - uy * len * 0.08)
      ctx.stroke()
    }
  }

  // Anatomical fascia outline (crisp gold-white when highlighted, subtle dashed when inferred)
  if (selected) {
    ctx.strokeStyle = 'rgba(255,255,255,0.95)'
    ctx.lineWidth = 1.5
    ctx.stroke()
  } else if (inferred) {
    ctx.setLineDash([2.5, 2.5])
    ctx.strokeStyle = `rgba(226,232,240,${(0.45 * alpha).toFixed(3)})`
    ctx.lineWidth = 0.8
    ctx.stroke()
  } else {
    ctx.strokeStyle = `rgba(15,23,42,${(0.42 * alpha).toFixed(3)})`
    ctx.lineWidth = 0.75
    ctx.stroke()
  }
  ctx.restore()
}

/** Draw a broad fan-shaped sheet muscle (Grand dorsal, Grand pectoral, Trapèze) with radiating fibers. */
function drawFanMuscle(
  ctx: CanvasRenderingContext2D,
  pts: [number, number][],
  apexIdx: number,
  act: number,
  shade: number,
  alpha: number,
  striations: number,
  selected: boolean,
) {
  if (pts.length < 3) return
  const rgb = activationRgb(act)
  const apex = pts[apexIdx]
  let cx = 0
  let cy = 0
  for (const p of pts) {
    cx += p[0]
    cy += p[1]
  }
  cx /= pts.length
  cy /= pts.length

  const grad = ctx.createLinearGradient(apex[0], apex[1], cx * 2 - apex[0], cy * 2 - apex[1])
  grad.addColorStop(0, shadeRgba(rgb, 1.28 * shade, alpha))
  grad.addColorStop(0.55, shadeRgba(rgb, 0.98 * shade, alpha))
  grad.addColorStop(1, shadeRgba(rgb, 0.62 * shade, alpha))

  ctx.save()
  if (selected || act > 0.68) {
    ctx.shadowColor = activationColor(act, selected ? 0.72 : 0.4)
    ctx.shadowBlur = selected ? 11 : 6
  }
  ctx.beginPath()
  ctx.moveTo(pts[0][0], pts[0][1])
  for (let i = 1; i < pts.length; i++) {
    const prev = pts[i - 1]
    const cur = pts[i]
    const next = pts[(i + 1) % pts.length]
    const mx = 0.5 * (cur[0] + next[0])
    const my = 0.5 * (cur[1] + next[1])
    if (i === 1) ctx.lineTo(0.5 * (prev[0] + cur[0]), 0.5 * (prev[1] + cur[1]))
    ctx.quadraticCurveTo(cur[0], cur[1], mx, my)
  }
  ctx.quadraticCurveTo(pts[0][0], pts[0][1], 0.5 * (pts[0][0] + pts[1][0]), 0.5 * (pts[0][1] + pts[1][1]))
  ctx.closePath()
  ctx.fillStyle = grad
  ctx.fill()
  ctx.shadowBlur = 0

  // Radiating fan striations from tendon insertion (apex) across the broad origin edge
  if (striations > 0 && alpha > 0.28) {
    const others = pts.filter((_, i) => i !== apexIdx)
    const pStart = others[0]
    const pEnd = others[others.length - 1]
    ctx.strokeStyle = `rgba(255,255,255,${(0.24 * alpha).toFixed(3)})`
    ctx.lineWidth = 0.72
    for (let i = 1; i <= striations; i++) {
      const f = i / (striations + 1)
      const tx = pStart[0] + (pEnd[0] - pStart[0]) * f
      const ty = pStart[1] + (pEnd[1] - pStart[1]) * f
      ctx.beginPath()
      ctx.moveTo(apex[0] + (tx - apex[0]) * 0.14, apex[1] + (ty - apex[1]) * 0.14)
      ctx.lineTo(apex[0] + (tx - apex[0]) * 0.88, apex[1] + (ty - apex[1]) * 0.88)
      ctx.stroke()
    }
  }

  ctx.strokeStyle = selected ? 'rgba(255,255,255,0.95)' : `rgba(15,23,42,${(0.42 * alpha).toFixed(3)})`
  ctx.lineWidth = selected ? 1.5 : 0.8
  ctx.stroke()
  ctx.restore()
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
  const [camPreset, setCamPreset] = useState<CamPreset>('iso')
  const [highlightedMuscle, setHighlightedMuscle] = useState<string | null>(null)
  const [isDragging3D, setIsDragging3D] = useState(false)
  const [show3DOnVideo, setShow3DOnVideo] = useState(true)

  // Imperative refs for zero-React-cascade 60 fps rendering
  const framesRef = useRef<LoopPoseFrame[]>(frames)
  const playingRef = useRef(playing)
  const speedRef = useRef(speed)
  const viewModeRef = useRef(viewMode)
  const show3DOnVideoRef = useRef(show3DOnVideo)
  const orbitRef = useRef<{ yaw: number; pitch: number }>({
    yaw: CAM_PRESETS.iso.yaw,
    pitch: CAM_PRESETS.iso.pitch,
  })
  const dragStartRef = useRef<{ x: number; y: number; yaw: number; pitch: number } | null>(null)
  const highlightedRef = useRef<string | null>(highlightedMuscle)
  const videoDimsRef = useRef(videoDims)
  const clipTimeRef = useRef(0)
  const mediaAnchorRef = useRef<{ mediaTime: number; perfNow: number } | null>(null)
  const onTimeSyncRef = useRef(onTimeSync)

  framesRef.current = frames
  playingRef.current = playing
  speedRef.current = speed
  viewModeRef.current = viewMode
  show3DOnVideoRef.current = show3DOnVideo
  highlightedRef.current = highlightedMuscle
  videoDimsRef.current = videoDims
  onTimeSyncRef.current = onTimeSync

  const selectCamPreset = useCallback((preset: Exclude<CamPreset, 'custom'>) => {
    setCamPreset(preset)
    orbitRef.current = { yaw: CAM_PRESETS[preset].yaw, pitch: CAM_PRESETS[preset].pitch }
  }, [])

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

  // Anchor exact video presentation timestamps via requestVideoFrameCallback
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

      if (!frame) return
      const vw = videoDimsRef.current.w || 960
      const vh = videoDimsRef.current.h || 682
      const mapPt = (pt: [number, number] | null): [number, number] | null => {
        if (!pt) return null
        const [mx, my] = !isStandalone && isFullVideo ? mapPointToVideo(pt, vw, vh, poolCrop) : pt
        return [mx * W, my * H]
      }

      // 1. Optional calibrated 3D->2D reprojected fitted swimmer overlay (emerald/gold verification layer!)
      if (show3DOnVideoRef.current && frame.points3d && frame.points3d.length >= 17) {
        const cyAnchor = frame.cy ?? (0.09 + 0.43 * frame.cx)
        const proj = project3DToVideo(frame.points3d, frame.cx, cyAnchor).map(mapPt)
        ctx.save()
        ctx.lineCap = 'round'
        ctx.globalAlpha = 0.86
        const bones3d: [number, number][] = [
          ...COCO_BONES,
          [9, 17], [10, 18], [15, 19], [16, 20],
        ]
        for (const [a, b] of bones3d) {
          const pa = proj[a]
          const pb = proj[b]
          if (!pa || !pb) continue
          ctx.strokeStyle = '#34d399'
          ctx.lineWidth = isStandalone ? 2.8 : 2.4
          ctx.beginPath()
          ctx.moveTo(pa[0], pa[1])
          ctx.lineTo(pb[0], pb[1])
          ctx.stroke()
        }
        if (proj[0]) {
          ctx.beginPath()
          ctx.arc(proj[0][0], proj[0][1], 4.5, 0, Math.PI * 2)
          ctx.strokeStyle = '#34d399'
          ctx.lineWidth = 1.6
          ctx.stroke()
        }
        ctx.restore()
      }

      // 2. Observed 2D SwimXYZ keypoints (cyan = left, orange = right)
      if (frame.conf !== undefined && frame.conf < 0.34) return
      const mapped = frame.points.map(mapPt)
      const alpha = frame.conf !== undefined ? Math.max(0.45, Math.min(1, frame.conf * 1.35)) : 0.92
      ctx.globalAlpha = show3DOnVideoRef.current ? alpha * 0.65 : alpha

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
        ctx.lineWidth = isStandalone ? 2.6 : 2.1
        ctx.beginPath()
        ctx.moveTo(pa[0], pa[1])
        ctx.lineTo(pb[0], pb[1])
        ctx.stroke()
      }
      for (let i = 0; i < mapped.length; i++) {
        const pt = mapped[i]
        if (!pt) continue
        ctx.fillStyle = LEFT_JOINTS.has(i) ? '#38bdf8' : RIGHT_JOINTS.has(i) ? '#fb923c' : '#fde047'
        ctx.beginPath()
        ctx.arc(pt[0], pt[1], i === 0 ? 3.8 : 2.8, 0, Math.PI * 2)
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

    // Deep underwater anatomical stage backdrop
    const bg = ctx.createRadialGradient(W * 0.5, H * 0.44, 14, W * 0.5, H * 0.5, Math.max(W, H) * 0.68)
    bg.addColorStop(0, '#0e2c40')
    bg.addColorStop(0.65, '#081b2a')
    bg.addColorStop(1, '#04101a')
    ctx.fillStyle = bg
    ctx.fillRect(0, 0, W, H)

    const pts3 = frame?.points3d
    if (!pts3 || pts3.length < 17) {
      ctx.fillStyle = 'rgba(203,213,225,0.65)'
      ctx.font = '12px system-ui, sans-serif'
      ctx.textAlign = 'center'
      ctx.fillText('En attente du modèle 3D…', W * 0.5, H * 0.5)
      return
    }

    const { yaw, pitch } = orbitRef.current
    // Rock-steady anatomical torso midpoint (avoids camera jitter when arms/legs extend!)
    const rawMidSh = vLerp(pts3[5] as Vec3, pts3[6] as Vec3, 0.5)
    const rawMidHip = vLerp(pts3[11] as Vec3, pts3[12] as Vec3, 0.5)
    const bodyCenter: Vec3 = vLerp(rawMidHip, rawMidSh, 0.42)
    const scale = Math.min(W * 0.37, H * 0.41)
    const cx = W * 0.5
    const cy = H * 0.51

    const toScreen = (p3: Vec3): Vec3 => {
      const pr = project3D(vSub(p3, bodyCenter), yaw, pitch)
      return [cx + pr[0] * scale, cy + pr[1] * scale, pr[2]]
    }

    // 3D perspective waterline grid plane at y = -0.16 m with gentle swim-flow drift!
    const waterY = -0.16
    const flowPhase = (((frame?.cx ?? 0.5) * 7.4) % 0.5 + 0.5) % 0.5
    ctx.save()
    ctx.strokeStyle = 'rgba(125,211,252,0.11)'
    ctx.lineWidth = 0.85
    for (const zGrid of [-0.6, -0.3, 0, 0.3, 0.6]) {
      const a = toScreen([bodyCenter[0] - 1.2, waterY, zGrid])
      const b = toScreen([bodyCenter[0] + 1.2, waterY, zGrid])
      ctx.beginPath()
      ctx.moveTo(a[0], a[1])
      ctx.lineTo(b[0], b[1])
      ctx.stroke()
    }
    for (let k = -2; k <= 3; k++) {
      const xOff = k * 0.5 - flowPhase
      if (xOff < -1.2 || xOff > 1.2) continue
      const a = toScreen([bodyCenter[0] + xOff, waterY, -0.6])
      const b = toScreen([bodyCenter[0] + xOff, waterY, 0.6])
      ctx.beginPath()
      ctx.moveTo(a[0], a[1])
      ctx.lineTo(b[0], b[1])
      ctx.stroke()
    }
    ctx.restore()

    // Extract 21 anatomical 3D joints (17 COCO + hands 17,18 + feet 19,20 with fallback)
    const j = (idx: number): Vec3 => pts3[idx] as Vec3
    const lSh = j(5)
    const rSh = j(6)
    const lEl = j(7)
    const rEl = j(8)
    const lWr = j(9)
    const rWr = j(10)
    const lHip = j(11)
    const rHip = j(12)
    const lKn = j(13)
    const rKn = j(14)
    const lAk = j(15)
    const rAk = j(16)
    const lHand: Vec3 = pts3.length >= 19 ? j(17) : vAdd(lWr, vScale(vNorm(vSub(lWr, lEl)), 0.18))
    const rHand: Vec3 = pts3.length >= 19 ? j(18) : vAdd(rWr, vScale(vNorm(vSub(rWr, rEl)), 0.18))
    const lFoot: Vec3 = pts3.length >= 21 ? j(19) : vAdd(lAk, vScale(vNorm(vSub(lAk, lKn)), 0.22))
    const rFoot: Vec3 = pts3.length >= 21 ? j(20) : vAdd(rAk, vScale(vNorm(vSub(rAk, rKn)), 0.22))

    // Exact live swimmer torso orthonormal frame (pelvis -> shoulders, left -> right, ventral = chest/belly, dorsal = back)
    const midSh = vLerp(lSh, rSh, 0.5)
    const midHip = vLerp(lHip, rHip, 0.5)
    const tUp = vNorm(vSub(midSh, midHip))
    const tRight = vNorm(vSub(rSh, lSh))
    const tVentral = vNorm(vCross(tRight, tUp)) // always points out the CHEST/BELLY!
    const tDorsal = vScale(tVentral, -1) // always points out the BACK!
    const neck = vAdd(midSh, vScale(tUp, 0.085))
    const headCenter = vAdd(neck, vAdd(vScale(tUp, 0.115), vScale(tVentral, 0.01)))

    // Helper for bilateral muscle activations from 20-channel musclesLR (fallback to 10-channel muscles)
    const m10 = frame?.muscles ?? []
    const mLR = frame?.musclesLR
    const actLR = (lrIdx: number, m10Idx: number): number => {
      if (mLR && mLR.length >= 20) return mLR[lrIdx]
      return m10[m10Idx] ?? 0.15
    }

    const selId = highlightedRef.current
    const px = (meters: number) => meters * scale

    // View-space light direction for subtle 3D directional muscle shading
    const lightView: Vec3 = vNorm([-0.38, -0.58, 0.72])
    const surfaceShade = (worldNormal: Vec3): number => {
      const nView = vNorm(project3D(worldNormal, yaw, pitch))
      const ndl = Math.max(-1, Math.min(1, vDot(nView, lightView)))
      return 0.74 + 0.36 * Math.max(0, ndl)
    }

    type DrawItem = { z: number; draw: () => void }
    const items: DrawItem[] = []

    const pushShell = (a3: Vec3, b3: Vec3, r1m: number, r2m: number, rgb: [number, number, number] = [30, 52, 70], zBias = 0) => {
      const sa = toScreen(a3)
      const sb = toScreen(b3)
      items.push({
        z: 0.5 * (sa[2] + sb[2]) + zBias,
        draw: () => drawLimbShell(ctx, sa[0], sa[1], sb[0], sb[1], px(r1m), px(r2m), rgb, 0.94),
      })
    }

    const pushBelly = (
      a3: Vec3,
      b3: Vec3,
      widthM: number,
      act: number,
      groupId: string,
      worldNormal: Vec3,
      striations = 3,
      inferred = false,
      curveBiasM = 0,
      zBias = 0.018,
    ) => {
      const sa = toScreen(a3)
      const sb = toScreen(b3)
      const isSelected = selId === groupId
      const alpha = selId ? (isSelected ? 0.98 : 0.16) : inferred ? 0.74 : 0.92
      const shade = surfaceShade(worldNormal)
      items.push({
        z: 0.5 * (sa[2] + sb[2]) + zBias + (isSelected ? 0.06 : 0),
        draw: () =>
          drawFusiformBelly(
            ctx,
            sa[0],
            sa[1],
            sb[0],
            sb[1],
            px(widthM),
            act,
            shade,
            alpha,
            striations,
            isSelected,
            inferred,
            px(curveBiasM),
          ),
      })
    }

    const pushFan = (
      pts3d: Vec3[],
      apexIdx: number,
      act: number,
      groupId: string,
      worldNormal: Vec3,
      striations = 4,
      zBias = 0.02,
    ) => {
      const sp = pts3d.map(toScreen)
      const zMean = sp.reduce((acc, p) => acc + p[2], 0) / sp.length
      const isSelected = selId === groupId
      const alpha = selId ? (isSelected ? 0.98 : 0.16) : 0.91
      const shade = surfaceShade(worldNormal)
      items.push({
        z: zMean + zBias + (isSelected ? 0.06 : 0),
        draw: () =>
          drawFanMuscle(
            ctx,
            sp.map(p => [p[0], p[1]] as [number, number]),
            apexIdx,
            act,
            shade,
            alpha,
            striations,
            isSelected,
          ),
      })
    }

    // =========================================================================
    // 1. SCULPTED ATHLETIC SWIMMER BASE BODY (V-tapered torso, swim briefs, head + cap + goggles, limbs, paddles, feet)
    // =========================================================================
    const ribL = vAdd(vLerp(lHip, lSh, 0.56), vScale(tRight, 0.025))
    const ribR = vAdd(vLerp(rHip, rSh, 0.56), vScale(tRight, -0.025))
    const waistL = vAdd(vLerp(lHip, lSh, 0.24), vScale(tRight, 0.015))
    const waistR = vAdd(vLerp(rHip, rSh, 0.24), vScale(tRight, -0.015))

    // Torso anatomical core polygon (ribcage + waist + pelvis)
    const torsoPoly3d: Vec3[] = [
      vAdd(lSh, vScale(tUp, 0.015)),
      vAdd(rSh, vScale(tUp, 0.015)),
      ribR,
      waistR,
      vAdd(rHip, vScale(tUp, -0.03)),
      vAdd(lHip, vScale(tUp, -0.03)),
      waistL,
      ribL,
    ]
    const torsoSp = torsoPoly3d.map(toScreen)
    const torsoZ = torsoSp.reduce((acc, p) => acc + p[2], 0) / torsoSp.length
    items.push({
      z: torsoZ - 0.025,
      draw: () => {
        ctx.beginPath()
        ctx.moveTo(torsoSp[0][0], torsoSp[0][1])
        for (let i = 1; i < torsoSp.length; i++) ctx.lineTo(torsoSp[i][0], torsoSp[i][1])
        ctx.closePath()
        const g = ctx.createLinearGradient(torsoSp[0][0], torsoSp[0][1], torsoSp[4][0], torsoSp[4][1])
        g.addColorStop(0, 'rgba(38,65,88,0.95)')
        g.addColorStop(0.55, 'rgba(25,45,62,0.95)')
        g.addColorStop(1, 'rgba(18,34,48,0.96)')
        ctx.fillStyle = g
        ctx.fill()
        ctx.strokeStyle = 'rgba(148,184,210,0.28)'
        ctx.lineWidth = 1
        ctx.stroke()
      },
    })

    // Swim jammer / briefs band around pelvis so the swimmer silhouette is unmistakable
    const briefPoly3d: Vec3[] = [
      vAdd(lHip, vScale(tUp, 0.06)),
      vAdd(rHip, vScale(tUp, 0.06)),
      vAdd(vLerp(rHip, rKn, 0.26), vScale(tRight, 0.02)),
      vLerp(midHip, vLerp(lKn, rKn, 0.5), 0.16),
      vAdd(vLerp(lHip, lKn, 0.26), vScale(tRight, -0.02)),
    ]
    const briefSp = briefPoly3d.map(toScreen)
    items.push({
      z: briefSp.reduce((acc, p) => acc + p[2], 0) / briefSp.length - 0.006,
      draw: () => {
        ctx.beginPath()
        ctx.moveTo(briefSp[0][0], briefSp[0][1])
        for (let i = 1; i < briefSp.length; i++) ctx.lineTo(briefSp[i][0], briefSp[i][1])
        ctx.closePath()
        ctx.fillStyle = 'rgba(12,24,38,0.92)'
        ctx.fill()
        ctx.strokeStyle = 'rgba(56,189,248,0.34)'
        ctx.lineWidth = 0.9
        ctx.stroke()
      },
    })

    // Neck + sculpted head + dark swim cap + cyan goggles (only drawn when ventral face points toward camera!)
    pushShell(midSh, neck, 0.068, 0.056, [34, 58, 78], -0.01)
    const headSp = toScreen(headCenter)
    const capTopSp = toScreen(vAdd(headCenter, vScale(tDorsal, 0.032)))
    const ventralFacingZ = project3D(tVentral, yaw, pitch)[2]
    const goggleL = toScreen(vAdd(headCenter, vAdd(vScale(tVentral, 0.082), vAdd(vScale(tRight, -0.042), vScale(tUp, 0.012)))))
    const goggleR = toScreen(vAdd(headCenter, vAdd(vScale(tVentral, 0.082), vAdd(vScale(tRight, 0.042), vScale(tUp, 0.012)))))
    items.push({
      z: headSp[2] + 0.01,
      draw: () => {
        const hr = px(0.098)
        const hg = ctx.createRadialGradient(headSp[0] - hr * 0.28, headSp[1] - hr * 0.28, hr * 0.1, headSp[0], headSp[1], hr)
        hg.addColorStop(0, '#446885')
        hg.addColorStop(0.65, '#243c50')
        hg.addColorStop(1, '#12212f')
        ctx.beginPath()
        ctx.arc(headSp[0], headSp[1], hr, 0, Math.PI * 2)
        ctx.fillStyle = hg
        ctx.fill()
        // Sleek dark obsidian swim cap on crown/back of head
        ctx.beginPath()
        ctx.arc(capTopSp[0], capTopSp[1], hr * 0.9, 0, Math.PI * 2)
        ctx.fillStyle = 'rgba(13,22,34,0.92)'
        ctx.fill()
        ctx.strokeStyle = 'rgba(148,184,210,0.38)'
        ctx.lineWidth = 0.9
        ctx.stroke()
        // Swim goggles lenses only visible when viewing the ventral face side (never through the back of the cap!)
        if (ventralFacingZ > 0.12) {
          ctx.fillStyle = 'rgba(56,189,248,0.88)'
          ctx.strokeStyle = 'rgba(248,250,252,0.8)'
          ctx.lineWidth = 0.85
          for (const gPt of [goggleL, goggleR]) {
            ctx.beginPath()
            ctx.arc(gPt[0], gPt[1], hr * 0.23, 0, Math.PI * 2)
            ctx.fill()
            ctx.stroke()
          }
        }
      },
    })

    // Slim anatomical base limb cores (muscles themselves sculpt the true athletic silhouette!)
    pushShell(lSh, lEl, 0.044, 0.034, [24, 42, 58])
    pushShell(rSh, rEl, 0.044, 0.034, [24, 42, 58])
    pushShell(lEl, lWr, 0.035, 0.025, [24, 42, 58])
    pushShell(rEl, rWr, 0.035, 0.025, [24, 42, 58])
    pushShell(lWr, lHand, 0.029, 0.02, [40, 66, 88], 0.005)
    pushShell(rWr, rHand, 0.029, 0.02, [40, 66, 88], 0.005)
    pushShell(lHip, lKn, 0.06, 0.044, [24, 42, 58])
    pushShell(rHip, rKn, 0.06, 0.044, [24, 42, 58])
    pushShell(lKn, lAk, 0.042, 0.026, [24, 42, 58])
    pushShell(rKn, rAk, 0.042, 0.026, [24, 42, 58])
    pushShell(lAk, lFoot, 0.029, 0.017, [40, 66, 88], 0.005)
    pushShell(rAk, rFoot, 0.029, 0.017, [40, 66, 88], 0.005)

    // =========================================================================
    // 2. 38 ANATOMICALLY SCULPTED MULTI-HEAD BILATERAL 3D MUSCLES (SWUM + OPENSIM QP)
    // =========================================================================

    // --- BACK / DORSAL MUSCLES (clean non-overlapping layering along +tDorsal) ---
    const latL = actLR(0, 0)
    const latR = actLR(1, 0)
    const deltL = actLR(4, 2)
    const deltR = actLR(5, 2)
    const spineC7 = vAdd(neck, vScale(tDorsal, 0.052))
    const spineT6 = vAdd(vLerp(midHip, midSh, 0.66), vScale(tDorsal, 0.072))
    const spineT11 = vAdd(vLerp(midHip, midSh, 0.36), vScale(tDorsal, 0.066))
    const spineL4 = vAdd(vLerp(midHip, midSh, 0.12), vScale(tDorsal, 0.058))

    // 1-2. Grand dorsal G & D (sweeping V-taper wings below scapulae: axilla/humerus -> lateral back -> lumbar fascia)
    const lLatApex = vAdd(vLerp(lSh, lEl, 0.2), vAdd(vScale(tDorsal, 0.044), vScale(tUp, -0.04)))
    const rLatApex = vAdd(vLerp(rSh, rEl, 0.2), vAdd(vScale(tDorsal, 0.044), vScale(tUp, -0.04)))
    pushFan(
      [
        lLatApex,
        vAdd(spineT6, vScale(tRight, -0.016)),
        vAdd(spineT11, vScale(tRight, -0.014)),
        vAdd(spineL4, vScale(tRight, -0.018)),
        vAdd(waistL, vScale(tDorsal, 0.036)),
        vAdd(ribL, vAdd(vScale(tDorsal, 0.032), vScale(tRight, -0.02))),
      ],
      0,
      latL,
      'latissimus_dorsi',
      vNorm(vAdd(tDorsal, vScale(tRight, -0.32))),
      5,
      0.02,
    )
    pushFan(
      [
        rLatApex,
        vAdd(ribR, vAdd(vScale(tDorsal, 0.032), vScale(tRight, 0.02))),
        vAdd(waistR, vScale(tDorsal, 0.036)),
        vAdd(spineL4, vScale(tRight, 0.018)),
        vAdd(spineT11, vScale(tRight, 0.014)),
        vAdd(spineT6, vScale(tRight, 0.016)),
      ],
      0,
      latR,
      'latissimus_dorsi',
      vNorm(vAdd(tDorsal, vScale(tRight, 0.32))),
      5,
      0.02,
    )

    // 3-4. Trapèze (sleek upper-back diamond hood strictly ABOVE scapular line — zero overlap with Lats!)
    pushFan(
      [
        vAdd(lSh, vAdd(vScale(tDorsal, 0.046), vScale(tUp, 0.012))),
        vAdd(spineC7, vScale(tRight, -0.008)),
        vAdd(spineT6, vScale(tRight, -0.01)),
        vAdd(vLerp(lSh, midSh, 0.35), vAdd(vScale(tDorsal, 0.064), vScale(tUp, -0.08))),
      ],
      0,
      0.68 * deltL + 0.32 * latL,
      'deltoids',
      tDorsal,
      3,
      0.026,
    )
    pushFan(
      [
        vAdd(rSh, vAdd(vScale(tDorsal, 0.046), vScale(tUp, 0.012))),
        vAdd(vLerp(rSh, midSh, 0.35), vAdd(vScale(tDorsal, 0.064), vScale(tUp, -0.08))),
        vAdd(spineT6, vScale(tRight, 0.01)),
        vAdd(spineC7, vScale(tRight, 0.008)),
      ],
      0,
      0.68 * deltR + 0.32 * latR,
      'deltoids',
      tDorsal,
      3,
      0.026,
    )

    // 5-6. Érecteurs du rachis G & D (twin paraspinal lumbar columns flanking lower spine)
    const erectorAct = actLR(13, 6)
    for (const sSign of [-1, 1]) {
      pushBelly(
        vAdd(spineT11, vScale(tRight, sSign * 0.034)),
        vAdd(midHip, vAdd(vScale(tDorsal, 0.06), vScale(tRight, sSign * 0.032))),
        0.029,
        erectorAct,
        'rectus_abdominis',
        tDorsal,
        2,
        true,
        0,
        0.026,
      )
    }

    // --- ANTERIOR CHEST & CORE MUSCLES (sculpted plates along +tVentral) ---
    const pecL = actLR(2, 1)
    const pecR = actLR(3, 1)
    const sternTop = vAdd(vLerp(midHip, midSh, 0.91), vScale(tVentral, 0.072))
    const sternMid = vAdd(vLerp(midHip, midSh, 0.76), vScale(tVentral, 0.082))
    const sternBot = vAdd(vLerp(midHip, midSh, 0.61), vScale(tVentral, 0.084))

    // 7-8. Grand pectoral G & D (full anatomical clavicular + sternal chest plates meeting at sternum!)
    pushFan(
      [
        vAdd(vLerp(lSh, lEl, 0.22), vScale(tVentral, 0.044)),
        vAdd(vLerp(lSh, midSh, 0.22), vAdd(vScale(tVentral, 0.07), vScale(tUp, 0.01))),
        vAdd(sternTop, vScale(tRight, -0.01)),
        vAdd(sternMid, vScale(tRight, -0.009)),
        vAdd(sternBot, vScale(tRight, -0.01)),
        vAdd(vLerp(lHip, lSh, 0.61), vAdd(vScale(tVentral, 0.072), vScale(tRight, 0.01))),
      ],
      0,
      pecL,
      'pectoralis_major',
      vNorm(vAdd(tVentral, vScale(tRight, -0.18))),
      4,
      0.026,
    )
    pushFan(
      [
        vAdd(vLerp(rSh, rEl, 0.22), vScale(tVentral, 0.044)),
        vAdd(vLerp(rHip, rSh, 0.61), vAdd(vScale(tVentral, 0.072), vScale(tRight, -0.01))),
        vAdd(sternBot, vScale(tRight, 0.01)),
        vAdd(sternMid, vScale(tRight, 0.009)),
        vAdd(sternTop, vScale(tRight, 0.01)),
        vAdd(vLerp(rSh, midSh, 0.22), vAdd(vScale(tVentral, 0.07), vScale(tUp, 0.01))),
      ],
      0,
      pecR,
      'pectoralis_major',
      vNorm(vAdd(tVentral, vScale(tRight, 0.18))),
      4,
      0.026,
    )

    // 9-14. Grand droit de l'abdomen (cohesive paired segmented rectus columns meeting at linea alba!)
    const absAct = actLR(12, 6)
    const absTiers: [number, number, number][] = [
      [0.59, 0.45, 0.05],
      [0.44, 0.29, 0.048],
      [0.28, 0.11, 0.044],
    ]
    for (const [fTop, fBot, halfW] of absTiers) {
      for (const sSign of [-1, 1]) {
        const inner = sSign * 0.009
        const outer = sSign * (0.009 + halfW)
        const cTop = vAdd(vLerp(midHip, midSh, fTop), vScale(tVentral, 0.08))
        const cBot = vAdd(vLerp(midHip, midSh, fBot), vScale(tVentral, 0.076))
        pushFan(
          [
            vAdd(cTop, vScale(tRight, inner)),
            vAdd(cTop, vScale(tRight, outer)),
            vAdd(cBot, vScale(tRight, outer * 0.94)),
            vAdd(cBot, vScale(tRight, inner)),
          ],
          0,
          absAct,
          'rectus_abdominis',
          tVentral,
          1,
          0.024,
        )
      }
    }

    // 15-16. Obliques externes G & D (sculpted diagonal waist plates from lower ribs -> iliac crest)
    const obliqL = actLR(10, 5)
    const obliqR = actLR(11, 5)
    for (const [sSign, obAct, ribPt, hipPt] of [
      [-1, obliqL, ribL, lHip] as const,
      [1, obliqR, ribR, rHip] as const,
    ]) {
      pushFan(
        [
          vAdd(ribPt, vAdd(vScale(tVentral, 0.042), vScale(tRight, sSign * 0.015))),
          vAdd(vLerp(midHip, midSh, 0.56), vAdd(vScale(tVentral, 0.072), vScale(tRight, sSign * 0.068))),
          vAdd(vLerp(midHip, midSh, 0.22), vAdd(vScale(tVentral, 0.066), vScale(tRight, sSign * 0.062))),
          vAdd(hipPt, vAdd(vScale(tVentral, 0.036), vScale(tUp, 0.03))),
        ],
        0,
        obAct,
        'obliques_core',
        vNorm(vAdd(tVentral, vScale(tRight, sSign * 0.85))),
        3,
        0.023,
      )
    }

    // --- SHOULDERS & ARMS (3-head Deltoid cap + Biceps + 2-head Triceps horseshoe + Forearms) ---
    const triL = actLR(6, 3)
    const triR = actLR(7, 3)
    const bicL = actLR(8, 4)
    const bicR = actLR(9, 4)

    const addArmMuscles = (
      sh: Vec3,
      el: Vec3,
      wr: Vec3,
      sideSign: number,
      dAct: number,
      bAct: number,
      tAct: number,
    ) => {
      const uaDir = vNorm(vSub(el, sh))
      const faDir = vNorm(vSub(wr, el))
      let bend = vSub(faDir, vScale(uaDir, vDot(faDir, uaDir)))
      if (Math.hypot(bend[0], bend[1], bend[2]) < 0.14) {
        bend = vSub(tVentral, vScale(uaDir, vDot(tVentral, uaDir)))
      }
      const armAnt = vNorm(bend)
      const armPost = vScale(armAnt, -1)
      const armLat = vNorm(vSub(vScale(tRight, sideSign), vScale(uaDir, vDot(vScale(tRight, sideSign), uaDir))))

      // 17-20. Deltoid 2-part wrapping shoulder cap (anterior-lateral + posterior-lateral wrapping acromion!)
      const delTop = vAdd(sh, vAdd(vScale(tUp, 0.032), vScale(armLat, 0.024)))
      const delIns = vAdd(vLerp(sh, el, 0.44), vScale(armLat, 0.018))
      pushFan(
        [
          delIns,
          vAdd(delTop, vScale(armAnt, 0.034)),
          vAdd(delTop, vScale(armLat, 0.026)),
          vAdd(delTop, vScale(armPost, 0.034)),
        ],
        0,
        dAct,
        'deltoids',
        vNorm(vAdd(armLat, vScale(tDorsal, 0.35))),
        4,
        0.03,
      )
      // 21-22. Biceps brachial (full sculpted anterior upper-arm belly)
      pushBelly(
        vAdd(vLerp(sh, el, 0.18), vScale(armAnt, 0.026)),
        vAdd(vLerp(sh, el, 0.88), vScale(armAnt, 0.02)),
        0.044,
        bAct,
        'biceps',
        armAnt,
        3,
        false,
        0,
        0.025,
      )
      // 23-26. Triceps brachial (2 heads: lateral + long head horseshoe along posterior humerus!)
      pushBelly(
        vAdd(vLerp(sh, el, 0.16), vAdd(vScale(armPost, 0.028), vScale(armLat, 0.016))),
        vAdd(vLerp(sh, el, 0.88), vScale(armPost, 0.02)),
        0.036,
        tAct,
        'triceps',
        vNorm(vAdd(armPost, vScale(armLat, 0.45))),
        2,
        false,
        0,
        0.025,
      )
      pushBelly(
        vAdd(vLerp(sh, el, 0.12), vAdd(vScale(armPost, 0.028), vScale(armLat, -0.014))),
        vAdd(vLerp(sh, el, 0.86), vScale(armPost, 0.018)),
        0.034,
        tAct * 0.94,
        'triceps',
        vNorm(vAdd(armPost, vScale(armLat, -0.35))),
        2,
        false,
        0,
        0.024,
      )
      // 27-28. Forearm brachioradialis/flexor belly tapering cleanly into slender wrist tendons
      pushBelly(
        vAdd(vLerp(el, wr, 0.04), vScale(armAnt, 0.014)),
        vAdd(vLerp(el, wr, 0.72), vScale(armAnt, 0.008)),
        0.035,
        0.55 * tAct + 0.45 * bAct,
        'triceps',
        armAnt,
        2,
        false,
        0,
        0.022,
      )
    }
    addArmMuscles(lSh, lEl, lWr, -1, deltL, bicL, triL)
    addArmMuscles(rSh, rEl, rWr, 1, deltR, bicR, triR)

    // --- HIPS, THIGHS & CALVES (Glute fan + 2-head Quads + Hamstrings + Twin-head Diamond Calves) ---
    const quadL = actLR(14, 7)
    const quadR = actLR(15, 7)
    const gluteL = actLR(16, 8)
    const gluteR = actLR(17, 8)
    const calfL = actLR(18, 9)
    const calfR = actLR(19, 9)

    const addLegMuscles = (
      hip: Vec3,
      kn: Vec3,
      ak: Vec3,
      sideSign: number,
      qAct: number,
      gAct: number,
      cAct: number,
    ) => {
      const thDir = vNorm(vSub(kn, hip))
      const legAnt = vNorm(vSub(tVentral, vScale(thDir, vDot(tVentral, thDir))))
      const legPost = vScale(legAnt, -1)
      const legLat = vNorm(vSub(vScale(tRight, sideSign), vScale(thDir, vDot(vScale(tRight, sideSign), thDir))))

      // 29-30. Grand fessier (convex rounded anatomical gluteal plate framing posterior pelvis!)
      const glOuter = vAdd(vLerp(hip, kn, 0.12), vAdd(vScale(legPost, 0.054), vScale(legLat, 0.042)))
      const glUpLat = vAdd(hip, vAdd(vScale(tDorsal, 0.056), vAdd(vScale(tUp, 0.052), vScale(legLat, 0.03))))
      const glUpMed = vAdd(midHip, vAdd(vScale(tDorsal, 0.062), vAdd(vScale(tUp, 0.054), vScale(tRight, sideSign * 0.014))))
      const glLowMed = vAdd(midHip, vAdd(vScale(tDorsal, 0.06), vAdd(vScale(tUp, -0.068), vScale(tRight, sideSign * 0.014))))
      const glLowLat = vAdd(vLerp(hip, kn, 0.24), vAdd(vScale(legPost, 0.056), vScale(legLat, 0.018)))
      pushFan(
        sideSign < 0 ? [glOuter, glUpLat, glUpMed, glLowMed, glLowLat] : [glOuter, glLowLat, glLowMed, glUpMed, glUpLat],
        0,
        gAct,
        'glutes_hamstrings',
        vNorm(vAdd(tDorsal, vScale(legLat, 0.25))),
        3,
        0.026,
      )
      // 31-34. Quadriceps (2 distinct heads: central Rectus Femoris + sweeping outer Vastus Lateralis!)
      pushBelly(
        vAdd(vLerp(hip, kn, 0.08), vScale(legAnt, 0.048)),
        vAdd(vLerp(hip, kn, 0.88), vScale(legAnt, 0.034)),
        0.052,
        qAct,
        'quadriceps',
        legAnt,
        3,
        false,
        0,
        0.025,
      )
      pushBelly(
        vAdd(vLerp(hip, kn, 0.14), vAdd(vScale(legAnt, 0.024), vScale(legLat, 0.044))),
        vAdd(vLerp(hip, kn, 0.86), vAdd(vScale(legAnt, 0.018), vScale(legLat, 0.032))),
        0.046,
        qAct * 0.94,
        'quadriceps',
        vNorm(vAdd(legAnt, vScale(legLat, 0.75))),
        2,
        false,
        0,
        0.024,
      )
      // 35-36. Ischio-jambiers (full sculpted posterior thigh hamstring sweep)
      pushBelly(
        vAdd(vLerp(hip, kn, 0.18), vScale(legPost, 0.046)),
        vAdd(vLerp(hip, kn, 0.9), vScale(legPost, 0.032)),
        0.058,
        gAct * 0.92,
        'glutes_hamstrings',
        legPost,
        3,
        false,
        0,
        0.024,
      )
      // 37-40. Gastrocnémiens / Mollets (twin-head medial + lateral diamond calf -> slender Achilles tendon!)
      pushBelly(
        vAdd(vLerp(kn, ak, 0.06), vAdd(vScale(legPost, 0.03), vScale(legLat, -0.016))),
        vAdd(vLerp(kn, ak, 0.64), vScale(legPost, 0.022)),
        0.034,
        cAct,
        'calves',
        vNorm(vAdd(legPost, vScale(legLat, -0.35))),
        2,
        true,
        0,
        0.023,
      )
      pushBelly(
        vAdd(vLerp(kn, ak, 0.08), vAdd(vScale(legPost, 0.03), vScale(legLat, 0.018))),
        vAdd(vLerp(kn, ak, 0.6), vScale(legPost, 0.022)),
        0.032,
        cAct * 0.95,
        'calves',
        vNorm(vAdd(legPost, vScale(legLat, 0.35))),
        2,
        true,
        0,
        0.023,
      )
    }
    addLegMuscles(lHip, lKn, lAk, -1, quadL, gluteL, calfL)
    addLegMuscles(rHip, rKn, rAk, 1, quadR, gluteR, calfR)

    // Painter's depth sort: farthest first -> closest last!
    items.sort((a, b) => a.z - b.z)
    for (const it of items) it.draw()

    // Compact stage HUD header (top-left) + non-overlapping orbit hint (top-right)
    ctx.fillStyle = 'rgba(248,250,252,0.84)'
    ctx.font = '600 10.5px ui-monospace, monospace'
    ctx.textAlign = 'left'
    if (selId) {
      const meta = MUSCLE_META.find(m => m.id === selId)
      if (meta) {
        const lVal = Math.round(actLR(meta.lrIdx[0], MUSCLE_META.indexOf(meta)) * 100)
        const rVal = Math.round(actLR(meta.lrIdx[1], MUSCLE_META.indexOf(meta)) * 100)
        const tag = meta.id === 'rectus_abdominis' ? `Ab ${lVal}% · Do ${rVal}%` : `G ${lVal}% · D ${rVal}%`
        ctx.fillText(meta.label, 10, 17)
        ctx.fillStyle = 'rgba(125,211,252,0.9)'
        ctx.font = '600 10px ui-monospace, monospace'
        ctx.fillText(tag, 10, 30)
      }
    } else {
      ctx.fillText('Anatomie 3D · G/D', 10, 17)
    }
    ctx.fillStyle = 'rgba(148,184,210,0.72)'
    ctx.font = '10px ui-monospace, monospace'
    ctx.textAlign = 'right'
    ctx.fillText('↻ 360°', W - 10, 17)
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

      if (overlayCanvasRef.current && viewModeRef.current === 'video') {
        const frame2d = nearestByT(fs, tVideoExact)
        draw2DOverlay(overlayCanvasRef.current, frame2d, false, trailRef.current)
      }
      if (lane2dCanvasRef.current && viewModeRef.current === 'dual') {
        const frameSmooth = interpolatePoseFrame(fs, tSmooth)
        draw2DOverlay(lane2dCanvasRef.current, frameSmooth, true, trailRef.current)
      }
      if (body3dCanvasRef.current) {
        const frame3d = interpolatePoseFrame(fs, tSmooth)
        draw3DMannequin(body3dCanvasRef.current, frame3d)
      }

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

  function handleOrbitPointerDown(e: React.PointerEvent<HTMLCanvasElement>) {
    e.currentTarget.setPointerCapture(e.pointerId)
    dragStartRef.current = {
      x: e.clientX,
      y: e.clientY,
      yaw: orbitRef.current.yaw,
      pitch: orbitRef.current.pitch,
    }
    setIsDragging3D(true)
  }

  function handleOrbitPointerMove(e: React.PointerEvent<HTMLCanvasElement>) {
    const start = dragStartRef.current
    if (!start) return
    const dx = e.clientX - start.x
    const dy = e.clientY - start.y
    const nextYaw = ((start.yaw + dx * 0.65 + 540) % 360) - 180
    const nextPitch = Math.max(-88, Math.min(88, start.pitch + dy * 0.55))
    orbitRef.current = { yaw: nextYaw, pitch: nextPitch }
    if (camPreset !== 'custom') setCamPreset('custom')
  }

  function handleOrbitPointerUp(e: React.PointerEvent<HTMLCanvasElement>) {
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId)
    }
    dragStartRef.current = null
    setIsDragging3D(false)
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
          <button
            type="button"
            className={show3DOnVideo ? 'is-on' : ''}
            onClick={() => setShow3DOnVideo(v => !v)}
            title="Superposer la projection calibrée du modèle 3D (vert) sur la vidéo / le suivi 2D"
          >
            Calage 3D
          </button>
          <div className="swim-cam-pills" aria-label="Angle 3D">
            {(['iso', 'side', 'back', 'top'] as const).map(p => (
              <button
                key={p}
                type="button"
                className={camPreset === p ? 'is-on' : ''}
                onClick={() => selectCamPreset(p)}
              >
                {CAM_PRESETS[p].label}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Main synchronized visualizers: Video+2D overlay OR Standalone 2D alongside Sculpted 3D Muscle Swimmer */}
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
          <canvas
            ref={body3dCanvasRef}
            className={`swim-3d-canvas${isDragging3D ? ' is-dragging' : ''}`}
            onPointerDown={handleOrbitPointerDown}
            onPointerMove={handleOrbitPointerMove}
            onPointerUp={handleOrbitPointerUp}
            onPointerCancel={handleOrbitPointerUp}
            aria-label="Mannequin biomécanique 3D interactif — glisser pour pivoter à 360 degrés"
          />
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
          <span>Calage 2D/3D</span>
          <strong>
            {loop.fitScorePct ? `${loop.fitScorePct} %` : '—'}
            {loop.kickLabel ? ` · ${loop.kickLabel}` : ''}
          </strong>
        </div>
        <div>
          <span>Virage au mur</span>
          <strong>{loop.turnTimeInClip !== null ? `${loop.turnTimeInClip.toFixed(1)} s` : '—'}</strong>
        </div>
      </div>

      {/* Real-time bilateral 10-group (20 G/D channels) anatomical muscle activation panel */}
      <MusclePanel
        loop={loop}
        frames={frames}
        clipTime={uiTime}
        highlightedMuscle={highlightedMuscle}
        onHighlightMuscle={setHighlightedMuscle}
        onSeek={seekClip}
      />
    </div>
  )
}
