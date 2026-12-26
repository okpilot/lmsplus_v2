'use client'

import type { ComponentProps, ReactNode } from 'react'
import { BusyLabel } from './busy-label'
import { Button } from './button'

type LoadingButtonProps = ComponentProps<typeof Button> & {
  /** When true, the button shows a spinner and is disabled. */
  loading?: boolean
  /**
   * Optional label shown while loading (e.g. "Saving..."). Falls back to children.
   * For icon-only buttons (size="icon" / "icon-sm"),
   * supply either this prop or an `aria-label` on the button — otherwise the
   * button has no accessible name while the spinner is visible.
   */
  loadingText?: ReactNode
}

/**
 * Button that shows a spinner and disables itself while an action runs. The spinner is
 * aria-hidden, so the accessible name stays `loadingText ?? children`.
 */
function LoadingButton({
  loading = false,
  loadingText,
  disabled,
  children,
  ...props
}: Readonly<LoadingButtonProps>) {
  return (
    <Button {...props} disabled={loading || disabled} aria-busy={loading || undefined}>
      <BusyLabel busy={loading}>{loading ? (loadingText ?? children) : children}</BusyLabel>
    </Button>
  )
}

export { LoadingButton }
