'use client'

import { type RefObject, useEffect, useRef, useState } from 'react'
import { SIGN_IN } from '@/app/app/quiz/actions/progress-error-messages'
import { classifyFailure } from '@/app/app/quiz/session/_utils/classify-failure'
import {
  TRUSTED_NETWORK_FAILS,
  waitForRetry,
  wakeRetryWaiters,
} from '@/app/app/quiz/session/_utils/retry-wait'
import type { ActionResult } from '@/lib/action-result'

export type SaveState =
  | { kind: 'idle' }
  | { kind: 'saving' }
  | { kind: 'retrying' }
  | { kind: 'saved'; at: number }
  | { kind: 'refused'; error: string }

export const SAVE_FAULT = 'Your changes were not saved. Your text is still here. Try again.'

type Save<T> = (values: T) => Promise<ActionResult>

/**
 * A failed `fetch` throws a TypeError; a server error reaches the browser as a plain Error.
 * `fails` counts the failures in a row before this one: after the trusted ones, the connection
 * probe decides, because a TypeError can also be a fault of the app.
 */
async function failureKind(error: unknown, fails: number) {
  if (!navigator.onLine) return 'offline'
  if (!(error instanceof TypeError)) return 'server'
  return fails < TRUSTED_NETWORK_FAILS ? 'offline' : classifyFailure(undefined, false)
}

type Attempt<T> = { save: Save<T>; values: T; fails: number }

async function attempt<T>({ save, values, fails }: Attempt<T>) {
  try {
    return await save(values)
  } catch (error) {
    const kind = await failureKind(error, fails)
    if (kind === 'offline') return 'network-fault'
    if (kind === 'signed-out') return { success: false, error: SIGN_IN } as const
    console.error('[useRetryingSave] save failed:', error)
    return { success: false, error: SAVE_FAULT } as const
  }
}

type Sending<T> = {
  save: Save<T>
  first: T
  newer: RefObject<{ values: T } | null>
  left: RefObject<boolean>
  setState: (state: SaveState) => void
}

/** Returns the answer to the last submitted values, or null when the person left the page. */
async function sendUntilAnswered<T>({ save, first, newer, left, setState }: Sending<T>) {
  let values = first
  let fails = 0
  while (!left.current) {
    const result = await attempt({ save, values, fails })
    if (result === 'network-fault') {
      if (left.current) break
      setState({ kind: 'retrying' })
      await waitForRetry(fails)
      fails += 1
    } else {
      if (!newer.current) return { result, values }
      setState({ kind: 'saving' })
      fails = 0
    }
    values = newer.current ? newer.current.values : values
    newer.current = null
  }
  return null
}

/**
 * Saves form values. A network fault is sent again with growing waits until it lands or the
 * person leaves the page; a refusal is never sent again. Values submitted meanwhile replace the
 * older ones: at once during a wait, else after the answer to the older ones, which is not shown.
 * `save` must be safe to send twice.
 */
export function useRetryingSave<T>(save: Save<T>, onSaved: (values: T) => void) {
  const [state, setState] = useState<SaveState>({ kind: 'idle' })
  const running = useRef(false)
  const newer = useRef<{ values: T } | null>(null)
  const left = useRef(false)

  useEffect(() => {
    left.current = false
    return () => {
      left.current = true
    }
  }, [])

  async function submit(values: T) {
    if (running.current) {
      if (state.kind === 'retrying') {
        newer.current = { values }
        wakeRetryWaiters()
      }
      return
    }
    running.current = true
    setState({ kind: 'saving' })
    const answer = await sendUntilAnswered({ save, first: values, newer, left, setState })
    running.current = false
    if (!answer || left.current) return
    if (!answer.result.success) {
      setState({ kind: 'refused', error: answer.result.error })
      return
    }
    setState({ kind: 'saved', at: Date.now() })
    onSaved(answer.values)
  }

  /** Shows a refusal that needs no request, such as a format error of the form. */
  function refuse(error: string) {
    if (!running.current) setState({ kind: 'refused', error })
  }

  return { state, submit, refuse }
}
