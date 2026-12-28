export const MAX_HISTORY_SIZE = 30

export type CommandScope = 'canvas' | 'document'

export interface NodeGeometry {
  x: number
  y: number
  width?: number
  height?: number
}

export type NodeGeometryMap = Readonly<Record<string, NodeGeometry>>

export interface CanvasGeometryCommand {
  type: 'canvas-geometry'
  scope: 'canvas'
  label: string
  before: NodeGeometryMap
  after: NodeGeometryMap
}

export interface CanvasEdgeRemoveCommand {
  type: 'canvas-edge-remove'
  scope: 'canvas'
  label: string
  edges: readonly { id: string }[]
}

export interface CanvasNodeRemoveCommand {
  type: 'canvas-node-remove'
  scope: 'canvas'
  label: string
  nodes: readonly { id: string }[]
}

// Future document-level commands (e.g., entity attribute edits) extend this union with `scope: 'document'`.
export type HistoryCommand = CanvasGeometryCommand | CanvasEdgeRemoveCommand | CanvasNodeRemoveCommand

export interface CommandHistory<C extends { scope: CommandScope } = HistoryCommand> {
  readonly undoStack: readonly C[]
  readonly redoStack: readonly C[]
  readonly maxSize: number
}

export function createHistory<C extends { scope: CommandScope } = HistoryCommand>(
  maxSize = MAX_HISTORY_SIZE,
): CommandHistory<C> {
  return { undoStack: [], redoStack: [], maxSize }
}

export function pushCommand<C extends { scope: CommandScope }>(
  history: CommandHistory<C>,
  command: C,
): CommandHistory<C> {
  if (history.maxSize <= 0) {
    return history.undoStack.length === 0 && history.redoStack.length === 0
      ? history
      : { ...history, undoStack: [], redoStack: [] }
  }
  const nextUndo = [...history.undoStack, command]
  return {
    ...history,
    undoStack: nextUndo.length > history.maxSize ? nextUndo.slice(nextUndo.length - history.maxSize) : nextUndo,
    redoStack: [],
  }
}

export function undoHistory<C extends { scope: CommandScope }>(
  history: CommandHistory<C>,
): { history: CommandHistory<C>; command: C | null } {
  if (history.undoStack.length === 0) return { history, command: null }
  const command = history.undoStack[history.undoStack.length - 1]
  return {
    history: {
      ...history,
      undoStack: history.undoStack.slice(0, -1),
      redoStack: [...history.redoStack, command],
    },
    command,
  }
}

export function redoHistory<C extends { scope: CommandScope }>(
  history: CommandHistory<C>,
): { history: CommandHistory<C>; command: C | null } {
  if (history.redoStack.length === 0) return { history, command: null }
  const command = history.redoStack[history.redoStack.length - 1]
  return {
    history: {
      ...history,
      undoStack: [...history.undoStack, command],
      redoStack: history.redoStack.slice(0, -1),
    },
    command,
  }
}

export function clearHistory<C extends { scope: CommandScope }>(history: CommandHistory<C>): CommandHistory<C> {
  if (history.undoStack.length === 0 && history.redoStack.length === 0) return history
  return { ...history, undoStack: [], redoStack: [] }
}

export function invalidateScope<C extends { scope: CommandScope }>(
  history: CommandHistory<C>,
  scope: CommandScope,
): CommandHistory<C> {
  const undoStack = history.undoStack.filter((c) => c.scope !== scope)
  const redoStack = history.redoStack.filter((c) => c.scope !== scope)
  if (undoStack.length === history.undoStack.length && redoStack.length === history.redoStack.length) {
    return history
  }
  return { ...history, undoStack, redoStack }
}

export function canUndo<C extends { scope: CommandScope }>(history: CommandHistory<C>): boolean {
  return history.undoStack.length > 0
}

export function canRedo<C extends { scope: CommandScope }>(history: CommandHistory<C>): boolean {
  return history.redoStack.length > 0
}

export function captureNodeGeometry(
  nodes: ReadonlyArray<{ id: string; position: { x: number; y: number }; width?: number; height?: number }>,
): NodeGeometryMap {
  const map: Record<string, NodeGeometry> = {}
  for (const n of nodes) {
    map[n.id] = {
      x: n.position.x,
      y: n.position.y,
      ...(n.width !== undefined ? { width: n.width } : {}),
      ...(n.height !== undefined ? { height: n.height } : {}),
    }
  }
  return map
}

function geometryEqual(a: NodeGeometry, b: NodeGeometry): boolean {
  return a.x === b.x && a.y === b.y && a.width === b.width && a.height === b.height
}

export function diffNodeGeometry(
  before: NodeGeometryMap,
  after: NodeGeometryMap,
): { before: NodeGeometryMap; after: NodeGeometryMap } | null {
  const changedBefore: Record<string, NodeGeometry> = {}
  const changedAfter: Record<string, NodeGeometry> = {}
  let changed = false

  for (const id of Object.keys(before)) {
    const a = before[id]
    const b = after[id]
    if (!b || geometryEqual(a, b)) continue
    changedBefore[id] = a
    changedAfter[id] = b
    changed = true
  }

  return changed ? { before: changedBefore, after: changedAfter } : null
}

export function applyNodeGeometry<
  T extends { id: string; position: { x: number; y: number }; width?: number; height?: number; measured?: unknown },
>(nodes: readonly T[], geometry: NodeGeometryMap): T[] {
  let changed = false
  const next = nodes.map((n) => {
    const g = geometry[n.id]
    if (!g) return n
    const moved = n.position.x !== g.x || n.position.y !== g.y
    const resized =
      (g.width !== undefined && n.width !== g.width) || (g.height !== undefined && n.height !== g.height)
    if (!moved && !resized) return n
    changed = true
    return {
      ...n,
      position: { x: g.x, y: g.y },
      ...(g.width !== undefined ? { width: g.width } : {}),
      ...(g.height !== undefined ? { height: g.height } : {}),
      ...(resized ? { measured: undefined } : {}),
    }
  })
  return changed ? next : (nodes as T[])
}

export function historyShortcutAction(e: {
  key: string
  metaKey: boolean
  ctrlKey: boolean
  shiftKey: boolean
  altKey: boolean
}): 'undo' | 'redo' | null {
  if (e.altKey || !(e.metaKey || e.ctrlKey)) return null
  const key = e.key.toLowerCase()
  if (key === 'z') return e.shiftKey ? 'redo' : 'undo'
  if (key === 'y' && e.ctrlKey && !e.metaKey && !e.shiftKey) return 'redo'
  return null
}

/** Maps plain Left/Right arrow key events to navigation deltas (-1 for Left, 1 for Right). */
export function selectionHistoryDelta(e: {
  key: string
  metaKey: boolean
  ctrlKey: boolean
  shiftKey: boolean
  altKey: boolean
}): -1 | 1 | null {
  if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return null
  if (e.key === 'ArrowLeft') return -1
  if (e.key === 'ArrowRight') return 1
  return null
}

/** Computes the next flow step index for a Left (-1) or Right (1) navigation delta, returning null past either end. */
export function nextFlowStepIndex(currentIndex: number, stepCount: number, delta: -1 | 1): number | null {
  const next = currentIndex + delta
  if (next < 0 || next >= stepCount) return null
  return next
}
