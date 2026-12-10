import { useEffect, useRef, useState } from 'react'
import type { Artifact } from '../model'
import { UiIcon } from '../icons'
import { useResolvedTheme } from '../theme'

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
  return (
    <div className="artifact-body">
      {artifact.description && <p>{artifact.description}</p>}
      {artifact.uri && <UriLine uri={artifact.uri} />}
      {artifact.content !== undefined ? (
        <>
          {artifact.uri && <div className="note">Embedded snapshot; may differ from the linked original.</div>}
          <div className="artifact-content">
            <CopyButton text={artifact.content} />
            {isMermaid ? <MermaidView source={artifact.content} /> : <pre className="code">{artifact.content}</pre>}
          </div>
        </>
      ) : (
        <div className="note">Content not loaded.</div>
      )}
    </div>
  )
}
