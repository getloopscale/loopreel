import { execFile } from 'node:child_process'
import { mkdtemp, writeFile } from 'node:fs/promises'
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

/**
 * A score with the shape of a real one: a soft bed under a kick every quarter second, its peaks
 * some 20 dB over its loudness, written as a 16-bit stereo WAV.
 */
async function punchyScore(file: string, seconds: number): Promise<string> {
  const rate = 48000
  const frames = rate * seconds
  const data = Buffer.alloc(frames * 4)
  for (let i = 0; i < frames; i++) {
    const t = i / rate
    const kick = Math.sin(2 * Math.PI * 150 * t) * Math.exp(-(t % 0.25) * 60)
    const sample = 0.03 * Math.sin(2 * Math.PI * 220 * t) + 0.9 * kick
    const value = Math.round(Math.max(-1, Math.min(1, sample)) * 32767)
    data.writeInt16LE(value, i * 4)
    data.writeInt16LE(value, i * 4 + 2)
  }
  const header = Buffer.alloc(44)
  header.write('RIFF', 0)
  header.writeUInt32LE(36 + data.length, 4)
  header.write('WAVEfmt ', 8)
  header.writeUInt32LE(16, 16)
  header.writeUInt16LE(1, 20)
  header.writeUInt16LE(2, 22)
  header.writeUInt32LE(rate, 24)
  header.writeUInt32LE(rate * 4, 28)
  header.writeUInt16LE(4, 32)
  header.writeUInt16LE(16, 34)
  header.write('data', 36)
  header.writeUInt32LE(data.length, 40)
  await writeFile(file, Buffer.concat([header, data]))
  return file
}

describe('scoredTrack with a quiet score of loud peaks', { timeout: 300_000 }, () => {
  it('brings a film with music alone up to web loudness', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'loopreel-dynamic-score-'))
    const score = await punchyScore(join(dir, 'score.wav'), 20)

    const only = await scoredTrack([], score, 18, join(dir, 'music.wav'))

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
    expect(Math.abs(integrated - LOUDNESS.integrated)).toBeLessThan(0.5)
  })
})

describe('scoredTrack with a score of sharp hits', { timeout: 180_000 }, () => {
  it('reaches web loudness and keeps its true peak under the ceiling once encoded to AAC', async () => {
    // A quiet hum under a hit every half second: a score with a high crest factor, like the
    // percussion that left a delivered film at -17.8 LUFS and +0.2 dBTP.
    const dir = await mkdtemp(join(tmpdir(), 'loopreel-score-hits-'))
    const hits = '0.05*sin(2*PI*110*t)+if(lt(mod(t\\,0.5)\\,0.004)\\,0.95*(2*random(0)-1)\\,0)'
    // prettier-ignore
    await run('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', `aevalsrc='${hits}':s=48000:d=20`, '-ac', '2', join(dir, 'score.mp3')])
    const only = await scoredTrack([], join(dir, 'score.mp3'), 18, join(dir, 'music.wav'))
    // prettier-ignore
    await run('ffmpeg', ['-v', 'error', '-y', '-i', only, '-c:a', 'aac', '-b:a', '256k', join(dir, 'music.m4a')])

    const { stderr } = await run('ffmpeg', [
      '-nostdin',
      '-i',
      join(dir, 'music.m4a'),
      '-af',
      'ebur128=peak=true',
      '-f',
      'null',
      '-',
    ])
    const summary = stderr.slice(stderr.lastIndexOf('Summary'))
    const integrated = Number(/I:\s+(-?[\d.]+) LUFS/.exec(summary)?.[1])
    const truePeak = Number(/Peak:\s+(-?[\d.]+) dBFS/.exec(summary)?.[1])
    expect(Math.abs(integrated - LOUDNESS.integrated)).toBeLessThan(1.5)
    expect(truePeak).toBeLessThanOrEqual(LOUDNESS.truePeak)
  })
})

describe('scoredTrack with a score a little shorter than the film', { timeout: 120_000 }, () => {
  it('stretches the score to the film, so no silence opens before the end', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'loopreel-score-short-'))
    await run('ffmpeg', [
      '-v',
      'error',
      '-y',
      '-f',
      'lavfi',
      '-i',
      'sine=frequency=110:duration=38',
      '-ac',
      '2',
      join(dir, 'score.mp3'),
    ])

    const short = await scoredTrack([], join(dir, 'score.mp3'), 40, join(dir, 'out', 'voice.wav'))

    // The film fades out over its last 1.2 s; just before that the score must still play.
    expect(await scoreDb(short, 38.2, 38.7)).toBeGreaterThan(-40)
  })
})

describe('scoredTrack with a score much shorter than the film', { timeout: 120_000 }, () => {
  it('plays the score again from its start, so the film is scored to its end', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'loopreel-score-loop-'))
    await run('ffmpeg', [
      '-v',
      'error',
      '-nostdin',
      '-y',
      '-f',
      'lavfi',
      '-i',
      'sine=frequency=110:duration=10',
      '-ac',
      '2',
      join(dir, 'score.mp3'),
    ])

    const looped = await scoredTrack([], join(dir, 'score.mp3'), 16, join(dir, 'out', 'voice.wav'))

    // Ten seconds of score for a 16 s film: past its end, before the last fade, it still plays.
    expect(await scoreDb(looped, 13.5, 14.5)).toBeGreaterThan(-40)
  })
})
