import { z } from 'zod'

import type { ColorRole } from './scene'

// No transform: the schema is offered to a model as a JSON Schema tool, which cannot carry one.
const hexSchema = z.string().regex(/^#[0-9a-fA-F]{6}$/, 'a colour is a hex value such as #3B82F6')

/** What the stage behind every shot is made of, drawn in CSS by the film. */
export const STAGE_TEXTURES = ['plain', 'grain', 'paper', 'waves', 'grid'] as const
export const stageTextureSchema = z.enum(STAGE_TEXTURES)
export type StageTexture = z.infer<typeof stageTextureSchema>

/**
 * The look of one product's film, as the art director reads it from the product: the accent that
 * marks what changes, an optional tint the stage leans toward, and the texture of the stage. The
 * film derives every colour role from it and keeps the accent readable on both backgrounds.
 */
export const brandSchema = z.object({
  accent: hexSchema,
  tint: hexSchema.optional(),
  texture: stageTextureSchema.default('plain'),
})
export type Brand = z.infer<typeof brandSchema>

/** The LoopScale look, for a film directed before each product had its own. */
export const DEFAULT_BRAND: Brand = { accent: '#C4E34F', texture: 'plain' }

export type Palette = Record<'dark' | 'light', Record<ColorRole, string>>

const BASE: Palette = {
  dark: {
    ink: '#E7E6E0',
    muted: '#9BA29F',
    accent: '#C4E34F',
    surface: '#111415',
    raised: '#181C1D',
    outline: '#2A3032',
  },
  light: {
    ink: '#16191A',
    muted: '#5A615F',
    accent: '#688508',
    surface: '#F4F3EF',
    raised: '#FBFAF7',
    outline: '#DCDAD3',
  },
}

type Rgb = [number, number, number]
const channel = (hex: string, i: number) => parseInt(hex.slice(i, i + 2), 16)
const rgbOf = (hex: string): Rgb => [channel(hex, 1), channel(hex, 3), channel(hex, 5)]
const byte = (c: number) =>
  Math.round(Math.min(255, Math.max(0, c)))
    .toString(16)
    .padStart(2, '0')
const hexOf = ([r, g, b]: Rgb) => `#${byte(r)}${byte(g)}${byte(b)}`.toUpperCase()
const mix = (a: string, b: string, k: number) => {
  const [x, y] = [rgbOf(a), rgbOf(b)]
  const along = (i: 0 | 1 | 2) => x[i] + (y[i] - x[i]) * k
  return hexOf([along(0), along(1), along(2)])
}

/** WCAG relative luminance. */
function luminance(hex: string): number {
  const [r, g, b] = rgbOf(hex).map((c) => {
    const s = c / 255
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4
  })
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}

/** WCAG contrast ratio of two colours, 1 to 21. */
export function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x)
  return (hi + 0.05) / (lo + 0.05)
}

/** An accent must stand out from its stage at least this much, like large text in WCAG. */
export const ACCENT_CONTRAST_MIN = 3

/** The accent moved toward white or black, as little as needed, until it reads on `surface`. */
function readable(accent: string, surface: string, toward: string): string {
  for (let k = 0; k <= 1; k += 0.05) {
    const candidate = mix(accent, toward, k)
    if (contrast(candidate, surface) >= ACCENT_CONTRAST_MIN) return candidate
  }
  return toward
}

/** Every colour role of a film in both backgrounds, from the product's brand. */
export function paletteOf(brand: Brand): Palette {
  const tinted = (mode: 'dark' | 'light', role: ColorRole, amount: number) =>
    brand.tint ? mix(BASE[mode][role], brand.tint, amount) : BASE[mode][role]
  const dark = {
    ...BASE.dark,
    surface: tinted('dark', 'surface', 0.1),
    raised: tinted('dark', 'raised', 0.08),
    outline: tinted('dark', 'outline', 0.1),
  }
  const light = {
    ...BASE.light,
    surface: tinted('light', 'surface', 0.18),
    raised: tinted('light', 'raised', 0.06),
    outline: tinted('light', 'outline', 0.15),
  }
  return {
    dark: { ...dark, accent: readable(brand.accent, dark.surface, '#FFFFFF') },
    light: { ...light, accent: readable(brand.accent, light.surface, '#000000') },
  }
}
