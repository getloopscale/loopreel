import { mkdtemp, readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { MediaGenerationFailure } from 'loopzero-sdk-tools/media-generation'
import { describe, expect, it } from 'vitest'

import { type ComposeScore, NEUTRAL_SCORE_PROMPT, scoreOf } from './elevenlabs-score'

const refused = () =>
  new MediaGenerationFailure('music', 'invalid_request', {
    status: 400,
    provider_message:
      '{"detail":{"type":"invalid_request","code":"bad_request","message":"Your prompt appears to have violated our Terms of Service.","status":"bad_prompt"}}',
  })

describe('scoreOf', () => {
  it('composes from a neutral prompt when the music model refuses the art direction as a bad prompt', async () => {
    const asked: string[] = []
    const compose: ComposeScore = async (prompt) => {
      asked.push(prompt)
      if (asked.length === 1) throw refused()
      return new Uint8Array([1, 2, 3])
    }
    const videoDir = await mkdtemp(join(tmpdir(), 'loopreel-score-'))

    const file = await scoreOf(
      { compose, videoDir, library: await mkdtemp(join(tmpdir(), 'loopreel-scores-')) },
      {
        videoId: 'v1',
        product: 'Shipnote',
        prompt: 'Chamber electronica, felt piano.',
        seconds: 45,
      },
    )

    expect(asked).toEqual(['Chamber electronica, felt piano.', NEUTRAL_SCORE_PROMPT(45)])
    expect([...(await readFile(file))]).toEqual([1, 2, 3])
  })

  it('composes from the prompt the music model suggests when it refuses one and offers another', async () => {
    const asked: string[] = []
    const compose: ComposeScore = async (prompt) => {
      asked.push(prompt)
      if (asked.length === 1) {
        throw new MediaGenerationFailure('music', 'invalid_request', {
          status: 400,
          provider_message: 'Your prompt appears to have violated our Terms of Service.',
          provider_status: 'bad_prompt',
          provider_prompt_suggestion:
            'Calm electronic underscore with soft keys and a light pulse.',
        })
      }
      return new Uint8Array([4])
    }
    const videoDir = await mkdtemp(join(tmpdir(), 'loopreel-score-'))

    await scoreOf(
      { compose, videoDir, library: await mkdtemp(join(tmpdir(), 'loopreel-scores-')) },
      {
        videoId: 'v1',
        product: 'Shipnote',
        prompt: 'Chamber electronica, felt piano.',
        seconds: 45,
      },
    )

    expect(asked).toEqual([
      'Chamber electronica, felt piano.',
      'Calm electronic underscore with soft keys and a light pulse.',
    ])
  })

  it('lets any other failure of the music model through', async () => {
    const compose: ComposeScore = async () => {
      throw new MediaGenerationFailure('music', 'rate_limited', { status: 429 })
    }
    const videoDir = await mkdtemp(join(tmpdir(), 'loopreel-score-'))

    await expect(
      scoreOf(
        { compose, videoDir, library: await mkdtemp(join(tmpdir(), 'loopreel-scores-')) },
        { videoId: 'v1', product: 'Shipnote', prompt: 'Piano.', seconds: 45 },
      ),
    ).rejects.toThrow(MediaGenerationFailure)
  })

  it('reuses the score composed for an earlier film of the same product', async () => {
    const asked: string[] = []
    const compose: ComposeScore = async (prompt) => {
      asked.push(prompt)
      return new Uint8Array([7, 7])
    }
    const videoDir = await mkdtemp(join(tmpdir(), 'loopreel-score-'))
    const library = await mkdtemp(join(tmpdir(), 'loopreel-scores-'))

    await scoreOf(
      { compose, videoDir, library },
      { videoId: 'v1', product: 'Shipnote', prompt: 'Warm keys.', seconds: 45 },
    )
    const file = await scoreOf(
      { compose, videoDir, library },
      { videoId: 'v2', product: 'Shipnote', prompt: 'Soft pads.', seconds: 43 },
    )

    expect(asked).toEqual(['Warm keys.'])
    expect([...(await readFile(file))]).toEqual([7, 7])
  })

  it('composes again for a film longer than any score kept for its product', async () => {
    const asked: string[] = []
    const compose: ComposeScore = async (prompt) => {
      asked.push(prompt)
      return new Uint8Array([1])
    }
    const videoDir = await mkdtemp(join(tmpdir(), 'loopreel-score-'))
    const library = await mkdtemp(join(tmpdir(), 'loopreel-scores-'))

    await scoreOf(
      { compose, videoDir, library },
      { videoId: 'v1', product: 'Shipnote', prompt: 'Warm keys.', seconds: 30 },
    )
    await scoreOf(
      { compose, videoDir, library },
      { videoId: 'v2', product: 'Shipnote', prompt: 'Soft pads.', seconds: 60 },
    )

    expect(asked).toEqual(['Warm keys.', 'Soft pads.'])
  })

  it('does not reuse the score of another product', async () => {
    const asked: string[] = []
    const compose: ComposeScore = async (prompt) => {
      asked.push(prompt)
      return new Uint8Array([1])
    }
    const videoDir = await mkdtemp(join(tmpdir(), 'loopreel-score-'))
    const library = await mkdtemp(join(tmpdir(), 'loopreel-scores-'))

    await scoreOf(
      { compose, videoDir, library },
      { videoId: 'v1', product: 'Shipnote', prompt: 'Warm keys.', seconds: 45 },
    )
    await scoreOf(
      { compose, videoDir, library },
      { videoId: 'v2', product: 'Ledgerly', prompt: 'Soft pads.', seconds: 45 },
    )

    expect(asked).toEqual(['Warm keys.', 'Soft pads.'])
  })

  it('reuses a kept score a little shorter than the film, which the sound stage stretches', async () => {
    const asked: string[] = []
    const compose: ComposeScore = async (prompt) => {
      asked.push(prompt)
      return new Uint8Array([5])
    }
    const videoDir = await mkdtemp(join(tmpdir(), 'loopreel-score-'))
    const library = await mkdtemp(join(tmpdir(), 'loopreel-scores-'))

    await scoreOf(
      { compose, videoDir, library },
      { videoId: 'v1', product: 'Shipnote', prompt: 'Warm keys.', seconds: 45 },
    )
    await scoreOf(
      { compose, videoDir, library },
      { videoId: 'v2', product: 'Shipnote', prompt: 'Soft pads.', seconds: 46.2 },
    )

    expect(asked).toEqual(['Warm keys.'])
  })

  it('reuses a kept score too short to stretch to the film, which the sound stage plays again', async () => {
    const asked: string[] = []
    const compose: ComposeScore = async (prompt) => {
      asked.push(prompt)
      return new Uint8Array([5])
    }
    const videoDir = await mkdtemp(join(tmpdir(), 'loopreel-score-'))
    const library = await mkdtemp(join(tmpdir(), 'loopreel-scores-'))

    await scoreOf(
      { compose, videoDir, library },
      { videoId: 'v1', product: 'Ledgerly', prompt: 'Warm keys.', seconds: 45 },
    )
    await scoreOf(
      { compose, videoDir, library },
      { videoId: 'v2', product: 'Ledgerly', prompt: 'Soft pads.', seconds: 48 },
    )

    // A 48 s Ledgerly film asked for new music with credits run out, and the run failed.
    expect(asked).toEqual(['Warm keys.'])
  })
})
