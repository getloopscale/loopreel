import { describe, expect, it } from 'vitest'

import { GATE_CRITERIA, UNVOICED_REVIEW } from './team'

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
})
