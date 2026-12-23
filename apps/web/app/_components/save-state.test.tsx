import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import type { SaveState } from '@/app/_hooks/use-retrying-save'
import { SIGN_IN } from '@/app/app/quiz/actions/progress-error-messages'
import { SaveError, SaveStateLine } from './save-state'

const SAVED: SaveState = { kind: 'saved', at: Date.parse('2026-12-23T09:05:00Z') }

describe('SaveStateLine', () => {
  it.each<[string, SaveState, boolean, string]>([
    ['nothing changed', { kind: 'idle' }, false, 'All changes saved'],
    ['a change waits', { kind: 'idle' }, true, 'Changes not saved'],
    ['a save runs', { kind: 'saving' }, true, 'Saving…'],
    [
      'the network fails',
      { kind: 'retrying' },
      true,
      'Not saved yet. Check your connection. The app tries again on its own.',
    ],
    [
      'the server does not answer',
      { kind: 'slow' },
      true,
      'Not saved yet. This takes longer than usual. Check your connection.',
    ],
    ['the save landed', SAVED, false, 'Saved 09:05 UTC'],
    ['a new change follows a save', SAVED, true, 'Changes not saved'],
    ['a save was refused', { kind: 'refused', error: 'x' }, true, 'Changes not saved'],
  ])('when %s', (_when, state, unsaved, text) => {
    render(<SaveStateLine state={state} unsaved={unsaved} />)
    expect(screen.getByRole('status')).toHaveTextContent(text)
  })
})

describe('SaveError', () => {
  it('shows nothing without a refusal', () => {
    render(<SaveError state={{ kind: 'retrying' }} />)
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })

  it('shows the reason without a sign-in link', () => {
    render(<SaveError state={{ kind: 'refused', error: 'Name is too long' }} />)
    expect(screen.getByRole('alert')).toHaveTextContent('Name is too long')
    expect(screen.queryByRole('link')).not.toBeInTheDocument()
  })

  it('links to the sign-in when it has expired', () => {
    render(<SaveError state={{ kind: 'refused', error: SIGN_IN }} />)
    expect(screen.getByRole('link', { name: 'Sign in' })).toHaveAttribute('href', '/')
  })
})
