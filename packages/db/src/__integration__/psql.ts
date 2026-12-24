import { spawnSync } from 'node:child_process'

/** psql as postgres: host psql, else the supabase db container. */
export function psql(sql: string): { out: string; err: string } {
  const args = ['-U', 'postgres', '-d', 'postgres', '-tAq', '-v', 'ON_ERROR_STOP=1']
  // `spawnSync` stops at 1 MiB of output by default, and an overflow looks like "no host psql" below.
  const options = { input: sql, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 } as const
  let r = spawnSync('psql', ['-h', 'localhost', '-p', '54322', ...args], {
    ...options,
    env: { ...process.env, PGPASSWORD: 'postgres' },
  })
  if (r.error) {
    r = spawnSync('docker', ['exec', '-i', 'supabase_db_lmsplusv2', 'psql', ...args], options)
  }
  if (r.error) throw new Error(`psql unavailable: ${r.error.message}`)
  const err = (r.stderr ?? '').trim()
  const failed = r.status !== 0 ? `psql exit ${r.status ?? `signal ${r.signal}`}` : ''
  return { out: (r.stdout ?? '').trim(), err: err || failed }
}
