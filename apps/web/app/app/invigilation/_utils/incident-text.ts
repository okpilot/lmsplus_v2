import type { IncidentCategory } from '@repo/db/schema'
import { formatUtc } from '@/lib/utils/format-utc'

export const INCIDENT_CATEGORY_LABEL: Record<IncidentCategory, string> = {
  disturbance: 'Disturbance',
  technical: 'Technical problem',
  suspected_misconduct: 'Suspected misconduct',
  other: 'Other',
}

const DATE_TIME = {
  year: 'numeric',
  month: 'short',
  day: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
} as const

export function incidentTime(iso: string): string {
  return formatUtc(iso, DATE_TIME)
}
