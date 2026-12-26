import { isDiagramMappingArray } from '../../actions/diagram-validation'

export type DiagramZoneData = { id: string; x: number; y: number; w: number; h: number }
export type DiagramLabelChipData = { id: string; text: string }
export type DiagramMapping = { zoneId: string; labelId: string }

/** A label can be in one zone only, so this moves it. A replaced label returns to the pool. */
export function placeLabel(
  placement: Map<string, string>,
  zoneId: string,
  labelId: string,
): Map<string, string> {
  const next = new Map(placement)
  for (const [z, l] of next) {
    if (l === labelId) next.delete(z)
  }
  next.set(zoneId, labelId)
  return next
}

export function unplaceLabel(placement: Map<string, string>, labelId: string): Map<string, string> {
  const next = new Map(placement)
  for (const [z, l] of next) {
    if (l === labelId) {
      next.delete(z)
      break
    }
  }
  return next
}

export function poolLabels(
  labels: DiagramLabelChipData[],
  placement: Map<string, string>,
): DiagramLabelChipData[] {
  const placed = new Set(placement.values())
  return labels.filter((l) => !placed.has(l.id))
}

export function serializeMapping(placement: Map<string, string>): DiagramMapping[] {
  return Array.from(placement.entries()).map(([zoneId, labelId]) => ({ zoneId, labelId }))
}

/** Empty when one entry names an unknown zone or label: a saved mapping can be corrupt. */
// biome-ignore lint/complexity/useMaxParams: pre-existing; split when next edited (#1619)
export function placementFromSubmitted(
  zones: DiagramZoneData[],
  labels: DiagramLabelChipData[],
  submitted: boolean,
  submittedMapping?: DiagramMapping[],
): Map<string, string> {
  if (!submitted || !submittedMapping || submittedMapping.length === 0) return new Map()
  if (!isDiagramMappingArray(submittedMapping)) return new Map()
  const zoneIds = new Set(zones.map((z) => z.id))
  const labelIds = new Set(labels.map((l) => l.id))
  const valid = submittedMapping.every((m) => zoneIds.has(m.zoneId) && labelIds.has(m.labelId))
  if (!valid) return new Map()
  return new Map(submittedMapping.map((m) => [m.zoneId, m.labelId]))
}

/** Post-submit per-zone grading state. Undefined while unsubmitted/ungraded. */
export function zoneResult(
  zoneId: string,
  placement: Map<string, string>,
  correctMapping?: DiagramMapping[],
): 'correct' | 'incorrect' | undefined {
  if (!correctMapping) return undefined
  const correctLabelId = correctMapping.find((m) => m.zoneId === zoneId)?.labelId
  if (correctLabelId === undefined) return undefined
  return placement.get(zoneId) === correctLabelId ? 'correct' : 'incorrect'
}

export function allPlacementsCorrect(
  placement: Map<string, string>,
  correctMapping: DiagramMapping[],
): boolean {
  return correctMapping.every((m) => placement.get(m.zoneId) === m.labelId)
}

export function canonicalTextFor(
  zoneId: string,
  labels: DiagramLabelChipData[],
  correctMapping: DiagramMapping[] | undefined,
): string | undefined {
  const correctLabelId = correctMapping?.find((m) => m.zoneId === zoneId)?.labelId
  return labels.find((l) => l.id === correctLabelId)?.text
}
