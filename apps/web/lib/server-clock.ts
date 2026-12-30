import { useSyncExternalStore } from 'react'

const ASK_EVERY_MS = 30_000
const ASK_TIMEOUT_MS = 8_000
/** The wait before the next question while the time is unknown or the server does not answer. */
export const ASK_AGAIN_MS = 2_000

/** `now` of the server, and the stopwatch of the page (`performance.now()`) at that moment. */
type ServerAnswer = Readonly<{ now: number; at: number }>

let answer: ServerAnswer | null = null
let request: Promise<number> | null = null
/** What the screens show: moves once a second and with each answer. */
let shown: number | null = null
let nextAsk: ReturnType<typeof setTimeout> | undefined
let ticker: ReturnType<typeof setInterval> | undefined
const listeners = new Set<() => void>()

function timeOf({ now, at }: ServerAnswer): number {
  return now + (performance.now() - at)
}

/** The time of the server in ms; null before its first answer. */
export function serverNow(): number | null {
  return answer && timeOf(answer)
}

function refresh() {
  shown = serverNow()
  for (const listener of [...listeners]) listener()
}

function readNow(body: unknown): number {
  if (typeof body === 'object' && body !== null && 'now' in body) {
    if (typeof body.now === 'number' && Number.isFinite(body.now)) return body.now
  }
  throw new Error('The time of the server could not be read')
}

async function fetchAnswer(): Promise<ServerAnswer> {
  const controller = new AbortController()
  const timeout = setTimeout(() => controller.abort(), ASK_TIMEOUT_MS)
  const sentAt = performance.now()
  try {
    const res = await fetch('/api/version', { signal: controller.signal, cache: 'no-store' })
    const at = (sentAt + performance.now()) / 2
    return { now: readNow(res.ok ? await res.json() : null), at }
  } finally {
    clearTimeout(timeout)
  }
}

async function ask(): Promise<number> {
  const askedAt = performance.now()
  try {
    const fresh = await fetchAnswer()
    answer = fresh
    refresh()
    return timeOf(fresh)
  } finally {
    request = null
    planNextAsk(performance.now() - askedAt)
  }
}

/** Asks the server for its time; rejects without a good answer. Callers share a running request. */
export function askServerNow(): Promise<number> {
  request ??= ask()
  return request
}

function askInBackground() {
  askServerNow().catch(() => {
    // `ask` planned the next question.
  })
}

function planNextAsk(tookMs: number) {
  clearTimeout(nextAsk)
  if (listeners.size === 0) return
  nextAsk = setTimeout(askInBackground, answer === null ? ASK_AGAIN_MS : ASK_EVERY_MS - tookMs)
}

// The stopwatch can stand still while the device sleeps.
function onWake() {
  if (document.visibilityState === 'visible') askInBackground()
}

function start() {
  shown = serverNow()
  ticker = setInterval(refresh, 1000)
  document.addEventListener('visibilitychange', onWake)
  window.addEventListener('pageshow', onWake)
  window.addEventListener('online', askInBackground)
  askInBackground()
}

function stop() {
  clearInterval(ticker)
  clearTimeout(nextAsk)
  document.removeEventListener('visibilitychange', onWake)
  window.removeEventListener('pageshow', onWake)
  window.removeEventListener('online', askInBackground)
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  if (listeners.size === 1) start()
  return () => {
    listeners.delete(listener)
    if (listeners.size === 0) stop()
  }
}

/** The time of the server, second by second; null before its first answer. */
export function useServerNow(): number | null {
  return useSyncExternalStore(
    subscribe,
    () => shown,
    () => null,
  )
}

const subscribeNothing = () => () => {}

/** The last answer of the server: renders with each new answer, not each second. */
export function useServerAnswer(enabled = true): ServerAnswer | null {
  return useSyncExternalStore(
    enabled ? subscribe : subscribeNothing,
    () => answer,
    () => null,
  )
}
