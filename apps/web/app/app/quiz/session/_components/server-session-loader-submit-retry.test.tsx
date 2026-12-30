// The automatic submit of an internal exam: its own minute, and the reads that let it go out (#2220).
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const net = vi.hoisted(() => ({ finish: vi.fn(), read: vi.fn() }))
const router = vi.hoisted(() => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }))
vi.mock('next/navigation', () => ({ useRouter: () => router }))
vi.mock('../../actions/check-answer', () => ({ checkAnswer: vi.fn() }))
vi.mock('../../actions/quiz-progress', () => ({
  saveQuizAnswer: async () => ({ success: true }),
  saveQuizPosition: async () => ({ success: true }),
  claimQuizSession: async () => ({ success: true }),
}))
vi.mock('../../actions/finish', () => ({ finishQuizSession: async () => net.finish() }))
vi.mock('../../actions/saved-quiz', () => ({ saveQuizForLater: vi.fn() }))
vi.mock('../../actions/discard', () => ({ discardQuiz: vi.fn() }))
vi.mock('../../actions/flag', () => ({ toggleFlag: vi.fn() }))
vi.mock('../../actions/end-discovery', () => ({ endDiscovery: vi.fn() }))
// The auth probe is outside the app: the student is signed in and online.
vi.mock('../_utils/classify-failure', () => ({
  classifyFailure: async () => 'server',
  linkIsDown: async () => false,
}))

import { reportUrl } from '@/lib/constants/report-paths'
import { startServerClock } from '@/lib/server-clock.testkit'
import { _resetConnectionState } from '../_utils/connection-state'
import { _resetRefusedSave } from '../_utils/refused-save'
import { _resetRunnerExit } from '../_utils/runner-exit'
import { _resetSessionTakeover } from '../_utils/session-takeover'
import { _resetWithReconnect } from '../_utils/with-reconnect'
import { ServerSessionLoader } from './server-session-loader'

const SESSION = '00000000-0000-4000-b000-000000000001'
const QUESTION = {
  id: '00000000-0000-4000-a000-000000000011',
  question_text: 'Stem 1',
  question_image_url: null,
  question_number: null,
  explanation_text: null,
  explanation_image_url: null,
  options: [{ id: 'a', text: 'Alpha 1' }],
  question_type: 'multiple_choice' as const,
  dialog_template: null,
  blanks_safe: null,
  ordering_items: null,
  diagram_config: null,
}

function fault(): never {
  throw new Error('500')
}
const respond = (status: number, body: unknown) => ({
  ok: status === 200,
  status,
  json: async () => body,
})
const extra = (extraSeconds: number) => respond(200, { extraSeconds, ended: false })

const SUBMITS_AUTOMATICALLY = 'Time expired! Your answers will be submitted automatically.'
const NOT_SUBMITTED = 'Time expired! The exam is not submitted yet.'

/** The time ends 10 s after the exam is opened; the automatic submit follows 10 s later. */
function mountExam() {
  const entry = {
    kind: 'open' as const,
    sessionId: SESSION,
    mode: 'internal_exam' as const,
    questionIds: [QUESTION.id],
    startedAt: new Date(Date.now() - 50_000).toISOString(),
    timeLimitSeconds: 60,
    passMark: 75,
    extraSeconds: 0,
    subjectName: 'Meteorology',
    subjectCode: '050',
    seed: { answers: {}, pinnedQuestionIds: [], currentIndex: 0 },
  }
  const runner = { questions: [QUESTION], flaggedIds: [], feedback: {} }
  return render(<ServerSessionLoader userId="user-1" entry={entry} runner={runner} />)
}

/** One second at a time: the screen renders between the steps of a countdown. */
async function seconds(count: number) {
  for (let i = 0; i < count; i++) await act(() => vi.advanceTimersByTimeAsync(1_000))
}

beforeEach(async () => {
  vi.useFakeTimers()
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
  await startServerClock(async () => net.read())
  sessionStorage.clear()
  localStorage.clear()
  net.finish.mockReset().mockReturnValue({ success: true })
  net.read.mockReset().mockReturnValue(extra(0))
  router.replace.mockReset()
  _resetConnectionState()
  _resetWithReconnect()
  _resetSessionTakeover()
  _resetRefusedSave()
  _resetRunnerExit()
})

afterEach(async () => {
  cleanup()
  net.finish.mockReturnValue({ success: true })
  net.read.mockReturnValue(extra(0))
  await seconds(75)
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

describe('the automatic submit of an internal exam', () => {
  it('shows the error and the button after one minute of faults, and a press tries again', async () => {
    net.finish.mockImplementation(fault)
    mountExam()
    await seconds(70)
    expect(screen.getByRole('button', { name: /submitting/i })).toBeDisabled()
    expect(
      screen.queryByText('The server has a fault. Wait a moment and press the button again.'),
    ).not.toBeInTheDocument()
    expect(screen.getByRole('dialog')).toHaveTextContent(SUBMITS_AUTOMATICALLY)

    await seconds(20)
    expect(screen.getByRole('dialog')).toHaveTextContent(
      'The server has a fault. Wait a moment and press the button again.',
    )
    expect(screen.getByRole('dialog')).toHaveTextContent(NOT_SUBMITTED)
    expect(screen.getByRole('dialog')).not.toHaveTextContent('Auto-submitting in')
    const sent = net.finish.mock.calls.length
    await seconds(30)
    expect(net.finish).toHaveBeenCalledTimes(sent)

    net.finish.mockReset().mockImplementationOnce(fault).mockReturnValue({ success: true })
    fireEvent.click(screen.getByRole('button', { name: 'Submit Internal Exam' }))
    await seconds(5)
    expect(net.finish).toHaveBeenCalledTimes(2)
    expect(router.replace).toHaveBeenCalledWith(reportUrl('internal_exam', SESSION))
  })

  it('is sent again when the server answers that it could not finish', async () => {
    net.finish.mockReturnValueOnce({
      success: false,
      error: 'Could not finish the quiz. Please try again.',
    })
    mountExam()
    await seconds(30)

    expect(net.finish).toHaveBeenCalledTimes(2)
    expect(router.replace).toHaveBeenCalledWith(reportUrl('internal_exam', SESSION))
  })

  it('goes out after its countdown when a submit from before the end of the time failed', async () => {
    net.finish.mockImplementationOnce(fault)
    mountExam()
    fireEvent.click(screen.getByRole('button', { name: /Alpha 1/ }))
    fireEvent.click(screen.getByRole('button', { name: /^(Submit|Confirm) Answer$/ }))
    await seconds(1)
    fireEvent.click(screen.getByRole('button', { name: /^Finish/ }))
    fireEvent.click(screen.getByRole('button', { name: 'Submit Internal Exam' }))
    await seconds(1)
    expect(screen.getByRole('dialog')).toHaveTextContent(
      'The server has a fault. Wait a moment and press the button again.',
    )

    await seconds(12)
    expect(screen.getByRole('dialog')).toHaveTextContent(SUBMITS_AUTOMATICALLY)
    expect(screen.getByRole('dialog')).toHaveTextContent('Auto-submitting in')
    expect(net.finish).toHaveBeenCalledTimes(1)
    await seconds(10)
    expect(net.finish).toHaveBeenCalledTimes(2)
  })

  it('goes out when the status read says that the attempt is not found', async () => {
    // One reload of the page was already done for this session.
    sessionStorage.setItem(`session-status-reload:${SESSION}`, '1')
    mountExam()
    net.read.mockReturnValue(respond(404, { error: 'not_found' }))
    await seconds(19)
    expect(net.finish).not.toHaveBeenCalled()
    await seconds(3)
    expect(net.finish).toHaveBeenCalledTimes(1)
  })

  it('opens no report when the student left the quiz before the status read answered', async () => {
    const view = mountExam()
    await seconds(19)
    let answerRead: (response: unknown) => void = () => {}
    net.read.mockReturnValue(
      new Promise((resolve) => {
        answerRead = resolve
      }),
    )
    await seconds(2)
    expect(screen.getByRole('button', { name: /submitting/i })).toBeDisabled()

    view.unmount()
    answerRead(respond(200, { extraSeconds: 0, ended: true }))
    await seconds(10)

    expect(router.replace).not.toHaveBeenCalled()
  })

  it('goes out when the extra time that the server gives is already over', async () => {
    mountExam()
    net.read.mockReturnValue(respond(500, {}))
    await seconds(30)
    expect(net.finish).not.toHaveBeenCalled()
    // The new end is 15 s after the exam was opened.
    net.read.mockReturnValue(extra(5))
    await seconds(10)
    expect(net.finish).toHaveBeenCalledTimes(1)
  })
})
