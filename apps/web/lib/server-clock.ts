import { useSyncExternalStore } from 'react'

const ASK_EVERY_MS = 30_000
const ASK_TIMEOUT_MS = 8_000
/** The wait before the next question while the time is unknown or the server does not answer. */
const ASK_AGAIN_MS = 2_000

/** `now` of the server, and the stopwatch of the page (`performance.now()`) at that moment. */
type ServerAnswer = Readonly<{ now: number; at: number }>

let answer: ServerAnswer | null = null
let request: Readonly<{ controller: AbortController; now: Promise<number> }> | null = null
/** What the screens show: moves once a second and with each answer. */
let shown: number | null = null
/** `offline`: no answer from the network. `slow`: an answer without a time, such as an HTTP error. */
type ServerTrouble = 'offline' | 'slow' | null

/** What the last question met. */
let trouble: ServerTrouble = null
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

function setTrouble(next: ServerTrouble) {
  // Without a screen that listens, the next one would start with an old value.
  if (next === trouble || listeners.size === 0) return
  trouble = next
  refresh()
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
    // Late by the way back of the answer, so the clock is never ahead of the server.
    const at = performance.now()
    const now = readNow(res.ok ? await res.json() : null)
    controller.signal.throwIfAborted()
    return { now, at }
  } finally {
    clearTimeout(timeout)
  }
}

async function ask(controller: AbortController): Promise<number> {
  const askedAt = performance.now()
  let nextMs = ASK_AGAIN_MS
  let met: ServerTrouble = null
  try {
    const fresh = await fetchAnswer(controller)
    answer = fresh
    refresh()
    nextMs = ASK_EVERY_MS - (performance.now() - askedAt)
    return timeOf(fresh)
  } catch (error) {
    // A wake replaced this request: its callers get the answer to the new one.
    if (request?.controller !== controller) return askServerNow()
    // `fetch` throws a TypeError without a network; the time limit aborts.
    met = error instanceof TypeError || controller.signal.aborted ? 'offline' : 'slow'
    throw error
  } finally {
    if (request?.controller === controller) {
      request = null
      setTrouble(met)
      planNextAsk(nextMs)
    }
  }
}

/** Asks the server for its time; rejects without a good answer. Callers share a running request. */
export function askServerNow(): Promise<number> {
  if (!request) {
    const controller = new AbortController()
    request = { controller, now: ask(controller) }
  }
  return request.now
}

function askInBackground() {
  askServerNow().catch(() => {
    // `ask` planned the next question.
  })
}

function planNextAsk(ms: number) {
  clearTimeout(nextAsk)
  if (listeners.size > 0) nextAsk = setTimeout(askInBackground, ms)
}

// The stopwatch can stand still while the device sleeps, so a request from before is worth nothing.
function askAnew() {
  request?.controller.abort()
  request = null
  askInBackground()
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
  askInBackground()
}

function stop() {
  shown = null
  trouble = null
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

/** The last answer of the server: renders with each new answer, not each second. */
export function useServerAnswer(enabled = true): ServerAnswer | null {
  return useSyncExternalStore(
    enabled ? subscribe : subscribeNothing,
    () => answer,
    () => null,
  )
}

/** What the last question to the server met; null after a good answer. */
export function useServerTrouble(enabled = true): ServerTrouble {
  return useSyncExternalStore(
    enabled ? subscribe : subscribeNothing,
    () => (enabled ? trouble : null),
    () => null,
  )
}
