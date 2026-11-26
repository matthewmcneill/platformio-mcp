# apps/src/shared

## Invariants & contracts

### [docseed-097c95e9] Pure React ANSI SGR parser rendering `<span>` elements with CSS variable classes — zero `dangerouslySetInnerHTML`.
`invariant · kind: semantic · anchors: apps/src/shared · source_doc: docs/pio-antigravity-design-spec.md · evidence: doc:docs/pio-antigravity-design-spec.md`

### [docseed-1679d621] **Visibility-Aware Single-Flight Polling**: `pio_app_poll_delta` polls at `500 ms` while active, backs off to `4,000 ms` when idle, and pauses when `document.visibilityState === "hidden"`.
`invariant · kind: semantic · anchors: apps/src/shared · source_doc: docs/pio-antigravity-design-spec.md · evidence: doc:docs/pio-antigravity-design-spec.md`

### [docseed-422e2d9c] Registers `ontoolinput`, `ontoolresult`, `ontoolcancelled`, and `onhostcontextchanged` **before** calling `app.connect()`.
`invariant · kind: semantic · anchors: apps/src/shared · source_doc: docs/pio-antigravity-design-spec.md · evidence: doc:docs/pio-antigravity-design-spec.md`

### [docseed-53b4c2dc] **`bridge.ts` — Concurrency-Safe Host Bridge (`RpcQueue`)**:
`invariant · kind: semantic · anchors: apps/src/shared · source_doc: docs/pio-antigravity-design-spec.md · evidence: doc:docs/pio-antigravity-design-spec.md`

### [docseed-5c3e42fa] **`safe-ansi.tsx` — XSS-Safe Log Renderer**:
`invariant · kind: semantic · anchors: apps/src/shared · source_doc: docs/pio-antigravity-design-spec.md · evidence: doc:docs/pio-antigravity-design-spec.md`

### [docseed-5ca63861] **Capability-Gated Antigravity Extensions**:
`invariant · kind: semantic · anchors: apps/src/shared · source_doc: docs/pio-antigravity-design-spec.md · evidence: doc:docs/pio-antigravity-design-spec.md`

### [docseed-7c5e05dc] **Hard 4-In-Flight Guarantee**: Wraps `app.callServerTool()` in a priority FIFO queue (`MAX_IN_FLIGHT = 4`, reserving interactive slots and capping background polling).
`invariant · kind: semantic · anchors: apps/src/shared · source_doc: docs/pio-antigravity-design-spec.md · evidence: doc:docs/pio-antigravity-design-spec.md`

### [docseed-a6a195cf] `com.google.antigravity/toggle-aux-pane` (`tabType: "fileView"`, `uri: "file:///..."`) opens source files or log artifacts in `aux_pane`; automatically falls back to `pio_app_read_log_tail` in `global` sidebar views.
`invariant · kind: semantic · anchors: apps/src/shared · source_doc: docs/pio-antigravity-design-spec.md · evidence: doc:docs/pio-antigravity-design-spec.md`

### [docseed-de4691c7] `app.getHostCapabilities()?.updateModelContext` gates *"Attach to Chat"* context pills (hidden in `global`).
`invariant · kind: semantic · anchors: apps/src/shared · source_doc: docs/pio-antigravity-design-spec.md · evidence: doc:docs/pio-antigravity-design-spec.md`

### [docseed-dea515c9] **`theme.ts` — Native Host Theming (`useAgyHostContext`)**:
`invariant · kind: semantic · anchors: apps/src/shared · source_doc: docs/pio-antigravity-design-spec.md · evidence: doc:docs/pio-antigravity-design-spec.md`

### [docseed-edc156a8] Calls `applyDocumentTheme()` and `applyHostStyleVariables()` after `connect()` and on every `onhostcontextchanged`.
`invariant · kind: semantic · anchors: apps/src/shared · source_doc: docs/pio-antigravity-design-spec.md · evidence: doc:docs/pio-antigravity-design-spec.md`

### [docseed-fc566e4c] `app.getHostCapabilities()?.message` gates *"Ask Agent"* / background investigation messages (`_meta: { "com.google.antigravity/message": { target: "new" } }`, hidden in `global`).
`invariant · kind: semantic · anchors: apps/src/shared · source_doc: docs/pio-antigravity-design-spec.md · evidence: doc:docs/pio-antigravity-design-spec.md`
