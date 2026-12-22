import { z } from 'zod'

/**
 * What a chapter shows, as data. The bots that compose a film pick primitives and their numbers;
 * they never write markup or script, so nothing they say can run in the renderer. Positions and
 * sizes are in the design frame of the film's ratio (1920 x 1080 for 16:9) and times are seconds
 * from the start of the chapter, so a chapter can move without its scene changing.
 */

export const RATIOS = ['16:9', '9:16', '1:1'] as const
export const ratioSchema = z.enum(RATIOS)
export type Ratio = z.infer<typeof ratioSchema>

/** The design frame of each ratio. The renderer scales it to the output size at the end. */
export const DESIGN_FRAME: Record<Ratio, { width: number; height: number }> = {
  '16:9': { width: 1920, height: 1080 },
  '9:16': { width: 1080, height: 1920 },
  '1:1': { width: 1080, height: 1080 },
}

/** Colours by role, from the brand; a scene never names a hex value. */
export const COLOR_ROLES = ['ink', 'muted', 'accent', 'surface', 'raised', 'outline'] as const
export const colorRoleSchema = z.enum(COLOR_ROLES)
export type ColorRole = z.infer<typeof colorRoleSchema>

const coordinate = z.number().finite().min(-2000).max(4000)
const size = z.number().finite().positive().max(4000)
const at = z.number().finite().min(-0.24).max(300)
const duration = z.number().finite().positive().max(60)

const textBase = {
  text: z.string().trim().min(1).max(160),
  x: coordinate,
  y: coordinate,
  size: z.number().min(10).max(240),
  /** `serif` is for words that stand alone, such as a title card; screens and labels are `sans`. */
  font: z.enum(['sans', 'mono', 'serif']).default('sans'),
  weight: z.union([z.literal(400), z.literal(500), z.literal(600)]).default(400),
  color: colorRoleSchema.default('ink'),
  align: z.enum(['start', 'center', 'end']).default('start'),
  /** The widest the line may be; a longer one is narrowed to fit, and a gate flags a big squeeze. */
  maxWidth: size.optional(),
}

/** Every primitive comes in at `at` and may leave at `leave`, fading out in 0.3 s. */
const timing = { at, leave: at.optional() }

/** A line that comes in word by word, each word rising out of a mask. */
const wordsSchema = z.object({ kind: z.literal('words'), ...textBase, ...timing })
/** A line typed out over `duration`, with a caret. */
const typingSchema = z.object({ kind: z.literal('typing'), ...textBase, ...timing, duration })
/** A still line that rises in. */
const labelSchema = z.object({ kind: z.literal('label'), ...textBase, ...timing })

const point = z.object({ x: coordinate, y: coordinate })

/** The pointer travels in an arc and presses at `clickAt`, when given. */
const cursorSchema = z.object({
  kind: z.literal('cursor'),
  from: point,
  to: point,
  ...timing,
  duration,
  clickAt: at.optional(),
})

/** A hand-drawn underline drawn from left to right. */
const pencilSchema = z.object({
  kind: z.literal('pencil'),
  x: coordinate,
  y: coordinate,
  width: size,
  color: colorRoleSchema.default('accent'),
  ...timing,
})

/** A tick in a circle: the circle grows, then the tick is drawn. */
const checkSchema = z.object({
  kind: z.literal('check'),
  x: coordinate,
  y: coordinate,
  size: z.number().min(12).max(200).default(42),
  ...timing,
})

/** How a field of a built screen sets its text, in film px, measured when the screen was drawn. */
export const fieldStyleSchema = z.object({
  background: z.string(),
  color: z.string(),
  fontFamily: z.string(),
  fontSize: z.number().positive(),
  fontWeight: z.number(),
  lineHeight: z.number().positive(),
  paddingX: z.number().min(0),
  paddingY: z.number().min(0),
})
export type FieldStyle = z.infer<typeof fieldStyleSchema>

/**
 * A text field of a placed screen edited on camera: its text is selected for `selectFor` seconds,
 * then `text` is typed in its place over `duration`, in the field's own type and colours, and the
 * caret stays after the last character. The engine fills `box` and `style` from the screen.
 */
const editSchema = z.object({
  kind: z.literal('edit'),
  field: z.string().min(1),
  text: textBase.text,
  selectFor: z.number().min(0).max(2).default(0.6),
  duration,
  box: z.object({ x: coordinate, y: coordinate, width: size, height: size }).optional(),
  style: fieldStyleSchema.optional(),
  ...timing,
})

/** A raised panel that rises into place, under the primitives that sit on it. */
const panelSchema = z.object({
  kind: z.literal('panel'),
  x: coordinate,
  y: coordinate,
  width: size,
  height: size,
  radius: z.number().min(0).max(120).default(32),
  ...timing,
})

/** A file of the film: a rebuilt screen or the still of a scene object. */
export const assetNameSchema = z
  .string()
  .regex(/^[a-z0-9][a-z0-9-]{0,62}\.(png|jpg|jpeg|webp)$/, 'an asset is a plain file name')

const framing = z.object({
  /** 1 shows the whole image; 2 shows half its width. */
  zoom: z.number().min(1).max(4).default(1),
  /** The point of the image kept at the centre of the box, from 0 to 1. */
  focusX: z.number().min(0).max(1).default(0.5),
  focusY: z.number().min(0).max(1).default(0.5),
})

/** An image in a box, reframed from one framing to another while the chapter plays. */
const imageSchema = z.object({
  kind: z.literal('image'),
  asset: assetNameSchema,
  x: coordinate,
  y: coordinate,
  width: size,
  height: size,
  radius: z.number().min(0).max(120).default(24),
  /**
   * The window a screen sits in: a browser, a desktop app or a terminal, its bar drawn above the
   * box so the screen and its named elements stay where they are. "none" shows the still alone.
   */
  chrome: z.enum(['none', 'browser', 'app', 'terminal']).default('none'),
  /** What the window's bar shows: the address in a browser, the name of the app or the shell. */
  title: z
    .string()
    .trim()
    .max(80)
    .regex(/^[^\r\n]*$/)
    .optional(),
  from: framing.default({ zoom: 1, focusX: 0.5, focusY: 0.5 }),
  to: framing.optional(),
  ...timing,
})

/**
 * A list of a placed screen scrolled on camera: from `at`, over `duration`, its rows move up until
 * the row named `to` sits near the top of the list, while the rest of the screen holds still. The
 * engine fills `box`, `file`, `contentHeight` and `offset` from the screen.
 */
const scrollSchema = z.object({
  kind: z.literal('scroll'),
  list: z.string().min(1),
  to: z.string().min(1),
  duration: z.number().min(0.4).max(3),
  box: z.object({ x: coordinate, y: coordinate, width: size, height: size }).optional(),
  file: assetNameSchema.optional(),
  contentHeight: size.optional(),
  offset: z.number().min(0).max(8000).optional(),
  ...timing,
})

export const primitiveSchema = z.discriminatedUnion('kind', [
  wordsSchema,
  typingSchema,
  labelSchema,
  cursorSchema,
  pencilSchema,
  checkSchema,
  panelSchema,
  imageSchema,
  editSchema,
  scrollSchema,
])
export type Primitive = z.infer<typeof primitiveSchema>

/**
 * A move of the camera over the whole scene: in `duration` seconds from `at`, it comes to `zoom`
 * centred on the point (`x`, `y`) of the design frame, and stays there. Everything in the scene
 * moves with it, so what is laid over a screen stays on its element. The edges of the frame never
 * show past the scene: the centre is held in as far as the zoom needs.
 */
export const cameraMoveSchema = z.object({
  at,
  duration: z.number().finite().min(0.3).max(8),
  zoom: z.number().min(1).max(2.5),
  x: coordinate,
  y: coordinate,
  /**
   * The named screen elements the shot must show whole. When given, the engine works out `zoom`,
   * `x` and `y` from where those elements land in each language, so a close-up never cuts them.
   */
  frame: z.array(z.string().min(1)).min(1).max(6).optional(),
  /** How close a framed shot comes: the engine zooms in this far, or less if the elements need it. */
  shot: z.enum(['medium', 'close', 'detail']).optional(),
})
export type CameraMove = z.infer<typeof cameraMoveSchema>

export const sceneSchema = z.object({
  background: z.enum(['dark', 'light']).default('dark'),
  /** Starts wide (zoom 1); moves run in order and may not overlap. */
  camera: z
    .array(cameraMoveSchema)
    .max(4)
    .refine(
      (moves) =>
        moves.every(
          (m, i) => i === 0 || m.at >= (moves[i - 1]?.at ?? 0) + (moves[i - 1]?.duration ?? 0),
        ),
      {
        message: 'camera moves run in order, each after the one before has ended',
      },
    )
    .optional(),
  /** Drawn in order: a later primitive sits on top of an earlier one. */
  primitives: z.array(primitiveSchema).max(60),
})
export type Scene = z.infer<typeof sceneSchema>
