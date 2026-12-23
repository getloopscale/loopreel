import { describe, expect, it } from 'vitest'

import type { Scene } from '../../../shared/scene'
import {
  chapterTimes,
  fillToLength,
  HOLD_MAX_SECONDS,
  markOf,
  revealOf,
  MIN_CHAPTER_SECONDS,
  SETTLE_SECONDS,
  timelineOf,
  driftOf,
  DRIFT_AFTER_SECONDS,
  DRIFT_ZOOM,
  type PlannedChapter,
} from './plan'

const chapter = (spokenSeconds: number, i: number): PlannedChapter => ({
  title: `Beat ${i}`,
  transition: i === 0 ? 'cut' : 'fade',
  spokenSeconds,
  text: `Line ${i}.`,
})

const scene = (...ats: number[]): Scene => ({
  background: 'dark',
  primitives: ats.map((at) => ({
    kind: 'label',
    text: 'x',
    x: 100,
    y: 100,
    size: 40,
    font: 'sans',
    weight: 400,
    color: 'ink',
    align: 'start',
    at,
  })),
})

describe('chapterTimes', () => {
  it('starts each voice after the transition and a lead, and ends each chapter a tail after it', () => {
    const times = chapterTimes([chapter(3, 0), chapter(2.5, 1)], 30)
    expect(times[0]).toEqual({ start: 0, voice: 0.35 + 1 / 60, end: expect.any(Number) })
    expect(times[0]?.voice).toBeCloseTo(11 / 30, 9)
    expect(times[0]?.end).toBeCloseTo(119 / 30, 9)
    expect(times[1]?.start).toBe(times[0]?.end)
    // 0.24 s of transition and 0.35 s of lead after the chapter starts, on a frame.
    expect((times[1]?.voice ?? 0) - (times[1]?.start ?? 0)).toBeCloseTo(18 / 30, 9)
  })

  it('holds the last picture after the voice', () => {
    const [only] = chapterTimes([chapter(3, 0)], 30)
    expect(only?.end).toBeCloseTo(Math.ceil((11 / 30 + 3 + 0.6 + 1.6) * 30) / 30, 9)
  })

  it('keeps a short line on screen long enough to be seen', () => {
    const [, short] = chapterTimes([chapter(3, 0), chapter(0.4, 1), chapter(3, 2)], 30)
    expect((short?.end ?? 0) - (short?.start ?? 0)).toBeCloseTo(MIN_CHAPTER_SECONDS, 1)
  })

  it('puts every boundary on a frame', () => {
    for (const times of chapterTimes([0.71, 1.93, 2.37].map(chapter), 25))
      for (const t of [times.start, times.voice, times.end])
        expect(Math.abs(t * 25 - Math.round(t * 25))).toBeLessThan(1e-6)
  })
})

describe('fillToLength', () => {
  const fps = 30
  const length = (chapters: PlannedChapter[]) => chapterTimes(chapters, fps).at(-1)?.end ?? 0

  it('holds the shots the art director marks until the film reaches the brief length', () => {
    const planned = [2, 3, 2].map(chapter)
    const marked = [0, 2, 1]
    const short = length(planned)

    const filled = fillToLength(planned, marked, short + 6, fps)

    expect(length(filled)).toBeCloseTo(short + 6, 1)
    expect(filled.map((c) => c.holdSeconds)).toEqual([0, 4, 2])
  })

  it('shares the missing time evenly when no shot is marked, and never past the cap', () => {
    const planned = [2, 2].map(chapter)

    const filled = fillToLength(planned, [0, 0], length(planned) + 30, fps)

    expect(filled.map((c) => c.holdSeconds)).toEqual([HOLD_MAX_SECONDS, HOLD_MAX_SECONDS])
  })

  it('leaves a film already at or past the brief length alone', () => {
    const planned = [2, 3].map(chapter)

    expect(fillToLength(planned, [1, 1], 3, fps)).toEqual(planned)
  })
})

describe('revealOf', () => {
  it('marks the words of a shot just before they leave for the close-up', () => {
    const leaving: Scene = {
      ...scene(0.2),
      primitives: scene(0.2).primitives.map((p) => ({ ...p, leave: 3 })),
      camera: [{ at: 3.2, duration: 1, zoom: 2, x: 960, y: 540 }],
    }

    expect(revealOf(leaving, 10, 16)).toBeCloseTo(12.9, 9)
  })

  it('has nothing to mark in a shot whose words stay', () => {
    expect(revealOf(scene(0.2), 10, 16)).toBeUndefined()
  })
})

describe('markOf', () => {
  it('holds the camera and the still until a selection and its replacement have finished', () => {
    const edit: Scene = {
      background: 'dark',
      primitives: [
        { kind: 'edit', field: 'title', text: 'Fixed', at: 1, selectFor: 0.5, duration: 2 },
      ],
    }
    expect(markOf(edit, 10, 20)).toBeCloseTo(13.5 + SETTLE_SECONDS)
    expect(driftOf(edit, 10, WIDE)[0]?.at).toBeCloseTo(3.5 + SETTLE_SECONDS)
  })

  it('shows the row after scrolling to it', () => {
    const scroll: Scene = {
      background: 'dark',
      primitives: [{ kind: 'scroll', list: 'queue', to: 'last', at: 1, duration: 2 }],
    }
    expect(markOf(scroll, 10, 20)).toBeCloseTo(13 + SETTLE_SECONDS)
  })

  it('waits for the last primitive to settle', () => {
    expect(markOf(scene(0.2, 1.5), 10, 15)).toBeCloseTo(12.3, 9)
  })

  it('never marks past the end of the chapter', () => {
    expect(markOf(scene(4.9), 10, 13)).toBeCloseTo(12.9, 9)
  })

  it('waits for the camera to settle', () => {
    const moved: Scene = {
      ...scene(0.2),
      camera: [{ at: 1, duration: 2, zoom: 2, x: 960, y: 540 }],
    }

    expect(markOf(moved, 10, 20)).toBeCloseTo(10 + 3 + SETTLE_SECONDS, 9)
  })

  it('waits for a line to finish typing and a cursor to press', () => {
    const typed: Scene = {
      background: 'dark',
      primitives: [
        {
          kind: 'typing',
          text: 'A long request',
          x: 0,
          y: 0,
          size: 48,
          font: 'sans',
          weight: 400,
          color: 'ink',
          align: 'start',
          at: 0.3,
          duration: 3.5,
        },
        {
          kind: 'cursor',
          from: { x: 0, y: 0 },
          to: { x: 9, y: 9 },
          at: 1,
          duration: 1,
          clickAt: 4.2,
        },
      ],
    }

    expect(markOf(typed, 10, 20)).toBeCloseTo(10 + 4.2 + SETTLE_SECONDS, 9)
  })
})

const WIDE = { width: 1920, height: 1080 }

describe('driftOf', () => {
  it('pushes toward the centre of a tall frame', () => {
    expect(driftOf(scene(1), 9, { width: 1080, height: 1920 })[0]).toMatchObject({ x: 540, y: 960 })
  })

  it('pushes the camera in slowly from when the picture settles to the end of a long shot', () => {
    const settled = 1 + SETTLE_SECONDS
    const moves = driftOf(scene(1), 9, WIDE)
    expect(moves).toEqual([
      { at: settled, duration: 9 - settled, zoom: DRIFT_ZOOM, x: 960, y: 540 },
    ])
  })

  it('keeps pushing toward where the camera last framed, from its zoom', () => {
    const framed: Scene = {
      ...scene(0),
      camera: [{ at: 0.5, duration: 1, zoom: 1.4, x: 700, y: 400 }],
    }
    const [, drift] = driftOf(framed, 10, WIDE)
    expect(drift).toMatchObject({
      at: 1.5 + SETTLE_SECONDS,
      zoom: 1.4 * DRIFT_ZOOM,
      x: 700,
      y: 400,
    })
  })

  it('leaves a shot that is still for a short while as it is', () => {
    expect(driftOf(scene(1), 1 + SETTLE_SECONDS + DRIFT_AFTER_SECONDS, WIDE)).toEqual([])
  })
})

describe('timelineOf', () => {
  it('builds a timeline the timeline rules accept, a take per chapter', () => {
    const chapters = [3.1, 2.2, 4.0, 1.8].map(chapter)
    const timeline = timelineOf(
      chapters,
      chapters.map(() => scene(0.3, 1)),
      30,
    )
    expect(timeline.chapters).toHaveLength(4)
    expect(timeline.takes.map((take) => take.text)).toEqual(chapters.map((c) => c.text))
    expect(timeline.duration).toBe(timeline.chapters.at(-1)?.end)
  })

  it('refuses scenes that do not match the chapters', () => {
    expect(() => timelineOf([chapter(2, 0)], [], 30)).toThrow('1 chapters but 0 scenes')
  })
})
