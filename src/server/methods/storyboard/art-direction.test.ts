import { randomUUID } from 'node:crypto'
import { mkdtemp, readFile, readdir } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { describe, expect, it } from 'vitest'

import { artDirectionSchema, type ArtDirection } from '../../../shared/video'
import type { VideoState } from '../../production/workflow'
import { sampleArtDirection, sampleArtPlan, sampleScript } from '../../production/sample-stages'
import { directArt, MissingScriptError, type RenderObject } from './art-direction'
import type { ObjectBrief } from './object-design'
import type { RunBot } from '../../production/stages'

const ctx = { signal: new AbortController().signal }

const state = (extra: Partial<VideoState> = {}): VideoState => ({
  request: {
    videoId: randomUUID(),
    kind: 'launch',
    productName: 'Pulse',
    brief: 'A speaker that reads the standup aloud.',
    autopilot: true,
  },
  script: sampleScript,
  decisions: [],
  ...extra,
})

/** A bot that submits `plan` through whatever schema it is given. */
function botSubmitting(plan: unknown) {
  const asked: Parameters<RunBot>[0][] = []
  const run: RunBot = async (input) => {
    asked.push(input)
    return input.schema.parse(plan)
  }
  return { run, asked }
}

const noObjects: RenderObject = async () => {
  throw new Error('no object was asked for')
}

describe('directArt', () => {
  it('asks the art director for one shot per beat of the locked script', async () => {
    const bot = botSubmitting(sampleArtPlan)
    const directed = await directArt({ run: bot.run, renderObject: noObjects }, state(), ctx)
    expect(directed).toEqual(sampleArtDirection)
    expect(bot.asked[0]?.handle).toBe('art-director')
    expect(bot.asked[0]?.submitWith).toBe('submit_art_direction')
    expect(bot.asked[0]?.message).toContain(sampleScript.beats[0]?.voiceover['en-US'])
  })

  it('tells the art director the film has no people to draw', async () => {
    const bot = botSubmitting(sampleArtPlan)
    await directArt({ run: bot.run, renderObject: noObjects }, state(), ctx)
    expect(bot.asked[0]?.task).toContain('There are no people, faces, hands')
  })

  it('sends back a direction with a shot count the script does not have', async () => {
    const bot = botSubmitting({ ...sampleArtPlan, shots: sampleArtPlan.shots.slice(0, 3) })
    await expect(
      directArt({ run: bot.run, renderObject: noObjects }, state(), ctx),
    ).rejects.toThrow('the script has 4 beats; give exactly one shot per beat')
  })

  it('renders each object once, whatever number of shots show it', async () => {
    const plan: ArtDirection = {
      ...sampleArtPlan,
      objects: [{ name: 'speaker', subject: 'The speaker, fabric body and amber light ring' }],
      shots: sampleArtPlan.shots.map((shot, i) => (i >= 2 ? { ...shot, object: 'speaker' } : shot)),
    }
    const asked: ObjectBrief[] = []
    const renderObject: RenderObject = async (brief) => {
      asked.push(brief)
      return Buffer.from('png bytes')
    }
    const videoDir = await mkdtemp(join(tmpdir(), 'loopreel-art-'))
    const video = state()
    const directed = await directArt(
      { run: botSubmitting(plan).run, renderObject, videoDir },
      video,
      ctx,
    )
    expect(asked).toEqual([
      { productName: 'Pulse', subject: 'The speaker, fabric body and amber light ring' },
    ])
    expect(directed.objects).toEqual([{ ...plan.objects[0], file: 'object-speaker.png' }])
    const dir = join(videoDir, video.request.videoId)
    expect(await readdir(dir)).toEqual(['object-speaker.png'])
    expect(await readFile(join(dir, 'object-speaker.png'), 'utf8')).toBe('png bytes')
  })

  it('shows the last direction and the review notes on a revision', async () => {
    const bot = botSubmitting(sampleArtPlan)
    const revision = state({
      artDirection: sampleArtDirection,
      decisions: [
        {
          decision: 'revise',
          notes: 'Use a light background.',
          gate: 'approve-storyboard',
          round: 1,
        },
      ],
    })
    await directArt({ run: bot.run, renderObject: noObjects }, revision, ctx)
    expect(bot.asked[0]?.message).toContain('Use a light background.')
    expect(bot.asked[0]?.message).toContain('Your last art direction came back for revision')
  })

  it('refuses to start without a script', async () => {
    const bot = botSubmitting(sampleArtPlan)
    await expect(
      directArt({ run: bot.run, renderObject: noObjects }, state({ script: undefined }), ctx),
    ).rejects.toThrow(MissingScriptError)
  })
})

describe('artDirectionSchema', () => {
  const issues = (plan: unknown) => {
    const result = artDirectionSchema.safeParse(plan)
    return result.success ? [] : result.error.issues.map((issue) => issue.message)
  }

  it('takes the sample plan', () => {
    expect(issues(sampleArtPlan)).toEqual([])
  })

  it('opens on a cut', () => {
    const shots = [
      { ...sampleArtPlan.shots[0], transition: 'fade' },
      ...sampleArtPlan.shots.slice(1),
    ]
    expect(issues({ ...sampleArtPlan, shots })).toEqual(['the first shot cuts in'])
  })

  it('refuses a shot naming an object that was never declared, and an object no shot shows', () => {
    const shots = sampleArtPlan.shots.map((shot, i) =>
      i === 1 ? { ...shot, object: 'lamp' } : shot,
    )
    const objects = [{ name: 'speaker', subject: 'A speaker' }]
    expect(issues({ ...sampleArtPlan, objects, shots })).toEqual([
      'shot 1 shows "lamp", which is not one of the objects',
      'no shot shows the object "speaker"',
    ])
  })

  it('allows at most two objects', () => {
    const objects = ['a', 'b', 'c'].map((name) => ({ name, subject: name }))
    const shots = sampleArtPlan.shots.map((shot, i) => ({ ...shot, object: objects[i % 3]?.name }))
    expect(issues({ ...sampleArtPlan, objects, shots })).toContain(
      'Too big: expected array to have <=2 items',
    )
  })
})
