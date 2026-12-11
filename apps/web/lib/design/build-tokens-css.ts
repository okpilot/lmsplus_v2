import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { ALPHA_COLOURS, COLOURS, type ColourName } from './colour'
import { rem } from './fluid'
import {
  BREAKPOINTS,
  CONTAINERS,
  CONTROL_HEIGHT,
  DESKTOP_FROM,
  DURATIONS,
  EASING,
  ELEVATION,
  FIXED_SPACING,
  FONT_WEIGHTS,
  ICON_SIZES,
  ICON_SPACING_KEYS,
  LAYOUT,
  LEADING,
  OPACITY,
  RADIUS,
  RADIUS_KEYS,
  SCRIM,
  SIZES,
  SPACING,
  SPACING_ROLES,
  STATE,
  STROKE,
  spacingValue,
  TRACKING,
  TYPE_DESKTOP,
  TYPE_ROLES,
  typeSize,
  WIDTHS,
  Z_INDEX,
} from './scale'

/**
 * Every stock colour hue (`--color-<hue>-50`) in Tailwind's theme.css.
 * @public
 */
export function stockColourHues(themeCss: string): string[] {
  return [...new Set([...themeCss.matchAll(/--color-([a-z]+)-50\s*:/g)].map((m) => m[1] as string))]
}

const STOCK_HUES = stockColourHues(
  readFileSync(createRequire(import.meta.url).resolve('tailwindcss/theme.css'), 'utf8'),
)

type Decl = readonly [name: string, value: string | number]

const block = (selector: string, decls: Decl[], indent = ''): string[] => [
  `${indent}${selector} {`,
  ...decls.map(([n, v]) => `${indent}  ${n}: ${v};`),
  `${indent}}`,
]

const colourDecls = (theme: 'light' | 'dark'): Decl[] =>
  (Object.keys(COLOURS.light) as ColourName[]).map((n) => [`--${n}`, COLOURS[theme][n]])

const shadow = (e: (typeof ELEVATION)[keyof typeof ELEVATION], a: number) =>
  `0 ${e.y}px ${e.blur}px oklch(0 0 0 / ${a}%)`

const elevationDecls = (theme: 'light' | 'dark'): Decl[] => [
  ['--elevation-raised', shadow(ELEVATION.raised, ELEVATION.raised[theme])],
  ['--elevation-overlay', shadow(ELEVATION.overlay, ELEVATION.overlay[theme])],
  ['--scrim', `oklch(0 0 0 / ${SCRIM[theme]}%)`],
]

const alphaDecls = (theme: 'light' | 'dark'): Decl[] =>
  Object.entries(ALPHA_COLOURS).map(([k, v]): Decl => {
    const { base, pct } = v[theme]
    return [`--${k}`, `color-mix(in oklab, var(--${base}) ${pct}%, transparent)`]
  })

const spacingDecls = (): Decl[] => {
  const out: Decl[] = []
  for (const [name, range] of Object.entries(SPACING))
    out.push([`--spacing-${name}`, spacingValue(range)])
  for (const [name, v] of Object.entries(FIXED_SPACING)) out.push([`--spacing-${name}`, v])
  for (const [i, px] of Object.values(ICON_SIZES).entries())
    out.push([`--spacing-${ICON_SPACING_KEYS[i]}`, rem(px)])
  for (const [name, px] of Object.entries(SPACING_ROLES)) out.push([`--spacing-${name}`, rem(px)])
  for (const [name, v] of Object.entries(SIZES)) out.push([`--spacing-${name}`, v])
  for (const [name, v] of Object.entries(CONTAINERS)) out.push([`--container-${name}`, v])
  for (const [name, v] of Object.entries(LAYOUT)) out.push([`--${name}`, v])
  return out
}

const widthDecls = (): Decl[] => {
  const out: Decl[] = []
  for (const [k, v] of Object.entries(WIDTHS.ring)) out.push([`--ring-width-${k}`, v])
  for (const [k, v] of Object.entries(WIDTHS.ringOffset)) out.push([`--ring-offset-width-${k}`, v])
  for (const [k, v] of Object.entries(WIDTHS.outline)) out.push([`--outline-width-${k}`, v])
  for (const [k, v] of Object.entries(WIDTHS.outlineOffset)) out.push([`--outline-offset-${k}`, v])
  for (const [k, v] of Object.entries(WIDTHS.border)) out.push([`--border-width-${k}`, v])
  for (const [k, v] of Object.entries(OPACITY)) out.push([`--opacity-${k}`, v])
  for (const [k, v] of Object.entries(STROKE)) out.push([`--stroke-width-${k}`, v])
  out.push(['--breakpoint-*', 'initial'])
  for (const [k, v] of Object.entries(BREAKPOINTS)) out.push([`--breakpoint-${k}`, v])
  return out
}

function themeDecls(): Decl[] {
  const out: Decl[] = [['--text-*', 'initial']]
  for (const [role, r] of Object.entries(TYPE_ROLES)) {
    out.push([`--text-${role}`, typeSize(r)])
    out.push([`--text-${role}--line-height`, r.lineHeight])
    out.push([`--text-${role}--letter-spacing`, `${r.tracking}em`])
    out.push([`--text-${role}--font-weight`, r.weight])
  }
  out.push(['--tracking-*', 'initial'], ['--font-weight-*', 'initial'])
  for (const [k, v] of Object.entries(TRACKING)) out.push([`--tracking-${k}`, v])
  for (const [k, v] of Object.entries(FONT_WEIGHTS)) out.push([`--font-weight-${k}`, v])
  for (const [k, v] of Object.entries(LEADING)) out.push([`--leading-${k}`, v])
  out.push(...spacingDecls())
  out.push(...widthDecls())
  out.push(['--radius-*', 'initial'])
  for (const k of RADIUS_KEYS) out.push([`--radius-${k}`, RADIUS[k]])
  for (const [name, z] of Object.entries(Z_INDEX)) out.push([`--z-index-${name}`, z])
  for (const [name, ms] of Object.entries(DURATIONS))
    out.push([`--transition-duration-${name}`, `${ms}ms`])
  for (const [name, v] of Object.entries(EASING)) out.push([`--ease-${name}`, v])
  out.push(['--default-transition-duration', 'var(--transition-duration-fast)'])
  out.push(['--default-transition-timing-function', 'var(--ease-standard)'])
  return out
}

const desktopDecls = (): Decl[] => [
  ['--control-h', CONTROL_HEIGHT.desktop],
  ...Object.entries(TYPE_DESKTOP).map(([r, px]): Decl => [`--text-${r}`, rem(px)]),
]

/** The whole of apps/web/app/tokens.css. Deterministic for a given Tailwind theme (STOCK_HUES is read from it at import). */
export function buildTokensCss(): string {
  const names = Object.keys(COLOURS.light) as ColourName[]
  const root: Decl[] = [
    ...colourDecls('light'),
    ...alphaDecls('light'),
    ...elevationDecls('light'),
    ['--radius', RADIUS.base],
    ['--control-h', CONTROL_HEIGHT.phone],
    ['--state-hover', STATE.hover],
    ['--state-pressed', STATE.pressed],
  ]
  const lines = [
    '/* Generated by apps/web/scripts/gen-tokens-css.ts from apps/web/lib/design — do not edit. */',
    ...block(':root', root),
    ...block('.dark', [...colourDecls('dark'), ...alphaDecls('dark'), ...elevationDecls('dark')]),
    `@media (width >= ${DESKTOP_FROM}) {`,
    ...block(':root', desktopDecls(), '  '),
    '}',
    ...block('@theme inline', [
      ...STOCK_HUES.map((h): Decl => [`--color-${h}-*`, 'initial']),
      ['--shadow-*', 'initial'],
      ['--inset-shadow-*', 'initial'],
      ['--drop-shadow-*', 'initial'],
      ['--text-shadow-*', 'initial'],
      ...names.map((n): Decl => [`--color-${n}`, `var(--${n})`]),
      ...Object.keys(ALPHA_COLOURS).map((n): Decl => [`--color-${n}`, `var(--${n})`]),
      ['--color-scrim', 'var(--scrim)'],
      ['--shadow-raised', 'var(--elevation-raised)'],
      ['--shadow-overlay', 'var(--elevation-overlay)'],
    ]),
    ...block('@theme', themeDecls()),
    ...block('@utility text-overline', [['text-transform', 'uppercase']]),
  ]
  return `${lines.join('\n')}\n`
}
