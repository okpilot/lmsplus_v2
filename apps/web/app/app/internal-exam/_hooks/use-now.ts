import { useSyncExternalStore } from 'react'

const STEP_MS = 10_000

function subscribe(onChange: () => void): () => void {
  const timer = setInterval(onChange, STEP_MS)
  document.addEventListener('visibilitychange', onChange)
  return () => {
    clearInterval(timer)
    document.removeEventListener('visibilitychange', onChange)
  }
}

const getSnapshot = () => Math.floor(Date.now() / STEP_MS) * STEP_MS
const getServerSnapshot = (): number | null => null

/** The clock floored to 10 s; `null` on the server and during hydration. */
export function useNow(): number | null {
  return useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot)
}
