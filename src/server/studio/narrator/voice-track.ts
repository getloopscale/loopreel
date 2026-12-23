/**
 * The narration of a film as one track: every spoken line placed where its take starts, at its
 * gain, over silence, then brought to the loudness web players expect.
 */
import { execFile } from 'node:child_process'
import { mkdir, rename, rm } from 'node:fs/promises'
import { dirname } from 'node:path'

import { mixNarration } from 'loopzero-sdk-tools/media'
import { promisify } from 'node:util'

import { RenderError } from '../../methods/storyboard/render'

const run = promisify(execFile)

/** Integrated loudness, true peak and range of the delivered voice, the usual web targets. */
export const LOUDNESS = { integrated: -16, truePeak: -1.5, range: 11 } as const

export type PlacedLine = { file: string; start: number; gainDb: number }

/**
 * Writes the track at `output`, a 48 kHz stereo WAV exactly `duration` seconds long. The file is
 * made beside `output` and moved there only when ffmpeg finished.
 */
export async function voiceTrack(
  lines: readonly PlacedLine[],
  duration: number,
  output: string,
): Promise<string> {
  if (lines.length === 0) throw new RangeError('a voice track needs at least one line')
  const placed = lines.map(
    (line, i) =>
      `[${i}:a]aresample=48000,aformat=channel_layouts=stereo,volume=${line.gainDb}dB,` +
      `adelay=${Math.round(line.start * 1000)}:all=1[l${i}]`,
  )
  const mix =
    `${lines.map((_, i) => `[l${i}]`).join('')}amix=inputs=${lines.length}:normalize=0:dropout_transition=0,` +
    `apad,atrim=0:${duration},aresample=48000[out]`
  await mkdir(dirname(output), { recursive: true })
  const made = `${output}.part.wav`
  // prettier-ignore
  const args = [
    '-v', 'error', '-nostdin', '-y',
    ...lines.flatMap((line) => ['-i', line.file]),
    '-filter_complex', [...placed, mix].join(';'),
    // No output `-t`: it cut the track up to 70 ms short of the film. The filter ends it exactly.
    '-map', '[out]', '-ac', '2', '-ar', '48000', '-c:a', 'pcm_s16le',
    made,
  ]
  try {
    await run('ffmpeg', args, { maxBuffer: 8 << 20, timeout: 300_000 })
  } catch (error) {
    const out = error instanceof Error && 'stderr' in error ? String(error.stderr) : ''
    throw new RenderError(
      `ffmpeg could not place the voice in ${output}: ${out.trim().slice(-1500)}`,
      {
        cause: error,
      },
    )
  }
  try {
    await master(made, output)
  } finally {
    await rm(made, { force: true })
  }
  return output
}

/**
 * The score's level before the mix, in LUFS: about where launch films with music alone sit
 * (-20.7 LUFS measured on Anthropic's "Introducing Claude Managed Agents", 2026-12-18), so it is
 * heard between lines and the ducking carries it under the voice.
 */
export const SCORE_LUFS = -20

/** How long the score fades out at the end of a film it is longer than. */
export const SCORE_TAIL_SECONDS = 1.2

/**
 * The most a score may fall short of its film and still be stretched to it: 5% slower is below
 * what a listener hears, and a score kept for a product is reused for films a little longer.
 */
export const LONGEST_STRETCH = 0.05

/** How long `file` plays, in seconds. */
async function durationOf(file: string): Promise<number> {
  try {
    const { stdout } = await run('ffprobe', [
      '-v',
      'error',
      '-show_entries',
      'format=duration',
      '-of',
      'csv=p=0',
      file,
    ])
    const seconds = Number(stdout.trim())
    if (!Number.isFinite(seconds) || seconds <= 0)
      throw new Error(`no duration in "${stdout.trim()}"`)
    return seconds
  } catch (error) {
    throw new RenderError(`ffprobe could not read how long ${file} plays`, { cause: error })
  }
}

/**
 * The filter that slows a score a little shorter than the film to the film's length, so it plays
 * to the end instead of leaving silence; nothing for a score long enough or far too short.
 */
const stretchTo = (scoreSeconds: number, duration: number) =>
  scoreSeconds < duration && scoreSeconds >= duration * (1 - LONGEST_STRETCH)
    ? `atempo=${(scoreSeconds / duration).toFixed(5)},`
    : ''

/** How long a score that plays again overlaps its own start, at most. */
const LOOP_CROSSFADE_SECONDS = 3

/**
 * The inputs and filter that play a score far shorter than its film again from its start, each
 * pass crossfaded into the next, until the film is covered: a product reuses the score it already
 * paid for instead of composing a longer one.
 */
function looped(score: string, scoreSeconds: number, duration: number) {
  const overlap = Math.min(LOOP_CROSSFADE_SECONDS, scoreSeconds / 4)
  const passes = Math.ceil((duration - overlap) / (scoreSeconds - overlap))
  const inputs = Array.from({ length: passes }, () => ['-i', score]).flat()
  let chain = ''
  let last = '[0:a]'
  for (let i = 1; i < passes; i++) {
    chain += `${last}[${i}:a]acrossfade=d=${overlap.toFixed(3)}[x${i}];`
    last = `[x${i}]`
  }
  return { inputs, chain, last }
}

async function ffmpeg(args: readonly string[], what: string) {
  try {
    await run('ffmpeg', ['-v', 'error', '-nostdin', '-y', ...args], {
      maxBuffer: 8 << 20,
      timeout: 300_000,
    })
  } catch (error) {
    const out = error instanceof Error && 'stderr' in error ? String(error.stderr) : ''
    throw new RenderError(`ffmpeg could not ${what}: ${out.trim().slice(-1500)}`, { cause: error })
  }
}

/**
 * The sample ceiling of the master's limiter, -3.5 dBFS: 2 dB under the true peak the film must
 * keep, the room AAC needs, since encoding raised a track mastered to -1.5 up to +0.2 dBTP.
 */
export const MASTER_CEILING_DB = -3.5

async function integratedLoudness(file: string): Promise<number> {
  try {
    const { stderr } = await run(
      'ffmpeg',
      ['-nostdin', '-i', file, '-af', 'ebur128', '-f', 'null', '-'],
      { maxBuffer: 32 << 20, timeout: 300_000 },
    )
    const found = /I:\s+(-?[\d.]+) LUFS/.exec(stderr.slice(stderr.lastIndexOf('Summary')))
    if (!found?.[1]) throw new RenderError(`ffmpeg measured no loudness in ${file}`)
    return Number(found[1])
  } catch (error) {
    if (error instanceof RenderError) throw error
    throw new RenderError(`ffmpeg could not measure ${file}`, { cause: error })
  }
}

/**
 * Brings `input` to {@link LOUDNESS} at `output`: measured, moved by the gain it lacks, and held
 * under {@link MASTER_CEILING_DB} by a limiter run four times oversampled, so peaks between
 * samples are caught. Twice, since the limiter takes back a little of the gain. A single
 * `loudnorm` pass guessed its gain as it went and left a score that starts loud and fades 3 LU
 * under the target.
 */
/** How close to {@link LOUDNESS} a master lands, in LU. */
const MASTER_TOLERANCE_LU = 0.3
/** The most gains a master tries on its input before it gives up. */
const MASTER_PASSES = 6

async function master(input: string, output: string): Promise<void> {
  const ceiling = 10 ** (MASTER_CEILING_DB / 20)
  const made = `${output}.master.wav`
  const limited = async (gain: number) => {
    // prettier-ignore
    await ffmpeg([
      '-i', input,
      '-af', `volume=${gain.toFixed(2)}dB,aresample=192000,alimiter=limit=${ceiling.toFixed(4)}:attack=1:release=60:level=0,aresample=48000`,
      '-ac', '2', '-ar', '48000', '-c:a', 'pcm_s16le', made,
    ], `master ${input}`)
    return integratedLoudness(made)
  }
  // The input is limited once, at a gain found by measuring: a score whose peaks sit far over its
  // loudness loses part of any gain to the limiter, so each try aims by how the last two answered.
  let gain = LOUDNESS.integrated - (await integratedLoudness(input))
  let loudness = await limited(gain)
  let before: { gain: number; loudness: number } | undefined
  for (let pass = 2; Math.abs(LOUDNESS.integrated - loudness) > MASTER_TOLERANCE_LU; pass++) {
    if (pass > MASTER_PASSES) {
      await rm(made, { force: true })
      throw new RenderError(
        `could not bring ${input} to ${LOUDNESS.integrated} LUFS in ${MASTER_PASSES} tries; it reached ${loudness.toFixed(1)} LUFS`,
      )
    }
    const slope =
      before && Math.abs(gain - before.gain) > 0.01
        ? (loudness - before.loudness) / (gain - before.gain)
        : 0.5
    before = { gain, loudness }
    gain += (LOUDNESS.integrated - loudness) / Math.max(0.1, slope)
    loudness = await limited(gain)
  }
  await rename(made, output)
}

/**
 * Writes at `output` the narration over the score, or the score alone when there are no lines: the score brought to {@link SCORE_LUFS}, the
 * voice placed and ducked over it by LoopZero's narration mix, the end faded when the score runs
 * past the film, and the whole brought to {@link LOUDNESS}. A 48 kHz stereo WAV, `duration` long.
 */
export async function scoredTrack(
  lines: readonly PlacedLine[],
  score: string,
  duration: number,
  output: string,
): Promise<string> {
  await mkdir(dirname(output), { recursive: true })
  const leveled = `${output}.score.wav`
  const mixed = `${output}.mix.wav`
  const made = `${output}.part.wav`
  try {
    const scoreSeconds = await durationOf(score)
    const level = `loudnorm=I=${SCORE_LUFS}:TP=-2:LRA=${LOUDNESS.range},aresample=48000`
    if (scoreSeconds < duration * (1 - LONGEST_STRETCH)) {
      const { inputs, chain, last } = looped(score, scoreSeconds, duration)
      // prettier-ignore
      await ffmpeg([
        ...inputs,
        '-filter_complex', `${chain}${last}${level}[out]`, '-map', '[out]',
        '-ac', '2', '-ar', '48000', '-c:a', 'pcm_s16le', leveled,
      ], `play the score ${score} again to cover the film`)
    } else
      // prettier-ignore
      await ffmpeg([
        '-i', score,
        '-af', `${stretchTo(scoreSeconds, duration)}${level}`,
        '-ac', '2', '-ar', '48000', '-c:a', 'pcm_s16le', leveled,
      ], `level the score ${score}`)
    const tail = Math.max(0, duration - SCORE_TAIL_SECONDS)
    if (lines.length === 0)
      // A film told in words on screen: the score alone, faded where the film ends.
      // prettier-ignore
      await ffmpeg([
        '-i', leveled,
        '-af', `apad,atrim=0:${duration},afade=t=out:st=${tail}:d=${SCORE_TAIL_SECONDS}`,
        '-ac', '2', '-ar', '48000', '-c:a', 'pcm_s16le', mixed,
      ], `fade the score ${score}`)
    else
      await mixNarration({
        music: leveled,
        takes: lines.map((line) => ({ file: line.file, start: line.start, gainDb: line.gainDb })),
        duration,
        bed: [
          [tail, 0],
          [duration, -40],
        ],
        output: mixed,
      })
    // prettier-ignore
    await ffmpeg([
      '-i', mixed,
      '-af', `apad,atrim=0:${duration}`,
      '-ac', '2', '-ar', '48000', '-c:a', 'pcm_s16le', made,
    ], `fit the scored track ${output} to the film`)
    await master(made, output)
  } finally {
    await rm(leveled, { force: true })
    await rm(mixed, { force: true })
    await rm(made, { force: true })
  }
  return output
}
