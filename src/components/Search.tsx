import { useMemo, useState } from 'react'
import type { Architecture } from '../model'
import { displayName } from '../model'
import { TypeIcon, typeClass } from '../icons'

interface Hit {
  id: string
  kind: 'container' | 'component' | 'connection' | 'flow'
  label: string
  aliases: string[]
  type?: string
}

const KIND_LABEL: Record<string, string> = {
  component: 'comp',
  container: 'cont',
  connection: 'conn',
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

  const hits = useMemo<Hit[]>(() => {
    const q = query.trim().toLowerCase()
    if (!q) return []
    const all: Hit[] = [
      ...Object.values(arch.containers).map((e) => ({ id: e.id, kind: 'container' as const, label: displayName(e), aliases: [] })),
      ...Object.values(arch.components).map((e) => ({ id: e.id, kind: 'component' as const, label: displayName(e), aliases: e.aliases, type: e.type })),
      ...Object.values(arch.connections).map((e) => ({ id: e.id, kind: 'connection' as const, label: displayName(e), aliases: [] })),
      ...Object.values(arch.flows).map((f) => ({ id: f.id, kind: 'flow' as const, label: f.name || f.id, aliases: [] })),
    ]
    return all
      .filter(
        (h) =>
          h.label.toLowerCase().includes(q) ||
          h.id.toLowerCase().includes(q) ||
          h.aliases.some((a) => a.toLowerCase().includes(q)),
      )
  }, [arch, query])

  const pick = (h: Hit) => {
    if (h.kind === 'flow') onPickFlow(h.id)
    else onPick(h.id)
    setQuery('')
    setOpen(false)
  }

  return (
    <div className="search">
      <input
        type="search"
        placeholder="Search by name, ID, or alias…"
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
