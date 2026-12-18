import { readdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'

import { VIDEO_LANGUAGES } from '../../shared/video'
import { videoDirOf } from '../video-files'

/** At most this many pictures go with one gate question. */
export const MAX_GATE_IMAGES = 24

/** The number in a still's name, so still-10 comes after still-9. */
const order = (name: string) => Number(/(\d+)\.jpg$/.exec(name)?.[1] ?? 0)

async function picturesIn(dir: string, pattern: RegExp): Promise<string[]> {
  const names = await readdir(dir).catch((error: unknown) => {
    if (error instanceof Error && 'code' in error && error.code === 'ENOENT') return []
    throw error
  })
  return names
    .filter((name) => pattern.test(name))
    .sort((a, b) => order(a) - order(b))
    .map((name) => join(dir, name))
}

/**
 * The pictures a gate is judged on, as files: the contact sheet of each language at the
 * storyboard, the frames of each delivered film at the film gate, and none at the others.
 */
export async function gatePictures(
  videoId: string,
  gate: string,
  videoDir?: string,
): Promise<string[]> {
  const root = videoDirOf(videoId, videoDir)
  const found: string[] = []
  for (const language of VIDEO_LANGUAGES) {
    if (gate === 'approve-storyboard')
      found.push(...(await picturesIn(join(root, `film-${language}`), /^still-\d+\.jpg$/)))
    if (gate === 'approve-film')
      found.push(...(await picturesIn(root, new RegExp(`^review-${language}-\\d+\\.jpg$`))))
  }
  return found.slice(0, MAX_GATE_IMAGES)
}

/** The pictures as the model takes them: base64 JPEG. */
export async function gateImages(videoId: string, gate: string, videoDir?: string) {
  const files = await gatePictures(videoId, gate, videoDir)
  return Promise.all(
    files.map(async (file) => ({
      data: (await readFile(file)).toString('base64'),
      mimeType: 'image/jpeg',
    })),
  )
}
