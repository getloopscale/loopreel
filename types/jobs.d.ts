/**
 * Typed job names for `ctx.queue.enqueue`. Each entry is the input of one job in `src/server/jobs`.
 * The registry lives in `loopzero/server/jobs`, the module `QueueClient` comes from.
 */
declare module 'loopzero/server/jobs' {
  interface JobRegistry {
    'make-video': import('../src/shared/video').VideoRequest
    'review-video-gate': import('loopzero/server/jobs').WorkflowResumeJobInput<
      import('../src/shared/video').GateDecision
    >
    'decide-video-gate': { videoId: string; stepId: string }
    'remember-owner-review': import('zod').input<
      typeof import('../src/server/jobs/remember-owner-review').ownerReviewInput
    >
  }
}

// `loopzero.config.ts` sets `jobs.backend`, so every route gets `ctx.queue`.
declare module 'loopzero/server/define' {
  interface RouteContext {
    queue: import('loopzero/server/jobs').QueueClient
  }
}

export {}
