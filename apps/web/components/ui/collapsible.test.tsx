import { render } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { CollapsibleChevron } from './collapsible'

describe('CollapsibleChevron', () => {
  it('is a decorative icon with its own slot', () => {
    const { container } = render(<CollapsibleChevron />)
    const svg = container.querySelector('svg')
    expect(svg).toHaveAttribute('data-slot', 'collapsible-chevron')
    expect(svg).toHaveAttribute('aria-hidden', 'true')
  })

  it('rotates when the enclosing panel is open', () => {
    const { container } = render(<CollapsibleChevron />)
    expect(container.querySelector('svg')).toHaveClass('in-data-panel-open:rotate-90')
  })

  it('merges a supplied className over the defaults', () => {
    const { container } = render(<CollapsibleChevron className="size-icon-lg text-primary" />)
    const svg = container.querySelector('svg')
    expect(svg).toHaveClass('size-icon-lg', 'text-primary')
    expect(svg).not.toHaveClass('size-icon')
    expect(svg).not.toHaveClass('text-muted-foreground')
  })
})
