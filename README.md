<p align="center">
  <a href="https://adrianth.github.io/argus/"><picture><source media="(prefers-color-scheme: dark)" srcset="resources/images/logo.svg"><img src="resources/images/logo.svg" alt="Argus" width="100" align="middle"></picture></a>
  <a href="https://adrianth.github.io/argus/"><picture><source media="(prefers-color-scheme: dark)" srcset="resources/images/wordmark-dark.svg"><img src="resources/images/wordmark-light.svg" alt="Argus" height="72" align="middle"></picture></a>
</p>

<p align="center">
  <a href="https://github.com/adrianth/argus/actions/workflows/ci.yml"><img src="https://github.com/adrianth/argus/actions/workflows/ci.yml/badge.svg" alt="CI"></a>
  <a href="https://www.npmjs.com/package/argus-diagrams"><img src="https://img.shields.io/npm/v/argus-diagrams.svg" alt="npm version"></a>
  <a href="https://adrianth.github.io/argus/"><img src="https://img.shields.io/badge/demo-live-brightgreen" alt="Live demo"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-blue.svg" alt="License"></a>
</p>

## Architecture diagrams that stay true and tell the whole story

*  Describe your complete architecture in a plain text file.
*  Explore complex architectures visually as an interactive map.
*  Select components and connections to dive into the details.
*  Focus on a single flow at a time and get supporting information at each step along the way.
*  Share a diagram with your team easily.
*  Keep diagrams up to date effortlessly (LLMs do the heavy lifting).
  
## Getting started

The fastest way to experience Argus is to use the [hosted viewer](https://adrianth.github.io/argus/).

### Local server & live reload

To watch YAML architecture files and see edits hot-reload in real time, install the CLI from npm (requires Node.js `>=22.12.0`):

```bash
# Run directly with npx
npx argus-diagrams ./diagrams --open

# Or install globally to use the `argus` command anywhere
npm install -g argus-diagrams

# Then run the CLI against a specific file or directory
argus ./path/to/architecture.yaml --open
argus ./diagrams --open
```

Argus can also load trusted server extensions for observability badges and sidebar metrics. See [server extensions](resources/extensions.md) for the experimental SDK and New Relic setup.

![All components view](resources/images/all-components.png)

## The problem with architecture diagrams (you might relate)

- **They're laborious.** Arranging boxes and arrows around a canvas takes a lot of effort, and nobody wants to do it twice.
- **They go stale fast.** The moment the system changes, the picture is wrong, and nobody remembers to fix it.
- **They leave out details that matter.** A box labelled "Order Service" doesn't show what it talks to, how it fails, what payloads look like, who owns it, etc.,so that knowledge ends up scattered across wikis, tickets, and people's heads.
- **They break at scale.** One giant diagram is unreadable; ten small ones drift apart.
- **They are static.** Traditional diagrams are fixed images that don't allow interactive exploration and are frozen in one perspective.

## The idea

Argus flips the model: the architecture is captured as structured data, and there's no limit to the amount of detail you can include. The interactive viewer can then slice the data into whatever view of it you need.

You describe your system in a simple YAML file: components, how they're grouped, and how they connect. Argus turns it into an interactive diagram you can explore, search and share.

## What it looks like

A tiny but complete example. Copy it and paste it into the [Argus viewer](https://adrianth.github.io/argus/) to see it in action.

```yaml
schemaVersion: "2.0"

document:
  id: shop-platform
  name: Shop Platform
  description: Online shop where customers place orders and get notified.
  lastReviewed: "2026-12-04"

# services, databases, queues, topics, etc.
components:
  - id: web-app
    name: Web App
    type: ui
    description: Storefront where customers browse and check out.
    technology: [React]
    owner: Storefront Team
    sources: [shop-repo] # where the knowledge came from

  - id: order-service
    name: Order Service
    aliases: [OMS, Order Manager] # other names people search for
    type: service
    description: >
      Validates and stores orders, then announces them to
      the rest of the system. Idempotent on order ID.
    technology: [Java, Spring Boot]
    owner: Ordering Team
    repoUrl: [https://github.com/example/order-service]
    sources: [shop-repo]
    artifacts: [order-api-spec] # attach a technical document

  - id: orders-db
    name: Orders DB
    type: database
    description: System of record for orders.
    technology: [PostgreSQL]
    confidence: documented # stated in a doc, not checked in code
    lifecycle: deprecated

  - id: order-events
    name: Order Events
    type: topic
    description: Emits an event whenever an order is placed.
    technology: [Kafka]
    confidence: inferred # deduced from indirect evidence

  - id: notifier
    name: Notification Service
    type: serverless
    description: Emails customers when their order is confirmed.
    technology: [AWS Lambda]
    confidence: documented
    lifecycle: proposed

# named viewpoints that organize components into groups
perspectives:
  - id: logical
    name: Logical Capabilities
    default: true
    groups:
      - id: ordering
        name: Ordering
        type: domain
        description: Everything involved in accepting and processing orders.
        members: [order-service, orders-db, order-events]

  - id: deployment
    name: Cloud Deployment
    groups:
      - id: aws-us-east
        name: AWS us-east-1
        type: region
        members: [web-app, notifier]
        groups: # groups can nest
          - id: eks-prod
            name: EKS Production
            type: cluster
            members: [order-service, orders-db, order-events]

# directed arrows (from -> to) between components or groups
connections:
  - id: web-to-orders
    name: Place order
    from: web-app
    to: order-service
    interaction: sync
    style: request-response
    protocol: REST
    description: >
      Checkout submits the cart. Returns 409 on duplicate
      order IDs; the client retries with the same ID.
    confidence: verified

  - id: orders-to-db
    name: Save order
    from: order-service
    to: orders-db
    interaction: sync
    style: request-response
    protocol: SQL
    description: Persists the order in a single transaction.

  - id: orders-to-events
    name: Publish OrderPlaced
    from: order-service
    to: order-events
    interaction: async
    style: event
    protocol: Kafka
    description: >
      Published after the transaction commits. Failed publishes
      are retried with backoff.

  - id: events-to-notifier
    name: Notify customer
    from: order-events
    to: notifier
    interaction: async
    style: event
    protocol: Kafka
    description: >
      The notifier consumes OrderPlaced and sends a
      confirmation email.

# ordered walks through connections, explained at each step
flows:
  - id: place-order-flow
    name: Customer places an order
    description: From checkout click to confirmation email.
    confidence: documented
    steps:
      - connection: web-to-orders
        name: Customer checks out
        description: The web app submits the cart to the Order Service.
      - connection: orders-to-db
        name: Order is stored
      - connection: orders-to-events
        name: Order announced
      - connection: events-to-notifier
        name: Confirmation email sent

# where the knowledge actually came from
sources:
  - id: shop-repo
    type: github
    title: Shop monorepo
    uri: https://github.com/example/shop

# snippets attached to components, connections or flows
artifacts:
  - id: order-api-spec
    type: openapi
    format: yaml
    title: Order API
    content: |
      openapi: 3.0.0
      info: { title: Order API, version: "1.0" }
      paths: {}
```

## Flows help visualize a request traveling through the system

Define a **flow** as an ordered walk through your connections, and Argus lights up the path step by step, with a plain-language explanation of what happens at each hop.

![Flow view](resources/images/flow-view.png)

## Let an LLM do the heavy lifting

The format is simple and explicit, so AI is great at it. Give an LLM your code, docs and design notes along with the prompt in [resources/prompts/argus-prompt-template.md](resources/prompts/argus-prompt-template.md), and it drafts the YAML for you. Review, tweak, load, done. Re-run it when things change and the diagram catches up. You can also have the LLM merge multiple YAML files generated from different sources to produce a complete architecture description.

## Share it anywhere, easily

**Export HTML** saves your architecture and current view as a single `.html` file. No server, no network requests, no install. Attach it to an email or a ticket, or drop it in a wiki, and anyone can open it offline in any browser.