/**
 * Sound cues: the instants a film page says something on screen makes a sound (a click, a
 * keystroke run, a card landing), and the effects track that plays the studio's sounds there.
 */
import { execFile } from 'node:child_process'
import { access } from 'node:fs/promises'
import { resolve } from 'node:path'
import { promisify } from 'node:util'

import { z } from 'zod'

const run = promisify(execFile)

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

/**
 * Writes `output`, a 48 kHz mono WAV of `seconds`, silent except for each cue's sound starting at
 * its instant. `sounds` names the file of every kind the cues use.
 */
export async function effectsTrack({
  cues,
  sounds,
  seconds,
  output,
}: {
  cues: Cue[]
  sounds: Partial<Record<SoundKind, string>>
  seconds: number
  output: string
}): Promise<void> {
  const inputs: string[] = []
  const chains: string[] = []
  for (const [index, cue] of cues.entries()) {
    const file = sounds[cue.sound]
    if (!file) throw new CueError(`no sound file for "${cue.sound}" (cue ${index + 1})`)
    inputs.push('-i', file)
    const delay = Math.round(cue.t * 1000)
    chains.push(
      `[${index + 1}:a]aformat=sample_rates=48000:channel_layouts=mono,adelay=${delay}[c${index}]`,
    )
  }
  const mix = cues.map((_, index) => `[c${index}]`).join('')
  const filter = [
    ...chains,
    `[0:a]${mix}amix=inputs=${cues.length + 1}:normalize=0:duration=first[out]`,
  ].join(';')
  await run('ffmpeg', [
    '-v',
    'error',
    '-y',
    '-f',
    'lavfi',
    '-i',
    `anullsrc=r=48000:cl=mono:d=${seconds}`,
    ...inputs,
    '-filter_complex',
    filter,
    '-map',
    '[out]',
    '-t',
    String(seconds),
    output,
  ])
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
