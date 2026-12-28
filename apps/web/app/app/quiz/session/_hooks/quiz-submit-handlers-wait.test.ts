import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createMockRouter } from '@/lib/test-support/mock-router'

const { mockSubmit, mockSave, mockDiscard, mockWhenQueueIdle } = vi.hoisted(() => ({
  mockSubmit: vi.fn(),
  mockSave: vi.fn(),
  mockDiscard: vi.fn(),
  mockWhenQueueIdle: vi.fn(),
}))

vi.mock('./quiz-submit', () => ({
  handleSubmitSession: (...a: unknown[]) => mockSubmit(...a),
  handleSaveSession: (...a: unknown[]) => mockSave(...a),
  handleDiscardSession: (...a: unknown[]) => mockDiscard(...a),
}))
vi.mock('../_utils/with-reconnect', () => ({ whenQueueIdle: () => mockWhenQueueIdle() }))

import { _resetConnectionState, setConnectionStatus } from '../_utils/connection-state'
import { buildHandleDiscard, buildHandleSave, buildHandleSubmit } from './quiz-submit-handlers'

function openGate() {
  const gate: { open: () => void } = { open: () => {} }
  mockWhenQueueIdle.mockReturnValue(
    new Promise<void>((resolve) => {
      gate.open = resolve
    }),
  )
  return gate
}

function baseDeps() {
  return {
    userId: 'u',
    sessionId: 's',
    router: createMockRouter(),
    setPendingAction: vi.fn(),
    setError: vi.fn(),
    setStopped: vi.fn(),
    submitted: { current: false },
    inFlight: { current: false },
    storeRef: { current: { answers: new Map(), refusals: new Map() } },
  }
}

function submitDeps() {
  return {
    ...baseDeps(),
    navFallbackTimer: { current: null as ReturnType<typeof setTimeout> | null },
    setShowFinishDialog: vi.fn(),
  }
}

beforeEach(() => {
  vi.resetAllMocks()
  _resetConnectionState()
  mockWhenQueueIdle.mockResolvedValue(undefined)
  mockSubmit.mockResolvedValue(undefined)
  mockSave.mockResolvedValue(undefined)
  mockDiscard.mockResolvedValue(undefined)
})

describe('finish actions wait for queued saves', () => {
  it('holds the submit until queued saves have settled', async () => {
    const gate = openGate()
    const run = buildHandleSubmit(submitDeps())()
    await Promise.resolve()
    expect(mockSubmit).not.toHaveBeenCalled()
    gate.open()
    await run
    expect(mockSubmit).toHaveBeenCalledTimes(1)
  })

  it('shows the submit as in flight and clears the error while it waits', async () => {
    const gate = openGate()
    const deps = submitDeps()
    const run = buildHandleSubmit(deps)()
    expect(deps.setPendingAction).toHaveBeenCalledWith('submit')
    expect(deps.setError).toHaveBeenCalledWith(null)
    gate.open()
    await run
  })

  it('ignores a second submit tap while the first is waiting', async () => {
    const gate = openGate()
    const handleSubmit = buildHandleSubmit(submitDeps())
    const first = handleSubmit()
    await handleSubmit()
    gate.open()
    await first
    expect(mockSubmit).toHaveBeenCalledTimes(1)
  })

  it('holds save-for-later until queued saves have settled', async () => {
    const gate = openGate()
    const deps = baseDeps()
    const run = buildHandleSave(deps)()
    await Promise.resolve()
    expect(mockSave).not.toHaveBeenCalled()
    expect(deps.setPendingAction).toHaveBeenCalledWith('save')
    gate.open()
    await run
    expect(mockSave).toHaveBeenCalledTimes(1)
  })

  it('holds discard until queued saves have settled', async () => {
    const gate = openGate()
    const deps = baseDeps()
    const run = buildHandleDiscard(deps)()
    await Promise.resolve()
    expect(mockDiscard).not.toHaveBeenCalled()
    expect(deps.setPendingAction).toHaveBeenCalledWith('discard')
    gate.open()
    await run
    expect(mockDiscard).toHaveBeenCalledTimes(1)
  })
})

describe('the submit after the time is over', () => {
  it('waits for the queued saves, also while the connection is lost', async () => {
    const gate = openGate()
    const deps = submitDeps()
    const run = buildHandleSubmit(deps)(true)

    setConnectionStatus('offline')
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(mockSubmit).not.toHaveBeenCalled()
    expect(deps.setStopped).not.toHaveBeenCalledWith(true)
    expect(deps.setPendingAction).toHaveBeenLastCalledWith('submit')

    gate.open()
    await run
    expect(mockSubmit).toHaveBeenCalledTimes(1)
  })

  it('goes out although an answer was refused during the wait', async () => {
    const gate = openGate()
    const deps = submitDeps()
    const run = buildHandleSubmit(deps)(true)

    deps.storeRef.current.refusals.set('q1', 'refused')
    gate.open()
    await run

    expect(mockSubmit).toHaveBeenCalledTimes(1)
  })
})
