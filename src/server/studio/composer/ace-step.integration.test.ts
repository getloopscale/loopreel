import { execFile } from 'node:child_process'
import { mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'

import { measureLoudness } from 'loopzero-sdk-tools/media'
import { describe, expect, it } from 'vitest'

import { aceStepScore, mixScore, screenScore, TARGET_LUFS, TRUE_PEAK_MAX } from './ace-step'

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

// Each case runs ffmpeg over a whole track; a busy machine takes more than the default 5 s.
describe('screening a score', { timeout: 60_000 }, () => {
  it('passes a clean score that builds from a quiet opening', async () => {
    const file = join(await folder(), 'clean.wav')
    await chord(file, '0.05+0.4*t/20')
    expect((await screenScore(file)).problems).toEqual([])
  })

  it('passes a score that builds gently, as the Platewise track kept at 1.9 LU did', async () => {
    const file = join(await folder(), 'gentle.wav')
    await chord(file, '0.3+0.15*t/20')
    const screen = await screenScore(file)
    expect(screen.build).toBeGreaterThan(1.5)
    expect(screen.build).toBeLessThan(3)
    expect(screen.problems).toEqual([])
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

    const loudness = await measureLoudness(out)
    expect(Math.abs(loudness.integratedLufs - TARGET_LUFS)).toBeLessThanOrEqual(0.5)
    expect(loudness.truePeakDbtp).toBeLessThanOrEqual(TRUE_PEAK_MAX)
    expect(loudness.seconds).toBeCloseTo(12, 1)
  }, 120_000)
})

describe('mixing a score and sound effects under a film', () => {
  it('lets each effect stand out of the score at its instant', async () => {
    const dir = await folder()
    const score = join(dir, 'score.wav')
    await chord(score, '0.3')
    const effects = join(dir, 'effects.wav')
    await run('ffmpeg', [
      '-v',
      'error',
      '-y',
      '-f',
      'lavfi',
      '-i',
      'anoisesrc=d=0.1:a=0.5:r=48000',
      '-af',
      'adelay=4000,apad=whole_dur=12',
      '-ac',
      '1',
      effects,
    ])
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

    await mixScore({ film, score, effects, output: out })

    const peakAround = async (start: number) => {
      const { stderr } = await run('ffmpeg', [
        '-v',
        'info',
        '-ss',
        String(start),
        '-t',
        '0.3',
        '-i',
        out,
        '-af',
        'astats=measure_overall=Peak_level:measure_perchannel=none',
        '-f',
        'null',
        '-',
      ])
      return Number(/Peak level dB: (-?[\d.]+)/.exec(stderr)?.[1])
    }
    expect((await peakAround(3.95)) - (await peakAround(7))).toBeGreaterThan(3)
    const loudness = await measureLoudness(out)
    expect(Math.abs(loudness.integratedLufs - TARGET_LUFS)).toBeLessThanOrEqual(0.5)
    expect(loudness.truePeakDbtp).toBeLessThanOrEqual(TRUE_PEAK_MAX)
  }, 120_000)

  it('reaches the target when loud effects carry most of a quiet score', async () => {
    const dir = await folder()
    const score = join(dir, 'score.wav')
    await chord(score, '0.004')
    const effects = join(dir, 'effects.wav')
    // A loud 80 ms tone every 0.4 s: the effects, not the score, set the loudness of the mix.
    await run('ffmpeg', [
      '-v',
      'error',
      '-y',
      '-f',
      'lavfi',
      '-i',
      'sine=frequency=1000:duration=4:sample_rate=48000',
      '-af',
      "volume='0.7*lt(mod(t,0.4),0.08)':eval=frame",
      '-ac',
      '1',
      effects,
    ])
    const film = join(dir, 'film.mp4')
    await run('ffmpeg', [
      '-v',
      'error',
      '-y',
      '-f',
      'lavfi',
      '-i',
      'color=c=white:s=320x180:r=60:d=4',
      '-c:v',
      'libx264',
      film,
    ])
    const out = join(dir, 'mixed.mp4')

    const mixed = await mixScore({ film, score, effects, output: out })

    expect(Math.abs(mixed.integratedLufs - TARGET_LUFS)).toBeLessThanOrEqual(0.5)
    expect(mixed.truePeakDbtp).toBeLessThanOrEqual(TRUE_PEAK_MAX)
  }, 120_000)
})

describe('composing a score with ACE-Step', () => {
  /** A generator that answers each seed with a chord shaped by `shapes[seed]`. */
  function fakeGenerate(shapes: Record<number, string>) {
    return async (request: { seeds: number[] }) => {
      const dir = await folder()
      const out = []
      for (const seed of request.seeds) {
        const file = join(dir, `${seed}.wav`)
        await chord(file, shapes[seed] ?? '0.3')
        out.push({ seed, wav: await readFile(file) })
      }
      return out
    }
  }

  it('returns the MP3 of the passing track that builds the most', async () => {
    const compose = aceStepScore({
      seeds: [1, 2, 3],
      generate: fakeGenerate({ 1: '0.05+0.2*t/20', 2: '0.05+0.6*t/20', 3: '0.3' }),
    })
    const mp3 = Buffer.from(
      await compose('warm piano and soft pads, building gently, no vocals', 20),
    )
    const file = join(await folder(), 'chosen.mp3')
    await writeFile(file, mp3)
    const { stdout } = await run('ffprobe', [
      '-v',
      'error',
      '-show_entries',
      'stream=codec_name',
      '-of',
      'csv=p=0',
      file,
    ])
    expect(stdout.trim()).toBe('mp3')
    const chosen = await screenScore(file)
    expect(chosen.build).toBeGreaterThan(8)
  }, 120_000)

  it('names every track and its fault when none passes', async () => {
    const compose = aceStepScore({ seeds: [1, 2], generate: fakeGenerate({ 1: '0.3', 2: '0.3' }) })
    await expect(compose('warm piano and soft pads, no vocals', 20)).rejects.toThrow(
      /no score passed the screen:\n- seed 1: the track does not build[\s\S]*- seed 2: the track does not build/,
    )
  }, 120_000)
})
