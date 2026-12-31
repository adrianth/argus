# Argus

A web viewer that turns an architecture described in a YAML file into an interactive diagram, and exports it as a self-contained HTML page.

## Language

**Queue**, **Topic**, **Stream**:
Messaging component types. A queue is point-to-point and removes messages once consumed (e.g. SQS). A topic is publish/subscribe fan-out (e.g. SNS, Kafka topics). A stream is an ordered, replayable log (e.g. Kinesis). The product goes in `technology`.

**Serverless**:
A deployed function-as-a-service unit such as AWS Lambda. Use the runtime or product in `technology`; use `service` for long-running deployed services.

**Code types**:
Component types for software structure rather than deployed systems: `class`, `interface`, `function`, `module` and `file`. Use them to document code-level architecture.

**Perspective**:
A named viewpoint (such as `logical`, `deployment`, or `trust-zones`) that organizes components into a hierarchy of **groups**. One perspective can be marked `default: true`; by default a perspective enforces a strict partition (`allowMultiple: false`) and shows ungrouped components (`includeUngrouped: true`).

**Group**:
A visual grouping box within a **perspective** (such as a business domain, cloud region, Kubernetes cluster, security zone, or team). Groups can nest via child `groups` and list member component IDs in `members`. Replaces the `1.0` `container` section (still accepted as a legacy shorthand mapped into the `logical` perspective).
_Avoid_: Boundary, subsystem

**Component**:
An architectural building block such as a service, API, database, storage (e.g. object/file store), queue, topic, stream, serverless function or code type (class, function, etc.). May belong to groups across one or more perspectives.
_Avoid_: Node, service, module

**Connection**:
A directed relationship from one component or group to another. May optionally scope multi-instance endpoints with `fromGroup`/`toGroup`.
_Avoid_: Edge, link, dependency

**Connection interaction**:
Whether the caller waits for a reply: `sync` (solid line) or `async` (dashed line). Anything else is flagged with a warning.

**Connection style**:
How the connection is carried: `request-response`, `event` (broker-mediated publish/subscribe), `command`, `batch` (scheduled or file transfer) or `stream` (ordered, replayable log). Independent of interaction, so `event` and `batch` are usually `async`. Unknown values are flagged with a warning. The retired `type` field is still read: `synchronous` maps to `sync` and `request-response`, `asynchronous` to `async`, `event` and `batch` to `async` with the matching style, and the retired `publish-subscribe` and `database-access` are flagged with a warning.

**Confidence**:
How well the sources support a component, connection or flow: `verified` (seen in code or config), `documented` (stated in a document only), `inferred` (deduced from indirect evidence) or `unknown`. Optional; unknown values are flagged with a warning and dropped.

**Lifecycle**:
Where a component, connection or flow is in its life: `proposed` (planned), `current` (in service), `deprecated` (being phased out) or `historical` (no longer in service). Optional; when omitted it is treated as `current` but not set. Unknown values are flagged with a warning and dropped.

**Source**:
A reference to information that describes an entity, such as a Confluence page or repository.
_Avoid_: Doc link, reference

**Artifact**:
A technical document attached to an entity that the app may display, such as an OpenAPI spec or Mermaid diagram.
_Avoid_: Attachment, file

**Entity**:
Any group, component, connection, source or artifact, identified by a globally unique ID.

**Entity ID**:
A stable, concise, human-friendly kebab-case identifier derived from the entity's name (e.g. component name, or the connected endpoint names for connections such as `conn-billing-to-member`) so it stays intuitive and recognizable rather than as short as possible. Recommended kind-based prefixes are `persp-` (perspective), `grp-` (group), `cmp-` (component), `conn-` (connection), `flow-` (flow), `src-` (source), and `art-` (artifact); omitting a prefix emits a warning.

**Extension**:
Trusted, operator-installed server logic that enriches architecture entities with transient observations. Extensions return bounded semantic data; Argus owns its presentation.
_Avoid_: Plug-in, add-on

**Extension binding**:
Non-secret, diagram-authored configuration under an entity's `extensions` field. A binding opts an entity into an extension and identifies what observations it requests. Credentials and deployment-specific query configuration stay on the server.
_Avoid_: Extension config, credentials

**Extension observation**:
Time-stamped badge, stat, time-series, provenance, or error data returned by an extension for a component or connection. Observations are view data and never mutate the architecture.
_Avoid_: Metadata, architecture data

**Collapsed group**:
A group shown as a single node that hides its nested groups and members. Connections to its descendants are shown on the group instead.

**Bundled connection**:
A single drawn line standing in for several connections that join the same pair of visible nodes after collapsing.

**View**:
The current layout algorithm and collapse state. Kept apart from the architecture data.

**Layout**:
A pair of algorithms written `outer+inner`, each one of `stress`, `grid`, `layered-down`, `layered-right`, `mrtree` or `radial`. The **outer layout** arranges top-level nodes; the **inner layout** arranges the members inside each group that holds only components. Groups containing other groups always use `grid`. A bare `layered-down` or `layered-right` is **unified**: one layered pass across the whole hierarchy.

**Export**:
A single standalone HTML file with the architecture and the current view baked in, readable offline in any browser.
_Avoid_: Snapshot, bundle
