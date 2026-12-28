import { act, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import {
  _resetConnectionState,
  adjustPending,
  getConnectionStatus,
  setConnectionStatus,
} from '../_utils/connection-state'
import { _resetRefusedSave } from '../_utils/refused-save'
import { ConnectionOverlay } from './connection-overlay'

const assign = vi.fn()

beforeEach(() => {
  vi.resetAllMocks()
  _resetConnectionState()
  _resetRefusedSave()
  vi.stubGlobal('location', { pathname: '/app/quiz/session', search: '?id=1', assign })
})

describe('ConnectionOverlay', () => {
  it('renders nothing while the connection is fine', () => {
    render(<ConnectionOverlay />)
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()
  })

  it('offers a Sign in button that returns to the current page after sign-in', async () => {
    render(<ConnectionOverlay />)
    act(() => setConnectionStatus('signed-out'))
    expect(
      screen.getByText(
        'Sign in again to continue. Your answers that are not saved yet are sent after that.',
      ),
    ).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Sign in' }))
    expect(assign).toHaveBeenCalledWith('/?next=%2Fapp%2Fquiz%2Fsession%3Fid%3D1')
  })

  it('stays open when the student presses Escape', async () => {
    render(<ConnectionOverlay />)
    act(() => setConnectionStatus('signed-out'))
    await userEvent.keyboard('{Escape}')
    expect(screen.getByRole('alertdialog')).toBeInTheDocument()
  })

  it('clears a stale signed-out status when a new session page mounts', async () => {
    setConnectionStatus('signed-out')
    render(<ConnectionOverlay />)
    expect(getConnectionStatus()).toBe('ok')
    await waitFor(() => {
      const dialog = screen.queryByRole('alertdialog')
      expect(dialog === null || dialog.hasAttribute('data-closed')).toBe(true)
    })
  })

  it('keeps an offline status when a session page mounts while a save is still unsent', () => {
    setConnectionStatus('offline')
    adjustPending(1)
    render(<ConnectionOverlay />)
    expect(getConnectionStatus()).toBe('offline')
  })
})
