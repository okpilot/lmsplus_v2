import { INVALID_INPUT, isDisplayableProgressError } from '../../actions/progress-error-messages'
import { setConnectionStatus } from './connection-state'
import type { Hold } from './hold-types'

type Verdict = 'retry' | 'done'

const RETRY_DELAYS_MS = [2000, 4000]

let choose: ((verdict: Verdict) => void) | null = null

/** @internal Test-only reset for the pending choice. */
export function _resetRefusedSave() {
  choose = null
}

/** True for a failed answer save whose cause is unmapped copy: a resend may succeed. Mapped refusals and a failed input parse are final and shown inline. */
export function isTransientRefusal(error: string): boolean {
  return !isDisplayableProgressError(error) && error !== INVALID_INPUT
}

function chosen(): Promise<Verdict> {
  setConnectionStatus('save-failed')
  return new Promise((resolve) => {
    choose = (verdict) => {
      choose = null
      setConnectionStatus('ok')
      resolve(verdict)
    }
  })
}

/** The student pressed Try again: the held save is sent again. */
export function retryRefusedSave() {
  choose?.('retry')
}

/** The student pressed Continue without it: the held save is not sent again. */
export function skipRefusedSave() {
  choose?.('done')
}

type SaveResult = { success: boolean; error?: string }

/**
 * Builds the `hold` for ONE answer: it sends a transient failure (an unmapped refusal or a thrown
 * call) again twice. After that `atEnd` decides; by default it waits for the student.
 */
export function refusedAnswerHold(atEnd: () => Promise<Verdict> = chosen): Hold<SaveResult> {
  let retries = 0
  return async (outcome) => {
    if (outcome.kind === 'value') {
      const { success, error } = outcome.value
      if (success || typeof error !== 'string' || !isTransientRefusal(error)) return 'done'
    }
    const delay = RETRY_DELAYS_MS[retries]
    if (delay === undefined) return atEnd()
    retries += 1
    await new Promise((resolve) => setTimeout(resolve, delay))
    return 'retry'
  }
}
