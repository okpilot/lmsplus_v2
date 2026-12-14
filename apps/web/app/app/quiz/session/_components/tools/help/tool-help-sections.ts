export type HelpSection = { id: string; heading: string; text: string; desktopOnly?: true }

/** One card for every tool. Protractor and Dividers rows arrive with those tools. */
export const TOOL_HELP: readonly HelpSection[] = [
  {
    id: 'windows',
    heading: 'Windows',
    text: 'Drag the title bar to move. Drag the corner to resize. A tool button opens and closes its tool; X also closes a window. Click a window to bring it to the front.',
  },
  {
    id: 'chart',
    heading: 'Chart',
    text: 'Wheel or pinch zooms. Drag empty chart to pan. Fit resets. On a tablet turn Draw off to pinch and pan.',
  },
  {
    id: 'flight-computer',
    heading: 'Flight computer',
    desktopOnly: true,
    text: 'Drag a disc to turn it. Wheel or + and - zoom. The hand moves the face when zoomed in. Pencil and line mark the face in magenta; marks turn with their disc. Undo, Redo and the bin change the marks.',
  },
  {
    id: 'calculator',
    heading: 'Calculator',
    text: 'Type or click. Enter is =. Use the degree, minute and second keys. After = the D⇄DMS key converts.',
  },
  {
    id: 'question-card',
    heading: 'Question card',
    text: 'Drag the title to move it. The arrow folds it.',
  },
]
