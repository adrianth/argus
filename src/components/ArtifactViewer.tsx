import { useEffect, useMemo, useRef, useState } from 'react'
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

let mermaidModule: Promise<typeof import('mermaid').default> | null = null
let initializedTheme: 'light' | 'dark' | null = null
let counter = 0

async function loadMermaid(theme: 'light' | 'dark') {
  mermaidModule ??= import('mermaid').then((m) => m.default)
  const mermaid = await mermaidModule
  if (initializedTheme !== theme) {
    mermaid.initialize({ startOnLoad: false, securityLevel: 'strict', theme: theme === 'dark' ? 'dark' : 'default' })
    initializedTheme = theme
  }
  return mermaid
}

function MermaidView({ source }: { source: string }) {
  const [svg, setSvg] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const theme = useResolvedTheme()

  useEffect(() => {
    let cancelled = false
    setSvg(null)
    setError(null)
    loadMermaid(theme)
      .then((mermaid) => mermaid.render(`mermaid-${++counter}`, source))
      .then((r) => !cancelled && setSvg(r.svg))
      .catch((e) => !cancelled && setError(e instanceof Error ? e.message : String(e)))
    return () => {
      cancelled = true
    }
  }, [source, theme])

  if (error) {
    return (
      <>
        <div className="note warn">Could not render diagram: {error.split('\n')[0]}</div>
        <pre className="code">{source}</pre>
      </>
    )
  }
  if (!svg) return <div className="note">Rendering…</div>
  return <div className="mermaid-view" dangerouslySetInnerHTML={{ __html: svg }} />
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

function CopyButton({ text }: { text: string }) {
  const [copied, setCopied] = useState(false)
  return (
    <button
      className="copy-btn"
      title={copied ? 'Copied' : 'Copy content'}
      aria-label={copied ? 'Copied' : 'Copy content'}
      onClick={() => {
        void navigator.clipboard?.writeText(text).then(() => {
          setCopied(true)
          setTimeout(() => setCopied(false), 1200)
        })
      }}
    >
      <UiIcon name={copied ? 'check' : 'copy'} size={14} />
    </button>
  )
}

export function ArtifactViewer({ artifact }: { artifact: Artifact }) {
  const isMermaid = artifact.type === 'mermaid' || artifact.format === 'mermaid'
  const isMarkdown = !isMermaid && isMarkdownArtifact(artifact)
  return (
    <div className="artifact-body">
      {artifact.description && <p>{artifact.description}</p>}
      {artifact.uri && <UriLine uri={artifact.uri} />}
      {artifact.content !== undefined ? (
        <>
          {artifact.uri && <div className="note">Embedded snapshot; may differ from the linked original.</div>}
          <div className={isMarkdown ? 'artifact-content is-markdown' : 'artifact-content'}>
            <CopyButton text={artifact.content} />
            {isMermaid ? (
              <MermaidView source={artifact.content} />
            ) : isMarkdown ? (
              <MarkdownView source={artifact.content} />
            ) : (
              <pre className="code">{artifact.content}</pre>
            )}
          </div>
        </>
      ) : (
        <div className="note">Content not loaded.</div>
      )}
    </div>
  )
}
