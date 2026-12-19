import { execFile } from 'node:child_process'
import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'

import { beforeAll, describe, expect, it } from 'vitest'

import { LOUDNESS, scoredTrack } from './voice-track'

const run = promisify(execFile)
let track: string

/** The mean level of the score's band (below 200 Hz) between `from` and `to`, in dB. */
async function scoreDb(file: string, from: number, to: number): Promise<number> {
  const { stderr } = await run('ffmpeg', [
    '-nostdin',
    '-ss',
    String(from),
    '-t',
    String(to - from),
    '-i',
    file,
    '-af',
    'lowpass=f=200,lowpass=f=200,volumedetect',
    '-f',
    'null',
    '-',
  ])
  return Number(/mean_volume: (-?[\d.]+|-inf) dB/.exec(stderr)?.[1] ?? Number.NaN)
}

beforeAll(async () => {
  const dir = await mkdtemp(join(tmpdir(), 'loopreel-scored-track-'))
  // The score: a low hum, longer than the film. The voice: two lines of a high tone.
  await run('ffmpeg', [
    '-v',
    'error',
    '-y',
    '-f',
    'lavfi',
    '-i',
    'sine=frequency=110:duration=9',
    '-ac',
    '2',
    join(dir, 'score.mp3'),
  ])
  for (const name of ['a', 'b'])
    await run('ffmpeg', [
      '-v',
      'error',
      '-y',
      '-f',
      'lavfi',
      '-i',
      'sine=frequency=1200:duration=1.5',
      '-ac',
      '1',
      join(dir, `${name}.mp3`),
    ])
  track = await scoredTrack(
    [
      { file: join(dir, 'a.mp3'), start: 0.5, gainDb: 0 },
      { file: join(dir, 'b.mp3'), start: 4, gainDb: 0 },
    ],
    join(dir, 'score.mp3'),
    7,
    join(dir, 'out', 'voice.wav'),
  )
}, 120_000)

describe('scoredTrack', { timeout: 60_000 }, () => {
  it('lasts the film, as 48 kHz stereo at web loudness', async () => {
    const { stdout } = await run('ffprobe', [
      '-v',
      'error',
      '-show_entries',
      'stream=sample_rate,channels,duration',
      '-of',
      'json',
      track,
    ])
    const { stderr } = await run('ffmpeg', [
      '-nostdin',
      '-i',
      track,
      '-af',
      'ebur128',
      '-f',
      'null',
      '-',
    ])
    const integrated = Number(
      /I:\s+(-?[\d.]+) LUFS/.exec(stderr.slice(stderr.lastIndexOf('Summary')))?.[1],
    )

    expect(JSON.parse(stdout).streams[0]).toMatchObject({ sample_rate: '48000', channels: 2 })
    expect(Number(JSON.parse(stdout).streams[0].duration)).toBeCloseTo(7, 1)
    expect(Math.abs(integrated - LOUDNESS.integrated)).toBeLessThan(1.5)
  })

  it('keeps the score under the voice and lets it up between lines', async () => {
    const underVoice = await scoreDb(track, 4.6, 5.2)
    const betweenLines = await scoreDb(track, 2.6, 3.4)

    expect(betweenLines).toBeGreaterThan(-35)
    expect(betweenLines - underVoice).toBeGreaterThan(6)
  })

  it('fades the score out where the film ends before it', async () => {
    const lastMoment = await scoreDb(track, 6.8, 7)
    const betweenLines = await scoreDb(track, 2.6, 3.4)

    expect(betweenLines - lastMoment).toBeGreaterThan(15)
  })
})

describe('scoredTrack with no voice', { timeout: 120_000 }, () => {
  it('carries the score alone, the film long, at web loudness, faded at the end', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'loopreel-score-only-'))
    // prettier-ignore
    await run('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'sine=frequency=110:duration=9', '-ac', '2', join(dir, 'score.mp3')])

    const only = await scoredTrack([], join(dir, 'score.mp3'), 7, join(dir, 'music.wav'))

    const { stdout } = await run('ffprobe', [
      '-v',
      'error',
      '-show_entries',
      'stream=duration',
      '-of',
      'json',
      only,
    ])
    const { stderr } = await run('ffmpeg', [
      '-nostdin',
      '-i',
      only,
      '-af',
      'ebur128',
      '-f',
      'null',
      '-',
    ])
    const integrated = Number(
      /I:\s+(-?[\d.]+) LUFS/.exec(stderr.slice(stderr.lastIndexOf('Summary')))?.[1],
    )
    expect(Number(JSON.parse(stdout).streams[0].duration)).toBeCloseTo(7, 1)
    expect(Math.abs(integrated - LOUDNESS.integrated)).toBeLessThan(1.5)
    expect((await scoreDb(only, 2.6, 3.4)) - (await scoreDb(only, 6.8, 7))).toBeGreaterThan(15)
  })
})
