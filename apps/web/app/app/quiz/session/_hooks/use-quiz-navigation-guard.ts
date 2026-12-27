import { useEffect, useSyncExternalStore } from 'react'
import { useNavigationGuard } from '../../_hooks/use-navigation-guard'
import { getConnectionStatus, subscribeConnection } from '../_utils/connection-state'
import { isRunnerExiting, resetRunnerExit, subscribeRunnerExit } from '../_utils/runner-exit'
import { useBackGuard } from './use-back-guard'
import { isConnectionBlocked } from './use-connection-state'

const isSignedOut = () => getConnectionStatus() === 'signed-out'

type Opts = { submitted: boolean; takenOver: boolean; onAttempt: () => void }

/**
 * An expired sign-in releases only the prompt for refresh and close, because the Sign in button leaves
 * the page. While the connection overlay shows, Back stays guarded and opens no dialog.
 */
export function useQuizNavigationGuard({ submitted, takenOver, onAttempt }: Readonly<Opts>) {
  const signedOut = useSyncExternalStore(subscribeConnection, isSignedOut, isSignedOut)
  const exiting = useSyncExternalStore(subscribeRunnerExit, isRunnerExiting, isRunnerExiting)
  // Start guarded even if an unmounted runner's exit marked late; re-arm once this one is gone.
  useEffect(() => {
    resetRunnerExit()
    return resetRunnerExit
  }, [])
  useNavigationGuard(!signedOut && !submitted && !takenOver && !exiting, isRunnerExiting)
  const guardedAttempt = () => {
    if (!isConnectionBlocked()) onAttempt()
  }
  useBackGuard(!submitted && !takenOver && !exiting, guardedAttempt)
}
