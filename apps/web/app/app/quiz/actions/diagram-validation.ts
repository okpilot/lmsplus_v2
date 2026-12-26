// No zod here: client components import this file, and zod would go into their bundle.

// MAX_ZONES and MAX_LABELS are the limits of the database check is_valid_diagram_config.
export const MAX_ZONES = 50

export const MAX_LABELS = 60

export const MAX_DIAGRAM_ID_LENGTH = 200

// Stays in lock-step with diagramIdSchema in diagram-mapping-schema.ts (trim, then 1..MAX
// code points — zod's max() counts code points, not UTF-16 units).
export function isDiagramId(value: unknown): value is string {
  if (typeof value !== 'string') return false
  const length = [...value.trim()].length
  return length >= 1 && length <= MAX_DIAGRAM_ID_LENGTH
}

export type DiagramMappingEntry = { zoneId: string; labelId: string }

export function isDiagramMappingEntry(value: unknown): value is DiagramMappingEntry {
  if (typeof value !== 'object' || value === null) return false
  const { zoneId, labelId } = value as { zoneId?: unknown; labelId?: unknown }
  return isDiagramId(zoneId) && isDiagramId(labelId)
}

/** Each zone and each label at most once. The mapping can be incomplete. */
export function isValidDiagramMapping(mapping: DiagramMappingEntry[]): boolean {
  const zoneIds = mapping.map((m) => m.zoneId)
  const labelIds = mapping.map((m) => m.labelId)
  return new Set(zoneIds).size === zoneIds.length && new Set(labelIds).size === labelIds.length
}

/** An empty list is not valid: it means that nothing was submitted. */
export function isDiagramMappingArray(value: unknown): value is DiagramMappingEntry[] {
  if (!Array.isArray(value) || value.length === 0 || value.length > MAX_ZONES) return false
  return value.every(isDiagramMappingEntry) && isValidDiagramMapping(value as DiagramMappingEntry[])
}
