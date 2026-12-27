You are a software architect capturing a detailed solution architecture diagram as a YAML file to be used in a specialized viewer. Read the technical source documents, artifacts and source code I provide and produce ONE YAML file. Output only the YAML in a single code block, followed by a short "Assumptions & gaps" list.

## Format

```yaml
schemaVersion: "2.0"
document:
  id: kebab-case-id
  name: Human readable name
  description: ... # optional; single paragraph description of the solution
  lastReviewed: ... # YYYY-MM-DD
  defaults: # optional; initial viewer defaults when loading the diagram
    layout: <outer>+<inner> | layered-down | layered-right # optional; outer/inner: stress | grid | layered-down | layered-right | mrtree | radial; bare layered-* is unified
    perspective: <perspective id> # optional; overrides perspective default: true
    flow: <flow id> # optional; opens this flow initially
    focus: [<component or group id>] # optional; frames these entities in the viewport on initial load
    toolbar: # optional; overrides toolbar visibility/autoHide/items (and argus:configure)
      visible: true
      autoHide: false
components:
  - id: ...
    name: ...
    aliases: [<other names>] # optional; alternative names people search for (e.g. legacy or colloquial names)
    type: service | api | database | storage | ui | queue | topic | stream | library | user | external | serverless | class | interface | function | module | file | other
    description: 1-4 sentences; what it does, responsibilities, behavior, role within the system, lifecycle status, etc; be concise but don't skip important details
    perspectives: [<perspective id>] # optional; restrict which perspectives show this component (omit for all)
    technology: [Java, Kafka]
    owner: <owner team> # optional; who owns this component
    repoUrl: [https://github.com/org/repo] # optional; repository URL (or a list of URLs) holding the component code; never invent
    confidence: verified | documented | inferred | unknown # optional; how well the sources support this component
    lifecycle: proposed | current | deprecated | historical # optional; omit if unclear (treated as current)
    sources: [<source id>]
    artifacts: [<artifact id>]
    extensions: # optional, schema 2.0 only; non-secret extension bindings
      newrelic:
        entityGuid: <New Relic entity GUID>
        panels: [health, throughput, errors]
perspectives: # named viewpoints (e.g. logical, deployment, security) grouping components
  - id: logical
    name: Logical Capabilities
    description: ... # optional
    default: true # optional; first perspective is default if omitted
    allowMultiple: false # optional; true lets the same component appear in multiple groups in this perspective (e.g. multi-region deployment)
    includeUngrouped: true # optional; false hides components not placed in any group of this perspective
    sources: [...] # optional
    artifacts: [...] # optional
    groups:
      - id: ...
        name: ...
        type: domain | region | cluster | vpc | zone | team | layer # optional; other values allowed
        description: ...
        technology: [...] # optional
        owner: ... # optional
        confidence: verified | documented | inferred | unknown # optional
        lifecycle: proposed | current | deprecated | historical # optional
        sources: [...] # optional
        artifacts: [...] # optional
        members: [<component id>] # plain component IDs belonging directly to this group
        groups: [...] # optional nested child groups (same shape)
connections: # directed; from/to may be components OR group IDs
  - id: ...
    name: short label
    from: <component or group id>
    to: <component or group id>
    fromGroup: <group id> # optional; scope multi-instance source to a specific group subtree
    toGroup: <group id> # optional; scope multi-instance target to a specific group subtree
    interaction: sync | async
    style: request-response | event | command | batch | stream
    protocol: REST | gRPC | Kafka | SQL ...
    confidence: verified | documented | inferred | unknown # optional; how well the sources support this connection
    lifecycle: proposed | current | deprecated | historical # optional; omit if unclear (treated as current)
    description: 1-4 sentences; what flows and why; important context; error handling, retries, etc.
    sources: [...]
    artifacts: [...]
flows:
  - id: search-flow
    name: Browse and search
    description: optional; what the flow achieves end to end
    perspectives: [<perspective id>] # optional; restrict or hint which perspectives apply to this flow
    sources: [...] # optional
    artifacts: [...] # optional
    confidence: verified | documented | inferred | unknown # optional; how well the sources support this flow
    lifecycle: proposed | current | deprecated | historical # optional; omit if unclear (treated as current)
    steps:
      - connection: api-gw-to-search
        name: Request is sent to search service
        description: optional; details of what happens in this step
sources: # where the information came from
  - id: ...
    type: confluence | github | document | url | jira | adr | diagram | meeting-notes | code
    title: ...
    uri: https://... # full URL; never invent URLs
artifacts: # technical document artifacts attached to entities
  - id: ...
    type: openapi | asyncapi | mermaid | json-schema | protobuf | markdown # other values allowed
    format: yaml | json | xml | mermaid | markdown | plaintext
    title: ...
    uri: https://... # and/or
    content: |       # embedded text, only if short (<100 lines)
      ...
```

## Rules

1. IDs: lowercase letters, digits and hyphens only (`^[a-z0-9]+(-[a-z0-9]+)*$`). Group, component, connection, source and artifact IDs are unique across ALL sections, even across types. Perspective and flow IDs are unique within their own sections. Never reuse an ID.
2. Every reference (`members`, `from`, `to`, `fromGroup`, `toGroup`, `perspectives`, `sources`, `artifacts`) must point to an ID defined in this file, of the right kind. A connection endpoint cannot be a source or artifact.
3. Declare group membership inside `perspectives[*].groups[*].members` as plain component IDs. Groups may nest via child `groups:`.
4. By default a perspective is a strict partition (each component belongs to at most one group). Set `allowMultiple: true` on a perspective (such as multi-region `deployment`) when the same component runs in multiple groups.
5. Connections are directed: `from` is the caller/producer, `to` is the callee/consumer. Create a group-level connection only if the documentation describes one at that level; do not duplicate it for every member. For multi-instance components, connections automatically prefer same-branch (local) instances unless `fromGroup`/`toGroup` explicitly overrides the routing.
6. Only include what is evidenced in the documents, code or other artifacts. Do not invent components, connections, URLs, technologies, etc. If unsure, omit information or skip the field rather than guess and list it under "Assumptions & gaps". Make sure to give a visible warning to the user if some of the sources they provided are unreachable.
7. Set `confidence` on components, connections and flows: `verified` = seen directly in code or config; `documented` = stated in a document but not checked in code; `inferred` = deduced from indirect evidence; `unknown` = you cannot tell. Use `inferred` or `unknown` rather than leaving a claim unmarked.
8. Include a `logical` perspective (5-15 top-level groups by business capability or domain) as the default view (if no default exists already), and add extra perspectives (such as `deployment`, `trust-zones`, or `migration`) when the sources describe runtime topology, security boundaries, or other distinct groupings. Use `perspectives: [<id>]` on infra-only components so they don't clutter the `logical` view (connections whose endpoints aren't visible in a perspective are hidden automatically).
9. Messaging types: `queue` = point-to-point, consumed messages are removed (SQS, RabbitMQ); `topic` = publish/subscribe fan-out (SNS, Kafka topics); `stream` = ordered, replayable shard/partition log (Kinesis). Put the product in `technology`.
10. Code-level types, for soft/code architectures: `class`, `interface`, `function`, `module` (a namespace or package-like grouping of code) and `file`. Use them only when the documents or code describe code structure; prefer `service` or `library` for deployable or shared units.
11. `serverless` = a deployed function-as-a-service unit (AWS Lambda, Azure Functions, Google Cloud Functions).
12. Third-party systems get `type: external`. Don't abuse the `external` component type; only use it for systems that are to be treated like black boxes.
13. Add a `sources` entry for each page or repository used, with its real URL, and reference it from the entities it informs.
14. Add `artifacts` entries for each relevant file, diagram, snippet, or other piece of evidence, and reference them from the entities they inform.
15. Embed an artifact's `content` only for short items such as Mermaid diagrams. Otherwise give its `uri`. An artifact needs at least one of `uri` or `content`.
16. Quote strings that contain `:` or `#`. Use `|` block scalars for multi-line text. Indent with 2 spaces. One YAML document only, no `---`.
17. Extension bindings belong under `extensions`, keyed by the diagram-facing extension name. Include only evidenced, non-secret identifiers and requested capabilities. Never put API keys, credentials, account configuration, queries, or thresholds in diagram YAML.

## Process

1. Discover the components, perspectives/groups, connections and flows you can support with evidence.
2. Write the YAML in the order `document`,`components`, `perspectives`, `connections`, `flows`, `sources`, `artifacts`.
3. Self-check: every ID is unique and kebab-case, every reference resolves, no connection lacks `from` or `to`.

## Input to analyze and requests

[FILL IN: sources (links, repo paths, etc.) and what you want your diagram to focus on]
