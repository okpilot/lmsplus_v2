// A server fault and a time that is over do not stop a quiz or an exam (#2220).
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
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

import { startServerClock } from '@/lib/server-clock.testkit'
import { _resetConnectionState } from '../_utils/connection-state'
import { _resetRefusedSave } from '../_utils/refused-save'
import { _resetRunnerExit } from '../_utils/runner-exit'
import { _resetSessionTakeover } from '../_utils/session-takeover'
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
const ELEVEN = Array.from({ length: 11 }, (_, i) => question(i + 1))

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

/** One second at a time: the screen renders between the steps of a countdown. */
async function seconds(count: number) {
  for (let i = 0; i < count; i++) await pass(1_000)
}
const texts = (role: 'alert' | 'status') =>
  screen.queryAllByRole(role).map((el) => el.textContent?.trim() ?? '')
const bodyText = () => document.body.textContent ?? ''

beforeEach(async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true })
  net.down = false
  await startServerClock(undefined, () => net.down)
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
  net.save.mockImplementation(() => ({ success: true }))
  net.check.mockImplementation(() => ({ success: true }))
  net.finish.mockImplementation(() => ({ success: true }))
  await release()
  await reconnect()
  await seconds(75)
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

/** The server answers with a fault while the internet works. */
function fault(): never {
  throw new Error('500')
}
const heal = () => net.save.mockImplementation(() => ({ success: true }))
const openFinishDialog = () => press(/^Finish (Test|Practice Exam)$/)
const sentQuestionIds = () =>
  net.save.mock.calls.map(([i]) => (i as { questionId: string }).questionId)
const id = (n: number) => `00000000-0000-4000-a000-0000000000${n}1`
/** A mock exam whose time ends `left` seconds after it is opened. */
const examEndingIn = (left: number) => ({
  ...EXAM,
  timeLimitSeconds: 120,
  startedAt: new Date(Date.now() - (120 - left) * 1000).toISOString(),
})

const SLOW_EXAM_1 =
  'Saving takes longer than usual. You can continue. 1 answer is not saved yet. It counts only if it is saved before the time ends. Keep this page open.'
const NOT_SAVED_1 = 'Question 1 was not saved. Open it to see why.'
const ANSWER_AGAIN = 'This answer was not saved. Answer again.'
const SUBMITS_LATER =
  'No internet. The exam is submitted when the connection is back. Keep this page open.'
const UNREACHABLE =
  'The server could not be reached. Check your internet and press the button again.'
const NOT_FINISHED = 'Not available: saving is not finished.'

describe('an exam while the server has a fault', () => {
  it('opens no dialog and lets the student go to the next question', async () => {
    net.save.mockImplementation(fault)
    mount(EXAM)
    await answer(1)
    await seconds(10)

    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()
    expect(texts('alert')).toContain(SLOW_EXAM_1)
    await next()
    expect(screen.getByText('Stem 2')).toBeInTheDocument()
  })

  it('saves the answer and leaves no failure text when the fault ends within a minute', async () => {
    net.save.mockImplementation(fault)
    mount(EXAM)
    await answer(1)
    await seconds(20)
    heal()
    await seconds(12)

    expect(texts('status')).toContain('All answers saved')
    expect(texts('alert')).toEqual([])
    expect(bodyText()).not.toContain('not saved')
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()
  })

  it('names the question after a longer fault and saves the answer that is given again', async () => {
    net.save.mockImplementation(fault)
    mount(EXAM)
    await answer(1)
    await seconds(75)

    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()
    expect(texts('alert')).toContain(NOT_SAVED_1)
    expect(bodyText()).toContain(ANSWER_AGAIN)

    heal()
    net.save.mockClear()
    await answer(1)
    expect(sentQuestionIds()).toEqual([id(1)])
    expect(texts('status')).toContain('All answers saved')
    expect(bodyText()).not.toContain(ANSWER_AGAIN)
  })

  it('refuses ten waiting answers in about one minute in total', async () => {
    net.save.mockImplementation(fault)
    mount({ ...EXAM, questions: ELEVEN })
    for (let n = 1; n <= 10; n++) {
      await answer(n)
      await next()
    }
    await seconds(75)

    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()
    expect(texts('alert')).toContain(
      'Questions 1, 2, 3, 4, 5, 6, 7, 8, 9 and 10 were not saved. Open them to see why.',
    )
  })

  it.each([/^submit practice exam$/i, /^discard practice exam$/i])(
    'keeps the finish dialog open to use and says why %s is not available',
    async (name) => {
      net.save.mockImplementation(fault)
      mount(EXAM)
      await answer(1)
      await seconds(3)
      await openFinishDialog()

      expect(button(name)).toHaveAttribute('aria-disabled', 'true')
      expect(button(name)).toHaveAccessibleDescription(NOT_FINISHED)
      await press(name)
      expect(screen.queryByRole('button', { name: /submitting|saving|discarding/i })).toBeNull()
      expect(net.finish).not.toHaveBeenCalled()
      expect(net.discard).not.toHaveBeenCalled()
      await press(/return to/i)
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    },
  )
})

describe('an answer that fails after an earlier fault that no server answer ended', () => {
  async function faultUntilRefused() {
    net.save.mockImplementation(fault)
    const view = mount(EXAM)
    await answer(1)
    await seconds(75)
    expect(texts('alert')).toContain(NOT_SAVED_1)
    return view
  }
  async function answerThroughOneFailure(n: number) {
    net.save.mockReset()
    net.save.mockImplementationOnce(fault).mockImplementation(() => ({ success: true }))
    await answer(n)
    await seconds(5)
    expect(sentQuestionIds()).toEqual([id(n), id(n)])
  }

  it('is sent again after a pause of more than a minute', async () => {
    await faultUntilRefused()
    await seconds(70)
    await next()

    await answerThroughOneFailure(2)

    expect(texts('alert')).toEqual([NOT_SAVED_1])
  })

  it('is sent again on a newly opened session page', async () => {
    const first = await faultUntilRefused()
    first.unmount()
    mount(EXAM)

    await answerThroughOneFailure(1)

    expect(texts('status')).toContain('All answers saved')
  })

  it('has its own minute on a page opened while the earlier fault still runs', async () => {
    net.save.mockImplementation(fault)
    const first = mount(EXAM)
    await answer(1)
    await seconds(40)
    first.unmount()
    mount(EXAM)
    await answer(1)
    // More than one minute after the first failure of the earlier page.
    await seconds(35)
    heal()
    await seconds(10)

    expect(texts('status')).toContain('All answers saved')
    expect(texts('alert')).toEqual([])
  })
})

describe('a practice check while the server has a fault', () => {
  it('is sent again after 2 s and after 4 s and then says so at the question', async () => {
    net.check.mockImplementation(fault)
    mount()
    await answer(1)
    expect(net.check).toHaveBeenCalledTimes(1)
    await pass(2_100)
    expect(net.check).toHaveBeenCalledTimes(2)
    await pass(3_500)
    expect(net.check).toHaveBeenCalledTimes(2)
    await pass(600)
    expect(net.check).toHaveBeenCalledTimes(3)

    expect(texts('alert').some((t) => t.includes('Failed to check answer'))).toBe(true)
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()
    await seconds(20)
    expect(net.check).toHaveBeenCalledTimes(3)
  })
})

describe('an exam whose time is over', () => {
  it('is submitted one time without a press once the connection is back', async () => {
    mount(examEndingIn(10))
    await answer(1)
    disconnect()
    await seconds(25)

    expect(bodyText()).toContain(SUBMITS_LATER)
    expect(net.finish).not.toHaveBeenCalled()
    await reconnect()
    await seconds(30)
    expect(net.finish).toHaveBeenCalledTimes(1)
  })

  it.each([
    ['slow', -5 * 60_000],
    ['fast', 5 * 60_000],
  ])(
    'opens the window at the end on the server when the device is 5 minutes %s',
    async (_name, wrong) => {
      const opened = { server: Date.now(), stopwatch: performance.now() }
      const serverTime = () => opened.server + performance.now() - opened.stopwatch
      vi.stubGlobal('fetch', async () => ({ ok: true, json: async () => ({ now: serverTime() }) }))
      const exam = examEndingIn(10)
      vi.setSystemTime(opened.server + wrong)
      mount(exam)

      await seconds(8)
      expect(bodyText()).not.toContain('Time expired!')
      await seconds(4)
      expect(bodyText()).toContain('Time expired!')
    },
  )

  it('sends the waiting answers before the submit, also when the connection drops between them', async () => {
    const order: string[] = []
    net.save.mockImplementation((i: { questionId: string }) => {
      order.push(i.questionId)
      // The connection goes again after the last waiting answer.
      if (order.length === 2) net.down = true
      return { success: true }
    })
    net.finish.mockImplementation(() => {
      order.push('submit')
      return { success: true }
    })
    mount(examEndingIn(10))
    disconnect()
    await answer(1)
    await next()
    await answer(2)
    await seconds(25)

    await reconnect()
    await seconds(2)
    expect(order).toEqual([id(1), id(2)])
    await reconnect()
    await seconds(20)
    expect(order).toEqual([id(1), id(2), 'submit'])
  })

  it('sends the answer that an earlier page stored before the submit of a reloaded exam', async () => {
    const sessionId = nextSessionId()
    sessionStorage.setItem(
      `quiz-unsent:user-1:${sessionId}`,
      JSON.stringify({
        [id(1)]: {
          questionType: 'multiple_choice',
          answer: { selectedOptionId: 'a' },
          responseTimeMs: 1_000,
        },
      }),
    )
    const order: string[] = []
    net.save.mockImplementation((i: { questionId: string }) => {
      order.push(i.questionId)
      return { success: true }
    })
    net.finish.mockImplementation(() => {
      order.push('submit')
      return { success: true }
    })

    // Opened after its end: the automatic submit follows its 10 s countdown.
    mount({ ...examEndingIn(-1), sessionId })
    await seconds(20)

    expect(order).toEqual([id(1), 'submit'])
  })

  it('is submitted without a press when the server works again after a failed submit, also after answers used up their minute', async () => {
    net.save.mockImplementation(fault)
    net.finish.mockImplementationOnce(fault).mockImplementation(() => ({ success: true }))
    mount(examEndingIn(90))
    await answer(1)
    await seconds(75)
    expect(texts('alert')).toContain(NOT_SAVED_1)
    expect(net.finish).not.toHaveBeenCalled()

    // The time ends at 90 s; after the 10 s countdown the last send of the answer takes a few seconds.
    await seconds(45)

    expect(net.finish).toHaveBeenCalledTimes(2)
  })
})

describe('Submit, Save for Later and Discard without a connection when no answer waits', () => {
  it.each([
    ['Submit', [/^submit (quiz|practice exam)$/i, /submit anyway/i], net.finish],
    ['Save for Later', [/save for later/i], net.saveForLater],
    ['Discard', [/discard quiz/i, /yes, discard/i], net.discard],
  ])(
    'says that the server could not be reached on %s and sends nothing later',
    async (_n, presses, action) => {
      mount()
      await answer(1)
      disconnect()
      await openFinishDialog()
      for (const name of presses) await press(name)
      await seconds(1)

      expect(screen.getByRole('dialog')).toHaveTextContent(UNREACHABLE)
      await reconnect()
      await seconds(30)
      expect(action).not.toHaveBeenCalled()
    },
  )
})

/** A mock exam in which the save of question 3 was refused after one minute of server faults. */
async function refusedThirdAnswer(over: Props) {
  net.save.mockImplementation(fault)
  const view = mount(over)
  await next()
  await next()
  await answer(3)
  await seconds(75)
  expect(texts('alert')).toContain('Question 3 was not saved. Open it to see why.')
  const stored = sessionStorage.getItem(`quiz-unsent:user-1:${view.sessionId}`) ?? ''
  expect(stored).toContain(id(3))
  return view
}

/** From now on the server works; the list shows the saves and submits that it gets, in order. */
function healAndRecord() {
  const order: string[] = []
  net.save.mockReset()
  net.save.mockImplementation((i: { questionId: string }) => {
    order.push(i.questionId)
    return { success: true }
  })
  net.finish.mockImplementation(() => {
    order.push('submit')
    return { success: true }
  })
  return order
}

describe('a refused exam answer at the end of the time', () => {
  it('is sent before the submit when the server works again', async () => {
    await refusedThirdAnswer(examEndingIn(90))
    const order = healAndRecord()
    expect(order).toEqual([])

    // The time ends at 90 s; the automatic submit follows its 10 s countdown.
    await seconds(40)

    expect(order).toEqual([id(3), 'submit'])
  }, 30_000)

  it('does not keep the submit back when the server now refuses it for good', async () => {
    await refusedThirdAnswer(examEndingIn(90))
    const order = healAndRecord()
    net.save.mockImplementation((i: { questionId: string }) => {
      order.push(i.questionId)
      return {
        success: false,
        error:
          'The time limit for this session has passed. Finish the session to submit your answers.',
      }
    })

    await seconds(40)

    expect(order).toEqual([id(3), 'submit'])
  }, 30_000)

  it('is sent one more time when it is refused while the submit waits for it', async () => {
    const order: string[] = []
    let firstSend: number | null = null
    // The minute of the answer ends about 62 s after its first send; the server works after 63 s.
    net.save.mockImplementation((i: { questionId: string }) => {
      firstSend ??= Date.now()
      if (Date.now() - firstSend < 63_000) fault()
      order.push(i.questionId)
      return { success: true }
    })
    net.finish.mockImplementation(() => {
      order.push('submit')
      return { success: true }
    })
    mount(examEndingIn(10))
    await next()
    await next()
    await answer(3)

    await seconds(90)

    expect(order).toEqual([id(3), 'submit'])
  }, 30_000)

  it('is not sent by a submit before the end of the time, only by the automatic one', async () => {
    await refusedThirdAnswer(examEndingIn(90))
    const order = healAndRecord()
    // One saved answer, so the finish dialog asks about the unanswered questions.
    await press(/Previous/)
    await press(/Previous/)
    await answer(1)
    order.length = 0
    net.finish.mockImplementationOnce(() => {
      order.push('failed submit')
      throw new Error('500')
    })

    await openFinishDialog()
    await press(/^submit practice exam$/i)
    await press(/submit anyway/i)
    await seconds(2)
    expect(order).toEqual(['failed submit'])

    await seconds(40)

    expect(order).toEqual(['failed submit', id(3), 'submit'])
  }, 30_000)

  it('is sent again before the submit that the student presses after a failed one', async () => {
    net.finish.mockImplementation(fault)
    await refusedThirdAnswer(examEndingIn(90))
    // The answer and the automatic submit both use up their minute.
    await seconds(160)
    const order = healAndRecord()

    await press(/^submit practice exam$/i)
    await seconds(2)

    expect(order).toEqual([id(3), 'submit'])
  }, 60_000)
})

describe('the last send of refused answers at the end of the time', () => {
  it('delays the submit by less than 15 s for three answers while the saves still fail', async () => {
    net.save.mockImplementation(fault)
    mount(examEndingIn(90))
    for (const n of [1, 2, 3]) {
      await answer(n)
      await next()
    }
    await seconds(75)
    expect(texts('alert')).toContain('Questions 1, 2 and 3 were not saved. Open them to see why.')

    // The first save from here on is the start of the automatic submit.
    let startedAt: number | null = null
    let submittedAt: number | null = null
    net.save.mockClear()
    net.save.mockImplementation(() => {
      startedAt ??= Date.now()
      fault()
    })
    net.finish.mockImplementation(() => {
      submittedAt ??= Date.now()
      return { success: true }
    })
    await seconds(120)

    expect(new Set(sentQuestionIds())).toEqual(new Set([id(1), id(2), id(3)]))
    expect(net.finish).toHaveBeenCalledTimes(1)
    expect(Number(submittedAt) - Number(startedAt)).toBeLessThan(15_000)
  }, 60_000)

  it('saves the answer before the submit when the saves work again after 3 s', async () => {
    await refusedThirdAnswer(examEndingIn(90))
    const order = healAndRecord()
    let startedAt: number | null = null
    net.save.mockImplementation((i: { questionId: string }) => {
      startedAt ??= Date.now()
      if (Date.now() - startedAt < 3_000) fault()
      order.push(i.questionId)
      return { success: true }
    })

    await seconds(50)

    expect(order).toEqual([id(3), 'submit'])
  }, 30_000)

  it('waits for the connection during an outage and goes out before the submit', async () => {
    await refusedThirdAnswer(examEndingIn(90))
    const order = healAndRecord()
    disconnect()
    // Past the end of the time and the countdown, much longer than a few seconds.
    await seconds(70)
    expect(order).toEqual([])

    await reconnect()
    await seconds(20)

    expect(order).toEqual([id(3), 'submit'])
  }, 30_000)
})

describe('a stored exam answer that gets a server fault after a reload', () => {
  it('is still sent again after 40 s and is saved', async () => {
    const sessionId = nextSessionId()
    sessionStorage.setItem(
      `quiz-unsent:user-1:${sessionId}`,
      JSON.stringify({
        [id(1)]: {
          questionType: 'multiple_choice',
          answer: { selectedOptionId: 'a' },
          responseTimeMs: 1_000,
        },
      }),
    )
    net.save.mockImplementation(fault)
    mount({ ...EXAM, sessionId })
    await seconds(40)
    net.save.mockClear()
    heal()
    await seconds(12)

    expect(sentQuestionIds()).toEqual([id(1)])
    expect(texts('status')).toContain('All answers saved')
  }, 30_000)
})
