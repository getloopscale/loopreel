import { resolve } from 'node:path'

import { resolveProvider } from 'loopzero/server/agent'
import { describe, expect, it } from 'vitest'

import { LocalProviderError, localProviders } from './local-providers'

const fixture = (name: string) => resolve('test', 'fixtures', name)

describe('localProviders', () => {
  it('loads nothing when no module is named', async () => {
    expect(await localProviders({})).toEqual([])
  })

  it('loads a provider kept in a file outside the app, and its models resolve', async () => {
    const plugins = await localProviders({
      LOOPREEL_PROVIDER_MODULES: fixture('echo-provider.mjs'),
    })

    expect(plugins.map((p) => p.name)).toEqual(['local-echo'])
    expect(resolveProvider('local-echo/echo', { plugins }).apiKey).toBe('local')
  })

  it('refuses a module whose default export is not a provider', async () => {
    await expect(
      localProviders({ LOOPREEL_PROVIDER_MODULES: fixture('not-a-provider.mjs') }),
    ).rejects.toThrow(LocalProviderError)
  })

  it('refuses a relative path', async () => {
    await expect(
      localProviders({ LOOPREEL_PROVIDER_MODULES: 'test/fixtures/echo-provider.mjs' }),
    ).rejects.toThrow('is not an absolute path')
  })
})
