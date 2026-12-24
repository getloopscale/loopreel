/**
 * Sound cues: the instants a film page says something on screen makes a sound (a click, a
 * keystroke run, a card landing), and the effects track that plays the studio's sounds there.
 */
import { execFile } from 'node:child_process'
import { access } from 'node:fs/promises'
import { resolve } from 'node:path'
import { promisify } from 'node:util'

import { placeSounds } from 'loopzero-sdk-tools/media'
import { z } from 'zod'

import { TEMPO_MAX_BPM, TEMPO_MIN_BPM } from '../composer/tempo'

/** The sounds the studio keeps, each named for the action on screen that makes it. */
export const SOUND_KINDS = [
  'click',
  'type',
  'notify',
  'whoosh',
  'pop',
  'toggle',
  'success',
  'wave',
] as const

export const soundKindSchema = z.enum(SOUND_KINDS)
export type SoundKind = z.infer<typeof soundKindSchema>

export const cueSchema = z.object({ t: z.number(), sound: soundKindSchema })
export type Cue = z.infer<typeof cueSchema>

/** A page declared a cue the effects track cannot play. */
export class CueError extends Error {
  constructor(message: string, options?: ErrorOptions) {
    super(message, options)
    this.name = 'CueError'
  }
}

/** At most this many sounds in one film: more reads as noise, not as the product working. */
export const MAX_CUES = 80

/** The cues a page declared in `window.FILM.cues`, checked against the film's length, in play order. */
export function cuesOf(declared: unknown, duration: number): Cue[] {
  if (declared === undefined || declared === null) return []
  const parsed = z.array(z.unknown()).safeParse(declared)
  if (!parsed.success) throw new CueError('window.FILM.cues is not a list')
  if (parsed.data.length > MAX_CUES)
    throw new CueError(`the page declares ${parsed.data.length} cues; at most ${MAX_CUES}`)
  const cues = parsed.data.map((entry, index) => {
    const cue = cueSchema.safeParse(entry)
    if (!cue.success)
      throw new CueError(
        `cue ${index + 1} is not { t, sound } with sound one of ${SOUND_KINDS.join(', ')}: ${JSON.stringify(entry)}`,
      )
    if (cue.data.t < 0 || cue.data.t >= duration)
      throw new CueError(
        `cue ${index + 1} plays at ${cue.data.t} s, outside the ${duration} s film`,
      )
    return cue.data
  })
  return cues.sort((a, b) => a.t - b.t)
}

const run = promisify(execFile)

/**
 * The tempo `window.FILM.bpm` declares, the beats a minute the film is cut to, or undefined for a
 * page that declares none. Throws a CueError for a tempo the score cannot be laid on.
 */
export function tempoOf(declared: unknown): number | undefined {
  if (declared === undefined) return undefined
  const tempo = z.number().int().min(TEMPO_MIN_BPM).max(TEMPO_MAX_BPM).safeParse(declared)
  if (!tempo.success)
    throw new CueError(
      `window.FILM.bpm is ${JSON.stringify(declared)}; it can be a whole number of ${TEMPO_MIN_BPM} to ${TEMPO_MAX_BPM}`,
    )
  return tempo.data
}

/**
 * The sounds heard as one hit, whose loudest instant is the moment of the action: a whoosh swells
 * to the arrival, a pop peaks as the card lands. The others run on from their first sound.
 */
const IMPACT_SOUNDS: readonly SoundKind[] = ['click', 'pop', 'toggle', 'whoosh']
/** A sound starts where it first reaches this share of its loudest sample. */
const ONSET_SHARE = 0.1
const SAMPLE_RATE = 48_000
/** Half the window, in seconds, over which a sound's own level is measured. */
const LEVEL_HALF_WINDOW = 0.05
/**
 * How long after its cue an effect is heard, in seconds: the score is measured over that stretch,
 * so a break the score takes right on the cue does not set the effect's level.
 */
const HEARD_SECONDS = 0.4
/**
 * How far an effect sits over the score at its instant, in dB. cinetic measures effects 4 to 10 dB
 * over the bed and the loudest, once, 14 dB over: an effect sits in the middle of that range and
 * the sound of the result near its top.
 */
const EFFECT_OVER_BED_DB = 7
const RESULT_OVER_BED_DB = 12
/** The most an effect is turned up or down to reach its level, so a silent bed cannot blow it up. */
const MAX_GAIN_DB = 24

async function samplesOf(file: string): Promise<Float32Array> {
  const { stdout } = await run(
    'ffmpeg',
    // prettier-ignore
    ['-v', 'error', '-nostdin', '-i', file, '-ac', '1', '-ar', String(SAMPLE_RATE), '-f', 'f32le', '-'],
    { encoding: 'buffer', maxBuffer: 256 * 1024 * 1024 },
  )
  return new Float32Array(stdout.buffer, stdout.byteOffset, Math.floor(stdout.byteLength / 4))
}

/** The root mean square of `x` from `start` to `end` seconds. */
function levelOver(x: Float32Array, start: number, end: number): number {
  const from = Math.max(0, Math.round(start * SAMPLE_RATE))
  const to = Math.min(x.length, Math.round(end * SAMPLE_RATE))
  let sum = 0
  for (let i = from; i < to; i++) sum += (x[i] ?? 0) ** 2
  return to > from ? Math.sqrt(sum / (to - from)) : 0
}

/** The root mean square of `x` over the short window around `at` seconds. */
function levelAround(x: Float32Array, at: number): number {
  return levelOver(x, at - LEVEL_HALF_WINDOW, at + LEVEL_HALF_WINDOW)
}

/**
 * The instant inside a sound, in seconds, that must fall on the cue (its loudest sample for an
 * impact, its first sound for one that runs on) and its level around that instant.
 */
export async function soundAnchor(
  file: string,
  kind: SoundKind,
): Promise<{ at: number; level: number }> {
  const x = await samplesOf(file)
  let loudest = 0
  for (let i = 1; i < x.length; i++)
    if (Math.abs(x[i] ?? 0) > Math.abs(x[loudest] ?? 0)) loudest = i
  const floor = Math.abs(x[loudest] ?? 0) * ONSET_SHARE
  const index = IMPACT_SOUNDS.includes(kind)
    ? loudest
    : Math.max(
        0,
        x.findIndex((v) => Math.abs(v) >= floor),
      )
  const at = index / SAMPLE_RATE
  // A sound that runs on is judged on its body, not its first sound.
  return { at, level: levelAround(x, IMPACT_SOUNDS.includes(kind) ? at : loudest / SAMPLE_RATE) }
}

/**
 * Writes `output`, a 48 kHz stereo WAV of `seconds`, silent except for each cue's sound, placed so
 * its {@link soundAnchor} falls on the cue's instant. `sounds` names the file of every kind the
 * cues use. With `bed`, the score the effects play over, each sound is set
 * {@link EFFECT_OVER_BED_DB} over the score around its instant, the sound of a result
 * {@link RESULT_OVER_BED_DB}; without it, at its own level.
 */
export async function effectsTrack({
  cues,
  sounds,
  seconds,
  output,
  bed,
}: {
  cues: Cue[]
  sounds: Partial<Record<SoundKind, string>>
  seconds: number
  output: string
  bed?: string
}): Promise<void> {
  const anchors = new Map<SoundKind, { at: number; level: number }>()
  const score = bed ? await samplesOf(bed) : undefined
  const placed = []
  for (const [index, cue] of cues.entries()) {
    const file = sounds[cue.sound]
    if (!file) throw new CueError(`no sound file for "${cue.sound}" (cue ${index + 1})`)
    const anchor = anchors.get(cue.sound) ?? (await soundAnchor(file, cue.sound))
    anchors.set(cue.sound, anchor)
    const at = Math.max(0, cue.t - anchor.at)
    if (!score) {
      placed.push({ file, at })
      continue
    }
    const target = cue.sound === 'success' ? RESULT_OVER_BED_DB : EFFECT_OVER_BED_DB
    const under = levelOver(score, cue.t - LEVEL_HALF_WINDOW, cue.t + HEARD_SECONDS)
    const gain = under > 0 && anchor.level > 0 ? target - 20 * Math.log10(anchor.level / under) : 0
    placed.push({ file, at, gainDb: Math.max(-MAX_GAIN_DB, Math.min(MAX_GAIN_DB, gain)) })
  }
  await placeSounds({ sounds: placed, duration: seconds, output })
}

/** Where the studio keeps its sounds; `sounds.json` beside them says how each was made. */
const LIBRARY = resolve(process.env.LOOPREEL_ASSETS_DIR ?? 'assets', 'film', 'sounds')

/** The studio's own file for each kind asked for, failing loudly on one that is missing. */
export async function studioSounds(
  kinds: SoundKind[],
): Promise<Partial<Record<SoundKind, string>>> {
  const files: Partial<Record<SoundKind, string>> = {}
  for (const kind of kinds) {
    const file = resolve(LIBRARY, `${kind}.wav`)
    await access(file).catch((error: unknown) => {
      throw new CueError(`the studio has no "${kind}" sound at ${file}`, { cause: error })
    })
    files[kind] = file
  }
  return files
}
