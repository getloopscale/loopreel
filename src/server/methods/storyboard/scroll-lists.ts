import { scrollFileOf } from '../../../shared/screen'
import type { Primitive, Scene } from '../../../shared/scene'
import type { LocalizedScreen } from './follow-elements'
import { elementsInScene } from './frame-camera'

type Language = 'en-US' | 'pt-BR'
type Scroll = Extract<Primitive, { kind: 'scroll' }>
/** A screen as the scroll needs it: its name, to name the still of its lists, and its lists. */
export type ScrollingScreen = LocalizedScreen & {
  readonly name: string
  readonly scrolls?: Readonly<
    Record<string, { contentHeight: number; portugueseContentHeight?: number }>
  >
}

/** How far below the top of the list the row it scrolls to comes to rest, as a share of the list. */
const ROW_REST = 0.12

/**
 * The scenes with every scroll placed on its list as one language draws it: the list's box in the
 * film, the still of all its rows, how tall they are, and how far they move so the row `to` comes
 * to rest near the top. A scroll no placed screen can serve is left as it is, for the motion check.
 */
export function placeScrolls(
  scenes: readonly Scene[],
  screens: readonly ScrollingScreen[],
  language: Language,
): Scene[] {
  return scenes.map((scene) => {
    if (!scene.primitives.some((p) => p.kind === 'scroll')) return scene
    return {
      ...scene,
      primitives: scene.primitives.map((p) =>
        p.kind === 'scroll' ? placed(p, scene, screens, language) : p,
      ),
    }
  })
}

function screenOf(scroll: Scroll, scene: Scene, screens: readonly ScrollingScreen[]) {
  return screens.find(
    (s) =>
      s.scrolls?.[scroll.list] !== undefined &&
      scene.primitives.some((p) => p.kind === 'image' && p.asset === s.file),
  )
}

function placed(
  scroll: Scroll,
  scene: Scene,
  screens: readonly ScrollingScreen[],
  language: Language,
): Scroll {
  const screen = screenOf(scroll, scene, screens)
  const lists = screen?.scrolls?.[scroll.list]
  const elements = elementsInScene(scene, screens, language, scroll.at)
  const box = elements.get(scroll.list)
  const row = elements.get(scroll.to)
  if (!screen || !lists || !box || !row) return scroll
  const drawn =
    language === 'pt-BR' && lists.portugueseContentHeight !== undefined
      ? lists.portugueseContentHeight
      : lists.contentHeight
  const drawnList =
    (language === 'pt-BR' && screen.portugueseElements?.[scroll.list]) ||
    screen.elements[scroll.list]
  if (!drawnList || drawnList.width <= 0) return scroll
  // The list is placed larger or smaller than it was drawn: its rows scale with it.
  const scale = box.width / drawnList.width
  const contentHeight = drawn * scale
  const furthest = Math.max(0, contentHeight - box.height)
  const offset = Math.min(furthest, Math.max(0, row.y - box.y - ROW_REST * box.height))
  const round = (n: number) => Math.round(n * 10) / 10
  return {
    ...scroll,
    box: { x: round(box.x), y: round(box.y), width: round(box.width), height: round(box.height) },
    file: scrollFileOf(screen.name, scroll.list, language),
    contentHeight: round(contentHeight),
    offset: round(offset),
  }
}

/** The lists and rows scrolls name that no screen placed in their scene can scroll to. */
export function unknownScrolls(scene: Scene, screens: readonly ScrollingScreen[]): string[] {
  return scene.primitives.flatMap((p) => {
    if (p.kind !== 'scroll') return []
    if (!screenOf(p, scene, screens)) return [`the list "${p.list}"`]
    const elements = elementsInScene(scene, screens, 'en-US', p.at)
    return elements.has(p.to) ? [] : [`the row "${p.to}"`]
  })
}
