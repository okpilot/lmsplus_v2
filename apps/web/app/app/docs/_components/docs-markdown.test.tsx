import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { DocsMarkdown } from './docs-markdown'

describe('DocsMarkdown', () => {
  it('opens an external link in a new tab without a referrer', () => {
    render(<DocsMarkdown>{'[Site](https://example.com/x)'}</DocsMarkdown>)
    const link = screen.getByRole('link', { name: 'Site' })
    expect(link).toHaveAttribute('href', 'https://example.com/x')
    expect(link).toHaveAttribute('target', '_blank')
    expect(link).toHaveAttribute('rel', expect.stringContaining('noreferrer'))
  })

  it('keeps an internal link in the same tab', () => {
    render(<DocsMarkdown>{'[Roles](/app/docs/roles)'}</DocsMarkdown>)
    const link = screen.getByRole('link', { name: 'Roles' })
    expect(link).not.toHaveAttribute('target')
  })

  it('does not render raw HTML', () => {
    const { container } = render(
      <DocsMarkdown>{'<script>window.x=1</script>\n\n<b id="raw">bold</b>'}</DocsMarkdown>,
    )
    expect(container.querySelector('script')).toBeNull()
    expect(container.querySelector('#raw')).toBeNull()
    expect(container.querySelector('b')).toBeNull()
  })

  it('renders nothing for an HTML comment', () => {
    const { container } = render(<DocsMarkdown>{'a\n\n<!-- hidden -->\n\nb'}</DocsMarkdown>)
    expect(container.textContent).not.toContain('hidden')
    expect(container.textContent).not.toContain('<!--')
  })

  it('renders a table', () => {
    render(<DocsMarkdown>{'| A | B |\n| - | - |\n| 1 | 2 |'}</DocsMarkdown>)
    expect(screen.getByRole('table')).toBeInTheDocument()
    expect(screen.getByRole('columnheader', { name: 'A' })).toBeInTheDocument()
    expect(screen.getByRole('cell', { name: '2' })).toBeInTheDocument()
  })
})
