import { useSyncExternalStore } from 'react'
import type { SpotlightTargetIdV5 } from './sessionV5'

export interface SpotlightSnapshotV5 {
  hovered: SpotlightTargetIdV5 | null
  locked: SpotlightTargetIdV5 | null
  active: SpotlightTargetIdV5 | null
}

/**
 * Zero-cascade external pub-sub store for bidirectional 3D <-> MuscleStrip spotlighting.
 * Hovering across muscle cards or 3D meshes never re-renders the root SwimmingSession tree,
 * video wrapper, transport scrubber, or 43-chapter SVG timeline.
 */
class SpotlightStoreV5 {
  private snap: SpotlightSnapshotV5 = { hovered: null, locked: null, active: null }
  private listeners = new Set<() => void>()

  getSnapshot = (): SpotlightSnapshotV5 => this.snap

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }

  private emit(hovered: SpotlightTargetIdV5 | null, locked: SpotlightTargetIdV5 | null) {
    const active = locked ?? hovered
    if (
      this.snap.hovered === hovered &&
      this.snap.locked === locked &&
      this.snap.active === active
    ) {
      return
    }
    this.snap = { hovered, locked, active }
    this.listeners.forEach(fn => fn())
  }

  setHovered(id: SpotlightTargetIdV5 | null) {
    if (this.snap.locked !== null) {
      // Keep hovered recorded quietly without overriding locked spotlight
      if (this.snap.hovered === id) return
      this.snap = { ...this.snap, hovered: id }
      return
    }
    this.emit(id, null)
  }

  toggleLock(id: SpotlightTargetIdV5) {
    if (this.snap.locked === id) {
      this.emit(this.snap.hovered === id ? null : this.snap.hovered, null)
    } else {
      this.emit(id, id)
    }
  }

  clearAll() {
    this.emit(null, null)
  }
}

export const spotlightStoreV5 = new SpotlightStoreV5()

export function useSpotlightV5(): SpotlightSnapshotV5 {
  return useSyncExternalStore(
    spotlightStoreV5.subscribe,
    spotlightStoreV5.getSnapshot,
    spotlightStoreV5.getSnapshot,
  )
}
