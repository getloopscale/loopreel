import { mkdir, rename, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'

import type { StepContext } from 'loopzero-sdk/workflow'

import {
  artDirectionSchema,
  type ArtDirection,
  type DirectedArt,
  type Script,
} from '../../shared/video'
import type { VideoState } from '../pipeline/make-video'
import type { ObjectBrief } from './object-design'
import { asData, revisionNotes, type RunBot } from './stages'

/** The script was locked, yet the art direction was asked for without it. */
export class MissingScriptError extends Error {
  constructor(videoId: string) {
    super(`video ${videoId} reached the art direction without a script`)
    this.name = 'MissingScriptError'
  }
}

/** Where the files of each video are kept: `<dir>/<videoId>/`. */
export const VIDEO_DIR = resolve(process.env.LOOPREEL_VIDEO_DIR ?? '.data/videos')

/** Designs and renders one object, returning its PNG; `makeSceneObject` in the app. */
export type RenderObject = (brief: ObjectBrief, signal?: AbortSignal) => Promise<Buffer>

const ART_TASK = [
  'Direct the art of the video from its locked script. You decide three things.',
  'The film is drawn from a fixed set of elements, so plan only what they can show: words set in type, text being typed, labels, a mouse cursor, a pencil stroke that underlines or circles, a check mark, panels holding screens of the product, and the still of a physical object. There are no people, faces, hands, photos, illustrations or 3D motion: show a person through what they type, read or click.',
  '- "background": "dark" or "light", for the whole film. Dark unless the product and the story are about daylight, paper or calm.',
  '- "shots": exactly one per beat of the script, in the same order.',
  '  - "transition": how the shot comes in: "cut", "fade", "circle", "slide-left" or "slide-up". The first shot cuts in. Cut when the story moves on fast, fade when time passes, circle to open onto the one thing that matters, slide when the next shot continues the last one. Do not use the same one for every shot.',
  '  - "focus": the one thing the viewer\'s eye must land on in the shot, concrete enough to frame.',
  '  - "object": the name of the object the shot shows, when it shows one.',
  '- "objects": the physical things the story is about, such as the device the product runs on, at most two and most videos have none. Software is shown as screens, never as an object. Each has a "name" (lowercase, such as "speaker") and a "subject": what it is and what it must show. Each object is rendered once as one still and every shot that names it shows that same still, so describe it in the one state the story needs, such as its light already on.',
].join('\n')

/** The art director's decisions, sent back with the reason when they do not fit the script. */
function directionFor(script: Script) {
  return artDirectionSchema.refine((direction) => direction.shots.length === script.beats.length, {
    message: `the script has ${script.beats.length} beats; give exactly one shot per beat`,
    path: ['shots'],
  })
}

/**
 * Art director: decides the look and the shots, then has each of its objects designed and
 * rendered once, and keeps its still with the video's files as `object-<name>.png`. A file is written
 * whole or not at all, so a stage that runs again after a crash never reads half a PNG.
 */
export async function directArt(
  deps: { run: RunBot; renderObject: RenderObject; videoDir?: string },
  state: VideoState,
  ctx: Pick<StepContext, 'signal'>,
): Promise<DirectedArt> {
  const { script, request } = state
  if (!script) throw new MissingScriptError(request.videoId)
  const notes = revisionNotes(state, 'approve-storyboard')
  const direction: ArtDirection = await deps.run({
    handle: 'art-director',
    task: ART_TASK,
    message: [
      `Kind of video: ${request.kind}`,
      `Product: ${request.productName}`,
      '## The locked script',
      asData('script', script),
      ...(notes && state.artDirection
        ? [
            '## Your last art direction came back for revision',
            asData('previous-version', state.artDirection),
            'The reviewer asked for this. Address every point:',
            asData('review-notes', notes),
          ]
        : []),
    ].join('\n\n'),
    schema: directionFor(script),
    submitWith: 'submit_art_direction',
    signal: ctx.signal,
  })

  const dir = join(deps.videoDir ?? VIDEO_DIR, request.videoId)
  const objects: DirectedArt['objects'] = []
  for (const object of direction.objects) {
    const png = await deps.renderObject(
      { productName: request.productName, subject: object.subject },
      ctx.signal,
    )
    const file = `object-${object.name}.png`
    await mkdir(dir, { recursive: true })
    await writeFile(join(dir, `${file}.part`), png)
    await rename(join(dir, `${file}.part`), join(dir, file))
    objects.push({ ...object, file })
  }
  return { ...direction, objects }
}
