import path from 'node:path'

const IGNORED_SEGMENTS = new Set(['node_modules', '.git'])

/** Returns true when `filePath` has a `.yaml` or `.yml` extension (case-insensitive). */
export function isYamlFile(filePath: string): boolean {
  return /\.ya?ml$/i.test(filePath)
}

/** Returns true when any path segment is an ignored directory (`.git`, `node_modules`) or hidden dot-entry. */
export function shouldIgnoreRelativePath(relPath: string): boolean {
  const segments = relPath.split(/[\\/]+/).filter(Boolean)
  return segments.some((seg) => IGNORED_SEGMENTS.has(seg) || (seg.startsWith('.') && seg !== '.'))
}

/** Converts an absolute path under `rootDir` to a normalized POSIX relative path. */
export function toPosixRelative(rootDir: string, absPath: string): string {
  return path.relative(rootDir, absPath).split(path.sep).join('/')
}

/**
 * Resolves a user-supplied relative YAML path strictly within `rootDir`.
 * Returns `null` if the path escapes `rootDir`, contains null bytes, targets an ignored segment, or is not YAML.
 */
export function resolveSafeFilePath(rootDir: string, relPath: string): string | null {
  const trimmed = relPath.trim()
  if (!trimmed || trimmed.includes('\0')) return null
  if (path.isAbsolute(trimmed) || /^[a-zA-Z]:/.test(trimmed)) return null

  const resolvedRoot = path.resolve(rootDir)
  const resolvedTarget = path.resolve(resolvedRoot, trimmed)
  const relative = path.relative(resolvedRoot, resolvedTarget)

  if (!relative || relative.startsWith('..') || path.isAbsolute(relative)) return null
  const posixRel = relative.split(path.sep).join('/')
  if (shouldIgnoreRelativePath(posixRel)) return null
  if (!isYamlFile(resolvedTarget)) return null

  return resolvedTarget
}
