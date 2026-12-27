import type { LayoutKind } from './layout'
import type { ExtensionSnapshot } from './extensions'

export interface ExportPayload {
  fileName: string
  yaml: string
  view: { layout: LayoutKind; collapsed: string[]; perspective?: string; flow?: string }
  /** Present only when server policy permits exporting normalized extension observations. */
  extensions?: ExtensionSnapshot
}

export const DATA_ELEMENT_ID = 'argus-data'

const SERVER_META_RE = /[ \t]*<meta\b[^>]*\bname=["']argus-server["'][^>]*\/?>[ \t]*\r?\n?/gi

// Captured before React mounts, so it is the pristine single-file page.
const TEMPLATE_HTML: string =
  typeof document !== 'undefined' ? '<!doctype html>\n' + document.documentElement.outerHTML : ''

export function readEmbeddedPayload(): ExportPayload | null {
  const el = document.getElementById(DATA_ELEMENT_ID)
  if (!el?.textContent) return null
  try {
    return JSON.parse(el.textContent) as ExportPayload
  } catch {
    return null
  }
}

const escapeHtml = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')

export function buildExportHtml(template: string, payload: ExportPayload, title: string): string {
  const json = JSON.stringify(payload).replace(/</g, '\\u003c').replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029')
  const dataTag = `<script id="${DATA_ELEMENT_ID}" type="application/json">${json}<\/script>`
  const cleaned = template.replace(SERVER_META_RE, '')
  const withTitle = cleaned.replace(/<title>[^<]*<\/title>/, () => `<title>${escapeHtml(title)}</title>`)
  // The inlined bundle may itself contain "</body>", so insert before the last one.
  const at = withTitle.lastIndexOf('</body>')
  return at < 0 ? withTitle + dataTag : withTitle.slice(0, at) + dataTag + withTitle.slice(at)
}

/** Export only works from the production build, where the page is one self-contained file. */
export const canExport = !import.meta.env.DEV

export function downloadExport(payload: ExportPayload, title: string, baseName: string) {
  const html = buildExportHtml(TEMPLATE_HTML, payload, title)
  const url = URL.createObjectURL(new Blob([html], { type: 'text/html' }))
  const a = document.createElement('a')
  a.href = url
  a.download = `${baseName}.html`
  a.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}
