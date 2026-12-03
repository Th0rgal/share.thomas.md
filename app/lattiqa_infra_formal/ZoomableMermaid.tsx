'use client'

import React, { useCallback, useEffect, useId, useRef, useState } from 'react'

export default function ZoomableMermaid({
  chart,
  caption,
}: {
  chart: string
  caption: string
}) {
  const id = useId().replace(/:/g, '')
  const [svgMarkup, setSvgMarkup] = useState<string>('')
  const [open, setOpen] = useState(false)
  const [scale, setScale] = useState(1)
  const [pos, setPos] = useState({ x: 0, y: 0 })
  const dragRef = useRef<{ active: boolean; startX: number; startY: number; origX: number; origY: number }>({
    active: false,
    startX: 0,
    startY: 0,
    origX: 0,
    origY: 0,
  })

  useEffect(() => {
    let cancelled = false
    async function render() {
      if (document.fonts && document.fonts.ready) {
        await document.fonts.ready
      }
      const mermaid = (await import('mermaid')).default
      const dark = document.documentElement.classList.contains('dark')
      mermaid.initialize({
        startOnLoad: false,
        theme: dark ? 'dark' : 'neutral',
        securityLevel: 'strict',
        themeVariables: {
          fontSize: '14px',
          fontFamily: 'system-ui, -apple-system, sans-serif',
        },
        flowchart: {
          htmlLabels: true,
          useMaxWidth: true,
          nodeSpacing: 36,
          rankSpacing: 56,
          padding: 20,
          wrappingWidth: 420,
        },
      })
      const { svg } = await mermaid.render(`zm-${id}-${dark ? 'd' : 'l'}`, chart)
      if (!cancelled) setSvgMarkup(svg)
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
    setScale(1)
    setPos({ x: 0, y: 0 })
  }, [])

  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false)
      if (e.key === '+' || e.key === '=') setScale((s) => Math.min(4, +(s + 0.25).toFixed(2)))
      if (e.key === '-') setScale((s) => Math.max(0.4, +(s - 0.25).toFixed(2)))
      if (e.key === '0') resetView()
    }
    document.body.style.overflow = 'hidden'
    window.addEventListener('keydown', onKey)
    return () => {
      document.body.style.overflow = ''
      window.removeEventListener('keydown', onKey)
    }
  }, [open, resetView])

  function openFullscreen() {
    resetView()
    setOpen(true)
  }

  function onWheel(e: React.WheelEvent) {
    e.preventDefault()
    const delta = e.deltaY < 0 ? 0.18 : -0.18
    setScale((s) => Math.min(4, Math.max(0.4, +(s + delta).toFixed(2))))
  }

  function onPointerDown(e: React.PointerEvent) {
    dragRef.current = {
      active: true,
      startX: e.clientX,
      startY: e.clientY,
      origX: pos.x,
      origY: pos.y,
    }
    ;(e.currentTarget as HTMLElement).setPointerCapture(e.pointerId)
  }

  function onPointerMove(e: React.PointerEvent) {
    if (!dragRef.current.active) return
    setPos({
      x: dragRef.current.origX + (e.clientX - dragRef.current.startX),
      y: dragRef.current.origY + (e.clientY - dragRef.current.startY),
    })
  }

  function onPointerUp() {
    dragRef.current.active = false
  }

  return (
    <>
      <div className="mermaid-frame not-prose">
        <div className="mermaid-frame-bar">
          <span className="mermaid-frame-caption">{caption}</span>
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
            <span className="mermaid-frame-caption">{caption}</span>
            <div className="mermaid-modal-controls">
              <button
                type="button"
                className="mermaid-action-btn"
                onClick={() => setScale((s) => Math.max(0.4, +(s - 0.25).toFixed(2)))}
                aria-label="Zoom out"
              >
                -
              </button>
              <button type="button" className="mermaid-action-btn" onClick={resetView}>
                {Math.round(scale * 100)}%
              </button>
              <button
                type="button"
                className="mermaid-action-btn"
                onClick={() => setScale((s) => Math.min(4, +(s + 0.25).toFixed(2)))}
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
            className="mermaid-modal-stage"
            onWheel={onWheel}
            onPointerDown={onPointerDown}
            onPointerMove={onPointerMove}
            onPointerUp={onPointerUp}
            onPointerCancel={onPointerUp}
          >
            <div
              className="mermaid-modal-inner"
              style={{ transform: `translate(${pos.x}px, ${pos.y}px) scale(${scale})` }}
              dangerouslySetInnerHTML={{ __html: svgMarkup }}
            />
          </div>
        </div>
      )}
    </>
  )
}
