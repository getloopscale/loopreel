import { join } from 'node:path'

import type { StepContext } from 'loopzero-sdk/workflow'

import {
  artDirectionSchema,
  type ArtDirection,
  type DirectedArt,
  type Script,
} from '../../shared/video'
import type { VideoState } from '../pipeline/make-video'
import { videoDirOf, writeWhole } from '../video-files'
import type { ObjectBrief } from './object-design'
import { asData, revisionNotes, type RunBot } from './stages'

/** A stage that works from the locked script ran without one: the steps ran out of order. */
export class MissingScriptError extends Error {
  constructor(videoId: string, stage = 'art direction') {
    super(`video ${videoId} reached the ${stage} without a script`)
    this.name = 'MissingScriptError'
  }
}

/** Designs and renders one object, returning its PNG; `makeSceneObject` in the app. */
export type RenderObject = (brief: ObjectBrief, signal?: AbortSignal) => Promise<Buffer>

const ART_TASK = [
  'Direct the art of the video from its locked script. You decide five things.',
  'The film is drawn from a fixed set of elements, so plan only what they can show: words set in type, text being typed, labels, a mouse cursor, a pencil stroke that underlines or circles, a check mark, panels holding screens of the product, and the still of a physical object. There are no people, faces, hands, photos, illustrations or 3D motion: show a person through what they type, read or click.',
  'Design the decisive picture first: the frame where the promise becomes visible. Find the smallest visible difference that proves it (three file names changing while their numbers stay put, an empty slot becoming a booked meeting), show that place before the action, and frame it the same way after, so the change reads without a caption. Every other shot leads to that picture or follows from it.',
  "The look: the product's own colours on a quiet stage, the product's screen as the subject, short lines of type, nothing in the frame that does not help the viewer follow the case. A frame is about the product doing the work or about one line of words, never both crowded together, and never a small line lost in an empty frame. Vary the framing the way an editor does: a wide view to know where we are, a working view of what the person does, a close view of the one control, phrase or value that matters, and the matched before and after.",
  '- "background": "dark" or "light", for the whole film. Dark unless the product\'s own interface is light or the story is about daylight, paper or calm; the decisive detail must stand out on it.',
  '- "brand": the look of this product, read from the request: "accent", the one colour that marks what changes, as a hex value (the product\'s own brand colour when the request names or implies one; otherwise one that fits the product and its audience, never a default green); "tint", optional, a hex value the stage leans toward, such as a warm cream or a soft lavender, for a film that should feel warm or calm; "texture", the stage behind every shot: "plain", "grain", "paper", "waves" or "grid". A textured light stage, like paper or soft waves, reads as crafted and calm; keep the texture quiet so the screens stay the subject. The film keeps the accent readable on the background by itself.',
  '- "shots": exactly one per entry of the script, in the same order.',
  '  - "transition": how the shot comes in: "cut", "fade", "circle", "slide-left" or "slide-up". The first shot cuts in. Cut is the default, and a film of only cuts is fine: cut on a change of framing, keeping a shared landmark (the same panel, the same item) in place across the cut. Slide only for real navigation in that direction, fade when time passes, "circle" at most once, to open onto the decisive picture.',
  '  - "focus": the framing, the dominant element, its state and the landmark it shares with the shot before, concrete enough to draw: "Close view of three file names; the new prefixes line up on the left; the numbers stay in the same column." Never an abstract idea ("ease of use"). It describes the picture only: never a note to a reviewer, a production step or a check to run.',
  '  - "object": the name of the object the shot shows, when it shows one.',
  '  - "hold": optional, seconds (0 to 4) the picture stays after its line. The film is as long as its voice plus these holds, and the engine stretches the holds you mark until the film reaches the brief\'s length. Mark the shots where the product is working and the viewer needs time to read the result; leave words-alone shots and the end card at 0.',
  '- "music": the score under the whole film, as one prompt for a music model. Instrumental. Name the genre, the tempo in BPM, three or four instruments, and the arc in time: a sparse open, a lift as the decisive picture lands, a clean resolved end on the last shot, no fade into silence. It plays under a voice, so no lead melody in the speech range and nothing busy. Never name an artist, a song or a label. Write it for this product and audience, not a stock "corporate" bed.',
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
      ...(state.brief ? [`Length of the film in the brief: ${state.brief.durationSeconds} s`] : []),
      '## The request as written',
      asData('request', request.brief),
      '## The locked script',
      asData('script', script),
      ...(notes && state.artDirection
        ? [
            '## Your last art direction came back for revision',
            asData('previous-version', state.artDirection),
            'The reviewer asked for this. Address every point the art direction controls. Points about other work, such as building product screens, confirming facts or rendering again, are not yours: leave them out of your answer and still submit.',
            asData('review-notes', notes),
          ]
        : []),
    ].join('\n\n'),
    schema: directionFor(script),
    submitWith: 'submit_art_direction',
    signal: ctx.signal,
  })

  const dir = videoDirOf(request.videoId, deps.videoDir)
  const objects: DirectedArt['objects'] = []
  for (const object of direction.objects) {
    const png = await deps.renderObject(
      { productName: request.productName, subject: object.subject },
      ctx.signal,
    )
    const file = `object-${object.name}.png`
    await writeWhole(join(dir, file), png)
    objects.push({ ...object, file })
  }
  return { ...direction, objects }
}
