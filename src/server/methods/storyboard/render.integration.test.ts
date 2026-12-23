import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { mkdtemp, readFile, readdir } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

import puppeteer from 'puppeteer-core'
import { CHROME } from '@loopreel/render'
import { beforeAll, describe, expect, it } from 'vitest'

import { sceneSchema } from '../../../shared/scene'
import { contactSheet, timelineSchema } from '../../../shared/timeline'
import { composeFilm } from './compose'
import { probeFilm, renderFilm, stillsAt, writeComposition } from './render'
import { contactSheetOf } from './sheet'

const run = promisify(execFile)

/** Two chapters in the shape of the LoopScale film's studio scene: ask, type, click, done. */
const timeline = timelineSchema.parse({
  fps: 30,
  duration: 4,
  chapters: [
    { title: 'Ask', start: 0, end: 2, transition: 'cut', mark: 1.9 },
    { title: 'Ready', start: 2, end: 4, transition: 'circle', mark: 3.6 },
  ],
  takes: [],
})

const scenes = [
  sceneSchema.parse({
    primitives: [
      {
        kind: 'words',
        text: 'O que você quer criar?',
        x: 960,
        y: 200,
        size: 96,
        weight: 600,
        align: 'center',
        at: 0,
      },
      { kind: 'panel', x: 250, y: 400, width: 1420, height: 300, at: 0.1 },
      {
        kind: 'typing',
        text: 'Crie uma agente de vendas',
        x: 310,
        y: 470,
        size: 48,
        at: 0.3,
        duration: 1,
      },
      {
        kind: 'cursor',
        from: { x: 1500, y: 900 },
        to: { x: 1560, y: 600 },
        at: 0.9,
        duration: 0.6,
        clickAt: 1.6,
      },
      // Too long for its 400 px: the runtime narrows it, and the report says by how much.
      {
        kind: 'label',
        text: 'Descreva sua ideia sem escrever código.',
        x: 960,
        y: 760,
        size: 36,
        color: 'muted',
        align: 'center',
        maxWidth: 400,
        at: 0.2,
      },
    ],
  }),
  sceneSchema.parse({
    background: 'light',
    primitives: [
      {
        kind: 'words',
        text: 'Lia está pronta.',
        x: 960,
        y: 420,
        size: 120,
        align: 'center',
        at: 0.2,
      },
      { kind: 'check', x: 700, y: 640, at: 0.6 },
      { kind: 'pencil', x: 760, y: 590, width: 400, at: 0.9 },
    ],
  }),
]

let dir: string

beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), 'loopreel-film-'))
  await writeComposition(dir, composeFilm(timeline, scenes, '16:9'))
}, 60_000)

describe('stillsAt', { timeout: 120_000 }, () => {
  it('credits only the frames where a product screen is visible, even with two stills', async () => {
    const folder = await mkdtemp(join(tmpdir(), 'loopreel-coverage-'))
    const scene = sceneSchema.parse({
      primitives: [
        { kind: 'panel', x: 140, y: 100, width: 1600, height: 800, at: 0 },
        {
          kind: 'image',
          asset: 'screen-inbox.png',
          x: 160,
          y: 120,
          width: 1600,
          height: 800,
          at: 2,
        },
      ],
    })
    const plan = timelineSchema.parse({
      fps: 30,
      duration: 4,
      takes: [],
      chapters: [{ title: 'Inbox', start: 0, end: 4, transition: 'cut', reveal: 1, mark: 3.6 }],
    })
    await run('ffmpeg', [
      '-v',
      'error',
      '-f',
      'lavfi',
      '-i',
      'color=blue:s=160x80',
      '-frames:v',
      '1',
      join(folder, 'screen-inbox.png'),
    ])
    await writeComposition(folder, composeFilm(plan, [scene], '16:9'), folder)
    const sheet = await contactSheetOf(folder, plan, '16:9')
    expect(sheet.stills.map((s) => s.product)).toEqual([false, true])
    expect(sheet.problems.some((p) => p.problem.includes('46% of the film'))).toBe(true)
  })

  it('draws the same frame whatever was drawn before it', async () => {
    const marks = contactSheet(timeline).map((mark) => mark.at)
    const { stills } = await stillsAt(dir, [marks[1], 0.5, marks[0], marks[1]], {
      ratio: '16:9',
      scale: 0.5,
    })
    const [first, , , again] = await Promise.all(stills.map((still) => readFile(still.file)))
    expect(again.equals(first)).toBe(true)
  })

  it('reports how much a line was narrowed to fit its width', async () => {
    const { fit } = await stillsAt(dir, [1], { ratio: '16:9', scale: 0.5 })
    expect(fit).toHaveLength(1)
    expect(fit[0].scale).toBeGreaterThan(0.4)
    expect(fit[0].scale).toBeLessThan(0.9)
  })

  it('loads every brand face the page declares', async () => {
    const browser = await puppeteer.launch({
      executablePath: CHROME,
      args: ['--no-sandbox', '--allow-file-access-from-files'],
    })
    try {
      const page = await browser.newPage()
      await page.goto(pathToFileURL(join(dir, 'index.html')).href, { waitUntil: 'load' })

      const loaded = await page.evaluate(async () => {
        await document.fonts.ready
        const faces = ['Hanken Grotesk', 'JetBrains Mono', 'Source Serif 4']
        return Promise.all(
          faces.map((f) => document.fonts.load(`40px '${f}'`).then((l) => l.length)),
        )
      })

      expect(loaded).toEqual([1, 1, 1])
    } finally {
      await browser.close()
    }
  })

  it('measures a scene in its own coordinates while the camera is in close', async () => {
    const zoomed = await mkdtemp(join(tmpdir(), 'loopreel-camera-'))
    const one = timelineSchema.parse({
      fps: 30,
      duration: 3,
      chapters: [{ title: 'Close', start: 0, end: 3, transition: 'cut', mark: 2.5 }],
      takes: [],
    })
    const close = sceneSchema.parse({
      camera: [{ at: 0, duration: 1, zoom: 2, x: 960, y: 540 }],
      primitives: [{ kind: 'label', text: 'Approve', x: 900, y: 500, size: 48, at: 0 }],
    })
    await writeComposition(zoomed, composeFilm(one, [close], '16:9'))

    const { stills } = await stillsAt(zoomed, [2.5], { ratio: '16:9', scale: 0.25 })

    const label = stills[0]?.placed.find((b) => b.text === 'Approve')
    expect(label?.x).toBeCloseTo(900, -1)
    expect(label?.height).toBeLessThan(80)
    const browser = await puppeteer.launch({
      executablePath: CHROME,
      args: ['--no-sandbox', '--allow-file-access-from-files'],
    })
    try {
      const page = await browser.newPage()
      await page.goto(pathToFileURL(join(zoomed, 'index.html')).href, { waitUntil: 'load' })
      const transform = await page.evaluate(() => {
        Reflect.get(window, '__loopreel').renderAt(2.5)
        const cam = document.getElementById('c0cam')
        return cam ? getComputedStyle(cam).transform : ''
      })
      expect(transform).toBe('matrix(2, 0, 0, 2, -960, -540)')
    } finally {
      await browser.close()
    }
  })

  it('reports an edit whose typed text runs past its field, and not one that fits', async () => {
    const edited = await mkdtemp(join(tmpdir(), 'loopreel-edit-'))
    const one = timelineSchema.parse({
      fps: 30,
      duration: 3,
      chapters: [{ title: 'Field', start: 0, end: 3, transition: 'cut', mark: 2.5 }],
      takes: [],
    })
    const style = {
      background: 'rgb(18, 20, 22)',
      color: 'rgb(240, 240, 240)',
      fontFamily: 'sans-serif',
      fontSize: 28,
      fontWeight: 400,
      lineHeight: 36,
      paddingX: 12,
      paddingY: 10,
    }
    const edit = (text: string, y: number) => ({
      kind: 'edit',
      field: 'fixed',
      text,
      at: 0,
      selectFor: 0.3,
      duration: 1,
      box: { x: 400, y, width: 500, height: 56 },
      style,
    })
    const field = sceneSchema.parse({
      primitives: [
        edit('Fits.', 200),
        edit('CSV exports now include only rows with the selected status filter applied.', 500),
      ],
    })
    await writeComposition(edited, composeFilm(one, [field], '16:9'))

    const { stills } = await stillsAt(edited, [2.5], { ratio: '16:9', scale: 0.25 })

    const overflowing = stills[0]?.placed.filter((b) => b.overflows).map((b) => b.text)
    expect(overflowing).toEqual([
      'CSV exports now include only rows with the selected status filter applied.',
    ])
  })

  it('sets a typed line with its top at y and its line 1.15 times its size tall', async () => {
    const typed = await mkdtemp(join(tmpdir(), 'loopreel-typed-'))
    const one = timelineSchema.parse({
      fps: 30,
      duration: 3,
      chapters: [{ title: 'Field', start: 0, end: 3, transition: 'cut', mark: 2.5 }],
      takes: [],
    })
    const field = sceneSchema.parse({
      primitives: [
        {
          kind: 'typing',
          text: 'Owners of small agencies',
          x: 400,
          y: 300,
          size: 40,
          at: 0,
          duration: 1,
        },
      ],
    })
    await writeComposition(typed, composeFilm(one, [field], '16:9'))

    const { stills } = await stillsAt(typed, [2.5], { ratio: '16:9', scale: 0.25 })

    const line = stills[0]?.placed.find((b) => b.text === 'Owners of small agencies')
    expect(line?.y).toBeCloseTo(300, -1)
    expect(line?.height).toBeCloseTo(46, -1)
  })

  it('measures what is on screen at each still, as laid out', async () => {
    const { stills } = await stillsAt(dir, [3.6], { ratio: '16:9', scale: 0.25 })

    const line = stills[0]?.placed.find((b) => b.text === 'Lia está pronta.')
    expect(line?.kind).toBe('text')
    expect(line?.height).toBeGreaterThan(120)
    expect(line?.x).toBeGreaterThan(0)
  })

  it('shows nothing of a primitive before its time', async () => {
    const { stills } = await stillsAt(dir, [0, 0.05], { ratio: '16:9', scale: 0.25, quality: 100 })
    const [atZero, justAfter] = await Promise.all(stills.map((still) => readFile(still.file)))
    // The words start rising at 0, so the two frames already differ.
    expect(atZero.equals(justAfter)).toBe(false)
  })
})

describe('renderFilm', { timeout: 300_000 }, () => {
  it('renders the whole film with the expected frames', async () => {
    const output = join(dir, 'out', 'film.mp4')
    await renderFilm(dir, output, { fps: 30, duration: 4, ratio: '16:9' })
    expect(await probeFilm(output, { width: 1920, height: 1080, fps: 30, frames: 120 })).toEqual([])
  })

  it('renders one chapter alone and leaves no temporary folder', async () => {
    const output = join(dir, 'chapter', 'ready.mp4')
    await renderFilm(dir, output, { fps: 30, start: 2, end: 4, duration: 4, ratio: '16:9' })
    expect(await probeFilm(output, { width: 1920, height: 1080, fps: 30, frames: 60 })).toEqual([])
    expect(await readdir(join(dir, 'chapter'))).toEqual(['ready.mp4'])
  })

  it('refuses a range outside the film', async () => {
    await expect(
      renderFilm(dir, join(dir, 'bad.mp4'), {
        fps: 30,
        start: 3,
        end: 5,
        duration: 4,
        ratio: '16:9',
      }),
    ).rejects.toThrow('cannot render 3 to 5 of a 4 s film')
  })
})

describe('contactSheetOf', { timeout: 120_000 }, () => {
  it('draws its stills at the size of the film, so a reviewer reads small screen text', async () => {
    const { stills } = await contactSheetOf(dir, timeline, '16:9')

    const { stdout } = await run('ffprobe', [
      '-v',
      'error',
      '-show_entries',
      'stream=width,height',
      '-of',
      'csv=p=0',
      stills[0]?.file ?? '',
    ])
    expect(stdout.trim()).toBe('1920,1080')
  })

  it('gives one still per chapter and flags the squeezed line in the first', async () => {
    const { stills, problems } = await contactSheetOf(dir, timeline, '16:9')
    expect(stills.map((still) => [still.chapter, still.at])).toEqual([
      [0, 1.9],
      [1, 3.6],
    ])
    expect(stills.map((still) => still.product)).toEqual([false, false])
    expect(problems).toHaveLength(2)
    expect(problems[0].chapter).toBe(0)
    expect(problems[0].problem).toMatch(/^a line is narrowed to \d+% of its width to fit/)
    // The first chapter has a decorative panel. Neither chapter contains a product screen.
    expect(problems[1].problem).toMatch(/^the product is on screen 0% of the film, below 70%/)
  })
})
