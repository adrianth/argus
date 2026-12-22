#!/usr/bin/env node
import { execFile } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { serve } from '@hono/node-server'
import { createServerApp } from './app.js'
import { DiagramWatcher } from './watcher.js'

export interface CliArgs {
  targetPath: string | null
  host: string
  port: number
  open: boolean
  help: boolean
  version: boolean
}

export class CliUsageError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'CliUsageError'
  }
}

export const USAGE_TEXT = `Usage: argus [serve] <path> [options]

Watch a YAML architecture file or directory and serve the Argus viewer with live reload.

Arguments:
  path             YAML file or directory to watch

Options:
  -p, --port <n>   Port to listen on (default: 1955)
  --host <addr>    Host interface to bind (default: 127.0.0.1)
  --open           Open the viewer in the default browser
  -v, --version    Show version number
  -h, --help       Show this help message

Examples:
  argus diagrams/
  argus path/to/architecture.yaml --port 3000 --open
`

export function parseArgs(argv: string[]): CliArgs {
  const args = [...argv]
  if (args[0] === 'serve') args.shift()

  let targetPath: string | null = null
  let host = '127.0.0.1'
  let port = 1955
  let open = false
  let help = false
  let version = false

  for (let i = 0; i < args.length; i++) {
    const arg = args[i]
    if (arg === '-h' || arg === '--help') {
      help = true
    } else if (arg === '-v' || arg === '--version') {
      version = true
    } else if (arg === '--open') {
      open = true
    } else if (arg === '-p' || arg === '--port') {
      const next = args[++i]
      const parsed = Number(next)
      if (!Number.isInteger(parsed) || parsed < 1 || parsed > 65535) {
        throw new CliUsageError(`Invalid port: ${next ?? ''}`)
      }
      port = parsed
    } else if (arg === '--host') {
      const next = args[++i]
      if (!next) throw new CliUsageError('Missing value for --host')
      host = next
    } else if (!arg.startsWith('-')) {
      if (targetPath !== null) {
        throw new CliUsageError(`Unexpected argument: ${arg}`)
      }
      targetPath = arg
    } else {
      throw new CliUsageError(`Unknown option: ${arg}`)
    }
  }

  return { targetPath, host, port, open, help, version }
}

function readPackageVersion(): string {
  const here = path.dirname(fileURLToPath(import.meta.url))
  const pkgPath = path.resolve(here, '..', 'package.json')
  try {
    const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8')) as { version?: unknown }
    return typeof pkg.version === 'string' ? pkg.version : 'unknown'
  } catch {
    return 'unknown'
  }
}

function printHelp() {
  console.log(USAGE_TEXT)
}

function openBrowser(url: string) {
  const cmd = process.platform === 'darwin' ? 'open' : process.platform === 'win32' ? 'cmd' : 'xdg-open'
  const cmdArgs = process.platform === 'win32' ? ['/c', 'start', '', url] : [url]
  execFile(cmd, cmdArgs, () => {})
}

async function main() {
  const rawArgs = process.argv.slice(2)
  if (rawArgs.length === 0) {
    printHelp()
    return
  }

  const cli = parseArgs(rawArgs)
  if (cli.help) {
    printHelp()
    return
  }
  if (cli.version) {
    console.log(readPackageVersion())
    return
  }
  if (!cli.targetPath) {
    throw new CliUsageError('Missing required <path> argument.')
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

function isDirectEntrypoint(): boolean {
  const invoked = process.argv[1]
  if (!invoked) return false
  try {
    return fs.realpathSync(invoked) === fs.realpathSync(fileURLToPath(import.meta.url))
  } catch {
    return false
  }
}

if (isDirectEntrypoint()) {
  main().catch((err: unknown) => {
    if (err instanceof CliUsageError) {
      console.error(`Error: ${err.message}\n\n${USAGE_TEXT}`)
    } else {
      console.error(err instanceof Error ? err.message : String(err))
    }
    process.exit(1)
  })
}
