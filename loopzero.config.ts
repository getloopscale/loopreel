import { config } from 'loopzero'
import { InMemoryJobBackend, PostgresJobBackend } from 'loopzero/server/jobs'
import pg from 'pg'

/**
 * The job queue. With `DATABASE_URL` it lives in Postgres, beside the spend ledger, so a restart
 * keeps queued jobs and hands a job that was running to the next worker when its lease runs out.
 * Without it the queue is in memory and a restart drops it; the `resume-waiting-videos` cron then
 * queues again the decision of a video left at a gate.
 */
const databaseUrl = process.env.DATABASE_URL?.trim()
const testQueue = process.env.LOOPREEL_TEST_JOB_TABLE
if (testQueue !== undefined && !/^loopzero_jobs_test_[a-f0-9]+$/.test(testQueue)) {
  throw new RangeError('LOOPREEL_TEST_JOB_TABLE must name a LoopZero test queue')
}
const jobBackend = databaseUrl
  ? new PostgresJobBackend({
      pool: new pg.Pool({ connectionString: databaseUrl, max: 4 }),
      tableName: testQueue ?? 'loopreel_jobs',
    })
  : new InMemoryJobBackend()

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
    // Videos are made by jobs; a video waiting at a gate survives a restart, since its run is on
    // disk (`src/server/production/videos.ts`).
    jobs: { backend: jobBackend, worker: { enabled: true, pollIntervalMs: 250 } },
  })
  .build()
