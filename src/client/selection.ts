import type { Selection } from './context'
import { isEntityInView } from './graph'
import type { Architecture } from './model'

/**
 * Narrows the selection to what the current view shows, or null when none of it is in view.
 * Bundled connections keep only their in-view connections and become a single connection when one remains.
 */
export function selectionInView(
  selection: Selection | null,
  arch: Architecture,
  viewArch: Architecture,
  perspectiveId: string,
): Selection | null {
  if (!selection) return null
  if (selection.type === 'entity') return isEntityInView(arch, viewArch, selection.id, perspectiveId) ? selection : null
  const visible = selection.connectionIds.filter((id) => isEntityInView(arch, viewArch, id, perspectiveId))
  if (visible.length === 0) return null
  if (visible.length === 1) return { type: 'entity', id: visible[0] }
  return visible.length === selection.connectionIds.length ? selection : { ...selection, connectionIds: visible }
}
