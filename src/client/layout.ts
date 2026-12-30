import ELK from 'elkjs/lib/elk.bundled.js'
import type { ElkExtendedEdge, ElkNode } from 'elkjs/lib/elk-api'
import { estimateEdgeLabelSize } from './components/FloatingEdge'
import type { GEdge, GNode } from './graph'
import { OUTER_LAYOUT_IDS, isLayeredLayout } from './model'
import type { InnerLayout, LayeredLayout, LayoutKind, OuterLayout } from './model'

export type { InnerLayout, LayoutKind, OuterLayout }

export interface InnerLayoutOption {
  id: InnerLayout
  label: string
  description: string
  layout: LayoutKind
}

export interface OuterLayoutOption {
  id: OuterLayout
  label: string
  description: string
  inners: readonly InnerLayoutOption[]
}

const LAYOUT_LABELS: Readonly<Record<OuterLayout, string>> = {
  stress: 'Stress',
  grid: 'Grid',
  'layered-down': 'Layered ↓',
  'layered-right': 'Layered →',
  mrtree: 'Mr. Tree',
  radial: 'Radial',
}

const UNIFIED_LABELS: Readonly<Record<LayeredLayout, string>> = {
  'layered-down': 'Unified ↓',
  'layered-right': 'Unified →',
}

export const OUTER_LAYOUT_HINT = 'How top-level groups and ungrouped components are arranged.'
export const INNER_LAYOUT_HINT =
  'How components are arranged inside each group. Groups that contain other groups always pack them in a grid.'

const OUTER_DESCRIPTIONS: Readonly<Record<OuterLayout, string>> = {
  stress:
    'Places connected groups and components near each other and pushes unrelated ones apart, aiming for even line lengths. Good for spotting clusters.',
  grid: 'Packs groups and components tightly into a 2D grid to minimize wasted space, reordering groups if needed and ignoring connections. Good for a space-efficient overview.',
  'layered-down':
    'Arranges groups and components in rows so connections flow from top to bottom, with as few line crossings as possible. Good for request paths and pipelines.',
  'layered-right':
    'Arranges groups and components in columns so connections flow from left to right, with as few line crossings as possible. Good for request paths and pipelines.',
  mrtree:
    'Arranges groups and components as a tree that branches downward from the ones nothing points to. Connections that would form loops are ignored when placing items.',
  radial:
    'Puts the most connected group or component in the center and places the rest in rings around it, one ring per step away. Extra connections that would form loops are ignored when placing items.',
}

const INNER_DESCRIPTIONS: Readonly<Record<OuterLayout, string>> = {
  stress:
    'Inside each group, places connected components near each other and pushes unrelated ones apart. Only connections within the group count.',
  grid: 'Inside each group, packs components into compact rows, ignoring connections.',
  'layered-down':
    'Inside each group, arranges components in rows so connections flow from top to bottom. Only connections within the group count.',
  'layered-right':
    'Inside each group, arranges components in columns so connections flow from left to right. Only connections within the group count.',
  mrtree:
    'Inside each group, arranges components as a tree that branches downward from the ones nothing points to. Only connections within the group count.',
  radial:
    'Inside each group, puts the most connected component in the center with the rest in rings around it. Only connections within the group count.',
}

const UNIFIED_DESCRIPTIONS: Readonly<Record<LayeredLayout, string>> = {
  'layered-down':
    'Lays out the whole diagram in one pass so every connection, including those between groups, flows from top to bottom. Components line up across group borders, and groups stretch to fit.',
  'layered-right':
    'Lays out the whole diagram in one pass so every connection, including those between groups, flows from left to right. Components line up across group borders, and groups stretch to fit.',
}

export const OUTER_LAYOUTS: readonly OuterLayoutOption[] = OUTER_LAYOUT_IDS.map((outer) => ({
  id: outer,
  label: LAYOUT_LABELS[outer],
  description: OUTER_DESCRIPTIONS[outer],
  inners: [
    ...(isLayeredLayout(outer)
      ? [{ id: 'unified' as const, label: UNIFIED_LABELS[outer], description: UNIFIED_DESCRIPTIONS[outer], layout: outer }]
      : []),
    ...OUTER_LAYOUT_IDS.map((inner) => ({
      id: inner,
      label: LAYOUT_LABELS[inner],
      description: INNER_DESCRIPTIONS[inner],
      layout: `${outer}+${inner}` as const,
    })),
  ],
}))

const LAYOUT_PARTS = new Map<LayoutKind, { outer: OuterLayout; inner: InnerLayout }>()
for (const outer of OUTER_LAYOUTS) {
  for (const inner of outer.inners) {
    LAYOUT_PARTS.set(inner.layout, { outer: outer.id, inner: inner.id })
  }
}

export function splitLayoutKind(kind: LayoutKind): { outer: OuterLayout; inner: InnerLayout } {
  return LAYOUT_PARTS.get(kind) ?? { outer: 'stress', inner: 'grid' }
}

export function outerLayoutOption(outer: OuterLayout): OuterLayoutOption {
  return OUTER_LAYOUTS.find((o) => o.id === outer) ?? OUTER_LAYOUTS[0]
}

/** Resolves a `(outer, inner)` selection to a valid `LayoutKind`, falling back to `outer+grid` if incompatible. */
export function layoutForOuterInner(outer: OuterLayout, inner: InnerLayout): LayoutKind {
  return outerLayoutOption(outer).inners.find((i) => i.id === inner)?.layout ?? `${outer}+grid`
}

/** Concise label for toolbar display (e.g. `Radial · Stress`, or `Layered ↓` when unified). */
export function formatLayoutLabel(kind: LayoutKind): string {
  const { outer, inner } = splitLayoutKind(kind)
  return inner === 'unified' ? LAYOUT_LABELS[outer] : `${LAYOUT_LABELS[outer]} · ${LAYOUT_LABELS[inner]}`
}

export const LAYOUTS: { id: LayoutKind; label: string }[] = OUTER_LAYOUTS.flatMap((outer) =>
  outer.inners.map((inner) => ({
    id: inner.layout,
    label: formatLayoutLabel(inner.layout),
  })),
)

export interface Box {
  x: number
  y: number
  width: number
  height: number
}

export const GRID_SIZE = 15

export const DEFAULT_NODE_SPACING = 1
export const MIN_NODE_SPACING = 0.3
export const MAX_NODE_SPACING = 2.5
export const NODE_SPACING_STEP = 0.1

export function clampNodeSpacing(value: number): number {
  if (!Number.isFinite(value)) return DEFAULT_NODE_SPACING
  const clamped = Math.min(MAX_NODE_SPACING, Math.max(MIN_NODE_SPACING, value))
  return Math.round(clamped * 10) / 10
}

// Sizes are grid multiples so group edges, and the gaps between groups, land on grid marks.
export const COMPONENT_SIZE = { width: 195, height: 60 }
export const COLLAPSED_SIZE = { width: 225, height: 75 }
export const EMPTY_CONTAINER_SIZE = { width: 225, height: 90 }
export const CONTAINER_PADDING = { top: 45, left: 15, bottom: 15, right: 15 }
/** Minimum gap the overlap pass leaves between connected cards in size-blind inner layouts. */
export const LINKED_CARD_GAP = 80
/** Room kept at each end of a bidirectional pair's labels for the arrowhead (up to ~11px when bundled). */
export const BIDIRECTIONAL_END_CLEARANCE = 14

/** Rounds a coordinate to the nearest grid mark (avoiding -0). */
export function snapToGrid(value: number, grid = GRID_SIZE): number {
  return Math.round(value / grid) * grid || 0
}

function snapUpToGrid(value: number, grid = GRID_SIZE): number {
  return Math.ceil(value / grid) * grid || 0
}

const TITLE_LINE_HEIGHT = 24
const TITLE_FONT = '600 14px system-ui, -apple-system, "Segoe UI", Roboto, sans-serif'
// Keeps a title that barely fits on one line from wrapping because of font rounding.
const TITLE_FIT_SLACK = 8
const COMPONENT_TITLE_LINE_HEIGHT = 16.8
const COMPONENT_SUBTITLE_LINE_HEIGHT = 17.4

let measureCtx: CanvasRenderingContext2D | null | undefined

/** Width of `text` in `font`. Without a canvas this is Infinity, so headers reserve room for a wrapped title. */
function textWidth(text: string, font: string): number {
  if (measureCtx === undefined) {
    measureCtx = typeof document === 'undefined' ? null : document.createElement('canvas').getContext('2d')
  }
  if (!measureCtx) return Infinity
  measureCtx.font = font
  return measureCtx.measureText(text).width
}

/** Top padding that clears an expanded container header: one title line, or two when the title wraps at this width. */
export function containerTopPadding(
  label: string,
  width: number,
  memberCount: number,
  measure: (text: string, font: string) => number = textWidth,
): number {
  const chevron = memberCount > 0 ? 32 : 0 // 24px button and 8px gap
  // Header is a flex row of [chevron] title (expanded containers omit the member-count badge):
  // subtract horizontal borders (3px) and header padding (24px).
  const available = width - 3 - 24 - chevron
  const oneLine = measure(label, TITLE_FONT) <= available - TITLE_FIT_SLACK
  return snapUpToGrid(CONTAINER_PADDING.top + (oneLine ? 0 : TITLE_LINE_HEIGHT))
}

export interface NameCard {
  kind: 'component' | 'container'
  label: string
  x: number
  y: number
  width: number
  height: number
  collapsed?: boolean
  memberCount?: number
}

/** Centre/half-size box of a card's rendered title text; titles that don't fit on one line clamp to two lines at full width. */
export function nodeNameRect(
  card: NameCard,
  measure: (text: string, font: string) => number = textWidth,
): { cx: number; cy: number; hw: number; hh: number } | null {
  if (!card.label) return null
  const titleWidth = measure(card.label, TITLE_FONT)
  if (card.kind === 'component') {
    // Flex row: 5px left border, 12px padding, 22px icon, 10px gap | text | 14px padding, 1.5px right border.
    const available = card.width - 64.5
    if (available <= 0) return null
    const lines = titleWidth <= available ? 1 : 2
    const width = Math.min(titleWidth, available)
    const height = lines * COMPONENT_TITLE_LINE_HEIGHT
    // The title stacks above the subtitle line and the pair is centred vertically.
    const top = card.y + (card.height - height - COMPONENT_SUBTITLE_LINE_HEIGHT) / 2
    return { cx: card.x + 49 + width / 2, cy: top + height / 2, hw: width / 2, hh: height / 2 }
  }
  const members = card.memberCount ?? 0
  const chevron = members > 0 ? 32 : 0
  const badge = card.collapsed && members > 0 ? 8 + 14 + 7 * String(members).length : 0
  const available = card.width - 3 - 24 - chevron - badge
  if (available <= 0) return null
  const lines = titleWidth <= available - TITLE_FIT_SLACK ? 1 : 2
  const width = Math.min(titleWidth, available)
  const height = lines * TITLE_LINE_HEIGHT
  const top = card.y + 1.5 + 10
  return { cx: card.x + 1.5 + 12 + chevron + width / 2, cy: top + height / 2, hw: width / 2, hh: height / 2 }
}

const elk = new ELK()

interface LayeredSpacing {
  nodeNode: number
  nodeNodeBetweenLayers: number
  edgeNode: number
  edgeNodeBetweenLayers: number
  componentComponent: number
}

function layeredOptions(direction: 'DOWN' | 'RIGHT', s: LayeredSpacing): Record<string, string> {
  return {
    'elk.algorithm': 'layered',
    'elk.direction': direction,
    'elk.spacing.nodeNode': String(s.nodeNode),
    'elk.spacing.edgeNode': String(s.edgeNode),
    'elk.spacing.edgeEdge': '0',
    'elk.layered.spacing.nodeNodeBetweenLayers': String(s.nodeNodeBetweenLayers),
    'elk.layered.spacing.edgeNodeBetweenLayers': String(s.edgeNodeBetweenLayers),
    'elk.layered.spacing.edgeEdgeBetweenLayers': '0',
    'elk.spacing.componentComponent': String(s.componentComponent),
    'elk.layered.nodePlacement.strategy': 'NETWORK_SIMPLEX',
  }
}

function lerpInt(a: number, b: number, t: number): number {
  return Math.round(a + (b - a) * t)
}

function scaleSpacing(px: number, spacing: number): number {
  return Math.max(1, Math.round(px * spacing))
}

function gridOptions(gap: number): Record<string, string> {
  return {
    'elk.algorithm': 'rectpacking',
    'elk.aspectRatio': '1.5',
    'elk.spacing.nodeNode': String(gap),
  }
}

function innerLayeredOptions(direction: 'DOWN' | 'RIGHT', t: number, spacing: number): Record<string, string> {
  // Leaf containers in large non-layered diagrams stay compact so outer layouts don't bloat;
  // small graphs / focused flows get extra breathing room so edge & step labels don't collide.
  return layeredOptions(direction, {
    nodeNode: scaleSpacing(lerpInt(25, direction === 'DOWN' ? 90 : 75, t), spacing),
    nodeNodeBetweenLayers: scaleSpacing(lerpInt(50, direction === 'DOWN' ? 105 : 150, t), spacing),
    edgeNode: scaleSpacing(lerpInt(10, 25, t), spacing),
    edgeNodeBetweenLayers: scaleSpacing(lerpInt(10, 25, t), spacing),
    componentComponent: scaleSpacing(lerpInt(30, 75, t), spacing),
  })
}

function radialOptions(t: number, spacing: number): Record<string, string> {
  return {
    'elk.algorithm': 'radial',
    'elk.spacing.nodeNode': String(scaleSpacing(lerpInt(35, 75, t), spacing)),
    'elk.radial.radius': String(scaleSpacing(lerpInt(100, 200, t), spacing)),
  }
}

function innerOptionsFor(inner: OuterLayout, t: number, spacing: number): Record<string, string> {
  switch (inner) {
    case 'grid':
      return gridOptions(scaleSpacing(lerpInt(20, 45, t), spacing))
    case 'layered-down':
      return innerLayeredOptions('DOWN', t, spacing)
    case 'layered-right':
      return innerLayeredOptions('RIGHT', t, spacing)
    case 'stress':
      return {
        'elk.algorithm': 'stress',
        'elk.stress.desiredEdgeLength': String(scaleSpacing(lerpInt(150, 250, t), spacing)),
        'elk.spacing.nodeNode': String(scaleSpacing(lerpInt(30, 60, t), spacing)),
      }
    case 'radial':
      return radialOptions(t, spacing)
    case 'mrtree':
      return {
        'elk.algorithm': 'mrtree',
        'elk.spacing.nodeNode': String(scaleSpacing(lerpInt(30, 90, t), spacing)),
      }
  }
}

/** ELK algorithms that ignore node sizes, so their results need `separateOverlaps`. */
function isSizeBlind(layout: InnerLayout): boolean {
  return layout === 'stress' || layout === 'radial' || layout === 'mrtree'
}

function smallGraphFactor(leafCount: number): number {
  return Math.max(0, Math.min(1, (18 - leafCount) / 12))
}

function leafCountOf(nodes: GNode[]): number {
  return nodes.filter((n) => n.kind === 'component' || n.collapsed).length
}

/** Expanded group (not a collapsed leaf stand-in). */
function isExpandedGroup(n: GNode): boolean {
  return n.kind === 'group' && !n.collapsed
}

/**
 * Returns the slider multiplier only when every child is a leaf (component or collapsed group).
 * Containers that pack expanded groups keep the default so group↔group gaps stay fixed.
 */
function spacingForChildren(kids: GNode[] | undefined, spacing: number): number {
  return kids?.some(isExpandedGroup) ? DEFAULT_NODE_SPACING : spacing
}

function outerOptionsFor(outer: OuterLayout, leafCount = 18, spacing = DEFAULT_NODE_SPACING): Record<string, string> {
  const t = smallGraphFactor(leafCount)
  switch (outer) {
    case 'layered-down':
    case 'layered-right': {
      const down = outer === 'layered-down'
      return layeredOptions(down ? 'DOWN' : 'RIGHT', {
        nodeNode: scaleSpacing(lerpInt(45, down ? 90 : 75, t), spacing),
        nodeNodeBetweenLayers: scaleSpacing(lerpInt(down ? 75 : 105, down ? 105 : 150, t), spacing),
        edgeNode: scaleSpacing(lerpInt(15, 25, t), spacing),
        edgeNodeBetweenLayers: scaleSpacing(lerpInt(15, 25, t), spacing),
        componentComponent: scaleSpacing(lerpInt(45, 75, t), spacing),
      })
    }
    case 'grid':
      return gridOptions(snapUpToGrid(scaleSpacing(40, spacing)))
    case 'stress':
      return {
        'elk.algorithm': 'stress',
        'elk.stress.desiredEdgeLength': String(scaleSpacing(300, spacing)),
        'elk.spacing.nodeNode': String(scaleSpacing(80, spacing)),
      }
    case 'radial':
      return radialOptions(t, spacing)
    case 'mrtree':
      return {
        'elk.algorithm': 'mrtree',
        'elk.spacing.nodeNode': String(scaleSpacing(lerpInt(60, 105, t), spacing)),
      }
  }
}

const ROOT_ID = '__root__'

function childrenByParent(nodes: GNode[]): Map<string | undefined, GNode[]> {
  const childrenOf = new Map<string | undefined, GNode[]>()
  for (const n of nodes) {
    const list = childrenOf.get(n.parentId) ?? []
    list.push(n)
    childrenOf.set(n.parentId, list)
  }
  return childrenOf
}

/** Expanded groups whose members are all components, i.e. the groups the inner layout applies to. */
function isLeafGroup(n: GNode, childrenOf: Map<string | undefined, GNode[]>): boolean {
  const kids = childrenOf.get(n.id)
  return n.kind === 'group' && !n.collapsed && !!kids?.length && !kids.some((k) => k.kind === 'group')
}

/**
 * Groups each edge under its endpoints' lowest common ancestor, attached to the sibling subtrees holding them.
 * With `unified`, every edge goes on the root between its real endpoints, since ELK routes it across the hierarchy.
 */
function edgesByAncestor(nodes: GNode[], edges: GEdge[], unified = false): Map<string, ElkExtendedEdge[]> {
  const byId = new Map(nodes.map((n) => [n.id, n]))
  const chain = (id: string): string[] => {
    const out = [id]
    for (let p = byId.get(id)?.parentId; p; p = byId.get(p)?.parentId) out.push(p)
    out.push(ROOT_ID)
    return out
  }
  const byAncestor = new Map<string, ElkExtendedEdge[]>()
  const seen = new Set<string>()
  edges.forEach((e, i) => {
    const sc = chain(e.source)
    const tc = chain(e.target)
    if (sc.includes(e.target) || tc.includes(e.source)) return
    const lca = unified ? ROOT_ID : sc.find((id) => tc.includes(id))!
    const s = unified ? e.source : sc[sc.indexOf(lca) - 1]
    const t = unified ? e.target : tc[tc.indexOf(lca) - 1]
    const key = `${lca}|${s}|${t}`
    if (seen.has(key)) return
    seen.add(key)
    const list = byAncestor.get(lca) ?? []
    list.push({ id: `e:${i}`, sources: [s], targets: [t] })
    byAncestor.set(lca, list)
  })
  return byAncestor
}

interface BidirectionalPair {
  a: string
  b: string
  /** Minimum gap between the two cards when one sits above the other. */
  stacked: number
  /** Minimum gap between the two cards when they sit side by side. */
  sideBySide: number
}

/**
 * Bidirectional connections between siblings, keyed by parent id (`undefined` for top level). Their labels
 * stack along vertical lines and sit centered on horizontal ones, so the gap must fit them plus both arrowheads.
 */
function bidirectionalPairsByParent(nodes: GNode[], edges: GEdge[]): Map<string | undefined, BidirectionalPair[]> {
  const parentOf = new Map(nodes.map((n) => [n.id, n.parentId]))
  const sizes = new Map<string, { a: string; b: string; heights: number; widest: number }>()
  for (const e of edges) {
    if (!e.hasReverse || !parentOf.has(e.source) || parentOf.get(e.source) !== parentOf.get(e.target)) continue
    const [a, b] = e.source < e.target ? [e.source, e.target] : [e.target, e.source]
    const key = `${a}\0${b}`
    const entry = sizes.get(key) ?? { a, b, heights: 0, widest: 0 }
    if (e.label) {
      const { width, height } = estimateEdgeLabelSize({ label: e.label })
      entry.heights += height
      entry.widest = Math.max(entry.widest, width)
    }
    sizes.set(key, entry)
  }
  const byParent = new Map<string | undefined, BidirectionalPair[]>()
  for (const { a, b, heights, widest } of sizes.values()) {
    const parent = parentOf.get(a)
    const list = byParent.get(parent) ?? []
    list.push({
      a,
      b,
      stacked: heights + 2 * BIDIRECTIONAL_END_CLEARANCE,
      sideBySide: widest + 2 * BIDIRECTIONAL_END_CLEARANCE,
    })
    byParent.set(parent, list)
  }
  return byParent
}

/**
 * Opens a band of space between each too-close bidirectional pair, shifting every sibling past the band
 * by the same amount so rows and columns stay aligned. Pairs offset on both axes are left alone.
 */
function spreadBidirectionalPairs(kids: ElkNode[], pairs: BidirectionalPair[] | undefined) {
  if (!pairs?.length) return
  const byId = new Map(kids.map((k) => [k.id, k]))
  const axes = [
    { pos: 'y', size: 'height', crossPos: 'x', crossSize: 'width', need: (p: BidirectionalPair) => p.stacked },
    { pos: 'x', size: 'width', crossPos: 'y', crossSize: 'height', need: (p: BidirectionalPair) => p.sideBySide },
  ] as const
  for (let pass = 0; pass <= pairs.length; pass++) {
    let moved = false
    for (const p of pairs) {
      const a = byId.get(p.a)
      const b = byId.get(p.b)
      if (!a || !b) continue
      for (const { pos, size, crossPos, crossSize, need } of axes) {
        const crossOverlap =
          Math.min((a[crossPos] ?? 0) + (a[crossSize] ?? 0), (b[crossPos] ?? 0) + (b[crossSize] ?? 0)) -
          Math.max(a[crossPos] ?? 0, b[crossPos] ?? 0)
        if (crossOverlap <= 0) continue
        const [first, second] = (a[pos] ?? 0) <= (b[pos] ?? 0) ? [a, b] : [b, a]
        const firstPos = first[pos] ?? 0
        const firstEnd = firstPos + (first[size] ?? 0)
        const secondPos = second[pos] ?? 0
        if (secondPos - firstEnd >= need(p)) continue
        // Keep the offset a grid multiple so snapping both cards afterwards can't shrink the gap.
        const delta = snapUpToGrid(firstEnd - firstPos + need(p)) - (secondPos - firstPos)
        const band = Math.min(secondPos, firstEnd)
        for (const k of kids) {
          if (k !== first && (k[pos] ?? 0) >= band) k[pos] = (k[pos] ?? 0) + delta
        }
        moved = true
      }
    }
    if (!moved) return
  }
}

/**
 * Lays out each leaf group on its own, fixes up spacing, and snaps and sizes the group to fit, so the main pass
 * packs fixed grid-sized boxes and nothing resizes after groups are placed.
 */
async function layoutLeafGroupsAlone(
  nodes: GNode[],
  edges: GEdge[],
  kind: LayoutKind,
  tops: Map<string, number>,
  spacing: number,
): Promise<Map<string, ElkNode>> {
  const { inner } = splitLayoutKind(kind)
  const laid = new Map<string, ElkNode>()
  if (inner === 'unified') return laid
  const sizeBlind = isSizeBlind(inner)
  const pairsByParent = bidirectionalPairsByParent(nodes, edges)
  const childrenOf = childrenByParent(nodes)
  const t = smallGraphFactor(leafCountOf(nodes))
  const options = innerOptionsFor(inner, t, spacing)
  const byAncestor = edgesByAncestor(nodes, edges)
  await Promise.all(
    nodes
      .filter((n) => isLeafGroup(n, childrenOf))
      .map(async (g) => {
        const children: ElkNode[] = childrenOf.get(g.id)!.map((k) => ({ id: k.id, ...COMPONENT_SIZE }))
        const groupEdges = byAncestor.get(g.id) ?? []
        const result: ElkNode = await elk.layout({
          id: g.id,
          layoutOptions: options,
          children,
          edges: inner === 'radial' ? spanningTreeEdges(children, groupEdges) : groupEdges,
        })
        const kids = result.children ?? []
        if (sizeBlind) {
          const linked = new Set(groupEdges.flatMap((e) => [`${e.sources[0]}|${e.targets[0]}`, `${e.targets[0]}|${e.sources[0]}`]))
          const gap = scaleSpacing(lerpInt(20, 45, t), spacing)
          // Connected cards need room between them for the arrow and its label.
          const linkedGap = scaleSpacing(LINKED_CARD_GAP, spacing)
          separateOverlaps(kids, (a, b) => (linked.has(`${a.id}|${b.id}`) ? Math.max(gap, linkedGap) : gap))
        }
        spreadBidirectionalPairs(kids, pairsByParent.get(g.id))
        const minX = Math.min(...kids.map((c) => c.x ?? 0))
        const minY = Math.min(...kids.map((c) => c.y ?? 0))
        for (const c of kids) {
          c.x = (c.x ?? 0) - minX
          c.y = (c.y ?? 0) - minY
        }
        result.width = 0
        result.height = 0
        snapContainerChildren(result, tops)
        laid.set(g.id, result)
      }),
  )
  return laid
}

function buildElkGraph(
  nodes: GNode[],
  edges: GEdge[],
  kind: LayoutKind,
  tops: Map<string, number>,
  spacing: number,
  prelaid: Map<string, ElkNode>,
): ElkNode {
  const childrenOf = childrenByParent(nodes)
  const leafCount = leafCountOf(nodes)
  const { outer, inner } = splitLayoutKind(kind)
  const unified = inner === 'unified'
  const topLevel = childrenOf.get(undefined) ?? []
  // Non-unified outer packs groups at default spacing so group↔group gaps ignore the slider.
  // Unified is one pass over the whole hierarchy (groups stretch around leaves), so it keeps the multiplier.
  const outerOpts = outerOptionsFor(
    outer,
    leafCount,
    unified ? spacing : spacingForChildren(topLevel, spacing),
  )

  const build = (n: GNode): ElkNode => {
    const kids = childrenOf.get(n.id)
    const fixed = prelaid.get(n.id)
    if (fixed) return { id: n.id, width: fixed.width, height: fixed.height }
    if (n.kind === 'group' && !n.collapsed) {
      return {
        id: n.id,
        layoutOptions: {
          ...outerOpts,
          'elk.padding': `[top=${tops.get(n.id) ?? CONTAINER_PADDING.top},left=${CONTAINER_PADDING.left},bottom=${CONTAINER_PADDING.bottom},right=${CONTAINER_PADDING.right}]`,
        },
        children: kids?.map(build) ?? [],
        edges: [],
        ...(kids?.length ? {} : EMPTY_CONTAINER_SIZE),
      }
    }
    return { id: n.id, ...(n.kind === 'group' ? COLLAPSED_SIZE : COMPONENT_SIZE) }
  }

  const root: ElkNode = {
    id: ROOT_ID,
    layoutOptions: unified ? { ...outerOpts, 'elk.hierarchyHandling': 'INCLUDE_CHILDREN' } : outerOpts,
    children: topLevel.map(build),
    edges: [],
  }
  const containers = new Map<string, ElkNode>([[root.id, root]])
  const register = (n: ElkNode) => {
    if (n.edges) containers.set(n.id, n)
    n.children?.forEach(register)
  }
  root.children!.forEach(register)

  // Edges inside a pre-laid group have no container here; they were already used to lay it out.
  for (const [id, list] of edgesByAncestor(nodes, edges, unified)) {
    const container = containers.get(id)
    if (!container) continue
    container.edges = container.layoutOptions?.['elk.algorithm'] === 'radial'
      ? spanningTreeEdges(container.children ?? [], list)
      : list
  }
  return root
}

export interface PackItem {
  id: string
  width: number
  height: number
}

export interface PackedRect extends PackItem {
  x: number
  y: number
}

export interface PackResult {
  placed: PackedRect[]
  width: number
  height: number
}

type PackHeuristic = 'top-left' | 'bottom-left' | 'bssf'

function maxRectsPack(
  items: readonly PackItem[],
  maxWidth: number,
  gap: number,
  heuristic: PackHeuristic,
): PackResult | null {
  const binWidth = maxWidth + gap
  let free: { x: number; y: number; w: number; h: number }[] = [
    { x: 0, y: 0, w: binWidth, h: Number.MAX_SAFE_INTEGER / 2 },
  ]
  const placed: PackedRect[] = []
  for (const item of items) {
    const iw = item.width + gap
    const ih = item.height + gap
    let bestIdx = -1
    let bestScore1 = Infinity
    let bestScore2 = Infinity
    for (let i = 0; i < free.length; i++) {
      const r = free[i]
      if (r.w < iw || r.h < ih) continue
      let s1: number
      let s2: number
      if (heuristic === 'top-left') {
        s1 = r.y
        s2 = r.x
      } else if (heuristic === 'bottom-left') {
        s1 = r.y + ih
        s2 = r.x
      } else {
        s1 = Math.min(r.w - iw, r.h - ih)
        s2 = r.y * 1e6 + r.x
      }
      if (s1 < bestScore1 || (s1 === bestScore1 && s2 < bestScore2)) {
        bestScore1 = s1
        bestScore2 = s2
        bestIdx = i
      }
    }
    if (bestIdx === -1) return null
    const { x: px, y: py } = free[bestIdx]
    placed.push({ id: item.id, x: px, y: py, width: item.width, height: item.height })
    const nextFree: { x: number; y: number; w: number; h: number }[] = []
    for (const f of free) {
      if (px >= f.x + f.w || px + iw <= f.x || py >= f.y + f.h || py + ih <= f.y) {
        nextFree.push(f)
        continue
      }
      if (px > f.x) nextFree.push({ x: f.x, y: f.y, w: px - f.x, h: f.h })
      if (px + iw < f.x + f.w) nextFree.push({ x: px + iw, y: f.y, w: f.x + f.w - (px + iw), h: f.h })
      if (py > f.y) nextFree.push({ x: f.x, y: f.y, w: f.w, h: py - f.y })
      if (py + ih < f.y + f.h) nextFree.push({ x: f.x, y: py + ih, w: f.w, h: f.y + f.h - (py + ih) })
    }
    free = nextFree.filter(
      (a, i) =>
        !nextFree.some(
          (b, j) => i !== j && a.x >= b.x && a.y >= b.y && a.x + a.w <= b.x + b.w && a.y + a.h <= b.y + b.h,
        ),
    )
  }
  const width = Math.max(...placed.map((p) => p.x + p.width))
  const height = Math.max(...placed.map((p) => p.y + p.height))
  return { placed, width, height }
}

/**
 * Packs axis-aligned rectangles into a tight 2D bounding box with uniform `gap` between neighbors,
 * optimizing for `fitView` scale at `targetAspectRatio` (minimizing `max(width / aspect, height)`,
 * breaking ties by bounding-box area).
 */
export function packRectangles(
  items: readonly PackItem[],
  gap: number,
  targetAspectRatio = 1.5,
): PackResult {
  if (items.length === 0) return { placed: [], width: 0, height: 0 }
  if (items.length === 1) {
    const only = items[0]
    return { placed: [{ ...only, x: 0, y: 0 }], width: only.width, height: only.height }
  }

  const first = items[0]
  if (items.every((it) => it.width === first.width && it.height === first.height)) {
    let bestCols = 1
    let bestFit = Infinity
    let bestArea = Infinity
    for (let cols = 1; cols <= items.length; cols++) {
      const rows = Math.ceil(items.length / cols)
      const w = cols * first.width + (cols - 1) * gap
      const h = rows * first.height + (rows - 1) * gap
      const fit = Math.max(w / targetAspectRatio, h)
      const area = w * h
      if (fit < bestFit - 1e-6 || (Math.abs(fit - bestFit) <= 1e-6 && area < bestArea)) {
        bestFit = fit
        bestArea = area
        bestCols = cols
      }
    }
    const placed: PackedRect[] = items.map((it, i) => ({
      ...it,
      x: (i % bestCols) * (it.width + gap),
      y: Math.floor(i / bestCols) * (it.height + gap),
    }))
    const rows = Math.ceil(items.length / bestCols)
    return {
      placed,
      width: bestCols * first.width + (bestCols - 1) * gap,
      height: rows * first.height + (rows - 1) * gap,
    }
  }

  const minW = Math.max(...items.map((it) => it.width))
  const sumW = items.reduce((s, it) => s + it.width, 0) + gap * (items.length - 1)
  const totalArea = items.reduce((s, it) => s + (it.width + gap) * (it.height + gap), 0)
  const idealW = Math.sqrt(totalArea * targetAspectRatio)
  const maxTryW = Math.min(sumW, Math.max(minW, idealW * 1.8))

  const large = items.length > 60
  const steps = large ? 8 : 24
  const widths = new Set<number>([minW, sumW])
  for (let i = 0; i <= steps; i++) {
    widths.add(Math.round(minW + ((maxTryW - minW) * i) / steps))
  }

  const orderings: readonly (readonly PackItem[])[] = large
    ? [items, [...items].sort((a, b) => b.height - a.height || b.width - a.width)]
    : [
        items,
        [...items].sort((a, b) => b.height - a.height || b.width - a.width),
        [...items].sort((a, b) => b.width * b.height - a.width * a.height || b.height - a.height),
        [...items].sort((a, b) => Math.max(b.width, b.height) - Math.max(a.width, a.height)),
      ]
  const heuristics: readonly PackHeuristic[] = large ? ['top-left', 'bssf'] : ['top-left', 'bottom-left', 'bssf']

  let best: PackResult | null = null
  let bestFit = Infinity
  let bestArea = Infinity
  for (const ord of orderings) {
    for (const h of heuristics) {
      for (const w of widths) {
        const res = maxRectsPack(ord, w, gap, h)
        if (!res) continue
        const fit = Math.max(res.width / targetAspectRatio, res.height)
        const area = res.width * res.height
        if (fit < bestFit - 1e-6 || (Math.abs(fit - bestFit) <= 1e-6 && area < bestArea)) {
          bestFit = fit
          bestArea = area
          best = res
        }
      }
    }
  }
  return best ?? maxRectsPack(items, sumW, gap, 'top-left')!
}

/** Lays out the full graph once, splicing pre-laid groups' members back in. */
async function layoutPass(
  nodes: GNode[],
  edges: GEdge[],
  kind: LayoutKind,
  tops: Map<string, number>,
  spacing: number,
): Promise<ElkNode> {
  const { outer, inner } = splitLayoutKind(kind)
  const prelaid = await layoutLeafGroupsAlone(nodes, edges, kind, tops, spacing)

  if (inner !== 'unified') {
    const childrenOf = childrenByParent(nodes)
    const leafCount = leafCountOf(nodes)
    const t = smallGraphFactor(leafCount)
    const innerGridGap = snapUpToGrid(lerpInt(20, 45, t))

    const sizeOf = (n: GNode): { width: number; height: number } => {
      const fixed = prelaid.get(n.id)
      if (fixed) return { width: fixed.width ?? 0, height: fixed.height ?? 0 }
      if (n.kind === 'group' && !n.collapsed) return EMPTY_CONTAINER_SIZE
      return n.kind === 'group' ? COLLAPSED_SIZE : COMPONENT_SIZE
    }

    const packIntermediate = (g: GNode) => {
      if (prelaid.has(g.id)) return
      const kids = childrenOf.get(g.id)
      if (!kids?.length) return
      for (const k of kids) {
        if (isExpandedGroup(k)) packIntermediate(k)
      }
      const packed = packRectangles(
        kids.map((k) => ({ id: k.id, ...sizeOf(k) })),
        innerGridGap,
      )
      const topPad = tops.get(g.id) ?? CONTAINER_PADDING.top
      const children: ElkNode[] = packed.placed.map((p) => {
        const sub = prelaid.get(p.id)
        return {
          id: p.id,
          x: p.x + CONTAINER_PADDING.left,
          y: p.y + topPad,
          width: p.width,
          height: p.height,
          ...(sub?.children ? { children: sub.children } : {}),
        }
      })
      prelaid.set(g.id, {
        id: g.id,
        width: packed.width + CONTAINER_PADDING.left + CONTAINER_PADDING.right,
        height: packed.height + topPad + CONTAINER_PADDING.bottom,
        children,
      })
    }

    for (const n of nodes) {
      if (isExpandedGroup(n)) packIntermediate(n)
    }

    if (outer === 'grid') {
      const topLevel = childrenOf.get(undefined) ?? []
      const gap = snapUpToGrid(scaleSpacing(40, spacingForChildren(topLevel, spacing)))
      const packed = packRectangles(
        topLevel.map((k) => ({ id: k.id, ...sizeOf(k) })),
        gap,
      )
      return {
        id: ROOT_ID,
        width: packed.width,
        height: packed.height,
        children: packed.placed.map((p) => {
          const sub = prelaid.get(p.id)
          return {
            id: p.id,
            x: p.x,
            y: p.y,
            width: p.width,
            height: p.height,
            ...(sub?.children ? { children: sub.children } : {}),
          }
        }),
      }
    }
  }

  const result = await elk.layout(buildElkGraph(nodes, edges, kind, tops, spacing, prelaid))
  const splice = (n: ElkNode) => {
    for (const c of n.children ?? []) {
      const fixed = prelaid.get(c.id)
      if (fixed) c.children = fixed.children
      else splice(c)
    }
  }
  splice(result)
  return result
}

/** Extracts an outward-directed spanning forest from the highest-degree hubs; ELK's radial requires trees. */
function spanningTreeEdges(nodes: ElkNode[], edges: ElkExtendedEdge[]): ElkExtendedEdge[] {
  const adj = new Map<string, string[]>()
  for (const n of nodes) adj.set(n.id, [])
  for (const e of edges) {
    const s = e.sources[0]
    const t = e.targets[0]
    if (!s || !t || s === t) continue
    adj.get(s)?.push(t)
    adj.get(t)?.push(s)
  }
  const byDegree = [...nodes].sort((a, b) => (adj.get(b.id)?.length ?? 0) - (adj.get(a.id)?.length ?? 0))
  const visited = new Set<string>()
  const tree: ElkExtendedEdge[] = []
  for (const start of byDegree) {
    if (visited.has(start.id)) continue
    visited.add(start.id)
    const queue = [start.id]
    for (let qi = 0; qi < queue.length; qi++) {
      const u = queue[qi]
      for (const v of adj.get(u) ?? []) {
        if (visited.has(v)) continue
        visited.add(v)
        queue.push(v)
        tree.push({ id: `rt:${tree.length}`, sources: [u], targets: [v] })
      }
    }
  }
  return tree
}

/** Containers whose title wraps at their laid-out width, mapped to the taller top padding their header needs. */
function wrappedHeaderTops(nodes: GNode[], root: ElkNode): Map<string, number> {
  const byId = new Map(nodes.map((n) => [n.id, n]))
  const tops = new Map<string, number>()
  const walk = (n: ElkNode) => {
    for (const c of n.children ?? []) {
      const g = byId.get(c.id)
      if (g?.kind === 'group' && !g.collapsed && c.children?.length) {
        const top = containerTopPadding(g.label ?? '', c.width ?? 0, g.memberCount ?? 0)
        if (top !== CONTAINER_PADDING.top) tops.set(c.id, top)
      }
      walk(c)
    }
  }
  walk(root)
  return tops
}

export async function computeLayout(
  nodes: GNode[],
  edges: GEdge[],
  kind: LayoutKind,
  spacing = DEFAULT_NODE_SPACING,
): Promise<Map<string, Box>> {
  const factor = clampNodeSpacing(spacing)
  let used = kind
  let result: ElkNode
  try {
    result = await layoutPass(nodes, edges, kind, new Map(), factor)
  } catch (err) {
    if (kind === 'layered-down') throw err
    console.warn(`Layout "${kind}" failed, falling back to layered.`, err)
    used = 'layered-down'
    result = await layoutPass(nodes, edges, used, new Map(), factor)
  }
  // Header height depends on the container widths chosen above, so only wrapped titles need another pass.
  const tops = wrappedHeaderTops(nodes, result)
  if (tops.size) result = await layoutPass(nodes, edges, used, tops, factor)
  snapContainerChildren(result, tops)
  if (isSizeBlind(splitLayoutKind(used).outer)) {
    const byId = new Map(nodes.map((n) => [n.id, n]))
    const leafGap = scaleSpacing(40, factor)
    const groupGap = scaleSpacing(40, DEFAULT_NODE_SPACING)
    separateOverlaps(result.children ?? [], (a, b) => {
      const aNode = byId.get(a.id)
      const bNode = byId.get(b.id)
      // Group↔group keep the default gap; any pair that includes a leaf uses the slider.
      if (aNode && bNode && isExpandedGroup(aNode) && isExpandedGroup(bNode)) return groupGap
      return leafGap
    })
  }
  spreadBidirectionalPairs(result.children ?? [], bidirectionalPairsByParent(nodes, edges).get(undefined))
  for (const child of result.children ?? []) {
    child.x = snapToGrid(child.x ?? 0)
    child.y = snapToGrid(child.y ?? 0)
  }
  const boxes = new Map<string, Box>()
  const walk = (n: ElkNode) => {
    for (const c of n.children ?? []) {
      boxes.set(c.id, { x: c.x ?? 0, y: c.y ?? 0, width: c.width ?? 0, height: c.height ?? 0 })
      walk(c)
    }
  }
  walk(result)
  return boxes
}

/**
 * Snaps every descendant node's relative (x, y) to the grid bottom-up, shifting children if needed
 * to preserve container padding, then fits container height to the snapped children and widens it if needed.
 */
function snapContainerChildren(node: ElkNode, tops: Map<string, number>) {
  for (const child of node.children ?? []) {
    if (child.children?.length) snapContainerChildren(child, tops)
  }
  if (!node.children?.length || node.id === ROOT_ID) return

  const topPad = tops.get(node.id) ?? CONTAINER_PADDING.top
  for (const child of node.children) {
    child.x = snapToGrid(child.x ?? 0)
    child.y = snapToGrid(child.y ?? 0)
  }

  const minX = Math.min(...node.children.map((c) => c.x ?? 0))
  const minY = Math.min(...node.children.map((c) => c.y ?? 0))
  const shiftX = Math.max(0, CONTAINER_PADDING.left - minX)
  const shiftY = Math.max(0, topPad - minY)
  if (shiftX || shiftY) {
    for (const child of node.children) {
      child.x = (child.x ?? 0) + shiftX
      child.y = (child.y ?? 0) + shiftY
    }
  }

  const maxRight = Math.max(...node.children.map((c) => (c.x ?? 0) + (c.width ?? 0)))
  const maxBottom = Math.max(...node.children.map((c) => (c.y ?? 0) + (c.height ?? 0)))
  node.width = Math.max(snapUpToGrid(node.width ?? 0), maxRight + CONTAINER_PADDING.right)
  node.height = maxBottom + CONTAINER_PADDING.bottom
}

/** Pushes overlapping sibling nodes apart; ELK's stress, radial and mrtree ignore node sizes. */
function separateOverlaps(nodes: ElkNode[], gap: number | ((a: ElkNode, b: ElkNode) => number) = 40) {
  const gapBetween = typeof gap === 'function' ? gap : () => gap
  for (let pass = 0; pass < 300; pass++) {
    let moved = false
    for (let i = 0; i < nodes.length; i++) {
      for (let j = i + 1; j < nodes.length; j++) {
        const a = nodes[i]
        const b = nodes[j]
        const pairGap = gapBetween(a, b)
        const ax = a.x ?? 0
        const ay = a.y ?? 0
        const bx = b.x ?? 0
        const by = b.y ?? 0
        const aw = a.width ?? 0
        const ah = a.height ?? 0
        const bw = b.width ?? 0
        const bh = b.height ?? 0
        const overlapX = Math.min(ax + aw, bx + bw) - Math.max(ax, bx) + pairGap
        const overlapY = Math.min(ay + ah, by + bh) - Math.max(ay, by) + pairGap
        if (overlapX <= 0 || overlapY <= 0) continue
        moved = true
        // Normalize overlap by combined size+gap so wide cards aren't biased to stack vertically.
        const normX = overlapX / ((aw + bw) / 2 + pairGap || 1)
        const normY = overlapY / ((ah + bh) / 2 + pairGap || 1)
        if (normX < normY) {
          const dir = ax + aw / 2 <= bx + bw / 2 ? 1 : -1
          a.x = ax - (dir * overlapX) / 2
          b.x = bx + (dir * overlapX) / 2
        } else {
          const dir = ay + ah / 2 <= by + bh / 2 ? 1 : -1
          a.y = ay - (dir * overlapY) / 2
          b.y = by + (dir * overlapY) / 2
        }
      }
    }
    if (!moved) return
  }
}
