import type { Workflow } from 'loopzero-sdk/workflow'

import type { VideoRequest, VideoStatus } from '../../shared/video.js'
import { VIDEO_DIR } from '../video-files.js'
import { abandonedOf } from './abandoned.js'
import { gateAt, videoStateSchema } from './make-video.js'

/** A waiting step that is not a review: the workflow and this reader disagree about its shape. */
export class UnknownWaitingStepError extends Error {
  constructor(videoId: string, stepId: string) {
    super(`video ${videoId} waits at step "${stepId}", which is not a gate review`)
    this.name = 'UnknownWaitingStepError'
  }
}

/** A run that is neither listed nor finished with an outcome: its history and its listing disagree. */
export class UnfinishedRunError extends Error {
  constructor(videoId: string, stepId: string) {
    super(
      `video ${videoId} is not listed as running, but its last checkpoint (${stepId}) has no outcome`,
    )
    this.name = 'UnfinishedRunError'
  }
}

/**
 * Where a video is, read from its workflow run. A run in flight is listed by `listRuns`; one that
 * ended is known only by its history, so the workflow needs `keepHistory`. A run its job gave up on
 * (see `recordAbandoned`) is failed, whatever the run says.
 */
export async function videoStatus(
  workflow: Pick<Workflow, 'listRuns' | 'history'>,
  videoId: string,
  root: string = VIDEO_DIR,
): Promise<VideoStatus> {
  const listed = (await workflow.listRuns()).find((run) => run.runId === videoId)
  if (listed?.status === 'suspended') {
    const review = gateAt(listed.currentStepId)
    if (!review) throw new UnknownWaitingStepError(videoId, listed.currentStepId)
    return { status: 'waiting', ...review }
  }
  if (listed?.status === 'running') {
    // A run its job gave up on after that run last moved: its worker died, so nothing will move it.
    const abandoned = await abandonedOf(videoId, root)
    if (abandoned && abandoned.at >= listed.updatedAt)
      return { status: 'failed', afterStep: listed.currentStepId }
    return { status: 'working', step: listed.currentStepId }
  }
  if (listed?.status === 'failed' || listed?.status === 'cancelled') {
    return { status: 'failed', afterStep: listed.currentStepId }
  }

  const last = (await workflow.history(videoId)).at(-1)
  if (!last)
    return (await abandonedOf(videoId, root))
      ? { status: 'failed', afterStep: '' }
      : { status: 'not_started' }
  const { outcome } = videoStateSchema.parse(last.state)
  if (outcome === undefined) throw new UnfinishedRunError(videoId, last.stepId)
  return { status: outcome }
}

/** The order a video was started with, or `undefined` while no run carries its id. */
export async function orderedRequest(
  workflow: Pick<Workflow, 'history'>,
  videoId: string,
): Promise<VideoRequest | undefined> {
  const last = (await workflow.history(videoId)).at(-1)
  return last ? videoStateSchema.parse(last.state).request : undefined
}
