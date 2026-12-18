import type { ArtDirection, Brief, DirectedArt, Script } from '../../shared/video.js'
import { pendingStages, type VideoStages } from './make-video.js'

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
}

/** Every stage without a model: the brief and the script are the samples, the rest not built. */
/** What the art director submits for the sample script. */
export const sampleArtPlan: ArtDirection = {
  background: 'dark',
  objects: [],
  shots: [
    { transition: 'cut', focus: 'The shared inbox with approvals piling up' },
    { transition: 'fade', focus: 'One queue, each approval with its owner' },
    { transition: 'slide-left', focus: 'The deadline counting down beside the owner' },
    { transition: 'circle', focus: 'The call to action' },
  ],
}

export const sampleArtDirection: DirectedArt = { ...sampleArtPlan, objects: [] }

export const sampleStages: VideoStages = {
  ...pendingStages,
  writeBrief: () => Promise.resolve(sampleBrief),
  planScript: () => Promise.resolve(sampleScript),
  directArt: () => Promise.resolve(sampleArtDirection),
}
