import { execFile } from 'node:child_process'
import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'

import { beforeAll, describe, expect, it } from 'vitest'

import { voiceTrack } from './voice-track'

const run = promisify(execFile)
let dir: string
let track: string

/** The loudest sample between `from` and `to`, in dB. */
async function peakDb(file: string, from: number, to: number): Promise<number> {
  const { stderr } = await run('ffmpeg', [
    '-nostdin',
    '-ss',
    String(from),
    '-t',
    String(to - from),
    '-i',
    file,
    '-af',
    'volumedetect',
    '-f',
    'null',
    '-',
  ])
  return Number(/max_volume: (-?[\d.]+|-inf) dB/.exec(stderr)?.[1] ?? Number.NaN)
}

beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), 'loopreel-voice-track-'))
  for (const [name, hz] of [
    ['a', 330],
    ['b', 440],
  ] as const)
    await run('ffmpeg', [
      '-v',
      'error',
      '-y',
      '-f',
      'lavfi',
      '-i',
      `sine=frequency=${hz}:duration=1`,
      '-ar',
      '44100',
      '-ac',
      '1',
      join(dir, `${name}.mp3`),
    ])
  track = await voiceTrack(
    [
      { file: join(dir, 'a.mp3'), start: 0.5, gainDb: 0 },
      { file: join(dir, 'b.mp3'), start: 2.5, gainDb: -3 },
    ],
    4,
    join(dir, 'out', 'voice.wav'),
  )
}, 60_000)

describe('voiceTrack', { timeout: 60_000 }, () => {
  it('lasts the film, as 48 kHz stereo', async () => {
    const { stdout } = await run('ffprobe', [
      '-v',
      'error',
      '-show_entries',
      'stream=sample_rate,channels,duration',
      '-of',
      'csv=p=0',
      track,
    ])
    const [rate, channels, duration] = stdout.trim().split(',')
    expect([rate, channels]).toEqual(['48000', '2'])
    expect(Number(duration)).toBeCloseTo(4, 1)
  })

  // A film of 1660 frames at 30 fps. ffmpeg's output `-t` used to cut the last 30 to 70 ms, and
  // the delivered film then failed its check on the audio length.
  it('lasts the film to the millisecond, also when the film is not a whole second', async () => {
    const seconds = 1660 / 30
    const long = await voiceTrack(
      [{ file: join(dir, 'a.mp3'), start: 0.5, gainDb: 0 }],
      seconds,
      join(dir, 'out', 'long.wav'),
    )

    const { stdout } = await run('ffprobe', [
      '-v',
      'error',
      '-show_entries',
      'stream=duration',
      '-of',
      'csv=p=0',
      long,
    ])

    expect(Math.abs(Number(stdout.trim()) - seconds)).toBeLessThan(0.001)
  })

  it('is silent until the first line starts and between the lines', async () => {
    expect(await peakDb(track, 0, 0.4)).toBeLessThan(-60)
    expect(await peakDb(track, 1.7, 2.4)).toBeLessThan(-60)
  })

  it('speaks where each line was placed', async () => {
    expect(await peakDb(track, 0.6, 1.3)).toBeGreaterThan(-20)
    expect(await peakDb(track, 2.6, 3.3)).toBeGreaterThan(-20)
  })
})
