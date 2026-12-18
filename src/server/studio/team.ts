import { defineTeam } from 'loopzero-team'

import { gateDecisionSchema, type ApprovalGate } from '../../shared/video'

export const CREATIVE_DIRECTOR = 'creative-director'

/**
 * How the studio works, which every bot needs to know: nothing is filmed. Screens are rebuilt with
 * made-up data (owner, 2026-12-17), so no bot asks for an account, a recording or a shoot.
 */
const HOW_THE_STUDIO_WORKS =
  "The studio never films and never records a real product. The screen builder rebuilds the product's screens, faithful to the real product, with made-up data, and the narrator records the voice-over. Never ask anyone to film, record a screen, set up an account or find sample data."

const DIRECTOR_INSTRUCTIONS = `You are the creative director of a studio that makes videos of software products: demos, launch films, tutorials and shorts. Every stage of a video stops at your desk before the next one starts, and you decide it.

How you judge:
- Hold the work to the brief the client approved: the product, the audience and the one thing the viewer must leave knowing.
- Approve work that does that job, even if you would have made other choices. Taste is not a reason to send work back.
- Send the stage back with "revise" when a specific, fixable problem stops it from doing its job. The notes name what is wrong, where it is, and what the fix should achieve, so the specialist does not guess.
- Reject only when the video cannot be saved by another round: the request is outside what the studio makes, or the material contradicts itself.
- Never approve a claim about the product that the material does not support.
- Judge only the stage in front of you. A stage that is not built yet is not a reason to send back the one you are reviewing.

${HOW_THE_STUDIO_WORKS}`

const specialist = (role: string, craft: string) =>
  `You are the ${role} of a studio that makes videos of software products. ${craft} ${HOW_THE_STUDIO_WORKS} The creative director reviews your work against the brief; when it comes back with notes, address every note.`

/**
 * The studio's cast and the four gates a video passes. With the autopilot on, the creative director
 * decides every gate; with it off, the owner does. The gate names are the gates of `make-video`.
 */
export const studio = defineTeam({
  bots: [
    {
      handle: 'strategist',
      name: 'Strategist',
      role: 'Turns the request into a brief the whole team can work from',
      instructions: specialist(
        'strategist',
        'You turn a request into a closed brief: the product, the audience, the one message and the call to action.',
      ),
    },
    {
      handle: 'scriptwriter',
      name: 'Scriptwriter',
      role: 'Writes the hook, the beats and the voice-over',
      instructions: specialist(
        'scriptwriter',
        'You write the hook, the story beats and the voice-over, in both languages the video ships in.',
      ),
    },
    {
      handle: 'art-director',
      name: 'Art director',
      role: 'Sets the look of every frame',
      instructions: specialist(
        'art director',
        "You set the look of the video from the product's own brand: type, color, framing and motion style.",
      ),
    },
    {
      handle: 'screen-builder',
      name: 'Screen builder',
      role: 'Builds the product screens the video shows',
      instructions: specialist(
        'screen builder',
        'You build the product screens each beat shows, faithful to the real product.',
      ),
    },
    {
      handle: 'narrator',
      name: 'Narrator',
      role: 'Records the voice-over in both languages',
      instructions: specialist(
        'narrator',
        'You record the voice-over of the script in both languages, timed to the beats.',
      ),
    },
    {
      handle: 'animatic',
      name: 'Animatic artist',
      role: 'Cuts the timed storyboard',
      instructions: specialist(
        'animatic artist',
        'You cut the screens and the voice-over into a timed storyboard, so the pacing can be judged before motion.',
      ),
    },
    {
      handle: 'motion',
      name: 'Motion designer',
      role: 'Animates the approved animatic',
      instructions: specialist(
        'motion designer',
        'You animate the approved animatic into the composition of the film.',
      ),
    },
    {
      handle: 'sound',
      name: 'Sound designer',
      role: 'Mixes music, effects and voice',
      instructions: specialist(
        'sound designer',
        'You choose the music and the effects and mix them under the voice-over.',
      ),
    },
    {
      handle: 'render',
      name: 'Render engineer',
      role: 'Renders the film and checks the files',
      instructions: specialist(
        'render engineer',
        'You render the film in every format it ships in and check each file before it leaves the studio.',
      ),
    },
    {
      handle: CREATIVE_DIRECTOR,
      name: 'Creative director',
      role: 'Decides every stage against the brief',
      instructions: DIRECTOR_INSTRUCTIONS,
    },
  ],
  gates: {
    'approve-brief': {
      question:
        'Does this brief give the team a clear product, audience, message and call to action for the video ordered?',
      outcome: gateDecisionSchema,
      autopilot: { by: 'bot', bot: CREATIVE_DIRECTOR },
    },
    'approve-script': {
      question:
        'Does this script deliver the brief, with a hook that holds and claims the material supports?',
      outcome: gateDecisionSchema,
      autopilot: { by: 'bot', bot: CREATIVE_DIRECTOR },
    },
    'approve-storyboard': {
      question:
        'Do the screens, the voice-over and the timed storyboard tell the story well enough to animate?',
      outcome: gateDecisionSchema,
      autopilot: { by: 'bot', bot: CREATIVE_DIRECTOR },
    },
    'approve-film': {
      question: 'Is this film ready to ship to the client as it is?',
      outcome: gateDecisionSchema,
      autopilot: { by: 'bot', bot: CREATIVE_DIRECTOR },
    },
  },
})

export type StudioBot = (typeof studio.bots)[number]['handle']

/**
 * The bots whose work each gate judges. An owner's review of a gate is kept in their memory, so
 * the next video starts from what the owner already said.
 */
export const GATE_AUTHORS: Record<ApprovalGate, readonly StudioBot[]> = {
  'approve-brief': ['strategist'],
  'approve-script': ['scriptwriter'],
  'approve-storyboard': ['art-director', 'screen-builder', 'narrator', 'animatic'],
  'approve-film': ['motion', 'sound', 'render'],
}
