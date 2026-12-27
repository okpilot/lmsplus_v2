'use client'

import { useLayoutEffect, useState } from 'react'
import {
  AlertDialog,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog'
import { Button } from '@/components/ui/button'
import { useConnectionState } from '../_hooks/use-connection-state'
import type { ConnectionStatus } from '../_utils/connection-state'
import { skipRefusedSave } from '../_utils/refused-save'
import { resumeQueue } from '../_utils/with-reconnect'
import { SaveFailedActions } from './save-failed-actions'

function signInHref(): string {
  const { pathname, search } = window.location
  return `/?next=${encodeURIComponent(pathname + search)}`
}

/** Blocks the quiz while an answer save is held or the sign-in has expired. */
export function ConnectionOverlay() {
  const { status } = useConnectionState()

  // A stale block from an earlier session page must not stay on a new one; before paint.
  useLayoutEffect(() => {
    skipRefusedSave()
    resumeQueue()
  }, [])

  const signedOut = status === 'signed-out'
  const refused = status === 'save-failed'
  return (
    // Not dismissable: open is derived from the store; onOpenChange is deliberately ignored.
    <AlertDialog open={signedOut || refused}>
      <AlertDialogContent>
        <OverlayCopy status={status} />
        {signedOut && <Button onClick={() => window.location.assign(signInHref())}>Sign in</Button>}
        {refused && <SaveFailedActions />}
      </AlertDialogContent>
    </AlertDialog>
  )
}

const COPY = {
  'save-failed': {
    title: 'Your answer was not saved',
    body: 'Try again, or continue without saving this answer.',
  },
  'signed-out': {
    title: 'Your sign-in has expired',
    body: 'Sign in again to continue. Answers not yet saved will need to be entered again.',
  },
}

function isBlockStatus(status: ConnectionStatus): status is keyof typeof COPY {
  return status in COPY
}

function OverlayCopy({ status }: Readonly<{ status: ConnectionStatus }>) {
  // Keep the last block's copy while the dialog fades out after status returns to ok.
  const [shown, setShown] = useState<keyof typeof COPY>('save-failed')
  if (isBlockStatus(status) && status !== shown) {
    setShown(status)
  }
  const copy = COPY[shown]
  return (
    <AlertDialogHeader>
      <AlertDialogTitle>{copy.title}</AlertDialogTitle>
      <AlertDialogDescription>{copy.body}</AlertDialogDescription>
    </AlertDialogHeader>
  )
}
