import type { Primitive, Scene } from '../../../shared/scene'
import type { LocalizedScreen } from './follow-elements'
import { elementsInScene } from './frame-camera'

type Language = 'en-US' | 'pt-BR'
type Edit = Extract<Primitive, { kind: 'edit' }>

/**
 * The scenes with every edit placed on its field as one language draws it: the field's box in
 * the film and the type and colours the screen sets it in, scaled as the screen is placed. An edit
 * whose field no placed screen measured is left as it is, for the motion check to send back.
 */
export function placeEdits(
  scenes: readonly Scene[],
  screens: readonly LocalizedScreen[],
  language: Language,
): Scene[] {
  return scenes.map((scene) => {
    if (!scene.primitives.some((p) => p.kind === 'edit')) return scene
    return {
      ...scene,
      primitives: scene.primitives.map((p) =>
        p.kind === 'edit' ? placed(p, scene, screens, language) : p,
      ),
    }
  })
}

function placed(
  edit: Edit,
  scene: Scene,
  screens: readonly LocalizedScreen[],
  language: Language,
): Edit {
  const box = elementsInScene(scene, screens, language, edit.at).get(edit.field)
  const screen = screens.find(
    (s) =>
      s.styles?.[edit.field] !== undefined &&
      scene.primitives.some((p) => p.kind === 'image' && p.asset === s.file),
  )
  const style = screen?.styles?.[edit.field]
  const drawn =
    (language === 'pt-BR' && screen?.portugueseElements?.[edit.field]) ||
    screen?.elements[edit.field]
  if (!box || !style || !drawn || drawn.width <= 0) return edit
  // The screen is placed larger or smaller than it was drawn: its type scales with it.
  const scale = box.width / drawn.width
  const round = (n: number) => Math.round(n * 10) / 10
  return {
    ...edit,
    box: { x: round(box.x), y: round(box.y), width: round(box.width), height: round(box.height) },
    style: {
      ...style,
      fontSize: round(style.fontSize * scale),
      lineHeight: round(style.lineHeight * scale),
      paddingX: round(style.paddingX * scale),
      paddingY: round(style.paddingY * scale),
    },
  }
}

/** The fields edits name that no screen placed in their scene measured. */
export function unknownEditFields(scene: Scene, screens: readonly LocalizedScreen[]): string[] {
  return scene.primitives.flatMap((p) => {
    if (p.kind !== 'edit') return []
    const known = elementsInScene(scene, screens, 'en-US', p.at).has(p.field)
    return known ? [] : [p.field]
  })
}
