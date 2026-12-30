import { useSyncExternalStore } from 'react'

const ASK_EVERY_MS = 30_000
const ASK_TIMEOUT_MS = 8_000
/** The wait before the next question while the time is unknown or the server does not answer. */
const ASK_AGAIN_MS = 2_000

/** A time of the server, and the stopwatch of the page (`performance.now()`) at that moment. */
type ServerAnswer = Readonly<{ now: number; at: number }>

/** The clock: an answer of the server, which the stopwatch carries on. */
let answer: ServerAnswer | null = null
let request: AbortController | null = null
/** What the screens show: moves once a second and with each answer. */
let shown: number | null = null
let nextAsk: ReturnType<typeof setTimeout> | undefined
let ticker: ReturnType<typeof setInterval> | undefined
const listeners = new Set<() => void>()

function timeAt(stopwatch: number): number | null {
  return answer && answer.now + (stopwatch - answer.at)
}

/** The time of the server in ms; null before its first answer. */
export function serverNow(): number | null {
  return timeAt(performance.now())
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

async function fetchAnswer(controller: AbortController): Promise<ServerAnswer> {
  const timeout = setTimeout(() => controller.abort(), ASK_TIMEOUT_MS)
  try {
    const res = await fetch('/api/version', { signal: controller.signal, cache: 'no-store' })
    // Late by the way back of the answer, so an answer is never ahead of the server.
    const at = performance.now()
    const now = readNow(res.ok ? await res.json() : null)
    controller.signal.throwIfAborted()
    return { now, at }
  } finally {
    clearTimeout(timeout)
  }
}

/**
 * At its arrival the true time lies between `now` and `now` + the time of the request. A clock in
 * this range stays, so a slow answer does not move it back.
 */
function takeAnswer(fresh: ServerAnswer, askedAt: number) {
  const running = timeAt(fresh.at)
  const stays =
    running !== null && running >= fresh.now && running <= fresh.now + (fresh.at - askedAt)
  answer = stays ? { now: running, at: fresh.at } : fresh
  refresh()
}

/** Asks the server for its time, one question at a time, and plans the next question. */
async function ask() {
  if (request) return
  const controller = new AbortController()
  request = controller
  const askedAt = performance.now()
  let nextMs = ASK_AGAIN_MS
  try {
    takeAnswer(await fetchAnswer(controller), askedAt)
    nextMs = ASK_EVERY_MS - (performance.now() - askedAt)
  } catch {
    // The clock runs on; the next question comes after `ASK_AGAIN_MS`.
  } finally {
    // A wake can have replaced this question.
    if (request === controller) {
      request = null
      planNextAsk(nextMs)
    }
  }
}

function planNextAsk(ms: number) {
  clearTimeout(nextAsk)
  if (listeners.size > 0) nextAsk = setTimeout(ask, ms)
}

// The stopwatch can stand still while the device sleeps, so a request from before is worth nothing.
function askAnew() {
  request?.abort()
  request = null
  void ask()
}

function onWake() {
  if (document.visibilityState === 'visible') askAnew()
}

function start() {
  shown = serverNow()
  ticker = setInterval(refresh, 1000)
  document.addEventListener('visibilitychange', onWake)
  window.addEventListener('pageshow', onWake)
  window.addEventListener('online', askAnew)
  void ask()
}

function stop() {
  shown = null
  clearInterval(ticker)
  clearTimeout(nextAsk)
  document.removeEventListener('visibilitychange', onWake)
  window.removeEventListener('pageshow', onWake)
  window.removeEventListener('online', askAnew)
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

/** True once the clock of the server reaches `ms`; renders only when the value changes. */
export function useServerTimeReached(ms: number | null): boolean {
  return useSyncExternalStore(
    subscribe,
    () => ms !== null && shown !== null && shown >= ms,
    () => false,
  )
}

const subscribeNothing = () => () => {}

/** The day of the server in UTC, as an ISO date; null before its first answer. */
export function useServerToday(enabled = true): string | null {
  return useSyncExternalStore(
    enabled ? subscribe : subscribeNothing,
    () => (shown === null ? null : new Date(shown).toISOString().slice(0, 10)),
    () => null,
  )
}

/** An answer of the server: a new object, and a render, with each good answer, not each second. */
export function useServerAnswer(enabled = true): ServerAnswer | null {
  return useSyncExternalStore(
    enabled ? subscribe : subscribeNothing,
    () => answer,
    () => null,
  )
}
