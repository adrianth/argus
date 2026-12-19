import { useEffect, useMemo, useRef, useState, type CSSProperties } from 'react'
import { createPortal } from 'react-dom'
import { Marked, type Tokens } from 'marked'
import type { Artifact } from '../model'
import { UiIcon } from '../icons'
import { useResolvedTheme } from '../theme'

const HTML_ESCAPE: Record<string, string> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;',
}

function escapeHtml(text: string): string {
  return text.replace(/[&<>"']/g, (ch) => HTML_ESCAPE[ch])
}

function sanitizeHref(href: string | null | undefined, allowMailto = true): string | null {
  if (!href) return null
  const trimmed = href.trim()
  if (!trimmed) return null
  if (trimmed.startsWith('#') || trimmed.startsWith('/') || trimmed.startsWith('./') || trimmed.startsWith('../')) {
    return trimmed
  }
  const normalized = trimmed.replace(/[\u0000-\u001f\u007f\s]+/g, '')
  const schemeMatch = /^([a-zA-Z][a-zA-Z0-9+.-]*):/.exec(normalized)
  if (!schemeMatch) return trimmed
  const scheme = schemeMatch[1].toLowerCase()
  if (scheme === 'http' || scheme === 'https') return trimmed
  if (allowMailto && scheme === 'mailto') return trimmed
  return null
}

const markdownParser = new Marked({
  gfm: true,
  breaks: false,
  renderer: {
    html({ text }: Tokens.HTML | Tokens.Tag) {
      return escapeHtml(text)
    },
    link({ href, title, tokens }: Tokens.Link) {
      const label = this.parser.parseInline(tokens)
      const safeHref = sanitizeHref(href, true)
      if (!safeHref) return label
      const titleAttr = title ? ` title="${escapeHtml(title)}"` : ''
      const externalAttrs = isHttpUri(safeHref) ? ' target="_blank" rel="noopener noreferrer"' : ''
      return `<a href="${escapeHtml(safeHref)}"${titleAttr}${externalAttrs}>${label}</a>`
    },
    image({ href, title, text }: Tokens.Image) {
      const safeHref = sanitizeHref(href, false)
      const alt = escapeHtml(text)
      if (!safeHref) return alt
      const titleAttr = title ? ` title="${escapeHtml(title)}"` : ''
      return `<img src="${escapeHtml(safeHref)}" alt="${alt}"${titleAttr}>`
    },
  },
})

export function isMermaidArtifact(artifact: Pick<Artifact, 'type' | 'format'>): boolean {
  return [artifact.type, artifact.format].some((v) => v?.trim().toLowerCase() === 'mermaid')
}

export function getArtifactChips(artifact: Pick<Artifact, 'type' | 'format'>): string[] {
  const chips: string[] = []
  const seen = new Set<string>()
  for (const raw of [artifact.type, artifact.format]) {
    const trimmed = raw?.trim()
    if (!trimmed) continue
    const key = trimmed.toLowerCase()
    if (seen.has(key)) continue
    seen.add(key)
    chips.push(trimmed)
  }
  return chips
}

export function isMarkdownArtifact(artifact: Pick<Artifact, 'type' | 'format'>): boolean {
  return [artifact.type, artifact.format].some((v) => {
    const norm = v?.trim().toLowerCase()
    return norm === 'markdown' || norm === 'md' || norm === 'text/markdown'
  })
}

export function renderMarkdown(source: string): string {
  return markdownParser.parse(source, { async: false })
}

function MarkdownView({ source }: { source: string }) {
  const html = useMemo(() => renderMarkdown(source), [source])
  return <div className="markdown-view" dangerouslySetInnerHTML={{ __html: html }} />
}

export const MERMAID_CDN_URL = 'https://cdn.jsdelivr.net/npm/mermaid@12.4.0/dist/mermaid.min.js'
export const MERMAID_CDN_INTEGRITY = 'sha384-n1jHfucCtiftsu9hl/KCcarRUTI3jLj33rYUj5vXdu3PkUfNVZh6p9TcXnwiHLv/'
const MERMAID_LOAD_TIMEOUT_MS = 15_000

export interface MermaidApi {
  initialize(config: { startOnLoad: boolean; securityLevel: string; theme: string }): void
  render(id: string, text: string): Promise<{ svg: string }>
}

export class MermaidLoadError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'MermaidLoadError'
  }
}

declare global {
  interface Window {
    mermaid?: MermaidApi
  }
}

let mermaidModule: Promise<MermaidApi> | null = null
let initializedTheme: 'light' | 'dark' | null = null
let counter = 0

function loadMermaidScript(): Promise<MermaidApi> {
  const win = typeof window !== 'undefined' ? window : undefined
  if (win?.mermaid) return Promise.resolve(win.mermaid)
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return Promise.reject(new MermaidLoadError('Offline — showing diagram source.'))
  }
  if (typeof document === 'undefined' || !document.head) {
    return Promise.reject(new MermaidLoadError('Mermaid renderer unavailable — showing diagram source.'))
  }

  return new Promise<MermaidApi>((resolve, reject) => {
    const script = document.createElement('script')
    script.src = MERMAID_CDN_URL
    script.async = true
    script.crossOrigin = 'anonymous'
    script.integrity = MERMAID_CDN_INTEGRITY

    const fail = (message: string) => {
      clearTimeout(timer)
      script.onload = null
      script.onerror = null
      script.remove()
      reject(new MermaidLoadError(message))
    }

    const timer = setTimeout(() => {
      fail('Timed out loading Mermaid renderer — showing diagram source.')
    }, MERMAID_LOAD_TIMEOUT_MS)

    script.onload = () => {
      clearTimeout(timer)
      script.onload = null
      script.onerror = null
      const api = win?.mermaid
      if (api) {
        resolve(api)
      } else {
        script.remove()
        reject(new MermaidLoadError('Mermaid renderer did not initialize — showing diagram source.'))
      }
    }

    script.onerror = () => {
      fail('Offline or unable to load Mermaid renderer — showing diagram source.')
    }

    document.head.appendChild(script)
  })
}

export async function loadMermaid(theme: 'light' | 'dark'): Promise<MermaidApi> {
  if (!mermaidModule) {
    mermaidModule = loadMermaidScript().catch((err) => {
      mermaidModule = null
      throw err
    })
  }
  const mermaid = await mermaidModule
  if (initializedTheme !== theme) {
    mermaid.initialize({ startOnLoad: false, securityLevel: 'strict', theme: theme === 'dark' ? 'dark' : 'default' })
    initializedTheme = theme
  }
  return mermaid
}

export function resetMermaidLoaderForTest() {
  mermaidModule = null
  initializedTheme = null
}

const ZOOM_MIN = 0.25
const ZOOM_MAX = 4
const ZOOM_STEP = 0.25

/** Extracts intrinsic width and height from a Mermaid SVG's viewBox or root attributes. */
export function parseSvgDimensions(svg: string): { width: number; height: number } | null {
  const viewBoxMatch = /\bviewBox=["']\s*[-\d.]+\s+[-\d.]+\s+([\d.]+)\s+([\d.]+)\s*["']/i.exec(svg)
  if (viewBoxMatch) {
    const width = Number(viewBoxMatch[1])
    const height = Number(viewBoxMatch[2])
    if (width > 0 && height > 0) return { width, height }
  }
  const tagMatch = /<svg\b[^>]*>/i.exec(svg)
  if (!tagMatch) return null
  const tag = tagMatch[0]
  const wMatch = /\bwidth=["']\s*([\d.]+)(?:px)?\s*["']/i.exec(tag)
  const hMatch = /\bheight=["']\s*([\d.]+)(?:px)?\s*["']/i.exec(tag)
  if (wMatch && hMatch) {
    const width = Number(wMatch[1])
    const height = Number(hMatch[1])
    if (width > 0 && height > 0) return { width, height }
  }
  return null
}

/** Computes the next zoom level in 25% steps, snapping cleanly out of 'fit' mode. */
export function nextMermaidZoom(current: 'fit' | number, direction: 1 | -1, fitScale?: number): number {
  const rawBase = current === 'fit' ? (fitScale && fitScale > 0 ? fitScale : 1) : current
  const snapped =
    current === 'fit'
      ? direction > 0
        ? Math.floor(rawBase / ZOOM_STEP + 1) * ZOOM_STEP
        : Math.ceil(rawBase / ZOOM_STEP - 1) * ZOOM_STEP
      : rawBase + direction * ZOOM_STEP
  return Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, Math.round(snapped * 100) / 100))
}

function MermaidView({
  source,
  zoom,
  onRenderStateChange,
}: {
  source: string
  zoom?: 'fit' | number
  onRenderStateChange?: (state: { ready: boolean; dims: { width: number; height: number } | null }) => void
}) {
  const [svg, setSvg] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const theme = useResolvedTheme()
  const onRenderStateRef = useRef(onRenderStateChange)
  onRenderStateRef.current = onRenderStateChange

  useEffect(() => {
    let cancelled = false
    setSvg(null)
    setError(null)
    onRenderStateRef.current?.({ ready: false, dims: null })
    loadMermaid(theme)
      .then((mermaid) => mermaid.render(`mermaid-${++counter}`, source))
      .then((r) => {
        if (cancelled) return
        setSvg(r.svg)
        onRenderStateRef.current?.({ ready: true, dims: parseSvgDimensions(r.svg) })
      })
      .catch((e) => {
        if (cancelled) return
        const msg = e instanceof Error ? e.message : String(e)
        setError(e instanceof MermaidLoadError ? msg : `Could not render diagram: ${msg.split('\n')[0]}`)
        onRenderStateRef.current?.({ ready: false, dims: null })
      })
    return () => {
      cancelled = true
    }
  }, [source, theme])

  const dims = useMemo(() => (svg ? parseSvgDimensions(svg) : null), [svg])
  const viewStyle: CSSProperties | undefined =
    typeof zoom === 'number' && dims
      ? { width: Math.round(dims.width * zoom), height: Math.round(dims.height * zoom) }
      : undefined

  if (error) {
    return (
      <>
        <div className="note warn">{error}</div>
        <pre className="code">{source}</pre>
      </>
    )
  }
  if (!svg) return <div className="note">Rendering…</div>
  return <div className="mermaid-view" style={viewStyle} dangerouslySetInnerHTML={{ __html: svg }} />
}

export const isHttpUri = (uri: string) => /^https?:\/\//i.test(uri)

export function isElementOverflowing(el: { scrollHeight: number; clientHeight: number }): boolean {
  return el.scrollHeight > el.clientHeight + 1
}

export function UriLine({ uri }: { uri: string }) {
  const [copied, setCopied] = useState(false)
  const [expanded, setExpanded] = useState(false)
  const [isOverflowing, setIsOverflowing] = useState(false)
  const linkRef = useRef<HTMLAnchorElement>(null)

  useEffect(() => {
    setExpanded(false)
    setIsOverflowing(false)
  }, [uri])

  useEffect(() => {
    if (!isHttpUri(uri) || expanded) return
    const el = linkRef.current
    if (!el) return

    const check = () => setIsOverflowing(isElementOverflowing(el))
    check()

    if (typeof ResizeObserver === 'undefined') return
    const ro = new ResizeObserver(check)
    ro.observe(el)
    return () => ro.disconnect()
  }, [uri, expanded])

  if (isHttpUri(uri)) {
    return (
      <span className="uri-wrap">
        <a
          ref={linkRef}
          href={uri}
          target="_blank"
          rel="noopener noreferrer"
          className={expanded ? 'uri' : 'uri is-clamped'}
        >
          {uri}
        </a>
        {(isOverflowing || expanded) && (
          <button
            type="button"
            className="uri-toggle"
            aria-expanded={expanded}
            onClick={(e) => {
              setExpanded((v) => !v)
              e.currentTarget.blur()
            }}
          >
            {expanded ? 'Show less' : 'Show full'}
          </button>
        )}
      </span>
    )
  }
  return (
    <div className="uri-local">
      <code>{uri}</code>
      <button
        onClick={() => {
          void navigator.clipboard?.writeText(uri).then(() => {
            setCopied(true)
            setTimeout(() => setCopied(false), 1200)
          })
        }}
      >
        {copied ? 'Copied' : 'Copy'}
      </button>
      <div className="note">Path cannot be opened from the browser.</div>
    </div>
  )
}

function CopyButton({
  text,
  className = 'copy-btn',
  iconSize = 14,
}: {
  text: string
  className?: string
  iconSize?: number
}) {
  const [copied, setCopied] = useState(false)
  return (
    <button
      type="button"
      className={className}
      title={copied ? 'Copied' : 'Copy content'}
      aria-label={copied ? 'Copied' : 'Copy content'}
      onClick={(e) => {
        if (e.detail > 0) e.currentTarget.blur()
        void navigator.clipboard?.writeText(text).then(() => {
          setCopied(true)
          setTimeout(() => setCopied(false), 1200)
        })
      }}
    >
      <UiIcon name={copied ? 'check' : 'copy'} size={iconSize} />
    </button>
  )
}

function ArtifactFullscreenModal({
  artifact,
  isMermaid,
  isMarkdown,
  onClose,
}: {
  artifact: Artifact & { content: string }
  isMermaid: boolean
  isMarkdown: boolean
  onClose: () => void
}) {
  const title = artifact.title || artifact.id
  const chips = getArtifactChips(artifact)
  const [zoom, setZoom] = useState<'fit' | number>('fit')
  const [renderState, setRenderState] = useState<{ ready: boolean; dims: { width: number; height: number } | null }>({
    ready: false,
    dims: null,
  })
  const stageRef = useRef<HTMLDivElement>(null)
  const closeBtnRef = useRef<HTMLButtonElement>(null)

  const currentFitScale = () => {
    const stage = stageRef.current
    const dims = renderState.dims
    if (!stage || !dims) return undefined
    const w = stage.clientWidth - 48
    const h = stage.clientHeight - 48
    if (w <= 0 || h <= 0) return undefined
    return Math.min(w / dims.width, h / dims.height)
  }

  const adjustZoom = (direction: 1 | -1) => {
    setZoom((z) => nextMermaidZoom(z, direction, currentFitScale()))
  }

  useEffect(() => {
    closeBtnRef.current?.focus()
  }, [])

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault()
        e.stopPropagation()
        e.stopImmediatePropagation()
        onClose()
        return
      }
      if (!isMermaid || !renderState.ready || e.metaKey || e.ctrlKey || e.altKey) return
      const el = e.target as HTMLElement | null
      if (el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.isContentEditable)) return
      if (e.key === '+' || e.key === '=') {
        e.preventDefault()
        adjustZoom(1)
      } else if (e.key === '-' || e.key === '_') {
        e.preventDefault()
        adjustZoom(-1)
      } else if (e.key === '0') {
        e.preventDefault()
        setZoom('fit')
      }
    }
    // Capture phase prevents App.tsx window Escape handlers from closing the sidebar or active flow.
    window.addEventListener('keydown', onKeyDown, true)
    return () => window.removeEventListener('keydown', onKeyDown, true)
  })

  if (typeof document === 'undefined') return null

  const stageClass = isMermaid
    ? renderState.ready
      ? zoom === 'fit'
        ? 'artifact-fullscreen-stage is-mermaid is-fit'
        : 'artifact-fullscreen-stage is-mermaid is-zoomed'
      : 'artifact-fullscreen-stage is-code'
    : isMarkdown
      ? 'artifact-fullscreen-stage is-markdown'
      : 'artifact-fullscreen-stage is-code'

  return createPortal(
    <div
      className="artifact-fullscreen-backdrop"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose()
      }}
    >
      <div className="artifact-fullscreen-dialog" role="dialog" aria-modal="true" aria-label={title}>
        <header className="artifact-fullscreen-header">
          <div className="artifact-fullscreen-title-wrap">
            <h2 className="artifact-fullscreen-title">{title}</h2>
            {chips.map((chip) => (
              <span key={chip} className="chip">
                {chip}
              </span>
            ))}
          </div>
          <div className="artifact-fullscreen-controls">
            {isMermaid && renderState.ready && (
              <div className="mermaid-zoom-group" role="group" aria-label="Diagram zoom">
                <button
                  type="button"
                  className="mermaid-zoom-btn"
                  title="Zoom out (-)"
                  aria-label="Zoom out"
                  disabled={typeof zoom === 'number' && zoom <= ZOOM_MIN}
                  onClick={() => adjustZoom(-1)}
                >
                  −
                </button>
                <button
                  type="button"
                  className="mermaid-zoom-reset"
                  title={zoom === 'fit' ? 'Switch to 100% size' : 'Fit to screen (0)'}
                  onClick={() => setZoom((z) => (z === 'fit' ? 1 : 'fit'))}
                >
                  {zoom === 'fit' ? 'Fit' : `${Math.round(zoom * 100)}%`}
                </button>
                <button
                  type="button"
                  className="mermaid-zoom-btn"
                  title="Zoom in (+)"
                  aria-label="Zoom in"
                  disabled={typeof zoom === 'number' && zoom >= ZOOM_MAX}
                  onClick={() => adjustZoom(1)}
                >
                  +
                </button>
              </div>
            )}
            <CopyButton text={artifact.content} className="artifact-fullscreen-btn" iconSize={16} />
            <button
              ref={closeBtnRef}
              type="button"
              className="artifact-fullscreen-btn"
              title="Exit full screen (Esc)"
              aria-label="Exit full screen"
              onClick={onClose}
            >
              <UiIcon name="minimize" size={16} />
            </button>
          </div>
        </header>
        <div ref={stageRef} className={stageClass}>
          {isMermaid ? (
            <MermaidView source={artifact.content} zoom={zoom} onRenderStateChange={setRenderState} />
          ) : isMarkdown ? (
            <div className="artifact-fullscreen-markdown">
              <MarkdownView source={artifact.content} />
            </div>
          ) : (
            <pre className="code">{artifact.content}</pre>
          )}
        </div>
      </div>
    </div>,
    document.body,
  )
}

export function ArtifactViewer({ artifact }: { artifact: Artifact }) {
  const isMermaid = isMermaidArtifact(artifact)
  const isMarkdown = !isMermaid && isMarkdownArtifact(artifact)
  const [fullscreen, setFullscreen] = useState(false)

  useEffect(() => {
    setFullscreen(false)
  }, [artifact.id])

  const contentClass = isMermaid
    ? 'artifact-content is-mermaid'
    : isMarkdown
      ? 'artifact-content is-markdown'
      : 'artifact-content is-code'

  return (
    <div className="artifact-body">
      {artifact.description && <p>{artifact.description}</p>}
      {artifact.uri && <UriLine uri={artifact.uri} />}
      {artifact.content !== undefined ? (
        <>
          {artifact.uri && <div className="note">Embedded snapshot; may differ from the linked original.</div>}
          <div className={contentClass}>
            <div className="artifact-actions">
              <CopyButton text={artifact.content} />
              <button
                type="button"
                className="fullscreen-btn"
                title="Full screen"
                aria-label="Full screen"
                onClick={(e) => {
                  if (e.detail > 0) e.currentTarget.blur()
                  setFullscreen(true)
                }}
              >
                <UiIcon name="maximize" size={14} />
              </button>
            </div>
            {isMermaid ? (
              <MermaidView source={artifact.content} />
            ) : isMarkdown ? (
              <MarkdownView source={artifact.content} />
            ) : (
              <pre className="code">{artifact.content}</pre>
            )}
          </div>
          {fullscreen && (
            <ArtifactFullscreenModal
              artifact={{ ...artifact, content: artifact.content }}
              isMermaid={isMermaid}
              isMarkdown={isMarkdown}
              onClose={() => setFullscreen(false)}
            />
          )}
        </>
      ) : (
        <div className="note">Content not loaded.</div>
      )}
    </div>
  )
}
