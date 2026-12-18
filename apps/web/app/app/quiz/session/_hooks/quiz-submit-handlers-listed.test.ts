import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createMockRouter } from '@/lib/test-support/mock-router'
import type { DraftAnswer } from '../../types'

const { mockSubmit, mockWhenQueueIdle } = vi.hoisted(() => ({
  mockSubmit: vi.fn(),
  mockWhenQueueIdle: vi.fn(),
}))

vi.mock('./quiz-submit', () => ({
  handleSubmitSession: (...a: unknown[]) => mockSubmit(...a),
  handleSaveSession: vi.fn(),
  handleDiscardSession: vi.fn(),
}))
vi.mock('../_utils/with-reconnect', () => ({ whenQueueIdle: () => mockWhenQueueIdle() }))

import { buildHandleSave, buildHandleSubmit } from './quiz-submit-handlers'

function deps(unknownIds: () => ReadonlySet<string>) {
  return {
    userId: 'u',
    sessionId: 's',
    router: createMockRouter(),
    setPendingAction: vi.fn(),
    setError: vi.fn(),
    submitted: { current: false },
    inFlight: { current: false },
    answersRef: { current: new Map<string, DraftAnswer>() },
    navFallbackTimer: { current: null as ReturnType<typeof setTimeout> | null },
    setShowFinishDialog: vi.fn(),
    unknownIds,
  }
}

beforeEach(() => {
  vi.resetAllMocks()
  mockWhenQueueIdle.mockResolvedValue(undefined)
  mockSubmit.mockResolvedValue(undefined)
})

describe('student Submit with a question that turns unknown', () => {
  it('stops with "listed" and submits nothing when a question turns unknown while queued saves settle', async () => {
    let unknown = new Set<string>()
    mockWhenQueueIdle.mockImplementation(async () => {
      unknown = new Set(['q1'])
    })
    const d = deps(() => unknown)
    const result = await buildHandleSubmit(d)()
    expect(result).toBe('listed')
    expect(mockSubmit).not.toHaveBeenCalled()
    expect(d.setError).not.toHaveBeenCalledWith(expect.any(String))
  })

  it('clears the in-flight flag after listing so the next press submits', async () => {
    let unknown = new Set<string>()
    mockWhenQueueIdle.mockImplementationOnce(async () => {
      unknown = new Set(['q1'])
    })
    const d = deps(() => unknown)
    const submit = buildHandleSubmit(d)
    expect(await submit()).toBe('listed')
    await submit()
    expect(mockSubmit).toHaveBeenCalledTimes(1)
  })

  it('never lists on the timer submit', async () => {
    let unknown = new Set<string>()
    mockWhenQueueIdle.mockImplementation(async () => {
      unknown = new Set(['q1'])
    })
    const d = deps(() => unknown)
    const result = await buildHandleSubmit(d)({ timeExpired: true })
    expect(result).toBeUndefined()
    expect(mockSubmit).toHaveBeenCalledTimes(1)
  })

  it('Save for Later never lists', async () => {
    let unknown = new Set<string>()
    mockWhenQueueIdle.mockImplementation(async () => {
      unknown = new Set(['q1'])
    })
    const d = deps(() => unknown)
    const result = await buildHandleSave(d)()
    expect(result).not.toBe('listed')
  })
})
