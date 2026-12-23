import { createMemorySpendLedger } from 'loopzero-sdk-budget'
import { describe, expect, it } from 'vitest'

import { fakeModal } from '../../platform/fake-modal'
import { CAPTION_MAX, captionFor, generateScores, SCORE_SANDBOX } from './ace-step'

const request = {
  caption: 'warm minimal electronic, felt piano',
  bpm: 100,
  seconds: 45,
  seeds: [7, 42],
}

/** The first bytes of a WAV file, enough for the generator's check. */
const wavHead = Buffer.concat([Buffer.from('RIFF'), Buffer.alloc(4), Buffer.from('WAVEfmt ')])

function writesTracks(files: Map<string, Uint8Array>) {
  for (const seed of request.seeds) files.set(`/work/out/score-${seed}.wav`, wavHead)
  return { code: 0 }
}

describe('generateScores', () => {
  it('generates in a GPU sandbox with no network', async () => {
    const modal = fakeModal('/work/score.py', writesTracks)
    await generateScores(request, { client: modal.client, ledger: createMemorySpendLedger() })
    expect(modal.seen.params?.gpu).toBe('L4')
    expect(SCORE_SANDBOX.network).toBe('blocked')
    expect(modal.seen.params?.blockNetwork).toBe(true)
    expect(modal.seen.terminated).toBe(true)
  })

  it('returns one WAV per seed, in the order asked', async () => {
    const modal = fakeModal('/work/score.py', writesTracks)
    const scores = await generateScores(request, {
      client: modal.client,
      ledger: createMemorySpendLedger(),
    })
    expect(scores.map((s) => s.seed)).toEqual([7, 42])
  })

  it('refuses a track that is not a WAV file', async () => {
    const modal = fakeModal('/work/score.py', (files) => {
      files.set('/work/out/score-7.wav', wavHead)
      files.set('/work/out/score-42.wav', Buffer.from('ID3 not a wave file'))
      return { code: 0 }
    })
    await expect(
      generateScores(request, { client: modal.client, ledger: createMemorySpendLedger() }),
    ).rejects.toThrow('the track for seed 42 is not a WAV file')
  })

  it("names ACE-Step's error and still ends the sandbox", async () => {
    const modal = fakeModal('/work/score.py', () => ({ code: 1, stderr: 'CUDA out of memory' }))
    await expect(
      generateScores(request, { client: modal.client, ledger: createMemorySpendLedger() }),
    ).rejects.toThrow(/ACE-Step exited with 1:\n[\s\S]*CUDA out of memory/)
    expect(modal.seen.terminated).toBe(true)
  })

  it('records the GPU, cores and memory a failed run used', async () => {
    const ledger = createMemorySpendLedger()
    const modal = fakeModal('/work/score.py', () => ({ code: 1 }))
    // A clock that moves 60 s each time it is read: the run failed 60 s after it started.
    let ms = 0
    const now = () => (ms += 60_000)
    await expect(generateScores(request, { client: modal.client, ledger, now })).rejects.toThrow()
    // 60 s of an L4 (0.000206/s), 4 cores (0.00003942/s each) and 16 GiB (0.00000667/s each).
    expect(await ledger.spent('modal', 'utc-month')).toBeCloseTo(
      60 * (0.000206 + 4 * 0.00003942 + 16 * 0.00000667),
      7,
    )
  })
})

describe('captionFor', () => {
  it('keeps a prompt that fits ACE-Step', () => {
    expect(captionFor('Warm piano. Soft pads.')).toBe('Warm piano. Soft pads.')
  })

  it('cuts a long prompt after its last whole sentence under the limit', () => {
    const prompt = `${'Warm piano over soft pads. '.repeat(18)}A last sentence that does not fit.`
    const caption = captionFor(prompt)
    expect(caption.length).toBeLessThanOrEqual(CAPTION_MAX)
    expect(caption.endsWith('soft pads.')).toBe(true)
  })
})
