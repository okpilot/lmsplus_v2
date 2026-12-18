// New query sites: easa_topics, easa_subtopics, questions (real local Postgres, real RLS).
import { createServerSupabaseClient } from '@repo/db/server'
import {
  createPart3Org,
  getAdminClient,
  type Part3Org,
  startPart3Exam,
} from '@repo/db/test-helpers'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { fixtureSuffix, signInAs } from '@/lib/integration-support/harness'
import { resolveVfrRtParts } from '@/lib/vfr-rt/parts-config'
import { getVfrRtPools, vfrRtShortfalls } from './vfr-rt-pools'

const suffix = fixtureSuffix()
let orgA: Part3Org
let orgB: Part3Org
let startedTotal: number

const PARTS = resolveVfrRtParts({})

describe('getVfrRtPools (app-layer integration)', () => {
  beforeAll(async () => {
    orgA = await createPart3Org(`pa${suffix}`)
    orgB = await createPart3Org(`pb${suffix}`)
    startedTotal = (await startPart3Exam(orgA)).question_ids.length
  })

  afterAll(async () => {
    const errors: string[] = []
    for (const org of [orgA, orgB]) {
      try {
        await org?.cleanup()
      } catch (e) {
        errors.push(e instanceof Error ? e.message : String(e))
      }
    }
    if (errors.length > 0) throw new Error(`afterAll: ${errors.join('; ')}`)
  })

  it("reports no shortfall and a total equal to the start RPC's question count as the org admin", async () => {
    if (!PARTS) throw new Error('default parts must resolve')
    await signInAs(orgA.adminEmail, orgA.adminPassword)
    const supabase = await createServerSupabaseClient()
    const pools = await getVfrRtPools(supabase, {
      organizationId: orgA.orgId,
      subjectId: orgA.rtSubjectId,
      parts: PARTS,
    })
    expect(pools).not.toBeNull()
    if (!pools) return
    expect(startedTotal).toBeGreaterThan(0)
    expect(pools.total).toBe(startedTotal)
    expect(vfrRtShortfalls(pools)).toEqual([])
    expect(pools.p1.have).toBe(8)
    expect(pools.p2.have).toBe(9)
  })

  it("counts only the given organisation's questions, not another org's with the same topics", async () => {
    if (!PARTS) throw new Error('default parts must resolve')
    const admin = getAdminClient()
    const forB = await getVfrRtPools(admin, {
      organizationId: orgB.orgId,
      subjectId: orgB.rtSubjectId,
      parts: PARTS,
    })
    expect(forB?.p1.have).toBe(8)
    const forA = await getVfrRtPools(admin, {
      organizationId: orgA.orgId,
      subjectId: orgA.rtSubjectId,
      parts: PARTS,
    })
    expect(forA?.p1.have).toBe(8)
    expect(forA?.p2.have).toBe(9)
    expect(forA?.p3.subtopics.length).toBeGreaterThan(0)
    expect(forA?.p3.subtopics.every((s) => s.have === 2)).toBe(true)
  })
})
