# Argus

A web viewer that turns an architecture described in a YAML file into an interactive diagram, and exports it as a self-contained HTML page.

## Language

**Queue**, **Topic**, **Stream**:
Messaging component types. A queue is point-to-point and removes messages once consumed (e.g. SQS). A topic is publish/subscribe fan-out (e.g. SNS, Kafka topics). A stream is an ordered, replayable log (e.g. Kinesis). The product goes in `technology`.

**Serverless**:
A deployed function-as-a-service unit such as AWS Lambda. Use the runtime or product in `technology`; use `service` for long-running deployed services.

**Code types**:
Component types for software structure rather than deployed systems: `class`, `interface`, `function`, `module` and `file`. Use them to document code-level architecture.

**Container**:
A logical or visual grouping of components. Not a runtime, deployment or C4 container.
_Avoid_: Group, boundary, subsystem

**Component**:
An architectural building block such as a service, API, database, storage (e.g. object/file store), queue, topic, stream, serverless function or code type (class, function, etc.). Belongs to at most one container.
_Avoid_: Node, service, module

**Connection**:
A directed relationship from one component or container to another.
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
Any container, component, connection, source or artifact, identified by a globally unique ID.

**Entity ID**:
A stable, human-friendly identifier used to reference an entity.

**Collapsed container**:
A container shown as a single node that hides its members. Connections to its members are shown on the container instead.

**Bundled connection**:
A single drawn line standing in for several connections that join the same pair of visible nodes after collapsing.

**View**:
The current layout algorithm and collapse state. Kept apart from the architecture data.

**Export**:
A single standalone HTML file with the architecture and the current view baked in, readable offline in any browser.
_Avoid_: Snapshot, bundle
