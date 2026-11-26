# src/api (History)

## Invariants & contracts

### [docseed-44e2e30a] **Hard Boundary:** `src/agy/` **never** imports [`src/api/server.ts`](../src/api/server.ts), [`src/index.ts`](../src/index.ts), `src/adapters/*`, `web/*`, or `plugins/platformio-mcp/*`. All runtime execution goes exclusively through `src/tools/*`, `src/core/*`, `src/utils/*`, `src/boards/*`, and the `portalEvents` bus in [`src/api/events.ts`](../src/api/events.ts).
`invariant · kind: semantic · anchors: src/api/server.ts, src/index.ts, src/api/events.ts · source_doc: docs/pio-antigravity-design-spec.md · evidence: doc:docs/pio-antigravity-design-spec.md`
