import { render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'

vi.mock('../actions/delete-attempt-note', () => ({ deleteAttemptNote: vi.fn() }))
vi.mock('../actions/edit-attempt-note', () => ({ editAttemptNote: vi.fn() }))

import { AttemptNotes } from './attempt-notes'

describe('AttemptNotes idle while reloading', () => {
  it('shows Loading notes… and no Refresh button', () => {
    render(
      <AttemptNotes
        row={{ noteCount: 1 }}
        sittingId="sit-1"
        status="open"
        viewer={{ userId: 'u-1', role: 'instructor' }}
        state={{ status: 'idle' }}
        reloading
        load={vi.fn().mockResolvedValue(undefined)}
        reload={vi.fn().mockResolvedValue(undefined)}
      />,
    )
    expect(screen.queryByRole('button', { name: 'Refresh' })).toBeNull()
    expect(screen.getByText('Loading notes…')).toBeInTheDocument()
  })
})
