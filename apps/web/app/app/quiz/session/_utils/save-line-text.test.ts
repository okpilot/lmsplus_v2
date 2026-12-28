import { describe, expect, it } from 'vitest'
import { saveLineText, unavailableText } from './save-line-text'

const BASE = {
  status: 'ok' as const,
  isExam: false,
  timeOver: false,
  unsaved: 0,
  refusedNumbers: [],
  hasAnswers: false,
}
const EXAM = { isExam: true }
const OFFLINE = { status: 'offline' as const }
const SLOW = { status: 'slow' as const }

describe('saveLineText for a problem', () => {
  it.each([
    [
      { ...OFFLINE, ...EXAM, timeOver: true, unsaved: 2 },
      'No internet. The exam is submitted when the connection is back. Keep this page open.',
    ],
    [
      { ...OFFLINE, ...EXAM, unsaved: 2 },
      'No internet. You can continue. 2 answers are not saved yet. They count only if they are saved before the time ends. Keep this page open.',
    ],
    [
      { ...OFFLINE, ...EXAM, unsaved: 1 },
      'No internet. You can continue. 1 answer is not saved yet. It counts only if it is saved before the time ends. Keep this page open.',
    ],
    [
      { ...OFFLINE, unsaved: 2 },
      'No internet. You can continue. 2 answers are not saved yet. Keep this page open.',
    ],
    [
      { ...SLOW, ...EXAM, timeOver: true, unsaved: 2 },
      'Saving takes longer than usual. The exam is submitted after that. Keep this page open.',
    ],
    [
      { ...SLOW, ...EXAM, unsaved: 2 },
      'Saving takes longer than usual. You can continue. 2 answers are not saved yet. They count only if they are saved before the time ends. Keep this page open.',
    ],
    [
      { ...SLOW, ...EXAM, unsaved: 1 },
      'Saving takes longer than usual. You can continue. 1 answer is not saved yet. It counts only if it is saved before the time ends. Keep this page open.',
    ],
    [
      { ...SLOW, unsaved: 2 },
      'Saving takes longer than usual. You can continue. 2 answers are not saved yet. Keep this page open.',
    ],
    [{ ...OFFLINE, ...EXAM }, 'No internet. You can continue. Keep this page open.'],
    [
      { ...OFFLINE, refusedNumbers: [3] },
      'No internet. You can continue. Question 3 was not saved. Open it to see why. Keep this page open.',
    ],
    [
      { refusedNumbers: [3], unsaved: 1, hasAnswers: true },
      'Question 3 was not saved. Open it to see why.',
    ],
    [{ refusedNumbers: [3, 5] }, 'Questions 3 and 5 were not saved. Open them to see why.'],
    [{ refusedNumbers: [1, 3, 5] }, 'Questions 1, 3 and 5 were not saved. Open them to see why.'],
  ])('%j', (input, text) => {
    expect(saveLineText({ ...BASE, ...input })).toEqual({ problem: true, text })
  })
})

describe('saveLineText while the app waits and a question was not saved', () => {
  const WAITING = { unsaved: 1, refusedNumbers: [1] }

  it.each([
    [
      'no internet',
      OFFLINE,
      'No internet. You can continue. 1 answer is not saved yet. Question 1 was not saved. Open it to see why. Keep this page open.',
    ],
    [
      'slow saving',
      SLOW,
      'Saving takes longer than usual. You can continue. 1 answer is not saved yet. Question 1 was not saved. Open it to see why. Keep this page open.',
    ],
  ])('names the question and counts the waiting answer with %s', (_name, status, text) => {
    expect(saveLineText({ ...BASE, ...status, ...WAITING })).toEqual({ problem: true, text })
  })

  it.each([
    [
      'no internet',
      OFFLINE,
      'No internet. The exam is submitted when the connection is back. Keep this page open.',
    ],
    [
      'slow saving',
      SLOW,
      'Saving takes longer than usual. The exam is submitted after that. Keep this page open.',
    ],
  ])('does not name the question when the exam time is over with %s', (_name, status, text) => {
    const input = { ...BASE, ...EXAM, ...status, ...WAITING, timeOver: true }

    expect(saveLineText(input)).toEqual({ problem: true, text })
  })
})

describe('saveLineText without a problem', () => {
  it.each([
    [{ unsaved: 1, hasAnswers: true }, 'Saving…'],
    [{ hasAnswers: true }, 'All answers saved'],
    [{}, ''],
  ])('%j', (input, text) => {
    expect(saveLineText({ ...BASE, ...input })).toEqual({ problem: false, text })
  })
})

describe('unavailableText', () => {
  it.each([
    ['offline', 'Not available: no connection.'],
    ['slow', 'Not available: saving is not finished.'],
    ['ok', null],
    ['signed-out', null],
  ] as const)('of %s is %s', (status, text) => {
    expect(unavailableText(status)).toBe(text)
  })
})
