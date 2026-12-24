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

import { gateDecisionSchema, type ApprovalGate, type GateDecision } from '../../../shared/video'
import { gateAt, UnknownWaitingStepError, videoStateSchema } from '../../production/state'
import { reviewContext } from './review-context'
import { reviewPictures } from './gate-material'
import { studio, type StudioBot } from '../team/team'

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

/** An owner policy decided without waiting for the owner: loopzero-team broke its contract. */
export class OwnerPolicyDecidedError extends Error {
  constructor(gate: string) {
    super(`an owner policy on ${gate} decided at once instead of waiting for the owner`)
    this.name = 'OwnerPolicyDecidedError'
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

/**
 * The request for this gate review, if one was made: the first one decided, or else the first one
 * still pending. Two can exist when the owner and the director reach the same stop at once.
 */
export async function gateRequestFor(
  store: TeamStore,
  videoId: string,
  stepId: string,
): Promise<GateRecord | undefined> {
  const records = (await store.list(videoId)).filter((record) => stepOf(record) === stepId)
  return records.find((record) => record.decision !== undefined) ?? records[0]
}

/** Whether the run still waits at `stepId`: a review for an older stop must not be decided again. */
async function stillWaitingAt(
  workflow: Pick<Workflow, 'listRuns'>,
  videoId: string,
  stepId: string,
): Promise<boolean> {
  const run = (await workflow.listRuns()).find((listed) => listed.runId === videoId)
  return run?.status === 'suspended' && run.currentStepId === stepId
}

/**
 * Decides the gate review a video stopped at, by the gate's policy: the creative director under the
 * autopilot, the owner otherwise, and always the owner for the review after the last revision. A
 * decision resumes the video; a review for the owner waits for `POST /api/videos/:id/reviews`.
 *
 * Safe to run again for the same stop: a request already made is not made twice, and a decision
 * already taken is sent again, in case the run before stopped between deciding and resuming. A run
 * that already left the stop, because the owner reviewed it first, is left alone.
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
    workflow: Pick<Workflow, 'history' | 'listRuns'>
    enqueueReview: EnqueueReview
  },
): Promise<'decided' | 'waiting' | 'moved_on'> {
  const { videoId, stepId } = input
  const review = gateAt(stepId)
  if (!review) throw new UnknownWaitingStepError(videoId, stepId)
  if (!(await stillWaitingAt(deps.workflow, videoId, stepId))) return 'moved_on'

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

  const state = await lastState(deps.workflow, videoId)
  // A director cannot waive a failed delivery check. Under the autopilot, with rounds left, the film
  // goes back to the author with the measured failures as notes; otherwise the owner revises or
  // accepts it.
  const problems = review.gate === 'approve-film' ? (state.review?.problems ?? []) : []
  const failedCheck = problems.length > 0
  const sendBack = failedCheck && !review.ownerOnly && state.request.autopilot
  const request = {
    scope: videoId,
    subject: {
      kind: 'video',
      id: videoId,
      stepId,
      round: review.round,
      pictures: reviewPictures(state, review.gate),
    },
    context: reviewContext(state),
    ...(sendBack
      ? { policy: { by: 'auto' as const, outcome: floorRevision(problems) } }
      : review.ownerOnly || failedCheck
        ? { policy: { by: 'owner' as const } }
        : {}),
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

/** The longest note a gate decision carries. */
const NOTES_MAX = 2000

/**
 * The revision that sends a film failing the floor back to its author: every measured failure that
 * fits in a note, and how many more there are.
 */
export function floorRevision(problems: readonly string[]): GateDecision {
  const head =
    'The delivered film fails the studio floor. Fix each measured problem below and keep everything else as it is.'
  const lines: string[] = []
  for (const [i, problem] of problems.entries()) {
    const rest = problems.length - i - 1
    const tail = rest > 0 ? `\n- and ${rest} more like these` : ''
    const next = [head, ...lines, `- ${problem}`].join('\n')
    if (`${next}${tail}`.length > NOTES_MAX) {
      lines.push(`- and ${problems.length - i} more like these`)
      break
    }
    lines.push(`- ${problem}`)
  }
  return { decision: 'revise', notes: [head, ...lines].join('\n') }
}

/** How an owner's review went: applied, or refused because the gate was already decided. */
export type OwnerReviewResult =
  { readonly status: 'accepted' } | { readonly status: 'already_decided'; readonly by: string }

/**
 * Applies the owner's review of the gate a video waits at, and records it in the studio team as the
 * owner's. A review that waits for the owner is answered; when the gate has no request yet (the
 * director has not been asked, or is still thinking), the owner's decision is recorded and applied
 * at once. A gate someone already decided is refused, so the owner never gets a success for a
 * review that is not the one applied.
 */
export async function reviewByOwner(
  input: { videoId: string; stepId: string; decision: GateDecision; by: string },
  deps: { runtime: StudioRuntime; store: TeamStore },
): Promise<OwnerReviewResult> {
  const { videoId, stepId } = input
  const review = gateAt(stepId)
  if (!review) throw new UnknownWaitingStepError(videoId, stepId)
  const decidedBy = async (): Promise<OwnerReviewResult> => {
    const record = await gateRequestFor(deps.store, videoId, stepId)
    return { status: 'already_decided', by: record?.decision?.by ?? 'someone else' }
  }

  const existing = await gateRequestFor(deps.store, videoId, stepId)
  if (existing?.decision) return decidedBy()
  const requestId =
    existing?.id ??
    (await ownerRequest(deps.runtime, review.gate, {
      scope: videoId,
      subject: { kind: 'video', id: videoId, stepId, round: review.round },
    }))
  const answered = await deps.runtime.answer(requestId, { outcome: input.decision, by: input.by })
  return answered === 'settled' ? { status: 'accepted' } : decidedBy()
}

/** Opens a request for the owner on `gate` and returns its id. */
async function ownerRequest(
  runtime: StudioRuntime,
  gate: ApprovalGate,
  request: { scope: string; subject: GateRecord['subject'] },
): Promise<string> {
  const opened = await runtime.decide(gate, { ...request, policy: { by: 'owner' } })
  if (opened.status !== 'waiting') throw new OwnerPolicyDecidedError(gate)
  return opened.requestId
}
