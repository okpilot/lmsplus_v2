import { beforeEach, describe, expect, it, vi } from 'vitest'

const mockRequireAdmin = vi.hoisted(() => vi.fn())
const mockFindDocPage = vi.hoisted(() => vi.fn())
const mockNotFound = vi.hoisted(() => vi.fn())
const mockDocsPage = vi.hoisted(() => vi.fn())

vi.mock('@/lib/auth/require-admin', () => ({ requireAdmin: mockRequireAdmin }))
vi.mock('@/lib/docs/pages', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  findDocPage: mockFindDocPage,
}))
vi.mock('next/navigation', () => ({ notFound: mockNotFound }))
vi.mock('../_components/docs-page', () => ({ DocsPage: mockDocsPage }))

import DocPage, { generateMetadata } from './page'

const SENTINEL = new Error('admin check failed')

/** A params promise that records whether it was awaited. */
function trackedParams(slug: string) {
  const params = Promise.resolve({ slug })
  const awaited = vi.spyOn(params, 'then')
  return { params, awaited }
}

describe('docs [slug] page', () => {
  beforeEach(() => {
    vi.resetAllMocks()
  })

  it('generateMetadata rejects with the admin-check error before it reads params or the title', async () => {
    mockRequireAdmin.mockRejectedValue(SENTINEL)
    const { params, awaited } = trackedParams('overview')

    await expect(generateMetadata({ params })).rejects.toBe(SENTINEL)
    expect(mockRequireAdmin).toHaveBeenCalledTimes(1)
    expect(awaited).not.toHaveBeenCalled()
    expect(mockFindDocPage).not.toHaveBeenCalled()
  })

  it('default export rejects before rendering when the admin check fails', async () => {
    mockRequireAdmin.mockRejectedValue(SENTINEL)

    await expect(DocPage({ params: Promise.resolve({ slug: 'overview' }) })).rejects.toBe(SENTINEL)
    expect(mockDocsPage).not.toHaveBeenCalled()
  })

  it('default export only returns DocsPage for the slug and does not call notFound', async () => {
    mockRequireAdmin.mockResolvedValue({ supabase: {}, userId: 'a', organizationId: 'o' })

    const element = (await DocPage({ params: Promise.resolve({ slug: 'nope' }) })) as {
      type: unknown
      props: { slug: string }
    }

    expect(element.type).toBe(mockDocsPage)
    expect(element.props.slug).toBe('nope')
    expect(mockNotFound).not.toHaveBeenCalled()
  })
})
