import { describe, expect, it } from 'vitest'
import { activeDocSlug, docHref } from './doc-paths'

describe('activeDocSlug', () => {
  it('returns the slug below the docs root', () => {
    expect(activeDocSlug('/app/docs/x/y', 'overview')).toBe('x/y')
  })

  it('returns the default slug on the docs root', () => {
    expect(activeDocSlug('/app/docs', 'overview')).toBe('overview')
  })

  it('returns the default slug outside the docs', () => {
    expect(activeDocSlug('/app/dashboard', 'overview')).toBe('overview')
  })
})

describe('docHref', () => {
  it('builds the page path', () => {
    expect(docHref('roles')).toBe('/app/docs/roles')
  })

  it('adds the section anchor', () => {
    expect(docHref('roles', 'admin')).toBe('/app/docs/roles#admin')
  })
})
