import { execFileSync } from 'node:child_process'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { CliUsageError, formatWatchMessage, parseArgs } from './cli.js'

const here = path.dirname(fileURLToPath(import.meta.url))
const cliBin = path.resolve(here, '..', '..', 'dist-server', 'cli.js')

describe('parseArgs', () => {
  it('leaves targetPath null when no path is given', () => {
    expect(parseArgs([])).toMatchObject({ targetPath: null, configPath: null, help: false, version: false })
    expect(parseArgs(['serve'])).toMatchObject({ targetPath: null })
    expect(parseArgs(['--open'])).toMatchObject({ targetPath: null, open: true })
  })

  it('parses target path and options', () => {
    expect(parseArgs(['diagrams/', '-p', '3000', '--host', '0.0.0.0', '--config', 'argus.config.yaml', '--open'])).toEqual({
      targetPath: 'diagrams/',
      port: 3000,
      host: '0.0.0.0',
      configPath: 'argus.config.yaml',
      open: true,
      help: false,
      version: false,
    })
  })

  it('throws CliUsageError on invalid arguments', () => {
    expect(() => parseArgs(['--bogus'])).toThrow(CliUsageError)
    expect(() => parseArgs(['--port', 'abc'])).toThrow(CliUsageError)
    expect(() => parseArgs(['--host'])).toThrow(CliUsageError)
    expect(() => parseArgs(['--config'])).toThrow(CliUsageError)
    expect(() => parseArgs(['a.yaml', 'b.yaml'])).toThrow(CliUsageError)
  })
})

describe('formatWatchMessage', () => {
  it('describes a single-file target by file name', () => {
    expect(formatWatchMessage('/tmp/architecture.yaml', 'file')).toBe('Watching single file architecture.yaml')
  })

  it('describes a directory target with the YAML file count', () => {
    expect(formatWatchMessage('/tmp/diagrams', 'directory', 0)).toBe('Watching directory diagrams (0 YAML files)')
    expect(formatWatchMessage('/tmp/diagrams', 'directory', 1)).toBe('Watching directory diagrams (1 YAML file)')
    expect(formatWatchMessage('/tmp/diagrams', 'directory', 2)).toBe('Watching directory diagrams (2 YAML files)')
  })
})

describe('cli executable usage output', () => {
  it('prints usage when run with no arguments', () => {
    const stdout = execFileSync(process.execPath, [cliBin], { encoding: 'utf8' })
    expect(stdout).toContain('Usage: argus [serve] <path> [options]')
  })

  it('prints error and usage for unknown options', () => {
    let exitCode = 0
    let stderr = ''
    try {
      execFileSync(process.execPath, [cliBin, '--unknown'], { encoding: 'utf8', stdio: 'pipe' })
    } catch (err) {
      const e = err as { status?: number; stderr?: string }
      exitCode = e.status ?? -1
      stderr = e.stderr ?? ''
    }
    expect(exitCode).toBe(1)
    expect(stderr).toContain('Error: Unknown option: --unknown')
    expect(stderr).toContain('Usage: argus [serve] <path> [options]')
  })

  it('prints error and usage when options are given without a path', () => {
    let exitCode = 0
    let stderr = ''
    try {
      execFileSync(process.execPath, [cliBin, '--open'], { encoding: 'utf8', stdio: 'pipe' })
    } catch (err) {
      const e = err as { status?: number; stderr?: string }
      exitCode = e.status ?? -1
      stderr = e.stderr ?? ''
    }
    expect(exitCode).toBe(1)
    expect(stderr).toContain('Error: Missing required <path> argument.')
    expect(stderr).toContain('Usage: argus [serve] <path> [options]')
  })
})
