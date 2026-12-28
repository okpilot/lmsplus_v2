import { useSyncExternalStore } from 'react'
import {
  type ConnectionSnapshot,
  getConnectionSnapshot,
  getConnectionStatus,
  subscribeConnection,
} from '../_utils/connection-state'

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
