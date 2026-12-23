import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { z } from 'zod'

import { startFakeModel } from '../../../../test/fake-model'
import { askStudioBot, BotDidNotSubmitError, runStudioBot } from './ask'
import { GATE_CRITERIA } from './team'

/** Puts a variable back as it was; assigning `undefined` would set the string "undefined". */
function restore(name: string, value: string | undefined) {
  if (value === undefined) delete process.env[name]
  else process.env[name] = value
}

let model: Awaited<ReturnType<typeof startFakeModel>>
const saved = {
  model: process.env.LLM_MODEL,
  host: process.env.OLLAMA_HOST,
  pictures: process.env.LOOPREEL_GATE_PICTURES,
}

beforeAll(async () => {
  // A bot that decides a gate through its decision tool, and otherwise answers in words and never
  // calls its submit tool.
  model = await startFakeModel((call) =>
    call.tools.includes('submit_decision')
      ? {
          tool: 'submit_decision',
          arguments: {
            outcome: {
              decision: 'revise',
              notes: 'Hold the dashboard \u201cParkside\u2019s\u201d row longer.',
            },
            reason: 'The key moment is too short to read.',
          },
        }
      : { text: 'I need the product screens before I can direct this.' },
  )
  process.env.LLM_MODEL = 'ollama/fake'
  process.env.OLLAMA_HOST = model.url
  process.env.LOOPREEL_GATE_PICTURES = 'off'
})

afterAll(async () => {
  await model.close()
  restore('LLM_MODEL', saved.model)
  restore('OLLAMA_HOST', saved.host)
  restore('LOOPREEL_GATE_PICTURES', saved.pictures)
})

describe('runStudioBot', { timeout: 60_000 }, () => {
  it('reports what a bot said when it ends without submitting', async () => {
    const run = runStudioBot({
      handle: 'art-director',
      task: 'Direct the art.',
      message: 'The script.',
      schema: z.object({ background: z.string() }),
      submitWith: 'submit_art_direction',
    })

    await expect(run).rejects.toBeInstanceOf(BotDidNotSubmitError)
    await expect(run).rejects.toThrow(
      'art-director ended without calling submit_art_direction; it said: I need the product screens',
    )
  })
})

describe('askStudioBot', { timeout: 60_000 }, () => {
  it('gives the creative director the criteria of the gate it decides, and only those', async () => {
    const before = model.calls.length

    await askStudioBot('creative-director', 'Is this film ready to ship?', {
      scope: 'video-1',
      gate: 'approve-film',
      subject: { kind: 'video', id: 'video-1' },
    })

    const system = model.calls[before]?.system ?? ''
    expect(system).toContain(GATE_CRITERIA['approve-film'])
    expect(system).not.toContain(GATE_CRITERIA['approve-script'])
  })

  it('returns the decision the director submitted, as the JSON the team reads', async () => {
    const reply = await askStudioBot('creative-director', 'Is this film ready to ship?', {
      scope: 'video-1',
      gate: 'approve-film',
      subject: { kind: 'video', id: 'video-1' },
    })

    expect(JSON.parse(reply)).toEqual({
      outcome: {
        decision: 'revise',
        notes: 'Hold the dashboard \u201cParkside\u2019s\u201d row longer.',
      },
      reason: 'The key moment is too short to read.',
    })
  })
})
