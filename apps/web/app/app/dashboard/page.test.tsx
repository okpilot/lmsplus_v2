import { beforeEach, describe, expect, it, vi } from 'vitest'

const mockRedirect = vi.hoisted(() => vi.fn())
const mockRequireAuthUser = vi.hoisted(() => vi.fn())
const mockGetCallerProfile = vi.hoisted(() => vi.fn())

vi.mock('next/navigation', () => ({ redirect: mockRedirect }))
vi.mock('@/lib/auth/require-auth-user', () => ({ requireAuthUser: mockRequireAuthUser }))
vi.mock('@/lib/auth/get-caller-profile', () => ({ getCallerProfile: mockGetCallerProfile }))
vi.mock('./_components/dashboard-course-chips-content', () => ({
  DashboardCourseChipsContent: () => null,
}))
vi.mock('./_components/dashboard-header', () => ({ DashboardHeader: () => null }))
vi.mock('./_components/dashboard-skeletons', () => ({
  HeatmapSkeleton: () => null,
  StatCardsSkeleton: () => null,
  SubjectGridSkeleton: () => null,
}))
vi.mock('./_components/dashboard-stats-content', () => ({ DashboardStatsContent: () => null }))
vi.mock('./_components/heatmap-content', () => ({ HeatmapContent: () => null }))
vi.mock('./_components/subject-grid-content', () => ({ SubjectGridContent: () => null }))

import DashboardPage from './page'

describe('DashboardPage', () => {
  beforeEach(() => {
    vi.resetAllMocks()
    mockRequireAuthUser.mockResolvedValue({ id: 'u1', email: 'u@x.test' })
    mockRedirect.mockImplementation((path: string) => {
      throw new Error(`NEXT_REDIRECT:${path}`)
    })
  })

  it('redirects an instructor to /app/invigilation', async () => {
    mockGetCallerProfile.mockResolvedValue({ data: { role: 'instructor' }, error: null })
    await expect(DashboardPage()).rejects.toThrow('NEXT_REDIRECT:/app/invigilation')
  })

  it.each(['admin', 'student'])(
    'renders the dashboard for a %s without redirecting',
    async (role) => {
      mockGetCallerProfile.mockResolvedValue({ data: { role }, error: null })
      const out = await DashboardPage()
      expect(out).toBeTruthy()
      expect(mockRedirect).not.toHaveBeenCalled()
    },
  )
})
