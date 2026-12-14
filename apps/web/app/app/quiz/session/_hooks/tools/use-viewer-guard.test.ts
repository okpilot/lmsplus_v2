import { renderHook } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { useViewerGuard, viewerAllowed } from './use-viewer-guard'

const ok = {
  showFinishDialog: false,
  takenOver: false,
  connectionBlocked: false,
  discoveryConfirmOpen: false,
  canOpenFigure: true,
}

describe('viewerAllowed', () => {
  it('allows the viewer when nothing blocks it', () => {
    expect(viewerAllowed(ok)).toBe(true)
  })

  it.each(['showFinishDialog', 'takenOver', 'connectionBlocked', 'discoveryConfirmOpen'] as const)(
    'refuses the viewer when %s is set',
    (key) => {
      expect(viewerAllowed({ ...ok, [key]: true })).toBe(false)
    },
  )

  it('refuses the viewer when the question cannot open a figure', () => {
    expect(viewerAllowed({ ...ok, canOpenFigure: false })).toBe(false)
  })
})

describe('useViewerGuard', () => {
  it('closes an open viewer when it stops being allowed', () => {
    const close = vi.fn()
    const { rerender } = renderHook((p) => useViewerGuard(p), {
      initialProps: { open: true, allowed: true, close },
    })
    expect(close).toHaveBeenCalledTimes(0)
    rerender({ open: true, allowed: false, close })
    expect(close).toHaveBeenCalledTimes(1)
  })

  it('does nothing when the viewer is closed', () => {
    const close = vi.fn()
    renderHook(() => useViewerGuard({ open: false, allowed: false, close }))
    expect(close).toHaveBeenCalledTimes(0)
  })
})
