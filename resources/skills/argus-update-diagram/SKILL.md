---
name: argus-update-diagram
description: >-
  Update an existing Argus architecture diagram YAML file (or create a new 2.0 YAML
  when none exists) from code, PRs, docs, ADRs, or other sources, automatically
  migrating legacy 1.0 schemas to 2.0. Use when asked to update, sync, enrich,
  migrate, or generate an Argus YAML diagram.
---

# Update Argus Architecture Diagram

Update a target Argus YAML diagram in place using evidence from new or updated technical sources (code, config, PRs, Confluence pages, ADRs, design docs, diagrams). Follow the workflow sequentially; consult [references/schema.md](./references/schema.md) whenever you need complete YAML field tables, multi-perspective routing details, `1.0` migration mappings, or diagnostics rules.

## Workflow

### 1. Locate and inspect the target YAML

- If the user named a target file, read it completely (or inspect its sections if large).
- Otherwise, search the workspace for existing Argus YAML files (`schemaVersion:` with `document:` / `components:`).
  - If one clear target exists, use it. If multiple candidates exist, ask the user which one to update.
  - If no Argus YAML exists, confirm with the user (or proceed if they asked to generate one) to create a new `schemaVersion: "2.0"` file.
- Record existing `schemaVersion`, `document.defaults`, `perspectives`, entity IDs, `sources`, and `artifacts` before making edits.

### 2. Gather evidence from sources

- Read every provided or discovered source (code, config, docs, diagrams, URLs).
- Record each source's real URL or identifier for the `sources` section and attach supporting diagrams/specs/snippets as `artifacts`.
- Track any source that is unreachable, unreadable, or missing access — never guess its contents, and warn the user visibly in your final report.

### 3. Plan non-destructive updates (and 1.0 → 2.0 migration)

Apply an **additive, non-destructive** merge strategy:

- **Auto-migrate `1.0` to `2.0`**: If the target file has `schemaVersion: "1.0"` or uses legacy `containers`, `components[*].container`, or `connections[*].type`, migrate the entire file to `schemaVersion: "2.0"` (see [references/schema.md](./references/schema.md#schema-10-to-20-migration)).
- **Preserve existing identity and curation**: Keep existing entity IDs, `document.defaults`, `perspectives`, layout/grouping choices, and manually curated fields (`aliases`, `owner`, `repoUrl`, `metadata`) unless the new source explicitly supersedes them.
- **Preserve extension bindings**: Keep schema `2.0` component and connection `extensions` mappings unless the source explicitly changes their non-secret identifiers or requested capabilities. Keep credentials and provider query configuration out of diagram YAML.
- **Respect partial sources**: Never remove an entity or connection merely because a partial source (e.g. a single repo, PR, or service doc) does not mention it. Leave entities backed by other `sources` intact.
- **Handle removals and replacements carefully**: Only remove an entity or mark `lifecycle: deprecated` / `lifecycle: historical` when the new source explicitly shows it was removed, decommissioned, or replaced. When removal vs. omission is ambiguous, preserve the entity and flag it under **Assumptions & gaps**.
- **Update evidence metadata**:
  - Upgrade `confidence` (e.g. `documented`/`inferred` → `verified`) when code or config directly confirms an existing item; assign `confidence` (`verified | documented | inferred | unknown`) to every new or modified component, connection, and flow.
  - Add or update `sources` and `artifacts` entries, and link their IDs on the entities/perspectives/flows they inform.
  - Update `document.lastReviewed` to today's date (`YYYY-MM-DD`).

### 4. Apply edits using the Argus 2.0 format and authoring rules

Use this top-level section order and structure (full field tables and routing semantics live in [references/schema.md](./references/schema.md)):

```yaml
schemaVersion: "2.0"
document:
  id: kebab-case-id
  name: Human readable name
  description: ... # optional; single paragraph description of the solution
  lastReviewed: "YYYY-MM-DD"
  defaults: # optional; initial viewer defaults when loading the diagram
    layout: <outer>+<inner> | layered-down | layered-right # outer/inner: stress | grid | layered-down | layered-right | mrtree | radial
    perspective: <perspective id>
    flow: <flow id>
    focus: [<component or group id>]
components:
  - id: ...
    name: ...
    aliases: [<other names>] # optional; alternative/legacy names matched by search
    type: service | api | database | storage | ui | queue | topic | stream | library | user | external | serverless | class | interface | function | module | file | other
    description: 1-4 sentences; responsibilities, behavior, role, lifecycle context
    perspectives: [<perspective id>] # optional; omit to show in all perspectives
    technology: [Java, Kafka]
    owner: <owner team> # optional
    repoUrl: [https://github.com/org/repo] # optional; never invent
    confidence: verified | documented | inferred | unknown
    lifecycle: proposed | current | deprecated | historical # optional; omit if current/unclear
    sources: [<source id>]
    artifacts: [<artifact id>]
    extensions: # optional, non-secret schema 2.0 bindings
      newrelic:
        entityGuid: <New Relic entity GUID>
        panels: [health, throughput, errors]
perspectives:
  - id: logical
    name: Logical Capabilities
    description: ... # optional
    default: true # optional; first perspective is default if omitted
    allowMultiple: false # true lets a component belong to multiple groups
    includeUngrouped: true # false hides components not in any group here
    sources: [...] # optional
    artifacts: [...] # optional
    groups:
      - id: ...
        name: ...
        type: domain | region | cluster | vpc | zone | team | layer # other values allowed
        description: ...
        technology: [...] # optional
        owner: ... # optional
        confidence: verified | documented | inferred | unknown # optional
        lifecycle: proposed | current | deprecated | historical # optional
        sources: [...] # optional
        artifacts: [...] # optional
        members: [<component id>] # plain component IDs in this group
        groups: [...] # optional nested child groups (same shape)
connections:
  - id: ...
    name: short label
    from: <component or group id>
    to: <component or group id>
    fromGroup: <group id> # optional; scope multi-instance source to a group subtree
    toGroup: <group id> # optional; scope multi-instance target to a group subtree
    interaction: sync | async
    style: request-response | event | command | batch | stream
    protocol: REST | gRPC | Kafka | SQL
    confidence: verified | documented | inferred | unknown
    lifecycle: proposed | current | deprecated | historical # optional
    description: 1-4 sentences; what flows, why, error handling, retries
    sources: [...]
    artifacts: [...]
flows:
  - id: search-flow
    name: Browse and search
    description: optional; end-to-end flow summary
    perspectives: [<perspective id>] # optional
    sources: [...] # optional
    artifacts: [...] # optional
    confidence: verified | documented | inferred | unknown
    lifecycle: proposed | current | deprecated | historical # optional
    steps:
      - connection: api-gw-to-search
        name: Request is sent to search service
        description: optional; details of what happens at this hop
sources:
  - id: ...
    type: confluence | github | document | url | jira | adr | diagram | meeting-notes | code
    title: ...
    uri: https://... # full URL; never invent URLs
artifacts:
  - id: ...
    type: openapi | asyncapi | mermaid | json-schema | protobuf | markdown # other values allowed
    format: yaml | json | xml | mermaid | markdown | plaintext
    title: ...
    uri: https://... # and/or
    content: |       # embedded text, only if short (<100 lines)
      ...
```

#### Authoring Rules

1. **IDs**: Lowercase letters, digits, and hyphens only (`^[a-z0-9]+(?:-[a-z0-9]+)*$`). Group, component, connection, source, and artifact IDs share **one global namespace** across all sections—never reuse an ID across types. Perspective and flow IDs are unique within their own sections.
2. **References**: Every reference (`members`, `from`, `to`, `fromGroup`, `toGroup`, `perspectives`, `sources`, `artifacts`, `steps[*].connection`, `document.defaults.*`) must resolve to an ID defined in this file of the matching kind. A connection endpoint must be a component or group, never a source or artifact.
3. **Group membership**: Declare membership inside `perspectives[*].groups[*].members` as plain component IDs. Nest groups via child `groups:`.
4. **Perspective partitions**: By default a perspective is a strict partition (`allowMultiple: false`, max one group per component). Set `allowMultiple: true` (e.g. multi-region `deployment`) when the same component runs in multiple groups.
5. **Directed connections & multi-instance routing**: `from` is caller/producer, `to` is callee/consumer. Create a group-level connection only when documentation describes one at that level—do not duplicate it per member. For multi-instance components, connections automatically prefer same-branch instances unless `fromGroup`/`toGroup` explicitly overrides routing.
6. **Evidence only**: Include only what is evidenced in the sources or existing diagram. Never invent components, connections, URLs, or technologies. Omit unsupported fields or values, record uncertainties under **Assumptions & gaps**, and visibly warn the user if any provided source was unreachable.
7. **Confidence**: Set `confidence` on components, connections, and flows: `verified` (seen in code/config), `documented` (stated in doc only), `inferred` (deduced indirectly), `unknown` (cannot tell). Use `inferred` or `unknown` rather than leaving a claim unmarked.
8. **Perspectives**: Maintain or create a `logical` perspective (5–15 top-level groups by business capability/domain) as default if none is already default, and add extra perspectives (such as `deployment`, `trust-zones`, `migration`) when sources describe runtime topology, security boundaries, or other distinct groupings. Use `perspectives: [<id>]` on infra-only components so they do not clutter `logical` (connections whose endpoints are hidden in a perspective hide automatically).
9. **Messaging types**: `queue` = point-to-point, consumed messages removed (SQS, RabbitMQ); `topic` = publish/subscribe fan-out (SNS, Kafka topics); `stream` = ordered, replayable shard/partition log (Kinesis). Put the product in `technology`.
10. **Code-level types**: `class`, `interface`, `function`, `module` (namespace/package grouping), and `file`. Use only when sources describe code structure; prefer `service` or `library` for deployable or shared units.
11. **Serverless**: Use `serverless` for deployed functions-as-a-service (AWS Lambda, Azure Functions, Google Cloud Functions); use `service` for long-running services.
12. **External systems**: Use `type: external` only for third-party systems treated as black boxes.
13. **Sources**: Add a `sources` entry for each page, repo, or document used (with its real `uri`) and reference it from the entities it informs.
14. **Artifacts**: Add `artifacts` entries for relevant specs, diagrams, or snippets and reference them from the entities they inform.
15. **Artifact content**: Embed `content` only for short items (`< 100` lines, such as Mermaid diagrams); otherwise provide `uri`. Every artifact needs at least one of `uri` or `content`.
16. **YAML formatting**: Quote strings containing `:` or `#` (and quote `schemaVersion: "2.0"` and `lastReviewed: "YYYY-MM-DD"`). Use `|` block scalars for multi-line text. Indent with 2 spaces. Output one YAML document only—no `---` separators.
17. **Extension bindings**: Preserve or add evidenced, non-secret bindings under `extensions`. Each extension value is a mapping. Keep API keys, credentials, account configuration, queries, and thresholds in server configuration.

### 5. Validate and report

Run the bundled validator against the updated file:

```bash
python3 <skill-dir>/scripts/validate.py <path/to/diagram.yaml>
```

If neither PyYAML nor Ruby is available in the environment, manually verify every rule in step 4 and [references/schema.md](./references/schema.md#validation--diagnostics): single YAML document, valid syntax, `schemaVersion: "2.0"`, global ID uniqueness, kebab-case IDs, all references resolving to the right kind, valid enums, `allowMultiple` partition compliance, no missing `from`/`to`, and valid `document.defaults`.

Fix any reported errors and resolve unintended warnings before finishing. Then summarize for the user:
- Updated file path and whether `1.0` → `2.0` migration occurred
- Key additions, updates, deprecations, or removals (plus `lastReviewed` update)
- Validation result (errors/warnings/info)
- **Assumptions & gaps** (explicitly warning about any unreachable sources or ambiguous removals)
