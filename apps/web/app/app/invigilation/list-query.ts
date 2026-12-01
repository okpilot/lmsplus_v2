import { parsePageParam } from '@/lib/utils/parse-page-param'
import { parseScope, type SittingScope } from './sitting-scopes'

export function listQuery(scope: SittingScope, page: number): string {
  const q = new URLSearchParams()
  if (scope !== 'today') q.set('tab', scope)
  if (page > 1) q.set('page', String(page))
  const s = q.toString()
  return s ? `?${s}` : ''
}

export function backHref(sp: Record<string, string | string[] | undefined>): string {
  return `/app/invigilation${listQuery(parseScope(sp.tab), parsePageParam(sp.page))}`
}
