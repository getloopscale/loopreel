import type { VideoKind } from '../../shared/video'

/**
 * How every LoopReel film tells its story: the viewer is the hero, the product is the plan, and no
 * fact is invented. Moved from LoopGTM's story method (`src/server/story/method.ts`), which the
 * owner approved on 2026-12-15 for its launch film, and narrowed to films of software products.
 */
const METHOD = [
  '## The story',
  'Every film tells one story, and its hero is the viewer. The company is the guide who hands them a plan; it is never the hero. The beats, in order:',
  '1. Hook: a person and a conflict, told through words and screens, or a surprising result, on screen in the first 2 seconds, with the brand. Never a feature.',
  '2. Pain: what bothers the viewer today, in words they would say themselves.',
  '3. It gets worse: what that pain costs them when nothing changes.',
  '4. Turn: the moment it could be different. The product enters here, doing the work on a real screen.',
  '5. Plan: how, in at most three steps, with the product doing the work.',
  '6. Obstacle: something goes wrong on the way, and the product solves it on screen.',
  '7. Proof: the viewer after it, with one fact the request backs.',
  '8. Offer: the one next step, or none when the film only teaches.',
  'Rules of the story:',
  '- Beats connect with "but" and "so". If you could join them with "and then", there is no story yet.',
  '- One promise per film, plain enough for someone outside the field. A list of features is a catalogue, not a plan.',
  '- The film may exaggerate a feeling or the stakes to stop the scroll, never a fact: no number, customer, result, price or date the request does not state, and nothing shown that the product does not do.',
  '- A price appears only when the request sets it.',
  '- When the request makes a claim without anything to back it, leave the claim out, or make a smaller one.',
]

/** The shape of each kind of video LoopReel makes. */
const SHAPE: Record<VideoKind, string> = {
  demo: 'A demo shows the product working on real screens, one flow from start to end, ending on the result the viewer gets. Beats 3 and 6 fit in half a sentence or are left out.',
  launch:
    'A launch film announces a product or a feature, in the style of an "Introducing X" film: direct and concrete. It says what is new, what it changes for the viewer, and when and where they can use it. The last beat shows the logo, the call to action and the site.',
  tutorial:
    'A tutorial teaches one task step by step, in the order the viewer does it in the product. The narration explains each step. It is calm, never selling, and its offer is "none" unless the request names a next step.',
  short:
    'A short is vertical (9:16) for TikTok, Reels, YouTube Shorts and X, 15 to 60 seconds long, with one idea, built to sell. Use only the beats that idea needs.',
}

/** The method as a section of a system prompt, with the shape of the kind of video being made. */
export function storyMethod(kind: VideoKind): string {
  return [...METHOD, `- ${SHAPE[kind]}`].join('\n')
}
