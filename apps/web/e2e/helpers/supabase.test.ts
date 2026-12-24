import { beforeEach, describe, expect, it, vi } from 'vitest'

// Set the required env var before the module under test is evaluated
vi.hoisted(() => {
  process.env.SUPABASE_SERVICE_ROLE_KEY = 'test-service-role-key'
  process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = 'test-anon-key'
})

import { CURRENT_PRIVACY_VERSION, CURRENT_TOS_VERSION } from '../../lib/consent/versions'
import {
  cleanupInternalExamStudentActiveSessions,
  cleanupStudentActiveSessions,
  E2E_ADMIN_Q_MARKER,
  ensureConsentRecords,
  ensureInternalExamStudentUser,
  ensureLoginTestUser,
  ensureTestUser,
  getAdminClient,
  restoreSeededQuestionsState,
  TEST_EMAIL,
  TEST_PASSWORD,
} from './supabase'

// ---------------------------------------------------------------------------
// Helpers to build a chainable Supabase mock
// ---------------------------------------------------------------------------

function buildChain(returnValue: unknown) {
  const awaitable = {
    // biome-ignore lint/suspicious/noThenProperty: required to make Supabase mock awaitable
    then: (resolve: (v: unknown) => void, reject: (e: unknown) => void) =>
      Promise.resolve(returnValue).then(resolve, reject),
  }
  return new Proxy(awaitable as Record<string, unknown>, {
    get(target, prop) {
      if (prop === 'then') return target.then
      return (..._args: unknown[]) => buildChain(returnValue)
    },
  })
}

/** buildChain that also records each chained call as [method, ...args]. */
function buildRecordingChain(returnValue: unknown, calls: unknown[][]) {
  const awaitable = {
    // biome-ignore lint/suspicious/noThenProperty: required to make Supabase mock awaitable
    then: (resolve: (v: unknown) => void, reject: (e: unknown) => void) =>
      Promise.resolve(returnValue).then(resolve, reject),
  }
  const proxy: Record<string, unknown> = new Proxy(awaitable as Record<string, unknown>, {
    get(target, prop) {
      if (prop === 'then') return target.then
      return (...args: unknown[]) => {
        calls.push([String(prop), ...args])
        return proxy
      }
    },
  })
  return proxy
}

type MockClientOptions = {
  org?: { data: { id: string } | null; error: { message: string; code?: string } | null }
  listUsers?: {
    data: { users: Array<{ id: string; email: string }> } | null
    error?: { message: string } | null
  }
  createUser?: { data: { user: { id: string } } | null; error: { message: string } | null }
  userRow?: {
    data: { id: string; organization_id: string } | null
    error?: { message: string; code?: string } | null
  }
  insertError?: { message: string } | null
  updateError?: { message: string } | null
  signIn?: { error: { code?: string; message: string; status?: number } | null }
  updateUserByIdError?: { message: string } | null
}

function buildMockClient(opts: MockClientOptions) {
  const {
    org = { data: { id: 'org-123' }, error: null },
    listUsers = { data: { users: [] } },
    createUser = { data: { user: { id: 'new-user-id' } }, error: null },
    userRow = { data: null, error: { message: 'no rows found', code: 'PGRST116' } },
    insertError = null,
    updateError = null,
    signIn = { error: null },
    updateUserByIdError = null,
  } = opts

  return {
    from: (table: string) => {
      if (table === 'organizations') return buildChain(org)
      if (table === 'users') {
        // Distinguish select vs. insert vs. update by returning a Proxy
        // that resolves select to userRow, insert to { error: insertError },
        // update to { error: updateError }
        return {
          select: () => buildChain(userRow),
          insert: () => buildChain({ error: insertError }),
          update: () => buildChain({ error: updateError }),
        }
      }
      return buildChain({ data: null })
    },
    auth: {
      signInWithPassword: vi.fn().mockResolvedValue(signIn),
      admin: {
        listUsers: vi.fn().mockResolvedValue(listUsers),
        createUser: vi.fn().mockResolvedValue(createUser),
        updateUserById: vi.fn().mockResolvedValue({ error: updateUserByIdError }),
      },
    },
  }
}

const { mockCreateClient } = vi.hoisted(() => ({
  mockCreateClient: vi.fn(),
}))

vi.mock('@supabase/supabase-js', () => ({
  createClient: mockCreateClient,
}))

beforeEach(() => {
  vi.resetAllMocks()
})

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

describe('TEST_EMAIL / TEST_PASSWORD', () => {
  it('exports the expected test email', () => {
    expect(TEST_EMAIL).toBe('e2e-test@lmsplus.local')
  })

  it('exports a non-empty test password', () => {
    expect(typeof TEST_PASSWORD).toBe('string')
    expect(TEST_PASSWORD.length).toBeGreaterThan(0)
  })
})

// ---------------------------------------------------------------------------
// getAdminClient
// ---------------------------------------------------------------------------

describe('getAdminClient', () => {
  it('creates a Supabase client with session persistence disabled', () => {
    mockCreateClient.mockReturnValue({})
    getAdminClient()
    expect(mockCreateClient).toHaveBeenCalledWith(
      expect.any(String),
      expect.any(String),
      expect.objectContaining({
        auth: expect.objectContaining({
          autoRefreshToken: false,
          persistSession: false,
        }),
      }),
    )
  })
})

// ---------------------------------------------------------------------------
// ensureTestUser
// ---------------------------------------------------------------------------

describe('ensureTestUser', () => {
  it('throws when the Egmont Aviation org is not found', async () => {
    mockCreateClient.mockReturnValue(buildMockClient({ org: { data: null, error: null } }))
    await expect(ensureTestUser()).rejects.toThrow('Egmont Aviation org not found')
  })

  it('throws when listUsers returns an error', async () => {
    mockCreateClient.mockReturnValue(
      buildMockClient({
        listUsers: { data: null, error: { message: 'permission denied' } },
      }),
    )
    await expect(ensureTestUser()).rejects.toThrow('Could not list users: permission denied')
  })

  it('throws when the org lookup query fails', async () => {
    mockCreateClient.mockReturnValue(
      buildMockClient({
        org: { data: null, error: { message: 'connection refused' } },
      }),
    )
    await expect(ensureTestUser()).rejects.toThrow('ensureTestUser org lookup: connection refused')
  })

  it('returns orgId and userId when user already exists in the correct org', async () => {
    mockCreateClient.mockReturnValue(
      buildMockClient({
        listUsers: { data: { users: [{ id: 'existing-user', email: TEST_EMAIL }] } },
        userRow: { data: { id: 'existing-user', organization_id: 'org-123' }, error: null },
      }),
    )

    const result = await ensureTestUser()
    expect(result).toEqual({ orgId: 'org-123', userId: 'existing-user' })
  })

  it('does not reset the password when the existing user already authenticates', async () => {
    const mockClient = buildMockClient({
      listUsers: { data: { users: [{ id: 'existing-user', email: TEST_EMAIL }] } },
      userRow: { data: { id: 'existing-user', organization_id: 'org-123' }, error: null },
      signIn: { error: null },
    })
    mockCreateClient.mockReturnValue(mockClient)

    await ensureTestUser()

    expect(mockClient.auth.signInWithPassword).toHaveBeenCalledWith({
      email: TEST_EMAIL,
      password: TEST_PASSWORD,
    })
    expect(mockClient.auth.admin.updateUserById).not.toHaveBeenCalled()
  })

  it('resets the password when the probe fails with invalid_credentials', async () => {
    const mockClient = buildMockClient({
      listUsers: { data: { users: [{ id: 'existing-user', email: TEST_EMAIL }] } },
      userRow: { data: { id: 'existing-user', organization_id: 'org-123' }, error: null },
      signIn: { error: { code: 'invalid_credentials', message: 'Invalid login credentials' } },
    })
    mockCreateClient.mockReturnValue(mockClient)

    await ensureTestUser()

    expect(mockClient.auth.admin.updateUserById).toHaveBeenCalledWith('existing-user', {
      password: TEST_PASSWORD,
    })
  })

  it('throws when the password reset fails after a failed probe', async () => {
    mockCreateClient.mockReturnValue(
      buildMockClient({
        listUsers: { data: { users: [{ id: 'existing-user', email: TEST_EMAIL }] } },
        signIn: { error: { code: 'invalid_credentials', message: 'Invalid login credentials' } },
        updateUserByIdError: { message: 'update auth failed' },
      }),
    )

    await expect(ensureTestUser()).rejects.toThrow(
      'ensureTestUser reset password: update auth failed',
    )
  })

  it('throws without resetting when the probe fails with a non-credential error', async () => {
    const mockClient = buildMockClient({
      listUsers: { data: { users: [{ id: 'existing-user', email: TEST_EMAIL }] } },
      signIn: { error: { code: 'over_request_rate_limit', message: 'rate limited', status: 429 } },
    })
    mockCreateClient.mockReturnValue(mockClient)

    await expect(ensureTestUser()).rejects.toThrow('passwordAuthenticates: rate limited')
    expect(mockClient.auth.admin.updateUserById).not.toHaveBeenCalled()
  })

  it('does not probe or reset on the create path', async () => {
    const mockClient = buildMockClient({
      listUsers: { data: { users: [] } },
      createUser: { data: { user: { id: 'new-user-id' } }, error: null },
    })
    mockCreateClient.mockReturnValue(mockClient)

    await ensureTestUser()

    expect(mockClient.auth.signInWithPassword).not.toHaveBeenCalled()
    expect(mockClient.auth.admin.updateUserById).not.toHaveBeenCalled()
  })

  it('creates a new auth user when no matching auth user exists', async () => {
    const mockClient = buildMockClient({
      listUsers: { data: { users: [] } },
      createUser: { data: { user: { id: 'new-user-id' } }, error: null },
      userRow: { data: null, error: { message: 'no rows found', code: 'PGRST116' } },
    })
    mockCreateClient.mockReturnValue(mockClient)

    const result = await ensureTestUser()
    expect(mockClient.auth.admin.createUser).toHaveBeenCalledWith(
      expect.objectContaining({
        email: TEST_EMAIL,
        email_confirm: true,
      }),
    )
    expect(result.userId).toBe('new-user-id')
  })

  it('throws when auth user creation fails', async () => {
    mockCreateClient.mockReturnValue(
      buildMockClient({
        listUsers: { data: { users: [] } },
        createUser: {
          data: null,
          error: { message: 'Email already registered' },
        },
      }),
    )

    await expect(ensureTestUser()).rejects.toThrow('ensureTestUser auth: Email already registered')
  })

  it('inserts a public users row when auth user exists but no public row is found', async () => {
    const mockClient = buildMockClient({
      listUsers: { data: { users: [{ id: 'user-no-row', email: TEST_EMAIL }] } },
      userRow: { data: null, error: { message: 'no rows found', code: 'PGRST116' } },
      insertError: null,
    })
    mockCreateClient.mockReturnValue(mockClient)

    const result = await ensureTestUser()
    expect(result.userId).toBe('user-no-row')
  })

  it('throws when public users row insert fails', async () => {
    mockCreateClient.mockReturnValue(
      buildMockClient({
        listUsers: { data: { users: [{ id: 'user-no-row', email: TEST_EMAIL }] } },
        userRow: { data: null },
        insertError: { message: 'duplicate key value' },
      }),
    )

    await expect(ensureTestUser()).rejects.toThrow('ensureTestUser public: duplicate key value')
  })

  it('updates organization when user exists in a different org', async () => {
    const mockClient = buildMockClient({
      listUsers: { data: { users: [{ id: 'user-wrong-org', email: TEST_EMAIL }] } },
      userRow: { data: { id: 'user-wrong-org', organization_id: 'other-org' }, error: null },
      updateError: null,
    })
    mockCreateClient.mockReturnValue(mockClient)

    const result = await ensureTestUser()
    expect(result.userId).toBe('user-wrong-org')
    expect(result.orgId).toBe('org-123')
  })

  it('throws when organization update fails', async () => {
    mockCreateClient.mockReturnValue(
      buildMockClient({
        listUsers: { data: { users: [{ id: 'user-wrong-org', email: TEST_EMAIL }] } },
        userRow: { data: { id: 'user-wrong-org', organization_id: 'other-org' }, error: null },
        updateError: { message: 'foreign key violation' },
      }),
    )

    await expect(ensureTestUser()).rejects.toThrow(
      'ensureTestUser update org: foreign key violation',
    )
  })
})

// ---------------------------------------------------------------------------
// ensureConsentRecords
// ---------------------------------------------------------------------------

/**
 * Builds a client for ensureConsentRecords tests.
 *
 * The production code issues two SELECT queries (one per document type, each
 * filtered by document_version) and then conditionally issues one INSERT.
 * We can't distinguish SELECT from INSERT by table name alone, so we expose
 * separate `select` and `insert` methods on the `user_consents` mock, and
 * track select call order to return type-specific rows.
 */
function buildConsentMockClientWithInsert(opts: {
  consentTosRows?: Array<{ document_type: string }>
  consentPrivacyRows?: Array<{ document_type: string }>
  insertError?: { message: string } | null
}) {
  const { consentTosRows = [], consentPrivacyRows = [], insertError = null } = opts

  const insertMock = vi.fn().mockReturnValue(buildChain({ error: insertError }))

  let selectCallCount = 0

  return {
    client: {
      from: (table: string) => {
        if (table === 'user_consents') {
          return {
            select: () => {
              selectCallCount++
              const callIndex = selectCallCount
              return buildChain(
                callIndex === 1
                  ? { data: consentTosRows, error: null }
                  : { data: consentPrivacyRows, error: null },
              )
            },
            insert: insertMock,
          }
        }
        return buildChain({ data: null, error: null })
      },
      auth: { admin: {} },
    } as unknown as ReturnType<typeof getAdminClient>,
    insertMock,
  }
}

describe('ensureConsentRecords', () => {
  it('does not insert when current-version TOS and privacy records already exist', async () => {
    const { client, insertMock } = buildConsentMockClientWithInsert({
      consentTosRows: [{ document_type: 'terms_of_service' }],
      consentPrivacyRows: [{ document_type: 'privacy_policy' }],
    })

    await ensureConsentRecords(client, 'user-abc')
    expect(insertMock).not.toHaveBeenCalled()
  })

  it('inserts both records when neither exists for the current versions', async () => {
    const { client, insertMock } = buildConsentMockClientWithInsert({
      consentTosRows: [],
      consentPrivacyRows: [],
    })

    await ensureConsentRecords(client, 'user-abc')
    expect(insertMock).toHaveBeenCalledWith(
      expect.arrayContaining([
        expect.objectContaining({
          document_type: 'terms_of_service',
          document_version: CURRENT_TOS_VERSION,
          accepted: true,
        }),
        expect.objectContaining({
          document_type: 'privacy_policy',
          document_version: CURRENT_PRIVACY_VERSION,
          accepted: true,
        }),
      ]),
    )
  })

  it('inserts only the privacy record when only TOS already exists at current version', async () => {
    const { client, insertMock } = buildConsentMockClientWithInsert({
      consentTosRows: [{ document_type: 'terms_of_service' }],
      consentPrivacyRows: [],
    })

    await ensureConsentRecords(client, 'user-abc')
    expect(insertMock).toHaveBeenCalledWith(
      expect.arrayContaining([expect.objectContaining({ document_type: 'privacy_policy' })]),
    )
    expect(insertMock).toHaveBeenCalledWith(
      expect.not.arrayContaining([expect.objectContaining({ document_type: 'terms_of_service' })]),
    )
  })

  it('inserts only the TOS record when only privacy already exists at current version', async () => {
    const { client, insertMock } = buildConsentMockClientWithInsert({
      consentTosRows: [],
      consentPrivacyRows: [{ document_type: 'privacy_policy' }],
    })

    await ensureConsentRecords(client, 'user-abc')
    expect(insertMock).toHaveBeenCalledWith(
      expect.arrayContaining([expect.objectContaining({ document_type: 'terms_of_service' })]),
    )
    expect(insertMock).toHaveBeenCalledWith(
      expect.not.arrayContaining([expect.objectContaining({ document_type: 'privacy_policy' })]),
    )
  })

  it('includes the userId in each inserted record', async () => {
    const { client, insertMock } = buildConsentMockClientWithInsert({
      consentTosRows: [],
      consentPrivacyRows: [],
    })

    await ensureConsentRecords(client, 'user-xyz')
    expect(insertMock).toHaveBeenCalledWith(
      expect.arrayContaining([expect.objectContaining({ user_id: 'user-xyz' })]),
    )
  })

  it('throws when the insert fails', async () => {
    const { client } = buildConsentMockClientWithInsert({
      consentTosRows: [],
      consentPrivacyRows: [],
      insertError: { message: 'unique violation' },
    })

    await expect(ensureConsentRecords(client, 'user-abc')).rejects.toThrow(
      'ensureConsentRecords: unique violation',
    )
  })
})

// ---------------------------------------------------------------------------
// cleanupInternalExamStudentActiveSessions
// ---------------------------------------------------------------------------

/**
 * Builds a minimal mock for the service-role admin client used inside
 * cleanupInternalExamStudentActiveSessions. The function always calls
 * getAdminClient() internally, so mockCreateClient controls what it receives.
 *
 * adminAuthedClient is a separate RPC-capable mock passed as the argument.
 */
function buildCleanupMockClient(opts: {
  studentRow?: { id: string } | null
  studentError?: { message: string } | null
  codes?: Array<{
    id: string
    consumed_session_id: string
    quiz_sessions: { ended_at: string | null } | null
  }>
  codesError?: { message: string } | null
  // `discarded` mirrors the production .select('id') return shape so tests can
  // exercise the observability branch (console.log when length > 0).
  discarded?: Array<{ id: string }> | null
  discardError?: { message: string } | null
  // Legacy-code soft-delete (last step): second internal_exam_codes query.
  legacy?: Array<{ id: string }> | null
  legacyError?: { message: string } | null
  // Records every chained call on the legacy-code UPDATE as [method, ...args].
  legacyCalls?: unknown[][]
}) {
  const {
    studentRow = { id: 'student-uuid' },
    studentError = null,
    codes = [],
    codesError = null,
    discarded = null,
    discardError = null,
    legacy = null,
    legacyError = null,
    legacyCalls = [],
  } = opts
  let codesQueries = 0

  return {
    from: (table: string) => {
      if (table === 'users') {
        return buildChain({ data: studentRow, error: studentError })
      }
      if (table === 'internal_exam_codes') {
        codesQueries += 1
        if (codesQueries === 1) return buildChain({ data: codes, error: codesError })
        return buildRecordingChain({ data: legacy, error: legacyError }, legacyCalls)
      }
      if (table === 'quiz_sessions') {
        return buildChain({ data: discarded, error: discardError })
      }
      return buildChain({ data: null, error: null })
    },
    auth: { admin: {} },
  }
}

describe('cleanupInternalExamStudentActiveSessions', () => {
  it('returns without calling the RPC when the student row does not exist yet', async () => {
    mockCreateClient.mockReturnValue(buildCleanupMockClient({ studentRow: null }))
    const rpcMock = vi.fn()
    const adminAuthedClient = { rpc: rpcMock } as unknown as ReturnType<typeof getAdminClient>

    await cleanupInternalExamStudentActiveSessions(adminAuthedClient)

    expect(rpcMock).not.toHaveBeenCalled()
  })

  it('throws when the student lookup query fails', async () => {
    mockCreateClient.mockReturnValue(
      buildCleanupMockClient({ studentError: { message: 'connection timeout' } }),
    )
    const adminAuthedClient = { rpc: vi.fn() } as unknown as ReturnType<typeof getAdminClient>

    await expect(cleanupInternalExamStudentActiveSessions(adminAuthedClient)).rejects.toThrow(
      'cleanupInternalExamStudentActiveSessions student: connection timeout',
    )
  })

  it('returns without calling the RPC when no stale codes exist', async () => {
    mockCreateClient.mockReturnValue(buildCleanupMockClient({ codes: [] }))
    const rpcMock = vi.fn()
    const adminAuthedClient = { rpc: rpcMock } as unknown as ReturnType<typeof getAdminClient>

    await cleanupInternalExamStudentActiveSessions(adminAuthedClient)

    expect(rpcMock).not.toHaveBeenCalled()
  })

  it('returns without calling the RPC when all codes have already ended sessions', async () => {
    mockCreateClient.mockReturnValue(
      buildCleanupMockClient({
        codes: [
          {
            id: 'code-1',
            consumed_session_id: 'sess-1',
            quiz_sessions: { ended_at: '2026-04-29T10:00:00Z' },
          },
        ],
      }),
    )
    const rpcMock = vi.fn()
    const adminAuthedClient = { rpc: rpcMock } as unknown as ReturnType<typeof getAdminClient>

    await cleanupInternalExamStudentActiveSessions(adminAuthedClient)

    expect(rpcMock).not.toHaveBeenCalled()
  })

  it('calls void_internal_exam_code for each stale open session', async () => {
    mockCreateClient.mockReturnValue(
      buildCleanupMockClient({
        codes: [
          { id: 'code-a', consumed_session_id: 'sess-a', quiz_sessions: { ended_at: null } },
          { id: 'code-b', consumed_session_id: 'sess-b', quiz_sessions: { ended_at: null } },
        ],
      }),
    )
    const rpcMock = vi.fn().mockResolvedValue({ error: null })
    const adminAuthedClient = { rpc: rpcMock } as unknown as ReturnType<typeof getAdminClient>

    await cleanupInternalExamStudentActiveSessions(adminAuthedClient)

    expect(rpcMock).toHaveBeenCalledTimes(2)
    expect(rpcMock).toHaveBeenCalledWith('void_internal_exam_code', {
      p_code_id: 'code-a',
      p_reason: 'e2e-cleanup',
    })
    expect(rpcMock).toHaveBeenCalledWith('void_internal_exam_code', {
      p_code_id: 'code-b',
      p_reason: 'e2e-cleanup',
    })
  })

  it('throws when the void RPC returns an error', async () => {
    mockCreateClient.mockReturnValue(
      buildCleanupMockClient({
        codes: [{ id: 'code-x', consumed_session_id: 'sess-x', quiz_sessions: { ended_at: null } }],
      }),
    )
    const rpcMock = vi.fn().mockResolvedValue({ error: { message: 'rpc failed' } })
    const adminAuthedClient = { rpc: rpcMock } as unknown as ReturnType<typeof getAdminClient>

    await expect(cleanupInternalExamStudentActiveSessions(adminAuthedClient)).rejects.toThrow(
      'cleanupInternalExamStudentActiveSessions void code code-x: rpc failed',
    )
  })

  it('continues past a failed void and still voids later codes, then throws one combined error', async () => {
    mockCreateClient.mockReturnValue(
      buildCleanupMockClient({
        codes: [
          { id: 'code-1', consumed_session_id: 'sess-1', quiz_sessions: { ended_at: null } },
          { id: 'code-2', consumed_session_id: 'sess-2', quiz_sessions: { ended_at: null } },
        ],
        discardError: { message: 'discard down' },
        legacyError: { message: 'legacy down' },
      }),
    )
    const rpcMock = vi
      .fn()
      .mockResolvedValueOnce({ error: { message: 'rpc one' } })
      .mockResolvedValueOnce({ error: { message: 'rpc two' } })
    const adminAuthedClient = { rpc: rpcMock } as unknown as ReturnType<typeof getAdminClient>

    await expect(cleanupInternalExamStudentActiveSessions(adminAuthedClient)).rejects.toThrow(
      'cleanupInternalExamStudentActiveSessions void code code-1: rpc one; void code code-2: rpc two; practice: discard down; legacy codes: legacy down',
    )
    expect(rpcMock).toHaveBeenCalledTimes(2)
  })

  describe('sitting codes (session ended directly)', () => {
    function sittingClient(sessionCalls: unknown[][], sessionResult: unknown) {
      let codesQueries = 0
      return {
        from: (table: string) => {
          if (table === 'users') return buildChain({ data: { id: 'student-uuid' }, error: null })
          if (table === 'internal_exam_codes') {
            codesQueries += 1
            if (codesQueries === 1) {
              return buildChain({
                data: [
                  {
                    id: 'code-s',
                    sitting_entry_id: 'entry-1',
                    consumed_session_id: 'sess-s',
                    quiz_sessions: { ended_at: null },
                  },
                  {
                    id: 'code-l',
                    sitting_entry_id: null,
                    consumed_session_id: 'sess-l',
                    quiz_sessions: { ended_at: null },
                  },
                ],
                error: null,
              })
            }
            return buildChain({ data: [], error: null })
          }
          if (table === 'quiz_sessions') return buildRecordingChain(sessionResult, sessionCalls)
          return buildChain({ data: null, error: null })
        },
        auth: { admin: {} },
      }
    }

    it('ends the session of a sitting code directly and voids only the legacy code via RPC', async () => {
      const sessionCalls: unknown[][] = []
      mockCreateClient.mockReturnValue(
        sittingClient(sessionCalls, { data: [{ id: 'sess-s' }], error: null }),
      )
      const rpcMock = vi.fn().mockResolvedValue({ error: null })
      const adminAuthedClient = { rpc: rpcMock } as unknown as ReturnType<typeof getAdminClient>

      await cleanupInternalExamStudentActiveSessions(adminAuthedClient)

      expect(rpcMock).toHaveBeenCalledTimes(1)
      expect(rpcMock).toHaveBeenCalledWith('void_internal_exam_code', {
        p_code_id: 'code-l',
        p_reason: 'e2e-cleanup',
      })
      const update = sessionCalls.find(
        (c) => c[0] === 'update' && (c[1] as Record<string, unknown>)?.passed === false,
      )
      expect(update).toBeDefined()
      expect(update?.[1]).toMatchObject({ passed: false, ended_at: expect.any(String) })
      expect(sessionCalls).toContainEqual(['eq', 'id', 'sess-s'])
      expect(sessionCalls).toContainEqual(['is', 'ended_at', null])
      expect(sessionCalls).toContainEqual(['select', 'id'])
    })

    it('throws when ending a sitting-code session fails', async () => {
      mockCreateClient.mockReturnValue(
        sittingClient([], { data: null, error: { message: 'session update failed' } }),
      )
      const adminAuthedClient = {
        rpc: vi.fn().mockResolvedValue({ error: null }),
      } as unknown as ReturnType<typeof getAdminClient>

      await expect(cleanupInternalExamStudentActiveSessions(adminAuthedClient)).rejects.toThrow(
        /session update failed/,
      )
    })
  })

  it('throws when the internal_exam_codes query fails', async () => {
    mockCreateClient.mockReturnValue(
      buildCleanupMockClient({ codesError: { message: 'schema mismatch' } }),
    )
    const adminAuthedClient = { rpc: vi.fn() } as unknown as ReturnType<typeof getAdminClient>

    await expect(cleanupInternalExamStudentActiveSessions(adminAuthedClient)).rejects.toThrow(
      'cleanupInternalExamStudentActiveSessions codes: schema mismatch',
    )
  })

  it('retires the legacy codes even when the practice discard failed', async () => {
    const legacyCalls: unknown[][] = []
    mockCreateClient.mockReturnValue(
      buildCleanupMockClient({
        discardError: { message: 'discard down' },
        legacy: [{ id: 'legacy-1' }],
        legacyCalls,
      }),
    )
    const adminAuthedClient = { rpc: vi.fn() } as unknown as ReturnType<typeof getAdminClient>

    await expect(cleanupInternalExamStudentActiveSessions(adminAuthedClient)).rejects.toThrow(
      'practice: discard down',
    )
    // The throw carries the practice failure, but the legacy UPDATE still ran.
    expect(legacyCalls.length).toBeGreaterThan(0)
  })

  it('reports both failures when the practice discard and the legacy retirement fail', async () => {
    mockCreateClient.mockReturnValue(
      buildCleanupMockClient({
        discardError: { message: 'discard down' },
        legacyError: { message: 'legacy down' },
      }),
    )
    const adminAuthedClient = { rpc: vi.fn() } as unknown as ReturnType<typeof getAdminClient>

    await expect(cleanupInternalExamStudentActiveSessions(adminAuthedClient)).rejects.toThrow(
      'cleanupInternalExamStudentActiveSessions practice: discard down; legacy codes: legacy down',
    )
  })

  it('throws when the practice-session discard update fails after voiding stale codes', async () => {
    mockCreateClient.mockReturnValue(
      buildCleanupMockClient({
        codes: [{ id: 'code-z', consumed_session_id: 'sess-z', quiz_sessions: { ended_at: null } }],
        discardError: { message: 'update failed' },
      }),
    )
    const rpcMock = vi.fn().mockResolvedValue({ error: null })
    const adminAuthedClient = { rpc: rpcMock } as unknown as ReturnType<typeof getAdminClient>

    await expect(cleanupInternalExamStudentActiveSessions(adminAuthedClient)).rejects.toThrow(
      'cleanupInternalExamStudentActiveSessions practice: update failed',
    )
  })

  it('runs the practice-session discard even when no stale internal-exam codes exist', async () => {
    // Pins the fix for the early-return bug: a leftover practice/study session
    // from a prior reports-separation run must still be cleaned up even if no
    // open internal-exam codes are present. We assert this via the discard's
    // error path — if the practice-session UPDATE were skipped, this would not
    // throw.
    mockCreateClient.mockReturnValue(
      buildCleanupMockClient({
        codes: [],
        discardError: { message: 'practice cleanup failed' },
      }),
    )
    const adminAuthedClient = { rpc: vi.fn() } as unknown as ReturnType<typeof getAdminClient>

    await expect(cleanupInternalExamStudentActiveSessions(adminAuthedClient)).rejects.toThrow(
      'cleanupInternalExamStudentActiveSessions practice: practice cleanup failed',
    )
  })

  it('logs the discarded practice-session count when leftover sessions are removed', async () => {
    // Pins the observability branch: when the practice-session UPDATE actually
    // soft-deletes a row, the helper logs the count. Without a `data` field on
    // the mock this branch was unreachable in tests.
    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => {})
    mockCreateClient.mockReturnValue(
      buildCleanupMockClient({
        codes: [],
        discarded: [{ id: 'sess-leftover-1' }, { id: 'sess-leftover-2' }],
      }),
    )
    const adminAuthedClient = { rpc: vi.fn() } as unknown as ReturnType<typeof getAdminClient>

    await cleanupInternalExamStudentActiveSessions(adminAuthedClient)

    expect(logSpy).toHaveBeenCalledWith(
      expect.stringContaining('discarded 2 leftover practice/study session(s)'),
    )
    logSpy.mockRestore()
  })

  it("soft-deletes only the student's legacy codes (sitting_entry_id IS NULL, not yet deleted)", async () => {
    const legacyCalls: unknown[][] = []
    mockCreateClient.mockReturnValue(
      buildCleanupMockClient({ codes: [], legacy: [{ id: 'legacy-1' }], legacyCalls }),
    )
    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => {})
    const adminAuthedClient = { rpc: vi.fn() } as unknown as ReturnType<typeof getAdminClient>

    await cleanupInternalExamStudentActiveSessions(adminAuthedClient)

    const update = legacyCalls.find(([m]) => m === 'update')
    expect(update?.[1]).toEqual({ deleted_at: expect.any(String) })
    expect(legacyCalls).toContainEqual(['eq', 'student_id', 'student-uuid'])
    expect(legacyCalls).toContainEqual(['is', 'sitting_entry_id', null])
    expect(legacyCalls).toContainEqual(['is', 'deleted_at', null])
    expect(legacyCalls).toContainEqual(['select', 'id'])
    expect(logSpy).toHaveBeenCalledWith(expect.stringContaining('soft-deleted 1 legacy code(s)'))
    logSpy.mockRestore()
  })

  it('throws when the legacy-code soft-delete fails', async () => {
    mockCreateClient.mockReturnValue(
      buildCleanupMockClient({ codes: [], legacyError: { message: 'legacy failed' } }),
    )
    const adminAuthedClient = { rpc: vi.fn() } as unknown as ReturnType<typeof getAdminClient>

    await expect(cleanupInternalExamStudentActiveSessions(adminAuthedClient)).rejects.toThrow(
      'cleanupInternalExamStudentActiveSessions legacy codes: legacy failed',
    )
  })

  it('stays silent when no legacy codes were soft-deleted', async () => {
    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => {})
    mockCreateClient.mockReturnValue(buildCleanupMockClient({ codes: [], legacy: [] }))
    const adminAuthedClient = { rpc: vi.fn() } as unknown as ReturnType<typeof getAdminClient>

    await cleanupInternalExamStudentActiveSessions(adminAuthedClient)

    expect(logSpy).not.toHaveBeenCalled()
    logSpy.mockRestore()
  })

  it('does not log when no practice-session rows were affected', async () => {
    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => {})
    mockCreateClient.mockReturnValue(buildCleanupMockClient({ codes: [], discarded: [] }))
    const adminAuthedClient = { rpc: vi.fn() } as unknown as ReturnType<typeof getAdminClient>

    await cleanupInternalExamStudentActiveSessions(adminAuthedClient)

    expect(logSpy).not.toHaveBeenCalled()
    logSpy.mockRestore()
  })
})

// ---------------------------------------------------------------------------
// restoreSeededQuestionsState
// ---------------------------------------------------------------------------

/**
 * Mock builder for restoreSeededQuestionsState. The function makes one
 * `from('organizations')` call followed by exactly two sequential
 * `from('questions')` calls:
 *   1. SELECT egmont-aviation org
 *   2. UPDATE questions (soft-delete E2E-marker rows) → returns affected ids
 *   3. UPDATE questions (reactivate non-active rows)  → returns affected ids
 *
 * `questionsCalls` is an ordered list of return values for the two
 * `from('questions')` calls; each call pops the next entry. Lets a single
 * test exercise both update branches.
 */
function buildRestoreMockClient(opts: {
  org?: { data: { id: string } | null; error: { message: string } | null }
  questionsCalls?: Array<{ data: Array<{ id: string }> | null; error: { message: string } | null }>
}) {
  const {
    org = { data: { id: 'org-123' }, error: null },
    questionsCalls = [
      { data: [], error: null },
      { data: [], error: null },
    ],
  } = opts
  const queue = [...questionsCalls]

  return {
    from: (table: string) => {
      if (table === 'organizations') return buildChain(org)
      if (table === 'questions') {
        const next = queue.shift() ?? { data: [], error: null }
        return buildChain(next)
      }
      return buildChain({ data: null, error: null })
    },
  }
}

describe('E2E_ADMIN_Q_MARKER', () => {
  it('exports a stable, prefix-shaped marker', () => {
    expect(E2E_ADMIN_Q_MARKER).toBe('[E2E_ADMIN_Q]')
  })
})

describe('restoreSeededQuestionsState', () => {
  it('throws when the egmont-aviation org lookup fails', async () => {
    mockCreateClient.mockReturnValue(
      buildRestoreMockClient({
        org: { data: null, error: { message: 'connection refused' } },
      }),
    )
    await expect(restoreSeededQuestionsState()).rejects.toThrow(
      'restoreSeededQuestionsState org lookup: connection refused',
    )
  })

  it('throws when the org row is missing but no db error is returned', async () => {
    mockCreateClient.mockReturnValue(
      buildRestoreMockClient({
        org: { data: null, error: null },
      }),
    )
    await expect(restoreSeededQuestionsState()).rejects.toThrow(
      'restoreSeededQuestionsState org lookup:',
    )
  })

  it('throws when the soft-delete update returns an error', async () => {
    mockCreateClient.mockReturnValue(
      buildRestoreMockClient({
        questionsCalls: [{ data: null, error: { message: 'permission denied' } }],
      }),
    )
    await expect(restoreSeededQuestionsState()).rejects.toThrow(
      'restoreSeededQuestionsState delete: permission denied',
    )
  })

  it('throws when the reactivate update returns an error', async () => {
    mockCreateClient.mockReturnValue(
      buildRestoreMockClient({
        questionsCalls: [
          { data: [], error: null },
          { data: null, error: { message: 'rls denied' } },
        ],
      }),
    )
    await expect(restoreSeededQuestionsState()).rejects.toThrow(
      'restoreSeededQuestionsState reactivate: rls denied',
    )
  })

  it('does not log when no rows were affected', async () => {
    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => {})
    mockCreateClient.mockReturnValue(buildRestoreMockClient({}))

    await restoreSeededQuestionsState()

    expect(logSpy).not.toHaveBeenCalled()
    logSpy.mockRestore()
  })

  it('logs the soft-deleted count when E2E-marker rows are removed', async () => {
    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => {})
    mockCreateClient.mockReturnValue(
      buildRestoreMockClient({
        questionsCalls: [
          { data: [{ id: 'q-1' }, { id: 'q-2' }], error: null },
          { data: [], error: null },
        ],
      }),
    )

    await restoreSeededQuestionsState()

    expect(logSpy).toHaveBeenCalledWith(
      expect.stringContaining('soft-deleted 2 E2E-created question(s)'),
    )
    logSpy.mockRestore()
  })

  it('logs the reactivated count when seeded rows are flipped back to active', async () => {
    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => {})
    mockCreateClient.mockReturnValue(
      buildRestoreMockClient({
        questionsCalls: [
          { data: [], error: null },
          { data: [{ id: 'q-3' }, { id: 'q-4' }, { id: 'q-5' }], error: null },
        ],
      }),
    )

    await restoreSeededQuestionsState()

    expect(logSpy).toHaveBeenCalledWith(expect.stringContaining('reactivated 3 seeded question(s)'))
    logSpy.mockRestore()
  })
})

// ---------------------------------------------------------------------------
// cleanupStudentActiveSessions
// ---------------------------------------------------------------------------

/**
 * Mock builder for cleanupStudentActiveSessions. The function makes one
 * `from('users')` SELECT (resolve the student id by email), and — only when a
 * student row is found — one `from('quiz_sessions')` UPDATE…select('id') to
 * soft-delete the student's active sessions. `discarded` mirrors that .select('id')
 * return shape so tests can exercise the zero-row (no log) and rows>0 (log) branches.
 */
function buildStudentActiveSessionsMock(opts: {
  studentRow?: { id: string } | null
  studentError?: { message: string } | null
  discarded?: Array<{ id: string }> | null
  discardError?: { message: string } | null
}) {
  const {
    studentRow = { id: 'student-uuid' },
    studentError = null,
    discarded = null,
    discardError = null,
  } = opts

  return {
    from: (table: string) => {
      if (table === 'users') return buildChain({ data: studentRow, error: studentError })
      if (table === 'quiz_sessions') return buildChain({ data: discarded, error: discardError })
      return buildChain({ data: null, error: null })
    },
    auth: { admin: {} },
  }
}

describe('cleanupStudentActiveSessions', () => {
  it('returns without soft-deleting when the student email has no user row', async () => {
    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => {})
    mockCreateClient.mockReturnValue(buildStudentActiveSessionsMock({ studentRow: null }))

    await cleanupStudentActiveSessions('missing@lmsplus.local')

    expect(logSpy).not.toHaveBeenCalled()
    logSpy.mockRestore()
  })

  it('throws when the student lookup query fails', async () => {
    mockCreateClient.mockReturnValue(
      buildStudentActiveSessionsMock({ studentError: { message: 'connection timeout' } }),
    )

    await expect(cleanupStudentActiveSessions('e2e@lmsplus.local')).rejects.toThrow(
      'cleanupStudentActiveSessions student (e2e@lmsplus.local): connection timeout',
    )
  })

  it('throws when the active-session soft-delete update fails', async () => {
    mockCreateClient.mockReturnValue(
      buildStudentActiveSessionsMock({ discardError: { message: 'rls denied' } }),
    )

    await expect(cleanupStudentActiveSessions('e2e@lmsplus.local')).rejects.toThrow(
      'cleanupStudentActiveSessions discard (e2e@lmsplus.local): rls denied',
    )
  })

  it('does not log when no active sessions were soft-deleted', async () => {
    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => {})
    mockCreateClient.mockReturnValue(buildStudentActiveSessionsMock({ discarded: [] }))

    await cleanupStudentActiveSessions('e2e@lmsplus.local')

    expect(logSpy).not.toHaveBeenCalled()
    logSpy.mockRestore()
  })

  it('logs the soft-deleted count when active sessions are removed', async () => {
    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => {})
    mockCreateClient.mockReturnValue(
      buildStudentActiveSessionsMock({ discarded: [{ id: 'sess-1' }, { id: 'sess-2' }] }),
    )

    await cleanupStudentActiveSessions('e2e@lmsplus.local')

    expect(logSpy).toHaveBeenCalledWith(
      expect.stringContaining('soft-deleted 2 active session(s) for e2e@lmsplus.local'),
    )
    logSpy.mockRestore()
  })
})

describe('seeded students skip the identity step', () => {
  it.each([
    ['the test student', ensureTestUser],
    ['the login test student', ensureLoginTestUser],
    ['the internal-exam student', ensureInternalExamStudentUser],
  ])('confirms the date of birth of %s', async (_who, ensure) => {
    const updates: unknown[] = []
    const client = buildMockClient({})
    const from = client.from
    client.from = (table: string) => {
      const builder = from(table)
      if (table !== 'users') return builder
      const users = builder as { update: (row: unknown) => unknown }
      return {
        ...users,
        update: (row: unknown) => {
          updates.push(row)
          return users.update(row)
        },
      } as typeof builder
    }
    mockCreateClient.mockReturnValue(client)

    await ensure()

    expect(updates).toContainEqual({
      date_of_birth: '1990-01-01',
      date_of_birth_confirmed_at: '2026-01-01T00:00:00.000Z',
    })
  })
})
