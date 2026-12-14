import type { MaskKey } from '@/lib/quiz-tools/flight-computer/hit-test'
import { SIDE_DISCS } from '@/lib/quiz-tools/flight-computer/hit-test'
import type { FcSide } from '@/lib/quiz-tools/tools-state'

const BASE = '/quiz-tools/fc/'

/** Bottom to top. The centre grommet is fixed. */
export const FC_LAYERS: Record<FcSide, readonly MaskKey[]> = SIDE_DISCS

/** 625 px for 1x screens, 1250 px for 2x. */
export const layerSrc = (k: MaskKey): string => `${BASE}${k}-625.webp`
export const layerSrcSet = (k: MaskKey): string =>
  `${BASE}${k}-625.webp 625w, ${BASE}${k}-1250.webp 1250w`
