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
