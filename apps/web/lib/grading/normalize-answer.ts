// Copy of the SQL function `normalize_answer`; both must give the same text. Six white-space
// characters still differ (#2165).
// Do not grade with it: the database grades, and its `answer_matches` accepts typos. This copy is
// for authoring rule R3 in scripts/dialog-fill-content.ts: can the student copy the answer from the
// screen? R3 compares exact words on purpose, because a typo of the answer is not on the screen.
// The last .trim() removes the space that stays when punctuation stood at an edge (". hello").
export function normalizeAnswer(input: string): string {
  return input
    .trim()
    .toLowerCase()
    .replace(/[-_]+/g, ' ')
    .replace(/[\][.,;:!?"'()]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
}
