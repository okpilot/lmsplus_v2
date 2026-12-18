// New query site: exam_configs.parts_config read (real local Postgres, real RLS).
import { createPart3Org, getAdminClient, type Part3Org } from '@repo/db/test-helpers'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { fixtureSuffix, signInAs } from '@/lib/integration-support/harness'
import type { SubjectWithConfig } from './types'
import { getVfrRtConfigView } from './vfr-rt-queries'

const suffix = fixtureSuffix()
const admin = getAdminClient()
let org: Part3Org

function rtSubject(): SubjectWithConfig {
  return {
    id: org.rtSubjectId,
    code: 'RT',
    name: 'VFR Radiotelephony',
    short: 'RT',
    config: null,
    topics: [],
  }
}

async function setPartsConfig(parts: unknown) {
  const { data, error } = await admin
    .from('exam_configs')
    .update({ parts_config: parts as never })
    .eq('organization_id', org.orgId)
    .eq('subject_id', org.rtSubjectId)
    .is('deleted_at', null)
    .select('id')
  if (error) throw new Error(`setPartsConfig: ${error.message}`)
  if (data?.length !== 1) throw new Error(`setPartsConfig: expected 1 row, got ${data?.length}`)
}

describe('getVfrRtConfigView (app-layer integration)', () => {
  beforeAll(async () => {
    org = await createPart3Org(`vq${suffix}`)
  })

  afterAll(async () => {
    await org?.cleanup()
  })

  it('shows full pools and the live total with the default part settings', async () => {
    await setPartsConfig({})
    await signInAs(org.adminEmail, org.adminPassword)
    const view = await getVfrRtConfigView([rtSubject()])
    expect(view?.subjectId).toBe(org.rtSubjectId)
    expect(view?.partsValid).toBe(true)
    expect(view?.shortfalls).toEqual([])
    expect(view?.pools?.total).toBe(25)
  })

  it.each([
    [{ part1: { count: 20 } }, 'Short: Part 1 (P1_ACRONYMS): 8 questions, 20 needed.'],
    [{ part2: { count: 12 } }, 'Short: Part 2 (P2_DIALOG): 9 questions, 12 needed.'],
  ])('reports a shortfall when %j raises a part size', async (parts, line) => {
    await setPartsConfig(parts)
    await signInAs(org.adminEmail, org.adminPassword)
    const view = await getVfrRtConfigView([rtSubject()])
    expect(view?.shortfalls.map((s) => s.text)).toEqual([line])
  })

  it('marks invalid part settings', async () => {
    await setPartsConfig({ part1: { count: 'x' } })
    await signInAs(org.adminEmail, org.adminPassword)
    const view = await getVfrRtConfigView([rtSubject()])
    expect(view?.partsValid).toBe(false)
    expect(view?.pools).toBeNull()
  })
})
