import { act, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { startTransition } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const { mockSearch, mockReplace } = vi.hoisted(() => ({
  mockSearch: { value: '' },
  mockReplace: vi.fn(),
}))

vi.mock('next/navigation', () => ({
  useSearchParams: () => new URLSearchParams(mockSearch.value),
  useRouter: () => ({ replace: mockReplace }),
  usePathname: () => '/app/admin/students',
}))

import { StudentsTabs } from './students-tabs'

/** `snapshot` is what React has rendered; `live` is the address bar, ahead of it while the list loads. */
function setup(snapshot: string, live: string = snapshot) {
  mockSearch.value = snapshot
  window.history.replaceState(null, '', `/app/admin/students${live ? `?${live}` : ''}`)
  replaceState.mockClear()
  return render(
    <StudentsTabs students={<div>students-content</div>} groups={<div>groups-content</div>} />,
  )
}

let replaceState: ReturnType<typeof vi.spyOn>

beforeEach(() => {
  mockReplace.mockClear()
  replaceState = vi.spyOn(window.history, 'replaceState')
})
afterEach(() => vi.restoreAllMocks())

describe('StudentsTabs', () => {
  it('AC2: shows Students and Groups tabs', () => {
    setup('')
    expect(screen.getByRole('tab', { name: 'Students' })).toBeInTheDocument()
    expect(screen.getByRole('tab', { name: 'Groups' })).toBeInTheDocument()
  })

  it('AC2: no tab param selects Students', () => {
    setup('status=active')
    expect(screen.getByRole('tab', { name: 'Students' })).toHaveAttribute('aria-selected', 'true')
    expect(screen.getByRole('tab', { name: 'Groups' })).toHaveAttribute('aria-selected', 'false')
  })

  it('AC2: an unknown tab value selects Students', () => {
    setup('tab=bogus')
    expect(screen.getByRole('tab', { name: 'Students' })).toHaveAttribute('aria-selected', 'true')
  })

  it('AC2: tab=groups selects Groups', () => {
    setup('tab=groups')
    expect(screen.getByRole('tab', { name: 'Groups' })).toHaveAttribute('aria-selected', 'true')
    expect(screen.getByRole('tab', { name: 'Students' })).toHaveAttribute('aria-selected', 'false')
  })

  it('AC3: clicking Groups writes ?tab=groups via replaceState keeping other params', async () => {
    const user = userEvent.setup({ delay: null })
    setup('status=active')
    await user.click(screen.getByRole('tab', { name: 'Groups' }))
    expect(replaceState).toHaveBeenCalled()
    const url = String(replaceState.mock.calls.at(-1)?.[2])
    const p = new URLSearchParams(url.split('?')[1])
    expect(p.get('tab')).toBe('groups')
    expect(p.get('status')).toBe('active')
  })

  it('AC3: clicking Students removes tab keeping other params', async () => {
    const user = userEvent.setup({ delay: null })
    setup('tab=groups&status=active')
    await user.click(screen.getByRole('tab', { name: 'Students' }))
    const url = String(replaceState.mock.calls.at(-1)?.[2])
    const p = new URLSearchParams(url.split('?')[1])
    expect(p.has('tab')).toBe(false)
    expect(p.get('status')).toBe('active')
  })

  it('AC3: both panels stay mounted (keepMounted)', () => {
    setup('')
    expect(screen.getByText('students-content')).toBeInTheDocument()
    expect(screen.getByText('groups-content')).toBeInTheDocument()
  })

  it('#2178 AC1: keeps a search that is still loading when Groups is opened', async () => {
    const user = userEvent.setup({ delay: null })
    setup('', 'search=anna')
    await user.click(screen.getByRole('tab', { name: 'Groups' }))
    const address = new URLSearchParams(window.location.search)
    expect(address.get('search')).toBe('anna')
    expect(address.get('tab')).toBe('groups')
    expect(mockReplace).toHaveBeenCalledTimes(1)
    expect(mockReplace).toHaveBeenCalledWith('/app/admin/students?search=anna&tab=groups')
  })

  it('#2178 AC2: keeps a search that is still loading when Students is opened', async () => {
    const user = userEvent.setup({ delay: null })
    setup('tab=groups', 'tab=groups&search=anna')
    await user.click(screen.getByRole('tab', { name: 'Students' }))
    const address = new URLSearchParams(window.location.search)
    expect(address.get('search')).toBe('anna')
    expect(address.has('tab')).toBe(false)
    expect(mockReplace).toHaveBeenCalledTimes(1)
    expect(mockReplace).toHaveBeenCalledWith('/app/admin/students?search=anna')
  })

  it('#2178 AC3: changes the tab without a server request when nothing is loading', async () => {
    const user = userEvent.setup({ delay: null })
    setup('search=anna')
    await user.click(screen.getByRole('tab', { name: 'Groups' }))
    const address = new URLSearchParams(window.location.search)
    expect(address.get('search')).toBe('anna')
    expect(address.get('tab')).toBe('groups')
    expect(mockReplace).not.toHaveBeenCalled()
  })
})

describe('a tab click while the list loads', () => {
  let release: () => void

  beforeEach(() => {
    const gate = new Promise<void>((resolve) => {
      release = resolve
    })
    mockReplace.mockImplementation(() => startTransition(async () => await gate))
  })
  afterEach(() => mockReplace.mockReset())

  const selected = () => screen.getByRole('tab', { selected: true }).textContent

  it('shows the clicked tab at once and follows the address after the navigation', async () => {
    const user = userEvent.setup({ delay: null })
    setup('', 'search=anna')
    await user.click(screen.getByRole('tab', { name: 'Groups' }))
    expect(selected()).toBe('Groups')

    // The navigation ends without the tab in the address.
    await act(async () => release())
    expect(selected()).toBe('Students')
  })

  it('goes to the last clicked tab', async () => {
    const user = userEvent.setup({ delay: null })
    setup('', 'search=anna')
    await user.click(screen.getByRole('tab', { name: 'Groups' }))
    await user.click(screen.getByRole('tab', { name: 'Students' }))
    expect(selected()).toBe('Students')
    expect(window.location.search).toBe('?search=anna')
    expect(mockReplace).toHaveBeenCalledTimes(2)
    expect(mockReplace).toHaveBeenLastCalledWith('/app/admin/students?search=anna')
    await act(async () => release())
  })
})
