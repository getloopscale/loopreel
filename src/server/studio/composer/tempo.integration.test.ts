import { execFile } from 'node:child_process'
import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'

import { describe, expect, it } from 'vitest'

import { fitScoreToTempo, measureTempo, TempoError } from './tempo'

const run = promisify(execFile)

/** A drum-like click track: a short tone at every beat of `bpm`, the first at `first` seconds. */
async function clicks(file: string, bpm: number, first: number, seconds: number) {
  const beat = 60 / bpm
  // prettier-ignore
  await run('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', `aevalsrc='0.7*sin(2*PI*900*t)*exp(-60*mod(t-${first},${beat}))*gte(t,${first})':s=48000:d=${seconds}`, file])
}

/** The instants, in seconds, where each click of `file` peaks. */
async function clickPeaks(file: string): Promise<number[]> {
  const { stdout } = await run(
    'ffmpeg',
    ['-v', 'error', '-i', file, '-ac', '1', '-ar', '48000', '-f', 'f32le', '-'],
    { encoding: 'buffer', maxBuffer: 64 * 1024 * 1024 },
  )
  const x = new Float32Array(stdout.buffer, stdout.byteOffset, Math.floor(stdout.byteLength / 4))
  const peaks: number[] = []
  const block = 480
  let last = -1
  for (let start = 0; start + block <= x.length; start += block) {
    let loud = 0
    for (let i = start; i < start + block; i++) loud = Math.max(loud, Math.abs(x[i] ?? 0))
    if (loud > 0.35 && (last < 0 || start - last > 48_000 * 0.2)) {
      let at = start
      for (let i = start; i < Math.min(x.length, start + 4800); i++)
        if (Math.abs(x[i] ?? 0) > Math.abs(x[at] ?? 0)) at = i
      peaks.push(at / 48_000)
      last = start
    }
  }
  return peaks
}

describe('the tempo of a score', () => {
  it('measures the tempo and the first beat of a track', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'tempo-'))
    const file = join(dir, 'score.wav')
    await clicks(file, 114.4, 0.21, 30)

    const tempo = await measureTempo(file, 112)

    expect(tempo.bpm).toBeCloseTo(114.4, 1)
    expect(tempo.firstBeat).toBeCloseTo(0.21, 2)
  }, 60_000)

  it('brings a track to the film tempo with a beat on every multiple of the beat length', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'tempo-'))
    const file = join(dir, 'score.wav')
    await clicks(file, 114.4, 0.21, 52)
    const output = join(dir, 'fitted.wav')

    await fitScoreToTempo({ file, bpm: 120, seconds: 45, output })

    const peaks = (await clickPeaks(output)).filter((at) => at < 45)
    expect(peaks.length).toBeGreaterThanOrEqual(88)
    for (const at of peaks) {
      const offBeat = Math.abs(at - Math.round(at / 0.5) * 0.5)
      expect(offBeat, `click at ${at.toFixed(3)} s`).toBeLessThanOrEqual(1 / 60)
    }
    const { stdout } = await run('ffprobe', [
      '-v',
      'error',
      '-show_entries',
      'format=duration',
      '-of',
      'csv=p=0',
      output,
    ])
    expect(Number(stdout)).toBeGreaterThanOrEqual(45)
  }, 120_000)

  it('refuses a track too far from the film tempo to stretch unheard', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'tempo-'))
    const file = join(dir, 'score.wav')
    await clicks(file, 100, 0.1, 52)

    await expect(
      fitScoreToTempo({ file, bpm: 120, seconds: 45, output: join(dir, 'fitted.wav') }),
    ).rejects.toThrow(TempoError)
  }, 60_000)

  it('refuses a track too short to fill the film once brought to its tempo', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'tempo-'))
    const file = join(dir, 'score.wav')
    await clicks(file, 116, 0.1, 44)

    await expect(
      fitScoreToTempo({ file, bpm: 120, seconds: 45, output: join(dir, 'fitted.wav') }),
    ).rejects.toThrow(/shorter than the 45 s film/)
  }, 60_000)
})
