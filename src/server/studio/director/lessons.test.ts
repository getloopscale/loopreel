import { mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { describe, expect, it } from 'vitest'

import { LESSONS_KEPT, lessonLines, lessonsAt, LessonsFileError, recordLesson } from './lessons'

async function book() {
  return join(await mkdtemp(join(tmpdir(), 'lessons-')), 'studio', 'lessons.json')
}

const at = (n: number) => new Date(Date.UTC(2026, 11, 23, 0, n)).toISOString()

describe('the lessons the director leaves the studio', () => {
  it('has none before the director left one', async () => {
    expect(await lessonsAt(await book(), ['approve-film'])).toEqual([])
  })

  it('gives the lessons of the gates asked for, the newest first', async () => {
    const file = await book()
    await recordLesson(file, {
      gate: 'approve-script',
      lesson: 'Open on the product.',
      videoId: 'a',
      at: at(1),
    })
    await recordLesson(file, {
      gate: 'approve-film',
      lesson: 'Keep panels 40 px inside the frame.',
      videoId: 'a',
      at: at(2),
    })
    await recordLesson(file, {
      gate: 'approve-storyboard',
      lesson: 'Anchor each language to its own text.',
      videoId: 'b',
      at: at(3),
    })

    expect(await lessonsAt(file, ['approve-storyboard', 'approve-film'])).toEqual([
      'Anchor each language to its own text.',
      'Keep panels 40 px inside the frame.',
    ])
  })

  it('keeps a lesson given twice once, as new as its last time', async () => {
    const file = await book()
    await recordLesson(file, {
      gate: 'approve-film',
      lesson: 'Keep panels 40 px inside the frame.',
      videoId: 'a',
      at: at(1),
    })
    await recordLesson(file, {
      gate: 'approve-film',
      lesson: 'Never ghost two texts.',
      videoId: 'a',
      at: at(2),
    })
    await recordLesson(file, {
      gate: 'approve-film',
      lesson: ' keep panels 40 px inside the frame ',
      videoId: 'b',
      at: at(3),
    })

    expect(await lessonsAt(file, ['approve-film'])).toEqual([
      'keep panels 40 px inside the frame',
      'Never ghost two texts.',
    ])
  })

  it(`keeps the ${LESSONS_KEPT} newest lessons`, async () => {
    const file = await book()
    for (let n = 0; n < LESSONS_KEPT + 3; n++)
      await recordLesson(file, {
        gate: 'approve-film',
        lesson: `Lesson ${n}.`,
        videoId: 'a',
        at: at(n),
      })

    const kept = await lessonsAt(file, ['approve-film'])
    expect(kept).toHaveLength(LESSONS_KEPT)
    expect(kept[0]).toBe(`Lesson ${LESSONS_KEPT + 2}.`)
    expect(kept).not.toContain('Lesson 2.')
  })

  it('names a lessons file that is not a list of lessons instead of reading it as empty', async () => {
    const file = join(await mkdtemp(join(tmpdir(), 'lessons-')), 'lessons.json')
    await writeFile(file, '{"not":"lessons"}')

    await expect(lessonsAt(file, ['approve-film'])).rejects.toThrow(LessonsFileError)
  })

  it('writes the lessons as a section of a bot message, or nothing when there are none', () => {
    expect(lessonLines([])).toEqual([])
    expect(lessonLines(['Never ghost two texts.']).join('\n')).toContain('- Never ghost two texts.')
  })
})
