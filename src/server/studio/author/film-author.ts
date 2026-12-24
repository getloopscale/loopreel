/**
 * The film author: one bot writes the whole film as one HTML page, looks at its own frames and
 * fixes them until the film holds, the way the reference film was made. The other crafts hand it
 * locked material (brief, story, screens); none of them draws inside its frames.
 *
 * The bot works in a folder of its own with file tools confined to it, a tool that shows it any
 * instants of the film as one contact sheet, and a tool that checks the page the way the renderer
 * will draw it.
 */
import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { access, appendFile, cp, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { promisify } from 'node:util'

import { Tool, type CustomTool } from 'loopzero-sdk'
import { createEditFileTool, createReadFileTool, createWriteFileTool } from 'loopzero-sdk-tools'
import { z } from 'zod'

import {
  authoredStills,
  frameIsBlank,
  openAuthoredFilm,
  paintCost,
  type AuthoredFilm as OpenFilm,
} from '@loopreel/render'
import { BotDidNotSubmitError, runStudioBot } from '../team/ask'
import { CAROUSEL_CRAFT } from './carousel-craft'
import { FILM_AUTHOR_CRAFT } from './craft'
import { imageRequestSchema, type MakeImages, MOST_IMAGES } from './images'
import { asData } from '../team/notes'
import { CueError, cuesOf, tempoOf, type Cue, type SoundKind } from '../sound/cues'
import { TEMPO_MAX_BPM, TEMPO_MIN_BPM } from '../composer/tempo'
import {
  closingHoldStart,
  FREEZE_NOISE,
  frozenSpans,
  STILL_SECONDS,
  stillProblems,
  type Span,
} from '../director/floor'

const run = promisify(execFile)

/** The kit, the starting page and the fonts every authored film begins from. */
export const FILM_AUTHOR_ASSETS = resolve(
  process.env.LOOPREEL_ASSETS_DIR ?? 'assets',
  'film-author',
)

/** The page the renderer opens inside the author's folder. */
export const FILM_PAGE = 'index.html'

/** Languages an authored film is drawn in, from the same page. */
export const FILM_LANGUAGES = ['en-US', 'pt-BR'] as const
export type FilmLanguage = (typeof FILM_LANGUAGES)[number]

export type FilmLimits = { minSeconds: number; maxSeconds: number }

/**
 * What the author makes: a film or a carousel. Each has its starting page, its craft, its length
 * (a carousel's slides are its seconds), the size its page must declare, and whether it plays sound
 * cues and carries a note for the score.
 */
export type AuthoredPiece = {
  template: string
  craft: string
  limits: FilmLimits
  size: { width: number; height: number }
  sound: boolean
  /** A piece that plays in time, so each line must stay long enough to read; a carousel is stills. */
  moving: boolean
}

export const FILM_PIECE: AuthoredPiece = {
  template: 'template.html',
  craft: FILM_AUTHOR_CRAFT,
  limits: { minSeconds: 35, maxSeconds: 45 },
  size: { width: 1920, height: 1080 },
  sound: true,
  moving: true,
}

/** A carousel of 5 to 10 slides, 4:5 (portrait) or 1:1 (square). */
export function carouselPiece(format: 'portrait' | 'square'): AuthoredPiece {
  return {
    template: 'carousel.html',
    craft: CAROUSEL_CRAFT,
    limits: { minSeconds: 5, maxSeconds: 10 },
    size: format === 'square' ? { width: 1080, height: 1080 } : { width: 1080, height: 1350 },
    sound: false,
    moving: false,
  }
}

/** A done film carries its note for the sound designer; a carousel has no sound and no note. */
export function soundNoteProblems(piece: AuthoredPiece, music: string | undefined): string[] {
  return piece.sound && !music
    ? ['a done film carries `music`, your note to the sound designer']
    : []
}

/**
 * Puts the kit, the fonts and, when the folder has no page yet, the piece's starting page into
 * `dir`. A page already there is the author's work and is kept.
 */
export async function prepareFilmFolder(
  dir: string,
  piece: AuthoredPiece = FILM_PIECE,
): Promise<void> {
  await cp(join(FILM_AUTHOR_ASSETS, 'kit.js'), join(dir, 'kit.js'))
  await cp(join(FILM_AUTHOR_ASSETS, 'fonts'), join(dir, 'fonts'), { recursive: true })
  const page = join(dir, FILM_PAGE)
  if (!(await exists(page))) await cp(join(FILM_AUTHOR_ASSETS, piece.template), page)
}

/** The plan the author writes before any code, in its folder. */
export const PLAN = 'PLAN.md'

const exists = (file: string) =>
  access(file).then(
    () => true,
    () => false,
  )

/** Most instants one look may ask for: one contact sheet of four columns. */
export const MOST_INSTANTS = 12
const COLUMNS = 4
const CELL_WIDTH = 640
const CELL_HEIGHT = 360

/**
 * Draws `times` of the film in `dir` in `language` and tiles them, in the order given, into one
 * JPEG with each instant's time written in its corner. Returns the JPEG.
 */
export async function contactSheetOfFilm(
  dir: string,
  times: readonly number[],
  language: FilmLanguage,
): Promise<Buffer> {
  if (times.length < 1 || times.length > MOST_INSTANTS)
    throw new RangeError(`a look takes 1 to ${MOST_INSTANTS} instants, not ${times.length}`)
  const work = await mkdtemp(join(dir, '.look-'))
  try {
    const stills = await authoredStills(join(dir, FILM_PAGE), times, work, language)
    const font = join(FILM_AUTHOR_ASSETS, 'fonts', 'Inter.ttf').replaceAll(':', '\\:')
    const cells = stills.map(
      (_, i) =>
        `[${i}:v]scale=${CELL_WIDTH}:${CELL_HEIGHT}:force_original_aspect_ratio=decrease,pad=${CELL_WIDTH}:${CELL_HEIGHT}:(ow-iw)/2:(oh-ih)/2,drawtext=fontfile=${font}:text='${times[i]?.toFixed(2)} s':x=12:y=10:fontsize=26:fontcolor=white:box=1:boxcolor=black@0.6:boxborderw=6[c${i}]`,
    )
    const rows = Math.ceil(stills.length / COLUMNS)
    // Fill the last row with black cells so the sheet stays a grid.
    const blanks = rows * COLUMNS - stills.length
    const blankCells = Array.from(
      { length: blanks },
      (_, i) => `color=c=black:s=${CELL_WIDTH}x${CELL_HEIGHT}:d=1[b${i}]`,
    )
    const labels = [
      ...stills.map((_, i) => `[c${i}]`),
      ...Array.from({ length: blanks }, (_, i) => `[b${i}]`),
    ]
    const layout = labels
      .map((_, i) => `${(i % COLUMNS) * CELL_WIDTH}_${Math.floor(i / COLUMNS) * CELL_HEIGHT}`)
      .join('|')
    const sheet = join(work, 'sheet.jpg')
    await run('ffmpeg', [
      '-nostdin',
      '-v',
      'error',
      '-y',
      ...stills.flatMap((file) => ['-i', file]),
      '-filter_complex',
      [
        ...cells,
        ...blankCells,
        `${labels.join('')}xstack=inputs=${labels.length}:layout=${layout}[out]`,
      ].join(';'),
      '-map',
      '[out]',
      '-frames:v',
      '1',
      '-q:v',
      '3',
      sheet,
    ])
    return await readFile(sheet)
  } finally {
    await rm(work, { recursive: true, force: true })
  }
}

/** What the film must be before it may be rendered. */
export type FilmCheck = {
  duration: number
  msPerFrame: number
  msPerFrameWithoutFilters: number
  /** Every reason the film may not be rendered yet; empty when it may. */
  problems: string[]
}

/** A frame may take at most this many times longer to paint than the same frame without filters. */
export const PAINT_RATIO_MAX = 2

/** Fewer cues than this and the film plays silent under its score while the product works. */
export const MIN_CUES = 6

/** What is wrong with the sound cues a page declared, in one language. */
/**
 * The sounds of a film's big moments, an arrival, a card landing, the result: each lands on a
 * beat of the score. The small sounds of the interface stay where the hand acts.
 */
const BEAT_SOUNDS: readonly SoundKind[] = ['whoosh', 'pop', 'success']
/** How far from a beat a big moment may land, in seconds: a frame and a half at 60 fps. */
const BEAT_TOLERANCE_SECONDS = 1.5 / 60

/**
 * The rules of the sound around the cues: `success` marks the one result the film builds to, and
 * the closing hold carries the score alone.
 */
export function soundRuleProblems(
  cues: readonly Cue[],
  duration: number,
  language: string,
): string[] {
  const problems: string[] = []
  const results = cues.filter((cue) => cue.sound === 'success')
  if (results.length > 1)
    problems.push(
      `${language}: the film plays success ${results.length} times (at ${results.map((cue) => `${cue.t.toFixed(2)} s`).join(', ')}); keep it for the one result the film builds to and give the others pop or toggle`,
    )
  const closing = closingHoldStart(duration)
  for (const cue of cues.filter((c) => c.t >= closing))
    problems.push(
      `${language}: the ${cue.sound} at ${cue.t.toFixed(2)} s plays in the closing hold, from ${closing.toFixed(2)} s; the ending carries the score alone, so move the action before it`,
    )
  return problems
}

/** Each big moment of `cues` more than {@link BEAT_TOLERANCE_SECONDS} off a beat of `bpm`. */
export function offBeatProblems(cues: readonly Cue[], bpm: number, language: string): string[] {
  const beat = 60 / bpm
  const problems: string[] = []
  for (const cue of cues) {
    if (!BEAT_SOUNDS.includes(cue.sound)) continue
    const nearest = Math.round(cue.t / beat) * beat
    const off = Math.abs(cue.t - nearest)
    if (off > BEAT_TOLERANCE_SECONDS)
      problems.push(
        `${language}: the ${cue.sound} at ${cue.t} s is ${off.toFixed(2)} s off the beat of ${bpm} BPM; move it and its action to ${Number(nearest.toFixed(3))} s, a multiple of ${Number(beat.toFixed(4))} s`,
      )
  }
  return problems
}

function cueProblems(
  declared: { cues: unknown; bpm: unknown },
  duration: number,
  language: string,
): string[] {
  let cues: Cue[]
  try {
    cues = cuesOf(declared.cues, duration)
  } catch (error) {
    if (error instanceof CueError) return [`${language}: ${error.message}`]
    throw error
  }
  const problems: string[] = soundRuleProblems(cues, duration, language)
  if (cues.length < MIN_CUES)
    problems.push(
      `${language}: the page declares ${cues.length} sound cues; at least ${MIN_CUES}, one for each click, keystroke run, card landing or notification on screen`,
    )
  try {
    const bpm = tempoOf(declared.bpm)
    if (bpm === undefined)
      problems.push(
        `${language}: declare window.FILM.bpm, the tempo the film is cut to, a whole number of ${TEMPO_MIN_BPM} to ${TEMPO_MAX_BPM}; the score is laid on it`,
      )
    else problems.push(...offBeatProblems(cues, bpm, language))
  } catch (error) {
    if (!(error instanceof CueError)) throw error
    problems.push(`${language}: ${error.message}`)
  }
  return problems
}

/**
 * How many frames a second the page is drawn at to find where nothing moves: enough that a hold of
 * {@link STILL_SECONDS} spans two of them. Measured on a delivered film, it finds the holds the
 * rendered film's floor names.
 */
const HOLD_SAMPLE_FPS = 10

/** The stretches of the page where nothing moves, measured as the floor measures the rendered film. */
async function stillSpans(film: OpenFilm): Promise<Span[]> {
  const dir = await mkdtemp(join(tmpdir(), 'holds-'))
  try {
    const count = Math.floor(film.duration * HOLD_SAMPLE_FPS)
    for (let i = 0; i <= count; i++)
      await writeFile(
        join(dir, `f-${String(i).padStart(5, '0')}.png`),
        await film.frame(i / HOLD_SAMPLE_FPS),
      )
    // prettier-ignore
    const { stderr } = await run('ffmpeg', ['-hide_banner', '-nostats', '-nostdin', '-framerate', String(HOLD_SAMPLE_FPS), '-i', join(dir, 'f-%05d.png'), '-vf', `freezedetect=n=${FREEZE_NOISE}:d=${STILL_SECONDS}`, '-f', 'null', '-'])
    return frozenSpans(stderr)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}

/** How many instants, spread over the film, the seek check draws in both directions. */
const SEEK_PROBES = 8

/**
 * The first instant whose picture depends on what was drawn before it, or undefined when none does.
 * The probes are drawn from the last to the first while the page is fresh, then from the first to
 * the last, as a worker of a parallel render that starts mid film and one that starts at 0 would.
 */
async function seekDrift(film: OpenFilm): Promise<number | undefined> {
  const probes = Array.from({ length: SEEK_PROBES }, (_, i) =>
    Number((((i + 0.5) * film.duration) / SEEK_PROBES).toFixed(2)),
  )
  const backwards = new Map<number, Buffer>()
  for (const t of [...probes].reverse()) backwards.set(t, await film.frame(t))
  for (const t of probes)
    if (!(await film.frame(t)).equals(backwards.get(t) ?? Buffer.alloc(0))) return t
  return undefined
}

/**
 * Checks the page the way the renderer will draw it, in every language: it gets ready, declares a
 * length within `limits`, reaches nothing outside its folder, draws the same picture for an
 * instant whatever was drawn before, and paints a frame without filters doubling the time.
 */
export async function checkFilm(
  dir: string,
  limits: FilmLimits,
  piece: AuthoredPiece = FILM_PIECE,
): Promise<FilmCheck> {
  const page = join(dir, FILM_PAGE)
  const problems: string[] = []
  let duration = 0
  for (const language of FILM_LANGUAGES) {
    let film
    try {
      film = await openAuthoredFilm(page, language)
    } catch (error) {
      problems.push(`${language}: ${error instanceof Error ? error.message : String(error)}`)
      continue
    }
    try {
      duration = film.duration
      if (film.width !== piece.size.width || film.height !== piece.size.height)
        problems.push(
          `${language}: the page is ${film.width}x${film.height}; it must be ${piece.size.width}x${piece.size.height}`,
        )
      if (film.duration < limits.minSeconds || film.duration > limits.maxSeconds)
        problems.push(
          `${language}: the film lasts ${film.duration} s; it must last ${limits.minSeconds} to ${limits.maxSeconds} s`,
        )
      const drift = await seekDrift(film)
      if (drift !== undefined)
        problems.push(
          `${language}: the frame at ${drift.toFixed(2)} s differs when drawn after the later instants rather than the earlier ones; seek(t) must draw from t alone`,
        )
      if (await frameIsBlank(await film.frame(0)))
        problems.push(
          `${language}: the first frame is blank; players show it before play, so open on the first composed frame and fade only at the end`,
        )
      // Motion is the same in both languages, so the first one is measured.
      if (piece.moving && language === FILM_LANGUAGES[0])
        for (const problem of stillProblems(await stillSpans(film), film.duration))
          problems.push(`${language}: ${problem}`)
      const reading = await readingProblems(film, language, piece.moving)
      problems.push(...reading.problems)
      problems.push(...(await contrastProblems(film, language, reading.moments)))
      if (piece.sound)
        problems.push(
          ...cueProblems(
            {
              cues: await film.evaluate('window.FILM.cues'),
              bpm: await film.evaluate('window.FILM.bpm'),
            },
            film.duration,
            language,
          ),
        )
      for (const url of new Set(film.blockedRequests()))
        problems.push(`${language}: the page requested ${url}; use only files in its own folder`)
    } finally {
      await film.close()
    }
  }
  if (problems.length > 0) return { duration, msPerFrame: 0, msPerFrameWithoutFilters: 0, problems }
  const cost = await paintCost(page, FILM_LANGUAGES[0])
  if (cost.msPerFrame > PAINT_RATIO_MAX * cost.msPerFrameWithoutFilters)
    problems.push(
      `a frame takes ${cost.msPerFrame.toFixed(0)} ms to paint, ${(cost.msPerFrame / cost.msPerFrameWithoutFilters).toFixed(1)} times the ${cost.msPerFrameWithoutFilters.toFixed(0)} ms it takes without filters (${cost.filteredElements} filtered elements); remove CSS filter, backdrop-filter and SVG filter`,
    )
  return {
    duration,
    msPerFrame: cost.msPerFrame,
    msPerFrameWithoutFilters: cost.msPerFrameWithoutFilters,
    problems,
  }
}

/** Where the contact sheets the author looked at are kept, inside its folder. */
export const LOOKS = '.looks'

const lookResult = z.union([
  z.object({ ok: z.literal(true), file: z.string() }),
  z.object({ ok: z.literal(false), error: z.string() }),
])

/** How often the reading checks sample the film. */
const READING_STEP = 0.1
/** Text whose line box is shorter than this on the frame is too small to read in a film. */
export const SMALL_TEXT_PX = 20
/** A frame is unreadable when this share of the characters on it is small. */
const SMALL_SHARE = 0.6
/** Fewer characters than this on a frame is a label or two, not a screen to read. */
const SMALL_MIN_CHARACTERS = 40
/** An unreadable stretch shorter than this is a camera passing through a wide view. */
export const SMALL_MAX_SECONDS = 1

/** The product must be on screen at least this share of the film. */
export const PRODUCT_MIN_SHARE = 0.7
/** A product element counts as on screen when this share of the frame shows it. */
const PRODUCT_MIN_AREA = 0.15

/**
 * Text under this height reads on a texture only from a solid panel or clear space: brand guides
 * put text over a pattern on a solid container, and the kit's textures are quiet enough for
 * headlines alone. The brand mark pattern is the exception: no word may sit on it, as no word may
 * sit in a logo's clear space.
 */
export const BARE_TEXT_PX = 40

/** A background whose alpha is at least this hides the texture behind it. */
const SOLID_ALPHA = 0.85

const readingSample = z.object({
  overlaps: z.array(z.tuple([z.string(), z.string()])),
  read: z.array(z.string()),
  bare: z.string().nullable(),
  characters: z.number(),
  small: z.number(),
  productMarked: z.boolean(),
  product: z.boolean(),
})

/**
 * Runs in the page after `seek(t)`. The story lines are the `.h` elements: two of them visible at
 * once over each other is a line fading in on top of the last one. Every visible text node counts
 * its characters, and those whose line box on the frame is shorter than the small limit.
 */
const READING_SCRIPT = (t: number) => `(() => {
  window.seek(${t});
  const seen = (e) => {
    let o = 1;
    for (let n = e; n && n.nodeType === 1; n = n.parentElement) {
      const s = getComputedStyle(n);
      if (s.display === 'none' || s.visibility === 'hidden') return 0;
      o *= Number(s.opacity);
    }
    return o;
  };
  const lines = [...document.querySelectorAll('.h')]
    .filter((e) => e.textContent.trim() && seen(e) > 0.05)
    .map((e) => ({ text: e.textContent.trim().slice(0, 40), r: e.getBoundingClientRect() }));
  // A story line is on screen to read while it shows at half opacity or more, inside the frame;
  // the viewer starts on its first word, so a word by word reveal counts from its start.
  const onScreen = (e) => {
    const r = e.getBoundingClientRect();
    return seen(e) >= 0.5 && r.left >= 0 && r.top >= 0 && r.right <= innerWidth && r.bottom <= innerHeight;
  };
  const read = [...document.querySelectorAll('.h')]
    .filter((e) => e.textContent.trim() && onScreen(e))
    .map((e) => e.textContent.replace(/\\s+/g, ' ').trim());
  const overlaps = [];
  for (let i = 0; i < lines.length; i++)
    for (let j = i + 1; j < lines.length; j++) {
      const a = lines[i].r, b = lines[j].r;
      if (a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom)
        overlaps.push([lines[i].text, lines[j].text]);
    }
  let characters = 0, small = 0;
  const walk = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  const range = document.createRange();
  for (let node = walk.nextNode(); node; node = walk.nextNode()) {
    const length = node.textContent.trim().length;
    if (!length || !node.parentElement || seen(node.parentElement) < 0.3) continue;
    range.selectNodeContents(node);
    const box = range.getBoundingClientRect();
    if (box.width === 0 || box.right < 0 || box.bottom < 0 || box.left > innerWidth || box.top > innerHeight) continue;
    const rects = [...range.getClientRects()];
    const height = rects.length ? Math.min(...rects.map((r) => r.height)) : box.height;
    characters += length;
    if (height < ${SMALL_TEXT_PX}) small += length;
  }
  const textures = [...document.querySelectorAll('[data-texture]')].filter((e) => seen(e) > 0.05);
  const alpha = (c) => { const m = c.match(/rgba?\(([^)]+)\)/); if (!m) return 0; const p = m[1].split(',').map(Number); return p.length > 3 ? p[3] : 1; };
  let bare = null;
  if (textures.length) {
    const walkBare = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    for (let node = walkBare.nextNode(); node && bare === null; node = walkBare.nextNode()) {
      const text = node.textContent.trim();
      if (!text || !node.parentElement || seen(node.parentElement) < 0.3) continue;
      range.selectNodeContents(node);
      const rects = [...range.getClientRects()].filter((r) => r.width > 0);
      if (!rects.length) continue;
      const height = Math.min(...rects.map((r) => r.height));
      const box = range.getBoundingClientRect();
      for (const t of textures) {
        // Any text over the brand mark pattern needs space; over the others, only small text.
        if (t.dataset.texture !== 'mark' && height >= ${BARE_TEXT_PX}) continue;
        const r = t.getBoundingClientRect();
        if (!(box.left < r.right && r.left < box.right && box.top < r.bottom && r.top < box.bottom)) continue;
        // Clear space the kit cut around it, in the layer's own pixels.
        const scale = t.offsetWidth ? r.width / t.offsetWidth : 1;
        const zones = JSON.parse(t.dataset.clear || '[]');
        const x = (box.left - r.left) / scale, y = (box.top - r.top) / scale;
        const w = box.width / scale, h = box.height / scale;
        if (zones.some(([zx, zy, zw, zh]) => x >= zx && y >= zy && x + w <= zx + zw && y + h <= zy + zh)) continue;
        // A solid panel counts only between the text and the texture, not behind the texture.
        let solid = false;
        for (let n = node.parentElement; n && !n.contains(t); n = n.parentElement)
          if (alpha(getComputedStyle(n).backgroundColor) >= ${SOLID_ALPHA}) { solid = true; break; }
        if (!solid) { bare = text.slice(0, 40); break; }
      }
    }
  }
  const marked = [...document.querySelectorAll('[data-product]')];
  const product = marked.some((e) => {
    if (seen(e) < 0.3) return false;
    const r = e.getBoundingClientRect();
    const w = Math.max(0, Math.min(r.right, innerWidth) - Math.max(r.left, 0));
    const h = Math.max(0, Math.min(r.bottom, innerHeight) - Math.max(r.top, 0));
    return (w * h) / (innerWidth * innerHeight) >= ${PRODUCT_MIN_AREA};
  });
  return { overlaps, read, bare, characters, small, productMarked: marked.length > 0, product };
})()`

/** A line of one or two words reads in this long. */
const SHORT_LINE_SECONDS = 0.4
/** A longer line reads in this long plus {@link WORD_SECONDS} a word. */
const LINE_SECONDS = 0.5
const WORD_SECONDS = 0.3
/** The film's last line stays this long, so the viewer keeps it. */
const LAST_LINE_SECONDS = 2

/** A line held for less than this share of its reading time is cut off, as HyperFrames lints it. */
const READING_FLOOR = 0.75

/** How long a viewer reads `line` comfortably: the target the author's craft asks for. */
export function readingSeconds(line: string, last = false): number {
  if (last) return LAST_LINE_SECONDS
  const words = line.split(/\s+/).filter(Boolean).length
  return words <= 2 ? SHORT_LINE_SECONDS : LINE_SECONDS + WORD_SECONDS * words
}

/** The least time `line` may stay on screen before the floor calls it cut off. */
export function readingFloorSeconds(line: string, last = false): number {
  const comfortable = readingSeconds(line, last)
  return last || comfortable <= SHORT_LINE_SECONDS ? comfortable : comfortable * READING_FLOOR
}

/**
 * The instant to look at each story line: the middle of the longest stretch it is on screen, from
 * samples taken every `step` seconds.
 */
export function lineMoments(
  reads: readonly (readonly string[])[],
  step: number,
): Map<string, number> {
  const longest = new Map<string, { start: number; length: number }>()
  const running = new Map<string, number>()
  const close = (line: string, start: number, end: number) => {
    if (end - start > (longest.get(line)?.length ?? 0))
      longest.set(line, { start, length: end - start })
  }
  for (const [i, lines] of reads.entries()) {
    for (const [line, start] of running)
      if (!lines.includes(line)) {
        close(line, start, i)
        running.delete(line)
      }
    for (const line of lines) if (!running.has(line)) running.set(line, i)
  }
  for (const [line, start] of running) close(line, start, reads.length)
  const moments = new Map<string, number>()
  for (const [line, { start, length }] of longest)
    moments.set(line, Number(((start + (length - 1) / 2) * step).toFixed(2)))
  return moments
}

/**
 * The story lines a viewer cannot finish: for each line, the longest stretch it is on screen, from
 * samples taken every `step` seconds, against the least time its words need. The line still shown
 * at the film's end is its last line.
 */
export function shortLines(
  reads: readonly (readonly string[])[],
  step: number,
): { line: string; at: number; shown: number; needed: number; comfortable: number }[] {
  const longest = new Map<string, { at: number; shown: number }>()
  const running = new Map<string, number>()
  for (const [i, lines] of reads.entries()) {
    for (const [line, start] of running)
      if (!lines.includes(line)) {
        const shown = (i - start) * step
        if (shown > (longest.get(line)?.shown ?? -1)) longest.set(line, { at: start * step, shown })
        running.delete(line)
      }
    for (const line of lines) if (!running.has(line)) running.set(line, i)
  }
  const end = reads.length
  const last = new Set(running.keys())
  for (const [line, start] of running) {
    const shown = (end - start) * step
    if (shown > (longest.get(line)?.shown ?? -1)) longest.set(line, { at: start * step, shown })
  }
  return [...longest]
    .map(([line, { at, shown }]) => ({
      line,
      at,
      shown,
      needed: readingFloorSeconds(line, last.has(line)),
      comfortable: readingSeconds(line, last.has(line)),
    }))
    .filter(({ shown, needed }) => shown + 1e-6 < needed)
}

/** WCAG contrast a line needs over what is really behind it: large text, and smaller text. */
const LARGE_TEXT_CONTRAST = 3
const SMALL_TEXT_CONTRAST = 4.5
/**
 * A story line's text is at least this share of the frame's short side, so it still reads on a
 * phone in a feed (HyperFrames lints 2.6 %: 28 px on a 1080 frame).
 */
const STORY_LINE_SHARE = 0.026
/** The darkest 15 % of the background may fall to this share of the needed contrast. */
const CONTRAST_LOW_SHARE = 0.85

/**
 * WCAG contrast of a story line against the pixels behind it: `rgb` is its text colour and
 * `pixels` the RGBA bytes of its box on the frame. Pixels close to the text colour are its glyphs
 * and are left out. Returns the median and the 15th percentile, or null when no background shows.
 * Plain JavaScript on purpose: the check runs it inside the page by its source.
 */
export function boxContrast(
  rgb: readonly [number, number, number],
  pixels: ArrayLike<number>,
): { median: number; low: number } | null {
  const channel = (v: number) => {
    const c = v / 255
    return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4)
  }
  const luminance = (r: number, g: number, b: number) =>
    0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b)
  const text = luminance(rgb[0], rgb[1], rgb[2])
  const ratios: number[] = []
  for (let i = 0; i + 2 < pixels.length; i += 4) {
    const l = luminance(pixels[i] ?? 0, pixels[i + 1] ?? 0, pixels[i + 2] ?? 0)
    const ratio = (Math.max(l, text) + 0.05) / (Math.min(l, text) + 0.05)
    // A pixel within 1.15:1 of the text colour is the glyph itself or its antialiased edge.
    if (ratio >= 1.15) ratios.push(ratio)
  }
  if (!ratios.length) return null
  ratios.sort((a, b) => a - b)
  const at = (q: number) => ratios[Math.min(ratios.length - 1, Math.floor(q * ratios.length))] ?? 0
  return { median: at(0.5), low: at(0.15) }
}

/** The contrast a story line `height` pixels tall needs. */
export function neededContrast(height: number): number {
  return height >= BARE_TEXT_PX ? LARGE_TEXT_CONTRAST : SMALL_TEXT_CONTRAST
}

const contrastLine = z.object({
  text: z.string(),
  rgb: z.tuple([z.number(), z.number(), z.number()]),
  box: z.tuple([z.number(), z.number(), z.number(), z.number()]),
  height: z.number(),
})

/** Runs in the page after `seek(t)`: the story lines shown whole, their boxes and text colours. */
const CONTRAST_LINES_SCRIPT = (t: number) => `(() => {
  window.seek(${t});
  const seen = (e) => {
    let o = 1;
    for (let n = e; n && n.nodeType === 1; n = n.parentElement) {
      const s = getComputedStyle(n);
      if (s.display === 'none' || s.visibility === 'hidden') return 0;
      o *= Number(s.opacity);
    }
    return o;
  };
  const paint = document.createElement('canvas').getContext('2d');
  const resolve = (color) => {
    paint.clearRect(0, 0, 1, 1);
    paint.fillStyle = color;
    paint.fillRect(0, 0, 1, 1);
    const d = paint.getImageData(0, 0, 1, 1).data;
    return [d[0], d[1], d[2]];
  };
  return [...document.querySelectorAll('.h')]
    .filter((e) => e.textContent.trim() && seen(e) >= 0.9)
    .map((e) => {
      const r = e.getBoundingClientRect();
      const glyph = [...e.querySelectorAll('*')].find((c) => c.childElementCount === 0 && c.textContent.trim()) || e;
      const range = document.createRange();
      range.selectNodeContents(e);
      const rects = [...range.getClientRects()].filter((x) => x.width > 0);
      return {
        text: e.textContent.replace(/\\s+/g, ' ').trim(),
        rgb: resolve(getComputedStyle(glyph).color),
        box: [Math.max(0, r.left), Math.max(0, r.top), Math.min(innerWidth, r.right), Math.min(innerHeight, r.bottom)].map(Math.round),
        height: rects.length ? Math.min(...rects.map((x) => x.height)) : r.height,
      };
    })
    .filter((l) => l.box[2] - l.box[0] > 4 && l.box[3] - l.box[1] > 4);
})()`

/** Runs in the page: measures a line's capture `png` against its text colour, with {@link boxContrast}. */
const CONTRAST_MEASURE_SCRIPT = (
  png: string,
  rgb: readonly [number, number, number],
) => `(async () => {
  // A build may wrap functions in __name to keep their names; the page has no such helper.
  const __name = (f) => f;
  const boxContrast = ${boxContrast.toString()};
  const image = new Image();
  image.src = 'data:image/png;base64,${png}';
  await image.decode();
  const canvas = new OffscreenCanvas(image.width, image.height);
  const draw = canvas.getContext('2d');
  draw.drawImage(image, 0, 0);
  return boxContrast(${JSON.stringify(rgb)}, draw.getImageData(0, 0, image.width, image.height).data);
})()`

const contrastResult = z.object({ median: z.number(), low: z.number() }).nullable()

/**
 * Story lines that do not stand out from what is really behind them on the frame, each looked at
 * once at its moment: the median contrast under what the line's size needs, or its darkest part
 * under {@link CONTRAST_LOW_SHARE} of it.
 */
async function contrastProblems(
  film: OpenFilm,
  language: string,
  moments: ReadonlyMap<string, number>,
): Promise<string[]> {
  const problems: string[] = []
  for (const [text, at] of moments) {
    const lines = z.array(contrastLine).parse(await film.evaluate(CONTRAST_LINES_SCRIPT(at)))
    const line = lines.find((l) => l.text === text)
    if (!line) continue
    const [x0, y0, x1, y1] = line.box
    const png = await film.capture({ x: x0, y: y0, width: x1 - x0, height: y1 - y0 })
    const result = contrastResult.parse(
      await film.evaluate(CONTRAST_MEASURE_SCRIPT(png.toString('base64'), line.rgb)),
    )
    const least = STORY_LINE_SHARE * Math.min(film.width, film.height)
    if (line.height < least)
      problems.push(
        `${language}: the line "${text.slice(0, 60)}" is ${Math.round(line.height)} px tall at ${at.toFixed(1)} s, under the ${Math.round(least)} px a story line needs on this frame; set it larger`,
      )
    if (!result) continue
    const needed = neededContrast(line.height)
    if (result.median < needed || result.low < needed * CONTRAST_LOW_SHARE)
      problems.push(
        `${language}: the line "${text.slice(0, 60)}" stands out ${result.median.toFixed(1)}:1 from what is behind it at ${at.toFixed(1)} s (its darkest part ${result.low.toFixed(1)}:1), under the ${needed}:1 its size needs; give it a darker or lighter ground, or a solid panel`,
      )
  }
  return problems
}

/** Stretches of `times` where `flagged` holds, as [first, last] instants. */
function stretches(times: number[], flagged: boolean[]): [number, number][] {
  const found: [number, number][] = []
  let start: number | undefined
  for (const [i, t] of times.entries()) {
    if (flagged[i] && start === undefined) start = t
    if (!flagged[i] && start !== undefined) {
      found.push([start, times[i - 1] ?? start])
      start = undefined
    }
  }
  if (start !== undefined) found.push([start, times.at(-1) ?? start])
  return found
}

/**
 * What a viewer cannot read in the film in `language`: story lines that show over each other, and
 * stretches longer than {@link SMALL_MAX_SECONDS} where most of the text on screen is too small.
 * Also the moment to look at each story line, for the contrast check.
 */
async function readingProblems(
  film: { duration: number; evaluate: (script: string) => Promise<unknown> },
  language: string,
  moving: boolean,
): Promise<{ problems: string[]; moments: Map<string, number> }> {
  const times: number[] = []
  for (let t = 0; t < film.duration; t += READING_STEP) times.push(Number(t.toFixed(2)))
  const samples = []
  for (const t of times) samples.push(readingSample.parse(await film.evaluate(READING_SCRIPT(t))))
  const problems: string[] = []
  const overlapped = stretches(
    times,
    samples.map((s) => s.overlaps.length > 0),
  )
  for (const [from, to] of overlapped) {
    const pair = samples[times.indexOf(from)]?.overlaps[0] ?? ['', '']
    problems.push(
      `${language}: two story lines show over each other from ${from.toFixed(1)} s to ${to.toFixed(1)} s ("${pair[0]}" and "${pair[1]}"); let one leave before the next comes in`,
    )
  }
  for (const [from, to] of stretches(
    times,
    samples.map((s) => s.bare !== null),
  )) {
    const text = samples[times.indexOf(from)]?.bare ?? ''
    problems.push(
      `${language}: text sits right on a texture from ${from.toFixed(1)} s to ${to.toFixed(1)} s ("${text}"); text under ${BARE_TEXT_PX} px, and any text over the brand mark, needs a solid panel or clear space (Film.clearAround)`,
    )
  }
  for (const { line, at, shown, needed, comfortable } of moving
    ? shortLines(
        samples.map((s) => s.read),
        READING_STEP,
      )
    : [])
    problems.push(
      `${language}: the line "${line.slice(0, 60)}" is on screen ${shown.toFixed(1)} s from ${at.toFixed(1)} s, under the ${needed.toFixed(1)} s its words need (${comfortable.toFixed(1)} s reads comfortably); hold it longer or cut words`,
    )
  const unreadable = stretches(
    times,
    samples.map(
      (s) => s.characters >= SMALL_MIN_CHARACTERS && s.small / s.characters >= SMALL_SHARE,
    ),
  )
  if (!samples.some((s) => s.productMarked))
    problems.push(
      `${language}: no element is marked data-product, so the product's time on screen cannot be measured; add data-product to the app window, phone and every other product surface`,
    )
  else {
    const share = samples.filter((s) => s.product).length / samples.length
    if (share < PRODUCT_MIN_SHARE)
      problems.push(
        `${language}: the product is on screen in only ${Math.round(share * 100)} % of the film (at least ${PRODUCT_MIN_SHARE * 100} %, counting a data-product element that shows over ${PRODUCT_MIN_AREA * 100} % of the frame)`,
      )
  }
  for (const [from, to] of unreadable)
    if (to - from >= SMALL_MAX_SECONDS)
      problems.push(
        `${language}: the text on screen is too small to read from ${from.toFixed(1)} s to ${to.toFixed(1)} s (most of it under ${SMALL_TEXT_PX} px on the frame); push the camera in or redraw the view with fewer, larger rows`,
      )
  return {
    problems,
    moments: lineMoments(
      samples.map((s) => s.read),
      READING_STEP,
    ),
  }
}

const lookInput = z.object({
  times: z
    .array(z.number().min(0))
    .min(1)
    .max(MOST_INSTANTS)
    .describe(`Instants of the film to draw, in seconds, 1 to ${MOST_INSTANTS}.`),
  language: z.enum(FILM_LANGUAGES).default('en-US'),
})

/** The folder of the author's folder where drawn images are saved. */
export const ART = 'art'
/** The most times the author may ask for images on one film: each ask loads the model anew. */
export const MOST_IMAGE_ASKS = 3

const imagesResult = z.union([
  z.object({ ok: z.literal(true), files: z.array(z.string()) }),
  z.object({ ok: z.literal(false), error: z.string() }),
])

/**
 * The tool that draws images for the film with `make`: saved as `art/<id>.webp` in `dir` and
 * shown to the author. It refuses after {@link MOST_IMAGE_ASKS} asks.
 */
export function makeImagesTool(dir: string, make: MakeImages): CustomTool {
  let asks = 0
  return Tool.create({
    name: 'make_images',
    description: `Draws up to ${MOST_IMAGES} images for the film with an image model and saves each as ${ART}/<id>.webp in your folder, then shows them to you. Only for what HTML cannot draw well: an illustration, a rendered object, a texture or a background. Never a product screen, UI, a logo or words: build those in HTML. Each call takes about 2 to 4 minutes and you have ${MOST_IMAGE_ASKS} calls per film, so ask for every image you need at once. Place an image with <img src="${ART}/<id>.webp">.`,
    inputSchema: z.object({ images: imageRequestSchema }),
    handler: async ({ images }, ctx) => {
      if (asks >= MOST_IMAGE_ASKS)
        return JSON.stringify({
          ok: false,
          error: `you have used all ${MOST_IMAGE_ASKS} image calls for this film; reuse the images in ${ART}/ or build the rest in HTML`,
        })
      asks += 1
      try {
        const drawn = await make(images, ctx?.signal)
        await mkdir(join(dir, ART), { recursive: true })
        const files: string[] = []
        for (const { id, webp } of drawn) {
          const file = `${ART}/${id}.webp`
          await writeFile(join(dir, file), webp)
          files.push(file)
        }
        return JSON.stringify({ ok: true, files })
      } catch (error) {
        return JSON.stringify({
          ok: false,
          error: error instanceof Error ? error.message : String(error),
        })
      }
    },
    toModelOutput: (output) => {
      const result = imagesResult.parse(JSON.parse(output))
      if (!result.ok) return `No images were drawn: ${result.error}`
      return result.files.flatMap((file) => [
        { type: 'text' as const, text: file },
        {
          type: 'image' as const,
          source: {
            type: 'base64' as const,
            media_type: 'image/webp',
            data: readFileSync(join(dir, file)).toString('base64'),
          },
        },
      ])
    },
  })
}

/**
 * The tools the film author works with in `dir`: read, write and edit files there, look at
 * instants of the film, check it before it is rendered and, given `images`, draw images for it.
 */
export function filmAuthorTools(
  dir: string,
  limits: FilmLimits,
  piece: AuthoredPiece = FILM_PIECE,
  images?: MakeImages,
): CustomTool[] {
  let looks = 0
  const look = Tool.create({
    name: 'look_at_film',
    description: `Draws the given instants of the film (${FILM_PAGE} in your folder) at its size and shows them to you as one contact sheet, four per row, each labelled with its time. Use it to judge layout, legibility, motion between instants and transitions.`,
    inputSchema: lookInput,
    // The handler keeps only the sheet's path in its result. The picture is read when it is shown,
    // so a transcript that repeats raw tool output repeats a path, not a megabyte of base64.
    handler: async ({ times, language }) => {
      try {
        const sheet = await contactSheetOfFilm(dir, times, language)
        looks += 1
        const file = join(dir, LOOKS, `look-${String(looks).padStart(3, '0')}.jpg`)
        await mkdir(join(dir, LOOKS), { recursive: true })
        await writeFile(file, sheet)
        return JSON.stringify({ ok: true, file })
      } catch (error) {
        return JSON.stringify({
          ok: false,
          error: error instanceof Error ? error.message : String(error),
        })
      }
    },
    toModelOutput: (output) => {
      const result = lookResult.parse(JSON.parse(output))
      if (!result.ok) return `The film could not be drawn: ${result.error}`
      const data = readFileSync(result.file).toString('base64')
      return [{ type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data } }]
    },
  })
  const check = Tool.create({
    name: 'check_film',
    description:
      'Checks the film the way the renderer will draw it, in both languages: ready, length, no network, deterministic seek, paint cost. Returns the problems to fix; an empty list means it may be rendered.',
    inputSchema: z.object({}),
    handler: async () => JSON.stringify(await checkFilm(dir, limits, piece)),
  })
  return [
    createReadFileTool({ projectRoot: dir, lineNumbers: true }),
    withFileState(createWriteFileTool({ projectRoot: dir }), dir),
    withFileState(createEditFileTool({ projectRoot: dir }), dir),
    look,
    check,
    ...(images ? [makeImagesTool(dir, images)] : []),
  ]
}

/**
 * `tool` whose result also names the size and hash of the file it changed. A run of edits that
 * each answer "ok" reads to LoopZero's loop detector as calls that change nothing, and it stops
 * the round in the middle of real work.
 */
export function withFileState(tool: CustomTool, dir: string): CustomTool {
  return {
    ...tool,
    handler: async (input, ctx) => {
      const result = await tool.handler(input, ctx)
      const path = typeof input.path === 'string' ? input.path : undefined
      if (typeof result !== 'string' || !path) return result
      const bytes = await readFile(resolve(dir, path)).catch(() => undefined)
      if (!bytes) return result
      const hash = createHash('sha256').update(bytes).digest('hex').slice(0, 12)
      return `${result}\n${path} is now ${bytes.length} bytes, sha256 ${hash}.`
    },
  }
}

/** What the film author hands back with the finished page. */
const authoredBeatSchema = z.object({
  /** When the beat starts and ends in the film, in seconds. */
  start: z.number().nonnegative(),
  end: z.number().positive(),
  /** What the viewer sees and reads in it. */
  text: z.string().trim().min(1).max(400),
})

const authoredFilmFields = z.object({
  title: z.string().trim().min(1).max(120),
  beats: z.array(authoredBeatSchema).min(3).max(12),
  /**
   * The author's note to the sound designer: where the film turns, where the logo lands, the mood.
   * A carousel has no sound and no note.
   */
  music: z.string().trim().min(40).max(500).optional(),
  /** What the author would fix next, if anything; an empty list when nothing. */
  open: z.array(z.string().trim().min(1).max(400)).max(10),
})

/** What is wrong with the timing of `beats`: each one ends after it starts and after the last. */
function beatProblems(beats: { start: number; end: number }[]): string[] {
  const problems: string[] = []
  for (const [i, beat] of beats.entries()) {
    if (beat.end <= beat.start) problems.push(`beat ${i + 1} ends before it starts`)
    const before = beats[i - 1]
    if (before && beat.start < before.end)
      problems.push(`beat ${i + 1} starts before beat ${i} ends`)
  }
  return problems
}

/** The finished film the author submits: its title, timed beats, music and what is still open. */
export const authoredFilmSchema = authoredFilmFields.superRefine((film, ctx) => {
  for (const message of beatProblems(film.beats))
    ctx.addIssue({ code: 'custom', path: ['beats'], message })
})
export type AuthoredFilm = z.infer<typeof authoredFilmSchema>

/**
 * What the author submits at the end of each round of work: `continue` with the notes it reads at
 * the start of the next round, or `done` with the finished film.
 */
export const roundSchema = z
  .object({
    status: z.enum(['continue', 'done']),
    /** What it did this round and what it does next. Required to continue. */
    next: z.string().trim().min(1).max(3000).optional(),
    ...authoredFilmFields.partial().shape,
  })
  .superRefine((round, ctx) => {
    if (round.status === 'continue' && !round.next)
      ctx.addIssue({ code: 'custom', path: ['next'], message: 'say what you do next round' })
    if (round.status !== 'done') return
    const film = authoredFilmSchema.safeParse(round)
    if (!film.success)
      ctx.addIssue({
        code: 'custom',
        message: `a done round carries title, beats, music and open: ${film.error.issues.map((issue) => issue.message).join('; ')}`,
      })
  })

/** The notes the author leaves itself between rounds, in its folder. */
export const NOTES = 'NOTES.md'

/** Rounds of work on one film, each starting from a fresh context and the files on disk. */
export const AUTHOR_ROUNDS = 12
/** Model turns in one round: a look and its fixes, or a stretch of writing. */
export const ROUND_TURNS = 16
/**
 * The longest the author may work on one film. The studio's models run on subscriptions that do
 * not report a cost per call, so the work is bounded by rounds, turns and time rather than dollars.
 */
export const AUTHOR_MINUTES = 150

/**
 * The note left for a round that ended without `submit_round`: what the author last said is
 * usually what it was about to do, so the next round can pick it up.
 */
export function unsubmittedRound(round: number, lastWords: string): string {
  const said = lastWords ? `\n\nYour last words in it were: ${lastWords}` : ''
  return `\n## Round ${round}\n\nThe round ended before you submitted it: it ran out of turns, or a turn had no tool call. Check what changed in your files.${said}\n`
}

/** The author used every round without submitting a finished film. */
export class FilmNotFinishedError extends Error {
  override name = 'FilmNotFinishedError'
  constructor(dir: string, rounds: number) {
    super(`the film author did not finish the film in ${dir} within ${rounds} rounds`)
  }
}

/**
 * Has the film author write the film of `brief` in `dir`, look at it and fix it, and returns what it
 * submits once `check_film` passes. The page is `dir/index.html`; render it with
 * `renderAuthoredFilm`.
 *
 * The work runs in rounds. Each round starts a fresh conversation with the brief, the craft and the
 * files on disk: the plan, the page and the notes the author left itself at the end of the round
 * before. A conversation that carried every version of a 30 KB page and every contact sheet would
 * outgrow the model's context within one film. A submission marked done while the check still
 * fails goes back to the author.
 */
export async function authorFilm(input: {
  dir: string
  brief: string
  piece?: AuthoredPiece
  limits?: FilmLimits
  /** Draws images for the film; left out, the author has no image tool. */
  images?: MakeImages
  signal?: AbortSignal
}): Promise<AuthoredFilm> {
  const piece = input.piece ?? FILM_PIECE
  const limits = input.limits ?? piece.limits
  await prepareFilmFolder(input.dir, piece)
  const signal = AbortSignal.any([
    AbortSignal.timeout(AUTHOR_MINUTES * 60_000),
    ...(input.signal ? [input.signal] : []),
  ])
  const tools = filmAuthorTools(input.dir, limits, piece, input.images)
  const notes = join(input.dir, NOTES)
  for (let round = 1; round <= AUTHOR_ROUNDS; round++) {
    const earlier = await exists(join(input.dir, PLAN))
    let submitted
    try {
      submitted = await runStudioBot({
        handle: 'film-author',
        task: piece.craft,
        message: [
          asData('brief', input.brief),
          `This is round ${round} of at most ${AUTHOR_ROUNDS}.`,
          earlier
            ? `Your folder holds ${PLAN}, ${FILM_PAGE} and ${NOTES}, the notes you left yourself at the end of each earlier round. Read ${NOTES} and ${PLAN} first, then continue the work.`
            : `Your folder holds the starting page. Begin with ${PLAN}.`,
        ].join('\n\n'),
        schema: roundSchema,
        submitWith: 'submit_round',
        beforeSubmit: async (submission) => {
          const round = roundSchema.safeParse(submission).data
          if (round?.status !== 'done') return []
          const { problems } = await checkFilm(input.dir, limits, piece)
          return [...problems, ...soundNoteProblems(piece, round.music)]
        },
        tools,
        turns: ROUND_TURNS,
        budgetUsd: Number.POSITIVE_INFINITY,
        signal,
      })
    } catch (error) {
      if (!(error instanceof BotDidNotSubmitError)) throw error
      await appendFile(notes, unsubmittedRound(round, error.lastWords))
      continue
    }
    if (submitted.status === 'done') return authoredFilmSchema.parse(submitted)
    await appendFile(notes, `\n## Round ${round}\n\n${submitted.next ?? ''}\n`)
  }
  throw new FilmNotFinishedError(input.dir, AUTHOR_ROUNDS)
}
