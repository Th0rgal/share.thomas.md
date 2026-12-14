// The montage omits the swim between laps. Fade the anatomy through each
// discontinuity rather than interpolating between unrelated wall positions.
export function cutOpacity(t: number, start: number, end: number, total: number) {
  const distance = Math.min(start > 0 ? t - start : Infinity, end < total - 0.001 ? end - t : Infinity)
  const u = Math.min(1, Math.max(0, distance / 0.18))
  return u * u * (3 - 2 * u)
}

// Integrate a first-order camera follower for a target moving linearly
// between samples. A 250 ms dropped frame then has the same result as
// fifteen regular frames at constant velocity.
export function followCamera(camera: number, previous: number, target: number, seconds: number) {
  if (seconds <= 0) return camera
  const dt = seconds / 0.12
  const alpha = -Math.expm1(-dt)
  return camera + (previous - camera) * alpha + (target - previous) * (1 - alpha / dt)
}
