import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const { mockClassify } = vi.hoisted(() => ({ mockClassify: vi.fn() }))
// The auth probe is outside the app.
vi.mock('./classify-failure', () => ({
  classifyFailure: mockClassify,
  linkIsDown: async () => false,
}))

import { mapProgressRpcError, SIGN_IN } from '../../actions/progress-error-messages'
import { _resetConnectionState, getConnectionStatus } from './connection-state'
import {
  _resetRefusedSave,
  checkHold,
  clearSaveFault,
  isFinalRefusal,
  isTransientRefusal,
  saveHold,
  submitHold,
} from './refused-save'
import { _resetWithReconnect, withReconnect } from './with-reconnect'

const GENERIC = 'Could not save progress'
const refusal = (token: string) => ({
  success: false as const,
  error: mapProgressRpcError(token, GENERIC),
})

describe('isTransientRefusal over the save_quiz_answer error tokens', () => {
  it.each([
    ['invalid_answer', false],
    ['question_not_in_session', false],
    ['invalid_time_spent', false],
    ['session_ended', false],
    ['session_taken_over', false],
    ['not_authenticated', false],
    ['something_unmapped', true],
  ])('treats %s as transient: %s', (token, expected) => {
    expect(isTransientRefusal(refusal(token).error)).toBe(expected)
  })

  it('does not retry a failed input parse', () => {
    expect(isTransientRefusal('Invalid input')).toBe(false)
  })
})

describe('whether the same answer is refused again after a new page', () => {
  it.each([
    ['the session has ended', refusal('session_ended').error, true],
    ['the answer is not valid', refusal('invalid_answer').error, true],
    ['another device holds the session', refusal('session_taken_over').error, false],
    ['the sign-in has expired', SIGN_IN, false],
    ['the server has a fault', GENERIC, false],
  ])('is decided when %s', (_name, error, final) => {
    expect(isFinalRefusal(error)).toBe(final)
  })
})

type Hold = ReturnType<typeof saveHold>

const THROWN = { kind: 'thrown' as const }
const SAVED = { kind: 'value' as const, value: { success: true } }
const FINAL = { kind: 'value' as const, value: refusal('session_ended') }

/** What the hold has decided so far: 'waiting' while its delay runs. */
function ask(hold: Hold, outcome: Parameters<Hold>[0] = THROWN) {
  const state = { verdict: 'waiting' }
  void hold(outcome).then((verdict) => {
    state.verdict = verdict
  })
  return state
}

/** Asserts that the failed call is sent again after exactly `ms`. */
async function expectResendAfter(hold: Hold, ms: number) {
  const answer = ask(hold)
  await vi.advanceTimersByTimeAsync(ms - 1)
  expect(answer.verdict).toBe('waiting')
  await vi.advanceTimersByTimeAsync(1)
  expect(answer.verdict).toBe('retry')
}

async function expectGivenUp(hold: Hold, outcome: Parameters<Hold>[0] = THROWN) {
  const answer = ask(hold, outcome)
  await vi.advanceTimersByTimeAsync(0)
  expect(answer.verdict).toBe('done')
}

const advanceTo = (time: number) => vi.advanceTimersByTimeAsync(time - performance.now())

/** Fails a call at `ms` after the first failure of its fault. */
async function failAt(hold: Hold, start: number, ms: number) {
  await advanceTo(start + ms)
  const answer = ask(hold)
  await vi.advanceTimersByTimeAsync(0)
  return answer
}

describe('a resend of a failed call', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    _resetConnectionState()
    _resetRefusedSave()
  })
  afterEach(() => vi.useRealTimers())

  it('sends a practice check again after 2 s and 4 s and then stops', async () => {
    const hold = checkHold()
    await expectResendAfter(hold, 2000)
    await expectResendAfter(hold, 4000)
    await expectGivenUp(hold)
    expect(getConnectionStatus()).toBe('ok')
  })

  it.each([
    ['saved call', SAVED],
    ['final refusal', FINAL],
  ])('does not send a %s again', async (_name, outcome) => {
    await expectGivenUp(saveHold(), outcome)
    expect(getConnectionStatus()).toBe('ok')
  })

  it('sends a save again after 2 s, 4 s and then every 8 s, and shows slow saving', async () => {
    const hold = saveHold()
    await expectResendAfter(hold, 2000)
    expect(getConnectionStatus()).toBe('slow')
    await expectResendAfter(hold, 4000)
    await expectResendAfter(hold, 8000)
    await expectResendAfter(hold, 8000)
  })

  it('gives up on a save when the fault is one minute old', async () => {
    const hold = saveHold()
    const start = performance.now()
    await failAt(hold, start, 0)
    await vi.advanceTimersByTimeAsync(10_000)
    const inside = await failAt(hold, start, 59_999)
    const outside = await failAt(hold, start, 60_000)
    expect(outside.verdict).toBe('done')

    await vi.advanceTimersByTimeAsync(10_000)
    expect(inside.verdict).toBe('retry')
  })

  it.each([
    ['ahead', 3_600_000],
    ['back', -3_600_000],
  ])('keeps the minute of a fault when the clock of the device is set %s', async (_name, jump) => {
    const hold = saveHold()
    const start = performance.now()
    await failAt(hold, start, 0)
    vi.setSystemTime(Date.now() + jump)

    const inside = await failAt(hold, start, 10_000)
    const outside = await failAt(hold, start, 60_000)

    expect(inside.verdict).toBe('retry')
    expect(outside.verdict).toBe('done')
  })

  it('gives a later save only what is left of the minute of the same fault', async () => {
    const start = performance.now()
    const first = saveHold()
    await failAt(first, start, 0)
    await failAt(first, start, 30_000)

    const second = await failAt(saveHold(), start, 60_000)

    expect(second.verdict).toBe('done')
  })

  it.each([
    ['a save went through', () => ask(saveHold(), SAVED)],
    ['a session page was opened', () => clearSaveFault()],
  ])('gives a new minute after %s', async (_name, end) => {
    const start = performance.now()
    await failAt(saveHold(), start, 0)
    await failAt(saveHold(), start, 30_000)
    end()

    const later = await failAt(saveHold(), start, 60_000)
    await vi.advanceTimersByTimeAsync(2000)

    expect(later.verdict).toBe('retry')
  })

  it('gives the automatic submit its own minute after the saves used theirs', async () => {
    const start = performance.now()
    await failAt(saveHold(), start, 0)
    await failAt(saveHold(), start, 30_000)
    await advanceTo(start + 60_000)

    await expectResendAfter(submitHold(), 2000)
  })

  it('sends an answer again that is given after the minute of an earlier answer ended', async () => {
    const start = performance.now()
    const refused = saveHold()
    await failAt(refused, start, 0)
    await vi.advanceTimersByTimeAsync(2000)
    expect((await failAt(refused, start, 60_000)).verdict).toBe('done')

    await advanceTo(start + 90_000)

    await expectResendAfter(saveHold(), 2000)
  })

  it('gives up on a save of an earlier page when its own minute ends', async () => {
    const start = performance.now()
    const earlier = saveHold()
    await failAt(earlier, start, 0)
    await vi.advanceTimersByTimeAsync(2000)
    clearSaveFault()
    const newPage = await failAt(saveHold(), start, 40_000)
    await vi.advanceTimersByTimeAsync(2000)
    expect(newPage.verdict).toBe('retry')

    expect((await failAt(earlier, start, 60_000)).verdict).toBe('done')
  })
})

describe('the last send before an automatic submit', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    _resetConnectionState()
    _resetRefusedSave()
  })
  afterEach(() => vi.useRealTimers())

  it('is tried again inside 6 s of its fault and gives up at 6 s, with the other last sends', async () => {
    const start = performance.now()
    const first = saveHold(true)
    const other = saveHold(true)
    await failAt(first, start, 0)
    await vi.advanceTimersByTimeAsync(2000)
    const inside = await failAt(first, start, 5_999)
    const outside = await failAt(other, start, 6_000)
    expect(outside.verdict).toBe('done')

    await vi.advanceTimersByTimeAsync(4000)
    expect(inside.verdict).toBe('retry')
  })

  it.each([
    ['the earlier saves are in a fault', () => saveHold(), () => {}],
    ['a session page was opened after a last send failed', () => saveHold(true), clearSaveFault],
  ])('has its own 6 s when %s', async (_name, createEarlier, openPage) => {
    const start = performance.now()
    await failAt(createEarlier(), start, 0)
    openPage()
    await advanceTo(start + 5_000)
    const last = saveHold(true)

    const later = await failAt(last, start, 6_000)
    await vi.advanceTimersByTimeAsync(2000)

    expect(later.verdict).toBe('retry')
  })
})

describe.each([
  ['a save', saveHold],
  ['an automatic submit', submitHold],
])('%s in the queue', (_name, createHold) => {
  const OK = { success: true }
  const FAULT = new Error('500')
  const NO_CONNECTION = new TypeError('Failed to fetch')

  beforeEach(() => {
    vi.useFakeTimers()
    mockClassify.mockReset().mockResolvedValue('server')
    _resetWithReconnect()
    _resetRefusedSave()
  })
  afterEach(() => vi.useRealTimers())

  it('ends after at most two more attempts when each request needs a minute to fail', async () => {
    const send = vi.fn(
      () => new Promise<typeof OK>((_resolve, reject) => setTimeout(() => reject(FAULT), 60_000)),
    )
    const onRefused = vi.fn()
    void withReconnect(send, createHold()).catch(onRefused)

    // Three requests of 60 s, with the delays of 2 s and 4 s between them.
    await vi.advanceTimersByTimeAsync(186_000)

    expect(onRefused).toHaveBeenCalledWith(FAULT)
    expect(send.mock.calls.length).toBeLessThanOrEqual(3)
  })

  it('ends, and the next call runs, when each send breaks and the sign-in server answers', async () => {
    // As the real check: a thrown TypeError that is passed to it reads as no connection.
    mockClassify.mockImplementation(async (thrown?: unknown) =>
      thrown instanceof TypeError ? 'offline' : 'server',
    )
    const send = vi.fn().mockRejectedValue(NO_CONNECTION)
    const onRefused = vi.fn()
    void withReconnect<typeof OK>(send, createHold()).catch(onRefused)
    const next = vi.fn().mockResolvedValue(OK)
    void withReconnect<typeof OK>(next)

    // About 14 s of trusted network errors in each run, and one minute of faults.
    await vi.advanceTimersByTimeAsync(180_000)

    expect(onRefused).toHaveBeenCalledWith(NO_CONNECTION)
    expect(next).toHaveBeenCalledTimes(1)
  })

  it('is sent again after a fault that follows more than a minute without a connection', async () => {
    const send = vi.fn().mockRejectedValueOnce(FAULT).mockRejectedValue(NO_CONNECTION)
    const result = withReconnect<typeof OK>(send, createHold())
    await vi.advanceTimersByTimeAsync(0)
    mockClassify.mockResolvedValue('offline')
    await vi.advanceTimersByTimeAsync(70_000)
    expect(getConnectionStatus()).toBe('offline')

    mockClassify.mockResolvedValue('server')
    send.mockReset().mockRejectedValueOnce(FAULT).mockResolvedValue(OK)
    await vi.advanceTimersByTimeAsync(20_000)

    await expect(result).resolves.toBe(OK)
    expect(send).toHaveBeenCalledTimes(2)
  })
})

describe('an automatic submit whose status read is aborted each time', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    mockClassify.mockReset()
    _resetConnectionState()
    _resetWithReconnect()
    _resetRefusedSave()
  })
  afterEach(() => vi.useRealTimers())

  it('ends with an error when the sign-in server answers every second time only', async () => {
    let checks = 0
    // The first check gets no answer. A call that our server answered needs no second proof.
    mockClassify.mockImplementation(async (_thrown?: unknown, responded = false) =>
      checks++ % 2 === 1 || responded ? 'server' : 'offline',
    )
    const aborted = new DOMException('aborted', 'AbortError')
    const send = vi.fn(
      () =>
        new Promise<{ success: boolean }>((_resolve, reject) =>
          setTimeout(() => reject(aborted), 8_000),
        ),
    )
    const onError = vi.fn()
    void withReconnect(send, submitHold()).catch(onError)

    await vi.advanceTimersByTimeAsync(10 * 60_000)

    expect(onError).toHaveBeenCalledWith(aborted)
  })
})
