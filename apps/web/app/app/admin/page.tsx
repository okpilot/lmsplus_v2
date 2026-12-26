import { redirect } from 'next/navigation'
import { requireAdmin } from '@/lib/auth/require-admin'

/**
 * `/app/admin` has no screen of its own; without this page it gives a 404.
 * `requireAdmin()` is needed here, because the admin layout does not gate its page
 * (docs/security.md, Layer 1). No try/catch: `requireAdmin()` and `redirect()` redirect with a
 * throw.
 */
export default async function AdminIndexPage() {
  await requireAdmin()
  redirect('/app/admin/dashboard')
}
