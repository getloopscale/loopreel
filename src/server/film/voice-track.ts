/**
 * The narration of a film as one track: every spoken line placed where its take starts, at its
 * gain, over silence, then brought to the loudness web players expect.
 */
import { execFile } from 'node:child_process'
import { mkdir, rename } from 'node:fs/promises'
import { dirname } from 'node:path'
import { promisify } from 'node:util'

import { RenderError } from './render'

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
    `apad,atrim=0:${duration},` +
    `loudnorm=I=${LOUDNESS.integrated}:TP=${LOUDNESS.truePeak}:LRA=${LOUDNESS.range},aresample=48000[out]`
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
  await rename(made, output)
  return output
}
