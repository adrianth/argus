export const URL_QUERY_PARAM = 'url'
export const FLOW_QUERY_PARAM = 'flow'

export interface LoadedYaml {
  fileName: string
  yaml: string
}

/** Extracts and trims the `url` query parameter from a URL search string, or returns null if absent/empty. */
export function getYamlUrlParam(search: string): string | null {
  const raw = new URLSearchParams(search).get(URL_QUERY_PARAM)?.trim()
  return raw ? raw : null
}

/** Extracts and trims the `flow` query parameter from a URL search string, or returns null if absent/empty. */
export function getFlowUrlParam(search: string): string | null {
  const raw = new URLSearchParams(search).get(FLOW_QUERY_PARAM)?.trim()
  return raw ? raw : null
}

/** Updates or removes `?flow=` in a URL search string while preserving other query parameters. */
export function buildFlowUrlSearch(currentSearch: string, flowId: string | null): string {
  const params = new URLSearchParams(currentSearch)
  const trimmed = flowId?.trim()
  if (trimmed) {
    params.set(FLOW_QUERY_PARAM, trimmed)
  } else {
    params.delete(FLOW_QUERY_PARAM)
  }
  const encoded = params.toString()
  return encoded ? `?${encoded}` : ''
}

/** Validates and resolves a YAML URL against a base href, allowing only http and https protocols. */
export function parseYamlUrl(rawUrl: string, baseHref: string): URL {
  let parsed: URL
  try {
    parsed = new URL(rawUrl, baseHref)
  } catch {
    throw new Error(`Invalid YAML URL: ${rawUrl}`)
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error(`Unsupported URL protocol "${parsed.protocol}". Only http and https are supported.`)
  }
  return parsed
}

/** Derives a file name from a parsed URL's pathname, falling back to `architecture.yaml`. */
export function fileNameFromUrl(url: URL): string {
  const segment = url.pathname.split('/').filter(Boolean).pop()
  if (!segment) return 'architecture.yaml'
  try {
    return decodeURIComponent(segment)
  } catch {
    return segment
  }
}

/** Downloads a YAML file from the given URL and returns its file name and text contents. */
export async function fetchYamlFromUrl(
  rawUrl: string,
  baseHref: string,
  signal?: AbortSignal,
  fetchFn: typeof fetch = fetch,
): Promise<LoadedYaml> {
  const parsed = parseYamlUrl(rawUrl, baseHref)
  const response = await fetchFn(parsed.toString(), { signal })
  if (!response.ok) {
    throw new Error(`Failed to download YAML (${response.status} ${response.statusText || 'HTTP error'}).`)
  }
  const yaml = await response.text()
  if (!yaml.trim()) {
    throw new Error('Downloaded YAML file is empty.')
  }
  return { fileName: fileNameFromUrl(parsed), yaml }
}
