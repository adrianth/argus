/**
 * Experimental SDK for Argus server extensions.
 *
 * An extension is a trusted npm package or local module loaded by the Argus
 * server inside a worker thread. Each module exports a {@link manifest} and a
 * {@link ArgusExtensionModule.createExtension | createExtension} factory that
 * enriches bound architecture entities with bounded, transient observations
 * (badges, stats, and time series). Argus owns all visual presentation.
 */

/**
 * Major.minor SDK contract version expected by the Argus extension host.
 * Set `manifest.sdkVersion` to this constant so the host can verify compatibility.
 */
export const EXTENSION_SDK_VERSION = '0.1' as const

/** Architecture entity kind that an extension can enrich. */
export type ExtensionTargetKind = 'component' | 'connection'

/** Semantic severity/intent used by Argus to style extension badges. */
export type ExtensionTone = 'neutral' | 'info' | 'success' | 'warning' | 'critical'

/**
 * Freshness state of an extension observation:
 * - `'fresh'` — retrieved successfully on the latest refresh.
 * - `'stale'` — retained from an earlier successful refresh after a subsequent failure.
 * - `'unavailable'` — no observation data could be retrieved (see `errors`).
 */
export type ExtensionObservationStatus = 'fresh' | 'stale' | 'unavailable'

/**
 * Architecture entity passed to {@link ArgusExtension.enrich} when it declares
 * a matching extension binding under its `extensions.<key>` map in the diagram YAML.
 */
export interface ExtensionTarget {
  /** Whether the bound entity is a component or a connection. */
  kind: ExtensionTargetKind
  /** Entity ID from the architecture YAML. */
  id: string
  /** Display name of the entity from the architecture YAML. */
  name: string
  /** Optional component type (for example `service`, `datastore`, `ui`). */
  type?: string
  /**
   * The exact per-entity mapping authored under `extensions.<key>` in the
   * diagram YAML, where `<key>` matches this extension's `key` in
   * `argus.config.yaml`.
   *
   * This tells your extension how to map the diagram entity to an external
   * resource (for example a service ID, entity GUID, or server profile name)
   * and which observations to fetch for it.
   *
   * @example
   * Given this component in a diagram YAML (for an extension registered with `key: newrelic`):
   * ```yaml
   * components:
   *   - id: checkout
   *     name: Checkout
   *     extensions:
   *       newrelic:
   *         profile: production
   *         entityGuid: MTA...
   * ```
   * `target.binding` is `{ profile: 'production', entityGuid: 'MTA...' }`.
   *
   * Validate this object at runtime before use. Server-wide settings and
   * credentials belong in `argus.config.yaml` (`createExtension(config)`),
   * never in diagram bindings.
   */
  binding: Record<string, unknown>
}

/**
 * Compact status pill rendered on the canvas node and in the sidebar.
 * The Argus server enforces `extensions.limits.maxBadgesPerTarget`.
 */
export interface ExtensionBadge {
  /** Stable identifier for this badge within the observation (for example `'health'`). */
  id: string
  /** Short human-readable label displayed inside the pill. */
  label: string
  /** Semantic tone controlling badge color and emphasis. */
  tone: ExtensionTone
  /** Optional hover tooltip text providing extra context for the badge. */
  tooltip?: string
  /** Optional external link associated with this badge. */
  href?: string
}

/** Single key-value metric card rendered in the entity sidebar. */
export interface ExtensionStat {
  /** Stable identifier for this stat within the observation (for example `'throughput'`). */
  id: string
  /** Human-readable metric name. */
  label: string
  /** Formatted string or numeric metric value. */
  value: string | number
  /** Optional unit suffix appended to `value` (for example `'rpm'`, `'%'`, `'ms'`). */
  unit?: string
  /** Optional directional trend indicator for the metric. */
  trend?: 'up' | 'down' | 'flat'
}

/**
 * Time-ordered numeric series rendered as a sparkline chart in the entity sidebar.
 * The Argus server enforces `extensions.limits.maxTimeSeriesPoints`.
 */
export interface ExtensionTimeSeries {
  /** Stable identifier for this series within the observation. */
  id: string
  /** Human-readable chart title. */
  label: string
  /** Optional unit suffix shown alongside the latest value. */
  unit?: string
  /** Chronological samples with ISO-8601 UTC `timestamp` strings and numeric `value`s. */
  points: Array<{ timestamp: string; value: number }>
}

/** Structured diagnostic attached to an observation when enrichment partially or fully fails. */
export interface ExtensionObservationError {
  /** Short machine-readable error code (for example `'invalid-binding'` or `'timeout'`). */
  code: string
  /** Human-readable error description safe to display in the viewer (never include secrets). */
  message: string
  /** Hints whether a subsequent refresh may succeed without changing configuration. */
  retryable?: boolean
}

/**
 * Bounded, transient view data returned by an extension for a single entity.
 * Observations never mutate the underlying architecture model.
 */
export interface ExtensionTargetObservation {
  /** Identifies which bound entity this observation belongs to. */
  target: { kind: ExtensionTargetKind; id: string }
  /** Freshness state of the observation data. */
  status: ExtensionObservationStatus
  /** Compact status pills shown on the diagram node and in the sidebar. */
  badges: ExtensionBadge[]
  /** Summary metric cards shown in the sidebar. */
  stats: ExtensionStat[]
  /** Sparkline charts shown in the sidebar. */
  timeSeries: ExtensionTimeSeries[]
  /** Origin and timing metadata for the observation. */
  provenance: {
    /** Matches `manifest.id`. */
    extensionId: string
    /** Matches `manifest.version`. */
    extensionVersion: string
    /** Optional server configuration profile name used to fetch this observation. */
    profile?: string
    /** ISO-8601 timestamp when the observation was collected. */
    retrievedAt: string
    /** Optional ISO-8601 timestamp after which the observation should be considered stale. */
    expiresAt?: string
  }
  /** Non-fatal or fatal errors encountered while enriching this entity. */
  errors: ExtensionObservationError[]
}

/**
 * Static metadata exported by an extension module and validated by the Argus
 * server when initializing the worker thread.
 */
export interface ExtensionManifest {
  /** Globally unique, immutable extension identifier (for example `'argus.newrelic'`). */
  id: string
  /** Human-readable extension name. */
  name: string
  /** Semantic version of the extension package. */
  version: string
  /** Must equal {@link EXTENSION_SDK_VERSION}. */
  sdkVersion: typeof EXTENSION_SDK_VERSION
  /** Entity kinds supported by this extension (must include `'component'`). */
  capabilities: ExtensionTargetKind[]
  /** Optional JSON Schema describing the server-side `config` object in `argus.config.yaml`. */
  configSchema?: Record<string, unknown>
  /** Optional JSON Schema describing per-entity bindings under `extensions.<key>` in diagram YAML. */
  bindingSchema?: Record<string, unknown>
}

/** Per-invocation runtime context supplied to {@link ArgusExtension.enrich}. */
export interface ExtensionContext {
  /** Abort signal triggered if the enrichment call is cancelled or exceeds host limits. */
  signal: AbortSignal
  /** Current server timestamp as an ISO-8601 string, useful for `provenance.retrievedAt`. */
  now: string
}

/** Stateful or stateless extension instance returned by {@link ArgusExtensionModule.createExtension}. */
export interface ArgusExtension {
  /**
   * Fetches and normalizes observations for all bound entities in a diagram.
   * Called once per refresh with every target bound to this extension so providers
   * can batch upstream API requests.
   */
  enrich(targets: ExtensionTarget[], context: ExtensionContext): Promise<ExtensionTargetObservation[]>
  /** Optional cleanup hook called when the Argus server shuts down the extension worker. */
  close?(): Promise<void> | void
}

/** Top-level module contract that every Argus extension package must export. */
export interface ArgusExtensionModule {
  /** Static extension metadata checked by the host before calling `createExtension`. */
  manifest: ExtensionManifest
  /**
   * Instantiates the extension using the resolved `config` mapping from
   * `argus.config.yaml` (with `${ENV_VAR}` references already expanded by the host).
   */
  createExtension(config: Record<string, unknown>): Promise<ArgusExtension> | ArgusExtension
}
