import { render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { ExamCountdownTimer } from './exam-countdown-timer'

const props = { timeLimitSeconds: 1800, startedAt: Date.now(), onExpired: vi.fn() }

describe('ExamCountdownTimer extraCaption (AC 8)', () => {
  it('defaults to the student caption "+N min added by your invigilator"', () => {
    render(<ExamCountdownTimer {...props} extraSeconds={600} />)
    expect(screen.getByText('+10 min added by your invigilator')).toBeInTheDocument()
  })

  it('shows the student caption for extraCaption="student"', () => {
    render(<ExamCountdownTimer {...props} extraSeconds={300} extraCaption="student" />)
    expect(screen.getByText('+5 min added by your invigilator')).toBeInTheDocument()
  })

  it('shows "+N min granted" for extraCaption="staff"', () => {
    render(<ExamCountdownTimer {...props} extraSeconds={900} extraCaption="staff" />)
    expect(screen.getByText('+15 min granted')).toBeInTheDocument()
    expect(screen.queryByText(/added by your invigilator/)).toBeNull()
  })

  it('shows no caption when nothing was added', () => {
    render(<ExamCountdownTimer {...props} extraSeconds={0} extraCaption="staff" />)
    expect(screen.queryByText(/granted/)).toBeNull()
  })
})
