import { createContext, useContext } from 'react'

export type Selection = { type: 'entity'; id: string } | { type: 'bundle'; edgeId: string; connectionIds: string[]; source: string; target: string }

export interface Actions {
  toggleContainer: (id: string) => void
  collapseAllGroups: () => void
  expandAllGroups: () => void
  selectEdge: (edgeId: string, connectionIds: string[], source: string, target: string, stepNumber?: number) => void
}

export const ActionsContext = createContext<Actions>({
  toggleContainer: () => {},
  collapseAllGroups: () => {},
  expandAllGroups: () => {},
  selectEdge: () => {},
})

export const useActions = () => useContext(ActionsContext)

export interface EdgeLabelHoverInfo {
  clientPoint: { x: number; y: number }
  shiftKey: boolean
}

export const EdgeLabelHoverContext = createContext<
  (edgeId: string, hovered: boolean, info?: EdgeLabelHoverInfo) => void
>(() => {})

export const useEdgeLabelHover = () => useContext(EdgeLabelHoverContext)

export const EdgeOptionNavigateContext = createContext<(source: string, target: string) => void>(() => {})

export const useEdgeOptionNavigate = () => useContext(EdgeOptionNavigateContext)
