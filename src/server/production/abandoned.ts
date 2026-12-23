import { readFile } from 'node:fs/promises'
import { join } from 'node:path'

import { z } from 'zod'

import { VIDEO_DIR, videoDirOf, writeWhole } from '../platform/video-files.js'

/** The file in a video's folder that says its job gave up on it. */
export const ABANDONED_FILE = 'abandoned.json'

const abandonedSchema = z.object({
  /** When the job gave up, in ms since the epoch. */
  at: z.number().int().nonnegative(),
  reason: z.string(),
})
export type Abandoned = z.infer<typeof abandonedSchema>

/**
 * Records that the job working on a video gave up on it. A worker that dies mid stage leaves the
 * run listed as running for good, and the workflow cannot mark it failed on a store without leases,
 * so the video's folder keeps the fact; `videoStatus` reads it, and the video can be tried again.
 */
export async function recordAbandoned(
  videoId: string,
  reason: string,
  at: number = Date.now(),
  root: string = VIDEO_DIR,
): Promise<void> {
  const record: Abandoned = { at, reason }
  await writeWhole(join(videoDirOf(videoId, root), ABANDONED_FILE), JSON.stringify(record))
}

/** The last time a job gave up on the video, or `undefined` when none did. */
export async function abandonedOf(
  videoId: string,
  root: string = VIDEO_DIR,
): Promise<Abandoned | undefined> {
  const text = await readFile(join(videoDirOf(videoId, root), ABANDONED_FILE), 'utf8').catch(
    (error: unknown) => {
      if (error instanceof Error && 'code' in error && error.code === 'ENOENT') return undefined
      throw error
    },
  )
  return text === undefined ? undefined : abandonedSchema.parse(JSON.parse(text))
}

/** What a job tells when it gives up on a run, as LoopZero's `onFailed` hands it over. */
export type JobGaveUp = { readonly runId?: string; readonly reason: string; readonly error: string }

/** The `onFailed` of a job that makes a video: the video it gave up on is recorded as abandoned. */
export async function markAbandoned(failure: JobGaveUp, root: string = VIDEO_DIR): Promise<void> {
  if (!failure.runId) return
  await recordAbandoned(failure.runId, `${failure.reason}: ${failure.error}`, Date.now(), root)
}
