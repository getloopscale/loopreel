import type { FilmMeasure } from '../film/floor'
import { randomUUID } from 'node:crypto'
import { join } from 'node:path'

import { describe, expect, it } from 'vitest'

import type { VideoState } from '../pipeline/make-video'
import {
  sampleAnimatic,
  sampleNarration,
  sampleRender,
  sampleScript,
  sampleSound,
} from '../pipeline/sample-stages'
import { videoDirOf } from '../video-files'
import {
  designSound,
  FILM_COMMENT,
  MissingFilmPartError,
  render,
  reviewFilm,
  type FilmTools,
} from './film-stages'

const videoDir = '/videos'

const state = (extra: Partial<VideoState> = {}): VideoState => ({
  request: {
    videoId: randomUUID(),
    kind: 'demo',
    productName: 'Acme Queue!',
    brief: 'Show the approval queue.',
    autopilot: true,
  },
  script: sampleScript,
  narrations: [sampleNarration('pt-BR'), sampleNarration('en-US')],
  animatic: sampleAnimatic(),
  decisions: [],
  ...extra,
})

describe('designSound', () => {
  it("places each line of a language's narration where its take starts", async () => {
    const calls: Parameters<FilmTools['voiceTrack']>[] = []
    const video = state()
    const sound = await designSound(
      video,
      { voiceTrack: async (...args) => (calls.push(args), args[2]) },
      videoDir,
    )
    const root = videoDirOf(video.request.videoId, videoDir)
    const pt = sampleAnimatic().films[0]
    expect(sound.tracks).toEqual([
      { language: 'pt-BR', file: 'voice-pt-BR.wav' },
      { language: 'en-US', file: 'voice-en-US.wav' },
    ])
    expect(calls[0]?.[0]).toEqual(
      pt?.timeline.takes.map((take, i) => ({
        file: join(root, `voice-pt-BR-${i}.mp3`),
        start: take.start,
        gainDb: 0,
      })),
    )
    expect(calls[0]?.[1]).toBe(pt?.timeline.duration)
    expect(calls[0]?.[2]).toBe(join(root, 'voice-pt-BR.wav'))
  })
})

describe('render', () => {
  it('renders, then delivers each language with its voice, subtitles and the honest comment', async () => {
    const rendered: string[] = []
    const delivered: Parameters<FilmTools['assembleFilm']>[] = []
    const video = state({ sound: sampleSound })
    const result = await render(
      video,
      {
        renderFilm: async (_dir, output) => (rendered.push(output), output),
        assembleFilm: async (...args) => (delivered.push(args), args[1]),
      },
      videoDir,
    )
    const root = videoDirOf(video.request.videoId, videoDir)
    expect(rendered).toEqual([join(root, 'render-pt-BR.mp4'), join(root, 'render-en-US.mp4')])
    expect(result.films.map((film) => film.file)).toEqual([
      'acme-queue-pt-BR.mp4',
      'acme-queue-en-US.mp4',
    ])
    const [delivery, output, expected] = delivered[0] ?? []
    expect(output).toBe(join(root, 'acme-queue-pt-BR.mp4'))
    expect(delivery?.narrated).toBe(join(root, 'voice-pt-BR.wav'))
    expect(delivery?.music).toBeUndefined()
    expect(delivery?.comment).toBe(FILM_COMMENT)
    expect(delivery?.cues).toHaveLength(sampleScript.beats.length)
    expect(expected).toMatchObject({ width: 1920, height: 1080, fps: 30 })
  })

  it('refuses to render without the sound', async () => {
    const tools = { renderFilm: async () => '', assembleFilm: async () => '' }
    await expect(render(state(), tools, videoDir)).rejects.toThrow(MissingFilmPartError)
  })
})

const clean: FilmMeasure = {
  black: [],
  frozen: [],
  loudness: { integrated: -16, truePeak: -2 },
}

describe('reviewFilm', () => {
  it('takes a strip of each delivered film per chapter, ending on its mark', async () => {
    const taken: [string, number, string][] = []
    const video = state({ render: sampleRender })
    const review = await reviewFilm(
      video,
      {
        stripAt: async (film, times, output) => (
          taken.push([film, times.at(-1) ?? 0, output]),
          output
        ),
        measureFilm: async () => clean,
      },
      videoDir,
    )
    const root = videoDirOf(video.request.videoId, videoDir)
    const marks = sampleAnimatic().films[0]?.timeline.chapters.map((c) => c.mark)
    expect(taken.filter(([film]) => film.endsWith('pt-BR.mp4')).map(([, at]) => at)).toEqual(marks)
    expect(taken[0]?.[0]).toBe(join(root, 'acme-pt-BR.mp4'))
    expect(review.films[0]?.frames[0]?.file).toBe('review-pt-BR-1.jpg')
    expect(review.problems).toEqual([])
  })

  it('adds the floor problems of each delivered film, named by language', async () => {
    const video = state({ render: sampleRender })
    const measured: string[] = []

    const review = await reviewFilm(
      video,
      {
        stripAt: async (_film, _times, output) => output,
        measureFilm: async (film) => {
          measured.push(film)
          return film.endsWith('en-US.mp4') ? { ...clean, black: [{ start: 4, end: 5 }] } : clean
        },
      },
      videoDir,
    )

    expect(measured).toHaveLength(2)
    expect(review.problems).toEqual([
      'en-US: the picture is black from 4.0 s to 5.0 s; a scene did not render',
    ])
  })
})
