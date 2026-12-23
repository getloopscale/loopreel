/**
 * The studio bots' memory, in the LoopMem server LoopGTM also uses. Each bot has its own agent
 * scope, `loopreel:<handle>`, so LoopReel's bots never read LoopGTM's. Two categories:
 * `instructions` are kept word for word; `notes` are what LoopMem's extraction kept of the owner's
 * reviews. Both are read before every run of the bot.
 */
import { LoopMemAdapter, loopmemStandingNotes, type FetchLike } from 'loopzero-memory-loopmem'

export const INSTRUCTIONS_CATEGORY = 'instructions'
export const NOTES_CATEGORY = 'notes'

export type MemorySettings = { baseUrl: string; apiKey: string }

/** LoopMem is half configured: there is an address and no key, or the reverse. */
export class MemorySettingsError extends Error {
  override name = 'MemorySettingsError'
}

/**
 * Where LoopMem answers, from `LOOPMEM_URL` and `LOOPMEM_API_KEY`. Null when neither is set: the
 * bots then run without memory, as in tests. Half a configuration throws, so a deploy that forgot
 * the key fails loudly instead of forgetting quietly.
 */
export function memorySettings(env: NodeJS.ProcessEnv = process.env): MemorySettings | null {
  const baseUrl = env.LOOPMEM_URL?.trim().replace(/\/+$/, '')
  const apiKey = env.LOOPMEM_API_KEY?.trim()
  if (!baseUrl && !apiKey) return null
  if (!baseUrl) throw new MemorySettingsError('LOOPMEM_API_KEY is set but LOOPMEM_URL is not')
  if (!apiKey)
    throw new MemorySettingsError(`LOOPMEM_URL is ${baseUrl} but LOOPMEM_API_KEY is not set`)
  return { baseUrl, apiKey }
}

/** The LoopMem agent scope of one bot. */
export const memoryScopeOf = (handle: string) => `loopreel:${handle}`

/** The plugin that puts a bot's instructions and notes in the context of each of its runs. */
export function botMemoryPlugin(settings: MemorySettings, handle: string, fetch?: FetchLike) {
  return loopmemStandingNotes({
    ...settings,
    ...(fetch ? { fetch } : {}),
    agentId: memoryScopeOf(handle),
    categories: [INSTRUCTIONS_CATEGORY, NOTES_CATEGORY],
  })
}

/** What the owner wrote when reviewing a bot's work. */
export type OwnerReview = {
  handle: string
  videoId: string
  gate: string
  round: number
  decision: 'approve' | 'revise' | 'reject'
  notes: string
}

/**
 * Keeps what lasts of an owner's review in the bot's notes. LoopMem's extraction decides what is a
 * lasting preference ("never use stock photos") and what only concerned that video, and retires a
 * note a newer one contradicts. The same review sent twice is stored once.
 */
export async function rememberReview(
  settings: MemorySettings,
  review: OwnerReview,
  fetch?: FetchLike,
): Promise<void> {
  const memory = new LoopMemAdapter({ ...settings, ...(fetch ? { fetch } : {}) })
  await memory.remember(
    { agentId: memoryScopeOf(review.handle) },
    `The owner reviewed your work at ${review.gate} and chose ${review.decision}: ${review.notes}`,
    {
      category: NOTES_CATEGORY,
      infer: true,
      metadata: { videoId: review.videoId, gate: review.gate, round: review.round },
      idempotencyKey: `${review.videoId}:${review.gate}:${review.round}:${review.handle}`,
    },
  )
}
