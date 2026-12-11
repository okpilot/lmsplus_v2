import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { Highlight } from './highlight'

describe('Highlight', () => {
  it('wraps the matched text in a mark with the highlight fill', () => {
    render(<Highlight>match</Highlight>)
    const el = screen.getByText('match')
    expect(el.tagName).toBe('MARK')
    expect(el).toHaveClass('bg-highlight', 'text-foreground')
  })
})
