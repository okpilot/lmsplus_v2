// Answering while there is no internet (#2220).
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

// The network between the browser and the server. `down` breaks every call, `hold` leaves it unanswered.
const net = vi.hoisted(() => ({
  down: false,
  signedOut: false,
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

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
}))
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
  classifyFailure: () =>
    Promise.resolve(net.signedOut ? 'signed-out' : net.down ? 'offline' : 'server'),
  linkIsDown: () => Promise.resolve(net.down),
}))

import { PROGRESS_ERROR_MESSAGES, SIGN_IN } from '../../actions/progress-error-messages'
import { _resetConnectionState } from '../_utils/connection-state'
import { _resetRefusedSave } from '../_utils/refused-save'
import { _resetRunnerExit } from '../_utils/runner-exit'
import { _resetSessionTakeover, clearTakenOver, markTakenOver } from '../_utils/session-takeover'
import { _resetWithReconnect } from '../_utils/with-reconnect'
import { ConnectionOverlay } from './connection-overlay'
import { QuizSession } from './quiz-session'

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
const nextSessionId = () => `00000000-0000-4000-a000-${String(++sessions).padStart(12, '0')}`

const CHECKED = {
  success: true,
  isCorrect: true,
  correctOptionId: 'a',
  explanationText: null,
  explanationImageUrl: null,
}

type Props = Partial<Parameters<typeof QuizSession>[0]>

function mount(over: Props = {}) {
  const sessionId = over.sessionId ?? nextSessionId()
  // The pages of a session render the connection overlay next to the quiz.
  const view = render(
    <>
      <ConnectionOverlay />
      <QuizSession
        userId="user-1"
        questions={QUESTIONS}
        mode="study"
        {...over}
        sessionId={sessionId}
      />
    </>,
  )
  return { ...view, sessionId }
}
const EXAM = { mode: 'exam', examMode: 'mock_exam' } as const

const pass = (ms = 0) => act(() => vi.advanceTimersByTimeAsync(ms))
const button = (name: RegExp) => screen.getAllByRole('button', { name })[0] as HTMLElement
async function press(name: RegExp) {
  fireEvent.click(button(name))
  await pass()
}
/** Picks option Alpha of the question on screen and confirms it. */
async function answer(n: number) {
  await press(new RegExp(`Alpha ${n}`))
  await press(/^(Submit|Confirm) Answer$/)
}
const next = () => press(/^Next/)

function disconnect() {
  net.down = true
}
/** The browser reports the connection again; the queue resends. */
async function reconnect() {
  net.down = false
  window.dispatchEvent(new Event('online'))
  await pass(100)
}
async function release(count = net.held.length) {
  for (const settle of net.held.splice(0, count)) settle()
  await pass(100)
}

const texts = (role: 'alert' | 'status') =>
  screen.queryAllByRole(role).map((el) => el.textContent?.trim() ?? '')
const bodyText = () => document.body.textContent ?? ''

beforeEach(() => {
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
  sessionStorage.clear()
  localStorage.clear()
  net.down = false
  net.signedOut = false
  net.hold = false
  net.held = []
  for (const fake of [net.check, net.save, net.finish, net.saveForLater, net.discard, net.flag]) {
    fake.mockReset()
  }
  net.save.mockReturnValue({ success: true })
  net.check.mockReturnValue(CHECKED)
  net.finish.mockReturnValue({ success: true })
  net.saveForLater.mockReturnValue({ success: true })
  net.discard.mockReturnValue({ success: true })
  net.flag.mockReturnValue({ success: true, flagged: true })
  _resetConnectionState()
  _resetWithReconnect()
  _resetSessionTakeover()
  _resetRefusedSave()
  _resetRunnerExit()
})

// The send queue outlives a test: let what still waits go out before the next test.
afterEach(async () => {
  cleanup()
  net.hold = false
  net.save.mockReturnValue({ success: true })
  await release()
  await reconnect()
  await pass(30_000)
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

const OFFLINE_EXAM = (count: number) =>
  `No internet. You can continue. ${count} answers are not saved yet. They count only if the connection is back before the time ends. Keep this page open.`
const NOT_SAVED_1 = 'Question 1 was not saved. Open it to see why.'

describe('a quiz without internet: answering', () => {
  it('lets an exam go on without a dialog and counts the answers that are not saved', async () => {
    mount(EXAM)
    disconnect()

    await answer(1)
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()
    await next()
    await answer(2)

    expect(texts('alert')).toContain(OFFLINE_EXAM(2))
    await next()
    await answer(3)
    expect(texts('alert')).toContain(OFFLINE_EXAM(3))
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()
    expect(net.save).not.toHaveBeenCalled()
  })

  it('saves all waiting answers after the connection returns and says so', async () => {
    mount(EXAM)
    disconnect()
    await answer(1)
    await next()
    await answer(2)
    await next()
    await answer(3)

    await reconnect()

    expect(net.save.mock.calls.map(([i]) => (i as { questionId: string }).questionId)).toEqual(
      QUESTIONS.slice(0, 3).map((q) => q.id),
    )
    expect(texts('status')).toContain('All answers saved')
  })

  it('lets a study student press Next while a check waits and gives each question its feedback', async () => {
    mount()
    disconnect()
    await answer(1)

    expect(button(/^Next/)).toBeEnabled()
    await next()
    expect(screen.getByText('Stem 2')).toBeInTheDocument()
    await answer(2)
    await reconnect()

    expect(net.check).toHaveBeenCalledTimes(2)
    expect(screen.queryByRole('button', { name: /^Submit Answer$/ })).not.toBeInTheDocument()
    expect(bodyText()).toContain('Your answer, correct')
    await press(/Previous/)
    expect(screen.queryByRole('button', { name: /^Submit Answer$/ })).not.toBeInTheDocument()
    expect(bodyText()).toContain('Your answer, correct')
  })

  it.each([
    ['an exam', EXAM, net.save],
    ['a practice quiz', {}, net.check],
  ] as const)(
    'keeps the reason of a refused answer at its question in %s until the student answers it again',
    async (_label, props, server) => {
      const reason = PROGRESS_ERROR_MESSAGES.invalid_answer as string
      server.mockReturnValueOnce({ success: false, error: reason })
      mount(props)
      disconnect()
      await answer(1)
      await next()
      await answer(2)
      await next()
      await answer(3)

      await reconnect()

      expect(texts('alert')).toContain(NOT_SAVED_1)
      expect(screen.queryByText(reason)).not.toBeInTheDocument()
      await next()
      await answer(4)
      expect(texts('alert')).toContain(NOT_SAVED_1)
      await press(/Previous/)
      await press(/Previous/)
      await press(/Previous/)
      expect(screen.getByText('Stem 1')).toBeInTheDocument()
      expect(texts('alert').some((t) => t.includes(reason))).toBe(true)

      await answer(1)
      expect(texts('alert')).not.toContain(NOT_SAVED_1)
      expect(screen.queryByText(reason)).not.toBeInTheDocument()
    },
  )

  it('shows the reason of a refused answer in the figure viewer', async () => {
    const reason = PROGRESS_ERROR_MESSAGES.invalid_answer as string
    net.check.mockReturnValueOnce({ success: false, error: reason })
    mount({ questions: [question(1, 'https://example.com/f.png'), question(2)] })
    await answer(1)

    await press(/figure|enlarge|zoom/i)
    await press(/^Question$/)

    const viewer = screen.getAllByRole('dialog')[0] as HTMLElement
    expect(
      within(viewer)
        .getAllByRole('alert')
        .map((el) => el.textContent),
    ).toContain(reason)
  })

  it('gives the reason at the question, without a dialog, after three server faults on a practice check', async () => {
    net.check.mockImplementation(() => {
      throw new Error('500')
    })
    mount()
    await answer(1)
    await pass(10_000)

    expect(net.check).toHaveBeenCalledTimes(3)
    expect(texts('alert').some((t) => t.includes('Failed to check answer'))).toBe(true)
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()

    net.check.mockImplementation(() => CHECKED)
    await answer(1)
    expect(bodyText()).toContain('Your answer, correct')
  })

  it('asks in a dialog what to do when an exam answer still fails after two resends', async () => {
    net.save.mockImplementation(() => {
      throw new Error('500')
    })
    mount(EXAM)
    await answer(1)
    await pass(10_000)

    const prompt = screen.getByRole('alertdialog')
    expect(within(prompt).getByText('Your answer was not saved')).toBeInTheDocument()
    expect(net.save).toHaveBeenCalledTimes(3)
  })

  it('does not send an old unsaved answer again when the quiz is opened here again and submitted', async () => {
    net.save.mockReturnValueOnce({ success: false, error: SIGN_IN })
    net.signedOut = true
    const first = mount(EXAM)
    await answer(1)
    await pass(100)
    expect(net.save).toHaveBeenCalledTimes(1)
    first.unmount()
    // The student signed in again and opens the quiz here a second time.
    net.signedOut = false
    _resetConnectionState()
    _resetRefusedSave()

    // The other device saved a newer answer; the server hands it to this load.
    mount({
      ...EXAM,
      sessionId: first.sessionId,
      initialAnswers: { [QUESTIONS[0]!.id]: { selectedOptionId: 'b', responseTimeMs: 5 } },
    })
    await press(/^Finish (Test|Practice Exam)$/)
    await press(/^submit (quiz|practice exam)$/i)
    await press(/submit anyway/i)
    await pass(100)

    expect(net.finish).toHaveBeenCalledTimes(1)
    expect(net.save).toHaveBeenCalledTimes(1)
  })

  it('shows nowhere during an exam whether an answer is right, also after an outage', async () => {
    mount(EXAM)
    disconnect()
    await answer(1)
    expect(texts('alert')).toEqual([expect.stringContaining('No internet.')])
    await reconnect()

    expect(texts('status')).toContain('All answers saved')
    expect(bodyText()).not.toMatch(/correct|wrong/i)
    expect(net.check).not.toHaveBeenCalled()
  })

  it.each([
    ['a study quiz', {}],
    ['Discovery', { mode: 'discovery' } as const],
  ])(
    'says No internet without a count for a flag pressed offline in %s, then sends the flag',
    async (_label, props) => {
      mount(props)
      disconnect()

      await press(/flag/i)

      expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()
      expect(texts('alert')).toContain('No internet. You can continue. Keep this page open.')
      await reconnect()
      expect(net.flag).toHaveBeenCalledTimes(1)
      expect(bodyText()).not.toContain('No internet')
      expect(screen.getByTestId('flag-button')).toHaveAttribute('aria-pressed', 'true')
    },
  )

  it('never says all answers are saved for an answer that the takeover stopped on its way', async () => {
    const { sessionId } = mount(EXAM)
    net.hold = true
    net.save.mockReturnValue({
      success: false,
      error: PROGRESS_ERROR_MESSAGES.session_taken_over,
    })
    await answer(1)
    const seen: string[] = []
    const watch = new MutationObserver(() => seen.push(bodyText()))
    watch.observe(document.body, { childList: true, subtree: true, characterData: true })

    act(() => markTakenOver(sessionId))
    await release()
    net.hold = false
    act(() => clearTakenOver(sessionId))
    await pass(100)
    watch.disconnect()

    expect(seen.join(' ')).not.toContain('All answers saved')
    expect(texts('alert')).toContain(NOT_SAVED_1)
  })
})
