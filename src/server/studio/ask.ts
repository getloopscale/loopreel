import { homedir } from 'node:os'
import { join } from 'node:path'

import { AgentBuilder, AgentRunner, compileAgentDefinition } from 'loopzero-agents'
import { Provider } from 'loopzero-sdk'
import { resolveProvider } from 'loopzero/server/agent'
import type { AskBot } from 'loopzero-team'
import { z } from 'zod'

import { studio, type StudioBot } from './team'

/**
 * The model the studio's bots run on unless `LLM_MODEL` names another: the owner's ChatGPT
 * subscription, the same one LoopGTM uses. Log in once with `npm run login:chatgpt`.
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

/** Asks one bot of the cast, with its own instructions as the system prompt, and returns its text. */
export const askStudioBot: AskBot<StudioBot> = async (handle, message) => {
  useOwnCredentialHome()
  const bot = studio.bot(handle)
  const compiled = compileAgentDefinition(
    AgentBuilder.create()
      .input(z.object({ message: z.string() }))
      .model(process.env.LLM_MODEL ?? STUDIO_MODEL)
      .plugins(Provider.builtins())
      .system(bot.instructions)
      .build(),
  )
  const runner = AgentRunner.fromSpec({ name: `bot:${handle}`, compiled, maxIterations: 1 }).build()
  const { apiKey } = resolveProvider(compiled.model, { plugins: compiled.plugins })
  const run = await runner.run(message, { apiKey, budget: BUDGET_PER_ANSWER_USD })
  return run.response
}
