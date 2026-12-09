import type { CSSProperties } from 'react'
import { Handle, Position, type Node, type NodeProps } from '@xyflow/react'
import { useActions } from '../context'
import { TypeIcon, UiIcon, typeClass } from '../icons'
import type { Confidence, Lifecycle } from '../model'

export interface ComponentData extends Record<string, unknown> {
  componentId?: string
  label: string
  type?: string
  technology?: string
  lifecycle?: Lifecycle
  confidence?: Confidence
  incomplete?: boolean
  showBadges?: boolean
}

const LIFECYCLE_BADGE: Partial<Record<Lifecycle, { letter: string; label: string }>> = {
  proposed: { letter: 'P', label: 'Proposed' },
  deprecated: { letter: 'D', label: 'Deprecated' },
  historical: { letter: 'H', label: 'Historical' },
}

const CONFIDENCE_ICON: Record<Confidence, 'check' | 'file-text' | 'sparkles' | 'circle-question-mark'> = {
  verified: 'check',
  documented: 'file-text',
  inferred: 'sparkles',
  unknown: 'circle-question-mark',
}

export interface ContainerData extends Record<string, unknown> {
  label: string
  collapsed: boolean
  memberCount: number
  depth?: number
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
  const lifecycleBadge = lifecycle ? LIFECYCLE_BADGE[lifecycle] : undefined
  return (
    <>
      {lifecycleBadge && (
        <span
          className={`node-badge node-badge-lifecycle lifecycle-${lifecycle}`}
          title={`Lifecycle: ${lifecycle}`}
          aria-label={`Lifecycle: ${lifecycleBadge.label}`}
        >
          {lifecycleBadge.letter}
        </span>
      )}
      {confidence && (
        <span
          className={`node-badge node-badge-confidence confidence-${confidence}`}
          title={`Confidence: ${confidence}`}
          aria-label={`Confidence: ${confidence}`}
        >
          <UiIcon name={CONFIDENCE_ICON[confidence]} size={confidence === 'unknown' ? 14 : 12} />
        </span>
      )}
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
        <div className="node-title" title={data.label}>
          {data.label}
        </div>
        <div className="node-sub">{[data.type, data.technology].filter(Boolean).join(' · ') || ' '}</div>
      </div>
      {data.showBadges && <ComponentBadges lifecycle={data.lifecycle} confidence={data.confidence} />}
    </div>
  )
}

export function ContainerNode({ id, data, selected }: NodeProps<Node<ContainerData>>) {
  const { toggleContainer } = useActions()
  return (
    <div
      className={`node container${data.collapsed ? ' collapsed' : ''}${selected ? ' selected' : ''}`}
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
        <span className="badge">{data.memberCount}</span>
      </div>
    </div>
  )
}
