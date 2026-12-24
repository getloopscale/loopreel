/**
 * The film author's method in the studio: the author writes the whole film as one page from the
 * order, the brief and the script; the studio then renders it in both languages, scores it, mixes
 * it and checks it against the floor before the film gate.
 */
import { execFile } from 'node:child_process'
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { join, relative } from 'node:path'
import { promisify } from 'node:util'

import type { StepContext } from 'loopzero-sdk/workflow'

import { formatOf, isCarousel, VIDEO_LANGUAGES } from '../../../shared/video'
import {
  authoredStills,
  AUTHORED_FPS,
  framePops,
  measureAuthoredFilm,
  openAuthoredFilm,
  sceneJumps,
  renderAuthoredFilm,
  stillsToPdf,
} from '@loopreel/render'
import { CueError, cuesOf, effectsTrack, tempoOf, type Cue, type SoundKind } from '../sound/cues'
import { floorProblems, measureFilm } from '../director/floor'
import { z } from 'zod'

import { mixScore } from '../composer/ace-step'
import { fitScoreToTempo, MAX_STRETCH } from '../composer/tempo'
import type { Authored, FilmReview, RenderResult, VideoState } from '../../production/state'
import { videoDirOf } from '../../platform/video-files'
import { stripAt } from '../../methods/storyboard/frames'
import {
  carouselPiece,
  checkFilm,
  FILM_PAGE,
  FILM_PIECE,
  type AuthoredFilm,
  type AuthoredPiece,
  type FilmLimits,
} from './film-author'
import type { ComposeScore } from '../composer/elevenlabs-score'
import { notesInForce } from '../team/notes'

const run = promisify(execFile)

/** The authored film's folder inside the video's files. */
export const AUTHORED_DIR = 'authored'
/** Seconds of music past the film's end, so the fade out never runs out of score. */
const SCORE_TAIL_SECONDS = 2
/** The still-time limits measured on Anthropic's launch films: at most 10 %, no stretch over 1.5 s. */
/**
 * What a full decode of a delivered film says is wrong with the file itself: decode errors, or a
 * frame count off from its length at `fps` by more than one, which a lost or doubled segment
 * leaves when the parallel render is joined.
 */
export function fileProblems(
  measure: { seconds: number; frames: number; decodeErrors: string },
  fps: number,
): string[] {
  const problems: string[] = []
  if (measure.decodeErrors)
    problems.push(`the file does not decode cleanly: ${measure.decodeErrors.slice(0, 200)}`)
  const expected = Math.round(measure.seconds * fps)
  if (Math.abs(measure.frames - expected) > 1)
    problems.push(
      `the picture has ${measure.frames} frames where ${measure.seconds.toFixed(2)} s at ${fps} fps has ${expected}; a part of the render was lost or doubled`,
    )
  return problems
}

/** A jump this close to a sound cue lands on it. */
const JUMP_ON_CUE_SECONDS = 0.05

/**
 * The jumps of the whole picture that land on no sound cue: in one continuous world a hard cut is
 * the exception, and when one comes it lands on a beat the sound marks.
 */
export function jumpProblems(jumps: readonly number[], cues: readonly Cue[]): string[] {
  return jumps
    .filter((at) => !cues.some((cue) => Math.abs(cue.t - at) <= JUMP_ON_CUE_SECONDS))
    .map(
      (at) =>
        `the whole picture jumps at ${at.toFixed(2)} s with no sound cue there; carry the subject across the change, or cut on a cue`,
    )
}

/** The frames, numbered at `fps`, that show something for one frame alone, named with their time. */
export function popProblems(pops: readonly number[], fps: number): string[] {
  return pops.map(
    (frame) =>
      `one frame at ${(frame / fps).toFixed(2)} s differs from both frames around it while they match; show or move it over more than one frame`,
  )
}

const STILL_SHARE_MAX = 0.1
/** Nothing moving for this long, 15 frames at 60 fps, is a dead moment in a film (cinetic fails 15). */
const STILL_SECONDS = 0.25
/** The closing frame may hold still for this share of the film, and at most {@link CLOSING_HOLD_MAX_SECONDS}. */
const CLOSING_HOLD_SHARE = 0.15
const CLOSING_HOLD_MAX_SECONDS = 3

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
  const closing = seconds - Math.min(CLOSING_HOLD_MAX_SECONDS, seconds * CLOSING_HOLD_SHARE)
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
        `nothing moves from ${span.start.toFixed(2)} s to ${Number.isFinite(span.end) ? `${span.end.toFixed(2)} s` : 'the end'}; keep something moving through a hold (a slow drift of the camera or the subject) or cut sooner`,
    )
}

export class AuthoredStageError extends Error {
  override name = 'AuthoredStageError'
}

/** What the author makes for `request`: a carousel in its format, or a film. */
export function pieceOf(request: VideoState['request']): AuthoredPiece {
  if (!isCarousel(request)) return FILM_PIECE
  const format = formatOf(request)
  if (format !== 'portrait' && format !== 'square')
    throw new AuthoredStageError(`a carousel is portrait or square, not ${format}`)
  return carouselPiece(format)
}

const carouselSizeOf = (request: VideoState['request']) => {
  const { width, height } = pieceOf(request).size
  return `${width}x${height}`
}

/** What the author works from: the order, the closed brief, the locked script and any notes. */
export function authorBriefOf(state: VideoState): string {
  const { request, brief, script } = state
  const parts = [
    `Product: ${request.productName}`,
    `Order (${request.kind}): ${request.brief}`,
    ...(isCarousel(request)
      ? [
          `Slide size: ${carouselSizeOf(request)}, ${formatOf(request) === 'square' ? '1:1' : '4:5'}`,
        ]
      : []),
    ...(brief ? [`Closed brief: ${JSON.stringify(brief, null, 2)}`] : []),
    ...(script
      ? [
          `Locked script, one beat per entry (what is on screen, and the line in each language):\n${script.beats
            .map(
              (b, i) =>
                `${i + 1}. ${b.beat}: ${b.onScreen}\n   pt-BR: ${b.voiceover['pt-BR']}\n   en-US: ${b.voiceover['en-US']}`,
            )
            .join('\n')}`,
        ]
      : []),
  ]
  const notes = [
    notesInForce(state, 'approve-storyboard'),
    notesInForce(state, 'approve-film'),
  ].filter((note) => note !== undefined)
  if (notes.length > 0)
    parts.push(
      `Notes from the review of your last film, to fix in this one:\n${notes.join('\n\n')}`,
    )
  return parts.join('\n\n')
}

export type AuthoredServices = {
  /** The film author: writes the page in `dir` from `brief`. */
  write: (input: {
    dir: string
    brief: string
    piece?: AuthoredPiece
    limits?: FilmLimits
    signal?: AbortSignal
  }) => Promise<AuthoredFilm>
  compose: ComposeScore
  /**
   * The sound designer: writes the brief the score is composed from, given the film's beats and
   * the author's notes on the music. Left out, the score is composed from the author's notes.
   */
  scoreBrief?: (input: {
    productName: string
    seconds: number
    beats: AuthoredFilm['beats']
    authorNotes: string
    /** The tempo the film is cut to, when the page declares one. */
    bpm?: number
    signal?: AbortSignal
  }) => Promise<string>
  /** Where each video's files go. */
  videoDir?: string
  limits?: FilmLimits
  /** Browser workers per render on this machine. */
  workers?: number
  /**
   * Renders the page's picture in each language to its MP4, on another machine. Left out, the
   * pictures render here with `workers` browsers.
   */
  renderPictures?: RenderPictures
  /** The studio's sound effects: a file for each kind asked for. Left out, films have no effects. */
  sounds?: (kinds: SoundKind[], signal?: AbortSignal) => Promise<Partial<Record<SoundKind, string>>>
}

/** Renders a film page in each language to its MP4: one output per language. */
export type RenderPictures = (
  page: string,
  pictures: { language: string; output: string }[],
  signal?: AbortSignal,
) => Promise<void>

const middle = (beat: { start: number; end: number }) =>
  Number(((beat.start + beat.end) / 2).toFixed(2))

/** How far from the join into a beat its first two frames of review sit. */
const JOIN_SIDE_SECONDS = 0.2
/** How far before the end of a beat its last frame of review sits. */
const BEAT_END_SECONDS = 0.25

/**
 * The four instants the director sees of a beat, in one picture: just before and just after the
 * join into it, so a cut or a carried object shows, then the beat settled and near its end.
 */
export function beatStripTimes(beat: { start: number; end: number }): number[] {
  const at = (t: number) => Number(t.toFixed(2))
  return [
    at(Math.max(0, beat.start - JOIN_SIDE_SECONDS)),
    at(beat.start + JOIN_SIDE_SECONDS),
    middle(beat),
    at(beat.end - BEAT_END_SECONDS),
  ]
}

/** Writes the film with the author and takes a still of each beat in each language. */
export async function authorFilmStage(
  services: AuthoredServices,
  state: VideoState,
  ctx?: Pick<StepContext, 'signal'>,
): Promise<Authored> {
  const videoDir = videoDirOf(state.request.videoId, services.videoDir)
  const dir = join(videoDir, AUTHORED_DIR)
  const film = await services.write({
    dir,
    brief: authorBriefOf(state),
    piece: pieceOf(state.request),
    ...(services.limits ? { limits: services.limits } : {}),
    ...(ctx?.signal ? { signal: ctx.signal } : {}),
  })
  // Written where the storyboard gate looks for stills: film-<language>/still-<n>.jpg.
  const stills: Authored['stills'] = []
  const times = film.beats.map(middle)
  for (const language of VIDEO_LANGUAGES) {
    const drawn = await authoredStills(
      join(dir, FILM_PAGE),
      times,
      join(dir, `stills-${language}`),
      language,
    )
    await mkdir(join(videoDir, `film-${language}`), { recursive: true })
    for (const [beat, png] of drawn.entries()) {
      const file = `film-${language}/still-${beat + 1}.jpg`
      await run('ffmpeg', ['-v', 'error', '-y', '-i', png, '-q:v', '3', join(videoDir, file)])
      stills.push({ language, beat, at: times[beat] ?? 0, file })
    }
  }
  return { ...film, music: film.music ?? '', dir: AUTHORED_DIR, stills }
}

/**
 * The sound cues the page declares in each language. A page whose cues cannot be played gives
 * none: the page's own check names its cues as a problem.
 */
async function pageCues(page: string): Promise<Record<string, Cue[]>> {
  const cues: Record<string, Cue[]> = {}
  for (const language of VIDEO_LANGUAGES) {
    const film = await openAuthoredFilm(page, language)
    try {
      cues[language] = cuesOf(await film.evaluate('window.FILM.cues'), film.duration)
    } catch (error) {
      if (!(error instanceof CueError)) throw error
      cues[language] = []
    } finally {
      await film.close()
    }
  }
  return cues
}

/**
 * The tempo the page declares in `window.FILM.bpm`, or undefined. A page whose tempo cannot be
 * used gives none: the page's own check names it as a problem.
 */
async function pageTempo(page: string): Promise<number | undefined> {
  const film = await openAuthoredFilm(page, VIDEO_LANGUAGES[0])
  try {
    return tempoOf(await film.evaluate('window.FILM.bpm'))
  } catch (error) {
    if (!(error instanceof CueError)) throw error
    return undefined
  } finally {
    await film.close()
  }
}

/** The effects track of each language, one sound at each of its cues, set over `score`. */
async function effectTracks(
  cues: Record<string, Cue[]>,
  dir: string,
  seconds: number,
  score: string,
  sounds: NonNullable<AuthoredServices['sounds']>,
  signal?: AbortSignal,
): Promise<Record<string, string>> {
  const kinds = [...new Set(Object.values(cues).flatMap((list) => list.map((cue) => cue.sound)))]
  if (kinds.length === 0) return {}
  const files = await sounds(kinds.sort(), signal)
  const tracks: Record<string, string> = {}
  for (const [language, list] of Object.entries(cues)) {
    if (list.length === 0) continue
    const output = join(dir, `effects-${language}.wav`)
    await effectsTrack({ cues: list, sounds: files, seconds, output, bed: score })
    tracks[language] = output
  }
  return tracks
}

/**
 * The sound designer's brief for these beats, asked once: a rerun of the stage with the same
 * beats, notes and length reads it back from `score-brief.json`, so it composes nothing new.
 */
async function keptScoreBrief(
  dir: string,
  write: NonNullable<AuthoredServices['scoreBrief']>,
  input: Parameters<NonNullable<AuthoredServices['scoreBrief']>>[0],
): Promise<string> {
  const file = join(dir, 'score-brief.json')
  const key = JSON.stringify({
    seconds: input.seconds,
    beats: input.beats,
    authorNotes: input.authorNotes,
  })
  const kept = keptBriefSchema.safeParse(
    JSON.parse(await readFile(file, 'utf8').catch(() => 'null')),
  )
  if (kept.success && kept.data.key === key) return kept.data.caption
  const caption = await write(input)
  await writeFile(file, JSON.stringify({ key, caption }))
  return caption
}

const keptBriefSchema = z.object({ key: z.string(), caption: z.string() })

/**
 * Renders the authored film in both languages, scores it from the sound designer's brief, mixes each
 * language, and reviews the result: the floor of each delivered film, the page's own check, and a
 * frame of each beat.
 */
export async function finishAuthoredFilmStage(
  services: AuthoredServices,
  state: VideoState,
  ctx?: Pick<StepContext, 'signal'>,
): Promise<{ render: RenderResult; review: FilmReview }> {
  const authored = state.authored
  if (!authored)
    throw new AuthoredStageError(`video ${state.request.videoId} has no authored film to finish`)
  const videoDir = videoDirOf(state.request.videoId, services.videoDir)
  const dir = join(videoDir, authored.dir)
  const page = join(dir, FILM_PAGE)
  const problems: string[] = []

  const pictures: Record<string, string> = {}
  for (const language of VIDEO_LANGUAGES) pictures[language] = join(dir, `picture-${language}.mp4`)
  const jobs = VIDEO_LANGUAGES.map((language) => ({ language, output: pictures[language] ?? '' }))
  if (services.renderPictures) await services.renderPictures(page, jobs)
  else
    for (const { language, output } of jobs)
      await renderAuthoredFilm(page, output, {
        language,
        ...(services.workers ? { workers: services.workers } : {}),
      })
  const seconds = (await measureAuthoredFilm(pictures[VIDEO_LANGUAGES[0]] ?? '')).seconds
  const composed = join(dir, 'score.mp3')
  const bpm = await pageTempo(page)
  const prompt = services.scoreBrief
    ? await keptScoreBrief(dir, services.scoreBrief, {
        productName: state.request.productName,
        seconds,
        beats: authored.beats,
        authorNotes: authored.music,
        ...(bpm !== undefined ? { bpm } : {}),
        ...(ctx?.signal ? { signal: ctx.signal } : {}),
      })
    : authored.music
  const order = JSON.stringify({ prompt, seconds, ...(bpm !== undefined ? { bpm } : {}) })
  const kept = await readFile(join(dir, 'score-order.json'), 'utf8').catch(() => '')
  if (kept !== order) {
    // A track fitted to the film's tempo may be sped up and loses up to a beat at its start.
    const length =
      bpm === undefined
        ? seconds + SCORE_TAIL_SECONDS
        : seconds * (1 + MAX_STRETCH) + 60 / bpm + SCORE_TAIL_SECONDS
    const audio = await services.compose(prompt, Math.ceil(length), ctx?.signal, bpm)
    await writeFile(composed, audio)
    await writeFile(join(dir, 'score-order.json'), order)
  }
  // On the page's tempo, the score is fitted so a beat falls on every multiple of the beat length.
  const score = bpm === undefined ? composed : join(dir, 'score-fitted.wav')
  if (bpm !== undefined) await fitScoreToTempo({ file: composed, bpm, seconds, output: score })

  const cues = await pageCues(page)
  const effects = services.sounds
    ? await effectTracks(cues, dir, seconds, score, services.sounds, ctx?.signal)
    : {}

  const films: RenderResult['films'] = []
  const reviewed: FilmReview['films'] = []
  for (const language of VIDEO_LANGUAGES) {
    const output = join(dir, `film-${language}.mp4`)
    await mixScore({
      film: pictures[language] ?? '',
      score,
      output,
      ...(effects[language] ? { effects: effects[language] } : {}),
    })
    const still = await measureAuthoredFilm(output)
    films.push({ language, file: relative(videoDir, output), seconds: still.seconds })
    for (const problem of [
      ...fileProblems(still, AUTHORED_FPS),
      ...jumpProblems(await sceneJumps(output), cues[language] ?? []),
      ...popProblems(await framePops(output), AUTHORED_FPS),
    ])
      problems.push(`${language}: ${problem}`)
    const measure = await measureFilm(output, STILL_SECONDS)
    for (const problem of [
      ...floorProblems(measure, 1),
      ...stillProblems(measure.frozen, still.seconds),
    ])
      problems.push(`${language}: ${problem}`)
    if (still.stillShare > STILL_SHARE_MAX)
      problems.push(
        `${language}: the picture is still ${Math.round(still.stillShare * 100)} % of the film (at most ${STILL_SHARE_MAX * 100} %)`,
      )
    // Written where the film gate looks for frames: review-<language>-<n>.jpg, four frames each.
    const frames: FilmReview['films'][number]['frames'] = []
    for (const [chapter, beat] of authored.beats.entries()) {
      const times = beatStripTimes(beat)
      const file = `review-${language}-${chapter + 1}.jpg`
      await stripAt(output, times, join(videoDir, file))
      frames.push({ chapter, at: middle(beat), file, times })
    }
    reviewed.push({ language, frames })
  }
  // The page's own check covers what the MP4 cannot show: overlapping lines, small text and the
  // product's share of the screen.
  problems.push(
    ...(await checkFilm(dir, services.limits ?? { minSeconds: 35, maxSeconds: 45 })).problems,
  )
  return { render: { films }, review: { films: reviewed, problems } }
}

/**
 * Delivers the authored carousel in both languages: each slide drawn at its full size as a PNG, the
 * slides laid out as one PDF, a frame of each slide for the gate, and the page's own check (size,
 * reading, overlap, product share, blank opening). A carousel has no sound.
 */
export async function finishCarouselStage(
  services: AuthoredServices,
  state: VideoState,
): Promise<{ render: RenderResult; review: FilmReview }> {
  const authored = state.authored
  if (!authored)
    throw new AuthoredStageError(
      `video ${state.request.videoId} has no authored carousel to finish`,
    )
  const piece = pieceOf(state.request)
  const videoDir = videoDirOf(state.request.videoId, services.videoDir)
  const dir = join(videoDir, authored.dir)
  const times = authored.beats.map(middle)
  const films: RenderResult['films'] = []
  const reviewed: FilmReview['films'] = []
  for (const language of VIDEO_LANGUAGES) {
    const out = join(videoDir, `carousel-${language}`)
    const drawn = await authoredStills(join(dir, FILM_PAGE), times, out, language)
    const slides: string[] = []
    const frames: FilmReview['films'][number]['frames'] = []
    for (const [chapter, png] of drawn.entries()) {
      const slide = join(out, `slide-${chapter + 1}.png`)
      await rename(png, slide)
      slides.push(relative(videoDir, slide))
      // Written where the film gate looks for frames: review-<language>-<n>.jpg.
      const file = `review-${language}-${chapter + 1}.jpg`
      await run('ffmpeg', ['-v', 'error', '-y', '-i', slide, '-q:v', '3', join(videoDir, file)])
      frames.push({ chapter, at: times[chapter] ?? 0, file })
    }
    const pdf = join(videoDir, `carousel-${language}.pdf`)
    await stillsToPdf(
      slides.map((slide) => join(videoDir, slide)),
      piece.size,
      pdf,
    )
    films.push({ language, file: relative(videoDir, pdf), seconds: slides.length, slides })
    reviewed.push({ language, frames })
  }
  const problems = (await checkFilm(dir, services.limits ?? piece.limits, piece)).problems
  return { render: { films }, review: { films: reviewed, problems } }
}
