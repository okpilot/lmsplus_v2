// biome-ignore-all lint/suspicious/noConditionalExpect: place from before R-TEST-07 (#2282)
// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const KEY = 'service-role-key-abc123'
const REMOTE = 'https://abcd1234.supabase.co'

class Halt extends Error {}
class ClientReached extends Error {}

async function run(script: string, url: string, haltOnExit: boolean) {
  vi.resetModules()
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', url)
  vi.stubEnv('SUPABASE_SERVICE_ROLE_KEY', KEY)
  vi.stubGlobal('fetch', () => {
    throw new Error('network-blocked')
  })
  const exit = vi.spyOn(process, 'exit').mockImplementation((() => {
    if (haltOnExit) throw new Halt('exit')
  }) as never)
  const errors = vi.spyOn(console, 'error').mockImplementation(() => {})
  const createClient = vi.fn(() => {
    throw new ClientReached('createClient')
  })
  vi.doMock('@supabase/supabase-js', () => ({ createClient }))
  vi.doMock('node:fs', async (orig) => ({
    ...(await orig<typeof import('node:fs')>()),
    readFileSync: () => '',
  }))
  vi.doMock('dotenv', () => ({ config: () => ({}), parse: () => ({}) }))
  vi.doMock('@repo/db/enrol-students', () => ({ enrolStudent: vi.fn() }))
  const imported = import(`./${script}.ts`).then(
    () => undefined,
    (e: unknown) => e,
  )
  return { exit, errors, createClient, imported }
}

const logArgs = (errors: { mock: { calls: unknown[][] } }) =>
  errors.mock.calls.flat().map((a) => (a instanceof Error ? a.message : String(a)))

function cleanup() {
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
  vi.doUnmock('@supabase/supabase-js')
  vi.doUnmock('node:fs')
  vi.doUnmock('dotenv')
  vi.doUnmock('@repo/db/enrol-students')
}

describe.each(['seed-e2e', 'seed-eval', 'dev-login', 'seed-test-user', 'seed-quiz-tools-eval'])(
  '%s local-URL guard',
  (script) => {
    const haltOnExit = script !== 'seed-test-user'

    beforeEach(() => {
      vi.restoreAllMocks()
    })
    afterEach(cleanup)

    it('refuses a remote URL, logs the host only, and never builds a client', async () => {
      const { exit, errors, createClient, imported } = await run(script, REMOTE, haltOnExit)
      if (haltOnExit) {
        expect(await imported).toBeInstanceOf(Halt)
      } else {
        await imported
        await vi.waitFor(() => expect(exit).toHaveBeenCalledWith(1))
      }
      expect(exit).toHaveBeenCalledWith(1)
      expect(createClient).not.toHaveBeenCalled()
      const args = logArgs(errors)
      expect(
        args.some((a) => a.includes('Refusing')),
        'Refusing log',
      ).toBe(true)
      expect(
        args.some((a) => a.includes('abcd1234.supabase.co')),
        'host logged',
      ).toBe(true)
      for (const a of args) {
        expect(a).not.toContain(KEY)
        expect(a).not.toContain('https://')
      }
    })

    it('accepts http://127.0.0.1:54321 and reaches createClient', async () => {
      const { errors, createClient, imported } = await run(
        script,
        'http://127.0.0.1:54321',
        haltOnExit,
      )
      await imported
      await vi.waitFor(() => expect(createClient).toHaveBeenCalled())
      expect(createClient).toHaveBeenCalledWith('http://127.0.0.1:54321', KEY, expect.anything())
      expect(logArgs(errors).some((a) => a.includes('Refusing'))).toBe(false)
    })
  },
)

describe('seed-e2e accepts other local hosts', () => {
  beforeEach(() => {
    vi.restoreAllMocks()
  })
  afterEach(cleanup)

  it.each(['http://localhost:54321', 'http://[::1]:54321'])('accepts %s', async (url) => {
    const { errors, createClient, imported } = await run('seed-e2e', url, true)
    await imported
    expect(createClient).toHaveBeenCalledWith(url, KEY, expect.anything())
    expect(logArgs(errors).some((a) => a.includes('Refusing'))).toBe(false)
  })
})

const FLAG_SCRIPTS = [
  { script: 'cleanup-orphaned-draft-sessions', args: [] as string[] },
  { script: 'import-questions', args: ['--file', '/virtual/q.json'] },
]

const QUESTION_FILE = JSON.stringify([
  {
    question_number: '1',
    subject: '010',
    subject_name: 'Air Law',
    topic: null,
    topic_name: null,
    subtopic: null,
    subtopic_name: null,
    lo_reference: null,
    question_text: 'Q?',
    question_image_url: null,
    options: [
      { id: 'a', text: 'A' },
      { id: 'b', text: 'B' },
      { id: 'c', text: 'C' },
      { id: 'd', text: 'D' },
    ],
    correct_option_id: 'a',
    explanation_text: 'E',
    explanation_image_url: null,
    difficulty: null,
  },
])

async function runWithFlags(script: string, url: string, args: string[]) {
  vi.resetModules()
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', url)
  vi.stubEnv('SUPABASE_SERVICE_ROLE_KEY', KEY)
  const origArgv = process.argv
  process.argv = ['node', script, ...args]
  vi.stubGlobal('fetch', () => {
    throw new Error('network-blocked')
  })
  const createClient = vi.fn(() => {
    throw new ClientReached('createClient')
  })
  let exits = 0
  const exit = vi.spyOn(process, 'exit').mockImplementation((() => {
    if (exits++ === 0 && createClient.mock.calls.length === 0) throw new Halt('exit')
  }) as never)
  const errors = vi.spyOn(console, 'error').mockImplementation(() => {})
  vi.spyOn(console, 'log').mockImplementation(() => {})
  vi.doMock('@supabase/supabase-js', () => ({ createClient }))
  vi.doMock('node:fs', async (orig) => ({
    ...(await orig<typeof import('node:fs')>()),
    readFileSync: (p: unknown) => (String(p).endsWith('q.json') ? QUESTION_FILE : ''),
  }))
  vi.doMock('dotenv', () => ({ config: () => ({}), parse: () => ({}) }))
  const imported = import(`./${script}.ts`).then(
    () => undefined,
    (e: unknown) => e,
  )
  await imported
  return { exit, errors, createClient, restore: () => (process.argv = origArgv) }
}

describe.each(FLAG_SCRIPTS)('$script --force-remote guard', ({ script, args }) => {
  beforeEach(() => {
    vi.restoreAllMocks()
  })
  afterEach(cleanup)

  it('exits 1 naming LOCAL when --force-remote targets a local URL, before any client is built', async () => {
    const { exit, errors, createClient, restore } = await runWithFlags(
      script,
      'http://localhost:54321',
      [...args, '--force-remote'],
    )
    try {
      await vi.waitFor(() => expect(exit).toHaveBeenCalledWith(1))
      expect(createClient).not.toHaveBeenCalled()
      const lines = logArgs(errors)
      expect(lines.some((a) => a.includes('LOCAL'))).toBe(true)
      expect(lines.some((a) => a.includes('localhost'))).toBe(true)
      for (const a of lines) expect(a).not.toContain(KEY)
    } finally {
      restore()
    }
  })

  it('still refuses a non-local URL without --force-remote', async () => {
    const { exit, errors, createClient, restore } = await runWithFlags(script, REMOTE, args)
    try {
      await vi.waitFor(() => expect(exit).toHaveBeenCalledWith(1))
      expect(createClient).not.toHaveBeenCalled()
      expect(logArgs(errors).some((a) => a.includes('Refusing'))).toBe(true)
    } finally {
      restore()
    }
  })
})

describe('seed-quiz-tools-eval ignores --force-remote', () => {
  beforeEach(() => {
    vi.restoreAllMocks()
  })
  afterEach(cleanup)

  it('still refuses a non-local URL when --force-remote is passed', async () => {
    const { exit, errors, createClient, restore } = await runWithFlags(
      'seed-quiz-tools-eval',
      REMOTE,
      ['--force-remote'],
    )
    try {
      await vi.waitFor(() => expect(exit).toHaveBeenCalledWith(1))
      expect(createClient).not.toHaveBeenCalled()
      const lines = logArgs(errors)
      expect(lines.some((a) => a.includes('Refusing'))).toBe(true)
      expect(lines.some((a) => a.includes('abcd1234.supabase.co'))).toBe(true)
      for (const a of lines) expect(a).not.toContain(KEY)
    } finally {
      restore()
    }
  })
})
