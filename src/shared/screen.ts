import { z } from 'zod'
import { fieldStyleSchema } from './scene'

/**
 * A screen of the product as the screen builder writes it: markup and styles only, rebuilt with
 * made-up data. It is drawn to a PNG in a page that runs no script and reaches no network, and only
 * that PNG enters the film, so nothing a bot writes runs in the renderer.
 */
export const screenNameSchema = z
  .string()
  .regex(/^[a-z][a-z0-9-]{0,40}$/, 'a screen name is lowercase words joined by hyphens')

/** What markup a screen may not carry: script, handlers, frames, links out and remote files. */
const FORBIDDEN = [
  /<\s*script/i,
  /<\s*(iframe|object|embed|link|meta|base|img|video|audio|form)\b/i,
  /\son[a-z]+\s*=/i,
  /javascript:/i,
  /url\(\s*['"]?\s*(?!data:)/i,
  /@import/i,
]

const PLACEHOLDER = /\{\{([a-z][a-z0-9-]{0,40})\}\}/g

/** The keys of the texts a screen's markup leaves to be filled, in order of first use. */
export const placeholdersOf = (html: string): string[] => [
  ...new Set([...html.matchAll(PLACEHOLDER)].map((m) => m[1] ?? '')),
]

const screenText = z.object({
  'en-US': z.string().trim().min(1).max(200),
  'pt-BR': z.string().trim().min(1).max(200),
})

export const screenSpecSchema = z
  .object({
    name: screenNameSchema,
    purpose: z.enum(['product', 'card']),
    /** What the screen shows and in which state, such as "the review queue with one draft approved". */
    shows: z.string().trim().min(1).max(300),
    /**
     * The body of the page with its own `<style>`. Every visible word is a `{{key}}` filled from
     * `texts` in each language; elements a scene points at carry `data-name`. It fills the box it
     * is given, which is the safe area of the film.
     */
    html: z
      .string()
      .min(1)
      .max(40_000)
      .refine((html) => !FORBIDDEN.some((rule) => rule.test(html)), {
        message:
          'a screen is markup and inline styles only: no script, event handlers, frames, links, images or remote url()',
      })
      .refine((html) => /data-name\s*=/.test(html), {
        message: 'name the elements a scene points at with data-name',
      }),
    texts: z.record(z.string(), screenText),
  })
  .superRefine(({ html, texts }, ctx) => {
    const used = placeholdersOf(html)
    const missing = used.filter((key) => !(key in texts))
    if (missing.length > 0)
      ctx.addIssue({
        code: 'custom',
        path: ['texts'],
        message: `the markup uses {{${missing.join('}}, {{')}}} with no text for it`,
      })
    const unused = Object.keys(texts).filter((key) => !used.includes(key))
    if (unused.length > 0)
      ctx.addIssue({
        code: 'custom',
        path: ['texts'],
        message: `texts ${unused.join(', ')} are not used in the markup`,
      })
  })
export type ScreenSpec = z.infer<typeof screenSpecSchema>

const escapeHtml = (text: string) => text.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`)

/** The markup of a screen with its texts in one language, escaped. */
export const fillScreen = (spec: ScreenSpec, language: 'en-US' | 'pt-BR'): string =>
  spec.html.replace(PLACEHOLDER, (_, key: string) => escapeHtml(spec.texts[key]?.[language] ?? ''))

/** The still of a screen in one language: `screen-<name>.png`, `screen-<name>--pt-br.png`. */
export const screenFileOf = (
  name: string,
  language: 'en-US' | 'pt-BR',
  purpose: ScreenSpec['purpose'] = 'product',
) => `${purpose === 'card' ? 'card' : 'screen'}-${name}${language === 'pt-BR' ? '--pt-br' : ''}.png`

/**
 * The still of everything a scrolling list of a screen holds, above and below its fold: the
 * screen's still for `language` with `--scroll-<element>` before its extension.
 */
export const scrollFileOf = (screen: string, element: string, language: 'en-US' | 'pt-BR') =>
  screenFileOf(screen, language).replace(/\.png$/, `--scroll-${element}.png`)

/** A list of a screen that scrolls: how tall its content is, in film px, in each language. */
export const scrollSchema = z.object({
  contentHeight: z.number().positive(),
  portugueseContentHeight: z.number().positive().optional(),
})

/** A box in the film's design frame, where the element sits when the screen fills the safe area. */
export const boxSchema = z.object({
  x: z.number(),
  y: z.number(),
  width: z.number(),
  height: z.number(),
})
export type Box = z.infer<typeof boxSchema>

/** A screen drawn to a still, with where its named elements land in the film. */
export const builtScreenSchema = z.object({
  name: screenNameSchema,
  shows: z.string(),
  /** The English still, relative to the video's files; `screenFileOf` names the other language. */
  file: z.string(),
  /** The box the still fills when placed as built: the safe area of the film. */
  box: boxSchema,
  elements: z.record(z.string(), boxSchema),
  /**
   * Where the named elements land in the Portuguese still, which the Portuguese film aims at.
   * Absent in a video built before it was kept: that film aims at the English boxes.
   */
  portugueseElements: z.record(z.string(), boxSchema).optional(),
  /** How each named element sets its text, for an edit typed into it; absent in older videos. */
  styles: z.record(z.string(), fieldStyleSchema).optional(),
  /** The lists of the screen that scroll, by element name; absent when none does. */
  scrolls: z.record(z.string(), scrollSchema).optional(),
  /** The words on the screen in each language: the one source for any text that repeats them. */
  texts: z.record(z.string(), screenText).default({}),
})
export type BuiltScreen = z.infer<typeof builtScreenSchema>

export const builtScreensSchema = z.object({
  stage: z.literal('screens'),
  built: z.literal(true),
  screens: z.array(builtScreenSchema),
})
export type BuiltScreens = z.infer<typeof builtScreensSchema>

/** The asset a scene of `language` shows in place of an English screen still; others stay. */
export function localizedAsset(asset: string, language: 'en-US' | 'pt-BR'): string {
  const screen = /^(screen|card)-([a-z][a-z0-9-]*?)\.png$/.exec(asset)
  return screen && !asset.endsWith('--pt-br.png')
    ? screenFileOf(screen[2], language, screen[1] === 'card' ? 'card' : 'product')
    : asset
}

/** Whitespace and case do not make two texts different words. */
const normal = (text: string) => text.replace(/\s+/g, ' ').trim().toLowerCase()

/** A text shorter than this is too common ("Total", "Approve") to tie to one place on a screen. */
const QUOTE_MIN_CHARS = 12

/**
 * When an English text repeats words that a screen shows, the screen's Portuguese for those words,
 * or `undefined` when it repeats none. A whole match gives the whole Portuguese text; a piece of a
 * longer text gives that text, for the translation to take its piece from.
 */
export function screenQuoteOf(
  english: string,
  texts: readonly { 'en-US': string; 'pt-BR': string }[],
): { whole: boolean; portuguese: string } | undefined {
  const words = normal(english)
  if (words.length < QUOTE_MIN_CHARS) return undefined
  for (const text of texts) {
    if (normal(text['en-US']) === words) return { whole: true, portuguese: text['pt-BR'] }
  }
  for (const text of texts) {
    if (normal(text['en-US']).includes(words)) return { whole: false, portuguese: text['pt-BR'] }
  }
  return undefined
}

/** Whether `portuguese` keeps to the screen's words: the same text, or a piece of it. */
export const keepsScreenWords = (
  portuguese: string,
  quote: { whole: boolean; portuguese: string },
) =>
  quote.whole
    ? normal(portuguese) === normal(quote.portuguese)
    : normal(quote.portuguese).includes(normal(portuguese))
