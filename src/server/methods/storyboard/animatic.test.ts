import { randomUUID } from 'node:crypto'
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { describe, expect, it } from 'vitest'

import type { Scene } from '../../../shared/scene'
import type { VideoState } from '../../production/workflow'
import {
  sampleArtDirection,
  sampleBrief,
  sampleNarration,
  sampleScript,
} from '../../production/sample-stages'
import {
  buildAnimatic,
  motionSchema,
  translationSchema,
  UNVOICED_MOTION,
  withLockedLines,
  withTexts,
  type SheetOf,
} from './animatic'
import { CLOSE_UP_FRAMING, GATE_CRITERIA } from '../../studio/team/team'
import type { RunBot } from '../../production/stages'

const ctx = { signal: new AbortController().signal }

const label = (text: string, at: number) => ({
  kind: 'label' as const,
  text,
  x: 120,
  y: 540,
  size: 96,
  at,
})

const issues = (result: { success: boolean; error?: { issues: { message: string }[] } }) =>
  result.success ? [] : (result.error?.issues ?? []).map((issue) => issue.message)

describe('motionSchema', () => {
  const schema = motionSchema([2, 3], ['object-speaker.png'], '16:9')

  it('takes scenes that are in on time, inside the frame, with stills of the video', () => {
    const scenes = [
      { primitives: [label('Hi', 0.2)] },
      {
        primitives: [
          {
            kind: 'image',
            asset: 'object-speaker.png',
            x: 1100,
            y: 100,
            width: 620,
            height: 700,
            at: 0.1,
          },
        ],
      },
    ]
    expect(issues(schema.safeParse({ scenes }))).toEqual([])
  })

  it('sends back a move that ends after the shortest chapter, a still the video lacks and a line off frame', () => {
    const scenes = [
      { primitives: [{ ...label('Typed', 0.5), kind: 'typing', duration: 1.8 }] },
      {
        primitives: [
          { kind: 'image', asset: 'photo.png', x: 100, y: 100, width: 600, height: 600, at: 0 },
          { ...label('Off', 0.1), x: 2100 },
        ],
      },
    ]
    expect(issues(schema.safeParse({ scenes }))).toEqual([
      'scene 0 primitive 0 still moves at 2.30 s, but the chapter can be as short as 2.30 s; everything must be in by 2.00 s',
      'scene 1 primitive 0 shows "photo.png", which is not a still of this video; use one of object-speaker.png',
      'scene 1 primitive 1 starts at (2100, 540), outside the 1920 x 1080 frame',
    ])
  })

  it('sends back text too small to read in the film', () => {
    const scenes = [
      { primitives: [{ ...label('Fine print', 0), size: 24 }] },
      { primitives: [label('Hi', 0)] },
    ]
    expect(issues(schema.safeParse({ scenes }))).toEqual([
      'scene 0 primitive 0 sets "Fine print" at 24 px, too small to read; text in a 16:9 film is at least 32 px',
    ])
  })

  it('reads a line by the size it shows once the camera has moved in on it', () => {
    const scenes = [
      {
        camera: [{ at: 0, duration: 0.8, zoom: 2, x: 960, y: 540 }],
        primitives: [
          { ...label('Typed into a field', 1), kind: 'typing', size: 20, duration: 0.6 },
        ],
      },
      { primitives: [label('Hi', 0)] },
    ]
    expect(issues(schema.safeParse({ scenes }))).toEqual([])
  })

  it('still sends back a line too small for the zoom it is seen at', () => {
    const scenes = [
      {
        camera: [{ at: 0, duration: 0.8, zoom: 1.2, x: 960, y: 540 }],
        primitives: [
          { ...label('Typed into a field', 1), kind: 'typing', size: 20, duration: 0.6 },
        ],
      },
      { primitives: [label('Hi', 0)] },
    ]
    expect(issues(schema.safeParse({ scenes }))).toEqual([
      'scene 0 primitive 0 sets "Typed into a field" at 20 px, seen at 24 px with the camera at 1.2x, too small to read; text in a 16:9 film is at least 32 px as seen',
    ])
  })

  it('holds text in a vertical film to a larger floor, for the phone', () => {
    const vertical = motionSchema([2], [], '9:16')
    const scenes = [{ primitives: [{ ...label('Small', 0), size: 40 }] }]
    expect(issues(vertical.safeParse({ scenes }))).toEqual([
      'scene 0 primitive 0 sets "Small" at 40 px, too small to read; text in a 9:16 film is at least 44 px',
    ])
  })

  it('wants one scene per shot', () => {
    expect(issues(schema.safeParse({ scenes: [{ primitives: [label('Hi', 0)] }] }))).toEqual([
      'the film has 2 shots; give exactly one scene per shot',
    ])
  })
})

describe('translation', () => {
  const scenes: Scene[] = [
    {
      background: 'dark',
      primitives: [
        { kind: 'panel', x: 100, y: 100, width: 800, height: 400, radius: 32, at: 0 },
        { ...label('One queue', 0.2), font: 'sans', weight: 600, color: 'ink', align: 'start' },
        { ...label('Every owner', 0.5), font: 'sans', weight: 400, color: 'muted', align: 'start' },
      ],
    },
  ]

  it('replaces the texts in order and leaves the rest of the scene alone', () => {
    const [scene] = withTexts(scenes, [['Uma fila', 'Cada responsável']])
    expect(scene?.primitives.map((p) => ('text' in p ? p.text : p.kind))).toEqual([
      'panel',
      'Uma fila',
      'Cada responsável',
    ])
  })

  it("sets the script's own Portuguese line where a text repeats the shot's English line", () => {
    const lines = [{ 'en-US': 'Every owner', 'pt-BR': 'Cada dono, uma fila' }]

    const [scene] = withLockedLines(
      scenes,
      withTexts(scenes, [['Uma fila', 'Cada responsável']]),
      lines,
    )

    expect(scene?.primitives.map((p) => ('text' in p ? p.text : p.kind))).toEqual([
      'panel',
      'Uma fila',
      'Cada dono, uma fila',
    ])
  })

  it('sends back a translation with a text missing', () => {
    expect(issues(translationSchema(scenes).safeParse({ texts: [['Uma fila']] }))).toEqual([
      'scene 0 has 2 texts, not 1',
    ])
  })
})

describe('translationSchema with screen texts', () => {
  const paragraph = {
    'en-US':
      'Tally tracks time for small design agencies. Our new feature turns hours into an invoice.',
    'pt-BR':
      'O Tally mede o tempo de pequenas agências de design. A nova função transforma horas em fatura.',
  }
  const typed: Scene[] = [
    {
      background: 'dark',
      primitives: [
        {
          kind: 'typing',
          text: 'Tally tracks time for small design agencies.',
          x: 200,
          y: 300,
          size: 48,
          font: 'sans',
          weight: 400,
          color: 'ink',
          align: 'start',
          at: 0,
          duration: 1.5,
        },
        {
          kind: 'label',
          text: 'Start',
          x: 200,
          y: 600,
          size: 40,
          font: 'sans',
          weight: 400,
          color: 'ink',
          align: 'start',
          at: 0,
        },
      ],
    },
  ]

  it("refuses a typed line that words the screen's paragraph another way", () => {
    const result = translationSchema(typed, [paragraph]).safeParse({
      texts: [['O Tally registra horas de pequenas agências de design.', 'Começar']],
    })

    expect(result.error?.issues[0]?.message).toBe(
      `scene 0 text 0 repeats words a screen shows; use the screen's Portuguese for the same piece: "${paragraph['pt-BR']}"`,
    )
  })

  it("accepts the screen's own words, and leaves short common words free", () => {
    const result = translationSchema(typed, [paragraph]).safeParse({
      texts: [['O Tally mede o tempo de pequenas agências de design.', 'Começar']],
    })

    expect(result.success).toBe(true)
  })
})

describe('motionSchema camera', () => {
  it('refuses a camera move that is still moving when the shortest chapter ends', () => {
    const result = motionSchema([3], [], '16:9').safeParse({
      scenes: [
        {
          camera: [{ at: 2, duration: 1.5, zoom: 2, x: 960, y: 540 }],
          primitives: [{ kind: 'label', text: 'Approve', x: 200, y: 400, size: 48, at: 0 }],
        },
      ],
    })

    expect(result.error?.issues[0]?.message).toBe(
      'scene 0 camera move 0 still moves at 3.50 s; it must settle by 3.00 s',
    )
  })
})

describe('motionSchema framed camera', () => {
  const screens = [
    {
      asset: 'screen-queue.png',
      box: { x: 120, y: 120, width: 1680, height: 840 },
      elements: { approve: { x: 900, y: 500, width: 200, height: 40 } },
    },
  ]
  const image = {
    kind: 'image' as const,
    asset: 'screen-queue.png',
    x: 120,
    y: 120,
    width: 1680,
    height: 840,
    at: 0,
  }

  it('sends back a framed move naming an element no placed screen has', () => {
    const result = motionSchema([3], ['screen-queue.png'], '16:9', screens).safeParse({
      scenes: [{ camera: [{ at: 0.5, duration: 1, frame: ['publish'] }], primitives: [image] }],
    })

    expect(issues(result)).toContain(
      'scene 0 camera move 0 frames "publish", which no screen placed in the scene names; frame elements listed under that screen\'s "elements"',
    )
  })

  it('sends back a panel laid over a product screen', () => {
    const mask = { kind: 'panel' as const, x: 400, y: 600, width: 600, height: 80, at: 0, leave: 1 }
    const result = motionSchema([3], ['screen-queue.png'], '16:9', screens).safeParse({
      scenes: [{ primitives: [image, mask] }],
    })

    expect(issues(result)).toContain(
      'scene 0 primitive 1 lays a panel over the screen "screen-queue.png"; a panel never hides or fakes part of a product screen. To show the screen change, place the still of the state that shows it in the same box at the instant of the change',
    )
  })

  it('takes a framed move with no zoom or point of its own', () => {
    const result = motionSchema([3], ['screen-queue.png'], '16:9', screens).safeParse({
      scenes: [{ camera: [{ at: 0.5, duration: 1, frame: ['approve'] }], primitives: [image] }],
    })

    expect(issues(result)).toEqual([])
  })
})

describe('buildAnimatic', () => {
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
    narrations: [sampleNarration('pt-BR'), sampleNarration('en-US')],
    decisions: [],
  })

  it('plans the film of each language from one set of scenes, with its contact sheet', async () => {
    const asked: string[] = []
    const run: RunBot = async (input) => {
      asked.push(input.submitWith)
      if (input.submitWith === 'submit_scenes')
        return input.schema.parse({
          scenes: sampleScript.beats.map((beat) => ({ primitives: [label(beat.beat, 0.2)] })),
        })
      return input.schema.parse({ texts: sampleScript.beats.map((beat) => [`pt ${beat.beat}`]) })
    }
    const measured: string[] = []
    const sheetOf: SheetOf = async (dir, timeline) => {
      measured.push(dir)
      return {
        productSeconds: timeline.chapters.map(() => 0),
        stills: timeline.chapters.map((chapter, i) => ({
          chapter: i,
          title: chapter.title,
          at: chapter.mark,
          file: join(dir, `still-${i + 1}.jpg`),
          product: false,
        })),
        problems: [],
      }
    }
    const videoDir = await mkdtemp(join(tmpdir(), 'loopreel-animatic-'))
    const video = state()
    const animatic = await buildAnimatic({ run, videoDir, sheetOf }, video, ctx)

    expect(asked).toEqual(['submit_scenes', 'submit_texts'])
    expect(measured).toHaveLength(2)
    expect(animatic.ratio).toBe('16:9')
    expect(animatic.films.map((film) => film.language)).toEqual(['pt-BR', 'en-US'])
    const [pt, en] = animatic.films
    expect(pt?.scenes[0]?.primitives[0]).toMatchObject({ text: 'pt hook' })
    expect(en?.scenes[0]?.primitives[0]).toMatchObject({ text: 'hook' })
    expect(en?.timeline.chapters).toHaveLength(sampleScript.beats.length)
    expect(pt?.sheet.stills[0]?.file).toBe('film-pt-BR/still-1.jpg')
    const page = await readFile(
      join(videoDir, video.request.videoId, 'film-pt-BR', 'index.html'),
      'utf8',
    )
    expect(page).toContain('pt hook')
  })

  it('has the motion designer set each line as words on screen when the film has no narrator', async () => {
    const tasks: { task: string; message: string }[] = []
    const run: RunBot = async (input) => {
      if (input.submitWith !== 'submit_scenes')
        return input.schema.parse({ texts: sampleScript.beats.map((beat) => [`pt ${beat.beat}`]) })
      tasks.push({ task: input.task, message: input.message })
      return input.schema.parse({
        scenes: sampleScript.beats.map((beat) => ({ primitives: [label(beat.beat, 0.2)] })),
      })
    }
    const sheetOf: SheetOf = async () => ({ stills: [], problems: [] })
    const videoDir = await mkdtemp(join(tmpdir(), 'loopreel-animatic-'))
    const base = state()

    await buildAnimatic(
      { run, videoDir, sheetOf },
      { ...base, request: { ...base.request, narration: 'none' } },
      ctx,
    )

    expect(tasks[0]?.task).toContain(UNVOICED_MOTION)
    expect(tasks[0]?.task).toContain(GATE_CRITERIA['approve-storyboard'])
    expect(tasks[0]?.message).toContain(`"words": "${sampleScript.beats[0]?.voiceover['en-US']}"`)
    expect(tasks[0]?.message).not.toContain('"voiceover"')
  })

  it('tells the motion designer when the words of a shot leave for its close-up', async () => {
    const messages: string[] = []
    const run: RunBot = async (input) => {
      if (input.submitWith !== 'submit_scenes')
        return input.schema.parse({ texts: sampleScript.beats.map((beat) => [`pt ${beat.beat}`]) })
      messages.push(input.message)
      return input.schema.parse({
        scenes: sampleScript.beats.map((beat) => ({ primitives: [label(beat.beat, 0.2)] })),
      })
    }
    const sheetOf: SheetOf = async () => ({ stills: [], problems: [] })
    const videoDir = await mkdtemp(join(tmpdir(), 'loopreel-animatic-'))
    const base = state()

    await buildAnimatic(
      { run, videoDir, sheetOf },
      { ...base, request: { ...base.request, narration: 'none' } },
      ctx,
    )

    expect(messages[0]).toMatch(/"wordsLeaveAt": \d/)
    expect(UNVOICED_MOTION).toContain(CLOSE_UP_FRAMING)
  })

  it('holds the marked shots until each film is as long as the brief asks', async () => {
    const run: RunBot = async (input) =>
      input.submitWith === 'submit_scenes'
        ? input.schema.parse({
            scenes: sampleScript.beats.map((beat) => ({ primitives: [label(beat.beat, 0.2)] })),
          })
        : input.schema.parse({ texts: sampleScript.beats.map((beat) => [`pt ${beat.beat}`]) })
    const sheetOf: SheetOf = async (dir, timeline) => ({
      stills: timeline.chapters.map((chapter, i) => ({
        chapter: i,
        title: chapter.title,
        at: chapter.mark,
        file: join(dir, `still-${i + 1}.jpg`),
        product: true,
      })),
      problems: [],
    })
    const videoDir = await mkdtemp(join(tmpdir(), 'loopreel-animatic-'))
    const natural = await buildAnimatic({ run, videoDir, sheetOf }, state(), ctx)
    const longest = Math.max(...natural.films.map((film) => film.timeline.duration))
    const target = Math.ceil(longest) + 4
    const video = { ...state(), brief: { ...sampleBrief, durationSeconds: target } }

    const animatic = await buildAnimatic({ run, videoDir, sheetOf }, video, ctx)

    for (const film of animatic.films) expect(film.timeline.duration).toBeCloseTo(target, 0)
  })

  it('gives the motion designer its scenes back with what the layout check measured, then uses the fix', async () => {
    const messages: string[] = []
    let round = 0
    const run: RunBot = async (input) => {
      if (input.submitWith === 'submit_texts')
        return input.schema.parse({ texts: sampleScript.beats.map((beat) => [`pt ${beat.beat}`]) })
      messages.push(input.message)
      round++
      return input.schema.parse({
        scenes: sampleScript.beats.map((beat) => ({
          primitives: [label(round === 1 ? 'small' : beat.beat, 0.2)],
        })),
      })
    }
    let measured = 0
    const sheetOf: SheetOf = async (dir, timeline) => {
      measured++
      return {
        stills: timeline.chapters.map((chapter, i) => ({
          chapter: i,
          title: chapter.title,
          at: chapter.mark,
          file: join(dir, `still-${i + 1}.jpg`),
          product: false,
        })),
        problems:
          measured === 1
            ? [
                {
                  chapter: 0,
                  problem: 'the words span 25% of the safe width in an otherwise empty frame',
                },
              ]
            : [],
      }
    }
    const videoDir = await mkdtemp(join(tmpdir(), 'loopreel-animatic-'))

    const animatic = await buildAnimatic({ run, videoDir, sheetOf }, state(), ctx)

    expect(messages).toHaveLength(2)
    expect(messages[1]).toContain('scene 0: the words span 25% of the safe width')
    expect(animatic.films[1]?.scenes[0]?.primitives[0]).toMatchObject({ text: 'hook' })
  })

  it('gives the motion designer what the layout check measured in the Portuguese film, then uses the fix', async () => {
    const messages: string[] = []
    const run: RunBot = async (input) => {
      if (input.submitWith === 'submit_texts')
        return input.schema.parse({ texts: sampleScript.beats.map((beat) => [`pt ${beat.beat}`]) })
      messages.push(input.message)
      return input.schema.parse({
        scenes: sampleScript.beats.map((beat) => ({
          primitives: [label(messages.length === 1 ? 'wide' : beat.beat, 0.2)],
        })),
      })
    }
    let portugueseMeasured = 0
    const sheetOf: SheetOf = async (dir) => {
      const portuguese = dir.endsWith('film-pt-BR')
      if (portuguese) portugueseMeasured++
      return {
        stills: [],
        problems:
          portuguese && portugueseMeasured === 1
            ? [{ chapter: 0, problem: 'a line is narrowed to 78% of its width to fit' }]
            : [],
      }
    }
    const videoDir = await mkdtemp(join(tmpdir(), 'loopreel-animatic-'))

    const animatic = await buildAnimatic({ run, videoDir, sheetOf }, state(), ctx)

    expect(messages).toHaveLength(2)
    expect(messages[1]).toContain(
      'scene 0: in the Portuguese film, a line is narrowed to 78% of its width to fit',
    )
    const english = animatic.films.find((film) => film.language === 'en-US')
    expect(english?.scenes[0]?.primitives[0]).toMatchObject({ text: 'hook' })
  })

  it('gives the motion designer the film notes with its English scenes when the film is sent back', async () => {
    const messages: string[] = []
    const run: RunBot = async (input) => {
      if (input.submitWith === 'submit_texts')
        return input.schema.parse({ texts: sampleScript.beats.map((beat) => [`pt ${beat.beat}`]) })
      messages.push(input.message)
      return input.schema.parse({
        scenes: sampleScript.beats.map((beat) => ({ primitives: [label(beat.beat, 0.2)] })),
      })
    }
    const sheetOf: SheetOf = async (dir, timeline) => ({
      stills: timeline.chapters.map((chapter, i) => ({
        chapter: i,
        title: chapter.title,
        at: chapter.mark,
        file: join(dir, `still-${i + 1}.jpg`),
        product: true,
      })),
      problems: [],
    })
    const videoDir = await mkdtemp(join(tmpdir(), 'loopreel-animatic-'))
    const first = await buildAnimatic({ run, videoDir, sheetOf }, state(), ctx)
    const sentBack: VideoState = {
      ...state(),
      animatic: first,
      decisions: [
        { gate: 'approve-film', round: 1, decision: 'revise', notes: 'The cursor clicks Aprovar.' },
      ],
    }
    messages.length = 0

    await buildAnimatic({ run, videoDir, sheetOf }, sentBack, ctx)

    expect(messages[0]).toContain('The cursor clicks Aprovar.')
    expect(messages[0]).toContain('"text": "hook"')
    expect(messages[0]).not.toContain('pt hook')
  })

  it('shows the Portuguese still of a screen in the Portuguese film', async () => {
    const run: RunBot = async (input) => {
      if (input.submitWith === 'submit_texts')
        return input.schema.parse({ texts: sampleScript.beats.map(() => []) })
      return input.schema.parse({
        scenes: sampleScript.beats.map(() => ({
          primitives: [
            {
              kind: 'image',
              asset: 'screen-queue.png',
              x: 120,
              y: 120,
              width: 1680,
              height: 840,
              at: 0,
            },
          ],
        })),
      })
    }
    const sheetOf: SheetOf = async () => ({ stills: [], problems: [] })
    const video: VideoState = {
      ...state(),
      screens: {
        stage: 'screens',
        built: true,
        screens: [
          {
            name: 'queue',
            shows: 'the queue',
            file: 'screen-queue.png',
            box: { x: 120, y: 120, width: 1680, height: 840 },
            elements: {},
            texts: {},
          },
        ],
      },
    }
    const videoDir = await mkdtemp(join(tmpdir(), 'loopreel-animatic-'))
    const root = join(videoDir, video.request.videoId)
    await mkdir(root, { recursive: true })
    await writeFile(join(root, 'screen-queue.png'), 'en')
    await writeFile(join(root, 'screen-queue--pt-br.png'), 'pt')

    const animatic = await buildAnimatic({ run, videoDir, sheetOf }, video, ctx)

    expect(animatic.films[0]?.scenes[0]?.primitives[0]).toMatchObject({
      asset: 'screen-queue--pt-br.png',
    })
    expect(animatic.films[1]?.scenes[0]?.primitives[0]).toMatchObject({ asset: 'screen-queue.png' })
  })

  it("aims the Portuguese film's cursor at the element where the Portuguese screen draws it", async () => {
    const run: RunBot = async (input) => {
      if (input.submitWith === 'submit_texts')
        return input.schema.parse({ texts: sampleScript.beats.map(() => []) })
      return input.schema.parse({
        scenes: sampleScript.beats.map(() => ({
          primitives: [
            {
              kind: 'image',
              asset: 'screen-queue.png',
              x: 120,
              y: 120,
              width: 1680,
              height: 840,
              at: 0,
            },
            {
              kind: 'cursor',
              from: { x: 1500, y: 900 },
              to: { x: 500, y: 520 },
              at: 0.2,
              duration: 0.6,
            },
          ],
        })),
      })
    }
    const sheetOf: SheetOf = async () => ({ stills: [], problems: [] })
    const video: VideoState = {
      ...state(),
      screens: {
        stage: 'screens',
        built: true,
        screens: [
          {
            name: 'queue',
            shows: 'the queue',
            file: 'screen-queue.png',
            box: { x: 120, y: 120, width: 1680, height: 840 },
            elements: { phrase: { x: 400, y: 500, width: 200, height: 40 } },
            portugueseElements: { phrase: { x: 460, y: 520, width: 300, height: 40 } },
            texts: {},
          },
        ],
      },
    }
    const videoDir = await mkdtemp(join(tmpdir(), 'loopreel-animatic-'))
    const root = join(videoDir, video.request.videoId)
    await mkdir(root, { recursive: true })
    await writeFile(join(root, 'screen-queue.png'), 'en')
    await writeFile(join(root, 'screen-queue--pt-br.png'), 'pt')

    const animatic = await buildAnimatic({ run, videoDir, sheetOf }, video, ctx)

    const cursorIn = (language: string) =>
      animatic.films.find((film) => film.language === language)?.scenes[0]?.primitives[1]
    expect(cursorIn('pt-BR')).toMatchObject({ to: { x: 610, y: 540 } })
    expect(cursorIn('en-US')).toMatchObject({ to: { x: 500, y: 520 } })
  })

  it('aims a framed camera move at its elements as each language draws them', async () => {
    const run: RunBot = async (input) => {
      if (input.submitWith === 'submit_texts')
        return input.schema.parse({ texts: sampleScript.beats.map(() => []) })
      return input.schema.parse({
        scenes: sampleScript.beats.map(() => ({
          camera: [{ at: 0.2, duration: 0.8, frame: ['approve'], shot: 'medium' }],
          primitives: [
            {
              kind: 'image',
              asset: 'screen-queue.png',
              x: 120,
              y: 120,
              width: 1680,
              height: 840,
              at: 0,
            },
          ],
        })),
      })
    }
    const sheetOf: SheetOf = async () => ({ stills: [], problems: [] })
    const video: VideoState = {
      ...state(),
      screens: {
        stage: 'screens',
        built: true,
        screens: [
          {
            name: 'queue',
            shows: 'the queue',
            file: 'screen-queue.png',
            box: { x: 120, y: 120, width: 1680, height: 840 },
            elements: { approve: { x: 900, y: 500, width: 200, height: 40 } },
            portugueseElements: { approve: { x: 960, y: 520, width: 300, height: 40 } },
            texts: {},
          },
        ],
      },
    }
    const videoDir = await mkdtemp(join(tmpdir(), 'loopreel-animatic-'))
    const root = join(videoDir, video.request.videoId)
    await mkdir(root, { recursive: true })
    await writeFile(join(root, 'screen-queue.png'), 'en')
    await writeFile(join(root, 'screen-queue--pt-br.png'), 'pt')

    const animatic = await buildAnimatic({ run, videoDir, sheetOf }, video, ctx)

    const moveIn = (language: string) =>
      animatic.films.find((film) => film.language === language)?.scenes[0]?.camera?.[0]
    expect(moveIn('en-US')).toMatchObject({ zoom: 1.4, x: 1000, y: 520 })
    expect(moveIn('pt-BR')).toMatchObject({ zoom: 1.4, x: 1110, y: 540 })
  })
})
