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
import { mkdir, mkdtemp, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { availableParallelism, tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { promisify } from 'node:util'

import puppeteer from 'puppeteer-core'
import { z } from 'zod'

import {
  applyStreaksScript,
  blurRuntimeScript,
  measureMoversScript,
  moversSchema,
  streakOf,
} from './blur'
import { CHROME } from './browser'

const run = promisify(execFile)

export const AUTHORED_FPS = 60
/**
 * The sizes a film page may declare in `window.FILM { width, height }`, one per format: landscape
 * 16:9, vertical 9:16, a 4:5 portrait carousel and a square one. A page that declares none is
 * landscape.
 */
export const FILM_SIZES = [
  { width: 1920, height: 1080 },
  { width: 1080, height: 1920 },
  { width: 1080, height: 1350 },
  { width: 1080, height: 1080 },
] as const
const DEFAULT_SIZE = FILM_SIZES[0]
/** The longest film the studio makes, with room for credits. */
const MAX_SECONDS = 120

/** The page is not a film the renderer can draw: it never got ready, or declared a wrong shape. */
export class AuthoredFilmError extends Error {
  constructor(page: string, detail: string, options?: ErrorOptions) {
    super(`The film page ${page} ${detail}`, options)
    this.name = 'AuthoredFilmError'
  }
}

const filmSchema = z.object({
  duration: z.number(),
  fps: z.number(),
  width: z.number().default(DEFAULT_SIZE.width),
  height: z.number().default(DEFAULT_SIZE.height),
})

/** A rectangle of the frame, in pixels. */
export type Region = { x: number; y: number; width: number; height: number }

/**
 * Runs before any script of the page: Math.random draws one fixed sequence and Date stands at one
 * instant, so every page the renderer opens, one per worker in a parallel render, draws the same
 * picture for an instant and the segments join without a jump. performance.now is left alone: it
 * only times work and the renderer measures paint cost with it.
 */
const FIXED_CHANCE_AND_CLOCK = `(() => {
  let seed = 0x2f6b4a1d;
  Math.random = () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const RealDate = Date;
  const fixed = RealDate.UTC(2026, 0, 1);
  class FixedDate extends RealDate {
    constructor(...args) { if (args.length === 0) super(fixed); else super(...args); }
    static now() { return fixed; }
  }
  globalThis.Date = FixedDate;
})()`

/**
 * Runs before any script of the page: text is drawn from its outlines as they are, without hinting
 * bending the stems onto whole pixels. Hinting redraws each letter in another shape at every size,
 * so under a slow zoom the letters visibly boil; measured on a camera drifting from 1x to 1.074x,
 * the shape of a line of text varied 4.1% between frames with it and 1.2% without. The rule has
 * no specificity and comes first, so any `text-rendering` the page sets for itself wins.
 */
const TEXT_FROM_OUTLINES = `(() => {
  const add = () => {
    const style = document.createElement('style');
    style.textContent = ':where(html) { text-rendering: geometricPrecision; }';
    document.documentElement.prepend(style);
  };
  if (document.documentElement) add();
  else new MutationObserver((_, observer) => {
    if (!document.documentElement) return;
    observer.disconnect();
    add();
  }).observe(document, { childList: true });
})()`

export type AuthoredFilm = {
  duration: number
  /** The page's size in pixels, as it declares it; every frame is this size. */
  width: number
  height: number
  /** Lossless PNG of the instant `t`, in seconds. */
  frame(t: number): Promise<Buffer>
  /** Lossless PNG of the page as it stands, without seeking: the whole frame, or one region of it. */
  capture(region?: Region): Promise<Buffer>
  /** Requests the page made that were refused because they left its folder. */
  blockedRequests(): string[]
  /** Runs `script` (an expression) in the page and returns its value. */
  evaluate(script: string): Promise<unknown>
  close(): Promise<void>
}

/**
 * Opens the page offline in `language` (passed as `?lang=`) at the size it declares, 1920x1080
 * unless it says otherwise, and waits up to `readyMs` for it to say it is ready. With `supersample`
 * 2, every capture is drawn at twice the size, each CSS pixel as 2x2 device pixels.
 */
export async function openAuthoredFilm(
  page: string,
  language?: string,
  readyMs = 30_000,
  supersample: Supersample = 1,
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
    await tab.setViewport({ ...DEFAULT_SIZE, deviceScaleFactor: supersample })
    await tab.evaluateOnNewDocument(FIXED_CHANCE_AND_CLOCK)
    await tab.evaluateOnNewDocument(TEXT_FROM_OUTLINES)
    const blocked: string[] = []
    await tab.setRequestInterception(true)
    tab.on('request', (request) => {
      // The page's own folder, and images it carries inline (a data URL never leaves the page).
      const url = request.url()
      if (url.startsWith('file://') || url.startsWith('data:')) return void request.continue()
      blocked.push(url)
      void request.abort()
    })
    const errors: string[] = []
    tab.on('pageerror', (error) => errors.push(String(error)))
    const query = new URLSearchParams({ render: '1', ...(language ? { lang: language } : {}) })
    const load = async () => {
      errors.length = 0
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
      if (!declared.success)
        throw new AuthoredFilmError(page, 'has no window.FILM { duration, fps }')
      return declared.data
    }
    const declared = await load()
    const { duration, fps, width, height } = declared
    if (!(duration > 1 && duration <= MAX_SECONDS) || fps !== AUTHORED_FPS)
      throw new AuthoredFilmError(
        page,
        `declares duration ${duration} and fps ${fps}; it must last 1 to ${MAX_SECONDS} s at ${AUTHORED_FPS} fps`,
      )
    if (!FILM_SIZES.some((size) => size.width === width && size.height === height))
      throw new AuthoredFilmError(
        page,
        `declares the size ${width}x${height}; it can be ${FILM_SIZES.map((size) => `${size.width}x${size.height}`).join(', ')}`,
      )
    // A page lays itself out for the window it opens in, so another size opens it again.
    if (width !== DEFAULT_SIZE.width || height !== DEFAULT_SIZE.height) {
      await tab.setViewport({ width, height, deviceScaleFactor: supersample })
      await load()
    }
    const devtools = await tab.createCDPSession()
    const capture = async (region?: Region) => {
      if (errors.length) throw new AuthoredFilmError(page, `failed: ${errors[0]}`)
      const { data } = await devtools.send('Page.captureScreenshot', {
        format: 'png',
        optimizeForSpeed: true,
        // A clip at scale 1 draws one device pixel per CSS pixel whatever the device scale, so the
        // whole frame is clipped too, at the scale it is supersampled.
        clip: region ? { ...region, scale: 1 } : { x: 0, y: 0, width, height, scale: supersample },
      })
      return Buffer.from(data, 'base64')
    }
    return {
      duration,
      width,
      height,
      async frame(t) {
        await tab.evaluate((at) => Reflect.get(window, 'seek')(at), t)
        if (errors.length) throw new AuthoredFilmError(page, `failed at ${t} s: ${errors[0]}`)
        return capture()
      },
      capture,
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

/**
 * How many device pixels a render draws for each CSS pixel, across and down. Text sits on whole
 * device pixels vertically, so a slow camera move climbs in steps of one; at 2 the steps are half
 * as tall once the frame is scaled back down. Measured on a drifting line of text, its vertical
 * wobble went from 0.28 px to 0.14 px, for about four times the capture time.
 */
export type Supersample = 1 | 2

export type AuthoredRenderOptions = {
  language?: string
  /** Browsers drawing at once, each with its own encoder; by default one per core, at most 16. */
  workers?: number
  /**
   * Motion blur drawn by the browser on each element that moves (see `./blur`), or `false` for
   * none. `shutterAngle` is how long the shutter stays open, in degrees of a frame.
   */
  motionBlur?: false | { shutterAngle?: number }
  /** Draws each frame at this many times the size and scales it back down; 1 by default. */
  supersample?: Supersample
}

/** What a render drew: the frames delivered and the pictures captured to make them. */
export type AuthoredRenderStats = {
  frames: number
  captures: number
  /** Motion blur filters drawn, summed over the frames: one for each element moving in each. */
  filtered: number
}

/** How long the shutter stays open by default, in degrees of a frame: a film camera's half. */
export const DEFAULT_SHUTTER_ANGLE = 180

/**
 * Renders the page to an H.264 MP4 at 1920x1080 and 60 fps, without sound. The timeline is cut
 * into one contiguous segment per worker; each worker pipes its frames straight into its own
 * encoder, and the segments are joined without re-encoding. The file reaches `output` only once
 * every segment is done.
 */
export async function renderAuthoredFilm(
  page: string,
  output: string,
  {
    language,
    workers = Math.min(16, availableParallelism()),
    motionBlur = {},
    supersample = 1,
  }: AuthoredRenderOptions = {},
): Promise<AuthoredRenderStats> {
  const shutterAngle = motionBlur === false ? 0 : (motionBlur.shutterAngle ?? DEFAULT_SHUTTER_ANGLE)
  if (!Number.isInteger(workers) || workers < 1)
    throw new RangeError(`workers ${workers} must be a positive integer`)
  if (!(shutterAngle >= 0 && shutterAngle <= 360))
    throw new RangeError(`shutterAngle ${shutterAngle} must be between 0 and 360 degrees`)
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
        renderSegment(page, language, work, index, first, last, shutterAngle / 360, supersample),
      ),
    )
    await writeFile(join(work, 'parts.txt'), parts.map((p) => `file '${p.part}'\n`).join(''))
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
    return { frames, captures: frames, filtered: parts.reduce((sum, p) => sum + p.filtered, 0) }
  } finally {
    await rm(work, { recursive: true, force: true })
  }
}

/** Gives every element moving at `t` the filter of its streak, measured in the page. */
async function exposeMotion(film: AuthoredFilm, t: number, shutter: number): Promise<number> {
  const movers = moversSchema.parse(
    await film.evaluate(measureMoversScript(t, 1 / AUTHORED_FPS, shutter)),
  )
  await film.evaluate(applyStreaksScript(movers.map(streakOf)))
  return movers.length
}

async function renderSegment(
  page: string,
  language: string | undefined,
  dir: string,
  index: number,
  first: number,
  last: number,
  shutter: number,
  supersample: Supersample,
): Promise<{ part: string; filtered: number }> {
  const part = join(dir, `part-${String(index).padStart(3, '0')}.mp4`)
  const film = await openAuthoredFilm(page, language, undefined, supersample)
  // Averaging each 2x2 block back into one pixel, so a supersampled frame keeps every half step.
  const downscale = supersample === 1 ? '' : `scale=${film.width}:${film.height}:flags=area,`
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
      String(AUTHORED_FPS),
      '-i',
      '-',
      '-vf',
      `${downscale}scale=out_color_matrix=bt709:out_range=tv,format=yuv420p`,
      '-an',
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
  let filtered = 0
  try {
    if (shutter > 0) await film.evaluate(blurRuntimeScript)
    for (let frame = first; frame < last; frame++) {
      const at = frame / AUTHORED_FPS
      if (shutter > 0) filtered += await exposeMotion(film, at, shutter)
      const png = shutter > 0 ? await film.capture() : await film.frame(at)
      if (pipeError) throw pipeError
      if (!encoder.stdin.write(png)) await once(encoder.stdin, 'drain')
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
  return { part, filtered }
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

/**
 * The YAVG values ffmpeg's signalstats prints, one per frame, in order. A value near 0 comes in
 * exponent form (1.73611e-05), and read without its exponent it would count as movement.
 */
export function signalAverages(log: string): number[] {
  return [...log.matchAll(/YAVG=(\d+(?:\.\d+)?(?:e[-+]?\d+)?)/g)].map((m) => Number(m[1]))
}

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
  /** Video frames a full decode reads, so a lost or doubled segment shows against seconds × fps. */
  frames: number
  /** What the decoder reported while reading every frame; empty when the file decodes clean. */
  decodeErrors: string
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
  const differences = signalAverages(motion.stdout).slice(1)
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
  const decode = await run(
    'ffprobe',
    // prettier-ignore
    ['-v', 'error', '-select_streams', 'v:0', '-count_frames', '-show_entries', 'stream=nb_read_frames', '-of', 'csv=p=0', file],
    { maxBuffer: 16 * 1024 * 1024 },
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
    frames: Number(decode.stdout.trim()),
    decodeErrors: decode.stderr.trim(),
  }
}

/**
 * The scene change score above which the whole frame jumps at once, as a hard cut does. A film in
 * one continuous world never comes near it: the two Platewise films of 2026-12-23 peak at 3.45.
 */
export const SCENE_JUMP_SCORE = 8

/** The instants, in seconds, where the picture of `file` jumps as a whole (ffmpeg scdet). */
export async function sceneJumps(file: string, score = SCENE_JUMP_SCORE): Promise<number[]> {
  const { stderr } = await run(
    'ffmpeg',
    // prettier-ignore
    ['-hide_banner', '-nostats', '-nostdin', '-i', file, '-map', '0:v:0', '-vf', `scdet=threshold=${score}`, '-f', 'null', '-'],
    { maxBuffer: 16 * 1024 * 1024 },
  )
  return [...stderr.matchAll(/lavfi\.scd\.time:\s*([\d.]+)/g)].map((m) => Number(m[1]))
}

/** The least a frame must differ from each neighbour, as a mean on a 0 to 255 scale, to be a pop. */
const POP_DIFFERENCE = 1
/** Its neighbours, and the frames around them, change at most this share of that difference. */
const POP_CALM_SHARE = 0.25

/**
 * The mean difference, at 320x180, of each frame of `file` from the frame before it (`next`) and
 * from the frame two before it (`across`), from one decode.
 */
async function frameDifferences(file: string): Promise<{ next: number[]; across: number[] }> {
  const dir = await mkdtemp(join(tmpdir(), 'pops-'))
  try {
    const nextLog = join(dir, 'next.txt')
    const acrossLog = join(dir, 'across.txt')
    const graph = [
      '[0:v]scale=320:180,format=gray,split=3[n][a][b]',
      `[n]tblend=all_mode=difference,signalstats,metadata=print:key=lavfi.signalstats.YAVG:file=${nextLog}`,
      '[b]trim=start_frame=2,setpts=PTS-STARTPTS[c]',
      `[a][c]blend=all_mode=difference:shortest=1,signalstats,metadata=print:key=lavfi.signalstats.YAVG:file=${acrossLog}`,
    ].join(';')
    // prettier-ignore
    await run('ffmpeg', ['-v', 'error', '-nostdin', '-i', file, '-an', '-filter_complex', graph, '-f', 'null', '-'])
    const values = async (log: string) => signalAverages(await readFile(log, 'utf8'))
    return { next: await values(nextLog), across: await values(acrossLog) }
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}

/**
 * The frames of `file` that pop: one frame that differs from both neighbours while they match
 * each other and the frames around them hold still, as an element shown or moved for a single
 * frame does. A shake moves the frames around it too, so it is not one.
 */
export async function framePops(file: string): Promise<number[]> {
  // next[k] is frame k+1 against frame k; across[k] is frame k+2 against frame k.
  const { next, across } = await frameDifferences(file)
  const pops: number[] = []
  for (let i = 2; i + 1 < next.length; i++) {
    const into = next[i - 1] ?? 0
    const out = next[i] ?? 0
    const change = Math.min(into, out)
    const calm = change * POP_CALM_SHARE
    const before = next[i - 2] ?? 0
    const after = next[i + 1] ?? 0
    if (change >= POP_DIFFERENCE && (across[i - 1] ?? 0) <= calm && before <= calm && after <= calm)
      pops.push(i)
  }
  return pops
}

/**
 * How much edge a frame needs, as the mean of ffmpeg's edgedetect at 320x180 on a 0 to 255
 * scale, to show anything. The first frame of a film that fades from black measures 0. Of five
 * Anthropic launch films, four open on a frame measuring 0.06 to 7.8 and one opens blank.
 */
export const BLANK_FRAME_EDGES = 0.03

export class FrameMeasureError extends Error {
  override name = 'FrameMeasureError'
}

/** Whether the picture in `png` shows nothing: one flat colour, black or not, with no edge in it. */
export async function frameIsBlank(png: Uint8Array): Promise<boolean> {
  const child = spawn('ffmpeg', [
    '-v',
    'error',
    '-f',
    'image2pipe',
    '-i',
    '-',
    '-vf',
    'scale=320:180,format=gray,edgedetect,signalstats,metadata=print:key=lavfi.signalstats.YAVG:file=-',
    '-f',
    'null',
    '-',
  ])
  let stdout = ''
  let stderr = ''
  child.stdout.on('data', (chunk: Buffer) => (stdout += chunk.toString()))
  child.stderr.on('data', (chunk: Buffer) => (stderr += chunk.toString()))
  child.stdin.end(png)
  const [code] = await once(child, 'close')
  const edges = signalAverages(stdout)[0] ?? Number.NaN
  if (code !== 0 || Number.isNaN(edges))
    throw new FrameMeasureError(
      `ffmpeg could not measure a frame (exit ${String(code)}): ${stderr.trim()}`,
    )
  return edges < BLANK_FRAME_EDGES
}

/**
 * Lays `slides` (PNG files of `size`) out as one PDF, a page of exactly that size per slide, in
 * order: the document LinkedIn shows as a carousel. Chrome prints it, so it needs nothing new.
 */
export async function stillsToPdf(
  slides: readonly string[],
  size: { width: number; height: number },
  output: string,
): Promise<void> {
  const browser = await puppeteer.launch({
    executablePath: CHROME,
    args: ['--no-sandbox', '--disable-dev-shm-usage', '--force-color-profile=srgb'],
    timeout: 120_000,
  })
  try {
    const tab = await browser.newPage()
    const pages = slides.map((file) => `<img src="${pathToFileURL(file).href}">`).join('')
    await tab.goto(pathToFileURL(dirname(output)).href)
    await tab.setContent(
      `<!doctype html><style>@page{size:${size.width}px ${size.height}px;margin:0}html,body{margin:0}img{display:block;width:${size.width}px;height:${size.height}px;break-after:page}img:last-child{break-after:auto}</style>${pages}`,
      { waitUntil: 'load' },
    )
    await mkdir(dirname(output), { recursive: true })
    await tab.pdf({
      path: output,
      width: `${size.width}px`,
      height: `${size.height}px`,
      printBackground: true,
      preferCSSPageSize: true,
    })
  } finally {
    await browser.close()
  }
}
