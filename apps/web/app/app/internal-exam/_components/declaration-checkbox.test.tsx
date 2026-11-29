import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import { declarationFor } from '../_utils/declaration'
import { DeclarationCheckbox } from './declaration-checkbox'

describe('DeclarationCheckbox', () => {
  it('renders the 5 remote items including the camera clause', () => {
    render(<DeclarationCheckbox mode="remote" checked={false} onCheckedChange={() => {}} />)
    expect(screen.getAllByRole('listitem')).toHaveLength(5)
    for (const item of declarationFor('remote').items) {
      expect(screen.getByText(item)).toBeInTheDocument()
    }
    expect(screen.getByText(/camera is on/i)).toBeInTheDocument()
  })

  it('renders the 4 in-person items without the camera clause', () => {
    render(<DeclarationCheckbox mode="in_person" checked={false} onCheckedChange={() => {}} />)
    expect(screen.getAllByRole('listitem')).toHaveLength(4)
    expect(screen.queryByText(/camera/i)).not.toBeInTheDocument()
  })

  it('reports the toggled state through onCheckedChange', async () => {
    const onCheckedChange = vi.fn()
    render(<DeclarationCheckbox mode="remote" checked={false} onCheckedChange={onCheckedChange} />)
    await userEvent.click(
      screen.getByRole('checkbox', { name: /I have read and accept these conditions\./i }),
    )
    expect(onCheckedChange).toHaveBeenCalledWith(true)
  })

  it('renders a disabled checkbox when disabled', () => {
    render(
      <DeclarationCheckbox mode="remote" checked={false} onCheckedChange={() => {}} disabled />,
    )
    expect(
      screen.getByRole('checkbox', { name: /I have read and accept these conditions\./i }),
    ).toHaveAttribute('aria-disabled', 'true')
  })
})
