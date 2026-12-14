'use client'

import { useRef, useState } from 'react'
import { anglesAt, editable, fadeFrames, limits, type Edit } from './editor'

type Props = {
  loop: number
  model: string
  frame: number
  edits: Edit[]
  onChange: (edits: Edit[]) => void
  pause: () => void
  seek: (frame: number) => void
}

function exportEdits(edits: Edit[]) {
  const blob = new Blob([JSON.stringify({ version: 1, edits }, null, 2)], { type: 'application/json' })
  const link = document.createElement('a')
  link.href = URL.createObjectURL(blob)
  link.download = 'swim-pose-edits.json'
  link.click()
  setTimeout(() => URL.revokeObjectURL(link.href), 1000)
}

export default function PoseEditor(props: Props) {
  return (
    <section className="pose-editor" aria-label="Pose editor">
      <strong>Pose editor · Loop {props.loop} · {props.model}</strong>
      <p>Manual offsets stay in this browser. They change the 3D replay only.
        The source pose, power and muscle estimates stay unchanged.</p>
      {editable(props.model)
        ? <Controls key={`${props.loop}/${props.model}`} {...props} />
        : <p>This replay is read-only.</p>}
      <button type="button" disabled={!props.edits.length} onClick={() => exportEdits(props.edits)}>
        Export all edits as JSON ({props.edits.length})
      </button>
    </section>
  )
}

function Controls({ loop, model, frame, edits, onChange, pause, seek }: Props) {
  const [side, setSide] = useState<Edit['side']>('L')
  const [history, setHistory] = useState<{ edits: Edit[], side: Edit['side'], frame: number }[]>([])
  const dragging = useRef(false)
  const at = Math.round(frame)
  const local = edits.filter(key => key.loop === loop && key.model === model)
  const keys = local.filter(key => key.side === side).sort((a, b) => a.frame - b.frame)
  const current = keys.find(key => key.frame === at)
  const previous = keys.filter(key => key.frame < at).at(-1)
  const next = keys.find(key => key.frame > at)
  const angles = anglesAt(keys, loop, model, at, side)

  function change(updated: Edit[], merge = false) {
    pause()
    if (!merge) {
      setHistory(stack => [...stack.slice(-49), { edits, side, frame: at }])
    }
    onChange(updated)
  }

  function setKey(values: typeof angles, merge = false) {
    const key = { loop, model, frame: at, side, ...values }
    change(current ? edits.map(item => item === current ? key : item) : [...edits, key], merge)
  }

  function goTo(key: Edit) {
    pause()
    seek(key.frame)
  }

  function undo() {
    const last = history.at(-1)
    if (!last) return
    pause()
    setHistory(history.slice(0, -1))
    setSide(last.side)
    seek(last.frame)
    onChange(last.edits)
  }

  return (
    <>
      <div>
        {(['L', 'R'] as const).map(s => (
          <button type="button" key={s} aria-pressed={side === s} onClick={() => { pause(); setSide(s) }}>
            {s === 'L' ? 'Left' : 'Right'} arm ({local.filter(key => key.side === s).length})
          </button>
        ))}
      </div>
      <div>
        <button type="button" disabled={!previous} onClick={() => previous && goTo(previous)}>← Previous key</button>
        <span> Frame {at}{current && ' · Keyframe'} </span>
        <button type="button" disabled={!next} onClick={() => next && goTo(next)}>Next key →</button>
      </div>
      <p>Drag to set a keyframe. Offsets fade over {fadeFrames} frames and blend between nearby keys.</p>
      {(['shoulder', 'elbow', 'wrist'] as const).map(joint => {
        const value = Math.round(angles[joint])
        return (
          <label key={joint}>
            {joint === 'shoulder' ? 'Shoulder flexion' : joint === 'elbow' ? 'Elbow flexion' : 'Wrist pitch'}
            <input
              type="range" min={-limits[joint]} max={limits[joint]} step={1} value={value}
              aria-valuetext={`${value} degrees`}
              onPointerDown={() => { pause(); dragging.current = false }}
              onPointerUp={() => { dragging.current = false }}
              onPointerCancel={() => { dragging.current = false }}
              onBlur={() => { dragging.current = false }}
              onKeyDown={() => { dragging.current = false }}
              onChange={event => {
                setKey({ ...angles, [joint]: event.currentTarget.valueAsNumber }, dragging.current)
                dragging.current = true
              }}
            />
            <output>{value > 0 ? '+' : ''}{value}°</output>
          </label>
        )
      })}
      <div>
        <button type="button" disabled={!!current} onClick={() => setKey(angles)}>Set key</button>
        <button type="button" disabled={!current} onClick={() => change(edits.filter(key => key !== current))}>
          Clear key
        </button>
        <button type="button" disabled={!keys.length}
          onClick={() => change(edits.filter(key => key.loop !== loop || key.model !== model || key.side !== side))}>
          Clear {side === 'L' ? 'left' : 'right'} arm
        </button>
        <button type="button" disabled={!history.length} onClick={undo}>Undo</button>
      </div>
    </>
  )
}
