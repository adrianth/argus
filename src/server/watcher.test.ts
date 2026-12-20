import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { DiagramWatcher, type FilePayload } from './watcher.js'

const tempDirs: string[] = []
const watchers: DiagramWatcher[] = []

async function makeTempDir(): Promise<string> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'argus-watcher-test-'))
  tempDirs.push(dir)
  return dir
}

afterEach(async () => {
  while (watchers.length > 0) {
    await watchers.pop()!.close()
  }
  while (tempDirs.length > 0) {
    await fs.rm(tempDirs.pop()!, { recursive: true, force: true })
  }
})

describe('DiagramWatcher', () => {
  it('lists nested YAML files, ignores hidden/non-YAML files, and pushes live edits in directory mode', async () => {
    const dir = await makeTempDir()
    await fs.mkdir(path.join(dir, 'alpha'), { recursive: true })
    await fs.mkdir(path.join(dir, 'nested'), { recursive: true })
    await fs.mkdir(path.join(dir, '.hidden'), { recursive: true })
    await fs.writeFile(path.join(dir, 'z.yaml'), 'schemaVersion: "2.0"\n', 'utf8')
    await fs.writeFile(path.join(dir, 'a.yaml'), 'schemaVersion: "2.0"\n', 'utf8')
    await fs.writeFile(path.join(dir, 'alpha', 'c.yaml'), 'schemaVersion: "2.0"\n', 'utf8')
    await fs.writeFile(path.join(dir, 'nested', 'b.yml'), 'schemaVersion: "2.0"\n', 'utf8')
    await fs.writeFile(path.join(dir, 'notes.txt'), 'ignored', 'utf8')
    await fs.writeFile(path.join(dir, '.hidden', 'secret.yaml'), 'ignored', 'utf8')

    const watcher = new DiagramWatcher({ targetPath: dir, debounceMs: 50 })
    watchers.push(watcher)
    await watcher.start()

    expect(watcher.mode).toBe('directory')
    expect(watcher.listFiles()).toEqual(['a.yaml', 'z.yaml', 'alpha/c.yaml', 'nested/b.yml'])

    const initial = await watcher.readFile('a.yaml')
    expect(initial?.yaml).toContain('schemaVersion: "2.0"')
    expect(await watcher.readFile('../outside.yaml')).toBeNull()

    const changePromise = new Promise<FilePayload>((resolve) => {
      watcher.subscribeFile('a.yaml', resolve)
    })

    await fs.writeFile(path.join(dir, 'a.yaml'), 'schemaVersion: "2.0"\ndocument:\n  name: Updated\n', 'utf8')
    const changed = await changePromise
    expect(changed.path).toBe('a.yaml')
    expect(changed.yaml).toContain('name: Updated')
  })

  it('watches a single file directly in file mode', async () => {
    const dir = await makeTempDir()
    const filePath = path.join(dir, 'single.yaml')
    await fs.writeFile(filePath, 'schemaVersion: "2.0"\n', 'utf8')

    const watcher = new DiagramWatcher({ targetPath: filePath, debounceMs: 50 })
    watchers.push(watcher)
    await watcher.start()

    expect(watcher.mode).toBe('file')
    expect(watcher.defaultFile).toBe('single.yaml')
    expect(watcher.listFiles()).toEqual(['single.yaml'])

    const changePromise = new Promise<FilePayload>((resolve) => {
      watcher.subscribeFile('single.yaml', resolve)
    })

    await fs.writeFile(filePath, 'schemaVersion: "2.0"\ndocument:\n  name: SingleUpdated\n', 'utf8')
    const changed = await changePromise
    expect(changed.path).toBe('single.yaml')
    expect(changed.yaml).toContain('SingleUpdated')
  })
})
