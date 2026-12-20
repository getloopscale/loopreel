import { randomUUID } from 'node:crypto'
import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { Workflow, type WorkflowPersistenceOptions } from 'loopzero-sdk/workflow'
import { describe, expect, it } from 'vitest'

import type { VideoRequest } from '../../shared/video.js'
import { createMakeVideoWorkflow, type VideoStages } from './make-video.js'
import { sampleStages } from './sample-stages.js'
import { abandonedOf, markAbandoned, recordAbandoned } from './abandoned.js'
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

describe('videoStatus of a video whose worker died', () => {
  /** A workflow that lists one run as running, last touched at `updatedAt`. */
  const runningAt = (videoId: string, updatedAt: number) => ({
    listRuns: async () => [
      { runId: videoId, status: 'running' as const, currentStepId: 'storyboard', updatedAt },
    ],
    history: async () => [],
  })

  it('reports failed when the job gave up on a run still listed as running', async () => {
    const root = await mkdtemp(join(tmpdir(), 'loopreel-abandoned-'))
    const videoId = randomUUID()
    await recordAbandoned(videoId, 'lease_expired: worker stopped', 2000, root)

    expect(await videoStatus(runningAt(videoId, 1000), videoId, root)).toEqual({
      status: 'failed',
      afterStep: 'storyboard',
    })
  })

  it('reports working again once a retry moved the run past the record', async () => {
    const root = await mkdtemp(join(tmpdir(), 'loopreel-abandoned-'))
    const videoId = randomUUID()
    await recordAbandoned(videoId, 'lease_expired: worker stopped', 2000, root)

    expect(await videoStatus(runningAt(videoId, 3000), videoId, root)).toEqual({
      status: 'working',
      step: 'storyboard',
    })
  })

  it('reports failed for a video whose first job died before its run started', async () => {
    const root = await mkdtemp(join(tmpdir(), 'loopreel-abandoned-'))
    const workflow = createMakeVideoWorkflow({ stages: sampleStages, persistence })
    const videoId = randomUUID()
    await recordAbandoned(videoId, 'lease_expired: worker stopped', 2000, root)

    expect(await videoStatus(workflow, videoId, root)).toEqual({ status: 'failed', afterStep: '' })
  })
})

describe('markAbandoned', () => {
  it('records the video a job gave up on, so its status turns failed', async () => {
    const root = await mkdtemp(join(tmpdir(), 'loopreel-abandoned-'))
    const videoId = randomUUID()

    await markAbandoned({ runId: videoId, reason: 'lease_expired', error: 'worker stopped' }, root)

    const record = await abandonedOf(videoId, root)
    expect(record?.reason).toBe('lease_expired: worker stopped')
  })
})
