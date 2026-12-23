import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import { startFakeModel } from '../../../../test/fake-model'
import { writeScoreBrief } from './score-brief'

const DARK = 'Warm indie-folk, 100 BPM, instrumental, no vocals. Soft felt piano under the pain.'
const BRIGHT =
  'Bright electronic pop, 112 BPM, instrumental, no vocals. Punchy kick and crisp claps from the first bar.'

/** Puts a variable back as it was; assigning `undefined` would set the string "undefined". */
function restore(name: string, value: string | undefined) {
  if (value === undefined) delete process.env[name]
  else process.env[name] = value
}

let model: Awaited<ReturnType<typeof startFakeModel>>
const saved = { model: process.env.LLM_MODEL, host: process.env.OLLAMA_HOST }

beforeAll(async () => {
  // A sound designer that first writes the old dark brief, and a bright one once it is refused.
  let asked = 0
  model = await startFakeModel(() => {
    asked += 1
    return { tool: 'submit_score_brief', arguments: { caption: asked === 1 ? DARK : BRIGHT } }
  })
  process.env.LLM_MODEL = 'ollama/fake'
  process.env.OLLAMA_HOST = model.url
})

afterAll(async () => {
  await model.close()
  restore('LLM_MODEL', saved.model)
  restore('OLLAMA_HOST', saved.host)
})

describe('the sound designer writing the score brief', () => {
  it('sends a dark brief back and returns the bright one it writes instead', async () => {
    const caption = await writeScoreBrief({
      productName: 'Acme Queue',
      seconds: 40,
      beats: [{ start: 0, end: 40, text: 'the queue clears' }],
      authorNotes: 'The story turns at 14 s; the logo lands at 37 s.',
    })

    expect(caption).toBe(BRIGHT)
    expect(model.calls).toHaveLength(2)
    expect(model.calls[0]?.system).toContain('Never folk, ambient or lo-fi')
  })
})
