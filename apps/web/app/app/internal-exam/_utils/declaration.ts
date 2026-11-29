import type { SittingMode } from '@/lib/utils/sitting-mode-label'

export const DECLARATION_VERSION = { remote: 'remote-v1', in_person: 'in-person-v1' } as const

export type DeclarationVersion = (typeof DECLARATION_VERSION)[SittingMode]

const IDENTITY = 'I am the person named on this account.'
const CAMERA =
  'My camera is on and stays on for the whole exam, showing my face and workspace, and I stay in the invigilation call.'
const NO_AIDS =
  'I will not use notes, books, other devices, websites, AI tools or help from anyone. Only materials the invigilator allows are permitted.'
const NO_COPY =
  'I will not copy, photograph, record or share any question, during or after the exam.'
const FAIL_LINE =
  'I understand the invigilator can end my attempt if I break these rules; an attempt ended this way counts as used and has no result.'

const DECLARATIONS: Record<SittingMode, { version: DeclarationVersion; items: readonly string[] }> =
  {
    remote: {
      version: DECLARATION_VERSION.remote,
      items: [IDENTITY, CAMERA, NO_AIDS, NO_COPY, FAIL_LINE],
    },
    in_person: {
      version: DECLARATION_VERSION.in_person,
      items: [IDENTITY, NO_AIDS, NO_COPY, FAIL_LINE],
    },
  }

export function declarationFor(mode: SittingMode) {
  return DECLARATIONS[mode]
}
