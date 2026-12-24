import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'

import { Workflow, type WorkflowPersistenceOptions } from 'loopzero-sdk/workflow'
import { afterEach, describe, expect, it } from 'vitest'

import { MAX_REVISIONS, type GateDecision, type VideoRequest } from '../../shared/video.js'
import { createMakeVideoWorkflow, STAGES_RUN_SECONDS, type VideoStages } from './workflow.js'
import { AUTHOR_MINUTES } from '../studio/author/film-author.js'
import { gateAt, videoStateSchema, type VideoState } from './state.js'
import {
  sampleAnimatic,
  sampleArtDirection,
  sampleAuthored,
  sampleBrief,
  sampleComposition,
  sampleNarration,
  sampleRender,
  sampleReview,
  sampleScript,
  sampleSound,
} from './sample-stages.js'

/** Stages that record what ran, and the notes each one was given, so a test can follow the work. */
function recordingStages() {
  const calls: string[] = []
  const notesSeen: string[] = []
  const done = (stage: string) => (state: VideoState) => {
    calls.push(stage)
    const last = state.decisions.at(-1)
    if (last?.decision === 'revise') notesSeen.push(`${stage}:${last.notes}`)
    return Promise.resolve({ stage, built: false as const })
  }
  const recorded =
    <T>(stage: string, sample: T) =>
    (state: VideoState) =>
      done(stage)(state).then(() => sample)
  const stages: VideoStages = {
    writeBrief: recorded('brief', sampleBrief),
    planScript: recorded('script', sampleScript),
    directArt: recorded('art-direction', sampleArtDirection),
    buildScreens: done('screens'),
    narrate: (_state, language) => {
      calls.push(`narration:${language}`)
      return Promise.resolve(sampleNarration(language))
    },
    buildAnimatic: recorded('animatic', sampleAnimatic()),
    composeScore: async (state) => void (await done('score')(state)),
    compose: recorded('composition', sampleComposition),
    designSound: recorded('sound', sampleSound),
    render: recorded('render', sampleRender),
    review: recorded('review', sampleReview),
    authorFilm: recorded('author', sampleAuthored),
    finishAuthoredFilm: recorded('finish-authored', { render: sampleRender, review: sampleReview }),
  }
  return { stages, calls, notesSeen }
}

const request = (): VideoRequest => ({
  videoId: randomUUID(),
  kind: 'launch',
  productName: 'Acme Queue',
  brief: 'Launch the new approval queue for support teams.',
  autopilot: true,
})

const memory: WorkflowPersistenceOptions = { backend: 'memory' }
const approve: GateDecision = { decision: 'approve' }
const revise = (notes: string): GateDecision => ({ decision: 'revise', notes })

async function waitingAt(workflow: { listRuns: Workflow['listRuns'] }, runId: string) {
  const run = (await workflow.listRuns()).find((entry) => entry.runId === runId)
  return run?.status === 'suspended' ? run.currentStepId : undefined
}

async function started(stages: VideoStages, order: Partial<VideoRequest> = {}) {
  const workflow = createMakeVideoWorkflow({ stages, persistence: memory })
  const input = { ...request(), ...order }
  await workflow.run(input, { runId: input.videoId })
  const runId = input.videoId
  const answer = (payload: GateDecision) => Workflow.resume({ workflow, runId, payload })
  return { workflow, runId, answer, at: () => waitingAt(workflow, runId) }
}

describe('make-video workflow', () => {
  const dirs: string[] = []
  afterEach(async () => {
    await Promise.all(dirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })))
  })

  it('writes the brief, then waits for the first review of it', async () => {
    const { stages, calls } = recordingStages()

    const video = await started(stages)

    expect(await video.at()).toBe('approve-brief-r1')
    expect(gateAt('approve-brief-r1')).toEqual({
      gate: 'approve-brief',
      round: 1,
      ownerOnly: false,
    })
    expect(calls).toEqual(['brief'])
  })

  it('passes the four gates in studio order when every review approves', async () => {
    const { stages } = recordingStages()
    const video = await started(stages)
    const visited = [await video.at()]

    for (let gate = 0; gate < 3; gate++) {
      await video.answer(approve)
      visited.push(await video.at())
    }

    expect(visited).toEqual([
      'approve-brief-r1',
      'approve-script-r1',
      'approve-storyboard-r1',
      'approve-film-r1',
    ])
  })

  it('narrates in both languages and builds the animatic before the storyboard review', async () => {
    const { stages, calls } = recordingStages()
    const video = await started(stages)
    await video.answer(approve)

    await video.answer(approve)

    expect(await video.at()).toBe('approve-storyboard-r1')
    expect(calls.slice(2)).toEqual([
      'art-direction',
      'screens',
      'narration:pt-BR',
      'narration:en-US',
      'animatic',
      'score',
    ])
  })

  it('completes as approved once the film is approved', async () => {
    const { stages, calls } = recordingStages()
    const video = await started(stages)
    for (let gate = 0; gate < 3; gate++) await video.answer(approve)

    const done = await video.answer(approve)

    expect(done.status).toBe('completed')
    const state = videoStateSchema.parse(done.output)
    expect(state.outcome).toBe('approved')
    expect(state.narrations?.map((narration) => narration.language)).toEqual(['pt-BR', 'en-US'])
    expect(calls.slice(-4)).toEqual(['composition', 'sound', 'render', 'review'])
  })

  it('does the stage again with the reviewer notes when a review asks for a revision', async () => {
    const { stages, calls, notesSeen } = recordingStages()
    const video = await started(stages)

    await video.answer(revise('The hook is weak.'))

    expect(await video.at()).toBe('approve-brief-r2')
    expect(calls).toEqual(['brief', 'brief'])
    expect(notesSeen).toEqual(['brief:The hook is weak.'])
  })

  it('keeps the lesson a revision leaves, once, before the stage is done again', async () => {
    const { stages } = recordingStages()
    const kept: { gate: string; lesson: string; videoId: string }[] = []
    const video = await started({
      ...stages,
      keepLesson: async (lesson) => void kept.push(lesson),
    })

    await video.answer({
      decision: 'revise',
      notes: 'The hook names a feature it never shows.',
      lesson: 'A hook shows the product doing the work, not its name.',
    })
    await video.answer(revise('Shorter.'))

    expect(kept).toEqual([
      {
        gate: 'approve-brief',
        lesson: 'A hook shows the product doing the work, not its name.',
        videoId: video.runId,
      },
    ])
  })

  it('redoes the whole storyboard stage group when the animatic is sent back', async () => {
    const { stages, calls } = recordingStages()
    const video = await started(stages)
    await video.answer(approve)
    await video.answer(approve)
    const before = calls.length

    await video.answer(revise('The cards are too long.'))

    expect(await video.at()).toBe('approve-storyboard-r2')
    expect(calls.slice(before)).toEqual([
      'art-direction',
      'screens',
      'narration:pt-BR',
      'narration:en-US',
      'animatic',
      'score',
    ])
  })

  it('gives the film notes to the motion designer before the film is made again', async () => {
    const { stages, calls, notesSeen } = recordingStages()
    const video = await started(stages)
    for (let gate = 0; gate < 3; gate++) await video.answer(approve)
    const before = calls.length

    await video.answer(revise('The cursor clicks the wrong button.'))

    expect(await video.at()).toBe('approve-film-r2')
    expect(calls.slice(before)).toEqual(['animatic', 'composition', 'sound', 'render', 'review'])
    expect(notesSeen).toContain('animatic:The cursor clicks the wrong button.')
  })

  it('hands the review after the last allowed revision to the owner', async () => {
    const { stages } = recordingStages()
    const video = await started(stages)

    for (let round = 1; round <= MAX_REVISIONS; round++)
      await video.answer(revise(`round ${round}`))

    const step = await video.at()
    expect(step).toBe(`approve-brief-r${MAX_REVISIONS + 1}`)
    expect(gateAt(step ?? '')).toEqual({
      gate: 'approve-brief',
      round: MAX_REVISIONS + 1,
      ownerOnly: true,
    })
  })

  it('refuses a revision at the owner review, since no round is left to do it', async () => {
    const { stages } = recordingStages()
    const video = await started(stages)
    for (let round = 1; round <= MAX_REVISIONS; round++)
      await video.answer(revise(`round ${round}`))

    const run = await video.answer(revise('once more'))

    expect(run.status).toBe('failed')
    expect(run.error?.name).toBe('RevisionLimitError')
  })

  it('moves on to the script when the owner approves the brief after the revisions', async () => {
    const { stages } = recordingStages()
    const video = await started(stages)
    for (let round = 1; round <= MAX_REVISIONS; round++)
      await video.answer(revise(`round ${round}`))

    await video.answer(approve)

    expect(await video.at()).toBe('approve-script-r1')
  })

  it('stops the video without writing the script when the brief is rejected', async () => {
    const { stages, calls } = recordingStages()
    const video = await started(stages)

    const done = await video.answer({ decision: 'reject', notes: 'Not a software product.' })

    expect(done.status).toBe('completed')
    const state = videoStateSchema.parse(done.output)
    expect(state.outcome).toBe('rejected')
    expect(state.script).toBeUndefined()
    expect(calls).toEqual(['brief'])
  })

  it('fails the run on a revision that carries no notes', async () => {
    const { stages } = recordingStages()
    const video = await started(stages)
    // A decision reaches the workflow as JSON from the job store, never as a typed value.
    const fromJobStore = JSON.parse(JSON.stringify({ decision: 'revise' }))

    const run = await Workflow.resume({
      workflow: video.workflow,
      runId: video.runId,
      payload: fromJobStore,
    })

    expect(run.status).toBe('failed')
  })

  it('rejects a request outside the four kinds before any stage runs', async () => {
    const { stages, calls } = recordingStages()
    const workflow = createMakeVideoWorkflow({ stages, persistence: memory })
    const fromJobStore = JSON.parse(JSON.stringify({ ...request(), kind: 'vlog' }))

    const run = await workflow.run(fromJobStore)

    expect(run.status).toBe('failed')
    expect(run.error?.name).toBe('WorkflowInputError')
    expect(calls).toEqual([])
  })

  it('resumes a waiting video from disk in a new process, as after a deploy', async () => {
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
    await Workflow.resume({ workflow: restarted, runId: input.videoId, payload: approve })

    expect(await waitingAt(restarted, input.videoId)).toBe('approve-script-r1')
    expect(calls).toEqual(['script'])
  })
})

describe('make-video workflow, written by the film author', () => {
  const byAuthor = { method: 'author' } as const

  it('has the author write the film before the storyboard review, and nothing else', async () => {
    const { stages, calls } = recordingStages()
    const video = await started(stages, byAuthor)
    await video.answer(approve)

    await video.answer(approve)

    expect(await video.at()).toBe('approve-storyboard-r1')
    expect(calls.slice(2)).toEqual(['author'])
  })

  it('finishes the authored film for the film review', async () => {
    const { stages, calls } = recordingStages()
    const video = await started(stages, byAuthor)
    for (let gate = 0; gate < 3; gate++) await video.answer(approve)

    const done = await video.answer(approve)

    const state = videoStateSchema.parse(done.output)
    expect(calls.slice(-1)).toEqual(['finish-authored'])
    expect(state.authored?.title).toBe(sampleAuthored.title)
    expect(state.render).toEqual(sampleRender)
    expect(state.outcome).toBe('approved')
  })

  it('hands the author the notes when the film is sent back, then finishes it again', async () => {
    const { stages, calls, notesSeen } = recordingStages()
    const video = await started(stages, byAuthor)
    for (let gate = 0; gate < 3; gate++) await video.answer(approve)

    await video.answer(revise('The second line covers the first.'))

    expect(await video.at()).toBe('approve-film-r2')
    expect(calls.slice(-2)).toEqual(['author', 'finish-authored'])
    expect(notesSeen).toContain('author:The second line covers the first.')
  })

  it('fails clearly when the studio has no film author', async () => {
    const { stages } = recordingStages()
    const video = await started({ ...stages, authorFilm: undefined }, byAuthor)
    await video.answer(approve)

    const run = await video.answer(approve)

    expect(run.status).toBe('failed')
    expect(run.error?.name).toBe('MissingFilmAuthorError')
  })
})

describe('the time a job may run between two gates', () => {
  it('covers the longest the film author may work on a film, and the stills after it', () => {
    expect(STAGES_RUN_SECONDS).toBeGreaterThanOrEqual(AUTHOR_MINUTES * 60 + 30 * 60)
  })
})
