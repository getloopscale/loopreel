/**
 * Draws a product screen the screen builder wrote to a PNG, in a page that runs no script and
 * reaches no network, and reports where its named elements land in the film.
 */
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

import puppeteer, { type Page } from 'puppeteer-core'
import { z } from 'zod'

import { DESIGN_FRAME, type FieldStyle, type Ratio } from '../../../shared/scene'
import { boxSchema, type Box } from '../../../shared/screen'
import { DEFAULT_BRAND, paletteOf, type Brand } from '../../../shared/brand'
import { chromeBarOf } from './compose'
import { CHROME } from '@loopreel/render'

import { FONT_FILES, FONTS_DIR, RenderError } from './render'

/** Text on a screen smaller than this, in css px, reads as noise even with the camera in close. */
export const SCREEN_MIN_TEXT_PX = 12

/**
 * How a screen is laid out, in css px, and how wide its window is in the film. A wide film shows a
 * desktop app and a vertical one a phone app, each as dense as the real product; the camera moves in
 * when the film needs a detail read.
 */
const SCREEN_FRAMES: Record<Ratio, { layout: { width: number; height: number }; width: number }> = {
  '16:9': { layout: { width: 1280, height: 640 }, width: 1480 },
  '9:16': { layout: { width: 390, height: 650 }, width: 900 },
  '1:1': { layout: { width: 800, height: 600 }, width: 840 },
}

/** The box a screen is laid out in, in css px. */
export const screenLayoutOf = (ratio: Ratio) => SCREEN_FRAMES[ratio].layout

/**
 * The box a screen fills in the film: its window, with the bar above the box, centred in the frame,
 * so the stage shows around it and the screen keeps the shape it was laid out in.
 */
export function screenBoxOf(ratio: Ratio): Box {
  const frame = DESIGN_FRAME[ratio]
  const { layout, width } = SCREEN_FRAMES[ratio]
  const height = Math.round((width * layout.height) / layout.width)
  const bar = chromeBarOf(width)
  const top = Math.round((frame.height - height - bar) / 2)
  return { x: Math.round((frame.width - width) / 2), y: top + bar, width, height }
}

const FAMILIES = ['Hanken Grotesk', 'JetBrains Mono', 'Source Serif 4']

/** The page around a screen: no script, no network, the brand fonts and colours as variables. */
export function screenPage(
  html: string,
  box: { width: number; height: number },
  background: 'dark' | 'light',
  brand: Brand = DEFAULT_BRAND,
): string {
  const fonts = FONT_FILES.map(
    (file, i) =>
      `@font-face { font-family: '${FAMILIES[i]}'; src: url('${pathToFileURL(join(FONTS_DIR, file)).href}') format('woff2'); font-weight: 100 900; }`,
  ).join('\n')
  const colors = Object.entries(paletteOf(brand)[background])
    .map(([role, hex]) => `--${role}: ${hex};`)
    .join(' ')
  return `<!DOCTYPE html>
<html><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; font-src file: data:; img-src data:">
<style>
${fonts}
:root { ${colors} --sans: 'Hanken Grotesk', sans-serif; --mono: 'JetBrains Mono', monospace; --serif: 'Source Serif 4', serif; }
* { box-sizing: border-box; }
html, body { margin: 0; width: ${box.width}px; height: ${box.height}px; overflow: hidden; }
body { font-family: var(--sans); color: var(--ink); background: var(--surface); -webkit-font-smoothing: antialiased; }
</style></head>
<body>${html}</body></html>`
}

const measuredSchema = z.object({
  overflow: z.object({ width: z.number(), height: z.number() }),
  elements: z.array(
    z.object({
      name: z.string(),
      box: boxSchema,
      style: z.object({
        background: z.string(),
        color: z.string(),
        fontFamily: z.string(),
        fontSize: z.number(),
        fontWeight: z.number(),
        lineHeight: z.number(),
        paddingX: z.number(),
        paddingY: z.number(),
      }),
    }),
  ),
  small: z.array(z.object({ text: z.string(), size: z.number() })),
})

/** A drawn screen: where its named elements land in the film, and what is wrong with it. */
export type DrawnScreen = {
  elements: Record<string, Box>
  /**
   * The lists marked `data-scroll`, by element name: the still of all their rows, written next to
   * the screen's still, and how tall that content is in film px.
   */
  scrolls?: Record<string, { file: string; contentHeight: number }>
  /** How each named element sets its text, in film px. */
  styles: Record<string, FieldStyle>
  problems: string[]
}

/** A list element name that can be part of a file name. */
const SCROLL_NAME = /^[a-z][a-z0-9-]{0,24}$/

/**
 * Draws, for each list marked `data-scroll` on the page, all its rows at their own width: the
 * list is let out to the height of its content and drawn alone, next to `output`.
 */
async function drawScrolls(
  page: Page,
  output: string,
  scale: number,
): Promise<Record<string, { file: string; contentHeight: number }> | undefined> {
  const names = z
    .array(z.string())
    .parse(
      await page.evaluate(() =>
        Array.from(document.querySelectorAll<HTMLElement>('[data-scroll][data-name]')).map(
          (el) => el.dataset.name ?? '',
        ),
      ),
    )
    .filter((name) => SCROLL_NAME.test(name))
  if (names.length === 0) return undefined
  const found: Record<string, { file: string; contentHeight: number }> = {}
  for (const name of names) {
    const rect = z
      .object({ x: z.number(), y: z.number(), width: z.number(), height: z.number() })
      .parse(
        await page.evaluate((wanted) => {
          const el = document.querySelector<HTMLElement>(`[data-scroll][data-name="${wanted}"]`)
          if (!el) return { x: 0, y: 0, width: 0, height: 0 }
          const tall = el.scrollHeight
          el.style.height = `${tall}px`
          el.style.maxHeight = 'none'
          el.style.overflow = 'visible'
          // Every box around the list clips at the screen's height; let them all out, so the rows
          // below the fold are laid out and painted too.
          for (let up = el.parentElement; up; up = up.parentElement) {
            up.style.overflow = 'visible'
            up.style.maxHeight = 'none'
            if (up === document.body || up === document.documentElement) up.style.height = 'auto'
          }
          const r = el.getBoundingClientRect()
          return { x: r.x, y: r.y, width: r.width, height: tall }
        }, name),
      )
    if (rect.width < 1 || rect.height < 1) continue
    const file = output.replace(/\.png$/, `--scroll-${name}.png`)
    await page.screenshot({ path: file, type: 'png', clip: rect, captureBeyondViewport: true })
    found[name] = { file, contentHeight: Math.round(rect.height * scale) }
  }
  return found
}

/**
 * Draws the markup of a screen, its texts filled, laid out at {@link screenLayoutOf} and drawn to
 * `output` at twice the film's scale so a camera can move into it, and measures it: elements named
 * with `data-name` placed in the film, content that spills out of the box, text too small to read.
 */
export async function drawScreen(
  screen: { name: string; html: string },
  ratio: Ratio,
  background: 'dark' | 'light',
  output: string,
  brand: Brand = DEFAULT_BRAND,
): Promise<DrawnScreen> {
  const box = screenBoxOf(ratio)
  const layout = screenLayoutOf(ratio)
  const browser = await puppeteer.launch({
    executablePath: CHROME,
    args: ['--no-sandbox', '--disable-dev-shm-usage'],
    timeout: 120_000,
  })
  try {
    const page = await browser.newPage()
    await page.setJavaScriptEnabled(false)
    await page.setRequestInterception(true)
    page.on('request', (request) => {
      const url = request.url()
      if (url.startsWith('data:') || url === 'about:blank' || url.startsWith('file:'))
        void request.continue()
      else void request.abort()
    })
    await page.setViewport({
      width: layout.width,
      height: layout.height,
      deviceScaleFactor: (2 * box.width) / layout.width,
    })
    await page.setContent(screenPage(screen.html, layout, background, brand), {
      waitUntil: 'load',
      timeout: 30_000,
    })
    await page.evaluate(() => document.fonts.ready.then(() => undefined))
    const measured = measuredSchema.parse(
      await page.evaluate((min) => {
        const elements = Array.from(document.querySelectorAll<HTMLElement>('[data-name]')).map(
          (el) => {
            const r = el.getBoundingClientRect()
            const style = getComputedStyle(el)
            // The colour behind the text: the first ancestor that paints one.
            let background = 'rgba(0, 0, 0, 0)'
            for (let at: HTMLElement | null = el; at; at = at.parentElement) {
              const paint = getComputedStyle(at).backgroundColor
              if (paint !== 'rgba(0, 0, 0, 0)' && paint !== 'transparent') {
                background = paint
                break
              }
            }
            const size = parseFloat(style.fontSize)
            const line = parseFloat(style.lineHeight)
            return {
              name: el.dataset.name ?? '',
              box: { x: r.x, y: r.y, width: r.width, height: r.height },
              style: {
                background,
                color: style.color,
                fontFamily: style.fontFamily,
                fontSize: size,
                fontWeight: Number(style.fontWeight) || 400,
                lineHeight: Number.isFinite(line) ? line : size * 1.2,
                paddingX: parseFloat(style.paddingLeft) || 0,
                paddingY: parseFloat(style.paddingTop) || 0,
              },
            }
          },
        )
        const small: { text: string; size: number }[] = []
        const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT)
        for (let node = walker.nextNode(); node; node = walker.nextNode()) {
          const text = (node.textContent ?? '').trim()
          const parent = node.parentElement
          if (!text || !parent) continue
          const style = getComputedStyle(parent)
          const size = parseFloat(style.fontSize)
          if (style.visibility !== 'hidden' && style.display !== 'none' && size < min)
            small.push({ text: text.slice(0, 40), size })
        }
        return {
          overflow: {
            width: document.body.scrollWidth,
            height: document.body.scrollHeight,
          },
          elements,
          small,
        }
      }, SCREEN_MIN_TEXT_PX),
    )
    await page.screenshot({ path: output, type: 'png' })
    const scrolls = await drawScrolls(page, output, box.width / layout.width)

    const problems: string[] = []
    if (measured.overflow.width > layout.width + 1 || measured.overflow.height > layout.height + 1)
      problems.push(
        `the content spills out of its ${layout.width} x ${layout.height} box (it needs ${measured.overflow.width} x ${measured.overflow.height}); show less or set it smaller`,
      )
    for (const { text, size } of measured.small.slice(0, 5))
      problems.push(
        `"${text}" is set at ${size} px; text on a screen is at least ${SCREEN_MIN_TEXT_PX} px`,
      )
    const scale = box.width / layout.width
    const elements: Record<string, Box> = {}
    const styles: Record<string, FieldStyle> = {}
    for (const { name, box: b, style } of measured.elements) {
      if (b.width < 1 || b.height < 1) {
        problems.push(`the element "${name}" is not visible`)
        continue
      }
      elements[name] = {
        x: Math.round(box.x + b.x * scale),
        y: Math.round(box.y + b.y * scale),
        width: Math.round(b.width * scale),
        height: Math.round(b.height * scale),
      }
      styles[name] = {
        ...style,
        fontSize: style.fontSize * scale,
        lineHeight: style.lineHeight * scale,
        paddingX: style.paddingX * scale,
        paddingY: style.paddingY * scale,
      }
    }
    return { elements, styles, problems, ...(scrolls ? { scrolls } : {}) }
  } catch (error) {
    throw new RenderError(`could not draw the screen "${screen.name}"`, { cause: error })
  } finally {
    await browser.close()
  }
}
