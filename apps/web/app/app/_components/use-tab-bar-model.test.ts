import { renderHook } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { useTabBarModel } from './use-tab-bar-model'

describe('useTabBarModel', () => {
  it('hides admin items from students', () => {
    const { result } = renderHook(() =>
      useTabBarModel('/app/dashboard', { userRole: 'student' }, 20),
    )
    expect(result.current.visible.map((i) => i.label)).not.toContain('Syllabus')
    expect(result.current.hidden).toEqual([])
  })

  it('includes admin items for admins', () => {
    const { result } = renderHook(() => useTabBarModel('/app/dashboard', { userRole: 'admin' }, 20))
    expect(result.current.visible.map((i) => i.label)).toContain('Syllabus')
  })

  it('resolves the active tab from a sub-path', () => {
    const { result } = renderHook(() =>
      useTabBarModel('/app/quiz/session', { userRole: 'student' }, 20),
    )
    expect(result.current.activeHref).toBe('/app/quiz')
    expect(result.current.moreActive).toBe(false)
  })

  it('flags More active when the current page overflows into the sheet', () => {
    const { result } = renderHook(() => useTabBarModel('/app/settings', { userRole: 'student' }, 3))
    expect(result.current.hidden.map((i) => i.href)).toContain('/app/settings')
    expect(result.current.moreActive).toBe(true)
  })

  it('gives an instructor only Exam invigilation and Settings', () => {
    const { result } = renderHook(() =>
      useTabBarModel('/app/invigilation', { userRole: 'instructor' }, 20),
    )
    expect(result.current.visible.map((i) => i.label)).toEqual(['Exam invigilation', 'Settings'])
    expect(result.current.hidden).toEqual([])
  })

  it('adds Exam invigilation between the base items and the admin items for admins', () => {
    const { result } = renderHook(() => useTabBarModel('/app/dashboard', { userRole: 'admin' }, 30))
    const labels = result.current.visible.map((i) => i.label)
    expect(labels).toContain('Settings')
    expect(labels).toContain('Syllabus')
    expect(labels.indexOf('Exam invigilation')).toBeGreaterThan(labels.indexOf('Settings'))
    expect(labels.indexOf('Exam invigilation')).toBeLessThan(labels.indexOf('Syllabus'))
  })

  it('hides Exam invigilation from students', () => {
    const { result } = renderHook(() =>
      useTabBarModel('/app/dashboard', { userRole: 'student' }, 30),
    )
    const labels = result.current.visible.map((i) => i.label)
    expect(labels).toContain('Settings')
    expect(labels).not.toContain('Exam invigilation')
  })

  it('includes Docs for admins', () => {
    const { result } = renderHook(() => useTabBarModel('/app/dashboard', { userRole: 'admin' }, 30))
    expect(result.current.visible.map((i) => i.label)).toContain('Docs')
  })

  it.each(['student', 'instructor'])('hides Docs from a %s', (userRole) => {
    const { result } = renderHook(() => useTabBarModel('/app/dashboard', { userRole }, 30))
    const all = [...result.current.visible, ...result.current.hidden]
    expect(all.map((i) => i.label)).not.toContain('Docs')
  })

  it('resolves the active tab on a sitting sub-path', () => {
    const { result } = renderHook(() =>
      useTabBarModel('/app/invigilation/abc', { userRole: 'instructor' }, 20),
    )
    expect(result.current.activeHref).toBe('/app/invigilation')
  })
})
