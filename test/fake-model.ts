import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'

/** What the fake model answers to one chat request: a tool call, or text. */
export type FakeReply = { tool: string; arguments: unknown } | { text: string }

/** One chat request the fake model received: the tools it was offered, its system prompt and the last message. */
export interface FakeModelCall {
  readonly tools: string[]
  readonly system: string
  readonly lastMessage: string
}

/**
 * A model server that speaks the Ollama chat API (`POST /api/chat`, streamed as NDJSON), so a real
 * LoopReel server runs its bots against it with `LLM_MODEL=ollama/<name>` and `OLLAMA_HOST`. `reply`
 * picks the answer from the request; every request is kept in `calls`.
 */
export async function startFakeModel(reply: (call: FakeModelCall) => FakeReply) {
  const calls: FakeModelCall[] = []
  const server: Server = createServer((request, response) => {
    let body = ''
    request.on('data', (chunk: Buffer) => (body += chunk.toString()))
    request.on('end', () => {
      if (request.method !== 'POST' || request.url !== '/api/chat') {
        response.writeHead(404).end(`fake model: no ${request.method} ${request.url}`)
        return
      }
      const parsed: unknown = JSON.parse(body)
      const call = readCall(parsed)
      calls.push(call)
      const answer = reply(call)
      const message =
        'tool' in answer
          ? {
              role: 'assistant',
              content: '',
              tool_calls: [{ function: { name: answer.tool, arguments: answer.arguments } }],
            }
          : { role: 'assistant', content: answer.text }
      response.writeHead(200, { 'content-type': 'application/x-ndjson' })
      response.write(`${JSON.stringify({ model: 'fake', message, done: false })}\n`)
      response.end(
        `${JSON.stringify({
          model: 'fake',
          message: { role: 'assistant', content: '' },
          done: true,
          done_reason: 'stop',
          prompt_eval_count: 1,
          eval_count: 1,
        })}\n`,
      )
    })
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const { port } = server.address() as AddressInfo
  return {
    url: `http://127.0.0.1:${port}`,
    calls,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  }
}

function readCall(body: unknown): FakeModelCall {
  const record = typeof body === 'object' && body !== null ? body : {}
  const tools = Reflect.get(record, 'tools')
  const messages = Reflect.get(record, 'messages')
  const names = Array.isArray(tools)
    ? tools.map((tool: unknown) =>
        String(Reflect.get(Reflect.get(Object(tool), 'function') ?? {}, 'name')),
      )
    : []
  const list: unknown[] = Array.isArray(messages) ? messages : []
  const system = list.find((message) => Reflect.get(Object(message), 'role') === 'system')
  return {
    tools: names,
    system: String(Reflect.get(Object(system), 'content') ?? ''),
    lastMessage: String(Reflect.get(Object(list.at(-1)), 'content') ?? ''),
  }
}
