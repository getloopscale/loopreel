import { readdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'

import { z } from 'zod'

import { VIDEO_LANGUAGES, videoLanguageSchema, type ApprovalGate } from '../../../shared/video'
import type { VideoState } from '../../production/workflow'
import { videoDirOf } from '../../production/video-files'

/** At most this many pictures go with one gate question. */
export const MAX_GATE_IMAGES = 24

const pictureSchema = z.object({
  language: videoLanguageSchema,
  chapter: z.number().int().nonnegative(),
  number: z.number().int().positive(),
  at: z.number(),
})

/** Select the settled view of every chapter first. Extra views share the remaining slots. */
export function reviewPictures(state: VideoState, gate: ApprovalGate) {
  const pictures = VIDEO_LANGUAGES.flatMap((language) => {
    if (gate === 'approve-film') {
      const film = state.review?.films.find((f) => f.language === language)
      return (film?.frames ?? []).map(({ chapter, at }) => ({
        language,
        chapter,
        at,
        number: chapter + 1,
        extra: false,
      }))
    }
    if (gate !== 'approve-storyboard') return []
    if (state.authored && !state.animatic)
      return state.authored.stills
        .filter((still) => still.language === language)
        .map(({ beat, at }) => ({ language, chapter: beat, at, number: beat + 1, extra: false }))
    const film = state.animatic?.films.find((f) => f.language === language)
    const stills = film?.sheet.stills ?? []
    return stills.map(({ chapter, at }, i) => ({
      language,
      chapter,
      at,
      number: i + 1,
      extra: stills[i + 1]?.chapter === chapter,
    }))
  })
  const selected = new Set(
    [...pictures]
      .sort((a, b) => Number(a.extra) - Number(b.extra) || a.chapter - b.chapter)
      .slice(0, MAX_GATE_IMAGES),
  )
  return pictures.filter((p) => selected.has(p))
}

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
  selection?: unknown,
): Promise<string[]> {
  const root = videoDirOf(videoId, videoDir)
  if (selection !== undefined) {
    return z
      .array(pictureSchema)
      .max(MAX_GATE_IMAGES)
      .parse(selection)
      .map(({ language, number }) =>
        gate === 'approve-film'
          ? join(root, `review-${language}-${number}.jpg`)
          : join(root, `film-${language}`, `still-${number}.jpg`),
      )
  }
  // Older requests have no shot list. Spread their budget over both films, including the endings.
  const found: string[][] = []
  for (const language of VIDEO_LANGUAGES) {
    if (gate === 'approve-storyboard')
      found.push(await picturesIn(join(root, `film-${language}`), /^still-\d+\.jpg$/))
    if (gate === 'approve-film')
      found.push(await picturesIn(root, new RegExp(`^review-${language}-\\d+\\.jpg$`)))
  }
  return found.flatMap((files, i) => {
    const limit = Math.max(MAX_GATE_IMAGES / 2, MAX_GATE_IMAGES - found[1 - i].length)
    if (files.length <= limit) return files
    return Array.from(
      { length: limit },
      (_, j) => files[Math.round((j * (files.length - 1)) / (limit - 1))],
    )
  })
}

/** The pictures as the model takes them: base64 JPEG. */
export async function gateImages(
  videoId: string,
  gate: string,
  videoDir?: string,
  selection?: unknown,
) {
  const files = await gatePictures(videoId, gate, videoDir, selection)
  return Promise.all(
    files.map(async (file) => ({
      data: (await readFile(file)).toString('base64'),
      mimeType: 'image/jpeg',
    })),
  )
}
