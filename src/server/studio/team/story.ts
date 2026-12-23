import type { VideoKind } from '../../../shared/video'

/**
 * How every LoopReel film tells its story: the viewer is the hero, the product is the plan, and no
 * fact is invented. Moved from LoopGTM's story method (`src/server/story/method.ts`), which the
 * owner approved on 2026-12-15 for its launch film, and narrowed to films of software products.
 *
 * The rules under "How the story is shown" come from a frame-by-frame study of 44 of Anthropic's
 * launch films (2026-12-11), the reference the owner set for LoopReel: in 21 of the 30 sampled, one
 * case runs from the request to a visible result; the request is legible on screen in 21 of the 25
 * where it can be checked; a decision is shown as a gesture in 23 of 25; 14 of 20 end on a closing
 * line, and all 35 without narration end on the logo alone on a plain background.
 */
const METHOD = [
  '## The story',
  'Every film tells one story, and its hero is the viewer. The company is the guide who hands them a plan; it is never the hero. The kind of video decides how it opens, how it is built and how it ends; the beats below are the parts a story can use, in this order. Combine, shorten or leave out the ones the kind and the material do not need.',
  '1. Hook: in the first 2 seconds, the task, the result or the new capability already in use, with the brand visible in the interface or the opening line. A person with a conflict works too. Never a greeting, and never a feature named without being shown.',
  '2. Pain: what bothers the viewer today, in words they would say themselves.',
  '3. It gets worse: what that pain costs them when nothing changes.',
  '4. Turn: the moment it could be different. The product enters here, doing the work on a real screen.',
  '5. Plan: how, in at most three steps, with the product doing the work.',
  '6. Obstacle: only when the request backs a real one: something goes wrong on the way, and the product handles it on screen. Never invent a problem or a behavior to make drama.',
  '7. Proof: the viewer after it, with one fact the request backs.',
  '8. Offer: the one next step, or none when the film only teaches.',
  'Rules of the story:',
  '- Beats connect with "but" and "so". If you could join them with "and then", there is no story yet.',
  '- One promise per film, plain enough for someone outside the field. A list of features is a catalogue, not a plan.',
  '- The film may exaggerate a feeling or the stakes to stop the scroll, never a fact: no number, customer, result, price or date the request does not state, and nothing shown that the product does not do.',
  '- A price appears only when the request sets it.',
  '- When the request makes a claim without anything to back it, leave the claim out, or make a smaller one.',
  '## How the story is shown',
  '- The product is the picture. In a launch or a demo, a working screen of the product is readable by second 3 and fills at least 70% of the running time. A logo, an empty card or a success message alone counts as zero product time; lines of words fill the rest.',
  '- One case, start to finish: one item (a file, a request, a record) goes through the real workflow, and the viewer sees that same item before, during and after the operation, with no title card in between. Several unrelated examples are a catalogue. Give the person a first name (on their cursor, their profile or the greeting of the app) only when it helps.',
  '- What the person puts in is shown as they put it in: text they type is typed on screen word for word, a choice is a click, a toggle or an edit. Not every product has a prompt box: use the input this product really has.',
  '- The person makes the calls that are theirs; when the product works on its own, show the work happening and its result. Never invent a button, an approval step or a screen the product does not have.',
  '- The result is something the viewer can see: the changed file, the filled screen, a count. A feeling ("now it is easy") is not a result.',
  '- The example data is made up and consistent: the same names and the same item from start to end. What the operation changes, changes; everything else stays exactly as it was.',
  '- Calm and specific, like a launch note from a team that respects its reader. No hype: never "revolutionary", "game-changing", "seamless", "effortless", "supercharge", "unlock", "unleash", "next level", "cutting-edge", "the future of" or their Portuguese equivalents.',
  '- The film closes on one short line that splits the roles between the person and the product, such as "It drafts. You decide.", then on the logo, with the call to action and the site when the request gives them.',
]

/** The shape of each kind of piece LoopReel makes. */
const SHAPE: Record<VideoKind, string> = {
  demo: 'A demo shows the product working on real screens, one flow from start to end, ending on the result the viewer gets. It can open straight on the interface, with no title before it. Beats 3 and 6 fit in half a sentence or are left out.',
  launch:
    'A launch film announces a product or a feature, in the style of an "Introducing X" film: direct and concrete, 45 to 75 seconds for one case. It says what is new, shows it working on that one case, and says when and where the viewer can use it only when the request states it. It opens on the interface or on one short line that states what is new, and ends on the closing line, then the logo with the call to action and the site.',
  tutorial:
    'A tutorial teaches one task step by step, in the order the viewer does it in the product. The narration explains each step. It is calm, never selling, and its offer is "none" unless the request names a next step.',
  short:
    'A short is vertical (9:16) for TikTok, Reels, YouTube Shorts and X, 15 to 60 seconds long, with one idea, built to sell. It is cut for the phone, not cropped from a wide film: the promise is on screen within 3 seconds and the film still reads with the sound off. Use only the beats that idea needs.',
  carousel:
    'A carousel is 5 to 10 still slides that a reader swipes through on LinkedIn or Instagram, with no sound and no narrator: every word is on a slide. The first slide is the cover and must make the reader swipe, with the promise or the pain in a few words over the product. Each slide after it carries one idea and the product screen that proves it, readable on a phone without zooming. The last slide is the call to action with the logo and the site. The beats become slides; leave out the ones a still cannot carry.',
}

/** The method as a section of a system prompt, with the shape of the kind of video being made. */
export function storyMethod(kind: VideoKind): string {
  return [...METHOD, `- ${SHAPE[kind]}`].join('\n')
}
