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
import { useActions, useEdgeLabelHover, useEdgeOptionNavigate } from '../context'
import {
  nearestRoutePoint,
  routeLength,
  routePath,
  routePoint,
  type ConnectionRoute,
} from '../connectionRouting'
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

export interface EdgeHoverDescriptionItem {
  name?: string
  description: string
}

export interface FloatingEdgeData extends EdgeLabelSpec, Record<string, unknown> {
  /** True when rendered in flow view (hides connected-component rows in the hover info pop-up). */
  inFlowView?: boolean
  /** 1-based step number currently selected in the active flow, when this edge holds multiple steps. */
  activeStep?: number
  hoverDescriptions?: EdgeHoverDescriptionItem[]
  interaction?: Interaction
  connectorStyle?: ConnectorStyle
  showLifecycleBadges?: boolean
  showConfidenceBadges?: boolean
  animationsEnabled?: boolean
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
  /** True when expanded group(s) are selected and the edge does not touch them; the edge is dimmed and drawn above those containers. */
  outsideHoveredContainer?: boolean
  /** True when the pointer is hovering over the connection line. */
  hovered?: boolean
  /** True after hovering the connection line for the dwell delay, showing the info box (on a label copy at `hoverPoint` when set). */
  hoverDetails?: boolean
  /** Pointer coordinates in flow space while hovering the connection. */
  hoverPoint?: { x: number; y: number }
  /** Resolved path parameter `t` in `[0, 1]` when shifted to avoid overlapping neighboring edge labels. */
  labelT?: number
  /** View-derived route shared by rendering, labels, animation, hover, and pointer picking. */
  route?: ConnectionRoute
  /** Opposite direction's route, used to restore pair-specific label separation. */
  reverseRoute?: ConnectionRoute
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

export interface FitTextElement {
  isConnected?: boolean
  style: { width: string }
  offsetWidth: number
  getBoundingClientRect(): { width: number }
}

export type MeasureTextLineRects = (el: FitTextElement) => readonly { width: number }[]

function defaultMeasureLineRects(el: FitTextElement): readonly { width: number }[] {
  const range = document.createRange()
  range.selectNodeContents(el as unknown as Node)
  return Array.from(range.getClientRects())
}

/**
 * Measures and shrinks wrapped label spans in two phases (all DOM reads, then all style writes)
 * so mounting hundreds of edge labels triggers a single layout pass instead of N forced reflows.
 */
export function fitTextBatch(
  elements: Iterable<FitTextElement>,
  measureLineRects: MeasureTextLineRects = defaultMeasureLineRects,
): void {
  const updates: [FitTextElement, string][] = []
  for (const el of elements) {
    if (el.isConnected === false) continue
    const offsetWidth = el.offsetWidth
    const boxWidth = el.getBoundingClientRect().width
    if (!offsetWidth || !boxWidth) continue
    const rects = measureLineRects(el)
    if (rects.length <= 1) continue
    let widest = 0
    for (const r of rects) {
      if (r.width > widest) widest = r.width
    }
    const scale = boxWidth / offsetWidth
    if (Number.isFinite(widest) && widest > 0 && scale > 0) {
      updates.push([el, `${Math.ceil(widest / scale) + 1}px`])
    }
  }
  for (const [el, width] of updates) {
    el.style.width = width
  }
}

const pendingFitText = new Set<HTMLSpanElement>()
let fitTextScheduled = false

function scheduleFitText(el: HTMLSpanElement) {
  pendingFitText.add(el)
  if (fitTextScheduled) return
  fitTextScheduled = true
  queueMicrotask(() => {
    fitTextScheduled = false
    if (pendingFitText.size === 0) return
    const batch = Array.from(pendingFitText)
    pendingFitText.clear()
    fitTextBatch(batch)
  })
}

/** A wrapped label keeps the full available width; shrink the text to its widest line. */
function FitText({ text }: { text?: string }) {
  const ref = useRef<HTMLSpanElement>(null)
  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    if (el.style.width) el.style.width = ''
    scheduleFitText(el)
    return () => {
      pendingFitText.delete(el)
    }
  }, [text])
  return (
    <span ref={ref} className="edge-text">
      {text}
    </span>
  )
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

// Maximum width of the label text. Step number and badges sit beside it and are not counted against this cap.
const EDGE_LABEL_MAX_WIDTH = 220
const EDGE_LABEL_FONT = '11.5px system-ui, -apple-system, "Segoe UI", Roboto, sans-serif'
// Approximate pixel width per character for the step number and badge slots, and for text when no canvas is available.
const EDGE_CHAR_PX = 6

let edgeMeasureCtx: CanvasRenderingContext2D | null | undefined

/** Rendered width of label text in px, or `undefined` without a canvas (Node tests, SSR). */
function measureEdgeText(text: string): number | undefined {
  if (edgeMeasureCtx === undefined) {
    edgeMeasureCtx = typeof document === 'undefined' ? null : document.createElement('canvas').getContext('2d')
  }
  if (!edgeMeasureCtx) return undefined
  edgeMeasureCtx.font = EDGE_LABEL_FONT
  return edgeMeasureCtx.measureText(text).width
}

export function estimateEdgeLabelSize(
  spec: EdgeLabelSpec,
  showLifecycle?: boolean,
  showConfidence?: boolean,
): { width: number; height: number } {
  const badgeChars = (lc?: Lifecycle, cf?: Confidence) =>
    (hasLifecycleBadgeFor(lc, showLifecycle) ? 3 : 0) + (hasConfidenceBadgeFor(cf, showConfidence) ? 3 : 0)
  const textPx = (name: string) => measureEdgeText(name) ?? name.length * EDGE_CHAR_PX
  // Each row: wrapped text (capped) + fixed slots (step number, badges) + horizontal padding and border.
  const rows = spec.stepItems
    ? spec.stepItems.map((i) => ({
        textPx: textPx(i.name),
        slotChars: String(i.n).length + 3 + badgeChars(i.lifecycle, i.confidence),
      }))
    : [
        {
          textPx: textPx(spec.label ?? ''),
          slotChars: (spec.step ? spec.step.length + 3 : 0) + badgeChars(spec.lifecycle, spec.confidence),
        },
      ]
  const width = Math.max(
    ...rows.map((r) => Math.min(EDGE_LABEL_MAX_WIDTH, r.textPx) + r.slotChars * EDGE_CHAR_PX + 16),
  )
  const linesPerItem = Math.max(1, Math.ceil(Math.max(...rows.map((r) => r.textPx)) / EDGE_LABEL_MAX_WIDTH))
  const height = (6 + 14 * linesPerItem) * (spec.stepItems?.length ?? 1)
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
  route?: ConnectionRoute,
): { path: string; labelX: number; labelY: number } {
  if (route) {
    const midpoint = routePoint(route, style, 0.5)
    return { path: routePath(route, style), labelX: midpoint.x, labelY: midpoint.y }
  }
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

/** Evaluates a point along the edge path at parameter `t` in `[0, 1]`. */
export function edgePathPoint(
  sr: Rect,
  tr: Rect,
  sx: number,
  sy: number,
  tx: number,
  ty: number,
  style: ConnectorStyle = 'straight',
  t = 0.5,
  route?: ConnectionRoute,
): [number, number] {
  if (route) {
    const p = routePoint(route, style, t)
    return [p.x, p.y]
  }
  if (style === 'straight') {
    return [sx + (tx - sx) * t, sy + (ty - sy) * t]
  }
  const sourcePosition = rectFace(sr, sx, sy)
  const targetPosition = rectFace(tr, tx, ty)
  const mx = (sx + tx) / 2
  const my = (sy + ty) / 2
  const isHoriz = (pos: Position) => pos === Position.Left || pos === Position.Right
  const c1x = isHoriz(sourcePosition) ? mx : sx
  const c1y = isHoriz(sourcePosition) ? sy : my
  const c2x = isHoriz(targetPosition) ? mx : tx
  const c2y = isHoriz(targetPosition) ? ty : my
  const u = 1 - t
  const u2 = u * u
  const t2 = t * t
  const x = u2 * u * sx + 3 * u2 * t * c1x + 3 * u * t2 * c2x + t2 * t * tx
  const y = u2 * u * sy + 3 * u2 * t * c1y + 3 * u * t2 * c2y + t2 * t * ty
  return [x, y]
}

/** Returns the point on the edge path closest to `point`. */
export function nearestEdgePathPoint(
  sr: Rect,
  tr: Rect,
  sx: number,
  sy: number,
  tx: number,
  ty: number,
  style: ConnectorStyle = 'straight',
  point: { x: number; y: number },
  route?: ConnectionRoute,
): [number, number] {
  if (route) {
    const nearest = nearestRoutePoint(route, style, point).point
    return [nearest.x, nearest.y]
  }
  if (style === 'straight') {
    const dx = tx - sx
    const dy = ty - sy
    const lenSq = dx * dx + dy * dy
    const t = lenSq > 0 ? clamp(((point.x - sx) * dx + (point.y - sy) * dy) / lenSq, 0, 1) : 0
    return [sx + dx * t, sy + dy * t]
  }
  const distSq = (t: number) => {
    const [x, y] = edgePathPoint(sr, tr, sx, sy, tx, ty, style, t)
    return (x - point.x) ** 2 + (y - point.y) ** 2
  }
  const SAMPLES = 64
  let bestT = 0
  let bestD = Infinity
  for (let i = 0; i <= SAMPLES; i++) {
    const d = distSq(i / SAMPLES)
    if (d < bestD) {
      bestD = d
      bestT = i / SAMPLES
    }
  }
  let lo = Math.max(0, bestT - 1 / SAMPLES)
  let hi = Math.min(1, bestT + 1 / SAMPLES)
  for (let i = 0; i < 30; i++) {
    const m1 = lo + (hi - lo) / 3
    const m2 = hi - (hi - lo) / 3
    if (distSq(m1) < distSq(m2)) hi = m2
    else lo = m1
  }
  return edgePathPoint(sr, tr, sx, sy, tx, ty, style, (lo + hi) / 2)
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
  if (data.labelT !== undefined) {
    return edgePathPoint(sr, tr, sx, sy, tx, ty, style, data.labelT, data.route)
  }
  const { labelX: mx, labelY: my } = edgePath(sr, tr, sx, sy, tx, ty, style, data.route)
  if (data.route && !data.hasReverse) return [mx, my]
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
  const reverseEnds = data.reverseRoute?.points
  const [rsx, rsy, rtx, rty] = reverseEnds
    ? [reverseEnds[0].x, reverseEnds[0].y, reverseEnds[1].x, reverseEnds[1].y]
    : edgeEndpoints(tr, sr, true)
  const { labelX: rmx, labelY: rmy } = edgePath(tr, sr, rsx, rsy, rtx, rty, style, data.reverseRoute)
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

const LABEL_COLLISION_GAP_X = 3
const LABEL_COLLISION_GAP_Y = 1
const LABEL_CARD_MARGIN = 4
const LABEL_GROUP_MARGIN = 4
const LABEL_NAME_MARGIN = 4
const LABEL_T_MIN = 0.12
const LABEL_T_MAX = 0.88
const OVERLAP_EPS = 1e-3
const RELAX_MAX_STEPS = 200
const SCORE_AREA_COUNT = 4

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v))
}

/** Lexicographic score comparison; the first four entries are overlap areas, later ones path-parameter distances. */
function isLowerScore(a: readonly number[], b: readonly number[]): boolean {
  for (let i = 0; i < a.length; i++) {
    const eps = i < SCORE_AREA_COUNT ? OVERLAP_EPS : 1e-4
    if (a[i] < b[i] - eps) return true
    if (a[i] > b[i] + eps) return false
  }
  return false
}

function boxOverlapArea(
  ax: number,
  ay: number,
  ahw: number,
  ahh: number,
  bx: number,
  by: number,
  bhw: number,
  bhh: number,
  gapX = 0,
  gapY = gapX,
): number {
  const ox = ahw + bhw + gapX - Math.abs(ax - bx)
  if (ox <= OVERLAP_EPS) return 0
  const oy = ahh + bhh + gapY - Math.abs(ay - by)
  if (oy <= OVERLAP_EPS) return 0
  return ox * oy
}

function commonAncestors(
  a: string,
  b: string,
  parents: ReadonlyMap<string, string | undefined> | undefined,
): Set<string> {
  const result = new Set<string>()
  if (!parents) return result
  const ancestorsA = new Set<string>()
  for (let p = parents.get(a); p; p = parents.get(p)) ancestorsA.add(p)
  for (let p = parents.get(b); p; p = parents.get(p)) {
    if (ancestorsA.has(p)) result.add(p)
  }
  return result
}

interface LabelPlacementItem {
  id: string
  source: string
  target: string
  hasReverse: boolean
  sr: Rect
  tr: Rect
  sx: number
  sy: number
  tx: number
  ty: number
  hw: number
  hh: number
  baseX: number
  baseY: number
  baseNameOverlap: number
  baseCardOverlap: number
  baseGroupOverlap: number
  applicableGroups: readonly Rect[]
  t0: number
  t: number
  x: number
  y: number
  moved: boolean
  route?: ConnectionRoute
}

export interface GroupBoxRect {
  id: string
  rect: Rect
}

export interface EdgeLabelLayoutOptions {
  connectorStyle?: ConnectorStyle
  showLifecycleBadges?: boolean
  showConfidenceBadges?: boolean
  /** Title text boxes of visible components and groups; labels avoid these first. */
  nameRects?: readonly Rect[]
  /** Solid card boxes (visible components and collapsed groups); defaults to non-group entries of `nodeRects`. */
  cardRects?: readonly Rect[]
  /** Expanded group bounding boxes; labels minimize overlap with these last, excluding groups enclosing both endpoints. */
  groupRects?: readonly GroupBoxRect[]
  /** Node-to-parentId mapping used to identify expanded groups that contain both endpoints of a connection. */
  nodeParents?: ReadonlyMap<string, string | undefined>
}

/**
 * Computes per-edge path parameters `t` in `[0, 1]` that minimize label collisions in priority order:
 * titles (`nameRects`), other connection labels, solid component/collapsed-group cards (`cardRects`),
 * expanded group boxes (`groupRects`, excluding groups containing both endpoints), and distance from baseline.
 * Only edges whose baseline label box triggers any of those overlaps are adjusted; the rest are omitted.
 */
export function computeEdgeLabelOffsets(
  edges: readonly Pick<Edge<FloatingEdgeData>, 'id' | 'source' | 'target' | 'data'>[],
  nodeRects: ReadonlyMap<string, Rect>,
  options: EdgeLabelLayoutOptions = {},
): Map<string, number> {
  const style = options.connectorStyle ?? 'straight'
  const showLifecycle = options.showLifecycleBadges
  const showConfidence = options.showConfidenceBadges

  const evalPoint = (item: Pick<LabelPlacementItem, 'sr' | 'tr' | 'sx' | 'sy' | 'tx' | 'ty' | 'route'>, t: number) =>
    edgePathPoint(item.sr, item.tr, item.sx, item.sy, item.tx, item.ty, style, t, item.route)

  const nameRects = options.nameRects ?? []
  const groupRects = options.groupRects ?? []
  const groupIds = new Set(groupRects.map((g) => g.id))
  const cardRects =
    options.cardRects ??
    [...nodeRects.entries()].filter(([id]) => !groupIds.has(id)).map(([, rect]) => rect)

  const rectListOverlap = (
    item: Pick<LabelPlacementItem, 'hw' | 'hh'>,
    x: number,
    y: number,
    rects: readonly Rect[],
    margin: number,
  ): number => {
    let sum = 0
    for (const r of rects) sum += boxOverlapArea(x, y, item.hw, item.hh, r.cx, r.cy, r.hw, r.hh, margin)
    return sum
  }

  const nameOverlap = (item: Pick<LabelPlacementItem, 'hw' | 'hh'>, x: number, y: number): number =>
    rectListOverlap(item, x, y, nameRects, LABEL_NAME_MARGIN)

  const cardOverlap = (item: Pick<LabelPlacementItem, 'hw' | 'hh'>, x: number, y: number): number =>
    rectListOverlap(item, x, y, cardRects, LABEL_CARD_MARGIN)

  const groupOverlap = (
    item: Pick<LabelPlacementItem, 'hw' | 'hh' | 'applicableGroups'>,
    x: number,
    y: number,
  ): number => rectListOverlap(item, x, y, item.applicableGroups, LABEL_GROUP_MARGIN)

  const items: LabelPlacementItem[] = []
  for (const e of edges) {
    if (!e.data) continue
    const sr = nodeRects.get(e.source)
    const tr = nodeRects.get(e.target)
    if (!sr || !tr || (sr.hw <= 0 && sr.hh <= 0) || (tr.hw <= 0 && tr.hh <= 0)) continue

    const effectiveData: FloatingEdgeData = {
      ...e.data,
      connectorStyle: style,
      showLifecycleBadges: showLifecycle,
      showConfidenceBadges: showConfidence,
      labelT: undefined,
    }
    if (!hasVisibleEdgeLabel(effectiveData)) continue

    const routeEnds = effectiveData.route?.points
    const [sx, sy, tx, ty] =
      routeEnds && routeEnds.length >= 2
        ? [routeEnds[0].x, routeEnds[0].y, routeEnds[routeEnds.length - 1].x, routeEnds[routeEnds.length - 1].y]
        : edgeEndpoints(sr, tr, effectiveData.hasReverse)
    const [baseX, baseY] = edgeLabelPosition(sr, tr, sx, sy, tx, ty, effectiveData)
    const { width, height } = estimateEdgeLabelSize(effectiveData, showLifecycle, showConfidence)
    const hw = width / 2
    const hh = height / 2

    let t0 = 0.5
    if (effectiveData.hasReverse) {
      const dx = tx - sx
      const dy = ty - sy
      const lenSq = dx * dx + dy * dy
      if (lenSq > 1) {
        t0 = clamp(((baseX - sx) * dx + (baseY - sy) * dy) / lenSq, LABEL_T_MIN, LABEL_T_MAX)
      }
    }

    const excludedGroups = commonAncestors(e.source, e.target, options.nodeParents)
    const applicableGroups = groupRects
      .filter((g) => !excludedGroups.has(g.id))
      .map((g) => g.rect)

    const metricsItem = { hw, hh, applicableGroups }
    items.push({
      id: e.id,
      source: e.source,
      target: e.target,
      hasReverse: !!effectiveData.hasReverse,
      sr,
      tr,
      sx,
      sy,
      tx,
      ty,
      hw,
      hh,
      baseX,
      baseY,
      baseNameOverlap: nameOverlap(metricsItem, baseX, baseY),
      baseCardOverlap: cardOverlap(metricsItem, baseX, baseY),
      baseGroupOverlap: groupOverlap(metricsItem, baseX, baseY),
      applicableGroups,
      t0,
      t: t0,
      x: baseX,
      y: baseY,
      moved: false,
      route: effectiveData.route,
    })
  }

  const n = items.length
  if (n === 0) return new Map()

  const isBidirectionalPair = (a: LabelPlacementItem, b: LabelPlacementItem) =>
    a.hasReverse && b.hasReverse && a.source === b.target && a.target === b.source

  // Group edges whose baseline labels collide into connected components; a label covering a name seeds its own.
  const adj: number[][] = Array.from({ length: n }, () => [])
  for (let i = 0; i < n; i++) {
    const a = items[i]
    for (let j = i + 1; j < n; j++) {
      const b = items[j]
      if (isBidirectionalPair(a, b)) continue
      if (
        boxOverlapArea(
          a.x,
          a.y,
          a.hw,
          a.hh,
          b.x,
          b.y,
          b.hw,
          b.hh,
          LABEL_COLLISION_GAP_X,
          LABEL_COLLISION_GAP_Y,
        ) > 0
      ) {
        adj[i].push(j)
        adj[j].push(i)
      }
    }
  }

  const visited = new Uint8Array(n)
  const clusters: number[][] = []
  for (let i = 0; i < n; i++) {
    const item = items[i]
    const hasObstacle =
      item.baseNameOverlap > OVERLAP_EPS ||
      item.baseCardOverlap > OVERLAP_EPS ||
      item.baseGroupOverlap > OVERLAP_EPS
    if (visited[i] || (adj[i].length === 0 && !hasObstacle)) continue
    const cluster: number[] = []
    const queue = [i]
    visited[i] = 1
    while (queue.length > 0) {
      const curr = queue.pop()!
      cluster.push(curr)
      for (const next of adj[curr]) {
        if (!visited[next]) {
          visited[next] = 1
          queue.push(next)
        }
      }
    }
    clusters.push(cluster)
  }

  const totalLabelOverlap = (idx: number, x: number, y: number): number => {
    const self = items[idx]
    let sum = 0
    for (let j = 0; j < n; j++) {
      if (j === idx) continue
      const other = items[j]
      sum += boxOverlapArea(
        x,
        y,
        self.hw,
        self.hh,
        other.x,
        other.y,
        other.hw,
        other.hh,
        LABEL_COLLISION_GAP_X,
        LABEL_COLLISION_GAP_Y,
      )
    }
    return sum
  }

  const result = new Map<string, number>()

  for (const cluster of clusters) {
    let minX = Infinity
    let maxX = -Infinity
    let minY = Infinity
    let maxY = -Infinity
    for (const idx of cluster) {
      const item = items[idx]
      if (item.baseX < minX) minX = item.baseX
      if (item.baseX > maxX) maxX = item.baseX
      if (item.baseY < minY) minY = item.baseY
      if (item.baseY > maxY) maxY = item.baseY
    }
    const horizontalSpread = maxX - minX >= maxY - minY

    cluster.sort((ai, bi) => {
      const a = items[ai]
      const b = items[bi]
      const primary = horizontalSpread ? a.baseX - b.baseX : a.baseY - b.baseY
      if (Math.abs(primary) > 1e-3) return primary
      const secondary = horizontalSpread ? a.baseY - b.baseY : a.baseX - b.baseX
      if (Math.abs(secondary) > 1e-3) return secondary
      return a.id.localeCompare(b.id)
    })

    const tierDts = new Map<number, number>()
    const prefDirs = new Map<number, number>()

    // Phase 1: try both symmetric alternating polarities (-1,+1,-1... vs +1,-1,+1...) and pick the cleaner one.
    // On converging fan-out/fan-in rays, moving outer labels toward the wider end avoids pulling them together.
    const applyPolarity = (startSign: -1 | 1) => {
      const trial = new Map<
        number,
        { t: number; x: number; y: number; moved: boolean; tDir: number; nameOv: number; cardOv: number; groupOv: number }
      >()
      const fits = (item: LabelPlacementItem, x: number, y: number) =>
        nameOverlap(item, x, y) <= item.baseNameOverlap + OVERLAP_EPS &&
        cardOverlap(item, x, y) <= item.baseCardOverlap + OVERLAP_EPS &&
        groupOverlap(item, x, y) <= item.baseGroupOverlap + OVERLAP_EPS
      for (let rank = 0; rank < cluster.length; rank++) {
        const idx = cluster[rank]
        const item = items[idx]
        const prefScreenDir = rank % 2 === 0 ? startSign : -startSign
        const [pMinusX, pMinusY] = evalPoint(item, clamp(item.t0 - 0.01, 0, 1))
        const [pPlusX, pPlusY] = evalPoint(item, clamp(item.t0 + 0.01, 0, 1))
        const dxdt = (pPlusX - pMinusX) / 0.02
        const dydt = (pPlusY - pMinusY) / 0.02
        const axisDeriv = horizontalSpread ? dydt : dxdt
        const tDir = axisDeriv >= 0 ? prefScreenDir : -prefScreenDir

        const labelSpan = horizontalSpread
          ? item.hh * 2 + LABEL_COLLISION_GAP_Y
          : item.hw * 2 + LABEL_COLLISION_GAP_X
        const axisSpeed = Math.abs(axisDeriv)
        const pathSpeed = Math.hypot(dxdt, dydt) || 1
        const rawDt =
          axisSpeed > 1
            ? (labelSpan / 2 + 0.5) / axisSpeed
            : (item.hw * 2 + LABEL_COLLISION_GAP_X) / (2 * pathSpeed)
        const tierDt = clamp(rawDt, 0.005, 0.24)
        tierDts.set(idx, tierDt)

        let step = tierDt
        let chosenT = clamp(item.t0 + tDir * step, LABEL_T_MIN, LABEL_T_MAX)
        let [cx, cy] = evalPoint(item, chosenT)
        for (let attempt = 0; attempt < 6; attempt++) {
          if (fits(item, cx, cy)) break
          step *= 0.5
          chosenT = clamp(item.t0 + tDir * step, LABEL_T_MIN, LABEL_T_MAX)
          ;[cx, cy] = evalPoint(item, chosenT)
        }
        if (!fits(item, cx, cy)) {
          chosenT = item.t0
          ;[cx, cy] = [item.baseX, item.baseY]
        }
        const nameOv = nameOverlap(item, cx, cy)
        const cardOv = cardOverlap(item, cx, cy)
        const groupOv = groupOverlap(item, cx, cy)
        trial.set(idx, {
          t: chosenT,
          x: cx,
          y: cy,
          moved: Math.abs(chosenT - item.t0) > 1e-4,
          tDir,
          nameOv,
          cardOv,
          groupOv,
        })
      }
      let totalName = 0
      let totalOv = 0
      let totalCard = 0
      let totalGroup = 0
      for (let i = 0; i < cluster.length; i++) {
        const ai = cluster[i]
        const a = items[ai]
        const ta = trial.get(ai)!
        totalName += ta.nameOv
        totalCard += ta.cardOv
        totalGroup += ta.groupOv
        for (let j = i + 1; j < cluster.length; j++) {
          const bi = cluster[j]
          const b = items[bi]
          const tb = trial.get(bi)!
          totalOv += boxOverlapArea(
            ta.x,
            ta.y,
            a.hw,
            a.hh,
            tb.x,
            tb.y,
            b.hw,
            b.hh,
            LABEL_COLLISION_GAP_X,
            LABEL_COLLISION_GAP_Y,
          )
        }
      }
      return { trial, score: [totalName, totalOv, totalCard, totalGroup] }
    }

    const neg = applyPolarity(-1)
    const pos = applyPolarity(1)
    const chosen = isLowerScore(pos.score, neg.score) ? pos : neg

    for (const idx of cluster) {
      const item = items[idx]
      const state = chosen.trial.get(idx)!
      item.t = state.t
      item.x = state.x
      item.y = state.y
      item.moved = state.moved
      prefDirs.set(idx, state.tDir)
    }

    // Phase 2: resolve any remaining overlaps (names, labels, cards, groups) via bounded search.
    // Move longer edges first so they clear shorter edges' midpoints before short labels get pushed onto cards.
    const phase2Order = [...cluster].sort((ai, bi) => {
      const a = items[ai]
      const b = items[bi]
      const lenDiff = Math.hypot(b.tx - b.sx, b.ty - b.sy) - Math.hypot(a.tx - a.sx, a.ty - a.sy)
      if (Math.abs(lenDiff) > 1e-3) return lenDiff
      return a.id.localeCompare(b.id)
    })
    for (let pass = 0; pass < 3; pass++) {
      let changed = false
      for (const idx of phase2Order) {
        const item = items[idx]
        const tDir = prefDirs.get(idx) ?? 1
        // Ranked: name overlap, label overlap, card overlap, group overlap, distance from t0, moving against tDir.
        const scoreAt = (t: number, x: number, y: number) => [
          nameOverlap(item, x, y),
          totalLabelOverlap(idx, x, y),
          cardOverlap(item, x, y),
          groupOverlap(item, x, y),
          Math.abs(t - item.t0),
          (t - item.t0) * tDir >= -1e-4 ? 0 : 1,
        ]
        let best = { t: item.t, x: item.x, y: item.y, score: scoreAt(item.t, item.x, item.y) }
        if (
          best.score[0] <= OVERLAP_EPS &&
          best.score[1] <= OVERLAP_EPS &&
          best.score[2] <= OVERLAP_EPS &&
          best.score[3] <= OVERLAP_EPS
        ) {
          continue
        }

        const pathLen = Math.hypot(item.tx - item.sx, item.ty - item.sy) || 1
        const gridSteps = Math.min(64, Math.max(18, Math.ceil(pathLen / 16)))
        const tierDt = tierDts.get(idx) ?? 0.1
        const candidates: number[] = [item.t, item.t0]
        for (const k of [0.5, 1, 1.5, 2, 2.5, 3, 4]) {
          candidates.push(clamp(item.t0 + tDir * k * tierDt, LABEL_T_MIN, LABEL_T_MAX))
          candidates.push(clamp(item.t0 - tDir * k * tierDt, LABEL_T_MIN, LABEL_T_MAX))
        }
        for (let s = 0; s <= gridSteps; s++) {
          candidates.push(LABEL_T_MIN + ((LABEL_T_MAX - LABEL_T_MIN) * s) / gridSteps)
        }

        for (const candT of candidates) {
          const [cx, cy] = evalPoint(item, candT)
          const score = scoreAt(candT, cx, cy)
          if (isLowerScore(score, best.score)) best = { t: candT, x: cx, y: cy, score }
        }

        if (Math.abs(best.t - item.t) > 1e-4) {
          item.t = best.t
          item.x = best.x
          item.y = best.y
          item.moved = Math.abs(best.t - item.t0) > 1e-4
          changed = true
        }
      }
      if (!changed) break
    }

    // Phase 3: pull moved labels back towards their baseline midpoint (t0) as far as stays clear,
    // preferring shorter edges where off-center labels look most cramped.
    const relaxOrder = [...cluster].sort((ai, bi) => {
      const a = items[ai]
      const b = items[bi]
      const lenDiff = Math.hypot(a.tx - a.sx, a.ty - a.sy) - Math.hypot(b.tx - b.sx, b.ty - b.sy)
      if (Math.abs(lenDiff) > 1e-3) return lenDiff
      const distDiff = Math.abs(b.t - b.t0) - Math.abs(a.t - a.t0)
      if (Math.abs(distDiff) > 1e-4) return distDiff
      return a.id.localeCompare(b.id)
    })
    for (let pass = 0; pass < relaxOrder.length; pass++) {
      let relaxed = false
      for (const idx of relaxOrder) {
        const item = items[idx]
        if (!item.moved) continue
        const curNameOv = nameOverlap(item, item.x, item.y)
        const curLabelOv = totalLabelOverlap(idx, item.x, item.y)
        const curCardOv = cardOverlap(item, item.x, item.y)
        const curGroupOv = groupOverlap(item, item.x, item.y)
        // Walk from t0 towards the current t in ~1px steps; the first acceptable spot is the closest one.
        const span = item.t - item.t0
        const pathLen = Math.hypot(item.tx - item.sx, item.ty - item.sy) || 1
        const steps = Math.min(RELAX_MAX_STEPS, Math.ceil(Math.abs(span) * pathLen))
        for (let s = 0; s < steps; s++) {
          const candT = item.t0 + (span * s) / steps
          const [cx, cy] = s === 0 ? [item.baseX, item.baseY] : evalPoint(item, candT)
          if (nameOverlap(item, cx, cy) > curNameOv + OVERLAP_EPS) continue
          if (totalLabelOverlap(idx, cx, cy) > curLabelOv + OVERLAP_EPS) continue
          if (cardOverlap(item, cx, cy) > curCardOv + OVERLAP_EPS) continue
          if (groupOverlap(item, cx, cy) > curGroupOv + OVERLAP_EPS) continue
          item.t = candT
          item.x = cx
          item.y = cy
          item.moved = s > 0
          relaxed = true
          break
        }
      }
      if (!relaxed) break
    }

    for (const idx of cluster) {
      const item = items[idx]
      if (item.moved) result.set(item.id, item.t)
    }
  }

  return result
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
    return { kind: 'container', name: data.label }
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
  const ends = data.route?.points
  const [sx, sy, tx, ty] =
    ends && ends.length >= 2
      ? [ends[0].x, ends[0].y, ends[ends.length - 1].x, ends[ends.length - 1].y]
      : edgeEndpoints(sr, tr, data.hasReverse)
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
  const ends = data.route?.points
  const [sx, sy, tx, ty] =
    ends && ends.length >= 2
      ? [ends[0].x, ends[0].y, ends[ends.length - 1].x, ends[ends.length - 1].y]
      : edgeEndpoints(sr, tr, data.hasReverse)
  const [lx, ly] = edgeLabelPosition(sr, tr, sx, sy, tx, ty, data)
  const { width, height } = estimateEdgeLabelSize(data, data.showLifecycleBadges, data.showConfidenceBadges)
  const cx = lx * viewport.zoom + viewport.x
  const cy = ly * viewport.zoom + viewport.y
  const hw = (width * viewport.zoom) / 2
  const hh = (height * viewport.zoom) / 2
  return cx - hw >= 0 && cy - hh >= 0 && cx + hw <= size.width && cy + hh <= size.height
}

export interface EdgeLabelPlacement {
  x: number
  y: number
  /** True for the copy drawn near the hover pointer while the original label stays at its default position. */
  hoverCopy: boolean
  /** True when this placement carries the hover info box. */
  showInfo: boolean
}

/**
 * Returns where to draw the edge label: at its default position, plus the hover info pop-up on the
 * path point nearest the hover pointer when hovering the line away from the label.
 */
export function edgeLabelPlacements(
  sr: Rect,
  tr: Rect,
  sx: number,
  sy: number,
  tx: number,
  ty: number,
  data: FloatingEdgeData,
): EdgeLabelPlacement[] {
  const hoverPoint = data.hoverDetails ? data.hoverPoint : undefined
  const [lx, ly] = edgeLabelPosition(sr, tr, sx, sy, tx, ty, data)
  if (!hoverPoint) {
    if (!hasVisibleEdgeLabel(data) && !data.hoverDetails) return []
    return [{ x: lx, y: ly, hoverCopy: false, showInfo: !!data.hoverDetails }]
  }
  const [cx, cy] = nearestEdgePathPoint(sr, tr, sx, sy, tx, ty, data.connectorStyle, hoverPoint, data.route)
  const copy: EdgeLabelPlacement = { x: cx, y: cy, hoverCopy: true, showInfo: true }
  if (!hasVisibleEdgeLabel(data)) return [copy]
  return [{ x: lx, y: ly, hoverCopy: false, showInfo: false }, copy]
}

/** Computes which sections should appear in a connection's hover info pop-up. */
export function resolveEdgeHoverInfoVisibility(options: {
  inFlowView?: boolean
  hasEndpoints: boolean
  hasDescriptions: boolean
  hasNameFallback?: boolean
}): { showEndpoints: boolean; showDescriptions: boolean; showPopup: boolean } {
  const showEndpoints = !options.inFlowView && options.hasEndpoints
  const showDescriptions = options.hasDescriptions
  return {
    showEndpoints,
    showDescriptions,
    showPopup: showEndpoints || showDescriptions || !!options.hasNameFallback,
  }
}

/** Returns true when Option (macOS) / Alt (other platforms) is held with no other modifiers. */
export function isOptionEdgeNavigateEvent(e: {
  altKey: boolean
  metaKey: boolean
  ctrlKey: boolean
  shiftKey: boolean
}): boolean {
  return e.altKey && !e.metaKey && !e.ctrlKey && !e.shiftKey
}

export function FloatingEdge({ id, source, target, data, selected, markerEnd }: EdgeProps<Edge<FloatingEdgeData>>) {
  const s = useInternalNode(source)
  const t = useInternalNode(target)
  const { selectEdge } = useActions()
  const onEdgeLabelHover = useEdgeLabelHover()
  const onOptionNavigate = useEdgeOptionNavigate()

  if (!s || !t || !data) return null

  const sr = rectOf(s)
  const tr = rectOf(t)
  const ends = data.route?.points
  const [sx, sy, tx, ty] =
    ends && ends.length >= 2
      ? [ends[0].x, ends[0].y, ends[ends.length - 1].x, ends[ends.length - 1].y]
      : edgeEndpoints(sr, tr, data.hasReverse)
  const { path } = edgePath(sr, tr, sx, sy, tx, ty, data.connectorStyle, data.route)
  const items = data.stepItems
  const showLabel = hasVisibleEdgeLabel(data)
  const placements = edgeLabelPlacements(sr, tr, sx, sy, tx, ty, data)
  const srcInfo = data.hoverDetails && !data.inFlowView ? endpointSummary(s) : null
  const tgtInfo = data.hoverDetails && !data.inFlowView ? endpointSummary(t) : null
  const hasNameFallback = !!(data.label || (data.stepItems && data.stepItems.length > 0))
  const hoverInfoVisibility = resolveEdgeHoverInfoVisibility({
    inFlowView: data.inFlowView,
    hasEndpoints: !!(srcInfo || tgtInfo),
    hasDescriptions: !!(data.hoverDescriptions && data.hoverDescriptions.length > 0),
    hasNameFallback,
  })
  const linkClass = data.linkDirection ? `edge-${data.linkDirection}` : undefined
  const dotClass = selected ? 'edge-selected' : linkClass
  const motion = edgeMotionTiming(
    data.route ? routeLength(data.route, data.connectorStyle ?? 'straight') : Math.hypot(tx - sx, ty - sy),
    source,
    target,
    data.hasReverse,
  )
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
      {dotClass && data.animationsEnabled !== false && (
        <circle className={`edge-flow-dot ${dotClass}`} r={selected ? 4.5 : data.bundled ? 4 : 3.2}>
          <animateMotion dur={motion.dur} begin={motion.begin} repeatCount="indefinite" path={path} />
        </circle>
      )}
      {placements.length > 0 && (
        <EdgeLabelRenderer>
          {placements.map(({ x, y, hoverCopy, showInfo }) => (
            <div
              key={hoverCopy ? 'hover-copy' : 'label'}
              data-edge-id={id}
              className={`edge-labels nodrag nopan${selected ? ' selected' : ''}${data.linkDirection ? ' linked' : ''}${data.overContainer ? ' over-container' : ''}${data.outsideHoveredContainer ? ' outside-hovered-container' : ''}${data.hovered ? ' hovered' : ''}${showInfo ? ' hover-details' : ''}${hoverCopy ? ' hover-relocated' : ''}${data.dimmed ? ' dimmed' : ''}`}
              style={{ transform: `translate(-50%, -50%) translate(${x}px, ${y}px)` }}
              onMouseEnter={(ev) => {
                if (!data.dimmed) {
                  onEdgeLabelHover(id, true, {
                    clientPoint: { x: ev.clientX, y: ev.clientY },
                    shiftKey: ev.shiftKey,
                  })
                }
              }}
              onMouseLeave={() => onEdgeLabelHover(id, false)}
            >
              {showLabel && !hoverCopy &&
                (items ?? [{ n: data.step, name: data.label, lifecycle: data.lifecycle, confidence: data.confidence }]).map((i) => {
                  const labelSelected = isEdgeLabelSelected(selected, data.activeStep, i.n)
                  return (
                    <div
                      key={i.n ?? 'label'}
                      className={`edge-label${labelSelected ? ' selected' : ''}${linkClass ? ` ${linkClass}` : ''}`}
                      onClick={(ev) => {
                        if (data.dimmed) return
                        if (isOptionEdgeNavigateEvent(ev)) {
                          ev.stopPropagation()
                          onOptionNavigate(source, target)
                          return
                        }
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
              {showInfo &&
                (hoverInfoVisibility.showEndpoints ||
                  hoverInfoVisibility.showDescriptions ||
                  (hoverCopy && hasNameFallback)) && (
                <div className="edge-hover-info">
                  {hoverInfoVisibility.showEndpoints &&
                    [srcInfo, tgtInfo].map(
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
                  {hoverInfoVisibility.showDescriptions && data.hoverDescriptions ? (
                    <div className="edge-hover-description">
                      {data.hoverDescriptions.length === 1 ? (
                        <div className="edge-hover-description-item">
                          {(data.hoverDescriptions[0].name || data.label) && (
                            <div className="edge-hover-description-title">
                              {data.hoverDescriptions[0].name || data.label}
                            </div>
                          )}
                          <div className="edge-hover-description-text">{data.hoverDescriptions[0].description}</div>
                        </div>
                      ) : (
                        <div className="edge-hover-description-list">
                          {data.hoverDescriptions.map((item, idx) => (
                            <div key={idx} className="edge-hover-description-item">
                              <div className="edge-hover-description-title">
                                {item.name ? `${idx + 1}. ${item.name}` : `${idx + 1}.`}
                              </div>
                              <div className="edge-hover-description-text">{item.description}</div>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  ) : (
                    hoverCopy &&
                    hasNameFallback && (
                      <div className="edge-hover-description">
                        {data.stepItems && data.stepItems.length > 1 ? (
                          <div className="edge-hover-description-list">
                            {data.stepItems.map((item) => (
                              <div key={item.n} className="edge-hover-description-item">
                                <div className="edge-hover-description-title">
                                  {item.name ? `${item.n}. ${item.name}` : `${item.n}.`}
                                </div>
                              </div>
                            ))}
                          </div>
                        ) : (
                          <div className="edge-hover-description-title">{data.label}</div>
                        )}
                      </div>
                    )
                  )}
                </div>
              )}
            </div>
          ))}
        </EdgeLabelRenderer>
      )}
    </>
  )
}
