/** Whole ms for durations: a change of the device clock does not move it. */
export function stopwatchMs(): number {
  return Math.round(performance.now())
}
