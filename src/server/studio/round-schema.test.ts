import { createResultCapture } from 'loopzero-agents'
import { describe, expect, it } from 'vitest'

import { roundSchema } from './film-author'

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
