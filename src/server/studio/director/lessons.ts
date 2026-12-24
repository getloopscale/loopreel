/**
 * The lessons the creative director leaves the studio: when it sends a stage back for a mistake any
 * film could make, it writes the rule in one sentence, and the specialists of that gate read the
 * newest ones on every later film. The director's notes of 2026-12 repeat by cause, not by film
 * (panels cut at the frame edge, two texts ghosting during an edit, one language reusing the
 * other's coordinates), which is what a lesson carries from one film to the next.
 */
import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'

import { z } from 'zod'

import { approvalGateSchema, type ApprovalGate } from '../../../shared/video'
import { writeWhole } from '../../platform/video-files'

/** Where the studio keeps its lessons, beside the videos' files and out of the repository. */
export const LESSONS_FILE = resolve(
  process.env.LOOPREEL_LESSONS_FILE ?? '.data/studio/lessons.json',
)

/** How many lessons the studio keeps: the newest, so old ones give way as the bots learn them. */
export const LESSONS_KEPT = 20

const lessonSchema = z.object({
  gate: approvalGateSchema,
  lesson: z.string().trim().min(1).max(300),
  videoId: z.string().min(1),
  at: z.string().min(1),
})
export type Lesson = z.infer<typeof lessonSchema>

/** The lessons file holds something other than a list of lessons. */
export class LessonsFileError extends Error {
  constructor(file: string, cause: unknown) {
    super(`the studio lessons at ${file} are not a list of lessons`, { cause })
    this.name = 'LessonsFileError'
  }
}

/** A lesson's wording reduced to what tells two lessons apart: no case, no closing full stop. */
const keyOf = (lesson: string) =>
  lesson
    .trim()
    .replace(/[.\s]+$/, '')
    .toLowerCase()

async function readLessons(file: string): Promise<Lesson[]> {
  let text: string
  try {
    text = await readFile(file, 'utf8')
  } catch (error) {
    // No file yet means no lesson yet; any other failure to read is a real one.
    if (error instanceof Error && 'code' in error && error.code === 'ENOENT') return []
    throw error
  }
  try {
    return z.array(lessonSchema).parse(JSON.parse(text))
  } catch (error) {
    throw new LessonsFileError(file, error)
  }
}

/**
 * Adds `entry` to the lessons in `file`, the newest last. A lesson already kept moves to the end
 * with its new wording, and only the {@link LESSONS_KEPT} newest stay. Two decisions recorded at the
 * same instant can lose one lesson: the last write wins, and the file is never left half written.
 */
export async function recordLesson(file: string, entry: Lesson): Promise<void> {
  const lesson = lessonSchema.parse(entry)
  const kept = (await readLessons(file)).filter((old) => keyOf(old.lesson) !== keyOf(lesson.lesson))
  await writeWhole(file, `${JSON.stringify([...kept, lesson].slice(-LESSONS_KEPT), null, 2)}\n`)
}

/** The lessons left at `gates`, the newest first. */
export async function lessonsAt(file: string, gates: readonly ApprovalGate[]): Promise<string[]> {
  return (await readLessons(file))
    .filter((entry) => gates.includes(entry.gate))
    .reverse()
    .map((entry) => entry.lesson)
}

/** The lessons as a section of a bot's message; nothing when there are none. */
export function lessonLines(lessons: readonly string[]): string[] {
  if (lessons.length === 0) return []
  return [
    '## What the creative director sent back on earlier films',
    'Each line is a mistake another film made at this stage. Check your work against every one before you submit.',
    lessons.map((lesson) => `- ${lesson}`).join('\n'),
  ]
}
