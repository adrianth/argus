---
name: argus-diagram
description: >-
  Create, generate, author, update, sync, enrich, or migrate Argus architecture
  diagram YAML from technical evidence, including new schema 2.0 diagrams,
  existing diagrams, and automatic legacy 1.0 migration.
---

# Argus Architecture Diagram

Create or update one evidence-backed Argus YAML diagram. Follow these seven
phases in order. Consult [references/schema.md](./references/schema.md) for
complete fields, routing semantics, migration mappings, diagnostics, and
examples.

## 1. Resolve the target and mode

- If the user supplies a path, select it. Otherwise inspect repository
  conventions and Argus YAML files; select one clear match or a sensible new
  `.yaml` path. Ask only when materially different choices remain.
- Check whether the selected target exists, then determine mode:
  - An explicit create/new request with an absent target means **create**.
  - An explicit update/sync/enrich/migrate request with an existing target
    means **update**.
  - Otherwise an existing target means **update** and an absent target means
    **create**.
- If existence-based mode contradicts explicit intent, explain the conflict and
  resolve it without asking when the safe interpretation is clear; otherwise
  ask one focused question. Never silently overwrite a file in create mode.
- **Create:** select a sensible output path and create only schema `2.0`.
- **Update:** read the target completely. Record its boundary, schema version,
  defaults, perspectives, groups, IDs, sources, artifacts, curation, and
  extensions.

## 2. Proactively discover bounded evidence

- Inspect relevant user-provided and proactively discovered code, config,
  manifests, package and repository metadata, PRs, docs, ADRs, diagrams, URLs,
  and API or event specs.
- Default to deployable/runtime architecture: users, UIs, services, APIs,
  workers, data stores, messaging, external systems, and runtime interactions.
  In update mode, preserve existing code-level entities.
- Treat repositories, documentation pages, and document collections as
  `sources`. Treat only architecture-significant specs, diagrams, and short
  snippets as `artifacts`; never duplicate a repository or ordinary document
  as an artifact.
- Use real remote URLs when known; otherwise use repository-relative source or
  artifact URIs. Never invent URLs.
- Track traceability. In update mode, inspect evidence for untouched legacy
  entities as well as proposed changes. Stop when every proposed entity,
  relation, and change has evidence and more search is unlikely to alter the
  useful boundary.
- If evidence cannot support a useful creation boundary or the requested
  update, stop and request the specific missing sources or access.

## 3. Define evidenced scope and plan

For both modes, state the target path, boundary and focus, perspectives and
groups, major components, connection and flow changes, and all gaps,
assumptions, and unreachable sources. Add flows only for evidenced end-to-end
scenarios.

- **Create:** establish the system boundary. Require a default `logical`
  perspective grouped by evidenced business capability or domain. State the
  new components, connections, and flows that will be authored.
- **Update:** use a non-destructive plan. State the existing boundary and
  proposed scope changes; additions and modifications; migration status;
  perspective and group changes; and deprecations or removals. Propose removal
  only with explicit evidence of removal, decommissioning, or replacement.
  Preserve IDs, curation, defaults, perspectives, layout/grouping, extensions,
  and content backed by partial or other sources unless evidence supersedes
  them. Absence from a partial source is not removal evidence; preserve
  ambiguous items and record the ambiguity.

## 4. Mandatory consolidated approval checkpoint

After discovery, present one checkpoint for **every** operation. It must include:

- mode and target path;
- boundary and focus;
- perspectives and groups;
- major components, connections, and flows;
- gaps, assumptions, and unreachable sources;
- **create:** initial scope and all new content categories;
- **update:** existing boundary and scope changes; additions, modifications,
  deprecations, and removals; connection and flow changes; and `1.0` migration,
  when applicable.

Write no YAML before approval. A simple affirmative approves the whole
checkpoint. Revise it when requested. Repeat it after approval only when new
evidence or authoring materially changes the approved mode, boundary, scope,
path, perspectives, entities, relations, flows, migration, or change
categories.

## 5. Author the diagram

Use top-level order: `schemaVersion`, `document`, `components`,
`perspectives`, `connections`, `flows`, `sources`, `artifacts`. After approved
successful authoring, set `document.lastReviewed` to today's date as
`"YYYY-MM-DD"`.

- **Create:** author new evidence-backed schema `2.0` content at the approved
  absent path.
- **Update:** merge changes non-destructively. Preserve existing IDs, curation,
  defaults, perspectives, extensions, and partial-source content. Auto-migrate
  any target using `schemaVersion: "1.0"`, `containers`,
  `components[*].container`, or retired `connections[*].type` completely to
  `2.0` using the reference migration mapping.

### Authoring rules

1. **IDs**: Lowercase letters, digits, and hyphens only
   (`^[a-z0-9]+(?:-[a-z0-9]+)*$`), with recommended kind-based prefixes:
   `persp-` (perspectives), `grp-` (groups), `cmp-` (components), `conn-`
   (connections), `flow-` (flows), `src-` (sources), and `art-` (artifacts).
   Derive each ID from the entity's name (especially the component name) so it
   is concise, intuitive, and recognizable; do not aim for the shortest possible
   ID or use cryptic abbreviations, but avoid overly verbose slugs.
   Derive connection IDs from the names of the connected endpoints (e.g.
   `conn-billing-to-member` for a connection from Billing Platform to Member
   Service).
   Keep display `name`/`title` fields and `document.id` unprefixed. Group,
   component, connection, source, and artifact IDs share **one global
   namespace** across all sections—never reuse an ID across types. Perspective
   and flow IDs are unique within their own sections.
2. **References**: Every reference (`members`, `from`, `to`, `fromGroup`,
   `toGroup`, `perspectives`, `sources`, `artifacts`, `steps[*].connection`,
   `document.defaults.*`) must resolve to an ID defined in this file of the
   matching kind. A connection endpoint must be a component or group, never a
   source or artifact.
3. **Group membership**: Declare membership inside
   `perspectives[*].groups[*].members` as plain component IDs. Nest groups via
   child `groups:`.
4. **Perspective partitions**: By default a perspective is a strict partition
   (`allowMultiple: false`, max one group per component). Set
   `allowMultiple: true` (e.g. multi-region `deployment`) when the same
   component runs in multiple groups.
5. **Directed connections & multi-instance routing**: `from` is
   caller/producer, `to` is callee/consumer. Create a group-level connection
   only when documentation describes one at that level—do not duplicate it per
   member. For multi-instance components, connections automatically prefer
   same-branch instances unless `fromGroup`/`toGroup` explicitly overrides
   routing.
6. **Evidence only**: Include only what gathered sources evidence or an existing
   diagram preserves. Never invent components, connections, URLs, or
   technologies. Omit unsupported new fields or values, record uncertainties
   under **Assumptions & gaps**, and visibly warn the user if any relevant
   source was unreachable.
7. **Confidence**: Set `confidence` on components, connections, and flows:
   `verified` (seen in code/config), `documented` (stated in doc only),
   `inferred` (deduced indirectly), or `unknown` (cannot tell). Inspect
   available evidence for every component, connection, and flow, including
   untouched legacy entities during updates. Use `unknown` when no stronger
   classification is supportable, and preserve a stronger existing value
   unless evidence changes it.
8. **Perspectives**: Use a `logical` perspective grouped by evidenced business
   capability or domain. For creation it is required and default. For updates,
   preserve the existing default; if a `logical` perspective must be created
   and no default exists, make it default. Fewer than five top-level groups are
   valid for a small evidenced system. Add extra perspectives only when sources
   support distinct viewpoints. Use `perspectives: [<id>]` on
   viewpoint-specific components so they do not clutter `logical` (connections
   whose endpoints are hidden in a perspective hide automatically).
9. **Messaging types**: `queue` = point-to-point, consumed messages removed
   (SQS, RabbitMQ); `topic` = publish/subscribe fan-out (SNS, Kafka topics);
   `stream` = ordered, replayable shard/partition log (Kinesis). Put the product
   in `technology`.
10. **Code-level types**: `class`, `interface`, `function`, `module`
    (namespace/package grouping), and `file`. Default to deployable/runtime
    architecture. Add new code-level entities only when explicitly requested;
    during updates preserve existing code-level entities.
11. **Serverless**: Use `serverless` for deployed functions-as-a-service (AWS
    Lambda, Azure Functions, Google Cloud Functions); use `service` for
    long-running services.
12. **External systems**: Use `type: external` only for third-party systems
    treated as black boxes.
13. **Sources**: Add a `sources` entry for each repository, page, or document
    collection used. Use its real remote URL when known or a
    repository-relative URI otherwise, and reference it from the entities it
    informs.
14. **Artifacts**: Add `artifacts` only for architecture-significant specs,
    diagrams, or short snippets and reference them from the entities they
    inform. Repositories and ordinary documents are sources, not artifacts.
15. **Artifact content**: Embed `content` only for short items (`< 100` lines,
    such as Mermaid diagrams); otherwise provide a real remote URI when known
    or a repository-relative URI. Every artifact needs at least one of `uri` or
    `content`; never invent a URI.
16. **YAML formatting**: Quote strings containing `:` or `#` (and quote
    `schemaVersion: "2.0"` and `lastReviewed: "YYYY-MM-DD"`). Use `|` block
    scalars for multi-line text. Indent with 2 spaces. Output one YAML document
    only—no `---` separators.
17. **Extension bindings**: Preserve existing bindings and add only evidenced,
    non-secret bindings under `extensions`. Each extension value is a mapping.
    Keep API keys, credentials, account configuration, queries, and thresholds
    in server configuration.

## 6. Validate and resolve diagnostics

Run:

```bash
python3 <skill-dir>/scripts/validate.py <path/to/diagram.yaml>
```

Validation must finish with zero errors. Resolve every structural diagnostic
and every avoidable warning or info diagnostic. Retain only intentional,
viewer-compatible uncertainty that cannot be removed without losing useful
evidence, and justify each retained warning. If no parser dependency is
available, manually check every rule in
[references/schema.md](./references/schema.md#validation--diagnostics).

## 7. Report

For both modes report the mode, file path and approved boundary/focus; counts
of perspectives, groups, components, connections, flows, sources, and
artifacts; validation totals; justification for retained warnings; and
assumptions, gaps, and unreachable sources.

- **Create:** report the authored scope.
- **Update:** report migration status; additions, modifications, deprecations,
  and removals; and the `document.lastReviewed` change.
