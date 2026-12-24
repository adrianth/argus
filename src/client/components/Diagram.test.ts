import { NodeChangeset } from '@xyflow/react'
import { describe, expect, it, vi } from 'vitest'
import {
  advanceEdgeHoverOnMove,
  areLayoutNodesUnchanged,
  attachViewportGestures,
  boundsOfBoxes,
  computeAbsoluteBoxes,
  computeEdgeZIndex,
  computeNodeZIndex,
  computeReadableFocusViewport,
  createFullscreenRecenterController,
  createLayoutCache,
  createLongPressController,
  diagramShortcutAction,
  edgeArrowSize,
  edgeHoverDescriptions,
  edgeLinkDirection,
  edgeStrokeColor,
  enterEdgeHover,
  enterNodeHover,
  exitNativeFullscreen,
  filterNodeChangesForDrag,
  FIT_FLOW_PADDING,
  FIT_PADDING_MAX_PX,
  FIT_PADDING_MIN_PX,
  FIT_VIEW_MAX_ZOOM,
  fitPaddingPxForBounds,
  getConnectedNodeIds,
  getFullscreenElement,
  getSelectedNodeState,
  hasExceededLongPressThreshold,
  isEdgeDimmedBySelection,
  isEdgeSelected,
  isIosPlatform,
  isMacPlatform,
  isNativeFullscreenSupported,
  isPointInNodeRect,
  isZoomWheelModifier,
  LONG_PRESS_DELAY_MS,
  LONG_PRESS_MOVE_THRESHOLD_PX,
  MAX_ZOOM,
  MIN_ZOOM,
  nodesAfterNodeClick,
  pinchViewport,
  preservedNodeMeasured,
  requestNativeFullscreen,
  resolveEdgeHoverPoint,
  resolveEdgeHoverState,
  reuseUnchangedRerunNode,
  selectionAfterNodeClick,
  shouldAnimateLayoutTransition,
  shouldHideEdgeHoverCursor,
  shouldShowComponentDescription,
  shouldSuppressMouseHover,
  viewportAnchoredAfterSpacing,
  viewportCenterInFlow,
  viewportFittingBounds,
  viewportKeepingCenter,
  zoomViewportAtPoint,
  type FullscreenViewportStore,
  type GestureElement,
} from './Diagram'

describe('full screen viewport centering', () => {
  it('keeps the same flow-space point at the center after the viewport resizes', () => {
    const before = { x: -120, y: 40, zoom: 0.5 }
    const center = viewportCenterInFlow(before, { width: 800, height: 600 })
    const after = viewportKeepingCenter(center, { width: 1920, height: 1080 }, before.zoom)

    expect(viewportCenterInFlow(after, { width: 1920, height: 1080 })).toEqual(center)
    expect(after.zoom).toBe(0.5)
  })

  it('maps the viewport center to flow coordinates at the current zoom', () => {
    expect(viewportCenterInFlow({ x: 100, y: 50, zoom: 2 }, { width: 400, height: 300 })).toEqual({ x: 50, y: 50 })
  })

  it('re-centers across delayed and multi-step iframe resizes after returning from full screen', () => {
    vi.useFakeTimers()
    try {
      let size = { width: 1440, height: 900 }
      let viewport = { x: 220, y: 50, zoom: 1 }
      const listeners = new Set<(s: typeof size, prev: typeof size) => void>()
      const viewportStore: FullscreenViewportStore = {
        getState: () => size,
        subscribe: (fn) => {
          listeners.add(fn)
          return () => listeners.delete(fn)
        },
      }
      const resizeTo = (next: typeof size) => {
        const prev = size
        size = next
        listeners.forEach((fn) => fn(size, prev))
      }

      const center = viewportCenterInFlow(viewport, size) // { x: 500, y: 400 }
      let applyingDuringSet = false
      const controller = createFullscreenRecenterController({
        viewportStore,
        getViewport: () => viewport,
        setViewport: (next) => {
          applyingDuringSet = controller.isApplying()
          viewport = next
        },
        settleMs: 1000,
      })

      // Fullscreenchange fires before the parent page reflows the iframe back to its narrower width.
      controller.onFullscreenChange(center)
      expect(viewportCenterInFlow(viewport, size)).toEqual(center)

      // First resize arrives >2 frames later (e.g. 80ms) with height adjusted.
      vi.advanceTimersByTime(80)
      resizeTo({ width: 1440, height: 860 })
      expect(applyingDuringSet).toBe(true)
      expect(controller.isApplying()).toBe(false)
      expect(viewportCenterInFlow(viewport, size)).toEqual(center)

      // Second resize narrows the iframe horizontally to its embedded column width.
      vi.advanceTimersByTime(120)
      resizeTo({ width: 640, height: 860 })
      expect(viewportCenterInFlow(viewport, size)).toEqual(center)

      // After the settle window ends, later resizes are left alone.
      vi.advanceTimersByTime(1000)
      const settledViewport = viewport
      resizeTo({ width: 800, height: 860 })
      expect(viewport).toEqual(settledViewport)
    } finally {
      vi.useRealTimers()
    }
  })

  it('re-centers immediately when the store already reflects the post-fullscreen size and stops when cancelled', () => {
    vi.useFakeTimers()
    try {
      let size = { width: 1440, height: 900 }
      let viewport = { x: 220, y: 50, zoom: 1 }
      const center = viewportCenterInFlow(viewport, size)
      const listeners = new Set<(s: typeof size, prev: typeof size) => void>()
      const viewportStore: FullscreenViewportStore = {
        getState: () => size,
        subscribe: (fn) => {
          listeners.add(fn)
          return () => listeners.delete(fn)
        },
      }
      const resizeTo = (next: typeof size) => {
        const prev = size
        size = next
        listeners.forEach((fn) => fn(size, prev))
      }

      const controller = createFullscreenRecenterController({
        viewportStore,
        getViewport: () => viewport,
        setViewport: (next) => {
          viewport = next
        },
      })

      // Resize happens before fullscreenchange fires.
      size = { width: 600, height: 900 }
      controller.onFullscreenChange(center)
      expect(viewportCenterInFlow(viewport, size)).toEqual(center)

      // Cancelling (e.g. user pans) stops tracking further resizes.
      controller.cancel()
      const userViewport = { x: 10, y: 20, zoom: 1 }
      viewport = userViewport
      resizeTo({ width: 700, height: 900 })
      expect(viewport).toEqual(userViewport)
    } finally {
      vi.useRealTimers()
    }
  })

  it('keeps the current view centered and scales proportionally when container height changes as the toolbar hides and shows', () => {
    vi.useFakeTimers()
    try {
      let size = { width: 1200, height: 850 }
      let viewport = { x: 100, y: 75, zoom: 1 }
      const listeners = new Set<(s: typeof size, prev: typeof size) => void>()
      const viewportStore: FullscreenViewportStore = {
        getState: () => size,
        subscribe: (fn) => {
          listeners.add(fn)
          return () => listeners.delete(fn)
        },
      }
      const resizeTo = (next: typeof size) => {
        const prev = size
        size = next
        listeners.forEach((fn) => fn(size, prev))
      }

      const controller = createFullscreenRecenterController({
        viewportStore,
        getViewport: () => viewport,
        setViewport: (next) => {
          viewport = next
        },
      })

      const center = viewportCenterInFlow(viewport, size) // { x: 500, y: 350 }
      const visibleTopBefore = (0 - viewport.y) / viewport.zoom // -75
      const visibleBottomBefore = (size.height - viewport.y) / viewport.zoom // 775

      // Toolbar hides: container grows from 850 to 900; zoom scales up by 900/850 to show the exact same vertical span.
      controller.onFullscreenChange(center, { scaleFrom: { height: size.height, zoom: viewport.zoom } })
      resizeTo({ width: 1200, height: 900 })
      expect(viewport.zoom).toBeCloseTo(900 / 850, 6)
      expect(viewportCenterInFlow(viewport, size).x).toBeCloseTo(center.x, 6)
      expect(viewportCenterInFlow(viewport, size).y).toBeCloseTo(center.y, 6)
      expect((0 - viewport.y) / viewport.zoom).toBeCloseTo(visibleTopBefore, 6)
      expect((size.height - viewport.y) / viewport.zoom).toBeCloseTo(visibleBottomBefore, 6)

      // Toolbar shows again: container shrinks back to 850; zoom and position return to their exact original values.
      controller.onFullscreenChange(viewportCenterInFlow(viewport, size), {
        scaleFrom: { height: size.height, zoom: viewport.zoom },
      })
      resizeTo({ width: 1200, height: 850 })
      expect(viewport.x).toBeCloseTo(100, 6)
      expect(viewport.y).toBeCloseTo(75, 6)
      expect(viewport.zoom).toBeCloseTo(1, 6)

      // Exact restore preserves the prior viewport even when minZoom clamped the intermediate transition.
      const original = { x: 42, y: 18, zoom: MIN_ZOOM }
      size = { width: 1200, height: 900 }
      viewport = original
      controller.onFullscreenChange(viewportCenterInFlow(viewport, size), {
        scaleFrom: { height: 900, zoom: MIN_ZOOM },
      })
      resizeTo({ width: 1200, height: 850 })
      expect(viewport.zoom).toBe(MIN_ZOOM)

      controller.onFullscreenChange(viewportCenterInFlow(viewport, size), {
        scaleFrom: { height: 850, zoom: viewport.zoom },
        restore: { size: { width: 1200, height: 900 }, viewport: original },
      })
      resizeTo({ width: 1200, height: 900 })
      expect(viewport).toEqual(original)
    } finally {
      vi.useRealTimers()
    }
  })

  it('preserves horizontal fit and padding when hiding or showing the toolbar on a width-constrained diagram', () => {
    vi.useFakeTimers()
    try {
      let size = { width: 1200, height: 850 }
      const diagramBounds = { x: 0, y: 0, width: 1152, height: 400 }
      // Fit view with toolbar visible is width-limited (zoom = 1.0, 24px horizontal padding on each side).
      let viewport = viewportFittingBounds(diagramBounds, size)
      const listeners = new Set<(s: typeof size, prev: typeof size) => void>()
      const viewportStore: FullscreenViewportStore = {
        getState: () => size,
        subscribe: (fn) => {
          listeners.add(fn)
          return () => listeners.delete(fn)
        },
      }
      const resizeTo = (next: typeof size) => {
        const prev = size
        size = next
        listeners.forEach((fn) => fn(size, prev))
      }

      const controller = createFullscreenRecenterController({
        viewportStore,
        getViewport: () => viewport,
        setViewport: (next) => {
          viewport = next
        },
      })

      const fitWithToolbar = { ...viewport }
      // Hide toolbar: container grows from 850 to 900 with unchanged width.
      // Passing width prevents zooming in by 900/850 and clipping the left/right edges.
      controller.onFullscreenChange(viewportCenterInFlow(viewport, size), {
        scaleFrom: { width: size.width, height: size.height, zoom: viewport.zoom },
        fitBounds: diagramBounds,
      })
      resizeTo({ width: 1200, height: 900 })
      expect(viewport.zoom).toBeCloseTo(fitWithToolbar.zoom, 6)
      expect(diagramBounds.x * viewport.zoom + viewport.x).toBeGreaterThanOrEqual(24 - 1e-6)
      expect((diagramBounds.x + diagramBounds.width) * viewport.zoom + viewport.x).toBeLessThanOrEqual(1176 + 1e-6)

      // Show toolbar again without a saved restore snapshot: diagram stays fitted instead of shrinking unnecessarily.
      controller.onFullscreenChange(viewportCenterInFlow(viewport, size), {
        scaleFrom: { width: size.width, height: size.height, zoom: viewport.zoom },
        fitBounds: diagramBounds,
      })
      resizeTo({ width: 1200, height: 850 })
      expect(viewport.zoom).toBeCloseTo(fitWithToolbar.zoom, 6)
      expect(viewport.x).toBeCloseTo(fitWithToolbar.x, 6)
      expect(viewport.y).toBeCloseTo(fitWithToolbar.y, 6)
    } finally {
      vi.useRealTimers()
    }
  })

  it('scales zoom to keep the visible diagram area across fullscreen aspect-ratio changes and restores on round-trip', () => {
    vi.useFakeTimers()
    try {
      let size = { width: 800, height: 600 }
      let viewport = { x: 100, y: 50, zoom: 1 }
      const listeners = new Set<(s: typeof size, prev: typeof size) => void>()
      const viewportStore: FullscreenViewportStore = {
        getState: () => size,
        subscribe: (fn) => {
          listeners.add(fn)
          return () => listeners.delete(fn)
        },
      }
      const resizeTo = (next: typeof size) => {
        const prev = size
        size = next
        listeners.forEach((fn) => fn(size, prev))
      }

      const controller = createFullscreenRecenterController({
        viewportStore,
        getViewport: () => viewport,
        setViewport: (next) => {
          viewport = next
        },
      })

      const original = { ...viewport }
      const originalSize = { ...size }
      const center = viewportCenterInFlow(viewport, size) // { x: 300, y: 250 }
      const visibleLeftBefore = (0 - viewport.x) / viewport.zoom // -100
      const visibleRightBefore = (size.width - viewport.x) / viewport.zoom // 700
      const visibleTopBefore = (0 - viewport.y) / viewport.zoom // -50
      const visibleBottomBefore = (size.height - viewport.y) / viewport.zoom // 550

      // Enter fullscreen: 800x600 (4:3) -> 1920x1080 (16:9). Limiting ratio is 1080/600 = 1.8.
      controller.onFullscreenChange(center, {
        scaleFrom: { width: originalSize.width, height: originalSize.height, zoom: original.zoom },
      })
      resizeTo({ width: 1920, height: 1080 })

      expect(viewport.zoom).toBeCloseTo(1.8, 6)
      expect(viewportCenterInFlow(viewport, size).x).toBeCloseTo(center.x, 6)
      expect(viewportCenterInFlow(viewport, size).y).toBeCloseTo(center.y, 6)
      // Entire previous flow-space area remains visible inside the fullscreen viewport.
      expect((0 - viewport.x) / viewport.zoom).toBeLessThanOrEqual(visibleLeftBefore + 1e-6)
      expect((size.width - viewport.x) / viewport.zoom).toBeGreaterThanOrEqual(visibleRightBefore - 1e-6)
      expect((0 - viewport.y) / viewport.zoom).toBeCloseTo(visibleTopBefore, 6)
      expect((size.height - viewport.y) / viewport.zoom).toBeCloseTo(visibleBottomBefore, 6)

      // Exit fullscreen without panning: exact restore returns to the original viewport.
      controller.onFullscreenChange(center, {
        scaleFrom: { width: originalSize.width, height: originalSize.height, zoom: original.zoom },
        restore: { size: originalSize, viewport: original },
      })
      resizeTo({ width: 800, height: 600 })
      expect(viewport).toEqual(original)

      // If the user panned/zoomed in fullscreen, exiting scales down to keep the new fullscreen area visible across multi-step resizes.
      size = { width: 1920, height: 1080 }
      viewport = { x: -200, y: 120, zoom: 2 }
      const fsCenter = viewportCenterInFlow(viewport, size)
      const fsLeft = (0 - viewport.x) / viewport.zoom
      const fsRight = (size.width - viewport.x) / viewport.zoom
      const fsTop = (0 - viewport.y) / viewport.zoom
      const fsBottom = (size.height - viewport.y) / viewport.zoom

      controller.onFullscreenChange(fsCenter, {
        scaleFrom: { width: 1920, height: 1080, zoom: 2 },
      })
      resizeTo({ width: 1920, height: 700 })
      resizeTo({ width: 640, height: 700 })

      // Limiting ratio is 640/1920 = 1/3 -> zoom = 2/3.
      expect(viewport.zoom).toBeCloseTo(2 * (640 / 1920), 6)
      expect(viewportCenterInFlow(viewport, size).x).toBeCloseTo(fsCenter.x, 6)
      expect(viewportCenterInFlow(viewport, size).y).toBeCloseTo(fsCenter.y, 6)
      expect((0 - viewport.x) / viewport.zoom).toBeCloseTo(fsLeft, 6)
      expect((size.width - viewport.x) / viewport.zoom).toBeCloseTo(fsRight, 6)
      expect((0 - viewport.y) / viewport.zoom).toBeLessThanOrEqual(fsTop + 1e-6)
      expect((size.height - viewport.y) / viewport.zoom).toBeGreaterThanOrEqual(fsBottom - 1e-6)

      // Clamps scaled zoom to [MIN_ZOOM, MAX_ZOOM].
      size = { width: 400, height: 300 }
      viewport = { x: 0, y: 0, zoom: MAX_ZOOM }
      controller.onFullscreenChange(viewportCenterInFlow(viewport, size), {
        scaleFrom: { width: 400, height: 300, zoom: MAX_ZOOM },
      })
      resizeTo({ width: 1920, height: 1080 })
      expect(viewport.zoom).toBe(MAX_ZOOM)
    } finally {
      vi.useRealTimers()
    }
  })

  it('automatically fits view when going full screen would leave unused space around the full diagram, but keeps zoomed-in views', () => {
    vi.useFakeTimers()
    try {
      let size = { width: 800, height: 600 }
      const diagramBounds = { x: 0, y: 0, width: 2000, height: 600 }
      // Non-fullscreen fitView on 800x600 is width-limited (~0.384), leaving vertical space above and below.
      let viewport = viewportFittingBounds(diagramBounds, size)
      const listeners = new Set<(s: typeof size, prev: typeof size) => void>()
      const viewportStore: FullscreenViewportStore = {
        getState: () => size,
        subscribe: (fn) => {
          listeners.add(fn)
          return () => listeners.delete(fn)
        },
      }
      const resizeTo = (next: typeof size) => {
        const prev = size
        size = next
        listeners.forEach((fn) => fn(size, prev))
      }

      const controller = createFullscreenRecenterController({
        viewportStore,
        getViewport: () => viewport,
        setViewport: (next) => {
          viewport = next
        },
      })

      const original = { ...viewport }
      const originalSize = { ...size }

      // Entering 1920x1080 fullscreen: pure proportional scaling would give ~0.6912 with unused space on all sides,
      // so it automatically snaps to fitView (~0.9216, centered on diagramBounds).
      controller.onFullscreenChange(viewportCenterInFlow(viewport, size), {
        scaleFrom: { width: size.width, height: size.height, zoom: viewport.zoom },
        fitBounds: diagramBounds,
      })
      resizeTo({ width: 1920, height: 1080 })
      const expectedFit = viewportFittingBounds(diagramBounds, size)
      expect(viewport.zoom).toBeCloseTo(expectedFit.zoom, 6)
      expect(viewport.x).toBeCloseTo(expectedFit.x, 6)
      expect(viewport.y).toBeCloseTo(expectedFit.y, 6)

      // Exiting fullscreen without moving still restores the exact original viewport.
      controller.onFullscreenChange(viewportCenterInFlow(original, originalSize), {
        scaleFrom: { width: originalSize.width, height: originalSize.height, zoom: original.zoom },
        restore: { size: originalSize, viewport: original },
        fitBounds: diagramBounds,
      })
      resizeTo(originalSize)
      expect(viewport).toEqual(original)

      // When zoomed in on a detail (zoom=1.5), entering fullscreen preserves the zoomed-in region instead of zooming out to fitView.
      size = { width: 800, height: 600 }
      viewport = { x: -300, y: -150, zoom: 1.5 }
      const detailCenter = viewportCenterInFlow(viewport, size)
      controller.onFullscreenChange(detailCenter, {
        scaleFrom: { width: 800, height: 600, zoom: 1.5 },
        fitBounds: diagramBounds,
      })
      resizeTo({ width: 1920, height: 1080 })
      expect(viewport.zoom).toBeCloseTo(1.5 * 1.8, 6)
      expect(viewportCenterInFlow(viewport, size).x).toBeCloseTo(detailCenter.x, 6)
      expect(viewportCenterInFlow(viewport, size).y).toBeCloseTo(detailCenter.y, 6)
    } finally {
      vi.useRealTimers()
    }
  })
})

describe('Diagram node click selection', () => {
  it('unselects only the last clicked entity when multiple entities or containers are selected', () => {
    const nodes = [
      { id: 'comp-a', selected: true },
      { id: 'container-b', selected: true },
      { id: 'comp-c', selected: true },
    ]
    const selection = { type: 'entity' as const, id: 'comp-c' }

    expect(selectionAfterNodeClick({ id: 'comp-c', selected: true }, selection)).toBeNull()
    expect(nodesAfterNodeClick(nodes, { id: 'comp-c', selected: true }, selection, false)).toEqual([
      { id: 'comp-a', selected: true },
      { id: 'container-b', selected: true },
      { id: 'comp-c', selected: false },
    ])
  })

  it('unselects only the clicked node and preserves panel selection when another selected node is clicked', () => {
    const nodes = [
      { id: 'comp-a', selected: true },
      { id: 'container-b', selected: true },
      { id: 'comp-c', selected: true },
    ]
    const selection = { type: 'entity' as const, id: 'comp-c' }

    expect(selectionAfterNodeClick({ id: 'container-b', selected: true }, selection)).toBeUndefined()
    expect(nodesAfterNodeClick(nodes, { id: 'container-b', selected: true }, selection, true)).toEqual([
      { id: 'comp-a', selected: true },
      { id: 'container-b', selected: false },
      { id: 'comp-c', selected: true },
    ])
  })

  it('unselects only the clicked node when multiple nodes were box-selected without panel selection', () => {
    const nodes = [
      { id: 'comp-a', selected: true },
      { id: 'container-b', selected: true },
    ]

    expect(selectionAfterNodeClick({ id: 'comp-a', selected: true }, null)).toBeUndefined()
    expect(nodesAfterNodeClick(nodes, { id: 'comp-a', selected: true }, null, false)).toEqual([
      { id: 'comp-a', selected: false },
      { id: 'container-b', selected: true },
    ])
  })

  it('clears both node and panel selection when the only selected node is clicked', () => {
    const nodes = [{ id: 'comp-a', selected: true }]
    const selection = { type: 'entity' as const, id: 'comp-a' }

    expect(selectionAfterNodeClick({ id: 'comp-a', selected: true }, selection)).toBeNull()
    expect(nodesAfterNodeClick(nodes, { id: 'comp-a', selected: true }, selection, false)).toEqual([
      { id: 'comp-a', selected: false },
    ])
  })

  it('preserves a panel-selected node when extending selection with a modifier click', () => {
    const nodes = [
      { id: 'comp-a', selected: false },
      { id: 'comp-b', selected: true },
    ]
    const selection = { type: 'entity' as const, id: 'comp-a' }

    expect(selectionAfterNodeClick({ id: 'comp-b', selected: false }, selection)).toEqual({
      type: 'entity',
      id: 'comp-b',
    })
    expect(nodesAfterNodeClick(nodes, { id: 'comp-b', selected: false }, selection, true)).toEqual([
      { id: 'comp-a', selected: true },
      { id: 'comp-b', selected: true },
    ])
  })

  it('returns nodes unchanged when clicking an unselected node without multi-select', () => {
    const nodes = [
      { id: 'comp-a', selected: false },
      { id: 'comp-b', selected: true },
    ]
    const selection = { type: 'entity' as const, id: 'comp-a' }

    expect(selectionAfterNodeClick({ id: 'comp-b', selected: false }, selection)).toEqual({
      type: 'entity',
      id: 'comp-b',
    })
    expect(nodesAfterNodeClick(nodes, { id: 'comp-b', selected: false }, selection, false)).toBe(nodes)
  })
})

describe('edgeLinkDirection', () => {
  it('marks edges leaving a selected component as outgoing and arriving edges as incoming', () => {
    const selected = new Set(['api'])
    expect(edgeLinkDirection({ source: 'api', target: 'db' }, selected, false)).toBe('outgoing')
    expect(edgeLinkDirection({ source: 'web', target: 'api' }, selected, false)).toBe('incoming')
    expect(edgeLinkDirection({ source: 'web', target: 'db' }, selected, false)).toBeUndefined()
  })

  it('gives outgoing precedence when both endpoints are selected and omits direction when the edge itself is selected', () => {
    const selected = new Set(['api', 'db'])
    expect(edgeLinkDirection({ source: 'api', target: 'db' }, selected, false)).toBe('outgoing')
    expect(edgeLinkDirection({ source: 'api', target: 'db' }, selected, true)).toBeUndefined()
  })
})

describe('Cmd/Ctrl wheel zoom helpers', () => {
  it('matches Meta on macOS and Control on non-macOS platforms', () => {
    expect(isMacPlatform('MacIntel', '')).toBe(true)
    expect(isMacPlatform('Win32', 'Windows NT 10.0')).toBe(false)

    expect(isZoomWheelModifier({ metaKey: true, ctrlKey: false }, true)).toBe(true)
    expect(isZoomWheelModifier({ metaKey: false, ctrlKey: true }, true)).toBe(false)
    expect(isZoomWheelModifier({ metaKey: false, ctrlKey: true }, false)).toBe(true)
    expect(isZoomWheelModifier({ metaKey: true, ctrlKey: false }, false)).toBe(false)
  })

  it('zooms toward the cursor point while keeping that canvas coordinate anchored', () => {
    const start = { x: 100, y: 50, zoom: 1 }
    const cursor = { x: 300, y: 250 }
    const flowBefore = {
      x: (cursor.x - start.x) / start.zoom,
      y: (cursor.y - start.y) / start.zoom,
    }

    const zoomedIn = zoomViewportAtPoint(start, cursor, { deltaY: -120, deltaMode: 0 })
    expect(zoomedIn.zoom).toBeGreaterThan(start.zoom)
    expect((cursor.x - zoomedIn.x) / zoomedIn.zoom).toBeCloseTo(flowBefore.x, 6)
    expect((cursor.y - zoomedIn.y) / zoomedIn.zoom).toBeCloseTo(flowBefore.y, 6)

    const zoomedOut = zoomViewportAtPoint(zoomedIn, cursor, { deltaY: 120, deltaMode: 0 })
    expect(zoomedOut.zoom).toBeCloseTo(start.zoom, 6)
    expect(zoomedOut.x).toBeCloseTo(start.x, 6)
    expect(zoomedOut.y).toBeCloseTo(start.y, 6)
  })

  it('clamps zoom to bounds and returns the original viewport reference at the limit', () => {
    const atMax = { x: 0, y: 0, zoom: MAX_ZOOM }
    expect(zoomViewportAtPoint(atMax, { x: 100, y: 100 }, { deltaY: -500, deltaMode: 0 })).toBe(atMax)

    const atMin = { x: 0, y: 0, zoom: MIN_ZOOM }
    expect(zoomViewportAtPoint(atMin, { x: 100, y: 100 }, { deltaY: 500, deltaMode: 0 })).toBe(atMin)
  })
})

describe('touch pinchViewport', () => {
  it('scales toward the pinch midpoint while tracking midpoint pan movement', () => {
    const start = { x: 0, y: 0, zoom: 1 }
    const prev = { center: { x: 200, y: 200 }, distance: 100 }
    const next = { center: { x: 220, y: 190 }, distance: 150 }

    const result = pinchViewport(start, prev, next)
    expect(result.zoom).toBeCloseTo(1.5, 6)
    // Flow coordinate under prev.center (200, 200) should now map to next.center (220, 190).
    expect(result.x + 200 * result.zoom).toBeCloseTo(220, 6)
    expect(result.y + 200 * result.zoom).toBeCloseTo(190, 6)
  })

  it('clamps zoom within bounds and ignores zero-distance samples', () => {
    const start = { x: 10, y: 20, zoom: 1.5 }
    expect(pinchViewport(start, { center: { x: 0, y: 0 }, distance: 0 }, { center: { x: 0, y: 0 }, distance: 100 })).toBe(start)

    const clamped = pinchViewport(start, { center: { x: 100, y: 100 }, distance: 50 }, { center: { x: 100, y: 100 }, distance: 500 })
    expect(clamped.zoom).toBe(MAX_ZOOM)
  })
})

function createGestureHarness(initial = { x: 0, y: 0, zoom: 1 }, isMac = true) {
  let viewport = initial
  const listeners = new Map<string, EventListener>()
  const el: GestureElement = {
    getBoundingClientRect: () => ({ left: 10, top: 20 }),
    addEventListener: (type, listener) => listeners.set(type, listener),
    removeEventListener: (type, listener) => {
      if (listeners.get(type) === listener) listeners.delete(type)
    },
  }
  const setViewport = vi.fn((next: typeof viewport) => {
    viewport = next
  })
  const detach = attachViewportGestures(el, {
    getViewport: () => viewport,
    setViewport,
    isMac,
  })
  const dispatch = (type: string, event: Record<string, unknown>) => {
    const preventDefault = vi.fn()
    const stopPropagation = vi.fn()
    listeners.get(type)?.({ preventDefault, stopPropagation, ...event } as unknown as Event)
    return { preventDefault, stopPropagation }
  }
  return { getViewport: () => viewport, setViewport, dispatch, detach }
}

const noWheelTarget = { closest: (sel: string) => (sel === '.nowheel' ? {} : null) }
const canvasTarget = { closest: () => null }

describe('attachViewportGestures', () => {
  it('intercepts Cmd/Ctrl+wheel to zoom around the cursor and leaves unmodified wheel untouched', () => {
    const h = createGestureHarness({ x: 0, y: 0, zoom: 1 }, true)

    const plain = h.dispatch('wheel', { deltaY: -120, deltaMode: 0, metaKey: false, ctrlKey: false, clientX: 110, clientY: 120, target: canvasTarget })
    expect(plain.preventDefault).not.toHaveBeenCalled()
    expect(plain.stopPropagation).not.toHaveBeenCalled()
    expect(h.setViewport).not.toHaveBeenCalled()

    const cmdWheel = h.dispatch('wheel', { deltaY: -3, deltaMode: 1, metaKey: true, ctrlKey: false, clientX: 110, clientY: 120, target: canvasTarget })
    expect(cmdWheel.preventDefault).toHaveBeenCalledTimes(1)
    expect(cmdWheel.stopPropagation).toHaveBeenCalledTimes(1)
    expect(h.getViewport().zoom).toBeGreaterThan(1)

    const overNoWheel = h.dispatch('wheel', { deltaY: -120, deltaMode: 0, metaKey: true, ctrlKey: false, clientX: 110, clientY: 120, target: noWheelTarget })
    expect(overNoWheel.preventDefault).toHaveBeenCalledTimes(1)
    expect(overNoWheel.stopPropagation).not.toHaveBeenCalled()
    expect(h.setViewport).toHaveBeenCalledTimes(1)
  })

  it('handles 2-finger pinch zoom, suppresses trailing single-finger drift, and leaves 1-finger gestures intact', () => {
    const h = createGestureHarness({ x: 0, y: 0, zoom: 1 })

    // Single-finger touch passes through for normal node drag / canvas pan.
    const oneFinger = h.dispatch('touchstart', { touches: [{ clientX: 50, clientY: 50, target: canvasTarget }] })
    expect(oneFinger.preventDefault).not.toHaveBeenCalled()
    expect(oneFinger.stopPropagation).not.toHaveBeenCalled()

    // Second finger lands -> pinch starts and intercepts events.
    const pinchStart = h.dispatch('touchstart', {
      touches: [
        { clientX: 110, clientY: 120, target: canvasTarget },
        { clientX: 210, clientY: 120, target: canvasTarget },
      ],
    })
    expect(pinchStart.preventDefault).toHaveBeenCalledTimes(1)
    expect(pinchStart.stopPropagation).toHaveBeenCalledTimes(1)

    // Spread fingers from 100px to 150px -> 1.5x zoom.
    const pinchMove = h.dispatch('touchmove', {
      touches: [
        { clientX: 85, clientY: 120, target: canvasTarget },
        { clientX: 235, clientY: 120, target: canvasTarget },
      ],
    })
    expect(pinchMove.preventDefault).toHaveBeenCalledTimes(1)
    expect(pinchMove.stopPropagation).toHaveBeenCalledTimes(1)
    expect(h.getViewport().zoom).toBeCloseTo(1.5, 6)

    // One finger lifts -> trailing single-finger touchmove is suppressed until all fingers lift.
    h.dispatch('touchend', { touches: [{ clientX: 85, clientY: 120, target: canvasTarget }] })
    const trailingMove = h.dispatch('touchmove', { touches: [{ clientX: 95, clientY: 120, target: canvasTarget }] })
    expect(trailingMove.preventDefault).toHaveBeenCalledTimes(1)
    expect(trailingMove.stopPropagation).toHaveBeenCalledTimes(1)

    // Final finger lifts -> single-finger touchmove passes through again.
    h.dispatch('touchend', { touches: [] })
    const afterLift = h.dispatch('touchmove', { touches: [{ clientX: 100, clientY: 120, target: canvasTarget }] })
    expect(afterLift.preventDefault).not.toHaveBeenCalled()
    expect(afterLift.stopPropagation).not.toHaveBeenCalled()
  })

  it('ignores 2-finger pinch inside .nowheel and cleans up listeners on detach', () => {
    const h = createGestureHarness({ x: 0, y: 0, zoom: 1 }, false)

    const blocked = h.dispatch('touchstart', {
      touches: [
        { clientX: 10, clientY: 10, target: noWheelTarget },
        { clientX: 110, clientY: 10, target: canvasTarget },
      ],
    })
    expect(blocked.preventDefault).not.toHaveBeenCalled()

    h.detach()
    const afterDetach = h.dispatch('wheel', { deltaY: -120, deltaMode: 0, metaKey: false, ctrlKey: true, clientX: 100, clientY: 100, target: canvasTarget })
    expect(afterDetach.preventDefault).not.toHaveBeenCalled()
    expect(h.setViewport).not.toHaveBeenCalled()
  })
})

describe('computeReadableFocusViewport', () => {
  const viewport = { width: 1000, height: 700 }

  it('zooms in to readableMaxZoom and centers a small component when zoomed out', () => {
    const bounds = { x: 400, y: 200, width: 220, height: 80 }
    const next = computeReadableFocusViewport(bounds, viewport, 0.25)
    expect(next.zoom).toBeCloseTo(0.9, 6)
    expect((bounds.x + bounds.width / 2) * next.zoom + next.x).toBeCloseTo(viewport.width / 2, 6)
    expect((bounds.y + bounds.height / 2) * next.zoom + next.y).toBeCloseTo(viewport.height / 2, 6)
  })

  it('keeps the current zoom and centers when already zoomed in closer and the target fits', () => {
    const bounds = { x: 100, y: 50, width: 220, height: 80 }
    const next = computeReadableFocusViewport(bounds, viewport, 1.5)
    expect(next.zoom).toBeCloseTo(1.5, 6)
    expect((bounds.x + bounds.width / 2) * next.zoom + next.x).toBeCloseTo(viewport.width / 2, 6)
    expect((bounds.y + bounds.height / 2) * next.zoom + next.y).toBeCloseTo(viewport.height / 2, 6)
  })

  it('zooms out just enough to fit a large group or wide connection with padding', () => {
    const bounds = { x: 0, y: 0, width: 1680, height: 400 }
    const fromZoomedIn = computeReadableFocusViewport(bounds, viewport, 1.5)
    const fromZoomedOut = computeReadableFocusViewport(bounds, viewport, 0.2)
    // Available width = 1000 - 160 = 840 -> fitZoom = 840 / 1680 = 0.5
    expect(fromZoomedIn.zoom).toBeCloseTo(0.5, 6)
    expect(fromZoomedOut.zoom).toBeCloseTo(0.5, 6)
    expect((bounds.x + bounds.width / 2) * fromZoomedOut.zoom + fromZoomedOut.x).toBeCloseTo(viewport.width / 2, 6)
  })

  it('clamps zoom to minZoom for huge bounds', () => {
    const bounds = { x: 0, y: 0, width: 100000, height: 50000 }
    const next = computeReadableFocusViewport(bounds, viewport, 0.5)
    expect(next.zoom).toBe(MIN_ZOOM)
  })

  it('zooms out just enough above readableMaxZoom when readableMaxZoom is capped at currentZoom', () => {
    // Available width = 1000 - 160 = 840 -> fitZoom = 840 / 700 = 1.2 (above 0.9)
    const bounds = { x: 0, y: 0, width: 700, height: 200 }
    const next = computeReadableFocusViewport(bounds, viewport, 1.5, { readableMaxZoom: 1.5 })
    expect(next.zoom).toBeCloseTo(1.2, 6)
    expect(bounds.x * next.zoom + next.x).toBeCloseTo(80, 6)
    expect((bounds.x + bounds.width) * next.zoom + next.x).toBeCloseTo(viewport.width - 80, 6)
  })
})

describe('isIosPlatform', () => {
  it('detects iPhone, iPad, and iPadOS desktop-mode user agents', () => {
    expect(isIosPlatform('iPhone', 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)', 5)).toBe(true)
    expect(isIosPlatform('MacIntel', 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)', 5)).toBe(true)
    expect(isIosPlatform('MacIntel', 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)', 0)).toBe(false)
    expect(isIosPlatform('Win32', 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)', 0)).toBe(false)
  })
})

describe('shouldAnimateLayoutTransition', () => {
  const arch = { id: 'a' }
  const otherArch = { id: 'b' }

  it('skips animation on initial load, architecture change, perspective switch, and iOS', () => {
    expect(shouldAnimateLayoutTransition(null, { arch, perspectiveId: 'logical' }, false)).toBe(false)
    expect(shouldAnimateLayoutTransition({ arch, perspectiveId: 'logical' }, { arch: otherArch, perspectiveId: 'logical' }, false)).toBe(false)
    expect(shouldAnimateLayoutTransition({ arch, perspectiveId: 'logical' }, { arch, perspectiveId: '' }, false)).toBe(false)
    expect(shouldAnimateLayoutTransition({ arch, perspectiveId: 'logical' }, { arch, perspectiveId: 'logical' }, true)).toBe(false)
  })

  it('animates same-arch same-perspective layout/collapse transitions on non-iOS', () => {
    expect(shouldAnimateLayoutTransition({ arch, perspectiveId: 'logical' }, { arch, perspectiveId: 'logical' }, false)).toBe(true)
  })
})

describe('getSelectedNodeState and isEdgeDimmedBySelection', () => {
  it('dims unrelated edges when one or more components are selected', () => {
    const nodes = [
      { id: 'web', type: 'component', selected: false },
      { id: 'api', type: 'component', selected: true },
      { id: 'db', type: 'component', selected: false },
      { id: 'auth', type: 'component', selected: false },
    ]
    const { selectedNodeIds, dimUnrelatedEdges } = getSelectedNodeState(nodes, new Set(['db']))

    expect(selectedNodeIds).toEqual(new Set(['api', 'db']))
    expect(dimUnrelatedEdges).toBe(true)
    expect(isEdgeDimmedBySelection({ source: 'web', target: 'api' }, selectedNodeIds, dimUnrelatedEdges, false)).toBe(false)
    expect(isEdgeDimmedBySelection({ source: 'api', target: 'db' }, selectedNodeIds, dimUnrelatedEdges, false)).toBe(false)
    expect(isEdgeDimmedBySelection({ source: 'web', target: 'auth' }, selectedNodeIds, dimUnrelatedEdges, false)).toBe(true)
  })

  it('resolves multi-instance component nodes from panel selection', () => {
    const nodes = [
      { id: 'g1/api', type: 'component', data: { componentId: 'api' } },
      { id: 'g2/api', type: 'component', data: { componentId: 'api' } },
      { id: 'db', type: 'component' },
    ]
    const { selectedNodeIds, dimUnrelatedEdges } = getSelectedNodeState(nodes, new Set(['api']))

    expect(selectedNodeIds).toEqual(new Set(['g1/api', 'g2/api']))
    expect(dimUnrelatedEdges).toBe(true)
    expect(isEdgeDimmedBySelection({ source: 'g1/api', target: 'db' }, selectedNodeIds, dimUnrelatedEdges, false)).toBe(false)
    expect(isEdgeDimmedBySelection({ source: 'web', target: 'db' }, selectedNodeIds, dimUnrelatedEdges, false)).toBe(true)
  })

  it('does not dim edges when only a connection or expanded group is selected', () => {
    const nodes = [
      { id: 'group-1', type: 'container', data: { collapsed: false } },
      { id: 'api', type: 'component', selected: false },
    ]

    expect(getSelectedNodeState(nodes, new Set(['conn-1']))).toEqual({
      selectedNodeIds: new Set(),
      dimUnrelatedEdges: false,
    })
    expect(getSelectedNodeState(nodes, new Set(['group-1']))).toEqual({
      selectedNodeIds: new Set(['group-1']),
      dimUnrelatedEdges: false,
    })
    expect(isEdgeDimmedBySelection({ source: 'api', target: 'db' }, new Set(['group-1']), false, false)).toBe(false)
  })

  it('dims unrelated edges when a collapsed group is selected and keeps explicitly selected edges undimmed', () => {
    const nodes = [
      { id: 'group-1', type: 'container', data: { collapsed: true } },
      { id: 'api', type: 'component' },
    ]
    const { selectedNodeIds, dimUnrelatedEdges } = getSelectedNodeState(nodes, new Set(['group-1']))

    expect(selectedNodeIds).toEqual(new Set(['group-1']))
    expect(dimUnrelatedEdges).toBe(true)
    expect(isEdgeDimmedBySelection({ source: 'group-1', target: 'api' }, selectedNodeIds, dimUnrelatedEdges, false)).toBe(false)
    expect(isEdgeDimmedBySelection({ source: 'web', target: 'api' }, selectedNodeIds, dimUnrelatedEdges, false)).toBe(true)
    expect(isEdgeDimmedBySelection({ source: 'web', target: 'api' }, selectedNodeIds, dimUnrelatedEdges, true)).toBe(false)
  })
})

describe('drag selection suppression', () => {
  it('drops node selection changes while dragging so dragged nodes are not selected and existing selections remain', () => {
    const changes = new NodeChangeset([
      { id: 'a', type: 'select', selected: false },
      { id: 'b', type: 'select', selected: false },
      { id: 'c', type: 'select', selected: true },
      { id: 'c', type: 'position', position: { x: 10, y: 20 } },
    ])

    filterNodeChangesForDrag(changes, true)
    expect([...changes]).toEqual([{ id: 'c', type: 'position', position: { x: 10, y: 20 } }])
  })

  it('passes all changes through when not dragging', () => {
    const changes = new NodeChangeset([
      { id: 'a', type: 'select', selected: false },
      { id: 'c', type: 'select', selected: true },
    ])

    filterNodeChangesForDrag(changes, false)
    expect([...changes]).toEqual([
      { id: 'a', type: 'select', selected: false },
      { id: 'c', type: 'select', selected: true },
    ])
  })
})

describe('getConnectedNodeIds and computeNodeZIndex', () => {
  it('collects incoming and outgoing neighbor node IDs without including selected nodes', () => {
    const edges = [
      { source: 'a', target: 'b' },
      { source: 'c', target: 'a' },
      { source: 'a', target: 'd' },
      { source: 'x', target: 'y' },
    ]
    expect(getConnectedNodeIds(edges, new Set(['a']))).toEqual(new Set(['b', 'c', 'd']))
    expect(getConnectedNodeIds(edges, new Set(['a', 'b']))).toEqual(new Set(['c', 'd']))
    expect(getConnectedNodeIds(edges, new Set())).toEqual(new Set())
  })

  it('includes both endpoint node IDs when a single connection or bundle is selected', () => {
    const edges = [
      { id: 'e1', source: 'a', target: 'b', data: { connectionIds: ['c1'] } },
      { id: 'e2', source: 'b', target: 'c', data: { connectionIds: ['c2', 'c3'] } },
      { id: 'e3', source: 'g1/a', target: 'g2/b', data: { connectionIds: ['c1'] } },
    ]

    expect(isEdgeSelected(edges[0], { type: 'entity', id: 'c1' })).toBe(true)
    expect(isEdgeSelected(edges[1], { type: 'entity', id: 'c1' })).toBe(false)
    expect(isEdgeSelected(edges[1], { type: 'bundle', edgeId: 'e2', connectionIds: ['c2', 'c3'], source: 'b', target: 'c' })).toBe(true)

    expect(getConnectedNodeIds(edges, new Set(), { type: 'entity', id: 'c1' })).toEqual(
      new Set(['a', 'b', 'g1/a', 'g2/b']),
    )
    expect(
      getConnectedNodeIds(edges, new Set(), {
        type: 'bundle',
        edgeId: 'e2',
        connectionIds: ['c2', 'c3'],
        source: 'b',
        target: 'c',
      }),
    ).toEqual(new Set(['b', 'c']))
  })

  it('elevates connected components and collapsed containers above active containers', () => {
    const activeContainerZ = computeNodeZIndex(
      { type: 'container', zIndex: 0, data: { collapsed: false } },
      { selected: false, inActiveContainer: false, isActiveContainer: true, connected: false },
    )!
    const nestedActiveContainerZ = computeNodeZIndex(
      { type: 'container', zIndex: 0, data: { collapsed: false } },
      { selected: false, inActiveContainer: true, isActiveContainer: true, connected: false },
    )!
    const selectedNodeZ = computeNodeZIndex(
      { type: 'component', zIndex: 10 },
      { selected: true, inActiveContainer: true, isActiveContainer: false, connected: false },
    )!
    const connectedComponentZ = computeNodeZIndex(
      { type: 'component', zIndex: 10 },
      { selected: false, inActiveContainer: false, isActiveContainer: false, connected: true },
    )!
    const connectedCollapsedContainerZ = computeNodeZIndex(
      { type: 'container', zIndex: 0, data: { collapsed: true } },
      { selected: false, inActiveContainer: false, isActiveContainer: false, connected: true },
    )!
    const connectedExpandedContainerZ = computeNodeZIndex(
      { type: 'container', zIndex: 0, data: { collapsed: false } },
      { selected: false, inActiveContainer: false, isActiveContainer: false, connected: true },
    )
    const unrelatedComponentZ = computeNodeZIndex(
      { type: 'component', zIndex: 10 },
      { selected: false, inActiveContainer: false, isActiveContainer: false, connected: false },
    )

    expect(connectedComponentZ).toBeGreaterThan(activeContainerZ)
    expect(connectedComponentZ).toBeGreaterThan(nestedActiveContainerZ)
    expect(connectedComponentZ).toBeLessThan(selectedNodeZ)
    expect(connectedCollapsedContainerZ).toBe(connectedComponentZ)
    expect(connectedExpandedContainerZ).toBe(0)
    expect(unrelatedComponentZ).toBe(10)
  })

  it('elevates hovered components and collapsed containers above selected nodes, and hovered expanded containers above active containers but below selected nodes', () => {
    const activeContainerZ = computeNodeZIndex(
      { type: 'container', zIndex: 0, data: { collapsed: false } },
      { selected: false, inActiveContainer: false, isActiveContainer: true, connected: false },
    )!
    const nestedActiveContainerZ = computeNodeZIndex(
      { type: 'container', zIndex: 0, data: { collapsed: false } },
      { selected: false, inActiveContainer: true, isActiveContainer: true, connected: false },
    )!
    const selectedNodeZ = computeNodeZIndex(
      { type: 'component', zIndex: 10 },
      { selected: true, inActiveContainer: true, isActiveContainer: false, connected: false },
    )!
    const hoveredComponentZ = computeNodeZIndex(
      { type: 'component', zIndex: 10 },
      { selected: false, inActiveContainer: false, isActiveContainer: false, connected: false, hovered: true },
    )!
    const hoveredCollapsedContainerZ = computeNodeZIndex(
      { type: 'container', zIndex: 0, data: { collapsed: true } },
      { selected: false, inActiveContainer: false, isActiveContainer: false, connected: false, hovered: true },
    )!
    const hoveredExpandedContainerZ = computeNodeZIndex(
      { type: 'container', zIndex: 0, data: { collapsed: false } },
      { selected: false, inActiveContainer: false, isActiveContainer: false, connected: false, hovered: true, depth: 0 },
    )!
    const nestedInHoveredContainerZ = computeNodeZIndex(
      { type: 'container', zIndex: 0, data: { collapsed: false } },
      { selected: false, inActiveContainer: false, isActiveContainer: false, connected: false, inHoveredContainer: true, depth: 1 },
    )!
    const componentInHoveredContainerZ = computeNodeZIndex(
      { type: 'component', zIndex: 10 },
      { selected: false, inActiveContainer: false, isActiveContainer: false, connected: false, inHoveredContainer: true },
    )!
    const connectedCollapsedInHoveredContainerZ = computeNodeZIndex(
      { type: 'container', zIndex: 0, data: { collapsed: true } },
      { selected: false, inActiveContainer: false, isActiveContainer: false, connected: true, inHoveredContainer: true, depth: 1 },
    )!
    const hoveredInsideActiveContainerZ = computeNodeZIndex(
      { type: 'container', zIndex: 0, data: { collapsed: false } },
      { selected: false, inActiveContainer: true, isActiveContainer: false, connected: false, hovered: true, depth: 1 },
    )!

    expect(hoveredComponentZ).toBeGreaterThan(selectedNodeZ)
    expect(hoveredCollapsedContainerZ).toBe(hoveredComponentZ)
    expect(hoveredExpandedContainerZ).toBeGreaterThan(activeContainerZ)
    expect(hoveredExpandedContainerZ).toBeGreaterThan(nestedActiveContainerZ)
    expect(nestedInHoveredContainerZ).toBeGreaterThan(hoveredExpandedContainerZ)
    expect(componentInHoveredContainerZ).toBeGreaterThan(nestedInHoveredContainerZ)
    expect(componentInHoveredContainerZ).toBeGreaterThan(activeContainerZ)
    expect(componentInHoveredContainerZ).toBeLessThan(selectedNodeZ)
    expect(connectedCollapsedInHoveredContainerZ).toBeGreaterThan(nestedInHoveredContainerZ)
    expect(hoveredInsideActiveContainerZ).toBeGreaterThan(activeContainerZ)
    expect(hoveredInsideActiveContainerZ).toBeGreaterThan(nestedActiveContainerZ)
    expect(hoveredInsideActiveContainerZ).toBeLessThan(selectedNodeZ)
  })

  it('elevates hovered connections above selected and linked connections, and connections over hovered containers above active containers and their edges', () => {
    const defaultZ = computeEdgeZIndex({ selected: false, overContainer: false })
    const overContainerZ = computeEdgeZIndex({ selected: false, overContainer: true })
    const overHoveredContainerZ = computeEdgeZIndex({ selected: false, overContainer: false, overHoveredContainer: true })
    const overBothContainersZ = computeEdgeZIndex({ selected: false, overContainer: true, overHoveredContainer: true })
    const linkedZ = computeEdgeZIndex({ selected: false, linkDirection: 'outgoing', overContainer: false })
    const selectedZ = computeEdgeZIndex({ selected: true, overContainer: false })
    const hoveredZ = computeEdgeZIndex({ hovered: true, selected: false, overContainer: false })
    const hoveredExpandedContainerZ = computeNodeZIndex(
      { type: 'container', zIndex: 0, data: { collapsed: false } },
      { selected: false, inActiveContainer: false, isActiveContainer: false, connected: false, hovered: true, depth: 0 },
    )!
    const componentInHoveredContainerZ = computeNodeZIndex(
      { type: 'component', zIndex: 10 },
      { selected: false, inActiveContainer: false, isActiveContainer: false, connected: false, inHoveredContainer: true },
    )!
    const hoveredComponentZ = computeNodeZIndex(
      { type: 'component', zIndex: 10 },
      { selected: false, inActiveContainer: false, isActiveContainer: false, connected: false, hovered: true },
    )!

    expect(hoveredZ).toBeGreaterThan(selectedZ)
    expect(selectedZ).toBeGreaterThan(linkedZ)
    expect(linkedZ).toBeGreaterThan(overHoveredContainerZ)
    expect(overBothContainersZ).toBe(overHoveredContainerZ)
    expect(overHoveredContainerZ).toBeGreaterThan(componentInHoveredContainerZ)
    expect(componentInHoveredContainerZ).toBeGreaterThan(hoveredExpandedContainerZ)
    expect(hoveredExpandedContainerZ).toBeGreaterThan(overContainerZ)
    expect(overContainerZ).toBeGreaterThan(defaultZ)
    expect(hoveredComponentZ).toBeGreaterThan(selectedZ)
  })

  it('keeps child components of a selected container above connections over that container while stacking nested containers by depth', () => {
    const parentContainerZ = computeNodeZIndex(
      { type: 'container', zIndex: 0, data: { collapsed: false } },
      { selected: false, inActiveContainer: false, isActiveContainer: true, connected: false, depth: 0 },
    )!
    const selectedChildContainerZ = computeNodeZIndex(
      { type: 'container', zIndex: 0, data: { collapsed: false } },
      { selected: true, inActiveContainer: true, isActiveContainer: true, connected: false, depth: 1 },
    )!
    const grandchildContainerZ = computeNodeZIndex(
      { type: 'container', zIndex: 0, data: { collapsed: false } },
      { selected: false, inActiveContainer: true, isActiveContainer: false, connected: false, depth: 2 },
    )!
    const componentInSelectedChildZ = computeNodeZIndex(
      { type: 'component', zIndex: 10 },
      { selected: false, inActiveContainer: true, isActiveContainer: false, connected: false, depth: 2 },
    )!
    const collapsedInSelectedChildZ = computeNodeZIndex(
      { type: 'container', zIndex: 0, data: { collapsed: true } },
      { selected: false, inActiveContainer: true, isActiveContainer: false, connected: false, depth: 2 },
    )!
    const overContainerEdgeZ = computeEdgeZIndex({ selected: false, overContainer: true })

    expect(selectedChildContainerZ).toBeGreaterThan(parentContainerZ)
    expect(grandchildContainerZ).toBeGreaterThan(selectedChildContainerZ)
    expect(overContainerEdgeZ).toBeGreaterThan(grandchildContainerZ)
    expect(componentInSelectedChildZ).toBeGreaterThan(overContainerEdgeZ)
    expect(collapsedInSelectedChildZ).toBeGreaterThan(overContainerEdgeZ)
  })

  it('checks whether a flow-space point lies inside a container rect', () => {
    const rect = { x: 100, y: 200, width: 300, height: 150 }
    expect(isPointInNodeRect({ x: 100, y: 200 }, rect)).toBe(true)
    expect(isPointInNodeRect({ x: 400, y: 350 }, rect)).toBe(true)
    expect(isPointInNodeRect({ x: 250, y: 275 }, rect)).toBe(true)
    expect(isPointInNodeRect({ x: 99.9, y: 275 }, rect)).toBe(false)
    expect(isPointInNodeRect({ x: 400.1, y: 275 }, rect)).toBe(false)
    expect(isPointInNodeRect({ x: 250, y: 199.9 }, rect)).toBe(false)
    expect(isPointInNodeRect({ x: 250, y: 350.1 }, rect)).toBe(false)
  })

  it('uses the selected arrow size for hovered connections', () => {
    const defaultSize = edgeArrowSize({ selected: false, hovered: false })
    const selectedSize = edgeArrowSize({ selected: true, hovered: false })
    const hoveredSize = edgeArrowSize({ selected: false, hovered: true })
    const bothSize = edgeArrowSize({ selected: true, hovered: true })

    expect(hoveredSize).toBe(selectedSize)
    expect(bothSize).toBe(selectedSize)
    expect(selectedSize).not.toBe(defaultSize)
  })
})

describe('resolveEdgeHoverState and edgeStrokeColor', () => {
  it('highlights and elevates an unselected connection when hovered before details are shown', () => {
    const state = resolveEdgeHoverState({
      edgeId: 'e1',
      dimmed: false,
      hoveredEdge: { id: 'e1', showDetails: false },
    })

    expect(state).toEqual({ hovered: true, hoverDetails: false })
    expect(edgeStrokeColor({ selected: false, hovered: state.hovered })).toBe('var(--text)')
    expect(edgeStrokeColor({ selected: false, hovered: false })).toBe('var(--edge)')
    expect(computeEdgeZIndex({ hovered: state.hovered, selected: false, overContainer: false })).toBeGreaterThan(
      computeEdgeZIndex({ selected: true, overContainer: false }),
    )
    expect(edgeArrowSize({ selected: false, hovered: state.hovered })).toBe(
      edgeArrowSize({ selected: true, hovered: false }),
    )
  })

  it('does not hover or show details for a dimmed connection', () => {
    expect(
      resolveEdgeHoverState({
        edgeId: 'e1',
        dimmed: true,
        hoveredEdge: { id: 'e1', showDetails: true },
      }),
    ).toEqual({ hovered: false, hoverDetails: false })
  })

  it('shows the info box when the hovered connection has showDetails active', () => {
    expect(
      resolveEdgeHoverState({
        edgeId: 'e1',
        dimmed: false,
        hoveredEdge: { id: 'e1', showDetails: true },
      }),
    ).toEqual({ hovered: true, hoverDetails: true })
  })
})

describe('resolveEdgeHoverPoint', () => {
  const point = { x: 120, y: 80 }

  it('relocates the label to the pointer only when hovering the line outside the label bounding box', () => {
    expect(
      resolveEdgeHoverPoint({
        hoverDetails: true,
        hoveredEdge: { origin: 'line', point },
        pointInLabelBox: false,
      }),
    ).toEqual(point)
    expect(
      resolveEdgeHoverPoint({
        hoverDetails: true,
        hoveredEdge: { origin: 'line', point },
        pointInLabelBox: true,
      }),
    ).toBeUndefined()
  })

  it('never relocates the label when hovering the label itself', () => {
    expect(
      resolveEdgeHoverPoint({
        hoverDetails: true,
        hoveredEdge: { origin: 'label', point },
        pointInLabelBox: false,
      }),
    ).toBeUndefined()
    expect(
      resolveEdgeHoverPoint({
        hoverDetails: true,
        hoveredEdge: { origin: 'label', point },
        pointInLabelBox: true,
      }),
    ).toBeUndefined()
  })
})

describe('advanceEdgeHoverOnMove', () => {
  const baseLineHover = {
    id: 'e1',
    origin: 'line' as const,
    point: { x: 100, y: 100 },
    clientPoint: { x: 200, y: 200 },
    showDetails: true,
    hideCursor: true,
  }

  it('keeps the cursor hidden while moving over a connection line with Shift pressed', () => {
    const next = advanceEdgeHoverOnMove(baseLineHover, {
      clientPoint: { x: 205, y: 202 },
      point: { x: 105, y: 102 },
      shiftKey: true,
    })

    expect(next.showDetails).toBe(true)
    expect(next.hideCursor).toBe(true)
    expect(next.clientPoint).toEqual({ x: 205, y: 202 })
  })

  it('re-hides the cursor when Shift is pressed during movement after the cursor was shown', () => {
    const next = advanceEdgeHoverOnMove(
      { ...baseLineHover, hideCursor: false },
      { clientPoint: { x: 205, y: 202 }, point: { x: 105, y: 102 }, shiftKey: true },
    )

    expect(next.hideCursor).toBe(true)
  })

  it('reveals the cursor when moving without Shift after details are shown', () => {
    const next = advanceEdgeHoverOnMove(baseLineHover, {
      clientPoint: { x: 205, y: 202 },
      point: { x: 105, y: 102 },
      shiftKey: false,
    })

    expect(next.hideCursor).toBe(false)
  })

  it('keeps the cursor hidden when hovering a connection label with Shift pressed', () => {
    const next = advanceEdgeHoverOnMove(
      { ...baseLineHover, origin: 'label', hideCursor: false },
      { clientPoint: { x: 205, y: 202 }, point: { x: 105, y: 102 }, shiftKey: true },
    )

    expect(next.hideCursor).toBe(true)
  })
})

describe('shouldHideEdgeHoverCursor', () => {
  it('hides the cursor when hovering a relocated label on the line', () => {
    expect(
      shouldHideEdgeHoverCursor({
        hoveredEdge: { origin: 'line', showDetails: true, hideCursor: true },
        hasRelocatedLabel: true,
      }),
    ).toBe(true)
    expect(
      shouldHideEdgeHoverCursor({
        hoveredEdge: { origin: 'line', showDetails: true, hideCursor: true },
        hasRelocatedLabel: false,
      }),
    ).toBe(false)
  })

  it('hides the cursor when hovering the connection label at its original position', () => {
    expect(
      shouldHideEdgeHoverCursor({
        hoveredEdge: { origin: 'label', showDetails: true, hideCursor: true },
        hasRelocatedLabel: false,
      }),
    ).toBe(true)
  })

  it('does not hide the cursor when details are not shown or hideCursor is false', () => {
    expect(
      shouldHideEdgeHoverCursor({
        hoveredEdge: { origin: 'label', showDetails: true, hideCursor: false },
        hasRelocatedLabel: false,
      }),
    ).toBe(false)
    expect(
      shouldHideEdgeHoverCursor({
        hoveredEdge: { origin: 'line', showDetails: false, hideCursor: true },
        hasRelocatedLabel: true,
      }),
    ).toBe(false)
  })
})

describe('diagramShortcutAction', () => {
  it('maps F to fullscreen and Shift+F to fitView regardless of letter case', () => {
    expect(diagramShortcutAction({ key: 'f', metaKey: false, ctrlKey: false, shiftKey: false, altKey: false })).toBe('fullscreen')
    expect(diagramShortcutAction({ key: 'F', metaKey: false, ctrlKey: false, shiftKey: false, altKey: false })).toBe('fullscreen')
    expect(diagramShortcutAction({ key: 'F', metaKey: false, ctrlKey: false, shiftKey: true, altKey: false })).toBe('fitView')
    expect(diagramShortcutAction({ key: 'f', metaKey: false, ctrlKey: false, shiftKey: true, altKey: false })).toBe('fitView')
  })

  it('maps L to toggleLifecycleBadges regardless of letter case', () => {
    expect(diagramShortcutAction({ key: 'l', metaKey: false, ctrlKey: false, shiftKey: false, altKey: false })).toBe('toggleLifecycleBadges')
    expect(diagramShortcutAction({ key: 'L', metaKey: false, ctrlKey: false, shiftKey: false, altKey: false })).toBe('toggleLifecycleBadges')
  })

  it('maps R to rerunLayout regardless of letter case, ignoring modified and repeated keydowns', () => {
    expect(diagramShortcutAction({ key: 'r', metaKey: false, ctrlKey: false, shiftKey: false, altKey: false })).toBe('rerunLayout')
    expect(diagramShortcutAction({ key: 'R', metaKey: false, ctrlKey: false, shiftKey: false, altKey: false })).toBe('rerunLayout')
    expect(diagramShortcutAction({ key: 'r', metaKey: true, ctrlKey: false, shiftKey: false, altKey: false })).toBeNull()
    expect(diagramShortcutAction({ key: 'r', metaKey: false, ctrlKey: true, shiftKey: false, altKey: false })).toBeNull()
    expect(diagramShortcutAction({ key: 'R', metaKey: false, ctrlKey: false, shiftKey: true, altKey: false })).toBeNull()
    expect(diagramShortcutAction({ key: 'r', metaKey: false, ctrlKey: false, shiftKey: false, altKey: false, repeat: true })).toBeNull()
  })

  it('ignores modified shortcuts, repeated keydowns, and unrelated keys', () => {
    expect(diagramShortcutAction({ key: 'f', metaKey: true, ctrlKey: false, shiftKey: false, altKey: false })).toBeNull()
    expect(diagramShortcutAction({ key: 'f', metaKey: false, ctrlKey: true, shiftKey: false, altKey: false })).toBeNull()
    expect(diagramShortcutAction({ key: 'f', metaKey: false, ctrlKey: false, shiftKey: false, altKey: true })).toBeNull()
    expect(diagramShortcutAction({ key: 'F', metaKey: true, ctrlKey: false, shiftKey: true, altKey: false })).toBeNull()
    expect(diagramShortcutAction({ key: 'f', metaKey: false, ctrlKey: false, shiftKey: false, altKey: false, repeat: true })).toBeNull()
    expect(diagramShortcutAction({ key: 'l', metaKey: true, ctrlKey: false, shiftKey: false, altKey: false })).toBeNull()
    expect(diagramShortcutAction({ key: 'l', metaKey: false, ctrlKey: true, shiftKey: false, altKey: false })).toBeNull()
    expect(diagramShortcutAction({ key: 'l', metaKey: false, ctrlKey: false, shiftKey: true, altKey: false })).toBeNull()
    expect(diagramShortcutAction({ key: 'l', metaKey: false, ctrlKey: false, shiftKey: false, altKey: true })).toBeNull()
    expect(diagramShortcutAction({ key: 'l', metaKey: false, ctrlKey: false, shiftKey: false, altKey: false, repeat: true })).toBeNull()
    expect(diagramShortcutAction({ key: 'g', metaKey: false, ctrlKey: false, shiftKey: false, altKey: false })).toBeNull()
  })
})

describe('native fullscreen helpers', () => {
  it('reads standard and webkit fullscreen elements', () => {
    const el = {} as Element
    expect(getFullscreenElement({})).toBeNull()
    expect(getFullscreenElement({ fullscreenElement: el })).toBe(el)
    expect(getFullscreenElement({ webkitFullscreenElement: el })).toBe(el)
  })

  it('detects support across standard, webkit, and unsupported mobile/iOS environments', () => {
    expect(isNativeFullscreenSupported({ fullscreenEnabled: false }, {})).toBe(false)
    expect(isNativeFullscreenSupported({ fullscreenEnabled: false }, { requestFullscreen: async () => {} })).toBe(false)
    expect(isNativeFullscreenSupported({ fullscreenEnabled: true }, { requestFullscreen: async () => {} })).toBe(true)
    expect(isNativeFullscreenSupported({ webkitFullscreenEnabled: true }, { webkitRequestFullscreen: () => {} })).toBe(true)
    expect(isNativeFullscreenSupported({ webkitFullscreenEnabled: false }, { webkitRequestFullscreen: () => {} })).toBe(false)
  })

  it('returns false without throwing when native fullscreen is unsupported or rejects', async () => {
    expect(await requestNativeFullscreen({ fullscreenEnabled: false }, {})).toBe(false)
    expect(
      await requestNativeFullscreen(
        { fullscreenEnabled: true },
        { requestFullscreen: async () => { throw new Error('NotAllowedError') } },
      ),
    ).toBe(false)

    const standardReq = vi.fn(async () => {})
    expect(await requestNativeFullscreen({ fullscreenEnabled: true }, { requestFullscreen: standardReq })).toBe(true)
    expect(standardReq).toHaveBeenCalledOnce()

    const webkitReq = vi.fn(() => {})
    expect(await requestNativeFullscreen({}, { webkitRequestFullscreen: webkitReq })).toBe(true)
    expect(webkitReq).toHaveBeenCalledOnce()
  })

  it('exits standard or webkit fullscreen and handles errors safely', async () => {
    const el = {} as Element
    const exit = vi.fn(async () => {})
    expect(await exitNativeFullscreen({ fullscreenElement: el, exitFullscreen: exit })).toBe(true)
    expect(exit).toHaveBeenCalledOnce()

    const webkitExit = vi.fn(() => {})
    expect(await exitNativeFullscreen({ webkitFullscreenElement: el, webkitExitFullscreen: webkitExit })).toBe(true)
    expect(webkitExit).toHaveBeenCalledOnce()

    expect(
      await exitNativeFullscreen({
        fullscreenElement: el,
        exitFullscreen: async () => {
          throw new Error('failed')
        },
      }),
    ).toBe(false)
    expect(await exitNativeFullscreen({})).toBe(false)
  })
})

describe('viewportAnchoredAfterSpacing', () => {
  it('resolves nested node positions into absolute flow coordinates and identifies leaves', () => {
    const boxes = computeAbsoluteBoxes([
      { id: 'outer', type: 'container', position: { x: 100, y: 50 }, width: 400, height: 300, data: { collapsed: false } },
      { id: 'inner', type: 'container', parentId: 'outer', position: { x: 20, y: 45 }, width: 250, height: 150, data: { collapsed: false } },
      { id: 'comp', type: 'component', parentId: 'inner', position: { x: 15, y: 45 }, width: 196, height: 64 },
      { id: 'collapsed', type: 'container', position: { x: 600, y: 50 }, width: 228, height: 72, data: { collapsed: true } },
    ])

    expect(boxes.get('comp')).toEqual({ x: 135, y: 140, width: 196, height: 64, isLeaf: true })
    expect(boxes.get('outer')?.isLeaf).toBe(false)
    expect(boxes.get('collapsed')?.isLeaf).toBe(true)
  })

  it('pans the viewport by the visible leaf nodes centroid shift while keeping zoom fixed', () => {
    const prevBoxes = computeAbsoluteBoxes([
      { id: 'in-view-a', type: 'component', position: { x: 100, y: 100 }, width: 200, height: 60 },
      { id: 'in-view-b', type: 'component', position: { x: 100, y: 200 }, width: 200, height: 60 },
      { id: 'off-screen', type: 'component', position: { x: 2000, y: 2000 }, width: 200, height: 60 },
    ])
    const nextBoxes = computeAbsoluteBoxes([
      { id: 'in-view-a', type: 'component', position: { x: 180, y: 140 }, width: 200, height: 60 },
      { id: 'in-view-b', type: 'component', position: { x: 180, y: 320 }, width: 200, height: 60 },
      { id: 'off-screen', type: 'component', position: { x: 4000, y: 4000 }, width: 200, height: 60 },
    ])
    // Viewport sees flow rect [0..500, 0..400] at zoom 2.
    // Visible leaves centroid shifts from (200, 180) to (280, 260) => dx = +80, dy = +80.
    const next = viewportAnchoredAfterSpacing({
      prevBoxes,
      nextBoxes,
      viewport: { x: 0, y: 0, zoom: 2 },
      viewportSize: { width: 1000, height: 800 },
    })

    expect(next).toEqual({ x: -160, y: -160, zoom: 2 })
  })

  it('falls back to all common leaves when no node intersects the viewport', () => {
    const prevBoxes = computeAbsoluteBoxes([
      { id: 'a', type: 'component', position: { x: 1000, y: 1000 }, width: 100, height: 50 },
    ])
    const nextBoxes = computeAbsoluteBoxes([
      { id: 'a', type: 'component', position: { x: 1120, y: 1060 }, width: 100, height: 50 },
    ])
    const next = viewportAnchoredAfterSpacing({
      prevBoxes,
      nextBoxes,
      viewport: { x: 0, y: 0, zoom: 0.5 },
      viewportSize: { width: 400, height: 300 },
    })

    expect(next).toEqual({ x: -60, y: -30, zoom: 0.5 })
  })
})

describe('viewportFittingBounds', () => {
  it('uses component-relative flow padding in the middle range', () => {
    const bounds = { x: 0, y: 0, width: 1902, height: 800 }
    const size = { width: 1000, height: 800 }
    const viewport = viewportFittingBounds(bounds, size)
    const expectedZoom = size.width / (bounds.width + FIT_FLOW_PADDING * 2)
    expect(viewport.zoom).toBeCloseTo(expectedZoom, 6)
    const leftMargin = viewport.x + bounds.x * viewport.zoom
    const rightMargin = size.width - (leftMargin + bounds.width * viewport.zoom)
    expect(leftMargin).toBeCloseTo(FIT_FLOW_PADDING * viewport.zoom, 6)
    expect(rightMargin).toBeCloseTo(FIT_FLOW_PADDING * viewport.zoom, 6)
  })

  it('clamps padding up to FIT_PADDING_MIN_PX on very large busy diagrams', () => {
    const bounds = { x: 0, y: 0, width: 8000, height: 3000 }
    const size = { width: 1600, height: 900 }
    const viewport = viewportFittingBounds(bounds, size)
    const leftMargin = viewport.x + bounds.x * viewport.zoom
    const rightMargin = size.width - (leftMargin + bounds.width * viewport.zoom)
    expect(leftMargin).toBeCloseTo(FIT_PADDING_MIN_PX, 6)
    expect(rightMargin).toBeCloseTo(FIT_PADDING_MIN_PX, 6)
  })

  it('clamps padding down to FIT_PADDING_MAX_PX when the diagram nearly fills the viewport', () => {
    // Width-limited at zoom 1 after the padding ceiling: (1200 - 2*40) / 1120 = 1.
    const bounds = { x: 0, y: 0, width: 1120, height: 720 }
    const size = { width: 1200, height: 800 }
    const viewport = viewportFittingBounds(bounds, size)
    expect(viewport.zoom).toBeCloseTo(1, 6)
    const leftMargin = viewport.x + bounds.x * viewport.zoom
    const rightMargin = size.width - (leftMargin + bounds.width * viewport.zoom)
    expect(leftMargin).toBeCloseTo(FIT_PADDING_MAX_PX, 6)
    expect(rightMargin).toBeCloseTo(FIT_PADDING_MAX_PX, 6)
  })

  it('caps fit zoom at FIT_VIEW_MAX_ZOOM so small diagrams stay natural-sized on large screens', () => {
    const bounds = { x: 0, y: 0, width: 400, height: 200 }
    const size = { width: 2560, height: 1440 }
    const viewport = viewportFittingBounds(bounds, size)
    expect(viewport.zoom).toBe(FIT_VIEW_MAX_ZOOM)
    const center = viewportCenterInFlow(viewport, size)
    expect(center.x).toBeCloseTo(bounds.x + bounds.width / 2, 6)
    expect(center.y).toBeCloseTo(bounds.y + bounds.height / 2, 6)
  })

  it('gives tall and wide busy diagrams the same screen-pixel edge margin regardless of viewport aspect ratio', () => {
    const size = { width: 2560, height: 1000 }
    const wide = { x: 0, y: 0, width: 10000, height: 2000 }
    const tall = { x: 0, y: 0, width: 2000, height: 5000 }

    const wideVp = viewportFittingBounds(wide, size)
    const tallVp = viewportFittingBounds(tall, size)

    const wideSideMargin = wideVp.x
    const tallTopMargin = tallVp.y
    expect(wideSideMargin).toBeCloseTo(FIT_PADDING_MIN_PX, 6)
    expect(tallTopMargin).toBeCloseTo(FIT_PADDING_MIN_PX, 6)
  })

  it('computes uniform screen-pixel padding matching viewportFittingBounds', () => {
    const size = { width: 1000, height: 800 }
    const medium = { width: 1902, height: 800 }
    const mediumVp = viewportFittingBounds({ x: 0, y: 0, ...medium }, size)
    expect(fitPaddingPxForBounds(medium, size)).toBeCloseTo(FIT_FLOW_PADDING * mediumVp.zoom, 6)
    expect(fitPaddingPxForBounds({ width: 8000, height: 3000 }, size)).toBe(FIT_PADDING_MIN_PX)
    expect(fitPaddingPxForBounds({ width: 400, height: 200 }, size)).toBe(FIT_PADDING_MAX_PX)
  })

  it('computes diagram bounds from absolute node boxes', () => {
    const boxes = computeAbsoluteBoxes([
      { id: 'g', type: 'container', position: { x: 10, y: 20 }, width: 300, height: 200 },
      { id: 'a', type: 'component', parentId: 'g', position: { x: 20, y: 40 }, width: 100, height: 50 },
      { id: 'b', type: 'component', position: { x: 400, y: 100 }, width: 100, height: 50 },
    ])
    expect(boundsOfBoxes(boxes.values())).toEqual({ x: 10, y: 20, width: 490, height: 200 })
    expect(boundsOfBoxes([])).toBeUndefined()
  })
})

describe('shouldShowComponentDescription and enterNodeHover', () => {
  it('shows the description pop-up only when the node is hovered with details active and a non-empty description', () => {
    expect(
      shouldShowComponentDescription({
        nodeId: 'api',
        hoveredNode: { id: 'api', showDetails: true },
        description: 'API service',
      }),
    ).toBe(true)
    expect(
      shouldShowComponentDescription({
        nodeId: 'api',
        hoveredNode: { id: 'api', showDetails: false },
        description: 'API service',
      }),
    ).toBe(false)
    expect(
      shouldShowComponentDescription({
        nodeId: 'api',
        hoveredNode: { id: 'other', showDetails: true },
        description: 'API service',
      }),
    ).toBe(false)
    expect(
      shouldShowComponentDescription({
        nodeId: 'api',
        hoveredNode: null,
        description: 'API service',
      }),
    ).toBe(false)
    expect(
      shouldShowComponentDescription({
        nodeId: 'api',
        hoveredNode: { id: 'api', showDetails: true },
      }),
    ).toBe(false)
    expect(
      shouldShowComponentDescription({
        nodeId: 'api',
        hoveredNode: { id: 'api', showDetails: true },
        description: '   ',
      }),
    ).toBe(false)
  })

  it('keeps details shown for the same node once revealed and resets when moving to a different node without Shift', () => {
    const shown = enterNodeHover(null, 'api', true)
    expect(shown).toEqual({ id: 'api', showDetails: true })
    expect(enterNodeHover(shown, 'api', false)).toEqual({ id: 'api', showDetails: true })
    expect(enterNodeHover(shown, 'db', false)).toEqual({ id: 'db', showDetails: false })
    expect(enterNodeHover(shown, 'db', true)).toEqual({ id: 'db', showDetails: true })
  })
})

describe('enterEdgeHover', () => {
  const point = { x: 10, y: 20 }
  const clientPoint = { x: 100, y: 200 }

  it('keeps details shown when transitioning within the same connection without Shift and resets for a different connection', () => {
    const shown = enterEdgeHover(null, { id: 'e1', origin: 'line', point, clientPoint, shiftKey: true })
    expect(shown.showDetails).toBe(true)
    expect(shown.hideCursor).toBe(true)

    const sameEdgeWithoutShift = enterEdgeHover(shown, { id: 'e1', origin: 'label', point, clientPoint, shiftKey: false })
    expect(sameEdgeWithoutShift.showDetails).toBe(true)
    expect(sameEdgeWithoutShift.hideCursor).toBe(false)

    const otherEdgeWithoutShift = enterEdgeHover(shown, { id: 'e2', origin: 'line', point, clientPoint, shiftKey: false })
    expect(otherEdgeWithoutShift.showDetails).toBe(false)
    expect(otherEdgeWithoutShift.hideCursor).toBe(false)
  })
})

describe('edgeHoverDescriptions', () => {
  it('returns undefined when no connection has a non-empty description', () => {
    expect(edgeHoverDescriptions([])).toBeUndefined()
    expect(edgeHoverDescriptions([{ name: 'Reads', description: '   \n  ' }])).toBeUndefined()
  })

  it('normalizes line breaks and filters out empty descriptions', () => {
    expect(
      edgeHoverDescriptions([{ name: 'Reads', description: ' Queries orders\n  table\r\nfor active items ' }]),
    ).toEqual([{ name: 'Reads', description: 'Queries orders table for active items' }])
    expect(
      edgeHoverDescriptions([
        { name: 'Reads', description: 'Queries\norders' },
        { name: 'Writes', description: '' },
      ]),
    ).toEqual([{ name: 'Reads', description: 'Queries orders' }])
  })

  it('returns structured items for multiple connections without trailing colons or line breaks', () => {
    expect(
      edgeHoverDescriptions([
        { name: 'Reads', description: 'Queries\norders' },
        { name: 'Writes', description: 'Inserts\r\nnew orders' },
      ]),
    ).toEqual([
      { name: 'Reads', description: 'Queries orders' },
      { name: 'Writes', description: 'Inserts new orders' },
    ])
  })
})

describe('touch hover suppression and long press controller', () => {
  it('suppresses synthesized mouse hover only when the last pointer type is touch', () => {
    expect(shouldSuppressMouseHover('touch')).toBe(true)
    expect(shouldSuppressMouseHover('mouse')).toBe(false)
    expect(shouldSuppressMouseHover('pen')).toBe(false)
    expect(shouldSuppressMouseHover(null)).toBe(false)
  })

  it('checks pointer movement against the long-press threshold', () => {
    expect(hasExceededLongPressThreshold({ x: 100, y: 100 }, { x: 100 + LONG_PRESS_MOVE_THRESHOLD_PX, y: 100 })).toBe(
      false,
    )
    expect(hasExceededLongPressThreshold({ x: 100, y: 100 }, { x: 100 + LONG_PRESS_MOVE_THRESHOLD_PX + 1, y: 100 })).toBe(
      true,
    )
  })

  it('triggers after the delay for a stationary touch and suppresses touchmove, contextmenu, and release click once', () => {
    vi.useFakeTimers()
    try {
      const onTrigger = vi.fn()
      const onSuppressNextClick = vi.fn()
      const controller = createLongPressController({ onTrigger, onSuppressNextClick })

      controller.start(1, { x: 100, y: 100 }, { kind: 'node', id: 'api' })
      expect(controller.shouldSuppressContextMenu()).toBe(true)
      expect(controller.shouldSuppressTouchMove()).toBe(false)

      // Small finger jitter within threshold does not cancel the long press.
      controller.move(1, { x: 104, y: 103 })
      vi.advanceTimersByTime(LONG_PRESS_DELAY_MS - 1)
      expect(onTrigger).not.toHaveBeenCalled()

      vi.advanceTimersByTime(1)
      expect(onTrigger).toHaveBeenCalledTimes(1)
      expect(onTrigger).toHaveBeenCalledWith({ kind: 'node', id: 'api' })
      expect(controller.shouldSuppressTouchMove()).toBe(true)
      expect(controller.shouldSuppressContextMenu()).toBe(true)

      // Ending twice (e.g. pointerup followed by touchend) only suppresses one click.
      controller.end(1)
      controller.end()
      expect(onSuppressNextClick).toHaveBeenCalledTimes(1)
      expect(controller.shouldSuppressTouchMove()).toBe(false)
      expect(controller.shouldSuppressContextMenu()).toBe(false)
    } finally {
      vi.useRealTimers()
    }
  })

  it('cancels on short tap, excessive movement, or cancel without triggering or suppressing click', () => {
    vi.useFakeTimers()
    try {
      const onTrigger = vi.fn()
      const onSuppressNextClick = vi.fn()
      const controller = createLongPressController({ onTrigger, onSuppressNextClick })

      // Short tap
      controller.start(1, { x: 50, y: 50 }, { kind: 'node', id: 'api' })
      vi.advanceTimersByTime(150)
      controller.end(1)
      vi.advanceTimersByTime(LONG_PRESS_DELAY_MS)
      expect(onTrigger).not.toHaveBeenCalled()
      expect(onSuppressNextClick).not.toHaveBeenCalled()

      // Excessive movement
      controller.start(2, { x: 50, y: 50 }, { kind: 'edge', id: 'e1', origin: 'line', clientPoint: { x: 50, y: 50 } })
      controller.move(2, { x: 50 + LONG_PRESS_MOVE_THRESHOLD_PX + 2, y: 50 })
      vi.advanceTimersByTime(LONG_PRESS_DELAY_MS)
      controller.end(2)
      expect(onTrigger).not.toHaveBeenCalled()
      expect(onSuppressNextClick).not.toHaveBeenCalled()

      // Explicit cancel (e.g. second finger / pinch)
      controller.start(3, { x: 50, y: 50 }, { kind: 'edge', id: 'e1', origin: 'label', clientPoint: { x: 50, y: 50 } })
      controller.cancel()
      vi.advanceTimersByTime(LONG_PRESS_DELAY_MS)
      controller.end(3)
      expect(onTrigger).not.toHaveBeenCalled()
      expect(onSuppressNextClick).not.toHaveBeenCalled()
    } finally {
      vi.useRealTimers()
    }
  })
})

describe('layout caching and measured preservation', () => {
  it('caches layout boxes by graph identity, layout kind, and clamped spacing', () => {
    const cache = createLayoutCache()
    const g1 = { nodes: [], edges: [] }
    const g2 = { nodes: [], edges: [] }
    const stressBoxes = new Map([['a', { x: 0, y: 0, width: 196, height: 64 }]])
    const layeredBoxes = new Map([['a', { x: 30, y: 60, width: 196, height: 64 }]])

    cache.set(g1, 'stress+grid', 1, stressBoxes)
    cache.set(g1, 'layered-down', 1.24, layeredBoxes)

    expect(cache.get(g1, 'stress+grid', 1)).toBe(stressBoxes)
    // Clamped spacing rounds to 1 decimal place so equivalent spacings hit the same entry.
    expect(cache.get(g1, 'layered-down', 1.2)).toBe(layeredBoxes)
    expect(cache.get(g1, 'stress+grid', 1.5)).toBeUndefined()
    // A new projected graph (e.g. after collapse, perspective, or YAML change) misses cleanly.
    expect(cache.get(g2, 'stress+grid', 1)).toBeUndefined()
  })

  it('preserves measured dimensions only when node type, target size, and container collapse state match', () => {
    const prevComponent = {
      type: 'component',
      width: 196,
      height: 64,
      measured: { width: 196, height: 64 },
      data: { label: 'API' },
    }
    expect(
      preservedNodeMeasured(prevComponent, { type: 'component', width: 196, height: 64, data: { label: 'API' } }),
    ).toEqual({ width: 196, height: 64 })
    expect(
      preservedNodeMeasured(prevComponent, { type: 'component', width: 220, height: 64, data: { label: 'API' } }),
    ).toBeUndefined()
    expect(
      preservedNodeMeasured(prevComponent, { type: 'container', width: 196, height: 64, data: { label: 'API', collapsed: false, memberCount: 1 } }),
    ).toBeUndefined()
    expect(
      preservedNodeMeasured({ ...prevComponent, measured: undefined }, { type: 'component', width: 196, height: 64, data: { label: 'API' } }),
    ).toBeUndefined()

    const prevContainer = {
      type: 'container',
      width: 228,
      height: 72,
      measured: { width: 228, height: 72 },
      data: { label: 'Group', collapsed: true, memberCount: 2 },
    }
    expect(
      preservedNodeMeasured(prevContainer, {
        type: 'container',
        width: 228,
        height: 72,
        data: { label: 'Group', collapsed: true, memberCount: 2 },
      }),
    ).toEqual({ width: 228, height: 72 })
    expect(
      preservedNodeMeasured(prevContainer, {
        type: 'container',
        width: 228,
        height: 72,
        data: { label: 'Group', collapsed: false, memberCount: 2 },
      }),
    ).toBeUndefined()
  })

  it('detects when rerun layout nodes are unchanged versus moved, resized, or restored', () => {
    const base = [
      { id: 'a', type: 'component', parentId: undefined, position: { x: 0, y: 0 }, width: 196, height: 64 },
      { id: 'b', type: 'component', parentId: 'g1', position: { x: 15, y: 45 }, width: 196, height: 64 },
    ]
    expect(areLayoutNodesUnchanged(base, base.map((n) => ({ ...n, position: { ...n.position } })))).toBe(true)
    expect(areLayoutNodesUnchanged(base, [{ ...base[0], position: { x: 30, y: 0 } }, base[1]])).toBe(false)
    expect(areLayoutNodesUnchanged(base, [base[0]])).toBe(false)
    expect(areLayoutNodesUnchanged(base, [base[0], { ...base[1], height: 80 }])).toBe(false)
  })

  it('reuses untouched node references during same-graph reruns unless moved, resized, or selected', () => {
    const prev = {
      id: 'a',
      type: 'component',
      zIndex: 10,
      position: { x: 0, y: 0 },
      width: 196,
      height: 64,
      measured: { width: 196, height: 64 },
      data: { label: 'API' },
    }
    const nextSame = { ...prev, data: { label: 'API' } }
    expect(reuseUnchangedRerunNode(prev, nextSame)).toBe(prev)

    const nextMoved = { ...nextSame, position: { x: 30, y: 0 } }
    expect(reuseUnchangedRerunNode(prev, nextMoved)).toBe(nextMoved)

    const prevSelected = { ...prev, selected: true }
    expect(reuseUnchangedRerunNode(prevSelected, nextSame)).toBe(nextSame)
  })
})

