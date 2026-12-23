import { describe, expect, it } from 'vitest'

import { memoryScopeOf, memorySettings, rememberReview } from './bot-memory'

const settings = { baseUrl: 'http://loopmem.test', apiKey: 'test-key' }

describe('memorySettings', () => {
  it('leaves the bots without memory when nothing is set', () => {
    expect(memorySettings({})).toBeNull()
  })

  it('reads the address without a trailing slash', () => {
    expect(memorySettings({ LOOPMEM_URL: 'http://lm:8080/', LOOPMEM_API_KEY: 'k' })).toEqual({
      baseUrl: 'http://lm:8080',
      apiKey: 'k',
    })
  })

  it('refuses half a configuration', () => {
    expect(() => memorySettings({ LOOPMEM_URL: 'http://lm:8080' })).toThrow(
      'LOOPMEM_URL is http://lm:8080 but LOOPMEM_API_KEY is not set',
    )
    expect(() => memorySettings({ LOOPMEM_API_KEY: 'k' })).toThrow(
      'LOOPMEM_API_KEY is set but LOOPMEM_URL is not',
    )
  })
})

describe('rememberReview', () => {
  it("keeps the review in the bot's own scope, through LoopMem's extraction, once", async () => {
    const sent: { url: string; body: Record<string, unknown>; auth: string | null }[] = []
    const fetch = async (url: string, init: RequestInit) => {
      sent.push({
        url,
        body: JSON.parse(String(init.body)),
        auth: new Headers(init.headers).get('authorization'),
      })
      return Response.json({ items: [] })
    }
    await rememberReview(
      settings,
      {
        handle: 'art-director',
        videoId: '0b6c1f5e-8a1d-4c3e-9f3a-2d7b9e1c4a55',
        gate: 'approve-storyboard',
        round: 2,
        decision: 'revise',
        notes: 'Never put the product on a white floor.',
      },
      fetch,
    )
    expect(sent).toHaveLength(1)
    expect(sent[0]?.url).toBe('http://loopmem.test/v1/remember')
    expect(sent[0]?.auth).toBe('Bearer test-key')
    expect(sent[0]?.body).toMatchObject({
      agentId: 'loopreel:art-director',
      category: 'notes',
      infer: true,
      idempotencyKey: '0b6c1f5e-8a1d-4c3e-9f3a-2d7b9e1c4a55:approve-storyboard:2:art-director',
    })
    expect(sent[0]?.body.text).toContain('Never put the product on a white floor.')
  })

  it("keeps LoopReel's bots apart from LoopGTM's on the same server", () => {
    expect(memoryScopeOf('strategist')).toBe('loopreel:strategist')
  })
})
