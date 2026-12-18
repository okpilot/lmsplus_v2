import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { SaveOutcome } from '../_utils/progress-save'
import type { SendHooks, SendResult } from '../_utils/progress-sync-saves'
import { buildExamAnswerHandlers } from './exam-answer-handlers'

const recordAnswer = vi.fn()
const markSaving = vi.fn()
const clearSaving = vi.fn()
const resendAccepted = vi.fn()
const release = vi.fn()
const getQuestionId = vi.fn()
const dispatch = vi.fn()
const readBack = vi.fn()

type OnRecorded = Parameters<typeof buildExamAnswerHandlers>[0]['onRecorded']

function build(onRecorded?: OnRecorded) {
  return buildExamAnswerHandlers({
    recordAnswer,
    getQuestionId,
    dispatch,
    markSaving,
    clearSaving,
    onRecorded,
    resendAccepted,
    release,
    readBack,
  })
}

/** A send that ended `outcome`, with seq 4. */
const ends = (outcome: SaveOutcome | undefined): OnRecorded =>
  (async () => (outcome ? { outcome, seq: 4 } : undefined)) as OnRecorded

const REFUSAL = { sameResult: false }
const flush = () => new Promise((r) => setTimeout(r, 0))

const eventsOf = (type: string) => dispatch.mock.calls.filter(([, e]) => e.type === type)

beforeEach(() => {
  vi.resetAllMocks()
  dispatch.mockReturnValue([])
})

describe('buildExamAnswerHandlers', () => {
  it.each([
    ['handleSelectAnswer', 'opt-a', { selectedOptionId: 'opt-a' }],
    ['handleTextAnswer', 'cleared', { responseText: 'cleared' }],
    [
      'handleDialogFillAnswer',
      [{ index: 0, text: 'x' }],
      { blankAnswers: [{ index: 0, text: 'x' }] },
    ],
    ['handleOrderingAnswer', ['a', 'b'], { order: ['a', 'b'] }],
    [
      'handleDiagramLabelAnswer',
      [{ zoneId: 'z', labelId: 'l' }],
      { mapping: [{ zoneId: 'z', labelId: 'l' }] },
    ],
  ] as const)('%s buffers the answer', async (key, arg, draft) => {
    recordAnswer.mockReturnValue(true)
    const handler = build()[key] as (a: unknown) => Promise<boolean>
    expect(await handler(arg)).toBe(true)
    expect(recordAnswer).toHaveBeenCalledWith(draft)
  })

  it('resolves false when the answer is already locked', async () => {
    recordAnswer.mockReturnValue(false)
    expect(await build().handleOrderingAnswer(['a'])).toBe(false)
  })

  it('records nothing and resolves false for an empty diagram mapping', async () => {
    expect(await build().handleDiagramLabelAnswer([])).toBe(false)
    expect(recordAnswer).not.toHaveBeenCalled()
  })
})

describe('buildExamAnswerHandlers — onRecorded', () => {
  it('reports a newly recorded draft', async () => {
    const onRecorded = vi.fn()
    recordAnswer.mockReturnValue(true)
    await build(onRecorded).handleSelectAnswer('opt-a')
    expect(onRecorded).toHaveBeenCalledWith(
      { selectedOptionId: 'opt-a' },
      expect.objectContaining({ onSent: expect.any(Function), onThrown: expect.any(Function) }),
    )
  })

  it('stays silent when the answer was already locked', async () => {
    const onRecorded = vi.fn()
    recordAnswer.mockReturnValue(false)
    await build(onRecorded).handleSelectAnswer('opt-a')
    expect(onRecorded).not.toHaveBeenCalled()
  })

  it('tells the model about the send and a throw of it, for the answered question', async () => {
    recordAnswer.mockReturnValue(true)
    getQuestionId.mockReturnValue('q1')
    const onRecorded = vi.fn(async (_d: unknown, hooks?: SendHooks) => {
      hooks?.onSent?.(4)
      hooks?.onThrown?.(4)
      return { outcome: 'failed', seq: 4 } as SendResult
    })
    await build(onRecorded as OnRecorded).handleSelectAnswer('opt-a')
    await flush()
    expect(dispatch).toHaveBeenCalledWith('q1', {
      type: 'sent',
      draft: { selectedOptionId: 'opt-a' },
      seq: 4,
      pin: false,
    })
    expect(dispatch).toHaveBeenCalledWith('q1', { type: 'thrown', seq: 4 })
  })
})

describe('buildExamAnswerHandlers — refused save', () => {
  it('reports the refusal to the answered question when its save is rejected', async () => {
    recordAnswer.mockReturnValue(true)
    getQuestionId.mockReturnValue('q1')
    const onRecorded = vi.fn(async () => {
      getQuestionId.mockReturnValue('q2')
      return { outcome: 'rejected', seq: 4, refusal: REFUSAL } as SendResult
    })
    expect(await build(onRecorded).handleSelectAnswer('opt-a')).toBe(true)
    await flush()
    expect(dispatch).toHaveBeenCalledWith('q1', { type: 'rejected', seq: 4, refusal: REFUSAL })
  })

  it.each(['saved', 'failed', undefined] as const)(
    'reports no refusal when the save resolves %s',
    async (outcome) => {
      recordAnswer.mockReturnValue(true)
      getQuestionId.mockReturnValue('q1')
      await build(ends(outcome)).handleSelectAnswer('opt-a')
      await flush()
      expect(eventsOf('rejected')).toHaveLength(0)
    },
  )

  it('keeps the answer locked and unmarked when the server ignored it as stale', async () => {
    recordAnswer.mockReturnValue(true)
    getQuestionId.mockReturnValue('q1')
    const onRecorded = vi.fn(ends('stale'))
    await build(onRecorded).handleSelectAnswer('opt-a')
    await flush()
    expect(onRecorded).toHaveBeenCalledOnce()
    expect(eventsOf('rejected')).toHaveLength(0)
    expect(eventsOf('saved')).toHaveLength(0)
    expect(dispatch).toHaveBeenCalledWith('q1', { type: 'stale', seq: 4 })
  })

  it('resolves before the save settles', async () => {
    recordAnswer.mockReturnValue(true)
    getQuestionId.mockReturnValue('q1')
    const pending = new Promise<SendResult>(() => {})
    expect(await build(() => pending).handleSelectAnswer('opt-a')).toBe(true)
  })
})

describe('buildExamAnswerHandlers — saved cue', () => {
  it('reports saved to the answered question when its save ends saved, even after navigation', async () => {
    recordAnswer.mockReturnValue(true)
    getQuestionId.mockReturnValue('q1')
    const onRecorded = vi.fn(async () => {
      getQuestionId.mockReturnValue('q2')
      return { outcome: 'saved', seq: 4 } as SendResult
    })
    await build(onRecorded).handleSelectAnswer('opt-a')
    await flush()
    expect(dispatch).toHaveBeenCalledWith('q1', { type: 'saved', seq: 4 })
    expect(eventsOf('saved')).toHaveLength(1)
  })

  it.each(['rejected', 'failed', undefined] as const)(
    'reports nothing saved when the save ends %s',
    async (outcome) => {
      recordAnswer.mockReturnValue(true)
      getQuestionId.mockReturnValue('q1')
      const onRecorded = vi.fn(ends(outcome))
      await build(onRecorded).handleSelectAnswer('opt-a')
      await flush()
      expect(onRecorded).toHaveBeenCalledOnce()
      expect(eventsOf('saved')).toHaveLength(0)
    },
  )

  it('reports nothing saved while the save is still running', async () => {
    recordAnswer.mockReturnValue(true)
    getQuestionId.mockReturnValue('q1')
    const pending = new Promise<SendResult>(() => {})
    await build(() => pending).handleSelectAnswer('opt-a')
    await flush()
    expect(eventsOf('saved')).toHaveLength(0)
    expect(eventsOf('rejected')).toHaveLength(0)
  })

  it('does not mark a locked answer saved', async () => {
    recordAnswer.mockReturnValue(false)
    getQuestionId.mockReturnValue('q1')
    const onRecorded = vi.fn(ends('saved'))
    await build(onRecorded).handleSelectAnswer('opt-a')
    await flush()
    expect(onRecorded).not.toHaveBeenCalled()
    expect(eventsOf('saved')).toHaveLength(0)
  })

  it('asks for a read-back when the model returns that effect for an ended send', async () => {
    recordAnswer.mockReturnValue(true)
    getQuestionId.mockReturnValue('q1')
    dispatch.mockReturnValue([{ readBack: true }])
    await build(ends('rejected')).handleSelectAnswer('opt-a')
    await flush()
    expect(readBack).toHaveBeenCalledWith('q1')
  })
})
