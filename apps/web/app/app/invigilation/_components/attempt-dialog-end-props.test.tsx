import { render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { Dialog } from '@/components/ui/dialog'
import { AttemptFooter, NoteField } from './attempt-dialog'

const footer = (extra: object = {}) => (
  <Dialog open>
    <AttemptFooter
      submitLabel="Go"
      pending={false}
      ready
      onCancel={vi.fn()}
      onSubmit={vi.fn()}
      {...extra}
    />
  </Dialog>
)

describe('NoteField max (AC 5)', () => {
  it('defaults to 1000', () => {
    render(<NoteField id="t" label="L" text="abc" pending={false} onChange={vi.fn()} />)
    expect(screen.getByRole('textbox')).toHaveAttribute('maxlength', '1000')
    expect(screen.getByText('3 / 1000')).toBeInTheDocument()
  })

  it('follows an explicit max', () => {
    const props = { max: 500 }
    render(<NoteField id="t" label="L" text="abc" pending={false} onChange={vi.fn()} {...props} />)
    expect(screen.getByRole('textbox')).toHaveAttribute('maxlength', '500')
    expect(screen.getByText('3 / 500')).toBeInTheDocument()
  })
})

describe('AttemptFooter destructive (AC 6)', () => {
  it('renders the destructive variant when destructive', () => {
    render(footer({ destructive: true }))
    expect(screen.getByRole('button', { name: 'Go' }).className).toContain('bg-destructive')
  })

  it('keeps the default variant otherwise', () => {
    render(footer())
    expect(screen.getByRole('button', { name: 'Go' }).className).not.toContain('bg-destructive')
  })
})
