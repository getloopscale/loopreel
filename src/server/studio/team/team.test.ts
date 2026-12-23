import { describe, expect, it } from 'vitest'

import {
  CLOSE_UP_FRAMING,
  FAITHFUL_SCREEN,
  GATE_CRITERIA,
  LOCKED_SCRIPT,
  UNVOICED_REVIEW,
} from './team'

describe('GATE_CRITERIA', () => {
  it.each(['approve-script', 'approve-storyboard', 'approve-film'] as const)(
    'tells the director at %s that a film with no narrator shows its lines on screen',
    (gate) => {
      expect(GATE_CRITERIA[gate]).toContain(UNVOICED_REVIEW)
    },
  )

  it('leaves the brief, which has no lines yet, without it', () => {
    expect(GATE_CRITERIA['approve-brief']).not.toContain(UNVOICED_REVIEW)
  })

  it.each(['approve-storyboard', 'approve-film'] as const)(
    'tells the director at %s that the approved script can no longer change',
    (gate) => {
      expect(GATE_CRITERIA[gate]).toContain(LOCKED_SCRIPT)
    },
  )

  it.each(['approve-script', 'approve-storyboard'] as const)(
    'tells the director at %s that a control for a stated action is no invention',
    (gate) => {
      expect(GATE_CRITERIA[gate]).toContain(FAITHFUL_SCREEN)
    },
  )

  it('tells the director at the storyboard that a close-up keeping its panel whole is framing, not clipping', () => {
    expect(GATE_CRITERIA['approve-storyboard']).toContain(CLOSE_UP_FRAMING)
  })
})
