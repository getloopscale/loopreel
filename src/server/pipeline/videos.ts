import { createStudioStages } from '../studio/stages.js'
import { createMakeVideoWorkflow } from './make-video.js'

/**
 * Where suspended and finished video runs are kept. A directory on the machine is enough while
 * the routes and the job worker share one process; several workers need a shared store
 * (`PostgresWorkflowSnapshotStore`) before LoopReel runs more than one.
 */
const WORKFLOW_DIR = process.env.LOOPREEL_WORKFLOW_DIR ?? '.data/workflows'

/**
 * The one make-video workflow the server runs: the job starts videos on it, the resume job applies
 * reviews to it and the routes read status from it. Every checkpoint is kept, which is how the
 * status of a finished video is known.
 */
export const makeVideo = createMakeVideoWorkflow({
  stages: createStudioStages(),
  persistence: { backend: 'json', dir: WORKFLOW_DIR, durability: 'step', keepHistory: true },
})

/**
 * The longest a job may run the stages between two gates. Rendering both films in Chrome takes
 * minutes, far past the worker's 30 second lease, and a job without this loses its lease mid render.
 */
export const STAGES_RUN_SECONDS = 30 * 60
