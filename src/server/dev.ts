// Development server for Argus API and Vite client

import { spawn } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { serve } from '@hono/node-server'
import { createServerApp } from './app.js'
import { DiagramWatcher } from './watcher.js'

const targetArg = process.argv[2] && !process.argv[2].startsWith('-') ? process.argv[2] : '.'
const apiPort = Number(process.env.ARGUS_API_PORT || 1954)
const resolvedTarget = path.resolve(targetArg)

if (!fs.existsSync(resolvedTarget)) {
  console.error(`Error: path not found: ${resolvedTarget}`)
  process.exit(1)
}

async function main() {
  const watcher = new DiagramWatcher({ targetPath: resolvedTarget })
  await watcher.start()

  const app = createServerApp({
    watcher,
    targetLabel: path.relative(process.cwd(), resolvedTarget) || '.',
  })

  // Start the Argus API server and log its status
  const server = serve({ fetch: app.fetch, hostname: '127.0.0.1', port: apiPort }, (info) => {
    console.log(`Argus API server listening on http://127.0.0.1:${info.port}`)
    console.log(`Watching ${resolvedTarget} (${watcher.mode} mode)`)
  })

  // Start the Vite development server for the client application
  const viteCmd = process.platform === 'win32' ? 'npx.cmd' : 'npx'
  const vite = spawn(viteCmd, ['vite'], {
    stdio: 'inherit',
    env: { ...process.env, ARGUS_API_PORT: String(apiPort) },
  })

  const shutdown = () => {
    vite.kill('SIGTERM')
    server.close()
    void watcher.close().finally(() => process.exit(0))
  }

  process.on('SIGINT', shutdown)
  process.on('SIGTERM', shutdown)
  vite.on('exit', (code) => {
    server.close()
    void watcher.close().finally(() => process.exit(code ?? 0))
  })
}

main().catch((err: unknown) => {
  console.error(err instanceof Error ? err.message : String(err))
  process.exit(1)
})
