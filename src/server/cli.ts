#!/usr/bin/env node
import { execFile } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { serve } from '@hono/node-server'
import { createServerApp } from './app.js'
import { DiagramWatcher } from './watcher.js'

interface CliArgs {
  targetPath: string
  host: string
  port: number
  open: boolean
  help: boolean
}

function parseArgs(argv: string[]): CliArgs {
  const args = [...argv]
  if (args[0] === 'serve') args.shift()

  let targetPath = '.'
  let host = '127.0.0.1'
  let port = 3000
  let open = false
  let help = false

  for (let i = 0; i < args.length; i++) {
    const arg = args[i]
    if (arg === '-h' || arg === '--help') {
      help = true
    } else if (arg === '--open') {
      open = true
    } else if (arg === '-p' || arg === '--port') {
      const next = args[++i]
      const parsed = Number(next)
      if (!Number.isInteger(parsed) || parsed < 1 || parsed > 65535) {
        throw new Error(`Invalid port: ${next ?? ''}`)
      }
      port = parsed
    } else if (arg === '--host') {
      const next = args[++i]
      if (!next) throw new Error('Missing value for --host')
      host = next
    } else if (!arg.startsWith('-')) {
      targetPath = arg
    } else {
      throw new Error(`Unknown option: ${arg}`)
    }
  }

  return { targetPath, host, port, open, help }
}

function printHelp() {
  console.log(`Usage: argus [serve] [path] [options]

Watch a YAML architecture file or directory and serve the Argus viewer with live reload.

Arguments:
  path             YAML file or directory to watch (default: ".")

Options:
  -p, --port <n>   Port to listen on (default: 3000)
  --host <addr>    Host interface to bind (default: 127.0.0.1)
  --open           Open the viewer in the default browser
  -h, --help       Show this help message
`)
}

function openBrowser(url: string) {
  const cmd = process.platform === 'darwin' ? 'open' : process.platform === 'win32' ? 'cmd' : 'xdg-open'
  const cmdArgs = process.platform === 'win32' ? ['/c', 'start', '', url] : [url]
  execFile(cmd, cmdArgs, () => {})
}

async function main() {
  const cli = parseArgs(process.argv.slice(2))
  if (cli.help) {
    printHelp()
    return
  }

  const resolvedTarget = path.resolve(cli.targetPath)
  if (!fs.existsSync(resolvedTarget)) {
    console.error(`Error: path not found: ${resolvedTarget}`)
    process.exit(1)
  }

  const here = path.dirname(fileURLToPath(import.meta.url))
  const htmlPath = path.resolve(here, '..', 'dist-client', 'index.html')
  if (!fs.existsSync(htmlPath)) {
    console.error(`Error: built viewer not found at ${htmlPath}. Run "npm run build" first.`)
    process.exit(1)
  }

  const watcher = new DiagramWatcher({ targetPath: resolvedTarget })
  await watcher.start()

  const app = createServerApp({
    watcher,
    targetLabel: path.relative(process.cwd(), resolvedTarget) || '.',
    htmlPath,
  })

  const server = serve({ fetch: app.fetch, hostname: cli.host, port: cli.port }, (info) => {
    const url = `http://${cli.host}:${info.port}`
    const modeNote =
      watcher.mode === 'file'
        ? `single file (${watcher.defaultFile})`
        : `directory (${watcher.listFiles().length} YAML file${watcher.listFiles().length === 1 ? '' : 's'})`
    console.log(`Argus server running at ${url}`)
    console.log(`Watching ${resolvedTarget} — ${modeNote}`)
    if (cli.open) openBrowser(url)
  })

  const shutdown = () => {
    server.close()
    void watcher.close().finally(() => process.exit(0))
  }
  process.on('SIGINT', shutdown)
  process.on('SIGTERM', shutdown)
}

main().catch((err: unknown) => {
  console.error(err instanceof Error ? err.message : String(err))
  process.exit(1)
})
