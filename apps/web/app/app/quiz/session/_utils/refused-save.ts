import {
  INVALID_INPUT,
  isDisplayableProgressError,
  isSignInError,
  isTakeoverError,
} from '../../actions/progress-error-messages'
import { getConnectionStatus, setConnectionStatus } from './connection-state'
import type { Hold } from './hold-types'

const CHECK_DELAYS_MS = [2000, 4000]
/** The last delay repeats until the fault is FAULT_LIMIT_MS old. */
const FAULT_DELAYS_MS = [2000, 4000, 8000]
const FAULT_LIMIT_MS = 60_000

type CallResult = { success: boolean; error?: string }
type Outcome = Parameters<Hold<CallResult>>[0]
/** The start of the minute of one fault. Calls that share the object share the minute. */
type Fault = { since: number | null }

let saveFault: Fault = { since: null }

/** Called on session-page mount: a save of an earlier page keeps the fault of its own page. */
export function clearSaveFault() {
  saveFault = { since: null }
}

/** @internal Test-only reset for the module-level fault. */
export function _resetRefusedSave() {
  clearSaveFault()
}

/** True for a failed answer save whose cause is unmapped copy: a resend may succeed. Mapped refusals and a failed input parse are final and shown inline. */
export function isTransientRefusal(error: string): boolean {
  return !isDisplayableProgressError(error) && error !== INVALID_INPUT
}

/** True when the same answer is refused again after a new page. A new sign-in or claim repairs the other two. */
export function isFinalRefusal(error: string): boolean {
  return !isTransientRefusal(error) && !isSignInError(error) && !isTakeoverError(error)
}

function isTransientFailure(outcome: Outcome): boolean {
  if (outcome.kind === 'thrown') return true
  const { success, error } = outcome.value
  return !success && typeof error === 'string' && isTransientRefusal(error)
}

/** Records a failure. False when the minute is used up. A call made after its end starts a new minute. */
function hasTimeLeft(fault: Fault, createdAt: number): boolean {
  const now = Date.now()
  if (fault.since === null || createdAt - fault.since >= FAULT_LIMIT_MS) fault.since = now
  return now - fault.since < FAULT_LIMIT_MS
}

/** Sends a transient failure again after each delay, until `nextDelay` gives none. */
function resendHold(nextDelay: (retry: number) => number | undefined): Hold<CallResult> {
  let retries = 0
  return async (outcome) => {
    if (!isTransientFailure(outcome)) return 'done'
    const delay = nextDelay(retries++)
    if (delay === undefined) return 'done'
    await new Promise((resolve) => setTimeout(resolve, delay))
    return 'retry'
  }
}

/** The status is `slow` during the wait. It is set before the first `await` (see `settleWithHold`). */
function faultHold(fault: Fault): Hold<CallResult> {
  const createdAt = Date.now()
  const resend = resendHold((retry) => {
    if (!hasTimeLeft(fault, createdAt)) return undefined
    if (getConnectionStatus() === 'ok') setConnectionStatus('slow')
    return FAULT_DELAYS_MS[Math.min(retry, FAULT_DELAYS_MS.length - 1)]
  })
  return (outcome, afterOutage) => {
    if (afterOutage || !isTransientFailure(outcome)) fault.since = null
    return resend(outcome)
  }
}

/** For ONE practice check: the student waits for it, so it ends soon. */
export function checkHold(): Hold<CallResult> {
  return resendHold((retry) => CHECK_DELAYS_MS[retry])
}

/** For ONE background save. All saves share one minute, so many waiting answers do not add up. */
export function saveHold(): Hold<CallResult> {
  return faultHold(saveFault)
}

/** For ONE automatic submit: its minute starts at its own first failure. */
export function submitHold(): Hold<CallResult> {
  return faultHold({ since: null })
}
