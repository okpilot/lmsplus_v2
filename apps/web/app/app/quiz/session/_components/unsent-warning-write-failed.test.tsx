// The tab storage refuses the write of an unsent answer, so the old warnings stay true.
import { act, render, renderHook, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('next/navigation', () => ({
  useRouter: () => ({ replace: vi.fn(), push: vi.fn(), refresh: vi.fn() }),
}))
vi.mock('../../actions/quiz-progress', () => ({
  saveQuizAnswer: () => new Promise(() => {}),
  saveQuizPosition: () => Promise.resolve({ success: true }),
}))

import { useQuizState } from '../_hooks/use-quiz-state'
import { _resetConnectionState, setConnectionStatus } from '../_utils/connection-state'
import { _resetWithReconnect } from '../_utils/with-reconnect'
import { ConnectionOverlay } from './connection-overlay'
import { SaveLine, STALL_ESCAPE_MS } from './save-line'

const SESSION_ID = '00000000-0000-4000-a000-000000000001'
const KEY = `quiz-unsent:user-1:${SESSION_ID}`
const QUESTIONS = [{ id: 'q1', options: [], question_type: 'multiple_choice' }]

async function answerWithAFailedWrite() {
  const write = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
    throw new DOMException('full', 'QuotaExceededError')
  })
  const { result, unmount } = renderHook(() =>
    useQuizState({
      userId: 'user-1',
      sessionId: SESSION_ID,
      questions: QUESTIONS as never,
      mode: 'exam',
      examMode: 'mock_exam',
    }),
  )
  await act(async () => {
    await result.current.handleSelectAnswer('opt-a')
  })
  unmount()
  expect(write).toHaveBeenCalledWith(KEY, expect.any(String))
}

beforeEach(() => {
  vi.useFakeTimers()
  sessionStorage.clear()
  _resetConnectionState()
  _resetWithReconnect()
})

afterEach(() => {
  vi.restoreAllMocks()
  vi.useRealTimers()
})

describe('when an unsent answer could not be stored', () => {
  it('warns in the sign-in window that unsaved answers must be entered again', async () => {
    await answerWithAFailedWrite()
    _resetConnectionState()
    render(<ConnectionOverlay />)

    act(() => setConnectionStatus('signed-out'))

    expect(
      screen.getByText(
        'Sign in again to continue. Answers not yet saved will need to be entered again.',
      ),
    ).toBeInTheDocument()
  })

  it('warns at the reload offer that unsaved answers are lost', async () => {
    await answerWithAFailedWrite()
    _resetConnectionState()
    render(
      <SaveLine
        s={{ isExam: true, answerSaves: { unsaved: 1, refusedNumbers: [], hasAnswers: true } }}
      />,
    )

    act(() => setConnectionStatus('slow'))
    act(() => vi.advanceTimersByTime(STALL_ESCAPE_MS))

    expect(screen.getByText('Reloading loses answers that are not saved.')).toBeInTheDocument()
  })
})

describe('a session opened after one whose write failed', () => {
  it('says that its unsaved answers are sent after the sign-in', async () => {
    await answerWithAFailedWrite()
    vi.restoreAllMocks()
    renderHook(() =>
      useQuizState({
        userId: 'user-1',
        sessionId: '00000000-0000-4000-a000-000000000002',
        questions: QUESTIONS as never,
        mode: 'exam',
        examMode: 'mock_exam',
      }),
    )
    _resetConnectionState()
    render(<ConnectionOverlay />)

    act(() => setConnectionStatus('signed-out'))

    expect(
      screen.getByText(
        'Sign in again to continue. Your answers that are not saved yet are sent after that.',
      ),
    ).toBeInTheDocument()
  })
})
