import { execFile } from 'node:child_process'
import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'

import { describe, expect, it } from 'vitest'

import { effectsTrack, SOUND_KINDS, studioSounds } from './cues'

const run = promisify(execFile)

/** A short burst of noise, the stand-in for a run of keystrokes. */
async function burst(file: string) {
  await run('ffmpeg', [
    '-v',
    'error',
    '-y',
    '-f',
    'lavfi',
    '-i',
    'anoisesrc=d=0.08:a=0.5:r=48000',
    file,
  ])
}

/** The instants, in seconds, where the track turns from silence to sound before `end`. */
async function onsets(file: string, end: number): Promise<number[]> {
  const { stderr } = await run('ffmpeg', [
    '-v',
    'info',
    '-i',
    file,
    '-af',
    'silencedetect=n=-40dB:d=0.2',
    '-f',
    'null',
    '-',
  ])
  return [...stderr.matchAll(/silence_end: ([\d.]+)/g)]
    .map((match) => Number(match[1]))
    .filter((at) => at < end - 0.05)
}

/** A tone that swells for 0.1 s to its peak, then decays: onset at 0.05 s, peak at 0.1 s. */
async function swell(file: string) {
  // prettier-ignore
  await run('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', "aevalsrc='if(lt(t,0.1),0.2*t/0.1,exp(-(t-0.1)*40))*sin(2*PI*800*t)':s=48000:d=0.4", file])
}

/** The samples of `file` at 48 kHz, mono. */
async function samples(file: string): Promise<Float32Array> {
  const { stdout } = await run(
    'ffmpeg',
    ['-v', 'error', '-i', file, '-ac', '1', '-ar', '48000', '-f', 'f32le', '-'],
    { encoding: 'buffer', maxBuffer: 64 * 1024 * 1024 },
  )
  return new Float32Array(stdout.buffer, stdout.byteOffset, stdout.byteLength / 4)
}

/** The instant, in seconds, of the loudest sample of `file`. */
async function peakAt(file: string): Promise<number> {
  const x = await samples(file)
  let best = 0
  for (let i = 1; i < x.length; i++) if (Math.abs(x[i] ?? 0) > Math.abs(x[best] ?? 0)) best = i
  return best / 48_000
}

/** The instant, in seconds, where `file` first reaches a tenth of its loudest sample. */
async function onsetAt(file: string): Promise<number> {
  const x = await samples(file)
  let peak = 0
  for (const v of x) peak = Math.max(peak, Math.abs(v))
  return x.findIndex((v) => Math.abs(v) >= peak * 0.1) / 48_000
}

const FRAME = 1 / 60

describe('the effects track of a film', () => {
  it('plays each sound at the instant its cue names, for the whole film', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'cues-'))
    // A sound that runs on starts on its cue; an impact would be placed by its loudest sample.
    const type = join(dir, 'type.wav')
    await burst(type)
    const output = join(dir, 'effects.wav')
    await effectsTrack({
      cues: [
        { t: 1, sound: 'type' },
        { t: 3.5, sound: 'type' },
      ],
      sounds: { type },
      seconds: 6,
      output,
    })
    const found = await onsets(output, 6)
    expect(found).toHaveLength(2)
    expect(found[0]).toBeCloseTo(1, 1)
    expect(found[1]).toBeCloseTo(3.5, 1)
    const { stdout } = await run('ffprobe', [
      '-v',
      'error',
      '-show_entries',
      'format=duration',
      '-of',
      'csv=p=0',
      output,
    ])
    expect(Number(stdout)).toBeCloseTo(6, 1)
  }, 60_000)

  it('lands an impact sound at its loudest on the instant its cue names', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'cues-'))
    const pop = join(dir, 'pop.wav')
    await swell(pop)
    const output = join(dir, 'effects.wav')

    await effectsTrack({ cues: [{ t: 1, sound: 'pop' }], sounds: { pop }, seconds: 3, output })

    expect(Math.abs((await peakAt(output)) - 1)).toBeLessThanOrEqual(FRAME)
  }, 60_000)

  it('starts a sound that runs on, such as typing, on the instant its cue names', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'cues-'))
    const type = join(dir, 'type.wav')
    await swell(type)
    const output = join(dir, 'effects.wav')

    await effectsTrack({ cues: [{ t: 1, sound: 'type' }], sounds: { type }, seconds: 3, output })

    expect(Math.abs((await onsetAt(output)) - 1)).toBeLessThanOrEqual(FRAME)
  }, 60_000)

  it('sets each effect a few decibels over the score around its instant', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'cues-'))
    const pop = join(dir, 'pop.wav')
    await swell(pop)
    // A loud bed for the first half of the film and a quiet one after: one gain cannot suit both.
    const bed = join(dir, 'score.wav')
    // prettier-ignore
    await run('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', "aevalsrc='if(lt(t,2),0.5,0.02)*sin(2*PI*220*t)':s=48000:d=4", bed])
    const output = join(dir, 'effects.wav')

    await effectsTrack({
      cues: [
        { t: 1, sound: 'pop' },
        { t: 3, sound: 'pop' },
      ],
      sounds: { pop },
      seconds: 4,
      output,
      bed,
    })

    const effects = await samples(output)
    const score = await samples(bed)
    const over = (at: number) => {
      const from = Math.round((at - 0.05) * 48_000)
      const to = Math.round((at + 0.05) * 48_000)
      const level = (x: Float32Array) =>
        Math.sqrt(x.subarray(from, to).reduce((sum, v) => sum + v * v, 0) / (to - from))
      return 20 * Math.log10(level(effects) / level(score))
    }
    expect(over(1)).toBeCloseTo(7, 0)
    expect(over(3)).toBeCloseTo(7, 0)
  }, 60_000)

  it('measures the score over the stretch an effect is heard, not a gap at its instant', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'cues-'))
    const pop = join(dir, 'pop.wav')
    await swell(pop)
    // A steady bed that drops 40 dB for 0.1 s right where the cue falls, as a score breaks for a hit.
    const bed = join(dir, 'score.wav')
    // prettier-ignore
    await run('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', "aevalsrc='if(between(t,0.95,1.05),0.003,0.3)*sin(2*PI*220*t)':s=48000:d=3", bed])
    const output = join(dir, 'effects.wav')

    await effectsTrack({ cues: [{ t: 1, sound: 'pop' }], sounds: { pop }, seconds: 3, output, bed })

    const effects = await samples(output)
    const peak = effects.reduce((most, v) => Math.max(most, Math.abs(v)), 0)
    // The bed's peak is 0.3; an effect turned down to sit over the gap would stay far below it.
    expect(peak).toBeGreaterThan(0.3)
  }, 60_000)

  it('finds a sound in the studio library for every kind a cue can name', async () => {
    const sounds = await studioSounds([...SOUND_KINDS])
    for (const kind of SOUND_KINDS) {
      const { stdout } = await run('ffprobe', [
        '-v',
        'error',
        '-show_entries',
        'stream=codec_type,sample_rate',
        '-of',
        'csv=p=0',
        sounds[kind] ?? '',
      ])
      expect(stdout.trim()).toBe('audio,48000')
    }
  }, 60_000)
})
