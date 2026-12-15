import { renderHook } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { useShortcutLabel } from './use-shortcut-label'

function withUserAgent(userAgent: string): string {
  vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue(userAgent)
  return renderHook(() => useShortcutLabel()).result.current
}

afterEach(() => {
  vi.restoreAllMocks()
})

describe('useShortcutLabel', () => {
  it.each([
    ['Mac', 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)'],
    ['iPhone', 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0)'],
    ['iPad', 'Mozilla/5.0 (iPad; CPU OS 17_0)'],
  ])('shows the Command label on %s', (_device, userAgent) => {
    expect(withUserAgent(userAgent)).toBe('⌘ K')
  })

  it('shows the Ctrl label on other systems', () => {
    expect(withUserAgent('Mozilla/5.0 (X11; Linux x86_64)')).toBe('Ctrl K')
  })
})
