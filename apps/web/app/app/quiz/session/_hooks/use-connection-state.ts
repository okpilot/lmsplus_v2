import { useSyncExternalStore } from 'react'
import {
  type ConnectionSnapshot,
  getConnectionSnapshot,
  getConnectionStatus,
  subscribeConnection,
} from '../_utils/connection-state'
import { unsentAreStored } from '../_utils/unsent-answers'

export function useConnectionState(): ConnectionSnapshot {
  return useSyncExternalStore(subscribeConnection, getConnectionSnapshot, getConnectionSnapshot)
}

/** Non-reactive read of the connection overlay's blocking predicate. */
export function isConnectionBlocked(): boolean {
  return getConnectionStatus() === 'signed-out'
}

/** True while the connection overlay blocks the quiz (signed out). */
export function useConnectionBlocked(): boolean {
  return useSyncExternalStore(subscribeConnection, isConnectionBlocked, isConnectionBlocked)
}

/** False when a new page would lose an answer that is not sent yet. The send that follows each write updates it. */
export function useUnsentAreStored(): boolean {
  return useSyncExternalStore(subscribeConnection, unsentAreStored, () => true)
}
