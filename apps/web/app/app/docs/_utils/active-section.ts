export type SectionTop = { id: string; top: number }

type Input = {
  /** Sections in page order; `top` is the distance from the top of the viewport. */
  sections: SectionTop[]
  /** The line below the sticky bars that a section must reach to count as read. */
  offset: number
  /** The page is scrolled to its end. */
  atBottom: boolean
}

/** The section being read: the last one at or above the offset line; the last section at the page end. */
export function pickActiveSection({ sections, offset, atBottom }: Input): string | undefined {
  if (atBottom) return sections.at(-1)?.id
  const passed = sections.filter((section) => section.top <= offset + 1)
  return (passed.at(-1) ?? sections[0])?.id
}
