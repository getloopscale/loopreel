/**
 * What LoopReel may spend on paid providers. Every paid call reserves its worst case under the
 * provider's monthly cap before it runs, so a bug in a loop stops at the cap instead of at the
 * invoice, and records what it really cost once it is done, whether it worked or not.
 *
 * The accounts are shared with LoopGTM, but this cap is LoopReel's own: its ledger lives in
 * LoopReel's database.
 */
import { reserveOrThrow, type SpendCap, type SpendLedger } from 'loopzero-sdk-budget'
import { PostgresSpendLedger } from 'loopzero-storage-postgres/spend'

export const PROVIDERS = ['modal', 'elevenlabs'] as const
export type Provider = (typeof PROVIDERS)[number]

/** The default monthly caps, in USD (Paulo, 2026-12-18). */
const DEFAULT_CAP_USD: Record<Provider, number> = { modal: 20, elevenlabs: 20 }

export class SpendSettingsError extends Error {
  override name = 'SpendSettingsError'
}

/** The cap of a provider: `LOOPREEL_<PROVIDER>_CAP_USD`, or the default. */
export function capOf(provider: Provider, env: NodeJS.ProcessEnv = process.env): SpendCap {
  const name = `LOOPREEL_${provider.toUpperCase()}_CAP_USD`
  const raw = env[name]?.trim()
  const capUsd = raw ? Number(raw) : DEFAULT_CAP_USD[provider]
  if (!Number.isFinite(capUsd) || capUsd < 0)
    throw new SpendSettingsError(`${name} is "${raw}", not an amount in USD`)
  return { capUsd, period: 'utc-month' }
}

let shared: SpendLedger | undefined

/**
 * The ledger in LoopReel's database (`DATABASE_URL`). Without it LoopReel refuses to spend at
 * all: a cap that lives in memory starts again at every restart and caps nothing.
 */
export function spendLedger(env: NodeJS.ProcessEnv = process.env): SpendLedger {
  if (shared) return shared
  const connectionString = env.DATABASE_URL?.trim()
  if (!connectionString)
    throw new SpendSettingsError(
      'DATABASE_URL is not set, so there is no ledger to keep paid calls under their caps',
    )
  shared = new PostgresSpendLedger({ connectionString, table: 'loopreel_spend' })
  return shared
}

/** A cap that always fits, for recording a cost that was already paid. */
const ALREADY_PAID: SpendCap = { capUsd: Number.MAX_SAFE_INTEGER, period: 'utc-month' }

export type PaidCall<T> = { result: T; costUsd: number }

/**
 * Reserves `worstUsd` under the provider's cap (throwing SpendCapExceededError when it does not
 * fit, before anything is paid), runs `call`, and swaps the reservation for what the call
 * reports it cost. A call that fails reports its cost through `costOfFailure`, since a provider
 * bills the time it ran even when the work failed.
 */
export async function paidCall<T>(
  ledger: SpendLedger,
  {
    provider,
    worstUsd,
    tags,
    cap = capOf(provider),
    costOfFailure,
  }: {
    provider: Provider
    worstUsd: number
    tags?: Record<string, string>
    cap?: SpendCap
    costOfFailure: () => number
  },
  call: () => Promise<PaidCall<T>>,
): Promise<T> {
  const reservation = await reserveOrThrow(ledger, { key: provider, costUsd: worstUsd, tags }, cap)
  let costUsd: number
  try {
    const paid = await call()
    costUsd = paid.costUsd
    await settle(ledger, reservation.id, provider, costUsd, tags)
    return paid.result
  } catch (error) {
    costUsd = costOfFailure()
    await settle(ledger, reservation.id, provider, costUsd, { ...tags, outcome: 'failed' })
    throw error
  }
}

async function settle(
  ledger: SpendLedger,
  reservationId: string,
  provider: Provider,
  costUsd: number,
  tags?: Record<string, string>,
) {
  await ledger.release(reservationId)
  if (costUsd > 0) await ledger.reserve({ key: provider, costUsd, tags }, ALREADY_PAID)
}

/**
 * Modal's sandbox prices, read from modal.com/pricing on 2026-12-18: sandboxes are billed at the
 * non-preemptible rate, per physical core and per GiB of memory, per second.
 */
export const MODAL_SANDBOX_USD = { perCoreSecond: 0.00003942, perGibSecond: 0.00000667 }

/** Modal's GPU prices per second: L4 read from modal.com/pricing on 2026-12-22, H100 on 2026-12-24. */
export const MODAL_GPU_USD = { L4: 0.000206, H100: 0.001192 } as const

/** What a Modal sandbox of `cpu` cores and `memoryMiB` costs for `seconds`. */
export function modalSandboxUsd(seconds: number, cpu: number, memoryMiB: number): number {
  const perSecond =
    cpu * MODAL_SANDBOX_USD.perCoreSecond + (memoryMiB / 1024) * MODAL_SANDBOX_USD.perGibSecond
  return seconds * perSecond
}
