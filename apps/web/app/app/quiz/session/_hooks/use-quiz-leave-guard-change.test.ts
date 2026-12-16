import { renderHook } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('./use-quiz-navigation-guard', () => ({ useQuizNavigationGuard: vi.fn() }))

import { useQuizLeaveGuard } from './use-quiz-leave-guard'

type Args = Parameters<typeof useQuizLeaveGuard>[0]

function run(over: Record<string, unknown>) {
  const args = {
    isDiscovery: false,
    submitted: { current: false },
    takenOver: false,
    setShowFinishDialog: vi.fn(),
    pendingOptionId: null,
    existingAnswer: undefined,
    ...over,
  } as Args
  return renderHook(() => useQuizLeaveGuard(args)).result.current
}

const CONFIRMED = { selectedOptionId: 'opt-a', responseTimeMs: 1 }

beforeEach(() => {
  vi.resetAllMocks()
})

describe('useQuizLeaveGuard — changing a confirmed answer', () => {
  it('warns when a new option is picked in an opened change and not confirmed', () => {
    expect(
      run({ pendingOptionId: 'opt-b', existingAnswer: CONFIRMED, changing: true }).pendingSelection,
    ).toBe(true)
  })

  it('does not warn when a change is opened without a pick', () => {
    expect(
      run({ pendingOptionId: null, existingAnswer: CONFIRMED, changing: true }).pendingSelection,
    ).toBe(false)
  })

  it('does not warn for a pick on a confirmed answer when no change is open', () => {
    expect(
      run({ pendingOptionId: 'opt-b', existingAnswer: CONFIRMED, changing: false })
        .pendingSelection,
    ).toBe(false)
  })
})
