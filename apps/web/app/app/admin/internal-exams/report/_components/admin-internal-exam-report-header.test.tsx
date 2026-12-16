import { render, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

beforeEach(() => {
  vi.resetAllMocks()
})

vi.mock('next/link', () => ({
  default: ({
    href,
    children,
    className,
  }: {
    href: string
    children: React.ReactNode
    className?: string
  }) => (
    <a href={href} className={className}>
      {children}
    </a>
  ),
}))

import { AdminInternalExamReportHeader } from './admin-internal-exam-report-header'

describe('AdminInternalExamReportHeader', () => {
  it('renders the student name as the current breadcrumb segment', () => {
    render(<AdminInternalExamReportHeader studentName="Alice Aviator" />)
    expect(screen.getByText('Alice Aviator')).toBeInTheDocument()
  })

  it('falls back to "Student" when studentName is null', () => {
    render(<AdminInternalExamReportHeader studentName={null} />)
    expect(screen.getByText('Student')).toBeInTheDocument()
  })

  it('renders an Internal Exams breadcrumb link pointing to the attempts tab', () => {
    render(<AdminInternalExamReportHeader studentName="Alice Aviator" />)
    const link = screen.getByRole('link', { name: 'Internal Exams' })
    expect(link).toHaveAttribute('href', '/app/admin/internal-exams?tab=attempts')
  })

  it('with a sitting, links Internal Exams to the list and Sitting to the sitting', () => {
    render(<AdminInternalExamReportHeader studentName="Alice Aviator" sittingId="sit-1" />)
    expect(screen.getByRole('link', { name: 'Internal Exams' })).toHaveAttribute(
      'href',
      '/app/admin/internal-exams',
    )
    expect(screen.getByRole('link', { name: 'Sitting' })).toHaveAttribute(
      'href',
      '/app/admin/internal-exams/sittings/sit-1',
    )
    expect(screen.getByText('Alice Aviator')).toBeInTheDocument()
  })

  it('without a sitting, shows no Sitting segment', () => {
    render(<AdminInternalExamReportHeader studentName="Alice Aviator" />)
    expect(screen.queryByText('Sitting')).not.toBeInTheDocument()
  })
})
