import { describe, expect, it } from 'vitest'

import { formatOf, isCarousel, methodOf, narrationOf, videoOrderSchema } from './video'

const order = { productName: 'Acme Queue', brief: 'Launch the approval queue.' }

describe('ordering a carousel', () => {
  it('accepts a carousel in 4:5 or 1:1', () => {
    expect(
      videoOrderSchema.safeParse({ ...order, kind: 'carousel', format: 'portrait' }).success,
    ).toBe(true)
    expect(
      videoOrderSchema.safeParse({ ...order, kind: 'carousel', format: 'square' }).success,
    ).toBe(true)
  })

  it('makes a carousel 4:5 by the film author when the order says neither', () => {
    const carousel = videoOrderSchema.parse({ ...order, kind: 'carousel' })

    expect(formatOf(carousel)).toBe('portrait')
    expect(methodOf(carousel)).toBe('author')
    expect(isCarousel(carousel)).toBe(true)
  })

  it('writes a carousel for reading, with no narrator, whatever the order says', () => {
    const carousel = videoOrderSchema.parse({ ...order, kind: 'carousel', narration: 'voice' })

    expect(narrationOf(carousel)).toBe('none')
  })

  it('refuses a carousel in a film format', () => {
    const parsed = videoOrderSchema.safeParse({ ...order, kind: 'carousel', format: 'landscape' })

    expect(parsed.error?.issues[0]?.message).toMatch(/carousel is portrait or square/)
  })

  it('refuses a film in a carousel format', () => {
    const parsed = videoOrderSchema.safeParse({ ...order, kind: 'launch', format: 'square' })

    expect(parsed.error?.issues[0]?.message).toMatch(/film is landscape or vertical/)
  })

  it('refuses a carousel made by the storyboard crew', () => {
    const parsed = videoOrderSchema.safeParse({ ...order, kind: 'carousel', method: 'storyboard' })

    expect(parsed.error?.issues[0]?.message).toMatch(/only the film author makes a carousel/)
  })

  it('keeps a film landscape and storyboarded when the order says neither', () => {
    const film = videoOrderSchema.parse({ ...order, kind: 'launch' })

    expect([formatOf(film), methodOf(film), isCarousel(film)]).toEqual([
      'landscape',
      'storyboard',
      false,
    ])
  })
})
