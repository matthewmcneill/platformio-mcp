# src/api

## Invariants & contracts

### [docseed-39b92d45] In [`src/api/server.ts`](../src/api/server.ts#L498-L514), `POST /api/safety/approvals/:id/approve` and `/deny` require `requireApprovalAuthority`:
`invariant · kind: semantic · anchors: src/api/server.ts · source_doc: docs/mcp-apps-investigation.md · evidence: doc:docs/mcp-apps-investigation.md`

### [docseed-44e2e30a] **Hard Boundary:** `src/agy/` **never** imports [`src/api/server.ts`](../src/api/server.ts), [`src/index.ts`](../src/index.ts), `src/adapters/*`, `web/*`, or `plugins/platformio-mcp/*`. All runtime execution goes exclusively through `src/tools/*`, `src/core/*`, `src/utils/*`, `src/boards/*`, and the `portalEvents` bus in [`src/api/events.ts`](../src/api/events.ts).
`invariant · kind: semantic · anchors: src/api/server.ts, src/index.ts, src/api/events.ts · source_doc: docs/pio-antigravity-design-spec.md · evidence: doc:docs/pio-antigravity-design-spec.md`

### [docseed-5e85cfa5] An `operator: true` `HttpOnly; SameSite=Strict` session cookie minted **exclusively** via [`getOperatorDashboardStatus`](../src/api/server.ts#L387-L389) (called only by local CLI `pio-agent dashboard --operator`), combined with exact `Origin` matching and `X-Pio-Dashboard-Approval: 1`; **OR**
`invariant · kind: semantic · anchors: src/api/server.ts · source_doc: docs/mcp-apps-investigation.md · evidence: doc:docs/mcp-apps-investigation.md`

### [docseed-6982a116] **Existing Standalone Bug Discovered During Audit:** In [`src/api/server.ts`](../src/api/server.ts#L1859-L1879), `portalEvents.on("workspaces_updated", ...)` is never wired to `io.emit("workspaces_updated", ...)`, even though [`web/src/app.tsx`](../web/src/app.tsx#L254) listens for `workspaces_updated` and [`src/api/events.ts`](../src/api/events.ts#L226-L231) defines `emitWorkspacesUpdated`. In...
`invariant · kind: semantic · anchors: src/api/server.ts, web/src/app.tsx, src/api/events.ts · source_doc: docs/mcp-apps-investigation.md · evidence: doc:docs/mcp-apps-investigation.md`

### [docseed-885e041e] Reuse `resolveDashboardWebRoot()` from [`src/api/server.ts`](../src/api/server.ts#L108-L116) (fixing the `..` vs `../..` depth bug when running from `build/ui/plugin-panel.js`).
`invariant · kind: semantic · anchors: src/api/server.ts, build/ui/plugin-panel.js · source_doc: docs/mcp-apps-investigation.md · evidence: doc:docs/mcp-apps-investigation.md`

### [docseed-b7238119] **Trusted Operator Approval Security Boundary** ([`src/api/server.ts`](../src/api/server.ts#L498-L514), [`src/core/policy/interactive-approvals.ts`](../src/core/policy/interactive-approvals.ts)): Approving/denying hardware-mutating policy requests (`upload_firmware`, `run_tests`, `run_target`, etc.) requires local operator enrollment (`pio-agent dashboard --operator` or local CLI `pio-agent app...
`invariant · kind: semantic · anchors: src/api/server.ts, src/core/policy/interactive-approvals.ts · source_doc: docs/mcp-apps-investigation.md · evidence: doc:docs/mcp-apps-investigation.md`

### [docseed-b91f640c] [MODIFY] [`src/api/events.ts`](../src/api/events.ts) and [`src/api/server.ts`](../src/api/server.ts)
`invariant · kind: semantic · anchors: src/api/events.ts, src/api/server.ts · source_doc: docs/codex-plugin-implementation-plan.md · evidence: doc:docs/codex-plugin-implementation-plan.md`

### [docseed-d5288288] **UI**: Fulfils the `TODO(Option B): UI Board Selector flow` noted at [`src/api/server.ts`](../src/api/server.ts#L1277-L1280) — searchable table over PlatformIO's 1000+ boards (filterable by MCU, platform, framework, connectivity) + dependency tree & outdated package badge viewer (`pkg_outdated`).
`invariant · kind: semantic · anchors: src/api/server.ts · source_doc: docs/mcp-apps-investigation.md · evidence: doc:docs/mcp-apps-investigation.md`

## Procedures / Recipes

### [docseed-53afbff6] **Native OS Integrations**: The native OS directory chooser ([`src/api/folder-picker.ts`](../src/api/folder-picker.ts): `osascript`, PowerShell, `zenity`) and launching `pio home --port 8008` assume local desktop execution outside a sandboxed origin.
`recipe · kind: procedural · anchors: src/api/folder-picker.ts · source_doc: docs/mcp-apps-investigation.md · evidence: doc:docs/mcp-apps-investigation.md`

### [docseed-c9aafcfc] **Add an in-memory monotonic `revision` counter to [`src/api/events.ts`](../src/api/events.ts)** incremented on every `portalEvents` emission (recording dirty flags per domain: `commands`, `hardware`, `spoolers`, `locks`, `safety`, `workspaces`, `activity`).
`recipe · kind: procedural · anchors: src/api/events.ts · source_doc: docs/mcp-apps-investigation.md · evidence: doc:docs/mcp-apps-investigation.md`
