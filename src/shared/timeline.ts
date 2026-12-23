import { z } from 'zod'

/**
 * The whole film's timing in three tables: chapters, spoken takes and pronunciations. Every later
 * stage reads it and none keeps its own clock: subtitles, the MP4 chapters, the stills a gate
 * judges, the frames a chapter renders and when the music ducks all come from here. Times are
 * absolute seconds from the first frame.
 */

/** How a chapter comes in over the end of the one before it. The first chapter only cuts. */
export const TRANSITIONS = ['cut', 'fade', 'circle', 'slide-left', 'slide-up'] as const
export const transitionSchema = z.enum(TRANSITIONS)
export type Transition = z.infer<typeof transitionSchema>

/** A transition plays from this long before a chapter's start to this long after it. */
export const TRANSITION_HALF_SECONDS = 0.24

export const FRAME_RATES = [24, 25, 30, 60] as const

const seconds = z.number().finite().min(0).max(600)

export const chapterSchema = z.object({
  title: z.string().trim().min(1).max(120),
  start: seconds,
  end: seconds,
  transition: transitionSchema,
  /** The instant the chapter's picture is complete: the still a gate judges. */
  mark: seconds,
  /**
   * The instant before the chapter's words leave for a close-up, when the words and the whole
   * screen are on view: a second still, so a gate sees what the settled close-up no longer shows.
   */
  reveal: seconds.optional(),
})
export type Chapter = z.infer<typeof chapterSchema>

export const takeSchema = z.object({
  /** When the voice starts. */
  start: seconds,
  /** The latest the voice may still be speaking: the next action or take starts here. */
  end: seconds,
  /** As written: subtitles show this text. */
  text: z.string().trim().min(1).max(400),
  /** Voice speed asked of the synthesizer. */
  speed: z.number().min(0.7).max(1.2).default(1),
  /** Level correction applied to this take in the mix, in decibels. */
  gainDb: z.number().min(-6).max(6).default(0),
})
export type Take = z.infer<typeof takeSchema>

/**
 * How the voice must say a word the synthesizer gets wrong, such as a brand name. Only the voice
 * hears `spoken`; subtitles and screens keep `written`.
 */
export const pronunciationSchema = z.object({
  written: z.string().trim().min(1).max(60),
  spoken: z.string().trim().min(1).max(120),
})
export type Pronunciation = z.infer<typeof pronunciationSchema>

export const timelineSchema = z
  .object({
    fps: z.union(FRAME_RATES.map((rate) => z.literal(rate))),
    duration: z.number().finite().min(1).max(600),
    chapters: z.array(chapterSchema).min(1).max(40),
    takes: z.array(takeSchema).max(120),
    pronunciations: z.array(pronunciationSchema).max(40).default([]),
  })
  .superRefine((timeline, ctx) => {
    const issue = (path: (string | number)[], message: string) =>
      ctx.addIssue({ code: 'custom', path, message })
    const { chapters, takes, duration } = timeline
    chapters.forEach((chapter, i) => {
      const expectedStart = i === 0 ? 0 : chapters[i - 1].end
      if (chapter.start !== expectedStart)
        issue(
          ['chapters', i, 'start'],
          `chapter ${i} starts at ${chapter.start}, not ${expectedStart}`,
        )
      if (chapter.end - chapter.start < 2 * TRANSITION_HALF_SECONDS)
        issue(['chapters', i, 'end'], `chapter ${i} is shorter than its transition`)
      if (chapter.mark < chapter.start || chapter.mark >= chapter.end)
        issue(['chapters', i, 'mark'], `chapter ${i} marks ${chapter.mark}, outside it`)
      if (
        chapter.reveal !== undefined &&
        (chapter.reveal < chapter.start || chapter.reveal >= chapter.mark)
      )
        issue(
          ['chapters', i, 'reveal'],
          `chapter ${i} reveals at ${chapter.reveal}, not before its mark`,
        )
      if (i === 0 && chapter.transition !== 'cut')
        issue(['chapters', 0, 'transition'], 'the first chapter has nothing to transition from')
    })
    const last = chapters[chapters.length - 1]
    if (last.end !== duration)
      issue(
        ['chapters', chapters.length - 1, 'end'],
        `chapters end at ${last.end}, not ${duration}`,
      )
    takes.forEach((take, i) => {
      if (take.end <= take.start) issue(['takes', i, 'end'], `take ${i} ends before it starts`)
      if (take.end > duration) issue(['takes', i, 'end'], `take ${i} runs past the film`)
      if (i > 0 && take.start < takes[i - 1].end)
        issue(['takes', i, 'start'], `take ${i} starts inside take ${i - 1}`)
    })
  })
export type Timeline = z.infer<typeof timelineSchema>

/** The frames of a chapter, start inclusive, end exclusive; the frame at a cut belongs to the next. */
export function chapterFrames(timeline: Timeline, index: number): { first: number; end: number } {
  const chapter = timeline.chapters[index]
  if (!chapter) throw new RangeError(`the film has no chapter ${index}`)
  return {
    first: Math.ceil(chapter.start * timeline.fps),
    end: Math.ceil(chapter.end * timeline.fps),
  }
}

/** The stills a gate judges: one per chapter, at the moment its picture is complete. */
export function contactSheet(timeline: Timeline): { chapter: number; title: string; at: number }[] {
  return timeline.chapters.flatMap((chapter, i) => [
    ...(chapter.reveal === undefined
      ? []
      : [{ chapter: i, title: chapter.title, at: chapter.reveal }]),
    { chapter: i, title: chapter.title, at: chapter.mark },
  ])
}

const escapeRegExp = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/** The text the voice reads: each written form swapped for how it is said, whole words only. */
export function spokenText(text: string, pronunciations: readonly Pronunciation[]): string {
  // Longest first, so "LoopScale Studio" wins over "LoopScale".
  const ordered = [...pronunciations].sort((a, b) => b.written.length - a.written.length)
  return ordered.reduce(
    (said, { written, spoken }) =>
      said.replace(
        new RegExp(`(?<![\\p{L}\\p{N}])${escapeRegExp(written)}(?![\\p{L}\\p{N}])`, 'gu'),
        spoken,
      ),
    text,
  )
}

/** A subtitle shows up a little before the voice. */
export const SUBTITLE_LEAD_SECONDS = 0.02
/** And stays a little after it, unless the next line needs the screen. */
export const SUBTITLE_TAIL_SECONDS = 0.18
/** The gap kept before the next subtitle. */
export const SUBTITLE_GAP_SECONDS = 0.065
/** Longer lines are broken in two. */
export const SUBTITLE_LINE_CHARS = 42

/** Short words a line should not end on, in the languages LoopReel ships. */
const CONNECTIVES = new Set([
  'a',
  'o',
  'as',
  'os',
  'e',
  'ou',
  'de',
  'da',
  'do',
  'das',
  'dos',
  'em',
  'no',
  'na',
  'nos',
  'nas',
  'um',
  'uma',
  'que',
  'com',
  'por',
  'para',
  'se',
  'the',
  'an',
  'and',
  'or',
  'of',
  'to',
  'in',
  'on',
  'at',
  'for',
  'with',
  'by',
  'is',
])

/**
 * Breaks a subtitle longer than one line at the space nearest its middle, preferring a break after
 * punctuation and never leaving a connective at the end of the first line.
 */
export function breakSubtitle(text: string, lineChars = SUBTITLE_LINE_CHARS): string {
  if (text.length <= lineChars) return text
  const middle = text.length / 2
  let best: { at: number; cost: number } | undefined
  for (let at = text.indexOf(' '); at !== -1; at = text.indexOf(' ', at + 1)) {
    const before = text.slice(0, at)
    const lastWord = before.split(' ').pop()?.toLowerCase() ?? ''
    let cost = Math.abs(at - middle)
    if (/[,.;:!?]$/.test(before)) cost -= 6
    if (CONNECTIVES.has(lastWord.replace(/[^\p{L}]/gu, ''))) cost += 100
    if (!best || cost < best.cost) best = { at, cost }
  }
  return best ? `${text.slice(0, best.at)}\n${text.slice(best.at + 1)}` : text
}

export type SubtitleCue = { start: number; end: number; text: string }

/**
 * One cue per take, timed by the voice that was actually made: `spokenSeconds[i]` is how long take
 * i lasts, measured on its audio. A cue enters just before the voice and leaves at the earlier of
 * just after it and just before the next take.
 */
export function subtitleCues(timeline: Timeline, spokenSeconds: readonly number[]): SubtitleCue[] {
  const { takes, duration } = timeline
  if (spokenSeconds.length !== takes.length)
    throw new RangeError(`${takes.length} takes but ${spokenSeconds.length} measured lengths`)
  return takes.map((take, i) => {
    const next = i + 1 < takes.length ? takes[i + 1].start : duration
    const start = Math.max(0, take.start - SUBTITLE_LEAD_SECONDS)
    const end = Math.min(
      take.start + spokenSeconds[i] + SUBTITLE_TAIL_SECONDS,
      next - SUBTITLE_GAP_SECONDS,
    )
    if (end <= start) throw new RangeError(`take ${i} leaves no time for its subtitle`)
    return { start, end, text: breakSubtitle(take.text) }
  })
}

const srtTime = (t: number) => {
  const ms = Math.round(t * 1000)
  const pad = (n: number, width = 2) => String(n).padStart(width, '0')
  return `${pad(Math.floor(ms / 3_600_000))}:${pad(Math.floor(ms / 60_000) % 60)}:${pad(Math.floor(ms / 1000) % 60)},${pad(ms % 1000, 3)}`
}

export function toSrt(cues: readonly SubtitleCue[]): string {
  return cues
    .map((cue, i) => `${i + 1}\n${srtTime(cue.start)} --> ${srtTime(cue.end)}\n${cue.text}\n`)
    .join('\n')
}

const metadataValue = (text: string) => text.replace(/[=;#\\\n]/g, (c) => `\\${c}`)

/** The chapters in FFmpeg's FFMETADATA1 format, in milliseconds. */
export function ffmetadataChapters(timeline: Timeline, title?: string): string {
  const head = [';FFMETADATA1', ...(title ? [`title=${metadataValue(title)}`] : [])]
  const chapters = timeline.chapters.flatMap((chapter) => [
    '',
    '[CHAPTER]',
    'TIMEBASE=1/1000',
    `START=${Math.round(chapter.start * 1000)}`,
    `END=${Math.round(chapter.end * 1000)}`,
    `title=${metadataValue(chapter.title)}`,
  ])
  return [...head, ...chapters, ''].join('\n')
}
