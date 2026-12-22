import { randomUUID } from 'node:crypto'
import { tmpdir } from 'node:os'

import { describe, expect, it } from 'vitest'

import type { VideoState } from '../../production/workflow'
import { sampleArtDirection, sampleScript } from '../../production/sample-stages'
import { buildScreens, elementsMissingInPortuguese, type DrawScreen } from './screens'
import type { RunBot } from '../../production/stages'

const ctx = { signal: new AbortController().signal }

const state = (): VideoState => ({
  request: {
    videoId: randomUUID(),
    kind: 'demo',
    productName: 'Acme Queue',
    brief: 'Show the approval queue.',
    autopilot: true,
  },
  script: sampleScript,
  artDirection: sampleArtDirection,
  decisions: [],
})

const queue = (title: string) => ({
  name: 'queue-before',
  purpose: 'product',
  shows: 'the queue with one draft waiting',
  html: '<h1 data-name="title" style="font-size: 48px">{{title}}</h1>',
  texts: { title: { 'en-US': title, 'pt-BR': `${title} (pt)` } },
})

const titleStyle = {
  background: 'rgb(18, 20, 22)',
  color: 'rgb(240, 240, 240)',
  fontFamily: 'sans-serif',
  fontSize: 28,
  fontWeight: 600,
  lineHeight: 34,
  paddingX: 0,
  paddingY: 0,
}

describe('buildScreens', () => {
  it('keeps a wordmark out of the product footage in both languages', async () => {
    const files: string[] = []
    const run: RunBot = async ({ schema }) =>
      schema.parse({
        screens: [{ ...queue('Acme'), name: 'logo', purpose: 'card' }],
      })
    const drawScreen: DrawScreen = async (_spec, _ratio, _background, output) => {
      files.push(output.split('/').pop() ?? '')
      return { elements: {}, styles: {}, problems: [] }
    }
    const built = await buildScreens({ run, drawScreen, videoDir: tmpdir() }, state(), ctx)
    expect(built.screens[0].file).toBe('card-logo.png')
    expect(files).toEqual(['card-logo.png', 'card-logo--pt-br.png'])
  })

  it('draws each screen in both languages and returns where its elements land', async () => {
    const drawn: [string, string][] = []
    const run: RunBot = async (input) =>
      input.schema.parse({ screens: [queue('Drafts to review')] })
    const draw: DrawScreen = async (screen, _ratio, _background, output) => {
      drawn.push([screen.html, output.split('/').pop() ?? ''])
      return {
        elements: { title: { x: 200, y: 180, width: 600, height: 60 } },
        styles: { title: titleStyle },
        problems: [],
      }
    }

    const built = await buildScreens({ run, drawScreen: draw, videoDir: tmpdir() }, state(), ctx)

    expect(drawn).toEqual([
      [
        '<h1 data-name="title" style="font-size: 48px">Drafts to review</h1>',
        'screen-queue-before.png',
      ],
      [
        '<h1 data-name="title" style="font-size: 48px">Drafts to review (pt)</h1>',
        'screen-queue-before--pt-br.png',
      ],
    ])
    expect(built.screens).toEqual([
      {
        name: 'queue-before',
        shows: 'the queue with one draft waiting',
        file: 'screen-queue-before.png',
        box: { x: 220, y: 189, width: 1480, height: 740 },
        elements: { title: { x: 200, y: 180, width: 600, height: 60 } },
        portugueseElements: { title: { x: 200, y: 180, width: 600, height: 60 } },
        styles: { title: titleStyle },
        texts: { title: { 'en-US': 'Drafts to review', 'pt-BR': 'Drafts to review (pt)' } },
      },
    ])
  })

  it('keeps the scrolling lists of a screen, with how tall their rows run in each language', async () => {
    const run: RunBot = async (input) =>
      input.schema.parse({ screens: [queue('Drafts to review')] })
    const draw: DrawScreen = async (_screen, _ratio, _background, output) => ({
      elements: { title: { x: 200, y: 180, width: 600, height: 60 } },
      styles: {},
      scrolls: {
        drafts: {
          file: output.replace(/\.png$/, '--scroll-drafts.png'),
          contentHeight: output.endsWith('--pt-br.png') ? 520 : 480,
        },
      },
      problems: [],
    })

    const built = await buildScreens({ run, drawScreen: draw, videoDir: tmpdir() }, state(), ctx)

    expect('screens' in built ? built.screens[0]?.scrolls : undefined).toEqual({
      drafts: { contentHeight: 480, portugueseContentHeight: 520 },
    })
  })

  it("draws the screens in the product's colours", async () => {
    const brands: unknown[] = []
    const run: RunBot = async (input) =>
      input.schema.parse({ screens: [queue('Drafts to review')] })
    const draw: DrawScreen = async (_screen, _ratio, _background, _output, brand) => {
      brands.push(brand)
      return {
        elements: { title: { x: 200, y: 180, width: 600, height: 60 } },
        styles: {},
        problems: [],
      }
    }

    await buildScreens({ run, drawScreen: draw, videoDir: tmpdir() }, state(), ctx)

    expect(brands).toEqual([sampleArtDirection.brand, sampleArtDirection.brand])
  })

  it('gives the builder its screens back with what the drawing measured, once', async () => {
    const messages: string[] = []
    const run: RunBot = async (input) => {
      messages.push(input.message)
      return input.schema.parse({ screens: [queue(messages.length === 1 ? 'Too long' : 'Short')] })
    }
    const draw: DrawScreen = async (screen) => ({
      elements: {},
      styles: {},
      problems: screen.html.includes('Too long') ? ['the content spills out of its box'] : [],
    })

    await buildScreens({ run, drawScreen: draw, videoDir: tmpdir() }, state(), ctx)

    expect(messages).toHaveLength(2)
    expect(messages[1]).toContain('queue-before: the content spills out of its box')
    expect(messages[1]).toContain('queue-before: in Portuguese, the content spills out of its box')
  })
})

describe('elementsMissingInPortuguese', () => {
  const box = (x: number, width: number) => ({ x, y: 600, width, height: 64 })

  it('lets an element move or grow with its Portuguese text, since each film aims at its own boxes', () => {
    const english = { approve: box(300, 160), 'send-back': box(480, 180) }
    const portuguese = { approve: box(300, 160), 'send-back': box(480, 240) }

    expect(elementsMissingInPortuguese(english, portuguese)).toEqual([])
  })

  it('names an element that only one language draws', () => {
    expect(elementsMissingInPortuguese({ total: box(10, 100) }, {})).toEqual([
      '"total" is drawn in English but not in Portuguese; name the same elements in both',
    ])
  })
})
