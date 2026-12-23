import { homedir } from 'node:os'
import { join } from 'node:path'

import {
  AgentBuilder,
  AgentRunner,
  compileAgentDefinition,
  createResultCapture,
  NoResultSubmittedError,
} from 'loopzero-agents'
import { Provider, type CustomTool } from 'loopzero-sdk'
import { resolveProvider } from 'loopzero/server/agent'
import type { AskBot } from 'loopzero-team'
import { z } from 'zod'

import { botMemoryPlugin, memorySettings } from '../../memory/bot-memory'
import { gateImages } from '../director/gate-material'
import { localProviders } from './local-providers'
import { approvalGateSchema, gateDecisionSchema } from '../../../shared/video'
import { GATE_CRITERIA, studio, type StudioBot } from './team'

/**
 * The model the studio's bots run on unless `LLM_MODEL` names another: the owner's ChatGPT
 * subscription, the same one LoopGTM uses. Log in once with `npm run login:chatgpt`. A provider
 * kept outside the repository is loaded with `LOOPREEL_PROVIDER_MODULES` (local-providers.ts).
 */
export const STUDIO_MODEL = 'openai-chatgpt/gpt-6.2-sol'

/** Where LoopReel keeps its ChatGPT credential when `LOOPZERO_AUTH_HOME` does not say otherwise. */
export const CREDENTIAL_DIR = '.loopreel'

/**
 * Points LoopZero's credential store at LoopReel's own directory. A refresh token rotates on every
 * refresh, so two apps sharing one login file would sign each other out; LoopReel and LoopGTM use
 * the same account with a login each. A value already set (a deploy's volume) is kept.
 */
export function useOwnCredentialHome(
  env: NodeJS.ProcessEnv = process.env,
  home = homedir(),
): string {
  if (!env.LOOPZERO_AUTH_HOME?.trim()) env.LOOPZERO_AUTH_HOME = join(home, CREDENTIAL_DIR)
  return env.LOOPZERO_AUTH_HOME
}

/** The most one bot answer may cost, in US dollars. */
const BUDGET_PER_ANSWER_USD = 1

/** A bot of the cast as an agent runner, with its own instructions and `extra` as its system prompt. */
async function botRunner(handle: StudioBot, extra: string | undefined, maxIterations: number) {
  useOwnCredentialHome()
  const bot = studio.bot(handle)
  // Every bot reads its own instructions and notes before each run, when LoopMem is configured.
  const memory = memorySettings()
  const compiled = compileAgentDefinition(
    AgentBuilder.create()
      .input(z.object({ message: z.string() }))
      .model(process.env.LLM_MODEL ?? STUDIO_MODEL)
      .plugins([
        ...Provider.builtins(),
        ...(await localProviders()),
        ...(memory ? [botMemoryPlugin(memory, handle)] : []),
      ])
      .system(extra ? `${bot.instructions}\n\n${extra}` : bot.instructions)
      .build(),
  )
  const runner = AgentRunner.fromSpec({ name: `bot:${handle}`, compiled, maxIterations }).build()
  const { apiKey } = resolveProvider(compiled.model, { plugins: compiled.plugins })
  return { runner, apiKey }
}

/** The tool a bot decides a gate with: its decision, held to the gate's schema before it counts. */
const DECIDE_WITH = 'submit_decision'

const decisionSchema = z.object({
  outcome: gateDecisionSchema,
  reason: z.string().trim().min(1).max(500).optional(),
})

/** Turns that answer a gate: one to decide, and a few more for a decision the schema sends back. */
const DECISION_TURNS = 3

const DECIDE_TASK = `Decide by calling ${DECIDE_WITH} with {"outcome": <outcome>, "reason": "<one sentence>"}. That call is your answer; do not write the decision as text.`

/**
 * Asks one bot of the cast, with its own instructions and the criteria of the gate it decides as
 * the system prompt, and returns its answer.
 * A gate judged on pictures sends them along: the contact sheets at the storyboard, the frames of
 * the delivered films at the film gate. A model that refuses images fails the question, loudly.
 *
 * At a gate the bot decides through a tool held to the decision schema, so a malformed decision
 * goes back to it to correct instead of sending the gate to the owner; the decision comes back as
 * the JSON loopzero-team reads. A bot that never calls the tool returns its words, for the team to
 * read or refuse.
 */
export const askStudioBot: AskBot<StudioBot> = async (handle, message, context) => {
  // `LOOPREEL_GATE_PICTURES=off` judges on text alone, for a model that takes no images, such as
  // the fake one the end to end test runs. Any other value sends them.
  const images =
    process.env.LOOPREEL_GATE_PICTURES === 'off'
      ? []
      : await gateImages(context.scope, context.gate, undefined, context.subject.pictures)
  const gate = approvalGateSchema.safeParse(context.gate)
  if (!gate.success) {
    const { runner, apiKey } = await botRunner(handle, undefined, 1)
    return (await runner.run(message, { apiKey, budget: BUDGET_PER_ANSWER_USD })).response
  }
  const capture = createResultCapture(decisionSchema, { name: DECIDE_WITH, stopOnSubmit: true })
  const { runner, apiKey } = await botRunner(
    handle,
    `${GATE_CRITERIA[gate.data]}\n\n${DECIDE_TASK}`,
    DECISION_TURNS,
  )
  const run = await runner.run(message, {
    apiKey,
    budget: BUDGET_PER_ANSWER_USD,
    sdkTools: [capture.tool],
    ...(images.length > 0 ? { images } : {}),
  })
  try {
    return JSON.stringify(capture.result())
  } catch (error) {
    if (!(error instanceof NoResultSubmittedError)) throw error
    return run.response
  }
}

/**
 * Gives one bot of the cast a task and returns what it submits, checked against `schema`. A
 * submission the schema refuses goes back to the bot to correct; a run that ends without a valid
 * one throws `BotDidNotSubmitError` with what the bot said instead, for the stage to be tried again.
 */
export async function runStudioBot<T>(input: {
  handle: StudioBot
  /** What the bot does in this task, added to its instructions. */
  task: string
  message: string
  schema: z.ZodType<T>
  /** The name of the tool the bot submits with, such as `submit_brief`. */
  submitWith: string
  /** Tools the bot works with before it submits, such as the film author's file tools. */
  tools?: CustomTool[]
  /** Model turns the bot may take; a bot that works with tools needs many. Default 4. */
  turns?: number
  /** The most the whole run may cost, in US dollars. Default: one answer's budget. */
  budgetUsd?: number
  /**
   * Checks a submission the schema accepted against the world, such as rendering the film it
   * points at. Every problem it returns sends the submission back to the bot to fix.
   */
  beforeSubmit?: (submission: unknown) => Promise<string[]>
  signal?: AbortSignal
}): Promise<T> {
  const capture = createResultCapture(input.schema, {
    name: input.submitWith,
    stopOnSubmit: true,
  })
  const task = `${input.task}\n\nFinish by calling ${input.submitWith} with your work.`
  const { runner, apiKey } = await botRunner(input.handle, task, input.turns ?? 4)
  const run = await runner.run(input.message, {
    apiKey,
    budget: input.budgetUsd ?? BUDGET_PER_ANSWER_USD,
    sdkTools: [...(input.tools ?? []), gated(capture.tool, input.beforeSubmit)],
    // A long run meets the odd 5xx or rate limit; a round that fails to start is asked again.
    ...(input.tools?.length ? { retry: { retries: 3, initialDelayMs: 5_000 } } : {}),
    ...(input.signal ? { signal: input.signal } : {}),
  })
  try {
    return capture.result()
  } catch (error) {
    if (!(error instanceof NoResultSubmittedError)) throw error
    throw new BotDidNotSubmitError(input.handle, input.submitWith, run.response, error)
  }
}

/** `tool` refusing a call while `check` still finds problems, with the problems as the reason. */
export function gated(
  tool: CustomTool,
  check: ((submission: unknown) => Promise<string[]>) | undefined,
): CustomTool {
  if (!check) return tool
  return {
    ...tool,
    handler: async (input, ctx) => {
      const problems = await check(input)
      if (problems.length > 0)
        throw new Error(`Not submitted; fix these first:\n- ${problems.join('\n- ')}`)
      return tool.handler(input, ctx)
    },
  }
}

/** How much of a bot's last words a `BotDidNotSubmitError` carries. */
const LAST_WORDS = 600

/**
 * A bot ended its run without a valid submission. The message carries the end of what it said
 * instead, which is how a refusal or a question to the reviewer shows up in the video's failure.
 */
export class BotDidNotSubmitError extends Error {
  override name = 'BotDidNotSubmitError'
  /** The end of what the bot said instead of submitting; empty when it said nothing. */
  readonly lastWords: string
  constructor(handle: StudioBot, submitWith: string, lastWords: string, cause: unknown) {
    const said = lastWords.trim().slice(-LAST_WORDS)
    super(`${handle} ended without calling ${submitWith}; it said: ${said || '(nothing)'}`, {
      cause,
    })
    this.lastWords = said
  }
}
