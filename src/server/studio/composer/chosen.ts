/**
 * Which model composes the score: ACE-Step on Modal unless `LOOPREEL_COMPOSER` names
 * ElevenLabs music. ACE-Step costs no ElevenLabs spend; ElevenLabs needs no Modal credentials,
 * which is what a test that runs the whole app without them uses.
 */
import { modalClient } from '../../platform/modal'
import { spendLedger } from '../../platform/spend'
import { aceStepScore, generateScores } from './ace-step'
import { type ComposeScore, elevenLabsScore } from './elevenlabs-score'

export const COMPOSERS = ['ace-step', 'elevenlabs'] as const
export type ComposerName = (typeof COMPOSERS)[number]

export class ComposerSettingsError extends Error {
  override name = 'ComposerSettingsError'
}

const isComposer = (value: string): value is ComposerName =>
  COMPOSERS.some((name) => name === value)

/** The composer `env` asks for. */
export function composerName(env: NodeJS.ProcessEnv = process.env): ComposerName {
  const asked = env.LOOPREEL_COMPOSER?.trim() || 'ace-step'
  if (!isComposer(asked))
    throw new ComposerSettingsError(
      `LOOPREEL_COMPOSER is "${asked}"; it can be ${COMPOSERS.join(' or ')}`,
    )
  return asked
}

const aceStep: ComposeScore = aceStepScore({
  generate: (request, signal) =>
    generateScores(request, {
      client: modalClient(),
      ledger: spendLedger(),
      ...(signal ? { signal } : {}),
    }),
})

/** Composes with the composer `env` asks for, read on each call. */
export const chosenComposer: ComposeScore = (prompt, seconds, signal) =>
  composerName() === 'elevenlabs'
    ? elevenLabsScore()(prompt, seconds, signal)
    : aceStep(prompt, seconds, signal)
