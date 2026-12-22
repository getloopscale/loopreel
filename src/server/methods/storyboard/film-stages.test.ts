import { execFileSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { describe, expect, it } from 'vitest'

import type { FilmMeasure } from '../../studio/director/floor'
import type { VideoState } from '../../production/workflow'
import {
  sampleAnimatic,
  sampleNarration,
  sampleRender,
  sampleScript,
  sampleSound,
} from '../../production/sample-stages'
import { videoDirOf } from '../../production/video-files'
import {
  designSound,
  FILM_COMMENT,
  UNVOICED_FILM_COMMENT,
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
      {
        voiceTrack: async (...args) => (calls.push(args), args[2]),
        scoredTrack: async () => {
          throw new Error('a film without a score prompt is never scored')
        },
      },
      { videoDir },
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

describe('designSound with a score', () => {
  const directed = { background: 'dark' as const, objects: [], shots: [] }
  const music = 'Instrumental ambient at 90 BPM: felt piano, warm pad and soft pulse; resolved end.'

  it('composes one score at the longest film and lays each narration over it', async () => {
    const composed: [string, number][] = []
    const scored: Parameters<FilmTools['scoredTrack']>[] = []
    const base = state()
    const video = { ...base, artDirection: { ...directed, music } }
    const tools = {
      voiceTrack: async () => {
        throw new Error('a scored film never takes the voice alone')
      },
      scoredTrack: async (...args: Parameters<FilmTools['scoredTrack']>) => (
        scored.push(args),
        args[3]
      ),
    }
    const compose = async (prompt: string, seconds: number) => (
      composed.push([prompt, seconds]),
      new Uint8Array([1, 2, 3])
    )
    const longest = Math.max(...sampleAnimatic().films.map((film) => film.timeline.duration))

    const scratch = await mkdtemp(join(tmpdir(), 'loopreel-score-'))
    await designSound(video, tools, { compose, videoDir: scratch })
    await designSound(video, tools, { compose, videoDir: scratch })

    const root = videoDirOf(video.request.videoId, scratch)
    expect(composed).toEqual([[music, Math.ceil(longest)]])
    expect(scored.map((call) => [call[1], call[3]])).toEqual([
      [join(root, 'score.mp3'), join(root, 'voice-pt-BR.wav')],
      [join(root, 'score.mp3'), join(root, 'voice-en-US.wav')],
      [join(root, 'score.mp3'), join(root, 'voice-pt-BR.wav')],
      [join(root, 'score.mp3'), join(root, 'voice-en-US.wav')],
    ])
  })

  it('lays the score alone under a film told in words on screen', async () => {
    const scored: Parameters<FilmTools['scoredTrack']>[] = []
    const base = state()
    const unvoiced = (base.narrations ?? []).map((n) => ({
      ...n,
      lines: n.lines.map(({ text, seconds }) => ({ text, seconds })),
    }))
    const video: VideoState = {
      ...base,
      request: { ...base.request, narration: 'none' },
      narrations: unvoiced,
      artDirection: { ...directed, music },
    }
    const tools = {
      voiceTrack: async () => '',
      scoredTrack: async (...args: Parameters<FilmTools['scoredTrack']>) => (
        scored.push(args),
        args[3]
      ),
    }
    const compose = async () => new Uint8Array([1])

    await designSound(video, tools, { compose, videoDir: await mkdtemp(join(tmpdir(), 's-')) })

    expect(scored.map((call) => call[0])).toEqual([[], []])
  })

  it('refuses a film told in words on screen that has no score to carry it', async () => {
    const base = state()
    const video: VideoState = { ...base, request: { ...base.request, narration: 'none' } }
    const tools = { voiceTrack: async () => '', scoredTrack: async () => '' }

    await expect(designSound(video, tools, { videoDir })).rejects.toThrow(/no score/)
  })

  it('keeps the score of a video when a revision rewrites the music prompt', async () => {
    const composed: string[] = []
    const base = state()
    const tools = { voiceTrack: async () => '', scoredTrack: async () => '' }
    const compose = async (prompt: string) => (composed.push(prompt), new Uint8Array([1]))
    const scratch = await mkdtemp(join(tmpdir(), 'loopreel-score-'))

    await designSound({ ...base, artDirection: { ...directed, music } }, tools, {
      compose,
      videoDir: scratch,
    })
    await designSound(
      { ...base, artDirection: { ...directed, music: `${music} Brighter.` } },
      tools,
      { compose, videoDir: scratch },
    )

    // Every storyboard revision rewrites the art direction; paying for new music each round ran
    // the monthly credits out.
    expect(composed).toEqual([music])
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

  it('says no voice was synthesized in a film told in words on screen', async () => {
    const delivered: Parameters<FilmTools['assembleFilm']>[] = []
    const base = state({ sound: sampleSound })
    const video: VideoState = { ...base, request: { ...base.request, narration: 'none' } }

    await render(
      video,
      {
        renderFilm: async (_dir, output) => output,
        assembleFilm: async (...args) => (delivered.push(args), args[1]),
      },
      videoDir,
    )

    expect(delivered[0]?.[0].comment).toBe(UNVOICED_FILM_COMMENT)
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
  it(
    'loads the reviewer in a fresh Node process without starting the studio',
    { timeout: 30_000 },
    () => {
      const output = execFileSync(
        process.execPath,
        [
          '--import',
          'tsx',
          '--input-type=module',
          '-e',
          "import { reviewFilm } from './src/server/methods/storyboard/film-stages.ts'; process.stdout.write(typeof reviewFilm)",
        ],
        { encoding: 'utf8', timeout: 25_000 },
      )
      expect(output).toBe('function')
    },
  )

  it('counts a chapter once when a reveal precedes its close-up', async () => {
    const animatic = sampleAnimatic()
    for (const film of animatic.films) {
      const [first] = film.sheet.stills
      film.sheet.stills = [
        { ...first, at: first.at - 0.5 },
        ...film.sheet.stills.map((still) => ({ ...still, product: still.chapter === 0 })),
      ]
      film.timeline.chapters = film.timeline.chapters.slice(0, 2).map((c, i) => ({
        ...c,
        start: i * 5,
        end: (i + 1) * 5,
        mark: i * 5 + 4,
      }))
      film.timeline.duration = 10
    }
    const review = await reviewFilm(
      state({ render: sampleRender, animatic }),
      {
        stripAt: async (_film, _times, output) => output,
        measureFilm: async () => clean,
      },
      videoDir,
    )
    expect(review.problems).toHaveLength(2)
    expect(review.problems[0]).toContain('50%')
  })

  it('includes the mark in chronological evidence from each delivered chapter', async () => {
    const taken: [string, readonly number[], string][] = []
    const video = state({ render: sampleRender })
    const review = await reviewFilm(
      video,
      {
        stripAt: async (film, times, output) => (taken.push([film, times, output]), output),
        measureFilm: async () => clean,
      },
      videoDir,
    )
    const root = videoDirOf(video.request.videoId, videoDir)
    const marks = sampleAnimatic().films[0]?.timeline.chapters.map((c) => c.mark)
    const shots = taken.filter(([film]) => film.endsWith('pt-BR.mp4'))
    expect(shots).toHaveLength(marks.length)
    shots.forEach(([, times], i) => {
      expect(times).toEqual([...times].sort((a, b) => a - b))
      expect(times.some((t) => Math.abs(t - marks[i]) < 0.001)).toBe(true)
      expect(review.films[0].frames[i].times).toEqual(times)
    })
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
