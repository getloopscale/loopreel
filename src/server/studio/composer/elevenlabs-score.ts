/**
 * The score: one instrumental track under the whole film, composed by ElevenLabs' music model from
 * the art director's prompt, paid for under ElevenLabs' monthly cap and kept with the video's files
 * so a film rendered again does not pay for it twice.
 */
import { readdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'

import {
  createElevenLabsMusicGenerator,
  MediaGenerationFailure,
} from 'loopzero-sdk-tools/media-generation'

import { VIDEO_DIR, videoDirOf, writeWhole } from '../../platform/video-files'
import { paidCall, spendLedger } from '../../platform/spend'
import { narrationSettings } from '../narrator/narration'

/** ElevenLabs' music price on every plan, read from elevenlabs.io/pricing/api on 2026-12-18. */
export const DEFAULT_USD_PER_MUSIC_MINUTE = 0.15

/** The music model; `music_v1`, the API's default, is retired on 2027-01-31. */
export const SCORE_MODEL = 'music_v2_5'

/** The shortest and longest track the music API makes, in seconds. */
export const SCORE_SECONDS = { min: 3, max: 600 } as const

export class ScoreSettingsError extends Error {
  override name = 'ScoreSettingsError'
}

/**
 * Composes `seconds` of instrumental music from `prompt`; the MP3 bytes. `bpm`, the tempo the film
 * is cut to, is a request: a composer that cannot hold a tempo leaves it to the track's fitting.
 */
export type ComposeScore = (
  prompt: string,
  seconds: number,
  signal?: AbortSignal,
  bpm?: number,
) => Promise<Uint8Array>

/** The price of `seconds` of music. */
export const scoreUsd = (seconds: number, usdPerMinute = DEFAULT_USD_PER_MUSIC_MINUTE) =>
  (seconds / 60) * usdPerMinute

let composer: ComposeScore | undefined

/** Music from ElevenLabs, from `ELEVENLABS_API_KEY` and the optional `ELEVENLABS_USD_PER_MUSIC_MINUTE`. */
export function elevenLabsScore(env: NodeJS.ProcessEnv = process.env): ComposeScore {
  if (composer) return composer
  const { apiKey, baseUrl } = narrationSettings(env)
  const price = env.ELEVENLABS_USD_PER_MUSIC_MINUTE?.trim()
  const usdPerMinute = price ? Number(price) : DEFAULT_USD_PER_MUSIC_MINUTE
  if (!Number.isFinite(usdPerMinute) || usdPerMinute < 0)
    throw new ScoreSettingsError(
      `ELEVENLABS_USD_PER_MUSIC_MINUTE is "${price}", not a price in USD`,
    )
  const generate = createElevenLabsMusicGenerator({
    apiKey,
    ...(baseUrl ? { baseUrl } : {}),
    modelId: SCORE_MODEL,
    timeoutMs: 300_000,
    requestTimeoutMs: 280_000,
  })
  const ledger = spendLedger(env)
  composer = (prompt, seconds, signal) =>
    paidCall(
      ledger,
      {
        provider: 'elevenlabs',
        worstUsd: scoreUsd(seconds, usdPerMinute),
        tags: { stage: 'score' },
        // A track that failed is not billed.
        costOfFailure: () => 0,
      },
      async () => {
        const music = await generate(
          { prompt, instrumental: true, durationSeconds: seconds, format: 'mp3' },
          signal ? { signal } : {},
        )
        return { result: music.audio, costUsd: scoreUsd(seconds, usdPerMinute) }
      },
    )
  return composer
}

/**
 * A plain prompt for a film's score, for when the music model refuses the art director's. ElevenLabs
 * refused an innocent one ("felt piano, muted upright bass, brushed snare") as copyrighted material,
 * and the film failed at its storyboard. A plainer score beats no film.
 */
export const NEUTRAL_SCORE_PROMPT = (seconds: number) =>
  `A ${seconds}-second instrumental underscore for a software product film: warm piano and soft pads over a steady, light pulse, building gently and ending on one resolved chord. No vocals.`

/**
 * The prompt to compose from after the music model refused `error`'s, or `undefined` when the
 * failure is not a refusal of the prompt itself. The model's own suggestion comes first, since it is
 * a prompt the model accepts; without one, the neutral prompt.
 */
const promptAfterRefusal = (error: unknown, seconds: number) => {
  if (!(error instanceof MediaGenerationFailure) || error.code !== 'invalid_request')
    return undefined
  const { provider_status, provider_message, provider_prompt_suggestion } = error.detail
  const refused =
    provider_status === 'bad_prompt' ||
    /bad_prompt|Terms of Service/.test(String(provider_message ?? ''))
  if (!refused) return undefined
  const suggested =
    typeof provider_prompt_suggestion === 'string' ? provider_prompt_suggestion.trim() : ''
  return suggested || NEUTRAL_SCORE_PROMPT(seconds)
}

/** The score of a video, and what it was composed from. */
export const SCORE_FILE = 'score.mp3'
const SCORE_ORDER = 'score.json'

/**
 * Where the scores of each product are kept between its films: a folder among the videos, whose
 * name no video id takes. Kept under the videos' root, so a run on a scratch root keeps its own.
 */
const scoreLibraryIn = (videoRoot: string) => join(videoRoot, '_scores')

/** How much longer than the film a kept score may be: the sound stage trims and fades it. */
const LONGEST_REUSE = 1.3

/**
 * How short of the film a kept score may be: the sound stage plays it again from its start for
 * the rest, which a short return to the opening carries; a film much longer gets its own score.
 */
const SHORTEST_REUSE = 0.75

const productDirOf = (library: string, product: string) =>
  join(
    library,
    product
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '') || 'product',
  )

const readIfThere = (file: string) =>
  readFile(file).catch((error: unknown) => {
    if (error instanceof Error && 'code' in error && error.code === 'ENOENT') return undefined
    throw error
  })

/**
 * A score kept for `product` close to `seconds`: at most a little shorter, which the sound stage
 * stretches, or not much longer, which it trims; the closest one, so a film reuses its product's
 * music instead of paying for new music.
 */
async function keptScore(dir: string, seconds: number): Promise<Uint8Array | undefined> {
  const names = await readdir(dir).catch((error: unknown) => {
    if (error instanceof Error && 'code' in error && error.code === 'ENOENT') return []
    throw error
  })
  const lengths = names
    .map((name) => /^score-(\d+)s\.mp3$/.exec(name)?.[1])
    .map(Number)
    .filter((length) => length >= seconds * SHORTEST_REUSE && length <= seconds * LONGEST_REUSE)
    // The closest to the film first: the least stretched, played again or trimmed.
    .sort((a, b) => Math.abs(a - seconds) - Math.abs(b - seconds))
  const shortest = lengths[0]
  return shortest === undefined ? undefined : readIfThere(join(dir, `score-${shortest}s.mp3`))
}

/**
 * The score of a video at `seconds` long, as the path of its file. The track is composed once per
 * prompt and length: a film rendered again with the same art direction reuses it. A product keeps
 * its scores in `library`, and a later film of the same product, such as a new attempt at the same
 * order or a revision that rewrites the music prompt, reuses one close in length instead of
 * composing again: every track is paid for under the monthly cap, and the product keeps one sound
 * across its films.
 */
export async function scoreOf(
  deps: { compose: ComposeScore; videoDir?: string; library?: string },
  video: { videoId: string; product: string; prompt: string; seconds: number },
  signal?: AbortSignal,
): Promise<string> {
  const seconds = Math.min(SCORE_SECONDS.max, Math.max(SCORE_SECONDS.min, Math.ceil(video.seconds)))
  const dir = videoDirOf(video.videoId, deps.videoDir)
  const file = join(dir, SCORE_FILE)
  const order = JSON.stringify({ prompt: video.prompt, seconds })
  const kept = await readIfThere(join(dir, SCORE_ORDER))
  if (kept?.toString('utf8') === order) return file
  const library = productDirOf(
    deps.library ?? scoreLibraryIn(deps.videoDir ?? VIDEO_DIR),
    video.product,
  )
  // Every storyboard revision rewrites the music prompt, so a changed prompt is no reason to pay
  // for new music: a kept score close enough in length is reused all the same.
  const reused = await keptScore(library, seconds)
  const audio =
    reused ??
    (await deps.compose(video.prompt, seconds, signal).catch((error: unknown) => {
      const prompt = promptAfterRefusal(error, seconds)
      if (prompt === undefined) throw error
      return deps.compose(prompt, seconds, signal)
    }))
  if (!reused) await writeWhole(join(library, `score-${seconds}s.mp3`), Buffer.from(audio))
  await writeWhole(file, Buffer.from(audio))
  await writeWhole(join(dir, SCORE_ORDER), Buffer.from(order))
  return file
}
