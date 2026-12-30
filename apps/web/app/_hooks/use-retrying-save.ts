'use client'

import { type RefObject, useEffect, useRef, useState } from 'react'
import { SIGN_IN } from '@/app/app/quiz/actions/progress-error-messages'
import { classifyFailure } from '@/app/app/quiz/session/_utils/classify-failure'
import {
  TRUSTED_NETWORK_FAILS,
  waitForRetry,
  wakeRetryWaiters,
} from '@/app/app/quiz/session/_utils/retry-wait'
import { ATTEMPT_TIMEOUT_MS } from '@/app/app/quiz/session/_utils/with-reconnect'
import type { TimedSaveResult } from '@/lib/action-result'
import { SAVE_FAULT } from '@/lib/save-fault'

export type SaveState =
  | { kind: 'idle' }
  | { kind: 'saving' }
  | { kind: 'retrying' }
  /** The request is open for longer than `ATTEMPT_TIMEOUT_MS`. Its answer still counts. */
  | { kind: 'slow' }
  | { kind: 'saved'; at: number }
  | { kind: 'refused'; error: string }

type Save<T> = (values: T) => Promise<TimedSaveResult>

/**
 * A failed `fetch` throws a TypeError; a server error reaches the browser as a plain Error.
 * `fails` counts the failures in a row before this one. The connection probe decides, except for
 * the first TypeErrors: the link can be back before the probe runs.
 */
async function failureKind(error: unknown, fails: number) {
  const responded = !(error instanceof TypeError)
  if (!responded && fails < TRUSTED_NETWORK_FAILS) return 'offline'
  return classifyFailure(undefined, responded)
}

type SlowTimer = RefObject<ReturnType<typeof setTimeout> | undefined>

type Request<T> = { save: Save<T>; values: T; slowTimer: SlowTimer; onSlow: () => void }

async function request<T>({ save, values, slowTimer, onSlow }: Request<T>) {
  slowTimer.current = setTimeout(onSlow, ATTEMPT_TIMEOUT_MS)
  try {
    return await save(values)
  } finally {
    clearTimeout(slowTimer.current)
  }
}

async function attempt<T>({ fails, ...sent }: Request<T> & { fails: number }) {
  try {
    return await request(sent)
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
  slowTimer: SlowTimer
  setState: (state: SaveState) => void
}

/** Returns the answer to the last submitted values, or null when the person left the page. */
async function sendUntilAnswered<T>(sending: Sending<T>) {
  const { save, first, newer, left, slowTimer, setState } = sending
  const onSlow = () => setState({ kind: 'slow' })
  let values = first
  let fails = 0
  while (!left.current) {
    const result = await attempt({ save, values, fails, slowTimer, onSlow })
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

/** `left` is true after the person left the page; no timer runs then. */
function useLeaving() {
  const left = useRef(false)
  const slowTimer: SlowTimer = useRef(undefined)

  useEffect(() => {
    left.current = false
    return () => {
      left.current = true
      clearTimeout(slowTimer.current)
    }
  }, [])

  return { left, slowTimer }
}

/**
 * Saves form values. A network fault is sent again with growing waits until it lands or the
 * person leaves the page; a refusal is never sent again. Values submitted while the state is
 * `retrying` or `slow` replace the older ones: at once during a wait, else after the answer to the
 * older ones, which is not shown. A submit while the state is `saving` is ignored.
 * `save` must be safe to send twice.
 */
export function useRetryingSave<T>(save: Save<T>, onSaved: (values: T) => void) {
  const [state, setState] = useState<SaveState>({ kind: 'idle' })
  const running = useRef(false)
  const newer = useRef<{ values: T } | null>(null)
  const { left, slowTimer } = useLeaving()

  async function submit(values: T) {
    if (running.current) {
      if (state.kind === 'retrying' || state.kind === 'slow') {
        newer.current = { values }
        wakeRetryWaiters()
      }
      return
    }
    running.current = true
    setState({ kind: 'saving' })
    const answer = await sendUntilAnswered({
      save,
      first: values,
      newer,
      left,
      slowTimer,
      setState,
    })
    running.current = false
    if (!answer || left.current) return
    if (!answer.result.success) {
      setState({ kind: 'refused', error: answer.result.error })
      return
    }
    setState({ kind: 'saved', at: answer.result.savedAt })
    onSaved(answer.values)
  }

  /** Shows a refusal that needs no request, such as a format error of the form. */
  function refuse(error: string) {
    if (!running.current) setState({ kind: 'refused', error })
  }

  return { state, submit, refuse }
}
