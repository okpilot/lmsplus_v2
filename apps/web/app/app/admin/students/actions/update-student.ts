'use server'

import { adminClient } from '@repo/db/admin'
import { UpdateStudentSchema } from '@repo/db/schema'
import { revalidatePath } from 'next/cache'
import type { ActionResult } from '@/lib/action-result'
import { requireAdmin } from '@/lib/auth/require-admin'
import { setUserCourses } from './set-user-courses'
import { setUserIdentity } from './set-user-identity'

const ROLE_NOT_SAVED = 'Name and date of birth were saved, but the role was not.'

async function saveRole(opts: { id: string; role: string; organizationId: string }) {
  const { data, error } = await adminClient
    .from('users')
    .update({ role: opts.role })
    .eq('id', opts.id)
    .eq('organization_id', opts.organizationId)
    .is('deleted_at', null)
    .select('id')
  if (error) console.error('[updateStudent] Role update error:', error.message)
  return !error && !!data?.length
}

export async function updateStudent(input: unknown): Promise<ActionResult> {
  const parsed = UpdateStudentSchema.safeParse(input)
  if (!parsed.success) {
    return { success: false, error: 'Invalid input' }
  }

  const { organizationId, supabase } = await requireAdmin()
  const { id, full_name, role, course_ids, date_of_birth } = parsed.data

  // With the client of the admin: the change history names the person who changed the data.
  const identity = await setUserIdentity(supabase, {
    userId: id,
    fullName: full_name,
    dateOfBirth: date_of_birth,
  })
  if (!identity.success) return identity

  if (!(await saveRole({ id, role, organizationId }))) {
    revalidatePath('/app/admin/students')
    return { success: false, error: ROLE_NOT_SAVED }
  }

  if (course_ids !== undefined || role === 'student') {
    const courses = await setUserCourses(supabase, id, course_ids ?? null)
    if (!courses.ok) {
      revalidatePath('/app/admin/students')
      return {
        success: false,
        error: `Student updated, but courses were not saved: ${courses.error}`,
      }
    }
  }

  revalidatePath('/app/admin/students')
  return { success: true }
}
