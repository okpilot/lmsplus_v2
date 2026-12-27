import type React from 'react'
import { RWY_2709_IMAGE_REF } from './rwy-2709-layout'
import { RwyPattern2709Lh } from './rwy-2709-lh-pattern'

export const DIAGRAM_COMPONENTS: Record<string, React.ComponentType> = {
  [RWY_2709_IMAGE_REF]: RwyPattern2709Lh,
}

export function getDiagramComponent(imageRef: string): React.ComponentType | null {
  return DIAGRAM_COMPONENTS[imageRef] ?? null
}
