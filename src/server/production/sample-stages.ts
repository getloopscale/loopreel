import type { ArtDirection, Brief, DirectedArt, Script, VideoLanguage } from '../../shared/video.js'
import type { Scene } from '../../shared/scene.js'
import { VIDEO_LANGUAGES } from '../../shared/video.js'
import { timelineOf } from '../methods/storyboard/plan.js'
import { pendingStages, type VideoStages } from './workflow.js'
import {
  type Animatic,
  type Authored,
  type CompositionResult,
  type FilmReview,
  type RenderResult,
  type SoundResult,
  type NarrationResult,
} from './state.js'

/** A brief as the strategist returns it, for tests that need one without a model. */
export const sampleBrief: Brief = {
  audience: 'Support leads who approve refunds and exceptions for their team',
  pain: 'Approvals pile up in a shared inbox and nobody knows which one is waiting on whom',
  promise: 'Every approval waits in one queue, with its owner and its deadline on screen',
  claims: ['Acme Queue puts every approval request in one queue'],
  callToAction: 'Start a free trial',
  durationSeconds: 60,
  openQuestions: [],
}

/** A script as the scriptwriter returns it, for tests that need one without a model. */
export const sampleScript: Script = {
  beats: [
    {
      beat: 'hook',
      onScreen: 'A support lead scrolls an inbox of forty unanswered approval requests',
      voiceover: {
        'pt-BR': 'Quarenta pedidos de aprovação, e você não sabe qual vence hoje.',
        'en-US': "Forty approval requests, and you can't tell which one is due today.",
      },
    },
    {
      beat: 'turn',
      onScreen: 'The same requests land in the Acme Queue board, sorted by deadline',
      voiceover: {
        'pt-BR': 'No Acme Queue, cada pedido entra numa fila só.',
        'en-US': 'In Acme Queue, every request lands in one queue.',
      },
    },
    {
      beat: 'plan',
      onScreen: 'The lead approves the first request with one click',
      voiceover: {
        'pt-BR': 'Você aprova pelo prazo, um por um.',
        'en-US': 'You approve by deadline, one by one.',
      },
    },
    {
      beat: 'offer',
      onScreen: 'The Acme Queue logo and the trial button',
      voiceover: {
        'pt-BR': 'Comece o teste grátis.',
        'en-US': 'Start your free trial.',
      },
    },
  ],
  storylines: [
    {
      logline:
        'A support lead faces forty approvals scattered across inboxes and clears them in one queue',
      angle: 'the mess before',
    },
    {
      logline: 'An urgent approval arrives late on Friday and still meets its deadline',
      angle: 'one change late in the work',
    },
    {
      logline: 'A clean queue at the end of the week, then how it got there',
      angle: 'the result first',
    },
  ],
  chosen: 0,
}

/** Every stage without a model: the brief and the script are the samples, the rest not built. */
/** What the art director submits for the sample script. */
export const sampleArtPlan: ArtDirection = {
  background: 'dark',
  brand: { accent: '#3B82F6', texture: 'plain' },
  objects: [],
  music:
    'Instrumental minimal electronic at 96 BPM: soft felt piano, warm analog pad, light brushed percussion; sparse open, a lift at the shared queue, resolved end.',
  shots: [
    { transition: 'cut', focus: 'The shared inbox with approvals piling up' },
    { transition: 'fade', focus: 'One queue, each approval with its owner' },
    { transition: 'slide-left', focus: 'The deadline counting down beside the owner' },
    { transition: 'circle', focus: 'The call to action' },
  ],
}

export const sampleArtDirection: DirectedArt = { ...sampleArtPlan, objects: [] }

/** A narration of the sample script: every line said in 3.2 s. */
export const sampleNarration = (language: VideoLanguage): NarrationResult => ({
  language,
  lines: sampleScript.beats.map((beat, i) => ({
    text: beat.voiceover[language],
    file: `voice-${language}-${i}.mp3`,
    seconds: 3.2,
  })),
})

/** An animatic of the sample: one headline per chapter, the sheet's stills named but not drawn. */
export function sampleAnimatic(): Animatic {
  const films = VIDEO_LANGUAGES.map((language) => {
    const narration = sampleNarration(language)
    const scenes: Scene[] = sampleScript.beats.map((beat) => ({
      background: 'dark',
      primitives: [
        {
          kind: 'label',
          text: beat.beat,
          x: 120,
          y: 540,
          size: 96,
          font: 'sans',
          weight: 600,
          color: 'ink',
          align: 'start',
          at: 0.2,
        },
      ],
    }))
    const timeline = timelineOf(
      narration.lines.map((line, i) => ({
        title: sampleScript.beats[i]?.beat ?? 'beat',
        transition: sampleArtPlan.shots[i]?.transition ?? 'cut',
        spokenSeconds: line.seconds,
        text: line.text,
      })),
      scenes,
    )
    return {
      language,
      timeline,
      scenes,
      sheet: {
        stills: timeline.chapters.map((chapter, i) => ({
          chapter: i,
          title: chapter.title,
          at: chapter.mark,
          file: `film-${language}/still-${i + 1}.jpg`,
          product: true,
        })),
        problems: [],
      },
    }
  })
  return { ratio: '16:9', films }
}

export const sampleComposition: CompositionResult = {
  films: VIDEO_LANGUAGES.map((language) => ({ language, dir: `film-${language}` })),
}
export const sampleSound: SoundResult = {
  tracks: VIDEO_LANGUAGES.map((language) => ({ language, file: `voice-${language}.wav` })),
}
export const sampleRender: RenderResult = {
  films: VIDEO_LANGUAGES.map((language) => ({
    language,
    file: `acme-${language}.mp4`,
    seconds: 20,
  })),
}
export const sampleReview: FilmReview = {
  films: VIDEO_LANGUAGES.map((language) => ({ language, frames: [] })),
  problems: [],
}

export const sampleAuthored: Authored = {
  title: 'Acme Queue: nobody waits blind',
  beats: [
    { start: 0, end: 5, text: 'The pain: a queue nobody can see.' },
    { start: 5, end: 20, text: 'The turn: the queue on one screen.' },
  ],
  music: 'Warm piano over a light pulse, building at the turn, resolved at the end. No vocals.',
  open: [],
  dir: 'authored',
  stills: [],
}

export const sampleStages: VideoStages = {
  ...pendingStages,
  writeBrief: () => Promise.resolve(sampleBrief),
  planScript: () => Promise.resolve(sampleScript),
  directArt: () => Promise.resolve(sampleArtDirection),
  narrate: (_state, language) => Promise.resolve(sampleNarration(language)),
  buildAnimatic: () => Promise.resolve(sampleAnimatic()),
  compose: () => Promise.resolve(sampleComposition),
  designSound: () => Promise.resolve(sampleSound),
  render: () => Promise.resolve(sampleRender),
  review: () => Promise.resolve(sampleReview),
}
