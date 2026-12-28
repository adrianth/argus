import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { isEditableTarget } from '../clipboard'
import type { Architecture } from '../model'
import { displayName } from '../model'
import { TypeIcon, UiIcon, typeClass } from '../icons'
import { computePopoverPosition } from '../toolbarFit'

export interface SearchHit {
  id: string
  kind: 'group' | 'component' | 'connection' | 'flow'
  label: string
  aliases: string[]
  type?: string
}

const KIND_ORDER: Record<SearchHit['kind'], number> = {
  component: 0,
  connection: 1,
  flow: 2,
  group: 3,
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

const KIND_LABEL: Record<string, string> = {
  component: 'comp',
  group: 'grp',
  connection: 'conn',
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
  const all: Array<{ hit: SearchHit; name: string }> = [
    ...Object.values(arch.groups).map((e) => ({
      hit: { id: e.id, kind: 'group' as const, label: displayName(e), aliases: [], type: e.type },
      name: e.name ?? '',
    })),
    ...Object.values(arch.components).map((e) => ({
      hit: { id: e.id, kind: 'component' as const, label: displayName(e), aliases: e.aliases, type: e.type },
      name: e.name ?? '',
    })),
    ...Object.values(arch.connections).map((e) => ({
      hit: { id: e.id, kind: 'connection' as const, label: displayName(e), aliases: [] },
      name: e.name ?? '',
    })),
    ...Object.values(arch.flows).map((f) => ({
      hit: { id: f.id, kind: 'flow' as const, label: f.name || f.id, aliases: [] },
      name: f.name ?? '',
    })),
  ]
  return all
    .flatMap(({ hit, name }) => {
      const nameLower = name.toLowerCase()
      const fields = [nameLower, hit.id.toLowerCase(), ...hit.aliases.map((a) => a.toLowerCase())]
      if (!terms.every((t) => fields.some((f) => f.includes(t)))) return []
      // Rank name matches ahead of alias/ID-only matches:
      // 0 = all terms in name, 1 = some terms in name, 2 = only in aliases or ID.
      const rank = terms.every((t) => nameLower.includes(t))
        ? 0
        : terms.some((t) => nameLower.includes(t))
          ? 1
          : 2
      const pos = nameLower.indexOf(terms[0])
      const firstTermNamePos = pos >= 0 ? pos : Number.POSITIVE_INFINITY
      return [{ hit, rank, firstTermNamePos }]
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
  const [shrunk, setShrunk] = useState(false)
  const inputRef = useRef<HTMLInputElement>(null)
  const listRef = useRef<HTMLUListElement>(null)

  useEffect(() => {
    const el = inputRef.current
    if (!el || typeof ResizeObserver === 'undefined') return
    const update = () => {
      const next = el.getBoundingClientRect().width < 229.5
      setShrunk((prev) => (prev === next ? prev : next))
    }
    update()
    const ro = new ResizeObserver(update)
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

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
          placeholder={shrunk ? 'Search' : 'Search by name, ID, or alias…'}
          title="Search by name, alias or ID"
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
                </button>
              </li>
            ))}
          </ul>,
          document.body,
        )}
    </div>
  )
}
