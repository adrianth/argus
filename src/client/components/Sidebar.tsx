import { useEffect, useRef, useState, type PointerEvent, type ReactNode, type SyntheticEvent } from 'react'
import type { Architecture, Described, Flow } from '../model'
import { displayName, kindOf } from '../model'
import type { Selection } from '../context'
import { ArtifactViewer, getArtifactChips, UriLine } from './ArtifactViewer'
import { KIND_LABEL } from './Search'
import { TypeIcon, UiIcon, typeClass } from '../icons'
import {
  observationsForTarget,
  type ExtensionSnapshot,
  type ExtensionTargetObservation,
  type ExtensionTimeSeries,
} from '../extensions'

interface Props {
  arch: Architecture
  extensionSnapshot?: ExtensionSnapshot
  extensionsLoading?: boolean
  extensionsError?: string | null
  onRefreshExtensions?: () => void
  selection: Selection | null
  onNavigate: (id: string) => void
  canBack: boolean
  canForward: boolean
  onBack: () => void
  onForward: () => void
  flow?: Flow
  stepIndex?: number
  onStep?: (index: number) => void
  onPickFlow?: (id: string) => void
  hidden?: boolean
  previewHidden?: boolean
  onDragHideChange?: (hidden: boolean) => void
  onHide?: () => void
}

const SIDEBAR_WIDTH_KEY = 'argus.sidebarWidth'
const SIDEBAR_RESIZING_CLASS = 'is-resizing-sidebar'
const DEFAULT_SIDEBAR_WIDTH = 380
export const MIN_SIDEBAR_WIDTH = 260
export const SIDEBAR_HIDE_THRESHOLD = 180
const FLOW_HEIGHT_KEY = 'argus.flowPanelHeight'
export const SOURCES_OPEN_KEY = 'argus.sourcesOpen'
export const GROUPS_OPEN_KEY = 'argus.groupsOpen'
export const ARTIFACTS_OPEN_KEY = 'argus.artifactsOpen'
export const CONNECTIONS_OPEN_KEY = 'argus.connectionsOpen'
const MIN_FLOW_HEIGHT = 80
const MIN_DETAILS_HEIGHT = 120

export function clampSidebarWidth(width: number, viewportWidth = window.innerWidth) {
  return Math.min(Math.max(width, MIN_SIDEBAR_WIDTH), viewportWidth * 0.8)
}

export type SidebarResizeResult = {
  previewHidden: boolean
  width: number
}

/** Matches an unmodified `s` key press (ignoring key repeat and modifier combos like Cmd/Ctrl+S). */
export function isSidebarToggleShortcut(e: {
  key: string
  metaKey: boolean
  ctrlKey: boolean
  shiftKey: boolean
  altKey: boolean
  repeat?: boolean
}): boolean {
  if (e.repeat || e.metaKey || e.ctrlKey || e.altKey || e.shiftKey) return false
  return e.key.toLowerCase() === 's'
}

/** Resolves a dragged sidebar width into either a live preview-hide or a clamped visible width. */
export function resolveSidebarResize(rawWidth: number, viewportWidth = window.innerWidth): SidebarResizeResult {
  if (rawWidth < SIDEBAR_HIDE_THRESHOLD) {
    return { previewHidden: true, width: MIN_SIDEBAR_WIDTH }
  }
  return { previewHidden: false, width: clampSidebarWidth(rawWidth, viewportWidth) }
}

export function clampFlowHeight(height: number, sidebarHeight: number, minHeight = MIN_FLOW_HEIGHT) {
  const floor = Math.max(MIN_FLOW_HEIGHT, Math.round(minHeight))
  const max = Math.max(floor, sidebarHeight - MIN_DETAILS_HEIGHT)
  return Math.min(Math.max(Math.round(height), floor), max)
}

function loadFlowHeight(): number | null {
  try {
    const stored = Number(localStorage.getItem(FLOW_HEIGHT_KEY))
    if (stored > 0) return Math.max(Math.round(stored), MIN_FLOW_HEIGHT)
  } catch {
    // Storage may be unavailable; fall back to the default.
  }
  return null
}

function loadSidebarWidth() {
  try {
    const stored = Number(localStorage.getItem(SIDEBAR_WIDTH_KEY))
    if (stored > 0) return clampSidebarWidth(stored)
  } catch {
    // Storage may be unavailable; fall back to the default.
  }
  return DEFAULT_SIDEBAR_WIDTH
}

export function loadOpen(key?: string) {
  if (!key) return false
  try {
    return localStorage.getItem(key) === '1'
  } catch {
    return false
  }
}

export function saveOpen(key: string | undefined, open: boolean) {
  if (!key) return
  try {
    localStorage.setItem(key, open ? '1' : '0')
  } catch {
    // Storage may be unavailable; state just won't persist.
  }
}

function Disclosure({
  className,
  summary,
  storageKey,
  children,
}: {
  className: string
  summary: ReactNode
  storageKey?: string
  children?: ReactNode
}) {
  const [open, setOpen] = useState(() => loadOpen(storageKey))
  const handleToggle = (e: SyntheticEvent<HTMLDetailsElement>) => {
    const next = e.currentTarget.open
    setOpen(next)
    saveOpen(storageKey, next)
  }
  return (
    <details className={className} open={open} onToggle={handleToggle}>
      <summary className="disclosure-summary">
        <UiIcon name={open ? 'chevron-down' : 'chevron-right'} />
        <span>{summary}</span>
      </summary>
      {children}
    </details>
  )
}

function CopyableEntityId({ id }: { id: string }) {
  const [copied, setCopied] = useState(false)
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  useEffect(() => {
    setCopied(false)
    if (timerRef.current) {
      clearTimeout(timerRef.current)
      timerRef.current = null
    }
    return () => {
      if (timerRef.current) {
        clearTimeout(timerRef.current)
        timerRef.current = null
      }
    }
  }, [id])

  const handleCopy = () => {
    if (!navigator.clipboard?.writeText) return
    navigator.clipboard.writeText(id).then(
      () => {
        setCopied(true)
        if (timerRef.current) clearTimeout(timerRef.current)
        timerRef.current = setTimeout(() => {
          setCopied(false)
          timerRef.current = null
        }, 1500)
      },
      () => {
        // Ignore clipboard write failures (e.g. permission denied).
      },
    )
  }

  return (
    <span className="entity-id-row">
      <code className="id">{id}</code>
      <button
        type="button"
        className={`copy-id-btn${copied ? ' is-copied' : ''}`}
        aria-label={copied ? 'Copied entity ID' : 'Copy entity ID'}
        title={copied ? 'Copied!' : 'Copy entity ID'}
        onClick={handleCopy}
      >
        <UiIcon name={copied ? 'check' : 'copy'} size={13} />
      </button>
    </span>
  )
}

function MoreDetails({ id, children }: { id: string; children?: ReactNode }) {
  return (
    <section className="more-details">
      {children}
      <Field label="Entity ID">
        <CopyableEntityId id={id} />
      </Field>
    </section>
  )
}

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="field">
      <div className="field-label">{label}</div>
      <div className="field-value">{children}</div>
    </div>
  )
}

function Chips({ items }: { items: string[] }) {
  return (
    <div className="chips">
      {items.map((t) => (
        <span key={t} className="chip">
          {t}
        </span>
      ))}
    </div>
  )
}

function TimeSeriesChart({ series }: { series: ExtensionTimeSeries }) {
  const values = series.points.map((point) => point.value)
  const min = Math.min(...values)
  const max = Math.max(...values)
  const range = max - min || 1
  const points = series.points
    .map((point, index) => {
      const x = series.points.length === 1 ? 150 : (index / (series.points.length - 1)) * 300
      const y = 84 - ((point.value - min) / range) * 76
      return `${x},${y}`
    })
    .join(' ')
  return (
    <div className="extension-chart">
      <div className="extension-chart-heading">
        <span>{series.label}</span>
        <span className="muted">
          {values.at(-1)}
          {series.unit ? ` ${series.unit}` : ''}
        </span>
      </div>
      {series.points.length > 0 ? (
        <svg viewBox="0 0 300 90" role="img" aria-label={`${series.label} time series`}>
          <polyline points={points} fill="none" vectorEffect="non-scaling-stroke" />
        </svg>
      ) : (
        <div className="note">No data points.</div>
      )}
    </div>
  )
}

function ObservationDetails({ observation }: { observation: ExtensionTargetObservation }) {
  return (
    <div className={`extension-observation extension-observation--${observation.status}`}>
      <div className="extension-observation-meta">
        <span>{observation.provenance.extensionId}</span>
        <span className="muted">{observation.status}</span>
      </div>
      {observation.badges.length > 0 && (
        <div className="extension-sidebar-badges">
          {observation.badges.map((badge) => (
            <span key={badge.id} className={`extension-sidebar-badge extension-tone-${badge.tone}`} title={badge.tooltip}>
              {badge.label}
            </span>
          ))}
        </div>
      )}
      {observation.stats.length > 0 && (
        <div className="extension-stats">
          {observation.stats.map((stat) => (
            <div key={stat.id} className="extension-stat">
              <span className="field-label">{stat.label}</span>
              <strong>
                {stat.value}
                {stat.unit ? ` ${stat.unit}` : ''}
              </strong>
            </div>
          ))}
        </div>
      )}
      {observation.timeSeries.map((series) => (
        <TimeSeriesChart key={series.id} series={series} />
      ))}
      {observation.errors.map((error) => (
        <div key={`${error.code}:${error.message}`} className="note extension-error">
          {error.message}
        </div>
      ))}
      <div className="muted extension-retrieved-at">
        Retrieved {new Date(observation.provenance.retrievedAt).toLocaleString()}
      </div>
    </div>
  )
}

export function Sidebar({
  arch,
  extensionSnapshot,
  extensionsLoading = false,
  extensionsError,
  onRefreshExtensions,
  selection,
  onNavigate,
  canBack,
  canForward,
  onBack,
  onForward,
  flow,
  stepIndex = 0,
  onStep,
  onPickFlow,
  hidden = false,
  previewHidden = false,
  onDragHideChange,
  onHide,
}: Props) {
  const nameOf = (id: string) =>
    displayName(
      arch.components[id] ??
        arch.groups[id] ??
        arch.connections[id] ??
        arch.artifacts[id] ??
        arch.sources[id] ??
        arch.flows[id] ?? { id },
    )

  const link = (id: string, suffix?: ReactNode) => {
    const kind = kindOf(arch, id)
    const comp = kind === 'component' ? arch.components[id] : undefined
    return (
      <button key={id} className="entity-link" onClick={() => onNavigate(id)}>
        <span className={`kind kind-${kind ?? 'unknown'}`}>{kind ? (KIND_LABEL[kind] ?? kind) : '?'}</span>
        {comp && (
          <span className={`entity-type-icon ${typeClass(comp.type)}`}>
            <TypeIcon type={comp.type} size={14} />
          </span>
        )}
        {suffix ? (
          <span>
            {nameOf(id)}
            {suffix}
          </span>
        ) : (
          nameOf(id)
        )}
      </button>
    )
  }

  const connectionRow = (id: string, peerId?: string, incoming = false) => {
    const c = arch.connections[id]
    return (
      <div key={id} className="connection-row">
        <button className="entity-link" onClick={() => onNavigate(id)}>
          <span className="kind kind-connection">conn</span>
          {c.name || `${nameOf(c.from!)} → ${nameOf(c.to!)}`}
        </button>
        {peerId && (
          <div className="connection-peer">
            <UiIcon
              name={incoming ? 'corner-left-up' : 'corner-down-right'}
              size={14}
              className="connection-peer-icon"
            />
            {link(peerId)}
          </div>
        )}
      </div>
    )
  }

  const sourcesSection = (e: Described) =>
    e.sources.length > 0 && (
      <section>
        <Disclosure
          className="section-disclosure sources-disclosure"
          storageKey={SOURCES_OPEN_KEY}
          summary={`Sources (${e.sources.length})`}
        >
          {e.sources.map((id) => {
            const s = arch.sources[id]
            return (
              <div key={id} className="ref">
                <div className="ref-title">
                  {displayName(s)} {s.type && <span className="chip">{s.type}</span>}
                </div>
                {s.description && <div className="muted">{s.description}</div>}
                {s.uri ? <UriLine uri={s.uri} /> : <div className="note">No location provided.</div>}
              </div>
            )
          })}
        </Disclosure>
      </section>
    )

  const artifactsSection = (e: Described) =>
    e.artifacts.length > 0 && (
      <section>
        <Disclosure
          className="section-disclosure artifacts-disclosure"
          storageKey={ARTIFACTS_OPEN_KEY}
          summary={`Artifacts (${e.artifacts.length})`}
        >
          {e.artifacts.map((id) => {
            const a = arch.artifacts[id]
            return (
              <Disclosure
                key={id}
                className="artifact"
                summary={
                  <>
                    {displayName(a)} {a.type && <span className="chip">{a.type}</span>}
                  </>
                }
              >
                <ArtifactViewer artifact={a} />
              </Disclosure>
            )
          })}
        </Disclosure>
      </section>
    )

  const references = (e: Described) => (
    <>
      {artifactsSection(e)}
      {sourcesSection(e)}
    </>
  )

  const metadata = (e: { metadata?: Record<string, unknown> }) =>
    e.metadata && Object.keys(e.metadata).length > 0 ? (
      <section>
        <h3>Metadata</h3>
        <pre className="code">{JSON.stringify(e.metadata, null, 2)}</pre>
      </section>
    ) : null

  const attachedToSection = (field: 'artifacts' | 'sources', targetId: string) => {
    const components = Object.values(arch.components).filter((c) => c[field].includes(targetId))
    const connections = Object.values(arch.connections).filter((c) => c[field].includes(targetId))
    const groups = Object.values(arch.groups).filter((g) => g[field].includes(targetId))
    const flows = Object.values(arch.flows).filter((f) => f[field].includes(targetId))
    const total = components.length + connections.length + groups.length + flows.length
    if (total === 0) return null
    return (
      <section>
        <h3>Attached to ({total})</h3>
        {components.map((c) => link(c.id))}
        {connections.map((c) => link(c.id))}
        {flows.map((f) => (
          <button
            key={f.id}
            className="entity-link"
            onClick={() => onPickFlow?.(f.id)}
            disabled={!onPickFlow}
          >
            <span className="kind kind-flow">flow</span>
            {displayName(f)}
          </button>
        ))}
        {groups.map((g) => link(g.id))}
      </section>
    )
  }

  const connectionLists = (
    outgoing: { id: string; to?: string }[],
    incoming: { id: string; from?: string }[],
  ) =>
    incoming.length + outgoing.length > 0 && (
      <section>
        <Disclosure
          className="section-disclosure connections-disclosure"
          storageKey={CONNECTIONS_OPEN_KEY}
          summary={`Connections (${incoming.length + outgoing.length})`}
        >
          {incoming.length > 0 && (
            <div className="connections-subsection">
              <h4>Incoming ({incoming.length})</h4>
              {incoming.map((x) => connectionRow(x.id, x.from, true))}
            </div>
          )}
          {outgoing.length > 0 && (
            <div className="connections-subsection">
              <h4>Outgoing ({outgoing.length})</h4>
              {outgoing.map((x) => connectionRow(x.id, x.to))}
            </div>
          )}
        </Disclosure>
      </section>
    )

  const flowsOfComponent = (componentId: string) =>
    Object.values(arch.flows).filter((f) =>
      f.steps.some((st) => {
        const c = arch.connections[st.connection]
        return c?.from === componentId || c?.to === componentId
      }),
    )

  const flowsOfConnection = (connectionId: string) =>
    Object.values(arch.flows).filter((f) => f.steps.some((st) => st.connection === connectionId))

  const flowSection = (flows: Flow[]) =>
    flows.length > 0 && (
      <section>
        <h3>Flows</h3>
        {flows.map((f) => (
          <div key={f.id}>
            <button className="entity-link" onClick={() => onPickFlow?.(f.id)}>
              <span className="kind kind-flow">flow</span>
              {f.name || f.id}
            </button>
          </div>
        ))}
      </section>
    )

  const common = (e: Described) => (
    <>{e.description && <p className="description">{e.description}</p>}</>
  )

  const extensionSection = (componentId: string) => {
    const observations = observationsForTarget(extensionSnapshot, { kind: 'component', id: componentId })
    const hasBindings = Object.keys(arch.components[componentId]?.extensions ?? {}).length > 0
    if (!hasBindings && observations.length === 0) return null
    if (observations.length === 0 && !extensionsLoading && !extensionsError) return null
    return (
      <section className="extension-section">
        <div className="extension-section-heading">
          <h3>Observability</h3>
          {onRefreshExtensions && (
            <button
              type="button"
              className="extension-refresh"
              disabled={extensionsLoading}
              onClick={onRefreshExtensions}
            >
              {extensionsLoading ? 'Loading…' : 'Refresh'}
            </button>
          )}
        </div>
        {extensionsError && <div className="note extension-error">{extensionsError}</div>}
        {observations.map((observation) => (
          <ObservationDetails
            key={`${observation.provenance.extensionId}:${observation.target.kind}:${observation.target.id}`}
            observation={observation}
          />
        ))}
      </section>
    )
  }

  const [flowHeight, setFlowHeight] = useState<number | null>(loadFlowHeight)
  const sidebarRef = useRef<HTMLElement>(null)
  const flowHeaderRef = useRef<HTMLElement>(null)
  const flowHeightRef = useRef(flowHeight)
  flowHeightRef.current = flowHeight

  const flowPanel = flow && (
    <div
      className={`flow-panel${selection ? '' : ' flow-panel--solo'}`}
      style={selection && flowHeight != null ? { height: flowHeight, maxHeight: 'calc(100% - 120px)' } : undefined}
    >
      <header ref={flowHeaderRef}>
        <div className="sidebar-heading">
          <h2>{flow.name || flow.id}</h2>
          <div className="muted">flow</div>
        </div>
        {flow.steps.length > 0 && onStep && (
          <div className="nav-buttons">
            <button className="nav-btn" aria-label="Previous step" title="Previous step (←)" disabled={stepIndex <= 0} onClick={() => onStep(stepIndex - 1)}>
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M15 5l-7 7 7 7" /></svg>
            </button>
            <button className="nav-btn" aria-label="Next step" title="Next step (→)" disabled={stepIndex >= flow.steps.length - 1} onClick={() => onStep(stepIndex + 1)}>
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M9 5l7 7-7 7" /></svg>
            </button>
          </div>
        )}
      </header>
      <div className="flow-panel-body">
        {common(flow)}
        {flow.steps[stepIndex] && (
          <Field label={`Step ${stepIndex + 1} of ${flow.steps.length}`}>
            {(() => {
              const st = flow.steps[stepIndex]
              const c = arch.connections[st.connection]
              const name = st.name || c?.name || (c ? `${nameOf(c.from!)} → ${nameOf(c.to!)}` : st.connection)
              return (
                <>
                  <div><strong>{name}</strong></div>
                  {st.description && <p className="description">{st.description}</p>}
                </>
              )
            })()}
          </Field>
        )}
        {flow.confidence && <Field label="Confidence">{flow.confidence}</Field>}
        {flow.lifecycle && <Field label="Lifecycle">{flow.lifecycle}</Field>}
        {references(flow)}
        <MoreDetails id={flow.id} />
      </div>
    </div>
  )

  let title = ''
  let subtitle: ReactNode
  let body: ReactNode = null

  if (!selection) {
    // No entity selected (flow-only sidebar).
  } else if (selection.type === 'bundle') {
    title = `${selection.connectionIds.length} connections`
    subtitle = `${nameOf(selection.source)} → ${nameOf(selection.target)}`
    body = (
      <section>
        {selection.connectionIds.map((id) => connectionRow(id, arch.connections[id].to))}
      </section>
    )
  } else if (arch.components[selection.id]) {
    const c = arch.components[selection.id]
    title = displayName(c)
    subtitle = c.type ? (
      <span className="subtitle-type">
        <TypeIcon type={c.type} size={14} /> {c.type}
      </span>
    ) : (
      'component'
    )
    const outgoing = Object.values(arch.connections).filter((x) => x.from === c.id)
    const incoming = Object.values(arch.connections).filter((x) => x.to === c.id)
    const memberGroups = Object.values(arch.groups).filter((g) => g.members.includes(c.id))
    body = (
      <>
        {common(c)}
        {extensionSection(c.id)}
        {c.perspectives && c.perspectives.length > 0 && (
          <Field label="Perspectives">
            <Chips items={c.perspectives.map((pid) => displayName(arch.perspectives[pid] ?? { id: pid }))} />
          </Field>
        )}
        {c.technology.length > 0 && (
          <Field label="Technology">
            <Chips items={c.technology} />
          </Field>
        )}
        {c.aliases.length > 0 && (
          <Field label="Aliases">
            <Chips items={c.aliases} />
          </Field>
        )}
        {c.confidence && <Field label="Confidence">{c.confidence}</Field>}
        {c.lifecycle && <Field label="Lifecycle">{c.lifecycle}</Field>}
        {c.owner && <Field label="Owner">{c.owner}</Field>}
        {c.repoUrl.length > 0 && (
          <Field label={c.repoUrl.length > 1 ? 'Repositories' : 'Repository'}>
            {c.repoUrl.map((r) => (
              <div key={r}>
                {/^https?:\/\//i.test(r) ? (
                  <a href={r} target="_blank" rel="noreferrer" className="uri">
                    {r}
                  </a>
                ) : (
                  r
                )}
              </div>
            ))}
          </Field>
        )}
        {flowSection(flowsOfComponent(c.id))}
        {metadata(c)}
        <MoreDetails id={c.id}>
          {connectionLists(outgoing, incoming)}
          {memberGroups.length > 0 && (
            <section>
              <Disclosure
                className="section-disclosure groups-disclosure"
                storageKey={GROUPS_OPEN_KEY}
                summary={`Groups (${memberGroups.length})`}
              >
                {memberGroups.map((g) => {
                  const p = arch.perspectives[g.perspectiveId]
                  return (
                    <div key={g.id} className="connection-row">
                      {link(g.id, p && <span className="muted"> · {displayName(p)}</span>)}
                    </div>
                  )
                })}
              </Disclosure>
            </section>
          )}
          {references(c)}
        </MoreDetails>
      </>
    )
  } else if (arch.groups[selection.id]) {
    const g = arch.groups[selection.id]
    const p = arch.perspectives[g.perspectiveId]
    const pName = p ? displayName(p) : g.perspectiveId
    title = displayName(g)
    subtitle = g.type ? `${g.type} · ${pName}` : pName
    const members = g.members.map((id) => arch.components[id]).filter(Boolean)
    const childGroups = g.children.map((id) => arch.groups[id]).filter(Boolean)
    const outgoing = Object.values(arch.connections).filter((x) => x.from === g.id)
    const incoming = Object.values(arch.connections).filter((x) => x.to === g.id)
    body = (
      <>
        {common(g)}
        {g.parentId && <Field label="Parent group">{link(g.parentId)}</Field>}
        {g.technology.length > 0 && (
          <Field label="Technology">
            <Chips items={g.technology} />
          </Field>
        )}
        {g.confidence && <Field label="Confidence">{g.confidence}</Field>}
        {g.lifecycle && <Field label="Lifecycle">{g.lifecycle}</Field>}
        {g.owner && <Field label="Owner">{g.owner}</Field>}
        {metadata(g)}
        <MoreDetails id={g.id}>
          {childGroups.length > 0 && (
            <section>
              <h3>Child groups ({childGroups.length})</h3>
              {childGroups.map((cg) => link(cg.id))}
            </section>
          )}
          <section>
            <h3>Components ({members.length})</h3>
            {members.length === 0 && <div className="note">No direct member components.</div>}
            {members.map((m) => link(m.id))}
          </section>
          {connectionLists(outgoing, incoming)}
          {references(g)}
        </MoreDetails>
      </>
    )
  } else if (arch.connections[selection.id]) {
    const c = arch.connections[selection.id]
    title = displayName(c)
    subtitle = (
      <span className="subtitle-type">
        <UiIcon name="workflow" size={14} /> connection
      </span>
    )
    body = (
      <>
        {common(c)}
        <Field label="From">{c.from ? link(c.from) : <span className="muted">not set</span>}</Field>
        {c.fromGroup && <Field label="From group">{link(c.fromGroup)}</Field>}
        <Field label="To">{c.to ? link(c.to) : <span className="muted">not set</span>}</Field>
        {c.toGroup && <Field label="To group">{link(c.toGroup)}</Field>}
        {c.interaction && <Field label="Interaction">{c.interaction}</Field>}
        {c.style && <Field label="Style">{c.style}</Field>}
        {c.protocol && <Field label="Protocol">{c.protocol}</Field>}
        {c.confidence && <Field label="Confidence">{c.confidence}</Field>}
        {c.lifecycle && <Field label="Lifecycle">{c.lifecycle}</Field>}
        {flowSection(flowsOfConnection(c.id))}
        {references(c)}
        {metadata(c)}
        <MoreDetails id={c.id} />
      </>
    )
  } else if (arch.artifacts[selection.id]) {
    const a = arch.artifacts[selection.id]
    const chips = getArtifactChips(a)
    title = displayName(a)
    subtitle = (
      <span className="subtitle-type">
        <span className="kind kind-artifact">{KIND_LABEL.artifact}</span>{' '}
        {chips.length > 0 ? <Chips items={chips} /> : 'artifact'}
      </span>
    )
    body = (
      <>
        {a.description && <p className="description">{a.description}</p>}
        <section>
          <ArtifactViewer artifact={a} />
        </section>
        {attachedToSection('artifacts', a.id)}
        {metadata(a)}
        <MoreDetails id={a.id} />
      </>
    )
  } else if (arch.sources[selection.id]) {
    const s = arch.sources[selection.id]
    title = displayName(s)
    subtitle = (
      <span className="subtitle-type">
        <span className="kind kind-source">{KIND_LABEL.source}</span>{' '}
        {s.type ? <span className="chip">{s.type}</span> : 'source'}
      </span>
    )
    body = (
      <>
        {s.description && <p className="description">{s.description}</p>}
        <section>
          {s.uri ? <UriLine uri={s.uri} /> : <div className="note">No location provided.</div>}
        </section>
        {attachedToSection('sources', s.id)}
        {metadata(s)}
        <MoreDetails id={s.id} />
      </>
    )
  } else {
    title = selection.id
    body = <div className="note">This entity no longer exists.</div>
  }

  const [width, setWidth] = useState(loadSidebarWidth)
  const widthRef = useRef(width)
  widthRef.current = width
  const preDragWidthRef = useRef(width)
  const resizingRef = useRef(false)
  const resizePointerIdRef = useRef<number | null>(null)
  const resizerRef = useRef<HTMLDivElement>(null)
  const previewHiddenRef = useRef(false)
  const onDragHideChangeRef = useRef(onDragHideChange)
  onDragHideChangeRef.current = onDragHideChange

  const setResizingClass = (active: boolean) => {
    document.body.classList.toggle(SIDEBAR_RESIZING_CLASS, active)
  }

  const cancelResize = () => {
    if (!resizingRef.current) return
    const pointerId = resizePointerIdRef.current
    if (pointerId !== null && resizerRef.current?.hasPointerCapture(pointerId)) {
      resizerRef.current.releasePointerCapture(pointerId)
    }
    resizingRef.current = false
    resizePointerIdRef.current = null
    setResizingClass(false)
    if (previewHiddenRef.current) {
      previewHiddenRef.current = false
      onDragHideChangeRef.current?.(false)
    }
    widthRef.current = preDragWidthRef.current
    setWidth(preDragWidthRef.current)
  }

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || !resizingRef.current) return
      e.preventDefault()
      e.stopImmediatePropagation()
      cancelResize()
    }
    window.addEventListener('keydown', onKeyDown, true)
    return () => {
      window.removeEventListener('keydown', onKeyDown, true)
      setResizingClass(false)
      if (previewHiddenRef.current) {
        previewHiddenRef.current = false
        onDragHideChangeRef.current?.(false)
      }
    }
  }, [])

  const startResize = (e: PointerEvent<HTMLDivElement>) => {
    e.preventDefault()
    e.currentTarget.setPointerCapture(e.pointerId)
    resizingRef.current = true
    resizePointerIdRef.current = e.pointerId
    preDragWidthRef.current = widthRef.current
    previewHiddenRef.current = false
    setResizingClass(true)
  }
  const onResize = (e: PointerEvent<HTMLDivElement>) => {
    if (!resizingRef.current || !e.currentTarget.hasPointerCapture(e.pointerId)) return
    const next = resolveSidebarResize(window.innerWidth - e.clientX, window.innerWidth)
    if (next.previewHidden !== previewHiddenRef.current) {
      previewHiddenRef.current = next.previewHidden
      onDragHideChange?.(next.previewHidden)
    }
    if (!next.previewHidden) {
      widthRef.current = next.width
      setWidth(next.width)
    }
  }
  const endResize = (e: PointerEvent<HTMLDivElement>) => {
    if (!resizingRef.current) return
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId)
    }
    resizingRef.current = false
    resizePointerIdRef.current = null
    setResizingClass(false)
    if (previewHiddenRef.current) {
      previewHiddenRef.current = false
      widthRef.current = preDragWidthRef.current
      setWidth(preDragWidthRef.current)
      onHide?.()
      return
    }
    try {
      localStorage.setItem(SIDEBAR_WIDTH_KEY, String(widthRef.current))
    } catch {
      // Storage may be unavailable (e.g. privacy mode); the width just won't persist.
    }
  }
  const onResizeCancel = (e: PointerEvent<HTMLDivElement>) => {
    if (!resizingRef.current) return
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId)
    }
    cancelResize()
  }

  const startFlowResize = (e: PointerEvent<HTMLDivElement>) => e.currentTarget.setPointerCapture(e.pointerId)
  const onFlowResize = (e: PointerEvent<HTMLDivElement>) => {
    if (!e.currentTarget.hasPointerCapture(e.pointerId) || !sidebarRef.current) return
    const rect = sidebarRef.current.getBoundingClientRect()
    const minHeight = flowHeaderRef.current?.offsetHeight ?? MIN_FLOW_HEIGHT
    const next = clampFlowHeight(e.clientY - rect.top, rect.height, minHeight)
    flowHeightRef.current = next
    setFlowHeight(next)
  }
  const endFlowResize = (e: PointerEvent<HTMLDivElement>) => {
    if (e.currentTarget.hasPointerCapture(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId)
    if (flowHeightRef.current == null) return
    try {
      localStorage.setItem(FLOW_HEIGHT_KEY, String(flowHeightRef.current))
    } catch {
      // Storage may be unavailable (e.g. privacy mode); the height just won't persist.
    }
  }

  const sidebarClassName = `sidebar${previewHidden ? ' sidebar--preview-hidden' : hidden ? ' sidebar--hidden' : ''}`

  const hideSidebar = () => {
    if (resizingRef.current) cancelResize()
    onHide?.()
  }

  return (
    <aside
      ref={sidebarRef}
      className={sidebarClassName}
      style={{ width }}
      aria-hidden={hidden || previewHidden || undefined}
    >
      <div
        ref={resizerRef}
        className="sidebar-resizer"
        role="separator"
        aria-orientation="vertical"
        title="Drag to resize or double-click to hide (S)"
        onPointerDown={startResize}
        onPointerMove={onResize}
        onPointerUp={endResize}
        onPointerCancel={onResizeCancel}
        onDoubleClick={hideSidebar}
      />
      {flowPanel}
      {flow && selection && (
        <div
          className="flow-resizer"
          role="separator"
          aria-orientation="horizontal"
          onPointerDown={startFlowResize}
          onPointerMove={onFlowResize}
          onPointerUp={endFlowResize}
          onPointerCancel={endFlowResize}
        />
      )}
      {selection && (
        <>
          <header>
            <div className="sidebar-heading">
              <h2>{title}</h2>
              {subtitle && <div className="muted">{subtitle}</div>}
            </div>
            <div className="nav-buttons">
              <button className="nav-btn" aria-label="Back" title={flow ? 'Back' : 'Back (←)'} disabled={!canBack} onClick={onBack}>
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M15 5l-7 7 7 7" /></svg>
              </button>
              <button className="nav-btn" aria-label="Forward" title={flow ? 'Forward' : 'Forward (→)'} disabled={!canForward} onClick={onForward}>
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M9 5l7 7-7 7" /></svg>
              </button>
            </div>
          </header>
          <div className="sidebar-body">{body}</div>
        </>
      )}
    </aside>
  )
}
