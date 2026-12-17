import { config } from 'loopzero'
import { InMemoryJobBackend } from 'loopzero/server/jobs'

/**
 * The project has two surfaces, and one of them is the whole backend.
 *
 * `src/app` is the interface. `src/server` is everything that only runs on the server — and agents
 * are part of that, not a third surface beside it. An agent shares this project's context, auth,
 * services and infrastructure with every controller and route; a layout that puts `agents/` beside
 * `server/` suggests two backends and invites both to grow their own copy of all four.
 *
 * The paths are declared rather than inherited. The defaults are still the flat layout
 * (`app`, `server`, `agents`), so a project that says nothing keeps working exactly as before —
 * writing them down is what lets this scaffold move without waiting for a major, and what stops a
 * future default change from silently relocating anyone's code.
 */
export default config()
  .appDir('src/app')
  .serverDir('src/server')
  .agentsDir('src/server/agents')
  .set({
    // The devtools button only exists in development. The chat screen keeps this corner empty for it.
    devtools: { position: 'top-right' },
    // Videos are made by jobs. The queue lives in memory, so a restart drops queued jobs; a video
    // waiting at a gate survives, since its run is on disk (`src/server/pipeline/videos.ts`).
    // Production needs `PostgresJobBackend` and a Postgres workflow store.
    jobs: { backend: new InMemoryJobBackend(), worker: { enabled: true, pollIntervalMs: 250 } },
  })
  .build()
