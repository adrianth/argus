import { describe, expect, it, vi } from 'vitest'
import { buildFlowUrlSearch, fetchYamlFromUrl, fileNameFromUrl, getFlowUrlParam, getYamlUrlParam, parseYamlUrl } from './urlLoader'

describe('getYamlUrlParam', () => {
  it('returns null when url param is absent or blank', () => {
    expect(getYamlUrlParam('')).toBeNull()
    expect(getYamlUrlParam('?foo=bar')).toBeNull()
    expect(getYamlUrlParam('?url=')).toBeNull()
    expect(getYamlUrlParam('?url=%20%20')).toBeNull()
  })

  it('extracts and trims the url query parameter', () => {
    expect(getYamlUrlParam('?url=https%3A%2F%2Fexample.com%2Farch.yaml')).toBe('https://example.com/arch.yaml')
    expect(getYamlUrlParam('?other=1&url=%20https://example.com/a.yml%20')).toBe('https://example.com/a.yml')
  })
})

describe('flow URL query parameter helpers', () => {
  it('returns null when flow param is absent or blank', () => {
    expect(getFlowUrlParam('')).toBeNull()
    expect(getFlowUrlParam('?foo=bar')).toBeNull()
    expect(getFlowUrlParam('?flow=')).toBeNull()
    expect(getFlowUrlParam('?flow=%20%20')).toBeNull()
  })

  it('extracts and trims the flow query parameter', () => {
    expect(getFlowUrlParam('?flow=checkout')).toBe('checkout')
    expect(getFlowUrlParam('?file=a.yaml&flow=%20order-flow%20')).toBe('order-flow')
  })

  it('sets, updates, and removes ?flow= while preserving other query parameters', () => {
    expect(buildFlowUrlSearch('', 'checkout')).toBe('?flow=checkout')
    expect(buildFlowUrlSearch('?file=a.yaml', 'order flow')).toBe('?file=a.yaml&flow=order+flow')
    expect(buildFlowUrlSearch('?file=a.yaml&flow=old', 'new')).toBe('?file=a.yaml&flow=new')
    expect(buildFlowUrlSearch('?file=a.yaml&flow=checkout', null)).toBe('?file=a.yaml')
    expect(buildFlowUrlSearch('?flow=checkout', '   ')).toBe('')
  })
})

describe('parseYamlUrl', () => {
  const base = 'https://viewer.example.com/argus/'

  it('accepts absolute http/https URLs and relative paths', () => {
    expect(parseYamlUrl('https://example.com/arch.yaml', base).toString()).toBe('https://example.com/arch.yaml')
    expect(parseYamlUrl('http://localhost:8080/arch.yml', base).toString()).toBe('http://localhost:8080/arch.yml')
    expect(parseYamlUrl('./samples/arch.yaml', base).toString()).toBe('https://viewer.example.com/argus/samples/arch.yaml')
  })

  it('rejects unsupported protocols and malformed URLs', () => {
    expect(() => parseYamlUrl('javascript:alert(1)', base)).toThrow(/Unsupported URL protocol/)
    expect(() => parseYamlUrl('file:///etc/passwd', base)).toThrow(/Unsupported URL protocol/)
    expect(() => parseYamlUrl('http://[invalid', base)).toThrow(/Invalid YAML URL/)
  })
})

describe('fileNameFromUrl', () => {
  it('derives the file name from the URL path or falls back', () => {
    expect(fileNameFromUrl(new URL('https://example.com/path/to/my%20arch.yaml'))).toBe('my arch.yaml')
    expect(fileNameFromUrl(new URL('https://example.com/'))).toBe('architecture.yaml')
  })
})

describe('fetchYamlFromUrl', () => {
  const base = 'https://viewer.example.com/'

  it('downloads YAML and returns fileName and yaml text', async () => {
    const mockFetch = vi.fn<typeof fetch>().mockResolvedValue(
      new Response('schemaVersion: "1.0"\n', { status: 200 }),
    )
    const controller = new AbortController()
    const result = await fetchYamlFromUrl('https://example.com/dir/system.yaml', base, controller.signal, mockFetch)

    expect(mockFetch).toHaveBeenCalledWith('https://example.com/dir/system.yaml', { signal: controller.signal })
    expect(result).toEqual({
      fileName: 'system.yaml',
      yaml: 'schemaVersion: "1.0"\n',
    })
  })

  it('throws on non-OK HTTP responses', async () => {
    const mockFetch = vi.fn<typeof fetch>().mockResolvedValue(
      new Response('Not Found', { status: 404, statusText: 'Not Found' }),
    )
    await expect(fetchYamlFromUrl('https://example.com/missing.yaml', base, undefined, mockFetch)).rejects.toThrow(
      'Failed to download YAML (404 Not Found).',
    )
  })

  it('throws when the downloaded YAML is empty', async () => {
    const mockFetch = vi.fn<typeof fetch>().mockResolvedValue(
      new Response('   \n  ', { status: 200 }),
    )
    await expect(fetchYamlFromUrl('https://example.com/empty.yaml', base, undefined, mockFetch)).rejects.toThrow(
      'Downloaded YAML file is empty.',
    )
  })
})
