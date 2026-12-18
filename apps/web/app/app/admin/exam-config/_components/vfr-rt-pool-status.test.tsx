import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import type { VfrRtPools, VfrRtShortfall } from '@/lib/queries/vfr-rt-pools'
import type { VfrRtConfigView } from '../vfr-rt-queries'
import { VfrRtPoolStatus } from './vfr-rt-pool-status'

function pools(over: Partial<VfrRtPools> = {}): VfrRtPools {
  return {
    total: 21,
    p1: { topicCode: 'P1_ACRONYMS', found: true, need: 8, have: 8 },
    p2: { topicCode: 'P2_DIALOG', found: true, need: 9, have: 9 },
    p3: {
      topicCode: 'P3_MC',
      found: true,
      subtopics: [
        { code: 'P3_NUMBERS', name: 'Numbers', need: 2, have: 2 },
        { code: 'P3_EMERGENCY', name: 'Emergency', need: 2, have: 2 },
      ],
    },
    ...over,
  }
}

function view(
  p: VfrRtPools | null,
  shortfalls: VfrRtShortfall[] = [],
  partsValid = true,
): VfrRtConfigView {
  return { subjectId: 's', partsValid, pools: p, shortfalls }
}

describe('VfrRtPoolStatus', () => {
  it('lists every part and sub-topic with its count and says when all pools are full', () => {
    render(<VfrRtPoolStatus view={view(pools())} />)
    expect(screen.getByText('Question pools')).toBeInTheDocument()
    expect(screen.getByText('Part 1 (P1_ACRONYMS): 8 questions, 8 needed.')).toBeInTheDocument()
    expect(screen.getByText('Part 2 (P2_DIALOG): 9 questions, 9 needed.')).toBeInTheDocument()
    expect(
      screen.getByText('Part 3, P3_NUMBERS Numbers: 2 questions, 2 needed.'),
    ).toBeInTheDocument()
    expect(screen.getByText('All question pools are full.')).toBeInTheDocument()
  })

  it('starts a short line with the word Short so colour is not the only signal', () => {
    const p = pools({ p1: { topicCode: 'P1_ACRONYMS', found: true, need: 8, have: 5 } })
    render(
      <VfrRtPoolStatus
        view={view(p, [
          { kind: 'short', text: 'Short: Part 1 (P1_ACRONYMS): 5 questions, 8 needed.' },
        ])}
      />,
    )
    expect(
      screen.getByText('Short: Part 1 (P1_ACRONYMS): 5 questions, 8 needed.'),
    ).toBeInTheDocument()
    expect(screen.queryByText('All question pools are full.')).toBeNull()
  })

  it('marks a short Part 3 sub-topic', () => {
    const p = pools()
    p.p3.subtopics = [{ code: 'P3_EMERGENCY', name: 'Emergency', need: 2, have: 1 }]
    render(
      <VfrRtPoolStatus
        view={view(p, [
          { kind: 'short', text: 'Short: Part 3, P3_EMERGENCY Emergency: 1 questions, 2 needed.' },
        ])}
      />,
    )
    expect(
      screen.getByText('Short: Part 3, P3_EMERGENCY Emergency: 1 questions, 2 needed.'),
    ).toBeInTheDocument()
  })

  it('says a topic is missing', () => {
    const p = pools({ p2: { topicCode: 'P2_Q', found: false, need: 9, have: 0 } })
    render(
      <VfrRtPoolStatus
        view={view(p, [{ kind: 'missing', text: 'Topic P2_Q for Part 2 is missing.' }])}
      />,
    )
    expect(screen.getByText('Topic P2_Q for Part 2 is missing.')).toBeInTheDocument()
  })

  it('says Part 3 has no sub-topics', () => {
    const p = pools()
    p.p3.subtopics = []
    render(
      <VfrRtPoolStatus
        view={view(p, [
          { kind: 'noSubtopics', text: 'Part 3 (P3_MC) has no sub-topics. Add at least one.' },
        ])}
      />,
    )
    expect(
      screen.getByText('Part 3 (P3_MC) has no sub-topics. Add at least one.'),
    ).toBeInTheDocument()
  })

  it('says the pools could not be read when there is no view', () => {
    render(<VfrRtPoolStatus view={null} />)
    expect(screen.getByText('Failed to check VFR RT question pools')).toBeInTheDocument()
  })

  it('says the part settings are not valid when parts_config is invalid', () => {
    render(<VfrRtPoolStatus view={view(null, [], false)} />)
    expect(
      screen.getByText('The VFR RT part settings saved for this school are not valid.'),
    ).toBeInTheDocument()
  })
})
