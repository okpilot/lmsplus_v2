import { describe, expect, it } from 'vitest'
import { closeDialogText } from './close-copy'

describe('closeDialogText', () => {
  it('names the codes to void', () => {
    expect(closeDialogText({ unstarted: 2 })).toBe('2 unstarted codes will be voided.')
  })

  it('uses the singular for one code', () => {
    expect(closeDialogText({ unstarted: 1 })).toBe('1 unstarted code will be voided.')
  })

  it('asks a plain question at 0 unstarted', () => {
    expect(closeDialogText({ unstarted: 0 })).toBe('Close this sitting?')
  })

  it.each([0, 1, 4])('never mentions reopening or keeping time (%i)', (unstarted) => {
    const t = closeDialogText({ unstarted }).toLowerCase()
    expect(t).not.toContain('reopen')
    expect(t).not.toContain('keep their time')
  })
})
