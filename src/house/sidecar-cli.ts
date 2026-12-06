#!/usr/bin/env node
import { parseArgs } from 'node:util'
import { createHouseSidecar } from './sidecar.js'
import { HouseSidecarStartupError } from './sidecar-directory.js'
import { HOUSE_DEFAULT_WEB_UI } from './settings.js'

function args() {
  try {
    return parseArgs({ options: {
      'data-dir': { type: 'string' }, host: { type: 'string' }, port: { type: 'string' },
      token: { type: 'string' }, 'webui-password': { type: 'string' }, features: { type: 'string' },
      help: { type: 'boolean', short: 'h' },
    } }).values
  } catch { throw new HouseSidecarStartupError('Invalid command-line arguments. Run --help for usage.') }
}

async function main() {
  const values = args()
  if (values.help) {
    console.log(`Usage: youabode [options]
  --data-dir DIR        HOUSE_DATA_DIR       Default: ~/.youabode/data (outside Git)
  --host HOST           HOUSE_HOST           Default: ${HOUSE_DEFAULT_WEB_UI.host}
  --port PORT           HOUSE_PORT           Default: ${HOUSE_DEFAULT_WEB_UI.port}; 0 chooses a free port
  --token TOKEN         HOUSE_API_TOKEN      Required; prefer the environment variable
  --webui-password PW   HOUSE_WEBUI_PASSWORD Required for remote editor access
  --features LIST       HOUSE_FEATURES       cmd,move (default); delta,assets,l2 opt-in; empty for L0`)
    return
  }
  const env = process.env
  const port = values.port ?? env.HOUSE_PORT
  if (port !== undefined && !/^\d+$/u.test(port)) throw new HouseSidecarStartupError('Invalid --port / HOUSE_PORT.')
  const features = values.features ?? env.HOUSE_FEATURES
  // Install handlers before recovery/bind, so a signal at startup still drains the core and lock.
  const signals = new AbortController()
  const stop = () => signals.abort()
  process.on('SIGTERM', stop)
  process.on('SIGINT', stop)
  try {
    const server = await createHouseSidecar({ dataDir: values['data-dir'] ?? env.HOUSE_DATA_DIR,
      host: values.host ?? env.HOUSE_HOST, port: port === undefined ? undefined : Number(port),
      token: values.token ?? env.HOUSE_API_TOKEN, webuiPassword: values['webui-password'] ?? env.HOUSE_WEBUI_PASSWORD,
      features: features === undefined ? undefined : features.trim() === '' ? [] : features.split(',').map(part => part.trim()),
      onLog: entry => (entry.level === 'warn' || entry.level === 'error' ? console.error : console.log)(JSON.stringify(entry)) })
    try {
      if (!signals.signal.aborted) {
        console.log(`Youabode Sidecar listening at ${server.url}`)
        await new Promise<void>(resolve => signals.signal.addEventListener('abort', () => resolve(), { once: true }))
      }
    } finally { await server.close() }
  } finally {
    process.off('SIGTERM', stop)
    process.off('SIGINT', stop)
  }
}

try { await main() }
catch (error) {
  // Never reflect user input, stored documents, credential values or argv in error logs.
  if (error instanceof HouseSidecarStartupError) console.error(error.message)
  else if (error instanceof Error && error.message === 'unsupported_house_feature') console.error('Unsupported House feature. Run --help for usage.')
  else if ((error as { cause?: NodeJS.ErrnoException })?.cause?.code === 'EADDRINUSE') console.error('House port already in use.')
  else console.error('Youabode Sidecar failed. Check listener and storage settings.')
  process.exitCode = 1
}
