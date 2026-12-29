# New Relic extension for Argus

`@argus-diagrams/extension-newrelic` enriches Argus components with live New Relic APM observations. It adds alert health, throughput, and error-rate data to the diagram without changing the underlying architecture.

The Argus extension SDK is experimental and its `0.x` API may change.

## Requirements

- Argus with server extension support
- Node.js `>=22.12.0`
- A New Relic account ID
- A New Relic user API key that can access the account's entities and run NerdGraph NRQL queries
- The New Relic entity GUID for each APM service to observe

## Install

Install the package in the project that owns `argus.config.yaml`:

```bash
npm install @argus-diagrams/extension-newrelic
```

## Configure Argus

Register the extension and define at least one profile in `argus.config.yaml`:

```yaml
extensions:
  packages:
    - key: newrelic
      package: "@argus-diagrams/extension-newrelic"
      exportSnapshots: false
      config:
        defaultProfile: production
        profiles:
          production:
            accountId: 1234567
            apiKey: ${NEW_RELIC_API_KEY}
            region: us
            windowMinutes: 15
```

Start Argus with the API key in the environment:

```bash
NEW_RELIC_API_KEY=... argus ./diagrams --config ./argus.config.yaml --open
```

Argus substitutes an environment variable only when the whole value is a `${NAME}` placeholder, with or without quotes. It does not substitute placeholders embedded in other text. Keep credentials in server configuration; never put them in a diagram's extension binding.

Each profile supports:

- `accountId` (required): New Relic account ID.
- `apiKey` (required): New Relic user API key.
- `region`: `us` (default) or `eu`.
- `windowMinutes`: NRQL observation window from 1 to 1440 minutes (default: `15`).

`defaultProfile` is optional. When omitted, the first configured profile is used.

## Bind a component

Add a non-secret extension binding to a schema `2.0` component:

```yaml
components:
  - id: checkout
    name: Checkout
    type: service
    extensions:
      newrelic:
        profile: production
        entityGuid: MTA...ENTITY_GUID
        panels: [health, throughput, errors]
```

The binding supports:

- `entityGuid` (required): the New Relic APM entity GUID.
- `profile`: a profile from `argus.config.yaml`; defaults to `defaultProfile`.
- `panels`: any combination of `health`, `throughput`, and `errors`; defaults to all three.

The `health` panel shows New Relic alert severity. `throughput` shows transactions per minute, and `errors` shows the error rate as a percentage. Metric panels include the latest value and a time series for the configured observation window.

## Regions and requests

US profiles query `https://api.newrelic.com/graphql`; EU profiles query `https://api.eu.newrelic.com/graphql`. Components using the same profile are batched into one NerdGraph request per refresh.

If a binding is invalid, an entity is missing, or New Relic cannot be reached, the extension returns an unavailable observation for the affected component instead of preventing the diagram from loading.

## Security and exports

Extensions are trusted server-side code. Worker threads isolate timeouts and crashes, but not secrets or hostile packages.

Argus exports normalized observations only when `exportSnapshots: true`. API keys, provider queries, and extension code are never embedded in exported HTML.

See the [Argus server extension documentation](../../resources/extensions.md) for host limits, caching, and the extension package contract.
