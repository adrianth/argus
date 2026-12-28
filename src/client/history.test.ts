import { describe, expect, it } from 'vitest'
import {
  MAX_HISTORY_SIZE,
  applyNodeGeometry,
  canRedo,
  canUndo,
  captureNodeGeometry,
  clearHistory,
  createHistory,
  diffNodeGeometry,
  historyShortcutAction,
  nextFlowStepIndex,
  selectionHistoryDelta,
  invalidateScope,
  pushCommand,
  redoHistory,
  undoHistory,
  type CommandScope,
} from './history'

interface TestCommand {
  id: string
  scope: CommandScope
}

describe('CommandHistory', () => {
  it('pushes, undoes, and redoes commands in LIFO order and clears redo on new push', () => {
    let h = createHistory<TestCommand>()
    expect(canUndo(h)).toBe(false)
    expect(canRedo(h)).toBe(false)

    h = pushCommand(h, { id: 'a', scope: 'canvas' })
    h = pushCommand(h, { id: 'b', scope: 'canvas' })
    expect(canUndo(h)).toBe(true)
    expect(canRedo(h)).toBe(false)

    const u1 = undoHistory(h)
    expect(u1.command?.id).toBe('b')
    expect(canUndo(u1.history)).toBe(true)
    expect(canRedo(u1.history)).toBe(true)

    const r1 = redoHistory(u1.history)
    expect(r1.command?.id).toBe('b')
    expect(canRedo(r1.history)).toBe(false)

    const u2 = undoHistory(r1.history)
    const branched = pushCommand(u2.history, { id: 'c', scope: 'canvas' })
    expect(canRedo(branched)).toBe(false)
    expect(branched.undoStack.map((c) => c.id)).toEqual(['a', 'c'])
  })

  it('caps the undo stack at maxSize (default 30), dropping the oldest entries', () => {
    expect(MAX_HISTORY_SIZE).toBe(30)
    let h = createHistory<TestCommand>()
    for (let i = 1; i <= 35; i++) {
      h = pushCommand(h, { id: `cmd-${i}`, scope: 'canvas' })
    }
    expect(h.undoStack).toHaveLength(30)
    expect(h.undoStack[0].id).toBe('cmd-6')
    expect(h.undoStack[29].id).toBe('cmd-35')
  })

  it('invalidates only commands matching the target scope while preserving other scopes', () => {
    let h = createHistory<TestCommand>()
    h = pushCommand(h, { id: 'doc-1', scope: 'document' })
    h = pushCommand(h, { id: 'canvas-1', scope: 'canvas' })
    h = pushCommand(h, { id: 'doc-2', scope: 'document' })
    h = pushCommand(h, { id: 'canvas-2', scope: 'canvas' })
    h = undoHistory(h).history // canvas-2 is now on redoStack
    h = undoHistory(h).history // doc-2 is now on redoStack

    const filtered = invalidateScope(h, 'canvas')
    expect(filtered.undoStack.map((c) => c.id)).toEqual(['doc-1'])
    expect(filtered.redoStack.map((c) => c.id)).toEqual(['doc-2'])
    expect(invalidateScope(filtered, 'canvas')).toBe(filtered)
  })

  it('clears both undo and redo stacks on clearHistory', () => {
    let h = createHistory<TestCommand>()
    h = pushCommand(h, { id: 'a', scope: 'canvas' })
    h = pushCommand(h, { id: 'b', scope: 'document' })
    h = undoHistory(h).history

    const cleared = clearHistory(h)
    expect(canUndo(cleared)).toBe(false)
    expect(canRedo(cleared)).toBe(false)
    expect(clearHistory(cleared)).toBe(cleared)
  })

  it('returns null when undoing or redoing an empty stack', () => {
    const h = createHistory<TestCommand>()
    expect(undoHistory(h)).toEqual({ history: h, command: null })
    expect(redoHistory(h)).toEqual({ history: h, command: null })
  })
})

describe('Node geometry helpers', () => {
  it('diffs only nodes whose position or dimensions changed and returns null for no-op changes', () => {
    const before = captureNodeGeometry([
      { id: 'a', position: { x: 10, y: 20 }, width: 100, height: 50 },
      { id: 'b', position: { x: 30, y: 40 }, width: 100, height: 50 },
    ])
    expect(diffNodeGeometry(before, before)).toBeNull()

    const after = captureNodeGeometry([
      { id: 'a', position: { x: 10, y: 20 }, width: 100, height: 50 },
      { id: 'b', position: { x: 50, y: 40 }, width: 140, height: 50 },
    ])
    expect(diffNodeGeometry(before, after)).toEqual({
      before: { b: { x: 30, y: 40, width: 100, height: 50 } },
      after: { b: { x: 50, y: 40, width: 140, height: 50 } },
    })
  })

  it('applies geometry deltas, clears measured only for resized nodes, and leaves unchanged nodes intact', () => {
    const nodes = [
      { id: 'moved', position: { x: 100, y: 100 }, width: 120, height: 60, measured: { width: 120, height: 60 } },
      { id: 'resized', position: { x: 0, y: 0 }, width: 400, height: 300, measured: { width: 400, height: 300 } },
      { id: 'untouched', position: { x: 10, y: 10 }, width: 80, height: 40, measured: { width: 80, height: 40 } },
    ]

    const restored = applyNodeGeometry(nodes, {
      moved: { x: 20, y: 40, width: 120, height: 60 },
      resized: { x: 10, y: 10, width: 250, height: 200 },
    })

    expect(restored[0]).toEqual({
      id: 'moved',
      position: { x: 20, y: 40 },
      width: 120,
      height: 60,
      measured: { width: 120, height: 60 },
    })
    expect(restored[1]).toEqual({
      id: 'resized',
      position: { x: 10, y: 10 },
      width: 250,
      height: 200,
      measured: undefined,
    })
    expect(restored[2]).toBe(nodes[2])
  })
})

describe('historyShortcutAction', () => {
  it('recognizes Cmd/Ctrl+Z for undo and Cmd/Ctrl+Shift+Z or Ctrl+Y for redo', () => {
    expect(historyShortcutAction({ key: 'z', metaKey: true, ctrlKey: false, shiftKey: false, altKey: false })).toBe('undo')
    expect(historyShortcutAction({ key: 'Z', metaKey: false, ctrlKey: true, shiftKey: false, altKey: false })).toBe('undo')
    expect(historyShortcutAction({ key: 'z', metaKey: true, ctrlKey: false, shiftKey: true, altKey: false })).toBe('redo')
    expect(historyShortcutAction({ key: 'Z', metaKey: false, ctrlKey: true, shiftKey: true, altKey: false })).toBe('redo')
    expect(historyShortcutAction({ key: 'y', metaKey: false, ctrlKey: true, shiftKey: false, altKey: false })).toBe('redo')
  })

  it('ignores Alt-modified shortcuts, macOS Cmd+Y, and unrelated keys', () => {
    expect(historyShortcutAction({ key: 'z', metaKey: true, ctrlKey: false, shiftKey: false, altKey: true })).toBeNull()
    expect(historyShortcutAction({ key: 'y', metaKey: true, ctrlKey: false, shiftKey: false, altKey: false })).toBeNull()
    expect(historyShortcutAction({ key: 'z', metaKey: false, ctrlKey: false, shiftKey: false, altKey: false })).toBeNull()
    expect(historyShortcutAction({ key: 'v', metaKey: true, ctrlKey: false, shiftKey: false, altKey: false })).toBeNull()
  })
})

describe('selectionHistoryDelta', () => {
  it('maps plain ArrowLeft and ArrowRight to -1 and 1', () => {
    expect(selectionHistoryDelta({ key: 'ArrowLeft', metaKey: false, ctrlKey: false, shiftKey: false, altKey: false })).toBe(-1)
    expect(selectionHistoryDelta({ key: 'ArrowRight', metaKey: false, ctrlKey: false, shiftKey: false, altKey: false })).toBe(1)
  })

  it('ignores modified arrow keys and unrelated keys', () => {
    expect(selectionHistoryDelta({ key: 'ArrowLeft', metaKey: true, ctrlKey: false, shiftKey: false, altKey: false })).toBeNull()
    expect(selectionHistoryDelta({ key: 'ArrowLeft', metaKey: false, ctrlKey: true, shiftKey: false, altKey: false })).toBeNull()
    expect(selectionHistoryDelta({ key: 'ArrowLeft', metaKey: false, ctrlKey: false, shiftKey: true, altKey: false })).toBeNull()
    expect(selectionHistoryDelta({ key: 'ArrowRight', metaKey: false, ctrlKey: false, shiftKey: false, altKey: true })).toBeNull()
    expect(selectionHistoryDelta({ key: 'ArrowUp', metaKey: false, ctrlKey: false, shiftKey: false, altKey: false })).toBeNull()
  })
})

describe('nextFlowStepIndex', () => {
  it('advances and retreats through flow steps', () => {
    expect(nextFlowStepIndex(0, 3, 1)).toBe(1)
    expect(nextFlowStepIndex(1, 3, 1)).toBe(2)
    expect(nextFlowStepIndex(2, 3, -1)).toBe(1)
    expect(nextFlowStepIndex(1, 3, -1)).toBe(0)
  })

  it('returns null past the first or last step', () => {
    expect(nextFlowStepIndex(2, 3, 1)).toBeNull()
    expect(nextFlowStepIndex(0, 3, -1)).toBeNull()
  })

  it('handles single-step and empty flows', () => {
    expect(nextFlowStepIndex(0, 1, 1)).toBeNull()
    expect(nextFlowStepIndex(0, 1, -1)).toBeNull()
    expect(nextFlowStepIndex(0, 0, 1)).toBeNull()
    expect(nextFlowStepIndex(0, 0, -1)).toBeNull()
  })
})
