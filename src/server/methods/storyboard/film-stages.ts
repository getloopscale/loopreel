import { join, relative } from 'node:path'

import { DEFAULT_BRAND } from '../../../shared/brand'
import { DESIGN_FRAME } from '../../../shared/scene'
import { subtitleCues } from '../../../shared/timeline'
import { narrationOf, type VideoLanguage } from '../../../shared/video'
import { assembleFilm } from './assemble'
import { composeFilm } from './compose'
import { floorProblems, measureFilm, productShare } from '../../studio/director/floor'
import { frameAt, stripAt, stripTimes } from './frames'
import { renderFilm, writeComposition } from './render'
import { scoredTrack, voiceTrack } from '../../studio/narrator/voice-track'
import type {
  CompositionResult,
  FilmPlan,
  FilmReview,
  RenderResult,
  SoundResult,
  VideoState,
} from '../../production/workflow'
import { videoDirOf } from '../../production/video-files'
import { type ComposeScore, scoreOf } from '../../studio/composer/elevenlabs-score'

/** The tools the last stages call, real unless a test swaps one. */
export type FilmTools = {
  renderFilm: typeof renderFilm
  assembleFilm: typeof assembleFilm
  voiceTrack: typeof voiceTrack
  scoredTrack: typeof scoredTrack
  frameAt: typeof frameAt
  stripAt: typeof stripAt
  measureFilm: typeof measureFilm
}

export const realFilmTools: FilmTools = {
  renderFilm,
  assembleFilm,
  voiceTrack,
  scoredTrack,
  frameAt,
  stripAt,
  measureFilm,
}

/** Every delivered film says what in it is not real. */
export const FILM_COMMENT =
  'Made by LoopReel. Narrated by a synthetic voice (ElevenLabs); screens are rebuilt with made-up data.'

/** The comment of a film with no narrator: its score is generated, its screens rebuilt. */
export const UNVOICED_FILM_COMMENT =
  'Made by LoopReel. Generated score (ElevenLabs); screens are rebuilt with made-up data.'

/** A stage after the storyboard that runs without the part it builds on. */
export class MissingFilmPartError extends Error {
  constructor(videoId: string, stage: string, part: string) {
    super(`video ${videoId} reached ${stage} without ${part}`)
    this.name = 'MissingFilmPartError'
  }
}

function filmsOf(state: VideoState): FilmPlan[] {
  const films = state.animatic?.films
  if (!films?.length)
    throw new MissingFilmPartError(state.request.videoId, 'film production', 'an animatic')
  return films
}

const filmDir = (root: string, language: VideoLanguage) => join(root, `film-${language}`)

/** Motion: writes the approved animatic of each language as the composition the render draws. */
export async function compose(state: VideoState, videoDir?: string): Promise<CompositionResult> {
  const root = videoDirOf(state.request.videoId, videoDir)
  const ratio = state.animatic?.ratio ?? '16:9'
  const films = []
  for (const film of filmsOf(state)) {
    const dir = filmDir(root, film.language)
    await writeComposition(
      dir,
      composeFilm(film.timeline, film.scenes, ratio, state.artDirection?.brand ?? DEFAULT_BRAND),
      root,
    )
    films.push({ language: film.language, dir: relative(root, dir) })
  }
  return { films }
}

/**
 * The score of a video, composed once at the longest film's length, when the art direction has a
 * prompt for it and a composer is given; `undefined` otherwise.
 */
export async function scoreFor(
  state: VideoState,
  deps: { compose?: ComposeScore; videoDir?: string },
  signal?: AbortSignal,
): Promise<string | undefined> {
  const prompt = state.artDirection?.music
  if (!prompt || !deps.compose) return undefined
  return scoreOf(
    { compose: deps.compose, ...(deps.videoDir ? { videoDir: deps.videoDir } : {}) },
    {
      videoId: state.request.videoId,
      product: state.request.productName,
      prompt,
      seconds: Math.max(...filmsOf(state).map((film) => film.timeline.duration)),
    },
    signal,
  )
}

/**
 * Sound: each language's narration placed where its takes start, as one track. Over the score when
 * the art direction has one and a composer is given: one track composed at the longest film's
 * length, under both languages.
 */
export async function designSound(
  state: VideoState,
  tools: Pick<FilmTools, 'voiceTrack' | 'scoredTrack'>,
  deps: { compose?: ComposeScore; videoDir?: string } = {},
  signal?: AbortSignal,
): Promise<SoundResult> {
  const root = videoDirOf(state.request.videoId, deps.videoDir)
  const films = filmsOf(state)
  const score = await scoreFor(state, deps, signal)
  if (!score && narrationOf(state.request) === 'none')
    throw new MissingFilmPartError(
      state.request.videoId,
      'the sound',
      'a score: a film told in words on screen has no score to carry it',
    )
  const tracks = []
  for (const film of films) {
    const narration = state.narrations?.find((n) => n.language === film.language)
    if (!narration)
      throw new MissingFilmPartError(
        state.request.videoId,
        'the sound',
        `the ${film.language} narration`,
      )
    const file = `voice-${film.language}.wav`
    const lines = film.timeline.takes.flatMap((take, i) => {
      const spoken = narration.lines[i]?.file
      return spoken ? [{ file: join(root, spoken), start: take.start, gainDb: take.gainDb }] : []
    })
    if (score) await tools.scoredTrack(lines, score, film.timeline.duration, join(root, file))
    else await tools.voiceTrack(lines, film.timeline.duration, join(root, file))
    tracks.push({ language: film.language, file })
  }
  return { tracks }
}

/**
 * Render: draws each language's composition, then delivers it with its voice, its subtitles (off
 * by default) and its chapters. Each file is checked before it takes its name.
 */
export async function render(
  state: VideoState,
  tools: Pick<FilmTools, 'renderFilm' | 'assembleFilm'>,
  videoDir?: string,
): Promise<RenderResult> {
  const { request } = state
  const root = videoDirOf(request.videoId, videoDir)
  const ratio = state.animatic?.ratio ?? '16:9'
  const frame = DESIGN_FRAME[ratio]
  const films = []
  for (const film of filmsOf(state)) {
    const track = state.sound?.tracks.find((t) => t.language === film.language)
    const narration = state.narrations?.find((n) => n.language === film.language)
    if (!track || !narration)
      throw new MissingFilmPartError(request.videoId, 'the render', `the ${film.language} sound`)
    const { timeline } = film
    const silent = join(root, `render-${film.language}.mp4`)
    await tools.renderFilm(filmDir(root, film.language), silent, {
      fps: timeline.fps,
      duration: timeline.duration,
      ratio,
    })
    const file = `${
      request.productName
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-|-$/g, '') || 'film'
    }-${film.language}.mp4`
    await tools.assembleFilm(
      {
        video: silent,
        narrated: join(root, track.file),
        cues: subtitleCues(
          timeline,
          narration.lines.map((line) => line.seconds),
        ),
        timeline,
        language: film.language,
        title: request.productName,
        comment: narrationOf(request) === 'none' ? UNVOICED_FILM_COMMENT : FILM_COMMENT,
      },
      join(root, file),
      { ...frame, fps: timeline.fps, frames: Math.ceil(timeline.duration * timeline.fps) },
    )
    films.push({ language: film.language, file, seconds: timeline.duration })
  }
  return { films }
}

/**
 * Review the delivered frames in time order, with the storyboard and delivery measurements.
 */
export async function reviewFilm(
  state: VideoState,
  tools: Pick<FilmTools, 'stripAt' | 'measureFilm'>,
  videoDir?: string,
): Promise<FilmReview> {
  const root = videoDirOf(state.request.videoId, videoDir)
  const films = []
  const floor: string[] = []
  for (const film of filmsOf(state)) {
    const delivered = state.render?.films.find((f) => f.language === film.language)
    if (!delivered)
      throw new MissingFilmPartError(
        state.request.videoId,
        'the review',
        `the ${film.language} film`,
      )
    const frames = []
    for (const [chapter, { start, end, mark, reveal }] of film.timeline.chapters.entries()) {
      const file = `review-${film.language}-${chapter + 1}.jpg`
      const actions = film.scenes[chapter].primitives.flatMap((p) => {
        if (p.kind === 'cursor' && p.clickAt !== undefined) return [p.clickAt]
        if (p.kind === 'edit') return [p.at + p.selectFor + p.duration / 2]
        if (p.kind === 'typing' || p.kind === 'scroll') return [p.at + p.duration / 2]
        if (p.kind === 'image' && p.leave !== undefined) return [p.leave - 0.1]
        return []
      })
      const times = stripTimes(
        start,
        end,
        mark,
        actions.length ? start + Math.max(...actions) : reveal,
      )
      await tools.stripAt(join(root, delivered.file), times, join(root, file))
      frames.push({ chapter, at: mark, file, times })
    }
    films.push({ language: film.language, frames })
    const share = productShare(film.timeline, film.sheet)
    const measured = await tools.measureFilm(join(root, delivered.file))
    floor.push(...floorProblems(measured, share).map((p) => `${film.language}: ${p}`))
  }
  const problems = filmsOf(state).flatMap((film) =>
    film.sheet.problems.map((p) => `${film.language}, chapter ${p.chapter + 1}: ${p.problem}`),
  )
  return { films, problems: [...problems, ...floor] }
}
