import fs from 'node:fs/promises'
import { Hono, type Context } from 'hono'
import { streamSSE } from 'hono/streaming'
import type { ExtensionSnapshotProvider } from './extensionTypes.js'
import type { DiagramWatcher, WatchMode } from './watcher.js'

export const SERVER_API_VERSION = '1.1'
export const SERVER_META_TAG = '<meta name="argus-server" content="1" />'

export interface ServerCapabilitiesResponse {
  version: string
  mode: WatchMode
  target: string
  defaultFile: string | null
  capabilities: {
    liveReload: boolean
    fileList: boolean
    extensions: boolean
  }
}

export interface CreateServerAppOptions {
  watcher: DiagramWatcher
  targetLabel: string
  /** Path to the built standalone `dist-client/index.html`. Omit in API-only dev proxy mode. */
  htmlPath?: string
  /** Keep-alive interval in ms for SSE connections (defaults to 25000). */
  sseKeepAliveMs?: number
  extensionProvider?: ExtensionSnapshotProvider
}

/** Injects the server-mode `<meta>` hint into an HTML document without modifying the source file on disk. */
export function injectServerMeta(html: string): string {
  if (/name=["']argus-server["']/i.test(html)) return html
  const idx = html.search(/<\/head>/i)
  if (idx < 0) return `${SERVER_META_TAG}\n${html}`
  return `${html.slice(0, idx)}  ${SERVER_META_TAG}\n${html.slice(idx)}`
}

export function createServerApp(options: CreateServerAppOptions): Hono {
  const { watcher, targetLabel, htmlPath, sseKeepAliveMs = 25_000, extensionProvider } = options
  const app = new Hono()

  app.get('/api/capabilities', (c) => {
    const payload: ServerCapabilitiesResponse = {
      version: SERVER_API_VERSION,
      mode: watcher.mode,
      target: targetLabel,
      defaultFile: watcher.defaultFile,
      capabilities: {
        liveReload: true,
        fileList: watcher.mode === 'directory',
        extensions: extensionProvider?.enabled ?? false,
      },
    }
    return c.json(payload)
  })

  app.get('/api/files', (c) => {
    return c.json({ files: watcher.listFiles() })
  })

  app.get('/api/file', async (c) => {
    const filePath = c.req.query('path')?.trim() ?? ''
    if (!filePath) {
      return c.json({ error: 'Missing required "path" query parameter.' }, 400)
    }
    const payload = await watcher.readFile(filePath)
    if (!payload) {
      return c.json({ error: `File not found: ${filePath}` }, 404)
    }
    return c.json(payload)
  })

  const extensionSnapshot = async (c: Context, refresh: boolean) => {
    if (!extensionProvider?.enabled) return c.json({ error: 'No extensions are enabled.' }, 404)
    const filePath = c.req.query('file')?.trim() ?? ''
    if (!filePath) return c.json({ error: 'Missing required "file" query parameter.' }, 400)
    if (!(await watcher.readFile(filePath))) return c.json({ error: `File not found: ${filePath}` }, 404)
    try {
      const snapshot = await extensionProvider.getSnapshot(filePath, { refresh })
      return c.json({ snapshot, exportableExtensionIds: extensionProvider.exportableExtensionIds })
    } catch (error) {
      return c.json({ error: error instanceof Error ? error.message : String(error) }, 500)
    }
  }

  app.get('/api/extensions/snapshot', (c) => extensionSnapshot(c, false))
  app.post('/api/extensions/refresh', (c) => extensionSnapshot(c, true))

  app.get('/api/events', (c) => {
    const requestedFile = c.req.query('file')?.trim() || watcher.defaultFile || ''

    return streamSSE(c, async (stream) => {
      let closed = false
      const unsubscribers: Array<() => void> = []

      const sendEvent = (event: string, data: unknown) => {
        if (closed) return
        void stream.writeSSE({ event, data: JSON.stringify(data) }).catch(() => {
          closed = true
        })
      }

      if (requestedFile) {
        unsubscribers.push(
          watcher.subscribeFile(requestedFile, (payload) => {
            sendEvent('file-changed', payload)
          }),
        )
      }

      if (watcher.mode === 'directory') {
        unsubscribers.push(
          watcher.subscribeFilesList((files) => {
            sendEvent('files-updated', { files })
          }),
        )
      }

      const keepAlive = setInterval(() => {
        if (closed) return
        void stream.write(': keep-alive\n\n').catch(() => {
          closed = true
        })
      }, sseKeepAliveMs)

      await stream.writeSSE({
        event: 'ready',
        data: JSON.stringify({ file: requestedFile || null }),
      })

      await new Promise<void>((resolve) => {
        stream.onAbort(() => {
          closed = true
          clearInterval(keepAlive)
          for (const unsub of unsubscribers) unsub()
          resolve()
        })
      })
    })
  })

  if (htmlPath) {
    const serveHtml = async (c: Context) => {
      try {
        const raw = await fs.readFile(htmlPath, 'utf8')
        c.header('Cache-Control', 'no-cache')
        return c.html(injectServerMeta(raw))
      } catch {
        return c.html(
          '<h1>Argus viewer build not found</h1><p>Run <code>npm run build</code> first to build <code>dist-client/index.html</code>.</p>',
          500,
        )
      }
    }

    app.get('/', (c) => serveHtml(c))
    app.get('/index.html', (c) => serveHtml(c))
  }

  return app
}
