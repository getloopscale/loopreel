import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

import type { SpendLedger } from 'loopzero-sdk-budget'
import { z } from 'zod'

import {
  objectMaterialSchema,
  objectPartSchema,
  sceneObjectSchema,
  type SceneObject,
} from '../../../shared/scene-object'
import type { ModalClientLike } from 'loopzero-sandbox-modal'

import { renderSceneObject, type SceneObjectRender } from './scene-object'
import type { RunBot } from '../../studio/team/notes'
import { asData } from '../../studio/team/notes'

/** How far from the axis the body of an object may reach and still sit inside the default frame. */
export const FRAME_HALF_WIDTH = 1.7
/** The object's top must land between these heights, in metres, to fill the default frame. */
export const FRAME_TOP = { min: 2.5, max: 3.6 } as const

type Part = z.infer<typeof objectPartSchema>

/** The lowest and highest point of a part, and how far it reaches from the z axis. */
export function extentOf(part: Part): { bottom: number; top: number; reach: number } {
  switch (part.kind) {
    case 'lathe': {
      const heights = part.profile.map(([, z]) => z)
      return {
        bottom: Math.min(...heights),
        top: Math.max(...heights),
        reach: Math.max(...part.profile.map(([r]) => r)),
      }
    }
    case 'cylinder': {
      const [x, y, z] = part.at
      return {
        bottom: z - part.height / 2,
        top: z + part.height / 2,
        reach: Math.hypot(x, y) + part.radius,
      }
    }
    case 'sphere': {
      const [x, y, z] = part.at
      const [sx, sy, sz] = part.scale
      return {
        bottom: z - part.radius * sz,
        top: z + part.radius * sz,
        reach: Math.hypot(x, y) + part.radius * Math.max(sx, sy),
      }
    }
    case 'tube': {
      const heights = part.points.map(([, , z]) => z)
      return {
        bottom: Math.min(...heights) - part.radius,
        top: Math.max(...heights) + part.radius,
        reach: Math.max(...part.points.map(([x, y]) => Math.hypot(x, y))) + part.radius,
      }
    }
  }
}

/**
 * What the art director designs: materials, parts and the floor's colour. The camera, the size of
 * the still and the samples stay LoopReel's, so every object is shot in the same studio, and the
 * object must fill that studio's frame: standing on the floor, its top between 2.5 and 3.6 m and
 * its body within 1.7 m of the axis. A tube may run out of frame, as a cable does.
 */
export const designedObjectSchema = z
  .object({
    materials: z.record(z.string(), objectMaterialSchema),
    parts: z.array(objectPartSchema).min(1).max(40),
    floor: z.tuple([z.number().min(0).max(1), z.number().min(0).max(1), z.number().min(0).max(1)]),
  })
  .superRefine((design, ctx) => {
    const checked = sceneObjectSchema.safeParse(design)
    if (!checked.success) {
      for (const issue of checked.error.issues)
        ctx.addIssue({ code: 'custom', path: issue.path, message: issue.message })
      return
    }
    const extents = design.parts.map(extentOf)
    const bottom = Math.min(...extents.map((e) => e.bottom))
    const top = Math.max(...extents.map((e) => e.top))
    if (bottom < -0.05)
      ctx.addIssue({
        code: 'custom',
        path: ['parts'],
        message: `the object goes ${(-bottom).toFixed(2)} m below the floor`,
      })
    if (top < FRAME_TOP.min || top > FRAME_TOP.max)
      ctx.addIssue({
        code: 'custom',
        path: ['parts'],
        message: `the object's top is at ${top.toFixed(2)} m; scale it so the top is between ${FRAME_TOP.min} and ${FRAME_TOP.max} m`,
      })
    design.parts.forEach((part, i) => {
      if (part.kind === 'tube') return
      const { reach } = extentOf(part)
      if (reach > FRAME_HALF_WIDTH)
        ctx.addIssue({
          code: 'custom',
          path: ['parts', i],
          message: `part ${i} reaches ${reach.toFixed(2)} m from the axis, past the ${FRAME_HALF_WIDTH} m the frame holds`,
        })
    })
  })
export type DesignedObject = z.infer<typeof designedObjectSchema>

/** The lamp of the LoopScale film, shown to the bot as the format. */
const EXAMPLE = readFileSync(
  resolve(process.env.LOOPREEL_ASSETS_DIR ?? 'assets', 'film', 'blender', 'example-lamp.json'),
  'utf8',
)

const DESIGN_TASK = [
  'Design one physical object for a scene of the video, as data that LoopReel renders in Blender. The film shows it as a still; nothing about it moves.',
  '',
  'How the object is built:',
  '- Units are metres, z points up, the floor is z = 0 and the object stands on it, centred on the z axis.',
  '- The studio is fixed: a curved backdrop, four softboxes and a 76 mm camera in front of the object, slightly to its right and above it. Scale the object so its top lands between 2.5 and 3.6 m and its body stays within 1.7 m of the axis. Only a tube, such as a cable, may run out of the frame.',
  '- "lathe": a surface turned around the z axis from a profile of [radius, height] points, bottom to top. Use it for anything round: bases, bodies, shades, bottles, cups. A smooth curve needs 20 to 60 points. "second" gives the profile a second material from a segment on, such as the inside of a shade.',
  '- "cylinder": radius and height, centred at "at", with rounded edges ("bevel").',
  '- "sphere": radius, centred at "at", stretched by "scale".',
  '- "tube": a round tube along a smooth curve through 2 to 24 points.',
  '- "materials": each has a base "color" in linear RGB (0 to 1; a hex colour must be converted to linear, so #C85A3C is about [0.58, 0.10, 0.045]), "roughness", "metallic", "coat" (a clear coat, as on glazed ceramics) and an optional "emission" for something that glows, such as a bulb.',
  '- "floor": the colour of the floor and the backdrop, in linear RGB. Pick one that sets the object off.',
  '',
  'Make it solid and real: materials a product could be made of, proportions a person would recognise, no floating parts. Use the brand colours you are given when there are any.',
  '',
  'This lamp shows the format. Design your own object; do not copy it:',
  EXAMPLE,
].join('\n')

export type ObjectBrief = {
  productName: string
  /** What the object is and what it must show, as the art direction asks for it. */
  subject: string
  /** Brand colours or materials to use, when the product has them. */
  look?: string
  /** The last design and what the review asked to change, when this is a revision. */
  revision?: { previous: DesignedObject; notes: string }
}

/** The art director designs the object for `brief`; a design the schema refuses goes back to it. */
export async function designObject(
  brief: ObjectBrief,
  { run, signal }: { run: RunBot; signal?: AbortSignal },
): Promise<DesignedObject> {
  const message = [
    `Product: ${brief.productName}`,
    '## The object to design',
    asData('subject', brief.subject),
    ...(brief.look ? ['## The look', asData('look', brief.look)] : []),
    ...(brief.revision
      ? [
          '## Your last design came back for revision',
          asData('previous-design', brief.revision.previous),
          'Address every point of the review:',
          asData('review-notes', brief.revision.notes),
        ]
      : []),
  ].join('\n\n')
  return run({
    handle: 'art-director',
    task: DESIGN_TASK,
    message,
    schema: designedObjectSchema,
    submitWith: 'submit_scene_object',
    ...(signal ? { signal } : {}),
  })
}

/** Designs the object and renders it on Modal, under Modal's monthly cap. */
export async function makeSceneObject(
  brief: ObjectBrief,
  deps: { run: RunBot; client: ModalClientLike; ledger: SpendLedger; signal?: AbortSignal },
): Promise<{ design: DesignedObject; object: SceneObject; render: SceneObjectRender }> {
  const design = await designObject(brief, deps)
  const object = sceneObjectSchema.parse(design)
  const render = await renderSceneObject(object, {
    client: deps.client,
    ledger: deps.ledger,
    tags: { product: brief.productName },
    ...(deps.signal ? { signal: deps.signal } : {}),
  })
  return { design, object, render }
}
