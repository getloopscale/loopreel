import { execFile } from 'node:child_process'
import { mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'

import { measureLoudness } from 'loopzero-sdk-tools/media'
import { describe, expect, it } from 'vitest'

import {
  aceStepScore,
  BRIGHTNESS_MIN_HZ,
  mixScore,
  RANGE_MAX_LU,
  screenScore,
  TARGET_LUFS,
  TRUE_PEAK_MAX,
} from './ace-step'
import { measureTempo } from './tempo'

const run = promisify(execFile)

async function folder() {
  return mkdtemp(join(tmpdir(), 'score-'))
}

/** Dark tones, a low chord, and bright ones, as a score full of plucks, bells and cymbals sounds. */
const DARK = [220, 330, 440]
const BRIGHT = [1800, 2700, 4000]

/**
 * A 20 s chord made by ffmpeg from `tones` (Hz), its volume shaped by `volume` (an ffmpeg
 * expression in t).
 */
async function chord(file: string, volume: string, extra = '', tones: number[] = DARK) {
  await run('ffmpeg', [
    '-v',
    'error',
    '-y',
    ...tones.flatMap((hz) => [
      '-f',
      'lavfi',
      '-i',
      `sine=frequency=${hz}:duration=20:sample_rate=48000`,
    ]),
    '-filter_complex',
    `${tones.map((_, i) => `[${i}]`).join('')}amix=inputs=${tones.length},volume='${volume}':eval=frame${extra},aformat=channel_layouts=stereo[a]`,
    '-map',
    '[a]',
    file,
  ])
}

// Each case runs ffmpeg over a whole track; a busy machine takes more than the default 5 s.
describe('screening a score', { timeout: 60_000 }, () => {
  it('passes a bright score that holds its energy from the first second', async () => {
    const file = join(await folder(), 'bright.wav')
    await chord(file, '0.3', '', BRIGHT)

    const screen = await screenScore(file)

    expect(screen.problems).toEqual([])
    expect(screen.brightnessHz).toBeGreaterThan(BRIGHTNESS_MIN_HZ)
  })

  it('names a dark score, as the warm piano scores Paulo heard as lifeless were', async () => {
    const file = join(await folder(), 'dark.wav')
    await chord(file, '0.3')

    expect((await screenScore(file)).problems.join('\n')).toMatch(/dark/)
  })

  it('names a score that swells from a quiet opening instead of holding its energy', async () => {
    const file = join(await folder(), 'swell.wav')
    await chord(file, '0.01+0.5*pow(t/20,3)', '', BRIGHT)

    const screen = await screenScore(file)

    expect(screen.rangeLu).toBeGreaterThan(RANGE_MAX_LU)
    expect(screen.problems.join('\n')).toMatch(/swells/)
  })

  it('names a score that is clipped flat', async () => {
    const file = join(await folder(), 'clipped.wav')
    // Low tones: a high sine passes its peak in too few samples to read as flat when clipped.
    // The clip is explicit: whether converting to s16 flattens the overdriven peaks depends on
    // the ffmpeg version (6.1 does, the 5.1 of the render sandbox does not).
    await chord(file, '0.05+0.4*t/20', ",volume=20,aeval='max(-0.9\\,min(0.9\\,val(0)))'")

    expect((await screenScore(file)).problems.join('\n')).toMatch(/clipped/)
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

  it('keeps each effect within a frame and a half of its instant in the delivered film', async () => {
    const dir = await folder()
    const score = join(dir, 'score.wav')
    await chord(score, '0.02')
    const effects = join(dir, 'effects.wav')
    // prettier-ignore
    await run('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', "aevalsrc='if(between(t,4,4.002),0.8,0)':s=48000:d=8", effects])
    const film = join(dir, 'film.mp4')
    // prettier-ignore
    await run('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'color=c=white:s=320x180:r=60:d=8', '-c:v', 'libx264', film])
    const out = join(dir, 'mixed.mp4')

    await mixScore({ film, score, effects, output: out })

    // prettier-ignore
    const { stdout } = await run('ffmpeg', ['-v', 'error', '-i', out, '-ss', '3.5', '-t', '1', '-ac', '1', '-ar', '48000', '-f', 'f32le', '-'], { encoding: 'buffer', maxBuffer: 16 * 1024 * 1024 })
    const x = new Float32Array(stdout.buffer, stdout.byteOffset, Math.floor(stdout.byteLength / 4))
    let loudest = 0
    for (let i = 1; i < x.length; i++)
      if (Math.abs(x[i] ?? 0) > Math.abs(x[loudest] ?? 0)) loudest = i
    expect(Math.abs(3.5 + loudest / 48_000 - 4)).toBeLessThanOrEqual(1.5 / 60)
  }, 120_000)

  it('delivers the effects without the score at the level they play in the mix', async () => {
    const dir = await folder()
    const score = join(dir, 'score.wav')
    await chord(score, '0.05')
    const effects = join(dir, 'effects.wav')
    // A 100 ms tone at 2 s and at 5 s; the score plays alone everywhere else.
    // prettier-ignore
    await run('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'sine=frequency=2000:duration=8:sample_rate=48000', '-af', "volume='0.5*(between(t,2,2.1)+between(t,5,5.1))':eval=frame", effects])
    const film = join(dir, 'film.mp4')
    // prettier-ignore
    await run('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'color=c=white:s=320x180:r=60:d=8', '-c:v', 'libx264', film])
    const out = join(dir, 'mixed.mp4')
    const bare = join(dir, 'without-music.mp4')

    await mixScore({ film, score, effects, output: out, withoutMusic: bare })

    /** The RMS level, in dB, of `file` from `from` for `seconds`, through a 2 kHz band. */
    const level = async (file: string, from: number, seconds: number, band = true) => {
      // prettier-ignore
      const { stdout } = await run('ffmpeg', ['-v', 'error', '-i', file, '-ss', String(from), '-t', String(seconds), ...(band ? ['-af', 'bandpass=f=2000:w=200'] : []), '-ac', '1', '-ar', '48000', '-f', 'f32le', '-'], { encoding: 'buffer', maxBuffer: 16 * 1024 * 1024 })
      const x = new Float32Array(
        stdout.buffer,
        stdout.byteOffset,
        Math.floor(stdout.byteLength / 4),
      )
      let sum = 0
      for (const v of x) sum += v * v
      return 10 * Math.log10(sum / x.length + 1e-12)
    }
    // The same effect, as loud as in the mix, and nothing where only the score played.
    expect(
      Math.abs((await level(bare, 2.02, 0.06)) - (await level(out, 2.02, 0.06))),
    ).toBeLessThanOrEqual(1)
    expect(await level(bare, 3, 1.5, false)).toBeLessThan(-60)
    const picture = await run('ffprobe', [
      '-v',
      'error',
      '-show_entries',
      'format=duration',
      '-of',
      'csv=p=0',
      bare,
    ])
    expect(Number(picture.stdout)).toBeCloseTo(8, 0)
    expect((await measureLoudness(bare)).truePeakDbtp).toBeLessThanOrEqual(TRUE_PEAK_MAX)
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
  /** A generator that answers each seed with a steady chord of the tones in `tones[seed]`. */
  function fakeGenerate(tones: Record<number, number[]>) {
    return async (request: { seeds: number[] }) => {
      const dir = await folder()
      const out = []
      for (const seed of request.seeds) {
        const file = join(dir, `${seed}.wav`)
        await chord(file, '0.3', '', tones[seed] ?? DARK)
        out.push({ seed, wav: await readFile(file) })
      }
      return out
    }
  }

  it('returns the MP3 of the brightest passing track', async () => {
    const compose = aceStepScore({
      seeds: [1, 2, 3],
      generate: fakeGenerate({ 1: [1500, 2300, 3200], 2: [2500, 3700, 5000], 3: DARK }),
    })

    const mp3 = Buffer.from(await compose('bright electronic pop, no vocals', 20))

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
    expect((await screenScore(file)).brightnessHz).toBeGreaterThan(3000)
  }, 120_000)

  it('asks for the film tempo and passes over a track too far from it to fit', async () => {
    const asked: (number | undefined)[] = []
    // Seed 1 is the brighter track but pulses at 100 BPM; seed 2 pulses at 120 BPM.
    const pulse = (bpm: number) => `0.3*(0.4+0.6*exp(-25*mod(t,${60 / bpm})))`
    const compose = aceStepScore({
      seeds: [1, 2],
      generate: async (request) => {
        asked.push(request.bpm)
        const dir = await folder()
        const one = join(dir, '1.wav')
        const two = join(dir, '2.wav')
        await chord(one, pulse(100), '', [2500, 3700, 5000])
        await chord(two, pulse(120), '', BRIGHT)
        return [
          { seed: 1, wav: await readFile(one) },
          { seed: 2, wav: await readFile(two) },
        ]
      },
    })

    const mp3 = Buffer.from(
      await compose('bright electronic pop, 120 BPM, no vocals', 20, undefined, 120),
    )

    expect(asked).toEqual([120])
    const file = join(await folder(), 'chosen.mp3')
    await writeFile(file, mp3)
    expect((await measureTempo(file, 120)).bpm).toBeCloseTo(120, 0)
  }, 120_000)

  it('names every track and its fault when none passes', async () => {
    const compose = aceStepScore({ seeds: [1, 2], generate: fakeGenerate({ 1: DARK, 2: DARK }) })

    await expect(compose('warm piano and soft pads, no vocals', 20)).rejects.toThrow(
      /no score passed the screen:\n- seed 1: the track is dark[\s\S]*- seed 2: the track is dark/,
    )
  }, 120_000)
})
