import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'

import { Workflow, type WorkflowPersistenceOptions } from 'loopzero-sdk/workflow'
import { afterEach, describe, expect, it } from 'vitest'

import { APPROVAL_GATES, type VideoRequest } from '../../shared/video.js'
import { createMakeVideoWorkflow, videoStateSchema, type VideoStages } from './make-video.js'

/** Stages that record what ran, so a test can tell which work happened before a gate. */
function recordingStages() {
  const calls: string[] = []
  const done = (stage: string) => {
    calls.push(stage)
    return Promise.resolve({ stage, built: false as const })
  }
  const stages: VideoStages = {
    writeBrief: () => done('brief'),
    planScript: () => done('script'),
    directArt: () => done('art-direction'),
    buildScreens: () => done('screens'),
    narrate: (_state, language) => {
      calls.push(`narration:${language}`)
      return Promise.resolve({ stage: 'narration', built: false as const, language })
    },
    buildAnimatic: () => done('animatic'),
    compose: () => done('composition'),
    designSound: () => done('sound'),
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

  it('stops at the four studio checkpoints, in the order the shared gate list names them', () => {
    const workflow = createMakeVideoWorkflow({
      stages: recordingStages().stages,
      persistence: memory,
    })

    const gates = workflow
      .describe()
      .steps.filter((step) => step.kind === 'suspend')
      .map((step) => step.id)

    expect(gates).toEqual([...APPROVAL_GATES])
  })

  it('writes the brief, then stops for its approval before the script is written', async () => {
    const { stages, calls } = recordingStages()
    const workflow = createMakeVideoWorkflow({ stages, persistence: memory })
    const input = request()

    const run = await workflow.run(input, { runId: input.videoId })

    expect(run.status).toBe('suspended')
    expect(await suspendedAt(workflow, input.videoId)).toBe('approve-brief')
    expect(calls).toEqual(['brief'])
  })

  it('narrates and builds the animatic before the storyboard approval, and animates only after it', async () => {
    const { stages, calls } = recordingStages()
    const workflow = createMakeVideoWorkflow({ stages, persistence: memory })
    const input = request()
    const runId = input.videoId
    await workflow.run(input, { runId })
    await Workflow.resume({ workflow, runId, payload: { approved: true } })

    await Workflow.resume({ workflow, runId, payload: { approved: true } })

    expect(await suspendedAt(workflow, runId)).toBe('approve-storyboard')
    expect(calls).toEqual([
      'brief',
      'script',
      'art-direction',
      'screens',
      'narration:pt-BR',
      'narration:en-US',
      'animatic',
    ])
  })

  it('completes after the film is approved, with the narration in both languages', async () => {
    const { stages, calls } = recordingStages()
    const workflow = createMakeVideoWorkflow({ stages, persistence: memory })
    const input = request()
    const runId = input.videoId
    await workflow.run(input, { runId })
    const gatesBeforeTheFilm = APPROVAL_GATES.length - 1
    for (let gate = 0; gate < gatesBeforeTheFilm; gate++) {
      await Workflow.resume({ workflow, runId, payload: { approved: true } })
    }

    const done = await Workflow.resume({ workflow, runId, payload: { approved: true } })

    expect(done.status).toBe('completed')
    expect(done.approval).toEqual({ stepId: 'approve-film', approved: true })
    const state = videoStateSchema.parse(done.output)
    expect(state.narrations?.map((narration) => narration.language)).toEqual(['pt-BR', 'en-US'])
    expect(calls.slice(-4)).toEqual(['composition', 'sound', 'render', 'review'])
  })

  it('ends the run without writing the script when the brief is refused', async () => {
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
    expect(refused.approval).toEqual({ stepId: 'approve-brief', approved: false })
    expect(calls).toEqual(['brief'])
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
    expect(await suspendedAt(restarted, input.videoId)).toBe('approve-script')
    expect(calls).toEqual(['script'])
  })
})
