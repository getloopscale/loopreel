import type { Workflow } from 'loopzero-sdk/workflow'
import {
  createTeamRuntime,
  TeamError,
  type AskBot,
  type GateRecord,
  type TeamRuntime,
  type TeamStore,
} from 'loopzero-team'
import { z } from 'zod'

import { gateDecisionSchema, type GateDecision } from '../../shared/video'
import { gateAt, videoStateSchema } from '../pipeline/make-video'
import { UnknownWaitingStepError } from '../pipeline/video-status'
import { studio, type StudioBot } from './team'

/** The review that resumes a video at a gate: the input of the `review-video-gate` job. */
export interface GateReview {
  readonly runId: string
  readonly stepId: string
  readonly payload: GateDecision
}

export type EnqueueReview = (review: GateReview) => void

export type StudioRuntime = TeamRuntime<StudioBot, Record<string, typeof gateDecisionSchema>>

/** A gate the workflow stopped at has no order behind it: its history and its listing disagree. */
export class MissingOrderError extends Error {
  constructor(videoId: string) {
    super(`video ${videoId} waits at a gate, but its history holds no order`)
    this.name = 'MissingOrderError'
  }
}

const subjectStepSchema = z.object({ stepId: z.string().min(1) })

const stepOf = (record: Pick<GateRecord, 'subject'>) =>
  subjectStepSchema.parse(record.subject).stepId

async function lastState(workflow: Pick<Workflow, 'history'>, videoId: string) {
  const last = (await workflow.history(videoId)).at(-1)
  if (!last) throw new MissingOrderError(videoId)
  return videoStateSchema.parse(last.state)
}

/**
 * The studio team wired to the video workflow. The autopilot switch is the one the video was
 * ordered with. An owner's answer to a pending gate resumes the video through `enqueueReview`, the
 * same way a bot's decision does.
 */
export function createStudioRuntime(deps: {
  store: TeamStore
  ask: AskBot<StudioBot>
  workflow: Pick<Workflow, 'history'>
  enqueueReview: EnqueueReview
}): StudioRuntime {
  return createTeamRuntime({
    team: studio,
    store: deps.store,
    ask: deps.ask,
    autopilot: async (videoId) => (await lastState(deps.workflow, videoId)).request.autopilot,
    onDecided: async (decision, request) => {
      if (decision.status !== 'decided') return
      deps.enqueueReview({
        runId: request.scope,
        stepId: stepOf(request),
        payload: gateDecisionSchema.parse(decision.outcome),
      })
    },
  })
}

/** The request for this gate review, pending or decided, if one was made. */
export async function gateRequestFor(
  store: TeamStore,
  videoId: string,
  stepId: string,
): Promise<GateRecord | undefined> {
  return (await store.list(videoId)).find((record) => stepOf(record) === stepId)
}

/**
 * Decides the gate review a video stopped at, by the gate's policy: the creative director under the
 * autopilot, the owner otherwise, and always the owner for the review after the last revision. A
 * decision resumes the video; a review for the owner waits for `POST /api/videos/:id/reviews`.
 *
 * Safe to run again for the same stop: a request already made is not made twice, and a decision
 * already taken is sent again, in case the run before stopped between deciding and resuming.
 *
 * A reply from the director that is not a valid decision sends the review to the owner, so a video
 * never waits for a bot that cannot answer. Any other failure (the model is down) is thrown for the
 * job to retry.
 */
export async function decideVideoGate(
  input: { videoId: string; stepId: string },
  deps: {
    runtime: StudioRuntime
    store: TeamStore
    workflow: Pick<Workflow, 'history'>
    enqueueReview: EnqueueReview
  },
): Promise<'decided' | 'waiting'> {
  const { videoId, stepId } = input
  const review = gateAt(stepId)
  if (!review) throw new UnknownWaitingStepError(videoId, stepId)

  const existing = await gateRequestFor(deps.store, videoId, stepId)
  if (existing?.decision) {
    deps.enqueueReview({
      runId: videoId,
      stepId,
      payload: gateDecisionSchema.parse(existing.decision.outcome),
    })
    return 'decided'
  }
  if (existing) return 'waiting'

  const request = {
    scope: videoId,
    subject: { kind: 'video', id: videoId, stepId, round: review.round },
    context: await lastState(deps.workflow, videoId),
    ...(review.ownerOnly ? { policy: { by: 'owner' as const } } : {}),
  }
  let decision
  try {
    decision = await deps.runtime.decide(review.gate, request)
  } catch (error) {
    if (!(error instanceof TeamError) || error.code !== 'invalid_bot_outcome') throw error
    console.warn(
      JSON.stringify({
        event: 'gate_sent_to_owner',
        videoId,
        stepId,
        reason: error.message,
      }),
    )
    decision = await deps.runtime.decide(review.gate, { ...request, policy: { by: 'owner' } })
  }
  if (decision.status === 'waiting') return 'waiting'
  deps.enqueueReview({ runId: videoId, stepId, payload: decision.outcome })
  return 'decided'
}
