/**
 * Draws a composition: stills at any times, in any order, and the film or a part of it as MP4.
 * A file reaches its destination only after `probeFilm` has checked it, so a failed or cancelled
 * render never leaves half a film behind.
 */
import { execFile } from 'node:child_process'
import { copyFile, mkdir, mkdtemp, rename, rm, writeFile } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { promisify } from 'node:util'

import puppeteer from 'puppeteer-core'
import { z } from 'zod'

import { assetNameSchema, DESIGN_FRAME, type Ratio } from '../../shared/scene'
import { chapterFrames, type Timeline } from '../../shared/timeline'
import type { Composition } from './compose'
import { placedSchema, showsProduct, type Placed } from './layout'

const run = promisify(execFile)

export class RenderError extends Error {
  constructor(message: string, options?: ErrorOptions) {
    super(message, options)
    this.name = 'RenderError'
  }
}

/** The brand fonts ship with the app, beside their licences. */
export const FONTS_DIR = resolve(process.env.LOOPREEL_ASSETS_DIR ?? 'assets', 'film', 'fonts')
export const FONT_FILES = [
  'HankenGrotesk-Variable.woff2',
  'JetBrainsMono-Variable.woff2',
  'SourceSerif4-Variable.woff2',
]
export const CHROME = process.env.CHROME_PATH ?? '/usr/bin/google-chrome'
const HYPERFRAMES = resolve('node_modules', '.bin', 'hyperframes')
const QUIET = {
  ...process.env,
  HYPERFRAMES_TELEMETRY: '0',
  DO_NOT_TRACK: '1',
  HYPERFRAMES_SKIP_SKILLS: '1',
  CI: '1',
}

/** The assets a composition shows, read from its markup. */
export function assetsOf(composition: Composition): string[] {
  const names = [...composition.html.matchAll(/src="assets\/([^"]+)"/g)].map((match) => match[1])
  return [...new Set(names)].map((name) => assetNameSchema.parse(name))
}

/**
 * Writes a composition into `dir`: its page, the fonts and, from `assetsDir`, only the files its
 * scenes name. Nothing else from `assetsDir` is read.
 */
export async function writeComposition(dir: string, composition: Composition, assetsDir?: string) {
  await mkdir(join(dir, 'fonts'), { recursive: true })
  await writeFile(join(dir, 'index.html'), composition.html)
  await Promise.all(
    FONT_FILES.map((font) => copyFile(join(FONTS_DIR, font), join(dir, 'fonts', font))),
  )
  const assets = assetsOf(composition)
  if (assets.length === 0) return
  if (!assetsDir)
    throw new RenderError(
      `the composition shows ${assets.join(', ')} but no assets folder was given`,
    )
  await mkdir(join(dir, 'assets'), { recursive: true })
  await Promise.all(
    assets.map((name) => copyFile(join(assetsDir, name), join(dir, 'assets', name))),
  )
}

export type StillOptions = {
  ratio: Ratio
  timeline?: Timeline
  /** The output height over the design height: 0.5 gives a 540p still of a 16:9 film. */
  scale?: number
  quality?: number
}

/** A still, with what was on screen at that instant, as laid out. */
export type Still = { at: number; file: string; placed: Placed[] }
export type FitReport = { id: string; scale: number }[]

const fitReportSchema = z.array(z.object({ id: z.string(), scale: z.number() }))

/**
 * One JPEG per time in `times`, written to `<dir>/still-<n>.jpg`, with the boxes of what was on
 * screen at that instant, and how much each line that has a maximum width had to be narrowed.
 * Times may come in any order.
 */
export async function stillsAt(
  dir: string,
  times: readonly number[],
  { ratio, scale = 1, quality = 85, timeline }: StillOptions,
): Promise<{ stills: Still[]; fit: FitReport; productSeconds?: number[] }> {
  const frame = DESIGN_FRAME[ratio]
  const browser = await puppeteer.launch({
    executablePath: CHROME,
    args: ['--no-sandbox', '--disable-dev-shm-usage', '--allow-file-access-from-files'],
    // A busy CI runner has taken more than puppeteer's default 30 s to start Chrome.
    timeout: 120_000,
  })
  try {
    const page = await browser.newPage()
    await page.setViewport({ width: frame.width, height: frame.height, deviceScaleFactor: scale })
    await page.goto(pathToFileURL(join(dir, 'index.html')).href, {
      waitUntil: 'load',
      timeout: 30_000,
    })
    await page.evaluate(() => {
      const film = Reflect.get(window, '__loopreel')
      if (!film) throw new Error('the page has no LoopReel runtime')
      return film.ready()
    })
    const stills: Still[] = []
    for (const [i, at] of times.entries()) {
      await page.evaluate((t) => Reflect.get(window, '__loopreel').renderAt(t), at)
      const file = join(dir, `still-${i + 1}.jpg`)
      await page.screenshot({ path: file, type: 'jpeg', quality })
      const placed = z
        .array(placedSchema)
        .parse(await page.evaluate(() => Reflect.get(window, '__loopreel').layoutAt()))
      stills.push({ at, file, placed })
    }
    const fit = fitReportSchema.parse(
      await page.evaluate(() => Reflect.get(window, '__loopreel').fitReport()),
    )
    if (!timeline) return { stills, fit }
    // Seek in the same page that drew the stills. A chapter crosses the browser boundary
    // once, with only its visible screen boxes, without encoding or saving extra pictures.
    const productSeconds = []
    for (const chapter of timeline.chapters.keys()) {
      const frames = await page.evaluate(
        ({ chapter, first, end, fps }) => {
          const film = Reflect.get(window, '__loopreel')
          const boxes: unknown[] = []
          for (let i = first; i < end; i++) {
            film.renderAt(i / fps)
            boxes.push(film.layoutAt(chapter, true))
          }
          return boxes
        },
        { chapter, ...chapterFrames(timeline, chapter), fps: timeline.fps },
      )
      const visible = z
        .array(z.array(placedSchema))
        .parse(frames)
        .filter((boxes) => showsProduct(boxes, ratio))
      productSeconds.push(visible.length / timeline.fps)
    }
    return { stills, fit, productSeconds }
  } finally {
    await browser.close()
  }
}

/** What a rendered file must be. */
export type FilmExpectation = {
  width: number
  height: number
  fps: number
  frames: number
}

const probeSchema = z.object({
  streams: z.array(
    z.object({
      codec_type: z.string(),
      codec_name: z.string().optional(),
      width: z.number().optional(),
      height: z.number().optional(),
      pix_fmt: z.string().optional(),
      r_frame_rate: z.string().optional(),
      nb_frames: z.string().optional(),
      nb_read_frames: z.string().optional(),
    }),
  ),
})

/** Every way `file` differs from what it must be; empty when it is right. */
export async function probeFilm(file: string, expected: FilmExpectation): Promise<string[]> {
  const { stdout } = await run('ffprobe', [
    '-v',
    'error',
    '-count_frames',
    '-show_streams',
    '-of',
    'json',
    file,
  ])
  const video = probeSchema.parse(JSON.parse(stdout)).streams.find((s) => s.codec_type === 'video')
  if (!video) return ['no video stream']
  const frames = Number(video.nb_read_frames ?? video.nb_frames)
  const problems: string[] = []
  if (video.width !== expected.width || video.height !== expected.height)
    problems.push(
      `size ${video.width}x${video.height}, expected ${expected.width}x${expected.height}`,
    )
  if (video.codec_name !== 'h264') problems.push(`codec ${video.codec_name}, expected h264`)
  if (video.pix_fmt !== 'yuv420p') problems.push(`pixel format ${video.pix_fmt}, expected yuv420p`)
  if (video.r_frame_rate !== `${expected.fps}/1`)
    problems.push(`frame rate ${video.r_frame_rate}, expected ${expected.fps}/1`)
  if (frames !== expected.frames) problems.push(`${frames} frames, expected ${expected.frames}`)
  return problems
}

export type RenderOptions = {
  fps: number
  /** Seconds of the film to render, for one chapter or a preview; the whole film when absent. */
  start?: number
  end?: number
  duration: number
  ratio: Ratio
}

/**
 * Renders the composition in `dir` to `output`. The file is made in a temporary folder beside
 * `output` and moved there only once it has the expected size, frame rate and frame count.
 */
export async function renderFilm(
  dir: string,
  output: string,
  options: RenderOptions,
): Promise<string> {
  const start = options.start ?? 0
  const end = options.end ?? options.duration
  if (!(start >= 0 && end > start && end <= options.duration))
    throw new RangeError(`cannot render ${start} to ${end} of a ${options.duration} s film`)
  await mkdir(dirname(output), { recursive: true })
  const work = await mkdtemp(join(dirname(output), '.render-'))
  try {
    const made = join(work, 'film.mp4')
    const range =
      options.start === undefined && options.end === undefined
        ? []
        : ['--start', String(start), '--end', String(end)]
    try {
      await run(
        HYPERFRAMES,
        ['render', '--quiet', '--fps', String(options.fps), ...range, '--output', made, dir],
        {
          env: QUIET,
          timeout: 900_000,
          maxBuffer: 16 << 20,
        },
      )
    } catch (error) {
      const out = error instanceof Error && 'stderr' in error ? String(error.stderr) : ''
      throw new RenderError(
        `hyperframes could not render ${dir}: ${out.trim().split('\n').slice(-12).join('\n')}`,
        {
          cause: error,
        },
      )
    }
    const frame = DESIGN_FRAME[options.ratio]
    const problems = await probeFilm(made, {
      width: frame.width,
      height: frame.height,
      fps: options.fps,
      frames: Math.ceil(end * options.fps) - Math.ceil(start * options.fps),
    })
    if (problems.length > 0)
      throw new RenderError(`the render of ${dir} is wrong: ${problems.join('; ')}`)
    await rename(made, output)
    return output
  } finally {
    await rm(work, { recursive: true, force: true })
  }
}
