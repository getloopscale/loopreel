import { execFile } from 'node:child_process'
import { mkdir } from 'node:fs/promises'
import { dirname } from 'node:path'
import { promisify } from 'node:util'

import { RenderError } from './render'

const run = promisify(execFile)

/**
 * Writes the frame of `film` at `at` seconds to `output` as a 540p JPEG: a picture of the file
 * that ships, not of the page it was rendered from.
 */
export async function frameAt(film: string, at: number, output: string): Promise<string> {
  await mkdir(dirname(output), { recursive: true })
  // prettier-ignore
  const args = [
    '-v', 'error', '-nostdin', '-y', '-ss', at.toFixed(3), '-i', film,
    '-frames:v', '1', '-vf', 'scale=-2:540', '-q:v', '3', output,
  ]
  try {
    await run('ffmpeg', args, { timeout: 60_000 })
  } catch (error) {
    const out = error instanceof Error && 'stderr' in error ? String(error.stderr) : ''
    throw new RenderError(`ffmpeg could not take the frame at ${at} s of ${film}: ${out.trim()}`, {
      cause: error,
    })
  }
  return output
}

/** Keep the result, the action leading up to it and a late view if the result lands early. */
export function stripTimes(start: number, end: number, mark: number, action?: number): number[] {
  const t = (k: number) => start + (end - start) * k
  const times: number[] = []
  const candidates = [
    mark,
    action,
    t(0.08),
    mark <= t(2 / 3) ? end - 0.1 : undefined,
    t(1 / 3),
    t(2 / 3),
    t(0.5),
    t(0.85),
    t(0.2),
  ]
  for (const at of candidates) {
    if (at === undefined || at < start || at >= end) continue
    const sample = Math.round(Math.min(at, end - 0.05) * 1000) / 1000
    if (times.every((time) => Math.abs(time - sample) >= 0.05)) times.push(sample)
    if (times.length === 4) break
  }
  return times.sort((a, b) => a - b)
}

/**
 * Writes four frames of `film` as one 2 x 2 JPEG, in reading order, so a reviewer sees how a shot
 * moves and not only where it lands. Each frame is 960 px wide.
 */
export async function stripAt(film: string, times: readonly number[], output: string) {
  if (times.length !== 4) throw new RangeError(`a strip has 4 frames, got ${times.length}`)
  await mkdir(dirname(output), { recursive: true })
  // prettier-ignore
  const args = [
    '-v', 'error', '-nostdin', '-y',
    ...times.flatMap((at) => ['-ss', at.toFixed(3), '-i', film]),
    '-filter_complex',
    `${times.map((_, i) => `[${i}:v:0]scale=960:-2,setsar=1[f${i}]`).join(';')};[f0][f1][f2][f3]xstack=inputs=4:layout=0_0|w0_0|0_h0|w0_h0[out]`,
    '-map', '[out]', '-frames:v', '1', '-q:v', '3', output,
  ]
  try {
    await run('ffmpeg', args, { timeout: 120_000 })
  } catch (error) {
    const out = error instanceof Error && 'stderr' in error ? String(error.stderr) : ''
    throw new RenderError(`ffmpeg could not take the strip of ${film}: ${out.trim()}`, {
      cause: error,
    })
  }
  return output
}
