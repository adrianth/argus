# Argus server extensions (experimental)

Extensions are trusted npm packages installed by the operator. They run on the Argus server in worker threads and return bounded observations; the viewer owns badge, stat, and chart rendering. The `0.x` SDK is experimental.

## Install and configure

Install extension packages in the project that owns `argus.config.yaml` so its lockfile records the exact versions:

```bash
npm install @argus-diagrams/extension-newrelic
```

Create `argus.config.yaml`:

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
  limits:
    timeoutMs: 10000
    cacheTtlMs: 60000
    maxResponseBytes: 1000000
    maxTimeSeriesPoints: 500
    maxBadgesPerTarget: 3
```

Environment references must occupy the entire scalar (`${NAME}`). Start Argus with the explicit configuration:

```bash
NEW_RELIC_API_KEY=... argus ./diagrams --config ./argus.config.yaml --open
```

Extension packages are trusted code. Worker threads isolate timeouts and crashes, not secrets or hostile code. Argus binds to `127.0.0.1` by default; network-exposed deployments should put authentication in a reverse proxy.

## Bind a component

Bindings require schema `2.0` and contain no credentials or queries:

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

The New Relic extension currently supports APM service components. It retrieves alert severity plus throughput and error-rate time series. The default observation window is 15 minutes and is controlled by the server profile.

Exported HTML includes normalized observations only when `exportSnapshots: true`. Credentials, provider queries, and extension code are never embedded.

## Package contract

An extension exports:

- `manifest`: immutable ID, version, SDK compatibility, capabilities, and JSON Schemas.
- `createExtension(config)`: creates a stateless provider implementing the experimental `@argus-diagrams/extension-sdk`.

Argus invokes a provider once with all matching components, applies host limits, caches normalized results, and retains the last successful observations as stale data after refresh failures.
