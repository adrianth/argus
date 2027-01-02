import { NodeChangeset } from '@xyflow/react'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { CONTAINER_PADDING, containerTopPadding } from '../layout'
import {
  advanceEdgeHoverOnMove,
  advanceNodeHoverOnMove,
  areLayoutNodesUnchanged,
  attachViewportGestures,
  boundsOfBoxes,
  collapsedContainersHoldingSelection,
  collectAncestorContainerIds,
  componentsToSelectAll,
  computeAbsoluteBoxes,
  computeEdgeZIndex,
  computeNodeZIndex,
  computeReadableFocusViewport,
  constrainViewportToDiagram,
  countSelectedComponents,
  createDragContainerFitController,
  createFullscreenRecenterController,
  createHoverDetailsTimer,
  createLayoutCache,
  createLongPressController,
  createViewportMotionGuard,
  diagramShortcutAction,
  DiagramDocInfo,
  DiagramOverlaysMenuPanel,
  DiagramTopRightControls,
  DRAG_FIT_DEBOUNCE_MS,
  HOVER_DETAILS_DELAY_MS,
  edgeArrowSize,
  edgeHoverDescriptions,
  edgeLinkDirection,
  edgeStrokeColor,
  enterEdgeHover,
  enterNodeHover,
  exitNativeFullscreen,
  FIT_FLOW_PADDING,
  FIT_PADDING_MAX_PX,
  FIT_PADDING_MIN_PX,
  FIT_VIEW_MAX_ZOOM,
  fitContainersInNodes,
  fitPaddingPxForBounds,
  focusMarginPx,
  getConnectedNodeIds,
  getFitViewSelectionNodeIds,
  getFullscreenElement,
  getSelectedComponentNames,
  getSelectedNodeState,
  hasExceededLongPressThreshold,
  isEdgeDimmedByContainerHover,
  isEdgeDimmedBySelection,
  isEdgeSelected,
  isNodeBadgeTarget,
  isIosPlatform,
  isMacPlatform,
  isNativeFullscreenSupported,
  isPointInNodeRect,
  isZoomWheelModifier,
  LONG_PRESS_DELAY_MS,
  LONG_PRESS_MOVE_THRESHOLD_PX,
  MAX_ZOOM,
  MIN_ZOOM,
  multiSelectionAfterBoxChanges,
  multiSelectionAfterNodeClick,
  pinchViewport,
  preservedNodeMeasured,
  reconcilePostFitDragChanges,
  requestNativeFullscreen,
  resolveEdgeHoverPoint,
  resolveEdgeHoverState,
  resolveHoveredNodeId,
  resolveOptionEdgeTargetNodeId,
  reuseUnchangedRerunNode,
  SELECTION_FIT_BOUNDARY_PADDING_PX,
  selectionAfterNodeClick,
  selectionFitMaxZoom,
  shouldAnimateLayoutTransition,
  shouldHideEdgeHoverCursor,
  shouldShowComponentDescription,
  shouldSuppressMouseHover,
  takeNodeSelectChanges,
  viewportAnchoredAfterSpacing,
  viewportCenterInFlow,
  viewportFittingBounds,
  viewportKeepingCenter,
  viewportPannedToKeepInView,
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

  it('preserves fitted and zoomed views across continuous canvas resizes from smaller to bigger monitors', () => {
    vi.useFakeTimers()
    try {
      let size = { width: 0, height: 0 }
      const diagramBounds = { x: 0, y: 0, width: 2000, height: 1200 }
      let viewport = { x: 0, y: 0, zoom: 1 }
      let resizeContext: {
        fitBounds?: { x: number; y: number; width: number; height: number }
        shouldPreserve?: boolean
      } | null = { fitBounds: diagramBounds }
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
        getResizeContext: () => resizeContext,
        settleMs: 1000,
      })

      // Initial 0x0 -> WxH mount resize is ignored.
      resizeTo({ width: 1280, height: 720 })
      expect(viewport).toEqual({ x: 0, y: 0, zoom: 1 })

      // Diagram is fitted on the smaller monitor.
      viewport = viewportFittingBounds(diagramBounds, size)
      const smallFit = { ...viewport }

      // Moving to a bigger monitor keeps the diagram fitted and centered.
      resizeTo({ width: 2560, height: 1440 })
      const bigFit = viewportFittingBounds(diagramBounds, size)
      expect(viewport.zoom).toBeCloseTo(bigFit.zoom, 6)
      expect(viewport.x).toBeCloseTo(bigFit.x, 6)
      expect(viewport.y).toBeCloseTo(bigFit.y, 6)

      // Returning to the smaller size within the settle window restores the exact original viewport.
      resizeTo({ width: 1280, height: 720 })
      expect(viewport).toEqual(smallFit)

      // Moving to an extra-large monitor stays capped at FIT_VIEW_MAX_ZOOM because the baseline was fitted.
      resizeTo({ width: 3840, height: 2160 })
      const hugeFit = viewportFittingBounds(diagramBounds, size)
      expect(hugeFit.zoom).toBe(FIT_VIEW_MAX_ZOOM)
      expect(viewport.zoom).toBeCloseTo(hugeFit.zoom, 6)
      expect(viewport.x).toBeCloseTo(hugeFit.x, 6)
      expect(viewport.y).toBeCloseTo(hugeFit.y, 6)

      // After settleMs, the passive session resets so future resizes capture the latest viewport/bounds.
      vi.advanceTimersByTime(1000)

      // When zoomed in on a detail, resizing to a larger monitor scales proportionally around the same center.
      resizeTo({ width: 1280, height: 720 })
      viewport = { x: -400, y: -250, zoom: 1.5 }
      const detailCenter = viewportCenterInFlow(viewport, size)
      // Explicit cancel clears any session while keeping the resize listener alive.
      controller.cancel()
      resizeTo({ width: 1920, height: 1080 })
      expect(viewport.zoom).toBeCloseTo(1.5 * 1.5, 6)
      expect(viewportCenterInFlow(viewport, size).x).toBeCloseTo(detailCenter.x, 6)
      expect(viewportCenterInFlow(viewport, size).y).toBeCloseTo(detailCenter.y, 6)

      // Resizing is ignored when getResizeContext opts out (e.g. pending layout or active drag).
      vi.advanceTimersByTime(1000)
      const optedOutViewport = { ...viewport }
      resizeContext = null
      resizeTo({ width: 1400, height: 900 })
      expect(viewport).toEqual(optedOutViewport)
      resizeContext = { fitBounds: diagramBounds, shouldPreserve: false }
      resizeTo({ width: 1600, height: 1000 })
      expect(viewport).toEqual(optedOutViewport)

      // dispose() stops listening to further resizes.
      resizeContext = { fitBounds: diagramBounds }
      controller.dispose()
      resizeTo({ width: 2000, height: 1200 })
      expect(viewport).toEqual(optedOutViewport)
    } finally {
      vi.useRealTimers()
    }
  })

  it('ignores canvas resizes when the outer container size is unchanged (e.g. sidebar show/hide or drag-resize)', () => {
    vi.useFakeTimers()
    try {
      let outerSize = { width: 1280, height: 720 }
      let canvasSize = { width: 1280, height: 720 }
      const diagramBounds = { x: 0, y: 0, width: 2000, height: 1200 }
      let viewport = viewportFittingBounds(diagramBounds, canvasSize)
      const listeners = new Set<(s: typeof canvasSize, prev: typeof canvasSize) => void>()
      const viewportStore: FullscreenViewportStore = {
        getState: () => canvasSize,
        subscribe: (fn) => {
          listeners.add(fn)
          return () => listeners.delete(fn)
        },
      }
      const resizeCanvasTo = (next: typeof canvasSize) => {
        const prev = canvasSize
        canvasSize = next
        listeners.forEach((fn) => fn(canvasSize, prev))
      }

      const controller = createFullscreenRecenterController({
        viewportStore,
        getViewport: () => viewport,
        setViewport: (next) => {
          viewport = next
        },
        getResizeContext: () => ({ fitBounds: diagramBounds }),
        getOuterSize: () => outerSize,
        settleMs: 1000,
      })

      // Sidebar opens / hides / drag-resizes: canvas width changes while outer container stays 1280x720.
      const initialViewport = { ...viewport }
      resizeCanvasTo({ width: 900, height: 720 })
      expect(viewport).toEqual(initialViewport)
      resizeCanvasTo({ width: 820, height: 720 })
      expect(viewport).toEqual(initialViewport)
      resizeCanvasTo({ width: 1280, height: 720 })
      expect(viewport).toEqual(initialViewport)

      // Subpixel jitter on outer container (<= 0.5px) is also ignored.
      outerSize = { width: 1280.4, height: 719.7 }
      resizeCanvasTo({ width: 900, height: 720 })
      expect(viewport).toEqual(initialViewport)

      // Outer container grows (e.g. window resize or Diagnostics collapse) with sidebar still open:
      // viewport is preserved by scaling around the current center.
      const centerBeforeOuterResize = viewportCenterInFlow(viewport, canvasSize)
      outerSize = { width: 1920, height: 1080 }
      resizeCanvasTo({ width: 1540, height: 1080 })
      const expectedScale = Math.min(1540 / 900, 1080 / 720)
      expect(viewport.zoom).toBeCloseTo(initialViewport.zoom * expectedScale, 6)
      expect(viewportCenterInFlow(viewport, canvasSize).x).toBeCloseTo(centerBeforeOuterResize.x, 6)
      expect(viewportCenterInFlow(viewport, canvasSize).y).toBeCloseTo(centerBeforeOuterResize.y, 6)

      // Sidebar toggle during the active 1s passive settle window does NOT apply the previous session.
      const afterOuterResize = { ...viewport }
      resizeCanvasTo({ width: 1920, height: 1080 })
      expect(viewport).toEqual(afterOuterResize)

      // Fitted diagram stays fitted when the outer container grows.
      viewport = viewportFittingBounds(diagramBounds, canvasSize)
      outerSize = { width: 2560, height: 1440 }
      resizeCanvasTo({ width: 2180, height: 1440 })
      const expectedFit = viewportFittingBounds(diagramBounds, canvasSize)
      expect(viewport.zoom).toBeCloseTo(expectedFit.zoom, 6)
      expect(viewport.x).toBeCloseTo(expectedFit.x, 6)
      expect(viewport.y).toBeCloseTo(expectedFit.y, 6)
      vi.advanceTimersByTime(1000)

      // Explicit fullscreen transition still runs even if outerSize did not change beforehand.
      const center = viewportCenterInFlow(viewport, canvasSize)
      controller.onFullscreenChange(center, {
        scaleFrom: { width: canvasSize.width, height: canvasSize.height, zoom: viewport.zoom },
        fitBounds: diagramBounds,
      })
      outerSize = { width: 2560, height: 1440 }
      resizeCanvasTo({ width: 2560, height: 1440 })
      const fsFit = viewportFittingBounds(diagramBounds, canvasSize)
      expect(viewport.zoom).toBeCloseTo(fsFit.zoom, 6)

      // After explicit transition finishes, a sidebar open at the new outer size (2560x1440) is ignored.
      vi.advanceTimersByTime(1000)
      const afterFs = { ...viewport }
      resizeCanvasTo({ width: 2180, height: 1440 })
      expect(viewport).toEqual(afterFs)

      controller.dispose()
    } finally {
      vi.useRealTimers()
    }
  })
})

describe('Diagram node click selection', () => {
  it('unselects only the last clicked entity when multiple entities or containers are selected', () => {
    const multi = new Set(['comp-a', 'container-b', 'comp-c'])
    const selection = { type: 'entity' as const, id: 'comp-c' }

    expect(selectionAfterNodeClick({ id: 'comp-c', selected: true }, selection)).toBeNull()
    expect([...multiSelectionAfterNodeClick(multi, { id: 'comp-c', selected: true }, 'comp-c', false)]).toEqual([
      'comp-a',
      'container-b',
    ])
  })

  it('unselects only the clicked entity and preserves panel selection when another selected entity is clicked', () => {
    const multi = new Set(['comp-a', 'container-b', 'comp-c'])
    const selection = { type: 'entity' as const, id: 'comp-c' }

    expect(selectionAfterNodeClick({ id: 'container-b', selected: true }, selection)).toBeUndefined()
    expect([...multiSelectionAfterNodeClick(multi, { id: 'container-b', selected: true }, 'comp-c', true)]).toEqual([
      'comp-a',
      'comp-c',
    ])
  })

  it('clears both multi and panel selection when the only selected entity is clicked', () => {
    const selection = { type: 'entity' as const, id: 'comp-a' }

    expect(selectionAfterNodeClick({ id: 'comp-a', selected: true }, selection)).toBeNull()
    expect([...multiSelectionAfterNodeClick(new Set(['comp-a']), { id: 'comp-a', selected: true }, 'comp-a', false)]).toEqual([])
  })

  it('leaves the multi-selection unchanged when clicking an entity selected only via the panel', () => {
    const multi = new Set(['comp-b'])
    expect(multiSelectionAfterNodeClick(multi, { id: 'comp-a', selected: true }, 'comp-a', false)).toBe(multi)
  })

  it('adds the clicked entity and a panel-selected entity when extending selection with a modifier click', () => {
    const selection = { type: 'entity' as const, id: 'comp-a' }

    expect(selectionAfterNodeClick({ id: 'comp-b', selected: false }, selection)).toEqual({
      type: 'entity',
      id: 'comp-b',
    })
    expect([...multiSelectionAfterNodeClick(new Set(['hidden-c']), { id: 'comp-b', selected: false }, 'comp-a', true)]).toEqual([
      'hidden-c',
      'comp-a',
      'comp-b',
    ])
  })

  it('replaces the whole multi-selection, including entities outside the view, on a plain click', () => {
    const selection = { type: 'entity' as const, id: 'comp-a' }

    expect(selectionAfterNodeClick({ id: 'comp-b', selected: false }, selection)).toEqual({
      type: 'entity',
      id: 'comp-b',
    })
    expect([...multiSelectionAfterNodeClick(new Set(['comp-a', 'hidden-c']), { id: 'comp-b', selected: false }, 'comp-a', false)]).toEqual([
      'comp-b',
    ])
  })
})

describe('box selection', () => {
  const nodes = [
    { id: 'outer', type: 'container' },
    { id: 'api::g1', type: 'component', data: { componentId: 'api' } },
    { id: 'api::g2', type: 'component', data: { componentId: 'api' } },
    { id: 'db', type: 'component' },
  ]

  it('removes React Flow select changes and returns the requested state per node', () => {
    const changes = new NodeChangeset([
      { id: 'a', type: 'select', selected: false },
      { id: 'c', type: 'select', selected: true },
      { id: 'c', type: 'position', position: { x: 10, y: 20 } },
    ])

    expect(takeNodeSelectChanges(changes)).toEqual(
      new Map([
        ['a', false],
        ['c', true],
      ]),
    )
    expect([...changes]).toEqual([{ id: 'c', type: 'position', position: { x: 10, y: 20 } }])
  })

  it('adds boxed entities by component ID to the selection the box started from', () => {
    const base = new Set(['hidden', 'db'])
    const next = multiSelectionAfterBoxChanges(nodes, base, base, new Map([['api::g1', true], ['outer', true], ['db', false]]))
    expect([...next].sort()).toEqual(['api', 'db', 'hidden', 'outer'])
  })

  it('keeps a boxed component while any of its nodes is inside the box and drops it once the box leaves', () => {
    const base = new Set<string>()
    const multi = new Set(['api'])
    expect(multiSelectionAfterBoxChanges(nodes, base, multi, new Map([['api::g2', false]]))).toBe(multi)
    expect([...multiSelectionAfterBoxChanges(nodes, base, multi, new Map([['api::g1', false], ['api::g2', false]]))]).toEqual([])
  })
})

describe('collapsedContainersHoldingSelection', () => {
  const groups = {
    outer: { id: 'outer', members: ['a'], children: ['inner'] },
    inner: { id: 'inner', members: ['b'], children: [] },
    other: { id: 'other', members: ['c'], children: [] },
  } as unknown as Parameters<typeof collapsedContainersHoldingSelection>[1]
  const nodes = [
    { id: 'outer', type: 'container', data: { collapsed: true } },
    { id: 'other', type: 'container', data: { collapsed: false } },
  ]

  it('marks collapsed containers whose hidden members or child groups are selected', () => {
    expect(collapsedContainersHoldingSelection(nodes, groups, new Set(['b']))).toEqual(new Set(['outer']))
    expect(collapsedContainersHoldingSelection(nodes, groups, new Set(['inner']))).toEqual(new Set(['outer']))
  })

  it('ignores expanded containers and unrelated selections', () => {
    expect(collapsedContainersHoldingSelection(nodes, groups, new Set(['c']))).toEqual(new Set())
    expect(collapsedContainersHoldingSelection(nodes, groups, new Set(['outer']))).toEqual(new Set())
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

describe('resolveHoveredNodeId', () => {
  const nodes = [
    { id: 'group-expanded', type: 'container', data: { collapsed: false } },
    { id: 'group-collapsed', type: 'container', data: { collapsed: true } },
    { id: 'comp-a', type: 'component', data: {} },
  ]

  it('returns the hovered ID for components and collapsed groups', () => {
    expect(resolveHoveredNodeId({ hoveredNodeId: 'comp-a', nodes })).toBe('comp-a')
    expect(resolveHoveredNodeId({ hoveredNodeId: 'group-collapsed', nodes })).toBe('group-collapsed')
  })

  it('returns null for expanded groups, missing IDs, or null so expanding a hovered collapsed group does not elevate its background above edges', () => {
    expect(resolveHoveredNodeId({ hoveredNodeId: 'group-expanded', nodes })).toBeNull()
    expect(resolveHoveredNodeId({ hoveredNodeId: 'missing', nodes })).toBeNull()
    expect(resolveHoveredNodeId({ hoveredNodeId: null, nodes })).toBeNull()
  })
})

describe('isEdgeDimmedByContainerHover', () => {
  it('dims connections that do not touch the hovered container', () => {
    expect(isEdgeDimmedByContainerHover({ containerHovered: true, overHoveredContainer: false, edgeSelected: false })).toBe(true)
    expect(isEdgeDimmedByContainerHover({ containerHovered: true, overHoveredContainer: true, edgeSelected: false })).toBe(false)
    expect(isEdgeDimmedByContainerHover({ containerHovered: false, overHoveredContainer: false, edgeSelected: false })).toBe(false)
  })

  it('keeps selected connections and connections of a selected component undimmed', () => {
    expect(isEdgeDimmedByContainerHover({ containerHovered: true, overHoveredContainer: false, edgeSelected: true })).toBe(false)
    expect(
      isEdgeDimmedByContainerHover({ containerHovered: true, overHoveredContainer: false, edgeSelected: false, linkDirection: 'incoming' }),
    ).toBe(false)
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
    // A bundle selected in another perspective highlights whichever edges carry its connections.
    expect(isEdgeSelected(edges[1], { type: 'bundle', edgeId: 'other', connectionIds: ['c3', 'c4'], source: 'x', target: 'y' })).toBe(true)
    expect(isEdgeSelected(edges[0], { type: 'bundle', edgeId: 'other', connectionIds: ['c3', 'c4'], source: 'x', target: 'y' })).toBe(false)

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

  it('keeps a selected component above its siblings in the same active container so its pop-up is not covered', () => {
    const selectedZ = computeNodeZIndex(
      { type: 'component', zIndex: 10 },
      { selected: true, inActiveContainer: true, isActiveContainer: false, connected: false },
    )!
    const siblingComponentZ = computeNodeZIndex(
      { type: 'component', zIndex: 10 },
      { selected: false, inActiveContainer: true, isActiveContainer: false, connected: false },
    )!
    const siblingCollapsedContainerZ = computeNodeZIndex(
      { type: 'container', zIndex: 0, data: { collapsed: true } },
      { selected: false, inActiveContainer: true, isActiveContainer: false, connected: false },
    )!
    const connectedComponentZ = computeNodeZIndex(
      { type: 'component', zIndex: 10 },
      { selected: false, inActiveContainer: false, isActiveContainer: false, connected: true },
    )!

    expect(siblingComponentZ).toBeLessThan(selectedZ)
    expect(siblingCollapsedContainerZ).toBeLessThan(selectedZ)
    expect(siblingComponentZ).toBeGreaterThan(connectedComponentZ)
    expect(siblingCollapsedContainerZ).toBeGreaterThan(connectedComponentZ)
  })

  it('elevates a selected component above its connections and labels once its hover pop-up is shown', () => {
    const selectedHoveredZ = computeNodeZIndex(
      { type: 'component', zIndex: 10 },
      { selected: true, inActiveContainer: true, isActiveContainer: false, connected: false, hovered: true },
    )!
    const selectedWithPopupZ = computeNodeZIndex(
      { type: 'component', zIndex: 10 },
      {
        selected: true,
        inActiveContainer: true,
        isActiveContainer: false,
        connected: false,
        hovered: true,
        showingDetails: true,
      },
    )!
    const linkedOutgoingZ = computeEdgeZIndex({ selected: false, linkDirection: 'outgoing', overContainer: false })
    const linkedIncomingZ = computeEdgeZIndex({ selected: false, linkDirection: 'incoming', overContainer: false })
    const selectedEdgeZ = computeEdgeZIndex({ selected: true, overContainer: false })

    expect(selectedHoveredZ).toBeLessThan(linkedOutgoingZ)
    expect(selectedWithPopupZ).toBeGreaterThan(linkedOutgoingZ)
    expect(selectedWithPopupZ).toBeGreaterThan(linkedIncomingZ)
    expect(selectedWithPopupZ).toBeGreaterThan(selectedEdgeZ)
    // Linked (2600) and selected (2700) edge labels sit below HOVERED_NODE_Z (2800).
    expect(selectedWithPopupZ).toBeGreaterThan(2700)
  })

  it('elevates hovered components and collapsed containers above selected nodes without elevating expanded containers', () => {
    const activeContainerZ = computeNodeZIndex(
      { type: 'container', zIndex: 0, data: { collapsed: false } },
      { selected: false, inActiveContainer: false, isActiveContainer: true, connected: false },
    )!
    const selectedNodeZ = computeNodeZIndex(
      { type: 'component', zIndex: 10 },
      { selected: true, inActiveContainer: true, isActiveContainer: false, connected: false },
    )!
    const hoveredComponentZ = computeNodeZIndex(
      { type: 'component', zIndex: 10 },
      { selected: false, inActiveContainer: false, isActiveContainer: false, connected: false, hovered: true },
    )!
    const selectedHoveredComponentZ = computeNodeZIndex(
      { type: 'component', zIndex: 10 },
      { selected: true, inActiveContainer: false, isActiveContainer: false, connected: false, hovered: true },
    )!
    const hoveredCollapsedContainerZ = computeNodeZIndex(
      { type: 'container', zIndex: 0, data: { collapsed: true } },
      { selected: false, inActiveContainer: false, isActiveContainer: false, connected: false, hovered: true },
    )!
    const hoveredExpandedContainerZ = computeNodeZIndex(
      { type: 'container', zIndex: 0, data: { collapsed: false } },
      { selected: false, inActiveContainer: false, isActiveContainer: false, connected: false, hovered: true, depth: 0 },
    )!

    expect(hoveredComponentZ).toBeGreaterThan(selectedNodeZ)
    expect(selectedHoveredComponentZ).toBe(selectedNodeZ)
    expect(computeEdgeZIndex({ selected: false, linkDirection: 'outgoing', overContainer: false })).toBeGreaterThan(
      selectedHoveredComponentZ,
    )
    expect(hoveredCollapsedContainerZ).toBe(hoveredComponentZ)
    expect(hoveredExpandedContainerZ).toBe(0)
    expect(activeContainerZ).toBeGreaterThan(hoveredExpandedContainerZ)
  })

  it('elevates hovered connections above selected and linked connections, and connections over active containers above default connections', () => {
    const defaultZ = computeEdgeZIndex({ selected: false, overContainer: false })
    const overContainerZ = computeEdgeZIndex({ selected: false, overContainer: true })
    const linkedZ = computeEdgeZIndex({ selected: false, linkDirection: 'outgoing', overContainer: false })
    const incomingLinkedZ = computeEdgeZIndex({ selected: false, linkDirection: 'incoming', overContainer: false })
    const selectedZ = computeEdgeZIndex({ selected: true, overContainer: false })
    const hoveredZ = computeEdgeZIndex({ hovered: true, selected: false, overContainer: false })
    const hoveredComponentZ = computeNodeZIndex(
      { type: 'component', zIndex: 10 },
      { selected: false, inActiveContainer: false, isActiveContainer: false, connected: false, hovered: true },
    )!

    expect(hoveredZ).toBeGreaterThan(selectedZ)
    expect(selectedZ).toBeGreaterThan(incomingLinkedZ)
    expect(incomingLinkedZ).toBeGreaterThan(linkedZ)
    expect(linkedZ).toBeGreaterThan(overContainerZ)
    expect(overContainerZ).toBeGreaterThan(defaultZ)
    expect(hoveredComponentZ).toBeGreaterThan(selectedZ)
  })

  it('draws dimmed connections outside a selected container above it and its nested groups but below its components', () => {
    const outsideZ = computeEdgeZIndex({ selected: false, overContainer: false, outsideHoveredContainer: true })
    const outsideActiveZ = computeEdgeZIndex({ selected: false, overContainer: true, outsideHoveredContainer: true })
    const overContainerZ = computeEdgeZIndex({ selected: false, overContainer: true })
    const activeContainerZ = computeNodeZIndex(
      { type: 'container', zIndex: 0, data: { collapsed: false } },
      { selected: false, inActiveContainer: false, isActiveContainer: true, connected: false, depth: 0 },
    )!
    const nestedContainerZ = computeNodeZIndex(
      { type: 'container', zIndex: 0, data: { collapsed: false } },
      { selected: false, inActiveContainer: true, isActiveContainer: false, connected: false, depth: 3 },
    )!
    const componentInActiveContainerZ = computeNodeZIndex(
      { type: 'component', zIndex: 10 },
      { selected: false, inActiveContainer: true, isActiveContainer: false, connected: false },
    )!

    expect(outsideActiveZ).toBe(outsideZ)
    expect(outsideZ).toBeGreaterThan(activeContainerZ)
    expect(outsideZ).toBeGreaterThan(nestedContainerZ)
    expect(outsideZ).toBeLessThan(componentInActiveContainerZ)
    expect(outsideZ).toBeLessThan(overContainerZ)
  })

  it('keeps dimmed connections over an active container visible above the container and its nested groups but below its components', () => {
    const dimmedOverActiveZ = computeEdgeZIndex({ selected: false, overContainer: true, dimmed: true })
    const overContainerZ = computeEdgeZIndex({ selected: false, overContainer: true })
    const activeContainerZ = computeNodeZIndex(
      { type: 'container', zIndex: 0, data: { collapsed: false } },
      { selected: false, inActiveContainer: false, isActiveContainer: true, connected: false, depth: 0 },
    )!
    const nestedContainerZ = computeNodeZIndex(
      { type: 'container', zIndex: 0, data: { collapsed: false } },
      { selected: false, inActiveContainer: true, isActiveContainer: false, connected: false, depth: 3 },
    )!
    const componentInActiveContainerZ = computeNodeZIndex(
      { type: 'component', zIndex: 10 },
      { selected: false, inActiveContainer: true, isActiveContainer: false, connected: false },
    )!

    expect(dimmedOverActiveZ).toBeGreaterThan(activeContainerZ)
    expect(dimmedOverActiveZ).toBeGreaterThan(nestedContainerZ)
    expect(dimmedOverActiveZ).toBeLessThan(componentInActiveContainerZ)
    expect(dimmedOverActiveZ).toBeLessThan(overContainerZ)
  })

  it('draws connections over a selected container above its child components while keeping dimmed outside connections below them', () => {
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
    const selectedComponentZ = computeNodeZIndex(
      { type: 'component', zIndex: 10 },
      { selected: true, inActiveContainer: true, isActiveContainer: false, connected: false, depth: 2 },
    )!
    const overContainerEdgeZ = computeEdgeZIndex({ selected: false, overContainer: true })
    const outsideContainerEdgeZ = computeEdgeZIndex({ selected: false, overContainer: false, outsideHoveredContainer: true })

    expect(selectedChildContainerZ).toBeGreaterThan(parentContainerZ)
    expect(grandchildContainerZ).toBeGreaterThan(selectedChildContainerZ)
    expect(outsideContainerEdgeZ).toBeGreaterThan(grandchildContainerZ)
    expect(componentInSelectedChildZ).toBeGreaterThan(outsideContainerEdgeZ)
    expect(collapsedInSelectedChildZ).toBeGreaterThan(outsideContainerEdgeZ)
    expect(overContainerEdgeZ).toBeGreaterThan(componentInSelectedChildZ)
    expect(overContainerEdgeZ).toBeGreaterThan(collapsedInSelectedChildZ)
    expect(overContainerEdgeZ).toBeLessThan(selectedComponentZ)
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

  it('suppresses the info box when hasDetails is false (e.g. flow step without description)', () => {
    expect(
      resolveEdgeHoverState({
        edgeId: 'e1',
        dimmed: false,
        hoveredEdge: { id: 'e1', showDetails: true },
        hasDetails: false,
      }),
    ).toEqual({ hovered: true, hoverDetails: false })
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

  it('maps Cmd+A on Mac and Ctrl+A on Windows/Linux to selectAll', () => {
    // macOS: Cmd+A selects all, Ctrl+A does not.
    expect(diagramShortcutAction({ key: 'a', metaKey: true, ctrlKey: false, shiftKey: false, altKey: false }, true)).toBe('selectAll')
    expect(diagramShortcutAction({ key: 'A', metaKey: true, ctrlKey: false, shiftKey: false, altKey: false }, true)).toBe('selectAll')
    expect(diagramShortcutAction({ key: 'a', metaKey: false, ctrlKey: true, shiftKey: false, altKey: false }, true)).toBeNull()
    expect(diagramShortcutAction({ key: 'a', metaKey: true, ctrlKey: true, shiftKey: false, altKey: false }, true)).toBeNull()

    // Windows/Linux: Ctrl+A selects all, Cmd+A does not.
    expect(diagramShortcutAction({ key: 'a', metaKey: false, ctrlKey: true, shiftKey: false, altKey: false }, false)).toBe('selectAll')
    expect(diagramShortcutAction({ key: 'A', metaKey: false, ctrlKey: true, shiftKey: false, altKey: false }, false)).toBe('selectAll')
    expect(diagramShortcutAction({ key: 'a', metaKey: true, ctrlKey: false, shiftKey: false, altKey: false }, false)).toBeNull()

    // Rejects plain A, extra modifiers, and key repeats.
    expect(diagramShortcutAction({ key: 'a', metaKey: false, ctrlKey: false, shiftKey: false, altKey: false }, true)).toBeNull()
    expect(diagramShortcutAction({ key: 'a', metaKey: true, ctrlKey: false, shiftKey: true, altKey: false }, true)).toBeNull()
    expect(diagramShortcutAction({ key: 'a', metaKey: true, ctrlKey: false, shiftKey: false, altKey: true }, true)).toBeNull()
    expect(diagramShortcutAction({ key: 'a', metaKey: true, ctrlKey: false, shiftKey: false, altKey: false, repeat: true }, true)).toBeNull()
  })
})

describe('componentsToSelectAll and countSelectedComponents', () => {
  const sampleNodes = () => [
    { id: 'outer', type: 'container' },
    { id: 'inner', type: 'container', parentId: 'outer' },
    { id: 'deep', type: 'container', parentId: 'inner' },
    { id: 'other', type: 'container' },
    { id: 'empty', type: 'container' },
    { id: 'comp-outer', type: 'component', parentId: 'outer' },
    { id: 'comp-inner', type: 'component', parentId: 'inner' },
    { id: 'comp-deep', type: 'component', parentId: 'deep' },
    { id: 'comp-other', type: 'component', parentId: 'other' },
    { id: 'comp-free', type: 'component' },
    { id: 'comp-hidden', type: 'component', hidden: true },
  ]

  it('selects all visible components when no container is selected', () => {
    expect([...componentsToSelectAll(sampleNodes(), new Set())]).toEqual([
      'comp-outer',
      'comp-inner',
      'comp-deep',
      'comp-other',
      'comp-free',
    ])
  })

  it('selects multi-instance components once by component ID', () => {
    const nodes = [
      { id: 'api::g1', type: 'component', data: { componentId: 'api' } },
      { id: 'api::g2', type: 'component', data: { componentId: 'api' } },
    ]
    expect([...componentsToSelectAll(nodes, new Set())]).toEqual(['api'])
  })

  it('selects direct and indirect child components of a selected container and unselects the container', () => {
    expect([...componentsToSelectAll(sampleNodes(), new Set(['outer']))]).toEqual(['comp-outer', 'comp-inner', 'comp-deep'])
    expect([...componentsToSelectAll(sampleNodes(), new Set(['inner']))]).toEqual(['comp-inner', 'comp-deep'])
  })

  it('selects descendants across multiple selected containers and ignores unrelated selected components', () => {
    expect([...componentsToSelectAll(sampleNodes(), new Set(['inner', 'other', 'comp-free']))]).toEqual([
      'comp-inner',
      'comp-deep',
      'comp-other',
    ])
  })

  it('clears selection when only an empty or collapsed container is selected', () => {
    expect([...componentsToSelectAll(sampleNodes(), new Set(['empty']))]).toEqual([])
  })

  it('deselects everything when all visible components in the current view are already selected', () => {
    const allVisible = new Set(['comp-outer', 'comp-inner', 'comp-deep', 'comp-other', 'comp-free'])
    expect([...componentsToSelectAll(sampleNodes(), allVisible)]).toEqual([])
  })

  it('selects all visible components when only a subset is selected', () => {
    expect([...componentsToSelectAll(sampleNodes(), new Set(['comp-outer', 'comp-free']))]).toEqual([
      'comp-outer',
      'comp-inner',
      'comp-deep',
      'comp-other',
      'comp-free',
    ])
  })

  it('deselects when a multi-instance component is the only visible component and is already selected', () => {
    const nodes = [
      { id: 'api::g1', type: 'component', data: { componentId: 'api' } },
      { id: 'api::g2', type: 'component', data: { componentId: 'api' } },
    ]
    expect([...componentsToSelectAll(nodes, new Set(['api']))]).toEqual([])
  })

  it('selects container children rather than deselecting when a container is selected', () => {
    expect([
      ...componentsToSelectAll(sampleNodes(), new Set(['inner', 'comp-inner', 'comp-deep'])),
    ]).toEqual(['comp-inner', 'comp-deep'])
  })

  it('counts distinct visible selected components across React Flow and panel selection', () => {
    const nodes = [
      { id: 'group-1', type: 'container', selected: true },
      { id: 'api::g1', type: 'component', selected: true, data: { componentId: 'api' } },
      { id: 'api::g2', type: 'component', selected: false, data: { componentId: 'api' } },
      { id: 'db', type: 'component', selected: false },
      { id: 'hidden-comp', type: 'component', hidden: true, selected: true },
    ]

    // Clicking a single multi-instance component counts as 1 component, not 2.
    expect(countSelectedComponents(nodes, new Set(['api']))).toBe(1)
    // Adding another selected component brings the count to 2 (ignoring containers and hidden nodes).
    expect(countSelectedComponents(nodes, new Set(['db']))).toBe(2)
  })

  it('returns alphabetically sorted names of distinct visible selected components', () => {
    const nodes = [
      { id: 'group-1', type: 'container', selected: true, data: { label: 'Alpha Group' } },
      { id: 'z-svc', type: 'component', selected: true, data: { label: 'Zeta Service' } },
      { id: 'api::g1', type: 'component', selected: true, data: { componentId: 'api', label: 'api gateway' } },
      { id: 'api::g2', type: 'component', selected: true, data: { componentId: 'api', label: 'api gateway' } },
      { id: 'b-svc', type: 'component', selected: false, data: { label: 'Billing' } },
      { id: 'hidden-comp', type: 'component', hidden: true, selected: true, data: { label: 'Aardvark' } },
    ]

    expect(getSelectedComponentNames(nodes, new Set(['b-svc']))).toEqual([
      'api gateway',
      'Billing',
      'Zeta Service',
    ])
    // Returns empty when only containers are selected.
    expect(getSelectedComponentNames([{ id: 'group-1', type: 'container', selected: true, data: { label: 'Core' } }], new Set())).toEqual([])
  })

  it('returns visible node IDs for selected components, containers, and endpoints of selected connections', () => {
    const nodes = [
      { id: 'group-1', type: 'container', selected: false },
      { id: 'collapsed-g', type: 'container', selected: false },
      { id: 'api::g1', type: 'component', selected: false, data: { componentId: 'api' } },
      { id: 'api::g2', type: 'component', selected: false, data: { componentId: 'api' } },
      { id: 'db', type: 'component', selected: false },
      { id: 'cache', type: 'component', selected: false },
      { id: 'hidden-comp', type: 'component', hidden: true, selected: true },
    ]
    const edges = [
      { id: 'e1', source: 'api::g1', target: 'db', data: { connectionIds: ['c-api-db'] } },
      { id: 'e2', source: 'api::g2', target: 'db', data: { connectionIds: ['c-api-db'] } },
      { id: 'e3', source: 'db', target: 'cache', data: { connectionIds: ['c-db-cache', 'c-db-cache-2'] } },
      { id: 'e-hidden', source: 'db', target: 'hidden-comp', data: { connectionIds: ['c-hidden'] } },
    ]

    // Selected components (including all visible instances of a multi-instance component) and containers.
    expect(getFitViewSelectionNodeIds(nodes, edges, new Set(['api', 'group-1']))).toEqual([
      'group-1',
      'api::g1',
      'api::g2',
    ])

    // Collapsed container holding a hidden selection.
    expect(getFitViewSelectionNodeIds(nodes, edges, new Set(['hidden-inside']), null, new Set(['collapsed-g']))).toEqual([
      'collapsed-g',
    ])

    // Single selected connection includes all visible connected endpoints across its edges.
    expect(
      getFitViewSelectionNodeIds(nodes, edges, new Set(['c-api-db']), { type: 'entity', id: 'c-api-db' }),
    ).toEqual(['api::g1', 'db', 'api::g2'])

    // Bundled connection includes both endpoints, and skips hidden endpoints.
    expect(
      getFitViewSelectionNodeIds(nodes, edges, new Set(['e3']), {
        type: 'bundle',
        edgeId: 'e3',
        connectionIds: ['c-db-cache', 'c-db-cache-2'],
        source: 'db',
        target: 'cache',
      }),
    ).toEqual(['db', 'cache'])
    expect(
      getFitViewSelectionNodeIds(nodes, edges, new Set(['c-hidden']), { type: 'entity', id: 'c-hidden' }),
    ).toEqual(['db'])

    // Empty when nothing visible is selected.
    expect(getFitViewSelectionNodeIds(nodes, edges, new Set())).toEqual([])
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

describe('focusMarginPx', () => {
  const size = { width: 1200, height: 800 }

  it('uses the selection-fit boundary padding for an entity that comfortably fits', () => {
    expect(focusMarginPx({ width: 300, height: 200 }, size)).toBe(SELECTION_FIT_BOUNDARY_PADDING_PX)
  })

  it('shrinks to whatever space remains on the tighter axis when the entity nearly fills the viewport', () => {
    expect(focusMarginPx({ width: 1100, height: 200 }, size)).toBe(50)
    expect(focusMarginPx({ width: 300, height: 760 }, size)).toBe(20)
  })

  it('returns zero when the entity is larger than the viewport or the viewport is unmeasured', () => {
    expect(focusMarginPx({ width: 1400, height: 200 }, size)).toBe(0)
    expect(focusMarginPx({ width: 300, height: 200 }, { width: 0, height: 0 })).toBe(0)
  })
})

describe('viewportPannedToKeepInView', () => {
  const size = { width: 1000, height: 800 }
  const margin = 150

  it('returns null when the bounds already sit at least the margin inside every edge', () => {
    const bounds = { x: 150, y: 150, width: 200, height: 100 }
    expect(viewportPannedToKeepInView(bounds, { x: 0, y: 0, zoom: 1 }, size, margin)).toBeNull()
  })

  it('pans a node flush against the left edge so it clears the margin, keeping zoom', () => {
    const bounds = { x: 0, y: 200, width: 200, height: 100 }
    expect(viewportPannedToKeepInView(bounds, { x: 0, y: 0, zoom: 1 }, size, margin)).toEqual({ x: 150, y: 0, zoom: 1 })
  })

  it('pans a node that overhangs the right and bottom margins back inside them', () => {
    // Right edge at 980 > 1000 - 150; bottom edge at 780 > 800 - 150.
    const bounds = { x: 880, y: 680, width: 100, height: 100 }
    expect(viewportPannedToKeepInView(bounds, { x: 0, y: 0, zoom: 1 }, size, margin)).toEqual({ x: -130, y: -130, zoom: 1 })
  })

  it('does not pan a node that already clears the margin on the right', () => {
    // Right edge at 800 < 1000 - 150.
    const bounds = { x: 700, y: 300, width: 100, height: 100 }
    expect(viewportPannedToKeepInView(bounds, { x: 0, y: 0, zoom: 1 }, size, margin)).toBeNull()
  })

  it('measures the margin in screen pixels at the current zoom', () => {
    const bounds = { x: 10, y: 10, width: 50, height: 50 }
    const next = viewportPannedToKeepInView(bounds, { x: 0, y: 0, zoom: 2 }, size, margin)
    expect(next).toEqual({ x: margin - 20, y: margin - 20, zoom: 2 })
  })
})

describe('selectionFitMaxZoom', () => {
  it('keeps a single selected component smaller on mobile', () => {
    expect(selectionFitMaxZoom(1, 390)).toBe(0.85)
  })

  it('fits a single selected component just below natural size on laptop-sized viewports', () => {
    expect(selectionFitMaxZoom(1, 1200)).toBe(0.95)
    expect(selectionFitMaxZoom(1, 1499)).toBe(0.95)
  })

  it('allows a single selected component to zoom up to the general fit-view cap on large screens', () => {
    expect(selectionFitMaxZoom(1, 1500)).toBe(FIT_VIEW_MAX_ZOOM)
    expect(selectionFitMaxZoom(1, 1920)).toBe(FIT_VIEW_MAX_ZOOM)
  })

  it('retains the general fit-view cap for multiple components or the full diagram', () => {
    expect(selectionFitMaxZoom(2, 390)).toBe(FIT_VIEW_MAX_ZOOM)
    expect(selectionFitMaxZoom(0, 1200)).toBe(FIT_VIEW_MAX_ZOOM)
  })
})

describe('constrainViewportToDiagram', () => {
  const diagramBounds = { x: 0, y: 0, width: 2000, height: 1200 }
  const size = { width: 1000, height: 800 }

  it('keeps a deliberate boundary margin when centering an upper-left selection would create empty space', () => {
    expect(
      constrainViewportToDiagram(
        { x: 400, y: 350, zoom: 1 },
        diagramBounds,
        size,
        SELECTION_FIT_BOUNDARY_PADDING_PX,
      ),
    ).toEqual({ x: 150, y: 150, zoom: 1 })
  })

  it('applies the same constraint at the right and bottom edges', () => {
    expect(
      constrainViewportToDiagram(
        { x: -1400, y: -700, zoom: 1 },
        diagramBounds,
        size,
        SELECTION_FIT_BOUNDARY_PADDING_PX,
      ),
    ).toEqual({ x: -1150, y: -550, zoom: 1 })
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

  it('suppresses the description pop-up while hovering a node badge and resumes on the node body', () => {
    const onBadge = enterNodeHover(null, 'api', true, true)
    expect(onBadge).toEqual({ id: 'api', showDetails: false, suppressDetails: true })
    expect(
      shouldShowComponentDescription({
        nodeId: 'api',
        hoveredNode: { id: 'api', showDetails: true, suppressDetails: true },
        description: 'API service',
      }),
    ).toBe(false)

    // Staying on the badge preserves reference stability.
    expect(advanceNodeHoverOnMove(onBadge, 'api', true, true)).toBe(onBadge)

    // Moving off the badge onto the component body clears suppression.
    const backOnBody = advanceNodeHoverOnMove(onBadge, 'api', false, false)
    expect(backOnBody).toEqual({ id: 'api', showDetails: false })
    expect(advanceNodeHoverOnMove(backOnBody, 'api', false, false)).toBe(backOnBody)

    // Moving from an open description pop-up onto a badge hides the pop-up.
    const shown = { id: 'api', showDetails: true }
    expect(advanceNodeHoverOnMove(shown, 'api', false, true)).toEqual({
      id: 'api',
      showDetails: false,
      suppressDetails: true,
    })

    // Badge target helper matches extension and metadata badges only.
    const badgeTarget = { closest: (sel: string) => (sel.includes('.extension-node-badge') ? {} : null) } as unknown as EventTarget
    const bodyTarget = { closest: () => null } as unknown as EventTarget
    expect(isNodeBadgeTarget(badgeTarget)).toBe(true)
    expect(isNodeBadgeTarget(bodyTarget)).toBe(false)
    expect(isNodeBadgeTarget(null)).toBe(false)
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
  it('suppresses synthesized mouse hover when the last pointer type is touch or the viewport is moving', () => {
    expect(shouldSuppressMouseHover('touch')).toBe(true)
    expect(shouldSuppressMouseHover('mouse')).toBe(false)
    expect(shouldSuppressMouseHover('pen')).toBe(false)
    expect(shouldSuppressMouseHover(null)).toBe(false)
    expect(shouldSuppressMouseHover('mouse', true)).toBe(true)
    expect(shouldSuppressMouseHover(null, true)).toBe(true)
    expect(shouldSuppressMouseHover('mouse', false)).toBe(false)
  })

  it('keeps viewport motion active across repeated inertia ticks and clears hover once on start', () => {
    vi.useFakeTimers()
    try {
      const onMotionStart = vi.fn()
      const guard = createViewportMotionGuard({ settleMs: 150, onMotionStart })

      expect(guard.isMoving()).toBe(false)

      guard.markMoving()
      expect(guard.isMoving()).toBe(true)
      expect(onMotionStart).toHaveBeenCalledTimes(1)

      // Subsequent inertia ticks extend the settle window without re-firing onMotionStart.
      vi.advanceTimersByTime(100)
      guard.markMoving()
      expect(guard.isMoving()).toBe(true)
      expect(onMotionStart).toHaveBeenCalledTimes(1)

      vi.advanceTimersByTime(149)
      expect(guard.isMoving()).toBe(true)

      vi.advanceTimersByTime(1)
      expect(guard.isMoving()).toBe(false)

      // Starting a new zoom/pan gesture fires onMotionStart again and dispose cancels pending timers.
      guard.markMoving()
      expect(onMotionStart).toHaveBeenCalledTimes(2)
      guard.dispose()
      expect(guard.isMoving()).toBe(false)
    } finally {
      vi.useRealTimers()
    }
  })

  it('triggers hover details only after the mouse stops moving for 1.5 seconds', () => {
    vi.useFakeTimers()
    try {
      expect(HOVER_DETAILS_DELAY_MS).toBe(1500)
      const onReady = vi.fn()
      const timer = createHoverDetailsTimer()

      timer.schedule(onReady)
      expect(timer.isPending()).toBe(true)

      // Repeated mouse movement keeps pushing out the 1.5s dwell deadline.
      vi.advanceTimersByTime(1000)
      timer.reset()
      vi.advanceTimersByTime(1000)
      expect(onReady).not.toHaveBeenCalled()

      timer.reset()
      vi.advanceTimersByTime(1499)
      expect(onReady).not.toHaveBeenCalled()

      // Once the mouse stays still for the full 1.5s, the pop-up fires once.
      vi.advanceTimersByTime(1)
      expect(onReady).toHaveBeenCalledTimes(1)
      expect(timer.isPending()).toBe(false)

      // Resetting after completion or cancellation is a no-op.
      timer.reset()
      vi.advanceTimersByTime(2000)
      expect(onReady).toHaveBeenCalledTimes(1)

      timer.schedule(onReady)
      timer.cancel()
      timer.reset()
      vi.advanceTimersByTime(2000)
      expect(onReady).toHaveBeenCalledTimes(1)
    } finally {
      vi.useRealTimers()
    }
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

describe('drag container bound fitting', () => {
  const makeContainer = (
    id: string,
    x: number,
    y: number,
    width: number,
    height: number,
    opts?: { parentId?: string; label?: string; memberCount?: number; collapsed?: boolean },
  ) => ({
    id,
    type: 'container' as const,
    parentId: opts?.parentId,
    position: { x, y },
    width,
    height,
    measured: { width, height },
    data: {
      label: opts?.label ?? id,
      collapsed: opts?.collapsed ?? false,
      memberCount: opts?.memberCount ?? 1,
    },
  })

  const makeComponent = (id: string, x: number, y: number, parentId?: string, width = 100, height = 50) => ({
    id,
    type: 'component' as const,
    parentId,
    position: { x, y },
    width,
    height,
    measured: { width, height },
    data: { label: id },
  })

  it('collects ancestor containers deepest-first and ignores ungrouped nodes', () => {
    const nodes = [
      makeContainer('outer', 0, 0, 400, 300),
      makeContainer('inner', 20, 50, 200, 150, { parentId: 'outer' }),
      makeComponent('comp-in', 15, 45, 'inner'),
      makeComponent('comp-out', 250, 60, 'outer'),
      makeComponent('free', 500, 0),
    ]

    expect(collectAncestorContainerIds(nodes, ['free'])).toEqual([])
    expect(collectAncestorContainerIds(nodes, ['outer'])).toEqual([])
    expect(collectAncestorContainerIds(nodes, ['comp-in'])).toEqual(['inner', 'outer'])
    expect(collectAncestorContainerIds(nodes, ['comp-out', 'comp-in'])).toEqual(['inner', 'outer'])
    expect(collectAncestorContainerIds(nodes, ['inner'])).toEqual(['outer'])
  })

  it('recomputes container bounds to tightly fit children while preserving absolute child positions', () => {
    const nodes = [
      makeContainer('g', 100, 100, 400, 300, { label: 'Core', memberCount: 2 }),
      makeComponent('a', 60, 80, 'g', 100, 50),
      makeComponent('b', 180, 120, 'g', 100, 50),
    ]
    const absBefore = computeAbsoluteBoxes(nodes)
    const { nodes: next, changed, shiftedChildIds } = fitContainersInNodes(nodes, ['g'])
    const absAfter = computeAbsoluteBoxes(next)

    expect(changed).toBe(true)
    expect(shiftedChildIds).toEqual(new Set(['a', 'b']))
    expect(absAfter.get('a')).toEqual(absBefore.get('a'))
    expect(absAfter.get('b')).toEqual(absBefore.get('b'))

    const g = next.find((n) => n.id === 'g')!
    const expectedWidth = 220 + CONTAINER_PADDING.left + CONTAINER_PADDING.right
    const expectedTop = containerTopPadding('Core', expectedWidth, 2)
    expect(g.position).toEqual({
      x: 100 - (CONTAINER_PADDING.left - 60),
      y: 100 - (expectedTop - 80),
    })
    expect(g.width).toBe(expectedWidth)
    expect(g.height).toBe(90 + expectedTop + CONTAINER_PADDING.bottom)
    expect(g.measured).toBeUndefined()
    expect(next.find((n) => n.id === 'a')!.position).toEqual({ x: CONTAINER_PADDING.left, y: expectedTop })
    expect(next.find((n) => n.id === 'b')!.position).toEqual({ x: CONTAINER_PADDING.left + 120, y: expectedTop + 40 })

    // Running again on already-fitted bounds is a no-op.
    const second = fitContainersInNodes(next, ['g'])
    expect(second.changed).toBe(false)
    expect(second.nodes).toBe(next)
    expect(second.shiftedChildIds.size).toBe(0)
  })

  it('fits nested containers bottom-up regardless of input order and keeps all descendants anchored in absolute space', () => {
    const nodes = [
      makeContainer('outer', 0, 0, 600, 500, { label: 'Outer', memberCount: 1 }),
      makeContainer('inner', 100, 100, 300, 250, { parentId: 'outer', label: 'Inner', memberCount: 1 }),
      makeComponent('c', 50, 70, 'inner', 100, 50),
    ]
    const absBefore = computeAbsoluteBoxes(nodes)
    // Intentionally pass outer before inner to verify deepest-first ordering.
    const { nodes: next, changed, shiftedChildIds } = fitContainersInNodes(nodes, ['outer', 'inner'])
    const absAfter = computeAbsoluteBoxes(next)

    expect(changed).toBe(true)
    expect(shiftedChildIds).toEqual(new Set(['c', 'inner']))
    expect(absAfter.get('c')).toEqual(absBefore.get('c'))

    const inner = next.find((n) => n.id === 'inner')!
    const outer = next.find((n) => n.id === 'outer')!
    const innerWidth = 100 + CONTAINER_PADDING.left + CONTAINER_PADDING.right
    const innerTop = containerTopPadding('Inner', innerWidth, 1)
    const innerHeight = 50 + innerTop + CONTAINER_PADDING.bottom
    const outerWidth = innerWidth + CONTAINER_PADDING.left + CONTAINER_PADDING.right
    const outerTop = containerTopPadding('Outer', outerWidth, 1)
    const outerHeight = innerHeight + outerTop + CONTAINER_PADDING.bottom
    expect(inner.width).toBe(innerWidth)
    expect(inner.height).toBe(innerHeight)
    expect(inner.position).toEqual({ x: CONTAINER_PADDING.left, y: outerTop })
    expect(outer.width).toBe(outerWidth)
    expect(outer.height).toBe(outerHeight)
    expect(next.find((n) => n.id === 'c')!.position).toEqual({ x: CONTAINER_PADDING.left, y: innerTop })
  })

  it('debounces rapid schedule calls and flushes pending fits on drag stop', () => {
    vi.useFakeTimers()
    try {
      const calls: string[][] = []
      const controller = createDragContainerFitController({
        onFit: (ids) => calls.push(ids),
        delayMs: DRAG_FIT_DEBOUNCE_MS,
      })

      controller.schedule(['g1'])
      vi.advanceTimersByTime(DRAG_FIT_DEBOUNCE_MS - 20)
      controller.schedule(['g1', 'g2'])
      vi.advanceTimersByTime(DRAG_FIT_DEBOUNCE_MS - 20)
      expect(calls).toEqual([])

      vi.advanceTimersByTime(20)
      expect(calls).toEqual([['g1', 'g2']])

      // Flushing a pending fit runs it immediately and prevents a duplicate timer fire.
      controller.schedule(['g3'])
      expect(controller.flush()).toBe(true)
      expect(controller.flush()).toBe(false)
      expect(calls).toEqual([['g1', 'g2'], ['g3']])
      vi.advanceTimersByTime(DRAG_FIT_DEBOUNCE_MS * 2)
      expect(calls).toEqual([['g1', 'g2'], ['g3']])

      // Cancelling drops any pending fit without firing.
      controller.schedule(['g4'])
      controller.cancel()
      vi.advanceTimersByTime(DRAG_FIT_DEBOUNCE_MS * 2)
      expect(calls).toEqual([['g1', 'g2'], ['g3']])
    } finally {
      vi.useRealTimers()
    }
  })

  it('strips stale drag-stop positions for children shifted mid-drag but allows fresh drag updates', () => {
    const shifted = new Set(['a', 'b'])

    // Case 1: 'a' gets a fresh dragging:true move, while 'b' is released without moving.
    const moveChanges = new NodeChangeset()
    moveChanges.add({ id: 'a', type: 'position', position: { x: 25, y: 55 }, dragging: true })
    reconcilePostFitDragChanges(moveChanges, shifted, true)
    expect(shifted.has('a')).toBe(false)
    expect(shifted.has('b')).toBe(true)
    expect([...moveChanges]).toEqual([{ id: 'a', type: 'position', position: { x: 25, y: 55 }, dragging: true }])

    const stopChanges = new NodeChangeset()
    stopChanges.add({ id: 'a', type: 'position', position: { x: 25, y: 55 }, dragging: false })
    stopChanges.add({ id: 'b', type: 'position', position: { x: 999, y: 999 }, dragging: false })
    reconcilePostFitDragChanges(stopChanges, shifted, true)
    expect(shifted.size).toBe(0)
    expect([...stopChanges]).toEqual([
      { id: 'a', type: 'position', position: { x: 25, y: 55 }, dragging: false },
      { id: 'b', type: 'position', dragging: false },
    ])
  })
})

describe('DiagramTopRightControls', () => {
  const sampleFlow = {
    id: 'checkout',
    name: 'Checkout',
    steps: [{ connection: 'c1' }, { connection: 'c2' }, { connection: 'c3' }],
    sources: [],
    artifacts: [],
  }

  it('renders nothing outside flow view when the sidebar button is hidden', () => {
    const html = renderToStaticMarkup(createElement(DiagramTopRightControls, {}))
    expect(html).toBe('')
  })

  it('renders previous and next step buttons to the left of the close flow button in flow view', () => {
    const html = renderToStaticMarkup(
      createElement(DiagramTopRightControls, {
        flow: sampleFlow,
        stepIndex: 1,
        onStep: () => {},
        onCloseFlow: () => {},
      }),
    )
    const prevIdx = html.indexOf('aria-label="Previous step"')
    const nextIdx = html.indexOf('aria-label="Next step"')
    const closeIdx = html.indexOf('Close flow')
    expect(prevIdx).toBeGreaterThan(-1)
    expect(nextIdx).toBeGreaterThan(prevIdx)
    expect(closeIdx).toBeGreaterThan(nextIdx)
  })

  it('disables previous step at the first step and next step at the last step', () => {
    const firstHtml = renderToStaticMarkup(
      createElement(DiagramTopRightControls, {
        flow: sampleFlow,
        stepIndex: 0,
        onStep: () => {},
        onCloseFlow: () => {},
      }),
    )
    expect(firstHtml).toMatch(/aria-label="Previous step"[^>]*disabled=""/)
    expect(firstHtml).not.toMatch(/aria-label="Next step"[^>]*disabled=""/)

    const lastHtml = renderToStaticMarkup(
      createElement(DiagramTopRightControls, {
        flow: sampleFlow,
        stepIndex: 2,
        onStep: () => {},
        onCloseFlow: () => {},
      }),
    )
    expect(lastHtml).not.toMatch(/aria-label="Previous step"[^>]*disabled=""/)
    expect(lastHtml).toMatch(/aria-label="Next step"[^>]*disabled=""/)
  })

  it('omits step buttons when the flow has no steps while keeping the close flow button', () => {
    const html = renderToStaticMarkup(
      createElement(DiagramTopRightControls, {
        flow: { ...sampleFlow, steps: [] },
        stepIndex: 0,
        onStep: () => {},
        onCloseFlow: () => {},
      }),
    )
    expect(html).not.toContain('aria-label="Previous step"')
    expect(html).not.toContain('aria-label="Next step"')
    expect(html).toContain('Close flow')
  })

  it('invokes onStep with previous and next step indices when clicked', () => {
    const onStep = vi.fn()
    const tree = DiagramTopRightControls({
      flow: sampleFlow,
      stepIndex: 1,
      onStep,
      onCloseFlow: () => {},
    }) as { props: { children: Array<{ props?: { children?: Array<{ props?: { onClick?: () => void } }> } }> } }
    const stepGroup = tree.props.children[0]
    const [prevButton, nextButton] = stepGroup.props?.children ?? []
    prevButton?.props?.onClick?.()
    nextButton?.props?.onClick?.()
    expect(onStep).toHaveBeenNthCalledWith(1, 0)
    expect(onStep).toHaveBeenNthCalledWith(2, 2)
  })

  it('disables the show sidebar button when nothing is selected and enables it when canReopenSidebar is true', () => {
    const disabledHtml = renderToStaticMarkup(
      createElement(DiagramTopRightControls, {
        showSidebarButton: true,
        canReopenSidebar: false,
        onReopenSidebar: () => {},
      }),
    )
    expect(disabledHtml).toContain('class="diagram-reopen-sidebar"')
    expect(disabledHtml).toMatch(/disabled=""/)
    expect(disabledHtml).toContain('title="Show sidebar (select an entity first)"')

    const enabledHtml = renderToStaticMarkup(
      createElement(DiagramTopRightControls, {
        showSidebarButton: true,
        canReopenSidebar: true,
        onReopenSidebar: () => {},
      }),
    )
    expect(enabledHtml).toContain('class="diagram-reopen-sidebar"')
    expect(enabledHtml).not.toMatch(/disabled=""/)
    expect(enabledHtml).toContain('title="Show sidebar (S)"')
  })
})

describe('DiagramDocInfo', () => {
  const sampleDoc = {
    id: 'payments',
    name: 'Payments Platform',
    lastReviewed: '2026-12-01',
  }

  const sampleFlow = {
    id: 'checkout',
    name: 'Checkout Flow',
    description: 'Customer submits an order and receives confirmation.',
    steps: [{ connection: 'c1' }],
    sources: [],
    artifacts: [],
  }

  it('displays the document name and last reviewed date in regular view', () => {
    const html = renderToStaticMarkup(createElement(DiagramDocInfo, { document: sampleDoc }))
    expect(html).toContain('class="diagram-doc-info"')
    expect(html).toContain('<div class="diagram-doc-name">Payments Platform</div>')
    expect(html).toContain('Last reviewed: 2026-12-01')
  })

  it('replaces document details with the flow name and description in flow view', () => {
    const html = renderToStaticMarkup(createElement(DiagramDocInfo, { document: sampleDoc, flow: sampleFlow }))
    expect(html).toContain('<div class="diagram-doc-name">Checkout Flow</div>')
    expect(html).toContain('<div class="diagram-doc-description">Customer submits an order and receives confirmation.</div>')
    expect(html).not.toContain('Payments Platform')
    expect(html).not.toContain('Last reviewed:')
  })

  it('falls back to flow id when flow name is missing and omits description when absent', () => {
    const html = renderToStaticMarkup(
      createElement(DiagramDocInfo, {
        flow: { id: 'refund', steps: [], sources: [], artifacts: [] },
      }),
    )
    expect(html).toContain('<div class="diagram-doc-name">refund</div>')
    expect(html).not.toContain('diagram-doc-description')
  })

  it('renders nothing when neither a flow nor a document is present', () => {
    const html = renderToStaticMarkup(createElement(DiagramDocInfo, {}))
    expect(html).toBe('')
  })
})

describe('DiagramOverlaysMenuPanel', () => {
  const baseProps = {
    showGrid: true,
    onToggleGrid: () => {},
    showLifecycleBadges: false,
    onToggleLifecycleBadges: () => {},
    showConfidenceBadges: false,
    onToggleConfidenceBadges: () => {},
    canCollapseAll: true,
    onCollapseAll: () => {},
    canExpandAll: false,
    onExpandAll: () => {},
    separateCrowdedConnections: false,
    onToggleSeparateCrowdedConnections: () => {},
    enableAnimations: true,
    onToggleEnableAnimations: () => {},
    connectorStyle: 'straight' as const,
    onConnectorStyleChange: () => {},
  }

  it('renders the Sidebar checkbox checked when showSidebar is true and unchecked when false', () => {
    const shownHtml = renderToStaticMarkup(
      createElement(DiagramOverlaysMenuPanel, {
        ...baseProps,
        showSidebar: true,
        onToggleSidebar: () => {},
      }),
    )
    expect(shownHtml).toContain('<div class="controls-menu-section-label">Display</div>')
    expect(shownHtml).toContain('<span>Lifecycle badges</span>')
    expect(shownHtml).toContain('<span>Confidence badges</span>')
    expect(shownHtml).toContain('title="Toggle sidebar (S)"')
    expect(shownHtml).toMatch(/title="Toggle sidebar \(S\)"><input type="checkbox" checked=""\/><span>Sidebar<\/span>/)
    expect(shownHtml.indexOf('<span>Sidebar</span>')).toBeLessThan(shownHtml.indexOf('<span>Grid</span>'))

    const hiddenHtml = renderToStaticMarkup(
      createElement(DiagramOverlaysMenuPanel, {
        ...baseProps,
        showSidebar: false,
        onToggleSidebar: () => {},
      }),
    )
    expect(hiddenHtml).toMatch(/title="Toggle sidebar \(S\)"><input type="checkbox"\/><span>Sidebar<\/span>/)
  })

  it('renders the Enable animations checkbox under Separate crowded connections', () => {
    const enabledHtml = renderToStaticMarkup(createElement(DiagramOverlaysMenuPanel, baseProps))
    const separateIdx = enabledHtml.indexOf('<span>Separate crowded connections</span>')
    const animationsIdx = enabledHtml.indexOf('<span>Enable animations</span>')
    expect(separateIdx).toBeGreaterThan(-1)
    expect(animationsIdx).toBeGreaterThan(separateIdx)
    expect(enabledHtml).toMatch(/<input type="checkbox" checked=""\/><span>Enable animations<\/span>/)

    const disabledHtml = renderToStaticMarkup(
      createElement(DiagramOverlaysMenuPanel, { ...baseProps, enableAnimations: false }),
    )
    expect(disabledHtml).toMatch(/<input type="checkbox"\/><span>Enable animations<\/span>/)
  })

  it('omits the Sidebar option when onToggleSidebar is not provided', () => {
    const html = renderToStaticMarkup(createElement(DiagramOverlaysMenuPanel, baseProps))
    expect(html).not.toContain('Sidebar')
  })
})

describe('resolveOptionEdgeTargetNodeId', () => {
  const nodes = [
    { id: 'grp-a' },
    { id: 'grp-b' },
    { id: 'grp-nested', parentId: 'grp-a' },
    { id: 'comp-1', parentId: 'grp-nested' },
    { id: 'comp-2', parentId: 'grp-a' },
    { id: 'comp-3', parentId: 'grp-b' },
    { id: 'comp-4' },
  ]

  it('navigates to source when no node is selected (including when a connection is selected)', () => {
    expect(resolveOptionEdgeTargetNodeId({ source: 'comp-1', target: 'comp-3' }, new Set(), nodes)).toBe('comp-1')
  })

  it('navigates to the opposite endpoint when source or target is selected', () => {
    expect(resolveOptionEdgeTargetNodeId({ source: 'comp-1', target: 'comp-3' }, new Set(['comp-1']), nodes)).toBe('comp-3')
    expect(resolveOptionEdgeTargetNodeId({ source: 'comp-1', target: 'comp-3' }, new Set(['comp-3']), nodes)).toBe('comp-1')
  })

  it('works identically for group and collapsed-group endpoints', () => {
    expect(resolveOptionEdgeTargetNodeId({ source: 'grp-a', target: 'comp-3' }, new Set(['grp-a']), nodes)).toBe('comp-3')
    expect(resolveOptionEdgeTargetNodeId({ source: 'grp-a', target: 'comp-3' }, new Set(['comp-3']), nodes)).toBe('grp-a')
    expect(resolveOptionEdgeTargetNodeId({ source: 'grp-a', target: 'comp-3' }, new Set(), nodes)).toBe('grp-a')
  })

  it('jumps to the outside endpoint when an expanded ancestor group is selected, and falls back to source for internal connections', () => {
    expect(resolveOptionEdgeTargetNodeId({ source: 'comp-1', target: 'comp-3' }, new Set(['grp-a']), nodes)).toBe('comp-3')
    expect(resolveOptionEdgeTargetNodeId({ source: 'comp-3', target: 'comp-1' }, new Set(['grp-a']), nodes)).toBe('comp-3')
    expect(resolveOptionEdgeTargetNodeId({ source: 'comp-1', target: 'comp-2' }, new Set(['grp-a']), nodes)).toBe('comp-1')
  })

  it('handles multi-selection by jumping to the opposite end when one side is selected and falling back to source otherwise', () => {
    expect(resolveOptionEdgeTargetNodeId({ source: 'comp-1', target: 'comp-3' }, new Set(['comp-1', 'comp-4']), nodes)).toBe('comp-3')
    expect(resolveOptionEdgeTargetNodeId({ source: 'comp-1', target: 'comp-3' }, new Set(['comp-3', 'comp-4']), nodes)).toBe('comp-1')
    expect(resolveOptionEdgeTargetNodeId({ source: 'comp-1', target: 'comp-3' }, new Set(['comp-1', 'comp-3']), nodes)).toBe('comp-1')
    expect(resolveOptionEdgeTargetNodeId({ source: 'comp-1', target: 'comp-3' }, new Set(['comp-4']), nodes)).toBe('comp-1')
  })

  it('handles self-loops and multi-instance node IDs cleanly', () => {
    expect(resolveOptionEdgeTargetNodeId({ source: 'comp-4', target: 'comp-4' }, new Set(['comp-4']), nodes)).toBe('comp-4')
    const multiNodes = [
      { id: 'grp-a::shared', parentId: 'grp-a' },
      { id: 'grp-b::shared', parentId: 'grp-b' },
      { id: 'comp-4' },
    ]
    expect(
      resolveOptionEdgeTargetNodeId(
        { source: 'grp-a::shared', target: 'comp-4' },
        new Set(['grp-a::shared', 'grp-b::shared']),
        multiNodes,
      ),
    ).toBe('comp-4')
    expect(
      resolveOptionEdgeTargetNodeId(
        { source: 'comp-4', target: 'grp-b::shared' },
        new Set(['comp-4']),
        multiNodes,
      ),
    ).toBe('grp-b::shared')
  })
})




