import { createStudioStages } from './stages.js'
import { createMakeVideoWorkflow } from './workflow.js'
import { LESSONS_FILE } from '../studio/director/lessons.js'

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
  stages: createStudioStages({ lessonsFile: LESSONS_FILE }),
  persistence: { backend: 'json', dir: WORKFLOW_DIR, durability: 'step', keepHistory: true },
})

export { STAGES_RUN_SECONDS } from './workflow.js'
