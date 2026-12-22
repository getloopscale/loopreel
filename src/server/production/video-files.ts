import { mkdir, rename, writeFile } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'

/** Where the files of each video are kept: `<dir>/<videoId>/`. */
export const VIDEO_DIR = resolve(process.env.LOOPREEL_VIDEO_DIR ?? '.data/videos')

/** The directory of one video's files. */
export const videoDirOf = (videoId: string, root: string = VIDEO_DIR) => join(root, videoId)

/**
 * Writes `bytes` at `path` whole or not at all, so a stage that runs again after a crash never
 * reads half a file.
 */
export async function writeWhole(path: string, bytes: Uint8Array | string): Promise<void> {
  await mkdir(dirname(path), { recursive: true })
  await writeFile(`${path}.part`, bytes)
  await rename(`${path}.part`, path)
}
