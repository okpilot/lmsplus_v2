// @vitest-environment node
// The script checks its flags and builds its client at module load, so each test imports it anew.
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createLocalClient } from './local-client'

vi.mock('./local-client', () => ({ createLocalClient: vi.fn() }))

const ORIG_ARGV = process.argv

async function run(args: string[]) {
  process.argv = ['node', 'import-vfr-rt-content.ts', ...args]
  try {
    await import('./import-vfr-rt-content')
  } finally {
    process.argv = ORIG_ARGV
  }
}

beforeEach(() => {
  vi.resetAllMocks()
  vi.resetModules()
  vi.spyOn(console, 'error').mockImplementation(() => {})
  vi.spyOn(process, 'exit').mockImplementation((code) => {
    throw new Error(`exit ${code}`)
  })
  // Stops the run where the database work would start.
  vi.mocked(createLocalClient).mockImplementation(() => {
    throw new Error('client reached')
  })
})

describe('import-vfr-rt-content arguments', () => {
  it.each(['--force-remote', '--sync-content', '-x'])(
    'stops on the unknown argument %s before a client exists',
    async (flag) => {
      await expect(run([flag])).rejects.toThrow('exit 1')
      expect(console.error).toHaveBeenCalledWith(`Unknown argument: ${flag}`)
      expect(createLocalClient).not.toHaveBeenCalled()
    },
  )

  it('accepts the replace and prune flags with a content file', async () => {
    await expect(run(['content.json', '--replace', '--prune'])).rejects.toThrow('client reached')
  })
})
