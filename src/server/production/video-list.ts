import { readdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'

import type { Workflow } from 'loopzero-sdk/workflow'
import { z } from 'zod'

import { videoRequestSchema, type VideoRequest, type VideoSummary } from '../../shared/video.js'
import { VIDEO_DIR, videoDirOf, writeWhole } from '../platform/video-files.js'
import { videoStatus } from './video-status.js'

/** The file in a video's folder that records its order. */
export const ORDER_FILE = 'order.json'

const orderRecordSchema = videoRequestSchema.extend({ orderedAt: z.iso.datetime() })

/**
 * Records an order in the video's folder, so the video is listed from the moment it is ordered.
 * The workflow lists only runs in flight; a finished one is known by its history, not listed.
 */
export async function recordOrder(
  request: VideoRequest,
  orderedAt: Date,
  root: string = VIDEO_DIR,
): Promise<void> {
  const record = { ...request, orderedAt: orderedAt.toISOString() }
  await writeWhole(join(videoDirOf(request.videoId, root), ORDER_FILE), JSON.stringify(record))
}

/** The order recorded for a video, or `undefined` when none was. */
export async function recordedOrder(
  videoId: string,
  root: string = VIDEO_DIR,
): Promise<VideoRequest | undefined> {
  const text = await readFile(join(videoDirOf(videoId, root), ORDER_FILE), 'utf8').catch(
    (error: unknown) => {
      if (error instanceof Error && 'code' in error && error.code === 'ENOENT') return undefined
      throw error
    },
  )
  if (text === undefined) return undefined
  return videoRequestSchema.parse(JSON.parse(text))
}

/** Every recorded video with where it is now, the latest order first. */
export async function listVideos(
  workflow: Pick<Workflow, 'listRuns' | 'history'>,
  root: string = VIDEO_DIR,
): Promise<VideoSummary[]> {
  const folders = await readdir(root, { withFileTypes: true }).catch((error: unknown) => {
    if (error instanceof Error && 'code' in error && error.code === 'ENOENT') return []
    throw error
  })
  const videos: VideoSummary[] = []
  for (const folder of folders) {
    if (!folder.isDirectory()) continue
    const text = await readFile(join(root, folder.name, ORDER_FILE), 'utf8').catch(
      (error: unknown) => {
        // A folder without an order belongs to a video ordered before orders were recorded.
        if (error instanceof Error && 'code' in error && error.code === 'ENOENT') return undefined
        throw error
      },
    )
    if (text === undefined) continue
    const order = orderRecordSchema.parse(JSON.parse(text))
    videos.push({ ...order, state: await videoStatus(workflow, order.videoId, root) })
  }
  return videos.sort((a, b) => b.orderedAt.localeCompare(a.orderedAt))
}
