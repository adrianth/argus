import type { CSSProperties } from 'react'
import { Handle, Position, type Node, type NodeProps } from '@xyflow/react'
import { useActions } from '../context'
import { TypeIcon, UiIcon, typeClass } from '../icons'
import type { Confidence, Lifecycle } from '../model'
import type { ExtensionBadge } from '../extensions'

export interface ComponentData extends Record<string, unknown> {
  componentId?: string
  label: string
  description?: string
  type?: string
  technology?: string
  lifecycle?: Lifecycle
  confidence?: Confidence
  extensionBadges?: ExtensionBadge[]
  incomplete?: boolean
  showLifecycleBadges?: boolean
  showConfidenceBadges?: boolean
  showDescription?: boolean
}

export const LIFECYCLE_BADGE: Partial<Record<Lifecycle, { letter: string; label: string }>> = {
  proposed: { letter: 'P', label: 'Proposed' },
  deprecated: { letter: 'D', label: 'Deprecated' },
  historical: { letter: 'H', label: 'Historical' },
}

/** Renders a P, D, or H lifecycle badge when lifecycle is set to a non-current state. */
export function LifecycleBadge({ lifecycle, className }: { lifecycle?: Lifecycle; className: string }) {
  const badge = lifecycle ? LIFECYCLE_BADGE[lifecycle] : undefined
  if (!badge) return null
  return (
    <span
      className={`${className} lifecycle-${lifecycle}`}
      title={`Lifecycle: ${lifecycle}`}
      aria-label={`Lifecycle: ${badge.label}`}
    >
      <span className="lifecycle-letter">{badge.letter}</span>
    </span>
  )
}

const CONFIDENCE_ICON: Record<Confidence, 'check' | 'file-text' | 'sparkles' | 'circle-question-mark'> = {
  verified: 'check',
  documented: 'file-text',
  inferred: 'sparkles',
  unknown: 'circle-question-mark',
}

/** Renders a confidence icon badge for verified, documented, inferred, or unknown confidence. */
export function ConfidenceBadge({
  confidence,
  className,
  iconSize,
}: {
  confidence?: Confidence
  className: string
  iconSize?: number
}) {
  if (!confidence) return null
  const size = iconSize ?? (confidence === 'unknown' ? 14 : 12)
  return (
    <span
      className={`${className} confidence-${confidence}`}
      title={`Confidence: ${confidence}`}
      aria-label={`Confidence: ${confidence}`}
    >
      <UiIcon name={CONFIDENCE_ICON[confidence]} size={size} />
    </span>
  )
}

export interface ContainerData extends Record<string, unknown> {
  label: string
  collapsed: boolean
  memberCount: number
  depth?: number
  /** True when the group is collapsed and its hidden contents include a selected component or group. */
  holdsSelection?: boolean
}

export { typeClass }

const hiddenHandle = { opacity: 0, pointerEvents: 'none' as const }

function Handles() {
  return (
    <>
      <Handle type="target" position={Position.Top} style={hiddenHandle} isConnectable={false} />
      <Handle type="source" position={Position.Bottom} style={hiddenHandle} isConnectable={false} />
    </>
  )
}

/** Renders the optional lifecycle (top) and confidence (bottom) round badges on a component's right border. */
export function ComponentBadges({
  lifecycle,
  confidence,
}: {
  lifecycle?: Lifecycle
  confidence?: Confidence
}) {
  return (
    <>
      <LifecycleBadge lifecycle={lifecycle} className="node-badge node-badge-lifecycle" />
      <ConfidenceBadge confidence={confidence} className="node-badge node-badge-confidence" />
    </>
  )
}

export function ComponentNode({ data, selected }: NodeProps<Node<ComponentData>>) {
  return (
    <div className={`node component ${typeClass(data.type)}${selected ? ' selected' : ''}`}>
      <Handles />
      <span className="node-icon">
        <TypeIcon type={data.type} />
      </span>
      <div className="node-text">
        <div className="node-title">
          {data.label}
        </div>
        <div className="node-sub">{[data.type, data.technology].filter(Boolean).join(' · ') || ' '}</div>
      </div>
      {(data.showLifecycleBadges || data.showConfidenceBadges) && (
        <ComponentBadges
          lifecycle={data.showLifecycleBadges ? data.lifecycle : undefined}
          confidence={data.showConfidenceBadges ? data.confidence : undefined}
        />
      )}
      {data.extensionBadges && data.extensionBadges.length > 0 && (
        <div className="extension-node-badges" aria-label="Extension observations">
          {data.extensionBadges.map((badge, index) => (
            <span
              key={`${badge.id}:${index}`}
              className={`extension-node-badge extension-tone-${badge.tone}`}
              title={badge.tooltip ?? badge.label}
            >
              {badge.label}
            </span>
          ))}
        </div>
      )}
      {data.showDescription && data.description?.trim() && (
        <div className="node-description-popup" role="tooltip">
          {data.description}
        </div>
      )}
    </div>
  )
}

export function ContainerNode({ id, data, selected }: NodeProps<Node<ContainerData>>) {
  const { toggleContainer } = useActions()
  return (
    <div
      className={`node container${data.collapsed ? ' collapsed' : ''}${selected ? ' selected' : ''}${data.holdsSelection ? ' holds-selection' : ''}`}
      style={{ '--depth': data.depth ?? 0 } as CSSProperties}
    >
      <Handles />
      <div className="container-header">
        {data.memberCount > 0 && (
          <button
            className="chevron nodrag nopan"
            title={data.collapsed ? 'Expand' : 'Collapse'}
            onClick={(e) => {
              e.stopPropagation()
              toggleContainer(id)
            }}
          >
            <UiIcon name={data.collapsed ? 'chevron-right' : 'chevron-down'} />
          </button>
        )}
        <span className="node-title" title={data.label}>
          {data.label}
        </span>
        {data.collapsed && <span className="badge">{data.memberCount}</span>}
      </div>
    </div>
  )
}
