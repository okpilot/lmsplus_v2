import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { InvigilationReportHeader } from './invigilation-report-header'

describe('InvigilationReportHeader', () => {
  it('links Sitting back to the sitting roster when sittingId is given', () => {
    render(<InvigilationReportHeader studentName="Ann" sittingId="abc" />)
    expect(screen.getByRole('link', { name: 'Sitting' }).getAttribute('href')).toBe(
      '/app/invigilation/abc',
    )
    expect(screen.getByRole('link', { name: 'Exam invigilation' }).getAttribute('href')).toBe(
      '/app/invigilation',
    )
    expect(screen.getByText('Ann')).toBeTruthy()
  })

  it('renders Sitting as plain text when sittingId is missing', () => {
    render(<InvigilationReportHeader studentName="Ann" />)
    expect(screen.queryByRole('link', { name: 'Sitting' })).toBeNull()
    expect(screen.getByText('Sitting')).toBeTruthy()
  })

  it('falls back to "Student" when studentName is null', () => {
    render(<InvigilationReportHeader studentName={null} />)
    expect(screen.getByText('Student')).toBeTruthy()
  })
})
