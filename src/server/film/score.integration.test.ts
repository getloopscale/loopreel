import { execFile } from 'node:child_process'
import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'

import { describe, expect, it } from 'vitest'

import { loudnessOf, mixScore, screenScore, TARGET_LUFS, TRUE_PEAK_MAX } from './score'

const run = promisify(execFile)

async function folder() {
  return mkdtemp(join(tmpdir(), 'score-'))
}

/** A 20 s chord made by ffmpeg, its volume shaped by `volume` (an ffmpeg expression in t). */
async function chord(file: string, volume: string, extra = '') {
  await run('ffmpeg', [
    '-v',
    'error',
    '-y',
    '-f',
    'lavfi',
    '-i',
    'sine=frequency=220:duration=20:sample_rate=48000',
    '-f',
    'lavfi',
    '-i',
    'sine=frequency=330:duration=20:sample_rate=48000',
    '-f',
    'lavfi',
    '-i',
    'sine=frequency=440:duration=20:sample_rate=48000',
    '-filter_complex',
    `[0][1][2]amix=inputs=3,volume='${volume}':eval=frame${extra},aformat=channel_layouts=stereo[a]`,
    '-map',
    '[a]',
    file,
  ])
}

describe('screening a score', () => {
  it('passes a clean score that builds from a quiet opening', async () => {
    const file = join(await folder(), 'clean.wav')
    await chord(file, '0.05+0.4*t/20')
    expect((await screenScore(file)).problems).toEqual([])
  })

  it('names a score that is clipped flat', async () => {
    const file = join(await folder(), 'clipped.wav')
    await chord(file, '0.05+0.4*t/20', ',volume=20,aformat=sample_fmts=s16')
    expect((await screenScore(file)).problems.join('\n')).toMatch(/clipped/)
  })

  it('names a score with no build from its opening to its second half', async () => {
    const file = join(await folder(), 'flat.wav')
    await chord(file, '0.3')
    expect((await screenScore(file)).problems.join('\n')).toMatch(/does not build/)
  })
})

describe('mixing a score under a film', () => {
  it('lays the score under the picture at the target loudness and under the peak ceiling', async () => {
    const dir = await folder()
    const score = join(dir, 'score.wav')
    await chord(score, '0.05+0.9*t/20')
    const film = join(dir, 'film.mp4')
    await run('ffmpeg', [
      '-v',
      'error',
      '-y',
      '-f',
      'lavfi',
      '-i',
      'color=c=white:s=320x180:r=60:d=12',
      '-c:v',
      'libx264',
      film,
    ])
    const out = join(dir, 'mixed.mp4')

    await mixScore({ film, score, output: out })

    const loudness = await loudnessOf(out)
    expect(Math.abs(loudness.integrated - TARGET_LUFS)).toBeLessThanOrEqual(0.5)
    expect(loudness.truePeak).toBeLessThanOrEqual(TRUE_PEAK_MAX)
    expect(loudness.seconds).toBeCloseTo(12, 1)
  }, 120_000)
})
