import {
  INVALID_INPUT,
  isDisplayableProgressError,
  isSignInError,
  isTakeoverError,
} from '../../actions/progress-error-messages'
import { getConnectionStatus, setConnectionStatus } from './connection-state'
import type { Hold } from './hold-types'
import { stopwatchMs } from './stopwatch'

const CHECK_DELAYS_MS = [2000, 4000]
/** The last delay repeats until the fault reaches its limit. */
const FAULT_DELAYS_MS = [2000, 4000, 8000]
const FAULT_LIMIT_MS = 60_000
/** The server takes answers for 30 s after the end of the time, so a last send ends soon. */
const LAST_SEND_LIMIT_MS = 6_000

type CallResult = { success: boolean; error?: string }
type Outcome = Parameters<Hold<CallResult>>[0]
/** The start of one fault. Calls that share the object share its time limit. */
type Fault = { since: number | null }

let saveFault: Fault = { since: null }
let lastSendFault: Fault = { since: null }

/** Called on session-page mount: a save of an earlier page keeps the fault of its own page. */
export function clearSaveFault() {
  saveFault = { since: null }
  lastSendFault = { since: null }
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

/** Records a failure. False when the limit is used up. A call made after its end starts a new fault. */
function hasTimeLeft(fault: Fault, createdAt: number, limitMs: number): boolean {
  const now = stopwatchMs()
  if (fault.since === null || createdAt - fault.since >= limitMs) fault.since = now
  return now - fault.since < limitMs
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
function faultHold(fault: Fault, limitMs = FAULT_LIMIT_MS): Hold<CallResult> {
  const createdAt = stopwatchMs()
  const resend = resendHold((retry) => {
    if (!hasTimeLeft(fault, createdAt, limitMs)) return undefined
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

/** For ONE background save. All saves share one minute, so many waiting answers do not add up. Last sends share 6 s. */
export function saveHold(isLastSend = false): Hold<CallResult> {
  return isLastSend ? faultHold(lastSendFault, LAST_SEND_LIMIT_MS) : faultHold(saveFault)
}

/** For ONE automatic submit: its minute starts at its own first failure. */
export function submitHold(): Hold<CallResult> {
  return faultHold({ since: null })
}
