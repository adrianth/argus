import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type CSSProperties, type RefObject } from 'react'
import {
  Background,
  ControlButton,
  Controls,
  MarkerType,
  ReactFlow,
  useEdgesState,
  useNodesState,
  useReactFlow,
  useReactFlowStoreApi,
  type Edge,
  type EdgeChangeset,
  type Node,
  type NodeChange,
  type NodeChangeset,
  type Viewport,
} from '@xyflow/react'
import { toPng } from 'html-to-image'
import type { Architecture, DocumentMeta } from '../model'
import { displayName, type Flow } from '../model'
import { collapsibleGroupIds, projectGraph, type Graph } from '../graph'
import {
  boxesForCollapse,
  boxesForExpand,
  collapseExpandKind,
  newlyCollapsedIds,
  newlyExpandedIds,
  type CollapseGeometryCache,
} from '../collapseGeometry'
import {
  COMPONENT_SIZE,
  CONTAINER_PADDING,
  DEFAULT_NODE_SPACING,
  GRID_SIZE,
  MAX_NODE_SPACING,
  MIN_NODE_SPACING,
  NODE_SPACING_STEP,
  clampNodeSpacing,
  computeLayout,
  containerTopPadding,
  nodeNameRect,
  type Box,
  type LayoutKind,
} from '../layout'
import {
  applyNodeGeometry,
  captureNodeGeometry,
  diffNodeGeometry,
  type CanvasGeometryCommand,
  type HistoryCommand,
  type NodeGeometryMap,
} from '../history'
import {
  EdgeLabelHoverContext,
  EdgeOptionNavigateContext,
  useActions,
  type EdgeLabelHoverInfo,
  type Selection,
} from '../context'
import { formatCopiedComponentsMessage, isCopyShortcut, isEditableTarget } from '../clipboard'
import { ComponentNode, ContainerNode, type ComponentData, type ContainerData } from './nodes'
import {
  CONNECTOR_STYLE_LABELS,
  CONNECTOR_STYLES,
  FloatingEdge,
  computeEdgeLabelOffsets,
  endpointSummary,
  isOptionEdgeNavigateEvent,
  isPointInEdgeLabelBox,
  rectOf,
  type ConnectorStyle,
  type EdgeLinkDirection,
  type FloatingEdgeData,
  type GroupBoxRect,
  type Rect,
} from './FloatingEdge'
import { TypeIcon, UiIcon, typeClass } from '../icons'
import { observationsForTarget, type ExtensionBadge, type ExtensionSnapshot } from '../extensions'
import { pickNearestRoute, routeConnections, type RouteRect } from '../connectionRouting'

const SHOW_GRID_KEY = 'argus.showGrid'
const SEPARATE_CROWDED_CONNECTIONS_KEY = 'argus.separateCrowdedConnections'
const ENABLE_ANIMATIONS_KEY = 'argus.enableAnimations'

function loadFlag(key: string, defaultOn: boolean) {
  try {
    const stored = localStorage.getItem(key)
    return stored === null ? defaultOn : stored === '1'
  } catch {
    // Storage may be unavailable; fall back to the default.
    return defaultOn
  }
}

function saveFlag(key: string, on: boolean) {
  try {
    localStorage.setItem(key, on ? '1' : '0')
  } catch {
    // Storage may be unavailable; the choice just won't persist.
  }
}

const nodeTypes = { component: ComponentNode, container: ContainerNode }
const edgeTypes = { floating: FloatingEdge }
const SNAP_GRID: [number, number] = [GRID_SIZE, GRID_SIZE]
export const MIN_ZOOM = 0.05
export const MAX_ZOOM = 3
/** Cap for fit-view (and fit-on-load): never enlarge past natural component size on large screens. */
export const FIT_VIEW_MAX_ZOOM = 1.2
const SINGLE_SELECTION_MOBILE_MAX_ZOOM = 0.85
const SINGLE_SELECTION_DESKTOP_MAX_ZOOM = 0.95
const SINGLE_SELECTION_LARGE_SCREEN_MAX_ZOOM = FIT_VIEW_MAX_ZOOM
const MOBILE_VIEWPORT_MAX_WIDTH = 749
const LARGE_SCREEN_VIEWPORT_MIN_WIDTH = 1500
const READABLE_FOCUS_MAX_ZOOM = 0.9
const FOCUS_PADDING = 80

/**
 * Computes a centered viewport for `bounds` at a comfortable reading zoom.
 * Zooms in up to `readableMaxZoom` when zoomed out, keeps `currentZoom` if already zoomed in
 * closer and `bounds` still fits with padding, and zooms out if needed to fit large bounds.
 */
export function computeReadableFocusViewport(
  bounds: { x: number; y: number; width: number; height: number },
  viewportSize: { width: number; height: number },
  currentZoom: number,
  {
    padding = FOCUS_PADDING,
    readableMaxZoom = READABLE_FOCUS_MAX_ZOOM,
    minZoom = MIN_ZOOM,
    maxZoom = MAX_ZOOM,
  }: { padding?: number; readableMaxZoom?: number; minZoom?: number; maxZoom?: number } = {},
): Viewport {
  const availW = Math.max(1, viewportSize.width - padding * 2)
  const availH = Math.max(1, viewportSize.height - padding * 2)
  const fitZoom = Math.min(availW / Math.max(1, bounds.width), availH / Math.max(1, bounds.height))
  const targetZoom = currentZoom > readableMaxZoom ? Math.min(currentZoom, fitZoom) : Math.min(fitZoom, readableMaxZoom)
  const zoom = Math.min(maxZoom, Math.max(minZoom, targetZoom))
  const centerX = bounds.x + bounds.width / 2
  const centerY = bounds.y + bounds.height / 2
  return {
    x: viewportSize.width / 2 - centerX * zoom,
    y: viewportSize.height / 2 - centerY * zoom,
    zoom,
  }
}

/** Computes the bounding rect of a set of absolute node boxes, or undefined if empty / zero-sized. */
export function boundsOfBoxes(boxes: Iterable<AbsoluteNodeBox>): { x: number; y: number; width: number; height: number } | undefined {
  let minX = Infinity
  let minY = Infinity
  let maxX = -Infinity
  let maxY = -Infinity
  for (const b of boxes) {
    if (b.x < minX) minX = b.x
    if (b.y < minY) minY = b.y
    if (b.x + b.width > maxX) maxX = b.x + b.width
    if (b.y + b.height > maxY) maxY = b.y + b.height
  }
  if (!Number.isFinite(minX)) return undefined
  const width = maxX - minX
  const height = maxY - minY
  return width > 0 && height > 0 ? { x: minX, y: minY, width, height } : undefined
}

/** Returns the point in diagram coordinates that is at the center of the visible area. */
export function viewportCenterInFlow(viewport: Viewport, size: { width: number; height: number }): { x: number; y: number } {
  return {
    x: (size.width / 2 - viewport.x) / viewport.zoom,
    y: (size.height / 2 - viewport.y) / viewport.zoom,
  }
}

/** Returns the viewport that puts `center` (in diagram coordinates) in the middle of the visible area. */
export function viewportKeepingCenter(center: { x: number; y: number }, size: { width: number; height: number }, zoom: number): Viewport {
  return {
    x: size.width / 2 - center.x * zoom,
    y: size.height / 2 - center.y * zoom,
    zoom,
  }
}

export interface AbsoluteNodeBox {
  x: number
  y: number
  width: number
  height: number
  isLeaf: boolean
}

/** Resolves each node's absolute flow-space bounding box by summing ancestor positions. */
export function computeAbsoluteBoxes(
  nodes: readonly {
    id: string
    parentId?: string
    position: { x: number; y: number }
    width?: number
    height?: number
    measured?: { width?: number; height?: number }
    type?: string
    data?: { collapsed?: boolean } | object
  }[],
): Map<string, AbsoluteNodeBox> {
  const byId = new Map(nodes.map((n) => [n.id, n]))
  const absPos = new Map<string, { x: number; y: number }>()
  const resolvePos = (id: string, visiting = new Set<string>()): { x: number; y: number } => {
    const cached = absPos.get(id)
    if (cached) return cached
    const node = byId.get(id)
    if (!node || visiting.has(id)) return { x: 0, y: 0 }
    visiting.add(id)
    const parentPos = node.parentId ? resolvePos(node.parentId, visiting) : { x: 0, y: 0 }
    const pos = { x: parentPos.x + node.position.x, y: parentPos.y + node.position.y }
    absPos.set(id, pos)
    return pos
  }
  const boxes = new Map<string, AbsoluteNodeBox>()
  for (const n of nodes) {
    const pos = resolvePos(n.id)
    const collapsed = !!n.data && 'collapsed' in n.data && !!n.data.collapsed
    boxes.set(n.id, {
      x: pos.x,
      y: pos.y,
      width: n.measured?.width ?? n.width ?? 0,
      height: n.measured?.height ?? n.height ?? 0,
      isLeaf: n.type !== 'container' || collapsed,
    })
  }
  return boxes
}

/**
 * Computes a panned viewport (keeping zoom fixed) that compensates for the centroid shift of
 * currently visible nodes after a spacing re-layout, so the focused region expands in place.
 */
export function viewportAnchoredAfterSpacing({
  prevBoxes,
  nextBoxes,
  viewport,
  viewportSize,
}: {
  prevBoxes: ReadonlyMap<string, AbsoluteNodeBox>
  nextBoxes: ReadonlyMap<string, AbsoluteNodeBox>
  viewport: Viewport
  viewportSize: { width: number; height: number }
}): Viewport | null {
  if (viewportSize.width <= 0 || viewportSize.height <= 0 || viewport.zoom <= 0) return null
  const visLeft = -viewport.x / viewport.zoom
  const visTop = -viewport.y / viewport.zoom
  const visRight = (viewportSize.width - viewport.x) / viewport.zoom
  const visBottom = (viewportSize.height - viewport.y) / viewport.zoom

  const commonIds: string[] = []
  const commonLeafIds: string[] = []
  const visibleIds: string[] = []
  const visibleLeafIds: string[] = []

  for (const [id, prev] of prevBoxes) {
    if (!nextBoxes.has(id)) continue
    commonIds.push(id)
    if (prev.isLeaf) commonLeafIds.push(id)
    const intersects =
      prev.x + prev.width >= visLeft &&
      prev.x <= visRight &&
      prev.y + prev.height >= visTop &&
      prev.y <= visBottom
    if (intersects) {
      visibleIds.push(id)
      if (prev.isLeaf) visibleLeafIds.push(id)
    }
  }

  const targetIds =
    visibleLeafIds.length > 0
      ? visibleLeafIds
      : visibleIds.length > 0
        ? visibleIds
        : commonLeafIds.length > 0
          ? commonLeafIds
          : commonIds
  if (targetIds.length === 0) return null

  let prevSumX = 0
  let prevSumY = 0
  let nextSumX = 0
  let nextSumY = 0
  for (const id of targetIds) {
    const p = prevBoxes.get(id)!
    const n = nextBoxes.get(id)!
    prevSumX += p.x + p.width / 2
    prevSumY += p.y + p.height / 2
    nextSumX += n.x + n.width / 2
    nextSumY += n.y + n.height / 2
  }
  const dx = (nextSumX - prevSumX) / targetIds.length
  const dy = (nextSumY - prevSumY) / targetIds.length
  return {
    x: viewport.x - dx * viewport.zoom,
    y: viewport.y - dy * viewport.zoom,
    zoom: viewport.zoom,
  }
}

// Component-relative flow margin (25% of a component's width = 49px in diagram coordinates),
// clamped to a screen-pixel floor/ceiling so busy diagrams never hug the edge and small ones aren't over-padded.
export const FIT_FLOW_PADDING = Math.round(COMPONENT_SIZE.width * 0.25)
export const FIT_PADDING_MIN_PX = 16
export const FIT_PADDING_MAX_PX = 40
export const SELECTION_FIT_BOUNDARY_PADDING_PX = 150

/** Keeps a lone fitted selection contextual on mobile and laptops, while allowing the general fit cap on large screens. */
export function selectionFitMaxZoom(targetCount: number, viewportWidth: number): number {
  if (targetCount !== 1) return FIT_VIEW_MAX_ZOOM
  if (viewportWidth <= MOBILE_VIEWPORT_MAX_WIDTH) return SINGLE_SELECTION_MOBILE_MAX_ZOOM
  if (viewportWidth >= LARGE_SCREEN_VIEWPORT_MIN_WIDTH) return SINGLE_SELECTION_LARGE_SCREEN_MAX_ZOOM
  return SINGLE_SELECTION_DESKTOP_MAX_ZOOM
}

/** Maximum zoom at which `diagramSize` fits inside `viewportSize` with component-relative margin clamped to `[minPx, maxPx]`. */
function fitZoomForAxis(
  diagramSize: number,
  viewportSize: number,
  flowPadding: number,
  minPx: number,
  maxPx: number,
): number {
  const safeDiagram = Math.max(1, diagramSize)
  const flowZoom = viewportSize / (safeDiagram + flowPadding * 2)
  const screenPad = flowZoom * flowPadding
  if (screenPad < minPx) return Math.max(1, viewportSize - minPx * 2) / safeDiagram
  if (screenPad > maxPx) return Math.max(1, viewportSize - maxPx * 2) / safeDiagram
  return flowZoom
}

/** Uniform screen-pixel padding matching `viewportFittingBounds` for `bounds` inside `size`. */
export function fitPaddingPxForBounds(
  bounds: { width: number; height: number },
  size: { width: number; height: number },
  {
    flowPadding = FIT_FLOW_PADDING,
    minPx = FIT_PADDING_MIN_PX,
    maxPx = FIT_PADDING_MAX_PX,
    minZoom = MIN_ZOOM,
    maxZoom = FIT_VIEW_MAX_ZOOM,
  }: { flowPadding?: number; minPx?: number; maxPx?: number; minZoom?: number; maxZoom?: number } = {},
): number {
  const fitZoom = Math.min(
    fitZoomForAxis(bounds.width, size.width, flowPadding, minPx, maxPx),
    fitZoomForAxis(bounds.height, size.height, flowPadding, minPx, maxPx),
  )
  const zoom = Math.min(maxZoom, Math.max(minZoom, fitZoom))
  return Math.min(maxPx, Math.max(minPx, flowPadding * zoom))
}

/** Returns the viewport that fits `bounds` centered inside `size` with uniform component-relative padding clamped to `[minPx, maxPx]`. */
export function viewportFittingBounds(
  bounds: { x: number; y: number; width: number; height: number },
  size: { width: number; height: number },
  {
    flowPadding = FIT_FLOW_PADDING,
    minPx = FIT_PADDING_MIN_PX,
    maxPx = FIT_PADDING_MAX_PX,
    minZoom = MIN_ZOOM,
    maxZoom = FIT_VIEW_MAX_ZOOM,
  }: { flowPadding?: number; minPx?: number; maxPx?: number; minZoom?: number; maxZoom?: number } = {},
): Viewport {
  const fitZoom = Math.min(
    fitZoomForAxis(bounds.width, size.width, flowPadding, minPx, maxPx),
    fitZoomForAxis(bounds.height, size.height, flowPadding, minPx, maxPx),
  )
  const zoom = Math.min(maxZoom, Math.max(minZoom, fitZoom))
  return viewportKeepingCenter({ x: bounds.x + bounds.width / 2, y: bounds.y + bounds.height / 2 }, size, zoom)
}

/** Clamps a focused viewport so the full diagram does not recede beyond the requested boundary margin. */
export function constrainViewportToDiagram(
  viewport: Viewport,
  diagramBounds: { x: number; y: number; width: number; height: number },
  size: { width: number; height: number },
  padding: number,
): Viewport {
  const constrainAxis = (
    offset: number,
    start: number,
    length: number,
    viewportLength: number,
  ): number => {
    const minOffset = viewportLength - padding - (start + length) * viewport.zoom
    const maxOffset = padding - start * viewport.zoom
    if (minOffset <= maxOffset) return Math.min(maxOffset, Math.max(minOffset, offset))
    return viewportLength / 2 - (start + length / 2) * viewport.zoom
  }

  return {
    x: constrainAxis(viewport.x, diagramBounds.x, diagramBounds.width, size.width),
    y: constrainAxis(viewport.y, diagramBounds.y, diagramBounds.height, size.height),
    zoom: viewport.zoom,
  }
}

/**
 * Screen margin kept between a focused entity and the viewport edges: the same boundary padding a selection fit uses,
 * shrunk only when the entity is too large to keep that margin on both axes.
 */
export function focusMarginPx(
  entityScreenSize: { width: number; height: number },
  size: { width: number; height: number },
): number {
  return Math.max(
    0,
    Math.min(SELECTION_FIT_BOUNDARY_PADDING_PX, (size.width - entityScreenSize.width) / 2, (size.height - entityScreenSize.height) / 2),
  )
}

/** Smallest pan (zoom unchanged) that keeps `bounds` at least `margin` screen px inside every edge of `size`, or null if no pan is needed. */
export function viewportPannedToKeepInView(
  bounds: { x: number; y: number; width: number; height: number },
  viewport: Viewport,
  size: { width: number; height: number },
  margin: number,
): Viewport | null {
  const left = bounds.x * viewport.zoom + viewport.x
  const top = bounds.y * viewport.zoom + viewport.y
  const right = left + bounds.width * viewport.zoom
  const bottom = top + bounds.height * viewport.zoom
  const dx = left < margin ? margin - left : right > size.width - margin ? size.width - margin - right : 0
  const dy = top < margin ? margin - top : bottom > size.height - margin ? size.height - margin - bottom : 0
  if (dx === 0 && dy === 0) return null
  return { x: viewport.x + dx, y: viewport.y + dy, zoom: viewport.zoom }
}

export interface FullscreenDocument {
  fullscreenElement?: Element | null
  webkitFullscreenElement?: Element | null
  fullscreenEnabled?: boolean
  webkitFullscreenEnabled?: boolean
  exitFullscreen?: () => Promise<void> | void
  webkitExitFullscreen?: () => Promise<void> | void
}

export interface FullscreenElement {
  requestFullscreen?: () => Promise<void> | void
  webkitRequestFullscreen?: () => Promise<void> | void
}

export function getFullscreenElement(doc: FullscreenDocument): Element | null {
  return doc.fullscreenElement ?? doc.webkitFullscreenElement ?? null
}

export function isNativeFullscreenSupported(doc: FullscreenDocument, el: FullscreenElement): boolean {
  if (typeof el.requestFullscreen === 'function') return doc.fullscreenEnabled !== false
  if (typeof el.webkitRequestFullscreen === 'function') return doc.webkitFullscreenEnabled !== false
  return false
}

export async function requestNativeFullscreen(doc: FullscreenDocument, el: FullscreenElement): Promise<boolean> {
  if (!isNativeFullscreenSupported(doc, el)) return false
  const fn = typeof el.requestFullscreen === 'function' ? el.requestFullscreen : el.webkitRequestFullscreen
  if (!fn) return false
  try {
    const result = fn.call(el)
    if (result && typeof (result as Promise<void>).then === 'function') await result
    return true
  } catch {
    return false
  }
}

export async function exitNativeFullscreen(doc: FullscreenDocument): Promise<boolean> {
  try {
    if (doc.fullscreenElement && typeof doc.exitFullscreen === 'function') {
      await doc.exitFullscreen()
      return true
    }
    if (doc.webkitFullscreenElement && typeof doc.webkitExitFullscreen === 'function') {
      await doc.webkitExitFullscreen()
      return true
    }
  } catch {
    return false
  }
  return false
}

export interface FullscreenViewportStore {
  getState(): { width: number; height: number }
  subscribe(
    listener: (state: { width: number; height: number }, prevState: { width: number; height: number }) => void,
  ): () => void
}

const FULLSCREEN_SETTLE_MS = 1000
const OUTER_SIZE_EPSILON_PX = 0.5

/**
 * Preserves the viewport across both explicit transitions (fullscreen, toolbar toggle — including delayed or
 * multi-step iframe reflows until the size settles) and continuous outer-container resizes, until the user moves.
 */
export function createFullscreenRecenterController({
  viewportStore,
  getViewport,
  setViewport,
  settleMs = FULLSCREEN_SETTLE_MS,
  minZoom = MIN_ZOOM,
  maxZoom = MAX_ZOOM,
  getResizeContext,
  getOuterSize,
}: {
  viewportStore: FullscreenViewportStore
  getViewport: () => Viewport
  setViewport: (viewport: Viewport) => unknown
  settleMs?: number
  minZoom?: number
  maxZoom?: number
  getResizeContext?: () => {
    fitBounds?: { x: number; y: number; width: number; height: number }
    shouldPreserve?: boolean
  } | null
  getOuterSize?: () => { width: number; height: number } | null
}) {
  let activeCenter: { x: number; y: number } | null = null
  let activeScaleFrom: { width?: number; height: number; zoom: number } | null = null
  let activeRestore: { size: { width: number; height: number }; viewport: Viewport } | null = null
  let activeFitBounds: { x: number; y: number; width: number; height: number } | null = null
  let unsubscribe: (() => void) | null = null
  let timer: ReturnType<typeof setTimeout> | null = null
  let applying = false
  let passiveSession = false
  let lastOuterSize: { width: number; height: number } | null = getOuterSize ? getOuterSize() : null

  const syncOuterSize = () => {
    if (!getOuterSize) return
    const next = getOuterSize()
    if (next && next.width > 0 && next.height > 0) {
      lastOuterSize = { width: next.width, height: next.height }
    }
  }

  const checkOuterSizeChanged = (): boolean => {
    if (!getOuterSize) return true
    const next = getOuterSize()
    if (!next || next.width <= 0 || next.height <= 0) return false
    const prev = lastOuterSize
    if (!prev || prev.width <= 0 || prev.height <= 0) {
      lastOuterSize = { width: next.width, height: next.height }
      return false
    }
    const changed =
      Math.abs(next.width - prev.width) > OUTER_SIZE_EPSILON_PX ||
      Math.abs(next.height - prev.height) > OUTER_SIZE_EPSILON_PX
    if (changed) {
      lastOuterSize = { width: next.width, height: next.height }
    }
    return changed
  }

  const computeZoom = (size: { width: number; height: number }, currentZoom: number) => {
    if (!activeScaleFrom || activeScaleFrom.height <= 0) return currentZoom
    const scale =
      activeScaleFrom.width !== undefined && activeScaleFrom.width > 0
        ? Math.min(size.width / activeScaleFrom.width, size.height / activeScaleFrom.height)
        : size.height / activeScaleFrom.height
    return Math.min(maxZoom, Math.max(minZoom, activeScaleFrom.zoom * scale))
  }

  const apply = (center: { x: number; y: number }, size: { width: number; height: number }) => {
    if (size.width <= 0 || size.height <= 0) return
    const current = getViewport()
    let next: Viewport
    if (activeRestore && size.width === activeRestore.size.width && size.height === activeRestore.size.height) {
      next = activeRestore.viewport
    } else {
      const scaled = viewportKeepingCenter(center, size, computeZoom(size, current.zoom))
      if (activeFitBounds && activeFitBounds.width > 0 && activeFitBounds.height > 0) {
        const fitted = viewportFittingBounds(activeFitBounds, size, { minZoom })
        const baselineWasFit =
          activeScaleFrom !== null &&
          activeScaleFrom.width !== undefined &&
          activeScaleFrom.width > 0 &&
          activeScaleFrom.height > 0 &&
          activeScaleFrom.zoom <=
            viewportFittingBounds(
              activeFitBounds,
              { width: activeScaleFrom.width, height: activeScaleFrom.height },
              { minZoom },
            ).zoom +
              1e-6
        // When the full diagram would still have unused space around it at the scaled zoom
        // (or was already fitted at the baseline size, preventing enlargement past FIT_VIEW_MAX_ZOOM),
        // snap to fit view.
        next = scaled.zoom <= fitted.zoom + 1e-6 || (baselineWasFit && fitted.zoom < scaled.zoom) ? fitted : scaled
      } else {
        next = scaled
      }
    }
    if (
      Math.abs(current.x - next.x) < 1e-6 &&
      Math.abs(current.y - next.y) < 1e-6 &&
      Math.abs(current.zoom - next.zoom) < 1e-6
    ) {
      return
    }
    applying = true
    try {
      void setViewport(next)
    } finally {
      applying = false
    }
  }

  const clearSession = () => {
    activeCenter = null
    activeScaleFrom = null
    activeRestore = null
    activeFitBounds = null
    passiveSession = false
    if (timer !== null) {
      clearTimeout(timer)
      timer = null
    }
    syncOuterSize()
  }

  const handleSizeChange = (
    state: { width: number; height: number },
    prevState: { width: number; height: number },
  ) => {
    if (state.width === prevState.width && state.height === prevState.height) return
    const outerChanged = checkOuterSizeChanged()
    if (!activeCenter || passiveSession) {
      if (!outerChanged) {
        if (passiveSession) clearSession()
        return
      }
    }
    if (!activeCenter) {
      if (!getResizeContext) return
      if (state.width <= 0 || state.height <= 0 || prevState.width <= 0 || prevState.height <= 0) return
      const ctx = getResizeContext()
      if (!ctx || ctx.shouldPreserve === false) return
      const current = getViewport()
      activeCenter = viewportCenterInFlow(current, prevState)
      activeScaleFrom = { width: prevState.width, height: prevState.height, zoom: current.zoom }
      activeRestore = { size: { width: prevState.width, height: prevState.height }, viewport: current }
      activeFitBounds = ctx.fitBounds ?? null
      passiveSession = true
    }
    apply(activeCenter, state)
    if (passiveSession) {
      if (timer !== null) clearTimeout(timer)
      timer = setTimeout(clearSession, settleMs)
    }
  }

  const cancel = () => {
    clearSession()
    if (!getResizeContext && unsubscribe) {
      unsubscribe()
      unsubscribe = null
    }
  }

  const dispose = () => {
    clearSession()
    if (unsubscribe) {
      unsubscribe()
      unsubscribe = null
    }
  }

  if (getResizeContext) {
    unsubscribe = viewportStore.subscribe(handleSizeChange)
  }

  const onFullscreenChange = (
    center: { x: number; y: number } | null,
    options?: {
      scaleFrom?: { width?: number; height: number; zoom: number }
      restore?: { size: { width: number; height: number }; viewport: Viewport }
      fitBounds?: { x: number; y: number; width: number; height: number }
    },
  ) => {
    cancel()
    if (!center) return
    activeCenter = center
    activeScaleFrom = options?.scaleFrom ?? null
    activeRestore = options?.restore ?? null
    activeFitBounds = options?.fitBounds ?? null
    apply(center, viewportStore.getState())
    if (!unsubscribe) {
      unsubscribe = viewportStore.subscribe(handleSizeChange)
    }
    timer = setTimeout(cancel, settleMs)
  }

  return {
    onFullscreenChange,
    cancel,
    dispose,
    isApplying: () => applying,
  }
}

export function isMacPlatform(
  platform = typeof navigator !== 'undefined' ? navigator.platform : '',
  userAgent = typeof navigator !== 'undefined' ? navigator.userAgent : '',
): boolean {
  return /mac|iphone|ipad|ipod/i.test(platform) || /mac os x/i.test(userAgent)
}

export function isIosPlatform(
  platform = typeof navigator !== 'undefined' ? navigator.platform : '',
  userAgent = typeof navigator !== 'undefined' ? navigator.userAgent : '',
  maxTouchPoints = typeof navigator !== 'undefined' ? navigator.maxTouchPoints : 0,
): boolean {
  if (/iphone|ipad|ipod/i.test(platform) || /iphone|ipad|ipod/i.test(userAgent)) return true
  // iPadOS 13+ desktop-class browsers report a Mac platform/UA alongside touch support.
  return (/mac/i.test(platform) || /macintosh/i.test(userAgent)) && maxTouchPoints > 1
}

/**
 * Node CSS transform transitions are skipped on initial load, perspective switches, and iOS WebKit
 * (where animating dozens of node layers during fitView can exhaust GPU compositor memory and crash the tab).
 */
export function shouldAnimateLayoutTransition(
  prev: { arch: unknown; perspectiveId?: string } | null,
  next: { arch: unknown; perspectiveId?: string },
  ios = isIosPlatform(),
): boolean {
  if (ios) return false
  if (!prev || prev.arch !== next.arch) return false
  if (prev.perspectiveId !== next.perspectiveId) return false
  return true
}

export interface LayoutCache {
  get(graph: Graph, layout: LayoutKind, spacing: number): Map<string, Box> | undefined
  set(graph: Graph, layout: LayoutKind, spacing: number, boxes: Map<string, Box>): void
}

/** Caches deterministic ELK layout boxes by projected graph identity, layout algorithm, and clamped spacing. */
export function createLayoutCache(): LayoutCache {
  const byGraph = new WeakMap<Graph, Map<string, Map<string, Box>>>()
  const keyOf = (layout: LayoutKind, spacing: number) => `${layout}|${clampNodeSpacing(spacing)}`
  return {
    get(graph, layout, spacing) {
      return byGraph.get(graph)?.get(keyOf(layout, spacing))
    },
    set(graph, layout, spacing, boxes) {
      let map = byGraph.get(graph)
      if (!map) {
        map = new Map()
        byGraph.set(graph, map)
      }
      map.set(keyOf(layout, spacing), boxes)
    },
  }
}

/**
 * Returns the previous node's React Flow `measured` dimensions when a layout update keeps
 * its type, target width/height, and container collapsed state unchanged. Preserving `measured`
 * prevents React Flow from unmounting and remounting all connected edges during re-layout.
 */
export function preservedNodeMeasured(
  prev: Pick<FlowNode, 'type' | 'width' | 'height' | 'measured' | 'data'> | undefined,
  next: Pick<FlowNode, 'type' | 'width' | 'height' | 'data'>,
): { width?: number; height?: number } | undefined {
  if (!prev?.measured?.width || !prev.measured.height) return undefined
  if (prev.type !== next.type) return undefined
  if (prev.width !== next.width || prev.height !== next.height) return undefined
  if (
    next.type === 'container' &&
    Boolean((prev.data as ContainerData | undefined)?.collapsed) !==
      Boolean((next.data as ContainerData | undefined)?.collapsed)
  ) {
    return undefined
  }
  return prev.measured
}

export function areLayoutNodesUnchanged(
  prev: readonly Pick<FlowNode, 'id' | 'type' | 'parentId' | 'position' | 'width' | 'height'>[],
  next: readonly Pick<FlowNode, 'id' | 'type' | 'parentId' | 'position' | 'width' | 'height'>[],
): boolean {
  if (prev.length !== next.length) return false
  for (let i = 0; i < prev.length; i++) {
    const a = prev[i]
    const b = next[i]
    if (
      a.id !== b.id ||
      a.type !== b.type ||
      a.parentId !== b.parentId ||
      a.position.x !== b.position.x ||
      a.position.y !== b.position.y ||
      a.width !== b.width ||
      a.height !== b.height
    ) {
      return false
    }
  }
  return true
}

/** Reuses the existing node reference on a same-graph rerun when its geometry and selection did not change. */
export function reuseUnchangedRerunNode(prev: FlowNode | undefined, next: FlowNode): FlowNode {
  if (
    prev &&
    !prev.selected &&
    prev.type === next.type &&
    prev.parentId === next.parentId &&
    prev.zIndex === next.zIndex &&
    prev.position.x === next.position.x &&
    prev.position.y === next.position.y &&
    prev.width === next.width &&
    prev.height === next.height
  ) {
    return prev
  }
  return next
}

export function isZoomWheelModifier(event: Pick<WheelEvent, 'metaKey' | 'ctrlKey'>, isMac: boolean): boolean {
  return isMac ? event.metaKey : event.ctrlKey
}

function scaleViewport(
  viewport: Viewport,
  factor: number,
  from: { x: number; y: number },
  to = from,
  minZoom = MIN_ZOOM,
  maxZoom = MAX_ZOOM,
): Viewport {
  const nextZoom = Math.min(maxZoom, Math.max(minZoom, viewport.zoom * factor))
  const scale = nextZoom / viewport.zoom
  const nextX = to.x - (from.x - viewport.x) * scale
  const nextY = to.y - (from.y - viewport.y) * scale
  if (nextX === viewport.x && nextY === viewport.y && nextZoom === viewport.zoom) return viewport
  return { x: nextX, y: nextY, zoom: nextZoom }
}

export function zoomViewportAtPoint(
  viewport: Viewport,
  point: { x: number; y: number },
  wheel: Pick<WheelEvent, 'deltaY' | 'deltaMode'>,
  minZoom = MIN_ZOOM,
  maxZoom = MAX_ZOOM,
): Viewport {
  const delta = -wheel.deltaY * (wheel.deltaMode === 1 ? 0.05 : wheel.deltaMode ? 1 : 0.002)
  return scaleViewport(viewport, Math.pow(2, delta), point, point, minZoom, maxZoom)
}

export interface TouchPinchSample {
  center: { x: number; y: number }
  distance: number
}

export function pinchViewport(
  viewport: Viewport,
  prev: TouchPinchSample,
  next: TouchPinchSample,
  minZoom = MIN_ZOOM,
  maxZoom = MAX_ZOOM,
): Viewport {
  if (prev.distance <= 0 || next.distance <= 0) return viewport
  return scaleViewport(viewport, next.distance / prev.distance, prev.center, next.center, minZoom, maxZoom)
}

export interface GestureElement {
  getBoundingClientRect(): { left: number; top: number }
  addEventListener(type: string, listener: EventListener, options?: AddEventListenerOptions | boolean): void
  removeEventListener(type: string, listener: EventListener, options?: EventListenerOptions | boolean): void
}

export function attachViewportGestures(
  el: GestureElement,
  {
    getViewport,
    setViewport,
    isMac = isMacPlatform(),
  }: {
    getViewport: () => Viewport
    setViewport: (viewport: Viewport) => unknown
    isMac?: boolean
  },
): () => void {
  let prevPinch: TouchPinchSample | null = null
  let suppressTrailingMove = false

  const isNoWheelTarget = (target: EventTarget | null) => Boolean((target as HTMLElement | null)?.closest?.('.nowheel'))
  const hasNoWheelTouch = (touches: ArrayLike<Pick<Touch, 'target'>>) => {
    for (let i = 0; i < touches.length; i++) {
      if (isNoWheelTarget(touches[i].target)) return true
    }
    return false
  }
  const applyViewport = (compute: (current: Viewport) => Viewport) => {
    const current = getViewport()
    const next = compute(current)
    if (next !== current) void setViewport(next)
  }
  const samplePinch = (touches: ArrayLike<Pick<Touch, 'clientX' | 'clientY'>>): TouchPinchSample => {
    const rect = el.getBoundingClientRect()
    const t0 = touches[0]
    const t1 = touches[1]
    return {
      center: {
        x: (t0.clientX + t1.clientX) / 2 - rect.left,
        y: (t0.clientY + t1.clientY) / 2 - rect.top,
      },
      distance: Math.hypot(t1.clientX - t0.clientX, t1.clientY - t0.clientY),
    }
  }

  // Intercept Cmd/Ctrl+wheel and 2-finger touch pinch in capture phase so zoom works even when
  // keydown is not delivered to the page or d3-drag on a node/group would otherwise swallow touches.
  const onWheel: EventListener = (rawEvent) => {
    const event = rawEvent as WheelEvent
    if (!isZoomWheelModifier(event, isMac)) return
    if (isNoWheelTarget(event.target)) {
      event.preventDefault()
      return
    }
    event.preventDefault()
    event.stopPropagation()
    const rect = el.getBoundingClientRect()
    const point = { x: event.clientX - rect.left, y: event.clientY - rect.top }
    applyViewport((current) => zoomViewportAtPoint(current, point, event))
  }

  const onTouchStart: EventListener = (rawEvent) => {
    const event = rawEvent as TouchEvent
    if (event.touches.length < 2 || hasNoWheelTouch(event.touches)) return
    event.preventDefault()
    event.stopPropagation()
    prevPinch = samplePinch(event.touches)
    suppressTrailingMove = true
  }

  const onTouchMove: EventListener = (rawEvent) => {
    const event = rawEvent as TouchEvent
    if (event.touches.length >= 2) {
      if (!suppressTrailingMove && hasNoWheelTouch(event.touches)) return
      event.preventDefault()
      event.stopPropagation()
      const nextSample = samplePinch(event.touches)
      if (prevPinch) {
        const prev = prevPinch
        applyViewport((current) => pinchViewport(current, prev, nextSample))
      }
      prevPinch = nextSample
      suppressTrailingMove = true
      return
    }
    if (suppressTrailingMove) {
      event.preventDefault()
      event.stopPropagation()
    }
  }

  const onTouchEnd: EventListener = (rawEvent) => {
    const event = rawEvent as TouchEvent
    if (event.touches.length < 2) prevPinch = null
    if (event.touches.length === 0) suppressTrailingMove = false
  }

  el.addEventListener('wheel', onWheel, { passive: false, capture: true })
  el.addEventListener('touchstart', onTouchStart, { passive: false, capture: true })
  el.addEventListener('touchmove', onTouchMove, { passive: false, capture: true })
  el.addEventListener('touchend', onTouchEnd, { capture: true })
  el.addEventListener('touchcancel', onTouchEnd, { capture: true })
  return () => {
    el.removeEventListener('wheel', onWheel, { capture: true })
    el.removeEventListener('touchstart', onTouchStart, { capture: true })
    el.removeEventListener('touchmove', onTouchMove, { capture: true })
    el.removeEventListener('touchend', onTouchEnd, { capture: true })
    el.removeEventListener('touchcancel', onTouchEnd, { capture: true })
  }
}

export interface FocusRequest {
  ids: string[]
  nonce: number
  // Skip the refocus when every node is already fully inside the viewport.
  onlyIfHidden?: boolean
  // Zoom to a readable scale and center the target in the visible viewport.
  zoomToReadable?: boolean
  // Always fit the viewport to the target node(s), matching Shift+F fit-selection behavior.
  fit?: boolean
}

export interface DiagramHistoryHandle {
  applyGeometry: (geometry: NodeGeometryMap) => void
  restoreEdges: (edges: readonly { id: string }[]) => void
  removeEdges: (edgeIds: readonly string[]) => void
  restoreNodes: (nodes: readonly { id: string }[]) => void
  removeNodes: (nodeIds: readonly string[]) => void
  isDragging: () => boolean
  finishActiveDrag: () => CanvasGeometryCommand | null
  /** Re-runs the current layout, like double-clicking the canvas background. */
  rerunLayout: () => void
}

interface Props {
  arch: Architecture
  extensionSnapshot?: ExtensionSnapshot
  perspectiveId?: string
  collapsed: ReadonlySet<string>
  layout: LayoutKind
  spacing?: number
  onSpacingChange?: (spacing: number) => void
  selection: Selection | null
  /** Component and group IDs selected on the canvas, including ones outside the current view. */
  multiSelection: ReadonlySet<string>
  onMultiSelectionChange: (ids: ReadonlySet<string>) => void
  focus: FocusRequest | null
  flow?: Flow
  stepIndex?: number
  onStep?: (index: number) => void
  onSelect: (s: Selection | null) => void
  onCloseFlow?: () => void
  showSidebarButton?: boolean
  onReopenSidebar?: () => void
  onToggleSidebar?: () => void
  onRecordCommand?: (command: HistoryCommand) => void
  onCopy?: (message: string) => void
  historyHandleRef?: RefObject<DiagramHistoryHandle | null>
  showControls?: boolean
  toolbarInLayout?: boolean
  documentKey?: number
}

const CONNECTED_NODE_Z = 2400
const SELECTED_NODE_Z = 2500
// Components inside an active container sit above connected nodes and dimmed outside connections,
// while remaining below connections over a selected container and below a selected component's outline/pop-up.
const ACTIVE_CONTAINER_NODE_Z = 2450
const SELECTED_CONTAINER_Z = 1200
const NESTED_CONTAINER_Z = SELECTED_CONTAINER_Z + 1
// Dimmed connections that do not touch a selected group stay visible above it (and its nested groups) but below its components.
const OUTSIDE_HOVERED_CONTAINER_EDGE_Z = 1449
const EDGE_Z = 20
// Connections touching a selected component are drawn above it; an explicitly selected connection is above those.
const LINKED_EDGE_Z = SELECTED_NODE_Z + 1
const LINKED_INCOMING_EDGE_Z = LINKED_EDGE_Z + 1
const SELECTED_EDGE_Z = LINKED_INCOMING_EDGE_Z + 1
// Connections touching a selected container or its descendants; drawn above its child components and below a selected component.
const OVER_CONTAINER_EDGE_Z = 2460
// Hovered components, collapsed groups, and connections sit above all non-hovered elements.
const HOVERED_NODE_Z = 2800
const HOVERED_EDGE_Z = 2800
export const HOVER_DETAILS_DELAY_MS = 1500
export const LONG_PRESS_DELAY_MS = 500
export const LONG_PRESS_MOVE_THRESHOLD_PX = 8
export const TOUCH_DRAG_THRESHOLD_PX = 8
export const MOUSE_DRAG_THRESHOLD_PX = 1
const CLICK_SUPPRESS_TIMEOUT_MS = 500
const ARROW_SIZE = 18
const SELECTED_ARROW_SIZE = 12

type FlowNode = Node<ComponentData | ContainerData>
type FlowEdge = Edge<FloatingEdgeData>

export type EdgeHoverOrigin = 'line' | 'label'

export type LongPressTarget =
  | { kind: 'node'; id: string }
  | { kind: 'edge'; id: string; origin: EdgeHoverOrigin; clientPoint: { x: number; y: number } }

export function isCoarseNoHoverDevice(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(hover: none) and (pointer: coarse)').matches
  )
}

const VIEWPORT_MOTION_SETTLE_MS = 150

export function shouldSuppressMouseHover(lastPointerType: string | null, viewportMoving = false): boolean {
  return lastPointerType === 'touch' || viewportMoving
}

/**
 * Suppresses pointer hover transitions while the viewport is actively zooming or panning
 * (including wheel/pinch inertia) so elements sweeping under a stationary cursor do not
 * trigger repeated React re-renders mid-animation.
 */
export function createViewportMotionGuard({
  settleMs = VIEWPORT_MOTION_SETTLE_MS,
  onMotionStart,
}: {
  settleMs?: number
  onMotionStart?: () => void
} = {}) {
  let moving = false
  let timer: ReturnType<typeof setTimeout> | null = null

  const clearTimer = () => {
    if (timer !== null) {
      clearTimeout(timer)
      timer = null
    }
  }

  const markMoving = () => {
    const wasMoving = moving
    moving = true
    clearTimer()
    timer = setTimeout(() => {
      timer = null
      moving = false
    }, settleMs)
    if (!wasMoving) onMotionStart?.()
  }

  const cancel = () => {
    clearTimer()
    moving = false
  }

  return {
    markMoving,
    isMoving: () => moving,
    cancel,
    dispose: cancel,
  }
}

/**
 * Schedules a hover details pop-up after the pointer stays still for `delayMs`.
 * Calling `reset()` on mouse movement restarts the countdown without triggering React state updates.
 */
export function createHoverDetailsTimer({
  delayMs = HOVER_DETAILS_DELAY_MS,
}: {
  delayMs?: number
} = {}) {
  let timer: ReturnType<typeof setTimeout> | null = null
  let pendingCallback: (() => void) | null = null

  const cancel = () => {
    if (timer !== null) {
      clearTimeout(timer)
      timer = null
    }
    pendingCallback = null
  }

  const startTimer = () => {
    timer = setTimeout(() => {
      const cb = pendingCallback
      timer = null
      pendingCallback = null
      cb?.()
    }, delayMs)
  }

  const schedule = (onReady: () => void) => {
    cancel()
    pendingCallback = onReady
    startTimer()
  }

  const reset = () => {
    if (!pendingCallback) return
    if (timer !== null) clearTimeout(timer)
    startTimer()
  }

  return {
    schedule,
    reset,
    cancel,
    isPending: () => pendingCallback !== null,
    dispose: cancel,
  }
}

export function hasExceededLongPressThreshold(
  start: { x: number; y: number },
  current: { x: number; y: number },
  thresholdPx = LONG_PRESS_MOVE_THRESHOLD_PX,
): boolean {
  return Math.hypot(current.x - start.x, current.y - start.y) > thresholdPx
}

/** Tracks touch long-press gestures to open entity info pop-ups without triggering taps, drags, or context menus. */
export function createLongPressController({
  onTrigger,
  onSuppressNextClick,
  delayMs = LONG_PRESS_DELAY_MS,
  moveThresholdPx = LONG_PRESS_MOVE_THRESHOLD_PX,
}: {
  onTrigger: (target: LongPressTarget) => void
  onSuppressNextClick?: () => void
  delayMs?: number
  moveThresholdPx?: number
}) {
  let timer: ReturnType<typeof setTimeout> | null = null
  let activePointerId: number | null = null
  let startPoint: { x: number; y: number } | null = null
  let triggered = false
  let clickSuppressed = false

  const clearTimer = () => {
    if (timer !== null) {
      clearTimeout(timer)
      timer = null
    }
  }

  return {
    start(pointerId: number, clientPoint: { x: number; y: number }, target: LongPressTarget) {
      clearTimer()
      activePointerId = pointerId
      startPoint = clientPoint
      triggered = false
      clickSuppressed = false
      timer = setTimeout(() => {
        timer = null
        triggered = true
        onTrigger(target)
      }, delayMs)
    },
    move(pointerId: number, clientPoint: { x: number; y: number }) {
      if (timer === null || activePointerId !== pointerId || !startPoint) return
      if (hasExceededLongPressThreshold(startPoint, clientPoint, moveThresholdPx)) {
        clearTimer()
      }
    },
    cancel() {
      clearTimer()
      if (!triggered) {
        activePointerId = null
        startPoint = null
      }
    },
    end(pointerId?: number) {
      if (pointerId !== undefined && activePointerId !== null && activePointerId !== pointerId) return
      clearTimer()
      if (triggered && !clickSuppressed) {
        clickSuppressed = true
        onSuppressNextClick?.()
      }
      activePointerId = null
      startPoint = null
      triggered = false
    },
    shouldSuppressTouchMove: () => triggered,
    shouldSuppressContextMenu: () => timer !== null || triggered,
    dispose() {
      clearTimer()
      activePointerId = null
      startPoint = null
      triggered = false
      clickSuppressed = false
    },
  }
}

export interface HoveredNodeState {
  id: string
  showDetails: boolean
  suppressDetails?: boolean
}

const NODE_BADGE_SELECTOR = '.extension-node-badge, .node-badge'

/** Returns true when an event target is inside a node badge that provides its own tooltip. */
export function isNodeBadgeTarget(target: EventTarget | null): boolean {
  return Boolean((target as Element | null)?.closest?.(NODE_BADGE_SELECTOR))
}

export interface HoveredEdgeState {
  id: string
  origin: EdgeHoverOrigin
  point: { x: number; y: number }
  clientPoint: { x: number; y: number }
  showDetails: boolean
  hideCursor: boolean
}

/** Builds normalized hover pop-up description items for a connection edge, stripping all line breaks. */
export function edgeHoverDescriptions(
  items: readonly { name?: string; description?: string }[],
): { name?: string; description: string }[] | undefined {
  const withDesc = items
    .map((item) => ({
      name: item.name?.replace(/\s*[\r\n]+\s*/g, ' ').trim() || undefined,
      description: item.description?.replace(/\s*[\r\n]+\s*/g, ' ').trim() ?? '',
    }))
    .filter((item) => item.description.length > 0)
  return withDesc.length > 0 ? withDesc : undefined
}

/** Returns true when a component's description pop-up should be shown. */
export function shouldShowComponentDescription(options: {
  nodeId: string
  hoveredNode: HoveredNodeState | null
  description?: string
}): boolean {
  return (
    options.hoveredNode?.id === options.nodeId &&
    options.hoveredNode.showDetails &&
    !options.hoveredNode.suppressDetails &&
    !!options.description?.trim()
  )
}

/** Creates the next hovered-node state on enter, keeping details visible once shown for the same node. */
export function enterNodeHover(
  curr: HoveredNodeState | null,
  nodeId: string,
  shiftKey: boolean,
  suppressDetails = false,
): HoveredNodeState {
  if (suppressDetails) {
    return { id: nodeId, showDetails: false, suppressDetails: true }
  }
  return {
    id: nodeId,
    showDetails: shiftKey || (curr?.id === nodeId && !curr.suppressDetails && curr.showDetails),
  }
}

/** Updates hovered-node state on pointer movement so badge tooltips suppress the component description pop-up. */
export function advanceNodeHoverOnMove(
  curr: HoveredNodeState | null,
  nodeId: string,
  shiftKey: boolean,
  suppressDetails: boolean,
): HoveredNodeState {
  if (suppressDetails) {
    if (curr && curr.id === nodeId && curr.suppressDetails && !curr.showDetails) return curr
    return { id: nodeId, showDetails: false, suppressDetails: true }
  }
  if (curr && curr.id === nodeId && !curr.suppressDetails && (curr.showDetails || !shiftKey)) {
    return curr
  }
  return enterNodeHover(curr, nodeId, shiftKey, false)
}

/** Creates the next hovered-edge state on enter, keeping details visible once shown for the same edge. */
export function enterEdgeHover(
  curr: HoveredEdgeState | null,
  next: {
    id: string
    origin: EdgeHoverOrigin
    point: { x: number; y: number }
    clientPoint: { x: number; y: number }
    shiftKey: boolean
  },
): HoveredEdgeState {
  return {
    id: next.id,
    origin: next.origin,
    point: next.point,
    clientPoint: next.clientPoint,
    showDetails: next.shiftKey || (curr?.id === next.id && curr.showDetails),
    hideCursor: next.shiftKey,
  }
}

/** Updates hovered-edge state on pointer movement, keeping the cursor hidden while Shift is held. */
export function advanceEdgeHoverOnMove(
  curr: HoveredEdgeState,
  move: { clientPoint: { x: number; y: number }; point: { x: number; y: number }; shiftKey: boolean },
): HoveredEdgeState {
  if (curr.showDetails) {
    if (move.shiftKey) {
      if (
        curr.hideCursor &&
        move.clientPoint.x === curr.clientPoint.x &&
        move.clientPoint.y === curr.clientPoint.y
      ) {
        return curr
      }
      return { ...curr, clientPoint: move.clientPoint, hideCursor: true }
    }
    if (
      curr.hideCursor &&
      (move.clientPoint.x !== curr.clientPoint.x || move.clientPoint.y !== curr.clientPoint.y)
    ) {
      return { ...curr, hideCursor: false }
    }
    return curr
  }
  return {
    ...curr,
    point: move.point,
    clientPoint: move.clientPoint,
    showDetails: move.shiftKey,
    hideCursor: move.shiftKey,
  }
}

/** Computes whether an edge is hovered (via its line or label) and whether its info box should be shown. */
export function resolveEdgeHoverState(options: {
  edgeId: string
  dimmed: boolean
  hoveredEdge: { id: string; showDetails: boolean } | null
  hasDetails?: boolean
}): { hovered: boolean; hoverDetails: boolean } {
  if (options.dimmed) return { hovered: false, hoverDetails: false }
  const isHovered = options.hoveredEdge?.id === options.edgeId
  return {
    hovered: isHovered,
    hoverDetails: isHovered && !!options.hoveredEdge?.showDetails && options.hasDetails !== false,
  }
}

/** Returns the pointer location to draw a copy of the edge label at when hovering a line outside the label's bounding box. */
export function resolveEdgeHoverPoint(options: {
  hoverDetails: boolean
  hoveredEdge: { origin: EdgeHoverOrigin; point: { x: number; y: number } } | null
  pointInLabelBox: boolean
}): { x: number; y: number } | undefined {
  if (!options.hoverDetails || !options.hoveredEdge) return undefined
  if (options.hoveredEdge.origin !== 'line' || options.pointInLabelBox) return undefined
  return options.hoveredEdge.point
}

/** Returns true when the mouse cursor should be hidden because it is positioned over the hovered edge label. */
export function shouldHideEdgeHoverCursor(options: {
  hoveredEdge: { origin: EdgeHoverOrigin; showDetails: boolean; hideCursor: boolean } | null
  hasRelocatedLabel: boolean
}): boolean {
  if (!options.hoveredEdge?.showDetails || !options.hoveredEdge.hideCursor) return false
  return options.hoveredEdge.origin === 'label' || options.hasRelocatedLabel
}

/** Computes the stroke and arrow color for a connection from its link, selection, and hover state. */
export function edgeStrokeColor({
  linkDirection,
  selected,
  hovered = false,
}: {
  linkDirection?: EdgeLinkDirection
  selected: boolean
  hovered?: boolean
}): string {
  if (linkDirection) return `var(--edge-${linkDirection})`
  if (selected) return 'var(--accent)'
  if (hovered) return 'var(--text)'
  return 'var(--edge)'
}

/** Computes the next panel selection after clicking a node, or undefined to leave it unchanged. */
export function selectionAfterNodeClick(
  clickedNode: { id: string; selected?: boolean },
  selection: Selection | null,
): Selection | null | undefined {
  if (clickedNode.selected) {
    return selection?.type === 'entity' && selection.id === clickedNode.id ? null : undefined
  }
  return { type: 'entity', id: clickedNode.id }
}

/**
 * Computes the multi-selection (component and group IDs) after clicking an entity: clicking a selected entity unselects
 * only it, a plain click replaces the selection, and a modifier click adds to it.
 * `panelEntityId` is a canvas entity selected only via the panel (e.g. navigation), kept when extending with a modifier click.
 */
export function multiSelectionAfterNodeClick(
  multiSelection: ReadonlySet<string>,
  clicked: { id: string; selected?: boolean },
  panelEntityId: string | undefined,
  multiSelect: boolean,
): ReadonlySet<string> {
  if (clicked.selected) {
    if (!multiSelection.has(clicked.id)) return multiSelection
    const next = new Set(multiSelection)
    next.delete(clicked.id)
    return next
  }
  if (!multiSelect) return new Set([clicked.id])
  const next = new Set(multiSelection)
  if (panelEntityId) next.add(panelEntityId)
  next.add(clicked.id)
  return next
}

/** Removes React Flow's node selection changes, returning the requested selected state per node ID. */
export function takeNodeSelectChanges<T extends { type: string; id?: string; selected?: boolean }>(changes: {
  [Symbol.iterator](): Iterator<T>
  remove(change: T): void
}): Map<string, boolean> {
  const selected = new Map<string, boolean>()
  for (const change of [...changes]) {
    if (change.type !== 'select') continue
    changes.remove(change)
    if (change.id !== undefined) selected.set(change.id, !!change.selected)
  }
  return selected
}

const nodeEntityId = (n: { id: string; type?: string; data?: { componentId?: string } | object }) =>
  n.type === 'component' && n.data && 'componentId' in n.data ? ((n.data as { componentId?: string }).componentId ?? n.id) : n.id

/**
 * Applies box-selection changes on top of `base`, the selection when the box started, so the box only adds to it.
 * An entity in the box is selected when any of its rendered nodes is.
 */
export function multiSelectionAfterBoxChanges(
  nodes: readonly { id: string; type?: string; data?: { componentId?: string } | object }[],
  base: ReadonlySet<string>,
  multiSelection: ReadonlySet<string>,
  changes: ReadonlyMap<string, boolean>,
): ReadonlySet<string> {
  const next = new Set(base)
  for (const n of nodes) {
    const id = nodeEntityId(n)
    if (changes.get(n.id) ?? multiSelection.has(id)) next.add(id)
  }
  return areSetsEqual(next, multiSelection) ? multiSelection : next
}

const areSetsEqual = (a: ReadonlySet<string>, b: ReadonlySet<string>) => a.size === b.size && [...a].every((x) => b.has(x))

/** Returns IDs of collapsed container nodes whose hidden contents include a selected component or group. */
export function collapsedContainersHoldingSelection(
  nodes: readonly { id: string; type?: string; data?: { collapsed?: boolean } | object }[],
  groups: Architecture['groups'],
  selectedIds: ReadonlySet<string>,
): Set<string> {
  const holding = new Set<string>()
  if (selectedIds.size === 0) return holding
  const holds = (groupId: string): boolean => {
    const g = groups[groupId]
    if (!g) return false
    return g.members.some((m) => selectedIds.has(m)) || g.children.some((c) => selectedIds.has(c) || holds(c))
  }
  for (const n of nodes) {
    if (n.type === 'container' && n.data && 'collapsed' in n.data && n.data.collapsed && holds(n.id)) holding.add(n.id)
  }
  return holding
}

/** Returns the highlight direction of an edge relative to selected nodes, or undefined when unrelated or itself selected. */
export function edgeLinkDirection(
  edge: { source: string; target: string },
  selectedNodeIds: ReadonlySet<string>,
  edgeSelected: boolean,
): EdgeLinkDirection | undefined {
  if (edgeSelected) return undefined
  if (selectedNodeIds.has(edge.source)) return 'outgoing'
  if (selectedNodeIds.has(edge.target)) return 'incoming'
  return undefined
}

/**
 * Resolves which endpoint node Option/Alt-clicking an edge should navigate to.
 * Jumps to the opposite endpoint when the current selection unambiguously identifies one side
 * (including via a selected ancestor group); otherwise falls back to the source endpoint.
 */
export function resolveOptionEdgeTargetNodeId(
  edge: { source: string; target: string },
  selectedNodeIds: ReadonlySet<string>,
  nodes: readonly { id: string; parentId?: string }[],
): string {
  if (selectedNodeIds.size === 0) return edge.source
  const parents = new Map<string, string | undefined>()
  for (const n of nodes) parents.set(n.id, n.parentId)
  const isSideSelected = (nodeId: string): boolean => {
    const seen = new Set<string>()
    for (let cur: string | undefined = nodeId; cur && !seen.has(cur); cur = parents.get(cur)) {
      if (selectedNodeIds.has(cur)) return true
      seen.add(cur)
    }
    return false
  }
  const sourceSelected = isSideSelected(edge.source)
  const targetSelected = isSideSelected(edge.target)
  return sourceSelected && !targetSelected ? edge.target : edge.source
}


export const DRAG_FIT_DEBOUNCE_MS = 20

/** Returns unique ancestor container IDs for the given node IDs, ordered deepest-first for bottom-up fitting. */
export function collectAncestorContainerIds(
  nodes: readonly Pick<FlowNode, 'id' | 'type' | 'parentId'>[],
  nodeIds: Iterable<string>,
): string[] {
  const byId = new Map(nodes.map((n) => [n.id, n]))
  const depthOf = (id: string): number => {
    let depth = 0
    const seen = new Set<string>()
    for (let cur = byId.get(id)?.parentId; cur && !seen.has(cur); cur = byId.get(cur)?.parentId) {
      seen.add(cur)
      depth++
    }
    return depth
  }
  const ancestors = new Set<string>()
  for (const startId of nodeIds) {
    const seen = new Set<string>([startId])
    for (let pid = byId.get(startId)?.parentId; pid && !seen.has(pid); pid = byId.get(pid)?.parentId) {
      seen.add(pid)
      const parent = byId.get(pid)
      if (parent?.type === 'container') ancestors.add(pid)
    }
  }
  return [...ancestors].sort((a, b) => depthOf(b) - depthOf(a))
}

/** Recomputes bounds for the given containers (deepest-first) to tightly fit their direct children with container padding. */
export function fitContainersInNodes(
  nodes: readonly FlowNode[],
  containerIds: readonly string[],
): { nodes: FlowNode[]; changed: boolean; shiftedChildIds: Set<string> } {
  if (containerIds.length === 0) {
    return { nodes: nodes as FlowNode[], changed: false, shiftedChildIds: new Set() }
  }
  const byId = new Map(nodes.map((n) => [n.id, n]))
  const depthOf = (id: string): number => {
    let depth = 0
    const seen = new Set<string>()
    for (let cur = byId.get(id)?.parentId; cur && !seen.has(cur); cur = byId.get(cur)?.parentId) {
      seen.add(cur)
      depth++
    }
    return depth
  }
  const orderedIds = [...new Set(containerIds)].sort((a, b) => depthOf(b) - depthOf(a))
  let current: FlowNode[] = nodes as FlowNode[]
  let changed = false
  const shiftedChildIds = new Set<string>()

  for (const id of orderedIds) {
    const container = current.find((n) => n.id === id)
    if (!container || container.type !== 'container') continue
    const kids = current
      .filter((n) => n.parentId === id)
      .map((n) => ({
        x: n.position.x,
        y: n.position.y,
        w: n.measured?.width ?? n.width ?? 0,
        h: n.measured?.height ?? n.height ?? 0,
      }))
    if (kids.length === 0) continue

    const minX = Math.min(...kids.map((k) => k.x))
    const minY = Math.min(...kids.map((k) => k.y))
    const maxX = Math.max(...kids.map((k) => k.x + k.w))
    const maxY = Math.max(...kids.map((k) => k.y + k.h))
    const dx = CONTAINER_PADDING.left - minX
    const width = maxX - minX + CONTAINER_PADDING.left + CONTAINER_PADDING.right
    const data = container.data as ContainerData
    const top = containerTopPadding(data.label, width, data.memberCount)
    const dy = top - minY
    const height = maxY - minY + top + CONTAINER_PADDING.bottom
    const currentWidth = container.measured?.width ?? container.width
    const currentHeight = container.measured?.height ?? container.height
    if (dx === 0 && dy === 0 && currentWidth === width && currentHeight === height) continue

    changed = true
    const shiftChildren = dx !== 0 || dy !== 0
    current = current.map((n) => {
      if (n.id === id) {
        return {
          ...n,
          position: { x: n.position.x - dx, y: n.position.y - dy },
          width,
          height,
          measured: undefined,
        }
      }
      if (shiftChildren && n.parentId === id) {
        shiftedChildIds.add(n.id)
        return { ...n, position: { x: n.position.x + dx, y: n.position.y + dy } }
      }
      return n
    })
  }

  return { nodes: current, changed, shiftedChildIds }
}

/** Debounces container bound recomputation during active drags and flushes any pending fit when the drag ends. */
export function createDragContainerFitController({
  onFit,
  delayMs = DRAG_FIT_DEBOUNCE_MS,
}: {
  onFit: (containerIds: string[]) => void
  delayMs?: number
}) {
  let timer: ReturnType<typeof setTimeout> | null = null
  const pending = new Set<string>()

  const clearTimer = () => {
    if (timer !== null) {
      clearTimeout(timer)
      timer = null
    }
  }

  const runPending = (): boolean => {
    if (pending.size === 0) return false
    const ids = [...pending]
    pending.clear()
    onFit(ids)
    return true
  }

  return {
    schedule(containerIds: readonly string[]) {
      if (containerIds.length === 0) return
      for (const id of containerIds) pending.add(id)
      clearTimer()
      timer = setTimeout(() => {
        timer = null
        runPending()
      }, delayMs)
    },
    flush(): boolean {
      clearTimer()
      return runPending()
    },
    cancel() {
      clearTimer()
      pending.clear()
    },
    dispose() {
      clearTimer()
      pending.clear()
    },
  }
}

/** Drops stale drag-stop positions for children shifted by a mid-drag container fit so releasing without moving never teleports them. */
export function reconcilePostFitDragChanges<N extends Node = FlowNode>(
  changes: {
    [Symbol.iterator](): Iterator<NodeChange<N>>
    remove(change: NodeChange<N>): void
    add(change: NodeChange<N>): void
  },
  shiftedChildIds: Set<string>,
  dragActive: boolean,
): void {
  if (shiftedChildIds.size === 0) return
  for (const change of [...changes]) {
    if (change.type !== 'position') continue
    if (change.dragging) {
      shiftedChildIds.delete(change.id)
    } else if (dragActive && change.dragging === false && shiftedChildIds.has(change.id)) {
      shiftedChildIds.delete(change.id)
      changes.remove(change)
      changes.add({ id: change.id, type: 'position', dragging: false })
    }
  }
}

/**
 * Computes the multi-selection for Cmd/Ctrl+A:
 * - If any containers are selected, selects all visible components that are direct or indirect children of those containers.
 * - Otherwise, if all visible components in the diagram are already selected, returns an empty set to deselect everything.
 * - Otherwise, selects all visible components in the diagram.
 * Containers themselves are unselected in all cases.
 */
export function componentsToSelectAll(
  nodes: readonly { id: string; type?: string; parentId?: string; hidden?: boolean; data?: { componentId?: string } | object }[],
  selectedIds: ReadonlySet<string>,
): Set<string> {
  const selectedContainers = new Set<string>()
  for (const n of nodes) {
    if (n.type === 'container' && !n.hidden && selectedIds.has(n.id)) selectedContainers.add(n.id)
  }

  let hasSelectedAncestor: ((parentId: string | undefined) => boolean) | null = null
  if (selectedContainers.size > 0) {
    const parentById = new Map<string, string | undefined>()
    for (const n of nodes) parentById.set(n.id, n.parentId)
    hasSelectedAncestor = (parentId) => {
      const seen = new Set<string>()
      for (let cur = parentId; cur && !seen.has(cur); cur = parentById.get(cur)) {
        if (selectedContainers.has(cur)) return true
        seen.add(cur)
      }
      return false
    }
  }

  const ids = new Set<string>()
  for (const n of nodes) {
    if (n.type === 'component' && !n.hidden && (hasSelectedAncestor ? hasSelectedAncestor(n.parentId) : true)) {
      ids.add(nodeEntityId(n))
    }
  }
  if (selectedContainers.size === 0 && ids.size > 0 && [...ids].every((id) => selectedIds.has(id))) {
    return new Set()
  }
  return ids
}

/** Returns alphabetically sorted display names of distinct visible selected components. */
export function getSelectedComponentNames(
  nodes: readonly {
    id: string
    type?: string
    hidden?: boolean
    selected?: boolean
    data?: { componentId?: string; label?: string } | object
  }[],
  selectedIds: ReadonlySet<string>,
): string[] {
  const byEntityId = new Map<string, string>()
  for (const n of nodes) {
    if (n.type !== 'component' || n.hidden) continue
    const data = n.data as { componentId?: string; label?: string } | undefined
    const entityId = data?.componentId ?? n.id
    if (selectedIds.has(entityId) || n.selected) {
      if (!byEntityId.has(entityId)) byEntityId.set(entityId, data?.label ?? entityId)
    }
  }
  return [...byEntityId.values()].sort(
    (a, b) => a.localeCompare(b, undefined, { sensitivity: 'base' }) || a.localeCompare(b),
  )
}

/** Counts distinct visible components currently selected (via React Flow or panel selection). */
export function countSelectedComponents(
  nodes: readonly { id: string; type?: string; hidden?: boolean; selected?: boolean; data?: { componentId?: string } | object }[],
  selectedIds: ReadonlySet<string>,
): number {
  const ids = new Set<string>()
  for (const n of nodes) {
    if (n.type !== 'component' || n.hidden) continue
    const componentId = n.data && 'componentId' in n.data ? (n.data as { componentId?: string }).componentId : undefined
    const entityId = componentId ?? n.id
    if (selectedIds.has(entityId) || n.selected) ids.add(entityId)
  }
  return ids.size
}

/**
 * Returns visible React Flow node IDs to frame when fitting the current selection:
 * selected components and containers (including collapsed containers holding a hidden selection),
 * plus both visible endpoint nodes of any selected connections.
 */
export function getFitViewSelectionNodeIds(
  nodes: readonly {
    id: string
    type?: string
    hidden?: boolean
    selected?: boolean
    data?: { componentId?: string } | object
  }[],
  edges: readonly {
    id?: string
    source: string
    target: string
    hidden?: boolean
    selected?: boolean
    data?: { connectionIds?: readonly string[] }
  }[],
  selectedIds: ReadonlySet<string>,
  selection: Selection | null = null,
  containersHoldingSelection: ReadonlySet<string> = new Set(),
): string[] {
  const visibleNodeIds = new Set<string>()
  const result = new Set<string>()
  for (const n of nodes) {
    if (n.hidden) continue
    visibleNodeIds.add(n.id)
    if (selectedIds.has(nodeEntityId(n)) || n.selected || containersHoldingSelection.has(n.id)) {
      result.add(n.id)
    }
  }
  for (const e of edges) {
    if (e.hidden) continue
    if (!(isEdgeSelected(e, selection) || e.selected)) continue
    if (visibleNodeIds.has(e.source)) result.add(e.source)
    if (visibleNodeIds.has(e.target)) result.add(e.target)
  }
  return [...result]
}

/** Computes selected React Flow node IDs and whether unrelated edges should be dimmed. */
export function getSelectedNodeState(
  nodes: readonly { id: string; type?: string; selected?: boolean; data?: { componentId?: string; collapsed?: boolean } }[],
  selectedIds: ReadonlySet<string>,
): { selectedNodeIds: Set<string>; dimUnrelatedEdges: boolean } {
  const selectedNodeIds = new Set<string>()
  let dimUnrelatedEdges = false
  for (const n of nodes) {
    const entityId = n.type === 'component' ? (n.data?.componentId ?? n.id) : n.id
    if (!(selectedIds.has(entityId) || n.selected)) continue
    selectedNodeIds.add(n.id)
    if (n.type === 'component' || (n.type === 'container' && n.data?.collapsed)) {
      dimUnrelatedEdges = true
    }
  }
  return { selectedNodeIds, dimUnrelatedEdges }
}

/** Returns true when an edge should be dimmed because component(s) are selected and the edge does not touch any of them. */
export function isEdgeDimmedBySelection(
  edge: { source: string; target: string },
  selectedNodeIds: ReadonlySet<string>,
  dimUnrelatedEdges: boolean,
  edgeSelected: boolean,
): boolean {
  return dimUnrelatedEdges && !edgeSelected && !selectedNodeIds.has(edge.source) && !selectedNodeIds.has(edge.target)
}

/** Resolves the active hovered leaf node (component or collapsed group) ID, returning null when the target is missing or an expanded group. */
export function resolveHoveredNodeId(options: {
  hoveredNodeId: string | null
  nodes: readonly { id: string; type?: string; data?: { collapsed?: boolean } | object }[]
}): string | null {
  if (!options.hoveredNodeId) return null
  const node = options.nodes.find((n) => n.id === options.hoveredNodeId)
  if (!node) return null
  if (node.type === 'container' && !(node.data && 'collapsed' in node.data && node.data.collapsed)) return null
  return node.id
}

/** Returns true when an edge should be dimmed because an expanded group is hovered and the edge does not touch it or its descendants. */
export function isEdgeDimmedByContainerHover(options: {
  containerHovered: boolean
  overHoveredContainer: boolean
  edgeSelected: boolean
  linkDirection?: EdgeLinkDirection
}): boolean {
  return options.containerHovered && !options.overHoveredContainer && !options.edgeSelected && !options.linkDirection
}

/** Returns true when `edge` carries a connection of `selection` (either a bundle or a single connection entity). */
export function isEdgeSelected(
  edge: { id?: string; data?: { connectionIds?: readonly string[] } },
  selection: Selection | null,
): boolean {
  if (!selection) return false
  const ids = selection.type === 'bundle' ? selection.connectionIds : [selection.id]
  return ids.some((id) => !!edge.data?.connectionIds?.includes(id))
}

/**
 * Returns node IDs directly connected to any selected node (excluding the selected nodes themselves),
 * plus both endpoint node IDs of any selected connection.
 */
export function getConnectedNodeIds(
  edges: readonly { id?: string; source: string; target: string; data?: { connectionIds?: readonly string[] } }[],
  selectedNodeIds: ReadonlySet<string>,
  selection: Selection | null = null,
): Set<string> {
  const connected = new Set<string>()
  for (const e of edges) {
    if (selectedNodeIds.has(e.source) && !selectedNodeIds.has(e.target)) connected.add(e.target)
    if (selectedNodeIds.has(e.target) && !selectedNodeIds.has(e.source)) connected.add(e.source)
    if (isEdgeSelected(e, selection)) {
      if (!selectedNodeIds.has(e.source)) connected.add(e.source)
      if (!selectedNodeIds.has(e.target)) connected.add(e.target)
    }
  }
  return connected
}

/** Returns true when a flow-space point falls within a node's axis-aligned bounding box. */
export function isPointInNodeRect(
  point: { x: number; y: number },
  rect: { x: number; y: number; width: number; height: number },
): boolean {
  return (
    point.x >= rect.x &&
    point.x <= rect.x + rect.width &&
    point.y >= rect.y &&
    point.y <= rect.y + rect.height
  )
}

/** Computes the render z-index for a node so connected nodes remain visible above active containers. */
export function computeNodeZIndex(
  node: { type?: string; zIndex?: number; data?: { collapsed?: boolean } | object },
  {
    selected,
    inActiveContainer,
    isActiveContainer,
    connected,
    hovered = false,
    showingDetails = false,
    depth = 0,
  }: {
    selected: boolean
    inActiveContainer: boolean
    isActiveContainer: boolean
    connected: boolean
    hovered?: boolean
    showingDetails?: boolean
    depth?: number
  },
): number | undefined {
  if (node.type === 'container') {
    const collapsed = !!node.data && 'collapsed' in node.data && !!node.data.collapsed
    if (hovered && collapsed) return HOVERED_NODE_Z
    if (selected && collapsed) return SELECTED_NODE_Z
    if (inActiveContainer && collapsed) return ACTIVE_CONTAINER_NODE_Z
    if (connected && collapsed) return CONNECTED_NODE_Z
    if (isActiveContainer) return inActiveContainer ? NESTED_CONTAINER_Z + Math.max(0, depth - 1) : SELECTED_CONTAINER_Z
    if (inActiveContainer) return NESTED_CONTAINER_Z + Math.max(0, depth - 1)
    return node.zIndex
  }
  // Keep a selected component and its outline below its attached connections while hovered,
  // unless its description pop-up is visible and must sit above connections and labels.
  if (selected && !showingDetails) return SELECTED_NODE_Z
  if (hovered || showingDetails) return HOVERED_NODE_Z
  if (inActiveContainer) return ACTIVE_CONTAINER_NODE_Z
  if (connected) return CONNECTED_NODE_Z
  return node.zIndex
}

/** Computes the render z-index for an edge so hovered, selected, and linked connections layer above other elements. */
export function computeEdgeZIndex({
  hovered = false,
  selected,
  linkDirection,
  overContainer,
  outsideHoveredContainer = false,
  dimmed = false,
}: {
  hovered?: boolean
  selected: boolean
  linkDirection?: EdgeLinkDirection
  overContainer: boolean
  outsideHoveredContainer?: boolean
  dimmed?: boolean
}): number {
  if (hovered) return HOVERED_EDGE_Z
  if (selected) return SELECTED_EDGE_Z
  if (linkDirection === 'incoming') return LINKED_INCOMING_EDGE_Z
  if (linkDirection === 'outgoing') return LINKED_EDGE_Z
  if (outsideHoveredContainer) return OUTSIDE_HOVERED_CONTAINER_EDGE_Z
  if (overContainer) return dimmed ? OUTSIDE_HOVERED_CONTAINER_EDGE_Z : OVER_CONTAINER_EDGE_Z
  return EDGE_Z
}

/** Computes the arrow marker size for a connection based on its selected and hovered state. */
export function edgeArrowSize({ selected, hovered = false }: { selected: boolean; hovered?: boolean }): number {
  return selected || hovered ? SELECTED_ARROW_SIZE : ARROW_SIZE
}

/** Maps plain F / Shift+F / L / R and Cmd/Ctrl+A key events to diagram actions. */
export function diagramShortcutAction(
  e: {
    key: string
    metaKey: boolean
    ctrlKey: boolean
    shiftKey: boolean
    altKey: boolean
    repeat?: boolean
  },
  isMac = isMacPlatform(),
): 'fullscreen' | 'fitView' | 'toggleLifecycleBadges' | 'rerunLayout' | 'selectAll' | null {
  if (e.repeat || e.altKey) return null
  const key = e.key.toLowerCase()
  if (key === 'a' && !e.shiftKey) {
    const primaryMod = isMac ? e.metaKey && !e.ctrlKey : e.ctrlKey && !e.metaKey
    return primaryMod ? 'selectAll' : null
  }
  if (e.metaKey || e.ctrlKey) return null
  if (key === 'f') return e.shiftKey ? 'fitView' : 'fullscreen'
  if (key === 'l' && !e.shiftKey) return 'toggleLifecycleBadges'
  if (key === 'r' && !e.shiftKey) return 'rerunLayout'
  return null
}

export function DiagramDocInfo({ document, flow }: { document?: DocumentMeta; flow?: Flow }) {
  if (flow) {
    return (
      <div className="diagram-doc-info">
        <div className="diagram-doc-name">{flow.name || flow.id}</div>
        {flow.description && <div className="diagram-doc-description">{flow.description}</div>}
      </div>
    )
  }
  if (!document) return null
  return (
    <div className="diagram-doc-info">
      <div className="diagram-doc-name">{document.name}</div>
      {document.lastReviewed && <div>Last reviewed: {document.lastReviewed}</div>}
    </div>
  )
}

export interface DiagramTopRightControlsProps {
  flow?: Flow
  stepIndex?: number
  onStep?: (index: number) => void
  onCloseFlow?: () => void
  showSidebarButton?: boolean
  canReopenSidebar?: boolean
  onReopenSidebar?: () => void
}

export function DiagramTopRightControls({
  flow,
  stepIndex = 0,
  onStep,
  onCloseFlow,
  showSidebarButton = false,
  canReopenSidebar = false,
  onReopenSidebar,
}: DiagramTopRightControlsProps) {
  const showFlowSteps = Boolean(flow && flow.steps.length > 0 && onStep)
  const showCloseFlow = Boolean(flow && onCloseFlow)
  if (!showFlowSteps && !showCloseFlow && !showSidebarButton) return null

  return (
    <div
      className="diagram-top-right"
      onClick={(e) => e.stopPropagation()}
      onDoubleClick={(e) => e.stopPropagation()}
      onPointerDown={(e) => e.stopPropagation()}
    >
      {showFlowSteps && flow && onStep && (
        <div className="diagram-flow-steps" role="group" aria-label="Flow step navigation">
          <button
            type="button"
            className="diagram-flow-step-btn"
            aria-label="Previous step"
            title="Previous step (←)"
            disabled={stepIndex <= 0}
            onClick={() => onStep(stepIndex - 1)}
          >
            <UiIcon name="chevron-left" size={16} />
          </button>
          <button
            type="button"
            className="diagram-flow-step-btn"
            aria-label="Next step"
            title="Next step (→)"
            disabled={stepIndex >= flow.steps.length - 1}
            onClick={() => onStep(stepIndex + 1)}
          >
            <UiIcon name="chevron-right" size={16} />
          </button>
        </div>
      )}
      {showCloseFlow && onCloseFlow && (
        <button
          type="button"
          className="diagram-close-flow icon-btn"
          onClick={onCloseFlow}
          title="Close flow (Esc)"
        >
          <UiIcon name="x" size={14} />
          Close flow
        </button>
      )}
      {showSidebarButton && (
        <button
          type="button"
          className="diagram-reopen-sidebar"
          onClick={onReopenSidebar}
          disabled={!canReopenSidebar}
          title={canReopenSidebar ? 'Show sidebar (S)' : 'Show sidebar (select an entity first)'}
          aria-label="Show sidebar"
        >
          <UiIcon name="panel-right-open" size={16} />
        </button>
      )}
    </div>
  )
}

export interface DiagramOverlaysMenuPanelProps {
  showGrid: boolean
  onToggleGrid: () => void
  showLifecycleBadges: boolean
  onToggleLifecycleBadges: () => void
  showConfidenceBadges: boolean
  onToggleConfidenceBadges: () => void
  showSidebar?: boolean
  onToggleSidebar?: () => void
  canCollapseAll: boolean
  onCollapseAll: () => void
  canExpandAll: boolean
  onExpandAll: () => void
  separateCrowdedConnections: boolean
  onToggleSeparateCrowdedConnections: () => void
  enableAnimations: boolean
  onToggleEnableAnimations: () => void
  connectorStyle: ConnectorStyle
  onConnectorStyleChange: (style: ConnectorStyle) => void
}

export function DiagramOverlaysMenuPanel({
  showGrid,
  onToggleGrid,
  showLifecycleBadges,
  onToggleLifecycleBadges,
  showConfidenceBadges,
  onToggleConfidenceBadges,
  showSidebar = true,
  onToggleSidebar,
  canCollapseAll,
  onCollapseAll,
  canExpandAll,
  onExpandAll,
  separateCrowdedConnections,
  onToggleSeparateCrowdedConnections,
  enableAnimations,
  onToggleEnableAnimations,
  connectorStyle,
  onConnectorStyleChange,
}: DiagramOverlaysMenuPanelProps) {
  return (
    <div className="controls-menu-panel" role="group" aria-label="Display options">
      <div className="controls-menu-section-label">Display</div>
      <label className="controls-menu-option" title="Toggle lifecycle badges (L)">
        <input type="checkbox" checked={showLifecycleBadges} onChange={onToggleLifecycleBadges} />
        <span>Lifecycle badges</span>
      </label>
      <label className="controls-menu-option">
        <input type="checkbox" checked={showConfidenceBadges} onChange={onToggleConfidenceBadges} />
        <span>Confidence badges</span>
      </label>
      {onToggleSidebar && (
        <label className="controls-menu-option" title="Toggle sidebar (S)">
          <input type="checkbox" checked={showSidebar} onChange={onToggleSidebar} />
          <span>Sidebar</span>
        </label>
      )}
      <label className="controls-menu-option">
        <input type="checkbox" checked={showGrid} onChange={onToggleGrid} />
        <span>Grid</span>
      </label>
      <div className="controls-menu-divider" role="separator" />
      <div className="controls-menu-section-label">Groups</div>
      <button
        type="button"
        className="controls-menu-option"
        disabled={!canCollapseAll}
        onClick={onCollapseAll}
      >
        <UiIcon name="copy-minus" size={15} className="controls-menu-icon" />
        <span>Collapse all</span>
      </button>
      <button
        type="button"
        className="controls-menu-option"
        disabled={!canExpandAll}
        onClick={onExpandAll}
      >
        <UiIcon name="copy-plus" size={15} className="controls-menu-icon" />
        <span>Expand all</span>
      </button>
      <div className="controls-menu-divider" role="separator" />
      <div className="controls-menu-section-label">Connectors</div>
      <label className="controls-menu-option">
        <input
          type="checkbox"
          checked={separateCrowdedConnections}
          onChange={onToggleSeparateCrowdedConnections}
        />
        <span>Separate crowded connections</span>
      </label>
      <label className="controls-menu-option">
        <input
          type="checkbox"
          checked={enableAnimations}
          onChange={onToggleEnableAnimations}
        />
        <span>Enable animations</span>
      </label>
      {CONNECTOR_STYLES.map((style) => (
        <label key={style} className="controls-menu-option">
          <input
            type="radio"
            name="argus-connector-style"
            value={style}
            checked={connectorStyle === style}
            onChange={() => onConnectorStyleChange(style)}
          />
          <svg className="controls-connector-icon" viewBox="0 0 24 12" width="24" height="12" aria-hidden="true">
            {style === 'straight' && <path d="M2 10 L22 2" />}
            {style === 'sinusoid' && <path d="M2 10 C12 10 12 2 22 2" />}
          </svg>
          <span>{CONNECTOR_STYLE_LABELS[style]}</span>
        </label>
      ))}
    </div>
  )
}

export function Diagram({
  arch,
  extensionSnapshot,
  perspectiveId,
  collapsed,
  layout,
  spacing = DEFAULT_NODE_SPACING,
  onSpacingChange,
  selection,
  multiSelection,
  onMultiSelectionChange,
  focus,
  flow,
  stepIndex,
  onStep,
  onSelect,
  onCloseFlow,
  showSidebarButton = false,
  onReopenSidebar,
  onToggleSidebar,
  onRecordCommand,
  onCopy,
  historyHandleRef,
  showControls = true,
  toolbarInLayout = true,
  documentKey,
}: Props) {
  const { fitView, setViewport, getViewport, getInternalNode, getNodes, getNodesBounds, screenToFlowPosition } = useReactFlow()
  const store = useReactFlowStoreApi()
  // Dismiss React Flow's post-selection bounding box so it does not linger or block clicks on individual selected nodes.
  useEffect(
    () =>
      store.optionsStore.subscribe((s) => {
        if (s.nodesSelectionActive) store.optionsStore.setState({ nodesSelectionActive: false })
      }),
    [store],
  )
  const [nodes, setNodes, onNodesChange] = useNodesState<FlowNode>([])
  const [edges, setEdges, onEdgesChange] = useEdgesState<FlowEdge>([])
  const extensionBadgesByComponent = useMemo(() => {
    const badges = new Map<string, ExtensionBadge[]>()
    if (!extensionSnapshot) return badges
    for (const componentId of Object.keys(arch.components)) {
      const componentBadges = observationsForTarget(extensionSnapshot, {
        kind: 'component',
        id: componentId,
      }).flatMap((observation) => observation.badges)
      if (componentBadges.length > 0) badges.set(componentId, componentBadges)
    }
    return badges
  }, [arch.components, extensionSnapshot])
  useEffect(() => {
    setNodes((current) =>
      current.map((node) => {
        if (node.type !== 'component') return node
        const data = node.data as ComponentData
        const componentId = data.componentId ?? node.id
        const extensionBadges = extensionBadgesByComponent.get(componentId)
        return data.extensionBadges === extensionBadges ? node : { ...node, data: { ...data, extensionBadges } }
      }),
    )
  }, [extensionBadgesByComponent, setNodes])
  const [animate, setAnimate] = useState(false)
  const [showGrid, setShowGrid] = useState(() => loadFlag(SHOW_GRID_KEY, true))
  const [showLifecycleBadges, setShowLifecycleBadges] = useState(true)
  const [showConfidenceBadges, setShowConfidenceBadges] = useState(false)
  const [connectorStyle, setConnectorStyle] = useState<ConnectorStyle>('straight')
  const [separateCrowdedConnections, setSeparateCrowdedConnections] = useState(() =>
    loadFlag(SEPARATE_CROWDED_CONNECTIONS_KEY, true),
  )
  const [enableAnimations, setEnableAnimations] = useState(() =>
    loadFlag(ENABLE_ANIMATIONS_KEY, true),
  )
  const [overlaysMenuOpen, setOverlaysMenuOpen] = useState(false)
  const overlaysMenuRef = useRef<HTMLDivElement>(null)
  const [pngState, setPngState] = useState<'idle' | 'copying' | 'copied'>('idle')
  const [sliderSpacing, setSliderSpacing] = useState(spacing)
  const spacingDebounceRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const pendingSpacingRef = useRef<number | null>(null)

  useEffect(() => {
    setSliderSpacing(spacing)
  }, [spacing])

  useEffect(
    () => () => {
      if (spacingDebounceRef.current) clearTimeout(spacingDebounceRef.current)
    },
    [],
  )

  const commitSpacing = useCallback(
    (value: number) => {
      if (spacingDebounceRef.current) {
        clearTimeout(spacingDebounceRef.current)
        spacingDebounceRef.current = null
      }
      pendingSpacingRef.current = null
      const next = clampNodeSpacing(value)
      setSliderSpacing(next)
      if (next !== spacing) onSpacingChange?.(next)
    },
    [spacing, onSpacingChange],
  )

  const scheduleSpacing = useCallback(
    (value: number) => {
      const next = clampNodeSpacing(value)
      setSliderSpacing(next)
      pendingSpacingRef.current = next
      if (spacingDebounceRef.current) clearTimeout(spacingDebounceRef.current)
      spacingDebounceRef.current = setTimeout(() => {
        spacingDebounceRef.current = null
        const pending = pendingSpacingRef.current
        pendingSpacingRef.current = null
        if (pending !== null && pending !== spacing) onSpacingChange?.(pending)
      }, 120)
    },
    [spacing, onSpacingChange],
  )

  const flushSpacing = useCallback(() => {
    if (pendingSpacingRef.current !== null) commitSpacing(pendingSpacingRef.current)
  }, [commitSpacing])
  const toggleGrid = () => {
    const next = !showGrid
    saveFlag(SHOW_GRID_KEY, next)
    setShowGrid(next)
  }
  const toggleLifecycleBadges = useCallback(() => {
    setShowLifecycleBadges((prev) => !prev)
  }, [])
  const toggleConfidenceBadges = () => {
    setShowConfidenceBadges((prev) => !prev)
  }
  const toggleSeparateCrowdedConnections = () => {
    const next = !separateCrowdedConnections
    saveFlag(SEPARATE_CROWDED_CONNECTIONS_KEY, next)
    setSeparateCrowdedConnections(next)
  }
  const toggleEnableAnimations = () => {
    const next = !enableAnimations
    saveFlag(ENABLE_ANIMATIONS_KEY, next)
    setEnableAnimations(next)
  }
  useEffect(() => {
    if (!showControls) setOverlaysMenuOpen(false)
  }, [showControls])
  useEffect(() => {
    if (!overlaysMenuOpen || !showControls) return
    const onPointerDown = (e: PointerEvent) => {
      if (overlaysMenuRef.current && !overlaysMenuRef.current.contains(e.target as HTMLElement)) {
        setOverlaysMenuOpen(false)
      }
    }
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopImmediatePropagation()
        setOverlaysMenuOpen(false)
      }
    }
    document.addEventListener('pointerdown', onPointerDown)
    window.addEventListener('keydown', onKeyDown, true)
    return () => {
      document.removeEventListener('pointerdown', onPointerDown)
      window.removeEventListener('keydown', onKeyDown, true)
    }
  }, [overlaysMenuOpen])

  useEffect(() => {
    const el = diagramRef.current
    if (!el) return
    return attachViewportGestures(el, { getViewport, setViewport })
  }, [getViewport, setViewport])

  const graph = useMemo(() => projectGraph(arch, collapsed, perspectiveId), [arch, collapsed, perspectiveId])
  const { collapseAllGroups, expandAllGroups } = useActions()
  const collapsibleIds = useMemo(() => collapsibleGroupIds(arch, perspectiveId), [arch, perspectiveId])
  const canCollapseAll = collapsibleIds.some((id) => !collapsed.has(id))
  const canExpandAll = collapsibleIds.some((id) => collapsed.has(id))
  const [rerunKey, setRerunKey] = useState(0)

  const fitAllNext = useRef(true)
  const layoutPending = useRef(false)
  const layoutCacheRef = useRef<LayoutCache | null>(null)
  layoutCacheRef.current ??= createLayoutCache()
  const collapseGeometryCacheRef = useRef<CollapseGeometryCache | null>(null)
  collapseGeometryCacheRef.current ??= new Map()
  const focusRef = useRef<FocusRequest | null>(null)
  const runId = useRef(0)
  const nodesRef = useRef<FlowNode[]>([])
  nodesRef.current = nodes
  const edgesRef = useRef<FlowEdge[]>([])
  edgesRef.current = edges
  const animateTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const dragActiveRef = useRef(false)
  // The multi-selection when the active box selection started; null when no box selection is active.
  const boxSelectionBaseRef = useRef<ReadonlySet<string> | null>(null)
  const multiSelectionRef = useRef(multiSelection)
  multiSelectionRef.current = multiSelection
  const dragBeforeRef = useRef<NodeGeometryMap | null>(null)
  const dragLabelRef = useRef('Move')
  const [dragStopTick, setDragStopTick] = useState(0)
  const fitShiftedDuringDragRef = useRef<Set<string>>(new Set())
  const dragFitRef = useRef<ReturnType<typeof createDragContainerFitController> | null>(null)
  const prevRun = useRef<{
    arch: unknown
    perspectiveId?: string
    layout: LayoutKind
    collapsed: ReadonlySet<string>
    flow?: Flow
    rerunKey: number
    spacing: number
  } | null>(null)

  const fitContainersDuringDrag = useCallback(
    (containerIds: readonly string[]) => {
      if (containerIds.length === 0) return
      setNodes((all) => {
        const res = fitContainersInNodes(all, containerIds)
        if (!res.changed) return all
        if (dragActiveRef.current) {
          for (const id of res.shiftedChildIds) fitShiftedDuringDragRef.current.add(id)
        }
        return res.nodes
      })
    },
    [setNodes],
  )

  useEffect(() => {
    const controller = createDragContainerFitController({ onFit: fitContainersDuringDrag })
    dragFitRef.current = controller
    return () => {
      controller.dispose()
      dragFitRef.current = null
    }
  }, [fitContainersDuringDrag])

  const finishActiveDrag = useCallback((): CanvasGeometryCommand | null => {
    if (!dragActiveRef.current) return null
    const before = dragBeforeRef.current
    const label = dragLabelRef.current
    dragActiveRef.current = false
    dragBeforeRef.current = null
    dragFitRef.current?.cancel()
    fullscreenRecenterRef.current?.cancel()
    fitShiftedDuringDragRef.current.clear()
    // End d3-drag immediately (e.g. during macOS three-finger-drag release delay) so a delayed OS mouseup cannot re-apply the drag.
    // Dispatch on a DOM Node (not window) so XYDrag's `domNode.contains(event.target)` succeeds as the event bubbles to window.
    ;(diagramRef.current ?? document.body).dispatchEvent(
      new MouseEvent('mouseup', { bubbles: true, cancelable: true, view: window }),
    )
    if (!before) return null
    const diff = diffNodeGeometry(before, captureNodeGeometry(nodesRef.current))
    if (!diff) return null
    return {
      type: 'canvas-geometry',
      scope: 'canvas',
      label,
      before: diff.before,
      after: diff.after,
    }
  }, [])

  const rerunLayout = useCallback(() => {
    const finished = finishActiveDrag()
    if (finished) onRecordCommand?.(finished)
    setRerunKey((k) => k + 1)
  }, [finishActiveDrag, onRecordCommand])

  useEffect(() => {
    if (!historyHandleRef) return
    historyHandleRef.current = {
      applyGeometry: (geometry) => {
        if (animateTimerRef.current) {
          clearTimeout(animateTimerRef.current)
          animateTimerRef.current = null
        }
        setAnimate(false)
        setNodes((all) => applyNodeGeometry(all, geometry))
      },
      restoreEdges: (restored) => {
        setEdges((all) => {
          const existing = new Set(all.map((e) => e.id))
          const missing = (restored as readonly FlowEdge[]).filter((e) => !existing.has(e.id))
          return missing.length > 0 ? [...all, ...missing] : all
        })
      },
      removeEdges: (edgeIds) => {
        const ids = new Set(edgeIds)
        setEdges((all) => {
          const next = all.filter((e) => !ids.has(e.id))
          return next.length === all.length ? all : next
        })
      },
      restoreNodes: (restored) => {
        setNodes((all) => {
          const existing = new Set(all.map((n) => n.id))
          const missing = (restored as readonly FlowNode[]).filter((n) => !existing.has(n.id))
          if (missing.length === 0) return all
          const hasContainer = missing.some((n) => n.type === 'container')
          return hasContainer ? [...missing.filter((n) => n.type === 'container'), ...all, ...missing.filter((n) => n.type !== 'container')] : [...all, ...missing]
        })
      },
      removeNodes: (nodeIds) => {
        const ids = new Set(nodeIds)
        setNodes((all) => {
          const next = all.filter((n) => !ids.has(n.id))
          return next.length === all.length ? all : next
        })
      },
      isDragging: () => dragActiveRef.current,
      finishActiveDrag,
      rerunLayout,
    }
    return () => {
      historyHandleRef.current = null
    }
  }, [historyHandleRef, setNodes, setEdges, finishActiveDrag, rerunLayout])

  useEffect(() => {
    return () => {
      if (animateTimerRef.current) clearTimeout(animateTimerRef.current)
    }
  }, [])

  const handleNodesChange = useCallback(
    (changes: NodeChangeset<FlowNode>) => {
      // Selection lives in `multiSelection`; only box selection is taken from React Flow, clicks are handled in onNodeClick.
      const selectChanges = takeNodeSelectChanges(changes)
      if (boxSelectionBaseRef.current && selectChanges.size > 0) {
        const next = multiSelectionAfterBoxChanges(nodesRef.current, boxSelectionBaseRef.current, multiSelectionRef.current, selectChanges)
        if (next !== multiSelectionRef.current) {
          multiSelectionRef.current = next
          onMultiSelectionChange(next)
        }
      }
      reconcilePostFitDragChanges(changes, fitShiftedDuringDragRef.current, dragActiveRef.current)
      if (onRecordCommand && !changes.isEmpty()) {
        const removedIds = new Set<string>()
        for (const c of changes) {
          if (c.type === 'remove') removedIds.add(c.id)
        }
        if (removedIds.size > 0) {
          const removed = nodesRef.current.filter((n) => removedIds.has(n.id))
          if (removed.length > 0) {
            const firstLabel = (removed[0].data as ComponentData | ContainerData).label
            onRecordCommand({
              type: 'canvas-node-remove',
              scope: 'canvas',
              label: removed.length === 1 ? `Delete ${firstLabel}` : `Delete ${removed.length} items`,
              nodes: removed,
            })
          }
        }
      }
      if (!changes.isEmpty()) onNodesChange(changes)
    },
    [onNodesChange, onRecordCommand, onMultiSelectionChange],
  )

  const handleEdgesChange = useCallback(
    (changes: EdgeChangeset<FlowEdge>) => {
      // Edge selection is owned by `selection`; strip React Flow's internal select changes so stale `e.selected` cannot leak into fit-view.
      takeNodeSelectChanges(changes)
      if (onRecordCommand && !changes.isEmpty()) {
        const removedIds = new Set<string>()
        for (const c of changes) {
          if (c.type === 'remove') removedIds.add(c.id)
        }
        if (removedIds.size > 0) {
          const removed = edgesRef.current.filter((e) => removedIds.has(e.id))
          if (removed.length > 0) {
            onRecordCommand({
              type: 'canvas-edge-remove',
              scope: 'canvas',
              label: removed.length === 1 ? 'Delete connection' : `Delete ${removed.length} connections`,
              edges: removed,
            })
          }
        }
      }
      if (!changes.isEmpty()) onEdgesChange(changes)
    },
    [onEdgesChange, onRecordCommand],
  )

  useEffect(() => {
    if (dragStopTick === 0) return
    const before = dragBeforeRef.current
    dragBeforeRef.current = null
    if (!before || !onRecordCommand) return
    const diff = diffNodeGeometry(before, captureNodeGeometry(nodesRef.current))
    if (diff) {
      onRecordCommand({
        type: 'canvas-geometry',
        scope: 'canvas',
        label: dragLabelRef.current,
        before: diff.before,
        after: diff.after,
      })
    }
  }, [dragStopTick, onRecordCommand])

  useEffect(() => {
    fitAllNext.current = true
  }, [documentKey ?? arch, flow, layout, perspectiveId])

  const isFullyVisible = useCallback(
    (id: string, margin: number) => {
      const node = getInternalNode(id)
      if (!node) return false
      const { x, y, zoom } = getViewport()
      const { width, height } = store.viewportStore.getState()
      const { x: nx, y: ny } = node.internals.positionAbsolute
      const left = nx * zoom + x
      const top = ny * zoom + y
      const right = left + (node.measured.width ?? 0) * zoom
      const bottom = top + (node.measured.height ?? 0) * zoom
      return left >= margin && top >= margin && right <= width - margin && bottom <= height - margin
    },
    [getInternalNode, getViewport, store],
  )

  const focusFrameIdRef = useRef(0)

  const captureDiagramBounds = useCallback(
    (nodeIds?: readonly string[]) => {
      const targetIds = nodeIds && nodeIds.length > 0 ? new Set(nodeIds) : null
      const visible = getNodes().filter((n) => !n.hidden && (!targetIds || targetIds.has(n.id)))
      if (visible.length === 0) return undefined
      const bounds = getNodesBounds(visible)
      return bounds.width > 0 && bounds.height > 0 ? bounds : undefined
    },
    [getNodes, getNodesBounds],
  )

  const fitDiagram = useCallback(
    (
      duration: number,
      fallbackBounds?: { x: number; y: number; width: number; height: number },
      nodeIds?: readonly string[],
    ) => {
      const targetIds = nodeIds && nodeIds.length > 0 ? nodeIds : undefined
      const bounds = captureDiagramBounds(targetIds) ?? fallbackBounds
      const vs = store.viewportStore.getState()
      const size =
        vs.width > 0 && vs.height > 0 ? vs : diagramRef.current?.getBoundingClientRect()
      const maxZoom = selectionFitMaxZoom(targetIds?.length ?? 0, size?.width ?? Number.POSITIVE_INFINITY)
      if (bounds && size && size.width > 0 && size.height > 0) {
        const viewportSize = { width: size.width, height: size.height }
        const desired = viewportFittingBounds(bounds, viewportSize, { maxZoom })
        if (targetIds) {
          const diagramBounds = captureDiagramBounds()
          const next = diagramBounds
            ? constrainViewportToDiagram(
                desired,
                diagramBounds,
                viewportSize,
                SELECTION_FIT_BOUNDARY_PADDING_PX,
              )
            : desired
          void setViewport(next, { duration })
          return
        }
        // Use viewportFittingBounds directly so initial fit matches resize/fullscreen recentering
        // (React Flow's fitView floors numeric pixel padding).
        void setViewport(desired, { duration })
        return
      }
      void fitView({
        ...(targetIds ? { nodes: targetIds.map((id) => ({ id })) } : {}),
        duration,
        padding: FIT_PADDING_MIN_PX,
        maxZoom,
      })
    },
    [captureDiagramBounds, fitView, setViewport, store],
  )

  const applyFocus = useCallback(
    (req: FocusRequest) => {
      fullscreenRecenterRef.current?.cancel()
      savedFullscreenViewRef.current = null
      focusFrameIdRef.current++
      if (req.fit && req.ids.length > 0) {
        fitDiagram(300, undefined, req.ids)
        return
      }
      const targetNodes = req.ids.map((id) => getInternalNode(id)).filter((n): n is NonNullable<typeof n> => n != null)
      const { x, y, zoom } = getViewport()
      const { width, height } = store.viewportStore.getState()
      const bounds = targetNodes.length > 0 ? getNodesBounds(targetNodes) : null
      // Keep the same boundary padding a selection fit leaves, so a focused entity never sits against the viewport edge.
      const margin = bounds ? focusMarginPx({ width: bounds.width * zoom, height: bounds.height * zoom }, { width, height }) : 0
      if (req.onlyIfHidden && req.ids.every((id) => isFullyVisible(id, margin))) return
      if (bounds) {
        if (req.zoomToReadable) {
          if (width > 0 && height > 0 && bounds.width > 0 && bounds.height > 0) {
            const next = computeReadableFocusViewport(bounds, { width, height }, zoom)
            void setViewport(next, { duration: 500 })
            return
          }
        } else {
          const bw = bounds.width * zoom
          const bh = bounds.height * zoom
          if (bw + margin * 2 <= width && bh + margin * 2 <= height) {
            const pan = viewportPannedToKeepInView(bounds, { x, y, zoom }, { width, height }, margin)
            if (pan) void setViewport(pan, { duration: 500 })
            return
          }
          if (width > 0 && height > 0 && bounds.width > 0 && bounds.height > 0) {
            const next = computeReadableFocusViewport(bounds, { width, height }, zoom, { readableMaxZoom: zoom })
            void setViewport(next, { duration: 500 })
            return
          }
        }
      }
      void fitView({
        nodes: req.ids.map((id) => ({ id })),
        duration: 500,
        maxZoom: req.zoomToReadable ? READABLE_FOCUS_MAX_ZOOM : getViewport().zoom,
        padding: `${FOCUS_PADDING}px`,
      })
    },
    [fitDiagram, fitView, setViewport, getViewport, getInternalNode, getNodesBounds, store, isFullyVisible],
  )

  // Wait two frames so layout and React Flow's ResizeObserver reflect the newly opened sidebar width.
  const focusAfterResize = useCallback(
    (req: FocusRequest) => {
      const token = ++focusFrameIdRef.current
      requestAnimationFrame(() =>
        requestAnimationFrame(() => {
          if (focusFrameIdRef.current === token) applyFocus(req)
        }),
      )
    },
    [applyFocus],
  )

  useEffect(() => {
    const id = ++runId.current
    const prev = prevRun.current
    prevRun.current = { arch, perspectiveId, layout, collapsed, flow, rerunKey, spacing }
    const animateTransition = shouldAnimateLayoutTransition(prev, { arch, perspectiveId })
    dragActiveRef.current = false
    dragBeforeRef.current = null
    dragFitRef.current?.cancel()
    fullscreenRecenterRef.current?.cancel()
    fitShiftedDuringDragRef.current.clear()
    const isRerun =
      !!prev &&
      prev.arch === arch &&
      prev.perspectiveId === perspectiveId &&
      prev.layout === layout &&
      prev.collapsed === collapsed &&
      prev.flow === flow &&
      prev.spacing === spacing &&
      prev.rerunKey !== rerunKey
    const isSpacingChange =
      !!prev &&
      prev.arch === arch &&
      prev.perspectiveId === perspectiveId &&
      prev.layout === layout &&
      prev.collapsed === collapsed &&
      prev.flow === flow &&
      prev.rerunKey === rerunKey &&
      prev.spacing !== spacing
    const rerunBefore = isRerun ? captureNodeGeometry(nodesRef.current) : null
    const spacingAnchorBefore = isSpacingChange ? computeAbsoluteBoxes(nodesRef.current) : null

    // Pure collapse/expand: keep exterior positions; never run a full-graph layout.
    const viewStable =
      !!prev &&
      prev.arch === arch &&
      prev.perspectiveId === perspectiveId &&
      prev.layout === layout &&
      prev.spacing === spacing &&
      prev.flow === flow
    const collapseKind = viewStable ? collapseExpandKind(prev.collapsed, collapsed) : 'mixed'
    const collapseCache = collapseGeometryCacheRef.current!
    layoutPending.current = true
    let layoutPromise: Promise<Map<string, Box>>
    if (collapseKind === 'collapse') {
      layoutPromise = Promise.resolve(
        boxesForCollapse({
          graphNodes: graph.nodes,
          prevNodes: nodesRef.current,
          newlyCollapsed: newlyCollapsedIds(prev!.collapsed, collapsed),
          cache: collapseCache,
        }),
      )
    } else if (collapseKind === 'expand') {
      layoutPromise = boxesForExpand({
        graph,
        prevNodes: nodesRef.current,
        newlyExpanded: newlyExpandedIds(prev!.collapsed, collapsed),
        cache: collapseCache,
        layout,
        spacing,
      })
    } else {
      collapseCache.clear()
      const cachedBoxes = layoutCacheRef.current!.get(graph, layout, spacing)
      layoutPromise = cachedBoxes
        ? Promise.resolve(cachedBoxes)
        : computeLayout(graph.nodes, graph.edges, layout, spacing).then((boxes) => {
            layoutCacheRef.current!.set(graph, layout, spacing, boxes)
            return boxes
          })
    }
    layoutPromise
      .then((boxes) => {
        if (id !== runId.current) return
        const prevNodesById = new Map(nodesRef.current.map((n) => [n.id, n]))
        const fNodes: FlowNode[] = graph.nodes.flatMap((n): FlowNode[] => {
          const box = boxes.get(n.id)
          if (!box) return []
          const base = {
            id: n.id,
            position: { x: box.x, y: box.y },
            width: box.width,
            height: box.height,
            parentId: n.parentId,
            expandParent: !!n.parentId,
          }
          const prevNode = prevNodesById.get(n.id)
          if (n.kind === 'group') {
            const c = arch.groups[n.id]
            const nextNode: FlowNode = {
              ...base,
              type: 'container',
              zIndex: 0,
              data: { label: displayName(c), collapsed: !!n.collapsed, memberCount: n.memberCount ?? 0, depth: n.depth },
            }
            if (isRerun) {
              const reused = reuseUnchangedRerunNode(prevNode, nextNode)
              if (reused === prevNode) return [reused]
            }
            const measured = preservedNodeMeasured(prevNode, nextNode)
            return [measured ? { ...nextNode, measured } : nextNode]
          }
          const c = arch.components[n.componentId ?? n.id]
          const nextNode: FlowNode = {
            ...base,
            type: 'component',
            zIndex: 10,
            data: {
              componentId: n.componentId,
              label: displayName(c),
              description: c.description,
              type: c.type,
              technology: c.technology.join(', '),
              lifecycle: c.lifecycle,
              confidence: c.confidence,
              extensionBadges: extensionBadgesByComponent.get(n.componentId ?? n.id),
            },
          }
          if (isRerun) {
            const reused = reuseUnchangedRerunNode(prevNode, nextNode)
            if (reused === prevNode) return [reused]
          }
          const measured = preservedNodeMeasured(prevNode, nextNode)
          return [measured ? { ...nextNode, measured } : nextNode]
        })
        const fEdges: FlowEdge[] = graph.edges.map((e) => {
          const steps = flow
            ? flow.steps.flatMap((st, i) => (e.connectionIds.includes(st.connection) ? [{ n: i + 1, st }] : []))
            : []
          const stepName = (x: (typeof steps)[number]) => x.st.name || arch.connections[x.st.connection]?.name || ''
          const stepDescription = (x: (typeof steps)[number]) => x.st.description || arch.connections[x.st.connection]?.description
          const flowLabel = steps.length === 1 ? stepName(steps[0]) : undefined
          const stepLifecycle = (x: (typeof steps)[number]) => arch.connections[x.st.connection]?.lifecycle
          const stepConfidence = (x: (typeof steps)[number]) => arch.connections[x.st.connection]?.confidence
          const hoverDescriptions = flow
            ? edgeHoverDescriptions(steps.map((x) => ({ name: stepName(x), description: stepDescription(x) })))
            : edgeHoverDescriptions(
                e.connectionIds.map((cid) => ({
                  name: arch.connections[cid]?.name,
                  description: arch.connections[cid]?.description,
                })),
              )
          return {
          id: e.id,
          source: e.source,
          target: e.target,
          type: 'floating',
          zIndex: EDGE_Z,
          markerEnd: { type: MarkerType.ArrowClosed, width: ARROW_SIZE, height: ARROW_SIZE, color: 'var(--edge)' },
          data: {
            inFlowView: !!flow,
            label: flow ? flowLabel : e.label,
            hoverDescriptions,
            step: steps.length === 1 ? String(steps[0].n) : undefined,
            stepItems:
              steps.length > 1
                ? steps.map((x) => ({
                    n: x.n,
                    name: stepName(x),
                    lifecycle: stepLifecycle(x),
                    confidence: stepConfidence(x),
                  }))
                : undefined,
            lifecycle: flow ? (steps.length === 1 ? stepLifecycle(steps[0]) : undefined) : e.lifecycle,
            confidence: flow ? (steps.length === 1 ? stepConfidence(steps[0]) : undefined) : e.confidence,
            interaction: e.interaction,
            connectionIds: e.connectionIds,
            hasReverse: e.hasReverse,
            bundled: e.connectionIds.length > 1,
          },
          }
        })
        const edgeByPair = new Map(fEdges.map((fe) => [`${fe.source}\0${fe.target}`, fe.data]))
        for (const fe of fEdges) {
          if (!fe.data?.hasReverse) continue
          const rev = edgeByPair.get(`${fe.target}\0${fe.source}`)
          if (rev) {
            fe.data.reverseLabel = {
              label: rev.label,
              step: rev.step,
              stepItems: rev.stepItems,
              lifecycle: rev.lifecycle,
              confidence: rev.confidence,
            }
          }
        }
        if (animateTimerRef.current) {
          clearTimeout(animateTimerRef.current)
          animateTimerRef.current = null
        }
        const nodesUnchanged = isRerun && areLayoutNodesUnchanged(nodesRef.current, fNodes)
        const edgesUnchanged =
          isRerun &&
          edgesRef.current.length === fEdges.length &&
          edgesRef.current.every((e, idx) => e.id === fEdges[idx].id)
        const shouldAnimate = animateTransition && !nodesUnchanged
        setAnimate(shouldAnimate)
        if (!nodesUnchanged) setNodes(fNodes)
        if (!edgesUnchanged) setEdges(fEdges)
        if (spacingAnchorBefore) {
          const anchored = viewportAnchoredAfterSpacing({
            prevBoxes: spacingAnchorBefore,
            nextBoxes: computeAbsoluteBoxes(fNodes),
            viewport: getViewport(),
            viewportSize: store.viewportStore.getState(),
          })
          if (anchored) {
            fullscreenRecenterRef.current?.cancel()
            savedFullscreenViewRef.current = null
            void setViewport(anchored, shouldAnimate ? { duration: 400 } : undefined)
          }
        }
        if (rerunBefore && onRecordCommand) {
          const diff = diffNodeGeometry(rerunBefore, captureNodeGeometry(fNodes))
          if (diff) {
            onRecordCommand({
              type: 'canvas-geometry',
              scope: 'canvas',
              label: 'Reset layout',
              before: diff.before,
              after: diff.after,
            })
          }
        }
        layoutPending.current = false
        setTimeout(() => {
          if (id !== runId.current) return
          const pendingFocus = focusRef.current
          focusRef.current = null
          if (pendingFocus?.zoomToReadable || pendingFocus?.fit) {
            fitAllNext.current = false
            applyFocus(pendingFocus)
          } else if (fitAllNext.current) {
            fitAllNext.current = false
            fitDiagram(500, boundsOfBoxes(computeAbsoluteBoxes(fNodes).values()))
          } else if (pendingFocus) {
            applyFocus(pendingFocus)
          }
        }, 60)
        if (shouldAnimate) {
          animateTimerRef.current = setTimeout(() => {
            animateTimerRef.current = null
            setAnimate(false)
          }, 700)
        }
      })
      .catch((err) => {
        console.error('Layout failed', err)
        layoutPending.current = false
      })
  }, [graph, layout, spacing, arch, perspectiveId, collapsed, flow, rerunKey, fitDiagram, applyFocus, setNodes, setEdges, onRecordCommand, getViewport, setViewport, store])

  useEffect(() => {
    if (!focus) return
    focusRef.current = focus
    if (!layoutPending.current) {
      if (focus.zoomToReadable || focus.fit) focusAfterResize(focus)
      else applyFocus(focus)
      focusRef.current = null
    }
  }, [focus, applyFocus, focusAfterResize])

  // Panel selection plus the multi-selection.
  const selectedIds = useMemo(() => {
    const ids = new Set(multiSelection)
    if (selection) ids.add(selection.type === 'entity' ? selection.id : selection.edgeId)
    return ids
  }, [selection, multiSelection])

  // A canvas entity selected via the panel; extending the selection (modifier click or box) keeps it.
  const panelEntityId =
    selection?.type === 'entity' && (selection.id in arch.components || selection.id in arch.groups) ? selection.id : undefined

  const containersHoldingSelection = useMemo(
    () => collapsedContainersHoldingSelection(nodes, arch.groups, selectedIds),
    [nodes, arch.groups, selectedIds],
  )

  const { selectedNodeIds, dimUnrelatedEdges } = useMemo(
    () => getSelectedNodeState(nodes, selectedIds),
    [nodes, selectedIds],
  )

  const selectedComponentNames = useMemo(
    () => getSelectedComponentNames(nodes, selectedIds),
    [nodes, selectedIds],
  )
  const selectedComponentCount = selectedComponentNames.length

  // A container is "active" when it is selected or contains a selected node (at any depth), including collapsed contents.
  const activeContainers = useMemo(() => {
    const parents = new Map(nodes.map((n) => [n.id, n.parentId]))
    const containers = new Set(nodes.filter((n) => n.type === 'container').map((n) => n.id))
    const active = new Set<string>()
    for (const n of nodes) {
      if (!selectedIds.has(nodeEntityId(n)) && !containersHoldingSelection.has(n.id)) continue
      for (let p: string | undefined = n.id; p; p = parents.get(p)) if (containers.has(p)) active.add(p)
    }
    return active
  }, [nodes, selectedIds, containersHoldingSelection])

  // Expanded groups that are directly selected (used to dim unrelated connections and lift connections touching their descendants).
  const selectedExpandedContainerIds = useMemo(() => {
    const selected = new Set<string>()
    for (const n of nodes) {
      if (n.type !== 'container') continue
      if (n.data && 'collapsed' in n.data && n.data.collapsed) continue
      if (selectedIds.has(nodeEntityId(n))) selected.add(n.id)
    }
    return selected
  }, [nodes, selectedIds])

  const connectedNodeIds = useMemo(
    () => getConnectedNodeIds(edges, selectedNodeIds, selection),
    [edges, selectedNodeIds, selection],
  )

  const [hoveredNode, setHoveredNode] = useState<HoveredNodeState | null>(null)
  const lastPointerTypeRef = useRef<string | null>(isCoarseNoHoverDevice() ? 'touch' : null)
  const [touchInputActive, setTouchInputActive] = useState<boolean>(() => isCoarseNoHoverDevice())
  const renderEdgesRef = useRef<FlowEdge[]>([])
  const screenToFlowPositionRef = useRef(screenToFlowPosition)
  screenToFlowPositionRef.current = screenToFlowPosition
  const clickSuppressCleanupRef = useRef<(() => void) | null>(null)
  const viewportMotionGuardRef = useRef<ReturnType<typeof createViewportMotionGuard> | null>(null)
  if (!viewportMotionGuardRef.current) {
    viewportMotionGuardRef.current = createViewportMotionGuard({
      onMotionStart: () => {
        setHoveredNode((curr) => (curr ? null : curr))
        setHoveredEdge((curr) => (curr ? null : curr))
      },
    })
  }
  useEffect(() => () => viewportMotionGuardRef.current?.dispose(), [])
  const longPressRef = useRef<ReturnType<typeof createLongPressController> | null>(null)
  if (!longPressRef.current) {
    longPressRef.current = createLongPressController({
      onTrigger: (target) => {
        if (target.kind === 'node') {
          setHoveredEdge(null)
          setHoveredNode({ id: target.id, showDetails: true })
          return
        }
        const point = screenToFlowPositionRef.current(target.clientPoint)
        setHoveredNode(null)
        setHoveredEdge({
          id: target.id,
          origin: target.origin,
          point,
          clientPoint: target.clientPoint,
          showDetails: true,
          hideCursor: false,
        })
      },
      onSuppressNextClick: () => {
        clickSuppressCleanupRef.current?.()
        const cleanup = () => {
          window.removeEventListener('click', suppressClick, true)
          window.clearTimeout(timer)
          if (clickSuppressCleanupRef.current === cleanup) clickSuppressCleanupRef.current = null
        }
        const suppressClick = (ev: MouseEvent) => {
          ev.preventDefault()
          ev.stopImmediatePropagation()
          cleanup()
        }
        const timer = window.setTimeout(cleanup, CLICK_SUPPRESS_TIMEOUT_MS)
        window.addEventListener('click', suppressClick, true)
        clickSuppressCleanupRef.current = cleanup
      },
    })
  }
  useEffect(() => {
    const updatePointerType = (ev: PointerEvent) => {
      if (ev.pointerType === 'touch') {
        lastPointerTypeRef.current = 'touch'
        setTouchInputActive(true)
      } else if (ev.pointerType === 'mouse') {
        lastPointerTypeRef.current = 'mouse'
        setTouchInputActive(false)
      }
    }
    const onWindowPointerDown = (ev: PointerEvent) => {
      updatePointerType(ev)
      if (ev.pointerType === 'touch') {
        // Dismiss any previously open pop-up on the next touch anywhere in the page.
        setHoveredNode(null)
        setHoveredEdge(null)
      }
    }
    const onWindowPointerEnd = (ev: PointerEvent) => {
      if (ev.pointerType === 'touch') {
        longPressRef.current?.end(ev.pointerId)
      }
    }
    window.addEventListener('pointerdown', onWindowPointerDown, true)
    window.addEventListener('pointermove', updatePointerType, true)
    window.addEventListener('pointerover', updatePointerType, true)
    window.addEventListener('pointerup', onWindowPointerEnd, true)
    window.addEventListener('pointercancel', onWindowPointerEnd, true)
    return () => {
      window.removeEventListener('pointerdown', onWindowPointerDown, true)
      window.removeEventListener('pointermove', updatePointerType, true)
      window.removeEventListener('pointerover', updatePointerType, true)
      window.removeEventListener('pointerup', onWindowPointerEnd, true)
      window.removeEventListener('pointercancel', onWindowPointerEnd, true)
      longPressRef.current?.dispose()
      clickSuppressCleanupRef.current?.()
    }
  }, [])
  useEffect(() => {
    const el = diagramRef.current
    if (!el) return
    const resolveTarget = (rawTarget: EventTarget | null, clientPoint: { x: number; y: number }): LongPressTarget | null => {
      const target = rawTarget as Element | null
      if (!target) return null
      if (target.closest('button, .react-flow__controls, .diagram-top-right, .diagram-spacing-control')) {
        return null
      }
      const edgeLabelsEl = target.closest('.edge-labels[data-edge-id]')
      if (edgeLabelsEl) {
        const edgeId = edgeLabelsEl.getAttribute('data-edge-id')
        const edge = edgeId ? renderEdgesRef.current.find((e) => e.id === edgeId) : undefined
        if (edge && !edge.data?.dimmed) {
          return { kind: 'edge', id: edge.id, origin: 'label', clientPoint }
        }
        return null
      }
      const nodeEl = target.closest('.react-flow__node[data-id]')
      if (nodeEl) {
        const nodeId = nodeEl.getAttribute('data-id')
        const node = nodeId ? nodesRef.current.find((n) => n.id === nodeId) : undefined
        if (node?.type === 'component' && (node.data as ComponentData).description?.trim()) {
          return { kind: 'node', id: node.id }
        }
        return null
      }
      const edgeEl = target.closest('.react-flow__edge[data-id]')
      if (edgeEl) {
        const edgeId = edgeEl.getAttribute('data-id')
        const edge = edgeId ? renderEdgesRef.current.find((e) => e.id === edgeId) : undefined
        if (edge && !edge.data?.dimmed) {
          return { kind: 'edge', id: edge.id, origin: 'line', clientPoint }
        }
      }
      return null
    }
    const onPointerDown = (ev: PointerEvent) => {
      if (ev.pointerType !== 'touch') return
      if (!ev.isPrimary) {
        longPressRef.current?.cancel()
        return
      }
      const clientPoint = { x: ev.clientX, y: ev.clientY }
      const target = resolveTarget(ev.target, clientPoint)
      if (!target) {
        longPressRef.current?.cancel()
        return
      }
      longPressRef.current?.start(ev.pointerId, clientPoint, target)
    }
    const onPointerMove = (ev: PointerEvent) => {
      if (ev.pointerType !== 'touch') return
      longPressRef.current?.move(ev.pointerId, { x: ev.clientX, y: ev.clientY })
    }
    const onTouchStart = (ev: TouchEvent) => {
      lastPointerTypeRef.current = 'touch'
      setTouchInputActive(true)
      if (ev.touches.length > 1) {
        longPressRef.current?.cancel()
      }
    }
    const onTouchMove = (ev: TouchEvent) => {
      if (ev.touches.length === 1 && longPressRef.current?.shouldSuppressTouchMove()) {
        ev.preventDefault()
        ev.stopPropagation()
      }
    }
    const onTouchEnd = (ev: TouchEvent) => {
      if (ev.touches.length === 0) {
        longPressRef.current?.end()
      }
    }
    const onContextMenu = (ev: Event) => {
      const target = ev.target as Element | null
      if (target?.closest('input, textarea, [contenteditable]')) return
      if (
        longPressRef.current?.shouldSuppressContextMenu() ||
        shouldSuppressMouseHover(lastPointerTypeRef.current)
      ) {
        ev.preventDefault()
        ev.stopPropagation()
      }
    }
    const onSelectStart = (ev: Event) => {
      if (shouldSuppressMouseHover(lastPointerTypeRef.current) || longPressRef.current?.shouldSuppressContextMenu()) {
        ev.preventDefault()
      }
    }
    el.addEventListener('pointerdown', onPointerDown, true)
    el.addEventListener('pointermove', onPointerMove, true)
    el.addEventListener('touchstart', onTouchStart, { capture: true, passive: true })
    el.addEventListener('touchmove', onTouchMove, { capture: true, passive: false })
    el.addEventListener('touchend', onTouchEnd, true)
    el.addEventListener('touchcancel', onTouchEnd, true)
    el.addEventListener('contextmenu', onContextMenu, true)
    el.addEventListener('selectstart', onSelectStart, true)
    return () => {
      el.removeEventListener('pointerdown', onPointerDown, true)
      el.removeEventListener('pointermove', onPointerMove, true)
      el.removeEventListener('touchstart', onTouchStart, true)
      el.removeEventListener('touchmove', onTouchMove, true)
      el.removeEventListener('touchend', onTouchEnd, true)
      el.removeEventListener('touchcancel', onTouchEnd, true)
      el.removeEventListener('contextmenu', onContextMenu, true)
      el.removeEventListener('selectstart', onSelectStart, true)
    }
  }, [])
  const [hoveredEdge, setHoveredEdge] = useState<HoveredEdgeState | null>(null)
  const nodeHoverTimerRef = useRef<ReturnType<typeof createHoverDetailsTimer> | null>(null)
  if (!nodeHoverTimerRef.current) nodeHoverTimerRef.current = createHoverDetailsTimer()
  const edgeHoverTimerRef = useRef<ReturnType<typeof createHoverDetailsTimer> | null>(null)
  if (!edgeHoverTimerRef.current) edgeHoverTimerRef.current = createHoverDetailsTimer()
  const hoveredNodeId = hoveredNode?.id ?? null
  const hoveredNodeShowDetails = hoveredNode?.showDetails ?? false
  const hoveredNodeSuppressDetails = !!hoveredNode?.suppressDetails
  useEffect(() => {
    const timer = nodeHoverTimerRef.current
    if (!timer) return
    if (!hoveredNodeId || hoveredNodeShowDetails || hoveredNodeSuppressDetails) {
      timer.cancel()
      return
    }
    timer.schedule(() => {
      setHoveredNode((curr) =>
        curr?.id === hoveredNodeId && !curr.suppressDetails ? { ...curr, showDetails: true } : curr,
      )
    })
    return () => timer.cancel()
  }, [hoveredNodeId, hoveredNodeShowDetails, hoveredNodeSuppressDetails])
  const hoveredEdgeId = hoveredEdge?.id ?? null
  const hoveredEdgeOrigin = hoveredEdge?.origin ?? null
  const hoveredEdgeShowDetails = hoveredEdge?.showDetails ?? false
  useEffect(() => {
    const timer = edgeHoverTimerRef.current
    if (!timer) return
    if (!hoveredEdgeId || !hoveredEdgeOrigin || hoveredEdgeShowDetails) {
      timer.cancel()
      return
    }
    timer.schedule(() => {
      setHoveredEdge((curr) =>
        curr && curr.id === hoveredEdgeId && curr.origin === hoveredEdgeOrigin
          ? { ...curr, showDetails: true, hideCursor: true }
          : curr,
      )
    })
    return () => timer.cancel()
  }, [hoveredEdgeId, hoveredEdgeOrigin, hoveredEdgeShowDetails])
  const needsShiftForNode = !!hoveredNode && !hoveredNode.showDetails && !hoveredNode.suppressDetails
  const needsShiftForEdge = !!hoveredEdge && !(hoveredEdge.showDetails && hoveredEdge.hideCursor)
  useEffect(() => {
    if (!needsShiftForNode && !needsShiftForEdge) return
    const onKeyDown = (ev: KeyboardEvent) => {
      if (ev.key !== 'Shift') return
      if (needsShiftForNode) {
        setHoveredNode((curr) =>
          curr && !curr.showDetails && !curr.suppressDetails ? { ...curr, showDetails: true } : curr,
        )
      }
      if (needsShiftForEdge) {
        setHoveredEdge((curr) =>
          curr && !(curr.showDetails && curr.hideCursor) ? { ...curr, showDetails: true, hideCursor: true } : curr,
        )
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [needsShiftForNode, needsShiftForEdge])
  const handleEdgeHover = useCallback(
    (
      id: string,
      hovered: boolean,
      origin: EdgeHoverOrigin,
      clientPoint?: { x: number; y: number },
      immediate = false,
    ) => {
      if (shouldSuppressMouseHover(lastPointerTypeRef.current, viewportMotionGuardRef.current?.isMoving())) return
      if (!hovered) {
        setHoveredEdge((curr) => (!curr || curr.id !== id || curr.origin !== origin ? curr : null))
        return
      }
      const cp = clientPoint ?? { x: 0, y: 0 }
      const point = clientPoint ? screenToFlowPosition(clientPoint) : { x: 0, y: 0 }
      setHoveredEdge((curr) => enterEdgeHover(curr, { id, origin, point, clientPoint: cp, shiftKey: immediate }))
    },
    [screenToFlowPosition],
  )
  const handleEdgeLabelHover = useCallback(
    (id: string, hovered: boolean, info?: EdgeLabelHoverInfo) => {
      if (!hovered || !info) {
        handleEdgeHover(id, false, 'label')
        return
      }
      handleEdgeHover(id, true, 'label', info.clientPoint, info.shiftKey)
    },
    [handleEdgeHover],
  )

  const resolvedHoveredNodeId = useMemo(
    () =>
      resolveHoveredNodeId({
        hoveredNodeId,
        nodes,
      }),
    [nodes, hoveredNodeId],
  )

  useEffect(() => {
    if (hoveredNodeId && !resolvedHoveredNodeId) setHoveredNode(null)
  }, [hoveredNodeId, resolvedHoveredNodeId])

  // Selected components, and components inside a selected container, are drawn above connection labels.
  // Nodes connected to a selected node or connection sit above active containers and unrelated connections so endpoints are never covered.
  // An active container sits above connections that do not touch it or its descendants, and below those that do.
  const renderNodes = useMemo(() => {
    const parents = new Map(nodes.map((n) => [n.id, n.parentId]))
    const inActiveContainer = (id: string) => {
      for (let p = parents.get(id); p; p = parents.get(p)) if (activeContainers.has(p)) return true
      return false
    }
    const depthOf = (id: string) => {
      let depth = 0
      for (let p = parents.get(id); p; p = parents.get(p)) depth++
      return depth
    }
    return nodes.map((n) => {
      const selected = selectedIds.has(nodeEntityId(n))
      const holdsSelection = containersHoldingSelection.has(n.id)
      const hovered = resolvedHoveredNodeId === n.id
      const showDescription =
        n.type === 'component' &&
        shouldShowComponentDescription({
          nodeId: n.id,
          hoveredNode,
          description: (n.data as ComponentData).description,
        })
      const zIndex = computeNodeZIndex(n, {
        selected: selected || holdsSelection,
        inActiveContainer: inActiveContainer(n.id),
        isActiveContainer: activeContainers.has(n.id),
        connected: connectedNodeIds.has(n.id),
        hovered,
        showingDetails: showDescription,
        depth: depthOf(n.id),
      })
      const data =
        n.type === 'component'
          ? (n.data as ComponentData).showLifecycleBadges !== showLifecycleBadges ||
            (n.data as ComponentData).showConfidenceBadges !== showConfidenceBadges ||
            Boolean((n.data as ComponentData).showDescription) !== showDescription
            ? { ...n.data, showLifecycleBadges, showConfidenceBadges, showDescription }
            : n.data
          : Boolean((n.data as ContainerData).holdsSelection) !== holdsSelection
            ? { ...n.data, holdsSelection }
            : n.data
      return !!n.selected === selected && n.zIndex === zIndex && data === n.data ? n : { ...n, selected, zIndex, data }
    })
  }, [nodes, selectedIds, containersHoldingSelection, activeContainers, connectedNodeIds, hoveredNode, resolvedHoveredNodeId, showLifecycleBadges, showConfidenceBadges])
  const routingNodeRects = useMemo(() => {
    const byId = new Map(nodes.map((n) => [n.id, n]))
    const absPos = new Map<string, { x: number; y: number }>()
    const resolvePos = (id: string): { x: number; y: number } => {
      const cached = absPos.get(id)
      if (cached) return cached
      const node = byId.get(id)
      if (!node) return { x: 0, y: 0 }
      const parent = node.parentId ? resolvePos(node.parentId) : { x: 0, y: 0 }
      const pos = { x: parent.x + node.position.x, y: parent.y + node.position.y }
      absPos.set(id, pos)
      return pos
    }
    const rects = new Map<string, RouteRect>()
    for (const n of nodes) {
      const internal = getInternalNode(n.id)
      const width = n.measured?.width ?? internal?.measured?.width ?? n.width ?? (typeof n.style?.width === 'number' ? n.style.width : 0)
      const height = n.measured?.height ?? internal?.measured?.height ?? n.height ?? (typeof n.style?.height === 'number' ? n.style.height : 0)
      const pos = resolvePos(n.id)
      rects.set(n.id, { cx: pos.x + width / 2, cy: pos.y + height / 2, hw: width / 2, hh: height / 2 })
    }
    return rects
  }, [nodes, getInternalNode])
  const connectionRoutes = useMemo(
    () => routeConnections(
      edges.map((edge) => ({ id: edge.id, source: edge.source, target: edge.target, hasReverse: edge.data?.hasReverse })),
      routingNodeRects,
      { separateCrowdedConnections },
    ),
    [edges, routingNodeRects, separateCrowdedConnections],
  )
  const reverseRoutes = useMemo(() => {
    const byPair = new Map(edges.map((edge) => [`${edge.source}\0${edge.target}`, edge.id]))
    const routes = new Map<string, ReturnType<typeof connectionRoutes.get>>()
    for (const edge of edges) {
      if (!edge.data?.hasReverse) continue
      const reverseId = byPair.get(`${edge.target}\0${edge.source}`)
      if (reverseId) routes.set(edge.id, connectionRoutes.get(reverseId))
    }
    return routes
  }, [edges, connectionRoutes])
  // Compute label path offsets independent of selection/hover/dimming so labels stay stable during interaction.
  const edgeLabelOffsets = useMemo(() => {
    const nameRects: Rect[] = []
    const cardRects: Rect[] = []
    const groupRects: GroupBoxRect[] = []
    const nodeParents = new Map<string, string | undefined>()
    for (const n of nodes) {
      nodeParents.set(n.id, n.parentId)
      if (n.hidden || (n.type !== 'component' && n.type !== 'container')) continue
      const rect = routingNodeRects.get(n.id)
      if (!rect) continue
      const { label, collapsed, memberCount } = n.data as Pick<ComponentData, 'label'> & Partial<ContainerData>
      if (n.type === 'component' || collapsed) cardRects.push(rect)
      else groupRects.push({ id: n.id, rect })
      const name = nodeNameRect({
        kind: n.type,
        label,
        x: rect.cx - rect.hw,
        y: rect.cy - rect.hh,
        width: rect.hw * 2,
        height: rect.hh * 2,
        collapsed,
        memberCount,
      })
      if (name) nameRects.push(name)
    }
    const routedEdges = edges.map((edge) => ({
      ...edge,
      data: edge.data
        ? { ...edge.data, route: connectionRoutes.get(edge.id), reverseRoute: reverseRoutes.get(edge.id) }
        : edge.data,
    }))
    return computeEdgeLabelOffsets(routedEdges, routingNodeRects, {
      connectorStyle,
      showLifecycleBadges,
      showConfidenceBadges,
      nameRects,
      cardRects,
      groupRects,
      nodeParents,
    })
  }, [edges, nodes, connectorStyle, showLifecycleBadges, showConfidenceBadges, routingNodeRects, connectionRoutes, reverseRoutes])
  const [optionNavActive, setOptionNavActive] = useState(false)
  const pointerClientRef = useRef<{ x: number; y: number } | null>(null)
  const [optionCursorPos, setOptionCursorPos] = useState<{ x: number; y: number } | null>(null)
  useEffect(() => {
    const sync = (e: KeyboardEvent) => {
      const active = isOptionEdgeNavigateEvent(e)
      setOptionNavActive(active)
      if (active && pointerClientRef.current) setOptionCursorPos(pointerClientRef.current)
    }
    const clear = () => setOptionNavActive(false)
    window.addEventListener('keydown', sync)
    window.addEventListener('keyup', sync)
    window.addEventListener('blur', clear)
    return () => {
      window.removeEventListener('keydown', sync)
      window.removeEventListener('keyup', sync)
      window.removeEventListener('blur', clear)
    }
  }, [])

  const renderEdges = useMemo(() => {
    const parents = new Map(nodes.map((n) => [n.id, n.parentId]))
    // True when the node is an active container, or sits inside one.
    const inActiveContainer = (id: string) => {
      for (let p: string | undefined = id; p; p = parents.get(p)) if (activeContainers.has(p)) return true
      return false
    }
    // True when the node is a directly selected expanded container, or sits inside one.
    const inSelectedContainer = (id: string) => {
      if (selectedExpandedContainerIds.size === 0) return false
      for (let p: string | undefined = id; p; p = parents.get(p)) if (selectedExpandedContainerIds.has(p)) return true
      return false
    }
    const containerFilterActive = selectedExpandedContainerIds.size > 0
    return edges.map((e) => {
      const selected = isEdgeSelected(e, selection)
      const attached = selectedNodeIds.has(e.source) || selectedNodeIds.has(e.target)
      // Outgoing connections use blue, incoming use teal; an explicitly selected connection uses --accent with a thicker stroke.
      const linkDirection = edgeLinkDirection(e, selectedNodeIds, selected)
      const overActive = inActiveContainer(e.source) || inActiveContainer(e.target)
      const overSelected = inSelectedContainer(e.source) || inSelectedContainer(e.target)
      const outsideHovered = isEdgeDimmedByContainerHover({
        containerHovered: containerFilterActive,
        overHoveredContainer: overSelected,
        edgeSelected: selected,
        linkDirection,
      })
      const dimmed =
        outsideHovered ||
        (!overSelected && isEdgeDimmedBySelection(e, selectedNodeIds, dimUnrelatedEdges, selected))
      const over = overSelected || overActive
      const labelT = edgeLabelOffsets.get(e.id)
      const route = connectionRoutes.get(e.id)
      const reverseRoute = reverseRoutes.get(e.id)
      const hasDescriptions = (e.data?.hoverDescriptions?.length ?? 0) > 0
      const hasNameFallback = !!(e.data?.label || (e.data?.stepItems && e.data.stepItems.length > 0))
      const hasDetails =
        !optionNavActive && (!flow || hasDescriptions || (hoveredEdge?.origin === 'line' && hasNameFallback))
      const { hovered, hoverDetails } = resolveEdgeHoverState({
        edgeId: e.id,
        dimmed,
        hoveredEdge,
        hasDetails,
      })
      const sNode = hoverDetails && hoveredEdge?.origin === 'line' ? getInternalNode(e.source) : undefined
      const tNode = hoverDetails && hoveredEdge?.origin === 'line' ? getInternalNode(e.target) : undefined
      const pointInLabelBox = !!(
        sNode &&
        tNode &&
        e.data &&
        hoveredEdge &&
        isPointInEdgeLabelBox(
          rectOf(sNode),
          rectOf(tNode),
          { ...e.data, connectorStyle, showLifecycleBadges, showConfidenceBadges, labelT, route, reverseRoute },
          hoveredEdge.point,
        )
      )
      const hoverPoint = resolveEdgeHoverPoint({ hoverDetails, hoveredEdge, pointInLabelBox })
      // The arrow is a React Flow marker with its own color and size, so it must follow the selection and hover state alongside the line.
      const size = edgeArrowSize({ selected, hovered })
      const color = edgeStrokeColor({ linkDirection, selected, hovered })
      const m = typeof e.markerEnd === 'object' ? e.markerEnd : undefined
      const activeStep =
        flow && selected && stepIndex !== undefined && e.data?.stepItems?.some((x) => x.n === stepIndex + 1)
          ? stepIndex + 1
          : undefined
      const zIndex = computeEdgeZIndex({ hovered, selected, linkDirection, overContainer: over, outsideHoveredContainer: outsideHovered, dimmed })
      if (e.zIndex === zIndex && !!e.selected === selected && !!e.data?.attached === attached && !!e.data?.dimmed === dimmed && e.data?.linkDirection === linkDirection && !!e.data?.overContainer === over && !!e.data?.outsideHoveredContainer === outsideHovered && !!e.data?.hovered === hovered && !!e.data?.hoverDetails === hoverDetails && e.data?.hoverPoint === hoverPoint && e.data?.activeStep === activeStep && e.data?.connectorStyle === connectorStyle && !!e.data?.showLifecycleBadges === showLifecycleBadges && !!e.data?.showConfidenceBadges === showConfidenceBadges && (e.data?.animationsEnabled ?? true) === enableAnimations && e.data?.labelT === labelT && e.data?.route === route && e.data?.reverseRoute === reverseRoute && m?.color === color && m.width === size && m.height === size) return e
      return {
        ...e,
        selected,
        zIndex,
        data: { ...e.data!, attached, dimmed, linkDirection, overContainer: over, outsideHoveredContainer: outsideHovered, hovered, hoverDetails, hoverPoint, activeStep, connectorStyle, showLifecycleBadges, showConfidenceBadges, animationsEnabled: enableAnimations, labelT, route, reverseRoute },
        markerEnd: { type: MarkerType.ArrowClosed, width: size, height: size, color },
      }
    })
  }, [edges, nodes, edgeLabelOffsets, connectionRoutes, reverseRoutes, selection, selectedNodeIds, dimUnrelatedEdges, activeContainers, selectedExpandedContainerIds, hoveredEdge, optionNavActive, flow, stepIndex, connectorStyle, showLifecycleBadges, showConfidenceBadges, enableAnimations, getInternalNode, getViewport, store])
  renderEdgesRef.current = renderEdges

  const [isNativeFullscreen, setIsNativeFullscreen] = useState(() => !!getFullscreenElement(document))
  const [isPseudoFullscreen, setIsPseudoFullscreen] = useState(false)
  const isFullscreen = isNativeFullscreen || isPseudoFullscreen
  // The visible diagram area (center, size, viewport). Saved on every move so it is still accurate if full screen is exited with Esc.
  const viewSnapshotRef = useRef<{
    center: { x: number; y: number }
    size: { width: number; height: number }
    viewport: Viewport
  } | null>(null)
  const savedFullscreenViewRef = useRef<{
    size: { width: number; height: number }
    viewport: Viewport
  } | null>(null)
  const fullscreenRecenterRef = useRef<ReturnType<typeof createFullscreenRecenterController> | null>(null)
  const captureViewSnapshot = useCallback(
    (viewport: Viewport = getViewport()) => {
      const { width, height } = store.viewportStore.getState()
      if (width <= 0 || height <= 0) return null
      return {
        center: viewportCenterInFlow(viewport, { width, height }),
        size: { width, height },
        viewport,
      }
    },
    [getViewport, store],
  )
  const beginFullscreenTransition = useCallback(
    (entering: boolean) => {
      const controller = fullscreenRecenterRef.current
      if (!controller) return
      const fitBounds = captureDiagramBounds()
      if (entering) {
        const snapshot = viewSnapshotRef.current ?? captureViewSnapshot()
        if (!snapshot) return
        savedFullscreenViewRef.current = { size: snapshot.size, viewport: snapshot.viewport }
        controller.onFullscreenChange(snapshot.center, {
          scaleFrom: { width: snapshot.size.width, height: snapshot.size.height, zoom: snapshot.viewport.zoom },
          fitBounds,
        })
        return
      }
      const saved = savedFullscreenViewRef.current
      savedFullscreenViewRef.current = null
      if (saved) {
        controller.onFullscreenChange(viewportCenterInFlow(saved.viewport, saved.size), {
          scaleFrom: { width: saved.size.width, height: saved.size.height, zoom: saved.viewport.zoom },
          restore: saved,
          fitBounds,
        })
        return
      }
      const snapshot = viewSnapshotRef.current ?? captureViewSnapshot()
      if (!snapshot) return
      controller.onFullscreenChange(snapshot.center, {
        scaleFrom: { width: snapshot.size.width, height: snapshot.size.height, zoom: snapshot.viewport.zoom },
        fitBounds,
      })
    },
    [captureDiagramBounds, captureViewSnapshot],
  )
  useEffect(() => {
    const controller = createFullscreenRecenterController({
      viewportStore: store.viewportStore,
      getViewport,
      setViewport,
      getResizeContext: () => {
        if (layoutPending.current || fitAllNext.current || dragActiveRef.current) return null
        return { fitBounds: captureDiagramBounds() }
      },
      getOuterSize: () => {
        const parent = diagramRef.current?.parentElement
        if (parent) {
          const rect = parent.getBoundingClientRect()
          return { width: rect.width, height: rect.height }
        }
        return { width: window.innerWidth, height: window.innerHeight }
      },
    })
    fullscreenRecenterRef.current = controller
    const onChange = () => {
      const active = !!getFullscreenElement(document)
      setIsNativeFullscreen(active)
      if (active) setIsPseudoFullscreen(false)
      beginFullscreenTransition(active)
    }
    document.addEventListener('fullscreenchange', onChange)
    document.addEventListener('webkitfullscreenchange', onChange)
    return () => {
      document.removeEventListener('fullscreenchange', onChange)
      document.removeEventListener('webkitfullscreenchange', onChange)
      controller.dispose()
      fullscreenRecenterRef.current = null
    }
  }, [beginFullscreenTransition, captureDiagramBounds, getViewport, setViewport, store])
  useEffect(() => {
    if (!isPseudoFullscreen) {
      delete document.documentElement.dataset.diagramFullscreen
      return
    }
    document.documentElement.dataset.diagramFullscreen = 'true'
    return () => {
      delete document.documentElement.dataset.diagramFullscreen
    }
  }, [isPseudoFullscreen])
  useEffect(() => {
    if (!isPseudoFullscreen) return
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.key !== 'Escape') return
      if (isEditableTarget(e.target as HTMLElement | null)) return
      e.preventDefault()
      viewSnapshotRef.current = captureViewSnapshot()
      setIsPseudoFullscreen(false)
      beginFullscreenTransition(false)
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [isPseudoFullscreen, captureViewSnapshot, beginFullscreenTransition])
  const prevToolbarInLayoutRef = useRef(toolbarInLayout)
  const savedToolbarViewRef = useRef<{
    toolbarInLayout: boolean
    size: { width: number; height: number }
    viewport: Viewport
  } | null>(null)
  useLayoutEffect(() => {
    const prevToolbarInLayout = prevToolbarInLayoutRef.current
    if (prevToolbarInLayout === toolbarInLayout) return
    prevToolbarInLayoutRef.current = toolbarInLayout
    // Capture the flow center and baseline height/zoom before ResizeObserver updates viewportStore.
    const size = store.viewportStore.getState()
    const viewport = getViewport()
    const center = size.width > 0 && size.height > 0 ? viewportCenterInFlow(viewport, size) : viewSnapshotRef.current?.center ?? null
    const saved = savedToolbarViewRef.current
    const restore = saved && saved.toolbarInLayout === toolbarInLayout ? { size: saved.size, viewport: saved.viewport } : undefined
    savedToolbarViewRef.current =
      size.width > 0 && size.height > 0
        ? { toolbarInLayout: prevToolbarInLayout, size: { width: size.width, height: size.height }, viewport }
        : null
    if (center) {
      if (size.width > 0 && size.height > 0) {
        viewSnapshotRef.current = { center, size: { width: size.width, height: size.height }, viewport }
      }
      fullscreenRecenterRef.current?.onFullscreenChange(center, {
        scaleFrom: size.height > 0 ? { width: size.width, height: size.height, zoom: viewport.zoom } : undefined,
        restore,
        fitBounds: captureDiagramBounds(),
      })
    }
  }, [toolbarInLayout, captureDiagramBounds, getViewport, store])
  const toggleFullscreen = useCallback(() => {
    viewSnapshotRef.current = captureViewSnapshot()
    if (getFullscreenElement(document)) {
      void exitNativeFullscreen(document)
      return
    }
    if (isPseudoFullscreen) {
      setIsPseudoFullscreen(false)
      beginFullscreenTransition(false)
      return
    }
    void requestNativeFullscreen(document, document.documentElement).then((entered) => {
      if (entered) return
      setIsPseudoFullscreen(true)
      beginFullscreenTransition(true)
    })
  }, [captureViewSnapshot, beginFullscreenTransition, isPseudoFullscreen])

  const fitSelectionNodeIds = useMemo(
    () => getFitViewSelectionNodeIds(nodes, edges, selectedIds, selection, containersHoldingSelection),
    [nodes, edges, selectedIds, selection, containersHoldingSelection],
  )

  const hasFitSelection = fitSelectionNodeIds.length > 0

  const handleFitView = useCallback(() => {
    fullscreenRecenterRef.current?.cancel()
    savedFullscreenViewRef.current = null
    fitDiagram(300, undefined, fitSelectionNodeIds.length > 0 ? fitSelectionNodeIds : undefined)
  }, [fitDiagram, fitSelectionNodeIds])

  const selectAllComponents = useCallback(() => {
    onMultiSelectionChange(componentsToSelectAll(nodesRef.current, selectedIds))
    onSelect(null)
  }, [onMultiSelectionChange, selectedIds, onSelect])

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.defaultPrevented) return
      const action = diagramShortcutAction(e)
      if (!action) return
      if (isEditableTarget(e.target as HTMLElement | null)) return
      if (action === 'selectAll' && document.querySelector('[role="dialog"][aria-modal="true"]')) return
      e.preventDefault()
      if (action === 'fullscreen') toggleFullscreen()
      else if (action === 'fitView') handleFitView()
      else if (action === 'rerunLayout') rerunLayout()
      else if (action === 'selectAll') selectAllComponents()
      else toggleLifecycleBadges()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [toggleFullscreen, handleFitView, toggleLifecycleBadges, rerunLayout, selectAllComponents])

  // Copy alphabetically sorted names of selected components on Cmd/Ctrl+C, taking precedence over YAML copy.
  useEffect(() => {
    if (selectedComponentNames.length === 0) return
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.repeat) return
      if (!isCopyShortcut(e)) return
      if (isEditableTarget(e.target as HTMLElement | null)) return
      if (window.getSelection()?.toString()) return
      if (document.querySelector('[role="dialog"][aria-modal="true"]')) return
      e.preventDefault()
      const message = formatCopiedComponentsMessage(selectedComponentNames)
      void navigator.clipboard?.writeText(selectedComponentNames.join('\n')).then(
        () => {
          if (message) onCopy?.(message)
        },
        () => {
          window.alert('Could not copy to the clipboard. Your browser may require permission.')
        },
      )
    }
    window.addEventListener('keydown', onKeyDown, true)
    return () => window.removeEventListener('keydown', onKeyDown, true)
  }, [onCopy, selectedComponentNames])

  const diagramRef = useRef<HTMLDivElement>(null)
  const savePng = async () => {
    if (pngState === 'copying') return
    const el = diagramRef.current?.querySelector<HTMLElement>('.react-flow__viewport')
    const all = getNodes().filter((n) => !n.hidden)
    if (!el || !all.length) return
    setPngState('copying')
    const bounds = getNodesBounds(all)
    const pad = 20
    const width = Math.ceil(bounds.width + pad * 2)
    const height = Math.ceil(bounds.height + pad * 2)
    // Render only the viewport layer (no background or controls), re-positioned so the entities' bounds fill the image.
    // The blob is passed to ClipboardItem as a promise so the write stays within the click's user gesture (required by Safari).
    // Defer the heavy DOM capture by two animation frames so React can paint the hourglass before toPng runs.
    const blob = new Promise<Blob>((resolve, reject) => {
      requestAnimationFrame(() => {
        requestAnimationFrame(() => {
          // html-to-image does not inline stylesheet-driven strokes on SVG paths, so pin them for the capture.
          const paths = [...el.querySelectorAll<SVGPathElement>('.react-flow__edge-path')]
          const saved = paths.map((p) => p.style.stroke)
          paths.forEach((p) => (p.style.stroke = getComputedStyle(p).stroke))
          const backgroundColor = getComputedStyle(document.documentElement).getPropertyValue('--bg').trim() || '#ffffff'
          toPng(el, {
            pixelRatio: 2,
            backgroundColor,
            width,
            height,
            filter: (node) => !(node instanceof Element && node.classList.contains('edge-flow-dot')),
            style: {
              width: `${width}px`,
              height: `${height}px`,
              transform: `translate(${pad - bounds.x}px, ${pad - bounds.y}px) scale(1)`,
            },
          })
            .finally(() => paths.forEach((p, i) => (p.style.stroke = saved[i])))
            .then((dataUrl) => fetch(dataUrl).then((r) => r.blob()))
            .then(resolve, reject)
        })
      })
    })
    try {
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })])
      setPngState('copied')
      setTimeout(() => setPngState('idle'), 2000)
    } catch {
      setPngState('idle')
      window.alert('Could not copy the PNG to the clipboard. Your browser may require permission.')
    }
  }

  const fitContainer = useCallback(
    (id: string) => {
      const all = nodesRef.current
      const { nodes: next, changed } = fitContainersInNodes(all, [id])
      if (!changed) return
      setNodes(next)
      if (onRecordCommand) {
        const data = all.find((n) => n.id === id)?.data as ContainerData | undefined
        const diff = diffNodeGeometry(captureNodeGeometry(all), captureNodeGeometry(next))
        if (diff) {
          onRecordCommand({
            type: 'canvas-geometry',
            scope: 'canvas',
            label: `Fit ${data?.label ?? id}`,
            before: diff.before,
            after: diff.after,
          })
        }
      }
    },
    [setNodes, onRecordCommand],
  )

  const hideEdgeHoverCursor = useMemo(() => {
    const activeEdge = hoveredEdge ? renderEdges.find((e) => e.id === hoveredEdge.id) : undefined
    if (!activeEdge?.data?.hoverDetails) return false
    return shouldHideEdgeHoverCursor({
      hoveredEdge,
      hasRelocatedLabel: !!activeEdge.data.hoverPoint,
    })
  }, [hoveredEdge, renderEdges])

  const optionJumpHint = useMemo(() => {
    if (!optionNavActive || !hoveredEdge) return null
    const activeEdge = renderEdges.find((e) => e.id === hoveredEdge.id)
    if (!activeEdge || activeEdge.data?.dimmed) return null
    const targetNodeId = resolveOptionEdgeTargetNodeId(activeEdge, selectedNodeIds, nodes)
    const targetNode = nodes.find((n) => n.id === targetNodeId)
    const target = endpointSummary(targetNode)
    if (!target) return null
    return { target, point: optionCursorPos ?? hoveredEdge.clientPoint }
  }, [optionNavActive, hoveredEdge, renderEdges, selectedNodeIds, nodes, optionCursorPos])

  const navigateEdgeEndpoint = useCallback(
    (source: string, target: string) => {
      fullscreenRecenterRef.current?.cancel()
      savedFullscreenViewRef.current = null
      const targetNodeId = resolveOptionEdgeTargetNodeId({ source, target }, selectedNodeIds, nodesRef.current)
      const targetNode = nodesRef.current.find((n) => n.id === targetNodeId)
      const entityId = targetNode ? nodeEntityId(targetNode) : targetNodeId
      if (multiSelection.size > 0) onMultiSelectionChange(new Set())
      onSelect({ type: 'entity', id: entityId })
      // Same focus logic as clicking a component: pan only as far as needed to bring it into view with padding.
      const req: FocusRequest = { ids: [targetNodeId], nonce: 0, onlyIfHidden: true }
      if (selection === null) focusAfterResize(req)
      else applyFocus(req)
    },
    [selectedNodeIds, multiSelection, onMultiSelectionChange, onSelect, selection, applyFocus, focusAfterResize],
  )

  return (
    <div
      ref={diagramRef}
      className={`diagram${animate ? ' animate' : ''}${hideEdgeHoverCursor ? ' hide-cursor' : ''}${optionNavActive ? ' option-nav-active' : ''}`}
      onMouseMove={(ev) => {
        if (shouldSuppressMouseHover(lastPointerTypeRef.current)) return
        const clientPos = { x: ev.clientX, y: ev.clientY }
        const prevPos = pointerClientRef.current
        const pointerMoved = !prevPos || prevPos.x !== clientPos.x || prevPos.y !== clientPos.y
        pointerClientRef.current = clientPos
        if (pointerMoved) {
          nodeHoverTimerRef.current?.reset()
          edgeHoverTimerRef.current?.reset()
        }
        if (optionNavActive) setOptionCursorPos(clientPos)
        if (ev.shiftKey && hoveredNode && !hoveredNode.showDetails && !hoveredNode.suppressDetails) {
          setHoveredNode((curr) =>
            curr && !curr.showDetails && !curr.suppressDetails ? { ...curr, showDetails: true } : curr,
          )
        }
        if (!hoveredEdge) return
        const clientPoint = { x: ev.clientX, y: ev.clientY }
        const point = hoveredEdge.showDetails ? hoveredEdge.point : screenToFlowPosition(clientPoint)
        setHoveredEdge((curr) =>
          curr ? advanceEdgeHoverOnMove(curr, { clientPoint, point, shiftKey: ev.shiftKey }) : curr,
        )
      }}
      onMouseLeave={() => {
        if (shouldSuppressMouseHover(lastPointerTypeRef.current)) return
        pointerClientRef.current = null
        setOptionCursorPos(null)
        setHoveredNode(null)
      }}
    >
      <EdgeLabelHoverContext.Provider value={handleEdgeLabelHover}>
        <EdgeOptionNavigateContext.Provider value={navigateEdgeEndpoint}>
          <ReactFlow
        nodes={renderNodes}
        edges={renderEdges}
        nodeTypes={nodeTypes}
        edgeTypes={edgeTypes}
        onNodesChange={handleNodesChange}
        onEdgesChange={handleEdgesChange}
        selectNodesOnDrag={false}
        nodeDragThreshold={touchInputActive ? TOUCH_DRAG_THRESHOLD_PX : MOUSE_DRAG_THRESHOLD_PX}
        paneDragThreshold={touchInputActive ? TOUCH_DRAG_THRESHOLD_PX : MOUSE_DRAG_THRESHOLD_PX}
        onNodeDragStart={(_, node, draggedNodes) => {
          longPressRef.current?.cancel()
          dragFitRef.current?.cancel()
          fullscreenRecenterRef.current?.cancel()
          fitShiftedDuringDragRef.current.clear()
          dragActiveRef.current = true
          dragBeforeRef.current = captureNodeGeometry(nodesRef.current)
          const label = (node.data as ComponentData | ContainerData).label
          dragLabelRef.current = draggedNodes.length > 1 ? `Move ${draggedNodes.length} items` : `Move ${label}`
        }}
        onNodeDrag={(_, _node, draggedNodes) => {
          const ancestors = collectAncestorContainerIds(
            nodesRef.current,
            draggedNodes.map((n) => n.id),
          )
          if (ancestors.length > 0) dragFitRef.current?.schedule(ancestors)
        }}
        onNodeDragStop={() => {
          dragActiveRef.current = false
          fitShiftedDuringDragRef.current.clear()
          dragFitRef.current?.flush()
          if (dragBeforeRef.current) setDragStopTick((t) => t + 1)
        }}
        onNodeDoubleClick={(_, n) => n.type === 'container' && fitContainer(n.id)}
        onNodeMouseEnter={(ev, n) => {
          if (shouldSuppressMouseHover(lastPointerTypeRef.current, viewportMotionGuardRef.current?.isMoving())) return
          if (n.type === 'container' && !(n.data as ContainerData).collapsed) return
          setHoveredNode((curr) => enterNodeHover(curr, n.id, ev.shiftKey, isNodeBadgeTarget(ev.target)))
        }}
        onNodeMouseMove={(ev, n) => {
          if (shouldSuppressMouseHover(lastPointerTypeRef.current, viewportMotionGuardRef.current?.isMoving())) return
          if (n.type === 'container' && !(n.data as ContainerData).collapsed) return
          const overBadge = isNodeBadgeTarget(ev.target)
          setHoveredNode((curr) => advanceNodeHoverOnMove(curr, n.id, ev.shiftKey, overBadge))
        }}
        onNodeMouseLeave={(_, n) => {
          if (shouldSuppressMouseHover(lastPointerTypeRef.current, viewportMotionGuardRef.current?.isMoving())) return
          setHoveredNode((curr) => (curr?.id === n.id ? null : curr))
        }}
        onEdgeMouseEnter={(ev, e) => {
          if (shouldSuppressMouseHover(lastPointerTypeRef.current, viewportMotionGuardRef.current?.isMoving())) return
          if ((ev.target as Element | null)?.closest?.('.edge-labels')) return
          if (!(e.data as FloatingEdgeData | undefined)?.dimmed) {
            handleEdgeHover(e.id, true, 'line', { x: ev.clientX, y: ev.clientY }, ev.shiftKey)
          }
        }}
        onEdgeMouseLeave={(ev, e) => {
          if (shouldSuppressMouseHover(lastPointerTypeRef.current, viewportMotionGuardRef.current?.isMoving())) return
          if ((ev.target as Element | null)?.closest?.('.edge-labels')) return
          handleEdgeHover(e.id, false, 'line')
        }}
        onNodeClick={(ev, n) => {
          fullscreenRecenterRef.current?.cancel()
          // The second click of a double-click must not toggle again, or it would undo the first and interfere with the double-click action.
          if (ev.detail > 1) return
          const multiSelect = ev.metaKey || ev.ctrlKey || ev.shiftKey
          const clicked = { id: nodeEntityId(n), selected: n.selected }
          const nextSelection = selectionAfterNodeClick(clicked, selection)
          if (nextSelection !== undefined) onSelect(nextSelection)
          if (nextSelection) {
            const req: FocusRequest = { ids: [n.id], nonce: 0, onlyIfHidden: true }
            if (selection === null) focusAfterResize(req)
            else applyFocus(req)
          }
          onMultiSelectionChange(multiSelectionAfterNodeClick(multiSelection, clicked, panelEntityId, multiSelect))
        }}
        onEdgeClick={(ev, e) => {
          const point = screenToFlowPosition({ x: ev.clientX, y: ev.clientY })
          const targetId = pickNearestRoute(
            renderEdges.flatMap((candidate) => {
              const data = candidate.data
              return data?.route && !data.dimmed
                ? [{ id: candidate.id, route: data.route, style: data.connectorStyle ?? connectorStyle }]
                : []
            }),
            point,
            e.id,
            10,
            hoveredEdge?.id,
          )
          const targetEdge = renderEdges.find((candidate) => candidate.id === targetId) ?? e
          const edgeData = targetEdge.data as FloatingEdgeData
          if (edgeData.dimmed) return
          if (isOptionEdgeNavigateEvent(ev)) {
            navigateEdgeEndpoint(targetEdge.source, targetEdge.target)
            return
          }
          fullscreenRecenterRef.current?.cancel()
          if (!(ev.metaKey || ev.ctrlKey || ev.shiftKey) && multiSelection.size > 0) onMultiSelectionChange(new Set())
          const ids = edgeData.connectionIds
          const next: Selection = ids.length === 1 ? { type: 'entity', id: ids[0] } : { type: 'bundle', edgeId: targetEdge.id, connectionIds: ids, source: targetEdge.source, target: targetEdge.target }
          const isSelected = selection?.type === 'bundle' ? selection.edgeId === targetEdge.id && next.type === 'bundle' : selection?.type === 'entity' && next.type === 'entity' && selection.id === next.id
          onSelect(isSelected ? null : next)
          if (!isSelected) {
            const req: FocusRequest = { ids: [targetEdge.source, targetEdge.target], nonce: 0, onlyIfHidden: true }
            if (selection === null) focusAfterResize(req)
            else applyFocus(req)
          }
        }}
        onMoveStart={(event) => {
          viewportMotionGuardRef.current?.markMoving()
          if (event || !fullscreenRecenterRef.current?.isApplying()) {
            fullscreenRecenterRef.current?.cancel()
            savedToolbarViewRef.current = null
            savedFullscreenViewRef.current = null
          }
        }}
        onMove={(event, viewport) => {
          viewportMotionGuardRef.current?.markMoving()
          if (event || !fullscreenRecenterRef.current?.isApplying()) {
            fullscreenRecenterRef.current?.cancel()
            savedToolbarViewRef.current = null
            savedFullscreenViewRef.current = null
          }
          viewSnapshotRef.current = captureViewSnapshot(viewport)
        }}
        onMoveEnd={(_, viewport) => {
          viewSnapshotRef.current = captureViewSnapshot(viewport)
        }}
        panOnScroll
        panOnScrollSpeed={1}
        zoomOnScroll={false}
        zoomOnPinch
        zoomActivationKeyCode={null}
        zoomOnDoubleClick={false}
        onSelectionStart={() => {
          fullscreenRecenterRef.current?.cancel()
          const base = new Set(multiSelectionRef.current)
          if (panelEntityId) base.add(panelEntityId)
          boxSelectionBaseRef.current = base
        }}
        onSelectionEnd={() => {
          boxSelectionBaseRef.current = null
        }}
        onPaneClick={(ev) => {
          fullscreenRecenterRef.current?.cancel()
          onSelect(null)
          if (multiSelection.size > 0) onMultiSelectionChange(new Set())
          // A double-click on the background re-runs the current layout to rearrange entities.
          if (ev.detail > 1) setRerunKey((k) => k + 1)
        }}
        nodesConnectable={false}
        disableKeyboardA11y
        // Selected nodes already get SELECTED_NODE_Z; React Flow's extra +1000 would lift unrelated edges' stacking relative to it.
        elevateNodesOnSelect={false}
        // Auto mode derives an edge's z from its endpoint nodes, which would lift lines above their labels.
        zIndexMode="manual"
        multiSelectionKeyCode={['Meta', 'Control', 'Shift']}
        selectionKeyCode="Shift"
        snapToGrid={showGrid}
        snapGrid={SNAP_GRID}
        minZoom={MIN_ZOOM}
        maxZoom={MAX_ZOOM}
        proOptions={{ hideAttribution: true }}
      >
        {showGrid && <Background gap={GRID_SIZE} />}
        <DiagramDocInfo document={arch.document} flow={flow} />
        <DiagramTopRightControls
          flow={flow}
          stepIndex={stepIndex}
          onStep={onStep}
          onCloseFlow={onCloseFlow}
          showSidebarButton={showSidebarButton}
          canReopenSidebar={Boolean(selection || flow)}
          onReopenSidebar={onReopenSidebar}
        />
        {showControls && (
          <Controls showInteractive={false} showFitView={false} showZoom={false}>
            <ControlButton
              onClick={handleFitView}
              title={hasFitSelection ? 'Fit selection into view (Shift+F)' : 'Fit view (Shift+F)'}
              aria-label={hasFitSelection ? 'Fit selection into view' : 'Fit view'}
            >
              <UiIcon name={hasFitSelection ? 'scan-square' : 'scan'} size={19} />
            </ControlButton>
            <div className="controls-menu" ref={overlaysMenuRef}>
              <ControlButton
                onClick={() => setOverlaysMenuOpen((o) => !o)}
                title="Display options"
                aria-label="Display options"
                aria-haspopup="dialog"
                aria-expanded={overlaysMenuOpen}
              >
                <UiIcon name="eye" size={19} />
              </ControlButton>
              {overlaysMenuOpen && (
                <DiagramOverlaysMenuPanel
                  showGrid={showGrid}
                  onToggleGrid={toggleGrid}
                  showLifecycleBadges={showLifecycleBadges}
                  onToggleLifecycleBadges={toggleLifecycleBadges}
                  showConfidenceBadges={showConfidenceBadges}
                  onToggleConfidenceBadges={toggleConfidenceBadges}
                  showSidebar={!showSidebarButton}
                  onToggleSidebar={onToggleSidebar}
                  canCollapseAll={canCollapseAll}
                  onCollapseAll={collapseAllGroups}
                  canExpandAll={canExpandAll}
                  onExpandAll={expandAllGroups}
                  separateCrowdedConnections={separateCrowdedConnections}
                  onToggleSeparateCrowdedConnections={toggleSeparateCrowdedConnections}
                  enableAnimations={enableAnimations}
                  onToggleEnableAnimations={toggleEnableAnimations}
                  connectorStyle={connectorStyle}
                  onConnectorStyleChange={setConnectorStyle}
                />
              )}
            </div>
            <ControlButton
              onClick={() => void savePng()}
              title="Copy view as PNG"
              aria-label={pngState === 'copying' ? 'Copying view as PNG' : pngState === 'copied' ? 'Copied view as PNG' : 'Copy view as PNG'}
              aria-disabled={pngState === 'copying'}
              aria-busy={pngState === 'copying'}
              className={pngState === 'copied' ? 'is-copied' : pngState === 'copying' ? 'is-copying' : undefined}
            >
              <UiIcon
                name={pngState === 'copying' ? 'hourglass' : pngState === 'copied' ? 'check' : 'camera'}
                size={19}
              />
              {pngState === 'copying' && <span>Copying…</span>}
              {pngState === 'copied' && <span>Copied</span>}
            </ControlButton>
            <ControlButton
              onClick={toggleFullscreen}
              title={isFullscreen ? 'Exit full screen (F)' : 'Full screen (F)'}
              aria-label={isFullscreen ? 'Exit full screen' : 'Full screen'}
            >
              <UiIcon name={isFullscreen ? 'minimize' : 'maximize'} size={19} />
            </ControlButton>
          </Controls>
        )}
        {selectedComponentCount >= 2 && (
          <div className="diagram-selection-pill" role="status" aria-live="polite">
            {selectedComponentCount} components selected
          </div>
        )}
        {showControls && onSpacingChange && (
          <div
            className="diagram-spacing-control"
            onClick={(e) => e.stopPropagation()}
            onDoubleClick={(e) => e.stopPropagation()}
            onPointerDown={(e) => e.stopPropagation()}
          >
            <div className="diagram-spacing-slider-wrap">
              <input
                type="range"
                className="diagram-spacing-slider"
                min={MIN_NODE_SPACING}
                max={MAX_NODE_SPACING}
                step={NODE_SPACING_STEP}
                value={sliderSpacing}
                style={
                  {
                    '--spacing-pct': `${((sliderSpacing - MIN_NODE_SPACING) / (MAX_NODE_SPACING - MIN_NODE_SPACING)) * 100}%`,
                  } as CSSProperties
                }
                aria-label="Spacing between components"
                title="Adjust spacing between components (not between groups)"
                onChange={(e) => scheduleSpacing(Number(e.target.value))}
                onPointerUp={(e) => {
                  flushSpacing()
                  e.currentTarget.blur()
                }}
                onKeyUp={flushSpacing}
                onBlur={flushSpacing}
                onDoubleClick={(e) => {
                  commitSpacing(DEFAULT_NODE_SPACING)
                  e.currentTarget.blur()
                }}
              />
            </div>
            <button
              type="button"
              className={`diagram-spacing-value${sliderSpacing !== DEFAULT_NODE_SPACING ? ' is-custom' : ''}`}
              onClick={(e) => {
                commitSpacing(DEFAULT_NODE_SPACING)
                e.currentTarget.blur()
              }}
              disabled={sliderSpacing === DEFAULT_NODE_SPACING}
              title={sliderSpacing === DEFAULT_NODE_SPACING ? 'Default spacing (1.0×)' : 'Reset spacing to 1.0×'}
              aria-label={`Spacing ${sliderSpacing.toFixed(1)}×, click to reset to 1.0×`}
            >
              {sliderSpacing.toFixed(1)}×
            </button>
          </div>
        )}
      </ReactFlow>
        </EdgeOptionNavigateContext.Provider>
      </EdgeLabelHoverContext.Provider>
      {optionJumpHint && <OptionJumpPopup target={optionJumpHint.target} point={optionJumpHint.point} />}
    </div>
  )
}

function OptionJumpPopup({
  target,
  point,
}: {
  target: NonNullable<ReturnType<typeof endpointSummary>>
  point: { x: number; y: number }
}) {
  const store = useReactFlowStoreApi()
  const { getViewport } = useReactFlow()
  const zoom = useSyncExternalStore(
    (onStoreChange) => store.viewportStore.subscribe(onStoreChange),
    () => getViewport().zoom,
    () => 1,
  )
  return (
    <div
      className="option-jump-popup"
      role="tooltip"
      style={{
        left: point.x,
        top: point.y + 18 * zoom,
        transform: `translateX(-50%) scale(${zoom})`,
        transformOrigin: 'top center',
      }}
    >
      <span className="option-jump-popup-action">Click to jump to</span>
      <div className="option-jump-popup-target">
        <span
          className={`entity-type-icon${target.kind === 'component' ? ` ${typeClass(target.componentType)}` : ''}`}
        >
          {target.kind === 'container' ? (
            <UiIcon name="folder-open" size={13} />
          ) : (
            <TypeIcon type={target.componentType} size={13} />
          )}
        </span>
        <span className="option-jump-popup-name">{target.name}</span>
      </div>
    </div>
  )
}
