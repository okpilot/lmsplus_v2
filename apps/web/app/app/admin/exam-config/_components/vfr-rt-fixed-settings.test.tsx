import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import type { VfrRtPools } from '@/lib/queries/vfr-rt-pools'
import { VfrRtFixedSettings } from './vfr-rt-fixed-settings'

function pools(p1: number, p2: number, subtopics: number): VfrRtPools {
  return {
    total: p1 + p2 + 2 * subtopics,
    p1: { topicCode: 'P1_ACRONYMS', found: true, need: p1, have: p1 },
    p2: { topicCode: 'P2_DIALOG', found: true, need: p2, have: p2 },
    p3: {
      topicCode: 'P3_MC',
      found: true,
      subtopics: Array.from({ length: subtopics }, (_, i) => ({
        code: `S${i}`,
        name: `Sub ${i}`,
        need: 2,
        have: 2,
      })),
    },
  }
}

describe('VfrRtFixedSettings', () => {
  it('shows the fixed time limit, pass rule and the reason they cannot be changed', () => {
    render(<VfrRtFixedSettings pools={pools(8, 9, 4)} />)
    expect(screen.getByText('Fixed exam settings')).toBeInTheDocument()
    expect(
      screen.getByText('The VFR RT exam format sets these values. You cannot change them here.'),
    ).toBeInTheDocument()
    expect(screen.getByText('Time limit: 30 minutes')).toBeInTheDocument()
    expect(screen.getByText('Pass: 75 % or more in each part.')).toBeInTheDocument()
  })

  it.each([
    [8, 9, 4, 'Questions: 25. Part 1: 8. Part 2: 9. Part 3: 2 from each of 4 sub-topics.'],
    [20, 12, 3, 'Questions: 38. Part 1: 20. Part 2: 12. Part 3: 2 from each of 3 sub-topics.'],
  ])('shows the live question breakdown for %i / %i / %i', (p1, p2, n, text) => {
    render(<VfrRtFixedSettings pools={pools(p1, p2, n)} />)
    expect(screen.getByText(text)).toBeInTheDocument()
  })

  it('leaves out the question line when the pools are unknown', () => {
    render(<VfrRtFixedSettings pools={null} />)
    expect(screen.getByText('Time limit: 30 minutes')).toBeInTheDocument()
    expect(screen.queryByText(/^Questions:/)).toBeNull()
  })

  it('has no inputs', () => {
    render(<VfrRtFixedSettings pools={pools(8, 9, 4)} />)
    expect(screen.queryAllByRole('textbox')).toHaveLength(0)
    expect(screen.queryAllByRole('spinbutton')).toHaveLength(0)
  })
})
