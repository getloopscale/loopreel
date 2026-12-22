/**
 * Draws a film the film author wrote as one HTML page: a pure function of time that declares
 * `window.FILM = { duration, fps: 60 }`, exposes `window.seek(t)` and sets `window.READY` once its
 * fonts are in. Stills for the author to look at, the film as MP4 rendered in parallel segments
 * with motion blur, and the time a frame takes to paint.
 *
 * The page is code a model wrote, so it runs offline: every request that is not a file of its own
 * folder is aborted and recorded.
 */
import { execFile, spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdir, mkdtemp, rename, rm, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { promisify } from 'node:util'

import puppeteer from 'puppeteer-core'
import { z } from 'zod'

import { CHROME } from './browser'

const run = promisify(execFile)

export const AUTHORED_FPS = 60
const WIDTH = 1920
const HEIGHT = 1080
/** The longest film the studio makes, with room for credits. */
const MAX_SECONDS = 120

/** The page is not a film the renderer can draw: it never got ready, or declared a wrong shape. */
export class AuthoredFilmError extends Error {
  constructor(page: string, detail: string, options?: ErrorOptions) {
    super(`The film page ${page} ${detail}`, options)
    this.name = 'AuthoredFilmError'
  }
}

const filmSchema = z.object({ duration: z.number(), fps: z.number() })

export type AuthoredFilm = {
  duration: number
  /** Lossless PNG of the instant `t`, in seconds. */
  frame(t: number): Promise<Buffer>
  /** Requests the page made that were refused because they left its folder. */
  blockedRequests(): string[]
  /** Runs `script` (an expression) in the page and returns its value. */
  evaluate(script: string): Promise<unknown>
  close(): Promise<void>
}

/**
 * Opens the page offline at 1920x1080 in `language` (passed as `?lang=`) and waits up to `readyMs`
 * for it to say it is ready.
 */
export async function openAuthoredFilm(
  page: string,
  language?: string,
  readyMs = 30_000,
): Promise<AuthoredFilm> {
  const browser = await puppeteer.launch({
    executablePath: CHROME,
    args: [
      '--no-sandbox',
      '--disable-dev-shm-usage',
      '--font-render-hinting=none',
      '--force-color-profile=srgb',
    ],
    // A busy machine has taken more than puppeteer's default 30 s to start Chrome.
    timeout: 120_000,
  })
  try {
    const tab = await browser.newPage()
    await tab.setViewport({ width: WIDTH, height: HEIGHT, deviceScaleFactor: 1 })
    const blocked: string[] = []
    await tab.setRequestInterception(true)
    tab.on('request', (request) => {
      if (request.url().startsWith('file://')) return void request.continue()
      blocked.push(request.url())
      void request.abort()
    })
    const errors: string[] = []
    tab.on('pageerror', (error) => errors.push(String(error)))
    const query = new URLSearchParams({ render: '1', ...(language ? { lang: language } : {}) })
    await tab.goto(`${pathToFileURL(page).href}?${query}`, { waitUntil: 'load', timeout: 30_000 })
    try {
      await tab.waitForFunction(() => Reflect.get(window, 'READY') === true, { timeout: readyMs })
    } catch (error) {
      throw new AuthoredFilmError(
        page,
        `did not set window.READY within ${readyMs} ms${errors.length ? `; it threw ${errors[0]}` : ''}`,
        { cause: error },
      )
    }
    const declared = filmSchema.safeParse(await tab.evaluate(() => Reflect.get(window, 'FILM')))
    if (!declared.success) throw new AuthoredFilmError(page, 'has no window.FILM { duration, fps }')
    const { duration, fps } = declared.data
    if (!(duration > 1 && duration <= MAX_SECONDS) || fps !== AUTHORED_FPS)
      throw new AuthoredFilmError(
        page,
        `declares duration ${duration} and fps ${fps}; it must last 1 to ${MAX_SECONDS} s at ${AUTHORED_FPS} fps`,
      )
    const devtools = await tab.createCDPSession()
    return {
      duration,
      async frame(t) {
        await tab.evaluate((at) => Reflect.get(window, 'seek')(at), t)
        if (errors.length) throw new AuthoredFilmError(page, `failed at ${t} s: ${errors[0]}`)
        const { data } = await devtools.send('Page.captureScreenshot', {
          format: 'png',
          optimizeForSpeed: true,
        })
        return Buffer.from(data, 'base64')
      },
      blockedRequests: () => [...blocked],
      evaluate: (script) => tab.evaluate(script),
      close: () => browser.close(),
    }
  } catch (error) {
    await browser.close()
    throw error
  }
}

/** Writes stills of `times` as PNG files in `dir` and returns their paths, in order. */
export async function authoredStills(
  page: string,
  times: readonly number[],
  dir: string,
  language?: string,
): Promise<string[]> {
  await mkdir(dir, { recursive: true })
  const film = await openAuthoredFilm(page, language)
  try {
    const files: string[] = []
    for (const [i, t] of times.entries()) {
      const file = join(dir, `at-${String(i).padStart(3, '0')}-${t.toFixed(2)}s.png`)
      await writeFile(file, await film.frame(Math.min(Math.max(0, t), film.duration - 1 / 120)))
      files.push(file)
    }
    return files
  } finally {
    await film.close()
  }
}

export type AuthoredRenderOptions = {
  language?: string
  /** Browsers drawing at once, each with its own encoder. */
  workers?: number
  /** Instants blended into each frame for motion blur; 1 draws each frame once. */
  samples?: number
}

/**
 * Renders the page to an H.264 MP4 at 1920x1080 and 60 fps, without sound. The timeline is cut
 * into one contiguous segment per worker; each worker pipes its frames straight into its own
 * encoder, and the segments are joined without re-encoding. The file reaches `output` only once
 * every segment is done.
 */
export async function renderAuthoredFilm(
  page: string,
  output: string,
  { language, workers = 4, samples = 4 }: AuthoredRenderOptions = {},
): Promise<void> {
  if (!Number.isInteger(workers) || workers < 1 || !Number.isInteger(samples) || samples < 1)
    throw new RangeError(`workers ${workers} and samples ${samples} must be positive integers`)
  await mkdir(dirname(output), { recursive: true })
  const work = await mkdtemp(join(dirname(output), '.render-'))
  try {
    const probe = await openAuthoredFilm(page, language)
    const frames = Math.round(probe.duration * AUTHORED_FPS)
    await probe.close()
    const size = Math.ceil(frames / workers)
    const segments: [number, number][] = []
    for (let first = 0; first < frames; first += size)
      segments.push([first, Math.min(first + size, frames)])
    const parts = await Promise.all(
      segments.map(([first, last], index) =>
        renderSegment(page, language, work, index, first, last, samples),
      ),
    )
    await writeFile(join(work, 'parts.txt'), parts.map((p) => `file '${p}'\n`).join(''))
    const joined = join(work, 'film.mp4')
    await run('ffmpeg', [
      '-nostdin',
      '-v',
      'error',
      '-y',
      '-f',
      'concat',
      '-safe',
      '0',
      '-i',
      join(work, 'parts.txt'),
      '-c',
      'copy',
      '-movflags',
      '+faststart',
      joined,
    ])
    await rename(joined, output)
  } finally {
    await rm(work, { recursive: true, force: true })
  }
}

/** The widest step, in px, between two samples of moving text before it reads as separate copies. */
export const MAX_SAMPLE_STEP_PX = 1.5

/**
 * The share of a frame the shutter stays open: the whole frame for still or slow text, less as text
 * moves faster, so its samples never land more than `MAX_SAMPLE_STEP_PX` apart. Blurred over a
 * whole frame, a 40 px move in four samples draws four copies 10 px apart, wider than a stroke.
 */
export function shutterFor(travelPx: number, samples: number): number {
  if (travelPx <= 0) return 1
  return Math.min(1, (MAX_SAMPLE_STEP_PX * samples) / travelPx)
}

const TEXT_BOXES = `[...document.querySelectorAll('body *')]
  .filter((el) => [...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim()))
  .map((el) => { const r = el.getBoundingClientRect(); return [r.left, r.top] })`

const boxesSchema = z.array(z.tuple([z.number(), z.number()]))

/** How far, in px, the fastest text on the page travels across the frame at `t`. */
async function textTravel(film: AuthoredFilm, t: number): Promise<number> {
  const half = 1 / (2 * AUTHORED_FPS)
  const boxesAt = async (at: number) => {
    await film.evaluate(`window.seek(${Math.max(0, at)})`)
    return boxesSchema.parse(await film.evaluate(TEXT_BOXES))
  }
  const before = await boxesAt(t - half)
  const after = await boxesAt(t + half)
  let travel = 0
  for (let i = 0; i < Math.min(before.length, after.length); i++) {
    const [x0, y0] = before[i] ?? [0, 0]
    const [x1, y1] = after[i] ?? [0, 0]
    travel = Math.max(travel, Math.hypot(x1 - x0, y1 - y0))
  }
  return travel
}

async function renderSegment(
  page: string,
  language: string | undefined,
  dir: string,
  index: number,
  first: number,
  last: number,
  samples: number,
): Promise<string> {
  const part = join(dir, `part-${String(index).padStart(3, '0')}.mp4`)
  const blend =
    samples === 1
      ? ''
      : `tmix=frames=${samples}:weights='${Array(samples).fill(1).join(' ')}',select='eq(mod(n\\,${samples})\\,${samples - 1})',setpts=N/(${AUTHORED_FPS}*TB),`
  const encoder = spawn(
    'ffmpeg',
    [
      '-nostdin',
      '-v',
      'error',
      '-y',
      '-f',
      'image2pipe',
      '-c:v',
      'png',
      '-framerate',
      String(AUTHORED_FPS * samples),
      '-i',
      '-',
      '-vf',
      `${blend}scale=out_color_matrix=bt709:out_range=tv,format=yuv420p`,
      '-an',
      '-r',
      String(AUTHORED_FPS),
      '-c:v',
      'libx264',
      '-preset',
      'medium',
      '-crf',
      '16',
      '-color_primaries',
      'bt709',
      '-color_trc',
      'bt709',
      '-colorspace',
      'bt709',
      '-color_range',
      'tv',
      '-video_track_timescale',
      '60000',
      part,
    ],
    { stdio: ['pipe', 'ignore', 'pipe'] },
  )
  let stderr = ''
  encoder.stderr.on('data', (chunk: Buffer) => (stderr += chunk.toString()))
  const closed = once(encoder, 'close')
  let pipeError: Error | undefined
  encoder.stdin.on('error', (error) => (pipeError = error))
  const film = await openAuthoredFilm(page, language)
  try {
    for (let frame = first; frame < last; frame++) {
      const at = frame / AUTHORED_FPS
      const shutter = samples === 1 ? 0 : shutterFor(await textTravel(film, at), samples)
      for (let sample = 0; sample < samples; sample++) {
        // Instants spread evenly across the part of the frame the shutter stays open.
        const offset =
          samples === 1 ? 0 : ((sample - (samples - 1) / 2) * shutter) / (samples * AUTHORED_FPS)
        const png = await film.frame(Math.max(0, at + offset))
        if (pipeError) throw pipeError
        if (!encoder.stdin.write(png)) await once(encoder.stdin, 'drain')
      }
    }
  } finally {
    encoder.stdin.end()
    await film.close()
  }
  const [code] = await closed
  if (code !== 0)
    throw new AuthoredFilmError(
      page,
      `segment ${index} failed to encode (ffmpeg ${code}): ${stderr.trim()}`,
    )
  return part
}

export type PaintCost = {
  /** Average time to capture one frame as the page draws it. */
  msPerFrame: number
  /** The same frames with every CSS filter, backdrop filter and SVG filter removed. */
  msPerFrameWithoutFilters: number
  /** The most elements carrying a filter in any one sampled frame. */
  filteredElements: number
}

/**
 * How long the browser takes to paint a frame of the page, timed on twelve instants spread across
 * the film after one warm-up pass, as written and with filters stripped. A blurred element under a
 * moving camera is blurred again on every frame, which turns a render of minutes into hours.
 */
export async function paintCost(page: string, language?: string): Promise<PaintCost> {
  const film = await openAuthoredFilm(page, language)
  try {
    const instants = Array.from({ length: 12 }, (_, i) => (film.duration * (i + 0.5)) / 12)
    const timed = async () => {
      let total = 0
      for (const t of instants) {
        const start = performance.now()
        await film.frame(t)
        total += performance.now() - start
      }
      return total / instants.length
    }
    await timed()
    const msPerFrame = await timed()
    const filteredElements = await countFiltered(film, instants)
    const msPerFrameWithoutFilters = await timedStripped(film, instants)
    return { msPerFrame, msPerFrameWithoutFilters, filteredElements }
  } finally {
    await film.close()
  }
}

/** Seeks through the instants and counts, at most, how many elements carry a filter at once. */
async function countFiltered(film: AuthoredFilm, instants: number[]): Promise<number> {
  let most = 0
  for (const t of instants) {
    await film.frame(t)
    most = Math.max(most, z.number().parse(await film.evaluate(COUNT_FILTERED)))
  }
  return most
}

async function timedStripped(film: AuthoredFilm, instants: number[]): Promise<number> {
  let total = 0
  for (const t of instants) {
    await film.frame(t)
    await film.evaluate(STRIP_FILTERS)
    const start = performance.now()
    await film.frame(t)
    total += performance.now() - start
  }
  return total / instants.length
}

const COUNT_FILTERED = `[...document.querySelectorAll('*')].filter((e) => { const s = getComputedStyle(e); return e.hasAttribute('filter') || s.filter !== 'none' || s.backdropFilter !== 'none' }).length`

/** A style sheet that wins over the page's own, plus the SVG filter attributes removed. */
const STRIP_FILTERS = `(() => { if (!document.getElementById('loopreel-no-filters')) { const style = document.createElement('style'); style.id = 'loopreel-no-filters'; style.textContent = '*{filter:none!important;backdrop-filter:none!important}'; document.head.appendChild(style) } document.querySelectorAll('[filter]').forEach((e) => e.removeAttribute('filter')); return 0 })()`

export type AuthoredMeasure = {
  seconds: number
  /** Share of the film where nothing on screen moves, sampled five times a second. */
  stillShare: number
  /** The longest stretch where nothing moves, in seconds. */
  longestStill: number
  /**
   * Runs of frames with nothing on them, at least 0.1 s long, away from the ends: a fade from and to
   * black in the first and last {@link FADE_SECONDS} is not one.
   */
  blackRuns: number
}

/** Mean difference between two samples, on a 0 to 255 scale, below which the frame is still. */
const STILL_DIFFERENCE = 0.05
const SAMPLES_PER_SECOND = 5
/** How long the fade from and to black at either end of a film may last. */
export const FADE_SECONDS = 0.7

/**
 * Measures how a rendered film moves: the picture sampled five times a second at 320x180 in grey,
 * each sample compared with the one before. The same measure was taken on Anthropic's launch films,
 * whose still share runs from 3 to 19 % with no still stretch longer than 1.4 s.
 */
export async function measureAuthoredFilm(file: string): Promise<AuthoredMeasure> {
  const probe = await run('ffprobe', [
    '-v',
    'error',
    '-show_entries',
    'format=duration',
    '-of',
    'csv=p=0',
    file,
  ])
  const motion = await run(
    'ffmpeg',
    [
      '-hide_banner',
      '-nostats',
      '-nostdin',
      '-i',
      file,
      '-an',
      '-vf',
      `fps=${SAMPLES_PER_SECOND},scale=320:180,format=gray,tblend=all_mode=difference,signalstats,metadata=print:key=lavfi.signalstats.YAVG:file=-`,
      '-f',
      'null',
      '-',
    ],
    { maxBuffer: 64 * 1024 * 1024 },
  )
  const differences = [...motion.stdout.matchAll(/YAVG=([\d.]+)/g)]
    .map((m) => Number(m[1]))
    .slice(1)
  if (differences.length === 0)
    throw new AuthoredFilmError(file, 'gave no motion samples to measure')
  let longest = 0
  let current = 0
  for (const difference of differences) {
    current = difference < STILL_DIFFERENCE ? current + 1 : 0
    longest = Math.max(longest, current)
  }
  const black = await run(
    'ffmpeg',
    [
      '-hide_banner',
      '-nostats',
      '-nostdin',
      '-i',
      file,
      '-an',
      '-vf',
      'blackdetect=d=0.1:pix_th=0.1:pic_th=0.999',
      '-f',
      'null',
      '-',
    ],
    { maxBuffer: 64 * 1024 * 1024 },
  )
  const seconds = Number(probe.stdout.trim())
  const runs = [...black.stderr.matchAll(/black_start:\s*([\d.]+)\s+black_end:\s*([\d.]+)/g)]
  const blackRuns = runs.filter(
    (m) => Number(m[1]) > FADE_SECONDS && Number(m[2]) < seconds - FADE_SECONDS,
  ).length
  return {
    seconds,
    stillShare: differences.filter((d) => d < STILL_DIFFERENCE).length / differences.length,
    longestStill: longest / SAMPLES_PER_SECOND,
    blackRuns,
  }
}
