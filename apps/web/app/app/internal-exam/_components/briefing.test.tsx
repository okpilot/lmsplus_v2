import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import type { AvailableInternalExam } from '../queries'
import { Briefing } from './briefing'

function row(over: Partial<AvailableInternalExam> = {}): AvailableInternalExam {
  return {
    id: 'code-1',
    subjectId: 'subj-1',
    subjectName: 'Air Law',
    subjectShort: '010',
    expiresAt: '2026-11-29T23:00:00.000Z',
    issuedAt: '2026-11-29T09:00:00.000Z',
    admitted: true,
    briefing: { totalQuestions: 20, timeLimitSeconds: 3600, passMark: 75 },
    sitting: {
      id: 'sit-1',
      scheduledAt: '2026-11-29T09:00:00.000Z',
      mode: 'remote',
      status: 'open',
      permittedMaterials: 'Calculator',
    },
    ...over,
  } as AvailableInternalExam
}

describe('Briefing', () => {
  it('shows Subject, Questions, Time limit, Pass mark, Mode and Permitted materials', () => {
    render(<Briefing row={row()} />)
    for (const label of [
      'Subject',
      'Questions',
      'Time limit',
      'Pass mark',
      'Mode',
      'Permitted materials',
    ]) {
      expect(screen.getByText(label)).toBeInTheDocument()
    }
    expect(screen.getByText('20')).toBeInTheDocument()
    expect(screen.getByText('60 minutes')).toBeInTheDocument()
    expect(screen.getByText('75%')).toBeInTheDocument()
    expect(screen.getByText('Remote')).toBeInTheDocument()
    expect(screen.getByText('Calculator')).toBeInTheDocument()
  })

  it('shows whole minutes when the limit divides evenly', () => {
    render(
      <Briefing
        row={row({ briefing: { totalQuestions: 5, timeLimitSeconds: 5400, passMark: 50 } })}
      />,
    )
    expect(screen.getByText('90 minutes')).toBeInTheDocument()
  })

  it.each([
    [60, '1 minute'],
    [90, '1 min 30 s'],
    [150, '2 min 30 s'],
    [1800, '30 minutes'],
    [45, '45 seconds'],
    [1, '1 second'],
  ])('formats a %i second time limit as %s', (timeLimitSeconds, text) => {
    render(
      <Briefing row={row({ briefing: { totalQuestions: 5, timeLimitSeconds, passMark: 50 } })} />,
    )
    expect(screen.getByText(text)).toBeInTheDocument()
  })

  it('shows None when permitted materials is null', () => {
    const r = row()
    render(<Briefing row={{ ...r, sitting: { ...r.sitting!, permittedMaterials: null } }} />)
    expect(screen.getByText('None')).toBeInTheDocument()
  })

  it('omits Questions, Time limit and Pass mark when briefing is null', () => {
    render(<Briefing row={row({ briefing: null })} />)
    expect(screen.queryByText('Questions')).not.toBeInTheDocument()
    expect(screen.queryByText('Time limit')).not.toBeInTheDocument()
    expect(screen.queryByText('Pass mark')).not.toBeInTheDocument()
    expect(screen.getByText('Subject')).toBeInTheDocument()
    expect(screen.getByText('Mode')).toBeInTheDocument()
    expect(screen.getByText('Permitted materials')).toBeInTheDocument()
  })
})
