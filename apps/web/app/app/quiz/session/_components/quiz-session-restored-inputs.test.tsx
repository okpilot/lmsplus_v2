// An answer that an earlier page stored is shown in the input after a reload (#2220).
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

// The network between the browser and the server. `hold` leaves a call unanswered.
const net = vi.hoisted(() => ({
  hold: false,
  held: [] as Array<() => void>,
  check: vi.fn(),
  save: vi.fn(),
  finish: vi.fn(),
  call(run: () => unknown): Promise<unknown> {
    if (!net.hold) return new Promise((resolve) => resolve(run()))
    return new Promise((resolve) => {
      net.held.push(() => resolve(run()))
    })
  },
}))

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
}))
vi.mock('../../actions/check-non-mc-answer', () => ({
  checkNonMcAnswer: (i: unknown) => net.call(() => net.check(i)),
}))
vi.mock('../../actions/quiz-progress', () => ({
  saveQuizAnswer: (i: unknown) => net.call(() => net.save(i)),
  saveQuizPosition: () => Promise.resolve({ success: true }),
  claimQuizSession: () => Promise.resolve({ success: true }),
}))
vi.mock('../../actions/finish', () => ({
  finishQuizSession: (i: unknown) => net.call(() => net.finish(i)),
}))
vi.mock('../../actions/flag', () => ({
  toggleFlag: () => Promise.resolve({ success: true, flagged: true }),
}))
// The auth probe is outside the app: the server has a fault.
vi.mock('../_utils/classify-failure', () => ({
  classifyFailure: () => Promise.resolve('server'),
  linkIsDown: () => Promise.resolve(false),
}))

import { startServerClock } from '@/lib/server-clock.testkit'
import { _resetConnectionState } from '../_utils/connection-state'
import { _resetRefusedSave } from '../_utils/refused-save'
import { _resetRunnerExit } from '../_utils/runner-exit'
import { _resetSessionTakeover } from '../_utils/session-takeover'
import { _resetWithReconnect } from '../_utils/with-reconnect'
import { preloadDragInputs } from './lazy-answer-inputs'
import { QuizSession } from './quiz-session'

const qid = (n: number) => `00000000-0000-4000-a000-0000000000${n}1`
const BASE = {
  question_image_url: null,
  question_number: null,
  explanation_text: null,
  explanation_image_url: null,
  options: [],
  dialog_template: null,
  blanks_safe: null,
  ordering_items: null,
  diagram_config: null,
}
const dialogQuestion = {
  ...BASE,
  id: qid(1),
  question_text: 'Stem dialog',
  question_type: 'dialog_fill' as const,
  dialog_template: '[pilot] Request {{0}} please',
  blanks_safe: [{ index: 0 }],
}
const orderingQuestion = {
  ...BASE,
  id: qid(2),
  question_text: 'Stem ordering',
  question_type: 'ordering' as const,
  // Delivered order; the student's order below differs from it in every slot.
  ordering_items: [
    { id: 'first', text: 'Item first' },
    { id: 'second', text: 'Item second' },
    { id: 'third', text: 'Item third' },
  ],
}
const diagramQuestion = {
  ...BASE,
  id: qid(3),
  question_text: 'Stem diagram',
  question_type: 'diagram_label' as const,
  diagram_config: {
    image_ref: 'rwy-2709-lh-pattern',
    zones: [{ id: 'z1', x: 0.1, y: 0.1, w: 0.1, h: 0.1 }],
    labels: [
      { id: 'l1', text: 'Upwind' },
      { id: 'l2', text: 'Downwind' },
    ],
  },
}
const STUDENT_ORDER = ['third', 'first', 'second']

const REFUSED = 'This answer could not be saved. Please review it and try again.'
/** The text at the question of an exam answer that could not be saved. */
const REFUSED_SAVE = 'This answer was not saved. Answer again.'

let sessions = 0
const nextSessionId = () => `00000000-0000-4000-c000-${String(++sessions).padStart(12, '0')}`

type Question = typeof dialogQuestion | typeof orderingQuestion | typeof diagramQuestion

/** Opens a practice quiz whose tab still holds an answer that was never sent. */
function reload(question: Question, answer: object) {
  const sessionId = nextSessionId()
  sessionStorage.setItem(
    `quiz-unsent:user-1:${sessionId}`,
    JSON.stringify({
      [question.id]: { questionType: question.question_type, answer, responseTimeMs: 1_000 },
    }),
  )
  render(<QuizSession userId="user-1" questions={[question]} mode="study" sessionId={sessionId} />)
}

const pass = (ms = 0) => act(() => vi.advanceTimersByTimeAsync(ms))
async function seconds(count: number) {
  for (let i = 0; i < count; i++) await pass(1_000)
}
const button = (name: RegExp) => screen.getAllByRole('button', { name })[0] as HTMLElement
async function press(name: RegExp) {
  fireEvent.click(button(name))
  await pass()
}
async function release() {
  net.hold = false
  for (const settle of net.held.splice(0)) settle()
  await pass(100)
}
// By label: the box is still found while a finish dialog covers the page.
const blank = () => screen.getByLabelText('Blank 1')
const orderingRows = () => screen.getAllByTestId(/^ordering-item-/).map((el) => el.textContent)
const zone = () => screen.getByTestId('diagram-row-z1')
const sentAnswers = () => net.check.mock.calls.map(([i]) => i)

beforeEach(async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true })
  await startServerClock()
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
  // As the page loader does: the drag inputs are on the screen from the first render.
  await preloadDragInputs(['ordering', 'diagram_label'])
  sessionStorage.clear()
  localStorage.clear()
  net.hold = false
  net.held = []
  for (const fake of [net.check, net.save, net.finish]) fake.mockReset()
  net.save.mockReturnValue({ success: true })
  net.finish.mockReturnValue({ success: true })
  _resetConnectionState()
  _resetWithReconnect()
  _resetSessionTakeover()
  _resetRefusedSave()
  _resetRunnerExit()
})

// The send queue outlives a test: let what still waits go out before the next test.
afterEach(async () => {
  cleanup()
  net.save.mockImplementation(() => ({ success: true }))
  net.check.mockImplementation(() => ({ success: false, error: REFUSED }))
  await release()
  await seconds(75)
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

const checked = (result: object) => ({
  success: true,
  isCorrect: true,
  explanationText: null,
  explanationImageUrl: null,
  ...result,
})

describe('a stored answer after a reload', () => {
  it('is shown in the blanks of a dialog', async () => {
    net.check.mockReturnValue(
      checked({
        questionType: 'dialog_fill',
        blanks: [{ index: 0, isCorrect: true, canonical: 'taxi' }],
      }),
    )
    reload(dialogQuestion, { blankAnswers: [{ index: 0, text: 'taxi' }] })
    await pass(100)

    expect(blank()).toHaveValue('taxi')
  })

  it('is graded in the order of the student, not in the delivered order', async () => {
    net.check.mockReturnValue(checked({ questionType: 'ordering', correctOrder: STUDENT_ORDER }))
    reload(orderingQuestion, { order: STUDENT_ORDER })
    await pass(100)

    expect(orderingRows()).toEqual(['Item third', 'Item first', 'Item second'])
    expect(screen.getByTestId('ordering-result')).toHaveTextContent(/^Correct$/)
  })

  it('is shown in the zones of a diagram', async () => {
    net.check.mockReturnValue(
      checked({
        questionType: 'diagram_label',
        correctMapping: [{ zoneId: 'z1', labelId: 'l2' }],
      }),
    )
    reload(diagramQuestion, { mapping: [{ zoneId: 'z1', labelId: 'l2' }] })
    await pass(100)

    expect(zone()).toHaveTextContent('Downwind')
    expect(screen.getByTestId('diagram-label-result')).toHaveTextContent(/^Correct$/)
  })
})

describe('a stored answer that is refused after a reload', () => {
  /** The send is answered only after the input has shown the stored answer to the student. */
  async function refusedAfter(question: Question, answer: object) {
    net.hold = true
    net.check.mockReturnValue({ success: false, error: REFUSED })
    reload(question, answer)
    await pass(100)
    await release()
    expect(screen.getByText(REFUSED)).toBeInTheDocument()
  }

  it('stays in the blanks of a dialog and can be answered again', async () => {
    await refusedAfter(dialogQuestion, { blankAnswers: [{ index: 0, text: 'taxi' }] })

    expect(blank()).toHaveValue('taxi')
    net.check.mockClear()
    fireEvent.change(blank(), { target: { value: 'take-off' } })
    await press(/^Submit Answer$/)
    expect(sentAnswers()).toEqual([
      expect.objectContaining({ blankAnswers: [{ index: 0, text: 'take-off' }] }),
    ])
  })

  it('stays in the order of the student and can be answered again', async () => {
    await refusedAfter(orderingQuestion, { order: STUDENT_ORDER })

    expect(orderingRows()).toEqual(['Item third', 'Item first', 'Item second'])
    net.check.mockClear()
    await press(/^Submit Answer$/)
    expect(sentAnswers()).toEqual([expect.objectContaining({ order: STUDENT_ORDER })])
  })

  it('stays in the zones of a diagram and can be answered again', async () => {
    await refusedAfter(diagramQuestion, { mapping: [{ zoneId: 'z1', labelId: 'l2' }] })

    expect(zone()).toHaveTextContent('Downwind')
    net.check.mockClear()
    await press(/^Submit Answer$/)
    expect(sentAnswers()).toEqual([
      expect.objectContaining({ mapping: [{ zoneId: 'z1', labelId: 'l2' }] }),
    ])
  })
})

describe('a refused dialog answer that the student left and came back to', () => {
  it('is shown in the blanks again when it is sent at the end of the time', async () => {
    net.save.mockImplementation(() => {
      throw new Error('500')
    })
    render(
      <QuizSession
        userId="user-1"
        sessionId={nextSessionId()}
        questions={[dialogQuestion, orderingQuestion]}
        mode="exam"
        examMode="vfr_rt_exam"
        // The time ends 90 s after the exam is opened.
        timeLimitSeconds={120}
        startedAt={new Date(Date.now() - 30_000).toISOString()}
      />,
    )
    await pass()
    fireEvent.change(blank(), { target: { value: 'taxi' } })
    await press(/^(Submit|Confirm) Answer$/)
    await seconds(75)
    expect(screen.getByText(REFUSED_SAVE)).toBeInTheDocument()

    await press(/^Next/)
    await press(/Previous/)
    expect(blank()).toHaveValue('')

    // The server does not answer yet, so the submit waits and the question stays on the screen.
    net.save.mockClear()
    net.save.mockReturnValue({ success: true })
    net.hold = true
    await seconds(40)

    expect(blank()).toHaveValue('taxi')
    await release()
    expect(net.save).toHaveBeenCalledWith(
      expect.objectContaining({
        questionId: qid(1),
        answer: { blankAnswers: [{ index: 0, text: 'taxi' }] },
      }),
    )
  }, 30_000)
})
