import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { SittingCounts } from './sitting-counts'

describe('SittingCounts', () => {
  it('shows Candidates, Not started, Running and Finished with their values', () => {
    render(<SittingCounts candidates={11} unstartedCodes={4} running={3} finished={2} />)
    for (const [label, value] of [
      ['Candidates', '11'],
      ['Not started', '4'],
      ['Running', '3'],
      ['Finished', '2'],
    ] as const) {
      expect(screen.getByText(label).parentElement?.textContent).toContain(value)
    }
  })

  it('shows zero counts', () => {
    render(<SittingCounts candidates={0} unstartedCodes={0} running={0} finished={0} />)
    expect(screen.getByText('Running').parentElement?.textContent).toContain('0')
  })
})
