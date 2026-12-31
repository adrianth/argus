# Argus YAML Schema Reference

Canonical specification for Argus architecture YAML files (`schemaVersion: "2.0"`), including `1.0` → `2.0` migration and validation rules.

## Top-Level Structure

An Argus file must be a **single YAML document** (no `---` multi-document separators) whose root is a mapping.

| Field | Type | Required | Notes |
| --- | --- | --- | --- |
| `schemaVersion` | `string` | Yes | `"2.0"` (legacy `"1.0"` should be migrated to `"2.0"`). Must be quoted so YAML parses it as a string, not a number. |
| `document` | `object` | Yes | Document metadata (`id` and `name` required). |
| `components` | `list` | No | Architectural building blocks. |
| `perspectives` | `list` | No | Named viewpoints organizing components into nested groups. |
| `connections` | `list` | No | Directed relationships between components or groups. |
| `flows` | `list` | No | Ordered walks through connections. |
| `sources` | `list` | No | References to source material (repos, docs, ADRs, etc.). |
| `artifacts` | `list` | No | Technical documents attached to entities (OpenAPI, Mermaid, etc.). |
| `containers` | `list` | No | Legacy `1.0` shorthand mapped into the `logical` perspective; deprecated in `2.0`. |

Recommended section order: `schemaVersion`, `document`, `components`, `perspectives`, `connections`, `flows`, `sources`, `artifacts`.

---

## IDs and Reference Rules

- **Format**: Kebab-case matching `^[a-z0-9]+(?:-[a-z0-9]+)*$`. Non-matching IDs still load with a warning.
- **Naming**: Derive concise IDs from the entity's name (especially the component name). Aim for intuitive, recognizable IDs rather than the shortest possible string—avoid cryptic abbreviations as well as overly verbose slugs. Derive connection IDs from the names of the connected endpoints (e.g. `conn-billing-to-member` for a connection from Billing Platform to Member Service).
- **Recommended kind-based prefixes**: Keep display `name`/`title` fields and `document.id` unprefixed, and prefix IDs by kind (omitting a prefix emits a warning, but still loads):
  - `perspectives` → `persp-` (e.g. `persp-logical`)
  - `groups` → `grp-` (e.g. `grp-ordering`)
  - `components` → `cmp-` (e.g. `cmp-order-service`)
  - `connections` → `conn-` (e.g. `conn-web-to-orders`)
  - `flows` → `flow-` (e.g. `flow-place-order`)
  - `sources` → `src-` (e.g. `src-shop-repo`)
  - `artifacts` → `art-` (e.g. `art-order-api`)
- **Uniqueness**:
  - **Entities** (`group`, `component`, `connection`, `source`, `artifact`) share **one global ID namespace**. Reusing an ID—even across different entity kinds—is an error and the duplicate is ignored.
  - **Perspectives** are unique within `perspectives`.
  - **Flows** are unique within `flows`.
- **References**: Every referenced ID must exist in the same file and match the expected kind:
  - `members` → `component`
  - `from`, `to` → `component` or `group`
  - `fromGroup`, `toGroup` → `group`
  - `perspectives` → `perspective`
  - `sources` → `source`
  - `artifacts` → `artifact`
  - `steps[*].connection` → `connection`
  - Missing references are dropped with a warning; wrong-kind references are dropped with an error.

---

## Sections

### `document`

| Field | Type | Required | Notes |
| --- | --- | --- | --- |
| `id` | `string` | Yes | Non-empty document identifier. |
| `name` | `string` | Yes | Human-readable architecture title. |
| `description` | `string` | No | Summary of the system. |
| `version` | `string` | No | Document version string. |
| `lastReviewed` | `string` | No | Review date (recommended `"YYYY-MM-DD"`). |
| `defaults` | `object` | No | Optional initial viewer defaults (`layout`, `perspective`, `flow`, `focus`, `toolbar`). |

#### `document.defaults`

| Field | Type | Required | Notes |
| --- | --- | --- | --- |
| `layout` | `string` | No | Initial layout algorithm (`outer+inner` from `stress`, `grid`, `layered-down`, `layered-right`, `mrtree`, `radial`, or unified `layered-down`/`layered-right`; see [Layout](#layout)). |
| `perspective` | `string` | No | Defined perspective ID to open initially. Overrides `perspectives[*].default: true`. If `defaults.flow` restricts `perspectives` and excludes this ID, Argus warns and opens `flows[*].perspectives[0]`. |
| `flow` | `string` | No | Defined flow ID to activate initially (without selecting step 0). |
| `focus` | `string[]` | No | Component and/or group IDs to frame in the viewport on initial load. Must belong to and be visible in the initial perspective (and part of the default flow if `defaults.flow` is set). |
| `toolbar` | `object` | No | Toolbar visibility (`visible`), auto-hide (`autoHide`), and per-item boolean overrides (`brand`, `search`, `layout`, `perspective`, `flow`, `open`, `paste`, `download`, `theme`, `github`). Overrides `argus:configure`. |

### `components`

| Field | Type | Required | Default | Notes |
| --- | --- | --- | --- | --- |
| `id` | `string` | Yes | — | Globally unique entity ID. |
| `name` | `string` | No | `id` | Display name; omitting emits an `info` diagnostic. |
| `aliases` | `string[]` | No | `[]` | Alternative/legacy names matched by search. |
| `type` | `string` | No | `other` | See [Component Types](#component-types). Any string is accepted; unknown values render with the `other` icon. |
| `description` | `string` | No | — | Responsibilities, behavior, and role. |
| `perspectives` | `string[]` | No | *(all)* | Restricts which perspectives display this component. Omit to show in all perspectives. |
| `technology` | `string[]` | No | `[]` | Technologies, runtimes, or products (e.g. `[Java, Kafka]`). |
| `owner` | `string` | No | — | Owning team or person. |
| `repoUrl` | `string \| string[]` | No | `[]` | Repository URL or list of URLs (normalized to a list). |
| `confidence` | `string` | No | — | See [Confidence](#confidence). |
| `lifecycle` | `string` | No | — | Treated as `current` when omitted. See [Lifecycle](#lifecycle). |
| `sources` | `string[]` | No | `[]` | Source IDs supporting this component. |
| `artifacts` | `string[]` | No | `[]` | Artifact IDs attached to this component. |
| `metadata` | `object` | No | — | Arbitrary key-value metadata. |
| `extensions` | `object` | No | — | Schema `2.0` only. Non-secret bindings keyed by extension name; each value is a mapping. |
| `container` | `string` | No | — | Legacy `1.0` group ID. Migrate to `perspectives[*].groups[*].members`. |

Extension bindings express portable intent such as a provider entity ID and requested panels. Credentials, account configuration, queries, thresholds, and export policy remain in server configuration. Unknown extension names are preserved.

### `perspectives`

| Field | Type | Required | Default | Notes |
| --- | --- | --- | --- | --- |
| `id` | `string` | Yes | — | Unique within `perspectives`. |
| `name` | `string` | No | `id` | Display name; omitting emits an `info` diagnostic. |
| `description` | `string` | No | — | What this viewpoint shows. |
| `default` | `boolean` | No | `false` | Marks the initial perspective. If none is `true`, the first perspective is used. |
| `allowMultiple` | `boolean` | No | `false` | When `false`, a component may belong to at most one group in this perspective (later duplicates are dropped with a warning). Set `true` for multi-instance viewpoints (e.g. multi-region deployment). |
| `includeUngrouped` | `boolean` | No | `true` | When `false`, components not placed in any group of this perspective are hidden. |
| `groups` | `list` | No | `[]` | Top-level groups in this perspective. |
| `sources` | `string[]` | No | `[]` | Source IDs. |
| `artifacts` | `string[]` | No | `[]` | Artifact IDs. |
| `metadata` | `object` | No | — | Arbitrary key-value metadata. |

#### `groups` (nested recursively inside `perspectives[*].groups` and `groups[*].groups`)

| Field | Type | Required | Default | Notes |
| --- | --- | --- | --- | --- |
| `id` | `string` | Yes | — | Globally unique entity ID. |
| `name` | `string` | No | `id` | Display name; omitting emits an `info` diagnostic. |
| `type` | `string` | No | — | Free-form kind, e.g. `domain`, `region`, `cluster`, `vpc`, `zone`, `team`, `layer`. |
| `description` | `string` | No | — | Purpose of this group. |
| `technology` | `string[]` | No | `[]` | Technologies associated with the group. |
| `owner` | `string` | No | — | Owning team or person. |
| `confidence` | `string` | No | — | See [Confidence](#confidence). |
| `lifecycle` | `string` | No | — | See [Lifecycle](#lifecycle). |
| `members` | `string[]` | No | `[]` | Component IDs belonging directly to this group. |
| `groups` | `list` | No | `[]` | Nested child groups (same schema). |
| `sources` | `string[]` | No | `[]` | Source IDs. |
| `artifacts` | `string[]` | No | `[]` | Artifact IDs. |
| `metadata` | `object` | No | — | Arbitrary key-value metadata. |

### `connections`

Directed relationships from caller/producer (`from`) to callee/consumer (`to`).

| Field | Type | Required | Default | Notes |
| --- | --- | --- | --- | --- |
| `id` | `string` | Yes | — | Globally unique entity ID. |
| `name` | `string` | No | `id` | Short label shown on the connection. |
| `from` | `string` | Yes* | — | Source `component` or `group` ID. *Parsed if omitted, but warned and not drawn. |
| `to` | `string` | Yes* | — | Target `component` or `group` ID. *Parsed if omitted, but warned and not drawn. |
| `fromGroup` | `string` | No | — | Group ID scoping a multi-instance `from` endpoint to a specific group subtree. |
| `toGroup` | `string` | No | — | Group ID scoping a multi-instance `to` endpoint to a specific group subtree. |
| `interaction` | `string` | No | — | `sync` (solid line) or `async` (dashed line). |
| `style` | `string` | No | — | `request-response`, `event`, `command`, `batch`, or `stream`. |
| `protocol` | `string` | No | — | Transport or protocol label (e.g. `REST`, `gRPC`, `Kafka`, `SQL`). |
| `description` | `string` | No | — | Payload, behavior, retries, error handling, etc. |
| `confidence` | `string` | No | — | See [Confidence](#confidence). |
| `lifecycle` | `string` | No | — | See [Lifecycle](#lifecycle). |
| `sources` | `string[]` | No | `[]` | Source IDs. |
| `artifacts` | `string[]` | No | `[]` | Artifact IDs. |
| `metadata` | `object` | No | — | Arbitrary key-value metadata. |
| `extensions` | `object` | No | — | Schema `2.0` only. Non-secret bindings reserved for extension connection capabilities. |
| `type` | `string` | No | — | Legacy `1.0` field; migrate to `interaction`/`style`. |

**Connection visibility & multi-instance routing:**
- A connection is hidden in any perspective where either endpoint is not visible.
- Self-connections (`from == to`) are warned and not drawn unless scoped to distinct groups via `fromGroup` / `toGroup` (`fromGroup != toGroup`).
- When `allowMultiple: true` places a component in multiple groups:
  - Without `fromGroup`/`toGroup`, Argus applies **branch affinity**, preferring connections between instances in the same group subtree.
  - Setting `fromGroup` or `toGroup` restricts that endpoint to the specified group subtree (and hides the connection in perspectives that do not own that group).

### `flows`

| Field | Type | Required | Default | Notes |
| --- | --- | --- | --- | --- |
| `id` | `string` | Yes | — | Unique within `flows`. |
| `name` | `string` | No | `id` | Human-readable flow title. |
| `description` | `string` | No | — | End-to-end summary of the flow. |
| `perspectives` | `string[]` | No | — | Restricts which perspectives are selectable in flow view (in top-level `perspectives` order); Ungrouped stays available. Omitted or empty means unrestricted. |
| `confidence` | `string` | No | — | See [Confidence](#confidence). |
| `lifecycle` | `string` | No | — | See [Lifecycle](#lifecycle). |
| `sources` | `string[]` | No | `[]` | Source IDs. |
| `artifacts` | `string[]` | No | `[]` | Artifact IDs. |
| `steps` | `list` | No | `[]` | Ordered list of flow steps. |

#### `flows[*].steps`

| Field | Type | Required | Notes |
| --- | --- | --- | --- |
| `connection` | `string` | Yes | Connection ID traversed in this step. Unknown IDs are dropped with a warning. |
| `name` | `string` | No | Short step heading. |
| `description` | `string` | No | Details of what happens at this hop. |

### `sources`

| Field | Type | Required | Notes |
| --- | --- | --- | --- |
| `id` | `string` | Yes | Globally unique entity ID. |
| `type` | `string` | No | Free-form, e.g. `confluence`, `github`, `document`, `url`, `jira`, `adr`, `diagram`, `meeting-notes`, `code`. |
| `title` | `string` | No | Human-readable source title. |
| `uri` | `string` | No | Full URL to the source. |
| `description` | `string` | No | Notes about what the source covers. |
| `metadata` | `object` | No | Arbitrary key-value metadata. |

### `artifacts`

Each artifact should specify at least one of `uri` or `content` (omitting both emits a warning).

| Field | Type | Required | Notes |
| --- | --- | --- | --- |
| `id` | `string` | Yes | Globally unique entity ID. |
| `type` | `string` | No | Free-form, e.g. `openapi`, `asyncapi`, `mermaid`, `json-schema`, `protobuf`, `markdown`. |
| `format` | `string` | No | Content format, e.g. `yaml`, `json`, `xml`, `mermaid`, `markdown`, `plaintext`. |
| `title` | `string` | No | Display title. |
| `uri` | `string` | No | External link to the artifact. |
| `content` | `string` | No | Inline text (recommended `< 100` lines; Mermaid and Markdown render inline). |
| `description` | `string` | No | Summary of the artifact. |
| `metadata` | `object` | No | Arbitrary key-value metadata. |

---

## Shared Enums & Domain Semantics

### Component Types

Recognized values with dedicated icons (any other string is accepted and rendered as `other`):

- **System & runtime**: `service`, `api`, `database`, `storage`, `ui`, `queue`, `topic`, `stream`, `library`, `serverless`, `user`, `external`, `other`
  - `queue`: point-to-point, removes messages once consumed (e.g. SQS, RabbitMQ).
  - `topic`: publish/subscribe fan-out (e.g. SNS, Kafka topics).
  - `stream`: ordered, replayable log (e.g. Kinesis).
  - `serverless`: deployed FaaS unit (e.g. AWS Lambda); use `service` for long-running deployed services.
  - `external`: third-party black-box system.
- **Code-level**: `class`, `interface`, `function`, `module`, `file` (use when documenting code-level structure).

### Interaction

`sync` | `async`

### Style

`request-response` | `event` | `command` | `batch` | `stream`

### Confidence

`verified` (seen in code or config) | `documented` (stated in a document only) | `inferred` (deduced from indirect evidence) | `unknown`

### Lifecycle

`proposed` (planned) | `current` (in service; default when omitted) | `deprecated` (being phased out) | `historical` (no longer in service)

### Layout

`outer+inner` with `outer` and `inner` each one of `stress` | `grid` | `layered-down` | `layered-right` | `mrtree` | `radial` (e.g. `stress+grid`, `grid+radial`), or bare `layered-down` | `layered-right` for a unified layered layout. The inner algorithm applies to groups containing only components; groups with child groups use `grid`. (Bare `stress`/`grid`/`radial` → `<name>+layered-down`, bare `mrtree` → `mrtree+mrtree`, legacy `force` → `stress+layered-down`)

---

## Validation & Diagnostics

- **Fatal errors** (diagram fails to load): empty file, YAML syntax error, non-mapping root.
- **Non-fatal errors** (item skipped, rest loads): missing/unsupported `schemaVersion`, missing `document.id`/`document.name`, multiple YAML documents (only first used), wrong section type, duplicate ID, cross-kind ID collision, wrong-kind reference.
- **Warnings** (field or reference dropped, entity still loads): non-kebab-case ID, unknown enum value (`confidence`, `lifecycle`, `interaction`, `style`, `document.defaults.layout`), missing referenced ID, malformed extension binding or use of `extensions` in schema `1.0`, invalid `document.defaults` (non-mapping, unknown keys, wrong field types, wrong-kind `focus` IDs, `perspective`/`flow` mismatch, or `focus` IDs hidden in the initial perspective or flow), duplicate member in a perspective without `allowMultiple: true`, connection missing `from`/`to` or self-referencing, retired connection `type`, artifact with neither `uri` nor `content`.
- **Info**: unnamed perspective/group/component, deprecated `1.0` fields (`containers`, deprecated connection `type`).

---

## Schema `1.0` to `2.0` Migration

When updating a `1.0` file (or a file containing `1.0` fields), migrate it to `schemaVersion: "2.0"`:

1. Set `schemaVersion: "2.0"`.
2. Move top-level `containers` into `perspectives` under a `logical` perspective (creating `{ id: logical, name: Logical, default: true, groups: [...] }` if none exists). Preserve each container's `id`, `name`, `description`, `sources`, `artifacts`, and `metadata`.
3. Move each `components[*].container` into the matching group's `members: [...]` list and remove the `container` field from the component.
4. Replace `connections[*].type` with `interaction` and `style` (preserving any already-set `interaction`/`style`), then remove `type`:
   - `synchronous` → `interaction: sync`, `style: request-response`
   - `asynchronous` → `interaction: async`
   - `event` → `interaction: async`, `style: event`
   - `batch` → `interaction: async`, `style: batch`
   - `publish-subscribe` → `interaction: async`, `style: event`
   - `database-access` → `interaction: sync`, `style: request-response`
5. Remove the top-level `containers` key once all groups are placed in `perspectives`.

---

## Complete Example

```yaml
schemaVersion: "2.0"

document:
  id: shop-platform
  name: Shop Platform
  description: Online shop with logical and multi-region deployment perspectives.
  lastReviewed: "2026-12-12"

components:
  - id: web-app
    name: Web App
    type: ui
    technology: [React]
    sources: [shop-repo]

  - id: order-service
    name: Order Service
    aliases: [OMS]
    type: service
    technology: [Java, Spring Boot]
    repoUrl: [https://github.com/example/order-service]
    confidence: verified
    sources: [shop-repo]
    artifacts: [order-api]
    extensions:
      newrelic:
        entityGuid: MTA...ENTITY_GUID
        panels: [health, throughput, errors]

  - id: orders-db
    name: Orders DB
    type: database
    technology: [PostgreSQL]
    confidence: documented

perspectives:
  - id: logical
    name: Logical Capabilities
    default: true
    groups:
      - id: ordering
        name: Ordering
        type: domain
        members: [order-service, orders-db]

  - id: deployment
    name: Multi-Region Deployment
    allowMultiple: true
    includeUngrouped: false
    groups:
      - id: us-east
        name: US East
        type: region
        members: [web-app]
        groups:
          - id: eks-east
            name: EKS East
            type: cluster
            members: [order-service, orders-db]
      - id: eu-west
        name: EU West
        type: region
        groups:
          - id: eks-west
            name: EKS West
            type: cluster
            members: [order-service, orders-db]

connections:
  - id: web-to-orders
    name: Place order
    from: web-app
    to: order-service
    interaction: sync
    style: request-response
    protocol: REST
    confidence: verified

  - id: orders-to-db
    name: Save order
    from: order-service
    to: orders-db
    interaction: sync
    style: request-response
    protocol: SQL

  - id: db-replication
    name: Replicate orders
    from: orders-db
    to: orders-db
    fromGroup: eks-east
    toGroup: eks-west
    interaction: async
    style: stream
    protocol: PostgreSQL Replication

flows:
  - id: place-order
    name: Place an order
    steps:
      - connection: web-to-orders
        name: Checkout submits order
      - connection: orders-to-db
        name: Order persisted

sources:
  - id: shop-repo
    type: github
    title: Shop Monorepo
    uri: https://github.com/example/shop

artifacts:
  - id: order-api
    type: openapi
    format: yaml
    title: Order API
    content: |
      openapi: 3.0.0
      info: { title: Order API, version: "1.0" }
      paths: {}
```
