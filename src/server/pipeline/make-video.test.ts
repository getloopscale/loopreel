import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'

import { Workflow, type WorkflowPersistenceOptions } from 'loopzero-sdk/workflow'
import { afterEach, describe, expect, it } from 'vitest'

import type { VideoRequest } from '../../shared/video.js'
import { createMakeVideoWorkflow, videoStateSchema, type VideoStages } from './make-video.js'

/** Stages that record what ran, so a test can tell which work happened before a gate. */
function recordingStages() {
  const calls: string[] = []
  const done = (stage: string) => {
    calls.push(stage)
    return Promise.resolve({ stage, built: false as const })
  }
  const stages: VideoStages = {
    planScript: () => done('script'),
    buildScreens: () => done('screens'),
    narrate: (_state, language) => {
      calls.push(`narration:${language}`)
      return Promise.resolve({ stage: 'narration', built: false as const, language })
    },
    compose: () => done('composition'),
    render: () => done('render'),
    review: () => done('review'),
  }
  return { stages, calls }
}

const request = (): VideoRequest => ({
  videoId: randomUUID(),
  kind: 'launch',
  productName: 'Acme Queue',
  brief: 'Launch the new approval queue for support teams.',
})

const memory: WorkflowPersistenceOptions = { backend: 'memory' }

async function suspendedAt(workflow: { listRuns: Workflow['listRuns'] }, runId: string) {
  const run = (await workflow.listRuns()).find((entry) => entry.runId === runId)
  return run?.status === 'suspended' ? run.currentStepId : undefined
}

describe('make-video workflow', () => {
  const dirs: string[] = []
  afterEach(async () => {
    await Promise.all(dirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })))
  })

  it('writes the script, then stops for the script approval before any screen is built', async () => {
    const { stages, calls } = recordingStages()
    const workflow = createMakeVideoWorkflow({ stages, persistence: memory })
    const input = request()

    const run = await workflow.run(input, { runId: input.videoId })

    expect(run.status).toBe('suspended')
    expect(await suspendedAt(workflow, input.videoId)).toBe('approve-script')
    expect(calls).toEqual(['script'])
  })

  it('stops at each gate in order and completes after the film is approved', async () => {
    const { stages, calls } = recordingStages()
    const workflow = createMakeVideoWorkflow({ stages, persistence: memory })
    const input = request()
    const runId = input.videoId
    await workflow.run(input, { runId })

    const afterScript = await Workflow.resume({ workflow, runId, payload: { approved: true } })
    expect(afterScript.status).toBe('suspended')
    expect(await suspendedAt(workflow, runId)).toBe('approve-screens')

    const afterScreens = await Workflow.resume({ workflow, runId, payload: { approved: true } })
    expect(afterScreens.status).toBe('suspended')
    expect(await suspendedAt(workflow, runId)).toBe('approve-film')

    const done = await Workflow.resume({ workflow, runId, payload: { approved: true } })
    expect(done.status).toBe('completed')
    expect(done.approval).toEqual({ stepId: 'approve-film', approved: true })

    const state = videoStateSchema.parse(done.output)
    expect(state.narrations?.map((narration) => narration.language)).toEqual(['pt-BR', 'en-US'])
    expect(calls).toEqual([
      'script',
      'screens',
      'narration:pt-BR',
      'narration:en-US',
      'composition',
      'render',
      'review',
    ])
  })

  it('ends the run without building screens when the script is refused', async () => {
    const { stages, calls } = recordingStages()
    const workflow = createMakeVideoWorkflow({ stages, persistence: memory })
    const input = request()
    await workflow.run(input, { runId: input.videoId })

    const refused = await Workflow.resume({
      workflow,
      runId: input.videoId,
      payload: { approved: false },
    })

    expect(refused.status).toBe('completed')
    expect(refused.approval).toEqual({ stepId: 'approve-script', approved: false })
    expect(calls).toEqual(['script'])
  })

  it('rejects a request outside the four kinds before any stage runs', async () => {
    const { stages, calls } = recordingStages()
    const workflow = createMakeVideoWorkflow({ stages, persistence: memory })

    // The input reaches the workflow as JSON read back from the job store, never as a typed value.
    const fromJobStore = JSON.parse(JSON.stringify({ ...request(), kind: 'vlog' }))

    const run = await workflow.run(fromJobStore)

    expect(run.status).toBe('failed')
    expect(run.error?.name).toBe('WorkflowInputError')
    expect(calls).toEqual([])
  })

  it('resumes a suspended run from disk in a new process, as after a deploy', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'loopreel-workflow-'))
    dirs.push(dir)
    const persistence: WorkflowPersistenceOptions = {
      backend: 'json',
      dir,
      durability: 'step',
      keepHistory: true,
    }
    const input = request()
    await createMakeVideoWorkflow({ stages: recordingStages().stages, persistence }).run(input, {
      runId: input.videoId,
    })

    const { stages, calls } = recordingStages()
    const restarted = createMakeVideoWorkflow({ stages, persistence })
    const run = await Workflow.resume({
      workflow: restarted,
      runId: input.videoId,
      payload: { approved: true },
    })

    expect(run.status).toBe('suspended')
    expect(await suspendedAt(restarted, input.videoId)).toBe('approve-screens')
    expect(calls).toEqual(['screens'])
  })
})
