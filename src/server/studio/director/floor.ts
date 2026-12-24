/**
 * The mechanical floor of a delivered film: what can be measured without anyone's taste. A film
 * below it is not shown to a reviewer as finished, however good its stills look.
 */
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'

import type { Timeline } from '../../../shared/timeline'
import { LOUDNESS } from '../narrator/voice-track'

const run = promisify(execFile)

/** A stretch of the film, in seconds. */
export type Span = { start: number; end: number }

/** What ffmpeg measured in one delivered film. */
export type FilmMeasure = {
  /** Frames that are truly black (a failed render), not the dark surface of a scene. */
  black: Span[]
  /** Stretches where nothing on screen moves. */
  frozen: Span[]
  /** The sound track (voice, score or both), EBU R128. */
  loudness: { integrated: number; truePeak: number }
}

/** A frame is black when its pixels are darker than this share of white; the dark surface is 0.07. */
const BLACK_PIXEL = 0.03
const BLACK_MIN_SECONDS = 0.25
/** Nothing moving for longer than this reads as a stuck film, not a held result. */
export const FROZEN_MAX_SECONDS = 6
/** How far the sound track may sit from the loudness the voice is mixed to. */
const LOUDNESS_TOLERANCE = 1.5
/** The share of a film that shows the product, as the brief promises it is shown. */
export const PRODUCT_SHARE_MIN = 0.7

export class FilmMeasureError extends Error {
  constructor(file: string, detail: string, options?: ErrorOptions) {
    super(`ffmpeg could not measure ${file}: ${detail}`, options)
    this.name = 'FilmMeasureError'
  }
}

const number = (text: string | undefined) => (text === undefined ? Number.NaN : Number(text))

/** How different two frames may be, as freezedetect measures it, and still show nothing moving. */
export const FREEZE_NOISE = 0.001

/** The stretches freezedetect named in `log`; one still frozen at the end runs to infinity. */
export function frozenSpans(log: string): Span[] {
  const starts = [...log.matchAll(/freeze_start:\s*([\d.]+)/g)].map((m) => number(m[1]))
  const ends = [...log.matchAll(/freeze_end:\s*([\d.]+)/g)].map((m) => number(m[1]))
  return starts.map((start, i) => ({ start, end: ends[i] ?? Number.POSITIVE_INFINITY }))
}

/** Reads the log of one ffmpeg pass with blackdetect, freezedetect and ebur128. */
export function parseMeasure(log: string): FilmMeasure {
  const black = [...log.matchAll(/black_start:\s*([\d.]+)\s+black_end:\s*([\d.]+)/g)].map((m) => ({
    start: number(m[1]),
    end: number(m[2]),
  }))
  const frozen = frozenSpans(log)
  const summary = log.slice(log.lastIndexOf('Summary:'))
  const integrated = number(/I:\s*(-?[\d.]+|-inf) LUFS/.exec(summary)?.[1])
  const truePeak = number(/Peak:\s*(-?[\d.]+|-inf) dBFS/.exec(summary)?.[1])
  return { black, frozen, loudness: { integrated, truePeak } }
}

/** Runs one ffmpeg pass over the film's picture and its sound track. */
export async function measureFilm(
  file: string,
  frozenAfter = FROZEN_MAX_SECONDS,
): Promise<FilmMeasure> {
  // prettier-ignore
  const args = [
    '-hide_banner', '-nostats', '-nostdin', '-i', file,
    '-filter_complex',
    `[0:v:0]blackdetect=d=${BLACK_MIN_SECONDS}:pix_th=${BLACK_PIXEL},freezedetect=n=${FREEZE_NOISE}:d=${frozenAfter}[v];[0:a:0]ebur128=peak=true:framelog=verbose[a]`,
    '-map', '[v]', '-map', '[a]', '-f', 'null', '-',
  ]
  let log: string
  try {
    log = (await run('ffmpeg', args, { timeout: 300_000, maxBuffer: 64 * 1024 * 1024 })).stderr
  } catch (error) {
    const out = error instanceof Error && 'stderr' in error ? String(error.stderr).trim() : ''
    throw new FilmMeasureError(file, out.slice(-600), { cause: error })
  }
  const measure = parseMeasure(log)
  if (Number.isNaN(measure.loudness.integrated))
    throw new FilmMeasureError(file, 'the loudness summary is missing from its log')
  return measure
}

type Coverage = {
  productSeconds?: readonly number[]
  stills: readonly { chapter: number; product: boolean }[]
}

function visibleSeconds(sheet: Coverage, chapter: number, length: number) {
  const measured = sheet.productSeconds?.[chapter]
  if (measured !== undefined) return Math.min(length, measured)
  // Old checkpoints have one or two stills per chapter, in time order.
  return sheet.stills.find((s) => s.chapter === chapter)?.product ? length : 0
}

export function productShare(timeline: ChapterSpans, sheet: Coverage): number {
  const shown = timeline.chapters.reduce(
    (sum, chapter, i) => sum + visibleSeconds(sheet, i, chapter.end - chapter.start),
    0,
  )
  return timeline.duration > 0 ? shown / timeline.duration : 0
}

/** The chapters of a film as spans of time; all the share checks read. */
type ChapterSpans = Pick<Timeline, 'duration'> & {
  chapters: readonly { start: number; end: number }[]
}

const seconds = (s: number) => `${s.toFixed(1)} s`

/**
 * The share check made before the render, on the storyboard: when the product holds the screen
 * less than {@link PRODUCT_SHARE_MIN} of the film, flag the chapter with the most time to recover.
 */
export function productShareProblem(
  timeline: ChapterSpans,
  sheet: Coverage,
): { chapter: number; problem: string } | undefined {
  const share = productShare(timeline, sheet)
  if (share >= PRODUCT_SHARE_MIN) return undefined
  const longest = timeline.chapters
    .map(({ start, end }, i) => ({
      i,
      length: end - start - visibleSeconds(sheet, i, end - start),
    }))
    .filter(({ length }) => length > 0)
    .sort((a, b) => b.length - a.length)[0]
  if (!longest) return undefined
  return {
    chapter: longest.i,
    problem: `the product is on screen ${Math.round(share * 100)}% of the film, below ${Math.round(PRODUCT_SHARE_MIN * 100)}%. This scene spends ${seconds(longest.length)} without a visible product screen. Show the workflow earlier or hold the result longer.`,
  }
}

/** Every way a measured film is below the floor, each said so the stage that owns it can fix it. */
export function floorProblems(measure: FilmMeasure, share: number): string[] {
  const problems: string[] = []
  for (const span of measure.black)
    problems.push(
      `the picture is black from ${seconds(span.start)} to ${seconds(span.end)}; a scene did not render`,
    )
  // A film measured finer, as the film author's stage does, holds shorter spans for its own check.
  for (const span of measure.frozen.filter((f) => f.end - f.start > FROZEN_MAX_SECONDS))
    problems.push(
      `nothing moves from ${seconds(span.start)} to ${Number.isFinite(span.end) ? seconds(span.end) : 'the end'}, longer than ${FROZEN_MAX_SECONDS} s; animate the state or cut sooner`,
    )
  const { integrated, truePeak } = measure.loudness
  if (Math.abs(integrated - LOUDNESS.integrated) > LOUDNESS_TOLERANCE)
    problems.push(
      `the sound track is ${integrated.toFixed(1)} LUFS, expected ${LOUDNESS.integrated} within ${LOUDNESS_TOLERANCE}`,
    )
  if (truePeak > LOUDNESS.truePeak + 0.5)
    problems.push(
      `the sound track peaks at ${truePeak.toFixed(1)} dBTP, above ${LOUDNESS.truePeak}`,
    )
  if (share < PRODUCT_SHARE_MIN)
    problems.push(
      `the product is on screen ${Math.round(share * 100)}% of the film, below ${PRODUCT_SHARE_MIN * 100}%; show the screen where the words stand alone`,
    )
  return problems
}

/** Nothing moving for this long, 15 frames at 60 fps, is a dead moment in a film (cinetic fails 15). */
export const STILL_SECONDS = 0.25
/** The closing frame may hold still for this share of the film, and at most {@link CLOSING_HOLD_MAX_SECONDS}. */
const CLOSING_HOLD_SHARE = 0.15
const CLOSING_HOLD_MAX_SECONDS = 3

/** Where the closing hold of a film `seconds` long starts: {@link CLOSING_HOLD_SHARE} of it, 3 s at most. */
export function closingHoldStart(seconds: number): number {
  return seconds - Math.min(CLOSING_HOLD_MAX_SECONDS, seconds * CLOSING_HOLD_SHARE)
}

/** The longest change, in seconds, that still leaves two stretches of stillness one hold: two frames. */
const HOLD_BREAK_SECONDS = 2 / 60

/**
 * The stretches where nothing moves, measured at {@link STILL_SECONDS}, that start before the
 * closing hold of a film `seconds` long: {@link CLOSING_HOLD_SHARE} of it, 3 s at most.
 */
export function stillProblems(
  frozen: readonly { start: number; end: number }[],
  seconds: number,
): string[] {
  const closing = closingHoldStart(seconds)
  // A hold that one changed frame breaks in two still reads as one hold.
  const holds: { start: number; end: number }[] = []
  for (const span of [...frozen].sort((a, b) => a.start - b.start)) {
    const last = holds.at(-1)
    if (last && span.start - last.end <= HOLD_BREAK_SECONDS) last.end = Math.max(last.end, span.end)
    else holds.push({ ...span })
  }
  return holds
    .filter((span) => span.start < closing)
    .map(
      (span) =>
        `nothing moves from ${span.start.toFixed(2)} s to ${Number.isFinite(span.end) ? `${span.end.toFixed(2)} s` : 'the end'}; keep something moving through a hold, about 30 px a second on a flat surface (a drift of the camera or the subject), or cut sooner`,
    )
}
