import type { createServerSupabaseClient } from '@repo/db/server'
import { MAX_ZONES } from './diagram-validation'
import { isUniquePermutation, MAX_ORDER_ITEMS, MIN_ORDER_ITEMS } from './ordering-validation'

export type SupabaseClient = Awaited<ReturnType<typeof createServerSupabaseClient>>

// The jsonb shapes that check_non_mc_answer returns.
export type ShortAnswerRpcResult = {
  is_correct: boolean
  correct_answer: string | null
  blanks: null
  explanation_text: string | null
  explanation_image_url: string | null
}

export type DialogBlankRpcRow = {
  index: number
  is_correct: boolean
  canonical: string
}

export type DialogFillRpcResult = {
  is_correct: boolean
  correct_answer: null
  blanks: DialogBlankRpcRow[]
  explanation_text: string | null
  explanation_image_url: string | null
}

export type OrderingRpcResult = {
  is_correct: boolean
  correct_answer: null
  blanks: null
  correct_order: string[]
  explanation_text: string | null
  explanation_image_url: string | null
}

export type DiagramMappingRow = { zone_id: string; label_id: string }

export type DiagramRpcResult = {
  is_correct: boolean
  correct_answer: null
  blanks: null
  correct_mapping: DiagramMappingRow[]
  explanation_text: string | null
  explanation_image_url: string | null
}

function isNullableString(v: unknown): boolean {
  return v === null || typeof v === 'string'
}

function isDialogBlankRow(v: unknown): v is DialogBlankRpcRow {
  if (typeof v !== 'object' || v === null) return false
  const r = v as Record<string, unknown>
  return (
    Number.isInteger(r.index) &&
    (r.index as number) >= 0 &&
    (r.index as number) <= 9999 &&
    typeof r.is_correct === 'boolean' &&
    typeof r.canonical === 'string'
  )
}

export function isShortAnswerRpcResult(value: unknown): value is ShortAnswerRpcResult {
  if (typeof value !== 'object' || value === null) return false
  const v = value as Record<string, unknown>
  return (
    typeof v.is_correct === 'boolean' &&
    isNullableString(v.correct_answer) &&
    v.blanks === null &&
    isNullableString(v.explanation_text) &&
    isNullableString(v.explanation_image_url)
  )
}

export function isDialogFillRpcResult(value: unknown): value is DialogFillRpcResult {
  if (typeof value !== 'object' || value === null) return false
  const v = value as Record<string, unknown>
  return (
    typeof v.is_correct === 'boolean' &&
    v.correct_answer === null &&
    Array.isArray(v.blanks) &&
    // A dialog_fill question has one blank or more.
    v.blanks.length > 0 &&
    v.blanks.every(isDialogBlankRow) &&
    isNullableString(v.explanation_text) &&
    isNullableString(v.explanation_image_url)
  )
}

export function isOrderingRpcResult(value: unknown): value is OrderingRpcResult {
  if (typeof value !== 'object' || value === null) return false
  const v = value as Record<string, unknown>
  return (
    typeof v.is_correct === 'boolean' &&
    v.correct_answer === null &&
    v.blanks === null &&
    Array.isArray(v.correct_order) &&
    v.correct_order.length >= MIN_ORDER_ITEMS &&
    // The CHECK on the stored items sets no maximum. The database refuses a longer answer.
    v.correct_order.length <= MAX_ORDER_ITEMS &&
    v.correct_order.every((s) => typeof s === 'string' && s.trim().length > 0) &&
    isUniquePermutation(v.correct_order as string[]) &&
    isNullableString(v.explanation_text) &&
    isNullableString(v.explanation_image_url)
  )
}

function isDiagramMappingRow(v: unknown): v is DiagramMappingRow {
  if (typeof v !== 'object' || v === null) return false
  const r = v as Record<string, unknown>
  return (
    typeof r.zone_id === 'string' &&
    r.zone_id.trim().length > 0 &&
    typeof r.label_id === 'string' &&
    r.label_id.trim().length > 0
  )
}

export function isDiagramRpcResult(value: unknown): value is DiagramRpcResult {
  if (typeof value !== 'object' || value === null) return false
  const v = value as Record<string, unknown>
  return (
    typeof v.is_correct === 'boolean' &&
    v.correct_answer === null &&
    v.blanks === null &&
    Array.isArray(v.correct_mapping) &&
    // A diagram has one zone or more.
    v.correct_mapping.length > 0 &&
    v.correct_mapping.length <= MAX_ZONES &&
    v.correct_mapping.every(isDiagramMappingRow) &&
    // The correct mapping names no zone and no label twice.
    new Set(v.correct_mapping.map((m) => (m as DiagramMappingRow).zone_id)).size ===
      v.correct_mapping.length &&
    new Set(v.correct_mapping.map((m) => (m as DiagramMappingRow).label_id)).size ===
      v.correct_mapping.length &&
    isNullableString(v.explanation_text) &&
    isNullableString(v.explanation_image_url)
  )
}

export function toRpcBlankAnswers(
  blanks: { index: number; text: string }[],
): { blank_index: number; response_text: string }[] {
  return blanks.map((b) => ({ blank_index: b.index, response_text: b.text }))
}

export function toClientBlanks(
  rows: DialogBlankRpcRow[],
): { index: number; isCorrect: boolean; canonical: string }[] {
  return rows.map((b) => ({ index: b.index, isCorrect: b.is_correct, canonical: b.canonical }))
}
