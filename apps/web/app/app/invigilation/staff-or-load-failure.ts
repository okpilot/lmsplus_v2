import { unstable_rethrow } from 'next/navigation'
import { requireStaff } from '@/lib/auth/require-staff'
import { LoadFailure } from './load-failure'

/** `requireStaff`, with a service failure as `LoadFailure`; redirect/notFound still propagate. */
export async function staffOrLoadFailure(): Promise<Awaited<ReturnType<typeof requireStaff>>> {
  try {
    return await requireStaff()
  } catch (e) {
    unstable_rethrow(e)
    console.error('[invigilation] staff check:', e)
    throw new LoadFailure('Failed to verify staff role')
  }
}

/** Page gate: redirects propagate; a service failure is left to the degraded view. */
export async function gateStaff(): Promise<void> {
  try {
    await staffOrLoadFailure()
  } catch (e) {
    if (!(e instanceof LoadFailure)) throw e
  }
}
