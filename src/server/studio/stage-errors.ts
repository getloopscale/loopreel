/** A stage that works from the locked script ran without one. */
export class MissingScriptError extends Error {
  constructor(videoId: string, stage = 'art direction') {
    super(`video ${videoId} reached the ${stage} without a script`)
    this.name = 'MissingScriptError'
  }
}
