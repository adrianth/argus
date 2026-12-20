import { useEffect, useMemo, useRef, useState } from 'react'
import type { Architecture } from '../model'
import { displayName } from '../model'
import { TypeIcon, typeClass } from '../icons'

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
  const all: SearchHit[] = [
    ...Object.values(arch.groups).map((e) => ({ id: e.id, kind: 'group' as const, label: displayName(e), aliases: [], type: e.type })),
    ...Object.values(arch.components).map((e) => ({ id: e.id, kind: 'component' as const, label: displayName(e), aliases: e.aliases, type: e.type })),
    ...Object.values(arch.connections).map((e) => ({ id: e.id, kind: 'connection' as const, label: displayName(e), aliases: [] })),
    ...Object.values(arch.flows).map((f) => ({ id: f.id, kind: 'flow' as const, label: f.name || f.id, aliases: [] })),
  ]
  return all
    .filter((h) => {
      const fields = [h.label.toLowerCase(), h.id.toLowerCase(), ...h.aliases.map((a) => a.toLowerCase())]
      return terms.every((t) => fields.some((f) => f.includes(t)))
    })
    .sort((a, b) => KIND_ORDER[a.kind] - KIND_ORDER[b.kind] || a.label.localeCompare(b.label))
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
  const [shrunk, setShrunk] = useState(false)
  const inputRef = useRef<HTMLInputElement>(null)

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

  const hits = useMemo<SearchHit[]>(() => searchEntities(arch, query), [arch, query])

  const pick = (h: SearchHit) => {
    if (h.kind === 'flow') onPickFlow(h.id)
    else onPick(h.id)
    setQuery('')
    setOpen(false)
    inputRef.current?.blur()
  }

  return (
    <div className="search">
      <input
        ref={inputRef}
        type="search"
        placeholder={shrunk ? 'Search' : 'Search by name, ID, or alias…'}
        value={query}
        onChange={(e) => {
          setQuery(e.target.value)
          setOpen(true)
        }}
        onFocus={() => setOpen(true)}
        onBlur={() => setTimeout(() => setOpen(false), 120)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && hits[0]) pick(hits[0])
          if (e.key === 'Escape') setOpen(false)
        }}
      />
      {open && query.trim() && (
        <ul className="search-results">
          {hits.length === 0 && <li className="muted">No matches</li>}
          {hits.map((h) => (
            <li key={`${h.kind}:${h.id}`}>
              <button onMouseDown={(e) => e.preventDefault()} onClick={() => pick(h)}>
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
        </ul>
      )}
    </div>
  )
}
