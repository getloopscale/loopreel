import { randomUUID } from 'node:crypto'

import { Workflow, type WorkflowPersistenceOptions } from 'loopzero-sdk/workflow'
import { describe, expect, it } from 'vitest'

import type { VideoRequest } from '../../shared/video.js'
import { createMakeVideoWorkflow, type VideoStages } from './make-video.js'
import { sampleStages } from './sample-stages.js'
import { videoStatus } from './video-status.js'

const persistence: WorkflowPersistenceOptions = {
  backend: 'memory',
  durability: 'step',
  keepHistory: true,
}

const request = (): VideoRequest => ({
  videoId: randomUUID(),
  kind: 'demo',
  productName: 'Acme Queue',
  brief: 'Show how a support lead clears the approval queue.',
  autopilot: true,
})

async function startedVideo(stages: VideoStages = sampleStages) {
  const workflow = createMakeVideoWorkflow({ stages, persistence })
  const input = request()
  await workflow.run(input, { runId: input.videoId })
  return { workflow, videoId: input.videoId }
}

describe('videoStatus', () => {
  it('reports not_started for an id no run carries', async () => {
    const workflow = createMakeVideoWorkflow({ stages: sampleStages, persistence })

    expect(await videoStatus(workflow, randomUUID())).toEqual({ status: 'not_started' })
  })

  it('reports the gate and round a waiting video needs a review for', async () => {
    const { workflow, videoId } = await startedVideo()

    expect(await videoStatus(workflow, videoId)).toEqual({
      status: 'waiting',
      gate: 'approve-brief',
      round: 1,
      ownerOnly: false,
    })
  })

  it('reports rejected once a gate rejects the video', async () => {
    const { workflow, videoId } = await startedVideo()
    await Workflow.resume({ workflow, runId: videoId, payload: { decision: 'reject' } })

    expect(await videoStatus(workflow, videoId)).toEqual({ status: 'rejected' })
  })

  it('reports approved once the film is approved', async () => {
    const { workflow, videoId } = await startedVideo()
    for (let gate = 0; gate < 4; gate++) {
      await Workflow.resume({ workflow, runId: videoId, payload: { decision: 'approve' } })
    }

    expect(await videoStatus(workflow, videoId)).toEqual({ status: 'approved' })
  })

  it('reports failed, after the last step that finished, when a stage fails', async () => {
    const stages: VideoStages = {
      ...sampleStages,
      writeBrief: () => Promise.reject(new Error('strategist unavailable')),
    }
    const workflow = createMakeVideoWorkflow({ stages, persistence })
    const input = request()
    await workflow.run(input, { runId: input.videoId }).catch(() => undefined)

    expect(await videoStatus(workflow, input.videoId)).toEqual({
      status: 'failed',
      afterStep: 'accept-request',
    })
  })
})
