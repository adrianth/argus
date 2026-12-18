import { useLayoutEffect, useRef } from 'react'
import {
  BaseEdge,
  EdgeLabelRenderer,
  getStraightPath,
  useInternalNode,
  type Edge,
  type EdgeProps,
  type InternalNode,
} from '@xyflow/react'
import { useActions } from '../context'
import type { Confidence, Interaction, Lifecycle } from '../model'
import { ConfidenceBadge, LIFECYCLE_BADGE, LifecycleBadge } from './nodes'

export type EdgeLinkDirection = 'outgoing' | 'incoming'

export interface FloatingEdgeData extends Record<string, unknown> {
  label?: string
  step?: string
  /** Set when several flow steps share this edge; each is shown on its own line. */
  stepItems?: { n: number; name: string; lifecycle?: Lifecycle; confidence?: Confidence }[]
  /** 1-based step number currently selected in the active flow, when this edge holds multiple steps. */
  activeStep?: number
  interaction?: Interaction
  lifecycle?: Lifecycle
  confidence?: Confidence
  showLifecycleBadges?: boolean
  showConfidenceBadges?: boolean
  connectionIds: string[]
  hasReverse?: boolean
  bundled?: boolean
  /** True when an endpoint is selected. */
  attached?: boolean
  /** True when other components are selected and this edge does not touch any of them. */
  dimmed?: boolean
  /** Direction relative to the selected component; unset when unrelated or explicitly selected. */
  linkDirection?: EdgeLinkDirection
  /** True when the edge touches a selected container or one of its descendants; its label is drawn above that container. */
  overContainer?: boolean
}

interface Rect {
  cx: number
  cy: number
  hw: number
  hh: number
}

function rectOf(n: InternalNode): Rect {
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

export function FloatingEdge({ id, source, target, data, selected, markerEnd }: EdgeProps<Edge<FloatingEdgeData>>) {
  const s = useInternalNode(source)
  const t = useInternalNode(target)
  const { selectEdge } = useActions()

  if (!s || !t || !data) return null

  const sr = rectOf(s)
  const tr = rectOf(t)
  let [sx, sy] = borderPoint(sr, tr.cx, tr.cy)
  let [tx, ty] = borderPoint(tr, sr.cx, sr.cy)

  // Offset opposite-direction edges so they do not overlap, keeping both ends on the node borders.
  if (data.hasReverse) {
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
    sx = sr.cx + px + dx * us
    sy = sr.cy + py + dy * us
    tx = tr.cx + px - dx * ut
    ty = tr.cy + py - dy * ut
  }

  const [path, mx, my] = getStraightPath({ sourceX: sx, sourceY: sy, targetX: tx, targetY: ty })
  let lx = mx
  let ly = my
  const items = data.stepItems
  const hasLifecycleBadge = (lifecycle?: Lifecycle) => hasLifecycleBadgeFor(lifecycle, data.showLifecycleBadges)
  const hasConfidenceBadge = (confidence?: Confidence) => hasConfidenceBadgeFor(confidence, data.showConfidenceBadges)
  const showLabel = hasVisibleEdgeLabel(data)
  if (data.hasReverse && showLabel) {
    // Keep the label on its line, but slide it along the line (towards its own source) until it clears the
    // opposite edge's label. The two parallel lines are 28px apart.
    const len = Math.hypot(tx - sx, ty - sy) || 1
    const dx = (tx - sx) / len
    const dy = (ty - sy) / len
    const badgeWidthChars = (lc?: Lifecycle, cf?: Confidence) =>
      (hasLifecycleBadge(lc) ? 3 : 0) + (hasConfidenceBadge(cf) ? 3 : 0)
    const chars = items
      ? Math.max(...items.map((i) => i.name.length + String(i.n).length + 3 + badgeWidthChars(i.lifecycle, i.confidence)))
      : (data.label?.length ?? 0) + (data.step ? data.step.length + 3 : 0) + badgeWidthChars(data.lifecycle, data.confidence)
    const w = chars * 7 + 20
    const h = 26 * (items?.length ?? 1)
    let gap = 0
    while (
      gap < len * 0.6 &&
      Math.abs(-dy * 28 + dx * gap) < w &&
      Math.abs(dx * 28 + dy * gap) < h
    ) {
      gap += 2
    }
    lx -= (dx * gap) / 2
    ly -= (dy * gap) / 2
  }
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
        className={[selected && 'edge-selected', linkClass, data.dimmed && 'edge-dimmed'].filter(Boolean).join(' ') || undefined}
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
      {showLabel && (
        <EdgeLabelRenderer>
          <div
            className={`edge-labels nodrag nopan${selected ? ' selected' : ''}${data.linkDirection ? ' linked' : ''}${data.overContainer ? ' over-container' : ''}${data.dimmed ? ' dimmed' : ''}`}
            style={{ transform: `translate(-50%, -50%) translate(${lx}px, ${ly}px)` }}
          >
            {(items ?? [{ n: data.step, name: data.label, lifecycle: data.lifecycle, confidence: data.confidence }]).map((i) => {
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
          </div>
        </EdgeLabelRenderer>
      )}
    </>
  )
}
