import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { isEditableTarget } from '../clipboard'
import type { Architecture } from '../model'
import { displayName } from '../model'
import { TypeIcon, UiIcon, typeClass } from '../icons'
import { computePopoverPosition } from '../toolbarFit'

export interface SearchSnippet {
  field: 'description' | 'step' | 'content'
  text: string
}

export interface SearchHit {
  id: string
  kind: 'group' | 'component' | 'connection' | 'flow' | 'artifact' | 'source'
  label: string
  aliases: string[]
  type?: string
  snippet?: SearchSnippet
}

const KIND_ORDER: Record<SearchHit['kind'], number> = {
  component: 0,
  connection: 1,
  flow: 2,
  artifact: 3,
  group: 4,
  source: 5,
}

const COMPONENT_TYPE_ORDER: Record<string, number> = {
  service: 0,
  api: 1,
  ui: 2,
  database: 3,
  storage: 4,
  queue: 5,
  topic: 6,
  stream: 7,
  serverless: 8,
  external: 9,
  user: 10,
  module: 11,
  library: 12,
  interface: 13,
  function: 14,
  class: 15,
  file: 16,
  other: 17,
}

const componentTypeRank = (type?: string): number =>
  type !== undefined && type in COMPONENT_TYPE_ORDER ? COMPONENT_TYPE_ORDER[type] : Number.MAX_SAFE_INTEGER

export const KIND_LABEL: Record<string, string> = {
  component: 'comp',
  group: 'grp',
  connection: 'conn',
  artifact: 'art',
  source: 'src',
}

const SNIPPET_MAX_LEN = 120

/** Builds a compact single-line snippet centered around the first matching search term. */
export function makeSearchSnippet(text: string, terms: string[], maxLen = SNIPPET_MAX_LEN): string {
  const clean = text.replace(/\s+/g, ' ').trim()
  if (clean.length <= maxLen) return clean
  const lower = clean.toLowerCase()
  let matchPos = -1
  let matchLen = 0
  for (const term of terms) {
    const idx = lower.indexOf(term)
    if (idx >= 0 && (matchPos < 0 || idx < matchPos)) {
      matchPos = idx
      matchLen = term.length
    }
  }
  if (matchPos < 0) return `${clean.slice(0, maxLen - 1).trimEnd()}…`
  const center = matchPos + Math.floor(matchLen / 2)
  let start = Math.max(0, center - Math.floor(maxLen / 2))
  let end = start + maxLen
  if (end > clean.length) {
    end = clean.length
    start = Math.max(0, end - maxLen)
  }
  const prefix = start > 0 ? '…' : ''
  const suffix = end < clean.length ? '…' : ''
  return `${prefix}${clean.slice(start, end).trim()}${suffix}`
}

/**
 * Splits a search query into lowercased terms: quoted sequences stay intact as a
 * single term (including internal whitespace), and unquoted text splits on whitespace.
 */
export function parseSearchTerms(query: string): string[] {
  const terms: string[] = []
  const re = /"([^"]*)(?:"|$)|([^\s"]+)/g
  let match: RegExpExecArray | null
  while ((match = re.exec(query)) !== null) {
    const raw = match[1] ?? match[2]
    if (raw.length > 0) terms.push(raw.toLowerCase())
  }
  return terms
}

export function searchEntities(arch: Architecture, query: string): SearchHit[] {
  const terms = parseSearchTerms(query)
  if (terms.length === 0) return []
  type Candidate = {
    hit: SearchHit
    name: string
    description?: string
    content?: string
    steps?: Array<{ name?: string; description?: string }>
  }
  const all: Candidate[] = [
    ...Object.values(arch.groups).map((e) => ({
      hit: { id: e.id, kind: 'group' as const, label: displayName(e), aliases: [], type: e.type },
      name: e.name ?? '',
      description: e.description,
    })),
    ...Object.values(arch.components).map((e) => ({
      hit: { id: e.id, kind: 'component' as const, label: displayName(e), aliases: e.aliases, type: e.type },
      name: e.name ?? '',
      description: e.description,
    })),
    ...Object.values(arch.connections).map((e) => ({
      hit: { id: e.id, kind: 'connection' as const, label: displayName(e), aliases: [] },
      name: e.name ?? '',
      description: e.description,
    })),
    ...Object.values(arch.flows).map((f) => ({
      hit: { id: f.id, kind: 'flow' as const, label: f.name || f.id, aliases: [] },
      name: f.name ?? '',
      description: f.description,
      steps: f.steps,
    })),
    ...Object.values(arch.artifacts).map((a) => ({
      hit: { id: a.id, kind: 'artifact' as const, label: displayName(a), aliases: [], type: a.type },
      name: a.title ?? '',
      description: a.description,
      content: a.content,
    })),
    ...Object.values(arch.sources).map((s) => ({
      hit: { id: s.id, kind: 'source' as const, label: displayName(s), aliases: [], type: s.type },
      name: s.title ?? '',
      description: s.description,
    })),
  ]
  return all
    .flatMap(({ hit, name, description, content, steps }) => {
      const nameLower = name.toLowerCase()
      const aliasLowers = hit.aliases.map((a) => a.toLowerCase())
      const primaryFields = [nameLower, ...aliasLowers]
      const tier0to2Fields = [...primaryFields, hit.id.toLowerCase()]
      const descLower = (description ?? '').toLowerCase()
      const stepEntries = (steps ?? []).map((s) => {
        const text =
          s.name && s.description ? `${s.name}: ${s.description}` : (s.name || s.description || '')
        return {
          text,
          nameLower: (s.name ?? '').toLowerCase(),
          descLower: (s.description ?? '').toLowerCase(),
        }
      })
      const tier3Fields = [descLower, ...stepEntries.flatMap((s) => [s.nameLower, s.descLower])]
      const contentLower = (content ?? '').toLowerCase()
      const allFields = [...tier0to2Fields, ...tier3Fields, contentLower]
      if (!terms.every((t) => allFields.some((f) => f.includes(t)))) return []
      // Rank priority:
      // 0 = all terms in name/title or aliases
      // 1 = some terms in name/title or aliases, rest in ID
      // 2 = only in ID
      // 3 = requires description (or flow steps)
      // 4 = requires artifact content
      const allInTier0to2 = terms.every((t) => tier0to2Fields.some((f) => f.includes(t)))
      const allInTier0to3 =
        allInTier0to2 ||
        terms.every(
          (t) =>
            tier0to2Fields.some((f) => f.includes(t)) || tier3Fields.some((f) => f.includes(t)),
        )
      const inPrimary = (t: string) => primaryFields.some((f) => f.includes(t))
      const rank = terms.every(inPrimary)
        ? 0
        : allInTier0to2 && terms.some(inPrimary)
          ? 1
          : allInTier0to2
            ? 2
            : allInTier0to3
              ? 3
              : 4

      let snippet: SearchSnippet | undefined
      if (rank === 3) {
        const missing = terms.filter((t) => !tier0to2Fields.some((f) => f.includes(t)))
        const needle = missing.length > 0 ? missing : terms
        if (description && needle.some((t) => descLower.includes(t))) {
          snippet = { field: 'description', text: makeSearchSnippet(description, needle) }
        } else {
          const matchedStep = stepEntries.find((s) =>
            needle.some((t) => s.nameLower.includes(t) || s.descLower.includes(t)),
          )
          if (matchedStep && matchedStep.text) {
            snippet = { field: 'step', text: makeSearchSnippet(matchedStep.text, needle) }
          }
        }
      } else if (rank === 4 && content) {
        const missing = terms.filter(
          (t) =>
            !tier0to2Fields.some((f) => f.includes(t)) &&
            !tier3Fields.some((f) => f.includes(t)),
        )
        const needle = missing.length > 0 ? missing : terms
        snippet = { field: 'content', text: makeSearchSnippet(content, needle) }
      }

      const positions = primaryFields
        .map((f) => f.indexOf(terms[0]))
        .filter((pos) => pos >= 0)
      const firstTermNamePos = positions.length > 0 ? Math.min(...positions) : Number.POSITIVE_INFINITY
      return [{ hit: snippet ? { ...hit, snippet } : hit, rank, firstTermNamePos }]
    })
    .sort(
      (a, b) =>
        a.rank - b.rank ||
        KIND_ORDER[a.hit.kind] - KIND_ORDER[b.hit.kind] ||
        componentTypeRank(a.hit.type) - componentTypeRank(b.hit.type) ||
        a.firstTermNamePos - b.firstTermNamePos ||
        a.hit.label.localeCompare(b.hit.label),
    )
    .map((entry) => entry.hit)
}

/** Returns true when a keyboard event is the unmodified `/` shortcut to focus search. */
export function isSearchFocusShortcut(e: {
  key: string
  metaKey: boolean
  ctrlKey: boolean
  altKey: boolean
  repeat?: boolean
}): boolean {
  if (e.repeat || e.metaKey || e.ctrlKey || e.altKey) return false
  return e.key === '/'
}

export function Search({
  arch,
  onPick,
  onPickFlow,
}: {
  arch: Architecture
  onPick: (id: string) => void
  onPickFlow: (id: string) => void
}) {
  const [query, setQuery] = useState('')
  const [open, setOpen] = useState(false)
  const [selectedIndex, setSelectedIndex] = useState(0)
  const inputRef = useRef<HTMLInputElement>(null)
  const listRef = useRef<HTMLUListElement>(null)

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.defaultPrevented) return
      if (!isSearchFocusShortcut(e)) return
      const target = e.target as HTMLElement | null
      if (isEditableTarget(target) || target?.tagName === 'SELECT') return
      e.preventDefault()
      inputRef.current?.focus()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [])

  const hits = useMemo<SearchHit[]>(() => searchEntities(arch, query), [arch, query])
  const activeIndex = hits.length > 0 ? Math.min(selectedIndex, hits.length - 1) : -1
  const showResults = open && query.trim().length > 0

  useLayoutEffect(() => {
    const panel = listRef.current
    const anchor = inputRef.current
    if (!showResults || !panel || !anchor) return
    const fit = () => {
      const pos = computePopoverPosition(
        anchor.getBoundingClientRect(),
        panel.offsetWidth,
        document.documentElement.clientWidth,
        { align: 'start' },
      )
      panel.style.top = `${pos.top}px`
      panel.style.left = `${pos.left}px`
    }
    fit()
    window.addEventListener('resize', fit)
    window.addEventListener('scroll', fit, true)
    return () => {
      window.removeEventListener('resize', fit)
      window.removeEventListener('scroll', fit, true)
    }
  }, [showResults])

  useEffect(() => {
    if (!open || activeIndex < 0) return
    const item = listRef.current?.children[activeIndex] as HTMLElement | undefined
    item?.scrollIntoView?.({ block: 'nearest' })
  }, [activeIndex, open])

  const pick = (h: SearchHit) => {
    if (h.kind === 'flow') onPickFlow(h.id)
    else onPick(h.id)
    setQuery('')
    setSelectedIndex(0)
    setOpen(false)
    inputRef.current?.blur()
  }

  return (
    <div className="search">
      <div className="search-input-wrap">
        <UiIcon name="search" size={14} className="search-icon" />
        <input
          ref={inputRef}
          type="search"
          placeholder="Search"
          title="Search"
          value={query}
          onChange={(e) => {
            setQuery(e.target.value)
            setSelectedIndex(0)
            setOpen(true)
          }}
          onFocus={() => {
            setSelectedIndex(0)
            setOpen(true)
          }}
          onBlur={() => setTimeout(() => setOpen(false), 120)}
          onKeyDown={(e) => {
            if (e.key === 'ArrowDown' && open && hits.length > 0) {
              e.preventDefault()
              setSelectedIndex((i) => (i + 1) % hits.length)
            } else if (e.key === 'ArrowUp' && open && hits.length > 0) {
              e.preventDefault()
              setSelectedIndex((i) => (i - 1 + hits.length) % hits.length)
            } else if (e.key === 'Enter' && hits.length > 0) {
              e.preventDefault()
              pick(hits[activeIndex >= 0 ? activeIndex : 0])
            } else if (e.key === 'Escape') {
              setOpen(false)
            }
          }}
        />
      </div>
      {showResults &&
        createPortal(
          <ul className="search-results" ref={listRef}>
            {hits.length === 0 && <li className="muted">No matches</li>}
            {hits.map((h, i) => (
              <li key={`${h.kind}:${h.id}`}>
                <button
                  className={i === activeIndex ? 'active' : undefined}
                  aria-selected={i === activeIndex}
                  onMouseDown={(e) => e.preventDefault()}
                  onMouseEnter={() => setSelectedIndex(i)}
                  onClick={() => pick(h)}
                >
                  <span className={`kind kind-${h.kind}`}>{KIND_LABEL[h.kind] ?? h.kind}</span>
                  {h.kind === 'component' && (
                    <span className={`entity-type-icon ${typeClass(h.type)}`}>
                      <TypeIcon type={h.type} size={14} />
                    </span>
                  )}
                  <span>{h.label}</span>
                  <span className="search-sep" aria-hidden="true">·</span>
                  <code>{h.id}</code>
                  {h.snippet && (
                    <span className="search-snippet">
                      <span className="search-snippet-field">{h.snippet.field}</span>
                      {h.snippet.text}
                    </span>
                  )}
                </button>
              </li>
            ))}
          </ul>,
          document.body,
        )}
    </div>
  )
}
