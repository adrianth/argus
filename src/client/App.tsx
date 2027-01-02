import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { ReactFlowProvider } from '@xyflow/react'
import { parseArchitecture, type ParseResult } from './parse'
import {
  clampPerspectiveForFlow,
  defaultPerspectiveId,
  displayName,
  flowAllowedPerspectiveIds,
  type Architecture,
  type Diagnostic,
  type Flow,
} from './model'
import { collapsibleGroupIds, filterByFlow, resolveFocusNodeIds, resolveNavigationTarget } from './graph'
import {
  INNER_LAYOUT_HINT,
  OUTER_LAYOUTS,
  OUTER_LAYOUT_HINT,
  formatLayoutLabel,
  layoutForOuterInner,
  outerLayoutOption,
  splitLayoutKind,
  type LayoutKind,
} from './layout'
import {
  activeLayoutPreferences,
  applyLoadedLayoutPreferences,
  createInitialLayoutPreferenceState,
  updateLayoutPreference,
  updateNodeSpacingPreference,
  type LayoutPreferenceState,
} from './layoutPreferences'
import { ActionsContext, type Actions, type Selection } from './context'
import { selectionInView } from './selection'
import { canExport, downloadExport, readEmbeddedPayload, type ExportPayload } from './exporter'
import type { ExtensionSnapshot } from './extensions'
import {
  clearHistory,
  createHistory,
  historyShortcutAction,
  invalidateScope,
  nextFlowStepIndex,
  pushCommand,
  redoHistory,
  selectionHistoryDelta,
  undoHistory,
  type CommandHistory,
  type HistoryCommand,
} from './history'
import { buildFlowUrlSearch, fetchYamlFromUrl, getFlowUrlParam, getYamlUrlParam } from './urlLoader'
import {
  buildFileUrlSearch,
  fetchCapabilities,
  fetchExtensionSnapshot,
  fetchServerFile,
  fetchServerFiles,
  getServerFileParam,
  hasServerHint,
  reconcileHotReloadViewState,
  sortDiagramFiles,
  type LiveStatus,
  type ServerCapabilities,
} from './serverClient'
import {
  DEFAULT_UI_CONFIG,
  READY_MESSAGE_TYPE,
  mergeUiConfig,
  parseConfigureMessage,
  parseYamlMessage,
  resolveBorder,
  resolveEffectiveUiConfig,
  resolveLoadDefaults,
  resolveToolbarAutoHide,
  resolveToolbarVisibility,
  type LoadYamlDefaults,
  type UiConfig,
} from './messageLoader'
import {
  clipboardFileName,
  formatCopiedYamlMessage,
  isCopyShortcut,
  isEditableTarget,
  isPasteShortcut,
} from './clipboard'
import { Diagram, type DiagramHistoryHandle, type FocusRequest } from './components/Diagram'
import { isSidebarToggleShortcut, Sidebar } from './components/Sidebar'
import { DiagnosticsPanel } from './components/DiagnosticsPanel'
import { Search } from './components/Search'
import { isThemeToggleShortcut, ThemeContext, useThemeMode, type ThemeMode } from './theme'
import { UiIcon } from './icons'
import {
  computePopoverPosition,
  computeToolbarFit,
  getToolbarAvailableWidth,
  measureToolbarMetrics,
  type ToolbarFit,
  type ToolbarMetrics,
} from './toolbarFit'
import exampleYaml from './example.yaml?raw'
import promptTemplate from '../../resources/prompts/argus-prompt-template.md?raw'
import logoUrl from '../../resources/images/logo.svg'

const THEME_ICON = { light: 'sun', dark: 'moon' } as const
const NEXT_THEME: Record<ThemeMode, ThemeMode> = { light: 'dark', dark: 'light' }

const embedded: ExportPayload | null = readEmbeddedPayload()

interface Loaded {
  fileName: string
  yaml: string
  result: ParseResult
}

interface InitialDefaults {
  flowId: string
  perspectiveId: string | undefined
  layout?: LayoutKind
  focusIds: string[]
  diagnostics: Diagnostic[]
}

function computeInitialDefaults(
  arch: Architecture | null,
  overrides?: LoadYamlDefaults,
  urlFlow?: string | null,
): InitialDefaults {
  const defaults = arch?.document?.defaults
  const resolved = resolveLoadDefaults(arch, overrides, urlFlow)
  const flow = resolved.flowId && arch ? arch.flows[resolved.flowId] : undefined
  const basePerspective = arch ? defaultPerspectiveId(arch) ?? '' : ''
  const effectivePerspective = resolved.perspectiveId ?? basePerspective
  const focusIds =
    arch && defaults?.focus?.length
      ? resolveFocusNodeIds(arch, defaults.focus, { perspectiveId: effectivePerspective, flow })
      : []
  return {
    flowId: resolved.flowId,
    perspectiveId: resolved.perspectiveId,
    layout: resolved.layout,
    focusIds,
    diagnostics: resolved.diagnostics,
  }
}

const EMPTY_SET: ReadonlySet<string> = new Set()

const embeddedUrlFlow = typeof window !== 'undefined' ? getFlowUrlParam(window.location.search) : null
const embeddedParsed: ParseResult | null = embedded ? parseArchitecture(embedded.yaml) : null
const embeddedArch: Architecture | null = embeddedParsed?.architecture ?? null
const embeddedDefaults = computeInitialDefaults(embeddedArch)
const embeddedHasValidUrlFlow = Boolean(embeddedUrlFlow && embeddedArch?.flows[embeddedUrlFlow])
const embeddedHasInvalidUrlFlow = Boolean(embeddedUrlFlow && embeddedArch && !embeddedArch.flows[embeddedUrlFlow])
const embeddedResult: ParseResult | null =
  embeddedParsed && embeddedHasInvalidUrlFlow
    ? {
        ...embeddedParsed,
        diagnostics: [
          ...embeddedParsed.diagnostics,
          {
            severity: 'warning',
            message: `URL query parameter "flow" "${embeddedUrlFlow}" does not exist.`,
          },
        ],
      }
    : embeddedParsed
const embeddedFlowId = embeddedHasValidUrlFlow
  ? embeddedUrlFlow!
  : embedded?.view.flow !== undefined
    ? embedded.view.flow
    : embeddedDefaults.flowId
const embeddedFlow = embeddedFlowId && embeddedArch ? embeddedArch.flows[embeddedFlowId] : undefined
const embeddedRawPerspectiveId =
  embedded?.view.perspective !== undefined ? embedded.view.perspective : embeddedDefaults.perspectiveId
const embeddedPerspectiveId =
  embedded?.view.perspective !== undefined || embeddedHasValidUrlFlow
    ? clampPerspectiveForFlow(embeddedRawPerspectiveId, embeddedFlow, { allowUngrouped: true })
    : embeddedDefaults.perspectiveId
const embeddedCollapsed = new Set(embedded?.view.collapsed ?? [])
const embeddedFocusIds =
  embedded && embeddedArch?.document?.defaults?.focus?.length
    ? resolveFocusNodeIds(embeddedArch, embeddedArch.document.defaults.focus, {
        perspectiveId: embeddedPerspectiveId ?? (defaultPerspectiveId(embeddedArch) ?? ''),
        collapsed: embeddedCollapsed,
        flow: embeddedFlow,
      })
    : []

export default function App() {
  const [loaded, setLoaded] = useState<Loaded | null>(
    embedded && embeddedResult ? { fileName: embedded.fileName, yaml: embedded.yaml, result: embeddedResult } : null,
  )
  const [layoutPrefs, setLayoutPrefs] = useState<LayoutPreferenceState>(() =>
    createInitialLayoutPreferenceState(
      embedded
        ? {
            layout: embedded.view.layout,
            isFlow: !!embeddedFlow,
            documentId: embeddedArch?.document?.id,
          }
        : null,
    ),
  )
  const [perspectiveId, setPerspectiveId] = useState<string | undefined>(() => (embedded ? embeddedPerspectiveId : undefined))
  const [preFlowPerspectiveId, setPreFlowPerspectiveId] = useState<string | undefined>(undefined)
  const [collapsed, setCollapsed] = useState<ReadonlySet<string>>(() => embeddedCollapsed)
  const [selection, setSelection] = useState<Selection | null>(null)
  const [multiSelection, setMultiSelection] = useState<ReadonlySet<string>>(EMPTY_SET)
  const [sidebarHidden, setSidebarHidden] = useState(false)
  const [sidebarDragHidden, setSidebarDragHidden] = useState(false)
  const [history, setHistory] = useState<{ items: Selection[]; index: number }>({ items: [], index: -1 })
  const [flowId, setFlowId] = useState(() => (embedded ? embeddedFlowId : ''))
  const [stepIndex, setStepIndex] = useState(0)
  const [focus, setFocus] = useState<FocusRequest | null>(() =>
    embeddedFocusIds.length > 0 ? { ids: embeddedFocusIds, nonce: 1, zoomToReadable: true } : null,
  )
  const [dragging, setDragging] = useState(false)
  const [promptCopied, setPromptCopied] = useState(false)
  const [copyNotice, setCopyNotice] = useState<{ id: number; message: string } | null>(null)
  const copyNoticeTimerRef = useRef<number | null>(null)
  const copyNoticeIdRef = useRef(0)
  const showCopyNotice = useCallback((message: string) => {
    if (copyNoticeTimerRef.current !== null) window.clearTimeout(copyNoticeTimerRef.current)
    copyNoticeIdRef.current += 1
    setCopyNotice({ id: copyNoticeIdRef.current, message })
    copyNoticeTimerRef.current = window.setTimeout(() => {
      copyNoticeTimerRef.current = null
      setCopyNotice(null)
    }, 3000)
  }, [])
  useEffect(
    () => () => {
      if (copyNoticeTimerRef.current !== null) window.clearTimeout(copyNoticeTimerRef.current)
    },
    [],
  )
  const [downloadOpen, setDownloadOpen] = useState(false)
  const [layoutOpen, setLayoutOpen] = useState(false)
  const [urlLoading, setUrlLoading] = useState(false)
  const [urlError, setUrlError] = useState<string | null>(null)
  const [documentKey, setDocumentKey] = useState(0)
  const [serverCaps, setServerCaps] = useState<ServerCapabilities | null>(null)
  const [serverFiles, setServerFiles] = useState<string[]>([])
  const [activeServerFile, setActiveServerFile] = useState<string | null>(null)
  const [extensionSnapshot, setExtensionSnapshot] = useState<ExtensionSnapshot | undefined>(() => embedded?.extensions)
  const [exportableExtensionIds, setExportableExtensionIds] = useState<ReadonlySet<string>>(
    () => new Set(embedded?.extensions?.observations.map((observation) => observation.provenance.extensionId) ?? []),
  )
  const [extensionsLoading, setExtensionsLoading] = useState(false)
  const [extensionsError, setExtensionsError] = useState<string | null>(null)
  const [liveStatus, setLiveStatus] = useState<LiveStatus>('off')
  const [livePaused, setLivePaused] = useState(false)
  const [liveError, setLiveError] = useState<string | null>(null)
  const fileInput = useRef<HTMLInputElement>(null)
  const pasteSink = useRef<HTMLDivElement>(null)
  const downloadMenuRef = useRef<HTMLDivElement>(null)
  const downloadPanelRef = useRef<HTMLDivElement>(null)
  const layoutMenuRef = useRef<HTMLDivElement>(null)
  const layoutTriggerRef = useRef<HTMLButtonElement>(null)
  const layoutPanelRef = useRef<HTMLDivElement>(null)
  const manualLoadRef = useRef(false)
  const commandHistoryRef = useRef<CommandHistory>(createHistory())
  const diagramHistoryRef = useRef<DiagramHistoryHandle | null>(null)
  const toolbarRef = useRef<HTMLElement>(null)
  const toolbarMetricsRef = useRef<ToolbarMetrics | null>(null)
  const [toolbarFit, setToolbarFit] = useState<ToolbarFit>('full')
  const [uiConfig, setUiConfig] = useState<UiConfig>(DEFAULT_UI_CONFIG)
  const embedRef = useRef(DEFAULT_UI_CONFIG.embed)
  const activePrefs = activeLayoutPreferences(layoutPrefs, uiConfig.embed)
  const regularLayout = activePrefs.regularLayout
  const flowLayout = activePrefs.flowLayout
  const nodeSpacing = activePrefs.nodeSpacing
  const changeNodeSpacing = useCallback((value: number) => {
    const isEmbed = embedRef.current
    setLayoutPrefs((prev) => updateNodeSpacingPreference(prev, { embed: isEmbed, value }))
  }, [])
  const [themeMode, setThemeMode] = useThemeMode({
    embed: uiConfig.embed,
    configuredTheme: uiConfig.theme,
  })
  const [toolbarHovered, setToolbarHovered] = useState(false)
  const [toolbarControlFocused, setToolbarControlFocused] = useState(false)

  const result = loaded?.result ?? null
  const arch = result?.architecture ?? null

  const effectiveUiConfig = useMemo(
    () => resolveEffectiveUiConfig(uiConfig, arch?.document?.defaults?.toolbar),
    [uiConfig, arch?.document?.defaults?.toolbar],
  )
  const toolbarVisibility = useMemo(() => resolveToolbarVisibility(effectiveUiConfig), [effectiveUiConfig])
  const showBrand = toolbarVisibility.brand || (!arch && effectiveUiConfig.toolbarItems.brand !== false)
  const showBorder = resolveBorder(effectiveUiConfig)
  const showToolbar = effectiveUiConfig.toolbarVisible
  const allowDropAndPaste = !embedded && showToolbar && (toolbarVisibility.open || toolbarVisibility.paste)
  const isDownloadOpen = downloadOpen && showToolbar && toolbarVisibility.download
  const isLayoutOpen = layoutOpen && showToolbar && toolbarVisibility.layout && !!arch
  const toolbarAutoHide = showToolbar && resolveToolbarAutoHide(effectiveUiConfig)
  const toolbarInLayout = showToolbar && !toolbarAutoHide
  const toolbarRevealed = !toolbarAutoHide || toolbarHovered || toolbarControlFocused || isDownloadOpen || isLayoutOpen

  const activeFlow = arch && flowId ? arch.flows[flowId] : undefined
  const perspectives = useMemo(() => Object.values(arch?.perspectives ?? {}), [arch])
  const dropdownPerspectives = useMemo(() => {
    const allowed = flowAllowedPerspectiveIds(activeFlow)
    if (!allowed) return perspectives
    const allowedSet = new Set(allowed)
    return perspectives.filter((p) => allowedSet.has(p.id))
  }, [perspectives, activeFlow])
  const effectivePerspectiveId = useMemo(() => {
    if (!arch) return ''
    const base =
      perspectiveId === ''
        ? ''
        : perspectiveId && arch.perspectives[perspectiveId]
          ? perspectiveId
          : defaultPerspectiveId(arch) ?? ''
    return clampPerspectiveForFlow(base, activeFlow, { allowUngrouped: true }) ?? ''
  }, [arch, perspectiveId, activeFlow])

  const flows = useMemo(
    () => Object.values(arch?.flows ?? {}).sort((a, b) => (a.name || a.id).localeCompare(b.name || b.id)),
    [arch],
  )
  const viewArch = useMemo(() => (arch && activeFlow ? filterByFlow(arch, activeFlow) : arch), [arch, activeFlow])
  const layout = activeFlow ? flowLayout : regularLayout
  // The sidebar and canvas reflect the active view; a selection outside it is kept until a view shows it again.
  const viewSelection = useMemo(
    () => (arch && viewArch ? selectionInView(selection, arch, viewArch, effectivePerspectiveId) : null),
    [selection, arch, viewArch, effectivePerspectiveId],
  )

  const changeLayout = (kind: LayoutKind) => {
    if (kind === layout) {
      diagramHistoryRef.current?.rerunLayout()
      return
    }
    const isEmbed = embedRef.current
    const documentId = arch?.document?.id
    setLayoutPrefs((prev) =>
      updateLayoutPreference(prev, { embed: isEmbed, isFlow: !!activeFlow, layout: kind, documentId }),
    )
  }

  const syncFlowQueryParam = useCallback((nextFlowId: string | null, mode: 'replace' | 'push' = 'replace') => {
    if (typeof window === 'undefined') return
    const nextSearch = buildFlowUrlSearch(window.location.search, nextFlowId)
    if (nextSearch !== window.location.search) {
      const nextUrl = `${window.location.pathname}${nextSearch}${window.location.hash}`
      if (mode === 'push') {
        window.history.pushState(null, '', nextUrl)
      } else {
        window.history.replaceState(null, '', nextUrl)
      }
    }
  }, [])

  const applyLoaded = useCallback((
    fileName: string | undefined,
    yaml: string,
    defaultOverrides?: LoadYamlDefaults,
    urlFlow?: string | null,
  ) => {
    const parsed = parseArchitecture(yaml)
    const init = computeInitialDefaults(parsed.architecture, defaultOverrides, urlFlow)
    if (urlFlow && parsed.architecture && !parsed.architecture.flows[urlFlow]) {
      syncFlowQueryParam(null)
    }
    const result: ParseResult =
      init.diagnostics.length > 0 ? { ...parsed, diagnostics: [...parsed.diagnostics, ...init.diagnostics] } : parsed
    const documentId = parsed.architecture?.document?.id
    const resolvedFileName = fileName ?? clipboardFileName(documentId)
    setLoaded({ fileName: resolvedFileName, yaml, result })
    setDocumentKey((k) => k + 1)
    setUrlError(null)
    setUrlLoading(false)
    setLiveError(null)
    setExtensionSnapshot(undefined)
    setExportableExtensionIds(new Set())
    setExtensionsError(null)
    setSelection(null)
    setMultiSelection(EMPTY_SET)
    setSidebarHidden(false)
    setSidebarDragHidden(false)
    setHistory({ items: [], index: -1 })
    commandHistoryRef.current = clearHistory(commandHistoryRef.current)
    setPerspectiveId(init.perspectiveId)
    setPreFlowPerspectiveId(undefined)
    setCollapsed(new Set())
    setFlowId(init.flowId)
    setStepIndex(0)
    const isEmbed = embedRef.current
    setLayoutPrefs((prev) =>
      applyLoadedLayoutPreferences(prev, {
        embed: isEmbed,
        isFlow: !!init.flowId,
        layout: init.layout,
        documentId,
      }),
    )
    setFocus(
      init.focusIds.length > 0
        ? (f) => ({ ids: init.focusIds, nonce: (f?.nonce ?? 0) + 1, zoomToReadable: true })
        : null,
    )
  }, [syncFlowQueryParam])

  const viewStateRef = useRef({
    perspectiveId,
    preFlowPerspectiveId,
    flowId,
    stepIndex,
    collapsed,
    selection,
    multiSelection,
    hasValidArch: !!arch,
  })
  viewStateRef.current = {
    perspectiveId,
    preFlowPerspectiveId,
    flowId,
    stepIndex,
    collapsed,
    selection,
    multiSelection,
    hasValidArch: !!arch,
  }
  const livePausedRef = useRef(livePaused)
  livePausedRef.current = livePaused

  const applyHotReload = useCallback((fileName: string, yaml: string) => {
    const parsed = parseArchitecture(yaml)
    if (parsed.architecture) {
      const reconciled = reconcileHotReloadViewState(parsed.architecture, viewStateRef.current)
      if (viewStateRef.current.flowId && !reconciled.flowId) {
        syncFlowQueryParam(null)
      }
      setLoaded({ fileName, yaml, result: parsed })
      setLiveError(null)
      setPerspectiveId(reconciled.perspectiveId)
      setPreFlowPerspectiveId(reconciled.preFlowPerspectiveId)
      setFlowId(reconciled.flowId)
      setStepIndex(reconciled.stepIndex)
      setCollapsed(reconciled.collapsed)
      setSelection(reconciled.selection)
      setMultiSelection(reconciled.multiSelection)
      return
    }
    const firstErr = parsed.diagnostics.find((d) => d.severity === 'error') ?? parsed.diagnostics[0]
    const loc = firstErr?.line !== undefined ? ` (line ${firstErr.line}, col ${firstErr.column ?? 1})` : ''
    const message = firstErr ? `${firstErr.message}${loc}` : 'Invalid YAML architecture file.'
    if (viewStateRef.current.hasValidArch) {
      setLiveError(`Live reload paused on syntax error in ${fileName}: ${message}`)
    } else {
      setLoaded({ fileName, yaml, result: parsed })
      setLiveError(null)
    }
  }, [syncFlowQueryParam])

  const syncFileQueryParam = useCallback((filePath: string | null) => {
    if (typeof window === 'undefined') return
    const nextSearch = buildFileUrlSearch(window.location.search, filePath)
    if (nextSearch !== window.location.search) {
      window.history.replaceState(null, '', `${window.location.pathname}${nextSearch}${window.location.hash}`)
    }
  }, [])

  const openServerFile = useCallback(
    async (filePath: string, syncUrl = true, urlFlow?: string | null) => {
      try {
        const payload = await fetchServerFile(filePath)
        setActiveServerFile(payload.path)
        if (syncUrl) {
          syncFileQueryParam(payload.path)
          syncFlowQueryParam(null)
        }
        applyLoaded(payload.path, payload.yaml, undefined, syncUrl ? null : urlFlow)
      } catch (err: unknown) {
        setLiveError(err instanceof Error ? err.message : `Failed to load ${filePath}.`)
      }
    },
    [applyLoaded, syncFileQueryParam, syncFlowQueryParam],
  )

  const recordCommand = useCallback((command: HistoryCommand) => {
    commandHistoryRef.current = pushCommand(commandHistoryRef.current, command)
  }, [])

  const applyCommand = useCallback((command: HistoryCommand, direction: 'undo' | 'redo') => {
    switch (command.type) {
      case 'canvas-geometry':
        diagramHistoryRef.current?.applyGeometry(direction === 'undo' ? command.before : command.after)
        break
      case 'canvas-edge-remove':
        if (direction === 'undo') {
          diagramHistoryRef.current?.restoreEdges(command.edges)
        } else {
          diagramHistoryRef.current?.removeEdges(command.edges.map((e) => e.id))
        }
        break
      case 'canvas-node-remove':
        if (direction === 'undo') {
          diagramHistoryRef.current?.restoreNodes(command.nodes)
        } else {
          diagramHistoryRef.current?.removeNodes(command.nodes.map((n) => n.id))
        }
        break
    }
  }, [])

  const loadText = useCallback(
    (fileName: string | undefined, yaml: string, defaultOverrides?: LoadYamlDefaults) => {
      manualLoadRef.current = true
      setActiveServerFile(null)
      setLiveError(null)
      syncFileQueryParam(null)
      syncFlowQueryParam(null)
      applyLoaded(fileName, yaml, defaultOverrides)
    },
    [applyLoaded, syncFileQueryParam, syncFlowQueryParam],
  )

  const loadFile = useCallback(
    async (file: File) => loadText(file.name, await file.text()),
    [loadText],
  )

  const loadFromClipboard = useCallback(async () => {
    try {
      const text = await navigator.clipboard.readText()
      if (!text.trim()) {
        window.alert('Clipboard is empty.')
        return
      }
      loadText(undefined, text)
    } catch {
      window.alert('Could not read the clipboard. Your browser may require permission, or try pasting with Ctrl/Cmd+V instead.')
    }
  }, [loadText])

  const copyPromptTemplate = useCallback(async () => {
    try {
      await navigator.clipboard.writeText(promptTemplate)
      setPromptCopied(true)
      setTimeout(() => setPromptCopied(false), 2000)
    } catch {
      window.alert('Could not copy to the clipboard. Your browser may require permission.')
    }
  }, [])

  const select = useCallback((sel: Selection | null) => {
    setSelection(sel)
    if (!sel) return
    setHistory((h) => {
      const cur = h.items[h.index]
      if (cur && JSON.stringify(cur) === JSON.stringify(sel)) return h
      const items = [...h.items.slice(0, h.index + 1), sel]
      return { items, index: items.length - 1 }
    })
  }, [])

  const actions = useMemo<Actions>(
    () => ({
      toggleContainer: (id) =>
        setCollapsed((prev) => {
          const next = new Set(prev)
          if (!next.delete(id)) next.add(id)
          return next
        }),
      collapseAllGroups: () => {
        if (!viewArch) return
        setCollapsed(new Set(collapsibleGroupIds(viewArch, effectivePerspectiveId)))
      },
      expandAllGroups: () => setCollapsed(new Set()),
      selectEdge: (edgeId, connectionIds, source, target, stepNumber) => {
        if (stepNumber !== undefined && activeFlow) {
          const index = stepNumber - 1
          const st = activeFlow.steps[index]
          if (st) {
            setStepIndex(index)
            select({ type: 'entity', id: st.connection })
            setMultiSelection(EMPTY_SET)
            setFocus((f) => ({ ids: [source, target], nonce: (f?.nonce ?? 0) + 1, onlyIfHidden: true }))
            return
          }
        }
        select(
          connectionIds.length === 1
            ? { type: 'entity', id: connectionIds[0] }
            : { type: 'bundle', edgeId, connectionIds, source, target },
        )
        setMultiSelection(EMPTY_SET)
        setFocus((f) => ({ ids: [source, target], nonce: (f?.nonce ?? 0) + 1, onlyIfHidden: true }))
      },
    }),
    [select, activeFlow, viewArch, effectivePerspectiveId],
  )

  const getRestorePerspectiveId = useCallback((): string => {
    if (!arch) return ''
    if (preFlowPerspectiveId === '') return ''
    if (preFlowPerspectiveId && arch.perspectives[preFlowPerspectiveId]) return preFlowPerspectiveId
    return defaultPerspectiveId(arch) ?? ''
  }, [arch, preFlowPerspectiveId])

  // Selects an entity from anywhere in the UI, revealing it if it is hidden in a collapsed group, and clears multi-selection.
  const navigate = useCallback(
    (
      id: string,
      {
        record = true,
        onlyIfHidden = false,
        zoomToReadable = false,
        fit = false,
        flowOverride,
        perspectiveOverride,
      }: {
        record?: boolean
        onlyIfHidden?: boolean
        zoomToReadable?: boolean
        fit?: boolean
        flowOverride?: Flow
        perspectiveOverride?: string
      } = {},
    ) => {
      if (!arch) return
      if (id in arch.artifacts || id in arch.sources) {
        if (record) select({ type: 'entity', id })
        else setSelection({ type: 'entity', id })
        setMultiSelection(EMPTY_SET)
        return
      }
      const navFlow = flowOverride ?? activeFlow
      const navViewArch = flowOverride ? filterByFlow(arch, flowOverride) : viewArch
      const navPerspective = perspectiveOverride ?? effectivePerspectiveId
      const plan = resolveNavigationTarget(arch, id, {
        perspectiveId: navPerspective,
        collapsed,
        viewArch: navViewArch ?? undefined,
        hasActiveFlow: !!navFlow,
        allowedPerspectives: navFlow?.perspectives,
        restorePerspectiveId: getRestorePerspectiveId(),
        zoomToReadable,
      })
      if (plan.exitFlow) {
        setFlowId('')
        setStepIndex(0)
        setPreFlowPerspectiveId(undefined)
      }
      if (plan.perspectiveId !== undefined) {
        setPerspectiveId(plan.perspectiveId)
      }
      if (plan.expandGroups.length > 0) {
        setCollapsed((prev) => {
          const next = new Set(prev)
          for (const g of plan.expandGroups) next.delete(g)
          return next
        })
      }
      if (record) select({ type: 'entity', id })
      else setSelection({ type: 'entity', id })
      setMultiSelection(EMPTY_SET)
      setFocus((f) => ({ ids: plan.ids, nonce: (f?.nonce ?? 0) + 1, onlyIfHidden, zoomToReadable, fit }))
    },
    [arch, viewArch, activeFlow, collapsed, effectivePerspectiveId, getRestorePerspectiveId, select],
  )

  const step = useCallback(
    (delta: -1 | 1) => {
      const index = history.index + delta
      const sel = history.items[index]
      if (!sel) return false
      setHistory({ ...history, index })
      if (sel.type === 'entity') navigate(sel.id, { record: false, fit: true })
      else {
        setSelection(sel)
        setMultiSelection(EMPTY_SET)
        setFocus((f) => ({ ids: [sel.source, sel.target], nonce: (f?.nonce ?? 0) + 1, fit: true }))
      }
      return true
    },
    [history, navigate],
  )
  const goToStep = useCallback(
    (index: number, f: Flow | undefined = activeFlow, perspectiveOverride?: string) => {
      const st = f?.steps[index]
      if (!st) return
      setStepIndex(index)
      navigate(st.connection, { onlyIfHidden: true, flowOverride: f, perspectiveOverride })
    },
    [activeFlow, navigate],
  )
  const exitFlowView = useCallback(
    (syncUrl = true) => {
      setFlowId('')
      setStepIndex(0)
      setPerspectiveId(getRestorePerspectiveId())
      setPreFlowPerspectiveId(undefined)
      if (syncUrl) syncFlowQueryParam(null, 'push')
    },
    [getRestorePerspectiveId, syncFlowQueryParam],
  )
  const chooseFlow = useCallback(
    (id: string, syncUrl = true) => {
      if (!id) {
        exitFlowView(syncUrl)
        return
      }
      setFlowId(id)
      setStepIndex(0)
      if (syncUrl) syncFlowQueryParam(id, 'push')
      if (arch) {
        const f = arch.flows[id]
        if (!activeFlow) {
          setPreFlowPerspectiveId(effectivePerspectiveId)
        }
        const nextPerspective = clampPerspectiveForFlow(effectivePerspectiveId, f) ?? effectivePerspectiveId
        if (nextPerspective !== effectivePerspectiveId) {
          setPerspectiveId(nextPerspective)
        }
        goToStep(0, f, nextPerspective)
      }
    },
    [activeFlow, arch, effectivePerspectiveId, exitFlowView, goToStep, syncFlowQueryParam],
  )

  // Keep active flow in sync with browser Back/Forward navigation.
  useEffect(() => {
    const onPopState = () => {
      const nextFlow = getFlowUrlParam(window.location.search)
      if (!nextFlow) {
        if (flowId) exitFlowView(false)
        return
      }
      if (arch && !arch.flows[nextFlow]) {
        if (flowId) exitFlowView(false)
        syncFlowQueryParam(null, 'replace')
        return
      }
      if (nextFlow !== flowId) {
        chooseFlow(nextFlow, false)
      }
    }
    window.addEventListener('popstate', onPopState)
    return () => window.removeEventListener('popstate', onPopState)
  }, [arch, chooseFlow, exitFlowView, flowId, syncFlowQueryParam])

  // Keep the current step in sync when a connection of the flow is picked elsewhere.
  useEffect(() => {
    if (!activeFlow || selection?.type !== 'entity') return
    const current = activeFlow.steps[stepIndex]?.connection
    if (current === selection.id) return
    const i = activeFlow.steps.findIndex((s) => s.connection === selection.id)
    if (i >= 0) setStepIndex(i)
  }, [activeFlow, selection, stepIndex])

  // Escape leaves flow view; inside text fields it keeps its own meaning (e.g. closing search).
  useEffect(() => {
    if (!activeFlow) return
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return
      const el = e.target as HTMLElement | null
      if (el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.isContentEditable)) return
      exitFlowView()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [activeFlow, exitFlowView])

  // View/layout switches discard canvas-scoped geometry commands while preserving future document-level edits.
  useEffect(() => {
    commandHistoryRef.current = invalidateScope(commandHistoryRef.current, 'canvas')
  }, [viewArch, effectivePerspectiveId, layout, activeFlow, collapsed, nodeSpacing])

  // Global Undo/Redo shortcuts; yield to native browser undo inside editable inputs.
  useEffect(() => {
    if (!arch) return
    const isEditable = (t: EventTarget | null) => {
      const el = t as HTMLElement | null
      return !!el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.isContentEditable)
    }
    const onKeyDown = (e: KeyboardEvent) => {
      const action = historyShortcutAction(e)
      if (!action) return
      if (isEditable(e.target) && e.target !== pasteSink.current) return
      if (diagramHistoryRef.current?.isDragging()) {
        if (action !== 'undo') return
        e.preventDefault()
        const finished = diagramHistoryRef.current.finishActiveDrag()
        if (finished) {
          commandHistoryRef.current = pushCommand(commandHistoryRef.current, finished)
        }
        const res = undoHistory(commandHistoryRef.current)
        if (!res.command) return
        commandHistoryRef.current = res.history
        applyCommand(res.command, 'undo')
        return
      }
      e.preventDefault()
      const res = action === 'undo' ? undoHistory(commandHistoryRef.current) : redoHistory(commandHistoryRef.current)
      if (!res.command) return
      commandHistoryRef.current = res.history
      applyCommand(res.command, action)
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [arch, applyCommand])

  // In the regular view, Escape closes the sidebar by clearing the selection.
  useEffect(() => {
    if (activeFlow || !viewSelection || sidebarHidden || sidebarDragHidden) return
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return
      const el = e.target as HTMLElement | null
      if (el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.isContentEditable)) return
      setSelection(null)
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [activeFlow, viewSelection, sidebarHidden, sidebarDragHidden])

  // Left/Right arrow keys step through the active flow in flow view, or navigate selection history otherwise.
  useEffect(() => {
    if (!arch) return
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.defaultPrevented) return
      const delta = selectionHistoryDelta(e)
      if (!delta) return
      const target = e.target as HTMLElement | null
      if (isEditableTarget(target) || target?.tagName === 'SELECT') return
      if (activeFlow) {
        const next = nextFlowStepIndex(stepIndex, activeFlow.steps.length, delta)
        if (next === null) return
        e.preventDefault()
        goToStep(next)
        return
      }
      if (step(delta)) e.preventDefault()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [arch, activeFlow, stepIndex, goToStep, step])

  // Plain `t` toggles between light and dark theme when not inside an editable field or select.
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.defaultPrevented) return
      if (!isThemeToggleShortcut(e)) return
      const target = e.target as HTMLElement | null
      if (isEditableTarget(target) || target?.tagName === 'SELECT') return
      e.preventDefault()
      setThemeMode(NEXT_THEME[themeMode])
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [themeMode, setThemeMode])

  // Plain `s` toggles the hide-sidebar preference (works with or without a selection/flow).
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.defaultPrevented) return
      if (!isSidebarToggleShortcut(e)) return
      const target = e.target as HTMLElement | null
      if (isEditableTarget(target) || target?.tagName === 'SELECT') return
      e.preventDefault()
      setSidebarDragHidden(false)
      setSidebarHidden((prev) => !prev)
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [])

  const canBack = history.index > 0
  const canForward = history.index < history.items.length - 1

  // Discover Argus local server capabilities only when the serve-time meta hint is present.
  useEffect(() => {
    if (embedded || !hasServerHint()) return
    const controller = new AbortController()

    void fetchCapabilities(controller.signal)
      .then(async (caps) => {
        if (controller.signal.aborted || !caps) return
        setServerCaps(caps)

        if (caps.capabilities.fileList) {
          try {
            const files = await fetchServerFiles(controller.signal)
            if (!controller.signal.aborted) setServerFiles(files)
          } catch {
            // File list will still update via SSE when available.
          }
        }

        if (manualLoadRef.current || getYamlUrlParam(window.location.search)) return
        const initialFlow = getFlowUrlParam(window.location.search)
        if (caps.mode === 'file' && caps.defaultFile) {
          await openServerFile(caps.defaultFile, false, initialFlow)
        } else if (caps.mode === 'directory') {
          const requestedFile = getServerFileParam(window.location.search)
          if (requestedFile) {
            await openServerFile(requestedFile, false, initialFlow)
          }
        }
      })
      .catch(() => {
        // Server unavailable; stay in static viewer mode.
      })

    return () => controller.abort()
  }, [openServerFile])

  useEffect(() => {
    if (!serverCaps?.capabilities.extensions || !activeServerFile || !loaded?.yaml) return
    const controller = new AbortController()
    setExtensionsLoading(true)
    setExtensionsError(null)
    void fetchExtensionSnapshot(activeServerFile, false, controller.signal)
      .then((payload) => {
        if (controller.signal.aborted) return
        setExtensionSnapshot(payload.snapshot)
        setExportableExtensionIds(new Set(payload.exportableExtensionIds))
      })
      .catch((error: unknown) => {
        if (!controller.signal.aborted) {
          setExtensionsError(error instanceof Error ? error.message : 'Failed to load extension observations.')
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) setExtensionsLoading(false)
      })
    return () => controller.abort()
  }, [serverCaps?.capabilities.extensions, activeServerFile, loaded?.yaml])

  const refreshExtensions = useCallback(() => {
    if (!serverCaps?.capabilities.extensions || !activeServerFile) return
    setExtensionsLoading(true)
    setExtensionsError(null)
    void fetchExtensionSnapshot(activeServerFile, true)
      .then((payload) => {
        setExtensionSnapshot(payload.snapshot)
        setExportableExtensionIds(new Set(payload.exportableExtensionIds))
      })
      .catch((error: unknown) => {
        setExtensionsError(error instanceof Error ? error.message : 'Failed to refresh extension observations.')
      })
      .finally(() => setExtensionsLoading(false))
  }, [serverCaps?.capabilities.extensions, activeServerFile])

  // Maintain SSE connection for live reload and directory file-list updates while in server mode.
  useEffect(() => {
    if (!serverCaps?.capabilities.liveReload) {
      setLiveStatus('off')
      return
    }
    if (!activeServerFile && !serverCaps.capabilities.fileList) {
      setLiveStatus('off')
      return
    }
    if (typeof EventSource === 'undefined') return

    const url = activeServerFile ? `/api/events?file=${encodeURIComponent(activeServerFile)}` : '/api/events'
    setLiveStatus(activeServerFile ? 'connecting' : 'off')
    const es = new EventSource(url)

    es.addEventListener('ready', () => {
      if (activeServerFile) setLiveStatus('live')
    })

    es.addEventListener('files-updated', (event) => {
      try {
        const data = JSON.parse((event as MessageEvent<string>).data) as { files?: unknown }
        if (Array.isArray(data.files)) {
          setServerFiles(sortDiagramFiles(data.files.filter((f): f is string => typeof f === 'string')))
        }
      } catch {
        // Ignore malformed payloads.
      }
    })

    es.addEventListener('file-changed', (event) => {
      if (livePausedRef.current) return
      try {
        const data = JSON.parse((event as MessageEvent<string>).data) as { path?: string; yaml?: string }
        if (data.path && typeof data.yaml === 'string' && data.path === activeServerFile) {
          applyHotReload(data.path, data.yaml)
        }
      } catch {
        // Ignore malformed payloads.
      }
    })

    es.onerror = () => {
      if (activeServerFile) setLiveStatus('reconnecting')
    }

    return () => {
      es.close()
    }
  }, [serverCaps, activeServerFile, applyHotReload])

  const toggleLivePaused = useCallback(() => {
    setLivePaused((prev) => {
      const next = !prev
      if (!next && activeServerFile) {
        void fetchServerFile(activeServerFile)
          .then((payload) => applyHotReload(payload.path, payload.yaml))
          .catch(() => {})
      }
      return next
    })
  }, [activeServerFile, applyHotReload])

  const effectiveLiveStatus: LiveStatus = activeServerFile ? (livePaused ? 'paused' : liveStatus) : 'off'

  useEffect(() => {
    if (embeddedHasInvalidUrlFlow) {
      syncFlowQueryParam(null)
    }
  }, [syncFlowQueryParam])

  useEffect(() => {
    if (embedded) return
    const rawUrl = getYamlUrlParam(window.location.search)
    if (!rawUrl) return
    const initialFlow = getFlowUrlParam(window.location.search)

    const controller = new AbortController()
    setUrlLoading(true)
    setUrlError(null)

    fetchYamlFromUrl(rawUrl, window.location.href, controller.signal)
      .then(({ fileName, yaml }) => {
        if (controller.signal.aborted || manualLoadRef.current) return
        applyLoaded(fileName, yaml, undefined, initialFlow)
      })
      .catch((err: unknown) => {
        if (controller.signal.aborted || manualLoadRef.current) return
        setUrlError(err instanceof Error ? err.message : 'Failed to download YAML from URL.')
        setUrlLoading(false)
      })

    return () => controller.abort()
  }, [applyLoaded])

  useEffect(() => {
    if (!allowDropAndPaste) return
    const prevent = (e: DragEvent) => e.preventDefault()
    window.addEventListener('dragover', prevent)
    window.addEventListener('drop', prevent)
    return () => {
      window.removeEventListener('dragover', prevent)
      window.removeEventListener('drop', prevent)
    }
  }, [allowDropAndPaste])

  const readySentRef = useRef(false)

  // Lets another page or frame load YAML (`argus:load-yaml`) or configure the viewer UI (`argus:configure`).
  useEffect(() => {
    const onMessage = (e: MessageEvent) => {
      const configPatch = parseConfigureMessage(e.data)
      if (configPatch) {
        if (configPatch.embed !== undefined) {
          embedRef.current = configPatch.embed
        }
        setUiConfig((prev) => mergeUiConfig(prev, configPatch))
        return
      }
      if (embedded) return
      const loadedYaml = parseYamlMessage(e.data)
      if (!loadedYaml) return
      loadText(loadedYaml.fileName, loadedYaml.yaml, loadedYaml.defaults)
    }
    window.addEventListener('message', onMessage)
    if (!readySentRef.current && window.parent !== window) {
      readySentRef.current = true
      window.parent.postMessage({ type: READY_MESSAGE_TYPE }, '*')
    }
    return () => window.removeEventListener('message', onMessage)
  }, [loadText])

  useEffect(() => {
    if (!toolbarAutoHide) {
      setToolbarHovered(false)
      setToolbarControlFocused(false)
    }
  }, [toolbarAutoHide])

  useEffect(() => {
    if (!allowDropAndPaste) setDragging(false)
  }, [allowDropAndPaste])

  useEffect(() => {
    if (!showToolbar || !toolbarVisibility.download) setDownloadOpen(false)
  }, [showToolbar, toolbarVisibility.download])

  // Lets the user paste YAML with Ctrl/Cmd+V as long as no form field is focused.
  // Browsers only dispatch `paste` to editable targets in some cases (e.g. Safari/Firefox on a plain page),
  // so Ctrl/Cmd+V moves focus to a hidden contenteditable sink that always receives the native paste event.
  useEffect(() => {
    if (embedded) return
    const rawUrl = getYamlUrlParam(window.location.search)
    if (!rawUrl) return
    const initialFlow = getFlowUrlParam(window.location.search)

    const controller = new AbortController()
    setUrlLoading(true)
    setUrlError(null)

    fetchYamlFromUrl(rawUrl, window.location.href, controller.signal)
      .then(({ fileName, yaml }) => {
        if (controller.signal.aborted || manualLoadRef.current) return
        applyLoaded(fileName, yaml, undefined, initialFlow)
      })
      .catch((err: unknown) => {
        if (controller.signal.aborted || manualLoadRef.current) return
        setUrlError(err instanceof Error ? err.message : 'Failed to download YAML from URL.')
        setUrlLoading(false)
      })

    return () => controller.abort()
  }, [applyLoaded])

  useEffect(() => {
    if (!allowDropAndPaste) return
    const onKeyDown = (e: KeyboardEvent) => {
      if (!isPasteShortcut(e)) return
      if (isEditableTarget(e.target as HTMLElement | null)) return
      pasteSink.current?.focus()
    }
    const onPaste = (e: ClipboardEvent) => {
      if (isEditableTarget(e.target as HTMLElement | null) && e.target !== pasteSink.current) return
      const text = e.clipboardData?.getData('text/plain')
      if (!text?.trim()) return
      e.preventDefault()
      loadText(undefined, text)
    }
    window.addEventListener('keydown', onKeyDown)
    window.addEventListener('paste', onPaste)
    return () => {
      window.removeEventListener('keydown', onKeyDown)
      window.removeEventListener('paste', onPaste)
    }
  }, [allowDropAndPaste, loadText])

  // Lets the user copy the current YAML with Ctrl/Cmd+C when no editable field or text is selected.
  useEffect(() => {
    const yaml = loaded?.yaml
    if (!yaml) return
    const fileName = loaded.fileName
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.repeat) return
      if (!isCopyShortcut(e)) return
      if (isEditableTarget(e.target as HTMLElement | null)) return
      if (window.getSelection()?.toString()) return
      e.preventDefault()
      void navigator.clipboard?.writeText(yaml).then(
        () => showCopyNotice(formatCopiedYamlMessage(fileName)),
        () => {
          window.alert('Could not copy to the clipboard. Your browser may require permission.')
        },
      )
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [loaded?.fileName, loaded?.yaml, showCopyNotice])

  useEffect(() => {
    if (!isDownloadOpen) return
    const onPointerDown = (e: PointerEvent) => {
      const target = e.target as Node
      if (
        downloadMenuRef.current &&
        !downloadMenuRef.current.contains(target) &&
        !downloadPanelRef.current?.contains(target)
      ) {
        setDownloadOpen(false)
      }
    }
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setDownloadOpen(false)
    }
    document.addEventListener('pointerdown', onPointerDown)
    window.addEventListener('keydown', onKeyDown)
    return () => {
      document.removeEventListener('pointerdown', onPointerDown)
      window.removeEventListener('keydown', onKeyDown)
    }
  }, [isDownloadOpen])

  useEffect(() => {
    if (!isLayoutOpen) return
    const onPointerDown = (e: PointerEvent) => {
      const target = e.target as Node
      if (
        layoutMenuRef.current &&
        !layoutMenuRef.current.contains(target) &&
        !layoutPanelRef.current?.contains(target)
      ) {
        setLayoutOpen(false)
      }
    }
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setLayoutOpen(false)
    }
    document.addEventListener('pointerdown', onPointerDown)
    window.addEventListener('keydown', onKeyDown)
    return () => {
      document.removeEventListener('pointerdown', onPointerDown)
      window.removeEventListener('keydown', onKeyDown)
    }
  }, [isLayoutOpen])

  useLayoutEffect(() => {
    const panel = layoutPanelRef.current
    const trigger = layoutTriggerRef.current ?? layoutMenuRef.current
    if (!isLayoutOpen || !panel || !trigger) return
    const fit = () => {
      const pos = computePopoverPosition(
        trigger.getBoundingClientRect(),
        panel.offsetWidth,
        document.documentElement.clientWidth,
        { align: 'start' },
      )
      panel.style.top = `${pos.top}px`
      panel.style.left = `${pos.left}px`
    }
    fit()
    window.addEventListener('resize', fit)
    window.addEventListener('scroll', fit, true)
    return () => {
      window.removeEventListener('resize', fit)
      window.removeEventListener('scroll', fit, true)
    }
  }, [isLayoutOpen, layout])

  useLayoutEffect(() => {
    const panel = downloadPanelRef.current
    const trigger = downloadMenuRef.current
    if (!isDownloadOpen || !panel || !trigger) return
    const fit = () => {
      const pos = computePopoverPosition(
        trigger.getBoundingClientRect(),
        panel.offsetWidth,
        document.documentElement.clientWidth,
        { align: 'end' },
      )
      panel.style.top = `${pos.top}px`
      panel.style.left = `${pos.left}px`
    }
    fit()
    window.addEventListener('resize', fit)
    window.addEventListener('scroll', fit, true)
    return () => {
      window.removeEventListener('resize', fit)
      window.removeEventListener('scroll', fit, true)
    }
  }, [isDownloadOpen])

  const title = arch?.document?.name ?? loaded?.fileName ?? 'Argus'

  const downloadYaml = () => {
    if (!loaded) return
    const fileName = /\.ya?ml$/i.test(loaded.fileName) ? loaded.fileName : `${loaded.fileName || 'architecture'}.yaml`
    const url = URL.createObjectURL(new Blob([loaded.yaml], { type: 'text/yaml' }))
    const a = document.createElement('a')
    a.href = url
    a.download = fileName
    a.click()
    setTimeout(() => URL.revokeObjectURL(url), 1000)
  }

  const exportHtml = () => {
    if (!loaded) return
    const base = (arch?.document?.id ?? loaded.fileName.replace(/\.[^.]+$/, '')) || 'architecture'
    const exportableObservations =
      extensionSnapshot?.observations.filter((observation) =>
        exportableExtensionIds.has(observation.provenance.extensionId),
      ) ?? []
    downloadExport(
      {
        fileName: loaded.fileName,
        yaml: loaded.yaml,
        view: {
          layout,
          collapsed: [...collapsed],
          perspective: effectivePerspectiveId,
          flow: activeFlow ? flowId : '',
        },
        extensions:
          extensionSnapshot && exportableObservations.length > 0
            ? { ...extensionSnapshot, observations: exportableObservations }
            : undefined,
      },
      title,
      base,
    )
  }

  const syncToolbarFit = useCallback((remeasure: boolean) => {
    const el = toolbarRef.current
    if (!el) return
    const metrics = remeasure ? measureToolbarMetrics(el) : (toolbarMetricsRef.current ?? measureToolbarMetrics(el))
    toolbarMetricsRef.current = metrics
    if (!metrics) return
    const next = computeToolbarFit(getToolbarAvailableWidth(el), metrics)
    setToolbarFit((prev) => (prev === next ? prev : next))
  }, [])

  useLayoutEffect(() => {
    if (showToolbar) syncToolbarFit(true)
  }, [
    syncToolbarFit,
    arch,
    perspectives,
    flows,
    loaded,
    showToolbar,
    effectiveUiConfig.embed,
    toolbarVisibility,
    serverCaps,
    serverFiles,
    activeServerFile,
    effectiveLiveStatus,
  ])

  useEffect(() => {
    const el = toolbarRef.current
    if (!showToolbar || !el || typeof ResizeObserver === 'undefined') return
    const ro = new ResizeObserver(() => syncToolbarFit(false))
    ro.observe(el)
    return () => ro.disconnect()
  }, [syncToolbarFit, showToolbar])

  return (
    <ThemeContext.Provider value={themeMode}>
    <ActionsContext.Provider value={actions}>
      <div
        className={`app${dragging && allowDropAndPaste ? ' dragging' : ''}${showBorder ? ' app--bordered' : ''}`}
        onDragEnter={() => allowDropAndPaste && setDragging(true)}
        onDragLeave={(e) => e.currentTarget === e.target && setDragging(false)}
        onDrop={(e) => {
          if (!allowDropAndPaste) return
          e.preventDefault()
          setDragging(false)
          const file = e.dataTransfer.files[0]
          if (file) void loadFile(file)
        }}
      >
        <input
          ref={fileInput}
          type="file"
          accept=".yaml,.yml,text/yaml"
          hidden
          onChange={(e) => {
            const f = e.target.files?.[0]
            if (f) void loadFile(f)
            e.target.value = ''
          }}
        />
        {showToolbar && (
          <div
            className={`toolbar-host${toolbarAutoHide ? ' toolbar-host--autohide' : ''}${toolbarRevealed ? ' is-revealed' : ''}`}
          onMouseEnter={() => {
            if (toolbarAutoHide) setToolbarHovered(true)
          }}
          onMouseLeave={() => {
            if (toolbarAutoHide) setToolbarHovered(false)
          }}
          onFocusCapture={(e) => {
            if (!toolbarAutoHide) return
            const el = e.target as HTMLElement | null
            if (el && (el.tagName === 'INPUT' || el.tagName === 'SELECT')) {
              setToolbarControlFocused(true)
            }
          }}
          onBlurCapture={(e) => {
            if (!toolbarAutoHide) return
            const next = e.relatedTarget as HTMLElement | null
            if (next && e.currentTarget.contains(next) && (next.tagName === 'INPUT' || next.tagName === 'SELECT')) {
              return
            }
            setToolbarControlFocused(false)
          }}
        >
          {toolbarAutoHide && <div className="toolbar-hover-trigger" aria-hidden="true" />}
          <header
            className={`toolbar${effectiveUiConfig.embed ? ' toolbar--embed' : ''}`}
            ref={toolbarRef}
            data-fit={toolbarFit}
            inert={!toolbarRevealed}
          >
            {showBrand && (
              <div className="app-title app-brand">
                <a
                  href="./"
                  className="app-brand-link"
                  aria-label="Argus"
                  title="Argus"
                >
                  <img src={logoUrl} alt="" className="app-logo" />
                  <strong>Argus</strong>
                </a>
              </div>
            )}
            {serverCaps?.capabilities.fileList && (
              <label className="control control-shrinkable" title={`Watched directory: ${serverCaps.target}`}>
                <span className="control-label">File</span>
                <div className="file-select-wrap">
                  <span
                    className={
                      activeServerFile
                        ? 'file-select-value file-select-value--selected'
                        : 'file-select-value'
                    }
                    aria-hidden="true"
                  >
                    {activeServerFile ? (
                      <span dir="ltr">{activeServerFile}</span>
                    ) : serverFiles.length > 0 ? (
                      'Select diagram…'
                    ) : (
                      'No YAML files'
                    )}
                  </span>
                  <select
                    aria-label="Watched diagram file"
                    className="file-select"
                    title={activeServerFile ?? `Watched directory: ${serverCaps.target}`}
                    value={activeServerFile ?? ''}
                    onChange={(e) => {
                      const next = e.target.value
                      e.currentTarget.blur()
                      if (next) void openServerFile(next, true)
                    }}
                  >
                    <option value="">
                      {serverFiles.length > 0 ? 'Select diagram…' : 'No YAML files'}
                    </option>
                    {serverFiles.map((file) => (
                      <option key={file} value={file}>
                        {file}
                      </option>
                    ))}
                  </select>
                </div>
              </label>
            )}
            {arch && (
              <>
                {toolbarVisibility.search && (
                  <Search arch={arch} onPick={(id) => navigate(id, { zoomToReadable: true })} onPickFlow={chooseFlow} />
                )}
                {toolbarVisibility.layout && (() => {
                  const { outer: outerLayout, inner: innerLayout } = splitLayoutKind(layout)
                  const activeOuterOption = outerLayoutOption(outerLayout)
                  const layoutLabel = formatLayoutLabel(layout)
                  return (
                    <div className="control toolbar-menu" ref={layoutMenuRef} title="Layout (R to re-run)">
                      <span className="control-label">Layout</span>
                      <button
                        ref={layoutTriggerRef}
                        type="button"
                        className="layout-trigger"
                        aria-label={`Layout: ${layoutLabel}`}
                        aria-haspopup="dialog"
                        aria-expanded={isLayoutOpen}
                        onClick={() => setLayoutOpen((open) => !open)}
                      >
                        <span className="layout-trigger-label">{layoutLabel}</span>
                      </button>
                      {isLayoutOpen &&
                        createPortal(
                          <div
                            ref={layoutPanelRef}
                            className="toolbar-menu-panel layout-popover"
                            role="dialog"
                            aria-label="Layout options"
                          >
                            <div className="layout-popover-section">
                              <span className="layout-popover-heading" title={OUTER_LAYOUT_HINT}>Outer</span>
                              <div className="layout-popover-grid" role="radiogroup" aria-label="Outer layout">
                                {OUTER_LAYOUTS.map((opt) => (
                                  <button
                                    key={opt.id}
                                    type="button"
                                    role="radio"
                                    title={opt.description}
                                    aria-checked={outerLayout === opt.id}
                                    className={`layout-option${outerLayout === opt.id ? ' active' : ''}`}
                                    onClick={() => changeLayout(layoutForOuterInner(opt.id, innerLayout))}
                                  >
                                    {opt.label}
                                  </button>
                                ))}
                              </div>
                            </div>
                            <div className="layout-popover-section">
                              <span className="layout-popover-heading" title={INNER_LAYOUT_HINT}>Inner</span>
                              <div className="layout-popover-grid" role="radiogroup" aria-label="Inner layout">
                                {activeOuterOption.inners.map((opt) => (
                                  <button
                                    key={opt.id}
                                    type="button"
                                    role="radio"
                                    title={opt.description}
                                    aria-checked={innerLayout === opt.id}
                                    className={`layout-option${innerLayout === opt.id ? ' active' : ''}`}
                                    onClick={() => changeLayout(opt.layout)}
                                  >
                                    {opt.label}
                                  </button>
                                ))}
                              </div>
                            </div>
                          </div>,
                          document.body,
                        )}
                    </div>
                  )
                })()}
                {perspectives.length > 0 && toolbarVisibility.perspective && (
                  <label className="control control-shrinkable" title="Perspective">
                    <span className="control-label">Perspective</span>
                    <select
                      aria-label="Perspective"
                      value={effectivePerspectiveId}
                      onChange={(e) => setPerspectiveId(e.target.value)}
                    >
                      {dropdownPerspectives.map((p) => (
                        <option key={p.id} value={p.id}>
                          {displayName(p)}
                        </option>
                      ))}
                      <option value="">Ungrouped</option>
                    </select>
                  </label>
                )}
                {flows.length > 0 && toolbarVisibility.flow && (
                  <label className="control control-shrinkable" title="Flow">
                    <span className="control-label">Flow</span>
                    <select
                      aria-label="Flow"
                      value={activeFlow ? flowId : ''}
                      onChange={(e) => {
                        chooseFlow(e.target.value)
                        e.currentTarget.blur()
                      }}
                    >
                      <option value="">All components</option>
                      {flows.map((f) => (
                        <option key={f.id} value={f.id}>
                          {f.name || f.id}
                        </option>
                      ))}
                    </select>
                  </label>
                )}
              </>
            )}
            <div className="spacer" />
            {effectiveLiveStatus !== 'off' && (
              <button
                className={`live-status live-status--${effectiveLiveStatus}`}
                title={
                  effectiveLiveStatus === 'paused'
                    ? `Live reload paused for ${activeServerFile} (click to resume)`
                    : effectiveLiveStatus === 'reconnecting'
                      ? `Reconnecting to Argus server for ${activeServerFile}…`
                      : `Live reload active for ${activeServerFile} (click to pause)`
                }
                aria-label="Toggle live reload"
                onClick={toggleLivePaused}
              >
                <span className="live-status-dot" aria-hidden="true" />
                <span>
                  {effectiveLiveStatus === 'paused'
                    ? 'Paused'
                    : effectiveLiveStatus === 'reconnecting'
                      ? 'Reconnecting'
                      : 'Live'}
                </span>
              </button>
            )}
            {toolbarVisibility.open && (
              <button
                className="toolbar-button"
                title="Open YAML: choose an architecture file from your computer"
                aria-label="Open YAML"
                onClick={() => fileInput.current?.click()}
              >
                <UiIcon name="folder-open" />
              </button>
            )}
            {!embedded && toolbarVisibility.paste && (
              <button
                className="toolbar-button"
                title="Paste YAML: load an architecture YAML from your clipboard"
                aria-label="Paste YAML"
                onClick={() => void loadFromClipboard()}
              >
                <UiIcon name="clipboard-paste" />
              </button>
            )}
            {loaded && toolbarVisibility.download && (
              <div className="toolbar-menu" ref={downloadMenuRef}>
                <button
                  className="toolbar-button"
                  title="Download"
                  aria-label="Download"
                  aria-haspopup="menu"
                  aria-expanded={isDownloadOpen}
                  onClick={() => setDownloadOpen((open) => !open)}
                >
                  <UiIcon name="download" />
                </button>
                {isDownloadOpen &&
                  createPortal(
                    <div
                      ref={downloadPanelRef}
                      className="toolbar-menu-panel"
                      role="menu"
                      aria-label="Download options"
                    >
                      <button
                        className="toolbar-menu-item"
                        role="menuitem"
                        disabled={!arch || !canExport}
                        title={
                          canExport
                            ? 'Download a standalone interactive HTML file'
                            : 'Available in the production build (npm run build)'
                        }
                        onClick={() => {
                          setDownloadOpen(false)
                          exportHtml()
                        }}
                      >
                        <span className="toolbar-menu-title">Standalone HTML</span>
                        <span className="toolbar-menu-desc">
                          {canExport ? 'Interactive single-file viewer' : 'Available in production build'}
                        </span>
                      </button>
                      <button
                        className="toolbar-menu-item"
                        role="menuitem"
                        onClick={() => {
                          setDownloadOpen(false)
                          downloadYaml()
                        }}
                      >
                        <span className="toolbar-menu-title">Argus YAML</span>
                        <span className="toolbar-menu-desc">Source architecture definition</span>
                      </button>
                    </div>,
                    document.body,
                  )}
              </div>
            )}
            {toolbarVisibility.theme && (
              <button
                className="toolbar-button"
                title={`Theme: ${themeMode} (T)`}
                aria-label="Toggle color theme"
                onClick={() => setThemeMode(NEXT_THEME[themeMode])}
              >
                <UiIcon name={THEME_ICON[themeMode]} />
              </button>
            )}
            {toolbarVisibility.github && (
              <a
                className="toolbar-button"
                href="https://github.com/adrianth/argus"
                target="_blank"
                rel="noopener noreferrer"
                title="GitHub repository"
                aria-label="GitHub repository"
              >
                <UiIcon name="github" />
              </a>
            )}
          </header>
        </div>
        )}

        <main className="main">
          {arch && viewArch ? (
            <>
              <ReactFlowProvider>
                <Diagram
                  arch={viewArch}
                  extensionSnapshot={extensionSnapshot}
                  perspectiveId={effectivePerspectiveId}
                  collapsed={collapsed}
                  layout={layout}
                  spacing={nodeSpacing}
                  onSpacingChange={changeNodeSpacing}
                  selection={viewSelection}
                  multiSelection={multiSelection}
                  onMultiSelectionChange={setMultiSelection}
                  focus={focus}
                  flow={activeFlow}
                  stepIndex={stepIndex}
                  onStep={goToStep}
                  onSelect={select}
                  onCloseFlow={() => chooseFlow('')}
                  showSidebarButton={sidebarHidden || sidebarDragHidden}
                  onReopenSidebar={() => {
                    setSidebarDragHidden(false)
                    setSidebarHidden(false)
                  }}
                  onToggleSidebar={() => {
                    setSidebarDragHidden(false)
                    setSidebarHidden(!(sidebarHidden || sidebarDragHidden))
                  }}
                  onRecordCommand={recordCommand}
                  onCopy={showCopyNotice}
                  historyHandleRef={diagramHistoryRef}
                  showControls={uiConfig.controls}
                  toolbarInLayout={toolbarInLayout}
                  documentKey={documentKey}
                />
              </ReactFlowProvider>
              {(viewSelection || activeFlow) && (
                <Sidebar
                  arch={arch}
                  extensionSnapshot={extensionSnapshot}
                  extensionsLoading={extensionsLoading}
                  extensionsError={extensionsError}
                  onRefreshExtensions={
                    serverCaps?.capabilities.extensions && activeServerFile ? refreshExtensions : undefined
                  }
                  selection={viewSelection}
                  onNavigate={navigate}
                  canBack={canBack}
                  canForward={canForward}
                  onBack={() => step(-1)}
                  onForward={() => step(1)}
                  flow={activeFlow}
                  stepIndex={stepIndex}
                  onStep={goToStep}
                  onPickFlow={chooseFlow}
                  hidden={sidebarHidden}
                  previewHidden={sidebarDragHidden}
                  onDragHideChange={setSidebarDragHidden}
                  onHide={() => {
                    setSidebarDragHidden(false)
                    setSidebarHidden(true)
                  }}
                />
              )}
            </>
          ) : (
            <div className="empty">
              <div className="empty-brand">
                <img src={logoUrl} alt="" className="empty-logo" />
                <h1>Argus</h1>
              </div>
              <p>Drop an Argus YAML file here, or paste it from your clipboard.</p>
              <p>Don't have one yet? Copy the AI prompt template below and use it with your favorite AI assistant.</p>
              <div className="empty-actions">
                <button className="primary" title="Choose a YAML architecture file from your computer" onClick={() => fileInput.current?.click()}>
                  Open YAML
                </button>
                <button title="Load an architecture YAML from your clipboard" onClick={() => void loadFromClipboard()}>Paste YAML</button>
                <button
                  className="icon-btn"
                  title="Copy the AI prompt template used to generate an architecture YAML file"
                  onClick={() => void copyPromptTemplate()}
                >
                  <UiIcon name={promptCopied ? 'check' : 'copy'} /> {promptCopied ? 'Copied!' : 'Copy AI prompt'}
                </button>
                <button title="Load a built-in example architecture to explore" onClick={() => loadText('example.yaml', exampleYaml)}>Load example YAML</button>
              </div>
              {urlLoading && <p>Loading YAML from URL…</p>}
              {urlError && (
                <ul className="empty-errors">
                  <li>{urlError}</li>
                </ul>
              )}
              {result && result.diagnostics.length > 0 && (
                <ul className="empty-errors">
                  {result.diagnostics.map((d, i) => (
                    <li key={i}>
                      {d.message}
                      {d.line !== undefined && ` (line ${d.line}${d.column !== undefined ? `, col ${d.column}` : ''})`}
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}
        </main>

        {liveError && (
          <div className="live-error-banner" role="alert">
            <span className="live-error-text">{liveError}</span>
            <button className="live-error-dismiss" aria-label="Dismiss error" onClick={() => setLiveError(null)}>
              ✕
            </button>
          </div>
        )}
        {result && arch && <DiagnosticsPanel diagnostics={result.diagnostics} arch={arch} onNavigate={navigate} />}
        {copyNotice && (
          <div key={copyNotice.id} className="copy-toast" role="status" aria-live="polite">
            <UiIcon name="check" size={14} className="copy-toast-icon" />
            <span>{copyNotice.message}</span>
          </div>
        )}
        {allowDropAndPaste && <div ref={pasteSink} className="paste-sink" contentEditable suppressContentEditableWarning tabIndex={-1} aria-hidden="true" />}
        {dragging && allowDropAndPaste && <div className="drop-overlay">Drop YAML file to open</div>}
      </div>
    </ActionsContext.Provider>
    </ThemeContext.Provider>
  )
}
