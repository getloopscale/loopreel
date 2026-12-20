/**
 * The mechanical floor of a delivered film: what can be measured without anyone's taste. A film
 * below it is not shown to a reviewer as finished, however good its stills look.
 */
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'

import type { Timeline } from '../../shared/timeline'
import { LOUDNESS } from './voice-track'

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

/** Reads the log of one ffmpeg pass with blackdetect, freezedetect and ebur128. */
export function parseMeasure(log: string): FilmMeasure {
  const black = [...log.matchAll(/black_start:\s*([\d.]+)\s+black_end:\s*([\d.]+)/g)].map((m) => ({
    start: number(m[1]),
    end: number(m[2]),
  }))
  const starts = [...log.matchAll(/freeze_start:\s*([\d.]+)/g)].map((m) => number(m[1]))
  const ends = [...log.matchAll(/freeze_end:\s*([\d.]+)/g)].map((m) => number(m[1]))
  const frozen = starts.map((start, i) => ({ start, end: ends[i] ?? Number.POSITIVE_INFINITY }))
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
    `[0:v:0]blackdetect=d=${BLACK_MIN_SECONDS}:pix_th=${BLACK_PIXEL},freezedetect=n=0.001:d=${frozenAfter}[v];[0:a:0]ebur128=peak=true:framelog=verbose[a]`,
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

/**
 * The share of the film's time that shows the product: each chapter counts whole when its still
 * shows a screen of the product.
 */
export function productShare(timeline: ChapterSpans, shows: (chapter: number) => boolean): number {
  const shown = timeline.chapters.reduce(
    (sum, chapter, i) => (shows(i) ? sum + (chapter.end - chapter.start) : sum),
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
 * less than {@link PRODUCT_SHARE_MIN} of the film, the problem lands on the longest chapter that
 * shows words alone, the one whose change moves the share most.
 */
export function productShareProblem(
  timeline: ChapterSpans,
  shows: (chapter: number) => boolean,
): { chapter: number; problem: string } | undefined {
  const share = productShare(timeline, shows)
  if (share >= PRODUCT_SHARE_MIN) return undefined
  const longest = timeline.chapters
    .map((chapter, i) => ({ i, length: chapter.end - chapter.start }))
    .filter(({ i }) => !shows(i))
    .sort((a, b) => b.length - a.length)[0]
  if (!longest) return undefined
  return {
    chapter: longest.i,
    problem: `the product is on screen ${Math.round(share * 100)}% of the film, below ${Math.round(PRODUCT_SHARE_MIN * 100)}%; this scene holds words alone for ${seconds(longest.length)}, the longest such stretch: show a screen of the product in it and set the line on or beside it`,
  }
}

/** Every way a measured film is below the floor, each said so the stage that owns it can fix it. */
export function floorProblems(measure: FilmMeasure, share: number): string[] {
  const problems: string[] = []
  for (const span of measure.black)
    problems.push(
      `the picture is black from ${seconds(span.start)} to ${seconds(span.end)}; a scene did not render`,
    )
  for (const span of measure.frozen)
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
