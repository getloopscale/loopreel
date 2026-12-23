import { narrationOf, type VideoRequest } from '../../../shared/video'

/** The parts of a video's state that carry the narration, as far as the review needs to know. */
interface Reviewed {
  readonly request: Pick<VideoRequest, 'kind' | 'narration'>
  readonly narrations?: unknown
  readonly animatic?: {
    readonly films: readonly { readonly timeline: { readonly takes?: unknown } }[]
  }
}

/** `record` without the field `key`. */
const without = (record: object, key: string): object =>
  Object.fromEntries(Object.entries(record).filter(([name]) => name !== key))

/**
 * The state of a video as the creative director reviews it. A film told in words on screen plays
 * no voice: its narration lines only time the words, and its timeline's takes, with a speed and a
 * gain, read like recorded audio. Shown them, the director asked three rounds in a row to remove
 * takes no one hears, so they are left out. A narrated film is shown whole.
 */
export function reviewContext<T extends Reviewed>(state: T): object {
  if (narrationOf(state.request) !== 'none') return state
  const rest = without(state, 'narrations')
  if (!state.animatic) return rest
  return {
    ...rest,
    animatic: {
      ...state.animatic,
      films: state.animatic.films.map((film) => ({
        ...film,
        timeline: without(film.timeline, 'takes'),
      })),
    },
  }
}
