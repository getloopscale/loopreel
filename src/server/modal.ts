import { ModalClient } from 'modal'

let client: ModalClient | undefined

/**
 * The process's one Modal client, made on first use. It reads the credentials itself, from
 * MODAL_TOKEN_ID and MODAL_TOKEN_SECRET or ~/.modal.toml, and fails on the first call without them.
 */
export function modalClient(): ModalClient {
  client ??= new ModalClient()
  return client
}
