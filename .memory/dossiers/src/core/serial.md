# src/core/serial

## Invariants & contracts

### [docseed-3c86a6e0] **Core Backing**: `SerialSessionManager` write path ([`src/core/serial/session-manager.ts`](../src/core/serial/session-manager.ts)).
`invariant · kind: semantic · anchors: src/core/serial/session-manager.ts · source_doc: docs/pio-antigravity-design-spec.md · evidence: doc:docs/pio-antigravity-design-spec.md`

### [docseed-e0acf2b3] **UI**: Dedicated side-pane terminal workbench backed by [`SerialSessionBuffer`](../src/core/serial/session-buffer.ts):
`invariant · kind: semantic · anchors: src/core/serial/session-buffer.ts · source_doc: docs/mcp-apps-investigation.md · evidence: doc:docs/mcp-apps-investigation.md`

## Procedures / Recipes

### [docseed-a7ab54ff] Otherwise, returns only changed slices (`commands`, `hardware`, `spoolers`, `locks`, `safetyDirty`, `workspaces`, plus bounded `buildLogDelta` from `logByteOffset` and `serialLogDeltas` via [`SerialSessionBuffer`](../src/core/serial/session-buffer.ts#L34-L63)'s existing monotonic line `cursor` and built-in secret redaction).
`recipe · kind: procedural · anchors: src/core/serial/session-buffer.ts · source_doc: docs/mcp-apps-investigation.md · evidence: doc:docs/mcp-apps-investigation.md`
