import { describe, expect, it } from 'vitest'

import { fillScreen, localizedAsset, screenFileOf, screenSpecSchema } from './screen'

const spec = {
  name: 'queue',
  purpose: 'product' as const,
  shows: 'the queue',
  html: '<h1 data-name="title">{{title}}</h1><p>{{count}}</p>',
  texts: {
    title: { 'en-US': 'Drafts to review', 'pt-BR': 'Rascunhos para revisar' },
    count: { 'en-US': '3 < 4', 'pt-BR': '3 < 4' },
  },
}

describe('screenSpecSchema', () => {
  it('requires a choice between a product interface and a title card', () => {
    expect(screenSpecSchema.safeParse({ ...spec, purpose: undefined }).success).toBe(false)
    expect(localizedAsset('card-logo.png', 'pt-BR')).toBe('card-logo--pt-br.png')
  })

  it('accepts markup whose every placeholder has its texts', () => {
    expect(screenSpecSchema.safeParse(spec).success).toBe(true)
  })

  it.each([
    ['a script', '<script>alert(1)</script><p data-name="a">{{title}}</p>'],
    ['an event handler', '<p data-name="a" onclick="x()">{{title}}</p>'],
    ['an image', '<img src="x.png"><p data-name="a">{{title}}</p>'],
    ['a remote url()', '<p data-name="a" style="background:url(http://x/y)">{{title}}</p>'],
  ])('refuses markup with %s', (_, html) => {
    const result = screenSpecSchema.safeParse({ ...spec, html, texts: { title: spec.texts.title } })

    expect(result.error?.issues[0]?.message).toMatch(/^a screen is markup and inline styles only/)
  })

  it('names a placeholder with no text and a text no placeholder uses', () => {
    const result = screenSpecSchema.safeParse({
      ...spec,
      html: '<h1 data-name="title">{{title}} {{subtitle}}</h1>',
    })

    expect(result.error?.issues.map((i) => i.message)).toEqual([
      'the markup uses {{subtitle}} with no text for it',
      'texts count are not used in the markup',
    ])
  })
})

describe('fillScreen', () => {
  it('fills each language, escaped', () => {
    const parsed = screenSpecSchema.parse(spec)

    expect(fillScreen(parsed, 'pt-BR')).toBe(
      '<h1 data-name="title">Rascunhos para revisar</h1><p>3 &#60; 4</p>',
    )
  })
})

describe('screenFileOf', () => {
  it('names the still of each language', () => {
    expect([screenFileOf('queue', 'en-US'), screenFileOf('queue', 'pt-BR')]).toEqual([
      'screen-queue.png',
      'screen-queue--pt-br.png',
    ])
  })
})

describe('localizedAsset', () => {
  it('swaps an English screen still for the Portuguese one and leaves objects alone', () => {
    expect(localizedAsset('screen-queue-after.png', 'pt-BR')).toBe('screen-queue-after--pt-br.png')
    expect(localizedAsset('screen-queue-after.png', 'en-US')).toBe('screen-queue-after.png')
    expect(localizedAsset('object-speaker.png', 'pt-BR')).toBe('object-speaker.png')
  })
})
