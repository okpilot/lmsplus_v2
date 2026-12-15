export type HelpSection = { id: string; heading: string; text: string; desktopOnly?: true }

/** One card for every tool. */
export const TOOL_HELP: readonly HelpSection[] = [
  {
    id: 'windows',
    heading: 'Windows',
    text: 'Drag the title bar to move. A tool button opens and closes its tool; X also closes a window. Click a window to bring it to the front.',
  },
  {
    id: 'chart',
    heading: 'Chart',
    text: 'Wheel or pinch zooms. Drag empty chart to pan. Fit resets. On a tablet turn Draw off to pan. With Draw on, dragging a tool moves the tool; dragging empty chart draws.',
  },
  {
    id: 'protractor',
    heading: 'Protractor',
    text: 'In the figure viewer, the Protractor button shows or hides it. Drag its centre or frosted edge to put its centre on your start point. Drag the red N to turn it until its lines follow the meridians. Read the course where your line crosses the scale.',
  },
  {
    id: 'dividers',
    heading: 'Dividers',
    text: 'In the figure viewer, the Dividers button shows or hides them. Drag each tip onto a point. Drag the hinge to move both tips; drag the red knob to turn them. Lay them on the scale bar to read the distance.',
  },
  {
    id: 'flight-computer',
    heading: 'Flight computer',
    desktopOnly: true,
    text: 'Drag a disc to turn it. Drag the corner to resize. Wheel or + and - zoom. The hand moves the face when zoomed in. Pencil and line mark the face in magenta; marks turn with their disc. Undo, Redo and the bin change the marks.',
  },
  {
    id: 'calculator',
    heading: 'Calculator',
    text: 'Type or click. Enter is =. Use the degree, minute and second keys. The D⇄DMS key shows the answer in degrees, minutes and seconds; press it again for decimal.',
  },
  {
    id: 'question-card',
    heading: 'Question card',
    text: 'Drag the title to move it. The minus button folds it.',
  },
]
