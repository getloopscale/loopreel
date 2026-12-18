import { homedir } from 'node:os'

import { CODEX_PROVIDER, loginWithDevice } from 'loopzero-agents/auth'

import { useOwnCredentialHome } from '../src/server/studio/ask'

/**
 * Logs LoopReel in to the owner's ChatGPT subscription, the model the studio's bots run on. It
 * prints an address and a code; the credential is kept under `~/.loopreel` (0600) and refreshed by
 * LoopZero from then on.
 */
const home = useOwnCredentialHome()
const method = CODEX_PROVIDER.methods.find((candidate) => candidate.type === 'oauth')
if (!method) throw new Error('loopzero-agents offers no ChatGPT device login method')

const { path, accountId } = await loginWithDevice(
  CODEX_PROVIDER,
  method,
  {
    home: homedir(),
    dirName: '.loopzero',
    fileName: 'auth.json',
    homeEnvVar: 'LOOPZERO_AUTH_HOME',
  },
  {
    onPrompt: ({ userCode, verificationUri }) => {
      console.log(`Open ${verificationUri} and enter the code ${userCode}`)
    },
  },
  { env: process.env },
)
console.log(
  `Logged in${accountId ? ` as ${accountId}` : ''}. Credential kept in ${path} (${home}).`,
)
