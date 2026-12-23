import { describe, expect, it } from 'vitest'
import { z } from 'zod'

import { ACCENT_CONTRAST_MIN, brandSchema, contrast, DEFAULT_BRAND, paletteOf } from './brand'
import { artDirectionSchema } from './video'

describe('paletteOf', () => {
  it('keeps the LoopScale palette for the default brand', () => {
    const palette = paletteOf(DEFAULT_BRAND)
    expect(palette.dark.accent).toBe('#C4E34F')
    expect(palette.dark.surface).toBe('#111415')
    expect(palette.light.surface).toBe('#F4F3EF')
  })

  it("uses the product's accent where it already reads on the stage", () => {
    const palette = paletteOf(brandSchema.parse({ accent: '#f59e0b' }))
    expect(palette.dark.accent).toBe('#F59E0B')
  })

  it('darkens an accent too pale for a light stage until it reads', () => {
    const palette = paletteOf(brandSchema.parse({ accent: '#FDE68A' }))
    expect(contrast(palette.light.accent, palette.light.surface)).toBeGreaterThanOrEqual(
      ACCENT_CONTRAST_MIN,
    )
    expect(palette.light.accent).not.toBe('#FDE68A')
  })

  it('lightens an accent too dark for a dark stage until it reads', () => {
    const palette = paletteOf(brandSchema.parse({ accent: '#1E3A8A' }))
    expect(contrast(palette.dark.accent, palette.dark.surface)).toBeGreaterThanOrEqual(
      ACCENT_CONTRAST_MIN,
    )
  })

  it('leans the stage toward the tint without losing the text on it', () => {
    const palette = paletteOf(brandSchema.parse({ accent: '#7C3AED', tint: '#A78BFA' }))
    expect(palette.light.surface).not.toBe('#F4F3EF')
    expect(contrast(palette.light.ink, palette.light.surface)).toBeGreaterThanOrEqual(7)
    expect(contrast(palette.dark.ink, palette.dark.surface)).toBeGreaterThanOrEqual(7)
  })
})

describe('brandSchema', () => {
  it('refuses a colour that is not a hex value', () => {
    expect(brandSchema.safeParse({ accent: 'blue' }).success).toBe(false)
  })
})

describe('the art direction a bot submits', () => {
  it('can be offered to a model as a JSON Schema tool', () => {
    expect(() => z.toJSONSchema(artDirectionSchema)).not.toThrow()
  })
})
