import { useRef, useState, useTransition } from 'react'

const CHECK_TIMEOUT_MS = 15_000

async function isOnline(): Promise<boolean> {
  try {
    const res = await fetch('/api/version', {
      cache: 'no-store',
      signal: AbortSignal.timeout(CHECK_TIMEOUT_MS),
    })
    return res.ok
  } catch {
    return false
  }
}

/** Runs `run` only when the server answers: a refresh that fails leaves the page for a browser error. */
export function useOnlineRetry(run: () => void) {
  const [checking, setChecking] = useState(false)
  const [offline, setOffline] = useState(false)
  const [running, startTransition] = useTransition()
  const started = useRef(false)

  async function retry() {
    if (started.current) return
    started.current = true
    setChecking(true)
    const online = await isOnline()
    setOffline(!online)
    if (online) startTransition(run)
    setChecking(false)
    started.current = false
  }

  return { retry, pending: checking || running, offline }
}
