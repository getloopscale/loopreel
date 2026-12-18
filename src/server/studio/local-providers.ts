import { isAbsolute } from 'node:path'
import { pathToFileURL } from 'node:url'

import type { Plugin } from 'loopzero-sdk'

/**
 * Model providers the owner keeps on their own machine, outside this repository: a provider that
 * only they may run, or one still being tried. `LOOPREEL_PROVIDER_MODULES` lists absolute paths of
 * ES modules, separated by commas, whose default export is a provider plugin
 * (`Provider.create(...)` from loopzero-sdk) or a list of them. With it unset, nothing is loaded.
 */
export class LocalProviderError extends Error {
  constructor(path: string, detail: string, options?: ErrorOptions) {
    super(`LOOPREEL_PROVIDER_MODULES names ${path}, which ${detail}`, options)
    this.name = 'LocalProviderError'
  }
}

function isProviderPlugin(value: unknown): value is Plugin {
  return (
    typeof value === 'object' &&
    value !== null &&
    'name' in value &&
    typeof value.name === 'string' &&
    'profile' in value
  )
}

async function load(path: string): Promise<Plugin[]> {
  if (!isAbsolute(path)) throw new LocalProviderError(path, 'is not an absolute path')
  let module: unknown
  try {
    module = await import(pathToFileURL(path).href)
  } catch (error) {
    throw new LocalProviderError(path, 'could not be imported', { cause: error })
  }
  const exported =
    typeof module === 'object' && module !== null && 'default' in module
      ? module.default
      : undefined
  const plugins: unknown[] = Array.isArray(exported) ? exported : [exported]
  if (plugins.length === 0 || !plugins.every(isProviderPlugin))
    throw new LocalProviderError(
      path,
      'does not export a provider plugin, or a list of them, as default',
    )
  return plugins.filter(isProviderPlugin)
}

const loaded = new Map<string, Promise<Plugin[]>>()

/** The providers `LOOPREEL_PROVIDER_MODULES` names, each module imported once. */
export async function localProviders(env: NodeJS.ProcessEnv = process.env): Promise<Plugin[]> {
  const paths = (env.LOOPREEL_PROVIDER_MODULES ?? '')
    .split(',')
    .map((p) => p.trim())
    .filter(Boolean)
  const lists = await Promise.all(
    paths.map((path) => {
      const pending = loaded.get(path) ?? load(path)
      loaded.set(path, pending)
      pending.catch(() => loaded.delete(path))
      return pending
    }),
  )
  return lists.flat()
}
