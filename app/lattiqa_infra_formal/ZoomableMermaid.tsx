'use client'

import React, { useCallback, useEffect, useId, useRef, useState } from 'react'

type Transform = { x: number; y: number; scale: number }

const MIN_SCALE = 0.25
const MAX_SCALE = 6

function clamp(v: number, lo: number, hi: number) {
  return Math.min(hi, Math.max(lo, v))
}

let mermaidQueue: Promise<void> = Promise.resolve()

export default function ZoomableMermaid({
  chart,
  caption,
  legend,
}: {
  chart: string
  caption: string
  legend?: string
}) {
  const id = useId().replace(/:/g, '')
  const [svgMarkup, setSvgMarkup] = useState<string>('')
  const [open, setOpen] = useState(false)
  const [tf, setTf] = useState<Transform>({ x: 0, y: 0, scale: 1 })
  const stageRef = useRef<HTMLDivElement>(null)
  const pointersRef = useRef<Map<number, { x: number; y: number }>>(new Map())
  const pinchStartRef = useRef<{ dist: number; midX: number; midY: number; tf: Transform } | null>(null)
  const panStartRef = useRef<{ x: number; y: number; tf: Transform } | null>(null)

  useEffect(() => {
    let cancelled = false
    const run = async () => {
      if (cancelled) return
      if (document.fonts && document.fonts.ready) {
        await document.fonts.ready
      }
      const mermaid = (await import('mermaid')).default
      const dark = document.documentElement.classList.contains('dark')
      const fontStack = 'ui-sans-serif, system-ui, -apple-system, sans-serif'
      mermaid.initialize({
        startOnLoad: false,
        theme: 'base',
        securityLevel: 'strict',
        themeVariables: dark
          ? {
              darkMode: true,
              background: '#111215',
              primaryColor: '#1b1d22',
              primaryTextColor: '#f3f4f6',
              primaryBorderColor: '#4b5563',
              secondaryColor: '#181a1f',
              tertiaryColor: '#14161a',
              clusterBkg: '#16181d',
              clusterBorder: '#374151',
              lineColor: '#9ca3af',
              edgeLabelBackground: '#16181d',
              textColor: '#e5e7eb',
              fontSize: '13px',
              fontFamily: fontStack,
            }
          : {
              darkMode: false,
              background: '#ffffff',
              primaryColor: '#ffffff',
              primaryTextColor: '#1e293b',
              primaryBorderColor: '#94a3b8',
              secondaryColor: '#f8fafc',
              tertiaryColor: '#f1f5f9',
              clusterBkg: '#f8fafc',
              clusterBorder: '#cbd5e1',
              lineColor: '#64748b',
              edgeLabelBackground: '#ffffff',
              textColor: '#1e293b',
              fontSize: '13px',
              fontFamily: fontStack,
            },
        themeCSS: `
          .nodeLabel, .edgeLabel, .cluster-label, .label {
            font-family: ${fontStack} !important;
            font-size: 13px !important;
            line-height: 1.35 !important;
          }
          .nodeLabel p, .edgeLabel p, .cluster-label p {
            margin: 0 !important;
            padding: 0 !important;
            line-height: 1.35 !important;
          }
        `,
        flowchart: {
          htmlLabels: true,
          useMaxWidth: true,
          nodeSpacing: 44,
          rankSpacing: 88,
          padding: 20,
          wrappingWidth: 320,
          curve: 'basis',
        },
      })
      const { svg } = await mermaid.render(`zm-${id}-${dark ? 'd' : 'l'}`, chart)
      if (!cancelled) setSvgMarkup(svg)
    }
    const render = () => {
      mermaidQueue = mermaidQueue.then(run, run)
    }
    render()
    const observer = new MutationObserver(render)
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ['class'] })
    return () => {
      cancelled = true
      observer.disconnect()
    }
  }, [chart, id])

  const resetView = useCallback(() => {
    setTf({ x: 0, y: 0, scale: 1 })
  }, [])

  const zoomAtPoint = useCallback((factor: number, clientX: number, clientY: number) => {
    const stage = stageRef.current
    if (!stage) return
    const rect = stage.getBoundingClientRect()
    const cx = clientX - (rect.left + rect.width / 2)
    const cy = clientY - (rect.top + rect.height / 2)
    setTf((prev) => {
      const nextScale = clamp(prev.scale * factor, MIN_SCALE, MAX_SCALE)
      const ratio = nextScale / prev.scale
      return {
        scale: nextScale,
        x: cx - (cx - prev.x) * ratio,
        y: cy - (cy - prev.y) * ratio,
      }
    })
  }, [])

  const zoomCenter = useCallback((factor: number) => {
    setTf((prev) => ({
      ...prev,
      scale: clamp(prev.scale * factor, MIN_SCALE, MAX_SCALE),
    }))
  }, [])

  // Keyboard shortcuts + body scroll lock when modal is open
  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false)
      if (e.key === '+' || e.key === '=') zoomCenter(1.25)
      if (e.key === '-') zoomCenter(0.8)
      if (e.key === '0') resetView()
    }
    document.body.style.overflow = 'hidden'
    window.addEventListener('keydown', onKey)
    return () => {
      document.body.style.overflow = ''
      window.removeEventListener('keydown', onKey)
    }
  }, [open, resetView, zoomCenter])

  // Native non-passive wheel handler for smooth trackpad pinch (ctrlKey) & two-finger pan
  useEffect(() => {
    if (!open) return
    const el = stageRef.current
    if (!el) return
    const onWheel = (e: WheelEvent) => {
      e.preventDefault()
      if (e.ctrlKey || e.metaKey) {
        // Trackpad pinch-to-zoom (continuous, cursor-anchored)
        const factor = Math.exp(-e.deltaY * 0.01)
        zoomAtPoint(factor, e.clientX, e.clientY)
      } else {
        // Two-finger trackpad pan (smooth native feel)
        setTf((prev) => ({
          ...prev,
          x: prev.x - e.deltaX,
          y: prev.y - e.deltaY,
        }))
      }
    }
    el.addEventListener('wheel', onWheel, { passive: false })
    return () => el.removeEventListener('wheel', onWheel)
  }, [open, zoomAtPoint])

  function openFullscreen() {
    resetView()
    setOpen(true)
  }

  function onPointerDown(e: React.PointerEvent) {
    ;(e.currentTarget as HTMLElement).setPointerCapture(e.pointerId)
    pointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY })
    if (pointersRef.current.size === 1) {
      panStartRef.current = { x: e.clientX, y: e.clientY, tf }
      pinchStartRef.current = null
    } else if (pointersRef.current.size === 2) {
      const [p1, p2] = Array.from(pointersRef.current.values())
      pinchStartRef.current = {
        dist: Math.hypot(p2.x - p1.x, p2.y - p1.y) || 1,
        midX: (p1.x + p2.x) / 2,
        midY: (p1.y + p2.y) / 2,
        tf,
      }
      panStartRef.current = null
    }
  }

  function onPointerMove(e: React.PointerEvent) {
    if (!pointersRef.current.has(e.pointerId)) return
    pointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY })

    if (pointersRef.current.size === 2 && pinchStartRef.current && stageRef.current) {
      const [p1, p2] = Array.from(pointersRef.current.values())
      const dist = Math.hypot(p2.x - p1.x, p2.y - p1.y) || 1
      const midX = (p1.x + p2.x) / 2
      const midY = (p1.y + p2.y) / 2
      const start = pinchStartRef.current
      const rect = stageRef.current.getBoundingClientRect()
      const cx0 = start.midX - (rect.left + rect.width / 2)
      const cy0 = start.midY - (rect.top + rect.height / 2)
      const nextScale = clamp(start.tf.scale * (dist / start.dist), MIN_SCALE, MAX_SCALE)
      const ratio = nextScale / start.tf.scale
      setTf({
        scale: nextScale,
        x: cx0 - (cx0 - start.tf.x) * ratio + (midX - start.midX),
        y: cy0 - (cy0 - start.tf.y) * ratio + (midY - start.midY),
      })
    } else if (pointersRef.current.size === 1 && panStartRef.current) {
      const start = panStartRef.current
      setTf({
        scale: start.tf.scale,
        x: start.tf.x + (e.clientX - start.x),
        y: start.tf.y + (e.clientY - start.y),
      })
    }
  }

  function onPointerUp(e: React.PointerEvent) {
    pointersRef.current.delete(e.pointerId)
    if (pointersRef.current.size === 1) {
      const [remaining] = Array.from(pointersRef.current.values())
      panStartRef.current = { x: remaining.x, y: remaining.y, tf }
      pinchStartRef.current = null
    } else {
      panStartRef.current = null
      pinchStartRef.current = null
    }
  }

  return (
    <>
      <div className="mermaid-frame not-prose">
        <div className="mermaid-frame-bar">
          <span className="mermaid-frame-caption">
            {caption}
            {legend ? (
              <span className="mermaid-legend-pill">
                <span className="mermaid-legend-dot" />
                {legend}
              </span>
            ) : null}
          </span>
          <button type="button" className="mermaid-action-btn" onClick={openFullscreen}>
            Fullscreen / Zoom
          </button>
        </div>
        <div
          className="mermaid-diagram mermaid-inline-canvas"
          role="button"
          tabIndex={0}
          aria-label={`Open ${caption} fullscreen`}
          onClick={openFullscreen}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ' ') openFullscreen()
          }}
          dangerouslySetInnerHTML={{ __html: svgMarkup }}
        />
      </div>

      {open && (
        <div className="mermaid-modal not-prose" role="dialog" aria-modal="true" aria-label={caption}>
          <div className="mermaid-modal-bar">
            <span className="mermaid-frame-caption">
              {caption}
              <span className="mermaid-hint"> · Pinch to zoom · Drag or 2-finger scroll to pan</span>
            </span>
            <div className="mermaid-modal-controls">
              <button
                type="button"
                className="mermaid-action-btn"
                onClick={() => zoomCenter(0.8)}
                aria-label="Zoom out"
              >
                -
              </button>
              <button type="button" className="mermaid-action-btn" onClick={resetView}>
                {Math.round(tf.scale * 100)}%
              </button>
              <button
                type="button"
                className="mermaid-action-btn"
                onClick={() => zoomCenter(1.25)}
                aria-label="Zoom in"
              >
                +
              </button>
              <button type="button" className="mermaid-action-btn" onClick={() => setOpen(false)}>
                Close (Esc)
              </button>
            </div>
          </div>
          <div
            ref={stageRef}
            className="mermaid-modal-stage"
            onPointerDown={onPointerDown}
            onPointerMove={onPointerMove}
            onPointerUp={onPointerUp}
            onPointerCancel={onPointerUp}
            onDoubleClick={(e) => {
              if (tf.scale > 1.05) resetView()
              else zoomAtPoint(1.8, e.clientX, e.clientY)
            }}
          >
            <div
              className="mermaid-modal-inner"
              style={{ transform: `translate3d(${tf.x}px, ${tf.y}px, 0) scale(${tf.scale})` }}
              dangerouslySetInnerHTML={{ __html: svgMarkup }}
            />
          </div>
        </div>
      )}
    </>
  )
}
