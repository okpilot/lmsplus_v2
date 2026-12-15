import type { ColourName } from './colour-light'

const DANGER = 'oklch(0.78 0.12 25)'
// Lighter than DANGER so the destructive/20 tint passes 4.5:1 over muted and accent.
const DESTRUCTIVE = 'oklch(0.88 0.08 25)'

// Dark theme. Same names as light; surfaces lift per level.
export const DARK: Record<ColourName, string> = {
  background: 'oklch(0.2 0.012 260)',
  foreground: 'oklch(0.88 0.006 260)',
  card: 'oklch(0.24 0.013 260)',
  'card-foreground': 'oklch(0.88 0.006 260)',
  popover: 'oklch(0.26 0.013 260)',
  'popover-foreground': 'oklch(0.88 0.006 260)',
  overlay: 'oklch(0.28 0.013 260)',
  'overlay-foreground': 'oklch(0.88 0.006 260)',
  // muted, secondary, accent: neutral fill above every surface (hover, skeleton)
  muted: 'oklch(0.31 0.013 260)',
  'muted-foreground': 'oklch(0.72 0.015 260)',
  secondary: 'oklch(0.31 0.013 260)',
  'secondary-foreground': 'oklch(0.88 0.006 260)',
  accent: 'oklch(0.31 0.013 260)',
  'accent-foreground': 'oklch(0.88 0.006 260)',
  border: 'oklch(0.95 0.019 260 / 10%)',
  input: 'oklch(0.64 0.019 260)',
  ring: 'oklch(0.78 0.12 258)',
  primary: 'oklch(0.55 0.19 258)',
  'primary-foreground': 'oklch(0.99 0 0)',
  'primary-text': 'oklch(0.78 0.12 258)',
  success: 'oklch(0.8 0.11 155)',
  'success-soft': 'oklch(0.29 0.04 150)',
  'success-solid': 'oklch(0.7 0.12 150)',
  'success-foreground': 'oklch(0.2 0.01 150)',
  danger: DANGER,
  'danger-soft': 'oklch(0.29 0.04 25)',
  'danger-solid': 'oklch(0.68 0.13 25)',
  'danger-foreground': 'oklch(0.2 0.01 25)',
  caution: 'oklch(0.82 0.11 95)',
  'caution-soft': 'oklch(0.29 0.04 95)',
  'caution-solid': 'oklch(0.8 0.12 95)',
  'caution-foreground': 'oklch(0.2 0.01 95)',
  info: 'oklch(0.82 0.09 195)',
  'info-soft': 'oklch(0.29 0.04 195)',
  'info-solid': 'oklch(0.7 0.1 195)',
  'info-foreground': 'oklch(0.2 0.01 195)',
  // destructive is lighter than danger so the /20 tint passes over muted and accent; foreground is the dark text colour on it
  destructive: DESTRUCTIVE,
  'destructive-foreground': 'oklch(0.2 0.01 25)',
  // search match fill under foreground text (kit/highlight)
  highlight: 'oklch(0.42 0.09 95)',
  data: 'oklch(0.6 0.019 260)',
  'data-strong': 'oklch(0.88 0.008 260)',
  'data-goal': 'oklch(0.7 0.12 150)',
  'series-1': 'oklch(0.88 0.008 260)',
  'series-2': 'oklch(0.7 0.15 258)',
  'series-3': 'oklch(0.72 0.019 260)',
  'series-4': 'oklch(0.6 0.019 260)',
  'ink-red': 'oklch(0.62 0.23 27)',
  'ink-blue': 'oklch(0.54 0.23 262)',
  'ink-green': 'oklch(0.57 0.18 150)',
  'ink-black': 'oklch(0.2 0.012 255)',
  'ink-magenta': 'oklch(0.6 0.244 359)',
  // Chart tools (protractor, dividers): constant in both themes, like the ink.
  'tool-handle': 'oklch(0.577 0.245 27.325)',
  'tool-plastic': 'oklch(1 0 0)',
  'tool-steel': 'oklch(0.82 0.01 255)',
}
