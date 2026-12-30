// An internal exam whose time is over in the browser: the server is read before the submit (#2220).
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

// The network between the browser and the server. `down` breaks every call, `hold` leaves it unanswered.
const net = vi.hoisted(() => ({
  down: false,
  signedOut: false,
  signInSilent: false,
  hold: false,
  held: [] as Array<() => void>,
  check: vi.fn(),
  save: vi.fn(),
  finish: vi.fn(),
  saveForLater: vi.fn(),
  discard: vi.fn(),
  flag: vi.fn(),
  call(run: () => unknown): Promise<unknown> {
    if (net.down) return Promise.reject(new TypeError('Failed to fetch'))
    if (!net.hold) return new Promise((resolve) => resolve(run()))
    return new Promise((resolve, reject) => {
      net.held.push(() => (net.down ? reject(new TypeError('Failed to fetch')) : resolve(run())))
    })
  },
}))

const router = vi.hoisted(() => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }))
vi.mock('next/navigation', () => ({ useRouter: () => router }))
vi.mock('../../actions/check-answer', () => ({
  checkAnswer: (i: unknown) => net.call(() => net.check(i)),
}))
vi.mock('../../actions/quiz-progress', () => ({
  saveQuizAnswer: (i: unknown) => net.call(() => net.save(i)),
  saveQuizPosition: () => net.call(() => ({ success: true })),
  claimQuizSession: () => net.call(() => ({ success: true })),
}))
vi.mock('../../actions/finish', () => ({
  finishQuizSession: (i: unknown) => net.call(() => net.finish(i)),
}))
vi.mock('../../actions/saved-quiz', () => ({
  saveQuizForLater: (i: unknown) => net.call(() => net.saveForLater(i)),
}))
vi.mock('../../actions/discard', () => ({
  discardQuiz: (i: unknown) => net.call(() => net.discard(i)),
}))
vi.mock('../../actions/flag', () => ({
  toggleFlag: (i: unknown) => net.call(() => net.flag(i)),
}))
vi.mock('../../actions/end-discovery', () => ({
  endDiscovery: () => Promise.resolve({ success: true }),
}))
// The auth probe is outside the app: it answers what the network state says.
vi.mock('../_utils/classify-failure', () => ({
  // It uses its arguments as the real check does: a passed TypeError is a lost connection, and
  // without an answer of the sign-in server only a call that our server answered is a server fault.
  classifyFailure: (thrown?: unknown, responded = false) => {
    if (thrown instanceof TypeError) return Promise.resolve('offline')
    if (net.signedOut) return Promise.resolve('signed-out')
    if (net.down) return Promise.resolve('offline')
    if (net.signInSilent) return Promise.resolve(responded ? 'server' : 'offline')
    return Promise.resolve('server')
  },
  linkIsDown: () => Promise.resolve(net.down),
}))

import { reportUrl } from '@/lib/constants/report-paths'
import { startServerClock } from '@/lib/server-clock.testkit'
import type { SessionRunnerData } from '../_loaders/load-session-entry'
import { _resetConnectionState } from '../_utils/connection-state'
import { _resetRefusedSave } from '../_utils/refused-save'
import { _resetRunnerExit } from '../_utils/runner-exit'
import { _resetSessionTakeover } from '../_utils/session-takeover'
import { _resetWithReconnect } from '../_utils/with-reconnect'
import { ConnectionOverlay } from './connection-overlay'
import { ServerSessionLoader } from './server-session-loader'

function question(n: number, image: string | null = null) {
  return {
    id: `00000000-0000-4000-a000-0000000000${n}1`,
    question_text: `Stem ${n}`,
    question_image_url: image,
    question_number: null,
    explanation_text: null,
    explanation_image_url: null,
    options: [
      { id: 'a', text: `Alpha ${n}` },
      { id: 'b', text: `Bravo ${n}` },
    ],
    question_type: 'multiple_choice' as const,
    dialog_template: null,
    blanks_safe: null,
    ordering_items: null,
    diagram_config: null,
  }
}
const QUESTIONS = [question(1), question(2), question(3), question(4)]

let sessions = 0

/** `GET /api/internal-exam/session-status`; the time of the server has its own answer. */
const server = {
  reads: 0,
  answer: (_signal: AbortSignal): Promise<unknown> => Promise.resolve(),
}
const respond = (status: number, body: unknown) => () =>
  Promise.resolve({ ok: status === 200, status, json: async () => body })
const running =
  (extraSeconds = 0) =>
  (_signal?: AbortSignal) =>
    respond(200, { extraSeconds, ended: false })()
const hangs = (signal: AbortSignal) =>
  new Promise((_resolve, reject) => {
    signal.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')))
  })

/** An internal exam whose time, as the browser knows it, ends `left` s after it is opened. */
function mountExam(left = 10) {
  const sessionId = `00000000-0000-4000-b000-${String(++sessions).padStart(12, '0')}`
  // A reload was already done once, so a 401 or 403 does not reload the test page again.
  const blockReload = () => sessionStorage.setItem(`session-status-reload:${sessionId}`, '1')
  const entry = {
    kind: 'open' as const,
    sessionId,
    mode: 'internal_exam' as const,
    questionIds: QUESTIONS.map((q) => q.id),
    startedAt: new Date(Date.now() - (60 - left) * 1_000).toISOString(),
    timeLimitSeconds: 60,
    passMark: 75,
    extraSeconds: 0,
    subjectName: 'Meteorology',
    subjectCode: '050',
    seed: { answers: {}, pinnedQuestionIds: [], currentIndex: 0 },
  }
  const runner = { questions: QUESTIONS, flaggedIds: [], feedback: {} } as SessionRunnerData
  render(
    <>
      <ConnectionOverlay />
      <ServerSessionLoader userId="user-1" entry={entry} runner={runner} />
    </>,
  )
  return { sessionId, blockReload }
}

const pass = (ms = 0) => act(() => vi.advanceTimersByTimeAsync(ms))
/** One second at a time: the screen renders between the steps of a countdown. */
async function seconds(count: number) {
  for (let i = 0; i < count; i++) await pass(1_000)
}
const button = (name: RegExp) => screen.getAllByRole('button', { name })[0] as HTMLElement
async function press(name: RegExp) {
  fireEvent.click(button(name))
  await pass()
}
async function answer(n: number) {
  await press(new RegExp(`Alpha ${n}`))
  await press(/^(Submit|Confirm) Answer$/)
}

beforeEach(async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true })
  vi.stubGlobal('matchMedia', (q: string) => ({
    matches: false,
    media: q,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  }))
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      disconnect() {}
      unobserve() {}
    },
  )
  server.reads = 0
  server.answer = running()
  sessionStorage.clear()
  localStorage.clear()
  net.down = false
  net.signedOut = false
  net.signInSilent = false
  net.hold = false
  net.held = []
  for (const fake of [net.save, net.finish]) fake.mockReset()
  net.save.mockReturnValue({ success: true })
  net.finish.mockReturnValue({ success: true })
  for (const fake of [router.push, router.replace, router.refresh]) fake.mockReset()
  _resetConnectionState()
  _resetWithReconnect()
  _resetSessionTakeover()
  _resetRefusedSave()
  _resetRunnerExit()
  await startServerClock(
    (_url, init) => {
      server.reads += 1
      if (net.down) return Promise.reject(new TypeError('Failed to fetch'))
      return server.answer(init.signal as AbortSignal)
    },
    () => net.down,
  )
})

// The send queue outlives a test: let what still waits go out before the next test.
afterEach(async () => {
  cleanup()
  net.down = false
  net.signedOut = false
  net.signInSilent = false
  server.answer = running()
  window.dispatchEvent(new Event('online'))
  await seconds(75)
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

const EXPIRED = 'Time expired!'
const FAULT_TEXT = 'The server has a fault. Wait a moment and press the button again.'

describe('an internal exam whose time is over in the browser', () => {
  it('goes on when extra time was given without a connection, and is submitted at the new end', async () => {
    mountExam()
    await answer(1)
    net.down = true
    server.answer = running(60)
    await seconds(25)
    // Without an answer of the server nothing expires.
    expect(document.body.textContent).toContain('00:00')
    expect(document.body.textContent).not.toContain(EXPIRED)

    net.down = false
    window.dispatchEvent(new Event('online'))
    await seconds(1)

    expect(net.finish).not.toHaveBeenCalled()
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    // The submit that was not needed leaves no error behind.
    expect(document.body.textContent).not.toContain('Something went wrong')
    expect(document.body.textContent).not.toContain('The server has a fault')
    await press(/^Next/)
    expect(screen.getByText('Stem 2')).toBeInTheDocument()

    // The new end is 70 s after the exam was opened.
    await seconds(70)
    expect(net.finish).toHaveBeenCalledTimes(1)
  })

  it('closes the dialog of a failed submit at late extra time, shows its error on no question, and shows the next one', async () => {
    mountExam()
    net.finish.mockImplementation(() => {
      throw new Error('500')
    })
    await seconds(100)
    expect(screen.getByRole('dialog')).toHaveTextContent(FAULT_TEXT)

    server.answer = running(200)
    await seconds(15)

    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(document.body.textContent).not.toContain(FAULT_TEXT)
    await press(/^Next/)
    expect(screen.getByText('Stem 2')).toBeInTheDocument()
    expect(document.body.textContent).not.toContain(FAULT_TEXT)

    await answer(2)
    await press(/^Finish/)
    await press(/^Submit Internal Exam$/)
    await press(/^Submit anyway$/)
    await seconds(2)
    expect(screen.getByRole('dialog')).toHaveTextContent(FAULT_TEXT)
    // More than 100 s of the fake clock: too long for the default limit on a slow machine.
  }, 30_000)

  it.each([
    ['a 500', respond(500, { error: 'server_error' }), 4],
    ['a 403', respond(403, { error: 'consent_required' }), 4],
    ['a body that cannot be read', respond(200, 'oops'), 4],
    ['no answer within 8 s', hangs, 2],
  ])(
    'is not submitted while the status read gets %s, and is submitted once the read works',
    async (_name, failing, reads) => {
      const { blockReload } = mountExam()
      blockReload()
      server.answer = failing
      // The time ends at 10 s; the automatic submit follows its 10 s countdown.
      await seconds(19)
      const before = server.reads
      await seconds(16)

      expect(net.finish).not.toHaveBeenCalled()
      expect(server.reads - before).toBeGreaterThanOrEqual(reads)

      server.answer = running()
      await seconds(25)
      expect(net.finish).toHaveBeenCalledTimes(1)
    },
  )

  it('opens the report and submits nothing when the attempt is already ended', async () => {
    const { sessionId } = mountExam()
    await seconds(15)
    net.down = true
    await seconds(10)
    server.answer = respond(200, { extraSeconds: 0, ended: true })
    net.down = false
    window.dispatchEvent(new Event('online'))
    await seconds(1)

    expect(router.replace).toHaveBeenCalledWith(reportUrl('internal_exam', sessionId))
    await seconds(20)
    expect(net.finish).not.toHaveBeenCalled()
  })

  it('asks for a new sign-in and submits nothing when the status read gets a 401', async () => {
    const { blockReload } = mountExam()
    blockReload()
    server.answer = respond(401, { error: 'unauthenticated' })
    net.signedOut = true
    await seconds(25)

    expect(screen.getByRole('alertdialog')).toHaveTextContent('Your sign-in has expired')
    expect(net.finish).not.toHaveBeenCalled()
  })

  it('shows no error while neither the status read nor the sign-in server answers, and is submitted after the reconnect', async () => {
    mountExam()
    server.answer = hangs
    net.signInSilent = true
    // More than one minute after the first read that got no answer.
    await seconds(130)

    expect(document.body.textContent).not.toContain('Something went wrong. Please try again.')
    expect(document.body.textContent).not.toContain(FAULT_TEXT)
    expect(net.finish).not.toHaveBeenCalled()

    server.answer = running()
    net.signInSilent = false
    window.dispatchEvent(new Event('online'))
    await seconds(20)
    expect(net.finish).toHaveBeenCalledTimes(1)
  })

  it('shows the error after one minute when the status read hangs and the sign-in server answers', async () => {
    mountExam()
    server.answer = hangs
    await seconds(70)
    expect(document.body.textContent).not.toContain(FAULT_TEXT)

    await seconds(60)

    expect(screen.getByRole('dialog')).toHaveTextContent(FAULT_TEXT)
    expect(net.finish).not.toHaveBeenCalled()
  })

  it('is submitted without a press after a 401 of the status read when the student is signed in', async () => {
    const { blockReload } = mountExam()
    blockReload()
    server.answer = respond(401, { error: 'unauthenticated' })
    // The automatic submit starts at 20 s, so its first status read gets the 401.
    await seconds(21)
    expect(screen.getByRole('button', { name: /submitting/i })).toBeDisabled()
    expect(net.finish).not.toHaveBeenCalled()

    server.answer = running()
    await seconds(20)

    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()
    expect(net.finish).toHaveBeenCalledTimes(1)
  })

  it('sends a refused answer before the submit at the new end after extra time', async () => {
    const id3 = '00000000-0000-4000-a000-000000000031'
    const { sessionId } = mountExam()
    // The end moves from 10 s to 130 s, so the first automatic submit submits nothing.
    server.answer = running(120)
    await seconds(25)
    expect(net.finish).not.toHaveBeenCalled()

    net.save.mockImplementation(() => {
      throw new Error('500')
    })
    await press(/^Next/)
    await press(/^Next/)
    await answer(3)
    await seconds(75)
    expect(document.body.textContent).toContain('Question 3 was not saved. Open it to see why.')
    expect(sessionStorage.getItem(`quiz-unsent:user-1:${sessionId}`) ?? '').toContain(id3)

    const order: string[] = []
    net.save.mockImplementation((i: { questionId: string }) => {
      order.push(i.questionId)
      return { success: true }
    })
    net.finish.mockImplementation(() => {
      order.push('submit')
      return { success: true }
    })
    await seconds(60)

    expect(order).toEqual([id3, 'submit'])
  }, 30_000)
})
