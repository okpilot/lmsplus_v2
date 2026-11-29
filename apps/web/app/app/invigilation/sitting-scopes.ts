export const SITTING_SCOPES = ['today', 'upcoming', 'past'] as const

export type SittingScope = (typeof SITTING_SCOPES)[number]

export function parseScope(value: string | string[] | undefined): SittingScope {
  return SITTING_SCOPES.find((s) => s === value) ?? 'today'
}
