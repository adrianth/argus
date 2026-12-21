import { useLayoutEffect, useRef } from 'react'
import {
  BaseEdge,
  EdgeLabelRenderer,
  getStraightPath,
  Position,
  useInternalNode,
  type Edge,
  type EdgeProps,
  type InternalNode,
} from '@xyflow/react'
import { useActions, useEdgeLabelHover } from '../context'
import { TypeIcon, UiIcon, typeClass } from '../icons'
import type { Confidence, Interaction, Lifecycle } from '../model'
import { ConfidenceBadge, LIFECYCLE_BADGE, LifecycleBadge, type ComponentData, type ContainerData } from './nodes'

export type EdgeLinkDirection = 'outgoing' | 'incoming'

export type ConnectorStyle = 'straight' | 'sinusoid'

export const CONNECTOR_STYLES: readonly ConnectorStyle[] = ['straight', 'sinusoid']

export const CONNECTOR_STYLE_LABELS: Record<ConnectorStyle, string> = {
  straight: 'Straight',
  sinusoid: 'Sinusoid',
}

export interface EdgeLabelSpec {
  label?: string
  step?: string
  stepItems?: { n: number; name: string; lifecycle?: Lifecycle; confidence?: Confidence }[]
  lifecycle?: Lifecycle
  confidence?: Confidence
}

export interface FloatingEdgeData extends EdgeLabelSpec, Record<string, unknown> {
  /** 1-based step number currently selected in the active flow, when this edge holds multiple steps. */
  activeStep?: number
  interaction?: Interaction
  connectorStyle?: ConnectorStyle
  showLifecycleBadges?: boolean
  showConfidenceBadges?: boolean
  connectionIds: string[]
  hasReverse?: boolean
  /** Label metadata for the opposite-direction edge when `hasReverse` is true, used to avoid label overlap. */
  reverseLabel?: EdgeLabelSpec
  bundled?: boolean
  /** True when an endpoint is selected. */
  attached?: boolean
  /** True when other components are selected and this edge does not touch any of them. */
  dimmed?: boolean
  /** Direction relative to the selected component; unset when unrelated or explicitly selected. */
  linkDirection?: EdgeLinkDirection
  /** True when the edge touches a selected container or one of its descendants; its label is drawn above that container. */
  overContainer?: boolean
  /** True when the edge touches a hovered expanded container or one of its descendants; its label is drawn above that container. */
  overHoveredContainer?: boolean
  /** True when the pointer is hovering over the connection line. */
  hovered?: boolean
  /** True after hovering the connection line for the dwell delay, relocating the label and showing the info box. */
  hoverDetails?: boolean
  /** Pointer coordinates in flow space while hovering the connection. */
  hoverPoint?: { x: number; y: number }
}

export interface Rect {
  cx: number
  cy: number
  hw: number
  hh: number
}

export function rectOf(n: InternalNode): Rect {
  const w = n.measured.width ?? n.width ?? 0
  const h = n.measured.height ?? n.height ?? 0
  return { cx: n.internals.positionAbsolute.x + w / 2, cy: n.internals.positionAbsolute.y + h / 2, hw: w / 2, hh: h / 2 }
}

/** Point on the rectangle's border along the line from its centre towards (tx, ty). */
function borderPoint(r: Rect, tx: number, ty: number): [number, number] {
  const dx = tx - r.cx
  const dy = ty - r.cy
  if (dx === 0 && dy === 0) return [r.cx, r.cy]
  const scale = Math.min(dx === 0 ? Infinity : r.hw / Math.abs(dx), dy === 0 ? Infinity : r.hh / Math.abs(dy))
  return [r.cx + dx * scale, r.cy + dy * scale]
}

export const edgeDash = (interaction?: Interaction): string | undefined =>
  interaction === 'async' ? '7 5' : undefined

export const isEdgeLabelSelected = (
  selected: boolean | undefined,
  activeStep: number | undefined,
  stepNumber: string | number | undefined,
): boolean => !!selected && (activeStep === undefined || stepNumber === activeStep)

const hasLifecycleBadgeFor = (lifecycle?: Lifecycle, show?: boolean): boolean =>
  !!show && !!lifecycle && lifecycle in LIFECYCLE_BADGE

const hasConfidenceBadgeFor = (confidence?: Confidence, show?: boolean): boolean =>
  !!show && !!confidence

/** Returns true when the edge has label text, flow step(s), or at least one visible badge. */
export function hasVisibleEdgeLabel(data: FloatingEdgeData): boolean {
  if (data.label || data.step || data.stepItems) return true
  return (
    hasLifecycleBadgeFor(data.lifecycle, data.showLifecycleBadges) ||
    hasConfidenceBadgeFor(data.confidence, data.showConfidenceBadges)
  )
}

/** Renders lifecycle and confidence badges side by side on the right side of an edge label. */
export function EdgeBadges({
  lifecycle,
  confidence,
  showLifecycle,
  showConfidence,
}: {
  lifecycle?: Lifecycle
  confidence?: Confidence
  showLifecycle?: boolean
  showConfidence?: boolean
}) {
  const showLc = hasLifecycleBadgeFor(lifecycle, showLifecycle)
  const showCf = hasConfidenceBadgeFor(confidence, showConfidence)
  if (!showLc && !showCf) return null
  return (
    <span className="edge-badges">
      {showLc && <LifecycleBadge lifecycle={lifecycle} className="edge-lifecycle" />}
      {showCf && (
        <ConfidenceBadge
          confidence={confidence}
          className="edge-confidence"
          iconSize={confidence === 'unknown' ? 12 : 10}
        />
      )}
    </span>
  )
}

function hashUnit(key: string): number {
  let h = 2166136261
  for (let i = 0; i < key.length; i++) {
    h ^= key.charCodeAt(i)
    h = Math.imul(h, 16777619)
  }
  return (h >>> 0) / 0x100000000
}

/** Returns SMIL animation timing for an edge's flow dot; staggers edges deterministically and keeps bidirectional pairs half a cycle apart. */
export function edgeMotionTiming(
  length: number,
  source: string,
  target: string,
  hasReverse?: boolean,
): { dur: string; begin?: string } {
  const durSeconds = Math.max(1.2, Math.min(2.8, length / 220))
  const pairKey = source < target ? `${source}\0${target}` : `${target}\0${source}`
  const base = hashUnit(pairKey)
  const phase = hasReverse && source > target ? (base + 0.5) % 1 : base
  const offset = +(phase * durSeconds).toFixed(2)
  return {
    dur: `${durSeconds.toFixed(2)}s`,
    begin: offset > 0 ? `${(-offset).toFixed(2)}s` : undefined,
  }
}

/** A wrapped label keeps the full available width; shrink the text to its widest line. */
function FitText({ text }: { text?: string }) {
  const ref = useRef<HTMLSpanElement>(null)
  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    el.style.width = ''
    const box = el.getBoundingClientRect()
    if (!el.offsetWidth || !box.width) return
    const range = document.createRange()
    range.selectNodeContents(el)
    const widest = Math.max(...Array.from(range.getClientRects(), (r) => r.width))
    const scale = box.width / el.offsetWidth
    if (Number.isFinite(widest) && widest > 0) el.style.width = `${Math.ceil(widest / scale) + 1}px`
  }, [text])
  return <span ref={ref}>{text}</span>
}

/** Returns `[sx, sy, tx, ty]` on node borders, offsetting opposite-direction edges onto parallel lines. */
export function edgeEndpoints(sr: Rect, tr: Rect, hasReverse?: boolean): [number, number, number, number] {
  if (!hasReverse) {
    const [sx, sy] = borderPoint(sr, tr.cx, tr.cy)
    const [tx, ty] = borderPoint(tr, sr.cx, sr.cy)
    return [sx, sy, tx, ty]
  }
  const len = Math.hypot(tr.cx - sr.cx, tr.cy - sr.cy) || 1
  const dx = (tr.cx - sr.cx) / len
  const dy = (tr.cy - sr.cy) / len
  // The perpendicular flips with edge direction, so a constant offset puts each edge on its own side.
  const off = 14
  const px = -dy * off
  const py = dx * off
  // Distance along (ux, uy) from the offset centre (px, py) to the rectangle border.
  const exit = (r: Rect, ux: number, uy: number) => {
    const axis = (o: number, u: number, half: number) => (u === 0 ? Infinity : ((u > 0 ? half : -half) - o) / u)
    return Math.min(axis(px, ux, r.hw), axis(py, uy, r.hh))
  }
  const us = exit(sr, dx, dy)
  const ut = exit(tr, -dx, -dy)
  return [sr.cx + px + dx * us, sr.cy + py + dy * us, tr.cx + px - dx * ut, tr.cy + py - dy * ut]
}

const EDGE_LABEL_MAX_WIDTH = 220

export function estimateEdgeLabelSize(
  spec: EdgeLabelSpec,
  showLifecycle?: boolean,
  showConfidence?: boolean,
): { width: number; height: number } {
  const badgeWidthChars = (lc?: Lifecycle, cf?: Confidence) =>
    (hasLifecycleBadgeFor(lc, showLifecycle) ? 3 : 0) + (hasConfidenceBadgeFor(cf, showConfidence) ? 3 : 0)
  const chars = spec.stepItems
    ? Math.max(
        ...spec.stepItems.map(
          (i) => i.name.length + String(i.n).length + 3 + badgeWidthChars(i.lifecycle, i.confidence),
        ),
      )
    : (spec.label?.length ?? 0) +
      (spec.step ? spec.step.length + 3 : 0) +
      badgeWidthChars(spec.lifecycle, spec.confidence)
  const rawWidth = chars * 6 + 16
  const width = Math.min(EDGE_LABEL_MAX_WIDTH, rawWidth)
  const linesPerItem = Math.max(1, Math.ceil(rawWidth / EDGE_LABEL_MAX_WIDTH))
  const height = (12 + 14 * linesPerItem) * (spec.stepItems?.length ?? 1)
  return { width, height }
}

/** Computes `[lx, ly]` for an edge label, sliding bidirectional labels along their lines towards their sources until they clear. */
/** Determines which face of `r` the border point `(px, py)` lies on. */
export function rectFace(r: Rect, px: number, py: number): Position {
  const dx = (px - r.cx) / (r.hw || 1)
  const dy = (py - r.cy) / (r.hh || 1)
  if (Math.abs(dx) >= Math.abs(dy)) return dx >= 0 ? Position.Right : Position.Left
  return dy >= 0 ? Position.Bottom : Position.Top
}

/** Computes a smooth single S-curve (symmetric eased cubic Bezier) between two faces. */
export function getSinusoidPath(params: {
  sourceX: number
  sourceY: number
  targetX: number
  targetY: number
  sourcePosition: Position
  targetPosition: Position
}): [path: string, labelX: number, labelY: number] {
  const { sourceX: sx, sourceY: sy, targetX: tx, targetY: ty, sourcePosition, targetPosition } = params
  const mx = (sx + tx) / 2
  const my = (sy + ty) / 2
  const isHoriz = (pos: Position) => pos === Position.Left || pos === Position.Right
  const c1x = isHoriz(sourcePosition) ? mx : sx
  const c1y = isHoriz(sourcePosition) ? sy : my
  const c2x = isHoriz(targetPosition) ? mx : tx
  const c2y = isHoriz(targetPosition) ? ty : my
  // Evaluate cubic Bezier at t = 0.5 for exact curve midpoint.
  const lx = 0.125 * sx + 0.375 * c1x + 0.375 * c2x + 0.125 * tx
  const ly = 0.125 * sy + 0.375 * c1y + 0.375 * c2y + 0.125 * ty
  return [`M${sx},${sy} C${c1x},${c1y} ${c2x},${c2y} ${tx},${ty}`, lx, ly]
}

/** Computes SVG path data and label midpoint for the chosen connector style. */
export function edgePath(
  sr: Rect,
  tr: Rect,
  sx: number,
  sy: number,
  tx: number,
  ty: number,
  style: ConnectorStyle = 'straight',
): { path: string; labelX: number; labelY: number } {
  if (style === 'straight') {
    const [path, labelX, labelY] = getStraightPath({ sourceX: sx, sourceY: sy, targetX: tx, targetY: ty })
    return { path, labelX, labelY }
  }
  const sourcePosition = rectFace(sr, sx, sy)
  const targetPosition = rectFace(tr, tx, ty)
  const [path, labelX, labelY] = getSinusoidPath({
    sourceX: sx,
    sourceY: sy,
    targetX: tx,
    targetY: ty,
    sourcePosition,
    targetPosition,
  })
  return { path, labelX, labelY }
}

export function edgeLabelPosition(
  sr: Rect,
  tr: Rect,
  sx: number,
  sy: number,
  tx: number,
  ty: number,
  data: FloatingEdgeData,
): [number, number] {
  const style = data.connectorStyle ?? 'straight'
  const { labelX: mx, labelY: my } = edgePath(sr, tr, sx, sy, tx, ty, style)
  if (!data.hasReverse || !hasVisibleEdgeLabel(data)) return [mx, my]
  if (
    data.reverseLabel &&
    !hasVisibleEdgeLabel({
      ...data.reverseLabel,
      connectionIds: data.connectionIds,
      showLifecycleBadges: data.showLifecycleBadges,
      showConfidenceBadges: data.showConfidenceBadges,
    })
  ) {
    return [mx, my]
  }
  const [rsx, rsy, rtx, rty] = edgeEndpoints(tr, sr, true)
  const { labelX: rmx, labelY: rmy } = edgePath(tr, sr, rsx, rsy, rtx, rty, style)
  const ox = mx - rmx
  const oy = my - rmy
  const len = Math.hypot(tx - sx, ty - sy) || 1
  const dx = (tx - sx) / len
  const dy = (ty - sy) / len
  const selfSize = estimateEdgeLabelSize(data, data.showLifecycleBadges, data.showConfidenceBadges)
  const revSize = data.reverseLabel
    ? estimateEdgeLabelSize(data.reverseLabel, data.showLifecycleBadges, data.showConfidenceBadges)
    : selfSize
  const reqW = (selfSize.width + revSize.width) / 2
  const reqH = (selfSize.height + revSize.height) / 2
  let gap = 0
  while (gap < len * 0.6 && Math.abs(ox - dx * gap) < reqW && Math.abs(oy - dy * gap) < reqH) {
    gap += 2
  }
  return [mx - (dx * gap) / 2, my - (dy * gap) / 2]
}

export interface EndpointSummary {
  kind: 'component' | 'container'
  name: string
  typeLabel?: string
  componentType?: string
}

/** Extracts display name, type, and icon metadata for a connected component or group node. */
export function endpointSummary(node: { type?: string; data?: Record<string, unknown> } | undefined): EndpointSummary | null {
  if (!node?.data) return null
  if (node.type === 'container') {
    const data = node.data as ContainerData
    const typeLabel =
      data.collapsed && data.memberCount > 0
        ? `group · ${data.memberCount} ${data.memberCount === 1 ? 'member' : 'members'}`
        : 'group'
    return { kind: 'container', name: data.label, typeLabel }
  }
  const data = node.data as ComponentData
  return { kind: 'component', name: data.label, componentType: data.type }
}

/** Returns true when `point` (in flow coordinates) falls inside the edge's default label bounding box. */
export function isPointInEdgeLabelBox(
  sr: Rect,
  tr: Rect,
  data: FloatingEdgeData,
  point: { x: number; y: number },
): boolean {
  if (!hasVisibleEdgeLabel(data)) return false
  const [sx, sy, tx, ty] = edgeEndpoints(sr, tr, data.hasReverse)
  const [lx, ly] = edgeLabelPosition(sr, tr, sx, sy, tx, ty, data)
  const { width, height } = estimateEdgeLabelSize(data, data.showLifecycleBadges, data.showConfidenceBadges)
  const hw = width / 2
  const hh = height / 2
  return point.x >= lx - hw && point.x <= lx + hw && point.y >= ly - hh && point.y <= ly + hh
}

/** Returns true when the edge's default label box is fully inside the current viewport. */
export function isEdgeLabelInView(
  sr: Rect,
  tr: Rect,
  data: FloatingEdgeData,
  viewport: { x: number; y: number; zoom: number },
  size: { width: number; height: number },
): boolean {
  if (!hasVisibleEdgeLabel(data) || size.width <= 0 || size.height <= 0) return false
  const [sx, sy, tx, ty] = edgeEndpoints(sr, tr, data.hasReverse)
  const [lx, ly] = edgeLabelPosition(sr, tr, sx, sy, tx, ty, data)
  const { width, height } = estimateEdgeLabelSize(data, data.showLifecycleBadges, data.showConfidenceBadges)
  const cx = lx * viewport.zoom + viewport.x
  const cy = ly * viewport.zoom + viewport.y
  const hw = (width * viewport.zoom) / 2
  const hh = (height * viewport.zoom) / 2
  return cx - hw >= 0 && cy - hh >= 0 && cx + hw <= size.width && cy + hh <= size.height
}

/** Returns the hover pointer position when active, or the default edge label position otherwise. */
export function resolvedEdgeLabelPosition(
  sr: Rect,
  tr: Rect,
  sx: number,
  sy: number,
  tx: number,
  ty: number,
  data: FloatingEdgeData,
): [number, number] {
  if (data.hoverDetails && data.hoverPoint) return [data.hoverPoint.x, data.hoverPoint.y]
  return edgeLabelPosition(sr, tr, sx, sy, tx, ty, data)
}

export function FloatingEdge({ id, source, target, data, selected, markerEnd }: EdgeProps<Edge<FloatingEdgeData>>) {
  const s = useInternalNode(source)
  const t = useInternalNode(target)
  const { selectEdge } = useActions()
  const onEdgeLabelHover = useEdgeLabelHover()

  if (!s || !t || !data) return null

  const sr = rectOf(s)
  const tr = rectOf(t)
  const [sx, sy, tx, ty] = edgeEndpoints(sr, tr, data.hasReverse)
  const { path } = edgePath(sr, tr, sx, sy, tx, ty, data.connectorStyle)
  const items = data.stepItems
  const showLabel = hasVisibleEdgeLabel(data)
  const [lx, ly] = resolvedEdgeLabelPosition(sr, tr, sx, sy, tx, ty, data)
  const srcInfo = data.hoverDetails ? endpointSummary(s) : null
  const tgtInfo = data.hoverDetails ? endpointSummary(t) : null
  const linkClass = data.linkDirection ? `edge-${data.linkDirection}` : undefined
  const dotClass = selected ? 'edge-selected' : linkClass
  const motion = edgeMotionTiming(Math.hypot(tx - sx, ty - sy), source, target, data.hasReverse)
  return (
    <>
      <BaseEdge
        id={id}
        path={path}
        markerEnd={markerEnd}
        interactionWidth={data.dimmed ? 0 : data.hasReverse ? 12 : 16}
        className={[selected && 'edge-selected', linkClass, data.hovered && 'edge-hovered', data.dimmed && 'edge-dimmed'].filter(Boolean).join(' ') || undefined}
        style={{
          strokeDasharray: edgeDash(data.interaction),
          strokeWidth: data.bundled ? 2.5 : 1.6,
        }}
      />
      {dotClass && (
        <circle className={`edge-flow-dot ${dotClass}`} r={selected ? 4.5 : data.bundled ? 4 : 3.2}>
          <animateMotion dur={motion.dur} begin={motion.begin} repeatCount="indefinite" path={path} />
        </circle>
      )}
      {(showLabel || data.hoverDetails) && (
        <EdgeLabelRenderer>
          <div
            className={`edge-labels nodrag nopan${selected ? ' selected' : ''}${data.linkDirection ? ' linked' : ''}${data.overContainer ? ' over-container' : ''}${data.overHoveredContainer ? ' over-hovered-container' : ''}${data.hovered ? ' hovered' : ''}${data.hoverDetails ? ' hover-details' : ''}${data.hoverDetails && data.hoverPoint ? ' hover-relocated' : ''}${data.dimmed ? ' dimmed' : ''}`}
            style={{ transform: `translate(-50%, -50%) translate(${lx}px, ${ly}px)` }}
            onMouseEnter={(ev) => {
              if (!data.dimmed) {
                onEdgeLabelHover(id, true, {
                  source,
                  target,
                  clientPoint: { x: ev.clientX, y: ev.clientY },
                  shiftKey: ev.shiftKey,
                })
              }
            }}
            onMouseLeave={() => onEdgeLabelHover(id, false)}
          >
            {showLabel &&
              (items ?? [{ n: data.step, name: data.label, lifecycle: data.lifecycle, confidence: data.confidence }]).map((i) => {
                const labelSelected = isEdgeLabelSelected(selected, data.activeStep, i.n)
                return (
                  <div
                    key={i.n ?? 'label'}
                    className={`edge-label${labelSelected ? ' selected' : ''}${linkClass ? ` ${linkClass}` : ''}`}
                    onClick={(ev) => {
                      if (data.dimmed) return
                      if (i.n !== undefined) ev.stopPropagation()
                      selectEdge(id, data.connectionIds, source, target, i.n !== undefined ? Number(i.n) : undefined)
                    }}
                  >
                    {i.n && <span className="edge-step">{i.n}</span>}
                    {i.name && <FitText text={i.name} />}
                    <EdgeBadges
                      lifecycle={i.lifecycle}
                      confidence={i.confidence}
                      showLifecycle={data.showLifecycleBadges}
                      showConfidence={data.showConfidenceBadges}
                    />
                  </div>
                )
              })}
            {data.hoverDetails && (srcInfo || tgtInfo) && (
              <div className="edge-hover-info">
                {[srcInfo, tgtInfo].map(
                  (info, idx) =>
                    info && (
                      <div key={idx} className="edge-hover-row">
                        {idx === 1 && <UiIcon name="corner-down-right" size={14} className="edge-hover-arrow" />}
                        <span
                          className={`entity-type-icon${info.kind === 'component' ? ` ${typeClass(info.componentType)}` : ''}`}
                        >
                          {info.kind === 'container' ? (
                            <UiIcon name="folder-open" size={13} />
                          ) : (
                            <TypeIcon type={info.componentType} size={13} />
                          )}
                        </span>
                        <span className="edge-hover-name">{info.name}</span>
                        {info.typeLabel && <span className="edge-hover-type">· {info.typeLabel}</span>}
                      </div>
                    ),
                )}
              </div>
            )}
          </div>
        </EdgeLabelRenderer>
      )}
    </>
  )
}
