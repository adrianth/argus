# Argus

Interactive architecture diagram viewer (YAML → React Flow / ELKjs) that exports self-contained offline HTML files.

## Context pointers

- **Domain vocabulary** — Read [GLOSSARY.md](./GLOSSARY.md) before naming types, UI copy, or docs; use its canonical terms and follow its `_Avoid_` list.
- **YAML schema specification** — Read [resources/schema.md](./resources/schema.md) for the complete `2.0` (and legacy `1.0`) YAML format, field tables, validation rules, and multi-perspective routing semantics.
- **Authoring Argus YAML diagrams** — Read [resources/prompts/argus-prompt-template.md](./resources/prompts/argus-prompt-template.md) whenever creating, editing, or reviewing architecture YAML files.

## Invariants

- **Single-file offline HTML export**: HTML export works by cloning the built page itself — `vite-plugin-singlefile` inlines the production build into one HTML file so [src/client/exporter.ts](./src/client/exporter.ts) can snapshot the pristine DOM before React mounts and embed YAML and view state. Keep all runtime assets bundled locally, preserve the pre-mount snapshot ordering, and keep runtime npm dependencies minimal so exported HTML stays small.
- **Schema `1.0` backwards compatibility**: [src/client/parse.ts](./src/client/parse.ts) accepts both `1.0` (`containers`, component `container`, retired connection `type` values) and `2.0` (`perspectives`, nested `groups`, `fromGroup`/`toGroup`). Preserve `1.0` support; warn and drop or normalize unknown enum values so diagrams still load.
- **Schema & domain sync**: Whenever the YAML schema or domain concepts change, update [GLOSSARY.md](./GLOSSARY.md), [resources/schema.md](./resources/schema.md), [resources/prompts/argus-prompt-template.md](./resources/prompts/argus-prompt-template.md) (which is bundled raw into [src/client/App.tsx](./src/client/App.tsx)), and the standalone skill files in [resources/skills/argus-update-diagram/](./resources/skills/argus-update-diagram/SKILL.md) ([references/schema.md](./resources/skills/argus-update-diagram/references/schema.md) and [scripts/validate.py](./resources/skills/argus-update-diagram/scripts/validate.py)).
- **Data vs. view separation**: Keep parsed architecture data separate from interactive view state (layout algorithm, active perspective, collapse state, active flow).
- **Node-compatible tests & non-DOM fallbacks**: Vitest runs in `node` (not `jsdom`). Provide non-DOM fallbacks for browser-only APIs (such as canvas text measurement in [src/client/layout.ts](./src/client/layout.ts)) and keep tests Node-compatible.

## Conventions

- **Tests**: Colocate fast, Node-compatible `*.test.ts` Vitest tests beside changed modules for new behavior, parser/schema edge cases, and bug fixes.
- **Styling**: Style UI directly in [src/client/styles.css](./src/client/styles.css) using tokens from [src/client/theme.ts](./src/client/theme.ts).
- **Protected directories**: Scope edits to `src/`, `resources/`, and root config/docs; leave `diagrams/` (reference/user YAML files) and `dist-client/` / `dist-server/` (build output) untouched unless explicitly requested.

## Verification & release

- Run `npm test` and `npm run build` before finishing code changes; both must pass.
- Pushing to `main` automatically deploys `dist-client/` to GitHub Pages. Treat pushes to `main` as live releases and confirm with the user first.
