// A Modal client for tests: one sandbox that keeps its files in memory.
import type {
  ModalClientLike,
  ModalSandbox,
  ModalSandboxCreateParams,
} from 'loopzero-sandbox-modal'

async function* lines(text: string) {
  if (text) yield text
}

/**
 * A Modal client whose one sandbox keeps files in memory and answers every command that names
 * `program` with `answer`; other commands succeed. It records what the code asked Modal for.
 */
export function fakeModal(
  program: string,
  answer: (files: Map<string, Uint8Array>) => { code: number; stderr?: string },
) {
  const seen: {
    commands: string[][]
    params?: ModalSandboxCreateParams
    dockerfile: string[]
    terminated: boolean
  } = {
    commands: [],
    dockerfile: [],
    terminated: false,
  }
  const files = new Map<string, Uint8Array>()
  const sandbox: ModalSandbox = {
    sandboxId: 'sb-test',
    filesystem: {
      writeBytes: async (data, path) => void files.set(path, data),
      readBytes: async (path) => {
        const data = files.get(path)
        if (!data) throw new Error(`no such file ${path}`)
        return data
      },
    },
    poll: async () => (seen.terminated ? 0 : null),
    exec: async (command) => {
      seen.commands.push(command)
      const result = command.join(' ').includes(program) ? answer(files) : { code: 0 }
      return {
        stdout: lines(''),
        stderr: lines(result.stderr ?? ''),
        wait: async () => result.code,
      }
    },
    terminate: async () => {
      seen.terminated = true
    },
  }
  const image = {
    dockerfileCommands(commands: string[]) {
      seen.dockerfile.push(...commands)
      return image
    },
  }
  const client: ModalClientLike = {
    apps: { fromName: async () => ({}) },
    images: { fromRegistry: () => image },
    secrets: { fromName: async () => ({}) },
    volumes: { fromName: async () => ({}) },
    sandboxes: {
      create: async (_app, _image, params) => {
        seen.params = params
        return sandbox
      },
      fromId: async () => sandbox,
    },
    functions: {
      fromName: async () => {
        throw new Error('not used')
      },
    },
  }
  return { client, seen, files }
}
