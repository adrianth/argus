import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { createServerApp, injectServerMeta } from './app.js'
import { DiagramWatcher } from './watcher.js'

const tempDirs: string[] = []
const watchers: DiagramWatcher[] = []

async function makeTempDir(): Promise<string> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'argus-app-test-'))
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

describe('injectServerMeta', () => {
  it('injects the argus-server meta tag before </head> without duplicating', () => {
    const html = '<!doctype html><html><head><title>Argus</title></head><body></body></html>'
    const injected = injectServerMeta(html)
    expect(injected).toContain('<meta name="argus-server" content="1" />')
    expect(injected.indexOf('argus-server')).toBeLessThan(injected.indexOf('</head>'))
    expect(injectServerMeta(injected)).toBe(injected)
  })
})

describe('createServerApp', () => {
  it('serves capabilities, file list, safe file reads, and injected HTML', async () => {
    const dir = await makeTempDir()
    await fs.writeFile(path.join(dir, 'demo.yaml'), 'schemaVersion: "2.0"\n', 'utf8')
    const htmlPath = path.join(dir, 'index.html')
    await fs.writeFile(htmlPath, '<!doctype html><html><head><title>Argus</title></head><body></body></html>', 'utf8')

    const watcher = new DiagramWatcher({ targetPath: dir, debounceMs: 40 })
    watchers.push(watcher)
    await watcher.start()

    const app = createServerApp({ watcher, targetLabel: dir, htmlPath })

    const capsRes = await app.request('/api/capabilities')
    expect(capsRes.status).toBe(200)
    const caps = await capsRes.json()
    expect(caps).toMatchObject({
      mode: 'directory',
      defaultFile: null,
      capabilities: { liveReload: true, fileList: true },
    })

    const filesRes = await app.request('/api/files')
    expect(filesRes.status).toBe(200)
    expect(await filesRes.json()).toEqual({ files: ['demo.yaml'] })

    const fileRes = await app.request('/api/file?path=demo.yaml')
    expect(fileRes.status).toBe(200)
    expect(await fileRes.json()).toMatchObject({
      path: 'demo.yaml',
      yaml: 'schemaVersion: "2.0"\n',
    })

    const badRes = await app.request('/api/file?path=../secret.yaml')
    expect(badRes.status).toBe(404)

    const missingParamRes = await app.request('/api/file')
    expect(missingParamRes.status).toBe(400)

    const htmlRes = await app.request('/')
    expect(htmlRes.status).toBe(200)
    const html = await htmlRes.text()
    expect(html).toContain('<meta name="argus-server" content="1" />')
  })
})
