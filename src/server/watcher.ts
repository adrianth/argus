import fs from 'node:fs/promises'
import path from 'node:path'
import chokidar, { type FSWatcher } from 'chokidar'
import { compareDiagramFilePaths, isYamlFile, resolveSafeFilePath, shouldIgnoreRelativePath, toPosixRelative } from './paths.js'

export type WatchMode = 'file' | 'directory'

export interface FilePayload {
  path: string
  yaml: string
  mtimeMs: number
}

export type FileChangeListener = (payload: FilePayload) => void
export type FilesListListener = (files: string[]) => void

export interface DiagramWatcherOptions {
  targetPath: string
  debounceMs?: number
}

export class DiagramWatcher {
  readonly targetPath: string
  private readonly debounceMs: number
  private modeValue: WatchMode = 'directory'
  private rootDir = ''
  private realRootDir = ''
  private singleFileRel: string | null = null
  private watcher: FSWatcher | null = null
  private ready = false
  private readonly files = new Set<string>()
  private readonly fileListeners = new Map<string, Set<FileChangeListener>>()
  private readonly filesListListeners = new Set<FilesListListener>()
  private readonly debounceTimers = new Map<string, ReturnType<typeof setTimeout>>()

  constructor(options: DiagramWatcherOptions) {
    this.targetPath = path.resolve(options.targetPath)
    this.debounceMs = options.debounceMs ?? 150
  }

  get mode(): WatchMode {
    return this.modeValue
  }

  get defaultFile(): string | null {
    return this.singleFileRel
  }

  get root(): string {
    return this.rootDir
  }

  async start(): Promise<void> {
    const stat = await fs.stat(this.targetPath)
    if (stat.isFile()) {
      this.modeValue = 'file'
      this.rootDir = path.dirname(this.targetPath)
      this.realRootDir = await fs.realpath(this.rootDir)
      this.singleFileRel = path.basename(this.targetPath)
      this.files.add(this.singleFileRel)
    } else if (stat.isDirectory()) {
      this.modeValue = 'directory'
      this.rootDir = this.targetPath
      this.realRootDir = await fs.realpath(this.rootDir)
      this.singleFileRel = null
    } else {
      throw new Error(`Unsupported watch target: ${this.targetPath}`)
    }

    const ignored =
      this.modeValue === 'directory'
        ? (watchedPath: string, stats?: { isFile(): boolean }) => {
            if (watchedPath === this.rootDir) return false
            const rel = toPosixRelative(this.rootDir, watchedPath)
            if (shouldIgnoreRelativePath(rel)) return true
            if (stats?.isFile() && !isYamlFile(rel)) return true
            return false
          }
        : undefined

    this.watcher = chokidar.watch(this.targetPath, {
      ignored,
      ignoreInitial: false,
      awaitWriteFinish: {
        stabilityThreshold: 120,
        pollInterval: 30,
      },
    })

    const readyPromise = new Promise<void>((resolve, reject) => {
      this.watcher!.once('ready', () => {
        this.ready = true
        resolve()
      })
      this.watcher!.once('error', reject)
    })

    this.watcher.on('add', (absPath) => this.handleAddOrChange(absPath, 'add'))
    this.watcher.on('change', (absPath) => this.handleAddOrChange(absPath, 'change'))
    this.watcher.on('unlink', (absPath) => this.handleUnlink(absPath))

    await readyPromise
  }

  async close(): Promise<void> {
    for (const timer of this.debounceTimers.values()) {
      clearTimeout(timer)
    }
    this.debounceTimers.clear()
    this.fileListeners.clear()
    this.filesListListeners.clear()
    if (this.watcher) {
      await this.watcher.close()
      this.watcher = null
    }
  }

  listFiles(): string[] {
    return Array.from(this.files).sort(compareDiagramFilePaths)
  }

  async readFile(relPath: string): Promise<FilePayload | null> {
    const resolved = this.resolveTargetFile(relPath)
    if (!resolved) return null

    try {
      const realFile = await fs.realpath(resolved.absPath)
      const relFromRealRoot = path.relative(this.realRootDir, realFile)
      if (!relFromRealRoot || relFromRealRoot.startsWith('..') || path.isAbsolute(relFromRealRoot)) {
        return null
      }
      const [yaml, stat] = await Promise.all([fs.readFile(realFile, 'utf8'), fs.stat(realFile)])
      if (!stat.isFile()) return null
      return {
        path: resolved.relPath,
        yaml,
        mtimeMs: stat.mtimeMs,
      }
    } catch {
      return null
    }
  }

  subscribeFile(relPath: string, listener: FileChangeListener): () => void {
    const normalized = this.normalizeRelPath(relPath)
    if (!normalized) return () => {}

    let set = this.fileListeners.get(normalized)
    if (!set) {
      set = new Set()
      this.fileListeners.set(normalized, set)
    }
    set.add(listener)

    return () => {
      const existing = this.fileListeners.get(normalized)
      if (!existing) return
      existing.delete(listener)
      if (existing.size === 0) this.fileListeners.delete(normalized)
    }
  }

  subscribeFilesList(listener: FilesListListener): () => void {
    this.filesListListeners.add(listener)
    return () => {
      this.filesListListeners.delete(listener)
    }
  }

  private normalizeRelPath(relPath: string): string | null {
    const resolved = this.resolveTargetFile(relPath)
    return resolved ? resolved.relPath : null
  }

  private resolveTargetFile(relPath: string): { absPath: string; relPath: string } | null {
    if (this.modeValue === 'file') {
      if (!this.singleFileRel) return null
      if (relPath !== this.singleFileRel) return null
      return { absPath: this.targetPath, relPath: this.singleFileRel }
    }
    const absPath = resolveSafeFilePath(this.rootDir, relPath)
    if (!absPath) return null
    return { absPath, relPath: toPosixRelative(this.rootDir, absPath) }
  }

  private handleAddOrChange(absPath: string, event: 'add' | 'change'): void {
    const relPath =
      this.modeValue === 'file' ? this.singleFileRel : toPosixRelative(this.rootDir, path.resolve(absPath))
    if (!relPath) return
    if (this.modeValue === 'directory') {
      if (!isYamlFile(relPath) || shouldIgnoreRelativePath(relPath)) return
    }

    const added = !this.files.has(relPath)
    if (added) {
      this.files.add(relPath)
    }

    if (!this.ready) return

    if (event === 'add' && added && this.modeValue === 'directory') {
      this.emitFilesList()
    }

    if (this.fileListeners.has(relPath)) {
      this.scheduleFileEmit(relPath)
    }
  }

  private handleUnlink(absPath: string): void {
    if (this.modeValue !== 'directory') return
    const relPath = toPosixRelative(this.rootDir, path.resolve(absPath))
    if (!this.files.delete(relPath)) return
    if (this.ready) {
      this.emitFilesList()
    }
  }

  private emitFilesList(): void {
    const files = this.listFiles()
    for (const listener of this.filesListListeners) {
      listener(files)
    }
  }

  private scheduleFileEmit(relPath: string): void {
    const prev = this.debounceTimers.get(relPath)
    if (prev) clearTimeout(prev)

    const timer = setTimeout(() => {
      this.debounceTimers.delete(relPath)
      void this.readFile(relPath).then((payload) => {
        if (!payload) return
        const listeners = this.fileListeners.get(relPath)
        if (!listeners) return
        for (const listener of listeners) {
          listener(payload)
        }
      })
    }, this.debounceMs)

    this.debounceTimers.set(relPath, timer)
  }
}
