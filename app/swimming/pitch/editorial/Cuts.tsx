'use client'

import { useRef, useState } from 'react'
import styles from './review.module.css'

const cuts = [
  { id: 'a', name: 'Essay', duration: 14 },
  { id: 'b', name: 'Field notes', duration: 14 },
  { id: 'c', name: 'Diary', duration: 14 },
  { id: 'd', name: 'Session', duration: 20 },
]

export function Cuts() {
  const [selected, setSelected] = useState(3)
  const { duration } = cuts[selected]
  const [time, setTime] = useState(0)
  const [running, setRunning] = useState(false)
  const players = useRef<Array<HTMLVideoElement | null>>([])

  function toggle() {
    const player = players.current[selected]
    if (!player) return
    if (player.paused) void player.play().catch(() => { player.controls = true })
    else player.pause()
  }

  function switchTo(index: number) {
    const from = players.current[selected]
    const to = players.current[index]
    if (!from || !to || index === selected) return
    const playing = !from.paused
    from.pause()
    to.preload = 'auto'
    const nextTime = from.ended || from.currentTime >= cuts[index].duration ? 0 : from.currentTime
    to.currentTime = nextTime
    setTime(nextTime)
    setSelected(index)
    if (playing) void to.play().catch(() => { setRunning(false) })
  }

  return (
    <>
      <div className={styles.choices} role="group" aria-label="Compare at the same time in the film">
        {cuts.map(({ id, name }, index) => (
          <button key={id} aria-pressed={selected === index} onClick={() => switchTo(index)}>
            <span>{id.toUpperCase()}</span> {name}
          </button>
        ))}
      </div>
      {cuts.map(({ id, name }, index) => (
        <video key={id} ref={player => { players.current[index] = player }}
          hidden={index !== selected} playsInline muted onClick={toggle}
          onPlay={() => setRunning(true)}
          onPause={() => { if (index === selected) setRunning(false) }}
          onTimeUpdate={event => { if (index === selected) setTime(event.currentTarget.currentTime) }}
          preload={index === selected ? 'auto' : 'none'}
          aria-label={name + ', ' + cuts[index].duration + ' seconds, silent with subtitles'}
          src={'/swimming/pitch/editorial/' + id + '.mp4'} />
      ))}
      <div className={styles.transport}>
        <button onClick={toggle}>{running ? 'Pause' : 'Play'}</button>
        <input aria-label="Film position in seconds" type="range" min={0} max={duration} step={1 / 30}
          value={time} onChange={event => {
            const player = players.current[selected]
            if (player) player.currentTime = event.target.valueAsNumber
            setTime(event.target.valueAsNumber)
          }} />
        <span>{time.toFixed(1)} / {duration} s</span>
      </div>
      <div className={styles.links}>
        <span>Cut D includes the full session summary.</span>
        <a download href={'/swimming/pitch/editorial/' + cuts[selected].id + '.mp4'}>Download {cuts[selected].id.toUpperCase()}</a>
      </div>
    </>
  )
}
