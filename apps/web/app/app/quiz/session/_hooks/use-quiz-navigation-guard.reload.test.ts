import { renderHook } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('./use-back-guard', () => ({ useBackGuard: vi.fn() }))

import { _resetConnectionState } from '../_utils/connection-state'
import { _resetRunnerExit, markRunnerExiting } from '../_utils/runner-exit'
import { useQuizNavigationGuard } from './use-quiz-navigation-guard'

function fire(): BeforeUnloadEvent {
  const e = new Event('beforeunload', { cancelable: true }) as BeforeUnloadEvent
  window.dispatchEvent(e)
  return e
}

beforeEach(() => {
  _resetConnectionState()
  _resetRunnerExit()
})

describe('useQuizNavigationGuard beforeunload', () => {
  it('prevents unload while the runner is not exiting', () => {
    renderHook(() =>
      useQuizNavigationGuard({ submitted: false, takenOver: false, onAttempt: vi.fn() }),
    )
    expect(fire().defaultPrevented).toBe(true)
  })

  it('does not prevent unload synchronously after markRunnerExiting, before any re-render', () => {
    renderHook(() =>
      useQuizNavigationGuard({ submitted: false, takenOver: false, onAttempt: vi.fn() }),
    )
    markRunnerExiting()
    expect(fire().defaultPrevented).toBe(false)
  })
})
