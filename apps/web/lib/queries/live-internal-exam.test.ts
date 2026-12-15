import { beforeEach, describe, expect, it, vi } from 'vitest'
import { hasLiveInternalExam } from './live-internal-exam'

const mockRpc = vi.fn()
const client = { rpc: mockRpc } as unknown as Parameters<typeof hasLiveInternalExam>[0]

beforeEach(() => {
  vi.resetAllMocks()
})

describe('hasLiveInternalExam', () => {
  it('is true when the RPC returns a session row', async () => {
    mockRpc.mockResolvedValue({ data: [{ session_id: 's-1' }], error: null })

    await expect(hasLiveInternalExam(client)).resolves.toBe(true)
    expect(mockRpc).toHaveBeenCalledWith('get_live_internal_exam')
  })

  it('is false when the RPC returns no row', async () => {
    mockRpc.mockResolvedValue({ data: [], error: null })

    await expect(hasLiveInternalExam(client)).resolves.toBe(false)
  })

  it('throws a generic error and logs when the RPC errors', async () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    mockRpc.mockResolvedValue({ data: null, error: { message: 'permission denied for table x' } })

    await expect(hasLiveInternalExam(client)).rejects.toThrow('Failed to check the live exam')
    expect(errorSpy).toHaveBeenCalledWith(
      '[hasLiveInternalExam] RPC error:',
      'permission denied for table x',
    )
    errorSpy.mockRestore()
  })

  it.each([null, undefined, { session_id: 's-1' }, 'x'])(
    'throws when the payload is not an array (%j)',
    async (data) => {
      const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
      mockRpc.mockResolvedValue({ data, error: null })

      await expect(hasLiveInternalExam(client)).rejects.toThrow('Failed to check the live exam')
      expect(errorSpy).toHaveBeenCalledTimes(1)
      errorSpy.mockRestore()
    },
  )
})
