'use client'

import { useLayoutEffect } from 'react'
import {
  AlertDialog,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog'
import { Button } from '@/components/ui/button'
import { useConnectionState, useUnsentAreStored } from '../_hooks/use-connection-state'
import { clearSaveFault } from '../_utils/refused-save'
import { resumeQueue } from '../_utils/with-reconnect'

function signInHref(): string {
  const { pathname, search } = window.location
  return `/?next=${encodeURIComponent(pathname + search)}`
}

/** Blocks the quiz while the sign-in has expired. */
export function ConnectionOverlay() {
  const { status } = useConnectionState()
  const stored = useUnsentAreStored()

  // A stale state from an earlier session page must not stay on a new one; before paint.
  useLayoutEffect(() => {
    clearSaveFault()
    resumeQueue()
  }, [])

  return (
    // Not dismissable: open is derived from the store; onOpenChange is deliberately ignored.
    <AlertDialog open={status === 'signed-out'}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>Your sign-in has expired</AlertDialogTitle>
          <AlertDialogDescription>
            Sign in again to continue.{' '}
            {stored
              ? 'Your answers that are not saved yet are sent after that.'
              : 'Answers not yet saved will need to be entered again.'}
          </AlertDialogDescription>
        </AlertDialogHeader>
        <Button onClick={() => window.location.assign(signInHref())}>Sign in</Button>
      </AlertDialogContent>
    </AlertDialog>
  )
}
