import { randomUUID } from 'node:crypto'
import { tmpdir } from 'node:os'

import { describe, expect, it } from 'vitest'

import type { VideoState } from '../pipeline/make-video'
import { sampleArtDirection, sampleScript } from '../pipeline/sample-stages'
import { buildScreens, elementsThatMove, type DrawScreen } from './screens'
import type { RunBot } from './stages'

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
  shows: 'the queue with one draft waiting',
  html: '<h1 data-name="title" style="font-size: 48px">{{title}}</h1>',
  texts: { title: { 'en-US': title, 'pt-BR': `${title} (pt)` } },
})

describe('buildScreens', () => {
  it('draws each screen in both languages and returns where its elements land', async () => {
    const drawn: [string, string][] = []
    const run: RunBot = async (input) =>
      input.schema.parse({ screens: [queue('Drafts to review')] })
    const draw: DrawScreen = async (screen, _ratio, _background, output) => {
      drawn.push([screen.html, output.split('/').pop() ?? ''])
      return { elements: { title: { x: 200, y: 180, width: 600, height: 60 } }, problems: [] }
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
        texts: { title: { 'en-US': 'Drafts to review', 'pt-BR': 'Drafts to review (pt)' } },
      },
    ])
  })

  it("draws the screens in the product's colours", async () => {
    const brands: unknown[] = []
    const run: RunBot = async (input) =>
      input.schema.parse({ screens: [queue('Drafts to review')] })
    const draw: DrawScreen = async (_screen, _ratio, _background, _output, brand) => {
      brands.push(brand)
      return { elements: { title: { x: 200, y: 180, width: 600, height: 60 } }, problems: [] }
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
      problems: screen.html.includes('Too long') ? ['the content spills out of its box'] : [],
    })

    await buildScreens({ run, drawScreen: draw, videoDir: tmpdir() }, state(), ctx)

    expect(messages).toHaveLength(2)
    expect(messages[1]).toContain('queue-before: the content spills out of its box')
    expect(messages[1]).toContain('queue-before: in Portuguese, the content spills out of its box')
  })
})

describe('elementsThatMove', () => {
  const box = (x: number, width: number) => ({ x, y: 600, width, height: 64 })

  it('names an element the Portuguese text moves or resizes, so the camera and the cursor miss it', () => {
    const english = { approve: box(300, 160), 'send-back': box(480, 180), title: box(200, 900) }
    const portuguese = { approve: box(300, 160), 'send-back': box(480, 150), title: box(201, 900) }

    expect(elementsThatMove(english, portuguese)).toEqual([
      '"send-back" is at x 480, 180 px wide in English and x 480, 150 px wide in Portuguese; give it a fixed size and place, so both languages put it in the same spot',
    ])
  })

  it('names an element that only one language draws', () => {
    expect(elementsThatMove({ total: box(10, 100) }, {})).toEqual([
      '"total" is drawn in English but not in Portuguese; name the same elements in both',
    ])
  })
})
