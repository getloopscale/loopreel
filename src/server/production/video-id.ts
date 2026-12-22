import { createHash } from 'node:crypto'

/**
 * The video id for an order sent with an idempotency key: a UUID (version 8, RFC 9562) made from a
 * SHA-256 of the key, so the same key always names the same video. The video id is also the id of
 * its workflow run, which is what stops a retried order from making, and paying for, a second video.
 */
export function videoIdFor(idempotencyKey: string): string {
  const bytes = createHash('sha256')
    .update(`loopreel:video:${idempotencyKey}`)
    .digest()
    .subarray(0, 16)
  bytes[6] = (bytes[6] & 0x0f) | 0x80
  bytes[8] = (bytes[8] & 0x3f) | 0x80
  const hex = bytes.toString('hex')
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`
}
