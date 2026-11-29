import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { LiveUpdateNotice } from './live-update-notice'

describe('LiveUpdateNotice', () => {
  it('renders a status paragraph with the retry text', () => {
    render(<LiveUpdateNotice />)
    const el = screen.getByRole('status')
    expect(el.tagName).toBe('P')
    expect(el).toHaveTextContent(/^Live update failed\. Retrying…$/)
  })

  it('has no client directive', () => {
    const src = readFileSync(join(__dirname, 'live-update-notice.tsx'), 'utf8')
    expect(src).not.toMatch(/['"]use client['"]/)
  })
})
