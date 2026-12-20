import { mkdtemp, readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { MediaGenerationFailure } from 'loopzero-sdk-tools/media-generation'
import { describe, expect, it } from 'vitest'

import { type ComposeScore, NEUTRAL_SCORE_PROMPT, scoreOf } from './score'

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
      { compose, videoDir },
      { videoId: 'v1', prompt: 'Chamber electronica, felt piano.', seconds: 45 },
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
      { compose, videoDir },
      { videoId: 'v1', prompt: 'Chamber electronica, felt piano.', seconds: 45 },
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
      scoreOf({ compose, videoDir }, { videoId: 'v1', prompt: 'Piano.', seconds: 45 }),
    ).rejects.toThrow(MediaGenerationFailure)
  })
})
