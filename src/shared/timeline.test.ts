import { describe, expect, it } from 'vitest'

import film from '../../test/fixtures/loopscale-film.json'
import {
  breakSubtitle,
  chapterFrames,
  contactSheet,
  ffmetadataChapters,
  spokenText,
  subtitleCues,
  timelineSchema,
  toSrt,
  type Timeline,
} from './timeline'

/** The 90 second LoopScale film: 19 chapters, one mark each and 25 takes. */
const loopscale = timelineSchema.parse(film)

const tiny = (overrides: Partial<Timeline> = {}): Timeline =>
  timelineSchema.parse({
    fps: 30,
    duration: 4,
    chapters: [
      { title: 'One', start: 0, end: 2, transition: 'cut', mark: 1 },
      { title: 'Two', start: 2, end: 4, transition: 'fade', mark: 3 },
    ],
    takes: [
      { start: 0.5, end: 1.8, text: 'First line.' },
      { start: 2.2, end: 3.9, text: 'Second line.' },
    ],
    ...overrides,
  })

describe('timelineSchema', () => {
  it('accepts a real 90 second film', () => {
    expect(loopscale.chapters).toHaveLength(19)
    expect(loopscale.takes).toHaveLength(25)
  })

  it('rejects chapters with a gap between them', () => {
    const result = timelineSchema.safeParse({
      ...film,
      chapters: film.chapters.map((chapter, i) =>
        i === 3 ? { ...chapter, start: 12.6 } : chapter,
      ),
    })
    expect(result.error?.issues.map((issue) => issue.message)).toContain(
      'chapter 3 starts at 12.6, not 12.5',
    )
  })

  it('rejects chapters that stop before the film ends', () => {
    const result = timelineSchema.safeParse({ ...film, duration: 95 })
    expect(result.error?.issues.map((issue) => issue.message)).toContain(
      'chapters end at 90, not 95',
    )
  })

  it('rejects a mark outside its chapter', () => {
    const result = timelineSchema.safeParse({
      ...film,
      chapters: film.chapters.map((chapter, i) => (i === 0 ? { ...chapter, mark: 5 } : chapter)),
    })
    expect(result.error?.issues.map((issue) => issue.message)).toContain(
      'chapter 0 marks 5, outside it',
    )
  })

  it('rejects a take that starts while the one before is still speaking', () => {
    const result = timelineSchema.safeParse({
      ...film,
      takes: film.takes.map((take, i) => (i === 1 ? { ...take, start: 3.5 } : take)),
    })
    expect(result.error?.issues.map((issue) => issue.message)).toContain(
      'take 1 starts inside take 0',
    )
  })

  it('rejects a chapter too short for its transition', () => {
    const result = timelineSchema.safeParse({
      fps: 30,
      duration: 2.4,
      chapters: [
        { title: 'One', start: 0, end: 2, transition: 'cut', mark: 1 },
        { title: 'Two', start: 2, end: 2.4, transition: 'fade', mark: 2.1 },
      ],
      takes: [],
    })
    expect(result.error?.issues.map((issue) => issue.message)).toContain(
      'chapter 1 is shorter than its transition',
    )
  })

  it('rejects a transition into the first chapter', () => {
    const result = timelineSchema.safeParse({
      ...film,
      chapters: film.chapters.map((chapter, i) =>
        i === 0 ? { ...chapter, transition: 'fade' } : chapter,
      ),
    })
    expect(result.error?.issues.map((issue) => issue.message)).toContain(
      'the first chapter has nothing to transition from',
    )
  })
})

describe('chapterFrames', () => {
  it('gives the frames of the LoopScale studio chapter as the guide lists them', () => {
    // Chapter 4, "LoopStudio", frames 375 to 599 inclusive.
    expect(chapterFrames(loopscale, 3)).toEqual({ first: 375, end: 600 })
  })

  it('covers every frame of the film once', () => {
    const ranges = loopscale.chapters.map((_, i) => chapterFrames(loopscale, i))
    expect(ranges[0].first).toBe(0)
    ranges.slice(1).forEach((range, i) => expect(range.first).toBe(ranges[i].end))
    expect(ranges[ranges.length - 1].end).toBe(2700)
  })
})

describe('contactSheet', () => {
  it('adds a still of the words before they leave, ahead of the settled close-up', () => {
    const [first] = loopscale.chapters
    const revealed = { ...loopscale, chapters: [{ ...first!, reveal: first!.mark - 0.5 }] }

    expect(contactSheet(revealed).map((still) => still.at)).toEqual([
      first!.mark - 0.5,
      first!.mark,
    ])
  })

  it('lists one still per chapter at its mark', () => {
    const sheet = contactSheet(loopscale)
    expect(sheet).toHaveLength(19)
    expect(sheet[6]).toEqual({
      chapter: 6,
      title: 'Memory • Recuperar a cor do último pedido',
      at: 33.4,
    })
  })
})

describe('spokenText', () => {
  const say = loopscale.pronunciations

  it('swaps a brand for how it is said', () => {
    expect(spokenText('A LoopScale cuida da infraestrutura.', say)).toBe(
      'A Lup Squeil cuida da infraestrutura.',
    )
  })

  it('leaves a word that only contains the brand', () => {
    expect(spokenText('LoopScaleX ships.', say)).toBe('LoopScaleX ships.')
  })

  it('prefers the longest written form', () => {
    expect(
      spokenText('LoopScale Studio', [
        { written: 'LoopScale', spoken: 'A' },
        { written: 'LoopScale Studio', spoken: 'B' },
      ]),
    ).toBe('B')
  })
})

describe('breakSubtitle', () => {
  it('keeps a line of 42 characters or fewer whole', () => {
    expect(breakSubtitle('A LoopScale cuida da infraestrutura.')).toBe(
      'A LoopScale cuida da infraestrutura.',
    )
  })

  it('breaks after the comma near the middle of a long line', () => {
    expect(breakSubtitle('Quarenta peças em terracota, com dez por cento de desconto.')).toBe(
      'Quarenta peças em terracota,\ncom dez por cento de desconto.',
    )
  })

  it('never ends the first line on a connective', () => {
    // The space nearest the middle comes after "de"; the break moves one word back.
    expect(breakSubtitle('A Lia organiza os arquivos de toda a proposta no workspace.')).toBe(
      'A Lia organiza os arquivos\nde toda a proposta no workspace.',
    )
  })
})

describe('subtitleCues', () => {
  it('enters 20 ms before the voice and leaves 180 ms after it', () => {
    const cues = subtitleCues(tiny(), [1, 1])
    expect(cues[0]).toEqual({ start: 0.48, end: 1.68, text: 'First line.' })
  })

  it('leaves 65 ms before the next take when the voice runs close to it', () => {
    const cues = subtitleCues(tiny(), [1.65, 1])
    expect(cues[0].end).toBeCloseTo(2.135, 6)
  })

  it('uses the end of the film as the next start for the last take', () => {
    const cues = subtitleCues(tiny(), [1, 1.8])
    expect(cues[1].end).toBeCloseTo(3.935, 6)
  })

  it('refuses lengths that do not match the takes', () => {
    expect(() => subtitleCues(tiny(), [1])).toThrow('2 takes but 1 measured lengths')
  })
})

describe('toSrt', () => {
  it('writes numbered cues with millisecond times', () => {
    expect(toSrt([{ start: 61.83, end: 64.61, text: 'E o contato interno fica de fora.' }])).toBe(
      '1\n00:01:01,830 --> 00:01:04,610\nE o contato interno fica de fora.\n',
    )
  })
})

describe('ffmetadataChapters', () => {
  it('writes each chapter in milliseconds and escapes its title', () => {
    const text = ffmetadataChapters(
      tiny({
        chapters: [
          { title: 'A=B; #1', start: 0, end: 2, transition: 'cut', mark: 1 },
          { title: 'Two', start: 2, end: 4, transition: 'fade', mark: 3 },
        ],
      }),
    )
    expect(text).toContain('[CHAPTER]\nTIMEBASE=1/1000\nSTART=0\nEND=2000\ntitle=A\\=B\\; \\#1')
    expect(text.startsWith(';FFMETADATA1\n')).toBe(true)
  })
})
