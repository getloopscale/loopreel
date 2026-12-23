import type { CustomTool } from 'loopzero-sdk'
import { describe, expect, it } from 'vitest'

import { gated } from './team/ask'

const submit: CustomTool = {
  name: 'submit_film',
  description: 'Submit the film.',
  inputSchema: { type: 'object' },
  handler: () => Promise.resolve('ok'),
}

describe('a submission gated on a check', () => {
  it('goes back to the bot with every problem the check finds', async () => {
    const tool = gated(submit, () => Promise.resolve(['too long', 'requests the network']))
    await expect(tool.handler({})).rejects.toThrow(
      'Not submitted; fix these first:\n- too long\n- requests the network',
    )
  })

  it('hands the submission to the check', async () => {
    const seen: unknown[] = []
    const tool = gated(submit, (submission) => {
      seen.push(submission)
      return Promise.resolve([])
    })
    await tool.handler({ status: 'done' })
    expect(seen).toEqual([{ status: 'done' }])
  })

  it('reaches the submit tool once the check finds nothing', async () => {
    const tool = gated(submit, () => Promise.resolve([]))
    await expect(tool.handler({})).resolves.toBe('ok')
  })

  it('keeps the tool as it is without a check', () => {
    expect(gated(submit, undefined)).toBe(submit)
  })
})
