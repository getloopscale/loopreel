import { describe, expect, it } from 'vitest'

import { scoreBriefProblems } from './score-brief'

const BRIGHT =
  'Bright, upbeat modern electronic pop instrumental, 112 BPM, no vocals. Punchy kick, crisp claps and shakers from the first bar. Sparkling plucked synths and glassy bells over airy pads.'

describe('checking the score brief the sound designer writes', () => {
  it("asks for the film's own tempo when the film is cut to one", () => {
    expect(scoreBriefProblems(BRIGHT, 112)).toEqual([])
    expect(scoreBriefProblems(BRIGHT, 120)).toEqual([
      'the film is cut to 120 BPM; write "120 BPM", not 112',
    ])
  })

  it('accepts a bright brief with a tempo that drives from the first bar', () => {
    expect(scoreBriefProblems(BRIGHT)).toEqual([])
  })

  it('names the words that turned the first app scores dark and swelling', () => {
    const problems = scoreBriefProblems(
      'Warm indie-folk, 100 BPM, no vocals. Soft felt piano, quiet and uneasy at first.',
    )

    expect(problems.join('\n')).toMatch(/warm/)
    expect(problems.join('\n')).toMatch(/soft/)
    expect(problems.join('\n')).toMatch(/felt piano/)
    expect(problems.join('\n')).toMatch(/quiet/)
  })

  it('asks for a tempo when the brief gives none', () => {
    expect(scoreBriefProblems(BRIGHT.replace('112 BPM, ', '')).join('\n')).toMatch(/BPM/)
  })

  it('asks for a faster tempo when the brief sets a slow one', () => {
    expect(scoreBriefProblems(BRIGHT.replace('112 BPM', '84 BPM')).join('\n')).toMatch(/84 BPM/)
  })

  it('asks for an instrumental when the brief does not rule out vocals', () => {
    expect(
      scoreBriefProblems(BRIGHT.replace(' instrumental, 112 BPM, no vocals.', ', 112 BPM.')).join(
        '\n',
      ),
    ).toMatch(/vocals/)
  })

  it('refuses a brief longer than ACE-Step reads', () => {
    expect(scoreBriefProblems(`${BRIGHT} ${'More sparkle. '.repeat(40)}`).join('\n')).toMatch(
      /characters/,
    )
  })
})
