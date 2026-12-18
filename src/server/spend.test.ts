import { createMemorySpendLedger, SpendCapExceededError } from 'loopzero-sdk-budget'
import { describe, expect, it } from 'vitest'

import { capOf, modalSandboxUsd, paidCall, spendLedger, SpendSettingsError } from './spend'

const cap = { capUsd: 1, period: 'utc-month' as const }

describe('capOf', () => {
  it('defaults to 20 USD a month for each provider', () => {
    expect(capOf('modal', {})).toEqual({ capUsd: 20, period: 'utc-month' })
    expect(capOf('elevenlabs', {})).toEqual({ capUsd: 20, period: 'utc-month' })
  })

  it('reads the cap from the environment', () => {
    expect(capOf('modal', { LOOPREEL_MODAL_CAP_USD: '35.5' }).capUsd).toBe(35.5)
  })

  it('refuses a cap that is not an amount', () => {
    expect(() => capOf('elevenlabs', { LOOPREEL_ELEVENLABS_CAP_USD: 'lots' })).toThrow(
      'LOOPREEL_ELEVENLABS_CAP_USD is "lots", not an amount in USD',
    )
  })
})

describe('spendLedger', () => {
  it('refuses to spend without a database', () => {
    expect(() => spendLedger({})).toThrow(SpendSettingsError)
  })
})

describe('modalSandboxUsd', () => {
  it('prices the Blender sandbox at about 0.44 USD for its 20 minute lifetime', () => {
    expect(modalSandboxUsd(1200, 8, 8192)).toBeCloseTo(0.4425, 4)
  })
})

describe('paidCall', () => {
  it('records the reported cost in place of the worst case', async () => {
    const ledger = createMemorySpendLedger()
    const result = await paidCall(
      ledger,
      { provider: 'modal', worstUsd: 0.9, cap, costOfFailure: () => 0 },
      async () => ({ result: 'done', costUsd: 0.1 }),
    )
    expect(result).toBe('done')
    expect(await ledger.spent('modal', 'utc-month')).toBeCloseTo(0.1, 9)
  })

  it('does not run a call whose worst case does not fit', async () => {
    const ledger = createMemorySpendLedger()
    let ran = false
    await expect(
      paidCall(
        ledger,
        { provider: 'modal', worstUsd: 1.5, cap, costOfFailure: () => 0 },
        async () => {
          ran = true
          return { result: null, costUsd: 0 }
        },
      ),
    ).rejects.toThrow(SpendCapExceededError)
    expect(ran).toBe(false)
  })

  it('records the cost of a call that failed and rethrows its error', async () => {
    const ledger = createMemorySpendLedger()
    await expect(
      paidCall(
        ledger,
        { provider: 'elevenlabs', worstUsd: 0.5, cap, costOfFailure: () => 0.2 },
        async () => {
          throw new Error('provider said no')
        },
      ),
    ).rejects.toThrow('provider said no')
    expect(await ledger.spent('elevenlabs', 'utc-month')).toBeCloseTo(0.2, 9)
  })
})
