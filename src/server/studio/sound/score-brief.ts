/**
 * The sound designer's score brief: the caption ACE-Step composes the film's music from, written
 * by the sound designer bot from the film's beats and the author's notes on where the music turns.
 *
 * The first films the app made scored their own music from the author's prompt, and every one
 * asked for a warm, quiet opening that built slowly. Next to Anthropic's films they sounded
 * lifeless: measured on 45 of Anthropic's launch films, their music is bright (spectral centroid
 * 2346 Hz at the median) and holds its energy from the first second (loudness range 5.1 LU at the
 * median), where ours measured 1181 to 1477 Hz and 14 to 20 LU. The craft below asks for that
 * sound, and `scoreBriefProblems` sends back a brief that asks for the old one.
 */
import { z } from 'zod'

import { CAPTION_MAX } from '../composer/ace-step'
import { TEMPO_MAX_BPM, TEMPO_MIN_BPM } from '../composer/tempo'
import { runStudioBot } from '../team/ask'

/**
 * Words that led every early score to a dark, swelling track. A brief that uses one goes back to
 * the sound designer to say what it wants in other words.
 */
const DARK_WORDS = [
  'warm',
  'soft',
  'quiet',
  'gentle',
  'muted',
  'mellow',
  'uneasy',
  'sparse',
  'felt piano',
  'lo-fi',
  'ambient',
  'folk',
]

/**
 * What keeps `caption` from asking ACE-Step for a bright track that drives, at `bpm` when the film
 * is cut to a tempo; empty when it does.
 */
export function scoreBriefProblems(caption: string, bpm?: number): string[] {
  const problems: string[] = []
  const text = caption.toLowerCase()
  if (caption.length > CAPTION_MAX)
    problems.push(
      `the brief has ${caption.length} characters; ACE-Step reads at most ${CAPTION_MAX}`,
    )
  for (const word of DARK_WORDS)
    if (new RegExp(`\\b${word}\\b`).test(text))
      problems.push(
        `"${word}" turns the score dark or quiet; say what plays bright and full instead`,
      )
  const tempo = /\b(\d{2,3})\s*bpm\b/.exec(text)
  if (!tempo) problems.push(`set a tempo in BPM, ${TEMPO_MIN_BPM} to ${TEMPO_MAX_BPM}`)
  else {
    const written = Number(tempo[1])
    if (bpm !== undefined && written !== bpm)
      problems.push(`the film is cut to ${bpm} BPM; write "${bpm} BPM", not ${written}`)
    else if (written < TEMPO_MIN_BPM || written > TEMPO_MAX_BPM)
      problems.push(`${written} BPM is outside ${TEMPO_MIN_BPM} to ${TEMPO_MAX_BPM} BPM`)
  }
  if (!/\b(no vocals|instrumental)\b/.test(text))
    problems.push('say "instrumental, no vocals": a sung line fights the words on screen')
  return problems
}

/** The sound designer's craft for a launch film's score, the instructions it works from. */
export const SCORE_CRAFT = `You write the brief a music model composes a launch film's score from: one caption of at most ${CAPTION_MAX} characters, in English, in the style of a music library tag line followed by short sentences.

The score of a software launch film carries it from its first second. Anthropic's launch films, measured, are bright and steady: crisp highs, a clear pulse and full energy from the opening bar, with no quiet intro and no long build. Write for that sound:
- A genre that drives: modern electronic pop, upbeat synth pop, bright indie electronic, light future garage. Never folk, ambient or lo-fi.
- A tempo of ${TEMPO_MIN_BPM} to ${TEMPO_MAX_BPM} BPM, written as "112 BPM". When you are given the film's bpm, the film is cut to it: write exactly that tempo.
- Percussion from the first bar: punchy kick, crisp claps, shakers or hi-hats.
- Bright instruments on top: plucked synths, glassy bells, arpeggios, sparkling keys, airy pads.
- Energy steady all the way through. Mark the film's story turn with a short stop of one beat, then a full lift, at the second it happens. End on a bright final hit at the second the logo lands.
- "Instrumental, no vocals."
Do not write warm, soft, quiet, gentle, muted, mellow, uneasy, sparse, felt piano, lo-fi, ambient or folk: each one led a model to a dark, swelling track.

Take the seconds of the story turn and of the logo from the beats you are given; the author's notes on the music tell you where the film turns.`

const scoreBriefSchema = z.object({
  caption: z.string().trim().min(40).max(CAPTION_MAX),
})

/** A beat of the film: its seconds and what the viewer sees. */
type Beat = { start: number; end: number; text: string }

/** Asks the sound designer for the film's score brief, checked by `scoreBriefProblems`. */
export async function writeScoreBrief(input: {
  productName: string
  seconds: number
  beats: readonly Beat[]
  /** The film author's notes on the music: where it should turn and resolve. */
  authorNotes: string
  /** The tempo the film is cut to, when it declares one. */
  bpm?: number
  signal?: AbortSignal
}): Promise<string> {
  const { caption } = await runStudioBot({
    handle: 'sound',
    task: SCORE_CRAFT,
    message: JSON.stringify({
      product: input.productName,
      seconds: input.seconds,
      beats: input.beats,
      authorNotes: input.authorNotes,
      ...(input.bpm !== undefined ? { bpm: input.bpm } : {}),
    }),
    schema: scoreBriefSchema,
    submitWith: 'submit_score_brief',
    beforeSubmit: (submission) => {
      const parsed = scoreBriefSchema.safeParse(submission)
      return Promise.resolve(
        parsed.success ? scoreBriefProblems(parsed.data.caption, input.bpm) : [],
      )
    },
    ...(input.signal ? { signal: input.signal } : {}),
  })
  return caption
}
