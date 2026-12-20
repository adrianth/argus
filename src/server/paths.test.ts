import path from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  compareDiagramFilePaths,
  isYamlFile,
  resolveSafeFilePath,
  shouldIgnoreRelativePath,
  toPosixRelative,
} from './paths.js'

describe('isYamlFile', () => {
  it('accepts .yaml and .yml case-insensitively', () => {
    expect(isYamlFile('arch.yaml')).toBe(true)
    expect(isYamlFile('arch.yml')).toBe(true)
    expect(isYamlFile('nested/ARCH.YAML')).toBe(true)
    expect(isYamlFile('arch.json')).toBe(false)
    expect(isYamlFile('yaml')).toBe(false)
  })
})

describe('shouldIgnoreRelativePath', () => {
  it('ignores node_modules, .git, and hidden dotfiles/directories', () => {
    expect(shouldIgnoreRelativePath('node_modules/pkg/a.yaml')).toBe(true)
    expect(shouldIgnoreRelativePath('.git/config.yaml')).toBe(true)
    expect(shouldIgnoreRelativePath('.hidden/arch.yaml')).toBe(true)
    expect(shouldIgnoreRelativePath('sub/.secret.yaml')).toBe(true)
    expect(shouldIgnoreRelativePath('sub/arch.yaml')).toBe(false)
    expect(shouldIgnoreRelativePath('arch.yaml')).toBe(false)
  })
})

describe('resolveSafeFilePath', () => {
  const root = path.resolve('/tmp/argus-root')

  it('resolves valid relative YAML files inside root', () => {
    expect(resolveSafeFilePath(root, 'arch.yaml')).toBe(path.join(root, 'arch.yaml'))
    expect(resolveSafeFilePath(root, 'nested/sub/arch.yml')).toBe(path.join(root, 'nested/sub/arch.yml'))
  })

  it('rejects path traversal, absolute paths, non-YAML files, and hidden paths', () => {
    expect(resolveSafeFilePath(root, '../secret.yaml')).toBeNull()
    expect(resolveSafeFilePath(root, 'sub/../../secret.yaml')).toBeNull()
    expect(resolveSafeFilePath(root, '/etc/passwd.yaml')).toBeNull()
    expect(resolveSafeFilePath(root, 'C:\\secret.yaml')).toBeNull()
    expect(resolveSafeFilePath(root, 'arch.txt')).toBeNull()
    expect(resolveSafeFilePath(root, '.env.yaml')).toBeNull()
    expect(resolveSafeFilePath(root, 'node_modules/a.yaml')).toBeNull()
    expect(resolveSafeFilePath(root, 'arch.yaml\0.txt')).toBeNull()
    expect(resolveSafeFilePath(root, '')).toBeNull()
  })
})

describe('toPosixRelative', () => {
  it('returns forward-slash relative paths', () => {
    const root = path.resolve('/tmp/argus-root')
    expect(toPosixRelative(root, path.join(root, 'a', 'b.yaml'))).toBe('a/b.yaml')
  })
})

describe('compareDiagramFilePaths', () => {
  it('sorts files in a directory before folders, both alphabetically at each level', () => {
    const input = [
      'z-dir/b.yaml',
      'a-dir/sub/x.yaml',
      'a-dir/z.yaml',
      'a-dir/a.yaml',
      'z.yaml',
      'a.yaml',
    ]
    expect([...input].sort(compareDiagramFilePaths)).toEqual([
      'a.yaml',
      'z.yaml',
      'a-dir/a.yaml',
      'a-dir/z.yaml',
      'a-dir/sub/x.yaml',
      'z-dir/b.yaml',
    ])
  })
})
