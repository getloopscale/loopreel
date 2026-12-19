/**
 * Draws a product screen the screen builder wrote to a PNG, in a page that runs no script and
 * reaches no network, and reports where its named elements land in the film.
 */
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

import puppeteer from 'puppeteer-core'
import { z } from 'zod'

import { DESIGN_FRAME, type Ratio } from '../../shared/scene'
import { boxSchema, type Box } from '../../shared/screen'
import { DEFAULT_BRAND, paletteOf, type Brand } from '../../shared/brand'
import { safeMarginOf } from './layout'
import { CHROME, FONT_FILES, FONTS_DIR, RenderError } from './render'

/**
 * How many film px one css px of a screen takes. A screen is laid out like a desktop app, 1440 css
 * px across the 16:9 safe area, so it can be as dense as the real product; the camera moves in
 * when the film needs a detail read.
 */
export const SCREEN_SCALE = 7 / 6
/** Text on a screen smaller than this, in css px, reads as noise even with the camera in close. */
export const SCREEN_MIN_TEXT_PX = 12

/** The box a screen is laid out in, in css px: the safe area at {@link SCREEN_SCALE}. */
export function screenLayoutOf(ratio: Ratio): { width: number; height: number } {
  const box = screenBoxOf(ratio)
  return {
    width: Math.round(box.width / SCREEN_SCALE),
    height: Math.round(box.height / SCREEN_SCALE),
  }
}

/** The box a screen fills: the safe area of the film. */
export function screenBoxOf(ratio: Ratio): Box {
  const { width, height } = DESIGN_FRAME[ratio]
  const margin = safeMarginOf(ratio)
  return { x: margin, y: margin, width: width - 2 * margin, height: height - 2 * margin }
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
  elements: z.array(z.object({ name: z.string(), box: boxSchema })),
  small: z.array(z.object({ text: z.string(), size: z.number() })),
})

/** A drawn screen: where its named elements land in the film, and what is wrong with it. */
export type DrawnScreen = { elements: Record<string, Box>; problems: string[] }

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
            return {
              name: el.dataset.name ?? '',
              box: { x: r.x, y: r.y, width: r.width, height: r.height },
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
    for (const { name, box: b } of measured.elements) {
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
    }
    return { elements, problems }
  } catch (error) {
    throw new RenderError(`could not draw the screen "${screen.name}"`, { cause: error })
  } finally {
    await browser.close()
  }
}
