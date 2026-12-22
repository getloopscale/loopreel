import { createResultCapture } from 'loopzero-agents'
import { describe, expect, it } from 'vitest'

import { roundSchema, unsubmittedRound } from './film-author'

const submitRound = () =>
  createResultCapture(roundSchema, { name: 'submit_round', stopOnSubmit: true }).tool

describe('the end of a round of film work', () => {
  it('goes back to the author when it continues without saying what comes next', async () => {
    await expect(submitRound().handler({ status: 'continue' })).rejects.toThrow(/next/)
  })

  it('goes back to the author when it is done without the finished film', async () => {
    await expect(submitRound().handler({ status: 'done', next: 'x' })).rejects.toThrow(
      /title, beats and open/,
    )
  })

  it('is accepted when it continues with its notes', async () => {
    await expect(
      submitRound().handler({ status: 'continue', next: 'look at 20 to 24 s' }),
    ).resolves.toBe('ok')
  })
})

describe('the note for a round that was not submitted', () => {
  it('keeps what the author was about to do', () => {
    expect(unsubmittedRound(4, 'Now I fix the title at 12 s.')).toMatch(
      /## Round 4[\s\S]*Your last words in it were: Now I fix the title at 12 s\./,
    )
  })

  it('says only that the round ended when the author said nothing', () => {
    expect(unsubmittedRound(2, '')).not.toMatch(/last words/)
  })
})
