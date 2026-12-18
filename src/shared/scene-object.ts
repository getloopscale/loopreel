import { z } from 'zod'

/**
 * A physical object for a scene, such as the product of a story, described as data and rendered
 * once in Blender to a still. The film never animates it in 3D: a scene shows the still with the
 * `image` primitive and the camera reframes it. The bot that designs the object fills this in; the
 * Python that builds it in Blender is LoopReel's own and reads only these numbers.
 *
 * Units are Blender metres, z up; the default camera frames an object about 3.5 m tall standing on
 * the floor at the origin, as the lamp of the LoopScale film does.
 */

const unit = z.number().min(0).max(1)
const linearRgb = z.tuple([unit, unit, unit])
const coordinate = z.number().finite().min(-30).max(30)
const point3 = z.tuple([coordinate, coordinate, coordinate])
const length = z.number().finite().positive().max(10)

export const materialNameSchema = z.string().regex(/^[a-z][a-z0-9-]{0,30}$/)

export const objectMaterialSchema = z.object({
  /** Base colour in linear RGB, as Blender takes it. */
  color: linearRgb,
  roughness: unit.default(0.4),
  metallic: unit.default(0),
  /** A clear coat over the base, as on glazed ceramics. */
  coat: unit.default(0),
  emission: z.object({ color: linearRgb, strength: z.number().min(0).max(20) }).optional(),
})

/** A surface turned around the z axis from a profile of (radius, height) points. */
const latheSchema = z.object({
  kind: z.literal('lathe'),
  profile: z
    .array(z.tuple([z.number().min(0).max(10), z.number().min(-5).max(20)]))
    .min(2)
    .max(300),
  material: materialNameSchema,
  /** A second material from this profile segment on, such as the inside of a shade. */
  second: z
    .object({ material: materialNameSchema, fromSegment: z.number().int().min(1) })
    .optional(),
})

/** A cylinder standing on z, centred at `at`, with rounded edges. */
const cylinderSchema = z.object({
  kind: z.literal('cylinder'),
  radius: length,
  height: length,
  at: point3,
  bevel: z.number().min(0).max(0.5).default(0.015),
  material: materialNameSchema,
})

const sphereSchema = z.object({
  kind: z.literal('sphere'),
  radius: length,
  at: point3,
  scale: point3.default([1, 1, 1]),
  material: materialNameSchema,
})

/** A round tube along a smooth curve through `points`, such as a cable. */
const tubeSchema = z.object({
  kind: z.literal('tube'),
  points: z.array(point3).min(2).max(24),
  radius: z.number().positive().max(1),
  material: materialNameSchema,
})

export const objectPartSchema = z.discriminatedUnion('kind', [
  latheSchema,
  cylinderSchema,
  sphereSchema,
  tubeSchema,
])

export const sceneObjectSchema = z
  .object({
    materials: z.record(materialNameSchema, objectMaterialSchema),
    parts: z.array(objectPartSchema).min(1).max(40),
    /** The colour of the floor and the curved backdrop behind the object. */
    floor: linearRgb.default([0.66, 0.574, 0.47]),
    camera: z
      .object({
        lens: z.number().min(24).max(200).default(76),
        position: point3.default([3.1, -10, 3.76]),
        target: point3.default([0, 0, 1.62]),
      })
      .default({ lens: 76, position: [3.1, -10, 3.76], target: [0, 0, 1.62] }),
    width: z.number().int().min(256).max(2400).default(1100),
    height: z.number().int().min(256).max(2400).default(1240),
    samples: z.number().int().min(16).max(256).default(114),
  })
  .superRefine((object, ctx) => {
    const named = new Set(Object.keys(object.materials))
    if (named.size === 0)
      ctx.addIssue({ code: 'custom', path: ['materials'], message: 'no materials' })
    if (named.size > 12)
      ctx.addIssue({ code: 'custom', path: ['materials'], message: 'at most 12 materials' })
    object.parts.forEach((part, i) => {
      const used = [
        part.material,
        ...(part.kind === 'lathe' && part.second ? [part.second.material] : []),
      ]
      for (const name of used)
        if (!named.has(name))
          ctx.addIssue({
            code: 'custom',
            path: ['parts', i, 'material'],
            message: `part ${i} uses material "${name}", which is not defined`,
          })
      if (
        part.kind === 'lathe' &&
        part.second &&
        part.second.fromSegment >= part.profile.length - 1
      )
        ctx.addIssue({
          code: 'custom',
          path: ['parts', i, 'second', 'fromSegment'],
          message: `part ${i} has ${part.profile.length - 1} segments`,
        })
    })
  })
export type SceneObject = z.infer<typeof sceneObjectSchema>
