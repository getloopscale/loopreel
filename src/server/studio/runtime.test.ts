import type { Workflow } from 'loopzero-sdk/workflow'
import { describe, expect, it } from 'vitest'

import { resumeWaitingVideos } from './runtime'

describe('resumeWaitingVideos', () => {
  it('queues the decision of each video stopped at a gate, keyed by its step', async () => {
    const queued: [string, unknown, unknown][] = []
    const workflow: Pick<Workflow, 'listRuns'> = {
      listRuns: async () => [
        { runId: 'a', status: 'suspended', currentStepId: 'approve-storyboard-r1', updatedAt: 1 },
        { runId: 'b', status: 'running', currentStepId: 'build-storyboard', updatedAt: 1 },
      ],
    }
    const queue = {
      enqueue: async (name: string, input: unknown, options: unknown) => {
        queued.push([name, input, options])
        return { jobId: 'j' }
      },
    }

    const count = await resumeWaitingVideos(workflow, queue)

    expect(count).toBe(1)
    expect(queued).toEqual([
      [
        'decide-video-gate',
        { videoId: 'a', stepId: 'approve-storyboard-r1' },
        { idempotencyKey: 'decide:a:approve-storyboard-r1' },
      ],
    ])
  })
})
