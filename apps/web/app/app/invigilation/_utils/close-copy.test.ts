import { describe, expect, it } from 'vitest'
import { closeDialogText } from './close-copy'

describe('closeDialogText', () => {
  it('joins both sentences for plural counts', () => {
    expect(closeDialogText({ running: 3, unstarted: 2 })).toBe(
      '3 candidates are still writing — they keep their time. 2 unstarted codes will be voided.',
    )
  })

  it('uses singular forms for 1 / 1', () => {
    expect(closeDialogText({ running: 1, unstarted: 1 })).toBe(
      '1 candidate is still writing — they keep their time. 1 unstarted code will be voided.',
    )
  })

  it('omits the running sentence at 0 running', () => {
    expect(closeDialogText({ running: 0, unstarted: 4 })).toBe('4 unstarted codes will be voided.')
  })

  it('omits the voided sentence at 0 unstarted', () => {
    expect(closeDialogText({ running: 2, unstarted: 0 })).toBe(
      '2 candidates are still writing — they keep their time.',
    )
  })

  it('asks a plain question when both are 0', () => {
    expect(closeDialogText({ running: 0, unstarted: 0 })).toBe('Close this sitting?')
  })

  it.each([
    [3, 2],
    [1, 1],
    [0, 4],
    [2, 0],
    [0, 0],
  ])('never mentions reopening (%i, %i)', (running, unstarted) => {
    expect(closeDialogText({ running, unstarted }).toLowerCase()).not.toContain('reopen')
  })
})
