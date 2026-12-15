import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { Kbd, KEY_SURFACE } from './kbd'

describe('Kbd', () => {
  it('renders a kbd element with a bottom key edge and chip text', () => {
    render(<Kbd>Enter</Kbd>)
    const el = screen.getByText('Enter')
    expect(el.tagName).toBe('KBD')
    for (const c of [
      'rounded-inner',
      'border-b-emphasis',
      'border-border',
      'bg-muted',
      'text-chip',
    ])
      expect(el).toHaveClass(c)
  })
})

describe('KEY_SURFACE', () => {
  it('is the grey chip surface Kbd carries', () => {
    expect(KEY_SURFACE.split(/\s+/)).toEqual(
      expect.arrayContaining(['rounded-inner', 'bg-muted', 'text-chip']),
    )
    render(<Kbd>K</Kbd>)
    for (const c of KEY_SURFACE.split(/\s+/)) expect(screen.getByText('K')).toHaveClass(c)
  })
})
