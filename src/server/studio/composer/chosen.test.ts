import { describe, expect, it } from 'vitest'

import { ComposerSettingsError, composerName } from './chosen'

describe('choosing the studio composer', () => {
  it('composes with ACE-Step when LOOPREEL_COMPOSER is not set', () => {
    expect(composerName({})).toBe('ace-step')
  })

  it('composes with ElevenLabs music when LOOPREEL_COMPOSER says so', () => {
    expect(composerName({ LOOPREEL_COMPOSER: ' elevenlabs ' })).toBe('elevenlabs')
  })

  it('names an unknown composer and the ones it can be', () => {
    expect(() => composerName({ LOOPREEL_COMPOSER: 'suno' })).toThrow(
      new ComposerSettingsError('LOOPREEL_COMPOSER is "suno"; it can be ace-step or elevenlabs'),
    )
  })
})
