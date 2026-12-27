// Finishing and the rest of the screen while there is no internet (#2220).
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

import { installHistoryGuard } from '@/lib/history-guard'
import { _resetConnectionState } from '../_utils/connection-state'
import { _resetRefusedSave } from '../_utils/refused-save'
import { _resetRunnerExit } from '../_utils/runner-exit'
import { _resetSessionTakeover } from '../_utils/session-takeover'
import { _resetWithReconnect, ATTEMPT_TIMEOUT_MS } from '../_utils/with-reconnect'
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
  net.check.mockReturnValue({
    success: true,
    isCorrect: true,
    correctOptionId: 'a',
    explanationText: null,
    explanationImageUrl: null,
  })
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
  await pass(1_000)
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

const NO_CONNECTION = 'Not available: no connection.'
const NOT_FINISHED = 'Not available: saving is not finished.'

/** The button stays reachable, looks inactive, names its reason and does nothing. */
async function expectUnavailable(name: RegExp, reason: string) {
  const el = button(name)
  expect(el).toHaveAttribute('aria-disabled', 'true')
  expect(el).toHaveAccessibleDescription(reason)
  el.focus()
  expect(el).toHaveFocus()
  fireEvent.click(el)
  await pass()
}

async function openFinishDialog() {
  await press(/^Finish (Test|Practice Exam)$/)
}
async function confirmSubmit() {
  await press(/^submit (quiz|practice exam)$/i)
  await press(/submit anyway/i)
}

describe('a quiz without internet: finishing', () => {
  it.each([
    ['offline', NO_CONNECTION],
    ['slow', NOT_FINISHED],
  ])(
    'makes Submit, Save for Later and Discard unavailable with a reason while %s',
    async (state, reason) => {
      mount()
      await openFinishDialog()
      await press(/return to quiz/i)
      if (state === 'offline') disconnect()
      else net.hold = true
      await answer(1)
      if (state === 'slow') await pass(ATTEMPT_TIMEOUT_MS + 100)
      await openFinishDialog()

      expect(within(screen.getByRole('dialog')).getByRole('alert')).toHaveTextContent(
        'You can continue.',
      )
      await expectUnavailable(/^submit (quiz|practice exam)$/i, reason)
      expect(screen.queryByRole('button', { name: /submit anyway/i })).not.toBeInTheDocument()
      await expectUnavailable(/save for later/i, reason)
      await expectUnavailable(/discard quiz/i, reason)
      expect(screen.queryByRole('button', { name: /yes, discard/i })).not.toBeInTheDocument()
      await press(/return to quiz/i)
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument()

      if (state === 'offline') await reconnect()
      else {
        net.hold = false
        await release()
      }
      await openFinishDialog()
      expect(net.finish).not.toHaveBeenCalled()
      expect(net.saveForLater).not.toHaveBeenCalled()
      expect(net.discard).not.toHaveBeenCalled()
      expect(button(/save for later/i)).not.toHaveAttribute('aria-disabled', 'true')
      await confirmSubmit()
      expect(net.finish).toHaveBeenCalledTimes(1)
    },
  )

  it('frees a waiting Submit when the connection drops and submits nothing after the reconnect', async () => {
    mount(EXAM)
    net.hold = true
    await answer(1)
    await openFinishDialog()
    await confirmSubmit()
    expect(screen.getAllByRole('button', { name: /submitting/i }).length).toBeGreaterThan(0)

    disconnect()
    net.hold = false
    await release()

    expect(screen.queryByRole('button', { name: /submitting/i })).not.toBeInTheDocument()
    await press(/go back/i)
    expect(button(/return to/i)).toBeEnabled()
    await reconnect()
    await pass(15_000)
    expect(net.save).toHaveBeenCalledTimes(1)
    expect(net.finish).not.toHaveBeenCalled()
  })

  it('submits an exam whose time ran out offline after the reconnect, with the waiting answer', async () => {
    mount({
      ...EXAM,
      timeLimitSeconds: 60,
      startedAt: new Date(Date.now() - 50_000).toISOString(),
    })
    disconnect()
    await answer(1)

    // Past the end of the time and past the countdown that submits by itself.
    // One second at a time: the countdown renders between its steps.
    for (let second = 0; second < 25; second++) await pass(1_000)

    expect(bodyText()).toContain(
      'No internet. The exam is submitted when the connection is back. Keep this page open.',
    )
    // Also the line behind the dialog.
    expect(bodyText()).not.toContain('You can continue.')
    expect(net.finish).not.toHaveBeenCalled()
    await reconnect()
    await pass(1_000)
    expect(net.save).toHaveBeenCalledTimes(1)
    expect(net.finish).toHaveBeenCalledTimes(1)
  })

  it('sends a waiting Submit after the save once Try again works, without a still-saving block', async () => {
    // A server fault: the call breaks while the link is up.
    net.save.mockImplementation(() => {
      throw new Error('500')
    })
    mount(EXAM)
    await answer(1)
    await openFinishDialog()
    await confirmSubmit()
    await pass(10_000)
    const prompt = screen.getByRole('alertdialog')
    expect(within(prompt).getByText('Your answer was not saved')).toBeInTheDocument()

    net.hold = true
    net.save.mockImplementation(() => ({ success: true }))
    fireEvent.click(within(prompt).getByRole('button', { name: 'Try again' }))
    await pass(100)

    expect(screen.queryByText('Still saving…')).not.toBeInTheDocument()
    expect(net.finish).not.toHaveBeenCalled()
    net.hold = false
    await release()
    expect(net.finish).toHaveBeenCalledTimes(1)
  })
})

const STOPPED = 'Stopped: the connection was lost or slow. Press the button again.'

/** Submit waits for a held save until it counts as slow, then the save lands. */
async function stopAWaitingSubmit(over: Props = EXAM) {
  mount(over)
  net.hold = true
  await answer(1)
  await openFinishDialog()
  await confirmSubmit()
  await pass(ATTEMPT_TIMEOUT_MS + 100)
  // While the buttons are not available, their reason already says why.
  expect(bodyText()).not.toContain('Stopped:')
  net.hold = false
  await release()
}
const dialogAlerts = () =>
  within(screen.getByRole('dialog'))
    .queryAllByRole('alert')
    .map((el) => el.textContent?.trim() ?? '')

describe('a quiz without internet: a Submit that stopped waiting', () => {
  it('says in the finish dialog that it stopped, until the next press submits', async () => {
    await stopAWaitingSubmit()

    expect(dialogAlerts()).toContain(STOPPED)
    expect(net.save).toHaveBeenCalledTimes(1)
    expect(net.finish).not.toHaveBeenCalled()

    await press(/go back/i)
    await confirmSubmit()
    expect(net.finish).toHaveBeenCalledTimes(1)
    expect(bodyText()).not.toContain('Stopped:')
  })

  it('shows the stop at no question once the dialog is closed', async () => {
    await stopAWaitingSubmit()
    expect(dialogAlerts()).toContain(STOPPED)

    await press(/go back/i)
    await press(/return to/i)

    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(bodyText()).not.toContain('Stopped:')
    await next()
    expect(bodyText()).not.toContain('Stopped:')
    await openFinishDialog()
    expect(bodyText()).not.toContain('Stopped:')
  })
  it.each([
    [/save for later/i, null, net.saveForLater],
    [/discard quiz/i, /yes, discard/i, net.discard],
  ])('drops the text of the stop on the next press of %s', async (name, confirm, action) => {
    action.mockReturnValue({ success: false, error: 'boom' })
    await stopAWaitingSubmit({ mode: 'study' })
    expect(dialogAlerts()).toContain(STOPPED)

    await press(name)
    if (confirm) await press(confirm)

    expect(action).toHaveBeenCalledTimes(1)
    expect(screen.getByRole('dialog')).toBeInTheDocument()
    expect(bodyText()).not.toContain('Stopped:')
  })

  it('says nothing of the stop once the exam time is over', async () => {
    await stopAWaitingSubmit({
      ...EXAM,
      timeLimitSeconds: 60,
      startedAt: new Date(Date.now() - 40_000).toISOString(),
    })
    expect(dialogAlerts()).toContain(STOPPED)

    for (let second = 0; second < 7; second++) await pass(1_000)

    expect(bodyText()).toContain('Time expired!')
    expect(net.finish).not.toHaveBeenCalled()
    expect(bodyText()).not.toContain('Stopped:')
  })
})

const SLOW_PRACTICE =
  'Saving takes longer than usual. You can continue. 1 answer is not saved yet. Keep this page open.'

describe('a quiz without internet: the rest of the screen', () => {
  it.each(['offline', 'slow'])('keeps the arrow keys and Back working while %s', async (state) => {
    installHistoryGuard()
    window.history.pushState({}, '')
    mount()
    if (state === 'offline') disconnect()
    else net.hold = true
    await answer(1)
    if (state === 'slow') await pass(ATTEMPT_TIMEOUT_MS + 100)

    fireEvent.keyDown(window, { key: 'ArrowRight' })
    await pass()
    expect(screen.getByText('Stem 2')).toBeInTheDocument()

    act(() => window.history.back())
    await pass(200)
    expect(screen.getByRole('dialog', { name: /finish quiz/i })).toBeInTheDocument()
  })

  it.each([
    ['offline', 'No internet.'],
    ['slow', 'Saving takes longer than usual.'],
  ])('opens the figure viewer while %s and shows the save line in it', async (state, start) => {
    mount({ questions: [question(1, 'https://example.com/f.png'), question(2)] })
    if (state === 'offline') disconnect()
    else net.hold = true
    await answer(1)
    if (state === 'slow') await pass(ATTEMPT_TIMEOUT_MS + 100)

    await press(/figure|enlarge|zoom/i)

    const viewer = screen.getByRole('dialog')
    expect(
      within(viewer)
        .getAllByRole('alert')
        .some((el) => el.textContent?.startsWith(start)),
    ).toBe(true)
  })

  it('offers a reload after 60 s, counted from the first of slow and offline, with no word of the internet while slow', async () => {
    mount()
    net.hold = true
    await answer(1)
    await pass(ATTEMPT_TIMEOUT_MS + 100)
    expect(bodyText()).toContain('Saving takes longer than usual.')
    expect(bodyText()).not.toMatch(/internet/i)
    await pass(29_000)
    expect(screen.queryByRole('button', { name: 'Reload page' })).not.toBeInTheDocument()

    disconnect()
    net.hold = false
    await release()
    expect(bodyText()).toContain('No internet.')
    await pass(32_000)

    expect(screen.getByRole('button', { name: 'Reload page' })).toBeInTheDocument()
    const warning = screen.getByText('Reloading loses answers that are not saved.')
    expect(warning.closest('[role="alert"]')).toBeNull()
  })

  it('shows the slow text for one waiting answer without naming the internet', async () => {
    mount()
    net.hold = true
    await answer(1)
    await pass(ATTEMPT_TIMEOUT_MS + 100)

    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()
    expect(texts('alert')).toContain(SLOW_PRACTICE)
  })

  it('stops saying No internet at the first server answer, then reports a later hanging call as slow', async () => {
    mount(EXAM)
    disconnect()
    await answer(1)
    await next()
    await answer(2)
    expect(bodyText()).toContain('No internet.')

    net.hold = true
    await reconnect()
    await release(1)

    expect(bodyText()).not.toContain('No internet')
    await openFinishDialog()
    expect(button(/^submit (quiz|practice exam)$/i)).not.toHaveAttribute('aria-disabled', 'true')
    await press(/return to/i)
    await pass(ATTEMPT_TIMEOUT_MS + 100)
    expect(bodyText()).toContain('Saving takes longer than usual.')
  })
})
