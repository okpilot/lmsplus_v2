// Discovery stores no answer, so the warnings must not promise that an answer is sent again.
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
const QUESTIONS = [{ id: 'q1', options: [], question_type: 'multiple_choice' }]

function openDiscovery() {
  renderHook(() =>
    useQuizState({
      userId: 'user-1',
      sessionId: SESSION_ID,
      questions: QUESTIONS as never,
      mode: 'discovery',
    }),
  )
}

beforeEach(() => {
  vi.useFakeTimers()
  sessionStorage.clear()
  _resetConnectionState()
  _resetWithReconnect()
})

afterEach(() => vi.useRealTimers())

describe('in Discovery, which stores no answer', () => {
  it('warns in the sign-in window that unsaved answers must be entered again', () => {
    openDiscovery()
    render(<ConnectionOverlay />)

    act(() => setConnectionStatus('signed-out'))

    expect(
      screen.getByText(
        'Sign in again to continue. Answers not yet saved will need to be entered again.',
      ),
    ).toBeInTheDocument()
  })

  it('warns at the reload offer that unsaved answers are lost', () => {
    openDiscovery()
    render(
      <SaveLine
        s={{ isExam: false, answerSaves: { unsaved: 1, refusedNumbers: [], hasAnswers: true } }}
      />,
    )

    act(() => setConnectionStatus('slow'))
    act(() => vi.advanceTimersByTime(STALL_ESCAPE_MS))

    expect(screen.getByText('Reloading loses answers that are not saved.')).toBeInTheDocument()
  })
})
