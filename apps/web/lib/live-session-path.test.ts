import { describe, expect, it } from 'vitest'
import { isLiveSessionPath } from './live-session-path'

describe('isLiveSessionPath', () => {
  it('treats the quiz session route and its children as live', () => {
    expect(isLiveSessionPath('/app/quiz/session')).toBe(true)
    expect(isLiveSessionPath('/app/quiz/session/abc')).toBe(true)
  })

  it('treats other routes as not live', () => {
    expect(isLiveSessionPath('/app/quiz')).toBe(false)
    expect(isLiveSessionPath('/app/dashboard')).toBe(false)
  })

  it('treats a route that only starts with the same letters as not live', () => {
    expect(isLiveSessionPath('/app/quiz/sessions-x')).toBe(false)
  })
})
