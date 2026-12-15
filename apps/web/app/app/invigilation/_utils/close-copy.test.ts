import { describe, expect, it } from 'vitest'
import { closeDialogText, notStartedText } from './close-copy'

describe('notStartedText', () => {
  it('uses the plural', () => {
    expect(notStartedText(2)).toBe('2 exams have not started')
  })

  it('uses the singular', () => {
    expect(notStartedText(1)).toBe('1 exam has not started')
  })
})

describe('closeDialogText', () => {
  it('names the exams that will be marked absent, then the codes to void', () => {
    expect(closeDialogText({ notStarted: 2, unstarted: 2 })).toBe(
      '2 exams have not started: they will be marked absent. 2 unstarted codes will be voided.',
    )
  })

  it('uses the singular', () => {
    expect(closeDialogText({ notStarted: 1, unstarted: 1 })).toBe(
      '1 exam has not started: it will be marked absent. 1 unstarted code will be voided.',
    )
  })

  it('names only the absent exams when no code is left to void', () => {
    expect(closeDialogText({ notStarted: 2, unstarted: 0 })).toBe(
      '2 exams have not started: they will be marked absent.',
    )
  })

  it('names only the codes when every exam has started', () => {
    expect(closeDialogText({ notStarted: 0, unstarted: 2 })).toBe(
      '2 unstarted codes will be voided.',
    )
  })

  it('asks a plain question at 0 and 0', () => {
    expect(closeDialogText({ notStarted: 0, unstarted: 0 })).toBe('Close this sitting?')
  })

  it.each([0, 1, 4])('never mentions reopening or keeping time (%i)', (n) => {
    const t = closeDialogText({ notStarted: n, unstarted: n }).toLowerCase()
    expect(t).not.toContain('reopen')
    expect(t).not.toContain('keep their time')
  })
})
