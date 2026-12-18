import { createInMemoryTeamStore, type TeamStore } from 'loopzero-team'

const key = Symbol.for('loopreel.studio.team-store')
const shared = globalThis as typeof globalThis & { [key]?: TeamStore }

/**
 * Where the studio keeps its gate requests and who decided each one. In memory, like the job
 * backend in `loopzero.config.ts`: a restart forgets a review that waits for the owner, so a deploy
 * needs `createPostgresTeamStore` from `loopzero-team/postgres`. It is kept on `globalThis` so the
 * routes and the worker, which the dev server may load as separate module graphs, share one store.
 */
export const studioStore: TeamStore = (shared[key] ??= createInMemoryTeamStore())
