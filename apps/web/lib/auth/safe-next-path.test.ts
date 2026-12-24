import { describe, expect, it } from 'vitest'
import { pathWithNext, safeNextPath } from './safe-next-path'

describe('safeNextPath', () => {
  it('accepts a plain /app path', () => {
    expect(safeNextPath('/app/internal-exam')).toBe('/app/internal-exam')
  })

  it('accepts an /app path with a query string', () => {
    expect(safeNextPath('/app/quiz?x=1')).toBe('/app/quiz?x=1')
  })

  it('drops a hash fragment from the returned path', () => {
    expect(safeNextPath('/app/quiz#section-2')).toBe('/app/quiz')
  })

  it('rejects null', () => {
    expect(safeNextPath(null)).toBeNull()
  })

  it('rejects an empty string', () => {
    expect(safeNextPath('')).toBeNull()
  })

  it('rejects the bare root path', () => {
    expect(safeNextPath('/')).toBeNull()
  })

  it('rejects a protocol-relative URL', () => {
    expect(safeNextPath('//evil.com')).toBeNull()
  })

  it('rejects a backslash-prefixed host (browsers treat \\ as /)', () => {
    expect(safeNextPath('/\\evil.com')).toBeNull()
  })

  it('rejects a backslash inside an /app path rather than letting it become a slash', () => {
    // URL parsing would turn this into /app/x/y — only the backslash check rejects it.
    expect(safeNextPath('/app/x\\y')).toBeNull()
  })

  it('rejects an absolute URL to a different origin', () => {
    expect(safeNextPath('https://evil.com/app')).toBeNull()
  })

  it('rejects a malformed URL the WHATWG parser cannot construct', () => {
    // An unterminated IPv6 host throws inside `new URL(...)` rather than just
    // resolving to a different origin — exercises the try/catch, not the
    // origin check.
    expect(safeNextPath('http://[::1')).toBeNull()
  })

  it('rejects a path that traverses out of /app', () => {
    expect(safeNextPath('/app/../auth/reset-password')).toBeNull()
  })

  it('rejects a path that only starts with the /app prefix as a substring', () => {
    expect(safeNextPath('/appx')).toBeNull()
  })

  it('rejects a percent-encoded traversal that normalizes out of /app', () => {
    // The WHATWG URL parser decodes %2e%2e as a dot-segment during normalization,
    // so this resolves to /x — same rejection path as a literal '..' traversal.
    expect(safeNextPath('/app/%2e%2e/x')).toBeNull()
  })

  it('rejects a path containing a tab control character', () => {
    expect(safeNextPath('/app/foo\tbar')).toBeNull()
  })

  it('rejects a path containing a newline control character', () => {
    expect(safeNextPath('/app/foo\nbar')).toBeNull()
  })

  it('rejects a path over 512 characters', () => {
    expect(safeNextPath(`/app/${'a'.repeat(509)}`)).toBeNull()
  })

  it('returns null for the bare /app path', () => {
    expect(safeNextPath('/app')).toBeNull()
  })

  it('returns null for the bare /app/dashboard path', () => {
    expect(safeNextPath('/app/dashboard')).toBeNull()
  })
})

describe('pathWithNext', () => {
  it('leaves the path as it is when there is no next page', () => {
    expect(pathWithNext('/identity', null)).toBe('/identity')
  })

  it('adds the next page, with its query, as one encoded value', () => {
    expect(pathWithNext('/consent', '/app/quiz?x=1&y=2')).toBe(
      '/consent?next=%2Fapp%2Fquiz%3Fx%3D1%26y%3D2',
    )
  })
})
