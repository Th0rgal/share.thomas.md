'use client'

import dynamic from 'next/dynamic'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { hybridReplay } from './hybrid'
import ReplayInsights from './ReplayInsights'
import MuscleStrip from './MuscleStrip'
import {
  COCO_BONES,
  PHASE_LABELS,
  elapsed,
  nearest,
  type LoopPoseFile,
  type LoopPoseFrame,
} from './session'
import {
  CHAPTERS_V5_URL,
  CONTINUOUS_VIDEO_URL,
  DEFAULT_SWIMMING_SESSION,
  SWM5_BIN_URL,
  SWM5_LEON_M_BIN_URL,
  SWM5_LEON_NPU_V521_BIN_URL,
} from './sessionData'
import {
  FALLBACK_CHAPTERS_V5,
  POOL_LENGTH_M,
  TOTAL_SWIM_DISTANCE_M,
  buildFallbackSwm5FromLegacyLoops,
  computeCardiacVolumeSummary,
  computeMuscleStimulusSummary,
  createEmptySwm5Sample,
  decodeSwm5,
  estimateOffscreenOuraState,
  findChapterAtMediaTime,
  interpOuraCadenceSpm,
  mediaTimeToSessionTime,
  sampleSwm5AtMediaTime,
  sessionTimeToMediaTime,
  type ChapterV5,
  type ChaptersV5Manifest,
  type Swm5Sample,
  type Swm5Stream,
} from './sessionV5'
import { spotlightStoreV5 } from './spotlightStore'

const SwimmerWebGL = dynamic(() => import('./SwimmerWebGL'), {
  ssr: false,
  loading: () => <div className="swim-v5-webgl swim-v5-webgl-placeholder" />,
})

const SPEEDS = [0.25, 0.5, 1] as const
type PlaybackSpeed = (typeof SPEEDS)[number]
const MODELS = {
  hybrid: { label: 'Hybrid', detail: 'Physics motion · LEON-M + Physics muscles' },
  v517: { label: 'Physics', detail: 'V5.17 · Newton–Euler', url: SWM5_BIN_URL },
  v520: { label: 'LEON-M', detail: 'V5.20 · 47.3M parameters', url: SWM5_LEON_M_BIN_URL },
  v521: { label: 'LEON-NPU', detail: 'V5.21 · 22.1M parameters', url: SWM5_LEON_NPU_V521_BIN_URL },
}
type SwimModelSource = keyof typeof MODELS
function linkedModel(): SwimModelSource {
  const key = new URLSearchParams(location.search).get('model')
  return key === 'v520' || key === 'v521' || key === 'v517' ? key : 'hybrid'
}

type VideoWithRVFC = HTMLVideoElement & {
  requestVideoFrameCallback?: (
    cb: (now: DOMHighResTimeStamp, metadata: { mediaTime: number; presentedFrames: number }) => void,
  ) => number
  cancelVideoFrameCallback?: (handle: number) => void
}

export default function SwimmingSession() {
  const session = DEFAULT_SWIMMING_SESSION

  const [chaptersManifest, setChaptersManifest] = useState<ChaptersV5Manifest>(FALLBACK_CHAPTERS_V5)
  const [swm5Stream, setSwm5Stream] = useState<Swm5Stream | null>(null)
  const [modelSource, setModelSource] = useState<SwimModelSource>('v517')
  const [requested, setRequested] = useState<SwimModelSource | null>(null)
  const [loadError, setLoadError] = useState(false)
  const [retry, setRetry] = useState(0)
  const streams = useRef<Partial<Record<SwimModelSource, Swm5Stream>>>({})
  const [wallAssist, setWallAssist] = useState(true)
  const chooseModel = (key: SwimModelSource) => {
    const url = new URL(location.href)
    url.searchParams.set('model', key)
    history.replaceState(history.state, '', url)
    setLoadError(false)
    setRequested(key)
    setRetry(x => x + 1)
  }
  const [usingFallbackPoses, setUsingFallbackPoses] = useState(false)
  const legacyLoopsRef = useRef<Record<number, LoopPoseFrame[]>>({})
  const fetchedLegacySetRef = useRef<Set<number>>(new Set())

  // Single persistent video state (1.0x default!)
  const videoRef = useRef<HTMLVideoElement | null>(null)
  const calageCanvasRef = useRef<HTMLCanvasElement | null>(null)
  const scrubberRef = useRef<HTMLDivElement | null>(null)
  const tooltipRef = useRef<HTMLDivElement | null>(null)

  const [isPlaying, setIsPlaying] = useState(false)
  const [speed, setSpeed] = useState<PlaybackSpeed>(1)
  const [mediaTime, setMediaTime] = useState(0)
  const [showCalage, setShowCalage] = useState(false)

  // Transparent fallback ONLY if CONTINUOUS_VIDEO_URL 404s before final Blob upload
  const [videoFallbackMode, setVideoFallbackMode] = useState(false)
  const [fallbackLoopNum, setFallbackLoopNum] = useState(1)
  const pendingFallbackOffsetRef = useRef<number | null>(null)

  const chapters = chaptersManifest.loops
  const totalMontageS = chaptersManifest.totalMontageDurationS || 562.733333
  const ouraDurationS = chaptersManifest.ouraSessionDurationS || session.duration

  // Live mutable refs for zero-lag 60-120Hz WebGL sampling & RVFC sync (double-buffered UI snapshots)
  const streamRef = useRef<Swm5Stream | null>(null)
  const chaptersRef = useRef<readonly ChapterV5[]>(chapters)
  const showCalageRef = useRef(showCalage)
  const videoFallbackRef = useRef(videoFallbackMode)
  const fallbackLoopRef = useRef(fallbackLoopNum)
  const liveSampleRef = useRef<Swm5Sample>(createEmptySwm5Sample())
  const samplePoolRef = useRef<[Swm5Sample, Swm5Sample]>([
    createEmptySwm5Sample(),
    createEmptySwm5Sample(),
  ])
  const samplePoolIdxRef = useRef<0 | 1>(0)
  const uiSampleRef = useRef<Swm5Sample>(samplePoolRef.current[0])
  const [uiSample, setUiSample] = useState<Swm5Sample | null>(null)

  streamRef.current = swm5Stream
  chaptersRef.current = chapters
  showCalageRef.current = showCalage
  videoFallbackRef.current = videoFallbackMode
  fallbackLoopRef.current = fallbackLoopNum

  // Read the deep link after hydration. Hybrid reuses the two source streams in the replay cache.
  useEffect(() => {
    const ctrl = new AbortController()

    fetch(CHAPTERS_V5_URL, { signal: ctrl.signal })
      .then(r => (r.ok ? (r.json() as Promise<ChaptersV5Manifest>) : null))
      .then(data => {
        if (data && Array.isArray(data.loops) && data.loops.length > 0 && !ctrl.signal.aborted) {
          setChaptersManifest(data)
        }
      })
      .catch(() => {})

    setRequested(linkedModel())
    const onHistory = () => setRequested(linkedModel())
    window.addEventListener('popstate', onHistory)
    return () => {
      ctrl.abort()
      window.removeEventListener('popstate', onHistory)
      spotlightStoreV5.clearAll()
    }
  }, [])

  useEffect(() => {
    if (!requested) return
    const ctrl = new AbortController()
    const key = requested
    setLoadError(false)
    async function source(name: Exclude<SwimModelSource, 'hybrid'>) {
      const cached = streams.current[name]
      if (cached) return cached
      const response = await fetch(MODELS[name].url, { signal: ctrl.signal })
      if (!response.ok) throw new Error('Replay unavailable')
      const bytes = await response.arrayBuffer()
      ctrl.signal.throwIfAborted()
      const stream = decodeSwm5(bytes)
      streams.current[name] = stream
      return stream
    }
    async function load() {
      let decoded = streams.current[key]
      if (!decoded && key === 'hybrid') {
        const [leon, physics] = await Promise.allSettled([source('v520'), source('v517')])
        if (ctrl.signal.aborted) return
        if (leon.status === 'rejected' || physics.status === 'rejected') {
          throw new Error('Hybrid requires both replays')
        }
        decoded = hybridReplay(leon.value, physics.value)
        streams.current.hybrid = decoded
      } else if (key !== 'hybrid') {
        decoded = await source(key)
      }
      if (!decoded || ctrl.signal.aborted) return
      setModelSource(key)
      setUsingFallbackPoses(false)
      setSwm5Stream(decoded)
    }
    load().catch(() => {
      if (ctrl.signal.aborted) return
      setLoadError(true)
      if (key === 'hybrid') {
        // Keep the original label on a single-source fallback.
        const fallback = streams.current.v517 ? 'v517' : streams.current.v520 ? 'v520' : null
        if (fallback) {
          setModelSource(fallback)
          setSwm5Stream(streams.current[fallback]!)
          setUsingFallbackPoses(false)
        }
        return
      }
      if (key !== 'v517') return
      const seed: Record<number, LoopPoseFrame[]> = {}
      fetchedLegacySetRef.current.clear()
      if (session.posesByLoop['1']?.length) {
        seed[1] = session.posesByLoop['1']
        fetchedLegacySetRef.current.add(1)
      }
      legacyLoopsRef.current = seed
      setModelSource('v517')
      setUsingFallbackPoses(true)
      setSwm5Stream(buildFallbackSwm5FromLegacyLoops(seed, chaptersRef.current))
    })
    return () => ctrl.abort()
  }, [requested, retry, session.posesByLoop])

  // Lazy-hydrate legacy loop_*.json ONLY when usingFallbackPoses is active
  const activeChapter = useMemo(
    () => findChapterAtMediaTime(mediaTime, chapters),
    [mediaTime, chapters],
  )

  const muscleStimulusSummary = useMemo(
    () =>
      swm5Stream
        ? computeMuscleStimulusSummary(swm5Stream, chapters, session.series.heartRateEhr, ouraDurationS)
        : null,
    [swm5Stream, chapters, session.series.heartRateEhr, ouraDurationS],
  )

  const cardiacSummary = useMemo(
    () => computeCardiacVolumeSummary(session.series.heartRateEhr, ouraDurationS),
    [session.series.heartRateEhr, ouraDurationS],
  )

  useEffect(() => {
    if (!usingFallbackPoses || !session.posesBaseUrl) return
    const toLoad = [activeChapter.loop, activeChapter.loop + 1, activeChapter.loop - 1].filter(
      lp => lp >= 1 && lp <= chapters.length && !fetchedLegacySetRef.current.has(lp),
    )
    if (!toLoad.length) return

    let cancelled = false
    for (const lp of toLoad) {
      fetchedLegacySetRef.current.add(lp)
      const pad2 = String(lp).padStart(2, '0')
      fetch(`${session.posesBaseUrl}/loop_${pad2}.json`)
        .then(r => (r.ok ? (r.json() as Promise<LoopPoseFile>) : null))
        .then(d => {
          if (cancelled || !d || !Array.isArray(d.frames)) return
          legacyLoopsRef.current = { ...legacyLoopsRef.current, [lp]: d.frames }
          setSwm5Stream(buildFallbackSwm5FromLegacyLoops(legacyLoopsRef.current, chaptersRef.current))
        })
        .catch(() => {
          fetchedLegacySetRef.current.delete(lp)
        })
    }
    return () => {
      cancelled = true
    }
  }, [usingFallbackPoses, activeChapter.loop, chapters.length, session.posesBaseUrl])

  // Draw optional 2D Calage wireframe check on video overlay canvas
  const drawCalageOverlay = useCallback((sample: Swm5Sample | null) => {
    const canvas = calageCanvasRef.current
    if (!canvas || !showCalageRef.current) return
    const ctx = canvas.getContext('2d')
    if (!ctx) return
    const w = canvas.clientWidth
    const h = canvas.clientHeight
    if (w < 2 || h < 2) return
    const dpr = Math.min(window.devicePixelRatio || 1, 2)
    if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
      canvas.width = Math.round(w * dpr)
      canvas.height = Math.round(h * dpr)
    }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    ctx.clearRect(0, 0, w, h)

    if (!showCalageRef.current || !sample || !sample.present || !sample.inCameraZone || sample.occluded) return

    const pts = sample.proj2dNorm
    ctx.lineWidth = 1.6
    ctx.strokeStyle = 'rgba(244, 244, 245, 0.86)'
    for (const [a, b] of COCO_BONES) {
      const ax = pts[a * 2]
      const ay = pts[a * 2 + 1]
      const bx = pts[b * 2]
      const by = pts[b * 2 + 1]
      if (ax <= 0 || ay <= 0 || bx <= 0 || by <= 0 || ax > 1.05 || bx > 1.05) continue
      ctx.beginPath()
      ctx.moveTo(ax * w, ay * h)
      ctx.lineTo(bx * w, by * h)
      ctx.stroke()
    }

    for (let j = 0; j < 17; j++) {
      const x = pts[j * 2]
      const y = pts[j * 2 + 1]
      if (x <= 0 || y <= 0 || x > 1.05 || y > 1.05) continue
      ctx.beginPath()
      ctx.arc(x * w, y * h, 2.6, 0, Math.PI * 2)
      ctx.fillStyle = j % 2 === 1 ? '#86AEE4' : '#199E70'
      ctx.fill()
    }
  }, [])

  // Sub-frame interpolation clock anchored to requestVideoFrameCallback().mediaTime
  // Eliminates 15 Hz staircase playback by activating 60-120 Hz quaternion SLERP strictly
  // within the active 1/15 s video frame window (NEVER crossing a montage chapter cut!).
  const frameClockRef = useRef<{ baseMediaT: number; basePerfNow: number; chapterEndS: number }>({
    baseMediaT: 0,
    basePerfNow: 0,
    chapterEndS: totalMontageS,
  })

  // Synchronize exact mediaTime -> Swm5Sample (ZERO extrapolation past next frame!)
  const syncAtExactMediaTime = useCallback(
    (exactMediaT: number, forceUiCommit = false) => {
      const clampedT = Math.max(0, Math.min(totalMontageS, exactMediaT))
      const ch = findChapterAtMediaTime(clampedT, chaptersRef.current)
      frameClockRef.current = {
        baseMediaT: clampedT,
        basePerfNow: performance.now(),
        chapterEndS: ch.outputEndS,
      }
      const stream = streamRef.current
      if (stream && stream.header.nFrames > 0) {
        const prevPresent = uiSampleRef.current.present
        const prevInCam = uiSampleRef.current.inCameraZone
        sampleSwm5AtMediaTime(stream, clampedT, chaptersRef.current, liveSampleRef.current)
        drawCalageOverlay(liveSampleRef.current)
        const presenceChanged =
          liveSampleRef.current.present !== prevPresent ||
          liveSampleRef.current.inCameraZone !== prevInCam
        if (forceUiCommit || presenceChanged || Math.abs(clampedT - uiSampleRef.current.mediaTime) >= 0.045) {
          const nextIdx: 0 | 1 = samplePoolIdxRef.current === 0 ? 1 : 0
          samplePoolIdxRef.current = nextIdx
          const snapshot = sampleSwm5AtMediaTime(
            stream,
            clampedT,
            chaptersRef.current,
            samplePoolRef.current[nextIdx],
          )
          uiSampleRef.current = snapshot
          setUiSample(snapshot)
          setMediaTime(clampedT)
        }
      } else {
        setMediaTime(clampedT)
      }
    },
    [drawCalageOverlay, totalMontageS],
  )

  const computeMontageTimeFromVideo = useCallback((rawVideoTime: number) => {
    if (!videoFallbackRef.current) return rawVideoTime
    const ch = chaptersRef.current.find(c => c.loop === fallbackLoopRef.current) ?? chaptersRef.current[0]
    return Math.min(ch.outputEndS - 1e-4, ch.outputStartS + rawVideoTime)
  }, [])

  const getLiveSubframeSample = useCallback((): Swm5Sample | null => {
    const stream = streamRef.current
    if (!stream || stream.header.nFrames === 0) return liveSampleRef.current
    const v = videoRef.current
    const clk = frameClockRef.current
    if (v && !v.paused && !v.ended && clk.basePerfNow > 0) {
      const elapsedS = Math.max(0, (performance.now() - clk.basePerfNow) / 1000) * (v.playbackRate || 1)
      // Interpolate at most one frame from the last presentation callback.
      // If the decoder skipped callbacks, resample at the actual media clock.
      // The sampler resolves chapter cuts independently for that timestamp.
      const boundedOffset = Math.min(1 / 15, elapsedS)
      const tInterp = Math.min(clk.chapterEndS - 1e-4, Math.min(totalMontageS, clk.baseMediaT + boundedOffset))
      const clock = computeMontageTimeFromVideo(v.currentTime)
      const t = !v.seeking && Math.abs(clock - tInterp) > 1 / 30 ? clock : tInterp
      return sampleSwm5AtMediaTime(stream, t, chaptersRef.current, liveSampleRef.current)
    }
    return liveSampleRef.current
  }, [computeMontageTimeFromVideo, totalMontageS])

  // Re-sample whenever swm5Stream arrives or showCalage toggles
  useEffect(() => {
    syncAtExactMediaTime(mediaTime, true)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [swm5Stream, showCalage])

  // Apply playbackRate = speed (default 1.0x!)
  useEffect(() => {
    const v = videoRef.current
    if (v) v.playbackRate = speed
  }, [speed, videoFallbackMode, fallbackLoopNum])

  // Strictly bind requestVideoFrameCallback().mediaTime to 3D viewport
  useEffect(() => {
    const v = videoRef.current as VideoWithRVFC | null
    if (!v) return

    let rvfcHandle: number | null = null
    let cancelled = false

    const onVideoFrame = (_now: DOMHighResTimeStamp, meta: { mediaTime: number }) => {
      if (cancelled) return
      const exactT = computeMontageTimeFromVideo(meta.mediaTime)
      syncAtExactMediaTime(exactT, false)
      if (v.requestVideoFrameCallback) {
        rvfcHandle = v.requestVideoFrameCallback(onVideoFrame)
      }
    }

    if (v.requestVideoFrameCallback) {
      rvfcHandle = v.requestVideoFrameCallback(onVideoFrame)
    }

    const onSyncEvent = () => {
      syncAtExactMediaTime(computeMontageTimeFromVideo(v.currentTime || 0), true)
    }

    v.addEventListener('seeked', onSyncEvent)
    v.addEventListener('pause', onSyncEvent)
    v.addEventListener('loadeddata', onSyncEvent)
    v.addEventListener('timeupdate', onSyncEvent)

    return () => {
      cancelled = true
      if (rvfcHandle !== null && v.cancelVideoFrameCallback) {
        v.cancelVideoFrameCallback(rvfcHandle)
      }
      v.removeEventListener('seeked', onSyncEvent)
      v.removeEventListener('pause', onSyncEvent)
      v.removeEventListener('loadeddata', onSyncEvent)
      v.removeEventListener('timeupdate', onSyncEvent)
    }
  }, [computeMontageTimeFromVideo, syncAtExactMediaTime, videoFallbackMode, fallbackLoopNum])

  // Seek continuous video to target montage time
  const seekToMediaTime = useCallback(
    (targetMediaS: number) => {
      const clamped = Math.max(0, Math.min(totalMontageS - 0.001, targetMediaS))
      const v = videoRef.current
      if (v) {
        if (!videoFallbackRef.current) {
          v.currentTime = clamped
        } else {
          const ch = findChapterAtMediaTime(clamped, chaptersRef.current)
          const offsetInClip = Math.max(0, clamped - ch.outputStartS)
          if (ch.loop !== fallbackLoopRef.current) {
            pendingFallbackOffsetRef.current = offsetInClip
            setFallbackLoopNum(ch.loop)
          } else {
            v.currentTime = offsetInClip
          }
        }
      }
      syncAtExactMediaTime(clamped, true)
    },
    [syncAtExactMediaTime, totalMontageS],
  )

  const togglePlay = useCallback(() => {
    const v = videoRef.current
    if (!v) return
    if (v.paused) {
      v.playbackRate = speed
      v.play().catch(() => {})
    } else {
      v.pause()
    }
  }, [speed])

  // Keyboard shortcuts: Left / Right jump chapters, Space toggles Play/Pause
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (
        e.target instanceof HTMLInputElement ||
        e.target instanceof HTMLTextAreaElement ||
        e.target instanceof HTMLSelectElement ||
        e.target instanceof HTMLButtonElement ||
        e.metaKey ||
        e.ctrlKey ||
        e.altKey
      ) {
        return
      }
      if (e.key === 'ArrowRight') {
        e.preventDefault()
        const idx = chapters.findIndex(c => c.loop === activeChapter.loop)
        const next = chapters[Math.min(chapters.length - 1, idx + 1)]
        if (next) seekToMediaTime(next.outputStartS + 0.001)
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault()
        const idx = chapters.findIndex(c => c.loop === activeChapter.loop)
        if (mediaTime - activeChapter.outputStartS > 2.0) {
          seekToMediaTime(activeChapter.outputStartS)
        } else {
          const prev = chapters[Math.max(0, idx - 1)]
          if (prev) seekToMediaTime(prev.outputStartS)
        }
      } else if (e.key === ' ') {
        if (e.target instanceof HTMLButtonElement) return
        e.preventDefault()
        togglePlay()
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [activeChapter, chapters, mediaTime, seekToMediaTime, togglePlay])

  // Scrubber pointer drag & zero-render ref-driven hover tooltip
  const scrubbingRef = useRef(false)
  const updateScrubberTooltip = useCallback(
    (frac: number, mediaT: number) => {
      const tip = tooltipRef.current
      if (!tip) return
      const ch = findChapterAtMediaTime(mediaT, chaptersRef.current)
      const clampedPct = Math.max(8, Math.min(92, frac * 100))
      tip.style.left = `${clampedPct.toFixed(2)}%`
      tip.style.opacity = '1'
      const splitStr = (ch.splitS ?? ch.sourceSpanExactS).toFixed(1)
      const hrStr = ch.meanHr ? ` · ${Math.round(ch.meanHr)} bpm` : ''
      tip.textContent = `L${ch.loop} · ${splitStr}s${hrStr} · ${elapsed(mediaT)}`
    },
    [],
  )
  const hideScrubberTooltip = useCallback(() => {
    const tip = tooltipRef.current
    if (tip) tip.style.opacity = '0'
  }, [])
  const mediaFromClientX = useCallback(
    (clientX: number): { frac: number; t: number } | null => {
      const el = scrubberRef.current
      if (!el) return null
      const rect = el.getBoundingClientRect()
      if (rect.width < 4) return null
      const frac = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width))
      return { frac, t: frac * totalMontageS }
    },
    [totalMontageS],
  )

  // Synchronized real session clock & live telemetry readout
  const sessionTimeS = useMemo(
    () => mediaTimeToSessionTime(mediaTime, chapters),
    [mediaTime, chapters],
  )

  const currentBpm = useMemo(() => {
    const ehr = nearest(session.series.heartRateEhr, sessionTimeS)
    if (ehr && Math.abs(ehr.time - sessionTimeS) <= 35) return Math.round(ehr.value)
    return activeChapter.meanHr ? Math.round(activeChapter.meanHr) : null
  }, [session.series.heartRateEhr, sessionTimeS, activeChapter.meanHr])

  const currentCadenceSpm = useMemo(
    () => interpOuraCadenceSpm(session.series.heartRateEhr, sessionTimeS),
    [session.series.heartRateEhr, sessionTimeS],
  )

  const isSwimmerPresent = Boolean(uiSample?.present)
  const inCameraZone = Boolean(uiSample?.inCameraZone)
  const currentPowerW = isSwimmerPresent && uiSample ? Math.round(uiSample.powerW) : null
  const offscreenPowerW = useMemo(() => {
    if (isSwimmerPresent || !muscleStimulusSummary) return null
    return estimateOffscreenOuraState(
      muscleStimulusSummary,
      activeChapter.loop,
      sessionTimeS,
      currentBpm,
      currentCadenceSpm,
    ).estPowerW
  }, [isSwimmerPresent, muscleStimulusSummary, activeChapter.loop, sessionTimeS, currentBpm, currentCadenceSpm])
  const currentPhase = uiSample?.phase ?? 'approach_crawl'

  // Unified Session Timeline SVG geometry (HR curve + 43 chapter split bands)
  const timelineGeom = useMemo(() => {
    const W = 920
    const H = 104
    const padL = 36
    const padR = 14
    const padT = 12
    const padB = 20
    const innerW = W - padL - padR
    const innerH = H - padT - padB
    const xOf = (t: number) => padL + (Math.max(0, Math.min(ouraDurationS, t)) / ouraDurationS) * innerW
    const hrMin = 90
    const hrMax = 178
    const yHr = (bpm: number) => padT + (1 - Math.max(0, Math.min(1, (bpm - hrMin) / (hrMax - hrMin)))) * innerH

    const hrSamples = session.series.heartRateEhr
    const hrPath = hrSamples
      .map((s, idx) => {
        const prev = hrSamples[idx - 1]
        const cmd = prev && s.time - prev.time <= 45 ? 'L' : 'M'
        return `${cmd}${xOf(s.time).toFixed(1)},${yHr(s.value).toFixed(1)}`
      })
      .join(' ')

    return { W, H, padL, padR, padT, padB, innerW, innerH, xOf, yHr, hrPath }
  }, [ouraDurationS, session.series.heartRateEhr])

  const activeVideoSrc = videoFallbackMode
    ? (session.clipUrls?.[String(fallbackLoopNum)] ?? CONTINUOUS_VIDEO_URL)
    : CONTINUOUS_VIDEO_URL

  const progressPct = Math.max(0, Math.min(100, (mediaTime / totalMontageS) * 100))

  return (
    <div className="swim-v5-root">
      {/* 1. CLEAN 2-UP SPLIT STAGE (Video Left | Interactive WebGL2 3D Anatomy Right) */}
      <section className="swim-v5-stage-card" aria-label="Continuous pool footage and 3D anatomy">
        <div className="leon-controls">
          <div className="swim-v5-model-toggle" role="group" aria-label="Replay model">
            {(Object.keys(MODELS) as SwimModelSource[]).map(key => (
              <button key={key} type="button" onClick={() => chooseModel(key)}
                aria-pressed={!!swm5Stream && modelSource === key}
                className={swm5Stream && modelSource === key ? 'is-active' : ''}
                title={MODELS[key].detail}>{MODELS[key].label}</button>
            ))}
          </div>
          <span>{!isSwimmerPresent ? 'No pose' : !inCameraZone ? 'Inferred motion' : uiSample?.occluded ? 'Occluded · inferred' : 'Camera zone · estimated pose'}</span>
          <span role="status">{loadError && usingFallbackPoses ? 'Legacy poses · Select Physics to retry.' : loadError ? `Could not load ${MODELS[requested ?? 'v517'].label}. Select to retry.`
            : !swm5Stream || requested !== modelSource ? 'Loading replay…' : MODELS[modelSource].detail}</span>
        </div>
        {modelSource === 'hybrid' && swm5Stream && (
          <details className="hybrid-note">
            <summary>How Hybrid works</summary>
            Physics drives every joint and supplies mechanical power. We blend LEON-M’s muscle
            estimates with Physics, reducing LEON-M’s influence where limb positions or stroke
            phases disagree. This is post-processing of two precomputed replays. Muscle activity
            is estimated, with no independent measurement.
          </details>
        )}
        <div className="swim-v5-split">
          {/* Left: Single Continuous Pool Video */}
          <div className="swim-v5-video-pane">
            <video
              ref={videoRef}
              src={activeVideoSrc}
              muted
              playsInline
              autoPlay
              preload="auto"
              crossOrigin="anonymous"
              onClick={togglePlay}
              onPlay={() => setIsPlaying(true)}
              onPause={() => setIsPlaying(false)}
              onLoadedMetadata={e => {
                const v = e.currentTarget
                v.playbackRate = speed
                if (videoFallbackRef.current && pendingFallbackOffsetRef.current !== null) {
                  v.currentTime = pendingFallbackOffsetRef.current
                  pendingFallbackOffsetRef.current = null
                }
                if (isPlaying && v.paused) {
                  v.play().catch(() => {})
                }
              }}
              onEnded={() => {
                if (videoFallbackRef.current && fallbackLoopRef.current < chapters.length) {
                  const nextLp = fallbackLoopRef.current + 1
                  pendingFallbackOffsetRef.current = 0
                  setFallbackLoopNum(nextLp)
                  const nextCh = chapters.find(c => c.loop === nextLp)
                  if (nextCh) syncAtExactMediaTime(nextCh.outputStartS, true)
                } else {
                  setIsPlaying(false)
                }
              }}
              onError={() => {
                if (!videoFallbackRef.current && session.clipUrls?.['1']) {
                  const ch = findChapterAtMediaTime(mediaTime, chapters)
                  pendingFallbackOffsetRef.current = Math.max(0, mediaTime - ch.outputStartS)
                  setFallbackLoopNum(ch.loop)
                  setVideoFallbackMode(true)
                }
              }}
            />

            <canvas
              ref={calageCanvasRef}
              className="swim-v5-calage-canvas"
              style={{ opacity: showCalage ? 1 : 0 }}
            />

            <div
              className={`swim-v5-video-chip${!isSwimmerPresent ? ' is-absent' : !inCameraZone ? ' is-continuation' : ''}`}
              aria-live="polite"
            >
              <b>L{activeChapter.loop}</b>
              <span>
                {isSwimmerPresent
                  ? inCameraZone
                    ? PHASE_LABELS[currentPhase]
                    : modelSource !== 'v517' && modelSource !== 'hybrid'
                      ? `5.5–${POOL_LENGTH_M} m continuation (${MODELS[modelSource].label} + Oura)`
                      : `5.5–${POOL_LENGTH_M} m continuation (Oura + std. swim)`
                  : `5.5–${POOL_LENGTH_M} m pool (Oura HR est.)`}
              </span>
            </div>

            <button
              type="button"
              className={`swim-v5-calage-btn${showCalage ? ' is-on' : ''}`}
              aria-pressed={showCalage}
              onClick={() => setShowCalage(v => !v)}
              title="Project the fitted 3D skeleton onto the pool video"
            >
              Pose overlay
            </button>
          </div>

          {/* Right: Interactive 360° Three.js WebGL2 Anatomical Swimmer */}
          <div className="swim-v5-3d-pane">
            <SwimmerWebGL
              wallAssist={wallAssist}
              sample={uiSample}
              getLiveSample={getLiveSubframeSample}
              isPlaying={isPlaying}
              currentBpm={currentBpm}
            />
          </div>
        </div>

      </section>
      <div className="swim-v5-transport">
        <button
          type="button"
          className="swim-v5-play-btn"
          onClick={togglePlay}
          aria-label={isPlaying ? 'Pause video' : 'Play video'}
        >
          {isPlaying ? (
            <svg width="12" height="12" viewBox="0 0 12 12" fill="currentColor" aria-hidden="true">
              <rect x="2" y="1.5" width="3" height="9" rx="0.8" />
              <rect x="7" y="1.5" width="3" height="9" rx="0.8" />
            </svg>
          ) : (
            <svg width="12" height="12" viewBox="0 0 12 12" fill="currentColor" aria-hidden="true">
              <path d="M2.5 1.5L10.5 6L2.5 10.5V1.5Z" />
            </svg>
          )}
        </button>

        <div
          ref={scrubberRef}
          className="swim-v5-scrubber"
          role="slider"
          tabIndex={0}
          aria-label="Continuous video timeline (43 chapters)"
          aria-valuemin={0}
          aria-valuemax={Math.round(totalMontageS)}
          aria-valuenow={Math.round(mediaTime)}
          onPointerDown={e => {
            e.currentTarget.setPointerCapture(e.pointerId)
            scrubbingRef.current = true
            const hit = mediaFromClientX(e.clientX)
            if (hit) {
              updateScrubberTooltip(hit.frac, hit.t)
              seekToMediaTime(hit.t)
            }
          }}
          onPointerMove={e => {
            const hit = mediaFromClientX(e.clientX)
            if (!hit) return
            updateScrubberTooltip(hit.frac, hit.t)
            if (scrubbingRef.current) {
              seekToMediaTime(hit.t)
            }
          }}
          onPointerUp={e => {
            if (e.currentTarget.hasPointerCapture(e.pointerId)) {
              e.currentTarget.releasePointerCapture(e.pointerId)
            }
            scrubbingRef.current = false
          }}
          onPointerCancel={() => {
            scrubbingRef.current = false
            hideScrubberTooltip()
          }}
          onPointerLeave={() => {
            if (!scrubbingRef.current) hideScrubberTooltip()
          }}
        >
          <div className="swim-v5-scrubber-track">
            <div className="swim-v5-scrubber-fill" style={{ width: `${progressPct.toFixed(3)}%` }} />
            {chapters.map(ch => {
              if (ch.loop === 1) return null
              const leftPct = (ch.outputStartS / totalMontageS) * 100
              return (
                <i
                  key={ch.loop}
                  className="swim-v5-tick"
                  style={{ left: `${leftPct.toFixed(3)}%` }}
                />
              )
            })}
            <span className="swim-v5-thumb" style={{ left: `${progressPct.toFixed(3)}%` }} />
          </div>

          <div ref={tooltipRef} className="swim-v5-tooltip" aria-hidden="true" />
        </div>

        <div className="swim-v5-readout" aria-live="off">
          <b>L{activeChapter.loop}/43</b>
          <span>·</span>
          <span>
            {elapsed(mediaTime)} / {elapsed(totalMontageS)}
          </span>
          {currentBpm !== null && (
            <>
              <span>·</span>
              <span>{currentBpm} bpm</span>
            </>
          )}
          <span>·</span>
          <span>
            {currentPowerW !== null
              ? `${currentPowerW} W`
              : offscreenPowerW !== null
                ? `~${offscreenPowerW} W`
                : '— W'}
          </span>
        </div>

        <div className="swim-v5-speeds" role="group" aria-label="Playback speed">
          {SPEEDS.map(s => (
            <button
              key={s}
              type="button"
              className={speed === s ? 'is-active' : ''}
              aria-pressed={speed === s}
              onClick={() => setSpeed(s)}
            >
              {s}×
            </button>
          ))}
        </div>
      </div>

      {swm5Stream && !usingFallbackPoses && <ReplayInsights stream={swm5Stream} sample={uiSample}
        wallAssist={wallAssist} onWallChange={setWallAssist} />}
      {/* 3. CARDIAC VOLUME INTENSITY, BILATERAL MUSCLES & 18 M POOL OURA EXTENSION */}
      <MuscleStrip
        stream={swm5Stream}
        sample={uiSample}
        stimulusSummary={muscleStimulusSummary}
        cardiacSummary={cardiacSummary}
        currentBpm={currentBpm}
        currentCadenceSpm={currentCadenceSpm}
        sessionTimeS={sessionTimeS}
        activeLoop={activeChapter.loop}
      />

      {/* 4. SINGLE SYNCHRONIZED 18 M POOL TIMELINE (0..5.5m Camera + 5.5..18m Oura HR Extension) */}
      <section
        className="swim-v5-timeline"
        aria-label="Synchronized 18 m pool Oura Ring 5 heart rate, filmed turn zones, and Oura-extended far-pool segments"
      >
        <div className="swim-v5-section-bar">
          <div className="swim-v5-kicker-group">
            <span className="swim-v5-kicker">18 M POOL SESSION · HEART RATE &amp; OURA EXTENSION</span>
            <span className="swim-v5-tl-legend" aria-hidden="true">
              <span>
                <i className="is-filmed" />
                Filmed 0–5.5 m
              </span>
              <span>
                <i className="is-oura" />
                Oura est. 5.5–18 m
              </span>
              <span>
                <i className="is-hr" />
                HR (bpm)
              </span>
            </span>
          </div>
          <span className="swim-v5-session-clock">
            t = {elapsed(sessionTimeS)} / {elapsed(ouraDurationS)}
            {activeChapter.splitS ? ` · 36 m split ${activeChapter.splitS.toFixed(1)}s` : ''}
          </span>
        </div>

        <svg
          viewBox={`0 0 ${timelineGeom.W} ${timelineGeom.H}`}
          className="swim-v5-timeline-svg"
          role="img"
          aria-label="Oura Ring 5 heart-rate trace across 43 filmed 0–5.5 m clips and unfilmed 5.5–18 m pool excursions"
          onPointerDown={e => {
            const ctm = e.currentTarget.getScreenCTM()
            if (!ctm) return
            const pt = new DOMPoint(e.clientX, e.clientY).matrixTransform(ctm.inverse())
            const frac = Math.max(0, Math.min(1, (pt.x - timelineGeom.padL) / timelineGeom.innerW))
            const targetSessionT = frac * ouraDurationS
            seekToMediaTime(sessionTimeToMediaTime(targetSessionT, chapters))
          }}
        >
          {/* Subtle horizontal reference hairlines */}
          {[100, 135, 170].map(bpm => (
            <g key={bpm}>
              <line
                x1={timelineGeom.padL}
                x2={timelineGeom.W - timelineGeom.padR}
                y1={timelineGeom.yHr(bpm)}
                y2={timelineGeom.yHr(bpm)}
                className="swim-v5-gridline"
              />
              <text x={timelineGeom.padL - 6} y={timelineGeom.yHr(bpm) + 3.5} textAnchor="end">
                {bpm}
              </text>
            </g>
          ))}

          {/* Unfilmed 5.5..18 m pool segments approximated via Oura Ring 5 HR reserve */}
          {muscleStimulusSummary?.unfilmedSegments.map(seg => {
            const x0 = timelineGeom.xOf(seg.startS)
            const x1 = timelineGeom.xOf(seg.endS)
            const w = Math.max(1.5, x1 - x0)
            const barH = 4 + Math.max(0.12, Math.min(1, seg.hrrFrac)) * 13
            const baseY = timelineGeom.H - timelineGeom.padB
            const segLabel =
              seg.kind === 'warmup'
                ? 'Initial warm-up'
                : seg.kind === 'cooldown'
                  ? 'Cool-down'
                  : `Lap ${seg.afterLoop} → ${seg.afterLoop + 1} · 5.5–18 m far pool`
            return (
              <g key={`oura-${seg.index}`} className="swim-v5-tl-oura-gap">
                <rect
                  x={x0}
                  y={timelineGeom.padT}
                  width={w}
                  height={timelineGeom.innerH}
                  className="is-oura-band"
                />
                <rect
                  x={x0}
                  y={baseY - barH}
                  width={w}
                  height={barH}
                  rx="1"
                  className="is-oura-pace"
                />
                <title>
                  {`${segLabel} (Oura HR est.) · ${seg.durationS.toFixed(1)}s · ${seg.meanBpm} bpm · +${seg.estKj.toFixed(1)} kJ`}
                </title>
              </g>
            )
          })}

          {/* 43 filmed 0..5.5 m turn-zone chapters + pace micro-bars */}
          {chapters.map(ch => {
            const x0 = timelineGeom.xOf(ch.sourceStartS)
            const x1 = timelineGeom.xOf(ch.sourceEndSExact)
            const w = Math.max(2.5, x1 - x0)
            const isCur = ch.loop === activeChapter.loop
            const split = ch.splitS ?? 33.5
            // Faster split -> taller pace bar at base (30s..40s)
            const paceNorm = Math.max(0.15, Math.min(1, (40.5 - split) / 10))
            const barH = 6 + paceNorm * 16
            const baseY = timelineGeom.H - timelineGeom.padB

            return (
              <g
                key={ch.loop}
                className="swim-v5-tl-chapter"
                onClick={ev => {
                  ev.stopPropagation()
                  seekToMediaTime(ch.outputStartS + 0.001)
                }}
              >
                <rect
                  x={x0}
                  y={timelineGeom.padT}
                  width={w}
                  height={timelineGeom.innerH}
                  className={isCur ? 'is-active-band' : 'is-band'}
                />
                <rect
                  x={x0}
                  y={baseY - barH}
                  width={w}
                  height={barH}
                  rx="1"
                  className={isCur ? 'is-active-pace' : 'is-pace'}
                />
                <title>
                  {`Lap ${ch.loop} · ${elapsed(ch.sourceStartS)}${ch.splitS ? ` · ${ch.splitS.toFixed(1)}s` : ''}${ch.meanHr ? ` · ${Math.round(ch.meanHr)} bpm` : ''}`}
                </title>
              </g>
            )
          })}

          {/* Continuous Oura EHR heart-rate trace */}
          {timelineGeom.hrPath && (
            <path d={timelineGeom.hrPath} fill="none" className="swim-v5-hr-line" strokeWidth="1.6" />
          )}

          {/* Synchronized real session time cursor */}
          <line
            x1={timelineGeom.xOf(sessionTimeS)}
            x2={timelineGeom.xOf(sessionTimeS)}
            y1={timelineGeom.padT - 2}
            y2={timelineGeom.H - timelineGeom.padB + 2}
            className="swim-v5-tl-cursor"
          />

          <text x={timelineGeom.padL} y={timelineGeom.H - 4}>
            0:00
          </text>
          <text x={timelineGeom.padL + timelineGeom.innerW * 0.5} y={timelineGeom.H - 4} textAnchor="middle">
            {elapsed(ouraDurationS * 0.5)}
          </text>
          <text x={timelineGeom.W - timelineGeom.padR} y={timelineGeom.H - 4} textAnchor="end">
            {elapsed(ouraDurationS)}
          </text>
        </svg>
      </section>

      {/* 5. COLLAPSED MINIMAL METADATA FOOTER */}
      <details className="swim-v5-details">
        <summary>Session telemetry &amp; model</summary>
        <div className="swim-v5-details-grid">
          <div>
            <span>Pool geometry</span>
            <strong>
              {POOL_LENGTH_M} m pool · 43 round-trips ({TOTAL_SWIM_DISTANCE_M.toLocaleString('en-US')} m)
            </strong>
          </div>
          <div>
            <span>Camera + Oura coverage</span>
            <strong>
              0–5.5 m video ({elapsed(totalMontageS)}) + 5.5–18 m Oura ({elapsed(ouraDurationS - totalMontageS)})
            </strong>
          </div>
          <div>
            <span>Biometric &amp; cardiac</span>
            <strong>
              {session.ringModel} · {cardiacSummary.totalBeats.toLocaleString('en-US')} beats · water 31.1 °C
            </strong>
          </div>
          <div>
            <span>3D biomechanical model</span>
            <strong>
              {usingFallbackPoses ? 'Legacy pose fallback' : MODELS[modelSource].detail}
              {' · '}{swm5Stream ? `${swm5Stream.header.nFrames.toLocaleString('en-US')} frames` : 'Loading'}
            </strong>
          </div>
          <div>
            <span>Playback</span>
            <strong>Precomputed motion · WebGL rendering · Phone inference unverified</strong>
          </div>
        </div>
      </details>
    </div>
  )
}
