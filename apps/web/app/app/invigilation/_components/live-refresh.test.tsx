import { render } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const mockUseRefreshOnInterval = vi.hoisted(() => vi.fn())
vi.mock('../../_hooks/use-refresh-on-interval', () => ({
  useRefreshOnInterval: mockUseRefreshOnInterval,
}))

import { LiveRefresh } from './live-refresh'

beforeEach(() => vi.resetAllMocks())

describe('LiveRefresh', () => {
  it('renders nothing and polls every 10 s, enabled by default', () => {
    const { container } = render(<LiveRefresh />)
    expect(container).toBeEmptyDOMElement()
    expect(mockUseRefreshOnInterval).toHaveBeenCalledWith(10_000, true)
  })

  it.each([true, false])('passes enabled=%s to the hook', (enabled) => {
    render(<LiveRefresh enabled={enabled} />)
    expect(mockUseRefreshOnInterval).toHaveBeenCalledWith(10_000, enabled)
  })
})
