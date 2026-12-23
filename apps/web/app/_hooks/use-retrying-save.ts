'use client'

import { useEffect, useRef, useState } from 'react'
import { waitForRetry, wakeRetryWaiters } from '@/app/app/quiz/session/_utils/retry-wait'
import type { ActionResult } from '@/lib/action-result'

export type SaveState =
  | { kind: 'idle' }
  | { kind: 'saving' }
  | { kind: 'retrying' }
  | { kind: 'saved'; at: number }
  | { kind: 'refused'; error: string }

export const SAVE_FAULT = 'Your changes were not saved. Your text is still here. Try again.'

type Save<T> = (values: T) => Promise<ActionResult>

/** A failed `fetch` throws a TypeError; a server error reaches the browser as a plain Error. */
function isNetworkFault(error: unknown): boolean {
  return error instanceof TypeError || !navigator.onLine
}

async function attempt<T>(save: Save<T>, values: T): Promise<ActionResult | 'network-fault'> {
  try {
    return await save(values)
  } catch (error) {
    if (isNetworkFault(error)) return 'network-fault'
    console.error('[useRetryingSave] save failed:', error)
    return { success: false, error: SAVE_FAULT }
  }
}

/**
 * Saves form values. A network fault is sent again with growing waits until it lands or the
 * person leaves the page; a refusal is never sent again. A submit during a wait replaces the
 * waiting values and sends at once. `save` must be safe to send twice.
 */
export function useRetryingSave<T>(save: Save<T>, onSaved: (values: T) => void) {
  const [state, setState] = useState<SaveState>({ kind: 'idle' })
  const running = useRef(false)
  const waiting = useRef<T | null>(null)
  const left = useRef(false)

  useEffect(() => {
    left.current = false
    return () => {
      left.current = true
    }
  }, [])

  async function sendUntilAnswered(first: T) {
    waiting.current = first
    for (let waits = 0; !left.current; waits++) {
      const values = waiting.current as T
      const result = await attempt(save, values)
      if (result !== 'network-fault') return { result, values }
      if (left.current) break
      setState({ kind: 'retrying' })
      await waitForRetry(waits)
    }
    return null
  }

  async function submit(values: T) {
    if (running.current) {
      if (state.kind === 'retrying') {
        waiting.current = values
        wakeRetryWaiters()
      }
      return
    }
    running.current = true
    setState({ kind: 'saving' })
    const answer = await sendUntilAnswered(values)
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
