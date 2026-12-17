import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { Label } from './label'

describe('Label', () => {
  it('uses text-label and text-muted-foreground, not text-sm', () => {
    render(<Label>Email</Label>)
    const cls = screen.getByText('Email').className.split(/\s+/)
    expect(cls).toContain('text-label')
    expect(cls).toContain('text-muted-foreground')
    expect(cls).not.toContain('text-sm')
  })

  it('shows a not-allowed cursor and dimmed text when it wraps a disabled control, without dimming the control twice', () => {
    render(<Label>Email</Label>)
    const cls = screen.getByText('Email').className.split(/\s+/)
    expect(cls).toContain('has-[>[data-disabled]]:cursor-not-allowed')
    expect(cls).toContain('has-[>[data-disabled]]:opacity-disabled')
    expect(cls).toContain('has-[>[data-disabled]]:[&>[data-disabled]]:opacity-100')
  })
})
