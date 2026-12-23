import { execFile } from 'node:child_process'
import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'

import { describe, expect, it } from 'vitest'

import { effectsTrack, SOUND_KINDS, studioSounds } from './cues'

const run = promisify(execFile)

/** A short burst of noise, the stand-in for a click. */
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

describe('the effects track of a film', () => {
  it('plays each sound at the instant its cue names, for the whole film', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'cues-'))
    const click = join(dir, 'click.wav')
    await burst(click)
    const output = join(dir, 'effects.wav')
    await effectsTrack({
      cues: [
        { t: 1, sound: 'click' },
        { t: 3.5, sound: 'click' },
      ],
      sounds: { click },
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
