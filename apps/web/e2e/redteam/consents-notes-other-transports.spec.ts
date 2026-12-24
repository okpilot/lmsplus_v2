/**
 * Red Team Spec: consents and staff notes through embeds, GraphQL and upsert (Vectors TO, TP, #2310)
 *
 * TO: the student of the attempt and the invigilator read exam_attempt_notes and
 *     exam_sitting_incidents by an embed and by GraphQL. CONTROL: the service role reads both rows by
 *     the same calls, and the student reads the own attempt.
 * TP: a student reads the consents of another student by GraphQL and by an embed, and writes the own
 *     consents by GraphQL and by an upsert. CONTROL: the student reads the own row by the same calls,
 *     and the service role has the three GraphQL mutations.
 */

import { expect, test } from '@playwright/test'
import type { SupabaseClient } from '@supabase/supabase-js'
import { insertPassedSession } from '../../lib/integration-support/passed-session'
import { getAdminClient } from '../helpers/supabase'
import { cleanupFixtures, createFixtureTracker } from './helpers/cleanup'
import {
  cleanupSittingFixtures,
  insertMarkedSubject,
  insertSittingRow,
  type SittingTrack,
} from './helpers/exam-sitting-seed'
import { createAuthenticatedClient } from './helpers/redteam-client'
import { upsertUser } from './helpers/seed-core'
import {
  E2E_REDTEAM_TRANSPORT_MARKER as MARKER,
  E2E_REDTEAM_CONSENT_VERSION as VERSION,
} from './helpers/seed-markers'
import { seedRedTeamAdmin } from './helpers/seed-users'

const SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL ?? 'http://localhost:54321'
const ANON_KEY = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY as string
const SERVICE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY as string

const USER = 'redteam-transport'
const STU = { email: `${USER}-student@lmsplus.local`, password: `${USER}-student-2026!` }
const OTHER = { email: `${USER}-other@lmsplus.local`, password: `${USER}-other-2026!` }
const INV = { email: `${USER}-invigilator@lmsplus.local`, password: `${USER}-invigilator-2026!` }
const MUTATIONS = [
  'deleteFromuser_consentsCollection',
  'insertIntouser_consentsCollection',
  'updateuser_consentsCollection',
]

type GqlBody = { data?: Record<string, unknown> | null; errors?: { message: string }[] }
type Edges = { edges: { node: Record<string, unknown> }[] }

async function gql(apikey: string, token: string, query: string): Promise<GqlBody> {
  const res = await fetch(`${SUPABASE_URL}/graphql/v1`, {
    method: 'POST',
    headers: { apikey, Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ query }),
  })
  expect(res.status).toBe(200)
  return (await res.json()) as GqlBody
}

const asService = (query: string) => gql(SERVICE_KEY, SERVICE_KEY, query)

async function asUser(client: SupabaseClient, query: string) {
  const { data } = await client.auth.getSession()
  expect(data.session?.access_token).toBeTruthy()
  return gql(ANON_KEY, data.session?.access_token as string, query)
}

/** The rows of a read that succeeded: a failed read is not an empty one. */
function nodes(body: GqlBody, collection: string) {
  expect(body.errors).toBeUndefined()
  const rows = body.data?.[collection] as Edges
  expect(rows).toBeTruthy()
  return rows.edges.map((edge) => edge.node)
}

test.describe('Red Team: consents and staff notes through other transports (TO, TP)', () => {
  let admin: ReturnType<typeof getAdminClient>
  let orgId: string
  let adminId: string
  let studentId: string
  let otherId: string
  let invigilatorId: string
  let student: SupabaseClient
  let invigilator: SupabaseClient
  const track: SittingTrack = { sittingIds: [], subjectIds: [], adminId: '' }
  const tracker = createFixtureTracker()
  const sessionIds: string[] = []

  test.beforeAll(async () => {
    admin = getAdminClient()
    const seeded = await seedRedTeamAdmin()
    orgId = seeded.orgId
    adminId = seeded.adminUserId
    track.adminId = adminId
    studentId = await upsertUser(admin, STU.email, STU.password, orgId)
    otherId = await upsertUser(admin, OTHER.email, OTHER.password, orgId)
    invigilatorId = await upsertUser(admin, INV.email, INV.password, orgId, 'instructor')
    student = await createAuthenticatedClient(STU.email, STU.password)
    invigilator = await createAuthenticatedClient(INV.email, INV.password)
  })

  test.afterEach(async () => {
    const errors: string[] = []
    const gone = { deleted_at: new Date().toISOString(), deleted_by: adminId }
    const sessions = sessionIds.splice(0)
    const notes = await admin
      .from('exam_attempt_notes')
      .update(gone)
      .in('session_id', sessions)
      .is('deleted_at', null)
      .select('id')
    if (notes.error) errors.push(`notes: ${notes.error.message}`)
    const incidents = await admin
      .from('exam_sitting_incidents')
      .update(gone)
      .in('sitting_id', track.sittingIds)
      .is('deleted_at', null)
      .select('id')
    if (incidents.error) errors.push(`incidents: ${incidents.error.message}`)
    const attempts = await admin
      .from('quiz_sessions')
      .update({ deleted_at: gone.deleted_at })
      .in('id', sessions)
      .is('deleted_at', null)
      .select('id')
    if (attempts.error) errors.push(`sessions: ${attempts.error.message}`)
    else if (attempts.data.length < sessions.length)
      errors.push(`sessions: ${attempts.data.length} of ${sessions.length} rows deleted`)
    // The ids come from a read and not from the seed, so a row that an attack wrote goes too.
    const consents = await admin
      .from('user_consents')
      .select('id')
      .in('user_id', [studentId, otherId])
      .eq('document_version', VERSION)
    if (consents.error) errors.push(`consents: ${consents.error.message}`)
    for (const row of consents.data ?? []) tracker.consents.add(row.id)
    try {
      await cleanupFixtures(admin, tracker)
    } catch (e) {
      errors.push(e instanceof Error ? e.message : String(e))
    }
    try {
      await cleanupSittingFixtures(admin, track)
    } catch (e) {
      errors.push(e instanceof Error ? e.message : String(e))
    }
    if (errors.length > 0) throw new Error(`cleanup: ${errors.join('; ')}`)
  })

  test('TO: no embed and no GraphQL query gives a staff note or an incident', async () => {
    const subjectId = await insertMarkedSubject(admin)
    track.subjectIds.push(subjectId)
    const config = await admin.from('exam_configs').insert({
      organization_id: orgId,
      subject_id: subjectId,
      enabled: true,
      total_questions: 10,
      time_limit_seconds: 3600,
      pass_mark: 75,
    })
    expect(config.error).toBeNull()
    const sittingId = await insertSittingRow(admin, {
      orgId,
      adminId: invigilatorId,
      scheduledAt: new Date(),
    })
    track.sittingIds.push(sittingId)
    const sessionId = await insertPassedSession(admin, {
      orgId,
      userId: studentId,
      subjectId,
      score: 90,
      endedAt: new Date(Date.now() - 60_000),
    })
    sessionIds.push(sessionId)
    const note = await admin.from('exam_attempt_notes').insert({
      organization_id: orgId,
      session_id: sessionId,
      student_id: studentId,
      author_id: invigilatorId,
      note: `${MARKER} note`,
    })
    expect(note.error).toBeNull()
    const incident = await admin.from('exam_sitting_incidents').insert({
      organization_id: orgId,
      sitting_id: sittingId,
      category: 'other',
      incident_text: `${MARKER} incident`,
      author_id: invigilatorId,
    })
    expect(incident.error).toBeNull()

    const noteEmbed = (client: SupabaseClient) =>
      client.from('quiz_sessions').select('id, exam_attempt_notes(note)').eq('id', sessionId)
    const incidentEmbed = (client: SupabaseClient) =>
      client
        .from('exam_sittings')
        .select('id, exam_sitting_incidents(incident_text)')
        .eq('id', sittingId)
    const noteQuery = `{ exam_attempt_notesCollection(filter: { session_id: { eq: "${sessionId}" } }) { edges { node { note } } } }`
    const incidentQuery = `{ exam_sitting_incidentsCollection(filter: { sitting_id: { eq: "${sittingId}" } }) { edges { node { incident_text } } } }`

    // CONTROL: the same four calls give the texts to the service role.
    expect((await noteEmbed(admin)).data).toEqual([
      { id: sessionId, exam_attempt_notes: [{ note: `${MARKER} note` }] },
    ])
    expect((await incidentEmbed(admin)).data).toEqual([
      { id: sittingId, exam_sitting_incidents: [{ incident_text: `${MARKER} incident` }] },
    ])
    expect(nodes(await asService(noteQuery), 'exam_attempt_notesCollection')).toEqual([
      { note: `${MARKER} note` },
    ])
    expect(nodes(await asService(incidentQuery), 'exam_sitting_incidentsCollection')).toEqual([
      { incident_text: `${MARKER} incident` },
    ])
    // CONTROL: the student reads the parent row of the embed.
    const own = await student.from('quiz_sessions').select('id').eq('id', sessionId)
    expect(own.data).toEqual([{ id: sessionId }])

    for (const [label, client] of [
      ['student', student],
      ['invigilator', invigilator],
    ] as const) {
      const notes = await noteEmbed(client)
      expect(notes.error, `${label} note embed`).toMatchObject({
        code: '42501',
        message: 'permission denied for table exam_attempt_notes',
      })
      const incidents = await incidentEmbed(client)
      expect(incidents.error, `${label} incident embed`).toMatchObject({
        code: '42501',
        message: 'permission denied for table exam_sitting_incidents',
      })
      expect(incidents.data, `${label} incident embed`).toBeNull()

      for (const [collection, query] of [
        ['exam_attempt_notesCollection', noteQuery],
        ['exam_sitting_incidentsCollection', incidentQuery],
      ] as const) {
        const body = await asUser(client, query)
        expect(body.errors?.[0]?.message, `${label} ${collection}`).toContain(
          `Unknown field "${collection}"`,
        )
        expect(JSON.stringify(body), `${label} ${collection}`).not.toContain(MARKER)
      }
    }
  })

  test('TP: GraphQL, an embed and an upsert neither show foreign consents nor change own ones', async () => {
    const seeded = await admin
      .from('user_consents')
      .insert(
        [studentId, otherId].map((userId) => ({
          user_id: userId,
          document_type: 'terms_of_service',
          document_version: VERSION,
          accepted: false,
        })),
      )
      .select('*')
      .order('user_id')
    expect(seeded.error).toBeNull()
    expect(seeded.data).toHaveLength(2)
    const ownId = seeded.data?.find((row) => row.user_id === studentId)?.id as string

    const rowsQuery = (userId: string) =>
      `{ user_consentsCollection(filter: { user_id: { eq: "${userId}" }, document_version: { eq: "${VERSION}" } }) { edges { node { user_id } } } }`
    const read = async (userId: string) =>
      nodes(await asUser(student, rowsQuery(userId)), 'user_consentsCollection')
    // The embed starts at user_consents: the row rule of users would hide an open consent.
    const embed = (client: SupabaseClient, userId: string) =>
      client
        .from('user_consents')
        .select('user_id, users(id)')
        .eq('user_id', userId)
        .eq('document_version', VERSION)

    // CONTROL: the service role reads the row of the other student by the same calls, and the student
    // reads the own row.
    expect(nodes(await asService(rowsQuery(otherId)), 'user_consentsCollection')).toEqual([
      { user_id: otherId },
    ])
    expect(await read(studentId)).toEqual([{ user_id: studentId }])
    expect((await embed(admin, otherId)).data).toEqual([
      { user_id: otherId, users: { id: otherId } },
    ])
    expect((await embed(student, studentId)).data).toEqual([
      { user_id: studentId, users: { id: studentId } },
    ])

    expect(await read(otherId)).toEqual([])
    const foreign = await embed(student, otherId)
    expect(foreign.error).toBeNull()
    expect(foreign.data).toEqual([])

    // CONTROL: the three mutations exist for a role that holds the write rights.
    const service = await asService('{ __type(name: "Mutation") { fields { name } } }')
    const type = service.data?.__type as { fields: { name: string }[] } | undefined
    const names = (type?.fields ?? []).map((field) => field.name)
    expect(names).toEqual(expect.arrayContaining(MUTATIONS))

    for (const [field, args] of [
      [
        'insertIntouser_consentsCollection',
        `objects: [{ user_id: "${studentId}", document_type: "privacy_policy", document_version: "${VERSION}", accepted: true }]`,
      ],
      [
        'updateuser_consentsCollection',
        `set: { accepted: true }, filter: { id: { eq: "${ownId}" } }, atMost: 1`,
      ],
      ['deleteFromuser_consentsCollection', `filter: { id: { eq: "${ownId}" } }, atMost: 1`],
    ] as const) {
      const body = await asUser(student, `mutation { ${field}(${args}) { affectedCount } }`)
      expect(body.errors?.[0]?.message, field).toContain(`Unknown field "${field}"`)
    }

    const upsert = await student.from('user_consents').upsert({
      id: ownId,
      user_id: studentId,
      document_type: 'terms_of_service',
      document_version: VERSION,
      accepted: true,
    })
    expect(upsert.error).toMatchObject({
      code: '42501',
      message: 'permission denied for table user_consents',
    })

    const after = await admin
      .from('user_consents')
      .select('*')
      .eq('document_version', VERSION)
      .order('user_id')
    expect(after.error).toBeNull()
    expect(after.data).toEqual(seeded.data)
  })
})
