import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { KEY_SURFACE } from './kbd'
import { Prose, ProseCode, ProseList, ProseP, ProseStrong } from './prose'

describe('Prose', () => {
  it('stacks its children in a prose slot', () => {
    const { container } = render(<Prose>Body</Prose>)
    const root = container.firstElementChild
    expect(root).toHaveAttribute('data-slot', 'prose')
    expect(root).toHaveClass('flex', 'flex-col', 'gap-stack-lg')
  })
})

describe('ProseP', () => {
  it('stops at the reading width with prose line height', () => {
    render(<ProseP>Text</ProseP>)
    const el = screen.getByText('Text')
    expect(el.tagName).toBe('P')
    expect(el).toHaveClass('max-w-reading', 'leading-prose')
  })

  it('merges a supplied className', () => {
    render(<ProseP className="text-muted-foreground">Text</ProseP>)
    expect(screen.getByText('Text')).toHaveClass('max-w-reading', 'text-muted-foreground')
  })
})

describe('ProseList', () => {
  it('renders a bulleted list by default', () => {
    render(
      <ProseList>
        <li>One</li>
      </ProseList>,
    )
    const list = screen.getByRole('list')
    expect(list.tagName).toBe('UL')
    expect(list).toHaveClass('list-disc', 'max-w-reading', 'leading-prose')
  })

  it('renders a numbered list when ordered', () => {
    render(
      <ProseList ordered>
        <li>One</li>
      </ProseList>,
    )
    const list = screen.getByRole('list')
    expect(list.tagName).toBe('OL')
    expect(list).toHaveClass('list-decimal')
  })
})

describe('ProseStrong', () => {
  it('renders semibold strong text', () => {
    render(<ProseStrong>Bold</ProseStrong>)
    const el = screen.getByText('Bold')
    expect(el.tagName).toBe('STRONG')
    expect(el).toHaveClass('font-semibold')
  })
})

describe('ProseCode', () => {
  it('uses the key chip surface without a key edge', () => {
    render(<ProseCode>code</ProseCode>)
    const el = screen.getByText('code')
    expect(el.tagName).toBe('CODE')
    for (const c of KEY_SURFACE.split(/\s+/)) expect(el).toHaveClass(c)
    expect(el).not.toHaveClass('border-b-emphasis')
  })
})
