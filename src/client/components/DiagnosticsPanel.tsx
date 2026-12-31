import { useMemo, useState } from 'react'
import type { Architecture, Diagnostic } from '../model'
import { displayName } from '../model'
import { UiIcon } from '../icons'

export function DiagnosticsPanel({
  diagnostics,
  arch,
  onNavigate,
}: {
  diagnostics: Diagnostic[]
  arch: Architecture | null
  onNavigate: (id: string) => void
}) {
  const [open, setOpen] = useState(false)
  const counts = useMemo(() => {
    const c = { error: 0, warning: 0, info: 0 }
    for (const d of diagnostics) c[d.severity]++
    return c
  }, [diagnostics])

  if (diagnostics.length === 0) return null
  return (
    <div className={`diagnostics${open ? ' open' : ''}`}>
      <button className="diagnostics-bar" onClick={() => setOpen(!open)}>
        <span>Diagnostics</span>
        {counts.error > 0 && <span className="badge sev-error">{counts.error} errors</span>}
        {counts.warning > 0 && <span className="badge sev-warning">{counts.warning} warnings</span>}
        {counts.info > 0 && <span className="badge sev-info">{counts.info} notes</span>}
        <span className="spacer" />
        <UiIcon name={open ? 'chevron-down' : 'chevron-right'} />
      </button>
      {open && (
        <ul>
          {diagnostics.map((d, i) => {
            const target = d.entityId && arch && displayName(
              arch.components[d.entityId] ?? arch.groups[d.entityId] ?? arch.connections[d.entityId] ?? { id: '' },
            )
            const navigable = !!d.entityId && !!target
            return (
              <li key={i} className={`sev-${d.severity}`}>
                <span className="sev-dot" />
                <span className="diagnostics-msg">
                  {navigable ? (
                    <button className="link" onClick={() => onNavigate(d.entityId!)}>
                      {d.message}
                    </button>
                  ) : (
                    <span>{d.message}</span>
                  )}
                  {d.line !== undefined && (
                    <span className="muted">
                      {' '}
                      (line {d.line}
                      {d.column !== undefined ? `, col ${d.column}` : ''})
                    </span>
                  )}
                </span>
              </li>
            )
          })}
        </ul>
      )}
    </div>
  )
}
