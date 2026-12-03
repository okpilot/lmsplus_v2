import { notFound } from 'next/navigation'
import { z } from 'zod'

export function parseSittingId(raw: string): string {
  const parsed = z.uuid().safeParse(raw)
  if (!parsed.success) notFound()
  return parsed.data.toLowerCase()
}
