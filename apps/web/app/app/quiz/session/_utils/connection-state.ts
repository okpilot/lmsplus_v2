import { stopwatchMs } from './stopwatch'

export type ConnectionStatus = 'ok' | 'offline' | 'slow' | 'signed-out'
export type ConnectionSnapshot = {
  status: ConnectionStatus
  pending: number
  /** When the calls began to wait, on the stopwatch of the page. A change between `offline` and `slow` keeps it. */
  waitingSince: number | null
}

const START: ConnectionSnapshot = { status: 'ok', pending: 0, waitingSince: null }

let snapshot = START
const listeners = new Set<() => void>()

/** True while a call waits for the connection or for a slow answer. */
export function isWaiting(status: ConnectionStatus): status is 'offline' | 'slow' {
  return status === 'offline' || status === 'slow'
}

function update(next: Partial<Pick<ConnectionSnapshot, 'status' | 'pending'>>) {
  const { status, pending } = { ...snapshot, ...next }
  if (status === snapshot.status && pending === snapshot.pending) return
  const waitingSince = isWaiting(status) ? (snapshot.waitingSince ?? stopwatchMs()) : null
  snapshot = { status, pending, waitingSince }
  for (const listener of [...listeners]) listener()
}

/** @internal Test-only reset for the module-level state. */
export function _resetConnectionState() {
  snapshot = START
  listeners.clear()
}

export function getConnectionSnapshot(): ConnectionSnapshot {
  return snapshot
}

export function getConnectionStatus(): ConnectionStatus {
  return snapshot.status
}

export function subscribeConnection(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

export function setConnectionStatus(status: ConnectionStatus): void {
  update({ status })
}

export function adjustPending(delta: number): void {
  update({ pending: Math.max(0, snapshot.pending + delta) })
}
